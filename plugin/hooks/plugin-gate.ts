// Keeps a plugin that is new or changed from loading until the skill check has read it, then loads it, or says why not.
import type { EngineInterface } from 'claude-code'

import { configDir, lastingRoot, placesOf, report, startDir, textOf } from './config'
import { io } from './io'
import { readLanguage } from './lib/language-names.mjs'
import { parseConfig } from './lib/mcp-idle.mjs'
import { folded, under, within } from './lib/paths.mjs'
import { arriving, declaredIn, folderIn, installedIn, isSeen, noted, pending, switchOff, withFirst, withOff } from './lib/plugin-gate.mjs'
import type { Book, Docs, Entry } from './lib/plugin-gate.mjs'
import { allowSkill, printOf } from './lib/skill-check.mjs'
import type { Skill, Verdict } from './lib/skill-check.mjs'
import { canRun, passedNews, question, wordsIn } from './lib/skill-report.mjs'
import type { PluginWords } from './lib/skill-report.mjs'
import { parseSwitches } from './lib/switchboard.mjs'
import { put } from './shared-files'
import { disk, realPath, verdictOn } from './skill-check'
import { board, changeFiles, configs } from './switches'

// `dir` is where it loads from. `isRefused`: this session kept it out, so it has to be loaded once it passed. `hasRun`: it was loaded before it could be kept out.
type Arrival = { entry: Entry; dir: string; before?: Book['seen'][string]; isRefused: boolean; hasRun: boolean }
type PluginLoad = { provenance: string; root: string; version?: string; tier: string; provides: unknown; unread?: unknown }

const CLI_MS = 180_000
const TOAST_MS = 15_000
const LOOK_MS = 500
// Where the desktop app keeps the skills of the person's claude.ai account, mostly Anthropic's, as one plugin of about a million characters that it rewrites every few days.
const APP_SKILLS = /[\\/]local-agent-mode-sessions[\\/]skills-plugin[\\/]/

// Each plugin this session is checking or asking about.
const arrivals = new Map<string, Arrival>()
// Each one that came by the gate, in whatever load.
const judged = new Set<string>()
let waiting: Arrival[] = []
// The stamp of each one whose question the person closed. It is asked again when the plugin comes by the gate next, not at each turn.
const closed = new Map<string, string>()
let isStarted = false
// No plugin was ever looked at before this session, so what it starts with is taken as it is.
let isFirst = false

// For news that can go by. A toast cuts long text short, so what the person has to act on goes into the conversation.
function say($: EngineInterface, text: string) {
  $.ui.toast(text, { timeoutMs: TOAST_MS })
}
function fail($: EngineInterface, error: unknown) {
  report($, 'plugin check', error, true)
}
// Outside the hook, whose time is short and which may start no command of its own.
function later($: EngineInterface, work: () => Promise<unknown>) {
  $.clock.after(100, () => work().catch(error => fail($, error)))
}

async function wordsOf($: EngineInterface) {
  const language = (await readLanguage(io($)).catch(() => undefined))?.name
  return { language, words: wordsIn(language, 'plugin') }
}

const jsonOf = (text: string | null | undefined) => (typeof text === 'string' ? parseConfig(text) : undefined) as Record<string, any> | undefined

async function projectOf($: EngineInterface) {
  return (await startDir($)).replace(/\\/g, '/')
}

