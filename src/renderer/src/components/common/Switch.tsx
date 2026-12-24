export interface SwitchProps {
  checked: boolean
  onChange: (checked: boolean) => void
  ariaLabel?: string
  disabled?: boolean
}

export default function Switch({ checked, onChange, ariaLabel, disabled }: SwitchProps) {
  return (
    <input
      type="checkbox"
      role="switch"
      className="switch"
      checked={checked}
      disabled={disabled}
      aria-label={ariaLabel}
      onChange={e => onChange(e.target.checked)}
    />
  )
}
