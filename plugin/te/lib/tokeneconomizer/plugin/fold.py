"""Folding a finished session into what the plugin knows about its repository.

It runs the mechanisms' own classes over the finished session: `PrefixStage` learns and renders
the micro-skills (the LLM-free facts, plus the paid proposer when allowed), and `ToolingStage`
accrues tool pruning's used-tool and unused-streak evidence.
A session is one "task" of the repository's stream for both, the unit they were built around.

Two adaptations, both forced by the setting:

  * The stage objects lived for a whole stream in one process; here each fold is a fresh
    process. `PrefixStage` already persists its distillers; `ToolingStage`'s streaks were
    in-memory only, so they are saved to `untool.json` and restored before each fold.
  * Folding runs OFF the agent's critical path. SessionEnd hooks are short (Codex caps them at
    three seconds), and parsing a long transcript -- or a paid proposer tick -- takes longer, so
    the hook spawns `te fold` detached and returns at once. A session whose end was never seen
    (a killed terminal) is folded by the next SessionStart once its transcript has gone quiet.

Each session is folded once, at its first end, keyed by session id; a resumed session is not
re-folded, because counting the same trajectory twice would hand the fact lifecycle confirmations
it did not earn. What a resumed session does after its fold reaches tool pruning only through
`calls_in_use`, when a deny list is written.
"""
import itertools                                    # empstack
import json
import os
import re
import shutil
import tempfile
import time
import traceback                                    # empstack
from dataclasses import replace
from datetime import datetime

from .. import trace
from . import accounting, denylist, scoped_facts, sidecall
from . import adapter as live_adapter
from .adapter import LiveAdapter, load_catalog
from .config import load_config
from .hosts import FoldLater
from .paths import repo_state_dir
from .store import Store

STALE_S = 600          # an unfolded session whose transcript is quiet this long is over
# A fold never runs in a hook -- it is a detached process, or `te fold` -- so it can wait for
# another fold to finish, up to one paid side call, and must never proceed without the lock:
# two folds of one session would both find it unfolded and count it twice, in every mechanism's
# state and in the ledger. That happened whenever a session started while the previous one's
# paid fold was still in its side call (the next SessionStart re-folds whatever is not yet
# marked folded). A fold that still cannot take the lock skips: the holder finishes the
# session, or, if it died, the session stays pending and the next SessionStart folds it.
FOLD_LOCK_WAIT_S = sidecall.TIMEOUT_S + 60

# A deny list changes the tools a session sends, and the tools open the cached prompt prefix, so
# a session that sends the new tools writes its whole history to the prompt cache again instead of
# reading it. empstack: Codex 0.163.0 and Copilot 1.0.102 keep the tools a session started with
# until it is resumed (as verified then), and there the cost lands on a warm cache. Claude Code
# waits for nothing, as each session keeps its own list (see denylist). Elsewhere `auto` holds a new list as pending and writes it only once every session of the repository
# has been idle longer than a prompt cache lives (`toolprune_quiet_minutes`): then a running,
# resumed or new session finds the cache cold anyway. A list that has waited a day is written
# regardless, so a repository whose sessions never pause still gets it.
PENDING_MAX_S = 24 * 3600
WAITER_POLL_S = 600     # how often the waiter looks again, and so how fresh its heartbeat is


def _run_dir(workdir, trace_path):
    run = os.path.join(workdir, "run")
    os.makedirs(run, exist_ok=True)
    link = os.path.join(run, "transcript.jsonl")
    try:
        os.symlink(trace_path, link)
    except OSError:
        shutil.copyfile(trace_path, link)
    return run


def _microskills_config(ctx, profile):
    from tokeneconomizer.config import InjectionConfig
    return InjectionConfig(enabled=True, profile=profile,
                           propose_every=ctx.config.microskills_propose_every,
                           max_facts=ctx.config.microskills_max_facts,
                           max_tokens=ctx.config.microskills_max_tokens)


def _fold_microskills(ctx, adapter, run_dir, session_id, injected=None, imported=False,
                      routed_from=None):
    profile = ctx.config.microskills
    if profile == "off":
        return None
    from tokeneconomizer.microskills import PrefixStage
    from tokeneconomizer.microskills.stage import ComposedDistiller
    icfg = _microskills_config(ctx, profile)
    # Paused once the host's CLI said it is not signed in (`sidecall.paused`): the free layer
    # still learns. A session read from the agent's history never calls a model: the free
    # layer learns from it, and the proposer waits for sessions the plugin sees end.
    runner = None
    if icfg.paid and not imported and routed_from is None:
        runner = (sidecall.runner_for(ctx.host.name, ctx.config, role="proposer")
                  if not sidecall.paused(ctx.host.name, ctx.root)
                  else sidecall.local_runner("proposer", ctx.config))
    stage = PrefixStage(icfg, ctx.repo.label, ctx.mech_dir, False, runner=runner,
                        optimizer_model="agent", adapter=adapter, agent=ctx.host.name)
    srow = {"resolved": None}
    task = {"instance_id": session_id}
    if injected is not None:
        task["injected_ids"] = injected
    if routed_from is None:
        opt_tokens, reason = stage.after_task(task, {}, run_dir, srow)
    else:
        env = stage.distiller.env if isinstance(stage.distiller, ComposedDistiller) else stage.distiller
        env.update_routed(os.path.join(run_dir, "transcript.jsonl"), routed_from,
                          session_id, ctx.repo.root)
        env.save(ctx.mech_dir)
        srow["manual_facts"] = stage.distiller.debug_row()
        opt_tokens, reason = 0, stage.reason
    rendered = stage.render() or ""
    prior = ctx.store.read("injection.json") or {}
    doc = {
        "profile": profile, "reason": reason, "rendered": rendered,
        "rendered_ids": stage.injected_ids(),
        "facts": srow.get("manual_facts"), "updated": time.time(),
        "masked": True,         # empstack: the hooks give a session no block without it
        "sessions": int(prior.get("sessions", 0)),
        "imported_sessions": int(prior.get("imported_sessions", 0))}
    if routed_from is not None:
        doc["routed_sessions"] = len(env.routed_sessions)
    else:
        doc["sessions"] += 1
        doc["imported_sessions"] += bool(imported)
        if "routed_sessions" in prior:
            doc["routed_sessions"] = prior["routed_sessions"]
    ctx.store.write("injection.json", doc)
    return {"optimizer_tokens": float(opt_tokens or 0), "rendered_chars": len(rendered)}


