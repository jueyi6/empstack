// `memory`: where empstack's memory of the project is, what a session is told of it at its start, and the watch over changes to its files.
import type { EngineInterface, ToolCallInput } from 'claude-code'

import { placesOf, readOr, report, startDir, switchesFile } from './config'
import { autoMemoryOn, io } from './io'
import { memoryFolder } from './lib/entry.mjs'
import { agentNote, asInProject, changedBy, docsIn, faultsOf, indexNote, isOldFact, isToldNothing, namedBy, noteProject, projectMemory, refusal, topicsFrom, withBlocks } from './lib/memory.mjs'
import type { Doc, Place } from './lib/memory.mjs'
import { folded, parent, under, within } from './lib/paths.mjs'
import { parseSwitches } from './lib/switchboard.mjs'
import { noteUsed } from './memory-used'
import { changing, put } from './shared-files'
import { labels } from './switches'

// Read once: a switch turned during the session holds from the next one.
let opened: Promise<Place | undefined> | undefined
export function placeOf($: EngineInterface) {
  const read = (opened ??= find($))
  return read.catch(error => {
    if (opened === read) opened = undefined
    throw error
  })
}
async function find($: EngineInterface): Promise<Place | undefined> {
  if (parseSwitches((await readOr($, await switchesFile($))) ?? '').memory !== 'on') return undefined
  const place = await whereItIs($)
  if (place) $.clock.after(0, () => noted($, place))
  return place
}
// Beside the work, since a long history takes git a while.
let isNoted = false
async function noted($: EngineInterface, place: Place) {
  try {
    if (place.movedFrom) $.ui.log(labels.memoryMoved.replace('{path}', () => place.movedFrom!))
    await noteProject(place, io($))
    isNoted = await $.fs.exists(place.folder)
  } catch (error) {
    report($, 'memory: where the project is', error)
  }
}
// The files stay there with the memory off.
export async function whereItIs($: EngineInterface): Promise<Place | undefined> {
  const [{ home }, place] = await Promise.all([placesOf($), startDir($).then(dir => projectMemory(dir, io($)))])
  return place && { ...place, home }
}

// `io.list` answers nothing for a folder it cannot read, which here would pass for an empty memory.
function files($: EngineInterface) {
  return {
    ...io($),
    list: (path: string) => $.fs.list(path).then((entries: { name: string; mtimeMs: number }[]) => entries.map(({ name, mtimeMs }) => ({ name, mtime: mtimeMs }))),
  }
}
export function docsOf($: EngineInterface, place: { folder: string; person?: string }): Promise<Doc[]> {
  return docsIn(place, files($))
}

// The project's folder, the person's, and those of other projects that the paths lie in.
function foldersOf({ folder, person }: Place, root: string, paths: string[]) {
  const names = paths.filter(path => within(root, path)).map(path => folded(path).slice(folded(root).length + 1).split('/')[0]!)
  return [...new Map([folder, person, ...names.filter(name => !/^\.|\.md$/.test(name)).map(name => under(root, name))].map(one => [folded(one), one])).values()]
}
function filesAt($: EngineInterface, paths: string[]) {
  const own = io($)
  return Promise.all(paths.map(async path => ({ path, text: await own.read(path) })))
}
async function docsInAll($: EngineInterface, folders: string[]) {
  return (await Promise.all(folders.map(folder => docsOf($, { folder })))).flat()
}

const nameOf = (path: string) => /[^\\/]*$/.exec(path)![0]
// By the folder a file lies in, so that two projects' files of one name stay apart.
const keptIn = (place: Place, path: string) => under(parent(place.replaced), nameOf(parent(path)))

// Facts from before topics had files. Each is kept in `memory-replaced` first, and none is taken away before all topics are written, so a stop halfway loses nothing and the next run adds only what is missing.
async function convert($: EngineInterface, place: Place) {
  const own = files($)
  await changing($, under(parent(place.folder), '.lock'), async () => {
    for (const folder of [place.folder, place.person]) {
      const docs = await docsOf($, { folder })
      const old = docs.filter(({ text }) => isOldFact(text))
      if (!old.length) continue
      await Promise.all(old.map(({ path, text }) => own.replace(under(keptIn(place, path), 'facts', nameOf(path)), text)))
      const written = new Set<string>()
      // The rules last: an old fact can lie in `rules.md`, and by then its own topic holds it.
      for (const [name, blocks] of [...topicsFrom(old, old.map(doc => doc.name))].sort(([a], [b]) => Number(a === 'rules') - Number(b === 'rules'))) {
        const there = docs.find(doc => doc.name.toLowerCase() === name)
        const path = there?.path ?? under(folder, `${name}.md`)
        const text = withBlocks(name, there && !isOldFact(there.text) ? there.text : undefined, blocks)
        if (text !== there?.text) await put($, path, there?.text, text)
        written.add(path)
      }
      await Promise.all(old.filter(({ path }) => !written.has(path)).map(({ path }) => own.remove(path)))
    }
  })
}

