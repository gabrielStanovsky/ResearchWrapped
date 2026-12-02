import { getConfig, getOpenAlexRequestHeaders } from '../config.ts';
import { getCachedProviderResponse, sanitizeSecrets, setCachedProviderResponse } from '../db.ts';
import { normalizeTitle } from '../pipeline/normalize.ts';
import {
  enrichAndCleanAuthorProfile,
  fetchGoogleScholarProfileDirect,
} from './multiPlatform.ts';

export type FetchFunction = typeof globalThis.fetch;

export interface ParsedSemanticScholarUrl {
  valid: boolean;
  authorId: string;
  canonicalUrl: string;
  resolvedUrl?: string;
  submittedUrl: string;
  isLegacyScholarUrl?: boolean;
  code?: 'LEGACY_GOOGLE_SCHOLAR_URL' | 'INVALID_S2_URL';
  error?: string;
}

const S2_HOST_REGEX = /^(www\.)?semanticscholar\.org$/i;
const GOOGLE_SCHOLAR_HOST_REGEX = /^scholar\.google\.(com|co\.[a-z]{2}|com\.[a-z]{2}|[a-z]{2,3})$/i;
const S2_AUTHOR_ID_REGEX = /^(\d{2,24}|DEMO_[A-Z0-9_]+|[A-Za-z0-9_-]{4,24})$/;

export function parseAndCanonicalizeSemanticScholarUrl(
  rawInput: string
): ParsedSemanticScholarUrl {
  const trimmed = (rawInput || '').trim();
  if (!trimmed) {
    return {
      valid: false,
      authorId: '',
      canonicalUrl: '',
      submittedUrl: rawInput,
      code: 'INVALID_S2_URL',
      error:
        'Please enter a Semantic Scholar author profile URL (e.g., https://www.semanticscholar.org/author/Name/2157025).',
    };
  }

  let candidateUrl = trimmed;
  if (!/^https?:\/\//i.test(candidateUrl)) {
    if (/^(www\.)?semanticscholar\.org\//i.test(candidateUrl)) {
      candidateUrl = `https://${candidateUrl}`;
    } else if (/^scholar\.google\./i.test(candidateUrl)) {
      candidateUrl = `https://${candidateUrl}`;
    } else {
      return {
        valid: false,
        authorId: '',
        canonicalUrl: '',
        submittedUrl: rawInput,
        code: 'INVALID_S2_URL',
        error:
          'Invalid URL. Paste a full Semantic Scholar author profile link (e.g., https://www.semanticscholar.org/author/Name/2157025).',
      };
    }
  }

  let parsed: URL;
  try {
    parsed = new URL(candidateUrl);
  } catch {
    return {
      valid: false,
      authorId: '',
      canonicalUrl: '',
      submittedUrl: rawInput,
      code: 'INVALID_S2_URL',
      error: 'Malformed URL. Could not parse as a valid web address.',
    };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return {
      valid: false,
      authorId: '',
      canonicalUrl: '',
      submittedUrl: rawInput,
      code: 'INVALID_S2_URL',
      error: 'Only http:// or https:// Semantic Scholar author profile URLs are accepted.',
    };
  }

  // Support Google Scholar profile URLs (with ?user=<ID>) directly alongside Semantic Scholar URLs
  if (GOOGLE_SCHOLAR_HOST_REGEX.test(parsed.hostname)) {
    const gsUser = (parsed.searchParams.get('user') || '').trim();
    if (
      parsed.pathname.toLowerCase().includes('/citations') &&
      /^[A-Za-z0-9_-]{8,20}$/.test(gsUser)
    ) {
      const canonicalGsUrl = `https://scholar.google.com/citations?user=${encodeURIComponent(gsUser)}&hl=en`;
      return {
        valid: true,
        authorId: `gs:${gsUser}`,
        canonicalUrl: canonicalGsUrl,
        resolvedUrl: canonicalGsUrl,
        submittedUrl: trimmed,
      };
    }
    return {
      valid: false,
      authorId: '',
      canonicalUrl: '',
      submittedUrl: trimmed,
      isLegacyScholarUrl: true,
      code: 'LEGACY_GOOGLE_SCHOLAR_URL',
      error:
        'Please paste a full Google Scholar author profile URL including ?user=... (e.g., https://scholar.google.com/citations?user=vhP-tlcAAAAJ) or a Semantic Scholar author URL (https://www.semanticscholar.org/author/...).',
    };
  }

  if (!S2_HOST_REGEX.test(parsed.hostname)) {
    return {
      valid: false,
      authorId: '',
      canonicalUrl: '',
      submittedUrl: rawInput,
      code: 'INVALID_S2_URL',
      error:
        'URL must be on semanticscholar.org (e.g., https://www.semanticscholar.org/author/Name/2157025). Arbitrary external URLs are not fetched.',
    };
  }

  // Expected path shapes:
  // /author/<slug>/<authorId>
  // /author/<authorId>
  const segments = parsed.pathname
    .split('/')
    .map((s) => decodeURIComponent(s.trim()))
    .filter(Boolean);

  if (segments.length < 2 || segments[0].toLowerCase() !== 'author') {
    return {
      valid: false,
      authorId: '',
      canonicalUrl: '',
      submittedUrl: rawInput,
      code: 'INVALID_S2_URL',
      error:
        'URL must point to a Semantic Scholar author profile (/author/<Name>/<AuthorID> or /author/<AuthorID>), not a paper or search page.',
    };
  }

  const rawAuthorId = segments[segments.length - 1];
  if (!rawAuthorId || !S2_AUTHOR_ID_REGEX.test(rawAuthorId) || segments.length > 3) {
    return {
      valid: false,
      authorId: '',
      canonicalUrl: '',
      submittedUrl: rawInput,
      code: 'INVALID_S2_URL',
      error:
        'Could not extract a valid Semantic Scholar author ID from the URL. Expected /author/<Name>/<NumericID> or /author/<NumericID>.',
    };
  }

  // In live URLs with a name slug (/author/Name/12345), the trailing segment must be numeric (or DEMO_*)
  if (segments.length === 3 && !/^(\d+|DEMO_[A-Z0-9_]+)$/.test(rawAuthorId)) {
    return {
      valid: false,
      authorId: '',
      canonicalUrl: '',
      submittedUrl: rawInput,
      code: 'INVALID_S2_URL',
      error:
        'The trailing author identifier in the Semantic Scholar URL must be a numeric author ID (e.g., /author/Jane-Doe/1234567).',
    };
  }

  const canonicalUrl = `https://www.semanticscholar.org/author/${encodeURIComponent(rawAuthorId)}`;
  const mergeParam = (parsed.searchParams.get('merge') || '').trim();
  const extraMergeIds = mergeParam
    ? [
        ...new Set(
          mergeParam
            .split(',')
            .map((id) => id.trim())
            .filter((id) => /^\d{2,24}$/.test(id) && id !== rawAuthorId)
        ),
      ].slice(0, 5)
    : [];
  const combinedAuthorId =
    extraMergeIds.length > 0 ? `${rawAuthorId}+${extraMergeIds.join('+')}` : rawAuthorId;
  const resolvedUrl =
    extraMergeIds.length > 0
      ? `${canonicalUrl}?merge=${extraMergeIds.map(encodeURIComponent).join(',')}`
      : canonicalUrl;

  return {
    valid: true,
    authorId: combinedAuthorId,
    canonicalUrl,
    resolvedUrl,
    submittedUrl: trimmed,
  };
}

export class SemanticScholarProviderError extends Error {
  code:
    | 'AUTHOR_NOT_FOUND'
    | 'RATE_LIMITED'
    | 'TIMEOUT'
    | 'UNAUTHORIZED'
    | 'UPSTREAM_ERROR';
  recoverable: boolean;

  constructor(
    code: SemanticScholarProviderError['code'],
    message: string,
    recoverable = true
  ) {
    super(String(sanitizeSecrets(message)));
    this.name = 'SemanticScholarProviderError';
    this.code = code;
    this.recoverable = recoverable;
  }
}

export interface RawS2PaperRecord {
  paperId: string;
  corpusId: string | null;
  title: string;
  url: string;
  abstract: string | null;
  venue: string | null;
  year: number | null;
  citationCount: number;
  influentialCitationCount: number;
  authors: string[];
  topics: string[];
  doi: string | null;
  arxivId: string | null;
}

export interface AuthorEnrichmentSummary {
  s2PaperCount: number;
  verifiedGsAddedCount: number;
  verifiedOaAddedCount: number;
  verifiedArxivAddedCount: number;
  gsVerified: boolean;
}

export interface RawS2AuthorProfile {
  authorId: string;
  name: string;
  affiliations: string[];
  affiliation: string | null;
  url: string;
  paperCount: number;
  citationCount: number;
  hIndex: number | null;
  papers: RawS2PaperRecord[];
  interests: string[];
  paginationTruncated: boolean;
  retrievedAt: string;
  enrichmentSummary?: AuthorEnrichmentSummary;
}

export interface RawS2CitingPaper {
  paperId: string;
  corpusId: string | null;
  title: string;
  url: string;
  venue: string | null;
  year: number | null;
  authors: string[];
  topics: string[];
  doi: string | null;
  arxivId: string | null;
  contexts: string[];
  intents: string[];
  isInfluential: boolean;
}

export interface RawS2PaperCitationsResult {
  citedPaperId: string;
  queryYear: number;
  citingPapersInY: RawS2CitingPaper[];
  citingPapersInPrevYear: RawS2CitingPaper[];
  excludedUnknownYearCount: number;
  paginationTruncated: boolean;
  retrievedAt: string;
}

export interface S2AuthorSearchPaperPreview {
  title: string;
  year: number | null;
  venue: string | null;
  citationCount: number;
}

export interface S2AuthorSearchShardPreview {
  authorId: string;
  name: string;
  affiliations: string[];
  paperCount: number;
  citationCount: number;
  hIndex: number | null;
  url: string;
  fields?: string[];
  topVenues?: string[];
  yearRange?: string | null;
  topPapers?: S2AuthorSearchPaperPreview[];
}

export interface S2AuthorSearchCandidate {
  authorId: string;
  mergedAuthorIds?: string[];
  mergedProfiles?: S2AuthorSearchShardPreview[];
  name: string;
  affiliations: string[];
  paperCount: number;
  citationCount: number;
  hIndex: number | null;
  url: string;
  homepage?: string | null;
  fields?: string[];
  topVenues?: string[];
  yearRange?: string | null;
  topPapers?: S2AuthorSearchPaperPreview[];
}

export function extractDoiFromExternalIds(
  externalIds: Record<string, unknown> | null | undefined,
  fallbackUrl?: string | null
): string | null {
  if (externalIds && typeof externalIds.DOI === 'string' && externalIds.DOI.trim()) {
    return externalIds.DOI.trim().toLowerCase();
  }
  if (fallbackUrl) {
    const m = fallbackUrl.match(/\b(10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+)\b/);
    if (m) return m[1].replace(/[.,;)]+$/, '').toLowerCase();
  }
  return null;
}

