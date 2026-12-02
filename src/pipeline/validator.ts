import { classifyCitationPassageIntent, verifyExactPassageSubstring } from './normalize.ts';
import { isGenericDisciplineName } from './candidates.ts';
import type { ComputedMetricsBundle } from './metrics.ts';
import type {
  Candidate,
  ClaimType,
  LLMCandidateProposal,
  NormalizedDataset,
  StoryKind,
  VisualLayout,
} from '../types.ts';

const VALID_STORY_KINDS = new Set<StoryKind>([
  'year_overview',
  'biggest_hit',
  'breakout',
  'sleeper_hit',
  'new_release',
  'evergreen',
  'back_catalog',
  'on_your_desk',
  'standing_on_shoulders',
  'new_collaboration',
  'reunion',
  'research_passport',
  'double_feature',
  'research_shift',
  'title_personality',
  'helped_build',
  'unexpected_connection',
  'three_ideas',
  'open_discovery',
  'secret_superfan',
  'unexpected_room',
  'era_shift',
  'deep_cut',
  'linguistic_dna',
  'research_crew',
  'research_games',
  'recap',
]);

const VALID_LAYOUTS = new Set<VisualLayout>([
  'hero_number',
  'paper_spotlight',
  'comparison',
  'timeline',
  'theme_group',
  'quotation',
  'recap_grid',
]);

const VALID_CLAIM_TYPES = new Set<ClaimType>([
  'deterministic_metric',
  'adopted_method_passage',
  'discussed_work',
  'cross_field_connection',
  'theme_synthesis',
  'open_pattern',
]);

// Forbidden phrases: global percentiles, ranking researchers against each other, claiming invented a field
const FORBIDDEN_COPY_REGEX =
  /\b(top\s+\d+(\.\d+)?%\s+of\s+(all\s+)?(researchers|scientists|scholars)|invented\s+a\s+(new|brand-new)\s+field|unprecedented\s+discovery\s+in\s+science|better\s+than\s+\d+%\s+of\s+peers)\b/i;

export interface ValidationOutcome {
  valid: boolean;
  candidate?: Candidate;
  rejectionReason?: string;
  rewrittenToNarrowerClaim?: boolean;
}

