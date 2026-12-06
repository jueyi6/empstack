export declare const COPIED: readonly string[]
export declare function agentFile(text: string): {
  fields: Record<string, string | number | boolean | string[]>
  prompt: string
  unreadable: string[]
}
