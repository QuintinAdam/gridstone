import { CLUE_STEPS, type ClueStep, type ClueTrailState } from '@gridstone/core';
import { t } from './stealth.js';

export { CLUE_STEPS };
export type { ClueStep, ClueTrailState };

export type ClueTier = ClueTrailState['tier'];

export const CLUE_TIER_XP: Readonly<Record<ClueTier, number>> = {
  easy: 350,
  medium: 600,
  hard: 950,
  master: 1400,
} as const;

export function rewardXpForClueTier(tier: ClueTier): number {
  return CLUE_TIER_XP[tier];
}

export interface ClueStepMeta {
  step: ClueStep;
  stepNumber: number;
  label: string;
  description: string;
  readOnly: boolean;
}

const STEP_DESCRIPTIONS: Readonly<Record<ClueStep, string>> = {
  observe: 'Record the exact failing behavior, logs, and reproduction signal.',
  hypothesize: 'Formulate testable hypotheses ranked by likelihood.',
  gather_evidence: 'Inspect code paths, diffs, and logs without mutating source files.',
  verify_root_cause: 'Confirm the single root cause with reproducible evidence.',
  recommend_fix: 'Draft the minimal fix plan and unlock source edits upon approval.',
};

export function getClueStepMeta(step: ClueStep, options: { stealth?: boolean } = {}): ClueStepMeta {
  const index = CLUE_STEPS.indexOf(step);
  return {
    step,
    stepNumber: index + 1,
    label: t(`clue.step.${step}`, { stealth: options.stealth }),
    description: STEP_DESCRIPTIONS[step],
    readOnly: step !== 'recommend_fix',
  };
}

export interface AdvanceStepResult {
  ok: boolean;
  state: ClueTrailState;
  error?: string;
}

export class ClueTrailService {
  private readonly trails = new Map<string, ClueTrailState>();

  start(input: { id: string; title: string; tier: ClueTier }): ClueTrailState {
    const state: ClueTrailState = {
      id: input.id,
      title: input.title,
      tier: input.tier,
      currentStep: 'observe',
      completedSteps: [],
      notes: {},
      editsUnlocked: false,
    };
    this.trails.set(state.id, state);
    return this.cloneState(state);
  }

  get(trailId: string): ClueTrailState | undefined {
    const state = this.trails.get(trailId);
    return state ? this.cloneState(state) : undefined;
  }

  list(): ClueTrailState[] {
    return [...this.trails.values()].map((s) => this.cloneState(s));
  }

  canEdit(trailId: string): boolean {
    return this.trails.get(trailId)?.editsUnlocked ?? false;
  }

  assertCanEdit(trailId: string): { allowed: boolean; reason?: string } {
    const state = this.trails.get(trailId);
    if (!state) {
      return { allowed: false, reason: `Unknown clue trail: ${trailId}` };
    }
    if (!state.editsUnlocked) {
      return {
        allowed: false,
        reason: `Source edits are locked during step "${state.currentStep}". Complete Steps 1-4 and approve Step 5 first.`,
      };
    }
    return { allowed: true };
  }

  recordNote(trailId: string, step: ClueStep, note: string): AdvanceStepResult {
    const state = this.trails.get(trailId);
    if (!state) {
      throw new Error(`Unknown clue trail: ${trailId}`);
    }
    const trimmed = note.trim();
    if (trimmed.length === 0) {
      return { ok: false, state: this.cloneState(state), error: 'Note must not be empty.' };
    }
    state.notes[step] = trimmed;
    return { ok: true, state: this.cloneState(state) };
  }

  advance(trailId: string, input: { note: string; verifiedRootCause?: string }): AdvanceStepResult {
    const state = this.trails.get(trailId);
    if (!state) {
      throw new Error(`Unknown clue trail: ${trailId}`);
    }

    const trimmedNote = input.note.trim();
    if (trimmedNote.length === 0) {
      return {
        ok: false,
        state: this.cloneState(state),
        error: `Step "${state.currentStep}" requires a non-empty note.`,
      };
    }

    const currentIdx = CLUE_STEPS.indexOf(state.currentStep);
    if (state.currentStep === 'verify_root_cause') {
      const rootCause = input.verifiedRootCause?.trim();
      if (!rootCause) {
        return {
          ok: false,
          state: this.cloneState(state),
          error: 'Step "verify_root_cause" requires an explicit verifiedRootCause statement.',
        };
      }
      state.verifiedRootCause = rootCause;
    }

    state.notes[state.currentStep] = trimmedNote;
    if (!state.completedSteps.includes(state.currentStep)) {
      state.completedSteps.push(state.currentStep);
    }

    if (currentIdx < CLUE_STEPS.length - 1) {
      state.currentStep = CLUE_STEPS[currentIdx + 1]!;
      // Keep edits strictly locked until explicit Step 5 approval
      state.editsUnlocked = false;
    }

    return { ok: true, state: this.cloneState(state) };
  }

  approveFix(trailId: string, recommendationNote?: string): AdvanceStepResult {
    const state = this.trails.get(trailId);
    if (!state) {
      throw new Error(`Unknown clue trail: ${trailId}`);
    }

    const requiredPrior: readonly ClueStep[] = [
      'observe',
      'hypothesize',
      'gather_evidence',
      'verify_root_cause',
    ];
    for (const step of requiredPrior) {
      if (!state.completedSteps.includes(step)) {
        return {
          ok: false,
          state: this.cloneState(state),
          error: `Cannot approve fix before completing "${step}".`,
        };
      }
    }

    if (!state.verifiedRootCause) {
      return {
        ok: false,
        state: this.cloneState(state),
        error: 'Cannot unlock edits without a verified root cause.',
      };
    }

    const note = recommendationNote?.trim() ?? state.notes.recommend_fix?.trim();
    if (!note) {
      return {
        ok: false,
        state: this.cloneState(state),
        error: 'Step "recommend_fix" requires a fix recommendation before unlocking edits.',
      };
    }

    state.notes.recommend_fix = note;
    if (!state.completedSteps.includes('recommend_fix')) {
      state.completedSteps.push('recommend_fix');
    }
    state.currentStep = 'recommend_fix';
    state.editsUnlocked = true;
    return { ok: true, state: this.cloneState(state) };
  }

  private cloneState(state: ClueTrailState): ClueTrailState {
    return {
      ...state,
      completedSteps: [...state.completedSteps],
      notes: { ...state.notes },
    };
  }
}
