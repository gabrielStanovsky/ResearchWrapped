import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { escapeCsvCell } from './analytics.ts';
import {
  getConfig,
  hasLiveLLMCredentials,
  hasOpenAlexApiKey,
  hasSemanticScholarApiKey,
  SEMANTIC_SCHOLAR_ATTRIBUTION,
} from './config.ts';
import {
  extractCanonicalInstitutions,
  normalizeInstitutionKey,
  pickPrimaryResearchField,
} from './pipeline/institutions.ts';
import type { Job, Story } from './types.ts';

const NEWSSTAND_META_VERSION = 1;

export interface ShowcaseStorySummary {
  id: string;
  authorId: string;
  name: string;
  affiliation: string | null;
  affiliations: string[];
  primaryInstitution: string | null;
  institutions: string[];
  primaryField: string | null;
  interests: string[];
  year: number;
  yearLabel: string;
  cardCount: number;
  personaBadge: string | null;
  profileUrl: string;
  isBlend: boolean;
  createdAt: string;
  countriesCount: number | null;
  citationLinks: number | null;
  newPublications: number | null;
  coauthorsCount: number | null;
  hIndex: number | null;
  coverHeadline: string | null;
  coverStat: { value: string; label: string } | null;
  llmStatus: string | null;
  hasWarnings: boolean;
  isLegacySource: boolean;
  isDebugFixture: boolean;
  printCount: number;
}

let dbInstance: DatabaseSync | null = null;
let currentDbPath: string | null = null;

