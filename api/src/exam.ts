import { knowledge } from './chat';
import type { ChatQuestion } from './chat';
import { withRetry } from './retry';
import { materialFor } from './material';

// After the practice oral exam: a practice grade on the KLU scale (1.0 best, 4.0 pass, 5.0 fail),
// judged against the course material, with a short comment per answer. Clearly an estimate,
// never the real grade.

// sources: the slides/videos his question was asked from ("S1 p28", "Video 65"), sent by the page.
export type ExamTurnIn = { question: string; answer: string; sources?: string[] };
export type ExamGrade = {
  grade: number;
  verdict: string;
  answers: { result: 'right' | 'partly' | 'wrong' | 'beyond' | 'skip'; comment: string; module: string; topic: string }[];
};

// The practice grade comes from the per-answer judgments, on a fixed scale (Rustam's test, 29 Nov:
// the AI picked 5.0 for 3 right, 6 partly, 3 wrong). Points: right 1, partly 0.5, wrong 0 ("I don't
// know" and silence count as wrong); "skip" and "beyond" don't count either way. Share of points
// -> grade, the usual German university steps with 50% = 4.0 (pass). With fewer than 4 judged
// answers the best grade is 3.0 (too little to show more). Prof. Meuer's own scale can replace this.
const SCALE: [number, number][] = [
  [0.95, 1.0],
  [0.9, 1.3],
  [0.85, 1.7],
  [0.8, 2.0],
  [0.75, 2.3],
  [0.7, 2.7],
  [0.65, 3.0],
  [0.6, 3.3],
  [0.55, 3.7],
  [0.5, 4.0],
];
export function gradeFrom(results: string[]): number {
  const judged = results.filter((r) => r === 'right' || r === 'partly' || r === 'wrong');
  if (!judged.length) return 5.0;
  const points = judged.reduce((n, r) => n + (r === 'right' ? 1 : r === 'partly' ? 0.5 : 0), 0);
  const share = points / judged.length;
  const grade = SCALE.find(([min]) => share >= min - 1e-9)?.[1] ?? 5.0;
  return judged.length < 4 ? Math.max(grade, 3.0) : grade;
}

// The course modules ("Session 2", "Guest lecture: MAN (eTrucks)", ...), so the class overview can
// show where students struggle.
export function modulesOf(questions: ChatQuestion[]): string[] {
  return [...new Set(questions.map((q) => q.session_label ?? `Session ${q.session}`))];
}

const gradeTool = (modules: string[]) => ({
  name: 'record_exam_grade',
  description: 'Record the practice grade for this oral exam and a short assessment of each answer.',
  input_schema: {
    type: 'object',
    properties: {
      answers: {
        type: 'array',
        description: 'One entry per answer, in order.',
        items: {
          type: 'object',
          properties: {
            n: { type: 'integer', description: 'The question number this entry is about (Q1 = 1). One entry for every question, in order.' },
            result: {
              type: 'string',
              enum: ['right', 'partly', 'wrong', 'beyond', 'skip'],
              description: "Against the course material. 'beyond' = mostly content that isn't in the material (to be checked by the professor). 'skip' = not an answer at all (asked to repeat or rephrase, asked something back, noise).",
            },
            comment: { type: 'string', description: 'One short sentence (at most 20 words): what was good or what was missing, from the material.' },
            module: { type: 'string', enum: [...modules, 'Other'], description: 'The course module the question is about.' },
            topic: { type: 'string', description: 'The topic of the question in 2 to 4 words, e.g. "Scope 3 emissions".' },
          },
          required: ['n', 'result', 'comment', 'module', 'topic'],
        },
      },
      verdict: {
        type: 'string',
        description: 'Two or three sentences to the student, in the first person as the professor: overall impression and what to review. No grade and no pass/fail (the app shows the grade).',
      },
    },
    required: ['answers', 'verdict'],
  },
});

