// Vercel serverless function — proxies requests to TMDB with a server-side key.
// The browser calls /api/tmdb?path=/trending/movie/week&...  (no key)
// and this function adds TMDB_API_KEY (set in Vercel env vars) before forwarding.
//
// Deploy: put this file at /api/tmdb.js, set TMDB_API_KEY in Vercel project settings.

export default async function handler(req, res) {
  const { path = '', ...params } = req.query;

  // Only allow real TMDB endpoint paths — never an arbitrary URL.
  if (typeof path !== 'string' || !/^\/[\w\-\/]+$/.test(path)) {
    res.status(400).json({ error: 'Invalid path' });
    return;
  }

  const key = process.env.TMDB_API_KEY;
  if (!key) {
    res.status(500).json({ error: 'TMDB_API_KEY is not configured on the server' });
    return;
  }

  const url = new URL('https://api.themoviedb.org/3' + path);
  url.searchParams.set('api_key', key);
  for (const [k, v] of Object.entries(params)) {
    url.searchParams.set(k, Array.isArray(v) ? v[0] : v);
  }

  try {
    const r = await fetch(url.toString());
    const data = await r.json();
    // Cache successful responses at the edge for 5 min to ease the rate limit.
    if (r.ok) res.setHeader('Cache-Control', 's-maxage=300, stale-while-revalidate=600');
    res.status(r.status).json(data);
  } catch (e) {
    res.status(502).json({ error: 'Upstream request failed' });
  }
}
