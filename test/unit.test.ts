import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import vm from 'node:vm';
import { buildDemoDataset } from '../src/fixtures/demoProfiles.ts';
import { buildDeterministicCandidates } from '../src/pipeline/candidates.ts';
import {
  buildLexiconWordleFromVisualData,
  buildResearchGamesPayload,
  ensureGamesCardOnStoredStory,
} from '../src/pipeline/games.ts';
import {
  canonicalizeInstitutionName,
  extractCanonicalInstitutions,
  pickPrimaryResearchField,
} from '../src/pipeline/institutions.ts';
import { buildStoryFromDataset } from '../src/pipeline/jobRunner.ts';
import {
  buildValidatedTrajectoryQuiz,
  classifyInstRoomForSighting,
  computeMetrics,
  curateDiverseSightingsList,
  isTrajectoryQuizSound,
} from '../src/pipeline/metrics.ts';
import {
  deduplicateCitationEdges,
  deduplicateSourceRecordsToWorks,
  evaluateWorkMatch,
  normalizeTitle,
} from '../src/pipeline/normalize.ts';
import { selectAndOrderCards } from '../src/pipeline/selection.ts';
import {
  parseAndValidateLLMJsonResponse,
  validateLLMCandidateProposal,
} from '../src/pipeline/validator.ts';
import { generateAndValidateLLMCandidates } from '../src/providers/llm.ts';
import {
  extractCoauthorIdentityKey,
  isExternalPaperConsistentWithAuthor,
  isValidPersonAuthorName,
  verifyGoogleScholarProfileOverlap,
} from '../src/providers/multiPlatform.ts';
import {
  areAuthorNamesCompatibleForShardMerge,
  mergeSamePersonAuthorShards,
  parseAndCanonicalizeSemanticScholarUrl,
  rankAndDedupeAuthorCandidates,
} from '../src/providers/semanticScholar.ts';
import type { NormalizedDataset, SourceRecord } from '../src/types.ts';

describe('Semantic Scholar URL Validation, Canonicalization & Legacy Google Scholar Rejection', () => {
  it('accepts and canonicalizes valid Semantic Scholar author profile URLs (with and without slug)', () => {
    const res1 = parseAndCanonicalizeSemanticScholarUrl(
      'https://www.semanticscholar.org/author/Gabriel-Stanovsky/2157025?sort=influence'
    );
    assert.equal(res1.valid, true);
    assert.equal(res1.authorId, '2157025');
    assert.equal(res1.canonicalUrl, 'https://www.semanticscholar.org/author/2157025');

    const res2 = parseAndCanonicalizeSemanticScholarUrl(
      'https://semanticscholar.org/author/2157025'
    );
    assert.equal(res2.valid, true);
    assert.equal(res2.authorId, '2157025');
    assert.equal(res2.canonicalUrl, 'https://www.semanticscholar.org/author/2157025');
  });

  it('accepts valid Google Scholar profile URLs with ?user= and rejects Google Scholar URLs missing ?user=', () => {
    const validGs = parseAndCanonicalizeSemanticScholarUrl(
      'https://scholar.google.co.il/citations?user=AtkvBFYAAAAJ&hl=en'
    );
    assert.equal(validGs.valid, true);
    assert.equal(validGs.authorId, 'gs:AtkvBFYAAAAJ');
    assert.equal(
      validGs.canonicalUrl,
      'https://scholar.google.com/citations?user=AtkvBFYAAAAJ&hl=en'
    );

    const invalidGs = parseAndCanonicalizeSemanticScholarUrl(
      'https://scholar.google.com/scholar?q=yejin+choi'
    );
    assert.equal(invalidGs.valid, false);
    assert.equal(invalidGs.code, 'LEGACY_GOOGLE_SCHOLAR_URL');
    assert.match(invalidGs.error || '', /Google Scholar|Semantic Scholar/i);
  });

  it('rejects arbitrary non-Semantic Scholar URLs (SSRF prevention)', () => {
    const res = parseAndCanonicalizeSemanticScholarUrl(
      'https://evil.example.com/author/Gabriel-Stanovsky/2157025'
    );
    assert.equal(res.valid, false);
    assert.equal(res.code, 'INVALID_S2_URL');
    assert.match(res.error || '', /semanticscholar\.org/i);
  });

  it('rejects Semantic Scholar paper URLs that are not author profiles', () => {
    const res = parseAndCanonicalizeSemanticScholarUrl(
      'https://www.semanticscholar.org/paper/Evaluating-Gender-Bias-Stanovsky/88b8f0d8a87924f27bc2ef379e6aa4b1f1db88b6'
    );
    assert.equal(res.valid, false);
    assert.match(res.error || '', /author profile/i);
  });
});

describe('Identity Matching, Version Deduplication & Part-Number Safety', () => {
  it('deduplicates preprint (arXiv) and published conference versions while retaining all Semantic Scholar paperIds', () => {
    const records: SourceRecord[] = [
      {
        provider: 'semantic_scholar',
        providerWorkId: 's2_paper_preprint_111',
        corpusId: '100111',
        arxivId: '2409.12345',
        title: 'Equivariant Flow Matching for Molecular Docking',
        authors: ['E. Vance', 'A. Haddad'],
        publicationYear: 2024,
        doi: '10.48550/arxiv.2409.12345',
        url: 'https://www.semanticscholar.org/paper/s2_paper_preprint_111',
        lifetimeCitations: 4,
        influentialCitations: 1,
        venue: 'arXiv.org',
        isPreprint: true,
      },
      {
        provider: 'semantic_scholar',
        providerWorkId: 's2_paper_published_222',
        corpusId: '100222',
        arxivId: '2409.12345',
        title: 'Equivariant Flow Matching for Molecular Docking',
        authors: ['Elena Vance', 'Amira Haddad'],
        publicationYear: 2025,
        doi: '10.1038/s41592-025-0001-x',
        url: 'https://www.semanticscholar.org/paper/s2_paper_published_222',
        lifetimeCitations: 11,
        influentialCitations: 3,
        venue: 'Nature Methods',
        isPreprint: false,
      },
    ];

    const works = deduplicateSourceRecordsToWorks(records, true);
    assert.equal(works.length, 1);
    assert.equal(works[0].publicationYear, 2025); // Prefers published venue year
    assert.equal(works[0].venue, 'Nature Methods');
    assert.equal(works[0].lifetimeCitations, 11);
    assert.equal(works[0].influentialCitations, 3);
    assert.equal(works[0].deduplicatedFrom.length, 2);
  });

  it('matches works by exact Semantic Scholar paperId or CorpusId', () => {
    const check = evaluateWorkMatch(
      {
        title: 'Short Title',
        authors: ['G. Stanovsky'],
        publicationYear: 2024,
        semanticScholarId: 'abc123def456',
      },
      {
        title: 'Short Title (Extended Version)',
        authors: ['Gabriel Stanovsky'],
        publicationYear: 2024,
        semanticScholarId: 'abc123def456',
      }
    );
    assert.equal(check.matches, true);
    assert.equal(check.confidence, 'exact_s2_id');
  });

  it('merges renamed arXiv preprint + camera-ready venue paper via embedded arXiv DOI, OCR typos, and Invited Talk variants without merging distinct annual reports', () => {
    const mk = (overrides: Partial<SourceRecord>): SourceRecord => ({
      provider: 'semantic_scholar',
      providerWorkId: 'id_' + Math.random().toString(36).slice(2, 8),
      title: 'Untitled',
      authors: ['Adi Simhi', 'Gabriel Stanovsky', 'Yonatan Belinkov'],
      publicationYear: 2025,
      doi: null,
      arxivId: null,
      url: 'https://www.semanticscholar.org/paper/test',
      venue: null,
      lifetimeCitations: 10,
      isPreprint: false,
      ...overrides,
    });

    const works = deduplicateSourceRecordsToWorks(
      [
        // 1. Renamed arXiv v1 (arXiv ID embedded ONLY in doi) + EMNLP 2025 camera-ready (arxivId field)
        mk({
          providerWorkId: 's2_trust_arxiv',
          title: "Trust Me, I'm Wrong: High-Certainty Hallucinations in LLMs",
          venue: 'arXiv.org',
          doi: '10.48550/arxiv.2502.12964',
          arxivId: null,
          lifetimeCitations: 45,
          isPreprint: true,
        }),
        mk({
          providerWorkId: 's2_trust_emnlp',
          title: "Trust Me, I'm Wrong: LLMs Hallucinate with Certainty Despite Knowing the Answer",
          venue: 'Conference on Empirical Methods in Natural Language Processing',
          doi: '10.18653/v1/2025.findings-emnlp.792',
          arxivId: '2502.12964',
          lifetimeCitations: 40,
          isPreprint: false,
        }),
        // 2. OCR margin stamp, Invited Talk / smart-quote & 1-transposition typo duplicates
        mk({
          providerWorkId: 's2_gql_1',
          title: 'A Researcher’s Digest of GQL',
          authors: ['Liat Peterfreund'],
          publicationYear: 2023,
          venue: null,
        }),
        mk({
          providerWorkId: 's2_gql_2',
          title: "A Researcher's Digest of GQL (Invited Talk)",
          authors: ['Liat Peterfreund'],
          publicationYear: 2023,
          venue: 'ICDT',
        }),
        mk({
          providerWorkId: 's2_span_1',
          title: 'Grammars for Document Spanners',
          authors: ['Liat Peterfreund'],
          publicationYear: 2020,
          venue: 'ICDT',
        }),
        mk({
          providerWorkId: 's2_span_2',
          title: 'Grammars for Document Spanenrs',
          authors: ['Liat Peterfreund'],
          publicationYear: 2020,
          venue: null,
        }),
        mk({
          providerWorkId: 's2_ocr_1',
          title: 'Weight Annotation in Information Extraction',
          authors: ['Liat Peterfreund'],
          publicationYear: 2019,
          venue: 'ICDT',
        }),
        mk({
          providerWorkId: 's2_ocr_2',
          title: 'D B ] 7 O ct 2 01 9 Weight Annotation in Information Extraction',
          authors: ['Liat Peterfreund'],
          publicationYear: 2019,
          venue: null,
        }),
        // 3. Distinct annual reports MUST NOT merge
        mk({
          providerWorkId: 's2_dei_2022',
          title: 'Diversity, Equity and Inclusion Activities in Database Conferences: A 2022 Report',
          authors: ['Liat Peterfreund'],
          publicationYear: 2023,
          venue: 'SIGMOD Record',
        }),
        mk({
          providerWorkId: 's2_dei_2023',
          title: 'Diversity, Equity and Inclusion Activities in Database Conferences: A 2023 Report',
          authors: ['Liat Peterfreund'],
          publicationYear: 2024,
          venue: 'SIGMOD Record',
        }),
      ],
      true
    );

    assert.equal(works.length, 6, `Expected 6 deduplicated works, got ${works.length}: ${works.map((w) => w.title).join(' | ')}`);
    const trust = works.find((w) => /Trust Me/i.test(w.title));
    assert.ok(trust);
    assert.equal(trust.deduplicatedFrom.length, 2, 'Both Trust Me records must be retained in deduplicatedFrom');
    assert.equal(trust.title, "Trust Me, I'm Wrong: LLMs Hallucinate with Certainty Despite Knowing the Answer");
    assert.equal(trust.venue, 'Conference on Empirical Methods in Natural Language Processing');
    assert.equal(trust.doi, '10.18653/v1/2025.findings-emnlp.792');
    assert.equal(trust.arxivId, '2502.12964');
  });

  it('does NOT indiscriminately merge similarly titled Part I and Part II papers', () => {
    const check = evaluateWorkMatch(
      {
        title: 'Foundations of Lattice Folding Schemes: Part I',
        authors: ['Jordan Chen'],
        publicationYear: 2025,
      },
      {
        title: 'Foundations of Lattice Folding Schemes: Part II',
        authors: ['Jordan Chen'],
        publicationYear: 2025,
      }
    );
    assert.equal(check.matches, false);
  });
});

