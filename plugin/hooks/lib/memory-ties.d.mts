import type { Files, Place } from './memory.mjs'

/** Ties each fact whose file Git says was renamed to the name it has now. */
export declare function retied(place: Place, io: Files, locked?: <T>(work: () => Promise<T>) => Promise<T>, failed?: (error: unknown) => void): Promise<void>
