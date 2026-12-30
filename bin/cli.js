#!/usr/bin/env node
import { readFileSync, statSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { cleanMessage, lint, readCommits, resolveConfig } from '../src/index.js';

const HELP = `Usage: bboy-commit-lint <message-file> [options]
       bboy-commit-lint --range <revisions> [options]
       bboy-commit-lint [options] < message

  -r, --range <revisions>      Check commits from git log, such as origin/main..HEAD
  -c, --config <file>          JSON settings
      --comment-char <prefix>  Comment prefix in a message file (default #)
  -h, --help                   Show this help

Exit codes: 0 all messages pass, 1 a message fails, 2 usage, file or git error`;

// A file from "git commit --verbose" also holds the diff, so allow more than one message needs.
const MAX_FILE_SIZE = 50_000_000;

/** @param {string} message @param {number} code */
function stop(message, code) {
  console.error(message);
  process.exitCode = code;
}

/** Shows control and direction characters as escapes. @param {string} text */
const safeText = (text) =>
  text.replace(/[\p{Cc}\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/gu, (char) => {
    const code = char.charCodeAt(0);
    return `\\u${code.toString(16).padStart(4, '0')}`;
  });

/** @param {string | number} path */
function readText(path) {
  if (typeof path === 'string' && statSync(path).size > MAX_FILE_SIZE) {
    throw new Error(`File is too large: ${path}`);
  }
  return readFileSync(path, 'utf8');
}

/** @param {string} path */
function readConfig(path) {
  const text = readText(path).replace(/^\uFEFF/, '');
  try {
    return resolveConfig(JSON.parse(text));
  } catch (error) {
    throw new Error(`${path}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/** @param {import('../src/index.js').Result} result @param {string} [hash] */
function show(result, hash) {
  if (result.valid) return;
  // Headers have no length limit here, so keep the output readable.
  const header = result.header.length > 200 ? `${result.header.slice(0, 200)}…` : result.header;
  console.error(`${hash ? `${hash.slice(0, 10)} ` : ''}${safeText(header)}`);
  for (const { rule, message } of result.problems) console.error(`  ${rule}: ${safeText(message)}`);
}

function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      range: { type: 'string', short: 'r' },
      config: { type: 'string', short: 'c' },
      'comment-char': { type: 'string', default: '#' },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  if (values.help) return console.log(HELP);
  const [file, ...extra] = positionals;
  if (extra.length > 0 || (file !== undefined && values.range !== undefined)) return stop(HELP, 2);
  const config = values.config === undefined ? resolveConfig() : readConfig(values.config);

  if (values.range !== undefined) {
    const commits = readCommits(values.range);
    let failed = 0;
    for (const { hash, parents, message } of commits) {
      // A commit with several parents is a merge, whatever its message says.
      if (parents > 1) continue;
      const result = lint(message, config);
      show(result, hash);
      if (!result.valid) failed++;
    }
    const summary = `${commits.length} commit${commits.length === 1 ? '' : 's'} checked, ${failed} failed`;
    return failed > 0 ? stop(summary, 1) : console.log(summary);
  }

  const text =
    file === undefined || file === '-'
      ? readText(0).trimEnd()
      : cleanMessage(readText(file), values['comment-char']);
  const result = lint(text, config);
  show(result);
  if (!result.valid) process.exitCode = 1;
}

try {
  main();
} catch (error) {
  const stderr = error instanceof Error && 'stderr' in error ? String(error.stderr).trim() : '';
  const message = error instanceof Error ? error.message : String(error);
  stop(`Error: ${safeText(stderr.split('\n')[0] || message)}`, 2);
}
