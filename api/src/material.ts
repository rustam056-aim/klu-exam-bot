import notes from '../data/course_notes_2026.json';
import alan from '../data/private/alan_transcripts.json';

// The course text behind a source code the tutor gave with his question ("S1 p28", "MAN p16, p17",
// "GSLS interview", "Video 65"), for the exam grader: next to each answer it sees the page the
// question was asked from, so it compares like a person with the slide in front of them.
// (Rustam's exam, 30 Nov: "education and training" was marked partly although the GSLS page says
// almost exactly that; the grader had to find the page in about 90,000 tokens on its own.)
// Long texts (the interview, a video transcript) are cut to the part that fits the question best.

type Page = { page: number; text: string };
const DECKS = new Map<string, Page[]>(
  (notes as { sources: { code: string; pages: Page[] }[] }).sources.map((s) => [s.code, s.pages]),
);
const VIDEOS = new Map<string, string>(
  (alan as unknown as { videos: { number: string | number; text: string }[] }).videos.map((v) => [String(Number(v.number)), v.text]),
);

const MAX_PER_TURN = 900; // characters; keeps 15 exams graded at once well under the tokens-per-minute limit
const words = (t: string) => new Set((t.toLowerCase().match(/[a-z0-9%]{4,}/g) ?? []).filter((w) => !STOP.has(w)));
const STOP = new Set(['what', 'which', 'that', 'this', 'with', 'from', 'about', 'does', 'they', 'their', 'there', 'would', 'could', 'your', 'have', 'than', 'then', 'when', 'were', 'into', 'roughly', 'think', 'lecture', 'tell']);

// The stretch of `text` (about `size` characters) that shares the most words with `hint`.
function bestPart(text: string, hint: string, size: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= size) return clean;
  const want = words(hint);
  let best = 0;
  let bestScore = -1;
  for (let at = 0; at < clean.length; at += Math.floor(size / 3)) {
    const part = words(clean.slice(at, at + size));
    let score = 0;
    for (const w of want) if (part.has(w)) score++;
    if (score > bestScore) [best, bestScore] = [at, score];
  }
  return `…${clean.slice(best, best + size).trim()}…`;
}

function textOf(code: string, hint: string, size: number): string {
  const video = code.match(/^Video (\d+)$/);
  if (video) {
    const t = VIDEOS.get(String(Number(video[1])));
    return t ? bestPart(t, hint, size) : '';
  }
  if (code === 'GSLS interview') {
    const t = DECKS.get('GSLS interview')?.map((p) => p.text).join(' ');
    return t ? bestPart(t, hint, size) : '';
  }
  const deck = code.match(/^(\S+) p(\d+)((?:, p\d+)*)$/);
  if (!deck) return '';
  const pages = DECKS.get(deck[1]);
  if (!pages) return ''; // e.g. the Elkington reading isn't in the course text
  const numbers = [Number(deck[2]), ...[...deck[3].matchAll(/p(\d+)/g)].map((m) => Number(m[1]))];
  const t = pages
    .filter((p) => numbers.includes(p.page))
    .map((p) => p.text)
    .join(' ');
  return t ? bestPart(t, hint, size) : '';
}

// The material for one exam question: its sources (at most two), cut to fit, labelled.
export function materialFor(sources: string[] | undefined, hint: string): string {
  const codes = (sources ?? []).slice(0, 2);
  if (!codes.length) return '';
  const size = Math.floor(MAX_PER_TURN / codes.length);
  return codes
    .map((code) => {
      const t = textOf(code, hint, size);
      return t ? `${code}: ${t}` : '';
    })
    .filter(Boolean)
    .join(' | ');
}
