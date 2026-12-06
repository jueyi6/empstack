export declare const STAGES: readonly ['Wayfind', 'Decide', 'Decompose', 'Build', 'Ship', 'Any stage']
export declare function slug(title: string): string
export declare function stageStep(entry: string): string
export declare const NEXT: '**Next:** '
export declare function nextLine(text: string): string
export declare function stageTitles(entry: string): [string, string[]][]
export declare function stageCatalog(entry: string): [string, string[]][]
