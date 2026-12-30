/**
 * @typedef {object} Config
 * @property {string[]} types allowed types, compared without regard to case
 * @property {string[]} scopes allowed scopes, where * matches any characters. Empty allows all.
 * @property {boolean} requireScope
 * @property {number} maxHeaderLength
 * @property {'lower' | 'any'} typeCase
 * @property {'lower' | 'any'} scopeCase
 * @property {'lower' | 'any'} descriptionCase
 * @property {boolean} allowFullStop
 * @property {boolean} allowFixup accept fixup!, squash! and amend! commits
 */

/** @type {Readonly<Config>} */
export const DEFAULT_CONFIG = Object.freeze({
  types: [
    'build',
    'chore',
    'ci',
    'docs',
    'feat',
    'fix',
    'perf',
    'refactor',
    'revert',
    'style',
    'test',
  ],
  scopes: [],
  requireScope: false,
  maxHeaderLength: 72,
  typeCase: 'lower',
  scopeCase: 'lower',
  descriptionCase: 'any',
  allowFullStop: false,
  allowFixup: true,
});

/** @param {unknown} value */
const isBoolean = (value) => (typeof value === 'boolean' ? '' : 'must be true or false');
/** @param {unknown} value */
const isCase = (value) => (value === 'lower' || value === 'any' ? '' : 'must be "lower" or "any"');
/** @param {RegExp} item @param {string} what @param {number} least */
const isList = (item, what, least) => (/** @type {unknown} */ value) =>
  Array.isArray(value) &&
  value.length >= least &&
  value.length <= 1000 &&
  value.every((entry) => typeof entry === 'string' && entry.length <= 100 && item.test(entry))
    ? ''
    : `must be a list of ${what}`;

/** @type {Map<string, (value: unknown) => string>} each returns '' when the value is valid */
const CHECKS = new Map([
  ['types', isList(/^[^\s():!]+$/, 'one or more types without spaces, brackets, ":" or "!"', 1)],
  ['scopes', isList(/^[^()\p{Cc}]+$/u, 'scopes without brackets', 0)],
  ['requireScope', isBoolean],
  [
    'maxHeaderLength',
    (value) =>
      Number.isInteger(value) && Number(value) >= 1 && Number(value) <= 10_000
        ? ''
        : 'must be a whole number from 1 to 10000',
  ],
  ['typeCase', isCase],
  ['scopeCase', isCase],
  ['descriptionCase', isCase],
  ['allowFullStop', isBoolean],
  ['allowFixup', isBoolean],
]);

/**
 * Checks settings and fills in defaults. Unknown names are errors, so typing mistakes show up.
 * @param {unknown} settings
 * @returns {Config}
 */
export function resolveConfig(settings = {}) {
  if (typeof settings !== 'object' || settings === null || Array.isArray(settings)) {
    throw new TypeError('Config must be a JSON object');
  }
  for (const [name, value] of Object.entries(settings)) {
    const check = CHECKS.get(name);
    if (!check) {
      throw new RangeError(
        `Unknown config setting "${name}". Use: ${[...CHECKS.keys()].join(', ')}`,
      );
    }
    const problem = check(value);
    if (problem) throw new RangeError(`Config setting "${name}" ${problem}`);
  }
  return { ...DEFAULT_CONFIG, ...settings };
}