def _fold_routed_facts(ctx, runs, session_id, imported=False):
    """Fold each other repository's share of a session's calls into its micro-skills. A live
    fold that finds one of them busy raises `Busy`, and the whole session is folded later; the
    history import reads a session once, so it goes on without that repository's share and
    notes it in errors.log rather than losing the session everywhere."""
    for repo, run_dir in runs.items():
        if repo.key == ctx.repo.key:
            continue
        store = Store(repo_state_dir(repo, ctx.host.name, ctx.env))
        config = load_config(ctx.root, repo_dir=os.path.dirname(store.base), env=ctx.env)
        if not config.enabled or "envfacts" not in config.microskills:
            continue
        target = replace(ctx, repo=repo, store=store, config=config)
        adapter = LiveAdapter(ctx.host, repo.root, vocabulary=config.vocabulary)
        with store.locked("mechanisms", timeout=FOLD_LOCK_WAIT_S) as got:
            if not got and not imported:
                raise Busy(f"could not lock micro-skills for {repo.label}")
            if not got:
                _note(ctx.root, f"history import: micro-skills for {repo.label} were busy; "
                                f"session {session_id}'s calls there were not learned")
                continue
            _fold_microskills(target, adapter, run_dir, session_id, routed_from=ctx.repo.key)


def _note(root, text):
    """One entry in the plugin's errors.log, which `te doctor` shows."""
    try:
        os.makedirs(root, exist_ok=True)
        with open(os.path.join(root, "errors.log"), "a", encoding="utf-8") as fh:
            fh.write(f"--- {time.strftime('%Y-%m-%dT%H:%M:%S')} {text}\n")
    except OSError:
        pass


class Busy(RuntimeError):
    """Another fold holds this repository's learning state."""


def forget_microskills(ctx, ids, undo=False):
    """`te microskills forget` (`unforget` with `undo`): forget the facts `ids` in this
    repository's learning state, so that no later fold learns them again, and render the cached
    block again without them (with them, for `unforget`). Returns [(id, changed, claim)];
    raises KeyError with the unknown ids, changing nothing, and `Busy` when a fold holds the
    state longer than the lock waits."""
    from tokeneconomizer.microskills import PrefixStage, forget_facts
    adapter = LiveAdapter(ctx.host, ctx.repo.root, vocabulary=ctx.config.vocabulary,
                          catalog={}, protect=ctx.config.toolprune_protect)
    vocab = adapter.env_vocabulary()
    with ctx.store.locked("mechanisms") as got:
        if not got:
            raise Busy("a fold of this repository's sessions holds its state")
        out = forget_facts(ctx.repo.label, ctx.mech_dir, ids, vocab=vocab, undo=undo)
        prior = ctx.store.read("injection.json")
        profile = (ctx.config.microskills if ctx.config.microskills != "off"
                   else (prior or {}).get("profile"))
        if not any(changed for _, changed, _ in out) or prior is None or not profile:
            return out
        stage = PrefixStage(_microskills_config(ctx, profile), ctx.repo.label, ctx.mech_dir,
                            False, adapter=adapter, agent=ctx.host.name)
        rendered = stage.render() or ""
        facts = dict(stage.distiller.debug_row()) if stage.distiller else {}
        # What only a fold knows (the last session's verdicts) stays as the fold left it.
        facts.update({k: v for k, v in (prior.get("facts") or {}).items()
                      if k.startswith("_") and k not in facts})
        ctx.store.write("injection.json", dict(
            prior, rendered=rendered, rendered_ids=stage.injected_ids(), facts=facts,
            masked=True, updated=time.time()))      # empstack: `masked`
    return out


