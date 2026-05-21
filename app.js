// ============================================================
// STATE
// ============================================================
const state = {
  view: 'browse',
  browseMedia: 'movie',        // 'movie' | 'tv'  -> Browse rows + hero
  watchlist: [],
  watched: [],
  watchedSort: 'recent',
  watchlistFilter: 'all',      // 'all' | 'movie' | 'tv'
  watchedFilter: 'all',
  currentMovie: null,          // currently open item (movie or tv)
  heroItem: null,
  searchTimeout: null,
  currentTrailerIdx: 0,
  expandedSeasons: {},         // { seasonNumber: true } for the open modal
  seasonCache: {},             // { 'showId x season': [episodes] }
  modalStack: [],              // navigation history for title/person modals
  activeMood: null,            // currently selected Browse mood
};

const IMG_BASE = 'https://image.tmdb.org/t/p/';
const IMG_POSTER = IMG_BASE + 'w500';
const IMG_BACKDROP = IMG_BASE + 'w1280';
const IMG_PROFILE = IMG_BASE + 'w185';
const IMG_STILL = IMG_BASE + 'w300';

// ============================================================
// MEDIA HELPERS  (normalize movie vs. tv shapes)
// ============================================================
function getTitle(m) { return m.title || m.name || ''; }
function getDate(m)  { return m.release_date || m.first_air_date || ''; }
function getType(m)  { return m.media_type || (m.title || m.release_date ? 'movie' : 'tv'); }
function getYear(m)  { return (getDate(m) || '').slice(0, 4); }

function stamp(arr, type) {
  return (arr || []).map(x => (x.media_type ? x : { ...x, media_type: type }));
}

// movie #1399 and tv #1399 are different titles — match on id AND type
function isSame(a, id, type) { return a.id === id && getType(a) === type; }

// ---- TV episode helpers ----
function epKey(s, e) { return s + 'x' + e; }
function getWatchedEntry(id, type) { return state.watched.find(w => isSame(w, id, type)); }
function tvTotal(entry) {
  if (entry && entry.totalEpisodes != null) return entry.totalEpisodes;
  if (entry && entry.seasons) return entry.seasons.reduce((a, s) => a + (s.c || 0), 0);
  return 0;
}
function tvWatchedCount(entry) {
  return entry && entry.watchedEps ? Object.keys(entry.watchedEps).length : 0;
}
function tvStatus(entry) {
  const total = tvTotal(entry), w = tvWatchedCount(entry);
  if (total > 0 && w >= total) return 'completed';
  if (w > 0) return 'watching';
  return 'none';
}
function seasonWatchedCount(entry, n) {
  if (!entry || !entry.watchedEps) return 0;
  const prefix = n + 'x';
  return Object.keys(entry.watchedEps).filter(k => k.indexOf(prefix) === 0).length;
}

// ============================================================
// STORAGE HELPERS
// window.storage (Claude artifact) when available, else localStorage
// so the app persists when downloaded / deployed as a static site.
// ============================================================
const hasWindowStorage = typeof window !== 'undefined' && window.storage && typeof window.storage.get === 'function';

async function storageGet(key) {
  try {
    if (hasWindowStorage) { const r = await window.storage.get(key); return r ? r.value : null; }
    return localStorage.getItem(key);
  } catch (e) {
    try { return localStorage.getItem(key); } catch (_) { return null; }
  }
}
async function storageSet(key, value) {
  // local cache (best effort) — the source of truth is Supabase when logged in
  try {
    if (hasWindowStorage) { await window.storage.set(key, value); }
    else { localStorage.setItem(key, value); }
  } catch (e) {
    try { localStorage.setItem(key, value); } catch (_) {}
  }
  // any change to the library schedules a debounced cloud sync
  if (key === 'watchlist' || key === 'watched') scheduleSync();
  return true;
}
async function storageDelete(key) {
  try {
    if (hasWindowStorage) { await window.storage.delete(key); return true; }
    localStorage.removeItem(key); return true;
  } catch (e) {
    try { localStorage.removeItem(key); return true; } catch (_) { return false; }
  }
}

// ============================================================
// SUPABASE — auth + cloud sync of the user's library
// ============================================================
// Add your Supabase Project URL + anon public key below:
const SUPABASE_URL = 'https://oacchsabcyjhgqlqtijc.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im9hY2Noc2FiY3lqaGdxbHF0aWpjIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzkzOTAwMjEsImV4cCI6MjA5NDk2NjAyMX0.NgigEIVFy4USGvKjd5m-Q0gC1WRSlu2H_Qrxl4cqnNY';
const supa = (typeof window !== 'undefined' && window.supabase)
  ? window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY)
  : null;

let _syncTimer = null;
function scheduleSync() {
  clearTimeout(_syncTimer);
  _syncTimer = setTimeout(syncLibrary, 600);
}
async function syncLibrary() {
  if (!supa || !state.user) return;
  try {
    await supa.from('libraries').upsert({
      user_id: state.user.id,
      watchlist: state.watchlist,
      watched: state.watched,
      updated_at: new Date().toISOString(),
    });
  } catch (e) { console.error('Cloud sync failed:', e); }
}
async function loadLibrary() {
  if (!supa || !state.user) { state.watchlist = []; state.watched = []; return; }
  try {
    const { data, error } = await supa
      .from('libraries').select('watchlist,watched')
      .eq('user_id', state.user.id).maybeSingle();
    if (error) throw error;
    if (data) {
      state.watchlist = data.watchlist || [];
      state.watched = data.watched || [];
    } else {
      state.watchlist = []; state.watched = [];
      await supa.from('libraries').insert({ user_id: state.user.id, watchlist: [], watched: [] });
    }
  } catch (e) {
    console.error('Load library failed:', e);
    state.watchlist = []; state.watched = [];
  }
}

// ---- Auth UI ----
function showAuth(msg) {
  const el = document.getElementById('auth-overlay');
  if (el) el.classList.add('active');
  document.body.classList.add('locked');
  if (msg) authMsg(msg);
}
function hideAuth() {
  const el = document.getElementById('auth-overlay');
  if (el) el.classList.remove('active');
  document.body.classList.remove('locked');
}
function authMsg(text, ok) {
  const el = document.getElementById('auth-msg');
  if (!el) return;
  el.textContent = text || '';
  el.style.color = ok ? 'var(--text-muted)' : 'var(--accent2)';
}
function authMode(mode) {
  state.authMode = mode;
  document.getElementById('auth-signin-tab').classList.toggle('active', mode === 'signin');
  document.getElementById('auth-signup-tab').classList.toggle('active', mode === 'signup');
  document.getElementById('auth-submit').textContent = mode === 'signup' ? 'Create account' : 'Sign in';
  authMsg('');
}
async function authSubmit() {
  if (!supa) { authMsg('Login is not configured yet.'); return; }
  const email = document.getElementById('auth-email').value.trim();
  const password = document.getElementById('auth-password').value;
  if (!email || !password) { authMsg('Enter your email and password.'); return; }
  if (password.length < 6) { authMsg('Password must be at least 6 characters.'); return; }
  const btn = document.getElementById('auth-submit');
  const original = btn.textContent;
  btn.disabled = true; btn.textContent = 'Please wait…';
  try {
    if (state.authMode === 'signup') {
      const { data, error } = await supa.auth.signUp({ email, password });
      if (error) throw error;
      if (!data.session) { authMsg('Account created — sign in now.', true); authMode('signin'); }
    } else {
      const { error } = await supa.auth.signInWithPassword({ email, password });
      if (error) throw error;
    }
  } catch (e) {
    authMsg(e.message || 'Something went wrong.');
  } finally {
    btn.disabled = false; btn.textContent = original;
  }
}
async function signOut() {
  closeProfileMenu();
  if (supa) await supa.auth.signOut();
}

// ============================================================
// TMDB API
// ============================================================
// All TMDB calls go through our own serverless proxy (/api/tmdb), which adds the
// secret key server-side. The key is never exposed to the browser.
async function tmdb(path, params = {}) {
  const url = new URL('/api/tmdb', location.origin);
  url.searchParams.set('path', path);
  Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, v));
  const res = await fetch(url);
  if (!res.ok) throw new Error('Request failed (' + res.status + ')');
  return res.json();
}

// ============================================================
// SETUP
// ============================================================
async function init() {
  if (!supa) { showAuth('Login is not configured. Add your Supabase keys to app.js.'); return; }
  authMode('signin');
  try {
    const { data: { session } } = await supa.auth.getSession();
    if (session && session.user) await onLoggedIn(session.user);
    else showAuth();
  } catch (e) { showAuth(); }

  supa.auth.onAuthStateChange((_event, session) => {
    if (session && session.user) {
      if (!state.user || state.user.id !== session.user.id) onLoggedIn(session.user);
    } else {
      onLoggedOut();
    }
  });
}

async function onLoggedIn(user) {
  state.user = user;
  hideAuth();
  await loadLibrary();
  await loadLists();

  // Backfill media_type for items saved before TV support.
  let migrated = false;
  [state.watchlist, state.watched].forEach(list => {
    list.forEach(it => { if (!it.media_type) { it.media_type = 'movie'; migrated = true; } });
  });
  if (migrated) scheduleSync();

  const chip = document.getElementById('user-email');
  if (chip) chip.textContent = user.email || 'Signed in';
  const av = document.querySelector('.avatar');
  if (av) av.textContent = profileName()[0].toUpperCase();

  loadBrowseData();
  updateWatchlistView();
  updateWatchedView();
}

function onLoggedOut() {
  state.user = null;
  state.watchlist = [];
  state.watched = [];
  state.lists = [];
  updateWatchlistView();
  updateWatchedView();
  showAuth();
}

function openSettings() {
  document.getElementById('settings-modal').classList.add('active');
}
function closeSettings() {
  document.getElementById('settings-modal').classList.remove('active');
}

async function clearAllData() {
  if (!confirm('Delete your entire watchlist and watched archive? This cannot be undone.')) return;
  state.watchlist = [];
  state.watched = [];
  await storageSet('watchlist', '[]');
  await storageSet('watched', '[]');
  updateWatchlistView();
  updateWatchedView();
  closeSettings();
  toast('All data cleared');
}

function exportData() {
  const data = {
    app: 'cinema-tracker',
    version: 1,
    exportedAt: new Date().toISOString(),
    watchlist: state.watchlist,
    watched: state.watched,
  };
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'cinema-backup-' + new Date().toISOString().slice(0, 10) + '.json';
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  toast('Backup downloaded');
}

function importData(input) {
  const file = input.files && input.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = async () => {
    try {
      const data = JSON.parse(reader.result);
      if (!Array.isArray(data.watchlist) || !Array.isArray(data.watched)) throw new Error('bad shape');
      if (!confirm('Replace your current library with this backup? This overwrites what you have now.')) { input.value = ''; return; }
      state.watchlist = data.watchlist;
      state.watched = data.watched;
      [state.watchlist, state.watched].forEach(l => l.forEach(it => { if (!it.media_type) it.media_type = 'movie'; }));
      await storageSet('watchlist', JSON.stringify(state.watchlist));
      await storageSet('watched', JSON.stringify(state.watched));
      updateWatchlistView();
      updateWatchedView();
      closeSettings();
      toast(`Restored ${state.watchlist.length + state.watched.length} titles`);
    } catch (e) {
      toast('Invalid backup file');
    }
    input.value = '';
  };
  reader.readAsText(file);
}

// ============================================================
// VIEW SWITCHING
// ============================================================
function switchView(view) {
  state.view = view;
  document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
  document.getElementById('view-' + view).classList.add('active');
  document.querySelectorAll('.nav-btn').forEach(b => {
    b.classList.toggle('active', b.dataset.view === view);
  });
  window.scrollTo({top: 0, behavior: 'smooth'});
  if (view === 'watchlist') updateWatchlistView();
  if (view === 'watched') updateWatchedView();
  if (view === 'lists') updateListsView();
  if (view === 'stats') updateStatsView();
  if (view === 'search') {
    setTimeout(() => document.getElementById('search-input').focus(), 100);
  }
}

// ============================================================
// BROWSE
// ============================================================
function setBrowseMedia(media) {
  if (state.browseMedia === media) return;
  state.browseMedia = media;
  document.querySelectorAll('#media-toggle .mt-btn').forEach(b => {
    b.classList.toggle('active', b.dataset.media === media);
  });
  ['trending-grid', 'popular-grid', 'toprated-grid'].forEach(id => {
    document.getElementById(id).innerHTML = '<div class="skeleton"></div>'.repeat(6);
  });
  loadBrowseData();
  if (state.activeMood) applyMood(state.activeMood);
}

