/**
 * LEONIE – Phase 4.6-C (Schritt B): SSRF-sicherer WebFetcher Tests
 *
 * Deterministische Sicherheits- und Funktionstests ohne echte Internetabhängigkeit.
 * Prüft insbesondere, dass bei blockierten Zielen (SSRF, DNS-Rebinding, Redirects,
 * robots.txt) tatsächlich KEINE Verbindung zu internen Zielen aufgebaut wird und
 * abgebrochene/übergroße Streams sauber geschlossen werden.
 */

import { strict as assert } from 'node:assert';
import { EventEmitter } from 'node:events';
import type http from 'node:http';
import zlib from 'node:zlib';
import {
  DEFAULT_USER_AGENT,
  isPublicIpAddress,
  parseIpv6ToGroups,
  validateTargetUrl,
  WebFetcher,
  type DnsLookupFn,
  type TransportRequestFn,
  type TransportRequestOptions,
} from '../src/services/web/webFetcher.ts';

let passed = 0;
async function test(name: string, fn: () => void | Promise<void>) {
  await fn();
  passed += 1;
  console.log(`PASS [${passed}]: ${name}`);
}

interface MockResponseSpec {
  statusCode: number;
  headers?: Record<string, string | undefined>;
  chunks?: Array<Buffer | string>;
  delayBeforeHeadersMs?: number;
  hangAfterHeaders?: boolean;
  onDestroy?: () => void;
}

class MockIncomingMessage extends EventEmitter {
  public statusCode: number;
  public headers: Record<string, string | undefined>;
  public destroyed = false;
  public paused = false;

  constructor(statusCode: number, headers: Record<string, string | undefined>) {
    super();
    this.statusCode = statusCode;
    this.headers = headers;
  }

  public pause(): this {
    this.paused = true;
    return this;
  }

  public resume(): this {
    this.paused = false;
    return this;
  }

  public destroy(): this {
    this.destroyed = true;
    return this;
  }
}

class MockClientRequest extends EventEmitter {
  public destroyed = false;
  public ended = false;
  private onEndFn: () => void;
  private onDestroyFn?: () => void;

  constructor(onEndFn: () => void, onDestroyFn?: () => void) {
    super();
    this.onEndFn = onEndFn;
    this.onDestroyFn = onDestroyFn;
  }

  public end(): this {
    this.ended = true;
    this.onEndFn();
    return this;
  }

  public destroy(): this {
    this.destroyed = true;
    this.onDestroyFn?.();
    return this;
  }
}

interface RecordedConnection {
  url: string;
  options: TransportRequestOptions;
  resolvedAddresses: string[];
  req: MockClientRequest;
  res?: MockIncomingMessage;
}

function createMockTransport(
  responder: (
    url: string,
    opts: TransportRequestOptions
  ) => MockResponseSpec
): {
  transportFn: TransportRequestFn;
  connections: RecordedConnection[];
} {
  const connections: RecordedConnection[] = [];

  const transportFn: TransportRequestFn = (opts, onResponse) => {
    const fullUrl = `${opts.protocol}//${opts.hostname}${opts.path}`;
    let abortedOrDestroyed = false;
    let headerTimer: ReturnType<typeof setTimeout> | undefined;
    let activeRes: MockIncomingMessage | undefined;

    const record: RecordedConnection = {
      url: fullUrl,
      options: opts,
      resolvedAddresses: [],
      req: undefined as unknown as MockClientRequest,
    };

    const mockReq = new MockClientRequest(
      () => {
        if (abortedOrDestroyed) return;
        // Simuliere exakt das Node net.Socket-Verhalten: rufe socket-gebundenes `lookup` auf
        opts.lookup(opts.hostname, { all: true }, (err, addresses) => {
          if (abortedOrDestroyed) return;
          if (err) {
            queueMicrotask(() => {
              if (!abortedOrDestroyed) mockReq.emit('error', err);
            });
            return;
          }
          if (Array.isArray(addresses)) {
            record.resolvedAddresses = addresses.map((a) => a.address);
          } else if (typeof addresses === 'string') {
            record.resolvedAddresses = [addresses];
          }
          connections.push(record);

          const spec = responder(fullUrl, opts);
          const emitResponse = () => {
            if (abortedOrDestroyed) return;
            const res = new MockIncomingMessage(spec.statusCode, spec.headers ?? {});
            activeRes = res;
            record.res = res;
            if (spec.onDestroy) {
              const origDestroy = res.destroy.bind(res);
              res.destroy = () => {
                spec.onDestroy?.();
                return origDestroy();
              };
            }
            onResponse(res as unknown as http.IncomingMessage);

            if (spec.hangAfterHeaders) {
              return;
            }

            queueMicrotask(() => {
              if (res.destroyed || abortedOrDestroyed) return;
              for (const c of spec.chunks ?? []) {
                if (res.destroyed || abortedOrDestroyed) return;
                res.emit('data', Buffer.isBuffer(c) ? c : Buffer.from(c, 'utf8'));
              }
              if (!res.destroyed && !abortedOrDestroyed) {
                res.emit('end');
              }
            });
          };

          if (spec.delayBeforeHeadersMs && spec.delayBeforeHeadersMs > 0) {
            headerTimer = setTimeout(emitResponse, spec.delayBeforeHeadersMs);
          } else {
            queueMicrotask(emitResponse);
          }
        });
      },
      () => {
        abortedOrDestroyed = true;
        if (headerTimer) clearTimeout(headerTimer);
        activeRes?.destroy();
      }
    );

    record.req = mockReq;
    return mockReq as unknown as http.ClientRequest;
  };

  return { transportFn, connections };
}

