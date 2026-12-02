import { getConfig, getOpenAlexRequestHeaders } from '../config.ts';
import { getCachedProviderResponse, setCachedProviderResponse } from '../db.ts';
import {
  evaluateWorkMatch,
  normalizeDoi,
} from '../pipeline/normalize.ts';
import type { Evidence, Work } from '../types.ts';
import { noteS2Cooldown, waitForS2RateSlot, type FetchFunction } from './semanticScholar.ts';

const COUNTRY_ALIAS_MAP: Record<string, string> = {
  UK: 'United Kingdom',
  GB: 'United Kingdom',
  US: 'United States',
  CZ: 'Czechia',
  KR: 'South Korea',
  TW: 'Taiwan',
  HK: 'Hong Kong',
  MO: 'Macao',
  AE: 'United Arab Emirates',
  RU: 'Russia',
  IR: 'Iran',
  VN: 'Vietnam',
  TZ: 'Tanzania',
  TR: 'Turkey',
  PS: 'Palestine',
  BA: 'Bosnia & Herzegovina',
  CD: 'DR Congo',
  CG: 'Republic of the Congo',
  CI: 'Côte d’Ivoire',
  MM: 'Myanmar',
  MK: 'North Macedonia',
};

let regionDisplayNames: Intl.DisplayNames | null = null;
try {
  regionDisplayNames = new Intl.DisplayNames(['en'], { type: 'region' });
} catch {
  regionDisplayNames = null;
}

export function countryCodeToName(code: string): string {
  const trimmed = (code || '').trim();
  if (!trimmed) return '';
  if (trimmed.length > 2) return trimmed;
  const upper = trimmed.toUpperCase();
  if (COUNTRY_ALIAS_MAP[upper]) return COUNTRY_ALIAS_MAP[upper];
  if (/^[A-Z]{2}$/.test(upper) && regionDisplayNames) {
    try {
      const resolved = regionDisplayNames.of(upper);
      if (resolved && resolved !== upper) return resolved;
    } catch {
      // fall through
    }
  }
  return upper;
}

export function reconstructOpenAlexAbstract(
  invertedIndex: Record<string, number[]> | null | undefined
): string | null {
  if (!invertedIndex || typeof invertedIndex !== 'object') return null;
  const wordsByPos: string[] = [];
  for (const [word, positions] of Object.entries(invertedIndex)) {
    if (!Array.isArray(positions)) continue;
    for (const pos of positions) {
      if (typeof pos === 'number' && pos >= 0 && pos < 5000) {
        wordsByPos[pos] = word;
      }
    }
  }
  const text = wordsByPos.filter(Boolean).join(' ').trim();
  return text.length > 20 ? text : null;
}

interface S2WorkResponse {
  paperId?: string;
  title?: string;
  year?: number;
  abstract?: string | null;
  url?: string;
  authors?: { name?: string }[];
  fieldsOfStudy?: string[] | null;
  s2FieldsOfStudy?: { category?: string }[] | null;
  externalIds?: { DOI?: string; ArXiv?: string } | null;
}

interface S2CitationContextItem {
  contexts?: string[];
  intents?: string[];
  isInfluential?: boolean;
  citingPaper?: {
    paperId?: string;
    title?: string;
    year?: number;
    url?: string;
    authors?: { name?: string }[];
    fieldsOfStudy?: string[] | null;
    s2FieldsOfStudy?: { category?: string }[] | null;
    externalIds?: { DOI?: string } | null;
  };
}

interface OpenAlexWorkResponse {
  id?: string;
  doi?: string;
  title?: string;
  publication_year?: number;
  abstract_inverted_index?: Record<string, number[]> | null;
  primary_topic?: { display_name?: string; subfield?: { display_name?: string }; field?: { display_name?: string } } | null;
  topics?: { display_name?: string; field?: { display_name?: string } }[];
  concepts?: { display_name?: string; level?: number }[];
  authorships?: {
    author?: { display_name?: string };
    countries?: string[];
    institutions?: { display_name?: string; country_code?: string }[];
  }[];
}

