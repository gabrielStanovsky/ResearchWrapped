import type {
  CitationEdge,
  CitationIntentLabel,
  Evidence,
  MatchConfidence,
  SourceRecord,
  Work,
} from '../types.ts';

const PREPRINT_PATTERN = /\b(arxiv|biorxiv|medrxiv|chemrxiv|ssrn|preprint|corr|techrxiv|underline science)\b/i;
const PART_MARKER_REGEX = /\b(part|vol|volume|section|chapter|paper)\s+(i{1,3}|iv|v|vi{0,3}|\d+|[a-c])\b/gi;

export function normalizeDoi(rawDoi: string | null | undefined): string | null {
  if (!rawDoi) return null;
  const cleaned = rawDoi
    .trim()
    .replace(/^https?:\/\/(dx\.)?doi\.org\//i, '')
    .replace(/^doi:\s*/i, '')
    .replace(/[.,;)]+$/, '')
    .toLowerCase();
  return /^10\.\d{4,9}\/\S+$/.test(cleaned) ? cleaned : null;
}

/**
 * Extracts a canonical versionless arXiv ID (e.g. `2502.12964` or `cs/0601001`) from
 * `arxivId`, arXiv DOIs (`10.48550/arxiv.2502.12964`), venue strings (`arXiv:2502.12964`),
 * or arXiv URLs so renamed preprints and camera-ready conference papers merge reliably.
 */
export function extractCanonicalArxivId(input: {
  arxivId?: string | null;
  doi?: string | null;
  venue?: string | null;
  url?: string | null;
}): string | null {
  const fromStr = (raw: string | null | undefined): string | null => {
    if (!raw) return null;
    const s = raw.trim();
    if (!s) return null;
    // Bare arXiv ID (e.g. "2502.12964" or "2502.12964v2")
    const bare = s.match(/^(?:arxiv:\s*)?(\d{4}\.\d{4,5})(?:v\d+)?$/i);
    if (bare) return bare[1].toLowerCase();
    // Embedded in DOI, venue, or URL (e.g. "10.48550/arxiv.2502.12964", "arXiv:2502.12964", "arxiv.org/abs/2502.12964")
    const embedded = s.match(
      /(?:10\.48550\/arxiv\.|arxiv\.org\/(?:abs|pdf)\/|arxiv[:/\s]+)(\d{4}\.\d{4,5})(?:v\d+)?\b/i
    );
    if (embedded) return embedded[1].toLowerCase();
    // Legacy pre-2007 arXiv IDs (e.g. "cs/0601001")
    const legacy = s.match(
      /(?:^|10\.48550\/arxiv\.|arxiv\.org\/(?:abs|pdf)\/|arxiv[:/\s]+)([a-z-]+(?:\.[a-z-]+)?\/\d{7})(?:v\d+)?\b/i
    );
    if (legacy) return legacy[1].toLowerCase();
    return null;
  };
  return fromStr(input.arxivId) || fromStr(input.doi) || fromStr(input.venue) || fromStr(input.url);
}

