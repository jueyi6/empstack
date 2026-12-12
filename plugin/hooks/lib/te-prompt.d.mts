import type { PromptInput, PromptIo } from './prompt.mjs'

export declare function settings(...sources: unknown[]): { enabled: boolean; loopguard: string; toolprune: string; repomap: string }
export declare function tePrompt(input: PromptInput, io: PromptIo): Promise<{ context: string } | undefined>
