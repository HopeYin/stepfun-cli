import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';
import { runCli } from '../src/cli.js';

let dir: string;
let env: NodeJS.ProcessEnv;
let stdout: MockInstance<typeof process.stdout.write>;
let stderr: MockInstance<typeof process.stderr.write>;
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'stepfun-music-'));
  env = { STEPFUN_CONFIG_DIR: join(dir, 'config'), STEPFUN_API_KEY: 'test-secret-123456' };
  stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
  stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function json(value: unknown): Response {
  return new Response(JSON.stringify(value), { status: 200, headers: { 'content-type': 'application/json' } });
}
function result(): any { return JSON.parse(stdout.mock.calls.map(call => String(call[0])).join('')); }

describe('music generation', () => {
  it('submits an asynchronous text_to_music task without waiting by default', async () => {
    fetchMock.mockResolvedValue(json({ task_id: 'task-123' }));
    const code = await runCli(['audio', 'music', 'submit', '--caption', 'Warm R&B', '--response-format', 'mp3'], env);
    expect(code).toBe(0);
    expect(result()).toEqual({ task_id: 'task-123' });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('https://api.stepfun.com/v1/audio/music/submit');
    expect(JSON.parse(init.body)).toMatchObject({
      task: 'text_to_music', model_id: 'stepaudio-3-music-preview', caption: 'Warm R&B', response_format: 'mp3',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('polls every interval until SUCCESS and saves decoded audio', async () => {
    fetchMock
      .mockResolvedValueOnce(json({ task_id: 'task-123' }))
      .mockResolvedValueOnce(json({ status: 'RUNNING', task: 'text_to_music' }))
      .mockResolvedValueOnce(json({ status: 'SUCCESS', task: 'text_to_music', response_format: 'mp3', audio: Buffer.from('music').toString('base64'), rewritten_caption: 'Warm R&B, night' }));
    const out = join(dir, 'song.mp3');
    const code = await runCli(['audio', 'music', 'submit', '--caption', 'Warm R&B', '--response-format', 'mp3', '--wait', '--poll-interval', '1', '--out', out], env);
    expect(code).toBe(0);
    expect(await readFile(out, 'utf8')).toBe('music');
    expect(result()).toMatchObject({ task_id: 'task-123', status: 'SUCCESS', path: out, bytes: 5, rewritten_caption: 'Warm R&B, night' });
    expect(JSON.stringify(stdout.mock.calls)).not.toContain(Buffer.from('music').toString('base64'));
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls[1]![0]).toBe('https://api.stepfun.com/v1/audio/music/query');
    expect(JSON.parse(fetchMock.mock.calls[1]![1].body)).toEqual({ task_id: 'task-123' });
  });

  it('treats HTTP 200 with FAILED as an API failure and preserves stage', async () => {
    fetchMock.mockResolvedValue(json({ status: 'FAILED', error: { stage: 'censor', message: 'rejected' } }));
    const code = await runCli(['audio', 'music', 'query', '--task-id', 'task-123'], env);
    expect(code).toBe(4);
    const error = JSON.parse(stderr.mock.calls.map(call => String(call[0])).join('')).error;
    expect(error).toMatchObject({ status: 200, type: 'music_task_failed', details: { stage: 'censor', message: 'rejected' } });
  });

  it('reads a cover reference as raw base64 without a data prefix', async () => {
    fetchMock.mockResolvedValue(json({ task_id: 'cover-1' }));
    const audio = join(dir, 'reference.wav');
    await writeFile(audio, 'reference-song');
    const code = await runCli(['audio', 'music', 'submit', '--task', 'music_cover', '--caption', 'Soft R&B', '--lyrics', '[Verse] hello', '--song-audio', audio], env);
    expect(code).toBe(0);
    const body = JSON.parse(fetchMock.mock.calls[0]![1].body);
    expect(body.song_audio).toBe(Buffer.from('reference-song').toString('base64'));
    expect(body.song_audio).not.toContain('data:');
  });

  it('rejects contradictory instrumental and lyrics options before submission', async () => {
    const code = await runCli(['audio', 'music', 'submit', '--caption', 'Guzheng', '--instrumental', '--lyrics', 'not allowed'], env);
    expect(code).toBe(2);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('dry-run does not read reference or lyrics files', async () => {
    const code = await runCli(['--dry-run', 'audio', 'music', 'submit', '--task', 'music_cover', '--caption', 'Cover', '--lyrics-file', join(dir, 'missing.txt'), '--song-audio', join(dir, 'missing.wav')], env);
    expect(code).toBe(0);
    expect(result().dryRun).toBe(true);
    expect(JSON.stringify(stdout.mock.calls)).not.toContain('base64,');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
