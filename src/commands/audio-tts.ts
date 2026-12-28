import type { Command } from 'commander';
import { resolveRuntime } from '../config.js';
import type { Runtime } from '../config.js';
import { CliError, usageError } from '../errors.js';
import { apiBinary, apiJson, assertChannel, isDryRun, planHasStepAudio3, readBody } from '../http.js';
import { emit } from '../output.js';
import { parseSSE } from '../sse.js';
import { preflightOutputs, saveAudio, saveFile, validateAudioOptions } from '../audio-options.js';

async function saveSseAudio(runtime: Runtime, response: Response, options: any): Promise<void> {
  const contentType = response.headers.get('content-type') || '';
  if (!contentType.includes('text/event-stream')) {
    throw new CliError('api', `Expected text/event-stream but received ${contentType || 'unknown content type'}`, { type: 'invalid_stream_response' });
  }
  const chunks: Buffer[] = [];
  const subtitles: unknown[] = [];
  let finished = false;
  for await (const event of parseSSE(response)) {
    if (event.data === '[DONE]') break;
    let data: any;
    try { data = JSON.parse(event.data); } catch (error) {
      throw new CliError('api', 'Invalid JSON in StepFun audio SSE event', { type: 'invalid_stream_event', cause: error });
    }
    // StepFun names the event in the JSON `type` field and sends no SSE `event:` line.
    const type = data.type ?? event.event;
    if (type === 'speech.audio.delta') {
      if (typeof data.audio === 'string' && data.audio) chunks.push(Buffer.from(data.audio, 'base64'));
    } else if (type === 'response.subtitle') {
      subtitles.push(data.data ?? data);
    } else if (type === 'speech.audio.done') {
      finished = true;
    } else if (type === 'speech.audio.error') {
      throw new CliError('api', data.error?.message || data.message || 'StepFun audio stream failed', {
        type: data.error?.type || data.type || 'audio_stream_error',
        details: data,
      });
    }
  }
  if (!finished) throw new CliError('api', 'Audio stream ended before speech.audio.done', { type: 'incomplete_stream' });
  const saved = await saveAudio(options.out, Buffer.concat(chunks), options.force === true);
  let subtitlesPath: string | undefined;
  if (options.subtitlesOut) {
    subtitlesPath = options.subtitlesOut;
    await saveFile(String(options.subtitlesOut), `${JSON.stringify(subtitles, null, 2)}\n`, options.force === true);
  }
  emit(runtime, {
    ...saved,
    format: options.responseFormat,
    model: options.model,
    voice: options.voice,
    profile: runtime.profile,
    ...(subtitlesPath ? { subtitlesPath } : {}),
  }, `${saved.path} (${saved.bytes} bytes)`);
}

export function registerTtsCommand(parent: Command, env: NodeJS.ProcessEnv): void {
  parent.command('tts')
    .description('Synthesize speech with StepAudio TTS')
    .requiredOption('--text <text>', 'text to synthesize (maximum 1000 characters)')
    .requiredOption('--voice <id>', 'official or cloned voice ID')
    .option('--out <path>', 'output audio path; required unless --return-url')
    .option('--model <model>', 'TTS model; global-plan defaults to stepaudio-2.5-tts, other profiles to stepaudio-3-tts')
    .option('--response-format <format>', 'mp3, wav, flac, opus, or pcm', 'mp3')
    .option('--speed <number>', '0.5 to 2.0', Number)
    .option('--volume <number>', '0.1 to 2.0', Number)
    .option('--sample-rate <hz>', '8000, 16000, 22050, 24000, or 48000', Number)
    .option('--instruction <text>', 'role, emotion and tone instruction for StepAudio 2.5/3')
    .option('--text-normalization <mode>', 'standard or enhanced')
    .option('--markdown-filter', 'filter Markdown before synthesis')
    .option('--stream', 'receive Base64 audio chunks through SSE')
    .option('--timestamp', 'return word-level subtitles; requires --stream or --return-url')
    .option('--return-url', 'return a 12-hour download URL instead of audio bytes')
    .option('--subtitles-out <path>', 'save streamed subtitles as a JSON array')
    .option('--force', 'overwrite existing output files')
    .action(async (options, command: Command) => {
      const runtime = await resolveRuntime(command.optsWithGlobals(), env);
      assertChannel(runtime, 'both');
      options.model ||= runtime.channel === 'plan' && !planHasStepAudio3(runtime) ? 'stepaudio-2.5-tts' : 'stepaudio-3-tts';
      validateAudioOptions(options);
      if (options.text.length > 1000) throw usageError('--text cannot exceed 1000 characters');
      if (options.stream && options.returnUrl) throw usageError('--stream and --return-url are mutually exclusive');
      if (!options.returnUrl && !options.out) throw usageError('--out is required unless --return-url is used');
      if (options.returnUrl && options.out) throw usageError('--out cannot be combined with --return-url');
      if (options.timestamp && !options.stream && !options.returnUrl) {
        throw usageError('--timestamp requires --stream or --return-url');
      }
      if (options.subtitlesOut && !options.stream) throw usageError('--subtitles-out requires --stream');
      if (options.textNormalization && !['standard', 'enhanced'].includes(options.textNormalization)) {
        throw usageError('--text-normalization must be standard or enhanced');
      }
      await preflightOutputs(runtime, [options.out, options.subtitlesOut], options.force === true);
      const body: Record<string, unknown> = {
        model: options.model,
        input: options.text,
        voice: options.voice,
        response_format: options.responseFormat,
        // Send stream_format only for SSE: the API rejects it with return_url, and rejects wav whenever it is present.
        ...(options.stream ? { stream_format: 'sse' } : {}),
      };
      for (const [flag, field] of [
        ['speed', 'speed'], ['volume', 'volume'], ['sampleRate', 'sample_rate'],
        ['instruction', 'instruction'], ['textNormalization', 'text_normalization'],
      ] as const) if (options[flag] !== undefined) body[field] = options[flag];
      if (options.markdownFilter) body.markdown_filter = true;
      if (options.timestamp) body.timestamp = true;
      if (options.returnUrl) body.return_url = true;

      if (options.returnUrl) {
        const result = await apiJson<Record<string, unknown>>(runtime, '/audio/speech', { method: 'POST', body });
        const text = isDryRun(result) ? 'Dry run: TTS URL request' : String((result as any).data?.url || 'TTS URL created');
        emit(runtime, result, text);
        return;
      }
      const response = await apiBinary(runtime, '/audio/speech', { method: 'POST', body });
      if (isDryRun(response)) {
        emit(runtime, response, 'Dry run: TTS audio request');
        return;
      }
      if (options.stream) {
        await saveSseAudio(runtime, response, options);
        return;
      }
      const bytes = new Uint8Array(await readBody(runtime, response, r => r.arrayBuffer()));
      const saved = await saveAudio(options.out, bytes, options.force === true);
      emit(runtime, {
        ...saved,
        format: options.responseFormat,
        model: options.model,
        voice: options.voice,
        profile: runtime.profile,
      }, `${saved.path} (${saved.bytes} bytes)`);
    });
}
