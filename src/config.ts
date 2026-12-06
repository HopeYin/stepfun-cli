import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { CliError, usageError } from './errors.js';
import { isProfile, PROFILES, PROFILE_NAMES } from './profiles.js';
import type { Channel, Profile, Region } from './profiles.js';

export interface StoredProfile {
  apiKey: string;
}

export interface ConfigFile {
  version: 1;
  activeProfile: Profile;
  profiles: Partial<Record<Profile, StoredProfile>>;
}

export interface GlobalOptions {
  profile?: string;
  apiKey?: string;
  baseUrl?: string;
  output?: string;
  timeout?: number;
  dryRun?: boolean;
  verbose?: boolean;
  quiet?: boolean;
}

export interface Runtime {
  profile: Profile;
  region: Region;
  channel: Channel;
  channelFallback?: boolean;
  baseUrl: string;
  apiKey: string;
  keySource: 'flag' | 'profile-env' | 'generic-env' | 'config';
  output: 'json' | 'text';
  timeout: number;
  dryRun: boolean;
  verbose: boolean;
  quiet: boolean;
  configPath: string;
}

const DEFAULT_CONFIG: ConfigFile = { version: 1, activeProfile: 'cn-paygo', profiles: {} };

export function parseProfile(value: string): Profile {
  if (!isProfile(value)) {
    throw usageError(`Unknown profile "${value}". Choose: ${PROFILE_NAMES.join(', ')}`);
  }
  return value;
}

export function profileBaseUrl(profile: Profile): string {
  const item = PROFILES[profile];
  return `${item.host}${item.channel === 'plan' ? '/step_plan/v1' : '/v1'}`;
}

export function getConfigPath(env: NodeJS.ProcessEnv = process.env): string {
  return join(env.STEPFUN_CONFIG_DIR || join(homedir(), '.stepfun'), 'config.json');
}

function defaultConfig(): ConfigFile {
  return { ...DEFAULT_CONFIG, profiles: {} };
}

export async function loadConfig(env: NodeJS.ProcessEnv = process.env): Promise<ConfigFile> {
  const path = getConfigPath(env);
  let raw: string;
  try {
    raw = await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return defaultConfig();
    throw new CliError('config', `Cannot read config at ${path}`, { cause: error });
  }

  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch (error) {
    throw new CliError('config', `Invalid config JSON at ${path}; repair it before logging in again`, { cause: error });
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new CliError('config', `Invalid config object at ${path}`);
  }
  const candidate = value as { activeProfile?: unknown; profiles?: unknown };
  const activeProfile = candidate.activeProfile === undefined
    ? 'cn-paygo'
    : parseProfile(String(candidate.activeProfile));
  const profiles: ConfigFile['profiles'] = {};
  if (candidate.profiles && typeof candidate.profiles === 'object' && !Array.isArray(candidate.profiles)) {
    for (const [name, stored] of Object.entries(candidate.profiles)) {
      if (!isProfile(name) || !stored || typeof stored !== 'object') continue;
      const apiKey = (stored as { apiKey?: unknown }).apiKey;
      if (typeof apiKey === 'string' && apiKey) profiles[name] = { apiKey };
    }
  }
  return { version: 1, activeProfile, profiles };
}

async function saveConfig(config: ConfigFile, env: NodeJS.ProcessEnv): Promise<void> {
  const path = getConfigPath(env);
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const temporary = `${path}.${process.pid}.tmp`;
  await writeFile(temporary, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
  await rename(temporary, path);
}

export async function saveProfileKey(profileValue: string, apiKey: string, env: NodeJS.ProcessEnv = process.env): Promise<ConfigFile> {
  const profile = parseProfile(profileValue);
  if (!apiKey.trim()) throw usageError('API key cannot be empty');
  const config = await loadConfig(env);
  config.profiles[profile] = { apiKey: apiKey.trim() };
  await saveConfig(config, env);
  return config;
}

export async function setActiveProfile(profileValue: string, env: NodeJS.ProcessEnv = process.env): Promise<ConfigFile> {
  const profile = parseProfile(profileValue);
  const config = await loadConfig(env);
  config.activeProfile = profile;
  await saveConfig(config, env);
  return config;
}

export async function removeProfile(profileValue: string, env: NodeJS.ProcessEnv = process.env): Promise<ConfigFile> {
  const profile = parseProfile(profileValue);
  const config = await loadConfig(env);
  delete config.profiles[profile];
  await saveConfig(config, env);
  return config;
}

function normalizeBaseUrl(value: string): string {
  const normalized = value.replace(/\/+$/, '');
  let url: URL;
  try { url = new URL(normalized); } catch { throw usageError(`Invalid base URL: ${value}`); }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw usageError('Base URL must use HTTP or HTTPS');
  return normalized;
}

export async function resolveRuntime(options: GlobalOptions = {}, env: NodeJS.ProcessEnv = process.env): Promise<Runtime> {
  const config = await loadConfig(env);
  const profile = parseProfile(options.profile || env.STEPFUN_PROFILE || config.activeProfile);
  const definition = PROFILES[profile];
  const stored = config.profiles[profile]?.apiKey;
  let apiKey = options.apiKey;
  let keySource: Runtime['keySource'] = 'flag';
  if (!apiKey && env[definition.envKey]) {
    apiKey = env[definition.envKey];
    keySource = 'profile-env';
  }
  if (!apiKey && env.STEPFUN_API_KEY) {
    apiKey = env.STEPFUN_API_KEY;
    keySource = 'generic-env';
  }
  if (!apiKey && stored) {
    apiKey = stored;
    keySource = 'config';
  }
  if (!apiKey) {
    throw new CliError('auth', `No API key for ${profile}. Run step auth login --profile ${profile} --api-key <key> or set ${definition.envKey}`, { type: 'missing_credentials' });
  }

  const output = options.output || env.STEPFUN_OUTPUT || 'json';
  if (output !== 'json' && output !== 'text') throw usageError('--output must be json or text');
  const rawTimeout = options.timeout ?? (env.STEPFUN_TIMEOUT ? Number(env.STEPFUN_TIMEOUT) : 300);
  if (!Number.isFinite(rawTimeout) || rawTimeout <= 0) throw usageError('--timeout must be a positive number');

  return {
    profile,
    region: definition.region,
    channel: definition.channel,
    baseUrl: normalizeBaseUrl(options.baseUrl || env.STEPFUN_BASE_URL || profileBaseUrl(profile)),
    apiKey,
    keySource,
    output,
    timeout: rawTimeout,
    dryRun: options.dryRun === true,
    verbose: options.verbose === true || env.STEPFUN_VERBOSE === '1',
    quiet: options.quiet === true,
    configPath: getConfigPath(env),
  };
}

export function maskKey(key: string): string {
  return key.length >= 12 ? `${key.slice(0, 4)}…${key.slice(-4)}` : '***';
}
