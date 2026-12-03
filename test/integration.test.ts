import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { classifyTrafficSource, resetRateLimitsForTests } from '../src/analytics.ts';
import { getDb, listShowcaseStories, recordUsageEvent, resetDbForTests, saveStory } from '../src/db.ts';
import {
  noteS2Cooldown,
  resetS2PacerForTests,
  waitForS2RateSlot,
} from '../src/providers/semanticScholar.ts';
import { handleApiRequest, renderLandingHtml, renderSharedIssueHtml } from '../src/server.ts';
import type { Job, Story } from '../src/types.ts';

describe('API & Semantic Scholar Pipeline Integration Tests (In-Process Router + SQLite Persistence)', () => {
  beforeEach(() => {
    resetDbForTests(':memory:');
    resetRateLimitsForTests();
    delete process.env.ADMIN_PASSWORD;
    delete process.env.NODE_ENV;
    delete process.env.OPENALEX_API_KEY;
  });

  it('GET /api/config returns minimal public config without leaking showcase issues or env instructions', async () => {
    const res = await handleApiRequest('GET', '/api/config');
    assert.equal(res.status, 200);
    const body = res.body as Record<string, unknown>;
    assert.equal(body.primaryProvider, 'semantic_scholar');
    assert.ok(body.semanticScholarAttribution);
    assert.equal(typeof body.currentCalendarYear, 'number');
    assert.ok(Array.isArray(body.availableYears));
    assert.equal((body.demoProfiles as unknown[]).length, 3);
    assert.equal(body.showcaseStories, undefined);
    assert.equal(body.setupInstructions, undefined);
    assert.equal(body.audioAttribution, undefined);
  });

  it('POST /api/profile/resolve rejects Google Scholar non-profile URLs missing ?user= parameter', async () => {
    const res = await handleApiRequest('POST', '/api/profile/resolve', {
      profileUrl: 'https://scholar.google.com/scholar?q=yejin+choi',
      year: 2025,
    });
    assert.equal(res.status, 400);
    const body = res.body as { valid: boolean; code: string; error: string };
    assert.equal(body.valid, false);
    assert.equal(body.code, 'LEGACY_GOOGLE_SCHOLAR_URL');
    assert.match(body.error, /Google Scholar|Semantic Scholar/i);
  });

  it('GET /api/authors/search searches Semantic Scholar authors by name', async () => {
    const mockFetch: typeof globalThis.fetch = async (input) => {
      const url = String(input);
      if (url.includes('/graph/v1/author/search')) {
        return new Response(
          JSON.stringify({
            data: [
              {
                authorId: '2157025',
                name: 'Gabriel Stanovsky',
                affiliations: ['The Hebrew University of Jerusalem'],
                paperCount: 116,
                citationCount: 5356,
                hIndex: 31,
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('{}', { status: 404 });
    };

    const res = await handleApiRequest(
      'GET',
      '/api/authors/search?q=Gabriel%20Stanovsky',
      null,
      { fetchFn: mockFetch }
    );
    assert.equal(res.status, 200);
    const body = res.body as { candidates: { authorId: string; name: string; url: string }[] };
    assert.equal(body.candidates.length, 1);
    assert.equal(body.candidates[0].authorId, '2157025');
    assert.equal(body.candidates[0].url, 'https://www.semanticscholar.org/author/2157025');
  });

  it('GET /health returns 200 ok and dropped legacy routes (/api/blend, /revoice, /audio) return 404', async () => {
    const health = await handleApiRequest('GET', '/health');
    assert.equal(health.status, 200);
    assert.equal((health.body as { ok: boolean }).ok, true);

    const audio = await handleApiRequest('GET', '/api/audio/theme.wav');
    assert.equal(audio.status, 404);

    const blend = await handleApiRequest('POST', '/api/blend', {
      profileUrlA: 'https://www.semanticscholar.org/author/1001',
      profileUrlB: 'https://www.semanticscholar.org/author/2002',
    });
    assert.equal(blend.status, 404);

    const revoice = await handleApiRequest('POST', '/api/stories/demo_123/revoice', {
      tone: 'roast',
    });
    assert.equal(revoice.status, 404);
  });

  it('GET /api/demo builds and persists a labeled demo story and serves cached story on repeat requests', async () => {
    const res1 = await handleApiRequest('GET', '/api/demo/established?year=2025');
    assert.equal(res1.status, 200);
    const story1 = res1.body as Story;
    assert.equal(story1.isDemo, true);
    assert.equal(story1.year, 2025);
    assert.ok(story1.cards.length >= 7);
    assert.ok(story1.attribution.notice.includes('Semantic Scholar'));

    const res2 = await handleApiRequest('GET', '/api/demo/established?year=2025');
    const story2 = res2.body as Story;
    assert.equal(story2.id, story1.id);
  });

  it('POST /api/stories with mocked Semantic Scholar Graph API (including 429 rate-limit backoff,contexts, intents & isInfluential) executes full pipeline', async () => {
    let authorFetchCount = 0;
    let rateLimitedOnce = false;

    const mockFetch: typeof globalThis.fetch = async (input) => {
      const url = String(input);

      if (url.includes('/graph/v1/author/2157025')) {
        authorFetchCount++;
        return new Response(
          JSON.stringify({
            authorId: '2157025',
            name: 'Gabriel Stanovsky',
            affiliations: ['The Hebrew University of Jerusalem'],
            paperCount: 3,
            citationCount: 5356,
            hIndex: 31,
            papers: [
              {
                paperId: 'S2_PAPER_2019_BIAS',
                corpusId: 195001,
                externalIds: { DOI: '10.18653/v1/P19-1164' },
                title: 'Evaluating Gender Bias in Machine Translation',
                abstract:
                  'We present WinoMT, the first challenge set and automatic evaluation protocol for gender bias in machine translation.',
                venue: 'Annual Meeting of the Association for Computational Linguistics',
                year: 2019,
                citationCount: 680,
                influentialCitationCount: 95,
                fieldsOfStudy: ['Computer Science'],
                s2FieldsOfStudy: [{ category: 'Computer Science' }, { category: 'Linguistics' }],
                authors: [{ name: 'Gabriel Stanovsky' }, { name: 'Noah A. Smith' }, { name: 'Luke Zettlemoyer' }],
              },
              {
                paperId: 'S2_PAPER_2025_A',
                corpusId: 270001,
                externalIds: { DOI: '10.1000/stanovsky.2025.a' },
                title: 'Compositional Instruction Following: Stress-Testing Multi-Constraint Generation',
                abstract:
                  'We introduce a compositional evaluation suite measuring how large language models trade off competing structural constraints.',
                venue: 'Transactions of the Association for Computational Linguistics',
                year: 2025,
                citationCount: 4,
                influentialCitationCount: 1,
                fieldsOfStudy: ['Computer Science'],
                authors: [{ name: 'Gabriel Stanovsky' }, { name: 'Dana Levi' }],
              },
              {
                paperId: 'S2_PAPER_2025_B',
                corpusId: 270002,
                externalIds: { DOI: '10.1000/stanovsky.2025.b' },
                title: 'Cross-Lingual Knowledge Editing: Preserving Faktuality Across Morphologies',
                abstract:
                  'We analyze how localized parameter edits propagate across morphologically rich languages and propose a morphology-aware projection layer.',
                venue: 'Conference on Empirical Methods in Natural Language Processing',
                year: 2025,
                citationCount: 2,
                influentialCitationCount: 0,
                fieldsOfStudy: ['Computer Science', 'Linguistics'],
                authors: [{ name: 'Gabriel Stanovsky' }, { name: 'Dana Levi' }, { name: 'Yael Cohen' }],
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes('/graph/v1/paper/S2_PAPER_2019_BIAS/citations')) {
        // Simulate a 429 rate-limit response on the first request to verify Retry-After handling
        if (!rateLimitedOnce) {
          rateLimitedOnce = true;
          return new Response('Rate limit exceeded', {
            status: 429,
            headers: { 'Retry-After': '0' },
          });
        }
        return new Response(
          JSON.stringify({
            offset: 0,
            data: [
              {
                contexts: [
                  'We directly use the WinoMT evaluation pipeline introduced by Stanovsky et al. (2019) to benchmark our gender-aware neural machine translation decoder across 8 languages.',
                ],
                intents: ['methodology'],
                isInfluential: true,
                citingPaper: {
                  paperId: 'CW_2025_NMT',
                  corpusId: 300001,
                  title: 'Morphology-Aware Gender Debiasing in Low-Resource Machine Translation',
                  year: 2025,
                  venue: 'Machine Translation Journal',
                  externalIds: { DOI: '10.1000/citing.nmt.2025' },
                  fieldsOfStudy: ['Computer Science'],
                  authors: [{ name: 'Elena Petrova' }, { name: 'Marco Rossi' }],
                },
              },
              {
                contexts: [
                  'Building on Stanovsky et al. (2019), we adapt occupational stereotyping metrics to audit clinical triage summarization notes in emergency medicine.',
                ],
                intents: ['extends'],
                isInfluential: true,
                citingPaper: {
                  paperId: 'CW_2025_CLINICAL',
                  corpusId: 300002,
                  title: 'Auditing Demographic Bias in Automated Emergency Triage Summaries',
                  year: 2025,
                  venue: 'Journal of Biomedical Informatics',
                  externalIds: { DOI: '10.1000/citing.clinical.2025' },
                  fieldsOfStudy: ['Medicine', 'Health Informatics'],
                  authors: [{ name: 'Sarah Jenkins' }, { name: 'David Kim' }],
                },
              },
              {
                contexts: ['Unverified preprint without year.'],
                intents: ['background'],
                isInfluential: false,
                citingPaper: {
                  paperId: 'CW_NO_YEAR',
                  title: 'Working Draft Without Publication Year',
                  year: null,
                  authors: [{ name: 'Anon Author' }],
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes('/graph/v1/paper/S2_PAPER_2025_A/citations') || url.includes('/graph/v1/paper/S2_PAPER_2025_B/citations')) {
        return new Response(
          JSON.stringify({
            offset: 0,
            data: [
              {
                contexts: ['We also evaluate on Stanovsky and Levi (2025).'],
                intents: ['result'],
                isInfluential: false,
                citingPaper: {
                  paperId: 'CW_2025_NMT', // Same citing paper citing multiple works of the researcher!
                  corpusId: 300001,
                  title: 'Morphology-Aware Gender Debiasing in Low-Resource Machine Translation',
                  year: 2025,
                  venue: 'Machine Translation Journal',
                  externalIds: { DOI: '10.1000/citing.nmt.2025' },
                  fieldsOfStudy: ['Computer Science'],
                  authors: [{ name: 'Elena Petrova' }, { name: 'Marco Rossi' }],
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes('api.openalex.org')) {
        return new Response(
          JSON.stringify({
            id: 'https://openalex.org/W_MOCK_1',
            title: 'Morphology-Aware Gender Debiasing in Low-Resource Machine Translation',
            publication_year: 2025,
            authorships: [
              { author: { display_name: 'Elena Petrova' }, countries: ['DE', 'IT'] },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      return new Response(JSON.stringify({}), { status: 404 });
    };

    const postRes = await handleApiRequest(
      'POST',
      '/api/stories',
      {
        profileUrl: 'https://www.semanticscholar.org/author/Gabriel-Stanovsky/2157025',
        year: 2025,
      },
      { fetchFn: mockFetch, awaitJobCompletion: true, stepDelayMs: 0 }
    );

    assert.equal(postRes.status, 202);
    const { job } = postRes.body as { jobId: string; job: Job };
    assert.equal(job.state, 'completed');
    assert.ok(job.storyId);
    assert.equal(authorFetchCount, 1);
    assert.equal(rateLimitedOnce, true, 'Should have recovered from HTTP 429 rate-limit');

    const storyRes = await handleApiRequest('GET', `/api/stories/${job.storyId}`);
    assert.equal(storyRes.status, 200);
    const story = storyRes.body as Story;
    assert.equal(story.researcher.name, 'Gabriel Stanovsky');
    assert.equal(story.researcher.semanticScholarAuthorId, '2157025');
    assert.equal(story.primaryProvider, 'semantic_scholar');
    assert.equal(story.isDemo, false);
    assert.equal(story.coverage.excludedUnknownYearCitations, 1);

    // Verify that CW_2025_NMT citing all 3 works + CW_2025_CLINICAL citing 1 work = 4 citation links and 2 distinct citing papers!
    const overviewCard = story.cards.find((c) => c.kind === 'year_overview');
    assert.ok(overviewCard);
    assert.equal(overviewCard.visualData.distinctCitingPapers, 2);
    assert.equal(overviewCard.visualData.citationLinks, 4);

    // Verify retired card kinds (biggest_hit, helped_build, new_release, era_shift, double_feature, research_shift, unexpected_connection) are excluded from live magazine editions
    const retiredKinds = new Set([
      'biggest_hit',
      'helped_build',
      'new_release',
      'era_shift',
      'double_feature',
      'research_shift',
      'unexpected_connection',
    ]);
    for (const c of story.cards) {
      assert.ok(
        !retiredKinds.has(c.kind),
        `Live magazine should exclude retired card kind "${c.kind}"`
      );
    }
  });

  it('labels retained historical Google Scholar stories by their original source when loaded from SQLite', async () => {
    const db = getDb();
    const legacyStoryJson = JSON.stringify({
      id: 'story_legacy_scholar_2025',
      researcher: {
        id: 'res_legacy',
        name: 'Prof. Legacy Scholar',
        affiliation: 'University X',
        submittedScholarUrl: 'https://scholar.google.com/citations?user=LEGACY123',
        canonicalScholarUrl: 'https://scholar.google.com/citations?user=LEGACY123&hl=en',
        scholarUserId: 'LEGACY123',
      },
      year: 2025,
      isCurrentYear: false,
      yearLabel: '2025',
      retrievalCutoff: '2026-11-12T00:00:00Z',
      isDemo: false,
      demoLabel: null,
      dataSources: [{ provider: 'Google Scholar (via SerpApi)', role: 'Primary', status: 'used' }],
      coverage: {
        completeness: 'complete',
        inspectedPapers: 5,
        totalProfilePapers: 5,
        excludedUnknownYearCitations: 0,
        paginationTruncated: false,
        selfCitationsIncluded: true,
        warnings: [],
      },
      generationVersions: {
        schemaVersion: '1.0.0',
        metricEngineVersion: '1.0.0',
        promptVersion: '1.0.0',
        llmModel: 'deterministic',
        llmStatus: 'fallback_deterministic',
      },
      cards: [],
      createdAt: '2026-11-12T00:00:00Z',
    });

    db.prepare(`
      INSERT INTO stories (id, cache_fingerprint, scholar_user_id, year, is_demo, story_json, created_at)
      VALUES (?, ?, ?, ?, 0, ?, ?)
    `).run(
      'story_legacy_scholar_2025',
      'live::LEGACY123::2025::v1',
      'LEGACY123',
      2025,
      legacyStoryJson,
      '2026-11-12T00:00:00Z'
    );

    const res = await handleApiRequest('GET', '/api/stories/story_legacy_scholar_2025');
    assert.equal(res.status, 200);
    const loaded = res.body as Story;
    assert.equal(loaded.isLegacySource, true);
    assert.equal(loaded.primaryProvider, 'google_scholar');
    assert.match(loaded.legacySourceLabel || '', /Original Source: Google Scholar/i);
  });

  it('supports job cancellation and retry without discarding cached Semantic Scholar author profile fetches', async () => {
    let profileCalls = 0;
    let remainingCitesFailures = 4; // Exhausts initial attempt + 3 retries on first run

    const mockFetch: typeof globalThis.fetch = async (input) => {
      const url = String(input);
      if (url.includes('/graph/v1/author/999888')) {
        profileCalls++;
        return new Response(
          JSON.stringify({
            authorId: '999888',
            name: 'Dr. Retry Test',
            affiliations: ['Retry Lab'],
            paperCount: 1,
            citationCount: 5,
            hIndex: 1,
            papers: [
              {
                paperId: 'S2_RET_2024',
                title: 'Resilient Caching in Distributed Pipelines',
                venue: 'Systems Conf',
                year: 2024,
                citationCount: 5,
                authors: [{ name: 'Dr. Retry Test' }],
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/graph/v1/paper/S2_RET_2024/citations')) {
        if (remainingCitesFailures > 0) {
          remainingCitesFailures--;
          return new Response('Upstream gateway timeout', { status: 502 });
        }
        return new Response(
          JSON.stringify({
            offset: 0,
            data: [
              {
                contexts: ['Cites Resilient Caching.'],
                intents: ['background'],
                isInfluential: false,
                citingPaper: {
                  paperId: 'CW_RET_1',
                  title: 'Fault-Tolerant Workflow Orchestration in 2025',
                  year: 2025,
                  venue: 'Systems Journal',
                  authors: [{ name: 'A. Smith' }],
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('{}', { status: 404 });
    };

    const res1 = await handleApiRequest(
      'POST',
      '/api/stories',
      {
        profileUrl: 'https://www.semanticscholar.org/author/Retry-Test/999888',
        year: 2025,
      },
      { fetchFn: mockFetch, awaitJobCompletion: true }
    );
    const job1 = (res1.body as { job: Job }).job;
    assert.equal(job1.state, 'failed');
    assert.equal(profileCalls, 1);

    // Retry reuses the cached author profile fetch (profileCalls stays 1!) and completes
    const resRetry = await handleApiRequest(
      'POST',
      `/api/jobs/${job1.id}/retry`,
      {},
      { fetchFn: mockFetch, awaitJobCompletion: true }
    );
    const jobRetried = (resRetry.body as { job: Job }).job;
    assert.equal(jobRetried.state, 'completed');
    assert.equal(profileCalls, 1, 'Author profile should be served from SQLite cache on retry');
    assert.ok(jobRetried.storyId);
  });

  it('paginates /author/{id}/papers and /paper/{id}/citations across multiple pages and flags truncation honestly', async () => {
    const requestedOffsets: number[] = [];

    const mockFetch: typeof globalThis.fetch = async (input) => {
      const url = String(input);
      if (url.includes('/graph/v1/author/777111?fields=')) {
        return new Response(
          JSON.stringify({
            authorId: '777111',
            name: 'Dr. Pagination Test',
            affiliations: ['Pagination Institute'],
            paperCount: 3, // 1 embedded + 2 on /papers endpoint
            citationCount: 150,
            hIndex: 10,
            papers: [
              {
                paperId: 'P_PAGE_1',
                title: 'First Paper With Paginated Citations',
                year: 2022,
                citationCount: 150,
                authors: [{ name: 'Dr. Pagination Test' }],
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/graph/v1/author/777111/papers')) {
        return new Response(
          JSON.stringify({
            offset: 1,
            data: [
              {
                paperId: 'P_PAGE_2',
                title: 'Second Paper From Author Papers Endpoint',
                year: 2025,
                citationCount: 0,
                authors: [{ name: 'Dr. Pagination Test' }],
              },
              {
                paperId: 'P_PAGE_3',
                title: 'Third Paper From Author Papers Endpoint',
                year: 2025,
                citationCount: 0,
                authors: [{ name: 'Dr. Pagination Test' }],
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/graph/v1/paper/P_PAGE_1/citations')) {
        const parsed = new URL(url);
        const offset = Number(parsed.searchParams.get('offset') || 0);
        requestedOffsets.push(offset);
        const batch = Array.from({ length: 100 }, (_, i) => ({
          contexts: [],
          intents: [],
          isInfluential: false,
          citingPaper: {
            paperId: `CW_BATCH_${offset + i}`,
            title: `Citing Paper #${offset + i}`,
            year: 2025,
            authors: [{ name: `Author ${offset + i}` }],
          },
        }));
        return new Response(
          JSON.stringify({
            offset,
            next: offset + 100, // Always signals another page so maxPages truncation is triggered
            data: batch,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('{}', { status: 404 });
    };

    const res = await handleApiRequest(
      'POST',
      '/api/stories',
      {
        profileUrl: 'https://www.semanticscholar.org/author/Pagination-Test/777111',
        year: 2025,
      },
      { fetchFn: mockFetch, awaitJobCompletion: true }
    );
    const job = (res.body as { job: Job }).job;
    assert.equal(job.state, 'completed');
    assert.ok(requestedOffsets.length >= 2, 'Expected multiple citation pages to be requested');
    assert.deepEqual(requestedOffsets.slice(0, 2), [0, 100]);

    const storyRes = await handleApiRequest('GET', `/api/stories/${job.storyId}`);
    const story = storyRes.body as Story;
    assert.equal(story.coverage.totalProfilePapers, 3);
    assert.equal(story.coverage.paginationTruncated, true);
    assert.equal(story.coverage.completeness, 'partial');
  });

  it('tracks Option B in-magazine actions, traffic sources, and gates /api/admin/* + /api/debug/newsstand behind ADMIN_PASSWORD', async () => {
    // 1. Traffic source classification checks
    assert.equal(
      classifyTrafficSource({ rawReferrer: 'https://t.co/abc123', selfHost: 'rw.example.org' }).source,
      'X / Twitter'
    );
    assert.equal(
      classifyTrafficSource({ rawReferrer: 'https://bsky.app/profile/alice', selfHost: 'rw.example.org' }).source,
      'Bluesky'
    );
    assert.equal(
      classifyTrafficSource({ rawReferrer: 'https://www.linkedin.com/feed/', selfHost: 'rw.example.org' }).source,
      'LinkedIn'
    );
    assert.equal(
      classifyTrafficSource({ rawReferrer: 'https://rw.example.org/', selfHost: 'rw.example.org' }).source,
      'Direct'
    );

    // 2. When ADMIN_PASSWORD is unset, /api/admin/summary fails closed (404)
    const disabledRes = await handleApiRequest('GET', '/api/admin/summary');
    assert.equal(disabledRes.status, 404);

    // 3. Record realistic user actions (Option B + source)
    const demoRes = await handleApiRequest(
      'POST',
      '/api/stories',
      {
        demoId: 'established',
        year: 2026,
        trafficSource: 'Bluesky',
        referrerUrl: 'https://bsky.app/profile/test',
      },
      { awaitJobCompletion: true, stepDelayMs: 0 }
    );
    assert.equal(demoRes.status, 202);
    const storyId = (demoRes.body as { job: Job }).job.storyId!;

    for (const ev of [
      { eventType: 'page_flip', storyId, authorName: 'Dr. Elena Vance', meta: { pageNumber: 1, totalPages: 9, pageKind: 'year_overview' } },
      { eventType: 'page_flip', storyId, authorName: 'Dr. Elena Vance', meta: { pageNumber: 9, totalPages: 9, pageKind: 'recap' } },
      { eventType: 'details_flip', storyId, authorName: 'Dr. Elena Vance', meta: { pageKind: 'research_passport' } },
      { eventType: 'save_png', storyId, authorName: 'Dr. Elena Vance', meta: { pageKind: 'recap' } },
      { eventType: 'share_click', storyId, authorName: 'Dr. Elena Vance', status: 'copied' },
      { eventType: 'wordle_finish', storyId, authorName: 'Dr. Elena Vance', status: 'won', meta: { guesses: 3 } },
      { eventType: 'crossword_finish', storyId, authorName: 'Dr. Elena Vance', status: 'won', meta: { elapsedSec: 74 } },
      { eventType: 'quiz_answer', storyId, authorName: 'Dr. Elena Vance', status: 'correct' },
    ]) {
      const tr = await handleApiRequest('POST', '/api/track', {
        ...ev,
        trafficSource: 'X / Twitter',
      });
      assert.equal(tr.status, 200);
    }

    // 4. Enable ADMIN_PASSWORD — unauthenticated access to /api/admin/* and /api/debug/newsstand must return 401
    process.env.ADMIN_PASSWORD = 'super-secret-owner-pass';
    const unauthSummary = await handleApiRequest('GET', '/api/admin/summary');
    assert.equal(unauthSummary.status, 401);
    const unauthDebug = await handleApiRequest('GET', '/api/debug/newsstand');
    assert.equal(unauthDebug.status, 401);

    // Wrong password rejected
    const badLogin = await handleApiRequest('POST', '/api/admin/login', { password: 'wrong' });
    assert.equal(badLogin.status, 401);

    // Correct password returns signed session cookie
    const goodLogin = await handleApiRequest('POST', '/api/admin/login', {
      password: 'super-secret-owner-pass',
    });
    assert.equal(goodLogin.status, 200);
    const setCookie = goodLogin.headers['Set-Cookie'];
    assert.ok(setCookie && setCookie.includes('rw_admin_session='));
    const cookieHeader = setCookie.split(';')[0];

    // Authenticated requests succeed
    const authDebug = await handleApiRequest('GET', '/api/debug/newsstand', null, {
      headers: { cookie: cookieHeader },
    });
    assert.equal(authDebug.status, 200);

    const sumRes = await handleApiRequest('GET', '/api/admin/summary?range=7d&demos=1', null, {
      headers: { cookie: cookieHeader },
    });
    assert.equal(sumRes.status, 200);
    const sum = sumRes.body as {
      kpis: { issuesStarted: number; issuesCompleted: number };
      engagement: {
        shareClicks: number;
        pngSaves: number;
        detailsFlips: number;
        wordleWins: number;
        crosswordSolves: number;
        quizRight: number;
        backCoverReachedCount: number;
      };
    };
    assert.equal(sum.kpis.issuesStarted, 1);
    assert.equal(sum.kpis.issuesCompleted, 1);
    assert.equal(sum.engagement.shareClicks, 1);
    assert.equal(sum.engagement.pngSaves, 1);
    assert.equal(sum.engagement.detailsFlips, 1);
    assert.equal(sum.engagement.wordleWins, 1);
    assert.equal(sum.engagement.crosswordSolves, 1);
    assert.equal(sum.engagement.quizRight, 1);
    assert.equal(sum.engagement.backCoverReachedCount, 1);

    const eventsRes = await handleApiRequest('GET', '/api/admin/events?range=7d&demos=1&category=engagement', null, {
      headers: { cookie: cookieHeader },
    });
    assert.equal(eventsRes.status, 200);
    assert.ok(((eventsRes.body as { events: unknown[] }).events || []).length >= 6);

    const csvRes = await handleApiRequest('GET', '/api/admin/export.csv?range=7d&demos=1', null, {
      headers: { cookie: cookieHeader },
    });
    assert.equal(csvRes.status, 200);
    assert.ok(csvRes.headers['Content-Type'].includes('text/csv'));
    assert.ok(csvRes.rawText && csvRes.rawText.includes('Dr. Elena Vance'));
  });

  it('GET /api/authors/search requests up to 1000 results so high-impact profiles past index 50 are found and merged', async () => {
    let observedLimit = 0;
    const mockFetch: typeof globalThis.fetch = async (input, init) => {
      const url = String(input);
      if (url.includes('/graph/v1/author/search')) {
        const parsed = new URL(url);
        observedLimit = Number(parsed.searchParams.get('limit') || 0);
        const filler = Array.from({ length: 109 }, (_, idx) => ({
          authorId: String(9000000 + idx),
          name: idx % 3 === 0 ? 'P. Clark' : 'Peter E. Clark',
          affiliations: [],
          paperCount: 5 + (idx % 12),
          citationCount: 20 + idx * 4,
          hIndex: 3,
        }));
        const all = [
          ...filler,
          {
            authorId: '48323507',
            name: 'Peter Clark',
            affiliations: ['Allen Institute for AI'],
            homepage: 'https://allenai.org/team/peterc',
            paperCount: 220,
            citationCount: 35106,
            hIndex: 64,
          },
          {
            authorId: '2265493391',
            name: 'Peter Clark',
            affiliations: [],
            paperCount: 13,
            citationCount: 1149,
            hIndex: 9,
          },
        ];
        return new Response(
          JSON.stringify({ total: all.length, offset: 0, data: all.slice(0, observedLimit) }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/graph/v1/author/batch')) {
        const reqBody = JSON.parse(String(init?.body || '{}')) as { ids?: string[] };
        const ids = reqBody.ids || [];
        const batchData = ids.map((id) => {
          if (id === '48323507') {
            return {
              authorId: '48323507',
              affiliations: ['Allen Institute for AI'],
              homepage: 'https://allenai.org/team/peterc',
              papers: [
                {
                  title: 'Think you have Solved Question Answering? Try ARC',
                  year: 2018,
                  venue: 'arXiv',
                  citationCount: 6348,
                  fieldsOfStudy: ['Computer Science'],
                  authors: [
                    { name: 'Peter Clark' },
                    { name: 'Tushar Khot' },
                    { name: 'Ashish Sabharwal' },
                    { name: 'Oyvind Tafjord' },
                  ],
                },
                {
                  title: 'Self-Refine: Iterative Refinement with Self-Feedback',
                  year: 2023,
                  venue: 'NeurIPS',
                  citationCount: 5810,
                  fieldsOfStudy: ['Computer Science'],
                  authors: [
                    { name: 'Aman Madaan' },
                    { name: 'Niket Tandon' },
                    { name: 'Peter Clark' },
                    { name: 'Yiming Yang' },
                  ],
                },
                {
                  title: 'EntailmentWriter: Proof Generation for Science QA',
                  year: 2022,
                  venue: 'EMNLP',
                  citationCount: 310,
                  fieldsOfStudy: ['Computer Science'],
                  authors: [
                    { name: 'Oyvind Tafjord' },
                    { name: 'Bhavana Dalvi' },
                    { name: 'Peter Clark' },
                    { name: 'Ashish Sabharwal' },
                  ],
                },
              ],
            };
          }
          if (id === '2265493391') {
            return {
              authorId: '2265493391',
              affiliations: [],
              papers: [
                {
                  title: 'ZebraLogic: On the Scaling Limits of LLMs for Logical Reasoning',
                  year: 2025,
                  venue: 'ICML',
                  citationCount: 268,
                  fieldsOfStudy: ['Computer Science'],
                  authors: [
                    { name: 'Bill Yuchen Lin' },
                    { name: 'Ashish Sabharwal' },
                    { name: 'Tushar Khot' },
                    { name: 'Peter Clark' },
                  ],
                },
                {
                  title: 'Structured Proof Verification with Language Models',
                  year: 2026,
                  venue: 'ACL',
                  citationCount: 45,
                  fieldsOfStudy: ['Computer Science'],
                  authors: [
                    { name: 'Oyvind Tafjord' },
                    { name: 'Bhavana Dalvi' },
                    { name: 'Peter Clark' },
                    { name: 'Tushar Khot' },
                  ],
                },
              ],
            };
          }
          return {
            authorId: id,
            affiliations: [],
            papers: [
              {
                title: `Clinical Urology Study ${id}`,
                year: 2020,
                venue: 'Journal of Urology',
                citationCount: 50,
                fieldsOfStudy: ['Medicine'],
                authors: [{ name: 'P. Clark' }, { name: 'A. Surgeon' }],
              },
            ],
          };
        });
        return new Response(JSON.stringify(batchData), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('{}', { status: 404 });
    };

    const res = await handleApiRequest('GET', '/api/authors/search?q=Peter%20Clark', null, {
      fetchFn: mockFetch,
    });
    assert.equal(res.status, 200);
    assert.equal(observedLimit, 1000);
    const body = res.body as {
      candidates: Array<{
        authorId: string;
        name: string;
        url: string;
        mergedAuthorIds?: string[];
        mergedProfiles?: Array<{ authorId: string; url: string }>;
      }>;
    };
    assert.ok(body.candidates.length >= 1);
    assert.equal(body.candidates[0].authorId, '48323507');
    assert.equal(body.candidates[0].name, 'Peter Clark');
    assert.deepEqual(body.candidates[0].mergedAuthorIds, ['48323507', '2265493391']);
    assert.deepEqual(
      body.candidates[0].mergedProfiles?.map((p) => ({ authorId: p.authorId, url: p.url })),
      [
        { authorId: '48323507', url: 'https://www.semanticscholar.org/author/48323507' },
        { authorId: '2265493391', url: 'https://www.semanticscholar.org/author/2265493391' },
      ]
    );
    assert.equal(
      body.candidates[0].url,
      'https://www.semanticscholar.org/author/48323507?merge=2265493391'
    );
  });

  it('POST /api/profile/resolve preserves ?merge= in resolvedUrl so POST /api/stories carries merged shards end-to-end', async () => {
    const mockFetch: typeof globalThis.fetch = async (input) => {
      const url = String(input);
      if (url.includes('/graph/v1/author/48323507')) {
        return new Response(
          JSON.stringify({
            authorId: '48323507',
            name: 'Peter Clark',
            affiliations: ['Allen Institute for AI'],
            paperCount: 1,
            citationCount: 6348,
            hIndex: 64,
            papers: [
              {
                paperId: 'PC_OLD_2018',
                title: 'Think you have Solved Question Answering? Try ARC',
                year: 2018,
                venue: 'arXiv',
                citationCount: 6348,
                fieldsOfStudy: ['Computer Science'],
                authors: [{ name: 'Peter Clark' }, { name: 'Tushar Khot' }],
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/graph/v1/author/2265493391')) {
        return new Response(
          JSON.stringify({
            authorId: '2265493391',
            name: 'Peter Clark',
            affiliations: [],
            paperCount: 1,
            citationCount: 45,
            hIndex: 9,
            papers: [
              {
                paperId: 'PC_NEW_2026',
                title: 'Structured Proof Verification with Language Models',
                year: 2026,
                venue: 'ACL',
                citationCount: 12,
                fieldsOfStudy: ['Computer Science'],
                authors: [{ name: 'Peter Clark' }, { name: 'Oyvind Tafjord' }],
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/graph/v1/paper/PC_OLD_2018/citations')) {
        return new Response(
          JSON.stringify({
            data: [
              {
                contexts: [
                  'We evaluate our automated theorem prover directly on the ARC benchmark from Clark et al. (2018).',
                ],
                intents: ['methodology'],
                isInfluential: true,
                citingPaper: {
                  paperId: 'CITE_2026_A',
                  title: 'Scaling Scientific Reasoning Agents',
                  year: 2026,
                  venue: 'ICML',
                  fieldsOfStudy: ['Computer Science'],
                  authors: [{ name: 'Jane Researcher' }],
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/graph/v1/paper/PC_NEW_2026/citations')) {
        return new Response(JSON.stringify({ data: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('{}', { status: 404 });
    };

    const resolveRes = await handleApiRequest(
      'POST',
      '/api/profile/resolve',
      {
        profileUrl: 'https://www.semanticscholar.org/author/48323507?merge=2265493391',
        year: 2026,
      },
      { fetchFn: mockFetch }
    );
    assert.equal(resolveRes.status, 200);
    const resolved = resolveRes.body as {
      valid: boolean;
      authorId: string;
      canonicalUrl: string;
      resolvedUrl: string;
      profile: { totalPublicationsFetched: number };
    };
    assert.equal(resolved.valid, true);
    assert.equal(resolved.authorId, '48323507+2265493391');
    assert.equal(resolved.canonicalUrl, 'https://www.semanticscholar.org/author/48323507');
    assert.equal(
      resolved.resolvedUrl,
      'https://www.semanticscholar.org/author/48323507?merge=2265493391'
    );
    assert.equal(resolved.profile.totalPublicationsFetched, 2);

    const createRes = await handleApiRequest(
      'POST',
      '/api/stories',
      { profileUrl: resolved.resolvedUrl, year: 2026 },
      { fetchFn: mockFetch, awaitJobCompletion: true }
    );
    assert.equal(createRes.status, 202);
    const { job } = createRes.body as { job: Job };
    assert.equal(job.state, 'completed');
    assert.equal(job.authorId, '48323507+2265493391');
    assert.equal(job.progressCounts.papersFound, 2);
    assert.ok(job.storyId);

    const storyRes = await handleApiRequest('GET', `/api/stories/${encodeURIComponent(job.storyId!)}`);
    assert.equal(storyRes.status, 200);
    const story = storyRes.body as Story;
    assert.equal(story.researcher.canonicalUrl, 'https://www.semanticscholar.org/author/48323507');
    assert.equal(story.researcher.semanticScholarAuthorId, '48323507+2265493391');
    assert.equal(story.coverage.totalProfilePapers, 2);
  });

  it('supports fast-mode progressive search (skipping /author/batch) and GET /api/debug/newsstand', async () => {
    let batchCalls = 0;
    const mockFetch: typeof globalThis.fetch = async (input) => {
      const url = String(input);
      if (url.includes('/graph/v1/author/search')) {
        return new Response(
          JSON.stringify({
            total: 1,
            offset: 0,
            data: [
              {
                authorId: '1741101',
                name: 'Dan Jurafsky',
                affiliations: ['Stanford University'],
                paperCount: 380,
                citationCount: 82000,
                hIndex: 112,
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/graph/v1/author/batch')) {
        batchCalls += 1;
        return new Response(
          JSON.stringify([
            {
              authorId: '1741101',
              affiliations: ['Stanford University'],
              papers: [
                {
                  title: 'Speech and Language Processing',
                  year: 2024,
                  venue: 'ACL',
                  citationCount: 15000,
                  fieldsOfStudy: ['Computer Science'],
                  authors: [{ name: 'Dan Jurafsky' }, { name: 'James H. Martin' }],
                },
              ],
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('{}', { status: 404 });
    };

    const fastRes = await handleApiRequest(
      'GET',
      '/api/authors/search?q=Dan%20Jurafsky&mode=fast',
      null,
      { fetchFn: mockFetch }
    );
    assert.equal(fastRes.status, 200);
    const fastBody = fastRes.body as {
      enriched: boolean;
      candidates: Array<{ authorId: string; name: string }>;
    };
    assert.equal(fastBody.enriched, false);
    assert.equal(batchCalls, 0);
    assert.equal(fastBody.candidates[0].authorId, '1741101');

    const fullRes = await handleApiRequest('GET', '/api/authors/search?q=Dan%20Jurafsky', null, {
      fetchFn: mockFetch,
    });
    assert.equal(fullRes.status, 200);
    const fullBody = fullRes.body as {
      enriched: boolean;
      candidates: Array<{ authorId: string; fields?: string[]; topVenues?: string[] }>;
    };
    assert.equal(fullBody.enriched, true);
    assert.equal(batchCalls, 1);
    assert.ok(fullBody.candidates[0].fields?.includes('Computer Science'));
    assert.ok(fullBody.candidates[0].topVenues?.includes('ACL'));

    const debugRes = await handleApiRequest('GET', '/api/debug/newsstand');
    assert.equal(debugRes.status, 200);
    const debugBody = debugRes.body as {
      showcaseStories: unknown[];
      demoProfiles: unknown[];
    };
    assert.ok(Array.isArray(debugBody.showcaseStories) && debugBody.showcaseStories.length >= 1);
    assert.ok(Array.isArray(debugBody.demoProfiles) && debugBody.demoProfiles.length === 3);
  });

  it('renderLandingHtml and renderSharedIssueHtml inject Open Graph and summary_large_image Twitter Card metadata without duplicate tags', async () => {
    const landingHtml = renderLandingHtml('https://researchwrapped.example');
    assert.ok(landingHtml);
    assert.ok(landingHtml.includes('property="og:url" content="https://researchwrapped.example/"'));
    assert.ok(landingHtml.includes('property="og:image" content="https://researchwrapped.example/og-image.png"'));
    assert.ok(landingHtml.includes('property="og:image:width" content="1200"'));
    assert.ok(landingHtml.includes('property="og:image:height" content="630"'));
    assert.ok(landingHtml.includes('name="twitter:card" content="summary_large_image"'));
    assert.ok(landingHtml.includes('name="twitter:image" content="https://researchwrapped.example/og-image.png"'));
    assert.equal((landingHtml.match(/property="og:title"/g) || []).length, 1);
    assert.equal((landingHtml.match(/name="twitter:card"/g) || []).length, 1);

    const demoRes = await handleApiRequest('GET', '/api/demo/established?year=2026');
    assert.equal(demoRes.status, 200);
    const story = demoRes.body as Story;
    const html = renderSharedIssueHtml(story.id, 'https://researchwrapped.example');
    assert.ok(html);
    assert.ok(html.includes(`<title>${story.researcher.name} — Research Wrapped 2026</title>`));
    assert.ok(html.includes(`property="og:title" content="${story.researcher.name} — Research Wrapped 2026"`));
    assert.ok(html.includes(`property="og:url" content="https://researchwrapped.example/issue/${encodeURIComponent(story.id)}"`));
    assert.ok(html.includes('property="og:image" content="https://researchwrapped.example/og-image.png"'));
    assert.ok(html.includes('name="twitter:card" content="summary_large_image"'));
    assert.ok(html.includes('name="twitter:image" content="https://researchwrapped.example/og-image.png"'));
    assert.ok(html.includes('property="og:description"'));
    assert.equal((html.match(/property="og:title"/g) || []).length, 1);
    assert.equal((html.match(/name="twitter:card"/g) || []).length, 1);
  });

  it('records detailed OpenAlex + Semantic Scholar diagnostics on partial RATE_LIMITED prints and summarizes them in /api/admin/*', async () => {
    const mockFetch: typeof globalThis.fetch = async (input) => {
      const url = String(input);
      // Simulate OpenAlex keyless rate limit (HTTP 429) so pipeline falls back to Semantic Scholar
      if (url.includes('api.openalex.org')) {
        return new Response(JSON.stringify({ error: 'rate limit exceeded' }), {
          status: 429,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/graph/v1/author/777001/papers')) {
        return new Response(
          JSON.stringify({
            data: [
              {
                paperId: 'p_ok_1',
                corpusId: 1001,
                title: 'Verified Paper One on Neural Grounding',
                year: 2024,
                venue: 'ACL',
                citationCount: 25,
                externalIds: { DOI: '10.18653/v1/2024.acl-long.1' },
                authors: [{ name: 'Ada Researcher' }, { name: 'Coauthor One' }],
                fieldsOfStudy: ['Computer Science'],
                abstract: 'A detailed abstract describing neural grounding methods and evaluation.',
              },
              {
                paperId: 'p_rl_2',
                corpusId: 1002,
                title: 'Verified Paper Two on Citation Graphs',
                year: 2023,
                venue: 'EMNLP',
                citationCount: 15,
                externalIds: { DOI: '10.18653/v1/2023.emnlp-main.2' },
                authors: [{ name: 'Ada Researcher' }],
                fieldsOfStudy: ['Computer Science'],
                abstract: 'A detailed abstract describing citation graph benchmarks and analysis.',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/graph/v1/author/777001')) {
        return new Response(
          JSON.stringify({
            authorId: '777001',
            name: 'Ada Researcher',
            affiliations: ['Example University'],
            paperCount: 2,
            citationCount: 40,
            hIndex: 2,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/graph/v1/paper/p_ok_1/citations')) {
        return new Response(
          JSON.stringify({
            data: [
              {
                contexts: ['We extend Ada Researcher et al. to evaluate neural grounding.'],
                intents: ['methodology'],
                isInfluential: true,
                citingPaper: {
                  paperId: 'c_1',
                  title: 'Following Up on Neural Grounding',
                  year: 2025,
                  venue: 'NAACL',
                  authors: [{ name: 'External Author' }],
                  fieldsOfStudy: ['Computer Science'],
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/graph/v1/paper/p_rl_2/citations')) {
        return new Response(JSON.stringify({ message: 'Too Many Requests' }), {
          status: 429,
          headers: { 'Content-Type': 'application/json', 'Retry-After': '0.001' },
        });
      }
      return new Response('{}', { status: 404 });
    };

    const createRes = await handleApiRequest(
      'POST',
      '/api/stories',
      {
        profileUrl: 'https://www.semanticscholar.org/author/Ada-Researcher/777001',
        year: 2025,
      },
      { fetchFn: mockFetch, awaitJobCompletion: true, stepDelayMs: 0 }
    );
    assert.equal(createRes.status, 202);
    const job = (createRes.body as { job: Job }).job;
    assert.equal(job.state, 'completed');
    assert.ok(job.storyId);

    // Also insert a legacy truncated event (errorCode='RATE_LIMITED', errorMessage=null) to confirm backward compatibility
    recordUsageEvent({
      eventType: 'issue_complete',
      authorId: '777002',
      authorName: 'Legacy Truncated Author',
      storyId: 'legacy_story_1',
      status: 'ok',
      errorCode: 'RATE_LIMITED',
      durationMs: 9200,
      cacheHit: false,
      llmStatus: 'validated',
      meta: {
        cardsSelected: 8,
        papersInspected: 12,
        citingWorksFound: 44,
        rateLimitTruncated: true,
      },
    });

    process.env.ADMIN_PASSWORD = 'admin-report-test-pass';
    const loginRes = await handleApiRequest('POST', '/api/admin/login', {
      password: 'admin-report-test-pass',
    });
    assert.equal(loginRes.status, 200);
    const cookieHeader = loginRes.headers['Set-Cookie'].split(';')[0];

    const sumRes = await handleApiRequest('GET', '/api/admin/summary?range=7d&demos=0', null, {
      headers: { cookie: cookieHeader },
    });
    assert.equal(sumRes.status, 200);
    const summary = sumRes.body as {
      kpis: {
        issuesCompleted: number;
        rateLimitHits: number;
        issuesPartialRateLimited: number;
        rateLimitBreakdown: {
          partialIssues: number;
          failedIssues: number;
          searchRateLimited: number;
          visitorIpLimited: number;
        };
        citationSources: { openAlex: number; s2Fallback: number };
      };
      topErrors: Array<{ code: string; sampleMessage: string; count: number; severity?: string }>;
    };

    assert.equal(summary.kpis.issuesCompleted, 2);
    assert.equal(summary.kpis.issuesPartialRateLimited, 2);
    assert.equal(summary.kpis.rateLimitHits, 2);
    assert.equal(summary.kpis.rateLimitBreakdown.partialIssues, 2);
    assert.equal(summary.kpis.rateLimitBreakdown.failedIssues, 0);
    assert.equal(summary.kpis.citationSources.s2Fallback, 1);

    const partialProblem = summary.topErrors.find((e) => e.code === 'RATE_LIMITED_PARTIAL');
    assert.ok(partialProblem);
    assert.equal(partialProblem.count, 2);
    assert.equal(partialProblem.severity, 'warning');
    assert.match(partialProblem.sampleMessage, /Semantic Scholar HTTP 429/);

    // Verify detailed event metadata & meta_json searchability via /api/admin/events
    const evRes = await handleApiRequest(
      'GET',
      '/api/admin/events?range=7d&demos=0&category=errors&q=OpenAlex',
      null,
      { headers: { cookie: cookieHeader } }
    );
    assert.equal(evRes.status, 200);
    const events = (evRes.body as { events: Array<Record<string, unknown>> }).events;
    assert.equal(events.length, 1);
    const ev = events[0];
    assert.equal(ev.eventType, 'issue_complete');
    assert.equal(ev.errorCode, 'RATE_LIMITED');
    assert.match(String(ev.errorMessage || ''), /Partial report: Semantic Scholar HTTP 429 after 1\/2 papers \(after OpenAlex HTTP 429\)/);
    const meta = ev.meta as {
      citationSource: string;
      s2PapersFetched: number;
      eligiblePapersForCites: number;
      s2RateLimitHits: number;
      rateLimitTruncated: boolean;
      s2Pool: string;
      openAlex: { used: boolean; outcome: string; httpStatus: number | null };
      warnings: string[];
    };
    assert.equal(meta.citationSource, 'semantic_scholar_fallback');
    assert.equal(meta.s2PapersFetched, 1);
    assert.equal(meta.eligiblePapersForCites, 2);
    assert.equal(meta.s2RateLimitHits, 1);
    assert.equal(meta.rateLimitTruncated, true);
    assert.ok(meta.s2Pool === 'public' || meta.s2Pool === 'dedicated');
    assert.equal(meta.openAlex.used, false);
    assert.equal(meta.openAlex.outcome, 'http_error');
    assert.equal(meta.openAlex.httpStatus, 429);
    assert.ok(Array.isArray(meta.warnings) && meta.warnings.length >= 1);
  });

  it('sends Authorization: Bearer OPENALEX_API_KEY on OpenAlex requests and reports status in /api/admin/summary', async () => {
    process.env.OPENALEX_API_KEY = 'oa_test_secret_key_12345';
    process.env.ADMIN_PASSWORD = 'admin-oa-key-test';

    const seenAuthHeaders: Array<string | null> = [];
    const mockFetch: typeof globalThis.fetch = async (input, init) => {
      const url = String(input);
      if (url.includes('api.openalex.org')) {
        const headers = (init?.headers || {}) as Record<string, string>;
        seenAuthHeaders.push(headers.Authorization || headers.authorization || null);
        return new Response(JSON.stringify({ results: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/graph/v1/author/778001/papers')) {
        return new Response(
          JSON.stringify({
            data: [
              {
                paperId: 'p_oa_key_1',
                title: 'Testing OpenAlex Bearer Header',
                year: 2025,
                venue: 'ACL',
                citationCount: 1,
                externalIds: { DOI: '10.18653/v1/2025.acl-long.99' },
                authors: [{ name: 'Grace Hopper' }],
                fieldsOfStudy: ['Computer Science'],
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/graph/v1/author/778001')) {
        return new Response(
          JSON.stringify({
            authorId: '778001',
            name: 'Grace Hopper',
            affiliations: ['Yale University'],
            paperCount: 1,
            citationCount: 1,
            hIndex: 1,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/graph/v1/paper/p_oa_key_1/citations')) {
        return new Response(JSON.stringify({ data: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('{}', { status: 404 });
    };

    const res = await handleApiRequest(
      'POST',
      '/api/stories',
      {
        profileUrl: 'https://www.semanticscholar.org/author/Grace-Hopper/778001',
        year: 2025,
      },
      { fetchFn: mockFetch, awaitJobCompletion: true, stepDelayMs: 0 }
    );
    assert.equal(res.status, 202);
    assert.ok(seenAuthHeaders.length > 0);
    assert.ok(seenAuthHeaders.every((h) => h === 'Bearer oa_test_secret_key_12345'));

    const loginRes = await handleApiRequest('POST', '/api/admin/login', {
      password: 'admin-oa-key-test',
    });
    const cookieHeader = loginRes.headers['Set-Cookie'].split(';')[0];
    const sumRes = await handleApiRequest('GET', '/api/admin/summary?range=7d&demos=0', null, {
      headers: { cookie: cookieHeader },
    });
    assert.equal(sumRes.status, 200);
    const systemHealth = (sumRes.body as { systemHealth: { openAlexKeyConfigured: boolean } })
      .systemHealth;
    assert.equal(systemHealth.openAlexKeyConfigured, true);
  });

  it('serializes concurrent S2 rate slots with shared cooldowns and returns playful patience messages to visitors while logging technical details to admin', async () => {
    // 1. Verify serialized async S2 pacing queue prevents simultaneous bursts
    resetS2PacerForTests();
    const acquiredAt: number[] = [];
    await Promise.all([
      waitForS2RateSlot({ minIntervalMs: 35 }).then(() => acquiredAt.push(Date.now())),
      waitForS2RateSlot({ minIntervalMs: 35 }).then(() => acquiredAt.push(Date.now())),
      waitForS2RateSlot({ minIntervalMs: 35 }).then(() => acquiredAt.push(Date.now())),
    ]);
    assert.equal(acquiredAt.length, 3);
    assert.ok(acquiredAt[1] - acquiredAt[0] >= 25, `Expected serialized gap >=25ms, got ${acquiredAt[1] - acquiredAt[0]}ms`);
    assert.ok(acquiredAt[2] - acquiredAt[1] >= 25, `Expected serialized gap >=25ms, got ${acquiredAt[2] - acquiredAt[1]}ms`);

    const beforeCooldown = Date.now();
    noteS2Cooldown(45);
    await waitForS2RateSlot({ minIntervalMs: 10 });
    assert.ok(Date.now() - beforeCooldown >= 35, 'Expected waitForS2RateSlot to respect shared noteS2Cooldown');
    resetS2PacerForTests();

    // 2. Verify visitor-facing playful message on S2 HTTP 429 vs technical error in /api/admin/events
    const always429Fetch: typeof globalThis.fetch = async () =>
      new Response(JSON.stringify({ message: 'Too Many Requests' }), {
        status: 429,
        headers: { 'Content-Type': 'application/json', 'Retry-After': '0.001' },
      });

    const searchRes = await handleApiRequest(
      'GET',
      '/api/authors/search?q=Patience%20Researcher&mode=fast',
      null,
      { fetchFn: always429Fetch }
    );
    assert.equal(searchRes.status, 429);
    const searchBody = searchRes.body as { code: string; error: string };
    assert.equal(searchBody.code, 'RATE_LIMITED');
    assert.match(searchBody.error, /Good research takes patience/i);
    assert.doesNotMatch(searchBody.error, /SEMANTIC_SCHOLAR_API_KEY|\.env/i);

    const storyRes = await handleApiRequest(
      'POST',
      '/api/stories',
      {
        profileUrl: 'https://www.semanticscholar.org/author/Patience-Researcher/888001',
        year: 2025,
      },
      { fetchFn: always429Fetch, awaitJobCompletion: true, stepDelayMs: 0 }
    );
    assert.equal(storyRes.status, 202);
    const failedJob = (storyRes.body as { job: Job }).job;
    assert.equal(failedJob.state, 'failed');
    assert.equal(failedJob.errors[0].code, 'RATE_LIMITED');
    assert.match(failedJob.errors[0].message, /Good research takes patience/i);
    assert.doesNotMatch(failedJob.errors[0].message, /SEMANTIC_SCHOLAR_API_KEY|\.env/i);

    // Admin events still receive technical HTTP 429 diagnostic strings
    process.env.ADMIN_PASSWORD = 'admin-patience-test';
    const loginRes = await handleApiRequest('POST', '/api/admin/login', {
      password: 'admin-patience-test',
    });
    const cookieHeader = loginRes.headers['Set-Cookie'].split(';')[0];
    const evRes = await handleApiRequest(
      'GET',
      '/api/admin/events?range=7d&demos=0&category=errors',
      null,
      { headers: { cookie: cookieHeader } }
    );
    assert.equal(evRes.status, 200);
    const events = (evRes.body as { events: Array<{ eventType: string; errorCode: string; errorMessage: string }> })
      .events;
    const failedEv = events.find((e) => e.eventType === 'issue_failed');
    const searchEv = events.find((e) => e.eventType === 'author_search');
    assert.ok(failedEv && searchEv);
    assert.equal(failedEv.errorCode, 'RATE_LIMITED');
    assert.match(failedEv.errorMessage, /HTTP 429/);
    assert.equal(searchEv.errorCode, 'RATE_LIMITED');
    assert.match(searchEv.errorMessage, /HTTP 429/);
  });

  it('returns ALL unique non-demo reports on GET /api/debug/newsstand (past 30), normalizes institutions, deduplicates shards, and preserves distinct homonyms', async () => {
    const makeMockStory = (opts: {
      id: string;
      authorId: string;
      name: string;
      affiliation: string | null;
      affiliations?: string[];
      createdAt: string;
      countriesCount?: number;
      citationLinks?: number;
      cardCount?: number;
    }): Story => ({
      id: opts.id,
      primaryProvider: opts.authorId.startsWith('gs:') ? 'google_scholar' : 'semantic_scholar',
      researcher: {
        id: `res_${opts.authorId}`,
        name: opts.name,
        affiliation: opts.affiliation,
        affiliations: opts.affiliations ?? (opts.affiliation ? [opts.affiliation] : []),
        submittedUrl: `https://www.semanticscholar.org/author/${opts.authorId}`,
        canonicalUrl: `https://www.semanticscholar.org/author/${opts.authorId}`,
        semanticScholarAuthorId: opts.authorId,
        hIndex: 25,
        interests: ['Computer Science', 'Natural Language Processing'],
      },
      year: 2026,
      isCurrentYear: true,
      yearLabel: '2026 · Year so far',
      retrievalCutoff: opts.createdAt,
      isDemo: false,
      demoLabel: null,
      attribution: {
        providerName: 'Semantic Scholar',
        providerUrl: 'https://www.semanticscholar.org',
        notice: 'Test attribution',
      },
      dataSources: [],
      coverage: {
        completeness: 'complete',
        inspectedPapers: 20,
        totalProfilePapers: 20,
        excludedUnknownYearCitations: 0,
        paginationTruncated: false,
        selfCitationsIncluded: false,
        warnings: [],
      },
      generationVersions: {
        schemaVersion: '2.0.0-s2',
        metricEngineVersion: '5.5.1',
        promptVersion: '5.0.4',
        llmModel: 'gemini/gemini-3.5-flash',
        llmStatus: 'validated',
      },
      cards: Array.from({ length: opts.cardCount ?? 10 }, (_, idx) => ({
        id: `${opts.id}_c_${idx}`,
        index: idx,
        kind: idx === 0 ? 'year_overview' : idx === 1 ? 'research_passport' : 'recap',
        layout: 'hero_number',
        themePalette: 'aurora',
        eyebrow: 'TEST',
        headline: `${opts.name} 2026 Headline`,
        conciseBody: 'Body',
        highlightStat: { value: `${opts.countriesCount ?? 40} Countries`, label: 'Global Footprint' },
        quoteBlock: null,
        visualData:
          idx === 0
            ? { citationLinks: opts.citationLinks ?? 300, newPublications: 6, countriesCount: opts.countriesCount ?? 40 }
            : idx === 1
              ? { totalCountries: opts.countriesCount ?? 40 }
              : {},
        recommendedDurationSec: 8,
        referencedWorkIds: [],
        referencedMetricIds: [],
        evidenceIds: [],
        back: {
          summary: '',
          calculationAndMethod: '',
          sourceProviders: [],
          retrievedAt: opts.createdAt,
          coverageLimitations: [],
          selfCitationPolicy: '',
          attribution: '',
          metrics: [],
          papers: [],
          passages: [],
        },
      })),
      createdAt: opts.createdAt,
    });

    // Save 36 unique researchers across multiple institutions (well beyond the old 30 limit!)
    const rawAffs = [
      'The Hebrew University of Jerusalem',
      'Hebrew University of Jerusalem Israel',
      'Allen Institute for AI',
      'Allen Institute for Artificial Intelligence',
      'Stanford University / NVIDIA',
      'MIT',
    ];
    for (let i = 0; i < 36; i++) {
      const aff = rawAffs[i % rawAffs.length];
      const ts = new Date(Date.UTC(2026, 10, 1, 0, i)).toISOString();
      saveStory(
        makeMockStory({
          id: `story_unique_${i}`,
          authorId: `${10000 + i}`,
          name: `Researcher ${i}`,
          affiliation: aff,
          createdAt: ts,
          countriesCount: 20 + i,
          citationLinks: 100 * (i + 1),
        }),
        `fp_unique_${i}`
      );
    }

    // Add duplicate prints & shard/legacy variants of Researcher 0 (should collapse into 1 entry with printCount=3)
    saveStory(
      makeMockStory({
        id: 'story_r0_older_shard',
        authorId: '10000+99900',
        name: 'Researcher 0',
        affiliation: 'Hebrew University of Jerusalem',
        createdAt: '2026-11-02T01:00:00.000Z',
      }),
      'fp_r0_merged'
    );
    saveStory(
      makeMockStory({
        id: 'story_r0_legacy_gs',
        authorId: 'gs:legacyR0',
        name: 'Researcher 0',
        affiliation: 'Hebrew University of Jerusalem',
        createdAt: '2026-10-15T01:00:00.000Z',
      }),
      'fp_r0_gs'
    );
    // Add a stub rename sharing the same S2 ID (like G. Lior -> Gili Lior)
    saveStory(
      makeMockStory({
        id: 'story_r1_old_stub',
        authorId: '10001',
        name: 'R. 1',
        affiliation: null,
        createdAt: '2026-10-10T01:00:00.000Z',
      }),
      'fp_r1_stub'
    );

    // Add two genuine homonyms with disjoint S2 IDs and distinct institutions (BOTH must be preserved!)
    saveStory(
      makeMockStory({
        id: 'story_homonym_mit',
        authorId: '500001',
        name: 'Wei Zhang',
        affiliation: 'MIT',
        createdAt: '2026-11-03T01:00:00.000Z',
      }),
      'fp_hom_mit'
    );
    saveStory(
      makeMockStory({
        id: 'story_homonym_eth',
        authorId: '500002',
        name: 'Wei Zhang',
        affiliation: 'ETH Zurich',
        createdAt: '2026-11-03T02:00:00.000Z',
      }),
      'fp_hom_eth'
    );

    // Clear story_newsstand_meta once to also exercise lazy backfill from stories table
    getDb().exec('DELETE FROM story_newsstand_meta');

    const listed = listShowcaseStories();
    assert.equal(listed.length, 38, 'Must return all 36 unique researchers + 2 distinct homonyms');

    const r0 = listed.find((s) => s.name === 'Researcher 0');
    assert.ok(r0);
    assert.equal(r0.id, 'story_r0_older_shard', 'Must keep newest merged story for Researcher 0');
    assert.equal(r0.printCount, 3, 'Must tally collapsed duplicate/legacy prints');
    assert.equal(r0.primaryInstitution, 'Hebrew University of Jerusalem');

    const weiEntries = listed.filter((s) => s.name === 'Wei Zhang');
    assert.equal(weiEntries.length, 2, 'Distinct-institution homonyms must both appear');
    assert.deepEqual(
      weiEntries.map((w) => w.primaryInstitution).sort(),
      ['ETH Zurich', 'MIT']
    );

    const debugRes = await handleApiRequest('GET', '/api/debug/newsstand');
    assert.equal(debugRes.status, 200);
    const body = debugRes.body as {
      showcaseStories: Array<{ id: string; isDebugFixture?: boolean; primaryInstitution?: string | null }>;
      stats: { totalStories: number; totalInstitutions: number; totalPrints: number };
    };
    assert.equal(body.showcaseStories.length, 39, '1 QA fixture + all 38 real user reports');
    assert.equal(body.showcaseStories[0].isDebugFixture, true);
    assert.equal(body.stats.totalStories, 38);
    assert.ok(body.stats.totalInstitutions >= 5);
    assert.equal(body.stats.totalPrints, 41);
  });
});
