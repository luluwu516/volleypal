# VolleyPal 🏐

<p align="center">
  <img src="public/logo.png" alt="Volleypal logo" width="120" />
</p>

> A tournament-day operating system for grassroots volleyball: Google Form registration, team review or team balancing, court scheduling, referee planning, live scoring and standings in one installable PWA.

<p align="center">
  <img src="https://img.shields.io/badge/Next.js-16-black?logo=next.js" alt="Next.js 16" />
  <img src="https://img.shields.io/badge/React-19-149eca?logo=react&logoColor=white" alt="React 19" />
  <img src="https://img.shields.io/badge/TypeScript-5-3178c6?logo=typescript&logoColor=white" alt="TypeScript 5" />
  <img src="https://img.shields.io/badge/Supabase-Postgres-3ecf8e?logo=supabase&logoColor=white" alt="Supabase" />
  <img src="https://img.shields.io/badge/Tailwind-4-38bdf8?logo=tailwindcss&logoColor=white" alt="Tailwind 4" />
  <img src="https://img.shields.io/badge/Vitest-passing-6E9F18?logo=vitest&logoColor=white" alt="Vitest" />
  <img src="https://img.shields.io/badge/CI-GitHub_Actions-2088FF?logo=githubactions&logoColor=white" alt="CI" />
  <img src="https://img.shields.io/badge/PWA-installable-5A0FC8?logo=pwa&logoColor=white" alt="PWA" />
</p>

![Demo Screenshots](./img/volleypal-demo.png)

<p align="center">
  <a href="#key-features">Features</a> ·
  <a href="#tech-stack--architecture">Architecture</a> ·
  <a href="#getting-started">Getting Started</a> ·
  <a href="#technical-challenges--solutions">Technical Deep-Dive</a> ·
  <a href="#testing--code-quality">Testing</a>
</p>

---

## Why it exists

Volleyball cups run by Taiwanese communities in California are organized by volunteers with a phone in one hand. VolleyPal puts the whole day in one installable PWA. Registrations arrive from Google Forms. Organizers confirm payments, then either review the teams captains registered or let the balancer draft teams. The scheduler builds group play, tiered knockouts and referee assignments. Scores are kept from phones, and players follow live scores and standings on a public, read-only view.

One deployment serves several cups in turn. Each cup sets its own registration mode, format, venue, theme color and logo, and nothing cup-specific is hard-coded. At the end of a season the organizer downloads a backup and starts the next cup on a clean slate. Old backups stay viewable in the browser.

UI text is Traditional Chinese. Code, comments and commits are English.

---

## Key Features

### 📝 Registration

- **Two modes.** *Individual:* each player registers and the organizers build the teams. *Team:* a captain registers the whole roster in one form, and organizers confirm per team.
- **Store first, then process.** Every Google Form submission is saved verbatim in `form_submissions` before anything else happens, parse failures included. Rows that need a person land in a review queue with a reason code (duplicate team, email already on another team, sent after the deadline, roster size out of range, …). Organizers apply, ignore or resolve them; applying skips only that one check.
- **Waivers as their own table.** Each waiver submission is a row, matched to a registration by email or by hand. Matches can be undone and nothing is ever deleted, so a mistaken match is traceable.
- **Reconciliation with the response sheets.** A Google service account reads the forms' response spreadsheets (read-only scope, RS256 JWT signed with `node:crypto`, no SDK) and lists rows that never reached the database. Missing rows go through the exact webhook path with one tap. Rows can also be pasted by hand.
- **Edits and retries are told apart.** Apps Script sends a key built from Google's response ID plus the submit time. A retry repeats the key and is dropped by a unique index; an edited response gets a new key and is processed again.

### 🧮 Team Balancing (individual mode)

- **Classifier × method.** Four classifiers (zodiac element, MBTI temperament, Chinese zodiac trine, blood type) times two methods: *together* (same category on the same team) or *mixed* (every team gets a spread). A ninth strategy, `balanced`, looks only at skill, gender and position.
- **Any team count.** *Together* gives categories teams in proportion to their size (largest-remainder method), keeps team sizes within 2, and labels teams that took players from other categories ("Water team incl. 2 Air").
- **Missing data never blocks.** Players without a birthday, MBTI or blood type fill the smaller teams last and are labeled on the board.
- **Hard foreign-player cap per team**, enforced by swaps and moves. If the roster cannot satisfy the cap, the balancer explains why instead of producing an invalid team.

