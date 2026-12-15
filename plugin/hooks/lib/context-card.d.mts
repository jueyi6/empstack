export type Light = 'loaded' | 'listed' | 'deferred' | 'plain'
export type Tokens = Partial<Record<Light, number>>
export type ContextItem = { name: string; tokens: Tokens; count?: number }
export type ContextGroupName = 'messages' | 'systemPrompt' | 'tools' | 'mcp' | 'skills' | 'plugins' | 'agents' | 'memory'
export type ContextGroup = { group: ContextGroupName; tokens: Tokens; items: ContextItem[] }
export type Hidden = { count: number; items: { name: string; count: number }[] }
export declare function sizeText(n: number): string
export declare function fillOf(tokens: number | undefined, point: number): string
export declare function levelOf(tokens: number | undefined, point: number): 'low' | 'half' | 'near'
export declare function contextGroups(breakdown: unknown): ContextGroup[]
export declare function hiddenTools(deny: unknown): Hidden
