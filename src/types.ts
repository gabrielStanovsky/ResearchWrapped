export type MatchConfidence = 'primary' | 'exact_s2_id' | 'exact_doi' | 'title_author_year' | 'uncertain';

export type NarratorTone = 'hype' | 'roast' | 'reviewer2';

export interface InteractiveQuiz {
  question: string;
  options: string[];
  correctIndex: number;
  revealNote: string;
  fullTitles?: boolean;
}

export interface ResearchWordleGame {
  answer: string;
  length: number;
  targetWordOriginal?: string;
  overIndexMultiple?: number | null;
  categoryBadge: string;
  clue: string;
  extraHint: string;
  revealFact: string;
  sourceTitle?: string;
  sourceUrl?: string;
  workId?: string;
  maxGuesses: number;
}

export interface MiniCrosswordClue {
  number: number;
  direction: 'across' | 'down';
  row: number;
  col: number;
  answer: string;
  clue: string;
  isPersonal: boolean;
  isResearchTerm?: boolean;
  provenance: string;
  sourceUrl?: string;
  workId?: string;
}

export interface ResearchMiniCrosswordGame {
  size: 5;
  grid: string[];
  numbers: number[][];
  across: MiniCrosswordClue[];
  down: MiniCrosswordClue[];
  personalCount: number;
  researchCount: number;
  domainLabel: string;
  themeNote: string;
}

export interface ResearchGamesPayload {
  year: number;
  researcherName: string;
  editionSeed: string;
  mini: ResearchMiniCrosswordGame | null;
}

export interface PersonaIllustrationTraits {
  archetypeStyle: 'architect' | 'explorer' | 'alchemist' | 'myth_buster' | 'provocateur' | 'detective';
  hairStyle: 'messy' | 'wavy' | 'sleek' | 'curly' | 'bun';
  glasses: 'round' | 'angular' | 'none' | 'monocle';
  expression: 'smirk' | 'curious' | 'mischievous' | 'eureka';
  propLeft: string;
  propRight: string;
  backdropMotif: 'constellation' | 'blueprint' | 'soundwaves' | 'prism' | 'books' | 'spark';
  accentColor: string;
  secondaryColor: string;
  auraName: string;
  stats: Array<{ label: string; value: number }>;
  imageDataUrl?: string | null;
}

export type ProviderName =
  | 'semantic_scholar'
  | 'openalex'
  | 'demo_fixture'
  | 'google_scholar'; // Retained only for labeling legacy historical stories

export interface Researcher {
  id: string;
  name: string;
  affiliation: string | null;
  affiliations?: string[];
  submittedUrl: string;
  canonicalUrl: string;
  semanticScholarAuthorId: string;
  openAlexAuthorId?: string | null;
  paperCount?: number | null;
  lifetimeCitationCount?: number | null;
  hIndex?: number | null;
  interests?: string[];
  isDemo?: boolean;
  // Legacy compatibility fields for any historical stories stored in SQLite
  submittedScholarUrl?: string;
  canonicalScholarUrl?: string;
  scholarUserId?: string;
}

export interface VerifiedCityLocation {
  city: string;
  region: string | null;
  country: string;
  lat: number;
  lon: number;
  institution: string;
}

export interface SourceRecord {
  provider: ProviderName;
  providerWorkId: string;
  title: string;
  authors: string[];
  publicationYear: number | null;
  doi: string | null;
  arxivId?: string | null;
  corpusId?: string | null;
  url: string;
  lifetimeCitations?: number | null;
  influentialCitations?: number | null;
  venue?: string | null;
  abstract?: string | null;
  topics?: string[];
  authorInstitutions?: string[];
  authorInstitutionsByCountry?: Record<string, string[]>;
  authorCityLocations?: VerifiedCityLocation[];
  publicationMonth?: number | null;
  workType?: string | null;
  citesId?: string | null;
  isPreprint: boolean;
}

export interface WorkLink {
  provider: ProviderName;
  url: string;
  label: string;
}

export interface Work {
  id: string;
  providerIds: {
    semanticScholarId?: string;
    corpusId?: string;
    arxivId?: string;
    openAlexId?: string;
    scholarCitationId?: string;
    scholarCitesId?: string;
  };
  title: string;
  normalizedTitle: string;
  authors: string[];
  authorCountries: string[];
  authorInstitutions?: string[];
  authorInstitutionsByCountry?: Record<string, string[]>;
  authorCityLocations?: VerifiedCityLocation[];
  publicationYear: number | null;
  publicationMonth?: number | null;
  workType?: string | null;
  venue: string | null;
  doi: string | null;
  arxivId?: string | null;
  abstract: string | null;
  topics: string[];
  sourceLinks: WorkLink[];
  lifetimeCitations: number | null;
  influentialCitations?: number | null;
  annualCountsByYear?: Record<number, number>;
  isResearcherWork: boolean;
  deduplicatedFrom: SourceRecord[];
  matchConfidence: MatchConfidence;
}

