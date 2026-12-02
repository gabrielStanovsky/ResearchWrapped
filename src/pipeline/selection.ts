import { SEMANTIC_SCHOLAR_ATTRIBUTION } from '../config.ts';
import type { ComputedMetricsBundle } from './metrics.ts';
import type {
  Candidate,
  Card,
  CardBackMetricRef,
  CardBackPaperRef,
  CardBackPassageRef,
  NormalizedDataset,
  Story,
  StoryKind,
  ThemePalette,
} from '../types.ts';

const PALETTES_BY_KIND: Record<StoryKind, ThemePalette> = {
  year_overview: 'aurora',
  biggest_hit: 'ember',
  breakout: 'emerald',
  sleeper_hit: 'violet',
  new_release: 'cobalt',
  evergreen: 'emerald',
  back_catalog: 'gold',
  on_your_desk: 'cobalt',
  standing_on_shoulders: 'aurora',
  new_collaboration: 'rose',
  reunion: 'gold',
  research_passport: 'cobalt',
  double_feature: 'violet',
  research_shift: 'aurora',
  title_personality: 'rose',
  helped_build: 'emerald',
  unexpected_connection: 'violet',
  three_ideas: 'ember',
  open_discovery: 'rose',
  secret_superfan: 'ember',
  unexpected_room: 'violet',
  era_shift: 'aurora',
  deep_cut: 'gold',
  linguistic_dna: 'emerald',
  research_crew: 'rose',
  research_games: 'gold',
  blend_intro: 'aurora',
  blend_collision: 'violet',
  blend_bridge: 'gold',
  blend_yinyang: 'emerald',
  blend_pitch: 'ember',
  recap: 'slate',
};

const NARRATIVE_ORDER_WEIGHT: Record<StoryKind, number> = {
  year_overview: 10,
  research_passport: 18,
  unexpected_connection: 24,
  secret_superfan: 30,
  linguistic_dna: 36,
  reunion: 42,
  new_collaboration: 43,
  research_crew: 44,
  unexpected_room: 48,
  deep_cut: 52,
  era_shift: 56,
  three_ideas: 60,
  open_discovery: 62,
  title_personality: 63,
  helped_build: 65,
  double_feature: 67,
  sleeper_hit: 69,
  new_release: 71,
  biggest_hit: 77,
  research_shift: 79,
  evergreen: 81,
  breakout: 83,
  back_catalog: 85,
  on_your_desk: 86,
  standing_on_shoulders: 87,
  research_games: 90,
  blend_intro: 10,
  blend_collision: 20,
  blend_bridge: 30,
  blend_yinyang: 40,
  blend_pitch: 50,
  recap: 100,
};

const SINGLE_PAPER_CELEBRATION_KINDS = new Set<StoryKind>([
  'deep_cut',
  'biggest_hit',
  'breakout',
  'sleeper_hit',
  'evergreen',
]);

