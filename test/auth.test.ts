import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';
import { loadConfig } from '../src/config.js';
import { runCli } from '../src/cli.js';

let env: NodeJS.ProcessEnv;
let stdout: MockInstance<typeof process.stdout.write>;
let stderr: MockInstance<typeof process.stderr.write>;

beforeEach(async () => {
  env = { STEPFUN_CONFIG_DIR: await mkdtemp(join(tmpdir(), 'stepfun-auth-')) };
  stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
  stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
});
afterEach(() => vi.restoreAllMocks());

function output(): any {
  const raw = stdout.mock.calls.map(call => String(call[0])).join('');
  return JSON.parse(raw);
}

describe('auth CLI', () => {
  it('logs in non-interactively, selects the profile and never prints the key', async () => {
    const code = await runCli(['auth', 'login', '--profile', 'global-plan', '--api-key', 'sk-global-secret-1234'], env);
    expect(code).toBe(0);
    expect(output()).toMatchObject({ saved: true, profile: 'global-plan', active: true, activeProfile: 'global-plan', verified: false });
    expect(JSON.stringify(stdout.mock.calls)).not.toContain('sk-global-secret-1234');
    const config = await loadConfig(env);
    expect(config.activeProfile).toBe('global-plan');
    expect(config.profiles['global-plan']?.apiKey).toBe('sk-global-secret-1234');
  });

  it('keeps an existing default profile when another key is saved', async () => {
    await runCli(['auth', 'login', '--profile', 'cn-plan', '--api-key', 'plan-secret-123456'], env);
    stdout.mockClear();
    expect(await runCli(['auth', 'login', '--profile', 'global-paygo', '--api-key', 'global-secret-123456'], env)).toBe(0);
    expect(output()).toMatchObject({ saved: true, profile: 'global-paygo', active: false, activeProfile: 'cn-plan' });
    const config = await loadConfig(env);
    expect(config.activeProfile).toBe('cn-plan');
    expect(config.profiles['global-paygo']?.apiKey).toBe('global-secret-123456');
  });

  it('switches the default on login when --use is given', async () => {
    await runCli(['auth', 'login', '--profile', 'cn-plan', '--api-key', 'plan-secret-123456'], env);
    stdout.mockClear();
    expect(await runCli(['auth', 'login', '--profile', 'cn-paygo', '--api-key', 'paygo-secret-123456', '--use'], env)).toBe(0);
    expect(output()).toMatchObject({ profile: 'cn-paygo', active: true, activeProfile: 'cn-paygo' });
    expect((await loadConfig(env)).activeProfile).toBe('cn-paygo');
  });

  it('makes the new key the default when the current default has no saved key', async () => {
    await runCli(['auth', 'login', '--profile', 'cn-plan', '--api-key', 'plan-secret-123456'], env);
    await runCli(['auth', 'logout', '--profile', 'cn-plan'], env);
    stdout.mockClear();
    expect(await runCli(['auth', 'login', '--profile', 'cn-paygo', '--api-key', 'paygo-secret-123456'], env)).toBe(0);
    expect(output()).toMatchObject({ active: true, activeProfile: 'cn-paygo' });
  });

  it('reports masked local status without making a network request', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await runCli(['auth', 'login', '--profile', 'cn-paygo', '--api-key', 'sk-paygo-secret-1234'], env);
    stdout.mockClear();
    const code = await runCli(['auth', 'status'], env);
    expect(code).toBe(0);
    expect(output()).toMatchObject({ profile: 'cn-paygo', authenticated: true, keySource: 'config', verified: false });
    expect(output().keyMasked).not.toContain('secret');
    expect(fetchMock).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('reports missing credentials as a status, not a crash', async () => {
    expect(await runCli(['auth', 'status'], env)).toBe(0);
    expect(output()).toMatchObject({ profile: 'cn-paygo', authenticated: false });
  });

  it('switches and logs out profiles independently', async () => {
    await runCli(['auth', 'login', '--profile', 'cn-plan', '--api-key', 'plan-secret-123456'], env);
    await runCli(['auth', 'login', '--profile', 'global-paygo', '--api-key', 'global-secret-123456'], env);
    stdout.mockClear();
    expect(await runCli(['auth', 'use', 'cn-plan'], env)).toBe(0);
    expect(output().activeProfile).toBe('cn-plan');
    stdout.mockClear();
    expect(await runCli(['auth', 'logout', '--profile', 'cn-plan'], env)).toBe(0);
    expect(output()).toMatchObject({ loggedOut: true, profile: 'cn-plan' });
    const config = await loadConfig(env);
    expect(config.profiles['cn-plan']).toBeUndefined();
    expect(config.profiles['global-paygo']?.apiKey).toBe('global-secret-123456');
  });

  it('rejects non-interactive login with missing arguments using JSON and exit 2', async () => {
    const code = await runCli(['auth', 'login', '--profile', 'cn-plan'], env);
    expect(code).toBe(2);
    expect(JSON.parse(stderr.mock.calls.map(call => String(call[0])).join('')).error.type).toBe('invalid_usage');
    expect(stdout).not.toHaveBeenCalled();
  });

  it('exposes help without contacting StepFun', async () => {
    expect(await runCli(['--help'], env)).toBe(0);
    const text = stdout.mock.calls.map(call => String(call[0])).join('');
    expect(text).toContain('Agent-first StepFun CLI');
    expect(text).toContain('--profile');
  });
});
