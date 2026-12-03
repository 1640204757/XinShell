import React, { useState } from 'react'
import { Plus, Trash2, Zap } from 'lucide-react'
import { Button } from '../../components/ui/Button'
import { Modal } from '../../components/ui/Modal'
import { Checkbox, Field, TextInput } from '../../components/ui/Field'
import { AppAPI, errMsg, model } from '../../services/api'
import { useAppStore } from '../../store/useAppStore'

export const QuickCommandBar: React.FC = () => {
  const {
    quickCommands,
    activeSessionId,
    splitSessionId,
    splitMode,
    focusedSessionId,
    tabs,
    refreshQuickCommands,
    toast,
  } = useAppStore()
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [command, setCommand] = useState('')
  const [autoEnter, setAutoEnter] = useState(true)

  const isSplitActive = splitMode !== 'none' && !!splitSessionId && splitSessionId !== activeSessionId
  const targetSessionId =
    isSplitActive && (focusedSessionId === activeSessionId || focusedSessionId === splitSessionId)
      ? focusedSessionId
      : activeSessionId
  const targetTab = tabs.find((t) => t.sessionId === targetSessionId)
  const canSend = !!targetTab && targetTab.status === 'connected'

  const sendCommand = async (qc: model.QuickCommand) => {
    if (!canSend || !targetTab) {
      toast('请先连接一个终端会话', 'info')
      return
    }
    try {
      await AppAPI.SendTerminalText(targetTab.sessionId, qc.autoEnter ? `${qc.command}\n` : qc.command)
    } catch (e) {
      toast(`发送失败: ${errMsg(e)}`, 'error')
    }
  }

  const addCommand = async () => {
    if (!name.trim() || !command.trim()) {
      toast('请填写命令名称和内容', 'error')
      return
    }
    try {
      await AppAPI.SaveQuickCommand(
        model.QuickCommand.createFrom({
          id: '',
          name: name.trim(),
          group: '常用',
          command: command.trim(),
          autoEnter,
        }),
      )
      await refreshQuickCommands()
      setName('')
      setCommand('')
      setOpen(false)
      toast('已保存快捷命令', 'success')
    } catch (e) {
      toast(`保存失败: ${errMsg(e)}`, 'error')
    }
  }

  const removeCommand = async (id: string) => {
    await AppAPI.DeleteQuickCommand(id).catch(() => {})
    await refreshQuickCommands()
  }

  return (
    <>
      <div className="flex items-center gap-1.5 flex-wrap shrink-0">
        <span className="flex items-center gap-1 text-[11px] font-semibold xs-text-sub shrink-0">
          <Zap className="w-3 h-3" style={{ color: 'var(--xs-accent)' }} />
          快捷命令
        </span>
        <span
          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[4px] border xs-border bg-[var(--xs-input-bg)] text-[11px] shrink-0 mr-1"
          title={targetTab ? `当前快捷命令将发送到 ${targetTab.title} (${targetTab.hostLabel})` : '当前无可用终端'}
        >
          <span
            className="w-1.5 h-1.5 rounded-full shrink-0"
            style={{ backgroundColor: canSend ? 'var(--xs-online)' : 'var(--xs-border-strong)' }}
          />
          <span className="xs-text-sub">目标:</span>
          <span className="font-medium xs-text max-w-[140px] truncate">
            {targetTab ? targetTab.title : '未连接'}
          </span>
        </span>
        {quickCommands.map((qc) => (
          <div
            key={qc.id}
            className="group flex items-center rounded-[4px] border xs-border bg-[var(--xs-input-bg)] xs-hover transition-colors shrink-0"
          >
            <button
              type="button"
              onClick={() => sendCommand(qc)}
              title={qc.command}
              className="px-2 py-0.5 text-[11px] font-medium xs-text cursor-pointer"
            >
              {qc.name}
            </button>
            <button
              type="button"
              onClick={() => removeCommand(qc.id)}
              title="删除此快捷命令"
              className="pr-1.5 xs-text-muted hover:text-[var(--xs-error)] opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
            >
              <Trash2 className="w-2.5 h-2.5" />
            </button>
          </div>
        ))}
        <Button size="xs" variant="ghost" onClick={() => setOpen(true)} title="新增快捷命令">
          <Plus className="w-3 h-3" />
          新增
        </Button>
      </div>

      <Modal
        open={open}
        title="新增快捷命令"
        widthClass="max-w-sm"
        onClose={() => setOpen(false)}
        footer={
          <>
            <Button variant="ghost" onClick={() => setOpen(false)}>
              取消
            </Button>
            <Button variant="primary" onClick={addCommand}>
              保存
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="命令名称">
            <TextInput
              autoFocus
              placeholder="如 查看 Nginx 日志"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </Field>
          <Field label="执行命令">
            <TextInput
              placeholder="tail -n 100 -f /var/log/nginx/error.log"
              value={command}
              onChange={(e) => setCommand(e.target.value)}
            />
          </Field>
          <Checkbox checked={autoEnter} onChange={setAutoEnter} label="点击后自动回车执行" />
        </div>
      </Modal>
    </>
  )
}
