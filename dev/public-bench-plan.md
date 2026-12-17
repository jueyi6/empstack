# Public bench plan: empstack on Terminal-Bench

Planned 2026-12-17. Nothing has run. The rules below are fixed before the first batch; a change after a batch starts the bench over with a new date.

## Question

Does a Claude Code install with the whole empstack plugin, set up as the README tells a user to, finish the same Terminal-Bench tasks for less money than Claude Code alone? Only a cost claim is tested. Pass rates on Terminal-Bench 2.x sit around 80% for top models, so no pass-rate claim can come out of 30 tasks; passes are checked only so that a cheaper side that fails more gets no claim.

The node-semver `task-bench` is not used for the README: a no-tools `probe` showed Opus writes 5 of its 10 fixes from memory.

## Sides

- **On**: the plugin files of one commit, loaded as a local plugin, and the state `/empstack:setup` leaves when its offers are accepted: the `empstack:slim` main agent and default switches. Python 3.10+ and Node 22.18+ are installed in the task container before the agent starts, because setup requires them. The plugin is identified by the hash of its files (`pluginHash` in `dev/tools/task-bench.mjs`).
- **Off**: the same Claude Code version with no plugin.
- Both: the same Agent SDK runner, model, effort, options and container, with project and local settings only and no MCP servers.

Installing Python and Node adds setup time to the on side, not tokens; cost is read from the session's own usage.

## Tasks

Terminal-Bench 2.x, the version pinned in the workflow (2.1 if it is out, for its fixed tasks). Before any run, a fixed seed draws 30 tasks from the full set; the list and the seed are committed here. Opus runs the first 20 of that list.

## Models and order

1. Sonnet 5.5, medium effort, 30 pairs.
2. Opus 5.5, medium effort, 20 pairs, only if Sonnet's claim holds.

Each pair is one run per side, the side that starts alternating by task.

## Batches

Sonnet runs in batches of 4, 12 and 30 pairs (Opus: 4, 12, 20). A batch may stop the bench, never declare success:

- after 4: stop if on costs more in 3 or 4 pairs;
- after 12: stop if on costs more in 8 or more;
- success is judged only on the full set.

A stop means empstack is improved first and the bench starts over. Earlier batches count only if the plugin hash, Claude Code version, harness and flags are unchanged.

## Judging (full set only)

- **Cost**: on is cheaper in at least 20 of 30 pairs (Opus: 15 of 20), and the 95% bootstrap interval of the median paired log cost ratio lies below 0.
- **Passes**: no claim if pairs that only off passed outnumber those only on passed by 4 or more (Opus: 3).
- A run that ends on an error (crash, timeout of the harness, rate limit, sign-in failure) is rerun; nothing is judged until every pair has a result. A task timeout inside the task's own limit is a fail, not an error.
- Beyond those reruns, no pair is dropped for how a run went. A run that loops or runs long counts at its cost: the median and the pair count already keep one extreme pair from deciding, and a side that loops more is part of what it costs. Dropping such pairs after seeing them is how Token Optimizer's Terminal-Bench subset got its interval below 0.
- Thrash is reported, not judged: per side, the runs that cost 3× or more the other side of their pair.
- Recorded per run: pass, cost, turns, tokens (input, cache write, cache read, output), context at the end and at its peak, seconds, plugin hash, Claude Code version.
- Recorded per on run, how often each empstack mechanism fired: folds (`empstack-fold-*` files in the session's `tool-results` folder), hook notes (`hook_additional_context` attachments in the transcript, by their opening words) and refusals (tool results that open with `[empstack`). A pair is read on two levels: did the mechanism fire, and did the whole run's cost move. A stop names what to improve only through these counts; a run where nothing fired is evidence about the base cost, not about a mechanism.

## What the README may say

If both rules hold: the cost ratio with its interval, the pass counts, the model, effort, task count, Terminal-Bench version and a link to the raw results. A result against empstack is not published; it goes into improving the plugin.

## Running it

- **Where**: GitHub Actions, Linux runners (4 vCPU, 16 GB, 6-hour job limit). Terminal-Bench's longest agent timeout is 3 h 20 min; its images are prebuilt on Docker Hub.
- **Auth and money**: the subscriber API credits that come with a Max ($100 a month) or Ultra ($200) plan, claimed under claude.ai Settings > Billing into a Console organization, used through an API key of that organization in a workspace with its own spend limit. They expire each billing cycle and the bench's ones are this plan's Ultra $200: the bench runs early in a cycle, before other work spends them, with its workspace cap set to what the batch needs. Sonnet's 30 pairs and Opus's 20 may fit one cycle; the smoke run's cost per run decides. The credits cover the API and the Agent SDK but list Claude Code as not covered, so runs go through the Agent SDK, not `claude -p`. A subscription token is not used: the consumer terms allow scripted access only through an API key or where Anthropic explicitly permits it. Cloud trial credits do not help: Google's $300 trial excludes partner models such as Claude on Vertex, and AWS credits other than Activate exclude Marketplace charges, which Claude on Bedrock is.
- **Harness**: Harbor with a custom agent (`--agent-import-path`) that installs Node, Python and the Agent SDK in the task container and runs one SDK query per task, the same runner on both sides: Claude Code's preset system prompt and tools, `settingSources` limited to project and local, and on the on side the plugin loaded as a local plugin with the slim agent. The runner writes the SDK's message stream, which carries the same per-response usage as `claude -p`.
- **Results**: each job uploads its trial folders as an artifact, with the session's transcript and `tool-results` folder copied out of `~/.claude/projects` in the container; a script turns them into the rows above and applies the judging rules.

## Before the first batch

1. The plugin work in progress lands, and the plugin hash to bench is recorded.
2. Smoke run: one task, both sides, Sonnet low effort. It passes when the on side's stream shows empstack's hooks and slim agent loaded, both sides report cost, and the Console shows the runs paid from the subscriber credits.
3. Cost per run from the smoke run sets the budget check: Sonnet 30 pairs is 60 runs, Opus 20 pairs is 40.
