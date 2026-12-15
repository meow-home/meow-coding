import settings from './settings'
import settingsTabs from './settings-tabs'
import mcpProviders from './mcp-providers'
import shell from './shell'
import chat from './chat'
import chatCards from './chat-cards'
import common from './common'
import browser from './browser'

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
  ...browser
}

export default vi
