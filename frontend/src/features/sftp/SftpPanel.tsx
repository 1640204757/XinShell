import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Copy,
  Download,
  Edit3,
  Eye,
  EyeOff,
  FileArchive,
  FileCode2,
  FileImage,
  FilePlus,
  FileText,
  Folder,
  FolderPlus,
  Key,
  RefreshCw,
  Search,
  Terminal,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import { Button } from '../../components/ui/Button'
import { ContextMenu, MenuItem } from '../../components/ui/ContextMenu'
import { Modal } from '../../components/ui/Modal'
import { Field, TextInput } from '../../components/ui/Field'
import { AppAPI, errMsg, formatBytes, model } from '../../services/api'
import { useAppStore } from '../../store/useAppStore'

interface DirSnapshot {
  sessionId: string
  currentPath: string
  entries: model.FileEntry[]
  error?: string
}

interface PromptDialog {
  sessionId: string
  baseDir: string
  mode: 'mkdir' | 'mkfile' | 'rename' | 'chmod'
  title: string
  label: string
  targetPath: string
  value: string
}

interface DeleteConfirm {
  sessionId: string
  baseDir: string
  hostTitle: string
  entry: model.FileEntry
  typeChangedNotice?: string
}

type SortKey = 'name' | 'size' | 'modTime'

function fileTypeInfo(entry: model.FileEntry): { label: string; icon: React.ReactNode } {
  if (entry.isDir) {
    return {
      label: '文件夹',
      icon: <Folder className="w-3.5 h-3.5 shrink-0" style={{ color: '#C99A48' }} />,
    }
  }
  const idx = entry.name.lastIndexOf('.')
  const ext = idx > 0 ? entry.name.slice(idx + 1).toLowerCase() : ''
  if (['yml', 'yaml', 'json', 'toml', 'conf', 'ini', 'env', 'sh', 'py', 'go', 'ts', 'tsx', 'js', 'sql', 'xml'].includes(ext)) {
    return {
      label: ext.toUpperCase() + ' 文件',
      icon: <FileCode2 className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--xs-accent)' }} />,
    }
  }
  if (['zip', 'tar', 'gz', 'tgz', 'bz2', 'xz', '7z', 'rar'].includes(ext)) {
    return {
      label: '压缩包',
      icon: <FileArchive className="w-3.5 h-3.5 shrink-0" style={{ color: '#8A6BA8' }} />,
    }
  }
  if (['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg'].includes(ext)) {
    return {
      label: '图片',
      icon: <FileImage className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--xs-online)' }} />,
    }
  }
  return {
    label: ext ? `${ext.toUpperCase()} 文件` : '文件',
    icon: <FileText className="w-3.5 h-3.5 shrink-0 xs-text-sub" />,
  }
}

interface SftpPanelProps {
  /** Optional header prefix (e.g. tab switcher in workbench bottom drawer) */
  headerPrefix?: React.ReactNode
}

