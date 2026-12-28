import type { Io } from './io.mjs'
import type { Fact, Files, Place } from './memory.mjs'

export type Plan = {
  topics: Map<string, string>
  /** The rules for every session, the most important first. */
  always: string[]
  everywhere: Set<string>
  /** Names of facts about the same thing. */
  same: string[][]
  /** The facts without a topic that the answer left out. */
  missing: string[]
}
export declare const ARRANGER: { model: string; effort: 'medium' }
/** Undefined while every fact has its topic, or when it was tried today. Writing `started` to `marker` claims it. */
export declare function dueArrange(place: Place, io: Io, now?: Date): Promise<{ facts: Fact[]; marker: string; started: string } | undefined>
export declare function arrangePrompt(facts: Fact[]): string
/** The answer as a plan; undefined for one that is none. */
export declare function planned(answer: string, facts: Fact[]): Plan | undefined
/** Files the facts by the plan. */
export declare function keepArranged(plan: Plan, place: Place, io: Files, locked?: <T>(work: () => Promise<T>) => Promise<T>): Promise<void>
/** Makes one entry of those named, in up to two answers of the model. Resolves whether it did. */
export declare function merge(names: string[], place: Place, io: Files, ask: (prompt: string) => Promise<string>, locked: <T>(work: () => Promise<T>) => Promise<T>): Promise<boolean>
