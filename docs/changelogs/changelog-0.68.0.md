# Changelog — Meow Coding v0.67.0 → v0.68.0

## 🚀 New Features

### The sub-agent pane reads as a chat
- The sub-agent pane is now a chat feed: the task prompt opens it as the first user message, then
  thoughts, tool clusters, streamed answers and any message you steered in, in the order they
  happened.
- The pane lost its own header row — its tab names it with the task description — and a quiet footer
  carries role, model, background/foreground and the run state.
- Progress reaches the pane live: the event bridge no longer drops the prompt, model and tool ids,
  and every live sub-agent shares one record between the feed card, the Tasks list and the pane.

### Talk to a sub-agent while it works
- The sub-agent composer queues a message as a steer while the run is in flight and the runner
  injects it at its next step, where it lands in the transcript as a user message.
- Once the run has finished, the same Enter resumes that sub-agent with the follow-up, keeping its
  transcript and context. Messages queued in the pane can be edited or removed before they go in.
- A steer never ends the running stream: a message sent while the final answer is still streaming
  continues the same turn, in the sub-agent pane and in the main chat alike.

## 🐛 Bug Fixes
- Queue: the pencil on a queued message in the main chat now pulls it out of the queue and into the
  composer for editing, and sending it puts it back in the queue while the turn is still running.
- Chat: a message sent while the agent is writing its final answer no longer ends the turn and
  starts a new one — the running stream just carries on with your message.
- Sub-agent: a steer left over when a run ends abnormally (stop, error, stuck) is discarded, so a
  later follow-up does not replay it out of order.

## 🧹 Internal & Docs
- UI: Send and Stop in the composer are icon-only — no coloured fill or border in any theme; the
  arrow takes the accent colour and the stop square is red.
- IPC: new `agent:subagent-message` and `agent:subagent-queue-remove` channels; `docs/reference`
  pages and `AGENTS.md` files updated; sub-agent chat mockup kept under `docs/`.
- Tests: sub-agent model fold, pane, task messaging, loop steering and updated composer e2e specs.
