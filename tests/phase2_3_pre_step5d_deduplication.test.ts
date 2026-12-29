import { evaluateResearchDuplication, normalizeResearchText, shareCoreResearchIntent } from '../src/services/brain/pseDeduplicationEngine';
import type { ResearchCase } from '../src/types/pse';
import type { LearningGoal, LearningTask, KnowledgeEntry } from '../src/types/brain';

console.log('=== RUNNING PSE DEDUPLICATION ENGINE UNIT TESTS ===');

let passed = 0;
let total = 0;

function assert(condition: boolean, msg: string) {
  total++;
  if (condition) {
    passed++;
    console.log(`  [PASS] ${msg}`);
  } else {
    console.error(`  [FAIL] ${msg}`);
    throw new Error(`Assertion failed: ${msg}`);
  }
}

// 1. Text normalization & intent
assert(normalizeResearchText('  Wie funktioniert die Supraleitung bei 300K? ') === 'wie funktioniert die supraleitung bei 300k', 'Normalizes text correctly');
assert(shareCoreResearchIntent('Thermische Supraleitung bei Raumtemperatur', 'Thermische Supraleitung bei Raumtemperatur') === true, 'Identifies exact core intent');
assert(shareCoreResearchIntent('Thermische Supraleitung bei Raumtemperatur', 'Ganz anderes Thema über Quantenmechanik') === false, 'Separates distinct topics');

// 2. Exact match & active overlap vs independent novel
const existingCase: ResearchCase = {
  id: 'rcase_123',
  title: 'Supraleitung bei 300K',
  domain: 'Physik',
  relatedDomains: ['Technik'],
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  stage: 'gap-detected',
  researchQuestion: 'Wie funktioniert die Supraleitung bei 300K?',
  subQuestions: [],
  sources: [],
  evidenceClaims: [],
  hypotheses: [],
  perspectiveNotes: [],
  apiCallsUsed: 0,
  maxApiCalls: 5,
  errorHistory: [],
  linkedEntryIds: [],
};

const res1 = evaluateResearchDuplication(
  { id: 'rcase_123', question: 'Wie funktioniert die Supraleitung bei 300K?', domain: 'Physik' },
  { existingCases: [existingCase] }
);
assert(res1.verdict === 'exact-match', 'Detects exact case ID match');

const res2 = evaluateResearchDuplication(
  { question: 'Wie funktioniert die Supraleitung bei 300K?', domain: 'Physik' },
  { existingCases: [existingCase] }
);
assert(res2.verdict === 'exact-match', 'Detects exact match for identical question');

const res2b = evaluateResearchDuplication(
  { question: 'Supraleitung bei Raumtemperatur', domain: 'Physik' },
  { existingCases: [existingCase] }
);
assert(res2b.verdict === 'active-overlap', 'Detects active overlap for similar phrasing');

// 3. Refuted / historical cases
const historicalCase: ResearchCase = {
  ...existingCase,
  id: 'rcase_rejected',
  stage: 'rejected',
  researchQuestion: 'Perpetuum mobile aus Magneten',
};
const res3 = evaluateResearchDuplication(
  { question: 'Perpetuum mobile aus Magneten', domain: 'Physik' },
  { existingCases: [historicalCase] }
);
assert(res3.verdict === 'refuted-historical', 'Identifies historical rejected case correctly');

// 4. LearningGoals & Tasks overlap
const goal: LearningGoal = {
  id: 'goal_1',
  title: 'Thermodynamik im Vakuum',
  domain: 'Physik',
  relatedDomains: [],
  rationale: 'Test',
  importanceScore: 80,
  urgencyScore: 80,
  estimatedApiCalls: 2,
  targetMastery: 75,
  status: 'active',
  linkedTaskIds: [],
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

const res4 = evaluateResearchDuplication(
  { question: 'Thermodynamik im Vakuum', domain: 'Physik' },
  { existingGoals: [goal] }
);
assert(res4.verdict === 'active-overlap', 'Detects overlap with existing LearningGoal');

// 5. Uncertain fallback for short question
const res5 = evaluateResearchDuplication(
  { question: 'Wasser', domain: 'Chemie' },
  {}
);
assert(res5.verdict === 'uncertain', 'Returns uncertain for very short candidate question');

// 6. Independent novel case
const res6 = evaluateResearchDuplication(
  { question: 'Photosynthese Quanteneffekte bei Pflanzen', domain: 'Biologie' },
  { existingCases: [existingCase], existingGoals: [goal] }
);
assert(res6.verdict === 'independent-novel', 'Classifies genuinely new question as independent-novel');

console.log(`\nSUMME: ${passed}/${total} Deduplication Engine Tests bestanden.`);
