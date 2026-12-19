// Tab completion for the simulated terminal.
//
//   complete(shell, machine, vars, line, cursor)
//     -> { start, end, items: ['Get-Service', ...] }   (items may be empty)
//
// The UI replaces line.slice(start, end) with items[0], and cycles through the
// rest on further Tab presses, like PowerShell's Tab (not its Ctrl+Space menu).
//
// What completes:
//   first word of a command  -> cmdlet names (Get-Se -> Get-Service)
//   -Pa                      -> parameters of that command (-Path)
//   $na                      -> variable names
//   anything else            -> files and folders, relative to the current folder

import { fullPath, getNode, sortedChildren, isHidden } from './machine.js';

const BREAK = /[\s|;(){},]/;

export function complete(sh, line, cursor = line.length) {
  let start = cursor;
  // Walk back to the start of the current word (quotes are kept together).
  const quote = lastOpenQuote(line.slice(0, cursor));
  if (quote >= 0) start = quote;
  else while (start > 0 && !BREAK.test(line[start - 1])) start--;
  const word = line.slice(start, cursor);
  const before = line.slice(0, start);
  const res = (items) => ({ start, end: cursor, items });

  // First word of a pipeline element? (start of line, or after | or ;)
  const isCommandPosition = /(^|[|;(]|\{)\s*$/.test(before);
  if (word.startsWith('$')) return res(variables(sh, word));
  if (isCommandPosition) return res(commands(sh, word));
  if (word.startsWith('-') && word.length > 0 && !/^-\d/.test(word)) {
    const cmd = currentCommand(before);
    return res(cmd ? params(sh, cmd, word) : []);
  }
  return res(paths(sh, word));
}

/** Index of an unmatched opening quote, or -1. */
function lastOpenQuote(text) {
  let open = -1;
  let q = null;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === q) { q = null; open = -1; } }
    else if (c === '"' || c === "'") { q = c; open = i; }
  }
  return open;
}

/** The command name of the pipeline element the cursor is in. */
function currentCommand(before) {
  const seg = before.split(/[|;]/).pop().trim();
  const m = /^([A-Za-z?%][\w-]*)/.exec(seg);
  return m ? m[1] : null;
}

const byName = (a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' });

function commands(sh, word) {
  const w = word.toLowerCase();
  return [...sh.shell.cmdlets.values()].map((c) => c.name).filter((n) => n.toLowerCase().startsWith(w)).sort(byName);
}

function params(sh, cmd, word) {
  const target = sh.shell.aliases.get(cmd.toLowerCase()) || cmd;
  const meta = Object.entries(sh.shell.params.cmdlets).find(([n]) => n.toLowerCase() === target.toLowerCase())?.[1];
  if (!meta) return [];
  const all = [...meta.params, ...sh.shell.params.common, ...(meta.shouldProcess ? sh.shell.params.shouldProcess : [])];
  const w = word.slice(1).toLowerCase();
  return all.map((p) => p.name).filter((n) => n.toLowerCase().startsWith(w)).map((n) => '-' + n);
}

function variables(sh, word) {
  const w = word.slice(1).toLowerCase();
  const names = new Set(['true', 'false', 'null', 'home', 'pwd', 'PSItem', ...sh.evaluator.global.vars.keys()]);
  return [...names].filter((n) => n.toLowerCase().startsWith(w)).sort(byName).map((n) => '$' + n);
}

function paths(sh, word) {
  const m = sh.machine;
  const raw = word.replace(/^['"]/, '');
  const cut = raw.lastIndexOf('\\') >= 0 ? raw.lastIndexOf('\\') : raw.lastIndexOf('/');
  const dirPart = cut >= 0 ? raw.slice(0, cut + 1) : '';
  const leaf = (cut >= 0 ? raw.slice(cut + 1) : raw).toLowerCase();
  const dirFull = fullPath(m, dirPart || '.');
  const node = getNode(m, dirFull);
  if (!node || node.type !== 'dir') return [];
  // PowerShell adds .\ in front of names in the current folder.
  const prefix = dirPart || '.\\';
  return sortedChildren(node)
    .filter((n) => n.name.toLowerCase().startsWith(leaf) && !isHidden(n))
    .map((n) => {
      const text = prefix + n.name + (n.type === 'dir' ? '\\' : '');
      return /\s/.test(text) ? `'${text}'` : text;
    });
}
