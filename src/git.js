import { execFileSync } from 'node:child_process';

/** Largest number of commits read from one range. */
export const MAX_COMMITS = 10_000;

/**
 * Checks that a revision range cannot be taken for an option or a path. Git itself decides
 * whether the range exists.
 * @param {string} range
 */
export function validateRange(range) {
  if (range === '' || range.length > 1000)
    throw new RangeError('Range must have 1 to 1000 characters');
  if (range.startsWith('-')) throw new RangeError('Range must not start with "-"');
  if (/[\s\p{Cc}:?*[\\]/u.test(range)) {
    throw new RangeError(
      'Range must be revisions such as main..HEAD, without spaces, ":" or wildcards',
    );
  }
  return range;
}

/**
 * Reads the commits in a range with git log, newest first. Git is started directly, not through
 * a shell.
 * @param {string} range
 * @param {{ cwd?: string }} [options]
 * @returns {{ hash: string, parents: number, message: string }[]}
 */
export function readCommits(range, options = {}) {
  validateRange(range);
  const args = [
    '--no-pager',
    'log',
    '-z',
    '--no-color',
    '--no-patch',
    '--no-show-signature',
    '--encoding=UTF-8',
    `--max-count=${MAX_COMMITS + 1}`,
    '--format=%H%n%P%n%B',
    '--end-of-options',
    range,
    '--',
  ];
  const output = execFileSync('git', args, {
    cwd: options.cwd,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
    timeout: 60_000,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const records = output.split('\0').filter((record) => record !== '');
  if (records.length > MAX_COMMITS)
    throw new RangeError(`Range has more than ${MAX_COMMITS} commits`);
  return records.map((record) => {
    const [hash = '', parents = '', ...message] = record.split('\n');
    return {
      hash,
      parents: parents === '' ? 0 : parents.split(' ').length,
      message: message.join('\n').trimEnd(),
    };
  });
}
