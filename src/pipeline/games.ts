import { getCachedProviderResponse } from '../db.ts';
import type { FullPortfolioOpenAlexPayload } from '../providers/multiPlatform.ts';
import type { RawS2AuthorProfile } from '../providers/semanticScholar.ts';
import {
  buildArchiveSpreadCopy,
  buildValidatedTrajectoryQuiz,
  classifyInstRoomForSighting,
  classifyVenueRoomForSighting,
  curateDiverseSightingsList,
  isTrajectoryQuizSound,
  selectTrajectoryHighlights,
  type ComputedMetricsBundle,
  type TrajectoryPaperInput,
  type UnexpectedRoomSighting,
} from './metrics.ts';
import { normalizeTitle } from './normalize.ts';
import type {
  Candidate,
  Card,
  CardBackPaperRef,
  MiniCrosswordClue,
  NormalizedDataset,
  ResearchGamesPayload,
  ResearchMiniCrosswordGame,
  ResearchWordleGame,
  Story,
  Work,
} from '../types.ts';

// ============================================================================
// DETERMINISTIC SEEDED PRNG & TEXT HELPERS
// ============================================================================

function hashString(input: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

function createSeededRng(seedStr: string): () => number {
  let a = hashString(seedStr) || 1;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function toAsciiUpperAlpha(raw: string): string {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z]/g, '')
    .toUpperCase();
}

function normalizeKey(raw: string): string {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function truncateClean(raw: string, maxLen: number): string {
  const s = String(raw || '').trim();
  if (s.length <= maxLen) return s;
  return `${s.slice(0, Math.max(4, maxLen - 1)).trim()}…`;
}

function shortPaperHook(title: string): string {
  const t = String(title || '').trim();
  const colonIdx = t.indexOf(':');
  if (colonIdx > 2 && colonIdx <= 34) {
    return t.slice(0, colonIdx).trim();
  }
  const words = t.split(/\s+/);
  if (words.length <= 5) return t;
  return `${words.slice(0, 5).join(' ')}…`;
}

function maskWordInTitle(title: string, targetUpper: string): string | null {
  const escaped = targetUpper.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`\\b${escaped}\\b`, 'i');
  if (!re.test(String(title || ''))) return null;
  return String(title).trim().replace(new RegExp(`\\b${escaped}\\b`, 'gi'), '_____');
}

function isSameResearcherName(candidateName: string, researcherName: string): boolean {
  const cNorm = normalizeKey(candidateName);
  const rNorm = normalizeKey(researcherName);
  if (!cNorm || !rNorm) return false;
  if (cNorm === rNorm) return true;
  const cTokens = cNorm.split(' ').filter((t) => !['dr', 'prof', 'mr', 'ms', 'mrs'].includes(t));
  const rTokens = rNorm.split(' ').filter((t) => !['dr', 'prof', 'mr', 'ms', 'mrs'].includes(t));
  if (cTokens.length === 0 || rTokens.length === 0) return false;
  const cLast = cTokens[cTokens.length - 1];
  const rLast = rTokens[rTokens.length - 1];
  if (cLast !== rLast) return false;
  const cFirst = cTokens[0];
  const rFirst = rTokens[0];
  return cFirst === rFirst || cFirst[0] === rFirst[0];
}

const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'into', 'over', 'under', 'about',
  'through', 'using', 'based', 'toward', 'towards', 'between', 'across', 'within', 'without',
  'beyond', 'via', 'how', 'why', 'what', 'when', 'where', 'which', 'while', 'their', 'these',
  'those', 'other', 'more', 'most', 'some', 'such', 'only', 'also', 'very', 'well', 'just',
  'can', 'may', 'will', 'does', 'not', 'but', 'are', 'was', 'were', 'been', 'being', 'have',
  'has', 'had', 'its', 'our', 'your', 'you', 'new', 'old', 'all', 'any', 'one', 'two', 'three',
  'four', 'five', 'first', 'second', 'third', 'study', 'studies', 'paper', 'papers', 'approach',
  'approaches', 'method', 'methods', 'analysis', 'framework', 'system', 'systems', 'model',
  'models', 'large', 'small', 'multi', 'high', 'low', 'fast', 'deep', 'open', 'real', 'data',
  'learning', 'neural', 'language', 'machine', 'artificial', 'intelligence', 'evaluation',
  'benchmark', 'benchmarks', 'survey', 'review', 'case', 'effect', 'effects', 'impact',
  'novel', 'improved', 'better', 'effective', 'efficient', 'automatic', 'automated',
  'proceedings', 'workshop', 'conference', 'journal', 'annual', 'international', 'part',
  'preprint', 'arxiv', 'version', 'extended', 'short', 'long', 'full', 'research', 'question',
  'towards', 'does', 'into', 'from', 'non', 'pre', 'sub', 'anti', 'out', 'off', 'per', 'etc',
]);

const KNOWN_VENUE_ACRONYMS: Array<[RegExp, string]> = [
  [/transactions of the association for computational linguistics|\btacl\b/i, 'TACL'],
  [/empirical methods in natural language processing|\bemnlp\b/i, 'EMNLP'],
  [/north american chapter.*computational linguistics|\bnaacl\b/i, 'NAACL'],
  [/european chapter.*computational linguistics|\beacl\b/i, 'EACL'],
  [/association for computational linguistics|\bacl\b/i, 'ACL'],
  [/international conference on machine learning|\bicml\b/i, 'ICML'],
  [/international conference on learning representations|\biclr\b/i, 'ICLR'],
  [/computer vision and pattern recognition|\bcvpr\b/i, 'CVPR'],
  [/international conference on computer vision|\biccv\b/i, 'ICCV'],
  [/european conference on computer vision|\beccv\b/i, 'ECCV'],
  [/association for the advancement of artificial intelligence|\baaai\b/i, 'AAAI'],
  [/international joint conference on artificial intelligence|\bijcai\b/i, 'IJCAI'],
  [/human factors in computing systems|\bsigchi\b|\bchi\b/i, 'CHI'],
  [/information retrieval|\bsigir\b/i, 'SIGIR'],
  [/knowledge discovery and data mining|\bsigkdd\b|\bkdd\b/i, 'KDD'],
  [/language resources and evaluation|\blrec\b/i, 'LREC'],
  [/journal of machine learning research|\bjmlr\b/i, 'JMLR'],
  [/journal of biomedical informatics|\bjbi\b/i, 'JBI'],
  [/new england journal of medicine|\bnejm\b/i, 'NEJM'],
  [/proceedings of the national academy of sciences|\bpnas\b/i, 'PNAS'],
  [/\bcell\b/i, 'CELL'],
  [/\bplos\b/i, 'PLOS'],
  [/\bieee\b/i, 'IEEE'],
  [/\bacm\b/i, 'ACM'],
  [/\buist\b/i, 'UIST'],
  [/\bcscw\b/i, 'CSCW'],
  [/\bicse\b/i, 'ICSE'],
  [/\bsosp\b/i, 'SOSP'],
  [/\bosdi\b/i, 'OSDI'],
  [/\bpldi\b/i, 'PLDI'],
  [/\bpopl\b/i, 'POPL'],
  [/\bstoc\b/i, 'STOC'],
  [/\bfocs\b/i, 'FOCS'],
  [/\bismb\b/i, 'ISMB'],
  [/\bjama\b/i, 'JAMA'],
  [/\bbmj\b/i, 'BMJ'],
  [/\bqje\b/i, 'QJE'],
  [/\baer\b/i, 'AER'],
];

function extractShortVenueToken(venue: string | null | undefined): string | null {
  const v = String(venue || '').trim();
  if (!v || /arxiv|biorxiv|medrxiv|ssrn|preprint|corr\b|research square/i.test(v)) return null;
  for (const [re, short] of KNOWN_VENUE_ACRONYMS) {
    if (re.test(v)) return short;
  }
  const paren = v.match(/\(([A-Z]{3,5})\)/);
  if (paren) return paren[1];
  if (/^[A-Z]{3,5}$/.test(v)) return v;
  return null;
}

function extractTitleWords(title: string): string[] {
  return String(title || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z\s-]/g, ' ')
    .split(/[\s-]+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 3 && /^[a-zA-Z]+$/.test(w) && !STOPWORDS.has(w.toLowerCase()));
}

function extractCoinedTermsFromWorks(
  works: Work[],
  bundle: ComputedMetricsBundle,
  canonicalUrl: string
): Array<{ name: string; title: string; url: string; workId: string; year: number | null }> {
  const out: Array<{ name: string; title: string; url: string; workId: string; year: number | null }> = [];
  const seen = new Set<string>();

  if (bundle.linguisticDnaStat?.coinedNames) {
    for (const c of bundle.linguisticDnaStat.coinedNames) {
      const name = String(c.name || '').trim();
      const key = normalizeKey(name);
      if (!name || name.length < 3 || name.length > 16 || seen.has(key)) continue;
      seen.add(key);
      const w = works.find((x) => x.id === c.workId);
      out.push({
        name,
        title: c.title || w?.title || '',
        url: c.url || w?.sourceLinks[0]?.url || canonicalUrl,
        workId: c.workId,
        year: w?.publicationYear ?? null,
      });
    }
  }

  const sortedResearcherWorks = works
    .filter((w) => w.isResearcherWork)
    .sort((a, b) => (b.publicationYear || 0) - (a.publicationYear || 0));

  for (const w of sortedResearcherWorks) {
    const m = w.title.match(/^([A-Za-z][A-Za-z0-9-]{2,14})\s*[:–—-]\s+\S/);
    if (!m) continue;
    const candidate = m[1].trim();
    const key = normalizeKey(candidate);
    if (seen.has(key) || STOPWORDS.has(candidate.toLowerCase())) continue;
    const isDistinctive =
      /[A-Z]{2,}/.test(candidate) || /[a-z][A-Z]/.test(candidate) || candidate.length >= 4;
    if (!isDistinctive) continue;
    seen.add(key);
    out.push({
      name: candidate,
      title: w.title,
      url: w.sourceLinks[0]?.url || canonicalUrl,
      workId: w.id,
      year: w.publicationYear,
    });
  }

  return out;
}

// ============================================================================
// 1. LEXICON WORDLE (EMBEDDED IN PAGE 5 `linguistic_dna` AS REVEAL GAME!)
// ============================================================================

export function buildLexiconWordle(
  dataset: NormalizedDataset,
  bundle: ComputedMetricsBundle
): ResearchWordleGame | null {
  const Y = dataset.targetYear;
  const canonicalUrl = dataset.researcher.canonicalUrl;
  const dna = bundle.linguisticDnaStat;
  if (!dna) return null;

  interface CandidateWordle {
    answer: string;
    original: string;
    score: number;
    overIndexMultiple: number | null;
    categoryBadge: string;
    clue: string;
    extraHint: string;
    revealFact: string;
    sourceTitle?: string;
    sourceUrl?: string;
    workId?: string;
  }

  const cands: CandidateWordle[] = [];
  const seen = new Set<string>();

  // Helper: score prefers exact 5 letters (classic Wordle), then 6 or 4, then 7
  const lengthBonus = (len: number) => (len === 5 ? 40 : len === 6 ? 24 : len === 4 ? 18 : len === 7 ? 10 : -100);

  // 1. Over-indexed pet words from the Lexicon page itself!
  for (let i = 0; i < dna.petWords.length; i++) {
    const p = dna.petWords[i];
    const clean = toAsciiUpperAlpha(p.word);
    if (clean.length < 4 || clean.length > 7 || seen.has(clean)) continue;
    seen.add(clean);
    const mult = Number(p.overIndexMultiple || 0);
    const ref = p.paperRefs?.[0];
    const masked = ref ? maskWordInTitle(ref.title, clean) : null;
    const multText = mult >= 1.8 ? `${mult.toFixed(1)}× more often than peers` : `${p.count} times across your titles`;
    cands.push({
      answer: clean,
      original: p.word,
      score: 100 + lengthBonus(clean.length) + Math.min(20, mult) - i * 3,
      overIndexMultiple: mult >= 1.5 ? mult : null,
      categoryBadge: `${Y} SIGNATURE WORD`,
      clue: `A ${clean.length}-letter word you used ${multText} in ${Y}.`,
      extraHint: masked
        ? `Appears in your ${Y} paper: "${masked}"`
        : `Starts with "${clean[0]}" and showed up across ${p.count} of your ${Y} works.`,
      revealFact: ref
        ? `You reached for "${p.word.toUpperCase()}" ${mult >= 1.5 ? `${mult.toFixed(1)}× more than peers` : `${p.count}×`} in ${Y}, including "${ref.title}".`
        : `"${p.word.toUpperCase()}" stood out across your ${Y} vocabulary (${mult >= 1.5 ? `${mult.toFixed(1)}× vs. peers` : `${p.count}×`}).`,
      sourceTitle: ref?.title,
      sourceUrl: ref?.url || canonicalUrl,
      workId: p.workIds?.[0],
    });
  }

  if (cands.length === 0) return null;
  cands.sort((a, b) => b.score - a.score || a.answer.localeCompare(b.answer));
  const best = cands[0];

  return {
    answer: best.answer,
    length: best.answer.length,
    targetWordOriginal: best.original,
    overIndexMultiple: best.overIndexMultiple,
    categoryBadge: best.categoryBadge,
    clue: best.clue,
    extraHint: best.extraHint,
    revealFact: best.revealFact,
    sourceTitle: best.sourceTitle,
    sourceUrl: best.sourceUrl,
    workId: best.workId,
    maxGuesses: 6,
  };
}

export function buildLexiconWordleFromVisualData(
  vd: Record<string, unknown>,
  targetYear: number,
  canonicalUrl: string
): ResearchWordleGame | null {
  const coinedNames = Array.isArray(vd.coinedNames)
    ? (vd.coinedNames as Array<string | { name: string; title?: string; url?: string }>).map((item, idx) =>
        typeof item === 'string'
          ? { name: item, workId: `rw_c_${idx}`, title: item, url: canonicalUrl }
          : { name: item.name, workId: `rw_c_${idx}`, title: item.title || item.name, url: item.url || canonicalUrl }
      )
    : [];
  const petWords = Array.isArray(vd.petWords)
    ? (vd.petWords as Array<{ word: string; count: number; overIndexMultiple?: number; paperRefs?: Array<{ title: string; url: string }> }>).map((p) => ({
        word: p.word,
        count: p.count || 2,
        workIds: [],
        overIndexMultiple: p.overIndexMultiple,
        paperRefs: p.paperRefs || [],
      }))
    : [];
  if (coinedNames.length === 0 && petWords.length === 0) return null;

  const dummyDataset = {
    targetYear,
    researcher: { canonicalUrl },
    works: [],
  } as unknown as NormalizedDataset;
  const dummyBundle = {
    linguisticDnaStat: {
      coinedNames,
      petWords,
      shortestTitleWork: null,
      longestTitleWork: null,
    },
  } as unknown as ComputedMetricsBundle;

  return buildLexiconWordle(dummyDataset, dummyBundle);
}

// ============================================================================
// 2. RESEARCH DOMAIN DETECTION & CURATED RESEARCH-ORIENTED CROSSWORD LEXICON
// ============================================================================

type ResearchDomain = 'ai_cs' | 'bio_med' | 'phys_chem' | 'econ_hum' | 'general';

const DOMAIN_LABELS: Record<ResearchDomain, string> = {
  ai_cs: 'Computing & AI',
  bio_med: 'Life Sciences & Medicine',
  phys_chem: 'Physics, Chemistry & Earth',
  econ_hum: 'Social Sciences & Humanities',
  general: 'Science & Scholarship',
};

function detectResearchDomain(dataset: NormalizedDataset): ResearchDomain {
  const researcherWorks = dataset.works.filter((w) => w.isResearcherWork);
  const blob = [
    ...(dataset.researcher.interests || []),
    ...researcherWorks.flatMap((w) => [w.title, w.venue || '', ...w.topics]),
  ]
    .join(' ')
    .toLowerCase();

  const scores: Record<Exclude<ResearchDomain, 'general'>, number> = {
    ai_cs: 0,
    bio_med: 0,
    phys_chem: 0,
    econ_hum: 0,
  };

  const countMatches = (re: RegExp) => (blob.match(re) || []).length;
  scores.ai_cs += countMatches(
    /\b(computer science|artificial intelligence|machine learning|natural language|nlp|llm|neural|transformer|algorithm|software|vision|robotics|linguistics|acl|emnlp|neurips|icml|iclr|cvpr|chi|benchmark|token|prompt|agent|agents|hci|tactile|accessibility|interface|latency|captioning|screen reader|systems|hardware)\b/g
  );
  scores.bio_med += countMatches(
    /\b(biology|medicine|clinical|medical|genomic|genetics|protein|ligand|cell|cancer|oncology|neuroscience|biomedical|pharma|patient|hospital|disease|rna|dna|molecule|cryo-em|enzyme|immune|brain|ecology|allosteric|inhibitor|docking)\b/g
  );
  scores.phys_chem += countMatches(
    /\b(physics|chemistry|quantum|polymer|materials|astronomy|astrophysics|optics|laser|photon|particle|thermodynamics|catalyst|crystal|geology|climate|atmosphere|magnetic|spectral|molecular|fluid|mechanics)\b/g
  );
  scores.econ_hum += countMatches(
    /\b(economics|economic|sociology|psychology|history|political|law|legal|philosophy|literature|archaeology|archaeometry|anthropology|finance|market|policy|education|governance|ethics|art|musicology)\b/g
  );

  const ranked = (Object.entries(scores) as Array<[Exclude<ResearchDomain, 'general'>, number]>).sort(
    (a, b) => b[1] - a[1]
  );
  if (ranked[0][1] >= 2) return ranked[0][0];
  return 'general';
}