describe('Time & Counting Rules: Citation Links vs Distinct Citing Papers & Never Using Lifetime CitationCount as Annual Count', () => {
  it('counts 3 citation links and 1 distinct citing paper when a single paper cites 3 researcher works, ignoring lifetimeCitations for annual counts', () => {
    const Y = 2025;
    const dataset: NormalizedDataset = {
      researcher: {
        id: 'res_test',
        name: 'Prof. Gabriel Stanovsky',
        affiliation: 'The Hebrew University of Jerusalem',
        submittedUrl: 'https://www.semanticscholar.org/author/Gabriel-Stanovsky/2157025',
        canonicalUrl: 'https://www.semanticscholar.org/author/2157025',
        semanticScholarAuthorId: '2157025',
      },
      targetYear: Y,
      isCurrentYear: false,
      retrievalCutoff: '2026-11-12T00:00:00Z',
      excludedUnknownYearCitations: 2,
      paginationTruncated: false,
      inspectedPapersCount: 3,
      totalProfilePapersCount: 3,
      coverageWarnings: [],
      dataSources: [],
      works: [
        {
          id: 'rw_1',
          providerIds: { semanticScholarId: 's2_rw_1' },
          title: 'Researcher Paper One',
          normalizedTitle: 'researcher paper one',
          authors: ['Gabriel Stanovsky'],
          authorCountries: [],
          publicationYear: 2019,
          venue: 'ACL',
          doi: null,
          abstract: null,
          topics: ['Computer Science'],
          sourceLinks: [],
          lifetimeCitations: 950, // High lifetime citationCount must NEVER be used as annual count!
          isResearcherWork: true,
          deduplicatedFrom: [],
          matchConfidence: 'primary',
        },
        {
          id: 'rw_2',
          providerIds: { semanticScholarId: 's2_rw_2' },
          title: 'Researcher Paper Two',
          normalizedTitle: 'researcher paper two',
          authors: ['Gabriel Stanovsky'],
          authorCountries: [],
          publicationYear: 2021,
          venue: 'EMNLP',
          doi: null,
          abstract: null,
          topics: ['Computer Science'],
          sourceLinks: [],
          lifetimeCitations: 420,
          isResearcherWork: true,
          deduplicatedFrom: [],
          matchConfidence: 'primary',
        },
        {
          id: 'rw_3',
          providerIds: { semanticScholarId: 's2_rw_3' },
          title: 'Researcher Paper Three',
          normalizedTitle: 'researcher paper three',
          authors: ['Gabriel Stanovsky'],
          authorCountries: [],
          publicationYear: 2023,
          venue: 'TACL',
          doi: null,
          abstract: null,
          topics: ['Computer Science'],
          sourceLinks: [],
          lifetimeCitations: 180,
          isResearcherWork: true,
          deduplicatedFrom: [],
          matchConfidence: 'primary',
        },
        {
          id: 'cw_single_2025',
          providerIds: { semanticScholarId: 's2_cw_2025' },
          title: 'Omnibus Citing Paper Published in 2025',
          normalizedTitle: 'omnibus citing paper published in 2025',
          authors: ['Other Author'],
          authorCountries: ['Canada'],
          publicationYear: 2025,
          venue: 'Journal X',
          doi: null,
          abstract: null,
          topics: [],
          sourceLinks: [],
          lifetimeCitations: 0,
          isResearcherWork: false,
          deduplicatedFrom: [],
          matchConfidence: 'exact_s2_id',
        },
        {
          id: 'cw_old_2024',
          providerIds: { semanticScholarId: 's2_cw_2024' },
          title: 'Citing Paper Published in 2024',
          normalizedTitle: 'citing paper published in 2024',
          authors: ['Other Author'],
          authorCountries: [],
          publicationYear: 2024,
          venue: 'Journal Y',
          doi: null,
          abstract: null,
          topics: [],
          sourceLinks: [],
          lifetimeCitations: 0,
          isResearcherWork: false,
          deduplicatedFrom: [],
          matchConfidence: 'exact_s2_id',
        },
      ],
      citationEdges: [
        // 1 paper in 2025 citing all 3 researcher works (plus a duplicate edge to test pair deduplication)
        {
          id: 'e1',
          citingWorkId: 'cw_single_2025',
          citedWorkId: 'rw_1',
          citingPublicationYear: 2025,
          provider: 'semantic_scholar',
          provenance: {
            retrievedAt: '2026-11-12T00:00:00Z',
            queryDescription: 'test',
            isSelfCitation: false,
            matchConfidence: 'exact_s2_id',
          },
        },
        {
          id: 'e1_dup',
          citingWorkId: 'cw_single_2025',
          citedWorkId: 'rw_1',
          citingPublicationYear: 2025,
          provider: 'semantic_scholar',
          provenance: {
            retrievedAt: '2026-11-12T00:00:00Z',
            queryDescription: 'test dup',
            isSelfCitation: false,
            matchConfidence: 'exact_s2_id',
          },
        },
        {
          id: 'e2',
          citingWorkId: 'cw_single_2025',
          citedWorkId: 'rw_2',
          citingPublicationYear: 2025,
          provider: 'semantic_scholar',
          provenance: {
            retrievedAt: '2026-11-12T00:00:00Z',
            queryDescription: 'test',
            isSelfCitation: false,
            matchConfidence: 'exact_s2_id',
          },
        },
        {
          id: 'e3',
          citingWorkId: 'cw_single_2025',
          citedWorkId: 'rw_3',
          citingPublicationYear: 2025,
          provider: 'semantic_scholar',
          provenance: {
            retrievedAt: '2026-11-12T00:00:00Z',
            queryDescription: 'test',
            isSelfCitation: false,
            matchConfidence: 'exact_s2_id',
          },
        },
        // Non-target-year edge (2024) must be excluded from 2025 counts
        {
          id: 'e4_2024',
          citingWorkId: 'cw_old_2024',
          citedWorkId: 'rw_1',
          citingPublicationYear: 2024,
          provider: 'semantic_scholar',
          provenance: {
            retrievedAt: '2026-11-12T00:00:00Z',
            queryDescription: 'test',
            isSelfCitation: false,
            matchConfidence: 'exact_s2_id',
          },
        },
      ],
      evidences: [],
    };

    const deduped = deduplicateCitationEdges(dataset.citationEdges);
    assert.equal(deduped.length, 4);

    const bundle = computeMetrics(dataset);
    assert.equal(bundle.citationLinksCountY, 3);
    assert.equal(bundle.distinctCitingPapersCountY, 1);
    assert.equal(bundle.paperStatsByWorkId.get('rw_1')?.citationsInY, 1);
  });

  it('omits Breakout on partial current year unless YTD monotonically surges past Y-1', () => {
    // 1. Flat / slight partial-year delta must NOT trigger Breakout
    const { dataset: flatDs } = buildDemoDataset('established', 2026);
    flatDs.isCurrentYear = true;
    flatDs.researcher.isDemo = false;
    for (const w of flatDs.works.filter((x) => x.isResearcherWork)) {
      w.annualCountsByYear = { 2024: 10, 2025: 10, 2026: 11 };
    }
    const flatBundle = computeMetrics(flatDs);
    assert.equal(flatBundle.breakoutCandidate, null);

    // 2. Proven >= 1.5x YTD surge over full Y-1 DOES trigger Breakout even during partial current year
    const { dataset: surgeDs } = buildDemoDataset('established', 2026);
    surgeDs.isCurrentYear = true;
    surgeDs.researcher.isDemo = false;
    const targetWork = surgeDs.works.find((w) => w.isResearcherWork && (w.publicationYear || 2026) <= 2024);
    assert.ok(targetWork);
    targetWork.annualCountsByYear = { 2023: 3, 2024: 4, 2025: 5, 2026: 16 };
    const surgeBundle = computeMetrics(surgeDs);
    assert.ok(surgeBundle.breakoutCandidate, 'Monotonic partial-year surge should emit breakoutCandidate');
    assert.equal(surgeBundle.breakoutCandidate.work.id, targetWork.id);
    assert.equal(surgeBundle.breakoutCandidate.absoluteIncrease, 11);
  });

  it('emits mutually distinct Breakout, Sleeper Hit, and Evergreen cards on live profiles when earned', () => {
    const { dataset } = buildDemoDataset('established', 2026);
    dataset.isCurrentYear = true;
    dataset.researcher.isDemo = false;
    const rWorks = dataset.works.filter((w) => w.isResearcherWork);
    assert.ok(rWorks.length >= 4);

    // Paper 0 (2020): Breakout surge (2025: 20 -> 2026: 64)
    rWorks[0].publicationYear = 2020;
    rWorks[0].annualCountsByYear = { 2020: 5, 2021: 10, 2022: 14, 2023: 16, 2024: 18, 2025: 20, 2026: 64 };
    // Paper 1 (2018): Deep Cut (oldest cited in 2026)
    rWorks[1].publicationYear = 2018;
    rWorks[1].annualCountsByYear = { 2018: 4, 2019: 5, 2020: 3, 2021: 2, 2022: 1, 2023: 1, 2024: 1, 2025: 1, 2026: 2 };
    // Paper 2 (2019): Sleeper Hit (dipped 12 -> 9, then woke up to 38)
    rWorks[2].publicationYear = 2019;
    rWorks[2].annualCountsByYear = { 2019: 15, 2020: 18, 2021: 16, 2022: 14, 2023: 13, 2024: 12, 2025: 9, 2026: 38 };
    // Paper 3 (2021): Evergreen (6 straight years >= 25/yr)
    rWorks[3].publicationYear = 2021;
    rWorks[3].annualCountsByYear = { 2021: 28, 2022: 34, 2023: 39, 2024: 36, 2025: 32, 2026: 31 };

    const bundle = computeMetrics(dataset);
    assert.equal(bundle.breakoutCandidate?.work.id, rWorks[0].id);
    assert.equal(bundle.sleeperHitCandidate?.stat.work.id, rWorks[2].id);
    assert.equal(bundle.evergreenCandidate?.work.id, rWorks[3].id);

    const det = buildDeterministicCandidates(dataset, bundle);
    const { cards } = selectAndOrderCards(dataset, bundle, det, []);
    const kinds = new Set(cards.map((c) => c.kind));
    assert.ok(kinds.has('breakout'), 'Live story should include earned Breakout card');
    assert.ok(kinds.has('sleeper_hit'), 'Live story should include earned Sleeper Hit card');
    assert.ok(kinds.has('evergreen'), 'Live story should include earned Evergreen card');

    const spotlightPrimaryIds = cards
      .filter((c) => ['deep_cut', 'breakout', 'sleeper_hit', 'evergreen'].includes(c.kind))
      .map((c) => c.referencedWorkIds[0]);
    assert.equal(
      spotlightPrimaryIds.length,
      new Set(spotlightPrimaryIds).size,
      'Deep Cut, Breakout, Sleeper Hit, and Evergreen must each celebrate a distinct paper'
    );
  });
});

describe('LLM Output Validation, Quote Verification & Grounding Rules (Including Automated S2 Signals)', () => {
  it('rejects invented workIds, invented metricIds, and fabricated quotes', () => {
    const { dataset } = buildDemoDataset('established', 2025);
    const bundle = computeMetrics(dataset);

    const badWorkOutcome = validateLLMCandidateProposal(
      {
        kind: 'helped_build',
        eyebrow: 'TEST',
        headline: 'Test headline',
        conciseBody: 'Test body',
        claimType: 'adopted_method_passage',
        referencedWorkIds: ['rw_invented_999'],
        referencedMetricIds: [],
        referencedEvidenceIds: ['ev_demo_helped_build_1'],
        exactQuoteUsed: null,
        eligibilityRationale: 'test',
        suggestedVisual: 'quotation',
      },
      dataset,
      bundle,
      0
    );
    assert.equal(badWorkOutcome.valid, false);
    assert.match(badWorkOutcome.rejectionReason || '', /unknown workId/i);

    const badQuoteOutcome = validateLLMCandidateProposal(
      {
        kind: 'helped_build',
        eyebrow: 'TEST',
        headline: 'Test headline',
        conciseBody: 'Test body',
        claimType: 'adopted_method_passage',
        referencedWorkIds: ['rw_vance_2019_gnn', 'cw_robotics_polymer_2025'],
        referencedMetricIds: [],
        referencedEvidenceIds: ['ev_demo_helped_build_1'],
        exactQuoteUsed: 'We completely fabricated this quote that does not exist in the paper.',
        eligibilityRationale: 'test',
        suggestedVisual: 'quotation',
      },
      dataset,
      bundle,
      0
    );
    assert.equal(badQuoteOutcome.valid, false);
    assert.match(badQuoteOutcome.rejectionReason || '', /does not match any stored source passage/i);
  });

  it('rejects "You helped someone build something" when passage only discusses work, even if isInfluential=true and s2Intents=["methodology"]', () => {
    const { dataset, prerecordedLlmJson } = buildDemoDataset('sparse', 2025);
    // Attach automated S2 intent & influential flags to a discussed-only passage to prove they cannot bypass text verification
    dataset.evidences[0].isInfluential = true;
    dataset.evidences[0].s2Intents = ['methodology', 'result'];

    const bundle = computeMetrics(dataset);
    const parsed = parseAndValidateLLMJsonResponse(prerecordedLlmJson);
    assert.equal(parsed.valid, true);
    assert.equal(parsed.proposals.length, 1);

    const outcome = validateLLMCandidateProposal(parsed.proposals[0], dataset, bundle, 0);
    assert.equal(outcome.valid, false);
    assert.match(
      outcome.rejectionReason || '',
      /only discusses or references the work/i
    );
  });
});

