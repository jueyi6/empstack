export type Language = { name: string; script: string; names: string[] }
export declare const LANGUAGES: Language[]
export declare function findLanguage(name: unknown): Language | undefined
export declare function settingsText(language: Language): string
export declare function languageOf(text: string | undefined): Language | undefined
