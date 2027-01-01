import { describe, expect, it } from 'vitest';
import { evaluateWhen, evaluateWhenDetailed } from '../src/when.js';

describe('when conditional trigger evaluator', () => {
  it('matches changedGlobs with picomatch', () => {
    expect(
      evaluateWhen(
        { changedGlobs: ['**/*.{vue,tsx,jsx,css,scss,html}'] },
        { changedFiles: ['packages/web/src/App.vue'] },
      ),
    ).toBe(true);

    expect(
      evaluateWhen(
        { changedGlobs: ['**/*.{vue,tsx,jsx,css,scss,html}'] },
        { changedFiles: ['packages/core/src/types/domain.ts'] },
      ),
    ).toBe(false);
  });

  it('skips when only notChangedGlobs paths changed', () => {
    expect(
      evaluateWhen(
        { notChangedGlobs: ['docs/**', '**/*.md'] },
        { changedFiles: ['docs/guide.md', 'README.md'] },
      ),
    ).toBe(false);

    expect(
      evaluateWhen(
        { notChangedGlobs: ['docs/**', '**/*.md'] },
        { changedFiles: ['docs/guide.md', 'src/index.ts'] },
      ),
    ).toBe(true);
  });

  it('matches branchPattern as glob or regex', () => {
    expect(evaluateWhen({ branchPattern: 'feat/*' }, { branch: 'feat/dag-runner' })).toBe(true);
    expect(evaluateWhen({ branchPattern: 'feat/*' }, { branch: 'fix/bug' })).toBe(false);
    expect(
      evaluateWhen({ branchPattern: '/^release\\/\\d+\\.\\d+$/' }, { branch: 'release/1.2' }),
    ).toBe(true);
    expect(evaluateWhen({ branchPattern: 'feat/*' }, {})).toBe(false);
  });

  it('evaluates hasFiles and hasArtifacts', () => {
    expect(
      evaluateWhen(
        { hasFiles: ['package.json', 'packages/*/tsconfig.json'] },
        { repoFiles: ['package.json', 'packages/pipeline/tsconfig.json'] },
      ),
    ).toBe(true);

    expect(evaluateWhen({ hasFiles: ['Cargo.toml'] }, { repoFiles: ['package.json'] })).toBe(false);

    expect(
      evaluateWhen(
        { hasArtifacts: ['image/*', 'video/*'] },
        { artifacts: [{ mimeType: 'image/png', path: '/tmp/shot.png' }] },
      ),
    ).toBe(true);

    expect(
      evaluateWhen(
        { hasArtifacts: ['image/*', 'video/*'] },
        { artifacts: [{ mimeType: 'text/plain', path: '/tmp/log.txt' }] },
      ),
    ).toBe(false);

    // String paths infer MIME types for image/* and video/* globs.
    expect(
      evaluateWhen({ hasArtifacts: ['image/*', 'video/*'] }, { artifacts: ['shot.png'] }),
    ).toBe(true);
    expect(
      evaluateWhen({ hasArtifacts: ['image/*', 'video/*'] }, { artifacts: ['demo.mp4'] }),
    ).toBe(true);
    expect(
      evaluateWhen({ hasArtifacts: ['image/*', 'video/*'] }, { artifacts: ['preview.webp'] }),
    ).toBe(true);
    expect(
      evaluateWhen({ hasArtifacts: ['image/*', 'video/*'] }, { artifacts: ['notes.txt'] }),
    ).toBe(false);

    // Invalid branchPattern regex returns false instead of throwing.
    expect(evaluateWhen({ branchPattern: '/[unclosed/' }, { branch: 'main' })).toBe(false);
  });

  it('evaluates previousStageStatus and returns detailed skip reasons', () => {
    const detailed = evaluateWhenDetailed(
      { previousStageStatus: ['failed'] },
      {
        previousStageIds: ['verify'],
        stageStatuses: new Map([['verify', 'completed']]),
      },
    );
    expect(detailed.matched).toBe(false);
    expect(detailed.reasons[0]).toContain('completed');

    expect(
      evaluateWhen(
        { previousStageStatus: ['failed'] },
        {
          previousStageIds: ['verify'],
          stageStatuses: { verify: 'failed' },
        },
      ),
    ).toBe(true);
  });
});
