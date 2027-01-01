import type { SkillId } from '@gridstone/core';

export interface XpDropItem {
  id: string;
  skillId: SkillId;
  deltaXp: number;
  reason: string;
}

export interface LevelUpEvent {
  id: string;
  skillId: SkillId;
  newLevel: number;
  evidenceSummary?: string;
}

export interface PairedDevice {
  id: string;
  deviceName: string;
  scope: 'mobile' | 'cli' | 'readonly';
  lastIp: string | null;
  lastUsedAt: number | null;
  revokedAt: number | null;
}
