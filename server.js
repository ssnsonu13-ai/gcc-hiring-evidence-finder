/*
 * GCC Hiring Evidence Finder - server.
 * No packages to install: Node 18 or later.   Start with:  node server.js
 *
 *   source --(checked every few seconds)--> connector --> store (last good copy) --(pushed)--> open dashboards
 *                                                              \--> agent (/api/ask), using engine.js
 *
 * Settings are optional. They come from settings.json (written by
 * "node connect.js") and from environment variables. The ones used here:
 *   PORT                 default 4173
 *   HOST                 default 127.0.0.1 (this computer only); 0.0.0.0 shares it on the network
 *   POLL_MS              how often the source is checked, in milliseconds
 *   DATE_ORDER           DMY or MDY, for sources that write dates like 03/04/2026
 *   DASHBOARD_PASSWORD   if set, the browser asks for this password before showing anything
 */
'use strict';
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const E = require('./engine.js');
const createConnector = require('./connectors.js');

let settings, connector;
try {
  settings = createConnector.loadSettings(process.env);
  connector = createConnector(settings);
} catch (err) {
  console.error('Could not start: ' + err.message);
  process.exit(1);
}

// Hosting services run the app inside their own network, so it must listen on every address there.
const HOSTED = ['RENDER', 'RAILWAY_ENVIRONMENT', 'FLY_APP_NAME', 'DYNO', 'K_SERVICE'].some(k => process.env[k]);
const PORT = parseInt(settings.PORT || '4173', 10);
const HOST = String(settings.HOST || (HOSTED ? '0.0.0.0' : '127.0.0.1'));
const POLL_MS = Math.max(250, parseInt(settings.POLL_MS || '', 10) || connector.defaultPollMs);
const DATE_ORDER = createConnector.dateOrderOf(settings);
const PASSWORD = String(settings.DASHBOARD_PASSWORD || '');
const LOCAL_ONLY = HOST === '127.0.0.1' || HOST === 'localhost' || HOST === '::1';

// ---- Store: always holds the last GOOD snapshot --------------------------
const store = {
  records: [], version: 0, hash: null, rejected: [], vocab: E.vocabFor([]), quality: null,
  lastSuccessAt: null, lastAttemptAt: null, lastChangeAt: null, lastError: null,
  latestSourceRecordAt: null
};
const clients = new Set();

// What the dashboard needs to tell the person about rows it could not use.
function qualityOf(good, rejected) {
  const unreadable = good.filter(r => r.date_issue === 'unreadable');
  const hint = E.dateOrderHint(unreadable.map(r => r.date_text));
  return {
    rowWord: connector.rowWord,
    rejected: rejected.length, rejectedSample: rejected.slice(0, 5),
    unreadableDates: unreadable.length, dateExample: unreadable.length ? unreadable[0].date_text : null,
    futureDates: good.filter(r => r.date_issue === 'in the future').length,
    dateOrder: DATE_ORDER, numberDates: hint.count, suggestedDateOrder: hint.suggests
  };
}

function statusPayload() {
  return {
    mode: connector.mode, connector: connector.kind, sourceLabel: connector.label,
    pollMs: POLL_MS, transport: 'Server checks the source every ' + (POLL_MS / 1000) + ' s and pushes changes to the browser (server-sent events)',
    version: store.version, recordCount: store.records.length, rejectedCount: store.rejected.length,
    quality: store.quality,
    lastSuccessAt: store.lastSuccessAt, lastAttemptAt: store.lastAttemptAt, lastChangeAt: store.lastChangeAt,
    lastError: store.lastError, latestSourceRecordAt: store.latestSourceRecordAt,
    serverTime: new Date().toISOString(), today: E.localDateString(new Date())
  };
}
function statePayload() { return { status: statusPayload(), records: store.records, vocab: store.vocab }; }
function broadcast(event, data) {
  const msg = 'event: ' + event + '\ndata: ' + JSON.stringify(data) + '\n\n';
  clients.forEach(res => res.write(msg));
}

let syncing = false;
async function sync() {
  if (syncing) return;
  syncing = true;
  const now = new Date().toISOString();
  store.lastAttemptAt = now;
  let changed = false;
  try {
    const { total, good, rejected } = await createConnector.loadRecords(connector, DATE_ORDER);
    if (total > 0 && good.length === 0) {
      throw new Error('the source returned ' + total + ' ' + connector.rowWord + (total === 1 ? '' : 's') +
        ' but none could be used (first problem: ' + rejected[0].reason + ')');
    }
    const hash = crypto.createHash('sha1').update(JSON.stringify([good, rejected])).digest('hex');
    if (hash !== store.hash) {
      store.records = good; store.rejected = rejected; store.hash = hash;
      store.vocab = E.vocabFor(good); store.quality = qualityOf(good, rejected);
      store.version++; store.lastChangeAt = now; changed = true;
      let latest = null;
      good.forEach(r => { const t = r.updated_at || r.posted_date; if (t && (!latest || t > latest)) latest = t; });
      store.latestSourceRecordAt = latest;
    }
    store.lastSuccessAt = now;
    store.lastError = null;
  } catch (err) {
    // Keep the previous snapshot. Only the status changes.
    store.lastError = { at: now, message: String(err && err.message ? err.message : err) };
  }
  syncing = false;
  broadcast(changed ? 'state' : 'status', changed ? statePayload() : statusPayload());
}

