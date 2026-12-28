import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import type { Command } from 'commander';
import { getConfigPath, loadConfig, maskKey, removeProfile, resolveRuntime, saveProfileKey, setActiveProfile } from '../config.js';
import { CliError, usageError } from '../errors.js';
import { printError } from '../output.js';
import { PROFILES, PROFILE_NAMES } from '../profiles.js';
import type { Profile } from '../profiles.js';

function outputMode(command: Command, env: NodeJS.ProcessEnv): 'json' | 'text' {
  const value = command.optsWithGlobals().output || env.STEPFUN_OUTPUT || 'json';
  return value === 'text' ? 'text' : 'json';
}

function emitAuth(command: Command, env: NodeJS.ProcessEnv, data: unknown, text: string): void {
  if (outputMode(command, env) === 'text') process.stdout.write(`${text}\n`);
  else process.stdout.write(`${JSON.stringify(data)}\n`);
}

function interactive(): boolean {
  return process.stdin.isTTY === true && process.stdout.isTTY === true;
}

async function ask(question: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try { return (await new Promise<string>(resolve => rl.question(question, resolve))).trim(); }
  finally { rl.close(); }
}

async function askHidden(question: string): Promise<string> {
  let muted = false;
  const hiddenOutput = new Writable({
    write(chunk, encoding, callback) {
      if (!muted) process.stdout.write(chunk, encoding);
      callback();
    },
  });
  const rl = createInterface({ input: process.stdin, output: hiddenOutput, terminal: true });
  const pending = new Promise<string>(resolve => rl.question(question, resolve));
  muted = true;
  try { return (await pending).trim(); }
  finally { rl.close(); process.stdout.write('\n'); }
}

export function registerAuthCommands(program: Command, env: NodeJS.ProcessEnv = process.env): void {
  const auth = program.command('auth').description('Manage four StepFun API-key profiles');

  auth.command('login')
    .description('Save an API key locally; no network request is made')
    .option('--profile <profile>', `one of ${PROFILE_NAMES.join(', ')}`)
    .option('--api-key <key>', 'StepFun API key')
    .option('--use', 'also make this profile the default')
    .action(async (options, command: Command) => {
      const globals = command.optsWithGlobals();
      const config = await loadConfig(env);
      let profileName = options.profile || globals.profile || env.STEPFUN_PROFILE;
      if (!profileName && interactive()) {
        profileName = await ask(`Choose profile (${PROFILE_NAMES.join('/')}) [${config.activeProfile}]: `) || config.activeProfile;
      }
      profileName ||= config.activeProfile;
      const profile = profileName as Profile;
      if (!PROFILE_NAMES.includes(profile)) throw usageError(`Unknown profile "${profileName}". Choose: ${PROFILE_NAMES.join(', ')}`);
      let apiKey = options.apiKey || globals.apiKey || env[PROFILES[profile].envKey] || env.STEPFUN_API_KEY;
      if (!apiKey && interactive()) apiKey = await askHidden(`API key for ${profile}: `);
      if (!apiKey) throw usageError('Non-interactive login requires --api-key <key> (or STEPFUN_API_KEY)');
      // Keep a working default: saving another key must not silently switch billing channels.
      const previous = config.activeProfile;
      const activate = options.use === true || profile === previous || !config.profiles[previous]?.apiKey;
      await saveProfileKey(profile, apiKey, env);
      if (activate) await setActiveProfile(profile, env);
      const activeProfile = activate ? profile : previous;
      emitAuth(command, env, {
        saved: true,
        profile,
        active: activate,
        activeProfile,
        verified: false,
        configPath: getConfigPath(env),
      }, activate
        ? `Saved ${profile}; it is now active. Credentials were not verified online.`
        : `Saved ${profile}; active profile is still ${activeProfile}. Run step auth use ${profile} to switch. Credentials were not verified online.`);
    });

  auth.command('use')
    .description('Select the default profile')
    .argument('<profile>', `one of ${PROFILE_NAMES.join(', ')}`)
    .action(async (profile: string, _options: unknown, command: Command) => {
      await setActiveProfile(profile, env);
      emitAuth(command, env, { activeProfile: profile }, `Active profile: ${profile}`);
    });

  auth.command('status')
    .description('Show local credential status without contacting StepFun')
    .action(async (_options: unknown, command: Command) => {
      const globals = command.optsWithGlobals();
      const config = await loadConfig(env);
      const profile = globals.profile || env.STEPFUN_PROFILE || config.activeProfile;
      try {
        const runtime = await resolveRuntime({ ...globals, profile }, env);
        emitAuth(command, env, {
          profile: runtime.profile,
          region: runtime.region,
          channel: runtime.channel,
          baseUrl: runtime.baseUrl,
          authenticated: true,
          keySource: runtime.keySource,
          keyMasked: maskKey(runtime.apiKey),
          verified: false,
        }, `${runtime.profile}: configured (${maskKey(runtime.apiKey)}), not verified online`);
      } catch (error) {
        if (!(error instanceof CliError) || error.kind !== 'auth') throw error;
        const definition = PROFILES[profile as Profile];
        emitAuth(command, env, {
          profile,
          ...(definition ? { region: definition.region, channel: definition.channel } : {}),
          authenticated: false,
          verified: false,
        }, `${profile}: not configured`);
      }
    });

  auth.command('logout')
    .description('Remove one stored profile key without affecting the others')
    .option('--profile <profile>', 'profile to remove; defaults to active profile')
    .action(async (options, command: Command) => {
      const config = await loadConfig(env);
      const profile = options.profile || command.optsWithGlobals().profile || env.STEPFUN_PROFILE || config.activeProfile;
      await removeProfile(profile, env);
      emitAuth(command, env, { loggedOut: true, profile }, `Removed local credential for ${profile}`);
    });
}

export function printAuthError(error: unknown): void {
  printError(error, 'json');
}