describe('Adaptive Selection, Semantic Scholar Attribution & Overlap Suppression', () => {
  it('produces rich cards for Established profile, focused cards for Early-Career, and unpadded cards for Sparse profile with Semantic Scholar attribution', async () => {
    const est = buildDemoDataset('established', 2025);
    const estMetrics = computeMetrics(est.dataset);
    const estLlm = await generateAndValidateLLMCandidates(est.dataset, estMetrics, {
      prerecordedJson: est.prerecordedLlmJson,
    });
    const estStory = buildStoryFromDataset(est.dataset, {
      isDemo: true,
      demoLabel: est.demoLabel,
      llmCandidates: estLlm.candidates,
      llmStatus: estLlm.status,
      llmModel: estLlm.modelName,
    });

    assert.ok(estStory.attribution.notice.includes('Semantic Scholar'));
    assert.ok(
      estStory.cards.length >= 7 && estStory.cards.length <= 10,
      `Expected 7-10 cards for established researcher, got ${estStory.cards.length}`
    );
    const estKinds = estStory.cards.map((c) => c.kind);
    assert.equal(estKinds[0], 'year_overview');
    assert.equal(estKinds[estKinds.length - 1], 'recap');
    assert.ok(estKinds.includes('helped_build'));
    assert.ok(estKinds.includes('unexpected_connection'));
    assert.ok(estKinds.includes('three_ideas'));

    // Early-Career profile ("Your year in two ideas")
    const early = buildDemoDataset('early_career', 2025);
    const earlyMetrics = computeMetrics(early.dataset);
    const earlyLlm = await generateAndValidateLLMCandidates(early.dataset, earlyMetrics, {
      prerecordedJson: early.prerecordedLlmJson,
    });
    const earlyStory = buildStoryFromDataset(early.dataset, {
      isDemo: true,
      demoLabel: early.demoLabel,
      llmCandidates: earlyLlm.candidates,
      llmStatus: earlyLlm.status,
      llmModel: earlyLlm.modelName,
    });

    const threeIdeasCard = earlyStory.cards.find((c) => c.kind === 'three_ideas');
    assert.ok(threeIdeasCard, 'Early-career story should include theme synthesis card');
    assert.match(threeIdeasCard.headline, /two ideas/i);

    // Sparse profile (no padding!)
    const sparse = buildDemoDataset('sparse', 2025);
    const sparseMetrics = computeMetrics(sparse.dataset);
    const sparseLlm = await generateAndValidateLLMCandidates(sparse.dataset, sparseMetrics, {
      prerecordedJson: sparse.prerecordedLlmJson,
    });
    const sparseStory = buildStoryFromDataset(sparse.dataset, {
      isDemo: true,
      demoLabel: sparse.demoLabel,
      llmCandidates: sparseLlm.candidates,
      llmStatus: sparseLlm.status,
      llmModel: sparseLlm.modelName,
    });

    assert.ok(
      sparseStory.cards.length <= 4,
      `Sparse profile should not be padded; got ${sparseStory.cards.length} cards`
    );
    assert.ok(!sparseStory.cards.some((c) => c.kind === 'helped_build'));
    assert.ok(!sparseStory.cards.some((c) => c.kind === 'three_ideas'));
  });

  it('suppresses overlapping single-paper celebration cards on the same primary paper', () => {
    const { dataset } = buildDemoDataset('established', 2025);
    dataset.works[0].annualCountsByYear = { 2024: 3, 2025: 9 };
    const bundle = computeMetrics(dataset);
    const det = buildDeterministicCandidates(dataset, bundle);
    const { cards } = selectAndOrderCards(dataset, bundle, det, []);

    const singlePaperCards = cards.filter((c) =>
      ['biggest_hit', 'breakout', 'sleeper_hit', 'evergreen'].includes(c.kind)
    );
    const primaryWorkIds = singlePaperCards.map((c) => c.referencedWorkIds[0]);
    const uniquePrimaryWorkIds = new Set(primaryWorkIds);
    assert.equal(
      primaryWorkIds.length,
      uniquePrimaryWorkIds.size,
      'Each single-paper celebration card must celebrate a distinct researcher paper'
    );
  });

  it('builds a rich V5 live magazine up to 13 pages with Sunday Games, earned trajectory spreads, without retired kinds, and with coverLines + chart visualData', () => {
    const { dataset } = buildDemoDataset('established', 2025);
    dataset.researcher.isDemo = false;
    const bundle = computeMetrics(dataset);
    const det = buildDeterministicCandidates(dataset, bundle);
    const { cards } = selectAndOrderCards(dataset, bundle, det, []);

    assert.ok(cards.length <= 13, `Live magazine should be capped at 13 pages, got ${cards.length}`);
    assert.equal(cards[0].kind, 'year_overview');
    assert.equal(cards[cards.length - 1].kind, 'recap');
    assert.equal(cards[cards.length - 2].kind, 'research_games', 'Sunday Games spread should sit right before Back Cover');
    assert.ok(!cards.some((c) => c.kind === 'three_ideas'), 'Live magazine must exclude three_ideas');
    assert.ok(!cards.some((c) => c.kind === 'open_discovery'), 'Live magazine must exclude personas');
    assert.ok(!cards.some((c) => c.kind === 'title_personality'), 'Live magazine must exclude title_personality');
    assert.ok(!cards.some((c) => c.kind === 'unexpected_connection'), 'Live magazine must exclude unexpected_connection');
    assert.ok(!cards.some((c) => c.kind === 'biggest_hit'), 'Live magazine must exclude retired biggest_hit');

    const coverVd = cards[0].visualData as { coverLines?: unknown[]; yearlyPubSeries?: unknown[] };
    assert.ok(Array.isArray(coverVd.coverLines) && coverVd.coverLines.length > 0, 'Cover should carry inside coverLines');
    assert.ok(Array.isArray(coverVd.yearlyPubSeries) && coverVd.yearlyPubSeries.length > 0, 'Cover should carry yearlyPubSeries for FIG. 1');
  });

  it('never attributes a foreign coauthor institution to a different country on multi-country citing papers', () => {
    const { dataset } = buildDemoDataset('established', 2025);
    const multiCountryCiting = dataset.works.find((w) => !w.isResearcherWork && w.publicationYear === 2025);
    assert.ok(multiCountryCiting);
    multiCountryCiting.authorCountries = ['United States', 'Spain'];
    multiCountryCiting.authorInstitutions = ['Stanford University', 'Universitat Politècnica de Catalunya'];
    multiCountryCiting.authorInstitutionsByCountry = {
      'United States': ['Stanford University'],
      Spain: ['Universitat Politècnica de Catalunya'],
    };

    const bundle = computeMetrics(dataset);
    const spainStat = bundle.countryStats.find((c) => c.country === 'Spain');
    assert.ok(spainStat, 'Spain should appear in countryStats');
    const matchingSample = spainStat.sampleWorks.find((s) => s.id === multiCountryCiting.id);
    assert.ok(matchingSample, 'Multi-country paper should be in Spain sampleWorks');
    assert.equal(
      matchingSample.institution,
      'Universitat Politècnica de Catalunya',
      'Spain pin must show the Spanish institution, NOT Stanford University'
    );

    // Also verify safe behavior when authorInstitutionsByCountry is missing on a multi-country paper
    delete multiCountryCiting.authorInstitutionsByCountry;
    const bundleLegacy = computeMetrics(dataset);
    const spainLegacy = bundleLegacy.countryStats.find((c) => c.country === 'Spain');
    const sampleLegacy = spainLegacy?.sampleWorks.find((s) => s.id === multiCountryCiting.id);
    assert.equal(
      sampleLegacy?.institution,
      null,
      'Must NOT blindly assign authorInstitutions[0] (Stanford) to Spain when country-institution map is absent'
    );
  });

  it('disambiguates coauthors by first+last name, excludes proceedings volumes, and attaches per-year papers to timeline dots', () => {
    const { dataset } = buildDemoDataset('established', 2026);
    const makeWork = (id: string, title: string, year: number, authors: string[]) => ({
      ...dataset.works[0],
      id,
      title,
      normalizedTitle: title.toLowerCase(),
      publicationYear: year,
      authors,
      isResearcherWork: true,
    });
    dataset.researcher.name = 'Gabriel Stanovsky';
    dataset.works = [
      makeWork('w1', 'Proposition Knowledge Graphs', 2014, ['Gabriel Stanovsky', 'Omer Levy', 'Ido Dagan']),
      makeWork('w2', 'Proceedings of the 1st Workshop on NLP for Positive Impact', 2021, ['Gabriel Stanovsky', 'Ehud Aharoni', 'Ran Levy']),
      makeWork('w3', 'Collecting a Gender Bias Dataset', 2021, ['Gabriel Stanovsky', 'Shahar Levy']),
      makeWork('w4', 'SEAM: A Stochastic Benchmark', 2024, ['Gabriel Stanovsky', 'Shahar Levy']),
      makeWork('w5', 'Can Agents Infer Environment', 2026, ['Gabriel Stanovsky', 'Roee Aharoni']),
      makeWork('w6', 'ScheMatiQ: Structured Data Discovery', 2026, ['Gabriel Stanovsky', 'Shahar Levy']),
    ];

    const bundle = computeMetrics(dataset);
    // Must NOT fabricate a reunion between Ehud Aharoni (2021 Proceedings) and Roee Aharoni (2026)!
    assert.equal(
      bundle.reunionCollaborators.some((r) => /aharoni/i.test(r.displayName)),
      false,
      'Proceedings volume + distinct first name (Ehud vs Roee Aharoni) must NOT trigger a reunion'
    );

    const shahar = bundle.careerCoauthorTimelines.find((t) => /shahar levy/i.test(t.name));
    assert.ok(shahar, 'Shahar Levy should appear in careerCoauthorTimelines');
    assert.deepEqual(shahar.years, [2021, 2024, 2026], 'Shahar Levy must NOT include Omer Levy’s 2014 paper');
    assert.equal(shahar.papersByYear[2026]?.[0]?.title, 'ScheMatiQ: Structured Data Discovery');
    assert.equal(shahar.papersByYear[2024]?.[0]?.title, 'SEAM: A Stochastic Benchmark');
  });

  it('aggregates strictly verified city-level pins deduplicated per citing paper and keeps country fallbacks', () => {
    const { dataset } = buildDemoDataset('established', 2025);
    const citing = dataset.works.filter((w) => !w.isResearcherWork && w.publicationYear === 2025);
    assert.ok(citing.length >= 2);
    citing[0].authorCountries = ['United States', 'Spain'];
    citing[0].authorCityLocations = [
      { city: 'San Diego', region: 'California', country: 'United States', lat: 32.71571, lon: -117.16472, institution: 'University of California San Diego' },
      { city: 'San Diego', region: 'California', country: 'United States', lat: 32.71571, lon: -117.16472, institution: 'University of California San Diego' },
      { city: 'Barcelona', region: 'Catalonia', country: 'Spain', lat: 41.38879, lon: 2.15899, institution: 'Universitat Pompeu Fabra' },
    ];
    citing[1].authorCountries = ['Tanzania'];
    citing[1].authorCityLocations = undefined; // No verified city -> must default cleanly to country!

    const bundle = computeMetrics(dataset);
    const sd = bundle.cityStats.find((c) => c.city === 'San Diego');
    assert.ok(sd, 'San Diego should appear in cityStats');
    assert.equal(sd.count, 1, 'Duplicate coauthors in San Diego on 1 citing paper must count as 1');
    assert.equal(sd.institutions[0]?.name, 'University of California San Diego');

    const bcn = bundle.cityStats.find((c) => c.city === 'Barcelona');
    assert.ok(bcn, 'Barcelona should appear in cityStats');
    assert.equal(bcn.country, 'Spain');

    assert.equal(
      bundle.cityStats.some((c) => c.country === 'Tanzania'),
      false,
      'Unverified country must NOT fabricate a city pin'
    );
  });

  it('builds Y-anchored collaboration timelines with streaks, comebacks, newcomers, and excludes Signature Collaborators (research_crew)', () => {
    const { dataset } = buildDemoDataset('established', 2026);
    dataset.researcher.isDemo = false;
    dataset.researcher.name = 'Gabriel Stanovsky';
    const makeWork = (id: string, title: string, year: number, authors: string[]) => ({
      ...dataset.works[0],
      id,
      title,
      normalizedTitle: title.toLowerCase(),
      publicationYear: year,
      authors,
      isResearcherWork: true,
    });

    dataset.works = [
      makeWork('w_old', 'Archive Foundations', 2018, ['Gabriel Stanovsky', 'Ido Dagan']),
      makeWork('w_old2', 'Archive Extensions', 2019, ['Gabriel Stanovsky', 'Ido Dagan']),
      makeWork('w_cb1', 'Comeback Seed', 2024, ['Gabriel Stanovsky', 'Asaf Yehudai', 'Gili Lior']),
      makeWork('w_st1', 'Streak Year 1', 2023, ['Gabriel Stanovsky', 'Gili Lior']),
      makeWork('w_st2', 'Streak Year 3', 2025, ['Gabriel Stanovsky', 'Gili Lior']),
      makeWork('w_26a', '2026 Return & Streak Paper', 2026, ['Gabriel Stanovsky', 'Asaf Yehudai', 'Gili Lior']),
      makeWork('w_26b', '2026 Brand New Collab', 2026, ['Gabriel Stanovsky', 'Shauli Ravfogel']),
    ];

    const bundle = computeMetrics(dataset);
    // Ido Dagan was NOT active in 2026 -> must NOT appear in activeYearTimelines
    assert.equal(
      bundle.activeYearTimelines.some((t) => /dagan/i.test(t.name)),
      false,
      'activeYearTimelines must ONLY include collaborators active in targetYear (2026)'
    );

    const comeback = bundle.activeYearTimelines.find((t) => /yehudai/i.test(t.name));
    assert.ok(comeback, 'Asaf Yehudai should be in activeYearTimelines');
    assert.equal(comeback.gapYears, 2);
    assert.equal(comeback.badge, 'BACK AFTER 2 YRS');

    const streak = bundle.activeYearTimelines.find((t) => /lior/i.test(t.name));
    assert.ok(streak, 'Gili Lior should be in activeYearTimelines');
    assert.equal(streak.streakYears, 4);
    assert.equal(streak.badge, '4-YR STREAK');

    const newcomer = bundle.activeYearTimelines.find((t) => /ravfogel/i.test(t.name));
    assert.ok(newcomer, 'Shauli Ravfogel should be in activeYearTimelines');
    assert.equal(newcomer.isNewInY, true);
    assert.equal(newcomer.badge, 'NEW IN 2026');

    const mix2026 = bundle.yearlyCollabMix.find((m) => m.year === 2026);
    assert.ok(mix2026);
    assert.equal(mix2026.firstTimeCount, 1);
    assert.equal(mix2026.returningCount, 2);

    const det = buildDeterministicCandidates(dataset, bundle);
    const { cards } = selectAndOrderCards(dataset, bundle, det, []);
    assert.equal(
      cards.some((c) => c.kind === 'research_crew'),
      false,
      'Live magazine must NEVER emit Signature Collaborators (research_crew)'
    );
    const timelineCard = cards.find((c) => c.kind === 'new_collaboration' || c.kind === 'reunion');
    assert.ok(timelineCard, 'Live magazine should include the Y-anchored collaboration timeline spread');

    // Verify all Y-active collaborators are included without arbitrary 7-row truncation!
    const extraNames = [
      'Alice Alpha',
      'Benny Beta',
      'Clara Gamma',
      'David Delta',
      'Elena Epsilon',
      'Farid Zeta',
      'Grace Eta',
      'Hana Theta',
      'Ivan Iota',
      'Jules Kappa',
    ];
    extraNames.forEach((name, i) => {
      dataset.works.push(makeWork(`w_extra_${i}`, `2026 Extra Study ${i}`, 2026, ['Gabriel Stanovsky', name]));
    });
    const expandedBundle = computeMetrics(dataset);
    assert.ok(
      expandedBundle.activeYearTimelines.length >= 13,
      `Expected all >=13 active 2026 collaborators, got ${expandedBundle.activeYearTimelines.length}`
    );
  });

  it('collects multiple unexpected external domain institutions with verified locations and excludes journals/dissertations for Field Sightings', () => {
    const { dataset } = buildDemoDataset('established', 2026);
    const citing = dataset.works.filter((w) => !w.isResearcherWork && w.publicationYear === 2026);
    if (citing.length < 2) {
      // Retarget 2025 citing works to 2026 for this test
      for (const w of dataset.works) {
        if (!w.isResearcherWork) w.publicationYear = 2026;
      }
      for (const e of dataset.edges) e.citingYear = 2026;
    }
    const c2026 = dataset.works.filter((w) => !w.isResearcherWork && w.publicationYear === 2026);
    assert.ok(c2026.length >= 2);
    c2026[0].authorInstitutions = ['The University of Texas MD Anderson Cancer Center'];
    c2026[0].authorCityLocations = [
      {
        city: 'Houston',
        region: 'Texas',
        country: 'United States',
        lat: 29.76,
        lon: -95.36,
        institution: 'The University of Texas MD Anderson Cancer Center',
      },
    ];
    c2026[1].venue = 'Science';
    c2026[1].workType = 'dissertation';
    c2026[1].authorInstitutions = ['NASA Jet Propulsion Laboratory'];

    const bundle = computeMetrics(dataset);
    assert.ok(bundle.unexpectedRoomStat, 'unexpectedRoomStat should be populated');
    assert.ok(
      Array.isArray(bundle.unexpectedRoomStat.sightings) && bundle.unexpectedRoomStat.sightings.length >= 2,
      'sightings array should include multiple distinct external domain institutions'
    );
    assert.ok(
      bundle.unexpectedRoomStat.sightings.some((s) => s.location === 'Houston, United States'),
      'Verified institution location should be preserved'
    );
    assert.ok(
      bundle.unexpectedRoomStat.sightings.some((s) => s.roomName === 'NASA Jet Propulsion Laboratory'),
      'External domain institution NASA JPL should appear in sightings'
    );
    assert.ok(
      !bundle.unexpectedRoomStat.sightings.some((s) => s.kind === 'venue' || s.kind === 'dissertation'),
      'Journals and dissertations must be excluded from Field Sightings'
    );
  });
});

