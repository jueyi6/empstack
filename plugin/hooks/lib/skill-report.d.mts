import type { Malware } from './installs.mjs'
import type { Verdict } from './skill-check.mjs'

export type Words = { header: string; stop: string; off: string; run: string; again: string; outside: string; checking: (name: string) => string; sent: (name: string) => string; kept: (name: string) => string; unsent: (name: string, why: string) => string; allowed: (name: string) => string; unfinished: (name: string) => string; installStopped: (names: string) => string; installUnasked: (names: string[]) => string; installHeld: string; installOwn: string; installWsl: string; installEnv: string; installUnread: (files: string) => string }
export type PluginWords = Words & { waits: string; unchecked: (why: string) => string; passed: (name: string, isActive: boolean) => string; turnedOn: (name: string, isActive: boolean) => string; keptOff: (name: string) => string; staysOut: (name: string, why: string) => string; notOff: (name: string, why: string) => string; stillLoaded: (name: string) => string; remove: string; removed: (name: string) => string; notRemoved: (name: string, why: string) => string }
export function wordsIn(language: string | undefined): Words
export function wordsIn(language: string | undefined, kind: 'plugin'): PluginWords
export function passedNews(verdict: Verdict, words: PluginWords): string
export function canAskOutside(verdict: Verdict): boolean
export function canRun(verdict: Verdict): boolean
export function question(name: string, verdict: Verdict & { isRetry?: boolean; mayHaveRun?: boolean; isForGood?: boolean }, words: Words): string
export type Choice = 'open' | 'none' | 'stop' | 'off' | 'sent'
export function told(name: string, verdict: Verdict, choice: Choice, words: Words, file: string): string
export function installDenial(malware: Malware[]): string
export function freshDenial(name: string): string
export function unnamedDenial(name: string): string
export function unfinishedDenial(what: string, error: { kind: 'throw' | 'timeout'; message?: string }): string
export function denial(name: string, verdict: Verdict, choice: Choice, said?: string, words?: Words): string
