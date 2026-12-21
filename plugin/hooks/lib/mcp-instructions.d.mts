import type { Io } from './io.mjs'

type Input = { session_id: string; cwd?: string; agent_id?: string }
export declare function holdBack(text: string, input: Input, io: Io): Promise<string>
export declare function handBack(input: Input, io: Io): Promise<string | undefined>
