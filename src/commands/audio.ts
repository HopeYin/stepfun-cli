import type { Command } from 'commander';
import { registerTtsCommand } from './audio-tts.js';
import { registerGenerateCommand } from './audio-generate.js';
import { registerTranscribeCommand } from './audio-transcribe.js';
import { registerMusicCommands } from './audio-music.js';
import { registerVoiceCommands } from './audio-voice.js';

export function registerAudioCommands(program: Command, env: NodeJS.ProcessEnv): void {
  const audio = program.command('audio').description('StepFun Audio: TTS, generation, music, voices and ASR');
  registerTtsCommand(audio, env);
  registerGenerateCommand(audio, env);
  registerTranscribeCommand(audio, env);
  registerMusicCommands(audio, env);
  registerVoiceCommands(audio, env);
}
