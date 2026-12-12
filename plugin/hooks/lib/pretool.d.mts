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
export declare function preToolUse(input: PreToolInput, io: Io): Promise<PreToolResult>
export declare function restore(cwd: string, pick: (tool: string) => boolean, io: Io): Promise<string[]>
export declare function subagent(transcriptPath: string, agentId: string, io: Io): Promise<{ depth: number; brief: string } | undefined>
