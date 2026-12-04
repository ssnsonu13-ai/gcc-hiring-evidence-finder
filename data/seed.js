/*
 * Makes the built-in demo data (data/demo_records.json). SYNTHETIC.
 * Every company name is invented and every record is made up. Dates are
 * written relative to the day the data is made, so "past 30 days" stays
 * meaningful. The app remakes this file by itself once a day.
 *
 *   node data/seed.js              make a fresh demo file now
 *   node data/seed.js other.json   write it somewhere else
 */
'use strict';
const fs = require('fs');
const path = require('path');
const E = require('../engine.js');

const DEMO_FILE = path.join(__dirname, 'demo_records.json');

const COMPANIES = [
  ['Halden Bank Technology Centre', 'BFSI', 'UK', ['Bengaluru', 'Pune']],
  ['Meridian Mutual Insurance Global Hub', 'BFSI', 'US', ['Bengaluru', 'Hyderabad']],
  ['Corvane Capital Services India', 'BFSI', 'US', ['Bengaluru', 'Mumbai']],
  ['Tessellate Payments India', 'BFSI', 'Netherlands', ['Bengaluru']],
  ['Fenwick & Lowe Bank GCC', 'BFSI', 'Canada', ['Bengaluru', 'Chennai']],
  ['Sable Re Insurance Services', 'BFSI', 'Switzerland', ['Bengaluru', 'Gurugram']],
  ['Osprey Wealth Technology India', 'BFSI', 'US', ['Pune', 'Mumbai']],
  ['Auric Asset Management GCC', 'BFSI', 'Singapore', ['Hyderabad', 'Mumbai']],
  ['Larkfield Retail Tech Centre', 'Retail & Consumer', 'US', ['Bengaluru', 'Chennai']],
  ['Pelham Foods Global Services', 'Retail & Consumer', 'UK', ['Gurugram', 'Pune']],
  ['Quillon Pharma Innovation Hub', 'Healthcare & Life Sciences', 'Germany', ['Hyderabad', 'Bengaluru']],
  ['Wrenfield Health Systems India', 'Healthcare & Life Sciences', 'US', ['Chennai', 'Hyderabad']],
  ['Marlow Medical Devices GCC', 'Healthcare & Life Sciences', 'Ireland', ['Pune']],
  ['Calder Software India', 'Technology', 'US', ['Bengaluru', 'Hyderabad', 'Noida']],
  ['Ironbridge Semiconductors India', 'Technology', 'US', ['Bengaluru', 'Noida']],
  ['Vantor Motors Engineering Centre', 'Manufacturing & Automotive', 'Germany', ['Pune', 'Chennai']],
  ['Kestrel Aero Systems India', 'Manufacturing & Automotive', 'France', ['Bengaluru', 'Hyderabad']],
  ['Skerry Energy Digital Hub', 'Energy', 'Norway', ['Pune', 'Gurugram']],
  ['Nimbus Telecom Global Centre', 'Telecom', 'Sweden', ['Gurugram', 'Noida', 'Bengaluru']],
  ['Zephyr Logistics Tech India', 'Retail & Consumer', 'Denmark', ['Mumbai', 'Chennai']]
];

const TITLES = {
  'Data Engineering': ['Senior Data Engineer', 'Data Engineer II', 'Lead Data Engineer, Lakehouse', 'Data Platform Engineer', 'Staff Data Engineer, Streaming'],
  'Data Science & ML': ['Data Scientist', 'Machine Learning Engineer', 'Senior Applied Scientist', 'ML Ops Engineer'],
  'Software Engineering': ['Software Engineer II', 'Senior Backend Engineer', 'Full-Stack Developer', 'Principal Software Engineer'],
  'Cloud & DevOps': ['Cloud Platform Engineer', 'Site Reliability Engineer', 'DevOps Engineer'],
  'Cybersecurity': ['Security Analyst', 'Senior Application Security Engineer', 'Identity and Access Lead'],
  'Product Management': ['Product Manager', 'Senior Product Owner'],
  'Risk & Compliance': ['Model Risk Analyst', 'Compliance Controls Lead', 'KYC Operations Manager'],
  'Finance Operations': ['Finance Operations Analyst', 'FP&A Manager', 'Record-to-Report Lead']
};
const SOURCES = ['Demo careers page', 'Demo job board'];

