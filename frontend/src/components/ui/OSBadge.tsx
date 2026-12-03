import React from 'react'
import { Monitor, Server, Terminal, Usb } from 'lucide-react'

interface OSBadgeProps {
  protocol: string
  osHint?: string
  size?: 'sm' | 'md'
}

const osStyleMap: Record<string, { label: string; bg: string; fg: string }> = {
  debian: { label: 'Deb', bg: '#C65C63', fg: '#FFFFFF' },
  ubuntu: { label: 'Ubu', bg: '#C97B48', fg: '#FFFFFF' },
  centos: { label: 'Cen', bg: '#8468A8', fg: '#FFFFFF' },
  rocky: { label: 'Rky', bg: '#4E9C69', fg: '#FFFFFF' },
  alpine: { label: 'Alp', bg: '#5882A8', fg: '#FFFFFF' },
  windows: { label: 'Win', bg: '#5A80A6', fg: '#FFFFFF' },
  linux: { label: 'Lnx', bg: '#6E7A85', fg: '#FFFFFF' },
}

export const OSBadge: React.FC<OSBadgeProps> = ({ protocol, osHint, size = 'sm' }) => {
  const dim = size === 'md' ? 'w-7 h-7 text-[10px]' : 'w-5 h-5 text-[9px]'

  if (protocol === 'rdp') {
    return (
      <span
        className={`${dim} rounded-[4px] inline-flex items-center justify-center shrink-0 text-white`}
        style={{ backgroundColor: '#5A80A6' }}
      >
        <Monitor className={size === 'md' ? 'w-3.5 h-3.5' : 'w-3 h-3'} />
      </span>
    )
  }
  if (protocol === 'serial') {
    return (
      <span
        className={`${dim} rounded-[4px] inline-flex items-center justify-center shrink-0 text-white`}
        style={{ backgroundColor: '#B5894B' }}
      >
        <Usb className={size === 'md' ? 'w-3.5 h-3.5' : 'w-3 h-3'} />
      </span>
    )
  }

  const key = (osHint || '').toLowerCase()
  const meta = osStyleMap[key]
  if (meta) {
    return (
      <span
        className={`${dim} rounded-[4px] inline-flex items-center justify-center font-mono font-bold shrink-0`}
        style={{ backgroundColor: meta.bg, color: meta.fg }}
        title={key.toUpperCase()}
      >
        {meta.label}
      </span>
    )
  }

  return (
    <span
      className={`${dim} rounded-[4px] inline-flex items-center justify-center shrink-0`}
      style={{ backgroundColor: 'var(--xs-selected)', color: 'var(--xs-accent)' }}
    >
      {size === 'md' ? <Terminal className="w-3.5 h-3.5" /> : <Server className="w-3 h-3" />}
    </span>
  )
}
