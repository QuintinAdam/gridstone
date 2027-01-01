import type { CollectionCategory, CollectionLogItem, CollectionRarity } from '@gridstone/core';

export type { CollectionCategory, CollectionLogItem, CollectionRarity };

export interface CollectionEvaluationMetrics {
  greenMerges: number;
  zeroDriftPrs: number;
  cleanSweepRepos: number;
  redGreenProofs: number;
  firstPassApprovals: number;
  piiGuardSaves: number;
  circuitBreakersHonored: number;
  budgetUnderCeilingRuns: number;
  compactContextSaves: number;
  economyTierRuns: number;
  zeroForcePushPrs: number;
  maxReposInSingleDay: number;
  maxConcurrentGreenWorktrees: number;
  crossRepoLinkedPrs: number;
  slayerCompletions: number;
  clueTrailsCompleted: number;
  ironmanShips: number;
  hardcoreStreakBest: number;
  customPipelinesMerged: number;
  customSkillsValidated: number;
  conformanceTestedPlugins: number;
  highestSkillLevel: number;
}

export interface CollectionCatalogEntry {
  itemId: string;
  category: CollectionCategory;
  name: string;
  description: string;
  rarity: CollectionRarity;
  isUnlocked: (metrics: CollectionEvaluationMetrics) => boolean;
}