const PUBLIC_DNS: DnsLookupFn = async () => [{ address: '93.184.216.34', family: 4 }];

async function run() {
  // 1. Normale HTTP- & HTTPS-Antwort inkl. User-Agent & Charset
  await test('1. Normale HTTP- und HTTPS-Antwort funktionieren inkl. User-Agent & Charset-Dekodierung', async () => {
    const { transportFn, connections } = createMockTransport((url) => {
      if (url.endsWith('/robots.txt')) {
        return { statusCode: 404, headers: { 'content-type': 'text/plain' } };
      }
      return {
        statusCode: 200,
        headers: { 'content-type': 'text/html; charset=iso-8859-1' },
        chunks: [Buffer.from('<h1>Wärmelehre &amp; Entropie</h1>', 'latin1')],
      };
    });

    const fetcher = new WebFetcher({
      dnsLookupFn: PUBLIC_DNS,
      transportFn,
      hostCooldownMs: 0,
    });

    const httpRes = await fetcher.fetchPage({ url: 'http://example.org/physik' });
    assert.equal(httpRes.fetchStatus, 'success');
    assert.equal(httpRes.statusCode, 200);
    assert.equal(httpRes.contentType, 'text/html');
    assert.equal(httpRes.redirectCount, 0);
    assert.ok(httpRes.body.includes('Wärmelehre'));

    const httpsRes = await fetcher.fetchPage({ url: 'https://example.org/entropie' });
    assert.equal(httpsRes.fetchStatus, 'success');
    assert.equal(httpsRes.statusCode, 200);

    const pageConnHttp = connections.find((c) => c.url === 'http://example.org/physik');
    const pageConnHttps = connections.find((c) => c.url === 'https://example.org/entropie');
    assert.ok(pageConnHttp);
    assert.equal(pageConnHttp.options.headers['User-Agent'], DEFAULT_USER_AGENT);
    assert.deepEqual(pageConnHttp.resolvedAddresses, ['93.184.216.34']);
    assert.ok(pageConnHttps);
    assert.equal(pageConnHttps.options.servername, 'example.org');
  });

  // 2. Direkte Host- & URL-Blockierungen (localhost, Ports, Credentials, Schema)
  await test('2. Blockiert localhost, Subdomains, .local/.internal, Sonderports, Credentials und file:/ftp:', async () => {
    const { transportFn, connections } = createMockTransport(() => ({
      statusCode: 200,
      headers: { 'content-type': 'text/plain' },
      chunks: ['SHOULD NEVER HAPPEN'],
    }));
    const fetcher = new WebFetcher({ dnsLookupFn: PUBLIC_DNS, transportFn, hostCooldownMs: 0 });

    const blockedUrls = [
      'http://localhost/admin',
      'http://localhost./admin',
      'http://sub.localhost/secret',
      'http://localhost.localdomain/',
      'http://printer.local/',
      'http://api.internal/health',
      'http://metadata.google.internal/computeMetadata/v1/',
      'https://user:pass@example.org/',
      'http://example.org:3000/api',
      'https://example.org:8443/',
      'file:///etc/passwd',
      'ftp://example.org/data',
      'javascript:alert(1)',
    ];

    for (const url of blockedUrls) {
      const res = await fetcher.fetchPage({ url });
      assert.equal(res.fetchStatus, 'blocked-url', `Expected blocked-url for ${url}, got ${res.fetchStatus}`);
      assert.equal(res.body, '');
    }
    assert.equal(connections.length, 0, 'Es darf keine einzige Verbindung aufgebaut werden');
  });

  // 3. Direkte IPv4- & IPv6-Blocklists (inkl. 127.0.0.1, 169.254.169.254, ::1, RFC1918, ULA, IPv4-mapped IPv6)
  await test('3. Blockiert private IPv4/IPv6-Bereiche, 127.0.0.1, 169.254.169.254, ::1 und IPv4-mapped IPv6 ohne Verbindung', async () => {
    const { transportFn, connections } = createMockTransport(() => ({
      statusCode: 200,
      headers: { 'content-type': 'text/plain' },
      chunks: ['NEVER'],
    }));
    const fetcher = new WebFetcher({ dnsLookupFn: PUBLIC_DNS, transportFn, hostCooldownMs: 0 });

    const blockedIpUrls = [
      'http://127.0.0.1/',
      'http://127.255.0.1/',
      'http://127.1/',
      'http://2130706433/', // 127.0.0.1 dezimal
      'http://0x7f000001/', // 127.0.0.1 hex
      'http://169.254.169.254/latest/meta-data/',
      'http://10.0.0.5/',
      'http://172.16.0.1/',
      'http://172.31.255.10/',
      'http://192.168.1.1/',
      'http://100.64.0.1/', // CGNAT
      'http://0.0.0.0/',
      'http://224.0.0.1/', // Multicast
      'http://[::1]/',
      'http://[fc00::1]/', // ULA
      'http://[fd12:3456:789a::1]/', // ULA
      'http://[fe80::1]/', // Link-local
      'http://[ff02::1]/', // Multicast
      'http://[::ffff:127.0.0.1]/', // IPv4-mapped IPv6
      'http://[::ffff:7f00:1]/',
      'http://[::ffff:169.254.169.254]/',
    ];

    for (const url of blockedIpUrls) {
      const res = await fetcher.fetchPage({ url });
      assert.equal(res.fetchStatus, 'blocked-ip', `Expected blocked-ip for ${url}, got ${res.fetchStatus}`);
      assert.equal(res.body, '');
    }

    assert.equal(isPublicIpAddress('93.184.216.34'), true);
    assert.equal(isPublicIpAddress('2606:2800:220:1:248:1893:25c8:1946'), true);
    assert.equal(isPublicIpAddress('::ffff:192.168.0.1'), false);
    assert.deepEqual(parseIpv6ToGroups('::1'), [0, 0, 0, 0, 0, 0, 0, 1]);
    assert.equal(validateTargetUrl('https://93.184.216.34/').ok, true);
    assert.equal(connections.length, 0);
  });

  // 4. DNS-Auflösung auf private IP & gemischte DNS-Antworten (mehrere Adressen)
  await test('4. DNS-Auflösung auf private IP oder gemischte Adressen (öffentlich + privat) blockiert vollständig', async () => {
    const { transportFn, connections } = createMockTransport(() => ({
      statusCode: 200,
      headers: { 'content-type': 'text/plain' },
      chunks: ['NEVER'],
    }));

    const privateDns: DnsLookupFn = async () => [{ address: '10.20.30.40', family: 4 }];
    const fetcher1 = new WebFetcher({
      dnsLookupFn: privateDns,
      transportFn,
      respectRobotsTxt: false,
      hostCooldownMs: 0,
    });
    const r1 = await fetcher1.fetchPage({ url: 'https://evil-private.example/' });
    assert.equal(r1.fetchStatus, 'blocked-ip');
    assert.equal(connections.length, 0);

    // Gemischte Antwort: erste Adresse öffentlich, zweite 127.0.0.1!
    const mixedDns: DnsLookupFn = async () => [
      { address: '93.184.216.34', family: 4 },
      { address: '127.0.0.1', family: 4 },
    ];
    const fetcher2 = new WebFetcher({
      dnsLookupFn: mixedDns,
      transportFn,
      respectRobotsTxt: false,
      hostCooldownMs: 0,
    });
    const r2 = await fetcher2.fetchPage({ url: 'https://mixed-dns.example/' });
    assert.equal(r2.fetchStatus, 'blocked-ip');
    assert.equal(connections.length, 0);
  });

  // 5. DNS-Rebinding-Szenario
  await test('5. DNS-Rebinding-Szenario: genau 1 DNS-Auflösung pro Socket + Rebind zwischen Requests wird blockiert', async () => {
    let lookupCalls = 0;
    const rebindingDns: DnsLookupFn = async () => {
      lookupCalls += 1;
      // 1. Aufruf (/robots.txt) liefert öffentliche IP; 2. Aufruf (Zielseite) rebindet auf 169.254.169.254!
      if (lookupCalls === 1) {
        return [{ address: '93.184.216.34', family: 4 }];
      }
      return [{ address: '169.254.169.254', family: 4 }];
    };

    const { transportFn, connections } = createMockTransport((url) => {
      if (url.endsWith('/robots.txt')) {
        return { statusCode: 404, headers: { 'content-type': 'text/plain' } };
      }
      return {
        statusCode: 200,
        headers: { 'content-type': 'text/html' },
        chunks: ['METADATA LEAK'],
      };
    });

    const fetcher = new WebFetcher({
      dnsLookupFn: rebindingDns,
      transportFn,
      hostCooldownMs: 0,
    });

    const res = await fetcher.fetchPage({ url: 'http://rebind.example/secret' });
    assert.equal(res.fetchStatus, 'blocked-ip');
    assert.equal(res.body, '');
    // Nur /robots.txt wurde verbunden; für /secret wurde 0 Socket-Verbindung hergestellt!
    assert.equal(connections.length, 1);
    assert.equal(connections[0].url, 'http://rebind.example/robots.txt');
    assert.equal(lookupCalls, 2);
  });

  // 6. Redirect-Sicherheit (öffentlich, localhost, Cloud-Metadaten, >3 Hops)
  await test('6. Redirects auf öffentliche URL erlaubt, Redirect auf localhost/Metadaten oder >3 Hops blockiert', async () => {
    const { transportFn, connections } = createMockTransport((url) => {
      if (url.endsWith('/robots.txt')) {
        return { statusCode: 404, headers: { 'content-type': 'text/plain' } };
      }
      if (url === 'https://a.example/start') {
        return { statusCode: 302, headers: { location: 'https://b.example/final' } };
      }
      if (url === 'https://b.example/final') {
        return {
          statusCode: 200,
          headers: { 'content-type': 'text/html' },
          chunks: ['<p>Ziel erreicht</p>'],
        };
      }
      if (url === 'https://a.example/to-localhost') {
        return { statusCode: 301, headers: { location: 'http://localhost:3000/internal' } };
      }
      if (url === 'https://a.example/to-meta') {
        return { statusCode: 302, headers: { location: 'http://169.254.169.254/latest/meta-data/' } };
      }
      if (url === 'https://loop.example/0') return { statusCode: 302, headers: { location: '/1' } };
      if (url === 'https://loop.example/1') return { statusCode: 302, headers: { location: '/2' } };
      if (url === 'https://loop.example/2') return { statusCode: 302, headers: { location: '/3' } };
      if (url === 'https://loop.example/3') return { statusCode: 302, headers: { location: '/4' } };
      return { statusCode: 200, headers: { 'content-type': 'text/plain' }, chunks: ['never'] };
    });

    const fetcher = new WebFetcher({
      dnsLookupFn: PUBLIC_DNS,
      transportFn,
      respectRobotsTxt: false,
      hostCooldownMs: 0,
    });

    const okRedirect = await fetcher.fetchPage({ url: 'https://a.example/start' });
    assert.equal(okRedirect.fetchStatus, 'success');
    assert.equal(okRedirect.finalUrl, 'https://b.example/final');
    assert.equal(okRedirect.redirectCount, 1);
    assert.equal(okRedirect.body, '<p>Ziel erreicht</p>');

    const rLocal = await fetcher.fetchPage({ url: 'https://a.example/to-localhost' });
    assert.equal(rLocal.fetchStatus, 'blocked-redirect');
    assert.equal(rLocal.body, '');

    const rMeta = await fetcher.fetchPage({ url: 'https://a.example/to-meta' });
    assert.equal(rMeta.fetchStatus, 'blocked-redirect');
    assert.equal(rMeta.body, '');

    const rLoop = await fetcher.fetchPage({ url: 'https://loop.example/0' });
    assert.equal(rLoop.fetchStatus, 'blocked-redirect');
    assert.equal(rLoop.redirectCount, 3);

    // Sicherstellen, dass niemals eine Verbindung zu localhost oder 169.254.169.254 aufgebaut wurde
    assert.equal(
      connections.some(
        (c) =>
          c.options.hostname.includes('localhost') ||
          c.options.hostname === '169.254.169.254'
      ),
      false
    );
  });

  // 7. Timeout & Abbruch durch AbortSignal (inkl. Stream-Schließung)
  await test('7. Timeout und AbortSignal beenden Anfrage sofort und schließen offene Streams', async () => {
    let streamDestroyed = false;
    const { transportFn } = createMockTransport(() => ({
      statusCode: 200,
      headers: { 'content-type': 'text/html' },
      hangAfterHeaders: true,
      onDestroy: () => {
        streamDestroyed = true;
      },
    }));

    const fetcher = new WebFetcher({
      dnsLookupFn: PUBLIC_DNS,
      transportFn,
      respectRobotsTxt: false,
      hostCooldownMs: 0,
    });

    const timedOut = await fetcher.fetchPage({
      url: 'https://slow.example/page',
      timeoutMs: 120,
    });
    assert.equal(timedOut.fetchStatus, 'timeout');
    assert.equal(streamDestroyed, true);

    streamDestroyed = false;
    const ctrl = new AbortController();
    setTimeout(() => ctrl.abort(), 40);
    const aborted = await fetcher.fetchPage({
      url: 'https://slow.example/abort',
      timeoutMs: 2000,
      signal: ctrl.signal,
    });
    assert.equal(aborted.fetchStatus, 'aborted');
    assert.equal(streamDestroyed, true);
  });

  // 8. Zu große Antwort (Rohdaten UND komprimierte gzip-Antwort!)
  await test('8. Übergroße Rohantwort und komprimierte Antwort (Zip-Bombe) werden per Stream-Limit abgewiesen', async () => {
    let streamDestroyedOnRaw = false;
    let streamDestroyedOnGzip = false;
    const hugePlain = 'A'.repeat(2000);
    const compressedBomb = zlib.gzipSync(Buffer.alloc(20_000, 'Z')); // < 100 Bytes komprimiert, 20 KB dekomprimiert!
    assert.ok(compressedBomb.length < 256);

    const { transportFn } = createMockTransport((url) => {
      if (url.endsWith('/raw-big')) {
        return {
          statusCode: 200,
          headers: { 'content-type': 'text/plain' },
          chunks: [hugePlain.slice(0, 800), hugePlain.slice(800)],
          onDestroy: () => {
            streamDestroyedOnRaw = true;
          },
        };
      }
      return {
        statusCode: 200,
        headers: {
          'content-type': 'text/html',
          'content-encoding': 'gzip',
        },
        chunks: [compressedBomb],
        onDestroy: () => {
          streamDestroyedOnGzip = true;
        },
      };
    });

    const fetcher = new WebFetcher({
      dnsLookupFn: PUBLIC_DNS,
      transportFn,
      respectRobotsTxt: false,
      hostCooldownMs: 0,
    });

    const rawRes = await fetcher.fetchPage({
      url: 'https://files.example/raw-big',
      maxBytes: 1024,
    });
    assert.equal(rawRes.fetchStatus, 'too-large');
    assert.equal(rawRes.body, '');
    assert.equal(streamDestroyedOnRaw, true);

    const gzRes = await fetcher.fetchPage({
      url: 'https://files.example/gzip-bomb',
      maxBytes: 1024,
    });
    assert.equal(gzRes.fetchStatus, 'too-large');
    assert.equal(gzRes.body, '');
    assert.equal(streamDestroyedOnGzip, true);
  });

  // 9. PDF-Erkennung & nicht unterstützte Content-Types
  await test('9. PDF wird ausdrücklich als unsupported-pdf und fremde Content-Types als unsupported-content-type abgewiesen', async () => {
    const { transportFn } = createMockTransport((url) => {
      if (url.endsWith('/paper.pdf')) {
        return { statusCode: 200, headers: { 'content-type': 'application/pdf' } };
      }
      return { statusCode: 200, headers: { 'content-type': 'image/png' } };
    });

    const fetcher = new WebFetcher({
      dnsLookupFn: PUBLIC_DNS,
      transportFn,
      respectRobotsTxt: false,
      hostCooldownMs: 0,
    });

    const pdfRes = await fetcher.fetchPage({ url: 'https://arxiv.org/paper.pdf' });
    assert.equal(pdfRes.fetchStatus, 'unsupported-pdf');
    assert.equal(pdfRes.contentType, 'application/pdf');
    assert.equal(pdfRes.body, '');

    const imgRes = await fetcher.fetchPage({ url: 'https://example.org/logo.png' });
    assert.equal(imgRes.fetchStatus, 'unsupported-content-type');
    assert.equal(imgRes.contentType, 'image/png');
    assert.equal(imgRes.body, '');
  });

  // 10. robots.txt Disallow, Cache (30 Min TTL) & Host-Cooldown
  await test('10. robots.txt Disallow, 30-Min-Cache (kein Doppelabruf) und Host-Cooldown funktionieren', async () => {
    const { transportFn, connections } = createMockTransport((url) => {
      if (url === 'https://science.example/robots.txt') {
        return {
          statusCode: 200,
          headers: { 'content-type': 'text/plain' },
          chunks: ['User-agent: LeonieResearchBot\nDisallow: /private/\nAllow: /\n'],
        };
      }
      if (url === 'https://unreachable-robots.example/robots.txt') {
        return { statusCode: 503, headers: { 'content-type': 'text/plain' } };
      }
      return {
        statusCode: 200,
        headers: { 'content-type': 'text/html' },
        chunks: ['<p>Erlaubte Seite</p>'],
      };
    });

    const fetcher = new WebFetcher({
      dnsLookupFn: PUBLIC_DNS,
      transportFn,
      hostCooldownMs: 40,
    });

    const disallowed = await fetcher.fetchPage({ url: 'https://science.example/private/secret' });
    assert.equal(disallowed.fetchStatus, 'robots-disallowed');
    assert.equal(
      connections.some((c) => c.url === 'https://science.example/private/secret'),
      false,
      'Disallowed Zielpfad darf nicht abgerufen werden'
    );

    const startCooldownCheck = Date.now();
    const allowed1 = await fetcher.fetchPage({ url: 'https://science.example/public/1' });
    const allowed2 = await fetcher.fetchPage({ url: 'https://science.example/public/2' });
    const elapsedCooldown = Date.now() - startCooldownCheck;

    assert.equal(allowed1.fetchStatus, 'success');
    assert.equal(allowed2.fetchStatus, 'success');
    // robots.txt darf trotz 3 Seitenabrufen auf demselben Host nur 1x geladen worden sein
    const robotsHits = connections.filter((c) => c.url === 'https://science.example/robots.txt');
    assert.equal(robotsHits.length, 1);
    assert.ok(elapsedCooldown >= 35, `Host-Cooldown sollte >= 35 ms erzwingen, dauerte ${elapsedCooldown} ms`);

    // Nicht erreichbare robots.txt (503) -> konservativ blockieren
    const errRobotsRes = await fetcher.fetchPage({ url: 'https://unreachable-robots.example/data' });
    assert.equal(errRobotsRes.fetchStatus, 'robots-disallowed');
  });

  console.log(`\nAlle ${passed} Tests für Phase 4.6-C Schritt B (WebFetcher) erfolgreich bestanden.`);
}

run().catch((err) => {
  console.error('TEST FEHLGESCHLAGEN:', err);
  process.exit(1);
});
