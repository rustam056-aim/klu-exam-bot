import { DailyLimit, accessHeaders } from './access'
import { HeygenCall } from './heygenAvatar'

// The talking avatar: HeyGen's LiveAvatar (heygenAvatar.ts), a live video of Prof. Meuer whose lips
// move with his voice. The HeyGen key stays on our server (/api/avatar opens each session). The video
// code is only loaded when needed. If anything goes wrong, the conversation carries on in Talk (his
// photo and voice) with one line saying so. (Simli, the first video version, was removed on 29 Nov.)

// reconnecting = the HeyGen session ended by itself (time limit, connection) and a new one is on its way
export type AvatarState = 'off' | 'starting' | 'live' | 'reconnecting' | 'failed'

// ?debug=1: watch the video connections, so the meter on the call (Avatar.tsx) can show what arrives
// from the network (frames, packet loss, jitter).
export const videoPeers: RTCPeerConnection[] = []
if (typeof window !== 'undefined' && window.RTCPeerConnection && new URLSearchParams(location.search).get('debug') === '1') {
  const Original = window.RTCPeerConnection
  const Watched = function (this: unknown, ...args: ConstructorParameters<typeof RTCPeerConnection>) {
    const pc = new Original(...args)
    videoPeers.push(pc)
    return pc
  } as unknown as typeof RTCPeerConnection
  Watched.prototype = Original.prototype
  Object.assign(Watched, Original)
  window.RTCPeerConnection = Watched
}

let heygen: HeygenCall | null = null
// Why the video last failed, shown in small print on the "couldn't start" screen.
let failReason = ''
export function avatarFailReason(): string {
  return failReason
}
// The one line the student sees when the conversation switches to voice because of it.
let failNote = ''
export function avatarFailNote(): string {
  return failNote || 'The video couldn’t connect, so we’ll carry on with voice.'
}

// HeyGen ends a session after a fixed time (20 minutes on our plan; HeyGen tells us the number when
// it starts). So a little before that, a fresh session is started out of sight in the second
// video slot, and it takes over at the next moment he isn't talking: no gap, no "connecting".
// If a session ends anyway (the connection dropped), a new one is started by itself; meanwhile
// his voice comes from the normal speakers and you see his photo.
export type AvatarSlot = { video: HTMLVideoElement; audio: HTMLAudioElement }
let slots: AvatarSlot[] = []
let liveSlot = 0 // which slot's video is on screen
const slotListeners = new Set<(slot: number) => void>()
export function onLiveSlot(listener: (slot: number) => void): () => void {
  slotListeners.add(listener)
  listener(liveSlot)
  return () => {
    slotListeners.delete(listener)
  }
}
function setLiveSlot(next: number) {
  liveSlot = next
  slotListeners.forEach((l) => l(next))
}
let spare: HeygenCall | null = null // the next session, getting ready (or ready) to take over
let renewTimer = 0
const RENEW_LEAD_MS = 100_000 // start the next session this long before HeyGen ends the current one
const reasonOf = (err: unknown) => String(err instanceof Error ? err.message : err).slice(0, 140)
export function heygenCall(): HeygenCall | null {
  return heygen
}
let state: AvatarState = 'off'
let attempt = 0 // bumps on every start/stop, so a slow start that was cancelled doesn't come alive
const listeners = new Set<(s: AvatarState) => void>()

function setState(next: AvatarState) {
  state = next
  listeners.forEach((l) => l(next))
}

export function onAvatarChange(listener: (s: AvatarState) => void): () => void {
  listeners.add(listener)
  listener(state)
  return () => {
    listeners.delete(listener)
  }
}

// Is the call on screen? While it's hidden (Talk or Type tab), the connection stays but his voice
// plays through the normal speakers.
let active = false
let hiddenTimer = 0
export function setAvatarActive(on: boolean) {
  active = on
  window.clearTimeout(hiddenTimer)
  // HeyGen costs per minute while open: hang up when the call has been hidden for 30 s.
  if (!on && (heygen || spare)) hiddenTimer = window.setTimeout(() => !active && (heygen || spare) && stopAvatar(), 30_000)
}

export function avatarLive(): boolean {
  return active && state === 'live' && heygen !== null
}

// Is the video set up on the server (HeyGen key and avatar)? Asked once per visit.
let setup: Promise<boolean> | null = null
export function avatarEnabled(): Promise<boolean> {
  if (setup) return setup
  const asking = fetch('/api/avatar', { headers: accessHeaders() })
    .then((r) => {
      if (r.status === 401) setup = null // no access code yet: ask again later
      return r.ok ? r.json() : {}
    })
    .then((d: { heygen?: boolean }) => d.heygen === true)
    .catch(() => {
      setup = null
      return false
    })
  setup = asking
  return asking
}

// Before his first words: wait for the video to connect (HeyGen often takes 10-20 s), so he
// greets with his face. If it fails, he greets with his voice straight away. (Until 1 Dec the
// page waited only 9 s: the exam welcome then came from the speakers, the video appeared 2-3 s
// later and his lips stayed still for the rest of the welcome.)
export async function readyToGreet(maxMs = 25_000): Promise<void> {
  if (!(await avatarEnabled())) return
  await new Promise<void>((resolve) => {
    const timer = window.setTimeout(done, maxMs)
    const off = onAvatarChange((s) => {
      if (s === 'live' || s === 'failed') done()
    })
    function done() {
      window.clearTimeout(timer)
      off()
      resolve()
    }
  })
}