// Where Claude Code kept its own notes of the project, while this memory is still empty.
async function olderNotes($: EngineInterface): Promise<string> {
  const [{ transcriptPath }, dir, isOn] = await Promise.all([$.session.info(), startDir($), autoMemoryOn($)])
  const folder = !isOn && transcriptPath ? await memoryFolder(transcriptPath, dir, io($)) : undefined
  return folder && (await $.fs.exists(under(folder, 'MEMORY.md'))) ? ` Claude Code's older notes are in \`${folder}\`, with \`MEMORY.md\` as their list: when your work touches one, move what still holds into this memory.` : ''
}

// Claude Code runs the hook for a subagent too, when that one compacts. Undefined with the memory off.
export async function memoryIndex($: EngineInterface, { agent_id, agent_type = '' }: { agent_id?: string; agent_type?: string }): Promise<string | undefined> {
  try {
    const place = await placeOf($)
    if (!place) return undefined
    if (agent_id !== undefined) return ` ${(await memoryForAgent($, agent_type)) ?? ''}`.trimEnd()
    let docs = await docsOf($, place)
    if (docs.some(({ text }) => isOldFact(text))) {
      await convert($, place).catch(error => report($, 'memory: older facts', error, true))
      docs = await docsOf($, place)
    }
    return indexNote(docs, place) + (docs.length ? '' : await olderNotes($).catch(() => ''))
  } catch (error) {
    report($, 'memory', error, true)
    return ` empstack's memory of this project could not be read (${(error as Error)?.message ?? error}). Tell the person at once, since you work without it.`
  }
}
export async function memoryForAgent($: EngineInterface, type: string): Promise<string | undefined> {
  const place = isToldNothing(type) ? undefined : await placeOf($)
  return place && agentNote(await docsOf($, place), place)
}

// Goes up with each change, for the sidebar to know that what it shows is old.
export let changes = 0
type Watch = { deny: string; after?: undefined } | { deny?: undefined; after: () => Promise<string> }
/** Refuses a change of the memory that may not be made; otherwise keeps what the files held and says afterwards what is wrong with them. */
export async function watched($: EngineInterface, e: ToolCallInput): Promise<Watch | undefined> {
  const place = await placeOf($)
  if (!place) return undefined
  const input = e as ToolCallInput & Record<string, unknown>
  const cwd = await $.session.cwd()
  const root = parent(place.folder)
  const call = { tool_name: e.tool, tool_input: input, cwd }
  const targets = changedBy(call, root, place)
  const named = namedBy(call, root, place).filter(path => path.endsWith('.md'))
  if (!targets.length) {
    if (named.length) noteUsed($, named)
    return undefined
  }
  if (input.agentId !== undefined) return { deny: '[empstack] Only the main conversation changes the memory: say in your report what it should hold.' }
  const deny = refusal(input)
  if (deny) return { deny }
  const own = io($)
  const sid = await $.session.id()
  // A command can name a folder or a pattern, so before one all of the memory is kept, and that of another project it names.
  const isEdit = typeof input.file_path === 'string'
  const folders = foldersOf(place, root, targets)
  const before = isEdit ? await filesAt($, targets) : await docsInAll($, folders)
  await Promise.all(before.map(async ({ path, text }) => {
    const kept = under(keptIn(place, path), sid, nameOf(path))
    if (text !== undefined && !(await own.exists(kept))) await own.replace(kept, text)
  }))
  return {
    after: async () => {
      changes++
      $.ui.invalidate('ui.render')
      if (!isNoted) $.clock.after(0, () => noted($, { ...place, movedFrom: undefined }))
      const were = new Map(before.map(({ path, text }) => [path, text]))
      const now = isEdit ? await filesAt($, targets) : await docsInAll($, folders)
      const changed = now.filter(({ path, text }) => path.endsWith('.md') && text !== undefined && text !== were.get(path))
      noteUsed($, changed.map(({ path }) => path))
      return changed.map(({ path, text }) => faultsOf(path, text!)).filter(Boolean).join('\n')
    },
  }
}

// The session-start note sends the model to these files, and to keep them is its own work, so neither asks for a yes.
export async function readsMemory($: EngineInterface, tool: string, input: unknown) {
  const place = await placeOf($)
  const asked = place && asInProject(tool, input as Record<string, unknown>, place, await $.session.cwd())
  return asked !== undefined && (await $.tool.check({ tool, input: asked })).decision === 'allow'
}
export async function editsMemory($: EngineInterface, tool: string, input: unknown) {
  const place = await placeOf($)
  if (!place) return false
  const [path] = changedBy({ tool_name: tool, tool_input: input as Record<string, unknown>, cwd: await $.session.cwd() }, parent(place.folder), place)
  return path !== undefined && path.endsWith('.md') && [place.folder, place.person].some(folder => within(folder, path))
}