export function extractTopicsFromS2Item(item: Record<string, unknown>): string[] {
  const topics = new Set<string>();
  if (Array.isArray(item.fieldsOfStudy)) {
    for (const f of item.fieldsOfStudy) {
      if (typeof f === 'string' && f.trim()) topics.add(f.trim());
    }
  }
  if (Array.isArray(item.s2FieldsOfStudy)) {
    for (const f of item.s2FieldsOfStudy) {
      const cat = (f as { category?: string })?.category;
      if (typeof cat === 'string' && cat.trim()) topics.add(cat.trim());
    }
  }
  return [...topics];
}

export function parseS2Authors(rawAuthors: unknown): string[] {
  if (!Array.isArray(rawAuthors)) return [];
  return rawAuthors
    .map((a) =>
      typeof a === 'string'
        ? a.trim()
        : String((a as { name?: string })?.name || '').trim()
    )
    .filter(Boolean);
}

export async function runWithBoundedConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
  shouldAbort?: () => boolean
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let cursor = 0;
  const limit = Math.max(1, Math.min(concurrency, items.length || 1));

  async function next(): Promise<void> {
    while (cursor < items.length) {
      if (shouldAbort?.()) return;
      const idx = cursor++;
      results[idx] = await worker(items[idx], idx);
    }
  }

  await Promise.all(Array.from({ length: limit }, () => next()));
  return results;
}

let s2PaceQueue: Promise<void> = Promise.resolve();
let s2NextAllowedAt = 0;

export function resetS2PacerForTests(): void {
  s2PaceQueue = Promise.resolve();
  s2NextAllowedAt = 0;
}

export function noteS2Cooldown(waitMs: number): void {
  if (!Number.isFinite(waitMs) || waitMs <= 0) return;
  const target = Date.now() + waitMs;
  if (target > s2NextAllowedAt) {
    s2NextAllowedAt = target;
  }
}

/**
 * Serializes live Semantic Scholar API requests through a single async queue so
 * concurrent searches, merged shards, batch lookups, and enrichment calls never
 * burst simultaneously into Semantic Scholar's rate-limit window.
 */
export async function waitForS2RateSlot(options?: {
  minIntervalMs?: number;
}): Promise<void> {
  const cfg = getConfig();
  const minIntervalMs =
    typeof options?.minIntervalMs === 'number' && options.minIntervalMs >= 0
      ? options.minIntervalMs
      : cfg.semanticScholarApiKey
        ? Math.max(250, Math.round(1050 / Math.max(1, cfg.s2Concurrency)))
        : 1150;

  let releaseNext!: () => void;
  const prevTurn = s2PaceQueue;
  s2PaceQueue = new Promise<void>((resolve) => {
    releaseNext = resolve;
  });

  await prevTurn;
  try {
    const now = Date.now();
    const delayMs = s2NextAllowedAt - now;
    if (delayMs > 0) {
      await new Promise((r) => setTimeout(r, delayMs));
    }
    s2NextAllowedAt = Math.max(s2NextAllowedAt, Date.now() + minIntervalMs);
  } finally {
    releaseNext();
  }
}

export function isS2AvailabilityErrorCode(code: string | null | undefined): boolean {
  return (
    code === 'RATE_LIMITED' ||
    code === 'UPSTREAM_ERROR' ||
    code === 'TIMEOUT' ||
    code === 'NETWORK_ERROR'
  );
}

export function getFriendlyS2OutageMessage(code: string | null | undefined): string {
  if (code === 'RATE_LIMITED') {
    return "Good research takes patience — Semantic Scholar's archive is swamped with requests right now. Grab a coffee and try again in a minute or two!";
  }
  return "Good research takes patience — Semantic Scholar is taking a brief sabbatical right now. Please check back in a few minutes and we'll get your issue to press!";
}

async function fetchS2JsonWithRetry(
  url: string,
  fetchFn: FetchFunction,
  options?: {
    maxRetries?: number;
    timeoutMs?: number;
  }
): Promise<Record<string, unknown>> {
  const cfg = getConfig();
  const isLiveDefaultFetch = fetchFn === globalThis.fetch;
  const maxRetries = options?.maxRetries ?? (isLiveDefaultFetch ? 4 : 3);
  const timeoutMs = options?.timeoutMs ?? cfg.s2RequestTimeoutMs;
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  if (cfg.semanticScholarApiKey) {
    headers['x-api-key'] = cfg.semanticScholarApiKey;
  }

  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (isLiveDefaultFetch) {
      await waitForS2RateSlot();
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const res = await fetchFn(url, {
        headers,
        signal: controller.signal,
      });

      if (res.status === 429) {
        const retryAfterHeader = res.headers?.get?.('retry-after');
        const retrySec = retryAfterHeader ? Number(retryAfterHeader) : NaN;
        const jitterMs = isLiveDefaultFetch ? Math.floor(Math.random() * 350) : 0;
        const defaultBackoff = isLiveDefaultFetch
          ? 1600 * Math.pow(1.8, attempt) + jitterMs
          : 650 * Math.pow(1.8, attempt);
        const waitMs =
          Number.isFinite(retrySec) && retrySec > 0
            ? Math.min(isLiveDefaultFetch ? 10000 : 4000, retrySec * 1000)
            : defaultBackoff;

        if (isLiveDefaultFetch) {
          noteS2Cooldown(waitMs);
        }

        if (attempt < maxRetries) {
          if (!isLiveDefaultFetch) {
            await new Promise((r) => setTimeout(r, waitMs));
          }
          continue;
        }
        throw new SemanticScholarProviderError(
          'RATE_LIMITED',
          'Semantic Scholar API rate limit reached (HTTP 429).',
          true
        );
      }

      if (res.status === 401 || res.status === 403) {
        throw new SemanticScholarProviderError(
          'UNAUTHORIZED',
          'Semantic Scholar rejected the configured SEMANTIC_SCHOLAR_API_KEY (HTTP 401/403). Check .env or leave SEMANTIC_SCHOLAR_API_KEY blank to use the public API.',
          false
        );
      }

      if (res.status === 404) {
        throw new SemanticScholarProviderError(
          'AUTHOR_NOT_FOUND',
          'Semantic Scholar author or paper record was not found (HTTP 404).',
          false
        );
      }

      if (!res.ok) {
        throw new SemanticScholarProviderError(
          'UPSTREAM_ERROR',
          `Semantic Scholar API returned HTTP ${res.status}.`,
          true
        );
      }

      const data = (await res.json()) as Record<string, unknown>;
      return data;
    } catch (err) {
      lastError = err;
      if ((err as Error)?.name === 'AbortError') {
        lastError = new SemanticScholarProviderError(
          'TIMEOUT',
          `Semantic Scholar API request timed out after ${timeoutMs}ms.`,
          true
        );
      }
      if (err instanceof SemanticScholarProviderError && !err.recoverable) {
        throw err;
      }
      if (attempt < maxRetries) {
        await new Promise((r) => setTimeout(r, 350 * (attempt + 1)));
      }
    } finally {
      clearTimeout(timer);
    }
  }

  if (lastError instanceof SemanticScholarProviderError) throw lastError;
  throw new SemanticScholarProviderError(
    'UPSTREAM_ERROR',
    `Failed to reach Semantic Scholar API: ${(lastError as Error)?.message || 'Network error'}`,
    true
  );
}

function normalizePersonTokens(name: string): string[] {
  return (name || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z\s-]/g, ' ')
    .split(/\s+/)
    .map((t) => t.trim())
    .filter(Boolean);
}

function getCanonicalFirstLastKey(name: string): string {
  const toks = normalizePersonTokens(name);
  if (toks.length < 2) return '';
  const first = toks[0];
  const last = toks[toks.length - 1];
  if (first.length < 2 || last.length < 2) return '';
  return `${first}|${last}`;
}

function isMalformedS2AuthorName(name: string): boolean {
  const trimmed = (name || '').trim();
  if (!trimmed) return true;
  // Filter S2 parsing artifacts like "Luke Zettlemoyer. 2022a" or 5+ concatenated tokens
  if (/(?:19|20)\d{2}/.test(trimmed)) return true;
  if (trimmed.split(/\s+/).length >= 5) return true;
  return false;
}

function scoreS2AuthorCandidate(cand: S2AuthorSearchCandidate, query: string): number {
  const qToks = normalizePersonTokens(query);
  const cToks = normalizePersonTokens(cand.name);
  const qFirst = qToks[0] || '';
  const qLast = qToks[qToks.length - 1] || '';
  const cFirst = cToks[0] || '';
  const cLast = cToks[cToks.length - 1] || '';

  let nameScore = 0;
  if (qToks.length >= 2 && cToks.length >= 2) {
    const qStripped = [qFirst, qLast].join(' ');
    const cStripped = [cFirst, cLast].join(' ');
    const qFirstCollapsed = qToks.slice(0, -1).join('').replace(/-/g, '');
    const cFirstCollapsed = cToks.slice(0, -1).join('').replace(/-/g, '');
    const qLastCollapsed = qLast.replace(/-/g, '');
    const cLastCollapsed = cLast.replace(/-/g, '');
    if (cToks.join(' ') === qToks.join(' ')) {
      nameScore = 55;
    } else if (cStripped === qStripped || (cLastCollapsed === qLastCollapsed && cFirstCollapsed === qFirstCollapsed)) {
      nameScore = 48; // e.g. "Luke S. Zettlemoyer" or "Ye-Jin Choi" for "Yejin Choi"
    } else if (cLast === qLast && cFirst && qFirst && cFirst[0] === qFirst[0]) {
      nameScore = 24; // e.g. "R. Schwartz" or "S. Swayamdipta"
    } else if (cLast === qLast && cFirst && qFirst && cFirst[0] !== qFirst[0]) {
      nameScore = -25; // e.g. "M. Schwartz" when user specifically typed "Roy Schwartz"
    } else if (cLast === qLast) {
      nameScore = 4;
    } else if (cFirst === qLast || cLast === qFirst) {
      nameScore = -20; // e.g. "Z. Luke" for "Luke Zettlemoyer"
    }
  } else if (qToks.length === 1 && cToks.includes(qFirst)) {
    nameScore = 25;
  }

  const citeScore = Math.log10(Math.max(0, cand.citationCount) + 1) * 14;
  const paperScore = Math.log10(Math.max(0, cand.paperCount) + 1) * 6;
  const affilBonus = cand.affiliations.length > 0 ? 6 : 0;
  const hIndexBonus = cand.hIndex ? Math.min(10, cand.hIndex / 12) : 0;
  return nameScore + citeScore + paperScore + affilBonus + hIndexBonus;
}