export function sanitizeSecrets(input: unknown): unknown {
  if (typeof input === 'string') {
    return input
      .replace(/api_key=[^&\s"']+/gi, 'api_key=[REDACTED]')
      .replace(/key=[^&\s"']+/gi, 'key=[REDACTED]')
      .replace(/x-api-key:\s*[^\s"']+/gi, 'x-api-key: [REDACTED]')
      .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]');
  }
  if (Array.isArray(input)) {
    return input.map(sanitizeSecrets);
  }
  if (input && typeof input === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      if (/api_?key|secret|token|authorization|password/i.test(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = sanitizeSecrets(v);
      }
    }
    return out;
  }
  return input;
}

export function getDb(customPath?: string): DatabaseSync {
  if (dbInstance && (!customPath || currentDbPath === customPath)) {
    return dbInstance;
  }
  const targetPath = customPath || getConfig().sqliteDbPath;
  if (targetPath !== ':memory:') {
    const dir = path.dirname(targetPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }
  const db = new DatabaseSync(targetPath);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS provider_cache (
      cache_key TEXT PRIMARY KEY,
      provider TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      query_year INTEGER,
      pagination_scope TEXT NOT NULL,
      schema_version TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS stories (
      id TEXT PRIMARY KEY,
      cache_fingerprint TEXT NOT NULL,
      scholar_user_id TEXT NOT NULL,
      year INTEGER NOT NULL,
      is_demo INTEGER NOT NULL DEFAULT 0,
      story_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_stories_fingerprint ON stories(cache_fingerprint);
    CREATE INDEX IF NOT EXISTS idx_stories_demo_created ON stories(is_demo, created_at DESC);

    CREATE TABLE IF NOT EXISTS story_newsstand_meta (
      story_id TEXT PRIMARY KEY,
      meta_version INTEGER NOT NULL,
      scholar_user_id TEXT NOT NULL,
      year INTEGER NOT NULL,
      is_demo INTEGER NOT NULL DEFAULT 0,
      is_blend INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      summary_json TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_newsstand_meta_demo_created
      ON story_newsstand_meta(is_demo, created_at DESC);

    CREATE TABLE IF NOT EXISTS jobs (
      id TEXT PRIMARY KEY,
      scholar_user_id TEXT NOT NULL,
      year INTEGER NOT NULL,
      state TEXT NOT NULL,
      stage TEXT NOT NULL,
      cancelled INTEGER NOT NULL DEFAULT 0,
      story_id TEXT,
      job_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS usage_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      created_at TEXT NOT NULL,
      event_type TEXT NOT NULL,
      visitor_id TEXT,
      source TEXT,
      referrer_url TEXT,
      author_id TEXT,
      author_name TEXT,
      query_text TEXT,
      input_kind TEXT,
      is_demo INTEGER NOT NULL DEFAULT 0,
      job_id TEXT,
      story_id TEXT,
      status TEXT,
      error_code TEXT,
      error_message TEXT,
      duration_ms INTEGER,
      cache_hit INTEGER,
      llm_status TEXT,
      meta_json TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_usage_events_created_at ON usage_events(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_usage_events_type_created ON usage_events(event_type, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_usage_events_story_id ON usage_events(story_id);
    CREATE INDEX IF NOT EXISTS idx_usage_events_visitor ON usage_events(visitor_id);
  `);
  dbInstance = db;
  currentDbPath = targetPath;
  return db;
}

export function resetDbForTests(customPath = ':memory:'): DatabaseSync {
  if (dbInstance) {
    try {
      dbInstance.close();
    } catch {
      // ignore
    }
    dbInstance = null;
    currentDbPath = null;
  }
  return getDb(customPath);
}

export function makeProviderCacheKey(params: {
  provider: string;
  entityId: string;
  queryYear?: number | null;
  paginationScope: string;
  schemaVersion?: string;
}): string {
  const sv = params.schemaVersion || getConfig().schemaVersion;
  const yr = params.queryYear ?? 'all';
  return `${params.provider}::${params.entityId}::${yr}::${params.paginationScope}::v${sv}`;
}

export function getCachedProviderResponse<T>(params: {
  provider: string;
  entityId: string;
  queryYear?: number | null;
  paginationScope: string;
  schemaVersion?: string;
}): { payload: T; createdAt: string } | null {
  const db = getDb();
  const key = makeProviderCacheKey(params);
  const stmt = db.prepare('SELECT payload_json, created_at FROM provider_cache WHERE cache_key = ?');
  const row = stmt.get(key) as { payload_json: string; created_at: string } | undefined;
  if (!row) return null;
  try {
    return {
      payload: JSON.parse(row.payload_json) as T,
      createdAt: row.created_at,
    };
  } catch {
    return null;
  }
}

export function setCachedProviderResponse(params: {
  provider: string;
  entityId: string;
  queryYear?: number | null;
  paginationScope: string;
  schemaVersion?: string;
  payload: unknown;
}): void {
  const db = getDb();
  const sv = params.schemaVersion || getConfig().schemaVersion;
  const key = makeProviderCacheKey({ ...params, schemaVersion: sv });
  const sanitized = sanitizeSecrets(params.payload);
  const now = new Date().toISOString();
  const stmt = db.prepare(`
    INSERT INTO provider_cache (
      cache_key, provider, entity_id, query_year, pagination_scope, schema_version, payload_json, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(cache_key) DO UPDATE SET
      payload_json = excluded.payload_json,
      created_at = excluded.created_at
  `);
  stmt.run(
    key,
    params.provider,
    params.entityId,
    params.queryYear ?? null,
    params.paginationScope,
    sv,
    JSON.stringify(sanitized),
    now
  );
}

function normalizeAndLabelStoredStory(rawStory: Story): Story {
  const isLegacyGoogleScholar =
    !rawStory.primaryProvider ||
    rawStory.primaryProvider === 'google_scholar' ||
    (Array.isArray(rawStory.dataSources) &&
      rawStory.dataSources.some((d) => /google scholar/i.test(d.provider)));

  if (isLegacyGoogleScholar && !rawStory.isDemo) {
    rawStory.primaryProvider = 'google_scholar';
    rawStory.isLegacySource = true;
    rawStory.legacySourceLabel = 'Historical Story (Original Source: Google Scholar)';
  }
  if (!rawStory.attribution) {
    rawStory.attribution = isLegacyGoogleScholar
      ? {
          providerName: 'Google Scholar (Historical Record)',
          providerUrl: 'https://scholar.google.com',
          notice: 'Retained historical story originally retrieved from Google Scholar.',
        }
      : SEMANTIC_SCHOLAR_ATTRIBUTION;
  }
  return rawStory;
}

function toFiniteNumber(val: unknown): number | null {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  return null;
}

export function buildShowcaseStorySummary(story: Story, printCount = 1): ShowcaseStorySummary {
  const normalized = normalizeAndLabelStoredStory(story);
  const authorId =
    normalized.researcher.semanticScholarAuthorId ||
    normalized.researcher.scholarUserId ||
    'unknown';
  const rawAffiliations = Array.isArray(normalized.researcher.affiliations)
    ? normalized.researcher.affiliations.filter((a): a is string => typeof a === 'string' && Boolean(a.trim()))
    : [];
  const { primaryInstitution, institutions } = extractCanonicalInstitutions(
    normalized.researcher.affiliation,
    rawAffiliations
  );
  const interests = Array.isArray(normalized.researcher.interests)
    ? normalized.researcher.interests
        .map((s) => String(s || '').trim())
        .filter(Boolean)
        .slice(0, 5)
    : [];
  const primaryField = pickPrimaryResearchField(interests);

  const cards = Array.isArray(normalized.cards) ? normalized.cards : [];
  const coverCard = cards.find((c) => c.kind === 'year_overview') || cards[0] || null;
  const globeCard = cards.find((c) => c.kind === 'research_passport') || null;
  const personaCard = cards.find(
    (c) => c.kind === 'open_discovery' || c.kind === 'title_personality' || c.kind === 'blend_intro'
  );
  const badge =
    (personaCard?.visualData?.personaBadge as string) ||
    (personaCard?.visualData?.duoName as string) ||
    (personaCard?.visualData?.patternName as string) ||
    null;

  const globeVd = (globeCard?.visualData || {}) as Record<string, unknown>;
  const coverVd = (coverCard?.visualData || {}) as Record<string, unknown>;
  const countriesCount =
    toFiniteNumber(globeVd.totalCountries) ??
    toFiniteNumber(coverVd.countriesCount) ??
    (Array.isArray(globeVd.countries) ? globeVd.countries.length : null);

  const coverStat =
    coverCard?.highlightStat && coverCard.highlightStat.value
      ? {
          value: String(coverCard.highlightStat.value),
          label: String(coverCard.highlightStat.label || ''),
        }
      : null;

  return {
    id: normalized.id,
    authorId,
    name: normalized.researcher.name || 'Researcher',
    affiliation: normalized.researcher.affiliation || null,
    affiliations: rawAffiliations,
    primaryInstitution,
    institutions,
    primaryField,
    interests,
    year: normalized.year,
    yearLabel: normalized.yearLabel,
    cardCount: cards.length,
    personaBadge: badge,
    profileUrl: normalized.researcher.canonicalUrl || normalized.researcher.submittedUrl || '',
    isBlend: Boolean(normalized.isBlend),
    createdAt: normalized.createdAt,
    countriesCount,
    citationLinks: toFiniteNumber(coverVd.citationLinks),
    newPublications: toFiniteNumber(coverVd.newPublications),
    coauthorsCount: toFiniteNumber(coverVd.coauthorsCount),
    hIndex: toFiniteNumber(normalized.researcher.hIndex),
    coverHeadline: coverCard?.headline ? String(coverCard.headline).trim().slice(0, 180) : null,
    coverStat,
    llmStatus: normalized.generationVersions?.llmStatus || null,
    hasWarnings: Boolean(
      normalized.coverage?.paginationTruncated || (normalized.coverage?.warnings?.length || 0) > 0
    ),
    isLegacySource: Boolean(
      normalized.isLegacySource || normalized.primaryProvider === 'google_scholar'
    ),
    isDebugFixture: false,
    printCount: Math.max(1, printCount),
  };
}

function upsertStoryNewsstandMeta(db: DatabaseSync, summary: ShowcaseStorySummary, isDemo: boolean): void {
  const stmt = db.prepare(`
    INSERT INTO story_newsstand_meta (
      story_id, meta_version, scholar_user_id, year, is_demo, is_blend, created_at, summary_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(story_id) DO UPDATE SET
      meta_version = excluded.meta_version,
      scholar_user_id = excluded.scholar_user_id,
      year = excluded.year,
      is_demo = excluded.is_demo,
      is_blend = excluded.is_blend,
      created_at = excluded.created_at,
      summary_json = excluded.summary_json
  `);
  stmt.run(
    summary.id,
    NEWSSTAND_META_VERSION,
    summary.authorId,
    summary.year,
    isDemo ? 1 : 0,
    summary.isBlend ? 1 : 0,
    summary.createdAt,
    JSON.stringify(summary)
  );
}

export function saveStory(story: Story, cacheFingerprint: string): void {
  const db = getDb();
  const authorId =
    story.researcher.semanticScholarAuthorId || story.researcher.scholarUserId || 'unknown';
  const stmt = db.prepare(`
    INSERT INTO stories (id, cache_fingerprint, scholar_user_id, year, is_demo, story_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      cache_fingerprint = excluded.cache_fingerprint,
      story_json = excluded.story_json
  `);
  stmt.run(
    story.id,
    cacheFingerprint,
    authorId,
    story.year,
    story.isDemo ? 1 : 0,
    JSON.stringify(story),
    story.createdAt
  );
  try {
    const summary = buildShowcaseStorySummary(story, 1);
    upsertStoryNewsstandMeta(db, summary, Boolean(story.isDemo));
  } catch {
    // Non-fatal: listShowcaseStories will lazily backfill if needed
  }
}

export function getStoryById(id: string): Story | null {
  const db = getDb();
  const stmt = db.prepare('SELECT story_json FROM stories WHERE id = ?');
  const row = stmt.get(id) as { story_json: string } | undefined;
  if (!row) return null;
  try {
    const parsed = JSON.parse(row.story_json) as Story;
    return normalizeAndLabelStoredStory(parsed);
  } catch {
    return null;
  }
}

export function getStoryByFingerprint(fingerprint: string): Story | null {
  const db = getDb();
  const stmt = db.prepare(
    'SELECT story_json FROM stories WHERE cache_fingerprint = ? ORDER BY created_at DESC LIMIT 1'
  );
  const row = stmt.get(fingerprint) as { story_json: string } | undefined;
  if (!row) return null;
  try {
    const parsed = JSON.parse(row.story_json) as Story;
    return normalizeAndLabelStoredStory(parsed);
  } catch {
    return null;
  }
}

export function saveJob(job: Job): void {
  const db = getDb();
  job.updatedAt = new Date().toISOString();
  const stmt = db.prepare(`
    INSERT INTO jobs (id, scholar_user_id, year, state, stage, cancelled, story_id, job_json, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      state = excluded.state,
      stage = excluded.stage,
      cancelled = excluded.cancelled,
      story_id = excluded.story_id,
      job_json = excluded.job_json,
      updated_at = excluded.updated_at
  `);
  stmt.run(
    job.id,
    job.authorId,
    job.year,
    job.state,
    job.stage,
    job.cancelled ? 1 : 0,
    job.storyId,
    JSON.stringify(job),
    job.createdAt,
    job.updatedAt
  );
}

export function getJobById(id: string): Job | null {
  const db = getDb();
  const stmt = db.prepare('SELECT job_json FROM jobs WHERE id = ?');
  const row = stmt.get(id) as { job_json: string } | undefined;
  if (!row) return null;
  try {
    return JSON.parse(row.job_json) as Job;
  } catch {
    return null;
  }
}

export function isJobCancelled(id: string): boolean {
  const db = getDb();
  const stmt = db.prepare('SELECT cancelled FROM jobs WHERE id = ?');
  const row = stmt.get(id) as { cancelled: number } | undefined;
  return Boolean(row && row.cancelled === 1);
}

function extractShardIds(authorId: string): string[] {
  if (!authorId || authorId === 'unknown') return [];
  return authorId
    .split('+')
    .map((s) => s.trim())
    .filter((s) => Boolean(s) && s !== 'unknown');
}

function isLegacyAuthorId(authorId: string): boolean {
  return !authorId || authorId === 'unknown' || authorId.startsWith('gs:');
}

function shareInstitutionOrMissing(a: ShowcaseStorySummary, b: ShowcaseStorySummary): boolean {
  if (a.institutions.length === 0 || b.institutions.length === 0) return true;
  const setA = new Set(a.institutions.map(normalizeInstitutionKey));
  return b.institutions.some((inst) => setA.has(normalizeInstitutionKey(inst)));
}

export function listShowcaseStories(limit?: number): ShowcaseStorySummary[] {
  const db = getDb();
  // Lightweight metadata-only scan (avoids reading multi-MB story_json overflow pages)
  const metaRows = db
    .prepare(
      'SELECT id, scholar_user_id, year, created_at FROM stories WHERE is_demo = 0 ORDER BY created_at DESC'
    )
    .all() as Array<{ id: string; scholar_user_id: string; year: number; created_at: string }>;

  if (metaRows.length === 0) return [];

  // Keep the newest story per (scholar_user_id, year) and tally total prints
  const latestByUidYear = new Map<
    string,
    { id: string; scholar_user_id: string; year: number; created_at: string; printCount: number }
  >();
  const orderedCandidates: Array<{
    id: string;
    scholar_user_id: string;
    year: number;
    created_at: string;
    printCount: number;
  }> = [];

  for (const row of metaRows) {
    const uidKey = `${row.scholar_user_id}::${row.year}`;
    const existing = latestByUidYear.get(uidKey);
    if (existing) {
      existing.printCount += 1;
    } else {
      const entry = { ...row, printCount: 1 };
      latestByUidYear.set(uidKey, entry);
      orderedCandidates.push(entry);
    }
  }

  // Load pre-computed lightweight newsstand summaries from cache table
  const cachedMap = new Map<string, ShowcaseStorySummary>();
  const cachedRows = db
    .prepare(
      'SELECT story_id, summary_json FROM story_newsstand_meta WHERE is_demo = 0 AND meta_version = ?'
    )
    .all(NEWSSTAND_META_VERSION) as Array<{ story_id: string; summary_json: string }>;

  for (const r of cachedRows) {
    try {
      cachedMap.set(r.story_id, JSON.parse(r.summary_json) as ShowcaseStorySummary);
    } catch {
      // will lazily backfill below
    }
  }

  // Lazily backfill any candidate story missing from story_newsstand_meta
  const missingIds = orderedCandidates.filter((c) => !cachedMap.has(c.id));
  if (missingIds.length > 0) {
    const selectStoryStmt = db.prepare('SELECT story_json FROM stories WHERE id = ?');
    let inTx = false;
    try {
      db.exec('BEGIN');
      inTx = true;
    } catch {
      inTx = false;
    }
    try {
      for (const cand of missingIds) {
        const row = selectStoryStmt.get(cand.id) as { story_json: string } | undefined;
        if (!row) continue;
        try {
          const parsed = JSON.parse(row.story_json) as Story;
          const summary = buildShowcaseStorySummary(parsed, cand.printCount);
          upsertStoryNewsstandMeta(db, summary, false);
          cachedMap.set(cand.id, summary);
        } catch {
          // skip corrupt JSON
        }
      }
      if (inTx) db.exec('COMMIT');
    } catch {
      if (inTx) {
        try {
          db.exec('ROLLBACK');
        } catch {
          // ignore
        }
      }
    }
  }

  // Deduplicate across merged S2 shards, renamed stubs (e.g. G. Lior -> Gili Lior), and legacy gs: stories
  // while preserving genuine same-name homonyms with distinct S2 IDs and distinct institutions.
  const seenShardToIndex = new Map<string, number>();
  const seenNameToIndices = new Map<string, number[]>();
  const out: ShowcaseStorySummary[] = [];
  const effectiveLimit =
    typeof limit === 'number' && Number.isFinite(limit) && limit > 0 ? limit : Infinity;

  for (const cand of orderedCandidates) {
    const cached = cachedMap.get(cand.id);
    if (!cached || cached.isBlend) continue;
    const summary: ShowcaseStorySummary = {
      ...cached,
      printCount: cand.printCount,
    };

    const shards = extractShardIds(summary.authorId);
    let duplicateIdx: number | undefined;
    for (const shard of shards) {
      const idx = seenShardToIndex.get(`${shard}::${summary.year}`);
      if (idx !== undefined) {
        duplicateIdx = idx;
        break;
      }
    }

    const nameKey = `${summary.name.trim().toLowerCase()}::${summary.year}`;
    if (duplicateIdx === undefined) {
      const priorIndices = seenNameToIndices.get(nameKey);
      if (priorIndices) {
        for (const idx of priorIndices) {
          const existing = out[idx];
          if (
            isLegacyAuthorId(summary.authorId) ||
            isLegacyAuthorId(existing.authorId) ||
            shareInstitutionOrMissing(existing, summary)
          ) {
            duplicateIdx = idx;
            break;
          }
        }
      }
    }

    if (duplicateIdx !== undefined) {
      out[duplicateIdx].printCount += summary.printCount;
      // Also backfill affiliation onto newer record if newer lacked it and older had it
      if (!out[duplicateIdx].primaryInstitution && summary.primaryInstitution) {
        out[duplicateIdx].primaryInstitution = summary.primaryInstitution;
        out[duplicateIdx].institutions = summary.institutions;
        if (!out[duplicateIdx].affiliation && summary.affiliation) {
          out[duplicateIdx].affiliation = summary.affiliation;
        }
      }
      continue;
    }

    const newIndex = out.length;
    out.push(summary);
    for (const shard of shards) {
      seenShardToIndex.set(`${shard}::${summary.year}`, newIndex);
    }
    const existingList = seenNameToIndices.get(nameKey);
    if (existingList) {
      existingList.push(newIndex);
    } else {
      seenNameToIndices.set(nameKey, [newIndex]);
    }
  }

  return effectiveLimit < out.length ? out.slice(0, effectiveLimit) : out;
}

// ============================================================================
// USAGE TRACKING & PRIVATE ADMIN DASHBOARD QUERIES
// ============================================================================

export type UsageEventType =
  | 'page_visit'
  | 'author_search'
  | 'issue_create'
  | 'issue_complete'
  | 'issue_failed'
  | 'issue_cancelled'
  | 'issue_retry'
  | 'issue_open'
  | 'page_flip'
  | 'details_flip'
  | 'save_png'
  | 'share_click'
  | 'wordle_finish'
  | 'crossword_finish'
  | 'quiz_answer';

export interface NewUsageEvent {
  eventType: UsageEventType;
  visitorId?: string | null;
  source?: string | null;
  referrerUrl?: string | null;
  authorId?: string | null;
  authorName?: string | null;
  queryText?: string | null;
  inputKind?: string | null;
  isDemo?: boolean;
  jobId?: string | null;
  storyId?: string | null;
  status?: string | null;
  errorCode?: string | null;
  errorMessage?: string | null;
  durationMs?: number | null;
  cacheHit?: boolean | null;
  llmStatus?: string | null;
  meta?: Record<string, unknown> | null;
  createdAt?: string;
}

export interface UsageEventRecord {
  id: number;
  createdAt: string;
  eventType: UsageEventType;
  visitorId: string | null;
  source: string | null;
  referrerUrl: string | null;
  authorId: string | null;
  authorName: string | null;
  queryText: string | null;
  inputKind: string | null;
  isDemo: boolean;
  jobId: string | null;
  storyId: string | null;
  status: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  durationMs: number | null;
  cacheHit: boolean | null;
  llmStatus: string | null;
  meta: Record<string, unknown> | null;
}

function clampStr(v: unknown, maxLen = 280): string | null {
  if (v === null || v === undefined) return null;
  const s = String(sanitizeSecrets(String(v))).trim();
  if (!s) return null;
  return s.length > maxLen ? `${s.slice(0, maxLen - 1)}…` : s;
}

export function recordUsageEvent(ev: NewUsageEvent): void {
  try {
    const db = getDb();
    const now = ev.createdAt || new Date().toISOString();
    const metaStr = ev.meta ? JSON.stringify(sanitizeSecrets(ev.meta)) : null;
    const stmt = db.prepare(`
      INSERT INTO usage_events (
        created_at, event_type, visitor_id, source, referrer_url,
        author_id, author_name, query_text, input_kind, is_demo,
        job_id, story_id, status, error_code, error_message,
        duration_ms, cache_hit, llm_status, meta_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    stmt.run(
      now,
      ev.eventType,
      clampStr(ev.visitorId, 40),
      clampStr(ev.source, 80),
      clampStr(ev.referrerUrl, 240),
      clampStr(ev.authorId, 120),
      clampStr(ev.authorName, 160),
      clampStr(ev.queryText, 240),
      clampStr(ev.inputKind, 40),
      ev.isDemo ? 1 : 0,
      clampStr(ev.jobId, 80),
      clampStr(ev.storyId, 120),
      clampStr(ev.status, 40),
      clampStr(ev.errorCode, 80),
      clampStr(ev.errorMessage, 300),
      typeof ev.durationMs === 'number' && Number.isFinite(ev.durationMs)
        ? Math.max(0, Math.round(ev.durationMs))
        : null,
      typeof ev.cacheHit === 'boolean' ? (ev.cacheHit ? 1 : 0) : null,
      clampStr(ev.llmStatus, 60),
      metaStr
    );
  } catch {
    // Analytics must never interrupt user-facing requests
  }
}

export type AdminRange = '24h' | '7d' | '30d' | 'all';

function getRangeCutoffIso(range: AdminRange): string | null {
  const now = Date.now();
  if (range === '24h') return new Date(now - 24 * 60 * 60 * 1000).toISOString();
  if (range === '7d') return new Date(now - 7 * 24 * 60 * 60 * 1000).toISOString();
  if (range === '30d') return new Date(now - 30 * 24 * 60 * 60 * 1000).toISOString();
  return null;
}

function median(nums: number[]): number | null {
  if (nums.length === 0) return null;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid];
  return Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

function mapEventRow(row: Record<string, unknown>): UsageEventRecord {
  let meta: Record<string, unknown> | null = null;
  if (typeof row.meta_json === 'string' && row.meta_json) {
    try {
      meta = JSON.parse(row.meta_json) as Record<string, unknown>;
    } catch {
      meta = null;
    }
  }
  return {
    id: Number(row.id),
    createdAt: String(row.created_at),
    eventType: String(row.event_type) as UsageEventType,
    visitorId: row.visitor_id ? String(row.visitor_id) : null,
    source: row.source ? String(row.source) : null,
    referrerUrl: row.referrer_url ? String(row.referrer_url) : null,
    authorId: row.author_id ? String(row.author_id) : null,
    authorName: row.author_name ? String(row.author_name) : null,
    queryText: row.query_text ? String(row.query_text) : null,
    inputKind: row.input_kind ? String(row.input_kind) : null,
    isDemo: Number(row.is_demo) === 1,
    jobId: row.job_id ? String(row.job_id) : null,
    storyId: row.story_id ? String(row.story_id) : null,
    status: row.status ? String(row.status) : null,
    errorCode: row.error_code ? String(row.error_code) : null,
    errorMessage: row.error_message ? String(row.error_message) : null,
    durationMs: row.duration_ms === null || row.duration_ms === undefined ? null : Number(row.duration_ms),
    cacheHit:
      row.cache_hit === null || row.cache_hit === undefined ? null : Number(row.cache_hit) === 1,
    llmStatus: row.llm_status ? String(row.llm_status) : null,
    meta,
  };
}

function getDatabaseFileSizeBytes(): number {
  if (!currentDbPath || currentDbPath === ':memory:') return 0;
  let total = 0;
  for (const suffix of ['', '-wal', '-shm']) {
    try {
      const p = `${currentDbPath}${suffix}`;
      if (fs.existsSync(p)) total += fs.statSync(p).size;
    } catch {
      // ignore
    }
  }
  return total;
}

export function getAdminSummary(options?: {
  range?: AdminRange;
  includeDemos?: boolean;
}) {
  const db = getDb();
  const cfg = getConfig();
  const range: AdminRange = options?.range || '7d';
  const includeDemos = Boolean(options?.includeDemos);
  const cutoffIso = getRangeCutoffIso(range);

  const clauses: string[] = [];
  const params: Array<string | number> = [];
  if (cutoffIso) {
    clauses.push('created_at >= ?');
    params.push(cutoffIso);
  }
  if (!includeDemos) {
    clauses.push('is_demo = 0');
  }
  const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';

  const rows = db
    .prepare(`SELECT * FROM usage_events ${whereSql} ORDER BY created_at DESC`)
    .all(...params) as Array<Record<string, unknown>>;

  const events = rows.map(mapEventRow);

  const visitors = new Set<string>();
  const researchers = new Set<string>();
  const completionDurations: number[] = [];
  const freshDurations: number[] = [];
  const crosswordTimes: number[] = [];

  let pageVisits = 0;
  let searches = 0;
  let issuesStarted = 0;
  let issuesCompleted = 0;
  let issuesFailed = 0;
  let issuesCancelled = 0;
  let sharedOpens = 0;
  let cacheHits = 0;
  let freshBuilds = 0;
  let llmLiveCount = 0;
  let llmFallbackCount = 0;
  let rateLimitHits = 0;
  let issuesPartialRateLimited = 0;
  let rateLimitFailedIssues = 0;
  let rateLimitSearches = 0;
  let rateLimitVisitorCap = 0;
  let openAlexUsedCount = 0;
  let openAlexFallbackCount = 0;

  // Option B in-magazine engagement
  let shareClicks = 0;
  let pngSaves = 0;
  let detailsFlips = 0;
  let wordleWins = 0;
  let wordleLosses = 0;
  let crosswordSolves = 0;
  let quizRight = 0;
  let quizWrong = 0;

  // Track furthest page reached per (visitor, story) session
  const maxPageBySession = new Map<string, { maxPage: number; totalPages: number }>();

  const sourceCounts = new Map<string, number>();
  const inputKindCounts = new Map<string, number>();
  const researcherCounts = new Map<
    string,
    { authorId: string; authorName: string; count: number; latestStoryId: string | null; latestAt: string }
  >();
  const errorCounts = new Map<
    string,
    { code: string; sampleMessage: string; count: number; latestAt: string; severity: 'error' | 'warning' }
  >();
  const recordProblem = (
    key: string,
    sampleMessage: string,
    createdAt: string,
    severity: 'error' | 'warning' = 'error'
  ) => {
    const existing = errorCounts.get(key);
    if (existing) {
      existing.count += 1;
    } else {
      errorCounts.set(key, {
        code: key,
        sampleMessage,
        count: 1,
        latestAt: createdAt,
        severity,
      });
    }
  };
  const dayBuckets = new Map<
    string,
    { date: string; visits: number; issues: number; opens: number; failures: number }
  >();

  const ensureDayBucket = (iso: string) => {
    const day = iso.slice(0, 10);
    let b = dayBuckets.get(day);
    if (!b) {
      b = { date: day, visits: 0, issues: 0, opens: 0, failures: 0 };
      dayBuckets.set(day, b);
    }
    return b;
  };

  for (const ev of events) {
    if (ev.visitorId) visitors.add(ev.visitorId);
    const bucket = ensureDayBucket(ev.createdAt);

    if (ev.errorCode === 'RATE_LIMITED') {
      rateLimitHits += 1;
    }

    if (ev.eventType === 'page_visit') {
      pageVisits += 1;
      bucket.visits += 1;
      const src = ev.source || 'Direct';
      sourceCounts.set(src, (sourceCounts.get(src) || 0) + 1);
    } else if (ev.eventType === 'author_search') {
      searches += 1;
      if (ev.errorCode === 'RATE_LIMITED') {
        rateLimitSearches += 1;
      }
      if (ev.status === 'error' && ev.errorCode) {
        recordProblem(
          `SEARCH_${ev.errorCode}`,
          ev.errorMessage || `Author search error (${ev.errorCode})`,
          ev.createdAt,
          'error'
        );
      }
    } else if (ev.eventType === 'issue_create') {
      issuesStarted += 1;
      bucket.issues += 1;
      const kind = ev.inputKind || 'semantic_scholar';
      inputKindCounts.set(kind, (inputKindCounts.get(kind) || 0) + 1);
      if (ev.errorCode === 'RATE_LIMITED') {
        rateLimitVisitorCap += 1;
      }
      if (ev.status === 'error' && ev.errorCode) {
        recordProblem(ev.errorCode, ev.errorMessage || ev.errorCode, ev.createdAt, 'error');
      }
    } else if (ev.eventType === 'issue_complete') {
      issuesCompleted += 1;
      const isPartialRateLimit =
        ev.errorCode === 'RATE_LIMITED' || ev.meta?.rateLimitTruncated === true;
      if (isPartialRateLimit) {
        issuesPartialRateLimited += 1;
        recordProblem(
          'RATE_LIMITED_PARTIAL',
          ev.errorMessage ||
            'Semantic Scholar HTTP 429 during citation lookup — issue printed with partial citations.',
          ev.createdAt,
          'warning'
        );
      }
      const citSrc = typeof ev.meta?.citationSource === 'string' ? ev.meta.citationSource : null;
      if (citSrc === 'openalex') {
        openAlexUsedCount += 1;
      } else if (citSrc === 'semantic_scholar_fallback' || citSrc === 'openalex_empty_then_s2') {
        openAlexFallbackCount += 1;
      }
      if (typeof ev.durationMs === 'number') {
        completionDurations.push(ev.durationMs);
        if (ev.cacheHit === false) freshDurations.push(ev.durationMs);
      }
      if (ev.cacheHit === true) cacheHits += 1;
      else if (ev.cacheHit === false) freshBuilds += 1;

      if (ev.llmStatus === 'validated') llmLiveCount += 1;
      else if (ev.llmStatus === 'fallback_deterministic') llmFallbackCount += 1;

      const rKey = (ev.authorName || ev.authorId || '').trim().toLowerCase();
      if (rKey) {
        researchers.add(rKey);
        const existing = researcherCounts.get(rKey);
        if (existing) {
          existing.count += 1;
          if (!existing.latestStoryId && ev.storyId) existing.latestStoryId = ev.storyId;
        } else {
          researcherCounts.set(rKey, {
            authorId: ev.authorId || '',
            authorName: ev.authorName || ev.authorId || 'Unknown',
            count: 1,
            latestStoryId: ev.storyId,
            latestAt: ev.createdAt,
          });
        }
      }
    } else if (ev.eventType === 'issue_failed') {
      issuesFailed += 1;
      bucket.failures += 1;
      if (ev.errorCode === 'RATE_LIMITED') {
        rateLimitFailedIssues += 1;
      }
      const key = ev.errorCode || 'PIPELINE_ERROR';
      recordProblem(key, ev.errorMessage || key, ev.createdAt, 'error');
    } else if (ev.eventType === 'issue_cancelled') {
      issuesCancelled += 1;
    } else if (ev.eventType === 'issue_open') {
      sharedOpens += 1;
      bucket.opens += 1;
      // If someone arrived straight on a shared link without hitting landing, count source if not already counted via page_visit
      if (ev.meta?.via === 'shared_link' && ev.source) {
        sourceCounts.set(ev.source, (sourceCounts.get(ev.source) || 0) + 1);
      }
    } else if (ev.eventType === 'share_click') {
      shareClicks += 1;
    } else if (ev.eventType === 'save_png') {
      pngSaves += 1;
    } else if (ev.eventType === 'details_flip') {
      detailsFlips += 1;
    } else if (ev.eventType === 'wordle_finish') {
      if (ev.status === 'won') wordleWins += 1;
      else wordleLosses += 1;
    } else if (ev.eventType === 'crossword_finish') {
      crosswordSolves += 1;
      const sec = Number(ev.meta?.elapsedSec);
      if (Number.isFinite(sec) && sec > 0) crosswordTimes.push(sec);
    } else if (ev.eventType === 'quiz_answer') {
      if (ev.status === 'correct') quizRight += 1;
      else quizWrong += 1;
    } else if (ev.eventType === 'page_flip') {
      const pageNum = Number(ev.meta?.pageNumber || 0);
      const totalPages = Number(ev.meta?.totalPages || 0);
      if (pageNum > 0 && ev.storyId) {
        const sKey = `${ev.visitorId || 'anon'}::${ev.storyId}`;
        const cur = maxPageBySession.get(sKey);
        if (!cur || pageNum > cur.maxPage) {
          maxPageBySession.set(sKey, { maxPage: pageNum, totalPages: Math.max(totalPages, cur?.totalPages || 0) });
        }
      }
    }
  }

  // Also fill daily series days cleanly for 7d / 30d ranges
  const dailySeries: Array<{ date: string; visits: number; issues: number; opens: number; failures: number }> = [];
  if (range === '7d' || range === '30d') {
    const days = range === '7d' ? 7 : 30;
    const today = new Date();
    for (let i = days - 1; i >= 0; i--) {
      const d = new Date(today.getTime() - i * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
      dailySeries.push(dayBuckets.get(d) || { date: d, visits: 0, issues: 0, opens: 0, failures: 0 });
    }
  } else {
    dailySeries.push(...[...dayBuckets.values()].sort((a, b) => a.date.localeCompare(b.date)));
  }

  const completedOrFailed = issuesCompleted + issuesFailed;
  const successRatePct =
    completedOrFailed > 0 ? Math.round((issuesCompleted / completedOrFailed) * 100) : null;

  const sessionReaches = [...maxPageBySession.values()];
  const avgMaxPageReached =
    sessionReaches.length > 0
      ? Number(
          (
            sessionReaches.reduce((acc, s) => acc + s.maxPage, 0) / sessionReaches.length
          ).toFixed(1)
        )
      : null;
  const backCoverReachedCount = sessionReaches.filter(
    (s) => s.totalPages > 0 && s.maxPage >= s.totalPages
  ).length;

  const inputKindLabels: Record<string, string> = {
    name_search: 'Name Search',
    google_scholar: 'Google Scholar Link',
    semantic_scholar: 'Semantic Scholar Link',
    demo: 'Sample Issue',
  };

  // System snapshot counts
  const activeJobsRow = db
    .prepare("SELECT COUNT(*) as c FROM jobs WHERE state IN ('queued', 'running')")
    .get() as { c: number };
  const totalStoriesRow = db
    .prepare('SELECT COUNT(*) as c FROM stories WHERE is_demo = 0')
    .get() as { c: number };
  const totalCacheRow = db
    .prepare('SELECT COUNT(*) as c FROM provider_cache')
    .get() as { c: number };
  const totalEventsRow = db
    .prepare('SELECT COUNT(*) as c FROM usage_events')
    .get() as { c: number };

  return {
    range,
    includeDemos,
    generatedAt: new Date().toISOString(),
    kpis: {
      uniqueVisitors: visitors.size,
      pageVisits,
      searches,
      issuesStarted,
      issuesCompleted,
      issuesFailed,
      issuesCancelled,
      uniqueResearchers: researchers.size,
      successRatePct,
      medianWaitMs: median(completionDurations),
      medianFreshWaitMs: median(freshDurations),
      sharedOpens,
      cacheHits,
      freshBuilds,
      llmLiveCount,
      llmFallbackCount,
      rateLimitHits,
      issuesPartialRateLimited,
      rateLimitBreakdown: {
        partialIssues: issuesPartialRateLimited,
        failedIssues: rateLimitFailedIssues,
        searchRateLimited: rateLimitSearches,
        visitorIpLimited: rateLimitVisitorCap,
      },
      citationSources: {
        openAlex: openAlexUsedCount,
        s2Fallback: openAlexFallbackCount,
      },
    },
    engagement: {
      shareClicks,
      pngSaves,
      detailsFlips,
      wordleWins,
      wordleLosses,
      crosswordSolves,
      medianCrosswordSec: median(crosswordTimes),
      quizRight,
      quizWrong,
      readerSessions: sessionReaches.length,
      avgMaxPageReached,
      backCoverReachedCount,
    },
    dailySeries,
    trafficSources: [...sourceCounts.entries()]
      .map(([source, count]) => ({ source, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 12),
    inputKinds: [...inputKindCounts.entries()]
      .map(([kind, count]) => ({
        kind,
        label: inputKindLabels[kind] || kind,
        count,
      }))
      .sort((a, b) => b.count - a.count),
    topResearchers: [...researcherCounts.values()]
      .sort((a, b) => b.count - a.count || b.latestAt.localeCompare(a.latestAt))
      .slice(0, 15),
    topErrors: [...errorCounts.values()]
      .sort((a, b) => b.count - a.count || b.latestAt.localeCompare(a.latestAt))
      .slice(0, 10),
    systemHealth: {
      activeJobsCount: Number(activeJobsRow?.c || 0),
      totalSavedStories: Number(totalStoriesRow?.c || 0),
      totalCachedApiResponses: Number(totalCacheRow?.c || 0),
      totalUsageEvents: Number(totalEventsRow?.c || 0),
      dbSizeBytes: getDatabaseFileSizeBytes(),
      semanticScholarKeyConfigured: hasSemanticScholarApiKey(cfg),
      openAlexKeyConfigured: hasOpenAlexApiKey(cfg),
      llmConfigured: hasLiveLLMCredentials(cfg),
      llmProvider: cfg.llmProvider,
      llmModel: cfg.llmModel,
    },
  };
}

export type AdminEventCategory =
  | 'all'
  | 'issues'
  | 'searches'
  | 'opens'
  | 'errors'
  | 'engagement';

function buildEventFilterSql(options?: {
  range?: AdminRange;
  includeDemos?: boolean;
  category?: AdminEventCategory;
  search?: string;
}): { whereSql: string; params: Array<string | number> } {
  const clauses: string[] = [];
  const params: Array<string | number> = [];

  const cutoffIso = getRangeCutoffIso(options?.range || '7d');
  if (cutoffIso) {
    clauses.push('created_at >= ?');
    params.push(cutoffIso);
  }
  if (!options?.includeDemos) {
    clauses.push('is_demo = 0');
  }

  const cat = options?.category || 'all';
  if (cat === 'issues') {
    clauses.push("event_type IN ('issue_create', 'issue_complete', 'issue_failed', 'issue_cancelled', 'issue_retry')");
  } else if (cat === 'searches') {
    clauses.push("event_type = 'author_search'");
  } else if (cat === 'opens') {
    clauses.push("event_type IN ('issue_open', 'page_visit')");
  } else if (cat === 'errors') {
    clauses.push("(event_type = 'issue_failed' OR status = 'error' OR error_code IS NOT NULL)");
  } else if (cat === 'engagement') {
    clauses.push(
      "event_type IN ('share_click', 'save_png', 'details_flip', 'wordle_finish', 'crossword_finish', 'quiz_answer', 'page_flip')"
    );
  } else {
    // Default "all" feed omits noisy individual page_flip rows so real requests shine
    clauses.push("event_type != 'page_flip'");
  }

  const q = String(options?.search || '').trim();
  if (q) {
    const like = `%${q}%`;
    clauses.push(
      '(author_name LIKE ? OR author_id LIKE ? OR query_text LIKE ? OR source LIKE ? OR error_code LIKE ? OR error_message LIKE ? OR story_id LIKE ? OR meta_json LIKE ?)'
    );
    params.push(like, like, like, like, like, like, like, like);
  }

  return {
    whereSql: clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '',
    params,
  };
}

export function listUsageEvents(options?: {
  range?: AdminRange;
  includeDemos?: boolean;
  category?: AdminEventCategory;
  search?: string;
  limit?: number;
  offset?: number;
}): { events: UsageEventRecord[]; total: number } {
  const db = getDb();
  const limit = Math.max(1, Math.min(200, Number(options?.limit || 60)));
  const offset = Math.max(0, Number(options?.offset || 0));
  const { whereSql, params } = buildEventFilterSql(options);

  const countRow = db
    .prepare(`SELECT COUNT(*) as c FROM usage_events ${whereSql}`)
    .get(...params) as { c: number };

  const rows = db
    .prepare(
      `SELECT * FROM usage_events ${whereSql} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`
    )
    .all(...params, limit, offset) as Array<Record<string, unknown>>;

  return {
    events: rows.map(mapEventRow),
    total: Number(countRow?.c || 0),
  };
}

export function exportUsageEventsCsv(options?: {
  range?: AdminRange;
  includeDemos?: boolean;
  category?: AdminEventCategory;
  search?: string;
}): string {
  const db = getDb();
  const { whereSql, params } = buildEventFilterSql(options);
  const rows = db
    .prepare(`SELECT * FROM usage_events ${whereSql} ORDER BY created_at DESC, id DESC LIMIT 10000`)
    .all(...params) as Array<Record<string, unknown>>;

  const headers = [
    'Time (UTC)',
    'Action',
    'Researcher',
    'Author ID',
    'Search / Link Entered',
    'How Looked Up',
    'Traffic Source',
    'Status',
    'Wait Time (sec)',
    'From Saved Cache',
    'AI Writer',
    'Error Code',
    'Error Message',
    'Issue Link',
    'Details',
  ];

  const lines: string[] = [headers.map(escapeCsvCell).join(',')];
  for (const r of rows) {
    const ev = mapEventRow(r);
    const waitSec =
      typeof ev.durationMs === 'number' ? (ev.durationMs / 1000).toFixed(1) : '';
    const cachedStr =
      ev.cacheHit === null ? '' : ev.cacheHit ? 'Yes' : 'No';
    const issuePath = ev.storyId ? `/issue/${ev.storyId}` : '';
    const detailStr = ev.meta ? JSON.stringify(ev.meta) : '';
    lines.push(
      [
        ev.createdAt,
        ev.eventType,
        ev.authorName || '',
        ev.authorId || '',
        ev.queryText || '',
        ev.inputKind || '',
        ev.source || '',
        ev.status || '',
        waitSec,
        cachedStr,
        ev.llmStatus || '',
        ev.errorCode || '',
        ev.errorMessage || '',
        issuePath,
        detailStr,
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  }
  return lines.join('\n');
}
