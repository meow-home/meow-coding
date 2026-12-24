import { useState } from 'react'
import { Server, Globe, Terminal, Plus, RefreshCw, Trash2, AlertCircle, CheckCircle2, Lock, Key, Edit3, Code2 } from '../icons'
import type { McpServerConfig, McpServerStatus } from '@shared/types'
import BaseModal from '../common/BaseModal'
import ConfirmDialog from '../ConfirmDialog'
import { useT } from '../../i18n'

interface Props {
  mcp: Record<string, McpServerConfig>
  status: McpServerStatus[]
  onChange: (mcp: Record<string, McpServerConfig>) => void
  onReconnect: () => Promise<McpServerStatus[]>
}

export default function McpTab({ mcp, status, onChange, onReconnect }: Props) {
  const t = useT()
  const [modalOpen, setModalOpen] = useState(false)
  const [editingName, setEditingName] = useState<string | null>(null)
  const [confirmDeleteName, setConfirmDeleteName] = useState<string | null>(null)
  const [serverType, setServerType] = useState<'command' | 'url'>('command')
  const [newName, setNewName] = useState('')
  const [newUrl, setNewUrl] = useState('')
  const [newTransportType, setNewTransportType] = useState<'auto' | 'sse' | 'streamable-http'>('auto')
  const [newBearerToken, setNewBearerToken] = useState('')
  const [newHeaders, setNewHeaders] = useState<Array<{ key: string; value: string }>>([])
  const [rawJsonInput, setRawJsonInput] = useState('')
  const [showJsonImport, setShowJsonImport] = useState(false)
  const [newCommand, setNewCommand] = useState('')
  const [newArgs, setNewArgs] = useState('')
  const [testing, setTesting] = useState(false)

  const splitCommand = (value: string): Partial<McpServerConfig> => {
    const parts = value.trim().split(/\s+/).filter(Boolean)
    if (parts.length === 0) return {}
    return parts.length === 1
      ? { command: parts[0] }
      : { command: parts[0], args: parts.slice(1) }
  }

  const openAdd = () => {
    setEditingName(null)
    setNewName('')
    setNewUrl('')
    setNewTransportType('auto')
    setNewBearerToken('')
    setNewHeaders([])
    setRawJsonInput('')
    setShowJsonImport(false)
    setNewCommand('')
    setNewArgs('')
    setServerType('url')
    setModalOpen(true)
  }

  const openEdit = (name: string) => {
    const cfg = mcp[name]
    if (!cfg) return
    setEditingName(name)
    setNewName(name)
    const isHttp = Boolean(cfg.url)
    setServerType(isHttp ? 'url' : 'command')
    setNewUrl(cfg.url ?? '')
    setNewTransportType(cfg.transportType ?? 'auto')

    const headersMap = cfg.headers ?? {}
    const headersList: Array<{ key: string; value: string }> = []
    let bearer = ''

    for (const [k, v] of Object.entries(headersMap)) {
      if (k.toLowerCase() === 'authorization' && v.startsWith('Bearer ')) {
        bearer = v.slice(7)
      } else {
        headersList.push({ key: k, value: v })
      }
    }

    setNewBearerToken(bearer)
    setNewHeaders(headersList)
    setRawJsonInput('')
    setShowJsonImport(false)
    setNewCommand(cfg.command ?? '')
    setNewArgs(cfg.args?.join(' ') ?? '')
    setModalOpen(true)
  }

  const saveServer = () => {
    const name = newName.trim()
    if (!name) return
    if (!editingName && mcp[name]) return // duplicate check on new

    const cfg: McpServerConfig = {}
    if (serverType === 'url' && newUrl.trim()) {
      cfg.url = newUrl.trim()
      cfg.transportType = newTransportType

      const headersMap: Record<string, string> = {}
      if (newBearerToken.trim()) {
        headersMap['Authorization'] = `Bearer ${newBearerToken.trim()}`
      }
      for (const h of newHeaders) {
        const k = h.key.trim()
        const v = h.value.trim()
        if (k && v) {
          headersMap[k] = v
        }
      }
      if (Object.keys(headersMap).length > 0) {
        cfg.headers = headersMap
      }
    } else {
      Object.assign(cfg, splitCommand(newCommand))
      const args = newArgs.split(' ').map(a => a.trim()).filter(Boolean)
      if (args.length > 0) cfg.args = args
    }

    const next = { ...mcp }
    if (editingName && editingName !== name) {
      delete next[editingName]
    }
    next[name] = cfg
    onChange(next)
    setModalOpen(false)
  }

  const handleJsonImport = (jsonStr: string) => {
    setRawJsonInput(jsonStr)
    try {
      const parsed = JSON.parse(jsonStr.trim())
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const nextList = [...newHeaders]
        let bearer = newBearerToken
        for (const [k, v] of Object.entries(parsed)) {
          const key = k.trim()
          const val = String(v).trim()
          if (!key) continue
          if (key.toLowerCase() === 'authorization' && val.startsWith('Bearer ')) {
            bearer = val.slice(7)
          } else {
            const existingIdx = nextList.findIndex(h => h.key.toLowerCase() === key.toLowerCase())
            if (existingIdx >= 0) {
              nextList[existingIdx].value = val
            } else {
              nextList.push({ key, value: val })
            }
          }
        }
        setNewHeaders(nextList)
        setNewBearerToken(bearer)
      }
    } catch {
      /* user may still be typing json */
    }
  }

  const removeServer = (name: string) => {
    const next = { ...mcp }
    delete next[name]
    onChange(next)
  }

  const statusFor = (name: string): McpServerStatus | undefined => status.find(s => s.name === name)

  const testConnections = async () => {
    if (testing) return
    setTesting(true)
    try {
      await onReconnect()
    } finally {
      setTesting(false)
    }
  }

  const serverCount = Object.keys(mcp).length
  const connectedCount = status.filter(s => s.status === 'connected').length

  return (
    <div className="settings-tab mcp-tab">
      <div className="mcp-header">
        <div className="mcp-header-info">
          <p className="settings-hint">
            {t('Model Context Protocol (MCP) servers extend agent capabilities with external tools, APIs, and services via stdio commands or HTTP endpoints (SSE & Streamable HTTP).')}
          </p>
          {serverCount > 0 && (
            <div className="mcp-summary-bar">
              <div className="summary-pill badge-allow">
                <CheckCircle2 size={13} />
                <span>{t('{connected} / {total} Connected', { connected: connectedCount, total: serverCount })}</span>
              </div>
            </div>
          )}
        </div>

        <div className="mcp-head-actions">
          <button
            type="button"
            className="btn small"
            onClick={() => void testConnections()}
            disabled={testing || serverCount === 0}
          >
            <RefreshCw size={13} className={testing ? 'spin' : ''} aria-hidden="true" />
            <span>{t(testing ? 'Testing...' : 'Test Connections')}</span>
          </button>
          <button type="button" className="btn primary small" onClick={openAdd}>
            <Plus size={14} aria-hidden="true" />
            <span>{t('Add Server')}</span>
          </button>
        </div>
      </div>

      {serverCount === 0 ? (
        <div className="mcp-empty-card">
          <div className="mcp-empty-icon">
            <Server size={24} aria-hidden="true" />
          </div>
          <div className="mcp-empty-text">
            <h4>{t('No MCP Servers Configured')}</h4>
            <p>{t('Connect a stdio command (e.g. npx @playwright/mcp) or HTTP/SSE endpoint to equip agent tools.')}</p>
          </div>
          <button type="button" className="btn primary small" onClick={openAdd}>
            <Plus size={14} aria-hidden="true" />
            <span>{t('Add your first server')}</span>
          </button>
        </div>
      ) : (
        <div className="mcp-grid">
          {Object.entries(mcp).map(([name, cfg]) => {
            const st = statusFor(name)
            const isConnected = st?.status === 'connected'
            const isHttp = Boolean(cfg.url)
            const TypeIcon = isHttp ? Globe : Terminal

            return (
              <div className="mcp-card" key={name}>
                <div className="mcp-card-head">
                  <div className="mcp-title-group">
                    <div className="mcp-icon-badge">
                      <TypeIcon size={15} aria-hidden="true" />
                    </div>
                    <div className="mcp-name-wrapper">
                      <span className="mcp-name">{name}</span>
                      <span className="mcp-type-tag">
                        {isHttp ? `HTTP / SSE (${cfg.transportType ?? 'auto'})` : t('Stdio Command')}
                      </span>
                    </div>
                  </div>

                  <div className="mcp-status-actions">
                    <span className={`mcp-status-chip ${isConnected ? 'status-connected' : 'status-failed'}`}>
                      <span className={`mcp-dot ${st?.status ?? 'error'}`} />
                      <span>
                        {isConnected
                          ? t(st.tools.length === 1 ? '{n} tool' : '{n} tools', { n: st.tools.length })
                          : t('Disconnected')}
                      </span>
                    </span>
                    <button
                      type="button"
                      className="icon-btn"
                      title={t('Edit server')}
                      onClick={() => openEdit(name)}
                    >
                      <Edit3 size={14} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="icon-btn danger"
                      title={t('Remove server')}
                      onClick={() => setConfirmDeleteName(name)}
                    >
                      <Trash2 size={14} aria-hidden="true" />
                    </button>
                  </div>
                </div>

                {st?.error && (
                  <div className="mcp-error-box">
                    <AlertCircle size={14} className="mcp-error-icon" aria-hidden="true" />
                    <span className="mcp-error-text">{st.error}</span>
                  </div>
                )}

                <div className="mcp-fields-grid">
                  {isHttp ? (
                    <>
                      <div className="mcp-field-item full-width">
                        <label className="mcp-field-label">{t('URL Endpoint')}</label>
                        <div className="input" style={{ background: 'var(--bg-input)', color: 'var(--text-strong)', wordBreak: 'break-all' }}>
                          {cfg.url}
                        </div>
                      </div>
                      {cfg.headers && Object.keys(cfg.headers).length > 0 && (
                        <div className="mcp-field-item full-width">
                          <label className="mcp-field-label">{t('Configured Headers')}</label>
                          <div className="mcp-headers-summary">
                            {Object.entries(cfg.headers).map(([hKey, hVal]) => {
                              const isSecret = /auth|key|token|secret|password/i.test(hKey)
                              const displayVal = isSecret
                                ? (hVal.startsWith('Bearer ') ? `Bearer ${'•'.repeat(8)}` : (hVal.startsWith('Basic ') ? `Basic ${'•'.repeat(8)}` : '•'.repeat(8)))
                                : hVal
                              return (
                                <div key={hKey} className="mcp-header-badge">
                                  <Lock size={12} className="mcp-header-lock-icon" />
                                  <span className="header-key">{hKey}:</span>
                                  <span className="header-val">{displayVal}</span>
                                </div>
                              )
                            })}
                          </div>
                        </div>
                      )}
                    </>
                  ) : (
                    <>
                      <div className="mcp-field-item">
                        <label className="mcp-field-label">{t('Command')}</label>
                        <div className="input" style={{ background: 'var(--bg-input)', color: 'var(--text-strong)' }}>
                          {cfg.command}
                        </div>
                      </div>
                      <div className="mcp-field-item">
                        <label className="mcp-field-label">{t('Arguments')}</label>
                        <div className="input" style={{ background: 'var(--bg-input)', color: 'var(--text-dim)' }}>
                          {cfg.args?.join(' ') || t('(none)')}
                        </div>
                      </div>
                    </>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      )}

      {modalOpen && (
        <BaseModal size="md" className="settings-form" onClose={() => setModalOpen(false)}>
          <BaseModal.Header title={editingName ? t('Edit MCP Server: {name}', { name: editingName }) : t('Add MCP Server')} />
          <BaseModal.Body>
            <div className="mcp-modal-content">
              <div className="mcp-type-selector">
                <button
                  type="button"
                  className={`mcp-type-btn ${serverType === 'url' ? 'active' : ''}`}
                  onClick={() => setServerType('url')}
                >
                  <Globe size={15} />
                  <span>{t('HTTP / SSE Endpoint')}</span>
                </button>
                <button
                  type="button"
                  className={`mcp-type-btn ${serverType === 'command' ? 'active' : ''}`}
                  onClick={() => setServerType('command')}
                >
                  <Terminal size={15} />
                  <span>{t('Stdio Command')}</span>
                </button>
              </div>

              <div className="settings-field">
                <label className="label" htmlFor="mcp-name">{t('Server Name')}</label>
                <input
                  id="mcp-name"
                  className="input"
                  placeholder={t('e.g. pms, playwright, github')}
                  value={newName}
                  onChange={e => setNewName(e.target.value)}
                  autoFocus
                />
              </div>

              {serverType === 'url' ? (
                <>
                  <div className="settings-field">
                    <label className="label" htmlFor="mcp-url">{t('HTTP / SSE Endpoint URL')}</label>
                    <input
                      id="mcp-url"
                      className="input"
                      placeholder="https://pms.vgsprime.com/mcp"
                      value={newUrl}
                      onChange={e => setNewUrl(e.target.value)}
                    />
                  </div>

                  <div className="settings-field">
                    <label className="label">{t('Transport Mode')}</label>
                    <div className="mcp-type-selector">
                      <button
                        type="button"
                        className={`mcp-type-btn ${newTransportType === 'auto' ? 'active' : ''}`}
                        onClick={() => setNewTransportType('auto')}
                      >
                        <span>{t('Auto (SSE → HTTP)')}</span>
                      </button>
                      <button
                        type="button"
                        className={`mcp-type-btn ${newTransportType === 'sse' ? 'active' : ''}`}
                        onClick={() => setNewTransportType('sse')}
                      >
                        <span>SSE</span>
                      </button>
                      <button
                        type="button"
                        className={`mcp-type-btn ${newTransportType === 'streamable-http' ? 'active' : ''}`}
                        onClick={() => setNewTransportType('streamable-http')}
                      >
                        <span>Streamable HTTP</span>
                      </button>
                    </div>
                    <span className="settings-hint">{t('Auto tries SSE first and falls back to Streamable HTTP if needed.')}</span>
                  </div>

                  <div className="settings-field">
                    <label className="label" htmlFor="mcp-bearer">
                      <Key size={13} style={{ display: 'inline', marginRight: 4 }} />
                      {t('Bearer Token (Optional)')}
                    </label>
                    <input
                      id="mcp-bearer"
                      type="password"
                      className="input"
                      placeholder="eyJhbGciOi..."
                      value={newBearerToken}
                      onChange={e => setNewBearerToken(e.target.value)}
                    />
                    <span className="settings-hint">{t('Automatically creates Authorization: Bearer <token> header.')}</span>
                  </div>

                  <div className="settings-field">
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                      <label className="label" style={{ marginBottom: 0 }}>{t('Custom Headers')}</label>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button
                          type="button"
                          className="btn small"
                          onClick={() => setShowJsonImport(!showJsonImport)}
                        >
                          <Code2 size={13} />
                          <span>{t(showJsonImport ? 'Hide JSON Import' : 'Paste JSON')}</span>
                        </button>
                        <button
                          type="button"
                          className="btn small"
                          onClick={() => setNewHeaders([...newHeaders, { key: '', value: '' }])}
                        >
                          <Plus size={13} />
                          <span>{t('Add Row')}</span>
                        </button>
                      </div>
                    </div>

                    {showJsonImport && (
                      <div style={{ marginBottom: 10, display: 'flex', flexDirection: 'column', gap: 4 }}>
                        <textarea
                          className="input"
                          rows={3}
                          placeholder={'{\n  "Authorization": "Basic YXBpa2V5..."\n}'}
                          value={rawJsonInput}
                          onChange={e => handleJsonImport(e.target.value)}
                          style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--fs-xs)' }}
                        />
                        <span className="settings-hint">{t('Paste JSON object above to auto-populate header fields.')}</span>
                      </div>
                    )}

                    {newHeaders.length === 0 && !showJsonImport && (
                      <span className="settings-hint" style={{ fontStyle: 'italic' }}>{t('No custom headers added yet.')}</span>
                    )}

                    {newHeaders.map((h, idx) => (
                      <div key={idx} style={{ display: 'flex', gap: 8, marginBottom: 6 }}>
                        <input
                          className="input"
                          placeholder={t('Header (e.g. Authorization or X-Api-Key)')}
                          value={h.key}
                          onChange={e => {
                            const next = [...newHeaders]
                            next[idx].key = e.target.value
                            setNewHeaders(next)
                          }}
                        />
                        <input
                          className="input"
                          type="password"
                          placeholder={t('Header Value')}
                          value={h.value}
                          onChange={e => {
                            const next = [...newHeaders]
                            next[idx].value = e.target.value
                            setNewHeaders(next)
                          }}
                        />
                        <button
                          type="button"
                          className="icon-btn danger"
                          onClick={() => setNewHeaders(newHeaders.filter((_, i) => i !== idx))}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    ))}
                  </div>
                </>
              ) : (
                <>
                  <div className="settings-field">
                    <label className="label" htmlFor="mcp-command">{t('Executable Command')}</label>
                    <input
                      id="mcp-command"
                      className="input"
                      placeholder={t('e.g. npx @playwright/mcp')}
                      value={newCommand}
                      onChange={e => setNewCommand(e.target.value)}
                    />
                  </div>
                  <div className="settings-field">
                    <label className="label" htmlFor="mcp-args">{t('Arguments')}</label>
                    <input
                      id="mcp-args"
                      className="input"
                      placeholder={t('space separated arguments (optional)')}
                      value={newArgs}
                      onChange={e => setNewArgs(e.target.value)}
                    />
                  </div>
                </>
              )}
            </div>
          </BaseModal.Body>
          <BaseModal.Footer>
            <button type="button" className="btn" onClick={() => setModalOpen(false)}>
              {t('Cancel')}
            </button>
            <button
              type="button"
              className="btn primary"
              disabled={!newName.trim() || (serverType === 'url' ? !newUrl.trim() : !newCommand.trim())}
              onClick={saveServer}
            >
              {t(editingName ? 'Save Changes' : 'Add Server')}
            </button>
          </BaseModal.Footer>
        </BaseModal>
      )}

      {confirmDeleteName && (
        <ConfirmDialog
          title={t('Disconnect MCP Server')}
          message={t('Are you sure you want to disconnect MCP server "{name}"?', { name: confirmDeleteName })}
          confirmLabel={t('Disconnect')}
          onConfirm={() => {
            removeServer(confirmDeleteName)
            setConfirmDeleteName(null)
          }}
          onCancel={() => setConfirmDeleteName(null)}
        />
      )}
    </div>
  )
}
