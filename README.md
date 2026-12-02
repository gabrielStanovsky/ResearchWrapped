# Research Wrapped

<p align="center">
  <img src="src/public/og-image.png" alt="Research Wrapped — Evidence-Backed Scientific Magazine Year in Review" width="840" />
</p>

**Research Wrapped** turns a researcher's public publication record into a flip-through scientific magazine issue — complete with an interactive global citation map, verbatim citation evidence, cross-disciplinary sightings, collaboration timelines, and a personalized 5×5 Sunday Mini crossword.

**Live demo:** [research-wrapped-2026.fly.dev](https://research-wrapped-2026.fly.dev/)

> **Data attribution:** Powered by the [Semantic Scholar Academic Graph API](https://www.semanticscholar.org/) and [OpenAlex](https://openalex.org/). Every page flips over to show its exact citing works, verbatim passages, and calculation notes.

---

## Highlights

- **Zero external npm dependencies** — Runs directly on Node.js (`>=22.18.0`) using built-in TypeScript execution, `node:sqlite`, `node:http`, and `node:test`.
- **Interactive Scientific Magazine UI** — Physical page-turn animations, interactive charts and citation-flow diagrams, flip-to-back evidence plates, PNG card export, and shareable `/issue/:storyId` permalinks with Open Graph / Twitter Card metadata.
- **Evidence-First Pipeline** — Strict annual counting (separating *citation links* from *distinct citing papers*), preprint-to-published deduplication, multi-shard author disambiguation, and verified quoting. Optional server-side LLM narration is validated against stored work IDs, metrics, and verbatim passages, with deterministic fallback whenever no LLM key is set.
- **Magazine Spreads**:
  - **Cover (`year_overview`)** — Annual overview, publication trajectory, and top citing institutions.
  - **World Tour (`research_passport`)** — Interactive globe/map of citing countries and verified institution cities.
  - **Dialogue (`secret_superfan`)** — Alluvial citation flow spotlighting the outside researcher engaging most deeply with your papers.
  - **Lexicon & Wordle (`linguistic_dna`)** — Signature vocabulary paired with a playable Wordle reveal drawn from your own papers.
  - **Reunions & Collaborations (`reunion` / `new_collaboration`)** — Multi-year streaks, comebacks, and new coauthors.
  - **Field Sightings (`unexpected_room`)** — Surprising external sectors citing your work.
  - **Trajectory Spotlights (`deep_cut`, `sleeper_hit`, `breakout`, `evergreen`)** — Earned paper spotlights with interactive pop-quizzes and overlap suppression.
  - **Archive (`back_catalog`)** — Vintage distribution showing which publication years drove this year's citations.
  - **On Your Desk & Standing on Shoulders** — Outgoing citation insights: who you cited most, mutual citations, and oldest references.
  - **The Sunday Mini (`research_games`)** — A doubly-checked 5×5 mini crossword generated from your research domain and archive.
  - **Back Cover (`recap`)** — Shareable issue summary.

---

## Quick Start

### Prerequisites

- **Node.js `>=22.18.0`** (v22.18+ or v24+ recommended)

No `npm install` step is needed.

### 1. Configure Environment

```bash
cp .env.example .env
```

Research Wrapped works out of the box against the public Semantic Scholar and OpenAlex endpoints (with deterministic evidence cards if no LLM key is set). Edit `.env` to add optional API keys or enable the owner dashboard:

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` / `HOST` | `3000` / `127.0.0.1` | Server bind address and port |
| `SQLITE_DB_PATH` | `./data/research-wrapped.sqlite` | Path to SQLite cache, stories, and analytics database |
| `PUBLIC_BASE_URL` | *(auto-detected)* | Canonical origin for Open Graph / Twitter Card URLs |
| `SEMANTIC_SCHOLAR_API_KEY` | *(optional)* | Dedicated Semantic Scholar API key (`x-api-key`) for higher throughput |
| `OPENALEX_API_KEY` | *(optional)* | Free OpenAlex API key (`Authorization: Bearer ...`) for higher daily budget |
| `OPENALEX_MAILTO` | `research-wrapped@example.org` | Contact email sent in the OpenAlex polite-pool `User-Agent` |
| `LLM_PROVIDER` | `gemini` | `gemini`, `openai`, `anthropic`, or `none` |
| `LLM_MODEL` | `gemini-3.5-flash` | Model name for the chosen LLM provider |
| `GEMINI_API_KEY` / `OPENAI_API_KEY` / `ANTHROPIC_API_KEY` | *(optional)* | Server-side LLM key; falls back cleanly to deterministic cards when omitted |
| `ADMIN_PASSWORD` | *(disabled)* | Sets a password to enable `/admin` analytics and lock `/debug` in production |

> **Security note:** Never commit `.env` or SQLite files in `data/`. Both are excluded by `.gitignore`.

### 2. Start the Server

```bash
npm start
```

For auto-reload during development:

```bash
npm run dev
```

Open **[http://127.0.0.1:3000](http://127.0.0.1:3000)** in your browser.

When running locally without `ADMIN_PASSWORD` set, you can also visit **`/debug`** to browse the all-pages showcase and offline sample editions.

---

## Testing

Run the unit and mocked integration test suite (60 tests):

```bash
npm test
```

Individual test suites:

```bash
npm run test:unit         # URL parsing, deduplication, metrics, validation, games
npm run test:integration  # In-process API routes, SQLite caching, rate-limit handling, admin auth
npm run test:browser      # End-to-end headless Chrome checks (requires Google Chrome on macOS)
```

---

## Project Structure

```text
.
├── src/
│   ├── server.ts                 # HTTP server, API routes, OG meta injection, static hosting
│   ├── config.ts                 # Environment loading & runtime config
│   ├── db.ts                     # node:sqlite persistence (cache, jobs, stories, analytics)
│   ├── analytics.ts              # Privacy-friendly daily visitor hashing, rate limits, admin auth
│   ├── types.ts                  # Shared domain & story card schemas
│   ├── providers/
│   │   ├── semanticScholar.ts    # Semantic Scholar Graph API client, search & shard merging
│   │   ├── multiPlatform.ts      # OpenAlex full-portfolio citations, geography & references
│   │   ├── enrichment.ts         # Cross-provider metadata & abstract reconstruction
│   │   └── llm.ts                # Untrusted-evidence prompt builder & strict validator
│   ├── pipeline/
│   │   ├── normalize.ts          # Work & author normalization and version deduplication
│   │   ├── metrics.ts            # Annual citation metrics, collaborations, geography, lexicon
│   │   ├── candidates.ts         # Deterministic story card generators
│   │   ├── validator.ts          # Quote & provenance verification
│   │   ├── selection.ts          # Adaptive spread selection & overlap suppression
│   │   ├── games.ts              # Personalized Wordle reveal & 5×5 Sunday Mini engine
│   │   └── jobRunner.ts          # Background job orchestration & progress updates
│   ├── fixtures/                 # Offline demo profiles & 13-page debug gallery
│   ├── public/                   # Frontend magazine reader (HTML, CSS, vanilla JS)
│   └── admin/                    # Password-protected owner dashboard (/admin)
├── test/                         # Unit, integration, and headless browser tests
├── Dockerfile                    # Minimal Node 24 container image
└── fly.toml                      # Fly.io deployment configuration
```

---

## Deployment

### Docker

```bash
docker build -t research-wrapped .
docker run -p 3000:3000 \
  -v research-wrapped-data:/data \
  -e ADMIN_PASSWORD="your-strong-password" \
  research-wrapped
```

### Fly.io

A ready-to-use `fly.toml` is included. Set secrets via Fly rather than committing them to config files:

```bash
fly secrets set \
  ADMIN_PASSWORD="..." \
  OPENALEX_API_KEY="..." \
  GEMINI_API_KEY="..."
fly deploy
```

---

## Author

Created by [Gabriel Stanovsky](https://gabrielstanovsky.github.io/).
