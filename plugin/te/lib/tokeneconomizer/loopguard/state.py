"""What the loop guard reads off a trajectory: a per-call fold of its failure-loop signals.

`SpiralState` is updated once per completed tool call and keeps only counts and a short,
leakage-safe action log: edits per file, files edited, error outputs, verification runs, and how
often a failure repeats one seen before (`stagnation`, the signal that separates a loop from a
hard but productive grind). `completed_calls` turns one streamed line of any agent's output into
the calls it completes, so the same fold runs live and over a saved log.
"""
import hashlib
import json
import re

from ..redact import command_line, keys # empstack
from ..trace import load_trajectory as _load_trajectory, tool_kind

# An output that RAN code to verify behavior (the test/repro step of the edit->test
# loop).
TEST_RUN_RE = re.compile(
    r"(runtests(\.py)?|\bpytest\b|py\.test|manage\.py\s+test|python\s+-m\s+unittest|"
    r"\btox\b|\bnox\b|\btrial\b|python\d?\s+-c\b)", re.IGNORECASE)
ERR_RE = re.compile(
    r"(Traceback \(most recent call last\)|\b\w*Error\b|\bFAILED\b|\bassert\b|"
    r"Exception|errors during collection|"
    # Other ecosystems' failing-test summaries, which name no error: TAP (`node --test`)
    # `# fail 2` and `not ok 3`, mocha's and rspec's counts, JUnit's, and Go's `--- FAIL: T`
    # and `FAIL<tab>pkg` (not unittest's `FAIL: test_x`, which would change the line a Python
    # failure is known by, and so which failures count as repeats).
    r"^[#\u2139] fail [1-9]|^not ok \d|\b[1-9]\d* (?:failing|failures?)\b|Failures: [1-9]|"  # empstack: node's spec reporter
    r"^(?-i:--- FAIL: |FAIL\t|FAIL$)|"  # empstack: the next two lines
    r"\uc624\ub958(?!\s*0)|\uc608\uc678|\uc2e4\ud328(?!:\s*0)|"  # empstack: Korean error, exception, failure
    # empstack: Korean "cannot be found", "is not recognized", cmd's "not a batch file"; the Store's python stub
    r"\ucc3e\uc744 \uc218 \uc5c6|\uc778\uc2dd\ub418\uc9c0 \uc54a|\ubc30\uce58 \ud30c\uc77c\uc774 \uc544\ub2d9|"  # empstack
    r"^curl: \(\d+\) |^npm ERR!|^Cannot connect to the Docker daemon|\bBUILD FAILURE$|, errors occurred!|"  # empstack
    r"^\u2716 \d+ problems? \([1-9]|\bcompiled with [1-9]\d* errors?\b|\.rb:\d+:in .{0,300}\([\w:]+\)[ \t\r]*$|"  # empstack
    r"was not found; run without arguments)", re.IGNORECASE | re.MULTILINE)  # empstack
# empstack: a line that has the shape of a failure. Where the exit status is unknown the word alone is not enough:
# printed source, a passing test's name and a commit subject have it too.
_FAILED_SHAPE_RE = re.compile(  # empstack
    r"^[ \t]*(?:Traceback \(most recent call last\)|(?:E\s+|Uncaught |Caused by: )?[\w.$]*(?:Error|Exception)"  # empstack
    r"(?: \[\w+\])?(?::|$)|FAILED\b|FAIL(?:\t|$)|--- FAIL: |not ok \d|[#\u2139] fail [1-9]|"  # empstack
    r"(?:\d+ examples?, )?[1-9]\d* (?:failing|failures?)\b)|"  # empstack: rspec's `5 examples, 2 failures`
    r"^(?:\S+ )?(?:fatal )?(?:error|\uc624\ub958)(?:\[\w+\]| \w+)?:|Failures: [1-9]|"  # empstack
    # empstack: docker, pip and psql, webpack, vite, maven, gradle, cmake, npm, curl, eslint, java, php, ruby
    r"^(?:(?:psql:|#)\S+ )?ERROR(?::(?! pip's dependency resolver )| in )|^error during build:|^\[ERROR\] |^(?:FAILURE: )?(?:Build failed with|BUILD FAILED)|"  # empstack
    r"^CMake Error\b|^npm (?:error|ERR!) |^curl: \(\d+\) |^[ \t]*\d+:\d+\s+error\s|^\u2716 \d+ problems? \([1-9]|"  # empstack
    r"^Exception in thread |^(?:PHP )?(?:Fatal|Parse) error: |^.{1,300}?\.rb:\d+:in .{0,300}\([\w:]+\)[ \t\r]*$|"  # empstack
    r"^(?:docker: )?Error response from daemon: |^Cannot connect to the Docker daemon|^\[INFO\] BUILD FAILURE|"  # empstack
    r"^make(?:\[\d+\])?: \*\*\* |^-- Configuring incomplete, errors occurred!|^webpack .*\bcompiled with [1-9]\d* errors?\b|"  # empstack
    r"\ucc3e\uc744 \uc218 \uc5c6|\uc778\uc2dd\ub418\uc9c0 \uc54a|\ubc30\uce58 \ud30c\uc77c\uc774 \uc544\ub2d9|"  # empstack
    r"was not found; run without arguments", re.MULTILINE)  # empstack
