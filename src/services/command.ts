/**
 * A small, shell-free command runner for the Bun runtime.
 *
 * Command arguments always go to Bun.spawn as an argv array. This keeps
 * repository names, refs, review text, and paths out of a shell parser.
 */
export interface CommandResult {
  stdout: string;
  stderr: string;
  code: number;
}

export interface CommandOptions {
  cwd?: string;
  env?: Record<string, string | undefined>;
  stdin?: string;
}

export interface CommandRunner {
  run(
    command: string,
    args: readonly string[],
    options?: CommandOptions,
  ): Promise<CommandResult>;
}

export function makeCommandRunner(): CommandRunner {
  return { run: runCommand };
}

export async function runCommand(
  command: string,
  args: readonly string[],
  options: CommandOptions = {},
): Promise<CommandResult> {
  const commandLine = [command, ...args];
  const spawnOptions = {
    cwd: options.cwd,
    env: { ...process.env, ...options.env },
    stdout: "pipe" as const,
    stderr: "pipe" as const,
  };

  const child = options.stdin === undefined
    ? Bun.spawn(commandLine, { ...spawnOptions, stdin: "ignore" as const })
    : Bun.spawn(commandLine, {
      ...spawnOptions,
      stdin: new TextEncoder().encode(options.stdin),
    });

  const [stdout, stderr, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { stdout, stderr, code };
}
