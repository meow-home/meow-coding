const LOOPBACK_BARE = /^localhost$|^127(\.\d{1,3}){3}$|^\[::1\]$/i
const FILE_EXT_REGEX = /\.(html|htm|js|jsx|ts|tsx|css|json|md|txt|pdf|png|jpg|jpeg|svg|gif|xml|yaml|yml|csv|tsv|zip|tar|gz|jsonl|py|ico|woff|woff2|ttf|eot)$/i
/** Extensions that are also real top-level domains: `point.md` is a site, `node.js` is not. */
const TLD_EXT_REGEX = /\.(md|py|zip)$/i
const PATH_PREFIX = /^([a-z]:[/\\]|\\\\|\/|\.{1,2}[/\\])/i
const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/
const DOMAIN = /^[\p{L}\p{N}-]+(\.[\p{L}\p{N}-]+)*\.(?!\d+$)[\p{L}\p{N}-]+$/u

export function googleSearchUrl(query: string): string {
  return `https://www.google.com/search?q=${encodeURIComponent(query)}`
}

function hostUrl(value: string): string | null {
  const bare = value.split(/[/?#]/)[0].replace(/:\d+$/, '')
  const loopback = LOOPBACK_BARE.test(bare)
  if (!loopback && !IPV4.test(bare) && !DOMAIN.test(bare)) return null
  const url = `${loopback ? 'http' : 'https'}://${value}`
  return URL.canParse(url) ? url : null
}

/**
 * Turns the URL field into a URL, a local file path or, for any other text, a Google search.
 * Null means empty input or a scheme the browser does not open.
 */
export function normalizeUrlInput(text: string): string | null {
  const value = text.trim()
  if (!value) return null

  if (/^(https?|file):\/\//i.test(value) || /^about:\S*$/i.test(value)) {
    return URL.canParse(value) ? value : googleSearchUrl(value)
  }
  if (PATH_PREFIX.test(value)) return value
  if (/\s/.test(value)) return googleSearchUrl(value)
  if (/^([a-z][a-z0-9+.-]*:\/\/|(javascript|data|blob):)/i.test(value)) return null

  const bareFileName = !/[/\\:?#]/.test(value) && FILE_EXT_REGEX.test(value) && !TLD_EXT_REGEX.test(value)
  if (bareFileName) return googleSearchUrl(value)

  const url = hostUrl(value)
  if (url) return url
  if (value.includes('\\') || (value.includes('/') && FILE_EXT_REGEX.test(value))) return value
  return googleSearchUrl(value)
}
