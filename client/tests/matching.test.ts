import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateMatchScore, calculateSkillSimilarity, DEFAULT_MATCH_WEIGHTS, normalizeTags, rankMatches, type MatchWeights } from '../src/utils/matching.js';

test('normalization is safe, deduplicates and emits canonical display labels', () => {
  assert.deepEqual(normalizeTags([' JS ', 'js', 'JavaScript', 'ReactJS', 'React', null, '']), [
    { key: 'javascript', label: 'JavaScript' }, { key: 'react', label: 'React' },
  ]);
  assert.deepEqual(normalizeTags(undefined), []);
  assert.equal(calculateSkillSimilarity(['Java'], ['JavaScript']), 0);
});

test('Jaccard preserves exact mathematics, aliases and unrelated profiles', () => {
  assert.equal(calculateSkillSimilarity(['Python', 'Flask'], ['Python', 'Flask']), 1);
  assert.equal(calculateSkillSimilarity(['Python', 'Flask'], ['Python', 'React']), 1 / 3);
  assert.equal(calculateSkillSimilarity(['Python'], ['Go', 'Rust']), 0);
  assert.equal(calculateSkillSimilarity([], ['Python']), null);
  assert.equal(calculateSkillSimilarity(['JS', 'ReactJS'], ['JavaScript', 'React']), 1);
});

test('duplicates and long unrelated tag lists do not inflate similarity', () => {
  assert.equal(calculateSkillSimilarity(['Python', 'python', ' PYTHON'], ['PYTHON']), 1);
  const extended = calculateSkillSimilarity(['Python', 'Flask'], ['Python', 'Flask', ...Array.from({ length: 100 }, (_, i) => `unrelated-${i}`)]);
  assert.ok(extended !== null && extended < 1);
});

test('unsupported complementarity is never scored or explained, even with unrelated inputs', () => {
  const result = calculateMatchScore({
    skillAlignment: { member: ['Frontend'], opportunity: ['Networking'] },
    skillComplementarity: { member: ['Frontend'], opportunity: ['Networking'] },
  });
  assert.equal(result.breakdown.skillAlignment, 0);
  assert.equal(result.breakdown.skillComplementarity, null);
  assert.equal(result.reasons.some((reason) => reason.dimension === 'skillComplementarity'), false);
});

test('sparse shared skill reports mathematical score and weak evidence separately', () => {
  const result = calculateMatchScore({ skillAlignment: { member: ['Python'], opportunity: ['Python'] } });
  assert.equal(result.score, 1);
  assert.equal(result.evidence.sharedSkills, 1);
  assert.equal(result.evidence.memberSkillCount, 1);
  assert.equal(result.evidence.opportunitySkillCount, 1);
  assert.equal(result.dataCoveragePercent, 50);
  assert.equal(result.qualifiesForStrongLabel, false);
});

test('high partial score has explicit low coverage and cannot qualify strongly', () => {
  const result = calculateMatchScore({
    skillAlignment: { member: ['Python'], opportunity: ['Python'] },
    interests: { member: ['security'], opportunity: ['security'] },
  });
  assert.equal(result.score, 1);
  assert.equal(result.dataCoveragePercent, 70);
  assert.equal(result.qualifiesForStrongLabel, true);
  const lowCoverage = calculateMatchScore({ skillAlignment: { member: ['Python'], opportunity: ['Python'] } });
  assert.equal(lowCoverage.dataCoveragePercent, 50);
  assert.equal(lowCoverage.qualifiesForStrongLabel, false);
});

test('missing dimensions are excluded; evidence and coverage are not called confidence', () => {
  const result = calculateMatchScore({ skillAlignment: { member: ['Python', 'Flask'], opportunity: ['Python', 'React'] } });
  assert.equal(result.evaluatedWeight, DEFAULT_MATCH_WEIGHTS.skillAlignment);
  assert.equal(result.dataCoveragePercent, 50);
  assert.equal(result.evaluatedDimensions, 1);
  assert.equal(result.breakdown.interests, null);
  assert.equal(result.evidence.evidenceItemCount, 3);
  assert.equal(calculateMatchScore({}).score, 0);
});

test('reasons use evidence-bearing structured descriptions for scored positive dimensions', () => {
  const result = calculateMatchScore({
    skillAlignment: { member: ['Python', 'React'], opportunity: ['Python', 'React'] },
    interests: { member: ['Cybersecurity'], opportunity: ['cybersecurity'] },
    preferredRoles: { member: ['Backend Developer'], opportunity: ['Backend Developer'] },
    commitment: { member: ['Long-term'], opportunity: ['Short-term'] },
  });
  assert.ok(result.reasons.some((reason) => reason.code === 'SHARED_SKILLS' && reason.label.includes('Python, React')));
  assert.ok(result.reasons.some((reason) => reason.code === 'INTEREST_ALIGNMENT' && reason.label.includes('Cybersecurity')));
  assert.ok(result.reasons.some((reason) => reason.code === 'ROLE_COMPATIBILITY' && reason.label.includes('Backend Developer')));
  assert.ok(!result.reasons.some((reason) => reason.dimension === 'skillComplementarity'));
  assert.ok(result.reasons.every((reason) => result.breakdown[reason.dimension] === reason.score));
});

