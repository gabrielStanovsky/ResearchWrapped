/**
 * Institution extraction, normalization, and canonical grouping helpers
 * for the Debug Newsstand shelf layout.
 */

const COUNTRY_QUALIFIER_WORDS = new Set([
  'united states',
  'usa',
  'u.s.a.',
  'u.s.',
  'us',
  'united kingdom',
  'uk',
  'u.k.',
  'israel',
  'canada',
  'germany',
  'france',
  'switzerland',
  'china',
  'japan',
  'south korea',
  'korea',
  'india',
  'australia',
  'netherlands',
  'italy',
  'spain',
  'sweden',
  'norway',
  'denmark',
  'finland',
  'singapore',
  'hong kong',
  'taiwan',
  'brazil',
  'belgium',
  'austria',
  'ireland',
  'poland',
  'portugal',
  'greece',
  'czechia',
  'czech republic',
  'russia',
  'turkey',
  'mexico',
  'new zealand',
  'saudi arabia',
  'united arab emirates',
  'uae',
]);

const TRAILING_COUNTRY_RE =
  /(?:,\s*|\s+)(?:united states(?: of america)?|u\.?s\.?a\.?|united kingdom|u\.?k\.?|israel|canada|germany|france|switzerland|china|japan|south korea|india|australia|netherlands|italy|spain|sweden|singapore|hong kong|taiwan|brazil|belgium|austria|ireland|poland|denmark|finland|norway|new zealand|saudi arabia)$/i;

const ROLE_OR_DEPT_PREFIX_RE =
  /^(?:(?:assistant|associate|full|adjunct|visiting|emeritus|distinguished|research|clinical)\s+)?(?:professor|prof\.?|lecturer|researcher|scientist|fellow|postdoc(?:toral)?(?:\s+fellow|\s+researcher)?|ph\.?d\.?\s*(?:student|candidate)?|m\.?sc\.?\s*student|student|director|chair|head|dean|member|lead|principal\s+(?:scientist|researcher|investigator)|staff\s+(?:research\s+)?scientist|senior\s+(?:research\s+)?(?:scientist|researcher|engineer)|graduate\s+student|faculty\s+member)\b/i;

const GENERIC_SUBUNIT_RE =
  /^(?:the\s+)?(?:department|dept\.?|school|faculty|division|college|group|unit|laboratory|lab|center|centre|program|programme|chair|section|office)\s+(?:of|for|in)\b/i;

const INSTITUTION_CORE_SIGNAL_RE =
  /\b(?:university|universit[éèê]|universität|universidad|universidade|università|institute|instituto|institut|college|technion|polytechnic|polytechnique|école|ecole|hochschule|academy|hospital|clinic|medical center|foundation|laboratory|laboratories|labs|research|google|deepmind|meta|facebook|nvidia|openai|anthropic|microsoft|amazon|apple|ibm|adobe|salesforce|databricks|cohere|mistral|hugging\s*face|ai2|mit|cmu|eth|epfl|inria|cnrs|cern|csiro|riken|kaist|kaust|tsinghua|peking|caltech|stanford|harvard|princeton|yale|columbia|cornell|oxford|cambridge|berkeley|ucla|ucsd|nyu|upenn|weizmann|bar-ilan|hebrew|tel[- ]aviv)\b/i;

const DUAL_AND_BEFORE_RE =
  /\b(?:university|universit[éèê]|universität|institute|technion|college|polytechnic|école|ecole|google|deepmind|meta|facebook|nvidia|openai|anthropic|microsoft|amazon|apple|ibm|ai2|mit|cmu|eth|epfl|stanford|harvard|princeton|yale|columbia|cornell|oxford|cambridge|berkeley|nyu|weizmann|bar-ilan|hebrew|tel[- ]aviv)\b/i;

const DUAL_AND_CONTINUATION_RE =
  /^(?:technology|technologies|science|sciences|engineering|medicine|health|humanities|education|design|development|applied|information|mathematics|arts|letters|social|management|economics|business|law|policy|computing|computation|statistics|informatics|robotics|intelligence|systems|data|media|culture|society|environment|sustainability|innovation)\b/i;

