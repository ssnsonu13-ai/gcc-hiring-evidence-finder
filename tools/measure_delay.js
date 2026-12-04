/*
 * Measures how long a change to the source takes to reach an open dashboard
 * connection on a RUNNING server (default http://localhost:4173, demo file).
 * It adds one record per trial, times the push, then restores the file.
 *   node tools/measure_delay.js [trials] [baseUrl] [path-to-json]
 */
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const E = require('../engine.js');
const seed = require('../data/seed.js');

const trials = parseInt(process.argv[2] || '5', 10);
const base = process.argv[3] || 'http://localhost:4173';
const file = path.resolve(process.argv[4] || seed.DEMO_FILE);
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const original = fs.readFileSync(file, 'utf8');
  let onState = null, status = null;
  const req = http.get(base + '/api/stream', res => {
    let buf = '';
    res.on('data', c => {
      buf += c; let i;
      while ((i = buf.indexOf('\n\n')) !== -1) {
        const block = buf.slice(0, i); buf = buf.slice(i + 2);
        const ev = (block.match(/^event: (.*)$/m) || [])[1], data = (block.match(/^data: (.*)$/m) || [])[1];
        if (ev === 'state') { const s = JSON.parse(data); status = s.status; if (onState) onState(s); }
      }
    });
  });
  await sleep(1500);
  const delays = [];
  try {
    for (let t = 0; t < trials; t++) {
      await sleep(300 + Math.random() * 2500);               // start at a random point in the polling cycle
      const json = JSON.parse(fs.readFileSync(file, 'utf8'));
      const id = 'REC-TIMING-' + t + '-' + Date.now().toString(36);
      const now = new Date();
      json.records.push({ id, company: 'Osprey Wealth Technology India', parent_country: 'US', sector: 'BFSI', city: 'Bengaluru', role_family: 'Data Engineering', role_title: 'Timing test record', posted_date: E.localDateString(now), source_name: 'Demo timing test', source_url: '/demo-source/' + id, updated_at: now.toISOString() });
      const arrived = new Promise(resolve => { onState = s => { if (s.records.some(r => r.id === id)) resolve(Date.now()); }; });
      const t0 = Date.now();
      fs.writeFileSync(file, JSON.stringify(json, null, 2));
      const t1 = await Promise.race([arrived, sleep(15000).then(() => null)]);
      delays.push(t1 ? t1 - t0 : null);
      console.log('trial ' + (t + 1) + ': ' + (t1 ? (t1 - t0) + ' ms' : 'no update within 15 s'));
    }
  } finally {
    fs.writeFileSync(file, original);                           // put the demo data back
    req.destroy();
  }
  const ok = delays.filter(d => d !== null).sort((a, b) => a - b);
  console.log(JSON.stringify({ mode: status && status.mode, pollMs: status && status.pollMs, trials, received: ok.length, minMs: ok[0], medianMs: ok[Math.floor(ok.length / 2)], maxMs: ok[ok.length - 1] }));
  process.exit(0);
})();