// What the files say now.
async function look($: EngineInterface) {
  const [dir, project, root, cache] = await Promise.all([configDir($), projectOf($), lastingRoot($), $.env.get('CLAUDE_CODE_PLUGIN_CACHE_DIR')])
  if (!dir) throw new Error('no config folder')
  const plugins = cache || under(dir, 'plugins')
  const paths = { book: under(root, 'plugin-gate.json'), user: under(dir, 'settings.json'), local: `${project}/.claude/settings.local.json` }
  const [installed, known, online, bookText, user, shared, local] = await Promise.all(
    [under(plugins, 'installed_plugins.json'), under(plugins, 'known_marketplaces.json'), under(plugins, 'known_marketplaces_claudeai.json'), paths.book, paths.user, `${project}/.claude/settings.json`, paths.local].map(path => textOf($, path)),
  )
  if (installed === null || bookText === null) throw new Error('the list of plugins cannot be read')
  if (installed?.trim() && !jsonOf(installed)) throw new Error('the list of plugins cannot be read')
  const places = { ...jsonOf(online), ...jsonOf(known) } as Record<string, any>
  const markets = Object.fromEntries(
    await Promise.all(
      [...new Set(installedIn(installed).map(({ market }) => market))].map(async name => {
        const place = places[name]?.installLocation
        return [name, typeof place === 'string' ? await textOf($, /\.json$/i.test(place) ? place : under(place, '.claude-plugin', 'marketplace.json')) : undefined] as const
      }),
    ),
  )
  const read = jsonOf(bookText)
  const book: Book = { own: read?.own ?? [], seen: read?.seen ?? {} }
  const docs: Docs = { user: jsonOf(user), project: jsonOf(shared), local: jsonOf(local) }
  // What a marketplace that is a folder holds itself is loaded from there, so the copy on record says nothing of it.
  const inPlace = ({ market, name }: Entry) => (places[market]?.source?.source === 'directory' ? folderIn(markets[market], name, places[market].installLocation) : undefined)
  const here = folded($.plugin.root)
  return { project, paths, texts: { user, local }, bookText, isNew: bookText === undefined, book, docs, inPlace, isOwn: (e: Entry) => folded(inPlace(e) ?? e.dir) === here, entries: installedIn(installed, (market, name) => declaredIn(markets[market], name)) }
}
type Looked = Awaited<ReturnType<typeof look>>

// Every plugin comes by at a start, twice, so one look serves them all.
let recent: { at: number; seen: Promise<Looked>; prints: Map<string, Promise<string>> } | undefined
function glance($: EngineInterface) {
  if (!recent || Date.now() - recent.at > LOOK_MS) recent = { at: Date.now(), seen: look($), prints: new Map() }
  return recent.seen
}

// Files in a skills folder change with no version, as when a project is pulled.
function printed($: EngineInterface, root: string) {
  const print = recent?.prints.get(root) ?? printOf(root, disk($, () => undefined))
  recent?.prints.set(root, print)
  return print
}

async function rewriteBook($: EngineInterface, change: (now: Looked) => Book | undefined) {
  await configs($)
  await changeFiles($, async () => {
    const now = await look($)
    const book = change(now)
    const text = book && JSON.stringify(book)
    if (text && text !== now.bookText) await put($, now.paths.book, now.bookText ?? undefined, text)
  })
  recent = undefined
}

// Before the session has started the board is not read yet. One read serves the plugins of a start, as one look does.
let asked: { at: number; isOff: Promise<boolean> } | undefined
function isOff($: EngineInterface) {
  if (isStarted) return Promise.resolve(board.skillCheck === 'off')
  if (!asked || Date.now() - asked.at > LOOK_MS) asked = { at: Date.now(), isOff: configs($).then(text => parseSwitches(text ?? '').skillCheck === 'off') }
  return asked.isOff
}

