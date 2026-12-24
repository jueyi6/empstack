# empstack: this whole file.
"""What `te upkeep` clears out of the state root: values that versions up to 0.15.51.28 stored as
people typed them, and files nothing reads any more."""
import glob
import json
import os
import time
import traceback

from .. import redact
from ..microskills import distiller, envfacts
from .store import Store

MARK = "masked.json"
VERSION = 1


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
    if doc.get("masked"):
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


def _files(*parts):
    return glob.glob(os.path.join(glob.escape(os.path.join(*parts)), "*.json"))