// ============================================================
// MOOD DISCOVERY
// ============================================================
const MOODS = {
  cozy:        { label: 'Cozy',         movie: { with_genres: '35,10751,10749' },                                   tv: { with_genres: '35,10751' } },
  mindbending: { label: 'Mind-bending', movie: { with_genres: '878,9648,53', 'vote_average.gte': 7 },               tv: { with_genres: '10765,9648' } },
  thrilling:   { label: 'Thrilling',    movie: { with_genres: '53,28,80' },                                         tv: { with_genres: '80,9648,10759' } },
  tearjerker:  { label: 'Tearjerker',   movie: { with_genres: '18,10749', 'vote_average.gte': 7 },                  tv: { with_genres: '18' } },
  feelgood:    { label: 'Feel-Good',    movie: { with_genres: '35,10751', 'vote_average.gte': 6.5 },                tv: { with_genres: '35,10751' } },
  epic:        { label: 'Epic',         movie: { with_genres: '12,14,36', 'with_runtime.gte': 130, 'vote_average.gte': 7 }, tv: { with_genres: '10765,10759' } },
};

async function applyMood(key) {
  const mood = MOODS[key];
  if (!mood) return;
  state.activeMood = key;
  document.querySelectorAll('#mood-row .chip').forEach(c => c.classList.toggle('active', c.dataset.mood === key));

  const media = state.browseMedia;
  const section = document.getElementById('mood-section');
  section.style.display = 'block';
  section.innerHTML = `
    <div class="section">
      <div class="section-header">
        <div>
          <div class="section-title-sub">In the Mood</div>
          <h2 class="section-title">${mood.label}</h2>
        </div>
        <button class="chip" onclick="clearMood()">Clear ✕</button>
      </div>
      <div class="grid" id="mood-grid">${'<div class="skeleton"></div>'.repeat(6)}</div>
    </div>`;
  section.scrollIntoView({ behavior: 'smooth', block: 'start' });

  try {
    const params = Object.assign(
      { sort_by: 'popularity.desc', 'vote_count.gte': 150, include_adult: 'false' },
      mood[media] || mood.movie
    );
    const data = await tmdb('/discover/' + media, params);
    const results = stamp((data.results || []).filter(r => r.poster_path).slice(0, 18), media);
    const grid = document.getElementById('mood-grid');
    if (grid) {
      grid.innerHTML = results.length
        ? results.map(m => cardHtml(m)).join('')
        : '<p style="color:var(--text-muted);">Nothing found — try another mood.</p>';
    }
  } catch (e) {
    const grid = document.getElementById('mood-grid');
    if (grid) grid.innerHTML = '<p style="color:var(--text-muted);">Couldn\'t load. Try again.</p>';
  }
}

function clearMood() {
  state.activeMood = null;
  document.querySelectorAll('#mood-row .chip').forEach(c => c.classList.remove('active'));
  const section = document.getElementById('mood-section');
  section.style.display = 'none';
  section.innerHTML = '';
}

// ============================================================
// SPIN THE REEL
// ============================================================
function reelPosterImg(m) {
  return m.poster_path
    ? `<img src="${IMG_POSTER + m.poster_path}" alt="">`
    : `<div class="ph">${escapeHtml((getTitle(m) || '?')[0])}</div>`;
}

function spinReel() {
  const pool = applyTypeFilter(state.watchlist, state.watchlistFilter);
  if (!pool.length) { toast('Add some titles to your watchlist first'); return; }

  const modal = document.getElementById('reel-modal');
  const posterEl = document.getElementById('reel-poster');
  const nameEl = document.getElementById('reel-name');
  const actionsEl = document.getElementById('reel-actions');
  modal.classList.add('active');
  document.body.style.overflow = 'hidden';
  nameEl.textContent = '';
  actionsEl.innerHTML = '';
  posterEl.classList.add('spinning');

  const pick = pool[Math.floor(Math.random() * pool.length)];
  let ticks = 0;
  const total = pool.length === 1 ? 6 : 16;
  const iv = setInterval(() => {
    posterEl.innerHTML = reelPosterImg(pool[Math.floor(Math.random() * pool.length)]);
    if (++ticks >= total) {
      clearInterval(iv);
      posterEl.classList.remove('spinning');
      posterEl.innerHTML = reelPosterImg(pick);
      nameEl.textContent = getTitle(pick) + (getYear(pick) ? ` (${getYear(pick)})` : '');
      actionsEl.innerHTML = `
        <button class="btn btn-primary" onclick="reelOpen(${pick.id}, '${getType(pick)}')">View Details</button>
        <button class="btn btn-ghost" onclick="spinReel()">Spin Again</button>`;
    }
  }, 95);
}

function reelOpen(id, type) {
  closeReel();
  openTitle(id, type);
}

function closeReel() {
  document.getElementById('reel-modal').classList.remove('active');
  if (!document.getElementById('movie-modal').classList.contains('active')) {
    document.body.style.overflow = '';
  }
}

async function loadBrowseData() {
  const media = state.browseMedia;
  const freshPath = media === 'movie' ? '/movie/now_playing' : '/tv/on_the_air';
  try {
    const [trending, fresh, topRated] = await Promise.all([
      tmdb(`/trending/${media}/week`),
      tmdb(freshPath),
      tmdb(`/${media}/top_rated`),
    ]);
    const tr  = stamp(trending.results, media);
    const pop = stamp(fresh.results, media);
    const top = stamp(topRated.results, media);
    state.heroItems = tr.filter(x => x.backdrop_path).slice(0, 5);
    if (state.heroItems[0]) renderHero(state.heroItems[0], 0);
    startHeroRotate();
    renderGrid('trending-grid', tr.slice(0, 18));
    renderGrid('popular-grid', pop.slice(0, 18));
    renderGrid('toprated-grid', top.slice(0, 18));
    renderContinueWatching();
  } catch (e) {
    console.error(e);
    toast('Failed to load. Check your API key in settings.');
  }
}

function renderContinueWatching() {
  const wrap = document.getElementById('continue-section');
  if (!wrap) return;
  const inProgress = state.watched
    .filter(w => getType(w) === 'tv' && entryAired(w) > 0 && tvWatchedCount(w) > 0 && tvWatchedCount(w) < entryAired(w))
    .sort((a, b) => (b.watchedAt || 0) - (a.watchedAt || 0));
  if (!inProgress.length) { wrap.style.display = 'none'; wrap.innerHTML = ''; return; }
  wrap.style.display = 'block';
  wrap.innerHTML = `
    <div class="section">
      <div class="section-header">
        <div>
          <div class="section-title-sub">Pick Up Where You Left Off</div>
          <h2 class="section-title">Continue Watching</h2>
        </div>
      </div>
      <div class="cw-row">${inProgress.map(s => cwCardHtml(s)).join('')}</div>
    </div>`;
}

function cwCardHtml(s) {
  const bg = s.backdrop_path ? IMG_BACKDROP + s.backdrop_path
           : (s.poster_path ? IMG_POSTER + s.poster_path : '');
  const total = entryAired(s);
  const w = Math.min(tvWatchedCount(s), total);
  const pct = total ? Math.round(w / total * 100) : 0;
  const remaining = Math.max(total - w, 0);
  return `
    <div class="cw-card" onclick="openTitle(${s.id}, 'tv')">
      <div class="cw-bg" style="background-image:url('${bg}')"></div>
      <div class="cw-overlay"></div>
      <div class="cw-play"><span>▶</span></div>
      <div class="cw-remaining">${remaining} ep${remaining === 1 ? '' : 's'} left</div>
      <div class="cw-info">
        <div class="cw-title">${escapeHtml(getTitle(s))}</div>
        <div class="cw-sub">${w} of ${total} episodes watched</div>
      </div>
      <div class="cw-progress"><span style="width:${pct}%"></span></div>
    </div>`;
}

const GENRES = {
  28:'Action',12:'Adventure',16:'Animation',35:'Comedy',80:'Crime',99:'Documentary',
  18:'Drama',10751:'Family',14:'Fantasy',36:'History',27:'Horror',10402:'Music',
  9648:'Mystery',10749:'Romance',878:'Sci-Fi',10770:'TV Movie',53:'Thriller',
  10752:'War',37:'Western',10759:'Action & Adventure',10762:'Kids',10763:'News',
  10764:'Reality',10765:'Sci-Fi & Fantasy',10766:'Soap',10767:'Talk',10768:'War & Politics'
};
function genreNames(item, max = 2) {
  return (item.genre_ids || []).map(id => GENRES[id]).filter(Boolean).slice(0, max);
}

function fmtRuntime(min) {
  if (!min) return null;
  const h = Math.floor(min / 60), m = min % 60;
  return h ? `${h}h ${m}m` : `${m}m`;
}

// Lazily fetch runtime + age rating for the featured title and refresh the hero.
async function enrichHero(item) {
  if (item._enriched) return;
  item._enriched = true;
  try {
    const type = getType(item);
    const data = await tmdb(`/${type}/${item.id}`, {
      append_to_response: type === 'movie' ? 'release_dates' : 'content_ratings'
    });
    if (type === 'movie') {
      item._runtime = data.runtime || null;
      const regions = (data.release_dates && data.release_dates.results) || [];
      const reg = regions.find(r => r.iso_3166_1 === 'US') || regions[0];
      item._cert = (reg && (reg.release_dates || []).map(d => d.certification).find(c => c)) || null;
    } else {
      item._runtime = (data.episode_run_time && data.episode_run_time[0]) || null;
      const regions = (data.content_ratings && data.content_ratings.results) || [];
      const reg = regions.find(r => r.iso_3166_1 === 'US') || regions[0];
      item._cert = (reg && reg.rating) || null;
    }
    if (state.heroItem === item) renderHero(item, state.heroIndex);
  } catch (e) { /* meta is optional — ignore failures */ }
}

function heroGoto(i) {
  renderHero(state.heroItems[i], i);
  startHeroRotate();
}
function heroStep(dir) {
  const items = state.heroItems || [];
  if (items.length < 2) return;
  const n = (state.heroIndex + dir + items.length) % items.length;
  heroGoto(n);
}
function attachHeroSwipe() {
  const hero = document.querySelector('#hero-container .hero');
  if (!hero) return;
  let startX = null;
  const begin = x => { startX = x; };
  const finish = x => {
    if (startX === null) return;
    const dx = x - startX; startX = null;
    if (Math.abs(dx) > 50) heroStep(dx < 0 ? 1 : -1);
  };
  hero.addEventListener('touchstart', e => begin(e.touches[0].clientX), { passive: true });
  hero.addEventListener('touchend', e => finish(e.changedTouches[0].clientX), { passive: true });
  hero.addEventListener('mousedown', e => begin(e.clientX));
  hero.addEventListener('mouseup', e => finish(e.clientX));
}
function startHeroRotate() {
  clearInterval(state.heroTimer);
  if (!(state.heroItems && state.heroItems.length > 1)) return;
  state.heroTimer = setInterval(() => {
    const n = (state.heroIndex + 1) % state.heroItems.length;
    renderHero(state.heroItems[n], n);
  }, 8000);
}

function renderHero(item, index = 0) {
  state.heroItem = item;
  state.heroIndex = index;
  const type = getType(item);
  const bg = item.backdrop_path ? IMG_BACKDROP + item.backdrop_path : '';
  const year = getYear(item);
  const rating = item.vote_average ? item.vote_average.toFixed(1) : 'N/A';
  const eyebrow = type === 'tv' ? 'Featured Series' : 'Featured This Week';
  const genres = genreNames(item, 2);
  const runtime = fmtRuntime(item._runtime);
  const items = state.heroItems || [];
  const dots = items.length > 1
    ? `<div class="hero-dots">${items.map((_, i) =>
        `<span class="hero-dot ${i === index ? 'active' : ''}" onclick="heroGoto(${i})"></span>`).join('')}</div>`
    : '';
  document.getElementById('hero-container').innerHTML = `
    <div class="hero">
      <div class="hero-bg" style="background-image:url('${bg}')"></div>
      <div class="hero-overlay"></div>
      ${items.length > 1 ? `
        <button class="hero-arrow left" onclick="event.stopPropagation();heroStep(-1)" aria-label="Previous">‹</button>
        <button class="hero-arrow right" onclick="event.stopPropagation();heroStep(1)" aria-label="Next">›</button>
      ` : ''}
      <div class="hero-content">
        <div class="hero-eyebrow">${eyebrow}</div>
        <h1 class="hero-title">${escapeHtml(getTitle(item))}</h1>
        <div class="hero-meta">
          <span class="rating">${rating}</span>
          ${year ? `<span>${year}</span>` : ''}
          ${genres.map(g => `<span>${g}</span>`).join('')}
          ${runtime ? `<span>${runtime}</span>` : ''}
          ${item._cert ? `<span class="cert">${escapeHtml(item._cert)}</span>` : ''}
          ${type === 'tv' && !genres.length ? `<span>Series</span>` : ''}
        </div>
        <p class="hero-overview">${escapeHtml(item.overview || '')}</p>
        <div class="hero-actions">
          <button class="btn btn-primary" onclick="openTitle(${item.id}, '${type}')">▶ View Details</button>
          <button class="btn btn-secondary" onclick="toggleWatchlist(${item.id}, '${type}', event)">
            ${isInWatchlist(item.id, type) ? '✓ In Watchlist' : '+ Add to Watchlist'}
          </button>
        </div>
        ${dots}
      </div>
    </div>
  `;
  attachHeroSwipe();
  enrichHero(item);
}

