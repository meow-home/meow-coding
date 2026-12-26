import settings from './settings'
import settingsTabs from './settings-tabs'
import mcpProviders from './mcp-providers'
import shell from './shell'
import chat from './chat'
import chatCards from './chat-cards'
import common from './common'
import browser from './browser'
import pane from './pane'
import files from './files'
import git from './git'
import tasksTerminal from './tasks-terminal'
import toolSummary from './tool-summary'
import remote from './remote'

/**
 * Vietnamese dictionary: English source text → Tiếng Việt. Split per surface so
 * two surfaces never edit the same file; keys must stay unique across fragments.
 */
const vi: Record<string, string> = {
  ...settings,
  ...settingsTabs,
  ...mcpProviders,
  ...shell,
  ...chat,
  ...chatCards,
  ...common,
  ...browser,
  ...pane,
  ...files,
  ...git,
  ...tasksTerminal,
  ...toolSummary,
  ...remote
}

export default vi
