---
name: spec
description: Write a short spec before building a new feature. Use for any new feature or bigger change, not for small fixes.
---

Write down what gets built before any code.

1. Read first: README, CLAUDE.md, the notes in `docs/`, saved memory, the team board (`C:\flah-team\TEAM.md`, "Reusable pieces" too) and the code it touches. Answer your own questions from those.
2. Go through [SPEC.md](SPEC.md) and see what's still open. How it's built, names, files, tests: decide yourself. How it looks, sounds or feels, and what it must never do: that's Flah's. Ask those as one-line questions, all at once, 4 at most, each with your pick first. No open taste questions = ask nothing.
3. Fill in the template as `docs/specs/<name>.md`. One page. "Done when" is what a person can see or a test can check, never "works well".
4. Commit it. Don't start building in this session.
5. End with the line that starts the build in a clean session: type `/clear`, then `build docs/specs/<name>.md`.

**Building from a spec** (the clean session): read the spec and CLAUDE.md, make a branch, write a test for each "done when" line, build, get the test gate green, then save the diff and the test output to temp files and hand them to the `reviewer` agent with the spec's path. Fix what it finds. If the spec turns out wrong, change the spec first.
