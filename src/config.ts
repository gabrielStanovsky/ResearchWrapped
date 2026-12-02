import fs from 'node:fs';
import path from 'node:path';

function loadDotEnv(): void {
  const envPath = path.resolve(process.cwd(), '.env');
  if (!fs.existsSync(envPath)) return;
  try {
    const content = fs.readFileSync(envPath, 'utf8');
    for (const rawLine of content.split('\n')) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const eqIdx = line.indexOf('=');
      if (eqIdx === -1) continue;
      const key = line.slice(0, eqIdx).trim();
      let val = line.slice(eqIdx + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (process.env[key] === undefined) {
        process.env[key] = val;
      }
    }
  } catch {
    // Ignore .env read errors
  }
}

loadDotEnv();

export interface AppConfig {
  port: number;
  host: string;
  isProduction: boolean;
  adminPassword: string;
  sqliteDbPath: string;
  semanticScholarApiKey: string;
  s2Concurrency: number;
  s2RequestTimeoutMs: number;
  openAlexApiKey: string;
  openAlexMailto: string;
  llmProvider: 'gemini' | 'openai' | 'anthropic' | 'none';
  llmModel: string;
  geminiApiKey: string;
  openAiApiKey: string;
  anthropicApiKey: string;
  maxPapersToInspect: number;
  maxCitingPagesPerPaper: number;
  maxEnrichmentWorks: number;
  currentCalendarYear: number;
  schemaVersion: string;
  metricEngineVersion: string;
  promptVersion: string;
}

export const SEMANTIC_SCHOLAR_ATTRIBUTION = {
  providerName: 'Semantic Scholar',
  providerUrl: 'https://www.semanticscholar.org',
  notice: 'Data powered by the Semantic Scholar Academic Graph API (semanticscholar.org).',
};

export function getConfig(): AppConfig {
  loadDotEnv();
  const nowYear = new Date().getFullYear();
  const s2Key = (process.env.SEMANTIC_SCHOLAR_API_KEY || '').trim();
  const defaultConcurrency = s2Key ? 3 : 1;

  return {
    port: Number(process.env.PORT || 3000),
    host: process.env.HOST || '127.0.0.1',
    isProduction: (process.env.NODE_ENV || '').toLowerCase() === 'production',
    adminPassword: (process.env.ADMIN_PASSWORD || '').trim(),
    sqliteDbPath:
      process.env.SQLITE_DB_PATH || path.resolve(process.cwd(), 'data', 'research-wrapped.sqlite'),
    semanticScholarApiKey: s2Key,
    s2Concurrency: Math.max(
      1,
      Math.min(6, Number(process.env.S2_CONCURRENCY || defaultConcurrency))
    ),
    s2RequestTimeoutMs: Math.max(2000, Number(process.env.S2_REQUEST_TIMEOUT_MS || 12000)),
    openAlexApiKey: (process.env.OPENALEX_API_KEY || '').trim(),
    openAlexMailto: (process.env.OPENALEX_MAILTO || 'research-wrapped@example.org').trim(),
    llmProvider: (process.env.LLM_PROVIDER || 'gemini').toLowerCase() as AppConfig['llmProvider'],
    llmModel: (process.env.LLM_MODEL || 'gemini-3.5-flash').trim(),
    geminiApiKey: (process.env.GEMINI_API_KEY || '').trim(),
    openAiApiKey: (process.env.OPENAI_API_KEY || '').trim(),
    anthropicApiKey: (process.env.ANTHROPIC_API_KEY || '').trim(),
    maxPapersToInspect: Math.max(1, Number(process.env.MAX_PAPERS_TO_INSPECT || 10000)),
    maxCitingPagesPerPaper: Math.max(1, Number(process.env.MAX_CITING_PAGES_PER_PAPER || 100)),
    maxEnrichmentWorks: Math.max(1, Number(process.env.MAX_ENRICHMENT_WORKS || 1000)),
    currentCalendarYear: nowYear,
    schemaVersion: '2.0.0-s2',
    metricEngineVersion: '5.5.1',
    promptVersion: '5.0.4',
  };
}

export function hasSemanticScholarApiKey(cfg: AppConfig = getConfig()): boolean {
  return Boolean(cfg.semanticScholarApiKey && cfg.semanticScholarApiKey.length > 5);
}

export function hasOpenAlexApiKey(cfg: AppConfig = getConfig()): boolean {
  return Boolean(cfg.openAlexApiKey && cfg.openAlexApiKey.length > 5);
}

export function getOpenAlexRequestHeaders(cfg: AppConfig = getConfig()): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'User-Agent': cfg.openAlexMailto
      ? `ResearchWrapped/1.0 (mailto:${cfg.openAlexMailto})`
      : 'ResearchWrapped/1.0',
  };
  if (hasOpenAlexApiKey(cfg)) {
    headers.Authorization = `Bearer ${cfg.openAlexApiKey}`;
  }
  return headers;
}

export function hasLiveLLMCredentials(cfg: AppConfig = getConfig()): boolean {
  if (cfg.llmProvider === 'gemini') return Boolean(cfg.geminiApiKey);
  if (cfg.llmProvider === 'openai') return Boolean(cfg.openAiApiKey);
  if (cfg.llmProvider === 'anthropic') return Boolean(cfg.anthropicApiKey);
  return false;
}
