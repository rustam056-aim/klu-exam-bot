// Access code shared on Moodle. Stored in the browser so students type it only once.
const KEY = 'accessCode'
let code = ''

try {
  code = localStorage.getItem(KEY) ?? ''
} catch {
  /* private mode: keep it in memory only */
}

export function setAccessCode(value: string) {
  code = value.trim()
  try {
    localStorage.setItem(KEY, code)
  } catch {
    /* private mode */
  }
}

// A random id for this browser, so the daily limits count per student (no name, nothing personal).
let device = ''
try {
  device = localStorage.getItem('device') ?? ''
  if (!device) {
    device = crypto.randomUUID()
    localStorage.setItem('device', device)
  }
} catch {
  /* private mode: a new id for this visit */
}
if (!device) device = Math.random().toString(36).slice(2) + Date.now().toString(36)

export function accessHeaders(): Record<string, string> {
  return { ...(code ? { 'x-access-code': code } : {}), 'x-device': device }
}

// For image URLs (an <img> can't send headers).
export function accessQuery(): string {
  return code ? `?c=${encodeURIComponent(code)}` : ''
}

export class NeedsCode extends Error {}

// The student has used today's share (voice, conversation, video...). Resets the next day (UTC).
// Each message says which part is used up and what still works, so nobody is left stuck.
const MINE: Record<string, string> = {
  voice: 'You’ve used today’s voice time. You can keep going by typing; his voice is back tomorrow.',
  listen: 'You’ve used today’s recordings. You can keep going by typing; the mic is back tomorrow.',
  chat: 'You’ve talked with Johannes a lot today, so the conversation is done for today. The written practice questions still work, and he’s back tomorrow.',
  practice: 'You’ve checked a lot of answers today, so this part is done for today. You can still talk to Johannes, and it’s back tomorrow.',
  avatar: 'You’ve used today’s video sessions, so we’ll carry on with voice. The video is back tomorrow.',
  trial: 'Thanks, we already have your answers from today.',
}
const EVERYONE: Record<string, string> = {
  voice: 'So many students practised today that his voice is resting until tomorrow. You can keep going by typing.',
  listen: 'So many students practised today that the mic is resting until tomorrow. You can keep going by typing.',
  chat: 'So many students talked with Johannes today that he’s resting until tomorrow. The written practice questions still work.',
  avatar: 'So many students used the video today that it’s resting until tomorrow, so we’ll carry on with voice.',
}

export class DailyLimit extends Error {
  kind: string
  // everyone = the limit for the whole site (all students together) is reached, not just yours
  constructor(kind: string = '', everyone = false) {
    super(
      everyone
        ? (EVERYONE[kind] ?? 'So many students practised today that this part is resting until tomorrow. Sorry about that!')
        : (MINE[kind] ?? 'You’ve reached today’s limit for this part. It’s back tomorrow.'),
    )
    this.kind = kind
  }
}

// Throws DailyLimit for a "daily limit" answer from the server.
export async function checkLimit(res: Response) {
  if (res.status !== 429) return
  const body = (await res.json().catch(() => ({}))) as { kind?: string; everyone?: boolean }
  throw new DailyLimit(body.kind, body.everyone === true)
}
