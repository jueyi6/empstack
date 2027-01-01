export type Model = 'sonnet' | 'opus' | 'haiku' | 'fable'
export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max'
// One seat: auto keeps the call's model and effort, inherit drops both, a model
// pins them. autocompact, at least 100000, is where the subagent auto-compacts.
export type SwitchValue =
  | { model: 'auto' | 'inherit'; effort?: never; autocompact?: number }
  | { model: Model | Guest; effort?: Effort; autocompact?: number }
// A `<model> autocompact` line's value: a size, or auto for the model's own
// context window.
export type AutocompactSize = number | 'auto'
export type Autocompact = Partial<Record<Model, AutocompactSize>>
export type Switchboard = {
  mode: 'solo' | 'focused' | 'balanced' | 'swarm'
  approval: 'on' | 'off'
  nestedSubagents: 'off' | 'autopilot' | 'on'
  nestedSessionStarts: 'allow' | 'forbid'
  sessionStartsAnyTurn: 'on' | 'off'
  autonomousScope: 'goal' | 'nearby'
  sidebar: 'start' | 'empstack' | 'off'
  sidebarLanguage: 'auto' | 'english' | 'korean'
  adaptiveAutocompact: 'on' | 'off'
  adaptiveIdle: 'on' | 'off'
  proseCheck: 'on' | 'off'
  serialReads: 'on' | 'off'
  fileCollisions: 'on' | 'off'
  bugReview: 'on' | 'off'
  skillPruning: 'on' | 'off'
  skillCheck: 'on' | 'off'
  skillCheckModel: 'opus' | 'sonnet' | 'haiku' | 'fable'
  skillCheckEffort: 'low' | 'medium' | 'high'
  secretMasking: 'on' | 'off'
  toolOutputFold: 'on' | 'off'
  claudeFallback: 'on' | 'off'
  promptOverlay: 'on' | 'off'
  memory: 'on' | 'off'
  cliUpdate: 'on' | 'off'
  models: Map<string, SwitchValue | SwitchValue[]>
  autocompact: Autocompact
  agentAutocompact: Map<string, number>
  // What `gpt` and `gemini` alone stand for, where a line names it.
  guestModel: Partial<Record<Company, Guest>>
  // Unset is auto.
  imageModel: string | undefined
  // The `mcp idle` line's value as the sidebar writes it (off, 30m, 2h), or
  // undefined with no line, or one that is neither a time nor off: then
  // empstack never reads or writes a desktop config.
  mcpIdle: string | undefined
  mcpIdleKeep: string[]
  // Sessions the skill pruning looks back over, 1 to 200.
  skillPruningSessions: number
  // Days between two checks of the memory, 0 for none.
  memoryCheckDays: number
  // Each line whose value does not read, by its name, with the value as
  // written: it counts as the setting's fallback, or auto for a seat.
  unreadable: Map<string, string>
}
export type SettingKey = Exclude<keyof Switchboard, 'models' | 'autocompact' | 'agentAutocompact' | 'guestModel' | 'imageModel' | 'mcpIdle' | 'mcpIdleKeep' | 'skillPruningSessions' | 'memoryCheckDays' | 'unreadable' | 'skillCheckModel' | 'skillCheckEffort'>
export declare const MODELS: readonly Model[]
export declare const EFFORTS: readonly Effort[]
export declare const CLAUDE_CALLS: string
export declare const SETTING_OPTIONS: { readonly [K in SettingKey]: readonly Switchboard[K][] }
export declare const MODEL_IDS: Record<Model, string>
export declare function currentName(name: string): string | undefined
export declare function currentValue(name: string, value: string): string | undefined
export declare const SETTING_NAMES: string[]
export declare function isAutocompactLine(name: string): boolean
export declare function isGuestModelLine(name: string): boolean
export declare function isAgentAutocompactLine(name: string): boolean
export declare function isAgentTypeName(type: string): boolean
export declare const WORKER: 'worker'
export declare function agentSize(board: Switchboard, type: string, prompt: unknown): number | undefined
export declare function autocompactValue(raw: string): AutocompactSize | undefined
export declare function settingLines(text: string): string[]
export declare function parseSwitches(text: string): Switchboard
export declare function sizeName(tokens: number): string
export declare function valueFor(models: Switchboard['models'], prompt: unknown): SwitchValue
export declare function isSeat(raw: string): boolean
export type Company = 'gpt' | 'gemini'
export type Guest = `${Company | 'gemma'}${string}`
export declare const COMPANIES: readonly Company[]
export declare function isImageModel(value: string): boolean
export declare function guestOf(model: unknown): Company | undefined
export declare const SKILL_CHECK: string
export declare function lineValue(name: 'skill pruning sessions' | 'memory check', typed: string): string | undefined
export declare function checkDaysName(days: number): string
export declare const READERS: readonly Switchboard['skillCheckModel'][]
export declare const READER_EFFORTS: readonly string[]
