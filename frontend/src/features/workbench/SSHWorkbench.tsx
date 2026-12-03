import React, { useState } from 'react'
import {
  Activity,
  Columns2,
  Maximize2,
  Minimize2,
  PanelBottomClose,
  PanelBottomOpen,
  PanelLeftClose,
  PanelLeftOpen,
  Play,
  Plus,
  RotateCw,
  Rows2,
  TerminalSquare,
  X,
} from 'lucide-react'
import { SplitPane } from '../../components/ui/SplitPane'
import { BackgroundStage } from '../../components/ui/BackgroundStage'
import { ContextMenu, MenuItem } from '../../components/ui/ContextMenu'
import { Button } from '../../components/ui/Button'
import { HostSidebar } from '../hosts/HostSidebar'
import { HostModal } from '../hosts/HostModal'
import { MonitorPanel } from '../monitor/MonitorPanel'
import { XTermView } from '../terminal/XTermView'
import { SftpPanel } from '../sftp/SftpPanel'
import { QuickCommandBar } from '../commands/QuickCommandBar'
import { AppAPI, formatBytes, model } from '../../services/api'
import { TabSession, useAppStore } from '../../store/useAppStore'

interface SSHWorkbenchProps {
  onConnectHost: (host: model.HostConfig) => void
  onReconnectHostId: (hostId: string) => void
}

type BottomTab = 'sftp' | 'transfers' | 'commands' | 'logs'

