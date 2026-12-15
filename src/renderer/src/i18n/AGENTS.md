# AGENTS.md — src/renderer/src/i18n

Renderer localization: English (source language) + Tiếng Việt. No dependencies, no IPC.

## Key files

| File | Responsibility |
|---|---|
| `index.ts` | The whole runtime: `t(key, params?)`, `useT()`, `interpolate`, the language store (`getLanguage`/`setLanguage`/`applyLanguage`/`watchLanguage`), `LANGUAGE_STORAGE_KEY` (`meow.language`) and the self-labelled `LANGUAGES` list. |
| `rich.ts` | `richParts(template, nodes)` + `useRichT()`: translates ONE sentence whose `{placeholders}` are React nodes (`<strong>`, `<code>`), so markup never splits a sentence into translated fragments. Imported from `../i18n/rich` (not re-exported by `index.ts`). |
| `vi/index.ts` | Merges the per-surface Vietnamese fragments into one dictionary. |
| `vi/settings.ts` | Settings dialog shell, navigation groups, Personalize tab, theme descriptions. |
| `vi/settings-tabs.ts` | Context, Permissions, Updates, External delegation, Commands, CLI tabs. |
| `vi/mcp-providers.ts` | Providers and MCP tabs. |
| `vi/shell.ts` | Title bar, session title, panel toolbar, sidebar, status bar, browser pill label. |
| `vi/chat.ts` | Composer, chat feed, pickers, slash-command blocks. |
| `vi/chat-cards.ts` | Context footer, tool/todo/background cards, sub-agent overlay, lightbox, pet. |
| `vi/common.ts` | Confirm/update/install dialogs, empty state, context menus, right panel, pane. |
| `vi/browser.ts` | Browser dialog and browser panel (toolbar, drawer, banner, viewport). |
| `vi/pane.ts` | Pane tab strip, workspace pane, launcher. |
| `vi/files.ts` | Files sidebar, file tree and the file-content viewer. |
| `vi/git.ts` | Git panel: changes, history, diff. |
| `vi/tasks-terminal.ts` | Tasks panel and the session terminal tab. |
| `vi/tool-summary.ts` | Tool-call summaries (`toolSummary.ts`) and the context-breakdown labels. |

## Conventions

- **The English text is the key.** `t('Settings')` returns `Settings` for English and the dictionary value otherwise, so an untranslated key falls back to readable English — never invent symbolic keys.
- Keys must match the English source character for character; interpolation uses `{name}` (`t('{n} files', { n })`), and a translation must keep exactly the placeholders of its key (`tests/unit/i18n.test.ts` enforces it).
- Components subscribe with `const t = useT()`; pure helpers import `t` (never call a hook outside a component).
- A sentence that contains inline markup uses `useRichT()` (`rich('Click {action} below.', { action: <strong>…</strong> })`) instead of concatenating translated pieces around the element.
- One fragment per surface — never edit `vi/index.ts` to add a translation, and never give the same key two different translations.
- Never translate brand/product names, provider/model/CLI/theme names, paths, code identifiers, shortcuts, log lines, values compared in logic, or strings sent to main. Language names are self-labelled.
- The persisted setting is `meow.json`'s `language`; `localStorage` (`meow.language`) is only a first-paint mirror (`main.tsx` applies it before render, `App.tsx` syncs it from `getSettings()`).
- `npm run check:i18n` (`scripts/check-i18n.mjs`) fails on a `t('…')` key without a translation (or listed in `scripts/i18n-ignore.txt`), an empty value, a placeholder mismatch, or a key with two different translations.
