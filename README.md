# Cinephile 🎬

A personal film & TV tracker — browse, search, build a watchlist, track shows down to the episode, rate what you've seen, and watch a taste profile build itself from your history. Powered by [The Movie Database (TMDB)](https://www.themoviedb.org/).

**Live demo:** _add your Vercel URL here once deployed_

---

## Features

- **Browse & search** films and series (TMDB trending / popular / top-rated), with a Films ↔ Series toggle and unified multi-search.
- **Watchlist & watched archive**, with 1–10 ratings and sorting.
- **Episode-level TV tracking** — expandable seasons, per-episode check-off, "Up Next", "mark up to here", and per-season mark-all.
- **Air-date aware** — unaired episodes are shown as upcoming and can't be marked; "caught up" and the next-episode countdown reflect what's actually aired.
- **Continue Watching** row for shows in progress.
- **People pages** — tap any actor or director to see a role-grouped filmography (Directed / Wrote / Acted), each title clickable.
- **Discovery** — mood filters (Cozy, Mind-bending, Thrilling…), "More Like This" recommendations, and a 🎲 Spin the Reel random picker.
- **Cinema DNA stats** — hours watched, genre and decade breakdowns, a how-you-rate histogram vs. the crowd, and unlockable badges.
- **Backup** — export/import your whole library as JSON. Data is stored locally in the browser.

## Tech

- Vanilla JavaScript single-page app — no framework, no build step.
- Hand-rolled SVG/CSS charts (no chart library).
- A single **Vercel serverless function** (`/api/tmdb`) proxies TMDB so the API key stays server-side and is never exposed to the browser.
- Browser `localStorage` for the user's watchlist, watched list, and ratings.

```
index.html      app shell
styles.css      all styles
app.js          all app logic
api/tmdb.js     serverless TMDB proxy (hides the key)
```

## Run it locally

Because the app talks to the `/api/tmdb` proxy, run it with the Vercel CLI rather than opening the file directly:

```bash
npm i -g vercel
vercel dev          # then set TMDB_API_KEY when prompted, or in a .env file
```

`.env` (not committed):

```
TMDB_API_KEY=your_tmdb_v3_api_key
```

Get a free TMDB key at <https://www.themoviedb.org/settings/api>.

## Deploy (GitHub + Vercel)

1. Push these files to a GitHub repo (keep the `api/` folder structure).
2. On [vercel.com](https://vercel.com): **Add New → Project → Import** your repo.
3. **Settings → Environment Variables**: add `TMDB_API_KEY` = your TMDB v3 key.
4. **Deploy.** Vercel gives you a live URL; every push to GitHub redeploys automatically.

Visitors don't need a key or an account — the proxy uses yours, kept secret on the server.

## Notes

- Uses the TMDB API but is not endorsed or certified by TMDB.
- For personal, non-commercial use.
