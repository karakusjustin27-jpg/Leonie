/**
 * LEONIE – Phase 4.6-C (Schritt B): SSRF-sicherer serverseitiger WebFetcher
 *
 * Sicherheitsarchitektur:
 * - Erlaubt ausschließlich http:/https: auf Standardports 80/443 ohne URL-Credentials.
 * - Umfassende IPv4-/IPv6-Normalisierung & Blocklist (Loopback, RFC1918, Link-Local,
 *   CGNAT, Multicast, IPv6 ULA/Link-Local, IPv4-mapped IPv6, Cloud-Metadaten, Sonderbereiche).
 * - DNS-Rebinding-Schutz über socket-gebundenen `lookup`-Hook in `node:http`/`node:https`
 *   mit `agent: false`: Alle aufgelösten IP-Adressen werden vor Verbindungsaufbau geprüft;
 *   bei gemischten oder privaten Adressen wird sofort abgebrochen, ohne dass ein zweiter
 *   DNS-Lookup stattfindet.
 * - Manuelle Redirect-Prüfung (`max 3 Hops`) mit erneuter Vollprüfung jedes Ziels.
 * - Streaming-Größenlimit (max 768 KB) auf Roh- UND dekomprimierten Daten (gzip/deflate/br).
 * - robots.txt-Cache (TTL 30 Min., Timeout max 1,5 s) + Per-Host-Cooldown + Parallelitätslimit.
 * - Ausdrückliche PDF-Erkennung (`unsupported-pdf`), keine HTML-/PDF-Extraktion in Schritt B.
 */

import http from 'node:http';
import https from 'node:https';
import dns from 'node:dns';
import net from 'node:net';
import zlib from 'node:zlib';
import type { Transform } from 'node:stream';

export const DEFAULT_USER_AGENT = 'LeonieResearchBot/1.0';
export const MAX_FETCH_TIMEOUT_MS = 5000;
export const MAX_FETCH_BYTES = 768 * 1024; // 786.432 Bytes
export const MAX_REDIRECT_HOPS = 3;
export const MAX_CONCURRENT_FETCHES = 4;

export const ROBOTS_CACHE_TTL_MS = 30 * 60 * 1000;
export const ROBOTS_ERROR_CACHE_TTL_MS = 5 * 60 * 1000;
export const MAX_ROBOTS_TIMEOUT_MS = 1500;
export const MAX_ROBOTS_BYTES = 64 * 1024;
export const DEFAULT_HOST_COOLDOWN_MS = 1000;

export type WebFetchStatus =
  | 'success'
  | 'blocked-url'
  | 'blocked-ip'
  | 'blocked-redirect'
  | 'timeout'
  | 'too-large'
  | 'unsupported-content-type'
  | 'unsupported-pdf'
  | 'robots-disallowed'
  | 'http-error'
  | 'network-error'
  | 'aborted'
  | 'dns-error';

export interface WebFetchRequest {
  url: string;
  signal?: AbortSignal;
  timeoutMs?: number;
  maxBytes?: number;
}

export interface WebFetchResult {
  requestedUrl: string;
  finalUrl: string;
  statusCode: number | null;
  contentType: string | null;
  contentLength: number | null;
  body: string;
  fetchedAt: string;
  redirectCount: number;
  fetchStatus: WebFetchStatus;
  errorMessage?: string;
}

export interface ResolvedIpAddress {
  address: string;
  family: 4 | 6;
}

export type DnsLookupFn = (hostname: string) => Promise<ResolvedIpAddress[]>;

export interface TransportRequestOptions {
  protocol: 'http:' | 'https:';
  hostname: string;
  port: number;
  path: string;
  method: 'GET';
  headers: Record<string, string>;
  timeoutMs: number;
  servername?: string;
  lookup: (
    hostname: string,
    options: dns.LookupOptions,
    callback: (
      err: NodeJS.ErrnoException | null,
      address: string | dns.LookupAddress[],
      family?: number
    ) => void
  ) => void;
  signal?: AbortSignal;
}

export type TransportRequestFn = (
  options: TransportRequestOptions,
  onResponse: (res: http.IncomingMessage) => void
) => http.ClientRequest;

export interface WebFetcherOptions {
  userAgent?: string;
  hostCooldownMs?: number;
  maxConcurrentFetches?: number;
  respectRobotsTxt?: boolean;
  robotsCacheTtlMs?: number;
  robotsTimeoutMs?: number;
  robotsMaxBytes?: number;
  dnsLookupFn?: DnsLookupFn;
  transportFn?: TransportRequestFn;
  nowFn?: () => number;
}

const ALLOWED_CONTENT_TYPES = new Set([
  'text/html',
  'application/xhtml+xml',
  'text/plain',
]);

const REDIRECT_STATUS_CODES = new Set([301, 302, 303, 307, 308]);

const BLOCKED_EXACT_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
  'metadata',
  'metadata.google.internal',
  'metadata.goog',
  'instance-data',
]);

const BLOCKED_HOSTNAME_SUFFIXES = [
  '.localhost',
  '.localdomain',
  '.local',
  '.internal',
  '.home.arpa',
];

class InternalFetchFailure extends Error {
  public readonly fetchStatus: WebFetchStatus;
  public readonly statusCode: number | null;
  public readonly contentType: string | null;
  public readonly contentLength: number | null;
  public readonly finalUrl: string;
  public readonly redirectCount: number;

  constructor(
    fetchStatus: WebFetchStatus,
    message: string,
    details: {
      finalUrl: string;
      redirectCount: number;
      statusCode?: number | null;
      contentType?: string | null;
      contentLength?: number | null;
    }
  ) {
    super(message);
    this.name = 'InternalFetchFailure';
    this.fetchStatus = fetchStatus;
    this.finalUrl = details.finalUrl;
    this.redirectCount = details.redirectCount;
    this.statusCode = details.statusCode ?? null;
    this.contentType = details.contentType ?? null;
    this.contentLength = details.contentLength ?? null;
  }
}

export function stripIpBrackets(host: string): string {
  const trimmed = host.trim();
  if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function parseIpv4ToUint32(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    if (part.length > 1 && part.startsWith('0')) return null;
    const octet = Number(part);
    if (!Number.isInteger(octet) || octet < 0 || octet > 255) return null;
    value = (value * 256 + octet) >>> 0;
  }
  return value;
}

