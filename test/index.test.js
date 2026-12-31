import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  cleanMessage,
  lint,
  matchesPattern,
  parseCommit,
  resolveConfig,
  validateRange,
} from '../src/index.js';

/** @param {string} message @param {Parameters<typeof lint>[1]} [settings] */
const rules = (message, settings) => lint(message, settings).problems.map(({ rule }) => rule);

/** @param {string} message */
const footers = (message) =>
  parseCommit(message).footers.map(({ token, separator, value }) => token + separator + value);

test('parses the forms described by the specification', () => {
  const both = parseCommit(
    'feat(api)!: allow config to extend\n\nFirst paragraph.\n\nSecond one.\n\nReviewed-by: Z\nRefs: #123\nBREAKING CHANGE: `extends` changed\nmeaning',
  );
  assert.equal(both.type, 'feat');
  assert.equal(both.scope, 'api');
  assert.equal(both.description, 'allow config to extend');
  assert.equal(both.body, 'First paragraph.\n\nSecond one.');
  assert.equal(both.breaking, true);
  assert.deepEqual(both.footers, [
    { token: 'Reviewed-by', separator: ': ', value: 'Z' },
    { token: 'Refs', separator: ': ', value: '#123' },
    { token: 'BREAKING CHANGE', separator: ': ', value: '`extends` changed\nmeaning' },
  ]);

  const plain = parseCommit('docs: correct spelling');
  assert.deepEqual(
    [plain.type, plain.scope, plain.body, plain.footers, plain.breaking],
    ['docs', undefined, '', [], false],
  );
  assert.equal(parseCommit('feat!: x').breaking, true);
  assert.equal(parseCommit('feat: x\n\nBREAKING-CHANGE: y').breaking, true);
  assert.equal(parseCommit('feat: x\r\n\r\nbody\r\n').body, 'body');
});

test('separates footers from the body', () => {
  assert.deepEqual(footers('fix: x\n\nFixes #12\nCloses #13'), ['Fixes #12', 'Closes #13']);
  assert.deepEqual(footers('fix: x\n\nNote: this is prose.\n\nMore prose.'), []);
  assert.deepEqual(footers('fix: x\n\nNote: prose.\n\nMore.\n\nRefs: 1\n\nAcked-by: A'), [
    'Refs: 1',
    'Acked-by: A',
  ]);
  assert.deepEqual(footers('fix: x\n\nprose\nRefs: 1'), []);
  // An explanation in several paragraphs still belongs to the breaking change.
  assert.deepEqual(footers('fix: x\n\nBREAKING CHANGE: one\n\ntwo\n\nRefs: 1'), [
    'BREAKING CHANGE: one\n\ntwo',
    'Refs: 1',
  ]);
  assert.equal(parseCommit('fix: x\n\nBREAKING CHANGE #1').breaking, false);
  assert.equal(parseCommit('fix: x\n\nBREAKING-CHANGE #1').breaking, false);
});

test('accepts valid messages', () => {
  for (const message of [
    'feat: add thing',
    'fix(parser): handle "quotes": and colons',
    'refactor!: drop Node 18',
    'chore(release): 1.0.0',
    'docs: etc...',
    'revert: feat: add thing\n\nRefs: 676104e',
    'feat: über 日本',
    'feat: x\n\nThis is a\nbreaking change for nobody.',
  ]) {
    assert.deepEqual(rules(message), [], message);
  }
});

