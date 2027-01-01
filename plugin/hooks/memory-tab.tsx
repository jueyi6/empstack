// The sidebar's Memory tab: the files of the memory, each with its size, a press opens one.
import type { EngineInterface } from 'claude-code'

import { openFile, report } from './config'
import { sizeText } from './lib/context-card.mjs'
import { bodyOf, tokensOf } from './lib/memory.mjs'
import type { Doc, Place } from './lib/memory.mjs'
import { folded, parent, under } from './lib/paths.mjs'
import { changes, docsOf, placeOf, whereItIs } from './memory'
import { usedNow } from './memory-used'
import type { Labels } from './panel'

type Project = { name: string; folder: string; count: number }
type Held = { isOn: boolean; docs: Doc[]; others: Project[] }

// Claude Code draws a pane only up to 100,000 characters, its keys included.
const ROWS = 100
const LINE = 200
const DEFAULT_OPEN = ['project', 'person']
const HEAD = 'suggestion'
const FAILED = 'error'
const USED = { mark: '✓ ', color: 'success' }
const RULE = { mark: '◆ ', color: HEAD }

let open = new Set<string>(DEFAULT_OPEN)
export const memoryView = () => [...open]
export const showMemory = (view: readonly string[] = DEFAULT_OPEN) => { open = new Set(view) }

let held: Held | undefined
let failure: string | undefined
// The other projects that were opened, by folder: their files, or why they could not be read. One that is being read has neither yet.
const read = new Map<string, Doc[] | string | undefined>()
let isLoading = false
let loadedAt = -1
export const reloadMemory = () => { loadedAt = -1 }

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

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

async function load($: EngineInterface) {
  isLoading = true
  loadedAt = changes
  try {
    const on = await placeOf($)
    const place = on ?? (await whereItIs($))
    if (!place) throw new Error('no config folder')
    const [docs, others] = await Promise.all([docsOf($, place), othersOf($, place)])
    read.clear()
    held = { isOn: on !== undefined, docs, others }
    failure = undefined
  } catch (error) {
    failure = messageOf(error)
    report($, 'memory tab', error)
  } finally {
    isLoading = false
    $.ui.invalidate('ui.render')
  }
}
function readOther($: EngineInterface, folder: string) {
  read.set(folder, undefined)
  void docsOf($, { folder }).catch(error => {
    report($, 'memory tab', error)
    return messageOf(error)
  }).then(docs => {
    read.set(folder, docs)
    $.ui.invalidate('ui.render')
  })
}

async function openDoc($: EngineInterface, path: string, labels: Labels) {
  if (await $.fs.exists(path)) return openFile($, path)
  $.ui.toast(labels.memoryGone)
  reloadMemory()
  $.ui.invalidate('ui.render')
}

type Kit = { Box: any; Text: any; Button: any; tipped: (key: string | undefined, indent: number, ...items: unknown[]) => any; card: (text: string, indent: number, hover: { display: 'flex' }) => any }
export async function memoryPane($: EngineInterface, { Box, Text, Button, tipped, card }: Kit, labels: Labels) {
  if (!isLoading && loadedAt !== changes) void load($)
  const used = held?.isOn ? await usedNow($).catch(error => void report($, 'memory: used', error)) : undefined
  const tokens = (text: string) => labels.memoryTokens.replace('{n}', sizeText(tokensOf(text)))
  const line = (key: string, text: unknown, onPress: () => void, indent = 0) => (
    <Box key={`row:${key}`} paddingLeft={indent}>
      <Button key={`memory:${key}`} plain hover={{ underline: true }} onPress={onPress}>{text}</Button>
    </Box>
  )
  const header = (key: string, title: string, count: string, indent = 0) =>
    line(key, <Text wrap="truncate" bold={indent === 0}>{`${open.has(key) ? '∨' : '>'} ${title}`}<Text dimColor>{`  ${count}`}</Text></Text>, () => {
      if (!open.delete(key)) open.add(key)
      $.ui.invalidate('ui.render')
    }, indent)
  let left = ROWS
  const rows = (docs: Doc[], indent: number) => {
    const some = docs.slice(0, left)
    left -= some.length
    return [
      ...[...some].sort((a, b) => Number(b.isRules) - Number(a.isRules)).map(doc => {
        const mark = doc.isRules ? RULE : used?.has(folded(doc.path)) ? USED : undefined
        return (
          <Box key={`doc:${doc.path}`} flexDirection="column">
            {tipped(doc.isRules ? 'ui/memory rules' : undefined, indent, line(doc.path, (
              <Text wrap="truncate">
                {mark ? <Text color={mark.color}>{mark.mark}</Text> : '  '}
                {doc.isRules ? labels.memoryRules : doc.name}
                <Text dimColor>{`  ${tokens(doc.text)}`}</Text>
              </Text>
            ), () => void openDoc($, doc.path, labels).catch(error => report($, 'memory tab: open', error)), indent))}
            {!doc.isRules && card((doc.when || bodyOf(doc)).slice(0, LINE), indent + 2, { display: 'flex' })}
          </Box>
        )
      }),
      some.length < docs.length && <Box key={`full:${docs[0]!.path}`} paddingLeft={indent}><Text dimColor wrap="wrap">{`  ${labels.memoryFull}`}</Text></Box>,
    ]
  }
  const count = (n: number) => `${n}${labels.unit}`
  const section = (key: string, title: string, total: string, body: () => unknown) => (
    <Box key={`memory-section:${key}`} flexDirection="column" marginBottom={1}>
      {header(key, title, total)}
      {open.has(key) && body()}
    </Box>
  )
  const files = (key: string, title: string, docs: Doc[]) => section(key, title, docs.length ? `${count(docs.length)} · ${tokens(docs.map(({ text }) => text).join(''))}` : count(0), () => rows(docs, 2))
  const project = ({ name, folder, count: n }: Project) => {
    const key = `other:${folder}`
    const isOpen = open.has(key)
    if (isOpen && !read.has(folder)) readOther($, folder)
    const docs = read.get(folder)
    return [
      header(key, name, count(n), 2),
      isOpen && (Array.isArray(docs) ? rows(docs, 4) : <Box key={`reading:${folder}`} paddingLeft={6}><Text color={docs && FAILED} dimColor={!docs} wrap="wrap">{docs ? `${labels.memoryFailed} ${docs}` : labels.memoryReading}</Text></Box>),
    ]
  }
  return (
    <Box flexDirection="column">
      {failure !== undefined && <Text key="memory-failed" color={FAILED} wrap="wrap">{`${labels.memoryFailed} ${failure}`}</Text>}
      {!held && failure === undefined && <Text key="memory-reading" dimColor>{labels.memoryReading}</Text>}
      {held && [
        !held.isOn && <Box key="memory-off" marginBottom={1}><Text dimColor wrap="wrap">{labels.memoryOff}</Text></Box>,
        files('project', labels.memoryProject, held.docs.filter(({ isPerson }) => !isPerson)),
        files('person', labels.memoryPerson, held.docs.filter(({ isPerson }) => isPerson)),
        section('others', labels.memoryOthers, labels.memoryProjects.replace('{n}', String(held.others.length)).replace('{m}', String(held.others.reduce((sum, one) => sum + one.count, 0))), () => held!.others.map(project)),
      ]}
    </Box>
  )
}