export function rankAndDedupeAuthorCandidates(
  rawCandidates: S2AuthorSearchCandidate[],
  query: string,
  limit: number,
  options?: { afterShardMerge?: boolean }
): S2AuthorSearchCandidate[] {
  const cleaned = rawCandidates.filter((c) => !isMalformedS2AuthorName(c.name));
  const qToks = normalizePersonTokens(query);
  const firstInitialMatched =
    qToks.length >= 2
      ? cleaned.filter((c) => {
          const ct = normalizePersonTokens(c.name);
          return ct.length >= 2 && ct[ct.length - 1] === qToks[qToks.length - 1] && ct[0]?.[0] === qToks[0]?.[0];
        })
      : [];
  const pool =
    firstInitialMatched.length > 0
      ? firstInitialMatched
      : cleaned.length > 0
        ? cleaned
        : rawCandidates;

  const ranked = [...pool].sort(
    (a, b) =>
      scoreS2AuthorCandidate(b, query) - scoreS2AuthorCandidate(a, query) ||
      b.citationCount - a.citationCount ||
      b.paperCount - a.paperCount
  );

  // Collapse obvious S2 auto-created fragments & 1-paper stubs when a strong canonical profile matches
  const dominantByKey = new Map<string, S2AuthorSearchCandidate>();
  const topCandidate = ranked[0] || null;
  const deduped: S2AuthorSearchCandidate[] = [];

  for (const cand of ranked) {
    // Drop 1–2 paper unaffiliated parse-noise rows when a strong verified profile already matched
    if (
      topCandidate &&
      cand !== topCandidate &&
      topCandidate.citationCount >= 500 &&
      topCandidate.paperCount >= 25 &&
      cand.affiliations.length === 0 &&
      cand.paperCount <= 3 &&
      cand.citationCount <= 25
    ) {
      continue;
    }

    const key = getCanonicalFirstLastKey(cand.name);
    if (key && dominantByKey.has(key)) {
      const dom = dominantByKey.get(key)!;
      const domAffilWords = new Set(
        dom.affiliations
          .join(' ')
          .toLowerCase()
          .split(/[^a-z]+/)
          .filter((w) => w.length >= 4)
      );
      const sharesAffil =
        cand.affiliations.length === 0 ||
        cand.affiliations.some((af) =>
          af
            .toLowerCase()
            .split(/[^a-z]+/)
            .some((w) => domAffilWords.has(w))
        );
      const domFields = new Set((dom.fields || []).map((f) => f.toLowerCase()));
      const candFields = (cand.fields || []).map((f) => f.toLowerCase());
      const fieldsConflict =
        domFields.size > 0 &&
        candFields.length > 0 &&
        !candFields.some((f) => domFields.has(f));

      // After mergeSamePersonAuthorShards has already evaluated papers & co-authors, do not drop
      // distinct multi-paper homonyms that were deliberately kept separate (e.g. two CS researchers
      // sharing a name with different citation scales and empty S2 affiliations).
      const keptDistinctByShardMerge =
        Boolean(options?.afterShardMerge) &&
        cand.paperCount >= 4 &&
        (dom.topPapers?.length ?? 0) > 0 &&
        (cand.topPapers?.length ?? 0) > 0;

      const isMinorFragment =
        !keptDistinctByShardMerge &&
        !fieldsConflict &&
        dom.citationCount >= 500 &&
        dom.paperCount >= 25 &&
        sharesAffil &&
        cand.citationCount < dom.citationCount * 0.2 &&
        cand.paperCount < dom.paperCount * 0.5;
      if (isMinorFragment) {
        continue;
      }
    } else if (key) {
      dominantByKey.set(key, cand);
    }

    deduped.push(cand);
    if (deduped.length >= limit) break;
  }

  return deduped;
}

function shortenVenueForPreview(rawVenue: string): string {
  const v = (rawVenue || '').trim();
  if (!v) return '';
  if (/^arxiv(\.org)?$/i.test(v)) return 'arXiv';
  const rules: Array<[RegExp, string]> = [
    [/North American Chapter of the Association for Computational Linguistics/i, 'NAACL'],
    [/Conference on Empirical Methods in Natural Language Processing/i, 'EMNLP'],
    [/Annual Meeting of the Association for Computational Linguistics/i, 'ACL'],
    [/Transactions of the Association for Computational Linguistics/i, 'TACL'],
    [/European Chapter of the Association for Computational Linguistics/i, 'EACL'],
    [/Conference on Language Modeling/i, 'COLM'],
    [/Neural Information Processing Systems/i, 'NeurIPS'],
    [/International Conference on Machine Learning/i, 'ICML'],
    [/International Conference on Learning Representations/i, 'ICLR'],
    [/Computer Vision and Pattern Recognition/i, 'CVPR'],
    [/Foundations of Computer Science/i, 'FOCS'],
    [/Symposium on (?:the )?Theory of Computing/i, 'STOC'],
    [/Symposium on Discrete Algorithms/i, 'SODA'],
    [/Computational Learning Theory/i, 'COLT'],
    [/Communications of the ACM/i, 'CACM'],
    [/AAAI Conference on Artificial Intelligence/i, 'AAAI'],
    [/International Joint Conference on Artificial Intelligence/i, 'IJCAI'],
  ];
  for (const [rx, abbr] of rules) {
    if (rx.test(v)) return abbr;
  }
  return v.length > 36 ? `${v.slice(0, 34).trim()}…` : v;
}

function summarizeCandidatePapersForDisambiguation(
  rawPapers: unknown
): Pick<S2AuthorSearchCandidate, 'fields' | 'topVenues' | 'yearRange' | 'topPapers'> {
  const items = Array.isArray(rawPapers) ? rawPapers : [];
  if (items.length === 0) {
    return { fields: [], topVenues: [], yearRange: null, topPapers: [] };
  }

  const fieldCounts = new Map<string, number>();
  const venueCounts = new Map<string, number>();
  let minYr = Infinity;
  let maxYr = -Infinity;

  const parsedPapers: Array<{
    title: string;
    year: number | null;
    venue: string | null;
    citationCount: number;
  }> = [];

  for (const raw of items) {
    const r = raw as Record<string, unknown>;
    const title = String(r.title || '').trim();
    if (!title) continue;
    const yr = typeof r.year === 'number' && r.year >= 1950 && r.year <= 2035 ? r.year : null;
    if (yr !== null) {
      if (yr < minYr) minYr = yr;
      if (yr > maxYr) maxYr = yr;
    }
    const cites = typeof r.citationCount === 'number' ? r.citationCount : 0;
    const rawVenue = typeof r.venue === 'string' ? r.venue.trim() : '';
    const shortVenue = shortenVenueForPreview(rawVenue);
    const weight = cites >= 20 ? 2 : 1;

    if (shortVenue && shortVenue.toLowerCase() !== 'arxiv') {
      venueCounts.set(shortVenue, (venueCounts.get(shortVenue) || 0) + weight);
    }

    const paperFields = extractTopicsFromS2Item(r);
    for (const f of paperFields) {
      fieldCounts.set(f, (fieldCounts.get(f) || 0) + weight);
    }

    parsedPapers.push({
      title,
      year: yr,
      venue: shortVenue || null,
      citationCount: cites,
    });
  }

  const fields = [...fieldCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([f]) => f);

  const topVenues = [...venueCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([v]) => v);

  const byCites = [...parsedPapers].sort(
    (a, b) => b.citationCount - a.citationCount || (b.year || 0) - (a.year || 0)
  );
  const topPapers: S2AuthorSearchPaperPreview[] = [];
  const seenKeys = new Set<string>();
  for (const p of byCites) {
    const k = normalizeTitle(p.title);
    if (!k || seenKeys.has(k)) continue;
    seenKeys.add(k);
    topPapers.push(p);
    if (topPapers.length >= 2) break;
  }

  const yearRange =
    Number.isFinite(minYr) && Number.isFinite(maxYr)
      ? minYr === maxYr
        ? String(minYr)
        : `${minYr}–${maxYr}`
      : null;

  return { fields, topVenues, yearRange, topPapers };
}

const HIGH_COLLISION_INITIAL_SURNAMES = new Set([
  'kim',
  'lee',
  'park',
  'choi',
  'jung',
  'kang',
  'cho',
  'yoon',
  'lim',
  'han',
  'wang',
  'li',
  'zhang',
  'liu',
  'chen',
  'yang',
  'huang',
  'wu',
  'zhou',
  'xu',
  'sun',
  'ma',
  'zhao',
  'lin',
  'he',
  'lu',
  'yu',
  'guo',
]);

/**
 * Returns true if two author display names could plausibly be Semantic Scholar variants of the SAME person:
 * - Same surname (exact or hyphen-collapsed, e.g. "Swabha Swayamdipta" ↔ "S. Swayamdipta")
 * - Compatible given name: exact, hyphen-collapsed ("Ye-Jin Choi" ↔ "Yejin Choi"),
 *   first-initial match ("S. Swayamdipta" ↔ "Swabha Swayamdipta", "L. Zettlemoyer" ↔ "Luke Zettlemoyer"),
 *   or 3+ letter prefix ("Chris" ↔ "Christopher").
 * Always paired with co-author / title proof before merging so distinct homonyms (e.g. R. Schwartz MD vs Roy Schwartz CS) stay separate.
 */
export function areAuthorNamesCompatibleForShardMerge(nameA: string, nameB: string): boolean {
  const toksA = normalizePersonTokens(nameA);
  const toksB = normalizePersonTokens(nameB);
  if (toksA.length < 2 || toksB.length < 2) return false;

  const lastA = toksA[toksA.length - 1].replace(/-/g, '');
  const lastB = toksB[toksB.length - 1].replace(/-/g, '');
  if (lastA.length < 2 || lastB.length < 2 || lastA !== lastB) return false;

  const firstA = toksA[0].replace(/-/g, '');
  const firstB = toksB[0].replace(/-/g, '');
  if (!firstA || !firstB) return false;

  // Also collapse split two-syllable given names like "Ye Jin Choi" ↔ "Yejin Choi"
  const givenJoinedA = toksA.slice(0, -1).join('').replace(/-/g, '');
  const givenJoinedB = toksB.slice(0, -1).join('').replace(/-/g, '');

  if (firstA === firstB || givenJoinedA === givenJoinedB) return true;
  if (firstA === givenJoinedB || firstB === givenJoinedA) return true;

  // One side uses an initial ("S. Swayamdipta" ↔ "Swabha Swayamdipta")
  if ((firstA.length === 1 || firstB.length === 1) && firstA[0] === firstB[0]) {
    return true;
  }

  // Shortened / prefix given name ("Chris Manning" ↔ "Christopher D. Manning")
  if (
    firstA.length >= 3 &&
    firstB.length >= 3 &&
    (firstA.startsWith(firstB) || firstB.startsWith(firstA))
  ) {
    return true;
  }

  return false;
}

interface CoauthorEntry {
  id: string;
  fullKey: string; // e.g. "noah:smith" when first name >= 2 chars
  initKey: string; // e.g. "n:smith" (empty for high-collision surnames unless paired with fullKey/id)
  canonicalKey: string; // deduplication key for counting distinct shared co-authors
}

