import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildAdminClearCookieHeader,
  buildAdminSetCookieHeader,
  checkRateLimit,
  classifyTrafficSource,
  computeDailyVisitorId,
  createAdminSessionToken,
  getClientIp,
  isAdminConfigured,
  isLikelyBotUserAgent,
  isRequestAdminAuthenticated,
  verifyAdminPassword,
} from './analytics.ts';
import {
  getConfig,
  hasLiveLLMCredentials,
  hasOpenAlexApiKey,
  hasSemanticScholarApiKey,
  SEMANTIC_SCHOLAR_ATTRIBUTION,
} from './config.ts';
import {
  exportUsageEventsCsv,
  getAdminSummary,
  getJobById,
  getStoryByFingerprint,
  getStoryById,
  listShowcaseStories,
  listUsageEvents,
  recordUsageEvent,
  saveJob,
  saveStory,
  type AdminEventCategory,
  type AdminRange,
  type UsageEventType,
} from './db.ts';
import {
  ALL_PAGES_DEBUG_STORY_ID,
  ALL_PAGES_SHOWCASE_SUMMARY,
  getAllPagesDebugStory,
} from './fixtures/allPagesShowcase.ts';
import { buildDemoDataset, DEMO_PROFILE_SUMMARIES } from './fixtures/demoProfiles.ts';
import { ensureGamesCardOnStoredStory } from './pipeline/games.ts';
import {
  buildStoryFromDataset,
  createJobRecord,
  runStoryGenerationJob,
} from './pipeline/jobRunner.ts';
import { computeMetrics } from './pipeline/metrics.ts';
import { generateAndValidateLLMCandidates } from './providers/llm.ts';
import {
  fetchSemanticScholarAuthorProfile,
  getFriendlyS2OutageMessage,
  isS2AvailabilityErrorCode,
  parseAndCanonicalizeSemanticScholarUrl,
  searchSemanticScholarAuthorsWithMeta,
  SemanticScholarProviderError,
  type FetchFunction,
} from './providers/semanticScholar.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.join(__dirname, 'public');
const ADMIN_HTML_PATH = path.join(__dirname, 'admin', 'index.html');
const MAX_REQUEST_BODY_BYTES = 64 * 1024; // 64 KB cap for JSON API bodies

const ALLOWED_CLIENT_TRACK_EVENTS = new Set<UsageEventType>([
  'page_flip',
  'details_flip',
  'save_png',
  'share_click',
  'wordle_finish',
  'crossword_finish',
  'quiz_answer',
  'issue_open',
]);

export interface ApiDispatchResponse {
  status: number;
  headers: Record<string, string>;
  body: unknown;
  rawBuffer?: Buffer;
  rawText?: string;
}

export interface ApiRequestOptions {
  fetchFn?: FetchFunction;
  awaitJobCompletion?: boolean;
  stepDelayMs?: number;
  req?: http.IncomingMessage;
  headers?: Record<string, string | string[] | undefined>;
  clientIp?: string;
}

function getHeaderSingle(
  headers: Record<string, string | string[] | undefined> | undefined,
  name: string
): string {
  if (!headers) return '';
  const val = headers[name.toLowerCase()];
  if (Array.isArray(val)) return val[0] || '';
  return typeof val === 'string' ? val : '';
}

function resolveSourceFromRequest(
  headers: Record<string, string | string[] | undefined> | undefined,
  body?: Record<string, unknown> | null,
  parsedUrl?: URL
): { source: string; referrerUrl: string | null } {
  // Prefer explicit entry source captured on landing by the client (survives same-origin navigation)
  const bodySource = typeof body?.trafficSource === 'string' ? body.trafficSource.trim() : '';
  const bodyRef = typeof body?.referrerUrl === 'string' ? body.referrerUrl.trim() : '';
  if (bodySource && bodySource.toLowerCase() !== 'direct') {
    return {
      source: bodySource.slice(0, 80),
      referrerUrl: bodyRef ? bodyRef.slice(0, 220) : null,
    };
  }
  const hdrSource = getHeaderSingle(headers, 'x-rw-source').trim();
  const hdrRef = getHeaderSingle(headers, 'x-rw-referrer').trim();
  if (hdrSource && hdrSource.toLowerCase() !== 'direct') {
    return {
      source: hdrSource.slice(0, 80),
      referrerUrl: hdrRef ? hdrRef.slice(0, 220) : null,
    };
  }

  return classifyTrafficSource({
    rawReferrer: bodyRef || hdrRef || getHeaderSingle(headers, 'referer'),
    utmSource: parsedUrl?.searchParams.get('utm_source') || null,
    selfHost: getHeaderSingle(headers, 'host'),
  });
}

function requiresAdminForDebug(): boolean {
  const cfg = getConfig();
  return cfg.isProduction || isAdminConfigured();
}

function parseAdminRange(raw: string | null): AdminRange {
  if (raw === '24h' || raw === '7d' || raw === '30d' || raw === 'all') return raw;
  return '7d';
}

function parseAdminCategory(raw: string | null): AdminEventCategory {
  if (
    raw === 'all' ||
    raw === 'issues' ||
    raw === 'searches' ||
    raw === 'opens' ||
    raw === 'errors' ||
    raw === 'engagement'
  ) {
    return raw;
  }
  return 'all';
}