function renderGrid(containerId, items) {
  const container = document.getElementById(containerId);
  if (!items || items.length === 0) { container.innerHTML = ''; return; }
  container.innerHTML = items.map(m => cardHtml(m)).join('');
}

function scrollRow(id, dir) {
  const el = document.getElementById(id);
  if (el) el.scrollBy({ left: dir * 560, behavior: 'smooth' });
}

// Full "View all" category page
const CATEGORY_DEFS = {
  trending: { title: 'Trending', sub: 'This Week', path: m => `/trending/${m}/week` },
  new:      { title: 'New Releases', sub: 'Just Added', path: m => m === 'movie' ? '/movie/now_playing' : '/tv/on_the_air' },
  toprated: { title: 'Top Rated', sub: 'Critically Acclaimed', path: m => `/${m}/top_rated` },
};
async function openCategory(kind) {
  const def = CATEGORY_DEFS[kind];
  if (!def) return;
  const media = state.browseMedia;
  state.view = 'category';
  document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
  document.getElementById('view-category').classList.add('active');
  document.querySelectorAll('.nav-btn').forEach(b => b.classList.remove('active'));
  window.scrollTo({ top: 0, behavior: 'smooth' });
  document.getElementById('category-sub').textContent = def.sub + ' · ' + (media === 'movie' ? 'Films' : 'Series');
  document.getElementById('category-title').textContent = def.title;
  const grid = document.getElementById('category-grid');
  grid.innerHTML = '<div class="skeleton"></div>'.repeat(12);
  try {
    const [p1, p2] = await Promise.all([
      tmdb(def.path(media), { page: 1 }),
      tmdb(def.path(media), { page: 2 }),
    ]);
    const all = stamp([...(p1.results || []), ...(p2.results || [])], media).filter(x => x.poster_path);
    const seen = new Set();
    const uniq = all.filter(x => !seen.has(x.id) && seen.add(x.id));
    renderGrid('category-grid', uniq);
  } catch (e) {
    console.error(e);
    grid.innerHTML = '';
    toast('Failed to load');
  }
}

function toggleProfileMenu(e) {
  e.stopPropagation();
  document.getElementById('profile-menu').classList.toggle('open');
}
function closeProfileMenu() {
  const m = document.getElementById('profile-menu');
  if (m) m.classList.remove('open');
}
document.addEventListener('click', closeProfileMenu);

function cardHtml(m, opts = {}) {
  const type = getType(m);
  const poster = m.poster_path ? IMG_POSTER + m.poster_path : null;
  const year = getYear(m);
  const rating = m.vote_average ? m.vote_average.toFixed(1) : null;
  const entry = state.watched.find(w => isSame(w, m.id, type));
  const userRating = opts.userRating || (entry || {}).userRating;

  // TV progress overlay for tracked shows
  let tvOverlay = '';
  if (type === 'tv' && entry && entry.watchedEps) {
    const total = entryAired(entry), w = Math.min(tvWatchedCount(entry), total);
    const pct = total ? Math.round(w / total * 100) : 0;
    const done = total > 0 && w >= total;
    tvOverlay = `
      ${done ? `<div class="card-progress-badge done">✓ Done</div>` : `<div class="card-progress-badge">${w}/${total}</div>`}
      <div class="card-progress"><span style="width:${pct}%"></span></div>`;
  }
  const ratingPos = type === 'tv' ? 'style="left:auto;right:0.5rem;"' : '';
  const clickFn = opts.nav ? 'navTitle' : 'openTitle';

  return `
    <div class="card" onclick="${clickFn}(${m.id}, '${type}')">
      <div class="card-poster">
        ${poster
          ? `<img src="${poster}" alt="${escapeHtml(getTitle(m))}" loading="lazy">`
          : `<div class="card-placeholder">${escapeHtml((getTitle(m) || '?')[0])}</div>`
        }
        ${type === 'tv' ? `<div class="card-type-badge">Series</div>` : ''}
        ${rating ? `<div class="card-rating-badge">${rating}</div>` : ''}
        ${userRating ? `<div class="card-user-rating" ${ratingPos}>My ★ ${userRating}</div>` : ''}
        ${tvOverlay}
      </div>
      <div class="card-title">${escapeHtml(getTitle(m))}</div>
      <div class="card-meta">${year}${opts.role ? ` · <span class="card-role">${escapeHtml(opts.role)}</span>` : ''}</div>
    </div>
  `;
}

// ============================================================
// SEARCH  (multi -> films + series)
// ============================================================
document.getElementById('search-input').addEventListener('input', (e) => {
  const q = e.target.value.trim();
  clearTimeout(state.searchTimeout);
  if (!q) {
    document.getElementById('search-grid').innerHTML = '';
    document.getElementById('search-empty').style.display = 'block';
    return;
  }
  state.searchTimeout = setTimeout(() => doSearch(q), 350);
});

async function doSearch(query) {
  document.getElementById('search-empty').style.display = 'none';
  const grid = document.getElementById('search-grid');
  grid.innerHTML = '<div class="skeleton"></div>'.repeat(6);
  try {
    const data = await tmdb('/search/multi', { query, include_adult: 'false' });
    // keep films, series, and people (actors/directors); drop people with no photo
    const results = (data.results || []).filter(r =>
      r.media_type === 'movie' || r.media_type === 'tv' ||
      (r.media_type === 'person' && r.profile_path)
    );
    if (results.length === 0) {
      grid.innerHTML = '';
      document.getElementById('search-empty').style.display = 'block';
      document.getElementById('search-empty').innerHTML = `
        <div class="empty-icon">∅</div>
        <div class="empty-title">No matches</div>
        <div class="empty-text">No films, series, or people found for "${escapeHtml(query)}". Try a different name.</div>
      `;
      return;
    }
    grid.innerHTML = results.map(r => r.media_type === 'person' ? personCardHtml(r) : cardHtml(r)).join('');
  } catch (e) {
    console.error(e);
    grid.innerHTML = '';
    toast('Search failed');
  }
}

function personCardHtml(p) {
  const photo = p.profile_path ? IMG_POSTER + p.profile_path : null;
  const dept = p.known_for_department === 'Directing' ? 'Director'
    : p.known_for_department === 'Writing' ? 'Writer'
    : p.known_for_department === 'Acting' ? 'Actor'
    : (p.known_for_department || 'Crew');
  return `
    <div class="card person-card" onclick="openPerson(${p.id})">
      <div class="card-poster person-poster">
        ${photo
          ? `<img src="${photo}" alt="${escapeHtml(p.name)}" loading="lazy">`
          : `<div class="card-placeholder">${escapeHtml((p.name || '?')[0])}</div>`}
        <div class="card-type-badge">${dept}</div>
      </div>
      <div class="card-title">${escapeHtml(p.name)}</div>
      <div class="card-meta"><span class="card-role">Person</span></div>
    </div>
  `;
}

// ============================================================
// TRAILERS
// ============================================================
function pickTrailers(videos) {
  const typeRank = { 'Trailer': 0, 'Teaser': 1, 'Clip': 2, 'Featurette': 3 };
  return videos
    .filter(v => v.site === 'YouTube' && v.key)
    .sort((a, b) => {
      if (a.official !== b.official) return a.official ? -1 : 1;
      const ra = typeRank[a.type] ?? 9;
      const rb = typeRank[b.type] ?? 9;
      if (ra !== rb) return ra - rb;
      return (b.published_at || '').localeCompare(a.published_at || '');
    });
}

function playTrailer(key) {
  const wrap = document.getElementById('trailer-wrap');
  if (!wrap) return;
  wrap.innerHTML = `
    <iframe
      src="https://www.youtube-nocookie.com/embed/${key}?autoplay=1&rel=0&modestbranding=1"
      allowfullscreen
      allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
      referrerpolicy="strict-origin-when-cross-origin"
    ></iframe>
    <a href="https://www.youtube.com/watch?v=${key}" target="_blank" rel="noopener" class="trailer-yt-fallback">
      Trailer not playing? Open on YouTube ↗
    </a>
  `;
}

function switchTrailer(idx) {
  if (!state.currentMovie) return;
  const trailers = pickTrailers(state.currentMovie.videos?.results || []);
  const t = trailers[idx];
  if (!t) return;
  state.currentTrailerIdx = idx;
  const section = document.getElementById('trailer-section');
  if (section) section.outerHTML = trailerSectionHtml(state.currentMovie, idx);
}

function trailerSectionHtml(m, idx = 0) {
  const trailers = pickTrailers(m.videos?.results || []);
  const trailer = trailers[idx];
  if (!trailer) return '';
  const thumb = `https://img.youtube.com/vi/${trailer.key}/hqdefault.jpg`;
  const others = trailers.slice(0, 4).map((t, i) =>
    `<button class="chip ${i === idx ? 'active' : ''}" onclick="switchTrailer(${i})">${escapeHtml(t.type)}${t.official ? ' • Official' : ''}</button>`
  ).join('');

  return `
    <div class="modal-section" id="trailer-section">
      <div class="modal-section-title" style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:0.5rem;">
        <span>Trailer</span>
        <a href="https://www.youtube.com/watch?v=${trailer.key}" target="_blank" rel="noopener" style="color:var(--gold);text-decoration:none;font-size:0.7rem;letter-spacing:0.15em;">Open in YouTube ↗</a>
      </div>
      <div class="trailer-wrap" id="trailer-wrap">
        <button class="trailer-thumb" onclick="playTrailer('${trailer.key}')" aria-label="Play trailer">
          <img src="${thumb}" alt="${escapeHtml(trailer.name || 'Trailer')}" onerror="this.style.display='none'">
          <div class="trailer-thumb-overlay"></div>
          <div class="trailer-thumb-inner">
            <div class="trailer-play">▶</div>
            <div class="trailer-thumb-title">${escapeHtml(trailer.name || 'Play Trailer')}</div>
          </div>
        </button>
      </div>
      ${trailers.length > 1 ? `<div class="filter-row" style="margin-top:0.85rem;margin-bottom:0;">${others}</div>` : ''}
    </div>
  `;
}

// ============================================================
// DETAIL MODAL  (films + series + people, with back navigation)
// ============================================================
function openModalShell() {
  const modal = document.getElementById('movie-modal');
  document.getElementById('modal-content').innerHTML = '<div class="loading"><div class="spinner"></div></div>';
  modal.classList.add('active');
  document.body.style.overflow = 'hidden';
}

// External entry (cards, hero, reel) — starts a fresh navigation stack
function openTitle(id, type) {
  type = type || 'movie';
  state.modalStack = [{ kind: 'title', id, type }];
  openModalShell();
  loadTitle(id, type);
}
// In-modal navigation (recommendations, filmography) — pushes onto the stack
function navTitle(id, type) {
  type = type || 'movie';
  state.modalStack.push({ kind: 'title', id, type });
  openModalShell();
  loadTitle(id, type);
}
function openPerson(id) {
  state.modalStack.push({ kind: 'person', id });
  openModalShell();
  loadPerson(id);
}
function modalBack() {
  if (state.modalStack.length < 2) return;
  state.modalStack.pop();
  const top = state.modalStack[state.modalStack.length - 1];
  openModalShell();
  if (top.kind === 'person') loadPerson(top.id);
  else loadTitle(top.id, top.type);
}

