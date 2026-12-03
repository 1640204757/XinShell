import { create } from 'zustand'
import { AppAPI, errMsg, model } from '../services/api'

export type NavPage =
  | 'home'
  | 'ssh'
  | 'hosts'
  | 'sftp'
  | 'tunnel'
  | 'rdp'
  | 'serial'
  | 'mcp'
  | 'settings'

export interface TabSession {
  sessionId: string
  hostId: string
  title: string
  hostLabel: string
  protocol: string
  status: 'connected' | 'closed'
  connectedAt: number
  closeReason?: string
}

export interface ToastItem {
  id: string
  type: 'info' | 'success' | 'error'
  message: string
}

export interface EditorTarget {
  sessionId: string
  remotePath: string
  content: string
  sha256: string
}

interface AppState {
  activePage: NavPage
  hosts: model.HostConfig[]
  quickCommands: model.QuickCommand[]
  appearance: model.AppearanceSettings
  mcpStatus: model.MCPStatus | null
  tabs: TabSession[]
  activeSessionId: string | null
  splitSessionId: string | null
  focusedSessionId: string | null
  splitMode: 'none' | 'horizontal' | 'vertical'
  terminalMaximized: boolean
  connectingHostIds: Record<string, boolean>
  transfers: Record<string, model.TransferProgress>
  latestMetrics: Record<string, model.ServerMetrics>
  terminalDims: Record<string, { cols: number; rows: number }>
  sessionLogs: string[]
  authQueue: model.AuthChallenge[]
  editorTarget: EditorTarget | null
  editorDirty: boolean
  editorOpenSeq: number
  toasts: ToastItem[]

  setActivePage: (p: NavPage) => void
  init: () => Promise<void>
  refreshHosts: () => Promise<void>
  refreshQuickCommands: () => Promise<void>
  refreshMCPStatus: () => Promise<void>
  setAppearance: (a: model.AppearanceSettings) => void
  setMCPStatus: (s: model.MCPStatus) => void
  addTab: (info: model.SessionInfo) => void
  setActiveSession: (sessionId: string | null) => void
  setFocusedSession: (sessionId: string | null) => void
  reorderTabs: (fromIdx: number, toIdx: number) => void
  setSplitMode: (mode: 'none' | 'horizontal' | 'vertical', secondSessionId?: string | null) => void
  setTerminalMaximized: (v: boolean) => void
  setHostConnecting: (hostId: string, connecting: boolean) => void
  markTabClosed: (sessionId: string, reason: string) => void
  removeTab: (sessionId: string) => void
  upsertTransfer: (p: model.TransferProgress) => void
  dismissTransfer: (taskId: string) => void
  setLatestMetrics: (sessionId: string, m: model.ServerMetrics) => void
  setTerminalDims: (sessionId: string, cols: number, rows: number) => void
  appendSessionLog: (msg: string) => void
  enqueueAuthChallenge: (c: model.AuthChallenge) => void
  removeAuthChallenge: (challengeId: string) => void
  setEditorTarget: (t: EditorTarget | null) => void
  setEditorDirty: (dirty: boolean) => void
  nextEditorOpenSeq: () => number
  commitEditorTarget: (seq: number, t: EditorTarget) => boolean
  toast: (message: string, type?: ToastItem['type']) => void
  dismissToast: (id: string) => void
}

const defaultPanelOpacities: model.PanelOpacities = {
  titleBar: 0.86,
  navRail: 0.86,
  hostList: 0.8,
  monitor: 0.8,
  terminal: 0.0,
  sftp: 0.78,
  statusBar: 0.88,
}

export const defaultAppearance: model.AppearanceSettings = model.AppearanceSettings.createFrom({
  theme: 'light',
  accentColor: '',
  backgroundImage: '',
  backgroundScope: 'global',
  backgroundFit: 'cover',
  backgroundPosition: 'center',
  backgroundOpacity: 1.0,
  backgroundBrightness: 1.0,
  backgroundBlur: 0,
  backgroundScale: 1.0,
  overlayColor: '',
  backgroundOverlay: 0.55,
  panelOpacity: 0.78,
  panelOpacities: defaultPanelOpacities,
  terminalFontSize: 14,
  terminalFontFamily: "'JetBrains Mono', 'Cascadia Code', Consolas, monospace",
  navCompact: false,
})