export interface CitationEdge {
  id: string;
  citingWorkId: string;
  citedWorkId: string;
  citingPublicationYear: number | null;
  provider: ProviderName;
  provenance: {
    retrievedAt: string;
    queryDescription: string;
    isSelfCitation: boolean;
    isInfluential?: boolean;
    s2Intents?: string[];
    matchConfidence: MatchConfidence;
  };
}

export type EvidenceType =
  | 'citation_passage'
  | 'publication_abstract'
  | 'affiliation_geography'
  | 'citation_count_record'
  | 'co_citation'
  | 'coauthor_history'
  | 'topic_comparison'
  | 'title_analysis';

export type CitationIntentLabel =
  | 'adopted_method'
  | 'extends'
  | 'uses_dataset_or_code'
  | 'discussed'
  | 'background'
  | null;

export interface Evidence {
  id: string;
  type: EvidenceType;
  exactPassage: string | null;
  intentLabel: CitationIntentLabel;
  s2Intents?: string[];
  isInfluential?: boolean;
  sourceWorkIds: string[];
  citedWorkId?: string;
  citingWorkId?: string;
  sourceUrl: string;
  locator: string | null;
  provider: ProviderName;
  retrievedAt: string;
  notes?: string;
}

export type MetricCompleteness =
  | 'complete'
  | 'partial_year'
  | 'truncated_pagination'
  | 'bounded_sample';

export interface Metric {
  id: string;
  key: string;
  label: string;
  definition: string;
  value: number | string | Record<string, number>;
  numericValue: number;
  formattedValue: string;
  unit: string;
  targetWindow: string;
  eligibleWorkIds: string[];
  sourceProvider: ProviderName;
  completeness: MetricCompleteness;
  coverageNote: string;
}

export type StoryKind =
  | 'year_overview'
  | 'biggest_hit'
  | 'breakout'
  | 'sleeper_hit'
  | 'new_release'
  | 'evergreen'
  | 'back_catalog'
  | 'on_your_desk'
  | 'standing_on_shoulders'
  | 'new_collaboration'
  | 'reunion'
  | 'research_passport'
  | 'double_feature'
  | 'research_shift'
  | 'title_personality'
  | 'helped_build'
  | 'unexpected_connection'
  | 'three_ideas'
  | 'open_discovery'
  | 'secret_superfan'
  | 'unexpected_room'
  | 'era_shift'
  | 'deep_cut'
  | 'linguistic_dna'
  | 'research_crew'
  | 'research_games'
  | 'blend_intro'
  | 'blend_collision'
  | 'blend_bridge'
  | 'blend_yinyang'
  | 'blend_pitch'
  | 'recap';

export type VisualLayout =
  | 'hero_number'
  | 'paper_spotlight'
  | 'comparison'
  | 'timeline'
  | 'theme_group'
  | 'quotation'
  | 'recap_grid';

export type ClaimType =
  | 'deterministic_metric'
  | 'adopted_method_passage'
  | 'discussed_work'
  | 'cross_field_connection'
  | 'theme_synthesis'
  | 'open_pattern';

export type ThemePalette =
  | 'aurora'
  | 'ember'
  | 'cobalt'
  | 'emerald'
  | 'violet'
  | 'gold'
  | 'rose'
  | 'slate';

export interface Candidate {
  id: string;
  kind: StoryKind;
  layout: VisualLayout;
  eyebrow: string;
  headline: string;
  conciseBody: string;
  claimType: ClaimType;
  referencedWorkIds: string[];
  referencedMetricIds: string[];
  referencedEvidenceIds: string[];
  exactQuoteUsed: string | null;
  highlightStat: {
    value: string;
    label: string;
    sublabel?: string;
  } | null;
  interactiveQuiz?: InteractiveQuiz | null;
  visualData: Record<string, unknown>;
  methodologyNote: string;
  eligibility: {
    eligible: boolean;
    rationale: string;
    exclusionReason?: string;
  };
  scores: {
    evidenceStrength: number;
    relevanceToYear: number;
    distinctiveness: number;
    total: number;
  };
  source: 'deterministic' | 'llm' | 'hybrid';
}

export interface CardBackPaperRef {
  id: string;
  role: 'researcher_work' | 'citing_work';
  title: string;
  authors: string[];
  year: number | null;
  venueOrSource: string | null;
  url: string;
  provider: ProviderName;
  matchConfidence: MatchConfidence;
}

export interface CardBackPassageRef {
  evidenceId: string;
  passage: string;
  citingPaperTitle: string;
  citedPaperTitle: string;
  locator: string | null;
  s2Intents?: string[];
  isInfluential?: boolean;
  provider: ProviderName;
  url: string;
}

export interface CardBackMetricRef {
  id: string;
  label: string;
  formattedValue: string;
  definition: string;
  provider: ProviderName;
  completeness: MetricCompleteness;
  coverageNote: string;
}

export interface CardBackContent {
  summary: string;
  calculationAndMethod: string;
  sourceProviders: string[];
  retrievedAt: string;
  coverageLimitations: string[];
  selfCitationPolicy: string;
  attribution: string;
  metrics: CardBackMetricRef[];
  papers: CardBackPaperRef[];
  passages: CardBackPassageRef[];
}

