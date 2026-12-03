import React, { useState } from 'react'
import { Eye, EyeOff } from 'lucide-react'

export const Field: React.FC<{ label: string; hint?: string; children: React.ReactNode }> = ({
  label,
  hint,
  children,
}) => (
  <div className="flex flex-col gap-1">
    <div className="flex items-center justify-between gap-2">
      <label className="text-xs font-medium xs-text">{label}</label>
      {hint && <span className="text-[11px] xs-text-sub">{hint}</span>}
    </div>
    {children}
  </div>
)

const inputBase =
  'w-full rounded-[4px] border border-[var(--xs-border-strong)] bg-[var(--xs-input-bg)] px-2.5 py-1.5 text-xs text-[var(--xs-text)] placeholder:text-[var(--xs-text-muted)] focus:outline-none focus:border-[var(--xs-accent)] transition-colors'

export const TextInput: React.FC<React.InputHTMLAttributes<HTMLInputElement>> = ({
  className = '',
  ...props
}) => <input className={`${inputBase} ${className}`} {...props} />

export const PasswordInput: React.FC<Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type'>> = ({
  className = '',
  ...props
}) => {
  const [visible, setVisible] = useState(false)
  return (
    <div className="relative">
      <input
        type={visible ? 'text' : 'password'}
        className={`${inputBase} pr-8 ${className}`}
        {...props}
      />
      <button
        type="button"
        tabIndex={-1}
        onClick={() => setVisible((v) => !v)}
        title={visible ? '隐藏密码' : '显示密码'}
        className="absolute right-2 top-1/2 -translate-y-1/2 xs-text-sub hover:text-[var(--xs-text)] cursor-pointer"
      >
        {visible ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
      </button>
    </div>
  )
}

export const TextArea: React.FC<React.TextareaHTMLAttributes<HTMLTextAreaElement>> = ({
  className = '',
  ...props
}) => <textarea className={`${inputBase} font-mono ${className}`} {...props} />

export const SelectInput: React.FC<React.SelectHTMLAttributes<HTMLSelectElement>> = ({
  className = '',
  children,
  ...props
}) => (
  <select className={`${inputBase} ${className}`} {...props}>
    {children}
  </select>
)

export const Checkbox: React.FC<{
  checked: boolean
  onChange: (checked: boolean) => void
  label: string
}> = ({ checked, onChange, label }) => (
  <label className="inline-flex items-center gap-2 text-xs xs-text cursor-pointer select-none">
    <input
      type="checkbox"
      checked={checked}
      onChange={(e) => onChange(e.target.checked)}
      className="rounded-[3px] accent-[var(--xs-accent)] w-3.5 h-3.5"
    />
    <span>{label}</span>
  </label>
)

export const Switch: React.FC<{
  checked: boolean
  onChange: (checked: boolean) => void
  label?: string
}> = ({ checked, onChange, label }) => (
  <label className="inline-flex items-center gap-2 cursor-pointer select-none shrink-0">
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="relative inline-block w-9 h-[20px] rounded-full transition-colors cursor-pointer border border-[var(--xs-border-strong)] p-0 shrink-0"
      style={{ backgroundColor: checked ? 'var(--xs-accent)' : 'var(--xs-track)' }}
    >
      <span
        className={`block absolute left-0 top-[2px] w-[14px] h-[14px] rounded-full bg-white shadow-xs transition-transform duration-150 ${
          checked ? 'translate-x-[18px]' : 'translate-x-[2px]'
        }`}
      />
    </button>
    {label && <span className="text-xs xs-text">{label}</span>}
  </label>
)

export const RangeSlider: React.FC<{
  label: string
  value: number
  min: number
  max: number
  step: number
  display: string
  onChange: (val: number) => void
}> = ({ label, value, min, max, step, display, onChange }) => (
  <div className="flex flex-col gap-1">
    <div className="flex items-center justify-between text-xs">
      <span className="xs-text">{label}</span>
      <span className="font-mono text-[11px] font-medium" style={{ color: 'var(--xs-accent)' }}>
        {display}
      </span>
    </div>
    <input
      type="range"
      min={min}
      max={max}
      step={step}
      value={value}
      onChange={(e) => onChange(parseFloat(e.target.value))}
      className="w-full accent-[var(--xs-accent)] cursor-pointer h-1.5"
    />
  </div>
)
