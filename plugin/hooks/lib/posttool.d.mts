import type { PreToolIo } from './pretool.mjs'

export type PostToolIo = PreToolIo & {
  write(path: string, text: string): Promise<void>
  claim(path: string): Promise<boolean>
  readFrom(path: string, from: number, maxBytes: number): Promise<{ lines: string[]; end: number } | undefined>
  languageFile(): Promise<string>
  te: { home(): Promise<string | undefined>; run(input: unknown): Promise<string> }
}
// What a PostToolUse or PostToolUseFailure command hook reads on stdin, as far as the checks use it.
export type PostToolInput = {
  hook_event_name: 'PostToolUse' | 'PostToolUseFailure'
  session_id: string
  cwd: string
  transcript_path: string
  tool_name: string
  tool_input: unknown
  tool_use_id: string
  tool_response?: unknown
  error?: unknown
  is_interrupt?: boolean
  agent_id?: string
}
// `context` is for the model and `notice` for the person; `toolOutput` replaces the call's result.
export type PostToolResult = { context?: string; notice?: string; toolOutput?: unknown }
export declare const NOTE: string
export declare function isSet(value: unknown): boolean
export declare function mayBeError(input: PostToolInput): boolean
export declare function findShell(how: {
  windows: boolean
  gitBash?: string
  path?: string
  exists(path: string): Promise<boolean>
}): Promise<string | undefined>
export declare function postToolUse(input: PostToolInput, io: PostToolIo): Promise<PostToolResult>
export declare function flushQueue(io: PostToolIo): Promise<void>
