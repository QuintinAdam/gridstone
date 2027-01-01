import { z } from 'zod';
import { RUNTIME_IDS } from '../types/runtime.js';

export const ArgvSchema = z
  .array(
    z
      .string()
      .min(1, 'argv entries must not be empty')
      .refine((s) => !s.includes('\0'), 'argv entries must not contain null bytes'),
  )
  .min(1, 'command argv array must contain at least one element');

export const CommandsMapSchema = z.record(z.string().min(1), ArgvSchema);

export const RuntimeIdSchema = z.enum(RUNTIME_IDS);

export const WorktreeModeSchema = z.enum(['git-worktree', 'custom', 'branch-only']);

export const IronmanModeSchema = z.enum(['none', 'standard', 'hardcore']);

export const NotificationHookSchema = z
  .object({
    argv: ArgvSchema,
    timeoutMs: z.number().int().min(100).max(60_000).optional(),
  })
  .strict();

export const GlobalRepoEntrySchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    path: z.string().min(1),
    defaultBranch: z.string().min(1).optional(),
    runtime: RuntimeIdSchema.optional(),
    model: z.string().min(1).optional(),
    budgetUsd: z.number().nonnegative().optional(),
    worktreeMode: WorktreeModeSchema.optional(),
    worktreeCommand: ArgvSchema.optional(),
    commands: CommandsMapSchema.optional(),
    envAllowlist: z.array(z.string().min(1)).optional(),
  })
  .strict();

export const GlobalReposConfigSchema = z
  .object({
    $schema: z.string().optional(),
    version: z.number().int().min(1),
    defaults: z
      .object({
        runtime: RuntimeIdSchema,
        model: z.string().min(1).optional(),
        preset: z.string().min(1),
        budgetUsd: z.number().nonnegative(),
        worktreeRoot: z.string().min(1),
        notifications: z
          .object({
            desktop: z.boolean().optional(),
            webPush: z.boolean().optional(),
            hook: NotificationHookSchema.optional(),
          })
          .strict()
          .optional(),
      })
      .strict(),
    repos: z.array(GlobalRepoEntrySchema),
  })
  .strict();

export const GridstoneSettingsSchema = z
  .object({
    version: z.number().int().min(1),
    theme: z.string().min(1),
    stealthMode: z.boolean(),
    stealthTheme: z.string().min(1),
    stealthRecordLedger: z.boolean(),
    ironmanMode: IronmanModeSchema,
    dailyBudgetUsd: z.number().nonnegative(),
    logRetentionDays: z.number().int().min(1).max(3650),
    localOpenAiUrl: z.string().url().optional(),
    ollamaHost: z.string().url().optional(),
    enabledPlugins: z.record(z.string().min(1), z.boolean()),
    notifications: z
      .object({
        desktop: z.boolean(),
        webPush: z.boolean(),
        audioChimes: z.boolean(),
      })
      .strict(),
  })
  .strict();

const SafeRelativePathSchema = z
  .string()
  .min(1)
  .refine((s) => !s.includes('\0'), 'path must not contain null bytes')
  .refine(
    (s) => !s.split(/[\\/]+/).includes('..'),
    'path must not contain ".." traversal segments',
  );

const ValidRegexPatternSchema = z
  .string()
  .min(1)
  .refine((pattern) => {
    try {
      new RegExp(pattern);
      return true;
    } catch {
      return false;
    }
  }, 'pattern must be a valid regular expression');

export const RepoLocalConfigSchema = z
  .object({
    $schema: z.string().optional(),
    version: z.number().int().min(1).optional(),
    displayName: z.string().min(1).optional(),
    defaultPreset: z.string().min(1).optional(),
    defaultBranch: z.string().min(1).optional(),
    agentDocs: z.array(SafeRelativePathSchema).optional(),
    skillDirs: z.array(SafeRelativePathSchema).optional(),
    globs: z
      .object({
        frontend: z.array(z.string().min(1)).optional(),
        backend: z.array(z.string().min(1)).optional(),
        docsOnly: z.array(z.string().min(1)).optional(),
        ui: z.array(z.string().min(1)).optional(),
      })
      .strict()
      .optional(),
    commands: CommandsMapSchema.optional(),
    worktreeCommand: ArgvSchema.optional(),
    presets: z
      .object({
        custom: z.string().min(1).optional(),
      })
      .strict()
      .optional(),
    guardrails: z
      .object({
        driftCheck: z
          .object({
            enabled: z.boolean().optional(),
            ignoreGlobs: z.array(z.string().min(1)).optional(),
          })
          .strict()
          .optional(),
        piiAudit: z
          .object({
            enabled: z.boolean().optional(),
            extraPatterns: z.array(ValidRegexPatternSchema).optional(),
          })
          .strict()
          .optional(),
      })
      .strict()
      .optional(),
  })
  .strict();