// Tier 2: Universal Research, Science, Math, Statistics & Academic Publishing Words (works for ANY scholar!)
const UNIVERSAL_RESEARCH_CLUES: Record<string, string> = {
  // ── 3-LETTER UNIVERSAL RESEARCH ──
  ADD: 'Plus operation in arithmetic',
  AIM: 'Stated objective of a study',
  ARC: 'Curved path or multi-year career trajectory',
  ASK: 'Pose an empirical question',
  AVG: 'Arithmetic mean, briefly',
  BAR: 'Rectangular column on a histogram',
  BIN: 'Interval bucket on a histogram',
  CON: 'Drawback noted in limitations',
  COS: 'Trigonometric cosine function',
  DOI: 'Permanent digital paper identifier',
  DOT: 'Single point on a scatter plot',
  DUO: 'Two-author research pairing',
  ERA: 'Distinct historical period',
  ERR: 'Make a measurement slip',
  ETA: 'Greek letter η',
  EXP: 'Exponential function eˣ',
  FIG: 'Caption shorthand for an illustration',
  FIT: 'Match a curve to empirical data',
  GAP: 'Unexplored opening in the literature',
  GCD: 'Greatest common divisor, briefly',
  GEO: 'Prefix relating to the Earth',
  HUB: 'Highly connected node in a network',
  INF: 'Infimum—greatest lower bound',
  INK: 'Medium of print journals',
  IQR: 'Interquartile range, briefly',
  ISO: 'Prefix meaning "equal" or "uniform"',
  KEY: 'Legend decoding chart symbols',
  LAB: 'Room where experiments take place',
  LAW: 'Empirical regularity (e.g. Zipf’s or Ohm’s)',
  LIT: '___ review (survey of prior work)',
  LOG: 'Logarithm—or lab notebook',
  MAP: 'Visual chart of regions or links',
  MAX: 'Largest value in a dataset',
  MIN: 'Smallest value in a dataset',
  MOD: 'Remainder operation in modular arithmetic',
  NET: 'Connected web of nodes',
  NUM: 'Number, abbreviated',
  OPT: 'Select among candidate methods',
  ORB: 'Spherical body or globe',
  ORD: 'Ordinal rank, briefly',
  PAR: 'Established standard',
  PDF: 'Ubiquitous format for sharing papers',
  PEN: 'Instrument for margin notes',
  PHD: 'Doctoral research degree, briefly',
  PHI: 'Greek letter φ (golden ratio)',
  PIE: 'Circular chart of proportions',
  POP: 'Statistical population, briefly',
  PRO: 'Advantage weighed in a study',
  PUB: 'Published paper, informally',
  QED: 'Letters closing a completed proof',
  RAD: 'Radian measure of an angle',
  RAW: 'Unprocessed, as primary observations',
  RAY: 'Half-line starting from a point',
  REF: 'Bibliography entry, for short',
  REV: 'Manuscript revision, briefly',
  RHO: 'Greek letter ρ (correlation or density)',
  RMS: 'Root-mean-square error prefix',
  ROW: 'Horizontal line of entries in a table',
  RUN: 'Single experimental trial',
  SEC: 'Section heading abbreviation',
  SEQ: 'Ordered mathematical sequence, briefly',
  SET: 'Well-defined collection in mathematics',
  SIC: 'Bracketed marker of an exact quote',
  SIM: 'Computational simulation, for short',
  SIN: 'Trigonometric sine function',
  STD: 'Standard deviation prefix',
  SUB: 'Subscript or subset prefix',
  SUM: 'Result of addition (Σ)',
  SUP: 'Supremum—least upper bound',
  TAN: 'Trigonometric tangent function',
  TAU: 'Greek letter τ (rank correlation)',
  TIP: 'Helpful clue or pointer',
  USE: 'Apply an existing technique',
  VAR: 'Statistical variance, briefly',
  VEC: 'Vector quantity, briefly',
  VET: 'Check facts and sources thoroughly',
  VIA: 'By means of',
  VOL: 'Journal volume number, briefly',

  // ── 4-LETTER UNIVERSAL RESEARCH ──
  APEX: 'Highest point on a curve',
  AREA: 'Subfield—or integral under a curve',
  AXIS: 'Horizontal or vertical line on a chart',
  BASE: 'Logarithm subscript or foundation',
  BELL: 'Gaussian ___ curve',
  BETA: 'Greek letter β',
  BIAS: 'Systematic skew in sampling or measurement',
  BOOK: 'Published scholarly monograph',
  CASE: '___ study (in-depth empirical example)',
  CITE: 'Credit a prior study in your bibliography',
  CLUE: 'Piece of evidence in an inquiry',
  CODA: 'Concluding section of a work',
  COIN: 'Invent a new technical term',
  COPY: 'Manuscript text prepared for press',
  CORE: 'Central theme of an investigation',
  CRUX: 'Decisive point of an argument',
  CUBE: 'Three-dimensional regular solid',
  CULL: 'Filter out noisy records',
  CUSP: 'Turning point of a curve or era',
  DAIS: 'Keynote speaker’s platform',
  DATA: 'Empirical observations and records',
  DATE: 'Publication year or timestamp',
  DEAN: 'Head of a university school',
  DECK: 'Sub-headline beneath an article title',
  DEEM: 'Judge as statistically meaningful',
  DEMO: 'Live prototype presentation',
  DENY: 'Reject a null hypothesis',
  DESK: 'Scholar’s writing surface',
  DICE: 'Classic probability-theory cubes',
  DISC: 'Circular plate',
  DOCS: 'Written reference materials',
  DONE: 'Finalized and ready for press',
  DOTS: 'Points plotted on a chart',
  DRAW: 'Sketch a diagram',
  DUAL: 'Two-sided mathematical counterpart',
  DUET: 'Two-author collaboration',
  DYAD: 'Linked pair of entities',
  EDGE: 'Connection linking two nodes in a network',
  EDIT: 'Revise a draft before publication',
  ELAN: 'Editorial flair and clarity',
  EONS: 'Vast geological spans of time',
  ERAS: 'Major periods in a field’s history',
  ERGO: '"Therefore," in a formal proof',
  EXAM: 'Qualifying academic hurdle',
  EXPO: 'Poster and demo exhibition',
  FACT: 'Empirically verified finding',
  FAIR: 'Unbiased, as an evaluation',
  FIND: 'Uncover through investigation',
  FLAW: 'Methodological weakness',
  FOCI: 'Focal points of an ellipse',
  FOIL: 'Contrasting baseline comparison',
  FOLD: 'Partition in cross-validation',
  FONT: 'Typeface in a printed journal',
  FOOT: '___note at the bottom of a page',
  FORM: 'Structure or questionnaire',
  FUND: 'Support research via a grant',
  GAIN: 'Measured improvement over baseline',
  GAPS: 'Unanswered questions in prior work',
  GIST: 'One-sentence abstract summary',
  GOAL: 'Target of an inquiry',
  GRAD: 'Master’s or PhD student, briefly',
  GRAM: 'Metric unit of mass',
  GRID: 'Coordinate lattice or puzzle board',
  HALL: 'University lecture building',
  HEED: 'Address reviewer suggestions',
  HEIR: 'Follow-up study continuing a line of work',
  HINT: 'Subtle clue',
  HITS: 'Most-cited works in a portfolio',
  HONE: 'Refine an argument or method',
  HUBS: 'Highly connected centers in a network',
  IDEA: 'Initial spark of a study',
  IDEM: '"The same," in scholarly footnotes',
  INFO: 'Verified facts and figures',
  IOTA: 'Tiny Greek letter ι',
  ITEM: 'Single entry in a table or survey',
  JURY: 'Committee awarding an honor',
  KERN: 'Adjust letter spacing in typography',
  KILO: 'Thousandfold metric prefix',
  KNOW: 'Understand through evidence',
  LABS: 'Research groups and facilities',
  LAGS: 'Time delays in a longitudinal series',
  LAUD: 'Praise in a published review',
  LAWS: 'Foundational scientific regularities',
  LEAD: 'First-author role',
  LEAF: 'Single sheet of a journal (or tree tip)',
  LEAP: 'Major conceptual advance',
  LENS: 'Analytical perspective',
  LINE: 'Trend___ fitted to points',
  LINK: 'Citation edge connecting two studies',
  LIST: 'Ordered bibliography',
  LORE: 'Unwritten institutional knowledge',
  LOSS: 'Quantity minimized in estimation',
  MAIN: 'Primary results section',
  MAPS: 'Geographic or conceptual charts',
  MARK: 'Benchmark or milestone',
  MAST: '___head at the top of a publication',
  MATH: 'Formal language of quantity and structure',
  MEAN: 'Arithmetic average of observations',
  MEET: 'Academic conference gathering',
  MEGA: 'Millionfold metric prefix',
  MEMO: 'Brief research note',
  META: '___-analysis combining many studies',
  MIND: 'Subject of cognitive inquiry',
  MINE: 'Extract patterns from an archive',
  MINI: 'Compact 5×5 crossword',
  MOCK: 'Simulated control condition',
  MODE: 'Most frequent value in a sample',
  MONO: '___graph (focused scholarly volume)',
  NANO: 'Billionth metric prefix',
  NEAT: 'Clean and elegant, as a proof',
  NODE: 'Vertex in a network diagram',
  NORM: 'Standard measure or vector length',
  NOTE: 'Footnote or laboratory observation',
  NULL: '___ hypothesis (baseline assumption)',
  ODDS: 'Ratio of probabilities',
  OMIT: 'Exclude an unverified record',
  ONUS: 'Burden of proof',
  OPEN: '___-access publishing',
  OPUS: 'Magnum ___ (landmark work)',
  ORAL: 'Spoken conference presentation',
  OVAL: 'Elliptical closed curve',
  PACE: 'Rate of publication',
  PAGE: 'Single numbered leaf of a journal',
  PAIR: 'Matched experimental couple',
  PART: 'Multi-___ paper ("___ I")',
  PATH: 'Sequence of edges in a graph',
  PEAK: 'Maximum point on a distribution',
  PEER: '___ review (scholarly refereeing)',
  PICA: 'Typesetting unit of measure',
  PINS: 'Location markers on a map',
  PITH: 'Core substance of an argument',
  PLAN: 'Experimental design roadmap',
  PLOT: 'Visual chart of empirical results',
  POLL: 'Survey of opinions',
  POLY: 'Prefix meaning "many"',
  POOL: 'Sample of participants or records',
  PORE: 'Study an appendix intently',
  POSE: 'Formulate a research question',
  POST: '___doc (early-career researcher)',
  PREP: 'Prepare samples or slides',
  PROF: 'Faculty rank, for short',
  PROS: 'Strengths cited in a review',
  PUBS: 'Published works, informally',
  QUAD: 'University campus courtyard',
  QUIZ: 'Short knowledge check',
  RANK: 'Ordered position—or matrix dimension',
  RATE: 'Change per unit time',
  READ: 'Examine a paper closely',
  REAL: 'Empirical rather than hypothetical',
  REAM: '500 sheets of printing paper',
  REFS: 'Bibliography entries, briefly',
  RELY: 'Build upon prior evidence',
  REPS: 'Experimental repetitions',
  REVS: 'Revisions',
  RIFE: 'Abounding with',
  RIFT: 'Theoretical disagreement in a field',
  RIGS: 'Custom experimental setups',
  RING: 'Algebraic structure with two operations',
  RISK: 'Probability of an adverse outcome',
  ROLE: 'Author or variable function',
  ROOT: 'Square ___ or tree origin',
  ROTE: 'Mechanical memorization',
  ROWS: 'Horizontal lines in a data table',
  RULE: 'General principle—or thin print line',
  RUNS: 'Repeated experimental executions',
  SAGE: 'Wise senior mentor',
  SCAN: 'Survey the literature rapidly',
  SEED: 'Starting value for reproducibility',
  SEEK: 'Investigate systematically',
  SEEN: 'Observed empirically',
  SETS: 'Collections studied in mathematics',
  SHOW: 'Demonstrate with data',
  SIGN: 'Plus or minus indicator',
  SILO: 'Isolated disciplinary bubble',
  SIMS: 'Computer simulations, briefly',
  SINE: 'Periodic trigonometric wave',
  SITE: 'Field-study location',
  SIZE: 'Sample ___ (n)',
  SKEW: 'Asymmetry of a distribution',
  SKIM: 'Read only the abstract and figures',
  SLOT: 'Scheduled conference talk window',
  SORT: 'Order records systematically',
  SPAN: 'Time window covered by a study',
  SPEC: 'Technical specification',
  STAT: 'Quantitative summary figure',
  STEM: 'Science, Tech, Engineering & Math',
  STEP: 'Single stage in a procedure',
  SUMS: 'Added totals',
  SYNC: 'Align measurements in time',
  TABS: 'Open reference windows',
  TAGS: 'Subject classification labels',
  TAIL: 'Extreme end of a distribution',
  TALK: 'Conference presentation',
  TARE: 'Zero out a laboratory scale',
  TASK: 'Experimental assignment',
  TEAM: 'Collaborating group of scholars',
  TECH: 'Applied engineering methods',
  TEMP: 'Temperature reading, briefly',
  TEND: 'Show a statistical inclination',
  TERM: 'Defined technical word',
  TEST: 'Empirical check of a hypothesis',
  TEXT: 'Written source corpus',
  THUS: '"Consequently," in a conclusion',
  TICK: 'Scale mark along a chart axis',
  TIER: 'Journal or difficulty level',
  TIME: 'Longitudinal axis variable',
  TOME: 'Heavy scholarly reference book',
  TOOL: 'Instrument or software utility',
  TOUR: 'Visiting lecture series',
  TREE: 'Branching hierarchical diagram',
  TRIG: 'Branch of math with sines and cosines',
  TRIO: 'Three-author study',
  TRUE: 'Empirically verified',
  TYPE: 'Classification category',
  TYPO: 'Misprint caught at proof stage',
  UNIT: 'Standard measure (meter, gram, second)',
  URNS: 'Classic probability-problem vessels',
  USED: 'Adopted in downstream work',
  VARY: 'Change across experimental conditions',
  VETS: 'Checks claims rigorously',
  VIDE: '"See," in scholarly Latin footnotes',
  VIEW: 'Perspective or chart angle',
  VITA: 'Curriculum ___e (academic CV)',
  VIVA: 'Oral doctoral defense (in the UK)',
  VOID: 'Empty or null',
  WALK: 'Random ___ (stochastic process)',
  WAVE: 'Periodic oscillation',
  WIDE: 'Broad, as a confidence interval',
  WIKI: 'Collaborative reference encyclopedia',
  WISE: 'Grounded in deep experience',
  WORD: 'Unit of a lexicon',
  WORK: 'Published scholarly output',
  YEAR: 'Calendar window of an edition',
  ZERO: 'Origin on a number line',
  ZETA: 'Riemann ___ function',

  // ── 5-LETTER UNIVERSAL RESEARCH ──
  ADAPT: 'Modify a method for a new setting',
  ADMIT: 'Acknowledge a study limitation',
  ADOPT: 'Take up a colleague’s technique',
  AGREE: 'Reach inter-rater consensus',
  ALPHA: 'Significance threshold α (often 0.05)',
  ALTER: 'Change one variable at a time',
  AMEND: 'Revise after peer review',
  ANGLE: 'Geometric measure—or research framing',
  APPLY: 'Put theoretical results to work',
  ARGUE: 'Make an evidence-backed case',
  ARRAY: 'Ordered table or matrix of values',
  ATLAS: 'Collection of maps or anatomical plates',
  AUDIT: 'Systematic independent check',
  AWARD: 'Distinction for outstanding scholarship',
  AXIAL: 'Oriented along a central axis',
  AXIOM: 'Foundational assumption taken without proof',
  BASED: 'Grounded in empirical evidence',
  BASIC: 'Foundational, as ___ science',
  BASIS: 'Spanning set of vectors in linear algebra',
  BENCH: 'Laboratory worktable',
  BLIND: 'Double-___ peer review (anonymous authors)',
  BOARD: 'Editorial committee of a journal',
  BOOKS: 'Published scholarly monographs',
  BOUND: 'Theoretical upper or lower limit',
  BRIEF: 'Concise research summary',
  BUILD: 'Construct atop prior discoveries',
  CANON: 'Core foundational works of a field',
  CASES: 'Empirical examples analyzed',
  CAUSE: 'Factor producing an observed effect',
  CHAIR: 'Department leader or session moderator',
  CHALK: 'Classic seminar blackboard stick',
  CHAOS: 'Sensitive dependence on initial conditions',
  CHART: 'Graphical summary of data',
  CHECK: 'Verify results independently',
  CIRCA: 'Approximately, for historical dates',
  CITED: 'Referenced in another paper',
  CITES: 'Credits earlier scholarly work',
  CLAIM: 'Assertion backed by evidence',
  CLASS: 'Taxonomic or statistical category',
  CLEAN: 'Curated and free of measurement noise',
  CLEAR: 'Lucid and unambiguous, as prose',
  CLOCK: 'Precision timing instrument',
  CLUES: 'Hints guiding an investigation',
  COINS: 'Invents a new scientific term',
  COUNT: 'Total tally of observations',
  COVER: 'Front page of a journal issue',
  CREDO: 'Guiding scholarly principle',
  CROSS: '___-disciplinary collaboration',
  CUBIC: 'Degree-three polynomial',
  CURIE: 'Two-time Nobel laureate Marie ___',
  CURVE: 'Smooth line fitted to observations',
  CYCLE: 'Repeating sequence of states',
  DATES: 'Chronological publication years',
  DATUM: 'Single verified empirical observation',
  DEANS: 'University school heads',
  DEBUT: 'First published work in a career',
  DECAY: 'Gradual decline over time',
  DEFER: 'Leave for future work',
  DELAY: 'Lag between discovery and citation',
  DELTA: 'Greek letter Δ denoting change',
  DELVE: 'Investigate a topic deeply',
  DENSE: 'Tightly packed with information',
  DEPTH: 'Thoroughness of an analysis',
  DIARY: 'Longitudinal field logbook',
  DIGIT: 'Single numerical symbol (0–9)',
  DOGMA: 'Long-held assumption ripe for testing',
  DOUBT: 'Healthy scientific skepticism',
  DRAFT: 'Preliminary version of a manuscript',
  DRIFT: 'Gradual shift in a distribution',
  EDGES: 'Links joining nodes in a network',
  EDITS: 'Revisions made before publication',
  ELITE: 'Flagship, as top-tier journals',
  EPOCH: 'Distinct period of time or iteration',
  EQUAL: 'Identical in numerical value',
  EQUIP: 'Outfit a research facility',
  ERROR: 'Standard ___ (precision of an estimate)',
  ESSAY: 'Structured analytical prose work',
  ETHIC: 'Principle of responsible scholarship',
  ETHOS: 'Guiding norms of a research community',
  EVENT: 'Measured outcome in probability',
  EXACT: 'Precise, with zero approximation',
  EXAMS: 'Qualifying academic assessments',
  EXERT: 'Apply a physical or social force',
  EXIST: 'Be demonstrated empirically',
  EXPOS: 'Research poster showcases',
  FACET: 'One dimension of a complex phenomenon',
  FACTS: 'Verified empirical findings',
  FALSE: 'Refuted by the evidence',
  FAULT: 'Flaw—or geological fracture',
  FIELD: 'Academic discipline',
  FINAL: 'Camera-ready manuscript version',
  FINDS: 'Uncovers through research',
  FIRST: 'Lead ___ author on a byline',
  FIXED: 'Held constant in a controlled study',
  FLASK: 'Conical glass laboratory vessel',
  FLAWS: 'Methodological weaknesses',
  FOCAL: '___ point (center of convergence)',
  FOCUS: 'Primary subject of inquiry',
  FOLDS: 'Cross-validation splits',
  FOLIO: 'Page header or large printed sheet',
  FONTS: 'Typefaces in a publication',
  FORAY: 'First excursion into a new field',
  FORUM: 'Venue for scholarly exchange',
  FOUND: 'Discovered empirically',
  FRAME: 'Conceptual perspective on a problem',
  FRAUD: 'Fabricated data breach of integrity',
  FUNDS: 'Grant money supporting inquiry',
  FUSED: 'Combined across disciplines',
  FUZZY: 'Approximate rather than binary',
  GAINS: 'Measured improvements',
  GAMMA: 'Third Greek letter γ',
  GAUGE: 'Precision measuring instrument',
  GAUSS: 'Mathematician behind the normal curve',
  GENRE: 'Category of scholarly or literary work',
  GLOBE: 'Spherical map of the world',
  GLYPH: 'Individual printed symbol',
  GOALS: 'Research objectives',
  GRADE: 'Evaluative mark or quality tier',
  GRADS: 'Graduate students and researchers',
  GRAIL: 'Long-sought Holy ___ of a field',
  GRANT: 'Competitive research funding award',
  GRAPH: 'Network of nodes & edges—or data chart',
  GRASP: 'Comprehend thoroughly',
  GREEK: 'Alphabet supplying α, β, γ, Δ, σ',
  GRIDS: 'Coordinate lattices or puzzle boards',
  GROUP: 'Control or experimental cohort',
  GUESS: 'Educated hypothesis',
  GUEST: 'Invited seminar speaker',
  GUIDE: 'Reference manual or handbook',
  HENCE: '"Therefore," concluding a proof',
  HINTS: 'Clues pointing toward a solution',
  HONOR: 'Academic distinction',
  HOSTS: 'Institutions organizing a symposium',
  HUMAN: '___-subjects ethics review',
  HUNCH: 'Early intuition before formal testing',
  IDEAL: 'Theoretical benchmark standard',
  IDEAS: 'Concepts propelling scholarship',
  IDIOM: 'Distinctive turn of phrase',
  IMAGE: 'Microscopy plate or visual figure',
  IMPLY: 'Entail logically',
  INDEX: 'Alphabetical guide—or citation h-___',
  INFER: 'Deduce from empirical evidence',
  INNER: '___ product of two vectors',
  INPUT: 'Variable fed into a system',
  INSET: 'Zoomed sub-panel inside a figure',
  INTER: '___disciplinary bridge',
  INTRO: 'Opening section of a paper',
  ISSUE: 'Single numbered journal release',
  ITEMS: 'Survey questions or test entries',
  JOINT: 'Co-authored by multiple scholars',
  KAPPA: 'Inter-rater agreement statistic κ',
  KNOWN: 'Well-established in the literature',
  LABEL: 'Category tag or chart annotation',
  LABOR: 'Sustained experimental work',
  LATEX: 'Standard scientific typesetting system',
  LEADS: 'Directs a research project',
  LEAPS: 'Major breakthroughs',
  LEARN: 'Acquire knowledge systematically',
  LEAST: '___-squares line fitting',
  LEMMA: 'Auxiliary theorem proved along the way',
  LEVEL: 'Significance ___ (e.g. p < 0.05)',
  LIMIT: 'Value a sequence approaches',
  LINES: 'Plotted curves or printed text rows',
  LINKS: 'Citation edges connecting papers',
  LISTS: 'Ordered bibliographies',
  LITER: 'Metric measure of volume',
  LOCAL: '___ maximum (peak within a neighborhood)',
  LOCUS: 'Set of points satisfying a condition',
  LOGIC: 'Formal system of valid inference',
  LOWER: '___ bound in mathematical analysis',
  LUCID: 'Crystal-clear, as great exposition',
  MACRO: 'Large-scale level of analysis',
  MAJOR: '___ revision (substantial peer edits)',
  MATCH: 'Pair up control and treatment subjects',
  MATHS: 'Mathematics, in British usage',
  MEANS: 'Arithmetic averages across groups',
  MEDIA: 'Channels for communicating findings',
  MERGE: 'Combine two datasets cleanly',
  MERIT: 'Scholarly quality and rigor',
  METER: 'SI base unit of length',
  MICRO: 'Small-scale level of analysis',
  MINDS: 'Collaborating thinkers',
  MINOR: '___ revision (light peer edits)',
  MINUS: 'Subtraction sign',
  MIXED: '___-methods study (qual + quant)',
  MODAL: 'Most frequent in a distribution',
  MODEL: 'Formal representation of a system',
  MODES: 'Peaks of a probability distribution',
  MOTIF: 'Recurring structural pattern',
  MULTI: '___-disciplinary collaboration',
  NADIR: 'Lowest point on a trajectory',
  NAIVE: 'Simple baseline assumption',
  NAMED: 'Coined an official designation for',
  NAMES: 'Authors on a byline',
  NEXUS: 'Central intersection of ideas',
  NICHE: 'Specialized area of inquiry',
  NODAL: 'Pertaining to network vertices',
  NODES: 'Vertices connected in a graph',
  NOISE: 'Random variation obscuring signal',
  NOISY: 'High-variance, as raw measurements',
  NORMS: 'Vector lengths—or community standards',
  NOTED: 'Highlighted in the literature',
  NOTES: 'Field observations or footnotes',
  NOVEL: 'Original and previously unreported',
  NULLS: 'Missing entries in a dataset',
  OCCUR: 'Appear in an observed sample',
  OCTAL: 'Base-eight numeral system',
  OFTEN: 'At high frequency',
  OGIVE: 'Cumulative frequency curve',
  ONSET: 'Beginning of an observed trend',
  OPINE: 'Offer peer-review judgment',
  ORALS: 'Spoken doctoral qualifying exams',
  ORDER: '___ of magnitude (factor of ten)',
  OUTER: '___ product of two vectors',
  OVERT: 'Directly observable rather than latent',
  PAGES: 'Length limit of a manuscript',
  PAIRS: 'Matched experimental couples',
  PANEL: 'Symposium group or multi-part figure',
  PAPER: 'Core published unit of scholarship',
  PARTS: 'Subsections of a study',
  PATHS: 'Trajectories through a network',
  PEAKS: 'Local maxima on a spectrum or chart',
  PEERS: 'Fellow scholars who referee manuscripts',
  PHASE: 'Distinct stage of an investigation',
  PILOT: 'Small-scale preliminary study',
  PITCH: 'Concise grant or talk overview',
  PITHY: 'Brief yet rich in meaning',
  PIVOT: 'Shift research direction mid-project',
  PLACE: 'Geographic site of field research',
  PLANE: 'Flat two-dimensional Euclidean surface',
  PLANS: 'Pre-registered study protocols',
  PLATE: 'Full-page illustrated monograph figure',
  PLOTS: 'Charts visualizing empirical results',
  PLUMB: 'Measure depth thoroughly',
  PODIA: 'Lecterns for keynote speakers',
  POINT: 'Single plotted observation',
  POLAR: 'Coordinate system using radius & angle',
  POLLS: 'Structured opinion surveys',
  PORED: 'Studied archival pages intently',
  POSED: 'Formulated a research question',
  POSIT: 'Propose a formal hypothesis',
  POWER: 'Statistical ___ (1 − β)',
  PRESS: 'University ___ (academic publisher)',
  PRIMA: '___ facie (on first evidence)',
  PRIME: 'Integer divisible only by 1 and itself',
  PRINT: 'Ink-on-paper journal edition',
  PRIOR: 'Bayesian belief before observing data',
  PRIZE: 'Major honor like the Nobel or Fields',
  PROBE: 'Targeted diagnostic measurement',
  PROFS: 'University professors, briefly',
  PROOF: 'Rigorous mathematical verification',
  PROSE: 'Clear expository writing',
  PROVE: 'Demonstrate with logical certainty',
  PROXY: 'Indirect measurable substitute variable',
  PUPIL: 'Student—or light-admitting eye opening',
  QUALM: 'Methodological reservation',
  QUERY: 'Structured database search',
  QUEST: 'Sustained search for answers',
  QUOTA: 'Fixed target count in sampling',
  QUOTE: 'Verbatim excerpt from a source',
  RADII: 'Plural of radius',
  RADIX: 'Base of a positional number system',
  RANGE: 'Span from minimum to maximum value',
  RANKS: 'Ordered positions in a comparison',
  RATED: 'Scored by independent evaluators',
  RATER: 'Human judge coding observations',
  RATES: 'Frequencies per unit time',
  RATIO: 'Quotient comparing two quantities',
  RAZOR: 'Occam’s ___ (prefer simpler explanations)',
  REACH: 'Breadth of scholarly impact',
  READS: 'Studies published literature',
  READY: 'Camera-___ (final typeset draft)',
  REALM: 'Domain of inquiry',
  REALS: 'The set of real numbers ℝ',
  REBUT: 'Answer reviewer objections formally',
  RECAP: 'Brief concluding synthesis',
  RECTO: 'Right-hand page of an open volume',
  RECUR: 'Repeat according to a rule',
  REFER: 'Direct readers to a source',
  REFIT: 'Re-estimate a statistical curve',
  REIFY: 'Treat an abstract concept as concrete',
  RELAX: 'Loosen a mathematical assumption',
  REMAP: 'Transform coordinates to a new grid',
  REMIT: 'Subject scope of a journal',
  RENEW: 'Extend a multi-year grant',
  REPLY: 'Formal response to a commentary',
  REPRO: 'Reproducibility, for short',
  RERUN: 'Repeat an experiment for confirmation',
  REUSE: 'Analyze an open dataset anew',
  RIDGE: 'Regularized regression method',
  RIGOR: 'Methodological exactness and discipline',
  RINGS: 'Algebraic structures in number theory',
  RISKS: 'Measured probabilities of harm',
  RIVAL: 'Competing explanatory hypothesis',
  ROBES: 'Academic commencement regalia',
  ROLES: 'Functions played by variables or authors',
  ROMAN: 'Upright (non-italic) serif type',
  ROOTS: 'Solutions where f(x) = 0',
  ROUGH: 'Early unpolished manuscript draft',
  ROUND: 'Cycle of peer review (1st or 2nd)',
  RULED: 'Divided by crisp print lines',
  RULER: 'Straightedge for measuring length',
  RULES: 'Formal axioms or editorial guidelines',
  SCALE: 'Order of magnitude—or measurement axis',
  SCANS: 'Imaging outputs or rapid surveys',
  SCANT: 'Too sparse for statistical power',
  SCOPE: 'Boundaries of what a study examines',
  SCORE: 'Quantitative evaluation result',
  SCOUR: 'Search an archive thoroughly',
  SENSE: 'Empirical intuition or perception',
  SERIF: 'Small stroke finishing a printed letter',
  SETUP: 'Experimental apparatus and protocol',
  SHAPE: 'Geometric form of a distribution',
  SHARE: 'Publish open data and methods',
  SHEET: 'Single printed page',
  SHIFT: 'Paradigm ___ (Kuhn’s concept)',
  SHORT: 'Concise 4-page research note',
  SHOWN: 'Demonstrated in Figure 1',
  SHOWS: 'Establishes empirically',
  SIEVE: 'Eratosthenes’ prime-finding method',
  SIFTS: 'Filters primary sources carefully',
  SIGMA: 'Standard deviation σ (or summation Σ)',
  SIGNS: 'Positive or negative mathematical symbols',
  SILOS: 'Isolated academic disciplines',
  SINES: 'Periodic trigonometric curves',
  SITED: 'Located at a field station',
  SITES: 'Field-research locations',
  SIZES: 'Sample counts across cohorts',
  SKEWS: 'Distorts symmetry in a sample',
  SKIMS: 'Reads abstract and figures first',
  SLATE: 'Full lineup of annual publications',
  SLICE: 'Cross-section of a dataset or specimen',
  SLIDE: 'Presentation frame or microscope glass',
  SLOPE: 'Rate of change dy/dx along a line',
  SOLOS: 'Single-authored publications',
  SOLVE: 'Find the answer to an open problem',
  SORTS: 'Arranges records in order',
  SOUND: 'Methodologically valid and reliable',
  SPACE: 'Mathematical set with structure',
  SPANS: 'Covers multiple years or fields',
  SPEAK: 'Present findings at a symposium',
  SPECS: 'Detailed technical parameters',
  SPINE: 'Bound edge of a printed journal',
  SPLIT: 'Partition into separate groups',
  STAGE: 'Step in a multi-phase protocol',
  START: 'Initial condition of a trial',
  STATE: 'Current configuration of a system',
  STATS: 'Quantitative summary figures, briefly',
  STEPS: 'Sequential stages in a proof',
  STETS: 'Restores deleted text in proofing',
  STILL: 'Cited years later',
  STORY: 'Narrative arc uniting findings',
  STUDY: 'Systematic empirical investigation',
  STYLE: 'House citation format (APA, Chicago)',
  SUITE: 'Coordinated set of diagnostic tests',
  SUMMA: '___ cum laude (highest academic honors)',
  SUPRA: '"Above," in scholarly Latin cross-references',
  SURGE: 'Rapid rise in annual citations',
  SWEEP: 'Systematic search over parameter values',
  TABLE: 'Grid of numerical results in a paper',
  TACIT: 'Unstated background assumption',
  TAILS: 'Extreme ends of a probability curve',
  TAINT: 'Contaminate a sample or split',
  TALKS: 'Symposium lectures',
  TALLY: 'Running count of observations',
  TASKS: 'Structured experimental assignments',
  TEACH: 'Instruct university students',
  TEAMS: 'Collaborating research groups',
  TEMPO: 'Cadence of scholarly output',
  TENET: 'Core principle of a theory',
  TENOR: 'Overall thrust of an argument',
  TERMS: 'Technical vocabulary of a field',
  TERSE: 'Crisply concise, as an abstract',
  TESTS: 'Statistical hypothesis checks',
  TEXTS: 'Primary written documents',
  THEME: 'Unifying thread across studies',
  THETA: 'Greek letter θ (angle or parameter)',
  THINK: 'Reason carefully through a puzzle',
  TICKS: 'Interval marks along a chart axis',
  TIERS: 'Ranked categories',
  TILDE: 'Symbol ~ denoting approximation',
  TIMED: 'Measured with a stopwatch',
  TITLE: 'Heading of a published paper',
  TOMES: 'Thick scholarly volumes',
  TOOLS: 'Instruments and analytical utilities',
  TOPIC: 'Subject of scholarly inquiry',
  TOTAL: 'Summed aggregate count',
  TOURS: 'Visiting lecture circuits',
  TRACE: 'Sum of diagonal entries of a matrix',
  TRACK: 'Themed stream at a conference',
  TRACT: 'Short scholarly treatise',
  TRAIL: 'Chain of citations back to an origin',
  TRAIT: 'Observable characteristic',
  TREAT: 'Examine analytically (or dose a cohort)',
  TREES: 'Branching phylogenetic or parse diagrams',
  TREND: 'Long-term directional movement',
  TRIAL: 'Controlled experimental run',
  TRIED: 'Tested empirically',
  TRIOS: 'Three-author collaborations',
  TROVE: 'Rich archival collection',
  TRUTH: 'Ground ___ (reality being estimated)',
  TUPLE: 'Ordered mathematical list of elements',
  TUTOR: 'Academic instructor or mentor',
  TYPES: 'Categories in a taxonomy',
  TYPOS: 'Editorial slips caught in proofs',
  UNARY: 'Operating on a single argument',
  UNIFY: 'Bring separate theories under one roof',
  UNION: 'Set-theoretic combination A ∪ B',
  UNITE: 'Bridge distinct disciplines',
  UNITS: 'Standardized measurement quantities',
  UNITY: 'Mathematical value 1',
  UPPER: '___ bound on an error term',
  USAGE: 'Observed frequency of a word',
  USUAL: 'Standard baseline condition',
  VAGUE: 'Lacking operational precision',
  VALID: 'Logically and empirically sound',
  VALUE: 'Measured numerical result',
  VENUE: 'Journal or conference publishing a work',
  VERSO: 'Left-hand page of an open book',
  VIEWS: 'Analytical perspectives',
  VITAL: 'Essential to the conclusion',
  VITAE: 'Curriculum ___ (academic resume)',
  VOCAB: 'Domain lexicon, for short',
  VOUCH: 'Attest with supporting evidence',
  WAIVE: 'Grant an open-access fee exemption',
  WEIGH: 'Assign relative importance to',
  WIDTH: 'Spread of a confidence interval',
  WORDS: 'Tokens in a lexicon',
  WORKS: 'Published scholarly outputs',
  WORLD: 'Global scholarly community',
  WRITE: 'Draft a paper',
  WROTE: 'Authored a study',
  YEARS: 'Time span along a career axis',
  YIELD: 'Measured output or return',
  ZEROS: 'Points where a function equals 0',
};

