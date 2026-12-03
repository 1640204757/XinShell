import React, { useCallback, useEffect, useRef, useState } from 'react'
import { FolderOpen, Play } from 'lucide-react'
import { TitleBar } from './components/layout/TitleBar'
import { NavRail } from './components/layout/NavRail'
import { StatusBar } from './components/layout/StatusBar'
import { BackgroundStage } from './components/ui/BackgroundStage'
import { Button } from './components/ui/Button'
import { ToastContainer } from './components/ui/Toast'
import { SSHWorkbench } from './features/workbench/SSHWorkbench'
import { SftpPanel } from './features/sftp/SftpPanel'
import { HomePage } from './features/pages/HomePage'
import { HostsPage } from './features/pages/HostsPage'
import { TunnelPage } from './features/pages/TunnelPage'
import { MCPPage } from './features/pages/MCPPage'
import { RDPSerialPage } from './features/pages/RDPSerialPage'
import { SettingsPage } from './features/pages/SettingsPage'
import { RemoteEditorModal } from './features/editor/RemoteEditorModal'
import { AuthChallengeModal } from './features/auth/AuthChallengeModal'
import { AppAPI, errMsg, EventsOn, model, TerminalClosedEvent } from './services/api'
import { useAppStore } from './store/useAppStore'
import { applyThemeTokens } from './theme/themes'