export const SftpPanel: React.FC<SftpPanelProps> = ({ headerPrefix }) => {
  const {
    activeSessionId,
    tabs,
    transfers,
    dismissTransfer,
    nextEditorOpenSeq,
    commitEditorTarget,
    toast,
  } = useAppStore()

  const activeTab = tabs.find((t) => t.sessionId === activeSessionId)
  const isSSHConnected = !!activeTab && activeTab.protocol === 'ssh' && activeTab.status === 'connected'

  const [snapshot, setSnapshot] = useState<DirSnapshot | null>(null)
  const [selectedPath, setSelectedPath] = useState<string | null>(null)
  const [pathInput, setPathInput] = useState('')
  const [filterText, setFilterText] = useState('')
  const [showHidden, setShowHidden] = useState(true)
  const [sortKey, setSortKey] = useState<SortKey>('name')
  const [sortAsc, setSortAsc] = useState(true)
  const [loading, setLoading] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [menu, setMenu] = useState<{
    sessionId: string
    baseDir: string
    hostTitle: string
    x: number
    y: number
    entry: model.FileEntry
  } | null>(null)
  const [dialog, setDialog] = useState<PromptDialog | null>(null)
  const [deleteConfirm, setDeleteConfirm] = useState<DeleteConfirm | null>(null)

  // Per-session navigation history (Back / Forward)
  const historyRef = useRef<Record<string, { stack: string[]; idx: number }>>({})
  const activeSessionRef = useRef<string | null>(activeSessionId)
  const snapshotRef = useRef<DirSnapshot | null>(snapshot)
  const pendingPathRef = useRef<string>('')
  const pendingPushHistoryRef = useRef(false)
  const reqSeqRef = useRef(0)
  const lastDoneUploadRef = useRef<Set<string>>(new Set())

  activeSessionRef.current = activeSessionId
  snapshotRef.current = snapshot

  const loadDir = useCallback(
    async (sid: string, targetPath: string, pushHistory = true, preserveDialogs = false) => {
      const seq = ++reqSeqRef.current
      const isSameDir =
        snapshotRef.current?.sessionId === sid &&
        snapshotRef.current?.currentPath === targetPath &&
        !snapshotRef.current?.error

      pendingPathRef.current = targetPath
      pendingPushHistoryRef.current = pushHistory
      setLoading(true)
      setPathInput(targetPath)
      setMenu(null)
      if (!preserveDialogs && !isSameDir) {
        setDialog(null)
        setDeleteConfirm(null)
        setSelectedPath(null)
      }
      try {
        const res = await AppAPI.SFTPListDir(sid, targetPath)
        if (seq !== reqSeqRef.current || activeSessionRef.current !== sid) return
        pendingPathRef.current = res.currentPath
        pendingPushHistoryRef.current = false
        const hist = historyRef.current[sid] || { stack: [], idx: -1 }
        if (pushHistory && hist.stack[hist.idx] !== res.currentPath) {
          const trimmed = hist.stack.slice(0, hist.idx + 1)
          trimmed.push(res.currentPath)
          historyRef.current[sid] = { stack: trimmed, idx: trimmed.length - 1 }
        }
        setSnapshot({
          sessionId: sid,
          currentPath: res.currentPath,
          entries: res.entries || [],
        })
        setPathInput(res.currentPath)
        if (!preserveDialogs && !isSameDir) {
          setSelectedPath(null)
        }
      } catch (e) {
        if (seq !== reqSeqRef.current || activeSessionRef.current !== sid) return
        const msg = errMsg(e)
        setSnapshot({ sessionId: sid, currentPath: targetPath, entries: [], error: msg })
        toast(`SFTP 读取失败: ${msg}`, 'error')
      } finally {
        if (seq === reqSeqRef.current) setLoading(false)
      }
    },
    [toast],
  )

  useEffect(() => {
    reqSeqRef.current++
    setMenu(null)
    setDialog(null)
    setDeleteConfirm(null)
    setSnapshot(null)
    setSelectedPath(null)

    if (!isSSHConnected || !activeSessionId) {
      setPathInput('')
      return
    }
    const hist = historyRef.current[activeSessionId]
    const initial = hist && hist.idx >= 0 ? hist.stack[hist.idx] : '.'
    setPathInput(initial)
    loadDir(activeSessionId, initial, !hist)
  }, [activeSessionId, isSSHConnected, loadDir])

  const viewReady =
    isSSHConnected &&
    !!activeSessionId &&
    !loading &&
    !!snapshot &&
    snapshot.sessionId === activeSessionId &&
    !snapshot.error

  const curHist = activeSessionId ? historyRef.current[activeSessionId] : undefined
  const canBack = !!curHist && curHist.idx > 0
  const canForward = !!curHist && curHist.idx < curHist.stack.length - 1

  const goBack = () => {
    if (!activeSessionId || !canBack || !curHist) return
    curHist.idx--
    loadDir(activeSessionId, curHist.stack[curHist.idx], false)
  }

  const goForward = () => {
    if (!activeSessionId || !canForward || !curHist) return
    curHist.idx++
    loadDir(activeSessionId, curHist.stack[curHist.idx], false)
  }

  const goParent = () => {
    if (!viewReady || !snapshot || snapshot.currentPath === '/') return
    const parts = snapshot.currentPath.split('/').filter(Boolean)
    parts.pop()
    loadDir(snapshot.sessionId, '/' + parts.join('/'))
  }

  const visibleEntries = useMemo(() => {
    if (!snapshot) return []
    const q = filterText.trim().toLowerCase()
    const filtered = snapshot.entries.filter((e) => {
      if (!showHidden && e.name.startsWith('.')) return false
      if (q && !e.name.toLowerCase().includes(q)) return false
      return true
    })
    return [...filtered].sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1
      let cmp = 0
      if (sortKey === 'name') cmp = a.name.localeCompare(b.name)
      else if (sortKey === 'size') cmp = a.size - b.size
      else cmp = (a.modTime || 0) - (b.modTime || 0)
      return sortAsc ? cmp : -cmp
    })
  }, [snapshot, showHidden, filterText, sortKey, sortAsc])

  const selectedEntry = useMemo(
    () => visibleEntries.find((e) => e.path === selectedPath) || null,
    [visibleEntries, selectedPath],
  )

  const toggleSort = (k: SortKey) => {
    if (sortKey === k) setSortAsc((v) => !v)
    else {
      setSortKey(k)
      setSortAsc(true)
    }
  }

  const openEntry = async (sid: string, entry: model.FileEntry) => {
    if (entry.isDir) {
      loadDir(sid, entry.path)
      return
    }
    const curState = useAppStore.getState()
    if (curState.editorTarget && curState.editorDirty) {
      toast('当前有未保存的远程文件草稿，请先保存或关闭编辑器后再打开其他文件', 'info')
      return
    }
    const seq = nextEditorOpenSeq()
    try {
      const res = await AppAPI.SFTPReadTextFileWithVersion(sid, entry.path)
      commitEditorTarget(seq, {
        sessionId: sid,
        remotePath: entry.path,
        content: res.content,
        sha256: res.sha256,
      })
    } catch (e) {
      if (seq === useAppStore.getState().editorOpenSeq) {
        toast(`无法在线编辑: ${errMsg(e)}`, 'error')
      }
    }
  }

  const uploadFiles = async () => {
    if (!viewReady || !snapshot) return
    try {
      const ids = await AppAPI.SFTPPickAndUpload(snapshot.sessionId, snapshot.currentPath)
      if (ids && ids.length > 0) toast(`开始上传 ${ids.length} 个文件`, 'info')
    } catch (e) {
      toast(`上传失败: ${errMsg(e)}`, 'error')
    }
  }

  const downloadFile = async (sid: string, entry: model.FileEntry) => {
    try {
      const tid = await AppAPI.SFTPPickAndDownload(sid, entry.path)
      if (tid) toast(`开始下载 ${entry.name}`, 'info')
    } catch (e) {
      toast(`下载失败: ${errMsg(e)}`, 'error')
    }
  }

  // Keep an open DeleteConfirm dialog strictly synchronized with same-directory refreshes so a file
  // that turned into a directory NEVER stays labeled as "文件".
  useEffect(() => {
    if (!deleteConfirm || submitting || !snapshot || snapshot.error) return
    if (snapshot.sessionId !== deleteConfirm.sessionId || snapshot.currentPath !== deleteConfirm.baseDir) return
    const latest = snapshot.entries.find((e) => e.path === deleteConfirm.entry.path)
    if (!latest) {
      setDeleteConfirm(null)
      toast(`目标 ${deleteConfirm.entry.name} 已从当前目录消失`, 'info')
      return
    }
    if (latest.isDir !== deleteConfirm.entry.isDir) {
      setDeleteConfirm((prev) =>
        prev
          ? {
              ...prev,
              entry: latest,
              typeChangedNotice: latest.isDir
                ? '注意：该路径刚已变更为目录，删除将递归清空其中全部内容，请重新核对完整路径后再确认。'
                : '注意：该路径刚已变更为普通文件，请重新核对后再确认删除。',
            }
          : null,
      )
    }
  }, [snapshot, deleteConfirm, submitting, toast])

  const executeDelete = async () => {
    if (!deleteConfirm || submitting) return
    // If the same directory is mid-refresh, ignore submission without closing the dialog.
    if (
      loading &&
      activeSessionRef.current === deleteConfirm.sessionId &&
      pendingPathRef.current === deleteConfirm.baseDir
    ) {
      return
    }
    if (
      !viewReady ||
      !snapshot ||
      snapshot.sessionId !== deleteConfirm.sessionId ||
      snapshot.currentPath !== deleteConfirm.baseDir
    ) {
      setDeleteConfirm(null)
      toast('当前目录或会话已切换，已取消本次删除操作', 'info')
      return
    }
    const { sessionId: sid, baseDir, entry } = deleteConfirm
    const latest = snapshot.entries.find((e) => e.path === entry.path)
    if (!latest) {
      setDeleteConfirm(null)
      toast(`目标 ${entry.name} 已不在当前目录中`, 'info')
      return
    }
    if (latest.isDir !== entry.isDir) {
      setDeleteConfirm({
        ...deleteConfirm,
        entry: latest,
        typeChangedNotice: latest.isDir
          ? '注意：该路径已变更为目录，已中止按文件删除，请重新核对完整路径后再确认递归删除。'
          : '注意：该路径已变更为普通文件，请重新核对后再确认删除。',
      })
      return
    }
    setSubmitting(true)
    try {
      await AppAPI.SFTPRemoveChecked(sid, entry.path, !!entry.isDir)
      toast(`已删除 ${entry.path}`, 'success')
      setDeleteConfirm(null)
      if (activeSessionRef.current === sid && pendingPathRef.current === baseDir) {
        loadDir(sid, baseDir, false, true)
      }
    } catch (e) {
      const msg = errMsg(e)
      if (msg.includes('TYPE_MISMATCH_DIR:')) {
        setDeleteConfirm({
          ...deleteConfirm,
          entry: model.FileEntry.createFrom({ ...entry, isDir: true }),
          typeChangedNotice: '远端目标当前已成为目录，已阻止按普通文件删除；请核对完整路径后再确认是否递归删除整个目录。',
        })
        if (activeSessionRef.current === sid && pendingPathRef.current === baseDir) {
          loadDir(sid, baseDir, false, true)
        }
      } else if (msg.includes('TYPE_MISMATCH_FILE:')) {
        setDeleteConfirm({
          ...deleteConfirm,
          entry: model.FileEntry.createFrom({ ...entry, isDir: false }),
          typeChangedNotice: '远端目标当前已不再是目录（现为普通文件），请核对后再确认删除。',
        })
        if (activeSessionRef.current === sid && pendingPathRef.current === baseDir) {
          loadDir(sid, baseDir, false, true)
        }
      } else {
        toast(`删除失败: ${msg}`, 'error')
      }
    } finally {
      setSubmitting(false)
    }
  }

  const submitDialog = async () => {
    if (!dialog || submitting) return
    // If the same directory is merely refreshing in the background, ignore Enter/submit and preserve typed input!
    if (
      loading &&
      activeSessionRef.current === dialog.sessionId &&
      pendingPathRef.current === dialog.baseDir
    ) {
      return
    }
    if (
      !viewReady ||
      !snapshot ||
      snapshot.sessionId !== dialog.sessionId ||
      snapshot.currentPath !== dialog.baseDir
    ) {
      setDialog(null)
      toast('当前目录或会话已切换，已取消本次操作', 'info')
      return
    }
    const val = dialog.value.trim()
    if (!val) return
    if (
      (dialog.mode === 'mkdir' || dialog.mode === 'mkfile' || dialog.mode === 'rename') &&
      (val.includes('/') || val.includes('\\') || val === '.' || val === '..')
    ) {
      toast('名称不能包含路径分隔符或相对路径', 'error')
      return
    }
    if (
      (dialog.mode === 'rename' || dialog.mode === 'chmod') &&
      !snapshot.entries.some((e) => e.path === dialog.targetPath)
    ) {
      setDialog(null)
      toast('目标文件已不存在于当前目录中，请刷新后重试', 'error')
      return
    }
    const { sessionId: sid, baseDir } = dialog
    setSubmitting(true)
    try {
      if (dialog.mode === 'mkdir') {
        await AppAPI.SFTPMkdir(sid, dialog.targetPath === '/' ? `/${val}` : `${dialog.targetPath}/${val}`)
      } else if (dialog.mode === 'mkfile') {
        await AppAPI.SFTPCreateFile(sid, dialog.targetPath === '/' ? `/${val}` : `${dialog.targetPath}/${val}`)
      } else if (dialog.mode === 'rename') {
        const dir = dialog.targetPath.substring(0, dialog.targetPath.lastIndexOf('/')) || '/'
        await AppAPI.SFTPRename(sid, dialog.targetPath, dir === '/' ? `/${val}` : `${dir}/${val}`)
      } else if (dialog.mode === 'chmod') {
        await AppAPI.SFTPChmod(sid, dialog.targetPath, val)
      }
      setDialog(null)
      if (activeSessionRef.current === sid && pendingPathRef.current === baseDir) {
        loadDir(sid, baseDir, false, true)
      }
    } catch (e) {
      toast(`操作失败: ${errMsg(e)}`, 'error')
    } finally {
      setSubmitting(false)
    }
  }

  const cdInTerminal = async (sid: string, dirPath: string) => {
    const escaped = dirPath.replace(/'/g, `'\\''`)
    await AppAPI.SendTerminalText(sid, `cd '${escaped}'\n`).catch((e) => toast(errMsg(e), 'error'))
  }

  const entryMenu = (sid: string, baseDir: string, hostTitle: string, entry: model.FileEntry): MenuItem[] => [
    ...(entry.isDir
      ? [
          { label: '进入目录', icon: <Folder className="w-3.5 h-3.5" />, onClick: () => loadDir(sid, entry.path) },
          { label: '在终端进入此目录', icon: <Terminal className="w-3.5 h-3.5" />, onClick: () => cdInTerminal(sid, entry.path) },
        ]
      : [
          { label: '在线编辑', icon: <Edit3 className="w-3.5 h-3.5" />, onClick: () => openEntry(sid, entry) },
          { label: '下载到本地', icon: <Download className="w-3.5 h-3.5" />, onClick: () => downloadFile(sid, entry) },
        ]),
    {
      label: '复制完整路径',
      icon: <Copy className="w-3.5 h-3.5" />,
      onClick: () => {
        AppAPI.ClipboardSetText(entry.path)
          .then(() => toast('已复制路径', 'success'))
          .catch(() => toast('复制失败', 'error'))
      },
    },
    {
      label: '重命名',
      icon: <FileText className="w-3.5 h-3.5" />,
      onClick: () =>
        setDialog({
          sessionId: sid,
          baseDir,
          mode: 'rename',
          title: '重命名',
          label: '新名称',
          targetPath: entry.path,
          value: entry.name,
        }),
    },
    {
      label: `修改权限 (${entry.permOct})`,
      icon: <Key className="w-3.5 h-3.5" />,
      onClick: () =>
        setDialog({
          sessionId: sid,
          baseDir,
          mode: 'chmod',
          title: `修改权限 - ${entry.name}`,
          label: '八进制权限（0000~0777，如 0755 或 0644）',
          targetPath: entry.path,
          value: entry.permOct,
        }),
    },
    { divider: true, label: '' },
    {
      label: '删除...',
      icon: <Trash2 className="w-3.5 h-3.5" />,
      danger: true,
      onClick: () => setDeleteConfirm({ sessionId: sid, baseDir, hostTitle, entry }),
    },
  ]

  const activeTransfers = Object.values(transfers).filter((t) => t.sessionId === activeSessionId)

  useEffect(() => {
    if (!viewReady || !snapshot) return
    let shouldRefresh = false
    for (const t of activeTransfers) {
      if (t.direction === 'upload' && t.status === 'done' && !lastDoneUploadRef.current.has(t.taskId)) {
        lastDoneUploadRef.current.add(t.taskId)
        shouldRefresh = true
      }
    }
    if (shouldRefresh) {
      loadDir(snapshot.sessionId, snapshot.currentPath, false, true)
    }
  }, [activeTransfers, viewReady, snapshot, loadDir])

  if (!isSSHConnected) {
    return (
      <div className="h-full flex flex-col">
        {headerPrefix && (
          <div className="h-[34px] px-2.5 border-b xs-border flex items-center gap-2 shrink-0">
            {headerPrefix}
          </div>
        )}
        <div className="flex-1 flex items-center justify-center text-xs xs-text-muted">
          {activeTab?.protocol === 'serial'
            ? '串口会话不支持 SFTP 文件管理'
            : '请先连接任意 SSH 服务器以启用 SFTP 文件管理器'}
        </div>
      </div>
    )
  }

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* Desktop Explorer Compact Toolbar */}
      <div className="min-h-[34px] px-2.5 py-1 border-b xs-border flex items-center gap-1.5 shrink-0 flex-wrap">
        {headerPrefix || (
          <span
            className="px-2 py-0.5 rounded-[4px] text-[11px] font-medium text-white shrink-0"
            style={{ backgroundColor: 'var(--xs-accent)' }}
          >
            SFTP
          </span>
        )}

        <div className="flex items-center gap-0.5 shrink-0">
          <Button size="xs" variant="ghost" onClick={goBack} disabled={!canBack} title="后退">
            <ArrowLeft className="w-3.5 h-3.5" />
          </Button>
          <Button size="xs" variant="ghost" onClick={goForward} disabled={!canForward} title="前进">
            <ArrowRight className="w-3.5 h-3.5" />
          </Button>
          <Button size="xs" variant="ghost" onClick={goParent} disabled={!viewReady} title="上一级目录">
            <ArrowUp className="w-3.5 h-3.5" />
          </Button>
        </div>

        <form
          className="flex-1 min-w-[140px]"
          onSubmit={(e) => {
            e.preventDefault()
            if (activeSessionId) loadDir(activeSessionId, pathInput)
          }}
        >
          <input
            value={pathInput}
            onChange={(e) => setPathInput(e.target.value)}
            className="w-full h-6 rounded-[4px] bg-[var(--xs-input-bg)] border border-[var(--xs-border-strong)] px-2 text-xs font-mono xs-text focus:outline-none focus:border-[var(--xs-accent)]"
            placeholder="/root"
          />
        </form>

        <div className="relative w-28 hidden sm:block">
          <Search className="w-3 h-3 xs-text-muted absolute left-2 top-1/2 -translate-y-1/2" />
          <input
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
            placeholder="过滤文件"
            className="w-full h-6 rounded-[4px] bg-[var(--xs-input-bg)] border border-[var(--xs-border)] pl-6 pr-1.5 text-[11px] xs-text focus:outline-none focus:border-[var(--xs-accent)]"
          />
        </div>

        <Button
          size="xs"
          variant="ghost"
          disabled={loading || !activeSessionId}
          onClick={() =>
            activeSessionId &&
            !loading &&
            loadDir(
              activeSessionId,
              pendingPathRef.current || snapshot?.currentPath || pathInput || '.',
              pendingPushHistoryRef.current,
              true,
            )
          }
          title="刷新目录"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
        </Button>
        <Button size="xs" variant="ghost" onClick={uploadFiles} disabled={!viewReady} title="上传本地文件">
          <Upload className="w-3.5 h-3.5" style={{ color: 'var(--xs-accent)' }} />
          <span>上传</span>
        </Button>
        <Button
          size="xs"
          variant="ghost"
          disabled={!viewReady || !selectedEntry || selectedEntry.isDir}
          onClick={() => selectedEntry && snapshot && downloadFile(snapshot.sessionId, selectedEntry)}
          title="下载选中文件"
        >
          <Download className="w-3.5 h-3.5" />
          <span>下载</span>
        </Button>
        <Button
          size="xs"
          variant="ghost"
          disabled={!viewReady}
          onClick={() =>
            viewReady &&
            snapshot &&
            setDialog({
              sessionId: snapshot.sessionId,
              baseDir: snapshot.currentPath,
              mode: 'mkfile',
              title: '新建文件',
              label: '文件名称',
              targetPath: snapshot.currentPath,
              value: '',
            })
          }
          title="新建空白文件"
        >
          <FilePlus className="w-3.5 h-3.5" />
        </Button>
        <Button
          size="xs"
          variant="ghost"
          disabled={!viewReady}
          onClick={() =>
            viewReady &&
            snapshot &&
            setDialog({
              sessionId: snapshot.sessionId,
              baseDir: snapshot.currentPath,
              mode: 'mkdir',
              title: '新建目录',
              label: '目录名称',
              targetPath: snapshot.currentPath,
              value: '',
            })
          }
          title="新建文件夹"
        >
          <FolderPlus className="w-3.5 h-3.5" />
        </Button>
        <Button
          size="xs"
          variant="ghost"
          disabled={!viewReady || !selectedEntry}
          onClick={() =>
            viewReady &&
            selectedEntry &&
            snapshot &&
            setDeleteConfirm({
              sessionId: snapshot.sessionId,
              baseDir: snapshot.currentPath,
              hostTitle: activeTab?.title || snapshot.sessionId,
              entry: selectedEntry,
            })
          }
          title="删除选中项"
        >
          <Trash2 className="w-3.5 h-3.5" />
        </Button>
        <Button
          size="xs"
          variant="ghost"
          onClick={() => setShowHidden((v) => !v)}
          title={showHidden ? '隐藏 . 开头文件' : '显示隐藏文件'}
        >
          {showHidden ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
        </Button>
        <Button
          size="xs"
          variant="ghost"
          disabled={!viewReady}
          onClick={() => viewReady && snapshot && cdInTerminal(snapshot.sessionId, snapshot.currentPath)}
          title="在终端 cd 到当前目录"
        >
          <Terminal className="w-3.5 h-3.5" />
        </Button>
      </div>

      {/* File Explorer Table */}
      <div className="flex-1 overflow-y-auto">
        {!snapshot || snapshot.sessionId !== activeSessionId ? (
          <div className="py-8 text-center text-xs xs-text-muted">正在加载远程目录...</div>
        ) : snapshot.error ? (
          <div className="py-8 px-4 text-center text-xs" style={{ color: 'var(--xs-error)' }}>
            加载目录失败：{snapshot.error}
          </div>
        ) : (
          <table className="w-full text-xs border-collapse">
            <thead className="sticky top-0 xs-surf-sftp xs-text-sub text-[11px] border-b xs-border">
              <tr>
                <th
                  onClick={() => toggleSort('name')}
                  className="text-left font-medium py-1.5 px-3 cursor-pointer hover:text-[var(--xs-text)]"
                >
                  名称 {sortKey === 'name' ? (sortAsc ? '↑' : '↓') : ''}
                </th>
                <th
                  onClick={() => toggleSort('size')}
                  className="text-right font-medium py-1.5 px-3 w-24 cursor-pointer hover:text-[var(--xs-text)]"
                >
                  大小 {sortKey === 'size' ? (sortAsc ? '↑' : '↓') : ''}
                </th>
                <th className="text-left font-medium py-1.5 px-3 w-24 hidden md:table-cell">类型</th>
                <th className="text-left font-medium py-1.5 px-3 w-28">权限</th>
                <th
                  onClick={() => toggleSort('modTime')}
                  className="text-right font-medium py-1.5 px-3 w-36 cursor-pointer hover:text-[var(--xs-text)]"
                >
                  修改时间 {sortKey === 'modTime' ? (sortAsc ? '↑' : '↓') : ''}
                </th>
              </tr>
            </thead>
            <tbody className={loading ? 'opacity-50 pointer-events-none' : ''}>
              {visibleEntries.map((entry) => {
                const info = fileTypeInfo(entry)
                const isSelected = selectedPath === entry.path
                return (
                  <tr
                    key={entry.path}
                    onClick={() => {
                      if (!viewReady) return
                      setSelectedPath(entry.path)
                    }}
                    onDoubleClick={() => {
                      if (!viewReady) return
                      openEntry(snapshot.sessionId, entry)
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault()
                      if (!viewReady) return
                      setSelectedPath(entry.path)
                      setMenu({
                        sessionId: snapshot.sessionId,
                        baseDir: snapshot.currentPath,
                        hostTitle: activeTab?.title || snapshot.sessionId,
                        x: e.clientX,
                        y: e.clientY,
                        entry,
                      })
                    }}
                    className={`h-[30px] border-b xs-border cursor-pointer transition-colors ${
                      isSelected ? 'xs-selected' : 'xs-hover'
                    }`}
                  >
                    <td className="py-1 px-3">
                      <div className="flex items-center gap-2 min-w-0">
                        {info.icon}
                        <span className="truncate xs-text font-medium">{entry.name}</span>
                      </div>
                    </td>
                    <td className="py-1 px-3 text-right font-mono xs-text-sub">
                      {entry.isDir ? '-' : formatBytes(entry.size)}
                    </td>
                    <td className="py-1 px-3 xs-text-sub hidden md:table-cell">{info.label}</td>
                    <td className="py-1 px-3 font-mono text-[11px] xs-text-sub">{entry.mode || entry.permOct}</td>
                    <td className="py-1 px-3 text-right font-mono text-[11px] xs-text-muted">
                      {entry.modTime ? new Date(entry.modTime * 1000).toLocaleString() : '-'}
                    </td>
                  </tr>
                )
              })}
              {visibleEntries.length === 0 && !loading && (
                <tr>
                  <td colSpan={5} className="py-6 text-center xs-text-muted">
                    当前目录为空
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        )}
      </div>

      {/* Inline transfer progress strip */}
      {activeTransfers.length > 0 && (
        <div className="border-t xs-border px-3 py-1.5 space-y-1 xs-surf-statusbar max-h-24 overflow-y-auto shrink-0">
          {activeTransfers.map((t) => (
            <div key={t.taskId} className="flex items-center gap-2 text-[11px]">
              <span
                className="font-mono font-bold"
                style={{ color: t.direction === 'upload' ? 'var(--xs-accent)' : 'var(--xs-online)' }}
              >
                {t.direction === 'upload' ? '↑' : '↓'}
              </span>
              <span className="truncate max-w-[180px] xs-text">{t.fileName}</span>
              <div className="flex-1 h-1.5 bg-[var(--xs-track)] rounded-full overflow-hidden">
                <div
                  className="h-full transition-all"
                  style={{
                    width: `${Math.min(100, Math.max(0, t.percent || 0))}%`,
                    backgroundColor:
                      t.status === 'error'
                        ? 'var(--xs-error)'
                        : t.status === 'done'
                          ? 'var(--xs-online)'
                          : 'var(--xs-accent)',
                  }}
                />
              </div>
              <span className="font-mono xs-text-sub w-12 text-right">
                {t.status === 'done'
                  ? '完成'
                  : t.status === 'error'
                    ? '失败'
                    : t.status === 'cancelled'
                      ? '已取消'
                      : `${t.percent.toFixed(0)}%`}
              </span>
              {t.status === 'running' ? (
                <button
                  type="button"
                  onClick={() => AppAPI.SFTPCancelTransfer(t.taskId)}
                  style={{ color: 'var(--xs-error)' }}
                  className="cursor-pointer"
                  title="取消传输"
                >
                  <X className="w-3 h-3" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => dismissTransfer(t.taskId)}
                  className="xs-text-muted hover:text-[var(--xs-text)] cursor-pointer"
                  title="清除记录"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {menu && viewReady && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          items={entryMenu(menu.sessionId, menu.baseDir, menu.hostTitle, menu.entry)}
          onClose={() => setMenu(null)}
        />
      )}

      <Modal
        open={!!dialog}
        title={dialog?.title || ''}
        subtitle={dialog?.targetPath}
        widthClass="max-w-sm"
        onClose={submitting ? undefined : () => setDialog(null)}
        footer={
          <>
            {submitting ? (
              <span className="text-[11px] xs-text-muted mr-auto">正在提交远端操作，无法取消...</span>
            ) : (
              <Button variant="ghost" onClick={() => setDialog(null)}>
                取消
              </Button>
            )}
            <Button variant="primary" onClick={submitDialog} disabled={submitting || !viewReady}>
              {submitting ? '处理中...' : '确定'}
            </Button>
          </>
        }
      >
        {dialog && (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              submitDialog()
            }}
          >
            <Field label={dialog.label}>
              <TextInput
                autoFocus
                disabled={submitting}
                value={dialog.value}
                onChange={(e) => setDialog({ ...dialog, value: e.target.value })}
              />
            </Field>
          </form>
        )}
      </Modal>

      <Modal
        open={!!deleteConfirm}
        title="确认删除远程目标"
        widthClass="max-w-md"
        onClose={submitting ? undefined : () => setDeleteConfirm(null)}
        footer={
          <>
            {submitting ? (
              <span className="text-[11px] xs-text-muted mr-auto">正在执行远端永久删除，无法取消...</span>
            ) : (
              <Button variant="ghost" onClick={() => setDeleteConfirm(null)}>
                取消
              </Button>
            )}
            <Button variant="danger" onClick={executeDelete} disabled={submitting || !viewReady}>
              {submitting ? '删除中...' : deleteConfirm?.entry.isDir ? '确认永久删除目录' : '确认永久删除文件'}
            </Button>
          </>
        }
      >
        {deleteConfirm && (
          <div className="space-y-3 text-xs">
            {deleteConfirm.typeChangedNotice && (
              <div
                className="flex items-start gap-2.5 p-3 rounded-[5px] border font-medium"
                style={{ borderColor: 'var(--xs-warn)', backgroundColor: 'rgba(201,146,52,0.14)', color: 'var(--xs-text)' }}
              >
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" style={{ color: 'var(--xs-warn)' }} />
                <div>{deleteConfirm.typeChangedNotice}</div>
              </div>
            )}
            <div
              className="flex items-start gap-2.5 p-3 rounded-[5px] border"
              style={{ borderColor: 'var(--xs-error)', backgroundColor: 'rgba(198,92,99,0.08)' }}
            >
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" style={{ color: 'var(--xs-error)' }} />
              <div className="xs-text">
                此操作将从服务器 <strong>{deleteConfirm.hostTitle}</strong> 永久删除以下
                {deleteConfirm.entry.isDir ? '目录及其中全部内容（递归删除）' : '文件'}，无法撤销。
              </div>
            </div>
            <div
              className="p-2.5 rounded-[4px] bg-[var(--xs-code-bg)] border xs-border font-mono break-all"
              style={{ color: 'var(--xs-error)' }}
            >
              {deleteConfirm.entry.path}
            </div>
          </div>
        )}
      </Modal>
    </div>
  )
}