async function loadTitle(id, type) {
  state.expandedSeasons = {};
  try {
    const data = await tmdb('/' + type + '/' + id, { append_to_response: 'credits,videos,recommendations,watch/providers' });
    data.media_type = type;
    state.currentMovie = data;
    renderTitleModal(data);
    // Prefetch the season containing the next unwatched episode so Up Next shows its title
    if (type === 'tv') {
      // keep aired-episode count fresh on the entry so cards/Continue Watching stay accurate
      const ent = getWatchedEntry(data.id, 'tv');
      if (ent) {
        ent.airedEpisodes = airedTotal(data);
        const sum = summarize(data, 'tv');
        ent.seasons = sum.seasons; ent.totalEpisodes = sum.totalEpisodes;
        await storageSet('watched', JSON.stringify(state.watched));
      }
      const next = nextUnwatched(getWatchedEntry(data.id, 'tv'), regularSeasons(data), data);
      if (next) {
        const key = data.id + 'x' + next.season;
        if (!state.seasonCache[key]) {
          try {
            const sd = await tmdb('/tv/' + data.id + '/season/' + next.season);
            state.seasonCache[key] = sd.episodes || [];
            if (state.currentMovie && state.currentMovie.id === data.id) refreshTvProgressUI(data.id, 'tv');
          } catch (e) { /* non-fatal */ }
        }
      }
    }
  } catch (e) {
    document.getElementById('modal-content').innerHTML = `<div class="empty"><div class="empty-title">Failed to load</div><div class="empty-text">${escapeHtml(e.message)}</div><button class="btn btn-ghost" onclick="closeModal()">Close</button></div>`;
  }
}

async function loadPerson(id) {
  try {
    const p = await tmdb('/person/' + id, { append_to_response: 'combined_credits' });
    state.currentMovie = null;
    renderPersonModal(p);
  } catch (e) {
    document.getElementById('modal-content').innerHTML = `<div class="empty"><div class="empty-title">Failed to load</div><div class="empty-text">${escapeHtml(e.message)}</div><button class="btn btn-ghost" onclick="closeModal()">Close</button></div>`;
  }
}

function backBtnHtml() {
  return state.modalStack.length > 1 ? `<button class="modal-back" onclick="modalBack()">‹ Back</button>` : '';
}

function renderPersonModal(p) {
  const content = document.getElementById('modal-content');
  const photo = p.profile_path ? IMG_POSTER + p.profile_path : null;
  const dept = p.known_for_department || '';
  const meta = [];
  if (dept) meta.push(dept);
  if (p.birthday) {
    const born = new Date(p.birthday + 'T00:00:00');
    const end = p.deathday ? new Date(p.deathday + 'T00:00:00') : new Date();
    let age = end.getFullYear() - born.getFullYear();
    if (end.getMonth() < born.getMonth() || (end.getMonth() === born.getMonth() && end.getDate() < born.getDate())) age--;
    meta.push(p.deathday ? `${born.getFullYear()}–${new Date(p.deathday).getFullYear()}` : `Age ${age}`);
  }
  if (p.place_of_birth) meta.push(escapeHtml(p.place_of_birth));

  // Build a role-aware filmography from combined credits.
  // Each title is tagged with the person's role; the title is represented by the
  // credit that best matches their primary craft (so a director's films show
  // "Director", not "Producer"), and their own craft is ranked first.
  const cr = p.combined_credits || {};
  const primaryDept = p.known_for_department || 'Acting';
  const JUNK_GENRES = [10767, 10763, 10764]; // talk shows, news, reality
  const isSelf = ch => /^(self|himself|herself|themselves)\b/i.test(ch || '');
  const deptOfJob = job => {
    if (job === 'Director') return 'Directing';
    if (job === 'Writer' || job === 'Screenplay' || job === 'Story') return 'Writing';
    if (job === 'Creator') return 'Creator';
    return 'Production';
  };
  const candidates = [];

  (cr.cast || []).forEach(c => {
    const mt = c.media_type || 'movie';
    if (mt !== 'movie' && mt !== 'tv') return;
    if (!c.poster_path) return;
    if ((c.genre_ids || []).some(g => JUNK_GENRES.includes(g))) return;
    if (isSelf(c.character)) return;
    if (mt === 'tv' && c.episode_count != null && c.episode_count < 2) return; // guest spot
    if (mt === 'movie' && c.order != null && c.order > 12) return;             // background role
    candidates.push({ ...c, _dept: 'Acting', _role: c.character ? `as ${c.character}` : 'Actor' });
  });
  (cr.crew || []).forEach(c => {
    const mt = c.media_type || 'movie';
    if (mt !== 'movie' && mt !== 'tv') return;
    if (!c.poster_path) return;
    if (!['Director', 'Writer', 'Screenplay', 'Story', 'Creator'].includes(c.job)) return;
    if ((c.genre_ids || []).some(g => JUNK_GENRES.includes(g))) return;
    candidates.push({ ...c, _dept: deptOfJob(c.job), _role: c.job === 'Screenplay' ? 'Writer' : c.job });
  });

  // Which credit best represents a title for THIS person
  const rolePri = { Director: 50, Creator: 45, Writer: 30, Screenplay: 30, Story: 25 };
  const credScore = it => (it._dept === primaryDept ? 1000 : 0) + (rolePri[it.job] || (it._dept === 'Acting' ? 20 : 10));

  const seen = {};
  candidates.forEach(it => {
    const key = (it.media_type || 'movie') + '-' + it.id;
    const prev = seen[key];
    if (!prev || credScore(it) > credScore(prev) ||
        (credScore(it) === credScore(prev) && (it.popularity || 0) > (prev.popularity || 0))) {
      seen[key] = it;
    }
  });

  const films = Object.values(seen).sort((a, b) => {
    const am = a._dept === primaryDept ? 1 : 0, bm = b._dept === primaryDept ? 1 : 0;
    if (am !== bm) return bm - am;            // their own craft first
    return (b.popularity || 0) - (a.popularity || 0);
  }).slice(0, 18);

  content.innerHTML = `
    <button class="modal-close" onclick="closeModal()">✕</button>
    ${backBtnHtml()}
    <div class="person-body">
      <div class="person-header">
        <div class="person-photo">
          ${photo ? `<img src="${photo}" alt="${escapeHtml(p.name)}">` : `<div class="ph">${escapeHtml((p.name || '?')[0])}</div>`}
        </div>
        <div class="person-info">
          <h1 class="modal-title">${escapeHtml(p.name)}</h1>
          ${meta.length ? `<div class="modal-meta">${meta.map(m => `<span>${m}</span>`).join('')}</div>` : ''}
          ${p.biography ? `<p class="person-bio">${escapeHtml(p.biography.split('\n\n').slice(0, 2).join('\n\n'))}</p>` : ''}
        </div>
      </div>
      ${films.length ? `
        <div class="modal-section">
          <div class="modal-section-title">Known For</div>
          <div class="grid">
            ${films.map(f => cardHtml(f, { nav: true, role: f._role })).join('')}
          </div>
        </div>
      ` : '<p style="color:var(--text-muted);">No filmography available.</p>'}
    </div>
  `;
}

function renderTitleModal(m) {
  const content = document.getElementById('modal-content');
  const type = getType(m);
  const isTV = type === 'tv';
  const title = getTitle(m);
  const backdrop = m.backdrop_path ? IMG_BACKDROP + m.backdrop_path : '';
  const poster = m.poster_path ? IMG_POSTER + m.poster_path : null;
  const year = getYear(m);
  const rating = m.vote_average ? m.vote_average.toFixed(1) : 'N/A';

  let lengthLabel = '';
  if (isTV) {
    const s = m.number_of_seasons, ep = m.number_of_episodes, parts = [];
    if (s) parts.push(`${s} Season${s > 1 ? 's' : ''}`);
    if (ep) parts.push(`${ep} Episode${ep > 1 ? 's' : ''}`);
    lengthLabel = parts.join(' • ');
  } else {
    lengthLabel = m.runtime ? `${Math.floor(m.runtime / 60)}h ${m.runtime % 60}m` : '';
  }

  const maker = isTV
    ? ((m.created_by || [])[0] || null)
    : ((m.credits?.crew || []).find(c => c.job === 'Director') || null);
  const makerLabel = isTV ? 'Created by' : 'Dir.';

  const cast = (m.credits?.cast || []).slice(0, 10);
  const inWatchlist = isInWatchlist(m.id, type);
  const entry = getWatchedEntry(m.id, type);

  // Watched button differs by type
  const watchedBtn = isTV
    ? `<button class="btn ${entry ? 'btn-secondary' : 'btn-ghost'}" id="tv-watch-btn" onclick="toggleWatched(${m.id}, 'tv', event)">
         ${entry ? '✓ In Watched' : '✓ Mark All Watched'}
       </button>`
    : `<button class="btn ${entry ? 'btn-secondary' : 'btn-ghost'}" onclick="toggleWatched(${m.id}, 'movie', event)">
         ${entry ? '✓ Watched' : '✓ Mark as Watched'}
       </button>`;

  content.innerHTML = `
    <button class="modal-close" onclick="closeModal()">✕</button>
    ${backBtnHtml()}
    <div class="modal-backdrop-img" style="background-image:url('${backdrop}')"></div>
    <div class="modal-body">
      <div class="modal-header">
        <div class="modal-poster">
          ${poster
            ? `<img src="${poster}" alt="${escapeHtml(title)}">`
            : `<div class="card-placeholder">${escapeHtml((title || '?')[0])}</div>`
          }
        </div>
        <div class="modal-info">
          <h1 class="modal-title">${escapeHtml(title)}</h1>
          ${m.tagline ? `<div class="modal-tagline">"${escapeHtml(m.tagline)}"</div>` : ''}
          <div class="modal-meta">
            <span class="rating">★ ${rating}</span>
            ${year ? `<span>${year}</span>` : ''}
            ${lengthLabel ? `<span>${lengthLabel}</span>` : ''}
            ${maker ? `<span class="link" onclick="openPerson(${maker.id})">${makerLabel} ${escapeHtml(maker.name)}</span>` : ''}
            <span class="genre-tag">${isTV ? 'Series' : 'Film'}</span>
            ${(m.genres || []).map(g => `<span class="genre-tag">${escapeHtml(g.name)}</span>`).join('')}
          </div>
          <div class="modal-actions">
            <button class="btn ${inWatchlist ? 'btn-secondary' : 'btn-primary'}" onclick="toggleWatchlist(${m.id}, '${type}', event, true)">
              ${inWatchlist ? '✓ In Watchlist' : '+ Add to Watchlist'}
            </button>
            ${watchedBtn}
            <button class="btn btn-ghost" onclick="toggleListMenu(event)">+ List</button>
          </div>
          <div class="list-menu" id="list-menu">
            <div class="list-menu-title">Add to a list</div>
            <div id="list-menu-items">${listPickerItemsHtml(m.id, type)}</div>
            <div class="list-menu-new">
              <input id="new-list-name" class="auth-input list-new-input" placeholder="New list name…" onkeydown="if(event.key==='Enter'){createListFromInput(${m.id}, '${type}')}">
              <button class="btn btn-primary" onclick="createListFromInput(${m.id}, '${type}')">Create</button>
            </div>
          </div>
          ${entry ? `
            <div class="rating-row">
              <span class="rating-label">Your Rating</span>
              <div class="stars-input" id="user-stars">
                ${[1,2,3,4,5,6,7,8,9,10].map(n =>
                  `<button class="star ${entry.userRating >= n ? 'active' : ''}" data-val="${n}" onclick="rateTitle(${m.id}, '${type}', ${n})">★</button>`
                ).join('')}
              </div>
              <span style="color:var(--gold);font-weight:600;font-size:0.95rem;">${entry.userRating || '–'}/10</span>
            </div>
          ` : ''}
        </div>
      </div>

      ${isTV ? `
        <div class="modal-section">
          <div class="modal-section-title">Progress</div>
          <div id="tv-progress">${tvProgressInner(entry, m)}</div>
        </div>
      ` : ''}

      ${m.overview ? `
        <div class="modal-section">
          <div class="modal-section-title">Synopsis</div>
          <p class="modal-overview">${escapeHtml(m.overview)}</p>
        </div>
      ` : ''}

      ${watchProvidersHtml(m)}

      ${isTV ? renderTvSeasons(m) : ''}

      ${trailerSectionHtml(m, 0)}

      ${cast.length ? `
        <div class="modal-section">
          <div class="modal-section-title">Cast</div>
          <div class="cast-grid">
            ${cast.map(c => `
              <div class="cast-member" onclick="openPerson(${c.id})">
                <div class="cast-photo">
                  ${c.profile_path
                    ? `<img src="${IMG_PROFILE}${c.profile_path}" alt="${escapeHtml(c.name)}" loading="lazy">`
                    : `<div class="placeholder">${escapeHtml((c.name||'?')[0])}</div>`
                  }
                </div>
                <div class="cast-name">${escapeHtml(c.name)}</div>
                <div class="cast-character">${escapeHtml(c.character || '')}</div>
              </div>
            `).join('')}
          </div>
        </div>
      ` : ''}

      ${recsHtml(m, type)}
    </div>
  `;
}

