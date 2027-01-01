import { createHash } from 'node:crypto';
import type {
  GridstonePlugin,
  IronmanMode,
  PluginCategory,
  PluginPermission,
} from '@gridstone/core';
import { z } from 'zod';
import { findStealthViolations, isStealthClean } from './stealth.js';

export type { GridstonePlugin, PluginCategory, PluginPermission };

export const ALL_PLUGIN_PERMISSIONS: readonly PluginPermission[] = [
  'ledger:read',
  'ledger:write-annotated',
  'runs:subscribe',
  'git:read',
  'github:read',
  'ui:sidebar-panel',
  'ui:header-pill',
  'ui:toast',
  'ui:command-palette',
  'audio:play',
  'network:egress',
] as const;

export const BUILTIN_PLUGINS: readonly GridstonePlugin[] = [
  {
    id: 'xp-drops',
    name: 'XP Drops',
    version: '0.1.0',
    description: 'Subtle floating XP gains earned from verified engineering outcomes.',
    category: 'progression',
    defaultEnabled: true,
    stealthHidden: true,
    permissions: ['ledger:read', 'runs:subscribe', 'ui:toast'],
    defaultSettings: { durationMs: 1200, compact: false },
  },
  {
    id: 'skill-grid-drawer',
    name: 'Skill Grid',
    version: '0.1.0',
    description: '8-skill engineering grid drawer with mastery brackets and progress.',
    category: 'progression',
    defaultEnabled: true,
    stealthHidden: true,
    permissions: ['ledger:read', 'ui:sidebar-panel', 'ui:command-palette'],
    defaultSettings: { showProgressBars: true, showBracket: true },
  },
  {
    id: 'audio-chimes',
    name: 'Audio Chimes',
    version: '0.1.0',
    description: 'Optional subtle audio chimes for level-ups and verified completions.',
    category: 'appearance',
    defaultEnabled: false,
    stealthHidden: true,
    permissions: ['runs:subscribe', 'audio:play'],
    defaultSettings: { volume: 0.35, muted: false },
  },
  {
    id: 'collection-log',
    name: 'Collection Log',
    version: '0.1.0',
    description: '24 verified milestone slots across four engineering categories.',
    category: 'progression',
    defaultEnabled: true,
    stealthHidden: true,
    permissions: ['ledger:read', 'ui:sidebar-panel', 'ui:command-palette'],
    defaultSettings: { hideLockedDescriptions: false },
  },
  {
    id: 'slayer-queue',
    name: 'Slayer Queue',
    stealthName: 'Issue Queue',
    version: '0.1.0',
    description: 'Assigned GitHub issues and aged TODO items with streak multipliers.',
    stealthDescription: 'Assigned GitHub issues and aged TODO items with resolution tracking.',
    category: 'workflow',
    defaultEnabled: true,
    stealthHidden: false,
    permissions: ['ledger:read', 'git:read', 'github:read', 'ui:sidebar-panel', 'network:egress'],
    defaultSettings: { minTodoAgeDays: 30, autoSyncIssues: false },
  },
  {
    id: 'clue-trails',
    name: 'Clue Trails',
    stealthName: 'Root-Cause Investigation',
    version: '0.1.0',
    description: '5-step read-only diagnostic mode locking edits until root-cause verification.',
    stealthDescription:
      '5-step read-only diagnostic workflow locking edits until root-cause verification.',
    category: 'workflow',
    defaultEnabled: true,
    stealthHidden: false,
    permissions: ['ledger:read', 'runs:subscribe', 'git:read', 'ui:sidebar-panel'],
    defaultSettings: { requireRootCauseEvidence: true },
  },
  {
    id: 'ironman-badge',
    name: 'Ironman Mode',
    stealthName: 'Local-Only Mode',
    version: '0.1.0',
    description: 'Loopback-only inference barrier enforcing zero remote egress.',
    stealthDescription: 'Loopback-only inference barrier enforcing zero remote egress.',
    category: 'safety',
    defaultEnabled: false,
    stealthHidden: false,
    permissions: ['ledger:read', 'runs:subscribe', 'ui:header-pill'],
    defaultSettings: { strictStreak: false },
  },
  {
    id: 'instructive-coach',
    name: 'Instructive Coach',
    stealthName: 'Engineering Coach',
    version: '0.1.0',
    description: 'Calm inline engineering guidance explaining why each guardrail matters.',
    stealthDescription: 'Calm inline engineering guidance explaining why each guardrail matters.',
    category: 'coaching',
    defaultEnabled: true,
    stealthHidden: false,
    permissions: ['runs:subscribe', 'ui:toast', 'ui:header-pill'],
    defaultSettings: { expandByDefault: false },
  },
  {
    id: 'cost-watchdog',
    name: 'Cost Watchdog',
    stealthName: 'Budget Monitor',
    version: '0.1.0',
    description: 'Tracks live spend, model tier routing hints, and daily ceilings.',
    stealthDescription: 'Tracks live spend, model tier routing hints, and daily ceilings.',
    category: 'safety',
    defaultEnabled: true,
    stealthHidden: false,
    permissions: ['ledger:read', 'runs:subscribe', 'ui:header-pill', 'ui:toast'],
    defaultSettings: { warnAtPct: 75, hardCapPct: 100 },
  },
  {
    id: 'drift-radar',
    name: 'Drift Radar',
    stealthName: 'Scope Guard',
    version: '0.1.0',
    description: 'Detects edits outside the approved implementation plan.',
    stealthDescription: 'Detects edits outside the approved implementation plan.',
    category: 'safety',
    defaultEnabled: true,
    stealthHidden: false,
    permissions: ['runs:subscribe', 'git:read', 'ui:header-pill', 'ui:toast'],
    defaultSettings: { failOn: 'major_drift' },
  },
  {
    id: 'pr-watch-hud',
    name: 'PR Watch HUD',
    stealthName: 'PR & CI Status',
    version: '0.1.0',
    description: 'Monitors pull request checks, review threads, and merge readiness.',
    stealthDescription: 'Monitors PR checks, review threads, and merge readiness.',
    category: 'workflow',
    defaultEnabled: true,
    stealthHidden: false,
    permissions: ['runs:subscribe', 'github:read', 'ui:sidebar-panel', 'network:egress'],
    defaultSettings: { pollIntervalSec: 60 },
  },
  {
    id: 'keyboard-cadence',
    name: 'Keyboard Cadence',
    stealthName: 'Keyboard Shortcuts',
    version: '0.1.0',
    description: 'Non-intrusive hotkey hints for rapid command-center navigation.',
    stealthDescription: 'Non-intrusive hotkey hints for rapid command-center navigation.',
    category: 'coaching',
    defaultEnabled: true,
    stealthHidden: false,
    permissions: ['ui:command-palette'],
    defaultSettings: { showHints: true },
  },
] as const;

