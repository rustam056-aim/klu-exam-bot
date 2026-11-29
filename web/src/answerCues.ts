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
// question, not answering it (he then rephrases; it isn't recorded as an exam answer).
export function asksAboutQuestion(heard: string): boolean {
  const t = clean(heard)
  if (!t || wordCount(t) > 25) return false
  return /\b(simplify|rephrase|other words|explain (the|that|this|your) question|(didn't|did not|don't|do not) (really )?(get|understand|catch)|what do you mean|not sure what you mean|can you clarify|say (it|that|this) again|repeat (the|that|your)? ?question|could you repeat|can you repeat)\b/.test(t)
}

// Ends like an unfinished sentence: a filler ("um"), a word that needs more after it ("and",
// "the", "around"), or a comma; or it's only fillers ("uh, yeah, okay"). The student most likely
// paused to think, so wait for the rest instead of sending it.
export function looksUnfinished(heard: string): boolean {
  const t = clean(heard).replace(/[.!?]+$/, '').trim()
  if (!t) return false
  if (/^((um+|uh+|er+|erm|hmm+|mm+|ah+|okay|ok|yeah|yes|so|well|right|i guess|i think|let me think|let's see|like)[ ,.]*)+$/.test(t)) return true
  if (/,$/.test(t)) return true
  return /\b(um+|uh+|er+|erm|hmm+|and|but|so|because|or|the|a|an|of|to|is|are|was|were|like|around|about|which|that|with|for|in|on|at|then|if|when|would be|should be|could be|maybe|basically|i mean)$/.test(t)
}
