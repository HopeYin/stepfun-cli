import type { Command } from 'commander';
import { resolveRuntime } from '../config.js';
import type { Runtime } from '../config.js';
import { CliError, usageError } from '../errors.js';
import { apiJson, isDryRun } from '../http.js';
import { emit, errorData } from '../output.js';
import type { Region } from '../profiles.js';

/** 1 Credit = 1/1,000,000 CNY on the CN Step Plan; the global rate is unknown. */
const CREDITS_PER_CNY = 1_000_000;
const BUCKET_LABELS: Record<string, string> = { subscription: '月池积分', topup: '加油包', top_up: '加油包' };
const SOURCES = ['plan', 'balance'] as const;
type Source = (typeof SOURCES)[number];

export interface CreditBucket {
  type: string;
  label: string;
  total: number;
  remaining: number | null;
  used: number | null;
  usedPercent: number | null;
  resetsAt: string | null;
  expiresAt: string | null;
  cny?: { total: number; remaining: number | null };
}

export interface PlanUsage {
  name: string | null;
  allowed: boolean | null;
  credits: CreditBucket[];
  notes: string[];
}

export interface AccountBalance {
  balance: number;
  currency: 'CNY' | null;
  totalCash: number | null;
  totalVoucher: number | null;
  accountType: string | null;
}

