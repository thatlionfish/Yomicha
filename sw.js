// Yomicha ohne Internet (Store und privat gleich).
//
// - App, Texte und Daten: erst das Netz (damit neue Stände sofort ankommen),
//   ohne Netz – oder wenn es zu lange dauert – aus dem Speicher.
// - Aufnahmen (mp3), CanvasKit und Schriften von gstatic: aus dem Speicher,
//   sonst einmal laden und ablegen. Aufnahmen kommen beim ersten Anhören hinein;
//   fehlt eine ohne Netz, liest die Sprachausgabe des Geräts vor (player_web.dart).
// - Was vorab geladen wird, steht in offline.json (tool/offline_liste.py);
//   das Laden selbst macht offline.js auf der Seite.
'use strict';

// Store (/Yomicha-App/) und privates Yomicha (/Yomicha/) liegen auf derselben
// Adresse und teilen sich den Speicher: deshalb der Pfad im Namen.
const ORT = new URL(self.registration.scope).pathname;
const APP = `yomicha-app-v1 ${ORT}`;
const TON = `yomicha-ton-v1 ${ORT}`;
const FREMD = `yomicha-fremd-v1 ${ORT}`;
const WARTEN_MS = 5000;

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const behalten = new Set([APP, TON, FREMD]);
    for (const name of await caches.keys()) {
      if (name.startsWith('yomicha-') && name.endsWith(` ${ORT}`) && !behalten.has(name)) await caches.delete(name);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin === location.origin) {
    if (url.pathname.endsWith('.mp3')) {
      event.respondWith(ton(req));
    } else if (url.pathname.endsWith('/sw.js') || url.pathname.endsWith('/offline.json')) {
      return; // immer frisch, nie aus dem Speicher
    } else {
      event.respondWith(netzZuerst(req, url));
    }
  } else if (url.hostname === 'www.gstatic.com' || url.hostname === 'fonts.gstatic.com') {
    event.respondWith(speicherZuerst(req, FREMD));
  }
});

/** Seiten-Aufruf → immer index.html (die App hat nur eine Seite). */
function schluessel(req, url) {
  if (req.mode === 'navigate') return new URL(self.registration.scope).href;
  url.hash = '';
  return url.href;
}

async function netzZuerst(req, url) {
  const key = schluessel(req, url);
  const cache = await caches.open(APP);
  try {
    const res = await mitFrist(fetch(req), WARTEN_MS);
    if (res.ok && res.type === 'basic') {
      const kopie = res.clone();
      // Den Prüfwert aus offline.json behalten, wenn sich nichts geändert hat.
      cache.match(key).then((alt) => ablegen(cache, key, kopie, alt)).catch(() => {});
    }
    return res;
  } catch (e) {
    const alt = await cache.match(key, { ignoreSearch: req.mode === 'navigate' });
    if (alt) return alt;
    throw e;
  }
}

async function ablegen(cache, key, res, alt) {
  const etag = res.headers.get('etag');
  const altHash = alt && alt.headers.get('x-yomicha-hash');
  if (altHash && etag && alt.headers.get('etag') === etag) return; // unverändert
  await cache.put(key, res);
}

function mitFrist(p, ms) {
  return new Promise((ok, fehler) => {
    const t = setTimeout(() => fehler(new Error('Zeit abgelaufen')), ms);
    p.then((r) => { clearTimeout(t); ok(r); }, (e) => { clearTimeout(t); fehler(e); });
  });
}

async function speicherZuerst(req, name) {
  const cache = await caches.open(name);
  const alt = await cache.match(req.url);
  if (alt) return alt;
  const res = await fetch(req);
  if (res.ok) cache.put(req.url, res.clone()).catch(() => {});
  return res;
}

/**
 * Aufnahmen: ganz laden und ablegen. Safari fragt Audio in Stücken an
 * (Range) und spielt nur, wenn es Stücke (206) zurückbekommt.
 */
async function ton(req) {
  const cache = await caches.open(TON);
  let res = await cache.match(req.url);
  if (!res) {
    const netz = await fetch(req.url, { credentials: 'same-origin' });
    if (!netz.ok) return netz;
    await cache.put(req.url, netz.clone()).catch(() => {});
    res = netz;
  }
  const bereich = req.headers.get('range');
  if (!bereich) return res;
  const daten = await res.blob();
  const m = /bytes=(\d*)-(\d*)/.exec(bereich);
  const groesse = daten.size;
  let von = m && m[1] ? Number(m[1]) : 0;
  let bis = m && m[2] ? Number(m[2]) : groesse - 1;
  if (m && !m[1] && m[2]) { von = Math.max(0, groesse - Number(m[2])); bis = groesse - 1; }
  bis = Math.min(bis, groesse - 1);
  if (von >= groesse || von > bis) {
    return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${groesse}` } });
  }
  return new Response(daten.slice(von, bis + 1), {
    status: 206,
    headers: {
      'Content-Type': res.headers.get('content-type') || 'audio/mpeg',
      'Content-Range': `bytes ${von}-${bis}/${groesse}`,
      'Content-Length': String(bis - von + 1),
      'Accept-Ranges': 'bytes',
    },
  });
}
