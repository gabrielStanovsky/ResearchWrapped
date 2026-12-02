import crypto from 'node:crypto';
import { getConfig, hasSemanticScholarApiKey, SEMANTIC_SCHOLAR_ATTRIBUTION } from '../config.ts';
import {
  getCachedProviderResponse,
  getJobById,
  getStoryByFingerprint,
  isJobCancelled,
  recordUsageEvent,
  saveJob,
  saveStory,
} from '../db.ts';
import { buildDemoDataset } from '../fixtures/demoProfiles.ts';
import { countryCodeToName, enrichWorksWithExternalProviders } from '../providers/enrichment.ts';
import { generateAndValidateLLMCandidates } from '../providers/llm.ts';
import {
  fetchFullPortfolioOpenAlexCitations,
  fetchOutgoingReferencesOpenAlex,
} from '../providers/multiPlatform.ts';
import {
  fetchSemanticScholarAuthorProfile,
  fetchSemanticScholarPaperCitationsForYear,
  getFriendlyS2OutageMessage,
  isS2AvailabilityErrorCode,
  runWithBoundedConcurrency,
  SemanticScholarProviderError,
  type FetchFunction,
  type RawS2CitingPaper,
} from '../providers/semanticScholar.ts';
import { buildDeterministicCandidates } from './candidates.ts';
import { computeMetrics } from './metrics.ts';
import {
  classifyCitationPassageIntent,
  deduplicateSourceRecordsToWorks,
  isPreprintVenue,
  isSelfCitationEdge,
} from './normalize.ts';
import { selectAndOrderCards } from './selection.ts';
import type {
  CitationEdge,
  Evidence,
  Job,
  JobStage,
  NarratorTone,
  NormalizedDataset,
  SourceRecord,
  Story,
} from '../types.ts';

const STAGE_LABELS: Record<JobStage, string> = {
  resolving_profile: 'Resolving researcher profile',
  finding_papers: 'Finding your papers',
  tracing_citations: 'Tracing this year’s citations',
  looking_for_connections: 'Looking for connections',
  building_story: 'Building your story',
  done: 'Story ready',
};

