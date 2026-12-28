import { readFile, stat } from 'node:fs/promises';
import { basename, extname } from 'node:path';
import type { Command } from 'commander';
import { resolveRuntime } from '../config.js';
import { usageError } from '../errors.js';
import { apiForm, isDryRun, planHasStepAudio3, routeForStepAudio3 } from '../http.js';
import { emit } from '../output.js';

// The formats the ASR API names when it rejects a file; raw pcm is refused.
const MIME: Record<string, string> = {
  '.mp3': 'audio/mpeg', '.mpeg': 'audio/mpeg', '.mpga': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg',
  '.opus': 'audio/opus', '.flac': 'audio/flac', '.m4a': 'audio/mp4', '.mp4': 'audio/mp4', '.aac': 'audio/aac', '.webm': 'audio/webm',
};
const FORMAT_LIST = Object.keys(MIME).map(ext => ext.slice(1)).join(', ');

export function registerTranscribeCommand(parent: Command, env: NodeJS.ProcessEnv): void {
  parent.command('transcribe')
    .description('Transcribe a complete audio clip with StepAudio ASR')
    .requiredOption('--file <path>', 'audio under 100 MB: mp3, wav, ogg, opus, flac, m4a, aac, webm, and more')
    .option('--model <model>', 'ASR model; cn-plan defaults to stepaudio-3-asr-max, other profiles to stepaudio-2.5-asr')
    .option('--hotwords <json>', 'JSON array of hotwords')
    .action(async (options, command: Command) => {
      const resolved = await resolveRuntime(command.optsWithGlobals(), env);
      options.model ||= planHasStepAudio3(resolved) ? 'stepaudio-3-asr-max' : 'stepaudio-2.5-asr';
      const runtime = routeForStepAudio3(resolved, options.model, 'stepaudio-3-asr-max');
      const extension = extname(options.file).toLowerCase();
      if (!MIME[extension]) throw usageError(`ASR file extension must be one of ${FORMAT_LIST}`);
      let hotwords: unknown[] | undefined;
      if (options.hotwords) {
        try { hotwords = JSON.parse(options.hotwords); } catch { throw usageError('--hotwords must be a JSON array'); }
        if (!Array.isArray(hotwords) || hotwords.some(item => typeof item !== 'string')) {
          throw usageError('--hotwords must be a JSON array of strings');
        }
      }
      const form = new FormData();
      form.set('model', options.model);
      form.set('response_format', 'json');
      if (hotwords) form.set('hotwords', JSON.stringify(hotwords));
      if (runtime.dryRun) {
        form.set('file', `<file:${options.file}>`);
      } else {
        const info = await stat(options.file).catch(error => { throw usageError(`Cannot read audio file ${options.file}: ${error.message}`); });
        if (!info.isFile()) throw usageError('--file must point to a regular file');
        if (info.size >= 100 * 1024 * 1024) throw usageError('ASR audio must be under 100 MB');
        const bytes = await readFile(options.file);
        form.set('file', new File([new Uint8Array(bytes)], basename(options.file), { type: MIME[extension] }));
      }
      const result = await apiForm<{ text: string }>(runtime, '/audio/transcriptions', form);
      if (isDryRun(result)) emit(runtime, result, 'Dry run: ASR multipart request');
      else emit(runtime, result, result.text);
    });
}