def enough_evidence(sessions, prompts, cfg, high_risk=False):
    """Has a tool gone unused long enough to be left out? Over `toolprune_evidence`
    prompts spread across at least `toolprune_min_sessions` sessions, or over
    `toolprune_sessions` sessions however short; a high-risk tool needs HIGH_RISK_FACTOR times
    the prompts and the sessions. Prompts let long sessions count for more; the floor keeps one
    session's prompts -- one piece of work -- from deciding alone (in recorded sessions that is
    what pruned tools a later session needed)."""
    k = live_adapter.HIGH_RISK_FACTOR if high_risk else 1
    return ((sessions >= cfg.toolprune_min_sessions and prompts >= cfg.toolprune_evidence * k)
            or sessions >= cfg.toolprune_sessions * k)


def _fold_toolprune(ctx, adapter, run_dir, session_id, transcript=None, workdir=None,
                    prompts=None, imported=False):
    """Tool pruning's evidence: the sessions a tool went unused (`ToolingStage`'s streaks) and
    the prompts those sessions ran (`prompt_streaks`), weighed by `enough_evidence`; a use
    starts both again. `prompts` is None where the log does not say, and the session counts as
    one prompt.

    A session read from the agent's history (`imported`) adds its evidence and changes nothing
    else: no deny rule is held, written or given back. empstack: under `auto` the next live fold
    holds the whole proposal, history or not, so a new install saves without `toolprune apply`."""
    if not denylist.supports(ctx.host.name) or ctx.config.toolprune == "off":
        return None
    if ctx.host.name == "codex":
        return _fold_toolprune_codex(ctx, adapter, session_id, transcript, workdir, prompts)
    host = ctx.host.name
    from tokeneconomizer.config import ToolingConfig
    from tokeneconomizer.toolprune import ToolingStage
    st = ctx.store.read("untool.json") or {}
    # The stage proposes tools unused for the session floor; `enough_evidence` decides among
    # them. empstack: a tool used once is no longer kept for good (`reprune_used`).
    stage = ToolingStage(ToolingConfig(evidence=max(1, ctx.config.toolprune_min_sessions),
                                       reprune_used=True),
                         host, "agent",
                         adapter=adapter, repo=ctx.repo.label, results_root=ctx.mech_dir,
                         fresh=True)
    stage.used_tools = set(st.get("used_tools", []))
    stage.tool_unused_streaks = {k: int(v) for k, v in (st.get("streaks") or {}).items()}
    # A session from before prompts were counted counts as one prompt.
    prompt_streaks = {k: int(v) for k, v in
                      (st.get("prompt_streaks") or stage.tool_unused_streaks).items()}
    stage.catalog_tools = set(st.get("catalog_tools", []))
    stage.catalog_desc = dict(st.get("catalog_desc") or {})
    applied = denylist.applied_for(ctx.store, ctx.repo.root, ctx.host.name)
    kept = set(denylist.kept_for(ctx.store, ctx.repo.root, ctx.host.name))   # given back
    # Read the session's catalog even when it ran under a deny list. The stage skips a masked
    # session's catalog, but here the catalog is only ever added to, so a shorter list removes
    # nothing, and skipping it would keep out every tool that first appears later.
    stage._exclude_tools = []
    # A tool that has since become protected (the web tools, from this version on) comes back:
    # remove the plugin's OWN deny rule for it. Only rules it recorded adding, never one the
    # person wrote, and only in the direction of giving a tool back.
    protected = adapter.protected_tools()
    restored = []
    if not imported and any(t in protected for t in applied) and not ctx.config.shadow:
        try:
            restored = denylist.restore(ctx.repo.root, ctx.store,
                                      [t for t in applied if t in protected], host=host)
        except RuntimeError:            # an unreadable or redirected settings file: leave it
            restored = []
    if restored:
        applied = denylist.applied_for(ctx.store, ctx.repo.root, ctx.host.name)
    # The stage warns once per STREAM when no catalog parses -- a harness defect signal there.
    # Here a stage lives for one fold, and a session that called no tool legitimately has no
    # observed catalog; the source (or its absence) is recorded in untool.json instead.
    stage._warned_no_catalog = True
    srow = {}
    before = dict(stage.tool_unused_streaks)
    stage.after_task({"instance_id": session_id},
                     {"untooled_excluded": stage._exclude_tools}, run_dir, srow)
    if host == "claude":                                   # empstack: a server is not on in
        listed = trace.claude_deferred_tools(transcript)   # empstack: every session, and one
        for t in [t for t, n in stage.tool_unused_streaks.items()  # empstack: without it says
                  if n and t.startswith("mcp__") and t not in listed]:  # empstack: nothing of
            if t in before:                                # empstack: its tools
                stage.tool_unused_streaks[t] = before[t]   # empstack:
            else:                                          # empstack:
                del stage.tool_unused_streaks[t]           # empstack:
    for t, n in stage.tool_unused_streaks.items():
        if n == 0:
            prompt_streaks[t] = 0                          # used
        elif n == before.get(t, 0) + 1:                    # unused this session
            prompt_streaks[t] = prompt_streaks.get(t, 0) + (1 if prompts is None else prompts)
    # empstack: no separate live-only streaks; `auto` no longer sets history's evidence apart.
    # empstack: on Claude Code a session brings a tool back for itself; one it then used comes
    # back for the repository here, until it has gone unused as long again.
    used = [t for t in applied if host == "claude" and before.get(t)
            and stage.tool_unused_streaks.get(t) == 0]
    if used and not imported and not ctx.config.shadow:
        restored += denylist.restore(ctx.repo.root, ctx.store, used, host=host)
        applied = [t for t in applied if t not in used]
    imported_n = int(st.get("imported_sessions", 0)) + bool(imported)
    sessions = int(st.get("sessions", 0)) + 1
    raw = [t for t in stage.build_tools({"instance_id": f"after-{session_id}"}, sessions) or []
           if enough_evidence(stage.tool_unused_streaks.get(t, 0), prompt_streaks.get(t, 0),
                              ctx.config, high_risk=t in live_adapter.HIGH_RISK)]
    doc = {"used_tools": sorted(stage.used_tools), "streaks": stage.tool_unused_streaks,
           "prompt_streaks": prompt_streaks,
           "catalog_tools": sorted(stage.catalog_tools), "catalog_desc": stage.catalog_desc,
           # A session with no tool call and no catalog parses none; the last source still
           # describes the catalog.
           "catalog_source": srow.get("untool_catalog_source") or st.get("catalog_source"),
           "sessions": sessions, "prompts": int(st.get("prompts", 0)) + (prompts or 0),
           "updated": time.time()}
    if imported_n:
        doc.update({"imported_sessions": imported_n,
                    "imported_prompts": int(st.get("imported_prompts", 0))
                    + ((prompts or 0) if imported else 0)})
    if host == "copilot":
        # Copilot's only persistent lever is a whole MCP server (see `denylist`).
        servers = trace.copilot_mcp_servers(ctx.env)
        proposal = [s for s in denylist.copilot_server_proposal(
            raw, stage.catalog_tools, stage.used_tools, servers)
            if s not in applied and s not in kept]
        doc["servers"] = _server_summary(stage, servers, prompt_streaks)
    else:
        proposal = [t for t in raw if t not in applied and t not in kept]
    doc["proposal"] = proposal
    doc["new_in_proposal"] = sorted(set(proposal) - set(st.get("proposal", [])))
    if imported:
        # A session from the agent's history writes nothing and drops nothing that waits.
        # empstack: what it proposes, the next live fold holds.
        for key in ("auto_pending", "auto_apply_refused"):
            if st.get(key):
                doc[key] = st[key]
    elif ctx.config.toolprune == "auto" and proposal and not ctx.config.shadow:
        # empstack: the whole proposal, whether or not history is part of its evidence.
        _hold(doc, st, proposal, ctx.repo.root)
    if restored:
        doc["restored_protected"] = restored
    ctx.store.write("untool.json", doc)
    return {"proposal": doc["proposal"], "pending": bool(doc.get("auto_pending")),
            "restored": restored}


