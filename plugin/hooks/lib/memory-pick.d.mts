import type { Fact } from './memory.mjs'

export declare const PICKER: { model: string; effort: 'low' }
/** Whether a message says anything facts could be picked for. */
export declare function isRequest(text: string | undefined): boolean
export declare function pickPrompt(facts: Fact[], request: { before?: string; text: string }): { text: string; cache?: true }[]
/** The same for a command about to run, of the facts tied to it. */
export declare function commandPrompt(facts: Fact[], run: { before?: string; command: string; description?: string }): { text: string; cache?: true }[]
/** The facts the answer names, the most needed first; undefined for an answer that is no pick. */
export declare function pickedIn(answer: string, facts: Fact[]): Fact[] | undefined
/** Told where a pick failed. */
export declare const unpickedNote: string
export declare function pickedNote(text: string, mend: string): string
