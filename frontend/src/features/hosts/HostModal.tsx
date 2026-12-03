import React, { useEffect, useRef, useState } from 'react'
import { AlertCircle, CheckCircle2, FolderOpen, Play, PlugZap, RefreshCw } from 'lucide-react'
import { Modal } from '../../components/ui/Modal'
import { Button } from '../../components/ui/Button'
import { Checkbox, Field, PasswordInput, SelectInput, TextArea, TextInput } from '../../components/ui/Field'
import { AppAPI, errMsg, model } from '../../services/api'
import { useAppStore } from '../../store/useAppStore'

interface HostModalProps {
  open: boolean
  editingHost: model.HostConfig | null
  onClose: () => void
  onSavedAndConnect?: (host: model.HostConfig) => void
}

const emptyHost = (): model.HostConfig =>
  model.HostConfig.createFrom({
    id: '',
    name: '',
    group: '默认分组',
    protocol: 'ssh',
    host: '',
    port: 22,
    username: 'root',
    jumpHostId: '',
    authType: 'password',
    rememberPassword: true,
    password: '',
    hasSavedPassword: false,
    privateKeyPath: '',
    privateKeyContent: '',
    hasSavedPrivateKey: false,
    passphrase: '',
    hasSavedPassphrase: false,
    rdpWidth: 1440,
    rdpHeight: 900,
    rdpFullScreen: false,
    serialPort: '',
    baudRate: 115200,
    dataBits: 8,
    stopBits: 1,
    parity: 'none',
    notes: '',
    osHint: '',
    favorite: false,
    customBackground: '',
    lastConnectedAt: 0,
    createdAt: 0,
    updatedAt: 0,
  })

