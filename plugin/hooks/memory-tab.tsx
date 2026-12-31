// The sidebar's Memory tab: what empstack's memory holds, by project and topic, what every session is told, and what this one was given.
// It is read when the tab is drawn, never for the model. A project's files are read once it is opened, and only what is open is drawn.
import type { EngineInterface } from 'claude-code'

import { openFile, report } from './config'
import { sizeText } from './lib/context-card.mjs'
import { RULES, factsIn, fitsStart, isOnPerson, sizeOf } from './lib/memory.mjs'
import type { Fact, Place } from './lib/memory.mjs'
import { folded, parent, under } from './lib/paths.mjs'
import { checkTimes } from './lib/memory-check.mjs'
import { answered, offeredNow } from './lib/memory-unneeded.mjs'
import type { Unneeded } from './lib/memory-unneeded.mjs'
import { changeMemory, files, placeOf, rereads, whereItIs } from './memory'
import { checkDaysNow, checkNow, checking } from './memory-check'
import { usedNow } from './memory-used'
import type { Labels } from './panel'

type Topic = { topic: string; facts: Fact[] }
type Project = { name: string; folder: string; count: number }
type Held = { isOn: boolean; isWhole: boolean; project: Topic[]; person: Topic[]; rules: Fact[]; byPath: Map<string, Fact>; others: Project[]; offered: (Unneeded & { fact: string; path: string })[]; check: { days: number; done?: number; next?: number } }

const PAGE = 50
// The facts all lists draw together: Claude Code draws a pane only up to 100,000 characters, its keys included.
const ROWS = 150
// Of a fact written by hand, which can be of any length.
const LINE = 200
// Under one hold of the lock, which others take for a dead session's after 10 s.
const ANSWERS = 50
const DEFAULT_OPEN = ['offered', 'used', 'project']
const HEAD = 'suggestion'
const FAILED = 'error'
const USED = { mark: '✓ ', color: 'success' }
const RULE = { mark: '◆ ', color: HEAD }

let open = new Set<string>(DEFAULT_OPEN)
export const memoryView = () => [...open]
export const showMemory = (view: readonly string[] = DEFAULT_OPEN) => { open = new Set(view) }

let held: Held | undefined
let failure: string | undefined
// The other projects that were opened, by folder: their topics, or why they could not be read. One that is being read has neither yet.
const read = new Map<string, Topic[] | string | undefined>()
// How far each long list is drawn.
const shown = new Map<string, number>()
// The next press on `delete all` deletes.
let isSure = false
let isLoading = false
let isStale = true
let loadedAt = -1
export const reloadMemory = () => { isStale = true }

function byTopic(facts: Fact[]): Topic[] {
  const topics = new Map<string, Fact[]>()
  for (const fact of facts) topics.set(fact.topic, [...(topics.get(fact.topic) ?? []), fact])
  return [...topics].map(([topic, facts]) => ({ topic, facts })).sort((a, b) => (a.topic < b.topic ? -1 : 1))
}
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))
const countOf = (topics: Topic[]) => topics.reduce((sum, { facts }) => sum + facts.length, 0)

// Counted by its listing alone.
async function othersOf($: EngineInterface, { folder, person }: Place): Promise<Project[]> {
  const base = parent(folder)
  if (!(await $.fs.exists(base))) return []
  const own = new Set([folder, person].map(folded))
  const folders = (await $.fs.list(base)).filter(({ name, kind }: { name: string; kind: string }) => kind === 'dir' && !own.has(folded(under(base, name))))
  const counted: Project[] = await Promise.all(folders.map(async ({ name }: { name: string }) => ({ name, folder: under(base, name), count: (await $.fs.list(under(base, name))).filter((file: { name: string }) => file.name.endsWith('.md')).length })))
  // A folder is named after its project and a hash, which only tells two of one name apart.
  const called = (name: string) => name.replace(/-[0-9a-f]{10}$/, '')
  return counted
    .filter(({ count }) => count > 0)
    .map(one => ({ ...one, name: counted.some(other => other !== one && called(other.name) === called(one.name)) ? one.name : called(one.name) }))
    .sort((a, b) => (a.name < b.name ? -1 : 1))
}
async function topicsIn($: EngineInterface, folder: string): Promise<Topic[] | string> {
  try {
    return byTopic(await factsIn({ folder, replaced: '', roots: [], isWindows: false }, files($)))
  } catch (error) {
    report($, 'memory tab', error)
    return messageOf(error)
  }
}

