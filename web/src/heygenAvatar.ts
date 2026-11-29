import { accessHeaders, checkLimit } from './access'

// The HeyGen talking avatar (LiveAvatar by HeyGen, "LITE" mode).
// Our server opens the session (the HeyGen key stays there) and gives us two things:
// - a LiveKit room, where HeyGen streams his video AND his voice, lip-synced by HeyGen. We play that
//   voice through our own Web Audio context (already unlocked by a tap, so the browser's autoplay
//   rule can't silence it). ?hgvoice=ours = the old way: we play the ElevenLabs audio ourselves,
//   timed from HeyGen's "speak started" message (voice.ts), and HeyGen's sound stays off;
// - a WebSocket, where we send his voice (raw 24 kHz audio from ElevenLabs, in ~1 s pieces) and
//   get told when he starts and stops talking.
// HeyGen bills per minute while the session is open, so it's closed as soon as the call is left.

type Outcome = 'ended' | 'interrupted' | 'closed'

type Started = { session_id: string; livekit_url: string; livekit_client_token: string; ws_url: string; max_session_duration?: number }

type Message = {
  type?: string
  state?: string
  data?: { state?: string }
  source_event_id?: string | null
  error?: unknown
  warning?: unknown
}

const BYTES_PER_SECOND = 48000 // 24,000 samples of 2 bytes
const TEST = new URLSearchParams(typeof location !== 'undefined' ? location.search : '')
/** Play HeyGen's own lip-synced voice (default), or ours (?hgvoice=ours, see voice.ts). */
export const HEYGEN_OWN_VOICE = TEST.get('hgvoice') !== 'ours'

function browserName(): string {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : ''
  const m = ua.match(/(Edg|OPR|Firefox|Chrome|Version)\/(\d+)/)
  const name = !m ? 'other' : m[1] === 'Version' ? 'Safari' : m[1] === 'Edg' ? 'Edge' : m[1] === 'OPR' ? 'Opera' : m[1]
  const os = /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Mac/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : ''
  return `${name} ${m?.[2] ?? ''} ${os}`.trim()
}

function toBase64(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}

export class HeygenCall {
  private room: { disconnect(): Promise<void>; startAudio(): Promise<void> } | null = null
  private ws: WebSocket | null = null
  private sessionId = ''
  private keepAlive = 0
  private closed = false
  private utterance: string | null = null // id of what he's saying now (the first piece's event id)
  private open = false // more audio may still come for this utterance
  private waiters: ((o: Outcome) => void)[] = []
  /** performance.now() when he started saying the current utterance, null before. */
  startedAt: number | null = null
  /** Called when HeyGen starts moving his lips to the current utterance. */
  onSpeakStarted: (() => void) | null = null
  /** The session closed. unexpected = not by our stop() (HeyGen's time limit, the connection). */
  onClose: (unexpected: boolean) => void = () => undefined
  private stopping = false
  // HeyGen ends every session after a fixed time; it tells us how long when it starts (seconds).
  // 20 minutes on our plan if it doesn't say.
  private sessionAt = performance.now()
  private maxMs = 20 * 60_000
  /** performance.now() when HeyGen will end this session. */
  endsAt(): number {
    return this.sessionAt + this.maxMs
  }
  /** He is saying something right now (or more of it may still come). */
  get speaking(): boolean {
    return this.utterance !== null || this.open
  }
  get isClosed(): boolean {
    return this.closed
  }
  // Steps with timings ("3.2s room connected"), sent to the server log when it starts or fails.
  private t0 = performance.now()
  private steps: string[] = []
  private reported = false
  private ready = false
  // His voice as it comes from HeyGen, and how loud it was (to tell from the log if it was silent).
  private voiceTrack: MediaStreamTrack | null = null
  private voiceAudio: HTMLAudioElement | null = null
  private voiceNodes: AudioNode[] = []
  private voiceCtx: AudioContext | null = null
  private analyser: AnalyserNode | null = null
  private meter = 0
  private voicePeak = 0

  private mark(step: string) {
    if (this.steps.length < 40) this.steps.push(`${((performance.now() - this.t0) / 1000).toFixed(1)}s ${step}`)
  }

  private report(outcome: string, reason = '') {
    void fetch('/api/avatar/log', {
      method: 'POST',
      keepalive: true,
      headers: { 'content-type': 'application/json', ...accessHeaders() },
      body: JSON.stringify({ outcome, reason, steps: this.steps, browser: browserName() }),
    }).catch(() => undefined)
  }

  /** Why the start failed: logged on the server, then thrown on. */
  failed(err: unknown) {
    if (this.reported) return
    this.reported = true
    this.report('failed', String(err instanceof Error ? err.message : err))
  }

