/** Framework independent, deterministic recommendation matching primitives. */

export interface NormalizedTag { key: string; label: string }

const CANONICAL_TAGS: Readonly<Record<string, NormalizedTag>> = {
  javascript: { key: 'javascript', label: 'JavaScript' }, js: { key: 'javascript', label: 'JavaScript' },
  react: { key: 'react', label: 'React' }, reactjs: { key: 'react', label: 'React' },
  postgresql: { key: 'postgresql', label: 'PostgreSQL' }, postgres: { key: 'postgresql', label: 'PostgreSQL' },
  'node.js': { key: 'node.js', label: 'Node.js' }, node: { key: 'node.js', label: 'Node.js' },
  java: { key: 'java', label: 'Java' },
};

export function normalizeTag(value: unknown, aliases?: Readonly<Record<string, string>>): NormalizedTag | null {
  if (typeof value !== 'string') return null;
  const lower = value.trim().replace(/\s+/g, ' ').toLocaleLowerCase('en');
  if (!lower) return null;
  const key = aliases?.[lower] ?? CANONICAL_TAGS[lower]?.key ?? lower;
  return { key, label: CANONICAL_TAGS[key]?.label ?? CANONICAL_TAGS[lower]?.label ?? titleCase(lower) };
}

function titleCase(value: string): string { return value.replace(/\b\w/g, (letter) => letter.toLocaleUpperCase('en')); }

export function normalizeTags(values: unknown, aliases?: Readonly<Record<string, string>>): NormalizedTag[] {
  if (!Array.isArray(values)) return [];
  const unique = new Map<string, NormalizedTag>();
  for (const value of values) {
    const tag = normalizeTag(value, aliases);
    if (tag && !unique.has(tag.key)) unique.set(tag.key, tag);
  }
  return [...unique.values()];
}

export function calculateSkillSimilarity(left: unknown, right: unknown): number | null {
  const a = new Set(normalizeTags(left).map(({ key }) => key));
  const b = new Set(normalizeTags(right).map(({ key }) => key));
  if (!a.size || !b.size) return null;
  let intersection = 0;
  for (const key of a) if (b.has(key)) intersection++;
  return intersection / new Set([...a, ...b]).size;
}

export type MatchDimension = 'skillAlignment' | 'skillComplementarity' | 'interests' | 'preferredRoles' | 'availability' | 'commitment' | 'otherPreferences';
export type MatchInput = Partial<Record<MatchDimension, { member: unknown; opportunity: unknown }>>;
export type MatchWeights = Record<MatchDimension, number>;
export interface MatchReason { dimension: MatchDimension; code: string; score: number; label: string; details: string[] }
/** Evidence item count is the sum of distinct canonical values across both sides for each evaluated dimension (skill alignment uses the union of skill keys). */
export interface MatchEvidence { sharedSkills: number; memberSkillCount: number; opportunitySkillCount: number; evaluatedDimensions: number; evidenceItemCount: number }
export interface MatchResult {
  score: number; scorePercent: number; evaluatedWeight: number; dataCoveragePercent: number;
  evaluatedDimensions: number; evidenceItemCount: number; evidence: MatchEvidence;
  qualifiesForStrongLabel: boolean; breakdown: Record<MatchDimension, number | null>; reasons: MatchReason[];
}
export interface MatchRequirements { minimumCoveragePercent: number; minimumEvaluatedDimensions: number; minimumEvidenceItems: number }

export const DEFAULT_MATCH_WEIGHTS: Readonly<MatchWeights> = Object.freeze({
  skillAlignment: 0.5, skillComplementarity: 0, interests: 0.2,
  preferredRoles: 0.15, availability: 0.1, commitment: 0.05, otherPreferences: 0,
});
export const DEFAULT_MATCH_REQUIREMENTS: Readonly<MatchRequirements> = Object.freeze({ minimumCoveragePercent: 60, minimumEvaluatedDimensions: 2, minimumEvidenceItems: 2 });

function tags(value: unknown): NormalizedTag[] { return normalizeTags(value); }
function compatibility(a: unknown, b: unknown): { score: number | null; shared: string[] } {
  if (!Array.isArray(a) || !Array.isArray(b)) return { score: null, shared: [] };
  const left = tags(a); const right = tags(b);
  if (!left.length || !right.length) return { score: null, shared: [] };
  const rightKeys = new Set(right.map((tag) => tag.key));
  const shared = left.filter((tag) => rightKeys.has(tag.key)).map((tag) => tag.label);
  return { score: shared.length ? 1 : 0, shared };
}

