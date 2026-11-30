export declare const STAGES: readonly ['Wayfind', 'Decide', 'Decompose', 'Build', 'Ship', 'Any stage']
export declare function slug(title: string): string
export declare function stageStep(entry: string): string
export declare function stageCatalog(entry: string): [string, string[]][]
