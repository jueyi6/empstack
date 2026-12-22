import type { Verdict } from './skill-check.mjs'

export type Words = { header: string; stop: string; run: string; again: string; checking: (name: string) => string }
export function wordsIn(language: string | undefined): Words
export function question(name: string, verdict: Verdict, words: Words): string
export function denial(name: string, verdict: Verdict, hasAnswered: boolean): string