export const COLLECTION_CATALOG: readonly CollectionCatalogEntry[] = [
  // Craftsmanship (6)
  {
    itemId: 'first-stone-laid',
    category: 'craftsmanship',
    name: 'First Stone Laid',
    description: 'Complete your first verified green merge.',
    rarity: 'common',
    isUnlocked: (m) => m.greenMerges >= 1,
  },
  {
    itemId: 'first-zero-drift-pr',
    category: 'craftsmanship',
    name: 'First Zero-Drift PR',
    description: 'Merge a pull request with zero unplanned file drift.',
    rarity: 'common',
    isUnlocked: (m) => m.zeroDriftPrs >= 1,
  },
  {
    itemId: 'ten-green-merges',
    category: 'craftsmanship',
    name: '10 Green Merges',
    description: 'Merge 10 pull requests with green verification checks.',
    rarity: 'uncommon',
    isUnlocked: (m) => m.greenMerges >= 10,
  },
  {
    itemId: 'clean-sweep',
    category: 'craftsmanship',
    name: 'Clean Sweep',
    description: 'Pass lint, typecheck, tests, and audit in a single run.',
    rarity: 'rare',
    isUnlocked: (m) => m.cleanSweepRepos >= 1,
  },
  {
    itemId: 'red-to-green',
    category: 'craftsmanship',
    name: 'Red to Green',
    description: 'Submit a verified failing-test to passing-test proof.',
    rarity: 'common',
    isUnlocked: (m) => m.redGreenProofs >= 1,
  },
  {
    itemId: 'first-pass-counsel',
    category: 'craftsmanship',
    name: 'First-Pass Counsel',
    description: 'Earn a first-pass PR approval without revision cycles.',
    rarity: 'uncommon',
    isUnlocked: (m) => m.firstPassApprovals >= 1,
  },

  // Discipline & Safety (6)
  {
    itemId: 'pii-guard-save',
    category: 'discipline',
    name: 'PII Guard Save',
    description: 'Catch and remediate a secret or PII finding before merge.',
    rarity: 'uncommon',
    isUnlocked: (m) => m.piiGuardSaves >= 1,
  },
  {
    itemId: 'circuit-breaker-honored',
    category: 'discipline',
    name: 'Circuit Breaker Honored',
    description: 'Respect a drift or budget breaker stop instead of forcing through.',
    rarity: 'common',
    isUnlocked: (m) => m.circuitBreakersHonored >= 1,
  },
  {
    itemId: 'budget-alchemist',
    category: 'discipline',
    name: 'Budget Alchemist',
    description: 'Ship a verified run strictly beneath its budget ceiling.',
    rarity: 'uncommon',
    isUnlocked: (m) => m.budgetUnderCeilingRuns >= 1,
  },
  {
    itemId: 'lean-context',
    category: 'discipline',
    name: 'Lean Context',
    description: 'Compact context below 80% before a green verified completion.',
    rarity: 'common',
    isUnlocked: (m) => m.compactContextSaves >= 1,
  },
  {
    itemId: 'right-sized-tier',
    category: 'discipline',
    name: 'Right-Sized Tier',
    description: 'Use an economy or local model tier for a verified audit or task.',
    rarity: 'uncommon',
    isUnlocked: (m) => m.economyTierRuns >= 1,
  },
  {
    itemId: 'zero-force-etiquette',
    category: 'discipline',
    name: 'Zero-Force Etiquette',
    description: 'Merge a reviewed PR without any post-review force-push.',
    rarity: 'common',
    isUnlocked: (m) => m.zeroForcePushPrs >= 1,
  },

  // Multi-Repo & Flow (6)
  {
    itemId: 'multi-repo-day',
    category: 'multirepo',
    name: 'Multi-Repo Day',
    description: 'Complete verified runs across 2+ repositories in one UTC day.',
    rarity: 'uncommon',
    isUnlocked: (m) => m.maxReposInSingleDay >= 2,
  },
  {
    itemId: 'twin-anvils',
    category: 'multirepo',
    name: 'Twin Anvils',
    description: 'Land 2+ concurrent isolated worktrees with green checks.',
    rarity: 'uncommon',
    isUnlocked: (m) => m.maxConcurrentGreenWorktrees >= 2,
  },
  {
    itemId: 'linked-bridges',
    category: 'multirepo',
    name: 'Linked Bridges',
    description: 'Merge coordinated pull requests linked across repositories.',
    rarity: 'rare',
    isUnlocked: (m) => m.crossRepoLinkedPrs >= 1,
  },
  {
    itemId: 'slayer-decade',
    category: 'multirepo',
    name: 'Slayer Decade',
    description: 'Complete 10 verified Slayer tasks.',
    rarity: 'rare',
    isUnlocked: (m) => m.slayerCompletions >= 10,
  },
  {
    itemId: 'slayer-century',
    category: 'multirepo',
    name: 'Slayer Century',
    description: 'Complete 100 verified Slayer tasks.',
    rarity: 'epic',
    isUnlocked: (m) => m.slayerCompletions >= 100,
  },
  {
    itemId: 'master-detective',
    category: 'multirepo',
    name: 'Master Detective',
    description: 'Verify root causes across 5 completed Clue Trails.',
    rarity: 'epic',
    isUnlocked: (m) => m.clueTrailsCompleted >= 5,
  },

  // Sovereign & Custom (6)
  {
    itemId: 'ironman-ship',
    category: 'sovereign',
    name: 'Ironman Ship',
    description: 'Complete a verified run with zero remote inference egress.',
    rarity: 'rare',
    isUnlocked: (m) => m.ironmanShips >= 1,
  },
  {
    itemId: 'hardcore-decade',
    category: 'sovereign',
    name: 'Hardcore Decade',
    description: 'Achieve an unbroken streak of 10 Hardcore Ironman runs.',
    rarity: 'epic',
    isUnlocked: (m) => m.hardcoreStreakBest >= 10,
  },
  {
    itemId: 'first-custom-pipeline',
    category: 'sovereign',
    name: 'First Custom Pipeline',
    description: 'Merge a PR executed through a custom pipeline definition.',
    rarity: 'uncommon',
    isUnlocked: (m) => m.customPipelinesMerged >= 1,
  },
  {
    itemId: 'rune-artisan',
    category: 'sovereign',
    name: 'Rune Artisan',
    description: 'Validate a custom reusable skill across green runs.',
    rarity: 'rare',
    isUnlocked: (m) => m.customSkillsValidated >= 1,
  },
  {
    itemId: 'plugin-architect',
    category: 'sovereign',
    name: 'Plugin Architect',
    description: 'Ship a conformance-tested Gridstone plugin.',
    rarity: 'epic',
    isUnlocked: (m) => m.conformanceTestedPlugins >= 1,
  },
  {
    itemId: 'halfway-there',
    category: 'sovereign',
    name: 'Halfway There (Lv 92)',
    description: 'Reach level 92 in any skill — halfway to 99.',
    rarity: 'legendary',
    isUnlocked: (m) => m.highestSkillLevel >= 92,
  },
] as const;