def _server_summary(stage, servers, prompt_streaks):
    """{server: {tools, used, unused_sessions, unused_prompts}} -- the Copilot evidence at the
    unit it acts on: a server's least-evidenced tool."""
    out = {}
    for t in stage.catalog_tools:
        s = trace.mcp_server_of(t, servers)
        if not s:
            continue
        e = out.setdefault(s, {"tools": 0, "used": False, "unused_sessions": None,
                               "unused_prompts": None})
        e["tools"] += 1
        e["used"] = e["used"] or t in stage.used_tools
        for key, n in (("unused_sessions", stage.tool_unused_streaks.get(t, 0)),
                       ("unused_prompts", prompt_streaks.get(t, 0))):
            e[key] = int(n) if e[key] is None else min(e[key], int(n))
    return out


def _fold_toolprune_codex(ctx, adapter, session_id, transcript, workdir, prompts=None):
    """Codex: the experiments' capability controller (`codex_untool.CodexUntoolProfile`, driven
    through `ToolingStage`) decides which packages went unused, over a trace that carries the
    model's own `exec` calls (`trace.codex_capability_trace`). Two live adaptations:

      * the session ran under the capabilities the PERSON applied, not the profile's own mask
        (a plugin launches nothing), so the observation is recorded against the applied set;
      * a package is proposed only once the profile has demoted it AND it was loaded, and
        unused, long enough by `enough_evidence` (x3 for image/media, the high-risk package),
        with no use ever -- the profile alone demotes collaboration after one unused task, which
        was right for a sealed benchmark stream and is too quick for a person's sessions. The
        profile counts sessions; the prompts are counted here (`loaded_prompts`)."""
    from tokeneconomizer.config import ToolingConfig
    from tokeneconomizer.toolprune import ToolingStage
    if not transcript or not workdir:
        return None
    cap_dir = os.path.join(workdir, "capabilities")
    os.makedirs(cap_dir, exist_ok=True)
    cap_trace = os.path.join(cap_dir, "trace.jsonl")
    if trace.codex_capability_trace(transcript, cap_trace) is None:
        return None
    run_dir = _run_dir(cap_dir, cap_trace)
    stage = ToolingStage(ToolingConfig(codex_untool=True), "codex", "agent", adapter=adapter,
                         repo=ctx.repo.label, results_root=ctx.mech_dir, fresh=False)
    stage._warned_no_catalog = True
    stage.build_tools({"instance_id": session_id}, 0)
    applied = denylist.applied_for(ctx.store, ctx.repo.root, ctx.host.name)
    kept = set(denylist.kept_for(ctx.store, ctx.repo.root, ctx.host.name))   # given back
    # The packages this session ran without, read before any is given back below.
    stage.codex_profile._pending["logical_capabilities"] = sorted(applied)
    # A package that has since become protected comes back, as a tool does on the other
    # agents: only the plugin's own lines, and only toward giving it back.
    protected = adapter.protected_tools()
    restored = []
    # Never in a config the repository commits.
    if (any(c in protected for c in applied) and not ctx.config.shadow
            and not denylist._git_tracked(ctx.repo.root, denylist.CODEX_CONFIG_REL)):
        try:
            restored = denylist.restore(ctx.repo.root, ctx.store,
                                        [c for c in applied if c in protected], host="codex")
        except (RuntimeError, OSError, ValueError):     # unreadable or redirected: leave it
            restored = []
    if restored:
        applied = denylist.applied_for(ctx.store, ctx.repo.root, ctx.host.name)
    loaded_before = dict(stage.codex_profile.state.get("loaded_exposures") or {})
    srow = {}
    stage.after_task({"instance_id": session_id}, {}, run_dir, srow)
    state = stage.codex_profile.state
    ever_used = set(state.get("ever_completed") or ())
    loaded = state.get("loaded_exposures") or {}
    prior = ctx.store.read("untool.json") or {}
    # A session from before prompts were counted counts as one prompt.
    loaded_prompts = dict(prior.get("loaded_prompts") or
                          {c: int(n) for c, n in loaded_before.items()})
    for c in denylist.CODEX_LIVE_CAPABILITIES:
        if int(loaded.get(c, 0)) > int(loaded_before.get(c, 0)):     # loaded this session
            loaded_prompts[c] = int(loaded_prompts.get(c, 0)) + (1 if prompts is None
                                                                 else prompts)
    proposal = [c for c in denylist.CODEX_LIVE_CAPABILITIES
                if c in (state.get("current_pruned") or ()) and c not in ever_used
                and c not in applied and c not in kept and c not in protected
                and enough_evidence(int(loaded.get(c, 0)), int(loaded_prompts.get(c, 0)),
                                    ctx.config, high_risk=c in CODEX_HIGH_RISK)]
    doc = {"sessions": int(state.get("tasks_completed") or 0), "catalog_source": "capabilities",
           "prompts": int(prior.get("prompts", 0)) + (prompts or 0),
           "capabilities": {c: {"loaded_sessions": int(loaded.get(c, 0)),
                                "loaded_prompts": int(loaded_prompts.get(c, 0)),
                                "unused_sessions": int((state.get("zero_attempt_exposures")
                                                        or {}).get(c, 0)),
                                "used": c in ever_used}
                            for c in denylist.CODEX_LIVE_CAPABILITIES},
           "loaded_prompts": loaded_prompts,
           "proposal": proposal, "updated": time.time(),
           "new_in_proposal": sorted(set(proposal) - set(prior.get("proposal", [])))}
    if ctx.config.toolprune == "auto" and proposal and not ctx.config.shadow:
        _hold(doc, prior, proposal, ctx.repo.root)
    ctx.store.write("untool.json", doc)
    return {"proposal": doc["proposal"], "pending": bool(doc.get("auto_pending")),
            "restored": restored}


