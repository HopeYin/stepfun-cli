import { readFile } from 'node:fs/promises';
import type { Command } from 'commander';
import { resolveRuntime } from '../config.js';
import { usageError } from '../errors.js';
import { apiBinary, isDryRun, readBody, routeForStepAudio3 } from '../http.js';
import { emit } from '../output.js';
import { preflightOutputs, saveAudio, validateAudioOptions } from '../audio-options.js';

async function readArray(path: string, label: string): Promise<unknown[]> {
  let value: unknown;
  try { value = JSON.parse(await readFile(path, 'utf8')); }
  catch (error) { throw usageError(`Cannot read valid ${label} JSON from ${path}: ${error instanceof Error ? error.message : String(error)}`); }
  if (!Array.isArray(value)) throw usageError(`${label} JSON must be an array`);
  return value;
}

export function registerGenerateCommand(parent: Command, env: NodeJS.ProcessEnv): void {
  parent.command('generate')
    .description('Generate dialogue, sound effects and ambience with StepAudio 3 Gen')
    .option('--text <text>', 'single script text; parentheses can contain delivery instructions')
    .option('--speaker <name>', 'speaker name for --text, matching a role')
    .option('--scripts-file <path>', 'JSON array of {speaker?,text} scripts')
    .option('--roles-file <path>', 'JSON array of {name,description} roles')
    .option('--instruction <text>', 'overall scene, BGM and emotional direction')
    .option('--model <model>', 'audio generation model', 'stepaudio-3-gen')
    .option('--response-format <format>', 'mp3, wav, flac, opus, or pcm', 'mp3')
    .option('--speed <number>', '0.5 to 2.0', Number)
    .option('--volume <number>', '0.1 to 2.0', Number)
    .option('--sample-rate <hz>', 'output sample rate', Number)
    .option('--text-normalization <mode>', 'standard or enhanced')
    .requiredOption('--out <path>', 'output audio path')
    .option('--force', 'overwrite existing output')
    .action(async (options, command: Command) => {
      const runtime = routeForStepAudio3(await resolveRuntime(command.optsWithGlobals(), env), options.model, 'stepaudio-3-gen');
      validateAudioOptions(options);
      if (options.text && options.scriptsFile) throw usageError('--text and --scripts-file are mutually exclusive');
      if (!options.text && !options.scriptsFile && !options.instruction) {
        throw usageError('Provide --text, --scripts-file, or --instruction');
      }
      if (options.speaker && !options.rolesFile) throw usageError('--speaker requires --roles-file with a matching role name');
      if (options.textNormalization && !['standard', 'enhanced'].includes(options.textNormalization)) {
        throw usageError('--text-normalization must be standard or enhanced');
      }
      await preflightOutputs(runtime, [options.out], options.force === true);
      const scripts = options.scriptsFile
        ? runtime.dryRun ? `<read from ${options.scriptsFile}>` : await readArray(options.scriptsFile, 'scripts')
        : options.text ? [{ ...(options.speaker ? { speaker: options.speaker } : {}), text: options.text }] : undefined;
      const roles = options.rolesFile
        ? runtime.dryRun ? `<read from ${options.rolesFile}>` : await readArray(options.rolesFile, 'roles')
        : undefined;
      const body: Record<string, unknown> = {
        model: options.model,
        task: 'text_to_audio',
        response_format: options.responseFormat,
      };
      if (scripts !== undefined) body.scripts = scripts;
      if (roles !== undefined) body.roles = roles;
      for (const [flag, field] of [
        ['instruction', 'instruction'], ['speed', 'speed'], ['volume', 'volume'],
        ['sampleRate', 'sample_rate'], ['textNormalization', 'text_normalization'],
      ] as const) if (options[flag] !== undefined) body[field] = options[flag];
      const response = await apiBinary(runtime, '/audio/generate', { method: 'POST', body });
      if (isDryRun(response)) {
        emit(runtime, response, 'Dry run: audio generation request');
        return;
      }
      const saved = await saveAudio(options.out, new Uint8Array(await readBody(runtime, response, r => r.arrayBuffer())), options.force === true);
      emit(runtime, { ...saved, format: options.responseFormat, model: options.model, profile: runtime.profile, ...(runtime.channelFallback ? { channel: 'paygo', fallbackFrom: 'plan' } : {}) }, `${saved.path} (${saved.bytes} bytes)`);
    });
}
