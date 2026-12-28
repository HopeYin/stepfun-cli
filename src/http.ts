import type { Runtime } from './config.js';
import { CliError } from './errors.js';

export interface ApiOptions {
  method?: 'GET' | 'POST' | 'DELETE';
  body?: unknown;
}

export interface DryRunResult {
  dryRun: true;
  request: {
    method: string;
    url: string;
    body?: unknown;
  };
}

export function isDryRun(value: unknown): value is DryRunResult {
  return Boolean(value && typeof value === 'object' && (value as { dryRun?: unknown }).dryRun === true);
}

export function routeForApi(runtime: Runtime, target: 'auto' | 'plan' | 'paygo'): Runtime {
  if (target === 'auto' || runtime.channel === target) return runtime;
  if (target === 'plan') {
    assertChannel(runtime, 'plan');
    return runtime;
  }
  const planSuffix = '/step_plan/v1';
  if (!runtime.baseUrl.endsWith(planSuffix)) {
    throw new CliError('usage', '自定义 base URL 无法自动回退按量通道；请显式设置对应的按量 API Root', { type: 'unsupported_channel' });
  }
  return {
    ...runtime,
    channel: 'paygo',
    baseUrl: `${runtime.baseUrl.slice(0, -planSuffix.length)}/v1`,
    channelFallback: true,
  };
}

// The China Step Plan covers StepAudio 3; the international Plan has not announced it.
export function planHasStepAudio3(runtime: Runtime): boolean {
  return runtime.channel === 'plan' && runtime.region === 'cn';
}

// Use Plan only when it serves the requested StepAudio 3 model; otherwise fall back to paygo.
export function routeForStepAudio3(runtime: Runtime, model: string, planModel: string): Runtime {
  return routeForApi(runtime, planHasStepAudio3(runtime) && model === planModel ? 'auto' : 'paygo');
}

export function assertChannel(runtime: Runtime, allowed: 'plan' | 'paygo' | 'both'): void {
  if (allowed === 'both' || runtime.channel === allowed) return;
  if (allowed === 'plan') {
    throw new CliError('usage', `文搜图仅支持 Step Plan；请使用 --profile cn-plan 或 global-plan`, { type: 'unsupported_channel' });
  }
  throw new CliError('usage', `此接口目前仅确认支持按量付费通道；请使用 --profile cn-paygo 或 global-paygo，不会自动切换计费通道`, { type: 'unsupported_channel' });
}

function sanitizeJson(value: unknown, key = ''): unknown {
  if ((key === 'song_audio' || key === 'vocal_audio') && typeof value === 'string') {
    return `<base64:${value.length} chars>`;
  }
  if (Array.isArray(value)) return value.map(item => sanitizeJson(item));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, sanitizeJson(item, name)]));
  }
  return value;
}

function formSummary(form: FormData): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of form.entries()) {
    result[key] = typeof value === 'string'
      ? value
      : { name: value.name, size: value.size, type: value.type };
  }
  return result;
}

function dryRun(runtime: Runtime, path: string, options: ApiOptions, form?: FormData): DryRunResult {
  const method = options.method ?? (form || options.body !== undefined ? 'POST' : 'GET');
  const body = form ? formSummary(form) : sanitizeJson(options.body);
  return {
    dryRun: true,
    request: {
      method,
      url: `${runtime.baseUrl}${path}`,
      ...(body === undefined ? {} : { body }),
    },
  };
}

async function request(runtime: Runtime, path: string, options: ApiOptions = {}, form?: FormData): Promise<Response | DryRunResult> {
  if (runtime.dryRun) return dryRun(runtime, path, options, form);
  const method = options.method ?? (form || options.body !== undefined ? 'POST' : 'GET');
  const url = `${runtime.baseUrl}${path}`;
  const headers: Record<string, string> = {
    Authorization: `Bearer ${runtime.apiKey}`,
    'User-Agent': 'stepfun-cli/0.1.4',
  };
  if (!form && options.body !== undefined) headers['Content-Type'] = 'application/json';
  if (runtime.verbose) process.stderr.write(`> ${method} ${url}\n`);

  let response: Response;
  try {
    response = await fetch(url, {
      method,
      headers,
      body: form ?? (options.body === undefined ? null : JSON.stringify(options.body)),
      signal: AbortSignal.timeout(runtime.timeout * 1000),
    });
  } catch (error) {
    const message = error instanceof Error && error.name === 'TimeoutError'
      ? `Request timed out after ${runtime.timeout}s: ${method} ${url}`
      : `Network request failed: ${method} ${url}: ${error instanceof Error ? error.message : String(error)}`;
    throw new CliError('network', message, { type: 'network_error', cause: error });
  }
  if (runtime.verbose) process.stderr.write(`< ${response.status} ${response.statusText}\n`);
  if (response.ok) return response;

  const raw = await readBody(runtime, response, r => r.text());
  let payload: any = {};
  try { payload = raw ? JSON.parse(raw) : {}; } catch { payload = { message: raw }; }
  const apiError = payload?.error ?? payload ?? {};
  const retryHeader = response.headers.get('x-should-retry');
  const requestId = response.headers.get('x-request-id');
  throw new CliError('api', apiError.message || `StepFun API returned HTTP ${response.status}`, {
    status: response.status,
    type: apiError.type || `http_${response.status}`,
    retryable: retryHeader ? retryHeader === 'true' : [429, 500, 503].includes(response.status),
    details: {
      ...(requestId ? { requestId } : {}),
      ...(apiError.stage ? { stage: apiError.stage } : {}),
    },
  });
}

/** Read a response body; the request's timeout signal also covers this read. */
export async function readBody<T>(runtime: Runtime, response: Response, read: (response: Response) => Promise<T>): Promise<T> {
  try {
    return await read(response);
  } catch (error) {
    if (error instanceof CliError) throw error;
    const timedOut = error instanceof Error && error.name === 'TimeoutError';
    const message = timedOut
      ? `Request timed out after ${runtime.timeout}s while reading the response; raise --timeout`
      : `Network error while reading the response: ${error instanceof Error ? error.message : String(error)}`;
    throw new CliError('network', message, { type: 'network_error', retryable: timedOut, cause: error });
  }
}

export async function apiJson<T>(runtime: Runtime, path: string, options: ApiOptions = {}): Promise<T | DryRunResult> {
  const response = await request(runtime, path, options);
  if (isDryRun(response)) return response;
  const raw = await readBody(runtime, response, r => r.text());
  try { return JSON.parse(raw) as T; } catch (error) {
    throw new CliError('api', `StepFun API returned non-JSON data (${response.headers.get('content-type') || 'unknown content type'})`, {
      status: response.status,
      type: 'invalid_json_response',
      cause: error,
    });
  }
}

export async function apiBinary(runtime: Runtime, path: string, options: ApiOptions = {}): Promise<Response | DryRunResult> {
  return request(runtime, path, options);
}

export async function apiForm<T>(runtime: Runtime, path: string, form: FormData): Promise<T | DryRunResult> {
  const response = await request(runtime, path, { method: 'POST' }, form);
  if (isDryRun(response)) return response;
  const raw = await readBody(runtime, response, r => r.text());
  try { return JSON.parse(raw) as T; } catch (error) {
    throw new CliError('api', 'StepFun API returned non-JSON data for multipart request', {
      status: response.status,
      type: 'invalid_json_response',
      cause: error,
    });
  }
}
