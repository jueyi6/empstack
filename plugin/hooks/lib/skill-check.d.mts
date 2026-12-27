import type { Trace } from './skill-traces.mjs'
import type { Outside } from './virustotal.mjs'

export type Reader = 'opus' | 'sonnet' | 'haiku' | 'fable'
export type Skill = { name: string; dir: string; isFile?: boolean; language?: string; model?: Reader; effort?: 'low' | 'medium' | 'high'; kind?: 'plugin'; before?: string; declared?: string | null; isEntryUnread?: boolean }
export type Finding = { file: string; quote?: string; what?: string; why?: string; detail?: string }
export type Verdict = { color: 'black' | 'gray' | 'none'; intro?: string; news?: { starts: string[]; hosts: string[] }; does: string[]; traces: Trace[]; harmful: Finding[]; unresolved: Finding[]; outside?: Outside; by?: Reader | 'osv'; id?: string; isChecked: boolean; isAllowed: boolean; isHeldBack?: boolean }
export type SkillIo = {
  entries: (dir: string) => Promise<{ name: string; kind: 'file' | 'dir' | 'other'; size: number }[]>
  bytes: (path: string) => Promise<Uint8Array>
  remove: (path: string) => Promise<unknown>
  linkTarget: (path: string) => Promise<string | undefined>
  fetchJson: (url: string, body?: unknown) => Promise<{ status: number; body?: unknown }>
  isHeldBack?: () => Promise<boolean>
  review: (request: { model: Reader; effort: 'low' | 'medium' | 'high'; system: string; prompt: string; schema: Record<string, unknown> }) => Promise<unknown>
  load: (key: string) => Promise<any>
  save: (key: string, doc: unknown) => Promise<unknown>
  outwait?: <T>(shared: Promise<T>) => Promise<T>
}
export function printOf(dir: string, io: SkillIo): Promise<string>
export function checkSkill(skill: Skill, io: SkillIo): Promise<Verdict>
export function allowSkill(skill: Skill, verdict: Verdict, io: SkillIo): Promise<void>
export function noteOutside(skill: Skill, verdict: Verdict, outside: Outside, io: SkillIo): Promise<void>
export function filesToShare(dir: string, io: SkillIo, isFile?: boolean): Promise<{ shared: { path: string; bytes: Uint8Array }[]; heldBack: string[] }>
export function findSkill(name: string, roots: string[], io: Pick<SkillIo, 'entries' | 'bytes'>): Promise<string | undefined>
export function skillsNamed(cwd: string, claudeDir: string): string[]
