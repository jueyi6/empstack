import type { EngineInterface, ToolCallInput } from 'claude-code'

import { configDir, placesOf, report, stateRoot } from './config'
import { heldBack } from './guests'
import { asker, bytesFrom, io, shellWait } from './io'
import { readLanguage } from './lib/language-names.mjs'
import { under } from './lib/paths.mjs'
import { allowSkill, checkSkill, filesToShare, findSkill, noteOutside, skillsNamed } from './lib/skill-check.mjs'
import type { Skill, SkillIo, Verdict } from './lib/skill-check.mjs'
import { canAskOutside, canRun, denial, freshDenial, question, told, unfinishedDenial, unnamedDenial, wordsIn } from './lib/skill-report.mjs'
import type { Choice } from './lib/skill-report.mjs'
import { elsewhere, fits, holding, readRuns } from './lib/skill-runs.mjs'
import { scan } from './lib/virustotal.mjs'
import type { OutsideIo } from './lib/virustotal.mjs'
import { board } from './switches'

const REVIEW = { thinking: true, maxTokens: 16_000, timeoutMs: 180_000 } as const

// Comparing a skill's npm packages with npm's copies takes a request for each.
const ANSWER_MS = 8_000
const LISTS_MS = 90_000

const slashes = (path: string) => path.replace(/\\/g, '/')
export async function realPath($: EngineInterface, path: string) {
  const real = await $.fs.stat(path, { resolve: true }).then(stat => stat.realPath, () => undefined)
  return real && slashes(real)
}

