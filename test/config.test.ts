import { mkdtemp, readFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  loadConfig,
  maskKey,
  parseProfile,
  profileBaseUrl,
  removeProfile,
  resolveRuntime,
  saveProfileKey,
  setActiveProfile,
} from '../src/config.js';
import { PROFILES } from '../src/profiles.js';

let env: NodeJS.ProcessEnv;
let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'stepfun-cli-'));
  env = { STEPFUN_CONFIG_DIR: dir };
});

describe('profiles', () => {
  it.each([
    ['cn-plan', 'https://api.stepfun.com/step_plan/v1'],
    ['global-plan', 'https://api.stepfun.ai/step_plan/v1'],
    ['cn-paygo', 'https://api.stepfun.com/v1'],
    ['global-paygo', 'https://api.stepfun.ai/v1'],
  ] as const)('maps %s to its API root', (profile, url) => {
    expect(parseProfile(profile)).toBe(profile);
    expect(profileBaseUrl(profile)).toBe(url);
  });

  it('exposes exactly four profiles', () => {
    expect(Object.keys(PROFILES).sort()).toEqual([
      'cn-paygo', 'cn-plan', 'global-paygo', 'global-plan',
    ]);
  });

  it('rejects an unknown profile with a usage error', () => {
    expect(() => parseProfile('cn-free')).toThrowError(/cn-plan.*global-plan.*cn-paygo.*global-paygo/);
  });
});

describe('config store', () => {
  it('starts with cn-paygo and no stored credentials', async () => {
    expect(await loadConfig(env)).toEqual({ version: 1, activeProfile: 'cn-paygo', profiles: {} });
  });

  it('saves multiple keys and changes the active profile explicitly', async () => {
    await saveProfileKey('global-plan', 'sk-global-plan-secret', env);
    await saveProfileKey('cn-paygo', 'sk-cn-paygo-secret', env);
    await setActiveProfile('global-plan', env);
    const config = await loadConfig(env);
    expect(config.activeProfile).toBe('global-plan');
    expect(config.profiles['global-plan']?.apiKey).toBe('sk-global-plan-secret');
    expect(config.profiles['cn-paygo']?.apiKey).toBe('sk-cn-paygo-secret');
    const path = join(dir, 'config.json');
    expect(JSON.parse(await readFile(path, 'utf8')).profiles['global-plan'].apiKey).toBe('sk-global-plan-secret');
    if (process.platform !== 'win32') expect((await stat(path)).mode & 0o777).toBe(0o600);
  });

  it('removes only the selected profile credential', async () => {
    await saveProfileKey('cn-plan', 'plan-key', env);
    await saveProfileKey('cn-paygo', 'paygo-key', env);
    await removeProfile('cn-plan', env);
    const config = await loadConfig(env);
    expect(config.profiles['cn-plan']).toBeUndefined();
    expect(config.profiles['cn-paygo']?.apiKey).toBe('paygo-key');
  });

  it('does not silently discard malformed JSON', async () => {
    const { writeFile } = await import('node:fs/promises');
    await writeFile(join(dir, 'config.json'), '{broken');
    await expect(loadConfig(env)).rejects.toThrowError(/config.*JSON/i);
  });
});

describe('runtime resolution', () => {
  it('uses the profile-specific environment key before generic and stored keys', async () => {
    await saveProfileKey('global-plan', 'stored-key', env);
    env.STEPFUN_GLOBAL_PLAN_API_KEY = 'profile-env-key';
    env.STEPFUN_API_KEY = 'generic-env-key';
    const runtime = await resolveRuntime({ profile: 'global-plan' }, env);
    expect(runtime.apiKey).toBe('profile-env-key');
    expect(runtime.baseUrl).toBe('https://api.stepfun.ai/step_plan/v1');
    expect(runtime.output).toBe('json');
  });

  it('gives a flag key highest priority and supports base URL override', async () => {
    env.STEPFUN_API_KEY = 'generic-env-key';
    const runtime = await resolveRuntime({ apiKey: 'flag-key', baseUrl: 'http://localhost:8787/v1/' }, env);
    expect(runtime.apiKey).toBe('flag-key');
    expect(runtime.baseUrl).toBe('http://localhost:8787/v1');
  });

  it('uses STEPFUN_PROFILE before the stored active profile', async () => {
    await setActiveProfile('cn-paygo', env);
    env.STEPFUN_PROFILE = 'global-paygo';
    env.STEPFUN_GLOBAL_PAYGO_API_KEY = 'global-key';
    expect((await resolveRuntime({}, env)).profile).toBe('global-paygo');
  });

  it('fails cleanly when no credential exists', async () => {
    await expect(resolveRuntime({}, env)).rejects.toMatchObject({ exitCode: 3 });
  });

  it('masks credentials', () => {
    expect(maskKey('sk-1234567890abcdef')).toBe('sk-1…cdef');
    expect(maskKey('short')).toBe('***');
  });
});
