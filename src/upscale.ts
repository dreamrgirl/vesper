// Resample the decoded frame on the GPU. One bilinear read for the two
// middle samples on each axis reduces a 4 × 4 cubic kernel to nine reads.
// Keep the <video> as the clock and the only decoder and audio source.
const vertex = `#version 300 es
out vec2 uv;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(2.0 * p - 1.0, 0.0, 1.0);
  uv = vec2(p.x, 1.0 - p.y);
}`

const fragment = `#version 300 es
precision highp float;
uniform sampler2D frame;
uniform float amount;
uniform bool sdPrimaries;
in vec2 uv;
out vec4 outputColor;

void main() {
  vec2 size = vec2(textureSize(frame, 0));
  vec2 pixel = uv * size - 0.5;
  vec2 base = floor(pixel) + 0.5;
  vec2 f = fract(pixel);
  vec2 w0 = -0.5 * f * (1.0 - f) * (1.0 - f);
  vec2 w3 = -0.5 * f * f * (1.0 - f);
  vec2 w2 = f * (0.5 + f * (2.0 - 1.5 * f));
  vec2 middle = 1.0 - w0 - w3;
  vec2 a = (base - 1.0) / size;
  vec2 m = (base + w2 / middle) / size;
  vec2 b = (base + 2.0) / size;
  vec3 center = texture(frame, m).rgb;
  vec3 n = texture(frame, vec2(m.x, a.y)).rgb;
  vec3 s = texture(frame, vec2(m.x, b.y)).rgb;
  vec3 w = texture(frame, vec2(a.x, m.y)).rgb;
  vec3 e = texture(frame, vec2(b.x, m.y)).rgb;
  vec3 top = w0.x * texture(frame, a).rgb + middle.x * n + w3.x * texture(frame, vec2(b.x, a.y)).rgb;
  vec3 mid = w0.x * w + middle.x * center + w3.x * e;
  vec3 bottom = w0.x * texture(frame, vec2(a.x, b.y)).rgb + middle.x * s + w3.x * texture(frame, b).rgb;
  vec3 color = top * w0.y + mid * middle.y + bottom * w3.y;

  // Add luma contrast where there is structure. Suppress fine noise on
  // flat areas, cap halos at hard edges and leave chroma alone.
  const vec3 luma = vec3(0.2126, 0.7152, 0.0722);
  float detail = dot(center - 0.25 * (n + s + w + e), luma);
  float contrast = abs(detail);
  float mask = smoothstep(0.008, 0.045, contrast) * (1.0 - smoothstep(0.12, 0.4, contrast));
  float boost = clamp(amount * mask * detail, -0.065, 0.065);
  vec3 lo = min(center, min(min(n,s), min(w,e)));
  vec3 hi = max(center, max(max(n,s), max(w,e)));
  color = clamp(color + boost, lo - 0.025, hi + 0.025);
  // Match the browser's color-managed video plane for SD (SMPTE-C).
  // Columns derived from the ITU H.273 primary coordinates with D65 white.
  if (sdPrimaries) {
    const mat3 to709 = mat3(.939542,.017772,-.001622, .050181,.965793,-.004370, .010277,.016435,1.005991);
    vec3 c = clamp(color,0.0,1.0);
    vec3 linear = mix(c / 12.92, pow((c + .055) / 1.055,vec3(2.4)),step(.04045,c));
    c = clamp(to709 * linear,0.0,1.0);
    color = mix(12.92 * c,1.055 * pow(c,vec3(1.0 / 2.4)) - .055,step(.0031308,c));
  }
  outputColor = vec4(color,1.0);
}`