describe('Lexicon Wordle Reveal & Research-Oriented 5x5 Mini Crossword Engine', () => {
  it('generates a strictly doubly-checked, domain-adapted 5x5 Research Mini Crossword without citing-city clues', () => {
    const { dataset } = buildDemoDataset('established', 2026);
    const bundle = computeMetrics(dataset);
    const games = buildResearchGamesPayload(dataset, bundle);

    assert.ok(games, 'Expected games payload for established researcher');
    assert.ok(games.mini, 'Expected 5x5 Mini Crossword');
    assert.equal(games.mini.size, 5);
    assert.equal(games.mini.grid.length, 5);
    assert.equal(
      games.mini.domainLabel,
      'Life Sciences & Medicine',
      'Established bio/protein demo should detect Life Sciences & Medicine domain'
    );
    assert.ok(games.mini.personalCount >= 2, 'Mini must weave in at least 2 personal researcher clues');
    assert.ok(
      games.mini.researchCount >= 6,
      `Expected >= 6 research/personal entries in 5x5 Mini, got ${games.mini.researchCount}`
    );

    const acrossCovered = Array.from({ length: 5 }, () => Array(5).fill(false));
    const downCovered = Array.from({ length: 5 }, () => Array(5).fill(false));
    const seenWords = new Set<string>();

    for (const row of games.mini.grid) {
      assert.equal(row.length, 5);
      assert.match(row, /^[A-Z#]{5}$/);
    }

    for (const cl of games.mini.across) {
      assert.ok(cl.answer.length >= 3, `Across answer "${cl.answer}" must be >= 3 letters`);
      assert.ok(!seenWords.has(cl.answer), `Duplicate Mini entry "${cl.answer}"`);
      seenWords.add(cl.answer);
      const sliced = games.mini.grid[cl.row].slice(cl.col, cl.col + cl.answer.length);
      assert.equal(sliced, cl.answer, `Across clue ${cl.number} must match grid row verbatim`);
      assert.doesNotMatch(cl.clue, /city that cited|country on your|world tour/i);
      for (let i = 0; i < cl.answer.length; i++) acrossCovered[cl.row][cl.col + i] = true;
    }

    for (const cl of games.mini.down) {
      assert.ok(cl.answer.length >= 3, `Down answer "${cl.answer}" must be >= 3 letters`);
      assert.ok(!seenWords.has(cl.answer), `Duplicate Mini entry "${cl.answer}"`);
      seenWords.add(cl.answer);
      let colStr = '';
      for (let i = 0; i < cl.answer.length; i++) {
        colStr += games.mini.grid[cl.row + i][cl.col];
        downCovered[cl.row + i][cl.col] = true;
      }
      assert.equal(colStr, cl.answer, `Down clue ${cl.number} must match grid column verbatim`);
      assert.doesNotMatch(cl.clue, /city that cited|country on your|world tour/i);
    }

    // Strict crossword rule: every white square is doubly checked (>=3 Across AND >=3 Down)
    for (let r = 0; r < 5; r++) {
      for (let c = 0; c < 5; c++) {
        if (games.mini.grid[r][c] !== '#') {
          assert.equal(acrossCovered[r][c], true, `White square (${r},${c}) missing Across clue`);
          assert.equal(downCovered[r][c], true, `White square (${r},${c}) missing Down clue`);
        }
      }
    }

    // Verify Early Career profile detects Computing & AI domain
    const early = buildDemoDataset('early_career', 2026);
    const earlyGames = buildResearchGamesPayload(early.dataset, computeMetrics(early.dataset));
    assert.ok(earlyGames?.mini, 'Expected Mini Crossword for early-career profile');
    assert.equal(earlyGames.mini.domainLabel, 'Computing & AI');
  });

  it('builds a dynamic-length Lexicon Wordle reveal puzzle directly from Lexicon visualData', () => {
    const lw = buildLexiconWordleFromVisualData(
      {
        coinedNames: [{ name: 'ScheMatiQ', title: 'ScheMatiQ: Structured Tables', url: 'https://example.org/1' }],
        petWords: [
          {
            word: 'infer',
            count: 3,
            overIndexMultiple: 16.0,
            paperRefs: [{ title: 'Can Agents Infer Environment from Interaction?', url: 'https://example.org/2' }],
          },
          { word: 'theory', count: 2, overIndexMultiple: 7.5, paperRefs: [] },
        ],
      },
      2026,
      'https://example.org/author'
    );
    assert.ok(lw, 'Expected Lexicon Wordle from petWords');
    assert.equal(lw.answer, 'INFER');
    assert.equal(lw.length, 5);
    assert.equal(lw.overIndexMultiple, 16.0);
    assert.match(lw.clue, /5-letter word/i);
    assert.match(lw.extraHint, /_____/);
  });

  it('omits Mini on Sparse profile and upgrades stored stories with both Lexicon Wordle and v2 Mini', () => {
    const sparse = buildDemoDataset('sparse', 2026);
    const sparseBundle = computeMetrics(sparse.dataset);
    const sparseGames = buildResearchGamesPayload(sparse.dataset, sparseBundle);
    assert.equal(sparseGames, null, 'Sparse profile must not be padded with synthetic games');

    // Simulate a legacy stored story with linguistic_dna (no lexiconWordle) and no research_games
    const est = buildDemoDataset('established', 2026);
    const story = buildStoryFromDataset(est.dataset, { isDemo: false });
    const legacyStory = {
      ...story,
      cards: [
        ...story.cards.filter((c) => c.kind !== 'research_games' && c.kind !== 'recap'),
        {
          ...story.cards[0],
          id: 'card_lex_legacy',
          kind: 'linguistic_dna' as const,
          visualData: {
            coinedNames: [],
            petWords: [{ word: 'music', count: 6, overIndexMultiple: 14.4, paperRefs: [] }],
          },
        },
        story.cards[story.cards.length - 1],
      ].map((c, idx) => ({ ...c, index: idx })),
    };

    const upgraded = ensureGamesCardOnStoredStory(legacyStory);
    const upgradedLex = upgraded.cards.find((c) => c.kind === 'linguistic_dna');
    assert.equal(
      (upgradedLex?.visualData as { lexiconWordle?: { answer?: string } })?.lexiconWordle?.answer,
      'MUSIC',
      'ensureGamesCardOnStoredStory should attach lexiconWordle to stored linguistic_dna cards'
    );
    assert.equal(
      upgraded.cards[upgraded.cards.length - 2]?.kind,
      'research_games',
      'ensureGamesCardOnStoredStory should insert research_games directly before Back Cover'
    );
    assert.equal(upgraded.cards[upgraded.cards.length - 1]?.kind, 'recap');
  });

  it('ranks canonical prolific profiles above fragmented S2 stubs and collapses duplicate shards', () => {
    const rawFragments = [
      {
        authorId: '2256736753',
        name: 'Luke S. Zettlemoyer',
        affiliations: [],
        paperCount: 22,
        citationCount: 1702,
        hIndex: 12,
        url: 'https://www.semanticscholar.org/author/2256736753',
      },
      {
        authorId: '2409643748',
        name: 'Z. Luke',
        affiliations: [],
        paperCount: 2,
        citationCount: 0,
        hIndex: 0,
        url: 'https://www.semanticscholar.org/author/2409643748',
      },
      {
        authorId: '2316329453',
        name: 'Luke Zettlemoyer. 2022a',
        affiliations: [],
        paperCount: 1,
        citationCount: 8,
        hIndex: 1,
        url: 'https://www.semanticscholar.org/author/2316329453',
      },
      {
        authorId: '1982950',
        name: 'Luke Zettlemoyer',
        affiliations: ['University of Washington', 'Facebook'],
        paperCount: 316,
        citationCount: 155329,
        hIndex: 122,
        url: 'https://www.semanticscholar.org/author/1982950',
      },
      {
        authorId: '2239106612',
        name: 'Luke S. Zettlemoyer',
        affiliations: [],
        paperCount: 28,
        citationCount: 1903,
        hIndex: 14,
        url: 'https://www.semanticscholar.org/author/2239106612',
      },
    ];

    const ranked = rankAndDedupeAuthorCandidates(rawFragments, 'Luke Zettlemoyer', 6);
    assert.equal(ranked.length, 1, 'Should surface canonical profile and collapse minor shards & parse noise');
    assert.equal(ranked[0].authorId, '1982950');
  });

  it('strips trailing parenthetical years during title normalization and scrubs mis-dated 2017 TriviaQA reunion stubs from stored stories', () => {
    assert.equal(
      normalizeTitle(
        'Triviaqa: a large scale distantly supervised challenge dataset for reading comprehension (2017)'
      ),
      normalizeTitle(
        'TriviaQA: A Large Scale Distantly Supervised Challenge Dataset for Reading Comprehension'
      )
    );

    const ds = buildDemoDataset('established', 2026);
    const story = buildStoryFromDataset(ds.dataset, { isDemo: false });
    const reunionCard = story.cards.find(
      (c) => c.kind === 'reunion' || c.kind === 'new_collaboration'
    );
    assert.ok(reunionCard, 'Demo story should include a collaboration timeline card');
    reunionCard.kind = 'reunion';
    reunionCard.headline = 'Reunited with Eunsol Choi after 5 years';
    reunionCard.conciseBody =
      'You and Eunsol Choi first published together in 2017, paused after 2021, and returned in 2026.';
    reunionCard.visualData = {
      ...(reunionCard.visualData || {}),
      targetYear: 2026,
      activeYearTimelines: [
        {
          name: 'Eunsol Choi',
          isReunion: true,
          years: [2017, 2021, 2026],
          gapYears: 5,
          totalPapers: 3,
          papersByYear: {
            2017: [{ title: 'TriviaQA', url: 'https://arxiv.org/abs/1705.03551' }],
            2021: [{ title: '2021 Paper', url: 'https://example.org/2021' }],
            2026: [
              {
                title:
                  'Triviaqa: a large scale distantly supervised challenge dataset for reading comprehension (2017)',
                url: 'https://arxiv.org/abs/1705.03551',
              },
            ],
          },
        },
        {
          name: 'Alvin Cheung',
          isReunion: true,
          years: [2020, 2026],
          gapYears: 6,
          totalPapers: 2,
          papersByYear: {
            2020: [{ title: '2020 Paper', url: 'https://example.org/2020' }],
            2026: [{ title: 'Modern Verifiable Synthesis in 2026', url: 'https://example.org/2026' }],
          },
        },
      ],
    };

    const scrubbed = ensureGamesCardOnStoredStory(story);
    const updatedReunion = scrubbed.cards.find((c) => c.kind === 'reunion');
    const timelines = (updatedReunion?.visualData?.activeYearTimelines || []) as Array<{
      name: string;
    }>;
    assert.equal(timelines.some((t) => t.name === 'Eunsol Choi'), false);
    assert.equal(timelines.some((t) => t.name === 'Alvin Cheung'), true);
    assert.match(updatedReunion?.headline || '', /Alvin Cheung/);
  });

  it('prevents cross-author homonym mixing (Roy Schwartz NLP vs TCS vs Ophthalmology)', () => {
    // 1. Full firstInitial:lastName keys prevent "Sameer Singh" from colliding with "Mohit Singh"
    assert.equal(extractCoauthorIdentityKey('Sameer Singh'), 's:singh');
    assert.equal(extractCoauthorIdentityKey('Mohit Singh'), 'm:singh');
    assert.notEqual(
      extractCoauthorIdentityKey('Sameer Singh'),
      extractCoauthorIdentityKey('Mohit Singh')
    );

    // 2. Strips bogus publisher-as-author entries from OpenAlex
    assert.equal(isValidPersonAuthorName('Association for Computational Linguistics 2026'), false);
    assert.equal(isValidPersonAuthorName('Guy Kaplan'), true);

    // 3. Keeps distinct-field homonyms separate during candidate ranking (never collapses Medicine into CS)
    const homonyms = [
      {
        authorId: '2279023325',
        name: 'Roy Schwartz',
        affiliations: [],
        paperCount: 49,
        citationCount: 8734,
        hIndex: 34,
        url: 'https://www.semanticscholar.org/author/2279023325',
        fields: ['Computer Science'],
      },
      {
        authorId: '2259799309',
        name: 'Roy Schwartz',
        affiliations: [],
        paperCount: 7,
        citationCount: 44,
        hIndex: 3,
        url: 'https://www.semanticscholar.org/author/2259799309',
        fields: ['Medicine'],
      },
    ];
    const kept = rankAndDedupeAuthorCandidates(homonyms, 'Roy Schwartz', 6);
    assert.equal(kept.length, 2, 'Distinct-field homonyms must not be collapsed into one profile');

    // 4. Google Scholar verification accepts HUJI NLP Roy and rejects Technion TCS Roy against HUJI GS
    const hujiGsProfile = {
      scholarUserId: 'wvfWo9IAAAAJ',
      name: 'Roy Schwartz',
      affiliation: 'Hebrew University of Jerusalem',
      interests: ['Natural Language Processing'],
      papers: [
        {
          paperId: 'gs:1',
          corpusId: null,
          title: 'Annotation Artifacts in Natural Language Inference Data',
          url: 'https://example.org/1',
          abstract: null,
          venue: 'NAACL',
          year: 2018,
          citationCount: 1484,
          influentialCitationCount: 0,
          authors: ['Suchin Gururangan', 'Swabha Swayamdipta', 'Roy Schwartz', 'Noah A. Smith'],
          topics: ['Natural Language Processing'],
          doi: null,
          arxivId: null,
        },
        {
          paperId: 'gs:2',
          corpusId: null,
          title: 'Green AI',
          url: 'https://example.org/2',
          abstract: null,
          venue: 'CACM',
          year: 2020,
          citationCount: 2078,
          influentialCitationCount: 0,
          authors: ['Roy Schwartz', 'Jesse Dodge', 'Noah A. Smith', 'Oren Etzioni'],
          topics: ['Natural Language Processing'],
          doi: null,
          arxivId: null,
        },
      ],
    };

    const tcsBasePapers = [
      ...Array.from({ length: 12 }, (_, idx) => ({
        paperId: `s2:tcs${idx}`,
        corpusId: null,
        title: `Approximation Algorithms for Submodular Problem Variant ${idx + 1}`,
        url: `https://example.org/tcs${idx}`,
        abstract: null,
        venue: 'FOCS',
        year: 2012 + (idx % 10),
        citationCount: 200 - idx * 10,
        influentialCitationCount: 0,
        authors: ['Niv Buchbinder', 'Moran Feldman', 'Joseph Naor', 'Roy Schwartz'],
        topics: ['Computer Science'],
        doi: null,
        arxivId: null,
      })),
      // Even 1 stray homonym paper attached by S2 must NOT trigger merging the wrong person's Google Scholar!
      {
        paperId: 's2:stray_nlp',
        corpusId: null,
        title: 'Annotation Artifacts in Natural Language Inference Data',
        url: 'https://example.org/stray',
        abstract: null,
        venue: 'NAACL',
        year: 2018,
        citationCount: 2,
        influentialCitationCount: 0,
        authors: ['Suchin Gururangan', 'Swabha Swayamdipta', 'Roy Schwartz', 'Noah A. Smith'],
        topics: ['Natural Language Processing'],
        doi: null,
        arxivId: null,
      },
    ];
    const tcsCheck = verifyGoogleScholarProfileOverlap(tcsBasePapers, hujiGsProfile, 'schwartz');
    assert.equal(
      tcsCheck.verified,
      false,
      'Technion TCS Roy must NOT merge HUJI NLP Google Scholar even with 1 stray S2 paper'
    );

    const nlpCheck = verifyGoogleScholarProfileOverlap(hujiGsProfile.papers, hujiGsProfile, 'schwartz');
    assert.equal(nlpCheck.verified, true, 'HUJI NLP Roy should verify against his own Google Scholar');

    // 5. Per-paper OpenAlex homonym gate blocks Ophthalmology (MOSAIC) and Technion TCS (Poisson Process) from NLP Roy
    const nlpIdentity = {
      authorId: '2279023325',
      name: 'Roy Schwartz',
      authorLast: 'schwartz',
      knownTitleKeys: new Set(['annotation artifacts in natural language inference data', 'green ai']),
      knownDois: new Set<string>(),
      knownArxivIds: new Set<string>(),
      trustedCoauthorFullKeys: new Set(['g:kaplan', 'y:reif', 's:singh', 'n:smith']),
      verifiedAffilTokens: new Set(['hebrew', 'jerusalem']),
      isCsProfile: true,
      isMedicineOrBioProfile: false,
      hasVerifiedGsProfile: true,
    };

    assert.equal(
      isExternalPaperConsistentWithAuthor(
        {
          title: 'MOSAIC: A global study of the clinical, humanistic and economic burden of geographic atrophy in patients and caregivers',
          authors: ['Winfried M. K. Amoaku', 'Roy Schwartz'],
          topics: ['Medicine', 'Retinal Diseases and Treatments', 'Ophthalmology'],
          venue: 'Acta Ophthalmologica',
          targetAuthorInstitutions: ['Moorfields Eye Hospital NHS Foundation Trust', 'Biogen'],
        },
        nlpIdentity
      ),
      false,
      'Must reject Ophthalmology MOSAIC paper from CS/NLP profile'
    );

    assert.equal(
      isExternalPaperConsistentWithAuthor(
        {
          title: 'A Poisson Process for Submodular Maximization',
          authors: ['Amit Ganz Rozenman', 'Ariel Kulik', 'Roy Schwartz', 'Mohit Singh'],
          topics: ['Computer Science'],
          venue: 'STOC',
          targetAuthorInstitutions: ['Technion – Israel Institute of Technology'],
        },
        nlpIdentity
      ),
      false,
      'Must reject Technion TCS Submodular Maximization paper (Mohit Singh != Sameer Singh)'
    );

    assert.equal(
      isExternalPaperConsistentWithAuthor(
        {
          title: 'Vocab Diet: Reshaping the Vocabulary of LLMs via Vector Arithmetic',
          authors: ['Yuval Reif', 'Guy Kaplan', 'Roy Schwartz'],
          topics: ['Computer Science', 'Natural Language Processing Techniques'],
          venue: 'Findings of ACL',
          targetAuthorInstitutions: ['Hebrew University of Jerusalem'],
        },
        nlpIdentity
      ),
      true,
      'Must accept verified HUJI NLP paper with trusted co-authors and matching institution'
    );
  });

  it('includes every citing study of the top superfan in bipartiteLinks ordered by cited-paper degree', () => {
    const { dataset } = buildDemoDataset('established', 2026);
    const rw = dataset.works.filter((w) => w.isResearcherWork).slice(0, 6);
    assert.ok(rw.length >= 4);
    const fanStudies = Array.from({ length: 10 }, (_, idx) => ({
      ...dataset.works.find((w) => !w.isResearcherWork)!,
      id: `fan_cw_${idx}`,
      title: `Philip Torr Study #${idx + 1}`,
      normalizedTitle: `philip torr study ${idx + 1}`,
      publicationYear: 2026,
      authors: ['Philip H. S. Torr', 'Jane Outside'],
      isResearcherWork: false,
    }));
    const baseEdge = dataset.citationEdges.find((e) => !e.provenance.isSelfCitation)!;
    assert.ok(baseEdge);
    dataset.works = [...rw, ...fanStudies];
    dataset.citationEdges = [];
    // Study 0 cites 4 works; Studies 1..9 cite 1 work each (total 10 distinct studies)
    for (let j = 0; j < 4; j++) {
      dataset.citationEdges.push({
        ...baseEdge,
        id: `e_s0_${j}`,
        citingWorkId: fanStudies[0].id,
        citedWorkId: rw[j].id,
        citingYear: 2026,
      });
    }
    for (let i = 1; i < 10; i++) {
      dataset.citationEdges.push({
        ...baseEdge,
        id: `e_s${i}`,
        citingWorkId: fanStudies[i].id,
        citedWorkId: rw[i % 4].id,
        citingYear: 2026,
      });
    }

    const bundle = computeMetrics(dataset);
    assert.ok(bundle.secretSuperfanStat);
    assert.equal(bundle.secretSuperfanStat.citingPapersCount, 10);
    const uniqueCitingInLinks = new Set((bundle.secretSuperfanStat.bipartiteLinks || []).map((l) => l.citingId));
    assert.equal(
      uniqueCitingInLinks.size,
      10,
      'Every single citing study of the top superfan must be represented in bipartiteLinks'
    );
  });

  it('parses and canonicalizes ?merge= multi-shard Semantic Scholar URLs while rejecting non-numeric injections', () => {
    const res = parseAndCanonicalizeSemanticScholarUrl(
      'https://www.semanticscholar.org/author/2279023325?merge=4671928,2319810236,bad_id,2279023325'
    );
    assert.equal(res.valid, true);
    assert.equal(res.authorId, '2279023325+4671928+2319810236');
    assert.equal(
      res.canonicalUrl,
      'https://www.semanticscholar.org/author/2279023325',
      'canonicalUrl must stay clean and point to the primary profile'
    );
    assert.equal(
      res.resolvedUrl,
      'https://www.semanticscholar.org/author/2279023325?merge=4671928,2319810236',
      'resolvedUrl must preserve sanitized ?merge= shards for story generation'
    );
  });

  it('merges same-person split Semantic Scholar shards via co-author overlap while separating distinct homonyms', () => {
    const candidates = [
      {
        authorId: '2279023325',
        name: 'Roy Schwartz',
        affiliations: ['Hebrew University of Jerusalem'],
        paperCount: 49,
        citationCount: 8400,
        hIndex: 34,
        url: 'https://www.semanticscholar.org/author/2279023325',
        fields: ['Computer Science'],
      },
      {
        authorId: '4671928',
        name: 'Roy Schwartz',
        affiliations: [],
        paperCount: 26,
        citationCount: 3900,
        hIndex: 19,
        url: 'https://www.semanticscholar.org/author/4671928',
        fields: ['Computer Science'],
      },
      {
        authorId: '2067838786',
        name: 'Roy Schwartz',
        affiliations: ['Technion'],
        paperCount: 50,
        citationCount: 1900,
        hIndex: 24,
        url: 'https://www.semanticscholar.org/author/2067838786',
        fields: ['Computer Science'],
      },
      {
        authorId: '2285880177',
        name: 'Roy Schwartz',
        affiliations: [],
        paperCount: 4,
        citationCount: 90,
        hIndex: 3,
        url: 'https://www.semanticscholar.org/author/2285880177',
        fields: ['Computer Science'],
      },
      {
        authorId: '120106223',
        name: 'R. Schwartz',
        affiliations: ['Moorfields Eye Hospital'],
        paperCount: 31,
        citationCount: 950,
        hIndex: 14,
        url: 'https://www.semanticscholar.org/author/120106223',
        fields: ['Medicine'],
      },
    ];

    const rawPapersByAuthorId = new Map([
      [
        '2279023325',
        [
          { title: 'Green AI', authors: [{ name: 'Roy Schwartz' }, { name: 'Noah A. Smith' }, { name: 'Jesse Dodge' }, { name: 'Oren Etzioni' }] },
          { title: 'Annotation Artifacts in NLI', authors: [{ name: 'Suchin Gururangan' }, { name: 'Swabha Swayamdipta' }, { name: 'Roy Schwartz' }, { name: 'Noah A. Smith' }] },
          { title: 'Vocab Diet', authors: [{ name: 'Yuval Reif' }, { name: 'Guy Kaplan' }, { name: 'Roy Schwartz' }] },
          { title: 'Data Maps', authors: [{ name: 'Swabha Swayamdipta' }, { name: 'Roy Schwartz' }, { name: 'Noah A. Smith' }] },
        ],
      ],
      [
        '4671928',
        [
          { title: 'The Right Tool for the Job', authors: [{ name: 'Roy Schwartz' }, { name: 'Gabriel Stanovsky' }, { name: 'Swabha Swayamdipta' }, { name: 'Jesse Dodge' }, { name: 'Noah A. Smith' }] },
          { title: 'Fine-Grained Evaluation', authors: [{ name: 'Yuval Reif' }, { name: 'Guy Kaplan' }, { name: 'Roy Schwartz' }] },
          { title: 'Efficient Transformers', authors: [{ name: 'Roy Schwartz' }, { name: 'Jesse Dodge' }, { name: 'Noah A. Smith' }] },
        ],
      ],
      [
        '2067838786',
        [
          { title: 'Submodular Maximization I', authors: [{ name: 'Niv Buchbinder' }, { name: 'Moran Feldman' }, { name: 'Joseph Naor' }, { name: 'Roy Schwartz' }] },
          { title: 'Submodular Maximization II', authors: [{ name: 'Ariel Kulik' }, { name: 'Roy Schwartz' }, { name: 'Mohit Singh' }] },
          { title: 'Correlation Clustering', authors: [{ name: 'Niv Buchbinder' }, { name: 'Roy Schwartz' }, { name: 'Joseph Naor' }] },
        ],
      ],
      [
        '2285880177',
        [
          { title: 'New Submodular Bounds', authors: [{ name: 'Niv Buchbinder' }, { name: 'Moran Feldman' }, { name: 'Joseph Naor' }, { name: 'Roy Schwartz' }] },
          { title: 'Fast Clustering', authors: [{ name: 'Ariel Kulik' }, { name: 'Roy Schwartz' }, { name: 'Niv Buchbinder' }] },
        ],
      ],
      [
        '120106223',
        [
          { title: 'Retinal OCT Imaging', authors: [{ name: 'R. Schwartz' }, { name: 'Adnan Tufail' }, { name: 'Pearse Keane' }] },
          { title: 'Geographic Atrophy Study', authors: [{ name: 'R. Schwartz' }, { name: 'Winfried Amoaku' }] },
        ],
      ],
    ]);

    const merged = mergeSamePersonAuthorShards(candidates, rawPapersByAuthorId);
    assert.equal(merged.length, 3, 'Should merge into 3 distinct people: HUJI NLP, Technion TCS, and Ophthalmology');

    const huji = merged.find((m) => m.authorId === '2279023325');
    assert.ok(huji);
    assert.deepEqual(huji.mergedAuthorIds, ['2279023325', '4671928']);
    assert.ok(huji.url.includes('?merge=4671928'));

    const technion = merged.find((m) => m.authorId === '2067838786');
    assert.ok(technion);
    assert.deepEqual(technion.mergedAuthorIds, ['2067838786', '2285880177']);

    const ophth = merged.find((m) => m.authorId === '120106223');
    assert.ok(ophth);
    assert.equal(ophth.mergedAuthorIds, undefined);
  });

  it('merges initialed & hyphenated same-person S2 shards (Swabha / S. Swayamdipta, Yejin / Ye-Jin Choi) without false-positive homonym merges', () => {
    assert.equal(areAuthorNamesCompatibleForShardMerge('Swabha Swayamdipta', 'S. Swayamdipta'), true);
    assert.equal(areAuthorNamesCompatibleForShardMerge('Yejin Choi', 'Ye-Jin Choi'), true);
    assert.equal(areAuthorNamesCompatibleForShardMerge('Luke Zettlemoyer', 'Luke S. Zettlemoyer'), true);
    assert.equal(areAuthorNamesCompatibleForShardMerge('Chris Manning', 'Christopher D. Manning'), true);
    assert.equal(areAuthorNamesCompatibleForShardMerge('Roy Schwartz', 'Rachel Schwartz'), false);

    // 1. Swabha Swayamdipta + S. Swayamdipta
    const swabhaMerged = mergeSamePersonAuthorShards(
      [
        {
          authorId: '2705113',
          name: 'Swabha Swayamdipta',
          affiliations: ['Allen Institute for AI'],
          paperCount: 54,
          citationCount: 9146,
          hIndex: 20,
          url: 'https://www.semanticscholar.org/author/2705113',
          fields: ['Computer Science', 'Linguistics'],
        },
        {
          authorId: '2133324514',
          name: 'S. Swayamdipta',
          affiliations: [],
          paperCount: 43,
          citationCount: 2796,
          hIndex: 18,
          url: 'https://www.semanticscholar.org/author/2133324514',
          fields: ['Computer Science', 'Linguistics'],
        },
      ],
      new Map([
        [
          '2705113',
          [
            { title: 'Don’t Stop Pretraining', authors: [{ name: 'Suchin Gururangan' }, { name: 'Ana Marasovic' }, { name: 'Swabha Swayamdipta' }, { name: 'Noah A. Smith' }] },
            { title: 'Annotation Artifacts in NLI', authors: [{ name: 'Suchin Gururangan' }, { name: 'Swabha Swayamdipta' }, { name: 'Roy Schwartz' }, { name: 'Noah A. Smith' }] },
            { title: 'Dataset Cartography', authors: [{ name: 'Swabha Swayamdipta' }, { name: 'Roy Schwartz' }, { name: 'Nicholas Lourie' }, { name: 'Yejin Choi' }] },
          ],
        ],
        [
          '2133324514',
          [
            { title: 'MAUVE', authors: [{ name: 'Krishna Pillutla' }, { name: 'S. Swayamdipta' }, { name: 'Rowan Zellers' }, { name: 'Yejin Choi' }, { name: 'Noah A. Smith' }] },
            { title: 'Annotators with Attitudes', authors: [{ name: 'Maarten Sap' }, { name: 'S. Swayamdipta' }, { name: 'Roy Schwartz' }, { name: 'Yejin Choi' }] },
            { title: 'Data Maps Extension', authors: [{ name: 'S. Swayamdipta' }, { name: 'Suchin Gururangan' }, { name: 'Noah A. Smith' }] },
          ],
        ],
      ])
    );
    assert.equal(swabhaMerged.length, 1, 'Swabha Swayamdipta and S. Swayamdipta must unify into 1 profile');
    assert.equal(swabhaMerged[0].name, 'Swabha Swayamdipta');
    assert.deepEqual(swabhaMerged[0].mergedAuthorIds, ['2705113', '2133324514']);
    assert.ok(swabhaMerged[0].url.includes('?merge=2133324514'));

    // 2. Yejin Choi + Ye-Jin Choi (CS) merge, while Medicine Yejin Choi with generic J. Kim / S. Lee stays separate!
    const yejinMerged = mergeSamePersonAuthorShards(
      [
        {
          authorId: '1699545',
          name: 'Yejin Choi',
          affiliations: ['University of Washington'],
          paperCount: 300,
          citationCount: 73204,
          hIndex: 110,
          url: 'https://www.semanticscholar.org/author/1699545',
          fields: ['Computer Science'],
        },
        {
          authorId: '2358193730',
          name: 'Ye-Jin Choi',
          affiliations: [],
          paperCount: 19,
          citationCount: 1402,
          hIndex: 12,
          url: 'https://www.semanticscholar.org/author/2358193730',
          fields: ['Computer Science'],
        },
        {
          authorId: '50657735',
          name: 'Yejin Choi',
          affiliations: [],
          paperCount: 12,
          citationCount: 210,
          hIndex: 6,
          url: 'https://www.semanticscholar.org/author/50657735',
          fields: ['Medicine', 'Psychology'],
        },
      ],
      new Map([
        [
          '1699545',
          [
            { title: 'Paper A', authors: [{ name: 'Ximing Lu' }, { name: 'Jaehun Jung' }, { name: 'Luke Zettlemoyer' }, { name: 'Yejin Choi' }, { name: 'Jaejin Lee' }] },
            { title: 'Paper B', authors: [{ name: 'Ximing Lu' }, { name: 'Percy Liang' }, { name: 'Yejin Choi' }, { name: 'Sangbum Kim' }] },
            { title: 'Paper C', authors: [{ name: 'Jaehun Jung' }, { name: 'Luke Zettlemoyer' }, { name: 'Yejin Choi' }] },
          ],
        ],
        [
          '2358193730',
          [
            { title: 'GDPO', authors: [{ name: 'Ximing Lu' }, { name: 'Jaehun Jung' }, { name: 'Ye-Jin Choi' }] },
            { title: 'Golden Goose', authors: [{ name: 'Ximing Lu' }, { name: 'Luke Zettlemoyer' }, { name: 'Percy Liang' }, { name: 'Ye-Jin Choi' }] },
          ],
        ],
        [
          '50657735',
          [
            { title: 'Autism Metaverse Trial 1', authors: [{ name: 'Joo-Hyun Lee' }, { name: 'SeungWoo Lee' }, { name: 'Yejin Choi' }] },
            { title: 'Autism Metaverse Trial 2', authors: [{ name: 'H. Kim' }, { name: 'J. Lee' }, { name: 'S. Kim' }, { name: 'Yejin Choi' }] },
          ],
        ],
      ])
    );
    assert.equal(yejinMerged.length, 2, 'CS Yejin + Ye-Jin merge, while Medicine Yejin stays strictly separate');
    const csYejin = yejinMerged.find((x) => x.authorId === '1699545');
    assert.deepEqual(csYejin?.mergedAuthorIds, ['1699545', '2358193730']);
    assert.deepEqual(
      csYejin?.mergedProfiles?.map((p) => p.authorId),
      ['1699545', '2358193730']
    );
  });

  it('blocks transitive homonym merges via a contaminated intermediate shard (Amanpreet Singh Contextual AI vs AI2)', () => {
    const candidates = [
      {
        authorId: '50286460',
        name: 'Amanpreet Singh',
        affiliations: [],
        paperCount: 27,
        citationCount: 22501,
        hIndex: 22,
        url: 'https://www.semanticscholar.org/author/50286460',
        fields: ['Computer Science', 'Linguistics'],
        topPapers: [
          { title: 'GLUE: A Multi-Task Benchmark and Analysis Platform for Natural Language Understanding', year: 2018, venue: 'BlackboxNLP@EMNLP', citationCount: 9387 },
        ],
      },
      {
        authorId: '2284268811',
        name: 'Amanpreet Singh',
        affiliations: [],
        paperCount: 11,
        citationCount: 4872,
        hIndex: 7,
        url: 'https://www.semanticscholar.org/author/2284268811',
        fields: ['Computer Science'],
        topPapers: [
          { title: 'Winoground: Probing Vision and Language Models for Visio-Linguistic Compositionality', year: 2022, venue: 'CVPR', citationCount: 788 },
        ],
      },
      {
        authorId: '2116287642',
        name: 'Amanpreet Singh',
        affiliations: [],
        paperCount: 12,
        citationCount: 962,
        hIndex: 9,
        url: 'https://www.semanticscholar.org/author/2116287642',
        fields: ['Computer Science'],
        topPapers: [
          { title: 'SciRepEval: A Multi-Format Benchmark for Scientific Document Representations', year: 2022, venue: 'EMNLP', citationCount: 269 },
        ],
      },
    ];

    // Build a 24-author OLMoE author list (joint Contextual AI + AI2 paper, >20 authors)
    const olmoeAuthors = [
      { name: 'Niklas Muennighoff' },
      { name: 'Luca Soldaini' },
      { name: 'Dirk Groeneveld' },
      { name: 'Kyle Lo' },
      { name: 'Jacob Morrison' },
      { name: 'Sewon Min' },
      { name: 'Wei-Jia Shi' },
      { name: 'Pete Walsh' },
      { name: 'O. Tafjord' },
      { name: 'Nathan Lambert' },
      { name: 'Yuling Gu' },
      { name: 'Shane Arora' },
      { name: 'Akshita Bhagia' },
      { name: 'Dustin Schwenk' },
      { name: 'David Wadden' },
      { name: 'Alexander Wettig' },
      { name: 'Bin-Yuan Hui' },
      { name: 'Tim Dettmers' },
      { name: 'Douwe Kiela' },
      { name: 'Ali Farhadi' },
      { name: 'Noah A. Smith' },
      { name: 'Pang Wei Koh' },
      { name: 'Amanpreet Singh' },
      { name: 'Hanna Hajishirzi' },
    ];

    const rawPapersByAuthorId = new Map<string, Array<Record<string, unknown>>>([
      [
        '50286460',
        [
          { title: 'GLUE: A Multi-Task Benchmark', authors: [{ name: 'Alex Wang' }, { name: 'Amanpreet Singh' }, { name: 'Julian Michael' }, { name: 'Omer Levy' }, { name: 'Samuel R. Bowman' }] },
          { title: 'SuperGLUE', authors: [{ name: 'Alex Wang' }, { name: 'Amanpreet Singh' }, { name: 'Julian Michael' }, { name: 'Samuel R. Bowman' }] },
          { title: 'The Hateful Memes Challenge', authors: [{ name: 'Douwe Kiela' }, { name: 'Vedanuj Goswami' }, { name: 'Amanpreet Singh' }] },
          { title: 'FLAVA: A Foundational Language And Vision Alignment Model', authors: [{ name: 'Amanpreet Singh' }, { name: 'Rong-Hang Hu' }, { name: 'Vedanuj Goswami' }, { name: 'Douwe Kiela' }] },
          { title: 'Human-Adversarial Visual Question Answering', authors: [{ name: 'Sasha Sheng' }, { name: 'Amanpreet Singh' }, { name: 'Tristan Thrush' }, { name: 'Douwe Kiela' }] },
          { title: 'OBELISC: Open Web-Scale Dataset', authors: [{ name: 'Hugo Laurençon' }, { name: 'Amanpreet Singh' }, { name: 'Douwe Kiela' }] },
          { title: 'Dynabench: Rethinking Benchmarking in NLP', authors: [{ name: 'Douwe Kiela' }, { name: 'Max Bartolo' }, { name: 'Bertie Vidgen' }, { name: 'Tristan Thrush' }, { name: 'Christopher Potts' }, { name: 'Adina Williams' }, { name: 'Amanpreet Singh' }] },
        ],
      ],
      [
        '2284268811',
        [
          { title: 'Winoground: Probing Vision and Language Models', authors: [{ name: 'Tristan Thrush' }, { name: 'Max Bartolo' }, { name: 'Amanpreet Singh' }, { name: 'Adina Williams' }, { name: 'Douwe Kiela' }] },
          { title: 'Towards Language Models That Can See: LENS', authors: [{ name: 'William Berrios' }, { name: 'Tristan Thrush' }, { name: 'Douwe Kiela' }, { name: 'Amanpreet Singh' }] },
          { title: 'Anchored Preference Optimization', authors: [{ name: 'Karel D Oosterlinck' }, { name: 'Amanpreet Singh' }, { name: 'Christopher Potts' }, { name: 'Douwe Kiela' }] },
          { title: 'Generative Representational Instruction Tuning', authors: [{ name: 'Niklas Muennighoff' }, { name: 'Amanpreet Singh' }, { name: 'Douwe Kiela' }] },
          // Duplicate S2 rows of LMUnit sharing 1 cross-org collaborator (Jon Saad-Falcon)
          { title: 'LMUnit: Fine-grained Evaluation with Natural Language Unit Tests', authors: [{ name: 'Jon Saad-Falcon' }, { name: 'Bertie Vidgen' }, { name: 'Amanpreet Singh' }, { name: 'Douwe Kiela' }] },
          { title: 'LMUNIT: Fine-grained Evaluation with Natural Language Unit Tests', authors: [{ name: 'Jon Saad-Falcon' }, { name: 'Bertie Vidgen' }, { name: 'Amanpreet Singh' }, { name: 'Douwe Kiela' }] },
          // 24-author joint Contextual AI + AI2 paper
          { title: 'OLMoE: Open Mixture-of-Experts Language Models', authors: olmoeAuthors },
          // Upstream S2 misattribution of AI2 Amanpreet's DRACULA paper onto shard 2284268811
          {
            title: 'DRACULA: Hunting for the Actions Users Want Deep Research Agents to Execute',
            authors: [
              { name: 'Nishant Balepur' },
              { name: 'Malachi Hamada' },
              { name: 'V. Kishore' },
              { name: 'Sergey Feldman' },
              { name: 'Amanpreet Singh' },
              { name: 'Pao Siangliulue' },
              { name: 'J. Chang' },
              { name: 'Eunsol Choi' },
              { name: 'J. Boyd-Graber' },
              { name: 'Doug Downey' },
              { name: 'Aakanksha Naik' },
            ],
          },
        ],
      ],
      [
        '2116287642',
        [
          { title: 'SciRepEval: A Multi-Format Benchmark for Scientific Document Representations', authors: [{ name: 'Amanpreet Singh' }, { name: 'Mike D Arcy' }, { name: 'Arman Cohan' }, { name: 'Doug Downey' }, { name: 'Sergey Feldman' }] },
          { title: 'FeedLens: Polymorphic Lenses for Exploratory Search', authors: [{ name: 'Harmanpreet Kaur' }, { name: 'Doug Downey' }, { name: 'Amanpreet Singh' }, { name: 'Jonathan Bragg' }] },
          { title: 'Embedding Recycling for Language Models', authors: [{ name: 'Jon Saad-Falcon' }, { name: 'Amanpreet Singh' }, { name: 'Luca Soldaini' }, { name: 'Doug Downey' }] },
          { title: 'PaperMage: Unified Toolkit for Scientific Documents', authors: [{ name: 'Kyle Lo' }, { name: 'Joseph Chee Chang' }, { name: 'Doug Downey' }, { name: 'Luca Soldaini' }, { name: 'Amanpreet Singh' }] },
          { title: 'Ai2 Scholar QA: Organized Literature Synthesis', authors: [{ name: 'Amanpreet Singh' }, { name: 'Joseph Chee Chang' }, { name: 'Aakanksha Naik' }, { name: 'Doug Downey' }, { name: 'Sergey Feldman' }] },
          { title: 'Deep Research, Shallow Evaluation', authors: [{ name: 'V. Kishore' }, { name: 'Amanpreet Singh' }, { name: 'Aakanksha Naik' }, { name: 'Malachi Hamada' }, { name: 'Jonathan Bragg' }, { name: 'Doug Downey' }, { name: 'Sergey Feldman' }] },
          { title: 'PreScience: A Benchmark for Forecasting Scientific Contributions', authors: [{ name: 'Anirudh Ajith' }, { name: 'Amanpreet Singh' }, { name: 'O. Tafjord' }, { name: 'Doug Downey' }] },
          { title: 'Language Models Dont Know What You Want', authors: [{ name: 'Nishant Balepur' }, { name: 'Malachi Hamada' }, { name: 'V. Kishore' }, { name: 'Sergey Feldman' }, { name: 'Pao Siangliulue' }, { name: 'J. Chang' }, { name: 'Eunsol Choi' }, { name: 'J. Boyd-Graber' }, { name: 'Aakanksha Naik' }, { name: 'Amanpreet Singh' }] },
        ],
      ],
    ]);

    const merged = mergeSamePersonAuthorShards(candidates, rawPapersByAuthorId);
    assert.equal(merged.length, 2, 'Contextual AI shards must merge together while AI2 Amanpreet stays strictly separate');

    const contextualAi = merged.find((m) => m.authorId === '50286460');
    const ai2 = merged.find((m) => m.authorId === '2116287642');
    assert.ok(contextualAi, 'Contextual AI profile should remain anchored on 50286460');
    assert.ok(ai2, 'AI2 profile 2116287642 must remain a separate candidate');
    assert.deepEqual(contextualAi.mergedAuthorIds, ['50286460', '2284268811']);
    assert.equal(contextualAi.url, 'https://www.semanticscholar.org/author/50286460?merge=2284268811');
    assert.deepEqual(
      contextualAi.mergedProfiles?.map((p) => ({ id: p.authorId, url: p.url })),
      [
        { id: '50286460', url: 'https://www.semanticscholar.org/author/50286460' },
        { id: '2284268811', url: 'https://www.semanticscholar.org/author/2284268811' },
      ]
    );
    assert.equal(ai2.mergedAuthorIds, undefined);
    assert.equal(ai2.mergedProfiles, undefined);
    assert.equal(ai2.url, 'https://www.semanticscholar.org/author/2116287642');

    // Even comparing the contaminated middle shard directly against AI2 (without 50286460) must NOT merge
    const pairOnly = mergeSamePersonAuthorShards(candidates.slice(1), rawPapersByAuthorId);
    assert.equal(pairOnly.length, 2, 'Contaminated shard 2284268811 must not merge directly with AI2 2116287642');

    // Post-shard-merge ranking must preserve both distinct CS homonyms even when paper/citation counts differ sharply
    const ranked = rankAndDedupeAuthorCandidates(merged, 'Amanpreet Singh', 6, { afterShardMerge: true });
    assert.equal(ranked.length, 2, 'Post-shard-merge ranking must keep both distinct same-field homonyms');
    assert.deepEqual(
      ranked.map((r) => r.authorId),
      ['50286460', '2116287642']
    );
  });

  it('curates diverse multi-category Field Sightings instead of repeating Oncology + Journals, and skips Clinical for Medicine profiles', () => {
    const rawPool = [
      // 6 Oncology/Clinical entries
      ...Array.from({ length: 6 }, (_, i) => ({
        roomName: `Cancer Center ${i + 1}`,
        kind: 'institution' as const,
        category: 'ONCOLOGY & CLINICAL',
        location: 'USA',
        citedTitle: `Paper ${i % 2}`,
        citedYear: 2023,
        citedUrl: 'https://example.org/p',
        citingTitle: `Oncology Study ${i + 1}`,
        citingUrl: `https://example.org/c${i}`,
        citingVenue: 'JCO',
        priority: 9,
        citingId: `cw_onc_${i}`,
      })),
      // Diverse real-world rooms
      {
        roomName: 'National Gallery of Art',
        kind: 'institution' as const,
        category: 'CULTURE, ART & MEDIA',
        location: 'Washington, USA',
        citedTitle: 'Paper 0',
        citedYear: 2023,
        citedUrl: 'https://example.org/p',
        citingTitle: 'Curating Art Archives with LLMs',
        citingUrl: 'https://example.org/art',
        citingVenue: 'npj Heritage Science',
        priority: 15,
        citingId: 'cw_art',
      },
      {
        roomName: 'Oak Ridge National Laboratory',
        kind: 'institution' as const,
        category: 'AEROSPACE & NATIONAL LABS',
        location: 'Tennessee, USA',
        citedTitle: 'Paper 1',
        citedYear: 2024,
        citedUrl: 'https://example.org/p1',
        citingTitle: 'Scientific Foundation Models at Exascale',
        citingUrl: 'https://example.org/ornl',
        citingVenue: 'SC',
        priority: 14,
        citingId: 'cw_ornl',
      },
      {
        roomName: 'Broad Institute',
        kind: 'institution' as const,
        category: 'BIOTECH & PHARMA',
        location: 'Cambridge, USA',
        citedTitle: 'Paper 0',
        citedYear: 2023,
        citedUrl: 'https://example.org/p',
        citingTitle: 'Genomic Language Models',
        citingUrl: 'https://example.org/broad',
        citingVenue: 'Cell',
        priority: 13,
        citingId: 'cw_broad',
      },
      {
        roomName: 'Nature',
        kind: 'venue' as const,
        category: 'FLAGSHIP JOURNAL',
        location: null,
        citedTitle: 'Paper 1',
        citedYear: 2024,
        citedUrl: 'https://example.org/p1',
        citingTitle: 'Nature Perspective Study',
        citingUrl: 'https://example.org/nat',
        citingVenue: 'Nature',
        priority: 12,
        citingId: 'cw_nat',
      },
    ];

    const curated = curateDiverseSightingsList(null, rawPool);
    const categories = new Set(curated.map((s) => s.category));
    assert.ok(categories.has('CULTURE, ART & MEDIA'), 'Must include Culture/Art/Media');
    assert.ok(categories.has('AEROSPACE & NATIONAL LABS'), 'Must include Aerospace/National Labs');
    assert.ok(categories.has('BIOTECH & PHARMA'), 'Must include Biotech/Pharma');
    assert.ok(categories.has('FLAGSHIP JOURNAL'), 'Must include Flagship Journal');
    assert.ok(categories.has('ONCOLOGY & CLINICAL'), 'Must include Clinical');
    // Top 4 should NOT all be Oncology!
    const top4Cats = new Set(curated.slice(0, 4).map((s) => s.category));
    assert.ok(top4Cats.size >= 4, 'Top 4 sightings must round-robin across 4 distinct categories');

    // Medical researchers should NOT be surprised by Oncology/Clinical hospitals
    assert.equal(
      classifyInstRoomForSighting('MD Anderson Cancer Center', { isMedicalResearcher: true }),
      null,
      'Clinical hospital should not be flagged as an unexpected room for a Medicine researcher'
    );
    assert.ok(
      classifyInstRoomForSighting('National Gallery of Art', { isMedicalResearcher: true })?.category === 'CULTURE, ART & MEDIA',
      'Culture/Art/Media institution IS unexpected even for a Medicine researcher'
    );
  });
});

describe('Archive (back_catalog) >= 3 cited publication years & adaptive copy', () => {
  const buildArchiveDataset = (
    citedSpec: Array<{ year: number; count: number; title?: string }>
  ): NormalizedDataset => {
    const works: NormalizedDataset['works'] = [];
    const citationEdges: NormalizedDataset['citationEdges'] = [];
    let citeIdx = 0;

    citedSpec.forEach((spec, idx) => {
      const rwId = `rw_${idx}_${spec.year}`;
      works.push({
        id: rwId,
        providerIds: { semanticScholarId: `s2_${rwId}` },
        title: spec.title || `Study from ${spec.year} #${idx}`,
        normalizedTitle: normalizeTitle(spec.title || `Study from ${spec.year} #${idx}`),
        publicationYear: spec.year,
        venue: 'PODS',
        authors: ['Liat Peterfreund', 'Coauthor A'],
        authorCountries: [],
        abstract: null,
        topics: ['Databases'],
        doi: null,
        lifetimeCitations: spec.count * 3,
        isResearcherWork: true,
        deduplicatedFrom: [],
        sourceLinks: [{ provider: 'semantic_scholar', url: `https://example.org/${rwId}` }],
        matchConfidence: 'primary',
      });

      for (let i = 0; i < spec.count; i++) {
        citeIdx += 1;
        const cwId = `cw_${citeIdx}`;
        works.push({
          id: cwId,
          providerIds: { semanticScholarId: `s2_${cwId}` },
          title: `Citing Paper ${citeIdx}`,
          normalizedTitle: `citing paper ${citeIdx}`,
          publicationYear: 2026,
          venue: 'SIGMOD',
          authors: [`Citer ${citeIdx}`],
          authorCountries: [],
          abstract: null,
          topics: ['Databases'],
          doi: null,
          lifetimeCitations: 1,
          isResearcherWork: false,
          deduplicatedFrom: [],
          sourceLinks: [{ provider: 'semantic_scholar', url: `https://example.org/${cwId}` }],
          matchConfidence: 'primary',
        });
        citationEdges.push({
          id: `edge_${citeIdx}`,
          citingWorkId: cwId,
          citedWorkId: rwId,
          citingPublicationYear: 2026,
          provider: 'semantic_scholar',
          provenance: {
            retrievedAt: '2026-11-30T00:00:00Z',
            queryDescription: 'archive test',
            isSelfCitation: false,
            matchConfidence: 'exact_s2_id',
          },
        });
      }
    });

    return {
      researcher: {
        id: 'res_test_archive',
        name: 'Test Researcher',
        affiliation: 'Test University',
        submittedUrl: 'https://www.semanticscholar.org/author/999',
        canonicalUrl: 'https://www.semanticscholar.org/author/999',
        semanticScholarAuthorId: '999',
        isDemo: false,
      },
      targetYear: 2026,
      isCurrentYear: true,
      retrievalCutoff: '2026-11-30',
      works,
      citationEdges,
      evidences: [],
      excludedUnknownYearCitations: 0,
      paginationTruncated: false,
      inspectedPapersCount: citedSpec.length,
      totalProfilePapersCount: citedSpec.length,
      coverageWarnings: [],
      dataSources: [],
    };
  };

  it('omits back_catalog when citations span fewer than 3 distinct publication years', () => {
    // 100% back catalog (2018 & 2019), but only 2 distinct publication years
    const ds = buildArchiveDataset([
      { year: 2018, count: 6 },
      { year: 2019, count: 5 },
    ]);
    const bundle = computeMetrics(ds);
    const cands = buildDeterministicCandidates(ds, bundle);
    const archiveCand = cands.find((c) => c.kind === 'back_catalog');
    assert.equal(archiveCand, undefined, 'Archive card must not emit with < 3 cited publication years');
  });

  it('emits back_catalog with recent-dominant copy and recent anchors when >= 3 years cited and recent work dominates', () => {
    // Mirrors Liat Peterfreund's profile: 21% <= 2021, 79% 2022–2026
    const ds = buildArchiveDataset([
      { year: 2014, count: 3, title: 'Vintage Logic Study' },
      { year: 2020, count: 4, title: 'SQL Nulls Study' },
      { year: 2022, count: 12, title: 'GPC Pattern Calculus' },
      { year: 2024, count: 10, title: 'GQL Expressive Power' },
      { year: 2025, count: 11, title: 'Recent Graph Queries' },
    ]);
    const bundle = computeMetrics(ds);
    assert.ok(bundle.backCatalogStat);
    assert.equal(bundle.backCatalogStat.distinctCitedYearsCount, 5);
    assert.ok(bundle.backCatalogStat.sharePercent < 40);

    const cands = buildDeterministicCandidates(ds, bundle);
    const archiveCand = cands.find((c) => c.kind === 'back_catalog');
    assert.ok(archiveCand, 'Archive card must emit when >= 3 publication years are cited');
    assert.equal(archiveCand.visualData?.regime, 'recent_dominant');
    assert.equal(archiveCand.visualData?.anchorMode, 'recent');
    assert.match(archiveCand.headline, /recent work/i);
    const anchors = archiveCand.visualData?.topArchiveAnchors as Array<{ publicationYear: number }>;
    assert.ok(anchors.length >= 3);
    assert.ok(
      anchors.every((a) => a.publicationYear > 2021),
      'Recent-dominant archive anchors should spotlight recent papers (> cutoffYr)'
    );
  });

  it('emits back_catalog cleanly for an early-career researcher with 0% back catalog across 3 recent years', () => {
    const ds = buildArchiveDataset([
      { year: 2023, count: 3, title: 'First Paper' },
      { year: 2024, count: 5, title: 'Second Paper' },
      { year: 2025, count: 7, title: 'Third Paper' },
    ]);
    const bundle = computeMetrics(ds);
    assert.ok(bundle.backCatalogStat);
    assert.equal(bundle.backCatalogStat.sharePercent, 0);
    assert.equal(bundle.backCatalogStat.distinctCitedYearsCount, 3);

    const cands = buildDeterministicCandidates(ds, bundle);
    const archiveCand = cands.find((c) => c.kind === 'back_catalog');
    assert.ok(archiveCand, 'Early-career researcher with 3 cited recent years should get Archive');
    assert.equal(archiveCand.visualData?.sharePercent, 0);
    assert.equal(archiveCand.visualData?.regime, 'recent_dominant');
    assert.match(archiveCand.headline, /100% of your 2026 citations went to recent work/i);
    assert.ok(archiveCand.referencedWorkIds.length >= 3, 'referencedWorkIds must remain populated even when oldWorkIds is empty');
  });

  it('emits back_catalog with archive-dominant copy when >= 55% of citations go to <= Y-5 papers', () => {
    const ds = buildArchiveDataset([
      { year: 2017, count: 10, title: 'Classic 2017 Benchmark' },
      { year: 2019, count: 8, title: 'Classic 2019 Paper' },
      { year: 2024, count: 4, title: 'Recent 2024 Followup' },
    ]);
    const bundle = computeMetrics(ds);
    const cands = buildDeterministicCandidates(ds, bundle);
    const archiveCand = cands.find((c) => c.kind === 'back_catalog');
    assert.ok(archiveCand);
    assert.equal(archiveCand.visualData?.regime, 'archive_dominant');
    assert.equal(archiveCand.visualData?.anchorMode, 'back_catalog');
    assert.match(archiveCand.headline, /papers written 5\+ years ago/i);
    const anchors = archiveCand.visualData?.topArchiveAnchors as Array<{ publicationYear: number }>;
    assert.ok(anchors.every((a) => a.publicationYear <= 2021));
  });

  it('emits back_catalog with balanced copy when older work share is between 40% and 54%', () => {
    const ds = buildArchiveDataset([
      { year: 2018, count: 5 },
      { year: 2020, count: 4 },
      { year: 2024, count: 11 },
    ]);
    const bundle = computeMetrics(ds);
    assert.equal(bundle.backCatalogStat?.sharePercent, 45);
    const cands = buildDeterministicCandidates(ds, bundle);
    const archiveCand = cands.find((c) => c.kind === 'back_catalog');
    assert.ok(archiveCand);
    assert.equal(archiveCand.visualData?.regime, 'balanced');
    assert.match(archiveCand.headline, /split between new work and back catalog/i);
  });
});

describe('Outgoing Citations: On Your Desk & Standing on Shoulders', () => {
  it('computes top personal outside author (filtering self, co-authors, mega-classics), mutual admiration, oldest ref, rarest find, and reading diet', () => {
    const rw2026A = {
      id: 'rw_2026_a',
      providerIds: { semanticScholarId: 's2_a' },
      title: 'Reasoning Beyond Patterns in 2026',
      normalizedTitle: 'reasoning beyond patterns in 2026',
      publicationYear: 2026,
      venue: 'ACL',
      authors: ['Gabriel Stanovsky', 'Trusted Coauthor'],
      authorCountries: [],
      abstract: null,
      topics: ['Computer Science'],
      doi: '10.18653/test.a',
      lifetimeCitations: 2,
      isResearcherWork: true,
      deduplicatedFrom: [],
      sourceLinks: [{ provider: 'semantic_scholar' as const, url: 'https://example.org/a' }],
      matchConfidence: 'primary' as const,
    };
    const rw2026B = {
      ...rw2026A,
      id: 'rw_2026_b',
      providerIds: { semanticScholarId: 's2_b' },
      title: 'Structured Data Extraction with Agents',
      normalizedTitle: 'structured data extraction with agents',
      doi: '10.18653/test.b',
      sourceLinks: [{ provider: 'semantic_scholar' as const, url: 'https://example.org/b' }],
    };
    const rwOld = {
      ...rw2026A,
      id: 'rw_2020_old',
      providerIds: { semanticScholarId: 's2_old' },
      title: 'Earlier Classic Study',
      normalizedTitle: 'earlier classic study',
      publicationYear: 2020,
      doi: null,
      sourceLinks: [{ provider: 'semantic_scholar' as const, url: 'https://example.org/old' }],
    };
    const cwMutual = {
      id: 'cw_mutual_2026',
      providerIds: { semanticScholarId: 's2_cw_mut' },
      title: 'Independent Followup Citing Gabriel',
      normalizedTitle: 'independent followup citing gabriel',
      publicationYear: 2026,
      venue: 'EMNLP',
      authors: ['Maya Lin', 'Other Scholar'],
      authorCountries: ['United States'],
      authorInstitutions: ['MIT'],
      abstract: null,
      topics: ['Computer Science'],
      doi: null,
      lifetimeCitations: 0,
      isResearcherWork: false,
      deduplicatedFrom: [],
      sourceLinks: [{ provider: 'semantic_scholar' as const, url: 'https://example.org/cw_mut' }],
      matchConfidence: 'primary' as const,
    };

    const references: NonNullable<NormalizedDataset['outgoingReferences']>['references'] = [
      // Self-citation (must be excluded from top outside author, oldest, rarest)
      {
        refId: 'oa:W_SELF',
        title: 'Earlier Classic Study',
        url: 'https://example.org/old',
        publicationYear: 1995,
        venue: 'ACL',
        citedByCount: 2,
        authors: ['Gabriel Stanovsky'],
        authorInstitutions: [],
        authorCountries: [],
        primaryTopic: 'NLP',
        subfield: 'Artificial Intelligence',
        field: 'Computer Science',
        domain: 'Physical Sciences',
        sourceWorkIds: ['rw_2026_a', 'rw_2026_b'],
      },
      // Coauthor citation (must be excluded from outside author)
      {
        refId: 'oa:W_COAUTH',
        title: 'Coauthor Solo Paper',
        url: 'https://example.org/coauth',
        publicationYear: 2023,
        venue: 'ACL',
        citedByCount: 40,
        authors: ['Trusted Coauthor'],
        authorInstitutions: [],
        authorCountries: [],
        primaryTopic: 'NLP',
        subfield: 'Artificial Intelligence',
        field: 'Computer Science',
        domain: 'Physical Sciences',
        sourceWorkIds: ['rw_2026_a', 'rw_2026_b'],
      },
      // Boilerplate mega-classic (>25k citations — should NOT beat personal peer Maya Lin!)
      {
        refId: 'oa:W_ADAM',
        title: 'Adam: A Method for Stochastic Optimization',
        url: 'https://example.org/adam',
        publicationYear: 2014,
        venue: 'ICLR',
        citedByCount: 95000,
        authors: ['Diederik P. Kingma', 'Jimmy Ba'],
        authorInstitutions: ['University of Amsterdam'],
        authorCountries: ['Netherlands'],
        primaryTopic: 'Optimization',
        subfield: 'Artificial Intelligence',
        field: 'Computer Science',
        domain: 'Physical Sciences',
        sourceWorkIds: ['rw_2026_a', 'rw_2026_b'],
      },
      // Top personal outside author Maya Lin (AND mutual — she also cited Gabriel in 2026!)
      {
        refId: 'oa:W_MAYA_1',
        title: 'Evaluating Epistemic Uncertainty in LLMs',
        url: 'https://example.org/maya1',
        publicationYear: 2024,
        venue: 'EMNLP',
        citedByCount: 45,
        authors: ['Maya Lin'],
        authorInstitutions: ['MIT'],
        authorCountries: ['United States'],
        primaryTopic: 'NLP',
        subfield: 'Artificial Intelligence',
        field: 'Computer Science',
        domain: 'Physical Sciences',
        sourceWorkIds: ['rw_2026_a', 'rw_2026_b'],
      },
      {
        refId: 'oa:W_MAYA_2',
        title: 'Structured Faithfulness Benchmarks',
        url: 'https://example.org/maya2',
        publicationYear: 2025,
        venue: 'ACL',
        citedByCount: 18,
        authors: ['Maya Lin'],
        authorInstitutions: ['MIT'],
        authorCountries: ['United States'],
        primaryTopic: 'NLP',
        subfield: 'Artificial Intelligence',
        field: 'Computer Science',
        domain: 'Physical Sciences',
        sourceWorkIds: ['rw_2026_a'],
      },
      // Oldest non-self reference (1979 classic in Psychology -> borrowed lane!)
      {
        refId: 'oa:W_OLD_1979',
        title: 'Prospect Theory: An Analysis of Decision Under Risk',
        url: 'https://example.org/1979',
        publicationYear: 1979,
        venue: 'Econometrica',
        citedByCount: 18000,
        authors: ['Daniel Kahneman', 'Amos Tversky'],
        authorInstitutions: ['Hebrew University'],
        authorCountries: ['Israel'],
        primaryTopic: 'Decision Making',
        subfield: 'Cognitive Psychology',
        field: 'Psychology',
        domain: 'Social Sciences',
        sourceWorkIds: ['rw_2026_a'],
      },
      // Rarest non-self pre-2025 find (3 citations, 2021)
      {
        refId: 'oa:W_RARE_2021',
        title: 'Overlooked Diagnostic Probes for Schema Induction',
        url: 'https://example.org/rare',
        publicationYear: 2021,
        venue: 'Findings of EMNLP',
        citedByCount: 3,
        authors: ['Elena Rossi'],
        authorInstitutions: ['Politecnico di Milano'],
        authorCountries: ['Italy'],
        primaryTopic: 'NLP',
        subfield: 'Artificial Intelligence',
        field: 'Computer Science',
        domain: 'Physical Sciences',
        sourceWorkIds: ['rw_2026_b'],
      },
      // Brand-new 2026 preprint with 1 cite (must NOT steal Rarest Find from pre-2025 gem!)
      {
        refId: 'oa:W_NEW_2026',
        title: 'Fresh 2026 Preprint With One Citation',
        url: 'https://example.org/new26',
        publicationYear: 2026,
        venue: 'arXiv',
        citedByCount: 1,
        authors: ['Alex Kim'],
        authorInstitutions: [],
        authorCountries: [],
        primaryTopic: 'NLP',
        subfield: 'Artificial Intelligence',
        field: 'Computer Science',
        domain: 'Physical Sciences',
        sourceWorkIds: ['rw_2026_b'],
      },
    ];

    // Add 6 more dated references across 2022–2025 so total dated outgoing links >= 12
    // Include same-initial/same-surname authors (Xiaoling Wang, Xiaochuan Wang, Xuezhi Wang) to verify they NEVER collapse!
    const fillerNames = ['Xiaoling Wang', 'Xiaochuan Wang', 'Xuezhi Wang', 'Hana Sato', 'Diego Morales', 'Claire Novak'];
    for (let i = 0; i < 6; i++) {
      references.push({
        refId: `oa:W_FILL_${i}`,
        title: `Supporting Study Number ${i + 1}`,
        url: `https://example.org/fill_${i}`,
        publicationYear: 2022 + (i % 4),
        venue: i % 2 === 0 ? 'ACL' : 'NeurIPS',
        citedByCount: 50 + i * 30,
        authors: [fillerNames[i]],
        authorInstitutions: [],
        authorCountries: [],
        primaryTopic: 'NLP',
        subfield: 'Artificial Intelligence',
        field: 'Computer Science',
        domain: 'Physical Sciences',
        sourceWorkIds: [i % 2 === 0 ? 'rw_2026_a' : 'rw_2026_b'],
      });
    }

    const ds: NormalizedDataset = {
      researcher: {
        id: 'res_outgoing_test',
        name: 'Gabriel Stanovsky',
        affiliation: 'Hebrew University',
        submittedUrl: 'https://www.semanticscholar.org/author/2157025',
        canonicalUrl: 'https://www.semanticscholar.org/author/2157025',
        semanticScholarAuthorId: '2157025',
        isDemo: false,
      },
      targetYear: 2026,
      isCurrentYear: true,
      retrievalCutoff: '2026-12-01',
      works: [rw2026A, rw2026B, rwOld, cwMutual],
      citationEdges: [
        {
          id: 'in_edge_1',
          citingWorkId: 'cw_mutual_2026',
          citedWorkId: 'rw_2020_old',
          citingPublicationYear: 2026,
          provider: 'semantic_scholar',
          provenance: {
            retrievedAt: '2026-12-01T00:00:00Z',
            queryDescription: 'test',
            isSelfCitation: false,
            matchConfidence: 'exact_s2_id',
          },
        },
      ],
      evidences: [],
      outgoingReferences: {
        used: true,
        sourceWorksMatchedCount: 2,
        totalOutgoingLinks: references.reduce((acc, r) => acc + r.sourceWorkIds.length, 0),
        references,
      },
      excludedUnknownYearCitations: 0,
      paginationTruncated: false,
      inspectedPapersCount: 3,
      totalProfilePapersCount: 3,
      coverageWarnings: [],
      dataSources: [],
    };

    const bundle = computeMetrics(ds);
    assert.ok(bundle.onYourDeskStat, 'onYourDeskStat must be computed');
    assert.equal(bundle.onYourDeskStat.topAuthorName, 'Maya Lin', 'Personal peer should win over >25k mega-classic Adam');
    assert.equal(bundle.onYourDeskStat.topAuthorIsMutual, true, 'Maya Lin must be flagged as Mutual in 2026');
    assert.equal(bundle.onYourDeskStat.mutualAuthors.length, 1);
    assert.ok(bundle.onYourDeskStat.bipartiteLinks.length >= 3);
    assert.ok(bundle.onYourDeskStat.recurringPapers.some((p) => p.title.includes('Epistemic Uncertainty')));
    assert.equal(bundle.onYourDeskStat.selfCitationLinksCount, 2);

    assert.ok(bundle.standingOnShouldersStat, 'standingOnShouldersStat must be computed');
    assert.equal(bundle.standingOnShouldersStat.oldestReference?.publicationYear, 1979);
    assert.equal(bundle.standingOnShouldersStat.rarestFind?.publicationYear, 2021);
    assert.equal(bundle.standingOnShouldersStat.rarestFind?.citedByCount, 3);
    assert.equal(bundle.standingOnShouldersStat.biggestBlockbuster?.citedByCount, 95000);
    assert.ok(
      bundle.standingOnShouldersStat.topFields.some((f) => f.name === 'Cognitive Psychology' && f.isBorrowed),
      'Cross-field Psychology reference should be marked isBorrowed'
    );

    const cands = buildDeterministicCandidates(ds, bundle);
    const deskCand = cands.find((c) => c.kind === 'on_your_desk');
    const shouldersCand = cands.find((c) => c.kind === 'standing_on_shoulders');
    assert.ok(deskCand, 'cand_det_on_your_desk must be emitted');
    assert.ok(shouldersCand, 'cand_det_standing_on_shoulders must be emitted');

    const { cards } = selectAndOrderCards(ds, bundle, cands, []);
    const kinds = cards.map((c) => c.kind);
    assert.ok(kinds.includes('on_your_desk'), 'on_your_desk must be selected into the issue');
    assert.ok(kinds.includes('standing_on_shoulders'), 'standing_on_shoulders must be selected into the issue');
    assert.ok(
      kinds.indexOf('on_your_desk') < kinds.indexOf('standing_on_shoulders'),
      'on_your_desk should immediately precede standing_on_shoulders'
    );
  });
});

describe('Trajectory Pop-Quiz Integrity & Curtain Guards', () => {
  it('excludes mathematically impossible younger decoys and co-evergreen ties on Evergreen quizzes', () => {
    const target = {
      id: 'drop',
      title: 'DROP: A Reading Comprehension Benchmark',
      publicationYear: 2019,
      citationsInY: 400,
      lifetimeCitations: 2500,
      annualCountsByYear: { 2019: 50, 2020: 200, 2021: 300, 2022: 350, 2023: 400, 2024: 410, 2025: 420, 2026: 400 },
    };
    const pool = [
      target,
      // Impossible for an 8-year streak through 2026 (published in 2023!)
      {
        id: 'young_2023',
        title: 'State of What Art? A Call for Multi-Prompt LLM Evaluation',
        publicationYear: 2023,
        citationsInY: 330,
        lifetimeCitations: 900,
        annualCountsByYear: { 2023: 10, 2024: 90, 2025: 170, 2026: 330 },
      },
      // Also an 8-year unbroken streak -> would create two equally valid answers!
      {
        id: 'co_evergreen_2019',
        title: 'Evaluating Gender Bias in Machine Translation',
        publicationYear: 2019,
        citationsInY: 80,
        lifetimeCitations: 1000,
        annualCountsByYear: { 2019: 15, 2020: 90, 2021: 110, 2022: 120, 2023: 115, 2024: 100, 2025: 90, 2026: 80 },
      },
      // Valid decoy #1: old enough (2018), but broke its streak in 2024
      {
        id: 'valid_2018',
        title: 'Supervised Open Information Extraction',
        publicationYear: 2018,
        citationsInY: 12,
        lifetimeCitations: 240,
        annualCountsByYear: { 2018: 20, 2019: 40, 2020: 35, 2021: 25, 2022: 18, 2023: 10, 2024: 0, 2025: 8, 2026: 12 },
      },
      // Valid decoy #2: old enough (2017), broke its streak
      {
        id: 'valid_2017',
        title: 'Integrating Deep Linguistic Features in Factuality Prediction',
        publicationYear: 2017,
        citationsInY: 5,
        lifetimeCitations: 95,
        annualCountsByYear: { 2017: 8, 2018: 15, 2019: 14, 2020: 9, 2021: 0, 2022: 3, 2023: 2, 2024: 4, 2025: 3, 2026: 5 },
      },
    ];

    const quiz = buildValidatedTrajectoryQuiz({
      kind: 'evergreen',
      target,
      pool,
      targetYear: 2026,
      meta: { consecutiveYears: 8 },
    });
    assert.ok(quiz, 'Should emit Evergreen quiz when 2 mathematically valid non-tying decoys exist');
    assert.ok(
      quiz.options.every((o) => !o.includes('(2023)')),
      `2023 decoy must NEVER appear in an 8-year streak quiz, got: ${quiz.options.join(', ')}`
    );
    assert.ok(
      quiz.options.every((o) => !o.includes('Evaluating Gender Bias')),
      `Co-evergreen 8-year tie must not appear as a decoy, got: ${quiz.options.join(', ')}`
    );
    assert.equal(isTrajectoryQuizSound('evergreen', quiz, 2026, { consecutiveYears: 8 }), true);

    // If fewer than 2 valid decoys exist, must return null (falls back to clean definition curtain)
    const insufficient = buildValidatedTrajectoryQuiz({
      kind: 'evergreen',
      target,
      pool: [target, pool[1], pool[2], pool[3]],
      targetYear: 2026,
      meta: { consecutiveYears: 8 },
    });
    assert.equal(insufficient, null, 'Must fall back to definition curtain when < 2 mathematically valid decoys exist');
  });

  it('prevents near-duplicate paper titles (smart quotes, Invited Talk suffix) from appearing together in a quiz', () => {
    const target = {
      id: 'gql_talk',
      title: "A Researcher's Digest of GQL (Invited Talk)",
      publicationYear: 2023,
      citationsInY: 13,
      lifetimeCitations: 58,
      annualCountsByYear: { 2023: 8, 2024: 13, 2025: 22, 2026: 13 },
    };
    const pool = [
      target,
      // Near-duplicate of target with curly apostrophe and no "(Invited Talk)"
      {
        id: 'gql_dup',
        title: 'A Researcher’s Digest of GQL',
        publicationYear: 2023,
        citationsInY: 1,
        lifetimeCitations: 60,
        annualCountsByYear: { 2023: 1, 2024: 0, 2025: 0, 2026: 1 },
      },
      {
        id: 'valid_1',
        title: 'Joining Extractions of Regular Expressions',
        publicationYear: 2017,
        citationsInY: 2,
        lifetimeCitations: 45,
        annualCountsByYear: { 2017: 2, 2020: 10, 2024: 0, 2025: 2, 2026: 2 },
      },
      {
        id: 'valid_2',
        title: 'SQL Nulls and Two-Valued Logic',
        publicationYear: 2020,
        citationsInY: 7,
        lifetimeCitations: 30,
        annualCountsByYear: { 2020: 3, 2021: 5, 2022: 0, 2025: 1, 2026: 7 },
      },
    ];

    const quiz = buildValidatedTrajectoryQuiz({
      kind: 'evergreen',
      target,
      pool,
      targetYear: 2026,
      meta: { consecutiveYears: 4 },
    });
    assert.ok(quiz);
    const gqlCount = quiz.options.filter((o) => /Digest of GQL/i.test(o)).length;
    assert.equal(gqlCount, 1, `Duplicate version of target paper must never appear as decoy: ${quiz.options.join(' | ')}`);
  });

  it('rejects broken legacy quizzes via isTrajectoryQuizSound (impossible Evergreen year & duplicate options)', () => {
    assert.equal(
      isTrajectoryQuizSound(
        'evergreen',
        {
          question: 'Pop quiz: Which paper is your Evergreen — cited every single year for 8 straight years through 2026?',
          options: ['DROP (2019)', 'State of What Art? (2023)', 'Supervised OpenIE (2018)'],
          correctIndex: 0,
          revealNote: 'Cited uninterrupted through 2026.',
        },
        2026,
        { consecutiveYears: 8 }
      ),
      false,
      'Must reject Evergreen 8-year quiz containing a 2023 option'
    );
    assert.equal(
      isTrajectoryQuizSound(
        'evergreen',
        {
          question: 'Pop quiz: Which paper is your Evergreen — cited every single year for 4 straight years through 2026?',
          options: [
            'A Researcher’s Digest of GQL (2023)',
            "A Researcher's Digest of GQL (Invited Talk) (2023)",
            'Joining Extractions of Regular Expressions (2017)',
          ],
          correctIndex: 1,
          revealNote: 'Cited uninterrupted through 2026.',
        },
        2026,
        { consecutiveYears: 4 }
      ),
      false,
      'Must reject quiz containing near-duplicate titles'
    );
    assert.equal(
      isTrajectoryQuizSound(
        'deep_cut',
        {
          question: 'Pop quiz: Which paper is your Deep Cut?',
          options: ['Old Paper (2014)', 'Newer Paper (2019)', 'Other Paper (2020)'],
          correctIndex: 0,
          revealNote: '12 years old.',
        },
        2026
      ),
      false,
      'Must reject Deep Cut quiz that prints spoiler publication years on options'
    );
  });

  it('keeps full untruncated paper titles in quiz options and flags legacy truncated quizzes for rebuild', () => {
    const longTarget = {
      id: 'drop_2019',
      title: 'DROP: A Reading Comprehension Benchmark Requiring Discrete Reasoning Over Paragraphs',
      publicationYear: 2019,
      citationsInY: 180,
      lifetimeCitations: 1600,
      annualCountsByYear: { 2019: 50, 2020: 210, 2021: 240, 2022: 260, 2023: 250, 2024: 230, 2025: 190, 2026: 180 },
    };
    const longDecoy1 = {
      id: 'decoy_long_1',
      title: 'Evaluating Gender Bias in Machine Translation Systems Across Diverse Morphological Languages',
      publicationYear: 2019,
      citationsInY: 40,
      lifetimeCitations: 500,
      annualCountsByYear: { 2019: 10, 2020: 40, 2021: 60, 2022: 0, 2023: 45, 2024: 50, 2025: 42, 2026: 40 },
    };
    const longDecoy2 = {
      id: 'decoy_long_2',
      title: 'QA-SRL: Question-Answer Driven Semantic Role Labeling for Large-Scale Discourse Analysis',
      publicationYear: 2018,
      citationsInY: 25,
      lifetimeCitations: 310,
      annualCountsByYear: { 2018: 15, 2019: 35, 2020: 0, 2021: 22, 2022: 28, 2023: 30, 2024: 24, 2025: 20, 2026: 25 },
    };

    const quiz = buildValidatedTrajectoryQuiz({
      kind: 'evergreen',
      target: longTarget,
      pool: [longTarget, longDecoy1, longDecoy2],
      targetYear: 2026,
      meta: { consecutiveYears: 8 },
    });
    assert.ok(quiz);
    assert.ok(
      quiz.options.some((o) => o === `${longTarget.title} (2019)`),
      `Expected full target title without colon/length truncation, got: ${quiz.options.join(' | ')}`
    );
    assert.ok(
      quiz.options.some((o) => o === `${longDecoy1.title} (2019)`),
      `Expected full decoy 1 title without truncation, got: ${quiz.options.join(' | ')}`
    );
    assert.ok(
      quiz.options.some((o) => o === `${longDecoy2.title} (2018)`),
      `Expected full decoy 2 title without colon truncation, got: ${quiz.options.join(' | ')}`
    );
    assert.equal(
      isTrajectoryQuizSound('evergreen', quiz, 2026, {
        consecutiveYears: 8,
        targetPaperTitle: longTarget.title,
      }),
      true
    );

    // Legacy ellipsis-truncated option must be flagged as unsound so stored stories rebuild
    assert.equal(
      isTrajectoryQuizSound(
        'evergreen',
        {
          question: quiz.question,
          options: [
            'DROP (2019)',
            'Evaluating Gender Bias in Machine Translation… (2019)',
            'QA-SRL (2018)',
          ],
          correctIndex: 0,
          revealNote: quiz.revealNote,
        },
        2026,
        { consecutiveYears: 8, targetPaperTitle: longTarget.title }
      ),
      false
    );

    // Legacy colon-cropped option without ellipsis must also be flagged when targetPaperTitle is known
    assert.equal(
      isTrajectoryQuizSound(
        'evergreen',
        {
          question: quiz.question,
          options: ['DROP (2019)', 'Other Full Title One (2018)', 'Other Full Title Two (2017)'],
          correctIndex: 0,
          revealNote: quiz.revealNote,
        },
        2026,
        { consecutiveYears: 8, targetPaperTitle: longTarget.title }
      ),
      false
    );
  });
});

describe('In Dialogue Alluvial SVG Layout Containment & Long-Tail Bundling', () => {
  function loadDialogueHelpers() {
    const appSource = fs.readFileSync(path.resolve(process.cwd(), 'src/public/app.js'), 'utf8');
    const startIdx = appSource.indexOf('function buildDialogueGraphModel(');
    const endIdx = appSource.indexOf('function buildLollipopChartSvg(');
    assert.ok(startIdx > 0 && endIdx > startIdx, 'Could not locate dialogue alluvial helpers in app.js');
    const snippet = appSource.slice(startIdx, endIdx);

    const ctx = vm.createContext({
      svgChartGradSeq: 0,
      escapeHtml: (s: unknown) =>
        String(s ?? '')
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
          .replace(/"/g, '&quot;'),
      truncateText: (s: unknown, max: number) => {
        const str = String(s ?? '');
        return str.length <= max ? str : `${str.slice(0, max - 1)}…`;
      },
    });
    vm.runInContext(snippet, ctx);
    return ctx as unknown as {
      buildDialogueGraphModel: (
        links: Array<{ citingId: string; citingTitle: string; citedId: string; citedTitle: string }>,
        backPapers: unknown[],
        canonicalUrl: string
      ) => {
        allStudies: unknown[];
        allCited: unknown[];
        flowLeft: unknown[];
        flowRight: unknown[];
        edges: unknown[];
      };
      buildDialogueAlluvialSvg: (
        model: unknown,
        superfanName: string,
        targetYr: number,
        fallbackCounts?: Record<string, unknown>
      ) => string;
    };
  }

  function assertSvgStrictlyContained(svg: string) {
    const vbMatch = svg.match(/viewBox="0 0 (\d+(?:\.\d+)?) (\d+(?:\.\d+)?)"/);
    assert.ok(vbMatch, 'SVG must include numeric viewBox');
    const H = Number(vbMatch[2]);

    // Every <rect> must fit strictly inside [0, H]
    for (const m of svg.matchAll(/<rect[^>]*\by="(-?\d+(?:\.\d+)?)"[^>]*\bheight="(-?\d+(?:\.\d+)?)"/g)) {
      const y = Number(m[1]);
      const h = Number(m[2]);
      assert.ok(y >= 0 && y + h <= H, `Rect overflows SVG height ${H}: y=${y}, height=${h}`);
    }

    // Every <text> must fit strictly inside [0, H]
    for (const m of svg.matchAll(/<text[^>]*\by="(-?\d+(?:\.\d+)?)"/g)) {
      const y = Number(m[1]);
      assert.ok(y >= 0 && y <= H, `Text overflows SVG height ${H}: y=${y}`);
    }

    // Every ribbon cubic path coordinate pair must fit strictly inside [0, H]
    for (const m of svg.matchAll(/<path[^>]*class="dlg-ribbon[^"]*"[^>]*d="([^"]+)"/g)) {
      const nums = m[1].match(/-?\d+(?:\.\d+)?/g)?.map(Number) || [];
      for (let i = 1; i < nums.length; i += 2) {
        const y = nums[i];
        assert.ok(y >= 0 && y <= H, `Ribbon path Y overflows SVG height ${H}: y=${y}`);
      }
    }
  }

  it('keeps a dense 102-study × 16-paper (119 links) dialogue graph strictly within the SVG frame', () => {
    const { buildDialogueGraphModel, buildDialogueAlluvialSvg } = loadDialogueHelpers();
    const rightCounts = [31, 16, 16, 15, 11, 11, 5, 2, 1, 1, 1, 1, 1, 1, 1, 1]; // sums to 114 + 5 extra = 119
    const links: Array<{ citingId: string; citingTitle: string; citedId: string; citedTitle: string }> = [];

    // 102 citing studies, first 17 cite 2 papers, remaining 85 cite 1 paper -> 119 links across 16 cited papers
    let rightPool: number[] = [];
    rightCounts.forEach((cnt, rIdx) => {
      for (let k = 0; k < cnt; k++) rightPool.push(rIdx);
    });
    // Add 5 more links onto top papers so total links = 119
    rightPool.push(0, 1, 2, 3, 4);

    let cursor = 0;
    for (let s = 0; s < 102; s++) {
      const deg = s < 17 ? 2 : 1;
      const usedRights = new Set<number>();
      for (let d = 0; d < deg; d++) {
        let rIdx = rightPool[cursor % rightPool.length];
        while (usedRights.has(rIdx)) {
          cursor++;
          rIdx = rightPool[cursor % rightPool.length];
        }
        usedRights.add(rIdx);
        cursor++;
        links.push({
          citingId: `study_${s}`,
          citingTitle: `Dense Study ${s + 1}: Evaluating Large Multimodal Reasoning Systems`,
          citedId: `paper_${rIdx}`,
          citedTitle: `Target Paper ${rIdx + 1}: Scalable Retrieval Architecture`,
        });
      }
    }

    const model = buildDialogueGraphModel(links, [], 'https://example.org');
    assert.equal(model.flowLeft.length, 102);
    assert.equal(model.flowRight.length, 16);
    assert.equal(model.edges.length, 119);

    const svg = buildDialogueAlluvialSvg(model, 'Yi-Chen E. Yang', 2026, { citing: 102, cited: 16 });
    assertSvgStrictlyContained(svg);
    assert.ok(svg.includes('THEIR 2026 STUDIES (102)'), 'Must preserve true total study count in header');
    assert.ok(svg.includes('→ 119 LINKS →'), 'Must preserve true total link count in header');
    assert.ok(svg.includes('YOUR PAPERS (16)'), 'Must preserve true total paper count in header');
    assert.ok(svg.includes('+88 more studies'), 'Must group tail studies beyond top 14 into +88 more studies');
    assert.ok(!svg.includes('more papers'), 'Must keep 16 right-hand papers ungrouped (<= 18)');
    assert.ok(!/cited 1 of your paper\b/.test(svg), 'Must not emit ungrammatical "1 of your paper"');
    assert.ok(!/cited in 1 of their 2026 study\b/.test(svg), 'Must not emit ungrammatical "1 of their 2026 study"');
  });

  it('groups both columns when both sides exceed 18 nodes and leaves small graphs ungrouped', () => {
    const { buildDialogueGraphModel, buildDialogueAlluvialSvg } = loadDialogueHelpers();

    // Both dense: 40 studies × 25 papers
    const denseLinks = [];
    for (let s = 0; s < 40; s++) {
      denseLinks.push({
        citingId: `s_${s}`,
        citingTitle: `Study ${s}`,
        citedId: `p_${s % 25}`,
        citedTitle: `Paper ${s % 25}`,
      });
      if (s < 10) {
        denseLinks.push({
          citingId: `s_${s}`,
          citingTitle: `Study ${s}`,
          citedId: `p_${(s + 1) % 25}`,
          citedTitle: `Paper ${(s + 1) % 25}`,
        });
      }
    }
    const denseModel = buildDialogueGraphModel(denseLinks, [], 'https://example.org');
    const denseSvg = buildDialogueAlluvialSvg(denseModel, 'Dense Reader', 2026, { mode: 'outgoing' });
    assertSvgStrictlyContained(denseSvg);
    assert.ok(denseSvg.includes('+26 more papers'), 'Must group dense left column in outgoing mode');
    assert.ok(denseSvg.includes('+11 more papers'), 'Must group dense right column');

    // Small ungrouped: 6 studies × 3 papers
    const smallLinks = [];
    for (let s = 0; s < 6; s++) {
      smallLinks.push({
        citingId: `sm_${s}`,
        citingTitle: `Small Study ${s}`,
        citedId: `sp_${s % 3}`,
        citedTitle: `Small Paper ${s % 3}`,
      });
    }
    const smallModel = buildDialogueGraphModel(smallLinks, [], 'https://example.org');
    const smallSvg = buildDialogueAlluvialSvg(smallModel, 'Small Reader', 2026);
    assertSvgStrictlyContained(smallSvg);
    assert.ok(!smallSvg.includes('is-other'), 'Must not bundle small graphs');

    // Single 1×1 link grammar check
    const singleModel = buildDialogueGraphModel(
      [{ citingId: 's1', citingTitle: 'Only Study', citedId: 'p1', citedTitle: 'Only Paper' }],
      [],
      'https://example.org'
    );
    const singleSvg = buildDialogueAlluvialSvg(singleModel, 'Solo Reader', 2026);
    assertSvgStrictlyContained(singleSvg);
    assert.ok(singleSvg.includes('cited your paper'), 'Single right paper should read "cited your paper"');
    assert.ok(singleSvg.includes('cited in their 2026 study'), 'Single left study should read "cited in their 2026 study"');
  });
});

describe('Debug Newsstand Institution Normalization & Research Field Extraction', () => {
  it('merges institutional spelling variants, strips academic titles/departments/countries, and splits joint appointments safely', () => {
    // Hebrew University variants all map to the same canonical shelf
    for (const raw of [
      'Hebrew University of Jerusalem',
      'The Hebrew University of Jerusalem',
      'Hebrew University of Jerusalem Israel',
      'Associate Professor, the School of Computer Science, the Hebrew University of Jerusalem',
    ]) {
      const res = extractCanonicalInstitutions(raw);
      assert.equal(res.primaryInstitution, 'Hebrew University of Jerusalem', `Failed for "${raw}"`);
    }

    // AI2 + joint university splitting across multiple delimiter styles
    const ai2Dual1 = extractCanonicalInstitutions(
      'Hebrew University of Jerusalem · Allen Institute for Artificial Intelligence',
      ['Hebrew University of Jerusalem', 'Allen Institute for Artificial Intelligence']
    );
    assert.deepEqual(ai2Dual1.institutions, [
      'Hebrew University of Jerusalem',
      'Allen Institute for AI',
    ]);

    const ai2Dual2 = extractCanonicalInstitutions(
      'University of Washington; Allen Institute for Artificial Intelligence'
    );
    assert.deepEqual(ai2Dual2.institutions, ['University of Washington', 'Allen Institute for AI']);

    const slashDual = extractCanonicalInstitutions('Stanford University / NVIDIA');
    assert.deepEqual(slashDual.institutions, ['Stanford University', 'NVIDIA']);

    const andDual = extractCanonicalInstitutions('Tel-Aviv University and Google DeepMind');
    assert.deepEqual(andDual.institutions, ['Tel Aviv University', 'Google DeepMind']);

    // Never split "University of Science and Technology" on "and"
    const kust = extractCanonicalInstitutions('King Abdullah University of Science and Technology');
    assert.deepEqual(kust.institutions, ['King Abdullah University of Science and Technology']);

    // Strip country qualifiers & subunit clauses
    const cam = extractCanonicalInstitutions('Cambridge University, Center for Human Inspired AI');
    assert.deepEqual(cam.institutions, ['University of Cambridge']);

    const biuGoogle = extractCanonicalInstitutions('Bar-Ilan University', [
      'Bar-Ilan University',
      'Google (United States)',
    ]);
    assert.deepEqual(biuGoogle.institutions, ['Bar-Ilan University', 'Google']);

    const uwFb = extractCanonicalInstitutions('University of Washington · Facebook');
    assert.deepEqual(uwFb.institutions, ['University of Washington', 'Meta']);

    assert.equal(canonicalizeInstitutionName('Department of Computer Science'), null);
    assert.equal(
      canonicalizeInstitutionName('Department of Computer Science, Stanford University'),
      'Stanford University'
    );
  });

  it('picks informative specific research fields over generic Computer Science / Topic Modeling', () => {
    assert.equal(
      pickPrimaryResearchField(['Computer Science', 'Topic Modeling', 'Natural Language Processing Techniques']),
      'Natural Language Processing'
    );
    assert.equal(
      pickPrimaryResearchField(['Computer Science', 'Artificial Inteligence']),
      'Artificial Intelligence'
    );
    assert.equal(
      pickPrimaryResearchField(['natural language processing', 'machine learning']),
      'Natural Language Processing'
    );
    assert.equal(pickPrimaryResearchField(['Computer Science']), 'Computer Science');
    assert.equal(pickPrimaryResearchField([]), null);
  });
});
