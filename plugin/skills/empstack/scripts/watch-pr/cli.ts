import { setTimeout as delay } from "node:timers/promises";
import {
  GhGitHubReader,
  discoverStack,
  resolveContext,
  stopRunningCommands,
} from "./github.ts";
import {
  readRetrying,
  runQueued,
  runSimple,
  type WatchClock,
} from "./policy.ts";
import { renderJson, renderPretty } from "./render.ts";
import type * as T from "./types.ts";
import { nonEmpty, parsePrNumber } from "./types.ts";
export interface CliOptions {
  readonly owner: string | null;
  readonly repo: string | null;
  readonly pr: T.PrNumber | null;
  readonly mode: T.WatchMode;
  readonly stackPrs: readonly T.PrNumber[];
  readonly statusOnly: boolean;
  readonly pretty: boolean;
  readonly polling: T.PollingOptions;
}
class InvalidValue extends Error {}
class CliExit extends Error {
  readonly code: 0 | 64;
  constructor(code: 0 | 64) {
    super(`watch-pr exits ${code}`);
    this.code = code;
  }
}
// A timer longer than 2^31-1 ms fires after 1 ms, which would poll GitHub in a
// tight loop (--interval) or end the run at once (--timeout).
const MAX_SECONDS = 2_147_483;
function positiveNumber(value: string): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0 || parsed > MAX_SECONDS)
    throw new InvalidValue(`must be greater than zero and at most ${MAX_SECONDS}`);
  return parsed;
}
function nonNegativeNumber(value: string): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > MAX_SECONDS)
    throw new InvalidValue(`must be zero or greater and at most ${MAX_SECONDS}`);
  return parsed;
}
function positiveInteger(value: string): number {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0)
    throw new InvalidValue("must be a positive integer");
  return parsed;
}
function prNumber(value: string): T.PrNumber {
  try {
    return parsePrNumber(Number(value.replace(/^#/, "")));
  } catch {
    throw new InvalidValue("must be a positive integer");
  }
}
function stackPrList(value: string): T.NonEmpty<T.PrNumber> {
  const numbers = value.split(",").map((part) => prNumber(part.trim()));
  if (new Set(numbers).size !== numbers.length)
    throw new InvalidValue("contains a duplicate PR");
  const parsed = nonEmpty(numbers);
  if (parsed === null) throw new InvalidValue("cannot be empty");
  return parsed;
}
interface RawOptions {
  readonly owner?: string;
  readonly repo?: string;
  readonly pr?: T.PrNumber;
  readonly stack: boolean;
  readonly "queued-stack": boolean;
  readonly "stack-prs"?: T.NonEmpty<T.PrNumber>;
  readonly interval: number;
  readonly "sweep-interval": number;
  readonly timeout: number;
  readonly "max-query-errors": number;
  readonly "status-only": boolean;
  readonly "allow-draft": boolean;
  readonly pretty: boolean;
}
interface OptionSpec<V> {
  readonly arg?: string;
  readonly parse?: (value: string) => V;
  readonly default?: V;
}
const OPTIONS: {
  readonly [K in keyof RawOptions]-?: OptionSpec<NonNullable<RawOptions[K]>>;
} = {
  owner: { arg: "<owner>", parse: String },
  repo: { arg: "<repo>", parse: String },
  pr: { arg: "<number>", parse: prNumber },
  stack: { default: false },
  "queued-stack": { default: false },
  "stack-prs": { arg: "<n,...>", parse: stackPrList },
  interval: { arg: "<seconds>", parse: positiveNumber, default: 60 },
  "sweep-interval": { arg: "<seconds>", parse: positiveNumber, default: 300 },
  timeout: { arg: "<seconds>", parse: nonNegativeNumber, default: 3600 },
  "max-query-errors": { arg: "<count>", parse: positiveInteger, default: 5 },
  "status-only": { default: false },
  "allow-draft": { default: false },
  pretty: { default: false },
};
const SPECS = new Map<string, OptionSpec<unknown>>(Object.entries(OPTIONS));
const HELP = `Usage: watch-pr [options]

Watch one pull request, a connected stack, or an immutable queued stack.
JSON (NDJSON while polling) is the default; --pretty renders human text.

Options:
  --owner <owner>             GitHub repository owner (with --repo and --pr)
  --repo <repo>               GitHub repository name (with --owner)
  --pr <number>               pull request number
  --stack                     watch the connected open stack (default: false)
  --queued-stack              watch the captured stack until all PRs merge
                              (default: false)
  --stack-prs <n,...>         frozen bottom-to-top queue (queued mode only);
                              PowerShell needs quotes: '10,11,12'
  --interval <seconds>        poll interval (default: 60)
  --sweep-interval <seconds>  whole-stack sweep interval (default: 300)
  --timeout <seconds>         deadline, 0 for none (default: 3600); READY needs
                              60 from the last change of the checks, and 300
                              without any where the PR had some before
  --max-query-errors <count>  consecutive query-error budget (default: 5)
  --status-only               print one status table and exit 0 (default: false)
  --allow-draft               do not treat a draft as a merge gate (default:
                              false)
  --pretty                    render human text instead of JSON (default: false)
  -h, --help                  display help for command
`;
export function parseArgs(
  argv: readonly string[],
  io: Pick<CliRuntime, "stdout" | "stderr">
): CliOptions {
  function usage(message: string): never {
    io.stderr(`error: ${message}\n`);
    throw new CliExit(64);
  }
  const values: Record<string, unknown> = Object.fromEntries(
    [...SPECS].map(([name, spec]) => [name, spec.default])
  );
  let unknown: string | undefined;
  let extra = 0;
  let help = false;
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (arg === "--") {
      extra += argv.length - index - 1;
      break;
    }
    if (arg === "-h" || arg === "--help") {
      help = true;
      continue;
    }
    if (arg === "-" || !arg.startsWith("-")) {
      extra++;
      continue;
    }
    const equals = arg.indexOf("=");
    const name = arg.slice(2, equals < 0 ? undefined : equals);
    const spec = arg.startsWith("--") ? SPECS.get(name) : undefined;
    if (spec === undefined || (spec.parse === undefined && equals >= 0)) {
      unknown ??= arg;
      continue;
    }
    if (spec.parse === undefined) {
      values[name] = true;
      continue;
    }
    const flag = `--${name} ${spec.arg}`;
    const value = equals < 0 ? argv[++index] : arg.slice(equals + 1);
    if (value === undefined) usage(`option '${flag}' argument missing`);
    try {
      values[name] = spec.parse(value);
    } catch (error) {
      if (!(error instanceof InvalidValue)) throw error;
      usage(`option '${flag}' argument '${value}' is invalid. ${error.message}`);
    }
  }
  if (help) {
    io.stdout(HELP);
    throw new CliExit(0);
  }
  const raw = values as unknown as RawOptions;
  if (raw.stack && raw["queued-stack"])
    usage("option '--stack' cannot be used with option '--queued-stack'");
  if (unknown !== undefined) usage(`unknown option '${unknown}'`);
  if (extra > 0)
    usage(`too many arguments. Expected 0 arguments but got ${extra}.`);
  if (raw["stack-prs"] !== undefined && !raw["queued-stack"])
    usage("--stack-prs requires --queued-stack");
  if ((raw.owner === undefined) !== (raw.repo === undefined))
    usage("--owner and --repo go together");
  // Without a number, gh would take it from this folder's branch, a PR of
  // some other repository.
  if (raw.owner !== undefined && raw.pr === undefined && raw["stack-prs"] === undefined)
    usage("--owner and --repo need --pr or --stack-prs");
  return {
    owner: raw.owner ?? null,
    repo: raw.repo ?? null,
    pr: raw.pr ?? null,
    mode: raw["queued-stack"]
      ? "queued-stack"
      : raw.stack
        ? "stack"
        : "single",
    stackPrs: raw["stack-prs"] ?? [],
    statusOnly: raw["status-only"],
    pretty: raw.pretty,
    polling: {
      interval: raw.interval,
      sweepInterval: raw["sweep-interval"],
      timeout: raw.timeout,
      maxQueryErrors: raw["max-query-errors"],
      allowDraft: raw["allow-draft"],
    },
  };
}
export interface CliRuntime {
  readonly reader: T.GitHubReader;
  readonly clock: WatchClock;
  readonly stdout: (value: string) => void;
  readonly stderr: (value: string) => void;
}
function realRuntime(): CliRuntime {
  return {
    reader: new GhGitHubReader(),
    clock: {
      now: () => performance.now() / 1_000,
      observedAt: () => new Date().toISOString(),
      sleep: async (seconds) => {
        await delay(seconds * 1_000);
      },
    },
    stdout: (value) => process.stdout.write(value),
    stderr: (value) => process.stderr.write(value),
  };
}
export async function main(
  argv: readonly string[],
  runtime: CliRuntime = realRuntime()
): Promise<number> {
  let options: CliOptions;
  try {
    options = parseArgs(argv, runtime);
  } catch (error) {
    if (!(error instanceof CliExit)) throw error;
    return error.code;
  }
  const render = options.pretty ? renderPretty : renderJson;
  const emit = (verdict: T.ProgressVerdict): void =>
    runtime.stdout(render(verdict));
  const dependencies = { reader: runtime.reader, clock: runtime.clock, emit };
  // Finding the PR and watching it share one --timeout.
  const started = runtime.clock.now();
  const found = await readRetrying({
    dependencies,
    options: options.polling,
    mode: options.mode,
    statusOnly: options.statusOnly,
    started,
    read: async (): Promise<T.NonEmpty<T.PrContext>> => {
      const seed = await resolveContext({
        reader: runtime.reader,
        owner: options.owner,
        repo: options.repo,
        pr: options.pr ?? options.stackPrs[0] ?? null,
      });
      return (
        nonEmpty(options.stackPrs.map((number) => ({ ...seed, number }))) ??
        (options.mode === "single"
          ? [seed]
          : await discoverStack(runtime.reader, seed))
      );
    },
  });
  if (found.kind !== "READ") {
    stopRunningCommands();
    runtime.stdout(render(found));
    return found.exitCode;
  }
  const contexts = found.value;
  const verdict = await (
    options.mode === "queued-stack" && !options.statusOnly
      ? runQueued({ dependencies, contexts, options: options.polling, started })
      : runSimple({
          dependencies,
          contexts,
          mode: options.mode,
          statusOnly: options.statusOnly,
          options: options.polling,
          started,
        })
  ).finally(stopRunningCommands);
  runtime.stdout(render(verdict));
  return verdict.exitCode;
}