function renderer(canvas: HTMLCanvasElement) {
  const gl = canvas.getContext('webgl2',{alpha:false,antialias:false,depth:false,stencil:false,powerPreference:'low-power'})
  if (!gl) throw Error('WebGL unavailable')
  const program = gl.createProgram()!
  const texture = gl.createTexture()
  const dispose = () => {
    gl.deleteTexture(texture)
    gl.deleteProgram(program)
    gl.getExtension('WEBGL_lose_context')?.loseContext()
  }
  try {
    for (const [type,src] of [[gl.VERTEX_SHADER,vertex],[gl.FRAGMENT_SHADER,fragment]] as const) {
      const shader = gl.createShader(type)!
      gl.shaderSource(shader,src)
      gl.compileShader(shader)
      gl.attachShader(program,shader)
      gl.deleteShader(shader)
    }
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program,gl.LINK_STATUS)) throw Error('Shader unavailable')
    gl.useProgram(program)
    const amount = gl.getUniformLocation(program,'amount')
    const sd = gl.getUniformLocation(program,'sdPrimaries')
    gl.bindTexture(gl.TEXTURE_2D,texture)
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE)
    return {
      canvas, dispose,
      draw(video: HTMLVideoElement) {
        gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,video)
        gl.drawArrays(gl.TRIANGLES,0,3)
      },
      configure(width: number, height: number, sharp: boolean, convertSD: boolean) {
        if (canvas.width !== width) canvas.width = width
        if (canvas.height !== height) canvas.height = height
        gl.viewport(0,0,width,height)
        gl.uniform1f(amount,sharp ? .72 : .32)
        gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL,convertSD ? gl.NONE : gl.BROWSER_DEFAULT_WEBGL)
        gl.uniform1i(sd,convertSD ? 1 : 0)
      },
      valid: () => gl.getError() === gl.NO_ERROR && !gl.isContextLost(),
    }
  } catch (error) {
    dispose()
    throw error
  }
}

export type Enhancement = 'off' | 'natural' | 'sharp'
export const enhancement = (value: unknown): Enhancement =>
  value === 'natural' || value === 'sharp' ? value : 'off'

const unavailable = 'Unavailable here. Playing the original picture.'
const overloaded = 'Using the original picture to keep playback smooth.'

// Read metadata only when configuring the surface. Never copy frames to JS.
function colorInfo(video: HTMLVideoElement) {
  if (typeof VideoFrame !== 'function') return
  try {
    const frame = new VideoFrame(video)
    try { return frame.colorSpace.toJSON() } finally { frame.close() }
  } catch { return }
}

export class Upscaler {
  private readonly video: HTMLVideoElement
  private readonly signal: AbortSignal
  private readonly changed: () => void
  private gpu?: ReturnType<typeof renderer>
  private request?: number
  private failure = ''
  private output = ''
  private windowStart = 0
  private presented = 0
  private missed = 0
  private previousQuality?: VideoPlaybackQuality
  private lastTime = 0
  mode: Enhancement

  constructor(video: HTMLVideoElement, mode: Enhancement, signal: AbortSignal, changed: () => void) {
    this.video = video
    this.mode = mode
    this.signal = signal
    this.changed = changed
    // Hide the old frame immediately, including during a same-element
    // source change. The underlying video never stops to enable the effect.
    for (const name of ['emptied','error','seeking','enterpictureinpicture','webkitbeginfullscreen']) {
      video.addEventListener(name,() => {
        if (name === 'emptied') this.failure = ''
        this.stop(name === 'error' || name === 'emptied')
        if (this.mode !== 'off' && name !== 'seeking') this.changed()
      },{signal})
    }
    for (const name of ['loadeddata','resize','playing','pause','seeked','leavepictureinpicture','webkitendfullscreen'])
      video.addEventListener(name,() => this.update(),{signal})
    video.addEventListener('timeupdate',() => {
      // Never leave a frozen overlay if the browser stops reporting frames.
      if (this.active && !video.seeking && !video.paused && Math.abs(video.currentTime - this.lastTime) > 1.5)
        this.fallback(overloaded)
    },{signal})
    document.addEventListener('visibilitychange',() => this.update(),{signal})
    signal.addEventListener('abort',() => this.stop(true),{once:true})
  }

  get active() { return !!this.output }
  get description() {
    if (this.mode === 'off') return 'Enhance edges locally. Uses more battery.'
    if (document.pictureInPictureElement === this.video) return 'Picture in picture uses the original video.'
    return this.failure || this.output || 'Waiting for a compatible video frame.'
  }

  select(mode: Enhancement) {
    this.mode = mode
    this.failure = ''
    this.update()
    if (!this.active && !this.failure) this.changed()
  }

