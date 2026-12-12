// loopguard/envelope.py: how many tool calls a turn of this repository that ended well usually runs, and the thresholds
// learned from that. The document is envelope.json, which TokenEconomizer's history import and repository merge write too.
import { round } from "./py.mjs";
import { snapshot } from "./spiral.mjs";

const DEFAULTS = {
  min_turns: 20, edit_churn: 4, distinct_edit_files: 3, error_outputs: 6, stagnation: 0.2, envelope_margin: 1.25, envelope_pct: 90,
  envelope_min_samples: 5, judge_confidence: 0.7, backstop_mult: 2.5, gate_min_turns: 18, gate_error_outputs: 8,
};
const LEVELS = {
  conservative: { judge_confidence: 0.85, envelope_margin: 1.5, backstop_mult: 3.5, stagnation: 0.3, gate_min_turns: 24, min_turns: 28, edit_churn: 5, error_outputs: 8, envelope_min_samples: 7 },
  aggressive: { judge_confidence: 0.55, envelope_margin: 1, backstop_mult: 1.8, stagnation: 0.12, gate_min_turns: 12, min_turns: 14, edit_churn: 3, error_outputs: 4, envelope_min_samples: 3, nudge_on_ambiguous: true },
};
const ENVELOPE_KEYS = ["envelope_margin", "envelope_pct", "envelope_min_samples"];
const HISTORY = 500;

function percentile(numbers, p) {
  const sorted = [...numbers].sort((a, b) => a - b);
  const at = (p / 100) * (sorted.length - 1);
  const low = Math.floor(at);
  return low + 1 >= sorted.length ? sorted.at(-1) : sorted[low] + (at - low) * (sorted[low + 1] - sorted[low]);
}

const samples = (doc) => (Array.isArray(doc?.resolved_turns) ? doc.resolved_turns : []).filter(Boolean).map(Math.trunc);
const snapshots = (doc) => (Array.isArray(doc?.resolved_snaps) ? doc.resolved_snaps : []).filter((s) => typeof s === "object" && s !== null && !Array.isArray(s));

// { envelope, thr }: the envelope, undefined until the repository has enough turns, and the thresholds a turn is checked
// against: the preset, what the history learned on top of it, then the person's pinned values.
export function limits(doc, level, pinned = {}) {
  const base = { ...DEFAULTS, ...LEVELS[level] };
  const shape = { ...base, ...Object.fromEntries(ENVELOPE_KEYS.filter((key) => pinned[key]).map((key) => [key, pinned[key]])) };
  const turns = samples(doc);
  const thr = { ...base };
  let envelope;
  if (turns.length >= shape.envelope_min_samples) {
    envelope = percentile(turns, shape.envelope_pct) * shape.envelope_margin;
    thr.backstop_turns = envelope * thr.backstop_mult;
    const usual = percentile(turns, 90);
    const clamp = (low, high) => Math.max(low, Math.min(high, round(0.6 * usual)));
    thr.gate_min_turns = clamp(6, base.gate_min_turns);
    thr.min_turns = clamp(8, base.min_turns);
    const snaps = snapshots(doc);
    if (snaps.length) {
      const signal = (key) => percentile(snaps.map((s) => s[key] || 0), 90);
      for (const key of ["edit_churn", "distinct_edit_files", "error_outputs"]) thr[key] = Math.max(base[key], Math.ceil(signal(key) + 1));
      thr.gate_error_outputs = Math.max(base.gate_error_outputs, thr.error_outputs);
      thr.stagnation = Math.max(base.stagnation, round(signal("stagnation"), 3));
    }
  }
  for (const [key, value] of Object.entries(pinned)) if (!ENVELOPE_KEYS.includes(key)) thr[key] = value;
  if (pinned.backstop_mult !== undefined && envelope !== undefined) thr.backstop_turns = envelope * thr.backstop_mult;
  // The judge is asked only once a turn could count as stuck at all.
  thr.gate_min_turns = Math.max(thr.gate_min_turns, thr.min_turns);
  return { envelope, thr };
}

// The document with a turn that ended well added.
export const withTurn = (doc, level, guard) => ({
  level,
  resolved_turns: [...samples(doc), guard.cum_turns].slice(-HISTORY),
  resolved_snaps: [...snapshots(doc), snapshot(guard.whole)].slice(-HISTORY),
});