const RUBRIC = `You grade a PRACTICE oral exam in the KLU course "Sustainable Logistics" (Prof. Johannes Meuer).
Judge every answer only against the course material below, fairly, the way a reasonable examiner would.
- Most questions come with the page they were asked from ("Asked from the material: ..."). Compare the answer with that page first: if it says what the page says, it's right. (Something correct from elsewhere in the course still counts.)
- Judge the answer to the question that was actually asked. A follow-up like "roughly, is it more or less than 1%?" is answered right by "about 0.5%".
- right: the core of what was asked is there and correct, even if not every detail from the slides is mentioned, and even with a small extra detail that's a bit off. partly: some of the key ideas, or vague, or a real error mixed in. wrong: wrong, or no real answer ("I don't know" and "(no answer)" count as wrong).
- skip: the student didn't try to answer: they asked to repeat or rephrase the question, checked the mic ("can I talk now?"), asked something back, or it's just noise. Not counted for or against them.
- beyond: the answer is mostly about things that aren't in the material (they may still be correct; the professor checks them and may give extra credit). Not counted against the student.
- The answers are speech-to-text transcripts of a spoken exam: ignore filler words and likely transcription slips (similar-sounding words, e.g. "TSO" for "TCO", "AG quota" for "GHG quota"); never mark an answer down for them.
- Judge the content only, never the delivery: hesitation, "um", thinking aloud, repeating the question, self-corrections ("no, actually...") and a muddled start don't make an answer partly. What counts is the answer they end up giving.
- Hedges don't weaken an answer: "I think", "as far as I recall", "something very close to education and training" counts exactly like "education and training".
- A small slip in a figure (2.3 instead of 2.03 million tonnes, "kilowatt" for "kilowatt-hour") in an otherwise correct answer is still right.
- A short answer that fully answers a short question is right: "3,000" for "roughly how many kilometres would a core network be?" needs no extra context.
- A correct conclusion drawn from the material's own figures is right, not "unsupported": 75% vs 15% efficiency means e-fuels need about five times the energy.
- An answer with no content ("okay", "let's go", "yes", "um") is skip, never right.
- If your comment would say "the lecture gives no such figure" or "the material doesn't say", the question was the problem: skip.
- skip also when the QUESTION was the problem: it asked for something the material doesn't contain (e.g. "the lecture gives no number for that"), it was unclear or contradictory, or it was cut off. Don't count that against the student.
- Ranges, rankings and what matters most count; exact figures are not expected.
- The verdict is spoken by the professor to the student ("you", first person "my lectures"): what went well and what to review. It's a practice estimate. Don't mention a grade, a number or pass/fail: the app works out the grade from your judgments and shows it.`;

// The cached part of the grading request (the rubric, the tool and the whole course), shared with
// the warm-up so both hit the same cache.
export function gradePrefix(questions: ChatQuestion[]) {
  return {
    system: [
      { type: 'text', text: RUBRIC },
      { type: 'text', text: knowledge(questions), cache_control: { type: 'ephemeral', ttl: '1h' } }, // 1 h: stays warm through a class, so 20 students starting at once don't each write it (cache writes count toward the 500k tokens/min limit)
    ],
    tools: [gradeTool(modulesOf(questions))],
    tool_choice: { type: 'tool', name: 'record_exam_grade' },
  };
}

// Keeps the grading cache warm too (a class finishes its exams at about the same time).
export async function warmGradeCache(
  questions: ChatQuestion[],
  env: { ANTHROPIC_API_KEY?: string; ANTHROPIC_MODEL?: string; ANTHROPIC_CHAT_MODEL?: string },
): Promise<string> {
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': env.ANTHROPIC_API_KEY!, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({
      model: env.ANTHROPIC_CHAT_MODEL || env.ANTHROPIC_MODEL || 'claude-haiku-5-5',
      max_tokens: 64,
      ...gradePrefix(questions),
      messages: [{ role: 'user', content: 'Cache warm-up, no exam yet: answer with one word.' }],
    }),
  });
  const data = (await res.json().catch(() => ({}))) as { usage?: { cache_read_input_tokens?: number; cache_creation_input_tokens?: number } };
  return res.ok ? `read ${data.usage?.cache_read_input_tokens ?? 0}, written ${data.usage?.cache_creation_input_tokens ?? 0}` : `failed ${res.status}`;
}

