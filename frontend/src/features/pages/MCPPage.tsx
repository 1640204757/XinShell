import React, { useEffect, useState } from 'react'
import { Bot, Copy, RefreshCw, ShieldCheck, Wrench } from 'lucide-react'
import { Button } from '../../components/ui/Button'
import { Checkbox, Field, Switch, TextInput } from '../../components/ui/Field'
import { AppAPI, errMsg, model } from '../../services/api'
import { useAppStore } from '../../store/useAppStore'

const builtinTools = [
  { name: 'list_hosts', mode: '只读', desc: '获取已保存的脱敏主机元数据（绝不暴露密码或私钥）' },
  { name: 'list_sessions', mode: '只读', desc: '查看当前活跃的终端会话列表' },
  { name: 'get_server_metrics', mode: '只读', desc: '采集指定 SSH 会话的实时 CPU、内存、磁盘、网速与进程' },
  { name: 'list_remote_dir', mode: '只读', desc: '通过 SFTP 列出远程目录内容' },
  { name: 'read_remote_file', mode: '只读', desc: '读取远程文本配置或日志文件（限制 2 MB 内）' },
  { name: 'exec_command', mode: '受控执行', desc: '在指定活跃 SSH 会话执行命令（需手动开启执行权限且自动拦截高危命令）' },
]

