import { mkdir, stat, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import type { Runtime } from './config.js';
import { CliError, usageError } from './errors.js';

export const AUDIO_FORMATS = ['mp3', 'wav', 'flac', 'opus', 'pcm'] as const;
export const SAMPLE_RATES = [8000, 16000, 22050, 24000, 48000];

export function validateAudioOptions(options: {
  responseFormat?: string;
  speed?: number;
  volume?: number;
  sampleRate?: number;
}): void {
  if (options.responseFormat && !AUDIO_FORMATS.includes(options.responseFormat as any)) {
    throw usageError(`--response-format must be one of ${AUDIO_FORMATS.join(', ')}`);
  }
  if (options.speed !== undefined && (!Number.isFinite(options.speed) || options.speed < 0.5 || options.speed > 2)) {
    throw usageError('--speed must be between 0.5 and 2.0');
  }
  if (options.volume !== undefined && (!Number.isFinite(options.volume) || options.volume < 0.1 || options.volume > 2)) {
    throw usageError('--volume must be between 0.1 and 2.0');
  }
  if (options.sampleRate !== undefined && !SAMPLE_RATES.includes(options.sampleRate)) {
    throw usageError(`--sample-rate must be one of ${SAMPLE_RATES.join(', ')}`);
  }
}

export async function preflightOutputs(runtime: Runtime, paths: Array<string | undefined>, force = false): Promise<void> {
  const outputs = paths.filter((path): path is string => typeof path === 'string' && path.length > 0);
  const normalized = outputs.map(path => {
    const absolute = resolve(path);
    return process.platform === 'win32' ? absolute.toLowerCase() : absolute;
  });
  if (new Set(normalized).size !== normalized.length) {
    throw usageError('Audio and subtitle output paths must be different');
  }
  if (runtime.dryRun || force) return;
  for (const path of outputs) {
    let exists = true;
    try { await stat(path); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') exists = false;
      else throw new CliError('internal', `Cannot inspect output path ${path}`, { cause: error });
    }
    if (exists) {
      throw new CliError('usage', `Output already exists: ${path}; use --force to overwrite`, { type: 'output_exists' });
    }
  }
}

export async function saveFile(path: string, data: Uint8Array | string, force = false): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  try {
    await writeFile(path, data, { flag: force ? 'w' : 'wx' });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
      throw new CliError('usage', `Output already exists: ${path}; use --force to overwrite`, { type: 'output_exists', cause: error });
    }
    throw new CliError('internal', `Cannot write output file ${path}: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
}

export async function saveAudio(path: string, data: Uint8Array, force = false): Promise<{ path: string; bytes: number }> {
  await saveFile(path, data, force);
  return { path, bytes: data.byteLength };
}
