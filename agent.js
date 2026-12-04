/*
 * Command-line agent. Same engine, same source and same rules as the dashboard.
 *   node agent.js "Which Bengaluru BFSI GCCs are hiring data engineers in the past 30 days?"
 */
'use strict';
const E = require('./engine.js');
const createConnector = require('./connectors.js');

(async () => {
  const question = process.argv.slice(2).join(' ');
  if (!question) { console.log('Usage: node agent.js "your question"'); process.exit(1); }
  const settings = createConnector.loadSettings(process.env);
  const connector = createConnector(settings);
  // Read the source exactly as the server does: unusable and repeated rows are left out.
  const loaded = await createConnector.loadRecords(connector, createConnector.dateOrderOf(settings));
  const records = loaded.good, today = loaded.today;

  const interp = E.parseQuestion(question, E.extraVocab(records));
  const d = E.describeFilters(interp.filters);

  console.log('\nData mode: ' + connector.mode.toUpperCase() + '  |  Source: ' + connector.label + '  |  ' + records.length + ' records');
  console.log('Question: ' + interp.question);
  if (interp.status === 'unclear') { console.log('\n' + interp.notes[0] + '\n'); return; }
  console.log('Understood as: ' + [d.sectors, d.cities, d.roleFamilies, d.windowDays, d.includeUndated].join('  |  '));
  interp.notes.forEach(n => console.log('  note: ' + n));
  interp.ambiguities.forEach(a => console.log('  unclear: ' + a.message + '  [' + a.options.map(o => o.label).join(' / ') + ']'));

  const r = E.applyFilters(records, interp.filters, today);
  console.log('\n' + E.summarize(r, interp.filters) + '\n');
  r.gccs.forEach((g, i) => {
    console.log((i + 1) + '. ' + g.company + '  (' + g.sector + ', ' + g.cities.join('/') + ')');
    g.evidence.forEach(e => console.log('     ' + (e.posted_date ? E.prettyDate(e.posted_date) : 'NO DATE    ') + '  ' + e.role_title + '  [' + e.source_name + ']  ' + (e.source_url || 'no link')));
  });
  if (r.gccCount === 0) {
    const s = E.relaxations(records, interp.filters, today);
    if (s.length) console.log('One change that would give results: ' + s.map(x => x.label + ' (' + x.gccCount + (x.gccCount === 1 ? ' GCC)' : ' GCCs)')).join('; '));
  }
  console.log('');
})().catch(e => { console.error('Could not read the source: ' + e.message); process.exit(1); });
