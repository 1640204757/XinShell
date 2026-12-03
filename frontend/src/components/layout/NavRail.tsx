import React from 'react'
import {
  ArrowLeftRight,
  Bot,
  FolderOpen,
  Home,
  PanelLeftClose,
  PanelLeftOpen,
  Server,
  Settings,
  TerminalSquare,
} from 'lucide-react'
import { NavPage, useAppStore } from '../../store/useAppStore'
import { AppAPI, model } from '../../services/api'

interface NavItem {
  id: NavPage
  label: string
  icon: React.FC<{ className?: string }>
}

const navItems: NavItem[] = [
  { id: 'home', label: '主页', icon: Home },
  { id: 'ssh', label: '终端', icon: TerminalSquare },
  { id: 'hosts', label: '主机', icon: Server },
  { id: 'sftp', label: '文件', icon: FolderOpen },
  { id: 'tunnel', label: '转发', icon: ArrowLeftRight },
  { id: 'mcp', label: 'MCP', icon: Bot },
]

export const NavRail: React.FC = () => {
  const { activePage, setActivePage, appearance, setAppearance, tabs, transfers } = useAppStore()
  const compact = !!appearance.navCompact

  const activeTransferCount = Object.values(transfers).filter((t) => t.status === 'running').length

  const toggleCompact = async () => {
    const next = model.AppearanceSettings.createFrom({ ...appearance, navCompact: !compact })
    setAppearance(next)
    await AppAPI.SaveAppearance(next).catch(() => {})
    setTimeout(() => window.dispatchEvent(new Event('resize')), 20)
  }

  return (
    <aside
      className={`relative z-10 xs-surf-navrail border-r xs-border flex flex-col items-center py-2.5 shrink-0 transition-[width] duration-150 ${
        compact ? 'w-[50px]' : 'w-[66px]'
      }`}
    >
      <div className="flex flex-col items-center gap-1.5 w-full px-1.5 flex-1">
        {navItems.map((item) => {
          const Icon = item.icon
          const isActive = activePage === item.id
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActivePage(item.id)}
              title={item.label}
              className={`relative w-full flex flex-col items-center justify-center rounded-[6px] transition-colors cursor-pointer ${
                compact ? 'h-10' : 'py-2 gap-1'
              } ${isActive ? 'xs-selected font-medium' : 'xs-text-sub xs-hover'}`}
              style={isActive ? { color: 'var(--xs-accent)' } : undefined}
            >
              {isActive && (
                <span
                  className="absolute left-0 top-2 bottom-2 w-[2.5px] rounded-r"
                  style={{ backgroundColor: 'var(--xs-accent)' }}
                />
              )}
              <div className="relative">
                <Icon className="w-[19px] h-[19px]" />
                {item.id === 'ssh' && tabs.length > 0 && (
                  <span
                    className="absolute -top-1.5 -right-2 min-w-[15px] h-[15px] px-0.5 rounded-full text-[10px] leading-[15px] text-white text-center font-mono"
                    style={{ backgroundColor: 'var(--xs-accent)' }}
                  >
                    {tabs.length}
                  </span>
                )}
                {item.id === 'sftp' && activeTransferCount > 0 && (
                  <span
                    className="absolute -top-0.5 -right-1 w-2 h-2 rounded-full"
                    style={{ backgroundColor: 'var(--xs-online)' }}
                  />
                )}
              </div>
              {!compact && <span className="text-[11.5px] leading-tight">{item.label}</span>}
            </button>
          )
        })}
      </div>

      <div className="flex flex-col items-center gap-1.5 w-full px-1.5 pt-2.5 border-t xs-border">
        <button
          type="button"
          onClick={() => setActivePage('settings')}
          title="设置"
          className={`w-full flex flex-col items-center justify-center rounded-[6px] transition-colors cursor-pointer ${
            compact ? 'h-10' : 'py-2 gap-1'
          } ${activePage === 'settings' ? 'xs-selected font-medium' : 'xs-text-sub xs-hover'}`}
          style={activePage === 'settings' ? { color: 'var(--xs-accent)' } : undefined}
        >
          <Settings className="w-[19px] h-[19px]" />
          {!compact && <span className="text-[11.5px] leading-tight">设置</span>}
        </button>

        <button
          type="button"
          onClick={toggleCompact}
          title={compact ? '显示导航文字' : '仅显示图标'}
          className="w-full h-8 flex items-center justify-center rounded-[5px] xs-text-muted xs-hover cursor-pointer"
        >
          {compact ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
        </button>
      </div>
    </aside>
  )
}