### 📅 Format, Schedule & Referees

- **Format derived from numbers, not an enum.** From team count, group count (2 or 4), round-robin rounds and per-tier options, `deriveFormat()` derives gold / silver / bronze tiers ("each group's same rank band forms a tier"), cross-over semifinals, finals and third-place games, and which places are ranked by group results. The settings page shows the estimated finish time as you edit.
- **Structured sources.** Every knockout slot stores where its team comes from (`{type: "group_rank" | "winner" | "loser", …}`). One rule fills any slot whose source is decided; display text is generated from the structure and never parsed.
- **Taking a result back clears what it filled.** Reopening a finished match empties the downstream slots that have not started yet, and refuses with a list of matches when a dependent match is already under way.
- **Knockout referees planned up front.** When the schedule is generated, each knockout match gets a referee source (e.g. "loser of gold semifinal 1") that can never be on court in that time slot under any outcome. When no safe choice exists the match is flagged for manual assignment.

### ⚡ Live Scoring

- **Atomic score bump via Postgres RPC.** `INSERT ... ON CONFLICT DO UPDATE` inside a stored procedure, with the serve flip in the same transaction. The RPC locks the match row, so a point cannot land after another phone finished the match.
- **Two phones on one match.** The scoreboard re-reads every 5 seconds while visible. Status changes carry the status and winner the phone was showing; a stale screen gets a 409 instead of overwriting the other phone's result.
- **Failures re-read, never roll back.** After an error or timeout the scoreboard reloads the match from the server: a lost response may have been written, and rolling back would invite a double point.
- **Forfeits** are recorded in one RPC (25:0, 25:0, finished) and only on matches with no points yet.
- **Referee mode.** An organizer locks the session and hands the phone to a player. A locked session can only reach the scoring pages; every other admin page and write is refused until the PIN is entered again.

### 🏆 Standings

- **Tiebreak rules modeled on FIVB:** wins, then head-to-head for two teams, then a mini-table among three or more (wins, set ratio, point ratio among them), then overall set ratio and point ratio. Ratios treat a zero denominator as infinity.
- **Ties the rules cannot break are decided by the organizers** (draw, playoff) and stored by the set of tied teams, so a later score correction voids the old decision. Knockout slots that depend on an undecided tie stay empty.

### 🛠️ Season & Data

- **Multiple admins, one PIN each** (6–12 digits, unique). Disabling an admin takes effect on their next request; sessions expire 24 hours after login.
- **Backup and restore.** A versioned JSON backup of every table. Import runs in one transaction after a snapshot of the current state, and keeps the scoring audit log for matches that still exist.
- **Season archive.** Any past backup opens read-only in the browser: personal data is stripped first, then older formats are upgraded step by step and rendered with the live components. Nothing is uploaded.
- **New season wizard:** forced backup, new cup name and year, choose what to clear, confirm with PIN and the current cup's name.
- **Theme color and logo per cup.** The color comes from a palette checked for 4.5:1 contrast; logos are type-checked by their bytes (SVG refused).

### 🛡️ Production Safety

- Zod validates env vars, API bodies and webhook payloads.
- `proxy.ts` sets a per-request CSP nonce with `strict-dynamic`.
- Postgres-backed rate limiting keyed by IPv4 address or IPv6 /64, failing **open** when the database is down. PIN guessing has a site-wide hourly budget on top of the per-IP limit.
- The service worker never caches `/admin` pages, which carry registrants' contact details.
- CSV exports escape formula-like cells.
- Public polling endpoints are CDN-cached for 3 seconds and pause while the page is hidden, which keeps a full match day inside free-tier quotas.
- Optional Resend alerts for client errors, deduplicated and capped.

---

## Tech Stack & Architecture

### Stack

