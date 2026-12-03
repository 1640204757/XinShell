import React from 'react'
import { model } from '../../services/api'
import { resolveThemeId, THEMES } from '../../theme/themes'

interface BackgroundStageProps {
  appearance: model.AppearanceSettings
  /** Optional per-host image override */
  imageOverride?: string
}

/**
 * Dedicated 4-layer background renderer (Layers 1-4):
 * 1. Base paper theme surface
 * 2. User-uploaded image with fit / position / scale
 * 3. Independent image opacity, brightness, blur (never dims foreground text)
 * 4. Theme-matched or custom soft veil overlay
 */
export const BackgroundStage: React.FC<BackgroundStageProps> = ({ appearance, imageOverride }) => {
  const imgName = imageOverride || appearance.backgroundImage
  if (!imgName) return null

  const theme = THEMES[resolveThemeId(appearance.theme)]
  const fit = appearance.backgroundFit || 'cover'
  const pos = appearance.backgroundPosition || 'center'
  const scale = appearance.backgroundScale || 1
  const blur = appearance.backgroundBlur || 0
  const brightness = appearance.backgroundBrightness || 1
  const imgOpacity = appearance.backgroundOpacity ?? 1
  const veilColor = appearance.overlayColor?.trim() || theme.veilColor
  const veilOpacity = appearance.backgroundOverlay ?? 0.55

  const imgStyle: React.CSSProperties = {
    backgroundImage: `url("/local-bg/${imgName}")`,
    opacity: imgOpacity,
    filter: `brightness(${brightness})${blur > 0 ? ` blur(${blur}px)` : ''}`,
    transform: scale !== 1 || blur > 0 ? `scale(${Math.max(scale, blur > 0 ? 1.02 : 1)})` : undefined,
    transformOrigin: pos,
  }

  switch (fit) {
    case 'contain':
      imgStyle.backgroundSize = 'contain'
      imgStyle.backgroundRepeat = 'no-repeat'
      imgStyle.backgroundPosition = pos
      break
    case 'repeat':
      imgStyle.backgroundSize = 'auto'
      imgStyle.backgroundRepeat = 'repeat'
      imgStyle.backgroundPosition = 'top left'
      break
    case 'center':
      imgStyle.backgroundSize = 'auto'
      imgStyle.backgroundRepeat = 'no-repeat'
      imgStyle.backgroundPosition = 'center'
      break
    case 'corner':
      imgStyle.backgroundSize = 'auto 74%'
      imgStyle.backgroundRepeat = 'no-repeat'
      imgStyle.backgroundPosition = 'right 16px bottom 12px'
      break
    default: // cover
      imgStyle.backgroundSize = 'cover'
      imgStyle.backgroundRepeat = 'no-repeat'
      imgStyle.backgroundPosition = pos
      break
  }

  return (
    <>
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 z-0 overflow-hidden"
      >
        <div className="w-full h-full transition-all duration-150" style={imgStyle} />
      </div>
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 z-0 transition-colors duration-150"
        style={{
          backgroundColor: veilColor,
          opacity: veilOpacity,
        }}
      />
    </>
  )
}
