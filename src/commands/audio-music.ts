import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Command } from 'commander';
import { resolveRuntime } from '../config.js';
import type { Runtime } from '../config.js';
import { CliError, usageError } from '../errors.js';
import { apiJson, isDryRun, planHasStepAudio3, routeForApi, routeForStepAudio3 } from '../http.js';
import type { DryRunResult } from '../http.js';
import { emit } from '../output.js';
import { preflightOutputs, saveAudio, validateAudioOptions } from '../audio-options.js';

interface MusicResult {
  status?: string;
  audio?: string;
  error?: { stage?: string; message?: string };
  [key: string]: unknown;
}

function addWaitOptions(command: Command): Command {
  return command
    .option('--wait', 'poll every 5 seconds until SUCCESS or FAILED')
    .option('--out <path>', 'save successful Base64 audio to this path')
    .option('--wait-timeout <seconds>', 'maximum polling time', Number, 900)
    .option('--poll-interval <ms>', 'polling interval in milliseconds', Number, 5000)
    .option('--force', 'overwrite existing output');
}

function validateWaitOptions(options: any): void {
  for (const [flag, value] of [['--wait-timeout', options.waitTimeout], ['--poll-interval', options.pollInterval]] as const) {
    if (!Number.isFinite(value) || value <= 0) throw usageError(`${flag} must be a positive number`);
  }
}

function checkFailed(result: MusicResult): void {
  if (result.status !== 'FAILED') return;
  throw new CliError('api', result.error?.message || 'StepFun music task failed', {
    status: 200,
    type: 'music_task_failed',
    retryable: false,
    details: result.error || { stage: 'internal', message: 'Unknown music task failure' },
  });
}

async function queryOnce(runtime: Runtime, taskId: string) {
  return apiJson<MusicResult>(runtime, '/audio/music/query', { method: 'POST', body: { task_id: taskId } });
}

async function waitForMusic(runtime: Runtime, taskId: string, options: any): Promise<MusicResult | DryRunResult> {
  const deadline = Date.now() + options.waitTimeout * 1000;
  while (true) {
    const result = await queryOnce(runtime, taskId);
    if (isDryRun(result)) return result;
    checkFailed(result);
    if (result.status === 'SUCCESS') return result;
    if (Date.now() >= deadline) {
      throw new CliError('network', `Music task ${taskId} did not finish within ${options.waitTimeout}s`, {
        type: 'music_wait_timeout', retryable: true, details: { taskId },
      });
    }
    await sleep(options.pollInterval);
  }
}

async function emitMusicResult(runtime: Runtime, result: MusicResult, taskId: string, options: any): Promise<void> {
  checkFailed(result);
  const { audio, ...metadata } = result;
  if (result.status === 'SUCCESS' && options.out) {
    if (!audio) throw new CliError('api', 'Successful music task did not include audio', { status: 200, type: 'missing_audio' });
    const saved = await saveAudio(options.out, Buffer.from(audio, 'base64'), options.force === true);
    emit(runtime, { ...metadata, task_id: taskId, ...saved, profile: runtime.profile, ...(runtime.channelFallback ? { channel: 'paygo', fallbackFrom: 'plan' } : {}) }, `${saved.path} (${saved.bytes} bytes)`);
    return;
  }
  emit(runtime, {
    ...metadata,
    task_id: taskId,
    ...(result.status === 'SUCCESS' && audio ? { audioOmitted: true, hint: 'Run music query with --out to save the audio' } : {}),
  }, `${taskId}: ${result.status || 'unknown'}`);
}

async function referenceAudio(path: string, dryRun: boolean): Promise<string> {
  if (!['.wav', '.flac', '.opus', '.mp3'].includes(extname(path).toLowerCase())) {
    throw usageError('Reference audio must be wav, flac, opus, or mp3');
  }
  if (dryRun) return `<base64 from ${path}>`;
  try { return (await readFile(path)).toString('base64'); }
  catch (error) { throw usageError(`Cannot read reference audio ${path}: ${error instanceof Error ? error.message : String(error)}`); }
}

