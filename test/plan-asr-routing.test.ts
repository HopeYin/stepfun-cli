import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { runCli } from '../src/cli.js';

let dir: string;
let env: NodeJS.ProcessEnv;
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'stepfun-plan-asr-'));
  env = { STEPFUN_CONFIG_DIR: join(dir, 'config'), STEPFUN_API_KEY: 'test-secret-123456', STEPFUN_PROFILE: 'cn-plan' };
  vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
  vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('routes ASR to paygo when Plan is preferred because the Plan path is unavailable', async () => {
  fetchMock.mockResolvedValue(new Response('{"text":"你好"}', { status: 200 }));
  const audio = join(dir, 'sample.mp3');
  await writeFile(audio, 'short audio');
  const code = await runCli(['audio', 'transcribe', '--file', audio], env);
  expect(code).toBe(0);
  expect(fetchMock.mock.calls[0]![0]).toBe('https://api.stepfun.com/v1/audio/transcriptions');
});