interface CanonicalRule {
  canonical: string;
  monogram?: string;
  patterns: RegExp[];
}

const CANONICAL_INSTITUTION_RULES: CanonicalRule[] = [
  {
    canonical: 'Hebrew University of Jerusalem',
    monogram: 'HUJI',
    patterns: [
      /\bhebrew\s+univ(?:ersity)?(?:\s+of\s+jerusalem)?\b/i,
      /^huji$/i,
    ],
  },
  {
    canonical: 'Allen Institute for AI',
    monogram: 'AI2',
    patterns: [
      /\ballen\s+institute\s+for\s+(?:ai|artificial\s+intelligence)\b/i,
      /^ai2$/i,
    ],
  },
  {
    canonical: 'Technion — Israel Institute of Technology',
    monogram: 'TEC',
    patterns: [
      /\btechnion\b/i,
      /\bisrael\s+institute\s+of\s+technology\b/i,
    ],
  },
  {
    canonical: 'Bar-Ilan University',
    monogram: 'BIU',
    patterns: [/\bbar[-\s]?ilan\s+univ(?:ersity)?\b/i, /^biu$/i],
  },
  {
    canonical: 'Tel Aviv University',
    monogram: 'TAU',
    patterns: [/\btel[-\s]?aviv\s+univ(?:ersity)?\b/i, /^tau$/i],
  },
  {
    canonical: 'Weizmann Institute of Science',
    monogram: 'WIS',
    patterns: [/\bweizmann\s+institute(?:\s+of\s+science)?\b/i],
  },
  {
    canonical: 'Ben-Gurion University',
    monogram: 'BGU',
    patterns: [/\bben[-\s]?gurion\s+univ(?:ersity)?\b/i, /^bgu$/i],
  },
  {
    canonical: 'University of Haifa',
    monogram: 'UH',
    patterns: [/\buniversity\s+of\s+haifa\b/i, /\bhaifa\s+university\b/i],
  },
  {
    canonical: 'Reichman University',
    monogram: 'RU',
    patterns: [/\breichman\s+university\b/i, /\bidc\s+herzliya\b/i],
  },
  {
    canonical: 'University of Washington',
    monogram: 'UW',
    patterns: [/\buniversity\s+of\s+washington\b/i, /^uw(?:\s+seattle)?$/i],
  },
  {
    canonical: 'Stanford University',
    monogram: 'SU',
    patterns: [/\bstanford(?:\s+university)?\b/i],
  },
  {
    canonical: 'MIT',
    monogram: 'MIT',
    patterns: [
      /\bmassachusetts\s+institute\s+of\s+technology\b/i,
      /^mit(?:\s+csail)?$/i,
      /\bcsail\s*,?\s*mit\b/i,
    ],
  },
  {
    canonical: 'Carnegie Mellon University',
    monogram: 'CMU',
    patterns: [/\bcarnegie\s+mellon(?:\s+university)?\b/i, /^cmu$/i],
  },
  {
    canonical: 'UC Berkeley',
    monogram: 'UCB',
    patterns: [
      /\buniversity\s+of\s+california\s*,?\s*berkeley\b/i,
      /\buc\s+berkeley\b/i,
    ],
  },
  {
    canonical: 'UCLA',
    monogram: 'UCLA',
    patterns: [
      /\buniversity\s+of\s+california\s*,?\s*los\s+angeles\b/i,
      /^ucla$/i,
    ],
  },
  {
    canonical: 'UC San Diego',
    monogram: 'UCSD',
    patterns: [
      /\buniversity\s+of\s+california\s*,?\s*san\s+diego\b/i,
      /\buc\s+san\s+diego\b/i,
      /^ucsd$/i,
    ],
  },
  {
    canonical: 'UC San Francisco',
    monogram: 'UCSF',
    patterns: [
      /\buniversity\s+of\s+california\s*,?\s*san\s+francisco\b/i,
      /^ucsf$/i,
    ],
  },
  {
    canonical: 'UT Austin',
    monogram: 'UTA',
    patterns: [
      /\buniversity\s+of\s+texas\s+at\s+austin\b/i,
      /\but\s+austin\b/i,
    ],
  },
  {
    canonical: 'University of Cambridge',
    monogram: 'CAM',
    patterns: [/\buniversity\s+of\s+cambridge\b/i, /\bcambridge\s+university\b/i],
  },
  {
    canonical: 'University of Oxford',
    monogram: 'OXF',
    patterns: [/\buniversity\s+of\s+oxford\b/i, /\boxford\s+university\b/i],
  },
  {
    canonical: 'Harvard University',
    monogram: 'HU',
    patterns: [/\bharvard(?:\s+university|\s+medical\s+school)?\b/i],
  },
  {
    canonical: 'Princeton University',
    monogram: 'PU',
    patterns: [/\bprinceton(?:\s+university)?\b/i],
  },
  {
    canonical: 'Cornell University',
    monogram: 'CU',
    patterns: [/\bcornell(?:\s+university|\s+tech)?\b/i],
  },
  {
    canonical: 'Columbia University',
    monogram: 'COL',
    patterns: [/\bcolumbia\s+university\b/i],
  },
  {
    canonical: 'New York University',
    monogram: 'NYU',
    patterns: [/\bnew\s+york\s+university\b/i, /^nyu$/i],
  },
  {
    canonical: 'University of Pennsylvania',
    monogram: 'PENN',
    patterns: [/\buniversity\s+of\s+pennsylvania\b/i, /^upenn$/i],
  },
  {
    canonical: 'University of Chicago',
    monogram: 'UCHI',
    patterns: [/\buniversity\s+of\s+chicago\b/i, /^uchicago$/i],
  },
  {
    canonical: 'Northwestern University',
    monogram: 'NU',
    patterns: [/\bnorthwestern\s+university\b/i],
  },
  {
    canonical: 'University of Michigan',
    monogram: 'UM',
    patterns: [/\buniversity\s+of\s+michigan\b/i],
  },
  {
    canonical: 'University of Toronto',
    monogram: 'UTOR',
    patterns: [/\buniversity\s+of\s+toronto\b/i],
  },
  {
    canonical: 'ETH Zurich',
    monogram: 'ETH',
    patterns: [
      /\beth\s+z[uü]rich\b/i,
      /\bswiss\s+federal\s+institute\s+of\s+technology(?:\s+z[uü]rich)?\b/i,
    ],
  },
  {
    canonical: 'EPFL',
    monogram: 'EPFL',
    patterns: [
      /^epfl$/i,
      /\b[eé]cole\s+polytechnique\s+f[eé]d[eé]rale\s+de\s+lausanne\b/i,
    ],
  },
  {
    canonical: 'University of Edinburgh',
    monogram: 'EDIN',
    patterns: [/\buniversity\s+of\s+edinburgh\b/i],
  },
  {
    canonical: 'University College London',
    monogram: 'UCL',
    patterns: [/\buniversity\s+college\s+london\b/i, /^ucl$/i],
  },
  {
    canonical: 'Imperial College London',
    monogram: 'ICL',
    patterns: [/\bimperial\s+college(?:\s+london)?\b/i],
  },
  {
    canonical: 'Technical University of Munich',
    monogram: 'TUM',
    patterns: [
      /\btechnical\s+university\s+of\s+munich\b/i,
      /\btechnische\s+universit[äa]t\s+m[üu]nchen\b/i,
      /^tum$/i,
    ],
  },
  {
    canonical: 'Tsinghua University',
    monogram: 'THU',
    patterns: [/\btsinghua\s+university\b/i],
  },
  {
    canonical: 'Peking University',
    monogram: 'PKU',
    patterns: [/\bpeking\s+university\b/i],
  },
  {
    canonical: 'National University of Singapore',
    monogram: 'NUS',
    patterns: [/\bnational\s+university\s+of\s+singapore\b/i, /^nus$/i],
  },
  {
    canonical: 'University of Tokyo',
    monogram: 'UTOK',
    patterns: [/\buniversity\s+of\s+tokyo\b/i],
  },
  {
    canonical: 'Google DeepMind',
    monogram: 'GDM',
    patterns: [/\bgoogle\s+deepmind\b/i, /\bdeepmind\b/i],
  },
  {
    canonical: 'Google',
    monogram: 'GOOG',
    patterns: [/^google(?:\s+research|\s+brain|\s+ai|\s+cloud|\s+inc\.?)?$/i],
  },
  {
    canonical: 'Meta',
    monogram: 'META',
    patterns: [
      /^(?:meta|meta\s+ai|meta\s+platforms|facebook|facebook\s+ai(?:\s+research)?|fair)$/i,
    ],
  },
  {
    canonical: 'Microsoft',
    monogram: 'MSFT',
    patterns: [/^microsoft(?:\s+research(?:\s+\w+)?)?$/i],
  },
  {
    canonical: 'NVIDIA',
    monogram: 'NVDA',
    patterns: [/^nvidia(?:\s+research)?$/i],
  },
  {
    canonical: 'OpenAI',
    monogram: 'OAI',
    patterns: [/^openai$/i],
  },
  {
    canonical: 'Anthropic',
    monogram: 'ANT',
    patterns: [/^anthropic$/i],
  },
  {
    canonical: 'Amazon',
    monogram: 'AMZN',
    patterns: [/^amazon(?:\s+science|\s+web\s+services|\s+aws|\s+ai)?$/i, /^aws(?:\s+ai)?$/i],
  },
  {
    canonical: 'Apple',
    monogram: 'AAPL',
    patterns: [/^apple(?:\s+inc\.?|\s+ml\s+research)?$/i],
  },
  {
    canonical: 'IBM Research',
    monogram: 'IBM',
    patterns: [/^ibm(?:\s+research)?$/i],
  },
  {
    canonical: 'Hugging Face',
    monogram: 'HF',
    patterns: [/\bhugging\s*face\b/i],
  },
];