export function selectAndOrderCards(
  dataset: NormalizedDataset,
  metricsBundle: ComputedMetricsBundle,
  deterministicCandidates: Candidate[],
  llmCandidates: Candidate[],
  maxTotalCards?: number
): {
  cards: Card[];
  allCandidatesSummary: NonNullable<Story['allCandidatesSummary']>;
} {
  const effectiveMaxTotalCards = maxTotalCards ?? (dataset.researcher.isDemo ? 10 : 15);
  const { targetYear: Y } = dataset;
  const workById = new Map(dataset.works.map((w) => [w.id, w]));
  const allEvidences = [...dataset.evidences, ...metricsBundle.evidencesGenerated];
  const evidenceById = new Map(allEvidences.map((e) => [e.id, e]));

  // For live magazine editions, omit retired & redundant card kinds
  const LIVE_EXCLUDED_KINDS = new Set<StoryKind>([
    'three_ideas',
    'open_discovery',
    'title_personality',
    'research_crew',
    'unexpected_connection',
    'biggest_hit',
    'new_release',
    'era_shift',
    'double_feature',
    'research_shift',
    'helped_build',
  ]);
  const filteredDet = dataset.researcher.isDemo
    ? deterministicCandidates
    : deterministicCandidates.filter((c) => !LIVE_EXCLUDED_KINDS.has(c.kind));
  const filteredLlm = dataset.researcher.isDemo
    ? llmCandidates
    : llmCandidates.filter((c) => !LIVE_EXCLUDED_KINDS.has(c.kind));

  // Capture optional LLM custom recap tagline before filtering out recap from content slots
  const llmRecapCand = filteredLlm.find((c) => c.kind === 'recap') || null;
  const contentLlmCandidates = filteredLlm.filter((c) => c.kind !== 'recap');

  // Index deterministic candidates by kind so LLM cards inherit rich quantitative graph & figure visualData!
  const detByKind = new Map<StoryKind, Candidate>();
  for (const det of filteredDet) {
    if (!detByKind.has(det.kind)) detByKind.set(det.kind, det);
  }

  const llmKinds = new Set(contentLlmCandidates.map((c) => c.kind));
  const LLM_SUPERSEDE_KINDS = new Set<StoryKind>([
    'year_overview',
    'three_ideas',
    'helped_build',
    'unexpected_connection',
    'secret_superfan',
    'unexpected_room',
    'era_shift',
    'deep_cut',
    'reunion',
    'research_passport',
    'linguistic_dna',
  ]);

  const pool: Candidate[] = [];
  const summary: NonNullable<Story['allCandidatesSummary']> = [];

  for (const det of filteredDet) {
    // Allow 1 deterministic unexpected_connection to supplement if LLM only produced 1
    if (
      det.kind === 'unexpected_connection' &&
      !dataset.researcher.isDemo &&
      contentLlmCandidates.filter((c) => c.kind === 'unexpected_connection').length === 1
    ) {
      pool.push({
        ...det,
        scores: { ...det.scores, total: Number(Math.min(0.92, det.scores.total).toFixed(3)) },
      });
      continue;
    }
    if (llmKinds.has(det.kind) && LLM_SUPERSEDE_KINDS.has(det.kind)) {
      summary.push({
        id: det.id,
        kind: det.kind,
        eligible: true,
        selected: false,
        reason: 'Superseded by bespoke validated LLM narrative candidate for the same story kind.',
      });
      continue;
    }
    if (det.kind === 'title_personality' && llmKinds.has('open_discovery')) {
      summary.push({
        id: det.id,
        kind: det.kind,
        eligible: true,
        selected: false,
        reason: 'Superseded by bespoke LLM Research Persona card.',
      });
      continue;
    }
    pool.push(det);
  }

  for (const llmC of contentLlmCandidates) {
    const detMatch = detByKind.get(llmC.kind);
    const detVd = detMatch?.visualData || {};
    const mergedVisualData: Record<string, unknown> = {
      ...detVd,
      ...llmC.visualData,
    };
    // Always preserve verified quantitative chart & graph arrays from deterministic metrics!
    const PRESERVED_DATA_KEYS = [
      'countries',
      'cities',
      'totalCountries',
      'totalCities',
      'farthestLab',
      'topInstitutions',
      'yearlyPubSeries',
      'bipartiteLinks',
      'careerCoauthorTimelines',
      'activeYearTimelines',
      'yearlyCollabMix',
      'newCollaboratorChips',
      'newCount',
      'returningCount',
      'totalActiveInY',
      'longestStreak',
      'comeback',
      'reunionYears',
      'annualSeries',
      'citationsInY',
      'lifetimeCitations',
      'venue',
      'coauthors',
      'allCitingWorksInY',
      'otherVintageWorks',
      'coinedNames',
      'petWords',
      'totalPapersInY',
      'homeTopics',
      'superfanName',
      'institution',
      'distinctCitedCount',
      'citingPapersCount',
      'coauthor',
      'previousYear',
      'gapYears',
      'earlierPaperTitle',
      'earlierPaperUrl',
      'paperTitle',
      'paperUrl',
      'roomName',
      'roomKind',
      'roomCategory',
      'roomLocation',
      'workATitle',
      'workAYear',
      'workAUrl',
      'workBTitle',
      'workBUrl',
      'citingVenue',
      'sightings',
      'games',
      'lexiconWordle',
      'earlyWorks',
      'recentWorks',
      'citedUrl',
      'citingUrl',
      'abstractExcerpt',
      'spanYears',
      'consecutiveYears',
      'previousYearCitations',
      'surgeRatio',
      'trajectoryQuiz',
      'shareOfAllCitationsY',
      'shareOfLifetimeInY',
      'citingCountries',
      'citingTopics',
      'citingInstitutionsCount',
      'sharePercent',
      'oldLinksCount',
      'totalLinksCount',
      'cutoffYear',
      'medianCitedAgeYears',
      'distinctCitedYearsCount',
      'anchorMode',
      'regime',
      'cohortSeries',
      'topArchiveAnchors',
      'topAuthorName',
      'topAuthorInstitution',
      'topAuthorCountry',
      'topAuthorIsMutual',
      'yourPapersCitingTopCount',
      'theirCitedWorksCount',
      'totalLinksToTopCount',
      'mutualAuthors',
      'recurringPapers',
      'runnerUpAuthors',
      'sourceWorksMatchedCount',
      'totalOutgoingLinks',
      'selfCitationLinksCount',
      'selfCitationPercent',
      'uniqueReferencesCount',
      'distinctRefYearsCount',
      'olderSharePercent',
      'recentSharePercent',
      'fresh2YrSharePercent',
      'olderLinksCount',
      'recentLinksCount',
      'medianRefAgeYears',
      'incomingMedianAgeYears',
      'earliestRefYear',
      'latestRefYear',
      'oldestReference',
      'rarestFind',
      'biggestBlockbuster',
      'tasteTiers',
      'topVenues',
      'topFields',
      'homeFieldName',
    ];
    for (const k of PRESERVED_DATA_KEYS) {
      if (detVd[k] !== undefined && detVd[k] !== null) {
        mergedVisualData[k] = detVd[k];
      }
    }
    if (llmC.kind === 'unexpected_connection') {
      const citedId = llmC.referencedWorkIds.find((id) => workById.get(id)?.isResearcherWork);
      const citingId = llmC.referencedWorkIds.find((id) => !workById.get(id)?.isResearcherWork);
      const citedW = citedId ? workById.get(citedId) : null;
      const citingW = citingId ? workById.get(citingId) : null;
      if (citedW) {
        mergedVisualData.workATitle = citedW.title;
        mergedVisualData.workAYear = citedW.publicationYear;
        mergedVisualData.workAUrl = citedW.sourceLinks[0]?.url || dataset.researcher.canonicalUrl;
      }
      if (citingW) {
        mergedVisualData.workBTitle = citingW.title;
        mergedVisualData.workBYear = citingW.publicationYear || Y;
        mergedVisualData.workBUrl = citingW.sourceLinks[0]?.url || dataset.researcher.canonicalUrl;
        mergedVisualData.citingTopics = citingW.topics.slice(0, 4);
      }
    }

    const mergedWorkIds =
      llmC.kind === 'research_passport' || llmC.kind === 'reunion' || llmC.kind === 'secret_superfan'
        ? [...new Set([...llmC.referencedWorkIds, ...(detMatch?.referencedWorkIds || [])])].slice(0, 10)
        : llmC.referencedWorkIds;

    pool.push({
      ...llmC,
      referencedWorkIds: mergedWorkIds,
      highlightStat: llmC.highlightStat || detMatch?.highlightStat || null,
      interactiveQuiz:
        llmC.kind === 'deep_cut' || llmC.kind === 'evergreen' || llmC.kind === 'breakout'
          ? null
          : llmC.interactiveQuiz || null,
      visualData: mergedVisualData,
      scores: {
        ...llmC.scores,
        total: Math.max(llmC.scores.total, (detMatch?.scores.total || 0.9) + 0.015),
      },
    });
  }

  // Expand a live multi-idea `three_ideas` candidate into standalone Idea 1, Idea 2, Idea 3 cards!
  const expandedPool: Candidate[] = [];
  for (const cand of pool) {
    if (
      cand.kind === 'three_ideas' &&
      !dataset.researcher.isDemo &&
      Array.isArray((cand.visualData as { themes?: unknown })?.themes)
    ) {
      const themes = (
        cand.visualData as {
          themes: Array<{ title?: string; description?: string; workIds?: string[] }>;
        }
      ).themes.filter((t) => t && t.title && Array.isArray(t.workIds) && t.workIds.length > 0);
      if (themes.length >= 2) {
        const totalIdeas = Math.min(3, themes.length);
        themes.slice(0, 3).forEach((theme, idx) => {
          const validIds = (theme.workIds || []).filter((id) => workById.has(id));
          expandedPool.push({
            ...cand,
            id: `${cand.id}_idea_${idx + 1}`,
            kind: 'three_ideas',
            layout: 'paper_spotlight',
            eyebrow: `IDEA #${idx + 1} OF ${totalIdeas} · ${Y}`,
            headline: String(theme.title || '').trim(),
            conciseBody: String(
              theme.description || 'Tap to flip and explore the studies behind this obsession.'
            ).trim(),
            referencedWorkIds: validIds.length > 0 ? validIds : cand.referencedWorkIds,
            highlightStat: null,
            visualData: {
              ...cand.visualData,
              isStandaloneIdeaCard: true,
              ideaIndex: idx + 1,
              totalIdeas,
              ideaTitle: theme.title,
            },
            scores: {
              ...cand.scores,
              total: Number((cand.scores.total - idx * 0.002).toFixed(3)),
            },
          });
        });
        continue;
      }
    }
    expandedPool.push(cand);
  }

  // Sort pool by total score descending, keeping year_overview first and guaranteeing Research Persona a slot!
  const sortedPool = [...expandedPool].sort((a, b) => {
    if (a.kind === 'year_overview') return -1;
    if (b.kind === 'year_overview') return 1;
    const aPersona = a.kind === 'open_discovery' || a.kind === 'title_personality' ? 1 : 0;
    const bPersona = b.kind === 'open_discovery' || b.kind === 'title_personality' ? 1 : 0;
    if (aPersona !== bPersona) return bPersona - aPersona;
    return b.scores.total - a.scores.total;
  });

  const selectedCandidates: Candidate[] = [];
  const kindCounts = new Map<StoryKind, number>();
  const celebratedPrimaryWorks = new Set<string>();
  const usedPrimaryEvidences = new Set<string>();
  const usedUnexpectedCitingWorks = new Set<string>();

  // Reserve 1 slot for the final recap card so total cards <= effectiveMaxTotalCards
  const maxContentCards = Math.max(2, effectiveMaxTotalCards - 1);

  for (const cand of sortedPool) {
    if (!cand.eligibility.eligible) {
      summary.push({
        id: cand.id,
        kind: cand.kind,
        eligible: false,
        selected: false,
        reason: cand.eligibility.exclusionReason || 'Ineligible.',
      });
      continue;
    }

    if (selectedCandidates.length >= maxContentCards) {
      summary.push({
        id: cand.id,
        kind: cand.kind,
        eligible: true,
        selected: false,
        reason: `Reached target story length (${maxContentCards} story cards + recap).`,
      });
      continue;
    }

    const currentKindCount = kindCounts.get(cand.kind) || 0;
    const maxForKind =
      cand.kind === 'three_ideas'
        ? 3
        : cand.kind === 'unexpected_connection' && !dataset.researcher.isDemo
          ? 1
          : 1;
    if (currentKindCount >= maxForKind) {
      summary.push({
        id: cand.id,
        kind: cand.kind,
        eligible: true,
        selected: false,
        reason: `Reached maximum cards for kind "${cand.kind}".`,
      });
      continue;
    }

    // Mutual exclusivity: never emit both reunion and new_collaboration (both render the Page 6 Collaboration Timeline spread)
    if (
      (cand.kind === 'reunion' && (kindCounts.get('new_collaboration') || 0) > 0) ||
      (cand.kind === 'new_collaboration' && (kindCounts.get('reunion') || 0) > 0)
    ) {
      summary.push({
        id: cand.id,
        kind: cand.kind,
        eligible: true,
        selected: false,
        reason: 'Suppressed because a year-anchored collaboration timeline spread is already selected.',
      });
      continue;
    }

    if (cand.kind === 'unexpected_connection') {
      const citingId = cand.referencedWorkIds.find((id) => !workById.get(id)?.isResearcherWork);
      if (citingId && usedUnexpectedCitingWorks.has(citingId)) {
        summary.push({
          id: cand.id,
          kind: cand.kind,
          eligible: true,
          selected: false,
          reason: `Suppressed duplicate crossover citing paper (${citingId}).`,
        });
        continue;
      }
      if (citingId) usedUnexpectedCitingWorks.add(citingId);
    }

    // Overlap suppression: Biggest hit, breakout, sleeper hit, and evergreen should not celebrate the exact same primary paper
    const primaryWorkId = cand.referencedWorkIds[0];
    if (
      SINGLE_PAPER_CELEBRATION_KINDS.has(cand.kind) &&
      primaryWorkId &&
      celebratedPrimaryWorks.has(primaryWorkId)
    ) {
      summary.push({
        id: cand.id,
        kind: cand.kind,
        eligible: true,
        selected: false,
        reason: `Suppressed to avoid redundant celebration of the same paper (${primaryWorkId}).`,
      });
      continue;
    }

    // Also suppress if primary citation passage evidence was already used on another quote card (never suppress Research Persona!)
    const primaryEvId = cand.referencedEvidenceIds[0];
    if (
      (cand.kind === 'helped_build' || cand.kind === 'unexpected_connection') &&
      primaryEvId &&
      usedPrimaryEvidences.has(primaryEvId)
    ) {
      summary.push({
        id: cand.id,
        kind: cand.kind,
        eligible: true,
        selected: false,
        reason: `Suppressed because evidence "${primaryEvId}" is already featured on another narrative card.`,
      });
      continue;
    }

    selectedCandidates.push(cand);
    kindCounts.set(cand.kind, currentKindCount + 1);
    if (SINGLE_PAPER_CELEBRATION_KINDS.has(cand.kind) && primaryWorkId) {
      celebratedPrimaryWorks.add(primaryWorkId);
    }
    if (primaryEvId) {
      usedPrimaryEvidences.add(primaryEvId);
    }
    summary.push({
      id: cand.id,
      kind: cand.kind,
      eligible: true,
      selected: true,
      reason: cand.eligibility.rationale,
    });
  }

  // Order deliberately: Overview -> Idea 1/2/3 -> Plot Twists -> Globe -> Reunion -> Persona -> Recap
  selectedCandidates.sort((a, b) => {
    const wa = NARRATIVE_ORDER_WEIGHT[a.kind] || 50;
    const wb = NARRATIVE_ORDER_WEIGHT[b.kind] || 50;
    if (wa !== wb) return wa - wb;
    const ia = Number((a.visualData as { ideaIndex?: number })?.ideaIndex || 0);
    const ib = Number((b.visualData as { ideaIndex?: number })?.ideaIndex || 0);
    return ia - ib;
  });

  const ideaPaletteCycle: ThemePalette[] = ['ember', 'violet', 'emerald'];
  const cards: Card[] = selectedCandidates.map((cand, idx) => {
    const built = buildCardFromCandidate(cand, idx, dataset, metricsBundle, workById, evidenceById);
    const ideaIdx = Number((cand.visualData as { ideaIndex?: number })?.ideaIndex || 0);
    if (cand.kind === 'three_ideas' && ideaIdx >= 1) {
      built.themePalette = ideaPaletteCycle[(ideaIdx - 1) % ideaPaletteCycle.length];
    }
    return built;
  });

  // Inject crisp cover-lines onto Page 1 (Front Cover) teasing the real inside features!
  if (cards.length > 1 && cards[0].kind === 'year_overview') {
    cards[0].visualData = {
      ...cards[0].visualData,
      coverLines: cards.slice(1, 5).map((c, idx) => ({
        pageNum: `0${idx + 2}`,
        section: c.eyebrow.replace(/^\d{4}\s*·\s*/i, ''),
        tease: c.headline,
      })),
    };
  }

  // Append final Recap card if there is at least 1 content card
  if (cards.length > 0) {
    const recapCard = buildRecapCard(
      cards.length,
      cards,
      dataset,
      metricsBundle,
      workById,
      llmRecapCand
    );
    cards.push(recapCard);
  }

  return { cards, allCandidatesSummary: summary };
}

