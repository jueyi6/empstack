import type { PromptInput, PromptIo } from '../prompt.mjs'

export declare function userPrompt(input: PromptInput, io: PromptIo): Promise<{ context: string } | undefined>
