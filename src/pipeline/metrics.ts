import { countryCodeToName } from '../providers/enrichment.ts';
import { deduplicateCitationEdges, extractAuthorLastNames } from './normalize.ts';
import type {
  CitationEdge,
  Evidence,
  Metric,
  MetricCompleteness,
  NormalizedDataset,
  ProviderName,
  Work,
} from '../types.ts';

export interface PaperYearStat {
  work: Work;
  citationsInY: number;
  citationsInPrevYear: number | null;
  citingWorkIdsInY: string[];
  absoluteIncrease: number | null;
  percentIncrease: number | null;
}

export interface CoCitationPairStat {
  workA: Work;
  workB: Work;
  coCitingWorkIds: string[];
  count: number;
}

export interface CoauthorStat {
  displayName: string;
  normalizedLast: string;
  papersInY: Work[];
  earlierYears: number[];
  earlierPapers?: Work[];
  gapYears: number | null; // if reunion, Y - max(earlierYears)
}

export interface CountryStat {
  country: string;
  citingWorkIds: string[];
  count: number;
  sampleWorks?: Array<{
    id: string;
    title: string;
    institution: string | null;
    url: string | null;
  }>;
}

export interface SecretSuperfanStat {
  authorName: string;
  distinctCitedWorksCount: number;
  citingPapersCount: number;
  citedWorkIds: string[];
  citingWorkIds: string[];
  institution: string | null;
  country: string | null;
  bipartiteLinks?: Array<{
    citingId: string;
    citingTitle: string;
    citingUrl: string;
    citedId: string;
    citedTitle: string;
    citedUrl: string;
  }>;
}

export interface UnexpectedRoomSighting {
  roomName: string;
  kind: 'institution' | 'venue' | 'dissertation';
  category: string;
  location: string | null;
  citedTitle: string;
  citedYear: number | null;
  citedUrl: string;
  citingTitle: string;
  citingUrl: string;
  citingVenue: string | null;
}

export interface UnexpectedRoomStat {
  institutionOrVenue: string;
  kind: 'institution' | 'venue' | 'dissertation';
  category?: string;
  location?: string | null;
  citingWork: Work;
  citedWork: Work;
  sightings?: UnexpectedRoomSighting[];
  topInstitutions: Array<{ name: string; count: number; sampleWorkId: string; sampleTitle?: string; sampleUrl?: string }>;
}

export interface ImmortalDeepCutCitingItem {
  title: string;
  url: string;
  venue: string | null;
  institution: string | null;
  country: string | null;
  topic: string | null;
}

export interface ImmortalDeepCutArchivePeer {
  title: string;
  url: string;
  publicationYear: number;
  ageYears: number;
  citationsInY: number;
  lifetimeCitations: number | null;
  venue: string | null;
  sampleCitingTitle: string | null;
  sampleCitingUrl: string | null;
}

export interface ImmortalDeepCutStat {
  work: Work;
  publicationYear: number;
  ageYears: number;
  citationsInY: number;
  lifetimeCitations: number | null;
  venue: string | null;
  coauthors: string[];
  sampleCitingWorks: Work[];
  allCitingWorksInY: ImmortalDeepCutCitingItem[];
  otherVintageWorks: ImmortalDeepCutArchivePeer[];
  annualSeries?: Array<{ year: number; count: number }>;
}

export interface EraShiftStat {
  earlyYearStart: number;
  earlyYearEnd: number;
  earlyWorks: Work[];
  recentWorks: Work[];
}

export interface LinguisticDnaStat {
  coinedNames: Array<{ name: string; workId: string; title?: string; url?: string }>;
  petWords: Array<{
    word: string;
    count: number;
    workIds: string[];
    overIndexMultiple?: number;
    paperRefs?: Array<{ title: string; url: string }>;
  }>;
  shortestTitleWork: Work | null;
  longestTitleWork: Work | null;
}

export interface CareerCoauthorTimeline {
  name: string;
  years: number[];
  papersByYear: Record<number, Array<{ title: string; url: string; venue?: string | null }>>;
  totalPapers: number;
  isReunion?: boolean;
  isNewInY?: boolean;
  streakYears?: number;
  gapYears?: number | null;
  badge?: string | null;
}

export interface YearlyCollabMixPoint {
  year: number;
  firstTimeCount: number;
  returningCount: number;
  firstTimeNames: string[];
}

export interface NewCollaboratorChip {
  name: string;
  papers: Array<{ title: string; url: string }>;
}

export interface TopExternalInstitutionStat {
  name: string;
  count: number;
  sampleTitle: string;
  sampleUrl: string;
}

export interface ResearchCrewStat {
  rideOrDie: { displayName: string; papers: Work[] } | null;
  biggestSquadPaper: Work | null;
  stealthPaper: Work | null;
}

export interface CityGeoStat {
  city: string;
  region: string | null;
  country: string;
  lat: number;
  lon: number;
  count: number;
  institutions: Array<{ name: string; count: number }>;
  sampleTitle: string | null;
  sampleUrl: string | null;
}

export interface FarthestLabStat {
  homeCountry: string;
  farthestCountry: string;
  distanceKm: number;
  sampleWork: Work | null;
  sampleInstitution: string | null;
}

