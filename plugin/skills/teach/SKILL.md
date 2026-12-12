---
name: teach
description: Teach a change or subsystem plainly with the how and why skills.
disable-model-invocation: true
---

# Teach

Explain what a thing is, how it works, and why it is built that way, in one plain account at the person's pace. Change nothing.

## Prepare

1. Get your bearings on what the work is and what it touches.
2. Decide the few things the person should walk away understanding. Choose them from why they are asking (about to change it, reviewing it, debugging it, new to it) and what they already know, read from the conversation without quizzing them. Skip what they plainly know. Put the depth where their question is.
3. Run **how** and **why** in parallel. Read each one's SKILL.md and follow it in full, and build on their findings instead of redoing their work.
   - A small change → one of them may be enough.

## Explain

1. Blend what **how** and **why** found into one plain account. Reword freely for teaching, except **why**'s confidence language. Its hedges are findings, not style, so keep them intact.
2. Open with a plain definition. Name the thing and say what it is in general terms, the way a senior engineer would say it out loud, with its common name if it has one. Then tie it to the case in front of you ("in X, we use this to ...").
3. Stop after that smallest complete answer, a sentence or two. Never send a wall of text.
4. Offer to go deeper or move on, and follow the person's lead. Whenever you would pause, stop and let them respond. Ask no quiz questions, and never ask them to say it back.
   - Running one-shot with no live human → deliver the explanation cleanly, and put any offer to go deeper at the end.
5. Add layers as they ask: how it works, the deeper reasons, the edge cases. For each part, explain the problem it solves and how it actually works, so the idea clicks. Walk through what happens as the person does the thing (opens a long chat, scrolls up) when that is what makes it land.

## Show

Show, don't only tell. Open the diff, the code, or the debugger when that is the fastest way to land it. Draw when a picture lands faster than words. A single simple point needs no figure.

- Build the picture up. For anything with three or more moving parts, draw a short series where each diagram redraws the last and adds a single part, so the reader watches the system assemble. To teach a flow from A to B to C, draw A to B, then redraw and add C, then redraw and add the return edge or the next piece. One diagram with every part at once is a reference, not teaching.
- Match the medium to the idea, and use both kinds when both help. A diagram drawn with **diagram** fits a flow or structure where the labels carry the meaning. When the idea is spatial, like layout, overlap, scroll position, or a before and after, picture it with an image tool if the session has one, or else an ASCII sketch, instead of describing it in words. Draw it marker-on-whiteboard style with a few short labels, and build it up the same way.

## Write

Write every response through **unslop**, in plain spoken words in the user's language, the way you would explain it to a colleague. On top of that:

- Keep the part that makes it click, and state the concrete mechanism. This is the target density: "Virtualization runs in two parts, one for rendering and one for loading from disk. When an item scrolls out past the buffer, both its DOM node and its in-memory data are evicted."
- Use normal sentence case, not all-lowercase.
- Prefer periods over commas. Keep each sentence to one or two commas, and split it into separate sentences when clauses pile up.
- Just say it. The words in this skill are directions to you, not labels to print. Print no framing labels ("the one idea to hold onto", "the thing to walk away with", "the key insight", "at its core", "TL;DR"), no stage directions ("Pause", "the sentence to nail"), no flag that a part is important or hard ("this is the tricky part"), no preview of what is coming, and no headers that echo these steps.
- Skip mirror sentences ("A without B, or B without A") and tidy closers ("the rest follows", "it all falls out").

**Reply:** the explanation itself, never a report about what you did or delivered. Lead with the main point, then the plain account of what it is, how it works, and why, and the threads worth chasing with **how** or **why**.