export async function handleApiRequest(
  method: string,
  rawUrl: string,
  body?: Record<string, unknown> | null,
  options?: ApiRequestOptions
): Promise<ApiDispatchResponse> {
  const cfg = getConfig();
  const parsedUrl = new URL(rawUrl, 'http://127.0.0.1');
  const pathname = parsedUrl.pathname.replace(/\/+$/, '') || '/';
  const jsonHeaders = { 'Content-Type': 'application/json; charset=utf-8' };
  const headers = options?.headers || (options?.req?.headers as Record<string, string | string[] | undefined> | undefined);
  const clientIp = options?.clientIp || (options?.req ? getClientIp(options.req) : null);
  const visitorId = options?.req ? computeDailyVisitorId(options.req) : null;

  // GET /health
  if (method === 'GET' && pathname === '/health') {
    return {
      status: 200,
      headers: jsonHeaders,
      body: { ok: true, status: 'healthy', timestamp: new Date().toISOString() },
    };
  }

  // GET /api/config (public minimal configuration only — no private issue lists or env secrets)
  if (method === 'GET' && pathname === '/api/config') {
    const years: number[] = [];
    for (let y = cfg.currentCalendarYear; y >= cfg.currentCalendarYear - 10; y--) {
      years.push(y);
    }
    return {
      status: 200,
      headers: jsonHeaders,
      body: {
        currentCalendarYear: cfg.currentCalendarYear,
        availableYears: years,
        primaryProvider: 'semantic_scholar',
        semanticScholarApiKeyConfigured: hasSemanticScholarApiKey(cfg),
        semanticScholarAttribution: SEMANTIC_SCHOLAR_ATTRIBUTION,
        liveLLMConfigured: hasLiveLLMCredentials(cfg),
        llmProvider: cfg.llmProvider,
        llmModel: cfg.llmModel,
        demoProfiles: DEMO_PROFILE_SUMMARIES,
      },
    };
  }

  // ============================================================================
  // PRIVATE ADMIN API (/api/admin/*)
  // ============================================================================

  if (method === 'GET' && pathname === '/api/admin/me') {
    return {
      status: 200,
      headers: { ...jsonHeaders, 'Cache-Control': 'no-store' },
      body: {
        configured: isAdminConfigured(),
        authenticated: isRequestAdminAuthenticated(headers),
      },
    };
  }

  if (method === 'POST' && pathname === '/api/admin/login') {
    if (!isAdminConfigured()) {
      return {
        status: 503,
        headers: { ...jsonHeaders, 'Cache-Control': 'no-store' },
        body: {
          code: 'ADMIN_NOT_CONFIGURED',
          error: 'Admin dashboard is disabled until ADMIN_PASSWORD is set in the server environment.',
        },
      };
    }
    if (clientIp) {
      const rl = checkRateLimit(`admin_login::${clientIp}`, 10, 15 * 60 * 1000);
      if (!rl.allowed) {
        return {
          status: 429,
          headers: { ...jsonHeaders, 'Retry-After': String(rl.retryAfterSec) },
          body: {
            code: 'RATE_LIMITED',
            error: `Too many sign-in attempts. Please wait ${rl.retryAfterSec} seconds.`,
          },
        };
      }
    }
    const password = String(body?.password || '');
    if (!verifyAdminPassword(password)) {
      return {
        status: 401,
        headers: { ...jsonHeaders, 'Cache-Control': 'no-store' },
        body: { code: 'INVALID_PASSWORD', error: 'Incorrect password.' },
      };
    }
    const token = createAdminSessionToken();
    return {
      status: 200,
      headers: {
        ...jsonHeaders,
        'Cache-Control': 'no-store',
        'Set-Cookie': buildAdminSetCookieHeader(token, options?.req),
      },
      body: { ok: true, authenticated: true },
    };
  }

  if (method === 'POST' && pathname === '/api/admin/logout') {
    return {
      status: 200,
      headers: {
        ...jsonHeaders,
        'Cache-Control': 'no-store',
        'Set-Cookie': buildAdminClearCookieHeader(),
      },
      body: { ok: true, authenticated: false },
    };
  }

  if (pathname.startsWith('/api/admin/')) {
    if (!isAdminConfigured()) {
      return {
        status: 404,
        headers: { ...jsonHeaders, 'Cache-Control': 'no-store' },
        body: { code: 'ADMIN_NOT_CONFIGURED', error: 'Admin dashboard is not enabled.' },
      };
    }
    if (!isRequestAdminAuthenticated(headers)) {
      return {
        status: 401,
        headers: { ...jsonHeaders, 'Cache-Control': 'no-store' },
        body: { code: 'UNAUTHORIZED', error: 'Admin sign-in required.' },
      };
    }

    if (method === 'GET' && pathname === '/api/admin/summary') {
      const range = parseAdminRange(parsedUrl.searchParams.get('range'));
      const includeDemos = parsedUrl.searchParams.get('demos') === '1';
      return {
        status: 200,
        headers: { ...jsonHeaders, 'Cache-Control': 'no-store' },
        body: getAdminSummary({ range, includeDemos }),
      };
    }

    if (method === 'GET' && pathname === '/api/admin/events') {
      const range = parseAdminRange(parsedUrl.searchParams.get('range'));
      const includeDemos = parsedUrl.searchParams.get('demos') === '1';
      const category = parseAdminCategory(parsedUrl.searchParams.get('category'));
      const search = parsedUrl.searchParams.get('q') || '';
      const limit = Number(parsedUrl.searchParams.get('limit') || 60);
      const offset = Number(parsedUrl.searchParams.get('offset') || 0);
      return {
        status: 200,
        headers: { ...jsonHeaders, 'Cache-Control': 'no-store' },
        body: listUsageEvents({ range, includeDemos, category, search, limit, offset }),
      };
    }

    if (method === 'GET' && pathname === '/api/admin/export.csv') {
      const range = parseAdminRange(parsedUrl.searchParams.get('range'));
      const includeDemos = parsedUrl.searchParams.get('demos') === '1';
      const category = parseAdminCategory(parsedUrl.searchParams.get('category'));
      const search = parsedUrl.searchParams.get('q') || '';
      const csv = exportUsageEventsCsv({ range, includeDemos, category, search });
      const dateStamp = new Date().toISOString().slice(0, 10);
      return {
        status: 200,
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="research-wrapped-usage-${dateStamp}.csv"`,
          'Cache-Control': 'no-store',
        },
        body: null,
        rawText: csv,
      };
    }
  }

  // ============================================================================
  // OPTION B: IN-MAGAZINE ENGAGEMENT TRACKING (POST /api/track)
  // ============================================================================
  if (method === 'POST' && pathname === '/api/track') {
    if (clientIp) {
      const rl = checkRateLimit(`track::${clientIp}`, 180, 60 * 1000);
      if (!rl.allowed) {
        return {
          status: 429,
          headers: jsonHeaders,
          body: { code: 'RATE_LIMITED', error: 'Too many tracking events.' },
        };
      }
    }
    const reqBody = body || {};
    const eventType = String(reqBody.eventType || '').trim() as UsageEventType;
    if (!ALLOWED_CLIENT_TRACK_EVENTS.has(eventType)) {
      return {
        status: 400,
        headers: jsonHeaders,
        body: { code: 'INVALID_EVENT', error: 'Unsupported event type.' },
      };
    }

    const { source, referrerUrl } = resolveSourceFromRequest(headers, reqBody, parsedUrl);
    const storyId = typeof reqBody.storyId === 'string' ? reqBody.storyId.trim() : null;
    const rawMeta =
      reqBody.meta && typeof reqBody.meta === 'object' && !Array.isArray(reqBody.meta)
        ? (reqBody.meta as Record<string, unknown>)
        : null;

    recordUsageEvent({
      eventType,
      visitorId,
      source,
      referrerUrl,
      authorId: typeof reqBody.authorId === 'string' ? reqBody.authorId : null,
      authorName: typeof reqBody.authorName === 'string' ? reqBody.authorName : null,
      isDemo: Boolean(reqBody.isDemo),
      storyId,
      status: typeof reqBody.status === 'string' ? reqBody.status : 'ok',
      meta: rawMeta,
    });

    return {
      status: 200,
      headers: jsonHeaders,
      body: { ok: true },
    };
  }

  // GET /api/debug/newsstand (Locked behind admin login in production or whenever ADMIN_PASSWORD is set)
  if (method === 'GET' && pathname === '/api/debug/newsstand') {
    if (requiresAdminForDebug() && !isRequestAdminAuthenticated(headers)) {
      return {
        status: 401,
        headers: { ...jsonHeaders, 'Cache-Control': 'no-store' },
        body: { code: 'UNAUTHORIZED', error: 'Admin sign-in required for debug newsstand.' },
      };
    }
    const stories = listShowcaseStories();
    const instSet = new Set<string>();
    let totalPrints = 0;
    for (const s of stories) {
      totalPrints += s.printCount || 1;
      for (const inst of s.institutions) instSet.add(inst.toLowerCase());
    }
    return {
      status: 200,
      headers: { ...jsonHeaders, 'Cache-Control': 'no-store' },
      body: {
        showcaseStories: [ALL_PAGES_SHOWCASE_SUMMARY, ...stories],
        demoProfiles: DEMO_PROFILE_SUMMARIES,
        stats: {
          totalStories: stories.length,
          totalInstitutions: instSet.size,
          totalPrints,
        },
      },
    };
  }

  // GET /api/authors/search?q=...(&mode=fast)
  if (method === 'GET' && pathname === '/api/authors/search') {
    if (clientIp) {
      const rl = checkRateLimit(`search::${clientIp}`, 120, 60 * 1000);
      if (!rl.allowed) {
        return {
          status: 429,
          headers: { ...jsonHeaders, 'Retry-After': String(rl.retryAfterSec) },
          body: {
            code: 'RATE_LIMITED',
            error: 'Too many searches right now. Please pause a few seconds and try again.',
            candidates: [],
          },
        };
      }
    }
    const q = (parsedUrl.searchParams.get('q') || '').trim();
    const fast = parsedUrl.searchParams.get('mode') === 'fast';
    if (q.length < 2) {
      return {
        status: 400,
        headers: jsonHeaders,
        body: {
          code: 'INVALID_QUERY',
          error: 'Please enter at least 2 characters to search for a researcher on Semantic Scholar.',
          candidates: [],
        },
      };
    }
    const startedMs = Date.now();
    const { source, referrerUrl } = resolveSourceFromRequest(headers, null, parsedUrl);
    try {
      const { candidates, enriched } = await searchSemanticScholarAuthorsWithMeta(q, {
        fetchFn: options?.fetchFn,
        limit: 6,
        fast,
      });
      // Avoid double-counting progressive 2-phase search: record once per search (enriched or final phase or 0 matches)
      if (!fast || enriched || candidates.length === 0) {
        recordUsageEvent({
          eventType: 'author_search',
          visitorId,
          source,
          referrerUrl,
          queryText: q,
          inputKind: 'name_search',
          status: candidates.length > 0 ? 'ok' : 'no_results',
          durationMs: Date.now() - startedMs,
          meta: { resultCount: candidates.length, enriched },
        });
      }
      return {
        status: 200,
        headers: jsonHeaders,
        body: {
          query: q,
          candidates,
          enriched,
          attribution: SEMANTIC_SCHOLAR_ATTRIBUTION,
        },
      };
    } catch (err) {
      const isProv = err instanceof SemanticScholarProviderError;
      const errCode = isProv ? err.code : 'UPSTREAM_ERROR';
      const errMsg = (err as Error).message;
      const userError = isS2AvailabilityErrorCode(errCode)
        ? getFriendlyS2OutageMessage(errCode)
        : errMsg;
      recordUsageEvent({
        eventType: 'author_search',
        visitorId,
        source,
        referrerUrl,
        queryText: q,
        inputKind: 'name_search',
        status: 'error',
        errorCode: errCode,
        errorMessage: errMsg,
        durationMs: Date.now() - startedMs,
      });
      return {
        status: isProv && err.code === 'RATE_LIMITED' ? 429 : 502,
        headers: jsonHeaders,
        body: {
          code: errCode,
          error: userError,
          candidates: [],
        },
      };
    }
  }

  // POST /api/profile/resolve
  if (method === 'POST' && pathname === '/api/profile/resolve') {
    const reqBody = body || {};
    const demoId = reqBody.demoId as 'established' | 'early_career' | 'sparse' | undefined;
    const requestedYear = Number(reqBody.year || cfg.currentCalendarYear);

    if (demoId && ['established', 'early_career', 'sparse'].includes(demoId)) {
      const { dataset, demoLabel } = buildDemoDataset(demoId, requestedYear);
      const researcherWorks = dataset.works.filter((w) => w.isResearcherWork);
      return {
        status: 200,
        headers: jsonHeaders,
        body: {
          valid: true,
          isDemo: true,
          demoId,
          demoLabel,
          authorId: dataset.researcher.semanticScholarAuthorId,
          canonicalUrl: dataset.researcher.canonicalUrl,
          resolvedUrl: dataset.researcher.canonicalUrl,
          submittedUrl: dataset.researcher.submittedUrl,
          year: requestedYear,
          isCurrentYear: requestedYear === cfg.currentCalendarYear,
          profile: {
            name: dataset.researcher.name,
            affiliation: dataset.researcher.affiliation,
            affiliations: dataset.researcher.affiliations || [],
            hIndex: dataset.researcher.hIndex ?? null,
            interests: dataset.researcher.interests || [],
            samplePublications: researcherWorks.slice(0, 4).map((w) => ({
              title: w.title,
              year: w.publicationYear,
              venue: w.venue,
              citations: w.lifetimeCitations,
            })),
            totalPublicationsFetched: researcherWorks.length,
          },
        },
      };
    }

    const rawProfileUrl = String(reqBody.profileUrl ?? reqBody.scholarUrl ?? '');
    const parsed = parseAndCanonicalizeSemanticScholarUrl(rawProfileUrl);
    if (!parsed.valid) {
      return {
        status: 400,
        headers: jsonHeaders,
        body: {
          valid: false,
          code: parsed.code,
          error: parsed.error,
          submittedUrl: rawProfileUrl,
          year: requestedYear,
        },
      };
    }

    try {
      const rawProfile = await fetchSemanticScholarAuthorProfile(parsed.authorId, {
        fetchFn: options?.fetchFn,
      });

      const topicCounts = new Map<string, number>();
      for (const p of rawProfile.papers) {
        for (const t of p.topics) {
          topicCounts.set(t, (topicCounts.get(t) || 0) + 1);
        }
      }
      const topInterests = [...topicCounts.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 5)
        .map(([t]) => t);

      return {
        status: 200,
        headers: jsonHeaders,
        body: {
          valid: true,
          isDemo: false,
          authorId: parsed.authorId,
          canonicalUrl: parsed.canonicalUrl,
          resolvedUrl: parsed.resolvedUrl || parsed.canonicalUrl,
          submittedUrl: parsed.submittedUrl,
          year: requestedYear,
          isCurrentYear: requestedYear === cfg.currentCalendarYear,
          profile: {
            name: rawProfile.name,
            affiliation: rawProfile.affiliation,
            affiliations: rawProfile.affiliations,
            hIndex: rawProfile.hIndex,
            interests: topInterests,
            samplePublications: rawProfile.papers.slice(0, 5).map((p) => ({
              title: p.title,
              year: p.year,
              venue: p.venue,
              citations: p.citationCount,
            })),
            totalPublicationsFetched: rawProfile.papers.length,
          },
        },
      };
    } catch (err) {
      const isProv = err instanceof SemanticScholarProviderError;
      const errCode = isProv ? err.code : 'UPSTREAM_ERROR';
      const status =
        isProv && err.code === 'AUTHOR_NOT_FOUND'
          ? 404
          : isProv && err.code === 'RATE_LIMITED'
            ? 429
            : isProv && err.code === 'TIMEOUT'
              ? 504
              : 502;
      const userError = isS2AvailabilityErrorCode(errCode)
        ? getFriendlyS2OutageMessage(errCode)
        : (err as Error).message;
      return {
        status,
        headers: jsonHeaders,
        body: {
          valid: false,
          code: errCode,
          recoverable: isProv ? err.recoverable : true,
          error: userError,
          authorId: parsed.authorId,
          canonicalUrl: parsed.canonicalUrl,
          resolvedUrl: parsed.resolvedUrl || parsed.canonicalUrl,
          submittedUrl: parsed.submittedUrl,
          year: requestedYear,
        },
      };
    }
  }

  // POST /api/stories
  if (method === 'POST' && pathname === '/api/stories') {
    const reqBody = body || {};
    const demoId = (reqBody.demoId as 'established' | 'early_career' | 'sparse' | undefined) || null;
    const requestedYear = Number(reqBody.year || cfg.currentCalendarYear);
    const forceRefresh = Boolean(reqBody.forceRefresh);
    const { source, referrerUrl } = resolveSourceFromRequest(headers, reqBody, parsedUrl);

    if (clientIp && !demoId && !isRequestAdminAuthenticated(headers)) {
      const rl = checkRateLimit(`stories::${clientIp}`, 20, 60 * 60 * 1000);
      if (!rl.allowed) {
        recordUsageEvent({
          eventType: 'issue_create',
          visitorId,
          source,
          referrerUrl,
          queryText: String(reqBody.profileUrl ?? reqBody.scholarUrl ?? ''),
          status: 'error',
          errorCode: 'RATE_LIMITED',
          errorMessage: 'Per-visitor hourly issue print limit reached.',
        });
        return {
          status: 429,
          headers: { ...jsonHeaders, 'Retry-After': String(rl.retryAfterSec) },
          body: {
            code: 'RATE_LIMITED',
            error: 'You have printed several issues recently. Please wait a little while and try again.',
          },
        };
      }
    }

    if (
      !Number.isInteger(requestedYear) ||
      requestedYear < 1990 ||
      requestedYear > cfg.currentCalendarYear
    ) {
      return {
        status: 400,
        headers: jsonHeaders,
        body: {
          code: 'INVALID_YEAR',
          error: `Please select a valid publication year between 1990 and ${cfg.currentCalendarYear}.`,
        },
      };
    }

    if (demoId) {
      if (!['established', 'early_career', 'sparse'].includes(demoId)) {
        return {
          status: 400,
          headers: jsonHeaders,
          body: { code: 'INVALID_DEMO_ID', error: `Unknown demo profile "${demoId}".` },
        };
      }
      const { dataset } = buildDemoDataset(demoId, requestedYear);
      const job = createJobRecord({
        profileUrl: dataset.researcher.submittedUrl,
        canonicalUrl: dataset.researcher.canonicalUrl,
        authorId: dataset.researcher.semanticScholarAuthorId,
        year: requestedYear,
        demoId,
      });

      recordUsageEvent({
        eventType: 'issue_create',
        visitorId,
        source,
        referrerUrl,
        authorId: dataset.researcher.semanticScholarAuthorId,
        authorName: dataset.researcher.name,
        queryText: demoId,
        inputKind: 'demo',
        isDemo: true,
        jobId: job.id,
        status: 'started',
      });

      const runnerPromise = runStoryGenerationJob(job.id, {
        fetchFn: options?.fetchFn,
        forceRefresh,
        stepDelayMs: options?.stepDelayMs,
        tracking: { visitorId, source, referrerUrl, inputKind: 'demo' },
      });
      if (options?.awaitJobCompletion) {
        await runnerPromise;
      }
      const latestJob = getJobById(job.id) || job;
      return {
        status: 202,
        headers: jsonHeaders,
        body: { jobId: latestJob.id, job: latestJob },
      };
    }

    const rawProfileUrl = String(reqBody.profileUrl ?? reqBody.scholarUrl ?? '');
    const parsed = parseAndCanonicalizeSemanticScholarUrl(rawProfileUrl);
    if (!parsed.valid) {
      recordUsageEvent({
        eventType: 'issue_create',
        visitorId,
        source,
        referrerUrl,
        queryText: rawProfileUrl,
        inputKind: /scholar\.google\./i.test(rawProfileUrl) ? 'google_scholar' : 'semantic_scholar',
        status: 'error',
        errorCode: parsed.code || 'INVALID_S2_URL',
        errorMessage: parsed.error || 'Invalid profile URL.',
      });
      return {
        status: 400,
        headers: jsonHeaders,
        body: {
          code: parsed.code,
          error: parsed.error,
          submittedUrl: rawProfileUrl,
          year: requestedYear,
        },
      };
    }

    const rawInputKind = String(reqBody.inputKind || '').trim();
    const inputKind =
      rawInputKind === 'name_search' ||
      rawInputKind === 'google_scholar' ||
      rawInputKind === 'semantic_scholar'
        ? rawInputKind
        : parsed.authorId.startsWith('gs:')
          ? 'google_scholar'
          : 'semantic_scholar';
    const hintedName =
      typeof reqBody.researcherName === 'string' && reqBody.researcherName.trim()
        ? reqBody.researcherName.trim()
        : null;

    const job = createJobRecord({
      profileUrl: parsed.submittedUrl,
      canonicalUrl: parsed.canonicalUrl,
      authorId: parsed.authorId,
      year: requestedYear,
      tone: 'hype',
      demoId: null,
    });

    recordUsageEvent({
      eventType: 'issue_create',
      visitorId,
      source,
      referrerUrl,
      authorId: parsed.authorId,
      authorName: hintedName,
      queryText: parsed.submittedUrl,
      inputKind,
      isDemo: false,
      jobId: job.id,
      status: 'started',
    });

    const runnerPromise = runStoryGenerationJob(job.id, {
      fetchFn: options?.fetchFn,
      forceRefresh,
      stepDelayMs: options?.stepDelayMs,
      tracking: { visitorId, source, referrerUrl, inputKind },
    });
    if (options?.awaitJobCompletion) {
      await runnerPromise;
    }

    const latestJob = getJobById(job.id) || job;
    return {
      status: 202,
      headers: jsonHeaders,
      body: { jobId: latestJob.id, job: latestJob },
    };
  }

  // GET /api/jobs/:id
  const jobMatch = pathname.match(/^\/api\/jobs\/([^/]+)$/);
  if (method === 'GET' && jobMatch) {
    const jobId = decodeURIComponent(jobMatch[1]);
    const job = getJobById(jobId);
    if (!job) {
      return {
        status: 404,
        headers: jsonHeaders,
        body: { code: 'JOB_NOT_FOUND', error: `Job "${jobId}" was not found.` },
      };
    }
    return {
      status: 200,
      headers: jsonHeaders,
      body: job,
    };
  }

  // POST /api/jobs/:id/cancel
  const cancelMatch = pathname.match(/^\/api\/jobs\/([^/]+)\/cancel$/);
  if (method === 'POST' && cancelMatch) {
    const jobId = decodeURIComponent(cancelMatch[1]);
    const job = getJobById(jobId);
    if (!job) {
      return {
        status: 404,
        headers: jsonHeaders,
        body: { code: 'JOB_NOT_FOUND', error: `Job "${jobId}" was not found.` },
      };
    }
    if (job.state !== 'completed' && job.state !== 'failed') {
      job.cancelled = true;
      job.state = 'cancelled';
      job.progressDetail = 'Generation cancelled by user.';
      saveJob(job);
      const { source, referrerUrl } = resolveSourceFromRequest(headers, body, parsedUrl);
      recordUsageEvent({
        eventType: 'issue_cancelled',
        visitorId,
        source,
        referrerUrl,
        authorId: job.authorId,
        authorName: job.resolvedProfile?.name || null,
        isDemo: Boolean(job.demoId),
        jobId: job.id,
        status: 'cancelled',
        durationMs: Math.max(0, Date.now() - Date.parse(job.createdAt)),
      });
    }
    return {
      status: 200,
      headers: jsonHeaders,
      body: job,
    };
  }

  // POST /api/jobs/:id/retry
  const retryMatch = pathname.match(/^\/api\/jobs\/([^/]+)\/retry$/);
  if (method === 'POST' && retryMatch) {
    const jobId = decodeURIComponent(retryMatch[1]);
    const job = getJobById(jobId);
    if (!job) {
      return {
        status: 404,
        headers: jsonHeaders,
        body: { code: 'JOB_NOT_FOUND', error: `Job "${jobId}" was not found.` },
      };
    }
    job.cancelled = false;
    job.state = 'queued';
    job.errors = [];
    job.progressDetail = 'Retrying generation (reusing cached Semantic Scholar fetches)...';
    saveJob(job);

    const { source, referrerUrl } = resolveSourceFromRequest(headers, body, parsedUrl);
    recordUsageEvent({
      eventType: 'issue_retry',
      visitorId,
      source,
      referrerUrl,
      authorId: job.authorId,
      authorName: job.resolvedProfile?.name || null,
      isDemo: Boolean(job.demoId),
      jobId: job.id,
      status: 'retrying',
    });

    const runnerPromise = runStoryGenerationJob(job.id, {
      fetchFn: options?.fetchFn,
      forceRefresh: false,
      stepDelayMs: options?.stepDelayMs,
      tracking: {
        visitorId,
        source,
        referrerUrl,
        inputKind: job.demoId
          ? 'demo'
          : job.authorId.startsWith('gs:')
            ? 'google_scholar'
            : 'semantic_scholar',
      },
    });
    if (options?.awaitJobCompletion) {
      await runnerPromise;
    }

    const updated = getJobById(job.id) || job;
    return {
      status: 202,
      headers: jsonHeaders,
      body: { jobId: updated.id, job: updated },
    };
  }

  // GET /api/stories/:id
  const storyMatch = pathname.match(/^\/api\/stories\/([^/]+)$/);
  if (method === 'GET' && storyMatch) {
    const storyId = decodeURIComponent(storyMatch[1]);
    if (storyId === ALL_PAGES_DEBUG_STORY_ID) {
      return {
        status: 200,
        headers: jsonHeaders,
        body: getAllPagesDebugStory(),
      };
    }
    const story = getStoryById(storyId);
    if (!story) {
      return {
        status: 404,
        headers: jsonHeaders,
        body: { code: 'STORY_NOT_FOUND', error: `Story "${storyId}" was not found.` },
      };
    }
    const upgradedStory = ensureGamesCardOnStoredStory(story);
    return {
      status: 200,
      headers: jsonHeaders,
      body: upgradedStory,
    };
  }

  // GET /api/demo or GET /api/demo/:demoId
  const demoMatch = pathname.match(/^\/api\/demo(?:\/([^/]+))?$/);
  if (method === 'GET' && demoMatch) {
    const rawDemoId =
      demoMatch[1] || parsedUrl.searchParams.get('profile') || parsedUrl.searchParams.get('demoId') || 'established';
    const demoId = (
      ['established', 'early_career', 'sparse'].includes(rawDemoId) ? rawDemoId : 'established'
    ) as 'established' | 'early_career' | 'sparse';
    const yearParam = Number(parsedUrl.searchParams.get('year') || 2025);
    const year =
      Number.isInteger(yearParam) && yearParam >= 1990 && yearParam <= cfg.currentCalendarYear
        ? yearParam
        : 2025;

    const fingerprint = `demo::s2::${demoId}::${year}::v${cfg.schemaVersion}::m${cfg.metricEngineVersion}`;
    const cachedStory = getStoryByFingerprint(fingerprint);
    if (cachedStory) {
      return {
        status: 200,
        headers: jsonHeaders,
        body: cachedStory,
      };
    }

    const { dataset, demoLabel, prerecordedLlmJson } = buildDemoDataset(demoId, year);
    const metricsBundle = computeMetrics(dataset);
    const llmOutcome = await generateAndValidateLLMCandidates(dataset, metricsBundle, {
      prerecordedJson: prerecordedLlmJson,
    });
    const story = buildStoryFromDataset(dataset, {
      isDemo: true,
      demoLabel,
      llmCandidates: llmOutcome.candidates,
      llmStatus: llmOutcome.status,
      llmModel: llmOutcome.modelName,
    });
    saveStory(story, fingerprint);

    return {
      status: 200,
      headers: jsonHeaders,
      body: story,
    };
  }

  return {
    status: 404,
    headers: jsonHeaders,
    body: { code: 'NOT_FOUND', error: `API route ${method} ${pathname} not found.` },
  };
}

function escapeHtmlAttr(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const DEFAULT_PUBLIC_ORIGIN = 'https://research-wrapped-2026.fly.dev';
const DEFAULT_LANDING_TITLE = 'Research Wrapped — 2026 Annual Research Edition';
const DEFAULT_LANDING_DESCRIPTION =
  'Turn your Semantic Scholar profile into a flip-through scientific magazine issue — with global impact maps, verbatim citations, unexpected cross-field connections, and a personal 5×5 crossword.';
const DEFAULT_OG_IMAGE_ALT =
  'Research Wrapped 2026 Edition — turn any Semantic Scholar profile into a flip-through scientific magazine issue with global impact maps, verbatim citations, and a personal crossword.';

function normalizeBaseOrigin(raw: string | undefined | null): string | null {
  const trimmed = String(raw || '').trim().replace(/\/+$/, '');
  if (!trimmed) return null;
  if (/^https?:\/\/[a-zA-Z0-9.-]+(?::\d+)?$/.test(trimmed)) {
    return trimmed;
  }
  return null;
}

export function resolveRequestOrigin(
  req?: http.IncomingMessage,
  overrideBaseUrl?: string
): string {
  const fromOverride = normalizeBaseOrigin(overrideBaseUrl);
  if (fromOverride) return fromOverride;

  const fromEnv = normalizeBaseOrigin(process.env.PUBLIC_BASE_URL);
  if (fromEnv) return fromEnv;

  if (req) {
    const headers = req.headers as Record<string, string | string[] | undefined>;
    const rawHost = getHeaderSingle(headers, 'host').split(',')[0].trim();
    if (rawHost && /^[a-zA-Z0-9.-]+(?::\d+)?$/.test(rawHost)) {
      const forwardedProto = getHeaderSingle(headers, 'x-forwarded-proto')
        .split(',')[0]
        .trim()
        .toLowerCase();
      const isLocal = /^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(rawHost);
      const proto =
        forwardedProto === 'http' || forwardedProto === 'https'
          ? forwardedProto
          : isLocal
            ? 'http'
            : 'https';
      return `${proto}://${rawHost}`;
    }
  }

  return DEFAULT_PUBLIC_ORIGIN;
}

function injectSocialMeta(
  baseHtml: string,
  opts: {
    title: string;
    description: string;
    url: string;
    imageUrl: string;
    imageAlt: string;
    ogType: 'website' | 'article';
  }
): string {
  const metaTags = [
    '<!-- SOCIAL_META_START -->',
    `<meta name="description" content="${escapeHtmlAttr(opts.description)}" />`,
    `<meta property="og:site_name" content="Research Wrapped" />`,
    `<meta property="og:type" content="${escapeHtmlAttr(opts.ogType)}" />`,
    `<meta property="og:url" content="${escapeHtmlAttr(opts.url)}" />`,
    `<meta property="og:title" content="${escapeHtmlAttr(opts.title)}" />`,
    `<meta property="og:description" content="${escapeHtmlAttr(opts.description)}" />`,
    `<meta property="og:image" content="${escapeHtmlAttr(opts.imageUrl)}" />`,
    `<meta property="og:image:type" content="image/png" />`,
    `<meta property="og:image:width" content="1200" />`,
    `<meta property="og:image:height" content="630" />`,
    `<meta property="og:image:alt" content="${escapeHtmlAttr(opts.imageAlt)}" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:title" content="${escapeHtmlAttr(opts.title)}" />`,
    `<meta name="twitter:description" content="${escapeHtmlAttr(opts.description)}" />`,
    `<meta name="twitter:image" content="${escapeHtmlAttr(opts.imageUrl)}" />`,
    `<meta name="twitter:image:alt" content="${escapeHtmlAttr(opts.imageAlt)}" />`,
    '<!-- SOCIAL_META_END -->',
  ].join('\n    ');

  let updated = baseHtml.replace(
    /<title>[^<]*<\/title>/,
    `<title>${escapeHtmlAttr(opts.title)}</title>`
  );

  if (/<!--\s*SOCIAL_META_START\s*-->[\s\S]*?<!--\s*SOCIAL_META_END\s*-->/.test(updated)) {
    updated = updated.replace(
      /<!--\s*SOCIAL_META_START\s*-->[\s\S]*?<!--\s*SOCIAL_META_END\s*-->/,
      metaTags
    );
  } else {
    updated = updated.replace(
      /<title>[^<]*<\/title>/,
      `<title>${escapeHtmlAttr(opts.title)}</title>\n    ${metaTags}`
    );
  }
  return updated;
}

export function renderLandingHtml(baseUrl?: string): string | null {
  const indexHtmlPath = path.join(PUBLIC_DIR, 'index.html');
  if (!fs.existsSync(indexHtmlPath)) return null;
  const baseHtml = fs.readFileSync(indexHtmlPath, 'utf8');
  const origin = resolveRequestOrigin(undefined, baseUrl);
  return injectSocialMeta(baseHtml, {
    title: DEFAULT_LANDING_TITLE,
    description: DEFAULT_LANDING_DESCRIPTION,
    url: `${origin}/`,
    imageUrl: `${origin}/og-image.png`,
    imageAlt: DEFAULT_OG_IMAGE_ALT,
    ogType: 'website',
  });
}

export function renderSharedIssueHtml(storyId: string, baseUrl?: string): string | null {
  const indexHtmlPath = path.join(PUBLIC_DIR, 'index.html');
  if (!fs.existsSync(indexHtmlPath)) return null;
  const baseHtml = fs.readFileSync(indexHtmlPath, 'utf8');
  const origin = resolveRequestOrigin(undefined, baseUrl);
  const story =
    storyId === ALL_PAGES_DEBUG_STORY_ID ? getAllPagesDebugStory() : getStoryById(storyId);
  if (!story) {
    return injectSocialMeta(baseHtml, {
      title: DEFAULT_LANDING_TITLE,
      description: DEFAULT_LANDING_DESCRIPTION,
      url: `${origin}/`,
      imageUrl: `${origin}/og-image.png`,
      imageAlt: DEFAULT_OG_IMAGE_ALT,
      ogType: 'website',
    });
  }

  const researcherName = story.researcher?.name || 'Researcher';
  const year = story.year || 2026;
  const globeCard = story.cards?.find((c) => c.kind === 'research_passport');
  const vd = (globeCard?.visualData || {}) as { totalCountries?: number; countries?: unknown[] };
  const countryCount = Number(
    vd.totalCountries || (Array.isArray(vd.countries) ? vd.countries.length : 0)
  );
  const pageCount = Array.isArray(story.cards) ? story.cards.length : 0;

  const title = `${researcherName} — Research Wrapped ${year}`;
  const descParts = [`Flip through ${researcherName}’s ${year} Research Wrapped journal`];
  const statBits: string[] = [];
  if (countryCount >= 2) statBits.push(`${countryCount} countries`);
  if (pageCount > 0) statBits.push(`${pageCount} pages`);
  const description =
    statBits.length > 0 ? `${descParts[0]} (${statBits.join(' · ')}).` : `${descParts[0]}.`;

  return injectSocialMeta(baseHtml, {
    title,
    description,
    url: `${origin}/issue/${encodeURIComponent(storyId)}`,
    imageUrl: `${origin}/og-image.png`,
    imageAlt: `${researcherName}’s ${year} Research Wrapped scientific magazine issue.`,
    ogType: 'article',
  });
}

function serveStaticFile(
  urlObj: URL,
  req: http.IncomingMessage,
  res: http.ServerResponse
): void {
  const reqPath = urlObj.pathname;
  const cleanPath = reqPath.replace(/\/+$/, '') || '/';
  const headers = req.headers as Record<string, string | string[] | undefined>;
  const ua = getHeaderSingle(headers, 'user-agent');
  const isHuman = !isLikelyBotUserAgent(ua);

  // Private Admin Dashboard (/admin) — stored outside src/public so static handler never leaks it
  if (cleanPath === '/admin') {
    if (!fs.existsSync(ADMIN_HTML_PATH)) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Admin dashboard not found.');
      return;
    }
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex, nofollow',
    });
    res.end(fs.readFileSync(ADMIN_HTML_PATH));
    return;
  }

  // Lock /debug and /newsstand behind admin login in production or when ADMIN_PASSWORD is set
  const isDebugRoute =
    cleanPath === '/debug' ||
    cleanPath === '/newsstand' ||
    urlObj.searchParams.get('debug') === '1';
  if (isDebugRoute && requiresAdminForDebug() && !isRequestAdminAuthenticated(headers)) {
    res.writeHead(302, {
      Location: `/admin?next=${encodeURIComponent(reqPath + urlObj.search)}`,
      'Cache-Control': 'no-store',
    });
    res.end();
    return;
  }

  const requestOrigin = resolveRequestOrigin(req);

  // Dedicated shareable journal permalink route: /issue/:storyId
  const issueMatch = reqPath.match(/^\/issue\/([^/]+)\/?$/);
  if (issueMatch) {
    const storyId = decodeURIComponent(issueMatch[1]);
    const html = renderSharedIssueHtml(storyId, requestOrigin);
    if (html) {
      if (isHuman && storyId !== ALL_PAGES_DEBUG_STORY_ID) {
        const story = getStoryById(storyId);
        const { source, referrerUrl } = classifyTrafficSource({
          rawReferrer: getHeaderSingle(headers, 'referer'),
          utmSource: urlObj.searchParams.get('utm_source'),
          selfHost: getHeaderSingle(headers, 'host'),
        });
        recordUsageEvent({
          eventType: 'issue_open',
          visitorId: computeDailyVisitorId(req),
          source,
          referrerUrl,
          authorId: story?.researcher?.semanticScholarAuthorId || null,
          authorName: story?.researcher?.name || null,
          isDemo: Boolean(story?.isDemo),
          storyId,
          status: story ? 'ok' : 'not_found',
          meta: { via: 'shared_link' },
        });
      }
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-cache',
      });
      res.end(html);
      return;
    }
  }

  // Track human landing page visits with traffic source (skip /debug visits and bots)
  if (cleanPath === '/' && !isDebugRoute && isHuman) {
    const { source, referrerUrl } = classifyTrafficSource({
      rawReferrer: getHeaderSingle(headers, 'referer'),
      utmSource: urlObj.searchParams.get('utm_source'),
      selfHost: getHeaderSingle(headers, 'host'),
    });
    recordUsageEvent({
      eventType: 'page_visit',
      visitorId: computeDailyVisitorId(req),
      source,
      referrerUrl,
      status: 'ok',
      meta: { path: '/' },
    });
  }

  if (cleanPath === '/' || reqPath === '/index.html') {
    const landingHtml = renderLandingHtml(requestOrigin);
    if (landingHtml) {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-cache',
      });
      res.end(landingHtml);
      return;
    }
  }

  const safePath = reqPath === '/' ? '/index.html' : reqPath;
  const resolved = path.resolve(PUBLIC_DIR, `.${safePath}`);
  if (!resolved.startsWith(PUBLIC_DIR) || !fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) {
    // SPA fallback to index.html for non-API routes
    const landingHtml = renderLandingHtml(requestOrigin);
    if (landingHtml) {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-cache',
      });
      res.end(landingHtml);
      return;
    }
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
    return;
  }

  const ext = path.extname(resolved).toLowerCase();
  const mimeTypes: Record<string, string> = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.txt': 'text/plain; charset=utf-8',
    '.wav': 'audio/wav',
  };
  const payload = fs.readFileSync(resolved);
  const cacheControl = cleanPath === '/og-image.png' ? 'public, max-age=3600' : 'no-cache';
  res.writeHead(200, {
    'Content-Type': mimeTypes[ext] || 'application/octet-stream',
    'Content-Length': String(payload.byteLength),
    'Cache-Control': cacheControl,
  });
  res.end(payload);
}

