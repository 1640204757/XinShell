import React, { useEffect, useRef } from 'react'

export interface MenuItem {
  label: string
  icon?: React.ReactNode
  danger?: boolean
  divider?: boolean
  disabled?: boolean
  onClick?: () => void
}

interface ContextMenuProps {
  x: number
  y: number
  items: MenuItem[]
  onClose: () => void
}

export const ContextMenu: React.FC<ContextMenuProps> = ({ x, y, items, onClose }) => {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const close = () => onClose()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('mousedown', close)
    window.addEventListener('keydown', onKey)
    window.addEventListener('resize', close)
    return () => {
      window.removeEventListener('mousedown', close)
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('resize', close)
    }
  }, [onClose])

  const clampedX = Math.min(x, window.innerWidth - 196)
  const clampedY = Math.min(y, window.innerHeight - items.length * 32 - 20)

  return (
    <div
      ref={ref}
      style={{ left: Math.max(8, clampedX), top: Math.max(8, clampedY) }}
      onMouseDown={(e) => e.stopPropagation()}
      className="fixed z-50 min-w-[176px] xs-popover rounded-[5px] py-1"
    >
      {items.map((item, idx) =>
        item.divider ? (
          <div key={idx} className="my-1 border-t xs-border" />
        ) : (
          <button
            key={idx}
            type="button"
            disabled={item.disabled}
            onClick={() => {
              onClose()
              item.onClick?.()
            }}
            style={item.danger ? { color: 'var(--xs-error)' } : undefined}
            className={`w-full flex items-center gap-2 px-3 py-1.5 text-xs text-left transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
              item.danger ? 'hover:bg-rose-500/10' : 'xs-text xs-hover'
            }`}
          >
            {item.icon && <span className="w-3.5 h-3.5 flex items-center justify-center">{item.icon}</span>}
            <span>{item.label}</span>
          </button>
        ),
      )}
    </div>
  )
}