// Tier 1: Domain-Specific Research Packs (boosted automatically when matching the researcher's field!)
const DOMAIN_RESEARCH_CLUES: Record<Exclude<ResearchDomain, 'general'>, Record<string, string>> = {
  ai_cs: {
    API: 'Programmatic interface between software tools',
    BIT: 'Single binary digit (0 or 1)',
    CNN: 'Convolutional neural network, briefly',
    CPU: 'Central processor executing instructions',
    DAG: 'Directed acyclic graph',
    GPU: 'Accelerator powering parallel tensor math',
    HEX: 'Base-16 hexadecimal notation',
    LLM: 'Large language model, for short',
    NLP: 'Computational study of human language, briefly',
    RAG: 'Retrieval-augmented generation, briefly',
    SQL: 'Relational database query language',
    SVD: 'Singular value decomposition, briefly',
    BYTE: 'Group of eight bits',
    CODE: 'Executable source implementation',
    FORK: 'Branch an open-source repository',
    GATE: 'Boolean logic or attention switch',
    HASH: 'Fixed-length cryptographic digest',
    HEAP: 'Tree-based priority-queue structure',
    LINT: 'Automated static code-quality check',
    LISP: 'Historic AI programming language',
    LOOP: 'Iterative control block in code',
    LOSS: 'Objective function minimized in training',
    MASK: 'Hidden token slot in self-supervised learning',
    MESH: 'Polygonal 3D computer-graphics surface',
    NETS: 'Neural networks, for short',
    PORT: 'Network socket endpoint number',
    REPO: 'Version-controlled code home',
    RUST: 'Memory-safe systems programming language',
    SINK: 'Graph node with zero outgoing edges',
    SYNC: 'Coordinate concurrent processes',
    TYPE: 'Static data classification in TypeScript',
    AGENT: 'Autonomous software entity acting in a loop',
    ALIGN: 'Steer model behavior toward human intent',
    ARRAY: 'Contiguous indexed memory structure',
    BATCH: 'Group of examples processed per gradient step',
    BENCH: '___mark (standardized evaluation suite)',
    BYTES: 'Units of computer memory',
    CACHE: 'Fast lookup layer storing recent results',
    CHAIN: '___-of-thought step-by-step reasoning',
    CLOUD: 'On-demand remote compute infrastructure',
    CODED: 'Implemented in software',
    CORES: 'Independent CPU execution units',
    DEBUG: 'Track down and fix a software defect',
    EMBED: 'Project discrete symbols into vector space',
    EPOCH: 'One complete pass through training data',
    FLOAT: 'Floating-point decimal representation',
    FLOPS: 'Floating-point operations per second',
    INPUT: 'Prompt or feature vector fed to a model',
    LAYER: 'Composable transformation in a neural net',
    LEXIS: 'Total vocabulary of a language',
    MODAL: 'Multi-___ (combining text, image, audio)',
    PARSE: 'Analyze syntactic structure of input',
    PATCH: 'Small code fix—or ViT image square',
    PIXEL: 'Smallest addressable dot in an image',
    PROBE: 'Linear classifier testing internal representations',
    PRUNE: 'Remove redundant weights from a network',
    QUEUE: 'First-in, first-out scheduling line',
    REPOS: 'Open-source code repositories',
    ROBOT: 'Embodied autonomous machine',
    SCHWA: 'Unstressed central vowel ə in phonetics',
    SHARD: 'Horizontal partition of a large dataset',
    SHELL: 'Command-line interpreter',
    STACK: 'Last-in, first-out data structure',
    STEMS: 'Morphological word roots',
    SWARM: 'Coordinated multi-agent collective',
    TENSE: 'Grammatical marker of time',
    TOKEN: 'Subword unit processed by a language model',
    TRAIN: 'Optimize model parameters on examples',
    TRIES: 'Prefix-tree lookup structures',
    TUNED: 'Fine-___ for a target domain',
    TWEAK: 'Small hyperparameter adjustment',
    VOXEL: 'Three-dimensional volumetric pixel',
  },
  bio_med: {
    BIO: 'Prefix for life sciences',
    DNA: 'Double-helix hereditary molecule',
    ECO: 'Prefix for environmental biology',
    FLY: 'Drosophila (classic genetics model)',
    GEL: 'Electrophoresis separation matrix',
    MED: 'Relating to clinical practice, briefly',
    PEA: 'Mendel’s classic heredity plant',
    RAT: 'Laboratory model mammal',
    REM: 'Rapid-eye-movement sleep stage',
    RNA: 'Single-stranded genetic messenger',
    ROD: 'Low-light retinal photoreceptor cell',
    CELL: 'Fundamental structural unit of life',
    CONE: 'Color-sensing retinal photoreceptor',
    CURE: 'Complete clinical remission',
    DISH: 'Petri ___ for microbial cultures',
    DOSE: 'Administered therapeutic quantity',
    DRUG: 'Pharmacological compound',
    EXON: 'Protein-coding gene segment',
    GENE: 'Hereditary unit along a chromosome',
    GERM: 'Pathogenic microorganism',
    HEAL: 'Restore damaged tissue',
    HERB: 'Non-woody seed plant',
    HOST: 'Organism harboring a symbiont or virus',
    LOBE: 'Major anatomical division of the brain',
    LUNG: 'Primary respiratory organ',
    MICE: 'Classic biomedical model organisms',
    PUPA: 'Insect metamorphic stage',
    SKIN: 'Body’s largest protective organ',
    SOMA: 'Cell body of a neuron',
    SWAB: 'Sterile specimen-collection tip',
    ULNA: 'Inner forearm bone',
    UREA: 'Nitrogenous metabolic compound',
    VEIN: 'Blood-returning vessel',
    VIAL: 'Small glass specimen tube',
    WARD: 'Hospital clinical unit',
    WORM: 'C. elegans (classic model organism)',
    AMINO: '___ acid (protein building block)',
    BIOME: 'Large regional ecological community',
    BRAIN: 'Central organ of the nervous system',
    CELLS: 'Microscopic building blocks of organisms',
    DOCKS: 'Binds a ligand to a protein pocket',
    DOSES: 'Measured clinical quantities',
    EXONS: 'Expressed coding regions of a gene',
    FAUNA: 'Animal life of a region',
    FEMUR: 'Longest bone in the human body',
    FEVER: 'Elevated body-temperature immune response',
    FLORA: 'Plant life of a region',
    FUNGI: 'Eukaryotic kingdom including yeasts & molds',
    GENES: 'Segments of DNA encoding traits',
    GENUS: 'Taxonomic rank just above species',
    GLAND: 'Hormone- or fluid-secreting organ',
    HEART: 'Muscular circulatory pump',
    HELIX: 'Double-spiral geometry of DNA',
    ISLET: 'Insulin-producing pancreatic cell cluster',
    LARVA: 'Juvenile insect developmental stage',
    LIPID: 'Membrane-forming biological fat molecule',
    LIVER: 'Primary metabolic and detoxifying organ',
    LUNGS: 'Paired pulmonary organs',
    LYMPH: 'Fluid circulating immune cells',
    LYSIS: 'Rupture of a cell membrane',
    MEDIC: 'Clinical practitioner',
    NERVE: 'Bundle of signal-carrying axons',
    NURSE: 'Frontline clinical care specialist',
    ORGAN: 'Coordinated tissue structure',
    OVARY: 'Reproductive or seed-bearing organ',
    PHAGE: 'Virus that infects bacteria',
    PHYLA: 'Major taxonomic divisions of life',
    PIPET: 'Precision liquid-dispensing lab tool',
    PLANT: 'Photosynthetic multicellular organism',
    POLIO: 'Viral disease conquered by Salk & Sabin',
    POLYP: 'Sessile cnidarian or tissue growth',
    PRION: 'Misfolded infectious protein',
    RENAL: 'Relating to the kidneys',
    SERUM: 'Cell-free liquid portion of blood',
    SMEAR: 'Thin specimen spread on a glass slide',
    SPORE: 'Dormant fungal or bacterial dispersal unit',
    STAIN: 'Dye revealing cellular structures',
    STENT: 'Scaffold keeping a vessel open',
    STOMA: 'Microscopic gas-exchange pore on a leaf',
    TAXON: 'Named group in biological classification',
    TIBIA: 'Primary shin bone',
    TITER: 'Measured antibody concentration',
    TOXIN: 'Biologically produced poison',
    TUMOR: 'Abnormal cellular growth',
    ULCER: 'Open lesion on a mucosal lining',
    VENOM: 'Injected biological toxin',
    VIRUS: 'Acellular infectious agent',
    XYLEM: 'Water-conducting vascular plant tissue',
    YEAST: 'Model unicellular fungus Saccharomyces',
  },
  phys_chem: {
    AMP: 'SI unit of electric current, briefly',
    ERG: 'Small CGS unit of energy',
    GAS: 'Compressible fluid state of matter',
    ION: 'Electrically charged atom or molecule',
    OHM: 'SI unit of electrical resistance (Ω)',
    ORE: 'Metal-bearing natural mineral',
    SOL: 'Solar day on Mars',
    ACID: 'Proton donor (pH < 7)',
    ATOM: 'Smallest unit of a chemical element',
    BEAM: 'Collimated stream of photons or particles',
    BOIL: 'Liquid-to-vapor phase transition',
    BOND: 'Attractive force joining atoms',
    COIL: 'Wound wire generating a magnetic field',
    COLD: 'Low thermal-energy state',
    DARK: '___ matter (unseen cosmic mass)',
    EDDY: 'Swirling vortex in turbulent flow',
    FLOW: 'Continuous motion of a fluid',
    FLUX: 'Rate of field or fluid passing a surface',
    FUSE: 'Combine light atomic nuclei',
    HEAT: 'Thermal energy in transit',
    IONS: 'Charged atomic species',
    IRON: 'Ferromagnetic element Fe',
    LAVA: 'Erupted molten silicate rock',
    MACH: 'Ratio of speed to the speed of sound',
    MARS: 'Fourth planet from the Sun',
    MASS: 'Measure of inertia and gravitational pull',
    MELT: 'Solid-to-liquid phase transition',
    MICA: 'Layered silicate crystal',
    MOLE: 'Avogadro’s number (6.022×10²³) of particles',
    MOON: 'Natural planetary satellite',
    MUON: 'Heavy unstable cousin of the electron',
    NEON: 'Inert noble gas Ne',
    PION: 'Lightest subatomic meson',
    SALT: 'Ionic compound of acid + base',
    SLIT: 'Double-___ quantum interference setup',
    SPIN: 'Intrinsic quantum angular momentum',
    VOLT: 'SI unit of electric potential',
    WATT: 'SI unit of power (joules per second)',
    WAVE: 'Propagating oscillation carrying energy',
    ZINC: 'Transition metal Zn',
    ANODE: 'Electrode where oxidation occurs',
    ATOMS: 'Fundamental chemical building blocks',
    COMET: 'Icy body orbiting the Sun',
    CRUST: 'Earth’s outermost rocky shell',
    DIODE: 'One-way semiconductor current valve',
    EARTH: 'Third planet from the Sun',
    ETHER: 'Disproved 19th-century light medium',
    FERMI: 'Nuclear physics pioneer Enrico ___',
    FLUID: 'Substance that flows under shear stress',
    FORCE: 'Mass times acceleration (F = ma)',
    GASES: 'Compressible states of matter',
    GEODE: 'Crystal-lined hollow rock',
    GLUON: 'Particle mediating the strong nuclear force',
    HERTZ: 'SI unit of frequency (cycles per second)',
    IONIC: 'Electrostatic bond between opposite ions',
    JOULE: 'SI unit of energy and work',
    LASER: 'Coherent monochromatic light source',
    LIDAR: 'Laser-based remote distance sensing',
    LIGHT: 'Electromagnetic radiation at speed c',
    LUMEN: 'SI unit of visible luminous flux',
    LUNAR: 'Pertaining to Earth’s Moon',
    MAGMA: 'Subterranean molten rock',
    MESON: 'Hadron made of a quark and antiquark',
    METAL: 'Lustrous electrically conductive element',
    MOLAR: 'Moles of solute per liter of solution',
    MOLES: 'Chemical quantities of 6.022×10²³ units',
    NOBLE: '___ gas (inert Group 18 element)',
    OPTIC: 'Relating to light and lenses',
    ORBIT: 'Gravitationally curved trajectory',
    OXIDE: 'Compound of oxygen and another element',
    OZONE: 'Triatomic stratospheric gas O₃',
    PHASE: 'Solid, liquid, gas, or wave offset',
    PRISM: 'Refractive glass dispersing wavelengths',
    PYREX: 'Thermal-shock-resistant lab glassware',
    QUARK: 'Elementary constituent of protons & neutrons',
    QUBIT: 'Quantum two-level unit of information',
    RADAR: 'Radio-wave detection and ranging',
    RADIO: 'Longest-wavelength electromagnetic band',
    RADON: 'Radioactive noble gas Rn',
    REDOX: 'Coupled reduction-oxidation reaction',
    SHALE: 'Fine-grained layered sedimentary rock',
    SHEAR: 'Parallel stress deforming a material',
    SOLAR: 'Relating to the Sun',
    SONAR: 'Acoustic underwater ranging',
    TESLA: 'SI unit of magnetic flux density (T)',
    THERM: 'Unit of heat energy',
    UMBRA: 'Darkest inner cone of an eclipse shadow',
    VAPOR: 'Gas phase below critical temperature',
    VOLTS: 'Units of electric potential',
    WAFER: 'Thin slice of semiconductor crystal',
    WATER: 'Polar solvent H₂O',
    WATTS: 'Units of electrical or mechanical power',
    WAVES: 'Electromagnetic or acoustic oscillations',
    WEBER: 'SI unit of magnetic flux (Wb)',
    XENON: 'Heavy noble gas Xe',
  },
  econ_hum: {
    ART: 'Visual or literary creative expression',
    FEE: 'Scheduled charge or tariff',
    GDP: 'Gross domestic product, briefly',
    LAW: 'Statute or legal doctrine',
    ODE: 'Lyric poem of praise',
    PAY: 'Compensation for labor',
    TAX: 'Public revenue levy',
    BOND: 'Fixed-income debt instrument',
    CASH: 'Liquid currency on hand',
    COST: 'Opportunity ___ (foregone alternative)',
    DEBT: 'Borrowed financial obligation',
    EPIC: 'Long heroic narrative poem',
    FIRM: 'Commercial enterprise studied in microeconomics',
    JURY: 'Panel rendering a legal verdict',
    LOAN: 'Credit extended at interest',
    MYTH: 'Traditional cultural narrative',
    PACT: 'Formal treaty or agreement',
    POEM: 'Structured literary verse',
    POET: 'Author of verse',
    POLL: 'Public-opinion survey',
    RENT: 'Economic ___ (surplus above opportunity cost)',
    RITE: 'Formal cultural ceremony',
    SAGA: 'Multi-generational historical narrative',
    TALE: 'Narrative story',
    TORT: 'Civil wrong in common law',
    VOTE: 'Formal democratic ballot',
    WAGE: 'Hourly compensation for labor',
    WRIT: 'Formal written court order',
    ASSET: 'Resource of economic value',
    CIVIC: 'Relating to citizenship and public life',
    COURT: 'Judicial forum',
    EDICT: 'Official historical proclamation',
    ELEGY: 'Reflective poetic lament',
    ETHIC: 'Moral principle in philosophy',
    ETHOS: 'Character and values of a community',
    FIRMS: 'Competing companies in a market',
    GLOSS: 'Marginal explanation of a historic text',
    IDIOM: 'Culturally specific expression',
    IRONY: 'Contrast between expectation and reality',
    JUDGE: 'Presiding officer of a court',
    JUROR: 'Member of a legal jury',
    LEGAL: 'Pertaining to law and statutes',
    MORAL: 'Pertaining to right conduct',
    MORES: 'Deeply held social customs',
    MYTHS: 'Foundational cultural narratives',
    NOVEL: 'Extended work of prose fiction',
    POEMS: 'Works of verse',
    POETS: 'Writers of lyric or epic verse',
    POLIS: 'Ancient Greek city-state',
    PRICE: 'Market-clearing monetary value',
    PROSE: 'Non-versified written discourse',
    RELIC: 'Surviving historical artifact',
    RUINS: 'Excavated architectural remains',
    RURAL: 'Non-urban countryside demographic',
    SALON: 'Intellectual and literary gathering',
    SHERD: 'Pottery fragment studied in archaeology',
    STATE: 'Sovereign political polity',
    STELE: 'Inscribed ancient stone slab',
    TAXES: 'Fiscal levies funding public goods',
    TORTS: 'Civil-law claims',
    TRADE: 'Voluntary exchange of goods',
    TROPE: 'Recurring rhetorical or literary motif',
    URBAN: 'City-dwelling demographic',
    VERSE: 'Metrical literary writing',
    VOTED: 'Cast a ballot',
    VOTER: 'Participant in an election',
    VOTES: 'Tallied ballots',
    WAGES: 'Labor market earnings',
    WRITS: 'Formal judicial decrees',
  },
};