test('reports each header problem', () => {
  /** @type {[string, string[]][]} */
  const cases = [
    ['', ['empty']],
    [' \n ', ['empty']],
    ['add thing', ['header-format']],
    ['feat:no space', ['header-format']],
    ['feat:', ['header-format']],
    ['feat : x', ['header-format']],
    ['feat (a): x', ['header-format']],
    ['feat(a: x', ['header-format']],
    ['feat(a)(b): x', ['header-format']],
    ['feat!(a): x', ['header-format']],
    [': x', ['header-format']],
    [' feat: x', ['header-format']],
    ['feat:  x', ['description-format']],
    ['feat(): x', ['scope-format']],
    ['feat( a): x', ['scope-format']],
    ['feature: x', ['type']],
    ['__proto__: x', ['type']],
    ['Feat: x', ['type-case']],
    ['feat(API): x', ['scope-case']],
    ['feat: x.', ['full-stop']],
    [`feat: ${'x'.repeat(67)}`, ['header-length']],
    ['feat: x\nbody', ['body-blank-line']],
    ['Oops: X.', ['type', 'type-case', 'full-stop']],
  ];
  for (const [message, expected] of cases) assert.deepEqual(rules(message), expected, message);
  assert.deepEqual(rules(`feat: ${'x'.repeat(66)}`), []);
  // Characters are counted, not UTF-16 units.
  assert.deepEqual(rules(`feat: ${'😀'.repeat(66)}`), []);
});

test('reports breaking change footers that tools would miss', () => {
  assert.deepEqual(rules('feat: x\n\nbreaking change: y'), ['breaking-change']);
  assert.deepEqual(rules('feat: x\n\nBREAKING CHANGE:y'), ['breaking-change']);
  assert.deepEqual(rules('feat: x\n\nBREAKING CHANGE:'), ['breaking-change']);
  assert.deepEqual(rules('feat: x\n\nbody\nBREAKING CHANGE: y'), ['footer-blank-line']);
  assert.deepEqual(rules('feat: x\n\nbody\nBREAKING CHANGE: y\n\nRefs: 1'), ['footer-blank-line']);
  assert.deepEqual(rules('feat: x\n\nRefs: 1\nBREAKING CHANGE: y'), []);
});

test('settings change the rules', () => {
  assert.deepEqual(rules('wip: x', { types: ['wip'] }), []);
  assert.deepEqual(rules('feat: x', { requireScope: true }), ['scope-required']);
  assert.deepEqual(rules('feat(ui-menu): x', { scopes: ['api', 'ui-*'] }), []);
  assert.deepEqual(rules('feat(uimenu): x', { scopes: ['api', 'ui-*'] }), ['scope']);
  assert.deepEqual(rules('feat: Add', { descriptionCase: 'lower' }), ['description-case']);
  assert.deepEqual(rules('feat: API keys', { descriptionCase: 'lower' }), []);
  assert.deepEqual(
    rules('FEAT(A): x.', { typeCase: 'any', scopeCase: 'any', allowFullStop: true }),
    [],
  );
  assert.deepEqual(rules('feat: x', { maxHeaderLength: 6 }), ['header-length']);
});

test('merge, revert and fixup commits', () => {
  /** @type {[string, string][]} */
  const cases = [
    ["Merge branch 'a' into b", 'merge'],
    ["Merge branches 'a' and 'b'", 'merge'],
    ["Merge remote-tracking branch 'origin/main'", 'merge'],
    ['Merge pull request #1 from a/b', 'merge'],
    ['Merge 0123abc into 4567def', 'merge'],
    ['Revert "Add thing."\n\nThis reverts commit 0123abc.', 'revert'],
    ['Reapply "feat: x"', 'revert'],
    ['Revert "feat: x" (#13)', 'revert'],
    ['Revert "feat: x (#12)" (#13)\n\nReverts a/b#12', 'revert'],
    ['Reapply "feat: x" (#14)', 'revert'],
    ['fixup! anything At All.', 'fixup'],
    ['squash! feat: x', 'fixup'],
    ['amend! feat: x', 'fixup'],
  ];
  for (const [message, kind] of cases) {
    const result = lint(message);
    assert.deepEqual([result.kind, result.valid], [kind, true], message);
  }
  assert.deepEqual(rules('fixup! feat: x', { allowFixup: false }), ['fixup']);
  for (const message of [
    'Merge branching logic',
    'Merge the things',
    'Revert it',
    'Revert "feat: x" (#)',
    'Revert "feat: x" (#13) again',
    'Revert "feat: x" because it broke',
    'fixup!',
    'fixup x',
  ]) {
    assert.equal(lint(message).valid, false, message);
  }
});

