import { readFile, stat } from 'node:fs/promises';
import { basename, extname } from 'node:path';
import type { Command } from 'commander';
import { resolveRuntime } from '../config.js';
import { CliError, usageError } from '../errors.js';
import { apiForm, apiJson, assertChannel, isDryRun, routeForApi } from '../http.js';
import { emit } from '../output.js';

export function registerVoiceCommands(parent: Command, env: NodeJS.ProcessEnv): void {
  const voice = parent.command('voice').description('Clone and list StepFun voices');
  voice.command('clone')
    .description('Upload a 5–18 second mp3/wav sample, then clone its voice')
    .requiredOption('--file <path>', '5–18 second mp3 or wav source audio')
    .option('--text <text>', 'transcript of the source audio; improves cloning')
    .option('--text-file <path>', 'read the source transcript from UTF-8 text')
    .option('--model <model>', 'stepaudio-3-tts, stepaudio-2.5-tts, step-tts-2, or step-tts-mini', 'stepaudio-2.5-tts')
    .action(async (options, command: Command) => {
      const runtime = await resolveRuntime(command.optsWithGlobals(), env);
      assertChannel(runtime, 'both');
      const uploadRuntime = routeForApi(runtime, 'paygo');
      const extension = extname(options.file).toLowerCase();
      if (!['.mp3', '.wav'].includes(extension)) throw usageError('Voice cloning source must be mp3 or wav');
      if (!['stepaudio-3-tts', 'stepaudio-2.5-tts', 'step-tts-2', 'step-tts-mini'].includes(options.model)) throw usageError('Unsupported voice cloning model');
      if (options.text && options.textFile) throw usageError('--text and --text-file are mutually exclusive');
      if (runtime.dryRun) {
        emit(runtime, {
          dryRun: true,
          steps: [
            { method: 'POST', url: `${uploadRuntime.baseUrl}/files`, body: { purpose: 'storage', file: { name: basename(options.file) } } },
            { method: 'POST', url: `${runtime.baseUrl}/audio/voices`, body: { model: options.model, file_id: '<uploaded-file-id>', ...(options.text ? { text: options.text } : {}) } },
          ],
        }, 'Dry run: upload source, then clone voice');
        return;
      }
      let transcript = options.text;
      if (options.textFile) {
        try { transcript = await readFile(options.textFile, 'utf8'); }
        catch (error) { throw usageError(`Cannot read transcript: ${error instanceof Error ? error.message : String(error)}`); }
      }
      const info = await stat(options.file).catch(error => { throw usageError(`Cannot read source audio: ${error.message}`); });
      if (!info.isFile() || info.size === 0) throw usageError('Source audio must be a non-empty regular file');
      const form = new FormData();
      form.set('purpose', 'storage');
      form.set('file', new File([new Uint8Array(await readFile(options.file))], basename(options.file), {
        type: extension === '.mp3' ? 'audio/mpeg' : 'audio/wav',
      }));
      const uploaded = await apiForm<{ id: string }>(uploadRuntime, '/files', form);
      if (isDryRun(uploaded)) { emit(runtime, uploaded, 'Dry run: file upload'); return; }
      if (!uploaded.id) throw new CliError('api', 'File upload response did not include id', { type: 'missing_file_id' });
      const cloned = await apiJson<Record<string, unknown>>(runtime, '/audio/voices', {
        method: 'POST',
        body: { model: options.model, file_id: uploaded.id, ...(transcript ? { text: transcript } : {}) },
      });
      if (isDryRun(cloned)) { emit(runtime, cloned, 'Dry run: voice clone'); return; }
      emit(runtime, { ...cloned, fileId: uploaded.id, model: options.model, profile: runtime.profile }, `Voice ID: ${String(cloned.id)}`);
    });

  voice.command('list')
    .description('List cloned voices with cursor pagination')
    .option('--limit <count>', '1 to 100', Number, 20)
    .option('--order <order>', 'asc or desc', 'desc')
    .option('--before <voice-id>', 'return items before this voice ID')
    .option('--after <voice-id>', 'return items after this voice ID')
    .action(async (options, command: Command) => {
      const runtime = await resolveRuntime(command.optsWithGlobals(), env);
      assertChannel(runtime, 'both');
      if (!Number.isInteger(options.limit) || options.limit < 1 || options.limit > 100) throw usageError('--limit must be an integer from 1 to 100');
      if (!['asc', 'desc'].includes(options.order)) throw usageError('--order must be asc or desc');
      if (options.before && options.after) throw usageError('--before and --after are mutually exclusive');
      const query = new URLSearchParams({ limit: String(options.limit), order: options.order });
      if (options.before) query.set('before', options.before);
      if (options.after) query.set('after', options.after);
      const result = await apiJson<Record<string, unknown>>(runtime, `/audio/voices?${query}`, { method: 'GET' });
      const count = isDryRun(result) ? 0 : Array.isArray(result.data) ? result.data.length : 0;
      emit(runtime, result, `${count} voice(s)`);
    });
}
