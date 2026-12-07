import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { NeedsCode, setAccessCode } from './access'
import { api } from './api'
import { FeedbackBox } from './FeedbackBox'
import { loadProgress, loadTalk, missedIds, resetProgress, sessionStats, talkStats } from './progress'
import type { SessionInfo, Settings } from './types'
import type { TalkMode } from './ChatView'
import { avatarEnabled, prefetchHeygen } from './talkingAvatar'

// The three ways to talk to Johannes, shown as buttons on the home screen.
const stroke = { fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round' } as const
const TALK_WAYS: { mode: TalkMode; name: string; text: string; icon: ReactNode }[] = [
  {
    mode: 'type',
    name: 'Type',
    text: 'Chat in writing',
    icon: (
      <svg viewBox="0 0 24 24" width="22" height="22" {...stroke}>
        <rect x="2.5" y="6" width="19" height="12" rx="2.5" />
        <path d="M6.5 10h.01M10 10h.01M13.5 10h.01M17 10h.01M7.5 14h9" />
      </svg>
    ),
  },
  {
    mode: 'talk',
    name: 'Talk',
    text: 'Out loud, in his voice',
    icon: (
      <svg viewBox="0 0 24 24" width="22" height="22" {...stroke}>
        <rect x="9" y="3" width="6" height="11" rx="3" />
        <path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21" />
      </svg>
    ),
  },
  {
    mode: 'video',
    name: 'Video',
    text: 'Face to face with him',
    icon: (
      <svg viewBox="0 0 24 24" width="22" height="22" {...stroke}>
        <rect x="2.5" y="6" width="13" height="12" rx="2.5" />
        <path d="m15.5 10.5 6-3.5v10l-6-3.5" />
      </svg>
    ),
  },
]

// The four ways to do the oral exam (Prof. Meuer, 27 Nov): the new video first.
const EXAM_WAYS: { key: string; mode: TalkMode; video?: boolean; name: string; text: string; prime?: boolean }[] = [
  { key: 'heygen', mode: 'video', video: true, name: 'Video', text: 'Face to face with him', prime: true },
  { key: 'talk', mode: 'talk', name: 'Talk', text: 'Out loud, in his voice' },
  { key: 'type', mode: 'type', name: 'Type', text: 'In writing' },
]

type Option<T extends string> = { value: T; label: string }

function Choice<T extends string>(props: {
  legend: string
  name: string
  value: T
  options: Option<T>[]
  onChange: (value: T) => void
}) {
  return (
    <fieldset className="choice">
      <legend>{props.legend}</legend>
      <div className="choice-row">
        {props.options.map((o) => (
          <label key={o.value} className={o.value === props.value ? 'is-on' : undefined}>
            <input
              type="radio"
              name={props.name}
              value={o.value}
              checked={o.value === props.value}
              onChange={() => props.onChange(o.value)}
            />
            {o.label}
          </label>
        ))}
      </div>
    </fieldset>
  )
}

// The first two screens:
//   home     = pick one of two ways to study: talk to Johannes, or practise by module
//   practice = the modules (sessions, guest lectures, readings) with your progress on each
export function StartScreen({
  screen,
  initial,
  onStart,
  onChat,
  onExam,
  onScreen,
}: {
  screen: 'home' | 'practice'
  initial: Settings
  onStart: (s: Settings, onlyIds?: string[]) => void
  onChat: (mode: TalkMode, topic?: { session: number; label: string }, level?: 'easy' | 'medium' | 'hard') => void
  onExam: (mode: TalkMode) => void
  onScreen: (screen: 'home' | 'practice') => void
}) {
  const [settings, setSettings] = useState(() => {
    // The level picked on the home card (Mixed / Easy / Medium / Hard) is remembered in this browser.
    const saved = typeof localStorage !== 'undefined' ? localStorage.getItem('practiceLevel') : null
    const difficulty = saved === 'mixed' || saved === 'easy' || saved === 'medium' || saved === 'hard' ? saved : initial.difficulty
    return { ...initial, difficulty, length: initial.lengthPref ?? initial.length, quick: false }
  })
  const chooseLevel = (difficulty: Settings['difficulty']) => {
    setSettings((s) => ({ ...s, difficulty }))
    try {
      localStorage.setItem('practiceLevel', difficulty)
    } catch {
      /* private mode: just not remembered */
    }
  }
  const [progress, setProgress] = useState(loadProgress)
  const [talk, setTalk] = useState(loadTalk)
  const [sessions, setSessions] = useState<SessionInfo[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [needCode, setNeedCode] = useState(false)
  const [codeInput, setCodeInput] = useState('')
  const [codeError, setCodeError] = useState<string | null>(null)
  // The video way (HeyGen), once HeyGen is set up on the server (asked once the code is in).
  const [heygenAvailable, setHeygenAvailable] = useState(false)
  // Practise by module: on video with Johannes, or typed exam-style questions (quick, anywhere, no
  // video minutes). Remembered in this browser.
  const [practiceMode, setPracticeMode] = useState<'video' | 'type'>(() =>
    typeof localStorage !== 'undefined' && localStorage.getItem('modulePractice') === 'type' ? 'type' : 'video',
  )
  const choosePractice = (m: 'video' | 'type') => {
    setPracticeMode(m)
    try {
      localStorage.setItem('modulePractice', m)
    } catch {
      /* private mode: just not remembered */
    }
  }
  useEffect(() => {
    if (!sessions) return
    void avatarEnabled().then((on) => {
      setHeygenAvailable(on)
      if (on) prefetchHeygen()
    })
  }, [sessions])

  function load(afterCodeEntry = false) {
    api
      .sessions()
      .then((s) => {
        setSessions(s)
        setNeedCode(false)
      })
      .catch((e) => {
        if (e instanceof NeedsCode) {
          setNeedCode(true)
          if (afterCodeEntry) setCodeError('That code didn’t work. Check it and try again.')
        } else {
          setError('The practice server is not responding. Reload the page in a minute.')
        }
      })
  }

  useEffect(() => load(), [])

  if (needCode) {
    return (
      <section className="start">
        <h1>Practise for the Sustainable Logistics exam</h1>
        <p className="lede">Enter the access code from the course page on Moodle to start.</p>
        <form
          className="card settings"
          onSubmit={(e) => {
            e.preventDefault()
            setCodeError(null)
            setAccessCode(codeInput)
            load(true)
          }}
        >
          <label className="code-field">
            <span>Access code</span>
            <input
              value={codeInput}
              onChange={(e) => setCodeInput(e.target.value)}
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              autoFocus
            />
          </label>
          {codeError && (
            <p className="error" role="alert">
              {codeError}
            </p>
          )}
          <button className="btn primary" type="submit" disabled={!codeInput.trim()}>
            Continue
          </button>
        </form>
      </section>
    )
  }

  const all = sessions ?? []
  const totalQuestions = all.reduce((n, s) => n + s.count, 0)
  const tried = Object.keys(progress).length
  const right = Object.values(progress).filter((p) => p.verdict === 'correct').length
  const talked = talkStats(talk)
  const missed = missedIds(progress)

  const ALL = 999 // "All" stays "All" for whichever module you start
  const availableIn = (s: SessionInfo) =>
    settings.difficulty === 'mixed' ? s.count : (s.byDifficulty?.[settings.difficulty] ?? s.count)
  const startModule = (session: string, available: number) => {
    if (available > 0) {
      onStart({ ...settings, session, length: Math.min(settings.length, available), lengthPref: settings.length, quick: false })
    }
  }

  const everythingAvailable = all.reduce((n, m) => n + availableIn(m), 0)
  // Practise a module (or anything): a video conversation when the video is set up, else Talk
  // (his photo and voice).
  const practise = (topic?: { session: number; label: string }) => {
    onChat(heygenAvailable ? 'video' : 'talk', topic, settings.difficulty === 'mixed' ? undefined : settings.difficulty)
  }

  if (screen === 'home') {
    return (
      <section className="start">
        <h1>Practise for the Sustainable Logistics exam</h1>
        <p className="lede">Do a practice oral exam with Johannes, or let him quiz you on one module.</p>

        <div className="modes">
          <div className="card mode mode-talk">
            <span className="card-icon card-icon-talk" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="26" height="26">
                <path
                  d="M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v8a2.5 2.5 0 0 1-2.5 2.5H11l-4.6 3.9a.6.6 0 0 1-1-.46V16A2.5 2.5 0 0 1 4 13.5z"
                  fill="currentColor"
                />
              </svg>
            </span>
            <span className="mode-title">
              Oral exam <span className="tag">10 min</span>
            </span>
            <span className="mode-text">
              Like the real thing: he asks about the lectures, with follow-up questions. Practice grade at the end. Pick how:
            </span>
            <div className="talk-ways">
              {EXAM_WAYS.filter((w) => !w.video || heygenAvailable).map((w) => (
                <button
                  key={w.key}
                  className={`talk-way${w.prime ? ' is-prime' : ''}`}
                  type="button"
                  disabled={!sessions}
                  onClick={() => onExam(w.mode)}
                >
                  <span className="talk-way-icon" aria-hidden="true">
                    {TALK_WAYS.find((t) => t.mode === w.mode)?.icon}
                  </span>
                  <span className="talk-way-name">{w.name}</span>
                  <span className="talk-way-text">{w.text}</span>
                </button>
              ))}
            </div>
            <p className="headphones-note">
              <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M3 18v-6a9 9 0 0 1 18 0v6" />
                <path d="M21 19a2 2 0 0 1-2 2h-1v-6h3zM3 19a2 2 0 0 0 2 2h1v-6H3z" />
              </svg>
              <span>
                <strong>Use headphones</strong>, ideally with a mic. In a room with others, a laptop mic picks up your neighbours.
              </span>
            </p>
            <span className="mode-stat">The grade is an estimate by the AI, not your real grade</span>
          </div>

          <div className="card mode mode-practice">
            <span className="card-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
                <path d="M9 6h11M9 12h11M9 18h11" />
                <circle cx="4.5" cy="6" r="1.3" fill="currentColor" stroke="none" />
                <circle cx="4.5" cy="12" r="1.3" fill="currentColor" stroke="none" />
                <circle cx="4.5" cy="18" r="1.3" fill="currentColor" stroke="none" />
              </svg>
            </span>
            <span className="mode-title">Practise by module</span>
            <div className="seg practice-seg" role="tablist" aria-label="How to practise">
              {(['video', 'type'] as const).map((m) => (
                <button key={m} type="button" role="tab" aria-selected={practiceMode === m} onClick={() => choosePractice(m)}>
                  <span aria-hidden="true">{TALK_WAYS.find((t) => t.mode === m)?.icon}</span>
                  {m === 'video' ? 'Video' : 'Type'}
                </button>
              ))}
            </div>
            <div className="seg level-seg" role="radiogroup" aria-label="Level">
              {(['mixed', 'easy', 'medium', 'hard'] as const).map((d) => (
                <button key={d} type="button" role="radio" aria-checked={settings.difficulty === d} onClick={() => chooseLevel(d)}>
                  {d.charAt(0).toUpperCase() + d.slice(1)}
                </button>
              ))}
            </div>
            <span className="mode-text">
              {practiceMode === 'video'
                ? 'Johannes quizzes you on one module, face to face on video. Pick a module:'
                : 'Exam-style questions with hints, feedback and the source slide. Quick to do anywhere. Pick a module:'}
            </span>
            <div className="map-chips">
              {sessions ? (
                <>
                  <button
                    type="button"
                    className="map-chip"
                    onClick={() => (practiceMode === 'video' ? practise() : startModule('all', everythingAvailable))}
                  >
                    {practiceMode === 'video' ? 'Any topic' : 'All modules'}
                  </button>
                  {all.map((m) => {
                    const label = m.label ?? `Session ${m.session}`
                    if (practiceMode === 'video') {
                      if (m.tutor === false) return null // the tutor doesn't know this module yet (written practice only)
                      const st = talkStats(talk, m.session)
                      return (
                        <button
                          key={m.session}
                          type="button"
                          className="map-chip"
                          title={label}
                          aria-label={`${label}: ${st.answered ? `${st.right} of ${st.answered} of his questions right` : 'not practised yet'}`}
                          onClick={() => practise({ session: m.session, label })}
                          style={{
                            ['--right' as string]: `${st.answered ? (100 * st.right) / st.answered : 0}%`,
                            ['--tried' as string]: st.answered ? '100%' : '0%',
                          }}
                        >
                          {shortName(m)}
                          {st.answered > 0 && (
                            <span className="map-count" aria-hidden="true">
                              {st.right}/{st.answered}
                            </span>
                          )}
                        </button>
                      )
                    }
                    const st = sessionStats(progress, m.session)
                    const available = availableIn(m)
                    const done = st.right >= m.count && m.count > 0
                    return (
                      <button
                        key={m.session}
                        type="button"
                        className={`map-chip${done ? ' is-done' : ''}`}
                        disabled={available === 0}
                        title={label}
                        aria-label={`${label}: ${st.tried ? `${st.right} of ${m.count} right` : `${m.count} questions`}`}
                        onClick={() => startModule(String(m.session), available)}
                        style={{
                          ['--right' as string]: `${m.count ? (100 * st.right) / m.count : 0}%`,
                          ['--tried' as string]: `${m.count ? (100 * st.tried) / m.count : 0}%`,
                        }}
                      >
                        {shortName(m)}
                        {(done || st.tried > 0) && (
                          <span className="map-count" aria-hidden="true">
                            {done ? '✓' : `${st.right}/${m.count}`}
                          </span>
                        )}
                      </button>
                    )
                  })}
                </>
              ) : (
                [86, 86, 86, 56, 68, 74, 126, 128, 88, 112].map((w, i) => <span key={i} className="map-chip is-loading" style={{ width: w }} />)
              )}
            </div>
            {practiceMode === 'type' && (
              <button
                className="quick-go"
                type="button"
                disabled={!sessions}
                onClick={() =>
                  onStart({ ...settings, session: 'all', difficulty: 'mixed', length: 5, lengthPref: settings.length, quick: true })
                }
              >
                <span className="quick-go-name">Quick 5</span>
                <span className="quick-go-text">5 questions from everything · 3 min</span>
              </button>
            )}
            <span className="mode-stat">
              {practiceMode === 'video'
                ? talked.answered > 0
                  ? `So far: ${talked.right} of ${talked.answered} of his questions right`
                  : 'He answers in Prof. Meuer’s voice'
                : tried > 0
                  ? `So far: ${tried} of ${totalQuestions} questions tried, ${right} right`
                  : sessions
                    ? `${totalQuestions} questions in ${all.length} modules`
                    : 'Loading…'}
            </span>
            {practiceMode === 'type' && (
              <button className="mode-more" type="button" disabled={!sessions} onClick={() => onScreen('practice')}>
                All modules and options <span aria-hidden="true">→</span>
              </button>
            )}
          </div>
        </div>

        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <div className="feedback-row">
          <FeedbackBox where="home" />
        </div>
        <p className="fineprint">
          Everything comes only from this year&rsquo;s course material. This is practice, not the real exam.
        </p>
      </section>
    )
  }

  // ---------- Practise by module ----------
  const lengthLabel = settings.length >= ALL ? 'all questions' : `${settings.length} questions`
  const difficultyLabel = settings.difficulty === 'mixed' ? 'mixed difficulty' : settings.difficulty
  const everything = all.reduce((n, s) => n + availableIn(s), 0)

  return (
    <section className="start">
      <button className="btn ghost sm back" type="button" onClick={() => onScreen('home')}>
        <span aria-hidden="true">←</span> Back
      </button>
      <h1>Practise by module</h1>
      <p className="lede">Pick a module to start. Your progress stays in this browser.</p>

      <div className="card quick-card">
        <span className="card-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="24" height="24">
            <path d="M13 2 4.5 13.5H11L10 22l8.5-11.5H12z" fill="currentColor" />
          </svg>
        </span>
        <div className="quick-text">
          <h2>Quick 5</h2>
          <p>Five multiple-choice questions from everything so far. About three minutes, good for the bus.</p>
        </div>
        <button
          className="btn primary"
          type="button"
          disabled={!sessions}
          onClick={() =>
            onStart({ ...settings, session: 'all', difficulty: 'mixed', length: 5, lengthPref: settings.length, quick: true })
          }
        >
          Start Quick 5
        </button>
      </div>

      <div className="card">
        <div className="modules-head">
          <h2>Modules</h2>
          <details className="options">
            <summary>
              Options: {difficultyLabel}, {lengthLabel}, {settings.voice ? 'talking' : 'typing'}
            </summary>
            <div className="settings options-body">
              <Choice
                legend="Difficulty"
                name="difficulty"
                value={settings.difficulty}
                options={[
                  { value: 'mixed', label: 'Mixed' },
                  { value: 'easy', label: 'Easy' },
                  { value: 'medium', label: 'Medium' },
                  { value: 'hard', label: 'Hard' },
                ]}
                onChange={(difficulty) => setSettings({ ...settings, difficulty })}
              />
              <Choice
                legend="Questions per round"
                name="length"
                value={String(settings.length >= ALL ? ALL : settings.length)}
                options={[
                  { value: '5', label: '5' },
                  { value: '10', label: '10' },
                  { value: '15', label: '15' },
                  { value: String(ALL), label: 'All' },
                ]}
                onChange={(n) => setSettings({ ...settings, length: Number(n) })}
              />
              <Choice
                legend="How you answer"
                name="mode"
                value={settings.voice ? 'voice' : 'type'}
                options={[
                  { value: 'type', label: 'Type and tap' },
                  { value: 'voice', label: 'Talk (voice mode)' },
                ]}
                onChange={(m) => setSettings({ ...settings, voice: m === 'voice' })}
              />
            </div>
          </details>
        </div>

        <ul className="modules">
          <li>
            <button className="module" type="button" disabled={!sessions || everything === 0} onClick={() => startModule('all', everything)}>
              <span className="module-name">Everything, mixed</span>
              <ModuleBar right={right} tried={tried} count={totalQuestions} />
              <span className="module-count">{tried === 0 ? `${totalQuestions} questions` : `${right} of ${totalQuestions} right`}</span>
              <span className="module-go" aria-hidden="true">→</span>
            </button>
          </li>
          {all.map((s) => {
            const st = sessionStats(progress, s.session)
            const withJohannes = talkStats(talk, s.session)
            const available = availableIn(s)
            return (
              <li key={s.session}>
                <button
                  className="module"
                  type="button"
                  disabled={available === 0}
                  onClick={() => startModule(String(s.session), available)}
                >
                  <span className="module-name">
                    {s.label ?? `Session ${s.session}`}
                    {withJohannes.answered > 0 && (
                      <small>
                        With Johannes: {withJohannes.right} of {withJohannes.answered} right
                      </small>
                    )}
                  </span>
                  <ModuleBar right={st.right} tried={st.tried} count={s.count} />
                  <span className="module-count">
                    {available === 0
                      ? `no ${settings.difficulty} questions`
                      : st.tried === 0
                        ? `${s.count} questions`
                        : `${st.right} of ${s.count} right`}
                  </span>
                  <span className="module-go" aria-hidden="true">→</span>
                </button>
              </li>
            )
          })}
        </ul>

        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {(missed.length > 0 || tried > 0 || talked.answered > 0) && (
          <div className="actions">
            {missed.length > 0 && (
              <button
                className="btn secondary"
                type="button"
                onClick={() =>
                  onStart({ ...settings, session: 'all', difficulty: 'mixed', lengthPref: settings.length, quick: false }, missed)
                }
              >
                Practise the {missed.length} you missed
              </button>
            )}
            <button
              className="btn ghost"
              type="button"
              onClick={() => {
                resetProgress()
                setProgress({})
                setTalk([])
              }}
            >
              Reset my progress
            </button>
          </div>
        )}
      </div>

      <p className="fineprint">Questions come only from the course material. This is practice, not the real exam.</p>
    </section>
  )
}

// A short name for the module chips on the home screen ("MAN", "Elkington"); the full name is the tooltip.
function shortName(s: SessionInfo) {
  const label = s.label ?? `Session ${s.session}`
  return label
    .replace(/^Guest lecture:\s*/, '')
    .replace(/^Alan McKinnon videos$/, 'McKinnon videos')
    .replace(/^Reading:\s*/, '')
    .replace(/\s*\([^)]*\)\s*$/, '')
}

// Green = right, amber = tried but not right yet.
function ModuleBar({ right, tried, count }: { right: number; tried: number; count: number }) {
  const pct = (n: number) => `${count > 0 ? (100 * n) / count : 0}%`
  return (
    <span className="progress-bar" role="img" aria-label={`${right} right and ${tried - right} not yet, out of ${count}`}>
      <span className="progress-right" style={{ width: pct(right) }} />
      <span className="progress-tried" style={{ width: pct(tried - right) }} />
    </span>
  )
}