| Layer             | Choice                                                                   |
| ----------------- | ------------------------------------------------------------------------ |
| **Framework**     | Next.js 16 (App Router, Turbopack, `proxy.ts`), React 19                 |
| **Language**      | TypeScript 5, strict mode                                                |
| **Styling**       | Tailwind CSS 4, Radix UI primitives, shadcn-style components             |
| **Database**      | Supabase Postgres (RLS, service-role writes, plpgsql RPCs)               |
| **Auth**          | `iron-session` cookies, `bcryptjs` PIN hashing                           |
| **Validation**    | Zod                                                                      |
| **Ingestion**     | Google Apps Script → HTTPS webhook (bearer secret)                       |
| **Reconciliation**| Google Sheets API via a service account (read-only)                      |
| **Notifications** | Resend (optional)                                                        |
| **Testing**       | Vitest (pure logic); SQL verified in local Docker Postgres + PostgREST   |
| **CI/CD**         | GitHub Actions (lint, build, tests in two time zones), Vercel deploy     |
| **PWA**           | Custom service worker + manifest                                         |

### System Architecture

```mermaid
flowchart LR
    subgraph "Google"
      GF["Google Forms<br/>(registration, waiver)"]
      GAS["Apps Script<br/>onFormSubmit"]
      Sheets["Response sheets"]
    end

    subgraph "Next.js 16 (Vercel)"
      Proxy["proxy.ts<br/>CSP nonce + admin cookie check"]
      Webhook["/api/form-webhook<br/>store, then process"]
      Reconcile["/api/admin/reconcile<br/>service account"]
      Score["/api/match/:id/*<br/>score · status · forfeit"]
      Admin["/api/admin/*<br/>session-gated"]
      Public["/api/scores · /api/announcements<br/>CDN-cached 3s"]
    end

    subgraph "Supabase Postgres"
      Subs[("form_submissions · registrations<br/>waivers · teams")]
      Games[("matches · match_sets<br/>score_edits")]
      RPC["RPCs: bump_match_score · record_forfeit<br/>replace_teams · confirm_registration<br/>import · start_new_season …"]
      RLS["RLS: public tables readable<br/>personal data service-role only"]
    end

    Client["PWA<br/>(organizers + players)"]

    GF --> Sheets
    GF -->|submit| GAS -->|"POST, Bearer secret"| Webhook --> Subs
    Reconcile -->|read| Sheets
    Reconcile -->|missing rows| Subs
    Client --> Score -->|rpc| RPC --> Games
    Client --> Admin -->|rpc| RPC
    Client --> Public -->|anon key| RLS --> Games
    Client -.-> Proxy
```

**Data-flow highlights:**