// Tier 3: Strictly clean, honest everyday crossword glue (ONLY used when crossing geometry requires it — ZERO forced puns!)
const CLEAN_GENERAL_GLUE: Record<string, string> = {
  ACE: 'Top-notch',
  ACT: 'Take action',
  ADO: 'Fuss or bustle',
  AGE: 'Number of years old',
  AGO: 'In the past',
  AID: 'Lend a hand',
  AIR: 'Earth’s atmosphere',
  ALE: 'Brewed malt beverage',
  ALL: 'Every single one',
  ALP: 'High European peak',
  AND: 'Logical conjunction',
  ANT: 'Social colony insect',
  ANY: 'Whichever one',
  APE: 'Tailless primate',
  APT: 'Fitting and well-suited',
  ARE: 'Plural of "is"',
  ARK: 'Historic wooden vessel',
  ARM: 'Upper limb',
  ART: 'Creative visual craft',
  ASH: 'Volcanic or wood residue',
  ATE: 'Dined on',
  AWE: 'Sense of wonder',
  AXE: 'Wood-splitting tool',
  AYE: 'Parliamentary yes vote',
  BAN: 'Officially prohibit',
  BAT: 'Nocturnal flying mammal',
  BAY: 'Coastal inlet',
  BED: 'River channel bottom',
  BEE: 'Pollinating insect',
  BET: 'Wager on an outcome',
  BID: 'Formal offer',
  BIG: 'Large in scale',
  BOW: 'Front of a ship',
  BOX: 'Rectangular container',
  BUD: 'Undeveloped plant shoot',
  BUS: 'Transit coach',
  BUT: 'However',
  BUY: 'Purchase',
  CAB: 'Hired city taxi',
  CAM: 'Rotating mechanical lobe',
  CAN: 'Is able to',
  CAP: 'Upper ceiling',
  CAR: 'Four-wheeled vehicle',
  CAT: 'Domestic feline',
  COB: 'Core of an ear of corn',
  COD: 'North Atlantic fish',
  COG: 'Toothed gear wheel',
  COT: 'Folding camp bed',
  CRY: 'Call out aloud',
  CUB: 'Young bear or lion',
  CUE: 'Prompting signal',
  CUP: 'Measuring vessel',
  CUT: 'Trim down',
  DAM: 'Hydroelectric barrier',
  DAY: '24-hour span',
  DEN: 'Quiet home study',
  DEW: 'Morning condensation',
  DIE: 'Six-sided probability cube',
  DIG: 'Archaeological excavation',
  DIM: 'Faintly lit',
  DIN: 'Sustained background noise',
  DIP: 'Brief downward drop',
  DOC: 'Informal title for a PhD or MD',
  DOE: 'Female deer',
  DOG: 'Domesticated canine',
  DRY: 'Free of moisture',
  DUE: 'Scheduled to arrive',
  DUG: 'Excavated',
  DYE: 'Coloring stain',
  EAR: 'Organ of hearing',
  EAT: 'Consume a meal',
  EBB: 'Recede gradually',
  EEL: 'Elongated marine fish',
  EGG: 'Oval biological ovum',
  EGO: 'Sense of self',
  ELK: 'Large antlered deer',
  ELM: 'Tall shade tree',
  EMU: 'Flightless Australian bird',
  END: 'Final part',
  EON: 'Billion-year geologic span',
  ERE: 'Before, in older prose',
  EVE: 'Night before',
  EWE: 'Female sheep',
  EYE: 'Organ of sight',
  FAN: 'Enthusiastic supporter',
  FAR: 'At a great distance',
  FED: 'Supplied input to',
  FEN: 'Low marshy wetland',
  FEW: 'Not many',
  FIN: 'Fish stabilizer',
  FIR: 'Evergreen conifer',
  FIX: 'Repair cleanly',
  FOE: 'Rival adversary',
  FOG: 'Low cloud near the ground',
  FOR: 'In support of',
  FOX: 'Clever canine',
  FRY: 'Cook in a hot skillet',
  FUN: 'Enjoyable pastime',
  FUR: 'Soft mammalian coat',
  GEM: 'Precious stone',
  GET: 'Acquire',
  GNU: 'African wildebeest',
  GOT: 'Obtained',
  GUM: 'Resinous tree sap',
  GYM: 'Athletic hall',
  HAD: 'Possessed previously',
  HAS: 'Possesses',
  HAT: 'Head covering',
  HAY: 'Dried meadow grass',
  HEM: 'Folded fabric edge',
  HEN: 'Female poultry bird',
  HER: 'Possessive pronoun',
  HEW: 'Keep closely to a line',
  HID: 'Kept out of sight',
  HIM: 'Object pronoun',
  HIP: 'Pelvic joint',
  HIS: 'Possessive pronoun',
  HIT: 'Big success',
  HOE: 'Garden cultivating tool',
  HOP: 'Short springy leap',
  HOT: 'At high temperature',
  HOW: 'In what manner',
  HUE: 'Shade of color',
  HUM: 'Low steady vibration',
  HUT: 'Small field shelter',
  ICE: 'Frozen water',
  ICY: 'Coated with frost',
  ILK: 'Type or category',
  ILL: 'Unwell',
  IMP: 'Playful sprite',
  INN: 'Small hotel',
  IRE: 'Sharp annoyance',
  IRK: 'Vex slightly',
  IVY: 'Climbing campus vine',
  JAM: 'Fruit preserve',
  JAR: 'Wide-mouthed glass vessel',
  JAW: 'Hinged mandibular bone',
  JAY: 'Blue crested songbird',
  JET: 'High-speed stream or aircraft',
  JOB: 'Assigned task',
  JOG: 'Steady morning run',
  JOT: 'Write down quickly',
  JOY: 'Delight',
  JUG: 'Handled liquid pitcher',
  KEG: 'Wooden barrel',
  KEN: 'Range of understanding',
  KID: 'Young goat or child',
  KIN: 'Closely related',
  KIT: 'Set of tools',
  LAD: 'Young boy',
  LAG: 'Measured time delay',
  LAP: 'Single circuit of a track',
  LAX: 'Not sufficiently strict',
  LAY: 'Place horizontally',
  LEA: 'Open grassy meadow',
  LED: 'Guided from the front',
  LEE: 'Sheltered downwind side',
  LEG: 'Supporting limb',
  LET: 'Allow',
  LID: 'Container cover',
  LIE: 'Rest horizontally',
  LIP: 'Rim of a beaker',
  LOT: 'Large quantity',
  LOW: 'Near the bottom',
  MAN: 'Adult human male',
  MAR: 'Blemish slightly',
  MAT: 'Flat woven pad',
  MAY: 'Spring month',
  MEN: 'Plural of man',
  MET: 'Encountered',
  MID: 'In the middle of',
  MIX: 'Blend together',
  MOW: 'Trim a lawn',
  MUD: 'Wet earth sediment',
  MUG: 'Coffee vessel at a desk',
  NAP: 'Brief midday rest',
  NAY: 'Dissenting vote',
  NEW: 'Brand-___',
  NIB: 'Fountain-pen tip',
  NIL: 'Zero',
  NOD: 'Silent sign of agreement',
  NOR: 'Neither’s partner',
  NOT: 'Logical negation',
  NOW: 'At the present moment',
  NUN: 'Cloistered sister',
  NUT: 'Hard-shelled seed',
  OAF: 'Clumsy person',
  OAK: 'Acorn-bearing tree',
  OAR: 'Rowing blade',
  OAT: 'Cereal grain',
  ODD: 'Not even',
  ODE: 'Lyric poem of praise',
  OFF: 'Switched down',
  OFT: 'Frequently, in verse',
  OIL: 'Viscous liquid lipid',
  OLD: 'From years past',
  ONE: 'Single unit',
  ORE: 'Metal-bearing mineral',
  OUR: 'Belonging to us',
  OUT: 'No longer inside',
  OVA: 'Biological egg cells',
  OWE: 'Be indebted to',
  OWL: 'Nocturnal bird',
  OWN: 'Possess',
  PAD: 'Lined notepad',
  PAL: 'Close friend',
  PAN: 'Wide camera sweep',
  PAT: 'Light tap',
  PAW: 'Animal foot',
  PAY: 'Compensate',
  PEG: 'Fixed reference marker',
  PER: 'For each',
  PET: 'Companion animal',
  PEW: 'Long wooden bench',
  PIG: 'Farmyard mammal',
  PIN: 'Map marker',
  PIT: 'Stone fruit core',
  PLY: 'Single layer of a sheet',
  POD: 'Small group',
  POT: 'Ceramic vessel',
  PRY: 'Inquire curiously',
  PUG: 'Small wrinkled dog',
  PUN: 'Play on words',
  PUP: 'Young canine',
  PUT: 'Place',
  RAG: 'Woven cloth',
  RAM: 'Male sheep',
  RAN: 'Executed a trial',
  RAP: 'Quick knock',
  RED: 'Crimson hue',
  RIB: 'Curved thoracic bone',
  RID: 'Free from',
  RIG: 'Experimental apparatus',
  RIM: 'Outer circular edge',
  RIP: 'Tear cleanly',
  ROB: 'Deprive unfairly',
  ROE: 'Fish eggs',
  ROT: 'Decompose organically',
  RUB: 'Apply friction to',
  RUE: 'Regret deeply',
  RUG: 'Woven floor mat',
  RYE: 'Hardy cereal grain',
  SAC: 'Fluid-filled biological pouch',
  SAD: 'Downcast',
  SAG: 'Droop under weight',
  SAP: 'Plant vascular fluid',
  SAT: 'Was seated',
  SAW: 'Observed visually',
  SAY: 'State aloud',
  SEA: 'Saltwater expanse',
  SEE: 'Observe visually',
  SEW: 'Stitch together',
  SHE: 'Subject pronoun',
  SHY: 'Short of a target',
  SIP: 'Taste a beverage slowly',
  SIR: 'Formal address',
  SIT: 'Take a chair',
  SIX: 'Half a dozen',
  SKI: 'Winter snow runner',
  SKY: 'Expansive blue overhead',
  SLY: 'Cleverly understated',
  SOB: 'Weep audibly',
  SOD: 'Grass-covered turf',
  SON: 'Male offspring',
  SOT: 'Habitual tippler',
  SOW: 'Plant seeds',
  SOY: 'Protein-rich legume',
  SPA: 'Mineral spring resort',
  SPY: 'Observe covertly',
  STY: 'Farm enclosure',
  SUE: 'Bring a civil claim',
  SUN: 'Earth’s star',
  TAB: 'File divider',
  TAG: 'Identifying label',
  TAN: 'Light brown shade',
  TAP: 'Gentle touch',
  TAR: 'Dark viscous pitch',
  TAT: 'Tit for ___',
  TAX: 'Public levy',
  TEA: 'Brewed afternoon cup',
  TEN: 'Base of the decimal system',
  THE: 'Definite article',
  THY: 'Archaic "your"',
  TIC: 'Involuntary twitch',
  TIE: 'Equal score',
  TIN: 'Chemical element Sn',
  TOE: 'Foot digit',
  TON: 'Two thousand pounds',
  TOO: 'In addition',
  TOP: 'Highest point',
  TOT: 'Small child',
  TOW: 'Pull behind',
  TOY: 'Simple illustrative ___ model',
  TRY: 'Make an attempt',
  TUB: 'Wide open basin',
  TUG: 'Firm pull',
  TWO: 'A pair',
  URN: 'Pedestaled vase',
  VAN: 'Cargo transport vehicle',
  VAT: 'Large industrial tank',
  VEE: 'V-shaped notch',
  VEX: 'Puzzle or annoy',
  VIE: 'Compete closely',
  VOW: 'Solemn pledge',
  WAD: 'Compressed bundle',
  WAG: 'Move side to side',
  WAN: 'Pale and muted',
  WAR: 'Armed conflict',
  WAS: 'Existed previously',
  WAX: 'Increase gradually, as a moon',
  WAY: 'Path or route',
  WEB: 'Interconnected network',
  WED: 'Unite closely',
  WEE: 'Tiny',
  WET: 'Saturated with liquid',
  WHO: 'Which person',
  WHY: 'For what reason',
  WIG: 'Theatrical hairpiece',
  WIN: 'Come out victorious',
  WIT: 'Clever humor',
  WOE: 'Deep sorrow',
  WOK: 'Round-bottomed pan',
  WON: 'Finished first',
  WOO: 'Seek to win over',
  WRY: 'Dryly ironic',
  YAK: 'High-altitude Himalayan ox',
  YAM: 'Starchy root tuber',
  YAP: 'Short sharp bark',
  YAW: 'Rotational drift around a vertical axis',
  YEA: 'Affirmative vote',
  YEN: 'Japanese currency',
  YES: 'Affirmative reply',
  YET: 'Up until now',
  YEW: 'Evergreen conifer tree',
  YIN: 'Complementary counterpart to yang',
  YOU: 'The reader',
  ZAP: 'Deliver a brief electric pulse',
  ZEN: 'Calm meditative clarity',
  ZIP: 'Zero—or compress a file',
  ZOO: 'Zoological park',
  ABLE: 'Capable',
  ALSO: 'In addition',
  ARCH: 'Curved structural span',
  AURA: 'Distinctive atmosphere',
  AWAY: 'At a distance',
  BACK: 'Reverse side',
  BAND: 'Group or frequency range',
  BARE: 'Unadorned',
  BEAT: 'Outperform',
  BEND: 'Curve gently',
  BEST: 'Highest-ranked',
  BLUE: 'Color of a clear sky',
  BODY: 'Main section',
  BOLD: 'Heavy typeface weight',
  BOTH: 'The two together',
  CALM: 'Unruffled',
  CAME: 'Arrived',
  CAMP: 'School of thought',
  CARD: 'Single sheet',
  CARE: 'Attentiveness',
  CAST: 'Group of contributors',
  CITY: 'Urban center',
  CLAN: 'Close-knit group',
  CLIP: 'Short excerpt',
  CLUB: 'Reading group',
  COLD: 'Low temperature',
  COME: 'Arrive',
  COOL: 'Calm and composed',
  CREW: 'Collaborating team',
  DARK: 'Lacking light',
  DASH: 'Punctuation mark —',
  DAWN: 'First light of day',
  DAYS: 'Calendar units',
  DEEP: 'Profound',
  DEFT: 'Skillful',
  DOOR: 'Entryway',
  DOWN: 'Vertical crossword direction',
  DROP: 'Release or decline',
  DUST: 'Fine particles',
  EACH: 'Every individual one',
  EARN: 'Merit through effort',
  EASE: 'Simplicity',
  EAST: 'Where the sun rises',
  EASY: 'Straightforward',
  ECHO: 'Reflected sound wave',
  ELSE: 'Otherwise',
  EVEN: 'Divisible by two',
  EVER: 'At any time',
  EXIT: 'Way out',
  EYES: 'Organs of sight',
  FACE: 'Front surface',
  FADE: 'Grow fainter',
  FALL: 'Autumn season',
  FAME: 'Wide recognition',
  FAST: 'High-speed',
  FEEL: 'Sense by touch',
  FINE: 'Delicate or satisfactory',
  FIRE: 'Combustion',
  FIRM: 'Solid and steady',
  FIVE: 'Number of squares per Mini row',
  FLAG: 'National emblem',
  FLAT: 'Level and smooth',
  FOUR: 'Number of sides on a square',
  FREE: 'At zero cost',
  FROM: 'Starting point preposition',
  FULL: 'Complete',
  GAME: 'Structured pastime',
  GAVE: 'Presented',
  GIFT: 'Talent or present',
  GIVE: 'Offer',
  GLAD: 'Pleased',
  GLOW: 'Soft steady light',
  GOLD: 'Precious metal Au',
  GOOD: 'High-quality',
  GRAY: 'Neutral tone',
  GREW: 'Increased in size',
  GRIT: 'Perseverance',
  GROW: 'Expand steadily',
  HALF: 'Fifty percent',
  HAND: 'Assist',
  HARD: 'Challenging',
  HAVE: 'Possess',
  HEAD: 'Leader or top',
  HEAR: 'Perceive sound',
  HELD: 'Maintained',
  HELP: 'Assist',
  HERE: 'In this place',
  HIGH: 'Elevated',
  HILL: 'Gentle rise of land',
  HOLD: 'Keep steady',
  HOME: 'Origin point',
  HOPE: 'Optimistic expectation',
  HOUR: 'Sixty minutes',
  HUGE: 'Enormous',
  ICON: 'Recognizable symbol',
  INCH: 'One-twelfth of a foot',
  INTO: 'Toward the inside of',
  ISLE: 'Small island',
  JADE: 'Deep green gemstone',
  JOIN: 'Connect together',
  JUMP: 'Leap forward',
  JUNE: 'Early summer month',
  JUST: 'Fair and exact',
  KEEN: 'Sharp and eager',
  KEEP: 'Retain',
  KEPT: 'Preserved',
  KIND: 'Category or sort',
  KNEW: 'Was aware of',
  LACK: 'Absence of',
  LAID: 'Set down',
  LAKE: 'Inland body of water',
  LAND: 'Arrive cleanly',
  LANE: 'Dedicated track',
  LAST: 'Final',
  LATE: 'Past the expected hour',
  LEFT: 'Opposite of right',
  LEND: 'Contribute temporarily',
  LESS: 'Smaller amount',
  LIFE: 'Living existence',
  LIFT: 'Elevate',
  LIKE: 'Similar to',
  LIVE: 'In real time',
  LOAD: 'Carry or fetch',
  LOCK: 'Fasten securely',
  LONG: 'Extended in length',
  LOOK: 'Inspect visually',
  LOSE: 'Fail to win',
  LOST: 'Misplaced',
  LOTS: 'A large quantity',
  LOVE: 'Deep passion',
  LUCK: 'Good fortune',
  MADE: 'Constructed',
  MAIL: 'Dispatched letters',
  MAKE: 'Create',
  MANY: 'Numerous',
  MATE: 'Partner',
  MILE: 'Distance unit',
  MINT: 'Brand-new condition',
  MISS: 'Fail to hit',
  MIST: 'Fine water droplets',
  MORE: 'Additional',
  MOST: 'The greatest share',
  MOVE: 'Change position',
  MUCH: 'A great deal',
  MUST: 'Essential requirement',
  NAME: 'Designation',
  NAVY: 'Deep dark blue',
  NEAR: 'Close by',
  NEED: 'Requirement',
  NEST: 'Structured shelter',
  NEWS: 'Freshly reported events',
  NEXT: 'Immediately following',
  NICE: 'Pleasant',
  NINE: 'Square of three',
  NONE: 'Zero',
  NOON: 'Midday',
  ONCE: 'A single time',
  ONLY: 'Sole',
  ONTO: 'Upon',
  OVER: 'Above',
  PALE: 'Light in shade',
  PARK: 'Green open space',
  PASS: 'Succeed',
  PAST: 'Earlier time',
  PAVE: 'Clear the way',
  PICK: 'Select',
  PILE: 'Stacked heap',
  PLAY: 'Engage in a game',
  PLUS: 'Addition sign',
  POLE: 'North or South extremity',
  POOR: 'Low in quality',
  POUR: 'Flow steadily',
  PULL: 'Draw toward oneself',
  PURE: 'Unmixed',
  PUSH: 'Move forward',
  RACE: 'Contest of speed',
  RAIL: 'Steel track',
  RAIN: 'Precipitation',
  RARE: 'Uncommon',
  REAR: 'Back side',
  REST: 'Pause',
  RICH: 'Abundant',
  RIDE: 'Journey on',
  RIPE: 'Ready',
  RISE: 'Ascend',
  ROAD: 'Route forward',
  ROAM: 'Wander widely',
  ROCK: 'Solid mineral mass',
  RODE: 'Travelled on',
  ROLL: 'Turn over smoothly',
  ROOF: 'Upper cover',
  ROOM: 'Interior space',
  ROSE: 'Climbed upward',
  RUSH: 'Hurry',
  SAFE: 'Secure',
  SAID: 'Stated',
  SAIL: 'Navigate by wind',
  SAME: 'Identical',
  SAND: 'Fine silica grains',
  SAVE: 'Preserve for later',
  SAYS: 'States',
  SEAL: 'Official stamp',
  SEAS: 'Large saltwater bodies',
  SEAT: 'Place to sit',
  SEEM: 'Appear',
  SELF: 'One’s own person',
  SELL: 'Exchange for value',
  SEND: 'Dispatch',
  SENT: 'Dispatched',
  SHED: 'Cast light',
  SHIP: 'Deliver to the world',
  SHOT: 'Attempt',
  SHUT: 'Closed',
  SIDE: 'Surface or edge',
  SILK: 'Fine natural fiber',
  SING: 'Vocalize melodically',
  SKIP: 'Pass over',
  SLIM: 'Narrow',
  SLIP: 'Minor mistake',
  SLOW: 'Unhurried',
  SNAP: 'Crisp break or photo',
  SNOW: 'Frozen crystals',
  SOAR: 'Rise rapidly',
  SOFT: 'Gentle',
  SOIL: 'Upper earth layer',
  SOLD: 'Persuaded',
  SOLE: 'Single',
  SOLO: 'On one’s own',
  SOME: 'An unspecified portion',
  SONG: 'Musical composition',
  SOON: 'Shortly',
  SOUL: 'Core spirit',
  SPIN: 'Rotate around an axis',
  SPOT: 'Notice',
  STAR: 'Luminous celestial body',
  STAY: 'Remain',
  STIR: 'Agitate gently',
  STOP: 'Come to a halt',
  SUCH: 'Of that kind',
  SUIT: 'Fit well',
  SURE: 'Certain',
  SWAP: 'Exchange',
  TACT: 'Diplomatic grace',
  TAKE: 'Adopt',
  TALL: 'Of great height',
  TAPE: 'Recording strip',
  THAN: 'Comparative word',
  THAT: 'Demonstrative pronoun',
  THEM: 'Object pronoun',
  THEN: 'At that earlier time',
  THEY: 'Plural pronoun',
  THIN: 'Slender',
  THIS: 'Present one',
  TIDE: 'Periodic sea rise',
  TIDY: 'Neat and orderly',
  TIED: 'Evenly matched',
  TILE: 'Square piece',
  TILT: 'Incline at an angle',
  TINT: 'Subtle color',
  TINY: 'Very small',
  TOLD: 'Informed',
  TONE: 'Overall voice or pitch',
  TOOK: 'Adopted',
  TORN: 'Divided between choices',
  TOWN: 'Municipality',
  TRAP: 'Snare',
  TRAY: 'Flat carrier',
  TRIM: 'Shorten cleanly',
  TRIP: 'Journey',
  TUBE: 'Hollow cylinder',
  TUNE: 'Adjust pitch or settings',
  TURN: 'Flip over',
  TWIN: 'Matched pair',
  UNDO: 'Reverse an action',
  UPON: 'Directly on top of',
  URGE: 'Strong impulse',
  USER: 'Person operating a tool',
  USES: 'Applications',
  VAIN: 'Without result',
  VAST: 'Immense',
  VEIL: 'Thin covering',
  VERB: 'Action word',
  VERY: 'To a high degree',
  WAIT: 'Pause before proceeding',
  WAKE: 'Trail left behind',
  WALL: 'Vertical barrier',
  WANE: 'Gradually diminish',
  WANT: 'Desire',
  WARM: 'Moderately heated',
  WARN: 'Alert in advance',
  WARP: 'Bend out of shape',
  WARY: 'Cautious',
  WEAK: 'Low in strength',
  WEAR: 'Have on',
  WEEK: 'Seven days',
  WELD: 'Join firmly',
  WELL: 'Thoroughly',
  WENT: 'Proceeded',
  WEST: 'Where the sun sets',
  WHAT: 'Question word',
  WHEN: 'At what time',
  WHOM: 'Formal object pronoun',
  WILD: 'Untamed',
  WILL: 'Future auxiliary',
  WIND: 'Moving air',
  WINE: 'Fermented grape drink',
  WING: 'Section of a building',
  WIPE: 'Clear cleanly',
  WIRE: 'Conductive strand',
  WISH: 'Hope for',
  WITH: 'Alongside',
  WOOD: 'Timber',
  WORN: 'Well-used',
  WRAP: 'Bring to a close',
  YARD: 'Three feet',
  YOUR: 'Belonging to you',
  ZEAL: 'Enthusiastic energy',
  ZEST: 'Lively enthusiasm',
  ZONE: 'Defined region',
  ZOOM: 'Magnify a view',
  // Clean honest 5-letter safety net (priority 3 — only used if geometry requires)
  ABOVE: 'Higher up on the page',
  AFTER: 'Following in time',
  AHEAD: 'Further forward',
  ALONG: 'Moving beside',
  AMONG: 'Surrounded by',
  APART: 'Separated by distance',
  ARENA: 'Venue for public debate',
  ARISE: 'Come into view',
  ASIDE: 'Brief remark to the side',
  AWAIT: 'Expect in the future',
  AWAKE: 'Alert and attentive',
  BEGIN: 'Commence',
  BEING: 'State of existence',
  BELOW: 'Lower down on the page',
  BLEND: 'Smoothly combine',
  BLOOM: 'Open into full flower',
  BRAVE: 'Courageous',
  BREAD: 'Daily baked staple',
  BREAK: 'Short pause between talks',
  BRING: 'Carry along',
  BROAD: 'Wide in scope',
  CARRY: 'Transport from place to place',
  CATCH: 'Capture cleanly',
  CHOSE: 'Selected among options',
  CLOSE: 'Near at hand',
  COAST: 'Where land meets the sea',
  CRAFT: 'Careful skilled work',
  CRISP: 'Clean and sharp',
  CROWD: 'Packed lecture audience',
  CROWN: 'Topmost cap',
  DAILY: 'Once every 24 hours',
  DOZEN: 'Group of twelve',
  DREAM: 'Ambitious vision',
  DRIVE: 'Motivating force',
  EAGER: 'Enthusiastically ready',
  EARLY: 'Ahead of schedule',
  ENTER: 'Step inside',
  ENTRY: 'Single catalog listing',
  EXTRA: 'Additional beyond baseline',
  FAITH: 'Deep trust',
  FEWER: 'A smaller count of',
  FIBER: 'Thin structural strand',
  FIFTH: 'Between fourth and sixth',
  FIFTY: 'Half a century',
  FLOOR: 'Lower level or minimum',
  FORTH: 'Onward from here',
  FORTY: 'Four times ten',
  FRESH: 'Brand-new and original',
  FRONT: 'Leading face',
  FULLY: 'Completely',
  GIVEN: 'Taken as an assumption',
  GLASS: 'Transparent lab material',
  GOING: 'Currently underway',
  GRAND: 'Large and impressive',
  GREAT: 'Of high distinction',
  GREEN: 'Color of chlorophyll',
  GROWN: 'Expanded over time',
  GUARD: 'Protect carefully',
  HABIT: 'Regular repeated practice',
  HAPPY: 'Pleased with the outcome',
  HEARD: 'Perceived aurally',
  HEAVY: 'Of considerable weight',
  HOUSE: 'Publishing ___',
  HUMOR: 'Playful wit',
  INNER: 'Located toward the center',
  KNACK: 'Natural flair for a skill',
  LARGE: 'Substantial in size',
  LATER: 'Subsequent in time',
  LAUGH: 'Audible amusement',
  LAYER: 'Distinct horizontal stratum',
  LEAVE: 'Sabbatical ___',
  LIGHT: 'Modest in weight',
  LIVED: 'Resided',
  LOOSE: 'Not tightly bound',
  LUCKY: 'Favored by chance',
  MAGIC: 'Seemingly effortless feat',
  MAKER: 'Creator or builder',
  MARCH: 'Spring calendar month',
  MAYBE: 'Possibly',
  MEANT: 'Intended',
  MIGHT: 'Could possibly',
  MONTH: 'One-twelfth of a year',
  MOUNT: 'Prepare on a slide—or climb',
  MOVED: 'Shifted position',
  MUSIC: 'Art of organized sound',
  NEVER: 'At no point',
  NEWLY: 'Recently',
  NIGHT: 'Late-evening hours',
  NINTH: 'Just before tenth',
  NOBLE: 'Of high principle',
  NORTH: 'Compass direction at top of maps',
  NOTCH: 'Incremental step up',
  OCEAN: 'Vast saltwater expanse',
  OFFER: 'Extend an invitation',
  OLDER: 'Earlier in publication date',
  OLIVE: 'Mediterranean tree or green hue',
  ORDER: 'Systematic arrangement',
  OTHER: 'Remaining alternative',
  OUGHT: 'Should',
  OWNED: 'Held possession of',
  OWNER: 'Proprietor',
  PAINT: 'Pigment coating',
  PEACE: 'Quiet calm',
  PENNY: 'One-cent coin',
  PIECE: 'Single constituent part',
  PLAIN: 'Clear and unadorned',
  PLANT: 'Living flora',
  PLATE: 'Flat ceramic dish',
  POINT: 'Sharp tip or main idea',
  POUND: 'Unit of weight',
  PRESS: 'Apply steady pressure',
  PRIDE: 'Satisfaction in good work',
  QUICK: 'Rapid',
  QUIET: 'Silent, as a library',
  QUITE: 'To a notable extent',
  RAISE: 'Lift upward',
  RAPID: 'Happening quickly',
  REACH: 'Extend as far as',
  REACT: 'Respond to a stimulus',
  READY: 'Fully prepared',
  RIGHT: 'Accurate—or opposite of left',
  RIVER: 'Flowing natural waterway',
  ROUND: 'Circular in outline',
  ROUTE: 'Chosen path',
  ROYAL: '___ Society (historic academy)',
  SEVEN: 'Days in a week',
  SHARP: 'Finely focused',
  SHINE: 'Emit bright light',
  SHORE: 'Waterfront edge',
  SHOWN: 'Put on display',
  SIGHT: 'Visual perception',
  SINCE: 'From that point onward',
  SIXTH: 'Between fifth and seventh',
  SIXTY: 'Minutes in an hour',
  SKILL: 'Honed craft',
  SLEEP: 'Overnight rest',
  SMALL: 'Modest in scale',
  SMART: 'Clever and insightful',
  SMILE: 'Pleased expression',
  SOLID: 'Sturdy and dependable',
  SOUTH: 'Compass direction at bottom of maps',
  SPARE: 'Keep in reserve',
  SPARK: 'Initial flash of inspiration',
  SPEED: 'Rate of motion',
  SPEND: 'Allocate time or budget',
  SPENT: 'Devoted, as hours in the lab',
  STAND: 'Take a position',
  STARE: 'Look fixedly',
  STARK: 'Crisp and unmistakable',
  STEER: 'Guide the direction of',
  STICK: 'Adhere firmly',
  STONE: 'Solid mineral rock',
  STOOD: 'Remained upright',
  STORE: 'Keep safely archived',
  STORM: 'Brain___ (idea session)',
  STRAP: 'Binding strip',
  STRIP: 'Narrow band',
  STUCK: 'Temporarily blocked',
  STUFF: 'Informal assortment',
  SUGAR: 'Sweet crystalline carbohydrate',
  SUPER: 'Above and beyond',
  SWEET: 'Pleasingly neat',
  SWIFT: 'Fast and nimble',
  SWING: 'Pendulum motion',
  TAKEN: 'Recorded, as a measurement',
  TASTE: 'Refined editorial judgment',
  TEETH: 'Gear cogs',
  THANK: 'Acknowledge with gratitude',
  THEIR: 'Belonging to them',
  THERE: 'In that spot',
  THESE: 'The ones right here',
  THICK: 'Dense or wide',
  THING: 'Entity or object',
  THIRD: 'Bronze-medal position',
  THOSE: 'The ones over there',
  THREE: 'Triad count',
  THREW: 'Tossed',
  THROW: 'Cast forward',
  TIGHT: 'Narrow, as an error bound',
  TIMER: 'Countdown clock',
  TODAY: 'The present date',
  TOKEN: 'Symbolic placeholder',
  TOPIC: 'Theme under discussion',
  TOUCH: 'Light physical contact',
  TOUGH: 'Challenging',
  TOWER: 'Tall campus landmark',
  TRACK: 'Follow over time',
  TRAIL: 'Path left behind',
  TRAIN: 'Practice systematically',
  TREAT: 'Handle with care',
  TRIAL: 'Initial test run',
  TRICK: 'Clever shortcut',
  TRULY: 'Genuinely',
  TRUST: 'Confidence in reliability',
  TWICE: 'Two separate times',
  UNDER: 'Beneath',
  UNTIL: 'Up to the moment when',
  UPPER: 'Situated higher',
  UPSET: 'Unexpected outcome',
  USUAL: 'Customary',
  UTTER: 'Complete and total',
  VALVE: 'Flow-regulating gate',
  VISIT: 'Short academic stay',
  VOICE: 'Distinct authorial style',
  WATCH: 'Observe attentively',
  WHEEL: 'Rotating disk',
  WHERE: 'In which location',
  WHICH: 'Selecting pronoun',
  WHILE: 'During the time that',
  WHITE: 'Color of magazine paper',
  WHOLE: 'Complete and undivided',
  WHOSE: 'Possessive question word',
  WIDER: 'Broader in span',
  WOMAN: 'Adult female',
  WORTH: 'Meriting attention',
  WOULD: 'Conditional auxiliary',
  YOUNG: 'Early in career',
  YOUTH: 'Early years',
};

interface CrosswordEntry {
  word: string;
  clue: string;
  isPersonal: boolean;
  isResearchTerm: boolean;
  personalCategory?: 'coined' | 'title' | 'lexicon' | 'coauthor' | 'venue' | 'self';
  priority: number;
  provenance: string;
  sourceUrl?: string;
  workId?: string;
}

interface GridTemplate {
  name: string;
  rows: string[];
}

// Every template below is strictly doubly-checked: EVERY white square belongs to BOTH
// an Across entry (>=3 letters) AND a Down entry (>=3 letters) — zero 2-letter stubs!
const MINI_TEMPLATES: GridTemplate[] = [
  { name: 'staircase_a', rows: ['##...', '#....', '.....', '....#', '...##'] },
  { name: 'staircase_b', rows: ['...##', '....#', '.....', '#....', '##...'] },
  { name: 'three_four_a', rows: ['##...', '#....', '.....', '...##', '...##'] },
  { name: 'three_four_b', rows: ['...##', '....#', '.....', '##...', '##...'] },
  { name: 'four_stair_a', rows: ['#....', '#....', '.....', '...##', '...##'] },
  { name: 'four_stair_b', rows: ['....#', '....#', '.....', '##...', '##...'] },
  { name: 'split_four', rows: ['#....', '#....', '.....', '....#', '....#'] },
  { name: 'corner_cut', rows: ['#...#', '.....', '.....', '.....', '#...#'] },
  { name: 'two_corners_a', rows: ['##...', '##...', '.....', '...##', '...##'] },
  { name: 'two_corners_b', rows: ['...##', '...##', '.....', '##...', '##...'] },
];

interface GridSlot {
  id: number;
  direction: 'across' | 'down';
  row: number;
  col: number;
  length: number;
  cells: Array<[number, number]>;
}

function extractSlotsFromTemplate(rows: string[]): GridSlot[] {
  const slots: GridSlot[] = [];
  let nextId = 0;

  for (let r = 0; r < 5; r++) {
    let c = 0;
    while (c < 5) {
      if (rows[r][c] === '#') {
        c++;
        continue;
      }
      const start = c;
      const cells: Array<[number, number]> = [];
      while (c < 5 && rows[r][c] !== '#') {
        cells.push([r, c]);
        c++;
      }
      if (cells.length >= 3) {
        slots.push({ id: nextId++, direction: 'across', row: r, col: start, length: cells.length, cells });
      }
    }
  }

  for (let c = 0; c < 5; c++) {
    let r = 0;
    while (r < 5) {
      if (rows[r][c] === '#') {
        r++;
        continue;
      }
      const start = r;
      const cells: Array<[number, number]> = [];
      while (r < 5 && rows[r][c] !== '#') {
        cells.push([r, c]);
        r++;
      }
      if (cells.length >= 3) {
        slots.push({ id: nextId++, direction: 'down', row: start, col: c, length: cells.length, cells });
      }
    }
  }

  return slots;
}

