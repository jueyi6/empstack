import type { AutocompactSize, Model } from './switchboard.mjs'

export declare function autocompactIn(settings: unknown): Record<Model, AutocompactSize>
export declare function withAutocompactLine(text: string, model: Model, value: AutocompactSize): string
export declare function withLegacyLinesRenamed(text: string): string
export declare function syncHub(files: { board: string; settings: string | undefined; hub: string | undefined }):
  | { board: string | undefined; settings: string | undefined; hub: string | undefined }
  | undefined
export declare function withLine(text: string, name: string, value: string): string
export declare function withoutLine(text: string, name: string): string
