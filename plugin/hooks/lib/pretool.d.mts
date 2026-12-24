import type { Io } from './io.mjs'

// What a PreToolUse command hook reads on stdin, as far as the checks use it.
export type PreToolInput = {
  tool_name: string
  tool_input: Record<string, unknown>
  tool_use_id?: string
  session_id: string
  cwd: string
  transcript_path: string
  agent_id?: string
}
export type PreToolResult = { deny?: string; updatedInput?: Record<string, unknown>; context?: string }
export declare function isEmpstackSession(transcriptPath: string, io: Io): Promise<boolean>
export declare function mayStartAgents(agent: { depth: number; brief: string }, allowed: string): boolean
export declare const pickedSpawns: Set<string | undefined>
export declare function preToolUse(input: PreToolInput, io: Io): Promise<PreToolResult>
