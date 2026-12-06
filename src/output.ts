import type { Runtime } from './config.js';
import { CliError } from './errors.js';

export function emit(runtime: Runtime, data: unknown, text?: string): void {
  if (runtime.output === 'text' && text !== undefined) {
    process.stdout.write(`${text}\n`);
    return;
  }
  process.stdout.write(`${JSON.stringify(data)}\n`);
}

export function errorData(error: unknown): Record<string, unknown> {
  if (error instanceof CliError) {
    return {
      kind: error.kind,
      message: error.message,
      ...(error.type === undefined ? {} : { type: error.type }),
      ...(error.status === undefined ? {} : { status: error.status }),
      ...(error.retryable === undefined ? {} : { retryable: error.retryable }),
      ...(error.details === undefined ? {} : { details: error.details }),
    };
  }
  return {
    kind: 'internal',
    message: error instanceof Error ? error.message : String(error),
    type: 'internal_error',
  };
}

export function printError(error: unknown, output: 'json' | 'text' = 'json'): void {
  if (output === 'text') {
    process.stderr.write(`Error: ${error instanceof Error ? error.message : String(error)}\n`);
    return;
  }
  process.stderr.write(`${JSON.stringify({ error: errorData(error) })}\n`);
}

export function exitCodeFor(error: unknown): number {
  return error instanceof CliError ? error.exitCode : 1;
}
