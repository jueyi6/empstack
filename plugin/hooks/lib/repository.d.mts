import type { Io } from './io.mjs'

export declare const REPOSITORY_TOOL: 'mcp__empstack__repository'
export declare const REPOSITORY_TOOL_DESCRIPTION: string
export declare const REPOSITORY_INPUT: Record<string, unknown>
/** For git commands that show a commit: nothing that starts a program. */
export declare const PLAIN: string[]
export declare function readGit(dir: string, args: string[], io: Io, ms: number): ReturnType<Io['git']>
/** `input.lookups` as REPOSITORY_INPUT has it. `tip` is the commit HEAD stands for. */
export declare function lookUp(input: unknown, where: { root: string; tip: string }, io: Io): Promise<string>