def unprotected(ctx, items):
    """`items` less what is protected now: a list stored before a tool or package was
    protected must not write it later."""
    if ctx.host.name == "copilot":      # its lists name MCP servers, not tools
        return list(items)
    protected = LiveAdapter(ctx.host, ctx.repo.root,
                            protect=ctx.config.toolprune_protect).protected_tools()
    return [t for t in items if t not in protected]


def _hold(doc, prior, proposal, root):
    """`auto`: keep the proposal as pending for `apply_pending`, from when it first waited. A
    refusal to write the file (a committed or unparseable one) stands until a write succeeds."""
    pend = prior.get("auto_pending") or {}
    doc["auto_pending"] = {"items": list(proposal), "root": root,
                           "since": pend.get("since") or time.time()}
    if prior.get("auto_apply_refused"):
        doc["auto_apply_refused"] = prior["auto_apply_refused"]


def last_activity(ctx):
    """When a session of this repository on this agent last did anything: a hook call (its
    record's write) or a line in its own session log, whichever is later; 0 when none did."""
    latest = 0.0
    sess_dir = ctx.store.path("sessions")
    try:
        names = [n for n in os.listdir(sess_dir) if n.endswith(".json")]
    except OSError:
        return latest
    for name in names:
        try:
            latest = max(latest, os.path.getmtime(os.path.join(sess_dir, name)))
        except OSError:
            continue
        tp = (ctx.store.read(os.path.join("sessions", name)) or {}).get("transcript")
        try:
            latest = max(latest, os.path.getmtime(tp)) if tp else latest
        except OSError:
            pass
    return latest


# empstack: a call's own entry in a Claude Code log, `"name":"X"` inside a tool_use block.
def _calls_pattern(names):
    return re.compile(r'"name":\s*"(' + "|".join(re.escape(n) for n in names) + r')"')


def _timestamp(line):
    """The epoch seconds of a log entry's `timestamp`, or None when it has none."""
    try:
        ts = json.loads(line).get("timestamp")
        return datetime.fromisoformat(ts.replace("Z", "+00:00")).timestamp()
    except (ValueError, TypeError, AttributeError):
        return None


