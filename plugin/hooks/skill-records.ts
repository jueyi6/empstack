// The repository's records of which skills its sessions call, and the skill listing pruned by them.
import type { EngineInterface } from 'claude-code'

import { report } from './config'
import { io } from './io'
import { prunedListing, recordCall, recordSession, skillsDir } from './lib/skill-listing.mjs'
import { isHeadless } from './lib/te/config.mjs'
import { started } from './switches'

// The repository's skill records, found and the session recorded once per session id: `/clear` and a resume
// bring a new id without a session start. A headless run is no session of the person's: it reads them and records nothing.
let skillRecords: { sid: string; found: Promise<{ dir: string; sid: string; isRecorded: boolean }> } | undefined
export async function recordsOf($: EngineInterface) {
  const sid = await $.session.id()
  const known = skillRecords
  if (known && known.sid === sid) return known.found
  const found = (async () => {
    const at = io($)
    const [cwd, env] = await Promise.all([$.session.cwd(), at.te.env()])
    const records = { dir: await skillsDir(cwd, at), sid, isRecorded: !isHeadless({ mode: 'auto' }, env) }
    if (records.isRecorded) await recordSession(records.dir, sid, at, Date.now(), started.skillPruningSessions).catch(error => report($, 'skill records', error))
    return records
  })()
  skillRecords = { sid, found }
  found.catch(() => skillRecords?.found === found && (skillRecords = undefined))
  return found
}

export async function recordSkill($: EngineInterface, skill: string) {
  const { dir, sid, isRecorded } = await recordsOf($)
  if (isRecorded) await recordCall(dir, sid, io($), skill)
}

export async function pruneSkills($: EngineInterface, text: string) {
  if (started.skillPruning === 'off') return text
  const [{ dir, sid }, usage] = await Promise.all([recordsOf($), $.session.usage({ breakdown: 'summary' })])
  const skills = usage.context.breakdown?.skills?.skillFrontmatter
  if (!skills) return text
  return prunedListing(text, dir, sid, io($), { skills: new Set(skills.map(s => s.name)), own: $.plugin.name, sessions: started.skillPruningSessions })
}
