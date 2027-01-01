export const SKILL_IDS = [
  'architecture',
  'smithing',
  'warding',
  'slayer',
  'alchemy',
  'agility',
  'diplomacy',
  'runecrafting',
] as const;

export type SkillId = (typeof SKILL_IDS)[number];

export type IronmanMode = 'none' | 'standard' | 'hardcore';

export type MasteryBracket = 'bronze' | 'iron' | 'mithril' | 'adamant' | 'rune' | 'masterwork';

export interface SkillProgress {
  skillId: SkillId;
  xp: number;
  level: number;
  bracket: MasteryBracket;
  nextLevelXp: number | null;
  progressPct: number;
  updatedAt: number;
}

export interface XpEvent {
  id?: number;
  skillId: SkillId;
  runId: string | null;
  repoId: string | null;
  deltaXp: number;
  reason: string;
  dedupeKey: string;
  evidenceType:
    | 'commit'
    | 'pr_merge'
    | 'ci_check'
    | 'red_green'
    | 'clue'
    | 'artifact'
    | 'secret_fix'
    | 'worktree'
    | 'review'
    | 'budget'
    | 'ironman';
  evidenceRef: string;
  meta: Record<string, unknown>;
  ts: number;
  leveledUp?: boolean;
  newLevel?: number;
}

export type CollectionCategory = 'craftsmanship' | 'discipline' | 'multirepo' | 'sovereign';

export type CollectionRarity = 'common' | 'uncommon' | 'rare' | 'epic' | 'legendary';

export interface CollectionLogItem {
  itemId: string;
  category: CollectionCategory;
  name: string;
  description: string;
  rarity: CollectionRarity;
  unlockCount: number;
  firstUnlockedAt: number | null;
  lastUnlockedAt: number | null;
  evidenceRunId: string | null;
}

export type SlayerDifficulty = 'easy' | 'medium' | 'hard' | 'boss';

export type SlayerStatus = 'offered' | 'active' | 'completed' | 'skipped' | 'abandoned';

export interface SlayerTask {
  id: string;
  repoId: string;
  title: string;
  sourceRef: string | null;
  difficulty: SlayerDifficulty;
  targetCount: number;
  progressCount: number;
  rewardXp: number;
  status: SlayerStatus;
  runId: string | null;
  createdAt: number;
  completedAt: number | null;
}

export const CLUE_STEPS = [
  'observe',
  'hypothesize',
  'gather_evidence',
  'verify_root_cause',
  'recommend_fix',
] as const;

export type ClueStep = (typeof CLUE_STEPS)[number];

export interface ClueTrailState {
  id: string;
  title: string;
  tier: 'easy' | 'medium' | 'hard' | 'master';
  currentStep: ClueStep;
  completedSteps: ClueStep[];
  notes: Partial<Record<ClueStep, string>>;
  editsUnlocked: boolean;
  verifiedRootCause?: string;
}

export type PluginCategory = 'progression' | 'workflow' | 'safety' | 'coaching' | 'appearance';

export type PluginPermission =
  | 'ledger:read'
  | 'ledger:write-annotated'
  | 'runs:subscribe'
  | 'git:read'
  | 'github:read'
  | 'ui:sidebar-panel'
  | 'ui:header-pill'
  | 'ui:toast'
  | 'ui:command-palette'
  | 'audio:play'
  | 'network:egress';

export interface GridstonePlugin<TSettings = Record<string, unknown>> {
  id: string;
  name: string;
  stealthName?: string;
  version: string;
  description: string;
  stealthDescription?: string;
  category: PluginCategory;
  defaultEnabled: boolean;
  stealthHidden: boolean;
  permissions: PluginPermission[];
  defaultSettings: TSettings;
}

export interface ThemeDefinition {
  id: string;
  name: string;
  mode: 'dark' | 'light';
  isHighContrast?: boolean;
  tokens: Record<string, string>;
}