function dimensionReason(dimension: MatchDimension, score: number, details: string[]): MatchReason | null {
  if (score <= 0 || !details.length) return null;
  const definitions: Partial<Record<MatchDimension, { code: string; prefix: string }>> = {
    skillAlignment: { code: 'SHARED_SKILLS', prefix: 'Shares' }, interests: { code: 'INTEREST_ALIGNMENT', prefix: 'Both express interest in' },
    preferredRoles: { code: 'ROLE_COMPATIBILITY', prefix: 'Preferred role matches' }, availability: { code: 'AVAILABILITY_COMPATIBILITY', prefix: 'Availability matches' },
    commitment: { code: 'COMMITMENT_COMPATIBILITY', prefix: 'Commitment preference matches' }, otherPreferences: { code: 'PREFERENCE_ALIGNMENT', prefix: 'Both prefer' },
  };
  const definition = definitions[dimension];
  if (!definition) return null;
  return { dimension, code: definition.code, score, label: `${definition.prefix} ${details.join(', ')}.`, details };
}

/** Missing dimensions are excluded; coverage is available configured weight, not statistical confidence. */
export function calculateMatchScore(input: MatchInput, weights: MatchWeights = { ...DEFAULT_MATCH_WEIGHTS }, requirements: MatchRequirements = { ...DEFAULT_MATCH_REQUIREMENTS }): MatchResult {
  validateConfiguration(weights, requirements);
  const breakdown = {} as Record<MatchDimension, number | null>;
  const reasons: MatchReason[] = [];
  let weighted = 0; let evaluatedWeight = 0; let evaluatedDimensions = 0; let evidenceItemCount = 0;
  let sharedSkills: string[] = []; let memberSkillCount = 0; let opportunitySkillCount = 0;
  const totalWeight = Object.values(weights).reduce((sum, weight) => sum + (Number.isFinite(weight) && weight > 0 ? weight : 0), 0);
  for (const dimension of Object.keys(weights) as MatchDimension[]) {
    const pair = dimension === 'skillComplementarity' ? undefined : input[dimension];
    let score: number | null = null; let details: string[] = [];
    if (pair && dimension === 'skillAlignment') {
      const member = tags(pair.member); const opportunity = tags(pair.opportunity);
      memberSkillCount = member.length; opportunitySkillCount = opportunity.length;
      score = calculateSkillSimilarity(member.map((tag) => tag.key), opportunity.map((tag) => tag.key));
      const opportunityKeys = new Set(opportunity.map((tag) => tag.key));
      sharedSkills = member.filter((tag) => opportunityKeys.has(tag.key)).map((tag) => tag.label); details = sharedSkills;
      if (score !== null) evidenceItemCount += new Set([...member, ...opportunity].map((tag) => tag.key)).size;
    } else if (pair) {
      const result = compatibility(pair.member, pair.opportunity); score = result.score; details = result.shared;
      if (score !== null) evidenceItemCount += new Set([...tags(pair.member), ...tags(pair.opportunity)].map((tag) => tag.key)).size;
    }
    breakdown[dimension] = score;
    const weight = weights[dimension];
    if (score !== null && Number.isFinite(weight) && weight > 0) {
      weighted += score * weight; evaluatedWeight += weight; evaluatedDimensions++;
      const reason = dimensionReason(dimension, score, details); if (reason) reasons.push(reason);
    }
  }
  const score = evaluatedWeight ? weighted / evaluatedWeight : 0;
  const dataCoveragePercent = totalWeight ? Math.round(evaluatedWeight / totalWeight * 100) : 0;
  const evidence = { sharedSkills: sharedSkills.length, memberSkillCount, opportunitySkillCount, evaluatedDimensions, evidenceItemCount };
  const qualifiesForStrongLabel = dataCoveragePercent >= requirements.minimumCoveragePercent && evaluatedDimensions >= requirements.minimumEvaluatedDimensions && evidenceItemCount >= requirements.minimumEvidenceItems;
  return { score, scorePercent: Math.round(score * 100), evaluatedWeight, dataCoveragePercent, evaluatedDimensions, evidenceItemCount, evidence, qualifiesForStrongLabel, breakdown, reasons };
}