const PluginPermissionSchema = z.enum([
  'ledger:read',
  'ledger:write-annotated',
  'runs:subscribe',
  'git:read',
  'github:read',
  'ui:sidebar-panel',
  'ui:header-pill',
  'ui:toast',
  'ui:command-palette',
  'audio:play',
  'network:egress',
]);

const PluginCategorySchema = z.enum([
  'progression',
  'workflow',
  'safety',
  'coaching',
  'appearance',
]);

const SAFE_ENTRY_REGEX = /^(?!\/)(?!.*(?:^|\/)\.\.(?:\/|$))[a-zA-Z0-9._/-]+\.js$/;
const SEMVER_REGEX = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const SHA256_REGEX = /^[a-f0-9]{64}$/i;

export const PluginManifestSchema = z.object({
  id: z
    .string()
    .regex(/^[a-z0-9][a-z0-9-]{1,62}$/, 'Plugin id must be lowercase kebab-case (2-63 chars)'),
  name: z.string().min(1).max(64),
  stealthName: z.string().min(1).max(64).optional(),
  version: z.string().regex(SEMVER_REGEX, 'Version must be valid semver'),
  description: z.string().min(1).max(280),
  stealthDescription: z.string().min(1).max(280).optional(),
  category: PluginCategorySchema,
  entry: z
    .string()
    .regex(SAFE_ENTRY_REGEX, 'Entry must be a safe relative .js path without traversal'),
  defaultEnabled: z.boolean().default(false),
  stealthHidden: z.boolean().default(false),
  permissions: z.array(PluginPermissionSchema).max(11),
  defaultSettings: z.record(z.string(), z.unknown()).default({}),
  sha256: z.string().regex(SHA256_REGEX, 'sha256 must be 64 hex chars').optional(),
});

export type ThirdPartyPluginManifest = z.infer<typeof PluginManifestSchema>;

export interface ManifestValidationResult {
  valid: boolean;
  manifest?: ThirdPartyPluginManifest;
  issues: string[];
}