export function createHttpServer(): http.Server {
  return http.createServer(async (req, res) => {
    try {
      const method = req.method || 'GET';
      const rawUrl = req.url || '/';

      if (rawUrl.startsWith('/api/') || rawUrl === '/health' || rawUrl.startsWith('/health?')) {
        let parsedBody: Record<string, unknown> | null = null;
        if (method === 'POST' || method === 'PUT') {
          try {
            const chunks: Buffer[] = [];
            let totalBytes = 0;
            for await (const chunk of req) {
              const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
              totalBytes += buf.length;
              if (totalBytes > MAX_REQUEST_BODY_BYTES) {
                res.writeHead(413, { 'Content-Type': 'application/json; charset=utf-8' });
                res.end(
                  JSON.stringify({
                    code: 'PAYLOAD_TOO_LARGE',
                    error: 'Request payload is too large.',
                  })
                );
                return;
              }
              chunks.push(buf);
            }
            const rawStr = Buffer.concat(chunks).toString('utf8').trim();
            parsedBody = rawStr ? (JSON.parse(rawStr) as Record<string, unknown>) : {};
          } catch {
            res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(
              JSON.stringify({ code: 'INVALID_JSON', error: 'Request body must be valid JSON.' })
            );
            return;
          }
        }

        const result = await handleApiRequest(method, rawUrl, parsedBody, { req });
        res.writeHead(result.status, result.headers);
        if (result.rawBuffer) {
          res.end(result.rawBuffer);
        } else if (typeof result.rawText === 'string') {
          res.end(result.rawText);
        } else {
          res.end(JSON.stringify(result.body));
        }
        return;
      }

      const urlObj = new URL(rawUrl, 'http://127.0.0.1');
      serveStaticFile(urlObj, req, res);
    } catch (err) {
      console.error('Unhandled request error:', (err as Error)?.message || err);
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(
          JSON.stringify({
            code: 'INTERNAL_ERROR',
            error: 'An unexpected server error occurred. Please try again.',
          })
        );
      }
    }
  });
}

// Start server if invoked directly
if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const cfg = getConfig();
  const server = createHttpServer();
  server.listen(cfg.port, cfg.host, () => {
    console.log(
      `\n✨ Research Wrapped server running at http://${cfg.host}:${cfg.port}\n` +
        `   - Primary Data Source: Semantic Scholar Academic Graph API (${
          hasSemanticScholarApiKey(cfg) ? 'API key configured' : 'Public rate limit pool'
        })\n` +
        `   - OpenAlex API: ${
          hasOpenAlexApiKey(cfg) ? 'API key configured' : 'Keyless shared pool'
        }\n` +
        `   - Live LLM (${cfg.llmProvider}): ${
          hasLiveLLMCredentials(cfg) ? 'Configured' : 'Deterministic fallback ready'
        }\n` +
        `   - Admin Dashboard (/admin): ${
          isAdminConfigured() ? 'Enabled (password protected)' : 'Disabled (set ADMIN_PASSWORD to enable)'
        }\n`
    );
  });
}
