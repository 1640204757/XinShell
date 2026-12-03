import React, { useRef, useState } from 'react'

interface SplitPaneProps {
  direction: 'horizontal' | 'vertical'
  initialSize: number
  minSize?: number
  maxSize?: number
  reverse?: boolean
  storageKey?: string
  hideFirst?: boolean
  hideSecond?: boolean
  first: React.ReactNode
  second: React.ReactNode
  className?: string
}

export const SplitPane: React.FC<SplitPaneProps> = ({
  direction,
  initialSize,
  minSize = 140,
  maxSize = 680,
  reverse = false,
  storageKey,
  hideFirst = false,
  hideSecond = false,
  first,
  second,
  className = '',
}) => {
  const [size, setSize] = useState(() => {
    if (storageKey) {
      const saved = Number(localStorage.getItem(storageKey))
      if (!Number.isNaN(saved) && saved >= minSize && saved <= maxSize) {
        return saved
      }
    }
    return initialSize
  })
  const containerRef = useRef<HTMLDivElement>(null)

  const onMouseDown = (e: React.MouseEvent) => {
    e.preventDefault()
    const startPos = direction === 'horizontal' ? e.clientX : e.clientY
    const startSize = size
    let latest = startSize

    const onMove = (ev: MouseEvent) => {
      const current = direction === 'horizontal' ? ev.clientX : ev.clientY
      const delta = current - startPos
      const next = reverse ? startSize - delta : startSize + delta
      latest = Math.max(minSize, Math.min(maxSize, next))
      setSize(latest)
    }
    const onUp = () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
      if (storageKey) {
        localStorage.setItem(storageKey, String(Math.round(latest)))
      }
      window.dispatchEvent(new Event('resize'))
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  const isH = direction === 'horizontal'
  const firstStyle: React.CSSProperties = hideFirst
    ? { display: 'none' }
    : hideSecond || reverse
      ? { flex: 1, minWidth: 0, minHeight: 0 }
      : isH
        ? { width: size }
        : { height: size }
  const secondStyle: React.CSSProperties = hideSecond
    ? { display: 'none' }
    : hideFirst || !reverse
      ? { flex: 1, minWidth: 0, minHeight: 0 }
      : isH
        ? { width: size }
        : { height: size }

  return (
    <div
      ref={containerRef}
      className={`flex ${isH ? 'flex-row' : 'flex-col'} w-full h-full min-w-0 min-h-0 ${className}`}
    >
      <div style={firstStyle} className="min-w-0 min-h-0 flex flex-col overflow-hidden">
        {first}
      </div>
      {!hideFirst && !hideSecond && (
        <div
          onMouseDown={onMouseDown}
          onDoubleClick={() => {
            setSize(initialSize)
            if (storageKey) localStorage.removeItem(storageKey)
            setTimeout(() => window.dispatchEvent(new Event('resize')), 10)
          }}
          title="拖拽调整尺寸（双击恢复默认）"
          className={`shrink-0 transition-colors bg-[var(--xs-border)] hover:bg-[var(--xs-accent)] ${
            isH ? 'w-[1px] hover:w-[2px] cursor-col-resize' : 'h-[1px] hover:h-[2px] cursor-row-resize'
          }`}
        />
      )}
      <div style={secondStyle} className="min-w-0 min-h-0 flex flex-col overflow-hidden">
        {second}
      </div>
    </div>
  )
}
