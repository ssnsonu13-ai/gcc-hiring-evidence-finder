/*
 * One command that tells you whether the app works on this computer.
 *
 *   node check.js
 *
 * It starts its own private copy of the app on made-up data, tries everything
 * the app must do, and prints the result in plain words. It does not touch a
 * dashboard that is already running, and it does not touch your own data.
 */
'use strict';
const major = parseInt(process.versions.node.split('.')[0], 10);
if (major < 18) {
  console.log('PROBLEM: this computer has Node.js ' + process.versions.node + '. The app needs version 18 or newer.');
  console.log('Install the "LTS" version from https://nodejs.org and run this again.');
  process.exit(1);
}
console.log('Checking the app. This takes less than a minute.\n');
require('./tests/run_tests.js');
