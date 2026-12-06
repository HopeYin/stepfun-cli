import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';
import { runCli } from '../src/cli.js';
import { parseAccounts, parsePlanUsage } from '../src/commands/usage.js';

let env: NodeJS.ProcessEnv;
let stdout: MockInstance<typeof process.stdout.write>;
let stderr: MockInstance<typeof process.stderr.write>;
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(async () => {
  env = {
    STEPFUN_CONFIG_DIR: await mkdtemp(join(tmpdir(), 'stepfun-usage-')),
    STEPFUN_API_KEY: 'test-secret-123456',
  };
  stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
  stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function json(value: unknown, status = 200): Response { return new Response(JSON.stringify(value), { status }); }
function result(): any { return JSON.parse(stdout.mock.calls.map(call => String(call[0])).join('')); }
function errorOut(): any { return JSON.parse(stderr.mock.calls.map(call => String(call[0])).join('')); }

const planPayload = {
  schema_version: 1,
  plan: { name: 'Step Plan Pro', state: 'known' },
  quota: {
    allowed: true,
    state: 'known',
    credit_buckets: [
      { type: 'subscription', total: 10_000_000, remaining: 7_500_000, resets_at_ms: 1_767_225_600_000 },
      { type: 'topup', total: 2_000_000, used_percent: 25, expires_at_ms: 1_769_904_000_000 },
      { type: 'empty', total: 0, remaining: 0 },
    ],
    windows: [],
  },
};
const accountsPayload = { balance: '12.5', total_cash_balance: '100', total_voucher_balance: '20', type: 'personal' };

function routeFetch(plan: Response | Error, accounts: Response | Error): void {
  fetchMock.mockImplementation(async (url: string) => {
    const value = url.endsWith('/step_plan/v1/usage') ? plan : accounts;
    if (value instanceof Error) throw value;
    return value;
  });
}

describe('parsers', () => {
  it('normalizes Step Plan credit buckets and skips empty ones', () => {
    const parsed = parsePlanUsage(planPayload, 'cn');
    expect(parsed.name).toBe('Step Plan Pro');
    expect(parsed.allowed).toBe(true);
    expect(parsed.credits).toEqual([
      {
        type: 'subscription', label: '月池积分', total: 10_000_000, remaining: 7_500_000, used: 2_500_000,
        usedPercent: 25, resetsAt: '2026-01-01T00:00:00.000Z', expiresAt: null,
        cny: { total: 10, remaining: 7.5 },
      },
      {
        type: 'topup', label: '加油包', total: 2_000_000, remaining: null, used: 500_000,
        usedPercent: 25, resetsAt: null, expiresAt: '2026-02-01T00:00:00.000Z',
        cny: { total: 2, remaining: null },
      },
    ]);
    expect(parsed.notes).toEqual([]);
  });

  it('does not convert credits to CNY for the global region', () => {
    expect(parsePlanUsage(planPayload, 'global').credits[0]).not.toHaveProperty('cny');
  });

  it('reports disallowed quota, unknown states and unparsed windows as notes', () => {
    const parsed = parsePlanUsage({
      plan: { state: 'expired' },
      quota: { allowed: false, reason: 'plan expired', state: 'unknown', credit_buckets: [], windows: [{}, {}] },
    }, 'cn');
    expect(parsed.allowed).toBe(false);
    expect(parsed.notes).toEqual([
      '平台当前不允许调用：plan expired',
      '额度状态：unknown',
      '套餐状态：expired',
      '平台另外返回了 2 个时段窗口，本工具暂未解析',
    ]);
  });

  it('rejects unexpected plan usage shapes', () => {
    expect(() => parsePlanUsage({}, 'cn')).toThrow(/quota/);
    expect(() => parsePlanUsage({ schema_version: 2, quota: {} }, 'cn')).toThrow(/schema_version/);
  });

  it('normalizes the account balance and keeps invalid optional totals null', () => {
    expect(parseAccounts(accountsPayload, 'cn')).toEqual({
      balance: 12.5, currency: 'CNY', totalCash: 100, totalVoucher: 20, accountType: 'personal',
    });
    expect(parseAccounts({ balance: 3, total_cash_balance: 'n/a' }, 'global')).toEqual({
      balance: 3, currency: null, totalCash: null, totalVoucher: null, accountType: null,
    });
    expect(() => parseAccounts({}, 'cn')).toThrow(/balance/);
  });
});

describe('step usage', () => {
  it('queries plan usage and account balance on the profile host', async () => {
    routeFetch(json(planPayload), json(accountsPayload));
    expect(await runCli(['usage'], env)).toBe(0);
    const urls = fetchMock.mock.calls.map(call => call[0]).sort();
    expect(urls).toEqual(['https://api.stepfun.com/step_plan/v1/usage', 'https://api.stepfun.com/v1/accounts']);
    expect(fetchMock.mock.calls[0]![1].headers.Authorization).toBe('Bearer test-secret-123456');
    const out = result();
    expect(out).toMatchObject({ profile: 'cn-paygo', region: 'cn', complete: true });
    expect(out.plan.credits).toHaveLength(2);
    expect(out.balance.balance).toBe(12.5);
    expect(out).not.toHaveProperty('errors');
  });

  it('uses api.stepfun.ai for global profiles', async () => {
    env.STEPFUN_PROFILE = 'global-plan';
    routeFetch(json(planPayload), json(accountsPayload));
    expect(await runCli(['usage'], env)).toBe(0);
    expect(fetchMock.mock.calls.map(call => call[0]).sort()).toEqual([
      'https://api.stepfun.ai/step_plan/v1/usage', 'https://api.stepfun.ai/v1/accounts',
    ]);
    expect(result().balance.currency).toBeNull();
  });

  it('keeps the successful half and marks the result incomplete when one endpoint fails', async () => {
    routeFetch(json({ error: { message: 'no plan', type: 'not_found' } }, 404), json(accountsPayload));
    expect(await runCli(['usage'], env)).toBe(0);
    const out = result();
    expect(out.complete).toBe(false);
    expect(out.plan).toBeNull();
    expect(out.balance.balance).toBe(12.5);
    expect(out.errors.plan).toMatchObject({ kind: 'api', status: 404, message: 'no plan' });
  });

  it('fails with exit code 4 when both endpoints fail', async () => {
    routeFetch(json({ error: { message: 'bad key' } }, 401), json({ error: { message: 'bad key' } }, 401));
    expect(await runCli(['usage'], env)).toBe(4);
    expect(stdout).not.toHaveBeenCalled();
    expect(errorOut().error).toMatchObject({ kind: 'api', type: 'usage_query_failed' });
    expect(errorOut().error.details.plan.status).toBe(401);
  });

  it('can query only one source', async () => {
    routeFetch(json(planPayload), json(accountsPayload));
    expect(await runCli(['usage', '--only', 'balance'], env)).toBe(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]![0]).toBe('https://api.stepfun.com/v1/accounts');
    expect(result()).not.toHaveProperty('plan');
  });

  it('throws the original error when the only requested source fails', async () => {
    routeFetch(json({ error: { message: 'no plan' } }, 404), json(accountsPayload));
    expect(await runCli(['usage', '--only', 'plan'], env)).toBe(4);
    expect(errorOut().error).toMatchObject({ status: 404, message: 'no plan' });
  });

  it('rejects an unknown --only value locally', async () => {
    expect(await runCli(['usage', '--only', 'wallet'], env)).toBe(2);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('includes original responses with --raw', async () => {
    routeFetch(json(planPayload), json(accountsPayload));
    await runCli(['usage', '--raw'], env);
    expect(result().raw).toEqual({ plan: planPayload, balance: accountsPayload });
  });

  it('derives the host from a custom base URL and rejects one it cannot map', async () => {
    routeFetch(json(planPayload), json(accountsPayload));
    expect(await runCli(['--base-url', 'https://proxy.example.com/step_plan/v1', 'usage', '--only', 'balance'], env)).toBe(0);
    expect(fetchMock.mock.calls[0]![0]).toBe('https://proxy.example.com/v1/accounts');
    expect(await runCli(['--base-url', 'https://proxy.example.com/api', 'usage'], env)).toBe(2);
  });

  it('prints both requests in dry-run without network access', async () => {
    expect(await runCli(['--dry-run', 'usage'], env)).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result()).toEqual({
      dryRun: true,
      requests: [
        { method: 'GET', url: 'https://api.stepfun.com/step_plan/v1/usage' },
        { method: 'GET', url: 'https://api.stepfun.com/v1/accounts' },
      ],
    });
  });

  it('renders a readable text summary', async () => {
    routeFetch(json(planPayload), json(accountsPayload));
    await runCli(['--output', 'text', 'usage'], env);
    const text = stdout.mock.calls.map(call => String(call[0])).join('');
    expect(text).toContain('Step Plan Pro');
    expect(text).toContain('月池积分');
    expect(text).toContain('7,500,000 / 10,000,000');
    expect(text).toContain('¥12.5');
  });
});