  /** Play HeyGen's own voice through `ctx` (our unlocked Web Audio). Safe to call again. */
  routeVoice(ctx: AudioContext) {
    if (!HEYGEN_OWN_VOICE || !this.voiceTrack || this.voiceCtx === ctx) return
    this.unrouteVoice()
    try {
      const source = ctx.createMediaStreamSource(new MediaStream([this.voiceTrack]))
      const analyser = ctx.createAnalyser()
      analyser.fftSize = 512
      source.connect(analyser)
      source.connect(ctx.destination)
      this.voiceNodes = [source, analyser]
      this.voiceCtx = ctx
      this.analyser = analyser
      if (ctx.state === 'suspended') void ctx.resume()
      this.mark('voice routed')
    } catch (err) {
      this.mark(`voice route failed: ${String(err).slice(0, 60)}`)
      // Last resort: let the <audio> element play it.
      if (this.voiceAudio) {
        this.voiceAudio.muted = false
        void this.voiceAudio.play().catch(() => undefined)
      }
    }
  }

  private unrouteVoice() {
    this.voiceNodes.forEach((n) => n.disconnect())
    this.voiceNodes = []
    this.voiceCtx = null
    this.analyser = null
  }

  // While he talks, note the loudest moment of HeyGen's voice (0 = silence).
  private measure() {
    window.clearInterval(this.meter)
    const buf = new Float32Array(512)
    this.meter = window.setInterval(() => {
      if (this.startedAt === null) return
      if (!this.analyser) return
      this.analyser.getFloatTimeDomainData(buf)
      for (const v of buf) this.voicePeak = Math.max(this.voicePeak, Math.abs(v))
    }, 100)
  }

