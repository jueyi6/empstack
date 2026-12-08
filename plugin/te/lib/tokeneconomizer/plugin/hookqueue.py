"""One session's hooks, one at a time.

An agent that calls tools in parallel runs their hooks in parallel too: Claude Code starts a
message's `PostToolUse` hooks together. Each hook reads the session document, folds its call in and
writes the document back, so without this the last writer wins and the loop guard's turn misses
calls.

`run` takes the session's lock before a hook's handler runs. A hook must not hold up the agent, so
it waits only a few seconds (`WAITS`). One that gets no lock by then saves its payload to the
session's queue and answers `{}`, and whoever holds the lock applies the queue: the holder after
its own event, every later hook before its own. An event leaves the queue before it is applied, so
it is applied at most once.

A queued hook has already answered, so what matters is what its answer would have been:

- `SessionStart` carries the injected facts, and `UserPromptSubmit` the repository map under
  `repomap=on`. These are not queued: they wait, and then run without the lock.
- A loop-guard decision reached on a replayed `PostToolUse` is held on the turn, and the turn's next
  `PostToolUse` acts on it (`LiveController.post_tool`). Nothing is counted until then, and a turn
  that ends first drops it: there is no one left to redirect.
- Every other answer is `{}`.

Locks and queues live under `<root>/locks/<host>/`, outside any repository's state: `sessions/` is
read as session records, and a session's repository can change under it (`repos`).

empstack: Claude Code's `PostToolUse` and `PostToolUseFailure` reach this plugin through
empstack's hooks module (hooks/lib/posttool.mjs), not a hook command. The module answers a call
whose answer is known to be `{}` itself and keeps its payload until this plugin's next hook, then
saves the calls it kept to the session's queue as one batch file, written in place, with no
rename (`_events`). One file rather than one per call, because on Windows the first read of each
file waits on the virus scanner. It runs this hook only for a call of a turn `mark` calls hot, or
one whose output could count as an error. The next hook applies the queue.
"""
import itertools
import json
import os
import re
import threading
import time

from .store import Store

# Seconds a hook waits for its session's lock. Each stays short of the shortest timeout any agent
# gives that hook (`plugin/hooks/*.json`), which a test pins: Codex allows SessionEnd 3 s.
WAITS = {"SessionStart": 10.0, "UserPromptSubmit": 5.0, "PostToolUse": 3.0,
         "PostToolUseFailure": 3.0, "Stop": 5.0, "SessionEnd": 1.0}
QUEUED = frozenset({"UserPromptSubmit", "PostToolUse", "PostToolUseFailure", "Stop", "SessionEnd"})
DRAIN_MAX_EVENTS = 200             # per drain, so one hook never replays without end
DRAIN_BUDGET_S = 8.0
# empstack: Stop applies the whole queue before it closes the turn, within this many seconds of
# asking for the lock; past them it closes the turn on what it applied, and the calls left
# are dropped (`LiveController.post_tool`). Claude Code allows the hook 20 s (hooks/hooks.json),
# Python's start takes about one, and 1000 queued calls 4.5 to 8 s on Windows.
STOP_BUDGET_S = 15.0
IDLE_S = 2 * 86400                 # a lock file or a queue left this long is removed
# empstack: queued files read at once, by this many threads. On Windows the first open of a file
# another process just wrote waits on the virus scanner, 5 to 20 ms; the waits overlap.
READ_AHEAD = 64
READERS = 32
# A queued file the hooks module may still be writing: it reads as broken JSON until it is whole.
WRITING_S = 5.0

_SEQ = itertools.count()


def _safe(text):
    return re.sub(r"[^A-Za-z0-9._-]", "_", str(text or "unknown"))[:200] or "unknown"


def _base(root, host):
    return os.path.join(root, "locks", _safe(host))


def _queue(root, host, sid):
    return os.path.join(_base(root, host), _safe(sid) + ".queue")


# empstack: the marker each path was last given here. Only a hook holding the session's lock
# changes it, and this process holds it, so a replay that would set it as it is skips the disk.
_MARKED = {}