function isPublicIpv4Uint32(ip: number): boolean {
  const o1 = (ip >>> 24) & 0xff;
  const o2 = (ip >>> 16) & 0xff;
  const o3 = (ip >>> 8) & 0xff;

  if (o1 === 0) return false; // 0.0.0.0/8
  if (o1 === 10) return false; // 10.0.0.0/8 RFC1918
  if (o1 === 100 && o2 >= 64 && o2 <= 127) return false; // 100.64.0.0/10 CGNAT
  if (o1 === 127) return false; // 127.0.0.0/8 Loopback
  if (o1 === 169 && o2 === 254) return false; // 169.254.0.0/16 Link-Local & Cloud Metadata
  if (o1 === 172 && o2 >= 16 && o2 <= 31) return false; // 172.16.0.0/12 RFC1918
  if (o1 === 192 && o2 === 0 && o3 === 0) return false; // 192.0.0.0/24
  if (o1 === 192 && o2 === 0 && o3 === 2) return false; // 192.0.2.0/24 TEST-NET-1
  if (o1 === 192 && o2 === 88 && o3 === 99) return false; // 192.88.99.0/24 6to4 anycast
  if (o1 === 192 && o2 === 168) return false; // 192.168.0.0/16 RFC1918
  if (o1 === 198 && (o2 === 18 || o2 === 19)) return false; // 198.18.0.0/15 Benchmark
  if (o1 === 198 && o2 === 51 && o3 === 100) return false; // 198.51.100.0/24 TEST-NET-2
  if (o1 === 203 && o2 === 0 && o3 === 113) return false; // 203.0.113.0/24 TEST-NET-3
  if (o1 >= 224) return false; // 224.0.0.0/4 Multicast + 240.0.0.0/4 Reserved/Broadcast
  return true;
}

/**
 * Parst und expandiert beliebige gültige IPv6-Schreibweisen (inkl. `::` und eingebetteter
 * IPv4-Endung wie `::ffff:127.0.0.1`) in genau 8 x 16-Bit-Gruppen.
 */
export function parseIpv6ToGroups(rawIp: string): number[] | null {
  const cleaned = stripIpBrackets(rawIp).toLowerCase();
  if (!cleaned || cleaned.includes('%')) return null;

  const doubleColonParts = cleaned.split('::');
  if (doubleColonParts.length > 2) return null;

  const expandHalf = (half: string): number[] | null => {
    if (!half) return [];
    const tokens = half.split(':');
    const out: number[] = [];
    for (let i = 0; i < tokens.length; i += 1) {
      const tok = tokens[i];
      if (!tok) return null;
      if (tok.includes('.')) {
        // Eingebettete IPv4-Notation darf nur am absoluten Ende stehen
        if (i !== tokens.length - 1) return null;
        const ipv4 = parseIpv4ToUint32(tok);
        if (ipv4 === null) return null;
        out.push((ipv4 >>> 16) & 0xffff);
        out.push(ipv4 & 0xffff);
      } else {
        if (!/^[0-9a-f]{1,4}$/.test(tok)) return null;
        out.push(parseInt(tok, 16));
      }
    }
    return out;
  };

  if (doubleColonParts.length === 1) {
    const groups = expandHalf(doubleColonParts[0]);
    if (!groups || groups.length !== 8) return null;
    return groups;
  }

  const left = expandHalf(doubleColonParts[0]);
  const right = expandHalf(doubleColonParts[1]);
  if (!left || !right) return null;
  const zeroFill = 8 - (left.length + right.length);
  if (zeroFill < 1) return null;

  return [...left, ...new Array<number>(zeroFill).fill(0), ...right];
}

function isPublicIpv6Groups(groups: number[]): boolean {
  const g0 = groups[0];
  const g1 = groups[1];
  const g2 = groups[2];
  const g3 = groups[3];
  const g4 = groups[4];
  const g5 = groups[5];

  // Unspecified (::) und Loopback (::1)
  const firstSixZero = g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0;
  if (firstSixZero && groups[6] === 0 && (groups[7] === 0 || groups[7] === 1)) {
    return false;
  }

  // IPv4-compatible (::/96) und IPv4-mapped IPv6 (::ffff:0:0/96) komplett blockieren
  if (firstSixZero) return false;
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0xffff) {
    return false;
  }
  // IPv4-translated (::ffff:0:0:0/96)
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0xffff && g5 === 0) {
    return false;
  }

  // Discard-Only (100::/64)
  if (g0 === 0x0100 && g1 === 0 && g2 === 0 && g3 === 0) return false;

  // NAT64 (64:ff9b::/96 und 64:ff9b:1::/48)
  if (g0 === 0x0064 && g1 === 0xff9b) return false;

  // Unique Local Addresses fc00::/7 (fc00..fdff)
  if ((g0 & 0xfe00) === 0xfc00) return false;

  // Link-Local fe80::/10 (fe80..febf) und Site-Local fec0::/10
  if ((g0 & 0xffc0) === 0xfe80) return false;
  if ((g0 & 0xffc0) === 0xfec0) return false;

  // Multicast ff00::/8
  if ((g0 & 0xff00) === 0xff00) return false;

  // Ausschließlich Global Unicast (2000::/3) zulassen; Teredo (2001::/32), Benchmarking (2001:2::/48),
  // Orchid (2001:10::/28), Dokumentation (2001:db8::/32) und 6to4 (2002::/16) blockieren
  if ((g0 & 0xe000) !== 0x2000) return false;
  if (g0 === 0x2001 && g1 === 0x0000) return false;
  if (g0 === 0x2001 && g1 === 0x0002 && g2 === 0x0000) return false;
  if (g0 === 0x2001 && g1 === 0x0db8) return false;
  if (g0 === 0x2002) return false;

  return true;
}

export function isPublicIpAddress(rawIp: string): boolean {
  const cleaned = stripIpBrackets(rawIp).trim();
  if (!cleaned || cleaned.includes('%')) return false;

  const ipVersion = net.isIP(cleaned);
  if (ipVersion === 4) {
    const v4 = parseIpv4ToUint32(cleaned);
    return v4 !== null && isPublicIpv4Uint32(v4);
  }
  if (ipVersion === 6) {
    const groups = parseIpv6ToGroups(cleaned);
    return groups !== null && isPublicIpv6Groups(groups);
  }
  return false;
}

export interface ValidatedTargetUrl {
  url: URL;
  normalizedUrl: string;
  protocol: 'http:' | 'https:';
  hostname: string;
  port: number;
  path: string;
  origin: string;
  literalIpFamily: 0 | 4 | 6;
}