function extractCoauthorEntry(raw: unknown, selfLast: string): CoauthorEntry | null {
  const rec = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : null;
  const aName = typeof raw === 'string' ? raw : String(rec?.name || '');
  const aId = rec?.authorId ? String(rec.authorId).trim() : '';
  const toks = normalizePersonTokens(aName);
  if (toks.length < 2) return null;
  const first = toks[0].replace(/-/g, '');
  const last = toks[toks.length - 1].replace(/-/g, '');
  if (!first || last.length < 2 || last === selfLast) return null;

  const fullKey = first.length >= 2 ? `${first}:${last}` : '';
  const initKey = !HIGH_COLLISION_INITIAL_SURNAMES.has(last) ? `${first[0]}:${last}` : '';
  if (!aId && !fullKey && !initKey) return null;

  return {
    id: aId,
    fullKey,
    initKey,
    canonicalKey: fullKey || initKey || `id:${aId}`,
  };
}

function isPreferredFullDisplayName(candidateName: string, currentName: string): boolean {
  const cToks = normalizePersonTokens(candidateName);
  const pToks = normalizePersonTokens(currentName);
  const cFirst = (cToks[0] || '').replace(/-/g, '');
  const pFirst = (pToks[0] || '').replace(/-/g, '');
  // Prefer a full given name ("Swabha Swayamdipta") over an initialed one ("S. Swayamdipta")
  if (pFirst.length <= 1 && cFirst.length >= 2) return true;
  return false;
}

/**
 * Merges fragmented Semantic Scholar author shards that demonstrably belong to the EXACT SAME person
 * (compatible name including initialed/hyphenated variants like "S. Swayamdipta" ↔ "Swabha Swayamdipta"
 * and "Ye-Jin Choi" ↔ "Yejin Choi", non-conflicting dominant field, and strong direct recurring co-author
 * overlap with the cluster's anchor shard across deduplicated non-consortium papers) while keeping
 * distinct homonyms strictly separate (preventing transitive bridges via contaminated intermediate shards).
 */
export function mergeSamePersonAuthorShards(
  candidates: S2AuthorSearchCandidate[],
  rawPapersByAuthorId: Map<string, Array<Record<string, unknown>>>
): S2AuthorSearchCandidate[] {
  if (candidates.length <= 1) return candidates;

  const MAX_NON_CONSORTIUM_AUTHORS = 20;

  const snapshotShardPreview = (cand: S2AuthorSearchCandidate): S2AuthorSearchShardPreview => ({
    authorId: cand.authorId,
    name: cand.name,
    affiliations: [...cand.affiliations],
    paperCount: cand.paperCount,
    citationCount: cand.citationCount,
    hIndex: cand.hIndex,
    url: `https://www.semanticscholar.org/author/${encodeURIComponent(cand.authorId)}`,
    ...(cand.fields ? { fields: [...cand.fields] } : {}),
    ...(cand.topVenues ? { topVenues: [...cand.topVenues] } : {}),
    ...(cand.yearRange !== undefined ? { yearRange: cand.yearRange } : {}),
    ...(cand.topPapers ? { topPapers: cand.topPapers.map((p) => ({ ...p })) } : {}),
  });

  const extractShardSignals = (cand: S2AuthorSearchCandidate) => {
    const rawPapers = rawPapersByAuthorId.get(cand.authorId) || [];
    const selfToks = normalizePersonTokens(cand.name);
    const selfLast = (selfToks[selfToks.length - 1] || '').replace(/-/g, '');
    const paperCoLists: Array<CoauthorEntry[]> = [];
    const coIds = new Set<string>();
    const coFullKeys = new Set<string>();
    const coInitKeys = new Set<string>();
    const idPaperCounts = new Map<string, number>();
    const fullKeyPaperCounts = new Map<string, number>();
    const initKeyPaperCounts = new Map<string, number>();
    const titleSet = new Set<string>();

    // Deduplicate identical titles within a shard so duplicate S2 paper rows cannot inflate paper/co-author counts
    const dedupedPapers: Array<Record<string, unknown>> = [];
    const byTitleKey = new Map<string, number>();
    for (const p of rawPapers) {
      const title = String(p.title || '').trim();
      const tk = normalizeTitle(title);
      if (tk.length >= 8) titleSet.add(tk);
      if (tk) {
        const existingIdx = byTitleKey.get(tk);
        if (existingIdx !== undefined) {
          const existing = dedupedPapers[existingIdx];
          const existingLen = Array.isArray(existing.authors) ? existing.authors.length : 0;
          const currLen = Array.isArray(p.authors) ? p.authors.length : 0;
          const existingOk = existingLen > 0 && existingLen <= MAX_NON_CONSORTIUM_AUTHORS;
          const currOk = currLen > 0 && currLen <= MAX_NON_CONSORTIUM_AUTHORS;
          if ((!existingOk && currOk) || (existingOk && currOk && currLen > existingLen)) {
            dedupedPapers[existingIdx] = p;
          }
          continue;
        }
        byTitleKey.set(tk, dedupedPapers.length);
      }
      dedupedPapers.push(p);
    }

    for (const p of dedupedPapers) {
      const rawAuthors = Array.isArray(p.authors) ? p.authors : [];
      // Skip >20-author multi-institution/consortium papers so cross-org collaborations never link different people
      if (rawAuthors.length === 0 || rawAuthors.length > MAX_NON_CONSORTIUM_AUTHORS) continue;
      const entries: CoauthorEntry[] = [];
      const seenIdsInPaper = new Set<string>();
      const seenFullInPaper = new Set<string>();
      const seenInitInPaper = new Set<string>();
      for (const a of rawAuthors) {
        const entry = extractCoauthorEntry(a, selfLast);
        if (!entry) continue;
        entries.push(entry);
        if (entry.id) {
          coIds.add(entry.id);
          if (!seenIdsInPaper.has(entry.id)) {
            seenIdsInPaper.add(entry.id);
            idPaperCounts.set(entry.id, (idPaperCounts.get(entry.id) || 0) + 1);
          }
        }
        if (entry.fullKey) {
          coFullKeys.add(entry.fullKey);
          if (!seenFullInPaper.has(entry.fullKey)) {
            seenFullInPaper.add(entry.fullKey);
            fullKeyPaperCounts.set(entry.fullKey, (fullKeyPaperCounts.get(entry.fullKey) || 0) + 1);
          }
        }
        if (entry.initKey) {
          coInitKeys.add(entry.initKey);
          if (!seenInitInPaper.has(entry.initKey)) {
            seenInitInPaper.add(entry.initKey);
            initKeyPaperCounts.set(entry.initKey, (initKeyPaperCounts.get(entry.initKey) || 0) + 1);
          }
        }
      }
      if (entries.length > 0) paperCoLists.push(entries);
    }

    const dominantField = (cand.fields?.[0] || '').toLowerCase();
    return {
      rawPapers,
      paperCoLists,
      coIds,
      coFullKeys,
      coInitKeys,
      idPaperCounts,
      fullKeyPaperCounts,
      initKeyPaperCounts,
      titleSet,
      dominantField,
    };
  };

  type ShardSignals = ReturnType<typeof extractShardSignals>;

  const entryMatchesPool = (entry: CoauthorEntry, pool: ShardSignals): boolean => {
    if (entry.id && pool.coIds.has(entry.id)) return true;
    if (entry.fullKey && pool.coFullKeys.has(entry.fullKey)) return true;
    if (entry.initKey && pool.coInitKeys.has(entry.initKey)) return true;
    return false;
  };

  const getPaperCountForEntryInShard = (entry: CoauthorEntry, shard: ShardSignals): number =>
    Math.max(
      entry.id ? shard.idPaperCounts.get(entry.id) || 0 : 0,
      entry.fullKey ? shard.fullKeyPaperCounts.get(entry.fullKey) || 0 : 0,
      entry.initKey ? shard.initKeyPaperCounts.get(entry.initKey) || 0 : 0
    );

  // Work in authority-descending order (preferring full first-name profiles when citation counts are similar)
  const ordered = [...candidates].sort((a, b) => {
    const aInit = normalizePersonTokens(a.name)[0]?.replace(/-/g, '').length === 1 ? 1 : 0;
    const bInit = normalizePersonTokens(b.name)[0]?.replace(/-/g, '').length === 1 ? 1 : 0;
    // If one is a full name with substantial citations (>= 40% of an initialed shard), seed cluster with the full name
    if (aInit !== bInit && a.citationCount > 0 && b.citationCount > 0) {
      if (aInit === 0 && a.citationCount >= b.citationCount * 0.4) return -1;
      if (bInit === 0 && b.citationCount >= a.citationCount * 0.4) return 1;
    }
    return b.citationCount - a.citationCount || b.paperCount - a.paperCount;
  });

  const clusters: Array<{
    primary: S2AuthorSearchCandidate;
    mergedIds: string[];
    mergedProfiles: S2AuthorSearchShardPreview[];
    rawPapers: Array<Record<string, unknown>>;
    primarySignals: ShardSignals;
  }> = [];

  for (const cand of ordered) {
    const candSig = extractShardSignals(cand);

    let matchedCluster: (typeof clusters)[number] | null = null;
    if (candSig.rawPapers.length > 0) {
      for (const cl of clusters) {
        if (!areAuthorNamesCompatibleForShardMerge(cl.primary.name, cand.name)) continue;

        // Hard guard: never merge profiles from contradicting primary fields (e.g. Medicine vs Computer Science)
        if (
          cl.primarySignals.dominantField &&
          candSig.dominantField &&
          ((cl.primarySignals.dominantField === 'medicine' && candSig.dominantField === 'computer science') ||
            (cl.primarySignals.dominantField === 'computer science' && candSig.dominantField === 'medicine'))
        ) {
          continue;
        }

        // Always compare directly against the cluster's immutable anchor (primary) shard so a single
        // contaminated secondary shard can never transitively bridge two disjoint researchers.
        const anchorSig = cl.primarySignals;

        let titleOverlap = 0;
        for (const t of candSig.titleSet) {
          if (anchorSig.titleSet.has(t)) titleOverlap++;
        }

        const sharedCoKeys = new Set<string>();
        const recurringInBothKeys = new Set<string>();
        const recurringInAnchorKeys = new Set<string>();
        let candPapersHit = 0;
        for (const entries of candSig.paperCoLists) {
          let hitThisPaper = false;
          for (const e of entries) {
            if (entryMatchesPool(e, anchorSig)) {
              sharedCoKeys.add(e.canonicalKey);
              hitThisPaper = true;
              const cntInAnchor = getPaperCountForEntryInShard(e, anchorSig);
              const cntInCand = getPaperCountForEntryInShard(e, candSig);
              if (cntInAnchor >= 2) {
                recurringInAnchorKeys.add(e.canonicalKey);
                if (cntInCand >= 2) {
                  recurringInBothKeys.add(e.canonicalKey);
                }
              }
            }
          }
          if (hitThisPaper) candPapersHit++;
        }

        let anchorPapersHit = 0;
        for (const entries of anchorSig.paperCoLists) {
          if (entries.some((e) => entryMatchesPool(e, candSig))) {
            anchorPapersHit++;
          }
        }

        const sharedCoCount = sharedCoKeys.size;
        const candHitRatio = candSig.paperCoLists.length > 0 ? candPapersHit / candSig.paperCoLists.length : 0;
        const anchorHitRatio = anchorSig.paperCoLists.length > 0 ? anchorPapersHit / anchorSig.paperCoLists.length : 0;

        // Require at least one collaborator who recurs across >= 2 distinct papers in BOTH shards
        // (for tiny <=2-paper shards, recurring in the anchor shard suffices) so a single S2-misattributed
        // paper or one cross-lab collaboration cannot flood sharedCoCount and link two distinct homonyms.
        const hasRecurringCoauthorProof =
          recurringInBothKeys.size >= 1 ||
          (candSig.paperCoLists.length <= 2 && recurringInAnchorKeys.size >= 1);

        const strongCoauthorProof =
          sharedCoCount >= 3 &&
          candPapersHit >= 2 &&
          candHitRatio >= 0.35 &&
          (anchorPapersHit >= 3 || (anchorPapersHit >= 2 && anchorHitRatio >= 0.2)) &&
          hasRecurringCoauthorProof;

        const smallShardCoauthorProof =
          candSig.paperCoLists.length > 0 &&
          candSig.paperCoLists.length <= 2 &&
          candPapersHit === candSig.paperCoLists.length &&
          sharedCoCount >= 2 &&
          anchorPapersHit >= 2 &&
          recurringInAnchorKeys.size >= 1;

        const titleRatio = candSig.titleSet.size > 0 ? titleOverlap / candSig.titleSet.size : 0;
        const strongTitleProof =
          (titleOverlap >= 2 && (titleRatio >= 0.35 || (candHitRatio >= 0.3 && anchorPapersHit >= 2))) ||
          (titleOverlap >= 1 && sharedCoCount >= 1 && titleRatio >= 0.5 && candSig.titleSet.size <= 2);

        if (strongCoauthorProof || smallShardCoauthorProof || strongTitleProof) {
          matchedCluster = cl;
          break;
        }
      }
    }

    if (matchedCluster) {
      matchedCluster.mergedIds.push(cand.authorId);
      matchedCluster.mergedProfiles.push(snapshotShardPreview(cand));
      if (isPreferredFullDisplayName(cand.name, matchedCluster.primary.name)) {
        matchedCluster.primary.name = cand.name;
      }
      // Merge deduplicated preview papers & metadata (without mutating primarySignals!)
      const seenTitles = new Set(
        matchedCluster.rawPapers.map((p) => normalizeTitle(String(p.title || ''))).filter(Boolean)
      );
      let addedUniqueCount = 0;
      for (const rp of candSig.rawPapers) {
        const tk = normalizeTitle(String(rp.title || ''));
        if (tk && !seenTitles.has(tk)) {
          seenTitles.add(tk);
          matchedCluster.rawPapers.push(rp);
          addedUniqueCount++;
        }
      }
      matchedCluster.primary.paperCount = Math.max(
        matchedCluster.rawPapers.length,
        matchedCluster.primary.paperCount + addedUniqueCount
      );
      matchedCluster.primary.citationCount += cand.citationCount;
      if (cand.hIndex !== null && (matchedCluster.primary.hIndex === null || cand.hIndex > matchedCluster.primary.hIndex)) {
        matchedCluster.primary.hIndex = cand.hIndex;
      }
      if (cand.affiliations.length > 0) {
        matchedCluster.primary.affiliations = [
          ...new Set([...matchedCluster.primary.affiliations, ...cand.affiliations]),
        ];
      }
      if (cand.homepage && !matchedCluster.primary.homepage) {
        matchedCluster.primary.homepage = cand.homepage;
      }
      const mergedSummary = summarizeCandidatePapersForDisambiguation(matchedCluster.rawPapers);
      matchedCluster.primary.fields = mergedSummary.fields;
      matchedCluster.primary.topVenues = mergedSummary.topVenues;
      matchedCluster.primary.yearRange = mergedSummary.yearRange;
      matchedCluster.primary.topPapers = mergedSummary.topPapers;
      matchedCluster.primary.mergedAuthorIds = [...matchedCluster.mergedIds];
      matchedCluster.primary.mergedProfiles = matchedCluster.mergedProfiles.map((p) => ({
        ...p,
        affiliations: [...p.affiliations],
        ...(p.fields ? { fields: [...p.fields] } : {}),
        ...(p.topVenues ? { topVenues: [...p.topVenues] } : {}),
        ...(p.topPapers ? { topPapers: p.topPapers.map((tp) => ({ ...tp })) } : {}),
      }));
      const extraIds = matchedCluster.mergedIds.slice(1);
      matchedCluster.primary.url = `https://www.semanticscholar.org/author/${encodeURIComponent(
        matchedCluster.primary.authorId
      )}?merge=${extraIds.map(encodeURIComponent).join(',')}`;
    } else {
      clusters.push({
        primary: { ...cand },
        mergedIds: [cand.authorId],
        mergedProfiles: [snapshotShardPreview(cand)],
        rawPapers: [...candSig.rawPapers],
        primarySignals: candSig,
      });
    }
  }

  return clusters.map((c) => c.primary);
}

