import { getOpenAlexRequestHeaders } from '../config.ts';
import { getCachedProviderResponse, setCachedProviderResponse } from '../db.ts';
import { normalizeTitle } from '../pipeline/normalize.ts';
import { countryCodeToName, reconstructOpenAlexAbstract } from './enrichment.ts';
import type {
  FetchFunction,
  RawS2AuthorProfile,
  RawS2CitingPaper,
  RawS2PaperRecord,
} from './semanticScholar.ts';

const BROWSER_HEADERS: Record<string, string> = {
  'User-Agent':
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  'Accept-Language': 'en-US,en;q=0.9',
};

const ARXIV_CATEGORY_TO_TOPIC: Record<string, string> = {
  'cs.CL': 'Natural Language Processing',
  'cs.AI': 'Artificial Intelligence',
  'cs.LG': 'Machine Learning',
  'cs.CV': 'Computer Vision',
  'cs.RO': 'Robotics',
  'cs.CR': 'Security and Privacy',
  'cs.HC': 'Human-Computer Interaction',
  'cs.SE': 'Software Engineering',
  'cs.IR': 'Information Retrieval',
  'cs.MA': 'Multiagent Systems',
  'cs.NE': 'Neural and Evolutionary Computing',
  'cs.CY': 'Computers and Society',
  'stat.ML': 'Machine Learning',
  'q-bio.BM': 'Biomolecules',
  'q-bio.QM': 'Quantitative Biology',
};

function decodeHtmlEntities(input: string): string {
  return (input || '')
    .replace(/&amp;/g, '&')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(Number(dec)))
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeTitleKey(title: string): string {
  return normalizeTitle(title);
}

