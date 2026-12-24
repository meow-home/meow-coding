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
  // without this flag main rewrites every seeded workspace to one fresh session.
  writeFileSync(path.join(userData, '.sessions-model-reset'), String(Date.now()))
}

const git = (args: string[], cwd: string) => execFileSync('git', args, { cwd, encoding: 'utf8' })

// A pushed repo with one unpushed commit, then a modified tracked file, a staged
// file and an untracked file in the working tree.
function seedGitRepo(project: string): { remote: string } {
  mkdirSync(path.join(project, 'src'), { recursive: true })
  writeFileSync(path.join(project, 'src', 'index.ts'), 'export const answer = 42\n')
  writeFileSync(path.join(project, 'committed.txt'), 'one\n')
  git(['init', '-q', '--initial-branch=main'], project)
  git(['add', '-A'], project)
  // An isolated identity, never the machine's global git config.
  git(['-c', 'user.email=e2e@test', '-c', 'user.name=e2e', 'commit', '-q', '-m', 'init commit'], project)

  const remote = mkdtempSync(path.join(tmpdir(), 'meow-remote-'))
  git(['init', '-q', '--bare', '--initial-branch=main'], remote)
  git(['remote', 'add', 'origin', remote.replace(/\\/g, '/')], project)
  git(['push', '-q', '-u', 'origin', 'main'], project)

  // Unpushed commit, then more working-tree changes on top of it.
  writeFileSync(path.join(project, 'committed.txt'), 'two\n')
  git(['-c', 'user.email=e2e@test', '-c', 'user.name=e2e', 'commit', '-q', '-am', 'second commit'], project)
  writeFileSync(path.join(project, 'committed.txt'), 'three\n')
  writeFileSync(path.join(project, 'src', 'index.ts'), 'export const answer = 43\n')
  git(['add', 'src/index.ts'], project)
  writeFileSync(path.join(project, 'untracked.txt'), 'new\n')
  return { remote }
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

async function openProject(window: Page): Promise<void> {
  await window.locator('.project-toggle').click()
  await expect(window.locator('.session-list')).toBeVisible()
  await window.locator('.session-list .session-row').first().click()
  await expect(window.locator('.session-panes')).toBeVisible()
}

test('the Git tab expands a changed file and a commit in place', async () => {
  const userData = mkdtempSync(path.join(tmpdir(), 'meow-ud-'))
  const project = mkdtempSync(path.join(tmpdir(), 'meow-proj-'))
  seedWorkspaces(userData, project)
  const { remote } = seedGitRepo(project)

  const { app, window } = await launch(userData)
  try {
    await openProject(window)

    // The branch chip under the composer already reads the unpushed commit before the panel opens.
    await expect(window.locator('.chat-footer-branch .chat-footer-sync.ahead')).toHaveText('↑1')

    await window.getByRole('button', { name: 'Toggle pane', exact: true }).click()
    await window.getByRole('button', { name: 'New tab', exact: true }).click()
    await window.getByRole('button', { name: 'Git', exact: true }).click()
    await expect(window.locator('.pane-tab[data-tab-key="git"]')).toBeVisible()
    const panel = window.locator('.workspace-pane')
    await expect(panel.locator('.git-panel')).toBeVisible()
    await expect(panel.locator('.git-branch-chip')).toBeVisible()
    await expect(panel.locator('.git-sync-ahead')).toHaveText('↑1')
    await expect(panel.locator('.git-branch-chip')).toHaveAttribute('title', /1 commit not pushed to origin\/main/)

    // The toolbar fits the pane: view toggle, branch chip and the icon buttons.
    const fits = await panel.locator('.pane-toolbar').evaluate(el => el.scrollWidth <= el.clientWidth + 1)
    expect(fits, 'the Git toolbar overflows the pane').toBe(true)
    const panelWidth = await panel.evaluate(el => el.getBoundingClientRect().width)
    expect(panelWidth).toBeGreaterThan(300)

    // Working tree: the staged file and the unstaged files are two flat groups.
    await expect(panel.locator('.git-group-label')).toContainText(['Staged', 'Changes'])
    await expect(panel.locator('.git-file-row', { hasText: 'committed.txt' })).toBeVisible()
    await expect(panel.locator('.git-file-row', { hasText: 'untracked.txt' })).toBeVisible()
    const rowOverflow = await panel.locator('.git-file-row').first().evaluate(el => el.scrollWidth - el.clientWidth)
    expect(rowOverflow).toBeLessThanOrEqual(1)

    // Rows are flat lines, never a stack of UA <button> boxes (grey fill + outset border).
    const rowStyle = await panel.locator('.git-file-row').first().evaluate(el => {
      const s = getComputedStyle(el)
      return { border: s.borderTopWidth, bg: s.backgroundColor, align: s.textAlign }
    })
    expect(rowStyle).toEqual({ border: '0px', bg: 'rgba(0, 0, 0, 0)', align: 'left' })

    // The changed-files column drags from its left edge, like the Files sidebar.
    const side = panel.locator('.git-changes-side')
    const sideWidth = () => side.evaluate(el => el.getBoundingClientRect().width)
    const beforeDrag = await sideWidth()
    const grip = await panel.locator('.git-side-resizer').boundingBox()
    if (!grip) throw new Error('no git side resizer')
    await window.mouse.move(grip.x + grip.width / 2, grip.y + 40)
    await window.mouse.down()
    await window.mouse.move(grip.x - 80, grip.y + 40)
    await window.mouse.up()
    expect(await sideWidth()).toBeGreaterThan(beforeDrag + 40)

    // A file row expands to its diff right under itself.
    await panel.locator('.git-file-row', { hasText: 'committed.txt' }).click()
    await expect(panel.locator('.git-file-row.open')).toHaveCount(1)
    await expect(panel.locator('.git-inline-diff .git-diff-line.add .git-diff-text')).toContainText('three')

    // History: the pushed commit and the unpushed one, expanding to message and files.
    await panel.getByRole('tab', { name: 'History' }).click()
    const commit = panel.locator('.git-commit-row', { hasText: 'init commit' })
    await expect(commit).toBeVisible()
    await commit.click()
    await expect(panel.locator('.git-commit-files-head')).toContainText('2 files')
    const fileRow = panel.locator('.git-commit-file', { hasText: 'committed.txt' })
    await expect(fileRow).toBeVisible()

    // A file inside the commit swaps the list for that file's diff.
    await fileRow.click()
    await expect(panel.locator('.git-back-row')).toContainText('2 files')
    await expect(panel.locator('.git-inline-diff .git-diff-line.add .git-diff-text')).toContainText('one')
    await expect(panel.locator('.git-commit-files')).toHaveCount(0)

    // Only the unpushed commit carries the circled arrow, as the row's trailing element.
    const unpushedRow = panel.locator('.git-commit-row', { hasText: 'second commit' })
    await expect(unpushedRow.locator('.git-commit-unpushed svg')).toBeVisible()
    expect(await unpushedRow.evaluate(el => el.lastElementChild?.classList.contains('git-commit-unpushed'))).toBe(true)
    await expect(panel.locator('.git-commit-row', { hasText: 'init commit' }).locator('.git-commit-unpushed'))
      .toHaveCount(0)

    // A commit made outside the UI (the agent's own `git commit`) lands without a manual reload.
    git(['-c', 'user.email=e2e@test', '-c', 'user.name=e2e', 'commit', '-q', '-am', 'third commit'], project)
    await expect(panel.locator('.git-commit-row', { hasText: 'third commit' })).toBeVisible({ timeout: 15000 })
    await expect(panel.locator('.git-commit-row', { hasText: 'third commit' }).locator('.git-commit-unpushed'))
      .toHaveCount(1)

    // The working tree follows too: a new file appears in Changes on its own.
    await panel.getByRole('tab', { name: 'Changes' }).click()
    writeFileSync(path.join(project, 'later.txt'), 'later\n')
    await expect(panel.locator('.git-file-row', { hasText: 'later.txt' })).toBeVisible({ timeout: 15000 })

    // The toolbar toggle hides the changed-files column and brings it back.
    const listToggle = panel.getByRole('button', { name: 'Toggle changed files', exact: true })
    await listToggle.click()
    await expect(panel.locator('.git-changes-side')).toHaveCount(0)
    await listToggle.click()
    await expect(panel.locator('.git-changes-side')).toBeVisible()

    // The Bento skins split History into one card per day, with an initial per author.
    await window.evaluate(() => localStorage.setItem('meow.theme', 'bento-dark'))
    await window.reload()
    await expect(window.locator('html')).toHaveAttribute('data-theme', 'bento-dark')
    await window.getByRole('button', { name: 'Toggle pane', exact: true }).click()
    await expect(panel).toBeVisible()
    if (!(await panel.locator('.git-panel').isVisible())) {
      await window.getByRole('button', { name: 'New tab', exact: true }).click()
      await window.getByRole('button', { name: 'Git', exact: true }).click()
    }
    await panel.getByRole('tab', { name: 'History' }).click()
    await expect(panel.locator('.git-day')).toHaveCount(1)
    await expect(panel.locator('.git-day-label')).toHaveText('Today')
    await expect(panel.locator('.git-day .git-commit-avatar')).toHaveText(['E', 'E', 'E'])
  } finally {
    await app.close()
    cleanupDir(userData)
    cleanupDir(project)
    cleanupDir(remote)
  }
})
