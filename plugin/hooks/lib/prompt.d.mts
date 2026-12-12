import type { PostToolIo } from './posttool.mjs'

export type PromptIo = PostToolIo & {
  canReplace(): Promise<boolean>
  later(save: () => Promise<unknown>): Promise<void>
  remove(path: string): Promise<void>
  replace(path: string, text: string): Promise<void>
  realPath(path: string): Promise<string | undefined>
  te: { env(): Promise<Record<string, string | undefined>> }
}
// What a UserPromptSubmit command hook reads on stdin, as far as the checks use it.
export type PromptInput = { session_id: string; cwd: string; transcript_path: string; prompt: string; prompt_id?: string; agent_id?: string }
export declare function userPromptSubmit(input: PromptInput, io: PromptIo): Promise<{ context?: string }>