function watchProvidersHtml(m) {
  const all = m['watch/providers'] && m['watch/providers'].results;
  if (!all) return '';
  // Prefer the user's region (India), fall back to US, then anything available.
  const region = all.IN || all.US || all[Object.keys(all)[0]];
  if (!region) return '';
  // flatrate = subscription streaming; rent / buy = paid. Show streaming first.
  const groups = [
    { label: 'Stream', list: region.flatrate },
    { label: 'Rent', list: region.rent },
    { label: 'Buy', list: region.buy },
  ].filter(g => g.list && g.list.length);
  if (!groups.length) return '';
  const seen = new Set();
  const chip = p => {
    if (seen.has(p.provider_id)) return '';
    seen.add(p.provider_id);
    return `<div class="wp-logo" title="${escapeHtml(p.provider_name)}">
      <img src="${IMG_BASE}original${p.logo_path}" alt="${escapeHtml(p.provider_name)}" loading="lazy">
    </div>`;
  };
  return `
    <div class="modal-section">
      <div class="modal-section-title">Where to Watch <span class="wp-region">India</span></div>
      ${groups.map(g => `
        <div class="wp-row">
          <span class="wp-label">${g.label}</span>
          <div class="wp-logos">${g.list.map(chip).join('')}</div>
        </div>
      `).join('')}
      <div class="wp-note">Availability via JustWatch · tap a title's streaming app to watch there</div>
    </div>
  `;
}

function recsHtml(m, type) {
  const recs = stamp((m.recommendations && m.recommendations.results) || [], type)
    .filter(r => r.poster_path)
    .slice(0, 12);
  if (!recs.length) return '';
  return `
    <div class="modal-section">
      <div class="modal-section-title">More Like This</div>
      <div class="hscroll">
        ${recs.map(r => cardHtml(r, { nav: true })).join('')}
      </div>
    </div>
  `;
}

function closeModal() {
  document.getElementById('movie-modal').classList.remove('active');
  // Wipe the content so any playing trailer (YouTube iframe) is destroyed and stops.
  document.getElementById('modal-content').innerHTML = '';
  document.body.style.overflow = '';
  state.currentMovie = null;
  state.expandedSeasons = {};
  state.modalStack = [];
}

// ============================================================
// TV: PROGRESS + SEASONS + EPISODES
// ============================================================
function regularSeasons(m) {
  return (m.seasons || [])
    .filter(s => s.season_number >= 1 && s.episode_count > 0)
    .sort((a, b) => a.season_number - b.season_number);
}

// ---- Air-date awareness ----
// Returns true if a date string is on/before today, false if future, null if unknown.
function isAiredDate(dateStr) {
  if (!dateStr) return null;
  const d = new Date(dateStr + 'T00:00:00');
  if (isNaN(d)) return null;
  const today = new Date(); today.setHours(0, 0, 0, 0);
  return d <= today;
}
function leq(s1, e1, s2, e2) { return s1 < s2 || (s1 === s2 && e1 <= e2); }

// The latest aired episode boundary, from TMDB's last_episode_to_air.
function airedBoundary(m) {
  const le = m && m.last_episode_to_air;
  if (le && le.season_number != null && le.episode_number != null) {
    return { s: le.season_number, e: le.episode_number };
  }
  return null;
}
// How many episodes of a season have aired (boundary-based, cache-independent).
function airedCountInSeason(m, s) {
  const b = airedBoundary(m);
  if (!b) return s.episode_count; // no info -> assume all announced have aired (legacy)
  if (s.season_number < b.s) return s.episode_count;
  if (s.season_number > b.s) return 0;
  return Math.min(s.episode_count, b.e);
}
function airedTotal(m) {
  return regularSeasons(m).reduce((a, s) => a + airedCountInSeason(m, s), 0);
}
// Is a specific episode aired? Prefer its own air_date, fall back to the boundary.
function episodeRowAired(m, n, ep) {
  const a = isAiredDate(ep.air_date);
  if (a !== null) return a;
  const b = airedBoundary(m);
  if (b) return leq(n, ep.episode_number, b.s, b.e);
  return true;
}
// Count of watched episodes that have actually aired (clamps legacy over-marking).
function watchedAiredCount(entry, m) {
  if (!entry || !entry.watchedEps) return 0;
  const b = airedBoundary(m);
  if (!b) return tvWatchedCount(entry);
  let c = 0;
  for (const k of Object.keys(entry.watchedEps)) {
    const parts = k.split('x'); const s = +parts[0], e = +parts[1];
    if (leq(s, e, b.s, b.e)) c++;
  }
  return c;
}
// Aired episode total for a stored entry (uses cached airedEpisodes, else announced total).
function entryAired(entry) {
  return entry.airedEpisodes != null ? entry.airedEpisodes : tvTotal(entry);
}

// Next unwatched episode that has ALREADY AIRED. Stops at the first unaired episode
// (so a show you're current on returns null = caught up, not "go watch the future").
function nextUnwatched(entry, seasons, m) {
  const eps = (entry && entry.watchedEps) || {};
  for (const s of seasons) {
    const aired = m ? airedCountInSeason(m, s) : s.episode_count;
    for (let e = 1; e <= s.episode_count; e++) {
      if (e > aired) return null; // reached unaired territory
      if (!eps[epKey(s.season_number, e)]) return { season: s.season_number, episode: e };
    }
  }
  return null;
}

function episodeNameFromCache(showId, season, ep) {
  const cached = state.seasonCache[showId + 'x' + season];
  if (!cached) return '';
  const found = cached.find(x => x.episode_number === ep);
  return found ? (found.name || '') : '';
}

function relAir(dateStr) {
  if (!dateStr) return '';
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const d = new Date(dateStr + 'T00:00:00');
  if (isNaN(d)) return '';
  const diff = Math.round((d - today) / 86400000);
  if (diff === 0) return 'airs today';
  if (diff === 1) return 'airs tomorrow';
  if (diff > 1) return `airs in ${diff} days`;
  if (diff === -1) return 'aired yesterday';
  return `aired ${Math.abs(diff)} days ago`;
}

function tvProgressInner(entry, m) {
  const seasons = m ? regularSeasons(m) : [];
  const next = nextUnwatched(entry, seasons, m);
  const aired = m ? airedTotal(m) : (entry ? tvTotal(entry) : 0);
  const announced = m ? seasons.reduce((a, s) => a + s.episode_count, 0) : (entry ? tvTotal(entry) : 0);
  const wAired = entry ? watchedAiredCount(entry, m) : 0;
  let upNext = '';

  if (next) {
    const started = entry && tvWatchedCount(entry) > 0;
    const epName = m ? episodeNameFromCache(m.id, next.season, next.episode) : '';
    upNext = `
      <div class="upnext">
        <div class="upnext-lead">${started ? 'Up Next' : 'Start With'}</div>
        <div class="upnext-ep">S${next.season} · E${next.episode}${epName ? ` — ${escapeHtml(epName)}` : ''}</div>
        <button class="btn btn-primary" style="padding:0.55rem 1.1rem;margin-top:0.7rem;" onclick="markUpNext(${m ? m.id : 0})">✓ Mark Watched</button>
      </div>`;
  } else if (entry) {
    const air = m && m.next_episode_to_air;
    const allDone = aired >= announced; // nothing left unaired
    let line = '';
    if (air) line = `<div class="upnext-ep">Next: S${air.season_number} · E${air.episode_number} — ${relAir(air.air_date)}</div>`;
    else if (m && (m.status === 'Ended' || m.status === 'Canceled')) line = `<div class="upnext-ep" style="color:var(--text-muted);">Series ${m.status.toLowerCase()}</div>`;
    const lead = (!air && allDone) ? '✓ Completed the series' : '✓ All caught up';
    upNext = `<div class="upnext caught-up"><div class="upnext-lead">${lead}</div>${line}</div>`;
  }

  let bar;
  if (entry) {
    const pct = aired ? Math.round(wAired / aired * 100) : 0;
    const allDone = aired >= announced;
    const caughtUp = aired > 0 && wAired >= aired;
    const st = caughtUp ? (allDone ? 'completed' : 'caughtup') : 'watching';
    const stLabel = st === 'completed' ? 'Completed' : (st === 'caughtup' ? 'Caught Up' : 'Watching');
    const totalNote = announced > aired ? ` <span style="color:var(--text-dim);">(${announced} total)</span>` : '';
    bar = `
      <div class="tv-progress-row">
        <div class="progress-bar"><div class="progress-fill" style="width:${pct}%"></div></div>
        <span class="tv-progress-text">${wAired}/${aired} aired · ${pct}%${totalNote}</span>
        <span class="status-chip ${st}">${stLabel}</span>
      </div>
      <div class="tv-progress-actions">
        ${!caughtUp ? `<button class="chip" onclick="markAllWatched(${entry.id}, '${entry.media_type}')">Mark all aired watched</button>` : ''}
        <button class="chip" onclick="clearTv(${entry.id}, '${entry.media_type}')">Clear progress</button>
      </div>`;
  } else {
    bar = `<div class="tv-progress-empty">Not started — mark the first episode above, or check episodes below to track your progress.</div>`;
  }
  return upNext + bar;
}

function ensureWatchedEntry(showId, type) {
  let entry = getWatchedEntry(showId, type);
  if (!entry) {
    const item = (state.currentMovie && isSame(state.currentMovie, showId, type)) ? state.currentMovie : null;
    if (!item) return null;
    entry = newWatchedEntry(item, type);
    const sum = summarize(item, type);
    entry.seasons = sum.seasons;
    entry.totalEpisodes = sum.totalEpisodes;
    entry.airedEpisodes = airedTotal(item);
    state.watched.unshift(entry);
    if (isInWatchlist(showId, type)) {
      state.watchlist = state.watchlist.filter(m => !isSame(m, showId, type));
    }
  }
  if (!entry.watchedEps) entry.watchedEps = {};
  return entry;
}

async function markUpNext(showId) {
  if (!state.currentMovie || state.currentMovie.id !== showId) return;
  const next = nextUnwatched(getWatchedEntry(showId, 'tv'), regularSeasons(state.currentMovie), state.currentMovie);
  if (!next) return;
  const entry = ensureWatchedEntry(showId, 'tv');
  if (!entry) return;
  entry.watchedEps[epKey(next.season, next.episode)] = 1;
  await storageSet('watchlist', JSON.stringify(state.watchlist));
  await storageSet('watched', JSON.stringify(state.watched));
  renderTitleModal(state.currentMovie);
  updateWatchedView();
  updateWatchlistView();
}

async function markUpTo(showId, season, ep) {
  if (!state.currentMovie || state.currentMovie.id !== showId) return;
  const entry = ensureWatchedEntry(showId, 'tv');
  if (!entry) return;
  for (const s of regularSeasons(state.currentMovie)) {
    if (s.season_number < season) { for (let e = 1; e <= s.episode_count; e++) entry.watchedEps[epKey(s.season_number, e)] = 1; }
    else if (s.season_number === season) { for (let e = 1; e <= ep; e++) entry.watchedEps[epKey(season, e)] = 1; }
  }
  await storageSet('watchlist', JSON.stringify(state.watchlist));
  await storageSet('watched', JSON.stringify(state.watched));
  toast(`Marked through S${season} · E${ep}`);
  renderTitleModal(state.currentMovie);
  updateWatchedView();
  updateWatchlistView();
}

async function markSeason(showId, season) {
  if (!state.currentMovie || state.currentMovie.id !== showId) return;
  const meta = regularSeasons(state.currentMovie).find(s => s.season_number === season);
  if (!meta) return;
  const aired = airedCountInSeason(state.currentMovie, meta);
  if (aired === 0) { toast('No aired episodes yet'); return; }
  const entry = ensureWatchedEntry(showId, 'tv');
  if (!entry) return;
  const allOn = seasonWatchedCount(entry, season) >= aired;
  for (let e = 1; e <= aired; e++) {
    const k = epKey(season, e);
    if (allOn) delete entry.watchedEps[k]; else entry.watchedEps[k] = 1;
  }
  if (tvWatchedCount(entry) === 0) state.watched = state.watched.filter(w => !isSame(w, showId, 'tv'));
  await storageSet('watchlist', JSON.stringify(state.watchlist));
  await storageSet('watched', JSON.stringify(state.watched));
  toast(allOn ? `Cleared Season ${season}` : `Marked Season ${season} watched`);
  renderTitleModal(state.currentMovie);
  updateWatchedView();
  updateWatchlistView();
}

function renderTvSeasons(m) {
  const entry = getWatchedEntry(m.id, 'tv');
  const seasons = (m.seasons || []).filter(s => s.season_number >= 1 && s.episode_count > 0);
  if (!seasons.length) return '';
  return `
    <div class="modal-section">
      <div class="modal-section-title">Seasons</div>
      <div class="season-list" id="tv-seasons">
        ${seasons.map(s => seasonItemHtml(m, s, entry)).join('')}
      </div>
    </div>
  `;
}