def _calls_since(path, pattern, since):
    """The names `pattern` finds in tool calls of the log at `path` made after `since` (epoch
    seconds; 0: all). A plain search: only an entry that names a call is parsed, for its time."""
    found = set()
    try:
        if since and os.path.getmtime(path) <= since:
            return found
        with open(path, encoding="utf-8", errors="replace") as fh:
            for line in fh:
                if '"tool_use"' not in line:
                    continue
                hits = set(pattern.findall(line)) - found
                if not hits:
                    continue
                at = _timestamp(line) if since else None
                if at is None or at > since:
                    found |= hits
    except OSError:
        pass
    return found


def calls_in_use(ctx, names):
    """empstack: which of `names` a session of this repository called where the streaks have not
    counted the call: in a session not folded yet, or in a folded one after its fold, since a
    resumed session is never folded again. Only logs written since then are read, subagents'
    included. Claude Code's logs only; elsewhere, nothing."""
    if ctx.host.name != "claude" or not names:
        return set()
    pattern = _calls_pattern(names)
    folded = ctx.store.read("folded.json") or {}
    logs = {}                           # log -> calls after this time count
    for entry in folded.values():
        if isinstance(entry, dict) and entry.get("transcript"):
            logs[entry["transcript"]] = float(entry.get("at") or 0)
    try:
        recorded = [n[:-5] for n in os.listdir(ctx.store.path("sessions")) if n.endswith(".json")]
    except OSError:
        recorded = []
    for sid in recorded:
        if sid not in folded:
            tp = (ctx.store.read(os.path.join("sessions", f"{sid}.json")) or {}).get("transcript")
            if tp:
                logs[tp] = 0.0
    found = set()
    for log, since in logs.items():
        for path in [log] + trace.claude_subagent_files(log):
            found |= _calls_since(path, pattern, since)
            if len(found) == len(names):
                return found
    return found


def apply_pending(ctx, now=None):
    """Write the pending `auto` deny list once the repository has been quiet long enough (see
    PENDING_MAX_S). Returns the seconds to wait before looking again, or None when there is
    nothing left to wait for: written, refused, given back or applied by hand meanwhile, or
    `toolprune` is no longer `auto`."""
    now = now or time.time()
    with ctx.store.locked("mechanisms"):
        unt = ctx.store.read("untool.json") or {}
        pend = unt.get("auto_pending")
        if not pend:
            return None
        root = pend.get("root") or ctx.repo.root
        done = set(denylist.applied_for(ctx.store, root, ctx.host.name))
        done |= set(denylist.kept_for(ctx.store, root, ctx.host.name))
        items = unprotected(ctx, [t for t in pend.get("items") or [] if t not in done])
        if items and ctx.config.toolprune == "auto" and not ctx.config.shadow:
            idle = now - last_activity(ctx)
            # empstack: an open Claude Code session keeps its own list (see denylist).
            quiet_s = 0 if ctx.host.name == "claude" else ctx.config.toolprune_quiet_minutes * 60
            waited = now - float(pend.get("since") or now)
            if quiet_s and idle < quiet_s and waited < PENDING_MAX_S:
                return min(quiet_s - idle, PENDING_MAX_S - waited)
            # empstack: a tool a session called where the streaks cannot see it yet stays loaded;
            # the next fold proposes it again or not.
            busy = calls_in_use(ctx, items)
            items = [t for t in items if t not in busy]
            unt["proposal"] = [t for t in unt.get("proposal") or [] if t not in busy]
            try:
                if items:
                    unt["auto_applied"] = denylist.apply(root, items, ctx.store,
                                                         host=ctx.host.name)
                    unt["proposal"] = [t for t in unt["proposal"] if t not in items]
                unt.pop("auto_apply_refused", None)
            except RuntimeError as e:      # an unreadable, committed or redirected file
                unt["auto_apply_refused"] = str(e)
        # A tool protected while the list waited leaves the proposal too.
        if "proposal" in unt:
            unt["proposal"] = unprotected(ctx, unt["proposal"] or [])
        unt.pop("auto_pending", None)
        ctx.store.write("untool.json", unt)
        return None


def schedule_pending(ctx):
    """Look at the pending deny list now and, if it has to wait, leave a detached
    `te toolprune apply-pending` to write it later (only the look, when TE_FOLD_SYNC=1)."""
    wait = apply_pending(ctx)
    if wait is not None and ctx.env.get("TE_FOLD_SYNC") != "1":
        ctx.spawn(["toolprune", "apply-pending"], "fold.log")
    return wait


# Rarely used, but expensive to lose when a session needs it -- the Codex counterpart of
# adapter.HIGH_RISK (NotebookEdit on Claude Code).
CODEX_HIGH_RISK = frozenset({"image_media"})


# What `history` records of an import of the agent's earlier sessions (see there). While one
# runs, or waits to resume, no live session is folded: folding treats each session as the
# newest so far, so the import's older sessions must all come first.
HISTORY = "history.json"
HISTORY_BLOCKING = ("running", "partial")


def import_blocks(ctx):
    """Is an import of earlier sessions under way here, so that a live fold must wait?"""
    doc = ctx.store.read(HISTORY)
    return isinstance(doc, dict) and doc.get("state") in HISTORY_BLOCKING


