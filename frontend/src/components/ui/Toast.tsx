import React from 'react'
import { CheckCircle2, AlertCircle, Info, X } from 'lucide-react'
import { useAppStore } from '../../store/useAppStore'

export const ToastContainer: React.FC = () => {
  const { toasts, dismissToast } = useAppStore()
  if (toasts.length === 0) return null

  return (
    <div className="fixed bottom-8 right-4 z-[60] flex flex-col gap-1.5 max-w-sm">
      {toasts.map((t) => (
        <div
          key={t.id}
          className="flex items-center gap-2 px-3 py-2 rounded-[5px] xs-popover text-xs xs-text"
          style={{
            borderLeftWidth: 3,
            borderLeftColor:
              t.type === 'error'
                ? 'var(--xs-error)'
                : t.type === 'success'
                  ? 'var(--xs-online)'
                  : 'var(--xs-accent)',
          }}
        >
          {t.type === 'error' && <AlertCircle className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--xs-error)' }} />}
          {t.type === 'success' && <CheckCircle2 className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--xs-online)' }} />}
          {t.type === 'info' && <Info className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--xs-accent)' }} />}
          <span className="flex-1 break-all">{t.message}</span>
          <button
            type="button"
            onClick={() => dismissToast(t.id)}
            className="xs-text-muted hover:text-[var(--xs-text)] cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      ))}
    </div>
  )
}
