type Bytes = (start: number) => Promise<Uint8Array>
export declare function lastBytes(size: number, max: number, bytes: Bytes): Promise<string>
export declare function linesPast(size: number, from: number, max: number, bytes: Bytes): Promise<{ lines: string[]; end: number }>
