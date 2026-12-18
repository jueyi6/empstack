import type { EngineInterface } from 'claude-code'

import { report } from './config'
import { io } from './io'
import { ARCHIVE_LIFE_MS, ARCHIVE_PROMPT, archiveExpired, archiveNote, materialized } from './lib/archive-fork.mjs'

// Archive forks by id. One is spawned as the Lead's turn ends and rewritten once that compaction ran and the fork's
// READY turn ended, whichever comes last, so nothing appends to its file meanwhile. The file it then holds is its
// snapshot, put back before each later question, so every question meets the same context and the fork never grows.
// Not at its turn's end: its answer line is written after turn.complete.
type Archive = { isEnded: boolean; isCompacted: boolean; snapshot?: string; lastCall?: number }
const archives = new Map<string, Archive>()
let latest: string | undefined
let note: string | undefined
export const isArchive = (agentId: string | undefined) => agentId !== undefined && archives.has(agentId)

const WHOLE = Number.MAX_SAFE_INTEGER

export async function spawnArchive($: EngineInterface) {
  try {
    const started = await $.agent.spawn({ prompt: ARCHIVE_PROMPT, description: 'Archive before compacting', subagentType: 'fork' })
    if ('deny' in started && started.deny !== undefined) throw new Error(`the fork was refused: ${started.deny}`)
  } catch (error) {
    report($, 'archive fork', error)
  }
}

// From the module's agent.spawn hook, which sees the id the spawn started under.
export function archiveSpawned(prompt: string, agentId: string) {
  if (prompt !== ARCHIVE_PROMPT) return
  archives.set(agentId, { isEnded: false, isCompacted: false })
  latest = agentId
}

async function forkFile($: EngineInterface, id: string) {
  const { transcriptPath } = await $.session.info()
  return { transcriptPath, path: `${transcriptPath.replace(/\.jsonl$/, '')}/subagents/agent-${id}.jsonl` }
}

export async function archiveEnded($: EngineInterface, agentId: string) {
  const archive = archives.get(agentId)
  if (!archive) return
  archive.lastCall = await $.clock.now()
  if (archive.isEnded) return
  archive.isEnded = true
  await settle($, agentId, archive)
}

export async function archiveCompacted($: EngineInterface) {
  const archive = latest === undefined ? undefined : archives.get(latest)
  if (!latest || !archive || archive.isCompacted) return
  archive.isCompacted = true
  note = archiveNote(latest)
  await settle($, latest, archive)
}

async function settle($: EngineInterface, id: string, archive: Archive) {
  if (!archive.isEnded || !archive.isCompacted) return
  try {
    const { transcriptPath, path } = await forkFile($, id)
    const files = io($)
    const [fork, parent] = await Promise.all([files.tail(path, WHOLE), files.tail(transcriptPath, WHOLE)])
    if (fork === undefined || parent === undefined) throw new Error(`could not read ${fork === undefined ? path : transcriptPath}`)
    const out = materialized(fork, parent, id)
    archive.snapshot = out.text ?? fork
    await files.write(`${path}.snapshot`, archive.snapshot)
    if (out.reason !== undefined) throw new Error(`left ${path} as it is: ${out.reason}`)
    await files.write(`${path}.bak`, fork)
    await files.write(path, out.text)
  } catch (error) {
    report($, 'archive fork', error)
  }
}

// Before a SendMessage to a resting archive. What its last turns added goes to a file beside it, for counting what it was asked.
export async function restoreArchive($: EngineInterface, to: unknown) {
  const id = typeof to === 'string' ? to : undefined
  const snapshot = id === undefined ? undefined : archives.get(id)?.snapshot
  if (id === undefined || snapshot === undefined) return
  try {
    const listed = (await $.agent.list()).find(agent => agent.id === id)
    if (listed && ['pending', 'running', 'waiting'].includes(listed.status)) return
    const { path } = await forkFile($, id)
    const files = io($)
    const now = await files.tail(path, WHOLE)
    if (now !== undefined && now.startsWith(snapshot) && now.length > snapshot.length) {
      const kept = (await files.tail(`${path}.answers`, WHOLE)) ?? ''
      await files.write(`${path}.answers`, kept + now.slice(snapshot.length))
    }
    await files.write(path, snapshot)
  } catch (error) {
    report($, 'archive fork', error)
  }
}

// A SendMessage to an archive whose cache has run out is refused before it is sent.
export async function expiredArchive($: EngineInterface, to: unknown) {
  const lastCall = typeof to === 'string' ? archives.get(to)?.lastCall : undefined
  if (lastCall === undefined || (await $.clock.now()) - lastCall < ARCHIVE_LIFE_MS) return undefined
  return archiveExpired(String(to))
}

export function takeArchiveNote() {
  const line = note
  note = undefined
  return line
}
