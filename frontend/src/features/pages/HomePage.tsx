import React, { useMemo, useState } from 'react'
import {
  Folder,
  LayoutGrid,
  List,
  Loader2,
  Monitor,
  Play,
  Plus,
  Search,
  Star,
  Usb,
} from 'lucide-react'
import { Button } from '../../components/ui/Button'
import { OSBadge } from '../../components/ui/OSBadge'
import { HostModal } from '../hosts/HostModal'
import { AppAPI, errMsg, model } from '../../services/api'
import { useAppStore } from '../../store/useAppStore'

interface HomePageProps {
  onConnectHost: (host: model.HostConfig) => void
}

/**
 * Overview home page:
 * quick ssh command bar, compact groups, OS-badged host grid/list.
 */
export const HomePage: React.FC<HomePageProps> = ({ onConnectHost }) => {
  const { hosts, tabs, connectingHostIds, setActivePage, refreshHosts, toast } = useAppStore()
  const [query, setQuery] = useState('')
  const [selectedGroup, setSelectedGroup] = useState<string>('ALL')
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid')
  const [modalOpen, setModalOpen] = useState(false)

  const connectedHostIds = useMemo(
    () => new Set(tabs.filter((t) => t.status === 'connected').map((t) => t.hostId)),
    [tabs],
  )

  const groups = useMemo(() => {
    const counts = new Map<string, number>()
    for (const h of hosts) {
      const g = h.group || '我的服务器'
      counts.set(g, (counts.get(g) || 0) + 1)
    }
    return Array.from(counts.entries())
  }, [hosts])

  const filteredHosts = useMemo(() => {
    const q = query.trim().toLowerCase()
    return hosts.filter((h) => {
      if (selectedGroup !== 'ALL' && (h.group || '我的服务器') !== selectedGroup) return false
      if (!q) return true
      return (
        h.name.toLowerCase().includes(q) ||
        h.host.toLowerCase().includes(q) ||
        h.username.toLowerCase().includes(q) ||
        (h.group || '').toLowerCase().includes(q)
      )
    })
  }, [hosts, query, selectedGroup])

  // Parse quick command supporting IPv4, hostnames, bare IPv6 (2001:db8::1), and bracketed [IPv6]:port
  const handleQuickConnect = async () => {
    const raw = query.trim()
    if (!raw) return

    // If matching an existing host directly, connect it
    const exact = hosts.find(
      (h) => h.name.toLowerCase() === raw.toLowerCase() || h.host.toLowerCase() === raw.toLowerCase(),
    )
    if (exact) {
      onConnectHost(exact)
      return
    }

    let cleaned = raw.replace(/^ssh\s+/i, '').trim()
    let port = 22
    const portFlagMatch = cleaned.match(/(?:^|\s)-p\s+(\d+)(?:\s|$)/)
    if (portFlagMatch) {
      const parsed = parseInt(portFlagMatch[1], 10)
      if (parsed < 1 || parsed > 65535) {
        toast('端口必须在 1-65535 之间', 'error')
        return
      }
      port = parsed
      cleaned = cleaned.replace(portFlagMatch[0], ' ').trim()
    }

    let username = 'root'
    let hostPart = cleaned
    const atIdx = cleaned.lastIndexOf('@')
    if (atIdx >= 0) {
      username = cleaned.slice(0, atIdx).trim() || 'root'
      hostPart = cleaned.slice(atIdx + 1).trim()
    }

    let hostAddr = hostPart
    if (hostPart.startsWith('[')) {
      const closeIdx = hostPart.indexOf(']')
      if (closeIdx <= 1) {
        toast('IPv6 地址括号格式无效，例如 [2001:db8::1]:2222', 'error')
        return
      }
      hostAddr = hostPart.slice(1, closeIdx).trim()
      const rest = hostPart.slice(closeIdx + 1).trim()
      if (rest.startsWith(':')) {
        const parsed = parseInt(rest.slice(1), 10)
        if (Number.isNaN(parsed) || parsed < 1 || parsed > 65535) {
          toast('端口必须在 1-65535 之间', 'error')
          return
        }
        port = parsed
      } else if (rest !== '') {
        toast('无法解析的主机地址格式', 'error')
        return
      }
    } else {
      const firstColon = hostPart.indexOf(':')
      const lastColon = hostPart.lastIndexOf(':')
      // Single colon => host:port; multiple colons => bare IPv6 literal (keep intact)
      if (firstColon > 0 && firstColon === lastColon) {
        const parsed = parseInt(hostPart.slice(lastColon + 1), 10)
        if (Number.isNaN(parsed) || parsed < 1 || parsed > 65535) {
          toast('端口必须在 1-65535 之间', 'error')
          return
        }
        hostAddr = hostPart.slice(0, lastColon).trim()
        port = parsed
      }
    }

    if (!hostAddr || /\s/.test(hostAddr)) {
      toast('请输入有效的主机名、IPv4/IPv6 或 ssh user@host 格式', 'info')
      return
    }

    try {
      const saved = await AppAPI.SaveHost(
        model.HostConfig.createFrom({
          id: '',
          name: hostAddr,
          group: '快速连接',
          protocol: 'ssh',
          host: hostAddr,
          port,
          username,
          authType: 'password',
          rememberPassword: false,
        }),
      )
      await refreshHosts()
      onConnectHost(saved)
    } catch (e) {
      toast(`快速连接失败: ${errMsg(e)}`, 'error')
    }
  }

  return (
    <div className="h-full flex flex-col overflow-hidden xs-panel">
      {/* Compact Netcatty-style Quick Bar */}
      <div className="px-5 py-3 border-b xs-border flex items-center gap-2 shrink-0 flex-wrap">
        <form
          className="flex-1 min-w-[260px] flex items-center gap-1.5"
          onSubmit={(e) => {
            e.preventDefault()
            handleQuickConnect()
          }}
        >
          <div className="relative flex-1">
            <Search className="w-3.5 h-3.5 xs-text-muted absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索主机，或直接输入 ssh root@192.168.1.10 -p 22 回车快速连接..."
              className="w-full h-8 rounded-[5px] bg-[var(--xs-input-bg)] border border-[var(--xs-border-strong)] pl-8 pr-3 text-xs xs-text placeholder:text-[var(--xs-text-muted)] focus:outline-none focus:border-[var(--xs-accent)]"
            />
          </div>
          <Button variant="secondary" size="md" type="submit" disabled={!query.trim()}>
            快速连接
          </Button>
        </form>

        <div className="flex items-center gap-1 border border-[var(--xs-border)] rounded-[5px] p-0.5">
          <button
            type="button"
            onClick={() => setViewMode('grid')}
            title="网格视图"
            className={`p-1 rounded-[3px] cursor-pointer ${viewMode === 'grid' ? 'xs-selected' : 'xs-text-sub xs-hover'}`}
          >
            <LayoutGrid className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setViewMode('list')}
            title="列表视图"
            className={`p-1 rounded-[3px] cursor-pointer ${viewMode === 'list' ? 'xs-selected' : 'xs-text-sub xs-hover'}`}
          >
            <List className="w-3.5 h-3.5" />
          </button>
        </div>

        <Button variant="primary" size="md" onClick={() => setModalOpen(true)}>
          <Plus className="w-3.5 h-3.5" />
          新建主机
        </Button>
        <Button variant="secondary" size="md" onClick={() => setActivePage('rdp')}>
          <Monitor className="w-3.5 h-3.5" />
          RDP
        </Button>
        <Button variant="secondary" size="md" onClick={() => setActivePage('serial')}>
          <Usb className="w-3.5 h-3.5" />
          Serial
        </Button>
      </div>

      {/* Main Content */}
      <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
        {/* Groups Row */}
        {groups.length > 0 && (
          <section className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <div className="flex items-center gap-1.5 font-medium xs-text-sub">
                <button
                  type="button"
                  onClick={() => setSelectedGroup('ALL')}
                  className="hover:underline cursor-pointer"
                  style={{ color: selectedGroup === 'ALL' ? 'var(--xs-accent)' : undefined }}
                >
                  全部主机
                </button>
                {selectedGroup !== 'ALL' && (
                  <>
                    <span>/</span>
                    <span className="xs-text font-semibold">{selectedGroup}</span>
                  </>
                )}
              </div>
              <span className="text-[11px] xs-text-muted">{groups.length} 个分组</span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-5 gap-2">
              {groups.map(([gName, count]) => {
                const active = selectedGroup === gName
                return (
                  <button
                    key={gName}
                    type="button"
                    onClick={() => setSelectedGroup(active ? 'ALL' : gName)}
                    className={`flex items-center gap-2.5 px-3 py-2 rounded-[5px] border text-left transition-colors cursor-pointer ${
                      active
                        ? 'xs-selected border-[var(--xs-accent)]'
                        : 'bg-[var(--xs-input-bg)] border-[var(--xs-border)] xs-hover'
                    }`}
                  >
                    <span
                      className="w-7 h-7 rounded-[4px] inline-flex items-center justify-center shrink-0"
                      style={{ backgroundColor: 'var(--xs-hover)', color: 'var(--xs-accent)' }}
                    >
                      <Folder className="w-4 h-4" />
                    </span>
                    <div className="min-w-0">
                      <div className="text-xs font-medium xs-text truncate">{gName}</div>
                      <div className="text-[11px] xs-text-muted">{count} 台主机</div>
                    </div>
                  </button>
                )
              })}
            </div>
          </section>
        )}

        {/* Hosts Grid / List */}
        <section className="space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium xs-text-sub">主机列表</span>
            <span className="text-[11px] xs-text-muted font-mono">
              {filteredHosts.length} 项 · {connectedHostIds.size} 在线
            </span>
          </div>

          {filteredHosts.length === 0 ? (
            <div className="py-12 border border-dashed xs-border rounded-[6px] text-center space-y-2">
              <p className="text-xs xs-text-sub">没有匹配的主机连接</p>
              <Button variant="primary" size="sm" onClick={() => setModalOpen(true)}>
                <Plus className="w-3.5 h-3.5" />
                新建主机
              </Button>
            </div>
          ) : viewMode === 'grid' ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-2">
              {filteredHosts.map((h) => {
                const isConnecting = !!connectingHostIds[h.id]
                const isOnline = connectedHostIds.has(h.id)
                return (
                  <button
                    key={h.id}
                    type="button"
                    disabled={isConnecting}
                    onClick={() => onConnectHost(h)}
                    className={`group flex items-center gap-2.5 px-3 py-2.5 rounded-[5px] border text-left transition-colors ${
                      isConnecting
                        ? 'xs-selected border-[var(--xs-accent)] cursor-wait'
                        : 'bg-[var(--xs-input-bg)] border-[var(--xs-border)] xs-hover cursor-pointer'
                    }`}
                  >
                    <OSBadge protocol={h.protocol} osHint={h.osHint} size="md" />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-semibold xs-text truncate">{h.name}</span>
                        {isOnline && (
                          <span
                            className="w-1.5 h-1.5 rounded-full shrink-0"
                            style={{ backgroundColor: 'var(--xs-online)' }}
                          />
                        )}
                        {h.favorite && (
                          <Star className="w-3 h-3 shrink-0 fill-current" style={{ color: 'var(--xs-warn)' }} />
                        )}
                      </div>
                      <div className="text-[11px] font-mono xs-text-sub truncate mt-0.5">
                        {isConnecting
                          ? '正在连接...'
                          : h.protocol === 'serial'
                            ? `${h.serialPort} @ ${h.baudRate}`
                            : `${h.username ? h.username + '@' : ''}${h.host}:${h.port}`}
                      </div>
                    </div>
                    {isConnecting ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" style={{ color: 'var(--xs-accent)' }} />
                    ) : (
                      <Play
                        className="w-3.5 h-3.5 opacity-0 group-hover:opacity-100 transition-opacity shrink-0"
                        style={{ color: 'var(--xs-accent)' }}
                      />
                    )}
                  </button>
                )
              })}
            </div>
          ) : (
            <div className="border xs-border rounded-[5px] overflow-hidden bg-[var(--xs-input-bg)]">
              <table className="w-full text-xs border-collapse">
                <thead className="border-b xs-border xs-sidebar xs-text-sub text-[11px]">
                  <tr>
                    <th className="text-left font-medium py-1.5 px-3">主机名</th>
                    <th className="text-left font-medium py-1.5 px-3">连接地址</th>
                    <th className="text-left font-medium py-1.5 px-3 w-24">协议</th>
                    <th className="text-left font-medium py-1.5 px-3 w-28">分组</th>
                    <th className="text-right font-medium py-1.5 px-3 w-24">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredHosts.map((h) => {
                    const isConnecting = !!connectingHostIds[h.id]
                    return (
                      <tr
                        key={h.id}
                        onDoubleClick={() => !isConnecting && onConnectHost(h)}
                        className="h-[32px] border-b xs-border last:border-b-0 xs-hover cursor-pointer"
                      >
                        <td className="px-3">
                          <div className="flex items-center gap-2">
                            <OSBadge protocol={h.protocol} osHint={h.osHint} size="sm" />
                            <span className="font-medium xs-text">{h.name}</span>
                          </div>
                        </td>
                        <td className="px-3 font-mono xs-text-sub">
                          {h.protocol === 'serial'
                            ? `${h.serialPort} @ ${h.baudRate}`
                            : `${h.username}@${h.host}:${h.port}`}
                        </td>
                        <td className="px-3 uppercase font-mono text-[11px] xs-text-sub">{h.protocol}</td>
                        <td className="px-3 xs-text-sub">{h.group}</td>
                        <td className="px-3 text-right">
                          <Button
                            size="xs"
                            variant="ghost"
                            disabled={isConnecting}
                            onClick={() => onConnectHost(h)}
                          >
                            {isConnecting ? '连接中...' : '连接'}
                          </Button>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      <HostModal
        open={modalOpen}
        editingHost={null}
        onClose={() => setModalOpen(false)}
        onSavedAndConnect={onConnectHost}
      />
    </div>
  )
}
