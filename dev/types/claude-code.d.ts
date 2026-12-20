// A stub of the 'claude-code' module the hooks module imports types from, and
// of the globals its JSX compiles against, for dev/tools/hooks-typecheck.mjs.
// CI has no claude binary, so this is what lets tsc read plugin/hooks/*.ts(x).
//
// Claude Code writes the real declarations (about 1.3 MB, one file per
// version, changed with each release) beside a mod it loads. Copying them in
// would pin one version's API and make every Claude Code release a diff here.
// This stub types the engine as any instead: tsc still reads the syntax,
// every relative import, the exports of lib/*.d.mts and the plugin's own types,
// and cannot tell a misspelled engine call. The real file is the check for
// that, run by hand: point a tsconfig.json at it, as its header says.
declare module 'claude-code' {
  export type EngineInterface = any
  export type Register = (on: any, options?: any) => void
  export type PromptSubmitInput = any
  export type ToolCallInput = any
  export type AgentInfo = any
  export type AgentSpawnInput = any
  export type AgentSpawnResult = any
  export type TurnStepChunk = any
  export type TurnStepInput = any
  export type TurnStepResult = any
  export type ToolCallResult = any
  export type HttpInit = any
}

declare function h(type: any, props?: any, ...children: any[]): any
declare function Fragment(props: any): any
declare namespace JSX {
  type Element = any
  interface IntrinsicElements {
    [name: string]: any
  }
  interface ElementChildrenAttribute {
    children: {}
  }
}

declare function setTimeout(handler: (...args: any[]) => void, ms?: number): number