test('custom weights and configurable strong-label requirements work', () => {
  const weights: MatchWeights = { ...DEFAULT_MATCH_WEIGHTS, skillAlignment: 0.25, interests: 0.75, preferredRoles: 0, availability: 0, commitment: 0 };
  const result = calculateMatchScore({
    skillAlignment: { member: ['Python'], opportunity: ['Python'] },
    interests: { member: ['AI'], opportunity: ['AI'] },
  }, weights, { minimumCoveragePercent: 80, minimumEvaluatedDimensions: 2, minimumEvidenceItems: 2 });
  assert.equal(result.score, 1);
  assert.equal(result.qualifiesForStrongLabel, true);
});

test('evidence item count uses distinct canonical values across both skill profiles', () => {
  const shared = calculateMatchScore({ skillAlignment: { member: ['Python', 'JS'], opportunity: ['Python', 'JavaScript', 'React'] } });
  assert.equal(shared.evidence.evidenceItemCount, 3);
  assert.equal(shared.evidence.sharedSkills, 2);
  const nonShared = calculateMatchScore({ skillAlignment: { member: ['Go', 'Rust'], opportunity: ['Python', 'Java'] } });
  assert.equal(nonShared.evidence.evidenceItemCount, 4);
  assert.equal(nonShared.evidence.sharedSkills, 0);
});

test('invalid weights and thresholds are rejected instead of producing scores', () => {
  const valid = { ...DEFAULT_MATCH_WEIGHTS };
  for (const invalid of [NaN, Infinity, -0.1]) {
    assert.throws(() => calculateMatchScore({}, { ...valid, interests: invalid }), RangeError);
  }
  assert.throws(() => calculateMatchScore({}, { ...valid, skillAlignment: 0, interests: 0, preferredRoles: 0, availability: 0, commitment: 0 }), RangeError);
  assert.throws(() => calculateMatchScore({}, valid, { minimumCoveragePercent: 101, minimumEvaluatedDimensions: 1, minimumEvidenceItems: 1 }), RangeError);
  assert.throws(() => calculateMatchScore({}, valid, { minimumCoveragePercent: NaN, minimumEvaluatedDimensions: 1, minimumEvidenceItems: 1 }), RangeError);
  assert.throws(() => calculateMatchScore({}, valid, { minimumCoveragePercent: 50, minimumEvaluatedDimensions: 99, minimumEvidenceItems: 1 }), RangeError);
  assert.throws(() => calculateMatchScore({}, valid, { minimumCoveragePercent: 50, minimumEvaluatedDimensions: 1.5, minimumEvidenceItems: 1 }), RangeError);
  assert.throws(() => calculateMatchScore({}, valid, { minimumCoveragePercent: 50, minimumEvaluatedDimensions: 1, minimumEvidenceItems: -1 }), RangeError);
});

test('ranking safely handles circular and unsupported values in JSON-like input contract', () => {
  const circular: { id: string; self?: unknown } = { id: 'cycle' }; circular.self = circular;
  const items = [circular, { id: 'date', value: new Date(0) }, { id: 'record', value: { a: 1 } }];
  const ranked = rankMatches(items, () => ({ score: 0 } as ReturnType<typeof calculateMatchScore>), (item) => item.id);
  assert.equal(ranked.length, 3);
});

test('fallback ordering uses locale-independent lexical comparison', () => {
  const items = [{ name: 'a' }, { name: 'A' }, { name: 'ä' }, { name: 'z' }];
  const run = (values: typeof items) => rankMatches(values, () => ({ score: 0 } as ReturnType<typeof calculateMatchScore>), () => null).map(({ item }) => item.name);
  assert.deepEqual(run(items), ['A', 'a', 'z', 'ä']);
  assert.deepEqual(run([...items].reverse()), ['A', 'a', 'z', 'ä']);
});

test('ranking safely orders missing and duplicate IDs, NaN, Infinity and equal scores', () => {
  const items = [
    { id: 'same', name: 'zulu', score: NaN, skills: Infinity },
    { id: 'same', name: 'alpha', score: Infinity, skills: NaN },
    { id: undefined, name: 'missing-z', score: 0.5, skills: 2 },
    { id: null, name: 'missing-a', score: 0.5, skills: 2 },
  ];
  const rank = () => rankMatches(items, (item) => ({ score: item.score } as ReturnType<typeof calculateMatchScore>), (item) => item.id, (item) => item.skills).map(({ item }) => item.name);
  assert.deepEqual(rank(), ['missing-a', 'missing-z', 'alpha', 'zulu']);
  assert.deepEqual(rank(), rank());
  assert.ok(rankMatches(items, (item) => ({ score: item.score } as ReturnType<typeof calculateMatchScore>), (item) => item.id).every((entry) => Number.isFinite(entry.match.score)));
});