  private stop(release = false) {
    if (this.request !== undefined) this.video.cancelVideoFrameCallback(this.request)
    this.request = undefined
    if (this.gpu) {
      this.gpu.canvas.hidden = true
      if (release) {
        this.gpu.canvas.remove()
        this.gpu.dispose()
        this.gpu = undefined
      }
    }
    this.output = ''
  }

  private fallback(reason: string) {
    this.failure = reason
    this.stop(true)
    this.changed()
  }

  update() {
    const v = this.video
    if (this.signal.aborted) return
    this.stop(this.mode === 'off' || document.hidden)
    if (this.mode === 'off' || this.failure || document.hidden || v.readyState < 2 || v.seeking ||
        document.pictureInPictureElement === v || Reflect.get(v,'webkitDisplayingFullscreen')) return
    if (!v.requestVideoFrameCallback || v.mediaKeys ||
        !(v.currentSrc.startsWith('blob:') || v.srcObject || v.crossOrigin === 'anonymous')) return this.fallback(unavailable)
    const width = v.videoWidth, height = v.videoHeight
    if (!width || !height) return
    // Fit the display's physical pixels, keeping the movie's aspect ratio.
    // Avoid a 4K canvas on mobile and never shrink a high-res source.
    const fit = getComputedStyle(v).objectFit === 'cover' ? Math.max : Math.min
    const target = fit(v.clientWidth / width, v.clientHeight / height) * devicePixelRatio
    const budget = Math.sqrt(2560 * 1440 / (width * height))
    if (budget < 1) return this.fallback('Already high resolution. Playing the original picture.')
    const color = colorInfo(v)
    if (String(color?.primaries) === 'bt2020' || ['pq','hlg','smpte2084','arib-std-b67'].includes(color?.transfer || ''))
      return this.fallback('Keeping the original color range for this video.')
    const scale = Math.min(2,budget,Math.max(1,target))
    const w = Math.round(width * scale), h = Math.round(height * scale)
    try {
      if (!this.gpu) {
        const canvas = document.createElement('canvas')
        canvas.className = 'enhanced'
        canvas.hidden = true
        canvas.setAttribute('aria-hidden','true')
        const lost = () => { if (this.gpu?.canvas === canvas) this.fallback(unavailable) }
        canvas.addEventListener('webglcontextlost',lost,{once:true})
        this.gpu = renderer(canvas)
        v.after(canvas)
      }
      this.gpu.configure(w,h,this.mode === 'sharp',color?.primaries === 'smpte170m')
      this.gpu.draw(v)
      if (!this.gpu.valid()) return this.fallback(unavailable)
      this.gpu.canvas.hidden = false
      this.lastTime = v.currentTime
      this.output = w > width ? 'Upscaled on device to ' + w + ' × ' + h : 'Sharpening at ' + width + ' × ' + height
      this.windowStart = this.presented = this.missed = 0
      if (!v.paused && !v.ended) this.request = v.requestVideoFrameCallback(this.frame)
      this.changed()
    } catch { this.fallback(unavailable) }
  }

  private frame = (now: number, meta: VideoFrameCallbackMetadata) => {
    this.request = undefined
    const gpu = this.gpu, v = this.video
    if (!gpu || !this.active || this.signal.aborted) return
    try {
      if (this.presented) this.missed += Math.max(0,meta.presentedFrames - this.presented - 1)
      this.presented = meta.presentedFrames
      if (!this.windowStart || now - this.windowStart >= 2500) {
        const quality = v.getVideoPlaybackQuality?.()
        const before = this.previousQuality
        if (this.windowStart && quality && before) {
          const total = quality.totalVideoFrames - before.totalVideoFrames
          const lost = quality.droppedVideoFrames - before.droppedVideoFrames
          if (total >= 20 && lost + this.missed > total * .15) return this.fallback(overloaded)
        } else if (this.missed > 10) return this.fallback(overloaded)
        this.previousQuality = quality
        this.windowStart = now
        this.missed = 0
      }
      if (v.readyState >= 2) {
        gpu.draw(v)
        this.lastTime = v.currentTime
      }
      if (!v.paused && !v.ended) this.request = v.requestVideoFrameCallback(this.frame)
    } catch { this.fallback(unavailable) }
  }
}