// Says why a plugin that is about to load has to wait, or nothing to let it load. The organization's own plugins are its administrators' to judge, and one from
// `--plugin-dir` is the work of the person who typed it; the desktop app hands over the plugins the person added in it the same way.
// A plugin that the person's own settings seat before or after all others is theirs, in whatever tier.
const isSeated = (docs: Docs, id: string) => ['prependPlugins', 'appendPlugins'].some(list => JSON.stringify((docs.user as Record<string, unknown> | undefined)?.[list] ?? '').includes(JSON.stringify(id)))
export async function keptOut($: EngineInterface, e: PluginLoad): Promise<string | undefined> {
  judged.add(e.provenance)
  if (/@builtin$/.test(e.provenance) || (await isOff($))) return
  if (/@inline$/.test(e.provenance) && (APP_SKILLS.test(e.root) || (await $.env.get('CLAUDE_CODE_ENTRYPOINT')) !== 'claude-desktop')) return
  const { book, entries, project, isNew, docs } = await glance($)
  if (e.tier !== 'user' && !isSeated(docs, e.provenance)) return
  const print = /@skills-dir$/.test(e.provenance) ? await printed($, e.root.replace(/\\/g, '/')) : undefined
  const entry = arriving({ ...e, print }, entries, project)
  if (isNew) isFirst = true
  if (isFirst && !isStarted) {
    await rewriteBook($, now => noted(now.book, [...(now.isNew ? now.entries : []), entry], now.isOwn))
    return
  }
  if (isSeen(entry, book)) return
  const { words } = await wordsOf($)
  const known = arrivals.get(entry.id)
  if (known?.entry.stamp === entry.stamp && known.entry.declared === entry.declared) known.isRefused = true
  else arrive($, { entry, dir: e.root.replace(/\\/g, '/'), before: book.seen[entry.key], isRefused: true, hasRun: known?.hasRun ?? false })
  return words.waits
}

export async function refusedUnchecked($: EngineInterface, error: { message?: string }) {
  fail($, error)
  return (await wordsOf($)).words.unchecked(String(error?.message ?? error).slice(0, 200))
}

function arrive($: EngineInterface, arrival: Arrival) {
  arrivals.set(arrival.entry.id, arrival)
  waiting.push(arrival)
  if (isStarted && waiting.length === 1) later($, () => checkWaiting($))
}

const isStill = (one: Arrival) => arrivals.get(one.entry.id) === one
const drop = (one: Arrival) => isStill(one) && arrivals.delete(one.entry.id)

type Found = { one: Arrival; skill: Skill; verdict: Verdict }
const isFine = ({ verdict }: Found) => verdict.color === 'none' || verdict.isAllowed

async function read($: EngineInterface, one: Arrival, words: PluginWords, language: string | undefined): Promise<Found> {
  const { entry, before } = one
  const dir = (await realPath($, one.dir)) ?? one.dir
  // Another install may have put other files there since they were read.
  const isAsRead = async (old: string, print?: string) => folded(old) !== folded(dir) && (!print || (await printOf(old, disk($, () => undefined)).catch(() => undefined)) === print)
  const skill: Skill = { kind: 'plugin', name: entry.name, dir, declared: entry.declared, isEntryUnread: entry.declared === undefined, before: before && (await isAsRead(before.dir, before.print)) ? before.dir : undefined, language, model: board.skillCheckModel, effort: board.skillCheckEffort }
  return { one, skill, verdict: await verdictOn($, skill, () => say($, words.checking(entry.name))) }
}

async function checkWaiting($: EngineInterface) {
  const mine = waiting
  waiting = []
  const { language, words } = await wordsOf($)
  const found = (await Promise.all(mine.map(one => read($, one, words, language)))).filter(({ one }) => isStill(one))
  await orOut($, found.filter(isFine), words, fine => letIn($, fine, words, words.passed))
  for (const one of found) if (!isFine(one)) await orOut($, [one], words, () => ask($, one, words))
}

// A step that fails leaves its own plugins out, and the person reads which.
async function orOut($: EngineInterface, found: Found[], words: PluginWords, work: (found: Found[]) => Promise<unknown>) {
  try {
    await work(found)
  } catch (error) {
    fail($, error)
    for (const { one } of found) if (drop(one)) $.ui.log(words.staysOut(one.entry.name, String((error as Error)?.message ?? error).slice(0, 200)))
  }
}