export const useAppStore = create<AppState>((set, get) => ({
  activePage: 'ssh',
  hosts: [],
  quickCommands: [],
  appearance: defaultAppearance,
  mcpStatus: null,
  tabs: [],
  activeSessionId: null,
  splitSessionId: null,
  focusedSessionId: null,
  splitMode: 'none',
  terminalMaximized: false,
  connectingHostIds: {},
  transfers: {},
  latestMetrics: {},
  terminalDims: {},
  sessionLogs: [],
  authQueue: [],
  editorTarget: null,
  editorDirty: false,
  editorOpenSeq: 0,
  toasts: [],

  setActivePage: (activePage) => set({ activePage }),

  init: async () => {
    const results = await Promise.allSettled([
      AppAPI.ListHosts(),
      AppAPI.GetSettings(),
      AppAPI.ListQuickCommands(),
      AppAPI.GetMCPStatus(),
      AppAPI.ListSessions(),
    ])
    const hosts = results[0].status === 'fulfilled' ? results[0].value || [] : []
    const settings = results[1].status === 'fulfilled' ? results[1].value : null
    const quickCommands = results[2].status === 'fulfilled' ? results[2].value || [] : []
    const mcpStatus = results[3].status === 'fulfilled' ? results[3].value : null
    const existingSessions = results[4].status === 'fulfilled' ? results[4].value || [] : []

    const restoredTabs: TabSession[] = existingSessions.map((info) => ({
      sessionId: info.sessionId,
      hostId: info.hostId,
      title: info.title,
      hostLabel: info.hostLabel,
      protocol: info.protocol,
      status: info.status === 'connected' ? 'connected' : 'closed',
      connectedAt: info.connectedAt || Math.floor(Date.now() / 1000),
    }))

    const mergedAppearance: model.AppearanceSettings = settings?.appearance
      ? model.AppearanceSettings.createFrom({
          ...defaultAppearance,
          ...settings.appearance,
          panelOpacities: {
            ...defaultPanelOpacities,
            ...(settings.appearance.panelOpacities || {}),
          },
        })
      : defaultAppearance

    set({
      hosts,
      appearance: mergedAppearance,
      quickCommands,
      mcpStatus,
      tabs: restoredTabs,
      activeSessionId: restoredTabs.length > 0 ? restoredTabs[0].sessionId : null,
      focusedSessionId: restoredTabs.length > 0 ? restoredTabs[0].sessionId : null,
    })

    const failed = results.find((r) => r.status === 'rejected')
    if (failed && failed.status === 'rejected') {
      get().toast(`部分配置加载失败: ${errMsg(failed.reason)}`, 'error')
    }
  },

  refreshHosts: async () => {
    const hosts = await AppAPI.ListHosts()
    set({ hosts: hosts || [] })
  },

  refreshQuickCommands: async () => {
    const quickCommands = await AppAPI.ListQuickCommands()
    set({ quickCommands: quickCommands || [] })
  },

  refreshMCPStatus: async () => {
    const mcpStatus = await AppAPI.GetMCPStatus()
    set({ mcpStatus })
  },

  setAppearance: (appearance) => set({ appearance }),
  setMCPStatus: (mcpStatus) => set({ mcpStatus }),

  addTab: (info) =>
    set((s) => {
      if (s.tabs.some((t) => t.sessionId === info.sessionId)) {
        return { activeSessionId: info.sessionId, focusedSessionId: info.sessionId }
      }
      const nextTab: TabSession = {
        sessionId: info.sessionId,
        hostId: info.hostId,
        title: info.title,
        hostLabel: info.hostLabel,
        protocol: info.protocol,
        status: 'connected',
        connectedAt: info.connectedAt || Math.floor(Date.now() / 1000),
      }
      const ts = new Date().toLocaleTimeString()
      return {
        tabs: [...s.tabs, nextTab],
        activeSessionId: info.sessionId,
        focusedSessionId: info.sessionId,
        sessionLogs: [...s.sessionLogs.slice(-99), `[${ts}] 已连接 ${info.title} (${info.hostLabel})`],
      }
    }),

  setActiveSession: (activeSessionId) => set({ activeSessionId, focusedSessionId: activeSessionId }),

  setFocusedSession: (focusedSessionId) => set({ focusedSessionId }),

  reorderTabs: (fromIdx, toIdx) =>
    set((s) => {
      if (fromIdx === toIdx || fromIdx < 0 || toIdx < 0 || fromIdx >= s.tabs.length || toIdx >= s.tabs.length) {
        return s
      }
      const next = [...s.tabs]
      const [moved] = next.splice(fromIdx, 1)
      next.splice(toIdx, 0, moved)
      return { tabs: next }
    }),

  setSplitMode: (splitMode, secondSessionId) =>
    set((s) => {
      if (splitMode === 'none') {
        return { splitMode: 'none', splitSessionId: null, focusedSessionId: s.activeSessionId }
      }
      let target = secondSessionId ?? s.splitSessionId
      if (!target || target === s.activeSessionId || !s.tabs.some((t) => t.sessionId === target)) {
        const other = s.tabs.find((t) => t.sessionId !== s.activeSessionId)
        target = other ? other.sessionId : null
      }
      if (!target) {
        return { splitMode: 'none', splitSessionId: null, focusedSessionId: s.activeSessionId }
      }
      return { splitMode, splitSessionId: target }
    }),

  setTerminalMaximized: (terminalMaximized) => set({ terminalMaximized }),

  setHostConnecting: (hostId, connecting) =>
    set((s) => {
      const next = { ...s.connectingHostIds }
      if (connecting) next[hostId] = true
      else delete next[hostId]
      return { connectingHostIds: next }
    }),

  markTabClosed: (sessionId, reason) =>
    set((s) => {
      const target = s.tabs.find((t) => t.sessionId === sessionId)
      const ts = new Date().toLocaleTimeString()
      return {
        tabs: s.tabs.map((t) =>
          t.sessionId === sessionId ? { ...t, status: 'closed', closeReason: reason } : t,
        ),
        // Invalidate pending file-open reads for the disconnected active session while keeping any already-open draft intact.
        editorOpenSeq: sessionId === s.activeSessionId ? s.editorOpenSeq + 1 : s.editorOpenSeq,
        sessionLogs: target
          ? [...s.sessionLogs.slice(-99), `[${ts}] 会话断开 ${target.title}: ${reason}`]
          : s.sessionLogs,
      }
    }),

  removeTab: (sessionId) =>
    set((s) => {
      const remaining = s.tabs.filter((t) => t.sessionId !== sessionId)
      let nextActive = s.activeSessionId
      if (s.activeSessionId === sessionId) {
        nextActive = remaining.length > 0 ? remaining[remaining.length - 1].sessionId : null
      }
      let nextSplitMode = s.splitMode
      let nextSplitId = s.splitSessionId
      if (nextSplitId === sessionId || nextSplitId === nextActive) {
        nextSplitId = null
        nextSplitMode = 'none'
      }
      let nextFocused = s.focusedSessionId
      if (nextFocused === sessionId || (nextSplitMode === 'none' && nextFocused !== nextActive)) {
        nextFocused = nextActive
      }
      const nextTransfers: Record<string, model.TransferProgress> = {}
      for (const [k, v] of Object.entries(s.transfers)) {
        if (v.sessionId !== sessionId) nextTransfers[k] = v
      }
      const nextMetrics = { ...s.latestMetrics }
      delete nextMetrics[sessionId]
      return {
        tabs: remaining,
        activeSessionId: nextActive,
        splitMode: nextSplitMode,
        splitSessionId: nextSplitId,
        focusedSessionId: nextFocused,
        editorOpenSeq: sessionId === s.activeSessionId ? s.editorOpenSeq + 1 : s.editorOpenSeq,
        transfers: nextTransfers,
        latestMetrics: nextMetrics,
      }
    }),

  upsertTransfer: (p) =>
    set((s) => ({
      transfers: { ...s.transfers, [p.taskId]: p },
    })),

  dismissTransfer: (taskId) =>
    set((s) => {
      const next = { ...s.transfers }
      delete next[taskId]
      return { transfers: next }
    }),

  setLatestMetrics: (sessionId, m) =>
    set((s) => ({
      latestMetrics: { ...s.latestMetrics, [sessionId]: m },
    })),

  setTerminalDims: (sessionId, cols, rows) =>
    set((s) => ({
      terminalDims: { ...s.terminalDims, [sessionId]: { cols, rows } },
    })),

  appendSessionLog: (msg) =>
    set((s) => ({
      sessionLogs: [...s.sessionLogs.slice(-99), `[${new Date().toLocaleTimeString()}] ${msg}`],
    })),

  enqueueAuthChallenge: (c) =>
    set((s) => {
      if (s.authQueue.some((item) => item.challengeId === c.challengeId)) return s
      return { authQueue: [...s.authQueue, c] }
    }),

  removeAuthChallenge: (challengeId) =>
    set((s) => ({
      authQueue: s.authQueue.filter((item) => item.challengeId !== challengeId),
    })),

  setEditorTarget: (editorTarget) =>
    set((s) => ({
      editorTarget,
      editorDirty: false,
      // Advance sequence on close/manual replace so any stale in-flight SFTP read from another view is dropped.
      editorOpenSeq: s.editorOpenSeq + 1,
    })),

  setEditorDirty: (editorDirty) => set({ editorDirty }),

  nextEditorOpenSeq: () => {
    const next = get().editorOpenSeq + 1
    set({ editorOpenSeq: next })
    return next
  },

  commitEditorTarget: (seq, target) => {
    const s = get()
    if (seq !== s.editorOpenSeq) return false
    if (s.editorTarget && s.editorDirty) return false
    if (s.activeSessionId !== target.sessionId) return false
    const tab = s.tabs.find((t) => t.sessionId === target.sessionId)
    if (!tab || tab.protocol !== 'ssh' || tab.status !== 'connected') return false
    set({ editorTarget: target, editorDirty: false })
    return true
  },

  toast: (message, type = 'info') => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
    set((s) => ({ toasts: [...s.toasts.slice(-3), { id, type, message }] }))
    setTimeout(() => {
      get().dismissToast(id)
    }, 4000)
  },

  dismissToast: (id) =>
    set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
}))
