export declare function agentKey(input: { agent_id?: string }): string
export declare function resolvePath(cwd: string, path: string): string
export declare function sha1(text: string): Promise<string>
export declare function callSignature(toolName: string, toolInput: unknown, cwd: string | undefined): Promise<string>
export declare function failKey(input: { tool_name: string; tool_input: unknown; cwd?: string; agent_id?: string }): Promise<string>