export const TOTAL_COLLECTION_SLOTS = COLLECTION_CATALOG.length; // 24

export function createEmptyCollectionMetrics(): CollectionEvaluationMetrics {
  return {
    greenMerges: 0,
    zeroDriftPrs: 0,
    cleanSweepRepos: 0,
    redGreenProofs: 0,
    firstPassApprovals: 0,
    piiGuardSaves: 0,
    circuitBreakersHonored: 0,
    budgetUnderCeilingRuns: 0,
    compactContextSaves: 0,
    economyTierRuns: 0,
    zeroForcePushPrs: 0,
    maxReposInSingleDay: 0,
    maxConcurrentGreenWorktrees: 0,
    crossRepoLinkedPrs: 0,
    slayerCompletions: 0,
    clueTrailsCompleted: 0,
    ironmanShips: 0,
    hardcoreStreakBest: 0,
    customPipelinesMerged: 0,
    customSkillsValidated: 0,
    conformanceTestedPlugins: 0,
    highestSkillLevel: 1,
  };
}

export interface CollectionEvaluationResult {
  items: CollectionLogItem[];
  newlyUnlocked: CollectionLogItem[];
  unlockedCount: number;
  totalSlots: number;
}

export function evaluateCollectionLog(
  metrics: CollectionEvaluationMetrics,
  existing: ReadonlyArray<CollectionLogItem> = [],
  nowMs: number = Date.now(),
  evidenceRunId: string | null = null,
): CollectionEvaluationResult {
  const byId = new Map<string, CollectionLogItem>(existing.map((item) => [item.itemId, item]));
  const items: CollectionLogItem[] = [];
  const newlyUnlocked: CollectionLogItem[] = [];

  for (const entry of COLLECTION_CATALOG) {
    const prev = byId.get(entry.itemId);
    const currentlyEarned = entry.isUnlocked(metrics);
    if (prev && prev.unlockCount > 0) {
      items.push({ ...prev });
      continue;
    }
    if (currentlyEarned) {
      const unlocked: CollectionLogItem = {
        itemId: entry.itemId,
        category: entry.category,
        name: entry.name,
        description: entry.description,
        rarity: entry.rarity,
        unlockCount: 1,
        firstUnlockedAt: nowMs,
        lastUnlockedAt: nowMs,
        evidenceRunId,
      };
      items.push(unlocked);
      newlyUnlocked.push(unlocked);
    } else {
      items.push({
        itemId: entry.itemId,
        category: entry.category,
        name: entry.name,
        description: entry.description,
        rarity: entry.rarity,
        unlockCount: 0,
        firstUnlockedAt: null,
        lastUnlockedAt: null,
        evidenceRunId: null,
      });
    }
  }

  return {
    items,
    newlyUnlocked,
    unlockedCount: items.filter((i) => i.unlockCount > 0).length,
    totalSlots: TOTAL_COLLECTION_SLOTS,
  };
}

export function getCollectionSummary(items: ReadonlyArray<CollectionLogItem>): {
  unlockedCount: number;
  totalSlots: number;
  byCategory: Record<CollectionCategory, { unlocked: number; total: number }>;
} {
  const byCategory: Record<CollectionCategory, { unlocked: number; total: number }> = {
    craftsmanship: { unlocked: 0, total: 0 },
    discipline: { unlocked: 0, total: 0 },
    multirepo: { unlocked: 0, total: 0 },
    sovereign: { unlocked: 0, total: 0 },
  };
  let unlockedCount = 0;
  for (const item of items) {
    byCategory[item.category].total += 1;
    if (item.unlockCount > 0) {
      byCategory[item.category].unlocked += 1;
      unlockedCount += 1;
    }
  }
  return { unlockedCount, totalSlots: items.length, byCategory };
}