export function createJobRecord(params: {
  profileUrl: string;
  canonicalUrl: string;
  authorId: string;
  year: number;
  tone?: NarratorTone;
  demoId?: 'established' | 'early_career' | 'sparse' | null;
}): Job {
  const now = new Date().toISOString();
  const id = `job_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  const job: Job = {
    id,
    profileUrl: params.profileUrl,
    canonicalUrl: params.canonicalUrl,
    authorId: params.authorId,
    year: params.year,
    tone: params.tone || 'hype',
    demoId: params.demoId || null,
    state: 'queued',
    stage: 'finding_papers',
    stageLabel: STAGE_LABELS.finding_papers,
    progressDetail: 'Initializing Research Wrapped pipeline...',
    liveTeasers: ['Setting the press and pulling up your archive…'],
    progressCounts: {
      papersFound: 0,
      papersInspected: 0,
      citingWorksFound: 0,
      enrichedWorks: 0,
      cardsSelected: 0,
    },
    resolvedProfile: null,
    coverageWarnings: [],
    errors: [],
    cancelled: false,
    storyId: null,
    createdAt: now,
    updatedAt: now,
  };
  saveJob(job);
  return job;
}

function pushJobTeaser(job: Job, teaser: string): void {
  if (!job.liveTeasers) job.liveTeasers = [];
  if (teaser && !job.liveTeasers.includes(teaser)) {
    job.liveTeasers.push(teaser);
    if (job.liveTeasers.length > 10) job.liveTeasers.shift();
  }
}

function updateJobProgress(
  job: Job,
  stage: JobStage,
  detail: string,
  partialCounts?: Partial<Job['progressCounts']>,
  teaser?: string
): boolean {
  if (isJobCancelled(job.id)) {
    job.cancelled = true;
    job.state = 'cancelled';
    job.progressDetail = 'Generation cancelled by user.';
    saveJob(job);
    return false;
  }
  job.state = 'running';
  job.stage = stage;
  job.stageLabel = STAGE_LABELS[stage];
  job.progressDetail = detail;
  if (teaser) pushJobTeaser(job, teaser);
  if (partialCounts) {
    job.progressCounts = { ...job.progressCounts, ...partialCounts };
  }
  saveJob(job);
  return true;
}

export function buildStoryFromDataset(
  dataset: NormalizedDataset,
  options?: {
    isDemo?: boolean;
    demoLabel?: string | null;
    tone?: NarratorTone;
    llmCandidates?: ReturnType<typeof buildDeterministicCandidates>;
    llmStatus?: Story['generationVersions']['llmStatus'];
    llmModel?: string;
  }
): Story {
  const cfg = getConfig();
  const metricsBundle = computeMetrics(dataset);
  const detCandidates = buildDeterministicCandidates(dataset, metricsBundle);
  const llmCandidates = options?.llmCandidates || [];

  const { cards, allCandidatesSummary } = selectAndOrderCards(
    dataset,
    metricsBundle,
    detCandidates,
    llmCandidates
  );

  const isPartialCoverage =
    dataset.isCurrentYear ||
    dataset.paginationTruncated ||
    dataset.inspectedPapersCount < dataset.totalProfilePapersCount ||
    dataset.excludedUnknownYearCitations > 0;

  const yearLabel = dataset.isCurrentYear
    ? `${dataset.targetYear} · Year so far`
    : String(dataset.targetYear);

  const isDemo = Boolean(options?.isDemo || dataset.researcher.isDemo);
  const storyId = `story_s2_${dataset.researcher.semanticScholarAuthorId}_${dataset.targetYear}_${crypto
    .randomBytes(4)
    .toString('hex')}`;

  return {
    id: storyId,
    researcher: dataset.researcher,
    tone: options?.tone || 'hype',
    year: dataset.targetYear,
    isCurrentYear: dataset.isCurrentYear,
    yearLabel,
    retrievalCutoff: dataset.retrievalCutoff,
    isDemo,
    demoLabel: options?.demoLabel || null,
    primaryProvider: isDemo ? 'demo_fixture' : 'semantic_scholar',
    attribution: SEMANTIC_SCHOLAR_ATTRIBUTION,
    dataSources: dataset.dataSources,
    coverage: {
      completeness: isPartialCoverage ? 'partial' : 'complete',
      inspectedPapers: dataset.inspectedPapersCount,
      totalProfilePapers: dataset.totalProfilePapersCount,
      excludedUnknownYearCitations: dataset.excludedUnknownYearCitations,
      paginationTruncated: dataset.paginationTruncated,
      selfCitationsIncluded: true,
      warnings: dataset.coverageWarnings,
    },
    generationVersions: {
      schemaVersion: cfg.schemaVersion,
      metricEngineVersion: cfg.metricEngineVersion,
      promptVersion: cfg.promptVersion,
      llmModel: options?.llmModel || 'deterministic',
      llmStatus: options?.llmStatus || 'fallback_deterministic',
    },
    cards,
    allCandidatesSummary,
    createdAt: new Date().toISOString(),
  };
}

export async function runStoryGenerationJob(
  jobId: string,
  options?: {
    fetchFn?: FetchFunction;
    forceRefresh?: boolean;
    stepDelayMs?: number;
    tracking?: {
      visitorId?: string | null;
      source?: string | null;
      referrerUrl?: string | null;
      inputKind?: string | null;
    };
  }
): Promise<Job> {
  const cfg = getConfig();
  const job = getJobById(jobId);
  if (!job) {
    throw new Error(`Job ${jobId} not found`);
  }
  const startedAtMs = Date.now();
  const track = options?.tracking || {};
  const delayMs = options?.stepDelayMs ?? (job.demoId ? 120 : 0);
  const pauseIfNeeded = async () => {
    if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));
  };

  try {
    // DEMO FLOW: Uses the exact same metric, LLM validation, and selection pipeline!
    if (job.demoId) {
      const { dataset, demoLabel, prerecordedLlmJson } = buildDemoDataset(
        job.demoId as 'established' | 'early_career' | 'sparse',
        job.year
      );

      const fingerprint = `demo::s2::${job.demoId}::${job.year}::v${cfg.schemaVersion}::m${cfg.metricEngineVersion}`;
      if (!options?.forceRefresh) {
        const existingStory = getStoryByFingerprint(fingerprint);
        if (existingStory) {
          job.resolvedProfile = {
            name: dataset.researcher.name,
            affiliation: dataset.researcher.affiliation,
            affiliations: dataset.researcher.affiliations || [],
            interests: dataset.researcher.interests || [],
            samplePublications: dataset.works
              .filter((w) => w.isResearcherWork)
              .slice(0, 3)
              .map((w) => ({
                title: w.title,
                year: w.publicationYear,
                venue: w.venue,
                citations: w.lifetimeCitations,
              })),
          };
          job.state = 'completed';
          job.stage = 'done';
          job.stageLabel = STAGE_LABELS.done;
          job.progressDetail = 'Loaded validated demo story from local persistence.';
          job.progressCounts = {
            papersFound: dataset.totalProfilePapersCount,
            papersInspected: dataset.inspectedPapersCount,
            citingWorksFound: dataset.works.filter((w) => !w.isResearcherWork).length,
            enrichedWorks: dataset.works.length,
            cardsSelected: existingStory.cards.length,
          };
          job.storyId = existingStory.id;
          saveJob(job);
          recordUsageEvent({
            eventType: 'issue_complete',
            visitorId: track.visitorId,
            source: track.source,
            referrerUrl: track.referrerUrl,
            authorId: job.authorId,
            authorName: dataset.researcher.name,
            queryText: job.profileUrl,
            inputKind: 'demo',
            isDemo: true,
            jobId: job.id,
            storyId: existingStory.id,
            status: 'ok',
            durationMs: Date.now() - startedAtMs,
            cacheHit: true,
            llmStatus: existingStory.generationVersions?.llmStatus || 'prerecorded_demo',
            meta: {
              year: job.year,
              cardsSelected: existingStory.cards.length,
              totalPapers: dataset.totalProfilePapersCount,
              papersInspected: dataset.inspectedPapersCount,
              citingWorksFound: dataset.works.filter((w) => !w.isResearcherWork).length,
              citationSource: 'demo_fixture',
              completeness: existingStory.coverage?.completeness || 'full',
              rateLimitTruncated: false,
            },
          });
          return job;
        }
      }

      const researcherWorks = dataset.works.filter((w) => w.isResearcherWork);
      job.resolvedProfile = {
        name: dataset.researcher.name,
        affiliation: dataset.researcher.affiliation,
        affiliations: dataset.researcher.affiliations || [],
        interests: dataset.researcher.interests || [],
        samplePublications: researcherWorks.slice(0, 3).map((w) => ({
          title: w.title,
          year: w.publicationYear,
          venue: w.venue,
          citations: w.lifetimeCitations,
        })),
      };

      if (
        !updateJobProgress(
          job,
          'finding_papers',
          `Resolved ${dataset.researcher.name} (${researcherWorks.length} fixture publications)...`,
          {
            papersFound: dataset.totalProfilePapersCount,
            papersInspected: dataset.inspectedPapersCount,
          }
        )
      ) {
        return job;
      }
      await pauseIfNeeded();

      const citingCount = dataset.works.filter((w) => !w.isResearcherWork).length;
      if (
        !updateJobProgress(
          job,
          'tracing_citations',
          `Traced ${dataset.citationEdges.length} citation links across ${citingCount} citing works in ${job.year}...`,
          { citingWorksFound: citingCount }
        )
      ) {
        return job;
      }
      await pauseIfNeeded();

      if (
        !updateJobProgress(
          job,
          'looking_for_connections',
          `Matched ${dataset.evidences.length} citation passages and enrichment records...`,
          { enrichedWorks: dataset.works.length }
        )
      ) {
        return job;
      }
      await pauseIfNeeded();

      if (
        !updateJobProgress(
          job,
          'building_story',
          'Computing annual metrics, validating narrative claims, and ordering cards...'
        )
      ) {
        return job;
      }
      await pauseIfNeeded();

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
      job.storyId = story.id;
      job.coverageWarnings = story.coverage.warnings;
      job.state = 'completed';
      job.stage = 'done';
      job.stageLabel = STAGE_LABELS.done;
      job.progressDetail = `Built ${story.cards.length} evidence-backed cards for ${dataset.researcher.name}.`;
      job.progressCounts.cardsSelected = story.cards.length;
      saveJob(job);
      recordUsageEvent({
        eventType: 'issue_complete',
        visitorId: track.visitorId,
        source: track.source,
        referrerUrl: track.referrerUrl,
        authorId: job.authorId,
        authorName: dataset.researcher.name,
        queryText: job.profileUrl,
        inputKind: 'demo',
        isDemo: true,
        jobId: job.id,
        storyId: story.id,
        status: 'ok',
        durationMs: Date.now() - startedAtMs,
        cacheHit: false,
        llmStatus: llmOutcome.status,
        meta: {
          year: job.year,
          cardsSelected: story.cards.length,
          totalPapers: dataset.totalProfilePapersCount,
          papersInspected: dataset.inspectedPapersCount,
          citingWorksFound: citingCount,
          citationSource: 'demo_fixture',
          completeness: story.coverage?.completeness || 'full',
          rateLimitTruncated: false,
        },
      });
      return job;
    }

    // LIVE SEMANTIC SCHOLAR FLOW
    if (
      !updateJobProgress(
        job,
        'finding_papers',
        `Fetching Semantic Scholar author profile (${job.authorId})...`
      )
    ) {
      return job;
    }

    const profileWasCached = Boolean(
      !options?.forceRefresh &&
        getCachedProviderResponse({
          provider: 'semantic_scholar_author',
          entityId: job.authorId,
          queryYear: null,
          paginationScope: 's2_author_papers_v4_disambig_5000',
        })
    );

    const rawProfile = await fetchSemanticScholarAuthorProfile(job.authorId, {
      fetchFn: options?.fetchFn,
      bypassCache: options?.forceRefresh,
    });

    // Derive primary research topics from top papers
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

    job.resolvedProfile = {
      name: rawProfile.name,
      affiliation: rawProfile.affiliation,
      affiliations: rawProfile.affiliations,
      interests: topInterests,
      samplePublications: rawProfile.papers.slice(0, 4).map((p) => ({
        title: p.title,
        year: p.year,
        venue: p.venue,
        citations: p.citationCount,
      })),
    };

    const sourceRecords: SourceRecord[] = rawProfile.papers.map((p) => ({
      provider: 'semantic_scholar',
      providerWorkId: p.paperId,
      corpusId: p.corpusId,
      arxivId: p.arxivId,
      title: p.title,
      authors: p.authors,
      publicationYear: p.year,
      doi: p.doi,
      url: p.url,
      lifetimeCitations: p.citationCount,
      influentialCitations: p.influentialCitationCount,
      venue: p.venue,
      abstract: p.abstract,
      topics: p.topics,
      isPreprint: isPreprintVenue(p.venue) || Boolean(p.arxivId && !p.venue),
    }));

    const researcherWorks = deduplicateSourceRecordsToWorks(sourceRecords, true);

    // Record abstract evidences from Semantic Scholar
    const s2Evidences: Evidence[] = [];
    for (const rw of researcherWorks) {
      if (rw.abstract && rw.abstract.trim().length > 25) {
        s2Evidences.push({
          id: `ev_abs_s2_${rw.id}`,
          type: 'publication_abstract',
          exactPassage: rw.abstract.trim(),
          intentLabel: null,
          sourceWorkIds: [rw.id],
          sourceUrl:
            rw.sourceLinks[0]?.url ||
            `https://www.semanticscholar.org/paper/${rw.providerIds.semanticScholarId || ''}`,
          locator: 'Abstract (Semantic Scholar)',
          provider: 'semantic_scholar',
          retrievedAt: rawProfile.retrievedAt,
        });
      }
    }

    const es = rawProfile.enrichmentSummary;
    const extraVerifiedParts: string[] = [];
    if (es && es.verifiedGsAddedCount > 0) {
      extraVerifiedParts.push(`+${es.verifiedGsAddedCount} verified Google Scholar`);
    }
    if (es && es.verifiedOaAddedCount > 0) {
      extraVerifiedParts.push(`+${es.verifiedOaAddedCount} verified OpenAlex`);
    }
    if (es && es.verifiedArxivAddedCount > 0) {
      extraVerifiedParts.push(`+${es.verifiedArxivAddedCount} verified arXiv`);
    }
    const corpusBreakdown =
      es && extraVerifiedParts.length > 0
        ? ` (${es.s2PaperCount} Semantic Scholar ${extraVerifiedParts.join(', ')})`
        : '';

    if (
      !updateJobProgress(
        job,
        'tracing_citations',
        `Tracing ${job.year} citations across ${researcherWorks.length} verified publications for ${rawProfile.name}${corpusBreakdown}...`,
        {
          papersFound: rawProfile.papers.length,
          papersInspected: researcherWorks.length,
        }
      )
    ) {
      return job;
    }

    const targetYear = job.year;
    const isCurrentYear = targetYear === cfg.currentCalendarYear;
    const allCitingRecords: {
      citedWorkId: string;
      rawCiting: RawS2CitingPaper;
      year: number;
    }[] = [];
    let excludedUnknownYearCitations = 0;
    let paginationTruncated = rawProfile.paginationTruncated;

    // Step 2a: Full-Portfolio OpenAlex Citation & Impact Query strictly scoped to THIS verified author's works
    // Include DOIs and normalized titles of ALL merged duplicate versions (preprints + camera-ready)
    // so citations targeting an earlier arXiv title still map cleanly onto the single canonical Work!
    const knownDoisForOaSet = new Set<string>();
    const knownTitleKeysForOaSet = new Set<string>();
    for (const rw of researcherWorks) {
      if (rw.doi) knownDoisForOaSet.add(rw.doi);
      if (rw.normalizedTitle) knownTitleKeysForOaSet.add(rw.normalizedTitle);
      for (const src of rw.deduplicatedFrom || []) {
        if (src.doi) knownDoisForOaSet.add(src.doi);
        const srcNorm = (src.title || '')
          .normalize('NFKD')
          .replace(/[\u0300-\u036f]/g, '')
          .replace(/\s*\((?:19|20)\d{2}[a-z]?\)\s*$/i, '')
          .toLowerCase()
          .replace(/&/g, ' and ')
          .replace(/[^a-z0-9\s]/g, ' ')
          .replace(/\s+/g, ' ')
          .trim();
        if (srcNorm) knownTitleKeysForOaSet.add(srcNorm);
      }
    }
    const knownDoisForOa = [...knownDoisForOaSet];
    const knownTitleKeysForOa = [...knownTitleKeysForOaSet];

    const oaPortfolio = await fetchFullPortfolioOpenAlexCitations(
      rawProfile.name,
      rawProfile.affiliation,
      targetYear,
      options?.fetchFn || globalThis.fetch,
      {
        bypassCache: options?.forceRefresh,
        authorId: job.authorId,
        knownDois: knownDoisForOa,
        knownTitleKeys: knownTitleKeysForOa,
      }
    );

    const oaCountriesByPaperId = new Map<string, string[]>();
    if (oaPortfolio.used) {
      const workByTitleKey = new Map<string, typeof researcherWorks[number]>();
      for (const rw of researcherWorks) {
        if (rw.normalizedTitle) {
          workByTitleKey.set(rw.normalizedTitle, rw);
        }
        for (const src of rw.deduplicatedFrom || []) {
          const srcNorm = (src.title || '')
            .normalize('NFKD')
            .replace(/[\u0300-\u036f]/g, '')
            .replace(/\s*\((?:19|20)\d{2}[a-z]?\)\s*$/i, '')
            .toLowerCase()
            .replace(/&/g, ' and ')
            .replace(/[^a-z0-9\s]/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
          if (srcNorm && !workByTitleKey.has(srcNorm)) {
            workByTitleKey.set(srcNorm, rw);
          }
        }
      }

      for (const [tKey, counts] of Object.entries(oaPortfolio.annualCountsByTitleKey)) {
        const rw = workByTitleKey.get(tKey);
        if (rw) {
          const mergedAnnual: Record<number, number> = { ...(rw.annualCountsByYear || {}) };
          for (const [yrStr, cnt] of Object.entries(counts)) {
            const yr = Number(yrStr);
            if (!Number.isFinite(yr)) continue;
            mergedAnnual[yr] = Math.max(mergedAnnual[yr] || 0, Number(cnt || 0));
          }
          rw.annualCountsByYear = mergedAnnual;
        }
      }

      for (const item of oaPortfolio.citingRecords) {
        if (item.rawCiting.authorCountries && item.rawCiting.authorCountries.length > 0) {
          oaCountriesByPaperId.set(item.rawCiting.paperId, item.rawCiting.authorCountries);
        }
        for (const tKey of item.citedTitleKeys) {
          const rw = workByTitleKey.get(tKey);
          if (rw) {
            allCitingRecords.push({
              citedWorkId: rw.id,
              rawCiting: item.rawCiting,
              year: item.year,
            });
          }
        }
      }
      paginationTruncated = false;
    }

    // Step 2b: Semantic Scholar citation context query across all eligible works cited in targetYear (uncapped!)
    const eligibleForCites = researcherWorks
      .filter(
        (w) =>
          (w.lifetimeCitations === null || w.lifetimeCitations > 0) &&
          (w.publicationYear === null || w.publicationYear <= targetYear) &&
          (!oaPortfolio.used || (w.annualCountsByYear?.[targetYear] ?? 1) > 0) &&
          w.deduplicatedFrom.some(
            (r) => r.provider === 'semantic_scholar' && !r.providerWorkId.startsWith('gs:')
          )
      )
      .sort((a, b) => (b.lifetimeCitations || 0) - (a.lifetimeCitations || 0));

    const candidatePapersForCites =
      oaPortfolio.used && allCitingRecords.length > 0
        ? []
        : eligibleForCites.slice(0, cfg.maxPapersToInspect);
    if (!oaPortfolio.used && eligibleForCites.length > candidatePapersForCites.length) {
      paginationTruncated = true;
    }

    let completedPaperCites = 0;
    let successfulPaperCites = 0;
    let rateLimitTruncated = false;
    let s2CitationRateLimitHits = 0;
    let s2CitationErrorsCount = 0;
    let s2FirstErrorCode: string | null = null;
    let s2FirstErrorMessage: string | null = null;
    const effectiveConcurrency = cfg.semanticScholarApiKey ? cfg.s2Concurrency : 1;

    await runWithBoundedConcurrency(
      candidatePapersForCites,
      effectiveConcurrency,
      async (rw, idx) => {
        if (isJobCancelled(job.id) || rateLimitTruncated) return;

        // Collect distinct Semantic Scholar paperIds (preferring native S2 paperId over arxiv: fallback)
        const allValidIds = [
          ...new Set(
            rw.deduplicatedFrom
              .filter(
                (r) => r.provider === 'semantic_scholar' && !r.providerWorkId.startsWith('gs:')
              )
              .map((r) => r.providerWorkId)
              .filter(Boolean)
          ),
        ];
        const nativeS2Ids = allValidIds.filter((id) => !id.startsWith('arxiv:'));
        const paperIds = nativeS2Ids.length > 0 ? nativeS2Ids : allValidIds.slice(0, 1);
        if (paperIds.length === 0) return;

        completedPaperCites++;
        updateJobProgress(
          job,
          'tracing_citations',
          oaPortfolio.used
            ? `Analyzed all ${researcherWorks.length} works (${allCitingRecords.length} citation links). Extracting verbatim quotes for "${rw.title.slice(0, 48)}..."`
            : `Tracing ${targetYear} citations (${completedPaperCites}/${candidatePapersForCites.length}): "${rw.title.slice(0, 52)}..."`,
          { citingWorksFound: allCitingRecords.length }
        );

        const includePrevYear = !oaPortfolio.used && !isCurrentYear && idx < 5;
        for (const pid of paperIds) {
          if (isJobCancelled(job.id) || rateLimitTruncated) break;
          try {
            const pageResY = await fetchSemanticScholarPaperCitationsForYear(pid, targetYear, {
              fetchFn: options?.fetchFn,
              maxPages: cfg.maxCitingPagesPerPaper,
              includePrevYear,
              bypassCache: options?.forceRefresh,
            });
            successfulPaperCites++;
            excludedUnknownYearCitations += pageResY.excludedUnknownYearCount;
            if (!oaPortfolio.used && pageResY.paginationTruncated) paginationTruncated = true;

            for (const cw of pageResY.citingPapersInY) {
              allCitingRecords.push({
                citedWorkId: rw.id,
                rawCiting: cw,
                year: targetYear,
              });
            }

            if (includePrevYear && pageResY.citingPapersInPrevYear.length > 0) {
              rw.annualCountsByYear = rw.annualCountsByYear || {};
              rw.annualCountsByYear[targetYear - 1] =
                (rw.annualCountsByYear[targetYear - 1] || 0) +
                pageResY.citingPapersInPrevYear.length;
              rw.annualCountsByYear[targetYear] =
                (rw.annualCountsByYear[targetYear] || 0) + pageResY.citingPapersInY.length;
            }
          } catch (citeErr) {
            if (citeErr instanceof SemanticScholarProviderError && citeErr.recoverable) {
              s2CitationErrorsCount++;
              if (!s2FirstErrorCode) {
                s2FirstErrorCode = citeErr.code;
                s2FirstErrorMessage = citeErr.message;
              }
              if (citeErr.code === 'RATE_LIMITED') {
                s2CitationRateLimitHits++;
                if (successfulPaperCites > 0 || oaPortfolio.used) {
                  rateLimitTruncated = true;
                }
              }
              if (!oaPortfolio.used) paginationTruncated = true;
              break;
            }
            if (oaPortfolio.used) break;
            throw citeErr;
          }
        }
      },
      () => isJobCancelled(job.id) || rateLimitTruncated
    );

    if (s2CitationRateLimitHits > 0 && !oaPortfolio.used && successfulPaperCites === 0) {
      rateLimitTruncated = true;
    }

    if (isJobCancelled(job.id)) {
      job.cancelled = true;
      job.state = 'cancelled';
      job.progressDetail = 'Generation cancelled by user.';
      saveJob(job);
      return job;
    }

    // Deduplicate citing works across all cited researcher papers so 1 paper citing 3 researcher works is 1 Work + 3 CitationEdges!
    const citingSourceRecords: SourceRecord[] = allCitingRecords.map((item) => {
      const rawExtra = item.rawCiting as RawS2CitingPaper & {
        authorInstitutions?: string[];
        authorInstitutionsByCountry?: Record<string, string[]>;
        authorCityLocations?: import('../types.ts').VerifiedCityLocation[];
        publicationMonth?: number | null;
        workType?: string | null;
      };
      return {
        provider: 'semantic_scholar',
        providerWorkId: item.rawCiting.paperId,
        corpusId: item.rawCiting.corpusId,
        arxivId: item.rawCiting.arxivId,
        title: item.rawCiting.title,
        authors: item.rawCiting.authors,
        publicationYear: item.rawCiting.year,
        doi: item.rawCiting.doi,
        url: item.rawCiting.url,
        venue: item.rawCiting.venue,
        topics: item.rawCiting.topics,
        authorInstitutions: rawExtra.authorInstitutions || [],
        authorInstitutionsByCountry: rawExtra.authorInstitutionsByCountry,
        authorCityLocations: rawExtra.authorCityLocations,
        publicationMonth: rawExtra.publicationMonth ?? null,
        workType: rawExtra.workType ?? null,
        isPreprint:
          isPreprintVenue(item.rawCiting.venue) ||
          Boolean(item.rawCiting.arxivId && !item.rawCiting.venue),
      };
    });

    const deduplicatedCitingWorks = deduplicateSourceRecordsToWorks(citingSourceRecords, false);

    // Map each raw S2 paperId back to its deduplicated citing Work ID
    const citingWorkByPaperId = new Map<string, string>();
    for (const cw of deduplicatedCitingWorks) {
      const mergedCountries = new Set<string>(cw.authorCountries || []);
      for (const src of cw.deduplicatedFrom) {
        citingWorkByPaperId.set(src.providerWorkId, cw.id);
        const oaCountries = oaCountriesByPaperId.get(src.providerWorkId);
        if (oaCountries) {
          for (const c of oaCountries) {
            const fullCountry = countryCodeToName(c);
            if (fullCountry) mergedCountries.add(fullCountry);
          }
        }
      }
      if (mergedCountries.size > 0) {
        cw.authorCountries = [...mergedCountries];
        s2Evidences.push({
          id: `ev_geo_${cw.id}`,
          type: 'affiliation_geography',
          exactPassage: `Authors of "${cw.title}" (${cw.publicationYear || targetYear}) are affiliated with institutions in: ${cw.authorCountries.join(', ')}.`,
          intentLabel: null,
          sourceWorkIds: [cw.id],
          citingWorkId: cw.id,
          sourceUrl: cw.sourceLinks[0]?.url || 'https://openalex.org',
          locator: 'OpenAlex Authorship Countries',
          provider: 'openalex',
          retrievedAt: rawProfile.retrievedAt,
        });
      }
    }

    const citationEdges: CitationEdge[] = [];
    const seenContextKeys = new Set<string>();
    const researcherWorkById = new Map(researcherWorks.map((w) => [w.id, w]));

    for (const item of allCitingRecords) {
      const citingWorkId = citingWorkByPaperId.get(item.rawCiting.paperId);
      if (!citingWorkId) continue;
      const citedWork = researcherWorkById.get(item.citedWorkId);
      const selfCite = isSelfCitationEdge(
        rawProfile.name,
        citedWork?.authors || [],
        item.rawCiting.authors
      );

      citationEdges.push({
        id: `edge_${citingWorkId}_${item.citedWorkId}`,
        citingWorkId,
        citedWorkId: item.citedWorkId,
        citingPublicationYear: item.year,
        provider: 'semantic_scholar',
        isInfluential: item.rawCiting.isInfluential,
        s2Intents: item.rawCiting.intents,
        provenance: {
          retrievedAt: rawProfile.retrievedAt,
          queryDescription: `Semantic Scholar Graph API /paper/{id}/citations filtered to year ${item.year}`,
          isSelfCitation: selfCite,
          matchConfidence: 'exact_s2_id',
        },
      });

      const passages = (item.rawCiting.contexts || []).filter(
        (p) => typeof p === 'string' && p.trim().length > 25
      );
      for (let idx = 0; idx < passages.length; idx++) {
        const rawPassage = passages[idx].trim();
        const dedupeKey = `${citingWorkId}::${item.citedWorkId}::${rawPassage.slice(0, 80)}`;
        if (seenContextKeys.has(dedupeKey)) continue;
        seenContextKeys.add(dedupeKey);

        // Classify intent strictly from the verbatim passage text; store S2 intents & isInfluential as discovery signals
        const classifiedIntent = classifyCitationPassageIntent(rawPassage);
        s2Evidences.push({
          id: `ev_ctx_${citingWorkId}_${item.citedWorkId}_${idx}`,
          type: 'citation_passage',
          exactPassage: rawPassage,
          intentLabel: classifiedIntent,
          s2Intents: item.rawCiting.intents,
          isInfluential: item.rawCiting.isInfluential,
          sourceWorkIds: [citingWorkId, item.citedWorkId],
          citingWorkId,
          citedWorkId: item.citedWorkId,
          sourceUrl: item.rawCiting.url,
          locator: 'In-text citation context (Semantic Scholar)',
          provider: 'semantic_scholar',
          retrievedAt: rawProfile.retrievedAt,
        });
      }
    }

    const allWorks = [...researcherWorks, ...deduplicatedCitingWorks];
    const publishedInYCount = researcherWorks.filter((w) => w.publicationYear === targetYear).length;

    // If zero publications in Y AND zero qualifying citations in Y, report cleanly so the user can choose another year
    if (publishedInYCount === 0 && citationEdges.length === 0) {
      const activeYears = [
        ...new Set(
          researcherWorks
            .map((w) => w.publicationYear)
            .filter((yr): yr is number => yr !== null)
        ),
      ]
        .sort((a, b) => b - a)
        .slice(0, 5);
      const suggestion =
        activeYears.length > 0
          ? ` Try selecting one of ${rawProfile.name}’s active publication years (${activeYears.join(', ')}).`
          : '';
      throw new SemanticScholarProviderError(
        'UPSTREAM_ERROR',
        `No publications or qualifying incoming citations were found for ${rawProfile.name} in ${targetYear} on Semantic Scholar.${suggestion}`,
        true
      );
    }

    // Stage 3: Enrichment ("Looking for connections")
    if (
      !updateJobProgress(
        job,
        'looking_for_connections',
        `Matched ${s2Evidences.length} Semantic Scholar abstracts and citation contexts. Checking institutional geography...`,
        { citingWorksFound: deduplicatedCitingWorks.length }
      )
    ) {
      return job;
    }

    const yearWorksForOutgoing = researcherWorks
      .filter((w) => w.publicationYear === targetYear)
      .map((w) => {
        const extraDois: string[] = [];
        for (const p of rawProfile.papers || []) {
          if (p.year !== targetYear || !p.doi) continue;
          const pNorm = (p.title || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
          const wNorm = (w.normalizedTitle || w.title || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
          if (
            (p.paperId && w.providerIds.semanticScholarId === p.paperId) ||
            (pNorm && wNorm && pNorm === wNorm) ||
            (w.deduplicatedFrom || []).some((d) => d.providerWorkId === p.paperId)
          ) {
            extraDois.push(p.doi);
          }
        }
        return {
          id: w.id,
          title: w.title,
          normalizedTitle: w.normalizedTitle,
          doi: w.doi,
          arxivId: w.providerIds.arxivId || null,
          extraDois,
        };
      });

    const [enrichment, outgoingReferences] = await Promise.all([
      oaPortfolio.used
        ? Promise.resolve({
            openAlexUsed: true,
            enrichedCount: oaPortfolio.citingRecords.length,
            evidences: [] as Evidence[],
          })
        : enrichWorksWithExternalProviders(allWorks, targetYear, {
            fetchFn: options?.fetchFn,
            maxWorks: cfg.maxEnrichmentWorks,
            shouldCancel: () => isJobCancelled(job.id),
          }),
      yearWorksForOutgoing.length > 0
        ? fetchOutgoingReferencesOpenAlex(
            rawProfile.name,
            targetYear,
            yearWorksForOutgoing,
            options?.fetchFn || fetch,
            { bypassCache: Boolean(options?.forceRefresh), authorId: job.authorId }
          )
        : Promise.resolve({
            used: false,
            sourceWorksMatchedCount: 0,
            totalOutgoingLinks: 0,
            references: [],
          }),
    ]);

    if (isJobCancelled(job.id)) {
      job.cancelled = true;
      job.state = 'cancelled';
      job.progressDetail = 'Generation cancelled by user.';
      saveJob(job);
      return job;
    }

    const coverageWarnings: string[] = [];
    if (rateLimitTruncated) {
      coverageWarnings.push(
        `Semantic Scholar rate limit reached after inspecting ${successfulPaperCites} of ${candidatePapersForCites.length} cited paper(s); remaining papers were skipped to finish your issue.`
      );
    }
    if (paginationTruncated) {
      coverageWarnings.push(
        `Citation retrieval inspected ${rateLimitTruncated ? successfulPaperCites : candidatePapersForCites.length} of ${researcherWorks.length} profile publications (${cfg.maxCitingPagesPerPaper} pages × 100 citations/page cap per paper). Rankings and totals reflect retrieved Semantic Scholar records.`
      );
    }
    if (excludedUnknownYearCitations > 0) {
      coverageWarnings.push(
        `Excluded ${excludedUnknownYearCitations} citing record(s) with missing publication years from ${targetYear} totals.`
      );
    }

    const effectiveInspectedCount = oaPortfolio.used
      ? researcherWorks.length
      : candidatePapersForCites.length;

    const dataSources: Story['dataSources'] = [
      {
        provider: 'Semantic Scholar Academic Graph API',
        role: 'Primary author resolution, publications, abstracts, citation contexts & annual citing works',
        status: paginationTruncated ? 'partial' : 'used',
        note: `Inspected ${effectiveInspectedCount} of ${researcherWorks.length} deduplicated publications and ${deduplicatedCitingWorks.length} distinct citing papers in ${targetYear}.`,
      },
      {
        provider: 'OpenAlex',
        role: oaPortfolio.used
          ? 'Full-portfolio annual citation trajectories, co-citation graph & citing-author institutional geography'
          : 'Optional citing-author institutional country affiliations',
        status: oaPortfolio.used || enrichment.openAlexUsed ? 'used' : 'skipped',
        note: oaPortfolio.used
          ? `Analyzed all ${oaPortfolio.totalCitedWorksMatched} cited works across the portfolio and enriched citing works with institutional country geography.`
          : enrichment.openAlexUsed
            ? 'Enriched citing works with institutional country geography.'
            : 'No additional OpenAlex country records matched.',
      },
    ];

    const dataset: NormalizedDataset = {
      researcher: {
        id: `res_s2_${job.authorId}`,
        name: rawProfile.name,
        affiliation: rawProfile.affiliation,
        affiliations: rawProfile.affiliations,
        submittedUrl: job.profileUrl,
        canonicalUrl: job.canonicalUrl,
        semanticScholarAuthorId: job.authorId,
        hIndex: rawProfile.hIndex,
        interests: topInterests,
        isDemo: false,
      },
      targetYear,
      isCurrentYear,
      retrievalCutoff: rawProfile.retrievedAt,
      works: allWorks,
      citationEdges,
      evidences: [...s2Evidences, ...enrichment.evidences],
      outgoingReferences: outgoingReferences.used ? outgoingReferences : undefined,
      excludedUnknownYearCitations,
      paginationTruncated,
      inspectedPapersCount: effectiveInspectedCount,
      totalProfilePapersCount: researcherWorks.length,
      coverageWarnings,
      dataSources,
    };

    const metricsBundle = computeMetrics(dataset);

    // Stream fun real-time movie-trailer teasers from computed discoveries!
    const liveTeaserList: string[] = [];
    if (metricsBundle.countryStats.length >= 3) {
      liveTeaserList.push(
        `Whoa—your ideas just popped up across ${metricsBundle.countryStats.length} countries!`
      );
    }
    if (metricsBundle.reunionCollaborators[0]) {
      const rev = metricsBundle.reunionCollaborators[0];
      liveTeaserList.push(
        `Spotted a ${rev.gapYears}-year reunion with ${rev.displayName}...`
      );
    }
    if (metricsBundle.secretSuperfanStat) {
      liveTeaserList.push(
        `Wait—someone outside your co-author circle cited ${metricsBundle.secretSuperfanStat.distinctCitedWorksCount} of your papers!`
      );
    }
    if (metricsBundle.immortalDeepCutStat) {
      liveTeaserList.push(
        `Found a ${metricsBundle.immortalDeepCutStat.ageYears}-year-old deep cut that refuses to die...`
      );
    }
    if (metricsBundle.farthestLabStat) {
      liveTeaserList.push(
        `Farthest lab signal detected ${metricsBundle.farthestLabStat.distanceKm.toLocaleString()} km away in ${metricsBundle.farthestLabStat.farthestCountry}!`
      );
    }
    for (const t of liveTeaserList) pushJobTeaser(job, t);

    // Stage 4: Building Story (Metrics + 2-Pass LLM + Validation + Selection)
    if (
      !updateJobProgress(
        job,
        'building_story',
        'Curating field sightings, building your personal Lexicon & Sunday Mini, and typesetting pages...',
        { enrichedWorks: s2Evidences.length + enrichment.enrichedCount },
        'Typesetting your issue pages and interactive puzzles...'
      )
    ) {
      return job;
    }

    const requestedTone: NarratorTone = 'hype';
    const llmOutcome = await generateAndValidateLLMCandidates(dataset, metricsBundle, {
      fetchFn: options?.fetchFn,
      tone: requestedTone,
    });

    const story = buildStoryFromDataset(dataset, {
      isDemo: false,
      demoLabel: null,
      tone: requestedTone,
      llmCandidates: llmOutcome.candidates,
      llmStatus: llmOutcome.status,
      llmModel: llmOutcome.modelName,
    });

    const dataHash = crypto
      .createHash('sha1')
      .update(
        `${job.authorId}:${targetYear}:${citationEdges.length}:${researcherWorks.length}:${requestedTone}`
      )
      .digest('hex')
      .slice(0, 10);
    const fingerprint = `live::s2::${job.authorId}::${targetYear}::${requestedTone}::${dataHash}::${llmOutcome.modelName}::p${cfg.promptVersion}::s${cfg.schemaVersion}`;

    saveStory(story, fingerprint);

    job.storyId = story.id;
    job.coverageWarnings = story.coverage.warnings;
    job.state = 'completed';
    job.stage = 'done';
    job.stageLabel = STAGE_LABELS.done;
    job.progressDetail = `Story ready with ${story.cards.length} verified cards.`;
    job.progressCounts.cardsSelected = story.cards.length;
    saveJob(job);
    const citationSource =
      oaPortfolio.used && oaPortfolio.citingRecords.length > 0
        ? 'openalex'
        : candidatePapersForCites.length > 0
          ? oaPortfolio.used
            ? 'openalex_empty_then_s2'
            : 'semantic_scholar_fallback'
          : 'none';

    const openAlexDiag = {
      used: oaPortfolio.used,
      outcome: oaPortfolio.diagnostics?.outcome || (oaPortfolio.used ? 'ok' : 'unavailable'),
      httpStatus: oaPortfolio.diagnostics?.httpStatus ?? null,
      matchedWorks: oaPortfolio.totalCitedWorksMatched,
      citingRecordsFound: oaPortfolio.citingRecords.length,
      fromCache: Boolean(oaPortfolio.diagnostics?.fromCache),
      detail: oaPortfolio.diagnostics?.detail ?? null,
    };

    let issueCompleteErrorMessage: string | null = null;
    if (rateLimitTruncated) {
      const oaContext =
        openAlexDiag.httpStatus !== null
          ? ` (after OpenAlex HTTP ${openAlexDiag.httpStatus})`
          : openAlexDiag.outcome === 'author_not_matched'
            ? ' (OpenAlex author not matched)'
            : openAlexDiag.outcome === 'zero_citations_for_year'
              ? ` (OpenAlex returned 0 citations for ${targetYear})`
              : !openAlexDiag.used
                ? ' (OpenAlex unavailable)'
                : '';
      issueCompleteErrorMessage = `Partial report: Semantic Scholar HTTP 429 after ${successfulPaperCites}/${candidatePapersForCites.length} papers${oaContext}`;
    }

    recordUsageEvent({
      eventType: 'issue_complete',
      visitorId: track.visitorId,
      source: track.source,
      referrerUrl: track.referrerUrl,
      authorId: job.authorId,
      authorName: rawProfile.name,
      queryText: job.profileUrl,
      inputKind: track.inputKind || (job.authorId.startsWith('gs:') ? 'google_scholar' : 'semantic_scholar'),
      isDemo: false,
      jobId: job.id,
      storyId: story.id,
      status: 'ok',
      errorCode: rateLimitTruncated ? 'RATE_LIMITED' : null,
      errorMessage: issueCompleteErrorMessage,
      durationMs: Date.now() - startedAtMs,
      cacheHit: profileWasCached,
      llmStatus: llmOutcome.status,
      meta: {
        year: targetYear,
        isCurrentYear,
        cardsSelected: story.cards.length,
        totalPapers: researcherWorks.length,
        papersInspected: rateLimitTruncated ? successfulPaperCites : effectiveInspectedCount,
        eligiblePapersForCites: candidatePapersForCites.length,
        s2PapersFetched: successfulPaperCites,
        s2RateLimitHits: s2CitationRateLimitHits,
        s2CitationErrors: s2CitationErrorsCount,
        s2FirstErrorCode,
        s2FirstErrorMessage,
        citingWorksFound: deduplicatedCitingWorks.length,
        citationLinksFound: citationEdges.length,
        citationSource,
        completeness: story.coverage.completeness,
        paginationTruncated,
        rateLimitTruncated,
        openAlex: openAlexDiag,
        s2Pool: hasSemanticScholarApiKey(cfg) ? 'dedicated' : 'public',
        warnings: story.coverage.warnings.slice(0, 6),
      },
    });
    return job;
  } catch (err) {
    const isProviderErr = err instanceof SemanticScholarProviderError;
    const code = isProviderErr ? err.code : 'PIPELINE_ERROR';
    const recoverable = isProviderErr ? err.recoverable : true;
    const technicalMessage = (err as Error)?.message || 'Unexpected error while building story.';
    const userMessage =
      isProviderErr && isS2AvailabilityErrorCode(code)
        ? getFriendlyS2OutageMessage(code)
        : technicalMessage;

    job.state = 'failed';
    job.progressDetail = userMessage;
    job.errors.push({
      code,
      message: userMessage,
      recoverable,
      stage: job.stage,
      timestamp: new Date().toISOString(),
    });
    saveJob(job);
    recordUsageEvent({
      eventType: 'issue_failed',
      visitorId: track.visitorId,
      source: track.source,
      referrerUrl: track.referrerUrl,
      authorId: job.authorId,
      authorName: job.resolvedProfile?.name || null,
      queryText: job.profileUrl,
      inputKind: track.inputKind || (job.authorId.startsWith('gs:') ? 'google_scholar' : 'semantic_scholar'),
      isDemo: Boolean(job.demoId),
      jobId: job.id,
      status: 'error',
      errorCode: code,
      errorMessage: technicalMessage,
      durationMs: Date.now() - startedAtMs,
      meta: {
        stage: job.stage,
        year: job.year,
        recoverable,
        s2Pool: hasSemanticScholarApiKey(cfg) ? 'dedicated' : 'public',
        papersFound: job.progressCounts.papersFound,
        papersInspected: job.progressCounts.papersInspected,
        citingWorksFound: job.progressCounts.citingWorksFound,
      },
    });
    return job;
  }
}
