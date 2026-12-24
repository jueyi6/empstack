import type { AutocompactSize, Company, Model } from './switchboard.mjs'

export declare function autocompactIn(settings: unknown, guests?: readonly string[], ids?: Record<string, string>): Record<Model, AutocompactSize> & Partial<Record<string, AutocompactSize>>
export declare function withAutocompactLine(text: string, model: Model, value: AutocompactSize): string
export declare function withLegacyLinesRenamed(text: string): string
export declare function syncHub(files: { board: string | undefined; settings: string | undefined; hub: string | undefined; rows?: readonly { model: string; label: string; description: string }[]; gone?: readonly Company[]; running?: string; isNewBoard?: boolean }):
  | { board: string | undefined; settings: string | undefined; hub: string | undefined }
  | undefined
export declare function withLine(text: string, name: string, value: string): string
export declare function withoutLine(text: string, name: string): string