1. **Registration never loses a submission.** The webhook answers 5xx only when storing fails, so Apps Script retries; after that, every outcome is recorded on the stored row. If a trigger stops firing, reconciliation shows exactly which rows are missing.
2. **`proxy.ts` only checks that the admin cookie exists.** Real session checks (expiry, disabled admins, referee lock) run in the Node runtime on every admin route and page.
3. **Writes that check before they write run inside one RPC** that locks the tournament or match row first (see [Challenge #3](#challenge-3-check-then-write-races-in-admin-actions)).
4. **Public reads use the anon key with RLS.** Teams become readable only after their publish time; registrations, waivers, form submissions, admins and the scoring audit are never readable by the browser.

---

## Getting Started

### Prerequisites

| Tool             | Version  | Notes                                                    |
| ---------------- | -------- | -------------------------------------------------------- |
| Node.js          | ≥ 22     | Matches CI                                               |
| npm              | ≥ 10     | Use `npm install` (the lockfile is generated on macOS)   |
| Supabase project | free     | One project serves every cup                             |
| Google account   | —        | Apps Script triggers; a service account for reconciliation (optional) |
| Resend account   | optional | Only for error-alert emails                              |

### 1. Clone & install

```bash
git clone https://github.com/luluwu516/volleypal.git
cd volleypal
npm install
```

### 2. Configure environment

```bash
cp .env.example .env.local
```

```dotenv
# Supabase (Dashboard → Settings → API)
NEXT_PUBLIC_SUPABASE_URL=https://<project>.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=<anon-key>
SUPABASE_SERVICE_ROLE_KEY=<service-role-key>

# Session signing, 32+ chars: openssl rand -hex 32
SESSION_COOKIE_SECRET=<64-char-hex>

# Shared with the Apps Script SHARED_SECRET property
FORM_WEBHOOK_SHARED_SECRET=<random string>

NEXT_PUBLIC_APP_TZ=America/Los_Angeles

# Optional: email alerts (all three together)
RESEND_API_KEY=
ALERT_EMAIL_TO=
ALERT_EMAIL_FROM=

# Optional: reconciliation. Base64 of the service account JSON key, one line
GOOGLE_SERVICE_ACCOUNT_KEY=
```

Zod checks these at startup and names the variable that is missing or malformed.

### 3. Provision the database

Migrations live in `supabase/migrations/` (`0001_init.sql` is the baseline; later files only add). Either paste them into the Supabase SQL editor in order, or use the migration runner:

```bash
# .migrate-targets.json (gitignored):
# [{"name":"prod","url":"postgresql://...","ca":"/abs/path/prod-ca.crt"}]
npm run migrate            # show status (read-only)
npm run migrate -- up      # show the plan, type "yes", apply
```

The runner records a checksum per file and refuses to run if an applied file was edited. With `ca` set it verifies the server certificate.

Create the tournament row and the first admin:

```sql
insert into tournaments (name, year) values ('VolleyPal', 2027) returning id;
```

```bash
node scripts/hash-pin.mjs <admin name>   # prompts for the PIN, prints an INSERT
```

Everything else (registration mode, format, venue, dates, theme) is set on the admin settings page.

### 4. Wire up Google Forms

Scripts and setup steps are in [`google-apps-script/`](google-apps-script/README.md) (instructions in Traditional Chinese): a captain team form, an individual form, waiver forms, scripts to attach to an existing form, and the service-account setup for reconciliation.

### 5. Run locally

```bash
npm run dev         # http://localhost:3000
```

### 6. Deploy

Push to a Vercel project and set the same environment variables there. Vercel Cron calls `/api/health` daily (see `vercel.json`) so a free Supabase project does not pause between seasons.

---

## Technical Challenges & Solutions

### Challenge #1: Lost-update race in the scoring hot path

**Symptom.** Two phones scoring the same match: both tap `+1`, both read 10, both write 11. One point disappears.

**Root cause.** A SELECT followed by an UPDATE. Under read-committed isolation both transactions read the same value and the second commit silently overwrites the first. The serve flip, done as a second round-trip, widened the window.

**Solution.** Move the read-modify-write into one stored procedure:

```sql
create or replace function bump_match_score(
  p_match_id uuid, p_set_no int, p_side text, p_delta int
) returns jsonb language plpgsql as $$
begin
  -- Lock the match first: a phone that just finished the match makes this
  -- wait, then fail with match_finished, instead of scoring after the end.
  select status into v_status from matches where id = p_match_id for update;

  insert into match_sets (match_id, set_no, score_a, score_b)
  values (...)
  on conflict (match_id, set_no) do update set
    score_a = case when p_side = 'a'
                   then greatest(0, match_sets.score_a + p_delta)
                   else match_sets.score_a end,
    ...
  returning * into updated_set;

  -- Serve flip in the same transaction.
  if p_delta > 0 then update matches set serving_team_id = ... end if;
  return to_jsonb(updated_set);
end;
$$;
```

A per-(admin, match, IP) limit of 60 writes a minute stops a stuck finger, and the route returns a generic error while logging the Postgres error server-side.

**Result.** Concurrent taps all count, and a point can never be written into a finished match.

---

### Challenge #2: CSP, Server Components and Next.js 16's `proxy.ts`

**Symptom.** Replacing `unsafe-inline` scripts with a nonce blocked React's inline hydration scripts and the app stopped booting.

**Constraints.**

- Next.js 16 renamed `middleware.ts` to `proxy.ts`; having both fails the build.
- The nonce must change on every request.
- `iron-session` needs Node crypto, so full session validation cannot happen in the proxy.
- Static assets (`_next/static/*`, `sw.js`, the manifest) need no CSP work.

**Solution.** One proxy with two jobs:

1. If the `volleypal_admin` cookie is missing, `/admin/*` redirects to the login page. Full validation runs later in `getAdminSession()`.
2. A fresh nonce goes on the request headers (Server Components read it via `headers()`) and into the response's `Content-Security-Policy`.

The key directive is `script-src 'self' 'nonce-<nonce>' 'strict-dynamic'`: the nonce admits the hydration scripts, and `strict-dynamic` lets them load chunks. `connect-src` allows only `'self'` and the Supabase origin, which the scoreboard reads directly with the anon key.

**Result.** Nonce-based CSP with no `unsafe-inline` scripts, at the cost of one random value per request.

---

### Challenge #3: Check-then-write races in admin actions

**Symptom.** Several organizers work from their own phones on match day. A code review found the same pattern in many routes: read, check a rule, then write in a separate request. Two confirmations at once could both see the last free spot; two "generate teams" taps could both delete and both insert; a phone left on an old screen could overwrite a result another phone had just recorded.

**Solution.** Two tools, used together:

- **The check and the write in one RPC, behind a row lock.** `confirm_registration()`, `replace_teams()`, `edit_team()`, `set_tie_order()`, `start_new_season()` and others lock the tournament row before counting, so concurrent requests queue and each one sees what the previous one wrote. A failure halfway rolls everything back.
- **The request carries what the screen showed.** The route compares it (team count, match status and winner, roster, tie order) with the database and returns 409 when they differ. Conditional writes (`... where status = <expected>`) close the gap between the check and the update.

**Result.** Verified in a local Docker Postgres + PostgREST setup by firing five identical requests at once, repeated several rounds: exactly one succeeds each time, and the old code failed the same test.

---

### Challenge #4: Tournament formats without an enum

**Symptom.** The first version listed formats ("8 teams", "6 teams", …). Every new team count meant a new option, and "how many teams" was mixed up with "which placement games to play".

**Solution.** `deriveFormat()` derives everything from four numbers and per-tier options, with one rule: each tier takes 4 / G places from each of the G groups; with 2 groups and an odd group size, the leftover place forms a 2-team tier. The scheduler, auto-fill, bracket view, referee planner and finish-time estimate all consume its output.

**Result.** Tests enumerate every valid setting (2 groups with 4–16 teams, 4 groups with 8–16, every tier option) and check the scheduler's matches against what `deriveFormat()` promises. The referee planner is played out under four win/loss patterns per setting to check that no referee is ever on court in their own slot.

---

### 🧨 Bonus: "import & wipe" data safety

Importing a backup replaces the current tournament. Before that, the route stores a snapshot of the current state in `import_backups` and aborts if the snapshot fails. The import itself is one RPC: a failure leaves the old data in place. Every table read for a backup is counted (`count: "exact"`) and the backup fails if the count differs, because PostgREST silently truncates at 1,000 rows.

---

## Testing & Code Quality

### Test strategy

1,222 Vitest tests in 47 files cover the pure logic, including:

- `tournamentFormat.test.ts`, `scheduler.test.ts`, `knockoutReferees.test.ts`, `autoFill.test.ts`: every valid format, scheduled and played out.
- `teamBalancer.test.ts`: 9 strategies × 4–16 teams × with and without a foreign-player cap and missing data.
- `ranking.test.ts`, `tieBreaks.test.ts`: the tiebreak ladder, including three-way ties and the legacy rule used for old backups.
- `formParse.test.ts`, `teamForm.test.ts`, `formProcess.test.ts`, `reconcile.test.ts`: webhook parsing reads the question titles straight from the Apps Script files, so renaming a question fails the build.
- `classifiers.test.ts`: the lunar new year table compared day by day with ICU for 1930–2050.
- `backupTables.test.ts`, `archive.test.ts`: every table and column found in the migrations must be either backed up or listed as intentionally not, and every registration column must be classified as personal data or not.

Postgres RPCs are not run in CI. SQL changes are verified against a local Docker Postgres + PostgREST stack before they ship.

```bash
npm test              # one-shot run
npm run test:watch    # dev loop
npm run lint          # ESLint
npx tsc --noEmit      # type-check
npm run build         # production build
```

### CI Pipeline

`.github/workflows/ci.yml` runs on every push and PR to `main`:

```yaml
- Lint    (eslint)
- Build   (next build, placeholder env)
- Test    (vitest run)
- Test    (vitest run, TZ=Asia/Taipei)
```

The second test run catches code that only works in the developer's time zone.

### Code hygiene

- Strict TypeScript; no `any`, `@ts-expect-error` or `eslint-disable` in app code.
- Zod at every boundary.
- RLS on every table; new functions revoke `execute` from `public`, `anon` and `authenticated`.
- Times shown with `date-fns-tz` in the deployment's time zone (`NEXT_PUBLIC_APP_TZ`).
