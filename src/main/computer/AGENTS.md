# AGENTS.md — src/main/computer

Computer use: lets a session see and operate approved desktop apps in the background, on Windows. Design:
`docs/superpowers/specs/2026-12-24-computer-use-design.md`; plan: `docs/superpowers/plans/2026-12-24-computer-use-phase-1-2.md`.

Status: PARTIAL — the parts below exist, no agent tool uses them yet.

## Key files

| File | Responsibility |
|---|---|
| `tiers.ts` | Pure. `policyFor(app, denied)`: blocked, or a tier (`view`/`click`/`full`) with a warning. Matches executable name, original file name, product, publisher and Store package; the strictest match wins, so renaming a file does not raise its tier. Classic console windows are always at most `click`. `appIdFromExe` is the identity of a desktop app (lower-case path without Squirrel's `app-<version>` folder). `createSelfCheck` recognizes Meow, including development builds of other checkouts. |
| `grants.ts` | Pure. `GrantStore`: approvals per owner (session), in memory; end after 2 h without `use` or 24 h in total. `list` does not count as use. |
| `coords.ts` | Pure. `toWindowPoint` maps a screenshot pixel to a window-relative physical pixel (`stale` when the window was resized, `outside` when not in the image); `toImageRect` does the reverse for element rectangles. |

## Conventions

- Window titles never identify an app and are never used for a decision.
- Positions exchanged with the helper are physical pixels relative to the window's top-left corner.
- Never log typed text, element names or image contents.
