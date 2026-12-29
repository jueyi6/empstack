type Step = { name: string; kind?: string; title?: string; args?: Record<string, unknown> }
export function findAgy(at: { windows: boolean; path: string | undefined; home: string | undefined; localAppData: string | undefined; own: string; exists: (path: string) => Promise<boolean> }): Promise<string | undefined>
export function stepCalls(step: Step, at: { windows: boolean; cwd: string; home: string | undefined; from?: string }): { tool: string; input: unknown }[]
export function stepText(step: Step): string
