import React, { useEffect, useState } from 'react'
import { Edit3, Monitor, Play, Plus, RefreshCw, Usb } from 'lucide-react'
import { Button } from '../../components/ui/Button'
import { HostModal } from '../hosts/HostModal'
import { AppAPI, errMsg, model } from '../../services/api'
import { useAppStore } from '../../store/useAppStore'

interface RDPSerialPageProps {
  mode: 'rdp' | 'serial'
  onConnectHost: (host: model.HostConfig) => void
}

export const RDPSerialPage: React.FC<RDPSerialPageProps> = ({ mode, onConnectHost }) => {
  const { hosts, connectingHostIds, refreshHosts, toast } = useAppStore()
  const [modalOpen, setModalOpen] = useState(false)
  const [editing, setEditing] = useState<model.HostConfig | null>(null)
  const [ports, setPorts] = useState<string[]>([])
  const [scanning, setScanning] = useState(false)

  const filtered = hosts.filter((h) => h.protocol === mode)

  const scanPorts = async () => {
    setScanning(true)
    try {
      const list = await AppAPI.ListSerialPorts()
      setPorts(list || [])
    } catch (e) {
      toast(`扫描串口失败: ${errMsg(e)}`, 'error')
    } finally {
      setScanning(false)
    }
  }

  useEffect(() => {
    if (mode === 'serial') scanPorts()
  }, [mode])

  const quickOpenPort = async (portName: string) => {
    const existing = hosts.find(
      (h) =>
        h.protocol === 'serial' &&
        (h.serialPort || '').toUpperCase() === portName.toUpperCase() &&
        (h.baudRate || 115200) === 115200 &&
        (h.dataBits || 8) === 8 &&
        (h.stopBits || 1) === 1 &&
        (h.parity || 'none') === 'none',
    )
    if (existing) {
      onConnectHost(existing)
      return
    }
    try {
      const saved = await AppAPI.SaveHost(
        model.HostConfig.createFrom({
          id: '',
          name: `串口 ${portName}`,
          group: '串口设备',
          protocol: 'serial',
          serialPort: portName,
          baudRate: 115200,
          dataBits: 8,
          stopBits: 1,
          parity: 'none',
        }),
      )
      await refreshHosts()
      onConnectHost(saved)
    } catch (e) {
      toast(errMsg(e), 'error')
    }
  }

  return (
    <div className="h-full flex flex-col overflow-hidden xs-panel">
      <div className="h-[42px] px-4 border-b xs-border flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2">
          {mode === 'rdp' ? (
            <Monitor className="w-4 h-4" style={{ color: 'var(--xs-accent)' }} />
          ) : (
            <Usb className="w-4 h-4" style={{ color: 'var(--xs-accent)' }} />
          )}
          <span className="text-[13px] font-semibold xs-text">
            {mode === 'rdp' ? 'Windows 远程桌面 (RDP)' : '本地串口调试 (Serial / COM)'}
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          {mode === 'serial' && (
            <Button size="xs" variant="secondary" onClick={scanPorts} disabled={scanning}>
              <RefreshCw className={`w-3.5 h-3.5 ${scanning ? 'animate-spin' : ''}`} />
              扫描本机 COM 口
            </Button>
          )}
          <Button
            size="xs"
            variant="primary"
            onClick={() => {
              setEditing(
                model.HostConfig.createFrom({
                  id: '',
                  name: '',
                  group: mode === 'rdp' ? 'Windows 桌面' : '串口设备',
                  protocol: mode,
                  port: mode === 'rdp' ? 3389 : 0,
                  username: mode === 'rdp' ? 'Administrator' : '',
                  baudRate: 115200,
                  dataBits: 8,
                  stopBits: 1,
                  parity: 'none',
                  rememberPassword: true,
                }),
              )
              setModalOpen(true)
            }}
          >
            <Plus className="w-3.5 h-3.5" />
            {mode === 'rdp' ? '新建 RDP 连接' : '新建串口配置'}
          </Button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {mode === 'serial' && (
          <div className="p-3 rounded-[5px] border xs-border xs-sidebar space-y-2">
            <div className="text-xs font-medium xs-text">检测到的本机可用串口 ({ports.length})</div>
            {ports.length === 0 ? (
              <p className="text-xs xs-text-muted">未检测到活跃 COM 端口（插入 USB 转串口设备后点击右上角重新扫描）。</p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {ports.map((p) => (
                  <Button key={p} size="sm" variant="secondary" onClick={() => quickOpenPort(p)}>
                    <Usb className="w-3.5 h-3.5" style={{ color: 'var(--xs-accent)' }} />
                    {p}（115200 快速打开）
                  </Button>
                ))}
              </div>
            )}
          </div>
        )}

        {filtered.length === 0 ? (
          <div className="py-12 text-center text-xs xs-text-muted border border-dashed xs-border rounded-[5px]">
            {mode === 'rdp'
              ? '还没有配置 RDP 主机。点击右上角新建后，将安全写入系统凭据并一键拉起原生 mstsc.exe。'
              : '还没有保存的串口配置。'}
          </div>
        ) : (
          <div className="border xs-border rounded-[5px] overflow-hidden bg-[var(--xs-input-bg)]">
            <table className="w-full text-xs border-collapse">
              <thead className="border-b xs-border xs-sidebar xs-text-sub text-[11px]">
                <tr>
                  <th className="text-left font-medium py-1.5 px-3">名称</th>
                  <th className="text-left font-medium py-1.5 px-3">
                    {mode === 'rdp' ? '地址与账号' : '端口与波特率'}
                  </th>
                  <th className="text-left font-medium py-1.5 px-3 w-36">
                    {mode === 'rdp' ? '显示设置' : '帧格式'}
                  </th>
                  <th className="text-right font-medium py-1.5 px-3 w-36">操作</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((h) => (
                  <tr key={h.id} className="h-[34px] border-b xs-border last:border-b-0 xs-hover">
                    <td className="px-3 font-semibold xs-text">{h.name}</td>
                    <td className="px-3 font-mono xs-text-sub">
                      {mode === 'rdp'
                        ? `${h.username}@${h.host}:${h.port}`
                        : `${h.serialPort} @ ${h.baudRate} bps`}
                    </td>
                    <td className="px-3 font-mono text-[11px] xs-text-sub">
                      {mode === 'rdp'
                        ? h.rdpFullScreen
                          ? '全屏'
                          : `${h.rdpWidth || 1440}×${h.rdpHeight || 900}`
                        : `${h.dataBits || 8}-${(h.parity || 'none')[0].toUpperCase()}-${h.stopBits || 1}`}
                    </td>
                    <td className="px-3 text-right">
                      <div className="inline-flex items-center gap-1">
                        <Button
                          size="xs"
                          variant="primary"
                          disabled={!!connectingHostIds[h.id]}
                          onClick={() => onConnectHost(h)}
                        >
                          <Play className="w-3 h-3" />
                          {mode === 'rdp' ? '启动桌面' : '打开串口'}
                        </Button>
                        <Button
                          size="xs"
                          variant="ghost"
                          onClick={() => {
                            setEditing(h)
                            setModalOpen(true)
                          }}
                        >
                          <Edit3 className="w-3 h-3" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <HostModal
        open={modalOpen}
        editingHost={editing}
        onClose={() => setModalOpen(false)}
        onSavedAndConnect={onConnectHost}
      />
    </div>
  )
}
