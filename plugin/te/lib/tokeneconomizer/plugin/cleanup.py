# empstack: this whole file.
"""What `te upkeep` clears out of the state root: values that versions up to 0.15.51.28 stored as
people typed them and up to 0.15.51.31 in the path of an address, and files nothing reads any more."""
import glob
import json
import os
import shutil
import sys
import tempfile
import time
import traceback

from .. import redact
from ..microskills import distiller, envfacts
from .config import _is_broken, load_config
from .store import Store

MARK = "masked.json"
VERSION = 2


def _each(root, *parts):
    # `merged/` keeps the directories a merge set aside, in the same layout one level down.
    for top in (("repos", "*"), ("merged", "*"), ("merged", "*", "*")):
        yield from glob.glob(os.path.join(glob.escape(root), *top, *parts))


def _rewrite(path, change):
    """`change(doc)` over a JSON object on disk, written back when it differs."""
    store, name = Store(os.path.dirname(path)), os.path.basename(path)
    doc = store.read(name)
    if not isinstance(doc, dict):
        return
    before = json.dumps(doc, sort_keys=True)
    doc = change(doc)
    if json.dumps(doc, sort_keys=True) != before:
        store.write(name, doc)


def _injection(doc):
    if doc.get("masked") and "://" not in (doc.get("rendered") or ""):
        return doc
    # The next fold renders the block again, from the cleaned facts.
    return dict({k: v for k, v in doc.items() if k != "facts"},
                rendered="", rendered_ids=[], masked=True)


def _session(doc):
    doc.pop("injected_text", None)
    redact.actions(doc.get("turn"))
    redact.actions(doc.get("closed_turn"))
    return doc


def mask_values(root, session=None):
    """Once per state root: take every value someone typed out of what is stored. `session`, the
    one that is starting, is left to the hooks, which hold its document. A file that fails is
    tried again at the next start."""
    store = Store(root)
    if (store.read(MARK) or {}).get("version", 0) >= VERSION:
        return
    failed = False
    # A merge sets the learned state that gave way aside in `premerge-*` (repos.py).
    for host in [*_each(root, "*"), *_each(root, "*", "premerge-*")]:
        if not os.path.isdir(host):
            continue
        jobs = [(os.path.join(host, "injection.json"), _injection)]
        for sub, change in ((envfacts.STATE_SUBDIR, envfacts.clean_state),
                            (distiller.STATE_SUBDIR, distiller.clean_state)):
            jobs += [(p, change) for p in _files(host, "mechanisms", sub)]
        jobs += [(p, _session) for p in _files(host, "sessions")
                 if os.path.basename(p) != f"{session}.json"]
        with Store(host).locked("mechanisms") as got:
            failed = failed or not got
            for path, change in jobs if got else ():
                try:
                    _rewrite(path, change)
                except Exception:
                    traceback.print_exc()
                    failed = True
        for path in _files(host, "judge"):      # what a turn's judge was asked, commands and all
            try:
                os.remove(path)
            except OSError:
                failed = failed or os.path.exists(path)
    if not failed:
        store.write(MARK, {"version": VERSION, "at": time.time()})


def drop_window(root):
    """Where neither the settings files nor the environment turn the paid proposer on, empty what
    it keeps of the last sessions' commands and outputs. What was learned from them stays."""
    for host in _each(root, "*"):
        held = [d for d in (host, *glob.glob(os.path.join(glob.escape(host), "premerge-*")))
                if _files(d, "mechanisms", distiller.STATE_SUBDIR)]
        repo_dir = os.path.dirname(host)
        if not held or any(_is_broken(os.path.join(d, "config.json")) for d in (root, repo_dir)):
            continue
        if any(c.enabled and "distiller" in c.microskills
               for c in (load_config(root, repo_dir=repo_dir, env=env) for env in ({}, None))):
            continue
        with Store(host).locked("mechanisms") as got:
            for path in (p for d in held if got
                         for p in _files(d, "mechanisms", distiller.STATE_SUBDIR)):
                _rewrite(path, lambda doc: dict(doc, window=[], raw_cmds=[]))


def _files(*parts):
    return glob.glob(os.path.join(glob.escape(os.path.join(*parts)), "*.json"))


KEEP_DAYS = 30


def prune_sessions(root, now=None):
    """Delete the session documents nothing waits for: folded, or their log is gone, and not
    written to for KEEP_DAYS. The judge's files go by age alone."""
    before = (time.time() if now is None else now) - KEEP_DAYS * 86400
    for host in filter(os.path.isdir, _each(root, "*")):
        store = Store(host)
        folded = store.read("folded.json") or {}
        for path in glob.glob(os.path.join(glob.escape(host), "sessions", "*.json")):
            if os.path.getmtime(path) > before:
                continue
            log = (store.read(path) or {}).get("transcript")
            if os.path.basename(path)[:-5] in folded or not (log and os.path.exists(log)):
                os.remove(path)
        for path in glob.glob(os.path.join(glob.escape(host), "judge", "*")):
            if os.path.getmtime(path) <= before:
                os.remove(path)


def drop_fold_copies(now=None):
    """Delete the working folders of folds that were killed. Where a link to the log cannot be
    made, as on Windows, they hold a copy of the whole conversation. A fold takes minutes."""
    before = (time.time() if now is None else now) - 3600
    for path in glob.glob(os.path.join(glob.escape(tempfile.gettempdir()), "te-fold-*")):
        if os.path.lexists(path) and os.lstat(path).st_mtime < before:
            shutil.rmtree(path, ignore_errors=True)


def prune_bytecode(prefix=None, plugin=None):
    """Delete the bytecode of plugin versions that are gone. Python keeps it under `prefix` by
    the path of the code, less its drive; each version has a folder of its own beside this one's."""
    prefix = prefix or sys.pycache_prefix
    plugin = plugin or os.path.abspath(os.path.join(os.path.dirname(__file__), *[".."] * 4))
    if not prefix:
        return
    versions = os.path.dirname(plugin)
    kept = os.path.join(prefix, os.path.splitdrive(versions)[1].lstrip("\\/"))
    for name in os.listdir(kept) if os.path.isdir(kept) else []:
        if not os.path.exists(os.path.join(versions, name)):
            shutil.rmtree(os.path.join(kept, name), ignore_errors=True)