async function load($: EngineInterface) {
  isLoading = true
  isStale = false
  loadedAt = rereads
  try {
    const [on, place] = await Promise.all([placeOf($), whereItIs($)])
    if (!place) throw new Error('no config folder')
    const days = await checkDaysNow($)
    const [facts, others, offered, times] = await Promise.all([factsIn(place, files($)), othersOf($, place), offeredNow(place, files($)), checkTimes(place, files($), days)])
    for (const folder of read.keys()) read.set(folder, await topicsIn($, folder))
    held = {
      isOn: on !== undefined,
      isWhole: fitsStart(facts),
      project: byTopic(facts.filter(fact => !isOnPerson(fact, place))),
      person: byTopic(facts.filter(fact => isOnPerson(fact, place))),
      rules: facts.filter(({ isAlways }) => isAlways),
      byPath: new Map(facts.map(fact => [fact.path, fact])),
      others,
      offered,
      check: { days, ...times },
    }
    failure = undefined
  } catch (error) {
    failure = messageOf(error)
    report($, 'memory tab', error)
  } finally {
    isLoading = false
    $.ui.invalidate('ui.render')
  }
}

async function answer($: EngineInterface, subjects: string[], isDelete: boolean) {
  isSure = false
  const place = await whereItIs($)
  if (!place) return
  for (let at = 0; at < subjects.length; at += ANSWERS) await changeMemory($, place, async () => answered(subjects.slice(at, at + ANSWERS), isDelete, place, files($), new Date(await $.clock.now())))
}

function readOther($: EngineInterface, folder: string) {
  read.set(folder, undefined)
  void topicsIn($, folder).then(topics => {
    read.set(folder, topics)
    $.ui.invalidate('ui.render')
  })
}

async function openFact($: EngineInterface, path: string, labels: Labels) {
  if (await $.fs.exists(path)) return openFile($, path)
  $.ui.toast(labels.memoryGone)
  reloadMemory()
  $.ui.invalidate('ui.render')
}

