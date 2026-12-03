import React, { useMemo, useState } from 'react'
import {
  Copy,
  Download,
  Edit3,
  Folder,
  Play,
  PlugZap,
  Plus,
  Search,
  Star,
  Trash2,
  Upload,
} from 'lucide-react'
import { Button } from '../../components/ui/Button'
import { OSBadge } from '../../components/ui/OSBadge'
import { HostModal } from '../hosts/HostModal'
import { AppAPI, errMsg, model } from '../../services/api'
import { useAppStore } from '../../store/useAppStore'

interface HostsPageProps {
  onConnectHost: (host: model.HostConfig) => void
}

/**
 * Three-column Host Management page (Groups | Host List | Inspector & Actions).
 */
export const HostsPage: React.FC<HostsPageProps> = ({ onConnectHost }) => {
  const { hosts, connectingHostIds, refreshHosts, toast } = useAppStore()
  const [selectedGroup, setSelectedGroup] = useState<string>('ALL')
  const [keyword, setKeyword] = useState('')
  const [compact, setCompact] = useState(false)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [modalOpen, setModalOpen] = useState(false)
  const [editing, setEditing] = useState<model.HostConfig | null>(null)
  const [testing, setTesting] = useState(false)

  const groups = useMemo(() => {
    const map = new Map<string, number>()
    for (const h of hosts) {
      const g = h.group || '我的服务器'
      map.set(g, (map.get(g) || 0) + 1)
    }
    return Array.from(map.entries())
  }, [hosts])

  const filtered = useMemo(() => {
    const q = keyword.trim().toLowerCase()
    return hosts.filter((h) => {
      if (selectedGroup === 'FAV' && !h.favorite) return false
      if (selectedGroup === 'RECENT' && !h.lastConnectedAt) return false
      if (
        selectedGroup !== 'ALL' &&
        selectedGroup !== 'FAV' &&
        selectedGroup !== 'RECENT' &&
        (h.group || '我的服务器') !== selectedGroup
      ) {
        return false
      }
      if (!q) return true
      return (
        h.name.toLowerCase().includes(q) ||
        h.host.toLowerCase().includes(q) ||
        h.username.toLowerCase().includes(q)
      )
    })
  }, [hosts, selectedGroup, keyword])

  const selectedHost = hosts.find((h) => h.id === selectedId) || filtered[0] || null

  const openNew = () => {
    setEditing(null)
    setModalOpen(true)
  }

  const openEdit = (h: model.HostConfig) => {
    setEditing(h)
    setModalOpen(true)
  }

  const duplicate = async (h: model.HostConfig) => {
    try {
      const copy = await AppAPI.SaveHost(
        model.HostConfig.createFrom({
          ...h,
          id: '',
          name: `${h.name} (副本)`,
          password: '',
          privateKeyContent: '',
          passphrase: '',
          rememberPassword: false,
        }),
      )
      await refreshHosts()
      setSelectedId(copy.id)
      toast('已复制主机配置', 'success')
    } catch (e) {
      toast(errMsg(e), 'error')
    }
  }

  const remove = async (h: model.HostConfig) => {
    try {
      await AppAPI.DeleteHost(h.id)
      await refreshHosts()
      if (selectedId === h.id) setSelectedId(null)
      toast(`已删除 ${h.name}`, 'info')
    } catch (e) {
      toast(errMsg(e), 'error')
    }
  }

  const toggleFav = async (h: model.HostConfig) => {
    await AppAPI.ToggleHostFavorite(h.id).catch(() => {})
    await refreshHosts()
  }

  const testConn = async (h: model.HostConfig) => {
    setTesting(true)
    try {
      await AppAPI.TestHostConnection(model.HostConfig.createFrom(h))
      toast(`${h.name} 连接测试通过！`, 'success')
    } catch (e) {
      toast(`测试失败: ${errMsg(e)}`, 'error')
    } finally {
      setTesting(false)
    }
  }

  const exportHosts = async () => {
    try {
      const path = await AppAPI.ExportHostsToFile()
      if (path) toast(`已导出脱敏主机配置到 ${path}`, 'success')
    } catch (e) {
      toast(errMsg(e), 'error')
    }
  }

  const importHosts = async () => {
    try {
      const count = await AppAPI.ImportHostsFromFile()
      if (count > 0) {
        await refreshHosts()
        toast(`已导入 ${count} 台主机配置`, 'success')
      }
    } catch (e) {
      toast(errMsg(e), 'error')
    }
  }

  return (
    <div className="h-full flex min-h-0 overflow-hidden xs-panel">
      {/* Column 1: Groups */}
      <aside className="w-[190px] border-r xs-border xs-sidebar p-2 space-y-1 shrink-0 overflow-y-auto">
        <div className="px-2 py-1 text-[11px] font-semibold xs-text-muted">主机分组</div>
        {[
          { id: 'ALL', label: '全部主机', count: hosts.length },
          { id: 'FAV', label: '收藏服务器', count: hosts.filter((h) => h.favorite).length },
          { id: 'RECENT', label: '最近连接', count: hosts.filter((h) => !!h.lastConnectedAt).length },
        ].map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setSelectedGroup(item.id)}
            className={`w-full flex items-center justify-between px-2 py-1.5 rounded-[4px] text-xs cursor-pointer ${
              selectedGroup === item.id ? 'xs-selected xs-text font-medium' : 'xs-text-sub xs-hover'
            }`}
          >
            <span>{item.label}</span>
            <span className="text-[11px] font-mono xs-text-muted">{item.count}</span>
          </button>
        ))}

        <div className="pt-2 mt-2 border-t xs-border space-y-0.5">
          {groups.map(([g, count]) => (
            <button
              key={g}
              type="button"
              onClick={() => setSelectedGroup(g)}
              className={`w-full flex items-center gap-1.5 px-2 py-1.5 rounded-[4px] text-xs cursor-pointer ${
                selectedGroup === g ? 'xs-selected xs-text font-medium' : 'xs-text-sub xs-hover'
              }`}
            >
              <Folder className="w-3.5 h-3.5 shrink-0 xs-text-muted" />
              <span className="truncate flex-1 text-left">{g}</span>
              <span className="text-[11px] font-mono xs-text-muted">{count}</span>
            </button>
          ))}
        </div>
      </aside>

      {/* Column 2: Host List */}
      <section className="flex-1 min-w-0 flex flex-col border-r xs-border">
        <div className="h-[40px] px-3 border-b xs-border flex items-center gap-1.5 shrink-0">
          <div className="relative flex-1 max-w-xs">
            <Search className="w-3.5 h-3.5 xs-text-muted absolute left-2 top-1/2 -translate-y-1/2" />
            <input
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder="搜索主机名 / IP..."
              className="w-full h-7 rounded-[4px] bg-[var(--xs-input-bg)] border border-[var(--xs-border-strong)] pl-7 pr-2 text-xs xs-text focus:outline-none focus:border-[var(--xs-accent)]"
            />
          </div>
          <Button size="xs" variant="ghost" onClick={() => setCompact((v) => !v)}>
            {compact ? '标准视图' : '紧凑视图'}
          </Button>
          <Button size="xs" variant="ghost" onClick={importHosts} title="从 JSON 导入">
            <Upload className="w-3.5 h-3.5" />
            导入
          </Button>
          <Button size="xs" variant="ghost" onClick={exportHosts} title="脱敏导出 JSON">
            <Download className="w-3.5 h-3.5" />
            导出
          </Button>
          <Button size="xs" variant="primary" onClick={openNew}>
            <Plus className="w-3.5 h-3.5" />
            新建连接
          </Button>
        </div>

        <div className="flex-1 overflow-y-auto">
          {filtered.length === 0 ? (
            <div className="py-12 text-center text-xs xs-text-muted">该分组下暂无主机</div>
          ) : (
            <div className="divide-y xs-border">
              {filtered.map((h) => {
                const active = selectedHost?.id === h.id
                return (
                  <div
                    key={h.id}
                    onClick={() => setSelectedId(h.id)}
                    onDoubleClick={() => onConnectHost(h)}
                    className={`flex items-center gap-2.5 px-3 cursor-pointer transition-colors ${
                      compact ? 'py-1.5' : 'py-2.5'
                    } ${active ? 'xs-selected' : 'xs-hover'}`}
                  >
                    <OSBadge protocol={h.protocol} osHint={h.osHint} size={compact ? 'sm' : 'md'} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-semibold xs-text truncate">{h.name}</span>
                        <span className="text-[10px] uppercase font-mono px-1 rounded bg-[var(--xs-hover)] xs-text-sub">
                          {h.protocol}
                        </span>
                      </div>
                      {!compact && (
                        <div className="text-[11px] font-mono xs-text-sub truncate mt-0.5">
                          {h.protocol === 'serial'
                            ? `${h.serialPort} @ ${h.baudRate}`
                            : `${h.username}@${h.host}:${h.port}`}
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        toggleFav(h)
                      }}
                      className="p-1 rounded xs-hover cursor-pointer"
                      title={h.favorite ? '取消收藏' : '收藏'}
                    >
                      <Star
                        className={`w-3.5 h-3.5 ${h.favorite ? 'fill-current' : 'xs-text-muted'}`}
                        style={h.favorite ? { color: 'var(--xs-warn)' } : undefined}
                      />
                    </button>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </section>

      {/* Column 3: Inspector & Quick Actions */}
      <aside className="w-[300px] xs-sidebar p-4 overflow-y-auto shrink-0">
        {selectedHost ? (
          <div className="space-y-4">
            <div className="flex items-start gap-2.5 pb-3 border-b xs-border">
              <OSBadge protocol={selectedHost.protocol} osHint={selectedHost.osHint} size="md" />
              <div className="min-w-0 flex-1">
                <div className="text-sm font-semibold xs-text truncate">{selectedHost.name}</div>
                <div className="text-[11px] xs-text-sub font-mono truncate">
                  {selectedHost.protocol === 'serial'
                    ? selectedHost.serialPort
                    : `${selectedHost.username}@${selectedHost.host}:${selectedHost.port}`}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap gap-1.5">
              <Button
                variant="primary"
                size="sm"
                disabled={!!connectingHostIds[selectedHost.id]}
                onClick={() => onConnectHost(selectedHost)}
              >
                <Play className="w-3.5 h-3.5" />
                连接
              </Button>
              {selectedHost.protocol === 'ssh' && (
                <Button variant="secondary" size="sm" disabled={testing} onClick={() => testConn(selectedHost)}>
                  <PlugZap className="w-3.5 h-3.5" />
                  {testing ? '测试中...' : '测试'}
                </Button>
              )}
              <Button variant="secondary" size="sm" onClick={() => openEdit(selectedHost)}>
                <Edit3 className="w-3.5 h-3.5" />
                编辑
              </Button>
              <Button variant="ghost" size="sm" onClick={() => duplicate(selectedHost)} title="复制配置">
                <Copy className="w-3.5 h-3.5" />
              </Button>
              <Button variant="ghost" size="sm" onClick={() => remove(selectedHost)} title="删除">
                <Trash2 className="w-3.5 h-3.5" style={{ color: 'var(--xs-error)' }} />
              </Button>
            </div>

            <div className="space-y-2 text-xs">
              {[
                ['所属分组', selectedHost.group || '我的服务器'],
                ['连接协议', selectedHost.protocol.toUpperCase()],
                ['认证方式', selectedHost.protocol === 'ssh' ? selectedHost.authType : '-'],
                ['记住凭据', selectedHost.hasSavedPassword || selectedHost.hasSavedPrivateKey ? '已 DPAPI 加密保存（隐藏）' : '未保存（连接时询问）'],
                ['系统识别', selectedHost.osHint ? selectedHost.osHint.toUpperCase() : '未检测'],
                [
                  '最近连接',
                  selectedHost.lastConnectedAt
                    ? new Date(selectedHost.lastConnectedAt * 1000).toLocaleString()
                    : '尚未连接',
                ],
                ['备注', selectedHost.notes || '-'],
              ].map(([k, v]) => (
                <div key={k} className="flex justify-between gap-2 py-1 border-b xs-border">
                  <span className="xs-text-sub shrink-0">{k}</span>
                  <span className="xs-text text-right font-mono text-[11px] break-all">{v}</span>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="h-full flex items-center justify-center text-xs xs-text-muted">
            选择一台主机查看连接属性
          </div>
        )}
      </aside>

      <HostModal
        open={modalOpen}
        editingHost={editing}
        onClose={() => setModalOpen(false)}
        onSavedAndConnect={onConnectHost}
      />
    </div>
  )
}