// Load the video code ahead of time (on the home screen), so the video connects faster. It's
// about 170 kB, so only once the page is idle, and not on a phone in data-saver mode.
function whenIdle(load: () => void) {
  if ((navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData) return
  const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }
  if (w.requestIdleCallback) w.requestIdleCallback(load, { timeout: 4000 })
  else window.setTimeout(load, 1500)
}

export function prefetchHeygen() {
  whenIdle(() => void import('livekit-client').catch(() => undefined))
}

function noteFor(err: unknown, reconnect: boolean): string {
  if (err instanceof DailyLimit) return err.message
  return reconnect
    ? 'The video connection ended, so we’ll carry on with voice.'
    : 'The video couldn’t connect, so we’ll carry on with voice.'
}

// Open a HeyGen session in `slot` and put it on screen.
async function openHeygen(slot: number, reconnect: boolean): Promise<boolean> {
  const target = slots[slot] ?? slots[0]
  if (!target) return false
  const mine = ++attempt
  setState(reconnect ? 'reconnecting' : 'starting')
  const call = new HeygenCall()
  try {
    await call.start(target.video, target.audio, () => mine !== attempt)
    if (mine !== attempt) {
      call.stop()
      return false
    }
    call.onClose = (unexpected) => lost(call, unexpected)
    heygen = call
    setLiveSlot(slots[slot] ? slot : 0)
    setState('live')
    planRenewal(call)
    return true
  } catch (err) {
    if (mine === attempt) call.failed(err) // into the server log (wrangler tail), with the steps it got to
    call.stop()
    console.warn('HeyGen avatar could not start, carrying on with voice:', err)
    failReason = `HeyGen: ${reasonOf(err)}`
    failNote = noteFor(err, reconnect)
    if (mine === attempt) setState('failed')
    return false
  }
}

// A session closed. Ours on purpose (stop): nothing to do. By itself (HeyGen's time limit, the
// connection): the waiting spare takes over, or a new one is started while the call is on screen.
function lost(call: HeygenCall, unexpected: boolean) {
  if (call === spare) {
    spare = null
    if (!heygen && unexpected && active) void openHeygen(liveSlot, true)
    return
  }
  if (call !== heygen) return
  heygen = null
  window.clearTimeout(renewTimer)
  if (!unexpected) return setState('off')
  if (spare) return setState('reconnecting') // the next session is on its way; renew() swaps it in
  if (active) void openHeygen(liveSlot, true)
  else setState('off') // hidden: it reconnects when the Video tab is shown again
}

function planRenewal(call: HeygenCall) {
  window.clearTimeout(renewTimer)
  const wait = call.endsAt() - RENEW_LEAD_MS - performance.now()
  renewTimer = window.setTimeout(() => void renew(call), Math.max(0, wait))
}

// Start the next session out of sight; swap it in when he isn't talking.
async function renew(old: HeygenCall) {
  if (heygen !== old || spare || slots.length < 2) return
  if (!active) {
    // Hidden right now: check again soon (if it stays hidden, it hangs up anyway).
    renewTimer = window.setTimeout(() => void renew(old), 10_000)
    return
  }
  const slot = 1 - liveSlot
  const call = new HeygenCall()
  spare = call
  try {
    await call.start(slots[slot].video, slots[slot].audio, () => spare !== call)
  } catch (err) {
    call.failed(err)
    call.stop()
    if (spare !== call) return
    spare = null
    if (!heygen) {
      // The old session ended while this one was starting, and this one failed too.
      failReason = `HeyGen: ${reasonOf(err)}`
      failNote = noteFor(err, true)
      setState('failed')
    }
    return
  }
  if (spare !== call) return call.stop()
  call.onClose = (unexpected) => lost(call, unexpected)
  const swap = () => {
    if (spare !== call) return
    if (heygen?.speaking) {
      window.setTimeout(swap, 250)
      return
    }
    spare = null
    const before = heygen
    heygen = call
    setLiveSlot(slot)
    setState('live')
    planRenewal(call)
    before?.stop()
  }
  swap()
}

export async function startAvatar(...given: AvatarSlot[]): Promise<boolean> {
  slots = given
  return heygen ? true : openHeygen(liveSlot, false)
}

export function stopAvatar() {
  attempt++
  window.clearTimeout(renewTimer)
  const h = heygen
  const next = spare
  heygen = null
  spare = null
  h?.stop()
  next?.stop()
  setLiveSlot(0)
  setState('off')
}

// Closing the tab: hang up HeyGen too (it bills while open).
if (typeof window !== 'undefined') window.addEventListener('pagehide', () => (heygen || spare) && stopAvatar())

// Stop him mid-sentence: throw away everything he hasn't said yet.
export function clearAvatar() {
  heygen?.interrupt()
}
