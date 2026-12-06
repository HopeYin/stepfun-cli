import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';
import { runCli } from '../src/cli.js';
import { loadConfig } from '../src/config.js';
import { chunkResponse } from './helpers.js';

let dir: string;
let env: NodeJS.ProcessEnv;
let stdout: MockInstance<typeof process.stdout.write>;
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'stepfun-regression-'));
  env = { STEPFUN_CONFIG_DIR: join(dir, 'config'), STEPFUN_API_KEY: 'test-secret-123456' };
  stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
  vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });
function json(value: unknown): Response { return new Response(JSON.stringify(value), { status: 200 }); }

describe('review regressions', () => {
  it('auth logout honors STEPFUN_PROFILE before the stored active profile', async () => {
    await runCli(['auth', 'login', '--profile', 'cn-plan', '--api-key', 'plan-secret-123456'], env);
    await runCli(['auth', 'login', '--profile', 'cn-paygo', '--api-key', 'paygo-secret-123456'], env);
    env.STEPFUN_PROFILE = 'cn-plan';
    stdout.mockClear();
    expect(await runCli(['auth', 'logout'], env)).toBe(0);
    const config = await loadConfig(env);
    expect(config.profiles['cn-plan']).toBeUndefined();
    expect(config.profiles['cn-paygo']?.apiKey).toBe('paygo-secret-123456');
  });

  it('music accepts sample_rate=0 to preserve the native rate', async () => {
    fetchMock.mockResolvedValue(json({ task_id: 'native-rate' }));
    const code = await runCli(['audio', 'music', 'submit', '--caption', 'Native rate', '--sample-rate', '0'], env);
    expect(code).toBe(0);
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body).sample_rate).toBe(0);
  });

  it.each([
    ['--wait-timeout', '0'],
    ['--wait-timeout', '-1'],
    ['--poll-interval', '0'],
    ['--poll-interval', '-5'],
  ])('rejects invalid polling values %s=%s before any request', async (flag, value) => {
    const code = await runCli(['--dry-run', 'audio', 'music', 'query', '--task-id', 'task', '--wait', '--out', join(dir, 'x.wav'), flag, value], env);
    expect(code).toBe(2);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects identical audio and subtitle paths even with --force', async () => {
    fetchMock.mockResolvedValue(chunkResponse(['event: speech.audio.done\ndata: {}\n\ndata: [DONE]\n\n']));
    const out = join(dir, 'same.mp3');
    const code = await runCli(['audio', 'tts', '--text', 'hello', '--voice', 'v', '--stream', '--out', out, '--subtitles-out', out, '--force'], env);
    expect(code).toBe(2);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects an existing TTS output before paid generation', async () => {
    fetchMock.mockResolvedValue(new Response(Uint8Array.from([1]), { status: 200 }));
    const out = join(dir, 'existing.mp3');
    await writeFile(out, 'keep me');
    const code = await runCli(['audio', 'tts', '--text', 'hello', '--voice', 'v', '--out', out], env);
    expect(code).toBe(2);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects an existing audio-generation output before paid generation', async () => {
    fetchMock.mockResolvedValue(new Response(Uint8Array.from([1]), { status: 200 }));
    const out = join(dir, 'existing.mp3');
    await writeFile(out, 'keep me');
    const code = await runCli(['audio', 'generate', '--text', 'hello', '--out', out], env);
    expect(code).toBe(2);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects an existing music output before querying for audio', async () => {
    fetchMock.mockResolvedValue(json({ status: 'SUCCESS', audio: 'YQ==', response_format: 'wav' }));
    const out = join(dir, 'existing.wav');
    await writeFile(out, 'keep me');
    const code = await runCli(['audio', 'music', 'query', '--task-id', 'task', '--out', out], env);
    expect(code).toBe(2);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