def mark(ctrl, hot):
    """empstack: say whether the session's next tool call could get an answer other than `{}`.
    The hooks module runs this hook for every call while `<sid>.hot` is beside the lock. Never
    raises: a marker that cannot be changed stays as it was."""
    path = os.path.join(_base(ctrl.ctx.root, ctrl.host.name), _safe(ctrl.sid) + ".hot")
    if _MARKED.get(path) is hot:
        return
    _MARKED[path] = hot
    try:
        if hot:
            os.makedirs(os.path.dirname(path), exist_ok=True)
            open(path, "w", encoding="utf-8").close()
        else:
            os.remove(path)
    except OSError:
        pass


def discard(root, host, sid):
    """empstack: drop a session's queued events while TokenEconomizer is off, as its hooks then
    apply none; the hooks module cannot read its settings, so it queues them all the same."""
    queue = _queue(root, host, sid)
    try:
        names = os.listdir(queue)
    except OSError:
        return
    for name in names:
        try:
            os.remove(os.path.join(queue, name))
        except OSError:
            pass


def _being_written(path):
    try:
        return time.time() - os.path.getmtime(path) < WRITING_S
    except OSError:
        return False


def _queues(ctrl, event):
    """Is this event's answer always `{}`, so that the hook can leave it for another to apply?"""
    if event == "UserPromptSubmit" and ctrl.cfg.repomap == "on":
        return False
    return event in QUEUED


def enqueue(queue, payload):
    """Save one hook's payload to a session's queue; whether it was saved. Names sort by time; the
    pid and a sequence keep two saves in one clock tick apart (Windows' clock can repeat)."""
    try:
        os.makedirs(queue, exist_ok=True)
        name = f"{time.time_ns():020d}-{os.getpid():08d}-{next(_SEQ):06d}"
        tmp = os.path.join(queue, name + ".tmp")
        with open(tmp, "w", encoding="utf-8") as fh:
            json.dump(payload, fh)
        os.replace(tmp, os.path.join(queue, name + ".json"))
        return True
    except (OSError, TypeError, ValueError):
        return False


_BROKEN = object()
TOOL_EVENTS = ("PostToolUse", "PostToolUseFailure")


def _read(path):
    try:
        with open(path, encoding="utf-8") as fh:
            return json.load(fh)
    except (OSError, ValueError):
        return _BROKEN


def _each(fn, items):
    """`fn` of each item, in order, run on up to READERS threads at once. (concurrent.futures
    would cost the hook about 100 ms to import; threading is loaded already.)"""
    out, left = [None] * len(items), iter(range(len(items)))

    def work():
        for i in left:
            out[i] = fn(items[i])
    threads = [threading.Thread(target=work) for _ in range(min(READERS, len(items)))]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    return out


def _remove(path):
    try:
        os.remove(path)
        return True
    except OSError:
        return False


def _queued_at(name):
    """When the event was queued, in seconds, from its file name (`enqueue`)."""
    try:
        return int(name[:20]) / 1e9
    except ValueError:
        return None


def _events(name, payload):
    """empstack: a queued file's `(queued_at, payload)` events. `enqueue` saves one payload; the
    hooks module saves a batch, a list of `{"at": seconds, "payload": ...}`."""
    if isinstance(payload, dict):
        return [(_queued_at(name), payload)]
    if isinstance(payload, list):
        return [(item.get("at"), item["payload"]) for item in payload
                if isinstance(item, dict) and isinstance(item.get("payload"), dict)]
    return []


def _within(batches, room):
    """empstack: how many leading files' events fit in `room`; at least one, so a drain always
    moves on, at most one batch past its cap."""
    total = 0
    for n, events in enumerate(batches):
        total += len(events)
        if total > room:
            return max(n, 1)
    return len(batches)


