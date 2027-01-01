import { describe, expect, it } from 'vitest';
import {
  BUILTIN_PLUGINS,
  PluginRegistry,
  computePluginSha256,
  validatePluginManifest,
  verifyPluginLock,
} from '../src/plugins.js';
import { FORBIDDEN_IN_STEALTH_REGEX } from '../src/stealth.js';

describe('RuneLite-style plugin system', () => {
  it('defines exactly 12 built-in plugins matching spec defaults', () => {
    expect(BUILTIN_PLUGINS).toHaveLength(12);
    const registry = new PluginRegistry();
    expect(registry.isEnabled('xp-drops')).toBe(true);
    expect(registry.isEnabled('audio-chimes')).toBe(false);
    expect(registry.isEnabled('ironman-badge')).toBe(false);
    expect(registry.isEnabled('slayer-queue')).toBe(true);
  });

  it('hides stealthHidden plugins and switches names in Stealth Mode', () => {
    const registry = new PluginRegistry();
    const visible = registry.getVisiblePlugins({ stealth: true });
    const ids = visible.map((p) => p.id);

    expect(ids).not.toContain('xp-drops');
    expect(ids).not.toContain('skill-grid-drawer');
    expect(ids).not.toContain('audio-chimes');
    expect(ids).not.toContain('collection-log');

    const slayer = visible.find((p) => p.id === 'slayer-queue');
    expect(slayer?.name).toBe('Issue Queue');
    const clue = visible.find((p) => p.id === 'clue-trails');
    expect(clue?.name).toBe('Root-Cause Investigation');
    const ironman = visible.find((p) => p.id === 'ironman-badge');
    expect(ironman?.name).toBe('Local-Only Mode');

    for (const plugin of visible) {
      expect(
        FORBIDDEN_IN_STEALTH_REGEX.test(plugin.name),
        `Stealth plugin name leak (${plugin.id}): ${plugin.name}`,
      ).toBe(false);
      expect(
        FORBIDDEN_IN_STEALTH_REGEX.test(plugin.description),
        `Stealth plugin desc leak (${plugin.id}): ${plugin.description}`,
      ).toBe(false);
    }
  });

  it('hard-revokes network:egress when Ironman Mode is active', () => {
    const registry = new PluginRegistry();
    expect(registry.hasPermission('pr-watch-hud', 'network:egress', { ironmanMode: 'none' })).toBe(
      true,
    );
    expect(
      registry.hasPermission('pr-watch-hud', 'network:egress', { ironmanMode: 'standard' }),
    ).toBe(false);
    expect(
      registry.hasPermission('slayer-queue', 'network:egress', { ironmanMode: 'hardcore' }),
    ).toBe(false);

    const view = registry.getVisiblePlugins({ ironmanMode: 'hardcore' });
    const prWatch = view.find((p) => p.id === 'pr-watch-hud');
    expect(prWatch?.revokedPermissions).toContain('network:egress');
    expect(prWatch?.effectivePermissions).not.toContain('network:egress');
  });

  it('validates third-party manifests safely and blocks overrides or traversal', () => {
    const sha = computePluginSha256('export default {}');
    expect(verifyPluginLock('export default {}', sha)).toBe(true);
    expect(verifyPluginLock('tampered', sha)).toBe(false);

    const validManifest = {
      id: 'custom-status-bar',
      name: 'Custom Status Bar',
      version: '1.0.0',
      description: 'Adds a clean status bar readout.',
      category: 'appearance',
      entry: 'dist/index.js',
      permissions: ['runs:subscribe', 'ui:header-pill'],
      sha256: sha,
    };
    expect(validatePluginManifest(validManifest).valid).toBe(true);

    // Path traversal rejected
    expect(validatePluginManifest({ ...validManifest, entry: '../evil/index.js' }).valid).toBe(
      false,
    );
    // Non-JS entry rejected
    expect(validatePluginManifest({ ...validManifest, entry: 'dist/index.ts' }).valid).toBe(false);
    // Bad permission rejected
    expect(validatePluginManifest({ ...validManifest, permissions: ['xp:mint'] }).valid).toBe(
      false,
    );

    const registry = new PluginRegistry();
    // Cannot override built-in
    expect(
      registry.registerThirdParty({ ...validManifest, id: 'xp-drops' }, [
        'runs:subscribe',
        'ui:header-pill',
      ]).ok,
    ).toBe(false);
    // Missing explicit user grant
    expect(
      registry.registerThirdParty(validManifest, ['runs:subscribe'], 'export default {}').ok,
    ).toBe(false);
    // Missing or mismatched content when sha256 is declared fails
    expect(
      registry.registerThirdParty(validManifest, ['runs:subscribe', 'ui:header-pill']).ok,
    ).toBe(false);
    expect(
      registry.registerThirdParty(
        validManifest,
        ['runs:subscribe', 'ui:header-pill'],
        'export default { tampered: true }',
      ).ok,
    ).toBe(false);
    // Third-party plugins attempting stealth leaks when stealthHidden: false fail validation
    expect(
      validatePluginManifest({
        ...validManifest,
        name: 'Slayer Helper',
        stealthHidden: false,
      }).valid,
    ).toBe(false);
    // Granted with matching content succeeds and forces defaultEnabled: false
    const reg = registry.registerThirdParty(
      { ...validManifest, defaultEnabled: true },
      ['runs:subscribe', 'ui:header-pill'],
      'export default {}',
    );
    expect(reg.ok).toBe(true);
    if (reg.ok) {
      expect(reg.plugin.defaultEnabled).toBe(false);
      expect(registry.isEnabled('custom-status-bar')).toBe(false);
    }
    expect(registry.unregisterThirdParty('custom-status-bar')).toBe(true);
  });
});
