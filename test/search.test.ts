import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';
import { runCli } from '../src/cli.js';

let env: NodeJS.ProcessEnv;
let stdout: MockInstance<typeof process.stdout.write>;
let stderr: MockInstance<typeof process.stderr.write>;
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(async () => {
  env = {
    STEPFUN_CONFIG_DIR: await mkdtemp(join(tmpdir(), 'stepfun-search-')),
    STEPFUN_API_KEY: 'test-secret-123456',
  };
  stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
  stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });
function json(value: unknown): Response { return new Response(JSON.stringify(value), { status: 200 }); }
function result(): any { return JSON.parse(stdout.mock.calls.map(call => String(call[0])).join('')); }

const webPayload = {
  query: 'StepFun', category: 'programming',
  results: [{ position: 1, title: 'Docs', url: 'https://example.com', time: '2026-01-01', snippet: 'summary', content: 'very long full page' }],
};

describe('web search', () => {
  it('posts query/n/category and emits concise Agent JSON by default', async () => {
    fetchMock.mockResolvedValue(json(webPayload));
    const code = await runCli(['search', 'web', 'StepFun', '--n', '5', '--category', 'programming'], env);
    expect(code).toBe(0);
    expect(result()).toEqual({
      query: 'StepFun', category: 'programming', count: 1,
      results: [{ position: 1, title: 'Docs', url: 'https://example.com', time: '2026-01-01', snippet: 'summary' }],
    });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('https://api.stepfun.com/v1/search');
    expect(JSON.parse(init.body)).toEqual({ query: 'StepFun', n: 5, category: 'programming' });
  });

  it('includes full content only on request', async () => {
    fetchMock.mockResolvedValue(json(webPayload));
    await runCli(['search', 'web', 'StepFun', '--include-content'], env);
    expect(result().results[0].content).toBe('very long full page');
  });

  it('can return the original response envelope with --raw', async () => {
    fetchMock.mockResolvedValue(json(webPayload));
    await runCli(['search', 'web', 'StepFun', '--raw'], env);
    expect(result()).toEqual(webPayload);
  });

  it('validates result count and category locally', async () => {
    expect(await runCli(['search', 'web', 'StepFun', '--n', '21'], env)).toBe(2);
    expect(await runCli(['search', 'web', 'StepFun', '--category', 'unknown'], env)).toBe(2);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('routes paygo-only web search to paygo when Plan is preferred', async () => {
    env.STEPFUN_PROFILE = 'cn-plan';
    fetchMock.mockResolvedValue(json(webPayload));
    expect(await runCli(['search', 'web', 'StepFun'], env)).toBe(0);
    expect(fetchMock.mock.calls[0]![0]).toBe('https://api.stepfun.com/v1/search');
    expect(result()).toMatchObject({ channel: 'paygo', fallbackFrom: 'plan' });
  });

  it('supports dry-run without network access', async () => {
    expect(await runCli(['--dry-run', 'search', 'web', 'StepFun'], env)).toBe(0);
    expect(result().dryRun).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

const imagePayload = {
  code: 0, msg: '',
  data: { result: { block: false, search_results: [{
    contentUrl: 'https://example.com/image.jpg', snippet: '故宫', width: 1920, height: 1080,
    hostPageUrl: 'https://example.com/page', hostname: 'example.com',
  }] } },
};

describe('image search', () => {
  it('uses the Step Plan endpoint and normalizes image results', async () => {
    env.STEPFUN_PROFILE = 'cn-plan';
    fetchMock.mockResolvedValue(json(imagePayload));
    const code = await runCli(['search', 'image', '故宫', '--topk', '2'], env);
    expect(code).toBe(0);
    expect(result()).toMatchObject({ code: 0, msg: '', block: false, count: 1 });
    expect(result().results[0]).toMatchObject({ contentUrl: 'https://example.com/image.jpg', width: 1920 });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('https://api.stepfun.com/step_plan/v1/search-image');
    expect(JSON.parse(init.body)).toEqual({ query: '故宫', topk: 2 });
  });

  it('rejects paygo because image search is Plan-only', async () => {
    expect(await runCli(['search', 'image', '故宫'], env)).toBe(2);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('returns moderation block as a valid empty result, not a transport error', async () => {
    env.STEPFUN_PROFILE = 'global-plan';
    fetchMock.mockResolvedValue(json({ code: 0, msg: '', data: { result: { block: true, search_results: [] } } }));
    expect(await runCli(['search', 'image', '敏感内容'], env)).toBe(0);
    expect(result()).toMatchObject({ block: true, count: 0, results: [] });
    expect(fetchMock.mock.calls[0]![0]).toBe('https://api.stepfun.ai/step_plan/v1/search-image');
  });

  it('treats nonzero business code in HTTP 200 as an API error', async () => {
    env.STEPFUN_PROFILE = 'cn-plan';
    fetchMock.mockResolvedValue(json({ code: 40001, msg: 'invalid request' }));
    expect(await runCli(['search', 'image', '故宫'], env)).toBe(4);
    const error = JSON.parse(stderr.mock.calls.map(call => String(call[0])).join('')).error;
    expect(error).toMatchObject({ status: 200, type: 'image_search_failed', details: { code: 40001, msg: 'invalid request' } });
  });
});
