import React, { useCallback, useEffect, useRef, useState } from 'react'
import { EditorView, basicSetup } from 'codemirror'
import { Compartment, EditorState, Extension } from '@codemirror/state'
import { oneDark } from '@codemirror/theme-one-dark'
import { AlertTriangle, Save } from 'lucide-react'
import { Modal } from '../../components/ui/Modal'
import { Button } from '../../components/ui/Button'
import { AppAPI, errMsg } from '../../services/api'
import { useAppStore } from '../../store/useAppStore'
import { resolveThemeId, THEMES } from '../../theme/themes'

type LineEndingKind = 'lf' | 'crlf' | 'mixed'

function detectLineEndings(content: string): { kind: LineEndingKind; preferCRLF: boolean } {
  let crlfCount = 0
  let lfOnlyCount = 0
  for (let i = 0; i < content.length; i++) {
    if (content[i] === '\n') {
      if (i > 0 && content[i - 1] === '\r') crlfCount++
      else lfOnlyCount++
    }
  }
  if (crlfCount > 0 && lfOnlyCount > 0) {
    return { kind: 'mixed', preferCRLF: crlfCount >= lfOnlyCount }
  }
  if (crlfCount > 0) {
    return { kind: 'crlf', preferCRLF: true }
  }
  return { kind: 'lf', preferCRLF: false }
}

function serializeWithLineEnding(docText: string, useCRLF: boolean): string {
  if (!useCRLF) return docText
  return docText.replace(/\r?\n/g, '\r\n')
}

function buildEditorTheme(isDark: boolean, panelBg: string, fontFamily: string): Extension {
  const base = EditorView.theme({
    '&': {
      height: '62vh',
      fontSize: '13px',
      backgroundColor: isDark ? '#1E1F22' : panelBg,
    },
    '.cm-scroller': {
      overflow: 'auto',
      fontFamily: fontFamily || "'JetBrains Mono', 'Cascadia Code', Consolas, monospace",
    },
  })
  return isDark ? [base, oneDark] : base
}

