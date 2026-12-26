import type { EngineInterface } from 'claude-code'

import { io } from './io'
import { claim } from './lib/session.mjs'

const NAMES: Record<string, string> = { five_hour: '5-hour', seven_day: 'week' }
const DAY_MS = 86_400_000

function resetText(at: number, now: number) {
  const date = new Date(at)
  const time = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
  return at - now < DAY_MS ? time : `${date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} ${time}`
}

const LAST = 95
let isForgotten = false
// A compaction's summary may leave the last note out.
export function forgetLimits() {
  isForgotten = true
}

// The plan's windows past 80%, each told once until it starts over, and once more past 95%, when little work still fits, and after each compaction from there on.
export async function limitNote($: EngineInterface): Promise<string | undefined> {
  try {
    const [{ rateLimits }, now, session_id] = await Promise.all([$.session.usage(), $.clock.now(), $.session.id()])
    const told: string[] = []
    for (const { kind, percentUsed, resetsAt } of rateLimits ?? []) {
      const used = Math.round(percentUsed)
      const at = Date.parse(resetsAt ?? '')
      if (!Object.hasOwn(NAMES, kind) || at <= now) continue
      let isNew = isForgotten && used >= LAST
      for (const limit of [80, LAST]) if (used >= limit && (await claim({ session_id }, io($), 'plan-limit', `${kind}-${Math.round(at / 60_000)}-${limit}`))) isNew = true
      if (!isNew) continue
      told.push(`${used}% of the ${NAMES[kind]} limit${Number.isNaN(at) ? '' : `, resets ${resetText(at, now)}`}`)
    }
    isForgotten = false
    return told.length > 0 ? `Plan use: ${told.join('; ')}.` : undefined
  } catch {
    return undefined
  }
}
