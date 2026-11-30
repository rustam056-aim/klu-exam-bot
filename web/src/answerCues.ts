// Small checks on what the student just said (the transcript of one utterance), used by the
// conversation and the oral exam (ChatView). Rustam's exam test, 29 Nov: thinking pauses cut one
// answer into two ("it should be around, um" ... "about 0.5%"), "Can I talk now?" was sent to the
// AI and recorded as an answer, and so was "Can you simplify the question?".

const clean = (heard: string) =>
  heard.toLowerCase().replace(/[’]/g, "'").replace(/[^a-z0-9%' ,.?!-]+/g, ' ').replace(/\s+/g, ' ').trim()
const wordCount = (t: string) => (t.match(/[a-z0-9%']+/g) ?? []).length

// "Can I talk now?", "Can you hear me?", "Is this on?": checking the mic, not answering. Only when
// hardly anything else was said ("Can I start with TCO, then tolls..." is an answer).
const HEARD_CUE =
  /\b(can i (talk|speak|start|answer|go)( now)?|can you hear me|do you hear me|are you (there|listening|hearing me)|is (it|this|the mic|my mic) (on|working)|am i on|should i (start|talk|speak|answer))\b/g
const FILLERS = /\b(um+|uh+|er+|erm|hmm+|mm+|ah+|okay|ok|yeah|yes|so|well|right|i guess|i think|like|sorry|hello|hi|now)\b/g
export function asksIfHeard(heard: string): boolean {
  const t = clean(heard)
  if (!t || !new RegExp(HEARD_CUE.source).test(t)) return false
  return wordCount(t.replace(HEARD_CUE, ' ').replace(FILLERS, ' ')) <= 3
}

// "Can you simplify the question?", "I didn't get it", "What do you mean?": asking about the
// question, not answering it (he then rephrases; it isn't recorded as an exam answer). Only the
// clear requests: "I don't understand why Scope 3 matters, but..." is an answer and must count.
export function asksAboutQuestion(heard: string): boolean {
  const t = clean(heard)
  if (!t || wordCount(t) > 25) return false
  return /\b((can|could) you (please )?(simplify|rephrase|repeat|clarify|explain the question|say (it|that|this) again|put it (differently|another way))|in other words|what do you mean|not sure what you mean|(didn't|did not|don't|do not) (really )?(get|understand|catch) (it|that|this|the question|you|what you mean)( at all)?\s*[,.!?]*$|repeat the question)/.test(t)
}

// Ends like an unfinished sentence: a filler ("um"), a word that needs more after it ("and",
// "the", "around"), or a comma; or it's only fillers ("uh, yeah, okay"). The student most likely
// paused to think, so wait for the rest instead of sending it.
export function looksUnfinished(heard: string): boolean {
  const t = clean(heard).replace(/[.!?]+$/, '').trim()
  if (!t) return false
  // Only fillers, with a real hesitation in them ("uh, yeah, okay"); a plain "Yes." or "Okay." is an answer.
  if (/^((um+|uh+|er+|erm|hmm+|mm+|ah+|okay|ok|yeah|yes|so|well|right|i guess|i think|let me think|let's see|like)[ ,.]*)+$/.test(t) && /\b(um+|uh+|er+|erm|hmm+|mm+|ah+|i guess|let me think|let's see)\b/.test(t)) return true
  if (/,$/.test(t)) return true
  return /\b(um+|uh+|er+|erm|hmm+|and|but|so|because|or|the|a|an|of|to|is|are|was|were|like|around|about|which|that|with|for|in|on|at|then|if|when|would be|should be|could be|maybe|basically|i mean)$/.test(t)
}

// "Can you repeat that?": he says just the question again, straight away: without his reaction to
// the last answer ("Good, okay..."), without lead-ins ("Let's move on.", "Let's move on to a new
// topic:"), after one short word, with at most a word or two changed. A case set-up before the
// question ("Imagine a logistics company...") stays. Done here, not by the AI, so the question itself
// stays the same (fair in the exam) and it's instant. (Rustam, 30 Nov: it repeated his whole phrase.)
const REPEAT_LEADS = ['Sure.', 'Of course.', 'Sure, once more:', 'No problem.']
const SETUP = /^(imagine|suppose|say|picture|let'?s say|consider|think of a|(a|an) ([a-z-]+ )?(company|retailer|carrier|shipper|logistics|forwarder|firm|manager|city|port|airline|client|customer|fleet|supplier|manufacturer))\b/i
const LEAD_IN_PREFIX = /\b(let'?s|move on|stay with|go on|new topic|next|simpler|actually|take your time|okay|alright|thank you|good)\b/i
let lastLead = -1
const REACTION = /^(good|great|nice|right|okay|ok|alright|all right|yes|yeah|no|exactly|correct|spot on|fair enough|fair|not quite|thanks|thank you|sure|well|perfect|interesting|hmm|so)\b[\s,.!:;–-]*/i
export function repeatLine(text: string, withLead = true): string {
  const sentences = text.replace(/\s+/g, ' ').trim().match(/[^.!?]+[.!?]+["”’)]*|[^.!?]+$/g)?.map((x) => x.trim()) ?? [text]
  let end = sentences.length - 1
  while (end > 0 && !sentences[end].includes('?')) end--
  // The question, plus up to two sentences of case set-up right before it ("Imagine you're advising...").
  let start = end
  while (start > 0 && end - start < 2 && SETUP.test(sentences[start - 1])) start--
  let ask = sentences[end]
  // "Let's move on to a new topic: what does...?" -> "What does...?"
  const colon = ask.indexOf(':')
  if (colon > 0 && LEAD_IN_PREFIX.test(ask.slice(0, colon)) && ask.slice(colon + 1).trim().length > 15) ask = ask.slice(colon + 1).trim()
  const trimmed = ask.replace(REACTION, '')
  if (trimmed.length > 15) ask = trimmed
  ask = ask.charAt(0).toUpperCase() + ask.slice(1)
  let question = [...sentences.slice(start, end), ask].join(' ')
  // A word or two different, so it doesn't sound like a recording.
  if (!withLead) return question
  question = question
    .replace(/\bCan you\b/, 'Could you')
    .replace(/\bWhat do you think\b/, 'What would you say')
  let i = Math.floor(Math.random() * REPEAT_LEADS.length)
  if (i === lastLead) i = (i + 1) % REPEAT_LEADS.length
  lastLead = i
  return `${REPEAT_LEADS[i]} ${question}`
}