const AUTHOR_SEARCH_MEM_TTL_MS = 15 * 60 * 1000;
const AUTHOR_SEARCH_RAW_TTL_MS = 10 * 60 * 1000;
const authorSearchFullMemCache = new Map<
  string,
  { ts: number; candidates: S2AuthorSearchCandidate[] }
>();
const authorSearchRawPoolCache = new Map<
  string,
  {
    ts: number;
    effectiveQuery: string;
    complete: boolean;
    parsed: S2AuthorSearchCandidate[];
  }
>();
const inFlightAuthorSearchMap = new Map<
  string,
  Promise<{ candidates: S2AuthorSearchCandidate[]; enriched: boolean }>
>();

function pruneMapOldest<K, V>(map: Map<K, V>, maxEntries: number): void {
  while (map.size > maxEntries) {
    const firstKey = map.keys().next().value;
    if (firstKey === undefined) break;
    map.delete(firstKey);
  }
}

function findCachedSupersetRawPool(
  cleanedLower: string
): { effectiveQuery: string; parsed: S2AuthorSearchCandidate[] } | null {
  const now = Date.now();
  const exact = authorSearchRawPoolCache.get(cleanedLower);
  if (exact && now - exact.ts < AUTHOR_SEARCH_RAW_TTL_MS) {
    return { effectiveQuery: exact.effectiveQuery, parsed: exact.parsed };
  }
  const qToks = normalizePersonTokens(cleanedLower);
  if (qToks.length < 2) return null;

  // Reuse an already-fetched complete raw pool when the new query narrows it AND has a strong name match inside
  for (const [prevKey, entry] of authorSearchRawPoolCache.entries()) {
    if (now - entry.ts >= AUTHOR_SEARCH_RAW_TTL_MS) continue;
    if (!entry.complete || prevKey === cleanedLower) continue;
    if (!cleanedLower.startsWith(prevKey) || prevKey.length < 4) continue;
    const prevToks = normalizePersonTokens(prevKey);
    const sharesWholeToken =
      prevToks.length >= 1 && prevToks.every((t) => qToks.some((qt) => qt.startsWith(t)));
    if (!sharesWholeToken) continue;
    const hasExactNameMatch = entry.parsed.some((c) => {
      const ct = normalizePersonTokens(c.name);
      return (
        ct.length >= 2 &&
        ct[ct.length - 1] === qToks[qToks.length - 1] &&
        ct[0]?.[0] === qToks[0]?.[0]
      );
    });
    if (hasExactNameMatch) {
      return { effectiveQuery: cleanedLower, parsed: entry.parsed };
    }
  }
  return null;
}

