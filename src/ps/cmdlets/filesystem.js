// Filesystem cmdlets: Get-ChildItem, Get-Content, Get-Location, Set-Location,
// New-Item, Set-Content, Remove-Item. Only the FileSystem provider (C:\) exists.
//
// Verified behavior (golden captures, pwsh 7.7.1):
// - -WhatIf messages: "Remove File", "Remove Directory", "Create File" with
//   target "Destination: <path>", "Set Content" with target "Path: <path>".
// - Removing a folder that has children WITHOUT -Recurse prompts, and
//   -Confirm:$false does not stop that prompt.

import { PSError, MSG } from '../errors.js';
import { pushAll } from '../util.js';
import {
  fullPath, getNode, canonicalPath, resolvePaths, sortedChildren, fsObject, childPath, parentPath, leafName,
  isHidden, isReadOnly, removeNode, nowIso, HIDDEN,
} from '../machine.js';
import { wildcardMatch, hasWildcard } from '../compare.js';
import { psObject, toStr, isPSObject, enumerate } from '../values.js';

/** Paths from -Path/-LiteralPath, or from pipeline objects (their PSPath) or strings. */
export function inputPaths(api, p, { literalOnly = false } = {}) {
  const list = [];
  for (const x of p.Path || []) list.push({ path: x, literal: false });
  for (const x of p.LiteralPath || []) list.push({ path: x, literal: true });
  for (const o of api.input || []) {
    if (isPSObject(o) && o[HIDDEN]?.kind === 'fs') list.push({ path: o[HIDDEN].path, literal: true });
    else if (o !== null && o !== undefined && !literalOnly) list.push({ path: toStr(o), literal: false });
  }
  return list;
}

export function resolveOrError(api, { path, literal }, opts = {}) {
  const m = api.machine;
  const found = literal ? (getNode(m, fullPath(m, path)) ? [{ node: getNode(m, fullPath(m, path)), path: canonicalPath(m, fullPath(m, path)) }] : []) : resolvePaths(m, path, opts);
  if (found.length === 0 && (literal || !hasWildcard(path))) {
    api.writeError(new PSError(MSG.pathNotFound(fullPath(m, path)), { category: 'ObjectNotFound' }));
  }
  return found;
}