// Builds the demo data for a given day (today when no day is given).
function build(now) {
  const today = now || new Date();
  function daysAgo(n) { const d = new Date(today); d.setDate(d.getDate() - n); return d; }
  function iso(n) { return E.localDateString(daysAgo(n)); }
  function stamp(n, h) {
    const d = daysAgo(n); d.setHours(h, 15, 0, 0);
    // never stamp a record later than "now": a record cannot be updated in the future
    return (d > today ? new Date(today.getTime() - 3600000) : d).toISOString();
  }

  // Small seeded generator, so the same day always gives the same data.
  let s = 20261203;
  function rnd() { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296; }
  function pick(a) { return a[Math.floor(rnd() * a.length)]; }

  const companies = COMPANIES.map(c => ({ company: c[0], sector: c[1], parent_country: c[2], cities: c[3] }));
  const byName = name => companies.find(c => c.company.startsWith(name));

  let n = 0;
  const records = [];
  function add(c, city, family, age, title) {
    n++;
    const id = 'REC-' + String(n).padStart(4, '0');
    records.push({
      id, company: c.company, parent_country: c.parent_country, sector: c.sector, city,
      role_family: family, role_title: title || pick(TITLES[family]),
      posted_date: age === null ? null : iso(age),
      source_name: pick(SOURCES), source_url: '/demo-source/' + id,
      updated_at: stamp(age === null ? 3 : age, 9 + (n % 8))
    });
  }

  // --- Hand-set records behind the headline question ---------------------
  // "Which Bengaluru BFSI GCCs have evidence of hiring data engineers in the past 30 days?"
  // Expected: 5 GCCs, 9 dated records; 2 undated records left out; 1 GCC only at 90 days.
  const DE = 'Data Engineering', B = 'Bengaluru';
  add(byName('Halden'), B, DE, 2, 'Senior Data Engineer, Payments Data');
  add(byName('Halden'), B, DE, 9, 'Data Engineer II');
  add(byName('Halden'), B, DE, 20, 'Lead Data Engineer, Lakehouse');
  add(byName('Halden'), B, DE, null, 'Data Platform Engineer');
  add(byName('Halden'), B, DE, 47, 'Data Engineer II');
  add(byName('Meridian'), B, DE, 5, 'Senior Data Engineer, Claims Analytics');
  add(byName('Meridian'), B, DE, 14, 'Data Engineer II');
  add(byName('Corvane'), B, DE, 1, 'Staff Data Engineer, Streaming');
  add(byName('Corvane'), B, DE, 26, 'Data Platform Engineer');
  add(byName('Tessellate'), B, DE, 11, 'Senior Data Engineer');
  add(byName('Fenwick'), B, DE, 29, 'Data Engineer II');
  add(byName('Fenwick'), B, DE, null, 'Lead Data Engineer');
  add(byName('Sable'), B, DE, 41, 'Senior Data Engineer, Risk Data');

  // --- Filler across the rest of the market ------------------------------
  const families = Object.keys(TITLES);
  let made = 0;
  while (made < 130) {
    const c = pick(companies), city = pick(c.cities), family = pick(families);
    if (city === B && c.sector === 'BFSI' && family === DE) continue;       // keep the headline numbers fixed
    const age = rnd() < 0.07 ? null : Math.floor(rnd() * rnd() * 120);
    add(c, city, family, age);
    made++;
  }

  const day = E.localDateString(today);
  return {
    _notice: 'SYNTHETIC DEMO DATA. All companies and postings are invented. Generated ' + day + ' by data/seed.js.',
    _generated: day,
    records
  };
}

function write(file, now) {
  const data = build(now);
  fs.writeFileSync(file || DEMO_FILE, JSON.stringify(data, null, 2));
  return data;
}

// Makes sure the demo file exists and was made today. Returns null when the
// file is ready. If the file cannot be written (a read-only disk), returns
// the demo records themselves so the demo still works from memory.
function ensureFresh(file, now) {
  const target = file || DEMO_FILE;
  const today = E.localDateString(now || new Date());
  try {
    if (JSON.parse(fs.readFileSync(target, 'utf8'))._generated === today) return null;
  } catch (e) { /* missing or unreadable: make a new one */ }
  try { write(target, now); return null; } catch (e) { return build(now).records; }
}

module.exports = { DEMO_FILE, build, write, ensureFresh };

if (require.main === module) {
  const out = process.argv[2] || DEMO_FILE;
  const data = write(out);
  console.log('Wrote ' + data.records.length + ' demo records to ' + out);
}