export const MCPPage: React.FC = () => {
  const { mcpStatus, setMCPStatus, refreshMCPStatus, toast } = useAppStore()
  const [enabled, setEnabled] = useState(false)
  const [port, setPort] = useState(18923)
  const [allowWriteExec, setAllowWriteExec] = useState(false)
  const [authToken, setAuthToken] = useState('')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    AppAPI.GetSettings().then((s) => {
      setEnabled(s.mcp.enabled)
      setPort(s.mcp.port || 18923)
      setAllowWriteExec(s.mcp.allowWriteExec)
      setAuthToken(s.mcp.authToken)
    })
    refreshMCPStatus()
  }, [refreshMCPStatus])

  const apply = async () => {
    setSaving(true)
    try {
      const status = await AppAPI.SaveMCPSettings(
        model.MCPSettings.createFrom({ enabled, port, allowWriteExec, authToken }),
      )
      setMCPStatus(status)
      toast(status.running ? `MCP 服务已启动 (${status.url})` : 'MCP 服务已停止', 'success')
    } catch (e) {
      toast(`MCP 配置应用失败: ${errMsg(e)}`, 'error')
      await refreshMCPStatus()
    } finally {
      setSaving(false)
    }
  }

  const effectivePort = mcpStatus?.port || port
  const effectiveToken = mcpStatus?.authToken || authToken
  const clientJson = JSON.stringify(
    {
      mcpServers: {
        xinshell: {
          url: `http://127.0.0.1:${effectivePort}/mcp`,
          headers: { Authorization: `Bearer ${effectiveToken}` },
        },
      },
    },
    null,
    2,
  )

  const copyConfig = async () => {
    try {
      await AppAPI.ClipboardSetText(clientJson)
      toast('已复制当前生效的 MCP 客户端配置', 'success')
    } catch {
      toast('复制失败，请手动选中复制', 'error')
    }
  }

  return (
    <div className="h-full flex min-h-0 overflow-hidden xs-panel">
      {/* Left: Configuration */}
      <div className="w-[420px] border-r xs-border xs-sidebar p-4 space-y-4 overflow-y-auto shrink-0">
        <div className="flex items-center justify-between pb-3 border-b xs-border">
          <div className="flex items-center gap-2">
            <Bot
              className="w-4 h-4"
              style={{ color: mcpStatus?.running ? 'var(--xs-online)' : 'var(--xs-text-sub)' }}
            />
            <div>
              <div className="text-[13px] font-semibold xs-text">内置本地 MCP 服务</div>
              <div className="text-[11px] font-mono xs-text-sub">
                {mcpStatus?.running ? mcpStatus.url : '未启动（仅绑定 127.0.0.1）'}
              </div>
            </div>
          </div>
          <Switch checked={enabled} onChange={setEnabled} />
        </div>

        <div className="grid grid-cols-3 gap-2.5">
          <Field label="监听端口">
            <TextInput
              type="number"
              value={port}
              onChange={(e) => setPort(parseInt(e.target.value, 10) || 18923)}
            />
          </Field>
          <div className="col-span-2">
            <Field label="Bearer Token">
              <TextInput value={authToken} onChange={(e) => setAuthToken(e.target.value)} />
            </Field>
          </div>
        </div>

        <div className="p-3 rounded-[5px] border xs-border bg-[var(--xs-input-bg)] space-y-2">
          <Checkbox
            checked={allowWriteExec}
            onChange={setAllowWriteExec}
            label="允许 AI 执行服务器命令 (exec_command)"
          />
          <div className="flex items-start gap-1.5 text-[11px] xs-text-sub pl-5 leading-relaxed">
            <ShieldCheck className="w-3.5 h-3.5 shrink-0 mt-0.5" style={{ color: 'var(--xs-online)' }} />
            <span>
              默认只读模式；严格校验本地 Origin 主机名与 Bearer Token，绝不向外部 AI 返回密码或私钥。开启执行权限后命令将以当前 SSH 登录账号权限运行，内置黑名单仅拦截常见高危格式，生产环境建议保持只读。
            </span>
          </div>
        </div>

        <Button variant="primary" size="md" className="w-full" onClick={apply} disabled={saving}>
          {saving ? '应用中...' : '保存并应用 MCP 配置'}
        </Button>

        <div className="space-y-1.5 pt-2 border-t xs-border">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium xs-text">客户端接入 JSON</span>
            <Button size="xs" variant="secondary" onClick={copyConfig}>
              <Copy className="w-3 h-3" />
              复制配置
            </Button>
          </div>
          <pre className="p-2.5 rounded-[4px] bg-[var(--xs-code-bg)] border xs-border text-[11px] font-mono xs-text overflow-x-auto select-text">
            {clientJson}
          </pre>
        </div>
      </div>

      {/* Right: Tools & Live Logs */}
      <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
        <div className="p-4 border-b xs-border space-y-2.5">
          <div className="flex items-center gap-1.5 text-xs font-semibold xs-text">
            <Wrench className="w-3.5 h-3.5" style={{ color: 'var(--xs-accent)' }} />
            已暴露 MCP 工具列表 ({builtinTools.length})
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
            {builtinTools.map((t) => (
              <div
                key={t.name}
                className="p-2.5 rounded-[5px] border xs-border bg-[var(--xs-input-bg)] space-y-1"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs font-semibold xs-text">{t.name}</span>
                  <span
                    className="text-[10px] px-1.5 py-0.5 rounded-[3px]"
                    style={{
                      backgroundColor: 'var(--xs-hover)',
                      color: t.mode === '只读' ? 'var(--xs-online)' : 'var(--xs-warn)',
                    }}
                  >
                    {t.mode}
                  </span>
                </div>
                <p className="text-[11px] xs-text-sub leading-relaxed">{t.desc}</p>
              </div>
            ))}
          </div>
        </div>

        <div className="flex-1 min-h-0 flex flex-col p-4 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold xs-text">最近调用日志</span>
            <Button size="xs" variant="ghost" onClick={refreshMCPStatus}>
              <RefreshCw className="w-3 h-3" />
              刷新
            </Button>
          </div>
          <div className="flex-1 overflow-y-auto rounded-[4px] bg-[var(--xs-code-bg)] border xs-border p-2.5 font-mono text-[11px] xs-text-sub space-y-1 select-text">
            {mcpStatus?.recentLogs && mcpStatus.recentLogs.length > 0 ? (
              mcpStatus.recentLogs.map((line, i) => <div key={i}>{line}</div>)
            ) : (
              <div className="xs-text-muted">暂无 MCP 调用记录</div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