test('patterns match like an equivalent regular expression', () => {
  const texts = ['', 'a', 'b', 'ab', 'ba', 'aa', 'aab', 'aba', 'abab', 'bab', 'aabb'];
  const patterns = ['*', 'a', 'a*', '*a', 'a*a', '*b*', 'a*b*', '*a*b', 'a**b', '*ab*ab*', 'a*b*a'];
  for (const pattern of patterns) {
    const oracle = new RegExp(`^${pattern.replaceAll('*', '.*')}$`);
    for (const text of texts) {
      assert.equal(matchesPattern(pattern, text), oracle.test(text), `${pattern} ${text}`);
    }
  }
  assert.equal(matchesPattern('a.c', 'abc'), false);
  assert.equal(matchesPattern(`${'*a'.repeat(50)}b`, 'a'.repeat(50_000)), false);
});

test('config is validated', () => {
  const invalid = [
    null,
    [],
    'x',
    { type: ['feat'] },
    { types: [] },
    { types: 'feat' },
    { types: ['a b'] },
    { scopes: [1] },
    { scopes: ['a(b'] },
    { requireScope: 'yes' },
    { maxHeaderLength: 0 },
    { maxHeaderLength: '72' },
    { typeCase: 'upper' },
    JSON.parse('{"__proto__": {"allowFullStop": true}}'),
    { constructor: 1 },
  ];
  for (const settings of invalid) {
    assert.throws(() => resolveConfig(settings), Error, JSON.stringify(settings));
  }
  assert.equal(resolveConfig({}).maxHeaderLength, 72);
});

test('cleans a message file', () => {
  const scissors = `# ${'-'.repeat(24)} >8 ${'-'.repeat(24)}`;
  const file = `\n\nfeat: x  \n# comment\n\n\n\nbody\t\n #kept\n#\n${scissors}\n# more\ndiff --git a b\n`;
  assert.equal(cleanMessage(file), 'feat: x\n\nbody\n #kept');
  assert.equal(cleanMessage('; note\nfeat: x\n\n#12', ';'), 'feat: x\n\n#12');
  assert.equal(cleanMessage('# only\n'), '');
  assert.equal(cleanMessage('feat: x\r\n\r\nbody\r\n'), 'feat: x\n\nbody');
  assert.throws(() => cleanMessage('x', ''), RangeError);
});

test('ranges cannot be options', () => {
  for (const range of ['main..HEAD', 'v1.0.0...v2', 'HEAD~3..', 'HEAD^2', 'a@{1}..b', '^x', 'é']) {
    assert.equal(validateRange(range), range);
  }
  for (const range of [
    '',
    '-x',
    '--output=x',
    'a b',
    'a\n--all',
    'HEAD:file',
    ':/x',
    'a*',
    'a\0',
  ]) {
    assert.throws(() => validateRange(range), RangeError, range);
  }
});

test('long hostile input stays fast', { timeout: 10_000 }, () => {
  const long = 500_000;
  for (const message of [
    'a'.repeat(long),
    `feat(${'('.repeat(long)}`,
    `feat: ${' '.repeat(long)}x`,
    `feat: ${'.'.repeat(long)}`,
    `feat: x\n\n${'a: b\n\n'.repeat(long / 10)}`,
    `feat: x\n\nbreaking change${' '.repeat(long)}`,
    `feat: x${'\n'.repeat(long)}y`,
  ]) {
    lint(message);
    cleanMessage(message);
  }
  assert.throws(() => parseCommit('x'.repeat(1_000_001)), RangeError);
});
