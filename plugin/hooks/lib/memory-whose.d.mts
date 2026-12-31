import type { Files, Place } from './memory.mjs'

/** Marks each fact taken over from a note in the folder `source` as the person's or not. One that is not marked is protected. */
export declare function settled(place: Place, source: string, io: Files, ask: (prompt: string) => Promise<string>, locked?: <T>(work: () => Promise<T>) => Promise<T>, failed?: (error: unknown) => void): Promise<void>
