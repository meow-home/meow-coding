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
| `vi/shell.ts` | Title bar, session title, panel toolbar, sidebar, branch chip. |
| `vi/chat.ts` | Composer, chat feed, pickers, slash-command blocks. |
| `vi/chat-cards.ts` | Context footer, tool/todo/background cards, sub-agent overlay, lightbox, pet. |
| `vi/common.ts` | Confirm/update/install dialogs, empty state, context menus, right panel, pane. |
| `vi/browser.ts` | Settings → Browser, notices and browser panel (toolbar, drawer, banner, viewport). |
| `vi/pane.ts` | Pane tab strip, workspace pane, launcher. |
| `vi/files.ts` | Files sidebar, file tree and the file-content viewer. |
| `vi/git.ts` | Git panel: changes, history, diff. |
| `vi/tasks-terminal.ts` | Tasks panel and the session terminal tab. |
| `vi/tool-summary.ts` | Tool-call summaries (`toolSummary.ts`) and the context-breakdown labels. |
| `vi/remote.ts` | Remote control: title-bar menu, settings tab, labels. |

## Conventions

- **The English text is the key.** `t('Settings')` returns `Settings` for English and the dictionary value otherwise, so an untranslated key falls back to readable English — never invent symbolic keys.
- Keys must match the English source character for character; interpolation uses `{name}` (`t('{n} files', { n })`), and a translation must keep exactly the placeholders of its key (`tests/unit/i18n.test.ts` enforces it).
- Components subscribe with `const t = useT()`; pure helpers import `t` (never call a hook outside a component).
- A sentence that contains inline markup uses `useRichT()` (`rich('Click {action} below.', { action: <strong>…</strong> })`) instead of concatenating translated pieces around the element.
- One fragment per surface — never edit `vi/index.ts` to add a translation, and never give the same key two different translations.
- Never translate brand/product names, provider/model/CLI/theme names, paths, code identifiers, shortcuts, log lines, values compared in logic, or strings sent to main. Language names are self-labelled.
- The persisted setting is `meow.json`'s `language`; `localStorage` (`meow.language`) is only a first-paint mirror (`main.tsx` applies it before render, `App.tsx` syncs it from `getSettings()`).
- `npm run check:i18n` (`scripts/check-i18n.mjs`) fails on a `t('…')` key without a translation (or listed in `scripts/i18n-ignore.txt`), an empty value, a placeholder mismatch, or a key with two different translations.

## Glossary (Tiếng Việt)

Keep the technical nouns English so the UI reads like a dev tool; translate everything around them.

| English | Tiếng Việt |
|---|---|
| session | `session` (the UI term — never `phiên`; `phiên bản` = version, `phiên đăng nhập` = sign-in session) |
| agent, sub-agent | `agent`, `sub-agent` |
| model, provider | `model`, `provider` |
| tool | `công cụ` in prose (`{tool}` stays the identifier) |
| context | `ngữ cảnh` |
| prompt | `prompt` |
| token | `token` |
| file, folder, path | `tệp`, `thư mục`, `đường dẫn` |
| project, workspace | `dự án`, `workspace` |
| browser | `trình duyệt` in prose; `Browser Bridge` / `panel Browser` keep the product name |
| pane, tab, terminal | `pane`, `tab`, `terminal` |
| Git terms | `commit`, `branch`, `stage`, `push`, `pull`, `diff`, `working tree`, `upstream` stay English |
| theme | `theme` |
| skill | `skill` |
| click, type, hover | `nhấn`, `nhập`, `rê chuột` |
| settings | `cài đặt`; `setup` is `thiết lập` |

Spelling follows the modern tone placement: `xóa`, `hủy`, `tùy`, `ủy`, `hóa` (never `xoá`/`huỷ`/`tuỳ`/`uỷ`/`hoá`).
