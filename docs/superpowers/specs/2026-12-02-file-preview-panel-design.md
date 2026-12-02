# File Preview Panel — Design

Date: 2026-12-02 · Status: implemented
Mockup: [File Preview Panel](../brainstorms/2026-12-02-file-preview-panel-mockup.html) (open the file in a browser)
Touches: `src/main/{file-viewer,index}.ts`, `src/shared/{ipc,types}.ts`, `src/preload/index.ts`,
`src/renderer/src/{App.tsx,main.tsx}`, `src/renderer/src/components/{PanelToolbar,FileViewer,PopupTitleBar}.tsx`
(delete the last two), new `src/renderer/src/components/preview/`,
`src/renderer/src/components/file-content/FileContentView.tsx`, `src/renderer/src/styles.css`,
`docs/reference/*`.

## 1. Problem

Clicking a file path in the conversation opens a **separate 900×700 BrowserWindow**
(`openFileViewer` in `src/main/file-viewer.ts`). That window:

- covers or hides the chat it was opened from, and lands outside the app's layout (no sidebar,
  no session context, no shared theme surface);
- is a second full renderer boot (`?file=…&root=…` branch in `src/renderer/src/main.tsx`) that only
  exists for this feature;
- has no relationship to the session or project — it cannot sit next to the terminal/browser/files
  panels the way every other tool does;
- duplicates the editor surface: the Files panel already renders `FileContentView` with tabs, markdown
  preview, images, and saving.

## 2. Goals and non-goals

Goals:

- Opening a file path from the conversation shows it in a **docked right-hand panel**, in the same grid
  as Files, Browser, Terminal, Tasks, Sub-agents and Git.
- Multiple files open as tabs in that panel, per session; the panel maximizes like any other.
- Zero new windows. The popup code path is removed.
- One surface for editing: the Files panel. The preview is read-only, so no unsaved-edit state leaks
  into a panel that can be unmounted by a session switch.

Non-goals:

- Editing/saving inside the preview (the Files panel owns editing).
- Persisting open preview tabs across app restarts (same rule as Files tabs today).
- Changing how the Files panel opens files from its own tree.
- Syntax themes or a light-theme editor.

## 3. Design

### 3.1 The panel

A new panel type `Preview`, rendered by `src/renderer/src/components/preview/PreviewPanel.tsx`:

- Chrome: the shared `PanelHeader` (tabs are the title, expand, close) — identical to every other
  right-side panel. Square, flush surface; no radius, border or shadow.
- A per-file bar under the header, reusing `.viewer-toolbar` / `.files-bar`: project-relative path on
  the left; on the right: Markdown **Preview/Source** (markdown only), **Open in Files panel**,
  **Open in VS Code**, **Copy**, **Reveal in Folder**.
- Body: `FileContentView` with a new `readOnly` prop (CodeMirror non-editable, no Save button, no
  dirty state). Markdown renders through the existing `MarkdownText`; images render inline.
- Empty state when the session has no tabs: an icon plus "Click a file path in the conversation to
  preview it here."
- Docked width comes from the shared right-panels container (drag to resize, default 420rem-scaled
  column); `full` is the usual absolute overlay over the chat pane. `previewFull` joins
  `otherPanelExpanded` in `useBrowserOcclusion`.

### 3.2 Opening a file

`window.api.openFile` stops creating a window and becomes a **classifier**:

```ts
type FileOpenResult =
  | { kind: 'viewer'; path: string; root: string; agentId?: string } // absolute path
  | { kind: 'system' }   // binary → OS default app (unchanged)
  | { kind: 'missing' }  // notification (unchanged)
```

Main keeps the existing logic (`isTextPath`, content probe, size limits) and returns the decision.
A renderer helper `openFilePreview(payload)` awaits it and emits a `preview:open` event with
`{ path, root, agentId }`. Every current caller (`ChatPanel`, markdown links inside
`FileContentView`, the parked tree/artifacts panels) calls the helper instead of `window.api.openFile`.

`FileViewerPayload` gains `agentId?: string`; `ChatPanel` passes its session id. App listens once:

1. pick the preview key (section 3.5),
2. append the file as a **permanent** tab (`openTab(..., { permanent: true })` from
   `components/files/open-tabs.ts` — the same pure tab rules as Files),
3. open the panel, docked (drop `full`),
4. reveal the tab (no animation — panels never animate in this app).

Re-clicking an open file activates its tab instead of adding a duplicate.

### 3.3 Tabs

- Permanent tabs: a file opened from the conversation is an explicit action, so it is never a
  replaceable "preview tab". (The Files panel keeps its own preview/pin semantics for tree browsing.)
