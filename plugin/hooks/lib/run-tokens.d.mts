import type { Io } from './io.mjs'

export declare function lastRequestTokens(text: string, isSubagent?: boolean): number | undefined
export declare const HEAD: number
export declare function startedBy(text: string): { prompt: string; at: number; parents: string[]; model?: string } | undefined
export declare const projectFolder: (cwd: string) => string
export declare function runTranscript(io: Pick<Io, "exists" | "list" | "mtime">, projects: string, cwd: string, id: string, scan: boolean): Promise<string | undefined>
export declare function transcriptTokens(io: Pick<Io, "tail">, path: string, isSubagent?: boolean): Promise<number | undefined>
export declare function findRunTranscript(
  io: Pick<Io, "list" | "head" | "mtime">,
  projects: string,
  cwd: string,
  run: { prompt?: string; start: number },
  state: { taken: Set<string>; heads: Map<string, { prompt: string; at: number; isCut?: boolean }>; scan: boolean },
): Promise<string | undefined>
