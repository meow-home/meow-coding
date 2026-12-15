# Changelog — Meow Coding v0.62.1 → v0.63.0

## 🚀 New Features

### English / Vietnamese interface
- The whole interface speaks English or Tiếng Việt: a new **Language** setting switches every label,
  including the tray menu, OS notifications and the in-chat `[meow]` notices.
- Sentences with inline markup are translated as a whole, and the check script fails when a dictionary
  fragment is missing a key, so a new label cannot ship untranslated.

### Sub-agents and background tasks, rebuilt
- A sub-agent in the chat feed is now **one small card** — state, name, model and run time
  (`0:42` while running, `xong · 1:12` once done). It no longer prints its tool list, streamed text or
  final answer; click it to open the detail pane.
- Sub-agents are **items of the background-tasks list**: one flat card each, `label · time · stop`, with a
  `View transcript` link. `Stop all` stops every running task in one click, and finished work folds into a
  single `Done N` group.
- The **Background tasks** pane was flattened to match: no badges, state chips or `kind · id` lines — just
  flat cards grouped `Running N` / `Done N`, with the detail one click deeper.
- The **sub-agent pane** reads as a streaming chat with no header of its own (the title-bar tab names it):
  the task prompt folded behind `Show more`, a `Model · Background/Foreground` line, a quiet run line
  naming the step in flight, the transcript as prose, and a read-only composer (a sub-agent takes no
  messages).
- The pane's **maximize** control moved to the title bar, left of the pane toggle; terminal, Tasks and
  sub-agent tabs no longer leave an empty toolbar row above their content.

## 🐛 Bug Fixes
- UI: the sub-agent pane no longer prints the same answer twice (the streamed transcript plus the repeated
  `Task result` block).
- UI: the sub-agent transcript no longer renders inside a chat bubble inside the pane card.
- Tasks: text in the Tasks pane and the chat's background-tasks card is one step larger, so timers and
  meta lines are readable.

## 🧹 Internal & Docs
- `subagent-event` now carries the task `description` and `prompt` on `start`, plus `toolId` and a
  one-line `toolDetail` per tool step with a matching `tool-end`; new `agent:subagent-cancel` IPC stops a
  background sub-agent.
- New `chat/subagent-model.ts` (record + label/time helpers) and `chat/subagentStore.ts` (live registry read
  through `useSyncExternalStore`), so the feed card, the Tasks tab and the pane share one record.
- Reference docs 03, 05 and 09 and the module `AGENTS.md` files updated; a design mockup lives at
  `docs/reference/subagent-tasks-mockup.html`.
