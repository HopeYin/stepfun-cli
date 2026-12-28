import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';
import { runCli } from '../src/cli.js';

let dir: string;
let env: NodeJS.ProcessEnv;
let stdout: MockInstance<typeof process.stdout.write>;
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'stepfun-voice-'));
  env = { STEPFUN_CONFIG_DIR: join(dir, 'config'), STEPFUN_API_KEY: 'test-secret-123456' };
  stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
  vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });
function json(value: unknown): Response { return new Response(JSON.stringify(value), { status: 200 }); }
function result(): any { return JSON.parse(stdout.mock.calls.map(call => String(call[0])).join('')); }

describe('voice cloning', () => {
  it('uploads storage audio then creates a cloned voice', async () => {
    fetchMock
      .mockResolvedValueOnce(json({ id: 'file-123', object: 'file', purpose: 'storage' }))
      .mockResolvedValueOnce(json({ id: 'voice-456', object: 'audio.voice', duplicated: false }));
    const audio = join(dir, 'voice.mp3');
    await writeFile(audio, 'five-to-eighteen-second-audio');
    const code = await runCli(['audio', 'voice', 'clone', '--file', audio, '--text', '源音频文本'], env);
    expect(code).toBe(0);
    expect(result()).toMatchObject({ id: 'voice-456', object: 'audio.voice', fileId: 'file-123', model: 'stepaudio-2.5-tts' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0]![0]).toBe('https://api.stepfun.com/v1/files');
    const form = fetchMock.mock.calls[0]![1].body as FormData;
    expect(form.get('purpose')).toBe('storage');
    expect((form.get('file') as File).name).toBe('voice.mp3');
    expect(fetchMock.mock.calls[1]![0]).toBe('https://api.stepfun.com/v1/audio/voices');
    expect(JSON.parse(fetchMock.mock.calls[1]![1].body)).toEqual({ model: 'stepaudio-2.5-tts', file_id: 'file-123', text: '源音频文本' });
  });

  it('uses paygo upload and Plan voice creation when Plan is preferred', async () => {
    env.STEPFUN_PROFILE = 'global-plan';
    fetchMock
      .mockResolvedValueOnce(json({ id: 'file-global' }))
      .mockResolvedValueOnce(json({ id: 'voice-global', object: 'audio.voice' }));
    const audio = join(dir, 'voice.wav');
    await writeFile(audio, 'wave');
    const code = await runCli(['audio', 'voice', 'clone', '--file', audio], env);
    expect(code).toBe(0);
    expect(fetchMock.mock.calls[0]![0]).toBe('https://api.stepfun.ai/v1/files');
    expect(fetchMock.mock.calls[1]![0]).toBe('https://api.stepfun.ai/step_plan/v1/audio/voices');
  });

  it('dry-run reports the split billing roots without reading the source audio', async () => {
    env.STEPFUN_PROFILE = 'cn-plan';
    const code = await runCli(['--dry-run', 'audio', 'voice', 'clone', '--file', join(dir, 'missing.mp3')], env);
    expect(code).toBe(0);
    expect(result().dryRun).toBe(true);
    expect(result().steps).toHaveLength(2);
    expect(result().steps[0].url).toBe('https://api.stepfun.com/v1/files');
    expect(result().steps[1].url).toBe('https://api.stepfun.com/step_plan/v1/audio/voices');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('lists cloned voices with pagination parameters', async () => {
    fetchMock.mockResolvedValue(json({ object: 'list', data: [], has_more: false }));
    const code = await runCli(['audio', 'voice', 'list', '--limit', '50', '--order', 'asc', '--after', 'voice-1'], env);
    expect(code).toBe(0);
    expect(result()).toEqual({ object: 'list', data: [], has_more: false });
    expect(fetchMock.mock.calls[0]![0]).toBe('https://api.stepfun.com/v1/audio/voices?limit=50&order=asc&after=voice-1');
    expect(fetchMock.mock.calls[0]![1].method).toBe('GET');
  });

  it('rejects unsupported source formats before upload', async () => {
    const audio = join(dir, 'voice.ogg');
    await writeFile(audio, 'ogg');
    const code = await runCli(['audio', 'voice', 'clone', '--file', audio], env);
    expect(code).toBe(2);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('accepts stepaudio-3-tts as the cloning model', async () => {
    const code = await runCli(['--dry-run', 'audio', 'voice', 'clone', '--file', 'sample.wav', '--model', 'stepaudio-3-tts'], env);
    expect(code).toBe(0);
    expect(result().steps[1].body.model).toBe('stepaudio-3-tts');
  });
});
