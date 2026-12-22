export type Language = { name: string; script: string; names: string[] }
export declare const LANGUAGES: Language[]
export declare function findLanguage(name: unknown): Language | undefined
export declare function settingsText(language: Language): string
export declare function readLanguage(io: { read: (path: string) => Promise<string | undefined>; languageFile: () => Promise<string | undefined> }): Promise<Language | undefined>
export declare function languageOf(text: string | undefined): Language | undefined
