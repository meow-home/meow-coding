import type { ReactNode } from 'react'
import BaseModal from '../common/BaseModal'
import { useT } from '../../i18n'

interface Props {
  title: string
  onClose(): void
  children: ReactNode
  submitLabel?: string
  onSubmit?(): void
  submitDisabled?: boolean
}

export default function Modal({
  title, onClose, children, submitLabel, onSubmit, submitDisabled = false
}: Props) {
  const t = useT()
  const actions = (
    <>
      <button className="btn" onClick={onClose}>{t('Cancel')}</button>
      {onSubmit && (
        <button className="btn primary submit" disabled={submitDisabled} onClick={onSubmit}>
          {submitLabel ?? t('Save')}
        </button>
      )}
    </>
  )

  return (
    <BaseModal
      title={title}
      onClose={onClose}
      actions={actions}
      className="settings-form"
    >
      {children}
    </BaseModal>
  )
}
