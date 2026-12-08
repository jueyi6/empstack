export type PreToolIo = {
  read(path: string): Promise<string | undefined>
  exists(path: string): Promise<boolean>
  list(path: string): Promise<string[]>
  head(path: string, bytes: number): Promise<string | undefined>
  tail(path: string, bytes: number): Promise<string | undefined>
  restore(root: string, tools: string[]): Promise<void>
  wait(ms: number): Promise<void>
  report(where: string, error: unknown): void
  stateRoot(): Promise<string>
  switchesFile(): Promise<string | undefined>
  claudeDir(): Promise<string | undefined>
  languageFile(): Promise<string | undefined>
  ask?(question: string, header: string, options: string[]): Promise<string>
  agents(): Promise<readonly { id: string; status: string; type?: string; description?: string }[]>
  pluginRoot: string
}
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
export declare function preToolUse(input: PreToolInput, io: PreToolIo): Promise<PreToolResult>
export declare function restore(cwd: string, pick: (tool: string) => boolean, io: PreToolIo): Promise<string[]>
export declare function subagent(transcriptPath: string, agentId: string, io: PreToolIo): Promise<{ depth: number; brief: string } | undefined>