/**
 * Extract ONLY genuinely personal, fair, guessable 3-5 letter entries from the
 * researcher's OWN papers, coined terms, co-authors, and publication venues.
 * Explicitly EXCLUDES random citing cities, countries, or unknown external labs!
 */
function extractPersonalMiniEntries(
  dataset: NormalizedDataset,
  bundle: ComputedMetricsBundle,
  excludeWords: Set<string>
): CrosswordEntry[] {
  const Y = dataset.targetYear;
  const canonicalUrl = dataset.researcher.canonicalUrl;
  const researcherWorks = dataset.works.filter((w) => w.isResearcherWork);

  const byWord = new Map<string, CrosswordEntry>();
  const register = (entry: CrosswordEntry) => {
    const w = toAsciiUpperAlpha(entry.word);
    if (!/^[A-Z]{3,5}$/.test(w)) return;
    if (excludeWords.has(w)) return; // Don't spoil or duplicate the Lexicon Wordle word!
    const prev = byWord.get(w);
    if (!prev || entry.priority > prev.priority) {
      byWord.set(w, { ...entry, word: w });
    }
  };

  // 1. Systems, methods, or acronyms YOU coined (highest delight!)
  for (const c of extractCoinedTermsFromWorks(dataset.works, bundle, canonicalUrl)) {
    const clean = toAsciiUpperAlpha(c.name);
    if (clean.length >= 3 && clean.length <= 5 && clean === c.name.replace(/[^a-zA-Z]/g, '').toUpperCase()) {
      const subtitle = c.title
        .replace(new RegExp(`^${c.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*[:–—-]\\s*`, 'i'), '')
        .trim();
      register({
        word: clean,
        clue: subtitle
          ? `Name you coined in ${c.year || Y}: "${subtitle}"`
          : `System or benchmark you coined in ${c.year || Y}`,
        isPersonal: true,
        isResearchTerm: true,
        personalCategory: 'coined',
        priority: c.year === Y ? 130 : 112,
        provenance: `Coined "${c.name}" in "${c.title}" (${c.year || Y})`,
        sourceUrl: c.url,
        workId: c.workId,
      });
    }
  }

  // 2. Fill-in-the-blank words from YOUR OWN Y paper titles!
  for (const w of bundle.publishedWorksInY) {
    for (const tok of extractTitleWords(w.title)) {
      const clean = toAsciiUpperAlpha(tok);
      if (clean.length < 3 || clean.length > 5) continue;
      const masked = maskWordInTitle(w.title, clean);
      if (!masked) continue;
      register({
        word: clean,
        clue: `In your ${Y} title: "${masked}"`,
        isPersonal: true,
        isResearchTerm: true,
        personalCategory: 'title',
        priority: clean.length >= 4 ? 118 : 102,
        provenance: `From your ${Y} paper "${w.title}"`,
        sourceUrl: w.sourceLinks[0]?.url || canonicalUrl,
        workId: w.id,
      });
    }
  }

  // 3. Signature over-indexed pet words from your Y Lexicon (excluding the Wordle target!)
  if (bundle.linguisticDnaStat?.petWords) {
    for (const p of bundle.linguisticDnaStat.petWords) {
      const clean = toAsciiUpperAlpha(p.word);
      if (clean.length < 3 || clean.length > 5) continue;
      const ref = p.paperRefs?.[0];
      const masked = ref ? maskWordInTitle(ref.title, clean) : null;
      register({
        word: clean,
        clue: masked
          ? `Signature ${Y} word in "${masked}"`
          : `Word you used ${p.count}× across your ${Y} papers`,
        isPersonal: true,
        isResearchTerm: true,
        personalCategory: 'lexicon',
        priority: 122,
        provenance: ref
          ? `Used ${p.count}× in ${Y}, including "${ref.title}"`
          : `Over-indexed word in your ${Y} lexicon (${p.count}×)`,
        sourceUrl: ref?.url || canonicalUrl,
        workId: p.workIds?.[0],
      });
    }
  }

  // 4. Fill-in-the-blank from YOUR OWN iconic classics (Biggest Hit / Deep Cut / Sleeper Hit / Crossover source!)
  const iconicOwnWorks = [
    bundle.biggestHit?.work,
    bundle.immortalDeepCutStat?.work,
    bundle.sleeperHitCandidate?.stat.work,
    ...researcherWorks.slice(0, 12),
  ].filter((w): w is Work => Boolean(w && w.isResearcherWork && w.publicationYear !== Y));

  for (const classic of iconicOwnWorks) {
    for (const tok of extractTitleWords(classic.title)) {
      const clean = toAsciiUpperAlpha(tok);
      if (clean.length < 3 || clean.length > 5) continue;
      const masked = maskWordInTitle(classic.title, clean);
      if (!masked) continue;
      register({
        word: clean,
        clue: `In your ${classic.publicationYear || 'archive'} paper: "${masked}"`,
        isPersonal: true,
        isResearchTerm: true,
        personalCategory: 'title',
        priority: 100,
        provenance: `From "${classic.title}" (${classic.publicationYear || Y})`,
        sourceUrl: classic.sourceLinks[0]?.url || canonicalUrl,
        workId: classic.id,
      });
    }
  }

  // 5. YOUR OWN 2026 & Reunion Co-Authors (first or last name — people you genuinely wrote with!)
  const sortedCollabs = [...bundle.activeYearTimelines].sort((a, b) => {
    const aScore = (a.isReunion ? 4 : 0) + (a.totalPapers || 1);
    const bScore = (b.isReunion ? 4 : 0) + (b.totalPapers || 1);
    return bScore - aScore;
  });

  for (const row of sortedCollabs.slice(0, 24)) {
    if (isSameResearcherName(row.name, dataset.researcher.name)) continue;
    const parts = row.name.split(/\s+/).filter(Boolean);
    if (parts.length < 2) continue;
    const first = toAsciiUpperAlpha(parts[0]);
    const last = toAsciiUpperAlpha(parts[parts.length - 1]);
    const restAfterFirst = parts.slice(1).join(' ');
    const restBeforeLast = parts.slice(0, -1).join(' ');
    const sample = (row.papersByYear[Y] || [])[0];
    const paperTag = sample ? ` on "${sample.title}"` : '';
    const isReunion = Boolean(row.isReunion || (row.gapYears && row.gapYears >= 2));

    if (first.length >= 3 && first.length <= 5) {
      register({
        word: first,
        clue: isReunion
          ? `Reunited ${Y} co-author: ___ ${restAfterFirst}`
          : `${Y} co-author ___ ${restAfterFirst}${paperTag}`,
        isPersonal: true,
        isResearchTerm: true,
        personalCategory: 'coauthor',
        priority: isReunion ? 116 : 106,
        provenance: `${row.name}${sample ? ` — "${sample.title}" (${Y})` : ` (${Y} co-author)`}`,
        sourceUrl: sample?.url || canonicalUrl,
      });
    }
    if (last.length >= 3 && last.length <= 5) {
      register({
        word: last,
        clue: isReunion
          ? `Reunited ${Y} co-author: ${restBeforeLast} ___`
          : `${Y} co-author ${restBeforeLast} ___${paperTag}`,
        isPersonal: true,
        isResearchTerm: true,
        personalCategory: 'coauthor',
        priority: isReunion ? 116 : 108,
        provenance: `${row.name}${sample ? ` — "${sample.title}" (${Y})` : ` (${Y} co-author)`}`,
        sourceUrl: sample?.url || canonicalUrl,
      });
    }
  }

  // Fallback to raw coauthors on publishedWorksInY (and career classics at slightly lower priority)
  for (const w of [...bundle.publishedWorksInY, ...researcherWorks.slice(0, 10)]) {
    const isY = w.publicationYear === Y;
    for (const a of w.authors) {
      if (isSameResearcherName(a, dataset.researcher.name)) continue;
      const parts = a.split(/\s+/).filter(Boolean);
      if (parts.length < 2) continue;
      const first = toAsciiUpperAlpha(parts[0]);
      const last = toAsciiUpperAlpha(parts[parts.length - 1]);
      const restAfterFirst = parts.slice(1).join(' ');
      const restBeforeLast = parts.slice(0, -1).join(' ');
      const yearLabel = w.publicationYear || Y;
      if (first.length >= 3 && first.length <= 5) {
        register({
          word: first,
          clue: `${yearLabel} co-author ___ ${restAfterFirst}`,
          isPersonal: true,
          isResearchTerm: true,
          personalCategory: 'coauthor',
          priority: isY ? 104 : 94,
          provenance: `${a} — "${w.title}" (${yearLabel})`,
          sourceUrl: w.sourceLinks[0]?.url || canonicalUrl,
          workId: w.id,
        });
      }
      if (last.length >= 3 && last.length <= 5) {
        register({
          word: last,
          clue: `${yearLabel} co-author ${restBeforeLast} ___`,
          isPersonal: true,
          isResearchTerm: true,
          personalCategory: 'coauthor',
          priority: isY ? 105 : 95,
          provenance: `${a} — "${w.title}" (${yearLabel})`,
          sourceUrl: w.sourceLinks[0]?.url || canonicalUrl,
          workId: w.id,
        });
      }
    }
  }

  // 6. Venues where YOU actually published (strictly researcherWorks only!)
  for (const w of [...bundle.publishedWorksInY, ...researcherWorks]) {
    const short = extractShortVenueToken(w.venue);
    if (!short) continue;
    register({
      word: short,
      clue: `Venue where you published "${w.title}" (${w.publicationYear || Y})`,
      isPersonal: true,
      isResearchTerm: true,
      personalCategory: 'venue',
      priority: w.publicationYear === Y ? 120 : 104,
      provenance: `${w.venue || short} — "${w.title}" (${w.publicationYear || Y})`,
      sourceUrl: w.sourceLinks[0]?.url || canonicalUrl,
      workId: w.id,
    });
  }

  // 7. Researcher's own first/last name if 3-5 letters (fun cover nod)
  {
    const parts = dataset.researcher.name
      .replace(/^(Dr\.?|Prof\.?)\s+/i, '')
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    if (parts.length >= 2) {
      const first = toAsciiUpperAlpha(parts[0]);
      const last = toAsciiUpperAlpha(parts[parts.length - 1]);
      if (first.length >= 3 && first.length <= 5) {
        register({
          word: first,
          clue: `First name on this edition’s front cover`,
          isPersonal: true,
          isResearchTerm: true,
          personalCategory: 'self',
          priority: 96,
          provenance: `Featured scholar: ${dataset.researcher.name}`,
          sourceUrl: canonicalUrl,
        });
      }
      if (last.length >= 3 && last.length <= 5) {
        register({
          word: last,
          clue: `Surname featured on Page 01`,
          isPersonal: true,
          isResearchTerm: true,
          personalCategory: 'self',
          priority: 96,
          provenance: `Featured scholar: ${dataset.researcher.name}`,
          sourceUrl: canonicalUrl,
        });
      }
    }
  }

  return [...byWord.values()].sort((a, b) => b.priority - a.priority || a.word.localeCompare(b.word));
}

function buildLayeredFillLexicon(domain: ResearchDomain): CrosswordEntry[] {
  const byWord = new Map<string, CrosswordEntry>();

  // Tier 3 (lowest priority): clean honest general crossword glue
  for (const [word, clue] of Object.entries(CLEAN_GENERAL_GLUE)) {
    if (!/^[A-Z]{3,5}$/.test(word)) continue;
    byWord.set(word, {
      word,
      clue,
      isPersonal: false,
      isResearchTerm: false,
      priority: 3,
      provenance: 'Standard crossword fill',
    });
  }

  // Tier 2 (high priority): universal research, science, math & academic publishing words
  for (const [word, clue] of Object.entries(UNIVERSAL_RESEARCH_CLUES)) {
    if (!/^[A-Z]{3,5}$/.test(word)) continue;
    byWord.set(word, {
      word,
      clue,
      isPersonal: false,
      isResearchTerm: true,
      priority: 26,
      provenance: 'Universal research & scholarship vocabulary',
    });
  }

  // Tier 1 (highest non-personal priority): domain-adapted research vocabulary!
  if (domain !== 'general') {
    const pack = DOMAIN_RESEARCH_CLUES[domain];
    for (const [word, clue] of Object.entries(pack)) {
      if (!/^[A-Z]{3,5}$/.test(word)) continue;
      byWord.set(word, {
        word,
        clue,
        isPersonal: false,
        isResearchTerm: true,
        priority: 36,
        provenance: `${DOMAIN_LABELS[domain]} research vocabulary`,
      });
    }
  }

  return [...byWord.values()];
}

function solveTemplateWithEntries(
  template: GridTemplate,
  personalEntries: CrosswordEntry[],
  fillLexicon: CrosswordEntry[],
  rng: () => number,
  deadlineMs: number,
  allowGlue: boolean
): {
  grid: string[];
  assignments: Map<number, CrosswordEntry>;
  slots: GridSlot[];
  personalCount: number;
  researchCount: number;
  compositeScore: number;
} | null {
  const slots = extractSlotsFromTemplate(template.rows);

  // Precompute perpendicular slot intersections for ultra-fast O(1) forward-checking
  const cellSlots: GridSlot[][][] = Array.from({ length: 5 }, () =>
    Array.from({ length: 5 }, () => [])
  );
  for (const s of slots) {
    for (const [r, c] of s.cells) cellSlots[r][c].push(s);
  }
  const slotIntersections: Array<Array<{ other: GridSlot; myPos: number; otherPos: number }>> =
    slots.map((s) => {
      const list: Array<{ other: GridSlot; myPos: number; otherPos: number }> = [];
      for (let i = 0; i < s.cells.length; i++) {
        const [r, c] = s.cells[i];
        for (const other of cellSlots[r][c]) {
          if (other.id === s.id) continue;
          const otherPos = other.cells.findIndex(([or, oc]) => or === r && oc === c);
          if (otherPos >= 0) list.push({ other, myPos: i, otherPos });
        }
      }
      return list;
    });

  // Merge: personal entries override fill entries of the same word
  const entryMap = new Map<string, CrosswordEntry>();
  for (const e of fillLexicon) {
    if (!allowGlue && !e.isResearchTerm) continue;
    entryMap.set(e.word, e);
  }
  for (const p of personalEntries) entryMap.set(p.word, p);

  const shuffleTier = (arr: CrosswordEntry[]) => {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  };

  // Order within each length: Personal -> Domain Research (36) -> Universal Research (26) -> Clean Glue (3)
  const byLen = new Map<number, CrosswordEntry[]>();
  const personalByLen = new Map<number, CrosswordEntry[]>();
  for (const len of [3, 4, 5]) {
    const all = [...entryMap.values()].filter((e) => e.word.length === len);
    const pers = all.filter((e) => e.isPersonal).sort((a, b) => b.priority - a.priority);
    const domRes = shuffleTier(all.filter((e) => !e.isPersonal && e.priority >= 35));
    const uniRes = shuffleTier(all.filter((e) => !e.isPersonal && e.priority >= 20 && e.priority < 35));
    const glue = allowGlue ? shuffleTier(all.filter((e) => !e.isPersonal && e.priority < 20)) : [];
    byLen.set(len, [...pers, ...domRes, ...uniRes, ...glue]);
    personalByLen.set(len, pers);
  }

  const posIndex = new Map<number, CrosswordEntry[][][]>();
  for (const len of [3, 4, 5]) {
    const list = byLen.get(len) || [];
    const table: CrosswordEntry[][][] = Array.from({ length: len }, () =>
      Array.from({ length: 26 }, () => [])
    );
    for (const entry of list) {
      for (let i = 0; i < len; i++) {
        const ch = entry.word.charCodeAt(i) - 65;
        if (ch >= 0 && ch < 26) table[i][ch].push(entry);
      }
    }
    posIndex.set(len, table);
  }

  const board: string[][] = template.rows.map((r) => r.split(''));
  const cellRefCount: number[][] = Array.from({ length: 5 }, () => Array(5).fill(0));
  const usedWords = new Set<string>();
  const assignments = new Map<number, CrosswordEntry>();

  // Zero-allocation candidate counter for fast MRV slot selection
  function countAndPeekSlot(slot: GridSlot): { count: number; hasPersonal: boolean } {
    const table = posIndex.get(slot.length)!;
    let smallest: CrosswordEntry[] | null = null;
    const cPos: number[] = [];
    const cCode: number[] = [];

    for (let i = 0; i < slot.length; i++) {
      const [r, c] = slot.cells[i];
      const ch = board[r][c];
      if (ch !== '.') {
        const code = ch.charCodeAt(0) - 65;
        cPos.push(i);
        cCode.push(code);
        const list = table[i][code];
        if (list.length === 0) return { count: 0, hasPersonal: false };
        if (!smallest || list.length < smallest.length) smallest = list;
      }
    }

    if (!smallest) {
      const all = byLen.get(slot.length) || [];
      return { count: all.length, hasPersonal: (personalByLen.get(slot.length)?.length || 0) > 0 };
    }

    let count = 0;
    let hasPersonal = false;
    const nCons = cPos.length;
    for (let idx = 0; idx < smallest.length; idx++) {
      const entry = smallest[idx];
      if (usedWords.has(entry.word)) continue;
      let ok = true;
      for (let k = 0; k < nCons; k++) {
        if (entry.word.charCodeAt(cPos[k]) - 65 !== cCode[k]) {
          ok = false;
          break;
        }
      }
      if (ok) {
        count++;
        if (entry.isPersonal) hasPersonal = true;
      }
    }
    return { count, hasPersonal };
  }

  function getMatchingCandidates(slot: GridSlot): CrosswordEntry[] {
    const table = posIndex.get(slot.length)!;
    let smallest: CrosswordEntry[] | null = null;
    const cPos: number[] = [];
    const cCode: number[] = [];

    for (let i = 0; i < slot.length; i++) {
      const [r, c] = slot.cells[i];
      const ch = board[r][c];
      if (ch !== '.') {
        const code = ch.charCodeAt(0) - 65;
        cPos.push(i);
        cCode.push(code);
        const list = table[i][code];
        if (list.length === 0) return [];
        if (!smallest || list.length < smallest.length) smallest = list;
      }
    }

    const baseList = smallest || byLen.get(slot.length) || [];
    const matches: CrosswordEntry[] = [];
    const nCons = cPos.length;
    for (let idx = 0; idx < baseList.length; idx++) {
      const entry = baseList[idx];
      if (usedWords.has(entry.word)) continue;
      let ok = true;
      for (let k = 0; k < nCons; k++) {
        if (entry.word.charCodeAt(cPos[k]) - 65 !== cCode[k]) {
          ok = false;
          break;
        }
      }
      if (ok) matches.push(entry);
    }
    return matches;
  }

  function hasAnyMatchForSlot(slot: GridSlot, extraPos: number, extraCode: number, excludeWord: string): boolean {
    const table = posIndex.get(slot.length)!;
    let smallest = table[extraPos][extraCode];
    if (smallest.length === 0) return false;
    const cPos: number[] = [extraPos];
    const cCode: number[] = [extraCode];

    for (let i = 0; i < slot.length; i++) {
      if (i === extraPos) continue;
      const [r, c] = slot.cells[i];
      const ch = board[r][c];
      if (ch !== '.') {
        const code = ch.charCodeAt(0) - 65;
        cPos.push(i);
        cCode.push(code);
        const list = table[i][code];
        if (list.length === 0) return false;
        if (list.length < smallest.length) smallest = list;
      }
    }

    const nCons = cPos.length;
    for (let idx = 0; idx < smallest.length; idx++) {
      const entry = smallest[idx];
      if (entry.word === excludeWord || usedWords.has(entry.word)) continue;
      let ok = true;
      for (let k = 0; k < nCons; k++) {
        if (entry.word.charCodeAt(cPos[k]) - 65 !== cCode[k]) {
          ok = false;
          break;
        }
      }
      if (ok) return true;
    }
    return false;
  }

  function passesForwardCheck(slot: GridSlot, entry: CrosswordEntry): boolean {
    const inters = slotIntersections[slot.id];
    for (let i = 0; i < inters.length; i++) {
      const { other, myPos, otherPos } = inters[i];
      if (assignments.has(other.id)) continue;
      const chCode = entry.word.charCodeAt(myPos) - 65;
      if (!hasAnyMatchForSlot(other, otherPos, chCode, entry.word)) {
        return false;
      }
    }
    return true;
  }

  let steps = 0;
  let stepLimit = 450;
  let bestSolution: {
    grid: string[];
    assignments: Map<number, CrosswordEntry>;
    personalCount: number;
    researchCount: number;
    compositeScore: number;
  } | null = null;

  function placeSlot(slot: GridSlot, entry: CrosswordEntry) {
    assignments.set(slot.id, entry);
    usedWords.add(entry.word);
    for (let i = 0; i < slot.length; i++) {
      const [r, c] = slot.cells[i];
      board[r][c] = entry.word[i];
      cellRefCount[r][c]++;
    }
  }

  function unplaceSlot(slot: GridSlot, entry: CrosswordEntry) {
    assignments.delete(slot.id);
    usedWords.delete(entry.word);
    for (let i = 0; i < slot.length; i++) {
      const [r, c] = slot.cells[i];
      cellRefCount[r][c]--;
      if (cellRefCount[r][c] === 0) {
        board[r][c] = '.';
      }
    }
  }

  function backtrack(
    unassignedCount: number,
    curPersonal: number,
    curResearch: number,
    curCoauthors: number
  ): boolean {
    if (steps >= stepLimit) return false;
    steps++;

    if (unassignedCount === 0) {
      let prioritySum = 0;
      const personalCats = new Set<string>();
      for (const e of assignments.values()) {
        prioritySum += e.priority;
        if (e.isPersonal && e.personalCategory) {
          personalCats.add(e.personalCategory);
        }
      }
      // Strongly prefer personal + research words WITH varied personal clues (papers/coined/venues + coauthors!)
      const diversityBonus = personalCats.size * 380;
      const compositeScore =
        curPersonal * 1000 + curResearch * 340 + diversityBonus + prioritySum;
      if (!bestSolution || compositeScore > bestSolution.compositeScore) {
        bestSolution = {
          grid: board.map((r) => r.join('')),
          assignments: new Map(assignments),
          personalCount: curPersonal,
          researchCount: curResearch,
          compositeScore,
        };
      }
      // Once this seed finds a varied high-research solution, stop quickly
      if (curPersonal >= 3 && curResearch >= slots.length - 1 && personalCats.size >= 2) {
        return true;
      }
      return false;
    }

    let chosenSlot: GridSlot | null = null;
    let chosenCount = Infinity;
    let chosenHasPersonal = false;
    let maxMorePersonal = 0;

    for (const slot of slots) {
      if (assignments.has(slot.id)) continue;
      const info = countAndPeekSlot(slot);
      if (info.count === 0) return false;
      if (info.hasPersonal) maxMorePersonal++;

      if (
        !chosenSlot ||
        info.count < chosenCount ||
        (info.count === chosenCount && info.hasPersonal && !chosenHasPersonal)
      ) {
        chosenSlot = slot;
        chosenCount = info.count;
        chosenHasPersonal = info.hasPersonal;
      }
    }

    if (!chosenSlot) return false;

    // Require at least 2 personal entries overall!
    if (curPersonal + maxMorePersonal < 2) return false;
    if (bestSolution && curPersonal + maxMorePersonal < bestSolution.personalCount) return false;

    const cands = getMatchingCandidates(chosenSlot);
    let triedResearch = 0;
    let triedGlue = 0;
    const researchCap = 60;
    const glueCap = allowGlue ? (bestSolution && bestSolution.researchCount >= slots.length - 1 ? 3 : 18) : 0;

    for (let i = 0; i < cands.length; i++) {
      const cand = cands[i];
      // Keep personal clues diverse: cap co-author names at 2 per Mini so papers/coined terms/venues shine too!
      if (cand.personalCategory === 'coauthor' && curCoauthors >= 2) continue;
      if (!cand.isPersonal && cand.isResearchTerm) {
        if (triedResearch >= researchCap) continue;
      } else if (!cand.isPersonal && !cand.isResearchTerm) {
        if (triedGlue >= glueCap) continue;
      }
      if (!passesForwardCheck(chosenSlot, cand)) continue;

      if (!cand.isPersonal && cand.isResearchTerm) triedResearch++;
      else if (!cand.isPersonal && !cand.isResearchTerm) triedGlue++;

      placeSlot(chosenSlot, cand);
      const done = backtrack(
        unassignedCount - 1,
        curPersonal + (cand.isPersonal ? 1 : 0),
        curResearch + (cand.isResearchTerm ? 1 : 0),
        curCoauthors + (cand.personalCategory === 'coauthor' ? 1 : 0)
      );
      unplaceSlot(chosenSlot, cand);
      if (done) return true;
      if (steps >= stepLimit) return false;
    }
    return false;
  }

  // Helper: compute crossword crossability of a word placed in a slot (min crossing count across its cells)
  function slotWordCrossability(slot: GridSlot, word: string): number {
    let minCross = Infinity;
    let sumCross = 0;
    const inters = slotIntersections[slot.id];
    for (let i = 0; i < inters.length; i++) {
      const { other, myPos, otherPos } = inters[i];
      const code = word.charCodeAt(myPos) - 65;
      const cnt = posIndex.get(other.length)![otherPos][code].length;
      if (cnt === 0) return -1;
      if (cnt < minCross) minCross = cnt;
      sumCross += cnt;
    }
    return minCross * 10 + Math.min(80, sumCross);
  }

  // PHASE 1: Explicitly enumerate interlocking CROSSING PAIRS of personal entries!
  interface PersonalPairSeed {
    slotA: GridSlot;
    wordA: CrosswordEntry;
    slotB: GridSlot;
    wordB: CrosswordEntry;
    score: number;
  }
  const pairSeeds: PersonalPairSeed[] = [];
  const acrossSlots = slots.filter((s) => s.direction === 'across');

  for (const aSlot of acrossSlots) {
    const aPers = personalByLen.get(aSlot.length) || [];
    if (aPers.length === 0) continue;
    for (const inter of slotIntersections[aSlot.id]) {
      const dSlot = inter.other;
      const dPers = personalByLen.get(dSlot.length) || [];
      if (dPers.length === 0) continue;
      for (const wa of aPers) {
        const crossA = slotWordCrossability(aSlot, wa.word);
        if (crossA < 0) continue;
        const letter = wa.word[inter.myPos];
        for (const wd of dPers) {
          if (wa.word === wd.word) continue;
          if (wd.word[inter.otherPos] !== letter) continue;
          const crossB = slotWordCrossability(dSlot, wd.word);
          if (crossB < 0) continue;
          const diversitySeedBonus =
            wa.personalCategory !== wd.personalCategory
              ? 65
              : wa.personalCategory === 'coauthor'
                ? -35
                : 15;
          // Balance personal priority & category variety WITH crossword-friendliness
          pairSeeds.push({
            slotA: aSlot,
            wordA: wa,
            slotB: dSlot,
            wordB: wd,
            score:
              Math.min(crossA, crossB) * 3 +
              crossA +
              crossB +
              (wa.priority + wd.priority) * 0.6 +
              diversitySeedBonus,
          });
        }
      }
    }
  }

  pairSeeds.sort((a, b) => b.score - a.score);

  const triedPairKeys = new Set<string>();
  let pairsAttempted = 0;
  for (const seed of pairSeeds) {
    if (performance.now() > deadlineMs && bestSolution) break;
    if (pairsAttempted >= 200) break;
    const pairKey =
      seed.wordA.word < seed.wordB.word
        ? `${seed.wordA.word}:${seed.wordB.word}:${seed.slotA.id}:${seed.slotB.id}`
        : `${seed.wordB.word}:${seed.wordA.word}:${seed.slotA.id}:${seed.slotB.id}`;
    if (triedPairKeys.has(pairKey)) continue;
    triedPairKeys.add(pairKey);

    placeSlot(seed.slotA, seed.wordA);
    const okA = passesForwardCheck(seed.slotA, seed.wordA);
    if (okA) {
      placeSlot(seed.slotB, seed.wordB);
      const okB = passesForwardCheck(seed.slotB, seed.wordB);
      if (okB) {
        pairsAttempted++;
        steps = 0;
        stepLimit = 800;
        backtrack(
          slots.length - 2,
          2,
          (seed.wordA.isResearchTerm ? 1 : 0) + (seed.wordB.isResearchTerm ? 1 : 0),
          (seed.wordA.personalCategory === 'coauthor' ? 1 : 0) +
            (seed.wordB.personalCategory === 'coauthor' ? 1 : 0)
        );
      }
      unplaceSlot(seed.slotB, seed.wordB);
    }
    unplaceSlot(seed.slotA, seed.wordA);

    if (bestSolution && bestSolution.personalCount >= 4 && bestSolution.researchCount >= slots.length - 1) {
      break;
    }
  }

  // PHASE 2: If no crossing pair solved it, try parallel pairs (ranked by crossability)!
  if (!bestSolution) {
    const allPersonalSlots = slots.filter((s) => (personalByLen.get(s.length)?.length || 0) > 0);
    let parallelTried = 0;
    for (let i = 0; i < allPersonalSlots.length && parallelTried < 60; i++) {
      const s1 = allPersonalSlots[i];
      for (let j = i + 1; j < allPersonalSlots.length && parallelTried < 60; j++) {
        const s2 = allPersonalSlots[j];
        if (s1.direction !== s2.direction) continue;
        const p1 = (personalByLen.get(s1.length) || [])
          .filter((w) => slotWordCrossability(s1, w.word) >= 0)
          .sort((a, b) => slotWordCrossability(s1, b.word) - slotWordCrossability(s1, a.word))
          .slice(0, 6);
        const p2 = (personalByLen.get(s2.length) || [])
          .filter((w) => slotWordCrossability(s2, w.word) >= 0)
          .sort((a, b) => slotWordCrossability(s2, b.word) - slotWordCrossability(s2, a.word))
          .slice(0, 6);
        for (const w1 of p1) {
          for (const w2 of p2) {
            if (w1.word === w2.word || parallelTried >= 60) continue;
            if (performance.now() > deadlineMs && bestSolution) break;
            placeSlot(s1, w1);
            if (passesForwardCheck(s1, w1)) {
              placeSlot(s2, w2);
              if (passesForwardCheck(s2, w2)) {
                parallelTried++;
                steps = 0;
                stepLimit = 800;
                backtrack(
                  slots.length - 2,
                  2,
                  (w1.isResearchTerm ? 1 : 0) + (w2.isResearchTerm ? 1 : 0),
                  (w1.personalCategory === 'coauthor' ? 1 : 0) +
                    (w2.personalCategory === 'coauthor' ? 1 : 0)
                );
              }
              unplaceSlot(s2, w2);
            }
            unplaceSlot(s1, w1);
            if (bestSolution) break;
          }
          if (bestSolution) break;
        }
      }
    }
  }

  if (!bestSolution) return null;
  return { ...bestSolution, slots };
}