function seasonItemHtml(m, s, entry) {
  const showId = m.id;
  const n = s.season_number;
  const open = !!state.expandedSeasons[n];
  const eps = state.seasonCache[showId + 'x' + n];
  const aired = airedCountInSeason(m, s);
  const watched = seasonWatchedCount(entry, n);
  const markLabel = aired > 0 ? (watched >= aired ? 'Clear' : 'Mark all') : '';
  return `
    <div class="season-item ${open ? 'open' : ''}" data-season="${n}">
      <div class="season-header" onclick="toggleSeason(${showId}, ${n})">
        <span class="season-chevron">▶</span>
        <span class="season-name">${escapeHtml(s.name || ('Season ' + n))}</span>
        <span class="season-count">${watched}/${aired}${aired < s.episode_count ? ` <span style="color:var(--text-dim)">aired</span>` : ''}</span>
        ${markLabel ? `<button class="season-mark" onclick="event.stopPropagation(); markSeason(${showId}, ${n})">${markLabel}</button>` : ''}
      </div>
      <div class="episode-list" id="season-eps-${n}">
        ${open ? (eps ? renderEpisodeRows(showId, n, eps, entry, m) : `<div class="season-loading">Loading episodes…</div>`) : ''}
      </div>
    </div>
  `;
}

function renderEpisodeRows(showId, n, eps, entry, m) {
  return eps.map(ep => {
    const k = epKey(n, ep.episode_number);
    const checked = entry && entry.watchedEps && entry.watchedEps[k];
    const aired = m ? episodeRowAired(m, n, ep) : true;
    const still = ep.still_path ? IMG_STILL + ep.still_path : null;
    const rt = formatRuntime(ep.runtime);
    const air = formatAirDate(ep.air_date);
    const rating = ep.vote_average ? ep.vote_average.toFixed(1) : '';

    if (!aired) {
      // Upcoming — not watchable yet
      return `
        <div class="episode upcoming">
          <div class="ep-thumb">
            ${still ? `<img src="${still}" alt="" loading="lazy">` : `<div class="ph">${ep.episode_number}</div>`}
          </div>
          <div class="ep-main">
            <div class="ep-headline">
              <span class="ep-num2">E${ep.episode_number}</span>
              <span class="ep-title">${escapeHtml(ep.name || ('Episode ' + ep.episode_number))}</span>
            </div>
            ${ep.overview ? `<div class="ep-overview">${escapeHtml(ep.overview)}</div>` : ''}
            <div class="ep-meta2">
              <span class="ep-upcoming-tag">Upcoming${air ? ` · ${relAir(ep.air_date)}` : ''}</span>
            </div>
          </div>
        </div>`;
    }

    return `
      <div class="episode ${checked ? 'checked' : ''}" onclick="toggleEpisode(event, ${showId}, ${n}, ${ep.episode_number})">
        <div class="ep-thumb">
          ${still
            ? `<img src="${still}" alt="" loading="lazy">`
            : `<div class="ph">${ep.episode_number}</div>`}
          <div class="ep-thumb-check">✓</div>
          ${rt ? `<span class="ep-runtime-badge">${rt}</span>` : ''}
        </div>
        <div class="ep-main">
          <div class="ep-headline">
            <span class="ep-num2">E${ep.episode_number}</span>
            <span class="ep-title">${escapeHtml(ep.name || ('Episode ' + ep.episode_number))}</span>
          </div>
          ${ep.overview ? `<div class="ep-overview">${escapeHtml(ep.overview)}</div>` : ''}
          <div class="ep-meta2">
            ${air ? `<span>${air}</span>` : ''}
            ${rating ? `<span>★ ${rating}</span>` : ''}
            <span class="ep-uphere" onclick="event.stopPropagation(); markUpTo(${showId}, ${n}, ${ep.episode_number})">⤓ up to here</span>
          </div>
        </div>
      </div>
    `;
  }).join('');
}

function formatRuntime(min) {
  if (!min) return '';
  const h = Math.floor(min / 60), m = min % 60;
  return h ? `${h}h ${m}m` : `${m}m`;
}

