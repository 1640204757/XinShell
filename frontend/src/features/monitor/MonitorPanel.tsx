import React, { useEffect, useId, useState } from 'react'
import { Activity, ArrowDown, ArrowUp, ChevronDown, ChevronRight, Pause, Play } from 'lucide-react'
import { AppAPI, formatBytes, formatSpeed, model } from '../../services/api'
import { useAppStore } from '../../store/useAppStore'

const WINDOW_SIZE = 28

const CompactSparkline: React.FC<{
  values: number[]
  secondary?: number[]
  minCeiling?: number
  maxCeiling?: number
  formatTick?: (v: number) => string
}> = ({ values, secondary, minCeiling = 15, maxCeiling, formatTick }) => {
  const gradId = useId().replace(/:/g, '')
  const [hoverIdx, setHoverIdx] = useState<number | null>(null)

  const pad = (arr: number[]) =>
    arr.length >= WINDOW_SIZE ? arr.slice(-WINDOW_SIZE) : [...new Array(WINDOW_SIZE - arr.length).fill(0), ...arr]

  const s1 = pad(values)
  const s2 = secondary ? pad(secondary) : null
  let ceiling = Math.max(minCeiling, Math.max(...s1, ...(s2 || [0]), 0) * 1.25)
  if (maxCeiling && ceiling > maxCeiling) ceiling = maxCeiling

  const w = 220
  const h = 24
  const toPts = (series: number[]) =>
    series.map((v, i) => {
      const x = (i / (WINDOW_SIZE - 1)) * w
      const y = h - Math.min(1, Math.max(0, v / ceiling)) * (h - 4) - 2
      return { x, y }
    })

  const p1 = toPts(s1)
  const line1 = p1.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')
  const area1 = `0,${h} ${line1} ${w},${h}`
  const line2 = s2 ? toPts(s2).map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ') : null

  return (
    <div
      className="relative w-full h-6 select-none"
      onMouseLeave={() => setHoverIdx(null)}
      onMouseMove={(e) => {
        const rect = e.currentTarget.getBoundingClientRect()
        const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width))
        setHoverIdx(Math.round(ratio * (WINDOW_SIZE - 1)))
      }}
    >
      <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className="w-full h-full block">
        <defs>
          <linearGradient id={`m-${gradId}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--xs-accent)" stopOpacity="0.22" />
            <stop offset="100%" stopColor="var(--xs-accent)" stopOpacity="0.01" />
          </linearGradient>
        </defs>
        <polygon points={area1} fill={`url(#m-${gradId})`} />
        {line2 && (
          <polyline
            fill="none"
            stroke="var(--xs-online)"
            strokeWidth="1.2"
            vectorEffect="non-scaling-stroke"
            points={line2}
          />
        )}
        <polyline
          fill="none"
          stroke="var(--xs-accent)"
          strokeWidth="1.4"
          vectorEffect="non-scaling-stroke"
          points={line1}
        />
      </svg>
      {hoverIdx !== null && (
        <span className="pointer-events-none absolute top-0 right-0 text-[9px] font-mono xs-text-sub px-1 rounded bg-[var(--xs-popover-bg)] border xs-border">
          {formatTick ? formatTick(s1[hoverIdx]) : `${s1[hoverIdx].toFixed(1)}%`}
        </span>
      )}
    </div>
  )
}

const FlatMeterRow: React.FC<{ label: string; detail?: string; pct: number }> = ({
  label,
  detail,
  pct,
}) => {
  const barColor =
    pct >= 88 ? 'var(--xs-error)' : pct >= 72 ? 'var(--xs-warn)' : 'var(--xs-accent)'
  return (
    <div className="space-y-1">
      <div className="flex items-baseline justify-between gap-2 text-[11px]">
        <span className="font-semibold xs-text truncate">{label}</span>
        <span className="font-mono xs-text-sub shrink-0">
          {detail && <span className="mr-1.5">{detail}</span>}
          <span className="font-semibold xs-text">{pct.toFixed(1)}%</span>
        </span>
      </div>
      <div className="h-[5px] rounded-full bg-[var(--xs-track)] overflow-hidden">
        <div
          className="h-full rounded-full transition-all duration-300"
          style={{ width: `${Math.min(100, Math.max(0, pct))}%`, backgroundColor: barColor }}
        />
      </div>
    </div>
  )
}

