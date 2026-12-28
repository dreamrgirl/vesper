// A second decoder exists only while the pointer is over a local video's timeline.
// Draw the decoded frame at thumbnail size. The playing element is never repositioned.
export class FramePreview {
  private readonly video = document.createElement('video')
  private readonly canvas = document.createElement('canvas')
  private timer = 0
  private target = 0

  constructor(source: string, container: HTMLElement) {
    const v = this.video
    v.muted = true
    v.preload = 'metadata'
    v.playsInline = true
    v.onloadedmetadata = () => this.seek()
    v.onseeked = () => {
      if (v.readyState < 2 || !v.videoWidth) return
      const ctx = this.canvas.getContext('2d')
      if (!ctx) return
      this.canvas.width = 320
      this.canvas.height = 180
      const scale = Math.min(320/v.videoWidth,180/v.videoHeight)
      const w = v.videoWidth * scale, h = v.videoHeight * scale
      ctx.drawImage(v,(320-w)/2,(180-h)/2,w,h)
      container.replaceChildren(this.canvas)
      container.hidden = false
    }
    v.src = source
  }

  show(time: number) {
    this.target = time
    if (!this.timer) this.timer = window.setTimeout(() => {
      this.timer = 0
      this.seek()
    },90)
  }
  private seek() {
    const v = this.video
    if (v.readyState && Number.isFinite(v.duration)) v.currentTime = Math.max(0,Math.min(this.target,v.duration - .05))
  }
  destroy() {
    clearTimeout(this.timer)
    this.video.onseeked = this.video.onloadedmetadata = null
    this.video.removeAttribute('src')
    this.video.load()
    this.canvas.remove()
  }
}