# empstack: a line of a failed run that is about a test that passed.
_PASSED_LINE_RE = re.compile(r"^\s*(?:[\u2714\u2713\u221a]|ok\b|PASS\b|# Subtest\b)|\bPASSED\b")  # empstack
# empstack: a line that says a check failed and not which, so that different failures share it.
_VAGUE_LINE_RE = re.compile(  # empstack
    r"^\s*(?:Traceback \(most recent|(?:E\s+)?AssertionError(?: \[ERR_ASSERTION\])?:?\s*"  # empstack
    r"(?:Expected (?:values|\"actual\") .*|The expression evaluated .*)?$|"  # empstack
    r"[#\u2139] fail\b|FAILED \(|FAIL$|\d+ (?:failing|failures?)\b|Tests:)")  # empstack
# empstack: the line on which jest, vitest, node, mocha, rspec or PHPUnit names a test that failed, and the time it took.
_FAILED_TEST_RE = re.compile(  # empstack
    r"^\s*(?:(?:[\u25cf\u2715\u2716\u2717\u00d7]|\d+\))\s+(?!failing tests:)\S|FAIL\s+\S+ > )")  # empstack
_TOOK_RE = re.compile(r"\s\(?\d+(?:\.\d+)? ?m?s\)?\s*$")  # empstack
# empstack: how many failures a runner, compiler or linker says are left; its last count is the whole run's.
_FAILS_LEFT_RE = re.compile(  # empstack
    r"\b[1-9][0-9]* (?:tests? )?(?:failed|failing|failures?|fail)\b|[#\u2139] fail [1-9][0-9]*|"  # empstack
    r"\b[Ff]ailures[:=] ?[1-9][0-9]*|\bFailed:\s+[1-9][0-9]*|\bFound [1-9][0-9]* errors?\b|\u2716 [1-9][0-9]* problems?")  # empstack
# empstack: the number mocha, rspec and PHPUnit give each failure in their list, left where a filter cut the count off.
_NUMBERED_RE = re.compile(r"^[ \t]*[1-9][0-9]*\) \S", re.MULTILINE)  # empstack
_EDIT_TOOLS = ("edit", "str_replace", "create")
# Tools whose output is the content of files, not the outcome of running anything: a test file
# full of `assert` read back is not a failure, nor is reading it twice a repeated one.
_CONTENT_TOOLS = ("view", "grep", "glob")

# Normalize agent-specific tool names to the copilot-style canonical names the folding
# logic below keys on, so ONE code path handles both the Copilot stream schema and Claude
# Code's stream-json (which names tools Bash/Read/Edit/Write/Grep/Glob/MultiEdit). Unknown
# names pass through unchanged.
_TOOL_CANON = {
    "bash": "bash", "shell": "bash", "powershell": "bash",
    "read": "view", "view": "view",
    "grep": "grep",
    "glob": "glob",
    "edit": "edit", "multiedit": "edit", "str_replace": "edit",
    "apply_patch": "edit",
    "write": "create", "create": "create",
}


def canon_tool(name):
    return _TOOL_CANON.get(tool_kind(name), name or "?")


