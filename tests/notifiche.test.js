/* Prova le notifiche senza mandare niente davvero: le chiamate a ntfy e CallMeBot vengono intercettate.
   Monica riceve su ntfy, Giulia su WhatsApp. */
process.env.SUPABASE_URL = '';
process.env.SUPABASE_SERVICE_ROLE_KEY = '';
process.env.NTFY_MONICA_TOPIC = 'righe-monica-segreto';
process.env.WA_GIULIA_PHONE = '+390000000002';
process.env.WA_GIULIA_KEY = 'g-key';
const assert = require('assert');

const sent = [];
const realFetch = global.fetch;
global.fetch = async (url, opts) => {
  if (String(url).startsWith('https://api.callmebot.com/')) {
    const u = new URL(url);
    sent.push({ to: 'Giulia', via: 'whatsapp', text: u.searchParams.get('text') });
    return new Response('Message queued. You will receive it in a few seconds.', { status: 200 });
  }
  if (String(url).startsWith('https://ntfy.sh/')) {
    const p = JSON.parse(opts.body);
    assert.strictEqual(p.topic, 'righe-monica-segreto');
    assert.ok(!p.title.includes('*'));
    sent.push({ to: 'Monica', via: 'ntfy', text: p.title + '\n' + p.message });
    return new Response('{}', { status: 200 });
  }
  return realFetch(url, opts);
};

const wa = require('../notifiche');
const { app } = require('../server');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, url, body) => {
    const r = await realFetch(base + url, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, json: await r.json() };
  };
  try {
    // Monica scrive una nota: l'avviso arriva solo a Giulia
    let r = await call('POST', '/api/notes', { date: '2026-12-20', time: '21:00', type: 'creare', author: 'Monica', editor: 'Monica', title: 'Chi è Leo? Ep. 7' });
    const id = r.json.note.id;
    await wait(1700);
    assert.strictEqual(sent.length, 1);
    assert.strictEqual(sent[0].to, 'Giulia');
    assert.ok(sent[0].text.includes('Monica ha scritto'));

    // Monica la assegna a Giulia: arriva "tocca a te"
    r = await call('PUT', '/api/notes/' + id, { assignee: 'Giulia', stage: 'voce', editor: 'Monica' });
    await wait(1700);
    assert.strictEqual(sent.length, 2);
    assert.ok(sent[1].text.includes('Tocca a te, Giulia'));

    // Giulia la sposta: avviso a Monica
    await call('PUT', '/api/notes/' + id, { stage: 'montaggio', editor: 'Giulia' });
    await wait(1700);
    assert.strictEqual(sent.length, 3);
    assert.strictEqual(sent[2].to, 'Monica');
    assert.strictEqual(sent[2].via, 'ntfy');
    assert.ok(sent[2].text.includes('Montaggio'));

    // una seconda modifica subito dopo non manda un altro messaggio
    await call('PUT', '/api/notes/' + id, { title: 'Chi è Leo? – Ep. 7', editor: 'Giulia' });
    await wait(300);
    assert.strictEqual(sent.length, 3);

    // eliminazione: avviso all'altra
    await call('DELETE', '/api/notes/' + id + '?da=Giulia');
    await wait(1700);
    assert.strictEqual(sent.length, 4);
    assert.ok(sent[3].text.includes('eliminato'));

    // promemoria: 20 minuti prima, a tutte e due, una volta sola
    const now = new Date('2026-12-20T19:40:00Z'); // 20:40 in Italia
    const state = {
      notes: [
        { id: 'a', date: '2026-12-20', time: '21:00', type: 'creare', stage: 'testo', title: 'Ep. 7', author: 'Monica', assignee: 'Giulia' },
        { id: 'b', date: '2026-12-20', time: '23:00', type: 'uscita', title: 'Più tardi', author: 'Monica' },
        { id: 'c', date: '2026-12-20', time: '21:00', type: 'idea', title: 'Idea', author: 'Monica' }
      ],
      series: [], sent: {}
    };
    let p = wa.plan(state, now);
    assert.strictEqual(p.out.length, 2);
    assert.ok(p.out[0].text.includes('Tra 20 minuti'));
    assert.ok(p.out[0].text.includes('Non risulta ancora pronta'));
    p = wa.plan(Object.assign(state, { sent: p.sent }), now);
    assert.strictEqual(p.out.length, 0);

    // riepilogo del mattino alle 8 (7 UTC d'inverno), uno per ciascuna
    const morning = new Date('2026-12-20T07:05:00Z');
    p = wa.plan({ notes: state.notes, series: [], sent: {} }, morning);
    const m = p.out.filter((x) => x.text.includes('Buongiorno'));
    assert.strictEqual(m.length, 2);
    assert.ok(m.find((x) => x.to === 'Giulia').text.includes('Tocca a te'));

    // stato visibile nell'app e prova
    r = await call('GET', '/api/whatsapp');
    assert.deepStrictEqual(r.json.configurato, { monica: ['ntfy'], giulia: ['whatsapp'] });
    r = await call('GET', '/api/data');
    assert.strictEqual(r.json.sent, undefined);

    console.log('Test notifiche: OK');
  } catch (e) {
    console.error('Test notifiche: FALLITO', e);
    process.exitCode = 1;
  } finally {
    server.close();
  }
})();
