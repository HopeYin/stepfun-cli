export type ErrorKind = 'usage' | 'auth' | 'api' | 'network' | 'config' | 'internal';

const EXIT_CODES: Record<ErrorKind, number> = {
  usage: 2,
  auth: 3,
  api: 4,
  network: 5,
  config: 2,
  internal: 1,
};

export class CliError extends Error {
  readonly exitCode: number;
  readonly kind: ErrorKind;
  readonly status?: number;
  readonly type?: string;
  readonly retryable?: boolean;
  readonly details?: unknown;

  constructor(kind: ErrorKind, message: string, options: {
    status?: number;
    type?: string;
    retryable?: boolean;
    details?: unknown;
    cause?: unknown;
  } = {}) {
    super(message, { cause: options.cause });
    this.name = 'CliError';
    this.kind = kind;
    this.exitCode = EXIT_CODES[kind];
    if (options.status !== undefined) this.status = options.status;
    if (options.type !== undefined) this.type = options.type;
    if (options.retryable !== undefined) this.retryable = options.retryable;
    if (options.details !== undefined) this.details = options.details;
  }
}

export function usageError(message: string): CliError {
  return new CliError('usage', message, { type: 'invalid_usage' });
}