def fold_session(ctx, session_id, transcript_path=None):
    """Fold one finished session. Returns the ledger record, or None if already folded -- or
    if it is left for later: the fold lock stayed busy, or an import of earlier sessions is
    under way (the session stays pending, and the import folds it once it is done, else the
    next session start does). That is checked before the lock is taken too, so that a fold
    never waits on an import's lock."""
    if import_blocks(ctx):
        return None
    with ctx.store.locked("fold", timeout=FOLD_LOCK_WAIT_S) as got:
        if not got or import_blocks(ctx):
            return None
        try:
            return fold_locked(ctx, session_id, transcript_path)
        except Busy:
            return None
        except Exception as e:                      # empstack: the sessions after it go on
            _leave_out(ctx, session_id, transcript_path, e)    # empstack
            return None                             # empstack


def _leave_out(ctx, session_id, transcript_path, error):       # empstack: this function
    """Note a session whose fold failed and never try it again: a second try would count what the
    first one had learned before it failed. `te doctor` names it."""
    sess = ctx.store.read(os.path.join("sessions", f"{session_id}.json")) or {}
    log = transcript_path or sess.get("transcript")
    _note(ctx.root, f"session {session_id} is left out of learning, its log {log} failed:\n"
                    + "".join(traceback.format_exception(error)))
    folded = ctx.store.read("folded.json") or {}
    folded[session_id] = {"at": time.time(), "transcript": log,
                          "error": f"{type(error).__name__}: {error}"[:200]}
    ctx.store.write("folded.json", folded)


def _messages(path):                                            # empstack: this function
    """(line, its message's id or None, its time or None) for each line of a Claude Code log."""
    with open(path, encoding="utf-8", errors="replace") as fh:
        for line in fh:
            try:
                ev = json.loads(line)
            except ValueError:
                ev = None
            is_message = isinstance(ev, dict) and ev.get("type") in ("user", "assistant")
            uid = ev.get("uuid") if is_message else None
            yield (line, uid if isinstance(uid, str) and uid else None,
                   trace.claude._epoch(ev.get("timestamp")) if is_message else None)


def uncounted(ctx, transcript, workdir):                        # empstack: this function
    """`transcript`, or for a fork, whose log starts with a copy of another session's messages
    under their own ids, a copy in `workdir` without those a folded log already counted."""
    if ctx.host.name != "claude" or not transcript or not os.path.exists(transcript):
        return transcript
    head = list(itertools.islice(((uid, at) for _, uid, at in _messages(transcript) if uid), 20))
    if not head:
        return transcript
    began = min((at for _, at in head if at), default=0)
    counted = set()
    for entry in (ctx.store.read("folded.json") or {}).values():
        log = entry.get("transcript") if isinstance(entry, dict) else None
        if not log or entry.get("error") or os.path.realpath(log) == os.path.realpath(transcript):
            continue
        try:
            # A log last written before the oldest of these messages cannot hold them.
            if os.path.getmtime(log) < began:
                continue
            seen = {uid for _, uid, at in _messages(log)
                    if uid and (at or 0) <= float(entry.get("at") or 0)}
        except OSError:
            continue
        if any(uid in seen for uid, _ in head):
            counted |= seen
    if not counted:
        return transcript
    out = os.path.join(workdir, os.path.basename(transcript))
    with open(out, "w", encoding="utf-8", newline="") as fh:
        fh.writelines(line for line, uid, _ in _messages(transcript) if uid not in counted)
    agents = os.path.join(os.path.splitext(transcript)[0], "subagents")
    if os.path.isdir(agents):
        shutil.copytree(agents, os.path.join(os.path.splitext(out)[0], "subagents"))
    return out