export function parseAndValidateLLMJsonResponse(rawText: string): {
  valid: boolean;
  proposals: LLMCandidateProposal[];
  error?: string;
} {
  if (!rawText || typeof rawText !== 'string') {
    return { valid: false, proposals: [], error: 'Empty LLM output.' };
  }

  let cleaned = rawText.trim();
  // Strip optional markdown code fences
  if (cleaned.startsWith('```')) {
    cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch (err) {
    return {
      valid: false,
      proposals: [],
      error: `Malformed JSON from LLM: ${(err as Error).message}`,
    };
  }

  const list = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object' && Array.isArray((parsed as { candidates?: unknown }).candidates)
      ? (parsed as { candidates: unknown[] }).candidates
      : null;

  if (!list) {
    return {
      valid: false,
      proposals: [],
      error: 'LLM output must be a JSON object with a "candidates" array.',
    };
  }

  const proposals: LLMCandidateProposal[] = [];
  for (const rawItem of list) {
    if (!rawItem || typeof rawItem !== 'object') continue;
    const item = rawItem as Record<string, unknown>;
    const kind = String(item.kind || '') as StoryKind;
    const headline = String(item.headline || '').trim();
    const conciseBody = String(item.conciseBody || '').trim();
    const eyebrow = String(item.eyebrow || kind.replace(/_/g, ' ').toUpperCase()).trim();
    const claimType = String(item.claimType || 'open_pattern') as ClaimType;
    const suggestedVisual = String(item.suggestedVisual || 'paper_spotlight') as VisualLayout;

    if (!VALID_STORY_KINDS.has(kind) || !headline || !conciseBody) {
      continue;
    }

    const rawQuiz =
      item.interactiveQuiz && typeof item.interactiveQuiz === 'object'
        ? (item.interactiveQuiz as Record<string, unknown>)
        : null;
    let interactiveQuiz: LLMCandidateProposal['interactiveQuiz'] = null;
    if (
      rawQuiz &&
      typeof rawQuiz.question === 'string' &&
      Array.isArray(rawQuiz.options) &&
      rawQuiz.options.length >= 2 &&
      typeof rawQuiz.correctIndex === 'number' &&
      rawQuiz.correctIndex >= 0 &&
      rawQuiz.correctIndex < rawQuiz.options.length
    ) {
      interactiveQuiz = {
        question: rawQuiz.question.trim(),
        options: rawQuiz.options.slice(0, 4).map((o) => String(o).trim()).filter(Boolean),
        correctIndex: Math.floor(rawQuiz.correctIndex),
        revealNote: String(rawQuiz.revealNote || 'Plot twist confirmed!').trim(),
      };
      if (interactiveQuiz.correctIndex >= interactiveQuiz.options.length) {
        interactiveQuiz = null;
      }
    }

    proposals.push({
      kind,
      eyebrow,
      headline,
      conciseBody,
      claimType: VALID_CLAIM_TYPES.has(claimType) ? claimType : 'open_pattern',
      referencedWorkIds: Array.isArray(item.referencedWorkIds)
        ? item.referencedWorkIds.map(String)
        : [],
      referencedMetricIds: Array.isArray(item.referencedMetricIds)
        ? item.referencedMetricIds.map(String)
        : [],
      referencedEvidenceIds: Array.isArray(item.referencedEvidenceIds)
        ? item.referencedEvidenceIds.map(String)
        : [],
      exactQuoteUsed:
        typeof item.exactQuoteUsed === 'string' && item.exactQuoteUsed.trim()
          ? item.exactQuoteUsed.trim()
          : null,
      eligibilityRationale: String(item.eligibilityRationale || 'Evidence-backed narrative card.'),
      suggestedVisual: VALID_LAYOUTS.has(suggestedVisual) ? suggestedVisual : 'paper_spotlight',
      interactiveQuiz,
      visualData:
        item.visualData && typeof item.visualData === 'object'
          ? (item.visualData as Record<string, unknown>)
          : {},
      importanceScore: typeof item.importanceScore === 'number' ? item.importanceScore : 0.8,
    });
  }

  return { valid: true, proposals };
}

export function validateLLMCandidateProposal(
  proposal: LLMCandidateProposal,
  dataset: NormalizedDataset,
  metricsBundle: ComputedMetricsBundle,
  index: number
): ValidationOutcome {
  const workMap = new Map(dataset.works.map((w) => [w.id, w]));
  const allEvidences = [...dataset.evidences, ...metricsBundle.evidencesGenerated];
  const evidenceMap = new Map(allEvidences.map((e) => [e.id, e]));
  const metricMap = metricsBundle.metrics;

  // 1. Reject forbidden copy (global percentiles, claiming invented a field, etc.)
  if (
    FORBIDDEN_COPY_REGEX.test(proposal.headline) ||
    FORBIDDEN_COPY_REGEX.test(proposal.conciseBody)
  ) {
    return {
      valid: false,
      rejectionReason: 'Contains unsupported global percentile or field-invention claim.',
    };
  }

  // 2. Verify all referenced work IDs exist (allow year_overview/recap/research_passport to attach fallback works if omitted)
  const validWorkIds = proposal.referencedWorkIds.filter((wid) => workMap.has(wid));
  if (proposal.referencedWorkIds.length === 0) {
    if (
      proposal.kind === 'year_overview' ||
      proposal.kind === 'recap' ||
      proposal.kind === 'research_passport'
    ) {
      const fallbackId = dataset.works.find((w) => w.isResearcherWork)?.id;
      if (fallbackId) proposal.referencedWorkIds.push(fallbackId);
    } else {
      return {
        valid: false,
        rejectionReason: 'Candidate must reference at least one valid workId.',
      };
    }
  } else if (validWorkIds.length !== proposal.referencedWorkIds.length) {
    const unknownWid = proposal.referencedWorkIds.find((wid) => !workMap.has(wid));
    return {
      valid: false,
      rejectionReason: `Invented or unknown workId "${unknownWid}" rejected.`,
    };
  }

  // 3. Verify all referenced evidence IDs exist
  for (const eid of proposal.referencedEvidenceIds) {
    if (!evidenceMap.has(eid)) {
      return {
        valid: false,
        rejectionReason: `Invented or unknown evidenceId "${eid}" rejected.`,
      };
    }
  }

  // 4. Verify all referenced metric IDs exist
  for (const mid of proposal.referencedMetricIds) {
    if (!metricMap.has(mid)) {
      return {
        valid: false,
        rejectionReason: `Invented or unknown metricId "${mid}" rejected.`,
      };
    }
  }

  // 5. Verify exact quote substring if exactQuoteUsed is provided (only enforce strict substring for helped_build/quotation cards or when non-null)
  let exactQuote = proposal.exactQuoteUsed;
  if (exactQuote) {
    const referencedEvs = proposal.referencedEvidenceIds
      .map((id) => evidenceMap.get(id))
      .filter((e): e is NonNullable<typeof e> => Boolean(e));
    const check = verifyExactPassageSubstring(
      exactQuote,
      referencedEvs.length > 0 ? referencedEvs : allEvidences
    );
    if (!check.valid) {
      return {
        valid: false,
        rejectionReason: `Quoted passage "${exactQuote.slice(0, 50)}..." does not match any stored source passage.`,
      };
    }
    if (check.matchedEvidenceId && !proposal.referencedEvidenceIds.includes(check.matchedEvidenceId)) {
      proposal.referencedEvidenceIds.push(check.matchedEvidenceId);
    }
  }

  // 6. Kind-specific grounding rules
  let headline = proposal.headline;
  let eyebrow = proposal.eyebrow;
  let claimType = proposal.claimType;
  let rewrittenToNarrowerClaim = false;

  if (proposal.kind === 'helped_build') {
    // Must have a citation_passage evidence from targetYear whose verbatim text supports adoption/use/extension.
    // Automated S2 intent labels or isInfluential flags alone are never sufficient.
    const passageEvs = proposal.referencedEvidenceIds
      .map((id) => evidenceMap.get(id))
      .filter((e) => e && e.type === 'citation_passage' && e.exactPassage && e.exactPassage.trim().length >= 20);

    if (passageEvs.length === 0) {
      return {
        valid: false,
        rejectionReason:
          '"You helped someone build something" requires a retrieved verbatim citation passage, not just a citation count, intent label, or influential flag.',
      };
    }

    const bestEv = passageEvs[0]!;
    const textIntent = classifyCitationPassageIntent(bestEv.exactPassage);
    const intent =
      textIntent && textIntent !== 'discussed'
        ? textIntent
        : bestEv.intentLabel && bestEv.intentLabel !== 'discussed' && textIntent !== 'discussed'
          ? bestEv.intentLabel
          : textIntent;
    if (!exactQuote) {
      exactQuote = bestEv.exactPassage;
    }

    if (intent !== 'adopted_method' && intent !== 'extends' && intent !== 'uses_dataset_or_code') {
      // Evidence only supports "discussed your work" -> omit or narrow claim
      return {
        valid: false,
        rejectionReason:
          'Retrieved passage only discusses or references the work without demonstrating concrete method/code/dataset adoption (automated intent/influential flags alone do not suffice).',
      };
    }
  }

  if (proposal.kind === 'unexpected_connection') {
    // Require at least two works (researcher work + citing work from targetYear) and a grounded explanation
    const hasCitingWorkInY = proposal.referencedWorkIds.some((id) => {
      const w = workMap.get(id);
      return w && !w.isResearcherWork && w.publicationYear === dataset.targetYear;
    });
    const hasResearcherWork = proposal.referencedWorkIds.some((id) => {
      const w = workMap.get(id);
      return w && w.isResearcherWork;
    });
    if (!hasCitingWorkInY || !hasResearcherWork) {
      return {
        valid: false,
        rejectionReason:
          '"An unexpected connection" must link a researcher work and a qualifying citing work from the target year.',
      };
    }
    if (proposal.referencedEvidenceIds.length === 0) {
      return {
        valid: false,
        rejectionReason: '"An unexpected connection" requires a supporting evidence record.',
      };
    }
  }

  if (proposal.kind === 'three_ideas') {
    const pubInY = dataset.works.filter(
      (w) => w.isResearcherWork && w.publicationYear === dataset.targetYear
    );
    if (pubInY.length < 2) {
      return {
        valid: false,
        rejectionReason:
          'Theme synthesis ("Your year in N ideas") requires at least 2 publications in the selected year.',
      };
    }
    const themes = Array.isArray((proposal.visualData as { themes?: unknown })?.themes)
      ? ((proposal.visualData as { themes: { title?: string; workIds?: string[] }[] }).themes || [])
      : [];
    const validThemes = themes.filter(
      (t) =>
        t &&
        typeof t.title === 'string' &&
        !isGenericDisciplineName(t.title) &&
        Array.isArray(t.workIds) &&
        t.workIds.length > 0 &&
        t.workIds.every((id) => workMap.has(id))
    );
    if (validThemes.length < 2) {
      return {
        valid: false,
        rejectionReason:
          'Each synthesized idea must have a specific conceptual title (not a broad discipline like Computer Science or Medicine) and link to valid supporting publication IDs.',
      };
    }
    // Adapt headline to supported number of ideas if needed
    if (validThemes.length === 2 && /three ideas/i.test(headline)) {
      headline = headline.replace(/three ideas/i, 'two ideas');
      eyebrow = 'YOUR YEAR IN TWO IDEAS';
      rewrittenToNarrowerClaim = true;
    }
  }

  if (proposal.kind === 'breakout' && !metricsBundle.breakoutCandidate) {
    return {
      valid: false,
      rejectionReason: 'Breakout growth card requires a verified year-over-year citation surge.',
    };
  }

  // Bind highlightStat from referenced metric if present (only for layouts that use a single stat box; never let LLM invent numbers)
  let highlightStat: Candidate['highlightStat'] = null;
  if (
    proposal.referencedMetricIds.length > 0 &&
    proposal.suggestedVisual !== 'theme_group' &&
    proposal.suggestedVisual !== 'quotation' &&
    proposal.suggestedVisual !== 'comparison'
  ) {
    const primaryMetric = metricMap.get(proposal.referencedMetricIds[0]);
    if (primaryMetric) {
      highlightStat = {
        value: primaryMetric.formattedValue,
        label: primaryMetric.label,
        sublabel: primaryMetric.unit,
      };
    }
  }

  const evidenceStrength =
    proposal.referencedEvidenceIds.length > 0 && exactQuote
      ? 0.96
      : proposal.referencedEvidenceIds.length > 0
        ? 0.92
        : 0.78;
  const relevanceToYear = 0.94;
  const distinctiveness =
    proposal.kind === 'helped_build' ||
    proposal.kind === 'unexpected_connection' ||
    proposal.kind === 'three_ideas' ||
    proposal.kind === 'open_discovery' ||
    proposal.kind === 'secret_superfan' ||
    proposal.kind === 'unexpected_room' ||
    proposal.kind === 'era_shift' ||
    proposal.kind === 'deep_cut' ||
    proposal.kind === 'linguistic_dna' ||
    proposal.kind === 'reunion' ||
    proposal.kind === 'research_passport'
      ? 0.98
      : 0.9;

  const total = Number(
    (
      proposal.kind === 'open_discovery'
        ? 0.992
        : evidenceStrength * 0.4 + relevanceToYear * 0.3 + distinctiveness * 0.3
    ).toFixed(3)
  );

  const candidate: Candidate = {
    id: `cand_llm_${proposal.kind}_${index}`,
    kind: proposal.kind,
    layout: proposal.suggestedVisual,
    eyebrow,
    headline,
    conciseBody: proposal.conciseBody,
    claimType,
    referencedWorkIds: proposal.referencedWorkIds,
    referencedMetricIds: proposal.referencedMetricIds,
    referencedEvidenceIds: proposal.referencedEvidenceIds,
    exactQuoteUsed: exactQuote,
    highlightStat,
    interactiveQuiz: proposal.interactiveQuiz || null,
    visualData: proposal.visualData || {},
    methodologyNote: proposal.eligibilityRationale,
    eligibility: {
      eligible: true,
      rationale: proposal.eligibilityRationale,
    },
    scores: {
      evidenceStrength,
      relevanceToYear,
      distinctiveness,
      total,
    },
    source: 'llm',
  };

  return {
    valid: true,
    candidate,
    rewrittenToNarrowerClaim,
  };
}
