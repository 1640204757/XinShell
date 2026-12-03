import React, { useCallback, useEffect, useState } from 'react'
import { AlertCircle, ArrowLeftRight, Plus, RefreshCw, Square } from 'lucide-react'
import { Button } from '../../components/ui/Button'
import { Field, SelectInput, TextInput } from '../../components/ui/Field'
import { AppAPI, errMsg, model } from '../../services/api'
import { useAppStore } from '../../store/useAppStore'

export const TunnelPage: React.FC = () => {
  const { tabs, activeSessionId, toast } = useAppStore()
  const sshTabs = tabs.filter((t) => t.protocol === 'ssh' && t.status === 'connected')

  const [selectedSessionId, setSelectedSessionId] = useState('')
  const [rules, setRules] = useState<model.TunnelRule[]>([])
  const [loadError, setLoadError] = useState('')
  const [name, setName] = useState('')
  const [direction, setDirection] = useState<'local' | 'remote'>('local')
  const [localAddr, setLocalAddr] = useState('127.0.0.1:13306')
  const [remoteAddr, setRemoteAddr] = useState('127.0.0.1:3306')
  const [busy, setBusy] = useState(false)

  // Always derive the effective session strictly from currently connected SSH tabs so the select UI
  // and the submitted StartTunnel argument can never diverge (e.g. when active tab is Serial or closed).
  const effectiveSessionId = sshTabs.some((t) => t.sessionId === selectedSessionId)
    ? selectedSessionId
    : sshTabs.some((t) => t.sessionId === activeSessionId)
      ? activeSessionId || ''
      : sshTabs[0]?.sessionId || ''

  const refresh = useCallback(async () => {
    try {
      const list = await AppAPI.ListTunnels('')
      setRules(list || [])
      setLoadError('')
    } catch (e) {
      setLoadError(errMsg(e))
    }
  }, [])

  useEffect(() => {
    refresh()
  }, [refresh])

  // Keep activeConn counters fresh while active rules exist
  useEffect(() => {
    if (rules.length === 0) return
    const timer = window.setInterval(refresh, 3000)
    return () => window.clearInterval(timer)
  }, [rules.length, refresh])

  const startTunnel = async () => {
    if (!effectiveSessionId) {
      toast('请先在 SSH 工作台连接一台服务器', 'error')
      return
    }
    setBusy(true)
    try {
      await AppAPI.StartTunnel(effectiveSessionId, name, direction, localAddr, remoteAddr)
      setName('')
      await refresh()
      toast('端口转发规则已启动', 'success')
    } catch (e) {
      toast(`启动失败: ${errMsg(e)}`, 'error')
    } finally {
      setBusy(false)
    }
  }

  const stopTunnel = async (id: string) => {
    try {
      await AppAPI.StopTunnel(id)
      await refresh()
      toast('已停止转发规则并断开相关连接', 'info')
    } catch (e) {
      toast(`停止失败: ${errMsg(e)}`, 'error')
    }
  }

  return (
    <div className="h-full flex min-h-0 overflow-hidden xs-panel">
      {/* Left/Center: Active Rules Table */}
      <div className="flex-1 min-w-0 flex flex-col border-r xs-border">
        <div className="h-[40px] px-4 border-b xs-border flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2">
            <ArrowLeftRight className="w-4 h-4" style={{ color: 'var(--xs-accent)' }} />
            <span className="text-[13px] font-semibold xs-text">SSH 端口转发隧道</span>
            <span className="text-[11px] xs-text-muted">({rules.length} 条运行中)</span>
          </div>
          <Button size="xs" variant="ghost" onClick={refresh}>
            <RefreshCw className="w-3.5 h-3.5" />
            刷新
          </Button>
        </div>

        <div className="flex-1 overflow-y-auto">
          {loadError ? (
            <div className="m-4 p-3 rounded-[5px] border text-xs flex items-center gap-2 xs-text" style={{ borderColor: 'var(--xs-error)', backgroundColor: 'rgba(198,83,91,0.10)' }}>
              <AlertCircle className="w-4 h-4 shrink-0" style={{ color: 'var(--xs-error)' }} />
              <span>读取转发规则失败：{loadError}</span>
            </div>
          ) : rules.length === 0 ? (
            <div className="py-16 text-center text-xs xs-text-muted space-y-1">
              <p>暂无运行中的转发隧道</p>
              <p className="text-[11px]">支持真实本地转发 (-L) 与远程转发 (-R)；动态 SOCKS5 (-D) 暂未开放。</p>
            </div>
          ) : (
            <table className="w-full text-xs border-collapse">
              <thead className="border-b xs-border xs-sidebar xs-text-sub text-[11px]">
                <tr>
                  <th className="text-left font-medium py-1.5 px-3">名称</th>
                  <th className="text-left font-medium py-1.5 px-3 w-20">类型</th>
                  <th className="text-left font-medium py-1.5 px-3">监听端 → 目的端</th>
                  <th className="text-right font-medium py-1.5 px-3 w-20">活跃连接</th>
                  <th className="text-right font-medium py-1.5 px-3 w-20">操作</th>
                </tr>
              </thead>
              <tbody>
                {rules.map((r) => {
                  const listenSide = r.direction === 'local' ? `本机 ${r.localAddr}` : `远端 ${r.remoteAddr}`
                  const targetSide = r.direction === 'local' ? `远端 ${r.remoteAddr}` : `本机 ${r.localAddr}`
                  return (
                    <tr key={r.id} className="h-[34px] border-b xs-border xs-hover">
                      <td className="px-3 font-medium xs-text">{r.name}</td>
                      <td className="px-3 font-mono text-[11px]" style={{ color: 'var(--xs-accent)' }}>
                        {r.direction === 'local' ? '本地 -L' : '远程 -R'}
                      </td>
                      <td className="px-3 font-mono xs-text-sub">
                        {listenSide} <span className="xs-text-muted">→</span> {targetSide}
                      </td>
                      <td className="px-3 text-right font-mono xs-text">{r.activeConn}</td>
                      <td className="px-3 text-right">
                        <Button size="xs" variant="danger" onClick={() => stopTunnel(r.id)}>
                          <Square className="w-3 h-3" />
                          停止
                        </Button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Right: Create Tunnel Form */}
      <aside className="w-[320px] xs-sidebar p-4 space-y-3.5 overflow-y-auto shrink-0">
        <div className="text-xs font-semibold xs-text pb-2 border-b xs-border">新建转发规则</div>

        <Field label="绑定活跃 SSH 会话">
          <SelectInput
            value={effectiveSessionId}
            onChange={(e) => setSelectedSessionId(e.target.value)}
          >
            {sshTabs.length === 0 && <option value="">请先连接一台 SSH 主机</option>}
            {sshTabs.map((t) => (
              <option key={t.sessionId} value={t.sessionId}>
                {t.title} ({t.hostLabel})
              </option>
            ))}
          </SelectInput>
        </Field>

        <Field label="转发类型">
          <SelectInput value={direction} onChange={(e) => setDirection(e.target.value as 'local' | 'remote')}>
            <option value="local">本地转发 (-L：监听本机 → 转发至远端目标)</option>
            <option value="remote">远程转发 (-R：监听远端 → 转发回本机目标)</option>
          </SelectInput>
        </Field>

        <Field label="规则备注">
          <TextInput placeholder="如 内网 MySQL 3306" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>

        <Field label={direction === 'local' ? '本地监听地址 (Host:Port)' : '本地目的地址 (Host:Port)'}>
          <TextInput value={localAddr} onChange={(e) => setLocalAddr(e.target.value)} />
        </Field>

        <Field label={direction === 'local' ? '远端目的地址 (Host:Port)' : '远端监听地址 (Host:Port)'}>
          <TextInput value={remoteAddr} onChange={(e) => setRemoteAddr(e.target.value)} />
        </Field>

        <Button
          variant="primary"
          size="md"
          className="w-full"
          disabled={!effectiveSessionId || busy}
          onClick={startTunnel}
        >
          <Plus className="w-3.5 h-3.5" />
          {busy ? '启动中...' : '启动端口转发'}
        </Button>

        <p className="text-[11px] xs-text-muted leading-relaxed">
          所有转发隧道均复用当前 SSH 连接，停止规则或关闭对应 SSH 标签时将立即关闭监听并断开所有活跃转发连接。
        </p>
      </aside>
    </div>
  )
}