function computeRecommendedDuration(cand: Candidate): number {
  if (cand.layout === 'quotation' || cand.exactQuoteUsed) return 12;
  if (cand.layout === 'theme_group') return 11;
  if (cand.layout === 'paper_spotlight' || cand.layout === 'comparison') return 10;
  if (cand.layout === 'timeline') return 9;
  return 8;
}

function buildCardFromCandidate(
  cand: Candidate,
  index: number,
  dataset: NormalizedDataset,
  metricsBundle: ComputedMetricsBundle,
  workById: Map<string, NonNullable<ReturnType<typeof dataset.works.find>>>,
  evidenceById: Map<string, NonNullable<ReturnType<typeof dataset.evidences.find>>>
): Card {
  const { targetYear: Y } = dataset;

  // Resolve papers for back face
  const papers: CardBackPaperRef[] = [];
  for (const wid of cand.referencedWorkIds) {
    const w = workById.get(wid);
    if (!w) continue;
    const primaryLink = w.sourceLinks[0];
    papers.push({
      id: w.id,
      role: w.isResearcherWork ? 'researcher_work' : 'citing_work',
      title: w.title,
      authors: w.authors,
      year: w.publicationYear,
      venueOrSource: w.venue,
      url: primaryLink?.url || dataset.researcher.canonicalUrl,
      provider: primaryLink?.provider || (dataset.researcher.isDemo ? 'demo_fixture' : 'semantic_scholar'),
      matchConfidence: w.matchConfidence,
    });
  }

  // Resolve passages for back face
  const passages: CardBackPassageRef[] = [];
  for (const eid of cand.referencedEvidenceIds) {
    const ev = evidenceById.get(eid);
    if (!ev || !ev.exactPassage) continue;
    const citingW = ev.citingWorkId ? workById.get(ev.citingWorkId) : null;
    const citedW = ev.citedWorkId ? workById.get(ev.citedWorkId) : null;
    passages.push({
      evidenceId: ev.id,
      passage: ev.exactPassage,
      citingPaperTitle: citingW?.title || 'Supporting Evidence Record',
      citedPaperTitle: citedW?.title || papers[0]?.title || 'Researcher Work',
      locator: ev.locator,
      provider: ev.provider,
      url: ev.sourceUrl,
    });
  }

  // Resolve metrics for back face
  const metrics: CardBackMetricRef[] = [];
  for (const mid of cand.referencedMetricIds) {
    const m = metricsBundle.metrics.get(mid);
    if (!m) continue;
    metrics.push({
      id: m.id,
      label: m.label,
      formattedValue: m.formattedValue,
      definition: m.definition,
      provider: m.sourceProvider,
      completeness: m.completeness,
      coverageNote: m.coverageNote,
    });
  }

  // Collect distinct provider names used for this card
  const providerSet = new Set<string>();
  if (dataset.researcher.isDemo) {
    providerSet.add('Synthetic Demo Fixture (Semantic Scholar Adapter Path)');
  } else {
    providerSet.add('Semantic Scholar Academic Graph API');
  }
  for (const p of papers) {
    if (p.provider === 'semantic_scholar') providerSet.add('Semantic Scholar Academic Graph API');
    if (p.provider === 'openalex') providerSet.add('OpenAlex');
  }
  for (const ps of passages) {
    if (ps.provider === 'semantic_scholar') providerSet.add('Semantic Scholar Academic Graph API');
    if (ps.provider === 'openalex') providerSet.add('OpenAlex');
  }
  for (const m of metrics) {
    if (m.provider === 'openalex') providerSet.add('OpenAlex');
  }

  let quoteBlock: Card['quoteBlock'] = null;
  if (cand.exactQuoteUsed) {
    const matchingPassage = passages[0];
    quoteBlock = {
      text: cand.exactQuoteUsed,
      attribution: matchingPassage
        ? `${matchingPassage.citingPaperTitle} (${Y})`
        : `Citing work in ${Y}`,
      locator: matchingPassage?.locator || 'In-text citation passage',
    };
  }

  const coverageLimitations = [...dataset.coverageWarnings];
  if (dataset.isCurrentYear) {
    coverageLimitations.unshift(
      `${Y} is in progress ("Year so far"); counts reflect records indexed as of ${dataset.retrievalCutoff.slice(0, 10)}.`
    );
  }
  if (dataset.excludedUnknownYearCitations > 0) {
    coverageLimitations.push(
      `${dataset.excludedUnknownYearCitations} citing record(s) without a verifiable publication year were excluded from ${Y} totals.`
    );
  }

  return {
    id: `card_${index + 1}_${cand.kind}`,
    index,
    kind: cand.kind,
    layout: cand.layout,
    themePalette: PALETTES_BY_KIND[cand.kind] || 'aurora',
    eyebrow: cand.eyebrow,
    headline: cand.headline,
    conciseBody: cand.conciseBody,
    highlightStat: cand.highlightStat,
    quoteBlock,
    interactiveQuiz: cand.interactiveQuiz || null,
    visualData: cand.visualData,
    recommendedDurationSec: computeRecommendedDuration(cand),
    referencedWorkIds: cand.referencedWorkIds,
    referencedMetricIds: cand.referencedMetricIds,
    evidenceIds: cand.referencedEvidenceIds,
    back: {
      summary: cand.eligibility.rationale,
      calculationAndMethod: cand.methodologyNote,
      sourceProviders: [...providerSet],
      retrievedAt: dataset.retrievalCutoff,
      coverageLimitations,
      selfCitationPolicy: `Self-citations are included by default (${metricsBundle.selfCitationLinksCountY} self-citation link(s) in ${Y}).`,
      attribution: SEMANTIC_SCHOLAR_ATTRIBUTION.notice,
      metrics,
      papers,
      passages,
    },
  };
}

