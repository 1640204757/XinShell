import { ITheme } from '@xterm/xterm'
import { model } from '../services/api'
import { WindowSetDarkTheme, WindowSetLightTheme } from '../../wailsjs/runtime/runtime'

export type ThemeId = 'light' | 'dark'

export interface ThemeMeta {
  id: ThemeId
  name: string
  enName: string
  description: string
  isDark: boolean
  bg: string
  titleBar: string
  sidebar: string
  panel: string
  hover: string
  selected: string
  accent: string
  accentHover: string
  text: string
  textSub: string
  border: string
  veilColor: string
}

export const THEMES: Record<ThemeId, ThemeMeta> = {
  light: {
    id: 'light',
    name: '纯净浅白',
    enName: 'Light',
    description: '清爽通透的原生白色桌面风格',
    isDark: false,
    bg: '#F4F6F8',
    titleBar: '#FAFBFC',
    sidebar: '#F1F3F6',
    panel: '#FFFFFF',
    hover: '#EAEFF4',
    selected: '#E0EAF4',
    accent: '#4F7CAC',
    accentHover: '#3F6A98',
    text: '#22262C',
    textSub: '#646D78',
    border: '#DFE3E8',
    veilColor: '#FFFFFF',
  },
  dark: {
    id: 'dark',
    name: '深邃暗黑',
    enName: 'Dark',
    description: '沉稳护眼的低对比深炭黑桌面风格',
    isDark: true,
    bg: '#1E1F22',
    titleBar: '#242529',
    sidebar: '#25262A',
    panel: '#2B2D31',
    hover: '#34363C',
    selected: '#3B4250',
    accent: '#7AA2F7',
    accentHover: '#8FB2FA',
    text: '#E6E8EC',
    textSub: '#A3A8B3',
    border: '#383A40',
    veilColor: '#0C1018',
  },
}

export const THEME_LIST: ThemeMeta[] = [THEMES.light, THEMES.dark]

export function resolveThemeId(themeSetting: string | undefined): ThemeId {
  if (themeSetting === 'system') {
    const prefersDark =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-color-scheme: dark)').matches
    return prefersDark ? 'dark' : 'light'
  }
  if (themeSetting === 'dark' || themeSetting === 'soft-dark') {
    return 'dark'
  }
  return 'light'
}

export function hexToRgbTuple(hex: string, fallback = '255, 255, 255'): string {
  const clean = hex.trim().replace('#', '')
  if (clean.length !== 6) return fallback
  const r = parseInt(clean.slice(0, 2), 16)
  const g = parseInt(clean.slice(2, 4), 16)
  const b = parseInt(clean.slice(4, 6), 16)
  if ([r, g, b].some((n) => Number.isNaN(n))) return fallback
  return `${r}, ${g}, ${b}`
}

export function darkenHex(hex: string, factor = 0.9): string {
  const clean = hex.trim().replace('#', '')
  if (clean.length !== 6) return hex
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)))
  const r = clamp(parseInt(clean.slice(0, 2), 16) * factor)
  const g = clamp(parseInt(clean.slice(2, 4), 16) * factor)
  const b = clamp(parseInt(clean.slice(4, 6), 16) * factor)
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`
}

export function applyThemeTokens(appearance: model.AppearanceSettings) {
  const id = resolveThemeId(appearance.theme)
  const meta = THEMES[id]
  const root = document.documentElement

  root.setAttribute('data-theme', id)
  root.setAttribute('data-dark', meta.isDark ? 'true' : 'false')
  try {
    if (meta.isDark) WindowSetDarkTheme()
    else WindowSetLightTheme()
  } catch {
    // ignore outside Wails runtime
  }

  const accent = appearance.accentColor?.trim() || meta.accent
  const accentHover = appearance.accentColor?.trim()
    ? darkenHex(appearance.accentColor.trim(), meta.isDark ? 1.08 : 0.88)
    : meta.accentHover

  root.style.setProperty('--xs-accent', accent)
  root.style.setProperty('--xs-accent-hover', accentHover)
  root.style.setProperty('--xs-accent-rgb', hexToRgbTuple(accent, '79, 124, 172'))

  const ops = appearance.panelOpacities || {
    titleBar: 0.86,
    navRail: 0.86,
    hostList: 0.80,
    monitor: 0.80,
    terminal: 0.0,
    sftp: 0.78,
    statusBar: 0.88,
  }
  const hasBg = !!appearance.backgroundImage
  const isGlobal = hasBg && (appearance.backgroundScope || 'global') === 'global'
  const isWorkspace = hasBg && appearance.backgroundScope === 'workspace'

  root.style.setProperty('--xs-op-titlebar', String(isGlobal ? ops.titleBar : 1))
  root.style.setProperty('--xs-op-navrail', String(isGlobal ? ops.navRail : 1))
  root.style.setProperty('--xs-op-hostlist', String(isGlobal || isWorkspace ? ops.hostList : 1))
  root.style.setProperty('--xs-op-monitor', String(isGlobal || isWorkspace ? ops.monitor : 1))
  root.style.setProperty('--xs-op-terminal', String(hasBg ? ops.terminal : 1))
  root.style.setProperty('--xs-op-sftp', String(isGlobal || isWorkspace ? ops.sftp : 1))
  root.style.setProperty('--xs-op-statusbar', String(isGlobal ? ops.statusBar : 1))
}

export function buildXTermTheme(appearance: model.AppearanceSettings): ITheme {
  const id = resolveThemeId(appearance.theme)
  const meta = THEMES[id]
  const accent = appearance.accentColor?.trim() || meta.accent

  if (meta.isDark) {
    return {
      background: 'rgba(0, 0, 0, 0)',
      foreground: '#E6E8EC',
      cursor: accent,
      cursorAccent: '#1E1F22',
      selectionBackground: `rgba(${hexToRgbTuple(accent)}, 0.32)`,
      black: '#2B2D31',
      red: '#E06C75',
      green: '#73C991',
      yellow: '#E5C07B',
      blue: '#61AFEF',
      magenta: '#C678DD',
      cyan: '#56B6C2',
      white: '#E6E8EC',
      brightBlack: '#7F848E',
      brightRed: '#EE868E',
      brightGreen: '#8FD9A8',
      brightYellow: '#EED096',
      brightBlue: '#82C0F5',
      brightMagenta: '#D498E6',
      brightCyan: '#75C9D4',
      brightWhite: '#FFFFFF',
    }
  }

  return {
    background: 'rgba(255, 255, 255, 0)',
    foreground: '#1C2026',
    cursor: accent,
    cursorAccent: '#FFFFFF',
    selectionBackground: `rgba(${hexToRgbTuple(accent)}, 0.25)`,
    black: '#1C2026',
    red: '#C43E47',
    green: '#2E7D4F',
    yellow: '#A16E16',
    blue: '#2D62A3',
    magenta: '#8B4696',
    cyan: '#207580',
    white: '#5A626E',
    brightBlack: '#7D8590',
    brightRed: '#D9535C',
    brightGreen: '#3C9662',
    brightYellow: '#BE8824',
    brightBlue: '#437AC0',
    brightMagenta: '#A459B0',
    brightCyan: '#2D8F9B',
    brightWhite: '#111418',
  }
}
