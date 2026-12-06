import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';
import { runCli } from '../src/cli.js';
import { routeForApi } from '../src/http.js';
import { makeRuntime } from './helpers.js';

let dir: string;
let env: NodeJS.ProcessEnv;
let stdout: MockInstance<typeof process.stdout.write>;
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'stepfun-plan-routing-'));
  env = { STEPFUN_CONFIG_DIR: join(dir, 'config'), STEPFUN_API_KEY: 'test-secret-123456', STEPFUN_PROFILE: 'cn-plan' };
  stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
  vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('Plan-first routing', () => {
  it('uses paygo for a paygo-only API while preserving the original runtime', () => {
    const original = makeRuntime({ profile: 'cn-plan', channel: 'plan', baseUrl: 'https://api.stepfun.com/step_plan/v1' });
    const routed = routeForApi(original, 'paygo');
    expect(routed).toMatchObject({ profile: 'cn-plan', channel: 'paygo', baseUrl: 'https://api.stepfun.com/v1', channelFallback: true });
    expect(original.channel).toBe('plan');
    expect(original.baseUrl).toContain('/step_plan/v1');
  });

  it('uses the corresponding international paygo root', () => {
    const routed = routeForApi(makeRuntime({ profile: 'global-plan', region: 'global', channel: 'plan', baseUrl: 'https://api.stepfun.ai/step_plan/v1' }), 'paygo');
    expect(routed.baseUrl).toBe('https://api.stepfun.ai/v1');
  });

  it('keeps Plan for dual-channel APIs', () => {
    const original = makeRuntime({ profile: 'cn-plan', channel: 'plan', baseUrl: 'https://api.stepfun.com/step_plan/v1' });
    expect(routeForApi(original, 'auto')).toBe(original);
  });

  it('defaults Plan TTS to the Plan-supported stepaudio-2.5-tts model', async () => {
    fetchMock.mockResolvedValue(new Response(Uint8Array.from([1]), { status: 200 }));
    const code = await runCli(['audio', 'tts', '--text', 'hello', '--voice', 'cixingnansheng', '--out', join(dir, 'plan.mp3')], env);
    expect(code).toBe(0);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('https://api.stepfun.com/step_plan/v1/audio/speech');
    expect(JSON.parse(init.body).model).toBe('stepaudio-2.5-tts');
    expect(JSON.parse(stdout.mock.calls.map(call => String(call[0])).join('')).model).toBe('stepaudio-2.5-tts');
  });
});
