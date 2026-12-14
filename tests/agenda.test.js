/* Prova le API dell'agenda senza database (modalità in memoria) */
process.env.SUPABASE_URL = '';
process.env.SUPABASE_SERVICE_ROLE_KEY = '';
const assert = require('assert');
const { app } = require('../server');

(async () => {
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, url, body) => {
    const r = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, json: await r.json() };
  };
  try {
    let r = await call('GET', '/api/notes');
    assert.deepStrictEqual(r.json.notes, []);

    r = await call('POST', '/api/notes', { date: '2026-12-13', type: 'uscita', author: 'Monica', title: 'Ep. 1', link: 'youtube.com/x' });
    assert.strictEqual(r.status, 201);
    const id = r.json.note.id;
    assert.strictEqual(r.json.note.link, 'https://youtube.com/x');

    r = await call('POST', '/api/notes', { date: '2026-12-13', type: 'boh', author: 'Monica', title: 'x' });
    assert.strictEqual(r.status, 400);
    r = await call('POST', '/api/notes', { date: '2026-12-13', type: 'idea', author: 'Luca', title: 'x' });
    assert.strictEqual(r.status, 400);
    r = await call('POST', '/api/notes', { date: '2026-12-13', type: 'idea', author: 'Giulia' });
    assert.strictEqual(r.status, 400);

    r = await call('POST', '/api/notes', { date: '2026-12-15', type: 'creare', author: 'Giulia', title: 'Thumbnail', done: true });
    assert.strictEqual(r.status, 201);
    assert.strictEqual(r.json.note.done, true);
    r = await call('POST', '/api/notes', { date: '2026-12-15', type: 'uscita', author: 'Giulia', title: 'x', done: true });
    assert.strictEqual(r.json.note.done, false);

    // due salvataggi contemporanei non si cancellano a vicenda
    await Promise.all([
      call('POST', '/api/notes', { date: '2026-12-14', type: 'idea', author: 'Giulia', title: 'A' }),
      call('POST', '/api/notes', { date: '2026-12-14', type: 'video', author: 'Monica', title: 'B' })
    ]);
    r = await call('GET', '/api/notes');
    assert.strictEqual(r.json.notes.length, 5);

    r = await call('PUT', '/api/notes/' + id, { title: 'Ep. 1 – modificato', editor: 'Giulia' });
    assert.strictEqual(r.json.note.title, 'Ep. 1 – modificato');
    assert.strictEqual(r.json.note.author, 'Monica');
    assert.strictEqual(r.json.note.updatedBy, 'Giulia');

    r = await call('DELETE', '/api/notes/' + id);
    r = await call('GET', '/api/notes');
    assert.strictEqual(r.json.notes.length, 4);
    r = await call('PUT', '/api/notes/' + id, { title: 'x' });
    assert.strictEqual(r.status, 404);

    // nuovi campi della nota
    r = await call('POST', '/api/notes', { date: '2026-12-20', type: 'creare', author: 'Monica', title: 'Ep. 1', stage: 'voce', assignee: 'Giulia', episode: 1, series: 'x' });
    assert.strictEqual(r.status, 201);
    assert.strictEqual(r.json.note.stage, 'voce');
    assert.strictEqual(r.json.note.assignee, 'Giulia');
    r = await call('POST', '/api/notes', { date: '2026-12-20', type: 'creare', author: 'Monica', title: 'x', stage: 'boh' });
    assert.strictEqual(r.status, 400);
    r = await call('POST', '/api/notes', { date: '2026-12-20', type: 'creare', author: 'Monica', title: 'x', episode: 'abc' });
    assert.strictEqual(r.status, 400);

    // miniserie
    r = await call('POST', '/api/series', { name: 'Chi è Leo?', episodes: 7, editor: 'Monica' });
    assert.strictEqual(r.status, 201);
    const sid = r.json.item.id;
    r = await call('POST', '/api/series', { name: '' });
    assert.strictEqual(r.status, 400);

    // video lungo con la sua miniserie
    r = await call('POST', '/api/series', { kind: 'lungo', name: 'Le sette lettere', episodes: 6, longDate: '2026-12-13', longTime: '13:00', after: 3, partsTime: '21:00', assignee: 'Giulia', editor: 'Monica' });
    assert.strictEqual(r.status, 201);
    assert.strictEqual(r.json.item.kind, 'lungo');
    assert.strictEqual(r.json.item.every, 1);
    r = await call('POST', '/api/series', { kind: 'lungo', name: 'Senza data', episodes: 6 });
    assert.strictEqual(r.status, 400);

    // più note insieme collegate alla miniserie
    const eps = [1, 2, 3].map((e) => ({ date: `2026-12-2${e}`, time: '21:00', type: 'creare', author: 'Monica', title: `Ep. ${e}`, series: sid, episode: e }));
    r = await call('POST', '/api/notes/bulk', { notes: eps });
    assert.strictEqual(r.status, 201);
    assert.strictEqual(r.json.notes.length, 3);
    r = await call('POST', '/api/notes/bulk', { notes: [{ date: 'x' }] });
    assert.strictEqual(r.status, 400);

    // eliminando la miniserie le note restano, scollegate
    await call('DELETE', '/api/series/' + sid);
    r = await call('GET', '/api/data');
    assert.strictEqual(r.json.series.filter((s) => s.kind !== 'lungo').length, 0);
    assert.ok(r.json.notes.filter((n) => n.title.startsWith('Ep. ')).every((n) => n.series !== sid));

    // banca di titoli e frasi
    r = await call('POST', '/api/bank', { kind: 'frase', text: 'Ci sono parole che non si dicono', tag: 'Amore', author: 'Giulia' });
    assert.strictEqual(r.status, 201);
    assert.strictEqual(r.json.item.tag, 'amore');
    const bid = r.json.item.id;
    r = await call('PUT', '/api/bank/' + bid, { used: true });
    assert.strictEqual(r.json.item.used, true);
    r = await call('POST', '/api/bank', { kind: 'poesia', text: 'x', author: 'Giulia' });
    assert.strictEqual(r.status, 400);

    // copia di sicurezza
    const ex = await fetch(base + '/api/export');
    assert.ok(/attachment/.test(ex.headers.get('content-disposition')));
    const dump = await ex.json();
    assert.ok(Array.isArray(dump.notes) && Array.isArray(dump.bank) && Array.isArray(dump.series));

    // episodi che slittano: sposto l'Ep. 2 di un giorno, slittano 3 e 4 ma non l'1 né quelli già usciti
    r = await call('POST', '/api/series', { kind: 'lungo', name: 'Slitta', episodes: 4, longDate: '2027-01-02', longTime: '13:00', after: 3, partsTime: '13:00', editor: 'Monica' });
    const lid = r.json.item.id;
    const parts = [
      { date: '2027-01-02', time: '13:00', type: 'uscita', author: 'Monica', title: 'Video lungo', series: lid, plan: 'lungo' },
      { date: '2027-01-05', time: '13:00', type: 'creare', author: 'Monica', title: 'Ep. 1', series: lid, episode: 1 },
      { date: '2027-01-06', time: '13:00', type: 'creare', author: 'Monica', title: 'Ep. 2', series: lid, episode: 2 },
      { date: '2027-01-07', time: '13:00', type: 'uscita', author: 'Monica', title: 'Ep. 3', series: lid, episode: 3 },
      { date: '2027-01-08', time: '13:00', type: 'creare', author: 'Monica', title: 'Ep. 4', series: lid, episode: 4 }
    ];
    r = await call('POST', '/api/notes/bulk', { notes: parts });
    const byTitle = (list, t) => list.find((n) => n.series === lid && n.title === t);
    const ep2 = byTitle(r.json.notes, 'Ep. 2');
    r = await call('PUT', '/api/notes/' + ep2.id, { date: '2027-01-07', editor: 'Giulia' });
    assert.strictEqual(r.json.shifted, 1); // solo l'Ep. 4 (l'Ep. 3 è già uscito)
    r = await call('GET', '/api/data');
    assert.strictEqual(byTitle(r.json.notes, 'Ep. 1').date, '2027-01-05');
    assert.strictEqual(byTitle(r.json.notes, 'Ep. 3').date, '2027-01-07');
    assert.strictEqual(byTitle(r.json.notes, 'Ep. 4').date, '2027-01-09');
    // sposto il video lungo di 2 giorni: slittano tutti gli episodi non usciti e la scheda si aggiorna
    const lng = byTitle(r.json.notes, 'Video lungo');
    r = await call('PUT', '/api/notes/' + lng.id, { date: '2027-01-04', editor: 'Monica' });
    assert.strictEqual(r.json.shifted, 3);
    r = await call('GET', '/api/data');
    assert.strictEqual(byTitle(r.json.notes, 'Ep. 1').date, '2027-01-07');
    assert.strictEqual(r.json.series.find((x) => x.id === lid).longDate, '2027-01-04');
    // con soloQuesta si sposta solo quella nota
    const e1 = byTitle(r.json.notes, 'Ep. 1');
    r = await call('PUT', '/api/notes/' + e1.id, { date: '2027-01-08', soloQuesta: true });
    assert.strictEqual(r.json.shifted, 0);

    // due video lunghi: la miniserie del secondo parte solo dopo l'ultimo episodio del primo
    r = await call('POST', '/api/series', { kind: 'lungo', name: 'Primo', episodes: 3, longDate: '2027-02-01', editor: 'Monica', assignee: 'Monica' });
    const p1 = r.json.item.id;
    r = await call('POST', '/api/series', { kind: 'lungo', name: 'Secondo', episodes: 3, longDate: '2027-02-03', editor: 'Giulia', assignee: 'Giulia' });
    const p2 = r.json.item.id;
    const mk = (sid, name, d0) => [0, 1, 2].map((k) => ({ date: `2027-02-0${d0 + k}`, time: '13:00', type: 'creare', author: 'Monica', title: `${name} Ep. ${k + 1}`, series: sid, episode: k + 1 }));
    await call('POST', '/api/notes/bulk', { notes: mk(p1, 'Primo', 4) });     // 4, 5, 6 febbraio
    r = await call('POST', '/api/notes/bulk', { notes: mk(p2, 'Secondo', 6) }); // 6, 7, 8 → deve partire il 7
    assert.deepStrictEqual(r.json.queued, ['Secondo']);
    assert.deepStrictEqual(r.json.notes.map((n) => n.date), ['2027-02-07', '2027-02-08', '2027-02-09']);
    // il primo slitta di un giorno: il secondo va avanti con lui
    r = await call('GET', '/api/data');
    const p1e3 = r.json.notes.find((n) => n.title === 'Primo Ep. 3');
    r = await call('PUT', '/api/notes/' + p1e3.id, { date: '2027-02-08' });
    assert.deepStrictEqual(r.json.queued, ['Secondo']);
    r = await call('GET', '/api/data');
    assert.strictEqual(r.json.notes.find((n) => n.title === 'Secondo Ep. 1').date, '2027-02-09');

    // le 13:00 di lunedì sono del video lungo di Monica: l'episodio di Giulia che cadrebbe lì slitta, e con lui i successivi
    r = await call('POST', '/api/series', { kind: 'lungo', origin: 'miniserie', source: 'x', name: 'Lungo Monica', episodes: 7, longDate: '2027-03-08', editor: 'Monica' });
    await call('POST', '/api/notes', { date: '2027-03-08', time: '13:00', type: 'creare', author: 'Monica', title: 'Video lungo Monica (lunedì)', plan: 'lungo' });
    r = await call('POST', '/api/series', { kind: 'lungo', origin: 'diretto', name: 'Lungo Giulia', episodes: 3, longDate: '2027-03-04', editor: 'Giulia', assignee: 'Giulia' });
    const gid = r.json.item.id;
    r = await call('POST', '/api/notes/bulk', { notes: [
      { date: '2027-03-04', time: '13:00', type: 'creare', author: 'Giulia', title: 'G lungo', series: gid, plan: 'lungo' },
      { date: '2027-03-07', time: '13:00', type: 'creare', author: 'Giulia', title: 'G Ep. 1', series: gid, episode: 1 },
      { date: '2027-03-08', time: '13:00', type: 'creare', author: 'Giulia', title: 'G Ep. 2', series: gid, episode: 2 },
      { date: '2027-03-09', time: '13:00', type: 'creare', author: 'Giulia', title: 'G Ep. 3', series: gid, episode: 3 }
    ] });
    assert.deepStrictEqual(r.json.notes.map((n) => n.date), ['2027-03-04', '2027-03-07', '2027-03-09', '2027-03-10']);
    // un video lungo messo in un giorno già occupato alle 13 slitta al primo giorno libero
    r = await call('POST', '/api/series', { kind: 'lungo', origin: 'diretto', name: 'Lungo occupato', episodes: 1, longDate: '2027-03-08', editor: 'Giulia' });
    const oid = r.json.item.id;
    r = await call('POST', '/api/notes/bulk', { notes: [{ date: '2027-03-08', time: '13:00', type: 'creare', author: 'Giulia', title: 'O lungo', series: oid, plan: 'lungo' }] });
    assert.strictEqual(r.json.notes[0].date, '2027-03-11');

    // eliminando un video lungo con conNote=1 spariscono anche le sue note
    r = await call('POST', '/api/series', { kind: 'lungo', origin: 'diretto', name: 'Sbagliato', episodes: 2, longDate: '2027-05-03', editor: 'Giulia' });
    const sb = r.json.item.id;
    await call('POST', '/api/notes/bulk', { notes: [
      { date: '2027-05-03', time: '13:00', type: 'creare', author: 'Giulia', title: 'S lungo', series: sb, plan: 'lungo' },
      { date: '2027-05-06', time: '13:00', type: 'creare', author: 'Giulia', title: 'S Ep. 1', series: sb, episode: 1 }
    ] });
    r = await call('DELETE', '/api/series/' + sb + '?conNote=1');
    assert.strictEqual(r.json.removedNotes, 2);
    r = await call('GET', '/api/data');
    assert.ok(!r.json.notes.some((n) => n.title.startsWith('S ')));

    // azzera: serve la parola di conferma
    r = await call('POST', '/api/azzera', { conferma: 'no' });
    assert.strictEqual(r.status, 400);
    r = await call('POST', '/api/azzera', { conferma: 'AZZERA' });
    assert.ok(r.json.ok && r.json.note > 0);
    r = await call('GET', '/api/data');
    assert.strictEqual(r.json.notes.length, 0);
    assert.ok(r.json.series.length > 0); // miniserie e video lunghi restano
    await call('POST', '/api/azzera', { conferma: 'AZZERA', tutto: true });
    r = await call('GET', '/api/data');
    assert.strictEqual(r.json.series.length, 0);

    console.log('Test agenda: OK');
  } catch (e) {
    console.error('Test agenda: FALLITO', e);
    process.exitCode = 1;
  } finally {
    server.close();
  }
})();
