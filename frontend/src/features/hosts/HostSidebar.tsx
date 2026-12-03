import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  Edit3,
  Loader2,
  Play,
  Plus,
  Search,
  Star,
  Trash2,
} from 'lucide-react'
import { Button } from '../../components/ui/Button'
import { ContextMenu, MenuItem } from '../../components/ui/ContextMenu'
import { AppAPI, errMsg, model } from '../../services/api'
import { useAppStore } from '../../store/useAppStore'
import { HostModal } from './HostModal'

interface HostSidebarProps {
  onConnectHost: (host: model.HostConfig) => void
}

export const HostSidebar: React.FC<HostSidebarProps> = ({ onConnectHost }) => {
  const { hosts, tabs, activeSessionId, connectingHostIds, refreshHosts, toast } = useAppStore()
  const [keyword, setKeyword] = useState('')
  const [filterMode, setFilterMode] = useState<'all' | 'fav' | 'recent'>('all')
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({})
  const [modalOpen, setModalOpen] = useState(false)
  const [editing, setEditing] = useState<model.HostConfig | null>(null)
  const [menu, setMenu] = useState<{ x: number; y: number; host: model.HostConfig } | null>(null)
  const searchRef = useRef<HTMLInputElement>(null)

  const activeHostId = tabs.find((t) => t.sessionId === activeSessionId)?.hostId
  const connectedHostIds = useMemo(
    () => new Set(tabs.filter((t) => t.status === 'connected').map((t) => t.hostId)),
    [tabs],
  )

  // Ctrl+K focuses host search box
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        searchRef.current?.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const grouped = useMemo(() => {
    const q = keyword.trim().toLowerCase()
    let list = hosts.filter((h) => {
      if (filterMode === 'fav' && !h.favorite) return false
      if (filterMode === 'recent' && !h.lastConnectedAt) return false
      if (
        q &&
        !h.name.toLowerCase().includes(q) &&
        !h.host.toLowerCase().includes(q) &&
        !h.group.toLowerCase().includes(q)
      ) {
        return false
      }
      return true
    })

    if (filterMode === 'recent') {
      list = [...list].sort((a, b) => (b.lastConnectedAt || 0) - (a.lastConnectedAt || 0))
      return list.length > 0 ? [['最近连接', list] as [string, model.HostConfig[]]] : []
    }

    const map = new Map<string, model.HostConfig[]>()
    for (const h of list) {
      const g = h.group || '我的服务器'
      if (!map.has(g)) map.set(g, [])
      map.get(g)!.push(h)
    }
    return Array.from(map.entries())
  }, [hosts, keyword, filterMode])

  const openNew = () => {
    setEditing(null)
    setModalOpen(true)
  }

  const openEdit = (host: model.HostConfig) => {
    setEditing(host)
    setModalOpen(true)
  }

  const duplicateHost = async (host: model.HostConfig) => {
    try {
      await AppAPI.SaveHost(
        model.HostConfig.createFrom({
          ...host,
          id: '',
          name: `${host.name} (副本)`,
          password: '',
          privateKeyContent: '',
          passphrase: '',
          rememberPassword: false,
        }),
      )
      await refreshHosts()
      toast(`已复制配置: ${host.name}`, 'success')
    } catch (e) {
      toast(errMsg(e), 'error')
    }
  }

  const toggleFav = async (host: model.HostConfig) => {
    try {
      await AppAPI.ToggleHostFavorite(host.id)
      await refreshHosts()
    } catch (e) {
      toast(errMsg(e), 'error')
    }
  }

  const deleteHost = async (host: model.HostConfig) => {
    try {
      await AppAPI.DeleteHost(host.id)
      await refreshHosts()
      toast(`已删除 ${host.name}`, 'info')
    } catch (e) {
      toast(`删除失败: ${errMsg(e)}`, 'error')
    }
  }

  const menuItems = (host: model.HostConfig): MenuItem[] => [
    { label: '连接主机', icon: <Play className="w-3.5 h-3.5" />, onClick: () => onConnectHost(host) },
    { label: '编辑配置', icon: <Edit3 className="w-3.5 h-3.5" />, onClick: () => openEdit(host) },
    {
      label: host.favorite ? '取消收藏' : '加入收藏',
      icon: <Star className="w-3.5 h-3.5" />,
      onClick: () => toggleFav(host),
    },
    { label: '复制配置', icon: <Copy className="w-3.5 h-3.5" />, onClick: () => duplicateHost(host) },
    { divider: true, label: '' },
    {
      label: '删除连接',
      icon: <Trash2 className="w-3.5 h-3.5" />,
      danger: true,
      onClick: () => deleteHost(host),
    },
  ]

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* Compact search + new button matching reference */}
      <div className="px-2.5 pt-2.5 pb-2 space-y-1.5 border-b xs-border">
        <div className="flex items-center gap-1.5">
          <div className="relative flex-1">
            <Search className="w-3.5 h-3.5 xs-text-muted absolute left-2 top-1/2 -translate-y-1/2" />
            <input
              ref={searchRef}
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder="搜索主机 (Ctrl+K)"
              className="w-full h-7 rounded-[4px] bg-[var(--xs-input-bg)] border border-[var(--xs-border-strong)] pl-7 pr-2 text-xs xs-text placeholder:text-[var(--xs-text-muted)] focus:outline-none focus:border-[var(--xs-accent)]"
            />
          </div>
          <Button variant="primary" size="sm" onClick={openNew} title="新建主机连接" className="w-7 px-0 shrink-0">
            <Plus className="w-3.5 h-3.5" />
          </Button>
        </div>

        <div className="flex items-center gap-1 text-[11px]">
          {[
            { id: 'all', label: '全部' },
            { id: 'fav', label: '收藏' },
            { id: 'recent', label: '最近' },
          ].map((t) => {
            const active = filterMode === t.id
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setFilterMode(t.id as 'all' | 'fav' | 'recent')}
                className={`px-2 py-0.5 rounded-[4px] transition-colors cursor-pointer ${
                  active ? 'xs-selected font-medium xs-text' : 'xs-text-sub xs-hover'
                }`}
              >
                {t.label}
              </button>
            )
          })}
        </div>
      </div>

      {/* Host group tree */}
      <div className="flex-1 overflow-y-auto px-2 py-1.5 space-y-1">
        {grouped.length === 0 ? (
          <div className="py-8 px-3 text-center xs-text-muted space-y-2">
            <p className="text-xs">
              {filterMode === 'fav'
                ? '暂无收藏主机'
                : filterMode === 'recent'
                  ? '暂无最近连接记录'
                  : '还没有配置主机'}
            </p>
            {filterMode === 'all' && (
              <Button variant="primary" size="xs" onClick={openNew}>
                <Plus className="w-3.5 h-3.5" />
                新建连接
              </Button>
            )}
          </div>
        ) : (
          grouped.map(([groupName, items]) => {
            const isClosed = !!collapsed[groupName]
            return (
              <div key={groupName}>
                <button
                  type="button"
                  onClick={() => setCollapsed((s) => ({ ...s, [groupName]: !s[groupName] }))}
                  className="w-full flex items-center gap-1 px-1 py-1 text-[11px] font-medium xs-text-sub hover:text-[var(--xs-text)] rounded-[4px] cursor-pointer"
                >
                  {isClosed ? <ChevronRight className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                  <span className="truncate">{groupName}</span>
                  <span className="xs-text-muted font-mono">({items.length})</span>
                </button>

                {!isClosed && (
                  <div className="space-y-0.5 mt-0.5">
                    {items.map((host) => {
                      const isConnecting = !!connectingHostIds[host.id]
                      const isOnline = connectedHostIds.has(host.id)
                      const isSelected = activeHostId === host.id

                      return (
                        <div
                          key={host.id}
                          onDoubleClick={() => !isConnecting && onConnectHost(host)}
                          onContextMenu={(e) => {
                            e.preventDefault()
                            setMenu({ x: e.clientX, y: e.clientY, host })
                          }}
                          title={`${host.name} (${host.host || host.serialPort}) · 双击连接`}
                          className={`group flex items-center gap-2 px-2 py-1.5 rounded-[4px] transition-colors ${
                            isConnecting
                              ? 'xs-selected cursor-wait'
                              : isSelected
                                ? 'xs-selected cursor-pointer'
                                : 'xs-hover cursor-pointer'
                          }`}
                        >
                          {isConnecting ? (
                            <Loader2 className="w-3 h-3 animate-spin shrink-0" style={{ color: 'var(--xs-accent)' }} />
                          ) : (
                            <span
                              className="w-2 h-2 rounded-full shrink-0"
                              style={{
                                backgroundColor: isOnline ? 'var(--xs-online)' : 'var(--xs-border-strong)',
                              }}
                            />
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1">
                              <span className="text-xs xs-text truncate font-medium">{host.name}</span>
                              {host.favorite && (
                                <Star className="w-2.5 h-2.5 shrink-0 fill-current" style={{ color: 'var(--xs-warn)' }} />
                              )}
                            </div>
                            {isConnecting && (
                              <div className="text-[10px]" style={{ color: 'var(--xs-accent)' }}>
                                正在连接...
                              </div>
                            )}
                          </div>
                          {!isConnecting && (
                            <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity">
                              {filterMode === 'recent' && <Clock className="w-3 h-3 xs-text-muted" />}
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  onConnectHost(host)
                                }}
                                className="p-0.5 rounded-[3px] xs-hover cursor-pointer"
                                style={{ color: 'var(--xs-accent)' }}
                                title="连接"
                              >
                                <Play className="w-3 h-3" />
                              </button>
                            </div>
                          )}
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            )
          })
        )}
      </div>

      <HostModal
        open={modalOpen}
        editingHost={editing}
        onClose={() => setModalOpen(false)}
        onSavedAndConnect={onConnectHost}
      />
      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          items={menuItems(menu.host)}
          onClose={() => setMenu(null)}
        />
      )}
    </div>
  )
}