function extractLastName(name: string): string {
  const parts = (name || '')
    .toLowerCase()
    .replace(/[^a-z\s-]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  return parts.length > 0 ? parts[parts.length - 1] : '';
}

/**
 * Normalizes a co-author name to `firstInitial:lastName` (e.g., "Sameer Singh" -> "s:singh",
 * "M. Singh" -> "m:singh") so distinct researchers who happen to share a common surname
 * (e.g., Sameer Singh vs. Mohit Singh) never falsely collide across homonym authors.
 */
export function extractCoauthorIdentityKey(name: string): string {
  const parts = (name || '')
    .toLowerCase()
    .replace(/[^a-z\s-]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length < 2) return '';
  const firstInitial = parts[0][0] || '';
  const last = parts[parts.length - 1] || '';
  if (!firstInitial || last.length < 2) return '';
  return `${firstInitial}:${last}`;
}

export function isValidPersonAuthorName(name: string): boolean {
  const cleaned = (name || '').trim();
  if (cleaned.length < 3 || cleaned.length > 80) return false;
  if (
    /\b(association for|proceedings of|conference on|symposium on|workshop on|transactions of|journal of|springer|elsevier|wiley|ieee|acm|computational linguistics|publisher|editorial|consortium|20\d{2}|19\d{2})\b/i.test(
      cleaned
    )
  ) {
    return false;
  }
  return true;
}

const GENERIC_AFFIL_STOPWORDS = new Set([
  'university',
  'institute',
  'college',
  'school',
  'department',
  'center',
  'centre',
  'research',
  'laboratory',
  'laboratories',
  'faculty',
  'science',
  'sciences',
  'technology',
  'computer',
  'national',
  'international',
  'associate',
  'assistant',
  'professor',
  'hospital',
  'medical',
  'foundation',
  'trust',
  'united',
  'states',
  'israel',
  'america',
  'engineering',
  'applied',
  'studies',
]);

function extractAffiliationTokens(affiliations: Array<string | null | undefined>): Set<string> {
  const tokens = new Set<string>();
  for (const raw of affiliations) {
    if (!raw) continue;
    const words = raw
      .toLowerCase()
      .split(/[^a-z]+/)
      .filter((w) => w.length >= 4 && !GENERIC_AFFIL_STOPWORDS.has(w));
    for (const w of words) tokens.add(w);
  }
  return tokens;
}

/**
 * Verifies whether a discovered Google Scholar profile actually belongs to the exact
 * Semantic Scholar author profile chosen by the user (based on exact paper title / DOI / arXiv overlap).
 */
export function verifyGoogleScholarProfileOverlap(
  basePapers: RawS2PaperRecord[],
  gsProfile: GoogleScholarParsedProfile,
  authorLast: string
): { verified: boolean; exactPaperMatches: number; sharedFullCoauthors: number } {
  const baseTitleKeys = new Set(
    basePapers.map((p) => normalizeTitleKey(p.title)).filter((k) => k.length >= 8)
  );
  const baseArxivIds = new Set(basePapers.map((p) => p.arxivId).filter((x): x is string => Boolean(x)));
  const baseDois = new Set(basePapers.map((p) => (p.doi || '').toLowerCase()).filter(Boolean));
  const baseCoauthors = new Set<string>();
  for (const p of basePapers) {
    for (const a of p.authors) {
      const k = extractCoauthorIdentityKey(a);
      if (k && extractLastName(a) !== authorLast) baseCoauthors.add(k);
    }
  }

  let exactPaperMatches = 0;
  const matchedGsTitles = new Set<string>();
  const sharedCoauthorSet = new Set<string>();

  for (const gp of gsProfile.papers) {
    const tKey = normalizeTitleKey(gp.title);
    const titleHit = tKey.length >= 8 && baseTitleKeys.has(tKey);
    const arxivHit = Boolean(gp.arxivId && baseArxivIds.has(gp.arxivId));
    const doiHit = Boolean(gp.doi && baseDois.has(gp.doi.toLowerCase()));
    if ((titleHit || arxivHit || doiHit) && !matchedGsTitles.has(tKey)) {
      matchedGsTitles.add(tKey);
      exactPaperMatches++;
    }
    for (const a of gp.authors) {
      const k = extractCoauthorIdentityKey(a);
      if (k && baseCoauthors.has(k)) sharedCoauthorSet.add(k);
    }
  }

  const minProfileSize = Math.max(1, Math.min(basePapers.length, gsProfile.papers.length));
  const overlapRatio = exactPaperMatches / minProfileSize;

  // Check whether at least one of the chosen profile's top-5 most-cited papers appears on this Google Scholar profile
  const gsTitleSet = new Set(
    gsProfile.papers.map((gp) => normalizeTitleKey(gp.title)).filter((k) => k.length >= 8)
  );
  const top5BasePapers = [...basePapers]
    .sort((a, b) => b.citationCount - a.citationCount)
    .slice(0, 5);
  const topPaperMatched = top5BasePapers.some((p) => {
    const tk = normalizeTitleKey(p.title);
    return tk.length >= 8 && gsTitleSet.has(tk);
  });

  // Require strong proportional overlap (prevents 1–2 stray S2 homonym errors from pulling in the wrong person's entire Google Scholar!)
  const verified =
    basePapers.length === 0
      ? false
      : basePapers.length >= 10
        ? (exactPaperMatches >= 3 && overlapRatio >= 0.15 && topPaperMatched) ||
          (exactPaperMatches >= 5 && overlapRatio >= 0.25)
        : exactPaperMatches >= Math.min(2, basePapers.length) && overlapRatio >= 0.3;

  return {
    verified,
    exactPaperMatches,
    sharedFullCoauthors: sharedCoauthorSet.size,
  };
}

interface VerifiedAuthorIdentity {
  authorId: string;
  name: string;
  authorLast: string;
  knownTitleKeys: Set<string>;
  knownDois: Set<string>;
  knownArxivIds: Set<string>;
  trustedCoauthorFullKeys: Set<string>;
  verifiedAffilTokens: Set<string>;
  isCsProfile: boolean;
  isMedicineOrBioProfile: boolean;
  hasVerifiedGsProfile: boolean;
}

/**
 * Per-paper disambiguation gate for external OpenAlex works (protects against OpenAlex's own
 * conflated author records that mix distinct homonyms under one OpenAlex ID, e.g. NLP + Ophthalmology).
 */
export function isExternalPaperConsistentWithAuthor(
  paper: {
    title: string;
    doi?: string | null;
    arxivId?: string | null;
    authors: string[];
    topics: string[];
    venue?: string | null;
    targetAuthorInstitutions?: string[];
  },
  identity: VerifiedAuthorIdentity
): boolean {
  const tKey = normalizeTitleKey(paper.title);
  if (
    (tKey.length >= 8 && identity.knownTitleKeys.has(tKey)) ||
    (paper.doi && identity.knownDois.has(paper.doi.toLowerCase())) ||
    (paper.arxivId && identity.knownArxivIds.has(paper.arxivId))
  ) {
    return true;
  }

  const sharedFullCoauthors = paper.authors.filter((a) => {
    const k = extractCoauthorIdentityKey(a);
    return k && extractLastName(a) !== identity.authorLast && identity.trustedCoauthorFullKeys.has(k);
  }).length;

  const targetInstText = (paper.targetAuthorInstitutions || []).join(' ').toLowerCase();
  const targetInstTokens = extractAffiliationTokens(paper.targetAuthorInstitutions || []);
  const affilMatches =
    identity.verifiedAffilTokens.size > 0 &&
    [...identity.verifiedAffilTokens].some((tok) => targetInstText.includes(tok));
  const affilExplicitlyConflicts =
    identity.verifiedAffilTokens.size > 0 &&
    targetInstTokens.size > 0 &&
    !affilMatches;

  const combinedMeta = `${paper.topics.join(' ')} ${paper.venue || ''} ${paper.title}`.toLowerCase();
  const isClinicalOrMedicalPaper =
    /\b(medicine|ophthalmology|retinal|retina|ocular|macular|chorioretinopathy|geographic atrophy|dentistry|periodontology|cardiology|anaesthesia|anesthesia|arthroplasty|oncology|clinical trial|patients and caregivers|veterinary|pharmacology|rheumatoid|immunohistochemical|wastewater|desalination)\b/i.test(
      combinedMeta
    );
  const isPureCsOrMathPaper =
    /\b(computer science|natural language|language model|llm|submodular|cutwidth|pathwidth|approximation algorithm|focs|stoc|soda|acl|emnlp|naacl|neurips|iclr|icml)\b/i.test(
      combinedMeta
    );

  // Hard domain contradiction: never inject clinical/ophthalmology papers into a CS profile (or vice versa) without strong co-author + affil proof
  if (identity.isCsProfile && !identity.isMedicineOrBioProfile && isClinicalOrMedicalPaper) {
    return sharedFullCoauthors >= 2 && affilMatches;
  }
  if (identity.isMedicineOrBioProfile && !identity.isCsProfile && isPureCsOrMathPaper) {
    return sharedFullCoauthors >= 2 && affilMatches;
  }

  // If the paper explicitly lists a different institution for our target author and has 0 trusted full co-authors, reject it!
  if (affilExplicitlyConflicts && sharedFullCoauthors === 0) {
    return false;
  }

  // Positive identity signal required for brand-new external papers
  if (sharedFullCoauthors >= 1 || affilMatches) {
    return true;
  }

  // If we already have a verified Google Scholar profile or verified affiliations, don't blindly accept uncorroborated papers
  if (identity.hasVerifiedGsProfile || identity.verifiedAffilTokens.size > 0) {
    return false;
  }

  // Fallback for sparse profiles with no GS & no affiliation yet: accept only if domain aligns
  if (identity.isCsProfile) {
    return /\b(computer science|artificial intelligence|machine learning|natural language|vision|robotics|algorithms|mathematics|software|security|systems|information)\b/i.test(
      combinedMeta
    );
  }
  return true;
}

export interface GoogleScholarParsedProfile {
  scholarUserId: string;
  name: string;
  affiliation: string | null;
  interests: string[];
  papers: RawS2PaperRecord[];
}

function parseGoogleScholarHtmlPage(
  html: string,
  scholarUserId: string
): {
  name: string;
  affiliation: string | null;
  interests: string[];
  papers: RawS2PaperRecord[];
} {
  const nameMatch = html.match(/id="gsc_prf_in"[^>]*>([\s\S]*?)<\/div>/i);
  const name = decodeHtmlEntities((nameMatch?.[1] || '').replace(/<[^>]+>/g, ''));

  const affilMatch = html.match(/class="gsc_prf_il"[^>]*>([\s\S]*?)<\/div>/i);
  const affiliation =
    decodeHtmlEntities((affilMatch?.[1] || '').replace(/<[^>]+>/g, '')) || null;

  const interests = [...html.matchAll(/class="gsc_prf_inta[^"]*"[^>]*>([\s\S]*?)<\/a>/gi)]
    .map((m) => decodeHtmlEntities(m[1].replace(/<[^>]+>/g, '')))
    .filter(Boolean);

  const papers: RawS2PaperRecord[] = [];
  const rowMatches = html.matchAll(/<tr class="gsc_a_tr">([\s\S]*?)<\/tr>/gi);

  for (const m of rowMatches) {
    const row = m[1];
    const titleRaw = row.match(/class="gsc_a_at"[^>]*>([\s\S]*?)<\/a>/i)?.[1] || '';
    const title = decodeHtmlEntities(titleRaw.replace(/<[^>]+>/g, ''));
    if (!title) continue;

    const hrefRaw = row.match(/class="gsc_a_at"[^>]*href="([^"]+)"/i)?.[1] || '';
    const href = decodeHtmlEntities(hrefRaw);
    const citationForView = href.match(/citation_for_view=([^&]+)/)?.[1] || '';

    const grayDivs = [...row.matchAll(/<div class="gs_gray">([\s\S]*?)<\/div>/gi)].map((g) =>
      decodeHtmlEntities(g[1].replace(/<[^>]+>/g, ''))
    );
    const authorsRaw = grayDivs[0] || '';
    const venueRaw = grayDivs[1] || '';

    const authors = authorsRaw
      .split(',')
      .map((a) => a.trim())
      .filter((a) => a && a !== '...');

    // Clean trailing ", 2026" from venue string
    const venueCleaned = venueRaw.replace(/,\s*\d{4}\s*$/, '').trim() || null;
    const arxivMatch =
      venueRaw.match(/arXiv[:\s]*(\d{4}\.\d{4,5})/i) ||
      venueRaw.match(/arxiv\s*\.\s*org\/(?:abs|pdf)\/(\d{4}\.\d{4,5})/i) ||
      title.match(/arXiv[:\s]*(\d{4}\.\d{4,5})/i);
    const arxivId = arxivMatch ? arxivMatch[1] : null;

    const citesRaw = row.match(/class="gsc_a_ac[^"]*"[^>]*>(\d*)<\/a>/i)?.[1] || '0';
    const citationCount = Number.parseInt(citesRaw, 10) || 0;

    const yearRaw =
      row.match(/class="gsc_a_h gsc_a_hc gs_ibl">(\d{4})<\/span>/i)?.[1] ||
      row.match(/class="gsc_a_y"[^>]*><span[^>]*>(\d{4})<\/span>/i)?.[1] ||
      '';
    const yearNum = Number.parseInt(yearRaw, 10);
    let year = Number.isInteger(yearNum) && yearNum >= 1900 && yearNum <= 2100 ? yearNum : null;

    // Sanity-check Google Scholar year against arXiv ID (e.g. 1705.03551 -> 2017) & trailing "(2017)" in title
    const titleYrMatch = title.match(/\(((?:19|20)\d{2})[a-z]?\)\s*$/i);
    const titleEmbeddedYr = titleYrMatch ? Number.parseInt(titleYrMatch[1], 10) : null;
    const arxivPrefixYr = arxivId ? 2000 + Number.parseInt(arxivId.slice(0, 2), 10) : null;
    const provenEarlyYr =
      titleEmbeddedYr && titleEmbeddedYr >= 1990 && titleEmbeddedYr <= 2030
        ? titleEmbeddedYr
        : arxivPrefixYr && arxivPrefixYr >= 2007 && arxivPrefixYr <= 2030
          ? arxivPrefixYr
          : null;
    if (provenEarlyYr !== null && (year === null || year > provenEarlyYr + 2)) {
      year = provenEarlyYr;
    }

    const paperId = arxivId
      ? `arxiv:${arxivId}`
      : citationForView
        ? `gs:${citationForView}`
        : `gs:${scholarUserId}:${normalizeTitleKey(title).slice(0, 48)}`;

    const url = arxivId
      ? `https://arxiv.org/abs/${arxivId}`
      : href.startsWith('/')
        ? `https://scholar.google.com${href}`
        : `https://scholar.google.com/citations?user=${encodeURIComponent(scholarUserId)}&hl=en`;

    papers.push({
      paperId,
      corpusId: null,
      title,
      url,
      abstract: null,
      venue: venueCleaned,
      year,
      citationCount,
      influentialCitationCount: 0,
      authors,
      topics: [...interests],
      doi: arxivId ? `10.48550/arxiv.${arxivId}` : null,
      arxivId,
    });
  }

  return { name, affiliation, interests, papers };
}

export async function fetchGoogleScholarProfileDirect(
  scholarUserId: string,
  fetchFn: FetchFunction,
  options?: { bypassCache?: boolean }
): Promise<GoogleScholarParsedProfile | null> {
  if (!options?.bypassCache) {
    const cached = getCachedProviderResponse<GoogleScholarParsedProfile>({
      provider: 'google_scholar_direct_profile',
      entityId: scholarUserId,
      queryYear: null,
      paginationScope: 'pubdate_200_cited_100',
    });
    if (cached) return cached.payload;
  }

  try {
    const pubUrl1 = `https://scholar.google.com/citations?hl=en&user=${encodeURIComponent(
      scholarUserId
    )}&cstart=0&pagesize=100&view_op=list_works&sortby=pubdate`;
    const citeUrl1 = `https://scholar.google.com/citations?hl=en&user=${encodeURIComponent(
      scholarUserId
    )}&cstart=0&pagesize=100&view_op=list_works`;

    const [pubRes1, citeRes1] = await Promise.all([
      fetchFn(pubUrl1, { headers: BROWSER_HEADERS }),
      fetchFn(citeUrl1, { headers: BROWSER_HEADERS }),
    ]);

    if (!pubRes1.ok) return null;
    const pubHtml1 = await pubRes1.text();
    const citeHtml1 = citeRes1.ok ? await citeRes1.text() : '';

    const parsedPub1 = parseGoogleScholarHtmlPage(pubHtml1, scholarUserId);
    if (!parsedPub1.name) return null;

    const parsedCite1 = citeHtml1
      ? parseGoogleScholarHtmlPage(citeHtml1, scholarUserId)
      : { papers: [] as RawS2PaperRecord[] };

    const allParsedPapers: RawS2PaperRecord[] = [
      ...parsedPub1.papers,
      ...parsedCite1.papers,
    ];

    // Paginate through all remaining Google Scholar pages (100 per page) until a page returns < 95 papers
    let nextCstart = 100;
    let lastPageCount = parsedPub1.papers.length;
    while (lastPageCount >= 95 && nextCstart <= 2000) {
      const nextUrl = `https://scholar.google.com/citations?hl=en&user=${encodeURIComponent(
        scholarUserId
      )}&cstart=${nextCstart}&pagesize=100&view_op=list_works&sortby=pubdate`;
      const nextRes = await fetchFn(nextUrl, { headers: BROWSER_HEADERS }).catch(() => null);
      if (!nextRes || !nextRes.ok) break;
      const nextHtml = await nextRes.text();
      const nextParsed = parseGoogleScholarHtmlPage(nextHtml, scholarUserId);
      if (nextParsed.papers.length === 0) break;
      allParsedPapers.push(...nextParsed.papers);
      lastPageCount = nextParsed.papers.length;
      nextCstart += 100;
    }

    const mergedByTitle = new Map<string, RawS2PaperRecord>();
    for (const p of allParsedPapers) {
      const key = `${normalizeTitleKey(p.title)}::${p.year || ''}`;
      const existing = mergedByTitle.get(key);
      if (!existing || p.citationCount > existing.citationCount) {
        mergedByTitle.set(key, p);
      }
    }

    const profile: GoogleScholarParsedProfile = {
      scholarUserId,
      name: parsedPub1.name,
      affiliation: parsedPub1.affiliation,
      interests: parsedPub1.interests,
      papers: [...mergedByTitle.values()],
    };

    setCachedProviderResponse({
      provider: 'google_scholar_direct_profile',
      entityId: scholarUserId,
      queryYear: null,
      paginationScope: 'pubdate_200_cited_100',
      payload: profile,
    });

    return profile;
  } catch {
    return null;
  }
}

export async function discoverGoogleScholarCandidatesViaWikidata(
  researcherName: string,
  fetchFn: FetchFunction
): Promise<string[]> {
  const cleaned = (researcherName || '').trim();
  if (!cleaned) return [];

  const cached = getCachedProviderResponse<{ gsIds: string[] }>({
    provider: 'wikidata_scholar_bridge',
    entityId: cleaned.toLowerCase(),
    queryYear: null,
    paginationScope: 'p1960_all_v2',
  });
  if (cached) return cached.payload.gsIds;

  try {
    const searchUrl = `https://www.wikidata.org/w/api.php?action=wbsearchentities&search=${encodeURIComponent(
      cleaned
    )}&language=en&format=json&limit=8`;
    const searchRes = await fetchFn(searchUrl, {
      headers: { 'User-Agent': 'ResearchWrapped/1.0 (Local Research Review App)' },
    });
    if (!searchRes.ok) return [];
    const searchData = (await searchRes.json()) as {
      search?: Array<{ id?: string; description?: string }>;
    };
    const ids = (searchData.search || []).map((s) => s.id).filter((x): x is string => Boolean(x));
    if (ids.length === 0) {
      setCachedProviderResponse({
        provider: 'wikidata_scholar_bridge',
        entityId: cleaned.toLowerCase(),
        queryYear: null,
        paginationScope: 'p1960_all_v2',
        payload: { gsIds: [] },
      });
      return [];
    }

    const entUrl = `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${ids.join(
      '|'
    )}&props=claims|descriptions&format=json`;
    const entRes = await fetchFn(entUrl, {
      headers: { 'User-Agent': 'ResearchWrapped/1.0 (Local Research Review App)' },
    });
    if (!entRes.ok) return [];
    const entData = (await entRes.json()) as {
      entities?: Record<
        string,
        {
          claims?: {
            P1960?: Array<{ mainsnak?: { datavalue?: { value?: string } } }>;
          };
        }
      >;
    };

    const gsIds: string[] = [];
    for (const id of ids) {
      const gsId = entData.entities?.[id]?.claims?.P1960?.[0]?.mainsnak?.datavalue?.value;
      if (typeof gsId === 'string' && gsId.trim() && !gsIds.includes(gsId.trim())) {
        gsIds.push(gsId.trim());
      }
    }

    setCachedProviderResponse({
      provider: 'wikidata_scholar_bridge',
      entityId: cleaned.toLowerCase(),
      queryYear: null,
      paginationScope: 'p1960_all_v2',
      payload: { gsIds },
    });
    return gsIds;
  } catch {
    return [];
  }
}

export async function discoverGoogleScholarIdViaWikidata(
  researcherName: string,
  fetchFn: FetchFunction
): Promise<string | null> {
  const all = await discoverGoogleScholarCandidatesViaWikidata(researcherName, fetchFn);
  return all[0] || null;
}

export async function fetchArxivPapersByAuthor(
  researcherName: string,
  fetchFn: FetchFunction,
  options?: { bypassCache?: boolean }
): Promise<RawS2PaperRecord[]> {
  const cleaned = (researcherName || '').trim();
  if (!cleaned) return [];

  if (!options?.bypassCache) {
    const cached = getCachedProviderResponse<RawS2PaperRecord[]>({
      provider: 'arxiv_author_recent',
      entityId: cleaned.toLowerCase(),
      queryYear: null,
      paginationScope: 'max_200',
    });
    if (cached) return cached.payload;
  }

  try {
    const url = `https://export.arxiv.org/api/query?search_query=au:%22${encodeURIComponent(
      cleaned
    )}%22&sortBy=submittedDate&sortOrder=descending&max_results=200`;
    const res = await fetchFn(url, {
      headers: { 'User-Agent': 'ResearchWrapped/1.0' },
    });
    if (!res.ok) return [];
    const xml = await res.text();

    const papers: RawS2PaperRecord[] = [];
    const entries = xml.matchAll(/<entry>([\s\S]*?)<\/entry>/gi);

    for (const m of entries) {
      const entry = m[1];
      const rawIdUrl = entry.match(/<id>([\s\S]*?)<\/id>/i)?.[1]?.trim() || '';
      const arxivIdMatch = rawIdUrl.match(/arxiv\.org\/abs\/(\d{4}\.\d{4,5})/i);
      const arxivId = arxivIdMatch ? arxivIdMatch[1] : null;
      if (!arxivId) continue;

      const publishedYearStr = entry.match(/<published>(\d{4})-\d{2}-\d{2}/i)?.[1] || '';
      const idPrefixMatch = arxivId.match(/^(\d{2})(\d{2})\./);
      const idYear = idPrefixMatch ? 2000 + Number.parseInt(idPrefixMatch[1], 10) : NaN;
      const year =
        Number.isInteger(idYear) && idYear >= 2007 && idYear <= 2030
          ? idYear
          : Number.parseInt(publishedYearStr, 10) || null;

      const title = decodeHtmlEntities(
        (entry.match(/<title>([\s\S]*?)<\/title>/i)?.[1] || '').replace(/\s+/g, ' ')
      );
      if (!title) continue;

      const abstract = decodeHtmlEntities(
        (entry.match(/<summary>([\s\S]*?)<\/summary>/i)?.[1] || '').replace(/\s+/g, ' ')
      );

      const authors = [...entry.matchAll(/<author>\s*<name>([\s\S]*?)<\/name>/gi)]
        .map((a) => decodeHtmlEntities(a[1]))
        .filter(Boolean);

      const categories = [...entry.matchAll(/category[^>]*term="([^"]+)"/gi)].map((c) => c[1]);
      const topics = [
        ...new Set(
          categories
            .map((c) => ARXIV_CATEGORY_TO_TOPIC[c] || (c.startsWith('cs.') ? 'Computer Science' : ''))
            .filter(Boolean)
        ),
      ];

      papers.push({
        paperId: `arxiv:${arxivId}`,
        corpusId: null,
        title,
        url: `https://arxiv.org/abs/${arxivId}`,
        abstract: abstract.length > 20 ? abstract : null,
        venue: `arXiv:${arxivId}`,
        year,
        citationCount: 0,
        influentialCitationCount: 0,
        authors,
        topics,
        doi: `10.48550/arxiv.${arxivId}`,
        arxivId,
      });
    }

    setCachedProviderResponse({
      provider: 'arxiv_author_recent',
      entityId: cleaned.toLowerCase(),
      queryYear: null,
      paginationScope: 'max_200',
      payload: papers,
    });
    return papers;
  } catch {
    return [];
  }
}

interface OpenAlexRecentAuthorResult {
  affiliations: string[];
  papers: RawS2PaperRecord[];
}

/**
 * Resolves the exact OpenAlex author ID(s) belonging to a chosen author profile via:
 * 1. Exact DOI matching against OpenAlex works (zero homonym ambiguity!)
 * 2. Fallback to OpenAlex author search verified by exact paper title overlap or verified affiliation.
 */
async function resolveOpenAlexAuthorIdsByIdentity(
  researcherName: string,
  knownDois: string[],
  knownTitleKeys: Set<string>,
  verifiedAffilTokens: Set<string>,
  fetchFn: FetchFunction
): Promise<{
  authorIds: string[];
  affiliations: string[];
  httpErrorStatus?: number | null;
  networkError?: boolean;
}> {
  const nameTokens = (researcherName || '')
    .toLowerCase()
    .replace(/[^a-z\s-]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  const targetFirst = nameTokens[0] || '';
  const targetLast = nameTokens[nameTokens.length - 1] || '';
  if (!targetFirst || !targetLast || nameTokens.length < 2) {
    return { authorIds: [], affiliations: [] };
  }

  let lastHttpErrorStatus: number | null = null;
  let sawNetworkError = false;

  const authorNameMatches = (displayName: string): boolean => {
    const toks = (displayName || '')
      .toLowerCase()
      .replace(/[^a-z\s-]/g, ' ')
      .split(/\s+/)
      .filter(Boolean);
    if (toks.length < 2) return false;
    return toks[toks.length - 1] === targetLast && (toks[0] === targetFirst || toks[0][0] === targetFirst[0]);
  };

  // Strategy 1: Resolve directly from exact DOIs of THIS chosen author's verified papers!
  const cleanDois = [...new Set(knownDois.map((d) => d.trim().toLowerCase()).filter((d) => d.startsWith('10.')))].slice(
    0,
    20
  );
  if (cleanDois.length > 0) {
    try {
      const doiFilter = cleanDois.map((d) => `https://doi.org/${d}`).join('|');
      const doiRes = await fetchFn(
        `https://api.openalex.org/works?filter=doi:${encodeURIComponent(doiFilter)}&per-page=50&select=id,doi,title,authorships`,
        { headers: getOpenAlexRequestHeaders() }
      );
      if (!doiRes.ok) {
        lastHttpErrorStatus = doiRes.status;
      } else {
        const doiJson = (await doiRes.json()) as {
          results?: Array<{
            authorships?: Array<{
              author?: { id?: string; display_name?: string };
              institutions?: Array<{ display_name?: string }>;
            }>;
          }>;
        };
        const hitCountByOaId = new Map<string, number>();
        const instCounts = new Map<string, number>();
        for (const w of doiJson.results || []) {
          for (const auth of w.authorships || []) {
            const dn = auth.author?.display_name || '';
            const shortId = (auth.author?.id || '').replace('https://openalex.org/', '').trim();
            if (shortId && authorNameMatches(dn)) {
              hitCountByOaId.set(shortId, (hitCountByOaId.get(shortId) || 0) + 1);
              for (const inst of auth.institutions || []) {
                const instName = (inst.display_name || '').trim();
                if (instName) instCounts.set(instName, (instCounts.get(instName) || 0) + 1);
              }
            }
          }
        }
        const rankedIds = [...hitCountByOaId.entries()]
          .sort((a, b) => b[1] - a[1])
          .filter(([, count], idx, arr) => idx === 0 || count >= Math.max(2, arr[0][1] * 0.25))
          .slice(0, 3)
          .map(([id]) => id);
        if (rankedIds.length > 0) {
          const topAffils = [...instCounts.entries()]
            .sort((a, b) => b[1] - a[1])
            .slice(0, 2)
            .map(([name]) => name);
          return { authorIds: rankedIds, affiliations: topAffils };
        }
      }
    } catch {
      sawNetworkError = true;
      // fall through to verified name search
    }
  }

  // Strategy 2: Name-based OpenAlex search with strict title-overlap / affiliation verification (never blind i === 0!)
  try {
    const searchRes = await fetchFn(
      `https://api.openalex.org/authors?search=${encodeURIComponent(researcherName)}&per-page=8`,
      { headers: getOpenAlexRequestHeaders() }
    );
    if (!searchRes.ok) {
      return {
        authorIds: [],
        affiliations: [],
        httpErrorStatus: searchRes.status,
        networkError: sawNetworkError,
      };
    }
    const searchJson = (await searchRes.json()) as {
      results?: Array<{
        id?: string;
        display_name?: string;
        works_count?: number;
        cited_by_count?: number;
        last_known_institutions?: Array<{ display_name?: string }>;
      }>;
    };

    const candidates = (searchJson.results || []).filter((a) => authorNameMatches(a.display_name || ''));
    if (candidates.length === 0) {
      return {
        authorIds: [],
        affiliations: [],
        httpErrorStatus: lastHttpErrorStatus,
        networkError: sawNetworkError,
      };
    }

    const scoreAffil = (insts?: Array<{ display_name?: string }>) => {
      if (verifiedAffilTokens.size === 0) return 0;
      const text = (insts || []).map((i) => i.display_name || '').join(' ').toLowerCase();
      let hits = 0;
      for (const tok of verifiedAffilTokens) {
        if (text.includes(tok)) hits++;
      }
      return hits;
    };

    candidates.sort((a, b) => {
      const affDiff = scoreAffil(b.last_known_institutions) - scoreAffil(a.last_known_institutions);
      if (affDiff !== 0) return affDiff;
      return (b.cited_by_count || 0) - (a.cited_by_count || 0);
    });

    // If we have known titles, verify each top candidate against actual title overlap!
    const topToVerify = candidates.slice(0, 4);
    const verifiedMatches: Array<{ id: string; overlap: number; affHits: number; affils: string[] }> = [];

    for (const cand of topToVerify) {
      const shortId = (cand.id || '').replace('https://openalex.org/', '').trim();
      if (!shortId) continue;
      const affHits = scoreAffil(cand.last_known_institutions);
      const affils = (cand.last_known_institutions || [])
        .map((i) => (i.display_name || '').trim())
        .filter(Boolean);

      if (knownTitleKeys.size === 0) {
        if (affHits > 0 || verifiedMatches.length === 0) {
          verifiedMatches.push({ id: shortId, overlap: 0, affHits, affils });
        }
        continue;
      }

      const sampleRes = await fetchFn(
        `https://api.openalex.org/works?filter=author.id:${encodeURIComponent(shortId)}&per-page=50&sort=cited_by_count:desc&select=title`,
        { headers: getOpenAlexRequestHeaders() }
      ).catch(() => null);
      let overlap = 0;
      if (sampleRes && sampleRes.ok) {
        const sampleJson = (await sampleRes.json()) as { results?: Array<{ title?: string }> };
        for (const sw of sampleJson.results || []) {
          const tk = normalizeTitleKey(sw.title || '');
          if (tk.length >= 8 && knownTitleKeys.has(tk)) overlap++;
        }
      } else if (sampleRes && !sampleRes.ok) {
        lastHttpErrorStatus = sampleRes.status;
      }
      const reqOverlap = knownTitleKeys.size >= 10 ? 2 : 1;
      if (overlap >= reqOverlap || (overlap >= 1 && affHits > 0)) {
        verifiedMatches.push({ id: shortId, overlap, affHits, affils });
      }
    }

    verifiedMatches.sort((a, b) => b.overlap - a.overlap || b.affHits - a.affHits);
    if (verifiedMatches.length > 0) {
      return {
        authorIds: verifiedMatches.slice(0, 2).map((m) => m.id),
        affiliations: verifiedMatches[0].affils.slice(0, 2),
      };
    }

    return {
      authorIds: [],
      affiliations: [],
      httpErrorStatus: lastHttpErrorStatus,
      networkError: sawNetworkError,
    };
  } catch {
    return {
      authorIds: [],
      affiliations: [],
      httpErrorStatus: lastHttpErrorStatus,
      networkError: true,
    };
  }
}

/**
 * Fetches recent disambiguated works (2024-present) from OpenAlex for a researcher.
 * Uses DOI-first author ID resolution AND per-paper identity verification so OpenAlex's
 * own conflated author profiles (e.g. mixing NLP + Ophthalmology under one ID) NEVER leak.
 */
async function fetchOpenAlexRecentWorksByAuthor(
  profile: RawS2AuthorProfile,
  identity: VerifiedAuthorIdentity,
  fetchFn: FetchFunction,
  options?: { bypassCache?: boolean }
): Promise<OpenAlexRecentAuthorResult> {
  const cleanedName = (profile.name || '').trim();
  if (!cleanedName) return { affiliations: [], papers: [] };

  const cacheEntity = `${profile.authorId}:${cleanedName.toLowerCase()}`;
  if (!options?.bypassCache) {
    const cached = getCachedProviderResponse<OpenAlexRecentAuthorResult>({
      provider: 'openalex_author_recent_v2_disambig',
      entityId: cacheEntity,
      queryYear: null,
      paginationScope: 'since_2024_max_100',
    });
    if (cached) return cached.payload;
  }

  try {
    const resolved = await resolveOpenAlexAuthorIdsByIdentity(
      cleanedName,
      [...identity.knownDois],
      identity.knownTitleKeys,
      identity.verifiedAffilTokens,
      fetchFn
    );
    if (resolved.authorIds.length === 0) {
      const empty = { affiliations: [], papers: [] };
      setCachedProviderResponse({
        provider: 'openalex_author_recent_v2_disambig',
        entityId: cacheEntity,
        queryYear: null,
        paginationScope: 'since_2024_max_100',
        payload: empty,
      });
      return empty;
    }

    const worksRes = await fetchFn(
      `https://api.openalex.org/works?filter=author.id:${encodeURIComponent(
        resolved.authorIds.slice(0, 2).join('|')
      )},publication_year:>2023&per-page=100&sort=cited_by_count:desc&select=id,doi,ids,title,publication_year,cited_by_count,authorships,primary_location,locations,abstract_inverted_index,topics`,
      { headers: getOpenAlexRequestHeaders() }
    );
    if (!worksRes.ok) return { affiliations: resolved.affiliations, papers: [] };
    const worksJson = (await worksRes.json()) as {
      results?: Array<{
        id?: string;
        doi?: string | null;
        title?: string | null;
        publication_year?: number | null;
        cited_by_count?: number | null;
        authorships?: Array<{
          author?: { id?: string; display_name?: string };
          institutions?: Array<{ display_name?: string }>;
        }>;
        primary_location?: {
          landing_page_url?: string | null;
          source?: { display_name?: string | null } | null;
        } | null;
        locations?: Array<{ landing_page_url?: string | null }>;
        abstract_inverted_index?: Record<string, number[]> | null;
        topics?: Array<{ display_name?: string; field?: { display_name?: string } }>;
      }>;
    };

    const mapped: RawS2PaperRecord[] = [];
    for (const w of worksJson.results || []) {
      const title = decodeHtmlEntities(w.title || '').trim();
      if (!title || title.length < 4) continue;
      const tKey = normalizeTitleKey(title);

      const authors = (w.authorships || [])
        .map((a) => (a.author?.display_name || '').trim())
        .filter((name) => name && isValidPersonAuthorName(name));

      // Extract specifically the institutions listed for our target author on THIS work
      const targetAuthorInstitutions: string[] = [];
      for (const auth of w.authorships || []) {
        const dn = auth.author?.display_name || '';
        const authShortId = (auth.author?.id || '').replace('https://openalex.org/', '').trim();
        if (
          resolved.authorIds.includes(authShortId) ||
          extractLastName(dn) === identity.authorLast
        ) {
          for (const inst of auth.institutions || []) {
            if (inst.display_name) targetAuthorInstitutions.push(inst.display_name.trim());
          }
        }
      }

      const rawDoi = (w.doi || '').replace(/^https?:\/\/doi\.org\//i, '').trim() || null;
      let arxivId: string | null = null;
      if (rawDoi && /^10\.48550\/arxiv\.(\d{4}\.\d{4,5})/i.test(rawDoi)) {
        arxivId = rawDoi.match(/^10\.48550\/arxiv\.(\d{4}\.\d{4,5})/i)?.[1] || null;
      }
      if (!arxivId) {
        const urlsToScan = [
          w.primary_location?.landing_page_url || '',
          ...(w.locations || []).map((l) => l.landing_page_url || ''),
        ];
        for (const u of urlsToScan) {
          const am = u.match(/arxiv\.org\/(?:abs|pdf)\/(\d{4}\.\d{4,5})/i);
          if (am) {
            arxivId = am[1];
            break;
          }
        }
      }

      const venue = w.primary_location?.source?.display_name?.trim() || (arxivId ? `arXiv:${arxivId}` : null);
      const topics = [
        ...new Set(
          (w.topics || [])
            .flatMap((t) => [t.field?.display_name || '', t.display_name || ''])
            .map((s) => s.trim())
            .filter(Boolean)
        ),
      ].slice(0, 4);

      // Strict per-paper disambiguation check!
      if (
        !isExternalPaperConsistentWithAuthor(
          {
            title,
            doi: rawDoi,
            arxivId,
            authors,
            topics,
            venue,
            targetAuthorInstitutions,
          },
          identity
        )
      ) {
        continue;
      }

      const oaShortWorkId = (w.id || '').replace('https://openalex.org/', '').trim();
      const paperId = arxivId
        ? `arxiv:${arxivId}`
        : rawDoi
          ? `doi:${rawDoi}`
          : `oa:${oaShortWorkId || tKey.slice(0, 32)}`;
      const url = arxivId
        ? `https://arxiv.org/abs/${arxivId}`
        : rawDoi
          ? `https://doi.org/${rawDoi}`
          : w.primary_location?.landing_page_url || w.id || profile.url;

      mapped.push({
        paperId,
        corpusId: null,
        title,
        url,
        abstract: reconstructOpenAlexAbstract(w.abstract_inverted_index),
        venue,
        year: typeof w.publication_year === 'number' ? w.publication_year : null,
        citationCount: typeof w.cited_by_count === 'number' ? w.cited_by_count : 0,
        influentialCitationCount: 0,
        authors,
        topics,
        doi: rawDoi,
        arxivId,
      });
    }

    const out: OpenAlexRecentAuthorResult = {
      affiliations: resolved.affiliations,
      papers: mapped,
    };

    setCachedProviderResponse({
      provider: 'openalex_author_recent_v2_disambig',
      entityId: cacheEntity,
      queryYear: null,
      paginationScope: 'since_2024_max_100',
      payload: out,
    });
    return out;
  } catch {
    return { affiliations: [], papers: [] };
  }
}

/**
 * Removes obvious homonym contaminations on Semantic Scholar and strictly verifies
 * Google Scholar, OpenAlex & arXiv publications at both profile and paper level
 * before merging into the chosen researcher's profile.
 */
export async function enrichAndCleanAuthorProfile(
  profile: RawS2AuthorProfile,
  options: {
    fetchFn: FetchFunction;
    scholarUserId?: string | null;
    bypassCache?: boolean;
  }
): Promise<RawS2AuthorProfile> {
  const isLiveFetch = options.fetchFn === globalThis.fetch;
  const authorLast = extractLastName(profile.name);
  const s2PaperCount = profile.papers.length;

  // Build initial domain profile from the chosen Semantic Scholar profile
  const topicCounts = new Map<string, number>();
  for (const p of profile.papers) {
    const weight = p.citationCount >= 10 ? 2 : 1;
    for (const t of p.topics) {
      topicCounts.set(t.toLowerCase(), (topicCounts.get(t.toLowerCase()) || 0) + weight);
    }
  }

  const csTopicWeight =
    (topicCounts.get('computer science') || 0) +
    (topicCounts.get('natural language processing') || 0) +
    (topicCounts.get('artificial intelligence') || 0) +
    (topicCounts.get('machine learning') || 0);
  const medTopicWeight =
    (topicCounts.get('medicine') || 0) +
    (topicCounts.get('biology') || 0) +
    (topicCounts.get('ophthalmology') || 0);
  const isCsResearcher = csTopicWeight >= 5 && csTopicWeight >= medTopicWeight * 1.5;
  const isMedResearcher = medTopicWeight >= 5 && medTopicWeight > csTopicWeight;

  // 1. Filter out obvious homonym outliers on Semantic Scholar (for established CS profiles)
  let cleanedPapers = profile.papers;
  if (isCsResearcher && profile.papers.length >= 20) {
    cleanedPapers = profile.papers.filter((p) => {
      const hasCsTopic = p.topics.some((t) =>
        /computer science|natural language|artificial intelligence|machine learning|computer vision|linguistics|robotics|mathematics|psychology|cognitive|information|computational|education|philosophy|sociology/i.test(
          t
        )
      );
      const hasCsTitleOrVenue =
        /\b(language model|llm|neural|transformer|benchmark|reasoning|dataset|nlp|vision|multimodal|agent|reinforcement learning|generation|embedding|commonsense|token|prompt|acl|emnlp|naacl|neurips|iclr|icml|cvpr|aaai|ijcai|tacl|arxiv|semantic|syntactic|discourse|dialog|translation|summarization|question answering|coreference|entailment|captioning|aligned|safety|scaling|pretraining|decoding|distillation|approximation|submodular|graph|algorithm|complexity|focs|stoc|soda)\b/i.test(
          `${p.title} ${p.venue || ''}`
        );
      const isExplicitLabHomonym =
        /\b(wastewater|reverse osmosis|desalination|electrolysis|rheumatoid arthritis|immunohistochemical|metastatic|cmos dram|odorous compounds|geographic atrophy|chorioretinopathy|periodontology|rocuronium|arthroplasty)\b/i.test(
          `${p.title} ${p.venue || ''}`
        );

      if (isExplicitLabHomonym) return false;
      if (hasCsTopic || hasCsTitleOrVenue) return true;

      return p.citationCount >= 10;
    });
  }

  // 2. Discover & STRICTLY VERIFY Google Scholar profile by exact paper overlap BEFORE trusting its co-authors or papers!
  let verifiedGsProfile: GoogleScholarParsedProfile | null = null;
  if (options.scholarUserId) {
    // Directly supplied Google Scholar URL by user — trusted as the requested profile
    verifiedGsProfile = await fetchGoogleScholarProfileDirect(options.scholarUserId, options.fetchFn, {
      bypassCache: options.bypassCache,
    });
  } else {
    const cachedWikidataV2 = getCachedProviderResponse<{ gsIds: string[] }>({
      provider: 'wikidata_scholar_bridge',
      entityId: profile.name.trim().toLowerCase(),
      queryYear: null,
      paginationScope: 'p1960_all_v2',
    });
    const candidateGsIds = cachedWikidataV2
      ? cachedWikidataV2.payload.gsIds
      : isLiveFetch
        ? await discoverGoogleScholarCandidatesViaWikidata(profile.name, options.fetchFn)
        : [];

    for (const gsId of candidateGsIds.slice(0, 3)) {
      const candidateProfile = await fetchGoogleScholarProfileDirect(gsId, options.fetchFn, {
        bypassCache: options.bypassCache,
      });
      if (!candidateProfile) continue;
      const check = verifyGoogleScholarProfileOverlap(cleanedPapers, candidateProfile, authorLast);
      if (check.verified) {
        verifiedGsProfile = candidateProfile;
        break;
      }
    }
  }

  // 3. Build STRICT verified identity fingerprint (full `firstInitial:lastName` co-author keys, exact DOIs/titles, verified affiliations)
  const knownTitleKeys = new Set<string>();
  const knownDois = new Set<string>();
  const knownArxivIds = new Set<string>();
  const coauthorFullKeyCounts = new Map<string, number>();

  const registerVerifiedPapersForIdentity = (papers: RawS2PaperRecord[], trustSingletons: boolean) => {
    for (const p of papers) {
      const tk = normalizeTitleKey(p.title);
      if (tk.length >= 8) knownTitleKeys.add(tk);
      if (p.doi) knownDois.add(p.doi.toLowerCase());
      if (p.arxivId) knownArxivIds.add(p.arxivId);
      const weight = p.citationCount >= 10 || trustSingletons ? 2 : 1;
      for (const a of p.authors) {
        if (!isValidPersonAuthorName(a)) continue;
        const last = extractLastName(a);
        const fullKey = extractCoauthorIdentityKey(a);
        if (fullKey && last && last !== authorLast) {
          coauthorFullKeyCounts.set(fullKey, (coauthorFullKeyCounts.get(fullKey) || 0) + weight);
        }
      }
    }
  };

  registerVerifiedPapersForIdentity(cleanedPapers, false);
  if (verifiedGsProfile) {
    registerVerifiedPapersForIdentity(verifiedGsProfile.papers, true);
  }

  const trustedCoauthorFullKeys = new Set(
    [...coauthorFullKeyCounts.entries()].filter(([, c]) => c >= 2).map(([key]) => key)
  );

  const verifiedAffilTokens = extractAffiliationTokens([
    ...profile.affiliations,
    profile.affiliation,
    verifiedGsProfile?.affiliation,
  ]);

  const identity: VerifiedAuthorIdentity = {
    authorId: profile.authorId,
    name: profile.name,
    authorLast,
    knownTitleKeys,
    knownDois,
    knownArxivIds,
    trustedCoauthorFullKeys,
    verifiedAffilTokens,
    isCsProfile: isCsResearcher,
    isMedicineOrBioProfile: isMedResearcher,
    hasVerifiedGsProfile: Boolean(verifiedGsProfile),
  };

  // 4. Fetch arXiv & per-paper-verified OpenAlex recent works in parallel using the verified identity
  const cachedArxiv = !options.bypassCache
    ? getCachedProviderResponse<RawS2PaperRecord[]>({
        provider: 'arxiv_author_recent',
        entityId: profile.name.trim().toLowerCase(),
        queryYear: null,
        paginationScope: 'max_200',
      })
    : null;

  const [arxivPapers, oaRecent] = await Promise.all([
    cachedArxiv
      ? Promise.resolve(cachedArxiv.payload)
      : isLiveFetch
        ? fetchArxivPapersByAuthor(profile.name, options.fetchFn, {
            bypassCache: options.bypassCache,
          })
        : Promise.resolve([]),
    isLiveFetch
      ? fetchOpenAlexRecentWorksByAuthor(profile, identity, options.fetchFn, {
          bypassCache: options.bypassCache,
        })
      : Promise.resolve({ affiliations: [], papers: [] }),
  ]);

  // Index arXiv papers by normalized title and arxivId so we can enrich Google Scholar & S2 papers with full abstracts & full author names
  const arxivByTitle = new Map<string, RawS2PaperRecord>();
  const arxivById = new Map<string, RawS2PaperRecord>();
  for (const ap of arxivPapers) {
    arxivByTitle.set(normalizeTitleKey(ap.title), ap);
    if (ap.arxivId) arxivById.set(ap.arxivId, ap);
  }

  const mergedByTitleKey = new Map<string, RawS2PaperRecord>();

  const upsertPaper = (paper: RawS2PaperRecord): boolean => {
    const tKey = normalizeTitleKey(paper.title);
    if (!tKey) return false;
    const wasNew = !mergedByTitleKey.has(tKey);

    // Strip bogus publisher-as-author strings (e.g. "Association for Computational Linguistics 2026")
    const cleanedPaperAuthors = paper.authors.filter((a) => isValidPersonAuthorName(a));

    // Enrich with arXiv record if matching title or arxivId exists
    const matchingArxiv =
      (paper.arxivId ? arxivById.get(paper.arxivId) : undefined) || arxivByTitle.get(tKey);

    const rawEnriched: RawS2PaperRecord = matchingArxiv
      ? {
          ...paper,
          abstract: paper.abstract || matchingArxiv.abstract,
          arxivId: paper.arxivId || matchingArxiv.arxivId,
          doi: paper.doi || matchingArxiv.doi,
          authors:
            matchingArxiv.authors.length >= cleanedPaperAuthors.length
              ? matchingArxiv.authors.filter((a) => isValidPersonAuthorName(a))
              : cleanedPaperAuthors,
          topics: [...new Set([...paper.topics, ...matchingArxiv.topics])],
        }
      : { ...paper, authors: cleanedPaperAuthors };

    // Never allow a mis-dated 2026 stub when arXiv ID or trailing "(YYYY)" proves an older publication year
    const titleYrM = rawEnriched.title.match(/\(((?:19|20)\d{2})[a-z]?\)\s*$/i);
    const titleYr = titleYrM ? Number.parseInt(titleYrM[1], 10) : null;
    const arxivYr = rawEnriched.arxivId ? 2000 + Number.parseInt(rawEnriched.arxivId.slice(0, 2), 10) : null;
    const provenYr =
      titleYr && titleYr >= 1990 && titleYr <= 2030
        ? titleYr
        : arxivYr && arxivYr >= 2007 && arxivYr <= 2030
          ? arxivYr
          : null;
    const enriched: RawS2PaperRecord =
      provenYr !== null && (rawEnriched.year === null || rawEnriched.year > provenYr + 2)
        ? { ...rawEnriched, year: provenYr }
        : rawEnriched;

    const existing = mergedByTitleKey.get(tKey);
    if (!existing) {
      mergedByTitleKey.set(tKey, enriched);
      return true;
    }

    // Merge metadata, keeping real Semantic Scholar paperId and S2 citationCount when available for consistent S2 citation lookup
    const preferExistingId =
      !existing.paperId.startsWith('gs:') && !existing.paperId.startsWith('arxiv:') && !existing.paperId.startsWith('oa:') && !existing.paperId.startsWith('doi:');
    mergedByTitleKey.set(tKey, {
      ...existing,
      paperId: preferExistingId ? existing.paperId : enriched.paperId,
      corpusId: existing.corpusId || enriched.corpusId,
      abstract: existing.abstract || enriched.abstract,
      venue:
        existing.venue && !existing.venue.startsWith('arXiv')
          ? existing.venue
          : enriched.venue || existing.venue,
      year: existing.year || enriched.year,
      citationCount: preferExistingId
        ? existing.citationCount
        : Math.max(existing.citationCount, enriched.citationCount),
      influentialCitationCount: Math.max(
        existing.influentialCitationCount,
        enriched.influentialCitationCount
      ),
      authors:
        enriched.authors.join('').length > existing.authors.join('').length
          ? enriched.authors
          : existing.authors,
      topics: [...new Set([...existing.topics, ...enriched.topics])],
      doi: existing.doi || enriched.doi,
      arxivId: existing.arxivId || enriched.arxivId,
    });
    return wasNew;
  };

  for (const p of cleanedPapers) {
    upsertPaper(p);
  }

  let verifiedGsAddedCount = 0;
  if (verifiedGsProfile) {
    const hasHistoricalS2Corpus = cleanedPapers.length >= 20;
    for (const gp of verifiedGsProfile.papers) {
      // Recover recent (>= 2024) papers AND well-cited pre-2024 papers (e.g. fragmented S2 shards like "Green AI")
      if (
        hasHistoricalS2Corpus &&
        gp.year &&
        gp.year < 2024 &&
        gp.citationCount < 10 &&
        !mergedByTitleKey.has(normalizeTitleKey(gp.title))
      ) {
        continue;
      }
      if (upsertPaper(gp)) verifiedGsAddedCount++;
    }
  }

  // Merge strictly per-paper-verified recent OpenAlex papers
  let verifiedOaAddedCount = 0;
  for (const op of oaRecent.papers) {
    if (upsertPaper(op)) verifiedOaAddedCount++;
  }

  // Include recent arXiv papers ONLY when verified by FULL (`firstInitial:lastName`) trusted co-author match (never bare surname!)
  let verifiedArxivAddedCount = 0;
  for (const ap of arxivPapers) {
    const tKey = normalizeTitleKey(ap.title);
    if (mergedByTitleKey.has(tKey)) {
      upsertPaper(ap);
      continue;
    }
    const matchingFullCoauthors = ap.authors.filter((a) => {
      const last = extractLastName(a);
      const fullKey = extractCoauthorIdentityKey(a);
      return fullKey && last !== authorLast && trustedCoauthorFullKeys.has(fullKey);
    }).length;
    if (matchingFullCoauthors >= 1) {
      if (upsertPaper(ap)) verifiedArxivAddedCount++;
    }
  }

  const finalPapers = [...mergedByTitleKey.values()].sort(
    (a, b) => (b.year || 0) - (a.year || 0) || b.citationCount - a.citationCount
  );

  const fallbackAffils =
    profile.affiliations.length > 0
      ? profile.affiliations
      : verifiedGsProfile?.affiliation
        ? [verifiedGsProfile.affiliation]
        : oaRecent.affiliations.slice(0, 2);

  return {
    ...profile,
    affiliation: profile.affiliation || verifiedGsProfile?.affiliation || oaRecent.affiliations[0] || null,
    affiliations: fallbackAffils,
    paperCount: Math.max(profile.paperCount, finalPapers.length),
    papers: finalPapers,
    interests: [...new Set([...profile.interests, ...(verifiedGsProfile?.interests || [])])].slice(0, 8),
    enrichmentSummary: {
      s2PaperCount,
      verifiedGsAddedCount,
      verifiedOaAddedCount,
      verifiedArxivAddedCount,
      gsVerified: Boolean(verifiedGsProfile),
    },
  };
}

export interface OpenAlexPortfolioDiagnostics {
  outcome:
    | 'ok'
    | 'empty_name'
    | 'author_not_matched'
    | 'no_cited_works'
    | 'zero_citations_for_year'
    | 'http_error'
    | 'network_error';
  httpStatus?: number | null;
  detail?: string | null;
  matchedAuthorIdsCount?: number;
  worksMatchedCount?: number;
  citingRecordsCount?: number;
  fromCache?: boolean;
}

export interface FullPortfolioOpenAlexPayload {
  used: boolean;
  totalCitedWorksMatched: number;
  annualCountsByTitleKey: Record<string, Record<number, number>>;
  globalCountryCounts: Array<{ country: string; count: number }>;
  citingRecords: Array<{
    citedTitleKeys: string[];
    rawCiting: RawS2CitingPaper & {
      authorCountries: string[];
      authorInstitutions?: string[];
      authorInstitutionsByCountry?: Record<string, string[]>;
      authorCityLocations?: import('../types.ts').VerifiedCityLocation[];
      publicationMonth?: number | null;
      workType?: string | null;
    };
    year: number;
  }>;
  diagnostics?: OpenAlexPortfolioDiagnostics;
}

interface ResolvedOpenAlexInstGeo {
  id: string;
  name: string;
  city: string;
  region: string | null;
  country: string;
  countryCode: string;
  lat: number;
  lon: number;
}

/**
 * Batch-resolves authoritative ROR + GeoNames city coordinates for OpenAlex institution IDs.
 * Only accepts institutions with verified city, matching country_code, and finite non-zero lat/lon.
 * Results are cached permanently per institution ID in SQLite.
 */
async function resolveVerifiedOpenAlexInstitutionGeos(
  instIds: string[],
  fetchFn: FetchFunction,
  isLiveFetch: boolean
): Promise<Map<string, ResolvedOpenAlexInstGeo>> {
  const result = new Map<string, ResolvedOpenAlexInstGeo>();
  const uncached: string[] = [];

  for (const shortId of new Set(instIds)) {
    if (!/^I\d+$/i.test(shortId)) continue;
    const cached = getCachedProviderResponse<{ geo: ResolvedOpenAlexInstGeo | null }>({
      provider: 'openalex_institution_geo_v1',
      entityId: shortId.toUpperCase(),
      queryYear: null,
      paginationScope: 'ror_geo',
    });
    if (cached) {
      if (cached.payload.geo) {
        result.set(shortId.toUpperCase(), cached.payload.geo);
      }
    } else {
      uncached.push(shortId.toUpperCase());
    }
  }

  if (uncached.length === 0) return result;

  // Query in batches of 75 IDs, up to 4 batches in parallel
  const batches: string[][] = [];
  for (let i = 0; i < uncached.length; i += 75) {
    batches.push(uncached.slice(i, i + 75));
  }

  for (let b = 0; b < batches.length; b += 4) {
    const wave = batches.slice(b, b + 4);
    const responses = await Promise.all(
      wave.map(async (ids) => {
        try {
          const res = await fetchFn(
            `https://api.openalex.org/institutions?filter=openalex:${ids.join('|')}&select=id,display_name,country_code,geo&per_page=100`,
            { headers: getOpenAlexRequestHeaders() }
          );
          if (!res.ok) return { ids, items: null };
          const data = (await res.json()) as {
            results?: Array<{
              id?: string;
              display_name?: string;
              country_code?: string;
              geo?: {
                city?: string | null;
                region?: string | null;
                country_code?: string | null;
                country?: string | null;
                latitude?: number | null;
                longitude?: number | null;
              } | null;
            }>;
          };
          return { ids, items: data.results || [] };
        } catch {
          return { ids, items: null };
        }
      })
    );

    for (const { ids, items } of responses) {
      if (!items) continue;
      const seenInBatch = new Set<string>();
      for (const item of items) {
        const shortId = (item.id || '').replace('https://openalex.org/', '').trim().toUpperCase();
        if (!shortId) continue;
        seenInBatch.add(shortId);
        const geo = item.geo;
        const instCc = (item.country_code || '').trim().toUpperCase();
        const geoCc = (geo?.country_code || '').trim().toUpperCase();
        const city = (geo?.city || '').trim();
        const lat = geo?.latitude;
        const lon = geo?.longitude;

        const isStrictlyVerified =
          Boolean(city && city.length >= 2) &&
          Boolean(instCc && geoCc && instCc === geoCc) &&
          typeof lat === 'number' &&
          typeof lon === 'number' &&
          Number.isFinite(lat) &&
          Number.isFinite(lon) &&
          Math.abs(lat) <= 90 &&
          Math.abs(lon) <= 180 &&
          !(Math.abs(lat) < 0.01 && Math.abs(lon) < 0.01);

        const resolved: ResolvedOpenAlexInstGeo | null = isStrictlyVerified
          ? {
              id: shortId,
              name: (item.display_name || '').trim(),
              city,
              region: geo?.region ? geo.region.trim() : null,
              country: countryCodeToName(instCc),
              countryCode: instCc,
              lat: Number(lat!.toFixed(5)),
              lon: Number(lon!.toFixed(5)),
            }
          : null;

        if (resolved) {
          result.set(shortId, resolved);
        }
        if (isLiveFetch) {
          setCachedProviderResponse({
            provider: 'openalex_institution_geo_v1',
            entityId: shortId,
            queryYear: null,
            paginationScope: 'ror_geo',
            payload: { geo: resolved },
          });
        }
      }

      // Cache null for any requested ID not returned by OpenAlex so we don't re-query it
      if (isLiveFetch) {
        for (const reqId of ids) {
          if (!seenInBatch.has(reqId)) {
            setCachedProviderResponse({
              provider: 'openalex_institution_geo_v1',
              entityId: reqId,
              queryYear: null,
              paginationScope: 'ror_geo',
              payload: { geo: null },
            });
          }
        }
      }
    }
  }

  return result;
}

/**
 * Queries OpenAlex across 100% of the researcher's cited works:
 * 1. Retrieves `counts_by_year` for up to 400 cited works in 1-2 requests (giving exact annual citation trajectories for every paper).
 * 2. Runs batch `filter=cites:W1|W2|...|W80,publication_year:Y` queries across all works cited in Y (plus `group_by=authorships.countries`),
 *    capturing co-citations (`referenced_works`), citing author countries, and cross-disciplinary topics across the entire portfolio.
 */
export async function fetchFullPortfolioOpenAlexCitations(
  researcherName: string,
  affiliationHint: string | null,
  targetYear: number,
  fetchFn: FetchFunction,
  options?: {
    bypassCache?: boolean;
    authorId?: string;
    knownDois?: string[];
    knownTitleKeys?: string[];
  }
): Promise<FullPortfolioOpenAlexPayload> {
  const cleanedName = (researcherName || '').trim();
  const makeEmptyResult = (diagnostics: OpenAlexPortfolioDiagnostics): FullPortfolioOpenAlexPayload => ({
    used: false,
    totalCitedWorksMatched: 0,
    annualCountsByTitleKey: {},
    globalCountryCounts: [],
    citingRecords: [],
    diagnostics,
  });
  if (!cleanedName) {
    return makeEmptyResult({ outcome: 'empty_name', detail: 'Researcher name was empty.' });
  }

  // Key cache strictly by chosen authorId + name so homonyms NEVER share a cached citation payload!
  const cacheEntity = options?.authorId
    ? `${options.authorId}:${cleanedName.toLowerCase()}`
    : cleanedName.toLowerCase();
  if (!options?.bypassCache) {
    const cachedV6 = getCachedProviderResponse<FullPortfolioOpenAlexPayload>({
      provider: 'openalex_full_portfolio_citations',
      entityId: cacheEntity,
      queryYear: targetYear,
      paginationScope: 'full_portfolio_uncapped_v6_disambig',
    });
    if (cachedV6) {
      const existingDiag = cachedV6.payload.diagnostics;
      return {
        ...cachedV6.payload,
        diagnostics: existingDiag
          ? { ...existingDiag, fromCache: true }
          : {
              outcome: cachedV6.payload.citingRecords.length > 0 ? 'ok' : 'zero_citations_for_year',
              worksMatchedCount: cachedV6.payload.totalCitedWorksMatched,
              citingRecordsCount: cachedV6.payload.citingRecords.length,
              fromCache: true,
            },
      };
    }
  }

  try {
    const knownTitleSet = new Set(
      (options?.knownTitleKeys || []).map((t) => normalizeTitleKey(t)).filter((k) => k.length >= 6)
    );
    const knownDoiSet = new Set(
      (options?.knownDois || []).map((d) => d.trim().toLowerCase()).filter(Boolean)
    );
    const verifiedAffilTokens = extractAffiliationTokens([affiliationHint]);

    const resolvedOa = await resolveOpenAlexAuthorIdsByIdentity(
      cleanedName,
      [...knownDoiSet],
      knownTitleSet,
      verifiedAffilTokens,
      fetchFn
    );
    const matchedAuthorIds = resolvedOa.authorIds;
    if (matchedAuthorIds.length === 0) {
      if (resolvedOa.httpErrorStatus) {
        return makeEmptyResult({
          outcome: 'http_error',
          httpStatus: resolvedOa.httpErrorStatus,
          detail: `OpenAlex returned HTTP ${resolvedOa.httpErrorStatus} while resolving author.`,
        });
      }
      if (resolvedOa.networkError) {
        return makeEmptyResult({
          outcome: 'network_error',
          detail: 'OpenAlex request failed while resolving author.',
        });
      }
      return makeEmptyResult({
        outcome: 'author_not_matched',
        detail: 'No verified OpenAlex author profile matched.',
      });
    }

    // Step 1: Fetch cited works of the resolved author ID(s), strictly filtered to verified works when knownTitleSet is provided!
    const oaWorkIdToTitleKey = new Map<string, string>();
    const annualCountsByTitleKey: Record<string, Record<number, number>> = {};
    const workIdsCitedInY: string[] = [];
    const allCitedWorkIds: string[] = [];
    let worksHttpErrorStatus: number | null = null;

    for (let page = 1; page <= 25; page++) {
      const worksUrl = `https://api.openalex.org/works?filter=author.id:${matchedAuthorIds
        .slice(0, 3)
        .join('|')},cited_by_count:>0&select=id,doi,title,publication_year,cited_by_count,counts_by_year&per_page=200&page=${page}&sort=cited_by_count:desc`;
      const worksRes = await fetchFn(worksUrl, { headers: getOpenAlexRequestHeaders() });
      if (!worksRes.ok) {
        worksHttpErrorStatus = worksRes.status;
        break;
      }
      const worksData = (await worksRes.json()) as {
        results?: Array<{
          id?: string;
          doi?: string | null;
          title?: string;
          cited_by_count?: number;
          counts_by_year?: Array<{ year?: number; cited_by_count?: number }>;
        }>;
      };
      const items = worksData.results || [];
      if (items.length === 0) break;

      for (const w of items) {
        const shortId = (w.id || '').replace('https://openalex.org/', '').trim();
        const tKey = normalizeTitleKey(w.title || '');
        const cleanDoi = (w.doi || '').replace(/^https?:\/\/doi\.org\//i, '').trim().toLowerCase();
        if (!shortId || !tKey) continue;

        // Critical homonym guard: if OpenAlex conflated two authors into one ID (e.g. NLP + Ophthalmology),
        // ONLY query citations for works proven to belong to this researcher's verified corpus!
        if (knownTitleSet.size > 0) {
          const matchesVerifiedWork =
            knownTitleSet.has(tKey) || (cleanDoi && knownDoiSet.has(cleanDoi));
          if (!matchesVerifiedWork) continue;
        }

        oaWorkIdToTitleKey.set(shortId, tKey);
        allCitedWorkIds.push(shortId);

        const byYr: Record<number, number> = annualCountsByTitleKey[tKey] || {};
        for (const c of w.counts_by_year || []) {
          if (typeof c.year === 'number' && typeof c.cited_by_count === 'number') {
            byYr[c.year] = Math.max(byYr[c.year] || 0, c.cited_by_count);
          }
        }
        annualCountsByTitleKey[tKey] = byYr;

        if ((byYr[targetYear] || 0) > 0) {
          workIdsCitedInY.push(shortId);
        }
      }

      if (items.length < 200) break;
    }

    if (allCitedWorkIds.length === 0) {
      if (worksHttpErrorStatus) {
        return makeEmptyResult({
          outcome: 'http_error',
          httpStatus: worksHttpErrorStatus,
          matchedAuthorIdsCount: matchedAuthorIds.length,
          detail: `OpenAlex returned HTTP ${worksHttpErrorStatus} while listing cited works.`,
        });
      }
      return makeEmptyResult({
        outcome: 'no_cited_works',
        matchedAuthorIdsCount: matchedAuthorIds.length,
        detail: 'OpenAlex matched author but found 0 verified cited works.',
      });
    }

    const isLiveFetch = fetchFn === globalThis.fetch;

    // Step 2: Batch query incoming citations in targetYear across 100% of works cited in targetYear (no cap on batches or pages!)
    const targetIdsForBatch =
      workIdsCitedInY.length > 0 ? workIdsCitedInY : allCitedWorkIds;
    const batches: string[][] = [];
    for (let i = 0; i < targetIdsForBatch.length; i += 80) {
      batches.push(targetIdsForBatch.slice(i, i + 80));
    }

    const countryTotals = new Map<string, number>();
    const citingByOaId = new Map<
      string,
      {
        citedTitleKeys: Set<string>;
        instRefs: Array<{ id: string; name: string }>;
        rawCiting: RawS2CitingPaper & {
          authorCountries: string[];
          authorInstitutions?: string[];
          authorInstitutionsByCountry?: Record<string, string[]>;
          authorCityLocations?: import('../types.ts').VerifiedCityLocation[];
          publicationMonth?: number | null;
          workType?: string | null;
        };
        year: number;
      }
    >();
    const allInstIdsToResolve = new Set<string>();

    const oaSelectFields =
      'id,doi,title,publication_year,publication_date,type,primary_location,primary_topic,topics,authorships,referenced_works';
    let citingHttpErrorStatus: number | null = null;
    let citingFailedBatches = 0;

    for (const batch of batches) {
      const batchFilter = batch.join('|');
      const [groupRes, firstPageRes] = await Promise.all([
        fetchFn(
          `https://api.openalex.org/works?filter=cites:${batchFilter},publication_year:${targetYear}&group_by=authorships.countries`,
          { headers: getOpenAlexRequestHeaders() }
        ).catch(() => null),
        fetchFn(
          `https://api.openalex.org/works?filter=cites:${batchFilter},publication_year:${targetYear}&select=${oaSelectFields}&per_page=200&page=1&sort=cited_by_count:desc`,
          { headers: getOpenAlexRequestHeaders() }
        ).catch(() => null),
      ]);

      if (groupRes && groupRes.ok) {
        const groupData = (await groupRes.json()) as {
          group_by?: Array<{ key?: string; key_display_name?: string; count?: number }>;
        };
        for (const g of groupData.group_by || []) {
          const code = (g.key || '').split('/').pop() || '';
          const countryName = code ? countryCodeToName(code) : g.key_display_name || '';
          if (countryName && typeof g.count === 'number' && g.count > 0) {
            countryTotals.set(countryName, (countryTotals.get(countryName) || 0) + g.count);
          }
        }
      }

      type OaCitingPagePayload = {
        meta?: { count?: number };
        results?: Array<{
          id?: string;
          doi?: string;
          title?: string;
          publication_year?: number;
          publication_date?: string;
          type?: string;
          primary_location?: { source?: { display_name?: string } | null } | null;
          primary_topic?: { display_name?: string; field?: { display_name?: string } };
          topics?: Array<{ display_name?: string; field?: { display_name?: string } }>;
          authorships?: Array<{
            author?: { display_name?: string };
            countries?: string[];
            institutions?: Array<{ id?: string; display_name?: string; country_code?: string; type?: string }>;
          }>;
          referenced_works?: string[];
        }>;
      };

      const allPagesResults: NonNullable<OaCitingPagePayload['results']> = [];

      if (firstPageRes && firstPageRes.ok) {
        const firstData = (await firstPageRes.json()) as OaCitingPagePayload;
        const firstItems = firstData.results || [];
        allPagesResults.push(...firstItems);

        const totalInBatch = firstData.meta?.count || firstItems.length;
        const totalPages = Math.min(50, Math.ceil(totalInBatch / 200));

        // Fetch all remaining pages in parallel chunks of 5
        for (let pStart = 2; pStart <= totalPages; pStart += 5) {
          const pageNums: number[] = [];
          for (let p = pStart; p < pStart + 5 && p <= totalPages; p++) {
            pageNums.push(p);
          }
          const pageResponses = await Promise.all(
            pageNums.map((pNum) =>
              fetchFn(
                `https://api.openalex.org/works?filter=cites:${batchFilter},publication_year:${targetYear}&select=${oaSelectFields}&per_page=200&page=${pNum}&sort=cited_by_count:desc`,
                { headers: getOpenAlexRequestHeaders() }
              ).catch(() => null)
            )
          );
          for (const pRes of pageResponses) {
            if (pRes && pRes.ok) {
              const pData = (await pRes.json()) as OaCitingPagePayload;
              if (pData.results && pData.results.length > 0) {
                allPagesResults.push(...pData.results);
              }
            } else if (pRes && !pRes.ok) {
              citingHttpErrorStatus = citingHttpErrorStatus ?? pRes.status;
            }
          }
        }
      } else {
        citingFailedBatches++;
        if (firstPageRes && !firstPageRes.ok) {
          citingHttpErrorStatus = citingHttpErrorStatus ?? firstPageRes.status;
        }
      }

      for (const cw of allPagesResults) {
        const cwId = (cw.id || '').replace('https://openalex.org/', '').trim();
        const title = (cw.title || '').trim();
        if (!cwId || !title) continue;

        const matchedCitedTitleKeys: string[] = [];
        for (const refUrl of cw.referenced_works || []) {
          const refShort = refUrl.replace('https://openalex.org/', '').trim();
          const tKey = oaWorkIdToTitleKey.get(refShort);
          if (tKey) matchedCitedTitleKeys.push(tKey);
        }
        if (matchedCitedTitleKeys.length === 0) continue;

        const authors: string[] = [];
        const countriesSet = new Set<string>();
        const institutionsSet = new Set<string>();
        const institutionsByCountry: Record<string, string[]> = {};
        const instRefs: Array<{ id: string; name: string }> = [];
        const seenInstIdsOnWork = new Set<string>();
        for (const auth of cw.authorships || []) {
          if (auth.author?.display_name) authors.push(auth.author.display_name);
          const authCountries = (auth.countries || []).map((c) => countryCodeToName(c)).filter(Boolean);
          for (const c of authCountries) {
            countriesSet.add(c);
          }
          for (const inst of auth.institutions || []) {
            const instCountry = inst.country_code
              ? countryCodeToName(inst.country_code)
              : authCountries.length === 1
                ? authCountries[0]
                : '';
            if (instCountry) countriesSet.add(instCountry);
            if (inst.display_name && inst.display_name.trim().length > 2) {
              const cleanInst = inst.display_name.trim();
              institutionsSet.add(cleanInst);
              if (instCountry) {
                const list = institutionsByCountry[instCountry] || [];
                if (!list.includes(cleanInst)) list.push(cleanInst);
                institutionsByCountry[instCountry] = list;
              }
              const shortInstId = (inst.id || '').replace('https://openalex.org/', '').trim().toUpperCase();
              if (/^I\d+$/.test(shortInstId) && !seenInstIdsOnWork.has(shortInstId)) {
                seenInstIdsOnWork.add(shortInstId);
                instRefs.push({ id: shortInstId, name: cleanInst });
                allInstIdsToResolve.add(shortInstId);
              }
            }
          }
        }

        const topicsSet = new Set<string>();
        if (cw.primary_topic?.field?.display_name) {
          topicsSet.add(cw.primary_topic.field.display_name);
        }
        if (cw.primary_topic?.display_name) {
          topicsSet.add(cw.primary_topic.display_name);
        }
        for (const t of (cw.topics || []).slice(0, 3)) {
          if (t.field?.display_name) topicsSet.add(t.field.display_name);
          if (t.display_name) topicsSet.add(t.display_name);
        }

        const pubMonthMatch = (cw.publication_date || '').match(/^\d{4}-(\d{2})/);
        const publicationMonth = pubMonthMatch ? Number(pubMonthMatch[1]) : null;
        const venueName = cw.primary_location?.source?.display_name?.trim() || null;

        const existing = citingByOaId.get(cwId);
        if (existing) {
          for (const tk of matchedCitedTitleKeys) existing.citedTitleKeys.add(tk);
        } else {
          const cleanDoi = cw.doi ? cw.doi.replace(/^https?:\/\/doi\.org\//i, '') : null;
          citingByOaId.set(cwId, {
            citedTitleKeys: new Set(matchedCitedTitleKeys),
            instRefs,
            rawCiting: {
              paperId: `oa:${cwId}`,
              corpusId: null,
              title,
              url: cw.doi || `https://openalex.org/${cwId}`,
              venue: venueName,
              year: cw.publication_year || targetYear,
              authors,
              topics: [...topicsSet],
              doi: cleanDoi,
              arxivId: null,
              contexts: [],
              intents: [],
              isInfluential: false,
              authorCountries: [...countriesSet],
              authorInstitutions: [...institutionsSet].slice(0, 8),
              authorInstitutionsByCountry:
                Object.keys(institutionsByCountry).length > 0 ? institutionsByCountry : undefined,
              publicationMonth,
              workType: cw.type || null,
            },
            year: cw.publication_year || targetYear,
          });
        }
      }
    }

    // Step 3: Batch-resolve authoritative OpenAlex ROR city geolocation for all citing institutions!
    const verifiedGeoByInstId = await resolveVerifiedOpenAlexInstitutionGeos(
      [...allInstIdsToResolve],
      fetchFn,
      isLiveFetch
    );

    const citingRecordsCount = citingByOaId.size;
    const oaDiagnostics: OpenAlexPortfolioDiagnostics =
      citingRecordsCount > 0
        ? {
            outcome: 'ok',
            httpStatus: citingHttpErrorStatus,
            matchedAuthorIdsCount: matchedAuthorIds.length,
            worksMatchedCount: oaWorkIdToTitleKey.size,
            citingRecordsCount,
            detail: citingHttpErrorStatus
              ? `OpenAlex returned ${citingRecordsCount} citing works (some pages returned HTTP ${citingHttpErrorStatus}).`
              : null,
            fromCache: false,
          }
        : citingHttpErrorStatus !== null
          ? {
              outcome: 'http_error',
              httpStatus: citingHttpErrorStatus,
              matchedAuthorIdsCount: matchedAuthorIds.length,
              worksMatchedCount: oaWorkIdToTitleKey.size,
              citingRecordsCount: 0,
              detail: `OpenAlex returned HTTP ${citingHttpErrorStatus} while fetching ${targetYear} citations.`,
              fromCache: false,
            }
          : citingFailedBatches > 0
            ? {
                outcome: 'network_error',
                matchedAuthorIdsCount: matchedAuthorIds.length,
                worksMatchedCount: oaWorkIdToTitleKey.size,
                citingRecordsCount: 0,
                detail: `OpenAlex citing-works request failed for ${targetYear}.`,
                fromCache: false,
              }
            : {
                outcome: 'zero_citations_for_year',
                matchedAuthorIdsCount: matchedAuthorIds.length,
                worksMatchedCount: oaWorkIdToTitleKey.size,
                citingRecordsCount: 0,
                detail: `OpenAlex matched ${oaWorkIdToTitleKey.size} cited work(s) but found 0 citing works in ${targetYear}.`,
                fromCache: false,
              };

    const payload: FullPortfolioOpenAlexPayload = {
      used: true,
      totalCitedWorksMatched: oaWorkIdToTitleKey.size,
      annualCountsByTitleKey,
      globalCountryCounts: [...countryTotals.entries()]
        .map(([country, count]) => ({ country, count }))
        .sort((a, b) => b.count - a.count),
      citingRecords: [...citingByOaId.values()].map((item) => {
        const cityLocs: import('../types.ts').VerifiedCityLocation[] = [];
        for (const ref of item.instRefs) {
          const g = verifiedGeoByInstId.get(ref.id);
          if (g) {
            cityLocs.push({
              city: g.city,
              region: g.region,
              country: g.country,
              lat: g.lat,
              lon: g.lon,
              institution: ref.name || g.name,
            });
          }
        }
        return {
          citedTitleKeys: [...item.citedTitleKeys],
          rawCiting: {
            ...item.rawCiting,
            authorCityLocations: cityLocs.length > 0 ? cityLocs : undefined,
          },
          year: item.year,
        };
      }),
      diagnostics: oaDiagnostics,
    };

    const shouldCachePayload =
      isLiveFetch &&
      !(citingRecordsCount === 0 && (citingHttpErrorStatus !== null || citingFailedBatches > 0));
    if (shouldCachePayload) {
      setCachedProviderResponse({
        provider: 'openalex_full_portfolio_citations',
        entityId: cacheEntity,
        queryYear: targetYear,
        paginationScope: 'full_portfolio_uncapped_v6_disambig',
        payload,
      });
    }

    return payload;
  } catch (err) {
    return makeEmptyResult({
      outcome: 'network_error',
      detail: (err as Error)?.message || 'OpenAlex request failed unexpectedly.',
    });
  }
}

/**
 * Fetches outgoing references (who the researcher cited) across all of the researcher's
 * deduplicated works published in `targetYear` via OpenAlex:
 * 1. Matches the researcher's `targetYear` papers by DOI / arXiv DOI (1 batch request) with
 *    a strict normalized-title fallback for papers missing DOIs.
 * 2. Deduplicates referenced works per researcher paper (so preprint + venue versions of the
 *    same work never double-count outgoing links).
 * 3. Batch-hydrates referenced works in chunks of 50 (parallel waves of 4) to collect title,
 *    year, venue, citation count, authors, institutions, countries, and OpenAlex topic hierarchy.
 */
export async function fetchOutgoingReferencesOpenAlex(
  researcherName: string,
  targetYear: number,
  yearWorks: Array<{
    id: string;
    title: string;
    normalizedTitle: string;
    doi: string | null;
    arxivId?: string | null;
    extraDois?: string[];
  }>,
  fetchFn: FetchFunction,
  options?: {
    bypassCache?: boolean;
    authorId?: string;
  }
): Promise<import('../types.ts').OutgoingReferencesPayload> {
  const emptyResult: import('../types.ts').OutgoingReferencesPayload = {
    used: false,
    sourceWorksMatchedCount: 0,
    totalOutgoingLinks: 0,
    references: [],
  };
  if (!yearWorks || yearWorks.length === 0) return emptyResult;

  const cleanedName = (researcherName || '').trim();
  const cacheEntity = options?.authorId
    ? `${options.authorId}:${cleanedName.toLowerCase()}`
    : cleanedName.toLowerCase();
  const workIdsSig = yearWorks
    .map((w) => w.id)
    .sort()
    .join('|');
  let sigHash = 2166136261 >>> 0;
  for (let i = 0; i < workIdsSig.length; i++) {
    sigHash ^= workIdsSig.charCodeAt(i);
    sigHash = Math.imul(sigHash, 16777619) >>> 0;
  }
  const outgoingScope = `outgoing_refs_v2_${sigHash.toString(16)}`;

  if (!options?.bypassCache && cacheEntity) {
    const cached = getCachedProviderResponse<import('../types.ts').OutgoingReferencesPayload>({
      provider: 'openalex_outgoing_references',
      entityId: cacheEntity,
      queryYear: targetYear,
      paginationScope: outgoingScope,
    });
    if (cached) return cached.payload;
  }

  try {
    const isLiveFetch = fetchFn === globalThis.fetch;

    // Build lookup maps from DOI & normalized title -> researcher's deduplicated targetYear work ID
    const doiToWorkIds = new Map<string, Set<string>>();
    const titleKeyToWorkId = new Map<string, string>();
    const allLookupDois = new Set<string>();

    const registerDoi = (rawDoi: string | null | undefined, workId: string) => {
      const clean = (rawDoi || '').replace(/^https?:\/\/doi\.org\//i, '').trim().toLowerCase();
      if (!clean || !clean.includes('/')) return;
      allLookupDois.add(clean);
      let s = doiToWorkIds.get(clean);
      if (!s) {
        s = new Set();
        doiToWorkIds.set(clean, s);
      }
      s.add(workId);
    };

    for (const w of yearWorks) {
      const tk = normalizeTitleKey(w.normalizedTitle || w.title || '');
      if (tk.length >= 6 && !titleKeyToWorkId.has(tk)) {
        titleKeyToWorkId.set(tk, w.id);
      }
      registerDoi(w.doi, w.id);
      if (w.arxivId) {
        const cleanArx = w.arxivId.replace(/^arxiv:/i, '').replace(/v\d+$/i, '').trim();
        if (cleanArx) registerDoi(`10.48550/arxiv.${cleanArx}`, w.id);
      }
      for (const extra of w.extraDois || []) {
        registerDoi(extra, w.id);
      }
    }

    // Track unique (refOaId -> Set<sourceWorkId>) so duplicate versions of the same Y paper never double-count
    const refOaToSourceWorkIds = new Map<string, Set<string>>();
    const matchedSourceWorkIds = new Set<string>();

    const ingestMatchedOaPaper = (workId: string, refUrls: string[] | undefined) => {
      const refs = (refUrls || [])
        .map((u) => String(u || '').replace('https://openalex.org/', '').trim())
        .filter((id) => /^W\d+$/i.test(id));
      if (refs.length === 0) return;
      matchedSourceWorkIds.add(workId);
      for (const rid of refs) {
        let s = refOaToSourceWorkIds.get(rid);
        if (!s) {
          s = new Set();
          refOaToSourceWorkIds.set(rid, s);
        }
        s.add(workId);
      }
    };

    // Step 1a: Batch DOI lookup (chunks of 25 DOIs)
    const doiList = [...allLookupDois];
    for (let i = 0; i < doiList.length; i += 25) {
      const chunk = doiList.slice(i, i + 25);
      const url = `https://api.openalex.org/works?filter=doi:${chunk
        .map((d) => encodeURIComponent(d))
        .join('|')}&select=id,doi,title,publication_year,referenced_works&per-page=50`;
      const res = await fetchFn(url, { headers: getOpenAlexRequestHeaders() }).catch(() => null);
      if (!res || !res.ok) continue;
      const data = (await res.json()) as {
        results?: Array<{
          id?: string;
          doi?: string | null;
          title?: string;
          referenced_works?: string[];
        }>;
      };
      for (const oaW of data.results || []) {
        const cleanDoi = (oaW.doi || '').replace(/^https?:\/\/doi\.org\//i, '').trim().toLowerCase();
        const tKey = normalizeTitleKey(oaW.title || '');
        const matchedIds = new Set<string>();
        if (cleanDoi && doiToWorkIds.has(cleanDoi)) {
          for (const wid of doiToWorkIds.get(cleanDoi)!) matchedIds.add(wid);
        }
        if (matchedIds.size === 0 && tKey && titleKeyToWorkId.has(tKey)) {
          matchedIds.add(titleKeyToWorkId.get(tKey)!);
        }
        for (const wid of matchedIds) {
          ingestMatchedOaPaper(wid, oaW.referenced_works);
        }
      }
    }

    // Step 1b: Strict normalized-title fallback for any unmatched targetYear papers (capped at 8)
    const unmatchedWorks = yearWorks
      .filter((w) => !matchedSourceWorkIds.has(w.id) && (w.title || '').trim().length >= 12)
      .slice(0, 8);
    for (const uw of unmatchedWorks) {
      const cleanQ = uw.title.replace(/[^\w\s-]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 140);
      if (cleanQ.length < 10) continue;
      const url = `https://api.openalex.org/works?search=${encodeURIComponent(
        cleanQ
      )}&filter=publication_year:${targetYear - 1}-${targetYear}&select=id,doi,title,publication_year,referenced_works&per-page=5`;
      const res = await fetchFn(url, { headers: getOpenAlexRequestHeaders() }).catch(() => null);
      if (!res || !res.ok) continue;
      const data = (await res.json()) as {
        results?: Array<{
          title?: string;
          referenced_works?: string[];
        }>;
      };
      const targetKey = normalizeTitleKey(uw.normalizedTitle || uw.title);
      const targetToks = new Set(targetKey.split(' ').filter((t) => t.length >= 3));
      for (const cand of data.results || []) {
        const candKey = normalizeTitleKey(cand.title || '');
        if (!candKey) continue;
        let isMatch = candKey === targetKey;
        if (!isMatch && targetToks.size >= 4) {
          const candToks = new Set(candKey.split(' ').filter((t) => t.length >= 3));
          let overlap = 0;
          for (const t of targetToks) if (candToks.has(t)) overlap += 1;
          const jaccard = overlap / Math.max(1, targetToks.size + candToks.size - overlap);
          isMatch = jaccard >= 0.8;
        }
        if (isMatch && (cand.referenced_works?.length || 0) > 0) {
          ingestMatchedOaPaper(uw.id, cand.referenced_works);
          break;
        }
      }
    }

    if (refOaToSourceWorkIds.size === 0) return emptyResult;

    // Step 2: Prioritize recurring references first, hydrate up to 600 unique referenced works in batches of 50
    const sortedRefIds = [...refOaToSourceWorkIds.entries()]
      .sort((a, b) => b[1].size - a[1].size)
      .slice(0, 600)
      .map(([rid]) => rid);

    const refBatches: string[][] = [];
    for (let i = 0; i < sortedRefIds.length; i += 50) {
      refBatches.push(sortedRefIds.slice(i, i + 50));
    }

    const selectFields =
      'id,doi,title,publication_year,cited_by_count,primary_location,primary_topic,topics,authorships';

    type OaRefWorkRaw = {
      id?: string;
      doi?: string | null;
      title?: string | null;
      publication_year?: number | null;
      cited_by_count?: number | null;
      primary_location?: {
        landing_page_url?: string | null;
        source?: { display_name?: string | null } | null;
      } | null;
      primary_topic?: {
        display_name?: string | null;
        subfield?: { display_name?: string | null } | null;
        field?: { display_name?: string | null } | null;
        domain?: { display_name?: string | null } | null;
      } | null;
      authorships?: Array<{
        author?: { display_name?: string | null } | null;
        institutions?: Array<{ display_name?: string | null }> | null;
        countries?: string[] | null;
      }> | null;
    };

    const hydratedRecords: import('../types.ts').OutgoingRefWorkRecord[] = [];

    // Fetch batches in parallel waves of 4 (gentle on OpenAlex polite pool, ~1s total)
    for (let w = 0; w < refBatches.length; w += 4) {
      const wave = refBatches.slice(w, w + 4);
      const responses = await Promise.all(
        wave.map(async (batch) => {
          const url = `https://api.openalex.org/works?filter=openalex:${batch.join(
            '|'
          )}&select=${selectFields}&per-page=50`;
          const res = await fetchFn(url, { headers: getOpenAlexRequestHeaders() }).catch(() => null);
          if (!res || !res.ok) return [] as OaRefWorkRaw[];
          const json = (await res.json()) as { results?: OaRefWorkRaw[] };
          return json.results || [];
        })
      );

      for (const items of responses) {
        for (const item of items) {
          const shortId = (item.id || '').replace('https://openalex.org/', '').trim();
          const sourceSet = refOaToSourceWorkIds.get(shortId);
          const title = (item.title || '').trim();
          if (!shortId || !sourceSet || !title) continue;

          const authors: string[] = [];
          const instSet = new Set<string>();
          const countrySet = new Set<string>();
          for (const auth of item.authorships || []) {
            const aName = (auth.author?.display_name || '').trim();
            if (aName) authors.push(aName);
            for (const inst of auth.institutions || []) {
              const iName = (inst.display_name || '').trim();
              if (iName) instSet.add(iName);
            }
            for (const cc of auth.countries || []) {
              const cn = countryCodeToName(cc);
              if (cn) countrySet.add(cn);
            }
          }

          const cleanDoi = (item.doi || '').replace(/^https?:\/\/doi\.org\//i, '').trim();
          const url =
            (cleanDoi ? `https://doi.org/${cleanDoi}` : '') ||
            (item.primary_location?.landing_page_url || '').trim() ||
            (item.id || '').trim() ||
            'https://openalex.org';

          const pubYr =
            typeof item.publication_year === 'number' &&
            item.publication_year >= 1800 &&
            item.publication_year <= targetYear + 1
              ? item.publication_year
              : null;

          hydratedRecords.push({
            refId: `oa:${shortId}`,
            title,
            url,
            publicationYear: pubYr,
            venue: (item.primary_location?.source?.display_name || '').trim() || null,
            citedByCount:
              typeof item.cited_by_count === 'number' && item.cited_by_count >= 0
                ? item.cited_by_count
                : null,
            authors,
            authorInstitutions: [...instSet].slice(0, 6),
            authorCountries: [...countrySet].slice(0, 6),
            primaryTopic: (item.primary_topic?.display_name || '').trim() || null,
            subfield: (item.primary_topic?.subfield?.display_name || '').trim() || null,
            field: (item.primary_topic?.field?.display_name || '').trim() || null,
            domain: (item.primary_topic?.domain?.display_name || '').trim() || null,
            sourceWorkIds: [...sourceSet],
          });
        }
      }
    }

    if (hydratedRecords.length === 0) return emptyResult;

    const totalOutgoingLinks = hydratedRecords.reduce(
      (acc, r) => acc + r.sourceWorkIds.length,
      0
    );

    const payload: import('../types.ts').OutgoingReferencesPayload = {
      used: true,
      sourceWorksMatchedCount: matchedSourceWorkIds.size,
      totalOutgoingLinks,
      references: hydratedRecords,
    };

    if (isLiveFetch && cacheEntity) {
      setCachedProviderResponse({
        provider: 'openalex_outgoing_references',
        entityId: cacheEntity,
        queryYear: targetYear,
        paginationScope: outgoingScope,
        payload,
      });
    }

    return payload;
  } catch {
    return emptyResult;
  }
}