export async function searchSemanticScholarAuthorsWithMeta(
  query: string,
  options?: {
    fetchFn?: FetchFunction;
    limit?: number;
    fast?: boolean;
  }
): Promise<{ candidates: S2AuthorSearchCandidate[]; enriched: boolean }> {
  const cleaned = (query || '').trim();
  if (!cleaned) return { candidates: [], enriched: true };
  const limit = options?.limit ?? 6;
  const isFastMode = Boolean(options?.fast);
  const fetchFn = options?.fetchFn || globalThis.fetch;
  const isLiveDefaultFetch = fetchFn === globalThis.fetch;
  const cleanedLower = cleaned.toLowerCase();
  const cacheKeyEntity = `q:${cleanedLower}`;
  const cacheScope = `ranked_v10_merged_limit_${limit}`;
  const memFullKey = `${cacheKeyEntity}::${cacheScope}`;

  // 1. Instant in-memory hit for full enriched results (serves both fast & full modes in <1ms)
  if (isLiveDefaultFetch) {
    const memHit = authorSearchFullMemCache.get(memFullKey);
    if (memHit && Date.now() - memHit.ts < AUTHOR_SEARCH_MEM_TTL_MS) {
      return { candidates: memHit.candidates, enriched: true };
    }
  }

  // 2. Persistent SQLite cache hit for full enriched results
  const cached = getCachedProviderResponse<S2AuthorSearchCandidate[]>({
    provider: 'semantic_scholar_author_search',
    entityId: cacheKeyEntity,
    queryYear: null,
    paginationScope: cacheScope,
  });
  if (cached) {
    if (isLiveDefaultFetch) {
      authorSearchFullMemCache.set(memFullKey, { ts: Date.now(), candidates: cached.payload });
      pruneMapOldest(authorSearchFullMemCache, 250);
    }
    return { candidates: cached.payload, enriched: true };
  }

  // 3. In-flight coalescing so rapid typeahead + Enter never double-hits Semantic Scholar
  const inflightKey = `${memFullKey}::${isFastMode ? 'fast' : 'full'}`;
  if (isLiveDefaultFetch) {
    const existingFull = inFlightAuthorSearchMap.get(`${memFullKey}::full`);
    if (existingFull && !isFastMode) return existingFull;
    const existingSame = inFlightAuthorSearchMap.get(inflightKey);
    if (existingSame) return existingSame;
  }

  const runSearch = async (): Promise<{ candidates: S2AuthorSearchCandidate[]; enriched: boolean }> => {
    let parsed: S2AuthorSearchCandidate[] = [];
    let effectiveQuery = cleaned;

    const cachedRaw = isLiveDefaultFetch ? findCachedSupersetRawPool(cleanedLower) : null;
    if (cachedRaw) {
      // Clone candidates lightly so enrichment mutations do not corrupt the shared raw pool
      parsed = cachedRaw.parsed.map((c) => ({ ...c, affiliations: [...c.affiliations] }));
      effectiveQuery = cleaned;
    } else {
      // Semantic Scholar's /author/search does not return results sorted by citations or exact name match
      // (e.g. highly cited common names like Peter Clark at AI2 can appear past index 100), so request
      // the full single-page maximum (1000) before client-side filtering, scoring, and shard merging.
      const fetchLimit = 1000;
      const url = new URL('https://api.semanticscholar.org/graph/v1/author/search');
      url.searchParams.set('query', cleaned);
      url.searchParams.set(
        'fields',
        'authorId,name,affiliations,homepage,paperCount,citationCount,hIndex,url'
      );
      url.searchParams.set('limit', String(fetchLimit));

      const data = await fetchS2JsonWithRetry(url.toString(), fetchFn, {
        maxRetries: isLiveDefaultFetch ? 2 : 3,
      });
      let rawList = Array.isArray(data.data) ? data.data : [];

      // If S2 returned 0 matches (e.g. slight surname typo like "Luke Zettelmoyer"), try OpenAlex fuzzy author spelling
      if (rawList.length === 0 && isLiveDefaultFetch && cleaned.split(/\s+/).length >= 2) {
        try {
          const oaRes = await fetchFn(
            `https://api.openalex.org/authors?search=${encodeURIComponent(cleaned)}&per-page=2`,
            { headers: getOpenAlexRequestHeaders() }
          );
          if (oaRes.ok) {
            const oaData = (await oaRes.json()) as {
              results?: Array<{ display_name?: string }>;
            };
            const suggestedName = (oaData.results?.[0]?.display_name || '').trim();
            if (suggestedName && suggestedName.toLowerCase() !== cleanedLower) {
              effectiveQuery = suggestedName;
              const retryUrl = new URL('https://api.semanticscholar.org/graph/v1/author/search');
              retryUrl.searchParams.set('query', suggestedName);
              retryUrl.searchParams.set(
                'fields',
                'authorId,name,affiliations,homepage,paperCount,citationCount,hIndex,url'
              );
              retryUrl.searchParams.set('limit', String(fetchLimit));
              const retryData = await fetchS2JsonWithRetry(retryUrl.toString(), fetchFn);
              rawList = Array.isArray(retryData.data) ? retryData.data : [];
            }
          }
        } catch {
          // ignore OpenAlex spelling fallback errors
        }
      }

      parsed = rawList
        .map((item) => {
          const r = item as Record<string, unknown>;
          const authorId = String(r.authorId || '').trim();
          const name = String(r.name || '').trim();
          if (!authorId || !name) return null;
          const affiliations = Array.isArray(r.affiliations)
            ? r.affiliations.map(String).filter(Boolean)
            : [];
          const homepage =
            typeof r.homepage === 'string' && r.homepage.trim() ? r.homepage.trim() : null;
          return {
            authorId,
            name,
            affiliations,
            homepage,
            paperCount: typeof r.paperCount === 'number' ? r.paperCount : 0,
            citationCount: typeof r.citationCount === 'number' ? r.citationCount : 0,
            hIndex: typeof r.hIndex === 'number' ? r.hIndex : null,
            url: String(r.url || `https://www.semanticscholar.org/author/${authorId}`),
          };
        })
        .filter((x): x is S2AuthorSearchCandidate => Boolean(x));

      if (isLiveDefaultFetch && parsed.length > 0) {
        authorSearchRawPoolCache.set(cleanedLower, {
          ts: Date.now(),
          effectiveQuery,
          complete: rawList.length < 950,
          parsed: parsed.map((c) => ({ ...c, affiliations: [...c.affiliations] })),
        });
        pruneMapOldest(authorSearchRawPoolCache, 150);
      }
    }

    // Fast mode returns ranked candidates immediately right after Step 1 (~0.5s),
    // leaving the cached raw pool warm in memory so Phase 2 enrichment skips Step 1 completely.
    if (isFastMode) {
      const fastResults = rankAndDedupeAuthorCandidates(parsed, effectiveQuery, limit);
      return { candidates: fastResults, enriched: false };
    }

    // Pre-filter malformed / mismatched-initial rows, take top <= 12 non-zero-paper candidates into ONE /author/batch call
    // WITH papers.authors so we can both show rich previews AND merge same-person S2 shards by co-author overlap!
    const qToksForPool = normalizePersonTokens(effectiveQuery);
    const validNamePool = parsed.filter((c) => !isMalformedS2AuthorName(c.name));
    const initialPool =
      qToksForPool.length >= 2
        ? validNamePool.filter((c) => {
            const ct = normalizePersonTokens(c.name);
            return (
              ct.length >= 2 &&
              ct[ct.length - 1] === qToksForPool[qToksForPool.length - 1] &&
              ct[0]?.[0] === qToksForPool[0]?.[0]
            );
          })
        : [];
    const candidateBasePool =
      initialPool.length > 0 ? initialPool : validNamePool.length > 0 ? validNamePool : parsed;
    const byScoreTop = [...candidateBasePool]
      .sort(
        (a, b) =>
          scoreS2AuthorCandidate(b, effectiveQuery) - scoreS2AuthorCandidate(a, effectiveQuery) ||
          b.citationCount - a.citationCount ||
          b.paperCount - a.paperCount
      )
      .slice(0, 10);
    const byCitesTop = [...candidateBasePool]
      .sort((a, b) => b.citationCount - a.citationCount || b.paperCount - a.paperCount)
      .slice(0, 6);
    const seenBatchIds = new Set<string>();
    const batchInput: S2AuthorSearchCandidate[] = [];
    for (const c of [...byScoreTop, ...byCitesTop]) {
      if (seenBatchIds.has(c.authorId)) continue;
      seenBatchIds.add(c.authorId);
      batchInput.push(c);
      if (batchInput.length >= 12) break;
    }

    // Only request /author/batch for candidates that actually have papers (skip 0-paper noise shards)
    const batchFetchIds = batchInput
      .filter((c) => c.paperCount > 0 || !isLiveDefaultFetch)
      .map((c) => c.authorId);

    let enrichedPool = batchInput;
    if (batchFetchIds.length > 0) {
      try {
        const cfg = getConfig();
        const headers: Record<string, string> = {
          Accept: 'application/json',
          'Content-Type': 'application/json',
        };
        if (cfg.semanticScholarApiKey) {
          headers['x-api-key'] = cfg.semanticScholarApiKey;
        }
        const batchUrl =
          'https://api.semanticscholar.org/graph/v1/author/batch?fields=authorId,affiliations,papers.title,papers.year,papers.venue,papers.citationCount,papers.fieldsOfStudy,papers.s2FieldsOfStudy,papers.authors';

        const fetchBatchOnce = async (): Promise<Response> => {
          if (isLiveDefaultFetch) {
            await waitForS2RateSlot();
          }
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 6500);
          try {
            return await fetchFn(batchUrl, {
              method: 'POST',
              headers,
              body: JSON.stringify({ ids: batchFetchIds }),
              signal: controller.signal,
            });
          } finally {
            clearTimeout(timer);
          }
        };

        let batchRes = await fetchBatchOnce();
        if (batchRes.status === 429 && isLiveDefaultFetch) {
          noteS2Cooldown(1600);
          batchRes = await fetchBatchOnce();
          if (batchRes.status === 429) {
            noteS2Cooldown(2800);
          }
        }

        if (batchRes.ok) {
          const batchJson = await batchRes.json();
          if (Array.isArray(batchJson)) {
            const detailById = new Map<string, Record<string, unknown>>();
            const rawPapersById = new Map<string, Array<Record<string, unknown>>>();
            for (const item of batchJson) {
              if (item && typeof item === 'object' && (item as Record<string, unknown>).authorId) {
                const id = String((item as Record<string, unknown>).authorId);
                const rec = item as Record<string, unknown>;
                detailById.set(id, rec);
                if (Array.isArray(rec.papers)) {
                  rawPapersById.set(id, rec.papers as Array<Record<string, unknown>>);
                }
              }
            }
            for (const cand of batchInput) {
              const det = detailById.get(cand.authorId);
              if (!det) continue;
              if (Array.isArray(det.affiliations) && cand.affiliations.length === 0) {
                cand.affiliations = det.affiliations.map(String).filter(Boolean);
              }
              const summary = summarizeCandidatePapersForDisambiguation(det.papers);
              cand.fields = summary.fields;
              cand.topVenues = summary.topVenues;
              cand.yearRange = summary.yearRange;
              cand.topPapers = summary.topPapers;
            }
            enrichedPool = mergeSamePersonAuthorShards(batchInput, rawPapersById);
          }
        }
      } catch {
        // Graceful fallback when /author/batch is unavailable, times out, or not mocked in unit tests
      }
    }

    const results = rankAndDedupeAuthorCandidates(enrichedPool, effectiveQuery, limit, {
      afterShardMerge: true,
    });

    setCachedProviderResponse({
      provider: 'semantic_scholar_author_search',
      entityId: cacheKeyEntity,
      queryYear: null,
      paginationScope: cacheScope,
      payload: results,
    });
    if (isLiveDefaultFetch) {
      authorSearchFullMemCache.set(memFullKey, { ts: Date.now(), candidates: results });
      pruneMapOldest(authorSearchFullMemCache, 250);
    }

    return { candidates: results, enriched: true };
  };

  let promise!: Promise<{ candidates: S2AuthorSearchCandidate[]; enriched: boolean }>;
  promise = (async () => {
    try {
      return await runSearch();
    } finally {
      if (isLiveDefaultFetch && inFlightAuthorSearchMap.get(inflightKey) === promise) {
        inFlightAuthorSearchMap.delete(inflightKey);
      }
    }
  })();
  if (isLiveDefaultFetch) {
    inFlightAuthorSearchMap.set(inflightKey, promise);
  }
  return promise;
}

export async function searchSemanticScholarAuthors(
  query: string,
  options?: {
    fetchFn?: FetchFunction;
    limit?: number;
  }
): Promise<S2AuthorSearchCandidate[]> {
  const { candidates } = await searchSemanticScholarAuthorsWithMeta(query, options);
  return candidates;
}

function mapRawS2Paper(raw: Record<string, unknown>): RawS2PaperRecord | null {
  const paperId = String(raw.paperId || '').trim();
  const title = String(raw.title || '').trim();
  if (!paperId || !title) return null;

  const ext = (raw.externalIds || {}) as Record<string, unknown>;
  const corpusId = ext.CorpusId
    ? String(ext.CorpusId)
    : raw.corpusId
      ? String(raw.corpusId)
      : null;
  const arxivId = typeof ext.ArXiv === 'string' ? ext.ArXiv.trim() : null;
  const url = String(
    raw.url || `https://www.semanticscholar.org/paper/${encodeURIComponent(paperId)}`
  );
  const doi = extractDoiFromExternalIds(ext, url);
  const pubVenue = (raw.publicationVenue || {}) as { name?: string };
  const venue =
    typeof raw.venue === 'string' && raw.venue.trim()
      ? raw.venue.trim()
      : typeof pubVenue.name === 'string' && pubVenue.name.trim()
        ? pubVenue.name.trim()
        : arxivId
          ? `arXiv:${arxivId}`
          : null;

  const yearNum = typeof raw.year === 'number' ? raw.year : Number(raw.year);
  const year =
    Number.isInteger(yearNum) && yearNum >= 1900 && yearNum <= 2100 ? yearNum : null;

  return {
    paperId,
    corpusId,
    title,
    url,
    abstract:
      typeof raw.abstract === 'string' && raw.abstract.trim().length > 15
        ? raw.abstract.trim()
        : null,
    venue,
    year,
    citationCount: typeof raw.citationCount === 'number' ? raw.citationCount : 0,
    influentialCitationCount:
      typeof raw.influentialCitationCount === 'number' ? raw.influentialCitationCount : 0,
    authors: parseS2Authors(raw.authors),
    topics: extractTopicsFromS2Item(raw),
    doi,
    arxivId,
  };
}