function toNum(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function toISO(ms: unknown): string | null {
  const value = toNum(ms);
  return value === null || value <= 0 ? null : new Date(value).toISOString();
}

function round(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}

function shapeError(message: string): CliError {
  return new CliError('api', `${message}，接口结构可能已变更`, { type: 'unexpected_response' });
}

export function parsePlanUsage(json: any, region: Region): PlanUsage {
  if (!json || typeof json !== 'object') throw shapeError('套餐用量响应不是对象');
  if (json.schema_version !== undefined && toNum(json.schema_version) !== 1) {
    throw shapeError(`schema_version=${json.schema_version} 未适配`);
  }
  const quota = json.quota;
  if (!quota || typeof quota !== 'object') throw shapeError('响应里没有 quota 字段');

  const plan = json.plan && typeof json.plan === 'object' ? json.plan : {};
  const credits: CreditBucket[] = [];
  for (const bucket of Array.isArray(quota.credit_buckets) ? quota.credit_buckets : []) {
    const total = toNum(bucket?.total);
    if (total === null || total <= 0) continue;
    const remaining = toNum(bucket?.remaining);
    const reportedPercent = toNum(bucket?.used_percent);
    let used: number | null = null;
    let usedPercent: number | null = null;
    if (remaining !== null) {
      used = total - remaining;
      usedPercent = round((used / total) * 100);
    } else if (reportedPercent !== null) {
      used = round((total * reportedPercent) / 100);
      usedPercent = reportedPercent;
    }
    const type = typeof bucket?.type === 'string' ? bucket.type : '';
    credits.push({
      type,
      label: BUCKET_LABELS[type] ?? (type ? `积分·${type}` : '积分'),
      total,
      remaining,
      used,
      usedPercent,
      resetsAt: toISO(bucket?.resets_at_ms),
      expiresAt: toISO(bucket?.expires_at_ms),
      ...(region === 'cn'
        ? { cny: { total: total / CREDITS_PER_CNY, remaining: remaining === null ? null : remaining / CREDITS_PER_CNY } }
        : {}),
    });
  }

  const notes: string[] = [];
  if (quota.allowed === false) notes.push(`平台当前不允许调用：${quota.reason ?? '未给出原因'}`);
  if (quota.state && quota.state !== 'known') notes.push(`额度状态：${quota.state}`);
  if (plan.state && plan.state !== 'known') notes.push(`套餐状态：${plan.state}`);
  const windows = Array.isArray(quota.windows) ? quota.windows : [];
  if (windows.length > 0) notes.push(`平台另外返回了 ${windows.length} 个时段窗口，本工具暂未解析`);
  if (credits.length === 0 && windows.length === 0) notes.push('平台没有返回额度明细');

  return {
    name: typeof plan.name === 'string' && plan.name.trim() ? plan.name.trim() : null,
    allowed: typeof quota.allowed === 'boolean' ? quota.allowed : null,
    credits,
    notes,
  };
}

export function parseAccounts(json: any, region: Region): AccountBalance {
  if (!json || typeof json !== 'object' || !('balance' in json)) throw shapeError('响应里没有 balance 字段');
  const balance = toNum(json.balance);
  if (balance === null) throw shapeError('balance 不是有效数字');
  return {
    balance,
    currency: region === 'cn' ? 'CNY' : null,
    // 累计充值/赠送不是当前余额的构成；无效时留空，不补 0。
    totalCash: toNum(json.total_cash_balance),
    totalVoucher: toNum(json.total_voucher_balance),
    accountType: typeof json.type === 'string' ? json.type : null,
  };
}

/** Both endpoints live on the same host; derive it from the profile or a custom API root. */
export function hostRoot(baseUrl: string): string {
  for (const suffix of ['/step_plan/v1', '/v1']) {
    if (baseUrl.endsWith(suffix)) return baseUrl.slice(0, -suffix.length);
  }
  throw usageError('无法从自定义 base URL 推出用量查询地址；请使用以 /v1 或 /step_plan/v1 结尾的 API Root');
}

const ENDPOINTS: Record<Source, { root: string; path: string }> = {
  plan: { root: '/step_plan/v1', path: '/usage' },
  balance: { root: '/v1', path: '/accounts' },
};

function fmt(value: number | null): string {
  return value === null ? '?' : value.toLocaleString('en-US', { maximumFractionDigits: 2 });
}

function usageText(plan: PlanUsage | null | undefined, balance: AccountBalance | null | undefined, errors: Record<string, unknown>): string {
  const lines: string[] = [];
  if (balance) {
    const symbol = balance.currency === 'CNY' ? '¥' : '';
    lines.push(`余额：${symbol}${fmt(balance.balance)}${balance.currency ? '' : '（币种未知）'}`);
    if (balance.totalCash !== null || balance.totalVoucher !== null) {
      lines.push(`  累计充值 ${symbol}${fmt(balance.totalCash)} / 累计赠送 ${symbol}${fmt(balance.totalVoucher)}`);
    }
  }
  if (plan) {
    lines.push(`套餐：${plan.name ?? '未命名'}`);
    for (const credit of plan.credits) {
      const when = credit.resetsAt ? `，${credit.resetsAt.slice(0, 10)} 重置` : credit.expiresAt ? `，${credit.expiresAt.slice(0, 10)} 过期` : '';
      const percent = credit.usedPercent === null ? '' : `，已用 ${fmt(credit.usedPercent)}%`;
      lines.push(`  ${credit.label}：剩余 ${fmt(credit.remaining)} / ${fmt(credit.total)} Credit${percent}${when}`);
    }
    for (const note of plan.notes) lines.push(`  注意：${note}`);
  }
  for (const [source, error] of Object.entries(errors)) {
    lines.push(`${source === 'plan' ? '套餐' : '余额'}查询失败：${(error as { message?: string }).message ?? ''}`);
  }
  return lines.join('\n');
}

export function registerUsageCommands(program: Command, env: NodeJS.ProcessEnv): void {
  program.command('usage')
    .description('Show Step Plan credits and pay-as-you-go balance; makes no billable calls')
    .option('--only <source>', 'plan or balance; default queries both')
    .option('--raw', 'also include the original API responses')
    .action(async (options, command: Command) => {
      const base = await resolveRuntime(command.optsWithGlobals(), env);
      if (options.only !== undefined && !SOURCES.includes(options.only)) throw usageError('--only must be plan or balance');
      const sources: Source[] = options.only ? [options.only] : [...SOURCES];
      const root = hostRoot(base.baseUrl);
      const runtimeFor = (source: Source): Runtime => ({ ...base, baseUrl: `${root}${ENDPOINTS[source].root}` });

      if (base.dryRun) {
        emit(base, {
          dryRun: true,
          requests: sources.map(source => ({ method: 'GET', url: `${root}${ENDPOINTS[source].root}${ENDPOINTS[source].path}` })),
        }, 'Dry run: usage');
        return;
      }

      const settled = await Promise.allSettled(sources.map(async source => {
        const response = await apiJson<unknown>(runtimeFor(source), ENDPOINTS[source].path);
        if (isDryRun(response)) throw new Error('unexpected dry-run response');
        const parsed = source === 'plan' ? parsePlanUsage(response, base.region) : parseAccounts(response, base.region);
        return { parsed, raw: response };
      }));

      const data: Partial<Record<Source, PlanUsage | AccountBalance | null>> = {};
      const raw: Partial<Record<Source, unknown>> = {};
      const errors: Partial<Record<Source, Record<string, unknown>>> = {};
      const failures: unknown[] = [];
      sources.forEach((source, index) => {
        const outcome = settled[index]!;
        if (outcome.status === 'fulfilled') {
          data[source] = outcome.value.parsed;
          raw[source] = outcome.value.raw;
        } else {
          data[source] = null;
          errors[source] = errorData(outcome.reason);
          failures.push(outcome.reason);
        }
      });

      if (failures.length === sources.length) {
        if (sources.length === 1) throw failures[0];
        throw new CliError('api', '套餐用量和账户余额都查询失败', {
          type: 'usage_query_failed',
          ...(errors.plan?.status === errors.balance?.status && typeof errors.plan?.status === 'number' ? { status: errors.plan.status } : {}),
          details: errors,
        });
      }

      const complete = failures.length === 0;
      emit(base, {
        profile: base.profile,
        region: base.region,
        complete,
        ...(sources.includes('plan') ? { plan: data.plan } : {}),
        ...(sources.includes('balance') ? { balance: data.balance } : {}),
        ...(complete ? {} : { errors }),
        ...(options.raw ? { raw } : {}),
      }, usageText(data.plan as PlanUsage | null | undefined, data.balance as AccountBalance | null | undefined, errors));
    });
}
