export interface Dimensions {
  width: number
  height: number
}

export function isFullHD({width,height}: Dimensions) {
  return height >= 1080 || (width >= 1920 && height >= 720 && width / height > 16 / 9)
}

export function resolutionLabel({width,height}: Dimensions) {
  if (width >= 3840 && height >= 1600) return '4K' + (height < 2160 ? ' [Widescreen]' : '')
  if (height < 1080 && isFullHD({width,height})) return '1080p [Widescreen]'
  return height + 'p'
}