export interface Card {
  id: string;
  index: number;
  kind: StoryKind;
  layout: VisualLayout;
  themePalette: ThemePalette;
  eyebrow: string;
  headline: string;
  conciseBody: string;
  highlightStat: {
    value: string;
    label: string;
    sublabel?: string;
  } | null;
  quoteBlock: {
    text: string;
    attribution: string;
    locator?: string | null;
  } | null;
  interactiveQuiz?: InteractiveQuiz | null;
  visualData: Record<string, unknown>;
  recommendedDurationSec: number;
  referencedWorkIds: string[];
  referencedMetricIds: string[];
  evidenceIds: string[];
  back: CardBackContent;
}

export interface Story {
  id: string;
  primaryProvider: ProviderName;
  isLegacySource?: boolean;
  legacySourceLabel?: string | null;
  researcher: Researcher;
  secondResearcher?: Researcher | null;
  isBlend?: boolean;
  tone?: NarratorTone;
  year: number;
  isCurrentYear: boolean;
  yearLabel: string;
  retrievalCutoff: string;
  isDemo: boolean;
  demoLabel: string | null;
  attribution: {
    providerName: string;
    providerUrl: string;
    notice: string;
  };
  dataSources: {
    provider: string;
    role: string;
    status: 'used' | 'skipped' | 'partial' | 'failed';
    note: string;
  }[];
  coverage: {
    completeness: 'complete' | 'partial';
    inspectedPapers: number;
    totalProfilePapers: number;
    excludedUnknownYearCitations: number;
    paginationTruncated: boolean;
    selfCitationsIncluded: boolean;
    warnings: string[];
  };
  generationVersions: {
    schemaVersion: string;
    metricEngineVersion: string;
    promptVersion: string;
    llmModel: string;
    llmStatus: 'validated' | 'prerecorded_demo' | 'fallback_deterministic';
  };
  cards: Card[];
  allCandidatesSummary?: {
    id: string;
    kind: StoryKind;
    eligible: boolean;
    selected: boolean;
    reason: string;
  }[];
  createdAt: string;
}

export type JobState = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';

export type JobStage =
  | 'resolving_profile'
  | 'finding_papers'
  | 'tracing_citations'
  | 'looking_for_connections'
  | 'building_story'
  | 'done';

export interface JobError {
  code: string;
  message: string;
  recoverable: boolean;
  stage: JobStage;
  timestamp: string;
}

export interface Job {
  id: string;
  profileUrl: string;
  canonicalUrl: string;
  authorId: string;
  year: number;
  tone?: NarratorTone;
  demoId: string | null;
  state: JobState;
  stage: JobStage;
  stageLabel: string;
  progressDetail: string;
  liveTeasers?: string[];
  progressCounts: {
    papersFound: number;
    papersInspected: number;
    citingWorksFound: number;
    enrichedWorks: number;
    cardsSelected: number;
  };
  resolvedProfile: {
    name: string;
    affiliation: string | null;
    affiliations?: string[];
    paperCount?: number | null;
    citationCount?: number | null;
    interests: string[];
    samplePublications: {
      title: string;
      year: number | null;
      citations: number | null;
    }[];
  } | null;
  coverageWarnings: string[];
  errors: JobError[];
  cancelled: boolean;
  storyId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface LLMCandidateProposal {
  kind: StoryKind;
  eyebrow: string;
  headline: string;
  conciseBody: string;
  claimType: ClaimType;
  referencedWorkIds: string[];
  referencedMetricIds: string[];
  referencedEvidenceIds: string[];
  exactQuoteUsed: string | null;
  eligibilityRationale: string;
  suggestedVisual: VisualLayout;
  interactiveQuiz?: InteractiveQuiz | null;
  visualData?: Record<string, unknown>;
  importanceScore?: number;
}

export interface OutgoingRefWorkRecord {
  refId: string;
  title: string;
  url: string;
  publicationYear: number | null;
  venue: string | null;
  citedByCount: number | null;
  authors: string[];
  authorInstitutions: string[];
  authorCountries: string[];
  primaryTopic: string | null;
  subfield: string | null;
  field: string | null;
  domain: string | null;
  sourceWorkIds: string[];
}

export interface OutgoingReferencesPayload {
  used: boolean;
  sourceWorksMatchedCount: number;
  totalOutgoingLinks: number;
  references: OutgoingRefWorkRecord[];
}

export interface NormalizedDataset {
  researcher: Researcher;
  targetYear: number;
  isCurrentYear: boolean;
  retrievalCutoff: string;
  works: Work[];
  citationEdges: CitationEdge[];
  evidences: Evidence[];
  outgoingReferences?: OutgoingReferencesPayload;
  excludedUnknownYearCitations: number;
  paginationTruncated: boolean;
  inspectedPapersCount: number;
  totalProfilePapersCount: number;
  coverageWarnings: string[];
  dataSources: Story['dataSources'];
}