export default [
  {
    name: 'Get-ChildItem',
    supports: ['Path', 'LiteralPath', 'Filter', 'Include', 'Exclude', 'Recurse', 'Depth', 'Force', 'Name', 'File', 'Directory', 'Hidden'],
    run(api, p) {
      const m = api.machine;
      const roots = inputPaths(api, p);
      if (roots.length === 0) roots.push({ path: m.cwd, literal: true });
      // Each result keeps its path relative to the folder asked for, because
      // -Name with -Recurse prints "old\a.tmp", not "a.tmp" (checked in pwsh 7.7.1).
      const out = [];
      const add = (node, full, rel) => out.push({ obj: fsObject(node, full), rel });
      const keep = (c) => {
        if (p.Filter && !wildcardMatch(c.name, p.Filter)) return false;
        if (p.Include && !p.Include.some((i) => wildcardMatch(c.name, i))) return false;
        if (p.Exclude && p.Exclude.some((e) => wildcardMatch(c.name, e))) return false;
        if (p.File && c.type !== 'file') return false;
        if (p.Directory && c.type !== 'dir') return false;
        if (p.Hidden && !isHidden(c)) return false;
        return true;
      };
      const visible = (c) => p.Force || p.Hidden || !isHidden(c);
      const maxDepth = p.Depth !== undefined ? Number(p.Depth) : (p.Recurse ? Infinity : 0);
      // Folders first, then files; then recurse into each folder (FileSystemProvider.cs).
      const walk = (node, path, depth, rel) => {
        const kids = sortedChildren(node).filter(visible);
        for (const c of kids) if (keep(c)) add(c, childPath(path, c.name), rel + c.name);
        if (depth < maxDepth) for (const c of kids.filter((k) => k.type === 'dir')) walk(c, childPath(path, c.name), depth + 1, rel + c.name + '\\');
      };
      for (const r of roots) {
        const parts = r.path;
        const items = resolveOrError(api, r, { force: p.Force });
        // A wildcard in the last part lists the matches (and the contents of matching folders).
        if (!r.literal && hasWildcard(leafName(fullPath(m, parts)))) {
          for (const it of items) {
            if (!keep(it.node)) continue;
            add(it.node, it.path, it.node.name);
          }
          continue;
        }
        for (const it of items) {
          if (it.node.type === 'file') { if (keep(it.node)) add(it.node, it.path, it.node.name); continue; }
          walk(it.node, it.path, 0, '');
        }
      }
      return p.Name ? out.map((o) => o.rel) : out.map((o) => o.obj);
    },
  },
  {
    name: 'Get-Content',
    supports: ['Path', 'LiteralPath', 'TotalCount', 'Tail'],
    run(api, p) {
      const out = [];
      for (const r of inputPaths(api, p)) {
        for (const it of resolveOrError(api, r)) {
          if (it.node.type === 'dir') {
            api.writeError(new PSError(MSG.contentIsDirectory(it.path), { category: 'InvalidOperation' }));
            continue;
          }
          let lines = it.node.content ? it.node.content.slice() : [`[binary file: ${leafName(it.path)}]`];
          if (p.TotalCount !== undefined && p.TotalCount >= 0) lines = lines.slice(0, p.TotalCount);
          if (p.Tail !== undefined && p.Tail >= 0) lines = p.Tail === 0 ? [] : lines.slice(-p.Tail);
          pushAll(out, lines);
        }
      }
      return out;
    },
  },
  {
    name: 'Get-Location',
    supports: [],
    run(api) { return [api.shell.pathInfo()]; },
  },
  {
    name: 'Set-Location',
    supports: ['Path', 'LiteralPath', 'PassThru'],
    run(api, p) {
      const m = api.machine;
      const target = p.Path ?? p.LiteralPath ?? m.home;
      const full = fullPath(m, target);
      const node = getNode(m, full);
      if (!node) throw new PSError(MSG.pathNotFound(full), { command: 'Set-Location', category: 'ObjectNotFound' });
      if (node.type !== 'dir') throw new PSError(MSG.pathNotFound(full), { command: 'Set-Location', category: 'ObjectNotFound' }); // golden: vf-cd-file
      m.cwd = canonicalPath(m, full);
      return p.PassThru ? [api.shell.pathInfo()] : [];
    },
  },
  {
    name: 'New-Item',
    supports: ['Path', 'Name', 'ItemType', 'Value', 'Force'],
    run(api, p) {
      const m = api.machine;
      const out = [];
      const paths = p.Path || [m.cwd];
      const type = String(p.ItemType || 'File').toLowerCase();
      if (!['file', 'directory'].includes(type)) {
        throw new PSError(`The simulator can only create files and folders (-ItemType File or Directory).`, { sim: true });
      }
      for (const base of paths) {
        const full = p.Name ? childPath(fullPath(m, base), p.Name) : fullPath(m, base);
        const parent = getNode(m, parentPath(full));
        const op = type === 'file' ? 'Create File' : 'Create Directory';
        if (!api.shouldProcess(`Destination: ${full}`, op)) continue;
        if (!parent || parent.type !== 'dir') {
          api.writeError(new PSError(`Could not find a part of the path '${full}'.`, { category: 'WriteError' })); // golden: vf-newitem-missing
          continue;
        }
        const existing = getNode(m, full);
        if (existing && !p.Force) {
          api.writeError(new PSError(type === 'file' ? MSG.fileExists(full) : `An item with the specified name ${full} already exists.`, { category: 'ResourceExists', verify: type !== 'file' }));
          continue;
        }
        if (existing) removeNode(m, full);
        const node = type === 'file'
          ? { name: leafName(full), type: 'file', lastWrite: nowIso(), attrs: ['Archive'], content: p.Value !== undefined ? toStr(p.Value).split('\n') : [] }
          : { name: leafName(full), type: 'dir', lastWrite: nowIso(), attrs: ['Directory'], children: [] };
        if (node.type === 'file' && p.Value === undefined) { delete node.content; node.length = 0; }
        parent.children.push(node);
        out.push(fsObject(node, canonicalPath(m, full)));
      }
      return out;
    },
  },
  {
    name: 'Set-Content',
    supports: ['Path', 'LiteralPath', 'Value'],
    run(api, p) {
      const m = api.machine;
      const values = p.Value !== undefined ? enumerate(p.Value) : (api.input || []);
      const lines = values.map(toStr);
      for (const r of [...(p.Path || []).map((x) => ({ path: x, literal: false })), ...(p.LiteralPath || []).map((x) => ({ path: x, literal: true }))]) {
        let items = resolvePaths(m, r.path);
        if (items.length === 0 && !hasWildcard(r.path)) {
          const full = fullPath(m, r.path);
          if (!api.shouldProcess(`Path: ${full}`, 'Set Content')) continue;
          const parent = getNode(m, parentPath(full));
          if (!parent) { api.writeError(new PSError(`Could not find a part of the path '${full}'.`, { category: 'ObjectNotFound' })) /* golden: vf-setcontent-missing */; continue; }
          parent.children.push({ name: leafName(full), type: 'file', lastWrite: nowIso(), attrs: ['Archive'], content: lines });
          continue;
        }
        for (const it of items) {
          if (!api.shouldProcess(`Path: ${it.path}`, 'Set Content')) continue;
          if (it.node.type === 'dir') { api.writeError(new PSError(MSG.contentDirectory(it.path), { category: 'InvalidOperation' })); continue; }
          if (isReadOnly(it.node)) { api.writeError(new PSError(MSG.accessDenied(it.path), { category: 'PermissionDenied', verify: true })); continue; }
          it.node.content = lines;
          delete it.node.length;
          it.node.lastWrite = nowIso();
        }
      }
      return [];
    },
  },
  {
    name: 'Remove-Item',
    supports: ['Path', 'LiteralPath', 'Recurse', 'Force', 'Filter', 'Include', 'Exclude'],
    run(api, p) {
      const m = api.machine;
      for (const r of inputPaths(api, p)) {
        let items = resolveOrError(api, r, { force: p.Force });
        if (p.Filter) items = items.filter((it) => wildcardMatch(it.node.name, p.Filter));
        if (p.Include) items = items.filter((it) => p.Include.some((i) => wildcardMatch(it.node.name, i)));
        if (p.Exclude) items = items.filter((it) => !p.Exclude.some((e) => wildcardMatch(it.node.name, e)));
        for (const it of items) {
          if (!getNode(m, it.path)) continue; // already removed with its parent
          const isDir = it.node.type === 'dir';
          if (isDir && it.node.children.length > 0 && !p.Recurse) {
            // This prompt comes FIRST, even with -WhatIf, and -Confirm:$false
            // does not stop it (both verified in golden captures).
            const a = api.prompt('Confirm', api.shell.strings.childrenPrompt(it.path));
            if (a !== 'Y' && a !== 'A') continue;
          }
          if (!api.shouldProcess(it.path, isDir ? 'Remove Directory' : 'Remove File')) continue;
          if (!p.Force && isReadOnly(it.node)) {
            api.writeError(new PSError(MSG.readOnly(it.path), { category: 'PermissionDenied', verify: true }));
            continue;
          }
          if (!p.Force && isDir && hasProtected(it.node)) {
            api.writeError(new PSError(`Cannot remove item ${it.path}: Some items inside are read-only or hidden. Use -Force to remove them.`, { sim: true }));
            continue;
          }
          removeNode(m, it.path);
          if (m.cwd.toLowerCase().startsWith(it.path.toLowerCase() + '\\') || m.cwd.toLowerCase() === it.path.toLowerCase()) m.cwd = parentPath(it.path);
        }
      }
      return [];
    },
  },

  {
    name: 'Move-Item',
    supports: ['Path', 'LiteralPath', 'Destination', 'Force', 'PassThru', 'Filter', 'Include', 'Exclude'],
    run(api, p) { return moveOrCopy(api, p, 'Move'); },
  },
  {
    name: 'Copy-Item',
    supports: ['Path', 'LiteralPath', 'Destination', 'Force', 'PassThru', 'Filter', 'Include', 'Exclude', 'Recurse'],
    run(api, p) { return moveOrCopy(api, p, 'Copy'); },
  },
  {
    name: 'Rename-Item',
    supports: ['Path', 'LiteralPath', 'NewName', 'Force', 'PassThru'],
    run(api, p) {
      const m = api.machine;
      const out = [];
      if (p.NewName === undefined) throw new PSError('Rename-Item needs -NewName.', { sim: true });
      // -Path is a single string for Rename-Item, so wrap it for inputPaths.
      const sources = inputPaths(api, { Path: p.Path === undefined ? undefined : [].concat(p.Path), LiteralPath: p.LiteralPath === undefined ? undefined : [].concat(p.LiteralPath) });
      for (const r of sources) {
        for (const it of resolveOrError(api, r)) {
          // -NewName is a name, not a path. A script block (for example { 'old-' + $_.Name })
          // is not supported by the simulator yet.
          if (typeof p.NewName !== 'string') throw new PSError('The simulator only accepts plain text for -NewName.', { sim: true });
          const dest = childPath(parentPath(it.path), p.NewName);
          const op = it.node.type === 'dir' ? 'Rename Directory' : 'Rename File';
          if (!api.shouldProcess(`Item: ${it.path} Destination: ${dest}`, op)) continue;
          const clash = getNode(m, dest);
          if (clash && clash.name.toLowerCase() !== it.node.name.toLowerCase()) {
            // Wording captured on Linux (pwsh 7.7.1); Windows may word it differently.
            api.writeError(new PSError(`The file '${dest}' already exists.`, { category: 'WriteError', verify: true }));
            continue;
          }
          it.node.name = p.NewName;
          if (p.PassThru) out.push(fsObject(it.node, dest));
        }
      }
      return out;
    },
  },
];

