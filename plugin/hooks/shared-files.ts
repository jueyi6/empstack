// The files every session changes (switches.md, settings.json, hub.json, the memory): one session at a time, and each put in place whole.
import type { EngineInterface } from 'claude-code'

import { textOf } from './config'
import { replace } from './io'

// Longer than one change takes, so a lock this old is a dead session's.
const STALE_MS = 10_000
const LONGEST_MS = 15_000
const PAUSE_MS = 25
const FAILURES = 20

const pause = () => new Promise<void>(done => setTimeout(done, PAUSE_MS))

async function takes($: EngineInterface, lock: string, mine: string) {
  const { isSet } = await $.fs.write(lock, mine, { ifVersion: 0 })
  if (isSet) return true
  const held = await $.fs.stat(lock).catch(() => undefined)
  if (held === undefined || Date.now() - held.mtimeMs < STALE_MS) return false
  if (held.version !== undefined) return (await $.fs.write(lock, mine, { ifVersion: held.version })).isSet as boolean
  await $.fs.remove(lock).catch(() => undefined)
  return false
}

async function locked<T>($: EngineInterface, lock: string, work: () => Promise<T>): Promise<T> {
  const mine = `${Date.now()}.${Math.random()}`
  const end = Date.now() + LONGEST_MS
  // Windows refuses a file that is being removed for a moment; a folder that takes no file refuses every time.
  for (let failures = 0; ; await pause()) {
    try {
      if (await takes($, lock, mine)) break
    } catch (error) {
      if (++failures >= FAILURES) throw error
    }
    if (Date.now() > end) throw new Error('another session is changing the same files')
  }
  try {
    return await work()
  } finally {
    if ((await textOf($, lock)) === mine) await $.fs.remove(lock).catch(() => undefined)
  }
}

class Changed extends Error {}
const TRIES = 5

// `work` reads what it changes and saves with `put`. It runs again when a program that takes no lock (Claude Code, an editor) saved one of the files meanwhile.
export async function changing<T>($: EngineInterface, lock: string, work: () => Promise<T>): Promise<T> {
  return locked($, lock, async () => {
    for (let tries = 1; ; tries++)
      try {
        return await work()
      } catch (error) {
        if (!(error instanceof Changed) || tries === TRIES) throw error
      }
  })
}

// Saves `text` over `was`, what the file held when it was read. A rename would replace a link, so the file it leads to is replaced.
export async function put($: EngineInterface, path: string, was: string | undefined, text: string) {
  const real = await $.fs.stat(path, { resolve: true }).then(stat => stat.realPath ?? path, () => path)
  await replace($, real, text, async () => {
    if ((await textOf($, path)) !== was) throw new Changed(`${path} changed while it was being saved`)
  }, true)
}
