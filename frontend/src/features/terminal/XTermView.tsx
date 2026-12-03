import React, { useEffect, useRef, useState } from 'react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { SearchAddon } from '@xterm/addon-search'
import { WebLinksAddon } from '@xterm/addon-web-links'
import { Search, X } from 'lucide-react'
import { AppAPI, decodeBase64ToBytes, encodeBase64, EventsOn, TerminalDataEvent } from '../../services/api'
import { useAppStore } from '../../store/useAppStore'
import { buildXTermTheme, resolveThemeId, THEMES } from '../../theme/themes'

interface XTermViewProps {
  sessionId: string
  visible: boolean
  focused?: boolean
  onFocus?: () => void
}

export const XTermView: React.FC<XTermViewProps> = ({ sessionId, visible, focused = false, onFocus }) => {
  const containerRef = useRef<HTMLDivElement>(null)
  const termRef = useRef<Terminal | null>(null)
  const fitRef = useRef<FitAddon | null>(null)
  const searchRef = useRef<SearchAddon | null>(null)
  const writeChainRef = useRef<Promise<void>>(Promise.resolve())
  const onFocusRef = useRef(onFocus)
  onFocusRef.current = onFocus
  const appearance = useAppStore((s) => s.appearance)
  const setTerminalDims = useAppStore((s) => s.setTerminalDims)
  const toast = useAppStore((s) => s.toast)

  const [searchOpen, setSearchOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')

  useEffect(() => {
    const el = containerRef.current
    if (!el) return

    let disposed = false
    const isDark = THEMES[resolveThemeId(appearance.theme)].isDark
    const term = new Terminal({
      allowTransparency: true,
      cursorBlink: true,
      fontSize: appearance.terminalFontSize || 14,
      fontWeight: isDark ? 'normal' : '500',
      fontFamily: appearance.terminalFontFamily || "'JetBrains Mono', 'Cascadia Code', Consolas, monospace",
      scrollback: 8000,
      theme: buildXTermTheme(appearance),
    })

    const fit = new FitAddon()
    const search = new SearchAddon()
    term.loadAddon(fit)
    term.loadAddon(search)
    term.loadAddon(new WebLinksAddon())
    term.open(el)

    termRef.current = term
    fitRef.current = fit
    searchRef.current = search

    const enqueueWrite = (b64: string) => {
      writeChainRef.current = writeChainRef.current
        .then(() => AppAPI.WriteTerminal(sessionId, b64))
        .catch(() => {})
    }

    const syncSize = () => {
      if (disposed || el.offsetWidth < 60 || el.offsetHeight < 40) return
      try {
        fit.fit()
        if (term.cols >= 10 && term.rows >= 4) {
          setTerminalDims(sessionId, term.cols, term.rows)
          AppAPI.ResizeTerminal(sessionId, term.cols, term.rows).catch(() => {})
        }
      } catch {
        // ignore resize race
      }
    }

    const onDataDisposable = term.onData((data) => {
      onFocusRef.current?.()
      enqueueWrite(encodeBase64(data))
    })

    const onBinaryDisposable = term.onBinary((bin) => {
      let raw = ''
      for (let i = 0; i < bin.length; i++) {
        raw += String.fromCharCode(bin.charCodeAt(i) & 0xff)
      }
      enqueueWrite(btoa(raw))
    })

    const copySelection = async () => {
      const sel = term.getSelection()
      if (!sel) return false
      try {
        await AppAPI.ClipboardSetText(sel)
      } catch {
        await navigator.clipboard.writeText(sel).catch(() => toast('复制到剪贴板失败', 'error'))
      }
      return true
    }

    const pasteClipboard = async () => {
      try {
        const txt = await AppAPI.ClipboardGetText()
        if (txt) term.paste(txt)
      } catch {
        const txt = await navigator.clipboard.readText().catch(() => '')
        if (txt) term.paste(txt)
        else toast('读取剪贴板失败', 'error')
      }
    }

    term.attachCustomKeyEventHandler((ev) => {
      if (ev.type !== 'keydown') return true
      const key = ev.key.toLowerCase()

      if (ev.ctrlKey && ev.shiftKey && key === 'f') {
        ev.preventDefault()
        setSearchOpen((v) => !v)
        return false
      }
      if (ev.ctrlKey && key === 'c' && (ev.shiftKey || term.hasSelection())) {
        ev.preventDefault()
        ev.stopPropagation()
        copySelection().then((ok) => {
          if (ok) term.clearSelection()
        })
        return false
      }
      if (ev.ctrlKey && ev.shiftKey && key === 'v') {
        ev.preventDefault()
        ev.stopPropagation()
        pasteClipboard()
        return false
      }
      return true
    })

    const offData = EventsOn('terminal:data', (ev: TerminalDataEvent) => {
      if (!disposed && ev && ev.sessionId === sessionId && ev.dataB64) {
        term.write(decodeBase64ToBytes(ev.dataB64))
      }
    })

    AppAPI.AttachSession(sessionId)
      .then((backlogB64) => {
        if (!disposed && backlogB64) {
          term.write(decodeBase64ToBytes(backlogB64))
        }
      })
      .catch(() => {})

    const ro = new ResizeObserver(() => syncSize())
    ro.observe(el)
    const initTimer = setTimeout(syncSize, 30)

    return () => {
      disposed = true
      clearTimeout(initTimer)
      ro.disconnect()
      offData()
      onDataDisposable.dispose()
      onBinaryDisposable.dispose()
      term.dispose()
      termRef.current = null
      fitRef.current = null
      searchRef.current = null
    }
  }, [sessionId])

  // Live theme / accent / font update without reinitializing session
  useEffect(() => {
    const term = termRef.current
    const fit = fitRef.current
    if (!term || !fit) return
    const isDark = THEMES[resolveThemeId(appearance.theme)].isDark
    term.options.theme = buildXTermTheme(appearance)
    term.options.fontWeight = isDark ? 'normal' : '500'
    term.options.fontSize = appearance.terminalFontSize || 14
    term.options.fontFamily = appearance.terminalFontFamily || "'JetBrains Mono', 'Cascadia Code', Consolas, monospace"
    if (visible) {
      try {
        fit.fit()
        setTerminalDims(sessionId, term.cols, term.rows)
        AppAPI.ResizeTerminal(sessionId, term.cols, term.rows).catch(() => {})
      } catch {
        // ignore
      }
    }
  }, [appearance.theme, appearance.accentColor, appearance.terminalFontSize, appearance.terminalFontFamily, visible, sessionId, setTerminalDims])

  useEffect(() => {
    if (!visible) return
    const timer = setTimeout(() => {
      if (fitRef.current && termRef.current) {
        try {
          fitRef.current.fit()
          setTerminalDims(sessionId, termRef.current.cols, termRef.current.rows)
          AppAPI.ResizeTerminal(sessionId, termRef.current.cols, termRef.current.rows).catch(() => {})
          if (focused) termRef.current.focus()
        } catch {
          // ignore
        }
      }
    }, 20)
    return () => clearTimeout(timer)
  }, [visible, focused, sessionId, setTerminalDims])

  const closeSearch = () => {
    setSearchOpen(false)
    termRef.current?.focus()
  }

  const handleRightClick = async (e: React.MouseEvent) => {
    e.preventDefault()
    const term = termRef.current
    if (!term) return
    const sel = term.getSelection()
    if (sel) {
      try {
        await AppAPI.ClipboardSetText(sel)
        term.clearSelection()
      } catch {
        toast('复制到剪贴板失败', 'error')
      }
    } else {
      try {
        const text = await AppAPI.ClipboardGetText()
        if (text) term.paste(text)
      } catch {
        toast('读取剪贴板失败', 'error')
      }
    }
  }

  return (
    <div
      className={`relative w-full h-full ${visible ? 'block' : 'hidden'}`}
      onMouseDown={() => onFocusRef.current?.()}
      onFocusCapture={() => onFocusRef.current?.()}
      onContextMenu={handleRightClick}
    >
      {searchOpen && (
        <div className="absolute top-2 right-3 z-20 flex items-center gap-1.5 rounded-[5px] xs-popover px-2.5 py-1">
          <Search className="w-3.5 h-3.5 xs-text-sub" />
          <input
            autoFocus
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value)
              searchRef.current?.findNext(e.target.value)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                if (e.shiftKey) searchRef.current?.findPrevious(searchQuery)
                else searchRef.current?.findNext(searchQuery)
              } else if (e.key === 'Escape') {
                closeSearch()
              }
            }}
            placeholder="终端内搜索..."
            className="w-44 bg-transparent text-xs xs-text focus:outline-none"
          />
          <button
            type="button"
            onClick={closeSearch}
            className="xs-text-muted hover:text-[var(--xs-text)] cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
      <div ref={containerRef} className="w-full h-full" />
    </div>
  )
}