export function validatePluginManifest(raw: unknown): ManifestValidationResult {
  const parsed = PluginManifestSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      valid: false,
      issues: parsed.error.issues.map((i) => `${i.path.join('.') || 'root'}: ${i.message}`),
    };
  }
  const issues: string[] = [];
  if (parsed.data.entry.includes('\\') || parsed.data.entry.includes(':')) {
    issues.push('entry: Backslashes and URL schemes are disallowed');
  }
  if (new Set(parsed.data.permissions).size !== parsed.data.permissions.length) {
    issues.push('permissions: Duplicate permission entries are disallowed');
  }
  if (!parsed.data.stealthHidden) {
    const displayName = parsed.data.stealthName ?? parsed.data.name;
    const displayDesc = parsed.data.stealthDescription ?? parsed.data.description;
    if (!isStealthClean(displayName)) {
      issues.push(
        `stealthName/name: Contains forbidden stealth term(s): ${findStealthViolations(displayName).join(', ')}`,
      );
    }
    if (!isStealthClean(displayDesc)) {
      issues.push(
        `stealthDescription/description: Contains forbidden stealth term(s): ${findStealthViolations(displayDesc).join(', ')}`,
      );
    }
  }
  if (issues.length > 0) {
    return { valid: false, issues };
  }
  return { valid: true, manifest: parsed.data, issues: [] };
}

export function computePluginSha256(content: string | Uint8Array): string {
  return createHash('sha256').update(content).digest('hex');
}

export function verifyPluginLock(content: string | Uint8Array, expectedSha256: string): boolean {
  if (!SHA256_REGEX.test(expectedSha256)) return false;
  return computePluginSha256(content) === expectedSha256.toLowerCase();
}

export interface PluginRuntimeContext {
  stealth?: boolean;
  ironmanMode?: IronmanMode;
}

export interface RegisteredPlugin {
  plugin: GridstonePlugin;
  source: 'builtin' | 'third-party';
  enabled: boolean;
  settings: Record<string, unknown>;
  grantedPermissions: PluginPermission[];
  sha256?: string;
}

export interface ResolvedPluginView {
  id: string;
  name: string;
  description: string;
  category: PluginCategory;
  source: 'builtin' | 'third-party';
  enabled: boolean;
  stealthHidden: boolean;
  effectivePermissions: PluginPermission[];
  revokedPermissions: PluginPermission[];
  settings: Record<string, unknown>;
}

const BUILTIN_IDS = new Set(BUILTIN_PLUGINS.map((p) => p.id));

export class PluginRegistry {
  private readonly entries = new Map<string, RegisteredPlugin>();

  constructor(initialEnabled?: Record<string, boolean>) {
    for (const plugin of BUILTIN_PLUGINS) {
      const enabled = initialEnabled?.[plugin.id] ?? plugin.defaultEnabled;
      this.entries.set(plugin.id, {
        plugin: { ...plugin, permissions: [...plugin.permissions] },
        source: 'builtin',
        enabled,
        settings: { ...plugin.defaultSettings },
        grantedPermissions: [...plugin.permissions],
      });
    }
  }

  listAll(): RegisteredPlugin[] {
    return [...this.entries.values()].map((e) => ({
      ...e,
      plugin: { ...e.plugin, permissions: [...e.plugin.permissions] },
      settings: { ...e.settings },
      grantedPermissions: [...e.grantedPermissions],
    }));
  }

  get(id: string): RegisteredPlugin | undefined {
    const entry = this.entries.get(id);
    if (!entry) return undefined;
    return {
      ...entry,
      plugin: { ...entry.plugin, permissions: [...entry.plugin.permissions] },
      settings: { ...entry.settings },
      grantedPermissions: [...entry.grantedPermissions],
    };
  }

  isEnabled(id: string): boolean {
    return this.entries.get(id)?.enabled ?? false;
  }

  enable(id: string): boolean {
    const entry = this.entries.get(id);
    if (!entry) return false;
    entry.enabled = true;
    return true;
  }

  disable(id: string): boolean {
    const entry = this.entries.get(id);
    if (!entry) return false;
    entry.enabled = false;
    return true;
  }

  setEnabled(id: string, enabled: boolean): boolean {
    return enabled ? this.enable(id) : this.disable(id);
  }

  getSettings(id: string): Record<string, unknown> | undefined {
    const entry = this.entries.get(id);
    return entry ? { ...entry.settings } : undefined;
  }