export async function enrichWorksWithExternalProviders(
  works: Work[],
  targetYear: number,
  options?: {
    fetchFn?: FetchFunction;
    maxWorks?: number;
    shouldCancel?: () => boolean;
  }
): Promise<{
  evidences: Evidence[];
  semanticScholarUsed: boolean;
  openAlexUsed: boolean;
  enrichedCount: number;
}> {
  const cfg = getConfig();
  const fetchFn = options?.fetchFn || globalThis.fetch;
  const maxWorks = options?.maxWorks ?? cfg.maxEnrichmentWorks;
  const evidences: Evidence[] = [];
  let semanticScholarUsed = false;
  let openAlexUsed = false;
  let enrichedCount = 0;

  // Prioritize targetYear citing works first (for affiliation geography), then targetYear researcher works missing abstracts
  const prioritized = [...works].sort((a, b) => {
    const aScore =
      (!a.isResearcherWork && a.publicationYear === targetYear ? 200 : 0) +
      (a.isResearcherWork && a.publicationYear === targetYear && !a.abstract ? 50 : 0) +
      Math.min(20, a.lifetimeCitations || 0);
    const bScore =
      (!b.isResearcherWork && b.publicationYear === targetYear ? 200 : 0) +
      (b.isResearcherWork && b.publicationYear === targetYear && !b.abstract ? 50 : 0) +
      Math.min(20, b.lifetimeCitations || 0);
    return bScore - aScore;
  });

  const subset = prioritized.slice(0, maxWorks);

  for (const work of subset) {
    if (options?.shouldCancel?.()) break;

    // Try OpenAlex enrichment (author institution countries, topic hierarchy, and fallback abstracts)
    try {
      const oaData = await fetchOpenAlexMatch(work, fetchFn, cfg.openAlexMailto);
      if (oaData && oaData.id) {
        const matchCheck = evaluateWorkMatch(
          {
            title: work.title,
            authors: work.authors,
            publicationYear: work.publicationYear,
            doi: work.doi,
          },
          {
            title: oaData.title || '',
            authors: (oaData.authorships || [])
              .map((a) => a.author?.display_name || '')
              .filter(Boolean),
            publicationYear: oaData.publication_year ?? null,
            doi: oaData.doi || null,
          }
        );

        if (matchCheck.matches) {
          openAlexUsed = true;
          enrichedCount++;
          work.providerIds.openAlexId = oaData.id;
          if (!work.doi && oaData.doi) {
            work.doi = normalizeDoi(oaData.doi);
          }

          if (!work.abstract && oaData.abstract_inverted_index) {
            const reconstructed = reconstructOpenAlexAbstract(oaData.abstract_inverted_index);
            if (reconstructed) {
              work.abstract = reconstructed;
              evidences.push({
                id: `ev_abs_oa_${work.id}`,
                type: 'publication_abstract',
                exactPassage: reconstructed,
                intentLabel: null,
                sourceWorkIds: [work.id],
                sourceUrl: oaData.id,
                locator: 'Abstract (OpenAlex)',
                provider: 'openalex',
                retrievedAt: new Date().toISOString(),
              });
            }
          }

          const oaTopics = new Set<string>(work.topics);
          if (oaData.primary_topic?.field?.display_name) {
            oaTopics.add(oaData.primary_topic.field.display_name);
          }
          if (oaData.primary_topic?.display_name) {
            oaTopics.add(oaData.primary_topic.display_name);
          }
          for (const t of (oaData.topics || []).slice(0, 3)) {
            if (t.field?.display_name) oaTopics.add(t.field.display_name);
            if (t.display_name) oaTopics.add(t.display_name);
          }
          work.topics = [...oaTopics];

          // Extract affiliation countries AND country-scoped institutions
          const countries = new Set<string>(work.authorCountries);
          const instsAll = new Set<string>(work.authorInstitutions || []);
          const instsByCountry: Record<string, string[]> = {
            ...(work.authorInstitutionsByCountry || {}),
          };
          for (const auth of oaData.authorships || []) {
            const authCountries = (auth.countries || []).map((c) => countryCodeToName(c)).filter(Boolean);
            for (const c of authCountries) countries.add(c);
            for (const inst of auth.institutions || []) {
              const instName = (inst.display_name || '').trim();
              const instCountry = inst.country_code
                ? countryCodeToName(inst.country_code)
                : authCountries.length === 1
                  ? authCountries[0]
                  : '';
              if (instCountry) countries.add(instCountry);
              if (instName.length > 2) {
                instsAll.add(instName);
                if (instCountry) {
                  const arr = instsByCountry[instCountry] || [];
                  if (!arr.includes(instName)) arr.push(instName);
                  instsByCountry[instCountry] = arr;
                }
              }
            }
          }
          work.authorCountries = [...countries];
          work.authorInstitutions = [...instsAll].slice(0, 12);
          if (Object.keys(instsByCountry).length > 0) {
            work.authorInstitutionsByCountry = instsByCountry;
          }

          if (work.authorCountries.length > 0 && !work.isResearcherWork && work.publicationYear === targetYear) {
            evidences.push({
              id: `ev_geo_${work.id}`,
              type: 'affiliation_geography',
              exactPassage: `Author institutional affiliations in ${work.authorCountries.join(', ')}`,
              intentLabel: null,
              sourceWorkIds: [work.id],
              citingWorkId: work.id,
              sourceUrl: oaData.id,
              locator: 'OpenAlex Authorship Affiliations',
              provider: 'openalex',
              retrievedAt: new Date().toISOString(),
            });
          }

          if (!work.sourceLinks.some((l) => l.url === oaData.id)) {
            work.sourceLinks.push({
              provider: 'openalex',
              url: oaData.id,
              label: 'OpenAlex',
            });
          }
        }
      }
    } catch {
      // Non-fatal
    }
  }

  return {
    evidences,
    semanticScholarUsed,
    openAlexUsed,
    enrichedCount,
  };
}

