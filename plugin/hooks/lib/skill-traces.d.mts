export type Trace = { act: string; file: string; line?: number; details: string[] }
export function tracesOf(blocks: { file: string; text: string; note?: string }[]): Trace[]
export function introOf(text: string): string | undefined