export function buildResearchMiniCrossword(
  dataset: NormalizedDataset,
  bundle: ComputedMetricsBundle,
  excludeWordsInput: string[] = []
): ResearchMiniCrosswordGame | null {
  const excludeWords = new Set(excludeWordsInput.map((w) => toAsciiUpperAlpha(w)).filter(Boolean));
  const personalEntries = extractPersonalMiniEntries(dataset, bundle, excludeWords);
  if (personalEntries.length < 2) return null;

  const domain = detectResearchDomain(dataset);
  const fillLexicon = buildLayeredFillLexicon(domain);
  const rng = createSeededRng(`mini_v2:${dataset.researcher.semanticScholarAuthorId}:${dataset.targetYear}`);
  const startMs = performance.now();

  let best: ReturnType<typeof solveTemplateWithEntries> = null;

  // PASS A: PURE RESEARCH + PERSONAL FILL ONLY (ZERO generic glue!)
  const pureDeadline = startMs + 90;
  for (const tmpl of MINI_TEMPLATES) {
    if (best && performance.now() > pureDeadline) break;
    const solved = solveTemplateWithEntries(tmpl, personalEntries, fillLexicon, rng, pureDeadline, false);
    if (!solved) continue;
    if (!best || solved.compositeScore > best.compositeScore) {
      best = solved;
    }
    if (best.personalCount >= 4 && best.researchCount === best.slots.length) break;
  }

  // PASS B: If pure-research didn't find >=3 personal clues (or any solution), allow clean glue as safety net
  if (!best || best.personalCount < 2) {
    const glueDeadline = startMs + 180;
    for (const tmpl of MINI_TEMPLATES) {
      if (best && performance.now() > glueDeadline) break;
      const solved = solveTemplateWithEntries(tmpl, personalEntries, fillLexicon, rng, glueDeadline, true);
      if (!solved) continue;
      if (!best || solved.compositeScore > best.compositeScore) {
        best = solved;
      }
      if (best.personalCount >= 4 && best.researchCount >= best.slots.length - 1) break;
    }
  }

  if (!best || best.personalCount < 2) return null;

  const numbers: number[][] = Array.from({ length: 5 }, () => Array(5).fill(0));
  const acrossStartMap = new Map<string, GridSlot>();
  const downStartMap = new Map<string, GridSlot>();
  for (const s of best.slots) {
    if (s.direction === 'across') acrossStartMap.set(`${s.row},${s.col}`, s);
    else downStartMap.set(`${s.row},${s.col}`, s);
  }

  const across: MiniCrosswordClue[] = [];
  const down: MiniCrosswordClue[] = [];
  let num = 1;

  for (let r = 0; r < 5; r++) {
    for (let c = 0; c < 5; c++) {
      if (best.grid[r][c] === '#') continue;
      const aSlot = acrossStartMap.get(`${r},${c}`);
      const dSlot = downStartMap.get(`${r},${c}`);
      if (!aSlot && !dSlot) continue;
      numbers[r][c] = num;
      if (aSlot) {
        const entry = best.assignments.get(aSlot.id)!;
        across.push({
          number: num,
          direction: 'across',
          row: r,
          col: c,
          answer: entry.word,
          clue: entry.clue,
          isPersonal: entry.isPersonal,
          isResearchTerm: entry.isResearchTerm,
          provenance: entry.provenance,
          sourceUrl: entry.sourceUrl,
          workId: entry.workId,
        });
      }
      if (dSlot) {
        const entry = best.assignments.get(dSlot.id)!;
        down.push({
          number: num,
          direction: 'down',
          row: r,
          col: c,
          answer: entry.word,
          clue: entry.clue,
          isPersonal: entry.isPersonal,
          isResearchTerm: entry.isResearchTerm,
          provenance: entry.provenance,
          sourceUrl: entry.sourceUrl,
          workId: entry.workId,
        });
      }
      num++;
    }
  }

  const totalClues = across.length + down.length;
  const domainLabel = DOMAIN_LABELS[domain];
  return {
    size: 5,
    grid: best.grid,
    numbers,
    across,
    down,
    personalCount: best.personalCount,
    researchCount: best.researchCount,
    domainLabel,
    themeNote: `${best.personalCount} personal clues (★) · ${best.researchCount}/${totalClues} research-themed (${domainLabel})`,
  };
}

// ============================================================================
// COMBINED MINI PAGE PAYLOAD & CANDIDATE BUILDER
// ============================================================================

export function buildResearchGamesPayload(
  dataset: NormalizedDataset,
  bundle: ComputedMetricsBundle
): ResearchGamesPayload | null {
  const researcherWorksCount = dataset.works.filter((w) => w.isResearcherWork).length;
  // Keep sparse profiles (<3 researcher works) cleanly unpadded
  if (researcherWorksCount < 3) return null;

  const lexiconWordle = buildLexiconWordle(dataset, bundle);
  const exclude = lexiconWordle ? [lexiconWordle.answer] : [];
  const mini = buildResearchMiniCrossword(dataset, bundle, exclude);
  if (!mini) return null;

  return {
    year: dataset.targetYear,
    researcherName: dataset.researcher.name,
    editionSeed: `${dataset.researcher.semanticScholarAuthorId}:${dataset.targetYear}`,
    mini,
  };
}

export function buildResearchGamesCandidate(
  dataset: NormalizedDataset,
  bundle: ComputedMetricsBundle
): Candidate | null {
  const games = buildResearchGamesPayload(dataset, bundle);
  if (!games?.mini) return null;

  const Y = dataset.targetYear;
  const workById = new Map(dataset.works.map((w) => [w.id, w]));

  const refWorkIdsSet = new Set<string>();
  for (const c of [...games.mini.across, ...games.mini.down]) {
    if (c.workId && workById.has(c.workId)) refWorkIdsSet.add(c.workId);
  }
  if (refWorkIdsSet.size === 0) {
    for (const w of bundle.publishedWorksInY.slice(0, 3)) refWorkIdsSet.add(w.id);
    if (refWorkIdsSet.size === 0) {
      const first = dataset.works.find((w) => w.isResearcherWork);
      if (first) refWorkIdsSet.add(first.id);
    }
  }

  return {
    id: 'cand_det_research_games',
    kind: 'research_games',
    layout: 'theme_group',
    eyebrow: `${Y} · THE SUNDAY MINI`,
    headline: `The ${Y} Research Mini Crossword`,
    conciseBody: `A 5×5 Sunday puzzle weaving your ${Y} papers, co-authors, and ${games.mini.domainLabel.toLowerCase()} vocabulary.`,
    claimType: 'deterministic_metric',
    referencedWorkIds: [...refWorkIdsSet].slice(0, 10),
    referencedMetricIds: [],
    referencedEvidenceIds: [],
    exactQuoteUsed: null,
    highlightStat: {
      value: '5×5 Mini',
      label: games.mini.domainLabel,
      sublabel: `${games.mini.personalCount} personal clues ★`,
    },
    visualData: {
      games,
    },
    methodologyNote: `Every personal clue (★) is derived deterministically from your verified ${Y} papers, coined terms, co-authors, and publication venues, paired with ${games.mini.domainLabel.toLowerCase()} and universal research vocabulary.`,
    eligibility: {
      eligible: true,
      rationale: `Generated a 5×5 Research Mini Crossword with ${games.mini.personalCount} personal archive clues.`,
    },
    scores: {
      evidenceStrength: 0.99,
      relevanceToYear: 0.99,
      distinctiveness: 0.99,
      total: 0.992,
    },
    source: 'deterministic',
  };
}

// ============================================================================
// ON-THE-FLY UPGRADE FOR EXISTING STORED V5 SHOWCASE STORIES IN SQLITE
// ============================================================================

interface StoredCardHydrationMemo {
  superfanLinks?: Array<{
    citingId: string;
    citingTitle: string;
    citingUrl: string;
    citedId: string;
    citedTitle: string;
    citedUrl: string;
  }>;
  deepCutPatch?: {
    citationsInY?: number;
    lifetimeCitations?: number | null;
    venue?: string | null;
    coauthors?: string[];
    allCitingWorksInY?: Array<{
      title: string;
      url: string;
      venue: string | null;
      institution: string | null;
      country: string | null;
      topic: string | null;
    }>;
    otherVintageWorks?: Array<{
      title: string;
      url: string;
      publicationYear: number;
      ageYears: number;
      citationsInY: number;
      lifetimeCitations: number | null;
      venue: string | null;
      sampleCitingTitle: string | null;
      sampleCitingUrl: string | null;
    }>;
    trajectoryQuiz?: Card['interactiveQuiz'];
  };
  diverseSightings?: UnexpectedRoomSighting[];
  spotlightPatchByKind?: Record<
    string,
    {
      paperUrl?: string;
      citationsInY?: number;
      lifetimeCitations?: number | null;
      venue?: string | null;
      coauthors?: string[];
      annualSeries?: Array<{ year: number; count: number }>;
      allCitingWorksInY?: Array<{
        title: string;
        url: string;
        venue: string | null;
        institution: string | null;
        country: string | null;
        topic: string | null;
      }>;
    }
  >;
  extraTrajectoryCards?: Card[];
  rebuiltTrajectoryQuizByKind?: Record<string, Card['interactiveQuiz'] | null>;
}

const storedHydrationMemoByStoryId = new Map<string, StoredCardHydrationMemo>();

