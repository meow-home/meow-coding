const STORAGE_KEY = 'meowBridge'
const DEFAULT_PORT = 3927

function $(id: string): HTMLElement {
  return document.getElementById(id)!
}

function showStatus(state: 'paired' | 'waiting' | 'offline', text: string, hint: string): void {
  $('status').dataset.state = state
  $('statusText').textContent = text
  $('hint').textContent = hint
}

function showOffline(): void {
  showStatus('offline', 'Disconnected', 'Open Meow Coding, then save the port to connect.')
}

function refreshStatus(): void {
  void chrome.runtime.sendMessage({ kind: 'status' }).then((res: { paired?: boolean; pending?: boolean; connected?: boolean }) => {
    if (res?.paired) showStatus('paired', 'Paired & connected', 'Meow can open and control tabs in this profile.')
    else if (res?.pending) showStatus('waiting', 'Waiting for approval', 'Approve this extension in Meow \u2192 Browser Bridge.')
    else if (res?.connected) showStatus('waiting', 'Connected, not paired', 'Approve this extension in Meow \u2192 Browser Bridge.')
    else showOffline()
  }).catch(showOffline)
}

async function detect(): Promise<void> {
  const portInput = $('port') as HTMLInputElement
  try {
    const res = await fetch(`http://127.0.0.1:${DEFAULT_PORT}/api/status`)
    if (res.ok) {
      const body = await res.json() as { port?: number }
      if (typeof body.port === 'number') portInput.value = String(body.port)
      $('hint').textContent = `Detected Meow bridge on port ${body.port}.`
    } else {
      $('hint').textContent = 'No bridge found on the default port.'
    }
  } catch {
    $('hint').textContent = 'Is Meow running? Could not connect to the bridge.'
  }
}

void chrome.storage.local.get(STORAGE_KEY).then((res: Record<string, { port?: number } | undefined>) => {
  const cur = res[STORAGE_KEY]
  if (cur?.port) ($('port') as HTMLInputElement).value = String(cur.port)
  refreshStatus()
})

$('detectBtn').addEventListener('click', () => void detect())
$('saveBtn').addEventListener('click', () => {
  const port = Number(($('port') as HTMLInputElement).value) || DEFAULT_PORT
  void chrome.storage.local.set({ [STORAGE_KEY]: { port } }).then(() => {
    void chrome.runtime.sendMessage({ kind: 'reconnect' }).then(() => {
      $('hint').textContent = 'Saved. Connecting...'
      setTimeout(refreshStatus, 800)
    })
  })
})