export function classifyInstRoomForSighting(
  inst: string,
  options?: { isMedicalResearcher?: boolean }
): { category: string; priority: number } | null {
  const s = (inst || '').trim();
  if (!s || /\b(key laboratory|ministry of education|heritage institute of technology)\b/i.test(s)) {
    return null;
  }
  if (
    /\b(nasa|jpl|jet propulsion|cern|fermilab|european space agency|esa|oak ridge national|argonne national|lawrence livermore|sandia national|los alamos national|brookhaven national|slac|space telescope|max planck institute for astro|jaxa|dlr|aerospace information research)\b/i.test(
      s
    )
  ) {
    return { category: 'AEROSPACE & NATIONAL LABS', priority: 14.5 };
  }
  if (
    /\b(museum|smithsonian|national gallery|library of congress|british library|conservatory of music|orchestra|opera|journalism|bbc|new york times|thomson reuters|reuters|pixar|disney|spotify|archaeolog)\b/i.test(
      s
    )
  ) {
    return { category: 'CULTURE, ART & MEDIA', priority: 14.2 };
  }
  if (
    /\b(broad institute|wellcome sanger|sanger institute|cold spring harbor|jackson laboratory|biogen|genentech|roche|novartis|pfizer|astrazeneca|merck\b|eli lilly|amgen|moderna|regeneron|sanofi|bayer)\b/i.test(
      s
    )
  ) {
    return { category: 'BIOTECH & PHARMA', priority: 13.8 };
  }
  if (
    /\b(federal reserve|central bank|world bank|imf|oecd|united nations|world health organization|fda|cdc|national institutes of health|parliament|supreme court|law school|school of government|brookings|rand corporation|union bank of switzerland|bank of england|ministry of (health|justice|finance|natural resources|agriculture|environment))\b/i.test(
      s
    )
  ) {
    return { category: 'POLICY, LAW & FINANCE', priority: 13.6 };
  }
  if (
    /\b(noaa|ncar|met office|woods hole|scripps institution|botanical garden|geological survey|marine meteorology|climate research|oceanograph)\b/i.test(
      s
    )
  ) {
    return { category: 'CLIMATE & EARTH SCIENCE', priority: 13.4 };
  }
  if (!options?.isMedicalResearcher) {
    if (/\b(cancer|oncology|md anderson|dana-farber|sloan kettering)\b/i.test(s)) {
      return { category: 'ONCOLOGY & MEDICINE', priority: 13.2 };
    }
    if (/\b(hospital|medical center|mayo clinic|pediatric|children'?s|health system|health sciences)\b/i.test(s)) {
      return { category: 'CLINICAL MEDICINE', priority: 12.6 };
    }
  }
  return null;
}

export function classifyVenueRoomForSighting(venue: string): { category: string; priority: number } | null {
  const v = (venue || '').trim();
  if (
    !v ||
    /\b(arxiv|computer sciences?|data sciences?|information sciences?|cognitive sciences?|applied sciences?|frontiers of computer|black sea|engineering and sciences?|science china)\b/i.test(
      v
    )
  ) {
    return null;
  }
  if (/^(nature|science|cell|the lancet|lancet|new england journal of medicine|jama)$/i.test(v)) {
    return { category: 'FLAGSHIP JOURNAL', priority: 14 };
  }
  if (
    /^(pnas|pnas nexus|proceedings of the national academy|bmj|bmj open|nature\s+[a-z][a-z\s-]+|science\s+[a-z][a-z\s-]+|lancet\s+[a-z][a-z\s-]+|acs central science|plos medicine|npj\s+(heritage|digital medicine|climate|mental health|quantum|microgravity)[a-z\s-]*|american economic review|harvard law review|stanford law review|yale law journal)$/i.test(
      v
    )
  ) {
    return { category: 'CROSS-FIELD JOURNAL', priority: 12.5 };
  }
  return null;
}

export function curateDiverseSightingsList(
  leadSighting: UnexpectedRoomSighting | null,
  candidates: Array<UnexpectedRoomSighting & { priority: number; citingId: string }>,
  leadCitingId?: string,
  maxTotal = 36
): UnexpectedRoomSighting[] {
  const sightings: UnexpectedRoomSighting[] = [];
  const usedRooms = new Set<string>();
  const usedCiting = new Set<string>();
  const countByCat = new Map<string, number>();

  const normCatBucket = (s: UnexpectedRoomSighting) => {
    const c = (s.category || '').toUpperCase();
    if (c.includes('ONCOLOGY') || c.includes('CLINICAL')) return 'CLINICAL';
    if (c.includes('JOURNAL') || s.kind === 'venue') return 'JOURNAL';
    return c || 'OTHER';
  };

  if (leadSighting) {
    sightings.push(leadSighting);
    usedRooms.add(leadSighting.roomName.toLowerCase());
    if (leadCitingId) usedCiting.add(`${leadSighting.kind}:${leadCitingId}`);
    const b = normCatBucket(leadSighting);
    countByCat.set(b, (countByCat.get(b) || 0) + 1);
  }

  // Group candidates by distinct category bucket so EVERY real-world category (Aerospace, Culture, Biotech, Policy, Climate, Clinical, Journals, Dissertations) gets represented instead of Oncology monopolizing!
  const poolsByBucket = new Map<string, Array<UnexpectedRoomSighting & { priority: number; citingId: string }>>();
  for (const item of [...candidates].sort((a, b) => b.priority - a.priority)) {
    if (usedRooms.has(item.roomName.toLowerCase())) continue;
    const b = normCatBucket(item);
    const list = poolsByBucket.get(b) || [];
    list.push(item);
    poolsByBucket.set(b, list);
  }

  const bucketOrder = [...poolsByBucket.keys()].sort((a, b) => {
    // Showcase distinct non-clinical/non-journal surprise categories first in round-robin!
    const rank = (k: string) =>
      k === 'CULTURE, ART & MEDIA'
        ? 1
        : k === 'AEROSPACE & NATIONAL LABS'
          ? 2
          : k === 'BIOTECH & PHARMA'
            ? 3
            : k === 'POLICY, LAW & FINANCE'
              ? 4
              : k === 'CLIMATE & EARTH SCIENCE'
                ? 5
                : k === 'CLINICAL'
                  ? 6
                  : k === 'JOURNAL'
                    ? 7
                    : 8;
    return rank(a) - rank(b);
  });

  // Cap any single bucket at 8 so 100 hospitals never drown out Aerospace/Culture/Biotech/Policy, while keeping the true natural distribution per researcher!
  const MAX_PER_BUCKET = 8;
  let progressed = true;
  while (sightings.length < maxTotal && progressed) {
    progressed = false;
    for (const b of bucketOrder) {
      if (sightings.length >= maxTotal) break;
      if ((countByCat.get(b) || 0) >= MAX_PER_BUCKET) continue;
      const pool = poolsByBucket.get(b) || [];
      while (pool.length > 0) {
        const next = pool.shift()!;
        const rk = next.roomName.toLowerCase();
        const ck = next.citingId ? `${next.kind}:${next.citingId}` : '';
        if (usedRooms.has(rk) || (ck && usedCiting.has(ck))) continue;
        usedRooms.add(rk);
        if (ck) usedCiting.add(ck);
        const { priority: _p, citingId: _cid, ...clean } = next;
        sightings.push(clean);
        countByCat.set(b, (countByCat.get(b) || 0) + 1);
        progressed = true;
        break;
      }
    }
  }

  return sightings;
}

export interface OnYourDeskMutualAuthor {
  name: string;
  institution: string | null;
  country: string | null;
  youCitedWorksCount: number;
  yourPapersCitingCount: number;
  theyCitedYourWorksCount: number;
  theirPapersCitingYouCount: number;
  sampleYouCited: { title: string; year: number | null; url: string } | null;
  sampleTheyCitedYou: { title: string; url: string } | null;
}

export interface OnYourDeskStat {
  topAuthorName: string;
  topAuthorInstitution: string | null;
  topAuthorCountry: string | null;
  topAuthorIsMutual: boolean;
  yourPapersCitingTopCount: number;
  theirCitedWorksCount: number;
  totalLinksToTopCount: number;
  bipartiteLinks: Array<{
    citingId: string;
    citingTitle: string;
    citingUrl: string;
    citedId: string;
    citedTitle: string;
    citedUrl: string;
    citedYear?: number | null;
  }>;
  mutualAuthors: OnYourDeskMutualAuthor[];
  recurringPapers: Array<{
    title: string;
    url: string;
    publicationYear: number | null;
    venue: string | null;
    citedByCount: number | null;
    authors: string[];
    yourPapersCount: number;
    yourPaperTitles: string[];
  }>;
  runnerUpAuthors: Array<{
    name: string;
    institution: string | null;
    yourPapersCount: number;
    theirWorksCount: number;
    totalLinks: number;
    isMutual: boolean;
  }>;
  sourceWorksMatchedCount: number;
  totalOutgoingLinks: number;
  selfCitationLinksCount: number;
  selfCitationPercent: number;
}

export interface StandingOnShouldersStat {
  totalOutgoingLinks: number;
  uniqueReferencesCount: number;
  sourceWorksMatchedCount: number;
  distinctRefYearsCount: number;
  cutoffYear: number;
  olderSharePercent: number;
  recentSharePercent: number;
  fresh2YrSharePercent: number;
  olderLinksCount: number;
  recentLinksCount: number;
  medianRefAgeYears: number;
  incomingMedianAgeYears: number | null;
  earliestRefYear: number;
  latestRefYear: number;
  cohortSeries: Array<{
    pubYear: number;
    count: number;
    isArchive: boolean;
    papers: Array<{
      title: string;
      url: string;
      citationsInY: number;
      venue: string | null;
      citedByCount: number | null;
      authors: string[];
    }>;
  }>;
  oldestReference: {
    title: string;
    url: string;
    publicationYear: number;
    ageYears: number;
    venue: string | null;
    authors: string[];
    citedByCount: number | null;
    citedInYourPaperTitle: string;
    citedInYourPaperUrl: string;
  } | null;
  rarestFind: {
    title: string;
    url: string;
    publicationYear: number;
    venue: string | null;
    authors: string[];
    citedByCount: number;
    citedInYourPaperTitle: string;
    citedInYourPaperUrl: string;
  } | null;
  biggestBlockbuster: {
    title: string;
    url: string;
    publicationYear: number | null;
    venue: string | null;
    authors: string[];
    citedByCount: number;
    citedInYourPaperTitle: string;
    citedInYourPaperUrl: string;
  } | null;
  tasteTiers: {
    hiddenGemsCount: number;
    midTierCount: number;
    establishedCount: number;
    blockbustersCount: number;
    totalWithCount: number;
  };
  topVenues: Array<{ name: string; count: number; sharePercent: number }>;
  topFields: Array<{ name: string; count: number; sharePercent: number; isBorrowed: boolean }>;
  homeFieldName: string | null;
}

export interface ComputedMetricsBundle {
  metrics: Map<string, Metric>;
  metricsList: Metric[];
  qualifyingEdgesInY: CitationEdge[];
  citationLinksCountY: number;
  distinctCitingPapersCountY: number;
  selfCitationLinksCountY: number;
  profileAnnualGraphTotalY: number | null;
  publishedWorksInY: Work[];
  earlierPublishedWorks: Work[];
  paperStatsByWorkId: Map<string, PaperYearStat>;
  biggestHit: PaperYearStat | null;
  breakoutCandidate: PaperYearStat | null;
  sleeperHitCandidate: {
    stat: PaperYearStat;
    quietYearsAvg: number;
    yearlySeries: { year: number; count: number }[];
  } | null;
  evergreenCandidate: {
    work: Work;
    consecutiveYears: number;
    yearlySeries: { year: number; count: number }[];
  } | null;
  backCatalogStat: {
    oldLinksCount: number;
    totalLinksCount: number;
    sharePercent: number;
    oldWorkIds: string[];
    citedWorkIds: string[];
    distinctCitedYearsCount: number;
  } | null;
  onYourDeskStat: OnYourDeskStat | null;
  standingOnShouldersStat: StandingOnShouldersStat | null;
  coCitationPairs: CoCitationPairStat[];
  newCollaborators: CoauthorStat[];
  reunionCollaborators: CoauthorStat[];
  careerCoauthorTimelines: CareerCoauthorTimeline[];
  activeYearTimelines: CareerCoauthorTimeline[];
  yearlyCollabMix: YearlyCollabMixPoint[];
  newCollaboratorChips: NewCollaboratorChip[];
  yearlyPubSeries: Array<{
    year: number;
    count: number;
    papers: Array<{ title: string; url: string }>;
  }>;
  topExternalInstitutions: TopExternalInstitutionStat[];
  countryStats: CountryStat[];
  cityStats: CityGeoStat[];
  farthestLabStat: FarthestLabStat | null;
  secretSuperfanStat: SecretSuperfanStat | null;
  unexpectedRoomStat: UnexpectedRoomStat | null;
  immortalDeepCutStat: ImmortalDeepCutStat | null;
  eraShiftStat: EraShiftStat | null;
  linguisticDnaStat: LinguisticDnaStat | null;
  researchCrewStat: ResearchCrewStat | null;
  topicShiftStat: {
    newTopicsInY: string[];
    establishedTopics: string[];
    workIdsInY: string[];
  } | null;
  titlePersonalityStat: {
    patternName: string;
    observation: string;
    matchingWorkIds: string[];
    colonCount: number;
    questionCount: number;
    avgWordCount: number;
  } | null;
  evidencesGenerated: Evidence[];
}

export interface TrajectoryPaperInput {
  id: string;
  publicationYear: number | null;
  annualCountsByYear: Record<number, number>;
  citationsInY: number;
  citationsInPrevYear: number | null;
}

export interface TrajectoryHighlightSelection {
  sleeper: {
    id: string;
    quietYearsAvg: number;
    yearlySeries: Array<{ year: number; count: number }>;
  } | null;
  breakout: {
    id: string;
    citationsInY: number;
    citationsInPrevYear: number;
    absoluteIncrease: number;
    percentIncrease: number | null;
    ratio: number;
  } | null;
  evergreen: {
    id: string;
    consecutiveYears: number;
    minAnnualInStreak: number;
    yearlySeries: Array<{ year: number; count: number }>;
  } | null;
}

export function selectTrajectoryHighlights(
  papers: TrajectoryPaperInput[],
  Y: number,
  options: {
    isCurrentYear: boolean;
    isDemo?: boolean;
    excludedIds?: Iterable<string>;
  }
): TrajectoryHighlightSelection {
  const { isCurrentYear, isDemo = false, excludedIds = [] } = options;
  const usedIds = new Set<string>(excludedIds);

  const getCompCitesInY = (p: TrajectoryPaperInput): number => {
    const histY = p.annualCountsByYear?.[Y];
    return typeof histY === 'number' && histY > 0 ? histY : p.citationsInY;
  };

  // 1. Sleeper Hit: rare, high-specificity signature (>= 4 yrs old, quiet/dipping in Y-2..Y-1, sharp wake-up in Y)
  let bestSleeper: {
    paper: TrajectoryPaperInput;
    quietAvg: number;
    score: number;
  } | null = null;

  for (const p of papers) {
    if (usedIds.has(p.id)) continue;
    const pubYr = p.publicationYear;
    if (pubYr === null || pubYr > Y - 4) continue;
    const history = p.annualCountsByYear;
    if (!history || Object.keys(history).length === 0) continue;

    const cY = getCompCitesInY(p);
    const cPrev1 = typeof history[Y - 1] === 'number' ? history[Y - 1] : p.citationsInPrevYear ?? 0;
    const cPrev2 = typeof history[Y - 2] === 'number' ? history[Y - 2] : 0;
    const quietAvg = (cPrev1 + cPrev2) / 2;
    const maxQuiet = Math.max(cPrev1, cPrev2);

    if (isDemo) {
      if (cY < 4 || quietAvg > cY * 0.45 || cY - quietAvg < 3) continue;
    } else {
      if (cY < 8 || quietAvg > cY * 0.45 || cY - quietAvg < 6) continue;
      if (cY < maxQuiet * 1.6) continue;
      // Guard against single-year missing-index dips (e.g. [5, 0] -> 9)
      if ((cPrev1 === 0 || cPrev2 === 0) && (cY <= maxQuiet * 1.8 || cY < 10)) continue;
      // Exclude growing curves (those belong to Breakout, not Sleeper)
      const wasFlatOrDipping = cPrev1 <= cPrev2;
      const deepDormancy = quietAvg <= 3 && cPrev1 <= 4 && cY >= 12;
      if (!wasFlatOrDipping && !deepDormancy) continue;
      // Must have genuinely slept (<= 25/yr) OR dipped into a clear trough after an earlier peak
      let earlierMax = 0;
      for (let yr = pubYr; yr <= Y - 3; yr++) {
        earlierMax = Math.max(earlierMax, history[yr] ?? 0);
      }
      const genuinelyQuiet = quietAvg <= 25;
      const hadPriorTrough = earlierMax >= Math.max(8, quietAvg * 1.35);
      if (!genuinelyQuiet && !hadPriorTrough) continue;
    }

    const ratio = cY / Math.max(0.5, quietAvg);
    const ageBonus = 1 + Math.min(10, Y - pubYr) * 0.08;
    const score = (cY - quietAvg) * Math.min(6, ratio) * ageBonus;
    if (!bestSleeper || score > bestSleeper.score) {
      bestSleeper = { paper: p, quietAvg, score };
    }
  }

  let sleeper: TrajectoryHighlightSelection['sleeper'] = null;
  if (bestSleeper) {
    const p = bestSleeper.paper;
    usedIds.add(p.id);
    const pubYr = p.publicationYear!;
    const cY = Math.max(p.citationsInY, p.annualCountsByYear[Y] ?? 0);
    const series: Array<{ year: number; count: number }> = [];
    for (let yr = pubYr; yr <= Y; yr++) {
      series.push({
        year: yr,
        count: yr === Y ? cY : p.annualCountsByYear[yr] ?? 0,
      });
    }
    sleeper = {
      id: p.id,
      quietYearsAvg: Number(bestSleeper.quietAvg.toFixed(1)),
      yearlySeries: series,
    };
  }

  // 2. Breakout: strong year-over-year surge hitting a new (or near) annual peak
  // Safe even during a partial current year because surpassing full Y-1 by >= 1.5x is monotonically guaranteed.
  let bestBreakout: {
    paper: TrajectoryPaperInput;
    cY: number;
    cPrev1: number;
    abs: number;
    ratio: number;
    score: number;
  } | null = null;

  for (const p of papers) {
    if (usedIds.has(p.id)) continue;
    const pubYr = p.publicationYear;
    if (pubYr === null || pubYr > Y - 1) continue;
    const history = p.annualCountsByYear || {};
    const cY = getCompCitesInY(p);
    const cPrev1 =
      typeof history[Y - 1] === 'number' ? history[Y - 1] : p.citationsInPrevYear;
    if (cPrev1 === null || cPrev1 < 1 || cY <= cPrev1) continue;

    const abs = cY - cPrev1;
    const ratio = cY / cPrev1;
    let priorPeak = cPrev1;
    for (const [yrStr, cnt] of Object.entries(history)) {
      const yr = Number(yrStr);
      if (Number.isFinite(yr) && yr < Y) {
        priorPeak = Math.max(priorPeak, Number(cnt || 0));
      }
    }

    let qualifies = false;
    if (isCurrentYear) {
      if (pubYr === Y - 1) {
        qualifies = cPrev1 >= 5 && cY >= 20 && abs >= 12 && ratio >= 1.7;
      } else {
        qualifies = cY >= 6 && abs >= 5 && ratio >= 1.5 && cY >= priorPeak * 0.95;
      }
    } else if (isDemo) {
      qualifies = cY >= 4 && abs >= 3;
    } else if (pubYr === Y - 1) {
      qualifies = cPrev1 >= 5 && cY >= 20 && abs >= 12 && ratio >= 1.7;
    } else {
      qualifies = cY >= 5 && abs >= 4 && ratio >= 1.4 && cY >= priorPeak * 0.95;
    }

    if (!qualifies) continue;
    const score = abs * Math.min(4, ratio);
    if (!bestBreakout || score > bestBreakout.score) {
      bestBreakout = { paper: p, cY, cPrev1, abs, ratio, score };
    }
  }

  let breakout: TrajectoryHighlightSelection['breakout'] = null;
  if (bestBreakout) {
    usedIds.add(bestBreakout.paper.id);
    breakout = {
      id: bestBreakout.paper.id,
      citationsInY: bestBreakout.cY,
      citationsInPrevYear: bestBreakout.cPrev1,
      absoluteIncrease: bestBreakout.abs,
      percentIncrease:
        bestBreakout.cPrev1 >= 3
          ? Math.round((bestBreakout.abs / bestBreakout.cPrev1) * 100)
          : null,
      ratio: Number(bestBreakout.ratio.toFixed(2)),
    };
  }

  // 3. Evergreen: durable perennial classic (prefer >= 5 unbroken yrs @ >= 3/yr, fallback >= 4 yrs @ >= 2/yr)
  const findBestEvergreen = (minYears: number, minFloor: number) => {
    let best: {
      paper: TrajectoryPaperInput;
      streak: number;
      minIn: number;
      series: Array<{ year: number; count: number }>;
      score: number;
    } | null = null;

    for (const p of papers) {
      if (usedIds.has(p.id)) continue;
      const pubYr = p.publicationYear;
      if (pubYr === null || pubYr > Y - (minYears - 1)) continue;
      const history = p.annualCountsByYear;
      if (!history || Object.keys(history).length === 0) continue;

      const cYComp = getCompCitesInY(p);
      let streak = 0;
      let peak = 0;
      const series: Array<{ year: number; count: number }> = [];
      for (let yr = pubYr; yr <= Y; yr++) {
        const cnt = yr === Y ? cYComp : history[yr] ?? 0;
        peak = Math.max(peak, cnt);
        series.push({ year: yr, count: cnt });
        if (cnt >= minFloor) {
          streak++;
        } else {
          streak = 0;
        }
      }
      if (streak < minYears) continue;
      // Reject dying cliffs that have fallen below 20% of their peak
      if (cYComp < Math.max(minFloor, peak * 0.2)) continue;

      const streakVals: number[] = [];
      for (let yr = Y - streak + 1; yr <= Y; yr++) {
        streakVals.push(yr === Y ? cYComp : history[yr] ?? 0);
      }
      const minIn = Math.min(...streakVals);
      const maxIn = Math.max(...streakVals);
      const sortedVals = [...streakVals].sort((a, b) => a - b);
      const medIn = sortedVals[Math.floor(sortedVals.length / 2)];
      const score =
        streak * 7 +
        Math.log1p(minIn) * 22 +
        Math.log1p(medIn) * 14 +
        (minIn / Math.max(1, maxIn)) * 12;

      if (!best || score > best.score) {
        best = { paper: p, streak, minIn, series, score };
      }
    }
    return best;
  };

  const bestEvergreen = findBestEvergreen(5, 3) || findBestEvergreen(4, 2);
  let evergreen: TrajectoryHighlightSelection['evergreen'] = null;
  if (bestEvergreen) {
    evergreen = {
      id: bestEvergreen.paper.id,
      consecutiveYears: bestEvergreen.streak,
      minAnnualInStreak: bestEvergreen.minIn,
      yearlySeries: bestEvergreen.series,
    };
  }

  return { sleeper, breakout, evergreen };
}

export function computeMetrics(dataset: NormalizedDataset): ComputedMetricsBundle {
  const { targetYear: Y, isCurrentYear, works, researcher } = dataset;
  const primaryProvider: ProviderName = researcher.isDemo ? 'demo_fixture' : 'semantic_scholar';

  const baseCompleteness: MetricCompleteness = dataset.paginationTruncated
    ? 'truncated_pagination'
    : dataset.inspectedPapersCount < dataset.totalProfilePapersCount
      ? 'bounded_sample'
      : isCurrentYear
        ? 'partial_year'
        : 'complete';

  const workById = new Map<string, Work>();
  for (const w of works) {
    workById.set(w.id, w);
  }

  const researcherWorks = works.filter((w) => w.isResearcherWork);
  const publishedWorksInY = researcherWorks.filter((w) => w.publicationYear === Y);
  const earlierPublishedWorks = researcherWorks.filter(
    (w) => w.publicationYear !== null && w.publicationYear < Y
  );

  // Deduplicate citation edges per unique (citingWorkId, citedWorkId) pair
  const dedupedEdges = deduplicateCitationEdges(dataset.citationEdges);

  // Filter to qualifying edges in target year Y where citedWork is a researcher work
  // and citingPublicationYear === Y (unknown years already excluded or filtered here)
  const qualifyingEdgesInY = dedupedEdges.filter((e) => {
    const cited = workById.get(e.citedWorkId);
    const citing = workById.get(e.citingWorkId);
    if (!cited || !cited.isResearcherWork) return false;
    const yr = e.citingPublicationYear ?? citing?.publicationYear ?? null;
    return yr === Y;
  });

  const qualifyingEdgesInPrevYear = dedupedEdges.filter((e) => {
    const cited = workById.get(e.citedWorkId);
    const citing = workById.get(e.citingWorkId);
    if (!cited || !cited.isResearcherWork) return false;
    const yr = e.citingPublicationYear ?? citing?.publicationYear ?? null;
    return yr === Y - 1;
  });

  const citationLinksCountY = qualifyingEdgesInY.length;
  const distinctCitingSetY = new Set<string>(qualifyingEdgesInY.map((e) => e.citingWorkId));
  const distinctCitingPapersCountY = distinctCitingSetY.size;
  const selfCitationLinksCountY = qualifyingEdgesInY.filter((e) => e.provenance.isSelfCitation).length;
  const profileAnnualGraphTotalY: number | null = null;

  const coverageNoteBase = [
    isCurrentYear ? `Partial year (${Y} so far, retrieved ${dataset.retrievalCutoff.slice(0, 10)}).` : `Full calendar year ${Y}.`,
    dataset.paginationTruncated
      ? 'Pagination reached configured fetch cap; counts reflect retrieved Semantic Scholar pages.'
      : dataset.inspectedPapersCount < dataset.totalProfilePapersCount
        ? `Inspected top ${dataset.inspectedPapersCount} of ${dataset.totalProfilePapersCount} Semantic Scholar profile publications.`
        : 'All listed Semantic Scholar profile publications inspected.',
    dataset.excludedUnknownYearCitations > 0
      ? `Excluded ${dataset.excludedUnknownYearCitations} citing record(s) with missing publication year.`
      : '',
    'Self-citations are included by default.',
  ]
    .filter(Boolean)
    .join(' ');

  const metrics = new Map<string, Metric>();
  const evidencesGenerated: Evidence[] = [];

  function registerMetric(m: Metric): Metric {
    metrics.set(m.id, m);
    return m;
  }

  // 1. Core Year Overview Metrics
  registerMetric({
    id: 'metric_citation_links_y',
    key: 'citation_links_y',
    label: `${Y} Citation Links`,
    definition: `Unique (citing paper, researcher paper) citation links where the citing work was published in ${Y} (retrieved via Semantic Scholar).`,
    value: citationLinksCountY,
    numericValue: citationLinksCountY,
    formattedValue: String(citationLinksCountY),
    unit: 'citation links',
    targetWindow: String(Y),
    eligibleWorkIds: [...new Set(qualifyingEdgesInY.map((e) => e.citedWorkId))],
    sourceProvider: primaryProvider,
    completeness: baseCompleteness,
    coverageNote: coverageNoteBase,
  });

  registerMetric({
    id: 'metric_distinct_citing_papers_y',
    key: 'distinct_citing_papers_y',
    label: `${Y} Distinct Citing Papers`,
    definition: `Unique papers published in ${Y} that cited at least one of the researcher's works (counted once even if citing multiple works).`,
    value: distinctCitingPapersCountY,
    numericValue: distinctCitingPapersCountY,
    formattedValue: String(distinctCitingPapersCountY),
    unit: 'distinct citing papers',
    targetWindow: String(Y),
    eligibleWorkIds: [...distinctCitingSetY],
    sourceProvider: primaryProvider,
    completeness: baseCompleteness,
    coverageNote: coverageNoteBase,
  });

  registerMetric({
    id: 'metric_publications_in_y',
    key: 'publications_in_y',
    label: `${Y} New Publications`,
    definition: `Deduplicated researcher works with publication year ${Y}.`,
    value: publishedWorksInY.length,
    numericValue: publishedWorksInY.length,
    formattedValue: String(publishedWorksInY.length),
    unit: 'publications',
    targetWindow: String(Y),
    eligibleWorkIds: publishedWorksInY.map((w) => w.id),
    sourceProvider: primaryProvider,
    completeness: baseCompleteness,
    coverageNote: coverageNoteBase,
  });

  // 2. Per-paper citation statistics for Y and Y-1
  const paperStatsByWorkId = new Map<string, PaperYearStat>();
  for (const rw of researcherWorks) {
    const edgesForRwY = qualifyingEdgesInY.filter((e) => e.citedWorkId === rw.id);
    const citingIdsY = edgesForRwY.map((e) => e.citingWorkId);
    const countFromEdgesY = citingIdsY.length;
    const countFromHistoryY = rw.annualCountsByYear?.[Y];
    const citationsInY = Math.max(
      countFromEdgesY,
      typeof countFromHistoryY === 'number' ? countFromHistoryY : 0
    );

    const edgesForRwPrev = qualifyingEdgesInPrevYear.filter((e) => e.citedWorkId === rw.id);
    const countFromHistoryPrev = rw.annualCountsByYear?.[Y - 1];
    const citationsInPrevYear =
      typeof countFromHistoryPrev === 'number'
        ? countFromHistoryPrev
        : edgesForRwPrev.length > 0
          ? edgesForRwPrev.length
          : rw.publicationYear !== null && rw.publicationYear < Y
            ? 0
            : null;

    let absoluteIncrease: number | null = null;
    let percentIncrease: number | null = null;
    const comparableY =
      typeof countFromHistoryY === 'number' && countFromHistoryY > 0 ? countFromHistoryY : citationsInY;

    // For completed years, compute full YoY delta; for a partial current year, only report
    // proven monotonic surges where YTD citations have already surpassed the full previous year.
    if (
      citationsInPrevYear !== null &&
      rw.publicationYear !== null &&
      rw.publicationYear < Y &&
      (!isCurrentYear || comparableY > citationsInPrevYear)
    ) {
      absoluteIncrease = comparableY - citationsInPrevYear;
      // Documented baseline threshold: at least 3 citations in Y-1 to report a percentage
      if (citationsInPrevYear >= 3) {
        percentIncrease = Math.round(((comparableY - citationsInPrevYear) / citationsInPrevYear) * 100);
      }
    }

    paperStatsByWorkId.set(rw.id, {
      work: rw,
      citationsInY,
      citationsInPrevYear,
      citingWorkIdsInY: citingIdsY,
      absoluteIncrease,
      percentIncrease,
    });
  }

  // Biggest Hit in Y
  const sortedByY = [...paperStatsByWorkId.values()]
    .filter((s) => s.citationsInY > 0)
    .sort((a, b) => {
      if (b.citationsInY !== a.citationsInY) return b.citationsInY - a.citationsInY;
      return (b.work.lifetimeCitations || 0) - (a.work.lifetimeCitations || 0);
    });

  const biggestHit = sortedByY.length > 0 ? sortedByY[0] : null;
  if (biggestHit) {
    registerMetric({
      id: `metric_biggest_hit_${biggestHit.work.id}`,
      key: 'biggest_hit_citations_y',
      label: `Top Paper Citations in ${Y}`,
      definition: `Qualifying ${Y} citations to "${biggestHit.work.title}" (${biggestHit.work.publicationYear || 'n.d.'}).`,
      value: biggestHit.citationsInY,
      numericValue: biggestHit.citationsInY,
      formattedValue: String(biggestHit.citationsInY),
      unit: `citations in ${Y}`,
      targetWindow: String(Y),
      eligibleWorkIds: [biggestHit.work.id, ...biggestHit.citingWorkIdsInY],
      sourceProvider: primaryProvider,
      completeness: baseCompleteness,
      coverageNote: coverageNoteBase,
    });

    evidencesGenerated.push({
      id: `ev_count_hit_${biggestHit.work.id}`,
      type: 'citation_count_record',
      exactPassage: `"${biggestHit.work.title}" received ${biggestHit.citationsInY} qualifying citations from papers published in ${Y}.`,
      intentLabel: null,
      sourceWorkIds: [biggestHit.work.id, ...biggestHit.citingWorkIdsInY.slice(0, 5)],
      citedWorkId: biggestHit.work.id,
      sourceUrl: biggestHit.work.sourceLinks[0]?.url || researcher.canonicalUrl,
      locator: `${Y} Cited-by query`,
      provider: primaryProvider,
      retrievedAt: dataset.retrievalCutoff,
    });
  }

  // Pre-identify Deep Cut's primary work so Sleeper Hit, Breakout, and Evergreen showcase distinct papers
  const deepCutWorkId =
    [...paperStatsByWorkId.values()]
      .filter(
        (s) =>
          s.citationsInY >= 1 &&
          s.citingWorkIdsInY.length >= 1 &&
          s.work.publicationYear !== null &&
          s.work.publicationYear >= 1975 &&
          s.work.publicationYear <= Y - 4
      )
      .sort(
        (a, b) =>
          (a.work.publicationYear || Y) - (b.work.publicationYear || Y) ||
          b.citationsInY - a.citationsInY
      )[0]?.work.id ?? null;

  const trajectoryInputs: TrajectoryPaperInput[] = [...paperStatsByWorkId.values()].map((s) => ({
    id: s.work.id,
    publicationYear: s.work.publicationYear,
    annualCountsByYear: s.work.annualCountsByYear || {},
    citationsInY: s.citationsInY,
    citationsInPrevYear: s.citationsInPrevYear,
  }));

  const trajectoryHighlights = selectTrajectoryHighlights(trajectoryInputs, Y, {
    isCurrentYear,
    isDemo: Boolean(researcher.isDemo),
    excludedIds: deepCutWorkId ? [deepCutWorkId] : [],
  });

  // Breakout (Fastest-surging paper: works on completed years AND monotonic YTD surges in partial current years)
  let breakoutCandidate: PaperYearStat | null = null;
  if (trajectoryHighlights.breakout) {
    const brHit = trajectoryHighlights.breakout;
    const baseStat = paperStatsByWorkId.get(brHit.id);
    if (baseStat) {
      breakoutCandidate = {
        ...baseStat,
        citationsInPrevYear: brHit.citationsInPrevYear,
        absoluteIncrease: brHit.absoluteIncrease,
        percentIncrease: brHit.percentIncrease,
      };
      registerMetric({
        id: `metric_breakout_${breakoutCandidate.work.id}`,
        key: 'breakout_increase',
        label: `Year-over-Year Citation Surge (${Y - 1} to ${Y})`,
        definition: `Proven increase in annual citations for "${breakoutCandidate.work.title}": ${brHit.citationsInY} in ${Y} vs ${brHit.citationsInPrevYear} in ${Y - 1} (${brHit.ratio.toFixed(1)}×).`,
        value: brHit.absoluteIncrease,
        numericValue: brHit.absoluteIncrease,
        formattedValue: `+${brHit.absoluteIncrease}`,
        unit: 'additional annual citations',
        targetWindow: `${Y - 1} vs ${Y}`,
        eligibleWorkIds: [breakoutCandidate.work.id],
        sourceProvider: primaryProvider,
        completeness: baseCompleteness,
        coverageNote:
          brHit.percentIncrease !== null
            ? `${coverageNoteBase} Baseline threshold (>=3 citations in ${Y - 1}) met: +${brHit.percentIncrease}%.`
            : `${coverageNoteBase} Percentage growth omitted because ${Y - 1} baseline (${brHit.citationsInPrevYear}) is below the 3-citation threshold.`,
      });
    }
  }

  // Sleeper Hit: paper at least 4 years old (pubYear <= Y - 4) with quiet/dipping Y-2..Y-1 and sharp resurgence in Y
  let sleeperHitCandidate: ComputedMetricsBundle['sleeperHitCandidate'] = null;
  if (trajectoryHighlights.sleeper) {
    const slHit = trajectoryHighlights.sleeper;
    const stat = paperStatsByWorkId.get(slHit.id);
    if (stat) {
      const pubYr = stat.work.publicationYear || Y - 4;
      sleeperHitCandidate = {
        stat,
        quietYearsAvg: slHit.quietYearsAvg,
        yearlySeries: slHit.yearlySeries,
      };
      registerMetric({
        id: `metric_sleeper_${stat.work.id}`,
        key: 'sleeper_hit_resurgence',
        label: `Sleeper Hit Resurgence in ${Y}`,
        definition: `Citations in ${Y} (${stat.citationsInY}) compared to ${Y - 2}–${Y - 1} average (${slHit.quietYearsAvg.toFixed(1)}/yr) for ${pubYr} paper "${stat.work.title}".`,
        value: stat.citationsInY,
        numericValue: stat.citationsInY,
        formattedValue: `${stat.citationsInY} in ${Y} (vs ${slHit.quietYearsAvg.toFixed(1)}/yr)`,
        unit: 'citations',
        targetWindow: `${pubYr}–${Y}`,
        eligibleWorkIds: [stat.work.id],
        sourceProvider: primaryProvider,
        completeness: baseCompleteness,
        coverageNote: coverageNoteBase,
      });
    }
  }

  // Evergreen: durable perennial classic with an unbroken multi-year citation streak through Y
  let evergreenCandidate: ComputedMetricsBundle['evergreenCandidate'] = null;
  if (trajectoryHighlights.evergreen) {
    const evHit = trajectoryHighlights.evergreen;
    const rw = workById.get(evHit.id);
    if (rw) {
      evergreenCandidate = {
        work: rw,
        consecutiveYears: evHit.consecutiveYears,
        yearlySeries: evHit.yearlySeries,
      };
      registerMetric({
        id: `metric_evergreen_${rw.id}`,
        key: 'evergreen_streak_years',
        label: 'Sustained Citation Streak',
        definition: `Consecutive years through ${Y} with sustained annual citations (min ${evHit.minAnnualInStreak}/yr) for "${rw.title}".`,
        value: evHit.consecutiveYears,
        numericValue: evHit.consecutiveYears,
        formattedValue: `${evHit.consecutiveYears} years`,
        unit: 'consecutive years',
        targetWindow: `${Y - evHit.consecutiveYears + 1}–${Y}`,
        eligibleWorkIds: [rw.id],
        sourceProvider: primaryProvider,
        completeness: baseCompleteness,
        coverageNote: coverageNoteBase,
      });
    }
  }

  // Archive / Back Catalog: Publication-year breakdown of Y citation links,
  // tracking how much flows to papers at least 5 years old (pubYear <= Y - 5) vs recent work.
  let backCatalogStat: ComputedMetricsBundle['backCatalogStat'] = null;
  const datedEdgesInY = qualifyingEdgesInY.filter((e) => {
    const w = workById.get(e.citedWorkId);
    return Boolean(w && w.publicationYear !== null);
  });
  const distinctCitedYears = new Set<number>();
  for (const e of datedEdgesInY) {
    const py = workById.get(e.citedWorkId)?.publicationYear;
    if (py !== null && py !== undefined) distinctCitedYears.add(py);
  }
  const oldEdges = datedEdgesInY.filter((e) => {
    const w = workById.get(e.citedWorkId);
    return w && w.publicationYear !== null && w.publicationYear <= Y - 5;
  });
  if (distinctCitedYears.size >= 3 || (citationLinksCountY >= 4 && oldEdges.length >= 2)) {
    const totalLinksCount = datedEdgesInY.length > 0 ? datedEdgesInY.length : citationLinksCountY;
    const sharePercent = Math.round((oldEdges.length / Math.max(1, totalLinksCount)) * 100);
    const oldWorkIds = [...new Set(oldEdges.map((e) => e.citedWorkId))];
    const citedWorkIds = [...new Set(datedEdgesInY.map((e) => e.citedWorkId))];
    backCatalogStat = {
      oldLinksCount: oldEdges.length,
      totalLinksCount,
      sharePercent,
      oldWorkIds,
      citedWorkIds,
      distinctCitedYearsCount: distinctCitedYears.size,
    };
    registerMetric({
      id: 'metric_back_catalog_share',
      key: 'back_catalog_share_percent',
      label: `Back Catalog Share (${Y})`,
      definition: `Share of ${Y} dated citation links (${oldEdges.length} of ${totalLinksCount}) citing researcher works published in or before ${Y - 5}, spanning ${distinctCitedYears.size} publication years.`,
      value: sharePercent,
      numericValue: sharePercent,
      formattedValue: `${sharePercent}%`,
      unit: '% of citation links',
      targetWindow: String(Y),
      eligibleWorkIds: oldWorkIds.length > 0 ? oldWorkIds : citedWorkIds,
      sourceProvider: primaryProvider,
      completeness: baseCompleteness,
      coverageNote: coverageNoteBase,
    });
  }

  // Double Feature: Pairs of researcher works co-cited by the same citing work in Y
  const citedByCitingWork = new Map<string, string[]>();
  for (const edge of qualifyingEdgesInY) {
    const list = citedByCitingWork.get(edge.citingWorkId) || [];
    if (!list.includes(edge.citedWorkId)) list.push(edge.citedWorkId);
    citedByCitingWork.set(edge.citingWorkId, list);
  }

  const pairMap = new Map<string, { a: string; b: string; citingIds: string[] }>();
  for (const [citingId, citedIds] of citedByCitingWork.entries()) {
    if (citedIds.length < 2) continue;
    const sorted = [...citedIds].sort();
    for (let i = 0; i < sorted.length; i++) {
      for (let j = i + 1; j < sorted.length; j++) {
        const key = `${sorted[i]}||${sorted[j]}`;
        const entry = pairMap.get(key) || { a: sorted[i], b: sorted[j], citingIds: [] };
        entry.citingIds.push(citingId);
        pairMap.set(key, entry);
      }
    }
  }

  const coCitationPairs: CoCitationPairStat[] = [];
  for (const entry of pairMap.values()) {
    if (entry.citingIds.length >= 2) {
      const workA = workById.get(entry.a);
      const workB = workById.get(entry.b);
      if (workA && workB) {
        coCitationPairs.push({
          workA,
          workB,
          coCitingWorkIds: entry.citingIds,
          count: entry.citingIds.length,
        });
      }
    }
  }
  coCitationPairs.sort((a, b) => b.count - a.count);

  if (coCitationPairs.length > 0) {
    const topPair = coCitationPairs[0];
    registerMetric({
      id: 'metric_double_feature_count',
      key: 'double_feature_cocitations',
      label: `Co-Citations in ${Y}`,
      definition: `Distinct ${Y} citing works that cited both "${topPair.workA.title}" and "${topPair.workB.title}" together.`,
      value: topPair.count,
      numericValue: topPair.count,
      formattedValue: `${topPair.count} citing papers`,
      unit: 'co-citing papers',
      targetWindow: String(Y),
      eligibleWorkIds: [topPair.workA.id, topPair.workB.id, ...topPair.coCitingWorkIds],
      sourceProvider: primaryProvider,
      completeness: baseCompleteness,
      coverageNote: coverageNoteBase,
    });
    evidencesGenerated.push({
      id: `ev_cocite_${topPair.workA.id}_${topPair.workB.id}`,
      type: 'co_citation',
      exactPassage: `${topPair.count} distinct papers published in ${Y} cited both "${topPair.workA.title}" (${topPair.workA.publicationYear}) and "${topPair.workB.title}" (${topPair.workB.publicationYear}).`,
      intentLabel: null,
      sourceWorkIds: [topPair.workA.id, topPair.workB.id, ...topPair.coCitingWorkIds],
      sourceUrl: topPair.workA.sourceLinks[0]?.url || researcher.canonicalUrl,
      locator: `${Y} Co-citation Graph`,
      provider: primaryProvider,
      retrievedAt: dataset.retrievalCutoff,
    });
  }

  // Collaborators: New collaboration & Reunion (Full first+last disambiguation + excluding compiled proceedings/mega-volumes!)
  function isCompiledProceedingsOrMegaVolume(w: Work): boolean {
    const t = (w.title || '').trim();
    if (
      /^(proceedings of|findings of|abstracts of|companion proceedings|tutorial abstracts|demonstration abstracts|book of abstracts|volume \d+)/i.test(
        t
      )
    ) {
      return true;
    }
    if (w.authors.length > 35) return true;
    return false;
  }

  function parseAuthorIdentity(raw: string): {
    first: string;
    firstInitial: string;
    last: string;
    display: string;
  } | null {
    const cleaned = (raw || '').trim();
    if (!cleaned) return null;
    const tokens = cleaned
      .toLowerCase()
      .replace(/\./g, ' ')
      .replace(/[^a-z\s'-]/g, ' ')
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    if (tokens.length < 2) return null;
    const first = tokens[0].replace(/^['-]+|['-]+$/g, '');
    const last = tokens[tokens.length - 1].replace(/^['-]+|['-]+$/g, '');
    if (!first || last.length < 2) return null;
    return { first, firstInitial: first[0], last, display: cleaned };
  }

  const researcherIdentity = parseAuthorIdentity(researcher.name);
  const researcherSelfLasts = extractAuthorLastNames([researcher.name]);
  const isSelfAuthor = (parsed: { first: string; firstInitial: string; last: string }): boolean => {
    if (!researcherSelfLasts.has(parsed.last)) return false;
    if (!researcherIdentity) return true;
    // Only treat as self if first initial matches (so e.g. a coauthor with the same surname isn't dropped)
    return parsed.firstInitial === researcherIdentity.firstInitial;
  };

  const collabWorks = researcherWorks.filter(
    (w) => w.publicationYear !== null && !isCompiledProceedingsOrMegaVolume(w)
  );

  // Pass 1: Catalog all explicit full-first-name identities per (firstInitial, last)
  const fullFirstsByInitLast = new Map<string, Set<string>>();
  for (const w of collabWorks) {
    for (const rawAuthor of w.authors) {
      const p = parseAuthorIdentity(rawAuthor);
      if (!p || isSelfAuthor(p)) continue;
      if (p.first.length >= 2) {
        const initKey = `${p.firstInitial}_${p.last}`;
        const set = fullFirstsByInitLast.get(initKey) || new Set<string>();
        set.add(p.first);
        fullFirstsByInitLast.set(initKey, set);
      }
    }
  }

  function resolveCoauthorKey(parsed: { first: string; firstInitial: string; last: string }): string {
    if (parsed.first.length >= 2) {
      return `full:${parsed.first}_${parsed.last}`;
    }
    // Initial-only (e.g. "I. Dagan"): merge into a full name ONLY if uniquely one full first name exists for (i, dagan)
    const initKey = `${parsed.firstInitial}_${parsed.last}`;
    const candidates = fullFirstsByInitLast.get(initKey);
    if (candidates && candidates.size === 1) {
      const onlyFullFirst = [...candidates][0];
      return `full:${onlyFullFirst}_${parsed.last}`;
    }
    return `init:${initKey}`;
  }

  const coauthorHistory = new Map<
    string,
    { displayName: string; papersInY: Work[]; earlierYears: Set<number>; earlierPapers: Work[] }
  >();

  for (const w of collabWorks) {
    if (w.publicationYear === null) continue;
    const seenKeysOnWork = new Set<string>();
    for (const rawAuthor of w.authors) {
      const parsed = parseAuthorIdentity(rawAuthor);
      if (!parsed || isSelfAuthor(parsed)) continue;
      const key = resolveCoauthorKey(parsed);
      if (seenKeysOnWork.has(key)) continue;
      seenKeysOnWork.add(key);

      const rec = coauthorHistory.get(key) || {
        displayName: parsed.display,
        papersInY: [],
        earlierYears: new Set<number>(),
        earlierPapers: [],
      };
      // Prefer full first name over abbreviated initial (e.g. "Ido Dagan" over "I. Dagan")
      const curParsed = parseAuthorIdentity(rec.displayName);
      const curHasFullFirst = Boolean(curParsed && curParsed.first.length >= 2);
      const newHasFullFirst = parsed.first.length >= 2;
      if (
        (newHasFullFirst && !curHasFullFirst) ||
        (newHasFullFirst === curHasFullFirst && parsed.display.length > rec.displayName.length)
      ) {
        rec.displayName = parsed.display;
      }
      if (w.publicationYear === Y) {
        if (!rec.papersInY.some((p) => p.id === w.id)) {
          rec.papersInY.push(w);
        }
      } else if (w.publicationYear < Y) {
        rec.earlierYears.add(w.publicationYear);
        if (!rec.earlierPapers.some((p) => p.id === w.id)) {
          rec.earlierPapers.push(w);
        }
      }
      coauthorHistory.set(key, rec);
    }
  }

  const newCollaborators: CoauthorStat[] = [];
  const reunionCollaborators: CoauthorStat[] = [];

  for (const [key, rec] of coauthorHistory.entries()) {
    if (rec.papersInY.length === 0) continue;
    const earlierSorted = [...rec.earlierYears].sort((a, b) => a - b);
    if (earlierSorted.length === 0) {
      newCollaborators.push({
        displayName: rec.displayName,
        normalizedLast: key,
        papersInY: rec.papersInY,
        earlierYears: [],
        earlierPapers: [],
        gapYears: null,
      });
    } else {
      const mostRecentEarlier = earlierSorted[earlierSorted.length - 1];
      const gap = Y - mostRecentEarlier;
      if (gap >= 3) {
        const prevEraPapers = rec.earlierPapers
          .filter((p) => p.publicationYear === mostRecentEarlier)
          .slice(0, 3);
        reunionCollaborators.push({
          displayName: rec.displayName,
          normalizedLast: key,
          papersInY: rec.papersInY,
          earlierYears: earlierSorted,
          earlierPapers: prevEraPapers,
          gapYears: gap,
        });
      }
    }
  }

  reunionCollaborators.sort((a, b) => (b.gapYears || 0) - (a.gapYears || 0));

  if (newCollaborators.length > 0 && earlierPublishedWorks.length >= 2) {
    const workIds = [...new Set(newCollaborators.flatMap((c) => c.papersInY.map((p) => p.id)))];
    registerMetric({
      id: 'metric_new_collaborators_y',
      key: 'new_collaborators_y',
      label: `New Coauthors in ${Y}`,
      definition: `Coauthors on ${Y} publications who do not appear on the ${earlierPublishedWorks.length} earlier indexed profile publications.`,
      value: newCollaborators.length,
      numericValue: newCollaborators.length,
      formattedValue: String(newCollaborators.length),
      unit: 'coauthors',
      targetWindow: String(Y),
      eligibleWorkIds: workIds,
      sourceProvider: primaryProvider,
      completeness: baseCompleteness,
      coverageNote: `${coverageNoteBase} Compared against ${earlierPublishedWorks.length} earlier indexed publications.`,
    });
    evidencesGenerated.push({
      id: 'ev_coauthor_new',
      type: 'coauthor_history',
      exactPassage: `Coauthors appearing on ${Y} works (${newCollaborators.map((c) => c.displayName).join(', ')}) were not listed on the ${earlierPublishedWorks.length} earlier indexed profile works.`,
      intentLabel: null,
      sourceWorkIds: workIds,
      sourceUrl: researcher.canonicalUrl,
      locator: 'Indexed Publication Author Lists',
      provider: primaryProvider,
      retrievedAt: dataset.retrievalCutoff,
    });
  }

  if (reunionCollaborators.length > 0) {
    const topReunion = reunionCollaborators[0];
    const lastYr = topReunion.earlierYears[topReunion.earlierYears.length - 1];
    const workIds = topReunion.papersInY.map((p) => p.id);
    registerMetric({
      id: 'metric_reunion_gap_years',
      key: 'reunion_gap_years',
      label: `Coauthor Reunion Gap (${topReunion.displayName})`,
      definition: `Years between previous indexed joint publication (${lastYr}) and new ${Y} joint publication with ${topReunion.displayName}.`,
      value: topReunion.gapYears!,
      numericValue: topReunion.gapYears!,
      formattedValue: `${topReunion.gapYears} years`,
      unit: 'years between joint papers',
      targetWindow: `${lastYr}–${Y}`,
      eligibleWorkIds: workIds,
      sourceProvider: primaryProvider,
      completeness: baseCompleteness,
      coverageNote: coverageNoteBase,
    });
    evidencesGenerated.push({
      id: `ev_reunion_${topReunion.normalizedLast}`,
      type: 'coauthor_history',
      exactPassage: `Joint publication with ${topReunion.displayName} in ${Y} follows earlier indexed joint work in ${lastYr} (${topReunion.gapYears}-year interval).`,
      intentLabel: null,
      sourceWorkIds: workIds,
      sourceUrl: topReunion.papersInY[0]?.sourceLinks[0]?.url || researcher.canonicalUrl,
      locator: 'Indexed Coauthor Timeline',
      provider: primaryProvider,
      retrievedAt: dataset.retrievalCutoff,
    });
  }

  // Research Passport: Citing-author affiliation countries in Y (with per-country sample works & farthest lab distance!)
  const COUNTRY_CENTROIDS: Record<string, [number, number]> = {
    'United States': [39, -98],
    Canada: [56, -106],
    Mexico: [23, -102],
    Brazil: [-14, -51],
    Argentina: [-38, -63],
    Chile: [-35, -71],
    Colombia: [4, -72],
    Peru: [-9, -75],
    Ecuador: [-1.8, -78.1],
    Uruguay: [-32.5, -55.7],
    Venezuela: [6.4, -66.6],
    Bolivia: [-16.3, -63.6],
    Paraguay: [-23.4, -58.4],
    Panama: [8.5, -80.8],
    'Costa Rica': [9.7, -83.8],
    Cuba: [21.5, -77.8],
    'Dominican Republic': [18.7, -70.2],
    Guatemala: [15.8, -90.2],
    Jamaica: [18.1, -77.3],
    'Puerto Rico': [18.2, -66.5],
    'United Kingdom': [54, -2],
    Ireland: [53, -8],
    France: [46, 2],
    Germany: [51, 10],
    Switzerland: [47, 8],
    Netherlands: [52, 5],
    Belgium: [50.5, 4.5],
    Luxembourg: [49.8, 6.1],
    Spain: [40, -4],
    Portugal: [39, -8],
    Italy: [42, 12.5],
    Austria: [47.5, 14],
    Poland: [52, 19],
    Czechia: [49.8, 15.5],
    Slovakia: [48.7, 19.7],
    Greece: [39, 22],
    Sweden: [60, 18],
    Norway: [61, 8],
    Denmark: [56, 9.5],
    Finland: [62, 26],
    Iceland: [65, -19],
    Estonia: [58.6, 25.0],
    Latvia: [56.9, 24.6],
    Lithuania: [55.2, 23.9],
    Ukraine: [49, 32],
    Belarus: [53.7, 27.9],
    Romania: [46, 25],
    Bulgaria: [42.7, 25.5],
    Hungary: [47, 19],
    Croatia: [45.1, 15.2],
    Serbia: [44.0, 21.0],
    Slovenia: [46.1, 14.9],
    'Bosnia & Herzegovina': [43.9, 17.7],
    Albania: [41.1, 20.2],
    Cyprus: [35.1, 33.4],
    Malta: [35.9, 14.4],
    Russia: [61.5, 95.0],
    Turkey: [39, 35],
    Türkiye: [39, 35],
    Georgia: [42.3, 43.4],
    Armenia: [40.1, 45.0],
    Azerbaijan: [40.1, 47.6],
    Israel: [31.5, 35],
    Palestine: [31.9, 35.2],
    Jordan: [31.2, 36.5],
    Lebanon: [33.9, 35.8],
    'Saudi Arabia': [24, 45],
    'United Arab Emirates': [24, 54],
    Qatar: [25.3, 51.2],
    Kuwait: [29.3, 47.5],
    Bahrain: [26.0, 50.5],
    Oman: [21.5, 55.9],
    Iraq: [33.2, 43.7],
    Iran: [32.4, 53.7],
    Egypt: [26, 30],
    Morocco: [32, -5],
    Tunisia: [33.9, 9.5],
    Algeria: [28.0, 1.7],
    Libya: [26.3, 17.2],
    Sudan: [12.9, 30.2],
    Nigeria: [9, 8],
    Ghana: [7.9, -1.0],
    Senegal: [14.5, -14.5],
    'Côte d’Ivoire': [7.5, -5.5],
    Cameroon: [7.4, 12.4],
    Ethiopia: [9.1, 40.5],
    Kenya: [-0.02, 37.9],
    Tanzania: [-6.4, 34.9],
    Uganda: [1.4, 32.3],
    Rwanda: [-1.9, 29.9],
    'DR Congo': [-4.0, 21.8],
    Angola: [-11.2, 17.9],
    Zambia: [-13.1, 27.8],
    Zimbabwe: [-19.0, 29.2],
    Botswana: [-22.3, 24.7],
    Namibia: [-22.9, 18.5],
    Mozambique: [-18.7, 35.5],
    Madagascar: [-18.8, 46.9],
    'South Africa': [-30, 25],
    India: [21, 78],
    Pakistan: [30, 69],
    Bangladesh: [24, 90],
    'Sri Lanka': [7.9, 80.8],
    Nepal: [28.4, 84.1],
    Kazakhstan: [48.0, 66.9],
    Uzbekistan: [41.4, 64.6],
    Mongolia: [46.9, 103.8],
    China: [35, 104],
    Taiwan: [23.7, 121],
    'Hong Kong': [22.3, 114.2],
    Macao: [22.2, 113.5],
    Singapore: [1.3, 103.8],
    Malaysia: [4, 102],
    'South Korea': [36, 128],
    Japan: [36, 138],
    Thailand: [15, 101],
    Vietnam: [16, 108],
    Myanmar: [21.9, 95.9],
    Cambodia: [12.6, 104.9],
    Indonesia: [-2, 118],
    Philippines: [13, 122],
    Australia: [-25, 134],
    'New Zealand': [-41, 174],
    Fiji: [-17.7, 178.1],
  };

  function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
    const toRad = (d: number) => (d * Math.PI) / 180;
    const dLat = toRad(lat2 - lat1);
    const dLon = toRad(lon2 - lon1);
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
    return Math.round(6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
  }

  function inferHomeCountry(affiliationText: string | null | undefined): string | null {
    const aff = (affiliationText || '').toLowerCase();
    if (!aff) return null;
    if (/jerusalem|hebrew|tel aviv|technion|weizmann|bar-ilan|haifa|ben-gurion|israel/i.test(aff)) return 'Israel';
    if (/washington|stanford|mit|berkeley|cmu|carnegie|allen institute|ai2|harvard|yale|princeton|columbia|cornell|nyu|ucla|ucsd|caltech|nvidia|google|meta|openai|anthropic|microsoft|seattle|new york|boston|california|texas|usa|united states/i.test(aff)) return 'United States';
    if (/oxford|cambridge|edinburgh|ucl|imperial|london|manchester|deepmind|uk|united kingdom/i.test(aff)) return 'United Kingdom';
    if (/toronto|montreal|mcgill|waterloo|mila|ubc|alberta|canada/i.test(aff)) return 'Canada';
    if (/eth zurich|epfl|zurich|lausanne|switzerland/i.test(aff)) return 'Switzerland';
    if (/max planck|munich|tubingen|tübingen|berlin|heidelberg|saarland|germany/i.test(aff)) return 'Germany';
    if (/paris|inria|sorbonne|cnrs|france/i.test(aff)) return 'France';
    if (/tsinghua|peking|fudan|shanghai|beijing|zhejiang|china/i.test(aff)) return 'China';
    if (/tokyo|kyoto|riken|japan/i.test(aff)) return 'Japan';
    if (/kaist|seoul|korea/i.test(aff)) return 'South Korea';
    if (/nus|ntu|singapore/i.test(aff)) return 'Singapore';
    if (/melbourne|sydney|anu|australia/i.test(aff)) return 'Australia';
    if (/iit|iisc|india/i.test(aff)) return 'India';
    for (const cName of Object.keys(COUNTRY_CENTROIDS)) {
      if (aff.includes(cName.toLowerCase())) return cName;
    }
    return null;
  }

  const countryMap = new Map<string, string[]>();
  for (const citingId of distinctCitingSetY) {
    const cw = workById.get(citingId);
    if (!cw || cw.authorCountries.length === 0) continue;
    const normalizedCountries = [
      ...new Set(cw.authorCountries.map((c) => countryCodeToName(c)).filter(Boolean)),
    ];
    cw.authorCountries = normalizedCountries;
    for (const country of normalizedCountries) {
      const list = countryMap.get(country) || [];
      list.push(cw.id);
      countryMap.set(country, list);
    }
  }
  function pickInstitutionForCountry(w: Work | undefined | null, country: string): string | null {
    if (!w) return null;
    const byC = w.authorInstitutionsByCountry;
    if (byC) {
      const exact = byC[country];
      if (exact && exact.length > 0) return exact[0];
      const lowerTarget = country.toLowerCase();
      for (const [k, list] of Object.entries(byC)) {
        if (countryCodeToName(k).toLowerCase() === lowerTarget && list.length > 0) {
          return list[0];
        }
      }
    }
    // Safe fallback ONLY if this paper's authors are exclusively in this single country!
    if (
      w.authorCountries.length === 1 &&
      countryCodeToName(w.authorCountries[0]).toLowerCase() === country.toLowerCase() &&
      w.authorInstitutions &&
      w.authorInstitutions.length > 0
    ) {
      return w.authorInstitutions[0];
    }
    return null;
  }

  const countryStats: CountryStat[] = [...countryMap.entries()]
    .map(([country, citingWorkIds]) => {
      // Prioritize sample works that have an explicit verified institution in THIS country!
      const orderedIds = [...citingWorkIds].sort((aId, bId) => {
        const aHas = pickInstitutionForCountry(workById.get(aId), country) ? 1 : 0;
        const bHas = pickInstitutionForCountry(workById.get(bId), country) ? 1 : 0;
        return bHas - aHas;
      });
      return {
        country,
        citingWorkIds: orderedIds,
        count: orderedIds.length,
        sampleWorks: orderedIds.slice(0, 3).map((wid) => {
          const w = workById.get(wid);
          return {
            id: wid,
            title: w?.title || '',
            institution: pickInstitutionForCountry(w, country),
            url: w?.sourceLinks?.[0]?.url || null,
          };
        }),
      };
    })
    .sort((a, b) => b.count - a.count);

  // Verified City-Level Geolocation Stats (ONLY strictly ROR-verified institutions with city + coords!)
  const cityAggMap = new Map<
    string,
    {
      city: string;
      region: string | null;
      country: string;
      lat: number;
      lon: number;
      paperIds: Set<string>;
      instCounts: Map<string, number>;
      sampleTitle: string | null;
      sampleUrl: string | null;
    }
  >();

  for (const citingId of distinctCitingSetY) {
    const cw = workById.get(citingId);
    if (!cw || !cw.authorCityLocations || cw.authorCityLocations.length === 0) continue;
    const seenInstInCityOnWork = new Set<string>();
    for (const loc of cw.authorCityLocations) {
      if (!loc.city || !loc.country || !Number.isFinite(loc.lat) || !Number.isFinite(loc.lon)) continue;
      const cityKey = `${loc.city.toLowerCase()}::${loc.country.toLowerCase()}`;
      let rec = cityAggMap.get(cityKey);
      if (!rec) {
        rec = {
          city: loc.city,
          region: loc.region || null,
          country: loc.country,
          lat: loc.lat,
          lon: loc.lon,
          paperIds: new Set<string>(),
          instCounts: new Map<string, number>(),
          sampleTitle: cw.title || null,
          sampleUrl: cw.sourceLinks?.[0]?.url || null,
        };
        cityAggMap.set(cityKey, rec);
      }
      rec.paperIds.add(cw.id);
      if (loc.institution) {
        const instDedupKey = `${cityKey}::${loc.institution.toLowerCase()}`;
        if (!seenInstInCityOnWork.has(instDedupKey)) {
          seenInstInCityOnWork.add(instDedupKey);
          rec.instCounts.set(loc.institution, (rec.instCounts.get(loc.institution) || 0) + 1);
        }
      }
    }
  }

  const cityStats: CityGeoStat[] = [...cityAggMap.values()]
    .map((rec) => ({
      city: rec.city,
      region: rec.region,
      country: rec.country,
      lat: rec.lat,
      lon: rec.lon,
      count: rec.paperIds.size,
      institutions: [...rec.instCounts.entries()]
        .map(([name, count]) => ({ name, count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 5),
      sampleTitle: rec.sampleTitle,
      sampleUrl: rec.sampleUrl,
    }))
    .sort((a, b) => b.count - a.count);

  let farthestLabStat: FarthestLabStat | null = null;
  const homeCountry = inferHomeCountry(
    [researcher.affiliation || '', ...(researcher.affiliations || [])].join(' ')
  );
  if (homeCountry && COUNTRY_CENTROIDS[homeCountry] && countryStats.length >= 2) {
    const [hLat, hLon] = COUNTRY_CENTROIDS[homeCountry];
    let bestFar: FarthestLabStat | null = null;
    for (const cs of countryStats) {
      if (cs.country === homeCountry) continue;
      const coords = COUNTRY_CENTROIDS[cs.country];
      if (!coords) continue;
      const dist = haversineKm(hLat, hLon, coords[0], coords[1]);
      if (dist >= 2500 && (!bestFar || dist > bestFar.distanceKm)) {
        const sampleW = workById.get(cs.citingWorkIds[0]) || null;
        bestFar = {
          homeCountry,
          farthestCountry: cs.country,
          distanceKm: dist,
          sampleWork: sampleW,
          sampleInstitution: pickInstitutionForCountry(sampleW, cs.country),
        };
      }
    }
    farthestLabStat = bestFar;
  }

  if (countryStats.length >= 2) {
    const geoProvider: ProviderName = researcher.isDemo ? 'demo_fixture' : 'openalex';
    const allGeoWorkIds = [...new Set(countryStats.flatMap((c) => c.citingWorkIds))];
    registerMetric({
      id: 'metric_citing_affiliation_countries',
      key: 'citing_affiliation_countries',
      label: `Citing-Author Affiliation Countries (${Y})`,
      definition: `Distinct countries recorded in institutional affiliations of authors on ${Y} citing papers (measures author institutional geography, not reader locations).`,
      value: countryStats.length,
      numericValue: countryStats.length,
      formattedValue: `${countryStats.length} countries`,
      unit: 'countries',
      targetWindow: String(Y),
      eligibleWorkIds: allGeoWorkIds,
      sourceProvider: geoProvider,
      completeness: 'bounded_sample',
      coverageNote: `Based on ${allGeoWorkIds.length} of ${distinctCitingPapersCountY} citing papers in ${Y} with resolved OpenAlex/institutional country metadata.`,
    });
  }

  // =========================================================================
  // NEW PERSONAL DISCOVERY METRICS (Domain-Agnostic & Fun!)
  // =========================================================================

  // A. Secret Superfan: Non-coauthor researcher who cited the most distinct papers of yours in Y!
  let secretSuperfanStat: SecretSuperfanStat | null = null;
  if (qualifyingEdgesInY.length >= 2) {
    const historicalCoauthorKeys = new Set<string>([...researcherSelfLasts]);
    const historicalFullNames = new Set<string>([researcher.name.toLowerCase().trim()]);
    for (const rw of researcherWorks) {
      for (const a of rw.authors) {
        const lower = a.toLowerCase().trim();
        if (lower) historicalFullNames.add(lower);
        for (const l of extractAuthorLastNames([a])) {
          historicalCoauthorKeys.add(l);
        }
      }
    }

    const fanMap = new Map<
      string,
      {
        displayName: string;
        citedWorkIds: Set<string>;
        citingWorkIds: Set<string>;
        institutions: string[];
        countries: string[];
      }
    >();

    for (const edge of qualifyingEdgesInY) {
      if (edge.provenance.isSelfCitation) continue;
      const cw = workById.get(edge.citingWorkId);
      if (!cw || cw.authors.length === 0 || cw.authors.length > 22) continue;
      for (const rawAuthor of cw.authors) {
        const cleaned = rawAuthor.replace(/\s+/g, ' ').trim();
        const parts = cleaned.split(/\s+/);
        if (parts.length < 2 || cleaned.length < 5) continue;
        if (/^(et al|scale ai|team|group|consortium|anonymous)/i.test(cleaned)) continue;
        const lower = cleaned.toLowerCase();
        if (historicalFullNames.has(lower)) continue;
        const last = [...extractAuthorLastNames([cleaned])][0] || '';
        if (!last || last.length < 3 || historicalCoauthorKeys.has(last)) continue;

        const key = `${parts[0][0]?.toLowerCase() || ''}_${last}`;
        const entry = fanMap.get(key) || {
          displayName: cleaned,
          citedWorkIds: new Set<string>(),
          citingWorkIds: new Set<string>(),
          institutions: [],
          countries: [],
        };
        if (cleaned.length > entry.displayName.length) entry.displayName = cleaned;
        entry.citedWorkIds.add(edge.citedWorkId);
        entry.citingWorkIds.add(edge.citingWorkId);
        if (cw.authorInstitutions?.length && entry.institutions.length < 3) {
          entry.institutions.push(cw.authorInstitutions[0]);
        }
        if (cw.authorCountries?.length && entry.countries.length < 3) {
          entry.countries.push(cw.authorCountries[0]);
        }
        fanMap.set(key, entry);
      }
    }

    const rankedFans = [...fanMap.values()]
      .filter((f) => f.citedWorkIds.size >= 2 || f.citingWorkIds.size >= 2)
      .sort(
        (a, b) =>
          b.citedWorkIds.size * 3 +
          b.citingWorkIds.size * 2 -
          (a.citedWorkIds.size * 3 + a.citingWorkIds.size * 2)
      );

    if (rankedFans.length > 0) {
      const topFan = rankedFans[0];
      const topCitingSet = new Set([...topFan.citingWorkIds]);
      const topCitedSet = new Set([...topFan.citedWorkIds]);

      // Group unique (citingId, citedId) pairs by citing study, sorted by most cited works first
      const seenPair = new Set<string>();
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
      for (const edge of qualifyingEdgesInY) {
        if (!topCitingSet.has(edge.citingWorkId) || !topCitedSet.has(edge.citedWorkId)) continue;
        const pairKey = `${edge.citingWorkId}::${edge.citedWorkId}`;
        if (seenPair.has(pairKey)) continue;
        seenPair.add(pairKey);
        const cw = workById.get(edge.citingWorkId);
        const rw = workById.get(edge.citedWorkId);
        if (!cw || !rw) continue;
        const list = edgesByCiting.get(cw.id) || [];
        list.push({
          citingId: cw.id,
          citingTitle: cw.title,
          citingUrl: cw.sourceLinks[0]?.url || researcher.canonicalUrl,
          citedId: rw.id,
          citedTitle: rw.title,
          citedUrl: rw.sourceLinks[0]?.url || researcher.canonicalUrl,
        });
        edgesByCiting.set(cw.id, list);
      }

      const sortedStudies = [...edgesByCiting.values()].sort((a, b) => b.length - a.length);
      const bipartiteLinks: NonNullable<SecretSuperfanStat['bipartiteLinks']> = [];
      // Pass 1: guarantee at least 1 link for EVERY citing study so none are ever silently dropped
      for (const list of sortedStudies) {
        if (list.length > 0) bipartiteLinks.push(list[0]);
      }
      // Pass 2: add all remaining links in degree-descending order up to 1000 total edges
      for (const list of sortedStudies) {
        for (let i = 1; i < list.length; i++) {
          if (bipartiteLinks.length >= 1000) break;
          bipartiteLinks.push(list[i]);
        }
        if (bipartiteLinks.length >= 1000) break;
      }

      secretSuperfanStat = {
        authorName: topFan.displayName,
        distinctCitedWorksCount: topFan.citedWorkIds.size,
        citingPapersCount: topFan.citingWorkIds.size,
        citedWorkIds: [...topFan.citedWorkIds],
        citingWorkIds: [...topFan.citingWorkIds],
        institution: topFan.institutions[0] || null,
        country: topFan.countries[0] || null,
        bipartiteLinks,
      };
      evidencesGenerated.push({
        id: 'ev_secret_superfan',
        type: 'coauthor_history',
        exactPassage: `${topFan.displayName}${topFan.institution ? ` (${topFan.institution})` : ''} is not a prior co-author yet cited ${topFan.citedWorkIds.size} distinct paper(s) of yours across ${topFan.citingWorkIds.size} ${Y} study/studies.`,
        intentLabel: null,
        sourceWorkIds: [...secretSuperfanStat.citedWorkIds, ...secretSuperfanStat.citingWorkIds],
        sourceUrl: workById.get(secretSuperfanStat.citingWorkIds[0])?.sourceLinks[0]?.url || researcher.canonicalUrl,
        locator: `${Y} Citing Author Graph`,
        provider: primaryProvider,
        retrievedAt: dataset.retrievalCutoff,
      });
    }
  }

  // B. Unexpected Room (Surprising Institutions, Prestige Venues, Dissertations + Diverse Multi-Category Field Dispatch Log)
  let unexpectedRoomStat: UnexpectedRoomStat | null = null;
  if (qualifyingEdgesInY.length >= 2) {
    const instCounts = new Map<string, { count: number; sampleWorkId: string }>();
    const homeAffLower = (researcher.affiliation || '').toLowerCase();
    const researcherTextForDomain = `${researcher.affiliation || ''} ${(researcher.interests || []).join(' ')} ${researcherWorks
      .slice(0, 12)
      .map((w) => `${w.title} ${w.topics.join(' ')}`)
      .join(' ')}`.toLowerCase();
    const isMedicalResearcher =
      /\b(medical|clinical|hospital|medicine|physician|doctor|patient|health|oncology|ophthalmology|cardiology)\b/i.test(
        `${researcher.affiliation || ''} ${(researcher.interests || []).join(' ')}`
      ) ||
      (researcherWorks.length > 0 &&
        researcherWorks.filter((w) =>
          w.topics.some((t) => /medicine|clinical|ophthalmology|oncology|cardiology/i.test(t))
        ).length /
          researcherWorks.length >=
          0.5 &&
        !/natural language|computer science/i.test(researcherTextForDomain));

    let bestSurpriseScore = 0;
    let bestSurprise: Omit<UnexpectedRoomStat, 'topInstitutions' | 'sightings'> | null = null;

    const classifyInstRoom = (inst: string) =>
      classifyInstRoomForSighting(inst, { isMedicalResearcher });
    const classifyVenueRoom = (venue: string) => classifyVenueRoomForSighting(venue);

    const findInstLocation = (cw: Work, inst: string): string | null => {
      const targetLower = inst.toLowerCase();
      const match = (cw.authorCityLocations || []).find(
        (loc) => loc.institution && loc.institution.toLowerCase() === targetLower && loc.city && loc.country
      );
      if (match) return `${match.city}, ${match.country}`;
      return null;
    };

    const allSightingsCandidates: Array<UnexpectedRoomSighting & { priority: number; citingId: string }> = [];
    const seenRoomKeys = new Set<string>();

    for (const edge of qualifyingEdgesInY) {
      const cw = workById.get(edge.citingWorkId);
      const citedW = workById.get(edge.citedWorkId);
      if (!cw || !citedW) continue;

      for (const inst of cw.authorInstitutions || []) {
        if (homeAffLower && inst.toLowerCase().includes(homeAffLower.slice(0, 12))) continue;
        const cur = instCounts.get(inst) || { count: 0, sampleWorkId: cw.id };
        cur.count++;
        instCounts.set(inst, cur);

        const instCls = classifyInstRoom(inst);
        if (instCls) {
          const loc = findInstLocation(cw, inst);
          // Preserve original primary-room selection priority so cached narrative headlines match Row 0!
          const legacyScore = 12;
          if (legacyScore > bestSurpriseScore) {
            bestSurpriseScore = legacyScore;
            bestSurprise = {
              institutionOrVenue: inst,
              kind: 'institution',
              category: instCls.category,
              location: loc,
              citingWork: cw,
              citedWork: citedW,
            };
          }
          const rk = `inst:${inst.toLowerCase()}`;
          if (!seenRoomKeys.has(rk)) {
            seenRoomKeys.add(rk);
            allSightingsCandidates.push({
              roomName: inst,
              kind: 'institution',
              category: instCls.category,
              location: loc,
              citedTitle: citedW.title,
              citedYear: citedW.publicationYear,
              citedUrl: citedW.sourceLinks[0]?.url || researcher.canonicalUrl,
              citingTitle: cw.title,
              citingUrl: cw.sourceLinks[0]?.url || researcher.canonicalUrl,
              citingVenue: cw.venue || null,
              priority: instCls.priority + (loc ? 0.4 : 0),
              citingId: cw.id,
            });
          }
        }
      }
    }

    const topInstitutions = [...instCounts.entries()]
      .map(([name, info]) => {
        const sw = workById.get(info.sampleWorkId);
        return {
          name,
          count: info.count,
          sampleWorkId: info.sampleWorkId,
          sampleTitle: sw?.title || '',
          sampleUrl: sw?.sourceLinks[0]?.url || researcher.canonicalUrl,
        };
      })
      .sort((a, b) => b.count - a.count)
      .slice(0, 10);

    if (bestSurprise) {
      // Build a curated, diverse sightings log starting with the headline sighting at index 0,
      // interleaving flagship journals and real-world non-CS institutions from distinct citing papers!
      const leadSighting: UnexpectedRoomSighting = {
        roomName: bestSurprise.institutionOrVenue,
        kind: bestSurprise.kind,
        category: bestSurprise.category || (bestSurprise.kind === 'venue' ? 'FLAGSHIP JOURNAL' : 'UNEXPECTED INSTITUTION'),
        location: bestSurprise.location || null,
        citedTitle: bestSurprise.citedWork.title,
        citedYear: bestSurprise.citedWork.publicationYear,
        citedUrl: bestSurprise.citedWork.sourceLinks[0]?.url || researcher.canonicalUrl,
        citingTitle: bestSurprise.citingWork.title,
        citingUrl: bestSurprise.citingWork.sourceLinks[0]?.url || researcher.canonicalUrl,
        citingVenue: bestSurprise.citingWork.venue || null,
      };
      const sightings = curateDiverseSightingsList(
        leadSighting,
        allSightingsCandidates,
        bestSurprise.citingWork.id,
        36
      );

      unexpectedRoomStat = { ...bestSurprise, sightings, topInstitutions };
      evidencesGenerated.push({
        id: 'ev_unexpected_room',
        type: 'affiliation_geography',
        exactPassage: `"${bestSurprise.citingWork.title}" (${Y}) connected your work "${bestSurprise.citedWork.title}" to ${bestSurprise.institutionOrVenue}.`,
        intentLabel: null,
        sourceWorkIds: [bestSurprise.citedWork.id, bestSurprise.citingWork.id],
        citingWorkId: bestSurprise.citingWork.id,
        citedWorkId: bestSurprise.citedWork.id,
        sourceUrl: bestSurprise.citingWork.sourceLinks[0]?.url || researcher.canonicalUrl,
        locator: `OpenAlex ${bestSurprise.kind === 'venue' ? 'Venue' : 'Institution'} Metadata`,
        provider: 'openalex',
        retrievedAt: dataset.retrievalCutoff,
      });
    }
  }

  // C. Immortal Deep Cut: Oldest paper on the profile (>= 4 yrs old, plausible modern year >= 1975) that STILL refused to die in Y!
  let immortalDeepCutStat: ImmortalDeepCutStat | null = null;
  {
    const citedOlderStats = [...paperStatsByWorkId.values()]
      .filter(
        (s) =>
          s.citationsInY >= 1 &&
          s.citingWorkIdsInY.length >= 1 &&
          s.work.publicationYear !== null &&
          s.work.publicationYear >= 1975 &&
          s.work.publicationYear <= Y - 4
      )
      .sort(
        (a, b) =>
          (a.work.publicationYear || Y) - (b.work.publicationYear || Y) ||
          b.citationsInY - a.citationsInY
      );

    if (citedOlderStats.length > 0) {
      const oldest = citedOlderStats[0];
      const pubYr = oldest.work.publicationYear!;
      const seenCitingIds = new Set<string>();
      const allCitingWorksRaw = oldest.citingWorkIdsInY
        .map((id) => workById.get(id))
        .filter((w): w is Work => {
          if (!w || seenCitingIds.has(w.id)) return false;
          seenCitingIds.add(w.id);
          return true;
        });
      const sampleCitingWorks = allCitingWorksRaw.slice(0, 4);
      const allCitingWorksInY: ImmortalDeepCutCitingItem[] = allCitingWorksRaw.map((cw) => ({
        title: cw.title,
        url: cw.sourceLinks[0]?.url || researcher.canonicalUrl,
        venue: cw.venue || null,
        institution: cw.authorInstitutions?.[0] || null,
        country: cw.authorCountries?.[0] || null,
        topic: cw.topics?.[0] || null,
      }));

      const researcherLastLower =
        researcher.name
          .toLowerCase()
          .replace(/[^a-z\s-]/g, ' ')
          .trim()
          .split(/\s+/)
          .pop() || '';
      const coauthors = (oldest.work.authors || []).filter((a) => {
        const last =
          a
            .toLowerCase()
            .replace(/[^a-z\s-]/g, ' ')
            .trim()
            .split(/\s+/)
            .pop() || '';
        return Boolean(last) && last !== researcherLastLower;
      });

      const otherVintageWorks: ImmortalDeepCutArchivePeer[] = citedOlderStats
        .slice(1)
        .map((s) => {
          const firstCiting = s.citingWorkIdsInY
            .map((id) => workById.get(id))
            .find((w): w is Work => Boolean(w));
          const yr = s.work.publicationYear!;
          return {
            title: s.work.title,
            url: s.work.sourceLinks[0]?.url || researcher.canonicalUrl,
            publicationYear: yr,
            ageYears: Y - yr,
            citationsInY: s.citationsInY,
            lifetimeCitations: s.work.lifetimeCitations,
            venue: s.work.venue || null,
            sampleCitingTitle: firstCiting?.title || null,
            sampleCitingUrl: firstCiting?.sourceLinks[0]?.url || null,
          };
        });

      const history = oldest.work.annualCountsByYear || {};
      const annualSeries: Array<{ year: number; count: number }> = [];
      for (let yr = pubYr; yr <= Y; yr++) {
        annualSeries.push({
          year: yr,
          count: yr === Y ? oldest.citationsInY : history[yr] ?? 0,
        });
      }
      immortalDeepCutStat = {
        work: oldest.work,
        publicationYear: pubYr,
        ageYears: Y - pubYr,
        citationsInY: oldest.citationsInY,
        lifetimeCitations: oldest.work.lifetimeCitations,
        venue: oldest.work.venue || null,
        coauthors,
        sampleCitingWorks,
        allCitingWorksInY,
        otherVintageWorks,
        annualSeries,
      };
      evidencesGenerated.push({
        id: `ev_deep_cut_${oldest.work.id}`,
        type: 'citation_count_record',
        exactPassage: `Published in ${pubYr} (${Y - pubYr} years ago), "${oldest.work.title}" was still cited in ${Y} by "${sampleCitingWorks[0]?.title || 'new studies'}".`,
        intentLabel: null,
        sourceWorkIds: [oldest.work.id, ...sampleCitingWorks.map((w) => w.id)],
        citedWorkId: oldest.work.id,
        citingWorkId: sampleCitingWorks[0]?.id,
        sourceUrl: oldest.work.sourceLinks[0]?.url || researcher.canonicalUrl,
        locator: `${pubYr} → ${Y} Citation Longevity`,
        provider: primaryProvider,
        retrievedAt: dataset.retrievalCutoff,
      });
    }
  }

  // D. Era Shift ("Then vs. Now"): Comparing earlier career papers against Y papers
  let eraShiftStat: EraShiftStat | null = null;
  if (publishedWorksInY.length >= 2 && earlierPublishedWorks.length >= 3) {
    const datedEarlier = earlierPublishedWorks
      .filter((w) => w.publicationYear !== null && w.publicationYear >= 1980 && w.publicationYear < Y)
      .sort((a, b) => (a.publicationYear || 0) - (b.publicationYear || 0));
    const olderBucket = datedEarlier.filter(
      (w) => (w.publicationYear || Y) <= Y - 3 && (w.publicationYear || Y) >= Y - 25
    );
    const chosenEarly = (olderBucket.length >= 2 ? olderBucket : datedEarlier.slice(0, Math.ceil(datedEarlier.length / 2))).slice(0, 8);
    if (chosenEarly.length >= 2) {
      const earlyYears = chosenEarly.map((w) => w.publicationYear!).sort((a, b) => a - b);
      eraShiftStat = {
        earlyYearStart: earlyYears[0],
        earlyYearEnd: earlyYears[earlyYears.length - 1],
        earlyWorks: chosenEarly,
        recentWorks: publishedWorksInY.slice(0, 10),
      };
      evidencesGenerated.push({
        id: 'ev_era_shift',
        type: 'topic_comparison',
        exactPassage: `Comparing earlier works (${eraShiftStat.earlyYearStart}–${eraShiftStat.earlyYearEnd}) against ${publishedWorksInY.length} new studies in ${Y}.`,
        intentLabel: null,
        sourceWorkIds: [...chosenEarly.slice(0, 4).map((w) => w.id), ...publishedWorksInY.slice(0, 4).map((w) => w.id)],
        sourceUrl: researcher.canonicalUrl,
        locator: 'Career Evolution Comparison',
        provider: primaryProvider,
        retrievedAt: dataset.retrievalCutoff,
      });
    }
  }

  // E. Linguistic DNA (Coined acronyms & distinctive pet words across Y titles/abstracts)
  let linguisticDnaStat: LinguisticDnaStat | null = null;
  if (publishedWorksInY.length >= 2) {
    const BORING_ACRONYMS = new Set([
      'LLM', 'LLMS', 'NLP', 'AI', 'ML', 'RL', 'RAG', 'QA', 'VLM', 'VLMS', 'MLLM', 'GPT', 'BERT',
      'SFT', 'DPO', 'PPO', 'GPU', 'CPU', 'API', 'URL', 'DNA', 'RNA', 'MRI', 'EEG', 'NLP', 'ACL',
      'EMNLP', 'ICML', 'ICLR', 'CVPR', 'IEEE', 'ACM', 'JSON', 'HTML', 'HTTP', 'THE', 'AND', 'FOR',
    ]);
    const STOP_ACADEMIC = new Set([
      'about', 'above', 'achieve', 'achieved', 'achieves', 'achieving', 'across', 'after', 'against', 'agent',
      'agents', 'allow', 'allowing', 'allows', 'along', 'already', 'although', 'always', 'among',
      'analysis', 'another', 'appear', 'appeared', 'appears', 'applied', 'apply', 'applying', 'approach', 'approaches', 'around',
      'available', 'based', 'because', 'become', 'becomes', 'before', 'behind', 'being', 'below',
      'benchmark', 'benchmarks', 'better', 'between', 'beyond', 'broad', 'build', 'building', 'built',
      'cannot', 'cases', 'challenge', 'challenges', 'change', 'changed', 'changes', 'common',
      'compared', 'comparing', 'comparison', 'complex', 'computational', 'consider', 'considered', 'considering', 'consist', 'consists', 'consistently', 'contain', 'contained', 'contains', 'context',
      'control', 'could', 'create', 'created', 'creating', 'critical', 'crucial', 'current', 'currently',
      'dataset', 'datasets', 'demonstrate', 'demonstrated', 'demonstrates', 'demonstrating', 'design', 'designed',
      'despite', 'develop', 'developed', 'different', 'directly', 'diverse', 'domain', 'domains',
      'during', 'effect', 'effective', 'effectively', 'effects', 'either', 'empirical', 'employ', 'employed', 'employs', 'enable',
      'enabled', 'enables', 'enabling', 'especially', 'evaluate', 'evaluated', 'evaluating', 'evaluation',
      'every', 'evidence', 'example', 'examples', 'existing', 'experiments', 'exploring', 'feature',
      'features', 'finally', 'finding', 'findings', 'finds', 'first', 'focus', 'found', 'framework',
      'further', 'furthermore', 'general', 'generated', 'generation', 'github', 'given', 'giving', 'global',
      'higher', 'however', 'https', 'human', 'identified', 'identify', 'identifying', 'impact',
      'important', 'improve', 'improved', 'improves', 'improving', 'including', 'increasing',
      'increasingly', 'indicate', 'indicates', 'information', 'input', 'inputs', 'instance', 'instances',
      'instead', 'introduce', 'introduced', 'introduces', 'investigate', 'involve', 'involved', 'involving', 'knowledge', 'known',
      'language', 'large', 'largely', 'leading', 'learn', 'learned', 'learning', 'level', 'levels', 'leverage', 'leverages', 'leveraging',
      'limitation', 'limitations', 'limited', 'limits', 'local', 'lower', 'machine', 'making',
      'measuring', 'method', 'methods', 'metric', 'metrics', 'model', 'modeling', 'models', 'modern',
      'moreover', 'multi', 'multiple', 'natural', 'neither', 'network', 'networks', 'neural', 'novel',
      'number', 'observe', 'observed', 'obtain', 'obtained', 'obtaining', 'often', 'order', 'other', 'output', 'outputs', 'overall',
      'paper', 'papers', 'particularly', 'perform', 'performed', 'performing', 'performance', 'point', 'points', 'policy', 'popular',
      'practice', 'predict', 'prediction', 'present', 'presenting', 'previous', 'prior', 'problem', 'problems',
      'process', 'processing', 'produce', 'produced', 'produces', 'producing', 'propose', 'proposed', 'proposes', 'provide', 'provided',
      'provides', 'providing', 'public', 'publicly', 'quality', 'query', 'question', 'questions', 'range', 'ranges',
      'rather', 'recent', 'release', 'released', 'remain', 'remains', 'representation', 'require',
      'required', 'requires', 'research', 'result', 'results', 'retrieval', 'reveal', 'revealed',
      'reveals', 'review', 'robust', 'scale', 'scaling', 'scenario', 'scenarios', 'science', 'search',
      'second', 'series', 'setting', 'settings', 'several', 'should', 'showing', 'shows', 'significant',
      'significantly', 'similar', 'similarly', 'simple', 'since', 'single', 'small', 'social', 'source',
      'specific', 'standard', 'state', 'still', 'structure', 'structured', 'struggle', 'struggles',
      'studies', 'study', 'suggest', 'suggested', 'suggests', 'support', 'survey', 'system', 'systems',
      'taken', 'taking', 'tasks', 'techniques', 'tested', 'testing', 'their', 'there', 'thereby', 'therefore',
      'these', 'third', 'those', 'through', 'toward', 'towards', 'trained', 'training', 'transfer',
      'typically', 'under', 'understanding', 'unified', 'users', 'using', 'utilize', 'utilized', 'utilizes', 'values', 'various', 'vision',
      'visual', 'where', 'whereby', 'whereas', 'whether', 'which', 'while', 'whose', 'widely', 'within',
      'without', 'works', 'world', 'worse', 'would', 'years', 'yield', 'yielded', 'yielding', 'yields',
    ]);

    const coinedNames: Array<{ name: string; workId: string }> = [];
    const seenCoined = new Set<string>();
    const wordDocFreq = new Map<string, Set<string>>();
    const wordInTitleFreq = new Map<string, number>();

    for (const w of publishedWorksInY) {
      // Detect catchy coined names before a colon or CamelCase terms in title
      const beforeColon = w.title.includes(':') ? w.title.split(':')[0].trim() : '';
      if (
        beforeColon &&
        beforeColon.split(/\s+/).length <= 2 &&
        beforeColon.length >= 4 &&
        beforeColon.length <= 22 &&
        /[A-Z]{2,}|[a-z][A-Z]/.test(beforeColon) &&
        !BORING_ACRONYMS.has(beforeColon.toUpperCase())
      ) {
        const key = beforeColon.toLowerCase();
        if (!seenCoined.has(key)) {
          seenCoined.add(key);
          coinedNames.push({ name: beforeColon, workId: w.id });
        }
      } else {
        const camelMatches = w.title.match(/\b[A-Za-z]+[A-Z][a-z]+[A-Za-z0-9-]*\b|\b[A-Z]{4,}[0-9]?\b/g) || [];
        for (const cm of camelMatches) {
          if (cm.length >= 4 && cm.length <= 20 && !BORING_ACRONYMS.has(cm.toUpperCase())) {
            const key = cm.toLowerCase();
            if (!seenCoined.has(key)) {
              seenCoined.add(key);
              coinedNames.push({ name: cm, workId: w.id });
              break;
            }
          }
        }
      }

      const titleToks = new Set(
        w.title
          .toLowerCase()
          .replace(/[^a-z-]/g, ' ')
          .split(/\s+/)
          .filter((tok) => tok.length >= 5 && !STOP_ACADEMIC.has(tok) && !tok.startsWith('-') && !tok.endsWith('-'))
      );
      for (const tok of titleToks) {
        wordInTitleFreq.set(tok, (wordInTitleFreq.get(tok) || 0) + 1);
      }

      const tokens = `${w.title} ${w.abstract || ''}`
        .toLowerCase()
        .replace(/[^a-z-]/g, ' ')
        .split(/\s+/)
        .filter((tok) => tok.length >= 5 && !STOP_ACADEMIC.has(tok) && !tok.startsWith('-') && !tok.endsWith('-'));

      for (const tok of new Set(tokens)) {
        const s = wordDocFreq.get(tok) || new Set<string>();
        s.add(w.id);
        wordDocFreq.set(tok, s);
      }
    }

    // Compare researcher's Y word frequency against citing-peer baseline (discounting abstract-only words when peers lack abstracts!)
    const peerCitingWorks = [...distinctCitingSetY]
      .map((id) => workById.get(id))
      .filter((w): w is Work => Boolean(w))
      .slice(0, 800);
    const peerDocFreq = new Map<string, number>();
    let peersWithAbstractCount = 0;
    for (const pw of peerCitingWorks) {
      if (pw.abstract && pw.abstract.length > 30) peersWithAbstractCount++;
      const pToks = new Set(
        `${pw.title} ${pw.abstract || ''}`
          .toLowerCase()
          .replace(/[^a-z-]/g, ' ')
          .split(/\s+/)
          .filter((t) => t.length >= 5)
      );
      for (const tok of pToks) {
        peerDocFreq.set(tok, (peerDocFreq.get(tok) || 0) + 1);
      }
    }
    const peerTotal = Math.max(30, peerCitingWorks.length);
    const peerAbstractShare = peerCitingWorks.length > 0 ? peersWithAbstractCount / peerCitingWorks.length : 0;
    const myTotal = Math.max(1, publishedWorksInY.length);
    const laplacePrior = Math.max(3, peerTotal * 0.018);

    const petWords = [...wordDocFreq.entries()]
      .filter(([, ids]) => ids.size >= 2)
      .map(([word, ids]) => {
        const myRate = ids.size / myTotal;
        const peerCount = peerDocFreq.get(word) || 0;
        const peerRate = (peerCount + laplacePrior) / (peerTotal + laplacePrior * 2);
        const titleHits = wordInTitleFreq.get(word) || 0;
        // Avoid inflating abstract-only words when peer citing records mostly carry titles without abstracts
        const abstractDiscount = titleHits === 0 && peerAbstractShare < 0.35 ? 0.55 : 1;
        const rawRatio = (myRate / peerRate) * (titleHits > 0 ? 1.25 : abstractDiscount);
        const overIndexMultiple = Math.min(28, Math.max(1.8, Number(rawRatio.toFixed(1))));
        const paperRefs = [...ids].slice(0, 5).map((wid) => {
          const w = workById.get(wid);
          return {
            title: w?.title || '',
            url: w?.sourceLinks[0]?.url || researcher.canonicalUrl,
          };
        });
        return { word, count: ids.size, workIds: [...ids], overIndexMultiple, paperRefs, titleHits };
      })
      .sort((a, b) => b.overIndexMultiple - a.overIndexMultiple || b.titleHits - a.titleHits || b.count - a.count)
      .slice(0, 6)
      .map(({ titleHits: _th, ...rest }) => rest);

    const enrichedCoined = coinedNames.slice(0, 5).map((c) => {
      const w = workById.get(c.workId);
      return {
        ...c,
        title: w?.title || '',
        url: w?.sourceLinks[0]?.url || researcher.canonicalUrl,
      };
    });

    const byLen = [...publishedWorksInY].sort((a, b) => a.title.length - b.title.length);
    if (enrichedCoined.length > 0 || petWords.length > 0) {
      linguisticDnaStat = {
        coinedNames: enrichedCoined,
        petWords,
        shortestTitleWork: byLen[0] || null,
        longestTitleWork: byLen[byLen.length - 1] || null,
      };
      evidencesGenerated.push({
        id: 'ev_linguistic_dna',
        type: 'title_analysis',
        exactPassage: `Signature ${Y} coinages (${coinedNames.slice(0, 3).map((c) => c.name).join(', ') || 'none'}) and recurring pet words (${petWords.slice(0, 4).map((p) => p.word).join(', ') || 'distinctive vocabulary'}).`,
        intentLabel: null,
        sourceWorkIds: [
          ...new Set([
            ...coinedNames.slice(0, 3).map((c) => c.workId),
            ...petWords.slice(0, 2).flatMap((p) => p.workIds),
          ]),
        ].slice(0, 6),
        sourceUrl: researcher.canonicalUrl,
        locator: `${Y} Titles & Abstracts Vocabulary`,
        provider: primaryProvider,
        retrievedAt: dataset.retrievalCutoff,
      });
    }
  }

  // F. Research Crew (Ride-or-Die collaborator of Y + Biggest Squad vs Stealth Duo)
  let researchCrewStat: ResearchCrewStat | null = null;
  if (publishedWorksInY.length >= 2) {
    const yCollaborators = [...coauthorHistory.values()]
      .filter((c) => c.papersInY.length >= 2)
      .sort((a, b) => b.papersInY.length - a.papersInY.length);
    const rideOrDie = yCollaborators[0]
      ? { displayName: yCollaborators[0].displayName, papers: yCollaborators[0].papersInY }
      : null;
    const byTeamSize = [...publishedWorksInY]
      .filter((w) => w.authors.length > 0)
      .sort((a, b) => b.authors.length - a.authors.length);
    const biggestSquadPaper = byTeamSize[0] && byTeamSize[0].authors.length >= 6 ? byTeamSize[0] : null;
    const stealthPaper =
      byTeamSize.length >= 2 && byTeamSize[byTeamSize.length - 1].authors.length <= 3
        ? byTeamSize[byTeamSize.length - 1]
        : null;
    if (rideOrDie || (biggestSquadPaper && stealthPaper)) {
      researchCrewStat = { rideOrDie, biggestSquadPaper, stealthPaper };
    }
  }

  // Research Shift: themes in Y publications vs earlier publications
  let topicShiftStat: ComputedMetricsBundle['topicShiftStat'] = null;
  if (publishedWorksInY.length >= 1 && earlierPublishedWorks.length >= 2) {
    const earlierTopics = new Set<string>(
      earlierPublishedWorks.flatMap((w) => w.topics.map((t) => t.trim())).filter(Boolean)
    );
    const yTopics = [...new Set(publishedWorksInY.flatMap((w) => w.topics.map((t) => t.trim())).filter(Boolean))];
    const newTopicsInY = yTopics.filter(
      (t) => ![...earlierTopics].some((et) => et.toLowerCase() === t.toLowerCase())
    );
    if (newTopicsInY.length >= 1 && earlierTopics.size >= 1) {
      topicShiftStat = {
        newTopicsInY,
        establishedTopics: [...earlierTopics].slice(0, 4),
        workIdsInY: publishedWorksInY.map((w) => w.id),
      };
      evidencesGenerated.push({
        id: 'ev_topic_shift',
        type: 'topic_comparison',
        exactPassage: `${Y} publications feature topic descriptors (${newTopicsInY.join(', ')}) not present on earlier indexed works (${[...earlierTopics].slice(0, 4).join(', ')}).`,
        intentLabel: null,
        sourceWorkIds: publishedWorksInY.map((w) => w.id),
        sourceUrl: researcher.canonicalUrl,
        locator: 'Publication Topic Descriptors',
        provider: primaryProvider,
        retrievedAt: dataset.retrievalCutoff,
      });
    }
  }

  // Title Personality: light observation about Y titles when distinctive
  let titlePersonalityStat: ComputedMetricsBundle['titlePersonalityStat'] = null;
  if (publishedWorksInY.length >= 2) {
    // Deduplicate near-identical title prefixes (e.g. arXiv version vs conference version)
    const uniqueTitleWorks: Work[] = [];
    const seenTitlePrefixes = new Set<string>();
    for (const w of publishedWorksInY) {
      const prefix = w.title
        .toLowerCase()
        .split(':')[0]
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();
      if (prefix.length >= 14 && seenTitlePrefixes.has(prefix)) continue;
      if (prefix.length >= 14) seenTitlePrefixes.add(prefix);
      uniqueTitleWorks.push(w);
    }

    if (uniqueTitleWorks.length >= 2) {
      const colonWorks = uniqueTitleWorks.filter((w) => w.title.includes(':'));
      const questionWorks = uniqueTitleWorks.filter((w) => w.title.includes('?'));
      const openWorks = uniqueTitleWorks.filter((w) =>
        /\b(olmo|dolma|tulu|tülu|molmo|openthoughts|openscholar|open-source|open weights|wildchat|wildfeedback|openlm)\b/i.test(
          w.title
        )
      );
      const benchmarkWorks = uniqueTitleWorks.filter((w) =>
        /\b(bench|benchmark|arena|eval|evaluation|leaderboard|vibe-test|item response|calibrat|scoring|rubric)\b/i.test(
          w.title
        )
      );
      const mythBusterWorks = uniqueTitleWorks.filter((w) =>
        /\b(illusion|mirage|false sense|hurts|beyond|rethinking|myth|broken|pushback|secretly|wrong|drools|paradox)\b/i.test(
          w.title
        )
      );
      const creativeDomainWorks = uniqueTitleWorks.filter((w) =>
        /\b(music|piano|sheet music|omr|rubato|legato|bass|yiddish|mameloshn|cooking|poetry|protein|proteolm)\b/i.test(
          w.title
        )
      );

      const wordCounts = uniqueTitleWorks.map((w) => w.title.trim().split(/\s+/).length);
      const avgWordCount = Math.round(wordCounts.reduce((a, b) => a + b, 0) / wordCounts.length);
      const totalUnique = uniqueTitleWorks.length;
      const questionShare = questionWorks.length / totalUnique;

      // Choose the most distinctive persona archetype for THIS specific researcher!
      if (creativeDomainWorks.length >= 3 && creativeDomainWorks.length / totalUnique >= 0.1) {
        titlePersonalityStat = {
          patternName: 'The Polymath Explorer',
          observation: `Why stick to standard text when you can teach AI sheet music, piano timestamps, low-resource languages, and protein design in the same year?`,
          matchingWorkIds: creativeDomainWorks.map((w) => w.id),
          colonCount: colonWorks.length,
          questionCount: questionWorks.length,
          avgWordCount,
        };
      } else if (openWorks.length >= 2) {
        const sample = openWorks[0]?.title.split(':')[0] || 'open models';
        titlePersonalityStat = {
          patternName: 'The Open-Science Architect',
          observation: `While everyone else locked their weights behind APIs, you spent ${Y} shipping open models, corpora, and recipes like "${sample}."`,
          matchingWorkIds: openWorks.map((w) => w.id),
          colonCount: colonWorks.length,
          questionCount: questionWorks.length,
          avgWordCount,
        };
      } else if (questionWorks.length >= 2 && questionShare >= 0.2) {
        titlePersonalityStat = {
          patternName: 'The Socratic Provocateur',
          observation: `Why state a conclusion when a pointed question breaks the paradigm? ${questionWorks.length} of your ${totalUnique} titles in ${Y} interrogate the reader directly.`,
          matchingWorkIds: questionWorks.map((w) => w.id),
          colonCount: colonWorks.length,
          questionCount: questionWorks.length,
          avgWordCount,
        };
      } else if (mythBusterWorks.length >= 2 && mythBusterWorks.length >= benchmarkWorks.length) {
        titlePersonalityStat = {
          patternName: 'The Paradigm Myth-Buster',
          observation: `Your favorite hobby in ${Y} was poking holes in AI's cozy assumptions—exposing illusions, broken tokens, and tricks that secretly backfire.`,
          matchingWorkIds: mythBusterWorks.map((w) => w.id),
          colonCount: colonWorks.length,
          questionCount: questionWorks.length,
          avgWordCount,
        };
      } else if (benchmarkWorks.length >= 2) {
        titlePersonalityStat = {
          patternName: 'The Benchmark Alchemist',
          observation: `You don't trust leaderboard hype—${benchmarkWorks.length} of your ${Y} studies built new diagnostic arenas and psychometric tests to expose where models actually fail.`,
          matchingWorkIds: benchmarkWorks.map((w) => w.id),
          colonCount: colonWorks.length,
          questionCount: questionWorks.length,
          avgWordCount,
        };
      } else if (colonWorks.length >= Math.max(2, Math.ceil(totalUnique * 0.7))) {
        titlePersonalityStat = {
          patternName: 'The Hook & The Payoff',
          observation:
            colonWorks.length === totalUnique
              ? `Every single one of your ${totalUnique} papers in ${Y} rocks a punchy hook before a colon.`
              : `${colonWorks.length} of your ${totalUnique} papers in ${Y} rock a signature two-part "Hook: Payoff" title.`,
          matchingWorkIds: colonWorks.map((w) => w.id),
          colonCount: colonWorks.length,
          questionCount: questionWorks.length,
          avgWordCount,
        };
      }
      if (titlePersonalityStat) {
        evidencesGenerated.push({
          id: 'ev_title_personality',
          type: 'title_analysis',
          exactPassage: titlePersonalityStat.observation,
          intentLabel: null,
          sourceWorkIds: titlePersonalityStat.matchingWorkIds,
          sourceUrl: researcher.canonicalUrl,
          locator: `${Y} Publication Titles`,
          provider: primaryProvider,
          retrievedAt: dataset.retrievalCutoff,
        });
      }
    }
  }

  // G. Career Publication Sparkline, Top External Institutions, and Career Co-Author Timelines for Backside Figures!
  const pubByYearMap = new Map<number, Array<{ title: string; url: string }>>();
  for (const rw of researcherWorks) {
    if (rw.publicationYear && rw.publicationYear >= 1985 && rw.publicationYear <= Y) {
      const list = pubByYearMap.get(rw.publicationYear) || [];
      list.push({
        title: rw.title,
        url: rw.sourceLinks[0]?.url || researcher.canonicalUrl,
      });
      pubByYearMap.set(rw.publicationYear, list);
    }
  }
  const minPubYr = pubByYearMap.size > 0 ? Math.max(Y - 11, Math.min(...pubByYearMap.keys())) : Y - 5;
  const yearlyPubSeries: Array<{
    year: number;
    count: number;
    papers: Array<{ title: string; url: string }>;
  }> = [];
  for (let yr = minPubYr; yr <= Y; yr++) {
    const papers = pubByYearMap.get(yr) || [];
    yearlyPubSeries.push({ year: yr, count: papers.length, papers: papers.slice(0, 12) });
  }

  const extInstMap = new Map<string, { count: number; sampleTitle: string; sampleUrl: string }>();
  const homeAffNorm = (researcher.affiliation || '').toLowerCase();
  for (const citingId of distinctCitingSetY) {
    const cw = workById.get(citingId);
    if (!cw) continue;
    for (const inst of new Set(cw.authorInstitutions || [])) {
      if (homeAffNorm && inst.toLowerCase().includes(homeAffNorm.slice(0, 12))) continue;
      const cur = extInstMap.get(inst) || {
        count: 0,
        sampleTitle: cw.title,
        sampleUrl: cw.sourceLinks[0]?.url || researcher.canonicalUrl,
      };
      cur.count++;
      extInstMap.set(inst, cur);
    }
  }
  const topExternalInstitutions: TopExternalInstitutionStat[] = [...extInstMap.entries()]
    .map(([name, info]) => ({ name, ...info }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 8);

  const topReunionKey = reunionCollaborators[0]?.normalizedLast || null;
  const allAnnotatedTimelines: Array<CareerCoauthorTimeline & { key: string; papersInYCount: number }> = [
    ...coauthorHistory.entries(),
  ].map(([key, rec]) => {
    const papersByYear: Record<number, Array<{ title: string; url: string; venue?: string | null }>> = {};
    const allJoint = [...rec.earlierPapers, ...rec.papersInY];
    for (const pw of allJoint) {
      if (!pw.publicationYear || pw.publicationYear < 1985 || pw.publicationYear > Y) continue;
      const arr = papersByYear[pw.publicationYear] || [];
      if (!arr.some((x) => x.title.toLowerCase() === pw.title.toLowerCase())) {
        arr.push({
          title: pw.title,
          url: pw.sourceLinks[0]?.url || researcher.canonicalUrl,
          venue: pw.venue || null,
        });
      }
      papersByYear[pw.publicationYear] = arr;
    }
    const yrs = Object.keys(papersByYear)
      .map(Number)
      .sort((a, b) => a - b);
    const totalPapers = Object.values(papersByYear).reduce((sum, list) => sum + list.length, 0);
    const activeInY = yrs.includes(Y);
    const isNewInY = activeInY && yrs.length === 1;
    const prevYr = activeInY && yrs.length >= 2 ? yrs[yrs.length - 2] : null;
    const gapYears = prevYr !== null ? Y - prevYr : null;
    let streakYears = 0;
    if (activeInY) {
      const yrSet = new Set(yrs);
      for (let yCur = Y; yrSet.has(yCur); yCur--) streakYears++;
    }
    const isStrongReunion = Boolean(gapYears !== null && gapYears >= 3);
    const isComeback = Boolean(gapYears !== null && gapYears >= 2);

    let badge: string | null = null;
    if (isStrongReunion && gapYears !== null) {
      badge = `${gapYears}-YR REUNION`;
    } else if (isComeback && gapYears !== null) {
      badge = `BACK AFTER ${gapYears} YRS`;
    } else if (streakYears >= 2) {
      badge = `${streakYears}-YR STREAK`;
    } else if (activeInY && yrs.length >= 2 && Y - yrs[0] >= 3) {
      badge = `SINCE ${yrs[0]}`;
    } else if (isNewInY) {
      badge = `NEW IN ${Y}`;
    } else if (activeInY) {
      badge = 'RETURNING';
    }

    return {
      key,
      name: rec.displayName,
      years: yrs,
      papersByYear,
      totalPapers,
      papersInYCount: rec.papersInY.length,
      isReunion: key === topReunionKey || isComeback,
      isNewInY,
      streakYears,
      gapYears,
      badge,
    };
  });

  // Back-compat careerCoauthorTimelines (multi-year career partners)
  const careerCoauthorTimelines: CareerCoauthorTimeline[] = allAnnotatedTimelines
    .filter((c) => c.years.length >= 2)
    .sort((a, b) => (b.key === topReunionKey ? 1000 : 0) - (a.key === topReunionKey ? 1000 : 0) || b.totalPapers - a.totalPapers)
    .slice(0, 6)
    .map(({ key: _k, papersInYCount: _py, ...rest }) => rest);

  // Curated Y-anchored Collaboration Timeline (ONLY people you collaborated with in Y, highlighting reunions, streaks & newcomers!)
  const activeInYAll = allAnnotatedTimelines.filter((c) => c.years.includes(Y));
  const pickedKeys = new Set<string>();
  const curatedY: CareerCoauthorTimeline[] = [];
  const pushItem = (item: (typeof allAnnotatedTimelines)[number]) => {
    if (pickedKeys.has(item.key)) return;
    pickedKeys.add(item.key);
    const { key: _k, papersInYCount: _py, ...clean } = item;
    curatedY.push(clean);
  };

  // 1. ALL Reunions & comebacks in Y (gap >= 2), placing the featured reunion partner first!
  const comebacksY = activeInYAll
    .filter((c) => c.gapYears !== null && c.gapYears !== undefined && c.gapYears >= 2)
    .sort(
      (a, b) =>
        (b.key === topReunionKey ? 1000 : 0) - (a.key === topReunionKey ? 1000 : 0) ||
        (b.gapYears || 0) - (a.gapYears || 0) ||
        b.years.length - a.years.length ||
        b.totalPapers - a.totalPapers
    );
  for (const item of comebacksY) pushItem(item);

  // 2. ALL returning multi-year & streak partners active in Y
  const multiYearY = activeInYAll
    .filter((c) => !c.isNewInY && !pickedKeys.has(c.key))
    .sort(
      (a, b) =>
        (b.streakYears || 0) - (a.streakYears || 0) ||
        b.years.length - a.years.length ||
        b.totalPapers - a.totalPapers ||
        a.name.localeCompare(b.name)
    );
  for (const item of multiYearY) pushItem(item);

  // 3. ALL First-Time collaborators in Y (prefer full first+last names)
  const newcomersY = activeInYAll
    .filter((c) => c.isNewInY && !pickedKeys.has(c.key))
    .sort((a, b) => {
      const aFull = a.name.trim().split(/\s+/)[0]?.replace(/\./g, '').length >= 2 ? 1 : 0;
      const bFull = b.name.trim().split(/\s+/)[0]?.replace(/\./g, '').length >= 2 ? 1 : 0;
      return b.papersInYCount - a.papersInYCount || bFull - aFull || a.name.localeCompare(b.name);
    });
  for (const item of newcomersY) pushItem(item);

  const activeYearTimelines = curatedY;

  // Yearly New vs. Returning Co-Author Mix across the career (for Page 6 Back FIG. 1)
  const firstSeenYearByCoauthor = new Map<string, number>();
  for (const item of allAnnotatedTimelines) {
    if (item.years.length > 0) {
      firstSeenYearByCoauthor.set(item.key, item.years[0]);
    }
  }
  const yearlyCollabMix: YearlyCollabMixPoint[] = [];
  for (let yr = minPubYr; yr <= Y; yr++) {
    let firstTimeCount = 0;
    let returningCount = 0;
    const firstTimeNames: string[] = [];
    for (const item of allAnnotatedTimelines) {
      if (!item.years.includes(yr)) continue;
      if (firstSeenYearByCoauthor.get(item.key) === yr) {
        firstTimeCount++;
        if (firstTimeNames.length < 8) firstTimeNames.push(item.name);
      } else {
        returningCount++;
      }
    }
    if (firstTimeCount > 0 || returningCount > 0 || yr === Y) {
      yearlyCollabMix.push({ year: yr, firstTimeCount, returningCount, firstTimeNames });
    }
  }

  // Clickable First-Time Y Co-Author Chips (for Page 6 Back FIG. 2)
  const newCollaboratorChips: NewCollaboratorChip[] = newcomersY.slice(0, 40).map((c) => ({
    name: c.name,
    papers: (c.papersByYear[Y] || []).map((p) => ({ title: p.title, url: p.url })),
  }));

  // ============================================================================
  // OUTGOING CITATIONS (`on_your_desk` & `standing_on_shoulders`)
  // ============================================================================
  let onYourDeskStat: OnYourDeskStat | null = null;
  let standingOnShouldersStat: StandingOnShouldersStat | null = null;

  const outgoingPayload = dataset.outgoingReferences;
  if (outgoingPayload && outgoingPayload.used && outgoingPayload.references.length > 0) {
    const researcherTitleNorms = new Set<string>(
      researcherWorks.map((w) => w.normalizedTitle).filter((t) => t.length >= 6)
    );
    const researcherNameLower = researcher.name.toLowerCase().trim();
    const researcherFirstInitial = researcherNameLower.split(/\s+/)[0]?.[0] || '';
    const normalizeNameWord = (w: string): string =>
      w
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z]/g, '');

    const extractExactPersonKey = (rawAuthor: string): string | null => {
      const cleaned = rawAuthor.replace(/\s+/g, ' ').trim();
      const parts = cleaned.split(/\s+/).filter(Boolean);
      if (parts.length < 2 || cleaned.length < 5) return null;
      const first = normalizeNameWord(parts[0]);
      const last = [...extractAuthorLastNames([cleaned])][0] || '';
      // Require full first name (>= 2 letters) so single initials like "X. Wang" never merge distinct researchers
      if (first.length < 2 || last.length < 3) return null;
      return `${first}_${last}`;
    };

    const historicalCoauthorExact = new Set<string>();
    const historicalCoauthorInitOnly = new Set<string>();
    const historicalCoauthorFull = new Set<string>([researcherNameLower]);
    for (const rw of researcherWorks) {
      for (const a of rw.authors) {
        const cleaned = a.replace(/\s+/g, ' ').trim();
        const lower = cleaned.toLowerCase();
        if (lower) historicalCoauthorFull.add(lower);
        const exact = extractExactPersonKey(cleaned);
        if (exact) {
          historicalCoauthorExact.add(exact);
        } else {
          // If stored coauthor only had a first initial (e.g. "A. Bonifati"), record initial+last guard
          const parts = cleaned.split(/\s+/).filter(Boolean);
          const first = normalizeNameWord(parts[0] || '');
          const last = [...extractAuthorLastNames([cleaned])][0] || '';
          if (first.length === 1 && last.length >= 3) {
            historicalCoauthorInitOnly.add(`${first}_${last}`);
          }
        }
      }
    }

    const isHistoricalCoauthor = (cleaned: string, exactKey: string): boolean => {
      if (historicalCoauthorFull.has(cleaned.toLowerCase())) return true;
      if (historicalCoauthorExact.has(exactKey)) return true;
      const [first, last] = exactKey.split('_');
      if (first && last && historicalCoauthorInitOnly.has(`${first[0]}_${last}`)) return true;
      return false;
    };

    const isSelfAuthorName = (rawAuthor: string): boolean => {
      const cleaned = rawAuthor.replace(/\s+/g, ' ').trim();
      const lower = cleaned.toLowerCase();
      if (!lower) return false;
      if (lower === researcherNameLower) return true;
      const parts = cleaned.split(/\s+/);
      const last = [...extractAuthorLastNames([cleaned])][0] || '';
      if (!last || !researcherSelfLasts.has(last)) return false;
      const firstInit = parts[0]?.[0]?.toLowerCase() || '';
      return !researcherFirstInitial || !firstInit || firstInit === researcherFirstInitial;
    };

    const isSelfReference = (ref: import('../types.ts').OutgoingRefWorkRecord): boolean => {
      const normT = ref.title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
      if (normT.length >= 6 && researcherTitleNorms.has(normT)) return true;
      return ref.authors.some((a) => isSelfAuthorName(a));
    };

    // Build incoming non-coauthor map from Y incoming citations for Mutual Admiration detection
    const incomingByAuthorKey = new Map<
      string,
      {
        displayName: string;
        citedWorkIds: Set<string>;
        citingWorkIds: Set<string>;
        institution: string | null;
        country: string | null;
        sampleCitingWorkId: string;
      }
    >();
    for (const edge of qualifyingEdgesInY) {
      if (edge.provenance.isSelfCitation) continue;
      const cw = workById.get(edge.citingWorkId);
      if (!cw || cw.authors.length === 0 || cw.authors.length > 18) continue;
      for (const rawAuthor of cw.authors) {
        const cleaned = rawAuthor.replace(/\s+/g, ' ').trim();
        if (/^(et al|scale ai|team|group|consortium|anonymous|openai|anthropic|google|meta|microsoft)/i.test(cleaned)) continue;
        if (isSelfAuthorName(cleaned)) continue;
        const key = extractExactPersonKey(cleaned);
        if (!key || isHistoricalCoauthor(cleaned, key)) continue;

        const entry = incomingByAuthorKey.get(key) || {
          displayName: cleaned,
          citedWorkIds: new Set<string>(),
          citingWorkIds: new Set<string>(),
          institution: cw.authorInstitutions?.[0] || null,
          country: cw.authorCountries?.[0] || null,
          sampleCitingWorkId: cw.id,
        };
        if (cleaned.length > entry.displayName.length) entry.displayName = cleaned;
        entry.citedWorkIds.add(edge.citedWorkId);
        entry.citingWorkIds.add(edge.citingWorkId);
        if (!entry.institution && cw.authorInstitutions?.[0]) entry.institution = cw.authorInstitutions[0];
        if (!entry.country && cw.authorCountries?.[0]) entry.country = cw.authorCountries[0];
        incomingByAuthorKey.set(key, entry);
      }
    }

    type OutAuthorBucket = {
      key: string;
      displayName: string;
      citedRefIds: Set<string>;
      sourceWorkIds: Set<string>;
      totalLinks: number;
      institution: string | null;
      country: string | null;
      refs: Array<{ sourceWorkId: string; ref: import('../types.ts').OutgoingRefWorkRecord }>;
    };

    const personalAuthorMap = new Map<string, OutAuthorBucket>();
    const allAuthorMap = new Map<string, OutAuthorBucket>();
    let selfCitationLinksCount = 0;

    const addAuthorLink = (
      map: Map<string, OutAuthorBucket>,
      key: string,
      displayName: string,
      ref: import('../types.ts').OutgoingRefWorkRecord
    ) => {
      const entry = map.get(key) || {
        key,
        displayName,
        citedRefIds: new Set<string>(),
        sourceWorkIds: new Set<string>(),
        totalLinks: 0,
        institution: ref.authorInstitutions[0] || null,
        country: ref.authorCountries[0] || null,
        refs: [],
      };
      if (displayName.length > entry.displayName.length) entry.displayName = displayName;
      entry.citedRefIds.add(ref.refId);
      for (const swId of ref.sourceWorkIds) {
        entry.sourceWorkIds.add(swId);
        entry.totalLinks += 1;
        entry.refs.push({ sourceWorkId: swId, ref });
      }
      if (!entry.institution && ref.authorInstitutions[0]) entry.institution = ref.authorInstitutions[0];
      if (!entry.country && ref.authorCountries[0]) entry.country = ref.authorCountries[0];
      map.set(key, entry);
    };

    const nonSelfRefs: import('../types.ts').OutgoingRefWorkRecord[] = [];
    for (const ref of outgoingPayload.references) {
      if (isSelfReference(ref)) {
        selfCitationLinksCount += ref.sourceWorkIds.length;
        continue;
      }
      nonSelfRefs.push(ref);

      const isMegaConsortium = ref.authors.length > 15;
      const isPersonalEligible =
        ref.authors.length <= 12 &&
        (ref.citedByCount === null || ref.citedByCount <= 25000);

      if (!isMegaConsortium) {
        const seenKeysOnRef = new Set<string>();
        for (const rawAuthor of ref.authors) {
          const cleaned = rawAuthor.replace(/\s+/g, ' ').trim();
          if (/^(et al|scale ai|team|group|consortium|anonymous|openai|anthropic|google|meta|microsoft)/i.test(cleaned)) continue;
          if (isSelfAuthorName(cleaned)) continue;
          const key = extractExactPersonKey(cleaned);
          if (!key || isHistoricalCoauthor(cleaned, key) || seenKeysOnRef.has(key)) continue;
          seenKeysOnRef.add(key);

          addAuthorLink(allAuthorMap, key, cleaned, ref);
          if (isPersonalEligible) {
            addAuthorLink(personalAuthorMap, key, cleaned, ref);
          }
        }
      }
    }

    // Mutual Admiration: outside researchers you cited in Y who ALSO cited you in Y
    const mutualAuthors: OnYourDeskMutualAuthor[] = [];
    const mutualKeySet = new Set<string>();
    for (const [key, outEntry] of allAuthorMap.entries()) {
      const inEntry = incomingByAuthorKey.get(key);
      if (!inEntry) continue;
      mutualKeySet.add(key);
      const sampleOutRef = outEntry.refs[0]?.ref || null;
      const sampleInWork = workById.get(inEntry.sampleCitingWorkId) || null;
      const bestName =
        outEntry.displayName.length >= inEntry.displayName.length
          ? outEntry.displayName
          : inEntry.displayName;
      mutualAuthors.push({
        name: bestName,
        institution: outEntry.institution || inEntry.institution || null,
        country: outEntry.country || inEntry.country || null,
        youCitedWorksCount: outEntry.citedRefIds.size,
        yourPapersCitingCount: outEntry.sourceWorkIds.size,
        theyCitedYourWorksCount: inEntry.citedWorkIds.size,
        theirPapersCitingYouCount: inEntry.citingWorkIds.size,
        sampleYouCited: sampleOutRef
          ? { title: sampleOutRef.title, year: sampleOutRef.publicationYear, url: sampleOutRef.url }
          : null,
        sampleTheyCitedYou: sampleInWork
          ? {
              title: sampleInWork.title,
              url: sampleInWork.sourceLinks[0]?.url || researcher.canonicalUrl,
            }
          : null,
      });
    }
    mutualAuthors.sort(
      (a, b) =>
        b.youCitedWorksCount +
        b.theyCitedYourWorksCount +
        b.yourPapersCitingCount -
        (a.youCitedWorksCount + a.theyCitedYourWorksCount + a.yourPapersCitingCount)
    );

    // Rank top outside author (personal peers first, fallback to unconstrained)
    const rankBucketPool = (pool: Map<string, OutAuthorBucket>) =>
      [...pool.values()]
        .filter((b) => b.totalLinks >= 2 && (b.citedRefIds.size >= 2 || b.sourceWorkIds.size >= 2))
        .sort((a, b) => {
          const scoreA =
            a.citedRefIds.size * 3 +
            a.sourceWorkIds.size * 2 +
            (mutualKeySet.has(a.key) ? 2 : 0) +
            Math.min(4, a.totalLinks) * 0.25;
          const scoreB =
            b.citedRefIds.size * 3 +
            b.sourceWorkIds.size * 2 +
            (mutualKeySet.has(b.key) ? 2 : 0) +
            Math.min(4, b.totalLinks) * 0.25;
          return scoreB - scoreA;
        });

    const rankedPersonal = rankBucketPool(personalAuthorMap);
    const rankedAll = rankedPersonal.length > 0 ? rankedPersonal : rankBucketPool(allAuthorMap);

    // Recurring papers cited across >= 2 of the researcher's Y papers
    const recurringPapers = nonSelfRefs
      .filter((r) => r.sourceWorkIds.length >= 2)
      .sort((a, b) => {
        if (b.sourceWorkIds.length !== a.sourceWorkIds.length) {
          return b.sourceWorkIds.length - a.sourceWorkIds.length;
        }
        // Prefer interesting non-mega papers ahead of 100k-cite boilerplate when tied
        const aMega = (a.citedByCount ?? 0) > 25000 ? 1 : 0;
        const bMega = (b.citedByCount ?? 0) > 25000 ? 1 : 0;
        if (aMega !== bMega) return aMega - bMega;
        return (b.publicationYear ?? 0) - (a.publicationYear ?? 0);
      })
      .slice(0, 12)
      .map((r) => ({
        title: r.title,
        url: r.url,
        publicationYear: r.publicationYear,
        venue: r.venue,
        citedByCount: r.citedByCount,
        authors: r.authors.slice(0, 4),
        yourPapersCount: r.sourceWorkIds.length,
        yourPaperTitles: r.sourceWorkIds
          .map((id) => workById.get(id)?.title || '')
          .filter(Boolean)
          .slice(0, 6),
      }));

    if (rankedAll.length > 0 && outgoingPayload.totalOutgoingLinks >= 10) {
      const top = rankedAll[0];
      const seenPair = new Set<string>();
      const edgesBySource = new Map<
        string,
        Array<{
          citingId: string;
          citingTitle: string;
          citingUrl: string;
          citedId: string;
          citedTitle: string;
          citedUrl: string;
          citedYear?: number | null;
        }>
      >();
      for (const item of top.refs) {
        const pairKey = `${item.sourceWorkId}::${item.ref.refId}`;
        if (seenPair.has(pairKey)) continue;
        seenPair.add(pairKey);
        const sw = workById.get(item.sourceWorkId);
        if (!sw) continue;
        const list = edgesBySource.get(sw.id) || [];
        list.push({
          citingId: sw.id,
          citingTitle: sw.title,
          citingUrl: sw.sourceLinks[0]?.url || researcher.canonicalUrl,
          citedId: item.ref.refId,
          citedTitle: item.ref.title,
          citedUrl: item.ref.url,
          citedYear: item.ref.publicationYear,
        });
        edgesBySource.set(sw.id, list);
      }

      const sortedSrc = [...edgesBySource.values()].sort((a, b) => b.length - a.length);
      const bipartiteLinks: OnYourDeskStat['bipartiteLinks'] = [];
      for (const list of sortedSrc) {
        if (list.length > 0) bipartiteLinks.push(list[0]);
      }
      for (const list of sortedSrc) {
        for (let i = 1; i < list.length; i++) {
          if (bipartiteLinks.length >= 200) break;
          bipartiteLinks.push(list[i]);
        }
      }

      const runnerUpAuthors = rankedAll.slice(1, 7).map((b) => ({
        name: b.displayName,
        institution: b.institution,
        yourPapersCount: b.sourceWorkIds.size,
        theirWorksCount: b.citedRefIds.size,
        totalLinks: b.totalLinks,
        isMutual: mutualKeySet.has(b.key),
      }));

      const selfCitationPercent = Math.round(
        (selfCitationLinksCount / Math.max(1, outgoingPayload.totalOutgoingLinks)) * 100
      );

      onYourDeskStat = {
        topAuthorName: top.displayName,
        topAuthorInstitution: top.institution,
        topAuthorCountry: top.country,
        topAuthorIsMutual: mutualKeySet.has(top.key),
        yourPapersCitingTopCount: top.sourceWorkIds.size,
        theirCitedWorksCount: top.citedRefIds.size,
        totalLinksToTopCount: bipartiteLinks.length || top.totalLinks,
        bipartiteLinks,
        mutualAuthors: mutualAuthors.slice(0, 12),
        recurringPapers,
        runnerUpAuthors,
        sourceWorksMatchedCount: outgoingPayload.sourceWorksMatchedCount,
        totalOutgoingLinks: outgoingPayload.totalOutgoingLinks,
        selfCitationLinksCount,
        selfCitationPercent,
      };

      registerMetric({
        id: 'metric_on_your_desk_top_author',
        key: 'on_your_desk_top_author',
        label: `Most-Cited Outside Researcher (${Y})`,
        definition: `Outside researcher (${top.displayName}) cited across ${top.sourceWorkIds.size} of your ${Y} papers (${top.citedRefIds.size} distinct works cited).`,
        value: top.displayName,
        numericValue: top.citedRefIds.size,
        formattedValue: `${top.displayName} (${top.citedRefIds.size} papers)`,
        unit: 'cited works',
        targetWindow: String(Y),
        eligibleWorkIds: [...top.sourceWorkIds],
        sourceProvider: 'openalex',
        completeness: baseCompleteness,
        coverageNote: `Based on ${outgoingPayload.totalOutgoingLinks} outgoing references across ${outgoingPayload.sourceWorksMatchedCount} matched ${Y} publications via OpenAlex.`,
      });
    }

    // ── Standing on Shoulders: Reference Age, Oldest Reference, Rarest Find, Taste & Reading Diet ──
    const cutoffYr = Y - 5;
    const outCohortMap = new Map<
      number,
      {
        pubYear: number;
        count: number;
        isArchive: boolean;
        papers: Map<
          string,
          {
            title: string;
            url: string;
            citationsInY: number;
            venue: string | null;
            citedByCount: number | null;
            authors: string[];
          }
        >;
      }
    >();
    const refAges: number[] = [];
    let datedOutgoingLinks = 0;
    let olderOutLinks = 0;
    let fresh2YrLinks = 0;

    const venueCounts = new Map<string, number>();
    const fieldCounts = new Map<string, number>();
    const subfieldCounts = new Map<string, { count: number; parentField: string | null }>();
    const tasteTiers = {
      hiddenGemsCount: 0,
      midTierCount: 0,
      establishedCount: 0,
      blockbustersCount: 0,
      totalWithCount: 0,
    };

    for (const ref of outgoingPayload.references) {
      const linkWeight = Math.max(1, ref.sourceWorkIds.length);
      if (ref.publicationYear !== null && ref.publicationYear >= 1800 && ref.publicationYear <= Y) {
        const py = ref.publicationYear;
        datedOutgoingLinks += linkWeight;
        if (py <= cutoffYr) olderOutLinks += linkWeight;
        if (py >= Y - 2) fresh2YrLinks += linkWeight;
        for (let i = 0; i < linkWeight; i++) {
          refAges.push(Math.max(0, Y - py));
        }

        let bucket = outCohortMap.get(py);
        if (!bucket) {
          bucket = { pubYear: py, count: 0, isArchive: py <= cutoffYr, papers: new Map() };
          outCohortMap.set(py, bucket);
        }
        bucket.count += linkWeight;
        const existingP = bucket.papers.get(ref.refId) || {
          title: ref.title,
          url: ref.url,
          citationsInY: 0,
          venue: ref.venue,
          citedByCount: ref.citedByCount,
          authors: ref.authors.slice(0, 3),
        };
        existingP.citationsInY += linkWeight;
        bucket.papers.set(ref.refId, existingP);
      }

      if (ref.citedByCount !== null) {
        tasteTiers.totalWithCount += 1;
        if (ref.citedByCount < 10) tasteTiers.hiddenGemsCount += 1;
        else if (ref.citedByCount < 100) tasteTiers.midTierCount += 1;
        else if (ref.citedByCount < 1000) tasteTiers.establishedCount += 1;
        else tasteTiers.blockbustersCount += 1;
      }

      if (ref.venue && ref.venue.trim().length >= 2) {
        let vClean = ref.venue.trim();
        if (vClean !== 'arXiv' && vClean === vClean.toLowerCase()) {
          vClean = vClean.replace(/\b([a-z])([a-z]*)/g, (m, a, b) =>
            /^(of|in|on|and|for|the|to|at|by|de|la)$/.test(m) ? m : a.toUpperCase() + b
          );
          vClean = vClean.charAt(0).toUpperCase() + vClean.slice(1);
        }
        venueCounts.set(vClean, (venueCounts.get(vClean) || 0) + linkWeight);
      }
      if (ref.field) {
        fieldCounts.set(ref.field, (fieldCounts.get(ref.field) || 0) + linkWeight);
      }
      const subLabel = ref.subfield || ref.field;
      if (subLabel) {
        const cur = subfieldCounts.get(subLabel) || { count: 0, parentField: ref.field || null };
        cur.count += linkWeight;
        subfieldCounts.set(subLabel, cur);
      }
    }

    if (datedOutgoingLinks >= 12 && outCohortMap.size >= 3) {
      refAges.sort((a, b) => a - b);
      const medianRefAgeYears =
        refAges.length > 0 ? refAges[Math.floor(refAges.length / 2)] : 0;

      // Incoming median paper age for contrast (if available)
      let incomingMedianAgeYears: number | null = null;
      if (datedEdgesInY.length >= 4) {
        const inAges = datedEdgesInY
          .map((e) => {
            const py = workById.get(e.citedWorkId)?.publicationYear;
            return py !== null && py !== undefined ? Math.max(0, Y - py) : null;
          })
          .filter((a): a is number => a !== null)
          .sort((a, b) => a - b);
        if (inAges.length > 0) {
          incomingMedianAgeYears = inAges[Math.floor(inAges.length / 2)];
        }
      }

      const cohortSeries = [...outCohortMap.values()]
        .sort((a, b) => a.pubYear - b.pubYear)
        .map((b) => ({
          pubYear: b.pubYear,
          count: b.count,
          isArchive: b.isArchive,
          papers: [...b.papers.values()]
            .sort((a, c) => {
              if (c.citationsInY !== a.citationsInY) return c.citationsInY - a.citationsInY;
              return (c.citedByCount ?? 0) - (a.citedByCount ?? 0);
            })
            .slice(0, 25),
        }));

      const earliestRefYear = cohortSeries[0].pubYear;
      const latestRefYear = cohortSeries[cohortSeries.length - 1].pubYear;
      const olderSharePercent = Math.round((olderOutLinks / Math.max(1, datedOutgoingLinks)) * 100);
      const recentSharePercent = Math.max(0, 100 - olderSharePercent);
      const fresh2YrSharePercent = Math.round(
        (fresh2YrLinks / Math.max(1, datedOutgoingLinks)) * 100
      );

      const getSourceWorkInfo = (ref: import('../types.ts').OutgoingRefWorkRecord) => {
        const sw = workById.get(ref.sourceWorkIds[0]);
        return {
          title: sw?.title || `Your ${Y} study`,
          url: sw?.sourceLinks[0]?.url || researcher.canonicalUrl,
        };
      };

      // Oldest Reference (non-self, <= Y - 5, >= 1850)
      const oldestCand = nonSelfRefs
        .filter(
          (r) =>
            r.publicationYear !== null &&
            r.publicationYear >= 1850 &&
            r.publicationYear <= cutoffYr &&
            r.title.trim().length >= 6
        )
        .sort((a, b) => {
          if (a.publicationYear! !== b.publicationYear!) {
            return a.publicationYear! - b.publicationYear!;
          }
          return (b.citedByCount ?? 0) - (a.citedByCount ?? 0);
        })[0];

      const oldestReference = oldestCand
        ? (() => {
            const src = getSourceWorkInfo(oldestCand);
            return {
              title: oldestCand.title,
              url: oldestCand.url,
              publicationYear: oldestCand.publicationYear!,
              ageYears: Math.max(0, Y - oldestCand.publicationYear!),
              venue: oldestCand.venue,
              authors: oldestCand.authors.slice(0, 3),
              citedByCount: oldestCand.citedByCount,
              citedInYourPaperTitle: src.title,
              citedInYourPaperUrl: src.url,
            };
          })()
        : null;

      // Rarest Find (lowest-cited pre-(Y-1) non-self paper with >= 1 citation so it's a real overlooked gem, not an unindexed stub or brand-new preprint)
      const rarestPool = nonSelfRefs.filter(
        (r) =>
          r.publicationYear !== null &&
          r.publicationYear <= Y - 2 &&
          r.publicationYear >= 1990 &&
          r.citedByCount !== null &&
          r.citedByCount >= 1 &&
          r.authors.length > 0 &&
          r.title.trim().length >= 10
      );
      const rarestDistinct = rarestPool.filter((r) => !oldestCand || r.refId !== oldestCand.refId);
      const rarestCand = (rarestDistinct.length > 0 ? rarestDistinct : rarestPool).sort((a, b) => {
        if (a.citedByCount! !== b.citedByCount!) return a.citedByCount! - b.citedByCount!;
        const aVenue = a.venue ? 1 : 0;
        const bVenue = b.venue ? 1 : 0;
        if (bVenue !== aVenue) return bVenue - aVenue;
        return b.publicationYear! - a.publicationYear!;
      })[0];

      const rarestFind = rarestCand
        ? (() => {
            const src = getSourceWorkInfo(rarestCand);
            return {
              title: rarestCand.title,
              url: rarestCand.url,
              publicationYear: rarestCand.publicationYear!,
              venue: rarestCand.venue,
              authors: rarestCand.authors.slice(0, 3),
              citedByCount: rarestCand.citedByCount!,
              citedInYourPaperTitle: src.title,
              citedInYourPaperUrl: src.url,
            };
          })()
        : null;

      const blockbusterCand = nonSelfRefs
        .filter((r) => r.citedByCount !== null && r.citedByCount >= 100)
        .sort((a, b) => (b.citedByCount ?? 0) - (a.citedByCount ?? 0))[0];

      const biggestBlockbuster = blockbusterCand
        ? (() => {
            const src = getSourceWorkInfo(blockbusterCand);
            return {
              title: blockbusterCand.title,
              url: blockbusterCand.url,
              publicationYear: blockbusterCand.publicationYear,
              venue: blockbusterCand.venue,
              authors: blockbusterCand.authors.slice(0, 3),
              citedByCount: blockbusterCand.citedByCount!,
              citedInYourPaperTitle: src.title,
              citedInYourPaperUrl: src.url,
            };
          })()
        : null;

      const totalVenueCount = [...venueCounts.values()].reduce((a, b) => a + b, 0);
      const topVenues = [...venueCounts.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 8)
        .map(([name, count]) => ({
          name,
          count,
          sharePercent: Math.round((count / Math.max(1, totalVenueCount)) * 100),
        }));

      const homeFieldName =
        [...fieldCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || null;
      const totalSubfieldCount = [...subfieldCounts.values()].reduce((a, b) => a + b.count, 0);
      const topFields = [...subfieldCounts.entries()]
        .sort((a, b) => b[1].count - a[1].count)
        .slice(0, 8)
        .map(([name, info]) => ({
          name,
          count: info.count,
          sharePercent: Math.round((info.count / Math.max(1, totalSubfieldCount)) * 100),
          isBorrowed: Boolean(
            homeFieldName && info.parentField && info.parentField !== homeFieldName
          ),
        }));

      standingOnShouldersStat = {
        totalOutgoingLinks: datedOutgoingLinks,
        uniqueReferencesCount: outgoingPayload.references.length,
        sourceWorksMatchedCount: outgoingPayload.sourceWorksMatchedCount,
        distinctRefYearsCount: cohortSeries.length,
        cutoffYear: cutoffYr,
        olderSharePercent,
        recentSharePercent,
        fresh2YrSharePercent,
        olderLinksCount: olderOutLinks,
        recentLinksCount: Math.max(0, datedOutgoingLinks - olderOutLinks),
        medianRefAgeYears,
        incomingMedianAgeYears,
        earliestRefYear,
        latestRefYear,
        cohortSeries,
        oldestReference,
        rarestFind,
        biggestBlockbuster,
        tasteTiers,
        topVenues,
        topFields,
        homeFieldName,
      };

      registerMetric({
        id: 'metric_outgoing_median_age',
        key: 'outgoing_median_ref_age_years',
        label: `Median Reference Age (${Y})`,
        definition: `Median age (${medianRefAgeYears} yrs) across ${datedOutgoingLinks} outgoing citations in your ${Y} publications spanning ${earliestRefYear}–${latestRefYear}.`,
        value: medianRefAgeYears,
        numericValue: medianRefAgeYears,
        formattedValue: medianRefAgeYears === 0 ? '<1 yr' : `${medianRefAgeYears} yrs`,
        unit: 'years',
        targetWindow: String(Y),
        eligibleWorkIds: publishedWorksInY.map((w) => w.id),
        sourceProvider: 'openalex',
        completeness: baseCompleteness,
        coverageNote: `Based on ${datedOutgoingLinks} dated outgoing references across ${outgoingPayload.sourceWorksMatchedCount} matched ${Y} publications via OpenAlex.`,
      });
    }
  }

  return {
    metrics,
    metricsList: [...metrics.values()],
    qualifyingEdgesInY,
    citationLinksCountY,
    distinctCitingPapersCountY,
    selfCitationLinksCountY,
    profileAnnualGraphTotalY,
    publishedWorksInY,
    earlierPublishedWorks,
    paperStatsByWorkId,
    biggestHit,
    breakoutCandidate,
    sleeperHitCandidate,
    evergreenCandidate,
    backCatalogStat,
    onYourDeskStat,
    standingOnShouldersStat,
    coCitationPairs,
    newCollaborators,
    reunionCollaborators,
    careerCoauthorTimelines,
    activeYearTimelines,
    yearlyCollabMix,
    newCollaboratorChips,
    yearlyPubSeries,
    topExternalInstitutions,
    countryStats,
    cityStats,
    farthestLabStat,
    secretSuperfanStat,
    unexpectedRoomStat,
    immortalDeepCutStat,
    eraShiftStat,
    linguisticDnaStat,
    researchCrewStat,
    topicShiftStat,
    titlePersonalityStat,
    evidencesGenerated,
  };
}

export interface ArchiveSpreadCopy {
  regime: 'archive_dominant' | 'balanced' | 'recent_dominant';
  anchorMode: 'back_catalog' | 'recent';
  eyebrow: string;
  headline: string;
  conciseBody: string;
  highlightStat: { value: string; label: string; sublabel: string };
  methodologyNote: string;
  rationale: string;
}

export function buildArchiveSpreadCopy(params: {
  targetYear: number;
  cutoffYear: number;
  sharePercent: number;
  oldLinksCount: number;
  totalLinksCount: number;
  distinctCitedYearsCount: number;
  medianCitedAgeYears: number;
}): ArchiveSpreadCopy {
  const {
    targetYear: Y,
    cutoffYear: cutoffYr,
    sharePercent,
    oldLinksCount,
    totalLinksCount,
    distinctCitedYearsCount,
    medianCitedAgeYears,
  } = params;
  const recentPercent = Math.max(0, 100 - sharePercent);
  const recentLinksCount = Math.max(0, totalLinksCount - oldLinksCount);
  const agePhrase =
    medianCitedAgeYears <= 0
      ? 'less than a year old'
      : medianCitedAgeYears === 1
        ? '1 year old'
        : `${medianCitedAgeYears} years old`;
  const ageShort =
    medianCitedAgeYears <= 0
      ? '<1 yr'
      : `${medianCitedAgeYears} ${medianCitedAgeYears === 1 ? 'yr' : 'yrs'}`;

  if (sharePercent >= 55) {
    return {
      regime: 'archive_dominant',
      anchorMode: 'back_catalog',
      eyebrow: `${Y} · ARCHIVE MOMENTUM`,
      headline: `${sharePercent}% of your ${Y} citations came from papers written 5+ years ago.`,
      conciseBody: `The median paper cited in ${Y} was ${agePhrase} — showing deep staying power across ${distinctCitedYearsCount} publication years.`,
      highlightStat: {
        value: `${sharePercent}%`,
        label: `Back Catalog (≤ ${cutoffYr})`,
        sublabel: `Median cited paper age: ${ageShort}`,
      },
      methodologyNote: `Breaks down every ${Y} citation by the publication year of your cited paper, measuring the share flowing to works published in or before ${cutoffYr}.`,
      rationale: `${sharePercent}% of ${Y} citations (${oldLinksCount}/${totalLinksCount}) went to papers published ≤ ${cutoffYr} across ${distinctCitedYearsCount} cited publication years.`,
    };
  }

  if (sharePercent >= 40) {
    return {
      regime: 'balanced',
      anchorMode: sharePercent >= 45 ? 'back_catalog' : 'recent',
      eyebrow: `${Y} · THE ARCHIVE`,
      headline: `Your ${Y} citations spanned ${distinctCitedYearsCount} publication years — split between new work and back catalog.`,
      conciseBody: `${sharePercent}% went to papers published ≤ ${cutoffYr} and ${recentPercent}% to ${cutoffYr + 1}–${Y}, with a median cited paper age of ${agePhrase}.`,
      highlightStat: {
        value: `${distinctCitedYearsCount} Years`,
        label: 'Publication Years Cited',
        sublabel: `${sharePercent}% ≤ ${cutoffYr} · ${recentPercent}% recent`,
      },
      methodologyNote: `Breaks down every ${Y} citation by the publication year of your cited paper, comparing older works (≤ ${cutoffYr}) against recent work (${cutoffYr + 1}–${Y}).`,
      rationale: `${Y} citations spanned ${distinctCitedYearsCount} publication years (${sharePercent}% ≤ ${cutoffYr}, ${recentPercent}% ${cutoffYr + 1}–${Y}).`,
    };
  }

  return {
    regime: 'recent_dominant',
    anchorMode: 'recent',
    eyebrow: `${Y} · RECENT MOMENTUM`,
    headline: `${recentPercent}% of your ${Y} citations went to recent work (${cutoffYr + 1}–${Y}).`,
    conciseBody:
      oldLinksCount > 0
        ? `Your ${Y} citations reached across ${distinctCitedYearsCount} publication years — led by ${recentLinksCount.toLocaleString()} recent citations while ${oldLinksCount.toLocaleString()} still reached back to ≤ ${cutoffYr}.`
        : `Your ${Y} citations spanned ${distinctCitedYearsCount} recent publication years, with a median cited paper age of ${agePhrase}.`,
    highlightStat: {
      value: `${recentPercent}%`,
      label: `Recent Work (${cutoffYr + 1}–${Y})`,
      sublabel: `Median cited paper age: ${ageShort}`,
    },
    methodologyNote: `Breaks down every ${Y} citation by the publication year of your cited paper, comparing recent work (${cutoffYr + 1}–${Y}) against older works (≤ ${cutoffYr}).`,
    rationale: `${recentPercent}% of ${Y} citations (${recentLinksCount}/${totalLinksCount}) went to recent papers (${cutoffYr + 1}–${Y}) across ${distinctCitedYearsCount} cited publication years.`,
  };
}

// ============================================================================
// VALIDATED TRAJECTORY POP-QUIZ BUILDER & SANITY CHECKS
// ============================================================================
export interface TrajectoryQuizCandidatePaper {
  id: string;
  title: string;
  publicationYear: number | null;
  citationsInY: number;
  lifetimeCitations: number;
  annualCountsByYear?: Record<number, number>;
}

export function normalizeQuizTitleFingerprint(rawTitle: string): string {
  return String(rawTitle || '')
    .replace(/[\u2018\u2019\u2032`]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\s*\((?:invited talk|extended abstract|short paper|demo|poster|preprint|arxiv|abstract|workshop|tutorial|revised|updated|full version|\d{4})\)\s*$/gi, '')
    .replace(/\s*\(\d{4}\)\s*$/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function areQuizTitlesNearDuplicate(a: string, b: string): boolean {
  const na = normalizeQuizTitleFingerprint(a);
  const nb = normalizeQuizTitleFingerprint(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  const shorter = na.length <= nb.length ? na : nb;
  const longer = na.length <= nb.length ? nb : na;
  if (shorter.length >= 14 && longer.includes(shorter)) return true;

  const ta = new Set(na.split(' ').filter((t) => t.length >= 3));
  const tb = new Set(nb.split(' ').filter((t) => t.length >= 3));
  if (ta.size >= 2 && tb.size >= 2) {
    let overlap = 0;
    for (const t of ta) if (tb.has(t)) overlap += 1;
    const jaccard = overlap / Math.max(1, ta.size + tb.size - overlap);
    if (jaccard >= 0.7) return true;
  }
  return false;
}

function formatFullQuizPaperTitle(title: string): string {
  return String(title || '').replace(/\s+/g, ' ').trim();
}

function computeTrailingAnnualStreak(
  annualCountsByYear: Record<number, number> | undefined,
  pubYear: number | null,
  Y: number,
  citationsInY: number,
  minPerYear = 1
): number | null {
  if (!annualCountsByYear || Object.keys(annualCountsByYear).length === 0 || pubYear === null) {
    return null;
  }
  let streak = 0;
  for (let yr = Y; yr >= pubYear; yr--) {
    const cnt = yr === Y ? Math.max(citationsInY, Number(annualCountsByYear[yr] || 0)) : Number(annualCountsByYear[yr] || 0);
    if (cnt >= minPerYear) streak += 1;
    else break;
  }
  return streak;
}

export function buildValidatedTrajectoryQuiz(params: {
  kind: 'deep_cut' | 'evergreen' | 'breakout';
  target: TrajectoryQuizCandidatePaper;
  pool: TrajectoryQuizCandidatePaper[];
  targetYear: number;
  meta?: { ageYears?: number; consecutiveYears?: number; surgeRatio?: number };
}): import('../types.ts').InteractiveQuiz | null {
  const { kind, target, pool, targetYear: Y, meta = {} } = params;
  const targetPubYr = target.publicationYear;
  const consecYrs = Math.max(0, Number(meta.consecutiveYears || 0));
  const targetSurge = Number(meta.surgeRatio || 0);

  // Determine strict kind-specific mathematical & semantic eligibility for decoys
  const maxAllowedYear =
    kind === 'evergreen' && consecYrs >= 2 ? Y - consecYrs + 1 : Y - 1;

  // Guard: target itself must satisfy the math of the question
  if (kind === 'evergreen' && consecYrs >= 2 && targetPubYr !== null && targetPubYr > maxAllowedYear) {
    return null;
  }

  const recentSpoilerRe = /\b(202[3-9]|gpt-?4|gpt-?5|llama\s*3|qwen\s*[23]|claude\s*3|deepseek)\b/i;

  const eligiblePool = pool.filter((cand) => {
    if (cand.id === target.id) return false;
    if (areQuizTitlesNearDuplicate(cand.title, target.title)) return false;
    if (cand.publicationYear === null || cand.publicationYear > maxAllowedYear) return false;

    if (kind === 'evergreen' && consecYrs >= 2) {
      // Reject decoys that ALSO sustained >= consecYrs unbroken cited years (prevents two true answers!)
      const candStreak = computeTrailingAnnualStreak(
        cand.annualCountsByYear,
        cand.publicationYear,
        Y,
        cand.citationsInY,
        1
      );
      if (candStreak !== null && candStreak >= consecYrs) return false;
    }

    if (kind === 'deep_cut' && targetPubYr !== null) {
      // Never pick an equally old or older paper that was ALSO cited in Y (tie for oldest cited work!)
      if (cand.publicationYear <= targetPubYr && cand.citationsInY > 0) return false;
      // Avoid laughably modern title buzzwords next to a <= 2020 Deep Cut
      if (targetPubYr <= 2020 && recentSpoilerRe.test(cand.title)) return false;
    }

    if (kind === 'breakout') {
      // Avoid decoys that jumped nearly as sharply as the Breakout winner
      if (targetSurge >= 1.5 && cand.annualCountsByYear) {
        const prev = Number(cand.annualCountsByYear[Y - 1] || 0);
        const cur = Math.max(cand.citationsInY, Number(cand.annualCountsByYear[Y] || 0));
        if (prev >= 1 && cur / prev >= targetSurge * 0.92) return false;
      }
    }

    return true;
  });

  // Sort decoys to pick the most plausible, non-trivial competitors for each card kind
  const sortedPool = [...eligiblePool].sort((a, b) => {
    if (kind === 'deep_cut' && targetPubYr !== null) {
      // Prefer earlier/vintage papers close in era to the Deep Cut rather than brand-new papers
      const aDiff = Math.abs((a.publicationYear ?? Y) - (targetPubYr + 2));
      const bDiff = Math.abs((b.publicationYear ?? Y) - (targetPubYr + 2));
      if (aDiff !== bDiff) return aDiff - bDiff;
      return (b.lifetimeCitations || b.citationsInY) - (a.lifetimeCitations || a.citationsInY);
    }
    if (kind === 'breakout') {
      // Prefer genuinely active papers (cited in Y or Y-1) with substantial recognition
      const aActive = a.citationsInY > 0 || (a.annualCountsByYear?.[Y - 1] ?? 0) > 0 ? 1 : 0;
      const bActive = b.citationsInY > 0 || (b.annualCountsByYear?.[Y - 1] ?? 0) > 0 ? 1 : 0;
      if (bActive !== aActive) return bActive - aActive;
      return (b.lifetimeCitations || b.citationsInY) - (a.lifetimeCitations || a.citationsInY);
    }
    // Evergreen: prefer prominent eligible papers published <= Y - consecYrs + 1
    return (b.lifetimeCitations || b.citationsInY) - (a.lifetimeCitations || a.citationsInY);
  });

  const decoys: TrajectoryQuizCandidatePaper[] = [];
  const chosenTitles: string[] = [target.title];

  for (const cand of sortedPool) {
    if (decoys.length >= 2) break;
    const fullTitle = formatFullQuizPaperTitle(cand.title);
    if (!fullTitle) continue;
    const isDup = chosenTitles.some((t) => areQuizTitlesNearDuplicate(t, fullTitle));
    if (isDup) continue;
    chosenTitles.push(fullTitle);
    decoys.push(cand);
  }

  // If fewer than 2 logically valid, distinct decoys exist, omit the quiz so the card shows its clean definition curtain!
  if (decoys.length < 2) return null;

  const fmt = (item: TrajectoryQuizCandidatePaper) => {
    const fullTitle = formatFullQuizPaperTitle(item.title);
    // Deep Cut omits publication year so the earliest year doesn't spoil the answer;
    // Evergreen & Breakout only include (YYYY) after every option has passed the year-math check.
    return kind === 'deep_cut'
      ? fullTitle
      : `${fullTitle}${item.publicationYear ? ` (${item.publicationYear})` : ''}`;
  };

  const seed = (target.id.length + (targetPubYr || Y) + kind.length) % 3;
  const options = [fmt(decoys[0]), fmt(decoys[1])];
  options.splice(seed, 0, fmt(target));

  if (kind === 'deep_cut') {
    const age = meta.ageYears || (targetPubYr ? Math.max(1, Y - targetPubYr) : 0);
    return {
      question: `Pop quiz: Which paper is your Deep Cut — the oldest work in your archive still cited in ${Y}?`,
      options,
      correctIndex: seed,
      revealNote: age > 0 ? `${age} ${age === 1 ? 'year' : 'years'} old and still cited in ${Y}.` : `Oldest paper cited in ${Y}.`,
      fullTitles: true,
    };
  }
  if (kind === 'evergreen') {
    return {
      question: `Pop quiz: Which paper is your Evergreen — cited every single year for ${consecYrs || 'multiple'} straight years through ${Y}?`,
      options,
      correctIndex: seed,
      revealNote: `Cited uninterrupted through ${Y}.`,
      fullTitles: true,
    };
  }
  return {
    question: `Pop quiz: Which paper is your ${Y} Breakout — your sharpest citation jump${targetSurge >= 1.5 ? ` (${targetSurge.toFixed(1)}× over ${Y - 1})` : ''}?`,
    options,
    correctIndex: seed,
    revealNote: `Your sharpest surge of ${Y}.`,
    fullTitles: true,
  };
}

export function isTrajectoryQuizSound(
  kind: string,
  quiz: import('../types.ts').InteractiveQuiz | null | undefined,
  targetYear: number,
  meta: { consecutiveYears?: number; targetPaperTitle?: string } = {}
): boolean {
  if (!quiz || !Array.isArray(quiz.options) || quiz.options.length < 2) return false;
  if (
    typeof quiz.correctIndex !== 'number' ||
    quiz.correctIndex < 0 ||
    quiz.correctIndex >= quiz.options.length
  ) {
    return false;
  }

  // Reject any truncated option (trailing ellipsis or legacy colon-cropped hook)
  for (const opt of quiz.options) {
    const stripped = String(opt || '').replace(/\s*\(\d{4}\)\s*$/, '').trim();
    if (!stripped || /(?:\u2026|\.{3})\s*$/.test(stripped)) {
      return false;
    }
  }
  if (meta.targetPaperTitle) {
    const fullExpected = formatFullQuizPaperTitle(meta.targetPaperTitle);
    const correctStripped = String(quiz.options[quiz.correctIndex] || '')
      .replace(/\s*\(\d{4}\)\s*$/, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (
      fullExpected.length > correctStripped.length + 3 &&
      fullExpected.toLowerCase().startsWith(correctStripped.toLowerCase())
    ) {
      return false;
    }
  }

  // Reject any duplicate or near-duplicate options
  for (let i = 0; i < quiz.options.length; i++) {
    for (let j = i + 1; j < quiz.options.length; j++) {
      if (areQuizTitlesNearDuplicate(quiz.options[i], quiz.options[j])) return false;
    }
  }

  const extractOptionYear = (opt: string): number | null => {
    const m = String(opt || '').match(/\((\d{4})\)\s*$/);
    return m ? Number(m[1]) : null;
  };

  if (kind === 'evergreen') {
    const consecYrs = Number(meta.consecutiveYears || 0);
    const qMatch = String(quiz.question || '').match(/for\s+(\d+)\s+straight\s+years/i);
    const effectiveConsec = Math.max(consecYrs, qMatch ? Number(qMatch[1]) : 0);
    if (effectiveConsec >= 2) {
      const maxAllowed = targetYear - effectiveConsec + 1;
      for (const opt of quiz.options) {
        const oy = extractOptionYear(opt);
        if (oy !== null && oy > maxAllowed) return false;
      }
    }
  }

  if (kind === 'breakout') {
    for (const opt of quiz.options) {
      const oy = extractOptionYear(opt);
      if (oy !== null && oy >= targetYear) return false;
    }
  }

  if (kind === 'deep_cut') {
    // Deep Cut options must not print trailing publication years that spoil the oldest paper
    for (const opt of quiz.options) {
      if (extractOptionYear(opt) !== null) return false;
    }
  }

  return true;
}