type Kit = { Box: any; Text: any; Button: any; tipped: (key: string | undefined, indent: number, ...items: unknown[]) => any; card: (text: string, indent: number, hover: { display: 'flex' }) => any }
export async function memoryPane($: EngineInterface, { Box, Text, Button, tipped, card }: Kit, labels: Labels) {
  if (!isLoading && (isStale || loadedAt !== rereads)) void load($)
  const used = held?.isOn ? await usedNow($).catch(error => void report($, 'memory: used', error)) : undefined
  const line = (key: string, text: unknown, onPress: () => void, indent = 0) => (
    <Box key={`row:${key}`} paddingLeft={indent}>
      <Button key={`memory:${key}`} plain hover={{ underline: true }} onPress={onPress}>{text}</Button>
    </Box>
  )
  const marked = ({ mark, color }: typeof USED) => <Text color={color}>{mark}</Text>
  const header = (key: string, title: string, count: string, indent = 0, mark?: typeof USED, usedHere = 0) =>
    line(key, (
      <Text wrap="truncate" bold={indent === 0}>
        {`${open.has(key) ? '∨' : '>'} `}
        {mark && marked(mark)}
        {title}
        <Text dimColor>{`  ${count}`}</Text>
        {usedHere > 0 && <Text color={USED.color}>{`  ${USED.mark}${usedHere}`}</Text>}
      </Text>
    ), () => {
      if (!open.delete(key)) open.add(key)
      $.ui.invalidate('ui.render')
    }, indent)
  let left = ROWS
  const rows = (list: string, facts: Fact[], indent: number) => {
    const wanted = Math.min(facts.length, shown.get(list) ?? PAGE)
    const most = Math.min(wanted, left)
    left -= most
    return [
      ...facts.slice(0, most).map(({ name, fact, path, isAlways }) => [(fact || name).slice(0, LINE), path, isAlways] as const).map(([text, path, isAlways]) => (
        <Box key={`fact:${list}:${path}`} flexDirection="column">
          {line(`${list}:${path}`, (
            <Text wrap="truncate">
              {isAlways && marked(RULE)}
              {used?.has(path) && marked(USED)}
              {!isAlways && !used?.has(path) && '  '}
              {text}
            </Text>
          ), () => void openFact($, path, labels).catch(error => report($, 'memory tab: open', error)), indent)}
          {card(text, indent + 2, { display: 'flex' })}
        </Box>
      )),
      most < wanted && <Box key={`full:${list}`} paddingLeft={indent}><Text dimColor wrap="wrap">{`  ${labels.memoryFull}`}</Text></Box>,
      most === wanted && facts.length > most && line(`more:${list}`, <Text dimColor>{`  ${labels.restOf.replace('{n}', String(facts.length - most))}`}</Text>, () => {
        shown.set(list, most + PAGE)
        $.ui.invalidate('ui.render')
      }, indent),
    ]
  }
  const count = (n: number) => `${n}${labels.unit}`
  const topics = (list: string, some: Topic[], indent: number) =>
    some.map(({ topic, facts }) => {
      const key = `${list}/${topic}`
      return [header(key, topic || labels.noTopic, count(facts.length), indent, undefined, used?.size ? facts.filter(({ path }) => used.has(path)).length : 0), open.has(key) && rows(key, facts, indent + 2)]
    })
  const section = (key: string, title: string, total: string, body: () => unknown, mark?: typeof USED, tip?: string) => (
    <Box key={`memory-section:${key}`} flexDirection="column" marginBottom={1}>
      {tipped(tip, 2, header(key, title, total, 0, mark))}
      {open.has(key) && body()}
    </Box>
  )
  const project = ({ name, folder, count: n }: Project) => {
    const key = `other:${folder}`
    const isOpen = open.has(key)
    if (isOpen && !read.has(folder)) readOther($, folder)
    const some = read.get(folder)
    return [
      header(key, name, count(Array.isArray(some) ? countOf(some) : n), 2),
      isOpen && (Array.isArray(some) ? topics(key, some, 4) : <Box key={`reading:${folder}`} paddingLeft={6}><Text color={some && FAILED} dimColor={!some} wrap="wrap">{some ? `${labels.memoryFailed} ${some}` : labels.memoryReading}</Text></Box>),
    ]
  }
  const press = (key: string, text: string, does: () => Promise<unknown> | void) => (
    <Button key={`memory:${key}`} plain hover={{ underline: true }} onPress={() => void Promise.resolve(does()).catch(error => report($, `memory tab: ${key}`, error))}><Text color={HEAD}>{`[${text}]`}</Text></Button>
  )
  const offers = () => {
    const all = held!.offered
    const some = all.slice(0, Math.min(shown.get('offered') ?? PAGE, left))
    left -= some.length
    return [
      <Box key="offered-all" paddingLeft={2} marginBottom={1}>
        {press('delete-all', isSure ? labels.memoryDeleteSure.replace('{n}', String(all.length)) : labels.memoryDeleteAll, () => {
          if (isSure) return answer($, all.map(({ subject }) => subject), true)
          isSure = true
          $.ui.invalidate('ui.render')
        })}
      </Box>,
      ...some.map(({ subject, why, fact, path }) => (
        <Box key={`offered:${path}`} flexDirection="column" paddingLeft={2} marginBottom={1}>
          <Button key={`memory:offered:${path}`} plain hover={{ underline: true }} onPress={() => void openFact($, path, labels).catch(error => report($, 'memory tab: open', error))}><Text wrap="wrap">{(fact || subject).slice(0, LINE)}</Text></Button>
          <Text dimColor wrap="wrap">{why.slice(0, LINE)}</Text>
          <Box flexDirection="row" gap={1}>
            {press(`delete:${subject}`, labels.memoryDelete, () => answer($, [subject], true))}
            {press(`keep:${subject}`, labels.memoryKeep, () => answer($, [subject], false))}
          </Box>
        </Box>
      )),
      all.length > some.length && line('more:offered', <Text dimColor>{labels.restOf.replace('{n}', String(all.length - some.length))}</Text>, () => {
        shown.set('offered', some.length + PAGE)
        $.ui.invalidate('ui.render')
      }, 2),
    ]
  }
  const day = (at: number) => new Date(at).toLocaleDateString(labels.locale, { month: 'short', day: 'numeric' })
  const checkLine = ({ days, done, next }: Held['check'], now: number) => {
    const { isSearching, isWaiting, isComparing } = checking()
    const last = done === undefined ? labels.memoryNever : labels.memoryLastCheck.replace('{at}', day(done))
    const coming = !days ? labels.memoryNoCheck : next === undefined ? '' : next <= now ? labels.memoryNextStart : labels.memoryNextCheck.replace('{at}', day(next))
    return (
      <Box key="memory-check" flexDirection="column" marginBottom={1}>
        <Box flexDirection="row" flexWrap="wrap" gap={1}>
          <Text dimColor wrap="wrap">{[last, coming].filter(Boolean).join(' · ')}</Text>
          {!isSearching && !isWaiting && !isComparing && tipped('switch/memory check', 0, press('check-now', labels.memoryCheckNow, () => checkNow($)))}
        </Box>
        {isSearching && <Text key="searching" dimColor>{labels.memorySearching}</Text>}
        {isComparing && <Text key="comparing" dimColor>{labels.memoryComparing}</Text>}
        {isWaiting && <Text key="waiting" dimColor wrap="wrap">{labels.memoryCompares}</Text>}
      </Box>
    )
  }
  const now: number = await $.clock.now()
  // The latest first.
  const given = held ? [...(used ?? [])].reverse().flatMap(path => held!.byPath.get(path) ?? []) : []
  return (
    <Box flexDirection="column">
      {failure !== undefined && <Text key="memory-failed" color={FAILED} wrap="wrap">{`${labels.memoryFailed} ${failure}`}</Text>}
      {!held && failure === undefined && <Text key="memory-reading" dimColor>{labels.memoryReading}</Text>}
      {held && [
        !held.isOn && <Box key="memory-off" marginBottom={1}><Text dimColor wrap="wrap">{labels.memoryOff}</Text></Box>,
        held.isOn && checkLine(held.check, now),
        held.offered.length > 0 && section('offered', labels.memoryUnneeded, count(held.offered.length), offers),
        held.isOn && section('used', labels.memoryUsed, count(given.length), () => rows('used', given, 2), USED, 'ui/memory used'),
        held.isOn && section('rules', labels.memoryRules, `${count(held.rules.length)} · ${sizeText(sizeOf(held.rules))} / ${sizeText(RULES)}${labels.chars}`, () => rows('rules', held!.rules, 2), RULE, 'ui/memory rules'),
        held.isOn && held.isWhole && held.byPath.size > 0 && <Box key="memory-whole" marginBottom={1}><Text dimColor wrap="wrap">{labels.memoryWhole}</Text></Box>,
        section('project', labels.memoryProject, count(countOf(held.project)), () => topics('project', held!.project, 2)),
        section('person', labels.memoryPerson, count(countOf(held.person)), () => topics('person', held!.person, 2)),
        section('others', labels.memoryOthers, labels.memoryProjects.replace('{n}', String(held.others.length)).replace('{m}', String(held.others.reduce((sum, one) => sum + one.count, 0))), () => held!.others.map(project)),
      ]}
    </Box>
  )
}
