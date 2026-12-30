import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { devNull, tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { cleanMessage } from '../src/index.js';

const CLI = fileURLToPath(new URL('../bin/cli.js', import.meta.url));

/** @param {import('node:test').TestContext} t */
function setup(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'bboy-commit-lint-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  // Keep the developer's own Git settings and any surrounding hook out of the tests.
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')),
  );
  Object.assign(env, { GIT_CONFIG_GLOBAL: devNull, GIT_CONFIG_NOSYSTEM: '1' });
  /** @param {string[]} args @param {string} [input] */
  const run = (args, input = '') =>
    spawnSync(process.execPath, [CLI, ...args], {
      cwd,
      env,
      input,
      encoding: 'utf8',
      timeout: 20_000,
    });
  /** @param {string[]} args @param {string} [input] */
  const git = (args, input = '') => {
    const identity = ['-c', 'user.name=Test', '-c', 'user.email=test@example.com'];
    const result = spawnSync('git', [...identity, ...args], { cwd, env, input, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  /** @param {string} message */
  const commit = (message) => git(['commit', '-q', '--allow-empty', '-F', '-'], message);
  return { cwd, run, git, commit };
}

test('checks a message file and standard input', (t) => {
  const { cwd, run } = setup(t);
  writeFileSync(join(cwd, 'MSG'), '\nfeat: add thing\n\n# Please enter the commit message\n');
  const good = run(['MSG']);
  assert.deepEqual([good.status, good.stdout, good.stderr], [0, '', '']);
  const bad = run([], 'Added thing.\n');
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /^Added thing\.\n {2}header-format: /);
  assert.equal(run(['-'], 'fix: x').status, 0);
  writeFileSync(join(cwd, 'MSG'), ';c\nfeat: x\n');
  assert.equal(run(['MSG', '--comment-char', ';']).status, 0);
});

test('cleans messages exactly as git stripspace does', (t) => {
  const { git } = setup(t);
  const pieces = ['', ' ', '#', '# note', ' # kept', 'text', 'text  ', '\t', 'a # b', '\r', '##'];
  // Walks through many different line combinations without a random source.
  for (let seed = 1; seed <= 60; seed++) {
    const lines = Array.from({ length: 9 }, (_, i) => pieces[(seed * (i + 3) + i * i) % 11]);
    const text = `${lines.join('\n')}\n`;
    assert.equal(cleanMessage(text).trim(), git(['stripspace', '--strip-comments'], text));
  }
});

test('config file', (t) => {
  const { cwd, run } = setup(t);
  const config = join(cwd, 'config.json');
  writeFileSync(config, '{ "types": ["wip"], "scopes": ["ui-*"] }');
  assert.equal(run(['-c', config], 'wip(ui-a): x').status, 0);
  assert.equal(run(['-c', config], 'wip(b): x').status, 1);
  for (const text of ['{', '[]', '{"rules": {}}', '{"types": "feat"}', 'process.exit(0)']) {
    writeFileSync(config, text);
    assert.equal(run(['-c', config], 'feat: x').status, 2, text);
  }
});

test('checks a range', (t) => {
  const { run, git, commit } = setup(t);
  git(['init', '-q', '-b', 'main']);
  commit('Initial commit');
  git(['tag', 'start']);
  commit('feat: one\n\nBody with é.\n\nRefs: 1');
  assert.equal(run(['--range', 'start..HEAD']).stdout, '1 commit checked, 0 failed\n');
  git(['checkout', '-q', '-b', 'side', 'start']);
  commit('Bad \x1b[31mone');
  git(['checkout', '-q', 'main']);
  git(['merge', '-q', '--no-ff', '-m', 'Bring in the side work', 'side']);

  const result = run(['--range', 'start..main']);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /3 commits checked, 1 failed\n$/);
  assert.match(result.stderr, /^[0-9a-f]{10} Bad \\u001b\[31mone\n/);
  assert.equal(run(['--range', 'start..start']).stdout, '0 commits checked, 0 failed\n');

  // Settings that change what git log prints must not confuse the parser.
  git(['config', 'log.showSignature', 'true']);
  git(['config', 'log.decorate', 'full']);
  git(['config', 'color.ui', 'always']);
  assert.match(run(['--range', 'start..main']).stderr, /3 commits checked, 1 failed\n$/);
});

test('a range cannot inject options', (t) => {
  const { cwd, run, git, commit } = setup(t);
  git(['init', '-q', '-b', 'main']);
  commit('feat: one');
  for (const range of ['--output=pwned', '-n1', '', 'HEAD --output=pwned', 'HEAD;touch pwned']) {
    assert.equal(run([`--range=${range}`]).status, 2, range);
  }
  assert.equal(existsSync(join(cwd, 'pwned')), false);
  const missing = run(['--range', 'nope..HEAD']);
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /^Error: fatal: .*nope/);
});

test('works as a commit-msg hook', { skip: process.platform === 'win32' }, (t) => {
  const { cwd, git, commit } = setup(t);
  git(['init', '-q', '-b', 'main']);
  const hook = `#!/bin/sh\nexec '${process.execPath}' '${CLI}' "$1"\n`;
  writeFileSync(join(cwd, '.git', 'hooks', 'commit-msg'), hook, { mode: 0o755 });
  commit('feat: accepted');
  assert.throws(() => commit('Rejected'));
  assert.equal(git(['log', '--format=%s']), 'feat: accepted');
});

test('usage errors', (t) => {
  const { cwd, run } = setup(t);
  writeFileSync(join(cwd, 'MSG'), 'feat: x');
  assert.equal(run(['--help']).status, 0);
  for (const args of [
    ['MSG', 'MSG'],
    ['MSG', '--range', 'a..b'],
    ['absent'],
    ['.'],
    ['MSG', '--bogus'],
    ['MSG', '-c', 'absent'],
    ['MSG', '--comment-char', ''],
  ]) {
    assert.equal(run(args).status, 2, args.join(' '));
  }
});