function stripParentheticalCountry(input: string): string {
  return input
    .replace(/\s*\(([^()]{2,40})\)\s*$/g, (full, inner: string) => {
      const cleaned = inner.trim().toLowerCase();
      if (COUNTRY_QUALIFIER_WORDS.has(cleaned)) return '';
      return full;
    })
    .trim();
}

function splitAffiliationString(raw: string): string[] {
  const normalized = raw
    .replace(/[\r\n]+/g, ' ; ')
    .replace(/\s*[·•|;]\s*/g, ' ; ')
    .replace(/\s+\/\s+/g, ' ; ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!normalized) return [];

  const firstPass = normalized
    .split(/\s*;\s*/)
    .map((s) => s.trim())
    .filter(Boolean);

  const out: string[] = [];
  for (const part of firstPass) {
    // Carefully split "X and Y" ONLY when both sides look like separate institutions
    // (never split "University of Science and Technology" or "Arts and Sciences")
    const andParts = part.split(/\s+(?:and|&)\s+/i);
    if (andParts.length === 2) {
      const left = andParts[0].trim();
      const right = andParts[1].trim();
      if (
        left.length >= 3 &&
        right.length >= 2 &&
        DUAL_AND_BEFORE_RE.test(left) &&
        !DUAL_AND_CONTINUATION_RE.test(right) &&
        (INSTITUTION_CORE_SIGNAL_RE.test(right) || /^[A-Z][A-Za-z0-9.-]{1,18}$/.test(right))
      ) {
        out.push(left, right);
        continue;
      }
    }
    // Also handle compact "Stanford University/NVIDIA" without spaces around '/'
    if (part.includes('/')) {
      const slashParts = part
        .split('/')
        .map((s) => s.trim())
        .filter(Boolean);
      if (
        slashParts.length === 2 &&
        slashParts[0].length >= 3 &&
        slashParts[1].length >= 2 &&
        (INSTITUTION_CORE_SIGNAL_RE.test(slashParts[0]) ||
          INSTITUTION_CORE_SIGNAL_RE.test(slashParts[1]))
      ) {
        out.push(slashParts[0], slashParts[1]);
        continue;
      }
    }
    out.push(part);
  }
  return out;
}

function stripDepartmentAndRoleClauses(segment: string): string {
  let s = segment.trim();
  if (!s) return '';

  // Handle "Professor of X at Y" / "Researcher at Y" / "PhD student at Y"
  const atMatch = s.match(/^(.+?)\s+(?:at|@)\s+(.+)$/i);
  if (
    atMatch &&
    (ROLE_OR_DEPT_PREFIX_RE.test(atMatch[1].trim()) ||
      GENERIC_SUBUNIT_RE.test(atMatch[1].trim())) &&
    atMatch[2].trim().length >= 3
  ) {
    s = atMatch[2].trim();
  }

  // Handle comma-separated "Associate Professor, the School of CS, the Hebrew University of Jerusalem"
  // or "Cambridge University, Center for Human Inspired AI"
  if (s.includes(',')) {
    const clauses = s
      .split(',')
      .map((c) => c.trim())
      .filter(Boolean);

    if (clauses.length >= 2) {
      // Preserve "University of California, Berkeley" style campus commas
      if (/^the\s+university\s+of\s+california|^university\s+of\s+california/i.test(clauses[0])) {
        return `${clauses[0]}, ${clauses[1]}`;
      }

      // Filter out role prefixes, bare country clauses, and generic subunits when a stronger institution clause exists
      const nonCountry = clauses.filter(
        (c) => !COUNTRY_QUALIFIER_WORDS.has(c.toLowerCase().replace(/\.$/, ''))
      );
      const institutionalClauses = nonCountry.filter(
        (c) => !ROLE_OR_DEPT_PREFIX_RE.test(c) && !GENERIC_SUBUNIT_RE.test(c)
      );

      if (institutionalClauses.length === 1) {
        s = institutionalClauses[0];
      } else if (institutionalClauses.length > 1) {
        // Prefer the clause that explicitly names a university/institute/company
        const scored = institutionalClauses
          .map((c, idx) => ({
            c,
            idx,
            score:
              (/\b(?:university|universit[éèê]|universität|technion|college|polytechnic|école|ecole)\b/i.test(
                c
              )
                ? 3
                : 0) +
              (INSTITUTION_CORE_SIGNAL_RE.test(c) ? 2 : 0) +
              (idx === institutionalClauses.length - 1 ? 0.2 : 0),
          }))
          .sort((a, b) => b.score - a.score);
        s = scored[0].c;
      } else if (nonCountry.length > 0) {
        s = nonCountry[nonCountry.length - 1];
      }
    }
  }

  return s.trim();
}

export function canonicalizeInstitutionName(rawSegment: string): string | null {
  if (!rawSegment || typeof rawSegment !== 'string') return null;

  let cleaned = rawSegment
    .replace(/[\u2013\u2014]/g, ' — ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return null;

  cleaned = stripParentheticalCountry(cleaned);
  cleaned = stripDepartmentAndRoleClauses(cleaned);
  cleaned = stripParentheticalCountry(cleaned);

  // Strip leading "The " / trailing punctuation / trailing bare country
  cleaned = cleaned
    .replace(/^the\s+/i, '')
    .replace(TRAILING_COUNTRY_RE, '')
    .replace(/[,\s;:.]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned || cleaned.length < 2) return null;
  if (COUNTRY_QUALIFIER_WORDS.has(cleaned.toLowerCase())) return null;
  if (
    (ROLE_OR_DEPT_PREFIX_RE.test(cleaned) || GENERIC_SUBUNIT_RE.test(cleaned)) &&
    !INSTITUTION_CORE_SIGNAL_RE.test(cleaned)
  ) {
    return null;
  }

  for (const rule of CANONICAL_INSTITUTION_RULES) {
    if (rule.patterns.some((re) => re.test(cleaned))) {
      return rule.canonical;
    }
  }

  // Clean stray spaces around hyphens while keeping em-dash spaced cleanly
  cleaned = cleaned.replace(/\s+—\s+/g, ' — ').replace(/\s*-\s*/g, '-');
  return cleaned;
}

export function normalizeInstitutionKey(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/^the\s+/, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * Extract ordered, deduplicated canonical institutions from a researcher's
 * affiliation string and affiliations array.
 */
export function extractCanonicalInstitutions(
  affiliation: string | null | undefined,
  affiliations?: string[] | null
): { primaryInstitution: string | null; institutions: string[] } {
  const rawSources: string[] = [];
  if (Array.isArray(affiliations)) {
    for (const a of affiliations) {
      if (typeof a === 'string' && a.trim()) rawSources.push(a.trim());
    }
  }
  if (typeof affiliation === 'string' && affiliation.trim()) {
    // If affiliations array was empty, use affiliation first; otherwise append so any extra detail is captured
    if (rawSources.length === 0) {
      rawSources.push(affiliation.trim());
    } else {
      rawSources.push(affiliation.trim());
    }
  }

  const seenKeys = new Set<string>();
  const institutions: string[] = [];

  for (const raw of rawSources) {
    const pieces = splitAffiliationString(raw);
    for (const piece of pieces) {
      const canonical = canonicalizeInstitutionName(piece);
      if (!canonical) continue;
      const key = normalizeInstitutionKey(canonical);
      if (!key || seenKeys.has(key)) continue;
      seenKeys.add(key);
      institutions.push(canonical);
    }
  }

  return {
    primaryInstitution: institutions[0] || null,
    institutions,
  };
}

const GENERIC_FIELDS = new Set([
  'computer science',
  'engineering',
  'science',
  'technology',
  'research',
  'interdisciplinary',
  'general',
  'topic modeling',
]);

const FIELD_CLEANUPS: Array<[RegExp, string]> = [
  [/^natural\s+language\s+processing\s+techniques$/i, 'Natural Language Processing'],
  [/^artificial\s+intel+igence$/i, 'Artificial Intelligence'],
  [/^computational\s+linguistics$/i, 'Computational Linguistics'],
  [/^economics,\s*econometrics\s+and\s+finance$/i, 'Economics'],
  [/^physics\s+and\s+astronomy$/i, 'Physics'],
  [/^biochemistry,\s*genetics\s+and\s+molecular\s+biology$/i, 'Molecular Biology'],
];

/**
 * Pick the most informative primary research field from a researcher's interests list.
 * Prefers specific domains (e.g. "Natural Language Processing", "Neuroscience", "Cancer Biology")
 * over overly broad labels like "Computer Science" when a specific domain is available.
 */
export function pickPrimaryResearchField(interests?: string[] | null): string | null {
  if (!Array.isArray(interests) || interests.length === 0) return null;
  const cleaned = interests
    .map((s) => String(s || '').trim())
    .filter((s) => s.length >= 2 && s.length <= 52);
  if (cleaned.length === 0) return null;

  const specific = cleaned.find((item) => !GENERIC_FIELDS.has(item.toLowerCase()));
  let chosen = specific || cleaned[0];

  for (const [re, replacement] of FIELD_CLEANUPS) {
    if (re.test(chosen)) {
      chosen = replacement;
      break;
    }
  }

  // Title-case all-lowercase or sentence-case short domain strings cleanly
  if (chosen === chosen.toLowerCase() || /^[A-Z][a-z]+(\s+[a-z]+)+$/.test(chosen)) {
    chosen = chosen.replace(/\b([a-z])/g, (_, ch: string) => ch.toUpperCase());
  }
  return chosen;
}
