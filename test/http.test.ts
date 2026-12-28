import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiBinary, apiForm, apiJson, assertChannel, isDryRun } from '../src/http.js';
import { makeRuntime } from './helpers.js';

afterEach(() => vi.unstubAllGlobals());

describe('HTTP client', () => {
  it('sends bearer JSON and returns parsed data', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: true }), {
      status: 200, headers: { 'content-type': 'application/json' },
    }));
    vi.stubGlobal('fetch', fetchMock);
    const result = await apiJson<{ ok: boolean }>(makeRuntime(), '/search', {
      method: 'POST', body: { query: 'StepFun', n: 2 },
    });
    expect(result).toEqual({ ok: true });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('https://api.stepfun.com/v1/search');
    expect(init.headers.Authorization).toBe('Bearer test-secret-key');
    expect(init.headers['Content-Type']).toBe('application/json');
    expect(init.body).toBe(JSON.stringify({ query: 'StepFun', n: 2 }));
  });

  it('preserves API error type, HTTP status and retry header', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
      error: { message: 'slow down', type: 'rate_limited' },
    }), { status: 429, headers: { 'x-should-retry': 'true', 'x-request-id': 'req-1' } })));
    await expect(apiJson(makeRuntime(), '/search', { method: 'POST', body: {} })).rejects.toMatchObject({
      exitCode: 4, status: 429, type: 'rate_limited', retryable: true,
      details: { requestId: 'req-1' },
    });
  });

  it('does not leak the key or request body into verbose logs', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{}', { status: 200 })));
    const write = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    await apiJson(makeRuntime({ verbose: true }), '/search', {
      method: 'POST', body: { secret: 'do-not-log', audio: 'YmFzZTY0' },
    });
    const logs = write.mock.calls.flat().join('');
    expect(logs).toContain('POST https://api.stepfun.com/v1/search');
    expect(logs).not.toContain('test-secret-key');
    expect(logs).not.toContain('do-not-log');
    expect(logs).not.toContain('YmFzZTY0');
    write.mockRestore();
  });

  it('wraps network failures with exit code 5', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('socket closed')));
    await expect(apiJson(makeRuntime(), '/search')).rejects.toMatchObject({
      kind: 'network', exitCode: 5,
    });
  });

  it('reports a timeout while reading the response body as a network error', async () => {
    const body = new ReadableStream({
      start(controller) { controller.error(new DOMException('The operation was aborted due to timeout', 'TimeoutError')); },
    });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(body, { status: 200 })));
    await expect(apiJson(makeRuntime(), '/audio/music/query')).rejects.toMatchObject({
      kind: 'network', exitCode: 5, type: 'network_error', message: expect.stringContaining('timed out'),
    });
  });

  it('lets FormData set its own multipart boundary', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('{"text":"ok"}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const form = new FormData();
    form.set('model', 'stepaudio-2.5-asr');
    await apiForm(makeRuntime(), '/audio/transcriptions', form);
    const init = fetchMock.mock.calls[0]![1];
    expect(init.body).toBe(form);
    expect(init.headers['Content-Type']).toBeUndefined();
  });

  it('returns binary responses without parsing them as JSON', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(Uint8Array.from([1, 2, 3]), { status: 200 })));
    const response = await apiBinary(makeRuntime(), '/audio/speech', { method: 'POST', body: { input: 'hi' } });
    expect(response).toBeInstanceOf(Response);
    expect(new Uint8Array(await (response as Response).arrayBuffer())).toEqual(Uint8Array.from([1, 2, 3]));
  });

  it('dry-run never fetches and redacts multipart file contents', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const form = new FormData();
    form.set('purpose', 'storage');
    form.set('file', new File(['secret-audio'], 'voice.mp3', { type: 'audio/mpeg' }));
    const result = await apiForm(makeRuntime({ dryRun: true }), '/files', form);
    expect(isDryRun(result)).toBe(true);
    expect(JSON.stringify(result)).not.toContain('secret-audio');
    expect(JSON.stringify(result)).toContain('voice.mp3');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('channel guard', () => {
  it('rejects a plan-only operation on paygo', () => {
    expect(() => assertChannel(makeRuntime(), 'plan')).toThrowError(/Step Plan/);
  });
  it('rejects a paygo-only operation on plan', () => {
    expect(() => assertChannel(makeRuntime({ profile: 'cn-plan', channel: 'plan' }), 'paygo')).toThrowError(/按量/);
  });
  it('allows either channel when documented as dual', () => {
    expect(() => assertChannel(makeRuntime(), 'both')).not.toThrow();
  });
});
