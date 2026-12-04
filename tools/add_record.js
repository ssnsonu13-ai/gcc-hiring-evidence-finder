/*
 * Adds one record to the demo source file, to show the open dashboard
 * updating by itself.   node tools/add_record.js [path-to-json]
 * The new record is a Bengaluru BFSI data-engineering posting dated today,
 * so the headline question gains one GCC and one evidence record.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const E = require('../engine.js');
const seed = require('../data/seed.js');
const createConnector = require('../connectors.js');

const file = path.resolve(process.argv[2] || process.env.DATA_FILE || seed.DEMO_FILE);
if (file === seed.DEMO_FILE) {
  seed.ensureFresh(file);                                   // make the demo file if the app has not been started yet
  let saved = {};
  try { saved = createConnector.readSettingsFile(process.env); } catch (e) { /* ignore */ }
  if (saved.FEED_URL || saved.DATA_FILE) {
    console.error('Note: the app is connected to your own data, so the dashboard will not show this demo record. "node connect.js demo" goes back to the demo data.');
  }
}
const json = JSON.parse(fs.readFileSync(file, 'utf8'));
const id = 'REC-LIVE-' + Date.now().toString(36).toUpperCase();
const now = new Date();
json.records.push({
  id, company: 'Osprey Wealth Technology India', parent_country: 'US', sector: 'BFSI', city: 'Bengaluru',
  role_family: 'Data Engineering', role_title: 'Senior Data Engineer, Wealth Data Platform',
  posted_date: E.localDateString(now), source_name: 'Demo careers page',
  source_url: '/demo-source/' + id, updated_at: now.toISOString()
});
fs.writeFileSync(file, JSON.stringify(json, null, 2));
console.log(JSON.stringify({ added: id, writtenAt: now.toISOString(), file }));
