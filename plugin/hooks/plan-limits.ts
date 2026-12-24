import type { EngineInterface } from 'claude-code'

import { io } from './io'
import { claim } from './lib/session.mjs'

const NAMES: Record<string, string> = { five_hour: '5-hour', seven_day: 'week' }
const NEAR_LIMITS = [80, 95]
const DAY_MS = 86_400_000

function resetText(at: number, now: number) {
  const date = new Date(at)
  const time = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
  return at - now < DAY_MS ? time : `${date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} ${time}`
}

// The plan's windows past 80%, each told once until it starts over, and once more past 95%, when little work still fits.
export async function limitNote($: EngineInterface): Promise<string | undefined> {
  try {
    const [{ rateLimits }, now, session_id] = await Promise.all([$.session.usage(), $.clock.now(), $.session.id()])
    const told: string[] = []
    for (const { kind, percentUsed, resetsAt } of rateLimits ?? []) {
      const used = Math.round(percentUsed)
      const at = Date.parse(resetsAt ?? '')
      if (!Object.hasOwn(NAMES, kind) || used < NEAR_LIMITS[0] || at <= now) continue
      let isNew = false
      for (const limit of NEAR_LIMITS) if (used >= limit && (await claim({ session_id }, io($), 'plan-limit', `${kind}-${Math.round(at / 60_000)}-${limit}`))) isNew = true
      if (!isNew) continue
      told.push(`${used}% of the ${NAMES[kind]} limit${Number.isNaN(at) ? '' : `, resets ${resetText(at, now)}`}`)
    }
    return told.length > 0 ? `Plan use: ${told.join('; ')}.` : undefined
  } catch {
    return undefined
  }
}
