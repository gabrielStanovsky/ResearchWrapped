// Research Wrapped — V5 Scientific Magazine Controller
// Tactile page-turning monograph · MapLibre GL v5 3D Globe · Interactive SVG Data Figures
// Zero auto-scrolling · Zero background audio · Pure celebratory editorial craft

const FIXED_EDITION_YEAR = 2026;

const state = {
  config: null,
  selectedYear: FIXED_EDITION_YEAR,
  submittedUrl: '',
  selectedCandidate: null,
  isDebugMode: false,
  returnPath: '/',
  searchCache: new Map(),
  pendingResolve: null,
  activeJobId: null,
  pollTimer: null,
  story: null,
  currentCardIndex: 0,
  isFlipped: false,
  revealedQuizCardIds: new Set(),
  revealedTrajectoryKeys: new Set(),
  quizAnswerOutcome: {},
  gamesProgress: {},
  lexiconWordleProgress: {},
  inStoryViewer: false,
};

window.__RW_STATE__ = state;

let activeMapLibre = null;
let activeMapPopup = null;
let activeMiniTimer = null;
let activeLexiconRevealTimer = null;
let activeProgressTickTimer = null;
let activeSearchDebounceTimer = null;
let activeSearchAbortController = null;
let activeSearchInFlightQuery = '';
let activeSearchInFlightPromise = null;
let searchRequestSeq = 0;

function stopMiniTimer() {
  if (activeMiniTimer) {
    clearInterval(activeMiniTimer);
    activeMiniTimer = null;
  }
}

function stopLexiconRevealTimer() {
  if (activeLexiconRevealTimer) {
    clearTimeout(activeLexiconRevealTimer);
    activeLexiconRevealTimer = null;
  }
}

function stopProgressAnimations() {
  if (activeProgressTickTimer) {
    clearInterval(activeProgressTickTimer);
    activeProgressTickTimer = null;
  }
}

// ============================================================================
// LIGHTWEIGHT USAGE & TRAFFIC-SOURCE TRACKING (OPTION B)
// ============================================================================
const trackedPagesSent = new Set();

function classifyClientSource(rawReferrer, utmSource) {
  const utm = String(utmSource || '').trim().toLowerCase();
  const mapTag = (s) => {
    if (s === 't.co' || s === 'x.com' || s === 'twitter.com' || s === 'twitter' || s === 'x') return 'X / Twitter';
    if (s.includes('bsky.app') || s.includes('bsky.social') || s === 'bluesky' || s === 'bsky') return 'Bluesky';
    if (s.includes('linkedin.com') || s === 'lnkd.in' || s === 'linkedin') return 'LinkedIn';
    if (s.includes('news.ycombinator.com') || s === 'hn' || s === 'hackernews') return 'Hacker News';
    if (s.includes('reddit.com') || s === 'redd.it' || s === 'reddit') return 'Reddit';
    if (s.includes('mastodon') || s.includes('sigmoid.social') || s.includes('fosstodon')) return 'Mastodon';
    if (s.includes('threads.net') || s === 'threads') return 'Threads';
    if (s.includes('facebook.com') || s === 'fb' || s === 'facebook') return 'Facebook';
    if (s.includes('scholar.google.')) return 'Google Scholar';
    if (s.includes('google.') || s === 'google') return 'Google';
    if (s.includes('github.com') || s.includes('github.io') || s === 'github') return 'GitHub';
    if (s.includes('slack.com') || s === 'slack') return 'Slack';
    if (s.includes('whatsapp')) return 'WhatsApp';
    return null;
  };
  if (utm) {
    return { source: mapTag(utm) || (utm.charAt(0).toUpperCase() + utm.slice(1)), referrerUrl: rawReferrer || null };
  }
  const ref = String(rawReferrer || '').trim();
  if (!ref) return { source: 'Direct', referrerUrl: null };
  try {
    const u = new URL(ref);
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    const selfHost = window.location.hostname.toLowerCase().replace(/^www\./, '');
    if (!host || host === selfHost) return { source: 'Direct', referrerUrl: null };
    return { source: mapTag(host) || host, referrerUrl: `${u.origin}${u.pathname}`.slice(0, 220) };
  } catch {
    return { source: 'Direct', referrerUrl: null };
  }
}

function getEntryTrafficInfo() {
  try {
    const existing = sessionStorage.getItem('rw_entry_source');
    const existingRef = sessionStorage.getItem('rw_entry_referrer') || null;
    if (existing) {
      return { trafficSource: existing, referrerUrl: existingRef };
    }
    const params = new URLSearchParams(window.location.search);
    const utmSource = params.get('utm_source') || '';
    const classified = classifyClientSource(document.referrer || '', utmSource);
    sessionStorage.setItem('rw_entry_source', classified.source);
    if (classified.referrerUrl) {
      sessionStorage.setItem('rw_entry_referrer', classified.referrerUrl);
    }
    return { trafficSource: classified.source, referrerUrl: classified.referrerUrl };
  } catch {
    return { trafficSource: 'Direct', referrerUrl: null };
  }
}

function trackUsageEvent(eventType, { status = 'ok', meta = null, story = state.story } = {}) {
  try {
    if (state.isDebugMode) return;
    const entry = getEntryTrafficInfo();
    const payload = {
      eventType,
      status,
      storyId: story?.id || null,
      authorId: story?.researcher?.semanticScholarAuthorId || null,
      authorName: story?.researcher?.name || null,
      isDemo: Boolean(story?.isDemo),
      trafficSource: entry.trafficSource,
      referrerUrl: entry.referrerUrl,
      meta,
    };
    fetch('/api/track', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      keepalive: true,
    }).catch(() => {});
  } catch {
    // Never interrupt reading experience
  }
}

// DOM Elements
const els = {
  landingScreen: document.getElementById('landing-screen'),
  progressScreen: document.getElementById('progress-screen'),
  storyScreen: document.getElementById('story-screen'),
  debugModeBanner: document.getElementById('debug-mode-banner'),
  debugNewsstandTally: document.getElementById('debug-newsstand-tally'),
  debugOpenQaBtn: document.getElementById('debug-open-qa-btn'),

  scholarForm: document.getElementById('scholar-form'),
  composerInputWrap: document.getElementById('composer-input-wrap'),
  scholarUrlInput: document.getElementById('scholar-url-input'),
  selectedResearcherPill: document.getElementById('selected-researcher-pill'),
  selectedPillEdit: document.getElementById('selected-pill-edit'),
  selectedPillName: document.getElementById('selected-pill-name'),
  selectedPillMeta: document.getElementById('selected-pill-meta'),
  selectedPillClear: document.getElementById('selected-pill-clear'),
  inlineAuthorDropdown: document.getElementById('inline-author-dropdown'),
  landingError: document.getElementById('landing-error'),
  submitProfileBtn: document.getElementById('submit-profile-btn'),
  quickDemoBtn: document.getElementById('quick-demo-btn'),
  showcaseSection: document.getElementById('showcase-section'),
  showcaseStoriesGrid: document.getElementById('showcase-stories-grid'),
  newsstandKpiStrip: document.getElementById('newsstand-kpi-strip'),
  newsstandFilterInput: document.getElementById('newsstand-filter-input'),
  newsstandFilterClear: document.getElementById('newsstand-filter-clear'),
  newsstandGroupSeg: document.getElementById('newsstand-group-seg'),
  newsstandViewSeg: document.getElementById('newsstand-view-seg'),
  newsstandSortSelect: document.getElementById('newsstand-sort-select'),
  newsstandRandomBtn: document.getElementById('newsstand-random-btn'),
  newsstandDirectoryBar: document.getElementById('newsstand-directory-bar'),
  newsstandSpineTray: document.getElementById('newsstand-spine-tray'),
  sampleEditionsSection: document.getElementById('sample-editions-section'),
  demoProfilesGrid: document.getElementById('demo-profiles-grid'),
  restoredBanner: document.getElementById('restored-story-banner'),
  restoredStoryLabel: document.getElementById('restored-story-label'),
  resumeSavedStoryBtn: document.getElementById('resume-saved-story-btn'),

  // Minimal Loading Screen
  progressEyebrow: document.getElementById('progress-eyebrow'),
  progressPercent: document.getElementById('progress-percent'),
  progressBarTrack: document.getElementById('progress-bar-track'),
  progressBarFill: document.getElementById('progress-bar-fill'),
  progressLiveFootnote: document.getElementById('progress-live-footnote'),
  jobErrorBox: document.getElementById('job-error-box'),
  jobErrorTitle: document.getElementById('job-error-title'),
  jobErrorMessage: document.getElementById('job-error-message'),
  cancelJobBtn: document.getElementById('cancel-job-btn'),
  retryJobBtn: document.getElementById('retry-job-btn'),
  errorDemoBtn: document.getElementById('error-demo-btn'),
  errorBackBtn: document.getElementById('error-back-btn'),

  // Full-Screen Magazine Reader
  desktopPrevBtn: document.getElementById('desktop-prev-btn'),
  desktopNextBtn: document.getElementById('desktop-next-btn'),
  magazineSheet: document.getElementById('magazine-sheet'),
  cardFlipper: document.getElementById('card-flipper'),
  cardFront: document.getElementById('card-front'),
  cardBack: document.getElementById('card-back'),
  cardFrontContent: document.getElementById('card-front-content'),
  backCardTitle: document.getElementById('back-card-title'),
  cardBackScroll: document.getElementById('card-back-scroll'),
  flipToFrontBtn: document.getElementById('flip-to-front-btn'),
  pageCornerFolio: document.getElementById('page-corner-folio'),
  mobileDockFolio: document.getElementById('mobile-dock-folio'),
  pageCornerPeekHost: document.getElementById('page-corner-peek-host'),
  pageTurnStage: document.getElementById('page-turn-stage'),
  pageTurnLeaf: document.getElementById('page-turn-leaf'),
  pageTurnLeafContent: document.getElementById('page-turn-leaf-content'),
  pagePeelFxSvg: document.getElementById('page-peel-fx-svg'),
  peelUnderShadowGrad: document.getElementById('peel-under-shadow-grad'),
  peelVersoGrad: document.getElementById('peel-verso-grad'),
  peelShadowPoly: document.getElementById('peel-shadow-poly'),
  peelVersoPoly: document.getElementById('peel-verso-poly'),
};

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function truncateText(str, maxLen) {
  const s = String(str || '').trim();
  if (s.length <= maxLen) return s;
  return `${s.slice(0, Math.max(4, maxLen - 1)).trim()}…`;
}

function padTwo(n) {
  return n < 10 ? `0${n}` : String(n);
}

function destroyActiveGlobe() {
  if (activeMapPopup) {
    try {
      activeMapPopup.remove();
    } catch {
      // ignore
    }
    activeMapPopup = null;
  }
  if (activeMapLibre) {
    try {
      activeMapLibre.remove();
    } catch {
      // ignore
    }
    activeMapLibre = null;
  }
}

function showScreen(screenName) {
  els.landingScreen.hidden = screenName !== 'landing';
  els.progressScreen.hidden = screenName !== 'progress';
  els.storyScreen.hidden = screenName !== 'story';
  state.inStoryViewer = screenName === 'story';
  if (screenName !== 'story') {
    destroyActiveGlobe();
    stopMiniTimer();
  }
  if (screenName !== 'progress') {
    stopProgressAnimations();
    if (state.pollTimer) {
      clearTimeout(state.pollTimer);
      state.pollTimer = null;
    }
  }
}

// ============================================================================
// COMPLETE GLOBAL COUNTRY COORDINATE & FLAG DIRECTORY (FOR MAPLIBRE 3D GLOBE)
// ============================================================================
const COUNTRY_GEO_MAP = {
  // North & Central America & Caribbean
  'United States': { lat: 39.0, lon: -98.0, flag: '🇺🇸', short: 'USA' },
  'United States of America': { lat: 39.0, lon: -98.0, flag: '🇺🇸', short: 'USA' },
  Canada: { lat: 56.1, lon: -106.3, flag: '🇨🇦', short: 'Canada' },
  Mexico: { lat: 23.6, lon: -102.5, flag: '🇲🇽', short: 'Mexico' },
  Guatemala: { lat: 15.8, lon: -90.2, flag: '🇬🇹', short: 'Guatemala' },
  Belize: { lat: 17.2, lon: -88.5, flag: '🇧🇿', short: 'Belize' },
  Honduras: { lat: 15.2, lon: -86.2, flag: '🇭🇳', short: 'Honduras' },
  'El Salvador': { lat: 13.8, lon: -88.9, flag: '🇸🇻', short: 'El Salvador' },
  Nicaragua: { lat: 12.9, lon: -85.2, flag: '🇳🇮', short: 'Nicaragua' },
  'Costa Rica': { lat: 9.7, lon: -83.7, flag: '🇨🇷', short: 'Costa Rica' },
  Panama: { lat: 8.5, lon: -80.8, flag: '🇵🇦', short: 'Panama' },
  Cuba: { lat: 21.5, lon: -77.8, flag: '🇨🇺', short: 'Cuba' },
  Jamaica: { lat: 18.1, lon: -77.3, flag: '🇯🇲', short: 'Jamaica' },
  Haiti: { lat: 18.9, lon: -72.3, flag: '🇭🇹', short: 'Haiti' },
  'Dominican Republic': { lat: 18.7, lon: -70.2, flag: '🇩🇴', short: 'Dominican Rep.' },
  'Puerto Rico': { lat: 18.2, lon: -66.5, flag: '🇵🇷', short: 'PR' },
  Bahamas: { lat: 25.0, lon: -77.4, flag: '🇧🇸', short: 'Bahamas' },
  'Trinidad & Tobago': { lat: 10.7, lon: -61.2, flag: '🇹🇹', short: 'Trinidad' },
  'Trinidad and Tobago': { lat: 10.7, lon: -61.2, flag: '🇹🇹', short: 'Trinidad' },
  Barbados: { lat: 13.2, lon: -59.5, flag: '🇧🇧', short: 'Barbados' },
  'Cayman Islands': { lat: 19.3, lon: -81.25, flag: '🇰🇾', short: 'Cayman Is.' },
  Bermuda: { lat: 32.3, lon: -64.75, flag: '🇧🇲', short: 'Bermuda' },
  Aruba: { lat: 12.5, lon: -70.0, flag: '🇦🇼', short: 'Aruba' },
  Curaçao: { lat: 12.17, lon: -68.99, flag: '🇨🇼', short: 'Curaçao' },
  Greenland: { lat: 71.7, lon: -42.6, flag: '🇬🇱', short: 'Greenland' },
  'Faroe Islands': { lat: 62.0, lon: -6.8, flag: '🇫🇴', short: 'Faroe Is.' },

  // South America
  Brazil: { lat: -14.2, lon: -51.9, flag: '🇧🇷', short: 'Brazil' },
  Argentina: { lat: -38.4, lon: -63.6, flag: '🇦🇷', short: 'Argentina' },
  Chile: { lat: -35.6, lon: -71.5, flag: '🇨🇱', short: 'Chile' },
  Colombia: { lat: 4.5, lon: -74.2, flag: '🇨🇴', short: 'Colombia' },
  Peru: { lat: -9.2, lon: -75.0, flag: '🇵🇪', short: 'Peru' },
  Ecuador: { lat: -1.8, lon: -78.1, flag: '🇪🇨', short: 'Ecuador' },
  Uruguay: { lat: -32.5, lon: -55.7, flag: '🇺🇾', short: 'Uruguay' },
  Venezuela: { lat: 6.4, lon: -66.6, flag: '🇻🇪', short: 'Venezuela' },
  Bolivia: { lat: -16.3, lon: -63.6, flag: '🇧🇴', short: 'Bolivia' },
  Paraguay: { lat: -23.4, lon: -58.4, flag: '🇵🇾', short: 'Paraguay' },
  Guyana: { lat: 4.9, lon: -58.9, flag: '🇬🇾', short: 'Guyana' },
  Suriname: { lat: 3.9, lon: -56.0, flag: '🇸🇷', short: 'Suriname' },

  // Europe
  'United Kingdom': { lat: 54.0, lon: -2.0, flag: '🇬🇧', short: 'UK' },
  Ireland: { lat: 53.1, lon: -7.7, flag: '🇮🇪', short: 'Ireland' },
  France: { lat: 46.2, lon: 2.2, flag: '🇫🇷', short: 'France' },
  Germany: { lat: 51.1, lon: 10.4, flag: '🇩🇪', short: 'Germany' },
  Switzerland: { lat: 46.8, lon: 8.2, flag: '🇨🇭', short: 'Switzerland' },
  Netherlands: { lat: 52.1, lon: 5.3, flag: '🇳🇱', short: 'Netherlands' },
  Belgium: { lat: 50.5, lon: 4.5, flag: '🇧🇪', short: 'Belgium' },
  Luxembourg: { lat: 49.8, lon: 6.1, flag: '🇱🇺', short: 'Luxembourg' },
  Spain: { lat: 40.4, lon: -3.7, flag: '🇪🇸', short: 'Spain' },
  Portugal: { lat: 39.4, lon: -8.2, flag: '🇵🇹', short: 'Portugal' },
  Italy: { lat: 41.8, lon: 12.5, flag: '🇮🇹', short: 'Italy' },
  Austria: { lat: 47.5, lon: 14.5, flag: '🇦🇹', short: 'Austria' },
  Poland: { lat: 51.9, lon: 19.1, flag: '🇵🇱', short: 'Poland' },
  Czechia: { lat: 49.8, lon: 15.5, flag: '🇨🇿', short: 'Czechia' },
  'Czech Republic': { lat: 49.8, lon: 15.5, flag: '🇨🇿', short: 'Czechia' },
  Slovakia: { lat: 48.7, lon: 19.7, flag: '🇸🇰', short: 'Slovakia' },
  Hungary: { lat: 47.1, lon: 19.5, flag: '🇭🇺', short: 'Hungary' },
  Romania: { lat: 45.9, lon: 24.9, flag: '🇷🇴', short: 'Romania' },
  Bulgaria: { lat: 42.7, lon: 25.5, flag: '🇧🇬', short: 'Bulgaria' },
  Ukraine: { lat: 48.4, lon: 31.2, flag: '🇺🇦', short: 'Ukraine' },
  Belarus: { lat: 53.7, lon: 27.9, flag: '🇧🇾', short: 'Belarus' },
  Moldova: { lat: 47.4, lon: 28.4, flag: '🇲🇩', short: 'Moldova' },
  Greece: { lat: 39.1, lon: 21.8, flag: '🇬🇷', short: 'Greece' },
  Croatia: { lat: 45.1, lon: 15.2, flag: '🇭🇷', short: 'Croatia' },
  Serbia: { lat: 44.0, lon: 21.0, flag: '🇷🇸', short: 'Serbia' },
  Slovenia: { lat: 46.1, lon: 14.9, flag: '🇸🇮', short: 'Slovenia' },
  'Bosnia & Herzegovina': { lat: 43.9, lon: 17.7, flag: '🇧🇦', short: 'Bosnia' },
  'Bosnia and Herzegovina': { lat: 43.9, lon: 17.7, flag: '🇧🇦', short: 'Bosnia' },
  Montenegro: { lat: 42.7, lon: 19.4, flag: '🇲🇪', short: 'Montenegro' },
  Albania: { lat: 41.1, lon: 20.2, flag: '🇦🇱', short: 'Albania' },
  'North Macedonia': { lat: 41.6, lon: 21.7, flag: '🇲🇰', short: 'N. Macedonia' },
  Kosovo: { lat: 42.6, lon: 20.9, flag: '🇽🇰', short: 'Kosovo' },
  Sweden: { lat: 60.1, lon: 18.6, flag: '🇸🇪', short: 'Sweden' },
  Norway: { lat: 60.5, lon: 8.5, flag: '🇳🇴', short: 'Norway' },
  Denmark: { lat: 56.2, lon: 9.5, flag: '🇩🇰', short: 'Denmark' },
  Finland: { lat: 61.9, lon: 25.7, flag: '🇫🇮', short: 'Finland' },
  Iceland: { lat: 64.9, lon: -19.0, flag: '🇮🇸', short: 'Iceland' },
  Estonia: { lat: 58.6, lon: 25.0, flag: '🇪🇪', short: 'Estonia' },
  Lithuania: { lat: 55.2, lon: 23.9, flag: '🇱🇹', short: 'Lithuania' },
  Latvia: { lat: 56.9, lon: 24.6, flag: '🇱🇻', short: 'Latvia' },
  Cyprus: { lat: 35.1, lon: 33.4, flag: '🇨🇾', short: 'Cyprus' },
  Malta: { lat: 35.9, lon: 14.4, flag: '🇲🇹', short: 'Malta' },
  Liechtenstein: { lat: 47.2, lon: 9.5, flag: '🇱🇮', short: 'Liechtenstein' },
  Monaco: { lat: 43.7, lon: 7.4, flag: '🇲🇨', short: 'Monaco' },
  Andorra: { lat: 42.5, lon: 1.5, flag: '🇦🇩', short: 'Andorra' },
  Russia: { lat: 61.5, lon: 95.0, flag: '🇷🇺', short: 'Russia' },

  // Middle East & Caucasus
  Turkey: { lat: 38.9, lon: 35.2, flag: '🇹🇷', short: 'Turkey' },
  Türkiye: { lat: 38.9, lon: 35.2, flag: '🇹🇷', short: 'Türkiye' },
  Georgia: { lat: 42.3, lon: 43.4, flag: '🇬🇪', short: 'Georgia' },
  Armenia: { lat: 40.1, lon: 45.0, flag: '🇦🇲', short: 'Armenia' },
  Azerbaijan: { lat: 40.1, lon: 47.6, flag: '🇦🇿', short: 'Azerbaijan' },
  Israel: { lat: 31.5, lon: 34.8, flag: '🇮🇱', short: 'Israel' },
  Palestine: { lat: 31.9, lon: 35.2, flag: '🇵🇸', short: 'Palestine' },
  'Palestinian Territories': { lat: 31.9, lon: 35.2, flag: '🇵🇸', short: 'Palestine' },
  Jordan: { lat: 31.2, lon: 36.5, flag: '🇯🇴', short: 'Jordan' },
  Lebanon: { lat: 33.9, lon: 35.8, flag: '🇱🇧', short: 'Lebanon' },
  Syria: { lat: 34.8, lon: 39.0, flag: '🇸🇾', short: 'Syria' },
  'Saudi Arabia': { lat: 23.9, lon: 45.1, flag: '🇸🇦', short: 'Saudi Arabia' },
  'United Arab Emirates': { lat: 23.4, lon: 53.8, flag: '🇦🇪', short: 'UAE' },
  Qatar: { lat: 25.3, lon: 51.2, flag: '🇶🇦', short: 'Qatar' },
  Kuwait: { lat: 29.3, lon: 47.5, flag: '🇰🇼', short: 'Kuwait' },
  Bahrain: { lat: 26.0, lon: 50.5, flag: '🇧🇭', short: 'Bahrain' },
  Oman: { lat: 21.5, lon: 55.9, flag: '🇴🇲', short: 'Oman' },
  Yemen: { lat: 15.6, lon: 48.5, flag: '🇾🇪', short: 'Yemen' },
  Iran: { lat: 32.4, lon: 53.7, flag: '🇮🇷', short: 'Iran' },
  Iraq: { lat: 33.2, lon: 43.7, flag: '🇮🇶', short: 'Iraq' },

  // Africa
  Egypt: { lat: 26.8, lon: 30.8, flag: '🇪🇬', short: 'Egypt' },
  Morocco: { lat: 31.8, lon: -7.1, flag: '🇲🇦', short: 'Morocco' },
  Tunisia: { lat: 33.9, lon: 9.5, flag: '🇹🇳', short: 'Tunisia' },
  Algeria: { lat: 28.0, lon: 1.7, flag: '🇩🇿', short: 'Algeria' },
  Libya: { lat: 26.3, lon: 17.2, flag: '🇱🇾', short: 'Libya' },
  Sudan: { lat: 12.9, lon: 30.2, flag: '🇸🇩', short: 'Sudan' },
  'South Sudan': { lat: 6.9, lon: 31.3, flag: '🇸🇸', short: 'S. Sudan' },
  Mauritania: { lat: 21.0, lon: -10.9, flag: '🇲🇷', short: 'Mauritania' },
  Mali: { lat: 17.6, lon: -4.0, flag: '🇲🇱', short: 'Mali' },
  Niger: { lat: 17.6, lon: 8.1, flag: '🇳🇪', short: 'Niger' },
  Chad: { lat: 15.5, lon: 18.7, flag: '🇹🇩', short: 'Chad' },
  Senegal: { lat: 14.5, lon: -14.5, flag: '🇸🇳', short: 'Senegal' },
  Gambia: { lat: 13.4, lon: -15.3, flag: '🇬🇲', short: 'Gambia' },
  Guinea: { lat: 9.9, lon: -9.7, flag: '🇬🇳', short: 'Guinea' },
  'Sierra Leone': { lat: 8.5, lon: -11.8, flag: '🇸🇱', short: 'Sierra Leone' },
  Liberia: { lat: 6.4, lon: -9.4, flag: '🇱🇷', short: 'Liberia' },
  'Côte d’Ivoire': { lat: 7.5, lon: -5.5, flag: '🇨🇮', short: 'Ivory Coast' },
  "Côte d'Ivoire": { lat: 7.5, lon: -5.5, flag: '🇨🇮', short: 'Ivory Coast' },
  'Ivory Coast': { lat: 7.5, lon: -5.5, flag: '🇨🇮', short: 'Ivory Coast' },
  'Burkina Faso': { lat: 12.2, lon: -1.6, flag: '🇧🇫', short: 'Burkina Faso' },
  Ghana: { lat: 7.9, lon: -1.0, flag: '🇬🇭', short: 'Ghana' },
  Togo: { lat: 8.6, lon: 0.8, flag: '🇹🇬', short: 'Togo' },
  Benin: { lat: 9.3, lon: 2.3, flag: '🇧🇯', short: 'Benin' },
  Nigeria: { lat: 9.1, lon: 8.7, flag: '🇳🇬', short: 'Nigeria' },
  Cameroon: { lat: 7.4, lon: 12.4, flag: '🇨🇲', short: 'Cameroon' },
  Gabon: { lat: -0.8, lon: 11.6, flag: '🇬🇦', short: 'Gabon' },
  'Republic of the Congo': { lat: -0.2, lon: 15.8, flag: '🇨🇬', short: 'Congo' },
  'Congo - Brazzaville': { lat: -0.2, lon: 15.8, flag: '🇨🇬', short: 'Congo' },
  'DR Congo': { lat: -4.0, lon: 21.8, flag: '🇨🇩', short: 'DR Congo' },
  'Congo - Kinshasa': { lat: -4.0, lon: 21.8, flag: '🇨🇩', short: 'DR Congo' },
  'Democratic Republic of the Congo': { lat: -4.0, lon: 21.8, flag: '🇨🇩', short: 'DR Congo' },
  Ethiopia: { lat: 9.1, lon: 40.5, flag: '🇪🇹', short: 'Ethiopia' },
  Eritrea: { lat: 15.2, lon: 39.8, flag: '🇪🇷', short: 'Eritrea' },
  Djibouti: { lat: 11.8, lon: 42.6, flag: '🇩🇯', short: 'Djibouti' },
  Somalia: { lat: 5.2, lon: 46.2, flag: '🇸🇴', short: 'Somalia' },
  Kenya: { lat: -0.02, lon: 37.9, flag: '🇰🇪', short: 'Kenya' },
  Uganda: { lat: 1.4, lon: 32.3, flag: '🇺🇬', short: 'Uganda' },
  Rwanda: { lat: -1.9, lon: 29.9, flag: '🇷🇼', short: 'Rwanda' },
  Burundi: { lat: -3.4, lon: 29.9, flag: '🇧🇮', short: 'Burundi' },
  Tanzania: { lat: -6.4, lon: 34.9, flag: '🇹🇿', short: 'Tanzania' },
  'United Republic of Tanzania': { lat: -6.4, lon: 34.9, flag: '🇹🇿', short: 'Tanzania' },
  Angola: { lat: -11.2, lon: 17.9, flag: '🇦🇴', short: 'Angola' },
  Zambia: { lat: -13.1, lon: 27.8, flag: '🇿🇲', short: 'Zambia' },
  Malawi: { lat: -13.3, lon: 34.3, flag: '🇲🇼', short: 'Malawi' },
  Mozambique: { lat: -18.7, lon: 35.5, flag: '🇲🇿', short: 'Mozambique' },
  Zimbabwe: { lat: -19.0, lon: 29.2, flag: '🇿🇼', short: 'Zimbabwe' },
  Botswana: { lat: -22.3, lon: 24.7, flag: '🇧🇼', short: 'Botswana' },
  Namibia: { lat: -22.9, lon: 18.5, flag: '🇳🇦', short: 'Namibia' },
  'South Africa': { lat: -30.5, lon: 22.9, flag: '🇿🇦', short: 'South Africa' },
  Lesotho: { lat: -29.6, lon: 28.2, flag: '🇱🇸', short: 'Lesotho' },
  Eswatini: { lat: -26.5, lon: 31.5, flag: '🇸🇿', short: 'Eswatini' },
  Madagascar: { lat: -18.8, lon: 46.9, flag: '🇲🇬', short: 'Madagascar' },
  Mauritius: { lat: -20.3, lon: 57.6, flag: '🇲🇺', short: 'Mauritius' },
  Seychelles: { lat: -4.7, lon: 55.5, flag: '🇸🇨', short: 'Seychelles' },
  'Cape Verde': { lat: 16.5, lon: -23.0, flag: '🇨🇻', short: 'Cape Verde' },
  'Cabo Verde': { lat: 16.5, lon: -23.0, flag: '🇨🇻', short: 'Cabo Verde' },

  // Asia & Oceania
  India: { lat: 20.6, lon: 78.9, flag: '🇮🇳', short: 'India' },
  Pakistan: { lat: 30.4, lon: 69.3, flag: '🇵🇰', short: 'Pakistan' },
  Afghanistan: { lat: 33.9, lon: 67.7, flag: '🇦🇫', short: 'Afghanistan' },
  Bangladesh: { lat: 23.7, lon: 90.4, flag: '🇧🇩', short: 'Bangladesh' },
  'Sri Lanka': { lat: 7.9, lon: 80.8, flag: '🇱🇰', short: 'Sri Lanka' },
  Nepal: { lat: 28.4, lon: 84.1, flag: '🇳🇵', short: 'Nepal' },
  Bhutan: { lat: 27.5, lon: 90.4, flag: '🇧🇹', short: 'Bhutan' },
  Maldives: { lat: 3.2, lon: 73.2, flag: '🇲🇻', short: 'Maldives' },
  Kazakhstan: { lat: 48.0, lon: 66.9, flag: '🇰🇿', short: 'Kazakhstan' },
  Uzbekistan: { lat: 41.4, lon: 64.6, flag: '🇺🇿', short: 'Uzbekistan' },
  Turkmenistan: { lat: 38.9, lon: 59.6, flag: '🇹🇲', short: 'Turkmenistan' },
  Kyrgyzstan: { lat: 41.2, lon: 74.8, flag: '🇰🇬', short: 'Kyrgyzstan' },
  Tajikistan: { lat: 38.9, lon: 71.3, flag: '🇹🇯', short: 'Tajikistan' },
  Mongolia: { lat: 46.9, lon: 103.8, flag: '🇲🇳', short: 'Mongolia' },
  China: { lat: 35.8, lon: 104.2, flag: '🇨🇳', short: 'China' },
  Taiwan: { lat: 23.7, lon: 121.0, flag: '🇹🇼', short: 'Taiwan' },
  'Hong Kong': { lat: 22.3, lon: 114.2, flag: '🇭🇰', short: 'Hong Kong' },
  'Hong Kong SAR China': { lat: 22.3, lon: 114.2, flag: '🇭🇰', short: 'Hong Kong' },
  Macao: { lat: 22.2, lon: 113.5, flag: '🇲🇴', short: 'Macao' },
  'Macao SAR China': { lat: 22.2, lon: 113.5, flag: '🇲🇴', short: 'Macao' },
  Singapore: { lat: 1.35, lon: 103.8, flag: '🇸🇬', short: 'Singapore' },
  Malaysia: { lat: 4.2, lon: 101.9, flag: '🇲🇾', short: 'Malaysia' },
  Brunei: { lat: 4.5, lon: 114.7, flag: '🇧🇳', short: 'Brunei' },
  'South Korea': { lat: 35.9, lon: 127.8, flag: '🇰🇷', short: 'South Korea' },
  'North Korea': { lat: 40.3, lon: 127.5, flag: '🇰🇵', short: 'North Korea' },
  Japan: { lat: 36.2, lon: 138.2, flag: '🇯🇵', short: 'Japan' },
  Thailand: { lat: 15.9, lon: 100.9, flag: '🇹🇭', short: 'Thailand' },
  Vietnam: { lat: 14.1, lon: 108.3, flag: '🇻🇳', short: 'Vietnam' },
  Myanmar: { lat: 21.9, lon: 95.9, flag: '🇲🇲', short: 'Myanmar' },
  'Myanmar (Burma)': { lat: 21.9, lon: 95.9, flag: '🇲🇲', short: 'Myanmar' },
  Cambodia: { lat: 12.6, lon: 104.9, flag: '🇰🇭', short: 'Cambodia' },
  Laos: { lat: 19.9, lon: 102.5, flag: '🇱🇦', short: 'Laos' },
  Indonesia: { lat: -0.8, lon: 113.9, flag: '🇮🇩', short: 'Indonesia' },
  Philippines: { lat: 12.9, lon: 121.8, flag: '🇵🇭', short: 'Philippines' },
  'Timor-Leste': { lat: -8.9, lon: 125.7, flag: '🇹🇱', short: 'Timor-Leste' },
  'Papua New Guinea': { lat: -6.3, lon: 143.9, flag: '🇵🇬', short: 'PNG' },
  Australia: { lat: -25.3, lon: 133.8, flag: '🇦🇺', short: 'Australia' },
  'New Zealand': { lat: -40.9, lon: 174.9, flag: '🇳🇿', short: 'New Zealand' },
  Fiji: { lat: -17.7, lon: 178.1, flag: '🇫🇯', short: 'Fiji' },
  Samoa: { lat: -13.8, lon: -172.1, flag: '🇼🇸', short: 'Samoa' },
};

const COUNTRY_GEO_LOWER = new Map(
  Object.entries(COUNTRY_GEO_MAP).map(([k, v]) => [k.toLowerCase(), v])
);

function resolveCountryMeta(c) {
  const rawName = (typeof c === 'string' ? c : c?.country || '').trim();
  if (!rawName) return null;
  const known =
    COUNTRY_GEO_MAP[rawName] ||
    COUNTRY_GEO_LOWER.get(rawName.toLowerCase()) ||
    COUNTRY_GEO_LOWER.get(rawName.replace(/\s*\([^)]*\)\s*/g, '').trim().toLowerCase());
  if (!known) return null;
  return { ...(typeof c === 'object' ? c : { country: rawName }), ...known };
}

const CONTINENT_BY_COUNTRY_LOWER = (() => {
  const m = new Map();
  const add = (continent, list) => {
    for (const name of list) m.set(name.toLowerCase(), continent);
  };
  add('North America', [
    'United States', 'United States of America', 'USA', 'Canada', 'Mexico', 'Guatemala', 'Belize',
    'Honduras', 'El Salvador', 'Nicaragua', 'Costa Rica', 'Panama', 'Cuba', 'Jamaica', 'Haiti',
    'Dominican Republic', 'Puerto Rico', 'Bahamas', 'Trinidad & Tobago', 'Trinidad and Tobago',
    'Barbados', 'Cayman Islands', 'Bermuda', 'Aruba', 'Curaçao', 'Greenland',
  ]);
  add('South America', [
    'Brazil', 'Argentina', 'Chile', 'Colombia', 'Peru', 'Ecuador', 'Uruguay', 'Venezuela',
    'Bolivia', 'Paraguay', 'Guyana', 'Suriname', 'French Guiana',
  ]);
  add('Europe', [
    'United Kingdom', 'UK', 'Ireland', 'France', 'Germany', 'Switzerland', 'Netherlands', 'Belgium',
    'Luxembourg', 'Spain', 'Portugal', 'Italy', 'Austria', 'Poland', 'Czechia', 'Czech Republic',
    'Slovakia', 'Hungary', 'Romania', 'Bulgaria', 'Ukraine', 'Belarus', 'Moldova', 'Greece',
    'Croatia', 'Serbia', 'Slovenia', 'Bosnia & Herzegovina', 'Bosnia and Herzegovina', 'Montenegro',
    'Albania', 'North Macedonia', 'Kosovo', 'Sweden', 'Norway', 'Denmark', 'Finland', 'Iceland',
    'Estonia', 'Lithuania', 'Latvia', 'Cyprus', 'Malta', 'Liechtenstein', 'Monaco', 'Andorra',
    'Russia', 'Russian Federation', 'Faroe Islands', 'San Marino', 'Vatican City',
  ]);
  add('Africa', [
    'Egypt', 'Morocco', 'Tunisia', 'Algeria', 'Libya', 'Sudan', 'South Sudan', 'Mauritania',
    'Mali', 'Niger', 'Chad', 'Senegal', 'Gambia', 'Guinea', 'Sierra Leone', 'Liberia',
    'Côte d’Ivoire', "Côte d'Ivoire", 'Ivory Coast', 'Burkina Faso', 'Ghana', 'Togo', 'Benin',
    'Nigeria', 'Cameroon', 'Gabon', 'Republic of the Congo', 'Congo - Brazzaville', 'DR Congo',
    'Congo - Kinshasa', 'Democratic Republic of the Congo', 'Ethiopia', 'Eritrea', 'Djibouti',
    'Somalia', 'Kenya', 'Uganda', 'Rwanda', 'Burundi', 'Tanzania', 'United Republic of Tanzania',
    'Angola', 'Zambia', 'Malawi', 'Mozambique', 'Zimbabwe', 'Botswana', 'Namibia', 'South Africa',
    'Lesotho', 'Eswatini', 'Madagascar', 'Mauritius', 'Seychelles', 'Cape Verde', 'Cabo Verde',
    'Central African Republic', 'Equatorial Guinea', 'Guinea-Bissau', 'Comoros', 'São Tomé and Príncipe',
  ]);
  add('Oceania', [
    'Australia', 'New Zealand', 'Papua New Guinea', 'Fiji', 'Samoa', 'Tonga', 'Vanuatu',
    'Solomon Islands', 'Micronesia', 'New Caledonia', 'Guam', 'French Polynesia', 'Palau',
  ]);
  add('Asia', [
    'Turkey', 'Türkiye', 'Georgia', 'Armenia', 'Azerbaijan', 'Israel', 'Palestine',
    'Palestinian Territories', 'Jordan', 'Lebanon', 'Syria', 'Saudi Arabia', 'United Arab Emirates',
    'UAE', 'Qatar', 'Kuwait', 'Bahrain', 'Oman', 'Yemen', 'Iran', 'Iraq', 'India', 'Pakistan',
    'Afghanistan', 'Bangladesh', 'Sri Lanka', 'Nepal', 'Bhutan', 'Maldives', 'Kazakhstan',
    'Uzbekistan', 'Turkmenistan', 'Kyrgyzstan', 'Tajikistan', 'Mongolia', 'China', 'Taiwan',
    'Hong Kong', 'Hong Kong SAR China', 'Macao', 'Macao SAR China', 'Singapore', 'Malaysia',
    'Brunei', 'South Korea', 'Korea, Republic of', 'North Korea', 'Japan', 'Thailand', 'Vietnam',
    'Viet Nam', 'Myanmar', 'Myanmar (Burma)', 'Cambodia', 'Laos', 'Indonesia', 'Philippines',
    'Timor-Leste',
  ]);
  add('Antarctica', ['Antarctica']);
  return m;
})();

function getCountryContinent(c) {
  const rawName = (typeof c === 'string' ? c : c?.country || '').trim();
  if (!rawName) return null;
  const cleaned = rawName.replace(/\s*\([^)]*\)\s*/g, '').trim().toLowerCase();
  const direct = CONTINENT_BY_COUNTRY_LOWER.get(rawName.toLowerCase()) || CONTINENT_BY_COUNTRY_LOWER.get(cleaned);
  if (direct) return direct;
  const meta = resolveCountryMeta(c);
  if (meta && Number.isFinite(meta.lat) && Number.isFinite(meta.lon)) {
    if (meta.lat < -60) return 'Antarctica';
    if (meta.lon < -30) return meta.lat >= 12 ? 'North America' : 'South America';
    if (meta.lon >= 112 && meta.lat < -10) return 'Oceania';
    if (meta.lat >= 35 && meta.lon >= -25 && meta.lon <= 60) return 'Europe';
    if (meta.lat < 35 && meta.lon >= -20 && meta.lon <= 52) return 'Africa';
    return 'Asia';
  }
  return null;
}

function countUniqueContinents(countries) {
  const seen = new Set();
  for (const c of Array.isArray(countries) ? countries : []) {
    const cont = getCountryContinent(c);
    if (cont) seen.add(cont);
  }
  return { count: seen.size, names: [...seen] };
}

// Interpolate great-circle arc between two [lon, lat] points for MapLibre globe
function buildGreatCircleCoords(fromLonLat, toLonLat, steps = 36) {
  const toRad = (d) => (d * Math.PI) / 180;
  const toDeg = (r) => (r * 180) / Math.PI;
  const [lon1, lat1] = fromLonLat.map(toRad);
  const [lon2, lat2] = toLonLat.map(toRad);
  const d =
    2 *
    Math.asin(
      Math.sqrt(
        Math.sin((lat2 - lat1) / 2) ** 2 +
          Math.cos(lat1) * Math.cos(lat2) * Math.sin((lon2 - lon1) / 2) ** 2
      )
    );
  if (!Number.isFinite(d) || d < 0.001) return [fromLonLat, toLonLat];
  const coords = [];
  for (let i = 0; i <= steps; i++) {
    const f = i / steps;
    const A = Math.sin((1 - f) * d) / Math.sin(d);
    const B = Math.sin(f * d) / Math.sin(d);
    const x = A * Math.cos(lat1) * Math.cos(lon1) + B * Math.cos(lat2) * Math.cos(lon2);
    const y = A * Math.cos(lat1) * Math.sin(lon1) + B * Math.cos(lat2) * Math.sin(lon2);
    const z = A * Math.sin(lat1) + B * Math.sin(lat2);
    const lat = Math.atan2(z, Math.sqrt(x * x + y * y));
    const lon = Math.atan2(y, x);
    coords.push([toDeg(lon), toDeg(lat)]);
  }
  return coords;
}

// ============================================================================
// MAPLIBRE GL v5 MULTI-RESOLUTION 3D GLOBE ENGINE (PAGE 2)
// Tier 1 (zoom < 2.8): Country counts (global atlas)
// Tier 2 (zoom 2.8–5.2): Regional metro clusters summing verified city citations
// Tier 3 (zoom >= 5.2 / unclustered): Exact ROR-verified Cities & Institutions
// Unverified countries ALWAYS retain their country-level fallback pin!
// ============================================================================
function initMapLibreGlobe(container, vd) {
  destroyActiveGlobe();
  const countries = Array.isArray(vd.countries) ? vd.countries : [];
  const rawCities = Array.isArray(vd.cities) ? vd.cities : [];
  const resolved = countries.map((c) => resolveCountryMeta(c)).filter(Boolean);

  if (!window.maplibregl) {
    container.innerHTML = `<div style="padding:28px;text-align:center;color:#93b4d4;font-family:var(--font-mono);font-size:0.76rem;">MapLibre GL library unavailable offline — flip page for country figures.</div>`;
    return;
  }

  if (
    typeof window.maplibregl.setRTLTextPlugin === 'function' &&
    typeof window.maplibregl.getRTLTextPluginStatus === 'function' &&
    window.maplibregl.getRTLTextPluginStatus() === 'unavailable'
  ) {
    try {
      window.maplibregl.setRTLTextPlugin(
        'https://unpkg.com/@mapbox/mapbox-gl-rtl-text@0.3.0/dist/mapbox-gl-rtl-text.js',
        true
      );
    } catch {
      // ignore if already registered
    }
  }

  // Strictly verified cities only (must have finite non-zero coords + non-empty city + country)
  const verifiedCities = rawCities.filter(
    (c) =>
      c &&
      c.city &&
      c.country &&
      typeof c.lat === 'number' &&
      typeof c.lon === 'number' &&
      Number.isFinite(c.lat) &&
      Number.isFinite(c.lon) &&
      !(Math.abs(c.lat) < 0.01 && Math.abs(c.lon) < 0.01)
  );

  // Anchor every country's dot at its real citation-weighted institution hub (fixes Russia/Siberia, Australia/Outback, etc.)
  const citiesByCountry = new Map();
  for (const c of verifiedCities) {
    const key = c.country.toLowerCase();
    const list = citiesByCountry.get(key) || [];
    list.push(c);
    citiesByCountry.set(key, list);
  }
  const countriesWithVerifiedCities = new Set(citiesByCountry.keys());

  for (const r of resolved) {
    const cList = citiesByCountry.get(r.country.toLowerCase());
    if (cList && cList.length > 0) {
      const sortedC = [...cList].sort((a, b) => Number(b.count || 1) - Number(a.count || 1));
      const topC = sortedC[0];
      const hubGroup = sortedC.filter(
        (c) => Math.hypot(c.lon - topC.lon, c.lat - topC.lat) <= 14
      );
      let wSum = 0;
      let lonSum = 0;
      let latSum = 0;
      for (const c of hubGroup) {
        const w = Math.max(1, Number(c.count || 1));
        wSum += w;
        lonSum += c.lon * w;
        latSum += c.lat * w;
      }
      if (wSum > 0) {
        r.lon = lonSum / wSum;
        r.lat = latSum / wSum;
      }
    }
  }

  const maxCountryCount = Math.max(1, ...resolved.map((r) => Number(r.count || 1)));
  const countryFeatures = resolved.map((r) => ({
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [r.lon, r.lat] },
    properties: {
      country: r.country,
      flag: r.flag || '🌍',
      count: Number(r.count || 1),
      hasCities: countriesWithVerifiedCities.has(r.country.toLowerCase()),
      weight: Math.max(0.2, Math.sqrt(Number(r.count || 1) / maxCountryCount)),
      sampleTitle: r.sampleTitle || '',
      sampleInstitution: r.sampleInstitution || '',
      sampleUrl: r.sampleUrl || '',
    },
  }));

  const maxCityCount = Math.max(1, ...verifiedCities.map((c) => Number(c.count || 1)));
  const cityFeatures = verifiedCities.map((c) => {
    const cMeta = resolveCountryMeta(c.country);
    return {
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [c.lon, c.lat] },
      properties: {
        city: c.city,
        region: c.region || '',
        country: c.country,
        flag: cMeta?.flag || '📍',
        count: Number(c.count || 1),
        weight: Math.max(0.2, Math.sqrt(Number(c.count || 1) / maxCityCount)),
        institutionsJson: JSON.stringify(c.institutions || []),
        sampleTitle: c.sampleTitle || '',
        sampleUrl: c.sampleUrl || '',
      },
    };
  });

  // Frame the full Earth sphere centered on the researcher's own home hemisphere (not zoomed in)
  const inferHomeHemisphereCenter = () => {
    const primaryAffil = String(state.story?.researcher?.affiliation || '')
      .split('·')[0]
      .toLowerCase();
    const fullAffil = String(state.story?.researcher?.affiliation || '').toLowerCase();
    const pick = (txt) => {
      if (/jerusalem|israel|tel aviv|technion|weizmann|bar-ilan|haifa|ben-gurion/.test(txt)) return [26, 28];
      if (/oxford|cambridge|london|edinburgh|uk|united kingdom|eth|zurich|epfl|germany|berlin|munich|france|paris|netherlands|amsterdam|italy|spain|sweden|europe/.test(txt)) return [12, 34];
      if (/washington|seattle|stanford|berkeley|caltech|ucla|usc|san francisco|oregon|california|meta|google|microsoft|allen institute/.test(txt)) return [-96, 34];
      if (/mit|harvard|cornell|nyu|columbia|princeton|cmu|carnegie mellon|penn|yale|chicago|texas|michigan|toronto|montreal|mcgill|waterloo|canada|usa|united states/.test(txt)) return [-82, 34];
      if (/beijing|shanghai|tsinghua|peking|hong kong|tokyo|kyoto|seoul|kaist|singapore|taiwan|china|japan|korea/.test(txt)) return [114, 24];
      if (/sydney|melbourne|auckland|australia|new zealand/.test(txt)) return [138, -22];
      if (/india|bangalore|mumbai|delhi|iit/.test(txt)) return [78, 22];
      if (/brazil|sao paulo|argentina|chile|mexico/.test(txt)) return [-62, -12];
      return null;
    };
    const matched = pick(primaryAffil) || pick(fullAffil);
    if (matched) return matched;
    if (resolved.length > 0) {
      return [resolved[0].lon * 0.55, Math.max(-25, Math.min(38, resolved[0].lat * 0.6))];
    }
    return [14, 24];
  };
  const initialCenter = inferHomeHemisphereCenter();
  const isCompactGlobeViewport = (container.clientWidth || window.innerWidth) < 460;
  const defaultGlobeZoom = isCompactGlobeViewport ? 1.15 : 1.55;

  let map;
  try {
    map = new window.maplibregl.Map({
      container,
      style: 'https://tiles.openfreemap.org/styles/liberty',
      center: initialCenter,
      zoom: defaultGlobeZoom,
      minZoom: 0.72,
      maxZoom: 11.5,
      preserveDrawingBuffer: true,
      attributionControl: false,
    });
    requestAnimationFrame(() => {
      if (activeMapLibre === map) map.resize();
    });
  } catch (err) {
    console.warn('MapLibre WebGL unavailable, showing static country list:', err?.message || err);
    container.innerHTML = `<div style="height:100%;display:flex;align-items:center;justify-content:center;padding:24px;text-align:center;font-family:var(--font-mono);font-size:0.72rem;color:#9ab0c7;">Interactive 3D globe requires WebGL.<br/>Use See Details below for full country &amp; lab tables.</div>`;
    return;
  }

  activeMapLibre = map;

  const badgeEl = els.cardFrontContent.querySelector('#globe-zoom-badge');
  const totalCountries = Number(vd.totalCountries || countries.length || 0);
  const totalContinents = countUniqueContinents(countries).count;
  const totalCities = verifiedCities.length;

  function syncZoomBadge() {
    if (!badgeEl || !activeMapLibre) return;
    const z = activeMapLibre.getZoom();
    if (totalCities === 0 || z < 2.75) {
      const parts = [`🌍 ${totalCountries} COUNTRIES`];
      if (totalContinents >= 2) parts.push(`${totalContinents} CONTINENTS`);
      if (totalCities > 0) parts.push(`${totalCities} CITIES`);
      badgeEl.textContent = parts.join(' · ');
    } else if (z < 5.0) {
      badgeEl.textContent = `🗺️ REGIONAL CLUSTERS`;
    } else {
      badgeEl.textContent = `📍 CITIES & LABS`;
    }
  }

  function closePopup() {
    if (activeMapPopup) {
      activeMapPopup.remove();
      activeMapPopup = null;
    }
  }

  function getCountryZoomTarget(countryName) {
    const compact = new Set([
      'Israel', 'Switzerland', 'Netherlands', 'Belgium', 'Denmark', 'Austria', 'Czechia',
      'Portugal', 'Ireland', 'South Korea', 'Taiwan', 'Singapore', 'Hong Kong', 'United Kingdom',
      'Germany', 'Spain', 'Italy', 'France', 'Japan', 'New Zealand', 'Greece', 'Poland',
    ]);
    return compact.has(countryName) ? 4.4 : 3.45;
  }

  function openCountryPopup(item) {
    if (!activeMapLibre) return;
    closePopup();
    const instLine = item.sampleInstitution
      ? `<div class="globe-popup-inst">${escapeHtml(item.sampleInstitution)}</div>`
      : '';
    const titleHtml = item.sampleTitle
      ? item.sampleUrl
        ? `<div class="globe-popup-paper"><a href="${escapeHtml(item.sampleUrl)}" target="_blank" rel="noopener noreferrer">“${escapeHtml(truncateText(item.sampleTitle, 82))}” ↗</a></div>`
        : `<div class="globe-popup-paper">“${escapeHtml(truncateText(item.sampleTitle, 82))}”</div>`
      : '';
    const hasCities = Boolean(item.hasCities || countriesWithVerifiedCities.has(String(item.country || '').toLowerCase()));
    const zoomBtnHtml =
      hasCities && activeMapLibre.getZoom() < 3.0
        ? `<button type="button" class="globe-popup-zoom-btn" data-zoom-lon="${item.lon}" data-zoom-lat="${item.lat}" data-zoom-country="${escapeHtml(item.country)}">Zoom into cities &amp; labs →</button>`
        : '';
    const html = `
      <div class="globe-popup-country">${escapeHtml(item.flag || '🌍')} ${escapeHtml(item.country)} · ${Number(item.count || 1)} ${Number(item.count || 1) === 1 ? 'citation' : 'citations'}</div>
      ${instLine}
      ${titleHtml}
      ${zoomBtnHtml}
    `;
    activeMapPopup = new window.maplibregl.Popup({ offset: 14, closeButton: true })
      .setLngLat([item.lon, item.lat])
      .setHTML(html)
      .addTo(activeMapLibre);

    const popupEl = activeMapPopup.getElement();
    const zoomBtn = popupEl ? popupEl.querySelector('.globe-popup-zoom-btn') : null;
    if (zoomBtn) {
      zoomBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const lon = Number(zoomBtn.getAttribute('data-zoom-lon'));
        const lat = Number(zoomBtn.getAttribute('data-zoom-lat'));
        const cName = zoomBtn.getAttribute('data-zoom-country') || '';
        closePopup();
        activeMapLibre.flyTo({
          center: [lon, lat],
          zoom: getCountryZoomTarget(cName),
          speed: 1.15,
        });
      });
    }
  }

  function openCityPopup(props, coords) {
    if (!activeMapLibre) return;
    closePopup();
    let insts = [];
    try {
      insts = JSON.parse(props.institutionsJson || '[]');
    } catch {
      insts = [];
    }
    const locSubtitle =
      props.region && props.region.toLowerCase() !== String(props.city || '').toLowerCase()
        ? `${props.region}, ${props.country}`
        : props.country;
    const instsHtml =
      insts.length > 0
        ? `<div class="globe-popup-inst-list">${insts
            .slice(0, 4)
            .map(
              (it) =>
                `<div class="globe-popup-inst-row"><span>${escapeHtml(it.name)}</span><strong>${Number(it.count || 1)}</strong></div>`
            )
            .join('')}</div>`
        : '';
    const titleHtml = props.sampleTitle
      ? props.sampleUrl
        ? `<div class="globe-popup-paper"><a href="${escapeHtml(props.sampleUrl)}" target="_blank" rel="noopener noreferrer">“${escapeHtml(truncateText(props.sampleTitle, 82))}” ↗</a></div>`
        : `<div class="globe-popup-paper">“${escapeHtml(truncateText(props.sampleTitle, 82))}”</div>`
      : '';
    const html = `
      <div class="globe-popup-country">${escapeHtml(props.flag || '📍')} ${escapeHtml(props.city)} · ${Number(props.count || 1)} ${Number(props.count || 1) === 1 ? 'citation' : 'citations'}</div>
      <div class="globe-popup-region">${escapeHtml(locSubtitle)}</div>
      ${instsHtml}
      ${titleHtml}
    `;
    activeMapPopup = new window.maplibregl.Popup({ offset: 14, closeButton: true })
      .setLngLat(coords)
      .setHTML(html)
      .addTo(activeMapLibre);
  }

  map.on('zoom', syncZoomBadge);
  map.on('error', (e) => {
    if (e && e.error) console.warn('MapLibre:', e.error.message || e.error);
  });

  map.on('style.load', () => {
    try {
      map.setProjection({ type: 'globe' });
    } catch {
      // Fallback gracefully if older WebGL ignores globe projection
    }

    try {
      map.setSky({
        'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 1, 5, 1, 7, 0],
      });
    } catch {
      // optional atmosphere
    }

    // ── TIER 1: COUNTRY PINS SOURCE ──
    map.addSource('citing-countries', {
      type: 'geojson',
      data: {
        type: 'FeatureCollection',
        features: countryFeatures,
      },
    });

    // Expandable countries (with verified cities): visible when zoomed out, fade cleanly into cities at zoom ~2.8–3.05
    // Expandable countries stay smoothly visible until zoom 3.4 while cities already fade in at zoom 2.0 (zero vanishing gap!)
    map.addLayer({
      id: 'country-halos-expandable',
      type: 'circle',
      source: 'citing-countries',
      maxzoom: 3.5,
      filter: ['==', ['get', 'hasCities'], true],
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['get', 'weight'], 0.2, 10, 1, 22],
        'circle-color': '#f59e0b',
        'circle-opacity': ['interpolate', ['linear'], ['zoom'], 2.5, 0.28, 3.4, 0],
        'circle-blur': 0.55,
      },
    });

    map.addLayer({
      id: 'country-pins-expandable',
      type: 'circle',
      source: 'citing-countries',
      maxzoom: 3.5,
      filter: ['==', ['get', 'hasCities'], true],
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['get', 'weight'], 0.2, 5.2, 1, 12],
        'circle-color': '#d9381e',
        'circle-stroke-width': 2,
        'circle-stroke-color': '#fffdf7',
        'circle-opacity': ['interpolate', ['linear'], ['zoom'], 2.6, 0.96, 3.4, 0],
        'circle-stroke-opacity': ['interpolate', ['linear'], ['zoom'], 2.6, 1, 3.4, 0],
      },
    });

    // Fallback countries (NO verified cities): ALWAYS visible at every zoom level!
    map.addLayer({
      id: 'country-halos-fallback',
      type: 'circle',
      source: 'citing-countries',
      filter: ['!=', ['get', 'hasCities'], true],
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['get', 'weight'], 0.2, 10, 1, 20],
        'circle-color': '#f59e0b',
        'circle-opacity': 0.26,
        'circle-blur': 0.55,
      },
    });

    map.addLayer({
      id: 'country-pins-fallback',
      type: 'circle',
      source: 'citing-countries',
      filter: ['!=', ['get', 'hasCities'], true],
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 2.4, 7, 3.1, 10.5],
        'circle-color': '#d9381e',
        'circle-stroke-width': 2,
        'circle-stroke-color': '#fffdf7',
        'circle-opacity': 0.96,
      },
    });

    map.addLayer({
      id: 'country-pins-fallback-count',
      type: 'symbol',
      source: 'citing-countries',
      minzoom: 2.6,
      filter: ['!=', ['get', 'hasCities'], true],
      layout: {
        'text-field': ['to-string', ['get', 'count']],
        'text-font': ['Noto Sans Bold'],
        'text-size': 10,
        'text-allow-overlap': true,
        'text-ignore-placement': true,
      },
      paint: {
        'text-color': '#fffdf7',
        'text-opacity': ['interpolate', ['linear'], ['zoom'], 2.6, 0, 3.05, 1],
      },
    });

    // ── TIERS 2 & 3: VERIFIED CITY & METRO CLUSTER SOURCE ──
    if (cityFeatures.length > 0) {
      map.addSource('citing-cities', {
        type: 'geojson',
        data: {
          type: 'FeatureCollection',
          features: cityFeatures,
        },
        cluster: true,
        clusterMaxZoom: 6,
        clusterRadius: 34,
        clusterProperties: {
          sumCitations: ['+', ['get', 'count']],
        },
      });

      // Regional Cluster Bubbles (start emerging at zoom 2.0 so zooming into any country dot seamlessly reveals its institutions!)
      map.addLayer({
        id: 'city-clusters',
        type: 'circle',
        source: 'citing-cities',
        minzoom: 2.0,
        filter: ['has', 'point_count'],
        paint: {
          'circle-color': [
            'step',
            ['get', 'sumCitations'],
            '#b45309',
            10,
            '#c83721',
            40,
            '#8f1d14',
          ],
          'circle-radius': [
            'interpolate',
            ['linear'],
            ['get', 'sumCitations'],
            2,
            13,
            25,
            18,
            120,
            24,
          ],
          'circle-stroke-width': 2,
          'circle-stroke-color': '#fffdf7',
          'circle-opacity': ['interpolate', ['linear'], ['zoom'], 2.0, 0, 2.55, 0.94],
          'circle-stroke-opacity': ['interpolate', ['linear'], ['zoom'], 2.0, 0, 2.55, 1],
        },
      });

      map.addLayer({
        id: 'city-cluster-count',
        type: 'symbol',
        source: 'citing-cities',
        minzoom: 2.0,
        filter: ['has', 'point_count'],
        layout: {
          'text-field': ['to-string', ['get', 'sumCitations']],
          'text-font': ['Noto Sans Bold'],
          'text-size': 11,
          'text-allow-overlap': true,
        },
        paint: {
          'text-color': '#fffdf7',
          'text-opacity': ['interpolate', ['linear'], ['zoom'], 2.0, 0, 2.55, 1],
        },
      });

      // Unclustered Individual Verified Cities (fade in smoothly starting at zoom 2.0)
      map.addLayer({
        id: 'city-pins',
        type: 'circle',
        source: 'citing-cities',
        minzoom: 2.0,
        filter: ['!', ['has', 'point_count']],
        paint: {
          'circle-radius': ['interpolate', ['linear'], ['get', 'count'], 1, 9.5, 10, 12.5, 50, 16, 150, 19],
          'circle-color': '#d9381e',
          'circle-stroke-width': 2,
          'circle-stroke-color': '#fffdf7',
          'circle-opacity': ['interpolate', ['linear'], ['zoom'], 2.0, 0, 2.55, 0.96],
          'circle-stroke-opacity': ['interpolate', ['linear'], ['zoom'], 2.0, 0, 2.55, 1],
        },
      });

      map.addLayer({
        id: 'city-pin-count',
        type: 'symbol',
        source: 'citing-cities',
        minzoom: 2.0,
        filter: ['!', ['has', 'point_count']],
        layout: {
          'text-field': ['to-string', ['get', 'count']],
          'text-font': ['Noto Sans Bold'],
          'text-size': 10,
          'text-allow-overlap': true,
          'text-ignore-placement': true,
        },
        paint: {
          'text-color': '#fffdf7',
          'text-opacity': ['interpolate', ['linear'], ['zoom'], 2.0, 0, 2.55, 1],
        },
      });

      map.addLayer({
        id: 'city-labels',
        type: 'symbol',
        source: 'citing-cities',
        minzoom: 3.1,
        filter: ['!', ['has', 'point_count']],
        layout: {
          'text-field': ['get', 'city'],
          'text-font': ['Noto Sans Bold'],
          'text-size': 10.5,
          'text-offset': [0, 1.55],
          'text-anchor': 'top',
          'text-optional': true,
        },
        paint: {
          'text-color': '#141413',
          'text-halo-color': '#fffdf7',
          'text-halo-width': 1.8,
          'text-opacity': ['interpolate', ['linear'], ['zoom'], 3.1, 0, 3.55, 1],
        },
      });

      // Click Regional Cluster -> smoothly zoom in to unpack individual cities!
      map.on('click', 'city-clusters', async (e) => {
        const feat = e.features && e.features[0];
        if (!feat) return;
        const clusterId = feat.properties.cluster_id;
        const coords = feat.geometry.coordinates;
        const src = map.getSource('citing-cities');
        try {
          const expansionZoom = await src.getClusterExpansionZoom(clusterId);
          map.easeTo({
            center: coords,
            zoom: Math.min(10.5, Math.max(map.getZoom() + 1.4, expansionZoom + 0.5)),
            duration: 550,
          });
        } catch {
          map.easeTo({ center: coords, zoom: Math.min(10.5, map.getZoom() + 1.8), duration: 550 });
        }
      });

      // Click Individual Verified City Pin (or its count label) -> open rich city + institution popup!
      const handleCityPinClick = (e) => {
        const feat = e.features && e.features[0];
        if (!feat) return;
        openCityPopup(feat.properties, feat.geometry.coordinates);
      };
      map.on('click', 'city-pins', handleCityPinClick);
      map.on('click', 'city-pin-count', handleCityPinClick);

      for (const layerId of ['city-clusters', 'city-cluster-count', 'city-pins', 'city-pin-count']) {
        map.on('mouseenter', layerId, () => {
          map.getCanvas().style.cursor = 'pointer';
        });
        map.on('mouseleave', layerId, () => {
          map.getCanvas().style.cursor = '';
        });
      }
    }

    const handleCountryClick = (e) => {
      const feat = e.features && e.features[0];
      if (!feat) return;
      const p = feat.properties;
      const coords = feat.geometry.coordinates;
      openCountryPopup({
        country: p.country,
        flag: p.flag,
        count: p.count,
        hasCities: p.hasCities === true || p.hasCities === 'true',
        sampleTitle: p.sampleTitle,
        sampleInstitution: p.sampleInstitution,
        sampleUrl: p.sampleUrl,
        lon: coords[0],
        lat: coords[1],
      });
    };

    for (const layerId of ['country-pins-expandable', 'country-pins-fallback']) {
      map.on('mouseenter', layerId, () => {
        map.getCanvas().style.cursor = 'pointer';
      });
      map.on('mouseleave', layerId, () => {
        map.getCanvas().style.cursor = '';
      });
      map.on('click', layerId, handleCountryClick);
    }

    syncZoomBadge();
  });

  // Wire up Zoom Controls (+ / - / Reset Globe)
  const zoomInBtn = els.cardFrontContent.querySelector('#globe-zoom-in');
  const zoomOutBtn = els.cardFrontContent.querySelector('#globe-zoom-out');
  const zoomResetBtn = els.cardFrontContent.querySelector('#globe-zoom-reset');
  if (zoomInBtn) {
    zoomInBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (activeMapLibre) activeMapLibre.zoomIn({ duration: 350 });
    });
  }
  if (zoomOutBtn) {
    zoomOutBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (activeMapLibre) activeMapLibre.zoomOut({ duration: 350 });
    });
  }
  if (zoomResetBtn) {
    zoomResetBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      closePopup();
      if (activeMapLibre) {
        activeMapLibre.flyTo({ center: initialCenter, zoom: defaultGlobeZoom, speed: 1.2 });
      }
    });
  }
}

// ============================================================================
// MINIMAL CAREER RHYTHM SILHOUETTE FOR COVER (PAGE 1)
// ============================================================================
function buildCoverRhythmSvg(yearlyPubSeries, targetYear) {
  const pts = Array.isArray(yearlyPubSeries) && yearlyPubSeries.length >= 2
    ? yearlyPubSeries.slice(-12)
    : [];
  if (pts.length === 0) return '';
  const maxC = Math.max(1, ...pts.map((p) => Number(p.count || 0)));
  const W = 480;
  const H = 56;
  const padL = 6;
  const padR = 6;
  const padT = 8;
  const padB = 18;
  const chartW = W - padL - padR;
  const chartH = H - padT - padB;
  const step = chartW / pts.length;
  const barW = Math.min(24, Math.max(6, step * 0.56));

  const bars = pts
    .map((p, i) => {
      const cnt = Number(p.count || 0);
      const bh = Math.max(3, (cnt / maxC) * chartH);
      const x = padL + i * step + (step - barW) / 2;
      const y = padT + chartH - bh;
      const isTarget = Number(p.year) === Number(targetYear);
      const showLabel = i === 0 || i === pts.length - 1 || isTarget || (pts.length <= 8 && i % 2 === 0);
      return `
        <rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${bh.toFixed(1)}" rx="1" fill="${isTarget ? '#d9381e' : 'rgba(20,20,19,0.22)'}" />
        ${
          showLabel
            ? `<text x="${(x + barW / 2).toFixed(1)}" y="${H - 4}" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="8.5" font-weight="${isTarget ? '700' : '500'}" fill="${isTarget ? '#d9381e' : '#747066'}">${escapeHtml(p.year)}</text>`
            : ''
        }
      `;
    })
    .join('');

  return `
    <svg viewBox="0 0 ${W} ${H}" class="cover-rhythm-svg" role="img" aria-label="Annual publication cadence through ${escapeHtml(targetYear)}">
      <line x1="${padL}" y1="${padT + chartH}" x2="${W - padR}" y2="${padT + chartH}" stroke="rgba(20,20,19,0.28)" stroke-width="1" />
      ${bars}
    </svg>
  `;
}

// ============================================================================
// BESPOKE FRONT-PAGE MAGAZINE RENDERERS (8 DISTINCT ART DIRECTIONS)
// ============================================================================
function getShortTocLabel(card, idx, total) {
  if (idx === 0) return 'Cover';
  if (idx === total - 1 || card.kind === 'recap') return 'Back';
  const map = {
    research_passport: 'Globe',
    secret_superfan: 'Dialogue',
    linguistic_dna: 'Lexicon',
    reunion: 'Reunion',
    new_collaboration: 'Timeline',
    unexpected_room: 'Sighting',
    deep_cut: 'Deep Cut',
    sleeper_hit: 'Sleeper',
    biggest_hit: 'Touchstone',
    breakout: 'Breakout',
    evergreen: 'Evergreen',
    back_catalog: 'Archive',
    on_your_desk: 'On Your Desk',
    standing_on_shoulders: 'Shoulders',
    research_games: 'Mini',
  };
  return map[card.kind] || `Page ${padTwo(idx + 1)}`;
}

function buildPageFolioTop() {
  // Decluttered pages: no opaque numeric top folio strips
  return '';
}

function buildPageFolioBottom(pageIndex, total, label = 'See Details') {
  const isAnswerKey = /answer key/i.test(String(label || ''));
  const btnText = isAnswerKey ? '🔑 Answer Key ↻' : 'See Details ↻';
  return `
    <div class="page-folio-bottom">
      <button type="button" class="inline-flip-trigger" data-inline-flip="true">
        ${btnText}
      </button>
    </div>
  `;
}

function getCoverThemeClass(story) {
  const coverPalettes = [
    'cover-theme-vermilion',
    'cover-theme-cobalt',
    'cover-theme-emerald',
    'cover-theme-plum',
  ];
  let nameHash = 0;
  const rawName = String(story?.researcher?.name || '');
  for (let i = 0; i < rawName.length; i++) {
    nameHash = (nameHash * 31 + rawName.charCodeAt(i)) >>> 0;
  }
  return coverPalettes[nameHash % coverPalettes.length];
}

function buildQuizGateHtml(card, pageNumStr, total, yearLabel) {
  const q = card.interactiveQuiz;
  const letters = ['A', 'B', 'C', 'D'];
  return `
    <div class="page-quiz-gate">
      <div class="editorial-quiz-overlay">
        <div class="editorial-quiz-kicker">GUESS BEFORE YOU READ</div>
        <h2 class="editorial-quiz-q">${escapeHtml(q.question)}</h2>
        <div class="editorial-quiz-options">
          ${q.options
            .map(
              (opt, idx) => `
            <button type="button" class="quiz-option-btn" data-quiz-idx="${idx}">
              <span class="quiz-option-letter">${letters[idx] || idx + 1}</span>
              <span>${escapeHtml(opt)}</span>
            </button>
          `
            )
            .join('')}
        </div>
        <button type="button" id="quiz-skip-btn" class="quiz-skip-link">Skip &amp; reveal →</button>
      </div>
    </div>
  `;
}

const TRAJECTORY_CURTAIN_KINDS = new Set([
  'deep_cut',
  'evergreen',
  'breakout',
  'sleeper_hit',
  'secret_superfan',
  'on_your_desk',
  'standing_on_shoulders',
]);

function getTrajectoryRevealKey(card, story) {
  return `${story?.id || 'story'}::${card?.kind || ''}`;
}

function isCardShowingQuiz(card) {
  return Boolean(card && card.interactiveQuiz && !state.revealedQuizCardIds.has(card.id));
}

function isCardShowingCurtain(card, story) {
  if (!card || !TRAJECTORY_CURTAIN_KINDS.has(card.kind)) return false;
  if (isCardShowingQuiz(card)) return false;
  if (card.interactiveQuiz && state.revealedQuizCardIds.has(card.id)) return false;
  return !state.revealedTrajectoryKeys.has(getTrajectoryRevealKey(card, story));
}

function isCardShowingLexiconWordle(card, story) {
  if (!card || card.kind !== 'linguistic_dna') return false;
  const wordle = card.visualData?.lexiconWordle;
  if (!wordle) return false;
  const lwState = getOrInitLexiconWordleSession(story?.id, wordle);
  return Boolean(lwState && !lwState.revealed);
}

function isFlipHiddenForCard(card, story) {
  if (!card) return true;
  if (card.kind === 'year_overview') return true;
  return (
    isCardShowingQuiz(card) ||
    isCardShowingCurtain(card, story) ||
    isCardShowingLexiconWordle(card, story)
  );
}

function syncFlipControls(card, story) {
  const hideFlip = isFlipHiddenForCard(card, story);
  if (els.flipToBackBtn) els.flipToBackBtn.hidden = hideFlip;
  if (els.kbdFlipHint) els.kbdFlipHint.hidden = hideFlip;
  if (els.magazineSheet) {
    els.magazineSheet.classList.toggle(
      'is-wordle-gate-active',
      isCardShowingLexiconWordle(card, story)
    );
  }
  if (hideFlip && state.isFlipped) {
    setFlipped(false, { instant: true });
  }
}

function revealTrajectoryCard(card, story) {
  if (!card || !story) return;
  state.revealedTrajectoryKeys.add(getTrajectoryRevealKey(card, story));
  renderCurrentCard();
}

function revealActiveGate(card, story) {
  if (!card || !story) return false;
  if (isCardShowingQuiz(card)) {
    state.revealedQuizCardIds.add(card.id);
    if (TRAJECTORY_CURTAIN_KINDS.has(card.kind)) {
      state.revealedTrajectoryKeys.add(getTrajectoryRevealKey(card, story));
    }
    renderCurrentCard();
    return true;
  }
  if (isCardShowingCurtain(card, story)) {
    revealTrajectoryCard(card, story);
    return true;
  }
  if (isCardShowingLexiconWordle(card, story)) {
    const wordle = card.visualData.lexiconWordle;
    const lwState = getOrInitLexiconWordleSession(story.id, wordle);
    stopLexiconRevealTimer();
    lwState.revealed = true;
    lwState.toast = '';
    persistLexiconWordleSession(story.id, wordle, lwState);
    renderCurrentCard();
    return true;
  }
  return false;
}

function resetCardGateOnLeave(card, story) {
  if (!card || !story) return;
  if (TRAJECTORY_CURTAIN_KINDS.has(card.kind)) {
    state.revealedTrajectoryKeys.delete(getTrajectoryRevealKey(card, story));
  }
  if (card.interactiveQuiz) {
    state.revealedQuizCardIds.delete(card.id);
    delete state.quizAnswerOutcome[card.id];
  }
}

function advanceNextPage({ fromCorner = false } = {}) {
  if (!state.story) return;
  const activeCard = state.story.cards[state.currentCardIndex];
  if (activeCard && !state.isFlipped && revealActiveGate(activeCard, state.story)) {
    return;
  }
  goToCard(state.currentCardIndex + 1, { fromCorner });
}

// ============================================================================
// COLLECTOR'S BACK COVER — FIELD RESEARCH PASSPORT & ENDORSEMENT STAMPS
// ============================================================================
function shortenRoomForStamp(roomName) {
  let s = String(roomName || '').trim();
  if (!s) return '';
  s = s
    .replace(/^The University of Texas\s+/i, '')
    .replace(/,\s*Inc\..*$/i, '')
    .replace(/\s*\([^)]+\)\s*$/g, '')
    .trim();
  return s;
}

function pickConciseStampRooms(domainGroups) {
  const picks = [];
  const seen = new Set();
  for (const grp of Array.isArray(domainGroups) ? domainGroups : []) {
    const candidates = (grp.items || [])
      .map((it) => shortenRoomForStamp(it?.sighting?.roomName || ''))
      .filter((name) => name && !seen.has(name.toLowerCase()));
    if (candidates.length === 0) continue;
    const concise = candidates.filter((c) => c.length <= 36);
    const chosen = concise.length > 0
      ? concise[0]
      : [...candidates].sort((a, b) => a.length - b.length)[0];
    seen.add(chosen.toLowerCase());
    picks.push({ name: chosen, order: Number(grp.order || 9), concise: chosen.length <= 36 });
  }
  picks.sort((a, b) => {
    if (a.concise !== b.concise) return a.concise ? -1 : 1;
    return a.order - b.order;
  });
  return picks.map((p) => p.name);
}

function cleanStampPaperTitle(paperTitle, fallbackShort) {
  let raw = String(paperTitle || '').trim();
  if (!raw) raw = String(fallbackShort || '').replace(/…+$/, '').trim();
  raw = raw.replace(/^[“"']+|[”"']+$/g, '').replace(/\.\s*$/, '').trim();
  if (!raw) return '';

  // Keep clean main title before a subtitle colon (e.g., "DROP: A Reading..." -> "DROP", "Show Your Work: ..." -> "Show Your Work")
  const colonIdx = raw.indexOf(':');
  if (colonIdx >= 2 && colonIdx <= 26) {
    const hook = raw.slice(0, colonIdx).trim();
    if (hook.length >= 2) return hook;
  }

  // Keep clean question main title before subtitle (e.g., "State of What Art? A Call for..." -> "State of What Art?")
  const qIdx = raw.indexOf('?');
  if (qIdx >= 8 && qIdx <= 30) {
    return raw.slice(0, qIdx + 1).trim();
  }

  // Never cut paper names in the middle with ellipses — return the complete title
  return raw;
}

function extractBackCoverHighlights(story) {
  const cards = Array.isArray(story?.cards) ? story.cards : [];
  const findKind = (k) => cards.find((c) => c.kind === k) || null;
  const year = Number(story?.year || 2026);
  const yearLabel = story?.yearLabel || String(year);
  const name = story?.researcher?.name || 'Researcher';
  const affiliation = story?.researcher?.affiliation || '';
  const initials =
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0].toUpperCase())
      .join('') || 'RW';

  const overviewCard = findKind('year_overview');
  const passportCard = findKind('research_passport');
  const sightingCard = findKind('unexpected_room');
  const breakoutCard = findKind('breakout');
  const evergreenCard = findKind('evergreen');
  const deepCutCard = findKind('deep_cut');
  const sleeperCard = findKind('sleeper_hit');
  const biggestHitCard = findKind('biggest_hit');
  const lexiconCard = findKind('linguistic_dna');
  const timelineCard = findKind('reunion') || findKind('new_collaboration');
  const archiveCard = findKind('back_catalog');
  const deskCard = findKind('on_your_desk');
  const shouldersCard = findKind('standing_on_shoulders');

  // 1. Global Reach
  const pVd = passportCard?.visualData || {};
  const rawCountries = Array.isArray(pVd.countries) ? pVd.countries : [];
  const countriesCount = Number(
    pVd.totalCountries || rawCountries.length || overviewCard?.visualData?.countriesCount || 0
  );
  const continentsCount = countUniqueContinents(rawCountries).count;
  const citiesCount = Number(
    pVd.totalCities || (Array.isArray(pVd.cities) ? pVd.cities.length : 0)
  );

  // 2. External Domains (institutional sightings only; exclude journals & dissertations)
  const sVd = sightingCard?.visualData || {};
  const rawBackSightings =
    Array.isArray(sVd.sightings) && sVd.sightings.length > 0
      ? sVd.sightings
      : sVd.roomName
        ? [{ roomName: sVd.roomName, kind: sVd.roomKind || 'institution', category: sVd.roomCategory || 'SIGHTING', location: sVd.roomLocation || null }]
        : [];
  const sightings = filterDomainSightings(rawBackSightings);
  const domainGroups = groupSightingsByType(sightings);
  const domainsCount = domainGroups.length;
  const stampRooms = pickConciseStampRooms(domainGroups);

  // 3. Breakout Surge
  let breakout = null;
  if (breakoutCard) {
    const bVd = breakoutCard.visualData || {};
    const stampTitle = cleanStampPaperTitle(bVd.paperTitle, bVd.shortTitle);
    const citesInY = Number(bVd.citationsInY || 0);
    const surgeRatio = Number(bVd.surgeRatio || 0);
    if (stampTitle) {
      breakout = {
        stampTitle,
        pubYear: bVd.publicationYear ? Number(bVd.publicationYear) : null,
        citationsInY: citesInY,
        surgeRatio,
      };
    }
  }

  // 4. Evergreen Classic
  let evergreen = null;
  if (evergreenCard) {
    const eVd = evergreenCard.visualData || {};
    const stampTitle = cleanStampPaperTitle(eVd.paperTitle, eVd.shortTitle);
    const consec = Number(eVd.consecutiveYears || 0);
    if (stampTitle) {
      evergreen = {
        stampTitle,
        pubYear: eVd.publicationYear ? Number(eVd.publicationYear) : null,
        consecutiveYears: consec,
        citationsInY: Number(eVd.citationsInY || 0),
      };
    }
  }

  // 5. Deep Cut
  let deepCut = null;
  if (deepCutCard) {
    const dVd = deepCutCard.visualData || {};
    const stampTitle = cleanStampPaperTitle(dVd.paperTitle, dVd.shortTitle);
    const pubYear = dVd.publicationYear ? Number(dVd.publicationYear) : null;
    const ageYears = Number(dVd.ageYears || (pubYear ? Math.max(1, year - pubYear) : 0));
    if (stampTitle) {
      deepCut = {
        stampTitle,
        pubYear,
        ageYears,
        citationsInY: Number(dVd.citationsInY || 0),
      };
    }
  }

  // 6. Sleeper Hit (conditional — only if card exists)
  let sleeper = null;
  if (sleeperCard) {
    const slVd = sleeperCard.visualData || {};
    const stampTitle = cleanStampPaperTitle(slVd.paperTitle, slVd.shortTitle);
    const pubYear = slVd.publicationYear ? Number(slVd.publicationYear) : null;
    const spanYears = Number(slVd.spanYears || slVd.ageYears || (pubYear ? Math.max(4, year - pubYear) : 0));
    if (stampTitle) {
      sleeper = {
        stampTitle,
        pubYear,
        spanYears,
        citationsInY: Number(slVd.citationsInY || 0),
      };
    }
  }

  // Optional Biggest Hit (fallback for sparse early-career profiles)
  let biggestHit = null;
  if (biggestHitCard) {
    const bhVd = biggestHitCard.visualData || {};
    const stampTitle = cleanStampPaperTitle(bhVd.paperTitle, bhVd.shortTitle);
    if (stampTitle) {
      biggestHit = {
        stampTitle,
        pubYear: bhVd.publicationYear ? Number(bhVd.publicationYear) : null,
        citationsInY: Number(bhVd.citationsInY || 0),
      };
    }
  }

  // 7. Signature Word (plain-English only, zero coined-term clutter or cryptic multipliers)
  const lVd = lexiconCard?.visualData || {};
  const wordleAnswer = String(lVd.lexiconWordle?.answer || '').trim();
  const topWords = (Array.isArray(lVd.petWords) ? [...lVd.petWords] : [])
    .sort((a, b) => Number(b.overIndexMultiple || b.count || 0) - Number(a.overIndexMultiple || a.count || 0))
    .slice(0, 3)
    .map((p) => ({
      word: String(p.word || ''),
      count: Number(p.count || 0),
    }))
    .filter((p) => p.word);
  const signatureWord = wordleAnswer || topWords[0]?.word || '';

  // 8 & 9. Co-Authors & Reunion (only if verified gap >= 2 yrs)
  const tVd = timelineCard?.visualData || {};
  const activeTimelines =
    Array.isArray(tVd.activeYearTimelines) && tVd.activeYearTimelines.length > 0
      ? tVd.activeYearTimelines
      : Array.isArray(tVd.careerCoauthorTimelines)
        ? tVd.careerCoauthorTimelines
        : [];
  const totalCoauthors = Number(
    tVd.totalActiveInY || activeTimelines.length || overviewCard?.visualData?.coauthorsCount || 0
  );
  const newCoauthors = Number(
    tVd.newCount ?? activeTimelines.filter((r) => Boolean(r.isNewInY)).length
  );
  const returningCoauthors = Math.max(0, totalCoauthors - newCoauthors);
  const candidateReunion =
    activeTimelines
      .filter((r) => r && r.name && Number(r.gapYears || 0) >= 2)
      .sort((a, b) => Number(b.gapYears || 0) - Number(a.gapYears || 0))[0] ||
    (tVd.coauthor && Number(tVd.gapYears || 0) >= 2
      ? { name: tVd.coauthor, gapYears: Number(tVd.gapYears || 0) }
      : null);
  const reunionRow = candidateReunion
    ? { name: String(candidateReunion.name).trim(), gapYears: Number(candidateReunion.gapYears || 0) }
    : null;

  // 10. Archive Reach
  let archive = null;
  if (archiveCard) {
    const aVd = archiveCard.visualData || {};
    const cohorts = Array.isArray(aVd.cohortSeries) ? aVd.cohortSeries : [];
    const activeYears = cohorts.filter((c) => Number(c?.count || 0) > 0).length;
    const sharePercent = Math.max(0, Math.min(100, Number(aVd.sharePercent || 0)));
    const totalLinks = Number(aVd.totalLinksCount || 0);
    const medianAge = Number(aVd.medianCitedAgeYears || 0);
    if (activeYears >= 2 || sharePercent > 0) {
      archive = {
        activeYears,
        sharePercent,
        totalLinks,
        medianAge,
      };
    }
  }

  // 11. On Your Desk & Standing on Shoulders (Outgoing)
  let onYourDesk = null;
  if (deskCard) {
    const dVd = deskCard.visualData || {};
    const topAuthorName = String(dVd.topAuthorName || '').trim();
    if (topAuthorName) {
      onYourDesk = {
        topAuthorName,
        isMutual: Boolean(dVd.topAuthorIsMutual),
        yourPapersCount: Number(dVd.yourPapersCitingTopCount || 0),
        theirWorksCount: Number(dVd.theirCitedWorksCount || 0),
        mutualCount: Array.isArray(dVd.mutualAuthors) ? dVd.mutualAuthors.length : 0,
      };
    }
  }
  let shoulders = null;
  if (shouldersCard) {
    const shVd = shouldersCard.visualData || {};
    const totalOut = Number(shVd.totalOutgoingLinks || 0);
    if (totalOut > 0) {
      shoulders = {
        totalOutgoingLinks: totalOut,
        medianRefAgeYears: Number(shVd.medianRefAgeYears || 0),
        earliestRefYear: Number(shVd.earliestRefYear || 0),
        latestRefYear: Number(shVd.latestRefYear || year),
      };
    }
  }

  // Sparse-profile Fallbacks (2026 Output & Top Citing Labs)
  const overviewPubs = Array.isArray(overviewCard?.visualData?.yearlyPubSeries)
    ? overviewCard.visualData.yearlyPubSeries
    : [];
  const pubsInY = Number(
    overviewCard?.visualData?.newPublications ||
      overviewPubs.find((p) => Number(p.year) === year)?.count ||
      0
  );
  const topInstitutions = (
    Array.isArray(overviewCard?.visualData?.topInstitutions)
      ? overviewCard.visualData.topInstitutions
      : Array.isArray(pVd.topInstitutions)
        ? pVd.topInstitutions
        : []
  )
    .map((inst) => shortenRoomForStamp(inst?.name || ''))
    .filter(Boolean)
    .slice(0, 3);

  return {
    storyId: story?.id || 'rw',
    name,
    affiliation,
    initials,
    year,
    yearLabel,
    callNumber: `${year}-${initials}`,
    countriesCount,
    continentsCount,
    citiesCount,
    domainsCount,
    stampRooms,
    sightingsCount: sightings.length,
    breakout,
    evergreen,
    deepCut,
    sleeper,
    biggestHit,
    signatureWord,
    topWords,
    totalCoauthors,
    newCoauthors,
    returningCoauthors,
    reunionRow,
    archive,
    onYourDesk,
    shoulders,
    pubsInY,
    topInstitutions,
  };
}

function buildPassportStamps(h) {
  const stamps = [];

  // 1. Global Reach Seal (Cobalt Circle)
  if (h.countriesCount >= 2) {
    stamps.push({
      id: 'global_reach',
      shape: 'circle',
      color: 'cobalt',
      top: h.continentsCount >= 2 ? `${h.continentsCount} CONTINENTS` : 'GLOBAL REACH',
      big: String(h.countriesCount),
      bigLabel: 'COUNTRIES',
      sub: h.citiesCount >= 5 ? `${h.citiesCount.toLocaleString()} CITIES` : `CITED IN ${h.year}`,
    });
  }

  // 2. External Domains Customs Visa (Vermilion Double-Frame Rect)
  if (h.domainsCount >= 1 && h.stampRooms.length > 0) {
    const domainHead =
      h.domainsCount >= 2
        ? `CROSSED INTO ${h.domainsCount} DOMAINS`
        : `OUTSIDE YOUR FIELD · ${h.year}`;
    const subRooms = h.stampRooms.slice(1, 3).join(' · ');
    stamps.push({
      id: 'domains',
      shape: 'visa',
      color: 'vermilion',
      top: domainHead,
      main: h.stampRooms[0],
      sub: subRooms || `${h.sightingsCount} EXTERNAL INSTITUTIONS`,
    });
  }

  // 3. Breakout Surge Stamp (Teal Express Airmail)
  if (h.breakout) {
    const surgeTxt =
      h.breakout.surgeRatio >= 1.5
        ? `${h.year} BREAKOUT · ${h.breakout.surgeRatio.toFixed(1)}× SURGE`
        : `${h.year} BREAKOUT SURGE`;
    stamps.push({
      id: 'breakout',
      shape: 'airmail',
      color: 'teal',
      top: surgeTxt,
      main: h.breakout.stampTitle,
      sub:
        h.breakout.citationsInY > 0
          ? `${h.breakout.citationsInY.toLocaleString()} CITATIONS IN ${h.year}`
          : `FASTEST JUMP OF ${h.year}`,
    });
  }

  // 4. Evergreen Classic Crest (Forest Green Shield)
  if (h.evergreen) {
    const mainTxt = h.evergreen.pubYear
      ? `${h.evergreen.stampTitle} (${h.evergreen.pubYear})`
      : h.evergreen.stampTitle;
    stamps.push({
      id: 'evergreen',
      shape: 'crest',
      color: 'forest',
      top: 'EVERGREEN CLASSIC',
      main: mainTxt,
      sub:
        h.evergreen.consecutiveYears >= 3
          ? `${h.evergreen.consecutiveYears} STRAIGHT YEARS CITED`
          : `CITED EVERY YEAR THROUGH ${h.year}`,
    });
  }

  // 5. Deep Cut Seal (Oxblood Oval)
  if (h.deepCut) {
    const mainTxt = h.deepCut.pubYear
      ? `${h.deepCut.stampTitle} (${h.deepCut.pubYear})`
      : h.deepCut.stampTitle;
    stamps.push({
      id: 'deep_cut',
      shape: 'oval',
      color: 'oxblood',
      top: h.deepCut.ageYears >= 2 ? `DEEP CUT · ${h.deepCut.ageYears} YEARS ON` : 'DEEP CUT',
      main: mainTxt,
      sub: `OLDEST WORK CITED IN ${h.year}`,
    });
  }

  // 6. Sleeper Hit Postmark (Plum — ONLY IF APPLICABLE)
  if (h.sleeper) {
    const mainTxt = h.sleeper.pubYear
      ? `${h.sleeper.stampTitle} (${h.sleeper.pubYear})`
      : h.sleeper.stampTitle;
    stamps.push({
      id: 'sleeper',
      shape: 'postmark',
      color: 'plum',
      top:
        h.sleeper.spanYears >= 4
          ? `SLEEPER HIT · WOKE UP ${h.sleeper.spanYears} YRS LATER`
          : 'SLEEPER HIT',
      main: mainTxt,
      sub:
        h.sleeper.citationsInY > 0
          ? `${h.sleeper.citationsInY.toLocaleString()} CITATIONS IN ${h.year}`
          : `RESURGENCE IN ${h.year}`,
    });
  }

  // 7. Signature Word Seal (Emerald Octagon — clean vocabulary highlight)
  if (h.signatureWord) {
    stamps.push({
      id: 'lexicon',
      shape: 'oct',
      color: 'emerald',
      top: `SIGNATURE WORD · ${h.year}`,
      main: `“${h.signatureWord}”`,
      sub: 'DISTINCTIVE VOCABULARY',
    });
  }

  // 8. Co-Authors Boarding Stamp (Brass Ticket — clean first-time/returning breakdown)
  if (h.totalCoauthors >= 2) {
    let subLine = `COLLABORATORS IN ${h.year}`;
    if (h.newCoauthors > 0 && h.returningCoauthors > 0) {
      subLine = `${h.newCoauthors} FIRST-TIME · ${h.returningCoauthors} RETURNING`;
    } else if (h.newCoauthors > 0 && h.returningCoauthors === 0) {
      subLine = `${h.newCoauthors} FIRST-TIME COLLABORATORS`;
    } else if (h.returningCoauthors > 0) {
      subLine = `${h.returningCoauthors} RETURNING COLLABORATORS`;
    }
    stamps.push({
      id: 'coauthors',
      shape: 'boarding',
      color: 'brass',
      top: `${h.year} CO-AUTHORS`,
      main: `${h.totalCoauthors} CO-AUTHORS`,
      sub: subLine,
    });
  }

  // 9. Reunion Endorsement Stamp (Terracotta — ONLY IF APPLICABLE, gap >= 2 yrs)
  if (h.reunionRow && h.reunionRow.name && h.reunionRow.gapYears >= 2) {
    stamps.push({
      id: 'reunion',
      shape: 'endorsement',
      color: 'terracotta',
      top: `REUNITED · ${h.reunionRow.gapYears}-YR GAP`,
      main: h.reunionRow.name,
      sub: `BACK TOGETHER IN ${h.year}`,
    });
  }

  // 10. Archive Reach Ledger Postmark (Slate)
  if (h.archive) {
    const recentPct = Math.max(0, 100 - h.archive.sharePercent);
    const mainTxt =
      h.archive.activeYears >= 2
        ? `${h.archive.activeYears} YEARS OF WORK CITED`
        : h.archive.sharePercent >= 45
          ? `${h.archive.sharePercent}% BACK CATALOG`
          : `${recentPct}% RECENT WORK`;
    const subParts = [];
    if (h.archive.activeYears >= 2) {
      if (h.archive.sharePercent >= 45) {
        subParts.push(`${h.archive.sharePercent}% BACK CATALOG`);
      } else {
        subParts.push(`${recentPct}% RECENT WORK`);
      }
    }
    if (h.archive.totalLinks > 0) {
      subParts.push(`${h.archive.totalLinks.toLocaleString()} CITATIONS`);
    } else if (h.archive.medianAge > 0) {
      subParts.push(`MEDIAN ${h.archive.medianAge} YRS OLD`);
    }
    stamps.push({
      id: 'archive',
      shape: 'ledger',
      color: 'slate',
      top: `ARCHIVE REACH · ${h.year}`,
      main: mainTxt,
      sub: subParts.join(' · ') || `CITED ACROSS ${h.year}`,
    });
  }

  // 11. On Your Desk Stamp (Cobalt)
  if (h.onYourDesk && stamps.length < 10) {
    const subParts = [];
    if (h.onYourDesk.isMutual) {
      subParts.push(`⇄ MUTUAL IN ${h.year}`);
    }
    if (h.onYourDesk.theirWorksCount > 0) {
      subParts.push(`${h.onYourDesk.theirWorksCount} ${h.onYourDesk.theirWorksCount === 1 ? 'PAPER' : 'PAPERS'} CITED`);
    }
    if (h.onYourDesk.yourPapersCount > 0 && !h.onYourDesk.isMutual) {
      subParts.push(`IN ${h.onYourDesk.yourPapersCount} OF YOUR STUDIES`);
    }
    stamps.push({
      id: 'on_your_desk',
      shape: 'pill',
      color: 'cobalt',
      top: `ON YOUR DESK · ${h.year}`,
      main: h.onYourDesk.topAuthorName.toUpperCase(),
      sub: subParts.join(' · ') || `MOST-CITED OUTSIDE VOICE`,
    });
  }

  // Sparse-profile clean fallbacks (ONLY if fewer than 5 primary stamps)
  if (stamps.length < 5 && h.biggestHit && !h.breakout && !h.evergreen && !h.deepCut && !h.sleeper) {
    stamps.push({
      id: 'biggest_hit',
      shape: 'oval',
      color: 'oxblood',
      top: `MOST CITED · ${h.year}`,
      main: h.biggestHit.pubYear
        ? `${h.biggestHit.stampTitle} (${h.biggestHit.pubYear})`
        : h.biggestHit.stampTitle,
      sub:
        h.biggestHit.citationsInY > 0
          ? `${h.biggestHit.citationsInY.toLocaleString()} CITATIONS IN ${h.year}`
          : `TOP STUDY IN ${h.year}`,
    });
  }
  if (stamps.length < 5 && h.pubsInY > 0) {
    stamps.push({
      id: 'output',
      shape: 'boarding',
      color: 'brass',
      top: `${h.year} OUTPUT`,
      main: `${h.pubsInY} NEW ${h.pubsInY === 1 ? 'PAPER' : 'PAPERS'}`,
      sub: `PUBLISHED IN ${h.year}`,
    });
  }
  if (stamps.length < 5 && h.topInstitutions.length > 0) {
    stamps.push({
      id: 'top_labs',
      shape: 'ledger',
      color: 'slate',
      top: `TOP CITING LABS · ${h.year}`,
      main: h.topInstitutions[0],
      sub: h.topInstitutions.slice(1, 3).join(' · ') || `ACTIVE READERS IN ${h.year}`,
    });
  }

  // Assign subtle alternating hand-stamped rotations & full-width symmetry for odd stamp counts (>= 5)
  const angles = [-3.6, 1.9, -1.8, 2.2, -2.1, 1.7, -1.6, 2.1, -1.4, 1.5];
  const isOddWide = stamps.length >= 5 && stamps.length % 2 === 1;
  return stamps.map((st, idx) => {
    const isLastOdd = isOddWide && idx === stamps.length - 1;
    return {
      ...st,
      wide: isLastOdd,
      angle: isLastOdd ? -0.7 : angles[idx % angles.length],
    };
  });
}

function buildBackCoverCaption(h) {
  const lines = [`My ${h.year} Research Wrapped (${h.name}):`];

  const reachParts = [];
  if (h.countriesCount >= 2) {
    reachParts.push(
      `Reached ${h.countriesCount} countries${h.continentsCount >= 2 ? ` across ${h.continentsCount} continents` : ''}${h.citiesCount >= 5 ? ` and ${h.citiesCount.toLocaleString()} cities` : ''}`
    );
  }
  if (h.domainsCount >= 1 && h.stampRooms.length > 0) {
    reachParts.push(
      `crossed into ${h.domainsCount} external ${h.domainsCount === 1 ? 'domain' : 'domains'} (${h.stampRooms.slice(0, 3).join(', ')})`
    );
  }
  if (reachParts.length > 0) lines.push(`• ${reachParts.join(' & ')}`);

  const paperParts = [];
  if (h.breakout) {
    paperParts.push(
      `${h.year} Breakout: "${h.breakout.stampTitle}"${h.breakout.surgeRatio >= 1.5 ? ` (${h.breakout.surgeRatio.toFixed(1)}× surge)` : ''}`
    );
  }
  if (h.evergreen) {
    paperParts.push(
      `Evergreen: "${h.evergreen.stampTitle}"${h.evergreen.consecutiveYears >= 3 ? ` (${h.evergreen.consecutiveYears} straight years)` : ''}`
    );
  }
  if (h.sleeper) {
    paperParts.push(
      `Sleeper Hit: "${h.sleeper.stampTitle}"${h.sleeper.spanYears >= 4 ? ` (woke up ${h.sleeper.spanYears} yrs later)` : ''}`
    );
  }
  if (h.deepCut && paperParts.length < 2) {
    paperParts.push(
      `Deep Cut: "${h.deepCut.stampTitle}"${h.deepCut.ageYears >= 2 ? ` (${h.deepCut.ageYears} years on)` : ''}`
    );
  }
  if (paperParts.length > 0) lines.push(`• ${paperParts.join(' · ')}`);

  const craftParts = [];
  if (h.signatureWord) {
    craftParts.push(`Signature word: "${h.signatureWord}"`);
  }
  if (h.totalCoauthors >= 2) {
    craftParts.push(
      `${h.totalCoauthors} co-authors${h.newCoauthors > 0 ? ` (${h.newCoauthors} first-time)` : ''}`
    );
  }
  if (h.reunionRow && h.reunionRow.gapYears >= 2) {
    craftParts.push(`Reunited with ${h.reunionRow.name} (${h.reunionRow.gapYears}-yr gap)`);
  }
  if (craftParts.length > 0) lines.push(`• ${craftParts.join(' · ')}`);

  if (h.archive && h.archive.activeYears >= 2) {
    const archiveShareNote =
      h.archive.sharePercent >= 45
        ? `${h.archive.sharePercent}% back catalog`
        : `${Math.max(0, 100 - h.archive.sharePercent)}% from recent work`;
    lines.push(
      `• Archive reach: ${h.archive.activeYears} years of work cited (${archiveShareNote})`
    );
  }
  if (h.onYourDesk) {
    lines.push(
      `• On my desk: ${h.onYourDesk.topAuthorName} (${h.onYourDesk.theirWorksCount} papers cited${h.onYourDesk.isMutual ? ', mutual in ' + h.year : ''})`
    );
  }
  if (h.shoulders && h.shoulders.earliestRefYear > 0) {
    lines.push(
      `• Reading horizon: ${h.shoulders.totalOutgoingLinks.toLocaleString()} references (${h.shoulders.earliestRefYear}–${h.shoulders.latestRefYear}, median ${h.shoulders.medianRefAgeYears <= 0 ? '<1' : h.shoulders.medianRefAgeYears} yrs)`
    );
  }

  return lines.join('\n');
}

function buildPassportStampHtml(st) {
  const wideCls = st.wide ? ' is-wide' : '';
  const mainLen = String(st.main || '').length;
  const titleLenCls =
    mainLen > 78
      ? ' is-title-xlong'
      : mainLen > 44
        ? ' is-title-long'
        : mainLen > 28
          ? ' is-title-med'
          : '';
  const rotStyle = `transform:rotate(${st.angle.toFixed(1)}deg);`;

  if (st.shape === 'circle') {
    return `
      <div class="bc-stamp bc-stamp-circle is-${escapeHtml(st.color)}${wideCls}" style="${rotStyle}" data-stamp-id="${escapeHtml(st.id)}">
        <div class="bc-stamp-ring">
          <span class="bc-stamp-mini">${escapeHtml(st.top)}</span>
          <strong class="bc-stamp-big">${escapeHtml(st.big)}</strong>
          <span class="bc-stamp-lbl">${escapeHtml(st.bigLabel)}</span>
          ${st.sub ? `<span class="bc-stamp-sub">${escapeHtml(st.sub)}</span>` : ''}
        </div>
      </div>
    `;
  }

  if (st.shape === 'visa') {
    return `
      <div class="bc-stamp bc-stamp-visa is-${escapeHtml(st.color)}${wideCls}" style="${rotStyle}" data-stamp-id="${escapeHtml(st.id)}">
        <div class="bc-stamp-visa-head">${escapeHtml(st.top)}</div>
        <div class="bc-stamp-main${titleLenCls}">${escapeHtml(st.main)}</div>
        ${st.sub ? `<div class="bc-stamp-sub">${escapeHtml(st.sub)}</div>` : ''}
      </div>
    `;
  }

  if (st.shape === 'airmail') {
    return `
      <div class="bc-stamp bc-stamp-airmail is-${escapeHtml(st.color)}${wideCls}" style="${rotStyle}" data-stamp-id="${escapeHtml(st.id)}">
        <div class="bc-stamp-airmail-bar" aria-hidden="true"></div>
        <span class="bc-stamp-mini">${escapeHtml(st.top)}</span>
        <strong class="bc-stamp-main${titleLenCls}">${escapeHtml(st.main)}</strong>
        ${st.sub ? `<span class="bc-stamp-sub">${escapeHtml(st.sub)}</span>` : ''}
      </div>
    `;
  }

  if (st.shape === 'crest') {
    return `
      <div class="bc-stamp bc-stamp-crest is-${escapeHtml(st.color)}${wideCls}" style="${rotStyle}" data-stamp-id="${escapeHtml(st.id)}">
        <span class="bc-stamp-mini">◆ ${escapeHtml(st.top)} ◆</span>
        <strong class="bc-stamp-main${titleLenCls}">${escapeHtml(st.main)}</strong>
        ${st.sub ? `<span class="bc-stamp-sub">${escapeHtml(st.sub)}</span>` : ''}
      </div>
    `;
  }

  if (st.shape === 'oval') {
    return `
      <div class="bc-stamp bc-stamp-oval is-${escapeHtml(st.color)}${wideCls}" style="${rotStyle}" data-stamp-id="${escapeHtml(st.id)}">
        <div class="bc-stamp-oval-inner">
          <span class="bc-stamp-mini">${escapeHtml(st.top)}</span>
          <strong class="bc-stamp-main${titleLenCls}">${escapeHtml(st.main)}</strong>
          ${st.sub ? `<span class="bc-stamp-sub">${escapeHtml(st.sub)}</span>` : ''}
        </div>
      </div>
    `;
  }

  if (st.shape === 'postmark') {
    return `
      <div class="bc-stamp bc-stamp-postmark is-${escapeHtml(st.color)}${wideCls}" style="${rotStyle}" data-stamp-id="${escapeHtml(st.id)}">
        <span class="bc-stamp-mini">${escapeHtml(st.top)}</span>
        <strong class="bc-stamp-main${titleLenCls}">${escapeHtml(st.main)}</strong>
        ${st.sub ? `<span class="bc-stamp-sub">${escapeHtml(st.sub)}</span>` : ''}
      </div>
    `;
  }

  if (st.shape === 'oct') {
    return `
      <div class="bc-stamp bc-stamp-oct is-${escapeHtml(st.color)}${wideCls}" style="${rotStyle}" data-stamp-id="${escapeHtml(st.id)}">
        <span class="bc-stamp-mini">${escapeHtml(st.top)}</span>
        <strong class="bc-stamp-term">${escapeHtml(st.main)}</strong>
        ${st.sub ? `<span class="bc-stamp-sub">${escapeHtml(st.sub)}</span>` : ''}
      </div>
    `;
  }

  if (st.shape === 'boarding') {
    return `
      <div class="bc-stamp bc-stamp-boarding is-${escapeHtml(st.color)}${wideCls}" style="${rotStyle}" data-stamp-id="${escapeHtml(st.id)}">
        <span class="bc-stamp-mini">${escapeHtml(st.top)}</span>
        <strong class="bc-stamp-main${titleLenCls}">${escapeHtml(st.main)}</strong>
        ${st.sub ? `<span class="bc-stamp-sub">${escapeHtml(st.sub)}</span>` : ''}
      </div>
    `;
  }

  if (st.shape === 'endorsement') {
    return `
      <div class="bc-stamp bc-stamp-endorsement is-${escapeHtml(st.color)}${wideCls}" style="${rotStyle}" data-stamp-id="${escapeHtml(st.id)}">
        <span class="bc-stamp-mini">${escapeHtml(st.top)}</span>
        <strong class="bc-stamp-main${titleLenCls}">${escapeHtml(st.main)}</strong>
        ${st.sub ? `<span class="bc-stamp-sub">${escapeHtml(st.sub)}</span>` : ''}
      </div>
    `;
  }

  return `
    <div class="bc-stamp bc-stamp-ledger is-${escapeHtml(st.color)}${wideCls}" style="${rotStyle}" data-stamp-id="${escapeHtml(st.id)}">
      <span class="bc-stamp-mini">${escapeHtml(st.top)}</span>
      <strong class="bc-stamp-main${titleLenCls}">${escapeHtml(st.main)}</strong>
      ${st.sub ? `<span class="bc-stamp-sub">${escapeHtml(st.sub)}</span>` : ''}
    </div>
  `;
}

function buildBackCoverPassportHtml(h) {
  const stamps = buildPassportStamps(h);
  const densityCls =
    stamps.length >= 9
      ? 'is-dense'
      : stamps.length >= 7
        ? 'is-standard'
        : stamps.length >= 5
          ? 'is-airy'
          : stamps.length <= 3
            ? 'is-sparse is-solo-col'
            : 'is-sparse';

  return `
    <div class="bc-passport-sheet">
      <div class="bc-pass-header">
        <span>RESEARCH PASSPORT · ${escapeHtml(String(h.year))} ENDORSEMENTS</span>
        <span>NO. RW-${escapeHtml(h.callNumber)}</span>
      </div>

      <div class="bc-pass-bearer">
        <div class="bc-pass-bearer-id">
          <span class="bc-pass-bearer-lbl">BEARER</span>
          <h2 class="bc-pass-bearer-name">${escapeHtml(h.name)}</h2>
        </div>
        <div class="bc-pass-bearer-meta">
          <span class="bc-pass-stamp-count">${stamps.length} ${stamps.length === 1 ? 'STAMP' : 'STAMPS'}</span>
          <span class="bc-pass-edition">EDITION ${escapeHtml(String(h.year))}</span>
        </div>
      </div>

      <div class="bc-pass-stamps-page ${densityCls}" data-stamp-count="${stamps.length}">
        ${stamps.map((st) => buildPassportStampHtml(st)).join('')}
      </div>
    </div>
  `;
}

function cleanEditorialDeck(text) {
  let s = String(text || '').trim();
  if (!s) return '';
  s = s.replace(/^(?:tap|click|spin|drag|zoom|hover)\b[^—–.\n]*?(?:—|–|\s-\s)\s*/i, '');
  s = s.replace(/\s*(?:—|–|\s-\s)?\s*(?:tap|click|flip|scroll|select|pick|spin)\b[^.\n]*[.!?]?\s*$/i, '').trim();
  if (/^(?:tap|click|flip|scroll|spin)\b/i.test(s)) return '';
  if (!s) return '';
  s = s.charAt(0).toUpperCase() + s.slice(1);
  if (!/[.!?…]$/.test(s)) s += '.';
  return s;
}

function getShareableIssueUrl(story) {
  if (!story?.id) return window.location.href;
  return `${window.location.origin}/issue/${encodeURIComponent(story.id)}`;
}

async function copyTextWithFallback(text) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  try {
    document.execCommand('copy');
  } finally {
    document.body.removeChild(ta);
  }
  return true;
}

async function shareEntireJournal(story, btnEl) {
  if (!story) return;
  const shareUrl = getShareableIssueUrl(story);
  const title = `${story.researcher?.name || 'Researcher'} — Research Wrapped ${story.year || FIXED_EDITION_YEAR}`;
  const shareText = `Flip through ${story.researcher?.name || 'my'} ${story.year || FIXED_EDITION_YEAR} Research Wrapped journal.`;

  let sharedNatively = false;
  if (
    typeof navigator.share === 'function' &&
    window.matchMedia &&
    window.matchMedia('(pointer: coarse)').matches
  ) {
    try {
      await navigator.share({ title, text: shareText, url: shareUrl });
      sharedNatively = true;
    } catch (err) {
      if (err && err.name === 'AbortError') return;
    }
  }

  if (!sharedNatively) {
    await copyTextWithFallback(shareUrl);
  }

  trackUsageEvent('share_click', {
    status: sharedNatively ? 'native' : 'copied',
    story,
  });

  if (btnEl) {
    const prevHtml = btnEl.innerHTML;
    btnEl.textContent = sharedNatively ? '✓ Shared!' : '✓ Link Copied!';
    btnEl.classList.add('is-copied');
    setTimeout(() => {
      btnEl.innerHTML = prevHtml;
      btnEl.classList.remove('is-copied');
    }, 1900);
  }
}

function buildShareableBackCoverHtml(card, story) {
  const h = extractBackCoverHighlights(story);
  return `
    <div class="page-backcover bc-theme-passport" id="page-backcover-root">
      <div class="bc-stage" id="backcover-stage">
        ${buildBackCoverPassportHtml(h)}
      </div>

      <div class="backcover-actions bc-bottom-bar">
        <button type="button" class="bc-action-btn is-primary is-share-hero" id="bc-share-journal">
          <svg class="bc-share-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M12 3v12" />
            <path d="m7 8 5-5 5 5" />
            <path d="M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6" />
          </svg>
          <span>Share Journal</span>
        </button>
        <div class="bc-secondary-row">
          <button type="button" class="bc-action-btn" id="bc-save-png">
            ↓ Save PNG
          </button>
          <button type="button" class="bc-action-btn" data-inline-flip="true">
            Index ↻
          </button>
          <button type="button" class="bc-action-btn" id="bc-new-issue">
            + New Issue
          </button>
        </div>
      </div>
    </div>
  `;
}

function buildCardFrontHtml(card, story) {
  const vd = card.visualData || {};
  const total = story.cards.length;
  const pageNumStr = padTwo(card.index + 1);
  const yearLabel = story.yearLabel || String(story.year || 2026);
  const sectionLabel = String(card.eyebrow || '')
    .replace(/^\d{4}\s*·\s*/i, '')
    .trim();

  // Interactive Reader Poll Quiz Gate (when present & not yet revealed)
  if (card.interactiveQuiz && !state.revealedQuizCardIds.has(card.id)) {
    return buildQuizGateHtml(card, pageNumStr, total, yearLabel);
  }

  // ── PAGE 1: MAGAZINE FRONT COVER (`year_overview`) — UNCLUTTERED HEAVY-STOCK COVER ──
  if (card.kind === 'year_overview') {
    const insideCards = story.cards.slice(1, story.cards.length - 1);
    const yr = story.year || 2026;

    const describeSightingCategoryHint = (cat, loc) => {
      const c = String(cat || '').toUpperCase();
      const city = loc ? String(loc).split(',')[0].trim() : '';
      if (c.includes('AEROSPACE') || c.includes('NATIONAL LAB') || c.includes('PHYSICS')) {
        return city ? `a national lab in ${city}` : 'a national physics lab';
      }
      if (c.includes('CULTURE') || c.includes('MEDIA') || c.includes('MUSEUM')) {
        return city ? `a cultural institution in ${city}` : 'the world of art, music & media';
      }
      if (c.includes('BIOTECH') || c.includes('PHARMA')) {
        return 'a biotech & genomics lab';
      }
      if (c.includes('POLICY') || c.includes('GOVERNMENT') || c.includes('LAW')) {
        return 'a public policy & finance institution';
      }
      if (c.includes('CLIMATE') || c.includes('EARTH')) {
        return 'an earth & climate research center';
      }
      if (c.includes('ONCOLOGY') || c.includes('CLINICAL')) {
        return city ? `a hospital ward in ${city}` : 'clinical medicine & oncology';
      }
      if (c.includes('JOURNAL')) {
        return 'flagship interdisciplinary journals';
      }
      return city ? `an unexpected lab in ${city}` : 'an unexpected discipline';
    };

    const buildCoverLine = (c) => {
      const cvd = c.visualData || {};
      switch (c.kind) {
        case 'research_passport': {
          const totalC = Number(cvd.totalCountries || (Array.isArray(cvd.countries) ? cvd.countries.length : 0));
          const totalCities = Number(cvd.totalCities || (Array.isArray(cvd.cities) ? cvd.cities.length : 0));
          const cList = Array.isArray(cvd.countries) ? cvd.countries : [];
          const leadCountry = cList[0]?.country || '';
          return {
            question:
              totalC >= 8
                ? `How did your research reach ${totalC.toLocaleString()} countries in ${yr}?`
                : leadCountry && totalC >= 4
                  ? `Where across ${totalC.toLocaleString()} nations did your work land in ${yr}?`
                  : `Where across the globe did your work travel in ${yr}?`,
            statement:
              totalC >= 5 && totalCities >= 10
                ? `${totalC.toLocaleString()} countries, ${totalCities.toLocaleString()} cities — your ${yr} global footprint`
                : totalC >= 3
                  ? `Labs across ${totalC.toLocaleString()} countries built on your work in ${yr}`
                  : `Where across the globe your work traveled in ${yr}`,
            priority: 4,
          };
        }
        case 'unexpected_room': {
          const sightings = (Array.isArray(cvd.sightings) ? cvd.sightings : []).filter(
            (s) => s?.kind !== 'venue' && s?.kind !== 'dissertation' && !/JOURNAL|DISSERTATION/i.test(String(s?.category || ''))
          );
          const domainCats = [];
          const seenCat = new Set();
          for (const s of sightings) {
            const cat = String(s.category || '').toUpperCase();
            if (cat && !seenCat.has(cat)) {
              seenCat.add(cat);
              domainCats.push({ cat, loc: s.location || '' });
            }
          }
          let stmt = 'The unexpected domains your papers crossed into';
          let quest = 'Which unexpected domains did your papers cross into?';
          if (domainCats.length >= 2) {
            const a = describeSightingCategoryHint(domainCats[0].cat, domainCats[0].loc);
            const b = describeSightingCategoryHint(domainCats[1].cat, '');
            stmt = `From ${a} to ${b}: where your work landed`;
            quest = `How did your papers end up in ${a} and ${b}?`;
          } else if (domainCats.length === 1) {
            const a = describeSightingCategoryHint(domainCats[0].cat, domainCats[0].loc);
            stmt = `How your research crossed into ${a}`;
            quest = `Which paper landed inside ${a} this year?`;
          }
          return { question: quest, statement: stmt, priority: domainCats.length >= 2 ? 2 : 3 };
        }
        case 'linguistic_dna': {
          const wLen = Number(
            cvd.lexiconWordle?.wordLength || cvd.lexiconWordle?.answer?.length || 0
          );
          return {
            question:
              wLen >= 4
                ? `What ${wLen}-letter word couldn’t you stop using in ${yr}?`
                : `Which signature words defined your ${yr} writing?`,
            statement:
              wLen >= 4
                ? `The ${wLen}-letter word that kept slipping into your ${yr} titles`
                : `The signature words that kept slipping into your ${yr} titles`,
            priority: 3,
          };
        }
        case 'secret_superfan': {
          const rawCountry = String(cvd.country || '').trim();
          const countryWithArticle = /^(united states|united kingdom|netherlands|czech republic|united arab emirates|philippines)$/i.test(rawCountry)
            ? `the ${rawCountry}`
            : rawCountry;
          const citingCnt = Number(cvd.citingPapersCount || 0);
          const citedCnt = Number(cvd.distinctCitedCount || 0);
          return {
            question:
              countryWithArticle && citedCnt >= 2
                ? `Who in ${countryWithArticle} built on ${citedCnt} of your papers in ${yr}?`
                : 'Which researcher kept returning to your work all year?',
            statement:
              countryWithArticle && citingCnt >= 3
                ? `One researcher in ${countryWithArticle} cited your work across ${citingCnt} studies`
                : citedCnt >= 2
                  ? `The researcher who cited ${citedCnt} of your papers this year`
                  : `The researcher who kept returning to your work in ${yr}`,
            priority: 5,
          };
        }
        case 'deep_cut': {
          const pubYr = cvd.publicationYear || '';
          const ageYrs = Number(cvd.ageYears || 0);
          return {
            question: pubYr
              ? `Which ${pubYr} paper of yours is still refusing to leave ${yr} bibliographies?`
              : 'Which older paper refused to fade away?',
            statement:
              pubYr && ageYrs >= 5
                ? `Still alive after ${ageYrs} years: the ${pubYr} paper refusing to fade`
                : 'An older paper of yours that still refuses to fade',
            priority: 3,
          };
        }
        case 'reunion': {
          const gap = Number(
            cvd.gapYears ||
              (Array.isArray(cvd.activeYearTimelines)
                ? cvd.activeYearTimelines.find((t) => (t.gapYears || 0) >= 2)?.gapYears
                : 0) ||
              0
          );
          return {
            question:
              gap >= 2
                ? `Who broke a ${gap}-year silence to rejoin your byline in ${yr}?`
                : 'Who rejoined your byline this year?',
            statement:
              gap >= 2
                ? `A ${gap}-year silence broken: the collaborator who returned in ${yr}`
                : 'Returning collaborators — and first-time bylines',
            priority: 5,
          };
        }
        case 'new_collaboration': {
          const newCnt = Number(cvd.newCount || 0);
          return {
            question:
              newCnt >= 2
                ? `Who were the ${newCnt} first-time co-authors who joined your byline?`
                : 'Who joined your byline for the first time this year?',
            statement:
              newCnt >= 2
                ? `${newCnt} first-time co-authors who joined your ${yr} byline`
                : 'Returning collaborators — and first-time bylines',
            priority: 6,
          };
        }
        case 'breakout': {
          const pYr = cvd.publicationYear || '';
          const ratio = Number(cvd.surgeRatio || 0);
          return {
            question: ratio >= 1.5
              ? `Which ${pYr ? `${pYr} ` : ''}paper surged ${ratio.toFixed(1)}× in ${yr}?`
              : `Which ${pYr ? `${pYr} ` : ''}paper broke out in ${yr}?`,
            statement: ratio >= 1.5
              ? `The ${pYr ? `${pYr} ` : ''}paper that surged ${ratio.toFixed(1)}× in ${yr}`
              : `Your fastest-surging paper of ${yr}`,
            priority: ratio >= 1.5 ? 1 : 2,
          };
        }
        case 'sleeper_hit': {
          const pYr = cvd.publicationYear || '';
          const span = Number(cvd.spanYears || 0);
          return {
            question: span >= 4
              ? `Which ${pYr} paper woke up ${span} years later?`
              : `Which earlier paper suddenly woke up in ${yr}?`,
            statement: span >= 4
              ? `The ${pYr} sleeper that woke up ${span} years later`
              : `The quiet paper that resurged in ${yr}`,
            priority: 2,
          };
        }
        case 'evergreen': {
          const yrs = Number(cvd.consecutiveYears || 0);
          return {
            question: yrs >= 4
              ? `Which classic has stayed cited for ${yrs} straight years?`
              : `Which perennial paper never went out of print?`,
            statement: yrs >= 4
              ? `The perennial classic cited ${yrs} years straight`
              : `Your most durable perennial paper`,
            priority: 6,
          };
        }
        case 'back_catalog': {
          const pct = Number(cvd.sharePercent || 0);
          const recentPct = Math.max(0, 100 - pct);
          const yrsCount = Array.isArray(cvd.cohortSeries)
            ? cvd.cohortSeries.filter((c) => Number(c?.count || 0) > 0).length
            : 0;
          return {
            question: pct >= 55
              ? `Why did ${pct}% of ${yr} citations go to your archive?`
              : pct < 40
                ? `Why did recent work drive ${recentPct}% of your ${yr} citations?`
                : `Which publication years drove your ${yr} citations?`,
            statement: pct >= 55
              ? `${pct}% of your ${yr} citations went to papers 5+ years old`
              : pct < 40
                ? `${recentPct}% of your ${yr} citations went to recent work${yrsCount >= 3 ? ` across ${yrsCount} cited years` : ''}`
                : `Citations spanning ${yrsCount || 'multiple'} publication years in ${yr}`,
            priority: 6,
          };
        }
        case 'on_your_desk': {
          const mutualCnt = Array.isArray(cvd.mutualAuthors) ? cvd.mutualAuthors.length : 0;
          return {
            question: `Which outside researcher lived on your desk in ${yr}?`,
            statement:
              mutualCnt > 0
                ? `Who you cited most in ${yr} — plus ${mutualCnt} mutual ${mutualCnt === 1 ? 'voice' : 'voices'}`
                : `The outside voice you built on most across ${yr}`,
            priority: 7,
          };
        }
        case 'standing_on_shoulders': {
          const earliest = cvd.earliestRefYear || '';
          return {
            question: `How far back did your ${yr} bibliography reach?`,
            statement: earliest
              ? `References stretching back to ${earliest} — age, rarity & reading diet`
              : `Age, rarity, and reading diet across your ${yr} references`,
            priority: 7,
          };
        }
        case 'biggest_hit':
        case 'new_release': {
          const pYr = cvd.publicationYear || '';
          return {
            question: pYr
              ? `Which ${pYr} paper became your most-visited touchstone of ${yr}?`
              : `Which paper anchored your citations in ${yr}?`,
            statement: pYr
              ? `The ${pYr} paper that anchored your ${yr} citation map`
              : `The standout paper anchoring your ${yr} citations`,
            priority: 5,
          };
        }
        case 'research_games': {
          const dom = cvd.games?.mini?.domainLabel || '';
          const mini = cvd.games?.mini;
          const pCnt = mini
            ? [...(mini.across || []), ...(mini.down || [])].filter((cl) => cl.isPersonal).length
            : 0;
          return {
            question: dom
              ? `Can you crack your personal ${dom} Sunday Mini?`
              : `Can you crack your personal ${yr} crossword?`,
            statement:
              dom && pCnt >= 2
                ? `Your ${dom} Sunday Mini — ${pCnt} clues from your own archive`
                : `Your personal ${yr} Sunday Mini`,
            priority: 7,
          };
        }
        default:
          return {
            question: `What stood out most across your ${yr} archive?`,
            statement: `Standout moments across your ${yr} archive`,
            priority: 8,
          };
      }
    };

    const hooks = insideCards
      .map((c) => ({ index: c.index, ...buildCoverLine(c) }))
      .sort((a, b) => a.priority - b.priority)
      .slice(0, 4);

    // Pick a bold collector cover stock deterministically per researcher name
    const coverThemeCls = getCoverThemeClass(story);

    // Keep exactly ONE lead cover-line as a question; all others crisp non-clickable print cover-lines
    const hooksHtml = hooks
      .map(
        (h, idx) => `
          <div class="cover-hook-row${idx === 0 ? ' is-lead' : ''}">
            <span class="cover-hook-q">${escapeHtml(idx === 0 ? h.question : h.statement)}</span>
          </div>
        `
      )
      .join('');

    return `
      <div class="page-cover page-cover-teaser ${coverThemeCls}">
        <div class="cover-masthead-title">RESEARCH WRAPPED</div>
        <div class="cover-masthead-year">${escapeHtml(String(yr))}</div>
        <div class="cover-masthead-hairline"></div>

        <div class="cover-hero-zone">
          <h1 class="cover-subject-name">${escapeHtml(story.researcher.name)}</h1>
        </div>

        ${
          hooks.length > 0
            ? `
          <div class="cover-hooks-section">
            <div class="cover-hooks-list">${hooksHtml}</div>
          </div>
        `
            : ''
        }
      </div>
    `;
  }

  // ── PAGE 2: CARTOGRAPHIC ATLAS WITH MAPLIBRE 3D GLOBE (`research_passport`) ──
  if (card.kind === 'research_passport') {
    const targetYr = Number(story.year || 2026);
    const countries = Array.isArray(vd.countries) ? vd.countries : [];
    const totalCountries = Number(vd.totalCountries || countries.length || 0);
    const totalContinents = countUniqueContinents(countries).count;
    const totalCities = Number(vd.totalCities || (Array.isArray(vd.cities) ? vd.cities.length : 0));
    const displayedCities = Array.isArray(vd.cities) ? vd.cities.length : totalCities;
    const farCountryLower = String(vd.farthestLab?.farthestCountry || '').trim().toLowerCase();
    const mentionsFarthestDistance = (txt) => {
      const s = String(txt || '');
      if (/farthest|far south|far north|far east|far west|kilometers|kilometer|\bkm\b|miles away/i.test(s)) return true;
      if (farCountryLower && s.toLowerCase().includes(farCountryLower)) return true;
      return false;
    };
    const topCountryNames = countries.slice(0, 3).map((c) => c.country).filter(Boolean);
    const topPhrase =
      topCountryNames.length >= 3
        ? `${topCountryNames[0]}, ${topCountryNames[1]}, and ${topCountryNames[2]}`
        : topCountryNames.join(' and ');
    const globeHeadline = mentionsFarthestDistance(card.headline)
      ? `Your work reached ${totalCountries.toLocaleString()} countries${totalContinents >= 2 ? ` across ${totalContinents} continents` : ''} in ${targetYr}.`
      : card.headline;
    const rawGlobeDeck = cleanEditorialDeck(card.conciseBody);
    const globeDeck =
      !rawGlobeDeck || mentionsFarthestDistance(rawGlobeDeck) || (totalContinents >= 2 && !/continent/i.test(rawGlobeDeck))
        ? totalContinents >= 2 && totalCities >= 5 && topPhrase
          ? `Citing teams across ${totalContinents} continents and ${totalCities.toLocaleString()} cities — led by ${topPhrase}.`
          : totalCities >= 5 && topPhrase
            ? `Citing teams across ${totalCities.toLocaleString()} cities — led by ${topPhrase}.`
            : totalContinents >= 2 && topPhrase
              ? `Labs across ${totalContinents} continents — led by ${topPhrase}.`
              : topPhrase
                ? `Labs across ${topPhrase} built on your work in ${targetYr}.`
                : ''
        : rawGlobeDeck;
    const badgeParts = [`🌍 ${totalCountries} COUNTRIES`];
    if (totalContinents >= 2) badgeParts.push(`${totalContinents} CONTINENTS`);
    if (displayedCities > 0) badgeParts.push(`${displayedCities} CITIES`);

    return `
      <div class="page-globe">
        <div class="globe-header-zone">
          <h2 class="globe-headline">${escapeHtml(globeHeadline)}</h2>
          ${globeDeck ? `<p class="globe-deck">${escapeHtml(globeDeck)}</p>` : ''}
        </div>

        <div class="globe-canvas-stage">
          <div id="maplibre-globe-container" class="maplibre-globe-container" aria-label="Interactive 3D Earth globe"></div>
          <div id="globe-zoom-badge" class="globe-overlay-badge">${escapeHtml(badgeParts.join(' · '))}</div>
          <div class="globe-zoom-controls" aria-label="Map zoom controls">
            <button type="button" id="globe-zoom-in" class="globe-zoom-btn" title="Zoom in (+)">+</button>
            <button type="button" id="globe-zoom-out" class="globe-zoom-btn" title="Zoom out (−)">−</button>
            <button type="button" id="globe-zoom-reset" class="globe-zoom-btn" title="Reset global view">🌍</button>
          </div>
        </div>

        ${buildPageFolioBottom(card.index, total)}
      </div>
    `;
  }

  // ── PAGE 3: WILD CROSSOVER DIAGONAL DIPTYCH (`unexpected_connection`) ──
  if (card.kind === 'unexpected_connection') {
    const distantField = vd.distantField || 'Uncharted Territory';
    const workA = vd.workATitle || vd.citedTitle || card.back?.papers?.find((p) => p.role === 'researcher_work')?.title || 'Your Research Study';
    const workB = vd.workBTitle || vd.citingTitle || card.back?.papers?.find((p) => p.role !== 'researcher_work')?.title || 'Cross-Disciplinary Study';
    const variantClass = card.index % 2 === 0 ? 'variant-vermilion' : '';

    return `
      <div class="page-crossover">
        <div class="crossover-top-half">
          ${buildPageFolioTop(pageNumStr, sectionLabel || 'CROSS-FIELD DISPATCH', yearLabel)}
          <div class="crossover-badge-home">THE PLOT TWIST</div>
          <h2 class="crossover-headline">${escapeHtml(card.headline)}</h2>
          <div class="crossover-work-card">
            <div class="crossover-work-label">YOUR WORK · ORIGIN</div>
            <div class="crossover-work-title">“${escapeHtml(truncateText(workA, 110))}”</div>
          </div>
        </div>

        <div class="crossover-divider-bridge">
          <span class="crossover-bridge-pill">⇄ BRIDGED INTO</span>
        </div>

        <div class="crossover-bottom-half ${variantClass}">
          <div class="crossover-distant-kicker">UNEXPECTED DESTINATION</div>
          <div class="crossover-distant-field">${escapeHtml(distantField)}</div>
          <p class="crossover-deck">${escapeHtml(card.conciseBody)}</p>
          <div class="crossover-citing-card">
            <div class="crossover-work-label">${escapeHtml(yearLabel)} CITING STUDY</div>
            <div class="crossover-work-title">“${escapeHtml(truncateText(workB, 115))}”</div>
          </div>
          ${buildPageFolioBottom(card.index, total, 'Field Distance Diagram')}
        </div>
      </div>
    `;
  }

  // ── PAGE 3: IN DIALOGUE — AIRY ALLUVIAL CITATION FLOW INFOGRAPHIC (`secret_superfan`) ──
  if (card.kind === 'secret_superfan') {
    const sfName = vd.superfanName || 'Top Reader';
    const sfInst = [vd.institution, vd.country && !String(vd.institution || '').includes(vd.country) ? vd.country : '']
      .filter(Boolean)
      .join(' · ');
    const targetYr = story.year || 2026;
    const links = Array.isArray(vd.bipartiteLinks) ? vd.bipartiteLinks : [];
    const model = buildDialogueGraphModel(links, card.back?.papers, story.researcher.canonicalUrl);

    const displayCitingCount = Math.max(Number(vd.citingPapersCount || 0), model.allStudies.length, 1);
    const displayCitedCount = Math.max(Number(vd.distinctCitedCount || 0), model.allCited.length, 1);
    const displayLinkCount = Math.max(model.edges.length, displayCitingCount, displayCitedCount);

    if (isCardShowingCurtain(card, story)) {
      const revealKey = getTrajectoryRevealKey(card, story);
      const studiesPhrase = `${displayCitingCount} ${displayCitingCount === 1 ? 'study connects' : 'studies connect'}`;
      const papersPhrase =
        displayCitedCount === 1 ? 'one of your papers' : `${displayCitedCount} of your papers`;
      return `
        <div class="page-superfan page-dialogue is-infographic-stage is-curtain-mode">
          <div class="trajectory-curtain" id="trajectory-reveal-curtain" data-reveal-key="${escapeHtml(revealKey)}" role="button" tabindex="0" aria-label="Reveal who was in dialogue with your work">
            <div class="trajectory-curtain-top">
              <span class="trajectory-curtain-badge">IN DIALOGUE · ${escapeHtml(String(targetYr))}</span>
              <span class="trajectory-curtain-rule" aria-hidden="true"></span>
            </div>

            <div class="trajectory-curtain-main">
              <h2 class="trajectory-curtain-headline">${displayCitingCount >= 2 ? 'One researcher kept returning to your work.' : 'One researcher built deeply on your archive.'}</h2>
              <span class="trajectory-curtain-divider" aria-hidden="true"></span>
              <p class="trajectory-curtain-def">
                <strong>In Dialogue</strong> spotlights the researcher whose ${escapeHtml(String(targetYr))} work built on your archive most closely — tracing how their ${escapeHtml(studiesPhrase)} to ${escapeHtml(papersPhrase)}.
              </p>
            </div>

            <div class="trajectory-curtain-footer">
              <button type="button" class="trajectory-reveal-btn" id="trajectory-reveal-btn">
                Reveal Dialogue <span aria-hidden="true">→</span>
              </button>
            </div>
          </div>
        </div>
      `;
    }

    const topCited = model.flowRight[0] || null;
    const defaultTraceMsg = topCited
      ? `Most cited: “${truncateText(topCited.title, 48)}” (${topCited.citingStudies.length} ${topCited.citingStudies.length === 1 ? 'study' : 'studies'})`
      : '';

    return `
      <div class="page-superfan page-dialogue is-infographic-stage">
        <div class="dialogue-body">
          <div class="dialogue-header">
            <span class="dialogue-eyebrow">IN DIALOGUE · ${escapeHtml(String(targetYr))}</span>
            <h2 class="dialogue-name">${escapeHtml(sfName)}</h2>
            ${sfInst ? `<div class="dialogue-inst">${escapeHtml(sfInst)}</div>` : ''}
          </div>

          <div class="dialogue-kpi-strip">
            <div class="dc-stat-cell">
              <span class="dc-stat-val">${displayCitingCount}</span>
              <span class="dc-stat-lbl">THEIR ${escapeHtml(String(targetYr))} STUDIES</span>
            </div>
            <div class="dc-stat-cell is-accent">
              <span class="dc-stat-val">${displayLinkCount}</span>
              <span class="dc-stat-lbl">CITATION LINKS</span>
            </div>
            <div class="dc-stat-cell">
              <span class="dc-stat-val">${displayCitedCount}</span>
              <span class="dc-stat-lbl">OF YOUR PAPERS</span>
            </div>
          </div>

          <div class="paper-graph-stage dialogue-flow-stage">
            ${buildDialogueAlluvialSvg(model, sfName, targetYr, {
              citing: displayCitingCount,
              cited: displayCitedCount,
            })}
            <div class="paper-graph-readout" id="dialogue-flow-readout" data-default-msg="${escapeHtml(defaultTraceMsg)}">${escapeHtml(defaultTraceMsg)}</div>
          </div>
        </div>
        ${buildPageFolioBottom(card.index, total)}
      </div>
    `;
  }

  // ── PAGE 5: WORDS USED OFTEN — SWISS TYPOGRAPHY LEXICON SPECIMEN + WORDLE REVEAL (`linguistic_dna`) ──
  if (card.kind === 'linguistic_dna') {
    return buildLexiconPageHtml(card, story, pageNumStr, total, yearLabel);
  }

  // ── PAGE 6: FULL-YEAR INTERACTIVE COLLABORATION TIMELINE (`reunion` & `new_collaboration`) ──
  if (card.kind === 'reunion' || card.kind === 'new_collaboration') {
    const targetYr = Number(vd.targetYear || story.year || 2026);
    const timelines =
      Array.isArray(vd.activeYearTimelines) && vd.activeYearTimelines.length > 0
        ? vd.activeYearTimelines
        : Array.isArray(vd.careerCoauthorTimelines)
          ? vd.careerCoauthorTimelines
          : [];

    const bounds = getTimelineYearBounds(timelines, targetYr);
    const isComebackRow = (r) =>
      Number(r.gapYears || 0) >= 2 || Boolean(r.isReunion && (r.years?.length || 0) >= 2);
    const comebacksCount = timelines.filter(isComebackRow).length;
    const newCount = timelines.filter((r) => Boolean(r.isNewInY)).length;
    const returningCount = timelines.filter((r) => !r.isNewInY && !isComebackRow(r)).length;

    const featuredRow = timelines[0] || null;
    const featuredPapers =
      featuredRow && featuredRow.papersByYear
        ? featuredRow.papersByYear[targetYr] || featuredRow.papersByYear[String(targetYr)] || []
        : [];
    const defaultInspectorHtml =
      featuredRow && featuredPapers.length > 0
        ? `
          <div class="inspector-paper-heading">${escapeHtml(
            `${featuredRow.name} · ${targetYr} (${featuredPapers.length} joint ${featuredPapers.length === 1 ? 'paper' : 'papers'})`
          )}</div>
          <div class="inspector-paper-list">
            ${featuredPapers
              .map(
                (p) =>
                  `<a class="inspector-paper-link" href="${escapeHtml(p.url || '#')}" target="_blank" rel="noopener noreferrer">• ${escapeHtml(p.title)} ↗</a>`
              )
              .join('')}
          </div>
        `
        : '';

    const folioSection =
      card.kind === 'reunion'
        ? `${targetYr} · COLLABORATION REUNION`
        : `${targetYr} · COLLABORATION TIMELINE`;

    const shortYr = String(targetYr).slice(-2);
    const collabDeck = cleanEditorialDeck(card.conciseBody);

    return `
      <div class="page-reunion page-collab-timeline">
        ${buildPageFolioTop(pageNumStr, folioSection, yearLabel)}
        <div class="collab-timeline-body">
          <div class="collab-header-block">
            <h2 class="collab-headline">${escapeHtml(card.headline)}</h2>
            ${collabDeck ? `<p class="collab-deck">${escapeHtml(collabDeck)}</p>` : ''}
          </div>

          <div class="timeline-hero-panel" data-figure-scope="true">
            <div class="timeline-filter-bar" role="tablist" aria-label="Filter collaborators">
              <button type="button" class="tl-filter-btn is-active" data-tl-filter="all">All (${timelines.length})</button>
              ${
                comebacksCount > 0
                  ? `<button type="button" class="tl-filter-btn" data-tl-filter="comebacks"><i class="tl-swatch tl-swatch-comeback"></i>Comebacks (${comebacksCount})</button>`
                  : ''
              }
              ${
                returningCount > 0
                  ? `<button type="button" class="tl-filter-btn" data-tl-filter="returning"><i class="tl-swatch tl-swatch-streak"></i>Returning (${returningCount})</button>`
                  : ''
              }
              ${
                newCount > 0
                  ? `<button type="button" class="tl-filter-btn" data-tl-filter="new"><i class="tl-swatch tl-swatch-new"></i>New ’${escapeHtml(shortYr)} (${newCount})</button>`
                  : ''
              }
            </div>

            <div class="timeline-scroll-viewport" id="timeline-scroll-viewport">
              <div id="timeline-rows-host">
                ${buildAnnotatedYearTimelineRowsSvg(timelines, targetYr, bounds.minY, bounds.maxY)}
              </div>
            </div>

            <div class="timeline-axis-sticky">
              ${buildTimelineStickyAxisSvg(targetYr, bounds.minY, bounds.maxY)}
            </div>

            <div class="timeline-front-inspector" data-inspector>${defaultInspectorHtml}</div>
          </div>
        </div>
        ${buildPageFolioBottom(card.index, total, 'Yearly Mix & Newcomers')}
      </div>
    `;
  }

  // ── PAGE 6: FIELD SIGHTINGS — CENTERED INTERACTIVE PIE CHART + ON-CLICK PAPER DRAWER (`unexpected_room`) ──
  if (card.kind === 'unexpected_room') {
    const targetYr = Number(story.year || 2026);
    const rawSightings = Array.isArray(vd.sightings) && vd.sightings.length > 0 ? vd.sightings : [];
    const fallbackSighting = {
      roomName: vd.roomName || 'External Institution',
      kind: vd.roomKind || 'institution',
      category: vd.roomCategory || 'UNEXPECTED INSTITUTION',
      location: vd.roomLocation || null,
      citedTitle: vd.workATitle || card.back?.papers?.find((p) => p.role === 'researcher_work')?.title || 'Your Study',
      citedYear: vd.workAYear || null,
      citedUrl: vd.workAUrl || card.back?.papers?.find((p) => p.role === 'researcher_work')?.url || story.researcher.canonicalUrl,
      citingTitle: vd.workBTitle || card.back?.papers?.find((p) => p.role !== 'researcher_work')?.title || 'Citing Study',
      citingUrl: vd.workBUrl || card.back?.papers?.find((p) => p.role !== 'researcher_work')?.url || story.researcher.canonicalUrl,
      citingVenue: vd.citingVenue || null,
    };
    const filteredDomain = filterDomainSightings(rawSightings);
    const sightings = filteredDomain.length > 0 ? filteredDomain : filterDomainSightings([fallbackSighting]);
    const finalSightings = sightings.length > 0 ? sightings : [fallbackSighting];
    const groups = groupSightingsByType(finalSightings);
    const totalS = finalSightings.length;
    const sortedBySize = [...groups].sort((a, b) => b.items.length - a.items.length);
    const topGroup = sortedBySize[0] || null;
    const topPct = topGroup && totalS > 0 ? Math.round((topGroup.items.length / totalS) * 100) : 0;
    const distinctCitedPapers = new Set(
      finalSightings.map((s) => String(s?.citedTitle || '').trim().toLowerCase()).filter(Boolean)
    ).size;
    const subheadDomains = sortedBySize
      .slice(0, 3)
      .map((g) => g.shortLabel.toUpperCase())
      .join(' · ');

    const conciseTitle =
      groups.length >= 2
        ? `Spotted across ${groups.length} external domains.`
        : `Where your work landed outside your field.`;
    const defaultReadout = topGroup
      ? `Top domain: ${topGroup.label} · ${topGroup.items.length} ${topGroup.items.length === 1 ? 'sighting' : 'sightings'} (${topPct}%)`
      : '';

    return `
      <div class="page-sighting is-pie-stage" id="page-sighting-root">
        <div class="sighting-body sighting-pie-body">
          <div class="sighting-pie-head">
            <span class="sighting-kicker">OUTSIDE YOUR FIELD · ${escapeHtml(String(targetYr))}</span>
            <h2 class="sighting-headline">${escapeHtml(conciseTitle)}</h2>
            ${subheadDomains ? `<div class="sighting-subhead">${escapeHtml(subheadDomains)}</div>` : ''}
          </div>

          <div class="sighting-kpi-strip">
            <div class="dc-stat-cell is-accent">
              <span class="dc-stat-val">${groups.length}</span>
              <span class="dc-stat-lbl">EXTERNAL ${groups.length === 1 ? 'DOMAIN' : 'DOMAINS'}</span>
            </div>
            <div class="dc-stat-cell">
              <span class="dc-stat-val">${totalS}</span>
              <span class="dc-stat-lbl">CITING INSTITUTIONS</span>
            </div>
            <div class="dc-stat-cell">
              <span class="dc-stat-val">${Math.max(1, distinctCitedPapers)}</span>
              <span class="dc-stat-lbl">OF YOUR PAPERS</span>
            </div>
          </div>

          <div class="paper-graph-stage sighting-chart-plate">
            <div class="sighting-pie-stage-wrap" id="sighting-pie-host">
              ${buildSightingsPieChartSvg(groups, totalS, null)}
            </div>
            ${defaultReadout ? `<div class="paper-graph-readout" id="sighting-pie-readout">${escapeHtml(defaultReadout)}</div>` : ''}
            <div class="sighting-sector-drawer" id="sighting-sector-drawer" hidden></div>
          </div>
        </div>
        ${buildPageFolioBottom(card.index, total)}
      </div>
    `;
  }

  // ── UNIFIED GRAPH-FIRST SPREAD: DEEP CUT / SLEEPER / BREAKOUT / EVERGREEN ──
  if (
    card.kind === 'deep_cut' ||
    card.kind === 'sleeper_hit' ||
    card.kind === 'breakout' ||
    card.kind === 'evergreen'
  ) {
    const targetYr = Number(story.year || 2026);
    const pubYr =
      vd.publicationYear || card.back?.papers?.find((p) => p.role === 'researcher_work')?.year || '';
    const ageYrs = vd.ageYears || (pubYr ? Math.max(1, targetYr - Number(pubYr)) : '');
    const paperTitle =
      vd.paperTitle ||
      vd.shortTitle ||
      card.back?.papers?.find((p) => p.role === 'researcher_work')?.title ||
      card.headline;
    const paperUrl =
      vd.paperUrl ||
      card.back?.papers?.find((p) => p.role === 'researcher_work')?.url ||
      story.researcher.canonicalUrl;
    const venueName = vd.venue ? String(vd.venue).trim() : '';
    const coauthors = Array.isArray(vd.coauthors) ? vd.coauthors.filter(Boolean) : [];
    const series = Array.isArray(vd.annualSeries) ? vd.annualSeries : [];
    const citingCount = Array.isArray(vd.allCitingWorksInY) ? vd.allCitingWorksInY.length : 0;

    const citesInY = Number(
      vd.citationsInY ||
        citingCount ||
        (series.length > 0 ? series[series.length - 1]?.count : 0) ||
        0
    );
    const peakPt = series.reduce(
      (best, pt) => (Number(pt.count || 0) >= Number(best?.count || -1) ? pt : best),
      null
    );
    const seriesSum = series.reduce((acc, pt) => acc + Number(pt.count || 0), 0);
    const rawLifetime =
      typeof vd.lifetimeCitations === 'number' && vd.lifetimeCitations > 0
        ? vd.lifetimeCitations
        : 0;
    const lifetimeVal = Math.max(rawLifetime, seriesSum, citesInY);
    const lifetimeLabel =
      rawLifetime >= seriesSum && rawLifetime > 0
        ? 'ALL-TIME CITATIONS'
        : 'INDEXED CITATIONS';

    const themeByKind = {
      deep_cut: {
        cls: 'is-kind-deepcut',
        kicker: ageYrs ? `DEEP CUT · ${ageYrs} YEARS ON` : 'DEEP CUT',
        lineColor: '#132a1e',
        accentColor: '#c9361c',
        peakColor: '#a66e14',
        paperBg: '#f6f0e1',
      },
      sleeper_hit: {
        cls: 'is-kind-sleeper',
        kicker: vd.spanYears ? `SLEEPER HIT · ${vd.spanYears}-YEAR RESURGENCE` : 'SLEEPER HIT',
        lineColor: '#36215c',
        accentColor: '#c9361c',
        peakColor: '#9b6a15',
        paperBg: '#f4f1f8',
      },
      breakout: {
        cls: 'is-kind-breakout',
        kicker: card.highlightStat?.value
          ? `BREAKOUT · ${String(card.highlightStat.value).toUpperCase()}`
          : 'BREAKOUT SURGE',
        lineColor: '#0e4a38',
        accentColor: '#c9361c',
        peakColor: '#b57b1b',
        paperBg: '#f1f7f4',
      },
      evergreen: {
        cls: 'is-kind-evergreen',
        kicker: card.highlightStat?.value
          ? `EVERGREEN · ${String(card.highlightStat.value).toUpperCase()}`
          : 'EVERGREEN CLASSIC',
        lineColor: '#1b3d2b',
        accentColor: '#c9361c',
        peakColor: '#a66e14',
        paperBg: '#f2f6f0',
      },
    };
    const theme = themeByKind[card.kind] || themeByKind.deep_cut;
    const revealKey = getTrajectoryRevealKey(card, story);

    if (isCardShowingCurtain(card, story)) {
      const surgeRatio = Number(vd.surgeRatio || 0);
      const consecYrs = Number(vd.consecutiveYears || 0);
      const curtainMetaByKind = {
        deep_cut: {
          badge: `THE DEEP CUT · ${targetYr}`,
          term: 'Deep Cut',
          headline: `One of your oldest papers is still being cited.`,
          definition: `A <strong>Deep Cut</strong> is the earliest study in your archive that new ${targetYr} research still builds on${ageYrs ? ` — ${ageYrs} ${ageYrs === 1 ? 'year' : 'years'} after publication` : ''}.`,
        },
        evergreen: {
          badge: `THE EVERGREEN · ${targetYr}`,
          term: 'Evergreen',
          headline: `One paper has stayed cited year after year.`,
          definition: `An <strong>Evergreen</strong> is your perennial classic — cited without interruption${consecYrs >= 3 ? ` for ${consecYrs} straight years through ${targetYr}` : ` through ${targetYr}`}.`,
        },
        breakout: {
          badge: `THE BREAKOUT · ${targetYr}`,
          term: 'Breakout',
          headline: `One paper surged faster than anything else this year.`,
          definition: `A <strong>Breakout</strong> is the study with your sharpest citation jump in ${targetYr}${surgeRatio >= 1.5 ? ` — climbing ${surgeRatio.toFixed(1)}× over ${targetYr - 1}` : ''}.`,
        },
        sleeper_hit: {
          badge: `THE SLEEPER HIT · ${targetYr}`,
          term: 'Sleeper Hit',
          headline: `One older paper went quiet — then suddenly woke up.`,
          definition: `A <strong>Sleeper Hit</strong> is an earlier study${pubYr ? ` from ${pubYr}` : ''} that sparked a sudden wave of new citations in ${targetYr} after quieter years.`,
        },
      };
      const cm = curtainMetaByKind[card.kind] || curtainMetaByKind.deep_cut;

      return `
        <div class="page-paper-graph is-curtain-mode ${theme.cls}">
          <div class="trajectory-curtain" id="trajectory-reveal-curtain" data-reveal-key="${escapeHtml(revealKey)}" role="button" tabindex="0" aria-label="${escapeHtml(`Reveal your ${cm.term} paper`)}">
            <div class="trajectory-curtain-top">
              <span class="trajectory-curtain-badge">${escapeHtml(cm.badge)}</span>
              <span class="trajectory-curtain-rule" aria-hidden="true"></span>
            </div>

            <div class="trajectory-curtain-main">
              <h2 class="trajectory-curtain-headline">${escapeHtml(cm.headline)}</h2>
              <span class="trajectory-curtain-divider" aria-hidden="true"></span>
              <p class="trajectory-curtain-def">${cm.definition}</p>
            </div>

            <div class="trajectory-curtain-footer">
              <button type="button" class="trajectory-reveal-btn" id="trajectory-reveal-btn">
                Reveal ${escapeHtml(cm.term)} <span aria-hidden="true">→</span>
              </button>
            </div>
          </div>
        </div>
      `;
    }

    const metaParts = [];
    if (venueName) metaParts.push(truncateText(venueName, 36));
    if (coauthors.length > 0) {
      metaParts.push(
        `With ${coauthors.slice(0, 4).join(', ')}${coauthors.length > 4 ? ` +${coauthors.length - 4}` : ''}`
      );
    }

    const defaultReadout =
      peakPt && peakPt.count > 0
        ? Number(peakPt.year) === targetYr
          ? `Peak year: ${peakPt.count} citations in ${targetYr} (all-time high)`
          : `Peak: ${peakPt.count} citations in ${peakPt.year} · ${citesInY} in ${targetYr}`
        : `${citesInY} citations in ${targetYr}`;

    return `
      <div class="page-paper-graph ${theme.cls}">
        <div class="paper-graph-body">
          <div class="paper-graph-header">
            <span class="paper-graph-kicker">${escapeHtml(theme.kicker)}</span>
            <a class="paper-graph-title" href="${escapeHtml(paperUrl)}" target="_blank" rel="noopener noreferrer">
              “${escapeHtml(paperTitle)}” <span class="paper-graph-arrow">↗</span>
            </a>
            ${
              metaParts.length > 0
                ? `<div class="paper-graph-meta">${escapeHtml(metaParts.join(' · '))}</div>`
                : ''
            }
          </div>

          <div class="deepcut-dossier-stats paper-graph-stats">
            <div class="dc-stat-cell">
              <span class="dc-stat-val">${escapeHtml(String(pubYr || '—'))}</span>
              <span class="dc-stat-lbl">PUBLISHED</span>
            </div>
            <div class="dc-stat-cell is-accent">
              <span class="dc-stat-val">${citesInY.toLocaleString()}</span>
              <span class="dc-stat-lbl">${escapeHtml(String(targetYr))} CITATIONS</span>
            </div>
            <div class="dc-stat-cell">
              <span class="dc-stat-val">${peakPt && peakPt.count > 0 ? peakPt.count.toLocaleString() : '—'}</span>
              <span class="dc-stat-lbl">${peakPt && peakPt.count > 0 ? `TOP YEAR (${peakPt.year})` : 'TOP YEAR'}</span>
            </div>
            <div class="dc-stat-cell">
              <span class="dc-stat-val">${lifetimeVal.toLocaleString()}</span>
              <span class="dc-stat-lbl">${lifetimeLabel}</span>
            </div>
          </div>

          <div class="paper-graph-stage" data-figure-scope="true">
            ${buildPaperTimelineChartSvg(series, {
              targetYear: targetYr,
              pubYear: pubYr,
              citationsInY: citesInY,
              lineColor: theme.lineColor,
              accentColor: theme.accentColor,
              peakColor: theme.peakColor,
              paperBg: theme.paperBg,
            })}
            <div class="paper-graph-readout" data-inspector>${escapeHtml(defaultReadout)}</div>
          </div>
        </div>
        ${buildPageFolioBottom(card.index, total)}
      </div>
    `;
  }

  // ── PAGE 8: SUNDAY GAMES & DIVERSIONS (`research_games`) ──
  if (card.kind === 'research_games') {
    return buildGamesPageHtml(card, story, pageNumStr, total, yearLabel);
  }

  // ── PAGE 9 (FINAL PAGE): COLLECTOR'S SHAREABLE BACK COVER (`recap`) WITH 4-WAY EDITION SWITCHER ──
  if (card.kind === 'recap' || card.layout === 'recap_grid') {
    return buildShareableBackCoverHtml(card, story);
  }

  // ── ARCHIVE / BACK CATALOG SPREAD (`back_catalog`) — PURE INFOGRAPHIC FRONT (NO PAPERS) ──
  if (card.kind === 'back_catalog') {
    const targetYr = Number(story.year || 2026);
    const sharePct = Math.max(0, Math.min(100, Number(vd.sharePercent || 0)));
    const recentPct = Math.max(0, 100 - sharePct);
    const cutoffYr = Number(vd.cutoffYear || targetYr - 5);
    const hasMedianAge =
      vd.medianCitedAgeYears !== undefined &&
      vd.medianCitedAgeYears !== null &&
      Number.isFinite(Number(vd.medianCitedAgeYears));
    const medianAge = hasMedianAge ? Math.max(0, Number(vd.medianCitedAgeYears)) : 0;
    const medianAgeDisplay = hasMedianAge
      ? medianAge === 0
        ? '< 1 YR'
        : medianAge === 1
          ? '1 YR'
          : `${medianAge} YRS`
      : '—';
    const cohorts = Array.isArray(vd.cohortSeries) ? vd.cohortSeries : [];
    const activeCohorts = cohorts.filter((c) => Number(c?.count || 0) > 0);
    const activeCitedYearsCount = activeCohorts.length;
    const earliestCitedYr =
      activeCohorts.length > 0
        ? Math.min(...activeCohorts.map((c) => Number(c.pubYear || targetYr)))
        : cutoffYr + 1;
    const totalLinks = Number(vd.totalLinksCount || 0);
    const oldLinks = Number(vd.oldLinksCount || 0);
    const recentLinks = totalLinks > 0 ? Math.max(0, totalLinks - oldLinks) : 0;
    const peakCohort = cohorts.reduce(
      (best, c) => (Number(c.count || 0) > Number(best?.count || -1) ? c : best),
      null
    );

    const olderSpanLabel =
      earliestCitedYr < cutoffYr ? `${earliestCitedYr}–${cutoffYr}` : String(cutoffYr);
    const archiveDeckText =
      sharePct >= 55
        ? `${sharePct}% came from papers 5+ years old — your back catalog is still doing the heavy lifting.`
        : sharePct >= 40
          ? `A balanced mix: ${sharePct}% from older papers (${olderSpanLabel}) and ${recentPct}% from recent work.`
          : oldLinks > 0 || (totalLinks === 0 && sharePct > 0)
            ? `${recentPct}% came from recent work (${cutoffYr + 1}–${targetYr}), with ${oldLinks > 0 ? `${oldLinks.toLocaleString()} ${oldLinks === 1 ? 'citation' : 'citations'}` : `${sharePct}%`} still reaching back to ${olderSpanLabel}.`
            : `All ${totalLinks > 0 ? `${totalLinks.toLocaleString()} ` : ''}${targetYr} citations went to recent work (${earliestCitedYr}–${targetYr}) across ${activeCitedYearsCount || 'multiple'} publication years.`;

    const defaultCohortReadout = peakCohort
      ? `Most-cited year: ${peakCohort.pubYear} · ${Number(peakCohort.count || 0).toLocaleString()} citations in ${targetYr}`
      : '';

    // Fallback pure donut infographic if older stored story lacks cohortSeries
    const fallbackDonutSvg = (() => {
      const r = 74;
      const circ = 2 * Math.PI * r;
      const oldDash = (sharePct / 100) * circ;
      const newDash = circ - oldDash;
      const centerPct = sharePct >= 45 ? sharePct : recentPct;
      const centerLbl = sharePct >= 45 ? `FROM ${olderSpanLabel}` : `FROM ${cutoffYr + 1}–${targetYr}`;
      const centerFill = sharePct >= 45 ? '#132a1e' : '#d9381e';
      return `
        <svg viewBox="0 0 360 220" class="figure-svg is-hero-chart" role="img" aria-label="Citation age share donut chart">
          <circle cx="180" cy="110" r="${r}" fill="none" stroke="#d9381e" stroke-width="26" />
          <circle cx="180" cy="110" r="${r}" fill="none" stroke="#132a1e" stroke-width="26"
                  stroke-dasharray="${oldDash.toFixed(1)} ${newDash.toFixed(1)}"
                  transform="rotate(-90 180 110)" />
          <text x="180" y="106" text-anchor="middle" font-family="Instrument Serif, Georgia, serif" font-size="34" fill="${centerFill}">${centerPct}%</text>
          <text x="180" y="126" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="8.5" font-weight="700" letter-spacing="1" fill="#5e5a52">${escapeHtml(centerLbl)}</text>
        </svg>
      `;
    })();

    const hasOldSegment = totalLinks > 0 ? oldLinks > 0 : sharePct > 0;
    const hasRecentSegment = totalLinks > 0 ? recentLinks > 0 : recentPct > 0;
    const splitBarInnerHtml =
      hasOldSegment && hasRecentSegment
        ? `<span class="archive-split-old" style="width:${Math.max(3, sharePct)}%;"></span>
           <span class="archive-split-new" style="width:${Math.max(3, recentPct)}%;"></span>`
        : hasOldSegment
          ? `<span class="archive-split-old" style="width:100%;"></span>`
          : `<span class="archive-split-new" style="width:100%;"></span>`;

    return `
      <div class="page-archive is-infographic-stage" id="page-archive-root">
        <div class="archive-info-body">
          <div class="archive-info-header">
            <span class="archive-info-kicker">THE ARCHIVE · ${escapeHtml(String(targetYr))}</span>
            <h2 class="archive-info-title">Where Your ${escapeHtml(String(targetYr))} Citations Come From</h2>
            <p class="archive-info-deck">${escapeHtml(archiveDeckText)}</p>
          </div>

          <div class="archive-kpi-strip">
            <div class="dc-stat-cell is-accent">
              <span class="dc-stat-val">${activeCitedYearsCount > 0 ? activeCitedYearsCount : '—'}</span>
              <span class="dc-stat-lbl">YEARS OF WORK CITED</span>
            </div>
            <div class="dc-stat-cell">
              <span class="dc-stat-val">${escapeHtml(medianAgeDisplay)}</span>
              <span class="dc-stat-lbl">MEDIAN PAPER AGE</span>
            </div>
            <div class="dc-stat-cell">
              <span class="dc-stat-val">${peakCohort ? escapeHtml(String(peakCohort.pubYear)) : escapeHtml(String(cutoffYr))}</span>
              <span class="dc-stat-lbl">${peakCohort ? `MOST-CITED YEAR (${Number(peakCohort.count || 0).toLocaleString()})` : 'ARCHIVE CUTOFF'}</span>
            </div>
          </div>

          <div class="archive-split-card">
            <div class="archive-split-bar" role="img" aria-label="${sharePct}% back catalog vs ${recentPct}% recent work">
              ${splitBarInnerHtml}
            </div>
            <div class="archive-split-legend">
              <span><i class="arch-dot is-old"></i>${escapeHtml(olderSpanLabel)} · <strong>${sharePct}%</strong>${totalLinks > 0 ? ` (${oldLinks.toLocaleString()})` : ''}</span>
              <span><i class="arch-dot is-new"></i>${escapeHtml(String(cutoffYr + 1))}–${escapeHtml(String(targetYr))} · <strong>${recentPct}%</strong>${totalLinks > 0 ? ` (${recentLinks.toLocaleString()})` : ''}</span>
            </div>
          </div>

          <div class="paper-graph-stage archive-chart-stage" id="archive-chart-stage">
            ${
              cohorts.length > 0
                ? `<div class="archive-svg-host" id="archive-svg-host">
                     ${buildArchiveCohortBarChartSvg(cohorts, targetYr, {
                       hero: true,
                       cutoffYear: cutoffYr,
                       totalLinksCount: totalLinks,
                     })}
                   </div>
                   <div class="paper-graph-readout" id="archive-chart-readout">${escapeHtml(defaultCohortReadout)}</div>
                   <div class="archive-year-drawer" id="archive-year-drawer" hidden></div>`
                : fallbackDonutSvg
            }
          </div>
        </div>
        ${buildPageFolioBottom(card.index, total)}
      </div>
    `;
  }

  // ── ON YOUR DESK (`on_your_desk`) — OUTGOING INFLUENCE ALLUVIAL FLOW + MUTUAL STRIP ──
  if (card.kind === 'on_your_desk') {
    const targetYr = Number(story.year || 2026);
    const topName = vd.topAuthorName || 'Top Influence';
    const topInst = [
      vd.topAuthorInstitution,
      vd.topAuthorCountry && !String(vd.topAuthorInstitution || '').includes(vd.topAuthorCountry)
        ? vd.topAuthorCountry
        : '',
    ]
      .filter(Boolean)
      .join(' · ');
    const isMutual = Boolean(vd.topAuthorIsMutual);
    const links = Array.isArray(vd.bipartiteLinks) ? vd.bipartiteLinks : [];
    const model = buildDialogueGraphModel(links, card.back?.papers, story.researcher.canonicalUrl);
    const yourPapersCnt = Math.max(Number(vd.yourPapersCitingTopCount || 0), model.allStudies.length, 1);
    const theirWorksCnt = Math.max(Number(vd.theirCitedWorksCount || 0), model.allCited.length, 1);
    const totalLinkCnt = Math.max(Number(vd.totalLinksToTopCount || 0), model.edges.length, yourPapersCnt, theirWorksCnt);
    const mutuals = Array.isArray(vd.mutualAuthors) ? vd.mutualAuthors : [];

    if (isCardShowingCurtain(card, story)) {
      const revealKey = getTrajectoryRevealKey(card, story);
      return `
        <div class="page-superfan page-dialogue page-desk is-infographic-stage is-curtain-mode">
          <div class="trajectory-curtain" id="trajectory-reveal-curtain" data-reveal-key="${escapeHtml(revealKey)}" role="button" tabindex="0" aria-label="Reveal who was on your desk">
            <div class="trajectory-curtain-top">
              <span class="trajectory-curtain-badge">ON YOUR DESK · ${escapeHtml(String(targetYr))}</span>
              <span class="trajectory-curtain-rule" aria-hidden="true"></span>
            </div>

            <div class="trajectory-curtain-main">
              <h2 class="trajectory-curtain-headline">${yourPapersCnt >= 2 ? 'One outside researcher kept showing up in your references.' : 'One outside researcher anchored your references.'}</h2>
              <span class="trajectory-curtain-divider" aria-hidden="true"></span>
              <p class="trajectory-curtain-def">
                <strong>On Your Desk</strong> flips the lens to your outgoing citations — spotlighting who you built on most across your ${escapeHtml(String(targetYr))} work.
              </p>
            </div>

            <div class="trajectory-curtain-footer">
              <button type="button" class="trajectory-reveal-btn" id="trajectory-reveal-btn">
                Reveal Influence <span aria-hidden="true">→</span>
              </button>
            </div>
          </div>
        </div>
      `;
    }

    const topCited = model.flowRight[0] || null;
    const defaultTraceMsg = topCited
      ? `Most cited: “${truncateText(topCited.title, 48)}” (${topCited.citingStudies.length} of your papers)`
      : '';

    const mutualNamesPreview = mutuals
      .slice(0, 3)
      .map((m) => m.name)
      .join(' · ');
    const mutualExtra = mutuals.length > 3 ? ` +${mutuals.length - 3}` : '';

    return `
      <div class="page-superfan page-dialogue page-desk is-infographic-stage">
        <div class="dialogue-body">
          <div class="dialogue-header">
            <div class="desk-eyebrow-row">
              <span class="dialogue-eyebrow">ON YOUR DESK · ${escapeHtml(String(targetYr))}</span>
              ${isMutual ? `<span class="desk-mutual-pill">⇄ MUTUAL IN ${escapeHtml(String(targetYr))}</span>` : ''}
            </div>
            <h2 class="dialogue-name">${escapeHtml(topName)}</h2>
            ${topInst ? `<div class="dialogue-inst">${escapeHtml(topInst)}</div>` : ''}
          </div>

          <div class="dialogue-kpi-strip">
            <div class="dc-stat-cell">
              <span class="dc-stat-val">${yourPapersCnt}</span>
              <span class="dc-stat-lbl">YOUR ${escapeHtml(String(targetYr))} ${yourPapersCnt === 1 ? 'PAPER' : 'PAPERS'}</span>
            </div>
            <div class="dc-stat-cell is-accent">
              <span class="dc-stat-val">${totalLinkCnt}</span>
              <span class="dc-stat-lbl">OUTGOING LINKS</span>
            </div>
            <div class="dc-stat-cell">
              <span class="dc-stat-val">${theirWorksCnt}</span>
              <span class="dc-stat-lbl">THEIR ${theirWorksCnt === 1 ? 'PAPER' : 'PAPERS'} CITED</span>
            </div>
          </div>

          <div class="paper-graph-stage dialogue-flow-stage">
            ${buildDialogueAlluvialSvg(model, topName, targetYr, {
              citing: yourPapersCnt,
              cited: theirWorksCnt,
              mode: 'outgoing',
            })}
            <div class="paper-graph-readout" id="dialogue-flow-readout" data-default-msg="${escapeHtml(defaultTraceMsg)}">${escapeHtml(defaultTraceMsg)}</div>
          </div>

          ${
            mutuals.length > 0
              ? `<button type="button" class="desk-mutual-strip" data-inline-flip="true" title="See mutual citations in Details">
                   <span class="desk-mutual-strip-tag">⇄ MUTUAL (${mutuals.length})</span>
                   <span class="desk-mutual-strip-names">${escapeHtml(mutualNamesPreview + mutualExtra)}</span>
                 </button>`
              : ''
          }
        </div>
        ${buildPageFolioBottom(card.index, total)}
      </div>
    `;
  }

  // ── STANDING ON SHOULDERS (`standing_on_shoulders`) — OUTGOING AGE HISTOGRAM + OLDEST & RAREST ──
  if (card.kind === 'standing_on_shoulders') {
    const targetYr = Number(story.year || 2026);
    const cutoffYr = Number(vd.cutoffYear || targetYr - 5);
    const totalOut = Number(vd.totalOutgoingLinks || 0);
    const fresh2YrPct = Math.max(0, Math.min(100, Number(vd.fresh2YrSharePercent || 0)));
    const hasMedianAge =
      vd.medianRefAgeYears !== undefined &&
      vd.medianRefAgeYears !== null &&
      Number.isFinite(Number(vd.medianRefAgeYears));
    const medianAge = hasMedianAge ? Math.max(0, Number(vd.medianRefAgeYears)) : 0;
    const medianAgeDisplay = hasMedianAge
      ? medianAge === 0
        ? '< 1 YR'
        : medianAge === 1
          ? '1 YR'
          : `${medianAge} YRS`
      : '—';
    const hasIncomingMedian =
      vd.incomingMedianAgeYears !== undefined &&
      vd.incomingMedianAgeYears !== null &&
      Number.isFinite(Number(vd.incomingMedianAgeYears));
    const incomingMedian = hasIncomingMedian ? Number(vd.incomingMedianAgeYears) : null;
    const cohorts = Array.isArray(vd.cohortSeries) ? vd.cohortSeries : [];
    const activeCohorts = cohorts.filter((c) => Number(c?.count || 0) > 0);
    const earliestYr = Number(vd.earliestRefYear || activeCohorts[0]?.pubYear || targetYr);
    const latestYr = Number(vd.latestRefYear || activeCohorts[activeCohorts.length - 1]?.pubYear || targetYr);
    const oldestRef = vd.oldestReference || null;
    const rarestRef = vd.rarestFind || null;

    if (isCardShowingCurtain(card, story)) {
      const revealKey = getTrajectoryRevealKey(card, story);
      return `
        <div class="page-archive page-shoulders is-infographic-stage is-curtain-mode">
          <div class="trajectory-curtain" id="trajectory-reveal-curtain" data-reveal-key="${escapeHtml(revealKey)}" role="button" tabindex="0" aria-label="Reveal your reading horizon">
            <div class="trajectory-curtain-top">
              <span class="trajectory-curtain-badge">STANDING ON SHOULDERS · ${escapeHtml(String(targetYr))}</span>
              <span class="trajectory-curtain-rule" aria-hidden="true"></span>
            </div>

            <div class="trajectory-curtain-main">
              <h2 class="trajectory-curtain-headline">How far back — and how far off the beaten path — did you read?</h2>
              <span class="trajectory-curtain-divider" aria-hidden="true"></span>
              <p class="trajectory-curtain-def">
                <strong>Standing on Shoulders</strong> maps the age and rarity of every paper you cited in ${escapeHtml(String(targetYr))}.
              </p>
            </div>

            <div class="trajectory-curtain-footer">
              <button type="button" class="trajectory-reveal-btn" id="trajectory-reveal-btn">
                Reveal Horizon <span aria-hidden="true">→</span>
              </button>
            </div>
          </div>
        </div>
      `;
    }

    const shouldersDeckText =
      fresh2YrPct >= 50
        ? `${fresh2YrPct}% of your references were published in ${targetYr - 2}–${targetYr} — riding the bleeding edge.`
        : medianAge >= 7
          ? `Median reference age: ${medianAge} yrs — anchored in lasting foundations.`
          : incomingMedian !== null && Math.abs(incomingMedian - medianAge) >= 1
            ? `Spanned ${earliestYr}–${latestYr} · you cite ${medianAge < incomingMedian ? 'younger' : 'older'} than you’re cited (${medianAge} vs ${incomingMedian} yrs).`
            : `Spanned ${earliestYr}–${latestYr} across ${activeCohorts.length || 'multiple'} publication years.`;

    const peakCohort = cohorts.reduce(
      (best, c) => (Number(c.count || 0) > Number(best?.count || -1) ? c : best),
      null
    );
    const defaultCohortReadout = peakCohort
      ? `Peak reference year: ${peakCohort.pubYear} · ${Number(peakCohort.count || 0).toLocaleString()} references`
      : '';

    const kpi3Val = oldestRef ? String(oldestRef.publicationYear) : `${fresh2YrPct}%`;
    const kpi3Lbl = oldestRef
      ? `OLDEST REFERENCE (${oldestRef.ageYears} YRS)`
      : `FROM ${targetYr - 2}–${targetYr}`;

    return `
      <div class="page-archive page-shoulders is-infographic-stage" id="page-shoulders-root">
        <div class="archive-info-body">
          <div class="archive-info-header">
            <span class="archive-info-kicker">STANDING ON SHOULDERS · ${escapeHtml(String(targetYr))}</span>
            <h2 class="archive-info-title">What You Built On in ${escapeHtml(String(targetYr))}</h2>
            <p class="archive-info-deck">${escapeHtml(shouldersDeckText)}</p>
          </div>

          <div class="archive-kpi-strip">
            <div class="dc-stat-cell is-accent">
              <span class="dc-stat-val">${totalOut.toLocaleString()}</span>
              <span class="dc-stat-lbl">REFERENCES CITED</span>
            </div>
            <div class="dc-stat-cell">
              <span class="dc-stat-val">${escapeHtml(medianAgeDisplay)}</span>
              <span class="dc-stat-lbl">MEDIAN REF AGE</span>
            </div>
            <div class="dc-stat-cell">
              <span class="dc-stat-val">${escapeHtml(kpi3Val)}</span>
              <span class="dc-stat-lbl">${escapeHtml(kpi3Lbl)}</span>
            </div>
          </div>

          <div class="paper-graph-stage archive-chart-stage" id="shoulders-chart-stage">
            <div class="archive-svg-host" id="shoulders-svg-host">
              ${buildShouldersCohortBarChartSvg(cohorts, targetYr, {
                hero: true,
                cutoffYear: cutoffYr,
                totalLinksCount: totalOut,
              })}
            </div>
            <div class="paper-graph-readout" id="shoulders-chart-readout">${escapeHtml(defaultCohortReadout)}</div>
            <div class="archive-year-drawer" id="shoulders-year-drawer" hidden></div>
          </div>

          ${
            oldestRef || rarestRef
              ? `<div class="shoulders-spotlight-pair">
                   ${
                     oldestRef
                       ? `<a class="shoulders-spot-card" href="${escapeHtml(oldestRef.url || '#')}" target="_blank" rel="noopener noreferrer">
                            <span class="shoulders-spot-kicker"><span>OLDEST · ${escapeHtml(String(oldestRef.publicationYear))}</span><span>↗</span></span>
                            <span class="shoulders-spot-title">“${escapeHtml(oldestRef.title)}”</span>
                            <span class="shoulders-spot-meta">${oldestRef.ageYears} yrs old${oldestRef.authors?.[0] ? ` · ${escapeHtml(truncateText(oldestRef.authors[0], 20))}` : ''}</span>
                          </a>`
                       : ''
                   }
                   ${
                     rarestRef
                       ? `<a class="shoulders-spot-card is-rare" href="${escapeHtml(rarestRef.url || '#')}" target="_blank" rel="noopener noreferrer">
                            <span class="shoulders-spot-kicker"><span>RAREST FIND · ${rarestRef.citedByCount} ${rarestRef.citedByCount === 1 ? 'CITE' : 'CITES'}</span><span>↗</span></span>
                            <span class="shoulders-spot-title">“${escapeHtml(rarestRef.title)}”</span>
                            <span class="shoulders-spot-meta">${escapeHtml(String(rarestRef.publicationYear))}${rarestRef.venue ? ` · ${escapeHtml(truncateText(rarestRef.venue, 22))}` : ''}</span>
                          </a>`
                       : ''
                   }
                 </div>`
              : ''
          }
        </div>
        ${buildPageFolioBottom(card.index, total)}
      </div>
    `;
  }

  // ── FALLBACK PAPER SPOTLIGHT (for any legacy demo / uncategorized card) ──
  const targetYr = Number(story.year || 2026);
  const pubYr = vd.publicationYear || card.back?.papers?.find((p) => p.role === 'researcher_work')?.year || '';
  const paperTitle =
    vd.paperTitle ||
    card.back?.papers?.find((p) => p.role === 'researcher_work')?.title ||
    card.highlightStat?.label ||
    card.headline;
  const paperUrl =
    vd.paperUrl ||
    card.back?.papers?.find((p) => p.role === 'researcher_work')?.url ||
    story.researcher.canonicalUrl;
  const venueName = vd.venue ? String(vd.venue).trim() : '';
  const coauthors = Array.isArray(vd.coauthors) ? vd.coauthors.filter(Boolean) : [];

  const frontCiting = [];
  const seenFrontCiting = new Set();
  const pushFrontCiting = (item) => {
    const t = String(item?.title || '').trim();
    if (!t) return;
    const k = t.toLowerCase();
    if (seenFrontCiting.has(k)) return;
    seenFrontCiting.add(k);
    frontCiting.push({
      title: t,
      url: item.url || '#',
      venue: item.venue || null,
      institution: item.institution || null,
      country: item.country || null,
      topic: item.topic || null,
    });
  };
  if (Array.isArray(vd.allCitingWorksInY)) {
    for (const cw of vd.allCitingWorksInY) pushFrontCiting(cw);
  }
  for (const p of card.back?.papers || []) {
    if (p.role === 'citing_work' && p.title) {
      pushFrontCiting({ title: p.title, url: p.url || '#', venue: p.venue || null });
    }
  }

  const citesInY = Number(vd.citationsInY || frontCiting.length || 0);
  const lifetimeVal =
    typeof vd.lifetimeCitations === 'number' && vd.lifetimeCitations > 0
      ? vd.lifetimeCitations
      : null;

  const kindMeta = { tag: sectionLabel || 'FEATURED WORK', accent: 'is-touchstone' };

  const heroPrimaryVal =
    citesInY > 0
      ? `${citesInY.toLocaleString()}`
      : pubYr
        ? String(pubYr)
        : String(card.highlightStat?.value || targetYr);
  const heroPrimaryLbl =
    citesInY > 0
      ? `${targetYr} CITING ${citesInY === 1 ? 'STUDY' : 'STUDIES'}`
      : pubYr
        ? 'PUBLISHED'
        : String(card.highlightStat?.label || 'FEATURED').toUpperCase();

  const heroSecondaryVal =
    lifetimeVal && lifetimeVal > citesInY
      ? lifetimeVal.toLocaleString()
      : pubYr && Number(pubYr) < targetYr
        ? `${pubYr} → ${targetYr}`
        : venueName
          ? truncateText(venueName, 20)
          : String(targetYr);
  const heroSecondaryLbl =
    lifetimeVal && lifetimeVal > citesInY
      ? 'ALL-TIME CITATIONS'
      : pubYr && Number(pubYr) < targetYr
        ? 'ACTIVE SPAN'
        : venueName
          ? 'VENUE'
          : 'EDITION';

  return `
    <div class="page-touchstone ${kindMeta.accent}">
      <div class="touchstone-body">
        <div class="touchstone-banner">
          <div class="touchstone-banner-stat is-primary">
            <span class="ts-stat-num">${escapeHtml(heroPrimaryVal)}</span>
            <span class="ts-stat-lbl">${escapeHtml(heroPrimaryLbl)}</span>
          </div>
          <div class="touchstone-banner-divider" aria-hidden="true"></div>
          <div class="touchstone-banner-stat">
            <span class="ts-stat-num is-sub">${escapeHtml(heroSecondaryVal)}</span>
            <span class="ts-stat-lbl">${escapeHtml(heroSecondaryLbl)}</span>
          </div>
          <span class="touchstone-tag">${escapeHtml(kindMeta.tag)}</span>
        </div>

        <div class="touchstone-header">
          <h2 class="touchstone-headline">${escapeHtml(card.headline)}</h2>
          <p class="touchstone-deck">${escapeHtml(card.conciseBody)}</p>
        </div>

        <a class="touchstone-paper-card" href="${escapeHtml(paperUrl)}" target="_blank" rel="noopener noreferrer">
          <div class="ts-paper-top">
            <span class="ts-paper-kicker">
              ${pubYr ? `${escapeHtml(String(pubYr))}` : 'FEATURED PAPER'}${venueName ? ` · ${escapeHtml(truncateText(venueName, 36))}` : ''}
            </span>
            <span class="ts-paper-arrow">OPEN ↗</span>
          </div>
          <div class="ts-paper-title">“${escapeHtml(paperTitle)}”</div>
          ${
            coauthors.length > 0
              ? `<div class="ts-paper-authors">With ${escapeHtml(coauthors.slice(0, 5).join(', '))}${coauthors.length > 5 ? ` +${coauthors.length - 5} more` : ''}</div>`
              : ''
          }
        </a>

        ${
          frontCiting.length > 0
            ? `
          <div class="touchstone-citing-section">
            <div class="touchstone-citing-head">
              <span>${escapeHtml(String(targetYr))} STUDIES CITING THIS PAPER (${frontCiting.length})</span>
            </div>
            <div class="touchstone-citing-list">
              ${frontCiting
                .map((cw) => {
                  const meta = [cw.institution, cw.country, cw.venue].filter(Boolean).slice(0, 2);
                  return `
                    <a class="ts-citing-row" href="${escapeHtml(cw.url || '#')}" target="_blank" rel="noopener noreferrer">
                      <div class="ts-citing-top">
                        <span class="ts-citing-title">${escapeHtml(cw.title)}</span>
                        <span class="ts-citing-arrow">↗</span>
                      </div>
                      ${
                        meta.length > 0
                          ? `<div class="ts-citing-meta">${meta
                              .map((m) => `<span class="ts-citing-pill">${escapeHtml(truncateText(m, 34))}</span>`)
                              .join('')}</div>`
                          : ''
                      }
                    </a>
                  `;
                })
                .join('')}
            </div>
          </div>
        `
            : ''
        }
      </div>
      ${buildPageFolioBottom(card.index, total)}
    </div>
  `;
}

// ============================================================================
// INTERACTIVE SCIENTIFIC JOURNAL FIGURES ON EVERY CARD BACK (ZERO PROSE WALLS!)
// ============================================================================
function buildYearlyBarChartSvg(series, targetYear) {
  const pts = Array.isArray(series)
    ? [...series]
        .filter((p) => Number.isFinite(Number(p?.year)))
        .sort((a, b) => Number(a.year) - Number(b.year))
    : [];
  if (pts.length === 0) return '';
  const maxVal = Math.max(1, ...pts.map((p) => Number(p.count || 0)));
  const isScrollable = pts.length > 14;
  const padL = 24;
  const padR = 12;
  const padT = 18;
  const padB = 26;
  const W = isScrollable ? Math.max(420, padL + padR + pts.length * 28) : 420;
  const H = 148;
  const chartW = W - padL - padR;
  const chartH = H - padT - padB;
  const barStep = chartW / pts.length;
  const barW = Math.max(12, Math.min(28, barStep * 0.62));
  const minYr = Number(pts[0].year);
  const maxYr = Number(pts[pts.length - 1].year);

  let bars = '';
  pts.forEach((p, idx) => {
    const val = Number(p.count || 0);
    const bh = Math.max(3, (val / maxVal) * chartH);
    const x = padL + idx * barStep + (barStep - barW) / 2;
    const y = padT + chartH - bh;
    const isTarget = Number(p.year) === Number(targetYear);
    const fill = isTarget ? '#d9381e' : '#141413';
    const papersJson = Array.isArray(p.papers) && p.papers.length > 0 ? JSON.stringify(p.papers) : '';
    const yr = Number(p.year);
    const yrLbl =
      idx === 0 || idx === pts.length - 1 || yr % 5 === 0
        ? String(yr)
        : `’${String(yr).slice(-2)}`;
    bars += `
      <g class="svg-interactive-bar" data-fig-msg="${escapeHtml(`${p.year} · ${val} publication${val === 1 ? '' : 's'}`)}" data-fig-papers="${escapeHtml(papersJson)}">
        <rect x="${(x - 3).toFixed(1)}" y="${padT}" width="${(barW + 6).toFixed(1)}" height="${chartH + 20}" fill="transparent" />
        <rect class="bar-rect" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${bh.toFixed(1)}" rx="1.5" fill="${fill}" />
        <text x="${(x + barW / 2).toFixed(1)}" y="${(y - 5).toFixed(1)}" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="9.5" font-weight="700" fill="${isTarget ? '#d9381e' : '#43413d'}">${val}</text>
        <text x="${(x + barW / 2).toFixed(1)}" y="${(H - 8).toFixed(1)}" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="8.8" fill="${isTarget ? '#d9381e' : '#6c6860'}" font-weight="${isTarget ? '700' : '500'}">${yrLbl}</text>
      </g>
    `;
  });

  const svgStyle = isScrollable
    ? ` style="--chart-w:${W}px;--chart-h:${H}px;--chart-ratio:${(W / H).toFixed(4)};"`
    : '';
  const svg = `
    <svg viewBox="0 0 ${W} ${H}"${isScrollable ? ` width="${W}" height="${H}"${svgStyle}` : ''} class="figure-svg${isScrollable ? ' is-scrollable-chart' : ''}" role="img" aria-label="Career publications per year bar chart (${minYr}–${maxYr})">
      <line x1="${padL}" y1="${padT + chartH}" x2="${W - padR}" y2="${padT + chartH}" stroke="#141413" stroke-width="1" />
      <line x1="${padL}" y1="${padT}" x2="${W - padR}" y2="${padT}" stroke="rgba(20,20,19,0.12)" stroke-dasharray="3 3" />
      ${bars}
    </svg>
  `;
  if (!isScrollable) return svg;
  return `
    <div class="chart-scroll-shell">
      <div class="chart-legend-bar">
        <span class="chart-legend-items"><span>FULL CAREER (${minYr}–${maxYr})</span></span>
        <span class="chart-scroll-hint">
          <button type="button" class="chart-scroll-btn" data-chart-scroll="-1" aria-label="Scroll earlier years">‹</button>
          <span>${minYr}–${maxYr}</span>
          <button type="button" class="chart-scroll-btn" data-chart-scroll="1" aria-label="Scroll later years">›</button>
        </span>
      </div>
      <div class="chart-scroll-viewport" data-auto-scroll-right="true">${svg}</div>
    </div>
  `;
}

function buildHorizontalBarsHtml(items, { labelKey, countKey, detailBuilder, emptyLabel }) {
  if (!Array.isArray(items) || items.length === 0) {
    return `<div class="figure-hint">${escapeHtml(emptyLabel || 'No ranked records available.')}</div>`;
  }
  const maxVal = Math.max(1, ...items.map((it) => Number(it[countKey] || 1)));
  return `
    <div class="data-bars-list">
      ${items
        .map((it) => {
          const lbl = String(it[labelKey] || '');
          const cnt = Number(it[countKey] || 0);
          const pct = Math.max(6, Math.round((cnt / maxVal) * 100));
          const detail = detailBuilder(it);
          return `
            <button type="button" class="data-bar-row" data-fig-msg="${escapeHtml(detail.text)}" data-fig-url="${escapeHtml(detail.url || '')}" data-fig-link-label="${escapeHtml(detail.linkLabel || '')}">
              <span class="data-bar-label" title="${escapeHtml(lbl)}">${escapeHtml(lbl)}</span>
              <span class="data-bar-track"><span class="data-bar-fill" style="width:${pct}%"></span></span>
              <span class="data-bar-val">${cnt}</span>
            </button>
          `;
        })
        .join('')}
    </div>
  `;
}

function buildFieldConstellationSvg(vd, card) {
  const homeTopics =
    Array.isArray(vd.homeTopics) && vd.homeTopics.length > 0
      ? vd.homeTopics.slice(0, 3)
      : ['Core Discipline'];
  const distantField = vd.distantField || 'Distant Field';
  const workA = vd.workATitle || vd.citedTitle || card.back?.papers?.find((p) => p.role === 'researcher_work')?.title || 'Your Study';
  const workB = vd.workBTitle || vd.citingTitle || card.back?.papers?.find((p) => p.role !== 'researcher_work')?.title || 'Citing Study';
  const urlA = vd.workAUrl || card.back?.papers?.find((p) => p.role === 'researcher_work')?.url || '';
  const urlB = vd.workBUrl || card.back?.papers?.find((p) => p.role !== 'researcher_work')?.url || '';

  const toTitleCase = (s) =>
    String(s || '')
      .split(/\s+/)
      .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : ''))
      .join(' ');
  const homeFieldLabel = toTitleCase(homeTopics[0] || 'Core Discipline');

  return `
    <svg viewBox="0 0 430 165" class="figure-svg" role="img" aria-label="Cross-disciplinary bridge diagram">
      <!-- Home Cluster Halo -->
      <circle cx="98" cy="86" r="56" fill="rgba(11,58,44,0.08)" stroke="#0b3a2c" stroke-width="1" stroke-dasharray="3 3" />
      <text x="98" y="22" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="9" font-weight="700" fill="#0b3a2c">HOME FIELD</text>

      <!-- Distant Cluster Halo -->
      <circle cx="332" cy="86" r="56" fill="rgba(217,56,30,0.09)" stroke="#d9381e" stroke-width="1" stroke-dasharray="3 3" />
      <text x="332" y="22" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="9" font-weight="700" fill="#d9381e">DISTANT DOMAIN</text>

      <!-- Sweeping Bridge Arc -->
      <path d="M 116 86 Q 215 16 314 86" fill="none" stroke="#d9381e" stroke-width="2.4" stroke-dasharray="5 3" />
      <rect x="160" y="34" width="110" height="19" rx="9.5" fill="#141413" />
      <text x="215" y="47" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="8.5" font-weight="700" fill="#fbfaf5">CITATION BRIDGE</text>

      <!-- Satellite Home Topic Nodes -->
      ${homeTopics
        .map((t, i) => {
          const ny = 60 + i * 26;
          return `<circle cx="62" cy="${ny}" r="3.5" fill="#0b3a2c" opacity="0.65" />`;
        })
        .join('')}

      <!-- Main Left Node (Your Paper) -->
      <g class="svg-interactive-node" data-fig-msg="${escapeHtml(`Your paper: “${workA}”`)}" data-fig-url="${escapeHtml(urlA)}" data-fig-link-label="Open your paper ↗">
        <circle cx="114" cy="86" r="11" fill="#0b3a2c" stroke="#fbfaf5" stroke-width="2.5" />
        <text x="98" y="156" text-anchor="middle" font-family="Plus Jakarta Sans, sans-serif" font-size="9.5" font-weight="700" fill="#141413">${escapeHtml(truncateText(homeFieldLabel, 22))}</text>
      </g>

      <!-- Main Right Node (Citing Paper) -->
      <g class="svg-interactive-node" data-fig-msg="${escapeHtml(`Citing study (${distantField}): “${workB}”`)}" data-fig-url="${escapeHtml(urlB)}" data-fig-link-label="Open citing study ↗">
        <circle cx="316" cy="86" r="11" fill="#d9381e" stroke="#fbfaf5" stroke-width="2.5" />
        <text x="332" y="156" text-anchor="middle" font-family="Plus Jakarta Sans, sans-serif" font-size="9.5" font-weight="700" fill="#d9381e">${escapeHtml(truncateText(distantField, 24))}</text>
      </g>
    </svg>
  `;
}

function buildDialogueGraphModel(links, backPapers, canonicalUrl) {
  const citingMap = new Map();
  const citedMap = new Map();
  const edges = [];
  const edgeSet = new Set();

  for (const lk of Array.isArray(links) ? links : []) {
    const citingTitle = String(lk?.citingTitle || '').trim();
    const citedTitle = String(lk?.citedTitle || '').trim();
    if (!citingTitle || !citedTitle) continue;
    const citingId = String(lk.citingId || `ct_${citingTitle.toLowerCase()}`);
    const citedId = String(lk.citedId || `cd_${citedTitle.toLowerCase()}`);

    if (!citingMap.has(citingId)) {
      citingMap.set(citingId, {
        id: citingId,
        title: citingTitle,
        url: lk.citingUrl || canonicalUrl || '#',
        citedPapers: [],
      });
    }
    if (!citedMap.has(citedId)) {
      citedMap.set(citedId, {
        id: citedId,
        title: citedTitle,
        url: lk.citedUrl || canonicalUrl || '#',
        citingStudies: [],
      });
    }
    const ek = `${citingId}::${citedId}`;
    if (!edgeSet.has(ek)) {
      edgeSet.add(ek);
      const leftNode = citingMap.get(citingId);
      const rightNode = citedMap.get(citedId);
      leftNode.citedPapers.push({ id: citedId, title: rightNode.title, url: rightNode.url });
      rightNode.citingStudies.push({ id: citingId, title: leftNode.title, url: leftNode.url });
      edges.push({
        id: `e_${edges.length}`,
        citingId,
        citedId,
        citingTitle: leftNode.title,
        citedTitle: rightNode.title,
      });
    }
  }

  // Merge any extra citing_work entries from card.back.papers so Details never omits a study
  const existingCitingTitles = new Set(
    [...citingMap.values()].map((s) => s.title.toLowerCase())
  );
  for (const p of Array.isArray(backPapers) ? backPapers : []) {
    if (p.role !== 'citing_work' || !p.title) continue;
    const t = String(p.title).trim();
    if (!t || existingCitingTitles.has(t.toLowerCase())) continue;
    existingCitingTitles.add(t.toLowerCase());
    citingMap.set(`bp_${citingMap.size}`, {
      id: `bp_${citingMap.size}`,
      title: t,
      url: p.url || canonicalUrl || '#',
      citedPapers: [],
    });
  }

  const allStudies = [...citingMap.values()].sort(
    (a, b) => b.citedPapers.length - a.citedPapers.length || a.title.localeCompare(b.title)
  );
  const allCited = [...citedMap.values()].sort(
    (a, b) => b.citingStudies.length - a.citingStudies.length || a.title.localeCompare(b.title)
  );

  // Only nodes participating in at least 1 edge enter the alluvial flow
  const flowLeft = allStudies.filter((s) => s.citedPapers.length > 0);
  const flowRight = allCited.filter((c) => c.citingStudies.length > 0);

  return { allStudies, allCited, flowLeft, flowRight, edges };
}

function extractSankeyPaperHint(title, maxChars = 22) {
  let clean = String(title || '').replace(/\s+/g, ' ').trim();
  if (!clean) return 'Study';
  // Prefer short iconic title before colon (e.g. "Green AI", "DROP", "Toolformer", "Show Your Work")
  const colonIdx = clean.indexOf(':');
  if (colonIdx >= 4 && colonIdx <= maxChars) {
    const prefix = clean.slice(0, colonIdx).trim();
    if (prefix.length >= 6) return prefix;
  }
  if (clean.length > maxChars) {
    clean = clean.replace(/^(?:a|an|the|on|towards|toward)\s+/i, '');
  }
  if (clean.length <= maxChars) return clean;
  const cut = clean.slice(0, maxChars - 1);
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace >= maxChars * 0.55 ? cut.slice(0, lastSpace) : cut).replace(/[,:;—–-]+$/, '').trim()}…`;
}

function buildDialogueAlluvialSvg(model, superfanName, targetYr, fallbackCounts = {}) {
  const { flowLeft, flowRight, edges } = model;
  const isOutgoing = fallbackCounts.mode === 'outgoing';
  const leftFill = isOutgoing ? '#16243d' : '#1c211e';
  const leftMidStop = isOutgoing ? '#6b3650' : '#7c2b21';
  const leftColHeader = isOutgoing
    ? `YOUR ${targetYr} PAPERS`
    : `THEIR ${targetYr} STUDIES`;
  const rightColHeader = isOutgoing ? 'THEIR PAPERS' : 'YOUR PAPERS';
  const W = 520;
  const H = 400;
  const gradId = `dlgFlowGrad_${++svgChartGradSeq}`;

  // Clean minimal two-anchor fallback if a sparse/legacy card has no individual link records
  if (edges.length === 0 || flowLeft.length === 0 || flowRight.length === 0) {
    const nL = Number(fallbackCounts.citing || 1);
    const nR = Number(fallbackCounts.cited || 1);
    return `
      <svg viewBox="0 0 ${W} ${H}" class="figure-svg is-hero-chart dialogue-flow-svg" role="img" aria-label="Citation exchange diagram">
        <defs>
          <linearGradient id="${gradId}" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stop-color="${leftFill}" />
            <stop offset="100%" stop-color="#c9361c" />
          </linearGradient>
        </defs>
        <text x="128" y="24" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="9.5" font-weight="700" letter-spacing="0.9" fill="#4f4b44">${escapeHtml(leftColHeader)}</text>
        <text x="392" y="24" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="9.5" font-weight="700" letter-spacing="0.9" fill="#c9361c">${escapeHtml(rightColHeader)}</text>
        <path d="M 142 138 C 230 138, 290 138, 378 138 L 378 262 C 290 262, 230 262, 142 262 Z" fill="url(#${gradId})" opacity="0.24" />
        <rect x="112" y="126" width="30" height="148" rx="4" fill="${leftFill}" />
        <text x="127" y="210" text-anchor="middle" font-family="Instrument Serif, Georgia, serif" font-size="32" fill="#f7f3e8">${nL}</text>
        <rect x="378" y="126" width="30" height="148" rx="4" fill="#c9361c" />
        <text x="393" y="210" text-anchor="middle" font-family="Instrument Serif, Georgia, serif" font-size="32" fill="#fffdf8">${nR}</text>
        <text x="260" y="204" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="9.5" font-weight="700" letter-spacing="1.2" fill="#4f4b44">CITED →</text>
      </svg>
    `;
  }

  // Group long-tail nodes into a single "+N more" cluster when a column is dense
  // so every visible node stays legible, clickable, and strictly inside the SVG frame.
  const MAX_UNGROUPED = 18;
  const KEEP_TOP = 14;
  const OTHER_LEFT_ID = '__other_left__';
  const OTHER_RIGHT_ID = '__other_right__';

  const leftTailIds = new Set();
  let displayLeft = flowLeft.map((n) => ({
    ...n,
    deg: Math.max(1, n.citedPapers.length),
    isOther: false,
    otherCount: 0,
  }));
  if (flowLeft.length > MAX_UNGROUPED) {
    const head = displayLeft.slice(0, KEEP_TOP);
    const tail = displayLeft.slice(KEEP_TOP);
    const tailRightIds = new Set();
    let tailLinks = 0;
    for (const t of tail) {
      leftTailIds.add(t.id);
      tailLinks += t.deg;
      for (const cp of t.citedPapers) tailRightIds.add(cp.id);
    }
    displayLeft = [
      ...head,
      {
        id: OTHER_LEFT_ID,
        title: `+${tail.length} more ${isOutgoing ? 'papers' : 'studies'}`,
        url: '#',
        citedPapers: [],
        deg: Math.max(1, tailLinks),
        isOther: true,
        otherCount: tail.length,
        distinctOppositeCount: tailRightIds.size,
      },
    ];
  }

  const rightTailIds = new Set();
  let displayRight = flowRight.map((n) => ({
    ...n,
    deg: Math.max(1, n.citingStudies.length),
    isOther: false,
    otherCount: 0,
  }));
  if (flowRight.length > MAX_UNGROUPED) {
    const head = displayRight.slice(0, KEEP_TOP);
    const tail = displayRight.slice(KEEP_TOP);
    const tailLeftIds = new Set();
    let tailLinks = 0;
    for (const t of tail) {
      rightTailIds.add(t.id);
      tailLinks += t.deg;
      for (const st of t.citingStudies) tailLeftIds.add(st.id);
    }
    displayRight = [
      ...head,
      {
        id: OTHER_RIGHT_ID,
        title: `+${tail.length} more papers`,
        url: '#',
        citingStudies: [],
        deg: Math.max(1, tailLinks),
        isOther: true,
        otherCount: tail.length,
        distinctOppositeCount: tailLeftIds.size,
      },
    ];
  }

  // Merge edges that share a grouped endpoint into weighted ribbons
  const mergedEdgeMap = new Map();
  const displayEdges = [];
  for (const e of edges) {
    const dLeft = leftTailIds.has(e.citingId) ? OTHER_LEFT_ID : e.citingId;
    const dRight = rightTailIds.has(e.citedId) ? OTHER_RIGHT_ID : e.citedId;
    const key = `${dLeft}::${dRight}`;
    let item = mergedEdgeMap.get(key);
    if (!item) {
      item = {
        id: `de_${displayEdges.length}`,
        citingId: dLeft,
        citedId: dRight,
        citingTitle: dLeft === OTHER_LEFT_ID ? `${leftTailIds.size} other ${isOutgoing ? 'papers' : 'studies'}` : e.citingTitle,
        citedTitle: dRight === OTHER_RIGHT_ID ? `${rightTailIds.size} other papers` : e.citedTitle,
        leftIsOther: dLeft === OTHER_LEFT_ID,
        rightIsOther: dRight === OTHER_RIGHT_ID,
        weight: 0,
      };
      mergedEdgeMap.set(key, item);
      displayEdges.push(item);
    }
    item.weight += 1;
  }

  const barW = 14;
  const xLeftBar = 176;
  const xRightBar = 330;
  const xLOut = xLeftBar + barW;
  const xRIn = xRightBar;
  const cx = (xLOut + xRIn) / 2;

  const topY = 32;
  const bottomY = 386;
  const availH = bottomY - topY;

  // Water-filling column layout guarantees sum(heights) + totalGap <= availH for any node count
  const layoutColumn = (nodes) => {
    const n = nodes.length;
    const nonOtherWeight = nodes.reduce((acc, node) => acc + (node.isOther ? 0 : node.deg), 0);
    const visualWeights = nodes.map((node) =>
      node.isOther ? Math.min(node.deg, Math.max(2, nonOtherWeight * 0.42)) : node.deg
    );
    const totalVisW = visualWeights.reduce((a, b) => a + b, 0) || 1;

    const rawGap = n <= 1 ? 0 : Math.min(10, Math.max(2.5, Math.floor(72 / n)));
    const gap = n <= 1 ? 0 : Math.min(rawGap, (0.35 * availH) / (n - 1));
    const totalGap = gap * Math.max(0, n - 1);
    const desiredSpine = Math.min(
      availH,
      Math.max(176, totalVisW * 34 + totalGap, n * 16 + totalGap)
    );
    const usableH = Math.max(24, desiredSpine - totalGap);
    const minH = Math.min(4.5, (usableH / Math.max(1, n)) * 0.65);

    const heights = new Array(n).fill(0);
    const locked = new Array(n).fill(false);
    let remH = usableH;
    let remW = totalVisW;
    let changed = true;
    while (changed && remW > 0) {
      changed = false;
      for (let i = 0; i < n; i++) {
        if (locked[i]) continue;
        const proposed = (visualWeights[i] / remW) * remH;
        if (proposed < minH) {
          heights[i] = minH;
          locked[i] = true;
          remH -= minH;
          remW -= visualWeights[i];
          changed = true;
        }
      }
    }
    for (let i = 0; i < n; i++) {
      if (!locked[i]) {
        heights[i] = remW > 0 ? (visualWeights[i] / remW) * remH : minH;
      }
    }

    const actualSpine = heights.reduce((a, b) => a + b, 0) + totalGap;
    const startY = topY + Math.max(0, (availH - actualSpine) / 2);

    let curY = startY;
    const map = new Map();
    const list = nodes.map((node, idx) => {
      const h = Math.max(1, heights[idx]);
      const item = {
        ...node,
        idx,
        y0: curY,
        y1: curY + h,
        h,
        yMid: curY + h / 2,
      };
      curY += h + gap;
      map.set(node.id, item);
      return item;
    });
    return { list, map };
  };

  const leftCol = layoutColumn(displayLeft);
  const rightCol = layoutColumn(displayRight);

  // Order slots on each node by opposite-side vertical index to minimize ribbon crossings
  const outByLeft = new Map();
  const inByRight = new Map();
  for (const e of displayEdges) {
    if (!outByLeft.has(e.citingId)) outByLeft.set(e.citingId, []);
    outByLeft.get(e.citingId).push(e);
    if (!inByRight.has(e.citedId)) inByRight.set(e.citedId, []);
    inByRight.get(e.citedId).push(e);
  }
  for (const arr of outByLeft.values()) {
    arr.sort((a, b) => (rightCol.map.get(a.citedId)?.idx ?? 0) - (rightCol.map.get(b.citedId)?.idx ?? 0));
  }
  for (const arr of inByRight.values()) {
    arr.sort((a, b) => (leftCol.map.get(a.citingId)?.idx ?? 0) - (leftCol.map.get(b.citingId)?.idx ?? 0));
  }

  const buildSlotMap = (groupsByNode, colMap) => {
    const slotMap = new Map();
    for (const [nid, arr] of groupsByNode.entries()) {
      const node = colMap.get(nid);
      if (!node) continue;
      const sumW = arr.reduce((acc, e) => acc + Math.max(1, e.weight || 1), 0) || 1;
      let cursor = node.y0;
      for (const e of arr) {
        const span = (Math.max(1, e.weight || 1) / sumW) * node.h;
        const pad = span >= 5 ? 0.55 : span >= 2 ? 0.2 : 0;
        const y0 = cursor + pad;
        const y1 = Math.max(y0 + 0.6, cursor + span - pad);
        slotMap.set(e.id, { y0, y1: Math.min(node.y1, y1) });
        cursor += span;
      }
    }
    return slotMap;
  };

  const slotLeft = buildSlotMap(outByLeft, leftCol.map);
  const slotRight = buildSlotMap(inByRight, rightCol.map);

  // Ribbons
  const ribbonsSvg = displayEdges
    .map((e) => {
      const sl = slotLeft.get(e.id);
      const sr = slotRight.get(e.id);
      if (!sl || !sr) return '';
      const d = [
        `M ${xLOut.toFixed(1)} ${sl.y0.toFixed(1)}`,
        `C ${cx.toFixed(1)} ${sl.y0.toFixed(1)}, ${cx.toFixed(1)} ${sr.y0.toFixed(1)}, ${xRIn.toFixed(1)} ${sr.y0.toFixed(1)}`,
        `L ${xRIn.toFixed(1)} ${sr.y1.toFixed(1)}`,
        `C ${cx.toFixed(1)} ${sr.y1.toFixed(1)}, ${cx.toFixed(1)} ${sl.y1.toFixed(1)}, ${xLOut.toFixed(1)} ${sl.y1.toFixed(1)}`,
        'Z',
      ].join(' ');
      let msg = '';
      if (e.leftIsOther && e.rightIsOther) {
        msg = `${e.weight} ${e.weight === 1 ? 'citation link' : 'citation links'} across other ${isOutgoing ? 'papers' : 'studies'} & papers (see Details)`;
      } else if (e.leftIsOther) {
        const unit = isOutgoing ? (e.weight === 1 ? 'other paper' : 'other papers') : e.weight === 1 ? 'other study' : 'other studies';
        msg = isOutgoing
          ? `${e.weight} ${unit} → cited “${truncateText(e.citedTitle, 42)}” (see Details)`
          : `${e.weight} ${unit} → cited your “${truncateText(e.citedTitle, 42)}” (see Details)`;
      } else if (e.rightIsOther) {
        msg = isOutgoing
          ? `Your “${truncateText(e.citingTitle, 42)}” → cited ${e.weight} other ${e.weight === 1 ? 'paper' : 'papers'} (see Details)`
          : `“${truncateText(e.citingTitle, 42)}” → cited ${e.weight} of your other ${e.weight === 1 ? 'paper' : 'papers'} (see Details)`;
      } else {
        msg = isOutgoing
          ? `Your “${truncateText(e.citingTitle, 42)}” → cited “${truncateText(e.citedTitle, 42)}”`
          : `“${truncateText(e.citingTitle, 44)}” → cited your “${truncateText(e.citedTitle, 44)}”`;
      }
      return `<path class="dlg-ribbon${e.leftIsOther || e.rightIsOther ? ' is-bundled' : ''}" d="${d}" fill="url(#${gradId})" data-dlg-edge="${escapeHtml(e.id)}" data-dlg-left="${escapeHtml(e.citingId)}" data-dlg-right="${escapeHtml(e.citedId)}" data-dlg-msg="${escapeHtml(msg)}" />`;
    })
    .join('');

  // Helper for non-overlapping, viewport-bounded hit targets
  const computeHitBounds = (list, idx) => {
    const n = list[idx];
    const prevMid = idx === 0 ? Math.max(topY - 4, n.y0 - 6) : (list[idx - 1].y1 + n.y0) / 2;
    const nextMid = idx === list.length - 1 ? Math.min(bottomY + 4, n.y1 + 6) : (n.y1 + list[idx + 1].y0) / 2;
    const hitY = Math.max(prevMid, Math.min(n.y0, n.yMid - 8));
    const hitBottom = Math.min(nextMid, Math.max(n.y1, n.yMid + 8));
    return { hitY, hitH: Math.max(1, hitBottom - hitY) };
  };

  // Left anchor bars + collision-free concise study title hints
  let lastLeftLblY = -999;
  const totalRightCount = flowRight.length;
  const leftOtherNode = leftCol.list.find((n) => n.isOther) || null;
  const leftBarsSvg = leftCol.list
    .map((n, idx) => {
      const collidesWithOther = Boolean(!n.isOther && leftOtherNode && leftOtherNode.yMid - n.yMid < 13);
      const showLbl = n.isOther || (!collidesWithOther && n.yMid - lastLeftLblY >= 13.5);
      if (showLbl) lastLeftLblY = n.yMid;

      let msg = '';
      if (n.isOther) {
        const oppCnt = Math.max(1, Number(n.distinctOppositeCount || 1));
        msg = isOutgoing
          ? `${n.otherCount} more papers — ${n.deg} ${n.deg === 1 ? 'link' : 'links'} across ${oppCnt} of their ${oppCnt === 1 && totalRightCount === 1 ? 'paper' : 'papers'} (see Details)`
          : `${n.otherCount} more studies — ${n.deg} ${n.deg === 1 ? 'link' : 'links'} across ${oppCnt} of your ${oppCnt === 1 && totalRightCount === 1 ? 'paper' : 'papers'} (see Details)`;
      } else {
        const citedPhrase =
          totalRightCount === 1
            ? isOutgoing
              ? 'their paper'
              : 'your paper'
            : `${n.deg} of ${isOutgoing ? 'their' : 'your'} papers`;
        msg = isOutgoing
          ? `Your paper: “${n.title}” — cited ${citedPhrase}`
          : `Their study: “${n.title}” — cited ${citedPhrase}`;
      }

      const { hitY, hitH } = computeHitBounds(leftCol.list, idx);
      const hint = n.isOther ? n.title : extractSankeyPaperHint(n.title, 25);
      return `
        <g class="dlg-node is-left${n.isOther ? ' is-other' : ''}" tabindex="0" role="button" aria-label="${escapeHtml(msg)}" data-dlg-side="left" data-dlg-id="${escapeHtml(n.id)}" data-dlg-msg="${escapeHtml(msg)}">
          <rect x="2" y="${hitY.toFixed(1)}" width="${(xLOut + 2).toFixed(1)}" height="${hitH.toFixed(1)}" fill="transparent" />
          <rect class="dlg-node-bar" x="${xLeftBar}" y="${n.y0.toFixed(1)}" width="${barW}" height="${n.h.toFixed(1)}" rx="${n.h >= 6 ? '2.5' : '1'}" fill="${leftFill}" ${n.isOther ? `stroke="${leftFill}"` : ''} />
          ${
            showLbl
              ? `<text class="dlg-node-lbl" x="${xLeftBar - 8}" y="${(n.yMid + 3.2).toFixed(1)}" text-anchor="end" font-family="Plus Jakarta Sans, sans-serif" font-size="${n.isOther ? '8.9' : '9.4'}" font-weight="${n.isOther ? '700' : '600'}" fill="${n.isOther ? '#6c665c' : leftFill}">${escapeHtml(hint)}</text>`
              : ''
          }
        </g>
      `;
    })
    .join('');

  // Right anchor bars + collision-free concise paper title hints
  let lastRightLblY = -999;
  const totalLeftCount = flowLeft.length;
  const rightOtherNode = rightCol.list.find((n) => n.isOther) || null;
  const rightBarsSvg = rightCol.list
    .map((n, idx) => {
      const collidesWithOther = Boolean(!n.isOther && rightOtherNode && rightOtherNode.yMid - n.yMid < 13);
      const showLbl = n.isOther || (!collidesWithOther && n.yMid - lastRightLblY >= 13.5);
      if (showLbl) lastRightLblY = n.yMid;

      let msg = '';
      if (n.isOther) {
        const oppCnt = Math.max(1, Number(n.distinctOppositeCount || 1));
        msg = isOutgoing
          ? `${n.otherCount} more of their papers — ${n.deg} ${n.deg === 1 ? 'link' : 'links'} from ${oppCnt} of your ${targetYr} ${oppCnt === 1 && totalLeftCount === 1 ? 'paper' : 'papers'} (see Details)`
          : `${n.otherCount} more of your papers — ${n.deg} ${n.deg === 1 ? 'link' : 'links'} from ${oppCnt} of their ${targetYr} ${oppCnt === 1 && totalLeftCount === 1 ? 'study' : 'studies'} (see Details)`;
      } else {
        const citedInPhrase =
          totalLeftCount === 1
            ? isOutgoing
              ? `your ${targetYr} paper`
              : `their ${targetYr} study`
            : `${n.deg} of ${isOutgoing ? 'your' : 'their'} ${targetYr} ${isOutgoing ? 'papers' : 'studies'}`;
        msg = isOutgoing
          ? `Their paper: “${n.title}” — cited in ${citedInPhrase}`
          : `Your paper: “${n.title}” — cited in ${citedInPhrase}`;
      }

      const { hitY, hitH } = computeHitBounds(rightCol.list, idx);
      const hint = n.isOther ? n.title : extractSankeyPaperHint(n.title, 21);
      return `
        <g class="dlg-node is-right${n.isOther ? ' is-other' : ''}" tabindex="0" role="button" aria-label="${escapeHtml(msg)}" data-dlg-side="right" data-dlg-id="${escapeHtml(n.id)}" data-dlg-msg="${escapeHtml(msg)}">
          <rect x="${(xRightBar - 4).toFixed(1)}" y="${hitY.toFixed(1)}" width="${(W - xRightBar + 2).toFixed(1)}" height="${hitH.toFixed(1)}" fill="transparent" />
          <rect class="dlg-node-bar" x="${xRightBar}" y="${n.y0.toFixed(1)}" width="${barW}" height="${n.h.toFixed(1)}" rx="${n.h >= 6 ? '2.5' : '1'}" fill="#c9361c" ${n.isOther ? 'stroke="#c9361c"' : ''} />
          ${
            showLbl
              ? `<text class="dlg-node-lbl" x="${xRightBar + barW + 8}" y="${(n.yMid + 3.2).toFixed(1)}" text-anchor="start" font-family="Plus Jakarta Sans, sans-serif" font-size="${n.isOther ? '8.9' : '9.4'}" font-weight="700" fill="${n.isOther ? '#8d4a3a' : '#9e2a14'}">${escapeHtml(hint)} <tspan font-family="JetBrains Mono, monospace" font-size="8.4" font-weight="600" fill="#6b5c50">(${n.deg})</tspan></text>`
              : ''
          }
        </g>
      `;
    })
    .join('');

  return `
    <svg viewBox="0 0 ${W} ${H}" id="dialogue-flow-svg" class="figure-svg is-hero-chart dialogue-flow-svg" role="img" aria-label="${escapeHtml(isOutgoing ? `Citation flow from your ${flowLeft.length} papers to ${superfanName}'s ${flowRight.length} papers` : `Citation flow from ${superfanName}'s ${flowLeft.length} studies to ${flowRight.length} of your papers`)}">
      <defs>
        <linearGradient id="${gradId}" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stop-color="${leftFill}" />
          <stop offset="55%" stop-color="${leftMidStop}" />
          <stop offset="100%" stop-color="#c9361c" />
        </linearGradient>
      </defs>

      <!-- Column Axis Headers -->
      <text x="${xLeftBar + barW}" y="17" text-anchor="end" font-family="JetBrains Mono, monospace" font-size="8.8" font-weight="700" letter-spacing="0.9" fill="${leftFill}">${escapeHtml(leftColHeader)} (${flowLeft.length})</text>
      <text x="${cx.toFixed(1)}" y="17" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="8.4" font-weight="700" letter-spacing="0.9" fill="#8b8377">→ ${edges.length} ${edges.length === 1 ? 'LINK' : 'LINKS'} →</text>
      <text x="${xRightBar}" y="17" text-anchor="start" font-family="JetBrains Mono, monospace" font-size="8.8" font-weight="700" letter-spacing="0.9" fill="#c9361c">${escapeHtml(rightColHeader)} (${flowRight.length})</text>

      <!-- Alluvial Ribbons -->
      <g class="dlg-ribbons-layer">${ribbonsSvg}</g>

      <!-- Left & Right Anchor Spines -->
      <g class="dlg-nodes-layer">${leftBarsSvg}${rightBarsSvg}</g>
    </svg>
  `;
}

function buildLollipopChartSvg(petWords) {
  if (!Array.isArray(petWords) || petWords.length === 0) return '';
  const items = petWords.slice(0, 6);
  const maxMult = Math.max(3, ...items.map((p) => Number(p.overIndexMultiple || p.count || 2)));
  const W = 430;
  const rowH = 30;
  const H = 34 + items.length * rowH;
  const xStart = 112;
  const xEnd = 368;
  const baselineX = xStart + (1 / maxMult) * (xEnd - xStart);

  let rowsSvg = '';
  items.forEach((p, idx) => {
    const y = 30 + idx * rowH;
    const val = Number(p.overIndexMultiple || p.count || 1);
    const xDot = xStart + Math.min(1, val / maxMult) * (xEnd - xStart);
    const refs = Array.isArray(p.paperRefs) ? p.paperRefs : [];
    const msg = `“${p.word}” · ${val.toFixed(1)}× peer rate (${p.count} papers)`;
    const color = idx === 0 ? '#d9381e' : '#141413';

    rowsSvg += `
      <g class="svg-interactive-lollipop" data-fig-msg="${escapeHtml(msg)}" data-fig-papers="${escapeHtml(refs.length ? JSON.stringify(refs) : '')}">
        <rect x="0" y="${(y - 13).toFixed(1)}" width="${W}" height="26" fill="transparent" />
        <text x="${xStart - 10}" y="${y + 4}" text-anchor="end" font-family="Space Grotesk, sans-serif" font-size="11" font-weight="700" fill="${color}">${escapeHtml(p.word)}</text>
        <line x1="${xStart}" y1="${y}" x2="${xDot.toFixed(1)}" y2="${y}" stroke="${color}" stroke-width="2.2" />
        <circle cx="${xDot.toFixed(1)}" cy="${y}" r="6" fill="${color}" stroke="#ffffff" stroke-width="1.5" />
        <text x="${(xDot + 11).toFixed(1)}" y="${y + 4}" font-family="JetBrains Mono, monospace" font-size="9.5" font-weight="700" fill="${color}">${val.toFixed(1)}×</text>
      </g>
    `;
  });

  return `
    <svg viewBox="0 0 ${W} ${H}" class="figure-svg" role="img" aria-label="Word over-index lollipop chart">
      <line x1="${baselineX.toFixed(1)}" y1="14" x2="${baselineX.toFixed(1)}" y2="${H - 8}" stroke="#a97822" stroke-width="1.2" stroke-dasharray="3 3" />
      <text x="${baselineX.toFixed(1)}" y="10" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="8" font-weight="700" fill="#a97822">1× PEER BASELINE</text>
      ${rowsSvg}
    </svg>
  `;
}

function classifySightingType(s) {
  const cat = String(s?.category || '').toUpperCase();
  const room = String(s?.roomName || '').toLowerCase();
  if (
    cat.includes('CULTURE') ||
    cat.includes('MEDIA') ||
    /museum|smithsonian|gallery|conservatory|orchestra|spotify|reuters|pixar|disney|bbc/i.test(room)
  ) {
    return { key: 'culture', label: 'Culture, Art & Media', shortLabel: 'Culture & Media', cls: 'is-culture', order: 1 };
  }
  if (
    cat.includes('AEROSPACE') ||
    cat.includes('NATIONAL LAB') ||
    /nasa|jpl|cern|fermilab|oak ridge|argonne|lawrence livermore|sandia|los alamos|aerospace/i.test(room)
  ) {
    return { key: 'aerospace', label: 'Aerospace & National Labs', shortLabel: 'National Labs', cls: 'is-aerospace', order: 2 };
  }
  if (
    cat.includes('BIOTECH') ||
    cat.includes('PHARMA') ||
    /broad institute|sanger|genentech|astrazeneca|merck|pfizer|roche|novartis|bayer|biogen|moderna/i.test(room)
  ) {
    return { key: 'biotech', label: 'Biotech & Pharma', shortLabel: 'Biotech & Pharma', cls: 'is-biotech', order: 3 };
  }
  if (
    cat.includes('POLICY') ||
    cat.includes('AGENCY') ||
    cat.includes('PUBLIC') ||
    cat.includes('FINANCE') ||
    /national institutes of health|federal reserve|world bank|united nations|school of government|ministry of|union bank/i.test(room)
  ) {
    return { key: 'policy', label: 'Policy, Law & Agencies', shortLabel: 'Policy & Agencies', cls: 'is-agency', order: 4 };
  }
  if (
    cat.includes('CLIMATE') ||
    cat.includes('EARTH') ||
    /noaa|meteorolog|oceanograph|forestry|botanical|geological/i.test(room)
  ) {
    return { key: 'climate', label: 'Earth & Climate Science', shortLabel: 'Earth & Climate', cls: 'is-climate', order: 5 };
  }
  if (
    cat.includes('ONCOLOGY') ||
    cat.includes('CLINICAL') ||
    cat.includes('MEDIC') ||
    /cancer|oncology|hospital|clinic|medical center|dana-farber|md anderson/i.test(room)
  ) {
    return { key: 'clinical', label: 'Oncology & Clinical Centers', shortLabel: 'Oncology & Clinical', cls: 'is-med', order: 6 };
  }
  if (cat.includes('JOURNAL') || s?.kind === 'venue') {
    return { key: 'journal', label: 'Flagship & Cross-Field Journals', shortLabel: 'Journals', cls: 'is-journal', order: 7 };
  }
  if (cat.includes('DISSERTATION') || s?.kind === 'dissertation') {
    return { key: 'thesis', label: 'Doctoral Dissertations', shortLabel: 'Dissertations', cls: 'is-other', order: 8 };
  }
  return { key: 'institute', label: 'Specialized Research Institutes', shortLabel: 'Institutes', cls: 'is-other', order: 9 };
}

const SIGHTING_SECTOR_COLORS = {
  culture: '#8c2d6e',
  aerospace: '#1b4b8a',
  biotech: '#156650',
  policy: '#9a5b13',
  climate: '#2e6b3e',
  clinical: '#c6431d',
  journal: '#1c4d7a',
  agency: '#1f6f54',
  thesis: '#7a5230',
  institute: '#4f5d75',
};

function filterDomainSightings(list) {
  return (Array.isArray(list) ? list : []).filter((s) => {
    if (!s) return false;
    if (s.kind === 'venue' || s.kind === 'dissertation') return false;
    const cat = String(s.category || '').toUpperCase();
    if (cat.includes('JOURNAL') || cat.includes('DISSERTATION')) return false;
    return true;
  });
}

function groupSightingsByType(sightings) {
  const map = new Map();
  filterDomainSightings(sightings).forEach((s, origIdx) => {
    const meta = classifySightingType(s);
    if (!map.has(meta.key)) {
      map.set(meta.key, { ...meta, items: [] });
    }
    map.get(meta.key).items.push({ sighting: s, origIdx });
  });
  return [...map.values()].sort((a, b) => a.order - b.order || b.items.length - a.items.length);
}

function buildSightingsPieChartSvg(groups, totalS, activeKey) {
  if (!Array.isArray(groups) || groups.length === 0 || !totalS) return '';

  const W = 500;
  const H = 408;
  const cx = 250;
  const cy = 204;
  const outerR = 128;
  const innerR = 58;
  const gapRad = groups.length > 1 ? 0.02 : 0;

  const isSingleDomain = groups.length === 1;
  let curAngle = -Math.PI / 2;
  const slices = groups.map((g) => {
    const frac = g.items.length / totalS;
    const sweep = isSingleDomain ? Math.PI * 2 : Math.max(0.08, frac * Math.PI * 2);
    const a0 = curAngle;
    const a1 = curAngle + sweep;
    curAngle = a1;
    // For a 100% single-domain donut, anchor the callout cleanly at 2 o'clock instead of 6 o'clock bottom
    const mid = isSingleDomain ? -Math.PI / 5 : (a0 + a1) / 2;
    const color = SIGHTING_SECTOR_COLORS[g.key] || '#4f5d75';
    const pct = Math.round(frac * 100);
    return {
      group: g,
      a0: a0 + gapRad / 2,
      a1: a1 - gapRad / 2,
      sweep,
      mid,
      color,
      pct,
      isRight: Math.cos(mid) >= 0,
      rawY: cy + (outerR + 28) * Math.sin(mid),
      labelY: cy + (outerR + 28) * Math.sin(mid),
    };
  });

  // Collision-free vertical label placement for left & right hemispheres with roomy vertical cadence for larger text
  const relaxSide = (list) => {
    if (list.length === 0) return;
    list.sort((a, b) => a.rawY - b.rawY);
    const minY = 28;
    const maxY = H - 28;
    const minGap = Math.min(58, (maxY - minY) / Math.max(1, list.length));
    for (let i = 0; i < list.length; i++) {
      list[i].labelY = Math.max(minY, Math.min(maxY, list[i].rawY));
    }
    for (let i = 1; i < list.length; i++) {
      if (list[i].labelY < list[i - 1].labelY + minGap) {
        list[i].labelY = list[i - 1].labelY + minGap;
      }
    }
    if (list[list.length - 1].labelY > maxY) {
      list[list.length - 1].labelY = maxY;
      for (let i = list.length - 2; i >= 0; i--) {
        if (list[i].labelY > list[i + 1].labelY - minGap) {
          list[i].labelY = list[i + 1].labelY - minGap;
        }
      }
    }
    if (list[0].labelY < minY) {
      const span = maxY - minY;
      list.forEach((item, idx) => {
        item.labelY = list.length === 1 ? cy : minY + (idx / (list.length - 1)) * span;
      });
    }
  };

  relaxSide(slices.filter((s) => s.isRight));
  relaxSide(slices.filter((s) => !s.isRight));

  const arcPath = (a0, a1, rOut, rIn, ox, oy) => {
    const span = a1 - a0;
    if (span >= Math.PI * 2 - 0.03) {
      // Exact two-half-arc full donut ring (avoids degenerate 360° single-arc glitches)
      return [
        `M ${ox} ${oy - rOut}`,
        `A ${rOut} ${rOut} 0 1 1 ${ox} ${oy + rOut}`,
        `A ${rOut} ${rOut} 0 1 1 ${ox} ${oy - rOut} Z`,
        `M ${ox} ${oy - rIn}`,
        `A ${rIn} ${rIn} 0 1 0 ${ox} ${oy + rIn}`,
        `A ${rIn} ${rIn} 0 1 0 ${ox} ${oy - rIn} Z`,
      ].join(' ');
    }
    const large = span > Math.PI ? 1 : 0;
    const x1 = ox + rOut * Math.cos(a0);
    const y1 = oy + rOut * Math.sin(a0);
    const x2 = ox + rOut * Math.cos(a1);
    const y2 = oy + rOut * Math.sin(a1);
    const x3 = ox + rIn * Math.cos(a1);
    const y3 = oy + rIn * Math.sin(a1);
    const x4 = ox + rIn * Math.cos(a0);
    const y4 = oy + rIn * Math.sin(a0);
    return `M ${x1.toFixed(2)} ${y1.toFixed(2)} A ${rOut} ${rOut} 0 ${large} 1 ${x2.toFixed(2)} ${y2.toFixed(2)} L ${x3.toFixed(2)} ${y3.toFixed(2)} A ${rIn} ${rIn} 0 ${large} 0 ${x4.toFixed(2)} ${y4.toFixed(2)} Z`;
  };

  const activeSlice = activeKey ? slices.find((s) => s.group.key === activeKey) : null;

  const slicesSvg = slices
    .map((s) => {
      const isSelected = Boolean(activeKey && s.group.key === activeKey);
      const isDimmed = Boolean(activeKey && !isSelected);
      const pop = !isSingleDomain && isSelected ? 7 : 0;
      const ox = cx + pop * Math.cos(s.mid);
      const oy = cy + pop * Math.sin(s.mid);
      const d = arcPath(s.a0, s.a1, isSelected ? outerR + 4 : outerR, innerR, ox, oy);

      const rimX = ox + (outerR + (isSelected ? 5 : 1.5)) * Math.cos(s.mid);
      const rimY = oy + (outerR + (isSelected ? 5 : 1.5)) * Math.sin(s.mid);
      if (isSingleDomain) {
        s.labelY = rimY;
      }
      const dy = Math.abs(s.labelY - cy);
      const clearR = outerR + 12;
      const circleClear = dy < clearR ? Math.sqrt(clearR * clearR - dy * dy) : 0;
      const minTextFromRim = Math.abs(rimX - cx) + 14;
      const horizOffset = isSingleDomain
        ? Math.abs(rimX - cx) + 30
        : Math.max(24, circleClear + 13, dy > outerR - 8 ? minTextFromRim : 0);
      const textX = s.isRight
        ? Math.min(W - 106, cx + horizOffset)
        : Math.max(106, cx - horizOffset);
      const anchor = s.isRight ? 'start' : 'end';
      const dotX = s.isRight ? textX - 7 : textX + 7;
      const lineEndX = s.isRight ? textX - 12 : textX + 12;

      const kneeR = outerR + 12;
      const rawKneeX = cx + kneeR * Math.cos(s.mid);
      const elbowX = isSingleDomain
        ? (rimX + lineEndX) / 2
        : s.isRight
          ? Math.min(lineEndX, Math.max(rimX + 2, rawKneeX))
          : Math.max(lineEndX, Math.min(rimX - 2, rawKneeX));

      const availW = s.isRight ? W - textX - 4 : textX - 4;
      const lblText = String(s.group.shortLabel || '');
      const estW = lblText.length * 8.0;
      let labelLines = [lblText];
      if (estW > availW && lblText.includes(' & ')) {
        const parts = lblText.split(' & ');
        labelLines = [`${parts[0]} &`, parts.slice(1).join(' & ')];
      }

      const fontSize = isSelected ? 14.8 : 14.0;
      const titleSvg =
        labelLines.length === 2
          ? `
            <text x="${textX.toFixed(1)}" y="${(s.labelY - 6).toFixed(1)}" text-anchor="${anchor}"
                  font-family="Plus Jakarta Sans, sans-serif" font-size="${fontSize}" font-weight="700"
                  fill="${isSelected ? s.color : '#171614'}">${escapeHtml(labelLines[0])}</text>
            <text x="${textX.toFixed(1)}" y="${(s.labelY + 9.5).toFixed(1)}" text-anchor="${anchor}"
                  font-family="Plus Jakarta Sans, sans-serif" font-size="${fontSize}" font-weight="700"
                  fill="${isSelected ? s.color : '#171614'}">${escapeHtml(labelLines[1])}</text>
            <text x="${textX.toFixed(1)}" y="${(s.labelY + 24).toFixed(1)}" text-anchor="${anchor}"
                  font-family="JetBrains Mono, monospace" font-size="11.4" font-weight="700"
                  fill="${isSelected ? s.color : '#5e5a52'}">${s.group.items.length} · ${s.pct}%</text>
          `
          : `
            <text x="${textX.toFixed(1)}" y="${(s.labelY - 1).toFixed(1)}" text-anchor="${anchor}"
                  font-family="Plus Jakarta Sans, sans-serif" font-size="${fontSize}" font-weight="700"
                  fill="${isSelected ? s.color : '#171614'}">${escapeHtml(labelLines[0])}</text>
            <text x="${textX.toFixed(1)}" y="${(s.labelY + 14.5).toFixed(1)}" text-anchor="${anchor}"
                  font-family="JetBrains Mono, monospace" font-size="11.4" font-weight="700"
                  fill="${isSelected ? s.color : '#5e5a52'}">${s.group.items.length} · ${s.pct}%</text>
          `;

      const midR = (outerR + innerR) / 2;
      const inX = ox + midR * Math.cos(s.mid);
      const inY = oy + midR * Math.sin(s.mid);
      const inlinePctSvg =
        !isSingleDomain && s.pct >= 8 && s.sweep >= 0.44
          ? `<text x="${inX.toFixed(1)}" y="${(inY + 4.5).toFixed(1)}" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="12.5" font-weight="700" fill="#ffffff" opacity="${isDimmed ? '0.6' : '0.96'}" pointer-events="none">${s.pct}%</text>`
          : '';

      return `
        <g
          class="sighting-pie-slice${isSelected ? ' is-selected' : ''}${isDimmed ? ' is-dimmed' : ''}"
          data-sighting-slice="${escapeHtml(s.group.key)}"
          role="button"
          tabindex="0"
          aria-pressed="${isSelected}"
          aria-label="${escapeHtml(`${s.group.label}: ${s.group.items.length} sightings (${s.pct}%)`)}"
        >
          <path class="pie-wedge" d="${d}" fill="${s.color}" fill-rule="evenodd" />
          ${inlinePctSvg}
          <polyline
            class="pie-leader"
            points="${rimX.toFixed(1)},${rimY.toFixed(1)} ${elbowX.toFixed(1)},${s.labelY.toFixed(1)} ${lineEndX.toFixed(1)},${s.labelY.toFixed(1)}"
            fill="none"
            stroke="${s.color}"
            stroke-width="${isSelected ? '2' : '1.25'}"
            opacity="${isDimmed ? '0.35' : '0.82'}"
          />
          <circle cx="${dotX.toFixed(1)}" cy="${s.labelY.toFixed(1)}" r="${isSelected ? '4.6' : '3.6'}" fill="${s.color}" />
          ${titleSvg}
        </g>
      `;
    })
    .join('');

  const leadSlice = [...slices].sort((a, b) => b.group.items.length - a.group.items.length)[0] || slices[0];
  const centerSlice = activeSlice || leadSlice;
  const centerNum = centerSlice ? `${centerSlice.pct}%` : String(totalS);
  const centerSub1 = activeSlice
    ? `${activeSlice.group.items.length} ${activeSlice.group.items.length === 1 ? 'SIGHTING' : 'SIGHTINGS'}`
    : isSingleDomain
      ? `${totalS} ${totalS === 1 ? 'SIGHTING' : 'SIGHTINGS'}`
      : 'TOP DOMAIN';
  const centerColor = centerSlice ? centerSlice.color : '#171614';

  return `
    <svg viewBox="0 0 ${W} ${H}" class="sighting-pie-svg" role="img" aria-label="Interactive pie chart of field sightings across ${groups.length} external domains">
      ${slicesSvg}
      <circle cx="${cx}" cy="${cy}" r="${innerR - 4}" fill="#fffdf8" />
      <text x="${cx}" y="${cy + 6}" text-anchor="middle" font-family="Instrument Serif, Georgia, serif" font-size="42" fill="${centerColor}">${escapeHtml(centerNum)}</text>
      <text x="${cx}" y="${cy + 26}" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="9.4" font-weight="700" letter-spacing="0.1em" fill="#5e5a52">${escapeHtml(centerSub1)}</text>
    </svg>
  `;
}

function buildSightingSectorDrawerHtml(group, targetYr) {
  if (!group) return '';
  const color = SIGHTING_SECTOR_COLORS[group.key] || '#4f5d75';
  return `
    <div class="sighting-drawer-head" style="border-left-color:${color};">
      <div class="sighting-drawer-title-wrap">
        <i class="sighting-drawer-swatch" style="background:${color};"></i>
        <span class="sighting-drawer-title">${escapeHtml(group.label)}</span>
        <span class="sighting-drawer-count">${group.items.length}</span>
      </div>
      <button type="button" class="sighting-drawer-close" id="sighting-drawer-close" title="Close details" aria-label="Close sector details">×</button>
    </div>
    <div class="sighting-drawer-list" id="sighting-drawer-list">
      ${group.items
        .map(({ sighting: s }) => {
          const shortLoc = s.location ? s.location.split(',')[0].trim() : '';
          const metaRight = shortLoc || (s.kind === 'venue' ? `Published ${targetYr}` : `Cited ${targetYr}`);
          const citedYrPart = s.citedYear ? ` (${s.citedYear})` : '';
          return `
            <div class="sighting-drawer-card" style="border-left-color:${color};">
              <div class="sighting-drawer-card-top">
                <span class="sighting-drawer-room">${escapeHtml(s.roomName)}</span>
                <span class="sighting-drawer-loc">${escapeHtml(metaRight)}</span>
              </div>
              <a href="${escapeHtml(s.citingUrl || '#')}" target="_blank" rel="noopener noreferrer" class="sighting-drawer-link is-citing">
                <span class="sd-role">CITING</span>
                <span class="sd-text">“${escapeHtml(s.citingTitle || 'Citing Study')}”</span>
                <span class="sd-arrow">↗</span>
              </a>
              <a href="${escapeHtml(s.citedUrl || '#')}" target="_blank" rel="noopener noreferrer" class="sighting-drawer-link is-yours">
                <span class="sd-role">YOURS${escapeHtml(citedYrPart)}</span>
                <span class="sd-text">${escapeHtml(s.citedTitle || 'Your Study')}</span>
                <span class="sd-arrow">↗</span>
              </a>
            </div>
          `;
        })
        .join('')}
    </div>
  `;
}

function buildGroupedSightingsListHtml(groups, expandedOrigIdx, targetYr, filterKey = 'all') {
  const visibleGroups = filterKey === 'all' ? groups : groups.filter((g) => g.key === filterKey);
  return visibleGroups
    .map(
      (g) => `
      <div class="sighting-group-block">
        <div class="sighting-group-heading">
          <span class="sighting-group-title"><i class="sighting-dot ${escapeHtml(g.cls)}"></i>${escapeHtml(g.label)}</span>
          <span class="sighting-group-count">${g.items.length}</span>
        </div>
        ${g.items
          .map(({ sighting: s, origIdx }) => {
            const isOpen = origIdx === expandedOrigIdx;
            const metaRight = s.location
              ? s.location.split(',')[0].trim()
              : s.kind === 'venue'
                ? 'Published ' + targetYr
                : 'Cited ' + targetYr;
            const citedYrPart = s.citedYear ? ` (${s.citedYear})` : '';
            return `
              <div class="sighting-accordion-item${isOpen ? ' is-open' : ''}">
                <button type="button" class="sighting-log-row is-grouped${isOpen ? ' is-active' : ''}" data-sighting-idx="${origIdx}" aria-expanded="${isOpen}">
                  <span class="sighting-log-name">${escapeHtml(s.roomName)}</span>
                  <span class="sighting-log-right">
                    <span class="sighting-log-meta">${escapeHtml(metaRight)}</span>
                    <span class="sighting-log-chev" aria-hidden="true">${isOpen ? '−' : '+'}</span>
                  </span>
                </button>
                ${
                  isOpen
                    ? `
                  <div class="sighting-inline-receipt">
                    <a href="${escapeHtml(s.citedUrl || '#')}" target="_blank" rel="noopener noreferrer" class="spotlight-link-row">
                      <span class="spotlight-role">YOURS${escapeHtml(citedYrPart)}</span>
                      <span class="spotlight-title">${escapeHtml(s.citedTitle || 'Your Study')}</span>
                      <span class="spotlight-arrow">↗</span>
                    </a>
                    <a href="${escapeHtml(s.citingUrl || '#')}" target="_blank" rel="noopener noreferrer" class="spotlight-link-row is-citing">
                      <span class="spotlight-role">CITING</span>
                      <span class="spotlight-title">${escapeHtml(s.citingTitle || 'Citing Study')}</span>
                      <span class="spotlight-arrow">↗</span>
                    </a>
                  </div>
                `
                    : ''
                }
              </div>
            `;
          })
          .join('')}
      </div>
    `
    )
    .join('');
}

function buildSightingDossierHtml(sighting, targetYear) {
  const roomName = sighting.roomName || 'Unexpected Institution';
  const shortLoc = sighting.location ? sighting.location.split(',')[0].trim() : '';
  const metaRight = shortLoc || (sighting.kind === 'venue' ? `Published ${targetYear}` : `Cited ${targetYear}`);
  const citedYrPart = sighting.citedYear ? ` (${sighting.citedYear})` : '';
  return `
    <div class="spotlight-bar">
      <span class="spotlight-room">${escapeHtml(roomName)}</span>
      <span class="spotlight-loc">${escapeHtml(metaRight)}</span>
    </div>
    <div class="spotlight-links">
      <a href="${escapeHtml(sighting.citedUrl || '#')}" target="_blank" rel="noopener noreferrer" class="spotlight-link-row">
        <span class="spotlight-role">YOURS${escapeHtml(citedYrPart)}</span>
        <span class="spotlight-title">${escapeHtml(sighting.citedTitle || 'Your Study')}</span>
        <span class="spotlight-arrow">↗</span>
      </a>
      <a href="${escapeHtml(sighting.citingUrl || '#')}" target="_blank" rel="noopener noreferrer" class="spotlight-link-row is-citing">
        <span class="spotlight-role">CITING</span>
        <span class="spotlight-title">${escapeHtml(sighting.citingTitle || 'Citing Study')}</span>
        <span class="spotlight-arrow">↗</span>
      </a>
    </div>
  `;
}

function getTimelineYearBounds(timelines, targetYear) {
  const allYears = Array.isArray(timelines) ? timelines.flatMap((r) => r.years || []) : [];
  const minY = Math.min(...allYears, targetYear - 4);
  const maxY = Math.max(...allYears, targetYear);
  return { minY, maxY };
}

function getTimelineAxisTicks(minY, maxY) {
  const span = Math.max(1, maxY - minY);
  const tickSet = new Set([minY, maxY]);
  if (span >= 4) {
    tickSet.add(Math.round(minY + span / 2));
  }
  if (span >= 8) {
    tickSet.delete(Math.round(minY + span / 2));
    tickSet.add(Math.round(minY + span / 3));
    tickSet.add(Math.round(minY + (span * 2) / 3));
  }
  return [...tickSet].sort((a, b) => a - b);
}

function buildAnnotatedYearTimelineRowsSvg(timelines, targetYear, minY, maxY) {
  if (!Array.isArray(timelines) || timelines.length === 0) {
    return '<div class="figure-hint" style="padding:18px;text-align:center;">No collaborators in this filter.</div>';
  }
  const rows = timelines;
  const span = Math.max(1, maxY - minY);
  const W = 460;
  const rowH = 27;
  const topPad = 16;
  const H = topPad + rows.length * rowH + 6;
  const xNameEnd = 104;
  const xL = 114;
  const xR = 354;
  const xBadge = 368;
  const badgeW = 88;
  const compactDot = span > 14;

  const xOf = (yr) => xL + ((yr - minY) / span) * (xR - xL);
  const targetX = xOf(targetYear);
  const ticks = getTimelineAxisTicks(minY, maxY);

  const gridLinesSvg = ticks
    .map((yr) => {
      const gx = xOf(yr);
      const isT = yr === targetYear;
      return `<line x1="${gx.toFixed(1)}" y1="2" x2="${gx.toFixed(1)}" y2="${H - 2}" stroke="${isT ? 'rgba(94,19,36,0.28)' : 'rgba(94,19,36,0.1)'}" stroke-width="${isT ? '1.2' : '0.8'}" stroke-dasharray="${isT ? '3 2' : '2 3'}" />`;
    })
    .join('');

  let rowsSvg = '';
  rows.forEach((r, idx) => {
    const y = topPad + idx * rowH;
    const yrs = [...new Set(r.years || [])].sort((a, b) => a - b);
    const papersByYear = r.papersByYear || {};
    const gapYears = Number(r.gapYears || 0);
    const streakYears = Number(r.streakYears || 0);
    const isNew = Boolean(r.isNewInY);
    const isComeback = gapYears >= 2 || Boolean(r.isReunion && yrs.length >= 2);
    const isStrongStreak = !isComeback && streakYears >= 3;
    const isShortStreak = !isComeback && streakYears === 2;

    const rowColor = isComeback ? '#d9381e' : isNew ? '#0b5d44' : '#5e1324';

    let highlightSpan = '';
    if (isComeback && yrs.length >= 2) {
      const prevY = yrs[yrs.length - 2];
      const lastY = yrs[yrs.length - 1];
      const gx1 = xOf(prevY);
      const gx2 = xOf(lastY);
      highlightSpan = `<rect x="${gx1.toFixed(1)}" y="${y - 6}" width="${Math.max(4, gx2 - gx1).toFixed(1)}" height="12" rx="6" fill="rgba(217,56,30,0.14)" stroke="#d9381e" stroke-width="0.9" stroke-dasharray="2.5 2" />`;
    } else if ((isStrongStreak || isShortStreak) && yrs.length >= 2) {
      const streakStart = targetYear - streakYears + 1;
      const sx1 = xOf(streakStart);
      const sx2 = xOf(targetYear);
      highlightSpan = `<line x1="${sx1.toFixed(1)}" y1="${y}" x2="${sx2.toFixed(1)}" y2="${y}" stroke="#5e1324" stroke-width="${isStrongStreak ? '3.4' : '2.2'}" stroke-linecap="round" opacity="${isStrongStreak ? '0.45' : '0.28'}" />`;
    } else if (isNew) {
      highlightSpan = `<line x1="${xL}" y1="${y}" x2="${targetX.toFixed(1)}" y2="${y}" stroke="rgba(11,93,68,0.2)" stroke-width="1" stroke-dasharray="2 4" />`;
    }

    const dots = yrs
      .map((yr) => {
        const cx = xOf(yr);
        const yrPapers = papersByYear[yr] || papersByYear[String(yr)] || [];
        const isYDot = yr === targetYear;
        const isDefaultSelected = idx === 0 && isYDot;
        const baseR = isYDot
          ? compactDot
            ? 5
            : 5.7
          : Math.min(compactDot ? 4.2 : 5.2, (compactDot ? 3.2 : 3.9) + Math.max(0, yrPapers.length - 1) * 0.6);
        const dotFill = isNew ? '#0b5d44' : isComeback ? '#d9381e' : isYDot ? '#5e1324' : '#3a1a22';
        const label =
          yrPapers.length > 0
            ? `${r.name} · ${yr} (${yrPapers.length} joint ${yrPapers.length === 1 ? 'paper' : 'papers'})`
            : `${r.name} · ${yr}`;
        return `
          <g class="svg-interactive-dot${isDefaultSelected ? ' is-selected' : ''}" data-fig-msg="${escapeHtml(label)}" data-fig-papers="${escapeHtml(yrPapers.length ? JSON.stringify(yrPapers) : '')}">
            <circle cx="${cx.toFixed(1)}" cy="${y}" r="11" fill="transparent" />
            <circle class="dot-halo" cx="${cx.toFixed(1)}" cy="${y}" r="${(baseR + 3.2).toFixed(1)}" fill="none" stroke="${isNew ? '#0b5d44' : '#d9381e'}" stroke-width="1.8" opacity="0" />
            <circle class="dot-core" cx="${cx.toFixed(1)}" cy="${y}" r="${baseR.toFixed(1)}" fill="${dotFill}" stroke="#faf5ea" stroke-width="1.4" />
          </g>
        `;
      })
      .join('');

    let rawBadge = String(r.badge || '').trim();
    if (/^BACK AFTER (\d+) YRS$/i.test(rawBadge)) {
      rawBadge = rawBadge.replace(/^BACK AFTER (\d+) YRS$/i, '$1-YR COMEBACK');
    }
    let badgeSvg = '';
    if (rawBadge) {
      let bg = 'rgba(169,120,34,0.14)';
      let stroke = 'rgba(169,120,34,0.45)';
      let fg = '#7c5612';
      if (gapYears >= 3) {
        bg = '#d9381e';
        stroke = '#d9381e';
        fg = '#fffdf8';
      } else if (isComeback) {
        bg = 'rgba(217,56,30,0.13)';
        stroke = 'rgba(217,56,30,0.55)';
        fg = '#b92b15';
      } else if (isStrongStreak) {
        bg = '#5e1324';
        stroke = '#5e1324';
        fg = '#faf5ea';
      } else if (isShortStreak) {
        bg = 'rgba(94,19,36,0.1)';
        stroke = 'rgba(94,19,36,0.38)';
        fg = '#5e1324';
      } else if (isNew) {
        bg = '#0b5d44';
        stroke = '#0b5d44';
        fg = '#f4faf7';
      }
      badgeSvg = `
        <rect x="${xBadge}" y="${y - 8}" width="${badgeW}" height="16" rx="8" fill="${bg}" stroke="${stroke}" stroke-width="0.9" />
        <text x="${xBadge + badgeW / 2}" y="${y + 2.6}" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="6.9" font-weight="700" letter-spacing="0.03em" fill="${fg}">${escapeHtml(rawBadge)}</text>
      `;
    }

    rowsSvg += `
      ${!isNew ? `<line x1="${xL}" y1="${y}" x2="${xR}" y2="${y}" stroke="rgba(94,19,36,0.13)" stroke-width="1" />` : ''}
      ${highlightSpan}
      <text x="${xNameEnd}" y="${y + 3.4}" text-anchor="end" font-family="Plus Jakarta Sans, sans-serif" font-size="9.5" font-weight="${isComeback || isStrongStreak || isNew ? '700' : '600'}" fill="${rowColor}">${escapeHtml(truncateText(r.name, 16))}</text>
      ${dots}
      ${badgeSvg}
    `;
  });

  return `
    <svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" style="width:100%;height:auto;aspect-ratio:${W}/${H};" class="figure-svg timeline-rows-svg" role="img" aria-label="${targetYear} annotated collaboration timeline rows">
      <rect x="${(targetX - 9).toFixed(1)}" y="0" width="18" height="${H}" rx="3" fill="rgba(94,19,36,0.06)" />
      ${gridLinesSvg}
      ${rowsSvg}
    </svg>
  `;
}

function buildTimelineStickyAxisSvg(targetYear, minY, maxY) {
  const span = Math.max(1, maxY - minY);
  const W = 460;
  const H = 20;
  const xL = 114;
  const xR = 354;
  const xOf = (yr) => xL + ((yr - minY) / span) * (xR - xL);
  const ticks = getTimelineAxisTicks(minY, maxY);

  const axisSvg = ticks
    .map((yr) => {
      const isT = yr === targetYear;
      return `<text x="${xOf(yr).toFixed(1)}" y="14" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="${isT ? '9.5' : '8.5'}" font-weight="${isT ? '700' : '500'}" fill="${isT ? '#5e1324' : '#7b5b62'}">${yr}</text>`;
    })
    .join('');

  return `
    <svg viewBox="0 0 ${W} ${H}" class="figure-svg timeline-axis-svg" aria-hidden="true">
      <line x1="${xL}" y1="2" x2="${xR}" y2="2" stroke="rgba(94,19,36,0.22)" stroke-width="1" />
      ${axisSvg}
    </svg>
  `;
}

function buildYearlyCollabMixSvg(mixSeries, targetYear) {
  if (!Array.isArray(mixSeries) || mixSeries.length === 0) return '';
  const pts = mixSeries.slice(-11);
  const maxTot = Math.max(1, ...pts.map((p) => Number(p.firstTimeCount || 0) + Number(p.returningCount || 0)));
  const W = 420;
  const H = 132;
  const padL = 22;
  const padR = 10;
  const padT = 24;
  const padB = 22;
  const chartW = W - padL - padR;
  const chartH = H - padT - padB;
  const barStep = chartW / pts.length;
  const barW = Math.max(12, barStep * 0.6);

  let bars = '';
  pts.forEach((p, idx) => {
    const newC = Number(p.firstTimeCount || 0);
    const retC = Number(p.returningCount || 0);
    const tot = newC + retC;
    const x = padL + idx * barStep + (barStep - barW) / 2;
    const totalH = tot > 0 ? Math.max(4, (tot / maxTot) * chartH) : 0;
    const retH = tot > 0 ? (retC / tot) * totalH : 0;
    const newH = totalH - retH;
    const yTop = padT + chartH - totalH;
    const yRet = padT + chartH - retH;
    const isTarget = Number(p.year) === Number(targetYear);

    const namesSample =
      Array.isArray(p.firstTimeNames) && p.firstTimeNames.length > 0
        ? ` — Newcomers include ${p.firstTimeNames.slice(0, 4).join(', ')}${newC > 4 ? ` (+${newC - 4} more)` : ''}`
        : '';
    const msg = `${p.year}: ${newC} first-time + ${retC} returning co-author${retC === 1 ? '' : 's'} (${tot} total)${namesSample}`;

    bars += `
      <g class="svg-interactive-bar${isTarget ? ' is-selected' : ''}" data-fig-msg="${escapeHtml(msg)}">
        <rect x="${(x - 3).toFixed(1)}" y="${padT}" width="${(barW + 6).toFixed(1)}" height="${chartH + 20}" fill="transparent" />
        <rect class="stacked-bar-frame" x="${(x - 2).toFixed(1)}" y="${(yTop - 2).toFixed(1)}" width="${(barW + 4).toFixed(1)}" height="${(totalH + 4).toFixed(1)}" rx="2.5" fill="none" stroke="#d9381e" stroke-width="1.5" opacity="0" />
        ${retH > 0.5 ? `<rect x="${x.toFixed(1)}" y="${yRet.toFixed(1)}" width="${barW.toFixed(1)}" height="${retH.toFixed(1)}" fill="${isTarget ? '#5e1324' : '#141413'}" />` : ''}
        ${newH > 0.5 ? `<rect x="${x.toFixed(1)}" y="${yTop.toFixed(1)}" width="${barW.toFixed(1)}" height="${newH.toFixed(1)}" rx="1.5" fill="#0b5d44" />` : ''}
        <text x="${(x + barW / 2).toFixed(1)}" y="${(yTop - 5).toFixed(1)}" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="9" font-weight="700" fill="${isTarget ? '#d9381e' : '#43413d'}">${tot}</text>
        <text x="${(x + barW / 2).toFixed(1)}" y="${(H - 8).toFixed(1)}" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="9" fill="${isTarget ? '#d9381e' : '#6c6860'}" font-weight="${isTarget ? '700' : '500'}">${String(p.year).slice(-2)}</text>
      </g>
    `;
  });

  return `
    <svg viewBox="0 0 ${W} ${H}" class="figure-svg" role="img" aria-label="New vs returning co-authors per year stacked bar chart">
      <rect x="${padL}" y="4" width="9" height="9" rx="1.5" fill="#0b5d44" />
      <text x="${padL + 13}" y="12" font-family="JetBrains Mono, monospace" font-size="8.2" font-weight="700" fill="#0b5d44">FIRST-TIME CO-AUTHORS</text>
      <rect x="${padL + 148}" y="4" width="9" height="9" rx="1.5" fill="#141413" />
      <text x="${padL + 161}" y="12" font-family="JetBrains Mono, monospace" font-size="8.2" font-weight="700" fill="#43413d">RETURNING PARTNERS</text>
      <line x1="${padL}" y1="${padT + chartH}" x2="${W - padR}" y2="${padT + chartH}" stroke="#141413" stroke-width="1" />
      <line x1="${padL}" y1="${padT}" x2="${W - padR}" y2="${padT}" stroke="rgba(20,20,19,0.12)" stroke-dasharray="3 3" />
      ${bars}
    </svg>
  `;
}

let svgChartGradSeq = 0;

function formatCompactAxisNum(n) {
  const v = Number(n || 0);
  if (v >= 10000) return `${Math.round(v / 1000)}k`;
  if (v >= 1000) {
    const k = Math.round((v / 1000) * 10) / 10;
    return Number.isInteger(k) ? `${k}k` : `${k.toFixed(1)}k`;
  }
  return String(Math.round(v));
}

function computeNiceAxisTicks(rawMax, targetIntervals = 4) {
  const safeMax = Math.max(0, Number(rawMax || 0));
  if (safeMax <= 0) return { ticks: [0, 1], axisMax: 1 };
  if (safeMax <= 4) {
    const ticks = [];
    for (let i = 0; i <= Math.ceil(safeMax); i++) ticks.push(i);
    return { ticks, axisMax: Math.ceil(safeMax) };
  }
  const roughStep = safeMax / targetIntervals;
  const mag = Math.pow(10, Math.floor(Math.log10(roughStep)));
  const norm = roughStep / mag;
  const niceNorm = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10;
  const step = Math.max(1, Math.round(niceNorm * mag));
  const axisMax = Math.ceil(safeMax / step) * step;
  const ticks = [];
  for (let v = 0; v <= axisMax; v += step) ticks.push(v);
  return { ticks, axisMax };
}

function buildArchiveCohortBarChartSvg(cohortSeries, targetYear, opts = {}) {
  if (!Array.isArray(cohortSeries) || cohortSeries.length === 0) return '';
  const cutoffYr = Number(opts.cutoffYear || Number(targetYear) - 5);
  const selectedYear = opts.selectedYear ? Number(opts.selectedYear) : null;

  // Build full continuous bibliography span from earliest cited publication year through targetYear (never truncated!)
  const byYr = new Map();
  let minYr = Number(targetYear);
  let maxYr = Number(targetYear);
  for (const item of cohortSeries) {
    const py = Number(item?.pubYear);
    if (!Number.isFinite(py) || py < 1800 || py > Number(targetYear) + 1) continue;
    byYr.set(py, item);
    if (py < minYr) minYr = py;
    if (py > maxYr) maxYr = py;
  }
  const pts = [];
  for (let yr = minYr; yr <= maxYr; yr++) {
    const hit = byYr.get(yr);
    pts.push(
      hit || {
        pubYear: yr,
        count: 0,
        isArchive: yr <= cutoffYr,
        papers: [],
      }
    );
  }
  if (pts.length === 0) return '';

  const totalSum = Math.max(
    1,
    Number(opts.totalLinksCount || 0) || pts.reduce((acc, p) => acc + Number(p.count || 0), 0)
  );
  const rawMax = Math.max(1, ...pts.map((p) => Number(p.count || 0)));
  const { ticks, axisMax } = computeNiceAxisTicks(rawMax, 4);

  const isHero = Boolean(opts.hero);
  const isScrollable = pts.length > 16;
  const baseW = isHero ? 500 : 420;
  const H = isHero ? (isScrollable ? 252 : 272) : 168;
  const padL = 50;
  const padR = isScrollable ? 44 : 14;
  const padT = isHero ? 20 : 18;
  const padB = isScrollable ? 28 : 44;
  const minBarStep = isHero ? 30 : 25;
  const W = isScrollable ? Math.max(baseW, padL + padR + pts.length * minBarStep) : baseW;
  const chartW = W - padL - padR;
  const chartH = H - padT - padB;
  const barStep = chartW / pts.length;
  const barW = Math.max(7, Math.min(34, barStep * 0.66));
  const useFullYear = pts.length <= 8;

  const yOf = (val) => padT + chartH - (Number(val || 0) / axisMax) * chartH;

  // Y-axis gridlines & numeric labels (mirrored on right edge when horizontally scrollable)
  const yGridSvg = ticks
    .map((t) => {
      const y = yOf(t);
      const isZero = t === 0;
      return `
        <line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}"
              stroke="${isZero ? '#141413' : 'rgba(20,20,19,0.12)'}"
              stroke-width="${isZero ? '1.2' : '0.85'}"
              ${isZero ? '' : 'stroke-dasharray="3 3"'} />
        <text x="${padL - 7}" y="${y.toFixed(1)}" text-anchor="end" dominant-baseline="middle"
              font-family="JetBrains Mono, monospace" font-size="9.2" fill="#5e5a52">${formatCompactAxisNum(t)}</text>
        ${
          isScrollable
            ? `<text x="${W - padR + 7}" y="${y.toFixed(1)}" text-anchor="start" dominant-baseline="middle"
                    font-family="JetBrains Mono, monospace" font-size="9.2" fill="#5e5a52">${formatCompactAxisNum(t)}</text>`
            : ''
        }
      `;
    })
    .join('');

  // Vertical dashed cutoff divider between Older Works and Recent
  let cutoffDividerSvg = '';
  const firstRecentIdx = pts.findIndex((p) => !p.isArchive);
  if (firstRecentIdx > 0 && firstRecentIdx < pts.length) {
    const divX = padL + firstRecentIdx * barStep;
    cutoffDividerSvg = `
      <line x1="${divX.toFixed(1)}" y1="${(padT - 8).toFixed(1)}" x2="${divX.toFixed(1)}" y2="${(padT + chartH).toFixed(1)}"
            stroke="rgba(169, 120, 34, 0.72)" stroke-width="1.2" stroke-dasharray="4 3" />
    `;
  }

  let bars = '';
  pts.forEach((p, idx) => {
    const val = Number(p.count || 0);
    const bh = val > 0 ? Math.max(3, (val / axisMax) * chartH) : 0;
    const cxBar = padL + idx * barStep + barStep / 2;
    const x = cxBar - barW / 2;
    const y = padT + chartH - bh;
    const isArch = Boolean(p.isArchive);
    const isSelected = selectedYear !== null && Number(p.pubYear) === selectedYear;
    const fill = isArch ? '#132a1e' : '#d9381e';
    const pctShare = Math.round((val / totalSum) * 100);
    const msg = `Published in ${p.pubYear} · ${val.toLocaleString()} citation${val === 1 ? '' : 's'} in ${targetYear} (${pctShare}%)`;
    const yr = Number(p.pubYear);
    const isEdge = idx === 0 || idx === pts.length - 1;
    const yrLbl = useFullYear || isEdge || yr % 5 === 0 ? String(yr) : `’${String(yr).slice(-2)}`;
    const showVal = val > 0;
    const hitW = Math.max(barStep, 16);
    const interactiveCls = val > 0 ? `svg-interactive-bar${isSelected ? ' is-selected' : ''}` : 'svg-zero-bar';
    const interactiveAttrs =
      val > 0
        ? `data-arch-bar-yr="${p.pubYear}" data-fig-msg="${escapeHtml(msg)}" role="button" tabindex="0" aria-label="${escapeHtml(msg)}"`
        : '';

    bars += `
      <g class="${interactiveCls}" ${interactiveAttrs}>
        ${val > 0 ? `<rect x="${(cxBar - hitW / 2).toFixed(1)}" y="${padT}" width="${hitW.toFixed(1)}" height="${chartH + 22}" fill="transparent" />` : ''}
        ${
          val > 0
            ? `<rect class="bar-rect is-semantic-bar" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${bh.toFixed(1)}" rx="${barW >= 8 ? '2' : '1'}" fill="${fill}" />`
            : ''
        }
        ${
          showVal
            ? `<text x="${cxBar.toFixed(1)}" y="${Math.max(padT - 3, y - 5).toFixed(1)}" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="8.8" font-weight="700" fill="${isSelected ? '#a97822' : fill}">${formatCompactAxisNum(val)}</text>`
            : ''
        }
        <line x1="${cxBar.toFixed(1)}" y1="${(padT + chartH).toFixed(1)}" x2="${cxBar.toFixed(1)}" y2="${(padT + chartH + 4).toFixed(1)}" stroke="rgba(20,20,19,0.45)" stroke-width="0.9" />
        <text x="${cxBar.toFixed(1)}" y="${(padT + chartH + 17).toFixed(1)}" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="8.8" fill="${isSelected ? '#a97822' : isArch ? '#3e3b35' : '#d9381e'}" font-weight="${isSelected || !isArch ? '700' : '600'}">${yrLbl}</text>
      </g>
    `;
  });

  const yMid = padT + chartH / 2;
  const xMid = padL + chartW / 2;
  const hasArchiveBars = pts.some((p) => Boolean(p.isArchive) && Number(p.count || 0) > 0);
  const hasRecentBars = pts.some((p) => !p.isArchive && Number(p.count || 0) > 0);
  const olderRangeLbl = minYr < cutoffYr ? `${minYr}–${cutoffYr}` : String(cutoffYr);
  const legendItems = [];
  if (hasArchiveBars) {
    legendItems.push(
      `<span class="chart-legend-item" style="color:#132a1e"><i class="chart-legend-swatch" style="background:#132a1e"></i>OLDER PAPERS (${escapeHtml(olderRangeLbl)})</span>`
    );
  }
  if (hasRecentBars) {
    const recRangeLbl = hasArchiveBars ? `${cutoffYr + 1}–${targetYear}` : `${minYr}–${maxYr}`;
    legendItems.push(
      `<span class="chart-legend-item" style="color:#d9381e"><i class="chart-legend-swatch" style="background:#d9381e"></i>RECENT (${escapeHtml(recRangeLbl)})</span>`
    );
  }

  const svgStyle = isScrollable
    ? ` style="--chart-w:${W}px;--chart-h:${H}px;--chart-ratio:${(W / H).toFixed(4)};"`
    : '';
  const svg = `
    <svg viewBox="0 0 ${W} ${H}"${isScrollable ? ` width="${W}" height="${H}"${svgStyle}` : ''} class="figure-svg${isHero ? ' is-hero-chart archive-bar-svg' : ''}${isScrollable ? ' is-scrollable-chart' : ''}" role="img" aria-label="${escapeHtml(`${targetYear} citations by publication year of cited paper (${minYr}–${maxYr})`)}">
      <!-- Y-Axis Spine & Gridlines -->
      <line x1="${padL}" y1="${padT}" x2="${padL}" y2="${(padT + chartH).toFixed(1)}" stroke="rgba(20,20,19,0.3)" stroke-width="1" />
      ${isScrollable ? `<line x1="${W - padR}" y1="${padT}" x2="${W - padR}" y2="${(padT + chartH).toFixed(1)}" stroke="rgba(20,20,19,0.22)" stroke-width="1" />` : ''}
      ${yGridSvg}
      ${cutoffDividerSvg}
      ${bars}

      <!-- Axis Titles -->
      <text x="14" y="${yMid.toFixed(1)}" transform="rotate(-90 14 ${yMid.toFixed(1)})"
            text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="8.6" font-weight="700" letter-spacing="1.1" fill="#5e5a52">${escapeHtml(String(targetYear))} CITATIONS</text>
      ${
        isScrollable
          ? ''
          : `<text x="${xMid.toFixed(1)}" y="${H - 7}" text-anchor="middle"
                  font-family="JetBrains Mono, monospace" font-size="8.6" font-weight="700" letter-spacing="1.2" fill="#5e5a52">PUBLICATION YEAR (${minYr}–${maxYr})</text>`
      }
    </svg>
  `;

  return `
    <div class="chart-scroll-shell">
      <div class="chart-legend-bar">
        <span class="chart-legend-items">${legendItems.join('')}</span>
        ${
          isScrollable
            ? `<span class="chart-scroll-hint">
                 <button type="button" class="chart-scroll-btn" data-chart-scroll="-1" aria-label="Scroll earlier years">‹</button>
                 <span>${minYr}–${maxYr}</span>
                 <button type="button" class="chart-scroll-btn" data-chart-scroll="1" aria-label="Scroll later years">›</button>
               </span>`
            : ''
        }
      </div>
      ${isScrollable ? `<div class="chart-scroll-viewport" data-auto-scroll-right="true">${svg}</div><div class="chart-axis-footer">PUBLICATION YEAR (${minYr}–${maxYr})</div>` : svg}
    </div>
  `;
}

function buildShouldersCohortBarChartSvg(cohortSeries, targetYear, opts = {}) {
  if (!Array.isArray(cohortSeries) || cohortSeries.length === 0) return '';
  const cutoffYr = Number(opts.cutoffYear || Number(targetYear) - 5);
  const selectedKey = opts.selectedKey !== undefined && opts.selectedKey !== null ? String(opts.selectedKey) : null;

  const validItems = cohortSeries
    .filter((item) => Number.isFinite(Number(item?.pubYear)) && Number(item.pubYear) >= 1800 && Number(item.pubYear) <= Number(targetYear) + 1)
    .sort((a, b) => Number(a.pubYear) - Number(b.pubYear));
  if (validItems.length === 0) return '';

  // Full continuous reference publication-year span from earliest cited paper through targetYear (never truncated to <= X!)
  const minYr = Number(validItems[0].pubYear);
  const maxYr = Math.max(Number(targetYear), Number(validItems[validItems.length - 1].pubYear));
  const byYr = new Map();
  for (const item of validItems) {
    byYr.set(Number(item.pubYear), item);
  }

  const pts = [];
  for (let yr = minYr; yr <= maxYr; yr++) {
    const hit = byYr.get(yr);
    pts.push({
      key: String(yr),
      pubYear: yr,
      count: Number(hit?.count || 0),
      isArchive: yr <= cutoffYr,
      papers: hit?.papers || [],
    });
  }
  if (pts.length === 0) return '';

  const totalSum = Math.max(
    1,
    Number(opts.totalLinksCount || 0) || pts.reduce((acc, p) => acc + Number(p.count || 0), 0)
  );
  const rawMax = Math.max(1, ...pts.map((p) => Number(p.count || 0)));
  const { ticks, axisMax } = computeNiceAxisTicks(rawMax, 4);

  const isScrollable = pts.length > 16;
  const baseW = 500;
  const H = isScrollable ? 228 : 226;
  const padL = 48;
  const padR = isScrollable ? 44 : 14;
  const padT = 18;
  const padB = isScrollable ? 28 : 40;
  const minBarStep = 30;
  const W = isScrollable ? Math.max(baseW, padL + padR + pts.length * minBarStep) : baseW;
  const chartW = W - padL - padR;
  const chartH = H - padT - padB;
  const barStep = chartW / pts.length;
  const barW = Math.max(7, Math.min(28, barStep * 0.66));
  const useFullYear = pts.length <= 8;
  const yOf = (val) => padT + chartH - (Number(val || 0) / axisMax) * chartH;

  const yGridSvg = ticks
    .map((t) => {
      const y = yOf(t);
      const isZero = t === 0;
      return `
        <line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}"
              stroke="${isZero ? '#153238' : 'rgba(21,50,56,0.12)'}"
              stroke-width="${isZero ? '1.2' : '0.85'}"
              ${isZero ? '' : 'stroke-dasharray="3 3"'} />
        <text x="${padL - 7}" y="${y.toFixed(1)}" text-anchor="end" dominant-baseline="middle"
              font-family="JetBrains Mono, monospace" font-size="9" fill="#5e5a52">${formatCompactAxisNum(t)}</text>
        ${
          isScrollable
            ? `<text x="${W - padR + 7}" y="${y.toFixed(1)}" text-anchor="start" dominant-baseline="middle"
                    font-family="JetBrains Mono, monospace" font-size="9" fill="#5e5a52">${formatCompactAxisNum(t)}</text>`
            : ''
        }
      `;
    })
    .join('');

  let cutoffDividerSvg = '';
  const firstRecentIdx = pts.findIndex((p) => !p.isArchive);
  if (firstRecentIdx > 0 && firstRecentIdx < pts.length) {
    const divX = padL + firstRecentIdx * barStep;
    cutoffDividerSvg = `
      <line x1="${divX.toFixed(1)}" y1="${(padT - 8).toFixed(1)}" x2="${divX.toFixed(1)}" y2="${(padT + chartH).toFixed(1)}"
            stroke="rgba(169, 120, 34, 0.72)" stroke-width="1.2" stroke-dasharray="4 3" />
    `;
  }

  let bars = '';
  pts.forEach((p, idx) => {
    const val = p.count;
    const bh = val > 0 ? Math.max(3, (val / axisMax) * chartH) : 0;
    const cxBar = padL + idx * barStep + barStep / 2;
    const x = cxBar - barW / 2;
    const y = padT + chartH - bh;
    const isSelected = selectedKey !== null && p.key === selectedKey;
    const fill = p.isArchive ? '#153238' : '#d9381e';
    const pctShare = Math.round((val / totalSum) * 100);
    const msg = `Published in ${p.pubYear} · ${val.toLocaleString()} reference${val === 1 ? '' : 's'} (${pctShare}%)`;
    const yr = p.pubYear;
    const isEdge = idx === 0 || idx === pts.length - 1;
    const yrLbl = useFullYear || isEdge || yr % 5 === 0 ? String(yr) : `’${String(yr).slice(-2)}`;
    const showVal = val > 0;
    const hitW = Math.max(barStep, 16);
    const interactiveCls = val > 0 ? `svg-interactive-bar${isSelected ? ' is-selected' : ''}` : 'svg-zero-bar';
    const interactiveAttrs =
      val > 0
        ? `data-shoulders-bar-key="${escapeHtml(p.key)}" data-fig-msg="${escapeHtml(msg)}" role="button" tabindex="0" aria-label="${escapeHtml(msg)}"`
        : '';

    bars += `
      <g class="${interactiveCls}" ${interactiveAttrs}>
        ${val > 0 ? `<rect x="${(cxBar - hitW / 2).toFixed(1)}" y="${padT}" width="${hitW.toFixed(1)}" height="${chartH + 20}" fill="transparent" />` : ''}
        ${val > 0 ? `<rect class="bar-rect is-semantic-bar" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${bh.toFixed(1)}" rx="${barW >= 8 ? '2' : '1'}" fill="${fill}" />` : ''}
        ${showVal ? `<text x="${cxBar.toFixed(1)}" y="${Math.max(padT - 3, y - 4).toFixed(1)}" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="8.6" font-weight="700" fill="${isSelected ? '#a97822' : fill}">${formatCompactAxisNum(val)}</text>` : ''}
        <line x1="${cxBar.toFixed(1)}" y1="${(padT + chartH).toFixed(1)}" x2="${cxBar.toFixed(1)}" y2="${(padT + chartH + 4).toFixed(1)}" stroke="rgba(21,50,56,0.42)" stroke-width="0.9" />
        <text x="${cxBar.toFixed(1)}" y="${(padT + chartH + 16).toFixed(1)}" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="8.6" fill="${isSelected ? '#a97822' : p.isArchive ? '#2a464c' : '#d9381e'}" font-weight="${isSelected || !p.isArchive ? '700' : '600'}">${escapeHtml(yrLbl)}</text>
      </g>
    `;
  });

  const yMid = padT + chartH / 2;
  const xMid = padL + chartW / 2;
  const hasArchBars = pts.some((p) => p.isArchive && p.count > 0);
  const hasRecBars = pts.some((p) => !p.isArchive && p.count > 0);
  const foundRangeLbl = minYr < cutoffYr ? `${minYr}–${cutoffYr}` : String(cutoffYr);
  const legendItems = [];
  if (hasArchBars) {
    legendItems.push(
      `<span class="chart-legend-item" style="color:#153238"><i class="chart-legend-swatch" style="background:#153238"></i>FOUNDATIONAL (${escapeHtml(foundRangeLbl)})</span>`
    );
  }
  if (hasRecBars) {
    const recRangeLbl = hasArchBars ? `${cutoffYr + 1}–${targetYear}` : `${minYr}–${maxYr}`;
    legendItems.push(
      `<span class="chart-legend-item" style="color:#d9381e"><i class="chart-legend-swatch" style="background:#d9381e"></i>RECENT (${escapeHtml(recRangeLbl)})</span>`
    );
  }

  const svgStyle = isScrollable
    ? ` style="--chart-w:${W}px;--chart-h:${H}px;--chart-ratio:${(W / H).toFixed(4)};"`
    : '';
  const svg = `
    <svg viewBox="0 0 ${W} ${H}"${isScrollable ? ` width="${W}" height="${H}"${svgStyle}` : ''} class="figure-svg is-hero-chart archive-bar-svg${isScrollable ? ' is-scrollable-chart' : ''}" role="img" aria-label="${escapeHtml(`${targetYear} outgoing references by publication year (${minYr}–${maxYr})`)}">
      <line x1="${padL}" y1="${padT}" x2="${padL}" y2="${(padT + chartH).toFixed(1)}" stroke="rgba(21,50,56,0.3)" stroke-width="1" />
      ${isScrollable ? `<line x1="${W - padR}" y1="${padT}" x2="${W - padR}" y2="${(padT + chartH).toFixed(1)}" stroke="rgba(21,50,56,0.22)" stroke-width="1" />` : ''}
      ${yGridSvg}
      ${cutoffDividerSvg}
      ${bars}
      <text x="14" y="${yMid.toFixed(1)}" transform="rotate(-90 14 ${yMid.toFixed(1)})"
            text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="8.4" font-weight="700" letter-spacing="1.1" fill="#5e5a52">REFERENCES</text>
      ${
        isScrollable
          ? ''
          : `<text x="${xMid.toFixed(1)}" y="${H - 6}" text-anchor="middle"
                  font-family="JetBrains Mono, monospace" font-size="8.4" font-weight="700" letter-spacing="1.1" fill="#5e5a52">REFERENCE YEAR (${minYr}–${maxYr})</text>`
      }
    </svg>
  `;

  return `
    <div class="chart-scroll-shell">
      <div class="chart-legend-bar">
        <span class="chart-legend-items">${legendItems.join('')}</span>
        ${
          isScrollable
            ? `<span class="chart-scroll-hint">
                 <button type="button" class="chart-scroll-btn" data-chart-scroll="-1" aria-label="Scroll earlier years">‹</button>
                 <span>${minYr}–${maxYr}</span>
                 <button type="button" class="chart-scroll-btn" data-chart-scroll="1" aria-label="Scroll later years">›</button>
               </span>`
            : ''
        }
      </div>
      ${isScrollable ? `<div class="chart-scroll-viewport" data-auto-scroll-right="true">${svg}</div><div class="chart-axis-footer">REFERENCE YEAR (${minYr}–${maxYr})</div>` : svg}
    </div>
  `;
}

function buildPaperTimelineChartSvg(annualSeries, opts = {}) {
  const rawPts = Array.isArray(annualSeries)
    ? annualSeries
        .map((p) => ({ year: Number(p.year), count: Math.max(0, Number(p.count || 0)) }))
        .filter((p) => Number.isFinite(p.year))
        .sort((a, b) => a.year - b.year)
    : [];

  const targetYr = Number(opts.targetYear || rawPts[rawPts.length - 1]?.year || 2026);
  const pubYr = Number(opts.pubYear || rawPts[0]?.year || targetYr);
  const citesInY = Number(opts.citationsInY || 0);

  // Preserve the FULL year range from publication year through targetYear (never truncated!)
  let pts = rawPts;
  if (pts.length === 0) {
    if (pubYr && pubYr < targetYr) {
      pts = [
        { year: pubYr, count: 0 },
        { year: targetYr, count: citesInY },
      ];
    } else {
      pts = [{ year: targetYr, count: citesInY }];
    }
  }

  const isCompact = Boolean(opts.compact);
  const isScrollable = pts.length > 16;
  const baseW = isCompact ? 420 : 460;
  const H = isCompact ? 176 : 276;
  const padL = 52;
  const padR = isScrollable ? 44 : 24;
  const padT = 30;
  const padB = 44;
  const minStep = isCompact ? 26 : 30;
  const W = isScrollable ? Math.max(baseW, padL + padR + (pts.length - 1) * minStep) : baseW;
  const cw = W - padL - padR;
  const ch = H - padT - padB;

  const lineColor = opts.lineColor || '#132a1e';
  const accentColor = opts.accentColor || '#c9361c';
  const peakColor = opts.peakColor || '#b57b1b';
  const paperBg = opts.paperBg || '#f6f1e4';

  const rawMax = Math.max(1, ...pts.map((p) => p.count));
  const { ticks, axisMax } = computeNiceAxisTicks(rawMax, isCompact ? 3 : 4);
  const yOf = (val) => padT + ch - (Number(val || 0) / axisMax) * ch;

  // Y-axis gridlines & numeric ticks (mirrored on right edge when scrollable)
  const yGridSvg = ticks
    .map((t) => {
      const y = yOf(t);
      const isZero = t === 0;
      return `
        <line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}"
              stroke="${isZero ? '#141413' : 'rgba(20,20,19,0.12)'}"
              stroke-width="${isZero ? '1.2' : '0.85'}"
              ${isZero ? '' : 'stroke-dasharray="3 3"'} />
        <text x="${padL - 7}" y="${y.toFixed(1)}" text-anchor="end" dominant-baseline="middle"
              font-family="JetBrains Mono, monospace" font-size="8.8" fill="#5e5a52">${formatCompactAxisNum(t)}</text>
        ${
          isScrollable
            ? `<text x="${W - padR + 7}" y="${y.toFixed(1)}" text-anchor="start" dominant-baseline="middle"
                    font-family="JetBrains Mono, monospace" font-size="8.8" fill="#5e5a52">${formatCompactAxisNum(t)}</text>`
            : ''
        }
      `;
    })
    .join('');

  const yMid = padT + ch / 2;
  const xMid = padL + cw / 2;

  // Single-year fallback (clean vertical column on labeled X/Y axes)
  if (pts.length === 1) {
    const p = pts[0];
    const barW = 46;
    const x = padL + cw / 2 - barW / 2;
    const bh = Math.max(4, (p.count / axisMax) * ch);
    const y = padT + ch - bh;
    return `
      <svg viewBox="0 0 ${W} ${H}" class="figure-svg${isCompact ? '' : ' is-hero-chart'}" role="img" aria-label="Annual citations chart">
        <line x1="${padL}" y1="${padT}" x2="${padL}" y2="${(padT + ch).toFixed(1)}" stroke="rgba(20,20,19,0.3)" stroke-width="1" />
        ${yGridSvg}
        <g class="svg-interactive-bar" data-fig-msg="${escapeHtml(`${p.year} · ${p.count} citing ${p.count === 1 ? 'study' : 'studies'}`)}">
          <rect class="bar-rect" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW}" height="${bh.toFixed(1)}" rx="2" fill="${accentColor}" />
          <text x="${(x + barW / 2).toFixed(1)}" y="${(y - 6).toFixed(1)}" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="10" font-weight="700" fill="${accentColor}">${p.count}</text>
          <text x="${(x + barW / 2).toFixed(1)}" y="${(padT + ch + 17).toFixed(1)}" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="9.5" font-weight="700" fill="${accentColor}">${p.year}</text>
        </g>
        <text x="14" y="${yMid.toFixed(1)}" transform="rotate(-90 14 ${yMid.toFixed(1)})"
              text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="8.5" font-weight="700" letter-spacing="1.1" fill="#5e5a52">CITATIONS / YEAR</text>
        <text x="${xMid.toFixed(1)}" y="${H - 7}" text-anchor="middle"
              font-family="JetBrains Mono, monospace" font-size="8.5" font-weight="700" letter-spacing="1.3" fill="#5e5a52">YEAR</text>
      </svg>
    `;
  }

  const coords = pts.map((p, i) => ({
    ...p,
    x: padL + (i / (pts.length - 1)) * cw,
    y: yOf(p.count),
  }));

  // Find peak index (prefer latest peak on ties)
  let peakIdx = 0;
  for (let i = 1; i < coords.length; i++) {
    if (coords[i].count >= coords[peakIdx].count) peakIdx = i;
  }
  const lastIdx = coords.length - 1;
  const peakPt = coords[peakIdx];
  const lastPt = coords[lastIdx];

  const gradId = `paperCurveGrad_${++svgChartGradSeq}`;
  const linePath = coords
    .map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
    .join(' ');
  const areaPath = `${linePath} L ${lastPt.x.toFixed(1)} ${(padT + ch).toFixed(1)} L ${coords[0].x.toFixed(1)} ${(padT + ch).toFixed(1)} Z`;

  // X-axis year ticks (every year readable when scrollable; clean non-overlapping stride when fitted)
  const stride = isScrollable ? 1 : coords.length <= 7 ? 1 : coords.length <= 13 ? 2 : 3;
  const xTicksSvg = coords
    .map((c, i) => {
      const isFirst = i === 0;
      const isLast = i === lastIdx;
      const showLbl = isFirst || isLast || (stride === 1 ? true : i % stride === 0 && lastIdx - i >= Math.max(1, stride - 1) && i >= stride);
      const tickMark = `<line x1="${c.x.toFixed(1)}" y1="${(padT + ch).toFixed(1)}" x2="${c.x.toFixed(1)}" y2="${(padT + ch + (showLbl ? 4.5 : 2.5)).toFixed(1)}" stroke="${isLast ? accentColor : 'rgba(20,20,19,0.38)'}" stroke-width="${showLbl ? '1' : '0.75'}" />`;
      if (!showLbl) return tickMark;
      const lbl = coords.length <= 9 || isFirst || isLast || c.year % 5 === 0 ? String(c.year) : `’${String(c.year).slice(-2)}`;
      return `
        ${tickMark}
        <text x="${c.x.toFixed(1)}" y="${(padT + ch + 17).toFixed(1)}" text-anchor="middle"
              font-family="JetBrains Mono, monospace" font-size="8.8"
              font-weight="${isLast ? '700' : '600'}"
              fill="${isLast ? accentColor : '#5e5a52'}">${lbl}</text>
      `;
    })
    .join('');

  // Peak vertical reference line + peak & target callouts
  let calloutsSvg = '';
  if (peakPt.count > 0 && peakIdx !== lastIdx) {
    const peakLblX = Math.max(padL + 36, Math.min(W - padR - 46, peakPt.x));
    const peakLblY = Math.max(15, peakPt.y - 11);
    calloutsSvg += `
      <line x1="${peakPt.x.toFixed(1)}" y1="${peakPt.y.toFixed(1)}" x2="${peakPt.x.toFixed(1)}" y2="${(padT + ch).toFixed(1)}"
            stroke="${peakColor}" stroke-width="1" stroke-dasharray="3 3" opacity="0.65" />
      <text x="${peakLblX.toFixed(1)}" y="${peakLblY.toFixed(1)}" text-anchor="middle"
            font-family="JetBrains Mono, monospace" font-size="8.6" font-weight="700" fill="${peakColor}">PEAK · ${peakPt.count}</text>
    `;
  }
  const lastLblY = Math.max(15, lastPt.y - 11);
  const lastLblText = peakIdx === lastIdx && lastPt.count > 0 ? `PEAK · ${lastPt.count}` : String(lastPt.count);
  const lastLblAnchor = peakIdx === lastIdx ? 'end' : 'middle';
  const lastLblX = peakIdx === lastIdx ? Math.min(W - padR - 2, lastPt.x + 8) : Math.min(W - padR - 4, lastPt.x);
  calloutsSvg += `
    <text x="${lastLblX.toFixed(1)}" y="${lastLblY.toFixed(1)}" text-anchor="${lastLblAnchor}"
          font-family="JetBrains Mono, monospace" font-size="9.2" font-weight="700" fill="${accentColor}">${lastLblText}</text>
  `;

  // Interactive points with generous hit areas
  const dotsSvg = coords
    .map((c, idx) => {
      const isLast = idx === lastIdx;
      const isPeak = idx === peakIdx && c.count > 0;
      const r = isLast ? 5.2 : isPeak ? 4.4 : 3.3;
      const fill = isLast ? accentColor : isPeak ? peakColor : lineColor;
      const suffix =
        isPeak && isLast
          ? ` (Peak & ${targetYr})`
          : isPeak
            ? ' (Peak year)'
            : isLast
              ? ` (${targetYr})`
              : '';
      const msg = `${c.year} · ${c.count} citing ${c.count === 1 ? 'study' : 'studies'}${suffix}`;
      return `
        <g class="svg-interactive-point${isLast ? ' is-target-pt' : ''}" data-fig-msg="${escapeHtml(msg)}">
          <circle cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="13" fill="transparent" />
          <circle class="svg-pt-halo" cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="${(r + 3).toFixed(1)}" fill="none" stroke="${accentColor}" stroke-width="1.5" opacity="0" />
          <circle class="svg-interactive-dot" cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="${r}" fill="${fill}" stroke="${paperBg}" stroke-width="1.6" />
        </g>
      `;
    })
    .join('');

  const minYr = pts[0].year;
  const maxYr = pts[pts.length - 1].year;
  const svgStyle = isScrollable
    ? ` style="--chart-w:${W}px;--chart-h:${H}px;--chart-ratio:${(W / H).toFixed(4)};"`
    : '';
  const svg = `
    <svg viewBox="0 0 ${W} ${H}"${isScrollable ? ` width="${W}" height="${H}"${svgStyle}` : ''} class="figure-svg${isCompact ? '' : ' is-hero-chart'}${isScrollable ? ' is-scrollable-chart' : ''}" role="img" aria-label="Annual citations trajectory chart (${minYr}–${maxYr})">
      <defs>
        <linearGradient id="${gradId}" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="${lineColor}" stop-opacity="0.22" />
          <stop offset="100%" stop-color="${lineColor}" stop-opacity="0.02" />
        </linearGradient>
      </defs>

      <!-- Y-Axis Spine & Gridlines -->
      <line x1="${padL}" y1="${padT}" x2="${padL}" y2="${(padT + ch).toFixed(1)}" stroke="rgba(20,20,19,0.3)" stroke-width="1" />
      ${isScrollable ? `<line x1="${W - padR}" y1="${padT}" x2="${W - padR}" y2="${(padT + ch).toFixed(1)}" stroke="rgba(20,20,19,0.22)" stroke-width="1" />` : ''}
      ${yGridSvg}

      <!-- Area + Curve -->
      <path d="${areaPath}" fill="url(#${gradId})" />
      <path d="${linePath}" fill="none" stroke="${lineColor}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" />

      <!-- Peak & Endpoint Callouts -->
      ${calloutsSvg}

      <!-- X-Axis Ticks -->
      ${xTicksSvg}

      <!-- Interactive Dots -->
      ${dotsSvg}

      <!-- Axis Titles -->
      <text x="14" y="${yMid.toFixed(1)}" transform="rotate(-90 14 ${yMid.toFixed(1)})"
            text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="8.5" font-weight="700" letter-spacing="1.1" fill="#5e5a52">CITATIONS / YEAR</text>
      ${
        isScrollable
          ? ''
          : `<text x="${xMid.toFixed(1)}" y="${H - 7}" text-anchor="middle"
                  font-family="JetBrains Mono, monospace" font-size="8.5" font-weight="700" letter-spacing="1.3" fill="#5e5a52">YEAR (${minYr}–${maxYr})</text>`
      }
    </svg>
  `;

  if (!isScrollable) return svg;
  return `
    <div class="chart-scroll-shell">
      <div class="chart-legend-bar">
        <span class="chart-legend-items"><span>FULL HISTORY (${minYr}–${maxYr})</span></span>
        <span class="chart-scroll-hint">
          <button type="button" class="chart-scroll-btn" data-chart-scroll="-1" aria-label="Scroll earlier years">‹</button>
          <span>${minYr}–${maxYr}</span>
          <button type="button" class="chart-scroll-btn" data-chart-scroll="1" aria-label="Scroll later years">›</button>
        </span>
      </div>
      <div class="chart-scroll-viewport" data-auto-scroll-right="true">${svg}</div>
      <div class="chart-axis-footer">YEAR (${minYr}–${maxYr})</div>
    </div>
  `;
}

function buildLifespanSparklineSvg(annualSeries, opts = {}) {
  return buildPaperTimelineChartSvg(annualSeries, { compact: true, ...opts });
}

function buildCompactReferencesBlock(papers) {
  if (!Array.isArray(papers) || papers.length === 0) return '';
  return `
    <div class="appendix-refs-block">
      <div class="appendix-refs-heading">VERIFIED SOURCE PAPERS (${papers.length})</div>
      <div class="appendix-ref-chips">
        ${papers
          .map(
            (p) => `
          <a href="${escapeHtml(p.url)}" target="_blank" rel="noopener noreferrer" class="appendix-ref-link">
            <span class="appendix-ref-role">${p.role === 'researcher_work' ? 'YOURS' : 'CITING'}</span>
            <span class="appendix-ref-title">${escapeHtml(p.title)}${p.year ? ` (${p.year})` : ''}</span>
            <span class="appendix-ref-arrow">↗</span>
          </a>
        `
          )
          .join('')}
      </div>
    </div>
  `;
}

function buildFigureSheetHtml(card, story) {
  const vd = card.visualData || {};
  const back = card.back || { papers: [], metrics: [], passages: [] };
  const targetYear = story.year || 2026;
  const plates = [];

  // 1. Cover Back -> Career Publications Bar Chart + Top External Citing Institutions
  if (card.kind === 'year_overview') {
    if (Array.isArray(vd.yearlyPubSeries) && vd.yearlyPubSeries.length > 0) {
      plates.push(`
        <section class="figure-plate">
          <div class="figure-plate-head">
            <div>
              <div class="figure-id">FIG. 1 · PUBLICATION CADENCE</div>
              <div class="figure-caption">Annual Indexed Output (${targetYear} in Vermilion)</div>
            </div>
          </div>
          ${buildYearlyBarChartSvg(vd.yearlyPubSeries, targetYear)}
          <div class="figure-inspector-bar" data-inspector></div>
        </section>
      `);
    }
    if (Array.isArray(vd.topInstitutions) && vd.topInstitutions.length > 0) {
      plates.push(`
        <section class="figure-plate">
          <div class="figure-plate-head">
            <div>
              <div class="figure-id">FIG. 2 · EXTERNAL REACH</div>
              <div class="figure-caption">Top Outside Institutions Citing You in ${targetYear}</div>
            </div>
          </div>
          ${buildHorizontalBarsHtml(vd.topInstitutions, {
            labelKey: 'name',
            countKey: 'count',
            detailBuilder: (it) => ({
              text: `${it.name} (${it.count} citations) — e.g. “${it.sampleTitle || 'Citing paper'}”`,
              url: it.sampleUrl || '',
              linkLabel: 'Open paper ↗',
            }),
          })}
          <div class="figure-inspector-bar" data-inspector></div>
        </section>
      `);
    }
  }

  // 2. Globe Back -> Top 10 Countries Bar Chart + Top External Institutions
  else if (card.kind === 'research_passport') {
    if (Array.isArray(vd.countries) && vd.countries.length > 0) {
      plates.push(`
        <section class="figure-plate">
          <div class="figure-plate-head">
            <div>
              <div class="figure-id">FIG. 1 · GEOGRAPHIC DISTRIBUTION</div>
              <div class="figure-caption">Top Citing Countries in ${targetYear}</div>
            </div>
          </div>
          ${buildHorizontalBarsHtml(vd.countries, {
            labelKey: 'country',
            countKey: 'count',
            detailBuilder: (c) => ({
              text: `${c.country}: ${c.count} citing papers${c.sampleInstitution ? ` · ${c.sampleInstitution}` : ''}${c.sampleTitle ? ` — “${c.sampleTitle}”` : ''}`,
              url: c.sampleUrl || '',
              linkLabel: 'Open paper ↗',
            }),
          })}
          <div class="figure-inspector-bar" data-inspector></div>
        </section>
      `);
    }
    if (Array.isArray(vd.topInstitutions) && vd.topInstitutions.length > 0) {
      plates.push(`
        <section class="figure-plate">
          <div class="figure-plate-head">
            <div>
              <div class="figure-id">FIG. 2 · CITING UNIVERSITIES</div>
              <div class="figure-caption">Most Active External Labs</div>
            </div>
          </div>
          ${buildHorizontalBarsHtml(vd.topInstitutions.slice(0, 6), {
            labelKey: 'name',
            countKey: 'count',
            detailBuilder: (it) => ({
              text: `${it.name} (${it.count} citations) — “${it.sampleTitle || ''}”`,
              url: it.sampleUrl || '',
              linkLabel: 'Open paper ↗',
            }),
          })}
          <div class="figure-inspector-bar" data-inspector></div>
        </section>
      `);
    }
  }

  // 3. Crossover Back -> Field-Distance Constellation SVG
  else if (card.kind === 'unexpected_connection') {
    const workA = vd.workATitle || vd.citedTitle || card.back?.papers?.find((p) => p.role === 'researcher_work')?.title || '';
    const urlA = vd.workAUrl || card.back?.papers?.find((p) => p.role === 'researcher_work')?.url || '';
    const workB = vd.workBTitle || vd.citingTitle || card.back?.papers?.find((p) => p.role !== 'researcher_work')?.title || '';
    const urlB = vd.workBUrl || card.back?.papers?.find((p) => p.role !== 'researcher_work')?.url || '';
    const defaultPair = [
      workA ? `<div><strong>Yours:</strong> <a href="${escapeHtml(urlA)}" target="_blank" rel="noopener noreferrer">${escapeHtml(workA)} ↗</a></div>` : '',
      workB ? `<div style="margin-top:5px;"><strong>Citing:</strong> <a href="${escapeHtml(urlB)}" target="_blank" rel="noopener noreferrer">${escapeHtml(workB)} ↗</a></div>` : '',
    ].filter(Boolean).join('');
    plates.push(`
      <section class="figure-plate">
        <div class="figure-plate-head">
          <div>
            <div class="figure-id">FIG. 1 · CROSS-FIELD CONSTELLATION</div>
            <div class="figure-caption">Citation Bridge Across Disciplines</div>
          </div>
        </div>
        ${buildFieldConstellationSvg(vd, card)}
        <div class="figure-inspector-bar" data-inspector>${defaultPair}</div>
      </section>
    `);
  }

  // 4. In Dialogue Back -> Complete Paper Ledgers (Their 2026 Studies + Your Cited Papers, zero duplicate graph!)
  else if (card.kind === 'secret_superfan') {
    const links = Array.isArray(vd.bipartiteLinks) ? vd.bipartiteLinks : [];
    const fanName = vd.superfanName || 'Independent Scholar';
    const model = buildDialogueGraphModel(links, card.back?.papers, story.researcher.canonicalUrl);

    if (model.allStudies.length > 0) {
      plates.push(`
        <section class="figure-plate">
          <div class="figure-plate-head">
            <div>
              <div class="figure-id">FIG. 1 · THEIR ${escapeHtml(String(targetYear))} STUDIES (${model.allStudies.length})</div>
              <div class="figure-caption">Studies by ${escapeHtml(fanName)} Building on Your Work</div>
            </div>
          </div>
          <div class="superfan-all-studies-list">
            ${model.allStudies
              .map(
                (st) => `
              <a class="superfan-study-row" href="${escapeHtml(st.url || '#')}" target="_blank" rel="noopener noreferrer">
                <div class="superfan-study-row-top">
                  <span class="superfan-study-row-title">“${escapeHtml(st.title)}”</span>
                  <span class="superfan-study-row-cnt">${st.citedPapers.length > 0 ? `${st.citedPapers.length} cited ` : ''}↗</span>
                </div>
                ${
                  st.citedPapers.length > 0
                    ? `<div class="dialogue-back-pills">${st.citedPapers
                        .map((cp) => `<span class="dc-tag">${escapeHtml(truncateText(cp.title, 44))}</span>`)
                        .join('')}</div>`
                    : ''
                }
              </a>
            `
              )
              .join('')}
          </div>
        </section>
      `);
    }

    if (model.allCited.length > 0) {
      plates.push(`
        <section class="figure-plate">
          <div class="figure-plate-head">
            <div>
              <div class="figure-id">FIG. ${model.allStudies.length > 0 ? '2' : '1'} · YOUR CITED PAPERS (${model.allCited.length})</div>
              <div class="figure-caption">Your Works Referenced by ${escapeHtml(fanName)} in ${escapeHtml(String(targetYear))}</div>
            </div>
          </div>
          <div class="superfan-all-studies-list">
            ${model.allCited
              .map(
                (cp) => `
              <a class="superfan-study-row is-cited-paper" href="${escapeHtml(cp.url || '#')}" target="_blank" rel="noopener noreferrer">
                <div class="superfan-study-row-top">
                  <span class="superfan-study-row-title">“${escapeHtml(cp.title)}”</span>
                  <span class="superfan-study-row-cnt">${cp.citingStudies.length} ${cp.citingStudies.length === 1 ? 'study' : 'studies'} ↗</span>
                </div>
                <div class="superfan-study-row-refs">
                  ${escapeHtml(cp.citingStudies.map((s) => truncateText(s.title, 48)).join(' · '))}
                </div>
              </a>
            `
              )
              .join('')}
          </div>
        </section>
      `);
    }
  }

  // 5. Linguistic DNA Back -> Interactive 2026 Lexical Concordance + Title Style & Archive (Zero Redundancy with Front!)
  else if (card.kind === 'linguistic_dna') {
    const sortedPetWords = Array.isArray(vd.petWords)
      ? [...vd.petWords]
          .sort((a, b) => Number(b.overIndexMultiple || b.count || 0) - Number(a.overIndexMultiple || a.count || 0))
          .slice(0, 4)
      : [];
    const totalY = Number(vd.totalPapersInY || 0);

    const highlightTermInTitle = (title, word) => {
      const safeTitle = escapeHtml(title || '');
      const cleanW = String(word || '').replace(/[^a-zA-Z0-9-]/g, '');
      if (!cleanW) return safeTitle;
      const re = new RegExp(`(${cleanW}[a-z]*)`, 'gi');
      return safeTitle.replace(re, '<mark class="lex-conc-hl">$1</mark>');
    };

    const buildConcordancePanel = (pw) => {
      if (!pw) return '<div class="figure-hint">Select a signature word above.</div>';
      const refs = Array.isArray(pw.paperRefs) ? pw.paperRefs : [];
      const mult = Number(pw.overIndexMultiple || 0);
      const countTxt = totalY > 0 ? `${pw.count} of ${totalY} papers` : `${pw.count} papers`;
      const metaLine = mult >= 1.5 ? `${countTxt} · ${mult.toFixed(1)}× peer rate` : countTxt;
      const listHtml =
        refs.length > 0
          ? refs
              .map(
                (r) => `
                  <a class="lex-conc-paper" href="${escapeHtml(r.url || '#')}" target="_blank" rel="noopener noreferrer">
                    <span class="lex-conc-paper-title">${highlightTermInTitle(r.title, pw.word)}</span>
                    <span class="lex-conc-paper-arrow">↗</span>
                  </a>
                `
              )
              .join('')
          : `<div class="figure-hint">Appeared across your ${targetYear} titles &amp; abstracts.</div>`;

      return `
        <div class="lex-conc-meta">
          <span class="lex-conc-word-chip">“${escapeHtml(pw.word)}”</span>
          <span class="lex-conc-stat">${escapeHtml(metaLine)}</span>
        </div>
        <div class="lex-conc-papers">${listHtml}</div>
      `;
    };

    if (sortedPetWords.length > 0) {
      plates.push(`
        <section class="figure-plate">
          <div class="figure-plate-head">
            <div>
              <div class="figure-id">FIG. 1 · IN CONTEXT — ${targetYear} CONCORDANCE</div>
              <div class="figure-caption">Exact Papers Where Your Signature Words Appeared</div>
            </div>
          </div>
          <div class="lex-conc-tabs" role="tablist" aria-label="Signature words concordance">
            ${sortedPetWords
              .map(
                (pw, idx) => `
                  <button type="button" class="lex-conc-tab${idx === 0 ? ' is-active' : ''}" data-lex-conc-idx="${idx}">
                    <span>${escapeHtml(pw.word)}</span>
                    <span class="lex-conc-tab-cnt">${pw.count}</span>
                  </button>
                `
              )
              .join('')}
          </div>
          <div id="lex-concordance-panel" class="lex-conc-panel">
            ${buildConcordancePanel(sortedPetWords[0])}
          </div>
        </section>
      `);
    }

    // FIG. 2: 2026 Title Craft & Extremes (harvests all unique target-year papers across the story)
    const yPaperMap = new Map();
    const addYPaper = (title, url) => {
      const clean = String(title || '').trim();
      if (!clean || clean.length < 4) return;
      const key = clean.toLowerCase();
      if (!yPaperMap.has(key)) {
        yPaperMap.set(key, { title: clean, url: url || story.researcher.canonicalUrl || '#' });
      }
    };
    const coverCard = story.cards?.find((c) => c.kind === 'year_overview');
    const pubSeries = coverCard?.visualData?.yearlyPubSeries || [];
    const targetYrBucket = Array.isArray(pubSeries)
      ? pubSeries.find((pt) => Number(pt.year) === Number(targetYear))
      : null;
    if (targetYrBucket && Array.isArray(targetYrBucket.papers)) {
      for (const p of targetYrBucket.papers) addYPaper(p.title, p.url);
    }
    for (const c of Array.isArray(vd.coinedNames) ? vd.coinedNames : []) {
      if (typeof c === 'object' && c?.title) addYPaper(c.title, c.url);
    }
    for (const pw of sortedPetWords) {
      for (const r of pw.paperRefs || []) addYPaper(r.title, r.url);
    }
    for (const p of back.papers || []) {
      if (p.role === 'researcher_work' && (!p.year || Number(p.year) === Number(targetYear))) {
        addYPaper(p.title, p.url);
      }
    }

    const yPapers = [...yPaperMap.values()].map((p) => ({
      ...p,
      wordCount: p.title.trim().split(/\s+/).filter(Boolean).length,
      hasColon: p.title.includes(':'),
      hasQuestion: p.title.includes('?'),
    }));
    if (yPapers.length >= 2) {
      const avgWords =
        Math.round((yPapers.reduce((s, p) => s + p.wordCount, 0) / yPapers.length) * 10) / 10;
      const colonPapers = yPapers.filter((p) => p.hasColon);
      const questionPapers = yPapers.filter((p) => p.hasQuestion);
      const allByLen = [...yPapers].sort((a, b) => a.wordCount - b.wordCount);

      const renderPatternList = (list, mode) => {
        if (!list.length) {
          return `<div class="figure-hint" style="padding:8px;">No ${targetYear} titles matched this pattern.</div>`;
        }
        return list
          .map((p) => {
            let safe = escapeHtml(p.title);
            if (mode === 'colon') {
              safe = safe.replace(/:/, '<mark class="lex-conc-hl">:</mark>');
            } else if (mode === 'question') {
              safe = safe.replace(/\?/g, '<mark class="lex-conc-hl">?</mark>');
            }
            return `
              <a class="lex-pattern-row" href="${escapeHtml(p.url)}" target="_blank" rel="noopener noreferrer">
                <span class="lex-pattern-title">${safe}</span>
                <span class="lex-pattern-wc">${p.wordCount}w ↗</span>
              </a>
            `;
          })
          .join('');
      };

      const defaultMode = colonPapers.length > 0 ? 'colon' : 'all';
      const defaultList = defaultMode === 'colon' ? colonPapers : allByLen;

      plates.push(`
        <section class="figure-plate">
          <div class="figure-plate-head">
            <div>
              <div class="figure-id">FIG. 2 · ${targetYear} TITLE TRENDS</div>
              <div class="figure-caption">Structural Patterns Across Your ${targetYear} Titles</div>
            </div>
          </div>
          <div class="lex-title-stats" role="tablist" aria-label="Filter 2026 titles by pattern">
            <button type="button" class="lex-tstat is-clickable${defaultMode === 'all' ? ' is-active' : ''}" data-lex-pattern="all">
              <span class="lex-tstat-val">${avgWords}</span>
              <span class="lex-tstat-lbl">Avg Words · All (${yPapers.length})</span>
            </button>
            <button type="button" class="lex-tstat is-clickable${defaultMode === 'colon' ? ' is-active' : ''}" data-lex-pattern="colon">
              <span class="lex-tstat-val">${colonPapers.length}/${yPapers.length}</span>
              <span class="lex-tstat-lbl">Colon-Hook Titles</span>
            </button>
            <button type="button" class="lex-tstat is-clickable${defaultMode === 'question' ? ' is-active' : ''}" data-lex-pattern="question">
              <span class="lex-tstat-val">${questionPapers.length}</span>
              <span class="lex-tstat-lbl">Question Titles</span>
            </button>
          </div>
          <div
            id="lex-title-pattern-list"
            class="lex-pattern-list"
            data-lex-all-papers="${escapeHtml(JSON.stringify(allByLen))}"
          >
            ${renderPatternList(defaultList, defaultMode)}
          </div>
        </section>
      `);
    }
  }

  // 6. Reunion or Collaboration Timeline Back -> Yearly New vs. Returning Mix + Clickable First-Time Y Newcomers
  else if (card.kind === 'reunion' || card.kind === 'new_collaboration') {
    const mixSeries = Array.isArray(vd.yearlyCollabMix) ? vd.yearlyCollabMix : [];
    if (mixSeries.length > 0) {
      const yPoint = mixSeries.find((p) => Number(p.year) === Number(targetYear)) || mixSeries[mixSeries.length - 1];
      const defaultMixMsg = yPoint
        ? `${yPoint.year}: ${yPoint.firstTimeCount} first-time + ${yPoint.returningCount} returning co-authors (${yPoint.firstTimeCount + yPoint.returningCount} total)`
        : '';
      plates.push(`
        <section class="figure-plate">
          <div class="figure-plate-head">
            <div>
              <div class="figure-id">FIG. 1 · NEW VS. RETURNING CO-AUTHORS</div>
              <div class="figure-caption">Annual Co-Author Composition Across Your Career</div>
            </div>
          </div>
          ${buildYearlyCollabMixSvg(mixSeries, targetYear)}
          <div class="figure-inspector-bar" data-inspector>${escapeHtml(defaultMixMsg)}</div>
        </section>
      `);
    }

    const chips = Array.isArray(vd.newCollaboratorChips) ? vd.newCollaboratorChips : [];
    if (chips.length > 0) {
      const totalNewY = Math.max(chips.length, Number(vd.newCount || chips.length));
      const chipsCaption =
        totalNewY > chips.length
          ? `Showing ${chips.length} of ${totalNewY} First-Time Co-Authors in ${targetYear}`
          : `${chips.length} New Voice${chips.length === 1 ? '' : 's'} Who Joined Your Bibliography in ${targetYear}`;
      const firstChip = chips[0];
      const defaultNewcomerHtml =
        firstChip && Array.isArray(firstChip.papers) && firstChip.papers.length > 0
          ? `
            <div class="inspector-paper-heading">${escapeHtml(
              `${firstChip.name} · First-Time ${targetYear} Collaborator`
            )}</div>
            <div class="inspector-paper-list">
              ${firstChip.papers
                .slice(0, 4)
                .map(
                  (p) =>
                    `<a class="inspector-paper-link" href="${escapeHtml(p.url || '#')}" target="_blank" rel="noopener noreferrer">• ${escapeHtml(p.title)} ↗</a>`
                )
                .join('')}
            </div>
          `
          : '';

      plates.push(`
        <section class="figure-plate is-newcomers-plate">
          <div class="figure-plate-head">
            <div>
              <div class="figure-id">FIG. 2 · FIRST-TIME ${targetYear} COLLABORATORS</div>
              <div class="figure-caption">${escapeHtml(chipsCaption)}</div>
            </div>
          </div>
          <div class="newcomer-chips-grid">
            ${chips
              .map((c, idx) => {
                const papers = Array.isArray(c.papers) ? c.papers : [];
                return `
                  <button type="button" class="newcomer-chip${idx === 0 ? ' is-selected' : ''}" data-fig-msg="${escapeHtml(`${c.name} · First-Time ${targetYear} Collaborator`)}" data-fig-papers="${escapeHtml(papers.length ? JSON.stringify(papers) : '')}">
                    ${escapeHtml(c.name)}
                  </button>
                `;
              })
              .join('')}
          </div>
          <div class="figure-inspector-bar is-newcomer-inspector" data-inspector>${defaultNewcomerHtml}</div>
        </section>
      `);
    }
  }

  // 7a. Deep Cut / Sleeper / Breakout / Evergreen Back -> Strictly WHO CITED IT THIS YEAR (and nothing else)
  else if (
    card.kind === 'deep_cut' ||
    card.kind === 'sleeper_hit' ||
    card.kind === 'breakout' ||
    card.kind === 'evergreen'
  ) {
    const pubYr = vd.publicationYear || card.back?.papers?.find((p) => p.role === 'researcher_work')?.year || '';
    const paperTitle =
      vd.paperTitle ||
      vd.shortTitle ||
      card.back?.papers?.find((p) => p.role === 'researcher_work')?.title ||
      'This Paper';
    const paperUrl =
      vd.paperUrl ||
      card.back?.papers?.find((p) => p.role === 'researcher_work')?.url ||
      story.researcher.canonicalUrl ||
      '#';

    const citingList = [];
    const seenCitingTitle = new Set();
    const pushCiting = (item) => {
      const t = String(item?.title || '').trim();
      if (!t) return;
      const k = t.toLowerCase();
      if (seenCitingTitle.has(k)) return;
      seenCitingTitle.add(k);
      citingList.push({
        title: t,
        url: item.url || '#',
        venue: item.venue || null,
        institution: item.institution || null,
        country: item.country || null,
        topic: item.topic || null,
      });
    };
    if (Array.isArray(vd.allCitingWorksInY)) {
      for (const cw of vd.allCitingWorksInY) pushCiting(cw);
    }
    if (citingList.length === 0 && vd.sampleCitingTitle) {
      pushCiting({ title: vd.sampleCitingTitle, url: vd.sampleCitingUrl || '#' });
    }
    for (const p of card.back?.papers || []) {
      if (p.role === 'citing_work' && p.title) {
        pushCiting({ title: p.title, url: p.url || '#', venue: p.venue || null });
      }
    }

    plates.push(`
      <section class="figure-plate is-full-list">
        <div class="figure-plate-head">
          <div>
            <div class="figure-id">WHO CITED IT IN ${escapeHtml(String(targetYear))}</div>
            <div class="figure-caption">${
              citingList.length > 0
                ? `${citingList.length} ${targetYear} ${citingList.length === 1 ? 'Study' : 'Studies'} Citing “${escapeHtml(truncateText(paperTitle, 42))}”${pubYr ? ` (${pubYr})` : ''}`
                : `Citing Studies for “${escapeHtml(truncateText(paperTitle, 42))}”`
            }</div>
          </div>
        </div>
        ${
          citingList.length > 0
            ? `
          <div class="deepcut-citing-list is-solo">
            ${citingList
              .map((cw) => {
                const tags = [cw.institution, cw.country, cw.venue, cw.topic].filter(Boolean).slice(0, 3);
                return `
                  <a class="deepcut-citing-row" href="${escapeHtml(cw.url || '#')}" target="_blank" rel="noopener noreferrer">
                    <div class="deepcut-citing-top">
                      <span class="deepcut-citing-title">“${escapeHtml(cw.title)}”</span>
                      <span class="deepcut-citing-arrow">↗</span>
                    </div>
                    ${
                      tags.length > 0
                        ? `<div class="deepcut-citing-tags">${tags
                            .map((t) => `<span class="dc-tag">${escapeHtml(truncateText(t, 36))}</span>`)
                            .join('')}</div>`
                        : ''
                    }
                  </a>
                `;
              })
              .join('')}
          </div>
        `
            : `
          <div class="deepcut-empty-citing">
            <p>No individual ${escapeHtml(String(targetYear))} citing paper metadata was returned for this record.</p>
            <a class="deepcut-citing-row" href="${escapeHtml(paperUrl)}" target="_blank" rel="noopener noreferrer">
              <div class="deepcut-citing-top">
                <span class="deepcut-citing-title">Inspect citations on Semantic Scholar</span>
                <span class="deepcut-citing-arrow">↗</span>
              </div>
            </a>
          </div>
        `
        }
      </section>
    `);
  }

  // 7b. Archive / Back Catalog Back (`back_catalog`) -> Papers Behind the Infographics (Top Cohort Papers + Papers by Publication Year)
  else if (card.kind === 'back_catalog') {
    const cohorts = Array.isArray(vd.cohortSeries) ? vd.cohortSeries : [];
    const anchors = Array.isArray(vd.topArchiveAnchors) ? vd.topArchiveAnchors : [];
    const cutoffYr = Number(vd.cutoffYear || targetYear - 5);
    const totalLinks = Number(vd.totalLinksCount || 0);
    const sharePct = Math.max(0, Math.min(100, Number(vd.sharePercent || 0)));
    const isRecentAnchors =
      vd.anchorMode === 'recent' ||
      (vd.anchorMode !== 'back_catalog' &&
        sharePct < 45 &&
        anchors.some((a) => Number(a.publicationYear || 0) > cutoffYr));

    if (anchors.length > 0) {
      const fig1Title = isRecentAnchors
        ? `FIG. 1 · RECENT WORK LEADERS (${cutoffYr + 1}–${targetYear})`
        : `FIG. 1 · BACK-CATALOG ANCHORS (≤ ${cutoffYr})`;
      const fig1Caption = isRecentAnchors
        ? `${anchors.length} Recent ${anchors.length === 1 ? 'Paper' : 'Papers'} Leading Your ${targetYear} Citations`
        : `${anchors.length} Older ${anchors.length === 1 ? 'Paper' : 'Papers'} Carrying Your ${targetYear} Citations`;
      plates.push(`
        <section class="figure-plate">
          <div class="figure-plate-head">
            <div>
              <div class="figure-id">${escapeHtml(fig1Title)}</div>
              <div class="figure-caption">${escapeHtml(fig1Caption)}</div>
            </div>
          </div>
          <div class="archive-back-anchors-list">
            ${anchors
              .map((a) => {
                const cnt = Number(a.citationsInY || 0);
                const isRecentRow = Number(a.publicationYear || 0) > cutoffYr;
                const pctOfAll =
                  typeof a.sharePercent === 'number'
                    ? a.sharePercent
                    : totalLinks > 0
                      ? Math.round((cnt / totalLinks) * 100)
                      : 0;
                return `
                  <a class="arch-anchor-row${isRecentRow ? ' is-recent' : ''}" href="${escapeHtml(a.url || '#')}" target="_blank" rel="noopener noreferrer">
                    <span class="arch-anchor-yr">${escapeHtml(String(a.publicationYear || ''))}</span>
                    <div class="arch-anchor-main">
                      <div class="arch-anchor-title">${escapeHtml(a.title)}</div>
                      <div class="arch-anchor-meta">
                        ${a.venue ? `<span>${escapeHtml(truncateText(a.venue, 30))}</span>` : ''}
                        ${pctOfAll >= 1 ? `<span class="arch-anchor-share">${pctOfAll}% of ’${escapeHtml(String(targetYear).slice(-2))}</span>` : ''}
                      </div>
                    </div>
                    <span class="arch-anchor-cnt">${cnt} ↗</span>
                  </a>
                `;
              })
              .join('')}
          </div>
        </section>
      `);
    }

    const cohortsWithPapers = cohorts.filter((c) => Array.isArray(c.papers) && c.papers.length > 0);
    if (cohortsWithPapers.length > 0) {
      const defaultCohort = cohortsWithPapers.reduce(
        (best, c) => (Number(c.count || 0) > Number(best?.count || -1) ? c : best),
        cohortsWithPapers[0]
      );
      const renderCohortPapersHtml = (coh) =>
        (coh?.papers || [])
          .map(
            (p) => `
          <a class="deepcut-citing-row" href="${escapeHtml(p.url || '#')}" target="_blank" rel="noopener noreferrer">
            <div class="deepcut-citing-top">
              <span class="deepcut-citing-title">“${escapeHtml(p.title)}”</span>
              <span class="deepcut-citing-arrow">${card.kind === 'standing_on_shoulders' ? (p.citationsInY > 1 ? `${p.citationsInY}× ` : '') : p.citationsInY ? `${p.citationsInY} ` : ''}↗</span>
            </div>
            ${p.venue ? `<div class="deepcut-citing-tags"><span class="dc-tag">${escapeHtml(truncateText(p.venue, 36))}</span></div>` : ''}
          </a>
        `
          )
          .join('');

      plates.push(`
        <section class="figure-plate">
          <div class="figure-plate-head">
            <div>
              <div class="figure-id">FIG. ${anchors.length > 0 ? '2' : '1'} · PAPERS BY PUBLICATION YEAR</div>
              <div class="figure-caption">Cited Works by Publication Year</div>
            </div>
          </div>
          <div class="archive-vintage-tabs" role="tablist" aria-label="Filter cited papers by publication year">
            ${cohortsWithPapers
              .map(
                (c) => `
              <button type="button" class="archive-vintage-tab${c.pubYear === defaultCohort.pubYear ? ' is-active' : ''}${c.isArchive ? ' is-old' : ' is-recent'}" data-arch-cohort-yr="${escapeHtml(String(c.pubYear))}">
                <span>${escapeHtml(String(c.pubYear))}</span>
                <span class="arch-vtab-cnt">${Number(c.count || 0)}</span>
              </button>
            `
              )
              .join('')}
          </div>
          <div id="archive-vintage-papers-list" class="archive-vintage-papers-list">
            ${renderCohortPapersHtml(defaultCohort)}
          </div>
        </section>
      `);
    }
  }

  // 7c. On Your Desk Back (`on_your_desk`) -> Citation Trail, Mutual Admiration, Recurring Touchstones & Other Voices
  else if (card.kind === 'on_your_desk') {
    const topName = vd.topAuthorName || 'Top Influence';
    const links = Array.isArray(vd.bipartiteLinks) ? vd.bipartiteLinks : [];
    const model = buildDialogueGraphModel(links, card.back?.papers, story.researcher.canonicalUrl);
    const mutuals = Array.isArray(vd.mutualAuthors) ? vd.mutualAuthors : [];
    const recurring = Array.isArray(vd.recurringPapers) ? vd.recurringPapers : [];
    const runners = Array.isArray(vd.runnerUpAuthors) ? vd.runnerUpAuthors : [];
    const selfPct = Number(vd.selfCitationPercent || 0);
    const selfCnt = Number(vd.selfCitationLinksCount || 0);
    let figNum = 1;

    if (model.allStudies.length > 0) {
      plates.push(`
        <section class="figure-plate">
          <div class="figure-plate-head">
            <div>
              <div class="figure-id">FIG. ${figNum++} · CITATION TRAIL (${model.allStudies.length})</div>
              <div class="figure-caption">Your ${escapeHtml(String(targetYear))} Papers Citing ${escapeHtml(topName)}</div>
            </div>
          </div>
          <div class="superfan-all-studies-list">
            ${model.allStudies
              .map(
                (st) => `
              <a class="superfan-study-row" href="${escapeHtml(st.url || '#')}" target="_blank" rel="noopener noreferrer">
                <div class="superfan-study-row-top">
                  <span class="superfan-study-row-title">“${escapeHtml(st.title)}”</span>
                  <span class="superfan-study-row-cnt">${st.citedPapers.length > 0 ? `${st.citedPapers.length} cited ` : ''}↗</span>
                </div>
                ${
                  st.citedPapers.length > 0
                    ? `<div class="dialogue-back-pills">${st.citedPapers
                        .map((cp) => `<span class="dc-tag">${escapeHtml(truncateText(cp.title, 44))}</span>`)
                        .join('')}</div>`
                    : ''
                }
              </a>
            `
              )
              .join('')}
          </div>
        </section>
      `);
    }

    if (mutuals.length > 0) {
      plates.push(`
        <section class="figure-plate">
          <div class="figure-plate-head">
            <div>
              <div class="figure-id">FIG. ${figNum++} · MUTUAL ADMIRATION (${mutuals.length})</div>
              <div class="figure-caption">Outside Researchers You Cited Who Also Cited You in ${escapeHtml(String(targetYear))}</div>
            </div>
          </div>
          <div class="superfan-all-studies-list">
            ${mutuals
              .map(
                (m) => `
              <div class="mutual-author-row">
                <div class="mutual-author-top">
                  <span class="mutual-author-name">${escapeHtml(m.name)}</span>
                  <span class="mutual-author-counts">YOU CITED ${Number(m.youCitedWorksCount || 1)} · CITED YOU ${Number(m.theyCitedYourWorksCount || 1)}</span>
                </div>
                ${
                  m.institution || m.country
                    ? `<div class="mutual-author-sub">${escapeHtml([m.institution, m.country].filter(Boolean).join(' · '))}</div>`
                    : ''
                }
              </div>
            `
              )
              .join('')}
          </div>
        </section>
      `);
    }

    if (recurring.length > 0) {
      plates.push(`
        <section class="figure-plate">
          <div class="figure-plate-head">
            <div>
              <div class="figure-id">FIG. ${figNum++} · RECURRING TOUCHSTONES (${recurring.length})</div>
              <div class="figure-caption">Papers Cited Across Multiple ${escapeHtml(String(targetYear))} Studies</div>
            </div>
          </div>
          <div class="archive-back-anchors-list">
            ${recurring
              .map(
                (r) => `
              <a class="arch-anchor-row is-recent" href="${escapeHtml(r.url || '#')}" target="_blank" rel="noopener noreferrer">
                <span class="arch-anchor-yr">${escapeHtml(String(r.publicationYear || '—'))}</span>
                <div class="arch-anchor-main">
                  <div class="arch-anchor-title">${escapeHtml(r.title)}</div>
                  <div class="arch-anchor-meta">
                    ${r.authors?.[0] ? `<span>${escapeHtml(truncateText(r.authors[0], 24))}${r.authors.length > 1 ? ' et al.' : ''}</span>` : ''}
                    ${r.venue ? `<span>${escapeHtml(truncateText(r.venue, 26))}</span>` : ''}
                  </div>
                </div>
                <span class="arch-anchor-cnt">${Number(r.yourPapersCount || 2)}× ↗</span>
              </a>
            `
              )
              .join('')}
          </div>
        </section>
      `);
    }

    if (runners.length > 0 || selfCnt > 0) {
      plates.push(`
        <section class="figure-plate">
          <div class="figure-plate-head">
            <div>
              <div class="figure-id">FIG. ${figNum++} · MORE VOICES ON YOUR DESK</div>
              <div class="figure-caption">Other Frequently Cited Outside Authors</div>
            </div>
          </div>
          ${
            runners.length > 0
              ? `<div class="desk-runners-grid">
                   ${runners
                     .map(
                       (r) => `
                     <div class="desk-runner-chip">
                       <span class="desk-runner-name">${escapeHtml(r.name)}${r.isMutual ? ' ⇄' : ''}</span>
                       <span class="desk-runner-meta">${Number(r.theirWorksCount || 1)} ${Number(r.theirWorksCount || 1) === 1 ? 'paper' : 'papers'} · ${Number(r.yourPapersCount || 1)} of your studies</span>
                     </div>
                   `
                     )
                     .join('')}
                 </div>`
              : ''
          }
          <div class="desk-self-note">
            Self-citations: ${selfPct}% (${selfCnt.toLocaleString()} of ${Number(vd.totalOutgoingLinks || 0).toLocaleString()} outgoing references)
          </div>
        </section>
      `);
    }
  }

  // 7d. Standing on Shoulders Back (`standing_on_shoulders`) -> Taste Spectrum, Reading Diet & References by Year
  else if (card.kind === 'standing_on_shoulders') {
    const cohorts = Array.isArray(vd.cohortSeries) ? vd.cohortSeries : [];
    const tiers = vd.tasteTiers || null;
    const rarest = vd.rarestFind || null;
    const blockbuster = vd.biggestBlockbuster || null;
    const topVenues = Array.isArray(vd.topVenues) ? vd.topVenues : [];
    const topFields = Array.isArray(vd.topFields) ? vd.topFields : [];
    let figNum = 1;

    if (tiers && Number(tiers.totalWithCount || 0) > 0) {
      const tot = Math.max(1, Number(tiers.totalWithCount || 1));
      const gemPct = Math.round((Number(tiers.hiddenGemsCount || 0) / tot) * 100);
      const midPct = Math.round((Number(tiers.midTierCount || 0) / tot) * 100);
      const estPct = Math.round((Number(tiers.establishedCount || 0) / tot) * 100);
      const hitPct = Math.max(0, 100 - gemPct - midPct - estPct);
      plates.push(`
        <section class="figure-plate">
          <div class="figure-plate-head">
            <div>
              <div class="figure-id">FIG. ${figNum++} · TASTE SPECTRUM</div>
              <div class="figure-caption">Blockbusters vs. Hidden Gems Cited in ${escapeHtml(String(targetYear))}</div>
            </div>
          </div>
          <div class="taste-spectrum-bar" role="img" aria-label="Citation count distribution of referenced papers">
            ${gemPct > 0 ? `<span class="taste-seg-gem" style="width:${Math.max(3, gemPct)}%;"></span>` : ''}
            ${midPct > 0 ? `<span class="taste-seg-mid" style="width:${Math.max(3, midPct)}%;"></span>` : ''}
            ${estPct > 0 ? `<span class="taste-seg-est" style="width:${Math.max(3, estPct)}%;"></span>` : ''}
            ${hitPct > 0 ? `<span class="taste-seg-hit" style="width:${Math.max(3, hitPct)}%;"></span>` : ''}
          </div>
          <div class="taste-spectrum-legend">
            <span><i class="taste-dot taste-seg-gem"></i>&lt;10 cites · <strong>${gemPct}%</strong></span>
            <span><i class="taste-dot taste-seg-mid"></i>10–99 · <strong>${midPct}%</strong></span>
            <span><i class="taste-dot taste-seg-est"></i>100–999 · <strong>${estPct}%</strong></span>
            <span><i class="taste-dot taste-seg-hit"></i>1k+ · <strong>${hitPct}%</strong></span>
          </div>
          <div class="archive-back-anchors-list">
            ${
              rarest
                ? `<a class="arch-anchor-row is-recent" href="${escapeHtml(rarest.url || '#')}" target="_blank" rel="noopener noreferrer">
                     <span class="arch-anchor-yr">${escapeHtml(String(rarest.publicationYear || ''))}</span>
                     <div class="arch-anchor-main">
                       <div class="arch-anchor-title">Rarest Find: ${escapeHtml(rarest.title)}</div>
                       <div class="arch-anchor-meta"><span>Cited in “${escapeHtml(truncateText(rarest.citedInYourPaperTitle, 38))}”</span></div>
                     </div>
                     <span class="arch-anchor-cnt">${Number(rarest.citedByCount || 0).toLocaleString()} ↗</span>
                   </a>`
                : ''
            }
            ${
              blockbuster
                ? `<a class="arch-anchor-row" href="${escapeHtml(blockbuster.url || '#')}" target="_blank" rel="noopener noreferrer">
                     <span class="arch-anchor-yr">${escapeHtml(String(blockbuster.publicationYear || '—'))}</span>
                     <div class="arch-anchor-main">
                       <div class="arch-anchor-title">Biggest Hit: ${escapeHtml(blockbuster.title)}</div>
                       <div class="arch-anchor-meta"><span>Cited in “${escapeHtml(truncateText(blockbuster.citedInYourPaperTitle, 38))}”</span></div>
                     </div>
                     <span class="arch-anchor-cnt">${formatCompactAxisNum(Number(blockbuster.citedByCount || 0))} ↗</span>
                   </a>`
                : ''
            }
          </div>
        </section>
      `);
    }

    if (topVenues.length > 0 || topFields.length > 0) {
      const renderDietBars = (items) => {
        const maxCnt = Math.max(1, ...items.map((x) => Number(x.count || 0)));
        return items
          .slice(0, 6)
          .map(
            (x) => `
          <div class="diet-bar-row">
            <div class="diet-bar-head">
              <span class="diet-bar-name">
                <span>${escapeHtml(truncateText(x.name, 42))}</span>
                ${x.isBorrowed ? `<span class="diet-borrowed-tag">OUTSIDE FIELD</span>` : ''}
              </span>
              <span class="diet-bar-val">${Number(x.count || 0)} (${Number(x.sharePercent || 0)}%)</span>
            </div>
            <div class="diet-bar-track">
              <div class="diet-bar-fill${x.isBorrowed ? ' is-borrowed' : ''}" style="width:${Math.max(4, Math.round((Number(x.count || 0) / maxCnt) * 100))}%;"></div>
            </div>
          </div>
        `
          )
          .join('');
      };

      if (topFields.length > 0) {
        plates.push(`
          <section class="figure-plate">
            <div class="figure-plate-head">
              <div>
                <div class="figure-id">FIG. ${figNum++} · READING DIET BY TOPIC</div>
                <div class="figure-caption">Fields &amp; Borrowed Lanes Feeding Your ${escapeHtml(String(targetYear))} Work</div>
              </div>
            </div>
            <div class="diet-bars-list">${renderDietBars(topFields)}</div>
          </section>
        `);
      }

      if (topVenues.length > 0) {
        plates.push(`
          <section class="figure-plate">
            <div class="figure-plate-head">
              <div>
                <div class="figure-id">FIG. ${figNum++} · TOP VENUES CITED</div>
                <div class="figure-caption">Where Your ${escapeHtml(String(targetYear))} References Were Published</div>
              </div>
            </div>
            <div class="diet-bars-list">${renderDietBars(topVenues)}</div>
          </section>
        `);
      }
    }

    const cohortsWithPapers = cohorts.filter((c) => Array.isArray(c.papers) && c.papers.length > 0);
    if (cohortsWithPapers.length > 0) {
      const defaultCohort = cohortsWithPapers.reduce(
        (best, c) => (Number(c.count || 0) > Number(best?.count || -1) ? c : best),
        cohortsWithPapers[0]
      );
      const renderRefCohortHtml = (coh) =>
        (coh?.papers || [])
          .map(
            (p) => `
          <a class="deepcut-citing-row" href="${escapeHtml(p.url || '#')}" target="_blank" rel="noopener noreferrer">
            <div class="deepcut-citing-top">
              <span class="deepcut-citing-title">“${escapeHtml(p.title)}”</span>
              <span class="deepcut-citing-arrow">${p.citationsInY > 1 ? `${p.citationsInY}× ` : ''}↗</span>
            </div>
            ${p.venue ? `<div class="deepcut-citing-tags"><span class="dc-tag">${escapeHtml(truncateText(p.venue, 36))}</span></div>` : ''}
          </a>
        `
          )
          .join('');

      plates.push(`
        <section class="figure-plate">
          <div class="figure-plate-head">
            <div>
              <div class="figure-id">FIG. ${figNum++} · REFERENCES BY YEAR</div>
              <div class="figure-caption">Papers You Cited by Publication Year</div>
            </div>
          </div>
          <div class="archive-vintage-tabs" role="tablist" aria-label="Filter referenced papers by publication year">
            ${cohortsWithPapers
              .map(
                (c) => `
              <button type="button" class="archive-vintage-tab${c.pubYear === defaultCohort.pubYear ? ' is-active' : ''}${c.isArchive ? ' is-old' : ' is-recent'}" data-arch-cohort-yr="${escapeHtml(String(c.pubYear))}">
                <span>${escapeHtml(String(c.pubYear))}</span>
                <span class="arch-vtab-cnt">${Number(c.count || 0)}</span>
              </button>
            `
              )
              .join('')}
          </div>
          <div id="archive-vintage-papers-list" class="archive-vintage-papers-list">
            ${renderRefCohortHtml(defaultCohort)}
          </div>
        </section>
      `);
    }
  }

  // 8. Field Sightings Back -> Paper-Centric Crossover Ambassadors (which of YOUR papers crossed into which domains) + Complete Sightings Index
  else if (card.kind === 'unexpected_room') {
    const sightings = filterDomainSightings(Array.isArray(vd.sightings) ? vd.sightings : []);
    if (sightings.length > 0) {
      // FIG. 1: Group sightings by YOUR paper, showing colored sector badges for every domain each paper reached
      const byPaperMap = new Map();
      for (const s of sightings) {
        const title = String(s.citedTitle || 'Your Study').trim();
        const key = title.toLowerCase();
        if (!byPaperMap.has(key)) {
          byPaperMap.set(key, {
            title,
            url: s.citedUrl || '#',
            year: s.citedYear || null,
            sightings: [],
            sectorCounts: new Map(),
          });
        }
        const bucket = byPaperMap.get(key);
        bucket.sightings.push(s);
        const meta = classifySightingType(s);
        const prev = bucket.sectorCounts.get(meta.key) || { ...meta, count: 0 };
        prev.count += 1;
        bucket.sectorCounts.set(meta.key, prev);
      }
      const paperRows = [...byPaperMap.values()].sort(
        (a, b) => b.sightings.length - a.sightings.length || b.sectorCounts.size - a.sectorCounts.size
      );

      plates.push(`
        <section class="figure-plate">
          <div class="figure-plate-head">
            <div>
              <div class="figure-id">FIG. 1 · YOUR CROSSOVER AMBASSADORS</div>
              <div class="figure-caption">Which of Your Papers Bridged Into External Domains in ${escapeHtml(String(targetYear))}</div>
            </div>
            <span class="figure-hint">${paperRows.length} ${paperRows.length === 1 ? 'paper' : 'papers'}</span>
          </div>
          <div class="sighting-ambassador-list">
            ${paperRows
              .map((p) => {
                const sectors = [...p.sectorCounts.values()].sort((a, b) => b.count - a.count);
                const roomsPreview = p.sightings
                  .slice(0, 3)
                  .map((s) => s.roomName)
                  .join(' · ');
                const extraRooms = p.sightings.length > 3 ? ` +${p.sightings.length - 3} more` : '';
                return `
                  <a class="sighting-amb-card" href="${escapeHtml(p.url || '#')}" target="_blank" rel="noopener noreferrer">
                    <div class="sighting-amb-top">
                      <span class="sighting-amb-title">“${escapeHtml(p.title)}”${p.year ? ` <span class="sighting-amb-yr">(${escapeHtml(String(p.year))})</span>` : ''}</span>
                      <span class="sighting-amb-cnt">${p.sightings.length} ${p.sightings.length === 1 ? 'domain' : 'domains'} ↗</span>
                    </div>
                    <div class="sighting-amb-sectors">
                      ${sectors
                        .map((sec) => {
                          const col = SIGHTING_SECTOR_COLORS[sec.key] || '#4f5d75';
                          return `<span class="sighting-amb-pill"><i style="background:${col};"></i>${escapeHtml(sec.shortLabel)}${sec.count > 1 ? ` · ${sec.count}` : ''}</span>`;
                        })
                        .join('')}
                    </div>
                    <div class="sighting-amb-rooms">${escapeHtml(roomsPreview + extraRooms)}</div>
                  </a>
                `;
              })
              .join('')}
          </div>
        </section>
      `);

      // FIG. 2: Complete Scrollable Index of Every External Sighting (all domains in one ledger)
      plates.push(`
        <section class="figure-plate">
          <div class="figure-plate-head">
            <div>
              <div class="figure-id">FIG. 2 · COMPLETE SIGHTINGS LEDGER</div>
              <div class="figure-caption">All ${sightings.length} External Domain Sightings</div>
            </div>
          </div>
          <div class="sighting-full-index-list">
            ${sightings
              .map((s) => {
                const meta = classifySightingType(s);
                const col = SIGHTING_SECTOR_COLORS[meta.key] || '#4f5d75';
                const loc = s.location ? s.location.split(',')[0].trim() : '';
                return `
                  <a class="sighting-idx-row" style="border-left-color:${col};" href="${escapeHtml(s.citingUrl || '#')}" target="_blank" rel="noopener noreferrer">
                    <div class="sighting-idx-top">
                      <span class="sighting-idx-room">${escapeHtml(s.roomName)}</span>
                      <span class="sighting-idx-sector" style="color:${col};">${escapeHtml(meta.shortLabel)} ↗</span>
                    </div>
                    <div class="sighting-idx-citing">“${escapeHtml(s.citingTitle || 'Citing Study')}”${loc ? ` · ${escapeHtml(loc)}` : ''}</div>
                  </a>
                `;
              })
              .join('')}
          </div>
        </section>
      `);
    }
  }

  // 9. Sunday Games & Diversions Back -> Official Print Answer Key & Citations
  else if (card.kind === 'research_games' && vd.games) {
    plates.push(...buildGamesAnswerKeyPlates(vd.games, targetYear));
  }

  // 10. Back Cover Flip -> Issue Index (Quick Jump to Any Inside Spread) + Telemetry
  else if (card.kind === 'recap' || card.layout === 'recap_grid') {
    const insidePages = story.cards.slice(1, story.cards.length - 1);
    if (insidePages.length > 0) {
      plates.push(`
        <section class="figure-plate">
          <div class="figure-plate-head">
            <div>
              <div class="figure-id">INDEX · INSIDE THIS ISSUE</div>
              <div class="figure-caption">Jump Directly to Any Spread</div>
            </div>
            <span class="figure-hint">${insidePages.length} features</span>
          </div>
          <div class="appendix-issue-index">
            ${insidePages
              .map(
                (c, i) => `
              <button type="button" class="appendix-index-btn" data-jump-page="${i + 1}">
                <span class="appendix-idx-num">${padTwo(i + 2)}</span>
                <span class="appendix-idx-title">${escapeHtml(c.headline)}</span>
                <span class="appendix-idx-go">→</span>
              </button>
            `
              )
              .join('')}
          </div>
        </section>
      `);
    }
  }

  // Fallback Metric Table Plate when no bespoke figure plate was populated (e.g. demo or recap)
  if (plates.length === 0 && Array.isArray(back.metrics) && back.metrics.length > 0) {
    plates.push(`
      <section class="figure-plate">
        <div class="figure-plate-head">
          <div>
            <div class="figure-id">TABLE 1 · VERIFIED METRICS</div>
            <div class="figure-caption">Empirical Telemetry Behind This Spread</div>
          </div>
        </div>
        <div class="superfan-dossier-grid" style="margin-top:4px;grid-template-columns:repeat(${Math.min(3, back.metrics.length)},1fr);">
          ${back.metrics
            .slice(0, 3)
            .map(
              (m) => `
            <div class="dossier-cell">
              <span class="dossier-val" style="font-size:1.5rem;">${escapeHtml(m.formattedValue)}</span>
              <span class="dossier-lbl">${escapeHtml(truncateText(m.label, 24))}</span>
            </div>
          `
            )
            .join('')}
        </div>
      </section>
    `);
  }

  const sourcesLine = (back.sourceProviders || ['semantic_scholar']).join(' · ').toUpperCase();
  const dateLine = String(back.retrievedAt || '').slice(0, 10);

  return `
    ${plates.join('')}
    <div class="appendix-footnote">
      DATA SOURCES: ${escapeHtml(sourcesLine)} · INDEXED ${escapeHtml(dateLine || targetYear)}
    </div>
  `;
}

function enableWheelScrollFix(el) {
  if (!el || el.dataset.wheelFixed === '1') return;
  el.dataset.wheelFixed = '1';
  el.addEventListener(
    'wheel',
    (e) => {
      if (el.scrollHeight <= el.clientHeight + 1) return;
      const unit = e.deltaMode === 1 ? 26 : e.deltaMode === 2 ? el.clientHeight : 1;
      const dy = e.deltaY * unit;
      if (!dy) return;
      const before = el.scrollTop;
      el.scrollTop = Math.max(0, Math.min(el.scrollHeight - el.clientHeight, before + dy));
      e.preventDefault();
      e.stopPropagation();
    },
    { passive: false }
  );
}

function initScrollableCharts(container, preservedScrollLeft = null) {
  if (!container) return;
  container.querySelectorAll('.chart-scroll-shell').forEach((shell) => {
    const vp = shell.querySelector('.chart-scroll-viewport[data-auto-scroll-right="true"]');
    if (!vp) return;
    const applyScroll = () => {
      if (typeof preservedScrollLeft === 'number' && Number.isFinite(preservedScrollLeft)) {
        vp.scrollLeft = preservedScrollLeft;
      } else {
        vp.scrollLeft = Math.max(0, vp.scrollWidth - vp.clientWidth);
      }
    };
    applyScroll();
    requestAnimationFrame(applyScroll);

    shell.querySelectorAll('[data-chart-scroll]').forEach((btn) => {
      if (btn.dataset.wiredScroll) return;
      btn.dataset.wiredScroll = '1';
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const dir = Number(btn.getAttribute('data-chart-scroll') || 0);
        const step = Math.max(160, Math.round(vp.clientWidth * 0.72));
        vp.scrollBy({ left: dir * step, behavior: 'smooth' });
      });
    });
  });
}

function wireFigureInteractions() {
  initScrollableCharts(els.cardFrontContent);
  initScrollableCharts(els.cardBackScroll);
  const scopes = [
    ...els.cardFrontContent.querySelectorAll('.figure-plate, [data-figure-scope="true"]'),
    ...els.cardBackScroll.querySelectorAll('.figure-plate, [data-figure-scope="true"]'),
  ];
  scopes.forEach((plate) => {
    const inspector = plate.querySelector('[data-inspector]');
    if (!inspector) return;
    const triggers = plate.querySelectorAll('[data-fig-msg]');
    triggers.forEach((el) => {
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        triggers.forEach((t) => t.classList.remove('is-selected'));
        el.classList.add('is-selected');

        const msg = el.getAttribute('data-fig-msg') || '';
        const url = el.getAttribute('data-fig-url') || '';
        const linkLabel = el.getAttribute('data-fig-link-label') || 'Open paper ↗';
        const papersRaw = el.getAttribute('data-fig-papers') || '';

        if (papersRaw) {
          try {
            const papersList = JSON.parse(papersRaw);
            if (Array.isArray(papersList) && papersList.length > 0) {
              const itemsHtml = papersList
                .map(
                  (p) =>
                    `<a class="inspector-paper-link" href="${escapeHtml(p.url || '#')}" target="_blank" rel="noopener noreferrer">• ${escapeHtml(p.title)} ↗</a>`
                )
                .join('');
              inspector.innerHTML = `
                <div class="inspector-paper-heading">${escapeHtml(msg)}</div>
                <div class="inspector-paper-list">${itemsHtml}</div>
              `;
              inspector.scrollTop = 0;
              return;
            }
          } catch {
            // fall through to single-link view
          }
        }

        inspector.innerHTML = url
          ? `${escapeHtml(msg)} <a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(linkLabel)}</a>`
          : escapeHtml(msg);
        inspector.scrollTop = 0;
      });
    });
  });

  // Enable smooth mouse-wheel scrolling on every scrollable container across Front & Details faces
  els.cardFrontContent
    .querySelectorAll('.touchstone-citing-list, .dialogue-feed-list, .sighting-log-list, .sighting-drawer-list')
    .forEach((scrollEl) => enableWheelScrollFix(scrollEl));
  els.cardBackScroll
    .querySelectorAll(
      '.bipartite-scroll-wrap, .superfan-all-studies-list, .deepcut-citing-list, .deepcut-archive-list, .archive-back-anchors-list, .archive-vintage-papers-list, .archive-drawer-list, .sighting-ambassador-list, .sighting-full-index-list, .figure-inspector-bar'
    )
    .forEach((scrollEl) => enableWheelScrollFix(scrollEl));
}

// ============================================================================
// LEXICON WORDLE REVEAL (PAGE 5) & THE SUNDAY 5×5 MINI CROSSWORD (PAGE 8)
// ============================================================================

function evaluateWordleGuess(guess, answer) {
  const g = String(guess || '').toUpperCase().split('');
  const a = String(answer || '').toUpperCase().split('');
  const len = a.length;
  const result = Array(len).fill('absent');
  const remaining = {};
  for (let i = 0; i < len; i++) {
    if (g[i] === a[i]) {
      result[i] = 'correct';
    } else {
      remaining[a[i]] = (remaining[a[i]] || 0) + 1;
    }
  }
  for (let i = 0; i < len; i++) {
    if (result[i] === 'correct') continue;
    if (remaining[g[i]] > 0) {
      result[i] = 'present';
      remaining[g[i]]--;
    }
  }
  return result;
}

function getWordleKeyboardStates(guesses, answer) {
  const rank = { absent: 1, present: 2, correct: 3 };
  const map = {};
  const len = String(answer || '').length;
  for (const guess of guesses) {
    const evals = evaluateWordleGuess(guess, answer);
    for (let i = 0; i < len; i++) {
      const ch = guess[i];
      const st = evals[i];
      if (!map[ch] || rank[st] > rank[map[ch]]) {
        map[ch] = st;
      }
    }
  }
  return map;
}

// ── PAGE 5: LEXICON WORDLE REVEAL SESSION ──

function getLexiconWordleStorageKey(storyId, wordle) {
  return `rw_lexwordle_v2::${storyId}::${wordle?.answer || 'default'}`;
}

function createFreshLexiconWordleSession() {
  return {
    guesses: [],
    currentInput: '',
    status: 'playing', // 'playing' | 'won' | 'lost'
    revealed: false,
    showHint: false,
    toast: '',
    shakeRow: false,
    lastSubmittedRow: -1,
  };
}

function persistLexiconWordleSession(storyId, wordle, lwState) {
  if (!storyId || !wordle) return;
  try {
    localStorage.setItem(
      getLexiconWordleStorageKey(storyId, wordle),
      JSON.stringify({
        guesses: lwState.guesses,
        currentInput: lwState.currentInput,
        status: lwState.status,
        revealed: Boolean(lwState.revealed),
        showHint: Boolean(lwState.showHint),
      })
    );
  } catch {
    // ignore storage quota errors
  }
}

function getOrInitLexiconWordleSession(storyId, wordle) {
  if (!storyId || !wordle) return createFreshLexiconWordleSession();
  const key = getLexiconWordleStorageKey(storyId, wordle);
  if (state.lexiconWordleProgress[key]) {
    return state.lexiconWordleProgress[key];
  }
  const fresh = createFreshLexiconWordleSession();
  try {
    const raw = localStorage.getItem(key);
    if (raw) {
      const saved = JSON.parse(raw);
      if (saved && typeof saved === 'object' && Array.isArray(saved.guesses)) {
        Object.assign(fresh, {
          guesses: saved.guesses.slice(0, Number(wordle.maxGuesses || 6)),
          currentInput: typeof saved.currentInput === 'string' ? saved.currentInput : '',
          status: ['playing', 'won', 'lost'].includes(saved.status) ? saved.status : 'playing',
          revealed: Boolean(saved.revealed),
          showHint: Boolean(saved.showHint),
        });
      }
    }
  } catch {
    // ignore corrupt saved state
  }
  state.lexiconWordleProgress[key] = fresh;
  return fresh;
}

function buildLexiconWordleGateHtml(wordle, lwState, targetYr) {
  const answer = String(wordle.answer || '').toUpperCase();
  const wordLen = Number(wordle.length || answer.length || 5);
  const maxGuesses = Number(wordle.maxGuesses || 6);
  const keyStates = getWordleKeyboardStates(lwState.guesses, answer);
  const tilePx = wordLen >= 7 ? 36 : wordLen === 6 ? 40 : 44;

  let rowsHtml = '';
  for (let r = 0; r < maxGuesses; r++) {
    const isSubmitted = r < lwState.guesses.length;
    const isCurrent = r === lwState.guesses.length && lwState.status === 'playing';
    const word = isSubmitted ? lwState.guesses[r] : isCurrent ? lwState.currentInput : '';
    const evals = isSubmitted ? evaluateWordleGuess(word, answer) : null;
    const shakeCls = isCurrent && lwState.shakeRow ? ' is-shaking' : '';
    const flipCls = r === lwState.lastSubmittedRow ? ' is-just-submitted' : '';

    let tilesHtml = '';
    for (let c = 0; c < wordLen; c++) {
      const ch = word[c] || '';
      const st = evals ? `is-${evals[c]}` : ch ? 'is-filled' : '';
      tilesHtml += `<div class="lex-w-cell ${st}" style="--col-i:${c};">${escapeHtml(ch)}</div>`;
    }
    rowsHtml += `<div class="lex-w-row${shakeCls}${flipCls}" style="--w-cols:${wordLen};--w-tile:${tilePx}px;">${tilesHtml}</div>`;
  }

  const kbRows = [
    ['Q', 'W', 'E', 'R', 'T', 'Y', 'U', 'I', 'O', 'P'],
    ['A', 'S', 'D', 'F', 'G', 'H', 'J', 'K', 'L'],
    ['ENTER', 'Z', 'X', 'C', 'V', 'B', 'N', 'M', 'BACK'],
  ];

  const keyboardHtml = kbRows
    .map(
      (row) => `
      <div class="lex-w-kb-row">
        ${row
          .map((k) => {
            const isWide = k === 'ENTER' || k === 'BACK';
            const st = !isWide && keyStates[k] ? ` is-${keyStates[k]}` : '';
            const label = k === 'BACK' ? '⌫' : k;
            return `<button type="button" class="lex-w-key${isWide ? ' is-wide' : ''}${st}" data-lex-wordle-key="${k}" aria-label="${k === 'BACK' ? 'Backspace' : k}">${label}</button>`;
          })
          .join('')}
      </div>
    `
    )
    .join('');

  const bannerHtml =
    lwState.status !== 'playing'
      ? `
      <div class="lex-w-unlock-banner ${lwState.status === 'won' ? 'is-won' : 'is-lost'}">
        <span>${
          lwState.status === 'won'
            ? `★ WORDLE SOLUTION: “${escapeHtml(answer)}” · SOLVED IN ${lwState.guesses.length}/${maxGuesses}`
            : `WORDLE SOLUTION: “${escapeHtml(answer)}”`
        }</span>
        <button type="button" class="lex-w-unlock-btn" data-lex-wordle-action="unlock">Reveal Full Lexicon →</button>
      </div>
    `
      : '';

  return `
    <div class="lex-wordle-gate">
      <div class="lex-w-topbar">
        <span class="swiss-new-badge">${escapeHtml(wordle.categoryBadge || `${targetYr} SIGNATURE WORD`)}</span>
        <button type="button" class="lex-w-skip-btn" data-lex-wordle-action="skip">Skip &amp; reveal Lexicon →</button>
      </div>

      <div class="lex-w-intro">
        <h2 class="lex-w-title">Guess your signature ${escapeHtml(targetYr)} word.</h2>
        <div class="lex-w-clue-row">
          <span class="lex-w-clue">${escapeHtml(wordle.clue)}</span>
          ${
            lwState.status === 'playing' && !lwState.showHint
              ? `<button type="button" class="lex-w-hint-btn" data-lex-wordle-action="hint">Hint?</button>`
              : ''
          }
        </div>
        ${
          lwState.showHint && lwState.status === 'playing'
            ? `<div class="lex-w-hint-box">☞ ${escapeHtml(wordle.extraHint)}</div>`
            : ''
        }
      </div>

      ${lwState.toast ? `<div class="lex-w-toast-wrap"><span class="lex-w-toast" role="status">${escapeHtml(lwState.toast)}</span></div>` : ''}

      <div class="lex-w-grid" role="grid" aria-label="Lexicon Wordle reveal puzzle">
        ${rowsHtml}
      </div>

      ${bannerHtml}

      <div class="lex-w-keyboard" aria-label="Lexicon Wordle keyboard">
        ${keyboardHtml}
      </div>
    </div>
  `;
}

function buildLexiconPageHtml(card, story, pageNumStr, total, yearLabel) {
  const vd = card.visualData || {};
  const targetYr = Number(story.year || 2026);
  const wordle = vd.lexiconWordle || null;
  const lwState = wordle ? getOrInitLexiconWordleSession(story.id, wordle) : null;

  // If Lexicon Wordle exists and hasn't been revealed yet, present the Swiss-dark Wordle reveal gate (no See Details!)
  if (wordle && lwState && !lwState.revealed) {
    return `
      <div class="page-lexicon is-wordle-gate">
        ${buildPageFolioTop(pageNumStr, 'LEXICON · GUESS TO REVEAL', yearLabel)}
        <div class="lexicon-body lexicon-body-wordle">
          ${buildLexiconWordleGateHtml(wordle, lwState, targetYr)}
        </div>
      </div>
    `;
  }

  const petWords = Array.isArray(vd.petWords) ? vd.petWords : [];
  const wordleAnswerUpper = wordle ? String(wordle.answer || '').toUpperCase() : '';

  let wordleHeroHtml = '';
  if (wordle && lwState && wordleAnswerUpper) {
    const statusTag =
      lwState.status === 'won'
        ? `★ WORDLE SOLUTION · SOLVED IN ${lwState.guesses.length}/${wordle.maxGuesses || 6}`
        : `★ WORDLE SOLUTION`;
    const actionsHtml =
      lwState.status === 'won'
        ? `
          <button type="button" class="lex-w-rev-btn" data-lex-wordle-action="copy">Copy Grid</button>
          <button type="button" class="lex-w-rev-btn" data-lex-wordle-action="replay">Replay</button>
        `
        : lwState.status === 'lost'
          ? `<button type="button" class="lex-w-rev-btn" data-lex-wordle-action="replay">Try Again</button>`
          : `<button type="button" class="lex-w-rev-btn is-accent" data-lex-wordle-action="replay">▤ Play Wordle</button>`;
    const tilesHtml = [...wordleAnswerUpper]
      .map((ch) => `<span class="lex-w-hero-tile">${escapeHtml(ch)}</span>`)
      .join('');
    const matchedPet = petWords.find(
      (p) => String(p?.word || '').replace(/[^a-zA-Z]/g, '').toUpperCase() === wordleAnswerUpper
    );
    const multNum = Number(wordle.overIndexMultiple || matchedPet?.overIndexMultiple || 0);
    const subFact =
      multNum >= 1.5
        ? `Used ${multNum.toFixed(1)}× more often than ${targetYr} peers`
        : matchedPet?.count
          ? `Appeared across ${matchedPet.count} of your ${targetYr} papers`
          : `Your standout ${targetYr} signature word`;

    wordleHeroHtml = `
      <div class="lex-wordle-hero ${lwState.status === 'won' ? 'is-won' : ''}">
        <div class="lex-w-hero-top">
          <span class="lex-w-hero-eyebrow">${escapeHtml(statusTag)}</span>
          <span class="lex-w-rev-actions">${actionsHtml}</span>
        </div>
        <div class="lex-w-hero-tiles" aria-label="Wordle solution ${escapeHtml(wordleAnswerUpper)}">
          ${tilesHtml}
        </div>
        <div class="lex-w-hero-fact">${escapeHtml(subFact)}</div>
      </div>
    `;
  }

  const topPetWords = [...petWords]
    .sort((a, b) => Number(b.overIndexMultiple || b.count || 0) - Number(a.overIndexMultiple || a.count || 0))
    .slice(0, 4);
  const maxMult = Math.max(
    2,
    ...topPetWords.map((p) => Number(p.overIndexMultiple || p.count || 2))
  );
  const maxWordChars = Math.max(
    8,
    ...topPetWords.map((p) => String(p.word || '').trim().length)
  );
  const termColPx = Math.min(266, Math.max(154, Math.round(maxWordChars * (maxWordChars >= 14 ? 11.4 : 13.4) + 22)));
  const wordsHtml =
    topPetWords.length > 0
      ? `
      <div class="swiss-register-block swiss-register-words" style="--lex-term-col:${termColPx}px;">
        <div class="swiss-register-head">
          <span class="swiss-register-title">OVER-INDEXED VOCABULARY</span>
          <span class="swiss-register-sub">USAGE RATE VS. ${escapeHtml(targetYr)} PEERS</span>
        </div>
        <div class="swiss-scale-axis" aria-hidden="true">
          <span>TERM</span>
          <span class="swiss-scale-axis-mid">
            <span>1× PEERS</span>
            <span>${maxMult.toFixed(1)}× PEAK</span>
          </span>
          <span style="text-align:right;">RATE</span>
        </div>
        <div class="swiss-word-stack">
          ${topPetWords
            .map((p) => {
              const wordStr = String(p.word || '').trim();
              const mult = Number(p.overIndexMultiple || 0);
              const barPct = Math.max(8, Math.round(((mult || p.count || 1) / maxMult) * 100));
              const multLabel = mult >= 1.5 ? `${mult.toFixed(1)}×` : `${p.count}×`;
              const isWordleWord =
                wordleAnswerUpper && wordStr.replace(/[^a-zA-Z]/g, '').toUpperCase() === wordleAnswerUpper;
              const lenCls = wordStr.length >= 16 ? ' is-xlong' : wordStr.length >= 12 ? ' is-long' : '';
              return `
                <div class="swiss-word-line${isWordleWord ? ' is-wordle-match' : ''}">
                  <span class="swiss-word-big${lenCls}" title="${escapeHtml(wordStr)}">${escapeHtml(wordStr)}${
                    isWordleWord
                      ? ' <span class="lex-w-inline-star" title="Wordle Solution">★</span>'
                      : ''
                  }</span>
                  <span class="swiss-word-meter"><span class="swiss-word-meter-fill" style="width:${barPct}%"></span></span>
                  <span class="swiss-word-mult">${escapeHtml(multLabel)}</span>
                </div>
              `;
            })
            .join('')}
        </div>
      </div>
    `
      : '';

  const coinedTokens = (Array.isArray(vd.coinedNames) ? vd.coinedNames : [])
    .map((c) => String(typeof c === 'string' ? c : c?.name || '').trim().toLowerCase())
    .filter((n) => n.length >= 3);
  const mentionsCoined = (txt) => {
    const s = String(txt || '').toLowerCase();
    if (/\bcoin(?:ed|ing|s|age|ages)?\b|\bneologism\b|\bnomenclature\b/.test(s)) return true;
    return coinedTokens.some((tok) => s.includes(tok));
  };
  const lexHeadline =
    !card.headline || mentionsCoined(card.headline)
      ? `Your ${targetYr} Signature Vocabulary`
      : card.headline;
  const rawDeck = cleanEditorialDeck(card.conciseBody);
  const lexDeck = rawDeck && !mentionsCoined(rawDeck) ? rawDeck : '';

  return `
    <div class="page-lexicon">
      ${buildPageFolioTop(pageNumStr, 'LEXICON · SIGNATURE VOCABULARY', yearLabel)}
      <div class="lexicon-body">
        <div>
          <h2 class="lexicon-headline">${escapeHtml(lexHeadline)}</h2>
          ${lexDeck ? `<p class="lexicon-deck">${escapeHtml(lexDeck)}</p>` : ''}
        </div>

        <div class="swiss-poster-canvas">
          ${wordleHeroHtml}
          ${wordsHtml}
        </div>
      </div>
      ${buildPageFolioBottom(card.index, total, 'Concordance & Title Style')}
    </div>
  `;
}

// ── PAGE 8: THE SUNDAY 5×5 MINI CROSSWORD ──

function getGamesStorageKey(storyId, games) {
  const gridSig = Array.isArray(games?.mini?.grid) ? games.mini.grid.join('') : 'none';
  return `rw_mini_v2::${storyId}::${games?.editionSeed || 'default'}::${gridSig}`;
}

function findFirstMiniCell(mini) {
  if (!mini || !Array.isArray(mini.grid)) return { row: 0, col: 0, direction: 'across' };
  const firstAcross = mini.across?.[0];
  if (firstAcross) {
    return { row: firstAcross.row, col: firstAcross.col, direction: 'across' };
  }
  for (let r = 0; r < 5; r++) {
    for (let c = 0; c < 5; c++) {
      if (mini.grid[r]?.[c] !== '#') return { row: r, col: c, direction: 'across' };
    }
  }
  return { row: 0, col: 0, direction: 'across' };
}

function createFreshGamesSession(games) {
  const firstCell = findFirstMiniCell(games?.mini);
  return {
    mini: games?.mini
      ? {
          cells: Array.from({ length: 5 }, (_, r) =>
            Array.from({ length: 5 }, (_, c) => (games.mini.grid[r]?.[c] === '#' ? '#' : ''))
          ),
          wrongCells: {},
          revealedCells: {},
          activeRow: firstCell.row,
          activeCol: firstCell.col,
          direction: firstCell.direction,
          elapsedSec: 0,
          status: 'playing',
          toast: '',
        }
      : null,
  };
}

function persistGamesSession(storyId, games, session) {
  try {
    const clean = {
      mini: session.mini ? { ...session.mini, toast: '' } : null,
    };
    localStorage.setItem(getGamesStorageKey(storyId, games), JSON.stringify(clean));
  } catch {
    // ignore quota errors
  }
}

function getOrInitGamesSession(storyId, games) {
  if (!storyId || !games) return createFreshGamesSession(games);
  const key = getGamesStorageKey(storyId, games);
  if (state.gamesProgress[key]) {
    return state.gamesProgress[key];
  }
  const fresh = createFreshGamesSession(games);
  try {
    const savedRaw = localStorage.getItem(key);
    if (savedRaw) {
      const saved = JSON.parse(savedRaw);
      if (saved && typeof saved === 'object' && fresh.mini && saved.mini && Array.isArray(saved.mini.cells) && saved.mini.cells.length === 5) {
        fresh.mini = { ...fresh.mini, ...saved.mini };
      }
    }
  } catch {
    // ignore corrupt saved state
  }
  state.gamesProgress[key] = fresh;
  return fresh;
}

function getMiniWordCells(mini, row, col, direction) {
  const grid = mini?.grid || [];
  if (!grid[row] || grid[row][col] === '#') return [];
  const cells = [];
  if (direction === 'across') {
    let c = col;
    while (c > 0 && grid[row][c - 1] !== '#') c--;
    while (c < 5 && grid[row][c] !== '#') {
      cells.push([row, c]);
      c++;
    }
  } else {
    let r = row;
    while (r > 0 && grid[r - 1][col] !== '#') r--;
    while (r < 5 && grid[r][col] !== '#') {
      cells.push([r, col]);
      r++;
    }
  }
  return cells;
}

function getActiveMiniClue(mini, row, col, direction) {
  if (!mini) return null;
  const list = direction === 'across' ? mini.across || [] : mini.down || [];
  for (const clue of list) {
    const len = clue.answer.length;
    if (direction === 'across') {
      if (clue.row === row && col >= clue.col && col < clue.col + len) return clue;
    } else {
      if (clue.col === col && row >= clue.row && row < clue.row + len) return clue;
    }
  }
  const altList = direction === 'across' ? mini.down || [] : mini.across || [];
  for (const clue of altList) {
    const len = clue.answer.length;
    if (direction === 'across') {
      if (clue.col === col && row >= clue.row && row < clue.row + len) return clue;
    } else {
      if (clue.row === row && col >= clue.col && col < clue.col + len) return clue;
    }
  }
  return list[0] || altList[0] || null;
}

function isMiniClueFilled(miniState, clue) {
  const len = clue.answer.length;
  for (let i = 0; i < len; i++) {
    const r = clue.direction === 'across' ? clue.row : clue.row + i;
    const c = clue.direction === 'across' ? clue.col + i : clue.col;
    if (!miniState.cells[r]?.[c]) return false;
  }
  return true;
}

function formatMiniTimer(sec) {
  const s = Math.max(0, Math.floor(sec || 0));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${rem < 10 ? '0' : ''}${rem}`;
}

function copyTextWithFeedback(text, btnEl) {
  const flash = () => {
    if (!btnEl) return;
    const orig = btnEl.dataset.origLabel || btnEl.textContent;
    btnEl.dataset.origLabel = orig;
    btnEl.textContent = '✓ Copied!';
    setTimeout(() => {
      if (btnEl) btnEl.textContent = orig;
    }, 1500);
  };
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(flash).catch(flash);
  } else {
    flash();
  }
}

function buildMiniBoardHtml(miniData, miniState) {
  const activeClue = getActiveMiniClue(
    miniData,
    miniState.activeRow,
    miniState.activeCol,
    miniState.direction
  );
  const activeWordDir = activeClue ? activeClue.direction : miniState.direction;
  const wordCells = getMiniWordCells(miniData, miniState.activeRow, miniState.activeCol, activeWordDir);
  const wordCellSet = new Set(wordCells.map(([r, c]) => `${r},${c}`));

  let gridCellsHtml = '';
  for (let r = 0; r < 5; r++) {
    for (let c = 0; c < 5; c++) {
      const solCh = miniData.grid[r]?.[c] || '#';
      if (solCh === '#') {
        gridCellsHtml += `<div class="mini-cell is-block" aria-hidden="true"></div>`;
        continue;
      }
      const key = `${r},${c}`;
      const num = miniData.numbers?.[r]?.[c] || 0;
      const val = miniState.cells[r]?.[c] || '';
      const isActive = r === miniState.activeRow && c === miniState.activeCol;
      const isInWord = wordCellSet.has(key);
      const isWrong = Boolean(miniState.wrongCells[key]);
      const isRev = Boolean(miniState.revealedCells[key]);
      const isWon = miniState.status === 'won';

      gridCellsHtml += `
        <button
          type="button"
          class="mini-cell is-letter${isActive ? ' is-active' : ''}${isInWord && !isActive ? ' is-word' : ''}${isWrong ? ' is-wrong' : ''}${isRev ? ' is-revealed' : ''}${isWon ? ' is-solved' : ''}"
          data-mini-r="${r}"
          data-mini-c="${c}"
          aria-label="Row ${r + 1} column ${c + 1}${num ? `, clue ${num}` : ''}${val ? `, letter ${val}` : ', empty'}"
        >
          ${num ? `<span class="mini-cell-num">${num}</span>` : ''}
          <span class="mini-cell-char">${escapeHtml(val)}</span>
        </button>
      `;
    }
  }

  const renderClueList = (list, dirLabel) =>
    list
      .map((cl) => {
        const isCurrent =
          activeClue && activeClue.number === cl.number && activeClue.direction === cl.direction;
        const isFilled = isMiniClueFilled(miniState, cl);
        return `
          <button
            type="button"
            class="mini-clue-row${isCurrent ? ' is-active' : ''}${isFilled ? ' is-filled' : ''}${cl.isPersonal ? ' is-personal' : ''}"
            data-mini-clue-dir="${cl.direction}"
            data-mini-clue-num="${cl.number}"
            aria-label="${cl.number} ${dirLabel}: ${escapeHtml(cl.clue)}"
          >
            <span class="mini-clue-num">${cl.number}</span>
            <span class="mini-clue-txt">${cl.isPersonal ? '<span class="mini-star" title="From your personal archive">★</span> ' : ''}${escapeHtml(cl.clue)}</span>
          </button>
        `;
      })
      .join('');

  const activeBannerDir = activeClue ? (activeClue.direction === 'across' ? 'A' : 'D') : 'A';
  const activeBannerText = activeClue
    ? `${activeClue.number}${activeBannerDir} · ${activeClue.isPersonal ? '★ ' : ''}${activeClue.clue}`
    : 'Select any square to begin';
  const allCluesList = [...(miniData.across || []), ...(miniData.down || [])];
  const totalClues = allCluesList.length;
  const filledClues = allCluesList.filter((cl) => isMiniClueFilled(miniState, cl)).length;
  const personalCount = Number(miniData.personalCount || 0);

  return `
    <div class="game-panel game-panel-mini-dedicated">
      <div class="mini-active-bar">
        <span class="mini-active-clue">${escapeHtml(activeBannerText)}</span>
        <button type="button" class="mini-dir-pill" data-mini-action="flipdir" title="Toggle Across / Down (Space)">
          ${activeWordDir === 'across' ? 'ACROSS ⇄' : 'DOWN ⇅'}
        </button>
      </div>

      <div class="mini-top-stage">
        <div class="mini-grid-frame">
          <div class="mini-grid" role="grid" aria-label="5 by 5 Research Mini Crossword">
            ${gridCellsHtml}
          </div>
          <input
            id="mini-mobile-input"
            class="mini-hidden-input"
            type="text"
            inputmode="text"
            autocomplete="off"
            autocorrect="off"
            autocapitalize="characters"
            spellcheck="false"
            aria-label="Type a letter into the active crossword cell"
          />
        </div>

        <div class="mini-side-panel">
          <div class="mini-theme-box">
            <div class="mini-theme-top-row">
              <span class="mini-theme-kicker">EDITION THEME</span>
              <span class="mini-progress-pill${miniState.status === 'won' ? ' is-done' : ''}">${miniState.status === 'won' ? '✓ Solved' : `${filledClues}/${totalClues} filled`}</span>
            </div>
            <span class="mini-theme-domain">${escapeHtml(miniData.domainLabel || 'Science & Scholarship')}</span>
            <div class="mini-theme-legend">
              <span class="mini-star">★</span> ${escapeHtml(personalCount)} ${personalCount === 1 ? 'clue' : 'clues'} from your papers &amp; co-authors
            </div>
          </div>

          ${miniState.toast ? `<div class="mini-side-toast" role="status">${escapeHtml(miniState.toast)}</div>` : ''}

          <div class="mini-toolbar-grid">
            ${
              miniState.status === 'won'
                ? `
                  <button type="button" class="game-btn game-btn-ink" data-mini-action="copy">Copy Time</button>
                  <button type="button" class="game-btn game-btn-ghost" data-mini-action="clear">Play Again</button>
                `
                : `
                  <button type="button" class="game-btn game-btn-ghost" data-mini-action="check">Check</button>
                  <button type="button" class="game-btn game-btn-ghost" data-mini-action="reveal">Reveal Sq.</button>
                  <button type="button" class="game-btn game-btn-ghost" data-mini-action="clear">Clear</button>
                `
            }
          </div>

          <div class="mini-kbd-tip">Type A–Z · Space flips dir · Tab next clue</div>
        </div>
      </div>

      <div class="mini-clues-two-col">
        <div class="mini-clue-section">
          <div class="mini-clue-heading">ACROSS</div>
          <div class="mini-clue-list">${renderClueList(miniData.across || [], 'Across')}</div>
        </div>
        <div class="mini-clue-section">
          <div class="mini-clue-heading">DOWN</div>
          <div class="mini-clue-list">${renderClueList(miniData.down || [], 'Down')}</div>
        </div>
      </div>
    </div>
  `;
}

function buildGamesPageHtml(card, story, pageNumStr, total, yearLabel) {
  const games = card.visualData?.games || null;
  if (!games || !games.mini) {
    return `
      <div class="page-games">
        ${buildPageFolioTop(pageNumStr, 'THE SUNDAY MINI', yearLabel)}
        <div class="games-empty-note">Not enough verified puzzle clues for this profile.</div>
        ${buildPageFolioBottom(card.index, total, 'Answer Key & Sources')}
      </div>
    `;
  }

  const session = getOrInitGamesSession(story.id, games);
  const targetYear = story.year || games.year || 2026;
  const isSolved = session.mini?.status === 'won';

  return `
    <div class="page-games" data-active-game="mini">
      ${buildPageFolioTop(pageNumStr, 'THE SUNDAY MINI · 5×5 CROSSWORD', yearLabel)}

      <div class="games-masthead">
        <div class="games-masthead-left">
          <h2 class="games-masthead-title">The Sunday Mini</h2>
          <p class="games-masthead-deck">Personal 5×5 crossword for ${escapeHtml(story.researcher.name)} · ${escapeHtml(targetYear)}</p>
        </div>
        <div class="games-progress-stamp${isSolved ? ' is-complete' : ''}" id="mini-timer-display">
          ${isSolved ? `★ ${escapeHtml(formatMiniTimer(session.mini.elapsedSec))}` : escapeHtml(formatMiniTimer(session.mini.elapsedSec))}
        </div>
      </div>

      <div class="games-stage games-stage-mini" id="games-active-stage">
        ${buildMiniBoardHtml(games.mini, session.mini)}
      </div>

      ${buildPageFolioBottom(card.index, total, 'Answer Key & Sources')}
    </div>
  `;
}

function buildMiniSolutionSvg(mini) {
  const cellSize = 26;
  const pad = 4;
  const dim = cellSize * 5 + pad * 2;
  let cells = '';
  for (let r = 0; r < 5; r++) {
    for (let c = 0; c < 5; c++) {
      const ch = mini.grid[r]?.[c] || '#';
      const x = pad + c * cellSize;
      const y = pad + r * cellSize;
      if (ch === '#') {
        cells += `<rect x="${x}" y="${y}" width="${cellSize}" height="${cellSize}" fill="#141413" stroke="#141413" stroke-width="1" />`;
      } else {
        const num = mini.numbers?.[r]?.[c] || 0;
        cells += `<rect x="${x}" y="${y}" width="${cellSize}" height="${cellSize}" fill="#fbfaf5" stroke="#141413" stroke-width="1" />`;
        if (num) {
          cells += `<text x="${x + 2.5}" y="${y + 8}" font-family="JetBrains Mono, monospace" font-size="6.5" fill="#6c6860">${num}</text>`;
        }
        cells += `<text x="${x + cellSize / 2}" y="${y + cellSize * 0.72}" text-anchor="middle" font-family="Space Grotesk, sans-serif" font-weight="700" font-size="13" fill="#141413">${escapeHtml(ch)}</text>`;
      }
    }
  }
  return `<svg viewBox="0 0 ${dim} ${dim}" width="${dim}" height="${dim}" class="mini-answer-svg" role="img" aria-label="Completed 5 by 5 Mini Crossword solution">${cells}</svg>`;
}

function buildGamesAnswerKeyPlates(games, targetYear) {
  const plates = [];

  if (games.mini) {
    const m = games.mini;
    const allClues = [...(m.across || []), ...(m.down || [])];
    const personalClues = allClues.filter((c) => c.isPersonal);
    const researchClues = allClues.filter((c) => !c.isPersonal && c.isResearchTerm);

    plates.push(`
      <section class="figure-plate">
        <div class="figure-plate-head">
          <div>
            <div class="figure-id">ANSWER KEY · THE 5×5 MINI</div>
            <div class="figure-caption">${escapeHtml(m.themeNote || `${m.personalCount} personal archive clues ★`)}</div>
          </div>
        </div>
        <div class="ak-mini-layout">
          <div class="ak-mini-grid-wrap">${buildMiniSolutionSvg(m)}</div>
          <div class="ak-mini-provenance">
            <div class="ak-mini-subhead">PERSONAL ARCHIVE CLUES (★)</div>
            ${personalClues
              .map(
                (cl) => `
              <div class="ak-mini-row">
                <span class="ak-mini-tag">${cl.number}${cl.direction === 'across' ? 'A' : 'D'} · ${escapeHtml(cl.answer)}</span>
                <span class="ak-mini-prov">${escapeHtml(cl.provenance)}${
                  cl.sourceUrl
                    ? ` <a href="${escapeHtml(cl.sourceUrl)}" target="_blank" rel="noopener noreferrer">↗</a>`
                    : ''
                }</span>
              </div>
            `
              )
              .join('')}
          </div>
        </div>
      </section>
    `);

    if (researchClues.length > 0) {
      plates.push(`
        <section class="figure-plate">
          <div class="figure-plate-head">
            <div>
              <div class="figure-id">VOCABULARY NOTES · ${escapeHtml(String(m.domainLabel || 'RESEARCH').toUpperCase())}</div>
              <div class="figure-caption">Research &amp; Domain-Adapted Entries Woven Into Your ${escapeHtml(targetYear)} Grid</div>
            </div>
          </div>
          <div class="ak-research-grid">
            ${researchClues
              .map(
                (cl) => `
              <div class="ak-mini-row">
                <span class="ak-mini-tag">${cl.number}${cl.direction === 'across' ? 'A' : 'D'} · ${escapeHtml(cl.answer)}</span>
                <span class="ak-mini-prov">${escapeHtml(cl.clue)}</span>
              </div>
            `
              )
              .join('')}
          </div>
        </section>
      `);
    }
  }

  return plates;
}

function rerenderLexiconPageInPlace(card, story) {
  const total = story.cards.length;
  const pageNumStr = padTwo(card.index + 1);
  const yearLabel = story.yearLabel || String(story.year || 2026);
  els.cardFrontContent.innerHTML = buildLexiconPageHtml(card, story, pageNumStr, total, yearLabel);
  syncFlipControls(card, story);

  els.cardFrontContent.querySelectorAll('[data-inline-flip="true"]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      setFlipped(true);
    });
  });

  wireLexiconWordleInteractions(card, story);
}

let englishWordleDictSet = null;
let englishWordleDictPromise = null;

function ensureEnglishDictionaryLoaded() {
  if (englishWordleDictSet) return Promise.resolve(englishWordleDictSet);
  if (!englishWordleDictPromise) {
    englishWordleDictPromise = fetch('/english-words.txt')
      .then((res) => (res.ok ? res.text() : ''))
      .then((txt) => {
        if (!txt) return null;
        const set = new Set();
        for (const line of txt.split(/\r?\n/)) {
          const w = line.trim().toLowerCase();
          if (w.length >= 3) set.add(w);
        }
        englishWordleDictSet = set;
        return set;
      })
      .catch(() => null);
  }
  return englishWordleDictPromise;
}

function isAllowedWordleGuess(guessUpper, card, story, dictSet) {
  const wordle = card?.visualData?.lexiconWordle;
  const answer = String(wordle?.answer || '').toUpperCase();
  if (guessUpper === answer) return true;

  // Always accept words from the researcher's own Lexicon & Mini answers
  const lower = guessUpper.toLowerCase();
  const vd = card?.visualData || {};
  for (const pw of vd.petWords || []) {
    if (String(pw?.word || '').trim().toLowerCase() === lower) return true;
  }
  for (const cn of vd.coinedNames || []) {
    if (String(cn?.name || '').trim().toLowerCase() === lower) return true;
  }
  const gamesCard = story?.cards?.find((c) => c.kind === 'research_games');
  const mini = gamesCard?.visualData?.games?.mini;
  for (const clue of [...(mini?.across || []), ...(mini?.down || [])]) {
    if (String(clue?.answer || '').trim().toLowerCase() === lower) return true;
  }

  if (!dictSet) return true;
  return dictSet.has(lower);
}

async function applyLexiconWordleKey(key, card, story) {
  const wordle = card?.visualData?.lexiconWordle;
  if (!wordle) return;
  const lwState = getOrInitLexiconWordleSession(story.id, wordle);
  if (!lwState || lwState.revealed || lwState.status !== 'playing') return;

  const answer = String(wordle.answer || '').toUpperCase();
  const wordLen = Number(wordle.length || answer.length || 5);
  const maxGuesses = Number(wordle.maxGuesses || 6);

  lwState.shakeRow = false;
  lwState.lastSubmittedRow = -1;
  lwState.toast = '';

  if (key === 'BACK' || key === 'Backspace') {
    if (lwState.currentInput.length > 0) {
      lwState.currentInput = lwState.currentInput.slice(0, -1);
      rerenderLexiconPageInPlace(card, story);
    }
    return;
  }

  if (key === 'ENTER' || key === 'Enter') {
    if (lwState.currentInput.length < wordLen) {
      lwState.shakeRow = true;
      lwState.toast = `Enter ${wordLen} letters`;
      rerenderLexiconPageInPlace(card, story);
      return;
    }
    const guess = lwState.currentInput.toUpperCase();
    const dictSet = await ensureEnglishDictionaryLoaded();
    if (!isAllowedWordleGuess(guess, card, story, dictSet)) {
      lwState.shakeRow = true;
      lwState.toast = `“${guess}” is not in the English word list`;
      rerenderLexiconPageInPlace(card, story);
      return;
    }
    lwState.guesses.push(guess);
    lwState.lastSubmittedRow = lwState.guesses.length - 1;
    lwState.currentInput = '';
    if (guess === answer) {
      lwState.status = 'won';
      lwState.toast = `Cracked in ${lwState.guesses.length}/${maxGuesses}! Unlocking your Lexicon…`;
      trackUsageEvent('wordle_finish', {
        status: 'won',
        meta: { guesses: lwState.guesses.length, maxGuesses },
        story,
      });
    } else if (lwState.guesses.length >= maxGuesses) {
      lwState.status = 'lost';
      lwState.toast = `The word was ${answer} — unlocking your Lexicon…`;
      trackUsageEvent('wordle_finish', {
        status: 'lost',
        meta: { guesses: lwState.guesses.length, maxGuesses },
        story,
      });
    }
    persistLexiconWordleSession(story.id, wordle, lwState);
    rerenderLexiconPageInPlace(card, story);

    // Smoothly transition into the full revealed Lexicon specimen after tile-flip celebration!
    if (lwState.status === 'won' || lwState.status === 'lost') {
      stopLexiconRevealTimer();
      activeLexiconRevealTimer = setTimeout(() => {
        activeLexiconRevealTimer = null;
        if (
          !state.inStoryViewer ||
          state.story?.id !== story.id ||
          state.story?.cards?.[state.currentCardIndex]?.kind !== 'linguistic_dna'
        ) {
          return;
        }
        if (!lwState.revealed) {
          lwState.revealed = true;
          lwState.toast = '';
          persistLexiconWordleSession(story.id, wordle, lwState);
          rerenderLexiconPageInPlace(card, story);
        }
      }, 1150);
    }
    return;
  }

  if (/^[A-Za-z]$/.test(key) && lwState.currentInput.length < wordLen) {
    lwState.currentInput += key.toUpperCase();
    rerenderLexiconPageInPlace(card, story);
  }
}

function wireLexiconWordleInteractions(card, story) {
  const wordle = card?.visualData?.lexiconWordle;
  if (!wordle) return;
  ensureEnglishDictionaryLoaded();
  const lwState = getOrInitLexiconWordleSession(story.id, wordle);

  els.cardFrontContent.querySelectorAll('[data-lex-wordle-key]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const k = btn.getAttribute('data-lex-wordle-key');
      if (k) applyLexiconWordleKey(k, card, story);
    });
  });

  els.cardFrontContent.querySelectorAll('[data-lex-wordle-action]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const act = btn.getAttribute('data-lex-wordle-action');
      if (act === 'hint') {
        lwState.showHint = true;
        persistLexiconWordleSession(story.id, wordle, lwState);
        rerenderLexiconPageInPlace(card, story);
      } else if (act === 'skip' || act === 'unlock') {
        stopLexiconRevealTimer();
        lwState.revealed = true;
        lwState.toast = '';
        persistLexiconWordleSession(story.id, wordle, lwState);
        rerenderLexiconPageInPlace(card, story);
      } else if (act === 'replay') {
        stopLexiconRevealTimer();
        const key = getLexiconWordleStorageKey(story.id, wordle);
        const fresh = createFreshLexiconWordleSession();
        state.lexiconWordleProgress[key] = fresh;
        persistLexiconWordleSession(story.id, wordle, fresh);
        rerenderLexiconPageInPlace(card, story);
      } else if (act === 'copy') {
        const answer = String(wordle.answer || '').toUpperCase();
        const emojiMap = { correct: '🟩', present: '🟨', absent: '⬛' };
        const rows = lwState.guesses.map((g) =>
          evaluateWordleGuess(g, answer)
            .map((st) => emojiMap[st])
            .join('')
        );
        const scoreStr =
          lwState.status === 'won'
            ? `${lwState.guesses.length}/${wordle.maxGuesses || 6}`
            : `X/${wordle.maxGuesses || 6}`;
        const shareText = [
          `Research Wrapped ${story.year} · Lexicon Wordle ${scoreStr}`,
          `${story.researcher.name} (${wordle.categoryBadge})`,
          ...rows,
        ].join('\n');
        copyTextWithFeedback(shareText, btn);
      }
    });
  });
}

function rerenderGamesPageInPlace(card, story) {
  const total = story.cards.length;
  const pageNumStr = padTwo(card.index + 1);
  const yearLabel = story.yearLabel || String(story.year || 2026);
  els.cardFrontContent.innerHTML = buildGamesPageHtml(card, story, pageNumStr, total, yearLabel);

  els.cardFrontContent.querySelectorAll('[data-inline-flip="true"]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      setFlipped(true);
    });
  });

  wireGamesPageInteractions(card, story);
}

function syncMiniTimer(card, story) {
  stopMiniTimer();
  if (!state.inStoryViewer || state.isFlipped) return;
  const games = card?.visualData?.games;
  if (!games?.mini) return;
  const session = getOrInitGamesSession(story.id, games);
  if (session.mini?.status !== 'playing') return;

  activeMiniTimer = setInterval(() => {
    if (
      !state.inStoryViewer ||
      state.isFlipped ||
      state.story?.cards?.[state.currentCardIndex]?.kind !== 'research_games'
    ) {
      stopMiniTimer();
      return;
    }
    const curSession = getOrInitGamesSession(story.id, games);
    if (curSession.mini?.status !== 'playing') {
      stopMiniTimer();
      return;
    }
    curSession.mini.elapsedSec = (curSession.mini.elapsedSec || 0) + 1;
    const timerEl = document.getElementById('mini-timer-display');
    if (timerEl) timerEl.textContent = formatMiniTimer(curSession.mini.elapsedSec);
  }, 1000);
}

function checkMiniSolved(miniData, miniState) {
  let allFilled = true;
  let allCorrect = true;
  for (let r = 0; r < 5; r++) {
    for (let c = 0; c < 5; c++) {
      const target = miniData.grid[r]?.[c] || '#';
      if (target === '#') continue;
      const val = miniState.cells[r]?.[c] || '';
      if (!val) {
        allFilled = false;
        allCorrect = false;
      } else if (val !== target) {
        allCorrect = false;
      }
    }
  }
  return { allFilled, allCorrect };
}

function advanceMiniCursor(miniData, miniState, step = 1) {
  const activeClue = getActiveMiniClue(
    miniData,
    miniState.activeRow,
    miniState.activeCol,
    miniState.direction
  );
  const dir = activeClue ? activeClue.direction : miniState.direction;
  const wordCells = getMiniWordCells(miniData, miniState.activeRow, miniState.activeCol, dir);
  const curIdx = wordCells.findIndex(([r, c]) => r === miniState.activeRow && c === miniState.activeCol);
  if (curIdx === -1) return;

  if (step > 0) {
    // 1. Prefer the next empty cell forward in the current word
    for (let i = curIdx + 1; i < wordCells.length; i++) {
      const [r, c] = wordCells[i];
      if (!miniState.cells[r][c]) {
        miniState.activeRow = r;
        miniState.activeCol = c;
        return;
      }
    }
    // 2. If we skipped an earlier cell in the same word, wrap back to fill it
    for (let i = 0; i < curIdx; i++) {
      const [r, c] = wordCells[i];
      if (!miniState.cells[r][c]) {
        miniState.activeRow = r;
        miniState.activeCol = c;
        return;
      }
    }
    // 3. The entire current word is finished! Move cleanly to the next unfilled clue!
    const allClues = [...(miniData.across || []), ...(miniData.down || [])];
    if (allClues.length > 1) {
      const startIdx = activeClue
        ? allClues.findIndex((c) => c.number === activeClue.number && c.direction === activeClue.direction)
        : 0;
      for (let offset = 1; offset <= allClues.length; offset++) {
        const nextClue = allClues[(startIdx + offset) % allClues.length];
        const nextCells = getMiniWordCells(miniData, nextClue.row, nextClue.col, nextClue.direction);
        const firstEmpty = nextCells.find(([r, c]) => !miniState.cells[r][c]);
        if (firstEmpty) {
          miniState.direction = nextClue.direction;
          miniState.activeRow = firstEmpty[0];
          miniState.activeCol = firstEmpty[1];
          return;
        }
      }
      // If every square in the grid is filled (maybe one letter wrong), advance to next clue start
      cycleMiniClue(miniData, miniState, 1);
    }
  } else if (curIdx > 0) {
    miniState.activeRow = wordCells[curIdx - 1][0];
    miniState.activeCol = wordCells[curIdx - 1][1];
  }
}

function cycleMiniClue(miniData, miniState, delta = 1) {
  const allClues = [...(miniData.across || []), ...(miniData.down || [])];
  if (allClues.length === 0) return;
  const cur = getActiveMiniClue(miniData, miniState.activeRow, miniState.activeCol, miniState.direction);
  const idx = cur
    ? allClues.findIndex((c) => c.number === cur.number && c.direction === cur.direction)
    : 0;
  const next = allClues[(idx + delta + allClues.length) % allClues.length];
  miniState.direction = next.direction;
  const cells = getMiniWordCells(miniData, next.row, next.col, next.direction);
  const firstEmpty = cells.find(([r, c]) => !miniState.cells[r][c]) || [next.row, next.col];
  miniState.activeRow = firstEmpty[0];
  miniState.activeCol = firstEmpty[1];
}

function moveMiniArrow(miniData, miniState, dr, dc) {
  let r = miniState.activeRow;
  let c = miniState.activeCol;
  for (let step = 0; step < 5; step++) {
    r += dr;
    c += dc;
    if (r < 0 || r >= 5 || c < 0 || c >= 5) return;
    if (miniData.grid[r]?.[c] !== '#') {
      miniState.activeRow = r;
      miniState.activeCol = c;
      if (dr !== 0 && getMiniWordCells(miniData, r, c, 'down').length >= 3) {
        miniState.direction = 'down';
      } else if (dc !== 0 && getMiniWordCells(miniData, r, c, 'across').length >= 3) {
        miniState.direction = 'across';
      }
      return;
    }
  }
}

function applyMiniInputKey(key, card, story, { shiftKey = false } = {}) {
  const games = card.visualData?.games;
  if (!games?.mini) return;
  const session = getOrInitGamesSession(story.id, games);
  const ms = session.mini;
  if (!ms) return;

  ms.toast = '';

  if (key === ' ') {
    const nextDir = ms.direction === 'across' ? 'down' : 'across';
    if (getMiniWordCells(games.mini, ms.activeRow, ms.activeCol, nextDir).length >= 3) {
      ms.direction = nextDir;
      rerenderGamesPageInPlace(card, story);
    }
    return;
  }

  if (key === 'Tab' || key === 'Enter') {
    cycleMiniClue(games.mini, ms, shiftKey ? -1 : 1);
    rerenderGamesPageInPlace(card, story);
    return;
  }

  if (key === 'ArrowUp') {
    moveMiniArrow(games.mini, ms, -1, 0);
    rerenderGamesPageInPlace(card, story);
    return;
  }
  if (key === 'ArrowDown') {
    moveMiniArrow(games.mini, ms, 1, 0);
    rerenderGamesPageInPlace(card, story);
    return;
  }
  if (key === 'ArrowLeft') {
    moveMiniArrow(games.mini, ms, 0, -1);
    rerenderGamesPageInPlace(card, story);
    return;
  }
  if (key === 'ArrowRight') {
    moveMiniArrow(games.mini, ms, 0, 1);
    rerenderGamesPageInPlace(card, story);
    return;
  }

  const wasMobileInputFocused =
    document.activeElement && document.activeElement.id === 'mini-mobile-input';
  const refocusMobileInputIfNeeded = () => {
    if (
      wasMobileInputFocused &&
      ms.status === 'playing' &&
      window.matchMedia &&
      window.matchMedia('(pointer: coarse)').matches
    ) {
      const inp = els.cardFrontContent.querySelector('#mini-mobile-input');
      if (inp) inp.focus({ preventScroll: true });
    }
  };

  if (ms.status === 'won') return;

  const cellKey = `${ms.activeRow},${ms.activeCol}`;
  if (key === 'Backspace' || key === 'Delete') {
    if (ms.cells[ms.activeRow][ms.activeCol]) {
      ms.cells[ms.activeRow][ms.activeCol] = '';
      delete ms.wrongCells[cellKey];
    } else if (key === 'Backspace') {
      advanceMiniCursor(games.mini, ms, -1);
      const prevKey = `${ms.activeRow},${ms.activeCol}`;
      ms.cells[ms.activeRow][ms.activeCol] = '';
      delete ms.wrongCells[prevKey];
    }
    persistGamesSession(story.id, games, session);
    rerenderGamesPageInPlace(card, story);
    refocusMobileInputIfNeeded();
    return;
  }

  if (/^[A-Za-z]$/.test(key)) {
    ms.cells[ms.activeRow][ms.activeCol] = key.toUpperCase();
    delete ms.wrongCells[cellKey];
    const check = checkMiniSolved(games.mini, ms);
    if (check.allCorrect) {
      ms.status = 'won';
      ms.wrongCells = {};
      ms.toast = `★ Solved in ${formatMiniTimer(ms.elapsedSec)}!`;
      stopMiniTimer();
      trackUsageEvent('crossword_finish', {
        status: 'won',
        meta: { elapsedSec: ms.elapsedSec || 0 },
        story,
      });
    } else {
      if (check.allFilled) {
        ms.toast = 'Almost there — at least one letter is off. Try Check!';
      }
      advanceMiniCursor(games.mini, ms, 1);
    }
    persistGamesSession(story.id, games, session);
    rerenderGamesPageInPlace(card, story);
    refocusMobileInputIfNeeded();
  }
}

function wireGamesPageInteractions(card, story) {
  const games = card?.visualData?.games;
  if (!games?.mini) return;
  const session = getOrInitGamesSession(story.id, games);
  const ms = session.mini;
  const miniData = games.mini;
  if (!ms) return;

  const mobileInput = els.cardFrontContent.querySelector('#mini-mobile-input');

  els.cardFrontContent.querySelectorAll('[data-mini-r]').forEach((cellBtn) => {
    cellBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const r = Number(cellBtn.getAttribute('data-mini-r'));
      const c = Number(cellBtn.getAttribute('data-mini-c'));
      ms.toast = '';
      if (ms.activeRow === r && ms.activeCol === c) {
        const nextDir = ms.direction === 'across' ? 'down' : 'across';
        if (getMiniWordCells(miniData, r, c, nextDir).length >= 3) {
          ms.direction = nextDir;
        }
      } else {
        ms.activeRow = r;
        ms.activeCol = c;
        if (getMiniWordCells(miniData, r, c, ms.direction).length < 3) {
          ms.direction = ms.direction === 'across' ? 'down' : 'across';
        }
      }
      rerenderGamesPageInPlace(card, story);
      if (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) {
        const inp = els.cardFrontContent.querySelector('#mini-mobile-input');
        if (inp) inp.focus({ preventScroll: true });
      }
    });
  });

  if (mobileInput) {
    mobileInput.addEventListener('input', (e) => {
      const val = String(e.target.value || '').trim();
      e.target.value = '';
      if (!val) return;
      const ch = val[val.length - 1];
      if (/^[A-Za-z]$/.test(ch)) {
        applyMiniInputKey(ch, card, story);
      }
    });
  }

  els.cardFrontContent.querySelectorAll('[data-mini-clue-dir]').forEach((clueBtn) => {
    clueBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const dir = clueBtn.getAttribute('data-mini-clue-dir');
      const num = Number(clueBtn.getAttribute('data-mini-clue-num'));
      const list = dir === 'across' ? miniData.across : miniData.down;
      const found = list.find((cl) => cl.number === num);
      if (!found) return;
      ms.direction = dir;
      const wordCells = getMiniWordCells(miniData, found.row, found.col, dir);
      const targetCell = wordCells.find(([r, c]) => !ms.cells[r][c]) || [found.row, found.col];
      ms.activeRow = targetCell[0];
      ms.activeCol = targetCell[1];
      ms.toast = '';
      rerenderGamesPageInPlace(card, story);
    });
  });

  els.cardFrontContent.querySelectorAll('[data-mini-action]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const act = btn.getAttribute('data-mini-action');
      if (act === 'flipdir') {
        const nextDir = ms.direction === 'across' ? 'down' : 'across';
        if (getMiniWordCells(miniData, ms.activeRow, ms.activeCol, nextDir).length >= 3) {
          ms.direction = nextDir;
          rerenderGamesPageInPlace(card, story);
        }
      } else if (act === 'check') {
        let wrongCount = 0;
        ms.wrongCells = {};
        for (let r = 0; r < 5; r++) {
          for (let c = 0; c < 5; c++) {
            const sol = miniData.grid[r]?.[c] || '#';
            const val = ms.cells[r]?.[c] || '';
            if (sol !== '#' && val && val !== sol) {
              ms.wrongCells[`${r},${c}`] = true;
              wrongCount++;
            }
          }
        }
        ms.toast =
          wrongCount === 0
            ? 'All filled squares look right!'
            : `${wrongCount} square${wrongCount === 1 ? '' : 's'} marked red.`;
        rerenderGamesPageInPlace(card, story);
      } else if (act === 'reveal') {
        const r = ms.activeRow;
        const c = ms.activeCol;
        const sol = miniData.grid[r]?.[c];
        if (sol && sol !== '#') {
          ms.cells[r][c] = sol;
          ms.revealedCells[`${r},${c}`] = true;
          delete ms.wrongCells[`${r},${c}`];
          const check = checkMiniSolved(miniData, ms);
          if (check.allCorrect) {
            ms.status = 'won';
            ms.toast = `★ Solved in ${formatMiniTimer(ms.elapsedSec)}!`;
            stopMiniTimer();
            trackUsageEvent('crossword_finish', {
              status: 'won',
              meta: { elapsedSec: ms.elapsedSec || 0, usedReveal: true },
              story,
            });
          } else {
            advanceMiniCursor(miniData, ms, 1);
          }
          persistGamesSession(story.id, games, session);
          rerenderGamesPageInPlace(card, story);
        }
      } else if (act === 'clear') {
        const fresh = createFreshGamesSession(games);
        session.mini = fresh.mini;
        persistGamesSession(story.id, games, session);
        rerenderGamesPageInPlace(card, story);
      } else if (act === 'copy') {
        const shareText = `Research Wrapped ${story.year} · The Sunday Mini\n${story.researcher.name} (${miniData.domainLabel || 'Research'})\nSolved in ${formatMiniTimer(ms.elapsedSec)} (${miniData.personalCount} personal clues ★)`;
        copyTextWithFeedback(shareText, btn);
      }
    });
  });

  syncMiniTimer(card, story);
}

function handleGamesKeydown(e) {
  if (!state.inStoryViewer || state.isFlipped || !state.story) return false;
  const card = state.story.cards[state.currentCardIndex];
  if (!card || e.metaKey || e.ctrlKey || e.altKey) return false;

  // 1. Page 5 (`linguistic_dna`) — Lexicon Wordle Reveal Gate
  if (card.kind === 'linguistic_dna' && card.visualData?.lexiconWordle) {
    const wordle = card.visualData.lexiconWordle;
    const lwState = getOrInitLexiconWordleSession(state.story.id, wordle);
    if (lwState && !lwState.revealed) {
      if (/^[A-Za-z]$/.test(e.key) || e.key === 'Backspace' || e.key === 'Enter') {
        e.preventDefault();
        applyLexiconWordleKey(e.key, card, state.story);
        return true;
      }
      if (e.key === ' ') {
        // Prevent accidental card flip while typing in Lexicon Wordle
        e.preventDefault();
        return true;
      }
    }
    return false;
  }

  // 2. Page 8 (`research_games`) — Dedicated 5×5 Sunday Mini Crossword
  if (card.kind === 'research_games' && card.visualData?.games?.mini) {
    if (
      /^[A-Za-z]$/.test(e.key) ||
      e.key === 'Backspace' ||
      e.key === 'Delete' ||
      e.key === ' ' ||
      e.key === 'Tab' ||
      e.key === 'Enter' ||
      e.key === 'ArrowUp' ||
      e.key === 'ArrowDown' ||
      e.key === 'ArrowLeft' ||
      e.key === 'ArrowRight'
    ) {
      e.preventDefault();
      applyMiniInputKey(e.key, card, state.story, { shiftKey: e.shiftKey });
      return true;
    }
    return false;
  }

  return false;
}

// ============================================================================
// PAGE NAVIGATION, 60FPS SYMMETRIC DUAL-CORNER PEEL ENGINE & TABLE OF CONTENTS
// ============================================================================
let activePeelRaf = null;
let currentPeelProgress = 0;
let currentPeelSide = 'right'; // 'right' (forward peel from bottom-right) | 'left' (backward peel from bottom-left)
let suppressNextCornerClick = false;

const PEEL_THETA = (30 * Math.PI) / 180;
const PEEL_COS = Math.cos(PEEL_THETA);
const PEEL_SIN = Math.sin(PEEL_THETA);

function clipPolygonHalfPlane(poly, keepPositive, nx, ny, d) {
  const out = [];
  const n = poly.length;
  if (n === 0) return out;
  const dist = (pt) => nx * pt[0] + ny * pt[1] - d;
  const inside = (s) => (keepPositive ? s >= -1e-6 : s <= 1e-6);

  for (let i = 0; i < n; i++) {
    const cur = poly[i];
    const nxt = poly[(i + 1) % n];
    const sCur = dist(cur);
    const sNxt = dist(nxt);
    const inCur = inside(sCur);
    const inNxt = inside(sNxt);

    if (inCur) out.push(cur);
    if (inCur !== inNxt) {
      const denom = sCur - sNxt;
      if (Math.abs(denom) > 1e-8) {
        const t = sCur / denom;
        out.push([cur[0] + t * (nxt[0] - cur[0]), cur[1] + t * (nxt[1] - cur[1])]);
      }
    }
  }
  return out;
}

function clearPageLeaf() {
  if (activePeelRaf) {
    cancelAnimationFrame(activePeelRaf);
    activePeelRaf = null;
  }
  currentPeelProgress = 0;
  if (els.pageTurnStage) {
    els.pageTurnStage.classList.remove('is-active');
  }
  if (els.pageTurnLeaf) {
    els.pageTurnLeaf.style.clipPath = '';
  }
  if (els.pageTurnLeafContent) {
    els.pageTurnLeafContent.innerHTML = '';
  }
  if (els.peelShadowPoly) els.peelShadowPoly.setAttribute('points', '');
  if (els.peelVersoPoly) els.peelVersoPoly.setAttribute('points', '');
  if (els.magazineSheet) {
    els.magazineSheet.classList.remove('is-dragging-leaf', 'is-peeling');
  }
}

function stripElementIds(html) {
  const wrapper = document.createElement('div');
  wrapper.innerHTML = html;
  wrapper.querySelectorAll('[id]').forEach((el) => el.removeAttribute('id'));
  return wrapper.innerHTML;
}

function captureCurrentVisibleSheetHtml() {
  // If user is currently viewing the Details / Back side, snapshot the back face so they can peel directly to the next/prev page!
  if (state.isFlipped && els.cardBack) {
    const wrapper = document.createElement('div');
    wrapper.innerHTML = `<div class="sheet-back-peel-snapshot">${els.cardBack.innerHTML}</div>`;
    wrapper.querySelectorAll('[id]').forEach((el) => el.removeAttribute('id'));
    return wrapper.innerHTML;
  }
  const wrapper = document.createElement('div');
  wrapper.innerHTML = els.cardFrontContent.innerHTML;
  // Snapshot WebGL MapLibre globe canvas cleanly so Page 02 peels like glossy print!
  if (activeMapLibre) {
    try {
      const dataUrl = activeMapLibre.getCanvas().toDataURL('image/png');
      const mapEl = wrapper.querySelector('#maplibre-globe-container');
      if (mapEl && dataUrl) {
        mapEl.innerHTML = `<img src="${dataUrl}" alt="" style="width:100%;height:100%;object-fit:cover;display:block;" />`;
      }
    } catch {
      // ignore canvas taint errors
    }
  }
  wrapper.querySelectorAll('[id]').forEach((el) => el.removeAttribute('id'));
  return wrapper.innerHTML;
}

/**
 * Renders a smooth symmetric diagonal paper peel at progress p in [0, 1].
 * side = 'right' -> peels forward from bottom-right corner toward top-left
 * side = 'left'  -> peels backward from bottom-left corner toward top-right
 */
function applyDiagonalPeel(progress, side = currentPeelSide) {
  if (!els.pageTurnLeaf || !els.pagePeelFxSvg) return;
  const p = Math.max(0, Math.min(1, progress));
  currentPeelProgress = p;
  currentPeelSide = side === 'left' ? 'left' : 'right';

  const rect = els.magazineSheet.getBoundingClientRect();
  const W = Math.max(200, rect.width || 560);
  const H = Math.max(260, rect.height || 760);
  els.pagePeelFxSvg.setAttribute('viewBox', `0 0 ${W.toFixed(1)} ${H.toFixed(1)}`);

  const nx = currentPeelSide === 'left' ? -PEEL_COS : PEEL_COS;
  const ny = PEEL_SIN;

  const dMax = currentPeelSide === 'left' ? H * ny : W * PEEL_COS + H * ny;
  const dMin = currentPeelSide === 'left' ? -W * PEEL_COS : 0;
  const dSpan = dMax - dMin;
  // Sweep slightly past dMin so the trailing verso flap glides completely off-edge
  const d = dMax - p * (dSpan + 16);

  const baseRect = [
    [0, 0],
    [W, 0],
    [W, H],
    [0, H],
  ];

  // 1. Remaining visible portion of the outgoing sheet
  const remainPoly = clipPolygonHalfPlane(baseRect, false, nx, ny, d);
  if (remainPoly.length >= 3) {
    const pctStr = remainPoly
      .map(([x, y]) => `${((x / W) * 100).toFixed(3)}% ${((y / H) * 100).toFixed(3)}%`)
      .join(', ');
    els.pageTurnLeaf.style.clipPath = `polygon(${pctStr})`;
  } else {
    els.pageTurnLeaf.style.clipPath = 'polygon(0% 0%, 0% 0%, 0% 0%)';
  }

  // 2. Peeled-off corner reflected across the crease -> curved paper verso!
  const peeledPoly = clipPolygonHalfPlane(baseRect, true, nx, ny, d);
  if (peeledPoly.length >= 3 && p > 0.004 && p < 0.996) {
    const reflected = peeledPoly.map(([x, y]) => {
      const s = nx * x + ny * y - d;
      return [x - 2 * s * nx, y - 2 * s * ny];
    });
    const versoPts = reflected.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
    els.peelVersoPoly.setAttribute('points', versoPts);

    const creasePts = peeledPoly.filter(([x, y]) => Math.abs(nx * x + ny * y - d) < 1.5);
    let midX = W * 0.5;
    let midY = H * 0.5;
    if (creasePts.length >= 2) {
      midX = (creasePts[0][0] + creasePts[1][0]) * 0.5;
      midY = (creasePts[0][1] + creasePts[1][1]) * 0.5;
    }

    const curlDepth = Math.max(46, Math.min(220, (dMax - d) * 0.9));
    els.peelVersoGrad.setAttribute('x1', midX.toFixed(1));
    els.peelVersoGrad.setAttribute('y1', midY.toFixed(1));
    els.peelVersoGrad.setAttribute('x2', (midX - nx * curlDepth).toFixed(1));
    els.peelVersoGrad.setAttribute('y2', (midY - ny * curlDepth).toFixed(1));

    if (creasePts.length >= 2) {
      const a = creasePts[0];
      const b = creasePts[1];
      const shW = Math.min(68, 20 + Math.sin(p * Math.PI) * 52);
      const a2 = [a[0] + nx * shW, a[1] + ny * shW];
      const b2 = [b[0] + nx * shW, b[1] + ny * shW];
      els.peelShadowPoly.setAttribute(
        'points',
        `${a[0].toFixed(1)},${a[1].toFixed(1)} ${b[0].toFixed(1)},${b[1].toFixed(1)} ${b2[0].toFixed(1)},${b2[1].toFixed(1)} ${a2[0].toFixed(1)},${a2[1].toFixed(1)}`
      );
      els.peelUnderShadowGrad.setAttribute('x1', midX.toFixed(1));
      els.peelUnderShadowGrad.setAttribute('y1', midY.toFixed(1));
      els.peelUnderShadowGrad.setAttribute('x2', (midX + nx * shW).toFixed(1));
      els.peelUnderShadowGrad.setAttribute('y2', (midY + ny * shW).toFixed(1));
      els.peelShadowPoly.style.opacity = Math.min(1, Math.sin(p * Math.PI) * 1.25).toFixed(3);
    } else {
      els.peelShadowPoly.setAttribute('points', '');
    }
    els.peelVersoPoly.style.opacity = p > 0.88 ? Math.max(0, (1 - p) / 0.12).toFixed(3) : '1';
  } else {
    els.peelVersoPoly.setAttribute('points', '');
    els.peelShadowPoly.setAttribute('points', '');
  }
}

function animateDiagonalPeel(fromP, toP, durationMs, side, onComplete) {
  if (activePeelRaf) {
    cancelAnimationFrame(activePeelRaf);
    activePeelRaf = null;
  }
  const startTs = performance.now();
  const dur = Math.max(140, durationMs);
  const step = (now) => {
    const raw = Math.min(1, (now - startTs) / dur);
    // Silky quintic-out paper glide
    const eased = 1 - Math.pow(1 - raw, 3.6);
    applyDiagonalPeel(fromP + (toP - fromP) * eased, side);
    if (raw < 1) {
      activePeelRaf = requestAnimationFrame(step);
    } else {
      activePeelRaf = null;
      if (onComplete) onComplete();
    }
  };
  applyDiagonalPeel(fromP, side);
  activePeelRaf = requestAnimationFrame(step);
}

function getCornerPeekThemeClass(targetCard, story) {
  if (!targetCard) return '';
  if (targetCard.kind === 'year_overview') {
    return `is-next-cover ${getCoverThemeClass(story)}`;
  }
  const map = {
    research_passport: 'is-next-globe',
    secret_superfan: 'is-next-dialogue',
    linguistic_dna: 'is-next-lexicon',
    reunion: 'is-next-timeline',
    new_collaboration: 'is-next-timeline',
    unexpected_room: 'is-next-sighting',
    deep_cut: 'is-next-deepcut',
    on_your_desk: 'is-next-dialogue',
    standing_on_shoulders: 'is-next-globe',
    research_games: 'is-next-mini',
    recap: 'is-next-back',
  };
  return map[targetCard.kind] || '';
}

function renderPageCornerPeek(card, story) {
  if (!els.pageCornerPeekHost) return;
  const total = story.cards.length;
  const prevIdx = card.index - 1;
  const nextIdx = card.index + 1;
  const isCover = card.kind === 'year_overview';

  let html = '';

  // Bottom-left backward peel corner (all pages after Cover!)
  if (prevIdx >= 0) {
    const prevCard = story.cards[prevIdx];
    const prevThemeCls = getCornerPeekThemeClass(prevCard, story);
    html += `
      <button
        type="button"
        class="page-corner-peek is-prev-corner ${prevThemeCls}"
        data-corner-prev="true"
        aria-label="Previous page"
        title="Peel or click for previous page"
      >
        <span class="cover-peek-under" aria-hidden="true">
          <span class="cover-peek-arrow">←</span>
        </span>
        <span class="cover-peek-flap-wrap" aria-hidden="true">
          <span class="cover-peek-flap"></span>
        </span>
      </button>
    `;
  }

  // Bottom-right forward peel corner (all pages before Back Cover!)
  if (nextIdx < total) {
    const nextCard = story.cards[nextIdx];
    const nextThemeCls = getCornerPeekThemeClass(nextCard, story);
    html += `
      <button
        type="button"
        class="page-corner-peek is-next-corner ${isCover ? 'is-cover-peek' : ''} ${nextThemeCls}"
        data-corner-next="true"
        aria-label="Next page"
        title="Peel or click for next page"
      >
        <span class="cover-peek-under" aria-hidden="true">
          <span class="cover-peek-arrow">→</span>
        </span>
        <span class="cover-peek-flap-wrap" aria-hidden="true">
          <span class="cover-peek-flap"></span>
        </span>
      </button>
    `;
  }

  els.pageCornerPeekHost.innerHTML = html;

  const prevBtn = els.pageCornerPeekHost.querySelector('[data-corner-prev]');
  if (prevBtn) {
    prevBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (suppressNextCornerClick) {
        suppressNextCornerClick = false;
        return;
      }
      goToCard(prevIdx, { fromCorner: true });
    });
  }

  const nextBtn = els.pageCornerPeekHost.querySelector('[data-corner-next]');
  if (nextBtn) {
    nextBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (suppressNextCornerClick) {
        suppressNextCornerClick = false;
        return;
      }
      advanceNextPage({ fromCorner: true });
    });
  }
}

function setFlipped(nextFlipped, { instant = false } = {}) {
  const activeCard = state.story?.cards?.[state.currentCardIndex];
  if (nextFlipped && isFlipHiddenForCard(activeCard, state.story)) return;

  clearPageLeaf();
  state.isFlipped = Boolean(nextFlipped);
  if (instant) {
    els.cardFlipper.classList.add('no-transition');
  }
  els.cardFlipper.classList.toggle('is-flipped', state.isFlipped);
  els.magazineSheet.classList.toggle('is-flipped-sheet', state.isFlipped);
  if (instant) {
    void els.cardFlipper.offsetWidth;
    els.cardFlipper.classList.remove('no-transition');
  }
  const isGamesCard = activeCard?.kind === 'research_games';
  els.cardBack.setAttribute('aria-hidden', String(!state.isFlipped));

  if (state.isFlipped) {
    stopMiniTimer();
    if (!instant && state.story && activeCard) {
      trackUsageEvent('details_flip', {
        meta: { pageKind: activeCard.kind, pageNumber: state.currentCardIndex + 1 },
      });
    }
  } else if (isGamesCard && state.story) {
    syncMiniTimer(activeCard, state.story);
  }
}

function renderMagazineToc() {
  // Intentionally no external bottom TOC chrome; full-screen journal uses left/right nav & corner folio
}

function goToCard(targetIndex, { animate = true, fromCorner = false } = {}) {
  if (!state.story) return;
  const total = state.story.cards.length;
  clearPageLeaf();

  const clamped = Math.max(0, Math.min(total - 1, targetIndex));
  const prevIdx = state.currentCardIndex;
  const prefersReducedMotion =
    window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const shouldPeel =
    animate &&
    clamped !== prevIdx &&
    !prefersReducedMotion &&
    Boolean(els.pageTurnStage);

  if (!shouldPeel) {
    destroyActiveGlobe();
    stopMiniTimer();
    stopLexiconRevealTimer();
    if (clamped !== prevIdx) {
      resetCardGateOnLeave(state.story.cards[prevIdx], state.story);
    }
    if (state.isFlipped) {
      setFlipped(false, { instant: true });
    }
    state.currentCardIndex = clamped;
    renderCurrentCard();
    return;
  }

  // Symmetric peel in BOTH directions (works seamlessly even when currently on the Details/Back side!)
  const peelSide = clamped > prevIdx ? 'right' : 'left';
  const outgoingHtml = captureCurrentVisibleSheetHtml();
  const isFromCover = prevIdx === 0 && peelSide === 'right';
  destroyActiveGlobe();
  stopMiniTimer();
  stopLexiconRevealTimer();
  if (clamped !== prevIdx) {
    resetCardGateOnLeave(state.story.cards[prevIdx], state.story);
  }

  if (state.isFlipped) {
    setFlipped(false, { instant: true });
  }

  els.pageTurnLeafContent.innerHTML = outgoingHtml;
  els.pageTurnStage.classList.add('is-active');
  els.magazineSheet.classList.add('is-peeling');
  const startP = fromCorner ? (isFromCover ? 0.14 : 0.09) : 0.025;
  applyDiagonalPeel(startP, peelSide);

  state.currentCardIndex = clamped;
  renderCurrentCard();

  animateDiagonalPeel(startP, 1, 520, peelSide, () => {
    clearPageLeaf();
  });
}

function renderCurrentCard() {
  if (!state.story) return;
  const card = state.story.cards[state.currentCardIndex];
  if (!card) return;

  const total = state.story.cards.length;
  const pageKey = `${state.story.id}::${state.currentCardIndex}`;
  if (!trackedPagesSent.has(pageKey)) {
    trackedPagesSent.add(pageKey);
    trackUsageEvent('page_flip', {
      meta: {
        pageNumber: state.currentCardIndex + 1,
        totalPages: total,
        pageKind: card.kind,
      },
    });
  }
  els.magazineSheet.setAttribute('data-page-kind', card.kind || 'default');
  const folioLabel = `${state.currentCardIndex + 1} / ${total}`;
  if (els.pageCornerFolio) {
    els.pageCornerFolio.textContent = folioLabel;
  }
  if (els.mobileDockFolio) {
    els.mobileDockFolio.textContent = folioLabel;
  }
  const coverTheme = card.kind === 'year_overview' ? getCoverThemeClass(state.story) : '';
  const isDarkFolio =
    card.kind === 'research_passport' ||
    (card.kind === 'year_overview' && coverTheme !== 'cover-theme-cream');
  els.magazineSheet.classList.toggle('is-dark-folio', isDarkFolio);

  const isFirst = state.currentCardIndex === 0;
  const isLast = state.currentCardIndex === total - 1;
  els.magazineSheet.classList.toggle('is-last-page', isLast);
  if (els.desktopPrevBtn) els.desktopPrevBtn.disabled = isFirst;
  if (els.desktopNextBtn) els.desktopNextBtn.disabled = isLast;

  // Render Front Page + Universal Bottom-Right Peeling Corner
  els.cardFrontContent.innerHTML = buildCardFrontHtml(card, state.story);
  renderPageCornerPeek(card, state.story);

  // Cover, unrevealed Pop-Quiz gates, unrevealed Curtains, and unrevealed Wordle hide the Details flip trigger
  syncFlipControls(card, state.story);

  // Wire up inline flip triggers inside the front page
  els.cardFrontContent.querySelectorAll('[data-inline-flip="true"]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      setFlipped(true);
    });
  });

  // Wire up Cover-Lines & Back-Cover Index jump buttons
  els.cardFrontContent.querySelectorAll('[data-jump-page]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const idx = Number(btn.getAttribute('data-jump-page'));
      if (Number.isFinite(idx)) goToCard(idx);
    });
  });

  // Wire up Reader Poll Quiz Gate if active
  if (card.interactiveQuiz && !state.revealedQuizCardIds.has(card.id)) {
    const q = card.interactiveQuiz;
    const optionBtns = els.cardFrontContent.querySelectorAll('.quiz-option-btn');
    optionBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const chosenIdx = Number(btn.getAttribute('data-quiz-idx'));
        const correct = chosenIdx === q.correctIndex;
        btn.classList.add(correct ? 'is-correct' : 'is-wrong');
        if (!correct && optionBtns[q.correctIndex]) {
          optionBtns[q.correctIndex].classList.add('is-correct');
        }
        state.quizAnswerOutcome[card.id] = { chosenIdx, correct };
        trackUsageEvent('quiz_answer', {
          status: correct ? 'correct' : 'wrong',
          meta: { pageKind: card.kind },
        });
        setTimeout(() => {
          state.revealedQuizCardIds.add(card.id);
          if (TRAJECTORY_CURTAIN_KINDS.has(card.kind)) {
            state.revealedTrajectoryKeys.add(getTrajectoryRevealKey(card, state.story));
          }
          renderCurrentCard();
        }, 560);
      });
    });

    const skipBtn = els.cardFrontContent.querySelector('#quiz-skip-btn');
    if (skipBtn) {
      skipBtn.addEventListener('click', () => {
        state.revealedQuizCardIds.add(card.id);
        if (TRAJECTORY_CURTAIN_KINDS.has(card.kind)) {
          state.revealedTrajectoryKeys.add(getTrajectoryRevealKey(card, state.story));
        }
        renderCurrentCard();
      });
    }
  }

  // Mount MapLibre GL v5 3D Globe on Page 2
  const mapContainer = els.cardFrontContent.querySelector('#maplibre-globe-container');
  if (mapContainer && card.kind === 'research_passport') {
    initMapLibreGlobe(mapContainer, card.visualData || {});
  }

  // Wire up Interactive Category Filters on Page 6 Full-Year Collaboration Timeline
  if (card.kind === 'reunion' || card.kind === 'new_collaboration') {
    const vd = card.visualData || {};
    const targetYr = Number(vd.targetYear || state.story.year || 2026);
    const allTimelines =
      Array.isArray(vd.activeYearTimelines) && vd.activeYearTimelines.length > 0
        ? vd.activeYearTimelines
        : Array.isArray(vd.careerCoauthorTimelines)
          ? vd.careerCoauthorTimelines
          : [];
    const bounds = getTimelineYearBounds(allTimelines, targetYr);
    const isComebackRow = (r) =>
      Number(r.gapYears || 0) >= 2 || Boolean(r.isReunion && (r.years?.length || 0) >= 2);
    const filterBtns = els.cardFrontContent.querySelectorAll('[data-tl-filter]');
    const rowsHost = els.cardFrontContent.querySelector('#timeline-rows-host');
    const scrollViewport = els.cardFrontContent.querySelector('#timeline-scroll-viewport');
    const frontInspector = els.cardFrontContent.querySelector('.timeline-front-inspector');

    filterBtns.forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const mode = btn.getAttribute('data-tl-filter') || 'all';
        filterBtns.forEach((b) => b.classList.toggle('is-active', b === btn));
        const filtered =
          mode === 'comebacks'
            ? allTimelines.filter(isComebackRow)
            : mode === 'returning'
              ? allTimelines.filter((r) => !r.isNewInY && !isComebackRow(r))
              : mode === 'new'
                ? allTimelines.filter((r) => Boolean(r.isNewInY))
                : allTimelines;
        if (rowsHost) {
          rowsHost.innerHTML = buildAnnotatedYearTimelineRowsSvg(
            filtered,
            targetYr,
            bounds.minY,
            bounds.maxY
          );
        }
        if (scrollViewport) scrollViewport.scrollTop = 0;
        // Update front inspector to first row in filtered set
        if (frontInspector && filtered[0]) {
          const r0 = filtered[0];
          const p0 = (r0.papersByYear && (r0.papersByYear[targetYr] || r0.papersByYear[String(targetYr)])) || [];
          if (p0.length > 0) {
            frontInspector.innerHTML = `
              <div class="inspector-paper-heading">${escapeHtml(
                `${r0.name} · ${targetYr} (${p0.length} joint ${p0.length === 1 ? 'paper' : 'papers'})`
              )}</div>
              <div class="inspector-paper-list">
                ${p0
                  .map(
                    (p) =>
                      `<a class="inspector-paper-link" href="${escapeHtml(p.url || '#')}" target="_blank" rel="noopener noreferrer">• ${escapeHtml(p.title)} ↗</a>`
                  )
                  .join('')}
              </div>
            `;
          }
        }
        wireFigureInteractions();
      });
    });
  }

  // Wire up Interactive Centered Pie Chart + On-Click Sector Paper Drawer on Field Sightings
  if (card.kind === 'unexpected_room') {
    const vd = card.visualData || {};
    const targetYr = Number(state.story.year || 2026);
    const sightings = filterDomainSightings(Array.isArray(vd.sightings) ? vd.sightings : []);
    const groups = groupSightingsByType(sightings);
    const totalS = sightings.length;
    const rootEl = els.cardFrontContent.querySelector('#page-sighting-root');
    const pieHost = els.cardFrontContent.querySelector('#sighting-pie-host');
    const readoutEl = els.cardFrontContent.querySelector('#sighting-pie-readout');
    const drawerEl = els.cardFrontContent.querySelector('#sighting-sector-drawer');
    let activeKey = null;

    const syncPieAndDrawer = () => {
      if (rootEl) rootEl.classList.toggle('is-drawer-open', Boolean(activeKey));
      if (pieHost) {
        pieHost.innerHTML = buildSightingsPieChartSvg(groups, totalS, activeKey);
        pieHost.querySelectorAll('[data-sighting-slice]').forEach((sliceEl) => {
          const handlePick = (e) => {
            e.stopPropagation();
            const key = sliceEl.getAttribute('data-sighting-slice');
            activeKey = activeKey === key ? null : key;
            syncPieAndDrawer();
          };
          sliceEl.addEventListener('click', handlePick);
          sliceEl.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              handlePick(e);
            }
          });
        });
      }
      if (readoutEl) readoutEl.hidden = Boolean(activeKey);
      if (drawerEl) {
        if (!activeKey) {
          drawerEl.hidden = true;
          drawerEl.innerHTML = '';
        } else {
          const grp = groups.find((g) => g.key === activeKey);
          drawerEl.innerHTML = buildSightingSectorDrawerHtml(grp, targetYr);
          drawerEl.hidden = false;
          const closeBtn = drawerEl.querySelector('#sighting-drawer-close');
          if (closeBtn) {
            closeBtn.addEventListener('click', (e) => {
              e.stopPropagation();
              activeKey = null;
              syncPieAndDrawer();
            });
          }
          const drawerList = drawerEl.querySelector('#sighting-drawer-list');
          if (drawerList) enableWheelScrollFix(drawerList);
        }
      }
    };

    syncPieAndDrawer();
  }

  // Wire up Interactive Alluvial Citation Flow Tracing on Dialogue (`secret_superfan`) & On Your Desk (`on_your_desk`)
  if (card.kind === 'secret_superfan' || card.kind === 'on_your_desk') {
    const svgEl = els.cardFrontContent.querySelector('#dialogue-flow-svg');
    const readoutEl = els.cardFrontContent.querySelector('#dialogue-flow-readout');
    if (svgEl) {
      const defaultMsg = readoutEl?.getAttribute('data-default-msg') || '';
      const allNodes = [...svgEl.querySelectorAll('.dlg-node')];
      const allRibbons = [...svgEl.querySelectorAll('.dlg-ribbon')];
      let activeToken = null;

      const clearFocus = () => {
        activeToken = null;
        svgEl.classList.remove('has-focus');
        allNodes.forEach((n) => n.classList.remove('is-lit', 'is-primary'));
        allRibbons.forEach((r) => r.classList.remove('is-lit'));
        if (readoutEl) readoutEl.textContent = defaultMsg;
      };

      const focusNode = (side, id, msg) => {
        const tok = `${side}:${id}`;
        if (activeToken === tok) {
          clearFocus();
          return;
        }
        activeToken = tok;
        svgEl.classList.add('has-focus');
        const litLeft = new Set();
        const litRight = new Set();
        if (side === 'left') litLeft.add(id);
        else litRight.add(id);

        allRibbons.forEach((r) => {
          const rLeft = r.getAttribute('data-dlg-left');
          const rRight = r.getAttribute('data-dlg-right');
          const match = (side === 'left' && rLeft === id) || (side === 'right' && rRight === id);
          r.classList.toggle('is-lit', match);
          if (match) {
            if (rLeft) litLeft.add(rLeft);
            if (rRight) litRight.add(rRight);
          }
        });
        allNodes.forEach((n) => {
          const nSide = n.getAttribute('data-dlg-side');
          const nId = n.getAttribute('data-dlg-id');
          const isLit = (nSide === 'left' && litLeft.has(nId)) || (nSide === 'right' && litRight.has(nId));
          n.classList.toggle('is-lit', isLit);
          n.classList.toggle('is-primary', nSide === side && nId === id);
        });
        if (readoutEl) readoutEl.textContent = msg || defaultMsg;
      };

      const focusEdge = (edgeId, leftId, rightId, msg) => {
        const tok = `edge:${edgeId}`;
        if (activeToken === tok) {
          clearFocus();
          return;
        }
        activeToken = tok;
        svgEl.classList.add('has-focus');
        allRibbons.forEach((r) => r.classList.toggle('is-lit', r.getAttribute('data-dlg-edge') === edgeId));
        allNodes.forEach((n) => {
          const nSide = n.getAttribute('data-dlg-side');
          const nId = n.getAttribute('data-dlg-id');
          const isLit = (nSide === 'left' && nId === leftId) || (nSide === 'right' && nId === rightId);
          n.classList.toggle('is-lit', isLit);
          n.classList.toggle('is-primary', isLit);
        });
        if (readoutEl) readoutEl.textContent = msg || defaultMsg;
      };

      allNodes.forEach((nodeEl) => {
        const onPick = (e) => {
          e.stopPropagation();
          focusNode(
            nodeEl.getAttribute('data-dlg-side'),
            nodeEl.getAttribute('data-dlg-id'),
            nodeEl.getAttribute('data-dlg-msg')
          );
        };
        nodeEl.addEventListener('click', onPick);
        nodeEl.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onPick(e);
          }
        });
      });

      allRibbons.forEach((ribEl) => {
        ribEl.addEventListener('click', (e) => {
          e.stopPropagation();
          focusEdge(
            ribEl.getAttribute('data-dlg-edge'),
            ribEl.getAttribute('data-dlg-left'),
            ribEl.getAttribute('data-dlg-right'),
            ribEl.getAttribute('data-dlg-msg')
          );
        });
      });

      svgEl.addEventListener('click', () => {
        if (activeToken) clearFocus();
      });
    }
  }

  // Wire up Interactive Bar → Ranked Papers Drawer on Archive (`back_catalog`) Front
  if (card.kind === 'back_catalog') {
    const vd = card.visualData || {};
    const targetYr = Number(state.story.year || 2026);
    const cutoffYr = Number(vd.cutoffYear || targetYr - 5);
    const totalLinks = Number(vd.totalLinksCount || 0);
    const cohorts = Array.isArray(vd.cohortSeries) ? vd.cohortSeries : [];
    const rootEl = els.cardFrontContent.querySelector('#page-archive-root');
    const svgHost = els.cardFrontContent.querySelector('#archive-svg-host');
    const readoutEl = els.cardFrontContent.querySelector('#archive-chart-readout');
    const drawerEl = els.cardFrontContent.querySelector('#archive-year-drawer');
    let selectedYr = null;

    const renderArchiveFrontState = (preservedScrollLeft = null) => {
      if (rootEl) rootEl.classList.toggle('is-drawer-open', selectedYr !== null);
      if (svgHost && cohorts.length > 0) {
        svgHost.innerHTML = buildArchiveCohortBarChartSvg(cohorts, targetYr, {
          hero: true,
          cutoffYear: cutoffYr,
          totalLinksCount: totalLinks,
          selectedYear: selectedYr,
        });
        initScrollableCharts(svgHost, preservedScrollLeft);
        svgHost.querySelectorAll('[data-arch-bar-yr]').forEach((barEl) => {
          const onPick = (e) => {
            e.stopPropagation();
            const curScroll = svgHost.querySelector('.chart-scroll-viewport')?.scrollLeft ?? null;
            const yr = Number(barEl.getAttribute('data-arch-bar-yr'));
            selectedYr = selectedYr === yr ? null : yr;
            renderArchiveFrontState(curScroll);
          };
          barEl.addEventListener('click', onPick);
          barEl.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onPick(e);
            }
          });
        });
      }

      if (readoutEl) readoutEl.hidden = selectedYr !== null;
      if (drawerEl) {
        if (selectedYr === null) {
          drawerEl.hidden = true;
          drawerEl.innerHTML = '';
        } else {
          const coh = cohorts.find((c) => Number(c.pubYear) === selectedYr);
          const papers = Array.isArray(coh?.papers)
            ? [...coh.papers].sort((a, b) => Number(b.citationsInY || 0) - Number(a.citationsInY || 0))
            : [];
          const accentCol = coh?.isArchive ? '#132a1e' : '#d9381e';
          const countTotal = Number(coh?.count || 0);
          drawerEl.innerHTML = `
            <div class="archive-drawer-head" style="border-left-color:${accentCol};">
              <div class="archive-drawer-title-wrap">
                <span class="archive-drawer-yr" style="background:${accentCol};">${escapeHtml(String(selectedYr))}</span>
                <span class="archive-drawer-meta">${countTotal.toLocaleString()} ${targetYr} ${countTotal === 1 ? 'citation' : 'citations'} · ${papers.length} ${papers.length === 1 ? 'paper' : 'papers'}</span>
              </div>
              <button type="button" class="sighting-drawer-close" id="archive-drawer-close" aria-label="Close year papers">×</button>
            </div>
            <div class="archive-drawer-list" id="archive-drawer-list">
              ${
                papers.length > 0
                  ? papers
                      .map(
                        (p) => `
                          <a class="archive-drawer-row" href="${escapeHtml(p.url || '#')}" target="_blank" rel="noopener noreferrer">
                            <span class="archive-drawer-ptitle">${escapeHtml(p.title)}</span>
                            <span class="archive-drawer-pcnt" style="color:${accentCol};">${Number(p.citationsInY || 0).toLocaleString()} ↗</span>
                          </a>
                        `
                      )
                      .join('')
                  : `<div class="archive-drawer-empty">No individual paper breakdown indexed for ${escapeHtml(String(selectedYr))}.</div>`
              }
            </div>
          `;
          drawerEl.hidden = false;
          const closeBtn = drawerEl.querySelector('#archive-drawer-close');
          if (closeBtn) {
            closeBtn.addEventListener('click', (e) => {
              e.stopPropagation();
              const curScroll = svgHost?.querySelector('.chart-scroll-viewport')?.scrollLeft ?? null;
              selectedYr = null;
              renderArchiveFrontState(curScroll);
            });
          }
          const listEl = drawerEl.querySelector('#archive-drawer-list');
          if (listEl) enableWheelScrollFix(listEl);
        }
      }
    };

    renderArchiveFrontState();
  }

  // Wire up Interactive Reference-Year Bar → Papers Drawer on Standing on Shoulders (`standing_on_shoulders`) Front
  if (card.kind === 'standing_on_shoulders') {
    const rootEl = els.cardFrontContent.querySelector('#page-shoulders-root');
    const svgHost = els.cardFrontContent.querySelector('#shoulders-svg-host');
    const readoutEl = els.cardFrontContent.querySelector('#shoulders-chart-readout');
    const drawerEl = els.cardFrontContent.querySelector('#shoulders-year-drawer');
    const vd = card.visualData || {};
    const cohorts = Array.isArray(vd.cohortSeries) ? vd.cohortSeries : [];
    const targetYr = Number(state.story?.year || 2026);
    const cutoffYr = Number(vd.cutoffYear || targetYr - 5);
    const totalLinks = Number(vd.totalOutgoingLinks || 0);
    const defaultMsg = readoutEl?.textContent || '';
    let selectedKey = null;

    const renderShouldersState = (preservedScrollLeft = null) => {
      if (!svgHost) return;
      svgHost.innerHTML = buildShouldersCohortBarChartSvg(cohorts, targetYr, {
        hero: true,
        cutoffYear: cutoffYr,
        totalLinksCount: totalLinks,
        selectedKey,
      });
      initScrollableCharts(svgHost, preservedScrollLeft);

      svgHost.querySelectorAll('[data-shoulders-bar-key]').forEach((bar) => {
        const key = String(bar.getAttribute('data-shoulders-bar-key') || '');
        const msg = bar.getAttribute('data-fig-msg') || defaultMsg;
        bar.addEventListener('mouseenter', () => {
          if (readoutEl) readoutEl.textContent = msg;
        });
        bar.addEventListener('mouseleave', () => {
          if (!selectedKey && readoutEl) readoutEl.textContent = defaultMsg;
        });
        const onPick = (e) => {
          e.stopPropagation();
          const curScroll = svgHost.querySelector('.chart-scroll-viewport')?.scrollLeft ?? null;
          selectedKey = selectedKey === key ? null : key;
          renderShouldersState(curScroll);
        };
        bar.addEventListener('click', onPick);
        bar.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onPick(e);
          }
        });
      });

      if (rootEl) rootEl.classList.toggle('is-drawer-open', selectedKey !== null);

      if (drawerEl) {
        if (!selectedKey) {
          drawerEl.hidden = true;
          drawerEl.innerHTML = '';
          if (readoutEl) readoutEl.textContent = defaultMsg;
        } else {
          const yrNum = Number(selectedKey);
          const coh = cohorts.find((c) => Number(c.pubYear) === yrNum);
          const label = String(yrNum);
          const isArch = Boolean(coh ? coh.isArchive : yrNum <= cutoffYr);
          const countTotal = Number(coh?.count || 0);
          const papers = Array.isArray(coh?.papers) ? coh.papers : [];
          const accentCol = isArch ? '#153238' : '#d9381e';
          if (readoutEl) {
            readoutEl.textContent = `Published ${label} · ${countTotal.toLocaleString()} ${countTotal === 1 ? 'reference' : 'references'}`;
          }
          drawerEl.innerHTML = `
            <div class="archive-drawer-head">
              <div class="archive-drawer-title">
                <span class="archive-drawer-yr" style="background:${accentCol};">${escapeHtml(label)}</span>
                <span class="archive-drawer-meta">${countTotal.toLocaleString()} ${countTotal === 1 ? 'reference' : 'references'} · ${papers.length} ${papers.length === 1 ? 'paper' : 'papers'}</span>
              </div>
              <button type="button" class="sighting-drawer-close" id="shoulders-drawer-close" aria-label="Close year references">×</button>
            </div>
            <div class="archive-drawer-list" id="shoulders-drawer-list">
              ${
                papers.length > 0
                  ? papers
                      .map(
                        (p) => `
                          <a class="archive-drawer-row" href="${escapeHtml(p.url || '#')}" target="_blank" rel="noopener noreferrer">
                            <span class="archive-drawer-ptitle">${escapeHtml(p.title)}</span>
                            <span class="archive-drawer-pcnt" style="color:${accentCol};">${p.citationsInY > 1 ? `${p.citationsInY}× ` : ''}↗</span>
                          </a>
                        `
                      )
                      .join('')
                  : `<div class="archive-drawer-empty">No references indexed for ${escapeHtml(label)}.</div>`
              }
            </div>
          `;
          drawerEl.hidden = false;
          const closeBtn = drawerEl.querySelector('#shoulders-drawer-close');
          if (closeBtn) {
            closeBtn.addEventListener('click', (e) => {
              e.stopPropagation();
              const curScroll = svgHost?.querySelector('.chart-scroll-viewport')?.scrollLeft ?? null;
              selectedKey = null;
              renderShouldersState(curScroll);
            });
          }
          const listEl = drawerEl.querySelector('#shoulders-drawer-list');
          if (listEl) enableWheelScrollFix(listEl);
        }
      }
    };

    renderShouldersState();
  }

  // Wire up Definition Reveal Curtain on Dialogue / Deep Cut / Evergreen / Breakout / Sleeper Hit
  if (TRAJECTORY_CURTAIN_KINDS.has(card.kind)) {
    const curtainEl = els.cardFrontContent.querySelector('#trajectory-reveal-curtain');
    if (curtainEl) {
      const key = curtainEl.getAttribute('data-reveal-key');
      const doReveal = (e) => {
        if (e) e.stopPropagation();
        if (key) state.revealedTrajectoryKeys.add(key);
        renderCurrentCard();
      };
      curtainEl.addEventListener('click', doReveal);
      curtainEl.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          doReveal(e);
        }
      });
    }
  }

  // Wire up Lexicon Wordle Reveal on Page 5
  if (card.kind === 'linguistic_dna') {
    wireLexiconWordleInteractions(card, state.story);
  }

  // Wire up The Sunday Mini on Page 8
  if (card.kind === 'research_games') {
    wireGamesPageInteractions(card, state.story);
  }

  // Wire up Back Cover Share Journal, Save PNG & New Issue actions
  if (card.kind === 'recap' || card.layout === 'recap_grid') {
    const shareBtn = els.cardFrontContent.querySelector('#bc-share-journal');
    if (shareBtn) {
      shareBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        shareEntireJournal(state.story, shareBtn);
      });
    }
    const savePngBtn = els.cardFrontContent.querySelector('#bc-save-png');
    if (savePngBtn) {
      savePngBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        exportCurrentPageAsPng();
      });
    }
    const newIssueBtn = els.cardFrontContent.querySelector('#bc-new-issue');
    if (newIssueBtn) {
      newIssueBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        exitStoryToLanding();
      });
    }
  }

  // Render Scientific Figures Appendix (Card Back)
  const targetYrLabel = String(state.story.year || 2026);
  const cleanAppendixTitle = {
    year_overview: 'Annual Output & Reach',
    research_passport: 'Global Citation Atlas',
    secret_superfan: 'Papers in This Dialogue',
    linguistic_dna: 'Concordance & Title Trends',
    reunion: 'Co-Author Mix & Newcomers',
    new_collaboration: 'Co-Author Mix & Newcomers',
    unexpected_room: 'Crossover Papers & Ledger',
    deep_cut: `Cited By in ${targetYrLabel}`,
    sleeper_hit: `Cited By in ${targetYrLabel}`,
    breakout: `Cited By in ${targetYrLabel}`,
    evergreen: `Cited By in ${targetYrLabel}`,
    back_catalog: 'Archive Papers by Year',
    on_your_desk: 'Your 2026 Influences',
    standing_on_shoulders: 'Reading Diet & Taste',
    research_games: 'Answer Key & Sources',
    recap: 'Issue Index & Colophon',
  }[card.kind] || 'Details';
  els.backCardTitle.textContent = cleanAppendixTitle;
  els.cardBackScroll.innerHTML = buildFigureSheetHtml(card, state.story);
  // Allow jump-to-page links inside the flipped Back Cover Issue Index
  els.cardBackScroll.querySelectorAll('[data-jump-page]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const idx = Number(btn.getAttribute('data-jump-page'));
      if (Number.isFinite(idx)) goToCard(idx);
    });
  });
  // Vertically center single-plate appendices unless the single plate is a full-height scrollable list
  const backPlates = els.cardBackScroll.querySelectorAll('.figure-plate');
  const hasFullListPlate = Boolean(els.cardBackScroll.querySelector('.figure-plate.is-full-list'));
  els.cardBackScroll.classList.toggle('is-centered', backPlates.length === 1 && !hasFullListPlate);
  els.cardBackScroll.classList.toggle('is-full-list-mode', hasFullListPlate);
  els.cardBackScroll.scrollTop = 0;
  wireFigureInteractions();

  // Wire up interactive publication-year vintage pills on Archive (`back_catalog`) & Standing on Shoulders Details Back
  if (card.kind === 'back_catalog' || card.kind === 'standing_on_shoulders') {
    const cohorts = Array.isArray(card.visualData?.cohortSeries) ? card.visualData.cohortSeries : [];
    const listEl = els.cardBackScroll.querySelector('#archive-vintage-papers-list');
    const vTabs = els.cardBackScroll.querySelectorAll('[data-arch-cohort-yr]');
    vTabs.forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const yr = Number(btn.getAttribute('data-arch-cohort-yr'));
        const coh = cohorts.find((c) => Number(c.pubYear) === yr);
        if (!coh || !listEl) return;
        vTabs.forEach((b) => b.classList.toggle('is-active', b === btn));
        const pList = Array.isArray(coh.papers) ? coh.papers : [];
        listEl.innerHTML = pList
          .map(
            (p) => `
          <a class="deepcut-citing-row" href="${escapeHtml(p.url || '#')}" target="_blank" rel="noopener noreferrer">
            <div class="deepcut-citing-top">
              <span class="deepcut-citing-title">“${escapeHtml(p.title)}”</span>
              <span class="deepcut-citing-arrow">${card.kind === 'standing_on_shoulders' ? (p.citationsInY > 1 ? `${p.citationsInY}× ` : '') : p.citationsInY ? `${p.citationsInY} ` : ''}↗</span>
            </div>
            ${p.venue ? `<div class="deepcut-citing-tags"><span class="dc-tag">${escapeHtml(truncateText(p.venue, 36))}</span></div>` : ''}
          </a>
        `
          )
          .join('');
        listEl.scrollTop = 0;
      });
    });
  }

  // Wire up interactive Lexicon Concordance tabs AND clickable Title Trend filters on Card Back
  if (card.kind === 'linguistic_dna') {
    const vd = card.visualData || {};
    const sortedWords = Array.isArray(vd.petWords)
      ? [...vd.petWords]
          .sort((a, b) => Number(b.overIndexMultiple || b.count || 0) - Number(a.overIndexMultiple || a.count || 0))
          .slice(0, 4)
      : [];
    const totalY = Number(vd.totalPapersInY || 0);
    const panel = els.cardBackScroll.querySelector('#lex-concordance-panel');
    const concTabs = els.cardBackScroll.querySelectorAll('[data-lex-conc-idx]');
    concTabs.forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.getAttribute('data-lex-conc-idx'));
        const pw = sortedWords[idx];
        if (!pw || !panel) return;
        concTabs.forEach((b) => b.classList.toggle('is-active', b === btn));
        const refs = Array.isArray(pw.paperRefs) ? pw.paperRefs : [];
        const mult = Number(pw.overIndexMultiple || 0);
        const countTxt = totalY > 0 ? `${pw.count} of ${totalY} papers` : `${pw.count} papers`;
        const metaLine = mult >= 1.5 ? `${countTxt} · ${mult.toFixed(1)}× peer rate` : countTxt;
        const cleanW = String(pw.word || '').replace(/[^a-zA-Z0-9-]/g, '');
        const re = cleanW ? new RegExp(`(${cleanW}[a-z]*)`, 'gi') : null;
        const listHtml =
          refs.length > 0
            ? refs
                .map((r) => {
                  const safe = escapeHtml(r.title || '');
                  const hl = re ? safe.replace(re, '<mark class="lex-conc-hl">$1</mark>') : safe;
                  return `
                    <a class="lex-conc-paper" href="${escapeHtml(r.url || '#')}" target="_blank" rel="noopener noreferrer">
                      <span class="lex-conc-paper-title">${hl}</span>
                      <span class="lex-conc-paper-arrow">↗</span>
                    </a>
                  `;
                })
                .join('')
            : `<div class="figure-hint">Appeared across your ${state.story.year || 2026} titles &amp; abstracts.</div>`;
        panel.innerHTML = `
          <div class="lex-conc-meta">
            <span class="lex-conc-word-chip">“${escapeHtml(pw.word)}”</span>
            <span class="lex-conc-stat">${escapeHtml(metaLine)}</span>
          </div>
          <div class="lex-conc-papers">${listHtml}</div>
        `;
      });
    });

    // Clickable Title Trend Filters (All / Colon-Hook / Question Titles)
    const patternListEl = els.cardBackScroll.querySelector('#lex-title-pattern-list');
    const patternBtns = els.cardBackScroll.querySelectorAll('[data-lex-pattern]');
    if (patternListEl && patternBtns.length > 0) {
      let allPapers = [];
      try {
        allPapers = JSON.parse(patternListEl.getAttribute('data-lex-all-papers') || '[]');
      } catch {
        allPapers = [];
      }
      patternBtns.forEach((pbtn) => {
        pbtn.addEventListener('click', () => {
          const mode = pbtn.getAttribute('data-lex-pattern') || 'all';
          patternBtns.forEach((b) => b.classList.toggle('is-active', b === pbtn));
          const filtered =
            mode === 'colon'
              ? allPapers.filter((p) => p.hasColon)
              : mode === 'question'
                ? allPapers.filter((p) => p.hasQuestion)
                : allPapers;
          if (!filtered.length) {
            patternListEl.innerHTML = `<div class="figure-hint" style="padding:8px;">No ${state.story.year || 2026} titles matched this pattern.</div>`;
            return;
          }
          patternListEl.innerHTML = filtered
            .map((p) => {
              let safe = escapeHtml(p.title);
              if (mode === 'colon') {
                safe = safe.replace(/:/, '<mark class="lex-conc-hl">:</mark>');
              } else if (mode === 'question') {
                safe = safe.replace(/\?/g, '<mark class="lex-conc-hl">?</mark>');
              }
              return `
                <a class="lex-pattern-row" href="${escapeHtml(p.url)}" target="_blank" rel="noopener noreferrer">
                  <span class="lex-pattern-title">${safe}</span>
                  <span class="lex-pattern-wc">${p.wordCount}w ↗</span>
                </a>
              `;
            })
            .join('');
          patternListEl.scrollTop = 0;
        });
      });
    }
  }

  // Guarantee rock-solid mouse-wheel & trackpad scrolling inside 3D magazine sheets
  enableWheelScrollFix(els.cardFrontContent.querySelector('#timeline-scroll-viewport'));
  enableWheelScrollFix(els.cardFrontContent.querySelector('#sighting-grouped-list'));
  enableWheelScrollFix(els.cardFrontContent.querySelector('#dialogue-scroll-list'));
  enableWheelScrollFix(els.cardFrontContent.querySelector('.timeline-front-inspector'));
  enableWheelScrollFix(els.cardBackScroll.querySelector('#lex-title-pattern-list'));
  enableWheelScrollFix(els.cardBackScroll.querySelector('.data-bars-list'));
  enableWheelScrollFix(els.cardBackScroll.querySelector('.newcomer-chips-grid'));
  enableWheelScrollFix(els.cardBackScroll.querySelector('.superfan-all-studies-list'));
  els.cardBackScroll.querySelectorAll('.figure-inspector-bar').forEach((el) => enableWheelScrollFix(el));
  enableWheelScrollFix(els.cardBackScroll);
}

// ============================================================================
// COLLECTOR'S HIGH-RES PNG EXPORT (SUPPORTS MAPLIBRE CANVAS SNAPSHOT!)
// ============================================================================
function wrapCanvasLines(ctx, text, maxWidth) {
  const words = String(text || '').split(/\s+/);
  const lines = [];
  let line = '';
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (ctx.measureText(test).width > maxWidth && line) {
      lines.push(line);
      line = w;
    } else {
      line = test;
    }
  }
  if (line) lines.push(line);
  return lines;
}

const PASSPORT_STAMP_INK = {
  cobalt: '#1a4789',
  vermilion: '#be331e',
  teal: '#0d5c63',
  forest: '#1d5a32',
  oxblood: '#6e192d',
  plum: '#5c246e',
  emerald: '#0b5d44',
  brass: '#7d5410',
  terracotta: '#9d3219',
  slate: '#283b56',
};

function drawCanvasRoundedRect(ctx, x, y, w, h, r) {
  const rad = typeof r === 'number' ? { tl: r, tr: r, br: r, bl: r } : r;
  ctx.beginPath();
  ctx.moveTo(x + rad.tl, y);
  ctx.lineTo(x + w - rad.tr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad.tr);
  ctx.lineTo(x + w, y + h - rad.br);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad.br, y + h);
  ctx.lineTo(x + rad.bl, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad.bl);
  ctx.lineTo(x, y + rad.tl);
  ctx.quadraticCurveTo(x, y, x + rad.tl, y);
  ctx.closePath();
}

function drawPassportStampOnCanvas(ctx, st, cx, cy, boxW, boxH) {
  const ink = PASSPORT_STAMP_INK[st.color] || '#1d2d44';
  const radAngle = (Number(st.angle || 0) * Math.PI) / 180;

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(radAngle);
  ctx.strokeStyle = ink;
  ctx.fillStyle = ink;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const w = boxW;
  const h = boxH;

  if (st.shape === 'circle') {
    const r = Math.min(w * 0.34, h * 0.56);
    ctx.save();
    ctx.globalAlpha = 0.05;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    ctx.lineWidth = 4.5;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.stroke();

    ctx.lineWidth = 2;
    ctx.setLineDash([7, 5]);
    ctx.beginPath();
    ctx.arc(0, 0, r - 11, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.font = '800 12.5px "JetBrains Mono", monospace';
    ctx.fillText(st.top, 0, -r * 0.48);
    ctx.font = `700 ${Math.round(r * 0.54)}px "Space Grotesk", sans-serif`;
    ctx.fillText(st.big, 0, -2);
    ctx.font = '800 14.5px "JetBrains Mono", monospace';
    ctx.fillText(st.bigLabel, 0, r * 0.33);
    if (st.sub) {
      ctx.globalAlpha = 0.85;
      ctx.font = '700 12px "JetBrains Mono", monospace';
      ctx.fillText(String(st.sub).toUpperCase(), 0, r * 0.56);
      ctx.globalAlpha = 1;
    }
    ctx.restore();
    return;
  }

  // Soft ink wash background
  ctx.save();
  ctx.globalAlpha = 0.045;
  if (st.shape === 'oval') {
    ctx.beginPath();
    ctx.ellipse(0, 0, w / 2, h / 2, 0, 0, Math.PI * 2);
    ctx.fill();
  } else if (st.shape === 'endorsement') {
    drawCanvasRoundedRect(ctx, -w / 2, -h / 2, w, h, h / 2);
    ctx.fill();
  } else if (st.shape === 'crest') {
    drawCanvasRoundedRect(ctx, -w / 2, -h / 2, w, h, { tl: 10, tr: 10, br: 38, bl: 38 });
    ctx.fill();
  } else if (st.shape === 'oct') {
    drawCanvasRoundedRect(ctx, -w / 2, -h / 2, w, h, 22);
    ctx.fill();
  } else {
    ctx.fillRect(-w / 2, -h / 2, w, h);
  }
  ctx.restore();

  // Shape-specific border ink
  const topTextY = -h * 0.29;
  const topRuleY = topTextY + 16;

  if (st.shape === 'visa') {
    ctx.lineWidth = 4;
    ctx.strokeRect(-w / 2, -h / 2, w, h);
    ctx.lineWidth = 1.6;
    ctx.strokeRect(-w / 2 + 8, -h / 2 + 8, w - 16, h - 16);
    ctx.beginPath();
    ctx.moveTo(-w / 2 + 20, topRuleY);
    ctx.lineTo(w / 2 - 20, topRuleY);
    ctx.stroke();
  } else if (st.shape === 'airmail') {
    ctx.lineWidth = 3.5;
    ctx.strokeRect(-w / 2, -h / 2, w, h);
    ctx.save();
    ctx.beginPath();
    ctx.rect(-w / 2, -h / 2, w, 12);
    ctx.clip();
    ctx.globalAlpha = 0.72;
    for (let sx = -w / 2 - 20; sx < w / 2 + 20; sx += 20) {
      ctx.beginPath();
      ctx.moveTo(sx, -h / 2 + 12);
      ctx.lineTo(sx + 10, -h / 2);
      ctx.lineTo(sx + 20, -h / 2);
      ctx.lineTo(sx + 10, -h / 2 + 12);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  } else if (st.shape === 'crest') {
    ctx.lineWidth = 4;
    drawCanvasRoundedRect(ctx, -w / 2, -h / 2, w, h, { tl: 10, tr: 10, br: 38, bl: 38 });
    ctx.stroke();
    ctx.lineWidth = 1.5;
    ctx.globalAlpha = 0.65;
    drawCanvasRoundedRect(ctx, -w / 2 + 8, -h / 2 + 8, w - 16, h - 16, { tl: 6, tr: 6, br: 31, bl: 31 });
    ctx.stroke();
    ctx.globalAlpha = 1;
  } else if (st.shape === 'oval') {
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.ellipse(0, 0, w / 2, h / 2, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.lineWidth = 1.6;
    ctx.setLineDash([7, 5]);
    ctx.beginPath();
    ctx.ellipse(0, 0, w / 2 - 9, h / 2 - 9, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
  } else if (st.shape === 'postmark') {
    ctx.lineWidth = 3.2;
    ctx.setLineDash([10, 6]);
    ctx.strokeRect(-w / 2, -h / 2, w, h);
    ctx.setLineDash([]);
    ctx.fillRect(-w / 2, -h / 2, 8, h);
    ctx.fillRect(w / 2 - 8, -h / 2, 8, h);
  } else if (st.shape === 'oct') {
    ctx.lineWidth = 3.5;
    drawCanvasRoundedRect(ctx, -w / 2, -h / 2, w, h, 22);
    ctx.stroke();
    ctx.lineWidth = 1.6;
    drawCanvasRoundedRect(ctx, -w / 2 + 7, -h / 2 + 7, w - 14, h - 14, 17);
    ctx.stroke();
  } else if (st.shape === 'boarding') {
    ctx.lineWidth = 3.2;
    ctx.strokeRect(-w / 2, -h / 2, w, h);
    ctx.fillRect(-w / 2, -h / 2, 9, h);
    ctx.fillRect(w / 2 - 9, -h / 2, 9, h);
    ctx.lineWidth = 1.4;
    ctx.setLineDash([6, 5]);
    ctx.beginPath();
    ctx.moveTo(-w / 2 + 20, topRuleY);
    ctx.lineTo(w / 2 - 20, topRuleY);
    ctx.stroke();
    ctx.setLineDash([]);
  } else if (st.shape === 'endorsement') {
    ctx.lineWidth = 3.8;
    drawCanvasRoundedRect(ctx, -w / 2, -h / 2, w, h, h / 2);
    ctx.stroke();
    ctx.lineWidth = 1.5;
    drawCanvasRoundedRect(ctx, -w / 2 + 8, -h / 2 + 8, w - 16, h - 16, (h - 16) / 2);
    ctx.stroke();
  } else {
    // ledger
    ctx.lineWidth = 3.2;
    ctx.strokeRect(-w / 2, -h / 2, w, h);
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(-w / 2, -h / 2 + 7);
    ctx.lineTo(w / 2, -h / 2 + 7);
    ctx.moveTo(-w / 2, h / 2 - 7);
    ctx.lineTo(w / 2, h / 2 - 7);
    ctx.stroke();
  }

  // Stamp text (3 crisp tiers — never truncate paper names or institution names)
  const scale = Math.max(0.95, Math.min(1.45, h / 172));
  const topLabel = st.shape === 'crest' ? `◆ ${st.top} ◆` : st.top;
  const maxTextW = st.shape === 'oval' || st.shape === 'endorsement' ? w - 68 : w - 42;
  const topFontPx = Math.round(13 * scale);
  ctx.font = `800 ${topFontPx}px "JetBrains Mono", monospace`;
  ctx.fillText(String(topLabel || '').toUpperCase(), 0, topTextY);

  const mainStr = String(st.main || '').toUpperCase();
  const baseMainPx = st.shape === 'oct' ? 30 : 24;
  let mainFontSize = Math.round(
    (mainStr.length > 78 ? 14.5 : mainStr.length > 44 ? 17.5 : mainStr.length > 28 ? 20.5 : baseMainPx) * scale
  );
  ctx.font = `700 ${mainFontSize}px "Space Grotesk", sans-serif`;
  let mainLines = wrapCanvasLines(ctx, mainStr, maxTextW);
  while (mainLines.length > 4 && mainFontSize > 12) {
    mainFontSize -= 1.5;
    ctx.font = `700 ${Math.round(mainFontSize)}px "Space Grotesk", sans-serif`;
    mainLines = wrapCanvasLines(ctx, mainStr, maxTextW);
  }
  const lineH = Math.round(mainFontSize * 1.15);
  const startY = 4 - ((mainLines.length - 1) * lineH) / 2;
  mainLines.forEach((ln, idx) => ctx.fillText(ln, 0, startY + idx * lineH));

  if (st.sub) {
    ctx.globalAlpha = 0.86;
    const subFontPx = Math.round(12.2 * scale);
    ctx.font = `700 ${subFontPx}px "JetBrains Mono", monospace`;
    const subLines = wrapCanvasLines(ctx, String(st.sub).toUpperCase(), maxTextW).slice(0, 2);
    const subStartY = subLines.length === 1 ? h * 0.34 : h * 0.31;
    subLines.forEach((ln, idx) => ctx.fillText(ln, 0, subStartY + idx * Math.round(subFontPx * 1.2)));
    ctx.globalAlpha = 1;
  }

  ctx.restore();
}

function exportBackCoverAsPng(canvas, ctx, story) {
  const h = extractBackCoverHighlights(story);
  const stamps = buildPassportStamps(h);
  const W = canvas.width;
  const H = canvas.height;

  // Warm archival surround mat
  ctx.fillStyle = '#dfd5bc';
  ctx.fillRect(0, 0, W, H);

  // Passport Cream Sheet
  const sx = 34;
  const sy = 34;
  const sw = W - 68;
  const sh = H - 68;
  ctx.fillStyle = '#f6f0df';
  ctx.fillRect(sx, sy, sw, sh);

  // Subtle concentric security guilloché watermark rings
  ctx.save();
  ctx.beginPath();
  ctx.rect(sx, sy, sw, sh);
  ctx.clip();
  ctx.strokeStyle = 'rgba(29, 45, 68, 0.04)';
  ctx.lineWidth = 1.5;
  for (let r = 40; r < 820; r += 28) {
    ctx.beginPath();
    ctx.arc(W / 2, H * 0.52, r, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();

  // Outer & inner passport frame borders
  ctx.strokeStyle = 'rgba(29, 45, 68, 0.48)';
  ctx.lineWidth = 3;
  ctx.strokeRect(sx, sy, sw, sh);
  ctx.strokeStyle = 'rgba(29, 45, 68, 0.16)';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(sx + 8, sy + 8, sw - 16, sh - 16);

  // Top micro header
  ctx.fillStyle = '#465a75';
  ctx.font = '700 18px "JetBrains Mono", monospace';
  ctx.textAlign = 'left';
  ctx.fillText(`RESEARCH PASSPORT · ${h.year} ENDORSEMENTS`, sx + 34, sy + 46);
  ctx.textAlign = 'right';
  ctx.fillText(`NO. RW-${h.callNumber}`, sx + sw - 34, sy + 46);

  ctx.strokeStyle = 'rgba(29, 45, 68, 0.22)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(sx + 10, sy + 64);
  ctx.lineTo(sx + sw - 10, sy + 64);
  ctx.stroke();

  // Bearer Identity Band
  ctx.fillStyle = 'rgba(29, 45, 68, 0.032)';
  ctx.fillRect(sx + 10, sy + 65, sw - 20, 108);

  ctx.textAlign = 'left';
  ctx.fillStyle = '#5b6e85';
  ctx.font = '700 15px "JetBrains Mono", monospace';
  ctx.fillText('BEARER', sx + 34, sy + 94);
  ctx.fillStyle = '#141c27';
  ctx.font = 'italic 400 58px "Instrument Serif", Georgia, serif';
  ctx.fillText(truncateText(h.name, 30), sx + 34, sy + 149);

  ctx.textAlign = 'right';
  ctx.strokeStyle = 'rgba(29, 45, 68, 0.4)';
  ctx.lineWidth = 1.8;
  ctx.strokeRect(sx + sw - 188, sy + 82, 154, 34);
  ctx.fillStyle = '#1d2d44';
  ctx.font = '800 16px "JetBrains Mono", monospace';
  ctx.textAlign = 'center';
  ctx.fillText(`${stamps.length} ${stamps.length === 1 ? 'STAMP' : 'STAMPS'}`, sx + sw - 111, sy + 105);
  ctx.textAlign = 'right';
  ctx.fillStyle = '#5b6e85';
  ctx.font = '700 15px "JetBrains Mono", monospace';
  ctx.fillText(`EDITION ${h.year}`, sx + sw - 34, sy + 148);
  ctx.textAlign = 'left';

  // Double divider below Bearer band
  ctx.strokeStyle = 'rgba(29, 45, 68, 0.26)';
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.moveTo(sx + 10, sy + 174);
  ctx.lineTo(sx + sw - 10, sy + 174);
  ctx.moveTo(sx + 10, sy + 180);
  ctx.lineTo(sx + sw - 10, sy + 180);
  ctx.stroke();

  // Stamps Grid Layout (1-col bold stack when <= 3 stamps; 2-col with wide closing stamp when odd >= 5)
  const rows = [];
  if (stamps.length <= 3) {
    for (const st of stamps) rows.push([st]);
  } else {
    for (let i = 0; i < stamps.length; ) {
      if (stamps[i].wide) {
        rows.push([stamps[i]]);
        i += 1;
      } else if (i + 1 < stamps.length && !stamps[i + 1].wide) {
        rows.push([stamps[i], stamps[i + 1]]);
        i += 2;
      } else {
        rows.push([stamps[i]]);
        i += 1;
      }
    }
  }

  const gridTop = sy + 206;
  const gridBottom = sy + sh - 32;
  const gridH = gridBottom - gridTop;
  const rowCount = Math.max(1, rows.length);
  const rowStep = gridH / rowCount;
  const colW = (sw - 96) / 2;
  const leftCx = sx + 38 + colW / 2;
  const rightCx = sx + sw - 38 - colW / 2;

  rows.forEach((rowStamps, rIdx) => {
    const cy = gridTop + rowStep * (rIdx + 0.5);
    const maxStampH = rowCount <= 2 ? 360 : rowCount === 3 ? 275 : rowCount === 4 ? 220 : 178;
    const stampH = Math.min(rowStep * 0.82, maxStampH);
    if (rowStamps.length === 1) {
      const st = rowStamps[0];
      const w = st.wide || stamps.length <= 3 ? sw - 140 : Math.min(colW * 0.96, 445);
      drawPassportStampOnCanvas(ctx, st, W / 2, cy, w, Math.min(stampH, stamps.length <= 3 ? 310 : 168));
    } else {
      drawPassportStampOnCanvas(ctx, rowStamps[0], leftCx, cy, Math.min(colW * 0.96, 445), stampH);
      drawPassportStampOnCanvas(ctx, rowStamps[1], rightCx, cy, Math.min(colW * 0.96, 445), stampH);
    }
  });

  const link = document.createElement('a');
  const slug = h.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  link.download = `research-wrapped-${slug}-${h.year}-passport.png`;
  link.href = canvas.toDataURL('image/png');
  link.click();
}

function exportCurrentPageAsPng() {
  if (!state.story) return;
  const card = state.story.cards[state.currentCardIndex];
  if (!card) return;

  trackUsageEvent('save_png', {
    meta: { pageKind: card.kind, pageNumber: state.currentCardIndex + 1 },
  });

  const canvas = document.createElement('canvas');
  canvas.width = 1080;
  canvas.height = 1460;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  if (card.kind === 'recap' || card.layout === 'recap_grid') {
    exportBackCoverAsPng(canvas, ctx, state.story);
    return;
  }

  // Pick editorial print paper tone matching current page
  const themes = {
    year_overview: { bg: '#f6f2e8', ink: '#141413', accent: '#d9381e', muted: '#5c5851' },
    research_passport: { bg: '#0a1420', ink: '#faf6ed', accent: '#f5cb6e', muted: '#93b4d4' },
    unexpected_connection: { bg: '#0b3a2c', ink: '#f6f2e8', accent: '#a7f3d0', muted: '#cce7dc' },
    secret_superfan: { bg: '#faf6ee', ink: '#141413', accent: '#d9381e', muted: '#5a554c' },
    linguistic_dna: { bg: '#0e0f12', ink: '#ffffff', accent: '#d9ff40', muted: '#a8acb4' },
    reunion: { bg: '#f2e9d8', ink: '#5e1324', accent: '#a97822', muted: '#6b3642' },
    new_collaboration: { bg: '#f2e9d8', ink: '#5e1324', accent: '#a97822', muted: '#6b3642' },
    unexpected_room: { bg: '#edf1f5', ink: '#102235', accent: '#c6431d', muted: '#4f6277' },
    on_your_desk: { bg: '#f6f7fa', ink: '#16243d', accent: '#c9361c', muted: '#526079' },
    standing_on_shoulders: { bg: '#f7f5ee', ink: '#153238', accent: '#d9381e', muted: '#52676b' },
    research_games: { bg: '#f6f2e8', ink: '#141413', accent: '#d9381e', muted: '#57534a' },
    recap: { bg: '#141517', ink: '#faf6ed', accent: '#e4bf74', muted: '#b2aba0' },
  };
  const t = themes[card.kind] || { bg: '#0d213a', ink: '#f6f2e8', accent: '#e4bf74', muted: '#b7c8dd' };

  ctx.fillStyle = t.bg;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Subtle printed inset frame
  ctx.strokeStyle = t.muted;
  ctx.globalAlpha = 0.35;
  ctx.lineWidth = 2;
  ctx.strokeRect(42, 42, canvas.width - 84, canvas.height - 84);
  ctx.globalAlpha = 1;

  // Masthead / Folio Header
  ctx.fillStyle = t.accent;
  ctx.font = '700 24px "JetBrains Mono", monospace';
  ctx.fillText(`RESEARCH WRAPPED · ${state.story.yearLabel.toUpperCase()}`, 82, 108);

  ctx.fillStyle = t.muted;
  ctx.font = '600 22px "JetBrains Mono", monospace';
  ctx.textAlign = 'right';
  ctx.fillText(`PAGE ${padTwo(card.index + 1)} / ${padTwo(state.story.cards.length)}`, canvas.width - 82, 108);
  ctx.textAlign = 'left';

  ctx.strokeStyle = t.ink;
  ctx.globalAlpha = 0.25;
  ctx.beginPath();
  ctx.moveTo(82, 134);
  ctx.lineTo(canvas.width - 82, 134);
  ctx.stroke();
  ctx.globalAlpha = 1;

  // Researcher Name & Section Eyebrow
  ctx.fillStyle = t.muted;
  ctx.font = '600 24px "Space Grotesk", sans-serif';
  ctx.fillText(String(card.eyebrow || '').toUpperCase(), 82, 196);

  // Main Headline
  ctx.fillStyle = t.ink;
  ctx.font = '400 72px "Instrument Serif", Georgia, serif';
  const headlineLines = wrapCanvasLines(ctx, card.headline, canvas.width - 164).slice(0, 5);
  let y = 286;
  for (const line of headlineLines) {
    ctx.fillText(line, 82, y);
    y += 82;
  }

  // Embed live MapLibre globe canvas if exporting Page 2!
  if (card.kind === 'research_passport' && activeMapLibre) {
    try {
      const mapCanvas = activeMapLibre.getCanvas();
      const boxY = y + 24;
      const boxH = 560;
      const boxW = canvas.width - 164;
      ctx.drawImage(mapCanvas, 82, boxY, boxW, boxH);
      ctx.strokeStyle = t.accent;
      ctx.lineWidth = 2;
      ctx.strokeRect(82, boxY, boxW, boxH);
      y = boxY + boxH + 54;
    } catch {
      y += 28;
    }
  } else if (card.kind === 'research_games' && card.visualData?.games?.mini) {
    const games = card.visualData.games;
    const m = games.mini;
    const session = getOrInitGamesSession(state.story.id, games);
    const boxY = y + 20;
    const boxW = canvas.width - 164;
    const boxH = 440;
    ctx.fillStyle = '#fbfaf5';
    ctx.fillRect(82, boxY, boxW, boxH);
    ctx.strokeStyle = '#141413';
    ctx.lineWidth = 3;
    ctx.strokeRect(82, boxY, boxW, boxH);

    ctx.fillStyle = '#141413';
    ctx.font = '700 22px "JetBrains Mono", monospace';
    const statusStr =
      session.mini?.status === 'won'
        ? `SOLVED IN ${formatMiniTimer(session.mini.elapsedSec)}`
        : `${m.personalCount} PERSONAL CLUES ★ · ${String(m.domainLabel || 'RESEARCH').toUpperCase()}`;
    ctx.fillText(`THE SUNDAY MINI (5×5) · ${statusStr}`, 114, boxY + 56);

    // Draw 5x5 Mini board pattern
    const cell = 58;
    const gx = 122;
    const gy = boxY + 94;
    for (let r = 0; r < 5; r++) {
      for (let c = 0; c < 5; c++) {
        const ch = m.grid[r]?.[c] || '#';
        const cx = gx + c * cell;
        const cy = gy + r * cell;
        if (ch === '#') {
          ctx.fillStyle = '#141413';
          ctx.fillRect(cx, cy, cell, cell);
        } else {
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(cx, cy, cell, cell);
          ctx.strokeStyle = '#141413';
          ctx.lineWidth = 2;
          ctx.strokeRect(cx, cy, cell, cell);
          const num = m.numbers?.[r]?.[c] || 0;
          if (num) {
            ctx.fillStyle = '#6c6860';
            ctx.font = '700 13px "JetBrains Mono", monospace';
            ctx.fillText(String(num), cx + 5, cy + 16);
          }
        }
      }
    }

    // Preview personal clues on the right
    const personalList = [...(m.across || []), ...(m.down || [])].filter((cl) => cl.isPersonal).slice(0, 4);
    let cyTxt = boxY + 114;
    ctx.fillStyle = '#d9381e';
    ctx.font = '700 18px "JetBrains Mono", monospace';
    ctx.fillText('★ PERSONAL ARCHIVE CLUES', 450, cyTxt);
    cyTxt += 36;
    for (const cl of personalList) {
      ctx.fillStyle = '#141413';
      ctx.font = '700 20px "Space Grotesk", sans-serif';
      const label = `${cl.number}${cl.direction === 'across' ? 'A' : 'D'} · ${truncateText(cl.clue, 44)}`;
      const lines = wrapCanvasLines(ctx, label, boxW - 404).slice(0, 2);
      for (const ln of lines) {
        ctx.fillText(ln, 450, cyTxt);
        cyTxt += 26;
      }
      cyTxt += 14;
    }
    y = boxY + boxH + 54;
  } else {
    y += 30;
  }

  // Deck Copy
  ctx.fillStyle = t.muted;
  ctx.font = '400 34px "Newsreader", Georgia, serif';
  const deckLines = wrapCanvasLines(ctx, card.conciseBody, canvas.width - 164).slice(0, 5);
  for (const line of deckLines) {
    ctx.fillText(line, 82, y);
    y += 48;
  }

  // Footer Colophon
  ctx.strokeStyle = t.ink;
  ctx.globalAlpha = 0.25;
  ctx.beginPath();
  ctx.moveTo(82, canvas.height - 134);
  ctx.lineTo(canvas.width - 82, canvas.height - 134);
  ctx.stroke();
  ctx.globalAlpha = 1;

  ctx.fillStyle = t.ink;
  ctx.font = 'italic 400 34px "Instrument Serif", Georgia, serif';
  ctx.fillText(state.story.researcher.name, 82, canvas.height - 82);

  ctx.fillStyle = t.accent;
  ctx.font = '700 20px "JetBrains Mono", monospace';
  ctx.textAlign = 'right';
  ctx.fillText('ANNUAL RESEARCH EDITION', canvas.width - 82, canvas.height - 84);

  const link = document.createElement('a');
  const slug = state.story.researcher.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  link.download = `research-wrapped-${slug}-p${padTwo(card.index + 1)}.png`;
  link.href = canvas.toDataURL('image/png');
  link.click();
}

// ============================================================================
// LANDING, PERSISTENT RESEARCHER SEARCH, DEBUG NEWSSTAND & MINIMAL LOADING
// ============================================================================
const STAGE_PROGRESS_COPY = {
  queued: { status: 'Starting…', floor: 6, ceiling: 16 },
  resolving_profile: { status: 'Finding researcher profile…', floor: 12, ceiling: 24 },
  finding_papers: { status: 'Gathering publications…', floor: 18, ceiling: 44 },
  tracing_citations: { status: 'Tracing 2026 citations…', floor: 46, ceiling: 76 },
  looking_for_connections: { status: 'Mapping affiliations & venues…', floor: 77, ceiling: 91 },
  building_story: { status: 'Building your 2026 journal…', floor: 92, ceiling: 98 },
  done: { status: 'Ready.', floor: 100, ceiling: 100 },
};

const pressProgressState = {
  displayPct: 4,
  targetPct: 12,
  ceilingPct: 22,
  stage: 'queued',
};

function renderProgressMeterPct(pct, { complete = false, halted = false } = {}) {
  const clamped = Math.max(2, Math.min(100, Math.round(pct)));
  if (els.progressPercent) els.progressPercent.textContent = `${clamped}%`;
  if (els.progressBarTrack) els.progressBarTrack.setAttribute('aria-valuenow', String(clamped));
  if (els.progressBarFill) {
    els.progressBarFill.style.width = `${clamped}%`;
    els.progressBarFill.classList.toggle('is-complete', complete);
    els.progressBarFill.classList.toggle('is-halted', halted);
  }
}

function startProgressEngine(researcherName = '') {
  stopProgressAnimations();
  pressProgressState.displayPct = 4;
  pressProgressState.targetPct = 12;
  pressProgressState.ceilingPct = 24;
  pressProgressState.stage = 'queued';

  if (els.progressEyebrow) {
    els.progressEyebrow.textContent = researcherName
      ? `${researcherName} · ${FIXED_EDITION_YEAR}`
      : `${FIXED_EDITION_YEAR} Edition`;
  }
  if (els.progressLiveFootnote) {
    els.progressLiveFootnote.textContent = STAGE_PROGRESS_COPY.finding_papers.status;
  }

  renderProgressMeterPct(4);

  activeProgressTickTimer = setInterval(() => {
    const { displayPct, targetPct, ceilingPct } = pressProgressState;
    if (displayPct < targetPct) {
      const step = Math.max(0.45, (targetPct - displayPct) * 0.16);
      pressProgressState.displayPct = Math.min(targetPct, displayPct + step);
    } else if (displayPct < ceilingPct) {
      const creep = Math.max(0.08, (ceilingPct - displayPct) * 0.018);
      pressProgressState.displayPct = Math.min(ceilingPct, displayPct + creep);
    }
    renderProgressMeterPct(pressProgressState.displayPct);
  }, 120);
}

function detectDebugMode() {
  const path = window.location.pathname.replace(/\/+$/, '') || '/';
  const params = new URLSearchParams(window.location.search);
  return path === '/debug' || path === '/newsstand' || params.get('debug') === '1';
}

function getSharedIssueIdFromLocation() {
  const pathMatch = window.location.pathname.match(/^\/issue\/([^/?#]+)\/?$/);
  if (pathMatch) {
    try {
      return decodeURIComponent(pathMatch[1]);
    } catch {
      return pathMatch[1];
    }
  }
  const hashMatch = window.location.hash.match(/story=([^&]+)/);
  if (hashMatch) {
    try {
      return decodeURIComponent(hashMatch[1]);
    } catch {
      return hashMatch[1];
    }
  }
  return null;
}

function exitStoryToLanding() {
  const dest = state.returnPath || (state.isDebugMode ? '/debug' : '/');
  window.history.replaceState(null, '', dest);
  document.title = 'Research Wrapped — 2026';
  showScreen('landing');
  if (state.isDebugMode) {
    fetch('/api/debug/newsstand')
      .then((res) => (res.ok ? res.json() : null))
      .then((dbgData) => {
        if (dbgData && Array.isArray(dbgData.showcaseStories)) {
          renderNewsstandShowcase(dbgData.showcaseStories, dbgData.stats || null);
        }
      })
      .catch(() => {});
  }
}

function syncYearBadge() {
  state.selectedYear = FIXED_EDITION_YEAR;
}

function buildCandidateMetaLabel(cand) {
  if (!cand) return '';
  const parts = [];
  const affil = Array.isArray(cand.affiliations) && cand.affiliations[0] ? cand.affiliations[0] : '';
  const primaryField = Array.isArray(cand.fields) && cand.fields[0] ? cand.fields[0] : '';
  const topVenues = Array.isArray(cand.topVenues) ? cand.topVenues.slice(0, 2) : [];

  if (affil) parts.push(affil);
  if (primaryField && !affil.toLowerCase().includes(primaryField.toLowerCase())) {
    parts.push(primaryField);
  }
  if (!affil && topVenues.length > 0) {
    parts.push(topVenues.join(', '));
  }
  if (typeof cand.paperCount === 'number' && cand.paperCount > 0) {
    parts.push(`${cand.paperCount.toLocaleString()} ${cand.paperCount === 1 ? 'paper' : 'papers'}`);
  }
  if (parts.length < 2 && typeof cand.citationCount === 'number' && cand.citationCount > 0) {
    parts.push(`${cand.citationCount.toLocaleString()} cites`);
  }
  if (parts.length < 2 && typeof cand.hIndex === 'number' && cand.hIndex > 0) {
    parts.push(`h-${cand.hIndex}`);
  }
  if (parts.length === 0 && cand.authorId) {
    parts.push(`Semantic Scholar #${cand.authorId}`);
  }
  if (Array.isArray(cand.mergedAuthorIds) && cand.mergedAuthorIds.length > 1) {
    parts.push(`Unified ${cand.mergedAuthorIds.length} S2 profiles`);
  }
  return parts.join(' · ');
}

function selectCandidateIntoComposer(cand, { focusPrint = true } = {}) {
  const metaLabel = buildCandidateMetaLabel(cand);
  state.selectedCandidate = {
    authorId: cand.authorId,
    mergedAuthorIds: Array.isArray(cand.mergedAuthorIds) ? cand.mergedAuthorIds : [cand.authorId],
    mergedProfiles: Array.isArray(cand.mergedProfiles) ? cand.mergedProfiles : null,
    name: cand.name,
    url: cand.url,
    affiliations: cand.affiliations || [],
    fields: cand.fields || [],
    topVenues: cand.topVenues || [],
    paperCount: cand.paperCount,
    citationCount: cand.citationCount,
    hIndex: cand.hIndex,
    metaLabel,
  };

  // Store clean human-readable text in the input (never an opaque Semantic Scholar link)
  els.scholarUrlInput.value = metaLabel ? `${cand.name} — ${metaLabel}` : cand.name;
  if (els.selectedPillName) els.selectedPillName.textContent = cand.name;
  if (els.selectedPillMeta) els.selectedPillMeta.textContent = metaLabel || 'Selected profile';
  if (els.selectedResearcherPill) els.selectedResearcherPill.hidden = false;
  if (els.composerInputWrap) els.composerInputWrap.classList.add('has-selection');
  if (els.inlineAuthorDropdown) els.inlineAuthorDropdown.hidden = true;
  els.landingError.hidden = true;

  if (focusPrint && els.submitProfileBtn) {
    els.submitProfileBtn.focus();
  }
}

function clearSelectedCandidate({ focusInput = false, keepQuery = '' } = {}) {
  state.selectedCandidate = null;
  if (els.selectedResearcherPill) els.selectedResearcherPill.hidden = true;
  if (els.composerInputWrap) els.composerInputWrap.classList.remove('has-selection');
  if (keepQuery !== null) {
    els.scholarUrlInput.value = keepQuery;
  }
  if (focusInput) {
    els.scholarUrlInput.focus();
    if (keepQuery) {
      els.scholarUrlInput.select();
    }
  }
}

function setSubmitButtonBusy(busy, label = 'Print My Issue →') {
  if (!els.submitProfileBtn) return;
  els.submitProfileBtn.disabled = busy;
  els.submitProfileBtn.classList.toggle('is-busy', busy);
  els.submitProfileBtn.textContent = busy ? label : 'Print My Issue →';
}

const NEWSSTAND_HOUSE_PALETTES = [
  { accent: '#b8321c', tint: '#fdf1ee' },
  { accent: '#0d4a38', tint: '#edf5f2' },
  { accent: '#112d4e', tint: '#eef2f7' },
  { accent: '#63172b', tint: '#f8eff2' },
  { accent: '#8c6018', tint: '#faf5e8' },
  { accent: '#274654', tint: '#eef3f5' },
  { accent: '#4f274a', tint: '#f5eff4' },
  { accent: '#984621', tint: '#faf1ec' },
];

const NEWSSTAND_COVER_THEMES = ['cream', 'emerald', 'prussian', 'oxblood', 'linen', 'slate'];

const KNOWN_INSTITUTION_MONOGRAMS = {
  'hebrew university of jerusalem': 'HUJI',
  'allen institute for ai': 'AI2',
  'technion — israel institute of technology': 'TEC',
  'bar-ilan university': 'BIU',
  'tel aviv university': 'TAU',
  'weizmann institute of science': 'WIS',
  'ben-gurion university': 'BGU',
  'university of haifa': 'UH',
  'reichman university': 'RU',
  'university of washington': 'UW',
  'stanford university': 'SU',
  mit: 'MIT',
  'carnegie mellon university': 'CMU',
  'uc berkeley': 'UCB',
  ucla: 'UCLA',
  'uc san diego': 'UCSD',
  'uc san francisco': 'UCSF',
  'ut austin': 'UTA',
  'university of cambridge': 'CAM',
  'university of oxford': 'OXF',
  'harvard university': 'HU',
  'princeton university': 'PU',
  'cornell university': 'CU',
  'columbia university': 'COL',
  'new york university': 'NYU',
  'university of pennsylvania': 'PENN',
  'university of chicago': 'UCHI',
  'northwestern university': 'NU',
  'university of michigan': 'UM',
  'university of toronto': 'UTOR',
  'eth zurich': 'ETH',
  epfl: 'EPFL',
  'university of edinburgh': 'EDIN',
  'university college london': 'UCL',
  'imperial college london': 'ICL',
  'technical university of munich': 'TUM',
  'tsinghua university': 'THU',
  'peking university': 'PKU',
  'national university of singapore': 'NUS',
  'university of tokyo': 'UTOK',
  'google deepmind': 'GDM',
  google: 'GOOG',
  meta: 'META',
  microsoft: 'MSFT',
  nvidia: 'NVDA',
  openai: 'OAI',
  anthropic: 'ANT',
  amazon: 'AMZN',
  apple: 'AAPL',
  'ibm research': 'IBM',
  'hugging face': 'HF',
};

const newsstandState = {
  allStories: [],
  qaFixture: null,
  stats: null,
  groupBy: 'institution',
  viewMode: 'covers',
  sortBy: 'recent',
  filterQuery: '',
  focusedShelfKey: null,
  expandedJointShelves: new Set(),
  collapsedShelves: new Set(),
  previewedSpineId: null,
  lastShelfCols: 0,
  controlsBound: false,
  resizeBound: false,
};

function newsstandHash(str) {
  let h = 2166136261;
  const s = String(str || '');
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h >>> 0);
}

function normalizeNewsstandInstKey(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/^the\s+/, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function getInstitutionMonogram(label) {
  const lower = String(label || '').trim().toLowerCase();
  if (KNOWN_INSTITUTION_MONOGRAMS[lower]) return KNOWN_INSTITUTION_MONOGRAMS[lower];
  const stopWords = new Set(['of', 'the', 'for', 'in', 'at', 'and', 'de', 'la', 'di', 'von', 'und']);
  const words = String(label || '')
    .replace(/[—–-]/g, ' ')
    .split(/\s+/)
    .filter((w) => w && !stopWords.has(w.toLowerCase()));
  if (words.length === 0) return 'RW';
  if (words.length === 1) return words[0].slice(0, 3).toUpperCase();
  return words
    .slice(0, 3)
    .map((w) => w[0])
    .join('')
    .toUpperCase();
}

function getShelfHouseStyle(key, label, customMonogram = null) {
  if (key === 'special::visiting') {
    return { accent: '#8c6018', tint: '#faf5e8', monogram: '✦' };
  }
  if (key === 'special::independent') {
    return { accent: '#43413d', tint: '#f1eee7', monogram: 'IND' };
  }
  const palette = NEWSSTAND_HOUSE_PALETTES[newsstandHash(label) % NEWSSTAND_HOUSE_PALETTES.length];
  return {
    accent: palette.accent,
    tint: palette.tint,
    monogram: customMonogram || getInstitutionMonogram(label),
  };
}

function formatCompactNewsstandNumber(val) {
  if (typeof val !== 'number' || !Number.isFinite(val)) return null;
  if (val >= 1000000) return `${(val / 1000000).toFixed(1).replace(/\.0$/, '')}M`;
  if (val >= 1000) return `${(val / 1000).toFixed(1).replace(/\.0$/, '')}k`;
  return String(Math.round(val));
}

function formatNewsstandDateShort(iso) {
  if (!iso) return '';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '';
  const diffMs = Date.now() - ts;
  const diffHours = diffMs / (1000 * 60 * 60);
  if (diffHours < 1 && diffHours >= 0) return 'just now';
  if (diffHours < 24 && diffHours >= 0) return `${Math.floor(diffHours)}h ago`;
  if (diffHours < 48 && diffHours >= 0) return 'yesterday';
  if (diffHours < 24 * 7 && diffHours >= 0) return `${Math.floor(diffHours / 24)}d ago`;
  try {
    return new Date(ts).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  } catch {
    return String(iso).slice(0, 10);
  }
}

function isNewsstandStoryFresh(iso) {
  if (!iso) return false;
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return false;
  const diffHours = (Date.now() - ts) / (1000 * 60 * 60);
  return diffHours >= 0 && diffHours <= 48;
}

function getShelfColsForViewport() {
  const w = window.innerWidth || 1200;
  if (w >= 1040) return 5;
  if (w >= 800) return 4;
  if (w >= 540) return 3;
  return 2;
}

function classifyDisciplineShelf(item) {
  const text = `${item.primaryField || ''} ${(item.interests || []).join(' ')}`.toLowerCase();
  if (
    /\b(natural language|nlp|linguistics|computational linguistics|semantics|syntactic|speech|dialogue|translation)\b/.test(
      text
    )
  ) {
    return { key: 'field::nlp', title: 'Language & Linguistics', monogram: 'NLP' };
  }
  if (
    /\b(neuroscience|biology|medicine|clinical|cancer|genomics|transcriptomics|genetics|biochemistry|health|medical)\b/.test(
      text
    )
  ) {
    return { key: 'field::life', title: 'Life Sciences & Medicine', monogram: 'BIO' };
  }
  if (
    /\b(machine learning|artificial intelligence|deep learning|robotics|computer vision|reinforcement learning|information retrieval|privacy)\b/.test(
      text
    )
  ) {
    return { key: 'field::ai', title: 'AI & Machine Learning', monogram: 'AI' };
  }
  if (
    /\b(mathematics|economics|game theory|blockchain|cryptocurrenc|cryptography|algorithm|logic|statistics|theory)\b/.test(
      text
    )
  ) {
    return { key: 'field::theory', title: 'Mathematics, Theory & Economics', monogram: 'MTH' };
  }
  if (/\b(physics|quantum|chemistry|astronomy|materials|environmental|energy)\b/.test(text)) {
    return { key: 'field::physical', title: 'Physical Sciences & Quantum', monogram: 'PHY' };
  }
  if (/\b(cognition|consciousness|psychology|philosophy|education|sociology|social science|policy|law)\b/.test(text)) {
    return { key: 'field::mind', title: 'Mind, Society & Humanities', monogram: 'HUM' };
  }
  return { key: 'field::general', title: 'Computer Science & Interdisciplinary', monogram: 'CS' };
}

function sortNewsstandItems(items, sortBy) {
  const list = [...items];
  if (sortBy === 'name') {
    list.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  } else if (sortBy === 'citations') {
    list.sort(
      (a, b) =>
        (b.citationLinks ?? -1) - (a.citationLinks ?? -1) ||
        (b.countriesCount ?? -1) - (a.countriesCount ?? -1) ||
        String(b.createdAt || '').localeCompare(String(a.createdAt || ''))
    );
  } else if (sortBy === 'countries') {
    list.sort(
      (a, b) =>
        (b.countriesCount ?? -1) - (a.countriesCount ?? -1) ||
        (b.citationLinks ?? -1) - (a.citationLinks ?? -1) ||
        String(b.createdAt || '').localeCompare(String(a.createdAt || ''))
    );
  } else if (sortBy === 'pages') {
    list.sort(
      (a, b) =>
        (b.cardCount || 0) - (a.cardCount || 0) ||
        String(b.createdAt || '').localeCompare(String(a.createdAt || ''))
    );
  } else {
    list.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  }
  return list;
}

function filterNewsstandStories(stories, rawQuery) {
  const q = String(rawQuery || '').trim().toLowerCase();
  if (!q) return stories;
  const tokens = q.split(/\s+/).filter(Boolean);
  return stories.filter((item) => {
    const haystack = [
      item.name,
      item.affiliation,
      ...(item.affiliations || []),
      item.primaryInstitution,
      ...(item.institutions || []),
      item.primaryField,
      ...(item.interests || []),
      item.coverHeadline,
      String(item.year || ''),
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    return tokens.every((tok) => haystack.includes(tok));
  });
}

function buildNewsstandShelves(filteredStories) {
  const groupBy = newsstandState.groupBy;
  const sortBy = newsstandState.sortBy;

  if (groupBy === 'institution') {
    const primaryMap = new Map();
    const jointMap = new Map();
    const unaffiliated = [];

    for (const item of filteredStories) {
      const primary = item.primaryInstitution || null;
      const allInsts = Array.isArray(item.institutions) && item.institutions.length > 0
        ? item.institutions
        : primary
          ? [primary]
          : [];

      if (!primary) {
        unaffiliated.push(item);
      } else {
        const pKey = normalizeNewsstandInstKey(primary);
        if (!primaryMap.has(pKey)) {
          primaryMap.set(pKey, { label: primary, items: [] });
        }
        primaryMap.get(pKey).items.push(item);
      }

      const pKeyNorm = primary ? normalizeNewsstandInstKey(primary) : null;
      for (const inst of allInsts) {
        const k = normalizeNewsstandInstKey(inst);
        if (!k || k === pKeyNorm) continue;
        if (!jointMap.has(k)) {
          jointMap.set(k, { label: inst, items: [] });
        }
        jointMap.get(k).items.push(item);
      }
    }

    const fullPrimaryCounts = new Map();
    for (const item of newsstandState.allStories) {
      if (!item.primaryInstitution) continue;
      const pk = normalizeNewsstandInstKey(item.primaryInstitution);
      fullPrimaryCounts.set(pk, (fullPrimaryCounts.get(pk) || 0) + 1);
    }

    const dedicated = [];
    const visiting = [];
    const visitingInstNames = new Set();
    const isFiltering = Boolean(String(newsstandState.filterQuery || '').trim());

    for (const [k, entry] of primaryMap.entries()) {
      const jointEntry = jointMap.get(k);
      const jointItems = jointEntry ? sortNewsstandItems(jointEntry.items, sortBy) : [];
      const isDedicatedHouse =
        entry.items.length >= 2 ||
        (fullPrimaryCounts.get(k) || 0) >= 2 ||
        (isFiltering && primaryMap.size <= 4);
      if (isDedicatedHouse) {
        const sortedPrimary = sortNewsstandItems(entry.items, sortBy);
        const latestAt = sortedPrimary.reduce(
          (best, it) => (String(it.createdAt || '') > best ? String(it.createdAt || '') : best),
          ''
        );
        dedicated.push({
          key: `inst::${k}`,
          title: entry.label,
          kind: 'institution',
          items: sortedPrimary,
          jointItems,
          latestAt,
          showInstitutionOnCover: false,
        });
      } else {
        visitingInstNames.add(entry.label);
        visiting.push(...entry.items);
      }
    }

    dedicated.sort(
      (a, b) =>
        b.items.length - a.items.length ||
        b.jointItems.length - a.jointItems.length ||
        b.latestAt.localeCompare(a.latestAt) ||
        a.title.localeCompare(b.title)
    );

    const shelves = [...dedicated];
    if (visiting.length > 0) {
      shelves.push({
        key: 'special::visiting',
        title: 'Visiting Desks & Solo Houses',
        subtitleNote: `${visitingInstNames.size} ${visitingInstNames.size === 1 ? 'institution' : 'institutions'}`,
        kind: 'visiting',
        items: sortNewsstandItems(visiting, sortBy),
        jointItems: [],
        showInstitutionOnCover: true,
      });
    }
    if (unaffiliated.length > 0) {
      shelves.push({
        key: 'special::independent',
        title: 'Independent & Unlisted',
        subtitleNote: 'No profile affiliation listed',
        kind: 'independent',
        items: sortNewsstandItems(unaffiliated, sortBy),
        jointItems: [],
        showInstitutionOnCover: true,
      });
    }
    return shelves;
  }

  if (groupBy === 'field') {
    const map = new Map();
    for (const item of filteredStories) {
      const bucket = classifyDisciplineShelf(item);
      if (!map.has(bucket.key)) {
        map.set(bucket.key, {
          key: bucket.key,
          title: bucket.title,
          monogram: bucket.monogram,
          kind: 'field',
          items: [],
          jointItems: [],
          showInstitutionOnCover: true,
        });
      }
      map.get(bucket.key).items.push(item);
    }
    const shelves = [...map.values()].map((s) => ({
      ...s,
      items: sortNewsstandItems(s.items, sortBy),
    }));
    shelves.sort((a, b) => b.items.length - a.items.length || a.title.localeCompare(b.title));
    return shelves;
  }

  if (groupBy === 'recent') {
    const now = Date.now();
    const buckets = [
      { key: 'time::24h', title: 'Fresh Off the Press · Last 24 Hours', monogram: '24H', items: [] },
      { key: 'time::7d', title: 'This Week · Last 7 Days', monogram: '7D', items: [] },
      { key: 'time::30d', title: 'This Month · Last 30 Days', monogram: '30D', items: [] },
      { key: 'time::older', title: 'Earlier Archive', monogram: 'ARC', items: [] },
    ];
    for (const item of filteredStories) {
      const ts = Date.parse(item.createdAt || '');
      const ageHours = Number.isFinite(ts) ? (now - ts) / (1000 * 60 * 60) : Infinity;
      if (ageHours <= 24) buckets[0].items.push(item);
      else if (ageHours <= 24 * 7) buckets[1].items.push(item);
      else if (ageHours <= 24 * 30) buckets[2].items.push(item);
      else buckets[3].items.push(item);
    }
    return buckets
      .filter((b) => b.items.length > 0)
      .map((b) => ({
        ...b,
        kind: 'recent',
        items: sortNewsstandItems(b.items, sortBy),
        jointItems: [],
        showInstitutionOnCover: true,
      }));
  }

  // 'reach' mode
  const reachBuckets = [
    { key: 'reach::global', title: 'Global Icons · 80+ Countries', monogram: '80+', items: [] },
    { key: 'reach::intl', title: 'International Voices · 40–79 Countries', monogram: '40+', items: [] },
    { key: 'reach::rising', title: 'Focused & Rising Desks · 1–39 Countries', monogram: '1–39', items: [] },
    { key: 'reach::unmapped', title: 'Fresh Prints & Unmapped Reach', monogram: 'NEW', items: [] },
  ];
  for (const item of filteredStories) {
    const c = item.countriesCount;
    if (typeof c === 'number' && c >= 80) reachBuckets[0].items.push(item);
    else if (typeof c === 'number' && c >= 40) reachBuckets[1].items.push(item);
    else if (typeof c === 'number' && c >= 1) reachBuckets[2].items.push(item);
    else reachBuckets[3].items.push(item);
  }
  return reachBuckets
    .filter((b) => b.items.length > 0)
    .map((b) => ({
      ...b,
      kind: 'reach',
      items: sortNewsstandItems(b.items, sortBy),
      jointItems: [],
      showInstitutionOnCover: true,
    }));
}

async function openNewsstandIssueById(storyId, triggerEl = null) {
  if (!storyId) return;
  if (triggerEl) triggerEl.classList.add('is-loading');
  try {
    const res = await fetch(`/api/stories/${encodeURIComponent(storyId)}`);
    if (!res.ok) return;
    const story = await res.json();
    openStoryViewer(story);
  } catch {
    // ignore
  } finally {
    if (triggerEl) triggerEl.classList.remove('is-loading');
  }
}

function pickDistinctCoverTheme(item, prevTheme = null) {
  const seed = item.id || item.storyId || item.name || 'issue';
  let idx = newsstandHash(seed) % NEWSSTAND_COVER_THEMES.length;
  let theme = NEWSSTAND_COVER_THEMES[idx];
  if (prevTheme && theme === prevTheme) {
    idx = (idx + 1) % NEWSSTAND_COVER_THEMES.length;
    theme = NEWSSTAND_COVER_THEMES[idx];
  }
  return theme;
}

function buildMiniCoverCard(
  item,
  { showInstitutionOnCover = true, isJoint = false, slotIndex = 0, theme = null } = {}
) {
  const issueId = item.id || item.storyId;
  const issueName = item.name || item.researcherName || 'Researcher';
  const resolvedTheme = theme || pickDistinctCoverTheme(item);
  const tilts = [-0.55, 0.42, -0.25, 0.5, -0.35, 0.22];
  const tiltDeg = tilts[(newsstandHash(issueName) + slotIndex) % tilts.length];
  const pageCount = Number(item.cardCount || 8);
  const pageStackPx = Math.max(2, Math.min(6, Math.round(pageCount / 3)));

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = `mini-cover-card${isJoint ? ' is-joint-cover' : ''}`;
  btn.setAttribute('data-cover-theme', resolvedTheme);
  btn.setAttribute('data-story-id', issueId);
  btn.style.setProperty('--cover-tilt', `${tiltDeg}deg`);
  btn.style.setProperty('--page-stack', `${pageStackPx}px`);

  const fresh = isNewsstandStoryFresh(item.createdAt);
  const editionYearShort = item.year ? `'${String(item.year).slice(-2)}` : "'26";
  const kickerText = item.primaryField || `${item.yearLabel || item.year || '2026'} EDITION`;

  // Contextual subtitle: on a dedicated institution shelf, show joint affiliation or editorial cover tease
  // instead of repeating the shelf's own institution or duplicating the numeric stats line.
  let subLine = '';
  if (isJoint && item.primaryInstitution) {
    subLine = `Primary · ${item.primaryInstitution}`;
  } else if (showInstitutionOnCover) {
    if (Array.isArray(item.institutions) && item.institutions.length > 0) {
      subLine = item.institutions.slice(0, 2).join(' · ');
    } else {
      subLine = item.affiliation || 'Independent Researcher';
    }
  } else if (Array.isArray(item.institutions) && item.institutions.length > 1) {
    subLine = `Also · ${item.institutions.slice(1).join(' · ')}`;
  } else if (item.coverHeadline && !/Research Unwrapped|Research Rewind/i.test(item.coverHeadline)) {
    subLine = item.coverHeadline;
  } else if (item.coverStat && item.coverStat.value && !/Research Unwrapped|Research Rewind/i.test(item.coverStat.label || '')) {
    subLine = `${item.coverStat.value}${item.coverStat.label ? ` · ${item.coverStat.label}` : ''}`;
  } else {
    subLine = item.affiliation || 'Annual Research Profile';
  }

  const statBits = [];
  if (typeof item.countriesCount === 'number' && item.countriesCount > 0) {
    statBits.push(`${item.countriesCount} countries`);
  }
  const compactCites = formatCompactNewsstandNumber(item.citationLinks);
  if (compactCites && item.citationLinks > 0) {
    statBits.push(`${compactCites} cites`);
  } else if (typeof item.newPublications === 'number' && item.newPublications > 0) {
    statBits.push(`${item.newPublications} new`);
  }
  const teaseLine = statBits.join(' · ') || formatNewsstandDateShort(item.createdAt);

  const statusDotClass = item.hasWarnings
    ? 'is-warn'
    : item.llmStatus === 'validated'
      ? 'is-llm'
      : 'is-deterministic';
  const statusTooltip = [
    item.llmStatus === 'validated' ? 'Live LLM copy' : 'Deterministic copy',
    item.hasWarnings ? 'Partial coverage warning' : null,
    item.printCount > 1 ? `Printed ${item.printCount}×` : null,
    item.createdAt ? `Printed ${formatNewsstandDateShort(item.createdAt)}` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  const isLongName = issueName.length > 18;
  btn.title = `${issueName}${item.affiliation ? ` — ${item.affiliation}` : ''} (${statusTooltip})`;

  btn.innerHTML = `
    ${isJoint ? '<span class="mini-cover-joint-ribbon">JOINT</span>' : ''}
    <div class="mini-cover-masthead">
      <span>RESEARCH WRAPPED</span>
      <span>${fresh ? '<span class="mini-cover-new-tag">NEW</span> ' : ''}${escapeHtml(editionYearShort)}</span>
    </div>
    <div class="mini-cover-body">
      <div class="mini-cover-edition">${escapeHtml(kickerText)}</div>
      <div class="mini-cover-name${isLongName ? ' is-long-name' : ''}">${escapeHtml(issueName)}</div>
      <div class="mini-cover-affil">${escapeHtml(subLine)}</div>
      ${teaseLine ? `<div class="mini-cover-tease">${escapeHtml(teaseLine)}</div>` : ''}
    </div>
    <div class="mini-cover-foot">
      <span>${escapeHtml(pageCount)} PP</span>
      <span class="mini-cover-foot-right">
        <span class="mini-cover-status-dot ${statusDotClass}" title="${escapeHtml(statusTooltip)}"></span>
        <span>OPEN →</span>
      </span>
    </div>
  `;

  btn.addEventListener('click', () => {
    openNewsstandIssueById(issueId, btn);
  });

  const slot = document.createElement('div');
  slot.className = 'shelf-cover-slot';
  slot.appendChild(btn);
  return slot;
}

function renderSpinePreviewTray(item, isJoint = false) {
  if (!els.newsstandSpineTray) return;
  if (newsstandState.viewMode !== 'spines') {
    els.newsstandSpineTray.hidden = true;
    return;
  }
  els.newsstandSpineTray.hidden = false;
  if (!item) {
    els.newsstandSpineTray.innerHTML =
      '<div class="spine-tray-empty">Hover or focus any bound journal spine on the shelves below to inspect its cover details — click to open the issue.</div>';
    return;
  }

  const instDisplay =
    Array.isArray(item.institutions) && item.institutions.length > 0
      ? item.institutions.join(' · ')
      : item.affiliation || 'Independent Researcher';
  const statParts = [`${item.cardCount || 8} pages`];
  if (typeof item.countriesCount === 'number' && item.countriesCount > 0) {
    statParts.push(`${item.countriesCount} countries`);
  }
  const compactCites = formatCompactNewsstandNumber(item.citationLinks);
  if (compactCites && item.citationLinks > 0) {
    statParts.push(`${compactCites} cites`);
  }
  const dateShort = formatNewsstandDateShort(item.createdAt);
  if (dateShort) statParts.push(dateShort);

  els.newsstandSpineTray.innerHTML = `
    <div class="spine-tray-main">
      <div class="spine-tray-kicker">
        ${escapeHtml(item.primaryField || '2026 Edition')}${isJoint ? ' · JOINT APPOINTMENT' : ''}
      </div>
      <div class="spine-tray-title">
        <span class="spine-tray-name">${escapeHtml(item.name || 'Researcher')}</span>
        <span class="spine-tray-affil">${escapeHtml(instDisplay)}</span>
      </div>
      ${
        item.coverHeadline
          ? `<div class="spine-tray-headline">“${escapeHtml(item.coverHeadline)}”</div>`
          : ''
      }
    </div>
    <div class="spine-tray-right">
      <div class="spine-tray-stats">${escapeHtml(statParts.join(' · '))}</div>
      <button type="button" class="editorial-btn editorial-btn-vermilion" id="spine-tray-open-btn">
        Open Issue →
      </button>
    </div>
  `;

  const openBtn = document.getElementById('spine-tray-open-btn');
  if (openBtn) {
    openBtn.addEventListener('click', () => {
      openNewsstandIssueById(item.id, openBtn);
    });
  }
}

function buildSpineBookButton(item, { isJoint = false, theme = null } = {}) {
  const issueId = item.id || item.storyId;
  const issueName = item.name || item.researcherName || 'Researcher';
  const resolvedTheme = theme || pickDistinctCoverTheme(item);
  const pageCount = Number(item.cardCount || 8);
  const spineWidth = Math.max(36, Math.min(50, 32 + Math.round(pageCount * 1.15)));
  const spineHeight = 202 + (newsstandHash(issueName) % 26);

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = `spine-book-btn${isJoint ? ' is-joint-volume' : ''}${
    newsstandState.previewedSpineId === issueId ? ' is-previewed' : ''
  }`;
  btn.setAttribute('data-cover-theme', resolvedTheme);
  btn.setAttribute('data-story-id', issueId);
  btn.style.setProperty('--spine-w', `${spineWidth}px`);
  btn.style.setProperty('--spine-h', `${spineHeight}px`);
  btn.title = `${issueName}${item.affiliation ? ` — ${item.affiliation}` : ''}`;

  const yearShort = item.year ? `'${String(item.year).slice(-2)}` : "'26";
  btn.innerHTML = `
    <span class="spine-top-band">${escapeHtml(yearShort)}</span>
    <span class="spine-title">${escapeHtml(issueName)}</span>
    <span class="spine-foot-band">${escapeHtml(pageCount)}p</span>
  `;

  const previewThis = () => {
    newsstandState.previewedSpineId = issueId;
    document.querySelectorAll('.spine-book-btn.is-previewed').forEach((el) => {
      if (el !== btn) el.classList.remove('is-previewed');
    });
    btn.classList.add('is-previewed');
    renderSpinePreviewTray(item, isJoint);
  };

  btn.addEventListener('mouseenter', previewThis);
  btn.addEventListener('focus', previewThis);
  btn.addEventListener('click', () => {
    openNewsstandIssueById(issueId, btn);
  });

  return btn;
}

function renderNewsstandKpisAndTally(allStories, filteredStories, shelves) {
  const totalCount = allStories.length;
  const shownCount = filteredStories.length;
  const instSet = new Set();
  let totalCitations = 0;
  let peakCountries = 0;
  let recentWeekCount = 0;
  const now = Date.now();

  for (const s of allStories) {
    for (const inst of s.institutions || []) {
      instSet.add(normalizeNewsstandInstKey(inst));
    }
    if (typeof s.citationLinks === 'number' && s.citationLinks > 0) {
      totalCitations += s.citationLinks;
    }
    if (typeof s.countriesCount === 'number' && s.countriesCount > peakCountries) {
      peakCountries = s.countriesCount;
    }
    const ts = Date.parse(s.createdAt || '');
    if (Number.isFinite(ts) && now - ts <= 7 * 24 * 60 * 60 * 1000) {
      recentWeekCount += 1;
    }
  }

  if (els.debugNewsstandTally) {
    const bits = [
      `${totalCount} ${totalCount === 1 ? 'issue' : 'issues'}`,
      `${instSet.size} ${instSet.size === 1 ? 'institution' : 'institutions'}`,
    ];
    if (newsstandState.stats?.totalPrints && newsstandState.stats.totalPrints > totalCount) {
      bits.push(`${newsstandState.stats.totalPrints} total prints`);
    }
    els.debugNewsstandTally.textContent = bits.join(' · ');
  }

  if (!els.newsstandKpiStrip) return;
  const chips = [
    {
      val: shownCount === totalCount ? String(totalCount) : `${shownCount}/${totalCount}`,
      label: shownCount === totalCount ? 'Printed Issues' : 'Matching',
    },
    {
      val: String(instSet.size),
      label: 'Institutions',
    },
    {
      val: String(shelves.length),
      label: shelves.length === 1 ? 'Shelf' : 'Shelves',
    },
  ];
  if (totalCitations > 0) {
    chips.push({
      val: formatCompactNewsstandNumber(totalCitations) || String(totalCitations),
      label: '2026 Cites',
    });
  } else if (peakCountries > 0) {
    chips.push({
      val: String(peakCountries),
      label: 'Peak Countries',
    });
  }
  if (recentWeekCount > 0) {
    chips.push({
      val: String(recentWeekCount),
      label: 'This Week',
    });
  }

  els.newsstandKpiStrip.innerHTML = chips
    .map(
      (c) => `
      <div class="newsstand-kpi-chip">
        <span class="newsstand-kpi-val">${escapeHtml(c.val)}</span>
        <span class="newsstand-kpi-label">${escapeHtml(c.label)}</span>
      </div>
    `
    )
    .join('');
}

function renderNewsstandDirectoryBar(shelves, totalFilteredCount) {
  if (!els.newsstandDirectoryBar) return;
  if (shelves.length <= 1) {
    els.newsstandDirectoryBar.hidden = true;
    els.newsstandDirectoryBar.innerHTML = '';
    return;
  }

  els.newsstandDirectoryBar.hidden = false;
  els.newsstandDirectoryBar.innerHTML = '';

  const allPill = document.createElement('button');
  allPill.type = 'button';
  allPill.className = `directory-pill${!newsstandState.focusedShelfKey ? ' is-active' : ''}`;
  allPill.innerHTML = `
    <span>All Shelves</span>
    <span class="directory-pill-count">${escapeHtml(totalFilteredCount)}</span>
  `;
  allPill.addEventListener('click', () => {
    newsstandState.focusedShelfKey = null;
    renderCurrentNewsstandView();
  });
  els.newsstandDirectoryBar.appendChild(allPill);

  for (const shelf of shelves) {
    const style = getShelfHouseStyle(shelf.key, shelf.title, shelf.monogram);
    const isFocused = newsstandState.focusedShelfKey === shelf.key;
    const pill = document.createElement('button');
    pill.type = 'button';
    pill.className = `directory-pill${isFocused ? ' is-active' : ''}`;
    const countLabel =
      shelf.jointItems && shelf.jointItems.length > 0
        ? `${shelf.items.length}+${shelf.jointItems.length}`
        : String(shelf.items.length);
    const shortTitle = shelf.title
      .replace(/\s+—\s+Israel Institute of Technology$/i, '')
      .replace(/^Visiting Desks & Solo Houses$/i, 'Visiting Houses')
      .replace(/^Independent & Unlisted$/i, 'Independent');

    pill.innerHTML = `
      <span class="directory-pill-dot" style="background: ${escapeHtml(style.accent)}"></span>
      <span>${escapeHtml(shortTitle)}</span>
      <span class="directory-pill-count">${escapeHtml(countLabel)}</span>
    `;
    pill.addEventListener('click', () => {
      newsstandState.focusedShelfKey = isFocused ? null : shelf.key;
      renderCurrentNewsstandView();
    });
    els.newsstandDirectoryBar.appendChild(pill);
  }
}

function renderShelfBayElement(shelf, cols, { isFocusedView = false } = {}) {
  const houseStyle = getShelfHouseStyle(shelf.key, shelf.title, shelf.monogram);
  const jointItems = Array.isArray(shelf.jointItems) ? shelf.jointItems : [];
  const showJoint =
    jointItems.length > 0 &&
    (isFocusedView || newsstandState.expandedJointShelves.has(shelf.key));
  const isCollapsed = !isFocusedView && newsstandState.collapsedShelves.has(shelf.key);

  const displayEntries = [
    ...shelf.items.map((item) => ({ item, isJoint: false })),
    ...(showJoint ? jointItems.map((item) => ({ item, isJoint: true })) : []),
  ];

  // Aggregate shelf metadata line
  const maxCountries = displayEntries.reduce(
    (m, e) => (typeof e.item.countriesCount === 'number' && e.item.countriesCount > m ? e.item.countriesCount : m),
    0
  );
  const shelfCitations = displayEntries.reduce(
    (sum, e) => sum + (typeof e.item.citationLinks === 'number' && e.item.citationLinks > 0 ? e.item.citationLinks : 0),
    0
  );
  const latestIso = displayEntries.reduce(
    (best, e) => (String(e.item.createdAt || '') > best ? String(e.item.createdAt || '') : best),
    ''
  );
  const metaBits = [];
  if (shelf.subtitleNote) metaBits.push(shelf.subtitleNote);
  if (maxCountries > 0) metaBits.push(`up to ${maxCountries} countries`);
  const compactShelfCites = formatCompactNewsstandNumber(shelfCitations);
  if (compactShelfCites && shelfCitations > 0) metaBits.push(`${compactShelfCites} 2026 cites`);
  const latestDate = formatNewsstandDateShort(latestIso);
  if (latestDate) metaBits.push(`latest ${latestDate}`);

  const bay = document.createElement('section');
  bay.className = `newsstand-shelf-bay${isCollapsed ? ' is-collapsed' : ''}`;
  bay.setAttribute('data-shelf-key', shelf.key);
  bay.style.setProperty('--shelf-accent', houseStyle.accent);
  bay.style.setProperty('--shelf-tint', houseStyle.tint);

  const plaque = document.createElement('header');
  plaque.className = 'shelf-plaque';
  plaque.innerHTML = `
    <div class="shelf-plaque-left">
      <span class="shelf-monogram" aria-hidden="true">${escapeHtml(houseStyle.monogram)}</span>
      <div class="shelf-plaque-text">
        <div class="shelf-plaque-title-row">
          <h3 class="shelf-plaque-title">${escapeHtml(shelf.title)}</h3>
          <span class="shelf-plaque-count">
            ${escapeHtml(displayEntries.length)} ${displayEntries.length === 1 ? 'issue' : 'issues'}
          </span>
        </div>
        ${metaBits.length > 0 ? `<div class="shelf-plaque-meta">${escapeHtml(metaBits.join(' · '))}</div>` : ''}
      </div>
    </div>
    <div class="shelf-plaque-actions"></div>
  `;

  const actionsEl = plaque.querySelector('.shelf-plaque-actions');
  if (jointItems.length > 0 && !isFocusedView) {
    const jointBtn = document.createElement('button');
    jointBtn.type = 'button';
    jointBtn.className = `shelf-joint-toggle${showJoint ? ' is-open' : ''}`;
    jointBtn.textContent = showJoint
      ? `Showing +${jointItems.length} joint`
      : `+${jointItems.length} joint`;
    jointBtn.title = showJoint
      ? 'Hide joint-appointment researchers from this shelf'
      : `Also show ${jointItems.length} researcher(s) with a joint appointment here`;
    jointBtn.addEventListener('click', () => {
      if (newsstandState.expandedJointShelves.has(shelf.key)) {
        newsstandState.expandedJointShelves.delete(shelf.key);
      } else {
        newsstandState.expandedJointShelves.add(shelf.key);
        newsstandState.collapsedShelves.delete(shelf.key);
      }
      renderCurrentNewsstandView();
    });
    actionsEl.appendChild(jointBtn);
  }

  if (isFocusedView) {
    const backAllBtn = document.createElement('button');
    backAllBtn.type = 'button';
    backAllBtn.className = 'shelf-joint-toggle';
    backAllBtn.textContent = '← All Shelves';
    backAllBtn.addEventListener('click', () => {
      newsstandState.focusedShelfKey = null;
      renderCurrentNewsstandView();
    });
    actionsEl.appendChild(backAllBtn);
  } else {
    const collapseBtn = document.createElement('button');
    collapseBtn.type = 'button';
    collapseBtn.className = 'shelf-collapse-btn';
    collapseBtn.setAttribute('aria-expanded', String(!isCollapsed));
    collapseBtn.setAttribute('aria-label', `${isCollapsed ? 'Expand' : 'Collapse'} ${shelf.title} shelf`);
    collapseBtn.title = isCollapsed ? 'Expand shelf' : 'Collapse shelf';
    collapseBtn.textContent = isCollapsed ? '+' : '−';
    collapseBtn.addEventListener('click', () => {
      if (newsstandState.collapsedShelves.has(shelf.key)) {
        newsstandState.collapsedShelves.delete(shelf.key);
      } else {
        newsstandState.collapsedShelves.add(shelf.key);
      }
      renderCurrentNewsstandView();
    });
    actionsEl.appendChild(collapseBtn);
  }

  bay.appendChild(plaque);

  const tiersWrap = document.createElement('div');
  tiersWrap.className = 'shelf-tiers-wrap';

  if (newsstandState.viewMode === 'spines') {
    const spinesPerPlank = 24;
    for (let offset = 0; offset < displayEntries.length; offset += spinesPerPlank) {
      const chunk = displayEntries.slice(offset, offset + spinesPerPlank);
      const tierRow = document.createElement('div');
      tierRow.className = 'shelf-tier-row';

      const spinesRow = document.createElement('div');
      spinesRow.className = 'shelf-spines-items';
      let prevTheme = null;
      for (const entry of chunk) {
        const theme = pickDistinctCoverTheme(entry.item, prevTheme);
        prevTheme = theme;
        spinesRow.appendChild(buildSpineBookButton(entry.item, { isJoint: entry.isJoint, theme }));
      }
      const bookend = document.createElement('span');
      bookend.className = 'shelf-bookend';
      bookend.setAttribute('aria-hidden', 'true');
      spinesRow.appendChild(bookend);

      const plank = document.createElement('div');
      plank.className = 'shelf-plank';
      plank.setAttribute('aria-hidden', 'true');

      tierRow.appendChild(spinesRow);
      tierRow.appendChild(plank);
      tiersWrap.appendChild(tierRow);
    }
  } else {
    for (let offset = 0; offset < displayEntries.length; offset += cols) {
      const chunk = displayEntries.slice(offset, offset + cols);
      const tierRow = document.createElement('div');
      tierRow.className = 'shelf-tier-row';

      const itemsRow = document.createElement('div');
      itemsRow.className = 'shelf-tier-items';
      itemsRow.style.setProperty('--shelf-cols', String(cols));
      let prevTheme = null;
      chunk.forEach((entry, idx) => {
        const theme = pickDistinctCoverTheme(entry.item, prevTheme);
        prevTheme = theme;
        itemsRow.appendChild(
          buildMiniCoverCard(entry.item, {
            showInstitutionOnCover: shelf.showInstitutionOnCover,
            isJoint: entry.isJoint,
            slotIndex: offset + idx,
            theme,
          })
        );
      });

      const plank = document.createElement('div');
      plank.className = 'shelf-plank';
      plank.setAttribute('aria-hidden', 'true');

      tierRow.appendChild(itemsRow);
      tierRow.appendChild(plank);
      tiersWrap.appendChild(tierRow);
    }
  }

  bay.appendChild(tiersWrap);
  return bay;
}

function bindNewsstandControlsOnce() {
  if (newsstandState.controlsBound) return;
  newsstandState.controlsBound = true;

  if (els.newsstandFilterInput) {
    els.newsstandFilterInput.addEventListener('input', () => {
      newsstandState.filterQuery = els.newsstandFilterInput.value || '';
      if (els.newsstandFilterClear) {
        els.newsstandFilterClear.hidden = !newsstandState.filterQuery.trim();
      }
      renderCurrentNewsstandView();
    });
  }

  if (els.newsstandFilterClear) {
    els.newsstandFilterClear.addEventListener('click', () => {
      newsstandState.filterQuery = '';
      if (els.newsstandFilterInput) {
        els.newsstandFilterInput.value = '';
        els.newsstandFilterInput.focus();
      }
      els.newsstandFilterClear.hidden = true;
      renderCurrentNewsstandView();
    });
  }

  if (els.newsstandGroupSeg) {
    els.newsstandGroupSeg.querySelectorAll('.newsstand-seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextGroup = btn.getAttribute('data-group');
        if (!nextGroup || nextGroup === newsstandState.groupBy) return;
        newsstandState.groupBy = nextGroup;
        newsstandState.focusedShelfKey = null;
        els.newsstandGroupSeg.querySelectorAll('.newsstand-seg-btn').forEach((b) => {
          const active = b === btn;
          b.classList.toggle('is-active', active);
          b.setAttribute('aria-selected', String(active));
        });
        renderCurrentNewsstandView();
      });
    });
  }

  if (els.newsstandViewSeg) {
    els.newsstandViewSeg.querySelectorAll('.newsstand-seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextView = btn.getAttribute('data-view');
        if (!nextView || nextView === newsstandState.viewMode) return;
        newsstandState.viewMode = nextView;
        els.newsstandViewSeg.querySelectorAll('.newsstand-seg-btn').forEach((b) => {
          const active = b === btn;
          b.classList.toggle('is-active', active);
          b.setAttribute('aria-selected', String(active));
        });
        renderCurrentNewsstandView();
      });
    });
  }

  if (els.newsstandSortSelect) {
    els.newsstandSortSelect.addEventListener('change', () => {
      newsstandState.sortBy = els.newsstandSortSelect.value || 'recent';
      renderCurrentNewsstandView();
    });
  }

  if (els.newsstandRandomBtn) {
    els.newsstandRandomBtn.addEventListener('click', () => {
      const pool = filterNewsstandStories(newsstandState.allStories, newsstandState.filterQuery);
      const source = pool.length > 0 ? pool : newsstandState.allStories;
      if (source.length === 0) return;
      const pick = source[Math.floor(Math.random() * source.length)];
      openNewsstandIssueById(pick.id, els.newsstandRandomBtn);
    });
  }

  if (!newsstandState.resizeBound) {
    newsstandState.resizeBound = true;
    let resizeTimer = null;
    window.addEventListener('resize', () => {
      if (!state.isDebugMode || newsstandState.allStories.length === 0) return;
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        const nextCols = getShelfColsForViewport();
        if (nextCols !== newsstandState.lastShelfCols) {
          renderCurrentNewsstandView();
        }
      }, 120);
    });
  }
}

function renderCurrentNewsstandView() {
  if (!state.isDebugMode || !els.showcaseSection || !els.showcaseStoriesGrid) return;

  const allStories = newsstandState.allStories;
  if (allStories.length === 0) {
    els.showcaseSection.hidden = true;
    return;
  }

  els.showcaseSection.hidden = false;
  const filtered = filterNewsstandStories(allStories, newsstandState.filterQuery);
  const shelves = buildNewsstandShelves(filtered);

  // If currently focused shelf vanished after filtering, reset focus cleanly
  if (
    newsstandState.focusedShelfKey &&
    !shelves.some((s) => s.key === newsstandState.focusedShelfKey)
  ) {
    newsstandState.focusedShelfKey = null;
  }

  renderNewsstandKpisAndTally(allStories, filtered, shelves);
  renderNewsstandDirectoryBar(shelves, filtered.length);

  const visibleShelves = newsstandState.focusedShelfKey
    ? shelves.filter((s) => s.key === newsstandState.focusedShelfKey)
    : shelves;

  const cols = getShelfColsForViewport();
  newsstandState.lastShelfCols = cols;
  els.showcaseStoriesGrid.innerHTML = '';

  if (visibleShelves.length === 0) {
    renderSpinePreviewTray(null);
    const empty = document.createElement('div');
    empty.className = 'newsstand-empty-state';
    empty.innerHTML = `
      <h3 class="newsstand-empty-title">No issues match “${escapeHtml(newsstandState.filterQuery.trim())}”</h3>
      <p class="newsstand-empty-sub">Try searching by a researcher name, university, or research field.</p>
      <button type="button" class="editorial-btn editorial-btn-outline" id="newsstand-empty-reset">
        Clear Filter
      </button>
    `;
    els.showcaseStoriesGrid.appendChild(empty);
    const resetBtn = document.getElementById('newsstand-empty-reset');
    if (resetBtn) {
      resetBtn.addEventListener('click', () => {
        newsstandState.filterQuery = '';
        if (els.newsstandFilterInput) els.newsstandFilterInput.value = '';
        if (els.newsstandFilterClear) els.newsstandFilterClear.hidden = true;
        renderCurrentNewsstandView();
      });
    }
    return;
  }

  const isFocusedView = Boolean(newsstandState.focusedShelfKey);
  for (const shelf of visibleShelves) {
    els.showcaseStoriesGrid.appendChild(renderShelfBayElement(shelf, cols, { isFocusedView }));
  }

  // Initialize spine preview tray in Spines mode
  if (newsstandState.viewMode === 'spines') {
    const firstItem = visibleShelves[0]?.items?.[0] || null;
    const currentPreview =
      filtered.find((s) => s.id === newsstandState.previewedSpineId) || firstItem;
    if (currentPreview) {
      newsstandState.previewedSpineId = currentPreview.id;
      const spineEl = els.showcaseStoriesGrid.querySelector(
        `.spine-book-btn[data-story-id="${CSS.escape(currentPreview.id)}"]`
      );
      if (spineEl) spineEl.classList.add('is-previewed');
    }
    renderSpinePreviewTray(currentPreview, false);
  } else {
    renderSpinePreviewTray(null);
  }
}

function renderNewsstandShowcase(showcaseStories, stats = null) {
  if (!state.isDebugMode) {
    if (els.showcaseSection) els.showcaseSection.hidden = true;
    return;
  }
  const soloIssues = Array.isArray(showcaseStories)
    ? showcaseStories.filter((item) => !item.isBlend)
    : [];
  const qaFixture = soloIssues.find(
    (item) => item.isDebugFixture || item.id === 'story_debug_all_pages_2026'
  ) || null;
  const realStories = soloIssues.filter(
    (item) => !item.isDebugFixture && item.id !== 'story_debug_all_pages_2026'
  );

  newsstandState.qaFixture = qaFixture;
  newsstandState.allStories = realStories;
  newsstandState.stats = stats;

  if (els.debugOpenQaBtn) {
    if (qaFixture) {
      els.debugOpenQaBtn.hidden = false;
      els.debugOpenQaBtn.onclick = () => openNewsstandIssueById(qaFixture.id, els.debugOpenQaBtn);
    } else {
      els.debugOpenQaBtn.hidden = true;
    }
  }

  bindNewsstandControlsOnce();
  renderCurrentNewsstandView();
}

function renderDemoProfiles(demoProfiles) {
  if (!state.isDebugMode) {
    if (els.sampleEditionsSection) els.sampleEditionsSection.hidden = true;
    return;
  }
  if (els.sampleEditionsSection) els.sampleEditionsSection.hidden = false;
  els.demoProfilesGrid.innerHTML = '';

  if (newsstandState.qaFixture) {
    const qa = newsstandState.qaFixture;
    const qaBtn = document.createElement('button');
    qaBtn.type = 'button';
    qaBtn.className = 'sample-edition-card is-qa-gallery';
    qaBtn.setAttribute('data-story-id', qa.id);
    qaBtn.innerHTML = `
      <span class="sample-edition-kicker">${escapeHtml(qa.personaBadge || 'ALL 13 SPREADS · QA')}</span>
      <span class="sample-edition-name">${escapeHtml(qa.name)}</span>
      <span class="sample-edition-desc">${escapeHtml(qa.affiliation || 'Complete 13-Page Gallery (All Ship-Ready Spreads)')}</span>
    `;
    qaBtn.addEventListener('click', () => {
      openNewsstandIssueById(qa.id, qaBtn);
    });
    els.demoProfilesGrid.appendChild(qaBtn);
  }

  (demoProfiles || []).forEach((demo) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'sample-edition-card';
    btn.setAttribute('data-demo-id', demo.id || demo.demoId || '');
    btn.innerHTML = `
      <span class="sample-edition-kicker">${escapeHtml(demo.badge || demo.label || 'Sample Edition')}</span>
      <span class="sample-edition-name">${escapeHtml(demo.name)}</span>
      <span class="sample-edition-desc">${escapeHtml(demo.description || demo.affiliation || '')}</span>
    `;
    btn.addEventListener('click', () => {
      launchIssuePressRun({
        demoId: demo.id || demo.demoId,
        researcherName: demo.name,
      });
    });
    els.demoProfilesGrid.appendChild(btn);
  });
}

async function restoreStoryFromHashOrStorage() {
  const directStoryId = getSharedIssueIdFromLocation();
  const savedStoryId =
    directStoryId || (state.isDebugMode ? localStorage.getItem('rw_last_story_id') : null);
  if (!savedStoryId) return;

  try {
    const res = await fetch(`/api/stories/${encodeURIComponent(savedStoryId)}`);
    if (!res.ok) {
      if (directStoryId) {
        window.history.replaceState(null, '', '/');
        showScreen('landing');
        els.landingError.hidden = false;
        els.landingError.textContent = 'This shared issue could not be found.';
      } else if (res.status === 404) {
        localStorage.removeItem('rw_last_story_id');
      }
      return;
    }
    const story = await res.json();
    if (directStoryId) {
      openStoryViewer(story);
    } else if (state.isDebugMode) {
      els.restoredBanner.hidden = false;
      els.restoredStoryLabel.textContent = `${story.researcher.name} (${story.yearLabel})`;
      els.resumeSavedStoryBtn.onclick = () => openStoryViewer(story);
    }
  } catch {
    if (directStoryId) {
      showScreen('landing');
    }
  }
}

function looksLikeUrl(input) {
  return /^https?:\/\//i.test(input) || /scholar\.google|semanticscholar\.org/i.test(input);
}

function renderAuthorSearchDropdown(candidates, { refining = false } = {}) {
  els.inlineAuthorDropdown.hidden = false;
  els.inlineAuthorDropdown.innerHTML = '';

  const hdr = document.createElement('div');
  hdr.className = 'author-search-banner';
  const countLabel =
    candidates.length === 1
      ? '1 researcher matched — click to select'
      : `${candidates.length} profiles matched — pick the right researcher`;
  hdr.innerHTML = `
    <span>${escapeHtml(countLabel)}</span>
    ${refining ? '<span class="author-search-refining">Loading venues &amp; papers…</span>' : ''}
  `;
  els.inlineAuthorDropdown.appendChild(hdr);

  for (const cand of candidates) {
    const row = document.createElement('div');
    row.setAttribute('role', 'button');
    row.setAttribute('tabindex', '0');
    row.className = 'author-search-item';

    const affil = (cand.affiliations || [])[0] || '';
    const fields = Array.isArray(cand.fields) ? cand.fields.slice(0, 2) : [];
    const venues = Array.isArray(cand.topVenues) ? cand.topVenues.slice(0, 3) : [];
    const topPapers = Array.isArray(cand.topPapers) ? cand.topPapers.slice(0, 2) : [];

    const statBits = [];
    if (typeof cand.paperCount === 'number') {
      statBits.push(`${cand.paperCount.toLocaleString()} ${cand.paperCount === 1 ? 'paper' : 'papers'}`);
    }
    if (typeof cand.citationCount === 'number' && cand.citationCount > 0) {
      statBits.push(`${cand.citationCount.toLocaleString()} cites`);
    }
    if (typeof cand.hIndex === 'number' && cand.hIndex > 0) {
      statBits.push(`h-${cand.hIndex}`);
    }

    const contextChips = [];
    if (affil) {
      contextChips.push(`<span class="author-chip is-affil">${escapeHtml(affil)}</span>`);
    }
    for (const f of fields) {
      contextChips.push(`<span class="author-chip is-field">${escapeHtml(f)}</span>`);
    }
    if (venues.length > 0) {
      contextChips.push(`<span class="author-chip is-venue">${escapeHtml(venues.join(' · '))}</span>`);
    }
    if (cand.yearRange) {
      contextChips.push(`<span class="author-chip is-years">${escapeHtml(cand.yearRange)}</span>`);
    }
    const mergedProfiles =
      Array.isArray(cand.mergedProfiles) && cand.mergedProfiles.length > 1
        ? cand.mergedProfiles
        : null;
    if (Array.isArray(cand.mergedAuthorIds) && cand.mergedAuthorIds.length > 1) {
      contextChips.push(
        `<span class="author-chip is-merged">Unified ${cand.mergedAuthorIds.length} S2 profiles</span>`
      );
    }
    if (contextChips.length === 0) {
      contextChips.push(
        `<span class="author-chip">${refining ? 'Checking venues & papers…' : `Semantic Scholar ID ${escapeHtml(cand.authorId)}`}</span>`
      );
    }

    const cleanProfileLink = `https://www.semanticscholar.org/author/${encodeURIComponent(cand.authorId)}`;

    const papersHtml =
      topPapers.length > 0
        ? `<div class="author-search-papers">
            ${topPapers
              .map((p) => {
                const meta = [p.year ? String(p.year) : '', p.venue || ''].filter(Boolean).join(' · ');
                return `<div class="author-search-paper">
                  <span class="author-paper-title">“${escapeHtml(truncateText(p.title, 96))}”</span>
                  ${meta ? `<span class="author-paper-meta">(${escapeHtml(meta)})</span>` : ''}
                </div>`;
              })
              .join('')}
          </div>`
        : '';

    row.innerHTML = `
      <div class="author-search-main">
        <div class="author-search-head">
          <div class="author-search-title-wrap">
            <strong class="author-search-name">${escapeHtml(cand.name)}</strong>
            <a class="author-s2-ext" href="${escapeHtml(cleanProfileLink)}" target="_blank" rel="noopener noreferrer" title="Inspect profile on Semantic Scholar">S2 ↗</a>
          </div>
          <div class="author-search-stats">${escapeHtml(statBits.join(' · '))}</div>
        </div>
        <div class="author-search-chips">${contextChips.join('')}</div>
        ${papersHtml}
      </div>
      <div class="author-search-actions">
        <div class="author-search-select">Choose ✓</div>
        ${
          mergedProfiles
            ? `<button type="button" class="author-split-toggle" aria-expanded="false" title="Inspect or pick an individual Semantic Scholar profile">Split ▾</button>`
            : ''
        }
      </div>
    `;

    const extLink = row.querySelector('.author-s2-ext');
    if (extLink) {
      extLink.addEventListener('click', (ev) => ev.stopPropagation());
    }

    const pickCandidate = () => {
      selectCandidateIntoComposer(cand, { focusPrint: true });
    };
    row.addEventListener('click', pickCandidate);
    row.addEventListener('keydown', (ev) => {
      if (ev.target && ev.target.closest && ev.target.closest('button, a')) return;
      if (ev.key === 'Enter' || ev.key === ' ') {
        ev.preventDefault();
        pickCandidate();
      }
    });
    els.inlineAuthorDropdown.appendChild(row);

    if (mergedProfiles) {
      const drawer = document.createElement('div');
      drawer.className = 'author-shard-drawer';
      drawer.hidden = true;

      const drawerHead = document.createElement('div');
      drawerHead.className = 'author-shard-drawer-head';
      drawerHead.textContent = 'Or choose a single Semantic Scholar profile without merging:';
      drawer.appendChild(drawerHead);

      for (const shard of mergedProfiles) {
        const shardRow = document.createElement('div');
        shardRow.setAttribute('role', 'button');
        shardRow.setAttribute('tabindex', '0');
        shardRow.className = 'author-shard-item';

        const shardUrl = `https://www.semanticscholar.org/author/${encodeURIComponent(shard.authorId)}`;
        const shardStats = [];
        if (typeof shard.paperCount === 'number') {
          shardStats.push(`${shard.paperCount.toLocaleString()} ${shard.paperCount === 1 ? 'paper' : 'papers'}`);
        }
        if (typeof shard.citationCount === 'number' && shard.citationCount > 0) {
          shardStats.push(`${shard.citationCount.toLocaleString()} cites`);
        }
        if (typeof shard.hIndex === 'number' && shard.hIndex > 0) {
          shardStats.push(`h-${shard.hIndex}`);
        }

        const shardChips = [`<span class="author-chip">S2 #${escapeHtml(shard.authorId)}</span>`];
        if (Array.isArray(shard.affiliations) && shard.affiliations[0]) {
          shardChips.unshift(`<span class="author-chip is-affil">${escapeHtml(shard.affiliations[0])}</span>`);
        }
        if (Array.isArray(shard.fields) && shard.fields.length > 0) {
          for (const f of shard.fields.slice(0, 2)) {
            shardChips.push(`<span class="author-chip is-field">${escapeHtml(f)}</span>`);
          }
        }
        if (Array.isArray(shard.topVenues) && shard.topVenues.length > 0) {
          shardChips.push(`<span class="author-chip is-venue">${escapeHtml(shard.topVenues.slice(0, 3).join(' · '))}</span>`);
        }
        if (shard.yearRange) {
          shardChips.push(`<span class="author-chip is-years">${escapeHtml(shard.yearRange)}</span>`);
        }

        const shardPapers = Array.isArray(shard.topPapers) ? shard.topPapers.slice(0, 2) : [];
        const shardPapersHtml =
          shardPapers.length > 0
            ? `<div class="author-search-papers">
                ${shardPapers
                  .map((p) => {
                    const meta = [p.year ? String(p.year) : '', p.venue || ''].filter(Boolean).join(' · ');
                    return `<div class="author-search-paper">
                      <span class="author-paper-title">“${escapeHtml(truncateText(p.title, 96))}”</span>
                      ${meta ? `<span class="author-paper-meta">(${escapeHtml(meta)})</span>` : ''}
                    </div>`;
                  })
                  .join('')}
              </div>`
            : '';

        shardRow.innerHTML = `
          <div class="author-search-main">
            <div class="author-search-head">
              <div class="author-search-title-wrap">
                <strong class="author-shard-name">${escapeHtml(shard.name)}</strong>
                <a class="author-s2-ext" href="${escapeHtml(shardUrl)}" target="_blank" rel="noopener noreferrer" title="Inspect this profile on Semantic Scholar">S2 ↗</a>
              </div>
              <div class="author-search-stats">${escapeHtml(shardStats.join(' · '))}</div>
            </div>
            <div class="author-search-chips">${shardChips.join('')}</div>
            ${shardPapersHtml}
          </div>
          <div class="author-shard-select">Use only this ✓</div>
        `;

        const shardExtLink = shardRow.querySelector('.author-s2-ext');
        if (shardExtLink) {
          shardExtLink.addEventListener('click', (ev) => ev.stopPropagation());
        }

        const pickSingleShard = () => {
          selectCandidateIntoComposer(
            {
              ...shard,
              url: shardUrl,
              mergedAuthorIds: [shard.authorId],
              mergedProfiles: null,
            },
            { focusPrint: true }
          );
        };
        shardRow.addEventListener('click', pickSingleShard);
        shardRow.addEventListener('keydown', (ev) => {
          if (ev.target && ev.target.closest && ev.target.closest('a')) return;
          if (ev.key === 'Enter' || ev.key === ' ') {
            ev.preventDefault();
            pickSingleShard();
          }
        });
        drawer.appendChild(shardRow);
      }

      const splitBtn = row.querySelector('.author-split-toggle');
      if (splitBtn) {
        splitBtn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          const opening = drawer.hidden;
          drawer.hidden = !opening;
          splitBtn.setAttribute('aria-expanded', opening ? 'true' : 'false');
          splitBtn.textContent = opening ? 'Hide split ▴' : 'Split ▾';
        });
      }

      els.inlineAuthorDropdown.appendChild(drawer);
    }
  }
}

async function runInlineNameSearch(query, { trigger = 'submit' } = {}) {
  const cleaned = String(query || '').trim();
  if (cleaned.length < 2) return;
  const qLower = cleaned.toLowerCase();

  els.landingError.hidden = true;

  // Instant client-side cache hit (0ms)
  const cachedEntry = state.searchCache.get(qLower);
  if (cachedEntry && Array.isArray(cachedEntry.candidates) && cachedEntry.candidates.length > 0) {
    renderAuthorSearchDropdown(cachedEntry.candidates, { refining: false });
    return;
  }

  // If the user hit Submit while live typeahead is already fetching this exact query, share it
  if (
    trigger === 'submit' &&
    activeSearchInFlightQuery === qLower &&
    activeSearchInFlightPromise
  ) {
    setSubmitButtonBusy(true, 'Searching…');
    try {
      await activeSearchInFlightPromise;
    } finally {
      setSubmitButtonBusy(false);
    }
    return;
  }

  // Cancel any stale search request
  if (activeSearchAbortController) {
    activeSearchAbortController.abort();
  }
  const controller = new AbortController();
  activeSearchAbortController = controller;
  const mySeq = ++searchRequestSeq;

  if (trigger === 'submit') {
    setSubmitButtonBusy(true, 'Searching…');
  }

  els.inlineAuthorDropdown.hidden = false;
  els.inlineAuthorDropdown.innerHTML = `
    <div class="author-search-loading">
      <span class="author-search-dot-loader" aria-hidden="true"></span>
      <span>Searching researchers matching “${escapeHtml(cleaned)}”…</span>
    </div>
  `;

  const searchTask = (async () => {
    try {
      const entry = getEntryTrafficInfo();
      const searchHeaders = { 'X-RW-Source': entry.trafficSource };
      if (entry.referrerUrl) searchHeaders['X-RW-Referrer'] = entry.referrerUrl;

      // Phase 1: Fast ranked search (~0.5s, or <5ms if full enriched result is cached on server)
      const fastRes = await fetch(
        `/api/authors/search?q=${encodeURIComponent(cleaned)}&mode=fast`,
        { signal: controller.signal, headers: searchHeaders }
      );
      const fastData = await fastRes.json();
      if (mySeq !== searchRequestSeq || controller.signal.aborted) return;

      if (!fastRes.ok || !Array.isArray(fastData.candidates) || fastData.candidates.length === 0) {
        const isOutage =
          !fastRes.ok &&
          ['RATE_LIMITED', 'UPSTREAM_ERROR', 'TIMEOUT', 'NETWORK_ERROR'].includes(fastData.code);
        if (isOutage) {
          els.inlineAuthorDropdown.innerHTML = `
            <div class="author-search-patience">
              <div class="author-patience-title">Good research takes patience</div>
              <div class="author-patience-body">${escapeHtml(
                fastData.error ||
                  "Semantic Scholar's archive is swamped right now. Grab a coffee and try again in a minute or two!"
              )}</div>
              <button type="button" class="author-patience-retry">Try again ↻</button>
            </div>
          `;
          const retryBtn = els.inlineAuthorDropdown.querySelector('.author-patience-retry');
          if (retryBtn) {
            retryBtn.addEventListener('click', (ev) => {
              ev.stopPropagation();
              runInlineNameSearch(cleaned, { trigger: 'submit' });
            });
          }
          return;
        }
        els.inlineAuthorDropdown.innerHTML = `<div style="font-size:0.84rem;color:#991b1b;padding:12px 14px;">${escapeHtml(
          fastData.error || 'No matching researchers found. Try pasting their Semantic Scholar or Google Scholar URL.'
        )}</div>`;
        return;
      }

      if (fastData.enriched) {
        state.searchCache.set(qLower, { candidates: fastData.candidates });
        if (!state.selectedCandidate) {
          renderAuthorSearchDropdown(fastData.candidates, { refining: false });
        }
        return;
      }

      // Show Phase 1 results immediately while Phase 2 enriches venues, papers & shard merges
      if (!state.selectedCandidate) {
        renderAuthorSearchDropdown(fastData.candidates, { refining: true });
      }

      // Phase 2: Enrich in background (server reuses cached Step-1 raw pool at 0ms!)
      const fullRes = await fetch(`/api/authors/search?q=${encodeURIComponent(cleaned)}`, {
        signal: controller.signal,
        headers: searchHeaders,
      });
      const fullData = await fullRes.json();
      if (controller.signal.aborted) return;

      if (fullRes.ok && Array.isArray(fullData.candidates) && fullData.candidates.length > 0) {
        state.searchCache.set(qLower, { candidates: fullData.candidates });

        // If user already picked a Phase 1 candidate, only upgrade its own primary profile (never
        // silently swap an explicitly chosen profile into a different primary author's merged bundle).
        if (state.selectedCandidate) {
          const selId = state.selectedCandidate.authorId;
          const exactPrimary = fullData.candidates.find((c) => c.authorId === selId);
          if (exactPrimary) {
            selectCandidateIntoComposer(exactPrimary, { focusPrint: false });
          } else {
            const containingMerged = fullData.candidates.find(
              (c) => Array.isArray(c.mergedProfiles) && c.mergedProfiles.some((p) => p.authorId === selId)
            );
            const ownShard = containingMerged?.mergedProfiles?.find((p) => p.authorId === selId);
            if (ownShard) {
              selectCandidateIntoComposer(
                {
                  ...ownShard,
                  url: `https://www.semanticscholar.org/author/${encodeURIComponent(ownShard.authorId)}`,
                  mergedAuthorIds: [ownShard.authorId],
                  mergedProfiles: null,
                },
                { focusPrint: false }
              );
            }
          }
          return;
        }

        if (mySeq === searchRequestSeq && !els.inlineAuthorDropdown.hidden) {
          renderAuthorSearchDropdown(fullData.candidates, { refining: false });
        }
      } else if (mySeq === searchRequestSeq && !state.selectedCandidate && !els.inlineAuthorDropdown.hidden) {
        renderAuthorSearchDropdown(fastData.candidates, { refining: false });
      }
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      if (mySeq !== searchRequestSeq) return;
      els.inlineAuthorDropdown.innerHTML = `<div style="font-size:0.84rem;color:#991b1b;padding:12px 14px;">Search error: ${escapeHtml(err.message)}</div>`;
    } finally {
      if (activeSearchInFlightQuery === qLower) {
        activeSearchInFlightQuery = '';
        activeSearchInFlightPromise = null;
      }
      if (trigger === 'submit') {
        setSubmitButtonBusy(false);
      }
    }
  })();

  activeSearchInFlightQuery = qLower;
  activeSearchInFlightPromise = searchTask;
  await searchTask;
}

async function launchIssuePressRun({
  profileUrl,
  demoId = null,
  researcherName = '',
  inputKind = null,
}) {
  els.landingError.hidden = true;
  if (els.inlineAuthorDropdown) els.inlineAuthorDropdown.hidden = true;
  if (activeSearchDebounceTimer) {
    clearTimeout(activeSearchDebounceTimer);
    activeSearchDebounceTimer = null;
  }
  if (activeSearchAbortController) {
    activeSearchAbortController.abort();
    activeSearchAbortController = null;
  }

  const year = FIXED_EDITION_YEAR;
  state.selectedYear = year;
  const submitted = (profileUrl || '').trim();
  if (submitted) state.submittedUrl = submitted;

  const resolvedInputKind =
    inputKind ||
    (demoId
      ? 'demo'
      : /scholar\.google\./i.test(submitted)
        ? 'google_scholar'
        : 'semantic_scholar');

  state.pendingResolve = {
    profileUrl: submitted,
    demoId: demoId || null,
    year,
    researcherName,
    inputKind: resolvedInputKind,
  };

  // Transition IMMEDIATELY at 0ms — zero frozen pause on clicking "Print Issue"
  showScreen('progress');
  els.jobErrorBox.hidden = true;
  els.cancelJobBtn.hidden = false;
  els.retryJobBtn.hidden = true;
  els.errorDemoBtn.hidden = true;
  els.errorBackBtn.hidden = true;
  startProgressEngine(researcherName);

  try {
    const entry = getEntryTrafficInfo();
    const res = await fetch('/api/stories', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        profileUrl: submitted,
        demoId,
        year,
        inputKind: resolvedInputKind,
        researcherName: researcherName || undefined,
        trafficSource: entry.trafficSource,
        referrerUrl: entry.referrerUrl,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      // Invalid URL or bad request: bounce immediately back to landing with a clear inline error
      if (res.status === 400) {
        showScreen('landing');
        els.landingError.hidden = false;
        els.landingError.textContent = data.error || 'Could not resolve researcher profile.';
        return;
      }
      const outageTitle = ['RATE_LIMITED', 'UPSTREAM_ERROR', 'TIMEOUT', 'NETWORK_ERROR'].includes(data.code)
        ? 'Good Research Takes Patience'
        : 'Could Not Print Issue';
      renderJobErrorState(data.error || 'Could not start issue press run.', outageTitle);
      return;
    }

    state.activeJobId = data.jobId;
    updateProgressUiFromJob(data.job);
    pollJobUntilDone(data.jobId);
  } catch (err) {
    renderJobErrorState(err.message || 'Network error starting press run.');
  }
}

function updateProgressUiFromJob(job) {
  if (!job) return;
  const stageKey = job.state === 'completed' ? 'done' : job.stage || 'finding_papers';
  const stageMeta = STAGE_PROGRESS_COPY[stageKey] || STAGE_PROGRESS_COPY.finding_papers;
  const resolvedName = job.resolvedProfile?.name || state.pendingResolve?.researcherName || '';

  if (resolvedName && els.progressEyebrow) {
    els.progressEyebrow.textContent = `${resolvedName} · ${FIXED_EDITION_YEAR}`;
  }

  pressProgressState.stage = stageKey;

  const papers = Number(job.progressCounts?.papersInspected || 0);
  const citing = Number(job.progressCounts?.citingWorksFound || 0);
  const enriched = Number(job.progressCounts?.enrichedWorks || 0);

  let target = stageMeta.floor;
  if (stageKey === 'finding_papers' && papers > 0) {
    target = Math.min(stageMeta.ceiling - 2, stageMeta.floor + Math.min(20, Math.round(Math.sqrt(papers) * 1.8)));
  } else if (stageKey === 'tracing_citations' && citing > 0) {
    target = Math.min(stageMeta.ceiling - 2, stageMeta.floor + Math.min(26, Math.round(Math.sqrt(citing) * 0.9)));
  } else if (stageKey === 'looking_for_connections' && enriched > 0) {
    target = Math.min(stageMeta.ceiling - 2, stageMeta.floor + Math.min(12, Math.round(Math.sqrt(enriched) * 0.6)));
  } else if (stageKey === 'done') {
    target = 100;
  }

  pressProgressState.targetPct = Math.max(pressProgressState.targetPct, target);
  pressProgressState.ceilingPct = Math.max(pressProgressState.ceilingPct, stageMeta.ceiling);

  if (els.progressLiveFootnote) {
    const bits = [];
    if (papers > 0) bits.push(`${papers.toLocaleString()} papers`);
    if (citing > 0) bits.push(`${citing.toLocaleString()} citing works`);
    els.progressLiveFootnote.textContent =
      bits.length > 0 ? `${stageMeta.status} (${bits.join(' · ')})` : stageMeta.status;
  }
}

function renderJobErrorState(message, title = 'Could Not Print Issue') {
  stopProgressAnimations();
  renderProgressMeterPct(pressProgressState.displayPct, { halted: true });
  els.jobErrorBox.hidden = false;
  els.jobErrorTitle.textContent = title;
  els.jobErrorMessage.textContent = message;
  els.cancelJobBtn.hidden = true;
  els.retryJobBtn.hidden = !state.activeJobId;
  els.errorDemoBtn.hidden = !state.isDebugMode;
  els.errorBackBtn.hidden = false;
}

function pollJobUntilDone(jobId) {
  if (state.pollTimer) clearTimeout(state.pollTimer);

  async function check() {
    try {
      const res = await fetch(`/api/jobs/${encodeURIComponent(jobId)}`);
      if (!res.ok) {
        renderJobErrorState('Could not retrieve job status.');
        return;
      }
      const job = await res.json();
      updateProgressUiFromJob(job);

      if (job.state === 'completed' && job.storyId) {
        stopProgressAnimations();
        renderProgressMeterPct(100, { complete: true });
        if (els.progressLiveFootnote) els.progressLiveFootnote.textContent = STAGE_PROGRESS_COPY.done.status;
        const storyRes = await fetch(`/api/stories/${encodeURIComponent(job.storyId)}`);
        if (storyRes.ok) {
          const story = await storyRes.json();
          setTimeout(() => openStoryViewer(story), 200);
          return;
        }
      }

      if (job.state === 'failed') {
        const lastErr = job.errors?.[job.errors.length - 1];
        const isPatienceErr = ['RATE_LIMITED', 'UPSTREAM_ERROR', 'TIMEOUT', 'NETWORK_ERROR'].includes(
          lastErr?.code
        );
        renderJobErrorState(
          lastErr?.message || job.progressDetail || 'Story generation failed.',
          isPatienceErr ? 'Good Research Takes Patience' : 'Could Not Print Issue'
        );
        return;
      }

      if (job.state === 'cancelled') {
        renderJobErrorState(
          'Cancelled. Completed lookups remain cached locally.',
          'Cancelled'
        );
        return;
      }

      state.pollTimer = setTimeout(check, 240);
    } catch (err) {
      renderJobErrorState(`Polling error: ${err.message}`);
    }
  }

  check();
}

function openStoryViewer(story) {
  state.story = story;
  state.currentCardIndex = 0;
  state.isFlipped = false;
  state.revealedQuizCardIds = new Set();
  state.revealedTrajectoryKeys = new Set();
  state.quizAnswerOutcome = {};

  // Randomize which ONE of Deep Cut, Evergreen, or Breakout gets the Pop Quiz (replacing its curtain!),
  // strictly verifying option sanity (no duplicate titles, no impossible publication years!)
  const normalizeQuizOpt = (s) =>
    String(s || '')
      .replace(/[\u2018\u2019\u2032`]/g, "'")
      .replace(/\s*\((?:invited talk|extended abstract|short paper|demo|poster|preprint|arxiv|abstract|workshop|tutorial|\d{4})\)\s*$/gi, '')
      .replace(/\s*\(\d{4}\)\s*$/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  const isClientQuizSound = (card, quiz) => {
    if (!quiz || !Array.isArray(quiz.options) || quiz.options.length < 2) return false;
    if (typeof quiz.correctIndex !== 'number' || quiz.correctIndex < 0 || quiz.correctIndex >= quiz.options.length) {
      return false;
    }
    const norms = quiz.options.map(normalizeQuizOpt);
    for (let i = 0; i < norms.length; i++) {
      for (let j = i + 1; j < norms.length; j++) {
        if (!norms[i] || !norms[j] || norms[i] === norms[j]) return false;
        const sh = norms[i].length <= norms[j].length ? norms[i] : norms[j];
        const lg = norms[i].length <= norms[j].length ? norms[j] : norms[i];
        if (sh.length >= 14 && lg.includes(sh)) return false;
      }
    }
    const targetYr = Number(story.year || FIXED_EDITION_YEAR);
    const getTrailingYr = (opt) => {
      const m = String(opt || '').match(/\((\d{4})\)\s*$/);
      return m ? Number(m[1]) : null;
    };
    if (card.kind === 'evergreen') {
      const qMatch = String(quiz.question || '').match(/for\s+(\d+)\s+straight\s+years/i);
      const consec = Math.max(Number(card.visualData?.consecutiveYears || 0), qMatch ? Number(qMatch[1]) : 0);
      if (consec >= 2) {
        const maxAllowed = targetYr - consec + 1;
        if (quiz.options.some((o) => { const y = getTrailingYr(o); return y !== null && y > maxAllowed; })) {
          return false;
        }
      }
    }
    if (card.kind === 'breakout') {
      if (quiz.options.some((o) => { const y = getTrailingYr(o); return y !== null && y >= targetYr; })) {
        return false;
      }
    }
    if (card.kind === 'deep_cut') {
      if (quiz.options.some((o) => getTrailingYr(o) !== null)) return false;
    }
    return true;
  };

  const quizPoolKinds = new Set(['deep_cut', 'evergreen', 'breakout']);
  const quizEligibleCards = [];
  for (const c of story.cards || []) {
    if (!quizPoolKinds.has(c.kind)) continue;
    const candidateQuiz = c.visualData?.trajectoryQuiz || c.interactiveQuiz || null;
    if (isClientQuizSound(c, candidateQuiz)) {
      if (c.visualData && !c.visualData.trajectoryQuiz) {
        c.visualData.trajectoryQuiz = candidateQuiz;
      }
      quizEligibleCards.push(c);
    } else if (c.visualData && c.visualData.trajectoryQuiz) {
      c.visualData.trajectoryQuiz = null;
    }
    c.interactiveQuiz = null;
  }
  if (quizEligibleCards.length > 0) {
    const chosenCard = quizEligibleCards[Math.floor(Math.random() * quizEligibleCards.length)];
    chosenCard.interactiveQuiz = chosenCard.visualData?.trajectoryQuiz || null;
  }

  localStorage.setItem('rw_last_story_id', story.id);
  const sharePath = `/issue/${encodeURIComponent(story.id)}`;
  window.history.replaceState(null, '', sharePath);
  document.title = `${story.researcher?.name || 'Researcher'} — Research Wrapped ${story.year || FIXED_EDITION_YEAR}`;

  showScreen('story');
  setFlipped(false);
  goToCard(0, { animate: false });
}

async function initApp() {
  getEntryTrafficInfo();
  state.isDebugMode = detectDebugMode();
  state.returnPath = state.isDebugMode ? '/debug' : '/';
  document.body.classList.toggle('is-debug-newsstand', state.isDebugMode);
  if (els.debugModeBanner) els.debugModeBanner.hidden = !state.isDebugMode;
  if (els.errorBackBtn) {
    els.errorBackBtn.textContent = state.isDebugMode ? '← Debug Newsstand' : '← Back';
  }
  syncYearBadge();

  // If landing directly on a shared journal URL (/issue/:id or #story=:id), load it immediately without flashing landing
  const directStoryId = getSharedIssueIdFromLocation();
  if (directStoryId) {
    els.landingScreen.hidden = true;
    await restoreStoryFromHashOrStorage();
  }

  try {
    const res = await fetch('/api/config');
    const cfg = await res.json();
    state.config = cfg;
    syncYearBadge();

    if (state.isDebugMode) {
      try {
        const dbgRes = await fetch('/api/debug/newsstand');
        if (dbgRes.ok) {
          const dbgData = await dbgRes.json();
          renderNewsstandShowcase(
            dbgData.showcaseStories || cfg.showcaseStories || [],
            dbgData.stats || null
          );
          renderDemoProfiles(dbgData.demoProfiles || cfg.demoProfiles || []);
        } else {
          renderNewsstandShowcase(cfg.showcaseStories || []);
          renderDemoProfiles(cfg.demoProfiles || []);
        }
      } catch {
        renderNewsstandShowcase(cfg.showcaseStories || []);
        renderDemoProfiles(cfg.demoProfiles || []);
      }
    } else {
      if (els.showcaseSection) els.showcaseSection.hidden = true;
      if (els.sampleEditionsSection) els.sampleEditionsSection.hidden = true;
      if (els.restoredBanner) els.restoredBanner.hidden = true;
    }

    if (!directStoryId) {
      await restoreStoryFromHashOrStorage();
    }
  } catch (err) {
    if (!state.inStoryViewer) {
      els.landingScreen.hidden = false;
      els.landingError.hidden = false;
      els.landingError.textContent = `Could not load configuration: ${err.message}`;
    }
  }
}

// ============================================================================
// EVENT LISTENERS (SEARCH, COMPOSER, KEYBOARD, SWIPE, PAGE TURNS, FLIP)
// ============================================================================
els.scholarUrlInput.addEventListener('input', () => {
  if (state.selectedCandidate) {
    clearSelectedCandidate({ focusInput: false, keepQuery: null });
  }
  els.landingError.hidden = true;

  if (activeSearchDebounceTimer) {
    clearTimeout(activeSearchDebounceTimer);
    activeSearchDebounceTimer = null;
  }

  const val = els.scholarUrlInput.value.trim();
  if (!val || looksLikeUrl(val)) {
    if (els.inlineAuthorDropdown) els.inlineAuthorDropdown.hidden = true;
    return;
  }

  const readyForTypeahead = (val.includes(' ') && val.length >= 4) || val.length >= 5;
  if (!readyForTypeahead) {
    if (els.inlineAuthorDropdown) els.inlineAuthorDropdown.hidden = true;
    return;
  }

  activeSearchDebounceTimer = setTimeout(() => {
    runInlineNameSearch(val, { trigger: 'typeahead' });
  }, 280);
});

els.scholarUrlInput.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && els.inlineAuthorDropdown && !els.inlineAuthorDropdown.hidden) {
    els.inlineAuthorDropdown.hidden = true;
  }
});

if (els.selectedPillClear) {
  els.selectedPillClear.addEventListener('click', () => {
    clearSelectedCandidate({ focusInput: true, keepQuery: '' });
  });
}

if (els.selectedPillEdit) {
  els.selectedPillEdit.addEventListener('click', () => {
    const prevName = state.selectedCandidate?.name || '';
    clearSelectedCandidate({ focusInput: true, keepQuery: prevName });
    if (prevName.length >= 2) {
      runInlineNameSearch(prevName, { trigger: 'typeahead' });
    }
  });
}

els.scholarForm.addEventListener('submit', (e) => {
  e.preventDefault();
  if (state.selectedCandidate) {
    launchIssuePressRun({
      profileUrl: state.selectedCandidate.url,
      researcherName: state.selectedCandidate.name,
      inputKind: 'name_search',
    });
    return;
  }
  const val = els.scholarUrlInput.value.trim();
  if (!val) return;
  if (looksLikeUrl(val)) {
    launchIssuePressRun({
      profileUrl: val,
      inputKind: /scholar\.google\./i.test(val) ? 'google_scholar' : 'semantic_scholar',
    });
    return;
  }
  runInlineNameSearch(val, { trigger: 'submit' });
});

document.addEventListener('click', (e) => {
  if (
    els.inlineAuthorDropdown &&
    !els.inlineAuthorDropdown.hidden &&
    !els.inlineAuthorDropdown.contains(e.target) &&
    e.target !== els.scholarUrlInput &&
    !(els.composerInputWrap && els.composerInputWrap.contains(e.target))
  ) {
    els.inlineAuthorDropdown.hidden = true;
  }
});

if (els.quickDemoBtn) {
  els.quickDemoBtn.addEventListener('click', () => {
    launchIssuePressRun({ demoId: 'established', researcherName: 'Dr. Maya Lin-Patel' });
  });
}

els.cancelJobBtn.addEventListener('click', async () => {
  if (!state.activeJobId) return;
  await fetch(`/api/jobs/${encodeURIComponent(state.activeJobId)}/cancel`, { method: 'POST' });
});

els.retryJobBtn.addEventListener('click', async () => {
  if (!state.activeJobId) return;
  els.jobErrorBox.hidden = true;
  els.cancelJobBtn.hidden = false;
  els.retryJobBtn.hidden = true;
  els.errorDemoBtn.hidden = true;
  els.errorBackBtn.hidden = true;
  startProgressEngine(state.pendingResolve?.researcherName || '');
  const res = await fetch(`/api/jobs/${encodeURIComponent(state.activeJobId)}/retry`, {
    method: 'POST',
  });
  if (res.ok) {
    pollJobUntilDone(state.activeJobId);
  } else if (state.pendingResolve) {
    launchIssuePressRun(state.pendingResolve);
  }
});

if (els.errorDemoBtn) {
  els.errorDemoBtn.addEventListener('click', () => {
    launchIssuePressRun({ demoId: 'established', researcherName: 'Dr. Maya Lin-Patel' });
  });
}

els.errorBackBtn.addEventListener('click', () => exitStoryToLanding());

if (els.desktopPrevBtn) {
  els.desktopPrevBtn.addEventListener('click', () => goToCard(state.currentCardIndex - 1));
}
if (els.desktopNextBtn) {
  els.desktopNextBtn.addEventListener('click', () => advanceNextPage());
}
if (els.flipToFrontBtn) {
  els.flipToFrontBtn.addEventListener('click', () => setFlipped(false));
}

// Keyboard Shortcuts in Magazine Reader
document.addEventListener('keydown', (e) => {
  if (!state.inStoryViewer) return;

  // Let active Wordle or Mini Crossword consume typing, arrow, tab, space & enter keys
  const isMiniHiddenInput = e.target && e.target.id === 'mini-mobile-input';
  if (!isMiniHiddenInput && e.target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;

  if (handleGamesKeydown(e)) return;

  if (e.key === 'ArrowRight') {
    e.preventDefault();
    advanceNextPage();
  } else if (e.key === 'ArrowLeft') {
    e.preventDefault();
    goToCard(state.currentCardIndex - 1);
  } else if (e.key === 'f' || e.key === 'F' || e.key === ' ') {
    const activeCard = state.story?.cards?.[state.currentCardIndex];
    if (isFlipHiddenForCard(activeCard, state.story)) return;
    e.preventDefault();
    setFlipped(!state.isFlipped);
  } else if (e.key === 'Escape') {
    if (state.isFlipped) {
      e.preventDefault();
      setFlipped(false);
    }
  }
});

// Interactive 1:1 Pointer Drag Symmetric Dual-Corner Peel (Works on BOTH Front AND Details Back!)
(function setupInteractivePageLeafDrag() {
  if (!els.magazineSheet || !els.pageTurnStage) return;

  let drag = null;

  const isInteractiveTarget = (target) => {
    if (!target || !target.closest) return false;
    if (target.closest('.page-corner-peek')) return false;
    return Boolean(
      target.closest(
        'button, a, input, select, textarea, #maplibre-globe-container, .mini-grid, .lex-wordle-gate, .timeline-scroll-viewport, .chart-scroll-viewport, .editorial-quiz-overlay, .archive-year-drawer, .sighting-log-list, .dialogue-feed-list, .lex-pattern-list, .data-bars-list'
      )
    );
  };

  els.magazineSheet.addEventListener('pointerdown', (e) => {
    if (!state.inStoryViewer || !state.story) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if (isInteractiveTarget(e.target)) return;

    const fromNextCorner = Boolean(e.target?.closest?.('.page-corner-peek.is-next-corner'));
    const fromPrevCorner = Boolean(e.target?.closest?.('.page-corner-peek.is-prev-corner'));
    drag = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startTime: performance.now(),
      fromNextCorner,
      fromPrevCorner,
      wasFlipped: state.isFlipped,
      baseProgress: fromNextCorner
        ? state.currentCardIndex === 0
          ? 0.14
          : 0.09
        : fromPrevCorner
          ? 0.09
          : 0,
      active: false,
      side: 'right', // 'right' (next) | 'left' (prev)
      originIdx: state.currentCardIndex,
      targetIdx: state.currentCardIndex,
      progress: 0,
    };
  });

  window.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.pointerId || !state.story) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    const total = state.story.cards.length;
    const sheetRect = els.magazineSheet.getBoundingClientRect();
    const sheetW = Math.max(280, sheetRect.width || 560);
    const sheetH = Math.max(360, sheetRect.height || 760);

    if (!drag.active) {
      const distMoved = Math.hypot(dx, dy);
      const isTouch = e.pointerType === 'touch';
      const fromAnyCorner = drag.fromNextCorner || drag.fromPrevCorner;
      if (distMoved < (isTouch && !fromAnyCorner ? 16 : 10)) return;
      const vertBias = isTouch ? 0.85 : 1.15;
      if (!fromAnyCorner && Math.abs(dy) > Math.abs(dx) * vertBias) {
        drag = null;
        return;
      }

      const wantsNext =
        (dx < -4 || (drag.fromNextCorner && (dx < 0 || dy < -4))) &&
        !drag.fromPrevCorner &&
        drag.originIdx < total - 1;
      const wantsPrev =
        (dx > 4 || (drag.fromPrevCorner && (dx > 0 || dy < -4))) &&
        !drag.fromNextCorner &&
        drag.originIdx > 0;

      if (wantsNext || wantsPrev) {
        const activeCard = state.story.cards[drag.originIdx];
        if (wantsNext && !state.isFlipped && revealActiveGate(activeCard, state.story)) {
          if (fromAnyCorner) suppressNextCornerClick = true;
          drag = null;
          return;
        }
        drag.active = true;
        drag.side = wantsNext ? 'right' : 'left';
        drag.targetIdx = wantsNext ? drag.originIdx + 1 : drag.originIdx - 1;
        if (fromAnyCorner) suppressNextCornerClick = true;
        clearPageLeaf();
        const outgoingHtml = captureCurrentVisibleSheetHtml();
        destroyActiveGlobe();
        stopMiniTimer();
        stopLexiconRevealTimer();
        if (state.isFlipped) {
          setFlipped(false, { instant: true });
        }

        els.pageTurnLeafContent.innerHTML = outgoingHtml;
        els.pageTurnStage.classList.add('is-active');
        els.magazineSheet.classList.add('is-dragging-leaf', 'is-peeling');
        applyDiagonalPeel(drag.baseProgress, drag.side);

        state.currentCardIndex = drag.targetIdx;
        renderCurrentCard();
      } else {
        drag = null;
        return;
      }
    }

    const diagSpan = sheetW * PEEL_COS + sheetH * PEEL_SIN;
    const horiz = drag.side === 'right' ? -dx : dx;
    const projectedDrag = (horiz * PEEL_COS + Math.max(0, -dy) * PEEL_SIN) / (diagSpan * 0.72);
    drag.progress = Math.max(0.02, Math.min(1, drag.baseProgress + projectedDrag));
    applyDiagonalPeel(drag.progress, drag.side);
  });

  const finishDrag = (e) => {
    if (!drag || (e && e.pointerId !== drag.pointerId)) return;
    const d = drag;
    drag = null;

    if (!d.active) return;

    setTimeout(() => {
      suppressNextCornerClick = false;
    }, 60);

    const elapsed = Math.max(16, performance.now() - d.startTime);
    const dx = e ? e.clientX - d.startX : 0;
    const velocity = Math.abs(dx) / elapsed;
    const commit = d.progress >= 0.25 || (d.progress >= 0.1 && velocity > 0.42);

    els.magazineSheet.classList.remove('is-dragging-leaf');

    if (commit) {
      if (state.story && d.originIdx !== d.targetIdx) {
        resetCardGateOnLeave(state.story.cards[d.originIdx], state.story);
      }
      const remDur = Math.max(180, Math.round((1 - currentPeelProgress) * 440));
      animateDiagonalPeel(currentPeelProgress, 1, remDur, d.side, () => {
        clearPageLeaf();
      });
    } else {
      animateDiagonalPeel(currentPeelProgress, 0, 260, d.side, () => {
        destroyActiveGlobe();
        clearPageLeaf();
        state.currentCardIndex = d.originIdx;
        renderCurrentCard();
        if (d.wasFlipped) {
          setFlipped(true, { instant: true });
        }
      });
    }
  };

  window.addEventListener('pointerup', finishDrag);
  window.addEventListener('pointercancel', finishDrag);
})();

initApp();
