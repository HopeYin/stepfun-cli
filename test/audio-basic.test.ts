import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';
import { runCli } from '../src/cli.js';
import { chunkResponse } from './helpers.js';

let dir: string;
let env: NodeJS.ProcessEnv;
let stdout: MockInstance<typeof process.stdout.write>;
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'stepfun-audio-'));
  env = { STEPFUN_CONFIG_DIR: join(dir, 'config'), STEPFUN_API_KEY: 'test-secret-123456' };
  stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
  vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function result(): any {
  return JSON.parse(stdout.mock.calls.map(call => String(call[0])).join(''));
}
function request(): { url: string; init: any } {
  const [url, init] = fetchMock.mock.calls[0]!;
  return { url, init };
}

describe('audio tts', () => {
  it('writes binary audio and emits only metadata', async () => {
    fetchMock.mockResolvedValue(new Response(Uint8Array.from([1, 2, 3, 4]), {
      status: 200, headers: { 'content-type': 'audio/mpeg' },
    }));
    const out = join(dir, 'speech.mp3');
    const code = await runCli(['audio', 'tts', '--text', '你好', '--voice', 'cixingnansheng', '--out', out], env);
    expect(code).toBe(0);
    expect(new Uint8Array(await readFile(out))).toEqual(Uint8Array.from([1, 2, 3, 4]));
    expect(result()).toMatchObject({ path: out, bytes: 4, format: 'mp3', model: 'stepaudio-3-tts', voice: 'cixingnansheng' });
    expect(JSON.stringify(stdout.mock.calls)).not.toContain('AQIDBA==');
    const { url, init } = request();
    expect(url).toBe('https://api.stepfun.com/v1/audio/speech');
    expect(JSON.parse(init.body)).toMatchObject({
      model: 'stepaudio-3-tts', input: '你好', voice: 'cixingnansheng', response_format: 'mp3',
    });
    expect(JSON.parse(init.body)).not.toHaveProperty('stream_format');
  });

  it('collects SSE audio and subtitles without printing base64', async () => {
    fetchMock.mockResolvedValue(chunkResponse([
      'data: {"type":"speech.audio.delta","audio":"YQ=="}\n\n',
      'data: {"type":"response.subtitle","event_id":"e1","data":{"text":"你好","items":[]}}\n\n',
      'data: {"type":"speech.audio.delta","audio":"Yg=="}\n\n',
      'data: {"type":"speech.audio.done","audio":""}\n\ndata: [DONE]\n\n',
    ]));
    const out = join(dir, 'stream.mp3');
    const subtitles = join(dir, 'subtitles.json');
    const code = await runCli(['audio', 'tts', '--text', '你好', '--voice', 'voice-id', '--stream', '--timestamp', '--out', out, '--subtitles-out', subtitles], env);
    expect(code).toBe(0);
    expect(await readFile(out, 'utf8')).toBe('ab');
    expect(JSON.parse(await readFile(subtitles, 'utf8'))).toEqual([{ text: '你好', items: [] }]);
    expect(result()).toMatchObject({ path: out, bytes: 2, subtitlesPath: subtitles });
    expect(JSON.parse(request().init.body)).toMatchObject({ stream_format: 'sse', timestamp: true });
  });

  it('reports an error event sent inside the SSE stream', async () => {
    fetchMock.mockResolvedValue(chunkResponse(['data: {"type":"speech.audio.error","error":{"type":"censored","message":"blocked"}}\n\n']));
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const code = await runCli(['audio', 'tts', '--text', '你好', '--voice', 'voice-id', '--stream', '--out', join(dir, 'x.mp3')], env);
    expect(code).toBe(4);
    expect(stderr.mock.calls.map(call => String(call[0])).join('')).toContain('blocked');
  });

  it('returns URL and subtitle JSON without requiring --out', async () => {
    const payload = { created: 123, data: { url: 'https://example.com/audio.mp3', subtitles: [] } };
    fetchMock.mockResolvedValue(new Response(JSON.stringify(payload), { status: 200 }));
    const code = await runCli(['audio', 'tts', '--text', 'hello', '--voice', 'voice-id', '--return-url', '--timestamp'], env);
    expect(code).toBe(0);
    expect(result()).toEqual(payload);
    const body = JSON.parse(request().init.body);
    expect(body).toMatchObject({ return_url: true, timestamp: true });
    expect(body).not.toHaveProperty('stream_format');
  });

  it('rejects timestamps when neither SSE nor URL mode can carry them', async () => {
    const code = await runCli(['audio', 'tts', '--text', 'hello', '--voice', 'voice-id', '--timestamp', '--out', join(dir, 'x.mp3')], env);
    expect(code).toBe(2);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('audio generate', () => {
  it('constructs StepFun text_to_audio scripts and saves audio', async () => {
    fetchMock.mockResolvedValue(new Response(Uint8Array.from([9, 8]), { status: 200 }));
    const out = join(dir, 'generated.wav');
    const code = await runCli(['audio', 'generate', '--text', '(平静地) 你好', '--instruction', '远处有雨声', '--response-format', 'wav', '--out', out], env);
    expect(code).toBe(0);
    expect(new Uint8Array(await readFile(out))).toEqual(Uint8Array.from([9, 8]));
    expect(JSON.parse(request().init.body)).toMatchObject({
      model: 'stepaudio-3-gen',
      task: 'text_to_audio',
      scripts: [{ text: '(平静地) 你好' }],
      instruction: '远处有雨声',
      response_format: 'wav',
    });
    // The API rejects wav whenever stream_format is sent, so the default must be omitted.
    expect(JSON.parse(request().init.body)).not.toHaveProperty('stream_format');
  });

  it('rejects --speaker without --roles-file before calling the API', async () => {
    const code = await runCli(['audio', 'generate', '--text', '你好', '--speaker', '旁白', '--out', join(dir, 'x.mp3')], env);
    expect(code).toBe(2);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('loads roles/scripts JSON in live mode', async () => {
    fetchMock.mockResolvedValue(new Response(Uint8Array.from([1]), { status: 200 }));
    const scripts = join(dir, 'scripts.json');
    const roles = join(dir, 'roles.json');
    await writeFile(scripts, JSON.stringify([{ speaker: 'Narrator', text: 'Hello' }]));
    await writeFile(roles, JSON.stringify([{ name: 'Narrator', description: 'Calm voice' }]));
    const code = await runCli(['audio', 'generate', '--scripts-file', scripts, '--roles-file', roles, '--out', join(dir, 'x.mp3')], env);
    expect(code).toBe(0);
    expect(JSON.parse(request().init.body)).toMatchObject({
      scripts: [{ speaker: 'Narrator', text: 'Hello' }],
      roles: [{ name: 'Narrator', description: 'Calm voice' }],
    });
  });

  it('dry-run does not read JSON inputs or contact the API', async () => {
    const code = await runCli(['--dry-run', 'audio', 'generate', '--scripts-file', join(dir, 'missing.json'), '--out', join(dir, 'x.mp3')], env);
    expect(code).toBe(0);
    expect(result().dryRun).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('audio transcribe', () => {
  it('sends multipart ASR fields and emits the transcript JSON', async () => {
    fetchMock.mockResolvedValue(new Response('{"text":"识别结果"}', { status: 200 }));
    const audio = join(dir, 'sample.mp3');
    await writeFile(audio, 'fake-mp3-data');
    const code = await runCli(['audio', 'transcribe', '--file', audio, '--hotwords', '["阶跃星辰","小曦"]'], env);
    expect(code).toBe(0);
    expect(result()).toEqual({ text: '识别结果' });
    const { url, init } = request();
    expect(url).toBe('https://api.stepfun.com/v1/audio/transcriptions');
    const form = init.body as FormData;
    expect(form.get('model')).toBe('stepaudio-2.5-asr');
    expect(form.get('response_format')).toBe('json');
    expect(form.get('hotwords')).toBe('["阶跃星辰","小曦"]');
    expect(form.get('file')).toBeInstanceOf(File);
    expect((form.get('file') as File).name).toBe('sample.mp3');
  });

  it('prints plain transcript with --output text', async () => {
    fetchMock.mockResolvedValue(new Response('{"text":"纯文本"}', { status: 200 }));
    const audio = join(dir, 'sample.wav');
    await writeFile(audio, 'wav-data');
    const code = await runCli(['--output', 'text', 'audio', 'transcribe', '--file', audio], env);
    expect(code).toBe(0);
    expect(stdout.mock.calls.map(call => String(call[0])).join('')).toBe('纯文本\n');
  });

  it.each(['flac', 'm4a', 'opus', 'aac', 'webm', 'mp4'])('accepts %s, which the ASR API supports', async ext => {
    fetchMock.mockResolvedValue(new Response('{"text":"ok"}', { status: 200 }));
    const audio = join(dir, `sample.${ext}`);
    await writeFile(audio, 'audio-data');
    expect(await runCli(['audio', 'transcribe', '--file', audio], env)).toBe(0);
    expect((request().init.body as FormData).get('file')).toBeInstanceOf(File);
  });

  it('rejects raw pcm, which the ASR API refuses', async () => {
    const audio = join(dir, 'sample.pcm');
    await writeFile(audio, 'pcm-data');
    expect(await runCli(['audio', 'transcribe', '--file', audio], env)).toBe(2);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects unsupported files before upload', async () => {
    const audio = join(dir, 'sample.txt');
    await writeFile(audio, 'not audio');
    const code = await runCli(['audio', 'transcribe', '--file', audio], env);
    expect(code).toBe(2);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
