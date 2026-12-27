# Changelog — Meow Coding v0.80.2 → v0.81.0

## ✨ New Features
- Chat: compacting a session no longer removes its older messages. They stay in the feed above a "Context compacted" divider, and a click on it opens the summary the model works from. The model still reads only the summary and the recent messages. Messages removed by earlier versions cannot be restored.

## 🧹 Internal & Docs
- New `archived_items` table in `meow.db` for what compaction takes out of the prompt, with unit and e2e tests, and updated the agent runtime and storage references.
