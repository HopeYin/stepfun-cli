import { Command, CommanderError } from 'commander';
import { CliError, usageError } from './errors.js';
import { exitCodeFor, printError } from './output.js';
import { registerAuthCommands } from './commands/auth.js';
import { registerAudioCommands } from './commands/audio.js';
import { registerSearchCommands } from './commands/search.js';
import { registerUsageCommands } from './commands/usage.js';

export function createProgram(env: NodeJS.ProcessEnv = process.env): Command {
  const program = new Command();
  program
    .name('step')
    .description('Agent-first StepFun CLI for Audio, Search and Usage')
    .version('0.1.0')
    .usage('[global options] <command> [options]')
    .option('--profile <profile>', 'cn-plan, global-plan, cn-paygo, or global-paygo')
    .option('--api-key <key>', 'API key overriding environment and config')
    .option('--base-url <url>', 'override the full API root, including /v1')
    .option('--output <format>', 'json (default) or text')
    .option('--timeout <seconds>', 'request timeout in seconds', Number)
    .option('--dry-run', 'print the request without reading files or contacting StepFun')
    .option('--verbose', 'log HTTP method, URL and status without secrets')
    .option('--quiet', 'suppress non-essential human-readable output')
    .allowExcessArguments(false)
    .showHelpAfterError(false)
    .exitOverride()
    .configureOutput({ outputError: () => {} });
  program.action(() => program.help());
  registerAuthCommands(program, env);
  registerAudioCommands(program, env);
  registerSearchCommands(program, env);
  registerUsageCommands(program, env);
  return program;
}

function requestedOutput(argv: string[]): 'json' | 'text' {
  const index = argv.indexOf('--output');
  return index >= 0 && argv[index + 1] === 'text' ? 'text' : 'json';
}

export async function runCli(argv: string[] = process.argv.slice(2), env: NodeJS.ProcessEnv = process.env): Promise<number> {
  const output = requestedOutput(argv);
  try {
    await createProgram(env).parseAsync(argv, { from: 'user' });
    return 0;
  } catch (error) {
    if (error instanceof CommanderError && error.exitCode === 0) return 0;
    const normalized = error instanceof CommanderError
      ? usageError(error.message)
      : error instanceof CliError ? error : error;
    printError(normalized, output);
    return error instanceof CommanderError ? 2 : exitCodeFor(normalized);
  }
}