function buildRecapCard(
  index: number,
  contentCards: Card[],
  dataset: NormalizedDataset,
  metricsBundle: ComputedMetricsBundle,
  workById: Map<string, NonNullable<ReturnType<typeof dataset.works.find>>>,
  llmRecapCand?: Candidate | null
): Card {
  const { targetYear: Y, isCurrentYear, researcher } = dataset;
  const yearLabel = isCurrentYear ? `${Y} · Year So Far` : `${Y}`;

  const topPaperTitle =
    metricsBundle.biggestHit?.work.title ||
    metricsBundle.publishedWorksInY[0]?.title ||
    dataset.works.find((w) => w.isResearcherWork)?.title ||
    'Research Highlights';

  const personaCard = contentCards.find(
    (c) => c.kind === 'open_discovery' || c.kind === 'title_personality'
  );
  const personaBadge =
    (personaCard?.visualData?.personaBadge as string) ||
    (personaCard?.visualData?.patternName as string) ||
    null;
  const plotTwistCard = contentCards.find((c) => c.kind === 'unexpected_connection');
  const ideaCards = contentCards.filter((c) => c.kind === 'three_ideas');

  const highlights = [
    ...(personaBadge
      ? [{ kind: 'open_discovery' as StoryKind, eyebrow: 'RESEARCH PERSONA', headline: personaBadge, stat: null }]
      : []),
    ...(plotTwistCard
      ? [{ kind: plotTwistCard.kind, eyebrow: 'WILDEST PLOT TWIST', headline: plotTwistCard.headline, stat: null }]
      : []),
    ...ideaCards.slice(0, 2).map((c) => ({
      kind: c.kind,
      eyebrow: c.eyebrow,
      headline: c.headline,
      stat: null,
    })),
  ];
  if (highlights.length < 3) {
    for (const c of contentCards) {
      if (highlights.length >= 4) break;
      if (!highlights.some((h) => h.headline === c.headline)) {
        highlights.push({
          kind: c.kind,
          eyebrow: c.eyebrow,
          headline: c.headline,
          stat: c.highlightStat?.value || null,
        });
      }
    }
  }

  const refWorkIds = [
    ...new Set(contentCards.flatMap((c) => c.referencedWorkIds)),
  ].slice(0, 6);

  const papers: CardBackPaperRef[] = refWorkIds
    .map((id) => workById.get(id))
    .filter((w): w is NonNullable<typeof w> => Boolean(w))
    .map((w) => ({
      id: w.id,
      role: w.isResearcherWork ? 'researcher_work' : 'citing_work',
      title: w.title,
      authors: w.authors,
      year: w.publicationYear,
      venueOrSource: w.venue,
      url: w.sourceLinks[0]?.url || researcher.canonicalUrl,
      provider:
        w.sourceLinks[0]?.provider ||
        (researcher.isDemo ? 'demo_fixture' : 'semantic_scholar'),
      matchConfidence: w.matchConfidence,
    }));

  const recapMetrics: CardBackMetricRef[] = [
    'metric_citation_links_y',
    'metric_distinct_citing_papers_y',
    'metric_publications_in_y',
  ]
    .map((id) => metricsBundle.metrics.get(id))
    .filter((m): m is NonNullable<typeof m> => Boolean(m))
    .map((m) => ({
      id: m.id,
      label: m.label,
      formattedValue: m.formattedValue,
      definition: m.definition,
      provider: m.sourceProvider,
      completeness: m.completeness,
      coverageNote: m.coverageNote,
    }));

  return {
    id: `card_${index + 1}_recap`,
    index,
    kind: 'recap',
    layout: 'recap_grid',
    themePalette: 'slate',
    eyebrow: llmRecapCand?.eyebrow || `${yearLabel.toUpperCase()} · WRAPPED`,
    headline: llmRecapCand?.headline || `${researcher.name}’s ${yearLabel} Research Wrapped`,
    conciseBody:
      llmRecapCand?.conciseBody ||
      (personaBadge
        ? `${personaBadge} · ${metricsBundle.countryStats.length >= 2 ? `${metricsBundle.countryStats.length} countries reached · ` : ''}${contentCards.length} chapters of discovery.`
        : `${contentCards.length} chapters of research plot twists${
            metricsBundle.countryStats.length >= 2
              ? ` across ${metricsBundle.countryStats.length} countries`
              : ''
          } in ${yearLabel}.`),
    highlightStat: {
      value: personaBadge || `${contentCards.length} Chapters`,
      label: `${yearLabel} Research Wrapped`,
      sublabel:
        metricsBundle.countryStats.length >= 2
          ? `Global reach across ${metricsBundle.countryStats.length} countries`
          : topPaperTitle,
    },
    quoteBlock: null,
    interactiveQuiz: null,
    visualData: {
      researcherName: researcher.name,
      affiliation: researcher.affiliation,
      yearLabel,
      personaBadge,
      auraName: (personaCard?.visualData?.illustrationTraits as { auraName?: string } | undefined)?.auraName || null,
      citationLinks: metricsBundle.citationLinksCountY,
      distinctCitingPapers: metricsBundle.distinctCitingPapersCountY,
      newPublications: metricsBundle.publishedWorksInY.length,
      topPaperTitle,
      countriesCount: metricsBundle.countryStats.length,
      highlights,
    },
    recommendedDurationSec: 12,
    referencedWorkIds: refWorkIds,
    referencedMetricIds: recapMetrics.map((m) => m.id),
    evidenceIds: [],
    back: {
      summary: `Summary of all ${contentCards.length} evidence-verified cards generated for ${researcher.name} in ${yearLabel}.`,
      calculationAndMethod:
        'Aggregates deterministic annual metrics and validated narrative cards retrieved via the Semantic Scholar Academic Graph API. Every claim on this recap links to the underlying publications and citation queries.',
      sourceProviders: dataset.dataSources
        .filter((d) => d.status === 'used' || d.status === 'partial')
        .map((d) => d.provider),
      retrievedAt: dataset.retrievalCutoff,
      coverageLimitations: [
        ...(isCurrentYear
          ? [`Partial year (${Y} so far); retrieved ${dataset.retrievalCutoff.slice(0, 10)}.`]
          : []),
        ...dataset.coverageWarnings,
      ],
      selfCitationPolicy: `Self-citations are included by default (${metricsBundle.selfCitationLinksCountY} self-citation link(s) in ${Y}).`,
      attribution: SEMANTIC_SCHOLAR_ATTRIBUTION.notice,
      metrics: recapMetrics,
      papers,
      passages: [],
    },
  };
}
