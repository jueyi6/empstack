import type { Verdict } from './skill-check.mjs'

export type Words = { header: string; stop: string; off: string; run: string; again: string; outside: string; checking: (name: string) => string; sent: (name: string) => string; unsent: (name: string, why: string) => string; allowed: (name: string) => string }
export function wordsIn(language: string | undefined): Words
export function canAskOutside(verdict: Verdict): boolean
export function question(name: string, verdict: Verdict, words: Words): string
export function denial(name: string, verdict: Verdict, choice: 'none' | 'stop' | 'off' | 'sent'): string
