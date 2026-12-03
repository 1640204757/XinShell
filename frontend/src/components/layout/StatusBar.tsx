import React, { useEffect, useState } from 'react'
import { formatSpeed } from '../../services/api'
import { useAppStore } from '../../store/useAppStore'

function formatDuration(startSec: number, nowSec: number): string {
  const diff = Math.max(0, nowSec - startSec)
  const h = Math.floor(diff / 3600)
  const m = Math.floor((diff % 3600) / 60)
  const s = diff % 60
  if (h > 0) return `${h}h ${m}m`
  if (m > 0) return `${m}m ${s}s`
  return `${s}s`
}

export const StatusBar: React.FC = () => {
  const { tabs, activeSessionId, latestMetrics, terminalDims, transfers } = useAppStore()
  const [nowSec, setNowSec] = useState(() => Math.floor(Date.now() / 1000))

  const activeTab = tabs.find((t) => t.sessionId === activeSessionId)
  const metrics = activeSessionId ? latestMetrics[activeSessionId] : undefined
  const dims = activeSessionId ? terminalDims[activeSessionId] : undefined
  const runningTransfers = Object.values(transfers).filter((t) => t.status === 'running')

  useEffect(() => {
    if (!activeTab || activeTab.status !== 'connected') return
    const timer = setInterval(() => setNowSec(Math.floor(Date.now() / 1000)), 1000)
    return () => clearInterval(timer)
  }, [activeTab?.sessionId, activeTab?.status])

  return (
    <footer className="relative z-20 xs-surf-statusbar h-[24px] px-3 border-t xs-border flex items-center justify-between text-[11px] xs-text-sub shrink-0 select-none">
      <div className="flex items-center gap-3 min-w-0">
        {activeTab ? (
          <>
            <span className="inline-flex items-center gap-1.5 font-medium xs-text shrink-0">
              <span
                className="w-2 h-2 rounded-full"
                style={{
                  backgroundColor: activeTab.status === 'connected' ? 'var(--xs-online)' : 'var(--xs-error)',
                }}
              />
              {activeTab.status === 'connected' ? '已连接' : '已断开'}
            </span>
            <span className="truncate font-mono">
              {activeTab.title} ({activeTab.hostLabel})
            </span>
            <span className="uppercase text-[10px] px-1 rounded bg-[var(--xs-hover)] xs-text-sub shrink-0">
              {activeTab.protocol}
            </span>
            {activeTab.status === 'connected' && (
              <span className="font-mono xs-text-muted shrink-0">
                时长 {formatDuration(activeTab.connectedAt, nowSec)}
              </span>
            )}
          </>
        ) : (
          <span className="inline-flex items-center gap-1.5 xs-text-muted">
            <span className="w-2 h-2 rounded-full bg-[var(--xs-border-strong)]" />
            就绪 · 未连接会话
          </span>
        )}

        {runningTransfers.length > 0 && (
          <span className="font-mono" style={{ color: 'var(--xs-accent)' }}>
            传输中: {runningTransfers.length} 项 ({runningTransfers[0].percent.toFixed(0)}%)
          </span>
        )}
      </div>

      <div className="flex items-center gap-3.5 shrink-0 font-mono">
        {metrics && (
          <span className="hidden md:inline-flex items-center gap-2.5 xs-text-sub">
            <span>CPU {metrics.cpuPercent.toFixed(1)}%</span>
            <span>MEM {metrics.memPercent.toFixed(0)}%</span>
            <span>↓{formatSpeed(metrics.netRxSpeed)}</span>
          </span>
        )}
        <span>终端: xterm-256color</span>
        <span>编码: UTF-8</span>
        {dims && (
          <span>
            {dims.cols} 列, {dims.rows} 行
          </span>
        )}
      </div>
    </footer>
  )
}