function validateConfiguration(weights: MatchWeights, requirements: MatchRequirements): void {
  const dimensions: MatchDimension[] = ['skillAlignment', 'skillComplementarity', 'interests', 'preferredRoles', 'availability', 'commitment', 'otherPreferences'];
  for (const dimension of dimensions) {
    const weight = weights[dimension];
    if (typeof weight !== 'number' || !Number.isFinite(weight) || weight < 0) throw new RangeError(`Invalid match weight for ${dimension}`);
  }
  const totalWeight = dimensions.reduce((sum, dimension) => sum + weights[dimension], 0);
  if (!Number.isFinite(totalWeight) || totalWeight <= 0) throw new RangeError('Match weights must have a finite positive total');
  if (!Number.isFinite(requirements.minimumCoveragePercent) || requirements.minimumCoveragePercent < 0 || requirements.minimumCoveragePercent > 100) throw new RangeError('minimumCoveragePercent must be between 0 and 100');
  if (!Number.isInteger(requirements.minimumEvaluatedDimensions) || requirements.minimumEvaluatedDimensions < 0 || requirements.minimumEvaluatedDimensions > dimensions.filter((dimension) => weights[dimension] > 0).length) throw new RangeError('minimumEvaluatedDimensions must fit the number of positively weighted dimensions');
  if (!Number.isInteger(requirements.minimumEvidenceItems) || requirements.minimumEvidenceItems < 0) throw new RangeError('minimumEvidenceItems must be a non-negative integer');
}

export interface RankedMatch<T> { item: T; match: MatchResult; relevantSkillMatches: number; stableId: string | null }
/** Ranking inputs must be JSON-like values: null, strings, booleans, finite numbers, arrays, and plain records. Cycles and unsupported values are encoded as stable markers for tie-breaking. */
export function rankMatches<T>(items: T[], getMatch: (item: T) => MatchResult, getId: (item: T) => unknown, getRelevantSkillMatches: (item: T) => number = () => 0): RankedMatch<T>[] {
  const ranked = items.map((item) => {
    const result = getMatch(item); const id = getId(item); const skills = getRelevantSkillMatches(item);
    return { item, match: { ...result, score: Number.isFinite(result.score) ? result.score : 0 }, relevantSkillMatches: Number.isFinite(skills) ? skills : 0, stableId: typeof id === 'string' && id.trim() ? id.trim() : null, fallback: stableSerialize(item) };
  });
  return ranked.sort((a, b) => b.match.score - a.match.score || b.relevantSkillMatches - a.relevantSkillMatches || compareLexically(a.stableId ?? '', b.stableId ?? '') || compareLexically(a.fallback, b.fallback))
    .map(({ fallback: _fallback, ...match }) => match);
}

function compareLexically(left: string, right: string): number { return left < right ? -1 : left > right ? 1 : 0; }

function stableSerialize(value: unknown, ancestors = new WeakSet<object>()): string {
  if (value === null) return 'null';
  if (typeof value === 'string') return `string:${JSON.stringify(value)}`;
  if (typeof value === 'boolean') return `boolean:${value ? '1' : '0'}`;
  if (typeof value === 'number') return Number.isFinite(value) ? `number:${value}` : `number:${String(value)}`;
  if (typeof value === 'undefined') return 'undefined';
  if (typeof value === 'bigint') return `bigint:${value.toString()}`;
  if (typeof value === 'symbol') return `symbol:${value.description ?? ''}`;
  if (typeof value === 'function') return `function:${value.name || 'anonymous'}`;
  if (typeof value !== 'object') return `unsupported:${typeof value}`;
  if (ancestors.has(value)) return '[Circular]';
  ancestors.add(value);
  try {
    if (Array.isArray(value)) return `[${value.map((item) => stableSerialize(item, ancestors)).join(',')}]`;
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) return `[Unsupported:${proto?.constructor?.name ?? 'Object'}]`;
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort(compareLexically).map((key) => `${JSON.stringify(key)}:${stableSerialize(record[key], ancestors)}`).join(',')}}`;
  } catch {
    return '[Unsupported:Object]';
  } finally {
    ancestors.delete(value);
  }
}