function hasProtected(node) {
  return (node.children || []).some((c) => isReadOnly(c) || isHidden(c) || (c.type === 'dir' && hasProtected(c)));
}

export { psObject };

/**
 * Move-Item and Copy-Item share one rule for the -Destination:
 * - an existing FOLDER means "put it inside, keep the name";
 * - otherwise the destination is the new full path (so it can rename);
 * - an existing FILE there is an error for Move-Item unless -Force; Copy-Item
 *   replaces it (both checked in pwsh 7.7.1 on Linux; the "already exists"
 *   wording may differ on Windows, so it is flagged verify).
 */
function moveOrCopy(api, p, verb) {
  const m = api.machine;
  const out = [];
  if (p.Destination === undefined) {
    throw new PSError(`${verb}-Item needs -Destination in the simulator.`, { sim: true });
  }
  const destFull = fullPath(m, p.Destination);
  const destNode = getNode(m, destFull);
  let sources = [];
  for (const r of inputPaths(api, p)) {
    let items = resolveOrError(api, r);
    if (p.Filter) items = items.filter((it) => wildcardMatch(it.node.name, p.Filter));
    if (p.Include) items = items.filter((it) => p.Include.some((i) => wildcardMatch(it.node.name, i)));
    if (p.Exclude) items = items.filter((it) => !p.Exclude.some((e) => wildcardMatch(it.node.name, e)));
    sources = sources.concat(items);
  }
  for (const it of sources) {
    if (!getNode(m, it.path)) continue;
    const isDir = it.node.type === 'dir';
    if (verb === 'Copy' && isDir) {
      throw new PSError('The simulator copies files only, not folders.', { sim: true });
    }
    const intoFolder = destNode && destNode.type === 'dir';
    const target = intoFolder ? childPath(canonicalPath(m, destFull), it.node.name) : canonicalPath(m, destFull);
    const op = `${verb} ${isDir ? 'Directory' : 'File'}`;
    if (!api.shouldProcess(`Item: ${it.path} Destination: ${target}`, op)) continue;
    const parent = getNode(m, parentPath(target));
    if (!parent || parent.type !== 'dir') {
      api.writeError(new PSError(`Could not find a part of the path '${target}'.`, { category: 'WriteError' }));
      continue;
    }
    const clash = getNode(m, target);
    if (clash && clash.type === 'file' && verb === 'Move' && !p.Force && clash !== it.node) {
      api.writeError(new PSError(`The file '${target}' already exists.`, { category: 'WriteError', verify: true }));
      continue;
    }
    if (clash && clash !== it.node) removeNode(m, target);
    if (verb === 'Move') {
      removeNode(m, it.path);
      it.node.name = leafName(target);
      parent.children.push(it.node);
      if (isDir && (m.cwd.toLowerCase() + '\\').startsWith(it.path.toLowerCase() + '\\')) m.cwd = parentPath(it.path);
      if (p.PassThru) out.push(fsObject(it.node, target));
    } else {
      const copy = JSON.parse(JSON.stringify(it.node));
      copy.name = leafName(target);
      copy.lastWrite = nowIso();
      parent.children.push(copy);
      if (p.PassThru) out.push(fsObject(copy, target));
    }
  }
  return out;
}
