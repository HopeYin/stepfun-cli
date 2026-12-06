import type { Command } from 'commander';
import { resolveRuntime } from '../config.js';
import { CliError, usageError } from '../errors.js';
import { apiJson, assertChannel, isDryRun, routeForApi } from '../http.js';
import { emit } from '../output.js';

interface WebResult {
  position?: number;
  title?: string;
  url?: string;
  time?: string;
  snippet?: string;
  content?: string;
}
interface WebResponse {
  query?: string;
  category?: string;
  results?: WebResult[];
}

function webText(results: WebResult[]): string {
  if (!results.length) return 'No results found.';
  return results.map(item => [item.title, item.url, item.snippet, item.time].filter(Boolean).join('\n')).join('\n\n');
}

export function registerSearchCommands(program: Command, env: NodeJS.ProcessEnv): void {
  const search = program.command('search').description('StepFun web and Step Plan image search');
  search.command('web')
    .description('Search the web; full page content is omitted by default')
    .argument('<query>', 'search query')
    .option('--n <count>', 'number of results, 1–20', Number, 10)
    .option('--category <category>', 'programming, research, gov, or business')
    .option('--include-content', 'include full page content in normalized results')
    .option('--raw', 'return the original API response without normalization')
    .action(async (query: string, options, command: Command) => {
      const runtime = routeForApi(await resolveRuntime(command.optsWithGlobals(), env), 'paygo');
      
      if (!Number.isInteger(options.n) || options.n < 1 || options.n > 20) throw usageError('--n must be an integer from 1 to 20');
      if (options.category && !['programming', 'research', 'gov', 'business'].includes(options.category)) {
        throw usageError('--category must be programming, research, gov, or business');
      }
      const result = await apiJson<WebResponse>(runtime, '/search', {
        method: 'POST',
        body: { query, n: options.n, category: options.category || '' },
      });
      if (isDryRun(result)) { emit(runtime, result, 'Dry run: web search'); return; }
      if (options.raw) { emit(runtime, result, webText(result.results || [])); return; }
      const results = (result.results || []).map(item => ({
        ...(item.position === undefined ? {} : { position: item.position }),
        ...(item.title === undefined ? {} : { title: item.title }),
        ...(item.url === undefined ? {} : { url: item.url }),
        ...(item.time === undefined ? {} : { time: item.time }),
        ...(item.snippet === undefined ? {} : { snippet: item.snippet }),
        ...(options.includeContent && item.content !== undefined ? { content: item.content } : {}),
      }));
      emit(runtime, {
        query: result.query || query,
        category: result.category || options.category || '',
        count: results.length,
        ...(runtime.channelFallback ? { channel: 'paygo', fallbackFrom: 'plan' } : {}),
        results,
      }, webText(results));
    });

  search.command('image')
    .description('Search images by text; Step Plan only')
    .argument('<query>', 'image search query; Chinese recommended')
    .option('--topk <count>', 'maximum number of images', Number)
    .option('--raw', 'return the original API response without normalization')
    .action(async (query: string, options, command: Command) => {
      const runtime = await resolveRuntime(command.optsWithGlobals(), env);
      assertChannel(runtime, 'plan');
      if (options.topk !== undefined && (!Number.isInteger(options.topk) || options.topk < 1)) {
        throw usageError('--topk must be a positive integer');
      }
      const result = await apiJson<any>(runtime, '/search-image', {
        method: 'POST',
        body: { query, ...(options.topk === undefined ? {} : { topk: options.topk }) },
      });
      if (isDryRun(result)) { emit(runtime, result, 'Dry run: image search'); return; }
      if (result.code !== 0) {
        throw new CliError('api', result.msg || 'StepFun image search failed', {
          status: 200,
          type: 'image_search_failed',
          retryable: false,
          details: { code: result.code, msg: result.msg || '' },
        });
      }
      if (options.raw) {
        const rawResults = result.data?.result?.search_results || [];
        emit(runtime, result, rawResults.map((item: any) => `${item.snippet || ''}\n${item.contentUrl || ''}`).join('\n\n'));
        return;
      }
      const block = result.data?.result?.block === true;
      const results = Array.isArray(result.data?.result?.search_results) ? result.data.result.search_results : [];
      emit(runtime, {
        code: result.code,
        msg: result.msg || '',
        block,
        count: results.length,
        ...(runtime.channelFallback ? { channel: 'paygo', fallbackFrom: 'plan' } : {}),
        results,
      }, block ? 'Search blocked by moderation.' : results.map((item: any) => `${item.snippet || ''}\n${item.contentUrl || ''}`).join('\n\n'));
    });
}