export const RemoteEditorModal: React.FC = () => {
  const { editorTarget, setEditorTarget, setEditorDirty, appearance, toast } = useAppStore()
  const hostRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)
  const readOnlyCompRef = useRef<Compartment>(new Compartment())
  const themeCompRef = useRef<Compartment>(new Compartment())
  const savingRef = useRef(false)
  const hasEditedRef = useRef(false)
  const lineEndingRef = useRef<{ kind: LineEndingKind; preferCRLF: boolean }>({
    kind: 'lf',
    preferCRLF: false,
  })

  const [saving, setSaving] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const [conflictMsg, setConflictMsg] = useState('')
  const [lineEndingKind, setLineEndingKind] = useState<LineEndingKind>('lf')

  const themeMeta = THEMES[resolveThemeId(appearance.theme)]

  // Lock editor to read-only while save RPC is in flight so trailing keystrokes can never be silently lost
  const setEditorReadOnly = useCallback((ro: boolean) => {
    const view = viewRef.current
    if (!view) return
    view.dispatch({
      effects: readOnlyCompRef.current.reconfigure([
        EditorState.readOnly.of(ro),
        EditorView.editable.of(!ro),
      ]),
    })
  }, [])

  // Mount / recreate EditorView ONLY when opening a different file — never on theme or font changes!
  useEffect(() => {
    setDirty(false)
    setEditorDirty(false)
    setConfirmDiscard(false)
    setConflictMsg('')
    hasEditedRef.current = false

    if (!editorTarget || !hostRef.current) return

    const detected = detectLineEndings(editorTarget.content)
    lineEndingRef.current = detected
    setLineEndingKind(detected.kind)

    const initialNormalized = editorTarget.content.replace(/\r\n/g, '\n')
    const curAppearance = useAppStore.getState().appearance
    const curMeta = THEMES[resolveThemeId(curAppearance.theme)]

    const extensions = [
      basicSetup,
      readOnlyCompRef.current.of([EditorState.readOnly.of(false), EditorView.editable.of(true)]),
      themeCompRef.current.of(
        buildEditorTheme(curMeta.isDark, curMeta.panel, curAppearance.terminalFontFamily || ''),
      ),
      EditorView.updateListener.of((u) => {
        if (u.docChanged) {
          const isModified = u.state.doc.toString() !== initialNormalized
          hasEditedRef.current = isModified
          setDirty(isModified)
          setEditorDirty(isModified)
          if (!isModified) setConfirmDiscard(false)
        }
      }),
    ]

    const state = EditorState.create({
      doc: editorTarget.content,
      extensions,
    })
    const view = new EditorView({ state, parent: hostRef.current })
    viewRef.current = view

    return () => {
      view.destroy()
      viewRef.current = null
    }
  }, [editorTarget])

  // Reconfigure theme & font in-place via Compartment so OS light/dark switching preserves unsaved drafts, undo stack, and cursor!
  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    view.dispatch({
      effects: themeCompRef.current.reconfigure(
        buildEditorTheme(themeMeta.isDark, themeMeta.panel, appearance.terminalFontFamily || ''),
      ),
    })
  }, [themeMeta.id, themeMeta.isDark, themeMeta.panel, appearance.terminalFontFamily])

  const save = useCallback(
    async (forceOverwrite = false) => {
      if (!editorTarget || !viewRef.current || savingRef.current) return

      // If user never edited the document (including mixed CRLF/LF files), skip remote write completely
      if (!forceOverwrite && !hasEditedRef.current) {
        toast('文件内容未变化，无需写回服务器', 'info')
        setDirty(false)
        setConfirmDiscard(false)
        setEditorTarget(null)
        return
      }

      const serialized = hasEditedRef.current
        ? serializeWithLineEnding(viewRef.current.state.doc.toString(), lineEndingRef.current.preferCRLF)
        : editorTarget.content

      if (!forceOverwrite && serialized === editorTarget.content) {
        toast('文件内容未变化，无需写回服务器', 'info')
        setDirty(false)
        setConfirmDiscard(false)
        setEditorTarget(null)
        return
      }

      savingRef.current = true
      setSaving(true)
      setConflictMsg('')
      setEditorReadOnly(true)
      try {
        await AppAPI.SFTPWriteTextFileChecked(
          editorTarget.sessionId,
          editorTarget.remotePath,
          serialized,
          editorTarget.sha256,
          forceOverwrite,
        )
        toast(`已保存 ${editorTarget.remotePath}`, 'success')
        hasEditedRef.current = false
        setDirty(false)
        setConfirmDiscard(false)
        setEditorTarget(null)
      } catch (e) {
        const msg = errMsg(e)
        if (msg.includes('CONFLICT:')) {
          setConflictMsg(msg.replace('CONFLICT:', '').trim())
        } else {
          toast(`保存失败: ${msg}`, 'error')
        }
      } finally {
        savingRef.current = false
        setSaving(false)
        setEditorReadOnly(false)
      }
    },
    [editorTarget, setEditorReadOnly, setEditorTarget, toast],
  )

  // Ordinary close (Esc, backdrop click, X button) NEVER silently discards a dirty draft.
  // Only the explicit "确认放弃修改" button calls forceDiscardClose().
  const requestClose = useCallback(() => {
    if (savingRef.current) return
    if (dirty) {
      setConfirmDiscard(true)
      return
    }
    setConfirmDiscard(false)
    setConflictMsg('')
    hasEditedRef.current = false
    setDirty(false)
    setEditorDirty(false)
    setEditorTarget(null)
  }, [dirty, setEditorDirty, setEditorTarget])

  const forceDiscardClose = useCallback(() => {
    if (savingRef.current) return
    setConfirmDiscard(false)
    setConflictMsg('')
    hasEditedRef.current = false
    setDirty(false)
    setEditorDirty(false)
    setEditorTarget(null)
  }, [setEditorDirty, setEditorTarget])

  useEffect(() => {
    if (!editorTarget) return
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault()
        save(false)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [editorTarget, save])

  const lineEndingLabel =
    lineEndingKind === 'mixed'
      ? `混合换行${dirty ? `（保存将统一为 ${lineEndingRef.current.preferCRLF ? 'CRLF' : 'LF'}）` : ''}`
      : lineEndingKind.toUpperCase()

  return (
    <Modal
      open={!!editorTarget}
      title={`远程文件编辑${dirty ? ' *' : ''}`}
      subtitle={editorTarget?.remotePath}
      widthClass="max-w-4xl"
      onClose={requestClose}
      footer={
        <>
          <span className="text-[11px] xs-text-muted mr-auto">
            {saving
              ? '正在写入服务器（编辑区已临时锁定只读以防漏稿）...'
              : `${lineEndingLabel} · ${dirty ? '有未保存的改动 · Ctrl+S 保存' : '支持 Ctrl+S 快捷保存回服务器'}`}
          </span>
          <Button variant="ghost" onClick={requestClose} disabled={saving || confirmDiscard}>
            取消
          </Button>
          <Button variant="primary" onClick={() => save(false)} disabled={saving}>
            <Save className="w-3.5 h-3.5" />
            {saving ? '写入中...' : '保存到服务器'}
          </Button>
        </>
      }
    >
      <div className="space-y-2.5">
        {confirmDiscard && (
          <div
            className="flex items-center justify-between gap-2 px-3 py-2 rounded-[5px] border text-xs xs-text"
            style={{ borderColor: 'var(--xs-warn)', backgroundColor: 'rgba(201, 146, 52, 0.12)' }}
          >
            <span className="inline-flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4 shrink-0" style={{ color: 'var(--xs-warn)' }} />
              当前文件有未保存的修改；请点击「确认放弃修改」丢弃草稿，或继续编辑后保存。
            </span>
            <div className="flex items-center gap-1.5 shrink-0">
              <Button size="xs" variant="ghost" onClick={() => setConfirmDiscard(false)}>
                继续编辑
              </Button>
              <Button size="xs" variant="danger" onClick={forceDiscardClose} disabled={saving}>
                确认放弃修改
              </Button>
            </div>
          </div>
        )}

        {conflictMsg && (
          <div
            className="flex items-center justify-between gap-2 px-3 py-2 rounded-[5px] border text-xs xs-text"
            style={{ borderColor: 'var(--xs-error)', backgroundColor: 'rgba(198, 83, 91, 0.12)' }}
          >
            <span className="inline-flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4 shrink-0" style={{ color: 'var(--xs-error)' }} />
              {conflictMsg}
            </span>
            <div className="flex items-center gap-1.5 shrink-0">
              <Button size="xs" variant="ghost" onClick={() => setConflictMsg('')}>
                取消
              </Button>
              <Button size="xs" variant="danger" onClick={() => save(true)} disabled={saving}>
                仍要强制覆盖
              </Button>
            </div>
          </div>
        )}

        <div
          ref={hostRef}
          className={`rounded-[5px] overflow-hidden border xs-border transition-opacity ${saving ? 'opacity-75' : ''}`}
        />
      </div>
    </Modal>
  )
}