function normalizePersonKeyLoose(name: string): { firstInitial: string; last: string } {
  const toks = String(name || '')
    .toLowerCase()
    .replace(/[^a-z\s-]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (toks.length === 0) return { firstInitial: '', last: '' };
  return {
    firstInitial: toks[0][0] || '',
    last: toks[toks.length - 1] || '',
  };
}

function hydrateStoredDialogueAndDeepCut(story: Story, cardsIn: Card[]): StoredCardHydrationMemo {
  if (story.isDemo) return {};
  const memoKey = `${story.id}::${story.year}`;
  const existingMemo = storedHydrationMemoByStoryId.get(memoKey);
  if (existingMemo) return existingMemo;

  const sfCard = cardsIn.find((c) => c.kind === 'secret_superfan');
  const dcCard = cardsIn.find((c) => c.kind === 'deep_cut');
  const urCard = cardsIn.find((c) => c.kind === 'unexpected_room');
  const spotlightKinds = new Set(['biggest_hit', 'breakout', 'sleeper_hit', 'new_release', 'evergreen']);
  const spotlightCards = cardsIn.filter((c) => spotlightKinds.has(c.kind));

  const sfVd = (sfCard?.visualData || {}) as Record<string, unknown>;
  const existingLinks = Array.isArray(sfVd.bipartiteLinks)
    ? (sfVd.bipartiteLinks as Array<{ citingId?: string; citingTitle?: string }>)
    : [];
  const existingStudyCount = new Set(
    existingLinks.map((l) => String(l.citingId || l.citingTitle || '').toLowerCase()).filter(Boolean)
  ).size;
  const claimedStudyCount = Number(sfVd.citingPapersCount || 0);
  const needsSuperfanHydration = Boolean(
    sfCard && sfVd.superfanName && claimedStudyCount > existingStudyCount
  );

  const dcVd = (dcCard?.visualData || {}) as Record<string, unknown>;
  const needsDeepCutHydration = Boolean(
    dcCard &&
      dcVd.paperTitle &&
      (!Array.isArray(dcVd.allCitingWorksInY) ||
        (dcVd.allCitingWorksInY as unknown[]).length === 0 ||
        !Array.isArray(dcVd.otherVintageWorks))
  );

  const urVd = (urCard?.visualData || {}) as Record<string, unknown>;
  const existingSightings = Array.isArray(urVd.sightings)
    ? (urVd.sightings as UnexpectedRoomSighting[])
    : [];
  const existingSightingCats = new Set(
    existingSightings.map((s) => {
      const cat = String(s?.category || '').toUpperCase();
      if (cat.includes('ONCOLOGY') || cat.includes('CLINICAL')) return 'CLINICAL';
      if (cat.includes('JOURNAL') || s?.kind === 'venue') return 'JOURNAL';
      return cat || 'OTHER';
    })
  );
  const hasLegacyNonDomainSightings = existingSightings.some(
    (s) => s?.kind === 'venue' || s?.kind === 'dissertation' || /JOURNAL|DISSERTATION/i.test(String(s?.category || ''))
  );
  const needsSightingsHydration = Boolean(
    urCard &&
      (hasLegacyNonDomainSightings || (existingSightings.length <= 10 && existingSightingCats.size <= 2))
  );

  const spotlightCardsNeedingHydration = spotlightCards.filter((c) => {
    const svd = (c.visualData || {}) as Record<string, unknown>;
    return (
      Boolean(svd.paperTitle) &&
      (!Array.isArray(svd.allCitingWorksInY) || (svd.allCitingWorksInY as unknown[]).length === 0)
    );
  });

  const existingKinds = new Set(cardsIn.map((c) => c.kind));
  const quizCardsToAudit = cardsIn.filter(
    (c) => c.kind === 'deep_cut' || c.kind === 'evergreen' || c.kind === 'breakout'
  );
  const needsTrajectoryQuizRefresh =
    !story.isDemo &&
    quizCardsToAudit.some((c) => {
      const qvd = (c.visualData || {}) as Record<string, unknown>;
      const q = (qvd.trajectoryQuiz || c.interactiveQuiz) as Card['interactiveQuiz'];
      return Boolean(
        q &&
          (!q.fullTitles ||
            !isTrajectoryQuizSound(c.kind, q, story.year || 2026, {
              consecutiveYears: Number(qvd.consecutiveYears || 0),
              targetPaperTitle: String(qvd.paperTitle || ''),
            }))
      );
    });
  const needsTrajectoryHydration =
    !story.isDemo &&
    (!existingKinds.has('sleeper_hit') ||
      !existingKinds.has('breakout') ||
      !existingKinds.has('evergreen') ||
      !existingKinds.has('back_catalog') ||
      needsTrajectoryQuizRefresh);

  if (
    !needsSuperfanHydration &&
    !needsDeepCutHydration &&
    !needsSightingsHydration &&
    spotlightCardsNeedingHydration.length === 0 &&
    !needsTrajectoryHydration
  ) {
    const empty: StoredCardHydrationMemo = {};
    storedHydrationMemoByStoryId.set(memoKey, empty);
    return empty;
  }

  const out: StoredCardHydrationMemo = {};
  try {
    const Y = story.year || 2026;
    const authorId = story.researcher?.semanticScholarAuthorId || '';
    const nameLower = String(story.researcher?.name || '').trim().toLowerCase();
    const canonicalUrl = story.researcher?.canonicalUrl || '#';

    // Load cached S2 author profile
    let s2Profile: RawS2AuthorProfile | null = null;
    if (authorId) {
      for (const scope of [
        's2_author_papers_v4_disambig_5000',
        's2_author_papers_v3_5000',
        's2_author_papers_v2_5000',
        's2_author_papers_5000',
        's2_author_papers_v2_500',
        's2_author_papers_500',
      ]) {
        const hit = getCachedProviderResponse<RawS2AuthorProfile>({
          provider: 'semantic_scholar_author',
          entityId: authorId,
          queryYear: null,
          paginationScope: scope,
        });
        if (hit?.payload?.papers?.length) {
          s2Profile = hit.payload;
          break;
        }
      }
    }

    // Load cached OpenAlex full-portfolio citations
    let oaPayload: FullPortfolioOpenAlexPayload | null = null;
    const oaLookups: Array<{ entityId: string; scope: string }> = [];
    if (authorId && nameLower) {
      oaLookups.push({ entityId: `${authorId}:${nameLower}`, scope: 'full_portfolio_uncapped_v6_disambig' });
    }
    if (nameLower) {
      oaLookups.push({ entityId: nameLower, scope: 'full_portfolio_uncapped_v5' });
      oaLookups.push({ entityId: nameLower, scope: 'full_portfolio_uncapped_v4' });
      oaLookups.push({ entityId: nameLower, scope: 'full_portfolio_uncapped_v3' });
    }
    for (const lk of oaLookups) {
      const hit = getCachedProviderResponse<FullPortfolioOpenAlexPayload>({
        provider: 'openalex_full_portfolio_citations',
        entityId: lk.entityId,
        queryYear: Y,
        paginationScope: lk.scope,
      });
      if (hit?.payload?.citingRecords?.length) {
        oaPayload = hit.payload;
        break;
      }
    }

    const s2PaperByTitleKey = new Map<
      string,
      {
        paperId: string;
        title: string;
        url: string;
        year: number | null;
        venue: string | null;
        citationCount: number;
        authors: string[];
      }
    >();
    if (s2Profile) {
      for (const p of s2Profile.papers || []) {
        const tk = normalizeTitle(p.title || '');
        if (!tk) continue;
        const prev = s2PaperByTitleKey.get(tk);
        if (!prev || (p.citationCount || 0) > prev.citationCount) {
          s2PaperByTitleKey.set(tk, {
            paperId: p.paperId,
            title: p.title,
            url: p.url || canonicalUrl,
            year: typeof p.year === 'number' ? p.year : null,
            venue: p.venue || null,
            citationCount: typeof p.citationCount === 'number' ? p.citationCount : 0,
            authors: Array.isArray(p.authors) ? p.authors : [],
          });
        }
      }
    }

    // 1. Backfill ALL citing studies for Dialogue (`secret_superfan`)
    if (needsSuperfanHydration && oaPayload) {
      const targetFanName = String(sfVd.superfanName || '').trim();
      const targetFanLower = targetFanName.toLowerCase();
      const targetKey = normalizePersonKeyLoose(targetFanName);
      const edgesByCiting = new Map<
        string,
        Array<{
          citingId: string;
          citingTitle: string;
          citingUrl: string;
          citedId: string;
          citedTitle: string;
          citedUrl: string;
        }>
      >();
      const seenPair = new Set<string>();

      for (const rec of oaPayload.citingRecords) {
        if (rec.year !== Y) continue;
        const authors = rec.rawCiting?.authors || [];
        const matchesFan = authors.some((a) => {
          const al = String(a || '').trim().toLowerCase();
          if (al === targetFanLower) return true;
          const ak = normalizePersonKeyLoose(a);
          return Boolean(targetKey.last && ak.last === targetKey.last && ak.firstInitial === targetKey.firstInitial);
        });
        if (!matchesFan) continue;

        const cwId = rec.rawCiting.paperId || `oa_citing_${normalizeTitle(rec.rawCiting.title).slice(0, 32)}`;
        const cwTitle = rec.rawCiting.title;
        const cwUrl = rec.rawCiting.url || canonicalUrl;

        for (const tKey of rec.citedTitleKeys || []) {
          const rw = s2PaperByTitleKey.get(tKey);
          if (!rw) continue;
          const pk = `${cwId}::${rw.paperId}`;
          if (seenPair.has(pk)) continue;
          seenPair.add(pk);
          const list = edgesByCiting.get(cwId) || [];
          list.push({
            citingId: cwId,
            citingTitle: cwTitle,
            citingUrl: cwUrl,
            citedId: rw.paperId,
            citedTitle: rw.title,
            citedUrl: rw.url,
          });
          edgesByCiting.set(cwId, list);
        }
      }

      if (edgesByCiting.size > existingStudyCount) {
        const sortedStudies = [...edgesByCiting.values()].sort((a, b) => b.length - a.length);
        const fullLinks: NonNullable<StoredCardHydrationMemo['superfanLinks']> = [];
        for (const list of sortedStudies) {
          if (list.length > 0) fullLinks.push(list[0]);
        }
        for (const list of sortedStudies) {
          for (let i = 1; i < list.length; i++) {
            if (fullLinks.length >= 1000) break;
            fullLinks.push(list[i]);
          }
          if (fullLinks.length >= 1000) break;
        }
        out.superfanLinks = fullLinks;
      }
    }

    // 2. Backfill ALL 2026 citing studies, archival metadata & vintage archive peers for Deep Cut
    if (needsDeepCutHydration) {
      const dcTitleKey = normalizeTitle(String(dcVd.paperTitle || ''));
      const matchedS2 = dcTitleKey ? s2PaperByTitleKey.get(dcTitleKey) : undefined;
      const researcherKey = normalizePersonKeyLoose(story.researcher?.name || '');

      const patch: NonNullable<StoredCardHydrationMemo['deepCutPatch']> = {};
      if (matchedS2) {
        patch.venue = matchedS2.venue;
        patch.lifetimeCitations = matchedS2.citationCount;
        patch.coauthors = matchedS2.authors.filter(
          (a) => normalizePersonKeyLoose(a).last !== researcherKey.last
        );
      }

      if (oaPayload) {
        const citingForDc: NonNullable<StoredCardHydrationMemo['deepCutPatch']>['allCitingWorksInY'] = [];
        const seenDcCiting = new Set<string>();
        const citingStatsByWorkKey = new Map<
          string,
          { count: number; sampleTitle: string | null; sampleUrl: string | null }
        >();

        for (const rec of oaPayload.citingRecords) {
          if (rec.year !== Y) continue;
          const cw = rec.rawCiting;
          const cwKey = normalizeTitle(cw.title || '');
          for (const tk of rec.citedTitleKeys || []) {
            if (tk === dcTitleKey) {
              if (cwKey && !seenDcCiting.has(cwKey)) {
                seenDcCiting.add(cwKey);
                citingForDc.push({
                  title: cw.title,
                  url: cw.url || canonicalUrl,
                  venue: cw.venue || null,
                  institution: cw.authorInstitutions?.[0] || null,
                  country: cw.authorCountries?.[0] || null,
                  topic: cw.topics?.[0] || null,
                });
              }
            }
            const agg = citingStatsByWorkKey.get(tk) || {
              count: 0,
              sampleTitle: cw.title || null,
              sampleUrl: cw.url || null,
            };
            agg.count += 1;
            citingStatsByWorkKey.set(tk, agg);
          }
        }

        if (citingForDc.length > 0) {
          patch.allCitingWorksInY = citingForDc;
          patch.citationsInY = citingForDc.length;
        }

        // Collect all other vintage (>= 4-year-old) papers still cited in Y
        const peers: NonNullable<StoredCardHydrationMemo['deepCutPatch']>['otherVintageWorks'] = [];
        for (const [tk, p] of s2PaperByTitleKey.entries()) {
          if (tk === dcTitleKey) continue;
          if (!p.year || p.year < 1975 || p.year > Y - 4) continue;
          const st = citingStatsByWorkKey.get(tk);
          if (!st || st.count < 1) continue;
          peers.push({
            title: p.title,
            url: p.url,
            publicationYear: p.year,
            ageYears: Y - p.year,
            citationsInY: st.count,
            lifetimeCitations: p.citationCount,
            venue: p.venue,
            sampleCitingTitle: st.sampleTitle,
            sampleCitingUrl: st.sampleUrl,
          });
        }
        peers.sort((a, b) => a.publicationYear - b.publicationYear || b.citationsInY - a.citationsInY);
        patch.otherVintageWorks = peers;
      }

      out.deepCutPatch = patch;
    }

    // 3. Backfill diverse multi-category Field Sightings (replaces legacy 5 Oncology + 5 Journals cap!)
    if (needsSightingsHydration && oaPayload) {
      const homeAffLower = String(story.researcher?.affiliation || '').toLowerCase();
      const researcherInterests = `${story.researcher?.affiliation || ''} ${(story.researcher?.interests || []).join(' ')}`;
      const isMedicalResearcher =
        /\b(medical|clinical|hospital|medicine|physician|doctor|patient|health|oncology|ophthalmology|cardiology)\b/i.test(
          researcherInterests
        ) && !/natural language|computer science/i.test(researcherInterests);

      const leadSighting =
        existingSightings.find(
          (s) => s?.kind === 'institution' && !/JOURNAL|DISSERTATION/i.test(String(s?.category || ''))
        ) || null;
      const candidates: Array<UnexpectedRoomSighting & { priority: number; citingId: string }> = [];
      const seenRoomKeys = new Set<string>();

      for (const rec of oaPayload.citingRecords) {
        if (rec.year !== Y) continue;
        const cw = rec.rawCiting;
        const firstMatchedCitedKey = (rec.citedTitleKeys || []).find((tk) => s2PaperByTitleKey.has(tk));
        const citedPaper = firstMatchedCitedKey ? s2PaperByTitleKey.get(firstMatchedCitedKey) : null;
        if (!citedPaper) continue;

        for (const inst of cw.authorInstitutions || []) {
          if (homeAffLower && inst.toLowerCase().includes(homeAffLower.slice(0, 12))) continue;
          const cls = classifyInstRoomForSighting(inst, { isMedicalResearcher });
          if (!cls) continue;
          const rk = `inst:${inst.toLowerCase()}`;
          if (seenRoomKeys.has(rk)) continue;
          seenRoomKeys.add(rk);
          const locObj = (cw.authorCityLocations || []).find(
            (l) => l.institution && l.institution.toLowerCase() === inst.toLowerCase() && l.city && l.country
          );
          const loc = locObj ? `${locObj.city}, ${locObj.country}` : null;
          candidates.push({
            roomName: inst,
            kind: 'institution',
            category: cls.category,
            location: loc,
            citedTitle: citedPaper.title,
            citedYear: citedPaper.year,
            citedUrl: citedPaper.url,
            citingTitle: cw.title,
            citingUrl: cw.url || canonicalUrl,
            citingVenue: cw.venue || null,
            priority: cls.priority + (loc ? 0.4 : 0),
            citingId: cw.paperId || cw.title,
          });
        }
      }

      const curated = curateDiverseSightingsList(leadSighting, candidates, undefined, 36);
      if (curated.length > 0 && (hasLegacyNonDomainSightings || curated.length > existingSightings.length)) {
        out.diverseSightings = curated;
      }
    }

    // 4. Backfill Touchstone / Paper Spotlight (`biggest_hit`, `breakout`, `sleeper_hit`, `new_release`, `evergreen`)
    if (spotlightCardsNeedingHydration.length > 0) {
      const researcherKey = normalizePersonKeyLoose(story.researcher?.name || '');
      const patchByKind: NonNullable<StoredCardHydrationMemo['spotlightPatchByKind']> = {};
      for (const sc of spotlightCardsNeedingHydration) {
        const svd = (sc.visualData || {}) as Record<string, unknown>;
        const tk = normalizeTitle(String(svd.paperTitle || ''));
        if (!tk) continue;
        const s2Match = s2PaperByTitleKey.get(tk);
        const patch: NonNullable<StoredCardHydrationMemo['spotlightPatchByKind']>[string] = {};
        if (s2Match) {
          patch.paperUrl = s2Match.url;
          patch.lifetimeCitations = s2Match.citationCount;
          patch.venue = s2Match.venue;
          patch.coauthors = s2Match.authors.filter(
            (a) => normalizePersonKeyLoose(a).last !== researcherKey.last
          );
        }
        if (oaPayload) {
          const citingItems: NonNullable<typeof patch.allCitingWorksInY> = [];
          const seenC = new Set<string>();
          for (const rec of oaPayload.citingRecords) {
            if (rec.year !== Y) continue;
            if (!(rec.citedTitleKeys || []).includes(tk)) continue;
            const cw = rec.rawCiting;
            const ck = normalizeTitle(cw.title || '');
            if (!ck || seenC.has(ck)) continue;
            seenC.add(ck);
            citingItems.push({
              title: cw.title,
              url: cw.url || canonicalUrl,
              venue: cw.venue || null,
              institution: cw.authorInstitutions?.[0] || null,
              country: cw.authorCountries?.[0] || null,
              topic: cw.topics?.[0] || null,
            });
          }
          if (citingItems.length > 0) {
            patch.allCitingWorksInY = citingItems;
            patch.citationsInY = citingItems.length;
          }
          const byYr = oaPayload.annualCountsByTitleKey?.[tk];
          if (byYr) {
            const pubYr = s2Match?.year || Number(svd.publicationYear || Y - 5);
            const series: Array<{ year: number; count: number }> = [];
            for (let yr = pubYr; yr <= Y; yr++) {
              series.push({
                year: yr,
                count: yr === Y ? Math.max(byYr[yr] || 0, citingItems.length) : byYr[yr] || 0,
              });
            }
            if (series.length >= 2) patch.annualSeries = series;
          }
        }
        patchByKind[sc.kind] = patch;
      }
      out.spotlightPatchByKind = patchByKind;
    }

    // 5. Hydrate missing earned Breakout, Sleeper Hit, Evergreen & Archive spreads for cached live stories
    if (needsTrajectoryHydration && oaPayload && s2PaperByTitleKey.size > 0) {
      const researcherKey = normalizePersonKeyLoose(story.researcher?.name || '');
      const citingByWorkKey = new Map<
        string,
        Array<{
          title: string;
          url: string;
          venue: string | null;
          institution: string | null;
          country: string | null;
          topic: string | null;
        }>
      >();
      const seenCitingPerWork = new Map<string, Set<string>>();
      const citedCountByWorkKey = new Map<string, number>();
      let totalLinksY = 0;
      let oldLinksY = 0;
      const cutoffYr = Y - 5;
      const citedAges: number[] = [];
      const cohortMap = new Map<
        number,
        {
          pubYear: number;
          count: number;
          isArchive: boolean;
          papers: Map<string, { title: string; url: string; citationsInY: number; venue: string | null }>;
        }
      >();

      for (const rec of oaPayload.citingRecords || []) {
        if (rec.year !== Y) continue;
        const cw = rec.rawCiting;
        const cwTitleKey = normalizeTitle(cw.title || '');
        for (const tk of rec.citedTitleKeys || []) {
          const cited = s2PaperByTitleKey.get(tk);
          if (!cited) continue;
          totalLinksY += 1;
          citedCountByWorkKey.set(tk, (citedCountByWorkKey.get(tk) || 0) + 1);

          if (cwTitleKey) {
            let seenSet = seenCitingPerWork.get(tk);
            if (!seenSet) {
              seenSet = new Set<string>();
              seenCitingPerWork.set(tk, seenSet);
            }
            if (!seenSet.has(cwTitleKey)) {
              seenSet.add(cwTitleKey);
              let list = citingByWorkKey.get(tk);
              if (!list) {
                list = [];
                citingByWorkKey.set(tk, list);
              }
              list.push({
                title: cw.title,
                url: cw.url || canonicalUrl,
                venue: cw.venue || null,
                institution: cw.authorInstitutions?.[0] || null,
                country: cw.authorCountries?.[0] || null,
                topic: cw.topics?.[0] || null,
              });
            }
          }

          if (cited.year !== null) {
            if (cited.year <= cutoffYr) oldLinksY += 1;
            citedAges.push(Math.max(0, Y - cited.year));
            let bucket = cohortMap.get(cited.year);
            if (!bucket) {
              bucket = {
                pubYear: cited.year,
                count: 0,
                isArchive: cited.year <= cutoffYr,
                papers: new Map(),
              };
              cohortMap.set(cited.year, bucket);
            }
            bucket.count += 1;
            const pEntry = bucket.papers.get(tk) || {
              title: cited.title,
              url: cited.url,
              citationsInY: 0,
              venue: cited.venue,
            };
            pEntry.citationsInY += 1;
            bucket.papers.set(tk, pEntry);
          }
        }
      }

      const excludedTitleKeys = new Set<string>();
      for (const existingCard of cardsIn) {
        if (
          existingCard.kind === 'deep_cut' ||
          existingCard.kind === 'sleeper_hit' ||
          existingCard.kind === 'breakout' ||
          existingCard.kind === 'evergreen'
        ) {
          const evd = (existingCard.visualData || {}) as Record<string, unknown>;
          const tk = normalizeTitle(String(evd.paperTitle || ''));
          if (tk) excludedTitleKeys.add(tk);
        }
      }

      const annualMap = oaPayload.annualCountsByTitleKey || {};
      const trajInputs: TrajectoryPaperInput[] = [];
      for (const [tk, counts] of Object.entries(annualMap)) {
        const p = s2PaperByTitleKey.get(tk);
        if (!p) continue;
        const cY = Math.max(Number(counts[Y] || 0), citedCountByWorkKey.get(tk) || 0);
        const cPrev1 =
          typeof counts[Y - 1] === 'number'
            ? counts[Y - 1]
            : p.year !== null && p.year < Y
              ? 0
              : null;
        trajInputs.push({
          id: tk,
          publicationYear: p.year,
          annualCountsByYear: counts,
          citationsInY: cY,
          citationsInPrevYear: cPrev1,
        });
      }

      const highlights = selectTrajectoryHighlights(trajInputs, Y, {
        isCurrentYear: Boolean(story.isCurrentYear),
        isDemo: false,
        excludedIds: excludedTitleKeys,
      });

      const shortHook = (title: string): string => {
        const clean = String(title || '').trim();
        const colonIdx = clean.indexOf(':');
        if (colonIdx >= 4 && colonIdx <= 36) return clean.slice(0, colonIdx).trim();
        return clean.length > 48 ? `${clean.slice(0, 45).trim()}…` : clean;
      };

      const quizPoolPapers = [...s2PaperByTitleKey.entries()].map(([k, p]) => ({
        id: p.paperId || k,
        title: p.title,
        publicationYear: p.year,
        citationsInY: Math.max(Number((annualMap[k] || {})[Y] || 0), citedCountByWorkKey.get(k) || 0),
        lifetimeCitations: p.citationCount || 0,
        annualCountsByYear: annualMap[k],
      }));

      const buildHydratedTrajectoryQuiz = (
        kind: 'deep_cut' | 'evergreen' | 'breakout',
        targetKey: string,
        meta: { ageYears?: number; consecutiveYears?: number; surgeRatio?: number } = {}
      ) => {
        const target = s2PaperByTitleKey.get(targetKey);
        if (!target) return null;
        return buildValidatedTrajectoryQuiz({
          kind,
          target: {
            id: target.paperId || targetKey,
            title: target.title,
            publicationYear: target.year,
            citationsInY: Math.max(
              Number((annualMap[targetKey] || {})[Y] || 0),
              citedCountByWorkKey.get(targetKey) || 0
            ),
            lifetimeCitations: target.citationCount || 0,
            annualCountsByYear: annualMap[targetKey],
          },
          pool: quizPoolPapers,
          targetYear: Y,
          meta,
        });
      };

      // Audit & rebuild any existing Deep Cut / Evergreen / Breakout trajectoryQuiz so stored stories never serve invalid options
      const rebuiltByKind: Record<string, Card['interactiveQuiz'] | null> = {};
      for (const qc of quizCardsToAudit) {
        const qvd = (qc.visualData || {}) as Record<string, unknown>;
        const existingQ = (qvd.trajectoryQuiz || qc.interactiveQuiz) as Card['interactiveQuiz'];
        const qConsec = Number(qvd.consecutiveYears || 0);
        const qTitleKey = normalizeTitle(String(qvd.paperTitle || ''));
        if (
          !existingQ ||
          !existingQ.fullTitles ||
          !isTrajectoryQuizSound(qc.kind, existingQ, Y, {
            consecutiveYears: qConsec,
            targetPaperTitle: String(qvd.paperTitle || ''),
          })
        ) {
          if (qTitleKey && s2PaperByTitleKey.has(qTitleKey)) {
            const rebuilt = buildHydratedTrajectoryQuiz(
              qc.kind as 'deep_cut' | 'evergreen' | 'breakout',
              qTitleKey,
              {
                ageYears: Number(
                  qvd.ageYears || (qvd.publicationYear ? Y - Number(qvd.publicationYear) : 0)
                ),
                consecutiveYears: qConsec,
                surgeRatio: Number(qvd.surgeRatio || 0),
              }
            );
            rebuiltByKind[qc.kind] = rebuilt;
          } else {
            rebuiltByKind[qc.kind] = null;
          }
        }
      }
      if (Object.keys(rebuiltByKind).length > 0) {
        out.rebuiltTrajectoryQuizByKind = rebuiltByKind;
      }

      // Also provide a clean Deep Cut quiz candidate so Deep Cut, Evergreen, and Breakout compete equally!
      const dcTitleKeyForQuiz = normalizeTitle(String(dcVd.paperTitle || ''));
      if (dcCard && dcTitleKeyForQuiz && s2PaperByTitleKey.has(dcTitleKeyForQuiz)) {
        const dcAge = Number(dcVd.ageYears || (dcVd.publicationYear ? Y - Number(dcVd.publicationYear) : 0));
        const dcQuiz = buildHydratedTrajectoryQuiz('deep_cut', dcTitleKeyForQuiz, { ageYears: dcAge });
        out.deepCutPatch = {
          ...(out.deepCutPatch || {}),
          trajectoryQuiz: dcQuiz,
        };
      }

      const buildSeries = (pubYear: number | null, counts: Record<number, number>, citesInY: number) => {
        const yrs = Object.keys(counts)
          .map(Number)
          .filter((yr) => Number.isFinite(yr) && yr <= Y && yr >= (pubYear || 1990));
        const minKeyYr = yrs.length > 0 ? Math.min(...yrs) : pubYear || Y;
        const startYr = pubYear ?? minKeyYr;
        const outSeries: Array<{ year: number; count: number }> = [];
        for (let yr = startYr; yr <= Y; yr++) {
          outSeries.push({
            year: yr,
            count: yr === Y ? Math.max(Number(counts[yr] || 0), citesInY) : Number(counts[yr] || 0),
          });
        }
        return outSeries;
      };

      const baseBackSources =
        story.dataSources
          ?.filter((d) => d.status === 'used' || d.status === 'partial')
          .map((d) => d.provider) || ['Semantic Scholar', 'OpenAlex'];

      const buildHydratedPaperCard = (
        kind: 'sleeper_hit' | 'breakout' | 'evergreen',
        tk: string,
        opts: {
          themePalette: Card['themePalette'];
          eyebrow: string;
          headline: string;
          conciseBody: string;
          highlightStat: Card['highlightStat'];
          extraVisualData?: Record<string, unknown>;
          rationale: string;
          methodologyNote: string;
        }
      ): Card | null => {
        const p = s2PaperByTitleKey.get(tk);
        if (!p) return null;
        const counts = annualMap[tk] || {};
        const rawCiting = citingByWorkKey.get(tk) || [];
        const sortedCiting = [...rawCiting]
          .sort(
            (a, b) =>
              (b.institution ? 2 : 0) +
              (b.venue ? 1 : 0) -
              ((a.institution ? 2 : 0) + (a.venue ? 1 : 0))
          )
          .slice(0, 40);
        const citesInY = Math.max(Number(counts[Y] || 0), citedCountByWorkKey.get(tk) || 0, sortedCiting.length);
        const annualSeries = buildSeries(p.year, counts, citesInY);
        const coauthors = p.authors
          .filter((a) => normalizePersonKeyLoose(a).last !== researcherKey.last)
          .slice(0, 8);
        const backPapers: CardBackPaperRef[] = [
          {
            id: p.paperId,
            role: 'researcher_work',
            title: p.title,
            authors: p.authors,
            year: p.year,
            venueOrSource: p.venue,
            url: p.url,
            provider: 'semantic_scholar',
            matchConfidence: 'primary',
          },
          ...sortedCiting.slice(0, 8).map((cw, i) => ({
            id: `cw_hyd_${kind}_${i + 1}`,
            role: 'citing_work' as const,
            title: cw.title,
            authors: [],
            year: Y,
            venueOrSource: cw.venue,
            url: cw.url,
            provider: 'openalex' as const,
            matchConfidence: 'title_author_year' as const,
          })),
        ];

        return {
          id: `card_hyd_${kind}_${p.paperId}`,
          index: 0,
          kind,
          layout: 'paper_spotlight',
          themePalette: opts.themePalette,
          eyebrow: opts.eyebrow,
          headline: opts.headline,
          conciseBody: opts.conciseBody,
          highlightStat: opts.highlightStat,
          quoteBlock: null,
          interactiveQuiz: null,
          visualData: {
            paperTitle: p.title,
            paperUrl: p.url,
            publicationYear: p.year,
            venue: p.venue,
            coauthors,
            citationsInY: citesInY,
            lifetimeCitations: p.citationCount > 0 ? p.citationCount : null,
            annualSeries,
            allCitingWorksInY: sortedCiting,
            sampleCitingTitle: sortedCiting[0]?.title || null,
            sampleCitingUrl: sortedCiting[0]?.url || null,
            ...(opts.extraVisualData || {}),
          },
          recommendedDurationSec: 11,
          referencedWorkIds: [p.paperId],
          referencedMetricIds: [],
          evidenceIds: [],
          back: {
            summary: opts.rationale,
            calculationAndMethod: opts.methodologyNote,
            sourceProviders: baseBackSources,
            retrievedAt: story.retrievalCutoff,
            coverageLimitations: story.coverage?.warnings || [],
            selfCitationPolicy: 'Self-citations are included by default.',
            attribution: story.attribution?.notice || 'Data powered by Semantic Scholar & OpenAlex.',
            metrics: [],
            papers: backPapers,
            passages: [],
          },
        };
      };

      const extraCards: Card[] = [];

      if (!existingKinds.has('sleeper_hit') && highlights.sleeper) {
        const sl = highlights.sleeper;
        const p = s2PaperByTitleKey.get(sl.id);
        if (p) {
          const pubYr = p.year || Y - 5;
          const spanYears = Math.max(4, Y - pubYr);
          const cY = Math.max(Number((annualMap[sl.id] || {})[Y] || 0), citedCountByWorkKey.get(sl.id) || 0);
          const card = buildHydratedPaperCard('sleeper_hit', sl.id, {
            themePalette: 'violet',
            eyebrow: `${Y} · THE SLEEPER HIT`,
            headline: `Your ${pubYr} paper woke up ${spanYears} years later.`,
            conciseBody: `${cY.toLocaleString()} ${Y} citations after averaging ${sl.quietYearsAvg}/yr in ${Y - 2}–${Y - 1}.`,
            highlightStat: {
              value: `${spanYears} Years`,
              label: `${pubYr} → ${Y} Resurgence`,
              sublabel: p.venue || `Published in ${pubYr}`,
            },
            extraVisualData: { spanYears },
            rationale: `Older work (${pubYr}) saw a multi-year resurgence in ${Y}.`,
            methodologyNote: `Identifies an earlier publication (at least 4 years old) that experienced a renewed wave of citations in ${Y} after quieter preceding years.`,
          });
          if (card) extraCards.push(card);
        }
      }

      if (!existingKinds.has('evergreen') && highlights.evergreen) {
        const ev = highlights.evergreen;
        const p = s2PaperByTitleKey.get(ev.id);
        if (p) {
          const pubYr = p.year || Y - ev.consecutiveYears + 1;
          const card = buildHydratedPaperCard('evergreen', ev.id, {
            themePalette: 'emerald',
            eyebrow: `${Y} · EVERGREEN CLASSIC`,
            headline: `"${shortHook(p.title)}" has held steady for ${ev.consecutiveYears} straight years.`,
            conciseBody: `Cited every year from ${Y - ev.consecutiveYears + 1} through ${Y}.`,
            highlightStat: {
              value: `${ev.consecutiveYears} Straight Yrs`,
              label: `${Y - ev.consecutiveYears + 1}–${Y} Streak`,
              sublabel: p.venue || `Published in ${pubYr}`,
            },
            extraVisualData: {
              consecutiveYears: ev.consecutiveYears,
              trajectoryQuiz: buildHydratedTrajectoryQuiz('evergreen', ev.id, {
                consecutiveYears: ev.consecutiveYears,
              }),
            },
            rationale: `Maintained ${ev.consecutiveYears} consecutive cited years through ${Y}.`,
            methodologyNote: `Identifies a durable paper with an unbroken multi-year citation streak running through ${Y}.`,
          });
          if (card) extraCards.push(card);
        }
      }

      if (!existingKinds.has('breakout') && highlights.breakout) {
        const br = highlights.breakout;
        const p = s2PaperByTitleKey.get(br.id);
        if (p) {
          const statBadge = br.ratio >= 1.5 ? `${br.ratio.toFixed(1)}× Surge` : `+${br.absoluteIncrease} Cites`;
          const card = buildHydratedPaperCard('breakout', br.id, {
            themePalette: 'cobalt',
            eyebrow: `${Y} · BREAKOUT SURGE`,
            headline: `"${shortHook(p.title)}" surged ${br.ratio.toFixed(1)}× in ${Y}.`,
            conciseBody: `${br.citationsInY.toLocaleString()} citations in ${Y}, up from ${br.citationsInPrevYear.toLocaleString()} in ${Y - 1}.`,
            highlightStat: {
              value: statBadge,
              label: `${Y - 1} → ${Y} Surge`,
              sublabel: `${br.citationsInPrevYear.toLocaleString()} → ${br.citationsInY.toLocaleString()} citations`,
            },
            extraVisualData: {
              previousYearCitations: br.citationsInPrevYear,
              surgeRatio: br.ratio,
              trajectoryQuiz: buildHydratedTrajectoryQuiz('breakout', br.id, {
                surgeRatio: br.ratio,
              }),
            },
            rationale: `Surged from ${br.citationsInPrevYear} citations in ${Y - 1} to ${br.citationsInY} in ${Y}.`,
            methodologyNote: `Identifies the paper with the sharpest verified citation jump from ${Y - 1} to ${Y}.`,
          });
          if (card) extraCards.push(card);
        }
      }

      if (!existingKinds.has('back_catalog') && cohortMap.size >= 3) {
        const datedTotalLinksY = [...cohortMap.values()].reduce((acc, b) => acc + b.count, 0);
        const effectiveTotalLinksY = datedTotalLinksY > 0 ? datedTotalLinksY : totalLinksY;
        if (effectiveTotalLinksY >= 3) {
          const sharePercent = Math.round((oldLinksY / Math.max(1, effectiveTotalLinksY)) * 100);
          citedAges.sort((a, b) => a - b);
          const medianCitedAgeYears =
            citedAges.length > 0 ? citedAges[Math.floor(citedAges.length / 2)] : 0;
          const cohortSeries = [...cohortMap.values()]
            .sort((a, b) => a.pubYear - b.pubYear)
            .map((b) => ({
              pubYear: b.pubYear,
              count: b.count,
              isArchive: b.isArchive,
              papers: [...b.papers.values()]
                .sort((a, c) => c.citationsInY - a.citationsInY)
                .slice(0, 25),
            }));
          const archiveCopy = buildArchiveSpreadCopy({
            targetYear: Y,
            cutoffYear: cutoffYr,
            sharePercent,
            oldLinksCount: oldLinksY,
            totalLinksCount: effectiveTotalLinksY,
            distinctCitedYearsCount: cohortSeries.length,
            medianCitedAgeYears,
          });
          const primaryAnchorEntries = [...s2PaperByTitleKey.entries()]
            .filter(([tk, p]) => {
              if (p.year === null || (citedCountByWorkKey.get(tk) || 0) <= 0) return false;
              return archiveCopy.anchorMode === 'back_catalog'
                ? p.year <= cutoffYr
                : p.year > cutoffYr;
            });
          const anchorEntries =
            primaryAnchorEntries.length > 0
              ? primaryAnchorEntries
              : [...s2PaperByTitleKey.entries()].filter(
                  ([tk, p]) => p.year !== null && (citedCountByWorkKey.get(tk) || 0) > 0
                );
          const topArchiveAnchors = anchorEntries
            .map(([tk, p]) => {
              const cnt = citedCountByWorkKey.get(tk) || 0;
              return {
                title: p.title,
                url: p.url,
                publicationYear: p.year,
                venue: p.venue,
                citationsInY: cnt,
                sharePercent: Math.round((cnt / Math.max(1, effectiveTotalLinksY)) * 100),
              };
            })
            .sort((a, b) => b.citationsInY - a.citationsInY)
            .slice(0, 12);

          extraCards.push({
            id: `card_hyd_back_catalog_${Y}`,
            index: 0,
            kind: 'back_catalog',
            layout: 'stat_hero',
            themePalette: 'gold',
            eyebrow: archiveCopy.eyebrow,
            headline: archiveCopy.headline,
            conciseBody: archiveCopy.conciseBody,
            highlightStat: archiveCopy.highlightStat,
            quoteBlock: null,
            interactiveQuiz: null,
            visualData: {
              sharePercent,
              oldLinksCount: oldLinksY,
              totalLinksCount: effectiveTotalLinksY,
              cutoffYear: cutoffYr,
              medianCitedAgeYears,
              distinctCitedYearsCount: cohortSeries.length,
              anchorMode: archiveCopy.anchorMode,
              regime: archiveCopy.regime,
              cohortSeries,
              topArchiveAnchors,
            },
            recommendedDurationSec: 11,
            referencedWorkIds: [],
            referencedMetricIds: [],
            evidenceIds: [],
            back: {
              summary: archiveCopy.rationale,
              calculationAndMethod: archiveCopy.methodologyNote,
              sourceProviders: baseBackSources,
              retrievedAt: story.retrievalCutoff,
              coverageLimitations: story.coverage?.warnings || [],
              selfCitationPolicy: 'Self-citations are included by default.',
              attribution: story.attribution?.notice || 'Data powered by Semantic Scholar & OpenAlex.',
              metrics: [],
              papers: topArchiveAnchors.slice(0, 8).map((a, i) => ({
                id: `arch_hyd_${i + 1}`,
                role: 'researcher_work' as const,
                title: a.title,
                authors: [],
                year: a.publicationYear,
                venueOrSource: a.venue,
                url: a.url,
                provider: 'semantic_scholar' as const,
                matchConfidence: 'primary' as const,
              })),
              passages: [],
            },
          });
        }
      }

      if (extraCards.length > 0) {
        out.extraTrajectoryCards = extraCards;
      }
    }
  } catch {
    // Graceful no-op in unit tests without SQLite cache
  }

  storedHydrationMemoByStoryId.set(memoKey, out);
  return out;
}

export function ensureGamesCardOnStoredStory(story: Story): Story {
  if (!story || story.isBlend || story.isLegacySource) return story;
  if (!Array.isArray(story.cards) || story.cards.length < 4) return story;

  const Y = story.year;
  const canonicalUrl = story.researcher.canonicalUrl || 'https://www.semanticscholar.org';

  const BOILERPLATE_PET_WORDS = new Set([
    'produce', 'produces', 'producing', 'produced',
    'yield', 'yields', 'yielded', 'yielding',
    'obtain', 'obtained', 'obtaining',
    'perform', 'performed', 'performing',
    'consider', 'considered', 'considering',
    'involve', 'involved', 'involving',
    'appear', 'appears', 'appeared',
    'contain', 'contains', 'contained',
    'consist', 'consists',
    'utilize', 'utilizes', 'utilized',
    'leverage', 'leverages', 'leveraging',
    'employ', 'employs', 'employed',
    'demonstrating', 'presenting', 'providing', 'evaluating', 'achieving',
  ]);

  const isMisdatedPaperForYear = (
    p: { title?: string; url?: string; venue?: string | null },
    targetYr: number
  ): boolean => {
    const title = String(p?.title || '');
    const titleYrM = title.match(/\(((?:19|20)\d{2})[a-z]?\)\s*$/i);
    if (titleYrM) {
      const ty = Number.parseInt(titleYrM[1], 10);
      if (ty >= 1990 && ty <= targetYr - 2) return true;
    }
    const textForArxiv = `${p?.venue || ''} ${p?.url || ''} ${title}`;
    const am =
      textForArxiv.match(/arxiv\s*\.\s*org\/(?:abs|pdf)\/(\d{2})\d{2}\.\d{4,5}/i) ||
      textForArxiv.match(/arXiv[:\s]*(\d{2})\d{2}\.\d{4,5}/i);
    if (am) {
      const ay = 2000 + Number.parseInt(am[1], 10);
      if (ay >= 2007 && ay <= targetYr - 3) return true;
    }
    return false;
  };

  const RETIRED_LIVE_KINDS = new Set([
    'unexpected_connection',
    'biggest_hit',
    'new_release',
    'era_shift',
    'double_feature',
    'research_shift',
    'helped_build',
  ]);

  const finalizeStoredCards = (cardsIn: Card[]): Story => {
    const hydration = hydrateStoredDialogueAndDeepCut(story, cardsIn);
    const cleaned = cardsIn
      // Remove retired card kinds from cached live stories
      .filter((c) => story.isDemo || !RETIRED_LIVE_KINDS.has(c.kind))
      .map((c, idx) => {
        const nextCard: Card = { ...c, index: idx };
        if (nextCard.kind === 'secret_superfan') {
          nextCard.eyebrow = `${Y} · IN DIALOGUE`;
          if (hydration.superfanLinks && hydration.superfanLinks.length > 0) {
            const vd = { ...(nextCard.visualData as Record<string, unknown> || {}) };
            vd.bipartiteLinks = hydration.superfanLinks;
            const studyCount = new Set(hydration.superfanLinks.map((l) => l.citingId)).size;
            const citedCount = new Set(hydration.superfanLinks.map((l) => l.citedId)).size;
            if (studyCount > Number(vd.citingPapersCount || 0)) vd.citingPapersCount = studyCount;
            if (citedCount > Number(vd.distinctCitedCount || 0)) vd.distinctCitedCount = citedCount;
            nextCard.visualData = vd;
          }
        }
        if (nextCard.kind === 'deep_cut') {
          const vd = { ...(nextCard.visualData as Record<string, unknown> || {}) };
          if (hydration.deepCutPatch) {
            const p = hydration.deepCutPatch;
            if (p.citationsInY && !vd.citationsInY) vd.citationsInY = p.citationsInY;
            if (p.lifetimeCitations !== undefined && vd.lifetimeCitations === undefined) {
              vd.lifetimeCitations = p.lifetimeCitations;
            }
            if (p.venue && !vd.venue) vd.venue = p.venue;
            if (p.coauthors && p.coauthors.length > 0 && !Array.isArray(vd.coauthors)) {
              vd.coauthors = p.coauthors;
            }
            if (p.allCitingWorksInY && p.allCitingWorksInY.length > 0) {
              vd.allCitingWorksInY = p.allCitingWorksInY;
            }
            if (p.otherVintageWorks && !Array.isArray(vd.otherVintageWorks)) {
              vd.otherVintageWorks = p.otherVintageWorks;
            }
            if (p.trajectoryQuiz) {
              vd.trajectoryQuiz = p.trajectoryQuiz;
            }
          }
          // Migrate any legacy hard-coded Deep Cut interactiveQuiz into visualData.trajectoryQuiz so the client randomizes across Deep Cut / Evergreen / Breakout
          if (!vd.trajectoryQuiz && nextCard.interactiveQuiz) {
            vd.trajectoryQuiz = nextCard.interactiveQuiz;
          }
          nextCard.interactiveQuiz = null;
          nextCard.visualData = vd;
        }
        if (nextCard.kind === 'unexpected_room' && hydration.diverseSightings && hydration.diverseSightings.length > 0) {
          const vd = { ...(nextCard.visualData as Record<string, unknown> || {}) };
          // Promote the top non-clinical, non-journal standout room (e.g. Culture/Museum, National Lab, Biotech) to lead
          const isSurpriseNonClinical = (s: { kind: string; category?: string }) =>
            s.kind === 'institution' &&
            !/oncology|clinical/i.test(String(s.category || ''));
          const leadIdx = hydration.diverseSightings.findIndex(isSurpriseNonClinical);
          const orderedSightings =
            leadIdx > 0
              ? [
                  hydration.diverseSightings[leadIdx],
                  ...hydration.diverseSightings.slice(0, leadIdx),
                  ...hydration.diverseSightings.slice(leadIdx + 1),
                ]
              : hydration.diverseSightings;
          const star = orderedSightings[0];
          vd.sightings = orderedSightings;
          if (star) {
            vd.roomName = star.roomName;
            vd.roomKind = star.kind;
            vd.roomCategory = star.category;
            vd.roomLocation = star.location;
            vd.workATitle = star.citedTitle;
            vd.workAYear = star.citedYear;
            vd.workAUrl = star.citedUrl;
            vd.workBTitle = star.citingTitle;
            vd.workBUrl = star.citingUrl;
            vd.citingVenue = star.citingVenue;
            const otherDistinctRooms = orderedSightings
              .slice(1)
              .filter((s) => s.category !== star.category)
              .slice(0, 2)
              .map((s) => s.roomName);
            const otherCount = orderedSightings.length - 1;
            if (isSurpriseNonClinical(star)) {
              nextCard.headline = `Your work showed up at ${star.roomName}${otherCount >= 2 ? ` — and ${otherCount} other external domains.` : '.'}`;
              nextCard.conciseBody =
                otherDistinctRooms.length >= 2
                  ? `From ${star.roomName} to ${otherDistinctRooms[0]} and ${otherDistinctRooms[1]} in ${Y}.`
                  : `External domains that cited your work in ${Y}.`;
            }
          }
          nextCard.visualData = vd;
        }
        if (hydration.spotlightPatchByKind && hydration.spotlightPatchByKind[nextCard.kind]) {
          const vd = { ...(nextCard.visualData as Record<string, unknown> || {}) };
          const sp = hydration.spotlightPatchByKind[nextCard.kind];
          if (sp.paperUrl && !vd.paperUrl) vd.paperUrl = sp.paperUrl;
          if (sp.citationsInY && !vd.citationsInY) vd.citationsInY = sp.citationsInY;
          if (sp.lifetimeCitations !== undefined && vd.lifetimeCitations === undefined) {
            vd.lifetimeCitations = sp.lifetimeCitations;
          }
          if (sp.venue && !vd.venue) vd.venue = sp.venue;
          if (sp.coauthors && sp.coauthors.length > 0 && !Array.isArray(vd.coauthors)) {
            vd.coauthors = sp.coauthors;
          }
          if (sp.annualSeries && !Array.isArray(vd.annualSeries)) vd.annualSeries = sp.annualSeries;
          if (sp.allCitingWorksInY && sp.allCitingWorksInY.length > 0) {
            vd.allCitingWorksInY = sp.allCitingWorksInY;
          }
          nextCard.visualData = vd;
        }
        if (
          nextCard.kind === 'deep_cut' ||
          nextCard.kind === 'evergreen' ||
          nextCard.kind === 'breakout'
        ) {
          const vd = { ...(nextCard.visualData as Record<string, unknown> || {}) };
          if (
            hydration.rebuiltTrajectoryQuizByKind &&
            Object.prototype.hasOwnProperty.call(hydration.rebuiltTrajectoryQuizByKind, nextCard.kind)
          ) {
            vd.trajectoryQuiz = hydration.rebuiltTrajectoryQuizByKind[nextCard.kind];
          }
          const q = vd.trajectoryQuiz as Card['interactiveQuiz'];
          if (
            q &&
            !isTrajectoryQuizSound(nextCard.kind, q, Y, {
              consecutiveYears: Number(vd.consecutiveYears || 0),
              targetPaperTitle: String(vd.paperTitle || ''),
            })
          ) {
            vd.trajectoryQuiz = null;
          }
          if (
            nextCard.interactiveQuiz &&
            !isTrajectoryQuizSound(nextCard.kind, nextCard.interactiveQuiz, Y, {
              consecutiveYears: Number(vd.consecutiveYears || 0),
              targetPaperTitle: String(vd.paperTitle || ''),
            })
          ) {
            nextCard.interactiveQuiz = null;
          }
          nextCard.visualData = vd;
        }
        if (nextCard.kind === 'linguistic_dna' && nextCard.visualData) {
          const vd = { ...(nextCard.visualData as Record<string, unknown>) };
          if (Array.isArray(vd.petWords)) {
            const rawList = vd.petWords as Array<{ word?: string; overIndexMultiple?: number; count?: number }>;
            const filteredWords = rawList.filter(
              (p) => p?.word && !BOILERPLATE_PET_WORDS.has(String(p.word).toLowerCase())
            );
            const sortedWords = [...(filteredWords.length > 0 ? filteredWords : rawList)].sort(
              (a, b) => Number(b.overIndexMultiple || b.count || 0) - Number(a.overIndexMultiple || a.count || 0)
            );
            vd.petWords = sortedWords;
            nextCard.visualData = vd;
          }
        }
        if ((nextCard.kind === 'reunion' || nextCard.kind === 'new_collaboration') && nextCard.visualData) {
          const vd = { ...(nextCard.visualData as Record<string, unknown>) };
          const rawTl = Array.isArray(vd.activeYearTimelines)
            ? (vd.activeYearTimelines as Array<{
                name: string;
                years: number[];
                papersByYear: Record<string, Array<{ title: string; url: string; venue?: string | null }>>;
                totalPapers: number;
                isReunion?: boolean;
                isNewInY?: boolean;
                gapYears?: number | null;
                badge?: string | null;
              }>)
            : null;
          if (rawTl) {
            const droppedNames = new Set<string>();
            const cleanedTl = rawTl
              .map((row) => {
                const pby = { ...(row.papersByYear || {}) };
                const yKey = pby[String(Y)] ? String(Y) : (pby as Record<number, unknown>)[Y] ? String(Y) : '';
                const yPapers = yKey ? (pby[yKey] || []) : [];
                const validYPapers = yPapers.filter((p) => !isMisdatedPaperForYear(p, Y));
                if (yPapers.length > 0 && validYPapers.length === 0) {
                  droppedNames.add(row.name);
                  return null;
                }
                if (validYPapers.length !== yPapers.length && yKey) {
                  pby[yKey] = validYPapers;
                }
                return { ...row, papersByYear: pby };
              })
              .filter((r): r is NonNullable<typeof r> => Boolean(r));
            vd.activeYearTimelines = cleanedTl;
            nextCard.visualData = vd;

            // Scrub mis-dated items from card evidence & update headline/deck if they referenced a dropped collaborator or paper
            if (droppedNames.size > 0 && cleanedTl.length > 0) {
              if (Array.isArray(nextCard.evidence)) {
                nextCard.evidence = nextCard.evidence.filter(
                  (ev) => !isMisdatedPaperForYear({ title: ev.title, url: ev.url }, Y)
                );
              }
              const mentionsDropped = [...droppedNames].some(
                (dn) =>
                  nextCard.headline.toLowerCase().includes(dn.toLowerCase()) ||
                  nextCard.conciseBody.toLowerCase().includes(dn.toLowerCase())
              );
              const mentionsMisdatedTitle = /\(\s*(19\d{2}|20[0-2]\d)\s*\)|triviaqa/i.test(
                `${nextCard.headline} ${nextCard.conciseBody}`
              );
              if (mentionsDropped || mentionsMisdatedTitle) {
                const computeGap = (row: { years: number[]; gapYears?: number | null }) => {
                  const explicit = Number(row.gapYears || 0);
                  if (explicit >= 2) return explicit;
                  const prev = row.years.filter((yr) => yr < Y).sort((a, b) => b - a)[0];
                  return prev ? Y - prev : 0;
                };
                const leadRow =
                  cleanedTl.find((r) => computeGap(r) >= 2 || r.isReunion) || cleanedTl[0];
                const gap = computeGap(leadRow);
                const prevYr =
                  leadRow.years.filter((yr) => yr < Y).sort((a, b) => b - a)[0] || null;
                if (gap >= 2 && prevYr) {
                  nextCard.headline = `Back Together After ${gap} Years: Reunited with ${leadRow.name}`;
                  nextCard.conciseBody = `Your last joint paper before ${Y} was in ${prevYr} — and you collaborated again in ${Y}.`;
                } else {
                  const newCnt = cleanedTl.filter((r) => r.isNewInY).length;
                  const retCnt = cleanedTl.length - newCnt;
                  nextCard.headline = `${newCnt} new co-authors joined ${retCnt} returning partners in ${Y}.`;
                }
              }
            }
          }
        }
        return nextCard;
      });

    // Insert any hydrated trajectory & archive spreads (Sleeper, Evergreen, Breakout, Archive) right before Sunday Games / Back Cover
    if (hydration.extraTrajectoryCards && hydration.extraTrajectoryCards.length > 0) {
      const presentKinds = new Set(cleaned.map((c) => c.kind));
      const toInsert = hydration.extraTrajectoryCards.filter((c) => !presentKinds.has(c.kind));
      if (toInsert.length > 0) {
        let insertAt = cleaned.findIndex((c) => c.kind === 'research_games' || c.kind === 'recap');
        if (insertAt < 0) insertAt = cleaned.length;
        cleaned.splice(insertAt, 0, ...toInsert);
        for (let i = 0; i < cleaned.length; i++) {
          cleaned[i] = { ...cleaned[i], index: i };
        }
      }
    }

    // Keep Cover's `coverLines` synchronized with the actual inside pages & page numbers!
    const coverCard = cleaned[0];
    if (coverCard && coverCard.kind === 'year_overview') {
      const inside = cleaned.slice(1, cleaned.length - 1);
      const syncedCoverLines = inside.slice(0, 5).map((c) => ({
        pageNum: String(c.index + 1).padStart(2, '0'),
        section: String(c.eyebrow || '')
          .replace(/^\d{4}\s*·\s*/i, '')
          .replace(/SECRET SUPERFAN/gi, 'IN DIALOGUE')
          .trim(),
        tease: c.headline,
      }));
      coverCard.visualData = {
        ...(coverCard.visualData || {}),
        coverLines: syncedCoverLines,
      };
    }

    return { ...story, cards: cleaned };
  };

  // 1. Always attach Lexicon Wordle to `linguistic_dna` if missing or targeting a legacy coined term!
  const nextCards = story.cards.map((c) => {
    if (c.kind === 'linguistic_dna') {
      const vd = (c.visualData || {}) as Record<string, unknown>;
      const existingLw = vd.lexiconWordle as ResearchWordleGame | undefined;
      const isLegacyCoinedWordle = Boolean(
        existingLw && /^COINED/i.test(String(existingLw.categoryBadge || ''))
      );
      if (!existingLw || isLegacyCoinedWordle) {
        const lw = buildLexiconWordleFromVisualData(vd, Y, canonicalUrl);
        if (lw) {
          return { ...c, visualData: { ...vd, lexiconWordle: lw } };
        }
      }
    }
    return c;
  });

  // If an up-to-date Mini-only research_games card is already present WITH full untruncated clues, return cleanly
  const existingGamesCard = nextCards.find((c) => c.kind === 'research_games');
  const existingMini = (existingGamesCard?.visualData as { games?: ResearchGamesPayload } | undefined)?.games?.mini;
  const hasTruncatedMiniClues = Boolean(
    existingMini &&
      [...(existingMini.across || []), ...(existingMini.down || [])].some((cl) =>
        /[…]|\.\.\./.test(String(cl?.clue || ''))
      )
  );
  if (existingGamesCard && existingMini?.domainLabel && !hasTruncatedMiniClues) {
    return finalizeStoredCards(nextCards);
  }

  // 2. Reconstruct virtual researcher works, lexicon, and co-authors from verified cards
  const worksMap = new Map<string, Work>();
  const registerPaperRef = (p: CardBackPaperRef) => {
    if (!p || !p.id || worksMap.has(p.id)) return;
    worksMap.set(p.id, {
      id: p.id,
      providerIds: {},
      title: p.title,
      normalizedTitle: p.title.toLowerCase(),
      authors: Array.isArray(p.authors) ? p.authors : [],
      authorCountries: [],
      publicationYear: p.year ?? null,
      venue: p.venueOrSource || null,
      doi: null,
      abstract: null,
      topics: [],
      sourceLinks: p.url ? [{ provider: p.provider || 'semantic_scholar', url: p.url, label: 'Paper' }] : [],
      lifetimeCitations: null,
      isResearcherWork: p.role === 'researcher_work',
      deduplicatedFrom: [],
      matchConfidence: p.matchConfidence || 'primary',
    });
  };

  for (const c of nextCards) {
    for (const p of c.back?.papers || []) registerPaperRef(p);
  }

  const lexiconVd = (nextCards.find((c) => c.kind === 'linguistic_dna')?.visualData || {}) as Record<string, unknown>;
  const collabVd = (nextCards.find((c) => c.kind === 'reunion' || c.kind === 'new_collaboration')?.visualData || {}) as Record<string, unknown>;

  const rawActiveTimelines = Array.isArray(collabVd.activeYearTimelines)
    ? (collabVd.activeYearTimelines as ComputedMetricsBundle['activeYearTimelines'])
    : Array.isArray(collabVd.careerCoauthorTimelines)
      ? (collabVd.careerCoauthorTimelines as ComputedMetricsBundle['activeYearTimelines'])
      : [];

  let synthIdx = 1;
  for (const row of rawActiveTimelines) {
    const papers =
      row.papersByYear?.[Y] ||
      (row.papersByYear as Record<string, Array<{ title: string; url: string; venue?: string | null }>>)?.[String(Y)] ||
      [];
    for (const p of papers) {
      if (![...worksMap.values()].some((w) => w.title === p.title)) {
        const id = `rw_stored_${synthIdx++}`;
        worksMap.set(id, {
          id,
          providerIds: {},
          title: p.title,
          normalizedTitle: p.title.toLowerCase(),
          authors: [story.researcher.name, row.name],
          authorCountries: [],
          publicationYear: Y,
          venue: p.venue || null,
          doi: null,
          abstract: null,
          topics: [],
          sourceLinks: p.url ? [{ provider: 'semantic_scholar', url: p.url, label: 'Paper' }] : [],
          lifetimeCitations: null,
          isResearcherWork: true,
          deduplicatedFrom: [],
          matchConfidence: 'primary',
        });
      }
    }
  }

  const rawCoined = Array.isArray(lexiconVd.coinedNames)
    ? (lexiconVd.coinedNames as Array<string | { name: string; title?: string; url?: string }>).map((item, idx) =>
        typeof item === 'string'
          ? { name: item, workId: `rw_coined_${idx}`, title: item, url: canonicalUrl }
          : { name: item.name, workId: `rw_coined_${idx}`, title: item.title || item.name, url: item.url || canonicalUrl }
      )
    : [];

  for (const c of rawCoined) {
    if (c.title && ![...worksMap.values()].some((w) => w.title === c.title)) {
      worksMap.set(c.workId, {
        id: c.workId,
        providerIds: {},
        title: c.title,
        normalizedTitle: c.title.toLowerCase(),
        authors: [story.researcher.name],
        authorCountries: [],
        publicationYear: Y,
        venue: null,
        doi: null,
        abstract: null,
        topics: [],
        sourceLinks: c.url ? [{ provider: 'semantic_scholar', url: c.url, label: 'Paper' }] : [],
        lifetimeCitations: null,
        isResearcherWork: true,
        deduplicatedFrom: [],
        matchConfidence: 'primary',
      });
    }
  }

  const rawPetWords = Array.isArray(lexiconVd.petWords)
    ? (lexiconVd.petWords as Array<{ word: string; count: number; overIndexMultiple?: number; paperRefs?: Array<{ title: string; url: string }> }>).map((p) => ({
        word: p.word,
        count: p.count || 2,
        workIds: [],
        overIndexMultiple: p.overIndexMultiple,
        paperRefs: p.paperRefs || [],
      }))
    : [];

  const allWorks = [...worksMap.values()];
  const publishedWorksInY = allWorks.filter((w) => w.isResearcherWork && w.publicationYear === Y);

  const virtualDataset: NormalizedDataset = {
    researcher: story.researcher,
    targetYear: Y,
    isCurrentYear: story.isCurrentYear,
    retrievalCutoff: story.retrievalCutoff,
    works: allWorks,
    citationEdges: [],
    evidences: [],
    excludedUnknownYearCitations: story.coverage?.excludedUnknownYearCitations || 0,
    paginationTruncated: Boolean(story.coverage?.paginationTruncated),
    inspectedPapersCount: story.coverage?.inspectedPapers || allWorks.length,
    totalProfilePapersCount: story.coverage?.totalProfilePapers || allWorks.length,
    coverageWarnings: story.coverage?.warnings || [],
    dataSources: story.dataSources || [],
  };

  const virtualBundle: ComputedMetricsBundle = {
    metrics: new Map(),
    metricsList: [],
    qualifyingEdgesInY: [],
    citationLinksCountY: 0,
    distinctCitingPapersCountY: 0,
    selfCitationLinksCountY: 0,
    profileAnnualGraphTotalY: null,
    publishedWorksInY,
    earlierPublishedWorks: allWorks.filter((w) => w.isResearcherWork && w.publicationYear !== Y),
    paperStatsByWorkId: new Map(),
    biggestHit: null,
    breakoutCandidate: null,
    sleeperHitCandidate: null,
    evergreenCandidate: null,
    backCatalogStat: null,
    onYourDeskStat: null,
    standingOnShouldersStat: null,
    coCitationPairs: [],
    newCollaborators: [],
    reunionCollaborators: [],
    careerCoauthorTimelines: rawActiveTimelines,
    activeYearTimelines: rawActiveTimelines,
    yearlyCollabMix: [],
    newCollaboratorChips: [],
    yearlyPubSeries: [],
    topExternalInstitutions: [],
    countryStats: [],
    cityStats: [],
    farthestLabStat: null,
    secretSuperfanStat: null,
    unexpectedRoomStat: null,
    immortalDeepCutStat: null,
    eraShiftStat: null,
    linguisticDnaStat:
      rawCoined.length > 0 || rawPetWords.length > 0
        ? {
            coinedNames: rawCoined,
            petWords: rawPetWords,
            shortestTitleWork: null,
            longestTitleWork: null,
          }
        : null,
    researchCrewStat: null,
    topicShiftStat: null,
    titlePersonalityStat: null,
    evidencesGenerated: [],
  };

  const cand = buildResearchGamesCandidate(virtualDataset, virtualBundle);
  if (!cand) return finalizeStoredCards(nextCards);

  const filtered = nextCards.filter((c) => c.kind !== 'research_games');
  const insertIdx =
    filtered[filtered.length - 1]?.kind === 'recap' ? filtered.length - 1 : filtered.length;

  const papers: CardBackPaperRef[] = allWorks
    .filter((w) => w.isResearcherWork)
    .slice(0, 6)
    .map((w) => ({
      id: w.id,
      role: 'researcher_work',
      title: w.title,
      authors: w.authors,
      year: w.publicationYear,
      venueOrSource: w.venue,
      url: w.sourceLinks[0]?.url || canonicalUrl,
      provider: story.isDemo ? 'demo_fixture' : 'semantic_scholar',
      matchConfidence: w.matchConfidence,
    }));

  const gamesCard: Card = {
    id: `card_${insertIdx + 1}_research_games`,
    index: insertIdx,
    kind: 'research_games',
    layout: 'theme_group',
    themePalette: 'gold',
    eyebrow: cand.eyebrow,
    headline: cand.headline,
    conciseBody: cand.conciseBody,
    highlightStat: cand.highlightStat,
    quoteBlock: null,
    interactiveQuiz: null,
    visualData: cand.visualData,
    recommendedDurationSec: 12,
    referencedWorkIds: cand.referencedWorkIds,
    referencedMetricIds: [],
    evidenceIds: [],
    back: {
      summary: cand.eligibility.rationale,
      calculationAndMethod: cand.methodologyNote,
      sourceProviders:
        story.dataSources
          ?.filter((d) => d.status === 'used' || d.status === 'partial')
          .map((d) => d.provider) || ['Semantic Scholar'],
      retrievedAt: story.retrievalCutoff,
      coverageLimitations: story.coverage?.warnings || [],
      selfCitationPolicy: 'Self-citations are included by default.',
      attribution: story.attribution?.notice || 'Data powered by Semantic Scholar.',
      metrics: [],
      papers,
      passages: [],
    },
  };

  filtered.splice(insertIdx, 0, gamesCard);
  return finalizeStoredCards(filtered);
}