def fold_locked(ctx, session_id, transcript_path=None, imported=False, span=None):
    """`fold_session` for a caller that holds the "fold" lock (the history import holds it for
    its whole run). With `imported`, the session is one from the agent's history, read once
    and only to learn from (see `history`): it is scored against the tools its own log shows,
    no model is called, no deny rule is held, written or given back, and its ledger record and
    `folded.json` entry say `imported`. `span` is (started, ended) for a session the plugin
    never recorded."""
    sess_name = os.path.join("sessions", f"{session_id}.json")
    folded = ctx.store.read("folded.json") or {}
    if session_id in folded:
        return None
    sess = {} if imported else (ctx.store.read(sess_name) or {})
    if imported:
        transcript = transcript_path
    else:
        try:
            transcript = ctx.host.complete(transcript_path or sess.get("transcript"), session_id,
                                           sess.get("cwd") or ctx.repo.root, sess)
        except FoldLater:
            return None
    started, ended = span or (sess.get("started"), sess.get("ended"))
    record = {"kind": "session", "session_id": session_id, "host": ctx.host.name,
              "repo": ctx.repo.label, "folded_at": time.time(),
              "started": started, "ended": ended, "shadow": ctx.config.shadow}
    if imported:
        record["imported"] = True
    workdir = tempfile.mkdtemp(prefix="te-fold-")
    try:
        log = uncounted(ctx, transcript, workdir)              # empstack: `log` from here on
        trace_path = ctx.host.mechanism_trace(log, workdir) if log else None     # empstack
        try:
            prompts = ctx.host.prompt_count(log) if log else None                # empstack
        except (OSError, ValueError):
            prompts = None
        record["prompts"] = prompts
        if not trace_path:
            record["error"] = "transcript unreadable"
        else:
            run_dir = _run_dir(workdir, trace_path)
            # An earlier session is scored against the tools its own log shows (used, listed),
            # never today's catalog: a tool installed since would count as unused in it.
            catalog = {} if imported else load_catalog(ctx.root, ctx.host.name)
            adapter = LiveAdapter(ctx.host, ctx.repo.root, vocabulary=ctx.config.vocabulary,
                                  catalog=catalog, protect=ctx.config.toolprune_protect)
            facts_run = run_dir
            scoped = (ctx.host.name == "claude" and ctx.config.microskills_repo_scope
                      and ctx.config.microskills != "off")
            if scoped:
                runs = scoped_facts.partition(ctx, trace_path, workdir)
                _fold_routed_facts(ctx, runs, session_id, imported=imported)
                facts_run = runs.get(ctx.repo)
            with ctx.store.locked("mechanisms") as got:
                if scoped and not got:
                    raise Busy(f"could not lock micro-skills for {ctx.repo.label}")
                inj = (_fold_microskills(ctx, adapter, facts_run, session_id,
                                         injected=sess.get("injected_ids"), imported=imported)
                       if facts_run else None)
                # A session that ran no prompt is no evidence about the tools.
                unt = None if prompts == 0 else _fold_toolprune(
                    ctx, adapter, run_dir, session_id, transcript=log,           # empstack
                    workdir=workdir, prompts=prompts, imported=imported)
            record["injection"] = inj
            record["untool"] = unt
            if unt and unt.get("pending") and not imported:
                schedule_pending(ctx)
            if not imported:
                ctx.host.settle(transcript)
            usage = ctx.host.session_usage(log)                # empstack
            eff, priced_by = accounting.effective(usage)
            record.update({k: usage.get(k) for k in (
                "model", "requests", "input_tokens", "cache_read_input_tokens",
                "cache_creation_input_tokens", "output_tokens")})
            if usage.get("cache_creation_1h_input_tokens"):
                record["cache_creation_1h_input_tokens"] = usage["cache_creation_1h_input_tokens"]
            record["effective_tokens"], record["priced_by"] = eff, priced_by
        turns = sess.get("turns") or []
        record.update({
            "turns": len(turns),
            "nudges": int(sess.get("nudges", 0)), "aborts": int(sess.get("aborts", 0)),
            "injected_chars": int(sess.get("injected_chars", 0)),
            # A session from before the plugin ran under no deny list of its.
            "untool_applied": [] if imported else denylist.applied_for(
                ctx.store, ctx.repo.root, ctx.host.name),
            "overhead": {
                "optimizer_tokens": ((record.get("injection") or {}).get("optimizer_tokens")
                                     or 0),
                "spiral_judge_tokens": float(sess.get("judge_tokens", 0) or 0),
                "spiral_nudge_writer_tokens": float(sess.get("writer_tokens", 0) or 0)}})
        ctx.store.append("ledger.jsonl", record)
        entry = {"at": time.time(), "transcript": transcript}
        if imported:
            entry["imported"] = True
        folded[session_id] = entry
        ctx.store.write("folded.json", folded)
        # Re-read: the copy read above may be seconds old by now, and the same session, resumed
        # while this fold ran, may have hooks that wrote to it since (its turn, its source).
        cur = ctx.store.read(sess_name) if sess else None
        if isinstance(cur, dict):
            cur["folded"] = True
            ctx.store.write(sess_name, cur)
        return record
    finally:
        shutil.rmtree(workdir, ignore_errors=True)


def pending_sessions(ctx, exclude=(), stale_s=STALE_S, now=None):
    """Recorded sessions that ended (or went quiet) without being folded."""
    now = now or time.time()
    folded = ctx.store.read("folded.json") or {}
    out = []
    sess_dir = ctx.store.path("sessions")
    if not os.path.isdir(sess_dir):
        return out
    for name in sorted(os.listdir(sess_dir)):
        if not name.endswith(".json"):
            continue
        sid = name[:-5]
        if sid in folded or sid in exclude:
            continue
        sess = ctx.store.read(os.path.join("sessions", name)) or {}
        tp = sess.get("transcript") or ""
        try:
            quiet = now - ctx.host.last_active(tp, sess) >= stale_s
        except OSError:
            quiet = False
        if sess.get("ended") or quiet:
            out.append((float(sess.get("started") or 0), sid))
    # Oldest first: the sessions a migration hands over are folded in the order they ran.
    return [sid for _, sid in sorted(out)]


def spawn_fold(ctx, session_ids):
    """Fold sessions in a detached process (inline when TE_FOLD_SYNC=1, for tests). Not while
    an import of earlier sessions is under way: it folds them once it is done."""
    if not session_ids or import_blocks(ctx):
        return None
    if ctx.env.get("TE_FOLD_SYNC") == "1":
        return [fold_session(ctx, sid) for sid in session_ids]
    return ctx.spawn(["fold"] + [a for sid in session_ids for a in ("--session", sid)],
                     "fold.log")
