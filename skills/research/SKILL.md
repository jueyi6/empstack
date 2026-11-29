---
name: research
description: Investigate a question against primary sources and save the findings as a cited Markdown file in the repo.
disable-model-invocation: true
---

Spawn one `general-purpose` agent with `Switch: research` so you keep working while it reads. List it in the task's delegation plan. For a question two or three fetches settle, do it yourself.

Its job:

1. Investigate against **primary sources** (official docs, source code, specs, first-party APIs), not a write-up of them. Follow every claim back to the source that owns it. A claim with no primary source is marked as such, with the best secondary source beside it.
2. Write the findings to one Markdown file, citing each claim's source and the version or date that source describes.
3. Save it where the repo already keeps such notes. With no convention, pick a sensible place and say where.

Read the file before you rely on it, and spot-check two citations.
