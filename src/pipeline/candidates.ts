import { classifyCitationPassageIntent } from './normalize.ts';
import {
  buildArchiveSpreadCopy,
  buildValidatedTrajectoryQuiz,
  type ComputedMetricsBundle,
} from './metrics.ts';
import { buildLexiconWordle, buildResearchGamesCandidate } from './games.ts';
import type { Candidate, NormalizedDataset, Work } from '../types.ts';

export const GENERIC_DISCIPLINE_NAMES = new Set([
  'computer science',
  'medicine',
  'mathematics',
  'linguistics',
  'psychology',
  'biology',
  'physics',
  'engineering',
  'sociology',
  'economics',
  'philosophy',
  'business',
  'political science',
  'law',
  'art',
  'history',
  'chemistry',
  'materials science',
  'environmental science',
  'geography',
  'geology',
  'education',
  'agricultural and food sciences',
]);

export function isGenericDisciplineName(label: string): boolean {
  const norm = (label || '').trim().toLowerCase();
  if (!norm) return true;
  if (GENERIC_DISCIPLINE_NAMES.has(norm)) return true;
  return false;
}

function cleanVenueLabel(venue: string | null | undefined, fallback = 'Research Study'): string {
  if (!venue) return fallback;
  const trimmed = venue.trim();
  if (/^arxiv/i.test(trimmed)) return 'arXiv Preprint';
  if (trimmed.length > 48) return trimmed.slice(0, 45).trim() + '…';
  return trimmed;
}

function extractFirstInsightSentence(abstract: string | null | undefined): string | null {
  if (!abstract) return null;
  const cleaned = abstract
    .replace(/``|''/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length < 30) return null;

  const sentences = cleaned.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);
  if (sentences.length === 0) return null;

  // Prefer the sentence that states what the paper proposes, introduces, challenges, or discovers
  const actionSentence = sentences.find((s) =>
    /\b(we propose|we introduce|we present|we challenge|we show|we investigate|we formalize|we analyze|we develop|this paper)\b/i.test(
      s
    )
  );
  let chosen = actionSentence || sentences[0];
  // Strip parenthetical examples like "(e.g., reproducing an executable...)" so sentences stay punchy and never cut off inside parentheses
  chosen = chosen.replace(/\s*\((?:e\.g\.|i\.e\.)[^)]*\)/gi, '').trim();
  if (chosen.length > 165) {
    const clauseCut = chosen.slice(0, 160).replace(/[,;:]?\s+\S*$/, '');
    return `${clauseCut}…`;
  }
  return chosen;
}

function extractShortPaperHook(title: string): string {
  const cleaned = title.replace(/\s+/g, ' ').trim();
  if (cleaned.includes(':')) {
    const [left, right] = cleaned.split(':').map((s) => s.trim());
    // If left is a short catchy hook (<= 38 chars), return it; otherwise return the more descriptive half
    if (left.length >= 4 && left.length <= 38) return left;
    if (right && right.length <= 46) return right;
  }
  if (cleaned.includes('?')) {
    const [qPart] = cleaned.split('?');
    if (qPart.length <= 52) return `${qPart.trim()}?`;
  }
  return cleaned.length > 48 ? cleaned.slice(0, 45).trim() + '…' : cleaned;
}

function extractSpecificIdeaPhraseFromWork(w: Work): string {
  // 1. If the work has a specific multi-word topic that is NOT a generic top-level discipline
  const specificTopic = w.topics.find(
    (t) =>
      !isGenericDisciplineName(t) &&
      t.trim().split(/\s+/).length >= 2 &&
      t.trim().length <= 44
  );
  if (specificTopic) return specificTopic.trim();

  // 2. Otherwise distill the core intellectual concept from the title/subtitle
  const title = w.title.replace(/\s+/g, ' ').trim();
  if (title.includes(':')) {
    const [prefix, subtitleRaw] = title.split(':').map((s) => s.trim());
    const subtitle = (subtitleRaw || '')
      .replace(
        /^(understanding and formalizing|distinguishing between|evidence from|a call for|from research question to|enhancing|extending|rethinking the role of|a reading comprehension benchmark requiring)\s+/i,
        ''
      )
      .trim();

    if (subtitle.length >= 10 && subtitle.length <= 52) {
      return subtitle.charAt(0).toUpperCase() + subtitle.slice(1);
    }
    if (prefix.length >= 6 && prefix.length <= 44) {
      return prefix;
    }
  }

  if (title.includes('?')) {
    const afterQ = title.split('?')[1]?.trim() || '';
    const cleanedAfter = afterQ.replace(/^evidence from\s+/i, '').trim();
    if (cleanedAfter.length >= 8 && cleanedAfter.length <= 48) {
      return cleanedAfter.charAt(0).toUpperCase() + cleanedAfter.slice(1);
    }
  }

  return extractShortPaperHook(title);
}

interface SynthesizedIdeaTheme {
  title: string;
  description: string;
  workIds: string[];
}

export function synthesizeResearchIdeasFromPapers(worksInY: Work[]): SynthesizedIdeaTheme[] {
  if (worksInY.length < 2) return [];

  // Deduplicate any near-identical titles in worksInY so the same paper never appears twice
  const uniqueWorks: Work[] = [];
  const seenPrefixes = new Set<string>();
  for (const w of worksInY) {
    const prefixKey = w.title
      .toLowerCase()
      .split(':')[0]
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
    if (prefixKey.length >= 14 && seenPrefixes.has(prefixKey)) continue;
    if (prefixKey.length >= 14) seenPrefixes.add(prefixKey);
    uniqueWorks.push(w);
  }

  if (uniqueWorks.length < 2) return [];

  // Case 1: 2 or 3 papers in Y -> each paper (or specific topic group) becomes one crisp, concrete Idea
  if (uniqueWorks.length <= 3) {
    return uniqueWorks.map((w) => {
      const ideaTitle = extractSpecificIdeaPhraseFromWork(w);
      const insight =
        extractFirstInsightSentence(w.abstract) ||
        `Explored in "${w.title}"${w.venue ? ` (${cleanVenueLabel(w.venue)})` : ''}.`;
      return {
        title: ideaTitle,
        description: insight,
        workIds: [w.id],
      };
    });
  }

  // Case 2: 4+ papers in Y -> cluster into 3 genuine intellectual threads based on research facets
  interface FacetBucket {
    id: string;
    resolveTitle: (works: Work[]) => string;
    resolveTeaser: (works: Work[]) => string;
    regex: RegExp;
    works: Work[];
  }

  const facetDefinitions: FacetBucket[] = [
    {
      id: 'rl_scaling_reasoning',
      resolveTitle: () => 'You proved prolonged RL and test-time compute invent brand-new reasoning strategies.',
      resolveTeaser: () =>
        'Because freezing a model after post-training leaves its best ideas on the table.',
      regex:
        /\b(reinforcement learning|prolonged rl|prorl|policy optimization|gdpo|igrpo|reward|test-time|test time|self-play|post-training|distillation|theorem proving)\b/i,
      works: [],
    },
    {
      id: 'safety_alignment_privacy',
      resolveTitle: () => 'You exposed the hidden illusions behind AI privacy, safety, and alignment.',
      resolveTeaser: () =>
        'When "sanitized" text still leaks secrets, polite guardrails are just a mirage.',
      regex:
        /\b(safety|evosafeharness|privacy|privasis|alignment|quality-diversity|values|litmusvalues|unlearning|hallucinat|disinformation|bias|debate)\b/i,
      works: [],
    },
    {
      id: 'multimodal_spatial_science',
      resolveTitle: () => 'You turned passive vision models into active explorers of physical 3D worlds.',
      resolveTeaser: () =>
        'Real spatial intelligence means acting in the world to test what you believe.',
      regex:
        /\b(multimodal|mllm|unievo-vl|vision|spatial|video|embodied|robot|robowits|world model|protein|proteocraft|molecular|epitope|eye-tracking)\b/i,
      works: [],
    },
    {
      id: 'eval_benchmarking',
      resolveTitle: (bWorks) =>
        bWorks.some((w) => /vibe-test|vibe test/i.test(`${w.title} ${w.abstract || ''}`))
          ? 'You turned informal "vibe checks" into hard statistical math.'
          : `You exposed the cracks in AI leaderboards with "${extractShortPaperHook(bWorks[0].title)}."`,
      resolveTeaser: (bWorks) =>
        bWorks.some((w) => /item response|calibrat/i.test(`${w.title} ${w.abstract || ''}`))
          ? 'Why run every model on every prompt when psychometrics can predict the failures?'
          : `Building diagnostic evaluations that separate real capability from benchmark gaming.`,
      regex:
        /\b(benchmark|evaluat|vibe-test|vibe test|metric|item response|calibrat|leaderboard|multilingual evaluation|scoring)\b/i,
      works: [],
    },
    {
      id: 'reasoning_agents',
      resolveTitle: (bWorks) =>
        bWorks.some((w) => /epistemic/i.test(w.title))
          ? 'You asked whether AI agents can actually reason—or just fake it from memory.'
          : `From "${extractShortPaperHook(bWorks[0].title)}" to autonomous agents, you pushed models beyond static text.`,
      resolveTeaser: (bWorks) =>
        bWorks.some((w) => /epistemic/i.test(w.title))
          ? 'Separating true epistemic curiosity from clever pattern-matching.'
          : 'Teaching language models to plan, self-reflect, and act in complex environments.',
      regex:
        /\b(epistemic|reasoning|memorization|puzzle|agent|agentic|automata|environment|interaction|plasticity|weight adaptation|infer)\b/i,
      works: [],
    },
    {
      id: 'creativity_structure_retrieval',
      resolveTitle: (bWorks) =>
        bWorks.some((w) => /creativ|schema|schematiq/i.test(`${w.title} ${w.abstract || ''}`))
          ? 'You proved AI creativity and retrieval need structure—not just bigger prompts.'
          : 'You showed when standard retrieval tricks backfire—and how structure saves them.',
      resolveTeaser: () =>
        'From schema discovery to showing when reranking actively hurts.',
      regex:
        /\b(creativ|recombination|schema|schematiq|rerank|uncertainty|few-shot|structured data|gating|generation|synthesis|mamba|hybrid)\b/i,
      works: [],
    },
  ];

  const unassigned: Work[] = [];
  for (const w of uniqueWorks) {
    const text = `${w.title} ${w.abstract || ''} ${w.topics.filter((t) => !isGenericDisciplineName(t)).join(' ')}`;
    let bestBucket: FacetBucket | null = null;
    let bestHits = 0;

    for (const b of facetDefinitions) {
      const matches = text.match(new RegExp(b.regex.source, 'gi'));
      const hits = matches ? matches.length : 0;
      if (hits > bestHits) {
        bestHits = hits;
        bestBucket = b;
      }
    }

    if (bestBucket && bestHits > 0) {
      bestBucket.works.push(w);
    } else {
      unassigned.push(w);
    }
  }

  const activeBuckets = facetDefinitions
    .filter((b) => b.works.length > 0)
    .sort((a, b) => b.works.length - a.works.length);

  // Distribute any unassigned works into the smallest active bucket (or create a bucket from their specific idea phrase)
  for (const w of unassigned) {
    if (activeBuckets.length < 3) {
      activeBuckets.push({
        id: `custom_${w.id}`,
        resolveTitle: () => extractSpecificIdeaPhraseFromWork(w),
        resolveTeaser: () => 'One of the standout intellectual bets from your year in research.',
        regex: /.*/,
        works: [w],
      });
    } else {
      const topThree = activeBuckets.slice(0, 3).sort((a, b) => a.works.length - b.works.length);
      topThree[0].works.push(w);
    }
  }

  // If fewer than 3 buckets formed for 4+ works, split the largest bucket so we get 3 distinct ideas
  while (activeBuckets.length < 3 && uniqueWorks.length >= 3) {
    activeBuckets.sort((a, b) => b.works.length - a.works.length);
    const largest = activeBuckets[0];
    if (!largest || largest.works.length < 2) break;
    const splitWork = largest.works.pop()!;
    activeBuckets.push({
      id: `split_${splitWork.id}`,
      resolveTitle: () => extractSpecificIdeaPhraseFromWork(splitWork),
      resolveTeaser: () => 'One of the standout intellectual bets from your year in research.',
      regex: /.*/,
      works: [splitWork],
    });
  }

  return activeBuckets
    .sort((a, b) => b.works.length - a.works.length)
    .slice(0, 3)
    .map((bucket) => {
      const bWorks = bucket.works;
      const title =
        bWorks.length >= 2
          ? bucket.resolveTitle(bWorks)
          : extractSpecificIdeaPhraseFromWork(bWorks[0]);
      const description = bucket.resolveTeaser(bWorks);

      return {
        title,
        description,
        workIds: bWorks.map((w) => w.id),
      };
    });
}

