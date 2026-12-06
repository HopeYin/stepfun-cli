import { afterEach, describe, expect, it, vi } from 'vitest';
import { CliError } from '../src/errors.js';
import { emit, printError } from '../src/output.js';
import { makeRuntime } from './helpers.js';

afterEach(() => vi.restoreAllMocks());

describe('Agent output contract', () => {
  it('emits exactly one JSON document to stdout', () => {
    const write = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    emit(makeRuntime(), { path: 'speech.mp3', bytes: 42 });
    expect(write.mock.calls).toEqual([[JSON.stringify({ path: 'speech.mp3', bytes: 42 }) + '\n']]);
  });

  it('uses human text only when explicitly requested', () => {
    const write = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    emit(makeRuntime({ output: 'text' }), { text: 'ignored' }, 'speech.mp3 (42 bytes)');
    expect(write).toHaveBeenCalledWith('speech.mp3 (42 bytes)\n');
  });

  it('prints structured errors to stderr without stack traces', () => {
    const write = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const error = new CliError('api', 'rate limited', { status: 429, type: 'rate_limited', retryable: true });
    printError(error, 'json');
    const output = JSON.parse(String(write.mock.calls[0]![0]));
    expect(output.error).toMatchObject({ kind: 'api', message: 'rate limited', status: 429, type: 'rate_limited', retryable: true });
    expect(JSON.stringify(output)).not.toContain('stack');
  });
});