/**
 * Flat, card-free desktop server monitor:
 * crisp alignment, thin bars, compact live sparklines, collapsible Top processes.
 */
export const MonitorPanel: React.FC = () => {
  const { activeSessionId, tabs, setLatestMetrics } = useAppStore()
  const activeTab = tabs.find((t) => t.sessionId === activeSessionId)
  const isSSHConnected = !!activeTab && activeTab.protocol === 'ssh' && activeTab.status === 'connected'

  const [metrics, setMetrics] = useState<model.ServerMetrics | null>(null)
  const [cpuHist, setCpuHist] = useState<number[]>([])
  const [memHist, setMemHist] = useState<number[]>([])
  const [rxHist, setRxHist] = useState<number[]>([])
  const [txHist, setTxHist] = useState<number[]>([])
  const [paused, setPaused] = useState(false)
  const [showProcs, setShowProcs] = useState(true)
  const [intervalMs, setIntervalMs] = useState<2000 | 3000 | 5000>(2000)
  const [error, setError] = useState('')

  useEffect(() => {
    setMetrics(null)
    setCpuHist([])
    setMemHist([])
    setRxHist([])
    setTxHist([])
    setError('')
  }, [activeSessionId])

  useEffect(() => {
    if (!isSSHConnected || !activeSessionId || paused) return

    let cancelled = false
    let inFlight = false

    const tick = async () => {
      if (inFlight || cancelled) return
      inFlight = true
      try {
        const res = await AppAPI.CollectMetrics(activeSessionId)
        if (cancelled) return
        setMetrics(res)
        setLatestMetrics(activeSessionId, res)
        setError('')
        setCpuHist((p) => [...p.slice(-(WINDOW_SIZE - 1)), res.cpuPercent])
        setMemHist((p) => [...p.slice(-(WINDOW_SIZE - 1)), res.memPercent])
        setRxHist((p) => [...p.slice(-(WINDOW_SIZE - 1)), res.netRxSpeed])
        setTxHist((p) => [...p.slice(-(WINDOW_SIZE - 1)), res.netTxSpeed])
      } catch (e) {
        if (!cancelled) setError(String(e))
      } finally {
        inFlight = false
      }
    }

    tick()
    const timer = setInterval(tick, intervalMs)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [activeSessionId, isSSHConnected, paused, intervalMs, setLatestMetrics])

  if (!isSSHConnected) {
    return (
      <div className="h-full flex flex-col items-center justify-center px-3 text-center xs-text-muted gap-1">
        <Activity className="w-4 h-4 opacity-50" />
        <span className="text-[11px]">连接 SSH 后显示实时监控</span>
      </div>
    )
  }

  if (!metrics) {
    return (
      <div className="h-full flex items-center justify-center px-3 text-xs xs-text-sub text-center">
        {error ? `采集失败: ${error}` : '正在采集系统状态...'}
      </div>
    )
  }

  return (
    <div className="h-full overflow-y-auto px-3 py-2.5 space-y-2.5 text-xs">
      {/* Flat Host Summary Header */}
      <div className="space-y-0.5 pb-2 border-b xs-border">
        <div className="flex items-center justify-between gap-1.5">
          <span className="text-[13px] font-semibold xs-text truncate">
            {metrics.hostname || activeTab?.title}
          </span>
          <div className="flex items-center gap-1 shrink-0">
            <span className="text-[11px] font-medium" style={{ color: 'var(--xs-online)' }}>
              在线 · {metrics.uptime}
            </span>
            <button
              type="button"
              onClick={() => setIntervalMs((c) => (c === 2000 ? 3000 : c === 3000 ? 5000 : 2000))}
              title="切换刷新频率"
              className="px-1 rounded text-[10px] font-mono xs-text-muted xs-hover cursor-pointer"
            >
              {intervalMs / 1000}s
            </button>
            <button
              type="button"
              onClick={() => setPaused((p) => !p)}
              title={paused ? '继续刷新' : '暂停刷新'}
              className="p-0.5 rounded xs-text-muted xs-hover cursor-pointer"
            >
              {paused ? <Play className="w-3 h-3" /> : <Pause className="w-3 h-3" />}
            </button>
          </div>
        </div>
        <div className="text-[11px] xs-text-sub truncate">{metrics.os}</div>
        <div className="text-[11px] xs-text-sub font-mono">负载: {metrics.loadAvg}</div>
      </div>

      {/* CPU */}
      <div className="space-y-1">
        <FlatMeterRow label="CPU" pct={metrics.cpuPercent} />
        <CompactSparkline values={cpuHist} minCeiling={15} maxCeiling={100} />
      </div>

      {/* Memory */}
      <div className="space-y-1">
        <FlatMeterRow
          label="内存"
          detail={`${formatBytes(metrics.memUsed)} / ${formatBytes(metrics.memTotal)}`}
          pct={metrics.memPercent}
        />
        <CompactSparkline values={memHist} minCeiling={100} maxCeiling={100} />
      </div>

      {/* Disk */}
      {metrics.disks && metrics.disks.length > 0 && (
        <div className="space-y-1.5">
          {metrics.disks.slice(0, 3).map((d, idx) => (
            <FlatMeterRow
              key={d.mount}
              label={idx === 0 ? `磁盘 (${d.mount})` : d.mount}
              detail={`${formatBytes(d.used)} / ${formatBytes(d.total)}`}
              pct={d.percent}
            />
          ))}
        </div>
      )}

      {/* Network Speed */}
      <div className="pt-1.5 border-t xs-border space-y-1">
        <div className="flex items-center justify-between text-[11px] font-mono">
          <span className="inline-flex items-center gap-1 xs-text">
            <ArrowDown className="w-3 h-3" style={{ color: 'var(--xs-online)' }} />
            {formatSpeed(metrics.netRxSpeed)}
          </span>
          <span className="inline-flex items-center gap-1 xs-text">
            <ArrowUp className="w-3 h-3" style={{ color: 'var(--xs-accent)' }} />
            {formatSpeed(metrics.netTxSpeed)}
          </span>
        </div>
        <CompactSparkline
          values={txHist}
          secondary={rxHist}
          minCeiling={1024 * 16}
          formatTick={formatSpeed}
        />
      </div>

      {/* Collapsible Top Processes */}
      {metrics.processes && metrics.processes.length > 0 && (
        <div className="pt-1.5 border-t xs-border">
          <button
            type="button"
            onClick={() => setShowProcs((v) => !v)}
            className="w-full flex items-center justify-between text-[11px] font-semibold xs-text-sub hover:text-[var(--xs-text)] py-0.5 cursor-pointer"
          >
            <span className="inline-flex items-center gap-1">
              {showProcs ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
              Top 进程
            </span>
            <span className="font-mono text-[10px] xs-text-muted">CPU / MEM</span>
          </button>
          {showProcs && (
            <div className="mt-1 space-y-0.5 font-mono text-[11px]">
              {metrics.processes.slice(0, 5).map((p) => (
                <div key={`${p.pid}-${p.command}`} className="flex items-center gap-1.5 py-0.5">
                  <span className="truncate flex-1 xs-text">{p.command}</span>
                  <span className="xs-text-sub w-11 text-right">{p.cpu.toFixed(1)}%</span>
                  <span className="xs-text-muted w-11 text-right">{p.mem.toFixed(1)}%</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
