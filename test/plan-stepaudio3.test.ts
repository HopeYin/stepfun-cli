import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';
import { runCli } from '../src/cli.js';

const CN_PLAN = 'https://api.stepfun.com/step_plan/v1';
const CN_PAYGO = 'https://api.stepfun.com/v1';
const GLOBAL_PAYGO = 'https://api.stepfun.ai/v1';

let dir: string;
let env: NodeJS.ProcessEnv;
let stdout: MockInstance<typeof process.stdout.write>;
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'stepfun-plan-audio3-'));
  env = { STEPFUN_CONFIG_DIR: join(dir, 'config'), STEPFUN_API_KEY: 'test-secret-123456', STEPFUN_PROFILE: 'cn-plan' };
  stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
  vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const json = (value: unknown) => new Response(JSON.stringify(value), { status: 200 });
const output = () => JSON.parse(stdout.mock.calls.map(call => String(call[0])).join(''));
const url = (index = 0) => fetchMock.mock.calls[index]![0];
const body = (index = 0) => JSON.parse(fetchMock.mock.calls[index]![1].body);
const generate = (...extra: string[]) => runCli(['audio', 'generate', '--text', 'hello', '--out', join(dir, 'x.mp3'), ...extra], env);
const submit = (...extra: string[]) => runCli(['audio', 'music', 'submit', '--caption', 'Warm R&B', ...extra], env);
async function transcribe(...extra: string[]) {
  const audio = join(dir, 'sample.mp3');
  await writeFile(audio, 'short audio');
  return runCli(['audio', 'transcribe', '--file', audio, ...extra], env);
}

describe('StepAudio 3 on the China Step Plan', () => {
  it('generates audio through Plan without a fallback marker', async () => {
    fetchMock.mockResolvedValue(new Response(Uint8Array.from([1])));
    expect(await generate()).toBe(0);
    expect(url()).toBe(`${CN_PLAN}/audio/generate`);
    expect(body().model).toBe('stepaudio-3-gen');
    expect(output()).not.toHaveProperty('fallbackFrom');
  });

  it('submits and polls music through Plan', async () => {
    fetchMock
      .mockResolvedValueOnce(json({ task_id: 'task-1' }))
      .mockResolvedValueOnce(json({ status: 'SUCCESS', audio: Buffer.from('music').toString('base64') }));
    expect(await submit('--wait', '--out', join(dir, 'x.wav'))).toBe(0);
    expect(url(0)).toBe(`${CN_PLAN}/audio/music/submit`);
    expect(body(0).model_id).toBe('stepaudio-3-music');
    expect(url(1)).toBe(`${CN_PLAN}/audio/music/query`);
  });

  it('queries music tasks through Plan', async () => {
    fetchMock.mockResolvedValue(json({ status: 'RUNNING' }));
    expect(await runCli(['audio', 'music', 'query', '--task-id', 'task-1'], env)).toBe(0);
    expect(url()).toBe(`${CN_PLAN}/audio/music/query`);
  });

  it('transcribes through Plan with stepaudio-3-asr-max', async () => {
    fetchMock.mockResolvedValue(json({ text: '你好' }));
    expect(await transcribe()).toBe(0);
    expect(url()).toBe(`${CN_PLAN}/audio/transcriptions`);
    expect(fetchMock.mock.calls[0]![1].body.get('model')).toBe('stepaudio-3-asr-max');
  });

  it('falls back to paygo for an ASR model Plan does not transcribe', async () => {
    fetchMock.mockResolvedValue(json({ text: '你好' }));
    expect(await transcribe('--model', 'stepaudio-2.5-asr')).toBe(0);
    expect(url()).toBe(`${CN_PAYGO}/audio/transcriptions`);
  });

  it('marks a music submission that fell back to paygo so its task can be queried there', async () => {
    fetchMock.mockResolvedValue(json({ task_id: 'task-1' }));
    expect(await submit('--model-id', 'some-other-model')).toBe(0);
    expect(url()).toBe(`${CN_PAYGO}/audio/music/submit`);
    expect(output()).toEqual({ task_id: 'task-1', channel: 'paygo', fallbackFrom: 'plan' });
  });
});

describe('international Step Plan, which has not announced StepAudio 3', () => {
  beforeEach(() => { env.STEPFUN_PROFILE = 'global-plan'; });

  it('keeps audio generation on paygo', async () => {
    fetchMock.mockResolvedValue(new Response(Uint8Array.from([1])));
    expect(await generate()).toBe(0);
    expect(url()).toBe(`${GLOBAL_PAYGO}/audio/generate`);
    expect(output()).toMatchObject({ channel: 'paygo', fallbackFrom: 'plan' });
  });

  it('keeps music queries on paygo', async () => {
    fetchMock.mockResolvedValue(json({ status: 'RUNNING' }));
    expect(await runCli(['audio', 'music', 'query', '--task-id', 'task-1'], env)).toBe(0);
    expect(url()).toBe(`${GLOBAL_PAYGO}/audio/music/query`);
  });

  it('keeps ASR on paygo with stepaudio-2.5-asr', async () => {
    fetchMock.mockResolvedValue(json({ text: 'hello' }));
    expect(await transcribe()).toBe(0);
    expect(url()).toBe(`${GLOBAL_PAYGO}/audio/transcriptions`);
    expect(fetchMock.mock.calls[0]![1].body.get('model')).toBe('stepaudio-2.5-asr');
  });

  it('keeps stepaudio-2.5-tts as the default voice model', async () => {
    fetchMock.mockResolvedValue(new Response(Uint8Array.from([1])));
    expect(await runCli(['audio', 'tts', '--text', 'hi', '--voice', 'v', '--out', join(dir, 'x.mp3')], env)).toBe(0);
    expect(body().model).toBe('stepaudio-2.5-tts');
  });
});