export async function fetchSemanticScholarAuthorProfile(
  authorId: string,
  options?: {
    fetchFn?: FetchFunction;
    maxPapers?: number;
    bypassCache?: boolean;
    skipEnrichment?: boolean;
  }
): Promise<RawS2AuthorProfile> {
  const maxPapers = options?.maxPapers ?? 5000;
  const enrichedScope = `s2_author_papers_v4_disambig_${maxPapers}`;
  const rawScope = `s2_author_papers_${maxPapers}`;

  if (!options?.bypassCache) {
    if (options?.skipEnrichment) {
      const cachedRaw = getCachedProviderResponse<RawS2AuthorProfile>({
        provider: 'semantic_scholar_author',
        entityId: authorId,
        queryYear: null,
        paginationScope: rawScope,
      });
      if (cachedRaw) return cachedRaw.payload;
    } else {
      const cachedEnriched =
        getCachedProviderResponse<RawS2AuthorProfile>({
          provider: 'semantic_scholar_author',
          entityId: authorId,
          queryYear: null,
          paginationScope: enrichedScope,
        });
      if (cachedEnriched) return cachedEnriched.payload;
    }
  }

  const fetchFn = options?.fetchFn || globalThis.fetch;

  // Multi-shard merged S2 author profile flow (authorId = "2705113+2133324514")
  if (!authorId.startsWith('gs:') && authorId.includes('+')) {
    const shardIds = authorId
      .split('+')
      .map((s) => s.trim())
      .filter((s) => /^\d{2,24}$/.test(s))
      .slice(0, 8);
    if (shardIds.length >= 2) {
      const primaryId = shardIds[0];
      // Fetch raw S2 shards gently (2 at a time, skipping redundant per-shard OpenAlex/GS enrichment)
      const shardProfiles: RawS2AuthorProfile[] = [];
      for (let i = 0; i < shardIds.length; i += 2) {
        const batch = await Promise.all(
          shardIds.slice(i, i + 2).map((sid) =>
            fetchSemanticScholarAuthorProfile(sid, {
              fetchFn,
              maxPapers,
              bypassCache: options?.bypassCache,
              skipEnrichment: true,
            }).catch(() => null)
          )
        );
        for (const sp of batch) {
          if (sp) shardProfiles.push(sp);
        }
      }

      if (shardProfiles.length > 0) {
        const primary = shardProfiles[0];
        const mergedByKey = new Map<string, RawS2PaperRecord>();
        for (const sp of shardProfiles) {
          for (const paper of sp.papers) {
            const key = normalizeTitle(paper.title) || paper.paperId;
            const prev = mergedByKey.get(key);
            if (!prev || paper.citationCount > prev.citationCount) {
              mergedByKey.set(key, paper);
            }
          }
        }
        const mergedPapers = [...mergedByKey.values()].sort(
          (a, b) => (b.year || 0) - (a.year || 0) || b.citationCount - a.citationCount
        );
        const mergedAffils = [
          ...new Set(shardProfiles.flatMap((sp) => sp.affiliations).filter(Boolean)),
        ];
        const mergedInterests = [
          ...new Set(shardProfiles.flatMap((sp) => sp.interests).filter(Boolean)),
        ].slice(0, 8);
        const maxH = shardProfiles.reduce<number | null>(
          (best, sp) => (sp.hIndex !== null && (best === null || sp.hIndex > best) ? sp.hIndex : best),
          null
        );
        const preferredName =
          shardProfiles.find((sp) => !isPreferredFullDisplayName(primary.name, sp.name) && isPreferredFullDisplayName(sp.name, primary.name))?.name ||
          primary.name;
        const combinedRaw: RawS2AuthorProfile = {
          ...primary,
          name: preferredName,
          authorId: primaryId,
          url: `https://www.semanticscholar.org/author/${encodeURIComponent(primaryId)}`,
          affiliations: mergedAffils,
          affiliation: primary.affiliation || mergedAffils[0] || null,
          paperCount: Math.max(primary.paperCount, mergedPapers.length),
          citationCount: Math.max(
            primary.citationCount,
            mergedPapers.reduce((acc, p) => acc + (p.citationCount || 0), 0)
          ),
          hIndex: maxH,
          papers: mergedPapers,
          interests: mergedInterests,
          paginationTruncated: shardProfiles.some((sp) => sp.paginationTruncated),
          retrievedAt: new Date().toISOString(),
        };
        const enrichedMerged = await enrichAndCleanAuthorProfile(combinedRaw, {
          fetchFn,
          bypassCache: options?.bypassCache,
        });
        setCachedProviderResponse({
          provider: 'semantic_scholar_author',
          entityId: authorId,
          queryYear: null,
          paginationScope: enrichedScope,
          payload: enrichedMerged,
        });
        return enrichedMerged;
      }
    }
  }

  // Direct Google Scholar URL flow (authorId = "gs:<scholarUserId>")
  if (authorId.startsWith('gs:')) {
    const scholarUserId = authorId.slice(3);
    const gsProfile = await fetchGoogleScholarProfileDirect(scholarUserId, fetchFn, {
      bypassCache: options?.bypassCache,
    });
    if (!gsProfile) {
      throw new SemanticScholarProviderError(
        'AUTHOR_NOT_FOUND',
        `Could not retrieve Google Scholar profile for user="${scholarUserId}".`,
        true
      );
    }

    // Check if we also have or can resolve their Semantic Scholar profile so top-cited papers get S2 paperIds for citation passage retrieval
    let s2Papers: RawS2PaperRecord[] = [];
    const knownS2Map: Record<string, string> = {
      'vhP-tlcAAAAJ': '1699545',
      'AtkvBFYAAAAJ': '2157025',
    };
    let matchedS2AuthorId = knownS2Map[scholarUserId] || null;
    if (!matchedS2AuthorId && fetchFn === globalThis.fetch) {
      const gsTitleKeys = new Set(
        gsProfile.papers.map((p) => normalizeTitle(p.title)).filter((k) => k.length >= 8)
      );
      const candidates = await searchSemanticScholarAuthors(gsProfile.name, {
        fetchFn,
        limit: 6,
      }).catch(() => []);
      // Verify paper title overlap against the Google Scholar profile so we NEVER link to a homonym on S2!
      let bestCand: { id: string; score: number } | null = null;
      for (const cand of candidates) {
        const previewTitles = (cand.topPapers || []).map((p) => normalizeTitle(p.title));
        const overlap = previewTitles.filter((t) => t && gsTitleKeys.has(t)).length;
        if (overlap >= 1) {
          const score = overlap * 100000 + cand.citationCount;
          if (!bestCand || score > bestCand.score) {
            bestCand = { id: cand.authorId, score };
          }
        }
      }
      if (bestCand) {
        matchedS2AuthorId = bestCand.id;
      }
    }
    if (matchedS2AuthorId) {
      const cachedRawS2 = getCachedProviderResponse<RawS2AuthorProfile>({
        provider: 'semantic_scholar_author',
        entityId: matchedS2AuthorId,
        queryYear: null,
        paginationScope: rawScope,
      });
      let candidateS2Papers: RawS2PaperRecord[] = [];
      if (cachedRawS2) {
        candidateS2Papers = cachedRawS2.payload.papers;
      } else if (fetchFn === globalThis.fetch) {
        const fetchedS2 = await fetchSemanticScholarAuthorProfile(matchedS2AuthorId, {
          fetchFn,
          maxPapers,
        }).catch(() => null);
        if (fetchedS2) candidateS2Papers = fetchedS2.papers;
      }
      // Double-check exact title overlap before accepting S2 papers into a Google Scholar profile
      const gsTitleKeys = new Set(
        gsProfile.papers.map((p) => normalizeTitle(p.title)).filter((k) => k.length >= 8)
      );
      const exactOverlap = candidateS2Papers.filter((p) => gsTitleKeys.has(normalizeTitle(p.title))).length;
      if (exactOverlap >= Math.min(2, gsProfile.papers.length)) {
        s2Papers = candidateS2Papers;
      }
    }

    const baseGsProfile: RawS2AuthorProfile = {
      authorId,
      name: gsProfile.name,
      affiliations: gsProfile.affiliation ? [gsProfile.affiliation] : [],
      affiliation: gsProfile.affiliation,
      url: `https://scholar.google.com/citations?user=${encodeURIComponent(scholarUserId)}&hl=en`,
      paperCount: gsProfile.papers.length,
      citationCount: gsProfile.papers.reduce((acc, p) => acc + p.citationCount, 0),
      hIndex: null,
      papers: s2Papers.length > 0 ? s2Papers : gsProfile.papers,
      interests: gsProfile.interests,
      paginationTruncated: false,
      retrievedAt: new Date().toISOString(),
    };

    const enrichedGs = await enrichAndCleanAuthorProfile(baseGsProfile, {
      fetchFn,
      scholarUserId,
      bypassCache: options?.bypassCache,
    });

    setCachedProviderResponse({
      provider: 'semantic_scholar_author',
      entityId: authorId,
      queryYear: null,
      paginationScope: enrichedScope,
      payload: enrichedGs,
    });
    return enrichedGs;
  }

  // Check if raw S2 profile was already fetched and cached in SQLite
  const cachedRaw = !options?.bypassCache
    ? getCachedProviderResponse<RawS2AuthorProfile>({
        provider: 'semantic_scholar_author',
        entityId: authorId,
        queryYear: null,
        paginationScope: rawScope,
      })
    : null;

  if (cachedRaw) {
    const enrichedFromCache = await enrichAndCleanAuthorProfile(cachedRaw.payload, {
      fetchFn,
      bypassCache: options?.bypassCache,
    });
    if (
      enrichedFromCache.papers.length !== cachedRaw.payload.papers.length ||
      fetchFn !== globalThis.fetch
    ) {
      setCachedProviderResponse({
        provider: 'semantic_scholar_author',
        entityId: authorId,
        queryYear: null,
        paginationScope: enrichedScope,
        payload: enrichedFromCache,
      });
    }
    return enrichedFromCache;
  }

  const paperFields = [
    'papers.paperId',
    'papers.externalIds',
    'papers.url',
    'papers.title',
    'papers.abstract',
    'papers.venue',
    'papers.publicationVenue',
    'papers.year',
    'papers.citationCount',
    'papers.influentialCitationCount',
    'papers.fieldsOfStudy',
    'papers.s2FieldsOfStudy',
    'papers.authors',
  ].join(',');

  const authorFields = `authorId,name,affiliations,homepage,paperCount,citationCount,hIndex,url,${paperFields}`;
  const authorUrl = `https://api.semanticscholar.org/graph/v1/author/${encodeURIComponent(
    authorId
  )}?fields=${authorFields}`;

  const data = await fetchS2JsonWithRetry(authorUrl, fetchFn);
  const name = String(data.name || '').trim();
  if (!name) {
    throw new SemanticScholarProviderError(
      'AUTHOR_NOT_FOUND',
      `No Semantic Scholar author profile found for ID "${authorId}".`,
      false
    );
  }

  const affiliations = Array.isArray(data.affiliations)
    ? data.affiliations.map((a) => String(a).trim()).filter(Boolean)
    : [];
  const affiliation = affiliations.length > 0 ? affiliations.join(' · ') : null;
  const declaredPaperCount =
    typeof data.paperCount === 'number' ? data.paperCount : 0;
  const citationCount =
    typeof data.citationCount === 'number' ? data.citationCount : 0;
  const hIndex = typeof data.hIndex === 'number' ? data.hIndex : null;

  const papers: RawS2PaperRecord[] = [];
  const seenPaperIds = new Set<string>();

  const embeddedPapers = Array.isArray(data.papers) ? data.papers : [];
  for (const rawP of embeddedPapers) {
    if (!rawP || typeof rawP !== 'object') continue;
    const mapped = mapRawS2Paper(rawP as Record<string, unknown>);
    if (mapped && !seenPaperIds.has(mapped.paperId)) {
      seenPaperIds.add(mapped.paperId);
      papers.push(mapped);
    }
    if (papers.length >= maxPapers) break;
  }

  let paginationTruncated = false;

  // If embedded papers were not returned (or if there are more papers up to maxPapers), paginate /author/{id}/papers
  if (
    (papers.length === 0 && declaredPaperCount > 0) ||
    (declaredPaperCount > papers.length && papers.length < maxPapers)
  ) {
    let offset = papers.length;
    const pageLimit = Math.min(200, maxPapers - papers.length);
    while (papers.length < maxPapers) {
      const pUrl = new URL(
        `https://api.semanticscholar.org/graph/v1/author/${encodeURIComponent(authorId)}/papers`
      );
      pUrl.searchParams.set(
        'fields',
        'paperId,externalIds,url,title,abstract,venue,publicationVenue,year,citationCount,influentialCitationCount,fieldsOfStudy,s2FieldsOfStudy,authors'
      );
      pUrl.searchParams.set('offset', String(offset));
      pUrl.searchParams.set('limit', String(pageLimit));

      const pageData = await fetchS2JsonWithRetry(pUrl.toString(), fetchFn);
      const rawBatch = Array.isArray(pageData.data) ? pageData.data : [];
      if (rawBatch.length === 0) break;

      for (const rawP of rawBatch) {
        const mapped = mapRawS2Paper(rawP as Record<string, unknown>);
        if (mapped && !seenPaperIds.has(mapped.paperId)) {
          seenPaperIds.add(mapped.paperId);
          papers.push(mapped);
        }
        if (papers.length >= maxPapers) break;
      }

      const nextOffset = (pageData as { next?: number }).next;
      if (typeof nextOffset !== 'number' || rawBatch.length < pageLimit) {
        break;
      }
      if (papers.length >= maxPapers) {
        paginationTruncated = true;
        break;
      }
      offset = nextOffset;
    }
  }

  if (declaredPaperCount > papers.length) {
    paginationTruncated = true;
  }

  // Derive top research interests from paper topics
  const topicFreq = new Map<string, number>();
  for (const p of papers) {
    for (const t of p.topics) {
      topicFreq.set(t, (topicFreq.get(t) || 0) + 1);
    }
  }
  const interests = [...topicFreq.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([t]) => t);

  const profile: RawS2AuthorProfile = {
    authorId,
    name,
    affiliations,
    affiliation,
    url: String(data.url || `https://www.semanticscholar.org/author/${authorId}`),
    paperCount: Math.max(declaredPaperCount, papers.length),
    citationCount,
    hIndex,
    papers,
    interests,
    paginationTruncated,
    retrievedAt: new Date().toISOString(),
  };

  setCachedProviderResponse({
    provider: 'semantic_scholar_author',
    entityId: authorId,
    queryYear: null,
    paginationScope: rawScope,
    payload: profile,
  });

  if (options?.skipEnrichment) {
    return profile;
  }

  const enrichedProfile = await enrichAndCleanAuthorProfile(profile, {
    fetchFn,
    bypassCache: options?.bypassCache,
  });

  setCachedProviderResponse({
    provider: 'semantic_scholar_author',
    entityId: authorId,
    queryYear: null,
    paginationScope: enrichedScope,
    payload: enrichedProfile,
  });

  return enrichedProfile;
}

