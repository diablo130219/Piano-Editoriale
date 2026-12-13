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

    console.log('Test agenda: OK');
  } catch (e) {
    console.error('Test agenda: FALLITO', e);
    process.exitCode = 1;
  } finally {
    server.close();
  }
})();
