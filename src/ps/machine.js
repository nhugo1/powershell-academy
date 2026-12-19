// The simulated computer: services, processes and a small C: drive.
// Created from content/machine.json. Mutating cmdlets change it; the Reset
// button (or a PBQ) creates a fresh copy.
//
// Objects returned to PowerShell (services, files...) are built fresh each
// time from this data, carrying the real .NET type names so the formatter
// picks the same views as real PowerShell.

import { psObject, makeEnum, PSDate, PSDouble, num, shortDate, shortTime, HIDDEN } from './values.js';
import { wildcardMatch, hasWildcard } from './compare.js';

const PROVIDER = 'Microsoft.PowerShell.Core\\FileSystem::';

export function createMachine(data) {
  const m = structuredClone(data);
  m.cwd = m.home;
  return m;
}

/** Copy for "run, and undo if a prompt interrupts" (see shell.js). */
export const cloneMachine = (m) => structuredClone(m);

// ---------------- services ----------------

export function serviceObject(m, s) {
  const running = s.Status === 'Running';
  return psObject(
    ['System.ServiceProcess.ServiceController', 'System.ComponentModel.Component', 'System.MarshalByRefObject', 'System.Object'],
    {
      Name: s.Name,
      DisplayName: s.DisplayName,
      Status: makeEnum('System.ServiceProcess.ServiceControllerStatus', s.Status),
      StartType: makeEnum('System.ServiceProcess.ServiceStartMode', s.StartType),
      DependentServices: s.DependentServices.map((n) => n),
      ServicesDependedOn: s.ServicesDependedOn.map((n) => n),
      RequiredServices: s.ServicesDependedOn.map((n) => n),
      CanPauseAndContinue: false,
      CanShutdown: false,
      CanStop: running,
      ServiceType: 'Win32OwnProcess',
      ServiceName: s.Name,
      MachineName: '.',
    },
    {
      // PowerShell adds a ToString that returns the service name.
      ToString() { return this.Name; },
      Stop() { setServiceStatus(m, s.Name, 'Stopped'); },
      Start() { setServiceStatus(m, s.Name, 'Running'); },
      Refresh() {},
    },
    { kind: 'service', name: s.Name },
  );
}

export function findServices(m, { names = null, displayNames = null } = {}) {
  return m.services.filter((s) => {
    if (displayNames) return displayNames.some((p) => wildcardMatch(s.DisplayName, p));
    if (names) return names.some((p) => wildcardMatch(s.Name, p));
    return true;
  });
}

export function getService(m, name) {
  return m.services.find((s) => s.Name.toLowerCase() === String(name).toLowerCase()) || null;
}

export function setServiceStatus(m, name, status) {
  const s = getService(m, name);
  if (s) s.Status = status;
}

// ---------------- processes ----------------

export function processObject(p) {
  return psObject(
    ['System.Diagnostics.Process', 'System.ComponentModel.Component', 'System.MarshalByRefObject', 'System.Object'],
    {
      Name: p.ProcessName,
      Id: p.Id,
      Handles: p.Handles,
      CPU: new PSDouble(p.CPU),
      NPM: p.NPM,
      PM: p.PM,
      WS: p.WS,
      SI: p.SI,
      ProcessName: p.ProcessName,
    },
    { ToString() { return `System.Diagnostics.Process (${this.ProcessName})`; } },
    { kind: 'process', id: p.Id },
  );
}

// ---------------- filesystem ----------------