async function fetchSemanticScholarMatch(
  work: Work,
  fetchFn: FetchFunction,
  apiKey: string
): Promise<S2WorkResponse | null> {
  const cacheEntity = work.doi ? `doi:${work.doi}` : `title:${work.normalizedTitle.slice(0, 60)}`;
  const cached = getCachedProviderResponse<S2WorkResponse>({
    provider: 'semantic_scholar_work',
    entityId: cacheEntity,
    queryYear: work.publicationYear,
    paginationScope: 'single',
  });
  if (cached) return cached.payload;

  const headers: Record<string, string> = { Accept: 'application/json' };
  if (apiKey) headers['x-api-key'] = apiKey;

  const fields = 'paperId,title,year,abstract,url,authors,fieldsOfStudy,s2FieldsOfStudy,externalIds';
  let url: string;
  if (work.doi) {
    url = `https://api.semanticscholar.org/graph/v1/paper/DOI:${encodeURIComponent(work.doi)}?fields=${fields}`;
  } else {
    url = `https://api.semanticscholar.org/graph/v1/paper/search?query=${encodeURIComponent(work.title)}&limit=1&fields=${fields}`;
  }

  if (fetchFn === globalThis.fetch) {
    await waitForS2RateSlot();
  }
  const res = await fetchFn(url, { headers });
  if (res.status === 429 && fetchFn === globalThis.fetch) {
    noteS2Cooldown(1800);
  }
  if (!res.ok) return null;
  const raw = (await res.json()) as Record<string, unknown>;
  const item: S2WorkResponse | null = work.doi
    ? (raw as S2WorkResponse)
    : Array.isArray(raw.data) && raw.data.length > 0
      ? (raw.data[0] as S2WorkResponse)
      : null;

  if (item && item.paperId) {
    setCachedProviderResponse({
      provider: 'semantic_scholar_work',
      entityId: cacheEntity,
      queryYear: work.publicationYear,
      paginationScope: 'single',
      payload: item,
    });
  }
  return item;
}

