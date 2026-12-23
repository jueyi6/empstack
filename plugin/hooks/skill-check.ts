import type { EngineInterface, ToolCallInput } from 'claude-code'

import { configDir, placesOf, report, stateRoot } from './config'
import { bytesFrom, io } from './io'
import { readLanguage } from './lib/language-names.mjs'
import { under } from './lib/paths.mjs'
import { allowSkill, checkSkill, filesToShare, findSkill, noteOutside, runsSkillFile, skillsNamed } from './lib/skill-check.mjs'
import type { Skill, SkillIo, Verdict } from './lib/skill-check.mjs'
import { canAskOutside, denial, question, wordsIn } from './lib/skill-report.mjs'
import { scan } from './lib/virustotal.mjs'
import type { OutsideIo } from './lib/virustotal.mjs'

const REVIEW = { model: 'opus', effort: 'medium', thinking: true, maxTokens: 16_000, timeoutMs: 180_000 } as const

const slashes = (path: string) => path.replace(/\\/g, '/')
async function realPath($: EngineInterface, path: string) {
  const real = await $.fs.stat(path, { resolve: true }).then(stat => stat.realPath, () => undefined)
  return real && slashes(real)
}

function disk($: EngineInterface, onReview: () => void): SkillIo {
  const file = async (key: string) => under(await stateRoot($), 'skill-checks', `${key}.json`)
  return {
    entries: async dir => (await $.fs.list(dir)).map(({ name, kind, size, isLink }) => ({ name, size, kind: isLink ? 'other' : kind })),
    bytes: async path => bytesFrom($, path, 0, (await $.fs.stat(path)).size),
    linkTarget: path => realPath($, path),
    fetchJson: async url => {
      const { status, ok, text } = await $.http.fetch(url)
      return { status, body: ok ? JSON.parse(text) : undefined }
    },
    review: async ({ system, prompt, schema }) => {
      onReview()
      const reply = await $.model.complete({ ...REVIEW, system, prompt, schema })
      if (reply.isAnswered) return JSON.parse(reply.text)
      // The safeguards end a request before a word is written: 15 of 20 reviews of mock attacks, none of 20 ordinary skills (Opus 5.6, 2026-12-23). So it counts as a finding.
      if (reply.reason === 'empty-reply' && reply.usage.output_tokens === 0) return { isDeclined: true }
      throw new Error(reply.reason)
    },
    load: async key => $.fs.read(await file(key)).then(text => JSON.parse(text), () => undefined),
    save: async (key, doc) => io($).replace(await file(key), JSON.stringify(doc)),
  }
}

function outsideIo($: EngineInterface): OutsideIo {
  const file = async () => under(await stateRoot($), 'virustotal.json')
  return {
    token: async () => $.fs.read(await file()).then(text => JSON.parse(text).token, () => undefined),
    keepToken: async token => io($).replace(await file(), JSON.stringify({ token })),
    fetch: async (url, init) => {
      const { status, text } = await $.http.fetch(url, init)
      return { status, body: text ? JSON.parse(text) : undefined }
    },
    sleep: ms => $.clock.sleep(ms),
  }
}

// The skill folders VirusTotal is looking at. They stay stopped, and the person is asked again once it has answered.
const outside = new Set<string>()

function lookedAtOutside($: EngineInterface, skill: Skill, verdict: Verdict) {
  const { name, dir } = skill
  const words = wordsIn(skill.language)
  const files = disk($, () => undefined)
  outside.add(dir)
  $.ui.toast(words.sent(name))
  // A hook's own time is short, so the wait runs on its own.
  $.clock.after(0, async () => {
    const found = await filesToShare(dir, files).then(shared => scan(shared, outsideIo($))).catch(error => {
      report($, 'skill check', error)
      $.ui.toast(words.unsent(name, String((error as Error)?.message ?? error).slice(0, 200)))
    }).finally(() => outside.delete(dir))
    if (!found) return
    await noteOutside(skill, verdict, found, files)
    if ((await gate($, name, dir)) === undefined) $.ui.toast(words.allowed(name))
  })
}

// No agent loads a folder without a SKILL.md, and the files stay where they are.
async function turnedOff($: EngineInterface, dir: string) {
  return $.fs.rename(`${dir}/SKILL.md`, `${dir}/SKILL.md.off`).then(() => 'off' as const, (error): 'stop' => {
    report($, 'skill check', error)
    return 'stop'
  })
}

// What stops the skill, or undefined to let it run. The person's yes gets it past a finding, and nothing past a check that did not finish.
async function gate($: EngineInterface, name: string, at: string): Promise<string | undefined> {
  const skill: Skill = { name, dir: (await realPath($, at)) ?? at, language: (await readLanguage(io($)))?.name }
  const words = wordsIn(skill.language)
  const files = disk($, () => $.ui.toast(words.checking(name)))
  const verdict = await checkSkill(skill, files).catch((error): Verdict => {
    report($, 'skill check', error)
    return { color: 'gray', does: [], traces: [], harmful: [], unresolved: [{ file: '.', why: 'failed', detail: String((error as Error)?.message ?? error).slice(0, 200) }], isChecked: false, isAllowed: false }
  })
  if (verdict.color === 'none' || verdict.isAllowed) return
  if (outside.has(skill.dir)) return denial(name, verdict, 'sent')
  const goOn = verdict.isChecked ? words.run : words.again
  const options: [string, string, ...string[]] = verdict.isChecked ? [words.stop, words.off, ...(canAskOutside(verdict) ? [words.outside] : []), goOn] : [words.stop, goOn]
  const answer = await $.ui.ask(question(name, verdict, words), { header: words.header, options }).catch(() => undefined)
  if (answer === words.outside && canAskOutside(verdict)) {
    lookedAtOutside($, skill, verdict)
    return denial(name, verdict, 'sent')
  }
  if (answer === words.off) return denial(name, verdict, await turnedOff($, skill.dir))
  if (answer !== goOn) return denial(name, verdict, answer === undefined ? 'none' : 'stop')
  if (!verdict.isChecked) return gate($, name, at)
  await allowSkill(skill, verdict, files).catch(error => report($, 'skill check', error))
}

async function named($: EngineInterface, name: string) {
  const claudeDir = await configDir($)
  if (!claudeDir) return
  const dir = await findSkill(name, skillsNamed(await $.session.cwd(), claudeDir), disk($, () => undefined))
  return dir && gate($, name, dir)
}

export async function skillCalled($: EngineInterface, name: string) {
  return named($, name)
}

// A skill typed as `/name` runs the commands inside its SKILL.md before `skill.prompt`, so it is stopped at the prompt.
export async function skillTyped($: EngineInterface, text: string) {
  const [, name] = /^\/([^\s/\\:]+)(?:\s|$)/.exec(text) ?? []
  return name && named($, name)
}

// The skills the two above do not see: one preloaded into a subagent, or named by its folder.
export async function skillRead($: EngineInterface, { skill, source, path }: { skill: string; source: string; path?: string }) {
  const [, dir] = /^(.*)[\\/]SKILL\.md$/.exec(path ?? '') ?? []
  if (dir && (source === 'userSettings' || source === 'projectSettings')) return gate($, skill, slashes(dir))
}

export async function commandRun($: EngineInterface, e: ToolCallInput) {
  const { command } = e as { command?: unknown }
  if (typeof command !== 'string') return
  const [cwd, { home }] = await Promise.all([$.session.cwd(), placesOf($)])
  const dir = runsSkillFile(command, cwd, home ?? '')
  if (dir && (await $.fs.exists(dir).catch(() => false))) return gate($, dir.slice(dir.lastIndexOf('/') + 1), dir)
}
