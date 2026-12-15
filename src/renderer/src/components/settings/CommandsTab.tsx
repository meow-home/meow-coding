import { useEffect, useState } from 'react'
import type { Command } from '@shared/types'
import Modal from './Modal'
import ConfirmDialog from '../ConfirmDialog'
import { useT } from '../../i18n'
import { useRichT } from '../../i18n/rich'

interface Props {
  projectPath?: string
}

type ModalState = { mode: 'add' } | { mode: 'edit'; command: Command } | null

export default function CommandsTab({ projectPath }: Props) {
  const t = useT()
  const rich = useRichT()
  const [commands, setCommands] = useState<Command[]>([])
  const [modal, setModal] = useState<ModalState>(null)
  const [confirmRemoveName, setConfirmRemoveName] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [template, setTemplate] = useState('')
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')

  const refresh = () => {
    void window.api.listCommands(projectPath ?? '').then(setCommands)
  }

  useEffect(() => {
    refresh()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectPath])

  const openAdd = () => {
    setName('')
    setDescription('')
    setTemplate('')
    setModal({ mode: 'add' })
  }

  const openEdit = (command: Command) => {
    setName(command.name)
    setDescription(command.description)
    setTemplate(command.template)
    setModal({ mode: 'edit', command })
  }

  const save = async () => {
    if (!modal) return
    setError('')
    setStatus('')
    try {
      await window.api.saveCommand({ name, description, template })
      setModal(null)
      setStatus(t('Command "{name}" saved.', { name }))
      refresh()
    } catch (err) {
      setError(String(err))
    }
  }

  const remove = async (cmdName: string) => {
    setError('')
    try {
      await window.api.removeCommand(cmdName)
      refresh()
    } catch (err) {
      setError(String(err))
    }
  }

  return (
    <div className="settings-tab commands-tab">
      <div className="agents-head">
        <p className="settings-hint">
          {rich('Slash commands expand into a prompt sent to the session. Template variables: {range}, {arguments}, {path} file refs, and {cmd} shell output.', {
            range: <><code>$1</code>…<code>$N</code></>,
            arguments: <code>$ARGUMENTS</code>,
            path: <code>@path</code>,
            cmd: <code>{'!`cmd`'}</code>
          })}
        </p>
        <button className="btn primary small" onClick={openAdd}>{t('+ Add command')}</button>
      </div>
      {commands.map(c => (
        <div className="permission-row" key={c.name}>
          <span className="permission-tool">/{c.name}</span>
          <span className="command-tab-desc">{c.description}</span>
          <button className="btn small" onClick={() => openEdit(c)}>{t('Edit')}</button>
          {!c.builtIn && c.type !== 'system' && (
            <button className="btn small danger" onClick={() => setConfirmRemoveName(c.name)}>{t('Remove')}</button>
          )}
        </div>
      ))}
      {status && <div className="settings-status">{status}</div>}
      {error && <div className="settings-error">{error}</div>}

      {confirmRemoveName && (
        <ConfirmDialog
          title={t('Remove Command')}
          message={t('Are you sure you want to remove slash command "/{name}"?', { name: confirmRemoveName })}
          confirmLabel={t('Remove')}
          onConfirm={() => {
            void remove(confirmRemoveName)
            setConfirmRemoveName(null)
          }}
          onCancel={() => setConfirmRemoveName(null)}
        />
      )}

      {modal && (
        <Modal
          title={modal.mode === 'edit' ? t('Edit /{name}', { name: modal.command.name }) : t('Add command')}
          onClose={() => setModal(null)}
          onSubmit={() => void save()}
          submitLabel={modal.mode === 'edit' ? t('Save') : t('Add')}
          submitDisabled={!name.trim() || !template.trim()}
        >
          <input
            className="input"
            placeholder={t('name (e.g. lint)')}
            value={name}
            disabled={modal.mode === 'edit'}
            onChange={e => setName(e.target.value)}
          />
          <input
            className="input"
            placeholder={t('description')}
            value={description}
            onChange={e => setDescription(e.target.value)}
          />
          <textarea
            className="input commands-template"
            placeholder={t('template — e.g. Run the linter and fix any errors ($1 = path)')}
            value={template}
            onChange={e => setTemplate(e.target.value)}
          />
        </Modal>
      )}
    </div>
  )
}