async function fetchSemanticScholarContexts(
  paperId: string,
  targetYear: number,
  fetchFn: FetchFunction,
  apiKey: string
): Promise<S2CitationContextItem[]> {
  const cached = getCachedProviderResponse<S2CitationContextItem[]>({
    provider: 'semantic_scholar_contexts',
    entityId: paperId,
    queryYear: targetYear,
    paginationScope: 'limit_50',
  });
  if (cached) return cached.payload;

  const headers: Record<string, string> = { Accept: 'application/json' };
  if (apiKey) headers['x-api-key'] = apiKey;

  const fields =
    'contexts,intents,isInfluential,citingPaper.paperId,citingPaper.title,citingPaper.year,citingPaper.url,citingPaper.authors,citingPaper.fieldsOfStudy,citingPaper.s2FieldsOfStudy,citingPaper.externalIds';
  const url = `https://api.semanticscholar.org/graph/v1/paper/${encodeURIComponent(paperId)}/citations?fields=${fields}&limit=50`;

  if (fetchFn === globalThis.fetch) {
    await waitForS2RateSlot();
  }
  const res = await fetchFn(url, { headers });
  if (res.status === 429 && fetchFn === globalThis.fetch) {
    noteS2Cooldown(1800);
  }
  if (!res.ok) return [];
  const raw = (await res.json()) as { data?: S2CitationContextItem[] };
  const items = Array.isArray(raw.data) ? raw.data : [];

  setCachedProviderResponse({
    provider: 'semantic_scholar_contexts',
    entityId: paperId,
    queryYear: targetYear,
    paginationScope: 'limit_50',
    payload: items,
  });

  return items;
}

async function fetchOpenAlexMatch(
  work: Work,
  fetchFn: FetchFunction,
  mailto: string
): Promise<OpenAlexWorkResponse | null> {
  const cacheEntity = work.doi ? `doi:${work.doi}` : `title:${work.normalizedTitle.slice(0, 60)}`;
  const cached = getCachedProviderResponse<OpenAlexWorkResponse>({
    provider: 'openalex_work',
    entityId: cacheEntity,
    queryYear: work.publicationYear,
    paginationScope: 'single',
  });
  if (cached) return cached.payload;

  const mailParam = mailto ? `&mailto=${encodeURIComponent(mailto)}` : '';
  let url: string;
  if (work.doi) {
    url = `https://api.openalex.org/works/https://doi.org/${encodeURIComponent(work.doi)}?select=id,doi,title,publication_year,abstract_inverted_index,primary_topic,topics,concepts,authorships${mailParam}`;
  } else {
    url = `https://api.openalex.org/works?search=${encodeURIComponent(work.title)}&per-page=1&select=id,doi,title,publication_year,abstract_inverted_index,primary_topic,topics,concepts,authorships${mailParam}`;
  }

  const res = await fetchFn(url, { headers: getOpenAlexRequestHeaders() });
  if (!res.ok) return null;
  const raw = (await res.json()) as Record<string, unknown>;
  const item: OpenAlexWorkResponse | null = work.doi
    ? (raw as OpenAlexWorkResponse)
    : Array.isArray(raw.results) && raw.results.length > 0
      ? (raw.results[0] as OpenAlexWorkResponse)
      : null;

  if (item && item.id) {
    setCachedProviderResponse({
      provider: 'openalex_work',
      entityId: cacheEntity,
      queryYear: work.publicationYear,
      paginationScope: 'single',
      payload: item,
    });
  }
  return item;
}