export const SSHWorkbench: React.FC<SSHWorkbenchProps> = ({
  onConnectHost,
  onReconnectHostId,
}) => {
  const {
    hosts,
    tabs,
    activeSessionId,
    splitSessionId,
    focusedSessionId,
    splitMode,
    terminalMaximized,
    appearance,
    transfers,
    sessionLogs,
    setActiveSession,
    setFocusedSession,
    reorderTabs,
    setSplitMode,
    setTerminalMaximized,
    removeTab,
    dismissTransfer,
    toast,
  } = useAppStore()

  const [showLeftPane, setShowLeftPane] = useState(true)
  const [showMonitor, setShowMonitor] = useState(true)
  const [showBottom, setShowBottom] = useState(true)
  const [bottomTab, setBottomTab] = useState<BottomTab>('sftp')
  const [dragIdx, setDragIdx] = useState<number | null>(null)
  const [tabMenu, setTabMenu] = useState<{ x: number; y: number; tab: TabSession } | null>(null)
  const [newHostOpen, setNewHostOpen] = useState(false)

  const activeTab = tabs.find((t) => t.sessionId === activeSessionId)
  const activeHost = hosts.find((h) => h.id === activeTab?.hostId)
  const allTransfers = Object.values(transfers)

  const closeTab = async (sessionId: string) => {
    await AppAPI.CloseSession(sessionId).catch(() => {})
    removeTab(sessionId)
  }

  const toggleSplit = (mode: 'horizontal' | 'vertical') => {
    if (splitMode === mode) {
      setSplitMode('none')
      return
    }
    if (tabs.length < 2) {
      toast('请先打开至少 2 个会话标签再分屏', 'info')
      return
    }
    setSplitMode(mode)
  }

  const menuItems = (tab: TabSession): MenuItem[] => [
    {
      label: '新开同名会话 / 重连',
      icon: <RotateCw className="w-3.5 h-3.5" />,
      onClick: () => onReconnectHostId(tab.hostId),
    },
    ...(tabs.length >= 2 && tab.sessionId !== activeSessionId
      ? [
          {
            label: '设为分屏右侧终端',
            icon: <Columns2 className="w-3.5 h-3.5" />,
            onClick: () => setSplitMode('horizontal', tab.sessionId),
          },
        ]
      : []),
    { divider: true, label: '' },
    { label: '关闭当前标签', onClick: () => closeTab(tab.sessionId) },
    {
      label: '关闭其他标签',
      disabled: tabs.length <= 1,
      onClick: async () => {
        for (const t of tabs.filter((x) => x.sessionId !== tab.sessionId)) {
          await closeTab(t.sessionId)
        }
      },
    },
    {
      label: '关闭全部标签',
      danger: true,
      onClick: async () => {
        for (const t of [...tabs]) await closeTab(t.sessionId)
      },
    },
  ]

  const terminalCanvas = (
    <div className="relative isolate flex-1 min-h-0 flex flex-col overflow-hidden">
      {/* Scope: terminal-only background (or per-host custom background) */}
      {(appearance.backgroundScope === 'terminal' || activeHost?.customBackground) && (
        <BackgroundStage
          appearance={appearance}
          imageOverride={activeHost?.customBackground || undefined}
        />
      )}

      {/* Multi-tab bar matching reference */}
      <div className="relative z-10 h-[34px] px-2 border-b xs-border xs-surf-titlebar flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-1 overflow-x-auto min-w-0 flex-1">
          {!terminalMaximized && (
            <button
              type="button"
              onClick={() => {
                setShowLeftPane((v) => !v)
                setTimeout(() => window.dispatchEvent(new Event('resize')), 20)
              }}
              title={showLeftPane ? '折叠主机与监控栏' : '展开主机与监控栏'}
              className="p-1 rounded-[4px] xs-text-sub xs-hover cursor-pointer shrink-0"
            >
              {showLeftPane ? <PanelLeftClose className="w-3.5 h-3.5" /> : <PanelLeftOpen className="w-3.5 h-3.5" />}
            </button>
          )}

          {tabs.map((tab, idx) => {
            const isActive = tab.sessionId === activeSessionId
            const isSplitPeer = splitMode !== 'none' && tab.sessionId === splitSessionId
            return (
              <div
                key={tab.sessionId}
                draggable
                onDragStart={() => setDragIdx(idx)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={() => {
                  if (dragIdx !== null && dragIdx !== idx) reorderTabs(dragIdx, idx)
                  setDragIdx(null)
                }}
                onClick={() => setActiveSession(tab.sessionId)}
                onContextMenu={(e) => {
                  e.preventDefault()
                  setTabMenu({ x: e.clientX, y: e.clientY, tab })
                }}
                title={`${tab.hostLabel}（可拖动排序）`}
                className={`group h-6 flex items-center gap-1.5 px-2.5 rounded-[4px] text-xs cursor-pointer transition-colors shrink-0 border ${
                  isActive
                    ? 'xs-selected xs-text font-medium border-[var(--xs-border-strong)]'
                    : isSplitPeer
                      ? 'border-[var(--xs-accent)] xs-text-sub'
                      : 'border-transparent xs-text-sub xs-hover'
                }`}
              >
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{
                    backgroundColor: tab.status === 'connected' ? 'var(--xs-online)' : 'var(--xs-error)',
                  }}
                />
                <span className="max-w-[130px] truncate">{tab.title}</span>
                {tab.status === 'closed' && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation()
                      onReconnectHostId(tab.hostId)
                    }}
                    title="重新连接"
                    className="p-0.5 rounded xs-hover cursor-pointer"
                    style={{ color: 'var(--xs-accent)' }}
                  >
                    <RotateCw className="w-3 h-3" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    closeTab(tab.sessionId)
                  }}
                  className="p-0.5 rounded opacity-60 hover:opacity-100 xs-hover cursor-pointer"
                  title="关闭标签"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            )
          })}

          <button
            type="button"
            onClick={() => setNewHostOpen(true)}
            title="新建主机连接"
            className="w-6 h-6 rounded-[4px] inline-flex items-center justify-center xs-text-sub xs-hover cursor-pointer shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Split / Maximize / Panel controls */}
        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            onClick={() => toggleSplit('horizontal')}
            title="横向双终端分屏"
            className={`p-1 rounded-[4px] cursor-pointer ${
              splitMode === 'horizontal' ? 'xs-selected' : 'xs-text-sub xs-hover'
            }`}
            style={splitMode === 'horizontal' ? { color: 'var(--xs-accent)' } : undefined}
          >
            <Columns2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => toggleSplit('vertical')}
            title="纵向双终端分屏"
            className={`p-1 rounded-[4px] cursor-pointer ${
              splitMode === 'vertical' ? 'xs-selected' : 'xs-text-sub xs-hover'
            }`}
            style={splitMode === 'vertical' ? { color: 'var(--xs-accent)' } : undefined}
          >
            <Rows2 className="w-3.5 h-3.5" />
          </button>
          {!terminalMaximized && (
            <button
              type="button"
              onClick={() => {
                setShowBottom((v) => !v)
                setTimeout(() => window.dispatchEvent(new Event('resize')), 20)
              }}
              title={showBottom ? '隐藏底部 SFTP 面板' : '显示底部 SFTP 面板'}
              className="p-1 rounded-[4px] xs-text-sub xs-hover cursor-pointer"
            >
              {showBottom ? <PanelBottomClose className="w-3.5 h-3.5" /> : <PanelBottomOpen className="w-3.5 h-3.5" />}
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setTerminalMaximized(!terminalMaximized)
              setTimeout(() => window.dispatchEvent(new Event('resize')), 20)
            }}
            title={terminalMaximized ? '退出终端最大化' : '最大化终端'}
            className="p-1 rounded-[4px] xs-text-sub xs-hover cursor-pointer"
          >
            {terminalMaximized ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {/* Terminal content layer (Layer 5 & 6) — flat persistent mount so split/collapse/maximize NEVER unmounts XTermView */}
      <div className="relative z-10 flex-1 min-h-0 xs-surf-terminal overflow-hidden">
        {tabs.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center p-6 text-center select-none gap-3">
            <TerminalSquare className="w-8 h-8" style={{ color: 'var(--xs-accent)' }} />
            <div className="space-y-1">
              <div className="text-sm font-semibold xs-text">SSH 终端工作台</div>
              <p className="text-xs xs-text-sub max-w-sm">
                双击左侧服务器建立连接，支持多标签拖拽排序、横/纵向分屏、SFTP 文件管理与实时监控。
              </p>
            </div>
            {hosts.length > 0 ? (
              <div className="flex flex-wrap items-center justify-center gap-2 max-w-md">
                {hosts.slice(0, 4).map((h) => (
                  <Button key={h.id} size="sm" variant="secondary" onClick={() => onConnectHost(h)}>
                    <Play className="w-3 h-3" style={{ color: 'var(--xs-accent)' }} />
                    {h.name}
                  </Button>
                ))}
              </div>
            ) : (
              <Button variant="primary" size="sm" onClick={() => setNewHostOpen(true)}>
                <Plus className="w-3.5 h-3.5" />
                新建服务器连接
              </Button>
            )}
          </div>
        ) : (
          <div
            className={`w-full h-full flex min-w-0 min-h-0 ${
              splitMode === 'vertical' ? 'flex-col' : 'flex-row'
            }`}
          >
            {tabs.map((tab) => {
              const isSplitActive =
                splitMode !== 'none' && !!splitSessionId && splitSessionId !== activeSessionId
              const isPrimary = tab.sessionId === activeSessionId
              const isSecondary = isSplitActive && tab.sessionId === splitSessionId
              const isVisible = isPrimary || isSecondary
              const effectiveFocusedId =
                isSplitActive && (focusedSessionId === activeSessionId || focusedSessionId === splitSessionId)
                  ? focusedSessionId
                  : activeSessionId
              const isFocusedPane = tab.sessionId === effectiveFocusedId
              const dividerCls =
                isSplitActive && isPrimary
                  ? splitMode === 'vertical'
                    ? 'border-b xs-border'
                    : 'border-r xs-border'
                  : ''
              return (
                <div
                  key={tab.sessionId}
                  style={{ order: isPrimary ? 0 : isSecondary ? 1 : 2 }}
                  onMouseDown={() => {
                    if (isVisible) setFocusedSession(tab.sessionId)
                  }}
                  className={
                    isVisible
                      ? `relative flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden ${dividerCls}`
                      : 'hidden'
                  }
                >
                  {isSplitActive && (
                    <div
                      className="h-6 px-2.5 border-b xs-border xs-surf-titlebar flex items-center justify-between text-[11px] shrink-0 select-none"
                      style={
                        isFocusedPane
                          ? { borderTop: '2px solid var(--xs-accent)' }
                          : { borderTop: '2px solid transparent' }
                      }
                    >
                      <span className="inline-flex items-center gap-1.5 min-w-0">
                        <span
                          className="w-1.5 h-1.5 rounded-full shrink-0"
                          style={{
                            backgroundColor: tab.status === 'connected' ? 'var(--xs-online)' : 'var(--xs-error)',
                          }}
                        />
                        <span className="font-medium xs-text truncate">{tab.title}</span>
                        <span className="font-mono text-[10px] xs-text-muted truncate">{tab.hostLabel}</span>
                      </span>
                      {isFocusedPane && (
                        <span
                          className="px-1.5 py-0.5 rounded-[3px] text-[10px] font-medium text-white shrink-0"
                          style={{ backgroundColor: 'var(--xs-accent)' }}
                        >
                          当前焦点
                        </span>
                      )}
                    </div>
                  )}
                  <div className="relative flex-1 min-w-0 min-h-0 overflow-hidden">
                    <XTermView
                      sessionId={tab.sessionId}
                      visible={isVisible}
                      focused={isFocusedPane}
                      onFocus={() => setFocusedSession(tab.sessionId)}
                    />
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )

  const bottomSwitcher = (
    <div className="flex items-center gap-1 shrink-0 mr-1">
      {[
        { id: 'sftp', label: 'SFTP' },
        { id: 'transfers', label: `传输${allTransfers.length > 0 ? ` (${allTransfers.length})` : ''}` },
        { id: 'commands', label: '快捷命令' },
        { id: 'logs', label: '会话日志' },
      ].map((t) => {
        const active = bottomTab === t.id
        return (
          <button
            key={t.id}
            type="button"
            onClick={() => setBottomTab(t.id as BottomTab)}
            className={`px-2 py-0.5 rounded-[4px] text-[11px] font-medium transition-colors cursor-pointer ${
              active ? 'text-white' : 'xs-text-sub xs-hover'
            }`}
            style={active ? { backgroundColor: 'var(--xs-accent)' } : undefined}
          >
            {t.label}
          </button>
        )
      })}
    </div>
  )

  const bottomPane = (
    <div className="h-full xs-surf-sftp flex flex-col overflow-hidden">
      {bottomTab === 'sftp' ? (
        <SftpPanel headerPrefix={bottomSwitcher} />
      ) : (
        <>
          <div className="h-[34px] px-2.5 border-b xs-border flex items-center justify-between shrink-0">
            {bottomSwitcher}
          </div>
          {bottomTab === 'commands' && (
            <div className="flex-1 overflow-y-auto p-2.5">
              <QuickCommandBar />
            </div>
          )}
          {bottomTab === 'transfers' && (
            <div className="flex-1 overflow-y-auto p-2.5 space-y-1.5">
              {allTransfers.length === 0 ? (
                <div className="py-6 text-center text-xs xs-text-muted">暂无文件传输任务</div>
              ) : (
                allTransfers.map((t) => (
                  <div
                    key={t.taskId}
                    className="flex items-center gap-2.5 px-2.5 py-1.5 rounded-[4px] border xs-border text-xs"
                  >
                    <span
                      className="font-mono font-bold"
                      style={{ color: t.direction === 'upload' ? 'var(--xs-accent)' : 'var(--xs-online)' }}
                    >
                      {t.direction === 'upload' ? '↑ 上传' : '↓ 下载'}
                    </span>
                    <span className="font-medium xs-text truncate max-w-[200px]">{t.fileName}</span>
                    <span className="font-mono text-[11px] xs-text-muted truncate flex-1">{t.remotePath}</span>
                    <span className="font-mono text-[11px] xs-text-sub">
                      {formatBytes(t.transferred)} / {formatBytes(t.total)}
                    </span>
                    <span className="font-mono text-[11px] w-12 text-right">
                      {t.status === 'done'
                        ? '完成'
                        : t.status === 'error'
                          ? '失败'
                          : t.status === 'cancelled'
                            ? '已取消'
                            : `${t.percent.toFixed(0)}%`}
                    </span>
                    {t.status === 'running' ? (
                      <Button size="xs" variant="ghost" onClick={() => AppAPI.SFTPCancelTransfer(t.taskId)}>
                        取消
                      </Button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => dismissTransfer(t.taskId)}
                        className="xs-text-muted hover:text-[var(--xs-text)] cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>
          )}
          {bottomTab === 'logs' && (
            <div className="flex-1 overflow-y-auto p-2.5 font-mono text-[11px] xs-text-sub space-y-0.5 select-text">
              {sessionLogs.length === 0 ? (
                <div className="py-6 text-center xs-text-muted">暂无会话事件日志</div>
              ) : (
                sessionLogs.map((line, i) => <div key={i}>{line}</div>)
              )}
            </div>
          )}
        </>
      )}
    </div>
  )

  const leftPanel = (
    <div className="h-full flex flex-col min-h-0">
      <div className="flex-1 min-h-0">
        <SplitPane
          direction="vertical"
          initialSize={430}
          minSize={180}
          maxSize={680}
          reverse={true}
          storageKey="xinshell.v2.monitorH"
          hideSecond={!showMonitor}
          first={
            <div className="h-full xs-surf-hostlist flex flex-col">
              <HostSidebar onConnectHost={onConnectHost} />
            </div>
          }
          second={
            <div className="h-full xs-surf-monitor flex flex-col">
              <div className="h-6 px-2.5 border-b xs-border flex items-center justify-between text-[11px] xs-text-sub shrink-0">
                <span className="inline-flex items-center gap-1 font-medium">
                  <Activity className="w-3 h-3" style={{ color: 'var(--xs-accent)' }} />
                  系统监控
                </span>
                <button
                  type="button"
                  onClick={() => setShowMonitor(false)}
                  className="xs-text-muted hover:text-[var(--xs-text)] cursor-pointer text-[10px]"
                >
                  折叠
                </button>
              </div>
              <div className="flex-1 min-h-0">
                <MonitorPanel />
              </div>
            </div>
          }
        />
      </div>
      {!showMonitor && (
        <button
          type="button"
          onClick={() => setShowMonitor(true)}
          className="h-7 px-3 border-t xs-border xs-surf-hostlist flex items-center justify-between text-[11px] xs-text-sub xs-hover cursor-pointer shrink-0"
        >
          <span className="inline-flex items-center gap-1">
            <Activity className="w-3 h-3" style={{ color: 'var(--xs-accent)' }} />
            展开实时监控
          </span>
        </button>
      )}
    </div>
  )

  const rightPanel = (
    <SplitPane
      direction="vertical"
      initialSize={265}
      minSize={140}
      maxSize={540}
      reverse={true}
      storageKey="xinshell.v2.sftpH"
      hideSecond={terminalMaximized || !showBottom}
      first={terminalCanvas}
      second={bottomPane}
    />
  )

  return (
    <div className="relative w-full h-full min-h-0 overflow-hidden">
      <SplitPane
        direction="horizontal"
        initialSize={258}
        minSize={210}
        maxSize={380}
        storageKey="xinshell.v2.hostW"
        hideFirst={terminalMaximized || !showLeftPane}
        first={leftPanel}
        second={rightPanel}
      />

      {tabMenu && (
        <ContextMenu
          x={tabMenu.x}
          y={tabMenu.y}
          items={menuItems(tabMenu.tab)}
          onClose={() => setTabMenu(null)}
        />
      )}

      <HostModal
        open={newHostOpen}
        editingHost={null}
        onClose={() => setNewHostOpen(false)}
        onSavedAndConnect={onConnectHost}
      />
    </div>
  )
}
