export declare const TITLE: string
export declare function withoutOwn<Body extends object>(body: Body, own: readonly string[], memo: Map<string, string>): Body | undefined
