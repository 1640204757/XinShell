import React, { useEffect, useRef, useState } from 'react'
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Image as ImageIcon,
  Info,
  Monitor,
  Moon,
  Palette,
  RotateCcw,
  Shield,
  Sliders,
  Sun,
  Terminal,
  Trash2,
  Upload,
  Zap,
} from 'lucide-react'
import { Button } from '../../components/ui/Button'
import appIcon from '../../assets/appicon.png'
import { Field, SelectInput, Switch, TextInput } from '../../components/ui/Field'
import { BackgroundStage } from '../../components/ui/BackgroundStage'
import { QuickCommandBar } from '../commands/QuickCommandBar'
import { AppAPI, errMsg, model } from '../../services/api'
import { defaultAppearance, useAppStore } from '../../store/useAppStore'
import { resolveThemeId, THEME_LIST, THEMES } from '../../theme/themes'

type SettingsTab = 'theme' | 'background' | 'terminal' | 'commands' | 'security' | 'about'

const settingsNav: {
  id: SettingsTab
  label: string
  icon: React.FC<{ className?: string; style?: React.CSSProperties }>
}[] = [
  { id: 'theme', label: '外观与主题', icon: Palette },
  { id: 'background', label: '自定义背景', icon: ImageIcon },
  { id: 'terminal', label: '终端与布局', icon: Terminal },
  { id: 'commands', label: '快捷命令', icon: Zap },
  { id: 'security', label: '主机指纹安全', icon: Shield },
  { id: 'about', label: '关于 XinShell', icon: Info },
]

const accentPresets = [
  { name: '经典蓝', hex: '#4F7CAC' },
  { name: '晴空蓝', hex: '#3B82F6' },
  { name: '森青绿', hex: '#3D9960' },
  { name: '石墨灰', hex: '#64748B' },
  { name: '暖琥珀', hex: '#C99234' },
  { name: '绛红', hex: '#C6535B' },
]

const regionLabels: { key: keyof model.PanelOpacities; label: string }[] = [
  { key: 'titleBar', label: '顶部标题栏底色' },
  { key: 'navRail', label: '左侧导航栏底色' },
  { key: 'hostList', label: '主机列表区底色' },
  { key: 'monitor', label: '实时监控区底色' },
  { key: 'terminal', label: '终端画布底色（默认 0% 保持清晰）' },
  { key: 'sftp', label: 'SFTP 与页面区底色' },
  { key: 'statusBar', label: '底部状态栏底色' },
]