  async start(video: HTMLVideoElement, audio: HTMLAudioElement, cancelled: () => boolean): Promise<void> {
    const res = await fetch('/api/avatar', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...accessHeaders() },
      // Test links to compare settings: ?hgq=very_high|high|medium and ?hgenc=VP8|H264.
      // ?hgmax=150: sessions end after 150 s, to see the next session take over without waiting 20 min.
      body: JSON.stringify({
        provider: 'heygen',
        quality: TEST.get('hgq') ?? undefined,
        encoding: TEST.get('hgenc') ?? undefined,
        maxSeconds: TEST.get('hgmax') ? Number(TEST.get('hgmax')) : undefined,
      }),
    })
    await checkLimit(res) // today's video sessions used up: a friendly DailyLimit message
    if (!res.ok) throw new Error(`HeyGen session ${res.status}`)
    const s = (await res.json()) as Started
    this.sessionId = s.session_id
    this.sessionAt = performance.now()
    if (typeof s.max_session_duration === 'number' && s.max_session_duration >= 120) this.maxMs = s.max_session_duration * 1000
    this.mark(`session (max ${s.max_session_duration ?? '?'} s)`)
    if (cancelled()) throw new Error('cancelled')

    const { Room, RoomEvent, Track } = await import('livekit-client')
    const room = new Room({ adaptiveStream: false, dynacast: false })
    this.room = room
    room.on(RoomEvent.ParticipantConnected, (p) => this.mark(`joined ${p.identity.slice(0, 20)}`))
    room.on(RoomEvent.TrackSubscriptionFailed, (sid) => this.mark(`track failed ${String(sid).slice(0, 12)}`))
    room.on(RoomEvent.ConnectionStateChanged, (st) => this.mark(`room ${st}`))
    const firstFrame = new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(() => reject(new Error('no video from HeyGen after 60 s')), 60000)
      room.on(RoomEvent.TrackSubscribed, (track) => {
        this.mark(`${track.kind} track`)
        if (track.kind === Track.Kind.Video) {
          track.attach(video)
          const shown = () => {
            this.mark('first frame')
            window.clearTimeout(timer)
            resolve()
          }
          if (video.readyState >= 2) shown()
          else video.addEventListener('loadeddata', shown, { once: true })
        } else if (track.kind === Track.Kind.Audio) {
          // The element itself stays silent (attach() unmutes it, so mute after): Chrome only lets a
          // call's audio into Web Audio while it's attached to an element. We play it via routeVoice.
          track.attach(audio)
          audio.muted = true
          this.voiceAudio = audio
          this.voiceTrack = track.mediaStreamTrack
          if (this.voiceCtx) {
            const ctx = this.voiceCtx
            this.voiceCtx = null
            this.routeVoice(ctx)
          }
        }
      })
      room.on(RoomEvent.Disconnected, (why) => {
        this.mark(`room closed ${why ?? ''}`)
        window.clearTimeout(timer)
        reject(new Error(`HeyGen room closed (${why ?? '?'})`))
        this.close()
      })
    })
    const socketReady = this.openSocket(s.ws_url)
    await room.connect(s.livekit_url, s.livekit_client_token)
    this.mark('room connected')
    await Promise.all([firstFrame, socketReady])
    this.measure()
    this.reported = true
    this.ready = true
    this.report('ready')
    // Without a sign of life HeyGen closes after 5 idle minutes; while the call is open, keep it.
    this.keepAlive = window.setInterval(() => this.send({ type: 'session.keep_alive' }), 60_000)
  }

  private openSocket(url: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url)
      this.ws = ws
      const timer = window.setTimeout(() => reject(new Error('HeyGen socket timed out after 60 s')), 60000)
      ws.onopen = () => this.mark('socket open')
      ws.onmessage = (e) => {
        let msg: Message
        try {
          msg = JSON.parse(String(e.data)) as Message
        } catch {
          return
        }
        const ours = !msg.source_event_id || msg.source_event_id === this.utterance
        switch (msg.type) {
          case 'session.state_updated': {
            const state = msg.state ?? msg.data?.state
            this.mark(`socket ${state}`)
            if (state === 'connected') {
              window.clearTimeout(timer)
              resolve()
            } else if (state === 'disconnected') this.close()
            break
          }
          case 'agent.speak_started':
            if (ours) {
              this.startedAt = performance.now()
              this.onSpeakStarted?.()
            }
            break
          case 'agent.speak_ended':
            if (ours) this.finish('ended')
            break
          case 'agent.speak_interrupted':
            if (ours) this.finish('interrupted')
            break
          case 'error':
            console.warn('HeyGen error:', msg.error ?? msg)
            this.mark(`error ${JSON.stringify(msg.error ?? '').slice(0, 80)}`)
            break
          case 'warning':
            console.info('HeyGen warning:', msg.warning ?? msg)
            break
        }
      }
      ws.onerror = () => {
        this.mark('socket error')
        window.clearTimeout(timer)
        reject(new Error('HeyGen socket error'))
      }
      ws.onclose = (e) => {
        this.mark(`socket closed ${e.code} ${e.reason.slice(0, 40)}`)
        window.clearTimeout(timer)
        reject(new Error(`HeyGen socket closed (${e.code})`))
        this.close()
      }
    })
  }

  private send(event: Record<string, unknown>) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(event))
  }

  private finish(outcome: Outcome) {
    this.utterance = null
    this.open = false
    const waiting = this.waiters
    this.waiters = []
    waiting.forEach((w) => w(outcome))
  }

  /** Adds audio (24 kHz 16-bit mono) to what he's saying, or starts a new utterance. */
  say(pcm: Uint8Array) {
    if (this.closed) return
    const even = pcm.length % 2 ? pcm.subarray(0, pcm.length - 1) : pcm
    for (let i = 0; i < even.length; i += BYTES_PER_SECOND) {
      const event: Record<string, unknown> = { type: 'agent.speak', audio: toBase64(even.subarray(i, i + BYTES_PER_SECOND)) }
      if (!this.open) {
        this.utterance = crypto.randomUUID()
        this.open = true
        this.startedAt = null
        event.event_id = this.utterance
      }
      this.send(event)
    }
  }

  /** No more audio for this utterance; resolves when he has said it all (or was cut off). */
  finishSaying(): Promise<Outcome> {
    if (this.closed) return Promise.resolve('closed')
    const done = new Promise<Outcome>((resolve) => this.waiters.push(resolve))
    if (this.open) {
      this.send({ type: 'agent.speak_end' })
      this.open = false
    } else if (!this.utterance) this.finish('ended')
    return done
  }

  /** Stop him at once (lips and voice). */
  interrupt() {
    if (this.utterance || this.open) this.send({ type: 'agent.interrupt' })
    this.startedAt = null
    this.finish('interrupted')
  }

  /** Hang up: closes the room and tells HeyGen to end the session (so it stops billing). */
  stop() {
    this.stopping = true
    // After a call that ran: one log line on how loud HeyGen's voice was (0 = we heard nothing).
    if (this.ready && HEYGEN_OWN_VOICE && !this.closed) {
      this.mark(`voice peak ${this.voicePeak.toFixed(3)}`)
      this.report('hung up')
    }
    if (this.sessionId) {
      void fetch('/api/avatar/stop', {
        method: 'POST',
        keepalive: true,
        headers: { 'content-type': 'application/json', ...accessHeaders() },
        body: JSON.stringify({ session_id: this.sessionId }),
      }).catch(() => undefined)
      this.sessionId = ''
    }
    this.close()
  }

  private close() {
    if (this.closed) return
    this.closed = true
    const unexpected = !this.stopping
    // A session that was running ended by itself: one log line with how long it ran and why.
    if (this.ready && unexpected) {
      this.mark(`ended by itself after ${Math.round((performance.now() - this.sessionAt) / 1000)} s`)
      this.report('dropped')
    }
    window.clearInterval(this.keepAlive)
    window.clearInterval(this.meter)
    this.unrouteVoice()
    try {
      this.ws?.close()
    } catch {
      /* already closed */
    }
    void this.room?.disconnect().catch(() => undefined)
    this.finish('closed')
    this.onClose(unexpected)
  }
}