// ---- Agent ---------------------------------------------------------------
function ask(question) {
  const interp = E.parseQuestion(question, store.vocab.extra);
  const today = E.localDateString(new Date());
  const out = { interpretation: interp, dataVersion: store.version, today };
  if (interp.status !== 'unclear') {
    const r = E.applyFilters(store.records, interp.filters, today);
    out.answer = E.summarize(r, interp.filters);
    out.counts = { gccs: r.gccCount, records: r.recordCount, dated: r.datedCount, undated: r.undatedCount, outsideWindow: r.outsideWindowCount };
    out.results = r.gccs;
    out.suggestions = r.gccCount === 0 ? E.relaxations(store.records, interp.filters, today) : [];
  }
  return out;
}

// ---- HTTP ----------------------------------------------------------------
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon'
};
// Sent with every answer. The page may only load its own files, and links never reveal the dashboard's address.
const SAFETY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'x-frame-options': 'DENY',
  'content-security-policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
};
function sendJson(res, code, obj) {
  res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(obj));
}
function sendText(res, code, text, extra) {
  res.writeHead(code, Object.assign({ 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' }, extra || {}));
  res.end(text);
}
function esc(s) { return String(s === null || s === undefined ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
function readBody(req) {
  return new Promise((resolve, reject) => {
    let b = '';
    req.on('data', c => { b += c; if (b.length > 1e5) { reject(new Error('too large')); req.destroy(); } });
    req.on('end', () => resolve(b));
    req.on('error', reject);
  });
}

// Optional password (DASHBOARD_PASSWORD). The browser shows its own sign-in
// box; any user name is accepted and only the password is checked.
// Returns true (allowed), false (wrong password) or null (no password sent).
function passwordCheck(req) {
  if (!PASSWORD) return true;
  const header = String(req.headers.authorization || '');
  if (!/^basic /i.test(header)) return null;
  const given = Buffer.from(header.slice(6).trim(), 'base64').toString('utf8');
  const pass = given.slice(given.indexOf(':') + 1);
  const a = crypto.createHash('sha256').update(pass).digest();
  const b = crypto.createHash('sha256').update(PASSWORD).digest();
  return crypto.timingSafeEqual(a, b);
}

function demoSourcePage(rec) {
  return '<!doctype html><meta charset="utf-8"><title>Demo source ' + esc(rec.id) + '</title>' +
    '<body style="font:16px/1.5 system-ui,sans-serif;max-width:640px;margin:40px auto;padding:0 16px;color:#1c2330">' +
    '<p style="background:#fff4d6;border:1px solid #d9a400;padding:10px 14px;border-radius:6px"><b>Synthetic demo record.</b> ' +
    'This page stands in for the original posting. The company and the role are invented. With your own data connected, this link opens the real source page.</p>' +
    '<h1 style="font-size:22px">' + esc(rec.role_title) + '</h1>' +
    '<p>' + esc(rec.company) + ' · ' + esc(rec.city) + ' · ' + esc(rec.sector) + '</p>' +
    '<table cellpadding="6" style="border-collapse:collapse">' +
    [['Record', rec.id], ['Role family', rec.role_family], ['Posted', rec.posted_date ? E.prettyDate(rec.posted_date) : 'No date in source (' + rec.date_issue + ')'],
      ['Source', rec.source_name], ['Parent country', rec.parent_country], ['Source record updated', rec.updated_at || 'Not given']]
      .map(r => '<tr><td style="color:#5b6577">' + esc(r[0]) + '</td><td>' + esc(r[1]) + '</td></tr>').join('') +
    '</table></body>';
}

const server = http.createServer(async (req, res) => {
  Object.keys(SAFETY_HEADERS).forEach(k => res.setHeader(k, SAFETY_HEADERS[k]));
  try {
    let url;
    try { url = new URL(req.url, 'http://localhost'); } catch (e) { return sendText(res, 400, 'Bad request'); }
    const p = url.pathname;

    // For hosting services that ask "are you alive?". It shows no data, so it needs no password.
    if (p === '/healthz') return sendJson(res, 200, { ok: true });

    const allowed = passwordCheck(req);
    if (allowed !== true) {
      if (allowed === false) await new Promise(r => setTimeout(r, 400));      // slows down password guessing
      return sendText(res, 401, 'This dashboard needs a password.', { 'www-authenticate': 'Basic realm="GCC Hiring Evidence Finder", charset="UTF-8"' });
    }

    if (p === '/api/ask') {
      let question = url.searchParams.get('q') || '';
      if (req.method === 'POST') {
        try { question = JSON.parse(await readBody(req)).question || ''; }
        catch (e) { return sendJson(res, 400, { error: 'Send JSON like {"question":"..."}' }); }
      } else if (req.method !== 'GET') return sendText(res, 405, 'Method not allowed', { allow: 'GET, POST' });
      return sendJson(res, 200, ask(String(question).slice(0, 500)));
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') return sendText(res, 405, 'Method not allowed', { allow: 'GET, HEAD' });

    if (p === '/api/state') return sendJson(res, 200, statePayload());

    if (p === '/api/stream') {
      if (req.method !== 'GET') return sendText(res, 405, 'Method not allowed', { allow: 'GET' });
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive', 'x-accel-buffering': 'no' });
      res.write('retry: 2000\n\n');
      res.write('event: state\ndata: ' + JSON.stringify(statePayload()) + '\n\n');
      clients.add(res);
      req.on('close', () => clients.delete(res));
      return;
    }

    // Stand-in source pages exist only for the invented demo records.
    if (p.startsWith('/demo-source/')) {
      let id = null;
      try { id = decodeURIComponent(p.slice('/demo-source/'.length)); } catch (e) { /* not a valid address */ }
      const rec = connector.mode === 'demo' && id !== null ? store.records.find(r => r.id === id) : null;
      res.writeHead(rec ? 200 : 404, { 'content-type': MIME['.html'], 'cache-control': 'no-store' });
      return res.end(rec ? demoSourcePage(rec) : '<p>That record is no longer in the source.</p>');
    }

    // Static files: only what is inside the public folder, plus engine.js.
    const file = p === '/' ? '/index.html' : p;
    const base = file === '/engine.js' ? __dirname : path.join(__dirname, 'public');
    const full = path.normalize(path.join(base, file));
    if (file.indexOf('\0') !== -1 || !full.startsWith(base + path.sep)) return sendText(res, 403, 'Not allowed');
    fs.readFile(full, (err, buf) => {
      if (err) return sendText(res, 404, 'Not found');
      res.writeHead(200, { 'content-type': MIME[path.extname(full)] || 'application/octet-stream', 'cache-control': 'no-store' });
      res.end(buf);
    });
  } catch (err) {
    sendJson(res, 500, { error: String(err.message || err) });
  }
});

server.on('error', err => {
  if (err.code === 'EADDRINUSE') {
    console.error('Port ' + PORT + ' is already in use. The app may already be running: try opening http://localhost:' + PORT +
      '\nTo start a second copy, pick another port, for example:  PORT=5000 node server.js   (PowerShell:  $env:PORT = \'5000\'; node server.js)');
  } else if (err.code === 'EADDRNOTAVAIL' || err.code === 'ENOTFOUND') {
    console.error('HOST "' + HOST + '" is not an address of this computer. Use 127.0.0.1 (this computer only) or 0.0.0.0 (share on the network).');
  } else {
    console.error('Could not start: ' + err.message);
  }
  process.exit(1);
});

sync().then(() => {
  setInterval(sync, POLL_MS);
  // A small sign of life, so connections that pass through a hosting service are not cut when the source is checked rarely.
  setInterval(() => clients.forEach(res => res.write(': still here\n\n')), 25000);
  server.listen(PORT, HOST, () => {
    console.log('GCC Hiring Evidence Finder is running.');
    console.log('Open:  http://localhost:' + PORT + (LOCAL_ONLY ? '   (this computer only)' : ''));
    if (!LOCAL_ONLY) {
      const lan = [];
      Object.values(os.networkInterfaces()).forEach(list => (list || []).forEach(a => { if (a.family === 'IPv4' && !a.internal) lan.push(a.address); }));
      lan.forEach(a => console.log('Others on your network:  http://' + a + ':' + PORT));
      console.log(PASSWORD ? 'A password is set: the browser will ask for it.' : 'No password is set: anyone who can reach this address can see the dashboard.');
    }
    console.log('Data:  ' + connector.mode.toUpperCase() + ' | ' + connector.label + ' | checked every ' + POLL_MS / 1000 + ' s');
    console.log(store.lastError
      ? 'First check FAILED: ' + store.lastError.message
      : 'Loaded ' + store.records.length + ' records (' + store.rejected.length + ' skipped).');
    console.log('Press Ctrl+C to stop.');
  });
});
process.on('SIGTERM', () => process.exit(0));
