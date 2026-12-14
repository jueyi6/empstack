### Prototype

A prototype is throwaway code that settles one design decision; the real build follows Feature. Speed over polish: propose variations the user didn't ask for, and throw an approach away to try another.

1. Name the decision it exists to make: a layout, interaction or density, or for an empirical question a behavior, timing or approach. No decision, no prototype: route to Feature.
2. When the design space is open, gather prior art into a moodboard of themes, palettes and layouts, and let the user pick directions before you build.
3. Build in `.empstack/prototypes/<slug>/`, apart from production source, on the lightest stack that shows the idea: vanilla HTML/CSS/JS with CDN deps and hot reload for a visual question, the smallest script for a behavioral one. No production framework, tests or abstractions.
4. A choice with no precedent in the codebase, or one that turns on feel, gets competing variants behind one switcher (buttons or a keypress), each labeled.
5. Verify by driving the real thing (`../references/build.md`): screenshot each variant and drive the interaction, or log the timing or output you are deciding on. The observation is the test.
6. A behavioral or timing question is settled by what you observed: pick the winner and say why. A visual or interaction choice is the user's: present the alternatives, tradeoffs and your recommendation, and wait for their pick. When another playbook sent you here, hand the decision back to it. Otherwise the real build waits for the person. When they ask for it, hand the chosen direction to **Feature**.

**Reply:** the variants, the evidence (screenshots, or the observed output or timing), tradeoffs, your recommendation, and the prototype's path.

**Next:** the playbook that sent you here, else the **Feature** playbook when the person asks to build it.
