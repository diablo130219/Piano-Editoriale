/* Calcolo delle date per i video lunghi "diretti" (quelli che diventano miniserie alle 13:00).
   Lo usano sia il server sia la pagina, così le date mostrate prima di salvare sono quelle vere.

   Regole:
   - il video lungo resta sempre nel giorno della sua scheda;
   - il primo episodio è "X giorni dopo" il video lungo, ma mai prima della fine della miniserie
     che deve partire prima (una miniserie alla volta, in fila per giorno del primo episodio);
   - poi un episodio ogni N giorni; ogni episodio salta i giorni in cui a quell'ora c'è già un altro video
     (compreso il giorno di un altro video lungo, che non si sposta mai);
   - se qualcuno sposta a mano un episodio, la scheda ricorda lo spostamento ("pausa" prima di quell'episodio)
     e gli episodi dopo lo seguono;
   - un episodio eliminato lascia libero il suo posto: gli altri non si muovono e non viene ricreato;
   - le note già uscite non si spostano mai.
   Le date si ricalcolano sempre da capo dalle schede: gli spostamenti non si accumulano. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Planner = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function addDays(iso, n) {
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
  }
  function daysBetween(a, b) {
    const p = (x) => { const [y, m, d] = x.split('-').map(Number); return Date.UTC(y, m - 1, d); };
    return Math.round((p(b) - p(a)) / 86400000);
  }
  function isDirect(s) {
    return s && s.kind === 'lungo' && !s.archived && (s.origin ? s.origin === 'diretto' : !s.source);
  }
  /* L'ordine della coda è quello del primo episodio voluto (video lungo + "X giorni dopo"),
     non quello del video lungo: una miniserie che deve partire prima ha la precedenza,
     anche se il suo video lungo esce dopo quello dell'altra. */
  function wantedStart(s) {
    return s.longDate ? addDays(s.longDate, s.after == null ? 3 : s.after) : '';
  }
  function sortedDirect(series) {
    return series.filter(isDirect).sort((a, b) =>
      wantedStart(a).localeCompare(wantedStart(b)) || (a.longDate || '').localeCompare(b.longDate || '') ||
      (a.createdAt || '').localeCompare(b.createdAt || ''));
  }

  /* state: { notes, series }. Restituisce:
     - dates: { idNota: data } per le note da mettere in un altro giorno
     - slots: { idSerie: { long, eps: [ { episode, date, base, time, skipped: [{date, note}] } ], end, waitedFor } } */
  function plan(state) {
    const notes = state.notes || [];
    const longs = sortedDirect(state.series || []);
    const pending = new Set(longs.map((s) => s.id));
    const dates = {};
    const slots = {};
    // i video lunghi restano sempre nel giorno della loro scheda: quei giorni sono già occupati
    const fixedLong = {};
    longs.forEach((s) => {
      const ln = notes.find((n) => n.series === s.id && n.plan === 'lungo');
      if (ln) fixedLong[ln.id] = ln.type === 'uscita' ? ln.date : s.longDate;
    });
    const eff = (n) => (dates[n.id] !== undefined ? dates[n.id] : fixedLong[n.id] !== undefined ? fixedLong[n.id] : n.date);
    // a quell'ora c'è già un altro video? Degli altri video lunghi diretti contano sempre i video lunghi;
    // gli episodi delle miniserie che vengono dopo no: si metteranno in coda
    const occupant = (date, time, sid) => {
      if (!time) return null;
      return notes.find((n) => n.time === time && eff(n) === date && n.series !== sid &&
        (!pending.has(n.series) || fixedLong[n.id] !== undefined) &&
        n.type !== 'idea' && !(n.type === 'creare' && n.done)) || null;
    };
    let prev = null; // { end, name }
    for (const s of longs) {
      pending.delete(s.id);
      const mine = notes.filter((n) => n.series === s.id);
      const longNote = mine.find((n) => n.plan === 'lungo');
      const L = longNote && longNote.type === 'uscita' ? longNote.date : s.longDate;
      if (longNote && longNote.type !== 'uscita' && longNote.date !== L) dates[longNote.id] = L;
      const every = s.every || 1;
      const pauses = s.pauses || {};
      let cursor = addDays(L, s.after == null ? 3 : s.after);
      let waitedFor = null;
      if (prev && cursor <= prev.end) { cursor = addDays(prev.end, 1); waitedFor = prev; }
      if (cursor <= L) cursor = addDays(L, 1);
      let last = L;
      const eps = [];
      for (let k = 1; k <= (s.episodes || 0); k++) {
        const n = mine.find((x) => x.episode === k);
        const time = n ? (n.time || '') : (s.partsTime || '');
        if (n && n.type === 'uscita') {
          eps.push({ episode: k, date: n.date, base: n.date, time, skipped: [], published: true });
          last = n.date; cursor = addDays(n.date, every);
          continue;
        }
        const base = cursor;
        let d = addDays(cursor, pauses[k] || 0);
        if (d <= last) d = addDays(last, 1);
        const skipped = [];
        for (let o; (o = occupant(d, time, s.id)); d = addDays(d, 1)) skipped.push({ date: d, note: o });
        eps.push({ episode: k, date: d, base, time, skipped });
        if (n && n.date !== d) dates[n.id] = d;
        last = d; cursor = addDays(d, every);
      }
      const end = eps.length ? eps[eps.length - 1].date : null;
      slots[s.id] = { long: L, eps, end, waitedFor };
      if (end && (!prev || end > prev.end)) prev = { end, name: s.name };
    }
    return { dates, slots };
  }

  return { plan, addDays, daysBetween, isDirect };
}));
