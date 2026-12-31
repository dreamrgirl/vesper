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

// Best available keeps its resolution. Switch between comparable encodes
// only after sustained evidence, with more headroom on the way back up.
export function bitrateSelector<T>(rates: Map<T,number>) {
  let slow = 0, fast = 0
  return (active: T, throughput: number, speed: number) => {
    const bps = rates.get(active)
    if (!bps || !throughput || rates.size < 2) { slow = fast = 0; return }
    const budget = throughput / Math.max(1,speed)
    const next = [...rates].filter(([,rate]) => rate > 0 && rate <= budget * .8)
      .sort((a,b) => b[1] - a[1])[0]
    slow = budget < bps * 1.05 ? slow + 1 : 0
    fast = next && next[1] > bps && budget > next[1] * 1.4 ? fast + 1 : 0
    if (slow < 2 && fast < 3) return
    const lightest = [...rates].sort((a,b) => a[1] - b[1])[0]
    const target = next ?? lightest
    slow = fast = 0
    if (target && target[1] !== bps) return target[0]
  }
}
