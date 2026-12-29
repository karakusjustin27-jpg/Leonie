import type {
  KnowledgeEntry,
  QuizOutcome,
  VerificationMode,
} from '../../types/brain';
import { resolveApiUrl } from '../chatClient';

export interface GeneratedVerificationTask {
  prompt: string;
  expectedPoints: string[];
}

export interface EvaluatedVerificationResult {
  outcome: QuizOutcome;
  score: number;
  transferScore?: number;
  reasoningCheck: string;
  contradictionsFound: string[];
  correctionHint: string;
}

export async function generateVerificationTask(
  entry: KnowledgeEntry,
  mode: Extract<VerificationMode, 'transfer' | 'contradiction' | 'comprehension' | 'hypothesis-check'>,
  crossContext = '',
  priorPrompts: string[] = []
): Promise<GeneratedVerificationTask> {
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), 14000);
  try {
    const res = await fetch(resolveApiUrl('/api/brain/verify'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      cache: 'no-store',
      credentials: 'same-origin',
      body: JSON.stringify({
        action: 'generate',
        mode,
        entry: {
          title: entry.title,
          domain: entry.domain,
          content: entry.content,
          category: entry.category,
        },
        crossContext,
        priorPrompts,
      }),
      signal: ctrl.signal,
    });
    const data = (await res.json().catch(() => null)) as
      | (Partial<GeneratedVerificationTask> & { error?: string })
      | null;
    if (!res.ok) {
      throw new Error(data?.error || `Prüfaufgabe fehlgeschlagen (HTTP ${res.status}).`);
    }
    if (!data) {
      throw new Error('Keine Antwort vom Server erhalten.');
    }
    const prompt = typeof data.prompt === 'string' ? data.prompt.trim() : '';
    if (!prompt) {
      throw new Error('Es wurde keine Prüfaufgabe zurückgegeben.');
    }
    const expectedPoints = Array.isArray(data.expectedPoints)
      ? data.expectedPoints.filter((s): s is string => typeof s === 'string' && s.trim().length > 0).slice(0, 4)
      : [];
    return { prompt, expectedPoints };
  } catch (err) {
    if (ctrl.signal.aborted) {
      throw new Error('Zeitüberschreitung beim Erzeugen der Prüfaufgabe (14 s).');
    }
    throw err instanceof Error ? err : new Error('Prüfaufgabe konnte nicht erstellt werden.');
  } finally {
    window.clearTimeout(timer);
  }
}

export async function evaluateVerificationAnswer(
  entry: KnowledgeEntry,
  mode: Extract<VerificationMode, 'transfer' | 'contradiction' | 'self-critique' | 'comprehension' | 'hypothesis-check'>,
  prompt: string,
  expectedPoints: string[],
  givenAnswer: string,
  crossContext = ''
): Promise<EvaluatedVerificationResult> {
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), 14000);
  try {
    const res = await fetch(resolveApiUrl('/api/brain/verify'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      cache: 'no-store',
      credentials: 'same-origin',
      body: JSON.stringify({
        action: 'evaluate',
        mode,
        entry: {
          title: entry.title,
          domain: entry.domain,
          content: entry.content,
          category: entry.category,
        },
        crossContext,
        prompt,
        expectedPoints,
        givenAnswer,
      }),
      signal: ctrl.signal,
    });
    const data = (await res.json().catch(() => null)) as
      | (Partial<EvaluatedVerificationResult> & { error?: string })
      | null;
    if (!res.ok) {
      throw new Error(data?.error || `Selbstüberprüfung fehlgeschlagen (HTTP ${res.status}).`);
    }
    if (!data) {
      throw new Error('Ungültige Serverantwort bei der Selbstüberprüfung.');
    }
    const outcome: QuizOutcome =
      data.outcome === 'passed' || data.outcome === 'partial' || data.outcome === 'failed'
        ? data.outcome
        : 'failed';
    if (typeof data.score !== 'number' || !Number.isFinite(data.score)) {
      throw new Error('Bewertung unvollständig: kein gültiger numerischer Score erhalten.');
    }
    const score = Math.max(0, Math.min(100, Math.round(data.score)));
    // LEONIE 4.3.2: Never copy transferScore from score; only accept explicit finite transferScore in transfer mode.
    const hasExplicitTransferScore =
      mode === 'transfer' &&
      typeof data.transferScore === 'number' &&
      Number.isFinite(data.transferScore);
    if (mode === 'transfer' && !hasExplicitTransferScore) {
      throw new Error('Transfer-Bewertung unvollständig: kein expliziter Transfer-Score erhalten.');
    }
    const transferScore = hasExplicitTransferScore
      ? Math.max(0, Math.min(100, Math.round(data.transferScore as number)))
      : undefined;
    return {
      outcome,
      score,
      ...(typeof transferScore === 'number' ? { transferScore } : {}),
      reasoningCheck: String(data.reasoningCheck || '').trim() || 'Prüfung abgeschlossen.',
      contradictionsFound: Array.isArray(data.contradictionsFound)
        ? data.contradictionsFound.filter((s): s is string => typeof s === 'string' && s.trim().length > 0).slice(0, 5)
        : [],
      correctionHint: String(data.correctionHint || '').trim(),
    };
  } catch (err) {
    if (ctrl.signal.aborted) {
      throw new Error('Zeitüberschreitung bei der Selbstüberprüfung (14 s).');
    }
    throw err instanceof Error ? err : new Error('Selbstüberprüfung fehlgeschlagen.');
  } finally {
    window.clearTimeout(timer);
  }
}