export function validateTargetUrl(rawUrl: string):
  | { ok: true; value: ValidatedTargetUrl }
  | { ok: false; status: 'blocked-url' | 'blocked-ip'; reason: string } {
  if (typeof rawUrl !== 'string') {
    return { ok: false, status: 'blocked-url', reason: 'URL fehlt oder ist kein String.' };
  }
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2048 || /[\u0000-\u001F\u007F]/.test(trimmed)) {
    return { ok: false, status: 'blocked-url', reason: 'Ungültige oder leere URL.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, status: 'blocked-url', reason: 'URL konnte nicht geparst werden.' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      ok: false,
      status: 'blocked-url',
      reason: `Nicht erlaubtes Protokoll "${parsed.protocol}" (nur http:/https: erlaubt).`,
    };
  }

  if (parsed.username !== '' || parsed.password !== '') {
    return {
      ok: false,
      status: 'blocked-url',
      reason: 'URL-Credentials (user:pass@) sind aus Sicherheitsgründen blockiert.',
    };
  }

  // Standardports 80 / 443 prüfen
  if (parsed.port !== '') {
    const allowedPort = parsed.protocol === 'https:' ? '443' : '80';
    if (parsed.port !== allowedPort) {
      return {
        ok: false,
        status: 'blocked-url',
        reason: `Port :${parsed.port} ist nicht erlaubt (nur Standardports 80/443).`,
      };
    }
  }

  const rawHostname = stripIpBrackets(parsed.hostname).toLowerCase();
  const hostname = rawHostname.replace(/\.+$/, '');
  if (!hostname) {
    return { ok: false, status: 'blocked-url', reason: 'Hostname fehlt.' };
  }

  if (
    BLOCKED_EXACT_HOSTNAMES.has(hostname) ||
    BLOCKED_HOSTNAME_SUFFIXES.some((suffix) => hostname.endsWith(suffix))
  ) {
    return {
      ok: false,
      status: 'blocked-url',
      reason: `Interner oder reservierter Hostname "${hostname}" ist blockiert.`,
    };
  }

  const ipFamily = net.isIP(hostname) as 0 | 4 | 6;
  if (ipFamily !== 0) {
    if (!isPublicIpAddress(hostname)) {
      return {
        ok: false,
        status: 'blocked-ip',
        reason: `Nicht-öffentliche Ziel-IP "${hostname}" ist blockiert.`,
      };
    }
  }

  parsed.hash = '';
  const port = parsed.protocol === 'https:' ? 443 : 80;
  const path = `${parsed.pathname || '/'}${parsed.search}`;

  return {
    ok: true,
    value: {
      url: parsed,
      normalizedUrl: parsed.toString(),
      protocol: parsed.protocol,
      hostname,
      port,
      path,
      origin: parsed.origin,
      literalIpFamily: ipFamily,
    },
  };
}

function defaultDnsLookup(hostname: string): Promise<ResolvedIpAddress[]> {
  return dns.promises.lookup(hostname, { all: true, verbatim: true }).then((entries) =>
    entries.map((entry) => ({
      address: entry.address,
      family: entry.family === 6 ? 6 : 4,
    }))
  );
}

function defaultTransportRequest(
  options: TransportRequestOptions,
  onResponse: (res: http.IncomingMessage) => void
): http.ClientRequest {
  const reqOpts: https.RequestOptions = {
    protocol: options.protocol,
    hostname: options.hostname,
    port: options.port,
    path: options.path,
    method: options.method,
    headers: options.headers,
    timeout: options.timeoutMs,
    agent: false, // Keine Wiederverwendung gepoolter Sockets über Lookup-Grenzen hinweg
    lookup: options.lookup as https.RequestOptions['lookup'],
    ...(options.protocol === 'https:' && options.servername
      ? { servername: options.servername }
      : {}),
  };

  return options.protocol === 'https:'
    ? https.request(reqOpts, onResponse)
    : http.request(reqOpts, onResponse);
}

function parseContentTypeAndCharset(headerVal: string | undefined): {
  mime: string | null;
  charset: string;
} {
  if (!headerVal || typeof headerVal !== 'string') {
    return { mime: null, charset: 'utf-8' };
  }
  const segments = headerVal.split(';');
  const mime = segments[0]?.trim().toLowerCase() || null;
  let charset = 'utf-8';
  for (let i = 1; i < segments.length; i += 1) {
    const match = segments[i].trim().match(/^charset\s*=\s*["']?([^"'\s;]+)["']?/i);
    if (match?.[1]) {
      charset = match[1].toLowerCase();
      break;
    }
  }
  return { mime, charset };
}

function decodeBufferWithCharset(buf: Buffer, charset: string): string {
  const normalized = charset.trim().toLowerCase();
  const mapped =
    normalized === 'latin1' || normalized === 'iso8859-1'
      ? 'iso-8859-1'
      : normalized === 'cp1252'
        ? 'windows-1252'
        : normalized;
  try {
    return new TextDecoder(mapped, { fatal: false }).decode(buf);
  } catch {
    return new TextDecoder('utf-8', { fatal: false }).decode(buf);
  }
}

interface RobotsRule {
  allow: boolean;
  pattern: string;
}

interface RobotsCacheEntry {
  expiresAt: number;
  allowAll: boolean;
  disallowAll: boolean;
  rules: RobotsRule[];
}

function normalizeBotProductToken(userAgent: string): string {
  const firstToken = userAgent.trim().split(/[\s/]+/)[0] || 'LeonieResearchBot';
  return firstToken.toLowerCase();
}

