import { z } from 'zod'
import type { ToolContext, ToolDefinition, ToolRunResult } from './types'
import type { BrowserCommandResult } from '../../../shared/browser-types'
import type { BrowserCall, BrowserRouterLike } from '../../browser/browser-backend'
import { SNAPSHOT_UNTRUSTED_NOTICE } from '../../browser/snapshot-output'
import { resolveBrowserUrl } from '../../browser/url-utils'
import { isAllowedNavigation } from '../../browser/navigation-policy'
import { MAX_EVALUATE_EXPRESSION_CHARS } from '../../../shared/browser-evaluate'

const NO_CONTEXT = 'browser: no session context'

function callFor(ctx: ToolContext): BrowserCall | null {
  const ownerId = ctx.snapshotAgentId ?? ctx.agentId
  if (!ownerId) return null
  return {
    ownerId,
    ask: q => ctx.ask(q),
    ...(ctx.signal ? { signal: ctx.signal } : {}),
    ...(ctx.preapproved ? { preapproved: true } : {})
  }
}

export function createBrowserTools(router: BrowserRouterLike): ToolDefinition[] {
  const fmt = (r: BrowserCommandResult): ToolRunResult =>
    r.ok ? { output: JSON.stringify(r.data ?? {}, null, 2) } : { error: r.error }

  return [
    {
      name: 'browser_start',
      description:
        'Ensure the browser is ready for this session. The built-in browser returns immediately; Chrome opens, ' +
        'shows the extension install steps, and waits for the user to approve the extension in Meow. ' +
        '`target` switches this session between the built-in browser and Chrome before starting.',
      schema: z.object({
        target: z.enum(['builtin', 'chrome']).optional().describe('Backend to use for this session: builtin or chrome.')
      }),
      async run(input, ctx): Promise<ToolRunResult> {
        const call = callFor(ctx)
        if (!call) return { error: NO_CONTEXT }
        const { target } = input as unknown as { target?: 'builtin' | 'chrome' }
        if (target) {
          try {
            router.select(call.ownerId, target)
          } catch (err) {
            return { error: `browser_start: ${err instanceof Error ? err.message : String(err)}` }
          }
        }
        return router.backendFor(call.ownerId).start(call)
      }
    },
    {
      name: 'browser_navigate',
      description:
        'Open a URL in this session\'s browser. The built-in browser navigates the working tab (creating one when ' +
        'the session has none); Chrome reuses this session\'s working tab, or an idle tab in the Meow group ' +
        '(same URL first, else the oldest idle one), and only opens a new tab when none is reusable. ' +
        'Returns a tabId for other browser_* tools.',
      schema: z.object({
        url: z.string().describe('The URL or local file path to open.')
      }),
      async run(input, ctx): Promise<ToolRunResult> {
        const call = callFor(ctx)
        if (!call) return { error: NO_CONTEXT }
        const { url } = input as unknown as { url: string }
        const resolved = resolveBrowserUrl(url)
        if (!isAllowedNavigation(resolved, true)) return { error: `browser_navigate: invalid url: ${url}` }
        return fmt(await router.backendFor(call.ownerId).execute('navigate', { url: resolved }, call))
      }
    },
    {
      name: 'browser_open_tab',
      description:
        'Open a URL in a new tab of this session\'s browser without switching the visible tab. On Chrome the ' +
        'Meow tab group is capped: at the cap the oldest idle Meow tab is reused instead of opening another one. ' +
        'Returns a tabId for other browser_* tools.',
      schema: z.object({
        url: z.string().describe('The URL or local file path to open.')
      }),
      async run(input, ctx): Promise<ToolRunResult> {
        const call = callFor(ctx)
        if (!call) return { error: NO_CONTEXT }
        const { url } = input as unknown as { url: string }
        const resolved = resolveBrowserUrl(url)
        if (!isAllowedNavigation(resolved, true)) return { error: `browser_open_tab: invalid url: ${url}` }
        return fmt(await router.backendFor(call.ownerId).execute('openTab', { url: resolved }, call))
      }
    },
    {
      name: 'browser_click',
      description: 'Click an element by snapshot ref (preferred), CSS selector, or viewport coordinates (x, y).',
      schema: z.object({
        ref: z.string().optional().describe('Snapshot ref from browser_read, e.g. r4.'),
        selector: z.string().optional().describe('CSS selector of the element to click.'),
        x: z.number().optional().describe('Viewport x coordinate (requires y).'),
        y: z.number().optional().describe('Viewport y coordinate (requires x).'),
        tabId: z.number().int().optional().describe('Optional tab id to act on; defaults to the active/visible tab.')
      }),
      async run(input, ctx): Promise<ToolRunResult> {
        const call = callFor(ctx)
        if (!call) return { error: NO_CONTEXT }
        const { ref, selector, x, y, tabId } = input as unknown as { ref?: string; selector?: string; x?: number; y?: number; tabId?: number }
        const base: Record<string, unknown> = {}
        if (tabId != null) base.tabId = tabId
        if (ref != null) return fmt(await router.backendFor(call.ownerId).execute('click', { ...base, ref }, call))
        return fmt(await router.backendFor(call.ownerId).execute('click', selector ? { ...base, selector } : { ...base, x, y }, call))
      }
    },
    {
      name: 'browser_type',
      description: 'Type text into an input/textarea/select by snapshot ref (preferred) or CSS selector.',
      schema: z.object({
        ref: z.string().optional().describe('Snapshot ref from browser_read (preferred).'),
        selector: z.string().optional().describe('CSS selector of the input element.'),
        text: z.string().describe('Text to type.'),
        tabId: z.number().int().optional().describe('Optional tab id to act on; defaults to the active/visible tab.')
      }),
      async run(input, ctx): Promise<ToolRunResult> {
        const call = callFor(ctx)
        if (!call) return { error: NO_CONTEXT }
        const { ref, selector, text, tabId } = input as unknown as { ref?: string; selector?: string; text: string; tabId?: number }
        const base: Record<string, unknown> = {}
        if (tabId != null) base.tabId = tabId
        return fmt(await router.backendFor(call.ownerId).execute('type', { ...base, ...(ref != null ? { ref, text } : { selector, text }) }, call))
      }
    },
    {
      name: 'browser_select',
      description: 'Select an option value in a <select> by snapshot ref (preferred) or CSS selector.',
      schema: z.object({
        ref: z.string().optional().describe('Snapshot ref from browser_read (preferred).'),
        selector: z.string().optional().describe('CSS selector of the select element.'),
        value: z.string().describe('Option value to select.'),
        tabId: z.number().int().optional().describe('Optional tab id to act on; defaults to the active/visible tab.')
      }),
      async run(input, ctx): Promise<ToolRunResult> {
        const call = callFor(ctx)
        if (!call) return { error: NO_CONTEXT }
        const { ref, selector, value, tabId } = input as unknown as { ref?: string; selector?: string; value: string; tabId?: number }
        const base: Record<string, unknown> = {}
        if (tabId != null) base.tabId = tabId
        return fmt(await router.backendFor(call.ownerId).execute('select', { ...base, ...(ref != null ? { ref, value } : { selector, value }) }, call))
      }
    },
    {
      name: 'browser_scroll',
      description: 'Scroll the page (direction: up/down/top/bottom) or bring a selector into view.',
      schema: z.object({
        direction: z.enum(['up', 'down', 'top', 'bottom']).optional(),
        selector: z.string().optional().describe('CSS selector to scroll into view.'),
        tabId: z.number().int().optional().describe('Optional tab id to act on; defaults to the active/visible tab.')
      }),
      async run(input, ctx): Promise<ToolRunResult> {
        const call = callFor(ctx)
        if (!call) return { error: NO_CONTEXT }
        const { direction, selector, tabId } = input as unknown as { direction?: 'up' | 'down' | 'top' | 'bottom'; selector?: string; tabId?: number }
        const base: Record<string, unknown> = {}
        if (tabId != null) base.tabId = tabId
        return fmt(await router.backendFor(call.ownerId).execute('scroll', selector ? { ...base, selector } : { ...base, direction: direction ?? 'down' }, call))
      }
    },
    {
      name: 'browser_read',
      description:
        'Snapshot the target tab (or tabId) into a page-structure file, Playwright-MCP style: ' +
        'every element on one indented line as `role "name" [ref]` (anchors <a> are role "link", plus ' +
        'button, textbox, checkbox, ... — the snapshot is complete, never truncated). ' +
        SNAPSHOT_UNTRUSTED_NOTICE + ' ' +
        'Returns the file path, node count and a preview. The values of form fields are not shown. ' +
        'Read the file (with the file read tool, in chunks if large) to see every element, then ' +
        'click/type/select using the [ref] shown.',
      schema: z.object({
        mode: z.enum(['interactive', 'full']).optional().describe('interactive (default) refs interactive elements; full refs every element.'),
        tabId: z.number().int().optional().describe('Optional tab id to snapshot; defaults to the active/visible tab.')
      }),
      async run(input, ctx): Promise<ToolRunResult> {
        const call = callFor(ctx)
        if (!call) return { error: NO_CONTEXT }
        const { mode, tabId } = input as unknown as { mode?: 'interactive' | 'full'; tabId?: number }
        const params: Record<string, unknown> = {}
        if (mode != null) params.mode = mode
        if (tabId != null) params.tabId = tabId
        return fmt(await router.backendFor(call.ownerId).execute('read', params, call))
      }
    },
    {
      name: 'browser_list_tabs',
      description: 'List open tabs with id, title, url, active, window and tab-group info.',
      schema: z.object({}),
      async run(_input, ctx): Promise<ToolRunResult> {
        const call = callFor(ctx)
        if (!call) return { error: NO_CONTEXT }
        return fmt(await router.backendFor(call.ownerId).execute('listTabs', {}, call))
      }
    },
    {
      name: 'browser_switch_tab',
      description:
        'Activate a tab by its id (from browser_list_tabs). The built-in browser makes it the agent\'s working tab ' +
        'without changing the tab the user has selected in the panel; Chrome activates the Chrome tab without ' +
        'focusing the window.',
      schema: z.object({
        tabId: z.number().describe('Tab id to activate.')
      }),
      async run(input, ctx): Promise<ToolRunResult> {
        const call = callFor(ctx)
        if (!call) return { error: NO_CONTEXT }
        const { tabId } = input as unknown as { tabId: number }
        return fmt(await router.backendFor(call.ownerId).execute('switchTab', { tabId }, call))
      }
    },
    {
      name: 'browser_close_tab',
      description: 'Close a tab by its id (from browser_list_tabs).',
      schema: z.object({
        tabId: z.number().describe('Tab id to close.')
      }),
      async run(input, ctx): Promise<ToolRunResult> {
        const call = callFor(ctx)
        if (!call) return { error: NO_CONTEXT }
        const { tabId } = input as unknown as { tabId: number }
        return fmt(await router.backendFor(call.ownerId).execute('closeTab', { tabId }, call))
      }
    },
    {
      name: 'browser_console',
      description: 'Return recent browser console logs (errors, warnings, page messages). ' + SNAPSHOT_UNTRUSTED_NOTICE,
      schema: z.object({
        limit: z.number().int().positive().max(200).optional(),
        tabId: z.number().int().optional().describe('Optional tab id; defaults to the working tab. Chrome ignores it.')
      }),
      async run(input, ctx): Promise<ToolRunResult> {
        const call = callFor(ctx)
        if (!call) return { error: NO_CONTEXT }
        const { limit, tabId } = input as unknown as { limit?: number; tabId?: number }
        return { output: JSON.stringify(router.backendFor(call.ownerId).getConsoleLogs(call, limit, tabId), null, 2) }
      }
    },
    {
      name: 'browser_network',
      description: 'Return recent network requests observed on the page (method, url, status). ' + SNAPSHOT_UNTRUSTED_NOTICE,
      schema: z.object({
        limit: z.number().int().positive().max(200).optional(),
        tabId: z.number().int().optional().describe('Optional tab id; defaults to the working tab. Chrome ignores it.')
      }),
      async run(input, ctx): Promise<ToolRunResult> {
        const call = callFor(ctx)
        if (!call) return { error: NO_CONTEXT }
        const { limit, tabId } = input as unknown as { limit?: number; tabId?: number }
        return { output: JSON.stringify(router.backendFor(call.ownerId).getNetworkLogs(call, limit, tabId), null, 2) }
      }
    },
    {
      name: 'browser_handoff',
      description:
        'Hand this tab to the user for a step only a person can do: signing in, passwords, payment details, ' +
        'CAPTCHAs or other checks. Blocks until the user hands back and returns whether the page origin changed. ' +
        'Do not use it to ask questions — use the question tool for those.',
      schema: z.object({
        reason: z.string().describe('Short reason shown to the user, e.g. "Sign in to the admin console".'),
        tabId: z.number().int().optional().describe('Optional tab id; defaults to the working tab.')
      }),
      async run(input, ctx): Promise<ToolRunResult> {
        const call = callFor(ctx)
        if (!call) return { error: NO_CONTEXT }
        const { reason, tabId } = input as unknown as { reason?: string; tabId?: number }
        const text = String(reason ?? '').trim()
        if (!text) return { error: 'browser_handoff: reason is required' }
        const params: Record<string, unknown> = { reason: text }
        if (tabId != null) params.tabId = tabId
        return fmt(await router.backendFor(call.ownerId).execute('handoff', params, call))
      }
    },
    {
      name: 'browser_wait_for',
      description: 'Wait until a CSS selector exists on the page (polling), up to timeoutMs.',
      schema: z.object({
        selector: z.string().describe('CSS selector to wait for.'),
        timeoutMs: z.number().int().positive().max(60_000).optional(),
        tabId: z.number().int().optional().describe('Optional tab id to act on; defaults to the active/visible tab.')
      }),
      async run(input, ctx): Promise<ToolRunResult> {
        const call = callFor(ctx)
        if (!call) return { error: NO_CONTEXT }
        const { selector, timeoutMs, tabId } = input as unknown as { selector: string; timeoutMs?: number; tabId?: number }
        const params: Record<string, unknown> = { selector, timeoutMs: timeoutMs ?? 10_000 }
        if (tabId != null) params.tabId = tabId
        return fmt(await router.backendFor(call.ownerId).execute('waitFor', params, call, (timeoutMs ?? 10_000) + 5000))
      }
    },
    {
      name: 'browser_evaluate',
      description:
        'Run JavaScript in the target tab (or tabId) with the page\'s own origin and signed-in session, like the ' +
        'DevTools console: top-level `await` works and the last expression is returned as JSON. Use it to call a ' +
        'site\'s own API with fetch (e.g. `await fetch(\'/rest/api/2/myself\').then(r => r.json())`) or to read state ' +
        'the snapshot does not show. The user approves every call after seeing the script (they can pick "Always ' +
        'allow" to stop the prompt in this project), so batch related work into one script. Never use it to read ' +
        'or type passwords, payment details or one-time codes — use browser_handoff. ' + SNAPSHOT_UNTRUSTED_NOTICE,
      schema: z.object({
        expression: z.string().describe('JavaScript to run; the value of the last expression (awaited) is returned.'),
        timeoutMs: z.number().int().positive().max(120_000).optional().describe('Execution timeout after approval (default 30000).'),
        tabId: z.number().int().optional().describe('Optional tab id to run in; defaults to the active/visible tab.')
      }),
      async run(input, ctx): Promise<ToolRunResult> {
        const base = callFor(ctx)
        if (!base) return { error: NO_CONTEXT }
        const { expression, timeoutMs, tabId } = input as unknown as { expression: string; timeoutMs?: number; tabId?: number }
        const script = String(expression ?? '')
        if (!script.trim()) return { error: 'browser_evaluate: expression is required' }
        if (script.length > MAX_EVALUATE_EXPRESSION_CHARS) {
          return { error: `browser_evaluate: expression is longer than ${MAX_EVALUATE_EXPRESSION_CHARS} characters` }
        }
        const params: Record<string, unknown> = { expression: script }
        if (tabId != null) params.tabId = tabId
        const call: BrowserCall = ctx.saveAlwaysAllow
          ? { ...base, allowAlways: () => ctx.saveAlwaysAllow!('browser_evaluate') }
          : base
        return fmt(await router.backendFor(call.ownerId).execute('evaluate', params, call, timeoutMs ?? 30_000))
      }
    }
  ]
}