export async function fetchSemanticScholarPaperCitationsForYear(
  paperId: string,
  queryYear: number,
  options?: {
    fetchFn?: FetchFunction;
    maxPages?: number;
    includePrevYear?: boolean;
    bypassCache?: boolean;
  }
): Promise<RawS2PaperCitationsResult> {
  if (paperId.startsWith('gs:') || paperId.startsWith('oa:')) {
    return {
      paperId,
      queryYear,
      citingPapersInY: [],
      citingPapersInPrevYear: [],
      excludedUnknownYearCount: 0,
      paginationTruncated: false,
      retrievedAt: new Date().toISOString(),
    };
  }
  const normalizedS2PaperId = paperId.startsWith('arxiv:')
    ? `ARXIV:${paperId.slice(6)}`
    : paperId.startsWith('doi:')
      ? `DOI:${paperId.slice(4)}`
      : paperId;
  const cfg = getConfig();
  const maxPages = options?.maxPages ?? cfg.maxCitingPagesPerPaper;
  const includePrevYear = Boolean(options?.includePrevYear);
  const paginationScope = `s2_cites_pages_${maxPages}_prev_${includePrevYear ? 1 : 0}`;

  if (!options?.bypassCache) {
    const cached =
      getCachedProviderResponse<RawS2PaperCitationsResult>({
        provider: 'semantic_scholar_paper_citations',
        entityId: paperId,
        queryYear,
        paginationScope,
      }) ||
      getCachedProviderResponse<RawS2PaperCitationsResult>({
        provider: 'semantic_scholar_paper_citations',
        entityId: paperId,
        queryYear,
        paginationScope: `s2_cites_pages_3_prev_${includePrevYear ? 1 : 0}`,
      }) ||
      getCachedProviderResponse<RawS2PaperCitationsResult>({
        provider: 'semantic_scholar_paper_citations',
        entityId: paperId,
        queryYear,
        paginationScope: `s2_cites_pages_1_prev_${includePrevYear ? 1 : 0}`,
      });
    if (cached && !cached.payload.paginationTruncated) return cached.payload;
  }

  const fetchFn = options?.fetchFn || globalThis.fetch;
  const citingPapersInY: RawS2CitingPaper[] = [];
  const citingPapersInPrevYear: RawS2CitingPaper[] = [];
  let excludedUnknownYearCount = 0;
  let paginationTruncated = false;

  const pageSize = 100;
  const yearFilterParam = includePrevYear
    ? `${queryYear - 1}:${queryYear}`
    : `${queryYear}`;

  for (let page = 0; page < maxPages; page++) {
    const offset = page * pageSize;
    const url = new URL(
      `https://api.semanticscholar.org/graph/v1/paper/${encodeURIComponent(normalizedS2PaperId)}/citations`
    );
    url.searchParams.set(
      'fields',
      [
        'contexts',
        'intents',
        'isInfluential',
        'citingPaper.paperId',
        'citingPaper.externalIds',
        'citingPaper.url',
        'citingPaper.title',
        'citingPaper.venue',
        'citingPaper.publicationVenue',
        'citingPaper.year',
        'citingPaper.authors',
        'citingPaper.fieldsOfStudy',
        'citingPaper.s2FieldsOfStudy',
      ].join(',')
    );
    url.searchParams.set('publicationDateOrYear', yearFilterParam);
    url.searchParams.set('offset', String(offset));
    url.searchParams.set('limit', String(pageSize));

    const data = await fetchS2JsonWithRetry(url.toString(), fetchFn);
    const rawItems = Array.isArray(data.data) ? data.data : [];
    if (rawItems.length === 0) break;

    for (const rawEdge of rawItems) {
      const edgeObj = (rawEdge || {}) as Record<string, unknown>;
      const rawCiting = (edgeObj.citingPaper || {}) as Record<string, unknown>;
      const citingId = String(rawCiting.paperId || '').trim();
      const citingTitle = String(rawCiting.title || '').trim();
      if (!citingId || !citingTitle) continue;

      const rawYr =
        typeof rawCiting.year === 'number' ? rawCiting.year : Number(rawCiting.year);
      const citingYear =
        Number.isInteger(rawYr) && rawYr >= 1900 && rawYr <= 2100 ? rawYr : null;

      if (citingYear === null) {
        excludedUnknownYearCount++;
        continue;
      }

      if (citingYear !== queryYear && !(includePrevYear && citingYear === queryYear - 1)) {
        continue;
      }

      const ext = (rawCiting.externalIds || {}) as Record<string, unknown>;
      const citingUrl = String(
        rawCiting.url ||
          `https://www.semanticscholar.org/paper/${encodeURIComponent(citingId)}`
      );
      const doi = extractDoiFromExternalIds(ext, citingUrl);
      const arxivId = typeof ext.ArXiv === 'string' ? ext.ArXiv.trim() : null;
      const corpusId = ext.CorpusId ? String(ext.CorpusId) : null;
      const pubVenue = (rawCiting.publicationVenue || {}) as { name?: string };
      const venue =
        typeof rawCiting.venue === 'string' && rawCiting.venue.trim()
          ? rawCiting.venue.trim()
          : typeof pubVenue.name === 'string' && pubVenue.name.trim()
            ? pubVenue.name.trim()
            : null;

      const contexts = Array.isArray(edgeObj.contexts)
        ? edgeObj.contexts
            .map((c) => (typeof c === 'string' ? c.trim() : ''))
            .filter((c) => c.length > 15)
        : [];
      const intents = Array.isArray(edgeObj.intents)
        ? edgeObj.intents.map((i) => String(i).trim().toLowerCase()).filter(Boolean)
        : [];
      const isInfluential = Boolean(edgeObj.isInfluential);

      const mappedCiting: RawS2CitingPaper = {
        paperId: citingId,
        corpusId,
        title: citingTitle,
        url: citingUrl,
        venue,
        year: citingYear,
        authors: parseS2Authors(rawCiting.authors),
        topics: extractTopicsFromS2Item(rawCiting),
        doi,
        arxivId,
        contexts,
        intents,
        isInfluential,
      };

      if (citingYear === queryYear) {
        citingPapersInY.push(mappedCiting);
      } else if (includePrevYear && citingYear === queryYear - 1) {
        citingPapersInPrevYear.push(mappedCiting);
      }
    }

    const nextOffset = (data as { next?: number }).next;
    const hasMore =
      typeof nextOffset === 'number' || rawItems.length >= pageSize;
    if (!hasMore) {
      break;
    }
    if (page === maxPages - 1 && hasMore) {
      paginationTruncated = true;
    }
  }

  const result: RawS2PaperCitationsResult = {
    citedPaperId: paperId,
    queryYear,
    citingPapersInY,
    citingPapersInPrevYear,
    excludedUnknownYearCount,
    paginationTruncated,
    retrievedAt: new Date().toISOString(),
  };

  setCachedProviderResponse({
    provider: 'semantic_scholar_paper_citations',
    entityId: paperId,
    queryYear,
    paginationScope,
    payload: result,
  });

  return result;
}
