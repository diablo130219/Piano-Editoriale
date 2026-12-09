/* Logica della programmazione: usata dal browser e testabile con Node */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Schedule = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const DAY = 86400000;

  function parse(iso) {
    if (!iso) return null;
    const [y, m, d] = iso.split('-').map(Number);
    return Date.UTC(y, m - 1, d);
  }
  function fmt(t) {
    return new Date(t).toISOString().slice(0, 10);
  }
  function add(iso, n) {
    return fmt(parse(iso) + n * DAY);
  }
  function diff(a, b) {
    return Math.round((parse(a) - parse(b)) / DAY);
  }

  const DEFAULT_RULES = {
    episodes: 7,        // episodi di una miniserie
    lungoAfter: 4,      // giorni dopo il finale per il video lungo
    extracts: 6,        // estratti per video lungo
    extractsAfter: 3    // giorni dopo il lungo per il primo estratto
  };

  /* Calcola le date di ogni miniserie */
  function computeSeries(state) {
    const r = Object.assign({}, DEFAULT_RULES, state.rules || {});
    let prevFinale = null;
    return state.series.map((s) => {
      const out = { id: s.id, title: s.title || 'Senza titolo', airs21: s.airs21 !== false };
      if (out.airs21) {
        out.start = s.start || (prevFinale ? add(prevFinale, 1) : null);
        out.startAuto = !s.start;
        out.finale = out.start ? add(out.start, r.episodes - 1) : null;
        if (out.finale) prevFinale = out.finale;
      } else {
        out.start = null;
        out.finale = null;
      }
      if (s.lungo === 'none') out.lungo = null;
      else if (s.lungo) out.lungo = s.lungo;
      else out.lungo = out.finale ? add(out.finale, r.lungoAfter) : null;
      out.lungoAuto = !s.lungo;

      if (s.estratti === 'none') out.estratti = null;
      else if (s.estratti) out.estratti = s.estratti;
      else out.estratti = out.lungo ? add(out.lungo, r.extractsAfter) : null;
      out.estrattiAuto = !s.estratti;
      return out;
    });
  }

  /* Coda degli estratti: per data di disponibilità, a parità vale l'ordine delle miniserie */
  function buildQueue(series, rules) {
    const r = Object.assign({}, DEFAULT_RULES, rules || {});
    const withDate = series
      .map((s, i) => ({ s, i }))
      .filter((x) => x.s.estratti)
      .sort((a, b) => (a.s.estratti < b.s.estratti ? -1 : a.s.estratti > b.s.estratti ? 1 : a.i - b.i));
    const queue = [];
    withDate.forEach(({ s }) => {
      for (let k = 1; k <= r.extracts; k++) queue.push({ seriesId: s.id, title: s.title, n: k, of: r.extracts, from: s.estratti });
    });
    return queue;
  }

  function weekIndex(iso, anchorMonday) {
    return Math.floor(diff(iso, anchorMonday) / 7);
  }

  function mondayOf(iso) {
    const wd = (new Date(parse(iso)).getUTCDay() + 6) % 7; // 0 = lunedì
    return add(iso, -wd);
  }

  /* Calendario giorno per giorno */
  function computeCalendar(state, fromIso, toIso) {
    const r = Object.assign({}, DEFAULT_RULES, state.rules || {});
    const series = computeSeries(state);
    const queue = buildQueue(series, r);
    const days = state.days || {};
    const anchor = mondayOf(state.calendarStart || fromIso);
    let qi = 0;
    // gli estratti usciti prima della data di partenza del calendario vengono consumati
    const startCal = state.calendarStart || fromIso;
    const out = [];
    for (let d = startCal; d <= toIso; d = add(d, 1)) {
      const day = days[d] || {};
      const lungoSeries = series.find((s) => s.lungo === d);
      const longVideos = (Array.isArray(state.longVideos) ? state.longVideos : []).filter(v => v.date === d).sort((a,b) => a.time.localeCompare(b.time));
      const manual13 = longVideos.find(v => v.time === "13:00");
      let auto;
      if (lungoSeries || manual13) auto = 'Video Lungo';
      else if (qi < queue.length && queue[qi].from <= d) auto = 'Estratto';
      else auto = 'Libero';
      const choice = day.choice13 || '';
      const format = choice || auto;

      let content = '';
      let extract = null;
      let linked = null;
      if (format === 'Video Lungo') {
        const s = lungoSeries || null;
        content = s ? `Video lungo della miniserie «${s.title}»` : manual13 ? manual13.title : 'Video lungo: imposta la data nella scheda Miniserie';
        linked = s ? s.id : null;
      } else if (format === 'Estratto') {
        if (qi < queue.length) {
          extract = queue[qi];
          qi++;
          content = `Estratto ${extract.n}/${extract.of} – ${extract.title}`;
          linked = extract.seriesId;
        } else content = 'Nessun estratto in coda';
      }

      const airing = series.find((s) => s.airs21 && s.start && s.start <= d && s.finale >= d) || null;
      const ep = airing ? diff(d, airing.start) + 1 : null;

      if (d >= fromIso) {
        out.push({
          date: d,
          weekday: new Date(parse(d)).getUTCDay(),
          week: weekIndex(d, anchor),
          choice13: choice,
          auto13: auto,
          format13: format,
          content13: content,
          linked13: linked,
          manual13Id: format === "Video Lungo" && !lungoSeries && manual13 ? manual13.id : null,
          longVideos,
          notify13: format === 'Estratto' ? 'OFF' : format === 'Libero' ? '—' : 'ON',
          st13: day.st13 || '',
          title1830: day.title1830 || '',
          st1830: day.st1830 || '',
          series21: airing ? airing.title : '',
          ep21: ep ? `Ep. ${ep}/${r.episodes}${ep === r.episodes ? ' (finale)' : ''}` : '',
          st21: day.st21 || '',
          note: day.note || ''
        });
      }
    }
    return { days: out, series, queue };
  }

  return { computeSeries, buildQueue, computeCalendar, add, diff, parse, fmt, mondayOf, DEFAULT_RULES };
});