export function registerMusicCommands(parent: Command, env: NodeJS.ProcessEnv): void {
  const music = parent.command('music').description('Asynchronous StepAudio music generation');
  const submit = music.command('submit')
    .description('Submit a music task; returns task_id unless --wait is used')
    .requiredOption('--caption <text>', 'style, vocal, mood, key and arrangement direction')
    .option('--task <task>', 'text_to_music, music_cover, or vocal_to_music', 'text_to_music')
    .option('--model-id <model>', 'music model', 'stepaudio-3-music')
    .option('--lyrics <text>', 'lyrics text')
    .option('--lyrics-file <path>', 'read lyrics from a UTF-8 file')
    .option('--instrumental', 'generate instrumental music without lyrics')
    .option('--song-audio <path>', 'reference song for music_cover')
    .option('--vocal-audio <path>', 'dry vocal for vocal_to_music')
    .option('--response-format <format>', 'wav, flac, opus, mp3, or pcm', 'wav')
    .option('--sample-rate <hz>', 'output sample rate; 0 preserves native rate', Number)
    .option('--bit-rate <kbps>', 'MP3/Opus bitrate in kbps', Number)
    .option('--max-tokens <count>', 'maximum generation tokens', Number)
    .option('--temperature <number>', 'sampling temperature; must be nonzero', Number)
    .option('--top-k <count>', 'top-k sampling', Number)
    .option('--top-p <number>', 'nucleus sampling', Number)
    .option('--repetition-penalty <number>', 'repetition penalty', Number)
    .option('--lyrics-rewrite', 'allow lyrics rewriting')
    .option('--disable-caption-rewrite', 'disable caption rewriting');
  addWaitOptions(submit).action(async (options, command: Command) => {
    const runtime = routeForStepAudio3(await resolveRuntime(command.optsWithGlobals(), env), options.modelId, 'stepaudio-3-music');
    validateWaitOptions(options);
    validateAudioOptions({ ...options, sampleRate: options.sampleRate === 0 ? undefined : options.sampleRate });
    if (!['text_to_music', 'music_cover', 'vocal_to_music'].includes(options.task)) throw usageError('Invalid --task');
    if (options.lyrics && options.lyricsFile) throw usageError('--lyrics and --lyrics-file are mutually exclusive');
    if (options.instrumental && (options.lyrics || options.lyricsFile)) throw usageError('--instrumental cannot be combined with lyrics');
    if (options.instrumental && options.task !== 'text_to_music') throw usageError('--instrumental only supports text_to_music');
    if (options.task === 'music_cover' && !options.songAudio) throw usageError('music_cover requires --song-audio');
    if (options.task === 'vocal_to_music' && !options.vocalAudio) throw usageError('vocal_to_music requires --vocal-audio');
    if (options.task !== 'music_cover' && options.songAudio) throw usageError('--song-audio only supports music_cover');
    if (options.task !== 'vocal_to_music' && options.vocalAudio) throw usageError('--vocal-audio only supports vocal_to_music');
    if (options.lyricsRewrite && options.disableCaptionRewrite) throw usageError('--lyrics-rewrite conflicts with --disable-caption-rewrite');
    if (options.temperature === 0) throw usageError('--temperature must be nonzero');
    if (options.out && !options.wait) throw usageError('--out requires --wait on music submit');
    await preflightOutputs(runtime, [options.out], options.force === true);

    let lyrics = options.lyrics;
    if (options.lyricsFile) {
      if (runtime.dryRun) lyrics = `<read from ${options.lyricsFile}>`;
      else {
        try { lyrics = await readFile(options.lyricsFile, 'utf8'); }
        catch (error) { throw usageError(`Cannot read lyrics file: ${error instanceof Error ? error.message : String(error)}`); }
      }
    }
    if (['music_cover', 'vocal_to_music'].includes(options.task) && !lyrics) throw usageError(`${options.task} requires lyrics`);
    if (options.disableCaptionRewrite && !options.instrumental && !lyrics) throw usageError('Lyrics are required when caption rewriting is disabled');

    const body: Record<string, unknown> = {
      task: options.task,
      model_id: options.modelId,
      caption: options.caption,
      response_format: options.responseFormat,
    };
    if (lyrics) body.lyrics = lyrics;
    if (options.instrumental) body.instrumental = true;
    if (options.songAudio) body.song_audio = await referenceAudio(options.songAudio, runtime.dryRun);
    if (options.vocalAudio) body.vocal_audio = await referenceAudio(options.vocalAudio, runtime.dryRun);
    for (const [flag, field] of [
      ['sampleRate', 'sample_rate'], ['bitRate', 'bit_rate'], ['maxTokens', 'max_tokens'],
      ['temperature', 'temperature'], ['topK', 'top_k'], ['topP', 'top_p'],
      ['repetitionPenalty', 'repetition_penalty'],
    ] as const) if (options[flag] !== undefined) body[field] = options[flag];
    if (options.lyricsRewrite) body.lyrics_rewrite = true;
    if (options.disableCaptionRewrite) body.disable_caption_rewrite = true;

    const submitted = await apiJson<{ task_id: string }>(runtime, '/audio/music/submit', { method: 'POST', body });
    if (isDryRun(submitted)) { emit(runtime, submitted, 'Dry run: music submit'); return; }
    if (!options.wait) {
      emit(runtime, { ...submitted, ...(runtime.channelFallback ? { channel: 'paygo', fallbackFrom: 'plan' } : {}) }, submitted.task_id);
      return;
    }
    const result = await waitForMusic(runtime, submitted.task_id, options);
    if (isDryRun(result)) { emit(runtime, result, 'Dry run: music query'); return; }
    await emitMusicResult(runtime, result, submitted.task_id, options);
  });

  const query = music.command('query')
    .description('Query a music task, optionally wait and save its audio')
    .requiredOption('--task-id <id>', 'task_id returned by music submit');
  addWaitOptions(query).action(async (options, command: Command) => {
    const resolved = await resolveRuntime(command.optsWithGlobals(), env);
    const runtime = routeForApi(resolved, planHasStepAudio3(resolved) ? 'auto' : 'paygo');
    validateWaitOptions(options);
    if (options.wait && !options.out) throw usageError('--wait on music query requires --out');
    await preflightOutputs(runtime, [options.out], options.force === true);
    const result = options.wait
      ? await waitForMusic(runtime, options.taskId, options)
      : await queryOnce(runtime, options.taskId);
    if (isDryRun(result)) { emit(runtime, result, 'Dry run: music query'); return; }
    await emitMusicResult(runtime, result, options.taskId, options);
  });
}