def completed_calls(line, pend):
    """Schema-agnostic fold of ONE streamed JSONL line into completed (name, args, result)
    tool calls, so the live guards work for BOTH the Copilot stream
    (tool.execution_start/complete) AND Claude Code's stream-json (assistant.tool_use /
    user.tool_result). `pend` is a caller-owned dict {callId -> {name,args}} carried across
    lines to pair a start/tool_use with its later complete/tool_result. Yields a list of
    completed calls finished on THIS line (0, 1, or — for a Claude user msg batching
    several tool_results — more). Tool names are canonicalized so downstream keying is
    uniform; unpaired results fall back to name '?'."""
    try:
        ev = json.loads(line)
    except Exception:
        return []
    if not isinstance(ev, dict):
        return []
    t = ev.get("type")
    out = []
    # ---- Codex exec --json schema ----
    if t == "item.completed":
        item = ev.get("item") or {}
        kind = item.get("type")
        if kind == "command_execution":
            out.append(("bash", {"command": item.get("command") or ""},
                        item.get("aggregated_output") or ""))
        elif kind == "file_change":
            changes = item.get("changes") or []
            paths = [c.get("path") for c in changes
                     if isinstance(c, dict) and c.get("path")]
            out.append(("edit", {"path": paths[0] if paths else "",
                                  "paths": paths, "changes": changes}, ""))
        return out
    # ---- Copilot schema ----
    if t == "tool.execution_start":
        d = ev.get("data", {}) if isinstance(ev.get("data"), dict) else {}
        pend[d.get("toolCallId")] = {"name": d.get("toolName"),
                                     "args": d.get("arguments", {}) or {}}
        return out
    if t == "tool.execution_complete":
        d = ev.get("data", {}) if isinstance(ev.get("data"), dict) else {}
        info = pend.pop(d.get("toolCallId"), {"name": "?", "args": {}})
        res = d.get("result") or {}
        c = res.get("content") if isinstance(res, dict) else ""
        out.append((canon_tool(info["name"]), info.get("args") or {},
                    c if isinstance(c, str) else ""))
        return out
    # ---- Claude Code stream-json schema ----
    if t == "assistant":
        for b in (ev.get("message", {}) or {}).get("content", []) or []:
            if isinstance(b, dict) and b.get("type") == "tool_use":
                pend[b.get("id")] = {"name": b.get("name"),
                                     "args": b.get("input", {}) or {}}
        return out
    if t == "user":
        for b in (ev.get("message", {}) or {}).get("content", []) or []:
            if isinstance(b, dict) and b.get("type") == "tool_result":
                info = pend.pop(b.get("tool_use_id"), {"name": "?", "args": {}})
                c = b.get("content")
                if isinstance(c, list):  # content can be a list of text blocks
                    c = "\n".join(x.get("text", "") for x in c if isinstance(x, dict))
                out.append((canon_tool(info["name"]), info.get("args") or {},
                            c if isinstance(c, str) else ""))
        return out
    return out


def basename(p):
    """The last component of a path in either separator: Claude Code on Windows names the file
    an edit tool changed `C:\\repo\\pkg\\mod.py`, and a shell edit of it `pkg/mod.py`."""
    return p.replace("\\", "/").rstrip("/").split("/")[-1] if p else (p or "")


def _failure_sig(text):
    """A normalized signature of a failing output: drop numbers/addresses/paths so two
    runs that fail the SAME way hash identically (used to detect 'no progress' — the
    same failure recurring after edits). Leakage-safe: a hash, never the content."""
    if not text:
        return None
    # empstack: the first line that says which failure it is. With none, the lines around the first vague one name it:
    # node prints the test's name above `Expected values to be strictly equal:`, and the values below.
    said = [ln for ln in text.splitlines() if ln.strip()]  # empstack
    found = [i for i, ln in enumerate(said) if ERR_RE.search(ln) and not _PASSED_LINE_RE.search(ln)]  # empstack
    if not found:  # empstack
        return None
    named = next((said[i] for i in found if not _VAGUE_LINE_RE.search(said[i])), None)  # empstack
    if named is None:  # empstack
        named = "\n".join(said[max(0, found[0] - 1):found[0] + 5])  # empstack
    # empstack: the rest is often the same whichever test failed: jest's `Test Suites: 1 failed`, vitest's `Failed Tests 1`
    test = next((_TOOK_RE.sub("", ln) for ln in said if _FAILED_TEST_RE.search(ln)), "")  # empstack
    named = test + "\n" + named  # empstack
    return _digest(re.sub(r"0x[0-9a-f]+|\d+|/[^\s:]+", "", named).strip())  # empstack: keeps pytest's `::test_name`


def _fails_left(text):  # empstack: the function
    """How many failures are left: the runner's own count ("said"), else the number of the last one in its list
    ("numbered"), else the lines that name one ("lines")."""
    said = _FAILS_LEFT_RE.findall(text)
    if said:
        return "said", int(re.search(r"[0-9]+", said[-1]).group(0))
    listed = _NUMBERED_RE.findall(text)
    if listed:
        return "numbered", int(re.search(r"[0-9]+", listed[-1]).group(0))
    return "lines", sum(1 for ln in text.splitlines() if ERR_RE.search(ln) and not _PASSED_LINE_RE.search(ln))


