# Handover Briefing — Kipu Support Metrics

_Written 2026-10-09 for the incoming project owner._

**Read this together with:**
- `PROJECT_HISTORY.md` — the long-form narrative of what was built and why
- `TASKS.md` — the live task tracker (single source of truth for status)
- `CLAUDE.md` — how AI assistants are configured to work on this project

> This is a point-in-time snapshot. Where something could not be verified from the
> codebase, it is flagged with ⚠️ rather than guessed at.

---

## 1. Purpose

**Kipu Support Metrics** is an internal tool for a customer-support team's leadership.
It shows each agent's monthly performance scorecard (tickets solved, CSAT, reply-time
SLAs, attendance), rolls those up into team dashboards and quarterly/YTD views, tracks
daily attendance, and stores supervisors' coaching notes. Supervisors use it in 1:1
reviews; managers use the team dashboard. It is a **reporting and data-entry tool, not a
data source** — most numbers are produced elsewhere and loaded in.

---

## 2. Tech stack

| Layer | What's used |
|---|---|
| Frontend | React 19 + Vite, React Router 7 |
| Styling | Hand-written CSS in `src/index.css` (Tailwind is installed but barely used — treat the CSS file as the source of truth) |
| Backend | **None of our own.** The browser talks to the database directly |
| Database | Supabase (hosted PostgreSQL) |
| Hosting | Vercel, auto-deploys from GitHub |
| Auth | Supabase email + password, two roles from `public.app_users` (staging; see Gotchas) |
| Notable library | `xlsx` — now unused leftover (see Gotchas) |

**There is no AI in the product.** Metrics named "% AI Suggestions Accepted" measure
agents' own AI tool usage; they're ordinary numbers. AI features were requested but never
built (APT-39/45/92, still blocked).

---

## 3. Architecture

```
Zendesk / other sources  →  [UNKNOWN LOADER — outside Supabase, tool & owner unknown]
                         →  Supabase (metrics_agent_monthly_raw)
                         ←→  React app in browser  →  Vercel
```

- Every screen calls a function in **`src/lib/api.js`**, which queries Supabase directly.
  There's no middle tier, so `api.js` is effectively the whole backend.
- The database has **tables** (records) and **views** (saved queries that pre-build
  scorecards): `metrics_vw_ab_scorecard`, `_summary`, `_trends`, plus `metrics_agents`,
  `metrics_fact_attendance_daily`, `metrics_group_goals`, `metrics_agent_monthly_notes`,
  `metrics_cfg_attendance_codes`, and a few others.
- **The app only writes** attendance, notes, agents/teams/goals/metrics config and
  attendance codes. Performance metrics are read-only — they arrive pre-loaded.
- Over time, calculation logic has **migrated out of the database views into the app**
  (ratings, on/off-track, attendance rollups). The views still compute their own versions,
  which the app now overrides. Worth knowing when numbers disagree.

---

## 4. Environments

| | Branch | Who uses it |
|---|---|---|
| Staging | `chad` | You, for testing |
| Live | `main` | The whole team — `kipusupportmetrics.vercel.app` |

- **Both share ONE database.** Code is separate; data is not. Any record you add or edit
  on staging appears on live instantly. This surprises people regularly.
- Deploys are automatic: push to a branch → Vercel rebuilds that site in ~1 minute.
- Publishing = copying tested changes from `chad` to `main`. Convention here is to publish
  **only the specific files for the approved task**, not everything on staging, because
  staging sometimes holds deliberately-parked work.
- `vercel.json` contains a rewrite rule so page refreshes don't 404 — don't delete it.

---

## 5. Key folders and files

| To change… | Look at |
|---|---|
| A screen | `src/pages/` — `AgentPerformance.jsx` (943 lines, the big one), `LeaderDashboard.jsx`, `AttendanceEntry.jsx`, `AttendanceSummary.jsx`, `Help.jsx` |
| Admin screens | `src/pages/admin/` — agents, teams, team assignments, metrics, goals, notes, attendance codes |
| Any database query | `src/lib/api.js` |
| Number formatting, ratings | `src/lib/format.js` (incl. `NEW_RATING_BANDS_FROM = '2026-07'`) |
| The Team Dashboard's Supervisor / Team Lead filter | `src/lib/supervisorFilter.js` (pure, tested). It is applied in one place — `displayAgents` in `LeaderDashboard.jsx` — which every card and table on that page derives from, so all of them follow one rule (APT-154) |
| Help articles | `src/lib/helpArticles.js`; images in `public/help-images/` |
| Menu / navigation | `src/components/Layout.jsx` |
| Attendance codes (LOA etc.) | **Not in code** — they're database records, edited via the Attendance Codes screen in the app. Only the cell colours are in code (`CODE_COLORS` in `AttendanceEntry.jsx`) |

