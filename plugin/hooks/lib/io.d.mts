// What the checks reach outside themselves: the module's `$` (../io.ts), or Node for tests.
export type Io = {
  /** The file's text, or undefined when it cannot be read. */
  read(path: string): Promise<string | undefined>
  exists(path: string): Promise<boolean>
  /** What a folder holds, and when each last changed in ms since the epoch; nothing when it cannot be read. */
  list(path: string): Promise<{ name: string; mtime: number }[]>
  /** The text of the file's first `bytes`. */
  head(path: string, bytes: number): Promise<string | undefined>
  /** The whole lines among the file's last `bytes`. */
  tail(path: string, bytes: number): Promise<string | undefined>
  /** The whole lines past byte `from`, from at most the last `maxBytes`, and the byte after them. A `from` past the end (file replaced) reads from the tail. */
  readFrom(path: string, from: number, maxBytes: number): Promise<{ lines: string[]; end: number } | undefined>
  /** Writes the whole file, its folders made as needed. */
  write(path: string, text: string): Promise<void>
  /** `write` for a file another process reads: it sees the old text or the new, never a part. */
  replace(path: string, text: string): Promise<void>
  /** Runs work that the answer does not wait for, each after the one before. */
  later(save: () => Promise<unknown>): Promise<void>
  /** Starts work of any length that neither the answer nor `later` waits for. */
  apart(work: () => Promise<unknown>): Promise<void>
  /** One completion through the session's own client and sign-in; rejects without a reply. */
  complete(request: { prompt: string; model: string; effort?: "low" | "medium" | "high" | "xhigh" | "max" }): Promise<{ text: string; usage: Record<string, number> }>
  /** A file or an empty folder; anything else stays. */
  remove(path: string): Promise<void>
  realPath(path: string): Promise<string | undefined>
  /** True for the first caller with this path only. */
  claim(path: string): Promise<boolean>
  /** Makes an empty file, or answers false when there is one. One caller alone makes it, whatever process it is in. */
  create(path: string): Promise<boolean>
  /** When the file last changed, in ms since the epoch. */
  mtime(path: string): Promise<number | undefined>
  /** Runs git, for `ms` at most; undefined when it cannot run or takes longer. */
  git(args: string[], ms: number): Promise<{ status: number; stdout: string } | undefined>
  wait(ms: number): Promise<void>
  /** Logs a swallowed failure to hook-errors.log; `isCheck` marks one that turned a check off, told to the person once a session. */
  report(where: string, error: unknown, isCheck?: boolean): void
  isWindows(): Promise<boolean>
  isMac(): Promise<boolean>
  /** The days Claude Code keeps transcripts (cleanupPeriodDays) when the settings name them; only the module has it. */
  keptDays?(): Promise<number | undefined>
  /** Whether the session owes the memory note (slimMemory over the agent setting and auto memory); only the module has it. */
  memoryOn?(): Promise<boolean>
  /** What the session is told of empstack's own memory, undefined with `memory: off`; only the module has it. `builtin` resolves the folder of Claude Code's own. */
  memory?(builtin: () => Promise<string | undefined>): Promise<string | undefined>
  /** The autoMemoryDirectory setting, with a leading ~ made the home folder; only the module has it. */
  memoryDirectory?(): Promise<string | undefined>
  /** Whether this turn ends in a compaction the Lead asked for. */
  isCompacting(): boolean
  stateRoot(): Promise<string>
  claudeDir(): Promise<string | undefined>
  switchesFile(): Promise<string | undefined>
  languageFile(): Promise<string | undefined>
  /** What the engine's merged settings deny, by rule, and what tool pruning hides; undefined where neither says. Only the module has it. */
  deniedTools?(): Promise<string[] | undefined>
  /** The tools the model can call now, deferred ones included and denied or hidden ones not; only the module has it. */
  toolNames?(): Promise<string[]>
  /** Whether ToolSearch, the one way back for a pruned tool, is in this session: not under `ENABLE_TOOL_SEARCH=false`. Only the module has it. */
  hasToolSearch?(): Promise<boolean>
  /** The option the person picked, or their own words; rejects with no answer. Only the module has it. */
  ask?(question: string, header: string, options: string[]): Promise<string>
  /** The session's subagents, none where the engine lists none. */
  agents(): Promise<readonly { id: string; status: string; type?: string; description?: string }[]>
  pluginRoot: string
  te: {
    /** TokenEconomizer's state folder, undefined while it is off. */
    home(): Promise<string | undefined>
    /** Its settings among the environment variables. */
    env(): Promise<Record<string, string | undefined>>
    /** The stdout of its command line for the checkout at `cwd`; rejects when it cannot run, fails or takes over 20 s. */
    run(args: string[], cwd: string, stdin?: string): Promise<string>
    /** Starts its command line in the background, and adds what it prints to the file `log`. */
    start(args: string[], cwd: string, log: string): Promise<void>
  }
}
