export type SwitchValue = 'auto' | 'inherit' | { model: string; effort?: string }
export type Switchboard = {
  mode: 'solo' | 'focused' | 'balanced' | 'swarm'
  approval: 'on' | 'off'
  nestedSubagents: 'off' | 'autopilot' | 'on'
  sideFixes: 'goal' | 'all'
  pane: 'on' | 'off'
  models: Map<string, SwitchValue | SwitchValue[]>
}
export declare function settingLines(text: string): string[]
export declare function parseSwitches(text: string): Switchboard
export declare function valueFor(models: Switchboard['models'], prompt: unknown): SwitchValue
