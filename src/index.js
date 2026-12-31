import { resolveConfig } from './config.js';
import { parseCommit } from './parser.js';

export { DEFAULT_CONFIG, resolveConfig } from './config.js';
export { MAX_COMMITS, readCommits, validateRange } from './git.js';
export { cleanMessage, MAX_MESSAGE_LENGTH, parseCommit } from './parser.js';

/**
 * @typedef {{ rule: string, message: string }} Problem
 * @typedef {'conventional' | 'merge' | 'revert' | 'fixup'} Kind
 * @typedef {{ valid: boolean, kind: Kind, header: string, problems: Problem[] }} Result
 */

// The default messages Git and common hosting services write.
const MERGE =
  /^(?:Merge (?:branch|branches|tag|tags|commit|commits|remote-tracking branch|remote-tracking branches|pull request|HEAD|[0-9a-f]{7,64})|Merged in|Merged PR \d+:)(?: |$)/;
// GitHub adds the pull request number when it squashes a revert.
const REVERT = /^(?:Revert|Reapply) ".+"(?: \(#\d+\))?$/;
const FIXUP = /^(?:fixup|squash|amend)! \S/;

/**
 * Matches text against a pattern in which * stands for any characters. It works without regular
 * expressions, so no pattern can make it slow.
 * @param {string} pattern
 * @param {string} text
 */
export function matchesPattern(pattern, text) {
  const [first = '', ...parts] = pattern.split('*');
  const last = parts.pop();
  if (last === undefined) return pattern === text;
  if (text.length < first.length + last.length) return false;
  if (!text.startsWith(first) || !text.endsWith(last)) return false;
  const end = text.length - last.length;
  let position = first.length;
  for (const part of parts) {
    const found = text.indexOf(part, position);
    if (found < 0 || found + part.length > end) return false;
    position = found + part.length;
  }
  return true;
}

/** @param {string} header @returns {Kind} */
function kindOf(header) {
  if (MERGE.test(header)) return 'merge';
  if (REVERT.test(header)) return 'revert';
  if (FIXUP.test(header)) return 'fixup';
  return 'conventional';
}

/**
 * Explains what is wrong with a header that is not in the conventional form.
 * @param {string} header
 */
function headerHint(header) {
  if (/^\s/.test(header)) return 'Header must not start with a space';
  const colon = header.indexOf(':');
  if (colon < 0) return 'Header must look like "type: description" or "type(scope): description"';
  if (/^[^\s():!]+(?:\([^()]*\))?!?$/.test(header.slice(0, colon))) {
    return 'The colon after the type must be followed by a space and a description';
  }
  return 'Text before the colon must be a type, optionally with a (scope) and then "!"';
}

/**
 * Checks one commit message.
 * @param {string} message already cleaned, see cleanMessage
 * @param {Partial<import('./config.js').Config>} [settings]
 * @returns {Result}
 */
export function lint(message, settings) {
  const config = resolveConfig(settings);
  const commit = parseCommit(message);
  const { header, type, scope, description } = commit;
  const kind = kindOf(header);
  /** @type {Problem[]} */
  const problems = [];
  /** @param {string} rule @param {string} text */
  const report = (rule, text) => problems.push({ rule, message: text });
  const finish = () => ({ valid: problems.length === 0, kind, header, problems });

  if (message.trim() === '') {
    report('empty', 'Message is empty');
    return finish();
  }
  // Git writes these headers itself, so the header rules do not apply.
  if (kind === 'fixup' && !config.allowFixup) {
    report('fixup', 'Squash this commit into its target before merging');
  }
  if (kind !== 'conventional') return finish();

  const length = [...header].length;
  if (length > config.maxHeaderLength) {
    report(
      'header-length',
      `Header has ${length} characters, the limit is ${config.maxHeaderLength}`,
    );
  }
  if (!commit.blankAfterHeader) {
    report('body-blank-line', 'Leave a blank line between the header and the rest');
  }
  if (type === undefined || description === undefined) {
    report('header-format', headerHint(header));
  } else {
    if (!config.types.some((allowed) => allowed.toLowerCase() === type.toLowerCase())) {
      report('type', `Type "${type}" is not one of: ${config.types.join(', ')}`);
    }
    if (config.typeCase === 'lower' && type !== type.toLowerCase()) {
      report('type-case', `Type "${type}" must be lower case`);
    }
    if (scope === undefined) {
      if (config.requireScope)
        report('scope-required', 'A scope is required, as in "type(scope): "');
    } else if (scope.trim() === '' || scope.trim() !== scope) {
      report('scope-format', 'Scope must not be empty or have spaces around it');
    } else {
      const { scopes } = config;
      if (scopes.length > 0 && !scopes.some((pattern) => matchesPattern(pattern, scope))) {
        report('scope', `Scope "${scope}" does not match any of: ${scopes.join(', ')}`);
      }
      if (config.scopeCase === 'lower' && scope !== scope.toLowerCase()) {
        report('scope-case', `Scope "${scope}" must be lower case`);
      }
    }
    if (description.trim() === '') {
      report('description-empty', 'Description is empty');
    } else {
      if (/^\s/.test(description)) {
        report('description-format', 'Use exactly one space after the colon');
      }
      // A second capital suggests an acronym such as "API", which may start a description.
      if (config.descriptionCase === 'lower' && /^\s*\p{Lu}(?!\p{Lu})/u.test(description)) {
        report('description-case', 'Description must start with a lower case letter');
      }
      if (!config.allowFullStop && /(?:^|[^.])\.$/.test(description.trimEnd())) {
        report('full-stop', 'Description must not end with a full stop');
      }
    }
  }

  const exact = /^BREAKING[ -]CHANGE: \s*\S/;
  const attempts = message.split('\n').filter((line) => /^breaking[ -]change\s*[:#]/i.test(line));
  if (attempts.some((line) => !exact.test(line))) {
    report('breaking-change', 'Write a breaking change footer as "BREAKING CHANGE: description"');
  }
  // One inside a body paragraph is not a footer, so tools would miss it.
  const found = commit.footers.filter((footer) => /^BREAKING[ -]CHANGE$/.test(footer.token));
  if (attempts.filter((line) => exact.test(line)).length > found.length) {
    report('footer-blank-line', 'Leave a blank line before the BREAKING CHANGE footer');
  }
  return finish();
}
