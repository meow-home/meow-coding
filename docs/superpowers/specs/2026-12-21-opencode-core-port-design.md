# opencode Core Port

Status: implemented
Source: opencode v2.6.7 (MIT)

## Problem

Four parts of the native agent waste steps or tokens where opencode v2 does not:

1. `bash` kills a command at its timeout. A long build or test run loses its work and is started again.
2. `edit` needs an exact match, so typographic quotes, odd spaces or trailing whitespace cost a re-read and a retry.
3. `grep` scans the first 500 files only and still answers `(no matches)`, which is wrong on any larger project.
4. The compaction summary is sent as a new prompt, so the whole history is billed as uncached input.

## Design

### 1. A timed-out command moves to the background

At the timeout, when the session has a `BackgroundProcessStore`, `bash` hands the running child to
`store.adopt(...)` and returns the output so far plus the shell id. The usual exit notice, `bash_output` and
`kill_shell` then apply. The command is still killed when there is no store (subagents), when the shell limit is
reached, or when the shell itself has already exited.

### 2. Tolerant `edit`

Matching runs on an LF view and stops at the first tier with a match: exact, then typographic quotes, dashes and
spaces folded, then whole lines ignoring trailing whitespace. A match must still be unique unless `replace_all` is
set. Line endings come from the matched region, so mixed-ending files keep their bytes. A miss reports the closest
lines, or that `new_string` is already in the file.

### 3. Complete `grep`

Candidates come from `git ls-files -co --exclude-standard`, with the previous glob as fallback (no repository, or
nothing listed there, such as an ignored directory given as `path`). The 500-file cap becomes 20 000 files and a time budget, files are read in
parallel, and the result says when it is incomplete. A leading `(?i)` is accepted.

### 4. Compaction reuses the prompt cache

The summary request repeats the last step's request (system, tools, messages, variant options) and appends the
summary instructions as a user message, so the provider reads the history from its cache.

It is used only when that is cheaper and safe: the last step finished under 5 minutes ago and read at least half of
its prompt from cache, and the window still has room for the summary. Forced compaction (overflow, repetition
recovery) keeps the text prompt. A reply that calls a tool, fails, or skips the template falls back to the text
prompt.

## Not included

- Code Mode (a JavaScript runtime for tool calls): needs a sandbox and changes the permission model.
- Background compaction and `/goal`: separate work with their own state and UI.