Also read `CLAUDE.md` — it configures how AI assistants behave on this project
(staging-first, plain English, etc.).

---

## 6. Integrations and credentials

You'll need access to:

- **GitHub** — `github.com/pparikh73/kipusupportmetrics`
- **Vercel** — hosting, and where the environment variables live
- **Supabase** — the database. _Essential:_ several tasks are blocked purely for lack of it
- **Zendesk** — ⚠️ only if you need to trace where metrics come from

Environment variables (names only, both set in Vercel; `.env.example` documents them):

- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_ANON_KEY`

⚠️ Both are **public** — they ship inside the browser bundle. That's normal for Supabase
_when row-level security is configured_; this could not be verified from the codebase.
**Check this early.**

No MCP connectors or third-party API keys are used by the app itself.

---

## 7. Tracker and workflow

`TASKS.md` in the repo root is the tracker. Tasks are "APT-nnn". **Phase 2 is active**
(since 21 Jul 2026); Phase 1 closed at APT-135 and its tables are historical. New tasks go
in the Phase 2 section at the top, numbered from APT-136, tagged `P2`.

Statuses: `[ ]` to do · `[~]` in progress · `[✓]` on staging awaiting test ·
`[✅]` tested and live · `[B]` blocked.

The loop: request → build → push to `chad` → requester tests on staging → they approve →
publish to `main` → mark `[✅]`. Counts as of this writing: **14 not started, 7 blocked,
7 awaiting test sign-off, 1 in progress**.

`PROJECT_HISTORY.md` is the long-form narrative — read it alongside this.

---

## 8. Gotchas

### Significant

**Recent, not yet numbered — goals have a visible timeline, and can be scheduled (APT-157, Dec 2026).**
   A goal dated in the future used to be stored correctly and loaded by the Goals
   page, then thrown away at render time: the grid only drew goals matching
   `runsOn(g, today)`, so there was no way to confirm a scheduled goal had saved.
   `src/lib/goalPlan.js` now also exports `goalPhase` (running / scheduled /
   ended / off), `byStartDate` and `nextScheduledGoal`. Clicking any grid cell
   opens a timeline of every goal for that team-and-metric — this replaced the old
   `picking` modal, which only appeared on a clash. **+ Add another goal** reuses
   the existing Edit Goal form, prefilled and with the team/metric shown as text;
   `editing.__from` carries the originating cell so a save or delete reopens the
   timeline, and it is deleted from the payload before the upsert ever sees it.
   ⚠️ Two things worth knowing. First, `applyHistoricalGoals` builds its map with
   `goalMap[key] = …`, so with two overlapping goals the **last** row returned
   wins, and `getActiveGoals` has no `.order()` — nothing in the UI should claim
   which of two overlapping goals reports use, because it is not determined.
   Second, goals were only ever attached to rows returned by the scorecard view,
   so a month with no data showed a blank Goal column; `fillMissingGoals` in
   `AgentPerformance.jsx` now fills placeholder rows. It deliberately leaves
   `metric_status` alone — `computeRating` only counts `on_track`/`off_track`, so
   ratings are untouched. The rollup tabs (Quarterly / Half-Year / YTD / Trend)
   were **not** given the same treatment; that is still APT-146.

**Recent, not yet numbered — people change their own password in the app (APT-156, Nov 2026).**
   `public.app_users` carries `must_change_password boolean NOT NULL` (true for
   newly created people, false for everyone who existed before). `getMyRole` reads
   it alongside `role` in one select, with a fallback to selecting `role` alone if
   the column is ever missing, and the guard redirects anyone whose flag is true to
   `/change-password` — rendered without the sidebar, with no way past it but
   changing the password or signing out. `AuthContext.changePassword` re-authenticates
   with `signInWithPassword` (which both proves the current password and leaves the
   session freshly signed in), calls `auth.updateUser({ password })`, then clears the
   flag through `supabase.rpc('mark_password_changed')`, a function that only ever
   touches the caller's own row; if only that last step fails the change is still
   reported as successful. Rules live in `src/lib/passwordHelpers.js`: at least 10
   characters, letters and numbers mixed, different from the current password, and
   not containing the email's local part. ⚠️ **There is no forgot-password flow** —
   an administrator sets a new starting password and the person is then asked to
   choose their own. A real self-service reset needs an email service configured
   (Supabase's built-in email is rate-limited and nothing else is set up).

**Recent, not yet numbered — a metric can be made "not applicable" to chosen teams (APT-155, Nov 2026).**
   The Metrics page now carries a **Teams** checklist in Add Metric and Edit Metric.
   Unticking a team records that pair in `public.metrics_group_metric_exclusions`
   (one row = this metric does not apply to this team; no rows = applies everywhere).
   Reading is open to anyone signed in with a role; only Admins may change it. The
   scorecard view `metrics_vw_ab_scorecard` already leaves out rows for an excluded
   pair, so ratings, On Track counts and the leaderboards follow it with no app
   involvement; the app reads the same table only so that metric lists built from the
   **definitions** — the empty placeholder rows and columns for metrics with no data —
   agree, which is what `src/lib/metricApplicability.js` decides. It applies to **every
   month, past and present**, so unticking a team changes Overall Ratings already
   reviewed for that team; ticking it again restores them exactly. Staging and
   production share one database, so a change made while testing is live at once.

1. **Login exists on staging, but the database is not locked yet (APT-149, Nov 2026).**
   Until November 2026 there was no authentication of any kind. Sign-in is now built and
   on **staging**: email + password at `/login`, accounts created by an administrator in
   the Supabase dashboard (no sign-up, no reset email, no magic link), and two roles read
   from `public.app_users`:
   - **Admin** — the whole app, exactly as it always behaved.
   - **User** — full use of Agent Performance, Team Dashboard, all three Attendance
     screens, Notes and Help; **view only** on Agents, Teams, Team Assignments, Metrics
     and Goals. Their written notes are private to them (Gotcha #6); metric adjustments
     are shared.

   ⚠️ **The database lock (row-level security) is NOT applied.** That is a separate step,
   planned for after this is live. Until then the view-only rule is enforced **in the
   screens only** — the anon key still ships inside the browser bundle, so anyone who can
   reach the site and knows how to call the database directly can still write. Treat
   view-only as preventing mistakes, not as a security boundary, until the lock is on.

   The app is written ready for that switch: one Supabase client, created with
   `persistSession` and `autoRefreshToken`, so every query carries the signed-in session
   for the database to judge. Refusals already surface as "You do not have permission to
   do this." rather than a raw database message.

   ⚠️ It is still unknown whether anything restricts network access to the live site
   (VPN/SSO in front of Vercel) — **verify**.
2. **Staging and live share a database.** "Test on staging" only isolates *code*, never
   data.
3. **The metric load is undocumented, runs outside this project, and has stopped.**
   Metrics land in `metrics_agent_monthly_raw`, a table this app never reads or writes.
   Verified in Supabase (14-Oct-2026):
   - Loads ran on the **1st-3rd of each month from June to September**, at about
     **13:15-13:40 UTC**, plus **single-agent loads on 19 and 22 Sept**.
     **Nothing has loaded since 22-Sept-2026.**
   - Agents added on **23-Jun, 6-Aug and 11-Aug each had their first data the next day** —
     a new agent has historically been picked up within a day, so agents are not skipped.
   - **All active agents added before 9-Oct have data**; agents 37-42 (added 9-14 Oct,
     incl. Hector Rivera id 38) have none. Their blank scorecards reflect the load having
     stopped, not an exclusion.
   - The loader does **not** run inside Supabase: no pg_cron, no pg_net, no Edge Functions,
     no database webhooks, and `metrics_import_log` is empty. There is also **no scheduled
     Claude Routine on this account, no MCP connector and no cron job** in this project.
   - The table is keyed by **`agent_id`** (`metrics_vw_agent_monthly`:
     `JOIN ... ON a.id = r.agent_id`). `zendesk_user_id`, `external_agent_key` and `email`
     no longer exist on `metrics_agents` — removed in the 14-May-2026 migration (commit
     `eac5296`) — so the app stores no external identifier for an agent.

   ⚠️ **Unknown:** which tool performs the load, who owns it, and how it obtains `agent_id`.
   **Start by asking Chad** (owner of the `chad` branch) how the load was set up.
4. **Database views can't be edited from the app.** APT-130 and APT-114 have been blocked
   for months waiting on a Supabase admin. The SQL is already drafted in the task notes.
5. **The 1,000-row query cap.** Supabase returns max 1,000 rows per query by default. This
   silently corrupted YTD attendance once (APT-134) and was fixed only for the attendance
   rollup. Other year-range queries may hit it as data grows — easy to miss because it
   fails *quietly*.

### Smaller

6. **Notes and adjustments each have their own table now (APT-151, staging).**
   - **`metrics_agent_notes`** — one row per agent, month **and author**, so two people
     coaching the same agent in the same month no longer overwrite one another. A note
     is **private to its author**: a User reads and writes only their own rows, an Admin
     all of them. Emptying a note deletes the row rather than storing a blank.
   - **`metrics_agent_month_adjustments`** — one row per agent, month and metric.
     Deliberately **shared**: everyone with a role may read and change them, because an
     adjustment changes the rating everyone reads.
   - Notes **copied over from the old table** have no account behind them
     (`author_user` is null) and carry `author_name` instead. They are visible to Admins
     only, shown as "(not linked to an account)", until an Admin links them to an
     account.
   - ⚠️ Those privacy rules are **database rules that are not applied yet** — see
     Gotcha #1. Until the lock is on, the app enforces them in the screens only.
   - The old **`metrics_agent_monthly_notes`** (one row per agent-month, with
     adjustments packed into the note text behind an `[[ADJUSTMENTS]]` marker) becomes a
     **read-only Admin archive** once the lock is applied. The app no longer reads or
     writes it. `src/lib/adjustments.js` and the three legacy functions in `api.js` are
     kept, unused, as a record of that old format — don't delete them until the archive
     is retired.
7. Rating bands change behaviour at **July 2026** (`NEW_RATING_BANDS_FROM`). Same
   performance reads a band higher from that month on.
8. **No tests whatsoever.** Verification is manual, via staging. `npm run lint` has
   pre-existing errors — don't read them as new breakage.
9. **Dead code**: `src/components/AdminTable.jsx`, `src/assets/hero.png`,
   `public/icons.svg` are unreferenced, and `src/lib/csv.js` + the `xlsx` dependency are
   unused since the import/export buttons were removed (APT-133).
10. The branch `chad` is a person's name, not a keyword — it means staging. There's also a
    stray `claude/project-history-claude-docs-c9llcb` branch that can be ignored.

### Open TODOs

- **Help & Playbook attendance article doesn't mention LOA** or the Attendance Codes
  screen (confirmed: zero mentions of "LOA" across all 9 articles).
- No Help article explains how Overall Rating is calculated — supervisors have nothing to
  point to when an agent asks "why this rating?"
- 7 tasks sit at "awaiting test" with no sign-off; several blocked items date to early June
  and may be stale enough to close.

---

## 9. First-week checklist

**Get access:** GitHub, Vercel, Supabase, and the Help site itself. Ask what tool runs the
metric load and who owns it — neither is documented anywhere.

**Read, in order:** `PROJECT_HISTORY.md` → `TASKS.md` (Phase 2 section) → `CLAUDE.md` →
`src/lib/api.js`.

**Verify these three things early:**

1. Is there any access control in front of the live site, and has the database lock been switched on since this was written? (Gotcha #1)
2. Is row-level security enabled in Supabase? (Section 6)
3. What tool runs the metric load, who owns it, and how does a new agent get included? (Gotcha #3)

**Test the main flows on staging:** open an agent's scorecard across
Monthly/Quarterly/YTD/Trend; enter and save attendance; add a metric adjustment via the
Adjust button and watch the rating change; open Attendance Codes.

**Do one small change end-to-end** — something cosmetic — to feel the push → staging →
publish loop.

**Chase the two blocked database items** (APT-130, APT-114) — drafted SQL is waiting and
they're quick wins.

---

## Unverified items

Two things could not be determined from the codebase and should not be assumed:

- **Whether anything restricts access to the live site** (Gotcha #1). Note sign-in now exists on staging, but the database lock behind it is not applied yet.
- **What tool runs the metric load, who owns it, on what trigger, and how it obtains an
  agent's `agent_id`** (Gotcha #3) — the app holds no external identifier to match on,
  and nothing has loaded since 22-Sept-2026. Chad may know how it was set up.

Everything else in this document was verified against the code on 2026-10-09.
