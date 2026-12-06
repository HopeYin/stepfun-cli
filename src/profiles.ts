export const PROFILES = {
  'cn-plan': {
    region: 'cn',
    channel: 'plan',
    host: 'https://api.stepfun.com',
    envKey: 'STEPFUN_CN_PLAN_API_KEY',
  },
  'global-plan': {
    region: 'global',
    channel: 'plan',
    host: 'https://api.stepfun.ai',
    envKey: 'STEPFUN_GLOBAL_PLAN_API_KEY',
  },
  'cn-paygo': {
    region: 'cn',
    channel: 'paygo',
    host: 'https://api.stepfun.com',
    envKey: 'STEPFUN_CN_PAYGO_API_KEY',
  },
  'global-paygo': {
    region: 'global',
    channel: 'paygo',
    host: 'https://api.stepfun.ai',
    envKey: 'STEPFUN_GLOBAL_PAYGO_API_KEY',
  },
} as const;

export type Profile = keyof typeof PROFILES;
export type Region = (typeof PROFILES)[Profile]['region'];
export type Channel = (typeof PROFILES)[Profile]['channel'];
export const PROFILE_NAMES = Object.keys(PROFILES) as Profile[];

export function isProfile(value: string): value is Profile {
  return value in PROFILES;
}