/** Split "C:\Users\tech" into ['C:', 'Users', 'tech']. Accepts / too. */
export function splitPath(p) {
  return p.replace(/\//g, '\\').split('\\').filter((x, i) => x !== '' || i === 0);
}

export function joinPath(parts) {
  if (parts.length === 1) return parts[0] + '\\';
  return parts.join('\\');
}

/**
 * Turn what the learner typed into a full path, relative to the current
 * location. Handles  .  ..  ~  \  C:  and forward slashes. No wildcards resolved here.
 */
export function fullPath(m, input) {
  let p = String(input ?? '').trim().replace(/\//g, '\\');
  if (p === '' ) return m.cwd;
  if (p === '~' || p.startsWith('~\\')) p = m.home + p.slice(1);
  else if (/^[a-z]:$/i.test(p)) p = p.toUpperCase() + '\\';
  else if (p.startsWith('\\')) p = 'C:' + p;
  else if (!/^[a-z]:\\/i.test(p)) p = m.cwd.replace(/\\$/, '') + '\\' + p;
  p = p[0].toUpperCase() + p.slice(1);
  const out = [];
  for (const part of p.split('\\')) {
    if (part === '' || part === '.') continue;
    if (part === '..') { if (out.length > 1) out.pop(); continue; }
    out.push(part);
  }
  return joinPath(out);
}

/** Find the node for a full path (case-insensitive), or null. */
export function getNode(m, full) {
  const parts = splitPath(full);
  if (parts[0].toUpperCase() !== 'C:') return null;
  let node = m.fs;
  for (const part of parts.slice(1)) {
    if (node.type !== 'dir') return null;
    node = node.children.find((c) => c.name.toLowerCase() === part.toLowerCase());
    if (!node) return null;
  }
  return node;
}

/** The real-cased full path of a node found at `full`. */
export function canonicalPath(m, full) {
  const parts = splitPath(full);
  let node = m.fs;
  const out = ['C:'];
  for (const part of parts.slice(1)) {
    node = node.children.find((c) => c.name.toLowerCase() === part.toLowerCase());
    if (!node) return full;
    out.push(node.name);
  }
  return joinPath(out);
}

export function parentPath(full) {
  const parts = splitPath(full);
  return parts.length <= 1 ? null : joinPath(parts.slice(0, -1));
}

export const leafName = (full) => splitPath(full).slice(-1)[0];
export const isHidden = (node) => node.attrs.includes('Hidden');
export const isReadOnly = (node) => node.attrs.includes('ReadOnly');

/** Sorted children: folders first, then files, each by name (like Windows). */
export function sortedChildren(node) {
  const by = (a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' });
  return [
    ...node.children.filter((c) => c.type === 'dir').sort(by),
    ...node.children.filter((c) => c.type === 'file').sort(by),
  ];
}

/**
 * Resolve a path that may contain wildcards in its last part.
 * Returns [{ node, path }] (path = real-cased full path). Hidden items match
 * wildcards only with force.
 */
export function resolvePaths(m, input, { force = false } = {}) {
  const full = fullPath(m, input);
  const parts = splitPath(full);
  const leaf = parts[parts.length - 1];
  if (parts.length > 1 && hasWildcard(leaf)) {
    const parent = joinPath(parts.slice(0, -1));
    const pnode = getNode(m, parent);
    if (!pnode || pnode.type !== 'dir') return [];
    const ppath = canonicalPath(m, parent);
    return sortedChildren(pnode)
      .filter((c) => wildcardMatch(c.name, leaf) && (force || !isHidden(c)))
      .map((c) => ({ node: c, path: childPath(ppath, c.name) }));
  }
  const node = getNode(m, full);
  return node ? [{ node, path: canonicalPath(m, full) }] : [];
}

export const childPath = (parent, name) => parent.replace(/\\$/, '') + '\\' + name;

export function fileLength(node) {
  if (node.content) return node.content.reduce((n, line) => n + line.length + 2, 0); // CRLF line endings
  return node.length ?? 0;
}

function modeString(node) {
  const a = node.attrs;
  return (node.type === 'dir' ? 'd' : '-') + (a.includes('Archive') ? 'a' : '-') +
    (a.includes('ReadOnly') ? 'r' : '-') + (a.includes('Hidden') ? 'h' : '-') + (a.includes('System') ? 's' : '-');
}

/** A FileInfo / DirectoryInfo object for a node at a full path. */
export function fsObject(node, full) {
  const parent = parentPath(full) ?? full;
  const isDir = node.type === 'dir';
  const d = new Date(node.lastWrite);
  const when = new PSDate(d);
  const mode = modeString(node);
  // LastWriteTimeString: '{0,10:d} {0,8:t}' (PowerShell source, FileSystemProvider.cs)
  const lwts = shortDate(d).padStart(10) + ' ' + shortTime(d).padStart(8);
  const props = {
    PSPath: PROVIDER + full,
    PSParentPath: PROVIDER + parent,
    PSChildName: node.name,
    PSIsContainer: isDir,
    Mode: mode,
    ModeWithoutHardLink: mode,
    BaseName: isDir ? node.name : node.name.replace(/\.[^.]*$/, ''),
    Name: node.name,
    FullName: full,
    Extension: isDir ? '' : (node.name.match(/\.[^.]*$/)?.[0] ?? ''),
  };
  if (!isDir) {
    props.Length = fileLength(node);
    props.DirectoryName = parent;
    props.IsReadOnly = isReadOnly(node);
  } else {
    props.Parent = parent;
    props.Root = 'C:\\';
  }
  Object.assign(props, {
    Exists: true,
    CreationTime: when,
    LastAccessTime: when,
    LastWriteTime: when,
    Attributes: node.attrs.join(', '),
    LinkType: null,
    Target: null,
    // Format-only helpers (PowerShell defines these as code properties)
    LastWriteTimeString: lwts,
    LengthString: isDir ? '' : String(fileLength(node)),
    NameString: node.name,
  });
  if (!isDir) props.VersionInfo = null;
  return psObject(
    [isDir ? 'System.IO.DirectoryInfo' : 'System.IO.FileInfo', 'System.IO.FileSystemInfo', 'System.MarshalByRefObject', 'System.Object'],
    props,
    { ToString() { return this.FullName; } },
    { kind: 'fs', path: full },
  );
}

/** Remove a node from its parent. */
export function removeNode(m, full) {
  const parent = getNode(m, parentPath(full));
  const leaf = leafName(full).toLowerCase();
  parent.children = parent.children.filter((c) => c.name.toLowerCase() !== leaf);
}

export function nowIso() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

export { num, HIDDEN };
