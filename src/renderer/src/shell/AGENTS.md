# AGENTS.md — src/renderer/src/shell

Pure state for the Meow Shell layout (the alternative to the classic sidebar/panes layout). Nothing here
touches React, the DOM, `window` or `localStorage`: the shell components own the rendering and storage,
these modules only answer questions about geometry, focus and project colors.

## Key files

| File | Responsibility |
|---|---|
| `window-manager.ts` | Window state for one room as pure transitions: `WindowKind` (chat, terminal, browser, files, preview, tasks, subagents, git), `WindowGeom` (fractions of the work area), `WindowState` (`geom`, `prev`, `mode` normal/max/snap-left/snap-right, `minimized`, `z`) and `RoomWindows` (`windows` + `focused`). `reduceRoomWindows(state, action, area)` handles `open` (default placement: chat left at 64% of the free width, browser top right, terminal bottom right, others cascade 28px from the last opened window), `close` (the chat window can only be minimized), `focus`, `minimize`, `restore`, `toggleMax`, `snap`, `move`/`resize` (pixel deltas, min 340×200, title bar kept inside the area) and `dragStartFromMax` (a maximized/snapped window keeps the cursor's relative x inside the title bar). `area` is `{ width, height, widgetWidth }`, where `widgetWidth` is the hidden-when-maximized widget column. `toPixels`/`fromPixels` convert geometry, `serializeRoom`/`parseRoom` back `meow.shell.windows.<projectPath>` (`roomStorageKey`), with `parseRoom` dropping bad entries instead of throwing. |
| `project-color.ts` | `projectColor(path)`: stable FNV-1a hash of the normalized path (backslashes → slashes, lower-case drive letter, no trailing slash) into six colors in order — violet `#8B5CF6`, sky `#0EA5E9`, emerald `#10B981`, amber `#F59E0B`, rose `#F43F5E`, cyan `#06B6D4`. Used by the wallpaper glow, room dots and session avatars. |
