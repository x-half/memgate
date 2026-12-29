---
name: get-started
description: Set up MemGate after installation. Checks the connection, shows the user what is already remembered, explains how saving works, and offers to save a first memory. Use right after the MemGate plugin is installed or when the user asks how to start using MemGate.
---

# Get started with MemGate

MemGate is the user's own long-term memory. It is stored in their MemGate account at https://mem.halfxai.com and can be shared with the other AI tools they connect. Help the user see what it does in a minute or two.

1. Call `memory_brief` (no arguments needed).
   - If MemGate asks the user to sign in or approve access, tell them to sign in with GitHub and select **Allow access**, then call `memory_brief` again.
   - If the brief lists memories, summarize them in two or three short lines: which topics exist and one or two recent items. Do not read every memory aloud.
   - If memory is empty, say so plainly.

2. Explain how it works, in at most three short sentences:
   - You will check MemGate when an answer may depend on their preferences, projects or past decisions.
   - You will save only durable facts (preferences, decisions, project conventions, important people) and tell them each time you save something.
   - They can see, export or delete everything, and revoke access, in the MemGate console at https://mem.halfxai.com/dashboard.

3. Offer one example of something worth saving, phrased as a question, such as a working preference or an ongoing project. Save it with `memory_upsert` only after the user answers with the fact they want kept. Use a short topic slug (for example `work-prefs`), a one-line title, and pass `agent: "ChatGPT"` (or `"Codex"` when running in Codex).

Rules:
- Never save passwords, API keys, tokens, ID numbers, card numbers or other secrets; MemGate rejects them. If the user asks, explain that MemGate does not store secrets.
- Do not save anything the user asked you not to keep.
- Search with `memory_search` before saving, so an existing memory is updated instead of duplicated.
- To remove something outdated, use `memory_archive` with a short reason and tell the user. Permanent deletion is only possible in the MemGate console.
