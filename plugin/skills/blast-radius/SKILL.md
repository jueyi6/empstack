---
name: blast-radius
description: Prove a change safe for readers no test covers, such as stored data, another process or language, a library's behavior or timing.
disable-model-invocation: true
---

# Blast radius

Find what a change breaks somewhere else, before it ships. Listing callers is not the job. The job is the breakage grep won't show you.

## Proof levels

A writeup that sounds right proves nothing. For each fact the change's safety depends on, go as high as is cheap, and say which level it reached.

1. **Said.** You said so. Worthless on its own.
2. **Pointed.** You pointed at the line: a real `file:line`, or the library's own source.
3. **Reasoned.** You walked the failure step by step and showed it can't be reached.
4. **Ran.** A script or test calls the real code and fails loud if you're wrong. Usually one small script that imports the library the app ships and calls the function you're worried about.
5. **Reproduced.** You reproduced it in the running app.

## Steps

1. Read the change: the diff, the symbols it adds, changes, and deletes, and what it now does differently, including the part the diff doesn't spell out. Pull the PR and its commits.
2. Find the one fact it's safe because of. Most risky-looking changes are safe because of a single fact, like "this call only drops already-dead cache entries". If it holds, most risky cases clear at once. Spend your time here, not on a list of maybes.
3. Look where grep stops. Read the source of the library you call, and check its pinned version and any local patch. Work out when things run: microtasks, unmount and teardown, and the render timing of the UI framework in use, such as React, Solid, or Vue. Follow what a symbol search misses: the JSON an API returns, a DB column, a wire format, another language reading the same bytes, a feature flag, code three hops downstream.
4. Weigh each risk honestly: a real chance of happening and a real cost if it does. Keep the risks you confirmed, and list the ones you checked and cleared separately. Cite a real `file:line`. A search that finds nothing is still an answer. Never make up a caller or an API.
   - A big or wide change → ask more than one model the same question with the **interrogate** fan-out, and keep every risk a run proves, not one model's list.
5. Prove the one fact. Write a script or test that runs the real code, run it, and paste what happened.

## Reply

Write it through **unslop**, cite real code, and strip anything private before it goes anywhere public.

- **What it does.** What changed, including the part that isn't obvious.
- **The one fact it's safe because of.** State it, name the level it reached, and show the proof. If you couldn't prove it, write unproven.
- **Risks.** Each names how it breaks, the `file:line`, how likely and how bad, and how to check. Paste the proof for the ones that matter.
- **Cleared.** What you checked and why it's fine.
- **Before you merge.** The cheapest test or repro that catches the real bug, including the script you wrote.
