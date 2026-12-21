import type { Company } from './switchboard.mjs'

export declare function blocked(tries: readonly { company: Company; id: string; reason: string }[], prompt: string): string
