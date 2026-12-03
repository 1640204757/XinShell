import React, { useEffect, useState } from 'react'
import { Copy, Loader2, Minus, Moon, Square, Sun, X } from 'lucide-react'
import appIcon from '../../assets/appicon.png'
import { NavPage, useAppStore } from '../../store/useAppStore'
import { AppAPI, model } from '../../services/api'
import { resolveThemeId } from '../../theme/themes'
import {
  Quit,
  WindowIsMaximised,
  WindowMinimise,
  WindowToggleMaximise,
} from '../../../wailsjs/runtime/runtime'

interface TitleBarProps {
  connectingNames: string[]
}

const topModules: { id: NavPage; label: string }[] = [
  { id: 'ssh', label: 'SSH' },
  { id: 'sftp', label: 'SFTP' },
  { id: 'tunnel', label: 'Tunnel' },
  { id: 'rdp', label: 'RDP' },
  { id: 'serial', label: 'Serial' },
  { id: 'mcp', label: 'MCP' },
]

export const TitleBar: React.FC<TitleBarProps> = ({ connectingNames }) => {
  const { activePage, setActivePage, appearance, setAppearance, mcpStatus } = useAppStore()
  const activeThemeId = resolveThemeId(appearance.theme)
  const [maximised, setMaximised] = useState(false)

  useEffect(() => {
    const syncMax = () => {
      WindowIsMaximised()
        .then(setMaximised)
        .catch(() => {})
    }
    syncMax()
    window.addEventListener('resize', syncMax)
    return () => window.removeEventListener('resize', syncMax)
  }, [])

  const toggleTheme = async () => {
    const nextTheme = activeThemeId === 'dark' ? 'light' : 'dark'
    const next = model.AppearanceSettings.createFrom({ ...appearance, theme: nextTheme })
    setAppearance(next)
    try {
      const saved = await AppAPI.SaveAppearance(next)
      setAppearance(saved)
    } catch {
      // keep optimistic state
    }
  }

  const handleToggleMax = () => {
    WindowToggleMaximise()
    setTimeout(() => {
      WindowIsMaximised()
        .then(setMaximised)
        .catch(() => {})
    }, 60)
  }

  return (
    <header
      onDoubleClick={(e) => {
        if ((e.target as HTMLElement).closest('button')) return
        handleToggleMax()
      }}
      className="relative z-20 xs-drag xs-surf-titlebar h-[44px] pl-3.5 pr-0 border-b xs-border flex items-center justify-between gap-3 shrink-0 select-none"
    >
      <div className="flex items-center gap-5 min-w-0">
        {/* Brand */}
        <button
          type="button"
          onClick={() => setActivePage('home')}
          className="xs-no-drag flex items-center gap-2 cursor-pointer shrink-0"
          title="返回主页"
        >
          <img
            src={appIcon}
            alt="XinShell"
            draggable={false}
            className="w-6 h-6 rounded-[5px] object-contain shrink-0"
          />
          <span className="text-[14px] font-semibold tracking-tight xs-text">XinShell</span>
        </button>

        {/* Flat protocol switcher */}
        <nav className="xs-no-drag flex items-center gap-1">
          {topModules.map((m) => {
            const active = activePage === m.id
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => setActivePage(m.id)}
                className={`relative h-7 px-3 rounded-[5px] text-[13px] font-medium transition-colors cursor-pointer flex items-center gap-1.5 ${
                  active ? 'text-white' : 'xs-text-sub xs-hover'
                }`}
                style={active ? { backgroundColor: 'var(--xs-accent)' } : undefined}
              >
                <span>{m.label}</span>
                {m.id === 'mcp' && mcpStatus?.running && (
                  <span
                    className="w-1.5 h-1.5 rounded-full"
                    style={{ backgroundColor: active ? '#FFFFFF' : 'var(--xs-online)' }}
                  />
                )}
              </button>
            )
          })}
        </nav>
      </div>

      <div className="xs-no-drag flex items-center h-full shrink-0">
        <div className="flex items-center gap-2 pr-2.5">
          {connectingNames.length > 0 && (
            <span className="inline-flex items-center gap-1.5 px-2.5 h-7 rounded-[5px] text-xs xs-text-sub border xs-border">
              <Loader2 className="w-3.5 h-3.5 animate-spin" style={{ color: 'var(--xs-accent)' }} />
              正在连接 {connectingNames[0]}...
            </span>
          )}

          <button
            type="button"
            onClick={toggleTheme}
            title={activeThemeId === 'dark' ? '切换为浅色主题' : '切换为深色主题'}
            className="h-7 px-2.5 rounded-[5px] inline-flex items-center gap-1.5 text-xs xs-text-sub xs-hover cursor-pointer"
          >
            {activeThemeId === 'dark' ? (
              <Sun className="w-4 h-4" style={{ color: 'var(--xs-warn)' }} />
            ) : (
              <Moon className="w-4 h-4" style={{ color: 'var(--xs-accent)' }} />
            )}
            <span>{activeThemeId === 'dark' ? '深色' : '浅色'}</span>
          </button>
        </div>

        {/* Integrated Windows window controls */}
        <div className="flex items-center h-full border-l xs-border">
          <button
            type="button"
            onClick={() => WindowMinimise()}
            title="最小化"
            className="w-11 h-full inline-flex items-center justify-center xs-text-sub xs-hover cursor-pointer transition-colors"
          >
            <Minus className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={handleToggleMax}
            title={maximised ? '向下还原' : '最大化'}
            className="w-11 h-full inline-flex items-center justify-center xs-text-sub xs-hover cursor-pointer transition-colors"
          >
            {maximised ? <Copy className="w-3.5 h-3.5" /> : <Square className="w-3.5 h-3.5" />}
          </button>
          <button
            type="button"
            onClick={() => Quit()}
            title="关闭 XinShell"
            className="w-11 h-full inline-flex items-center justify-center xs-text-sub hover:bg-[#C65C63] hover:text-white cursor-pointer transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>
    </header>
  )
}
