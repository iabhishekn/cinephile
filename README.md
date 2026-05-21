# Cinephile 🎬

A personal film & TV tracker — browse, search, build a watchlist, track shows down to the episode, rate what you've seen, organize titles into your own lists, and watch a taste profile build itself from your history. Sign in to keep everything synced across your devices. Powered by [The Movie Database (TMDB)](https://www.themoviedb.org/).

**Live demo:** https://cinephiles1.vercel.app

---

## Features

- **Accounts & cloud sync** — email/password login (Supabase Auth). Your watchlist, watched history, ratings and lists are stored per-user in a Postgres database and sync across every device you log in on. Row-Level Security means each user can only ever read or write their own data.
- **Browse & search** films and series (TMDB trending, new releases, top-rated), with a Films ↔ Series toggle, swipe/arrow carousels, and a "View all" full-category page. Search also surfaces actors and directors.
- **Watchlist & watched archive**, with 1–10 ratings and sorting.
- **Episode-level TV tracking** — expandable seasons, per-episode check-off, "Up Next", "mark up to here", and per-season mark-all.
- **Air-date aware** — unaired episodes show as upcoming and can't be marked; "caught up" and the next-episode countdown reflect what's actually aired.
- **Continue Watching** row for shows in progress.
- **Custom Lists** — make lists like "Comfort movies" or "Watch with friends," and add any title to them.
- **Where to Watch** — streaming availability (India) on each title's page, via TMDB/JustWatch.
- **People pages** — tap any actor or director for a role-grouped filmography, each title clickable.
- **Discovery** — mood filters (Cozy, Mind-bending, Thrilling…), "More Like This" recommendations, trailers, and a 🎲 Spin the Reel random picker.
- **Profile + Cinema DNA** — an editable display name, snapshot stats (films, series, watchlist, lists), plus hours watched, genre and decade breakdowns, a how-you-rate histogram, and unlockable badges.
- **Backup** — export/import your library as JSON.

## Tech

- Vanilla JavaScript single-page app — no framework, no build step.
- **Supabase** (Postgres + Auth) for accounts and per-user cloud storage, secured with Row-Level Security.
- A single **Vercel serverless function** (`/api/tmdb`) proxies TMDB so the API key stays server-side and is never exposed to the browser.
- Hand-rolled SVG/CSS charts (no chart library).

```
index.html      app shell + login screen
styles.css      all styles
app.js          all app logic (TMDB, auth, sync, UI)
api/tmdb.js     serverless TMDB proxy (hides the key)
```

## How the data is kept safe

- The **TMDB key** lives only as a Vercel environment variable (`TMDB_API_KEY`) and is added by the serverless proxy — it never reaches the browser.
- The **Supabase URL + anon key** are in the client (the anon key is public by design); actual protection comes from Row-Level Security policies on the `libraries` and `lists` tables, so a user can only access their own rows.

## Deploy (GitHub + Vercel)

1. Push these files to a GitHub repo (keep the `api/` folder).
2. On [vercel.com](https://vercel.com): **Add New → Project → Import** your repo.
3. **Settings → Environment Variables**: add `TMDB_API_KEY` = your TMDB v3 key.
4. **Deploy.** Every push to GitHub auto-redeploys.

Supabase setup: create a project, run the SQL to make the `libraries` and `lists` tables (with RLS policies), turn off email confirmation for instant signup, set the Site URL to your deployed URL, and put your Project URL + anon key in `app.js`.

## Notes

- Uses the TMDB API but is not endorsed or certified by TMDB.
- For personal, non-commercial use.