export function normalizeTitle(title: string): string {
  return (title || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    // Strip Google Scholar trailing parenthetical year stubs like "... (2017)" so duplicates merge cleanly
    .replace(/\s*\((?:19|20)\d{2}[a-z]?\)\s*$/i, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Stricter canonicalization used ONLY for deduplication matching:
 * strips OCR arXiv margin stamps ("D B ] 7 O ct 2 01 9 ..."), trailing qualifier tags
 * ("(Invited Talk)", "(Extended Abstract)"), and apostrophes ("Y’all" === "Yall").
 */
export function normalizeTitleForDedupe(title: string): string {
  return (title || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    // Strip leading arXiv PDF side-margin OCR stamps like "D B ] 7 O ct 2 01 9 Weight Annotation..."
    .replace(/^(?:[A-Za-z]\s+){1,4}\]\s*(?:[0-9A-Za-z]\s*){4,18}?(?=[A-Z][a-z]{2,})/, '')
    .replace(/\s*\((?:invited talk|extended abstract|short paper|demo|poster|preprint|arxiv|abstract|workshop|tutorial|full version|revised|(?:19|20)\d{2}[a-z]?)\)\s*$/gi, '')
    .replace(/[\u2018\u2019\u2032'`]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractTitleYears(title: string): string[] {
  const matches = [...(title || '').matchAll(/\b((?:19|20)\d{2})\b/g)];
  return [...new Set(matches.map((m) => m[1]))].sort();
}

function boundedEditDistance(a: string, b: string, maxDist = 2): number {
  if (Math.abs(a.length - b.length) > maxDist) return maxDist + 1;
  const m = a.length;
  const n = b.length;
  let prev = new Array<number>(n + 1);
  let curr = new Array<number>(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    let rowMin = curr[0];
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      if (curr[j] < rowMin) rowMin = curr[j];
    }
    if (rowMin > maxDist) return maxDist + 1;
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[n];
}

export function extractPartMarkers(title: string): string[] {
  const matches = [...(title || '').toLowerCase().matchAll(PART_MARKER_REGEX)];
  return matches.map((m) => `${m[1]}_${m[2]}`);
}

export function extractAuthorLastNames(authors: string[]): Set<string> {
  const out = new Set<string>();
  for (const raw of authors) {
    const cleaned = raw
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^A-Za-z\s-]/g, ' ')
      .trim()
      .toLowerCase();
    if (!cleaned) continue;
    const parts = cleaned.split(/\s+/).filter(Boolean);
    if (parts.length > 0) {
      // Handle both "J Smith" -> "smith" and "Smith, J" -> "smith"
      const last = parts[parts.length - 1].length > 1 ? parts[parts.length - 1] : parts[0];
      if (last && last.length > 1) {
        out.add(last);
      }
    }
  }
  return out;
}

export function hasAuthorOverlap(authorsA: string[], authorsB: string[]): boolean {
  if (authorsA.length === 0 || authorsB.length === 0) return false;
  const setA = extractAuthorLastNames(authorsA);
  const setB = extractAuthorLastNames(authorsB);
  for (const name of setA) {
    if (setB.has(name)) return true;
  }
  return false;
}

export function isPreprintVenue(venueOrUrl: string | null | undefined): boolean {
  if (!venueOrUrl) return false;
  return PREPRINT_PATTERN.test(venueOrUrl);
}

export function evaluateWorkMatch(
  a: {
    title: string;
    authors: string[];
    publicationYear: number | null;
    doi?: string | null;
    arxivId?: string | null;
    corpusId?: string | null;
    semanticScholarId?: string | null;
    venue?: string | null;
    url?: string | null;
  },
  b: {
    title: string;
    authors: string[];
    publicationYear: number | null;
    doi?: string | null;
    arxivId?: string | null;
    corpusId?: string | null;
    semanticScholarId?: string | null;
    venue?: string | null;
    url?: string | null;
  }
): { matches: boolean; confidence: MatchConfidence } {
  if (a.semanticScholarId && b.semanticScholarId && a.semanticScholarId === b.semanticScholarId) {
    return { matches: true, confidence: 'exact_s2_id' };
  }
  if (a.corpusId && b.corpusId && a.corpusId === b.corpusId) {
    return { matches: true, confidence: 'exact_s2_id' };
  }

  // Extract canonical versionless arXiv ID from arxivId, arXiv DOIs (10.48550/arxiv.*), venue, or URL
  const arxA = extractCanonicalArxivId(a);
  const arxB = extractCanonicalArxivId(b);
  if (arxA && arxB && arxA === arxB) {
    return { matches: true, confidence: 'exact_doi' };
  }

  const doiA = normalizeDoi(a.doi);
  const doiB = normalizeDoi(b.doi);

  if (doiA && doiB) {
    if (doiA === doiB) {
      return { matches: true, confidence: 'exact_doi' };
    }
    // Different DOIs, unless one is an arXiv DOI (10.48550/arxiv...) and the other is the published venue DOI
    const isArxivDoiA = doiA.startsWith('10.48550/arxiv');
    const isArxivDoiB = doiB.startsWith('10.48550/arxiv');
    if (!isArxivDoiA && !isArxivDoiB) {
      return { matches: false, confidence: 'uncertain' };
    }
  }

  // Check part markers first: never merge "Paper Part I" and "Paper Part II"
  const partsA = extractPartMarkers(a.title);
  const partsB = extractPartMarkers(b.title);
  if (partsA.length > 0 || partsB.length > 0) {
    if (partsA.join('|') !== partsB.join('|')) {
      return { matches: false, confidence: 'uncertain' };
    }
  }

  // Never merge annual/edition reports with conflicting 4-digit years in their titles (e.g. "2022 Report" vs "2023 Report")
  const titleYrsA = extractTitleYears(a.title);
  const titleYrsB = extractTitleYears(b.title);
  if (titleYrsA.length > 0 && titleYrsB.length > 0 && titleYrsA.join('|') !== titleYrsB.join('|')) {
    return { matches: false, confidence: 'uncertain' };
  }

  const normA = normalizeTitle(a.title);
  const normB = normalizeTitle(b.title);
  const dedupeA = normalizeTitleForDedupe(a.title);
  const dedupeB = normalizeTitleForDedupe(b.title);
  if (!normA || !normB || !dedupeA || !dedupeB) {
    return { matches: false, confidence: 'uncertain' };
  }

  const compactA = dedupeA.replace(/\s+/g, '');
  const compactB = dedupeB.replace(/\s+/g, '');

  let titlesMatch = normA === normB || dedupeA === dedupeB || (compactA.length >= 12 && compactA === compactB);

  // Catch 1–2 char OCR typos / transpositions (e.g. "Spanenrs" vs "Spanners", "Possibile" vs "Possible")
  if (!titlesMatch && compactA.length >= 18 && compactB.length >= 18) {
    if (boundedEditDistance(compactA, compactB, 2) <= 2) {
      titlesMatch = true;
    }
  }

  if (!titlesMatch && a.title.includes(':') && b.title.includes(':')) {
    const prefixA = normalizeTitleForDedupe(a.title.split(':')[0]);
    const prefixB = normalizeTitleForDedupe(b.title.split(':')[0]);
    if (prefixA.length >= 12 && prefixA === prefixB) {
      const wordsA = new Set(dedupeA.split(' ').filter((w) => w.length > 2));
      const wordsB = new Set(dedupeB.split(' ').filter((w) => w.length > 2));
      let shared = 0;
      for (const w of wordsA) {
        if (wordsB.has(w)) shared++;
      }
      const union = new Set([...wordsA, ...wordsB]).size || 1;
      if (shared / union >= 0.6) {
        titlesMatch = true;
      }
    }
  }

  if (!titlesMatch) {
    return { matches: false, confidence: 'uncertain' };
  }

  const authorOverlap = hasAuthorOverlap(a.authors, b.authors);
  const eitherPreprint =
    isPreprintVenue(a.venue) ||
    isPreprintVenue(b.venue) ||
    Boolean(doiA?.startsWith('10.48550/arxiv')) ||
    Boolean(doiB?.startsWith('10.48550/arxiv')) ||
    !a.venue ||
    !b.venue;
  const maxYearDiff = eitherPreprint ? 2 : 1;

  if (a.publicationYear !== null && b.publicationYear !== null) {
    const yearDiff = Math.abs(a.publicationYear - b.publicationYear);
    if (yearDiff <= maxYearDiff && authorOverlap) {
      return { matches: true, confidence: 'title_author_year' };
    }
    if (yearDiff === 0 && (a.authors.length === 0 || b.authors.length === 0)) {
      return { matches: true, confidence: 'uncertain' };
    }
    return { matches: false, confidence: 'uncertain' };
  }

  // One year is missing, exact title + author overlap -> uncertain match
  if (authorOverlap) {
    return { matches: true, confidence: 'uncertain' };
  }

  return { matches: false, confidence: 'uncertain' };
}

export function deduplicateSourceRecordsToWorks(
  records: SourceRecord[],
  isResearcherWork: boolean
): Work[] {
  const works: Work[] = [];
  const byS2Id = new Map<string, Work>();
  const byCorpusId = new Map<string, Work>();
  const byArxivId = new Map<string, Work>();
  const byDoi = new Map<string, Work>();
  const byNormTitle = new Map<string, Work[]>();
  const byDedupeTitle = new Map<string, Work[]>();
  const byCompactTitle = new Map<string, Work[]>();
  const byTitlePrefix = new Map<string, Work[]>();

  const addBucket = (map: Map<string, Work[]>, key: string, w: Work) => {
    if (!key) return;
    let arr = map.get(key);
    if (!arr) {
      arr = [];
      map.set(key, arr);
    }
    if (!arr.includes(w)) arr.push(w);
  };

  function indexWork(w: Work): void {
    if (w.providerIds.semanticScholarId) byS2Id.set(w.providerIds.semanticScholarId, w);
    if (w.providerIds.corpusId) byCorpusId.set(w.providerIds.corpusId, w);
    const canonArx = extractCanonicalArxivId({
      arxivId: w.arxivId || w.providerIds.arxivId,
      doi: w.doi,
      venue: w.venue,
      url: w.sourceLinks[0]?.url,
    });
    if (canonArx) byArxivId.set(canonArx, w);
    if (w.doi) byDoi.set(w.doi, w);
    if (w.normalizedTitle) addBucket(byNormTitle, w.normalizedTitle, w);
    const dedupeT = normalizeTitleForDedupe(w.title);
    if (dedupeT) {
      addBucket(byDedupeTitle, dedupeT, w);
      const compactT = dedupeT.replace(/\s+/g, '');
      if (compactT.length >= 12) addBucket(byCompactTitle, compactT, w);
    }
    if (w.title.includes(':')) {
      const prefix = normalizeTitleForDedupe(w.title.split(':')[0]);
      if (prefix.length >= 12) addBucket(byTitlePrefix, prefix, w);
    }
    // Also keep every merged duplicate's arXiv ID & title indexed so 3-way merges chain cleanly!
    for (const src of w.deduplicatedFrom || []) {
      const srcArx = extractCanonicalArxivId(src);
      if (srcArx) byArxivId.set(srcArx, w);
      const srcDoi = normalizeDoi(src.doi);
      if (srcDoi) byDoi.set(srcDoi, w);
      const srcDedupe = normalizeTitleForDedupe(src.title);
      if (srcDedupe) {
        addBucket(byDedupeTitle, srcDedupe, w);
        const srcCompact = srcDedupe.replace(/\s+/g, '');
        if (srcCompact.length >= 12) addBucket(byCompactTitle, srcCompact, w);
      }
    }
  }

  // For a researcher's own bibliography, process peer-reviewed / ID-bearing records before
  // preprints and null-venue OCR stubs so 3-way chains (EMNLP <- arXiv <- OCR stub) always collapse cleanly.
  const orderedRecords = isResearcherWork
    ? [...records].sort((a, b) => {
        const rank = (r: SourceRecord): number => {
          const d = normalizeDoi(r.doi);
          const isNonCanon =
            r.isPreprint || !r.venue || isPreprintVenue(r.venue) || Boolean(d?.startsWith('10.48550/arxiv'));
          if (!isNonCanon) return 0;
          if (extractCanonicalArxivId(r) || d) return 1;
          return 2;
        };
        return rank(a) - rank(b);
      })
    : records;

  for (const rec of orderedRecords) {
    const cleanDoi = normalizeDoi(rec.doi);
    const recArxivId = extractCanonicalArxivId(rec);
    const normRecTitle = normalizeTitle(rec.title);
    const dedupeRecTitle = normalizeTitleForDedupe(rec.title);
    const compactRecTitle = dedupeRecTitle.replace(/\s+/g, '');
    let matchedWork: Work | null = null;
    let matchedConfidence: MatchConfidence = 'primary';

    // Gather candidate existing works via O(1) index buckets instead of O(N) full scan
    const candidateSet = new Set<Work>();
    if (rec.provider === 'semantic_scholar' && rec.providerWorkId) {
      const hit = byS2Id.get(rec.providerWorkId);
      if (hit) candidateSet.add(hit);
    }
    if (rec.corpusId) {
      const hit = byCorpusId.get(rec.corpusId);
      if (hit) candidateSet.add(hit);
    }
    if (recArxivId) {
      const hit = byArxivId.get(recArxivId);
      if (hit) candidateSet.add(hit);
    }
    if (cleanDoi) {
      const hit = byDoi.get(cleanDoi);
      if (hit) candidateSet.add(hit);
    }
    if (normRecTitle) {
      for (const h of byNormTitle.get(normRecTitle) || []) candidateSet.add(h);
    }
    if (dedupeRecTitle) {
      for (const h of byDedupeTitle.get(dedupeRecTitle) || []) candidateSet.add(h);
    }
    if (compactRecTitle.length >= 12) {
      for (const h of byCompactTitle.get(compactRecTitle) || []) candidateSet.add(h);
    }
    if (rec.title.includes(':')) {
      const prefix = normalizeTitleForDedupe(rec.title.split(':')[0]);
      if (prefix.length >= 12) {
        for (const h of byTitlePrefix.get(prefix) || []) candidateSet.add(h);
      }
    }

    // For a researcher's own bibliography (typically <= 300 papers), also check close-length
    // same/adjacent-year works (including their merged aliases) to catch 1–2 char OCR typos like "Spanenrs" vs "Spanners"
    if (isResearcherWork && candidateSet.size === 0 && compactRecTitle.length >= 18 && works.length <= 500) {
      for (const w of works) {
        if (
          rec.publicationYear !== null &&
          w.publicationYear !== null &&
          Math.abs(rec.publicationYear - w.publicationYear) > 2
        ) {
          continue;
        }
        const aliasTitles = [w.title, ...(w.deduplicatedFrom || []).map((s) => s.title)];
        if (
          aliasTitles.some((t) => {
            const wCompact = normalizeTitleForDedupe(t).replace(/\s+/g, '');
            return Math.abs(wCompact.length - compactRecTitle.length) <= 2;
          })
        ) {
          candidateSet.add(w);
        }
      }
    }

    for (const existing of candidateSet) {
      const titlesToCompare = [
        existing.title,
        ...(existing.deduplicatedFrom || []).map((s) => s.title).filter((t) => t !== existing.title),
      ];
      let bestCheck: { matches: boolean; confidence: MatchConfidence } = {
        matches: false,
        confidence: 'uncertain',
      };
      for (const existingTitle of titlesToCompare) {
        const check = evaluateWorkMatch(
          {
            title: existingTitle,
            authors: existing.authors,
            publicationYear: existing.publicationYear,
            doi: existing.doi,
            arxivId: existing.arxivId || existing.providerIds.arxivId,
            corpusId: existing.providerIds.corpusId,
            semanticScholarId: existing.providerIds.semanticScholarId,
            venue: existing.venue,
            url: existing.sourceLinks[0]?.url,
          },
          {
            title: rec.title,
            authors: rec.authors,
            publicationYear: rec.publicationYear,
            doi: cleanDoi,
            arxivId: recArxivId,
            corpusId: rec.corpusId,
            semanticScholarId:
              rec.provider === 'semantic_scholar' ? rec.providerWorkId : undefined,
            venue: rec.venue,
            url: rec.url,
          }
        );
        if (check.matches && check.confidence !== 'uncertain') {
          bestCheck = check;
          break;
        }
      }
      if (bestCheck.matches && bestCheck.confidence !== 'uncertain') {
        matchedWork = existing;
        matchedConfidence = bestCheck.confidence;
        break;
      }
    }

    if (matchedWork) {
      matchedWork.deduplicatedFrom.push(rec);
      // Prefer peer-reviewed published venue over arXiv/preprint/null-venue stub as canonical!
      const existingIsNonCanonical =
        !matchedWork.venue ||
        isPreprintVenue(matchedWork.venue) ||
        Boolean(matchedWork.doi?.startsWith('10.48550/arxiv'));
      const recIsNonCanonical =
        rec.isPreprint ||
        !rec.venue ||
        isPreprintVenue(rec.venue) ||
        Boolean(cleanDoi?.startsWith('10.48550/arxiv'));
      const promoteRecAsCanonical =
        (existingIsNonCanonical && !recIsNonCanonical) ||
        (existingIsNonCanonical &&
          recIsNonCanonical &&
          Boolean(rec.abstract && !matchedWork.abstract));

      if (promoteRecAsCanonical) {
        matchedWork.title = rec.title;
        matchedWork.normalizedTitle = normalizeTitle(rec.title);
        if (rec.publicationYear !== null) matchedWork.publicationYear = rec.publicationYear;
        if (rec.venue) matchedWork.venue = rec.venue;
        if (cleanDoi && !cleanDoi.startsWith('10.48550/arxiv')) {
          matchedWork.doi = cleanDoi;
        }
      }
      if (!matchedWork.doi && cleanDoi) {
        matchedWork.doi = cleanDoi;
      }
      if (!matchedWork.arxivId && recArxivId) {
        matchedWork.arxivId = recArxivId;
        matchedWork.providerIds.arxivId = recArxivId;
      }
      if (!matchedWork.providerIds.semanticScholarId && rec.provider === 'semantic_scholar') {
        matchedWork.providerIds.semanticScholarId = rec.providerWorkId;
      }
      if (!matchedWork.providerIds.corpusId && rec.corpusId) {
        matchedWork.providerIds.corpusId = rec.corpusId;
      }
      if (!matchedWork.abstract && rec.abstract) {
        matchedWork.abstract = rec.abstract;
      }
      if (rec.topics && rec.topics.length > 0) {
        const mergedTopics = new Set<string>([...matchedWork.topics, ...rec.topics]);
        matchedWork.topics = [...mergedTopics];
      }
      if (rec.authorInstitutions && rec.authorInstitutions.length > 0) {
        const mergedInsts = new Set<string>([
          ...(matchedWork.authorInstitutions || []),
          ...rec.authorInstitutions,
        ]);
        matchedWork.authorInstitutions = [...mergedInsts];
      }
      if (rec.authorInstitutionsByCountry && Object.keys(rec.authorInstitutionsByCountry).length > 0) {
        const mergedByCountry: Record<string, string[]> = {
          ...(matchedWork.authorInstitutionsByCountry || {}),
        };
        for (const [country, names] of Object.entries(rec.authorInstitutionsByCountry)) {
          const existingList = mergedByCountry[country] || [];
          mergedByCountry[country] = [...new Set([...existingList, ...names])];
        }
        matchedWork.authorInstitutionsByCountry = mergedByCountry;
      }
      if (rec.authorCityLocations && rec.authorCityLocations.length > 0) {
        const existingCities = matchedWork.authorCityLocations || [];
        const seenKey = new Set(
          existingCities.map((c) => `${c.city.toLowerCase()}::${c.country.toLowerCase()}::${c.institution.toLowerCase()}`)
        );
        const mergedCities = [...existingCities];
        for (const loc of rec.authorCityLocations) {
          const k = `${loc.city.toLowerCase()}::${loc.country.toLowerCase()}::${loc.institution.toLowerCase()}`;
          if (!seenKey.has(k)) {
            seenKey.add(k);
            mergedCities.push(loc);
          }
        }
        matchedWork.authorCityLocations = mergedCities;
      }
      if (!matchedWork.publicationMonth && rec.publicationMonth) {
        matchedWork.publicationMonth = rec.publicationMonth;
      }
      if (!matchedWork.workType && rec.workType) {
        matchedWork.workType = rec.workType;
      }
      if (rec.authors.length > matchedWork.authors.length) {
        matchedWork.authors = rec.authors;
      }
      if (
        typeof rec.lifetimeCitations === 'number' &&
        (matchedWork.lifetimeCitations === null || rec.lifetimeCitations > matchedWork.lifetimeCitations)
      ) {
        matchedWork.lifetimeCitations = rec.lifetimeCitations;
      }
      if (
        typeof rec.influentialCitations === 'number' &&
        (matchedWork.influentialCitations == null ||
          rec.influentialCitations > matchedWork.influentialCitations)
      ) {
        matchedWork.influentialCitations = rec.influentialCitations;
      }
      if (rec.url && !matchedWork.sourceLinks.some((l) => l.url === rec.url)) {
        const providerLabel =
          rec.provider === 'semantic_scholar'
            ? 'Semantic Scholar'
            : rec.provider === 'google_scholar'
              ? 'Google Scholar'
              : rec.provider;
        const linkEntry = {
          provider: rec.provider,
          url: rec.url,
          label: recIsNonCanonical ? `${providerLabel} (Preprint)` : providerLabel,
        };
        if (promoteRecAsCanonical) {
          matchedWork.sourceLinks.unshift(linkEntry);
        } else {
          matchedWork.sourceLinks.push(linkEntry);
        }
      }
      matchedWork.matchConfidence = matchedConfidence;
      indexWork(matchedWork);
    } else {
      const idPrefix = isResearcherWork ? 'rw' : 'cw';
      const workId = `${idPrefix}_${works.length + 1}_${normalizeTitle(rec.title)
        .slice(0, 24)
        .replace(/\s+/g, '_')}`;
      const providerLabel =
        rec.provider === 'semantic_scholar'
          ? 'Semantic Scholar'
          : rec.provider === 'google_scholar'
            ? 'Google Scholar'
            : rec.provider;
      const newWork: Work = {
        id: workId,
        providerIds: {
          semanticScholarId: rec.provider === 'semantic_scholar' ? rec.providerWorkId : undefined,
          corpusId: rec.corpusId || undefined,
          arxivId: recArxivId || undefined,
          scholarCitationId: rec.provider === 'google_scholar' ? rec.providerWorkId : undefined,
          scholarCitesId: rec.citesId || undefined,
        },
        title: rec.title,
        normalizedTitle: normRecTitle,
        authors: rec.authors,
        authorCountries: [],
        authorInstitutions: rec.authorInstitutions ? [...new Set(rec.authorInstitutions)] : [],
        authorInstitutionsByCountry: rec.authorInstitutionsByCountry
          ? Object.fromEntries(
              Object.entries(rec.authorInstitutionsByCountry).map(([k, v]) => [k, [...new Set(v)]])
            )
          : undefined,
        authorCityLocations:
          rec.authorCityLocations && rec.authorCityLocations.length > 0
            ? [...rec.authorCityLocations]
            : undefined,
        publicationYear: rec.publicationYear,
        publicationMonth: rec.publicationMonth ?? null,
        workType: rec.workType ?? null,
        venue: rec.venue || null,
        doi: cleanDoi,
        arxivId: recArxivId || null,
        abstract: rec.abstract || null,
        topics: rec.topics ? [...new Set(rec.topics)] : [],
        sourceLinks: rec.url
          ? [
              {
                provider: rec.provider,
                url: rec.url,
                label: providerLabel,
              },
            ]
          : [],
        lifetimeCitations: rec.lifetimeCitations ?? null,
        influentialCitations: rec.influentialCitations ?? null,
        isResearcherWork,
        deduplicatedFrom: [rec],
        matchConfidence: 'primary',
      };
      works.push(newWork);
      indexWork(newWork);
    }
  }

  return works;
}

export function isSelfCitationEdge(researcherName: string, researcherWorkAuthors: string[], citingAuthors: string[]): boolean {
  const researcherLastNames = extractAuthorLastNames([researcherName]);
  const citingLastNames = extractAuthorLastNames(citingAuthors);
  for (const rLast of researcherLastNames) {
    if (citingLastNames.has(rLast)) return true;
  }
  return false;
}

export function classifyCitationPassageIntent(passage: string | null | undefined): CitationIntentLabel {
  if (!passage || passage.trim().length < 20) return null;
  const text = passage.toLowerCase();
  // Concrete adoption / implementation / extension verbs with first-person or direct construction
  if (
    /\b(we (directly )?(use|used|adapt|adapted|implement|implemented|adopt|adopted|incorporate|incorporated|deploy|deployed)|built (upon|on) .{0,40}(method|framework|architecture|model|pipeline|algorithm)|using the .{0,35}(pipeline|algorithm|encoder|layer|method|estimator|solver) (of|from|introduced by|proposed by))\b/i.test(
      text
    )
  ) {
    return 'adopted_method';
  }
  if (
    /\b(we (extend|extended|generalize|generalized|modify|modified|build on)|extending the .{0,35}(framework|model|bound|theorem|method))\b/i.test(
      text
    )
  ) {
    return 'extends';
  }
  if (
    /\b(we (evaluate on|train on|benchmark on|use the) .{0,35}(dataset|corpus|benchmark|codebase|library|package|toolkit)|downloaded from|open-source implementation of)\b/i.test(
      text
    )
  ) {
    return 'uses_dataset_or_code';
  }
  if (/\b(see also|for a review|discussed in|as noted by|similarly to|contrasts with|related work)\b/i.test(text)) {
    return 'discussed';
  }
  return 'discussed';
}

export function deduplicateCitationEdges(edges: CitationEdge[]): CitationEdge[] {
  const seenPairs = new Map<string, CitationEdge>();
  for (const edge of edges) {
    const pairKey = `${edge.citingWorkId}-->${edge.citedWorkId}`;
    if (!seenPairs.has(pairKey)) {
      seenPairs.set(pairKey, edge);
    }
  }
  return [...seenPairs.values()];
}

export function verifyExactPassageSubstring(
  quotedText: string | null | undefined,
  evidences: Evidence[]
): { valid: boolean; matchedEvidenceId?: string } {
  if (!quotedText) return { valid: true };
  const normalizedQuote = quotedText.trim().replace(/\s+/g, ' ');
  for (const ev of evidences) {
    if (!ev.exactPassage) continue;
    const normalizedSource = ev.exactPassage.trim().replace(/\s+/g, ' ');
    if (normalizedSource.includes(normalizedQuote)) {
      return { valid: true, matchedEvidenceId: ev.id };
    }
  }
  return { valid: false };
}
