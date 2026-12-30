/** Largest message accepted, in characters. */
export const MAX_MESSAGE_LENGTH = 1_000_000;

/**
 * @typedef {{ token: string, separator: ': ' | ' #', value: string }} Footer
 *
 * @typedef {object} Commit
 * @property {string} header
 * @property {string} [type] undefined when the header is not in the conventional form
 * @property {string} [scope]
 * @property {string} [description]
 * @property {string} body '' when there is none
 * @property {Footer[]} footers
 * @property {boolean} breaking marked by "!" or by a BREAKING CHANGE footer
 * @property {boolean} blankAfterHeader false when text follows the header directly
 */

// [\s\S] rather than a dot, which stops at some rare Unicode line separators.
const HEADER = /^([^\s():!]+)(?:\(([^()]*)\))?(!)?: ([\s\S]*)$/;
const FOOTER = /^(?:(BREAKING CHANGE)(: )|([A-Za-z0-9][A-Za-z0-9-]*)(: | #))([\s\S]*)$/;

/** @param {string} line @returns {Footer | undefined} */
function parseFooter(line) {
  const match = FOOTER.exec(line);
  if (!match) return undefined;
  const token = match[1] ?? match[3] ?? '';
  const separator = (match[2] ?? match[4]) === ' #' ? ' #' : ': ';
  // A breaking change needs a colon, so "BREAKING-CHANGE #1" is ordinary text.
  if (token === 'BREAKING-CHANGE' && separator === ' #') return undefined;
  return { token, separator, value: match[5] ?? '' };
}

/** @param {Footer | undefined} footer */
const isBreaking = (footer) =>
  footer?.token === 'BREAKING CHANGE' || footer?.token === 'BREAKING-CHANGE';

/**
 * Finds the line where the footers begin. Footers form the last paragraphs of a message, each
 * starting with a footer. A paragraph starting with BREAKING CHANGE always begins them, so that
 * further paragraphs explaining the change belong to its value.
 * @param {string[]} lines the message after its header
 */
function footerStart(lines) {
  let start = lines.length;
  let open = true;
  for (let index = lines.length - 1; index >= 0; index--) {
    if (lines[index] === '' || (index > 0 && lines[index - 1] !== '')) continue;
    const footer = parseFooter(lines[index] ?? '');
    if (isBreaking(footer)) {
      start = index;
      open = true;
    } else if (!footer) {
      open = false;
    } else if (open) {
      start = index;
    }
  }
  return start;
}

/**
 * Parses a message as described by Conventional Commits 1.0.0. It never fails: a header in
 * another form leaves type, scope and description undefined.
 * @param {string} message
 * @returns {Commit}
 */
export function parseCommit(message) {
  if (typeof message !== 'string') throw new TypeError('Message must be a string');
  if (message.length > MAX_MESSAGE_LENGTH) {
    throw new RangeError(`Message exceeds ${MAX_MESSAGE_LENGTH} characters`);
  }
  const [header = '', ...rest] = message.replace(/\r\n/g, '\n').trimEnd().split('\n');
  const match = HEADER.exec(header);
  const blankAfterHeader = rest.length === 0 || rest[0]?.trim() === '';
  const lines = rest.map((line) => (line.trim() === '' ? '' : line));
  const start = footerStart(lines);

  /** @type {Footer[]} */
  const footers = [];
  /** @type {string[]} */
  let value = [];
  const finish = () => {
    const last = footers.at(-1);
    if (last) last.value = value.join('\n').trim();
  };
  for (const line of lines.slice(start)) {
    const footer = parseFooter(line);
    if (footer) {
      finish();
      footers.push(footer);
      value = [footer.value];
    } else {
      value.push(line);
    }
  }
  finish();

  return {
    header,
    type: match?.[1],
    scope: match?.[2],
    description: match?.[4],
    body: lines.slice(0, start).join('\n').trim(),
    footers,
    breaking: match?.[3] === '!' || footers.some(isBreaking),
    blankAfterHeader,
  };
}

/**
 * Cleans a commit message file as Git does before committing: cuts at the scissors line, drops
 * comment lines, trims line ends and collapses blank lines.
 * @param {string} text
 * @param {string} [commentPrefix] the value of Git's core.commentChar
 */
export function cleanMessage(text, commentPrefix = '#') {
  if (commentPrefix === '' || /\s/.test(commentPrefix)) {
    throw new RangeError('Comment prefix must be one or more characters without spaces');
  }
  const scissors = `${commentPrefix} ${'-'.repeat(24)} >8 ${'-'.repeat(24)}`;
  /** @type {string[]} */
  const kept = [];
  for (const raw of text.replace(/^\uFEFF/, '').split('\n')) {
    const line = raw.trimEnd();
    if (line === scissors) break;
    if (line.startsWith(commentPrefix)) continue;
    if (line === '' && (kept.length === 0 || kept.at(-1) === '')) continue;
    kept.push(line);
  }
  return kept.join('\n').trimEnd();
}
