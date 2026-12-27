export type Entry = { id: string; name: string; market: string; scope: string; project?: string; version?: string; dir: string; key: string; stamp: string; declared?: string | null; print?: string }
export type Book = { own?: string[]; seen: Record<string, { dir: string; stamp: string; declared?: string | null; print?: string }> }
export type Docs = { local?: unknown; project?: unknown; user?: unknown }
export function declaredIn(text: string | null | undefined, name: string): string | null | undefined
export function folderIn(text: string | null | undefined, name: string, dir: string): string | undefined
export function installedIn(text: string | null | undefined, declared?: (market: string, name: string) => string | null | undefined): Entry[]
export function isOn(id: string, docs: Docs): boolean
export function isSeen(entry: Entry, book: Book): boolean
export function pending(entries: Entry[], book: Book, docs: Docs, here: string): Entry[]
export function arriving(plugin: { provenance: string; root: string; version?: string; provides?: unknown; unread?: unknown; print?: string }, entries: Entry[], here: string): Entry
export function noted(book: Book, entries: Entry[], isOwn?: (entry: Entry) => boolean): Book
export function switchOff(id: string, isUser: boolean, docs: Docs): ('user' | 'local')[]
export function withOff(text: string | undefined, id: string): string | undefined
export function withFirst(text: string | undefined, id: string): string | undefined
