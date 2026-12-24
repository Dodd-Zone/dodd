#!/usr/bin/env node
// Reads one home for the Providers page and prints what it is and holds as JSON (home-files.cjs):
//   node read-home.cjs <claude|codex|antigravity> <folder>
// A child process on purpose: a folder on a dead network drive can block a file call for good, and the dashboard hosts the scheduler, too.
"use strict";

const { readHome } = require("./home-files.cjs");

process.stdout.write(JSON.stringify(readHome(process.argv[2], process.argv[3])));
