import { BUILTIN_PRESET_IDS } from '@gridstone/core';
import { describe, expect, it } from 'vitest';
import {
  BUILTIN_PRESETS,
  PipelineValidationError,
  computePipelineHash,
  exportAllPresetsYaml,
  exportPresetYaml,
  getBuiltinPreset,
  listBuiltinPresets,
  parsePipeline,
  parsePipelineJson,
  parsePipelineYaml,
  serializePipelineJson,
  topologicalSortStages,
} from '../src/index.js';

describe('schema parsing and DAG validation', () => {
  it('parses valid YAML and JSON pipelines and computes execution levels', () => {
    const yaml = `
version: 1
id: sample-dag
name: Sample DAG
stages:
  - id: plan
    label: Plan
    kind: agent
    mode: read-only
  - id: lint
    label: Lint
    kind: command
    lane: verify
    needs: [plan]
    commandArgv: [pnpm, lint]
  - id: test
    label: Test
    kind: command
    lane: verify
    needs: [plan]
    commandKey: test
  - id: wrap
    label: Wrap Up
    kind: agent
    needs: [lint, test]
`;
    const parsedYaml = parsePipelineYaml(yaml);
    expect(parsedYaml.definition.id).toBe('sample-dag');
    expect(parsedYaml.levels.map((level) => level.map((s) => s.id))).toEqual([
      ['plan'],
      ['lint', 'test'],
      ['wrap'],
    ]);

    const json = serializePipelineJson(parsedYaml.definition);
    const parsedJson = parsePipelineJson(json);
    expect(computePipelineHash(parsedJson.definition)).toBe(
      computePipelineHash(parsedYaml.definition),
    );
    expect(parsePipeline(json).definition.id).toBe('sample-dag');
    expect(parsePipeline(yaml).definition.id).toBe('sample-dag');
  });

  it('rejects raw shell strings in command stages', () => {
    const rawStringArgv = {
      version: 1,
      id: 'bad-argv',
      name: 'Bad Argv',
      stages: [
        {
          id: 'run',
          label: 'Run',
          kind: 'command',
          commandArgv: 'pnpm test && rm -rf /',
        },
      ],
    };
    expect(() => parsePipelineJson(JSON.stringify(rawStringArgv))).toThrowError(
      PipelineValidationError,
    );

    const forbiddenShellProp = `
version: 1
id: bad-shell
name: Bad Shell
stages:
  - id: run
    label: Run
    kind: command
    command: "pnpm test"
`;
    try {
      parsePipelineYaml(forbiddenShellProp);
      expect.unreachable('should have rejected shell property');
    } catch (err) {
      expect(err).toBeInstanceOf(PipelineValidationError);
      expect((err as PipelineValidationError).code).toBe('SHELL_STRING_REJECTED');
    }
  });

  it('detects self-cycles, multi-node cycles, duplicates, and unknown needs', () => {
    expect(() =>
      topologicalSortStages([{ id: 'a', label: 'A', kind: 'agent', needs: ['a'] }]),
    ).toThrow(/depends on itself/i);

    expect(() =>
      topologicalSortStages([
        { id: 'a', label: 'A', kind: 'agent', needs: ['c'] },
        { id: 'b', label: 'B', kind: 'agent', needs: ['a'] },
        { id: 'c', label: 'C', kind: 'agent', needs: ['b'] },
        { id: 'root', label: 'Root', kind: 'agent' },
      ]),
    ).toThrow(/cycle detected.*a.*b.*c/i);

    expect(() =>
      topologicalSortStages([
        { id: 'dup', label: 'Dup 1', kind: 'agent' },
        { id: 'dup', label: 'Dup 2', kind: 'agent' },
      ]),
    ).toThrow(/duplicate/i);

    expect(() =>
      topologicalSortStages([{ id: 'step', label: 'Step', kind: 'agent', needs: ['missing'] }]),
    ).toThrow(/unknown stage/i);
  });

  it('rejects command stages missing both commandKey and commandArgv', () => {
    expect(() =>
      parsePipelineJson(
        JSON.stringify({
          version: 1,
          id: 'missing-cmd',
          name: 'Missing Cmd',
          stages: [{ id: 'check', label: 'Check', kind: 'command' }],
        }),
      ),
    ).toThrow(/commandKey or commandArgv/i);
  });

  it('rejects invalid regex syntax in when.branchPattern', () => {
    expect(() =>
      parsePipelineJson(
        JSON.stringify({
          version: 1,
          id: 'bad-regex',
          name: 'Bad Regex',
          stages: [
            {
              id: 's1',
              label: 'Stage 1',
              kind: 'agent',
              when: { branchPattern: '/[unclosed/' },
            },
          ],
        }),
      ),
    ).toThrow(/Invalid branchPattern regex/i);
  });
});

describe('built-in presets', () => {
  it('defines all 5 exact built-in presets and round-trips YAML cleanly', () => {
    const presets = listBuiltinPresets();
    expect(presets.map((p) => p.id).sort()).toEqual([...BUILTIN_PRESET_IDS].sort());

    const yamlMap = exportAllPresetsYaml();
    for (const id of BUILTIN_PRESET_IDS) {
      expect(BUILTIN_PRESETS[id].id).toBe(id);
      const fromHelper = getBuiltinPreset(id);
      expect(fromHelper?.id).toBe(id);

      const exported = exportPresetYaml(id);
      expect(exported).toBe(yamlMap[id]);
      const roundTripped = parsePipelineYaml(exported);
      expect(roundTripped.definition.id).toBe(id);
      expect(computePipelineHash(roundTripped.definition)).toBe(
        computePipelineHash(BUILTIN_PRESETS[id]),
      );
    }
  });

  it('configures full-quest conditional UI stages, parallel verify lane, pii-audit, wrap-up, and pr-watch', () => {
    const fullQuest = parsePipelineYaml(exportPresetYaml('full-quest'));
    const byId = fullQuest.stageMap;

    expect(byId.get('design')?.when?.changedGlobs?.length).toBeGreaterThan(0);
    expect(byId.get('verify-browser-qa')?.when?.changedGlobs?.length).toBeGreaterThan(0);

    const verifyLane = fullQuest.ordered.filter((stage) => stage.lane === 'verify');
    expect(verifyLane.map((s) => s.id).sort()).toEqual([
      'verify-browser-qa',
      'verify-drift',
      'verify-lint',
      'verify-review',
      'verify-tests',
      'verify-todos',
    ]);

    expect(byId.get('pii-audit')?.when?.hasArtifacts).toEqual(['image/*', 'video/*']);
    expect(byId.get('wrap-up')?.needs).toEqual(['pii-audit']);
    expect(byId.get('pr-watch')?.kind).toBe('pr_watch');
  });

  it('enforces read-only mode on clue-trail through step 4 (and defaults)', () => {
    const clueTrail = getBuiltinPreset('clue-trail')!;
    expect(clueTrail.defaults?.readOnly).toBe(true);
    expect(clueTrail.stages.length).toBe(5);
    for (let i = 0; i < 4; i += 1) {
      expect(clueTrail.stages[i]?.mode).toBe('read-only');
    }
  });
});