export const SettingsPage: React.FC = () => {
  const { appearance, setAppearance, hosts, quickCommands, toast } = useAppStore()
  const [section, setSection] = useState<SettingsTab>('theme')
  const [knownHosts, setKnownHosts] = useState<model.KnownHost[]>([])
  const [configDir, setConfigDir] = useState('')
  const [showAdvancedBg, setShowAdvancedBg] = useState(false)
  const saveTimerRef = useRef<number | null>(null)
  const pendingSaveRef = useRef<model.AppearanceSettings | null>(null)
  const saveSeqRef = useRef(0)

  const activeThemeId = resolveThemeId(appearance.theme)
  const activeMeta = THEMES[activeThemeId]
  const panelOps = appearance.panelOpacities || defaultAppearance.panelOpacities!

  useEffect(() => {
    if (section === 'security' || section === 'about') {
      AppAPI.ListKnownHosts().then((list) => setKnownHosts(list || [])).catch(() => {})
    }
    if (section === 'about') {
      AppAPI.GetConfigDir().then(setConfigDir).catch(() => {})
    }
  }, [section])

  // Flush any pending debounced appearance change before unmounting so switching pages never loses the last slider drag
  useEffect(() => {
    return () => {
      if (saveTimerRef.current) {
        window.clearTimeout(saveTimerRef.current)
        saveTimerRef.current = null
      }
      if (pendingSaveRef.current) {
        const toFlush = pendingSaveRef.current
        pendingSaveRef.current = null
        AppAPI.SaveAppearance(toFlush).catch(() => {})
      }
    }
  }, [])

  const persistAppearance = (next: Partial<model.AppearanceSettings>, immediate = false) => {
    const normalized = model.AppearanceSettings.createFrom(next)
    setAppearance(normalized)
    const seq = ++saveSeqRef.current
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current)
      saveTimerRef.current = null
    }
    pendingSaveRef.current = normalized
    const run = async () => {
      pendingSaveRef.current = null
      try {
        const saved = await AppAPI.SaveAppearance(normalized)
        if (seq === saveSeqRef.current) {
          setAppearance(saved)
        }
      } catch (e) {
        if (seq === saveSeqRef.current) {
          toast(`保存外观设置失败: ${errMsg(e)}`, 'error')
        }
      }
    }
    if (immediate) {
      run()
    } else {
      saveTimerRef.current = window.setTimeout(run, 160)
    }
  }

  const updateAppearance = (partial: Partial<model.AppearanceSettings>, immediate = false) => {
    const current = useAppStore.getState().appearance
    persistAppearance({ ...current, ...partial }, immediate)
  }

  // Master panel opacity slider synced naturally across chrome/sidebars while preserving terminal clarity
  const updateMasterPanelOpacity = (val: number) => {
    const current = useAppStore.getState().appearance
    const curOps = current.panelOpacities || defaultAppearance.panelOpacities!
    const clamp = (n: number) => Math.max(0.1, Math.min(1, Number(n.toFixed(2))))
    persistAppearance(
      {
        ...current,
        panelOpacity: val,
        panelOpacities: {
          ...curOps,
          titleBar: clamp(val + 0.08),
          navRail: clamp(val + 0.08),
          hostList: clamp(val + 0.02),
          monitor: clamp(val + 0.02),
          sftp: clamp(val),
          statusBar: clamp(val + 0.1),
        },
      },
      false,
    )
  }

  const updateRegionOpacity = (key: keyof model.PanelOpacities, val: number) => {
    const current = useAppStore.getState().appearance
    const curOps = current.panelOpacities || defaultAppearance.panelOpacities!
    persistAppearance(
      {
        ...current,
        panelOpacities: {
          ...curOps,
          [key]: val,
        },
      },
      false,
    )
  }

  const pickImage = async () => {
    try {
      const updated = await AppAPI.PickBackgroundImage()
      if (updated) {
        setAppearance(updated)
        if (updated.backgroundImage) {
          toast('已更换自定义背景图片', 'success')
        }
      }
    } catch (e) {
      toast(`上传背景失败: ${errMsg(e)}`, 'error')
    }
  }

  const clearImage = async () => {
    try {
      const updated = await AppAPI.ClearBackgroundImage()
      setAppearance(updated)
      toast('已清除背景图片', 'info')
    } catch (e) {
      toast(errMsg(e), 'error')
    }
  }

  const restoreDefaults = () => {
    persistAppearance(
      {
        ...defaultAppearance,
        backgroundImage: appearance.backgroundImage,
      },
      true,
    )
    toast('已恢复默认浅色外观与清晰背景参数', 'success')
  }

  const removeKnownHost = async (hostPort: string) => {
    try {
      await AppAPI.RemoveKnownHost(hostPort)
      setKnownHosts((prev) => prev.filter((k) => k.hostPort !== hostPort))
      toast(`已移除信任指纹 ${hostPort}`, 'info')
    } catch (e) {
      toast(errMsg(e), 'error')
    }
  }

  const copyConfigDir = async () => {
    if (!configDir) return
    await AppAPI.ClipboardSetText(configDir).catch(() => {})
    toast('已复制本地配置目录路径', 'success')
  }

  return (
    <div className="h-full flex min-h-0 overflow-hidden xs-panel">
      {/* Left: Clean Settings Navigation */}
      <aside className="w-[200px] border-r xs-border xs-sidebar p-2.5 space-y-0.5 shrink-0 overflow-y-auto">
        <div className="px-2.5 py-1.5 text-[11px] font-semibold xs-text-muted">系统设置</div>
        {settingsNav.map((item) => {
          const Icon = item.icon
          const active = section === item.id
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setSection(item.id)}
              className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-[5px] text-xs cursor-pointer transition-colors ${
                active ? 'xs-selected xs-text font-medium' : 'xs-text-sub xs-hover'
              }`}
            >
              <Icon
                className="w-3.5 h-3.5 shrink-0"
                style={active ? { color: 'var(--xs-accent)' } : undefined}
              />
              <span>{item.label}</span>
            </button>
          )
        })}
      </aside>

      {/* Main Content Area: Centered & Balanced */}
      <div className="flex-1 min-w-0 overflow-y-auto px-8 py-6">
        <div className="max-w-3xl mx-auto space-y-6">
          {section === 'theme' && (
            <>
              <div className="flex items-center justify-between pb-3 border-b xs-border">
                <div>
                  <h2 className="text-sm font-semibold xs-text">外观与主题</h2>
                  <p className="text-xs xs-text-sub mt-0.5">
                    简洁的浅色与深色两套原生桌面主题，切换实时生效，不影响活跃终端会话。
                  </p>
                </div>
                <Button size="xs" variant="ghost" onClick={restoreDefaults}>
                  <RotateCcw className="w-3.5 h-3.5" />
                  恢复默认
                </Button>
              </div>

              {/* Clean 2-Theme Selector: Light & Dark */}
              <div className="grid grid-cols-2 gap-4">
                {THEME_LIST.map((t) => {
                  const selected = appearance.theme === t.id
                  const activeBySystem = appearance.theme === 'system' && activeThemeId === t.id
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => updateAppearance({ theme: t.id, accentColor: '' }, true)}
                      className={`p-3.5 rounded-[6px] border text-left transition-colors cursor-pointer ${
                        selected || activeBySystem
                          ? 'border-[var(--xs-accent)] xs-selected'
                          : 'border-[var(--xs-border)] bg-[var(--xs-input-bg)] xs-hover'
                      }`}
                    >
                      <div className="flex items-center justify-between mb-3">
                        <div className="flex items-center gap-2.5">
                          <span
                            className="w-8 h-8 rounded-[5px] border inline-flex items-center justify-center shrink-0"
                            style={{
                              backgroundColor: t.panel,
                              borderColor: t.border,
                              color: t.accent,
                            }}
                          >
                            {t.isDark ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
                          </span>
                          <div>
                            <div className="text-xs font-semibold xs-text">
                              {t.name} <span className="font-normal xs-text-muted">· {t.enName}</span>
                            </div>
                            <div className="text-[11px] xs-text-sub mt-0.5">{t.description}</div>
                          </div>
                        </div>

                        {selected ? (
                          <span
                            className="w-4 h-4 rounded-full inline-flex items-center justify-center text-white shrink-0"
                            style={{ backgroundColor: 'var(--xs-accent)' }}
                          >
                            <Check className="w-3 h-3" />
                          </span>
                        ) : activeBySystem ? (
                          <span
                            className="px-1.5 py-0.5 rounded-[3px] text-[10px] font-medium shrink-0 text-white"
                            style={{ backgroundColor: 'var(--xs-accent)' }}
                          >
                            跟随中
                          </span>
                        ) : null}
                      </div>

                      {/* Subtle color palette strip */}
                      <div
                        className="h-7 rounded-[4px] border overflow-hidden flex"
                        style={{ borderColor: t.border }}
                      >
                        <div className="w-1/4 h-full" style={{ backgroundColor: t.sidebar }} />
                        <div className="flex-1 h-full flex items-center px-2.5 gap-1.5" style={{ backgroundColor: t.panel }}>
                          <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: t.accent }} />
                          <span className="text-[10px] font-mono" style={{ color: t.text }}>
                            root@localhost:~#
                          </span>
                        </div>
                      </div>
                    </button>
                  )
                })}
              </div>

              {/* Follow System */}
              <div className="flex items-center justify-between px-4 py-3 rounded-[6px] border xs-border bg-[var(--xs-input-bg)]">
                <div className="flex items-center gap-2.5">
                  <Monitor className="w-4 h-4 xs-text-sub shrink-0" />
                  <div>
                    <div className="text-xs font-medium xs-text">跟随 Windows 系统深浅色模式</div>
                    <div className="text-[11px] xs-text-sub mt-0.5">
                      开启后自动匹配系统浅色（纯净浅白）或深色（深邃暗黑）外观
                    </div>
                  </div>
                </div>
                <Switch
                  checked={appearance.theme === 'system'}
                  onChange={(on) => updateAppearance({ theme: on ? 'system' : activeThemeId }, true)}
                />
              </div>

              {/* Custom Accent Color */}
              <div className="p-4 rounded-[6px] border xs-border bg-[var(--xs-input-bg)] space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-xs font-medium xs-text">自定义强调色</div>
                    <div className="text-[11px] xs-text-sub mt-0.5">
                      作用于活动标签、主按钮和光标焦点
                    </div>
                  </div>
                  {appearance.accentColor && (
                    <Button
                      size="xs"
                      variant="ghost"
                      onClick={() => updateAppearance({ accentColor: '' }, true)}
                    >
                      恢复默认
                    </Button>
                  )}
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  {accentPresets.map((p) => {
                    const active =
                      (appearance.accentColor || activeMeta.accent).toLowerCase() === p.hex.toLowerCase()
                    return (
                      <button
                        key={p.hex}
                        type="button"
                        onClick={() => updateAppearance({ accentColor: p.hex }, true)}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[4px] border text-[11px] cursor-pointer ${
                          active
                            ? 'border-[var(--xs-accent)] xs-selected xs-text font-medium'
                            : 'xs-border xs-text-sub xs-hover'
                        }`}
                      >
                        <span className="w-3 h-3 rounded-full" style={{ backgroundColor: p.hex }} />
                        {p.name}
                      </button>
                    )
                  })}
                  <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[4px] border xs-border text-[11px] xs-text-sub xs-hover cursor-pointer">
                    <input
                      type="color"
                      value={appearance.accentColor || activeMeta.accent}
                      onChange={(e) => updateAppearance({ accentColor: e.target.value }, false)}
                      className="w-4 h-4 border-0 bg-transparent p-0 cursor-pointer"
                    />
                    自定义取色
                  </label>
                </div>
              </div>
            </>
          )}

          {section === 'background' && (
            <>
              <div className="flex items-center justify-between pb-3 border-b xs-border">
                <div>
                  <h2 className="text-sm font-semibold xs-text">自定义背景图片</h2>
                  <p className="text-xs xs-text-sub mt-0.5">
                    支持本地上传自定义壁纸，采用经典单层清晰遮罩与磨砂面板，兼顾画面通透与终端文字清晰度。
                  </p>
                </div>
                <Button size="xs" variant="ghost" onClick={restoreDefaults}>
                  <RotateCcw className="w-3.5 h-3.5" />
                  恢复默认
                </Button>
              </div>

              {/* Background Picker + Live Clarity Preview Strip */}
              <div className="p-4 rounded-[6px] border xs-border bg-[var(--xs-input-bg)] space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs font-medium xs-text">背景图片</div>
                    <div className="text-[11px] font-mono xs-text-sub truncate mt-0.5">
                      {appearance.backgroundImage
                        ? `当前: ${appearance.backgroundImage}`
                        : '未设置背景图片（纯色背景）'}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <Button size="sm" variant="primary" onClick={pickImage}>
                      <Upload className="w-3.5 h-3.5" />
                      {appearance.backgroundImage ? '更换图片' : '选择图片'}
                    </Button>
                    {appearance.backgroundImage && (
                      <Button size="sm" variant="danger" onClick={clearImage}>
                        <Trash2 className="w-3.5 h-3.5" />
                        清除
                      </Button>
                    )}
                  </div>
                </div>

                {/* Live Text Clarity Preview (uses user's actual background image, no fake servers) */}
                <div
                  className="relative isolate h-28 rounded-[5px] border xs-border overflow-hidden flex items-center justify-center"
                  style={{ backgroundColor: 'var(--xs-bg)' }}
                >
                  <BackgroundStage appearance={appearance} />
                  <div className="relative z-10 w-full h-full xs-surf-terminal flex flex-col justify-center px-5 font-mono text-xs xs-text space-y-1">
                    <div>
                      <span style={{ color: 'var(--xs-online)' }}>root@xinshell</span>
                      <span>:~# ls -la</span>
                    </div>
                    <div className="xs-text-sub">total 32 · 终端文字清晰度实时预览</div>
                    <div className="flex items-center gap-1">
                      <span>root@xinshell:~#</span>
                      <span
                        className="inline-block w-2 h-3.5"
                        style={{ backgroundColor: 'var(--xs-accent)' }}
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* Classic Intuitive Controls */}
              <div className="p-4 rounded-[6px] border xs-border bg-[var(--xs-input-bg)] space-y-4">
                <div className="grid grid-cols-2 gap-4">
                  <Field label="显示模式">
                    <SelectInput
                      value={appearance.backgroundFit || 'cover'}
                      onChange={(e) => updateAppearance({ backgroundFit: e.target.value }, true)}
                    >
                      <option value="cover">铺满窗口 (Cover)</option>
                      <option value="contain">完整适应 (Contain)</option>
                      <option value="corner">右下角贴图 (Corner)</option>
                      <option value="center">原始居中 (Center)</option>
                    </SelectInput>
                  </Field>
                  <Field label="背景作用域">
                    <SelectInput
                      value={appearance.backgroundScope || 'global'}
                      onChange={(e) => updateAppearance({ backgroundScope: e.target.value }, true)}
                    >
                      <option value="global">全局窗口背景（经典推荐）</option>
                      <option value="workspace">仅工作区面板</option>
                      <option value="terminal">仅终端区域</option>
                    </SelectInput>
                  </Field>
                </div>

                <SliderRow
                  label="背景遮罩强度（越高文字越清晰）"
                  value={appearance.backgroundOverlay ?? 0.55}
                  min={0}
                  max={0.95}
                  step={0.02}
                  format={(v) => `${Math.round(v * 100)}%`}
                  onChange={(v) => updateAppearance({ backgroundOverlay: v })}
                />
                <SliderRow
                  label="背景模糊度"
                  value={appearance.backgroundBlur ?? 0}
                  min={0}
                  max={20}
                  step={1}
                  format={(v) => `${v} px`}
                  onChange={(v) => updateAppearance({ backgroundBlur: v })}
                />
                <SliderRow
                  label="面板底色不透明度（侧边栏 / 文件区 / 顶栏）"
                  value={appearance.panelOpacity ?? 0.78}
                  min={0.2}
                  max={1}
                  step={0.02}
                  format={(v) => `${Math.round(v * 100)}%`}
                  onChange={updateMasterPanelOpacity}
                />
              </div>

              {/* Collapsible Advanced Fine-tuning */}
              <div className="rounded-[6px] border xs-border bg-[var(--xs-input-bg)] overflow-hidden">
                <button
                  type="button"
                  onClick={() => setShowAdvancedBg((v) => !v)}
                  className="w-full px-4 py-2.5 flex items-center justify-between text-xs font-medium xs-text xs-hover cursor-pointer"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <Sliders className="w-3.5 h-3.5" style={{ color: 'var(--xs-accent)' }} />
                    高级背景与分区域透明度微调
                  </span>
                  {showAdvancedBg ? (
                    <ChevronDown className="w-4 h-4 xs-text-sub" />
                  ) : (
                    <ChevronRight className="w-4 h-4 xs-text-sub" />
                  )}
                </button>

                {showAdvancedBg && (
                  <div className="px-4 pb-4 pt-2 border-t xs-border space-y-3">
                    <div className="grid grid-cols-2 gap-3">
                      <Field label="图片锚点位置">
                        <SelectInput
                          value={appearance.backgroundPosition || 'center'}
                          onChange={(e) => updateAppearance({ backgroundPosition: e.target.value }, true)}
                        >
                          <option value="center">正中对齐</option>
                          <option value="right center">右侧居中</option>
                          <option value="right bottom">右下对齐</option>
                          <option value="left center">左侧居中</option>
                          <option value="top center">顶部居中</option>
                        </SelectInput>
                      </Field>
                      <Field label="自定义遮罩色">
                        <div className="flex items-center gap-2 h-[30px]">
                          <label className="inline-flex items-center gap-1.5 px-2.5 h-full rounded-[4px] border xs-border text-xs xs-text cursor-pointer flex-1">
                            <input
                              type="color"
                              value={appearance.overlayColor || activeMeta.veilColor}
                              onChange={(e) => updateAppearance({ overlayColor: e.target.value })}
                              className="w-4 h-4 border-0 bg-transparent p-0 cursor-pointer"
                            />
                            <span className="font-mono text-[11px]">{appearance.overlayColor || '随主题默认'}</span>
                          </label>
                          {appearance.overlayColor && (
                            <Button
                              size="xs"
                              variant="ghost"
                              onClick={() => updateAppearance({ overlayColor: '' }, true)}
                            >
                              重置
                            </Button>
                          )}
                        </div>
                      </Field>
                    </div>

                    <SliderRow
                      label="背景图片可见度"
                      value={appearance.backgroundOpacity ?? 1}
                      min={0.1}
                      max={1}
                      step={0.02}
                      format={(v) => `${Math.round(v * 100)}%`}
                      onChange={(v) => updateAppearance({ backgroundOpacity: v })}
                    />
                    <SliderRow
                      label="背景图片亮度"
                      value={appearance.backgroundBrightness ?? 1}
                      min={0.4}
                      max={1.5}
                      step={0.05}
                      format={(v) => `${Math.round(v * 100)}%`}
                      onChange={(v) => updateAppearance({ backgroundBrightness: v })}
                    />
                    <SliderRow
                      label="背景缩放比例"
                      value={appearance.backgroundScale ?? 1}
                      min={0.5}
                      max={1.8}
                      step={0.05}
                      format={(v) => `${Math.round(v * 100)}%`}
                      onChange={(v) => updateAppearance({ backgroundScale: v })}
                    />

                    <div className="pt-2 border-t xs-border space-y-2.5">
                      <div className="text-[11px] font-medium xs-text-sub">各功能区域独立底色不透明度</div>
                      {regionLabels.map((r) => (
                        <SliderRow
                          key={r.key}
                          label={r.label}
                          value={panelOps[r.key] ?? 0.8}
                          min={0}
                          max={1}
                          step={0.02}
                          format={(v) => `${Math.round(v * 100)}%`}
                          onChange={(v) => updateRegionOpacity(r.key, v)}
                        />
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </>
          )}

          {section === 'terminal' && (
            <>
              <div className="pb-3 border-b xs-border">
                <h2 className="text-sm font-semibold xs-text">终端与布局</h2>
                <p className="text-xs xs-text-sub mt-0.5">实时同步到所有已打开的 SSH / 串口终端实例。</p>
              </div>

              <div className="p-4 rounded-[6px] border xs-border bg-[var(--xs-input-bg)] space-y-4">
                <SliderRow
                  label="终端字体大小"
                  value={appearance.terminalFontSize || 14}
                  min={11}
                  max={22}
                  step={1}
                  format={(v) => `${v} px`}
                  onChange={(v) => updateAppearance({ terminalFontSize: v })}
                />

                <Field label="终端等宽字体族 (CSS font-family)">
                  <TextInput
                    value={appearance.terminalFontFamily || ''}
                    onChange={(e) => updateAppearance({ terminalFontFamily: e.target.value })}
                    placeholder="'JetBrains Mono', 'Cascadia Code', Consolas, monospace"
                  />
                </Field>

                <div className="flex items-center justify-between pt-3 border-t xs-border">
                  <div>
                    <div className="text-xs font-medium xs-text">左侧导航栏紧凑模式</div>
                    <div className="text-[11px] xs-text-sub mt-0.5">
                      收起导航文字仅保留图标，为终端留出更多横向视野
                    </div>
                  </div>
                  <Switch
                    checked={!!appearance.navCompact}
                    onChange={(v) => updateAppearance({ navCompact: v }, true)}
                  />
                </div>
              </div>
            </>
          )}

          {section === 'commands' && (
            <div className="space-y-4">
              <div className="pb-3 border-b xs-border">
                <h2 className="text-sm font-semibold xs-text">常用快捷命令</h2>
                <p className="text-xs xs-text-sub mt-0.5">
                  配置后的快捷命令会同步显示在 SSH 底部快捷命令面板中，点击即可发送至当前活跃终端。
                </p>
              </div>
              <div className="rounded-[6px] border xs-border bg-[var(--xs-input-bg)] p-4">
                <QuickCommandBar />
              </div>
            </div>
          )}

          {section === 'security' && (
            <div className="space-y-4">
              <div className="pb-3 border-b xs-border">
                <h2 className="text-sm font-semibold xs-text">SSH 主机公钥指纹安全 (TOFU)</h2>
                <p className="text-xs xs-text-sub mt-0.5">
                  首次连接服务器时保存 SHA256 指纹；若服务器重装系统导致指纹变更，可在此移除旧记录。
                </p>
              </div>

              {knownHosts.length === 0 ? (
                <div className="py-12 text-center text-xs xs-text-muted border border-dashed xs-border rounded-[6px]">
                  暂无已记录的主机指纹
                </div>
              ) : (
                <div className="border xs-border rounded-[6px] overflow-hidden bg-[var(--xs-input-bg)] divide-y xs-border">
                  {knownHosts.map((kh) => (
                    <div key={kh.hostPort} className="px-4 py-3 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-semibold font-mono xs-text">{kh.hostPort}</span>
                          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[var(--xs-hover)] xs-text-sub">
                            {kh.keyType}
                          </span>
                        </div>
                        <div className="text-[11px] font-mono xs-text-muted truncate mt-0.5">
                          {kh.fingerprint}
                        </div>
                      </div>
                      <Button size="xs" variant="danger" onClick={() => removeKnownHost(kh.hostPort)}>
                        移除
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {section === 'about' && (
            <div className="space-y-5">
              {/* Authentic App Identity Header */}
              <div className="flex items-center gap-3.5 pb-4 border-b xs-border">
                <img
                  src={appIcon}
                  alt="XinShell"
                  draggable={false}
                  className="w-12 h-12 rounded-[9px] object-contain shrink-0"
                />
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="text-base font-semibold xs-text">XinShell</h2>
                    <span className="px-1.5 py-0.5 rounded-[4px] bg-[var(--xs-hover)] font-mono text-[11px] xs-text-sub">
                      v1.0.0
                    </span>
                  </div>
                  <p className="text-xs xs-text-sub mt-0.5">
                    轻量、纯本地存储、零云端同步的 Windows 桌面运维工具（SSH · SFTP · Tunnel · RDP · Serial · MCP）
                  </p>
                </div>
              </div>

              {/* Real Local Data Summary */}
              <div className="grid grid-cols-3 gap-3">
                {[
                  { label: '已保存主机', value: `${hosts.length} 台` },
                  { label: '快捷命令', value: `${quickCommands.length} 条` },
                  { label: '已信任主机指纹', value: `${knownHosts.length} 条` },
                ].map((stat) => (
                  <div
                    key={stat.label}
                    className="px-4 py-3 rounded-[6px] border xs-border bg-[var(--xs-input-bg)]"
                  >
                    <div className="text-[11px] xs-text-sub">{stat.label}</div>
                    <div className="text-base font-semibold font-mono xs-text mt-1">{stat.value}</div>
                  </div>
                ))}
              </div>

              {/* Clean System & Storage Details */}
              <div className="rounded-[6px] border xs-border bg-[var(--xs-input-bg)] divide-y xs-border text-xs">
                <div className="px-4 py-2.5 flex items-center justify-between gap-4">
                  <span className="xs-text-sub">运行环境</span>
                  <span className="font-mono xs-text">Go + Wails v2 + WebView2（Windows x64）</span>
                </div>
                <div className="px-4 py-2.5 flex items-center justify-between gap-4">
                  <span className="xs-text-sub">凭据加密机制</span>
                  <span className="xs-text">Windows DPAPI 当前登录用户本机加密</span>
                </div>
                <div className="px-4 py-2.5 flex items-center justify-between gap-4">
                  <span className="xs-text-sub shrink-0">本地配置目录</span>
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-mono text-[11px] xs-text truncate">
                      {configDir || '%APPDATA%\\XinShell'}
                    </span>
                    <Button size="xs" variant="ghost" onClick={copyConfigDir} title="复制路径">
                      <Copy className="w-3.5 h-3.5" />
                      复制
                    </Button>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

interface SliderRowProps {
  label: string
  value: number
  min: number
  max: number
  step: number
  format: (v: number) => string
  onChange: (v: number) => void
}

const SliderRow: React.FC<SliderRowProps> = ({ label, value, min, max, step, format, onChange }) => (
  <div className="space-y-1.5">
    <div className="flex items-center justify-between text-xs">
      <span className="xs-text-sub">{label}</span>
      <span className="font-mono text-[11px] xs-text">{format(value)}</span>
    </div>
    <input
      type="range"
      min={min}
      max={max}
      step={step}
      value={value}
      onChange={(e) => onChange(parseFloat(e.target.value))}
      className="w-full h-1.5 rounded-full cursor-pointer accent-[var(--xs-accent)]"
    />
  </div>
)
