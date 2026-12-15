import type { ReactNode } from 'react'
import BaseModal from './common/BaseModal'
import { useT } from '../i18n'

interface Props {
  title: string
  message: ReactNode
  confirmLabel?: string
  cancelLabel?: string
  danger?: boolean
  onConfirm(): void
  onCancel(): void
}

export default function ConfirmDialog({
  title, message, confirmLabel, cancelLabel, danger = true, onConfirm, onCancel
}: Props) {
  const t = useT()
  const actions = (
    <>
      <button className="btn" onClick={onCancel}>{cancelLabel ?? t('Cancel')}</button>
      <button className={`btn ${danger ? 'danger' : 'primary'}`} autoFocus onClick={onConfirm}>
        {confirmLabel ?? t('Confirm')}
      </button>
    </>
  )

  return (
    <BaseModal
      title={title}
      onClose={onCancel}
      actions={actions}
      role="alertdialog"
      size="sm"
    >
      <p className="settings-hint">{message}</p>
    </BaseModal>
  )
}