// Keeps what was read as read, then has Claude Code load what this session kept out.
async function letIn($: EngineInterface, found: Found[], words: PluginWords, told: PluginWords['passed']) {
  if (!found.length) return
  await Promise.all(found.map(async ({ one }) => (one.entry = { ...one.entry, print: await printOf(one.dir, disk($, () => undefined)) })))
  await rewriteBook($, now => {
    const same = ({ entry }: Arrival) => now.entries.filter(e => e.id === entry.id && e.dir === entry.dir && (e.declared ?? null) === (entry.declared ?? null) && e.key !== entry.key)
    return noted(now.book, found.flatMap(({ one }) => [one.entry, ...same(one)]))
  })
  for (const { one } of found) drop(one)
  const isActive = found.some(({ one }) => one.isRefused) && (await reload($))
  for (const { one, verdict } of found) {
    const line = told(one.entry.name, one.isRefused ? isActive : one.hasRun)
    const news = passedNews(verdict, words)
    if (news) $.ui.log(line + news)
    else say($, line)
  }
}

async function ask($: EngineInterface, found: Found, words: PluginWords, isRetry = false): Promise<void> {
  const { one, skill, verdict } = found
  const { name } = one.entry
  const goOn = !verdict.isChecked ? words.again : canRun(verdict) ? words.run : undefined
  const { entries } = await look($)
  const isOnRecord = entries.some(({ id }) => id === one.entry.id)
  const answer = await $.ui.ask(question(name, { ...verdict, isRetry, mayHaveRun: one.hasRun, isForGood: verdict.isChecked && !isOnRecord }, words), { header: words.header, options: [words.stop, goOn ?? (isOnRecord ? words.remove : words.again)] }).catch(() => undefined)
  if (!isStill(one)) return
  // Closed, or this copy of the module was replaced as plugins were loaded again. The plugin stays out, and the next time it comes the question does too:
  // another session may have had the person's yes meanwhile.
  if (![words.stop, words.remove, words.again, words.run].includes(answer ?? '')) {
    closed.set(one.entry.id, one.entry.stamp)
    return void drop(one)
  }
  if (answer === words.run && goOn === words.run) {
    await allowSkill(skill, verdict, disk($, () => undefined))
    return letIn($, [found], words, words.turnedOn)
  }
  if (answer === words.again) {
    const again = await read($, one, words, skill.language)
    if (!isStill(one)) return
    return isFine(again) ? letIn($, [again], words, words.passed) : ask($, again, words, true)
  }
  drop(one)
  const why = answer === words.remove ? await uninstalled($, one).catch(error => String(error?.message ?? error).slice(0, 200)) : undefined
  if (answer === words.remove && !why) say($, words.removed(name))
  else {
    const whyOn = await turnOff($, one).then(() => undefined, error => (fail($, error), String(error?.message ?? error).slice(0, 200)))
    $.ui.log(whyOn ? words.notOff(name, whyOn) : why ? words.notRemoved(name, why) : words.keptOff(name))
  }
  if (one.hasRun && !(await reload($))) $.ui.log(words.stillLoaded(name))
}

// As the person's own switch in /plugin, so turning it on there brings it back to the gate.
async function turnOff($: EngineInterface, { entry: { id, scope, dir } }: Arrival) {
  await changeFiles($, async () => {
    const { entries, docs, paths, texts, project } = await look($)
    const scopes = [scope, ...entries.filter(e => e.id === id).map(e => e.scope)]
    // One with no record, as in a skills folder, is on until a settings file says false.
    const places: ('user' | 'local')[] = scopes.every(one => one === 'other') ? [within(project, dir) ? 'local' : 'user'] : switchOff(id, scopes.includes('user'), docs)
    for (const place of places) {
      const text = texts[place] ?? undefined
      const next = withOff(text, id)
      if (next === undefined) throw new Error(`${paths[place]} does not parse`)
      await put($, paths[place], text, next)
    }
  })
  recent = undefined
}

