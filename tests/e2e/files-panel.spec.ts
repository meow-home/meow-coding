import { test, expect, _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

// Electron leaves cache file handles open briefly after app.close() on Windows;
// retry so a transient EPERM/EBUSY never masks a real assertion failure.
function cleanupDir(dir: string): void {
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}

function seedWorkspaces(userData: string, project: string): void {
  const workspaces = [{
    projectPath: project,
    name: 'E2E Project',
    agents: [{ id: 'e2e-0', name: 'Alpha', templateId: 'meow', cwd: project, kind: 'native' }]
  }]
  writeFileSync(path.join(userData, 'workspaces.json'), JSON.stringify(workspaces, null, 2))
  // Mark the one-time v0.37 "single native session" migration as already done:
  // without this flag main rewrites every seeded workspace to one fresh session
  // with a new random id (src/main/fresh-start.ts), discarding the fixtures.
  writeFileSync(path.join(userData, '.sessions-model-reset'), String(Date.now()))
}

function seedProject(project: string): void {
  mkdirSync(path.join(project, 'src'), { recursive: true })
  writeFileSync(path.join(project, 'README.md'), '# E2E project\n')
  writeFileSync(path.join(project, 'src', 'index.ts'), 'export const answer = 42\n')
}

const LONG_NAME = 'this-is-a-very-long-file-name-that-gets-truncated-in-the-tree.ts'

// A real repository: one commit, then one modified tracked file, one modified
// file in a directory, one untracked file, one ignored file and one long name.
function seedGitRepo(project: string): void {
  mkdirSync(path.join(project, 'src'), { recursive: true })
  writeFileSync(path.join(project, '.gitignore'), 'ignored.txt\n')
  writeFileSync(path.join(project, 'src', 'index.ts'), 'export const answer = 42\n')
  writeFileSync(path.join(project, 'committed.txt'), 'one\n')
  writeFileSync(path.join(project, LONG_NAME), 'export const long = 1\n')
  execFileSync('git', ['init', '-q'], { cwd: project })
  execFileSync('git', ['add', '-A'], { cwd: project })
  // An isolated identity, never the machine's global git config.
  execFileSync('git', [
    '-c', 'user.email=e2e@test', '-c', 'user.name=e2e',
    'commit', '-q', '-m', 'init'
  ], { cwd: project })
  writeFileSync(path.join(project, 'committed.txt'), 'two\n')
  writeFileSync(path.join(project, 'src', 'index.ts'), 'export const answer = 43\n')
  writeFileSync(path.join(project, LONG_NAME), 'export const long = 2\n')
  writeFileSync(path.join(project, 'untracked.txt'), 'new\n')
  writeFileSync(path.join(project, 'ignored.txt'), 'ignored\n')
}

async function launch(userData: string): Promise<{ app: ElectronApplication; window: Page }> {
  const app = await electron.launch({
    args: ['.'],
    env: { ...process.env as Record<string, string>, MEOW_USER_DATA: userData }
  })
  const window = await app.firstWindow()
  await expect(window.locator('.project-row')).toBeVisible()
  return { app, window }
}

// Expands the seeded project's session list and opens its pane.
async function openProject(window: Page): Promise<void> {
  await window.locator('.project-toggle').click()
  await expect(window.locator('.session-list')).toBeVisible()
  await window.locator('.session-list .session-row').first().click()
  await expect(window.locator('.session-panes')).toBeVisible()
}

// Shows the pane; a fresh session has no tabs, so it opens on the launcher, whose Files entry shows the sidebar.
async function openFilesPanel(window: Page): Promise<void> {
  await window.getByRole('button', { name: 'Toggle pane', exact: true }).click()
  await expect(window.locator('.workspace-pane')).toBeVisible()
  await expect(window.locator('.files-side')).toBeHidden()
  await window.locator('.pane-launcher-item', { hasText: 'Files' }).click()
  await expect(window.locator('.files-side')).toBeVisible()
}

test('the Files sidebar sits right of the file body and the toolbar names the open file', async () => {
  const userData = mkdtempSync(path.join(tmpdir(), 'meow-ud-'))
  const project = mkdtempSync(path.join(tmpdir(), 'meow-e2e-'))
  try {
    seedProject(project)
    seedWorkspaces(userData, project)
    const { app, window } = await launch(userData)
    try {
      await openProject(window)
      await openFilesPanel(window)

      await expect(window.locator('.files-filter-input'))
        .toHaveAttribute('placeholder', 'Filter, or ? to search in files')

      // The tree is the right-hand column: its left edge starts where the editor
      // column ends. A pixel of tolerance absorbs sub-pixel layout rounding.
      const editor = (await window.locator('.workspace-pane .pane-body').boundingBox())!
      const tree = (await window.locator('.files-side').boundingBox())!
      expect(tree.x).toBeGreaterThanOrEqual(editor.x + editor.width - 1)

      // Open a nested file so the bar must show the project-relative path, not
      // the absolute one.
      await window.locator('.files-tree-row', { hasText: 'src' }).click()
      await window.locator('.files-tree-row', { hasText: 'index.ts' }).click()
      await expect(window.locator('.pane-toolbar-slot .viewer-path')).toHaveText('src/index.ts')

      // The pane toolbar spans the whole pane: its right edge is the pane's inner
      // right edge, and the body and the sidebar both start below it.
      const barGap = await window.evaluate(() => {
        const pane = document.querySelector('.workspace-pane') as HTMLElement
        const bar = document.querySelector('.pane-toolbar') as HTMLElement
        return pane.getBoundingClientRect().right - bar.getBoundingClientRect().right
      })
      expect(Math.abs(barGap)).toBeLessThanOrEqual(1)

      // The toolbar row only exists once a tab is open, so measure again now.
      const bar = (await window.locator('.pane-toolbar').boundingBox())!
      const openTree = (await window.locator('.files-side').boundingBox())!
      const openEditor = (await window.locator('.workspace-pane .pane-body').boundingBox())!
      expect(openTree.y).toBeGreaterThanOrEqual(bar.y + bar.height - 1)
      expect(openEditor.y).toBeGreaterThanOrEqual(bar.y + bar.height - 1)
    } finally {
      await app.close()
    }
  } finally {
    cleanupDir(userData)
    cleanupDir(project)
  }
})

test('the sidebar toggle hides the tree and the choice survives hiding the pane', async () => {
  const userData = mkdtempSync(path.join(tmpdir(), 'meow-ud-'))
  const project = mkdtempSync(path.join(tmpdir(), 'meow-e2e-'))
  try {
    seedProject(project)
    seedWorkspaces(userData, project)
    const { app, window } = await launch(userData)
    try {
      await openProject(window)
      await openFilesPanel(window)

      // The tree is hidden, not unmounted, so an expanded folder survives.
      await window.locator('.files-tree-row', { hasText: 'src' }).click()
      await expect(window.locator('.files-tree-row', { hasText: 'index.ts' })).toBeVisible()
      // The toolbar (and its tree toggle) shows once a tab is open.
      await window.locator('.files-tree-row', { hasText: 'index.ts' }).click()

      const toggle = window.getByRole('button', { name: 'Toggle file tree', exact: true })
      await toggle.click()
      await expect(window.locator('.files-side')).toBeHidden()

      await toggle.click()
      await expect(window.locator('.files-side')).toBeVisible()
      await expect(window.locator('.files-tree-row', { hasText: 'index.ts' })).toBeVisible()

      // Hiding and showing the pane keeps the sidebar state: the pane state is
      // per session and lives in App, not in the pane's DOM.
      await toggle.click()
      await expect(window.locator('.files-side')).toBeHidden()
      const paneToggle = window.getByRole('button', { name: 'Toggle pane', exact: true })
      await paneToggle.click()
      await expect(window.locator('.workspace-pane')).toHaveCount(0)
      await paneToggle.click()
      await expect(window.locator('.workspace-pane')).toBeVisible()
      await expect(window.locator('.files-side')).toBeHidden()
      await expect(toggle).toBeVisible()
    } finally {
      await app.close()
    }
  } finally {
    cleanupDir(userData)
    cleanupDir(project)
  }
})

test('the tree shows file type icons and git state', async () => {
  const userData = mkdtempSync(path.join(tmpdir(), 'meow-ud-'))
  const project = mkdtempSync(path.join(tmpdir(), 'meow-e2e-'))
  try {
    seedGitRepo(project)
    seedWorkspaces(userData, project)
    const { app, window } = await launch(userData)
    try {
      await openProject(window)
      await openFilesPanel(window)

      // A modified tracked file: the letter sits at the row's right edge.
      const committed = window.locator('.files-tree-row', { hasText: 'committed.txt' })
      await expect(committed.locator('.files-git-letter')).toHaveText('M')
      // An untracked file.
      await expect(window.locator('.files-tree-row', { hasText: 'untracked.txt' })
        .locator('.files-git-letter')).toHaveText('U')
      // A directory holding a change shows a dot instead of a letter.
      const srcRow = window.locator('.files-tree-row', { hasText: 'src' })
      await expect(srcRow.locator('.files-git-dot')).toBeVisible()

      // A directory row is its chevron plus the name, with no folder icon. A
      // file's typed icon takes that same slot, so both start at the same x.
      await expect(srcRow.locator('.tree-icon.folder')).toHaveCount(0)
      await expect(srcRow.locator('svg.lucide-folder')).toHaveCount(0)
      const dirSlot = (await srcRow.locator('.files-tree-slot svg').boundingBox())!
      const fileSlot = (await committed.locator('.files-tree-slot svg').boundingBox())!
      expect(Math.abs(dirSlot.x - fileSlot.x)).toBeLessThanOrEqual(1)
      // `.git` and ignored files stay clean (porcelain never lists them).
      await expect(window.locator('.files-tree-row', { hasText: /^\.git$/ })
        .locator('.files-git-dot')).toHaveCount(0)
      await expect(window.locator('.files-tree-row', { hasText: 'ignored.txt' })
        .locator('.files-git-letter')).toHaveCount(0)

      // A long name still ellipsizes and keeps its letter on screen.
      const longRow = window.locator('.files-tree-row', { hasText: 'this-is-a-very-long-file-name' })
      await expect(longRow.locator('.files-git-letter')).toHaveText('M')
      expect(await longRow.locator('.tree-name').evaluate(el => el.scrollWidth > el.clientWidth)).toBe(true)
      const letter = (await longRow.locator('.files-git-letter').boundingBox())!
      const row = (await longRow.boundingBox())!
      expect(letter.x + letter.width).toBeLessThanOrEqual(row.x + row.width)

      // File type icons: a code file in the tree and the same icon on its tab.
      await srcRow.click()
      const codeRow = window.locator('.files-tree-row', { hasText: 'index.ts' })
      await expect(codeRow.locator('.file-icon-code')).toHaveCount(1)
      await codeRow.click()
      await expect(window.locator('.pane-toolbar-slot .viewer-path')).toHaveText('src/index.ts')
      await expect(window.locator('.pane-tab .file-icon-code')).toHaveCount(1)

      // The active row is a rounded pill, inset from the tree edges.
      const activeRow = window.locator('.files-tree-row.active')
      await expect(activeRow).toHaveCount(1)
      expect(await activeRow.evaluate(el => parseFloat(getComputedStyle(el).borderRadius))).toBeGreaterThan(0)

      // Content-search hits keep their own layout with the typed icon in front.
      const filter = window.locator('.files-filter-input')
      await filter.fill('?answer')
      const hit = window.locator('.files-tree-row', { hasText: 'answer' })
      await expect(hit.locator('.file-icon-code')).toHaveCount(1)
      await expect(hit.locator('.files-hit-line')).toHaveText('1')
      await expect(hit.locator('.files-hit-text')).toBeVisible()
    } finally {
      await app.close()
    }
  } finally {
    cleanupDir(userData)
    cleanupDir(project)
  }
})

test('preview tabs are replaced, promoted and pinned', async () => {
  const userData = mkdtempSync(path.join(tmpdir(), 'meow-ud-'))
  const project = mkdtempSync(path.join(tmpdir(), 'meow-e2e-'))
  try {
    writeFileSync(path.join(project, 'a.txt'), 'alpha\n')
    writeFileSync(path.join(project, 'b.txt'), 'bravo\n')
    writeFileSync(path.join(project, 'c.txt'), 'charlie\n')
    seedWorkspaces(userData, project)
    const { app, window } = await launch(userData)
    try {
      await openProject(window)
      await openFilesPanel(window)

      const labels = window.locator('.pane-tab .pane-tab-label')
      const tab = (index: number) => window.locator('.pane-tab').nth(index)
      const row = (name: string) => window.locator('.files-tree-row', { hasText: name })

      // A single click opens a preview: one tab, italic name.
      await row('a.txt').click()
      await expect(labels).toHaveText(['a.txt'])
      await expect(tab(0)).toHaveClass(/preview/)
      await expect(labels.first()).toHaveCSS('font-style', 'italic')

      // The next single click replaces the preview instead of adding a tab.
      await row('b.txt').click()
      await expect(labels).toHaveText(['b.txt'])

      // A double click opens permanent, so a later preview keeps it.
      await row('a.txt').dblclick()
      await expect(labels).toHaveText(['a.txt'])
      await expect(tab(0)).not.toHaveClass(/preview/)
      await row('b.txt').click()
      await expect(labels).toHaveText(['a.txt', 'b.txt'])
      await row('c.txt').click()
      await expect(labels).toHaveText(['a.txt', 'c.txt'])
      await expect(tab(1)).toHaveClass(/preview/)

      // Pinning (tab context menu) moves the tab first and makes it permanent.
      await tab(1).click({ button: 'right' })
      await window.getByRole('button', { name: 'Pin', exact: true }).click()
      await expect(labels).toHaveText(['c.txt', 'a.txt'])
      await expect(tab(0)).not.toHaveClass(/preview/)
      await expect(tab(0).locator('.pane-tab-pin')).toHaveCount(1)

      // Typing in a preview promotes it, so a later preview cannot drop the edit.
      await row('b.txt').click()
      await expect(labels).toHaveText(['c.txt', 'b.txt', 'a.txt'])
      await expect(tab(1)).toHaveClass(/preview/)
      await window.locator('.workspace-pane .pane-body .cm-content').click()
      await window.keyboard.type('edited')
      await expect(tab(1)).not.toHaveClass(/preview/)
      await expect(labels.nth(1)).toHaveCSS('font-style', 'normal')
      await expect(tab(1).locator('.pane-tab-dirty')).toBeVisible()

      // The unsaved text survives hiding and showing the pane, and closing the
      // dirty tab asks before it discards the edit.
      const paneToggle = window.getByRole('button', { name: 'Toggle pane', exact: true })
      await paneToggle.click()
      await paneToggle.click()
      await expect(tab(1).locator('.pane-tab-dirty')).toBeVisible()
      await window.locator('.workspace-pane .pane-body .cm-content').click()
      await expect(window.locator('.workspace-pane .pane-body .cm-content')).toContainText('edited')
      await tab(1).locator('.pane-tab-close').click()
      await expect(window.getByRole('alertdialog')).toContainText('unsaved')
      await window.getByRole('button', { name: 'Cancel', exact: true }).click()
      await expect(labels).toHaveText(['c.txt', 'b.txt', 'a.txt'])
    } finally {
      await app.close()
    }
  } finally {
    cleanupDir(userData)
    cleanupDir(project)
  }
})

test('the editor gutter sends a line to the chat composer', async () => {
  const userData = mkdtempSync(path.join(tmpdir(), 'meow-ud-'))
  const project = mkdtempSync(path.join(tmpdir(), 'meow-e2e-'))
  try {
    mkdirSync(path.join(project, 'src'), { recursive: true })
    writeFileSync(path.join(project, 'src', 'index.ts'), 'export const answer = 42\nexport const other = 7\n')
    seedWorkspaces(userData, project)
    const { app, window } = await launch(userData)
    try {
      await openProject(window)
      await openFilesPanel(window)
      await window.locator('.files-tree-row', { hasText: 'src' }).click()
      await window.locator('.files-tree-row', { hasText: 'index.ts' }).click()
      await expect(window.locator('.cm-content')).toBeVisible()

      // The send gutter is a dedicated column before the line numbers.
      const send = (await window.locator('.cm-line-send-gutter').boundingBox())!
      const numbers = (await window.locator('.cm-lineNumbers').boundingBox())!
      expect(send.x + send.width).toBeLessThanOrEqual(numbers.x + 1)

      // The `+` only shows on the hovered line's cell (the first cell is the
      // hidden width spacer, so line 2 is the third one).
      const cell = window.locator('.cm-line-send-gutter .cm-gutterElement').nth(2)
      const marker = cell.locator('.cm-line-send')
      await expect(marker).toHaveCSS('opacity', '0')
      await cell.hover()
      await expect(marker).toHaveCSS('opacity', '1')
      await marker.click()

      // The composer of the visible pane received the path, the line and the code.
      await expect(window.locator('.pane-slot:not([hidden]) .chat-input-field'))
        .toHaveValue('`src/index.ts:2`\n```ts\nexport const other = 7\n```')
    } finally {
      await app.close()
    }
  } finally {
    cleanupDir(userData)
    cleanupDir(project)
  }
})