export const HostModal: React.FC<HostModalProps> = ({ open, editingHost, onClose, onSavedAndConnect }) => {
  const { hosts, refreshHosts, toast } = useAppStore()
  const [form, setForm] = useState<model.HostConfig>(emptyHost)
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<{ status: 'idle' | 'ok' | 'error'; message: string }>({
    status: 'idle',
    message: '',
  })
  const [serialPorts, setSerialPorts] = useState<string[]>([])
  const serialReqRef = useRef(0)
  const testSeqRef = useRef(0)

  const sshJumpCandidates = hosts.filter(
    (h) => h.protocol === 'ssh' && h.id !== form.id,
  )

  useEffect(() => {
    testSeqRef.current++
    setTesting(false)
    if (!open) return
    setTestResult({ status: 'idle', message: '' })
    if (editingHost) {
      setForm(
        model.HostConfig.createFrom({
          ...editingHost,
          password: '',
          privateKeyContent: '',
          passphrase: '',
        }),
      )
    } else {
      setForm(emptyHost())
    }
  }, [open, editingHost])

  const loadSerialPorts = async () => {
    const seq = ++serialReqRef.current
    try {
      const ports = await AppAPI.ListSerialPorts()
      if (seq !== serialReqRef.current) return
      setSerialPorts(ports || [])
      setForm((prev) => {
        if (prev.protocol === 'serial' && !prev.serialPort && ports && ports.length > 0) {
          return { ...prev, serialPort: ports[0] }
        }
        return prev
      })
    } catch (e) {
      if (seq === serialReqRef.current) toast(`扫描串口失败: ${errMsg(e)}`, 'error')
    }
  }

  useEffect(() => {
    if (open && form.protocol === 'serial') {
      loadSerialPorts()
    }
  }, [open, form.protocol])

  const patch = (partial: Partial<model.HostConfig>) => {
    setForm((prev) => ({ ...prev, ...partial }))
    if (
      'protocol' in partial ||
      'host' in partial ||
      'port' in partial ||
      'username' in partial ||
      'password' in partial ||
      'rememberPassword' in partial ||
      'authType' in partial ||
      'privateKeyPath' in partial ||
      'privateKeyContent' in partial ||
      'passphrase' in partial ||
      'jumpHostId' in partial
    ) {
      // Invalidate any in-flight TestHostConnection so delayed results from a previous target or credential mode never apply
      testSeqRef.current++
      setTesting(false)
      setTestResult({ status: 'idle', message: '' })
    }
  }

  const onProtocolChange = (protocol: string) => {
    if (protocol === 'ssh') {
      patch({
        protocol,
        port: form.port === 3389 || !form.port ? 22 : form.port,
        username: form.username === 'Administrator' ? 'root' : form.username,
      })
    } else if (protocol === 'rdp') {
      patch({
        protocol,
        port: form.port === 22 || !form.port ? 3389 : form.port,
        username: form.username === 'root' ? 'Administrator' : form.username,
        jumpHostId: '',
      })
    } else {
      patch({ protocol, baudRate: form.baudRate || 115200, jumpHostId: '' })
    }
  }

  const pickKeyFile = async () => {
    try {
      const p = await AppAPI.PickPrivateKeyFile()
      if (p) patch({ privateKeyPath: p })
    } catch (e) {
      toast(errMsg(e), 'error')
    }
  }

  const onTest = async () => {
    if (!form.host.trim()) {
      toast('请先填写主机地址', 'error')
      return
    }
    const seq = ++testSeqRef.current
    setTesting(true)
    setTestResult({ status: 'idle', message: '' })
    try {
      await AppAPI.TestHostConnection(model.HostConfig.createFrom(form))
      if (seq !== testSeqRef.current) return
      setTestResult({
        status: 'ok',
        message: '验证通过！主机可达且账号凭据有效，可直接点击「保存并连接」。',
      })
      toast('SSH 验证通过！', 'success')
    } catch (e) {
      if (seq !== testSeqRef.current) return
      const msg = errMsg(e)
      setTestResult({ status: 'error', message: msg })
      toast(`验证失败: ${msg}`, 'error')
    } finally {
      if (seq === testSeqRef.current) {
        setTesting(false)
      }
    }
  }

  const saveAndMaybeConnect = async (connectAfter: boolean) => {
    if (form.protocol !== 'serial' && !form.host.trim()) {
      toast('请填写服务器地址（IP 或域名）', 'error')
      return
    }
    if (form.protocol === 'serial' && !form.serialPort?.trim()) {
      toast('请选择或填写串口号（例如 COM3）', 'error')
      return
    }
    setSaving(true)
    try {
      const payload = form.protocol === 'ssh' ? form : { ...form, jumpHostId: '' }
      const saved = await AppAPI.SaveHost(model.HostConfig.createFrom(payload))
      await refreshHosts()
      toast(editingHost ? '已更新连接配置' : '已新增连接配置', 'success')
      onClose()
      if (connectAfter && onSavedAndConnect) {
        onSavedAndConnect(saved)
      }
    } catch (e) {
      toast(`保存失败: ${errMsg(e)}`, 'error')
    } finally {
      setSaving(false)
    }
  }

  const identityModified =
    !!editingHost &&
    (editingHost.host !== form.host ||
      editingHost.port !== form.port ||
      editingHost.username !== form.username ||
      editingHost.protocol !== form.protocol)

  return (
    <Modal
      open={open}
      title={editingHost ? `编辑连接 - ${editingHost.name}` : '新建连接'}
      subtitle="支持 SSH（含跳板机）/ Windows RDP / 串口，密码经 Windows DPAPI 加密存于本地"
      onClose={onClose}
      footer={
        <>
          {form.protocol === 'ssh' && (
            <Button variant="secondary" onClick={onTest} disabled={testing || saving} className="mr-auto">
              <PlugZap className="w-3.5 h-3.5" style={{ color: 'var(--xs-accent)' }} />
              {testing ? '验证中...' : '验证连接'}
            </Button>
          )}
          <Button variant="ghost" onClick={onClose}>
            取消
          </Button>
          <Button variant="secondary" onClick={() => saveAndMaybeConnect(false)} disabled={saving || testing}>
            {saving ? '保存中...' : '仅保存'}
          </Button>
          <Button variant="primary" onClick={() => saveAndMaybeConnect(true)} disabled={saving || testing}>
            <Play className="w-3.5 h-3.5" />
            保存并连接
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {testResult.status !== 'idle' && (
          <div
            className="flex items-start gap-2 rounded-[5px] border p-2.5 text-xs xs-text"
            style={
              testResult.status === 'ok'
                ? {
                    borderColor: 'var(--xs-online)',
                    backgroundColor: 'rgba(78, 156, 105, 0.10)',
                  }
                : {
                    borderColor: 'var(--xs-error)',
                    backgroundColor: 'rgba(198, 92, 99, 0.10)',
                  }
            }
          >
            {testResult.status === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" style={{ color: 'var(--xs-online)' }} />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" style={{ color: 'var(--xs-error)' }} />
            )}
            <span className="leading-relaxed break-all">{testResult.message}</span>
          </div>
        )}
        <div className="grid grid-cols-3 gap-3">
          <Field label="协议类型">
            <SelectInput value={form.protocol} onChange={(e) => onProtocolChange(e.target.value)}>
              <option value="ssh">SSH 终端 + SFTP</option>
              <option value="rdp">RDP 远程桌面</option>
              <option value="serial">Serial 串口调试</option>
            </SelectInput>
          </Field>
          <Field label="名称">
            <TextInput
              placeholder="如 生产-主库"
              value={form.name}
              onChange={(e) => patch({ name: e.target.value })}
            />
          </Field>
          <Field label="分组">
            <TextInput
              placeholder="默认分组"
              value={form.group}
              onChange={(e) => patch({ group: e.target.value })}
            />
          </Field>
        </div>

        {form.protocol !== 'serial' ? (
          <>
            <div className="grid grid-cols-4 gap-3">
              <div className="col-span-3">
                <Field label="主机地址 (IP / 域名)">
                  <TextInput
                    placeholder="192.168.1.100"
                    value={form.host}
                    onChange={(e) => patch({ host: e.target.value })}
                  />
                </Field>
              </div>
              <Field label="端口">
                <TextInput
                  type="number"
                  value={form.port}
                  onChange={(e) => {
                    const defaultPort = form.protocol === 'rdp' ? 3389 : 22
                    const n = parseInt(e.target.value, 10)
                    patch({ port: Number.isNaN(n) ? defaultPort : n })
                  }}
                />
              </Field>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <Field label="用户名">
                <TextInput
                  placeholder={form.protocol === 'rdp' ? 'Administrator' : 'root'}
                  value={form.username}
                  onChange={(e) => patch({ username: e.target.value })}
                />
              </Field>
              {form.protocol === 'ssh' && (
                <Field label="认证方式">
                  <SelectInput
                    value={form.authType}
                    onChange={(e) => patch({ authType: e.target.value })}
                  >
                    <option value="password">密码认证</option>
                    <option value="key">SSH 私钥认证</option>
                    <option value="keyboard-interactive">键盘交互 / 2FA 验证</option>
                  </SelectInput>
                </Field>
              )}
            </div>

            {form.protocol === 'ssh' && sshJumpCandidates.length > 0 && (
              <Field label="跳板机 / 堡垒机 (ProxyJump)" hint="可选，经指定公网 SSH 主机直连内网">
                <SelectInput
                  value={form.jumpHostId || ''}
                  onChange={(e) => patch({ jumpHostId: e.target.value })}
                >
                  <option value="">直连（不使用跳板机）</option>
                  {sshJumpCandidates.map((h) => (
                    <option key={h.id} value={h.id}>
                      {h.name} ({h.username}@{h.host}:{h.port})
                    </option>
                  ))}
                </SelectInput>
              </Field>
            )}

            {(form.protocol === 'rdp' || form.authType === 'password') && (
              <div className="space-y-2 rounded-[5px] border xs-border bg-[var(--xs-input-bg)] p-3">
                <Field
                  label="登录密码"
                  hint={
                    identityModified
                      ? '已更改主机/用户名，需重新输入密码'
                      : form.hasSavedPassword
                        ? '已加密保存（留空则保持不变）'
                        : '不填或取消记住将在连接时询问'
                  }
                >
                  <PasswordInput
                    placeholder={
                      !identityModified && form.hasSavedPassword ? '••••••••（已加密保存）' : '输入密码'
                    }
                    value={form.password || ''}
                    onChange={(e) => patch({ password: e.target.value })}
                  />
                </Field>
                <Checkbox
                  checked={form.rememberPassword}
                  onChange={(v) => patch({ rememberPassword: v })}
                  label={
                    form.protocol === 'rdp'
                      ? '记住密码（本机 DPAPI 加密保存，启动 RDP 时同步写入 Windows 凭据管理器 TERMSRV 条目；取消仅清除 XinShell 内保存的副本）'
                      : '记住密码（本机 Windows DPAPI 加密存储，取消则清除已存密码）'
                  }
                />
              </div>
            )}

            {form.protocol === 'ssh' && form.authType === 'key' && (
              <div className="space-y-2.5 rounded-[5px] border xs-border bg-[var(--xs-input-bg)] p-3">
                <Field label="私钥文件路径（支持 OpenSSH / PEM）">
                  <div className="flex gap-2">
                    <TextInput
                      placeholder="例如 C:\Users\...\id_ed25519"
                      value={form.privateKeyPath || ''}
                      onChange={(e) => patch({ privateKeyPath: e.target.value })}
                    />
                    <Button onClick={pickKeyFile} title="浏览文件">
                      <FolderOpen className="w-3.5 h-3.5" />
                      浏览
                    </Button>
                  </div>
                </Field>
                <Field
                  label="或直接粘贴私钥内容"
                  hint={form.hasSavedPrivateKey ? '已加密保存（留空则保持原私钥）' : '可选'}
                >
                  <TextArea
                    rows={3}
                    placeholder="-----BEGIN OPENSSH PRIVATE KEY-----"
                    value={form.privateKeyContent || ''}
                    onChange={(e) => patch({ privateKeyContent: e.target.value })}
                  />
                </Field>
                <Field
                  label="私钥密码短语 (Passphrase)"
                  hint={form.hasSavedPassphrase ? '已加密保存' : '若私钥未加密可留空'}
                >
                  <PasswordInput
                    placeholder={form.hasSavedPassphrase ? '••••••••（已加密保存）' : '可选'}
                    value={form.passphrase || ''}
                    onChange={(e) => patch({ passphrase: e.target.value })}
                  />
                </Field>
                <Checkbox
                  checked={form.rememberPassword}
                  onChange={(v) => patch({ rememberPassword: v })}
                  label="记住私钥密码短语"
                />
              </div>
            )}

            {form.protocol === 'ssh' && form.authType === 'keyboard-interactive' && (
              <p className="text-xs xs-text-sub rounded-[5px] border xs-border bg-[var(--xs-input-bg)] p-2.5">
                连接时会自动弹出交互验证框，适用于 PAM 验证、动态口令（OTP / Google Authenticator）或堡垒机二次验证。
              </p>
            )}

            {form.protocol === 'rdp' && (
              <div className="grid grid-cols-3 gap-3 items-end">
                <Field label="窗口宽度">
                  <TextInput
                    type="number"
                    disabled={form.rdpFullScreen}
                    value={form.rdpWidth || 1440}
                    onChange={(e) => patch({ rdpWidth: parseInt(e.target.value, 10) || 1440 })}
                  />
                </Field>
                <Field label="窗口高度">
                  <TextInput
                    type="number"
                    disabled={form.rdpFullScreen}
                    value={form.rdpHeight || 900}
                    onChange={(e) => patch({ rdpHeight: parseInt(e.target.value, 10) || 900 })}
                  />
                </Field>
                <div className="pb-1.5">
                  <Checkbox
                    checked={!!form.rdpFullScreen}
                    onChange={(v) => patch({ rdpFullScreen: v })}
                    label="全屏启动"
                  />
                </div>
              </div>
            )}
          </>
        ) : (
          <div className="space-y-3 rounded-[5px] border xs-border bg-[var(--xs-input-bg)] p-3">
            <div className="grid grid-cols-2 gap-3">
              <Field label="串口端口">
                <div className="flex gap-1.5">
                  <TextInput
                    list="serial-port-options"
                    placeholder="COM3"
                    value={form.serialPort || ''}
                    onChange={(e) => patch({ serialPort: e.target.value })}
                  />
                  <datalist id="serial-port-options">
                    {serialPorts.map((p) => (
                      <option key={p} value={p} />
                    ))}
                  </datalist>
                  <Button onClick={loadSerialPorts} title="刷新串口">
                    <RefreshCw className="w-3.5 h-3.5" />
                  </Button>
                </div>
              </Field>
              <Field label="波特率 (BaudRate)">
                <SelectInput
                  value={form.baudRate || 115200}
                  onChange={(e) => patch({ baudRate: parseInt(e.target.value, 10) })}
                >
                  {[9600, 19200, 38400, 57600, 115200, 230400, 460800, 921600].map((b) => (
                    <option key={b} value={b}>
                      {b}
                    </option>
                  ))}
                </SelectInput>
              </Field>
            </div>
            <div className="grid grid-cols-3 gap-3">
              <Field label="数据位">
                <SelectInput
                  value={form.dataBits || 8}
                  onChange={(e) => patch({ dataBits: parseInt(e.target.value, 10) })}
                >
                  <option value={8}>8</option>
                  <option value={7}>7</option>
                </SelectInput>
              </Field>
              <Field label="停止位">
                <SelectInput
                  value={form.stopBits || 1}
                  onChange={(e) => patch({ stopBits: parseInt(e.target.value, 10) })}
                >
                  <option value={1}>1</option>
                  <option value={2}>2</option>
                </SelectInput>
              </Field>
              <Field label="校验位">
                <SelectInput
                  value={form.parity || 'none'}
                  onChange={(e) => patch({ parity: e.target.value })}
                >
                  <option value="none">None</option>
                  <option value="odd">Odd</option>
                  <option value="even">Even</option>
                </SelectInput>
              </Field>
            </div>
          </div>
        )}

        <div className="grid grid-cols-3 gap-3">
          <Field label="系统图标标识">
            <SelectInput value={form.osHint || ''} onChange={(e) => patch({ osHint: e.target.value })}>
              <option value="">自动检测</option>
              <option value="debian">Debian</option>
              <option value="ubuntu">Ubuntu</option>
              <option value="centos">CentOS / RHEL</option>
              <option value="rocky">Rocky / AlmaLinux</option>
              <option value="alpine">Alpine Linux</option>
              <option value="windows">Windows</option>
              <option value="linux">通用 Linux</option>
            </SelectInput>
          </Field>
          <div className="col-span-2">
            <Field label="备注">
              <TextInput
                placeholder="可选，记录用途或环境说明"
                value={form.notes || ''}
                onChange={(e) => patch({ notes: e.target.value })}
              />
            </Field>
          </div>
        </div>
      </div>
    </Modal>
  )
}