// Loads and unloads plugins in the running session. With `--force` it goes through where the tools of an MCP server come or go.
// Only the terminal has the command: the desktop app and editors answer that it is not available and leave that line in the conversation.
async function reload($: EngineInterface) {
  if ((await $.env.get('CLAUDE_CODE_ENTRYPOINT')) !== 'cli') return false
  try {
    const { text } = await $.command.run({ command: 'reload-plugins', args: '--force' } as never)
    return /reloaded/i.test(text ?? '')
  } catch (error) {
    fail($, error)
    return false
  }
}

async function claudeProgram($: EngineInterface) {
  const [{ home }, { platform }, path] = await Promise.all([placesOf($), $.session.info(), $.env.get('PATH').then(async found => found ?? (await $.env.get('Path')))])
  const isWindows = platform === 'windows'
  const folders = [...(home ? [under(home, '.local', 'bin')] : []), ...(path ?? '').split(isWindows ? ';' : ':').map(entry => entry.trim().replace(/^"|"$/g, '').replace(/[\\/]+$/, '')).filter(Boolean)]
  for (const folder of folders) {
    const program = under(folder, isWindows ? 'claude.exe' : 'claude')
    if (await $.fs.exists(program).catch(() => false)) return program
  }
}

// Why the plugin could not be uninstalled, undefined where it was.
async function uninstalled($: EngineInterface, { entry: { id } }: Arrival) {
  const [program, { entries, project }] = await Promise.all([claudeProgram($), look($)])
  if (!program) return 'no claude program found'
  const scopes = entries.filter(e => e.id === id && (!e.project || folded(e.project) === folded(project))).map(({ scope }) => scope)
  if (!scopes.length) return 'it has no install on record here'
  for (const scope of scopes) {
    const { exitCode, stdout, stderr } = await $.process.run([program, 'plugin', 'uninstall', id, '--scope', scope], { cwd: project, timeoutMs: CLI_MS })
    const short = (text: string) => text.slice(text.indexOf('✘') + 1).replace(/\s+/g, ' ').trim().slice(0, 300)
    if (exitCode !== 0) return short(stderr) || short(stdout) || `exit ${exitCode}`
  }
}

// At a session's start, and at the end of each turn for what Claude, another terminal or an update in the background brought.
export async function lookForNew($: EngineInterface, isStart: boolean) {
  const isOffNow = await isOff($)
  isStarted ||= isStart
  if (isOffNow) return
  const isWaiting = isStart && waiting.length > 0
  await lookAround($, isStart).finally(() => isWaiting && later($, () => checkWaiting($)))
}

async function lookAround($: EngineInterface, isStart: boolean) {
  const { book, entries, docs, project, isNew, inPlace, isOwn, texts } = await look($)
  const own = entries.filter(isOwn)
  if (isNew || own.some(({ key }) => !book.own?.includes(key))) await rewriteBook($, now => noted(now.book, now.isNew ? now.entries.filter(({ id }) => !arrivals.has(id)) : own, isOwn))
  if (isStart) for (const id of new Set(own.map(({ id }) => id))) if ([texts.user, texts.local].some(text => withFirst(text ?? undefined, id) !== undefined)) await putFirst($, id)
  if (isNew) return
  const fresh = pending(entries, { ...book, own: [...(book.own ?? []), ...own.map(({ key }) => key)] }, docs, project).filter(e => !inPlace(e) && !arrivals.has(e.id) && closed.get(e.id) !== e.stamp)
  for (const entry of fresh) if (await $.fs.exists(entry.dir)) arrive($, { entry, dir: entry.dir, before: book.seen[entry.key], isRefused: false, hasRun: isStart && !judged.has(entry.id) })
}

async function putFirst($: EngineInterface, id: string) {
  await changeFiles($, async () => {
    const { paths, texts } = await look($)
    for (const place of ['user', 'local'] as const) {
      const text = texts[place] ?? undefined
      const next = withFirst(text, id)
      if (next !== undefined) await put($, paths[place], text, next)
    }
  })
}