def _digest(text):  # empstack: split from _failure_sig
    # empstack: the letter first, as in spiral.mjs, where a key that reads as a number would be listed before the others
    return "e" + hashlib.md5(text.encode("utf-8", "replace")).hexdigest()[:9]  # empstack


class SpiralState:
    """Compact, incremental fold of one trajectory's spiral signals. Cheap to update
    per event so it can run live."""
    __slots__ = ("turns", "edit_counts", "edit_order", "error_outputs",
                 "test_runs", "fail_sigs", "repeated_fail_sigs", "recent", "fail_runs", "fails_left",
                 "fail_reach", "since")  # empstack: the last four

    def __init__(self):
        self.turns = 0
        self.edit_counts = {}        # basename -> #edits
        self.edit_order = []         # ordered basenames of edit targets
        self.error_outputs = 0       # tool outputs carrying an error/failure marker
        self.test_runs = 0           # code-execution verification steps
        self.fail_sigs = {}          # failure signature -> count
        self.repeated_fail_sigs = 0  # # of failing outputs that REPEAT an earlier sig
        self.recent = []             # leakage-safe rolling log of recent actions (for the
                                     # LLM trace-judge); process-only, never fix content
        self.fail_runs = {}          # empstack: what ran, hashed -> {failure signature: count}
        self.fails_left = {}         # empstack: what ran, hashed -> the fewest failures it had, by how they were counted
        self.fail_reach = {}         # empstack: what ran, hashed -> the test runs whose pass covers it, hashed
        self.since = ""              # empstack: "failed" from a failure to the next edit, "undone" once a file was put back in it

    # ---- derived signals ----
    @property
    def edit_churn(self):
        return max(self.edit_counts.values()) if self.edit_counts else 0

    @property
    def distinct_edit_files(self):
        return len(self.edit_counts)

    @property
    def stagnation(self):
        """Fraction of failing outputs that repeat an earlier identical failure (the
        agent edited but the SAME failure came back = no progress). 0 when no fails."""
        total = sum(self.fail_sigs.values())
        return (self.repeated_fail_sigs / total) if total else 0.0

    def _settle(self, ran):  # empstack: the function
        """The failures that `ran` had are over and count no more."""
        self.fails_left.pop(ran, None)
        self.fail_reach.pop(ran, None)
        for sig, n in self.fail_runs.pop(ran, {}).items():
            left = self.fail_sigs[sig] - n
            self.repeated_fail_sigs -= min(n, self.fail_sigs[sig] - 1)
            self.error_outputs -= n
            if left:
                self.fail_sigs[sig] = left
            else:
                del self.fail_sigs[sig]

    def update(self, tool_name, args, result_text, failed=None, work="", folder="",
               covers=(), within=(), change=""):  # empstack: from work on
        """Fold one completed tool call into the state. `failed` is what the agent reported
        about the call -- True for a non-zero exit or a tool error, False for success, None when
        it did not say -- and decides whether its output can be a failing one: a call known to
        have succeeded is not, a content tool only when the tool itself failed, and otherwise
        the output's own markers decide. empstack: `work` names what a command ran and `folder`
        where, if its `cd` says, from the innermost folder out; once it passes, or fewer failures are left than ever before,
        the failures it had are over and count no more. So they are when a wider run passes (one of its `covers` is `within` the
        failed one's) after an edit, but not when files were only put back (`change` is "undo", for an edit "edit")."""
        self.turns += 1
        ran = _digest(work) if work else ""  # empstack
        place = "/".join([ran] + [_digest(part) for part in folder.split("/")]) if ran and folder else ran  # empstack
        if change == "edit":  # empstack
            self.since = ""  # empstack
        elif change and self.since == "failed":  # empstack
            self.since = "undone"  # empstack
        if ran and failed is False and self.since != "undone":  # empstack: `cd b` and `cd /r/b` may be one folder, and a pass without a `cd` stand in any
            # With no edit since a failure, a part that is red alone leans on the other tests.
            passed = set() if self.since else {_digest(name) for name in covers}  # empstack
            for key in list(self.fail_runs):  # empstack
                known, slash, where = key.partition("/")  # empstack
                at = (ran if passed.intersection(self.fail_reach.get(key, ())) else known) + slash + where  # empstack
                if (at + "/").startswith(place + "/") or (place + "/").startswith(at + "/"):  # empstack
                    self._settle(key)  # empstack
        args = args if isinstance(args, dict) else {}
        tool_name = canon_tool(tool_name)   # accept Copilot- or Claude-named tools
        action = tool_name or "?"
        if tool_name in _EDIT_TOOLS:
            # A patch names every file it changes in `paths`; any other edit names one.
            paths = args.get("paths")
            if not isinstance(paths, (list, tuple)) or not paths:
                paths = [args.get("path") or args.get("filePath") or args.get("file_path")
                         or args.get("relative_path")]
            names = list(dict.fromkeys(basename(p) for p in paths if isinstance(p, str)))
            names = [b for b in names if b]
            for b in names:
                self.edit_order.append(b)
                self.edit_counts[b] = self.edit_counts.get(b, 0) + 1
            if names:
                action = f"edit {', '.join(names)}"
        cmd = args.get("command", "") if tool_name == "bash" else ""
        if cmd:
            action = f"$ {command_line(cmd)}"        # empstack: no value typed into it
            if TEST_RUN_RE.search(cmd):
                self.test_runs += 1
        elif tool_name in ("grep", "glob"):
            action = f"{tool_name} {keys(str(args.get('pattern') or ''))[:40]}"  # empstack: keys
        elif tool_name == "view":
            action = f"view {basename(args.get('path') or args.get('file_path') or '')}"
        fail = None
        can_fail = failed is True if tool_name in _CONTENT_TOOLS else failed is not False
        if failed is None and not _FAILED_SHAPE_RE.search(result_text or ""):  # empstack
            can_fail = False  # empstack
        if result_text and can_fail and ERR_RE.search(result_text):
            if ran:  # empstack: the block
                self.since = "undone" if change == "undo" else "failed"
                how, n = _fails_left(result_text)
                fewest = self.fails_left.get(place, {})
                if n < fewest.get(how, 0):
                    self._settle(place)
                self.fails_left[place] = {**fewest, how: min(n, fewest.get(how, n))}
            self.error_outputs += 1
            sig = _failure_sig(result_text)
            if sig:
                fail = sig
                if sig in self.fail_sigs:
                    self.repeated_fail_sigs += 1
                self.fail_sigs[sig] = self.fail_sigs.get(sig, 0) + 1
                if ran:  # empstack
                    runs = self.fail_runs.setdefault(place, {})  # empstack
                    runs[sig] = runs.get(sig, 0) + 1  # empstack
                    if within:  # empstack
                        self.fail_reach[place] = [_digest(name) for name in within]  # empstack
        # rolling leakage-safe action log (tool name / command / search / error-SIGNATURE
        # only — no file contents, edit bodies, or view output), capped to recent window.
        tag = f"  [err#{fail}]" if fail else ""
        self.recent.append(f"{self.turns:>3}: {action}{tag}")
        if len(self.recent) > 40:
            self.recent = self.recent[-40:]

    def recent_digest(self, n=24, envelope=None):
        """A compact, LEAKAGE-SAFE digest of the agent's RECENT PROCESS (last n actions)
        for the LLM trace-judge: commands/searches/edited-basenames and error-SIGNATURE
        markers only — never fix content, edit bodies, view output, or the issue text.
        `envelope` (this repo's typical resolved-task length) is passed as CONTEXT so the
        judge can recognize an abnormally-long trajectory as a likely dead-end."""
        head = (f"turns={self.turns} edit_churn={self.edit_churn} "
                f"distinct_edit_files={self.distinct_edit_files} "
                f"error_outputs={self.error_outputs} test_runs={self.test_runs} "
                f"repeated_identical_failures={self.repeated_fail_sigs} "
                f"stagnation={self.stagnation:.2f}")
        if envelope:
            ratio = self.turns / envelope if envelope else 0
            head += (f"\nrepo_context: tasks here usually RESOLVE within ~{envelope:.0f} "
                     f"turns; this trajectory is at {self.turns} turns = {ratio:.1f}x that "
                     f"typical length. Tests are still NOT green. A trajectory far past "
                     f"the typical resolved length with recurring failures is likely a "
                     f"dead-end loop, even if it touches many files.")
        return head + "\nRecent actions (oldest->newest):\n" + "\n".join(self.recent[-n:])

    def snapshot(self):
        return {"turns": self.turns, "edit_churn": self.edit_churn,
                "distinct_edit_files": self.distinct_edit_files,
                "error_outputs": self.error_outputs, "test_runs": self.test_runs,
                "stagnation": round(self.stagnation, 3),
                "repeated_fail_sigs": self.repeated_fail_sigs}


def state_from_trajectory(path, load_trajectory=None):
    """The final `SpiralState` of a saved session log (`trace.load_trajectory` by default)."""
    load_trajectory = load_trajectory or _load_trajectory
    st = SpiralState()
    for name, args, res, ok in load_trajectory(path):
        st.update(name, args, res, failed=None if ok is None else not ok)
    return st
