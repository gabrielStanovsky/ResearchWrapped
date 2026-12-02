import crypto from 'node:crypto';
import type http from 'node:http';
import { getConfig } from './config.ts';

export const ADMIN_COOKIE_NAME = 'rw_admin_session';
const SESSION_MAX_AGE_SEC = 60 * 60 * 24 * 14; // 14 days

// Stable per-process salt mixed with UTC date so visitor hashes cannot be reversed
// and rotate daily (no raw IP addresses are ever written to SQLite).
const PROCESS_VISITOR_SALT = crypto.randomBytes(16).toString('hex');

const BOT_UA_REGEX =
  /bot|crawler|spider|slurp|facebookexternalhit|twitterbot|linkedinbot|slackbot|discordbot|whatsapp|telegrambot|preview|curl|wget|headless|lighthouse|pingdom|uptimerobot|monitoring/i;

export function isLikelyBotUserAgent(userAgent: string): boolean {
  if (!userAgent || userAgent.trim().length < 6) return true;
  return BOT_UA_REGEX.test(userAgent);
}

export function getClientIp(req?: http.IncomingMessage): string {
  if (!req) return 'local';
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  const flyIp = req.headers['fly-client-ip'];
  if (typeof flyIp === 'string' && flyIp.trim()) {
    return flyIp.trim();
  }
  return req.socket?.remoteAddress || 'unknown';
}

export function computeDailyVisitorId(req?: http.IncomingMessage): string | null {
  if (!req) return null;
  const ip = getClientIp(req);
  const ua = String(req.headers['user-agent'] || '');
  const day = new Date().toISOString().slice(0, 10);
  return crypto
    .createHash('sha256')
    .update(`${PROCESS_VISITOR_SALT}|${day}|${ip}|${ua}`)
    .digest('hex')
    .slice(0, 16);
}

export function classifyTrafficSource(params: {
  rawReferrer?: string | null;
  utmSource?: string | null;
  selfHost?: string | null;
}): { source: string; referrerUrl: string | null } {
  const utm = String(params.utmSource || '')
    .trim()
    .toLowerCase();
  if (utm) {
    const mapped = mapDomainOrTagToLabel(utm);
    return {
      source: mapped || capitalizeSource(utm.slice(0, 40)),
      referrerUrl: cleanReferrerUrl(params.rawReferrer),
    };
  }

  const ref = String(params.rawReferrer || '').trim();
  if (!ref) {
    return { source: 'Direct', referrerUrl: null };
  }

  try {
    const u = new URL(ref);
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    const selfHostClean = String(params.selfHost || '')
      .split(':')[0]
      .toLowerCase()
      .replace(/^www\./, '');

    if (!host || (selfHostClean && host === selfHostClean) || host === '127.0.0.1' || host === 'localhost') {
      return { source: 'Direct', referrerUrl: null };
    }

    const label = mapDomainOrTagToLabel(host) || host;
    return {
      source: label,
      referrerUrl: `${u.origin}${u.pathname}`.slice(0, 220),
    };
  } catch {
    return { source: 'Direct', referrerUrl: null };
  }
}

function cleanReferrerUrl(raw?: string | null): string | null {
  const ref = String(raw || '').trim();
  if (!ref) return null;
  try {
    const u = new URL(ref);
    return `${u.origin}${u.pathname}`.slice(0, 220);
  } catch {
    return null;
  }
}