def drain(ctrl, queue, deadline=None, limit=DRAIN_MAX_EVENTS):
    """Apply a session's queued events, oldest first, with the caller holding the session's lock:
    at most `limit` (None: all) before `deadline`. Each is removed before it is applied, so a
    crash loses it rather than applies it twice. empstack: the session document is written once
    for a run of tool calls rather than once per call."""
    done, deadline = 0, deadline or time.time() + DRAIN_BUDGET_S
    try:
        with ctrl.store.held(ctrl._sess_name()):
            while (limit is None or done < limit) and time.time() < deadline:
                try:
                    names = sorted(n for n in os.listdir(queue) if n.endswith(".json"))
                except OSError:
                    return
                if not names:
                    return
                names = names[:None if limit is None else limit - done]
                # Read, removed and applied a chunk at a time: a chunk once removed is applied
                # whole, so the deadline is looked at between chunks.
                for at in range(0, len(names), READ_AHEAD):
                    if time.time() >= deadline:
                        return
                    chunk = names[at:at + READ_AHEAD]
                    paths = [os.path.join(queue, n) for n in chunk]
                    payloads = _each(_read, paths)
                    # A file the hooks module is still writing waits for the next drain, and the
                    # events after it with it, so they apply in order.
                    waits = next((i for i, (path, payload) in enumerate(zip(paths, payloads))
                                  if payload is _BROKEN and _being_written(path)), len(chunk))
                    batches = [_events(n, p) for n, p in zip(chunk, payloads)]
                    end = waits if limit is None else min(waits, _within(batches, limit - done))
                    gone = _each(_remove, paths[:end])
                    for events, removed in zip(batches, gone):
                        if not removed:
                            continue
                        for queued_at, payload in events:
                            if payload.get("hook_event_name") not in TOOL_EVENTS:
                                ctrl.store.flush()
                            _replay(ctrl, payload, queued_at)
                            done += 1
                    if end < len(chunk):
                        return
    except OSError:
        ctrl._record_error()


def _replay(ctrl, payload, queued_at=None):
    """Run a queued event's handler; its answer goes nowhere, since the hook that queued it has
    answered. An error here is the queued hook's, so it must not fail the hook replaying it."""
    try:
        other = type(ctrl)(ctrl.ctx, payload)
        handler = other.handler(payload.get("hook_event_name") or "")
        if handler and other.sid == ctrl.sid:
            other.replaying = True
            other.queued_at = queued_at
            handler()
    except Exception:
        ctrl._record_error()


def _prune(base):
    """Remove the lock files and queues of long-idle sessions, at most once a day. empstack: a
    queue that holds events too, as a session that stopped mid-turn leaves them, tool output and
    all; its turn is long over."""
    now, marker = time.time(), os.path.join(base, ".pruned")
    try:
        if now - os.path.getmtime(marker) < 86400:
            return
    except OSError:
        pass
    try:
        for name in os.listdir(base):
            path = os.path.join(base, name)
            try:
                if now - os.path.getmtime(path) <= IDLE_S:
                    continue
                if name.endswith((".lock", ".hot")):   # empstack: a queue goes with its events
                    os.remove(path)
                elif name.endswith(".queue"):
                    for entry in os.listdir(path):
                        os.remove(os.path.join(path, entry))
                    os.rmdir(path)
            except OSError:
                pass
        open(marker, "w", encoding="utf-8").close()
    except OSError:
        pass


def run(ctrl, event, handler):
    """`handler`'s answer, with the session's other hooks kept out; `{}` when it was queued.
    empstack: Stop applies all of the turn's queued calls before it closes the turn, as far as
    `STOP_BUDGET_S` allows."""
    started = time.time()
    base = _base(ctrl.ctx.root, ctrl.host.name)
    name = _safe(ctrl.sid)
    queue = _queue(ctrl.ctx.root, ctrl.host.name, ctrl.sid)
    with Store(base).locked(name, timeout=WAITS.get(event, 3.0)) as got:
        if got:
            # Taking a lock writes nothing to its file, so its age would be the session's, and
            # `_prune` would remove the lock of a session older than IDLE_S while a hook holds
            # it: on POSIX the session's next hook would lock a new file and run beside it.
            try:
                os.utime(os.path.join(base, f".{name}.lock"))
            except OSError:
                pass
        _prune(base)
        if got:
            # empstack: Stop applies the whole queue before it closes the turn
            if event == "Stop":
                drain(ctrl, queue, started + STOP_BUDGET_S, limit=None)
            else:
                drain(ctrl, queue)
            try:
                return handler() or {}
            finally:
                drain(ctrl, queue, started + STOP_BUDGET_S if event == "Stop" else None)
    if _queues(ctrl, event) and enqueue(queue, ctrl.p):
        return {}
    return handler() or {}