export function parseRobotsTxtForAgent(
  content: string,
  userAgent: string
): { allowAll: boolean; disallowAll: boolean; rules: RobotsRule[] } {
  const targetToken = normalizeBotProductToken(userAgent);
  const lines = content.split(/\r?\n/);

  interface AgentGroup {
    agents: string[];
    rules: RobotsRule[];
  }

  const groups: AgentGroup[] = [];
  let currentAgents: string[] = [];
  let currentRules: RobotsRule[] = [];
  let sawRuleInGroup = false;

  const flushGroup = () => {
    if (currentAgents.length > 0) {
      groups.push({ agents: currentAgents, rules: currentRules });
    }
    currentAgents = [];
    currentRules = [];
    sawRuleInGroup = false;
  };

  for (const rawLine of lines) {
    const noComment = rawLine.replace(/#.*$/, '').trim();
    if (!noComment) continue;
    const colonIdx = noComment.indexOf(':');
    if (colonIdx <= 0) continue;

    const field = noComment.slice(0, colonIdx).trim().toLowerCase();
    const value = noComment.slice(colonIdx + 1).trim();

    if (field === 'user-agent') {
      if (sawRuleInGroup) {
        flushGroup();
      }
      if (value) {
        currentAgents.push(value.toLowerCase());
      }
    } else if (field === 'disallow') {
      sawRuleInGroup = true;
      if (value) {
        currentRules.push({ allow: false, pattern: value });
      }
    } else if (field === 'allow') {
      sawRuleInGroup = true;
      if (value) {
        currentRules.push({ allow: true, pattern: value });
      }
    }
  }
  flushGroup();

  const specificMatches = groups.filter((g) =>
    g.agents.some((ag) => ag !== '*' && (ag === targetToken || targetToken.startsWith(ag)))
  );
  const selectedGroups =
    specificMatches.length > 0
      ? specificMatches
      : groups.filter((g) => g.agents.includes('*'));

  if (selectedGroups.length === 0) {
    return { allowAll: true, disallowAll: false, rules: [] };
  }

  const mergedRules = selectedGroups.flatMap((g) => g.rules);
  if (mergedRules.length === 0) {
    return { allowAll: true, disallowAll: false, rules: [] };
  }

  return {
    allowAll: false,
    disallowAll: false,
    rules: mergedRules,
  };
}

function robotsPatternMatchesPath(pattern: string, path: string): boolean {
  const anchoredEnd = pattern.endsWith('$');
  const raw = anchoredEnd ? pattern.slice(0, -1) : pattern;
  const escaped = raw
    .replace(/[.+?^{}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*');
  const regex = new RegExp(`^${escaped}${anchoredEnd ? '$' : ''}`);
  return regex.test(path);
}

export function isPathAllowedByRobots(
  policy: { allowAll: boolean; disallowAll: boolean; rules: RobotsRule[] },
  path: string
): boolean {
  if (policy.disallowAll) return false;
  if (policy.allowAll || policy.rules.length === 0) return true;

  let bestLen = -1;
  let bestAllow = true;

  for (const rule of policy.rules) {
    if (!robotsPatternMatchesPath(rule.pattern, path)) continue;
    const specificity = rule.pattern.length;
    if (specificity > bestLen || (specificity === bestLen && rule.allow)) {
      bestLen = specificity;
      bestAllow = rule.allow;
    }
  }

  return bestAllow;
}

function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      cleanup();
      reject(new DOMException('Aborted', 'AbortError'));
    };
    const cleanup = () => {
      signal?.removeEventListener('abort', onAbort);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

class AsyncSemaphore {
  private readonly max: number;
  private active = 0;
  private readonly waiters: Array<() => void> = [];

  constructor(max: number) {
    this.max = Math.max(1, max);
  }

  public async acquire(signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    if (this.active < this.max) {
      this.active += 1;
      return;
    }

    await new Promise<void>((resolve, reject) => {
      const onGrant = () => {
        signal?.removeEventListener('abort', onAbort);
        resolve();
      };
      const onAbort = () => {
        const idx = this.waiters.indexOf(onGrant);
        if (idx >= 0) this.waiters.splice(idx, 1);
        reject(new DOMException('Aborted', 'AbortError'));
      };
      this.waiters.push(onGrant);
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  public release(): void {
    const next = this.waiters.shift();
    if (next) {
      next();
      return;
    }
    this.active = Math.max(0, this.active - 1);
  }
}

export class WebFetcher {
  private readonly userAgent: string;
  private readonly hostCooldownMs: number;
  private readonly respectRobotsTxt: boolean;
  private readonly robotsCacheTtlMs: number;
  private readonly robotsTimeoutMs: number;
  private readonly robotsMaxBytes: number;
  private readonly dnsLookupFn: DnsLookupFn;
  private readonly transportFn: TransportRequestFn;
  private readonly nowFn: () => number;

  private readonly semaphore: AsyncSemaphore;
  private readonly robotsCache = new Map<string, RobotsCacheEntry>();
  private readonly hostQueues = new Map<string, Promise<void>>();
  private readonly hostLastCompletedAt = new Map<string, number>();

  constructor(options: WebFetcherOptions = {}) {
    this.userAgent = options.userAgent?.trim() || DEFAULT_USER_AGENT;
    this.hostCooldownMs = Math.max(0, options.hostCooldownMs ?? DEFAULT_HOST_COOLDOWN_MS);
    this.respectRobotsTxt = options.respectRobotsTxt ?? true;
    this.robotsCacheTtlMs = Math.max(1000, options.robotsCacheTtlMs ?? ROBOTS_CACHE_TTL_MS);
    this.robotsTimeoutMs = Math.max(
      100,
      Math.min(MAX_ROBOTS_TIMEOUT_MS, options.robotsTimeoutMs ?? MAX_ROBOTS_TIMEOUT_MS)
    );
    this.robotsMaxBytes = Math.max(
      1024,
      Math.min(MAX_ROBOTS_BYTES, options.robotsMaxBytes ?? MAX_ROBOTS_BYTES)
    );
    this.dnsLookupFn = options.dnsLookupFn ?? defaultDnsLookup;
    this.transportFn = options.transportFn ?? defaultTransportRequest;
    this.nowFn = options.nowFn ?? (() => Date.now());
    this.semaphore = new AsyncSemaphore(
      Math.max(1, Math.min(8, options.maxConcurrentFetches ?? MAX_CONCURRENT_FETCHES))
    );
  }

  public async fetchPage(request: WebFetchRequest): Promise<WebFetchResult> {
    const requestedUrl = typeof request.url === 'string' ? request.url : '';
    const fetchedAt = () => new Date(this.nowFn()).toISOString();

    const makeErrorResult = (
      fetchStatus: WebFetchStatus,
      errorMessage: string,
      overrides: Partial<WebFetchResult> = {}
    ): WebFetchResult => ({
      requestedUrl,
      finalUrl: overrides.finalUrl ?? requestedUrl,
      statusCode: overrides.statusCode ?? null,
      contentType: overrides.contentType ?? null,
      contentLength: overrides.contentLength ?? null,
      body: '',
      fetchedAt: fetchedAt(),
      redirectCount: overrides.redirectCount ?? 0,
      fetchStatus,
      errorMessage,
    });

    if (request.signal?.aborted) {
      return makeErrorResult('aborted', 'Anfrage wurde vor Beginn abgebrochen.');
    }

    const initialCheck = validateTargetUrl(requestedUrl);
    if (initialCheck.ok === false) {
      return makeErrorResult(initialCheck.status, initialCheck.reason);
    }

    const timeoutMs = Math.max(
      100,
      Math.min(MAX_FETCH_TIMEOUT_MS, Math.round(request.timeoutMs ?? MAX_FETCH_TIMEOUT_MS))
    );
    const maxBytes = Math.max(
      256,
      Math.min(MAX_FETCH_BYTES, Math.round(request.maxBytes ?? MAX_FETCH_BYTES))
    );

    const requestCtrl = new AbortController();
    let timedOut = false;

    const onCallerAbort = () => {
      requestCtrl.abort(request.signal?.reason);
    };
    if (request.signal) {
      request.signal.addEventListener('abort', onCallerAbort, { once: true });
    }

    const globalTimer = setTimeout(() => {
      timedOut = true;
      requestCtrl.abort(new DOMException(`Timeout nach ${timeoutMs} ms`, 'TimeoutError'));
    }, timeoutMs);

    let acquiredSemaphore = false;
    try {
      await this.semaphore.acquire(requestCtrl.signal);
      acquiredSemaphore = true;

      let currentTarget = initialCheck.value;
      let redirectCount = 0;

      while (true) {
        // 1. robots.txt-Prüfung (für Zielhost, mit 30-Min-Cache & max 1,5 s Timeout)
        if (this.respectRobotsTxt && currentTarget.url.pathname !== '/robots.txt') {
          const robotsVerdict = await this.checkRobotsPermission(
            currentTarget,
            requestCtrl.signal,
            redirectCount > 0
          );
          if (!robotsVerdict.allowed) {
            return makeErrorResult(robotsVerdict.fetchStatus, robotsVerdict.reason, {
              finalUrl: currentTarget.normalizedUrl,
              redirectCount,
            });
          }
        }

        // 2. Host-Cooldown einhalten, damit derselbe Host nicht überlastet wird
        await this.waitForHostCooldown(currentTarget.hostname, requestCtrl.signal);

        // 3. Einmaliger sicherer Hop (inkl. Socket-gebundenem DNS-Rebinding-Schutz)
        const hopOutcome = await this.executeSingleHttpHop(currentTarget, {
          maxBytes,
          timeoutMs,
          signal: requestCtrl.signal,
          redirectCount,
          allowRedirect: true,
          acceptedMimeTypes: ALLOWED_CONTENT_TYPES,
          isRedirectHop: redirectCount > 0,
        });

        this.recordHostActivity(currentTarget.hostname);

        if (hopOutcome.kind === 'redirect') {
          if (redirectCount >= MAX_REDIRECT_HOPS) {
            return makeErrorResult(
              'blocked-redirect',
              `Redirect-Limit (${MAX_REDIRECT_HOPS}) überschritten.`,
              {
                finalUrl: currentTarget.normalizedUrl,
                statusCode: hopOutcome.statusCode,
                redirectCount,
              }
            );
          }

          let nextUrlObj: URL;
          try {
            nextUrlObj = new URL(hopOutcome.location, currentTarget.normalizedUrl);
          } catch {
            return makeErrorResult(
              'blocked-redirect',
              `Ungültige Redirect-Zieladresse: "${hopOutcome.location}".`,
              {
                finalUrl: currentTarget.normalizedUrl,
                statusCode: hopOutcome.statusCode,
                redirectCount,
              }
            );
          }

          const nextValidation = validateTargetUrl(nextUrlObj.toString());
          if (nextValidation.ok === false) {
            return makeErrorResult(
              'blocked-redirect',
              `Redirect blockiert: ${nextValidation.reason}`,
              {
                finalUrl: nextUrlObj.toString(),
                statusCode: hopOutcome.statusCode,
                redirectCount,
              }
            );
          }

          redirectCount += 1;
          currentTarget = nextValidation.value;
          continue;
        }

        return {
          requestedUrl,
          finalUrl: currentTarget.normalizedUrl,
          statusCode: hopOutcome.statusCode,
          contentType: hopOutcome.contentType,
          contentLength: hopOutcome.contentLength,
          body: hopOutcome.body,
          fetchedAt: fetchedAt(),
          redirectCount,
          fetchStatus: 'success',
        };
      }
    } catch (err) {
      if (request.signal?.aborted) {
        return makeErrorResult('aborted', 'Webabruf über AbortSignal abgebrochen.');
      }
      if (timedOut) {
        return makeErrorResult('timeout', `Zeitlimit von ${timeoutMs} ms überschritten.`);
      }
      if (err instanceof InternalFetchFailure) {
        return makeErrorResult(err.fetchStatus, err.message, {
          finalUrl: err.finalUrl,
          statusCode: err.statusCode,
          contentType: err.contentType,
          contentLength: err.contentLength,
          redirectCount: err.redirectCount,
        });
      }
      if (err instanceof Error && err.name === 'AbortError') {
        return makeErrorResult('aborted', err.message || 'Webabruf abgebrochen.');
      }
      return makeErrorResult(
        'network-error',
        err instanceof Error ? err.message : 'Unbekannter Netzwerkfehler.'
      );
    } finally {
      clearTimeout(globalTimer);
      if (acquiredSemaphore) {
        this.semaphore.release();
      }
      if (request.signal) {
        request.signal.removeEventListener('abort', onCallerAbort);
      }
    }
  }

  private async waitForHostCooldown(hostname: string, signal: AbortSignal): Promise<void> {
    if (this.hostCooldownMs <= 0) return;

    const prevQueue = this.hostQueues.get(hostname) ?? Promise.resolve();
    let releaseQueue!: () => void;
    const nextQueue = new Promise<void>((resolve) => {
      releaseQueue = resolve;
    });
    const chained = prevQueue.catch(() => undefined).then(() => nextQueue);
    this.hostQueues.set(hostname, chained);

    try {
      await prevQueue.catch(() => undefined);
      const lastTs = this.hostLastCompletedAt.get(hostname) ?? 0;
      const elapsed = this.nowFn() - lastTs;
      const remainingWait = this.hostCooldownMs - elapsed;
      if (remainingWait > 0) {
        await sleepWithAbort(remainingWait, signal);
      }
      // Timestamp beim Start reservieren, falls Fehler auftreten, später beim Abschluss aktualisiert
      this.hostLastCompletedAt.set(hostname, this.nowFn());
    } finally {
      releaseQueue();
      if (this.hostQueues.get(hostname) === chained) {
        this.hostQueues.delete(hostname);
      }
    }
  }

  private recordHostActivity(hostname: string): void {
    this.hostLastCompletedAt.set(hostname, this.nowFn());
  }

  private async checkRobotsPermission(
    target: ValidatedTargetUrl,
    callerSignal: AbortSignal,
    isFromRedirect: boolean
  ): Promise<{ allowed: true } | { allowed: false; fetchStatus: WebFetchStatus; reason: string }> {
    const cacheKey = target.origin.toLowerCase();
    const cached = this.robotsCache.get(cacheKey);
    const now = this.nowFn();
    if (cached && now < cached.expiresAt) {
      if (isPathAllowedByRobots(cached, target.url.pathname || '/')) {
        return { allowed: true };
      }
      return {
        allowed: false,
        fetchStatus: 'robots-disallowed',
        reason: `Abruf durch gecachte robots.txt für ${target.origin} untersagt.`,
      };
    }

    const robotsUrlCheck = validateTargetUrl(`${target.origin}/robots.txt`);
    if (robotsUrlCheck.ok === false) {
      return {
        allowed: false,
        fetchStatus: isFromRedirect ? 'blocked-redirect' : robotsUrlCheck.status,
        reason: robotsUrlCheck.reason,
      };
    }

    const robotsCtrl = new AbortController();
    let robotsTimedOut = false;
    const onAbort = () => robotsCtrl.abort(callerSignal.reason);
    callerSignal.addEventListener('abort', onAbort, { once: true });
    const robotsTimer = setTimeout(() => {
      robotsTimedOut = true;
      robotsCtrl.abort(new DOMException('robots.txt timeout', 'TimeoutError'));
    }, this.robotsTimeoutMs);

    try {
      await this.waitForHostCooldown(robotsUrlCheck.value.hostname, robotsCtrl.signal);

      let robotsTarget = robotsUrlCheck.value;
      let robotsHops = 0;

      while (true) {
        const res = await this.executeSingleHttpHop(robotsTarget, {
          maxBytes: this.robotsMaxBytes,
          timeoutMs: this.robotsTimeoutMs,
          signal: robotsCtrl.signal,
          redirectCount: robotsHops,
          allowRedirect: true,
          acceptedMimeTypes: new Set(['text/plain']),
          isRedirectHop: robotsHops > 0 || isFromRedirect,
          allowHttpErrorStatus: true,
        });

        this.recordHostActivity(robotsTarget.hostname);

        if (res.kind === 'redirect') {
          if (robotsHops >= MAX_REDIRECT_HOPS) {
            this.robotsCache.set(cacheKey, {
              expiresAt: this.nowFn() + ROBOTS_ERROR_CACHE_TTL_MS,
              allowAll: false,
              disallowAll: true,
              rules: [],
            });
            return {
              allowed: false,
              fetchStatus: 'robots-disallowed',
              reason: 'robots.txt überschreitet Redirect-Limit (konservativ blockiert).',
            };
          }
          const nextUrl = new URL(res.location, robotsTarget.normalizedUrl);
          const nextCheck = validateTargetUrl(nextUrl.toString());
          if (nextCheck.ok === false) {
            return {
              allowed: false,
              fetchStatus: 'blocked-redirect',
              reason: `robots.txt Redirect blockiert: ${nextCheck.reason}`,
            };
          }
          robotsHops += 1;
          robotsTarget = nextCheck.value;
          continue;
        }

        // 404 / 410 => keine robots.txt vorhanden -> erlaubt (RFC 9309)
        if (res.statusCode === 404 || res.statusCode === 410) {
          this.robotsCache.set(cacheKey, {
            expiresAt: this.nowFn() + this.robotsCacheTtlMs,
            allowAll: true,
            disallowAll: false,
            rules: [],
          });
          return { allowed: true };
        }

        // Konservativ: Bei 5xx, 401/403 oder sonstigen Nicht-2xx-Status blockieren
        if (res.statusCode < 200 || res.statusCode >= 300) {
          this.robotsCache.set(cacheKey, {
            expiresAt: this.nowFn() + ROBOTS_ERROR_CACHE_TTL_MS,
            allowAll: false,
            disallowAll: true,
            rules: [],
          });
          return {
            allowed: false,
            fetchStatus: 'robots-disallowed',
            reason: `robots.txt lieferte HTTP ${res.statusCode} (konservativ blockiert).`,
          };
        }

        const parsedPolicy = parseRobotsTxtForAgent(res.body, this.userAgent);
        this.robotsCache.set(cacheKey, {
          expiresAt: this.nowFn() + this.robotsCacheTtlMs,
          ...parsedPolicy,
        });

        if (isPathAllowedByRobots(parsedPolicy, target.url.pathname || '/')) {
          return { allowed: true };
        }
        return {
          allowed: false,
          fetchStatus: 'robots-disallowed',
          reason: `Abruf von "${target.url.pathname}" laut robots.txt für ${this.userAgent} nicht erlaubt.`,
        };
      }
    } catch (err) {
      if (callerSignal.aborted) {
        throw err;
      }
      if (err instanceof InternalFetchFailure) {
        // Sicherheitsblockaden (IP/Redirect/DNS) direkt hochreichen, nicht als harmlos kaschieren
        if (
          err.fetchStatus === 'blocked-ip' ||
          err.fetchStatus === 'blocked-url' ||
          err.fetchStatus === 'blocked-redirect' ||
          err.fetchStatus === 'dns-error'
        ) {
          return {
            allowed: false,
            fetchStatus: err.fetchStatus,
            reason: err.message,
          };
        }
      }
      // Konservatives Verhalten bei Timeout / Größenüberschreitung / nicht erreichbarer robots.txt
      this.robotsCache.set(cacheKey, {
        expiresAt: this.nowFn() + ROBOTS_ERROR_CACHE_TTL_MS,
        allowAll: false,
        disallowAll: true,
        rules: [],
      });
      return {
        allowed: false,
        fetchStatus: 'robots-disallowed',
        reason: robotsTimedOut
          ? 'robots.txt-Abruf erreichte Zeitlimit (konservativ blockiert).'
          : `robots.txt nicht abrufbar (konservativ blockiert): ${err instanceof Error ? err.message : 'Unbekannter Fehler'}`,
      };
    } finally {
      clearTimeout(robotsTimer);
      callerSignal.removeEventListener('abort', onAbort);
    }
  }

  /**
   * Erstellt einen Socket-gebundenen `lookup`-Resolver für `http.request`/`https.request`.
   * Führt pro Verbindung GENAU EINE DNS-Auflösung aus, prüft SÄMTLICHE zurückgegebenen IPs
   * gegen `isPublicIpAddress()` und liefert exakt diese validierten Adressen an `net.Socket`.
   */
  private createSocketPinnedLookup(
    target: ValidatedTargetUrl,
    isRedirectHop: boolean,
    redirectCount: number
  ): TransportRequestOptions['lookup'] {
    return (hostname, opts, cb) => {
      const normalizedHost = stripIpBrackets(hostname).toLowerCase().replace(/\.+$/, '');
      const wantsAll = Boolean(opts && (opts as dns.LookupOptions).all);

      // Literal-IP direkt prüfen (kein DNS nötig)
      const literalFamily = net.isIP(normalizedHost);
      if (literalFamily !== 0) {
        if (!isPublicIpAddress(normalizedHost)) {
          cb(
            new InternalFetchFailure(
              isRedirectHop ? 'blocked-redirect' : 'blocked-ip',
              `Nicht-öffentliche Literal-IP "${normalizedHost}" blockiert.`,
              { finalUrl: target.normalizedUrl, redirectCount }
            ),
            ''
          );
          return;
        }
        if (wantsAll) {
          cb(null, [{ address: normalizedHost, family: literalFamily as 4 | 6 }]);
        } else {
          cb(null, normalizedHost, literalFamily);
        }
        return;
      }

      this.dnsLookupFn(normalizedHost)
        .then((resolved) => {
          if (!Array.isArray(resolved) || resolved.length === 0) {
            cb(
              new InternalFetchFailure(
                'dns-error',
                `DNS lieferte keine IP-Adressen für "${normalizedHost}".`,
                { finalUrl: target.normalizedUrl, redirectCount }
              ),
              ''
            );
            return;
          }

          // ALLE zurückgegebenen Adressen müssen öffentlich und gültig sein!
          for (const entry of resolved) {
            if (!entry?.address || !isPublicIpAddress(entry.address)) {
              cb(
                new InternalFetchFailure(
                  isRedirectHop ? 'blocked-redirect' : 'blocked-ip',
                  `DNS für "${normalizedHost}" lieferte blockierte Ziel-IP "${entry?.address ?? 'unbekannt'}".`,
                  { finalUrl: target.normalizedUrl, redirectCount }
                ),
                ''
              );
              return;
            }
          }

          if (wantsAll) {
            cb(
              null,
              resolved.map((entry) => ({ address: entry.address, family: entry.family }))
            );
          } else {
            cb(null, resolved[0].address, resolved[0].family);
          }
        })
        .catch((err) => {
          cb(
            err instanceof InternalFetchFailure
              ? err
              : new InternalFetchFailure(
                  'dns-error',
                  `DNS-Auflösung für "${normalizedHost}" fehlgeschlagen: ${
                    err instanceof Error ? err.message : String(err)
                  }`,
                  { finalUrl: target.normalizedUrl, redirectCount }
                ),
            ''
          );
        });
    };
  }

  private executeSingleHttpHop(
    target: ValidatedTargetUrl,
    opts: {
      maxBytes: number;
      timeoutMs: number;
      signal: AbortSignal;
      redirectCount: number;
      allowRedirect: boolean;
      acceptedMimeTypes: Set<string>;
      isRedirectHop: boolean;
      allowHttpErrorStatus?: boolean;
    }
  ): Promise<
    | { kind: 'redirect'; statusCode: number; location: string }
    | {
        kind: 'body';
        statusCode: number;
        contentType: string | null;
        contentLength: number | null;
        body: string;
      }
  > {
    return new Promise((resolve, reject) => {
      if (opts.signal.aborted) {
        reject(new DOMException('Aborted', 'AbortError'));
        return;
      }

      let settled = false;
      let req: http.ClientRequest | undefined;
      let activeRes: http.IncomingMessage | undefined;
      let activeDecompressor: Transform | undefined;

      const cleanupListeners = () => {
        opts.signal.removeEventListener('abort', onAbort);
      };

      const failAndCleanup = (err: Error) => {
        if (settled) return;
        settled = true;
        cleanupListeners();
        try {
          activeDecompressor?.destroy();
        } catch {
          // ignore
        }
        try {
          activeRes?.destroy();
        } catch {
          // ignore
        }
        try {
          req?.destroy();
        } catch {
          // ignore
        }
        reject(err);
      };

      const onAbort = () => {
        failAndCleanup(new DOMException('Aborted', 'AbortError'));
      };
      opts.signal.addEventListener('abort', onAbort, { once: true });

      const pinnedLookup = this.createSocketPinnedLookup(
        target,
        opts.isRedirectHop,
        opts.redirectCount
      );

      try {
        req = this.transportFn(
          {
            protocol: target.protocol,
            hostname: target.hostname,
            port: target.port,
            path: target.path,
            method: 'GET',
            headers: {
              'User-Agent': this.userAgent,
              Accept: Array.from(opts.acceptedMimeTypes).join(', '),
              'Accept-Encoding': 'gzip, deflate, br',
              Connection: 'close',
            },
            timeoutMs: opts.timeoutMs,
            ...(target.protocol === 'https:' && target.literalIpFamily === 0
              ? { servername: target.hostname }
              : {}),
            lookup: pinnedLookup,
            signal: opts.signal,
          },
          (res) => {
            activeRes = res;
            const statusCode = typeof res.statusCode === 'number' ? res.statusCode : 0;

            const rawLocation = Array.isArray(res.headers.location)
              ? res.headers.location[0]
              : res.headers.location;

            if (opts.allowRedirect && REDIRECT_STATUS_CODES.has(statusCode) && rawLocation) {
              res.destroy();
              if (!settled) {
                settled = true;
                cleanupListeners();
                resolve({ kind: 'redirect', statusCode, location: rawLocation.trim() });
              }
              return;
            }

            const rawContentType = Array.isArray(res.headers['content-type'])
              ? res.headers['content-type'][0]
              : res.headers['content-type'];
            const { mime, charset } = parseContentTypeAndCharset(rawContentType);

            const rawLengthHeader = Array.isArray(res.headers['content-length'])
              ? res.headers['content-length'][0]
              : res.headers['content-length'];
            const parsedLen =
              typeof rawLengthHeader === 'string' && /^\d+$/.test(rawLengthHeader.trim())
                ? Number(rawLengthHeader.trim())
                : null;
            const contentLength =
              parsedLen !== null && Number.isSafeInteger(parsedLen) ? parsedLen : null;

            if (!opts.allowHttpErrorStatus && (statusCode < 200 || statusCode >= 300)) {
              failAndCleanup(
                new InternalFetchFailure(
                  'http-error',
                  `HTTP-Fehlerstatus ${statusCode} bei Abruf von ${target.normalizedUrl}.`,
                  {
                    finalUrl: target.normalizedUrl,
                    redirectCount: opts.redirectCount,
                    statusCode,
                    contentType: mime,
                    contentLength,
                  }
                )
              );
              return;
            }

            if (!opts.allowHttpErrorStatus || (statusCode >= 200 && statusCode < 300)) {
              if (mime === 'application/pdf') {
                failAndCleanup(
                  new InternalFetchFailure(
                    'unsupported-pdf',
                    'PDF-Dokumente werden in diesem Schritt nicht extrahiert.',
                    {
                      finalUrl: target.normalizedUrl,
                      redirectCount: opts.redirectCount,
                      statusCode,
                      contentType: mime,
                      contentLength,
                    }
                  )
                );
                return;
              }

              if (!mime || !opts.acceptedMimeTypes.has(mime)) {
                failAndCleanup(
                  new InternalFetchFailure(
                    'unsupported-content-type',
                    `Nicht unterstützter Content-Type "${mime ?? 'unbekannt'}".`,
                    {
                      finalUrl: target.normalizedUrl,
                      redirectCount: opts.redirectCount,
                      statusCode,
                      contentType: mime,
                      contentLength,
                    }
                  )
                );
                return;
              }
            }

            if (contentLength !== null && contentLength > opts.maxBytes) {
              failAndCleanup(
                new InternalFetchFailure(
                  'too-large',
                  `Content-Length (${contentLength} Bytes) überschreitet Limit (${opts.maxBytes} Bytes).`,
                  {
                    finalUrl: target.normalizedUrl,
                    redirectCount: opts.redirectCount,
                    statusCode,
                    contentType: mime,
                    contentLength,
                  }
                )
              );
              return;
            }

            const rawEncodingHeader = Array.isArray(res.headers['content-encoding'])
              ? res.headers['content-encoding'][0]
              : res.headers['content-encoding'];
            const encoding = (rawEncodingHeader ?? '').trim().toLowerCase();

            let decompressor: Transform | undefined;
            if (encoding === 'gzip' || encoding === 'x-gzip') {
              decompressor = zlib.createGunzip();
            } else if (encoding === 'deflate') {
              decompressor = zlib.createInflate();
            } else if (encoding === 'br') {
              decompressor = zlib.createBrotliDecompress();
            } else if (encoding !== '' && encoding !== 'identity') {
              failAndCleanup(
                new InternalFetchFailure(
                  'unsupported-content-type',
                  `Nicht unterstützte Content-Encoding "${encoding}".`,
                  {
                    finalUrl: target.normalizedUrl,
                    redirectCount: opts.redirectCount,
                    statusCode,
                    contentType: mime,
                    contentLength,
                  }
                )
              );
              return;
            }
            activeDecompressor = decompressor;

            let rawBytesRead = 0;
            let decodedBytesRead = 0;
            const decodedChunks: Buffer[] = [];
            let firstBytesChecked = Boolean(mime);

            const finishSuccess = () => {
              if (settled) return;
              settled = true;
              cleanupListeners();
              const combined = Buffer.concat(decodedChunks);
              resolve({
                kind: 'body',
                statusCode,
                contentType: mime,
                contentLength,
                body: decodeBufferWithCharset(combined, charset),
              });
            };

            const handleDecodedChunk = (chunk: Buffer) => {
              if (settled) return;
              decodedBytesRead += chunk.length;
              if (decodedBytesRead > opts.maxBytes) {
                failAndCleanup(
                  new InternalFetchFailure(
                    'too-large',
                    `Dekomprimierte Antwort überschreitet Größenlimit (${opts.maxBytes} Bytes).`,
                    {
                      finalUrl: target.normalizedUrl,
                      redirectCount: opts.redirectCount,
                      statusCode,
                      contentType: mime,
                      contentLength,
                    }
                  )
                );
                return;
              }
              if (!firstBytesChecked && chunk.length >= 4) {
                firstBytesChecked = true;
                if (chunk.subarray(0, 5).toString('ascii') === '%PDF-') {
                  failAndCleanup(
                    new InternalFetchFailure(
                      'unsupported-pdf',
                      'PDF-Signatur erkannt — PDF-Extraktion ist in Schritt B deaktiviert.',
                      {
                        finalUrl: target.normalizedUrl,
                        redirectCount: opts.redirectCount,
                        statusCode,
                        contentType: 'application/pdf',
                        contentLength,
                      }
                    )
                  );
                  return;
                }
              }
              decodedChunks.push(chunk);
            };

            if (decompressor) {
              decompressor.on('data', (chunk: Buffer) => {
                handleDecodedChunk(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
              });
              decompressor.on('end', finishSuccess);
              decompressor.on('error', (err) => {
                failAndCleanup(
                  new InternalFetchFailure(
                    'network-error',
                    `Dekompression fehlgeschlagen: ${err.message}`,
                    {
                      finalUrl: target.normalizedUrl,
                      redirectCount: opts.redirectCount,
                      statusCode,
                      contentType: mime,
                      contentLength,
                    }
                  )
                );
              });
            }

            res.on('data', (chunk: Buffer) => {
              if (settled) return;
              const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
              rawBytesRead += buf.length;
              if (rawBytesRead > opts.maxBytes) {
                failAndCleanup(
                  new InternalFetchFailure(
                    'too-large',
                    `Rohdaten-Antwort überschreitet Größenlimit (${opts.maxBytes} Bytes).`,
                    {
                      finalUrl: target.normalizedUrl,
                      redirectCount: opts.redirectCount,
                      statusCode,
                      contentType: mime,
                      contentLength,
                    }
                  )
                );
                return;
              }
              if (decompressor) {
                if (!decompressor.write(buf)) {
                  res.pause();
                  decompressor.once('drain', () => {
                    if (!settled) res.resume();
                  });
                }
              } else {
                handleDecodedChunk(buf);
              }
            });

            res.on('end', () => {
              if (settled) return;
              if (decompressor) {
                decompressor.end();
              } else {
                finishSuccess();
              }
            });

            res.on('error', (err) => {
              failAndCleanup(
                new InternalFetchFailure(
                  'network-error',
                  `Stream-Fehler beim Lesen der Antwort: ${err.message}`,
                  {
                    finalUrl: target.normalizedUrl,
                    redirectCount: opts.redirectCount,
                    statusCode,
                    contentType: mime,
                    contentLength,
                  }
                )
              );
            });
          }
        );

        req.on('timeout', () => {
          failAndCleanup(
            new InternalFetchFailure(
              'timeout',
              `Socket-Timeout nach ${opts.timeoutMs} ms.`,
              {
                finalUrl: target.normalizedUrl,
                redirectCount: opts.redirectCount,
              }
            )
          );
        });

        req.on('error', (err) => {
          if (err instanceof InternalFetchFailure) {
            failAndCleanup(err);
            return;
          }
          if (opts.signal.aborted) {
            failAndCleanup(new DOMException('Aborted', 'AbortError'));
            return;
          }
          failAndCleanup(
            new InternalFetchFailure(
              'network-error',
              `Netzwerkfehler: ${err.message}`,
              {
                finalUrl: target.normalizedUrl,
                redirectCount: opts.redirectCount,
              }
            )
          );
        });

        req.end();
      } catch (err) {
        failAndCleanup(
          err instanceof Error ? err : new Error(String(err || 'Unbekannter Transportfehler'))
        );
      }
    });
  }
}

export const defaultWebFetcher = new WebFetcher();

export async function fetchSafeWebPage(request: WebFetchRequest): Promise<WebFetchResult> {
  return defaultWebFetcher.fetchPage(request);
}
