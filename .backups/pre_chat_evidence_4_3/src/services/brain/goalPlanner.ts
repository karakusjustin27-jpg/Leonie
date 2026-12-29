import type {
  KnowledgeDomain,
  KnowledgeEntry,
  LearningErrorRecord,
  LearningGoal,
  LearningTask,
  VerificationRecord,
} from '../../types/brain';
import { CORE_SCIENCE_DOMAINS } from '../../types/brain';
import { createBrainId } from './knowledgeStore';
import { getDomainMaturityStats } from './knowledgeGraph';

export function computeGoalScores(
  domain: KnowledgeDomain,
  knowledge: KnowledgeEntry[],
  tasks: LearningTask[],
  errors: LearningErrorRecord[],
  verifications: VerificationRecord[]
): {
  importanceScore: number;
  urgencyScore: number;
  estimatedApiCalls: number;
  rationale: string;
  relatedDomains: KnowledgeDomain[];
} {
  const domainEntries = knowledge.filter((e) => e.domain === domain);
  const verifiedCount = domainEntries.filter((e) => e.status === 'verified').length;
  const openTasks = tasks.filter((t) => t.domain === domain && t.status === 'queued').length;
  const persistentGaps = tasks.filter((t) => t.domain === domain && t.persistentGap).length;
  const domainErrors = errors.filter((er) =>
    er.topic.toLowerCase().includes(domain.toLowerCase())
  ).length;
  const domainVerifications = verifications.filter((v) => v.domain === domain);
  const failedVerifications = domainVerifications.filter((v) => v.outcome !== 'passed').length;

  const avgMastery =
    domainEntries.length > 0
      ? Math.round(
          domainEntries.reduce((acc, e) => acc + (e.masteryScore ?? 0), 0) / domainEntries.length
        )
      : 0;

  // Importance: low verified coverage + high cross-domain impact + open learning need
  let importance = 55;
  if (verifiedCount < 2) importance += 30;
  else if (verifiedCount < 4) importance += 15;
  if (avgMastery < 30) importance += 10;
  importance = Math.max(10, Math.min(100, importance));

  // Urgency: persistent gaps, failed verifications, documented errors, queued tasks
  let urgency = 35;
  urgency += Math.min(35, persistentGaps * 20);
  urgency += Math.min(20, failedVerifications * 10);
  urgency += Math.min(15, domainErrors * 5);
  urgency += Math.min(15, openTasks * 6);
  urgency = Math.max(10, Math.min(100, urgency));

  const relatedSet = new Set<KnowledgeDomain>();
  const byId = new Map(knowledge.map((e) => [e.id, e]));
  for (const e of domainEntries) {
    for (const tid of [...e.relatedIds, ...(e.relations ?? []).map((r) => r.toId)]) {
      const target = byId.get(tid);
      if (target && target.domain !== domain) relatedSet.add(target.domain);
    }
  }

  const reasons: string[] = [];
  if (verifiedCount < 2) reasons.push(`erst ${verifiedCount} verifizierte Einträge`);
  if (persistentGaps > 0) reasons.push(`${persistentGaps} hartnäckige Lücke(n)`);
  if (failedVerifications > 0) reasons.push(`${failedVerifications} offene Prüfungsfehler`);
  if (avgMastery < 30) reasons.push(`Mastery bei ${avgMastery} %`);
  if (reasons.length === 0) reasons.push('Vertiefung und Transfer-Verständnis ausbauen');

  return {
    importanceScore: importance,
    urgencyScore: urgency,
    estimatedApiCalls: verifiedCount < 2 ? 2 : 1,
    rationale: `${domain}: ${reasons.join(' · ')}.`,
    relatedDomains: Array.from(relatedSet).slice(0, 3),
  };
}

export function createLearningGoal(input: {
  title: string;
  domain: KnowledgeDomain;
  relatedDomains?: KnowledgeDomain[];
  rationale: string;
  importanceScore: number;
  urgencyScore: number;
  estimatedApiCalls?: number;
  targetMastery?: number;
}): LearningGoal {
  const now = new Date().toISOString();
  return {
    id: createBrainId('goal'),
    title: input.title.trim().slice(0, 120),
    domain: input.domain,
    relatedDomains: input.relatedDomains ?? [],
    rationale: input.rationale.trim().slice(0, 240),
    importanceScore: Math.max(0, Math.min(100, Math.round(input.importanceScore))),
    urgencyScore: Math.max(0, Math.min(100, Math.round(input.urgencyScore))),
    estimatedApiCalls: Math.max(1, Math.min(4, Math.round(input.estimatedApiCalls ?? 1))),
    status: 'active',
    linkedTaskIds: [],
    targetMastery: Math.max(40, Math.min(100, Math.round(input.targetMastery ?? 70))),
    createdAt: now,
    updatedAt: now,
  };
}

export function suggestLearningGoals(
  knowledge: KnowledgeEntry[],
  tasks: LearningTask[],
  errors: LearningErrorRecord[],
  verifications: VerificationRecord[],
  existingGoals: LearningGoal[]
): LearningGoal[] {
  const activeDomains = new Set(
    existingGoals.filter((g) => g.status === 'active').map((g) => g.domain)
  );
  const stats = getDomainMaturityStats(knowledge, verifications);
  const ranked = CORE_SCIENCE_DOMAINS.map((domain) => {
    const stat = stats.find((s) => s.domain === domain);
    const scored = computeGoalScores(domain, knowledge, tasks, errors, verifications);
    const combined = Math.round(scored.importanceScore * 0.6 + scored.urgencyScore * 0.4);
    return { domain, stat, scored, combined };
  }).sort((a, b) => b.combined - a.combined);

  const created: LearningGoal[] = [];
  for (const item of ranked) {
    if (activeDomains.has(item.domain)) continue;
    if (created.length >= 2) break;
    const goal = createLearningGoal({
      title: `Verständnis in ${item.domain} stärken`,
      domain: item.domain,
      relatedDomains: item.scored.relatedDomains,
      rationale: item.scored.rationale,
      importanceScore: item.scored.importanceScore,
      urgencyScore: item.scored.urgencyScore,
      estimatedApiCalls: item.scored.estimatedApiCalls,
      targetMastery: 65,
    });
    created.push(goal);
  }
  return created;
}

export function recomputeGoalStatuses(
  goals: LearningGoal[],
  knowledge: KnowledgeEntry[]
): LearningGoal[] {
  const now = new Date().toISOString();
  return goals.map((goal) => {
    if (goal.status === 'paused') return goal;
    const entries = knowledge.filter((e) => e.domain === goal.domain);
    const verified = entries.filter((e) => e.status === 'verified').length;
    const avgMastery =
      entries.length > 0
        ? Math.round(entries.reduce((acc, e) => acc + (e.masteryScore ?? 0), 0) / entries.length)
        : 0;
    const reached = verified >= 2 && avgMastery >= goal.targetMastery;
    if (reached && goal.status !== 'completed') {
      return { ...goal, status: 'completed', updatedAt: now };
    }
    return goal;
  });
}

export function pickHighestValueGoal(goals: LearningGoal[]): LearningGoal | null {
  const active = goals.filter((g) => g.status === 'active');
  if (active.length === 0) return null;
  return [...active].sort(
    (a, b) =>
      b.importanceScore * 0.6 +
      b.urgencyScore * 0.4 -
      (a.importanceScore * 0.6 + a.urgencyScore * 0.4)
  )[0];
}
