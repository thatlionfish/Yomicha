// Meldet den Service-Worker an (sw.js) und legt nach dem Start alles ab, was die
// App ohne Internet braucht: die Liste steht in offline.json (tool/offline_liste.py).
// Bereits Abgelegtes mit gleichem Prüfwert wird nicht noch einmal geladen.
// Aufnahmen werden nicht vorab geladen (zu groß) – sie kommen beim Anhören hinein.
'use strict';

(function () {
  if (!('serviceWorker' in navigator) || !('caches' in window)) return;

  // Wie in sw.js: je App ein eigener Speicher (Pfad im Namen).
  const ORT = new URL('.', document.baseURI).pathname;
  const APP = 'yomicha-app-v1 ' + ORT;
  const FREMD = 'yomicha-fremd-v1 ' + ORT;
  const GLEICHZEITIG = 6;

  window.addEventListener('load', function () {
    navigator.serviceWorker.register('sw.js').then(function () {
      return navigator.serviceWorker.ready;
    }).then(function () {
      // Erst wenn die App läuft, damit der Start nicht langsamer wird.
      setTimeout(function () {
        ablegen().catch(function () {}); // ohne Netz: beim nächsten Start wieder
      }, 8000);
    }).catch(function (e) {
      console.warn('Ohne Internet nicht verfügbar:', e);
    });
  });

  async function ablegen() {
    if (!navigator.onLine) return;
    if (navigator.storage && navigator.storage.persist) {
      navigator.storage.persist().catch(function () {});
    }
    const basis = new URL('.', document.baseURI);
    const res = await fetch(new URL('offline.json', basis), { cache: 'no-cache' });
    if (!res.ok) return; // z. B. lokaler Bau ohne Liste
    const liste = await res.json();
    const cache = await caches.open(APP);

    // Was beim ersten Besuch schon geladen wurde, bevor der Service-Worker lief:
    // CanvasKit und Ersatzschriften von gstatic (welche, hängt vom Browser ab).
    const fremd = await caches.open(FREMD);
    for (const e of performance.getEntriesByType('resource')) {
      const u = new URL(e.name);
      if (u.hostname !== 'www.gstatic.com' && u.hostname !== 'fonts.gstatic.com') continue;
      if (await fremd.match(u.href)) continue;
      try {
        const r = await fetch(u.href, { mode: 'cors' });
        if (r.ok) await fremd.put(u.href, r);
      } catch (_) {}
    }

    const offen = [];
    for (const [pfad, hash] of Object.entries(liste.dateien)) {
      const url = new URL(pfad, basis).href;
      const alt = await cache.match(url);
      if (!alt || alt.headers.get('x-yomicha-hash') !== hash) offen.push([url, hash]);
    }
    let i = 0;
    async function arbeiter() {
      while (i < offen.length) {
        const [url, hash] = offen[i++];
        try {
          const r = await fetch(url, { cache: 'no-cache' });
          if (!r.ok) continue;
          // Nur, was die App und der Service-Worker brauchen (nicht die Länge
          // oder Komprimierung der Übertragung – der Inhalt ist schon entpackt).
          const kopf = new Headers({ 'x-yomicha-hash': hash });
          for (const k of ['content-type', 'etag', 'last-modified']) {
            const v = r.headers.get(k);
            if (v) kopf.set(k, v);
          }
          await cache.put(url, new Response(await r.blob(), { status: 200, headers: kopf }));
        } catch (_) {
          if (!navigator.onLine) return;
        }
      }
    }
    await Promise.all(Array.from({ length: GLEICHZEITIG }, arbeiter));
  }
})();