export function buildDeterministicCandidates(
  dataset: NormalizedDataset,
  bundle: ComputedMetricsBundle
): Candidate[] {
  const { targetYear: Y, isCurrentYear, works } = dataset;
  const workById = new Map<string, Work>(works.map((w) => [w.id, w]));
  const allEvidences = [...dataset.evidences, ...bundle.evidencesGenerated];
  const candidates: Candidate[] = [];

  // Count unique coauthors in Y (excluding the researcher themselves, deduplicating "M Liu" and "Mingjie Liu" by initial+surname)
  const researcherLast =
    dataset.researcher.name.toLowerCase().trim().split(/\s+/).pop() || '';
  const coauthorsInYSet = new Set<string>();
  for (const w of bundle.publishedWorksInY) {
    for (const a of w.authors.slice(0, 15)) {
      const parts = a.toLowerCase().replace(/[^a-z\s-]/g, ' ').trim().split(/\s+/).filter(Boolean);
      const last = parts[parts.length - 1] || '';
      const firstInit = parts[0]?.[0] || '';
      if (last && last !== researcherLast && last.length >= 2) {
        coauthorsInYSet.add(`${firstInit}_${last}`);
      }
    }
  }
  const coauthorsInYCount = coauthorsInYSet.size;
  const countriesReachedCount = bundle.countryStats.length;

  // 1. Year Overview — Punchy, sassy opener that never reports Google Scholar stats!
  if (bundle.citationLinksCountY > 0 || bundle.publishedWorksInY.length > 0) {
    const overviewWorkIds = [
      ...new Set([
        ...bundle.publishedWorksInY.map((w) => w.id),
        ...bundle.qualifyingEdgesInY.map((e) => e.citedWorkId),
      ]),
    ];

    const pubCount = bundle.publishedWorksInY.length;
    let headline = '';
    let conciseBody = '';

    const questionCount = bundle.publishedWorksInY.filter((w) => w.title.includes('?')).length;
    const contrarianCount = bundle.publishedWorksInY.filter((w) =>
      /\b(challenge|rethinking|beyond|hurts|false sense|illusion|myth|broken|wrong|vibe)\b/i.test(
        `${w.title} ${w.abstract || ''}`
      )
    ).length;

    const sampleNewHook =
      bundle.publishedWorksInY.length > 0
        ? extractShortPaperHook(bundle.publishedWorksInY[0].title)
        : '';

    if (contrarianCount >= 2 && sampleNewHook) {
      headline = `From "${sampleNewHook}" to bold new bets, you spent ${Y} challenging AI's favorite assumptions.`;
      conciseBody =
        countriesReachedCount >= 2
          ? `And labs across ${countriesReachedCount} countries couldn't stop talking about it.`
          : `Flip through the unexpected places your ideas landed this year.`;
    } else if (questionCount >= 2) {
      headline = `In ${Y}, you kept asking the questions nobody else in the room wanted to answer.`;
      conciseBody =
        countriesReachedCount >= 2
          ? `Researchers across ${countriesReachedCount} countries tuned in for the answers.`
          : `Here are the plot twists and obsessions that defined your year.`;
    } else if (countriesReachedCount >= 10) {
      headline = `Your ideas quietly went on a ${countriesReachedCount}-country world tour in ${Y}.`;
      conciseBody = `From unexpected crossovers to secret obsessions, here is what your research actually did when you weren't looking.`;
    } else if (pubCount > 0) {
      headline = `From "${sampleNewHook}" to unexpected plot twists, ${Y} was anything but ordinary.`;
      conciseBody =
        countriesReachedCount >= 2
          ? `Sparking new research across ${countriesReachedCount} countries along the way.`
          : `Tap any card to flip it and inspect the papers behind the story.`;
    } else {
      headline =
        countriesReachedCount >= 2
          ? `Your back catalog went on a ${countriesReachedCount}-country tour in ${Y}.`
          : `Your ideas took on a life of their own in ${Y}.`;
      conciseBody = `Flip any card to see who built on your work and where it travelled.`;
    }

    const overviewMetricIds = [
      'metric_citation_links_y',
      'metric_distinct_citing_papers_y',
      'metric_publications_in_y',
    ];

    candidates.push({
      id: 'cand_det_year_overview',
      kind: 'year_overview',
      layout: 'hero_number',
      eyebrow: isCurrentYear ? `${Y} · THE VIBE CHECK` : `${Y} · RESEARCH WRAPPED`,
      headline,
      conciseBody,
      claimType: 'deterministic_metric',
      referencedWorkIds:
        overviewWorkIds.length > 0 ? overviewWorkIds : works.slice(0, 2).map((w) => w.id),
      referencedMetricIds: overviewMetricIds,
      referencedEvidenceIds: [],
      exactQuoteUsed: null,
      highlightStat:
        countriesReachedCount >= 2
          ? {
              value: `${countriesReachedCount} Countries`,
              label: `Global Footprint in ${Y}`,
              sublabel:
                coauthorsInYCount > 1
                  ? `Alongside ${coauthorsInYCount} collaborators`
                  : `Flip any card for the receipts`,
            }
          : {
              value: String(Y),
              label: 'Research Unwrapped',
              sublabel: 'Flip any card for the receipts',
            },
      visualData: {
        // Preserved for programmatic backward-compatibility tests, never shown as citation counts on the card front
        citationLinks: bundle.citationLinksCountY,
        distinctCitingPapers: bundle.distinctCitingPapersCountY,
        newPublications: pubCount,
        selfCitations: bundle.selfCitationLinksCountY,
        coauthorsCount: coauthorsInYCount,
        countriesCount: countriesReachedCount,
        yearlyPubSeries: bundle.yearlyPubSeries,
        topInstitutions: bundle.topExternalInstitutions.slice(0, 6),
      },
      methodologyNote: `Synthesizes your ${Y} research footprint, collaborations, and global reach.`,
      eligibility: {
        eligible: true,
        rationale: 'Profile has qualifying publications or research impact in the selected year.',
      },
      scores: {
        evidenceStrength: 1.0,
        relevanceToYear: 1.0,
        distinctiveness: 0.95,
        total: 0.99,
      },
      source: 'deterministic',
    });
  }

  // Helper to populate rich dossier & 2026 citing studies for Touchstone / Sleeper / New Release spreads
  const buildSpotlightVisualData = (
    work: Work,
    stat?: { citationsInY: number; citingWorkIdsInY: string[] } | null
  ): Record<string, unknown> => {
    const citingIds = stat?.citingWorkIdsInY || [];
    const seenTitle = new Set<string>();
    const allCitingWorksInY: Array<{
      title: string;
      url: string;
      venue: string | null;
      institution: string | null;
      country: string | null;
      topic: string | null;
    }> = [];
    for (const cid of citingIds) {
      const cw = workById.get(cid);
      if (!cw || !cw.title) continue;
      const key = cw.title.trim().toLowerCase();
      if (seenTitle.has(key)) continue;
      seenTitle.add(key);
      const inst = cw.authorInstitutions?.[0] || null;
      const country = cw.authorCountries?.[0] || null;
      const topic = cw.topics.find((t) => !isGenericDisciplineName(t)) || cw.topics[0] || null;
      allCitingWorksInY.push({
        title: cw.title,
        url: cw.sourceLinks[0]?.url || dataset.researcher.canonicalUrl,
        venue: cw.venue ? cleanVenueLabel(cw.venue, '') || null : null,
        institution: inst,
        country,
        topic,
      });
    }
    allCitingWorksInY.sort(
      (a, b) =>
        (b.institution ? 2 : 0) +
        (b.venue ? 1 : 0) -
        ((a.institution ? 2 : 0) + (a.venue ? 1 : 0))
    );

    const seriesMap = new Map<number, number>();
    let minKeyYr = Y;
    for (const [yrStr, cnt] of Object.entries(work.annualCountsByYear || {})) {
      const yr = Number(yrStr);
      if (Number.isFinite(yr) && yr <= Y && yr >= (work.publicationYear || 1990)) {
        seriesMap.set(yr, Math.max(seriesMap.get(yr) || 0, Number(cnt || 0)));
        if (yr < minKeyYr) minKeyYr = yr;
      }
    }
    const citesInY = stat?.citationsInY ?? allCitingWorksInY.length;
    if (citesInY > 0) {
      seriesMap.set(Y, Math.max(seriesMap.get(Y) || 0, citesInY));
    }
    const startYr =
      seriesMap.size > 0
        ? (work.publicationYear ?? minKeyYr)
        : Y;
    const annualSeries: Array<{ year: number; count: number }> = [];
    if (seriesMap.size > 0) {
      for (let yr = startYr; yr <= Y; yr++) {
        annualSeries.push({ year: yr, count: seriesMap.get(yr) ?? 0 });
      }
    }

    const coauthors = (work.authors || [])
      .filter((a) => {
        const last = a.toLowerCase().trim().split(/\s+/).pop() || '';
        return Boolean(last && last !== researcherLast);
      })
      .slice(0, 8);

    // Compute Google-Scholar-impossible reach & velocity telemetry for this paper
    const countryCounts = new Map<string, number>();
    const topicCounts = new Map<string, number>();
    const instSet = new Set<string>();
    for (const cw of allCitingWorksInY) {
      if (cw.country) countryCounts.set(cw.country, (countryCounts.get(cw.country) || 0) + 1);
      if (cw.topic && !isGenericDisciplineName(cw.topic)) {
        topicCounts.set(cw.topic, (topicCounts.get(cw.topic) || 0) + 1);
      }
      if (cw.institution) instSet.add(cw.institution.toLowerCase());
    }
    const citingCountries = [...countryCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 12)
      .map(([country, count]) => ({ country, count }));
    const citingTopics = [...topicCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([topic, count]) => ({ topic, count }));

    const lifetimeVal =
      typeof work.lifetimeCitations === 'number' && work.lifetimeCitations > 0
        ? work.lifetimeCitations
        : null;
    const shareOfAllCitationsY =
      bundle.citationLinksCountY > 0
        ? Math.min(100, Math.round((citesInY / bundle.citationLinksCountY) * 100))
        : null;
    const shareOfLifetimeInY =
      lifetimeVal && lifetimeVal >= citesInY
        ? Math.min(100, Math.round((citesInY / lifetimeVal) * 100))
        : null;

    return {
      paperTitle: work.title,
      paperUrl: work.sourceLinks[0]?.url || dataset.researcher.canonicalUrl,
      publicationYear: work.publicationYear,
      venue: work.venue ? cleanVenueLabel(work.venue, '') || null : null,
      coauthors,
      citationsInY: citesInY,
      lifetimeCitations: lifetimeVal,
      shareOfAllCitationsY,
      shareOfLifetimeInY,
      citingCountries,
      citingTopics,
      citingInstitutionsCount: instSet.size,
      annualSeries,
      allCitingWorksInY: allCitingWorksInY.slice(0, 40),
      sampleCitingTitle: allCitingWorksInY[0]?.title || null,
      sampleCitingUrl: allCitingWorksInY[0]?.url || null,
      abstractExcerpt: extractFirstInsightSentence(work.abstract) || null,
    };
  };

  // 2. Touchstone Paper (`biggest_hit`) — Global Reach & Momentum Lens on the researcher's #1 paper in Y
  if (bundle.biggestHit && bundle.biggestHit.citationsInY >= 2) {
    const hit = bundle.biggestHit;
    const pubYear = hit.work.publicationYear || Y;
    const spotlightVd = buildSpotlightVisualData(hit.work, hit);
    const shareAll = Number(spotlightVd.shareOfAllCitationsY || 0);
    const shareLife = Number(spotlightVd.shareOfLifetimeInY || 0);
    const countriesArr = (spotlightVd.citingCountries as Array<{ country: string; count: number }>) || [];
    const countriesCount = countriesArr.length;
    const headline =
      shareLife >= 40 && countriesCount >= 2
        ? `${shareLife}% of "${extractShortPaperHook(hit.work.title)}"’s lifetime impact arrived in ${Y} — across ${countriesCount} countries.`
        : shareAll >= 20
          ? `"${extractShortPaperHook(hit.work.title)}" carried ${shareAll}% of your entire ${Y} citation footprint.`
          : countriesCount >= 2
            ? `"${extractShortPaperHook(hit.work.title)}" reached labs across ${countriesCount} countries in ${Y}.`
            : `"${hit.work.title}" anchored your ${Y} citation map.`;
    const conciseBody =
      countriesCount >= 2
        ? `Filter by country or sector below to see where your ${pubYear} paper traveled in ${Y}.`
        : `Explore the outside labs and venues building on your ${pubYear} work in ${Y}.`;

    candidates.push({
      id: `cand_det_biggest_hit_${hit.work.id}`,
      kind: 'biggest_hit',
      layout: 'paper_spotlight',
      eyebrow: `${Y} · TOUCHSTONE REACH`,
      headline,
      conciseBody,
      claimType: 'deterministic_metric',
      referencedWorkIds: [hit.work.id, ...hit.citingWorkIdsInY.slice(0, 8)],
      referencedMetricIds: [`metric_biggest_hit_${hit.work.id}`],
      referencedEvidenceIds: [`ev_count_hit_${hit.work.id}`],
      exactQuoteUsed: null,
      highlightStat: {
        value: shareAll >= 15 ? `${shareAll}%` : `${countriesCount || hit.citationsInY}`,
        label: shareAll >= 15 ? `Share of ${Y} Impact` : countriesCount >= 2 ? 'Countries Reached' : 'Signature Work',
        sublabel: `${hit.citationsInY} citing studies in ${Y}`,
      },
      visualData: spotlightVd,
      methodologyNote: `Analyzes the geographic reach, momentum velocity, and share of ${Y} citations concentrated on your top-cited study.`,
      eligibility: {
        eligible: true,
        rationale: `Anchored multiple new studies published in ${Y}.`,
      },
      scores: {
        evidenceStrength: 0.9,
        relevanceToYear: 0.88,
        distinctiveness: 0.82,
        total: 0.86,
      },
      source: 'deterministic',
    });
  }

  // 3. Sleeper Hit — Celebrates multi-year resurgence
  if (bundle.sleeperHitCandidate) {
    const sl = bundle.sleeperHitCandidate;
    const w = sl.stat.work;
    const pubYear = w.publicationYear || Y - 5;
    const spanYears = Math.max(4, Y - pubYear);
    candidates.push({
      id: `cand_det_sleeper_${w.id}`,
      kind: 'sleeper_hit',
      layout: 'paper_spotlight',
      eyebrow: `${Y} · THE SLEEPER HIT`,
      headline: `Your ${pubYear} paper woke up ${spanYears} years later.`,
      conciseBody: `${sl.stat.citationsInY} ${Y} citations after averaging ${sl.quietYearsAvg}/yr in ${Y - 2}–${Y - 1}.`,
      claimType: 'deterministic_metric',
      referencedWorkIds: [w.id, ...sl.stat.citingWorkIdsInY.slice(0, 8)],
      referencedMetricIds: [`metric_sleeper_${w.id}`],
      referencedEvidenceIds: [],
      exactQuoteUsed: null,
      highlightStat: {
        value: `${spanYears} Years`,
        label: `${pubYear} → ${Y} Resurgence`,
        sublabel: cleanVenueLabel(w.venue, `Published in ${pubYear}`),
      },
      visualData: {
        ...buildSpotlightVisualData(w, sl.stat),
        spanYears,
      },
      methodologyNote: `Identifies an earlier publication (at least 4 years old) that experienced a renewed wave of adoption in ${Y} after quieter preceding years.`,
      eligibility: {
        eligible: true,
        rationale: `Older work (${pubYear}) saw a multi-year resurgence in ${Y}.`,
      },
      scores: {
        evidenceStrength: 0.94,
        relevanceToYear: 0.93,
        distinctiveness: 0.94,
        total: 0.937,
      },
      source: 'deterministic',
    });
  }

  // Helper: build a mathematically & semantically validated 3-option Pop Quiz for Deep Cut, Breakout, or Evergreen
  const buildTrajectoryQuiz = (
    kind: 'deep_cut' | 'breakout' | 'evergreen',
    targetWork: Work,
    meta: { ageYears?: number; surgeRatio?: number; consecutiveYears?: number } = {}
  ): Candidate['interactiveQuiz'] => {
    const targetStat = bundle.paperStatsByWorkId.get(targetWork.id);
    const pool = [...bundle.paperStatsByWorkId.values()].map((s) => ({
      id: s.work.id,
      title: s.work.title,
      publicationYear: s.work.publicationYear,
      citationsInY: s.citationsInY,
      lifetimeCitations: s.work.lifetimeCitations || 0,
      annualCountsByYear: s.work.annualCountsByYear,
    }));
    return buildValidatedTrajectoryQuiz({
      kind,
      target: {
        id: targetWork.id,
        title: targetWork.title,
        publicationYear: targetWork.publicationYear,
        citationsInY: targetStat?.citationsInY ?? 0,
        lifetimeCitations: targetWork.lifetimeCitations || 0,
        annualCountsByYear: targetWork.annualCountsByYear,
      },
      pool,
      targetYear: Y,
      meta,
    });
  };

  // 3a-1. Breakout — Celebrates a verified year-over-year citation surge
  if (bundle.breakoutCandidate) {
    const br = bundle.breakoutCandidate;
    const w = br.work;
    const pubYear = w.publicationYear || Y - 1;
    const prevCites = Math.max(1, br.citationsInPrevYear ?? 1);
    const compCitesY =
      typeof w.annualCountsByYear?.[Y] === 'number' && w.annualCountsByYear[Y] > 0
        ? w.annualCountsByYear[Y]
        : br.citationsInY;
    const surgeRatio = compCitesY / prevCites;
    const absGain = br.absoluteIncrease ?? Math.max(0, compCitesY - prevCites);
    const statBadge = surgeRatio >= 1.5 ? `${surgeRatio.toFixed(1)}× Surge` : `+${absGain} Cites`;
    const breakoutQuiz = !dataset.researcher.isDemo
      ? buildTrajectoryQuiz('breakout', w, { surgeRatio })
      : null;

    candidates.push({
      id: `cand_det_breakout_${w.id}`,
      kind: 'breakout',
      layout: 'paper_spotlight',
      eyebrow: `${Y} · BREAKOUT SURGE`,
      headline: `"${extractShortPaperHook(w.title)}" surged ${surgeRatio.toFixed(1)}× in ${Y}.`,
      conciseBody: `${compCitesY.toLocaleString()} citations in ${Y}, up from ${prevCites.toLocaleString()} in ${Y - 1}.`,
      claimType: 'deterministic_metric',
      referencedWorkIds: [w.id, ...br.citingWorkIdsInY.slice(0, 8)],
      referencedMetricIds: [`metric_breakout_${w.id}`],
      referencedEvidenceIds: [],
      exactQuoteUsed: null,
      highlightStat: {
        value: statBadge,
        label: `${Y - 1} → ${Y} Surge`,
        sublabel: `${prevCites.toLocaleString()} → ${compCitesY.toLocaleString()} citations`,
      },
      visualData: {
        ...buildSpotlightVisualData(w, br),
        previousYearCitations: prevCites,
        surgeRatio: Number(surgeRatio.toFixed(2)),
        trajectoryQuiz: breakoutQuiz,
      },
      methodologyNote: `Identifies the paper with the sharpest verified citation jump from ${Y - 1} to ${Y}.`,
      eligibility: {
        eligible: true,
        rationale: `Surged from ${prevCites} citations in ${Y - 1} to ${compCitesY} in ${Y}.`,
      },
      scores: {
        evidenceStrength: 0.95,
        relevanceToYear: 0.95,
        distinctiveness: 0.94,
        total: 0.945,
      },
      source: 'deterministic',
    });
  }

  // 3a-2. Evergreen — Celebrates a perennial classic with an unbroken multi-year streak
  if (bundle.evergreenCandidate) {
    const ev = bundle.evergreenCandidate;
    const w = ev.work;
    const stat = bundle.paperStatsByWorkId.get(w.id) || null;
    const pubYear = w.publicationYear || Y - ev.consecutiveYears + 1;
    const citingIds = stat ? stat.citingWorkIdsInY.slice(0, 8) : [];
    const evergreenQuiz = !dataset.researcher.isDemo
      ? buildTrajectoryQuiz('evergreen', w, { consecutiveYears: ev.consecutiveYears })
      : null;

    candidates.push({
      id: `cand_det_evergreen_${w.id}`,
      kind: 'evergreen',
      layout: 'paper_spotlight',
      eyebrow: `${Y} · EVERGREEN CLASSIC`,
      headline: `"${extractShortPaperHook(w.title)}" has held steady for ${ev.consecutiveYears} straight years.`,
      conciseBody: `Cited every year from ${Y - ev.consecutiveYears + 1} through ${Y}.`,
      claimType: 'deterministic_metric',
      referencedWorkIds: [w.id, ...citingIds],
      referencedMetricIds: [`metric_evergreen_${w.id}`],
      referencedEvidenceIds: [],
      exactQuoteUsed: null,
      highlightStat: {
        value: `${ev.consecutiveYears} Straight Yrs`,
        label: `${Y - ev.consecutiveYears + 1}–${Y} Streak`,
        sublabel: cleanVenueLabel(w.venue, `Published in ${pubYear}`),
      },
      visualData: {
        ...buildSpotlightVisualData(w, stat),
        consecutiveYears: ev.consecutiveYears,
        trajectoryQuiz: evergreenQuiz,
      },
      methodologyNote: `Identifies a durable paper with an unbroken multi-year citation streak running through ${Y}.`,
      eligibility: {
        eligible: true,
        rationale: `Maintained ${ev.consecutiveYears} consecutive cited years through ${Y}.`,
      },
      scores: {
        evidenceStrength: 0.94,
        relevanceToYear: 0.92,
        distinctiveness: 0.93,
        total: 0.933,
      },
      source: 'deterministic',
    });
  }

  // 3b. Archive / Back Catalog (`back_catalog`) — Publication-Year Cohort Breakdown (>= 3 cited years)
  if (
    bundle.backCatalogStat &&
    bundle.backCatalogStat.distinctCitedYearsCount >= 3 &&
    !dataset.researcher.isDemo
  ) {
    const bc = bundle.backCatalogStat;
    const cutoffYr = Y - 5;
    const cohortMap = new Map<
      number,
      { pubYear: number; count: number; isArchive: boolean; papers: Map<string, { title: string; url: string; citationsInY: number; venue: string | null }> }
    >();
    const citedAges: number[] = [];

    for (const edge of bundle.qualifyingEdgesInY) {
      const cited = workById.get(edge.citedWorkId);
      if (!cited || !cited.publicationYear) continue;
      const py = cited.publicationYear;
      citedAges.push(Math.max(0, Y - py));
      let bucket = cohortMap.get(py);
      if (!bucket) {
        bucket = { pubYear: py, count: 0, isArchive: py <= cutoffYr, papers: new Map() };
        cohortMap.set(py, bucket);
      }
      bucket.count += 1;
      const pEntry = bucket.papers.get(cited.id) || {
        title: cited.title,
        url: cited.sourceLinks[0]?.url || dataset.researcher.canonicalUrl,
        citationsInY: 0,
        venue: cited.venue ? cleanVenueLabel(cited.venue, '') || null : null,
      };
      pEntry.citationsInY += 1;
      bucket.papers.set(cited.id, pEntry);
    }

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

    if (cohortSeries.length >= 3) {
      const archiveCopy = buildArchiveSpreadCopy({
        targetYear: Y,
        cutoffYear: cutoffYr,
        sharePercent: bc.sharePercent,
        oldLinksCount: bc.oldLinksCount,
        totalLinksCount: bc.totalLinksCount,
        distinctCitedYearsCount: cohortSeries.length,
        medianCitedAgeYears,
      });

      const primaryAnchorStats = [...bundle.paperStatsByWorkId.values()]
        .filter((st) => {
          if (st.work.publicationYear === null || st.citationsInY <= 0) return false;
          return archiveCopy.anchorMode === 'back_catalog'
            ? st.work.publicationYear <= cutoffYr
            : st.work.publicationYear > cutoffYr;
        })
        .sort((a, b) => b.citationsInY - a.citationsInY);

      const fallbackAnchorStats =
        primaryAnchorStats.length > 0
          ? primaryAnchorStats
          : [...bundle.paperStatsByWorkId.values()]
              .filter((st) => st.work.publicationYear !== null && st.citationsInY > 0)
              .sort((a, b) => b.citationsInY - a.citationsInY);

      const topArchiveAnchors = fallbackAnchorStats.slice(0, 12).map((st) => ({
        title: st.work.title,
        url: st.work.sourceLinks[0]?.url || dataset.researcher.canonicalUrl,
        publicationYear: st.work.publicationYear,
        venue: st.work.venue ? cleanVenueLabel(st.work.venue, '') || null : null,
        citationsInY: st.citationsInY,
        sharePercent: Math.round((st.citationsInY / Math.max(1, bc.totalLinksCount)) * 100),
      }));

      const referencedWorkIds = fallbackAnchorStats
        .slice(0, 10)
        .map((st) => st.work.id);

      candidates.push({
        id: 'cand_det_back_catalog',
        kind: 'back_catalog',
        layout: 'paper_spotlight',
        eyebrow: archiveCopy.eyebrow,
        headline: archiveCopy.headline,
        conciseBody: archiveCopy.conciseBody,
        claimType: 'deterministic_metric',
        referencedWorkIds:
          referencedWorkIds.length > 0 ? referencedWorkIds : bc.citedWorkIds.slice(0, 10),
        referencedMetricIds: ['metric_back_catalog_share'],
        referencedEvidenceIds: [],
        exactQuoteUsed: null,
        highlightStat: archiveCopy.highlightStat,
        visualData: {
          sharePercent: bc.sharePercent,
          oldLinksCount: bc.oldLinksCount,
          totalLinksCount: bc.totalLinksCount,
          cutoffYear: cutoffYr,
          medianCitedAgeYears,
          distinctCitedYearsCount: cohortSeries.length,
          anchorMode: archiveCopy.anchorMode,
          regime: archiveCopy.regime,
          cohortSeries,
          topArchiveAnchors,
        },
        methodologyNote: archiveCopy.methodologyNote,
        eligibility: {
          eligible: true,
          rationale: archiveCopy.rationale,
        },
        scores: {
          evidenceStrength: 0.88,
          relevanceToYear: 0.85,
          distinctiveness: 0.84,
          total: 0.855,
        },
        source: 'deterministic',
      });
    }
  }

  // 3c. On Your Desk (`on_your_desk`) — Outgoing Top Outside Influence, Recurring Touchstones & Mutual Admiration
  if (bundle.onYourDeskStat && !dataset.researcher.isDemo) {
    const oyd = bundle.onYourDeskStat;
    const papersLbl = oyd.theirCitedWorksCount === 1 ? 'paper' : 'papers';
    const studiesLbl = oyd.yourPapersCitingTopCount === 1 ? 'study' : 'studies';
    candidates.push({
      id: 'cand_det_on_your_desk',
      kind: 'on_your_desk',
      layout: 'comparison',
      eyebrow: `${Y} · ON YOUR DESK`,
      headline: oyd.topAuthorIsMutual
        ? `${oyd.topAuthorName} — mutual citation in ${Y}.`
        : `You kept returning to ${oyd.topAuthorName} in ${Y}.`,
      conciseBody: `Cited ${oyd.theirCitedWorksCount} of their ${papersLbl} across ${oyd.yourPapersCitingTopCount} of your ${Y} ${studiesLbl}.`,
      claimType: 'deterministic_metric',
      referencedWorkIds: [...new Set(oyd.bipartiteLinks.map((l) => l.citingId))].slice(0, 10),
      referencedMetricIds: ['metric_on_your_desk_top_author'],
      referencedEvidenceIds: [],
      exactQuoteUsed: null,
      highlightStat: {
        value: oyd.topAuthorName,
        label: oyd.topAuthorIsMutual ? 'Mutual Influence' : 'Most-Cited Outside Author',
        sublabel: `${oyd.theirCitedWorksCount} ${papersLbl} across ${oyd.yourPapersCitingTopCount} ${studiesLbl}`,
      },
      visualData: {
        topAuthorName: oyd.topAuthorName,
        topAuthorInstitution: oyd.topAuthorInstitution,
        topAuthorCountry: oyd.topAuthorCountry,
        topAuthorIsMutual: oyd.topAuthorIsMutual,
        yourPapersCitingTopCount: oyd.yourPapersCitingTopCount,
        theirCitedWorksCount: oyd.theirCitedWorksCount,
        totalLinksToTopCount: oyd.totalLinksToTopCount,
        bipartiteLinks: oyd.bipartiteLinks,
        mutualAuthors: oyd.mutualAuthors,
        recurringPapers: oyd.recurringPapers,
        runnerUpAuthors: oyd.runnerUpAuthors,
        sourceWorksMatchedCount: oyd.sourceWorksMatchedCount,
        totalOutgoingLinks: oyd.totalOutgoingLinks,
        selfCitationLinksCount: oyd.selfCitationLinksCount,
        selfCitationPercent: oyd.selfCitationPercent,
      },
      methodologyNote: `Analyzes outgoing references across your ${Y} publications (excluding yourself, past co-authors, mega-consortia >12 authors, and >25k-citation boilerplate classics when ranking personal influences) and cross-checks against incoming ${Y} citations for mutual dialogue.`,
      eligibility: {
        eligible: true,
        rationale: `Cited ${oyd.topAuthorName} (${oyd.theirCitedWorksCount} works across ${oyd.yourPapersCitingTopCount} ${Y} papers)${oyd.mutualAuthors.length > 0 ? ` with ${oyd.mutualAuthors.length} mutual citation(s)` : ''}.`,
      },
      scores: {
        evidenceStrength: 0.9,
        relevanceToYear: 0.92,
        distinctiveness: 0.9,
        total: 0.905,
      },
      source: 'deterministic',
    });
  }

  // 3d. Standing on Shoulders (`standing_on_shoulders`) — Outgoing Citation Age, Oldest Reference, Rarest Find & Reading Diet
  if (bundle.standingOnShouldersStat && !dataset.researcher.isDemo) {
    const sos = bundle.standingOnShouldersStat;
    const medianShort =
      sos.medianRefAgeYears <= 0
        ? '< 1 yr'
        : `${sos.medianRefAgeYears} ${sos.medianRefAgeYears === 1 ? 'yr' : 'yrs'}`;
    const headline =
      sos.fresh2YrSharePercent >= 50
        ? `${sos.fresh2YrSharePercent}% of your ${Y} references were published in ${Y - 2}–${Y}.`
        : sos.medianRefAgeYears >= 7
          ? `Median reference age: ${sos.medianRefAgeYears} years — built on lasting foundations.`
          : `Your ${Y} bibliography spanned ${sos.earliestRefYear}–${sos.latestRefYear}.`;

    candidates.push({
      id: 'cand_det_standing_on_shoulders',
      kind: 'standing_on_shoulders',
      layout: 'comparison',
      eyebrow: `${Y} · STANDING ON SHOULDERS`,
      headline,
      conciseBody: `${sos.totalOutgoingLinks.toLocaleString()} outgoing references across ${sos.sourceWorksMatchedCount} ${Y} ${sos.sourceWorksMatchedCount === 1 ? 'paper' : 'papers'} (median age: ${medianShort}).`,
      claimType: 'deterministic_metric',
      referencedWorkIds: bundle.publishedWorksInY.map((w) => w.id).slice(0, 10),
      referencedMetricIds: ['metric_outgoing_median_age'],
      referencedEvidenceIds: [],
      exactQuoteUsed: null,
      highlightStat: {
        value: medianShort,
        label: 'Median Reference Age',
        sublabel: `${sos.totalOutgoingLinks.toLocaleString()} references (${sos.earliestRefYear}–${sos.latestRefYear})`,
      },
      visualData: {
        totalOutgoingLinks: sos.totalOutgoingLinks,
        uniqueReferencesCount: sos.uniqueReferencesCount,
        sourceWorksMatchedCount: sos.sourceWorksMatchedCount,
        distinctRefYearsCount: sos.distinctRefYearsCount,
        cutoffYear: sos.cutoffYear,
        olderSharePercent: sos.olderSharePercent,
        recentSharePercent: sos.recentSharePercent,
        fresh2YrSharePercent: sos.fresh2YrSharePercent,
        olderLinksCount: sos.olderLinksCount,
        recentLinksCount: sos.recentLinksCount,
        medianRefAgeYears: sos.medianRefAgeYears,
        incomingMedianAgeYears: sos.incomingMedianAgeYears,
        earliestRefYear: sos.earliestRefYear,
        latestRefYear: sos.latestRefYear,
        cohortSeries: sos.cohortSeries,
        oldestReference: sos.oldestReference,
        rarestFind: sos.rarestFind,
        biggestBlockbuster: sos.biggestBlockbuster,
        tasteTiers: sos.tasteTiers,
        topVenues: sos.topVenues,
        topFields: sos.topFields,
        homeFieldName: sos.homeFieldName,
      },
      methodologyNote: `Maps every dated reference cited inside your ${Y} papers by publication year, citation rarity, venue, and OpenAlex topic hierarchy.`,
      eligibility: {
        eligible: true,
        rationale: `${sos.totalOutgoingLinks} dated outgoing references across ${sos.distinctRefYearsCount} publication years (${sos.earliestRefYear}–${sos.latestRefYear}).`,
      },
      scores: {
        evidenceStrength: 0.89,
        relevanceToYear: 0.9,
        distinctiveness: 0.89,
        total: 0.895,
      },
      source: 'deterministic',
    });
  }

  // 4. Spotlight New Release (`new_release`) — Retained only for legacy synthetic demo fixtures
  if (dataset.researcher.isDemo && bundle.publishedWorksInY.length === 1) {
    const topNew = bundle.publishedWorksInY[0];
    const statNew = bundle.paperStatsByWorkId.get(topNew.id);
    const absEv = allEvidences.find(
      (e) => e.type === 'publication_abstract' && e.sourceWorkIds.includes(topNew.id)
    );

    const summarySentence =
      extractFirstInsightSentence(topNew.abstract) ||
      `One of your standout new studies published in ${Y}.`;

    candidates.push({
      id: `cand_det_new_release_${topNew.id}`,
      kind: 'new_release',
      layout: 'paper_spotlight',
      eyebrow: `${Y} · SPOTLIGHT STUDY`,
      headline: `Fresh in ${Y}: "${topNew.title}"`,
      conciseBody: summarySentence,
      claimType: 'deterministic_metric',
      referencedWorkIds: [topNew.id, ...(statNew?.citingWorkIdsInY.slice(0, 6) || [])],
      referencedMetricIds: ['metric_publications_in_y'],
      referencedEvidenceIds: absEv ? [absEv.id] : [],
      exactQuoteUsed: null,
      highlightStat: {
        value: String(Y),
        label: cleanVenueLabel(topNew.venue, 'New Release'),
        sublabel: topNew.authors.slice(0, 3).join(', '),
      },
      visualData: {
        ...buildSpotlightVisualData(topNew, statNew || null),
        authors: topNew.authors,
        hasAbstract: Boolean(topNew.abstract),
      },
      methodologyNote: `Spotlights a flagship study you published in ${Y}.`,
      eligibility: {
        eligible: true,
        rationale: `Researcher published "${topNew.title}" in ${Y}.`,
      },
      scores: {
        evidenceStrength: 0.72,
        relevanceToYear: 0.75,
        distinctiveness: 0.7,
        total: 0.72,
      },
      source: 'deterministic',
    });
  }

  // 5. Co-Author Reunion / Y-Anchored Collaboration Timeline
  const mixForY = bundle.yearlyCollabMix.find((m) => m.year === Y);
  const newCountY = mixForY?.firstTimeCount ?? bundle.newCollaborators.length;
  const returningCountY = mixForY?.returningCount ?? 0;
  const totalActiveInY = newCountY + returningCountY;

  if (bundle.reunionCollaborators.length > 0) {
    const rev = bundle.reunionCollaborators[0];
    const lastYr = rev.earlierYears[rev.earlierYears.length - 1];
    const earlierPaper = rev.earlierPapers?.[0] || null;
    const reunionWorkIds = [
      ...rev.papersInY.map((p) => p.id),
      ...(earlierPaper ? [earlierPaper.id] : []),
    ];
    candidates.push({
      id: `cand_det_reunion_${rev.normalizedLast}`,
      kind: 'reunion',
      layout: 'paper_spotlight',
      eyebrow: `${Y} · COLLABORATION TIMELINE`,
      headline: `After ${rev.gapYears} years, you and ${rev.displayName} got the band back together.`,
      conciseBody: earlierPaper
        ? `From "${extractShortPaperHook(earlierPaper.title)}" (${lastYr}) to a fresh ${Y} collaboration.`
        : `Your first joint paper together since ${lastYr}.`,
      claimType: 'deterministic_metric',
      referencedWorkIds: reunionWorkIds,
      referencedMetricIds: ['metric_reunion_gap_years'],
      referencedEvidenceIds: [`ev_reunion_${rev.normalizedLast}`],
      exactQuoteUsed: null,
      highlightStat: {
        value: `${rev.gapYears} Years`,
        label: `${lastYr} → ${Y} Reunion`,
        sublabel: `With ${rev.displayName}`,
      },
      visualData: {
        coauthor: rev.displayName,
        previousYear: lastYr,
        targetYear: Y,
        gapYears: rev.gapYears,
        paperTitle: rev.papersInY[0].title,
        paperUrl: rev.papersInY[0].sourceLinks[0]?.url || dataset.researcher.canonicalUrl,
        earlierPaperTitle: earlierPaper?.title || null,
        earlierPaperUrl: earlierPaper?.sourceLinks[0]?.url || dataset.researcher.canonicalUrl,
        reunionYears: [...new Set([...rev.earlierYears, Y])].sort((a, b) => a - b),
        careerCoauthorTimelines: bundle.careerCoauthorTimelines,
        activeYearTimelines: bundle.activeYearTimelines,
        yearlyCollabMix: bundle.yearlyCollabMix,
        newCollaboratorChips: bundle.newCollaboratorChips,
        newCount: newCountY,
        returningCount: returningCountY,
        totalActiveInY,
      },
      methodologyNote: `Identified a multi-year interval (${lastYr} to ${Y}) between joint publications with ${rev.displayName}, alongside your full ${Y} collaborator timeline.`,
      eligibility: {
        eligible: true,
        rationale: `Multi-year gap (${rev.gapYears} years) since ${lastYr} joint work.`,
      },
      scores: {
        evidenceStrength: 0.97,
        relevanceToYear: 0.97,
        distinctiveness: 0.98,
        total: 0.974,
      },
      source: 'deterministic',
    });
  } else if (bundle.activeYearTimelines.length >= 2 && !dataset.researcher.isDemo) {
    // 5a. Y-Anchored Collaboration Timeline (streaks, comebacks, and first-time Y co-authors — strictly anchored to Y!)
    const comeback = bundle.activeYearTimelines.find((c) => (c.gapYears || 0) >= 2) || null;
    const topStreak =
      [...bundle.activeYearTimelines]
        .filter((c) => (c.streakYears || 0) >= 3)
        .sort((a, b) => (b.streakYears || 0) - (a.streakYears || 0) || b.totalPapers - a.totalPapers)[0] ||
      null;

    const headline =
      newCountY > 0 && returningCountY > 0
        ? `${newCountY} new co-author${newCountY === 1 ? '' : 's'} joined ${returningCountY} returning partner${returningCountY === 1 ? '' : 's'} in ${Y}.`
        : newCountY > 0
          ? `You welcomed ${newCountY} first-time co-author${newCountY === 1 ? '' : 's'} into your orbit in ${Y}.`
          : `${returningCountY} returning partner${returningCountY === 1 ? '' : 's'} powered your ${Y} publications.`;

    let conciseBody = `${totalActiveInY} active collaborators across your ${Y} publications.`;
    if (comeback && topStreak && comeback.name !== topStreak.name) {
      conciseBody = `Featuring a ${comeback.gapYears}-year comeback with ${comeback.name} and a ${topStreak.streakYears}-year active streak with ${topStreak.name}.`;
    } else if (topStreak) {
      conciseBody = `Anchored by a ${topStreak.streakYears}-year active streak with ${topStreak.name} alongside ${newCountY} first-time ${Y} collaborators.`;
    } else if (comeback) {
      conciseBody = `Featuring a ${comeback.gapYears}-year comeback with ${comeback.name} alongside ${newCountY} first-time ${Y} collaborators.`;
    }

    const activeWorkIds = [
      ...new Set([
        ...bundle.newCollaborators.flatMap((c) => c.papersInY.map((p) => p.id)),
        ...bundle.publishedWorksInY.map((w) => w.id),
      ]),
    ].slice(0, 8);

    candidates.push({
      id: 'cand_det_year_collab_timeline',
      kind: 'new_collaboration',
      layout: 'theme_group',
      eyebrow: `${Y} · COLLABORATION TIMELINE`,
      headline,
      conciseBody,
      claimType: 'deterministic_metric',
      referencedWorkIds: activeWorkIds,
      referencedMetricIds: ['metric_new_collaborators_y'],
      referencedEvidenceIds: ['ev_coauthor_new'],
      exactQuoteUsed: null,
      highlightStat: {
        value: `${totalActiveInY} Co-Authors`,
        label: `${newCountY} New · ${returningCountY} Returning in ${Y}`,
        sublabel: topStreak
          ? `Longest streak: ${topStreak.name} (${topStreak.streakYears} yrs)`
          : comeback
            ? `Comeback: ${comeback.name} (${comeback.gapYears}-yr gap)`
            : `${Y} Collaboration Map`,
      },
      visualData: {
        targetYear: Y,
        newCount: newCountY,
        returningCount: returningCountY,
        totalActiveInY,
        comeback: comeback
          ? { name: comeback.name, gapYears: comeback.gapYears, years: comeback.years }
          : null,
        longestStreak: topStreak
          ? { name: topStreak.name, streakYears: topStreak.streakYears, years: topStreak.years }
          : null,
        activeYearTimelines: bundle.activeYearTimelines,
        careerCoauthorTimelines: bundle.careerCoauthorTimelines,
        yearlyCollabMix: bundle.yearlyCollabMix,
        newCollaboratorChips: bundle.newCollaboratorChips,
        collaborators: bundle.newCollaborators.slice(0, 6).map((c) => ({
          name: c.displayName,
          paperTitle: c.papersInY[0]?.title || '',
        })),
      },
      methodologyNote: `Computed strictly from disambiguated co-authors active on your ${Y} non-proceedings research papers, comparing full-career history through ${Y}.`,
      eligibility: {
        eligible: true,
        rationale: `${totalActiveInY} active ${Y} co-authors (${newCountY} first-time, ${returningCountY} returning) with annotated timelines.`,
      },
      scores: {
        evidenceStrength: 0.98,
        relevanceToYear: 0.99,
        distinctiveness: 0.98,
        total: 0.982,
      },
      source: 'deterministic',
    });
  }

  // 5b. Active Intellectual Dialogue (Non-coauthor citing multiple distinct works of yours in Y!)
  if (bundle.secretSuperfanStat) {
    const sf = bundle.secretSuperfanStat;
    const wherePhrase = sf.institution
      ? ` at ${sf.institution}`
      : sf.country
        ? ` in ${sf.country}`
        : '';
    candidates.push({
      id: 'cand_det_secret_superfan',
      kind: 'secret_superfan',
      layout: 'paper_spotlight',
      eyebrow: `${Y} · IN DIALOGUE`,
      headline: `${sf.authorName} built on ${sf.distinctCitedWorksCount} of your papers in ${Y}.`,
      conciseBody: `Working independently${wherePhrase}, they referenced ${sf.distinctCitedWorksCount} distinct studies from your archive across ${sf.citingPapersCount} ${Y} ${sf.citingPapersCount === 1 ? 'paper' : 'papers'}.`,
      claimType: 'open_pattern',
      referencedWorkIds: [...sf.citedWorkIds, ...sf.citingWorkIds].slice(0, 8),
      referencedMetricIds: [],
      referencedEvidenceIds: ['ev_secret_superfan'],
      exactQuoteUsed: null,
      highlightStat: null,
      visualData: {
        superfanName: sf.authorName,
        institution: sf.institution,
        country: sf.country,
        distinctCitedCount: sf.distinctCitedWorksCount,
        citingPapersCount: sf.citingPapersCount,
        sampleCitedTitle: workById.get(sf.citedWorkIds[0])?.title || '',
        bipartiteLinks: sf.bipartiteLinks || [],
      },
      methodologyNote: `Scanned ${Y} citing author lists excluding your prior co-authors to identify the independent researcher engaging most broadly with your bibliography.`,
      eligibility: {
        eligible: true,
        rationale: `Independent researcher ${sf.authorName} cited ${sf.distinctCitedWorksCount} distinct works across ${sf.citingPapersCount} study/studies in ${Y}.`,
      },
      scores: {
        evidenceStrength: 0.97,
        relevanceToYear: 0.97,
        distinctiveness: 0.98,
        total: 0.976,
      },
      source: 'deterministic',
    });
  }

  // 5c. Unexpected Room (Surprising institution, prestige journal, or dissertation!)
  if (bundle.unexpectedRoomStat) {
    const ur = bundle.unexpectedRoomStat;
    const shortCited = extractShortPaperHook(ur.citedWork.title);
    const headline =
      ur.kind === 'dissertation'
        ? `Plot twist: "${shortCited}" made it into a ${Y} doctoral dissertation.`
        : ur.kind === 'venue'
          ? `Your work walked right into ${ur.institutionOrVenue} in ${Y}.`
          : `Wait—why were folks at ${ur.institutionOrVenue} reading "${shortCited}"?`;
    candidates.push({
      id: 'cand_det_unexpected_room',
      kind: 'unexpected_room',
      layout: 'comparison',
      eyebrow: `${Y} · WEIRDEST ROOM YOU WALKED INTO`,
      headline,
      conciseBody: `Connected via "${extractShortPaperHook(ur.citingWork.title)}"—flip for the institutional breakdown.`,
      claimType: 'cross_field_connection',
      referencedWorkIds: [ur.citedWork.id, ur.citingWork.id],
      referencedMetricIds: [],
      referencedEvidenceIds: ['ev_unexpected_room'],
      exactQuoteUsed: null,
      highlightStat: null,
      visualData: {
        roomName: ur.institutionOrVenue,
        roomKind: ur.kind,
        roomCategory: ur.category || (ur.kind === 'venue' ? 'FLAGSHIP JOURNAL' : 'UNEXPECTED INSTITUTION'),
        roomLocation: ur.location || null,
        workATitle: ur.citedWork.title,
        workAYear: ur.citedWork.publicationYear || null,
        workAUrl: ur.citedWork.sourceLinks[0]?.url || dataset.researcher.canonicalUrl,
        workBTitle: ur.citingWork.title,
        workBUrl: ur.citingWork.sourceLinks[0]?.url || dataset.researcher.canonicalUrl,
        citingVenue: ur.citingWork.venue || null,
        sightings: ur.sightings || [],
        topInstitutions: ur.topInstitutions.slice(0, 8),
      },
      methodologyNote: `Identified standout citing institutions, venues, and dissertations via OpenAlex authorship and venue metadata.`,
      eligibility: {
        eligible: true,
        rationale: `Researcher work "${ur.citedWork.title}" appeared in ${ur.institutionOrVenue}.`,
      },
      scores: {
        evidenceStrength: 0.96,
        relevanceToYear: 0.96,
        distinctiveness: 0.97,
        total: 0.962,
      },
      source: 'deterministic',
    });
  }

  // 5d. Immortal Deep Cut (Oldest paper still cited in Y — quiz candidate stored on visualData.trajectoryQuiz)
  if (bundle.immortalDeepCutStat && !dataset.researcher.isDemo) {
    const dc = bundle.immortalDeepCutStat;
    const shortOld = extractShortPaperHook(dc.work.title);
    const deepCutQuiz = buildTrajectoryQuiz('deep_cut', dc.work, { ageYears: dc.ageYears });

    candidates.push({
      id: `cand_det_deep_cut_${dc.work.id}`,
      kind: 'deep_cut',
      layout: 'paper_spotlight',
      eyebrow: `${Y} · THE DEEP CUT`,
      headline: `Your ${dc.publicationYear} paper is still being cited ${dc.ageYears} years later.`,
      conciseBody: `${dc.ageYears} years after you wrote "${shortOld}", new ${Y} studies are still building on it.`,
      claimType: 'deterministic_metric',
      referencedWorkIds: [dc.work.id, ...dc.sampleCitingWorks.map((w) => w.id)],
      referencedMetricIds: [],
      referencedEvidenceIds: [`ev_deep_cut_${dc.work.id}`],
      exactQuoteUsed: null,
      highlightStat: null,
      interactiveQuiz: null,
      visualData: {
        publicationYear: dc.publicationYear,
        ageYears: dc.ageYears,
        citationsInY: dc.citationsInY,
        lifetimeCitations: dc.lifetimeCitations,
        venue: dc.venue,
        coauthors: dc.coauthors || [],
        paperTitle: dc.work.title,
        paperUrl: dc.work.sourceLinks[0]?.url || dataset.researcher.canonicalUrl,
        shortTitle: shortOld,
        sampleCitingTitle: dc.sampleCitingWorks[0]?.title || '',
        sampleCitingUrl: dc.sampleCitingWorks[0]?.sourceLinks[0]?.url || dataset.researcher.canonicalUrl,
        allCitingWorksInY: dc.allCitingWorksInY || [],
        otherVintageWorks: dc.otherVintageWorks || [],
        annualSeries: dc.annualSeries || [],
        trajectoryQuiz: deepCutQuiz,
      },
      methodologyNote: `Located the earliest publication on your profile that continued receiving new citations in ${Y}.`,
      eligibility: {
        eligible: true,
        rationale: `${dc.ageYears}-year-old paper (${dc.publicationYear}) still actively cited in ${Y}.`,
      },
      scores: {
        evidenceStrength: 0.96,
        relevanceToYear: 0.96,
        distinctiveness: 0.96,
        total: 0.96,
      },
      source: 'deterministic',
    });
  }

  // 5e. Era Shift ("Then vs. Now")
  if (bundle.eraShiftStat && !dataset.researcher.isDemo) {
    const es = bundle.eraShiftStat;
    const earlyHook = extractShortPaperHook(es.earlyWorks[0].title);
    const recentHook = extractShortPaperHook(es.recentWorks[0].title);
    candidates.push({
      id: 'cand_det_era_shift',
      kind: 'era_shift',
      layout: 'comparison',
      eyebrow: `THEN (${es.earlyYearStart}) VS. NOW (${Y})`,
      headline: `Your research glow-up: from "${earlyHook}" to "${recentHook}."`,
      conciseBody: `Look how far your curiosity has travelled since ${es.earlyYearStart}—flip to compare both eras.`,
      claimType: 'open_pattern',
      referencedWorkIds: [
        ...es.earlyWorks.slice(0, 3).map((w) => w.id),
        ...es.recentWorks.slice(0, 3).map((w) => w.id),
      ],
      referencedMetricIds: [],
      referencedEvidenceIds: ['ev_era_shift'],
      exactQuoteUsed: null,
      highlightStat: null,
      visualData: {
        earlyYearLabel:
          es.earlyYearStart === es.earlyYearEnd
            ? String(es.earlyYearStart)
            : `${es.earlyYearStart}–${es.earlyYearEnd}`,
        recentYearLabel: String(Y),
        earlyTagline: earlyHook,
        recentTagline: recentHook,
        earlySamples: es.earlyWorks.slice(0, 3).map((w) => extractShortPaperHook(w.title)),
        recentSamples: es.recentWorks.slice(0, 3).map((w) => extractShortPaperHook(w.title)),
        earlyWorks: es.earlyWorks.slice(0, 4).map((w) => ({
          title: w.title,
          year: w.publicationYear,
          venue: w.venue ? cleanVenueLabel(w.venue, '') || null : null,
          url: w.sourceLinks[0]?.url || dataset.researcher.canonicalUrl,
        })),
        recentWorks: es.recentWorks.slice(0, 4).map((w) => ({
          title: w.title,
          year: w.publicationYear,
          venue: w.venue ? cleanVenueLabel(w.venue, '') || null : null,
          url: w.sourceLinks[0]?.url || dataset.researcher.canonicalUrl,
        })),
      },
      methodologyNote: `Contrasts your earliest indexed works (${es.earlyYearStart}–${es.earlyYearEnd}) against your ${Y} slate.`,
      eligibility: {
        eligible: true,
        rationale: `Multi-year publication arc from ${es.earlyYearStart} to ${Y}.`,
      },
      scores: {
        evidenceStrength: 0.93,
        relevanceToYear: 0.94,
        distinctiveness: 0.95,
        total: 0.94,
      },
      source: 'deterministic',
    });
  }

  // 5f. Linguistic DNA (Over-Indexed Signature Vocabulary)
  if (bundle.linguisticDnaStat && !dataset.researcher.isDemo) {
    const dna = bundle.linguisticDnaStat;
    const topWord = dna.petWords[0]?.word || null;
    const headline = topWord
      ? `Your ${Y} Signature Vocabulary`
      : `Your ${Y} Linguistic Fingerprint`;
    const conciseBody = topWord
      ? `The distinctive words you reached for far more than peers across your ${Y} papers.`
      : `Your ${Y} titles and abstracts left a distinct linguistic fingerprint.`;
    const refIds = [
      ...new Set(dna.petWords.slice(0, 3).flatMap((p) => p.workIds)),
    ].slice(0, 6);
    candidates.push({
      id: 'cand_det_linguistic_dna',
      kind: 'linguistic_dna',
      layout: 'theme_group',
      eyebrow: `${Y} · LINGUISTIC FINGERPRINT`,
      headline,
      conciseBody,
      claimType: 'open_pattern',
      referencedWorkIds: refIds,
      referencedMetricIds: ['metric_publications_in_y'],
      referencedEvidenceIds: ['ev_linguistic_dna'],
      exactQuoteUsed: null,
      highlightStat: null,
      visualData: {
        coinedNames: dna.coinedNames.map((c) => ({ name: c.name, title: c.title || '', url: c.url || dataset.researcher.canonicalUrl })),
        petWords: dna.petWords.map((p) => ({
          word: p.word,
          count: p.count,
          overIndexMultiple: p.overIndexMultiple || 3.0,
          paperRefs: p.paperRefs || [],
        })),
        totalPapersInY: bundle.publishedWorksInY.length,
        lexiconWordle: buildLexiconWordle(dataset, bundle),
      },
      methodologyNote: `Analyzed over-indexed vocabulary across your ${Y} publications vs. peer papers.`,
      eligibility: {
        eligible: true,
        rationale: `Detected over-indexed signature words across ${Y} works.`,
      },
      scores: {
        evidenceStrength: 0.97,
        relevanceToYear: 0.97,
        distinctiveness: 0.98,
        total: 0.975,
      },
      source: 'deterministic',
    });
  }

  // 7. New Collaborations (fallback when neither reunion nor Y-anchored collaboration timeline was emitted)
  const hasTimelineCandidate = candidates.some(
    (c) => c.kind === 'reunion' || c.kind === 'new_collaboration'
  );
  if (!hasTimelineCandidate && bundle.newCollaborators.length > 0 && bundle.earlierPublishedWorks.length >= 2) {
    const names = bundle.newCollaborators.slice(0, 4).map((c) => c.displayName);
    const workIds = [
      ...new Set(bundle.newCollaborators.flatMap((c) => c.papersInY.map((p) => p.id))),
    ];
    candidates.push({
      id: 'cand_det_new_collaboration',
      kind: 'new_collaboration',
      layout: 'theme_group',
      eyebrow: `${Y} · COLLABORATION TIMELINE`,
      headline: `You welcomed ${bundle.newCollaborators.length} new co-author${
        bundle.newCollaborators.length === 1 ? '' : 's'
      } into your research circle in ${Y}.`,
      conciseBody: `Together with ${names.join(', ')}, you explored new ground across your ${Y} studies.`,
      claimType: 'deterministic_metric',
      referencedWorkIds: workIds,
      referencedMetricIds: ['metric_new_collaborators_y'],
      referencedEvidenceIds: ['ev_coauthor_new'],
      exactQuoteUsed: null,
      highlightStat: null,
      visualData: {
        targetYear: Y,
        newCount: newCountY,
        returningCount: returningCountY,
        totalActiveInY,
        activeYearTimelines: bundle.activeYearTimelines,
        yearlyCollabMix: bundle.yearlyCollabMix,
        newCollaboratorChips: bundle.newCollaboratorChips,
        collaborators: bundle.newCollaborators.slice(0, 4).map((c) => ({
          name: c.displayName,
          paperTitle: c.papersInY[0]?.title || '',
        })),
      },
      methodologyNote: `Identifies co-authors on your ${Y} studies whom you collaborated with for the first time this year.`,
      eligibility: {
        eligible: true,
        rationale: `${bundle.newCollaborators.length} first-time co-authors on ${Y} papers.`,
      },
      scores: {
        evidenceStrength: 0.87,
        relevanceToYear: 0.89,
        distinctiveness: 0.85,
        total: 0.87,
      },
      source: 'deterministic',
    });
  }

  // 8. Research Passport (Global Earth Map — No citation counts per country, no dry disclaimers on front!)
  if (bundle.countryStats.length >= 2) {
    const allCountries = bundle.countryStats;
    const topCountries = allCountries.slice(0, 8);
    const geoWorkIds = [...new Set(topCountries.flatMap((c) => c.citingWorkIds))];
    const geoEvIds = allEvidences
      .filter((e) => e.type === 'affiliation_geography')
      .map((e) => e.id);

    const countryNamesList = topCountries.slice(0, 5).map((c) => c.country);
    const countryPhrase =
      countryNamesList.length >= 3
        ? `${countryNamesList.slice(0, -1).join(', ')}, and ${countryNamesList[countryNamesList.length - 1]}`
        : countryNamesList.join(' and ');

    const far = bundle.farthestLabStat;
    candidates.push({
      id: 'cand_det_research_passport',
      kind: 'research_passport',
      layout: 'theme_group',
      eyebrow: `${Y} · WORLD TOUR`,
      headline: `Your ideas stamped passports across ${allCountries.length} countries in ${Y}.`,
      conciseBody:
        bundle.cityStats.length >= 10
          ? `Citing teams across ${bundle.cityStats.length.toLocaleString()} cities — led by ${countryPhrase}.`
          : `Labs across ${countryPhrase} built on your work in ${Y}.`,
      claimType: 'deterministic_metric',
      referencedWorkIds: geoWorkIds.slice(0, 12),
      referencedMetricIds: ['metric_citing_affiliation_countries'],
      referencedEvidenceIds: geoEvIds.slice(0, 12),
      exactQuoteUsed: null,
      highlightStat: null,
      visualData: {
        totalCountries: allCountries.length,
        totalCities: bundle.cityStats.length,
        countries: allCountries.slice(0, 160).map((c) => ({
          country: c.country,
          count: c.count,
          hasCities: bundle.cityStats.some(
            (city) => city.country.toLowerCase() === c.country.toLowerCase()
          ),
          sampleTitle: c.sampleWorks?.[0]?.title || null,
          sampleInstitution: c.sampleWorks?.[0]?.institution || null,
          sampleUrl: c.sampleWorks?.[0]?.url || null,
        })),
        cities: bundle.cityStats.slice(0, 450),
        topInstitutions: bundle.topExternalInstitutions.slice(0, 8),
        farthestLab: far
          ? {
              homeCountry: far.homeCountry,
              farthestCountry: far.farthestCountry,
              distanceKm: far.distanceKm,
              sampleInstitution: far.sampleInstitution,
              sampleTitle: far.sampleWork?.title || null,
            }
          : null,
      },
      methodologyNote: `Mapped from the institutional countries of researchers citing your work in ${Y} via OpenAlex and Semantic Scholar metadata.`,
      eligibility: {
        eligible: true,
        rationale: `Resolved citing research teams across ${allCountries.length} countries.`,
      },
      scores: {
        evidenceStrength: 0.98,
        relevanceToYear: 0.98,
        distinctiveness: 0.98,
        total: 0.98,
      },
      source: 'deterministic',
    });
  }

  // 9. Research Persona / Signature Style (with deterministic bespoke illustration traits & RPG stats!)
  if (bundle.titlePersonalityStat) {
    const tp = bundle.titlePersonalityStat;
    const nameHash = [...dataset.researcher.name].reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
    const hairOptions = ['messy', 'wavy', 'sleek', 'curly', 'bun'] as const;
    const glassOptions = ['round', 'angular', 'none', 'monocle'] as const;
    const pLower = tp.patternName.toLowerCase();
    const archetypeStyle = pLower.includes('open')
      ? 'architect'
      : pLower.includes('polymath')
        ? 'explorer'
        : pLower.includes('alchemist')
          ? 'alchemist'
          : pLower.includes('myth')
            ? 'myth_buster'
            : 'provocateur';
    const motifMap = {
      architect: 'blueprint',
      explorer: 'soundwaves',
      alchemist: 'prism',
      myth_buster: 'spark',
      provocateur: 'constellation',
    } as const;
    const propMap = {
      architect: ['{', '}'],
      explorer: ['♪', '✦'],
      alchemist: ['⚖', '⚡'],
      myth_buster: ['⚡', '!'],
      provocateur: ['?', '!'],
    } as const;
    const colorsMap = {
      architect: ['#38bdf8', '#818cf8'],
      explorer: ['#f472b6', '#fde047'],
      alchemist: ['#34d399', '#fbbf24'],
      myth_buster: ['#fb7185', '#f59e0b'],
      provocateur: ['#fde047', '#38bdf8'],
    } as const;

    candidates.push({
      id: 'cand_det_title_personality',
      kind: 'title_personality',
      layout: 'theme_group',
      eyebrow: `YOUR ${Y} RESEARCH PERSONA`,
      headline: `${tp.patternName}: ${tp.observation}`,
      conciseBody: `Flip the card to inspect the papers that earned you this persona.`,
      claimType: 'deterministic_metric',
      referencedWorkIds: tp.matchingWorkIds,
      referencedMetricIds: ['metric_publications_in_y'],
      referencedEvidenceIds: ['ev_title_personality'],
      exactQuoteUsed: null,
      highlightStat: null,
      visualData: {
        personaBadge: tp.patternName,
        patternName: tp.patternName,
        titles: tp.matchingWorkIds.map((id) => workById.get(id)?.title || '').filter(Boolean),
        illustrationTraits: {
          archetypeStyle,
          hairStyle: hairOptions[nameHash % hairOptions.length],
          glasses: glassOptions[(nameHash >> 2) % glassOptions.length],
          expression: archetypeStyle === 'myth_buster' ? 'mischievous' : archetypeStyle === 'explorer' ? 'eureka' : 'smirk',
          propLeft: propMap[archetypeStyle][0],
          propRight: propMap[archetypeStyle][1],
          backdropMotif: motifMap[archetypeStyle],
          accentColor: colorsMap[archetypeStyle][0],
          secondaryColor: colorsMap[archetypeStyle][1],
          auraName: `${tp.patternName.replace(/^The\s+/i, '')} Aura`,
          stats: [
            { label: 'Plot Twist Energy', value: Math.min(99, 76 + (nameHash % 23)) },
            { label: 'Global Gravity', value: Math.min(99, 60 + Math.min(39, Math.round(bundle.countryStats.length * 0.4))) },
            { label: 'Contrarian Spice', value: Math.min(99, 72 + ((tp.questionCount * 7 + nameHash) % 27)) },
          ],
        },
      },
      methodologyNote: `Analyzed the structural patterns and contrarian framing across your ${Y} publications.`,
      eligibility: {
        eligible: true,
        rationale: `Distinctive title pattern across ${tp.matchingWorkIds.length} papers in ${Y}.`,
      },
      scores: {
        evidenceStrength: 0.98,
        relevanceToYear: 0.98,
        distinctiveness: 0.99,
        total: 0.984,
      },
      source: 'deterministic',
    });
  }

  // 10. Priority Narrative Cards
  const isLaundryListPassage = (text: string): boolean => {
    if (
      /\b(gsm8k|mmlu|hellaswag|winogrande|humaneval|mbpp|triviaqa|nq|naturalquestions|boolq|piqa|agieval)\b/i.test(
        text
      )
    ) {
      return true;
    }
    const yearMatches = text.match(/\b(19|20)\d{2}[a-z]?\b/g);
    return Boolean(yearMatches && yearMatches.length >= 4);
  };

  const isBlandScorerBoilerplate = (text: string): boolean => {
    return /\b(official exact-match|token-level F1|commonly reported with both EM and F1|primary metric in our main tables|official evaluations|top-p set to 0\.9|for decoding, we adapt nucleus sampling|exact matching can be unreliable|measure agreement between)\b/i.test(
      text
    );
  };

  // (a) "You helped someone build something"
  const adoptionEvidences = allEvidences
    .filter((ev) => {
      if (ev.type !== 'citation_passage' || !ev.exactPassage) return false;
      const citingWork = ev.citingWorkId ? workById.get(ev.citingWorkId) : null;
      if (!citingWork || citingWork.publicationYear !== Y) return false;
      if (isLaundryListPassage(ev.exactPassage) || isBlandScorerBoilerplate(ev.exactPassage)) {
        return false;
      }
      const intent = ev.intentLabel || classifyCitationPassageIntent(ev.exactPassage);
      return (
        intent === 'adopted_method' ||
        intent === 'extends' ||
        intent === 'uses_dataset_or_code'
      );
    })
    .sort((a, b) => {
      const scoreAdoption = (evItem: typeof a): number => {
        let s =
          (evItem.isInfluential ? 2 : 0) +
          (evItem.s2Intents?.some((i) => /method|result|extend/i.test(i)) ? 1 : 0);
        if (
          /\b(we build on|building on|we adapt|we extend|directly use|we use the .* pipeline|inspired by|based on the .* framework|using the .* pipeline|we employ)\b/i.test(
            evItem.exactPassage || ''
          )
        ) {
          s += 5;
        }
        return s;
      };
      return scoreAdoption(b) - scoreAdoption(a);
    });

  if (adoptionEvidences.length > 0) {
    const bestEv = adoptionEvidences[0];
    const citingW = bestEv.citingWorkId ? workById.get(bestEv.citingWorkId) : null;
    const citedW = bestEv.citedWorkId ? workById.get(bestEv.citedWorkId) : null;
    if (citingW && citedW && bestEv.exactPassage) {
      const shortCited = extractShortPaperHook(citedW.title);
      candidates.push({
        id: `cand_det_helped_build_${bestEv.id}`,
        kind: 'helped_build',
        layout: 'quotation',
        eyebrow: `${Y} · SECRET SAUCE`,
        headline: `Another team used "${shortCited}" as the engine for their ${Y} study.`,
        conciseBody: `Flip the card to read their exact words and inspect the paper.`,
        claimType: 'adopted_method_passage',
        referencedWorkIds: [citedW.id, citingW.id],
        referencedMetricIds: [],
        referencedEvidenceIds: [bestEv.id],
        exactQuoteUsed: bestEv.exactPassage,
        highlightStat: null,
        visualData: {
          citedTitle: citedW.title,
          citedYear: citedW.publicationYear,
          citedUrl: citedW.sourceLinks[0]?.url || dataset.researcher.canonicalUrl,
          citingTitle: citingW.title,
          citingYear: citingW.publicationYear || Y,
          citingUrl: citingW.sourceLinks[0]?.url || dataset.researcher.canonicalUrl,
          citingAuthors: citingW.authors,
          citingVenue: citingW.venue ? cleanVenueLabel(citingW.venue, '') || null : null,
          locator: bestEv.locator,
        },
        methodologyNote: `Verified from an in-text citation passage in a ${Y} paper showing concrete adoption or extension of your work.`,
        eligibility: {
          eligible: true,
          rationale: `Verified adoption passage in ${Y} citing work "${citingW.title}".`,
        },
        scores: {
          evidenceStrength: 0.91,
          relevanceToYear: 0.91,
          distinctiveness: 0.91,
          total: 0.91,
        },
        source: 'hybrid',
      });
    }
  }

  // (b) "An unexpected connection" — Discover surprising real-world crossovers across BOTH citation passages AND full-portfolio citing works!
  const researcherWorksList = works.filter((w) => w.isResearcherWork);
  const topicFreq = new Map<string, number>();
  for (const rw of researcherWorksList) {
    for (const t of new Set(rw.topics.map((x) => x.toLowerCase()))) {
      topicFreq.set(t, (topicFreq.get(t) || 0) + 1);
    }
  }
  const homeThreshold = Math.max(2, Math.floor(researcherWorksList.length * 0.15));
  const primaryResearcherDisciplines = new Set(
    [...topicFreq.entries()]
      .filter(([, count]) => count >= homeThreshold || researcherWorksList.length <= 3)
      .map(([t]) => t)
  );
  if (primaryResearcherDisciplines.size === 0 && topicFreq.size > 0) {
    const topTwo = [...topicFreq.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 2)
      .map(([t]) => t);
    for (const t of topTwo) primaryResearcherDisciplines.add(t);
  }

  const isCsHome = primaryResearcherDisciplines.has('computer science');
  const isHomeTopic = (t: string): boolean => {
    const lower = t.trim().toLowerCase();
    if (primaryResearcherDisciplines.has(lower)) return true;
    if (
      isCsHome &&
      /\b(artificial intelligence|machine learning|natural language|language model|deep learning|neural network|computer science|gradient optimization|topic model|information retrieval|question answering|computational linguistics|speech recognition|computer vision|software engineering)\b/i.test(
        lower
      )
    ) {
      return true;
    }
    return false;
  };

  // Check full-portfolio citing works for vivid, quirky crossovers — always naming the researcher's own cited paper + the specific citing study!
  const vividCrossoverRules: Array<{
    regex: RegExp;
    badge: string;
    buildHeadline: (shortCited: string, citingTitle: string) => string;
    buildTeaser: (shortCited: string, citingTitle: string) => string;
  }> = [
    {
      regex: /\b(contradictory humor in comics|comic book|comics and|graphic narrative)\b/i,
      badge: 'Comics & Visual Humor',
      buildHeadline: (shortCited) =>
        `Plot twist: "${shortCited}" is now judging whether AI gets comic-book irony.`,
      buildTeaser: (_shortCited, citingTitle) =>
        `Cited in "${extractShortPaperHook(citingTitle)}"—flip to see the connection.`,
    },
    {
      regex: /\b(market for lemons|information asymmetr)\b/i,
      badge: 'Behavioral Economics',
      buildHeadline: (shortCited) =>
        `Economists used "${shortCited}" to ask if AI is a "Market for Lemons."`,
      buildTeaser: (_shortCited, citingTitle) =>
        `Bridging your research and Nobel-prize economics in "${extractShortPaperHook(citingTitle)}."`,
    },
    {
      regex: /\b(sycophantic ai decreases prosocial|sycophantic)\b/i,
      badge: 'Human Psychology',
      buildHeadline: (shortCited) =>
        `Psychologists used "${shortCited}" to study how sycophantic AI warps human behavior.`,
      buildTeaser: (_shortCited, citingTitle) =>
        `Featured in "${extractShortPaperHook(citingTitle)}"—flip for the paper.`,
    },
    {
      regex: /\b(cognitive behavioral therapy|socially assistive robot)\b/i,
      badge: 'Robot Therapy & Psychology',
      buildHeadline: (shortCited) =>
        `Plot twist: "${shortCited}" crossed into robot-delivered therapy for anxious students.`,
      buildTeaser: (_shortCited, citingTitle) =>
        `Psychologists testing therapy robots leaned on your work in "${extractShortPaperHook(citingTitle)}."`,
    },
    {
      regex: /\b(hallucitation matters|hallucinated references|300 hallucinated papers)\b/i,
      badge: 'Scientific Forensics',
      buildHeadline: (shortCited) =>
        `Forensic sleuths used "${shortCited}" to expose 300 hallucinated citations in AI conferences.`,
      buildTeaser: () =>
        `Tracking down phantom papers that slipped through peer review.`,
    },
    {
      regex: /\b(coercive control|same violence)\b/i,
      badge: 'Sociology & Safety',
      buildHeadline: (shortCited) =>
        `Sociologists used "${shortCited}" to audit how AI responds to domestic abuse across languages.`,
      buildTeaser: () =>
        `Exposing how models give different answers to the same crisis across languages.`,
    },
    {
      regex: /\b(epidem|epidemiology|outbreak)\b/i,
      badge: 'Epidemic Modeling',
      buildHeadline: (shortCited) =>
        `Epidemiologists used "${shortCited}" to audit AI agents modeling disease outbreaks.`,
      buildTeaser: (_shortCited, citingTitle) =>
        `Connected in "${extractShortPaperHook(citingTitle)}"—flip for the full study.`,
    },
  ];

  const matchedVividRules: Array<{
    rule: (typeof vividCrossoverRules)[number];
    citingW: Work;
    citedW: Work;
    ruleIdx: number;
  }> = [];

  for (let ruleIdx = 0; ruleIdx < vividCrossoverRules.length; ruleIdx++) {
    const rule = vividCrossoverRules[ruleIdx];
    const matchingEdges = bundle.qualifyingEdgesInY.filter((e) => {
      const cw = workById.get(e.citingWorkId);
      if (!cw) return false;
      return rule.regex.test(cw.title);
    });
    if (matchingEdges.length === 0) continue;
    // Prefer the matching edge that cites the researcher's most recent work
    matchingEdges.sort((a, b) => {
      const yrA = workById.get(a.citedWorkId)?.publicationYear || 0;
      const yrB = workById.get(b.citedWorkId)?.publicationYear || 0;
      return yrB - yrA;
    });
    const bestEdge = matchingEdges[0];
    const citingW = workById.get(bestEdge.citingWorkId)!;
    const citedW = workById.get(bestEdge.citedWorkId)!;
    matchedVividRules.push({ rule, citingW, citedW, ruleIdx });
  }

  // Sort matched rules so crossovers citing the researcher's newest papers (e.g. 2025-2026) win over old 2011-2018 papers
  matchedVividRules.sort(
    (a, b) =>
      (b.citedW.publicationYear || 0) - (a.citedW.publicationYear || 0) ||
      a.ruleIdx - b.ruleIdx
  );

  let addedVividCrossovers = 0;
  for (const { rule, citingW, citedW } of matchedVividRules) {
    if (addedVividCrossovers >= 2) break;
    const shortCited = extractShortPaperHook(citedW.title);
    const evId = `ev_vivid_cross_${citingW.id}_${citedW.id}`;
    if (!dataset.evidences.some((e) => e.id === evId)) {
      dataset.evidences.push({
        id: evId,
        type: 'topic_comparison',
        intentLabel: 'discussed',
        exactPassage: `"${citingW.title}" (${Y}) connected to your ${citedW.publicationYear || ''} study "${citedW.title}".`,
        sourceWorkIds: [citedW.id, citingW.id],
        citingWorkId: citingW.id,
        citedWorkId: citedW.id,
        sourceUrl: citingW.sourceLinks[0]?.url || dataset.researcher.canonicalUrl,
        locator: `Cross-disciplinary study (${rule.badge})`,
        provider: 'openalex',
        retrievedAt: dataset.retrievalCutoff,
      });
    }
    const decoyPool = [
      'Deep-Sea Marine Acoustics',
      'Medieval Cathedral Architecture',
      'Competitive Chess Endgames',
      'Volcanic Ash Forensics',
      'Sourdough Fermentation Chemistry',
      'Orbital Space Debris Tracking',
    ].filter((d) => !d.toLowerCase().includes(rule.badge.toLowerCase().slice(0, 5)));
    const qSeed = (citingW.id.length + addedVividCrossovers) % 3;
    const qOpts = [decoyPool[addedVividCrossovers * 2 % decoyPool.length], decoyPool[(addedVividCrossovers * 2 + 1) % decoyPool.length]];
    qOpts.splice(qSeed, 0, rule.badge);
    const quiz: Candidate['interactiveQuiz'] =
      addedVividCrossovers === 0 && !dataset.researcher.isDemo
        ? {
            question: `Plot twist incoming: "${citedW.title}" took a wild detour in ${Y}. Guess where it landed!`,
            options: qOpts,
            correctIndex: qSeed,
            revealNote: `Yep—${rule.badge}!`,
          }
        : null;

    candidates.push({
      id: `cand_det_unexpected_vivid_${citingW.id}`,
      kind: 'unexpected_connection',
      layout: 'comparison',
      eyebrow: `${Y} · PLOT TWIST`,
      headline: rule.buildHeadline(shortCited, citingW.title),
      conciseBody: rule.buildTeaser(shortCited, citingW.title),
      claimType: 'cross_field_connection',
      referencedWorkIds: [citedW.id, citingW.id],
      referencedMetricIds: [],
      referencedEvidenceIds: [evId],
      exactQuoteUsed: null,
      highlightStat: null,
      interactiveQuiz: quiz,
      visualData: {
        distantField: rule.badge,
        homeTopics: [...primaryResearcherDisciplines].slice(0, 4),
        citingTopics: citingW.topics.slice(0, 4),
        workATitle: citedW.title,
        workAYear: citedW.publicationYear,
        workAUrl: citedW.sourceLinks[0]?.url || dataset.researcher.canonicalUrl,
        workBTitle: citingW.title,
        workBYear: Y,
        workBUrl: citingW.sourceLinks[0]?.url || dataset.researcher.canonicalUrl,
      },
      methodologyNote: `Discovered a cross-disciplinary citation in ${Y} linking "${citedW.title}" to "${citingW.title}" (${rule.badge}).`,
      eligibility: {
        eligible: true,
        rationale: `Cross-field citation in ${Y} linking "${citedW.title}" to ${rule.badge}.`,
      },
      scores: {
        evidenceStrength: 0.98,
        relevanceToYear: 0.98,
        distinctiveness: 0.98,
        total: Number((0.978 - addedVividCrossovers * 0.01).toFixed(3)),
      },
      source: 'hybrid',
    });
    addedVividCrossovers++;
  }

  const crossFieldPassages = allEvidences
    .filter((ev) => {
      if (ev.type !== 'citation_passage' || !ev.exactPassage || !ev.citingWorkId || !ev.citedWorkId) {
        return false;
      }
      if (ev.id === adoptionEvidences[0]?.id) return false;
      const citingW = workById.get(ev.citingWorkId);
      const citedW = workById.get(ev.citedWorkId);
      if (!citingW || !citedW || citingW.publicationYear !== Y) return false;
      const distantTopics = citingW.topics.filter((t) => !isHomeTopic(t));
      return distantTopics.length > 0;
    })
    .sort((a, b) => {
      const scoreCandidate = (evItem: typeof a): number => {
        const w = workById.get(evItem.citingWorkId!)!;
        const distant = w.topics.find((t) => !isHomeTopic(t)) || '';
        let score = 0;
        if (!isLaundryListPassage(evItem.exactPassage || '')) {
          score += 8;
        }
        if (w.topics[0] && !isHomeTopic(w.topics[0])) {
          score += 5;
        }
        if (!w.topics.some((t) => isHomeTopic(t))) {
          score += 4;
        }
        if (evItem.citedWorkId && evItem.citedWorkId !== adoptionEvidences[0]?.citedWorkId) {
          score += 3;
        }
        if (
          /medicine|psychology|law|biology|philosophy|sociology|robotics|archaeometry|energy|climate|economics|education|health|art|history|music|finance|cognitive|political/i.test(
            distant
          )
        ) {
          score += 2;
        }
        const combinedText = `${w.title} ${w.venue || ''} ${evItem.exactPassage || ''}`;
        if (
          /\b(clinical|medical|medicine|patient|cancer|health|hospital|radiomics|triage|therapy|disease|tb|mutation|fresco|archaeometry|polymer|robotic|legal|court|sociolog|historical|history|revisionism|hermeneutics|cultural|artwork|economic|financial)\b/i.test(
            combinedText
          )
        ) {
          score += 5;
        }
        return score;
      };
      return scoreCandidate(b) - scoreCandidate(a);
    });

  if (crossFieldPassages.length > 0 && addedVividCrossovers < 2) {
    const ev = crossFieldPassages[0];
    const citingW = workById.get(ev.citingWorkId!)!;
    const citedW = workById.get(ev.citedWorkId!)!;
    const distantTopics = citingW.topics.filter((t) => !isHomeTopic(t));
    const distantTopic =
      distantTopics.find((t) =>
        /medicine|psychology|law|biology|philosophy|sociology|robotics|archaeometry|energy|climate|economics|education|health|art|history|music/i.test(
          t
        )
      ) ||
      distantTopics[0] ||
      citingW.venue ||
      'a new domain';
    const shortCited = extractShortPaperHook(citedW.title);
    candidates.push({
      id: `cand_det_unexpected_connection_${ev.id}`,
      kind: 'unexpected_connection',
      layout: 'quotation',
      eyebrow: `${Y} · PLOT TWIST`,
      headline: `Plot twist: "${shortCited}" crossed over into ${distantTopic}.`,
      conciseBody: `Flip the card to see how "${citingW.title}" built a bridge to your research.`,
      claimType: 'cross_field_connection',
      referencedWorkIds: [citedW.id, citingW.id],
      referencedMetricIds: [],
      referencedEvidenceIds: [ev.id],
      exactQuoteUsed: ev.exactPassage,
      highlightStat: null,
      visualData: {
        distantField: distantTopic,
        citedTitle: citedW.title,
        citingTitle: citingW.title,
        citingVenue: citingW.venue,
      },
      methodologyNote: `Links your research to a ${Y} citing study in ${distantTopic} with a verbatim passage showing the bridge between fields.`,
      eligibility: {
        eligible: true,
        rationale: `Cross-field citation in ${Y} linking "${citedW.title}" to ${distantTopic}.`,
      },
      scores: {
        evidenceStrength: 0.97,
        relevanceToYear: 0.97,
        distinctiveness: 0.98,
        total: 0.977,
      },
      source: 'hybrid',
    });
  }

  // (c) "Your year in N ideas" (Synthesizes REAL intellectual ideas from titles & abstracts, never "Computer Science" or "Medicine"!)
  if (bundle.publishedWorksInY.length >= 2) {
    const synthesizedThemes = synthesizeResearchIdeasFromPapers(bundle.publishedWorksInY);
    if (synthesizedThemes.length >= 2) {
      const countWord = synthesizedThemes.length === 3 ? 'three' : 'two';
      const hasAbstracts = bundle.publishedWorksInY.some((w) => Boolean(w.abstract));
      const absEvs = allEvidences
        .filter(
          (e) =>
            e.type === 'publication_abstract' &&
            bundle.publishedWorksInY.some((w) => e.sourceWorkIds.includes(w.id))
        )
        .map((e) => e.id);

      const headline =
        synthesizedThemes.length === 3
          ? `The three big ideas that defined your ${Y} research.`
          : `Your ${Y} in two ideas: ${synthesizedThemes.map((t) => t.title).join(' & ')}.`;

      candidates.push({
        id: 'cand_det_three_ideas',
        kind: 'three_ideas',
        layout: 'theme_group',
        eyebrow: `YOUR ${Y} IN ${countWord.toUpperCase()} IDEAS`,
        headline,
        conciseBody: `Across your ${bundle.publishedWorksInY.length} studies in ${Y}, your curiosity kept returning to these central questions:`,
        claimType: 'theme_synthesis',
        referencedWorkIds: bundle.publishedWorksInY.map((w) => w.id),
        referencedMetricIds: ['metric_publications_in_y'],
        referencedEvidenceIds: absEvs,
        exactQuoteUsed: null,
        highlightStat: null,
        visualData: {
          basis: hasAbstracts ? 'titles_and_abstracts' : 'titles_only',
          themes: synthesizedThemes,
        },
        methodologyNote: `Synthesized from the core concepts, titles, and abstracts of your ${bundle.publishedWorksInY.length} publications in ${Y}.`,
        eligibility: {
          eligible: true,
          rationale: `${synthesizedThemes.length} distinct research ideas synthesized across ${bundle.publishedWorksInY.length} publications in ${Y}.`,
        },
        scores: {
          evidenceStrength: hasAbstracts ? 0.96 : 0.88,
          relevanceToYear: 0.98,
          distinctiveness: 0.96,
          total: hasAbstracts ? 0.966 : 0.91,
        },
        source: 'hybrid',
      });
    }
  }

  // 14. Sunday Games & Diversions (Connections + Wordle + 5x5 Mini Crossword)
  const gamesCandidate = buildResearchGamesCandidate(dataset, bundle);
  if (gamesCandidate) {
    candidates.push(gamesCandidate);
  }

  return candidates;
}