type Judged = ExamGrade['answers'];

// The answer as the grader sees it: without filler words ("um", "uh") and without opening sentences
// that only repeat the question out loud ("GSLS survey, most feasible... um"), which made the grader
// miss the actual answer that followed (Rustam's exam, 30 Nov: "education and training" marked wrong).
const keyWords = (t: string) => (t.toLowerCase().match(/[a-z0-9%]{3,}/g) ?? []).filter((w) => !['the', 'and', 'for', 'was', 'are', 'what', 'which', 'did'].includes(w));
export function tidyAnswer(question: string, answer: string): string {
  const cleaned = answer.replace(/\b(u+m+|u+h+|e+r+m*|m{2,}|h+m+)\b[,.]?\s*/gi, '').replace(/\s{2,}/g, ' ').trim();
  const asked = new Set(keyWords(question));
  const sentences = cleaned.match(/[^.!?]+[.!?]*\s*/g) ?? [cleaned];
  let start = 0;
  while (start < sentences.length - 1) {
    const w = keyWords(sentences[start]);
    if (w.length && w.filter((x) => asked.has(x)).length / w.length >= 0.7) start++;
    else break;
  }
  return sentences.slice(start).join('').trim() || cleaned;
}
const RESULTS = ['right', 'partly', 'wrong', 'beyond', 'skip'] as const;