export default function App() {
  const {
    activePage,
    setActivePage,
    init,
    hosts,
    tabs,
    activeSessionId,
    setActiveSession,
    appearance,
    setHostConnecting,
    addTab,
    markTabClosed,
    upsertTransfer,
    enqueueAuthChallenge,
    removeAuthChallenge,
    refreshHosts,
    toast,
  } = useAppStore()

  const [connectingNames, setConnectingNames] = useState<string[]>([])
  const inflightRef = useRef<Set<string>>(new Set())

  useEffect(() => {
    init()
  }, [init])

  // Apply Paper Design Tokens live and watch OS dark mode when theme === 'system'
  useEffect(() => {
    applyThemeTokens(appearance)
    if (appearance.theme !== 'system' || !window.matchMedia) return
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const onChange = () => applyThemeTokens(appearance)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [appearance])

  // Re-fit xterm when returning to SSH workbench after window resize
  useEffect(() => {
    if (activePage === 'ssh') {
      const id = window.setTimeout(() => window.dispatchEvent(new Event('resize')), 30)
      return () => window.clearTimeout(id)
    }
  }, [activePage])

  useEffect(() => {
    const offClosed = EventsOn('terminal:closed', (ev: TerminalClosedEvent) => {
      if (ev?.sessionId) {
        markTabClosed(ev.sessionId, ev.reason || '已断开')
      }
    })
    const offAuth = EventsOn('auth:challenge', (ch: model.AuthChallenge) => {
      if (ch?.challengeId) {
        enqueueAuthChallenge(ch)
      }
    })
    const offDismiss = EventsOn('auth:dismiss', (challengeId: string) => {
      if (challengeId) {
        removeAuthChallenge(challengeId)
      }
    })
    const offProg = EventsOn('sftp:progress', (p: model.TransferProgress) => {
      if (p?.taskId) {
        upsertTransfer(p)
        if (p.status === 'done') {
          toast(`${p.direction === 'upload' ? '上传' : '下载'}完成: ${p.fileName}`, 'success')
        } else if (p.status === 'error') {
          toast(`传输失败 (${p.fileName}): ${p.error}`, 'error')
        }
      }
    })

    return () => {
      offClosed()
      offAuth()
      offDismiss()
      offProg()
    }
  }, [markTabClosed, enqueueAuthChallenge, removeAuthChallenge, upsertTransfer, toast])

  const connectHost = useCallback(
    async (host: model.HostConfig) => {
      if (inflightRef.current.has(host.id)) {
        return
      }
      inflightRef.current.add(host.id)
      setHostConnecting(host.id, true)
      setConnectingNames((prev) => [...prev, host.name])
      try {
        if (host.protocol === 'rdp') {
          await AppAPI.LaunchRDP(host.id, '')
          toast(`已拉起 Windows 远程桌面: ${host.name}`, 'success')
          return
        }
        const info = await AppAPI.ConnectSession(
          model.ConnectRequest.createFrom({
            hostId: host.id,
            cols: 110,
            rows: 30,
          }),
        )
        addTab(info)
        setActivePage('ssh')
        await refreshHosts().catch(() => {})
        toast(`已连接 ${host.name}`, 'success')
      } catch (e) {
        toast(`连接 ${host.name} 失败: ${errMsg(e)}`, 'error')
      } finally {
        inflightRef.current.delete(host.id)
        setHostConnecting(host.id, false)
        setConnectingNames((prev) => {
          const idx = prev.indexOf(host.name)
          if (idx < 0) return prev
          return [...prev.slice(0, idx), ...prev.slice(idx + 1)]
        })
      }
    },
    [addTab, refreshHosts, setActivePage, setHostConnecting, toast],
  )

  const reconnectById = useCallback(
    (hostId: string) => {
      const h = hosts.find((item) => item.id === hostId)
      if (!h) {
        toast('该主机配置已被删除，无法重连', 'error')
        return
      }
      connectHost(h)
    },
    [hosts, connectHost, toast],
  )

  const connectedSshTabs = tabs.filter((t) => t.protocol === 'ssh' && t.status === 'connected')

  return (
    <div className="relative isolate w-screen h-screen overflow-hidden flex flex-col bg-[var(--xs-bg)]">
      {/* Global scope background layer */}
      {appearance.backgroundScope === 'global' && <BackgroundStage appearance={appearance} />}

      {/* Top flat desktop bar */}
      <TitleBar connectingNames={connectingNames} />

      {/* Main row: Narrow NavRail + Active Workspace */}
      <div className="relative z-10 flex-1 min-h-0 flex overflow-hidden">
        <NavRail />

        <main className="relative isolate flex-1 min-w-0 min-h-0 overflow-hidden">
          {/* Workspace scope background layer */}
          {appearance.backgroundScope === 'workspace' && <BackgroundStage appearance={appearance} />}

          {/* Keep SSHWorkbench mounted at all times so switching pages NEVER drops SSH/Serial terminals */}
          <div className={`relative z-10 w-full h-full ${activePage === 'ssh' ? 'block' : 'hidden'}`}>
            <SSHWorkbench onConnectHost={connectHost} onReconnectHostId={reconnectById} />
          </div>

          {activePage === 'home' && (
            <div className="relative z-10 w-full h-full">
              <HomePage onConnectHost={connectHost} />
            </div>
          )}

          {activePage === 'hosts' && (
            <div className="relative z-10 w-full h-full">
              <HostsPage onConnectHost={connectHost} />
            </div>
          )}

          {activePage === 'sftp' && (
            <div className="relative z-10 w-full h-full flex flex-col xs-surf-sftp">
              {connectedSshTabs.length > 0 ? (
                <>
                  <div className="h-[34px] px-3 border-b xs-border xs-surf-titlebar flex items-center gap-1.5 shrink-0 overflow-x-auto">
                    <FolderOpen className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--xs-accent)' }} />
                    <span className="text-xs font-medium xs-text mr-1 shrink-0">SFTP 文件工作区</span>
                    {connectedSshTabs.map((t) => {
                      const active = t.sessionId === activeSessionId
                      return (
                        <button
                          key={t.sessionId}
                          type="button"
                          onClick={() => setActiveSession(t.sessionId)}
                          className={`h-6 px-2.5 rounded-[4px] text-xs cursor-pointer transition-colors shrink-0 ${
                            active ? 'text-white font-medium' : 'xs-text-sub xs-hover'
                          }`}
                          style={active ? { backgroundColor: 'var(--xs-accent)' } : undefined}
                        >
                          {t.title} ({t.hostLabel})
                        </button>
                      )
                    })}
                  </div>
                  <div className="flex-1 min-h-0">
                    <SftpPanel />
                  </div>
                </>
              ) : (
                <div className="flex-1 flex flex-col items-center justify-center p-6 text-center gap-3">
                  <FolderOpen className="w-8 h-8" style={{ color: 'var(--xs-accent)' }} />
                  <div className="space-y-1">
                    <div className="text-sm font-semibold xs-text">独立 SFTP 文件管理工作区</div>
                    <p className="text-xs xs-text-sub max-w-sm">
                      连接任意一台 SSH 服务器后，即可在此全屏管理远程目录、上传下载与在线编辑配置文件。
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    {hosts
                      .filter((h) => h.protocol === 'ssh')
                      .slice(0, 4)
                      .map((h) => (
                        <Button key={h.id} size="sm" variant="secondary" onClick={() => connectHost(h)}>
                          <Play className="w-3 h-3" style={{ color: 'var(--xs-accent)' }} />
                          连接 {h.name}
                        </Button>
                      ))}
                    <Button size="sm" variant="primary" onClick={() => setActivePage('ssh')}>
                      前往 SSH 工作台
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}

          {activePage === 'tunnel' && (
            <div className="relative z-10 w-full h-full">
              <TunnelPage />
            </div>
          )}

          {activePage === 'rdp' && (
            <div className="relative z-10 w-full h-full">
              <RDPSerialPage mode="rdp" onConnectHost={connectHost} />
            </div>
          )}

          {activePage === 'serial' && (
            <div className="relative z-10 w-full h-full">
              <RDPSerialPage mode="serial" onConnectHost={connectHost} />
            </div>
          )}

          {activePage === 'mcp' && (
            <div className="relative z-10 w-full h-full">
              <MCPPage />
            </div>
          )}

          {activePage === 'settings' && (
            <div className="relative z-10 w-full h-full">
              <SettingsPage />
            </div>
          )}
        </main>
      </div>

      {/* Lightweight desktop status bar */}
      <StatusBar />

      {/* Global Dialogs & Notifications */}
      <AuthChallengeModal />
      <RemoteEditorModal />
      <ToastContainer />
    </div>
  )
}
