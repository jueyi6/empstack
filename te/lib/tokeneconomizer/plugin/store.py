"""JSON state on disk, written atomically and serialized across hook processes.

Two Claude Code sessions in one repository run their hooks concurrently, and a session's
background fold can overlap the next session's start. Every read-modify-write of shared state
therefore happens under an exclusive lock on a sibling lock file, and every write lands through a
temporary file and `os.replace`, so a reader never sees half a document. A session document is
written by that session's own hooks, which `hookqueue` runs one at a time, so it needs no lock here.

Locking uses `fcntl.flock`, and `msvcrt.locking` on Windows. Where neither is available the lock
degrades to a no-op rather than failing the hook: a lost update is recoverable, a crashed hook is
not.
"""
import contextlib
import json
import os
import time

try:
    import fcntl
except ImportError:          # pragma: no cover - Windows
    fcntl = None

try:
    import msvcrt
except ImportError:          # pragma: no cover - POSIX
    msvcrt = None

_WINDOWS = os.name == "nt"
# Seconds slept between tries on Windows: about 0.4 s in all before giving up.
_REPLACE_BACKOFF = (0.01, 0.02, 0.05, 0.1, 0.2)


def _try_lock(fh):
    """Take an exclusive lock on `fh` without blocking; raise OSError when it is held."""
    if fcntl is not None:
        fcntl.flock(fh.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
    else:
        fh.seek(0)
        msvcrt.locking(fh.fileno(), msvcrt.LK_NBLCK, 1)


def _unlock(fh):
    if fcntl is not None:
        fcntl.flock(fh.fileno(), fcntl.LOCK_UN)
    else:
        fh.seek(0)
        msvcrt.locking(fh.fileno(), msvcrt.LK_UNLCK, 1)


def _retrying(call):
    """`call()`, retried briefly on Windows, where a file another process holds or is replacing
    raises PermissionError (a hook reading it, an indexer, antivirus). POSIX renames over an
    open file, so there it is one call."""
    if _WINDOWS:
        for delay in _REPLACE_BACKOFF:
            try:
                return call()
            except PermissionError:
                time.sleep(delay)
    return call()


def _replace(src, dst):
    return _retrying(lambda: os.replace(src, dst))


# empstack: the text of each document this process wrote, by path, with the file's modification
# time and size as the write left it. A hook applying queued events reads back the session
# document it wrote a moment before, once per event; on Windows, opening a file just written
# takes about 10 ms (the virus scanner reads it first), and a stat does not.
_WROTE = {}


def _stamp(st):
    return st.st_mtime_ns, st.st_size


class Store:
    """One directory of JSON documents and append-only JSONL logs."""

    def __init__(self, base):
        self.base = os.path.abspath(base)
        # empstack: documents `held` keeps in memory, by name, as JSON text; None while none is.
        self._held = None

    def path(self, *parts):
        return os.path.join(self.base, *parts)

    def ensure(self, *parts):
        d = self.path(*parts)
        os.makedirs(d, exist_ok=True)
        return d

    def read(self, name, default=None):
        """The document, or `default` when it is missing or is not JSON. Any other failure is
        raised: taken for a missing document, a file another process has open would read as an
        empty state, and the caller's next write would replace the real one with it."""
        # empstack: a document this process wrote is read from memory while the file is unchanged
        if (self._held or {}).get(name) is not None:
            return json.loads(self._held[name])
        path = self.path(name)
        known = _WROTE.get(path)
        if known is not None:
            try:
                if _stamp(os.stat(path)) == known[0]:
                    return json.loads(known[1])
            except OSError:
                pass

        def load():
            with open(path, encoding="utf-8") as fh:
                return json.load(fh)
        try:
            return _retrying(load)
        except (FileNotFoundError, ValueError):
            return default

    def write(self, name, obj):
        # empstack: inside `held`, the document is written once, when the block ends
        if self._held is not None and name in self._held:
            self._held[name] = json.dumps(obj)
            return self.path(name)
        return self._write(name, obj)

    def _write(self, name, obj):
        target = self.path(name)
        os.makedirs(os.path.dirname(target), exist_ok=True)
        tmp = f"{target}.{os.getpid()}.tmp"
        text = json.dumps(obj, indent=2, sort_keys=True)
        _WROTE.pop(target, None)
        try:
            with open(tmp, "w", encoding="utf-8") as fh:
                fh.write(text)
            _replace(tmp, target)
            try:
                stamp = _stamp(os.stat(target))
            except OSError:
                stamp = None
            # The file as this write left it, not one another process put there since.
            size = len(text.encode("utf-8")) + (text.count("\n") if _WINDOWS else 0)
            if stamp is not None and stamp[1] == size:
                _WROTE[target] = (stamp, text)
        finally:
            try:
                os.unlink(tmp)
            except FileNotFoundError:
                pass
        return target

    @contextlib.contextmanager
    def held(self, *names):
        """empstack: the block's writes of `names` kept in memory and written once, at `flush` or
        when it ends. A hook applying a few hundred queued tool calls would rewrite the session
        document once per call, about 5 ms apiece on Windows."""
        self._held = dict.fromkeys(names)
        try:
            yield self
        finally:
            try:
                self.flush()
            finally:
                self._held = None

    def flush(self):
        """Write the documents `held` keeps, and go on holding them."""
        for name, text in (self._held or {}).items():
            if text is not None:
                self._held[name] = None
                self._write(name, json.loads(text))

    def append(self, name, record):
        target = self.path(name)
        os.makedirs(os.path.dirname(target), exist_ok=True)
        with open(target, "a", encoding="utf-8") as fh:
            fh.write(json.dumps(record, sort_keys=True) + "\n")

    def read_lines(self, name, limit=None):
        """Object records of a JSONL log, oldest first; the last `limit` when given."""
        out = []
        try:
            with open(self.path(name), encoding="utf-8") as fh:
                for line in fh:
                    try:
                        rec = json.loads(line)
                    except ValueError:
                        continue
                    if isinstance(rec, dict):
                        out.append(rec)
        except OSError:
            return []
        return out[-limit:] if limit else out

    @contextlib.contextmanager
    def locked(self, name="state", timeout=10.0):
        """Exclusive lock over `name` for the duration of the block; yields whether it was taken.

        Polls a non-blocking flock rather than blocking outright, so a stuck holder costs at most
        `timeout` seconds -- a hook must never hang the agent, and a hook's caller proceeds
        either way. A caller that must not run unlocked (the fold) checks the yielded flag."""
        os.makedirs(self.base, exist_ok=True)
        if fcntl is None and msvcrt is None:
            yield True
            return
        fh = open(self.path(f".{name}.lock"), "a+", encoding="utf-8")
        got = False
        deadline = time.time() + timeout
        try:
            while True:
                try:
                    _try_lock(fh)
                    got = True
                    break
                except OSError:
                    if time.time() >= deadline:
                        break
                    time.sleep(0.05)
            yield got
        finally:
            if got:
                _unlock(fh)
            fh.close()