// One grading by the model: per answer a result and a comment, plus the verdict.
async function gradeOnce(
  transcript: string,
  count: number,
  modules: string[],
  questions: ChatQuestion[],
  env: { ANTHROPIC_API_KEY?: string; ANTHROPIC_MODEL?: string; ANTHROPIC_CHAT_MODEL?: string },
): Promise<{ answers: Judged; verdict: string }> {
  const res = await withRetry(() => fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'x-api-key': env.ANTHROPIC_API_KEY!,
      'anthropic-version': '2023-06-01',
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      model: env.ANTHROPIC_CHAT_MODEL || env.ANTHROPIC_MODEL || 'claude-haiku-5-5',
      max_tokens: 6000, // 20+ answers with a comment each, then the verdict: 2000 cut the verdict off
      ...gradePrefix(questions),
      messages: [{ role: 'user', content: `The exam (${count} answers):\n\n${transcript}\n\nGrade it.` }],
    }),
  }), 'Exam grade: Claude', 5, 10_000); // the student waits on "grading" anyway: more patience
  if (!res.ok) throw new Error(`Claude ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const data = (await res.json()) as { content?: { type: string; input?: Partial<ExamGrade> & { answers?: unknown } }[] };
  const input = data.content?.find((c) => c.type === 'tool_use')?.input;
  if (!input) throw new Error('Claude returned no grade');
  type Raw = { n?: unknown; result?: unknown; comment?: unknown; module?: unknown; topic?: unknown };
  const raw = (Array.isArray(input.answers) ? input.answers : []) as Raw[];
  const tidy = (a: Raw) => ({
    result: (RESULTS.includes(String(a?.result) as never) ? a.result : 'partly') as Judged[number]['result'],
    comment: typeof a?.comment === 'string' ? a.comment.slice(0, 400) : '',
    module: modules.includes(String(a?.module)) ? String(a.module) : 'Other',
    topic: typeof a?.topic === 'string' ? a.topic.slice(0, 40) : '',
  });
  // Matched by the question number the model gives, not by position: when it skipped or merged an
  // entry, every later answer slid up a place and got the wrong judgement (30 Nov). A missing one
  // stays empty and simply has no vote from this run.
  const answers: (Judged[number] | undefined)[] = new Array(count).fill(undefined);
  const numbered = raw.filter((a) => Number.isInteger(Number(a?.n)) && Number(a.n) >= 1 && Number(a.n) <= count);
  if (numbered.length) for (const a of numbered) answers[Number(a.n) - 1] ??= tidy(a);
  else raw.slice(0, count).forEach((a, i) => (answers[i] = tidy(a)));
  return { answers: answers as Judged, verdict: typeof input.verdict === 'string' ? input.verdict.slice(0, 800) : '' };
}

// Rustam's test, 30 Nov: one grading of the same exam gave 3.3, the next 3.7, single answers
// flipping between right and wrong. So the exam is graded three times at once (about $0.006 instead
// of $0.002, no extra wait) and each answer gets the majority result; with three different results
// it gets "partly". Comment and verdict come from a grading that agrees with the majority.
export async function gradeExam(
  turns: ExamTurnIn[],
  questions: ChatQuestion[],
  env: { ANTHROPIC_API_KEY?: string; ANTHROPIC_MODEL?: string; ANTHROPIC_CHAT_MODEL?: string },
): Promise<ExamGrade> {
  const modules = modulesOf(questions);
  // Each question with the page it was asked from, so the grader compares against that page.
  const transcript = turns
    .map((t, i) => {
      const material = materialFor(t.sources, `${t.question} ${t.answer}`);
      return `Q${i + 1}: ${t.question.slice(0, 1200)}${material ? `\n(Asked from the material: ${material})` : ''}\nA${i + 1}: ${tidyAnswer(t.question, t.answer).slice(0, 2000)}`;
    })
    .join('\n\n');
  const settled = await Promise.allSettled([0, 1, 2].map(() => gradeOnce(transcript, turns.length, modules, questions, env)));
  const runs = settled.flatMap((r) => (r.status === 'fulfilled' && r.value.answers.some(Boolean) ? [r.value] : []));
  if (!runs.length) throw (settled.find((r) => r.status === 'rejected') as PromiseRejectedResult | undefined)?.reason ?? new Error('Claude returned no grade');
  const answers: Judged = [];
  for (let i = 0; i < turns.length; i++) {
    const votes = runs.map((r) => r.answers[i]).filter(Boolean);
    if (!votes.length) {
      answers.push({ result: 'skip', comment: '', module: 'Other', topic: '' }); // keeps the numbering; counts for nothing
      continue;
    }
    const tally = new Map<string, number>();
    for (const v of votes) tally.set(v.result, (tally.get(v.result) ?? 0) + 1);
    const [top, n] = [...tally.entries()].sort((a, b) => b[1] - a[1])[0];
    const result = (n > votes.length / 2 || votes.length === 1 ? top : 'partly') as Judged[number]['result'];
    answers.push({ ...(votes.find((v) => v.result === result) ?? votes[0]), result });
  }
  // Decided by code, not the model: silence counts as "I don't know" (wrong); an answer with no
  // content ("okay, let's go", "um") isn't an answer (skip); and when the comment itself says the
  // material doesn't have what was asked, the question was the problem (skip).
  turns.forEach((t, i) => {
    if (!answers[i]) return;
    const said = t.answer.trim().toLowerCase();
    if (said === '(no answer)') answers[i].result = 'wrong';
    else if (/^((um+|uh+|hmm+|mm+|okay|ok|yes|yeah|sure|alright|let'?s go|go ahead|right)[\s,.!?-]*)+$/.test(said)) answers[i].result = 'skip';
    else if (/(doesn'?t|does not|don'?t|do not) (give|say|mention|contain|include)|no (such |specific )?(figure|threshold|number|distance)|not in the (material|lecture|slides)/i.test(answers[i].comment) && answers[i].result === 'wrong')
      answers[i].result = 'skip';
  });
  // The verdict from the grading closest to the final results.
  const agree = (r: { answers: Judged }) => r.answers.filter((a, i) => a && answers[i] && a.result === answers[i].result).length;
  const best = [...runs].sort((a, b) => agree(b) - agree(a))[0];
  return { grade: gradeFrom(answers.map((a) => a.result)), verdict: best.verdict || runs.find((r) => r.verdict)?.verdict || '', answers };
}
