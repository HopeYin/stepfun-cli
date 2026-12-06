import type { Runtime } from '../src/config.js';

export function makeRuntime(overrides: Partial<Runtime> = {}): Runtime {
  return {
    profile: 'cn-paygo',
    region: 'cn',
    channel: 'paygo',
    baseUrl: 'https://api.stepfun.com/v1',
    apiKey: 'test-secret-key',
    keySource: 'flag',
    output: 'json',
    timeout: 300,
    dryRun: false,
    verbose: false,
    quiet: false,
    configPath: '/tmp/stepfun-test-config.json',
    ...overrides,
  };
}

export function chunkResponse(chunks: string[], contentType = 'text/event-stream'): Response {
  const encoder = new TextEncoder();
  return new Response(new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  }), { headers: { 'content-type': contentType } });
}