function formatAirDate(d) {
  if (!d) return '';
  const dt = new Date(d + 'T00:00:00');
  if (isNaN(dt)) return d;
  return dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

async function toggleSeason(showId, n) {
  state.expandedSeasons[n] = !state.expandedSeasons[n];
  const key = showId + 'x' + n;
  if (state.expandedSeasons[n] && !state.seasonCache[key]) {
    rerenderSeasons();   // show "Loading…"
    try {
      const data = await tmdb('/tv/' + showId + '/season/' + n);
      state.seasonCache[key] = data.episodes || [];
    } catch (e) {
      state.seasonCache[key] = [];
      toast('Could not load episodes');
    }
  }
  rerenderSeasons();
}

function rerenderSeasons() {
  if (!state.currentMovie) return;
  const wrap = document.getElementById('tv-seasons');
  if (!wrap) return;
  const entry = getWatchedEntry(state.currentMovie.id, 'tv');
  const seasons = (state.currentMovie.seasons || []).filter(s => s.season_number >= 1 && s.episode_count > 0);
  wrap.innerHTML = seasons.map(s => seasonItemHtml(state.currentMovie, s, entry)).join('');
}

async function toggleEpisode(ev, showId, n, e) {
  if (ev) ev.stopPropagation();
  let entry = getWatchedEntry(showId, 'tv');
  if (!entry) {
    const item = (state.currentMovie && isSame(state.currentMovie, showId, 'tv'))
      ? state.currentMovie : await fetchSummary(showId, 'tv');
    if (!item) return;
    entry = newWatchedEntry(item, 'tv');
    state.watched.unshift(entry);
    if (isInWatchlist(showId, 'tv')) {
      state.watchlist = state.watchlist.filter(m => !isSame(m, showId, 'tv'));
      await storageSet('watchlist', JSON.stringify(state.watchlist));
    }
  }
  if (!entry.watchedEps) entry.watchedEps = {};
  const k = epKey(n, e);
  const nowChecked = !entry.watchedEps[k];
  if (nowChecked) entry.watchedEps[k] = 1; else delete entry.watchedEps[k];
  if (ev && ev.currentTarget) ev.currentTarget.classList.toggle('checked', nowChecked);

  // dropping to zero removes the show from Watched entirely
  if (tvWatchedCount(entry) === 0) {
    state.watched = state.watched.filter(w => !isSame(w, showId, 'tv'));
  }
  await storageSet('watched', JSON.stringify(state.watched));
  refreshTvProgressUI(showId, 'tv');
  updateWatchedView();
  updateWatchlistView();
}

function refreshTvProgressUI(showId, type) {
  const entry = getWatchedEntry(showId, type);
  const prog = document.getElementById('tv-progress');
  if (prog) prog.innerHTML = tvProgressInner(entry, state.currentMovie);
  const btn = document.getElementById('tv-watch-btn');
  if (btn) {
    const inW = !!entry;
    btn.className = 'btn ' + (inW ? 'btn-secondary' : 'btn-ghost');
    btn.textContent = inW ? '✓ In Watched' : '✓ Mark All Watched';
  }
  document.querySelectorAll('#tv-seasons .season-item').forEach(si => {
    const n = parseInt(si.dataset.season);
    const cnt = si.querySelector('.season-count');
    const meta = state.currentMovie && (state.currentMovie.seasons || []).find(s => s.season_number === n);
    if (cnt && meta) {
      const aired = airedCountInSeason(state.currentMovie, meta);
      cnt.innerHTML = seasonWatchedCount(entry, n) + '/' + aired + (aired < meta.episode_count ? ' <span style="color:var(--text-dim)">aired</span>' : '');
    }
  });
}

async function markAllWatched(showId, type) {
  const item = (state.currentMovie && isSame(state.currentMovie, showId, type))
    ? state.currentMovie : await fetchSummary(showId, type);
  if (!item) return;
  let entry = getWatchedEntry(showId, type);
  if (!entry) {
    entry = newWatchedEntry(item, type);
    state.watched.unshift(entry);
    if (isInWatchlist(showId, type)) {
      state.watchlist = state.watchlist.filter(m => !isSame(m, showId, type));
      await storageSet('watchlist', JSON.stringify(state.watchlist));
    }
  }
  const sum = summarize(item, type);
  entry.seasons = sum.seasons;
  entry.totalEpisodes = sum.totalEpisodes;
  entry.airedEpisodes = airedTotal(item);
  entry.watchedEps = {};
  regularSeasons(item).forEach(s => {
    const aired = airedCountInSeason(item, s);
    for (let e = 1; e <= aired; e++) entry.watchedEps[epKey(s.season_number, e)] = 1;
  });
  await storageSet('watched', JSON.stringify(state.watched));
  toast('Marked all aired episodes watched');
  renderTitleModal(state.currentMovie);
  updateWatchedView();
  updateWatchlistView();
}

async function clearTv(showId, type) {
  state.watched = state.watched.filter(w => !isSame(w, showId, type));
  await storageSet('watched', JSON.stringify(state.watched));
  toast('Progress cleared');
  if (state.currentMovie && isSame(state.currentMovie, showId, type)) renderTitleModal(state.currentMovie);
  updateWatchedView();
  updateWatchlistView();
}

// ============================================================
// WATCHLIST
// ============================================================
function isInWatchlist(id, type) {
  return state.watchlist.some(m => isSame(m, id, type));
}

async function toggleWatchlist(id, type, ev, fromModal) {
  if (ev) ev.stopPropagation();
  type = type || 'movie';
  let item = (state.currentMovie && isSame(state.currentMovie, id, type))
    ? state.currentMovie
    : await fetchSummary(id, type);
  if (!item) return;

  if (isInWatchlist(id, type)) {
    state.watchlist = state.watchlist.filter(m => !isSame(m, id, type));
    toast('Removed from watchlist');
  } else {
    state.watchlist.unshift(summarize(item, type));
    toast('Added to watchlist');
  }
  await storageSet('watchlist', JSON.stringify(state.watchlist));
  updateWatchlistView();
  if (fromModal) renderTitleModal(state.currentMovie);

  if (state.view === 'browse' && state.heroItem && isSame(state.heroItem, id, type)) {
    const heroBtn = document.querySelector('.hero-actions .btn-secondary');
    if (heroBtn) heroBtn.textContent = isInWatchlist(id, type) ? '✓ In Watchlist' : '+ Add to Watchlist';
  }
}

async function fetchSummary(id, type) {
  try {
    const data = await tmdb('/' + (type || 'movie') + '/' + id);
    data.media_type = type || 'movie';
    return data;
  } catch (e) {
    return null;
  }
}

// ============================================================
// LISTS — custom user lists, stored in the Supabase `lists` table
// ============================================================
async function loadLists() {
  state.lists = [];
  if (!supa || !state.user) return;
  try {
    const { data, error } = await supa.from('lists')
      .select('id,name,items,created_at')
      .eq('user_id', state.user.id)
      .order('created_at', { ascending: true });
    if (error) throw error;
    state.lists = data || [];
  } catch (e) { console.error('Load lists failed:', e); state.lists = []; }
}

async function createList(name) {
  name = (name || '').trim();
  if (!name || !supa || !state.user) return null;
  try {
    const { data, error } = await supa.from('lists')
      .insert({ user_id: state.user.id, name, items: [] })
      .select().single();
    if (error) throw error;
    state.lists.push(data);
    return data;
  } catch (e) { console.error(e); toast('Could not create list'); return null; }
}

async function deleteList(id) {
  if (!confirm('Delete this list? Your titles stay in your library — only the list is removed.')) return;
  try {
    const { error } = await supa.from('lists').delete().eq('id', id);
    if (error) throw error;
    state.lists = state.lists.filter(l => l.id !== id);
    updateListsView();
    toast('List deleted');
  } catch (e) { console.error(e); toast('Could not delete list'); }
}

async function saveListItems(list) {
  try {
    const { error } = await supa.from('lists').update({ items: list.items }).eq('id', list.id);
    if (error) throw error;
  } catch (e) { console.error(e); toast('Save failed'); }
}

function listHas(list, id, type) {
  return (list.items || []).some(it => isSame(it, id, type));
}

async function toggleInList(listId, id, type) {
  const list = state.lists.find(l => l.id === listId);
  if (!list) return;
  const item = (state.currentMovie && isSame(state.currentMovie, id, type))
    ? state.currentMovie : await fetchSummary(id, type);
  if (!item) return;
  list.items = list.items || [];
  if (listHas(list, id, type)) {
    list.items = list.items.filter(it => !isSame(it, id, type));
  } else {
    list.items.unshift(summarize(item, type));
  }
  await saveListItems(list);
  renderListPicker(id, type);
  if (state.view === 'lists') updateListsView();
}

// ---- "Add to list" picker (shown inside the title modal) ----
function listPickerItemsHtml(id, type) {
  if (!state.lists.length) return `<div class="list-menu-empty">No lists yet — create one below.</div>`;
  return state.lists.map(l => `
    <label class="list-check">
      <input type="checkbox" ${listHas(l, id, type) ? 'checked' : ''} onchange="toggleInList('${l.id}', ${id}, '${type}')">
      <span class="list-check-name">${escapeHtml(l.name)}</span>
      <span class="list-check-count">${(l.items || []).length}</span>
    </label>`).join('');
}
function renderListPicker(id, type) {
  const el = document.getElementById('list-menu-items');
  if (el) el.innerHTML = listPickerItemsHtml(id, type);
}
function toggleListMenu(ev) {
  if (ev) ev.stopPropagation();
  const m = document.getElementById('list-menu');
  if (m) m.classList.toggle('open');
}
async function createListFromInput(id, type) {
  const inp = document.getElementById('new-list-name');
  if (!inp) return;
  const name = inp.value.trim();
  if (!name) return;
  const list = await createList(name);
  inp.value = '';
  if (list) await toggleInList(list.id, parseInt(id, 10), type);
  renderListPicker(parseInt(id, 10), type);
}

// ---- Lists view (the Lists tab) ----
function createListPrompt() {
  const name = prompt('Name your new list:');
  if (name && name.trim()) createList(name.trim()).then(() => updateListsView());
}
function updateListsView() {
  const wrap = document.getElementById('lists-container');
  if (!wrap) return;
  if (!state.lists.length) {
    wrap.innerHTML = `
      <div class="empty">
        <div class="empty-icon">≣</div>
        <div class="empty-title">No lists yet</div>
        <div class="empty-text">Make lists like “Comfort movies” or “Watch with friends,” then add titles from any film or show using the “+ List” button.</div>
      </div>`;
    return;
  }
  wrap.innerHTML = state.lists.map(l => {
    const items = l.items || [];
    return `
      <div class="list-block">
        <div class="list-block-head">
          <div>
            <h3 class="list-block-name">${escapeHtml(l.name)}</h3>
            <span class="list-block-count">${items.length} title${items.length === 1 ? '' : 's'}</span>
          </div>
          <button class="list-del" onclick="deleteList('${l.id}')" title="Delete list">Delete</button>
        </div>
        ${items.length
          ? `<div class="row">${items.map(it => cardHtml(it)).join('')}</div>`
          : `<div class="list-empty-row">Empty — open any title and tap “+ List” to add it here.</div>`}
      </div>`;
  }).join('');
}

function newWatchedEntry(item, type) {
  const s = summarize(item, type);
  s.userRating = 0;
  s.watchedAt = Date.now();
  if (type === 'tv') s.watchedEps = {};
  return s;
}

function summarize(m, type) {
  type = type || getType(m);
  const base = {
    id: m.id,
    media_type: type,
    title: getTitle(m),
    poster_path: m.poster_path,
    release_date: getDate(m),     // normalized so cards render uniformly
    vote_average: m.vote_average,
  };
  // genres + runtime for the Cinema DNA / stats page (only present on detail objects)
  if (m.genres) base.genres = m.genres.map(g => g.name);
  if (type === 'tv') {
    if (m.episode_run_time) base.runtime = (m.episode_run_time[0] || 0);
    const seasons = (m.seasons || [])
      .filter(s => s.season_number >= 1 && s.episode_count > 0)
      .map(s => ({ n: s.season_number, c: s.episode_count, name: s.name }));
    base.seasons = seasons;
    base.totalEpisodes = seasons.reduce((a, s) => a + s.c, 0) || m.number_of_episodes || 0;
    base.airedEpisodes = airedTotal(m);
  } else if (m.runtime != null) {
    base.runtime = m.runtime || 0;
  }
  return base;
}

function applyTypeFilter(list, filter) {
  if (filter === 'movie') return list.filter(m => getType(m) === 'movie');
  if (filter === 'tv') return list.filter(m => getType(m) === 'tv');
  return list;
}

function breakdown(list) {
  const f = list.filter(x => getType(x) === 'movie').length;
  const t = list.filter(x => getType(x) === 'tv').length;
  if (f && t) return `${f} film${f !== 1 ? 's' : ''} · ${t} series`;
  if (t) return `${t} series`;
  return `${f} film${f !== 1 ? 's' : ''}`;
}

function setActiveChip(containerSel, chip) {
  document.querySelectorAll(containerSel + ' .chip').forEach(c => c.classList.remove('active'));
  chip.classList.add('active');
}

function updateWatchlistView() {
  const grid = document.getElementById('watchlist-grid');
  const empty = document.getElementById('watchlist-empty');
  const count = document.getElementById('watchlist-count');
  const filters = document.getElementById('watchlist-filters');
  count.textContent = breakdown(state.watchlist);
  if (state.watchlist.length === 0) {
    grid.innerHTML = '';
    empty.style.display = 'block';
    if (filters) filters.style.display = 'none';
    return;
  }
  empty.style.display = 'none';
  if (filters) filters.style.display = 'flex';
  const items = applyTypeFilter(state.watchlist, state.watchlistFilter);
  grid.innerHTML = items.map(m => cardHtml(m)).join('');
}

// ============================================================
// WATCHED + RATINGS
// ============================================================
async function toggleWatched(id, type, ev) {
  if (ev) ev.stopPropagation();
  type = type || 'movie';

  if (type === 'tv') {
    // header button: complete-all if not tracked, else remove entirely
    const entry = getWatchedEntry(id, type);
    if (entry) await clearTv(id, type);
    else await markAllWatched(id, type);
    return;
  }

  // ---- movie ----
  const item = (state.currentMovie && isSame(state.currentMovie, id, type))
    ? state.currentMovie
    : await fetchSummary(id, type);
  if (!item) return;

  const existing = getWatchedEntry(id, type);
  if (existing) {
    state.watched = state.watched.filter(w => !isSame(w, id, type));
    toast('Removed from watched');
  } else {
    state.watched.unshift(newWatchedEntry(item, type));
    if (isInWatchlist(id, type)) {
      state.watchlist = state.watchlist.filter(m => !isSame(m, id, type));
      await storageSet('watchlist', JSON.stringify(state.watchlist));
    }
    toast('Marked as watched');
  }
  await storageSet('watched', JSON.stringify(state.watched));
  updateWatchedView();
  updateWatchlistView();
  renderTitleModal(state.currentMovie);
}

async function rateTitle(id, type, rating) {
  type = type || 'movie';
  const entry = getWatchedEntry(id, type);
  if (!entry) return;
  entry.userRating = entry.userRating === rating ? 0 : rating;
  await storageSet('watched', JSON.stringify(state.watched));
  document.querySelectorAll('#user-stars .star').forEach(s => {
    s.classList.toggle('active', parseInt(s.dataset.val) <= entry.userRating);
  });
  const ratingDisplay = document.querySelector('.rating-row span:last-child');
  if (ratingDisplay) ratingDisplay.textContent = (entry.userRating || '–') + '/10';
  toast(entry.userRating ? `Rated ${entry.userRating}/10` : 'Rating cleared');
  updateWatchedView();
}

function renderWatchedStats() {
  const wrap = document.getElementById('watched-overview');
  if (!wrap) return;

  const movies = state.watched.filter(w => getType(w) === 'movie');
  const shows  = state.watched.filter(w => getType(w) === 'tv');

  let epsWatched = 0, epsTotal = 0, completed = 0, watching = 0;
  shows.forEach(s => {
    const w = tvWatchedCount(s), t = tvTotal(s);
    epsWatched += w;
    epsTotal += t;
    if (t > 0 && w >= t) completed++; else if (w > 0) watching++;
  });

  const rated = state.watched.filter(w => w.userRating > 0);
  const avg = rated.length
    ? (rated.reduce((a, w) => a + w.userRating, 0) / rated.length)
    : 0;
  const pct = epsTotal ? Math.round(epsWatched / epsTotal * 100) : 0;

  const overallBar = shows.length ? `
    <div class="overview-bar-row">
      <span class="overview-bar-label">Series Progress</span>
      <div class="progress-bar"><div class="progress-fill" style="width:${pct}%"></div></div>
      <span class="overview-bar-val"><b>${epsWatched}</b> / ${epsTotal} episodes · <b>${pct}%</b></span>
    </div>
  ` : '';

  const cards = [
    { num: movies.length, label: movies.length === 1 ? 'Film Watched' : 'Films Watched' },
    {
      num: shows.length,
      label: shows.length === 1 ? 'Series Tracked' : 'Series Tracked',
      sub: shows.length ? `${completed} completed · ${watching} watching` : ''
    },
    { num: epsWatched, label: 'Episodes Watched' },
    {
      num: rated.length ? avg.toFixed(1) : '–',
      accent: true,
      label: 'Avg Rating',
      sub: rated.length ? `across ${rated.length} rated` : 'nothing rated yet'
    },
  ];

  wrap.innerHTML = overallBar + `
    <div class="stats-grid">
      ${cards.map(c => `
        <div class="stat-card">
          <div class="stat-num ${c.accent ? '' : ''}">${c.accent ? `<span class="accent">${c.num}</span>` : c.num}</div>
          <div class="stat-label">${c.label}</div>
          ${c.sub ? `<div class="stat-sub">${c.sub}</div>` : ''}
        </div>
      `).join('')}
    </div>
  `;
  wrap.style.display = 'block';
}

function updateWatchedView() {
  renderContinueWatching();
  const grid = document.getElementById('watched-grid');
  const empty = document.getElementById('watched-empty');
  const sortFilters = document.getElementById('watched-filters');
  const typeFilters = document.getElementById('watched-type-filters');
  const overview = document.getElementById('watched-overview');
  const count = document.getElementById('watched-count');
  count.textContent = breakdown(state.watched);
  if (state.watched.length === 0) {
    grid.innerHTML = '';
    empty.style.display = 'block';
    sortFilters.style.display = 'none';
    if (typeFilters) typeFilters.style.display = 'none';
    if (overview) overview.style.display = 'none';
    return;
  }
  empty.style.display = 'none';
  sortFilters.style.display = 'flex';
  if (typeFilters) typeFilters.style.display = 'flex';
  renderWatchedStats();

  let sorted = applyTypeFilter(state.watched, state.watchedFilter).slice();
  if (state.watchedSort === 'recent') {
    sorted.sort((a, b) => (b.watchedAt || 0) - (a.watchedAt || 0));
  } else if (state.watchedSort === 'rating-desc') {
    sorted.sort((a, b) => (b.userRating || 0) - (a.userRating || 0));
  } else if (state.watchedSort === 'rating-asc') {
    sorted.sort((a, b) => (a.userRating || 11) - (b.userRating || 11));
  } else if (state.watchedSort === 'title') {
    sorted.sort((a, b) => getTitle(a).localeCompare(getTitle(b)));
  }
  grid.innerHTML = sorted.map(m => cardHtml(m, { userRating: m.userRating })).join('');
}

// sort chips
document.querySelectorAll('#watched-filters .chip').forEach(chip => {
  chip.addEventListener('click', () => {
    setActiveChip('#watched-filters', chip);
    state.watchedSort = chip.dataset.sort;
    updateWatchedView();
  });
});
// watched type chips
document.querySelectorAll('#watched-type-filters .chip').forEach(chip => {
  chip.addEventListener('click', () => {
    setActiveChip('#watched-type-filters', chip);
    state.watchedFilter = chip.dataset.type;
    updateWatchedView();
  });
});
// watchlist type chips
document.querySelectorAll('#watchlist-filters .chip').forEach(chip => {
  chip.addEventListener('click', () => {
    setActiveChip('#watchlist-filters', chip);
    state.watchlistFilter = chip.dataset.type;
    updateWatchlistView();
  });
});

// ============================================================
// STATS / CINEMA DNA
// ============================================================
function profileName() {
  const u = state.user;
  if (u && u.user_metadata && u.user_metadata.display_name) return u.user_metadata.display_name;
  if (u && u.email) return u.email.split('@')[0];
  return 'Cinephile';
}
function renderProfileHeader() {
  const el = document.getElementById('profile-header');
  if (!el) return;
  const name = profileName();
  const films = state.watched.filter(w => getType(w) === 'movie').length;
  const series = state.watched.filter(w => getType(w) === 'tv').length;
  const wl = state.watchlist.length;
  const lists = (state.lists || []).length;
  const initial = (name[0] || 'C').toUpperCase();
  el.innerHTML = `
    <div class="profile-hero">
      <div class="profile-avatar">${escapeHtml(initial)}</div>
      <div class="profile-id">
        <div class="profile-name">
          <span id="profile-name-text">${escapeHtml(name)}</span>
          <button class="profile-edit" onclick="editProfileName()">edit</button>
        </div>
        <div class="profile-sub">${escapeHtml((state.user && state.user.email) || '')}</div>
      </div>
    </div>
    <div class="profile-stats">
      <div class="pstat"><div class="pstat-num">${films + series}</div><div class="pstat-label">Watched</div></div>
      <div class="pstat"><div class="pstat-num">${films}</div><div class="pstat-label">Films</div></div>
      <div class="pstat"><div class="pstat-num">${series}</div><div class="pstat-label">Series</div></div>
      <div class="pstat"><div class="pstat-num">${wl}</div><div class="pstat-label">Watchlist</div></div>
      <div class="pstat"><div class="pstat-num">${lists}</div><div class="pstat-label">Lists</div></div>
    </div>`;
}
async function editProfileName() {
  const name = prompt('Your display name:', profileName());
  if (name === null) return;
  const trimmed = name.trim();
  if (!trimmed) return;
  try {
    const { error } = await supa.auth.updateUser({ data: { display_name: trimmed } });
    if (error) throw error;
    if (state.user) {
      state.user.user_metadata = state.user.user_metadata || {};
      state.user.user_metadata.display_name = trimmed;
    }
    renderProfileHeader();
    const av = document.querySelector('header .avatar');
    if (av) av.textContent = trimmed[0].toUpperCase();
    toast('Name updated');
  } catch (e) { console.error(e); toast('Could not update name'); }
}

async function updateStatsView() {
  renderProfileHeader();
  const body = document.getElementById('stats-body');
  const empty = document.getElementById('stats-empty');
  if (state.watched.length === 0) {
    body.innerHTML = '';
    body.style.display = 'none';
    empty.style.display = 'block';
    return;
  }
  empty.style.display = 'none';
  body.style.display = 'block';

  // Backfill genres/runtime for items saved before this existed.
  const need = state.watched.filter(w => w.genres === undefined || w.runtime === undefined);
  if (need.length) {
    body.innerHTML = `
      <div class="loading"><div class="spinner"></div></div>
      <p style="text-align:center;color:var(--text-muted);margin-top:1rem;">Analyzing your taste… (${need.length} to process)</p>`;
    await enrichWatched(need);
  }
  renderStats();
}

async function enrichWatched(items) {
  // limited concurrency to stay snappy without hammering TMDB
  const queue = items.slice();
  async function worker() {
    while (queue.length) {
      const w = queue.shift();
      try {
        const d = await tmdb('/' + getType(w) + '/' + w.id);
        w.genres = (d.genres || []).map(g => g.name);
        w.runtime = getType(w) === 'tv' ? ((d.episode_run_time || [])[0] || 0) : (d.runtime || 0);
      } catch (e) {
        w.genres = w.genres || [];
        w.runtime = w.runtime || 0;
      }
    }
  }
  await Promise.all([worker(), worker(), worker(), worker(), worker(), worker()]);
  await storageSet('watched', JSON.stringify(state.watched));
}

function computeStats() {
  const watched = state.watched;
  const movies = watched.filter(w => getType(w) === 'movie');
  const shows = watched.filter(w => getType(w) === 'tv');

  let minutes = 0;
  movies.forEach(m => { minutes += (m.runtime || 0); });
  shows.forEach(s => { minutes += (s.runtime || 0) * tvWatchedCount(s); });

  const genreCount = {};
  watched.forEach(w => (w.genres || []).forEach(g => { genreCount[g] = (genreCount[g] || 0) + 1; }));
  const genres = Object.entries(genreCount).sort((a, b) => b[1] - a[1]).slice(0, 8);

  const decadeCount = {};
  watched.forEach(w => {
    const y = parseInt((w.release_date || '').slice(0, 4));
    if (y) { const d = Math.floor(y / 10) * 10; decadeCount[d] = (decadeCount[d] || 0) + 1; }
  });
  const decades = Object.entries(decadeCount).map(([d, c]) => [parseInt(d), c]).sort((a, b) => a[0] - b[0]);

  const ratingHist = Array(11).fill(0);
  let ratedSum = 0, ratedN = 0, commSum = 0, commN = 0;
  watched.forEach(w => {
    if (w.userRating > 0) {
      ratingHist[w.userRating]++;
      ratedSum += w.userRating; ratedN++;
      if (w.vote_average) { commSum += w.vote_average; commN++; }
    }
  });

  return {
    movies, shows, minutes, genres, decades, ratingHist,
    avgRating: ratedN ? ratedSum / ratedN : 0,
    ratedN,
    commAvg: commN ? commSum / commN : 0,
  };
}

function renderStats() {
  const s = computeStats();
  const body = document.getElementById('stats-body');
  const totalTitles = state.watched.length;
  const hrs = Math.round(s.minutes / 60);
  const days = (s.minutes / 1440).toFixed(1);
  const completed = s.shows.filter(x => { const t = tvTotal(x), w = tvWatchedCount(x); return t > 0 && w >= t; }).length;
  const topGenre = s.genres[0] ? s.genres[0][0] : null;
  const topDecade = s.decades.length ? s.decades.slice().sort((a, b) => b[1] - a[1])[0][0] : null;

  // Taste sentence
  const g2 = s.genres.slice(0, 2).map(x => `<b>${escapeHtml(x[0])}</b>`);
  let taste = totalTitles ? `You've logged <b>${totalTitles}</b> title${totalTitles !== 1 ? 's' : ''}` : '';
  if (g2.length) taste += `, leaning toward ${g2.join(' and ')}`;
  if (topDecade) taste += `, with a soft spot for the <b>${topDecade}s</b>`;
  taste += '.';
  if (s.ratedN) {
    const diff = s.avgRating - s.commAvg;
    if (Math.abs(diff) >= 0.3) {
      taste += ` You rate about <b>${Math.abs(diff).toFixed(1)}</b> point${Math.abs(diff) >= 1.95 ? 's' : ''} ${diff > 0 ? 'higher' : 'lower'} than the crowd.`;
    } else {
      taste += ` Your ratings track closely with the crowd.`;
    }
  }

  // Stat cards
  const cards = [
    { num: hrs >= 100 ? hrs.toLocaleString() : hrs, label: 'Hours Watched', sub: `≈ ${days} days`, accent: true },
    { num: totalTitles, label: 'Titles Logged', sub: `${s.movies.length} films · ${s.shows.length} series` },
    { num: topGenre ? escapeHtml(topGenre) : '–', label: 'Top Genre', sub: s.genres[0] ? `${s.genres[0][1]} titles` : '' },
    { num: completed, label: 'Series Completed', sub: s.shows.length ? `of ${s.shows.length} tracked` : '' },
  ];
  const cardsHtml = `<div class="stats-grid" style="margin-bottom:3rem;">
    ${cards.map(c => `
      <div class="stat-card">
        <div class="stat-num">${c.accent ? `<span class="accent">${c.num}</span>` : c.num}</div>
        <div class="stat-label">${c.label}</div>
        ${c.sub ? `<div class="stat-sub">${c.sub}</div>` : ''}
      </div>`).join('')}
  </div>`;

  // Genre bars
  const gMax = s.genres.length ? s.genres[0][1] : 1;
  const genreHtml = s.genres.length ? `
    <div class="stats-section">
      <div class="stats-section-title">Genres You Watch</div>
      <div class="bars">
        ${s.genres.map(([name, c]) => `
          <div class="bar-row">
            <span class="bar-label">${escapeHtml(name)}</span>
            <div class="bar-track"><div class="bar-fill" style="width:${Math.round(c / gMax * 100)}%"></div></div>
            <span class="bar-val">${c}</span>
          </div>`).join('')}
      </div>
    </div>` : '';

  // Decade bars
  const dMax = s.decades.length ? Math.max(...s.decades.map(d => d[1])) : 1;
  const decadeHtml = s.decades.length ? `
    <div class="stats-section">
      <div class="stats-section-title">Across the Decades</div>
      <div class="bars">
        ${s.decades.map(([dec, c]) => `
          <div class="bar-row">
            <span class="bar-label">${dec}s</span>
            <div class="bar-track"><div class="bar-fill gold" style="width:${Math.round(c / dMax * 100)}%"></div></div>
            <span class="bar-val">${c}</span>
          </div>`).join('')}
      </div>
    </div>` : '';

  // Rating histogram
  const hMax = Math.max(1, ...s.ratingHist);
  const histHtml = s.ratedN ? `
    <div class="stats-section">
      <div class="stats-section-title">How You Rate</div>
      <div class="hist">
        ${[1,2,3,4,5,6,7,8,9,10].map(n => {
          const c = s.ratingHist[n];
          return `
            <div class="hist-col ${c === 0 ? 'empty' : ''}">
              <span class="hist-count">${c || ''}</span>
              <div class="hist-bar" style="height:${c ? Math.max(4, Math.round(c / hMax * 100)) : 1}%"></div>
              <span class="hist-label">${n}</span>
            </div>`;
        }).join('')}
      </div>
      <div class="rating-compare">
        <div><div class="rc-num">${s.avgRating.toFixed(1)}</div><div class="rc-label">Your Average</div></div>
        <div><div class="rc-num muted">${s.commAvg.toFixed(1)}</div><div class="rc-label">Crowd Average</div></div>
        <div><div class="rc-num muted">${s.ratedN}</div><div class="rc-label">Rated</div></div>
      </div>
    </div>` : '';

  body.innerHTML = `
    <div class="stats-section"><p class="taste-line">${taste}</p></div>
    ${cardsHtml}
    ${badgesHtml(s)}
    ${genreHtml}
    ${decadeHtml}
    ${histHtml}
  `;
}

function badgesHtml(s) {
  const watched = state.watched;
  let eps = 0; s.shows.forEach(x => eps += tvWatchedCount(x));
  const completed = s.shows.filter(x => { const t = tvTotal(x); return t > 0 && tvWatchedCount(x) >= t; });
  const bigCompleted = completed.some(x => tvTotal(x) >= 100);
  const decades = new Set();
  watched.forEach(w => { const y = parseInt((w.release_date || '').slice(0, 4)); if (y) decades.add(Math.floor(y / 10)); });
  const genres = new Set();
  watched.forEach(w => (w.genres || []).forEach(g => genres.add(g)));
  const rated = watched.filter(w => w.userRating > 0).length;
  const hours = s.minutes / 60;

  const badges = [
    { icon: '🎬', name: 'First Frame',    desc: 'Logged your first title',            earned: watched.length >= 1 },
    { icon: '🍿', name: 'Cinephile',      desc: 'Watched 25 films',                   earned: s.movies.length >= 25 },
    { icon: '📺', name: 'Series Sleuth',  desc: 'Completed a series',                 earned: completed.length >= 1 },
    { icon: '🏔', name: 'Completionist',  desc: 'Finished a 100+ episode series',     earned: bigCompleted },
    { icon: '🔥', name: 'Marathoner',     desc: 'Watched 100+ episodes',              earned: eps >= 100 },
    { icon: '⏳', name: 'Time Traveler',  desc: 'Titles from 4+ decades',             earned: decades.size >= 4 },
    { icon: '🎭', name: 'Genre Explorer', desc: 'Watched 6+ different genres',        earned: genres.size >= 6 },
    { icon: '⭐', name: 'The Critic',     desc: 'Rated 25 titles',                    earned: rated >= 25 },
    { icon: '🕰', name: 'Devoted',        desc: 'Clocked 100+ hours',                 earned: hours >= 100 },
  ];
  const earnedCount = badges.filter(b => b.earned).length;

  return `
    <div class="stats-section">
      <div class="stats-section-title">Achievements · ${earnedCount}/${badges.length}</div>
      <div class="badge-grid">
        ${badges.map(b => `
          <div class="badge ${b.earned ? '' : 'locked'}">
            <div class="badge-icon">${b.icon}</div>
            <div class="badge-name">${b.name}</div>
            <div class="badge-desc">${b.desc}</div>
          </div>`).join('')}
      </div>
    </div>
  `;
}

// ============================================================
// UTIL
// ============================================================
function escapeHtml(str) {
  if (str == null) return '';
  return String(str)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

let toastTimeout;
function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => t.classList.remove('show'), 2400);
}

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (document.getElementById('reel-modal').classList.contains('active')) closeReel();
    else if (document.getElementById('movie-modal').classList.contains('active')) closeModal();
    else if (document.getElementById('settings-modal').classList.contains('active')) closeSettings();
  }
});

// ============================================================
// GO
// ============================================================
init();
