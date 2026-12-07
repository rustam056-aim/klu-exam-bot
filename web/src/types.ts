export type Difficulty = 'easy' | 'medium' | 'hard'

export type PublicQuestion = {
  id: string
  session: number
  sessionLabel?: string
  tutor?: false // a module the AI tutor doesn't know yet (written practice only): no "Talk it through"
  topic: string
  type: 'MC' | 'Open'
  difficulty: Difficulty
  question: string
  options: Record<string, string> | null
}

export type NextResponse =
  | { done: true }
  | { done: false; question: PublicQuestion; remaining: number }

export type McResult = {
  id: string
  type: 'MC'
  verdict: 'correct' | 'wrong'
  correctOption: string
  explanation: string
  source: string
  sourceTime?: number // seconds into Alan's lecture
}

export type OpenResult = {
  id: string
  type: 'Open'
  // 'not_graded_yet' until Claude grading is switched on in the backend
  verdict: 'not_graded_yet' | 'correct' | 'partly' | 'wrong'
  keyPoints: string[]
  modelAnswer: string
  source: string
  sourceTime?: number
  pointsHit?: string[]
  pointsMissed?: string[]
  feedback?: string
}

export type AnswerResult = McResult | OpenResult

export type Verdict = 'correct' | 'partly' | 'wrong' | 'skipped'

export type Attempt = {
  question: PublicQuestion
  verdict: Verdict
  source: string
  hintsUsed: number
}

export type Settings = {
  session: string // 'all' or a session number
  difficulty: 'mixed' | Difficulty
  length: number
  voice: boolean // voice mode: big mic, answers by speaking, everything read aloud
  quick?: boolean // Quick 5: multiple choice only
  lengthPref?: number // the "questions per round" the student picked (length is cut to what a module has)
}

export type SessionInfo = {
  session: number
  label?: string
  tutor?: false // written practice only for now: no video chip (its slides aren't in the tutor's prompt yet)
  count: number
  byDifficulty?: Record<string, number>
}

// One line in the "Talk to Johannes" conversation.
export type ChatMessage = {
  role: 'user' | 'assistant'
  text: string
  sources?: string[] // e.g. ["S2 p14", "Video 65"]
  local?: boolean // shown on screen only (the greeting), never sent to the server
  wrap?: boolean // the wrap-up at the end: its sources are "look at these again"
  meta?: boolean // sent to the server but not shown (e.g. "I'm ready" when the exam starts)
  silent?: boolean // the student said nothing to his question: shown as "(no answer)"
}

// A practice question the student wants to talk through with the tutor.
export type ChatSeed = { question: string; answer: string }