function capitalizeSource(s: string): string {
  if (!s) return 'Direct';
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function mapDomainOrTagToLabel(input: string): string | null {
  const s = input.toLowerCase();
  if (s === 't.co' || s === 'x.com' || s === 'twitter.com' || s === 'twitter' || s === 'x') {
    return 'X / Twitter';
  }
  if (s.includes('bsky.app') || s.includes('bsky.social') || s === 'bluesky' || s === 'bsky') {
    return 'Bluesky';
  }
  if (s.includes('linkedin.com') || s === 'lnkd.in' || s === 'linkedin') {
    return 'LinkedIn';
  }
  if (s.includes('news.ycombinator.com') || s === 'hn' || s === 'hackernews') {
    return 'Hacker News';
  }
  if (s.includes('reddit.com') || s === 'redd.it' || s === 'reddit') {
    return 'Reddit';
  }
  if (s.includes('mastodon') || s.includes('sigmoid.social') || s.includes('fosstodon')) {
    return 'Mastodon';
  }
  if (s.includes('threads.net') || s === 'threads') {
    return 'Threads';
  }
  if (s.includes('facebook.com') || s === 'fb' || s === 'facebook' || s === 'l.facebook.com') {
    return 'Facebook';
  }
  if (s.includes('google.') || s === 'google') {
    return 'Google';
  }
  if (s.includes('scholar.google.')) {
    return 'Google Scholar';
  }
  if (s.includes('semanticscholar.org')) {
    return 'Semantic Scholar';
  }
  if (s.includes('github.com') || s.includes('github.io') || s === 'github') {
    return 'GitHub';
  }
  if (s.includes('slack.com') || s === 'slack') {
    return 'Slack';
  }
  if (s.includes('mail.google.com') || s.includes('outlook.') || s === 'email' || s === 'newsletter') {
    return 'Email';
  }
  if (s.includes('whatsapp') || s === 'whatsapp') {
    return 'WhatsApp';
  }
  return null;
}

// ============================================================================
// ADMIN AUTHENTICATION (Password -> Signed HttpOnly Session Cookie)
// ============================================================================

function getSigningKey(password: string): Buffer {
  return crypto.createHash('sha256').update(`rw-admin-session-v1::${password}`).digest();
}

export function isAdminConfigured(): boolean {
  return Boolean(getConfig().adminPassword);
}

export function verifyAdminPassword(candidate: string): boolean {
  const expected = getConfig().adminPassword;
  if (!expected || !candidate) return false;
  const a = Buffer.from(candidate, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) {
    // Still perform a dummy comparison to keep timing consistent
    crypto.timingSafeEqual(
      crypto.createHash('sha256').update(a).digest(),
      crypto.createHash('sha256').update(b).digest()
    );
    return false;
  }
  return crypto.timingSafeEqual(a, b);
}

export function createAdminSessionToken(): string {
  const password = getConfig().adminPassword;
  const exp = Math.floor(Date.now() / 1000) + SESSION_MAX_AGE_SEC;
  const nonce = crypto.randomBytes(12).toString('hex');
  const payload = `${exp}.${nonce}`;
  const sig = crypto
    .createHmac('sha256', getSigningKey(password))
    .update(payload)
    .digest('hex');
  return `${payload}.${sig}`;
}

export function verifyAdminSessionToken(token: string): boolean {
  const password = getConfig().adminPassword;
  if (!password || !token) return false;
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  const [expStr, nonce, sig] = parts;
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) return false;
  const payload = `${expStr}.${nonce}`;
  const expectedSig = crypto
    .createHmac('sha256', getSigningKey(password))
    .update(payload)
    .digest('hex');
  const a = Buffer.from(sig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function parseCookies(cookieHeader?: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const k = part.slice(0, eq).trim();
    const v = part.slice(eq + 1).trim();
    if (k) {
      try {
        out[k] = decodeURIComponent(v);
      } catch {
        out[k] = v;
      }
    }
  }
  return out;
}

export function isRequestAdminAuthenticated(headers?: Record<string, string | string[] | undefined>): boolean {
  if (!isAdminConfigured()) return false;
  if (!headers) return false;

  // 1. Check signed session cookie
  const cookieHeader = Array.isArray(headers.cookie) ? headers.cookie.join('; ') : headers.cookie;
  const cookies = parseCookies(cookieHeader);
  if (cookies[ADMIN_COOKIE_NAME] && verifyAdminSessionToken(cookies[ADMIN_COOKIE_NAME])) {
    return true;
  }

  // 2. Check Authorization header (Bearer <password> or Basic)
  const authRaw = Array.isArray(headers.authorization)
    ? headers.authorization[0]
    : headers.authorization;
  if (typeof authRaw === 'string') {
    if (authRaw.startsWith('Bearer ')) {
      return verifyAdminPassword(authRaw.slice(7).trim());
    }
    if (authRaw.startsWith('Basic ')) {
      try {
        const decoded = Buffer.from(authRaw.slice(6).trim(), 'base64').toString('utf8');
        const colonIdx = decoded.indexOf(':');
        const pass = colonIdx === -1 ? decoded : decoded.slice(colonIdx + 1);
        return verifyAdminPassword(pass);
      } catch {
        return false;
      }
    }
  }

  return false;
}

export function buildAdminSetCookieHeader(
  token: string,
  req?: http.IncomingMessage
): string {
  const isHttps =
    getConfig().isProduction ||
    String(req?.headers['x-forwarded-proto'] || '').toLowerCase() === 'https';
  const parts = [
    `${ADMIN_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${SESSION_MAX_AGE_SEC}`,
  ];
  if (isHttps) parts.push('Secure');
  return parts.join('; ');
}

export function buildAdminClearCookieHeader(): string {
  return `${ADMIN_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
}

// ============================================================================
// LIGHTWEIGHT IN-MEMORY SLIDING-WINDOW RATE LIMITER
// ============================================================================

const rateBuckets = new Map<string, number[]>();

export function checkRateLimit(
  bucketKey: string,
  maxRequests: number,
  windowMs: number
): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const cutoff = now - windowMs;
  const list = (rateBuckets.get(bucketKey) || []).filter((ts) => ts > cutoff);
  if (list.length >= maxRequests) {
    const oldest = list[0] || now;
    const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    rateBuckets.set(bucketKey, list);
    return { allowed: false, retryAfterSec };
  }
  list.push(now);
  rateBuckets.set(bucketKey, list);

  // Occasional cleanup so map never grows unbounded
  if (rateBuckets.size > 5000) {
    for (const [k, vals] of rateBuckets.entries()) {
      const kept = vals.filter((ts) => ts > cutoff);
      if (kept.length === 0) rateBuckets.delete(k);
      else rateBuckets.set(k, kept);
    }
  }
  return { allowed: true, retryAfterSec: 0 };
}

export function resetRateLimitsForTests(): void {
  rateBuckets.clear();
}

export function escapeCsvCell(val: unknown): string {
  const s = val === null || val === undefined ? '' : String(val);
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}