  updateSettings(id: string, partial: Record<string, unknown>): boolean {
    const entry = this.entries.get(id);
    if (!entry) return false;
    entry.settings = { ...entry.settings, ...partial };
    return true;
  }

  getEffectivePermissions(id: string, ctx: PluginRuntimeContext = {}): PluginPermission[] {
    const entry = this.entries.get(id);
    if (!entry || !entry.enabled) return [];
    const ironmanActive = ctx.ironmanMode === 'standard' || ctx.ironmanMode === 'hardcore';
    return entry.grantedPermissions.filter((perm) => !(ironmanActive && perm === 'network:egress'));
  }

  hasPermission(id: string, permission: PluginPermission, ctx: PluginRuntimeContext = {}): boolean {
    return this.getEffectivePermissions(id, ctx).includes(permission);
  }

  getVisiblePlugins(ctx: PluginRuntimeContext = {}): ResolvedPluginView[] {
    const stealth = Boolean(ctx.stealth);
    const ironmanActive = ctx.ironmanMode === 'standard' || ctx.ironmanMode === 'hardcore';
    const result: ResolvedPluginView[] = [];

    for (const entry of this.entries.values()) {
      if (stealth && entry.plugin.stealthHidden) continue;
      const effectivePermissions = entry.enabled
        ? entry.grantedPermissions.filter((perm) => !(ironmanActive && perm === 'network:egress'))
        : [];
      const revokedPermissions = entry.grantedPermissions.filter(
        (perm) => ironmanActive && perm === 'network:egress',
      );
      result.push({
        id: entry.plugin.id,
        name: stealth ? (entry.plugin.stealthName ?? entry.plugin.name) : entry.plugin.name,
        description: stealth
          ? (entry.plugin.stealthDescription ?? entry.plugin.description)
          : entry.plugin.description,
        category: entry.plugin.category,
        source: entry.source,
        enabled: entry.enabled,
        stealthHidden: entry.plugin.stealthHidden,
        effectivePermissions,
        revokedPermissions,
        settings: { ...entry.settings },
      });
    }

    return result;
  }

  registerThirdParty(
    rawManifest: unknown,
    grantedPermissions: readonly PluginPermission[],
    content?: string | Uint8Array,
  ): { ok: true; plugin: GridstonePlugin } | { ok: false; error: string; issues?: string[] } {
    const validation = validatePluginManifest(rawManifest);
    if (!validation.valid || !validation.manifest) {
      return {
        ok: false,
        error: 'Invalid plugin manifest',
        issues: validation.issues,
      };
    }
    const manifest = validation.manifest;
    if (BUILTIN_IDS.has(manifest.id)) {
      return {
        ok: false,
        error: `Third-party plugin cannot override built-in id "${manifest.id}"`,
      };
    }
    if (this.entries.has(manifest.id)) {
      return {
        ok: false,
        error: `Plugin "${manifest.id}" is already registered`,
      };
    }
    if (manifest.sha256) {
      if (content === undefined || !verifyPluginLock(content, manifest.sha256)) {
        return {
          ok: false,
          error: 'Plugin content sha256 verification failed',
        };
      }
    }

    const grantedSet = new Set(grantedPermissions);
    const ungranted = manifest.permissions.filter((p) => !grantedSet.has(p));
    if (ungranted.length > 0) {
      return {
        ok: false,
        error: `Missing explicit user permission grant for: ${ungranted.join(', ')}`,
      };
    }

    const plugin: GridstonePlugin = {
      id: manifest.id,
      name: manifest.name,
      stealthName: manifest.stealthName,
      version: manifest.version,
      description: manifest.description,
      stealthDescription: manifest.stealthDescription,
      category: manifest.category,
      defaultEnabled: false,
      stealthHidden: manifest.stealthHidden,
      permissions: [...manifest.permissions],
      defaultSettings: { ...manifest.defaultSettings },
    };

    this.entries.set(plugin.id, {
      plugin,
      source: 'third-party',
      enabled: false,
      settings: { ...manifest.defaultSettings },
      grantedPermissions: [...manifest.permissions],
      sha256: manifest.sha256,
    });

    return { ok: true, plugin };
  }

  unregisterThirdParty(id: string): boolean {
    const entry = this.entries.get(id);
    if (!entry || entry.source !== 'third-party') return false;
    return this.entries.delete(id);
  }

  exportEnabledMap(): Record<string, boolean> {
    const map: Record<string, boolean> = {};
    for (const [id, entry] of this.entries.entries()) {
      map[id] = entry.enabled;
    }
    return map;
  }
}
