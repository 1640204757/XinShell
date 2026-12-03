import React, { useEffect, useRef } from 'react'
import { X } from 'lucide-react'

// Module-level stack ensures Escape only closes the topmost active Modal
// (e.g. pressing Esc in AuthChallengeModal never closes an underlying HostModal).
const modalStack: symbol[] = []

interface ModalProps {
  open: boolean
  title: string
  subtitle?: string
  widthClass?: string
  onClose?: () => void
  footer?: React.ReactNode
  children: React.ReactNode
}

export const Modal: React.FC<ModalProps> = ({
  open,
  title,
  subtitle,
  widthClass = 'max-w-lg',
  onClose,
  footer,
  children,
}) => {
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  useEffect(() => {
    if (!open) return
    const id = Symbol('modal')
    modalStack.push(id)

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.repeat && modalStack[modalStack.length - 1] === id && onCloseRef.current) {
        e.preventDefault()
        e.stopImmediatePropagation()
        onCloseRef.current()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      const idx = modalStack.lastIndexOf(id)
      if (idx >= 0) modalStack.splice(idx, 1)
    }
  }, [open])

  if (!open) return null

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/25 p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && onClose) onClose()
      }}
    >
      <div className={`w-full ${widthClass} xs-popover rounded-[6px] flex flex-col max-h-[88vh]`}>
        <div className="flex items-center justify-between px-4 py-2.5 border-b xs-border">
          <div className="min-w-0">
            <h3 className="text-[13px] font-semibold xs-text truncate">{title}</h3>
            {subtitle && <p className="text-[11px] xs-text-sub truncate mt-0.5">{subtitle}</p>}
          </div>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="p-1 rounded-[4px] xs-text-sub xs-hover cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
        <div className="p-4 overflow-y-auto flex-1 select-text">{children}</div>
        {footer && (
          <div className="flex items-center justify-end gap-2 px-4 py-2.5 border-t xs-border">
            {footer}
          </div>
        )}
      </div>
    </div>
  )
}