- Tab strip scrolls horizontally; each tab has a file-type icon, the base name, and a close button.
- Closing the active tab activates its right neighbour, else its left.
- Closing the **last** tab closes the panel (a docked panel with no content is wasted space).
  Tabs stay in memory, so reopening the panel restores them.
- The title-bar toggle is disabled while the session has never opened a file (tooltip: "Open a file
  from the conversation"); once tabs exist it toggles the panel.

### 3.4 Read-only preview, editing in Files

The preview shows content, it does not own edits:

- **Open in Files panel** hands the absolute path to the Files panel (a new `openRequest` prop with a
  monotonic `seq`; the overlay opens it as a permanent tab), closes the preview tab, and leaves the
  editor focused. The Files panel is the single editing surface, with its tree, save, and
  send-line-to-chat gutter.
- **Open in VS Code** stays as today.
- Binary and PDF/Office files still open with the OS application (unchanged).

### 3.5 State model

The panel is **session-scoped**, like Terminal/Browser/Tasks: the conversation that opened a file
keeps it, and switching sessions swaps the panel content instead of leaking tabs.

```ts
// key = session id, or `draft:<cwd>` for the draft session (DRAFT_SESSION_ID is shared by projects)
previewTabs: Record<string, OpenTabsState>      // components/files/open-tabs.ts
previewOpen: Record<string, boolean>
```

The active key is the active session id, or `draft:<projectPath>` for a draft pane. `agentId` in the
payload selects the session that asked; when absent (e.g. a markdown link inside the preview itself)
the active key is used. Opening a file for a session that is not active does not steal the panel: the
state is recorded and shows when the user returns to that session.

### 3.6 Title bar and layout

`PanelToolbar` gains a `FileText` button between Files and Git: `previewOpen`, `onTogglePreview`,
disabled when the session has no tabs. The panel joins `dockedPanels` after Files (so the grid's
column/row distribution keeps working unchanged) and its `full` node is a direct child of `.main`.

### 3.7 Keyboard and focus

- `Escape` closes the panel only when focus is inside it (the editor or a bar button), so it never
  steals the shortcut from the chat.
- Opening a file does not focus the editor: the panel is read-only, and focusing it would pull the
  caret out of the composer the user was typing in.

### 3.8 Fallbacks

| Case | Behaviour |
| --- | --- |
| Image extension (png, jpg, gif, webp, bmp, ico, avif) | Preview panel, rendered inline |
| Other known binary extension | OS default app (unchanged) |
| Unknown extension, content probes binary | OS default app (unchanged) |
| File missing / not a file | `[meow] File not found: …` notification (unchanged) |
| Text file > 5 MB | Panel shows the existing "too large" error plus an **Open with OS app** button |
| File deleted while open | `FileContentView` error state; the tab stays until closed |
| Absolute path outside the project | Allowed; the bar shows the absolute path |
| Session cwd is a worktree | `root` is the session cwd, so relative paths resolve like the popup did |

## 4. Removal of the popup

- Delete `openFileViewer`, the `viewerWindows` map, and the `BrowserWindow` import from
  `src/main/file-viewer.ts` (the pure helpers and `openWithSystemApp` stay).
- Delete `src/renderer/src/components/FileViewer.tsx` and `PopupTitleBar.tsx`, the `?file=` branch in
  `src/renderer/src/main.tsx`, and the now-unused `.viewer` / `.title-bar-popup` CSS.
- `Channels.FileOpen` changes its return type; `FileViewerGetContent` / `FileViewerSaveContent` stay
  (Files panel and the read-only preview both read through them).

## 5. Alternatives considered

- **Reuse the Files panel for chat clicks.** Rejected as the default: the tree and editor are a
  different intent (browse/edit), the panel is project-scoped, and a read-only look would need a mode
  switch inside it. The design keeps the handoff one click away instead.
- **Keep the popup behind a setting.** Rejected: two code paths for one action, and the popup is the
  problem being removed.
- **A separate window with tabs.** Same problems as the popup.

## 6. Testing

- Unit: `FileOpenResult` classification (text / binary / unknown / missing / oversized).
- Unit: preview tab state via `open-tabs.ts` (append, re-open focuses, close-last closes the panel).
- Component: `PreviewPanel` renders code, markdown and image; `readOnly` hides Save and blocks edits;
  "Open in Files panel" emits the request.
- E2E: click a path in the chat → the panel appears docked, `app.windows()` stays at 1, the tab is
  active; click a second path → two tabs; close both → panel closes; maximize → covers the chat.