export function disk($: EngineInterface, onReview: () => void): SkillIo {
  const file = async (key: string) => under(await stateRoot($), 'skill-checks', `${key}.json`)
  const lists = asker($, ANSWER_MS, LISTS_MS)
  let isNoted = false
  const note = () => {
    if (!isNoted) onReview()
    isNoted = true
  }
  return {
    entries: async dir => (await $.fs.list(dir)).map(({ name, kind, size, isLink }) => ({ name, size, kind: isLink ? 'other' : kind })),
    bytes: async path => bytesFrom($, path, 0, (await $.fs.stat(path)).size),
    remove: path => $.fs.remove(path),
    linkTarget: path => realPath($, path),
    fetchJson: (url, body) => {
      // The comparison comes before a first reading alone; OSV is asked again every day.
      if (body === undefined) note()
      return lists.json(url, body)
    },
    isHeldBack: async () => (await heldBack($)) !== undefined,
    review: async request => {
      note()
      const reply = await $.model.complete({ ...REVIEW, ...request })
      // Where the provider takes no schema, the answer can stand among words.
      if (reply.isAnswered) return JSON.parse(/\{[\s\S]*\}/.exec(reply.text)?.[0] ?? reply.text)
      // The safeguards end a request before a word is written: 15 of 20 reviews of mock attacks, none of 20 ordinary skills (Opus 5.6, 2026-12-23). So it counts as a finding.
      if (reply.reason === 'empty-reply' && reply.usage.output_tokens === 0) return { isDeclined: true }
      throw new Error([reply.reason, 'error' in reply && reply.error, 'status' in reply && reply.status].filter(Boolean).join(' '))
    },
    load: async key => $.fs.read(await file(key)).then(text => JSON.parse(text), () => undefined),
    save: async (key, doc) => io($).replace(await file(key), JSON.stringify(doc)),
    outwait: async shared => {
      let isDone = false
      const done = shared.finally(() => { isDone = true })
      done.catch(() => undefined)
      // With no shell the wait spends the hook's own time, and past it the call is refused.
      while (!isDone && (await shellWait($, 'sleep 1', [], 5_000)));
      return done
    },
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
  const { name, dir, isFile } = skill
  const words = wordsIn(skill.language)
  const files = disk($, () => undefined)
  outside.add(dir)
  $.ui.toast(words.sent(name))
  // A hook's own time is short, so the wait runs on its own.
  $.clock.after(0, async () => {
    const send = async () => {
      const reason = await heldBack($)
      if (reason !== undefined) throw new Error(reason)
      const share = await filesToShare(dir, files, isFile)
      return { ...(await scan(share.shared, outsideIo($))), heldBack: share.heldBack }
    }
    const found = await send().catch(error => {
      report($, 'skill security check', error)
      $.ui.toast(words.unsent(name, String((error as Error)?.message ?? error).slice(0, 200)))
    }).finally(() => outside.delete(dir))
    if (!found) return
    await noteOutside(skill, verdict, found, files)
    const held = await heldAt($, name, dir)
    if (held) askBeside($, held)
    else $.ui.toast(words.allowed(name))
  })
}

// No agent loads a folder without a SKILL.md, and the files stay where they are.
const mainFile = ({ dir, isFile }: Skill) => (isFile ? dir : `${dir}/SKILL.md`)
async function turnedOff($: EngineInterface, skill: Skill) {
  return $.fs.rename(mainFile(skill), `${mainFile(skill)}.off`).then(() => 'off' as const, (error): 'stop' => {
    report($, 'skill security check', error)
    return 'stop'
  })
}

type Stop = { denial: string; told: string; choice: Choice }
// A skill the check does not let run yet, and what its question needs.
type Held = { skill: Skill; verdict: Verdict; stopped: (choice: Choice, said?: string) => Stop }

export async function verdictOn($: EngineInterface, skill: Skill, onReview: () => void): Promise<Verdict> {
  return checkSkill(skill, disk($, onReview)).catch((error): Verdict => {
    report($, 'skill security check', error)
    return { color: 'gray', does: [], traces: [], harmful: [], unresolved: [{ file: '.', why: 'failed', detail: String((error as Error)?.message ?? error).slice(0, 200) }], isChecked: false, isAllowed: false }
  })
}

async function heldAt($: EngineInterface, name: string, at: string): Promise<Held | undefined> {
  const [real, language] = await Promise.all([realPath($, at), readLanguage(io($))])
  const dir = real ?? at
  // A script can lie in the skills folder itself, with no folder of its own.
  const isFile = await $.fs.stat(dir).then(({ kind }) => kind === 'file', () => false)
  const skill: Skill = { name, dir, isFile, language: language?.name, model: board.skillCheckModel, effort: board.skillCheckEffort }
  const words = wordsIn(skill.language)
  const found = await verdictOn($, skill, () => $.ui.toast(words.checking(name)))
  if (found.color === 'none' || found.isAllowed) return
  const verdict = { ...found, isHeldBack: canAskOutside(found) && (await heldBack($)) !== undefined }
  return { skill, verdict, stopped: (choice, said) => ({ choice, denial: denial(name, verdict, choice, said, words), told: told(name, verdict, choice, words, mainFile(skill)) }) }
}

// Asks the person, and gives what stops the skill or undefined to let it run. Their yes gets it past a part that could not be checked, never past harm or a check that did not finish.
async function asked($: EngineInterface, { skill, verdict, stopped }: Held, isRetry = false): Promise<Stop | undefined> {
  const { name, dir } = skill
  const words = wordsIn(skill.language)
  if (outside.has(dir)) return stopped('sent')
  const goOn = !verdict.isChecked ? words.again : canRun(verdict) ? words.run : undefined
  const options: [string, string, ...string[]] = verdict.isChecked ? [words.stop, words.off, ...(canAskOutside(verdict) ? [words.outside] : []), ...(goOn ? [goOn] : [])] : [words.stop, words.again]
  const answer = await $.ui.ask(question(name, { ...verdict, isRetry }, words), { header: words.header, options }).catch(() => undefined)
  if (answer === words.outside && canAskOutside(verdict)) {
    lookedAtOutside($, skill, verdict)
    return stopped('sent')
  }
  if (answer === words.off) return stopped(await turnedOff($, skill))
  if (!goOn || answer !== goOn) return stopped(answer === undefined ? 'none' : 'stop', answer !== undefined && !options.includes(answer) ? answer : undefined)
  if (!verdict.isChecked) {
    const still = await heldAt($, name, dir)
    return still && asked($, still, true)
  }
  $.ui.toast(words.kept(name))
  await allowSkill(skill, verdict, disk($, () => undefined)).catch(error => report($, 'skill security check', error))
}

// The folders with a question open beside the turn, and the answers that wait for the next call. A yes is kept with the verdict instead.
const open = new Set<string>()
const answers = new Map<string, Stop & { id?: string }>()

function askBeside($: EngineInterface, held: Held) {
  const { name, dir, language } = held.skill
  if (open.has(dir)) return
  open.add(dir)
  $.clock.after(0, async () => {
    const stop = await asked($, held).finally(() => open.delete(dir))
    if (!stop) $.ui.toast(wordsIn(language).allowed(name))
    else if (stop.choice === 'off') $.ui.toast(stop.told)
    else if (stop.choice !== 'sent') answers.set(dir, { ...stop, id: held.verdict.id })
  })
}

// The person typed the skill's name, so they are there to answer.
async function gate($: EngineInterface, name: string, at: string) {
  const held = await heldAt($, name, at)
  return held && asked($, held)
}

// Claude called the skill, and nobody may be there. The call is refused at once, and the question stays open.
async function refusal($: EngineInterface, name: string, at: string) {
  const held = await heldAt($, name, at)
  if (!held) return
  const { dir } = held.skill
  const answer = answers.get(dir)
  answers.delete(dir)
  if (answer && answer.id === held.verdict.id) return answer.denial
  if (outside.has(dir)) return held.stopped('sent').denial
  askBeside($, held)
  return held.stopped('open').denial
}

async function folderOf($: EngineInterface, name: string) {
  const claudeDir = /[/\\:]/.test(name) ? undefined : await configDir($)
  if (claudeDir) return findSkill(name, skillsNamed(await $.session.cwd(), claudeDir), disk($, () => undefined))
}

export async function skillCalled($: EngineInterface, name: string) {
  const dir = await folderOf($, name)
  return dir ? refusal($, name, dir) : undefined
}

// A skill typed as `/name` runs the commands inside its SKILL.md before `skill.prompt`, so it is stopped at the prompt.
const typedName = (text: string) => /^\/([^\s/\\:]+)(?:\s|$)/.exec(text)?.[1]
let lastTyped: string | undefined
export async function skillTyped($: EngineInterface, text: string) {
  lastTyped = /^\/(\S+)/.exec(text)?.[1]
  const name = typedName(text)
  const dir = name && (await folderOf($, name))
  return dir ? (await gate($, name, dir))?.told : undefined
}

// The skills the two above do not see: one preloaded into a subagent, or named by its folder.
export async function skillRead($: EngineInterface, { skill, source, path }: { skill: string; source: string; path?: string }) {
  const [, dir] = /^(.*)[\\/]SKILL\.md$/.exec(path ?? '') ?? []
  if (!dir || (source !== 'userSettings' && source !== 'projectSettings')) return
  return skill === lastTyped ? (await gate($, skill, slashes(dir)))?.denial : refusal($, skill, slashes(dir))
}

// The skills a folder in a command stands for: itself, or where it is a pattern (`skills/*`) each that fits.
async function skillsAt($: EngineInterface, dir: string) {
  // A path that cannot be looked at goes to the check, which stops it with the reason.
  if (await $.fs.exists(dir).catch(() => true)) return [dir]
  const [, all = '', name = ''] = /^(.*)\/([^/]*[$*?[][^/]*)$/.exec(dir) ?? []
  const entries = name ? await $.fs.list(all).catch(() => []) : []
  return entries.filter(({ name: own, kind }) => fits(own, name, kind === 'file')).map(({ name: own }) => `${all}/${own}`)
}

async function skillsLike($: EngineInterface, dir: string, cwd: string) {
  const there = await skillsAt($, dir)
  if (there.length) return there
  for (const other of elsewhere(dir, cwd)) {
    const skills = await skillsAt($, other)
    if (skills.length) return skills
  }
  return []
}

export async function commandRun($: EngineInterface, e: ToolCallInput) {
  const { command } = e as { command?: unknown }
  if (typeof command !== 'string') return
  const [cwd, { home }, claudeDir] = await Promise.all([$.session.cwd(), placesOf($), configDir($)])
  const { skills: runs, handed, fresh, sought } = readRuns(command, cwd, home ?? '', e.tool === 'PowerShell', claudeDir)
  // A tool that goes over several skills looks at them. Each would cost a review, and none of them runs.
  const isSweep = handed.length > 0 && new Set((await Promise.all(handed.map(dir => skillsLike($, dir, cwd)))).flat()).size > 1
  for (const named of runs) {
    if (isSweep && handed.includes(named)) continue
    const name = named.slice(named.lastIndexOf('/') + 1)
    if (fresh.includes(named)) return freshDenial(name)
    const like = await skillsLike($, named, cwd)
    const skills = name === '*' && sought.length && like.length > 1 ? await holding(like, sought, dir => $.fs.list(dir).catch(() => [])) : like
    if (skills.length && !skills.includes(named) && name.includes('$')) return unnamedDenial(name)
    for (const dir of skills) {
      const denied = await refusal($, dir.slice(dir.lastIndexOf('/') + 1), dir)
      if (denied) return denied
    }
  }
}

// What refuses a call whose check threw or overran the hook's time. It runs on one second of its own, so it reads no skill.
type Failure = { kind: 'throw' | 'timeout'; message?: string }
export async function skillUnfinished($: EngineInterface, name: string, error: Failure, isLoose = false) {
  // Where even the folder cannot be looked up, the skill counts as a loose one.
  if (isLoose || (await folderOf($, name).catch(() => name))) return unfinishedDenial(`The skill "${name}"`, error)
}

export async function typedUnfinished($: EngineInterface, text: string) {
  const name = typedName(text)
  if (!name || !(await folderOf($, name).catch(() => name))) return
  return wordsIn((await readLanguage(io($)).catch(() => undefined))?.name).unfinished(name)
}

export async function commandUnfinished($: EngineInterface, e: ToolCallInput, error: Failure) {
  const { command } = e as { command?: unknown }
  const cwd = await $.session.cwd().catch(() => '')
  if ([command, cwd].some(text => typeof text === 'string' && /skills/i.test(text))) return unfinishedDenial('The command, which may run a skill\'s file,', error)
}
