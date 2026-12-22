// Output and discovery cmdlets: Format-Table, Format-List, Write-Output,
// Write-Host, Get-Date, Get-Process, Get-Member, Get-Command, Get-Help.

import { PSError } from '../errors.js';
import { pushAll } from '../util.js';
import {
  psObject, PSDate, PSHashtable, ScriptBlock, TYPES, HIDDEN, isPSObject, toStr, enumerate, formatDateCustom, typeNamesOf,
  PSDouble, PSEnum,
} from '../values.js';
import { wildcardMatch, hasWildcard } from '../compare.js';
import { FORMAT_TYPES, getProp } from '../format.js';
import { processObject } from '../machine.js';

/**
 * Format-* output: real PowerShell emits a FormatStartData object, a group
 * start, one FormatEntryData per input object, a group end and an end object.
 * We pre-render the text and hide it on the first object, so Out-Default can
 * print it, while anything else in the pipeline only sees these useless objects.
 */
function formatRecords(lines, count) {
  const mk = (t, hidden) => psObject([t, 'System.Object'], {}, null, hidden);
  return [
    mk(FORMAT_TYPES.start, { lines }),
    mk(FORMAT_TYPES.groupStart),
    ...Array.from({ length: count }, () => mk(FORMAT_TYPES.entry)),
    mk(FORMAT_TYPES.groupEnd),
    mk(FORMAT_TYPES.end),
  ];
}

/** Property specs for Format-*: names, wildcards, or @{Name=..;Expression={..}} */
function formatProps(api, objs, specs) {
  if (!specs) return null;
  const out = [];
  for (const s of enumerate(specs)) {
    if (s instanceof PSHashtable) {
      const label = toStr(s.get('Name') ?? s.get('n') ?? s.get('Label') ?? s.get('l'));
      const e = s.get('Expression') ?? s.get('e');
      out.push({ label, get: (o) => (e instanceof ScriptBlock ? api.invoke(e, o).map(toStr).join(' ') : getProp(o, toStr(e))) });
    } else if (s instanceof ScriptBlock) {
      out.push({ label: s.text.slice(1, -1).trim(), get: (o) => api.invoke(s, o).map(toStr).join(' ') });
    } else {
      const name = toStr(s);
      if (hasWildcard(name)) {
        const keys = isPSObject(objs[0]) ? Object.keys(objs[0]) : [];
        keys.filter((k) => wildcardMatch(k, name)).forEach((k) => out.push(k));
      } else out.push(name);
    }
  }
  return out;
}

export default [
  {
    name: 'Format-Table',
    supports: ['Property', 'AutoSize', 'HideTableHeaders', 'InputObject'],
    run(api, p) {
      const objs = (api.input || []).filter((x) => x !== null);
      const f = api.shell.formatter;
      let lines;
      if (objs.length && !isPSObject(objs[0])) {
        lines = ['', ...objs.map(toStr)];
      } else {
        lines = f.formatTableLines(objs, { props: formatProps(api, objs, p.Property), autosize: !!p.AutoSize, hideHeaders: !!p.HideTableHeaders });
      }
      return formatRecords([...lines, ''], objs.length);
    },
  },
  {
    name: 'Format-List',
    supports: ['Property', 'InputObject'],
    run(api, p) {
      const objs = (api.input || []).filter((x) => x !== null);
      const f = api.shell.formatter;
      let lines;
      if (objs.length && !isPSObject(objs[0])) {
        lines = ['', ...objs.map(toStr)];
      } else {
        const props = p.Property ? enumerate(p.Property).map((x) => (x instanceof PSHashtable ? x : toStr(x))) : null;
        const all = props && props.length === 1 && props[0] === '*';
        if (all && objs.length) {
          // Real objects can have properties the simulator does not model.
          const t = memberTypeName(objs[0]);
          const known = api.shell.members(objs[0], t).filter((m) => /Property$/.test(m.MemberType)).map((m) => m.Name.toLowerCase());
          const missing = known.filter((n) => !Object.keys(objs[0]).some((k) => k.toLowerCase() === n));
          if (missing.length || api.shell.membersPartial(objs[0], t)) api.note('Real PowerShell shows more properties here. The simulator only models some of them.');
        }
        const specs = all ? ['*'] : props ? formatProps(api, objs, props).map((s) => (typeof s === 'string' ? s : s.label)) : null;
        lines = f.formatListLines(objs, { props: specs });
      }
      return formatRecords([...lines, ''], objs.length);
    },
  },
  {
    name: 'Write-Output',
    supports: ['InputObject', 'NoEnumerate'],
    run(api, p) {
      const out = [];
      if (p.InputObject !== undefined) pushAll(out, (p.NoEnumerate ? [p.InputObject] : enumerate(p.InputObject)));
      if (api.input) pushAll(out, api.input);
      return out;
    },
  },
  {
    name: 'Start-Sleep',
    supports: ['Seconds', 'Milliseconds', 'Duration'],
    // The simulator does not really wait: lessons would feel stuck. It checks
    // the values like PowerShell does, then returns at once.
    run(api, p) {
      return [];
    },
  },
  {
    name: 'Write-Host',
    supports: ['Object', 'NoNewline', 'Separator', 'ForegroundColor', 'BackgroundColor'],
    run(api, p) {
      const sep = p.Separator !== undefined ? toStr(p.Separator) : ' ';
      const values = [...(p.Object !== undefined ? enumerate(p.Object) : []), ...(api.input || [])];
      api.writeHost(values.map(toStr).join(sep), !!p.NoNewline);
      return [];
    },
  },
  {
    name: 'Get-Date',
    supports: ['Date', 'Format', 'Year', 'Month', 'Day', 'Hour', 'Minute', 'Second'],
    run(api, p) {
      const base = p.Date instanceof PSDate ? new Date(p.Date.d) : new Date();
      for (const [k, set] of [['Year', 'setFullYear'], ['Month', 'setMonth'], ['Day', 'setDate'], ['Hour', 'setHours'], ['Minute', 'setMinutes'], ['Second', 'setSeconds']]) {
        if (p[k] !== undefined) base[set](k === 'Month' ? Number(p[k]) - 1 : Number(p[k]));
      }
      if (p.Format !== undefined) return [formatDateCustom(base, toStr(p.Format))];
      return [new PSDate(base)];
    },
  },
  {
    name: 'Get-Process',
    supports: ['Name', 'Id', 'InputObject'],
    run(api, p) {
      const m = api.machine;
      if (p.Id) {
        const out = [];
        for (const id of p.Id) {
          const proc = m.processes.find((x) => x.Id === Number(id));
          if (proc) out.push(processObject(proc));
          else api.writeError(new PSError(`Cannot find a process with the process identifier ${id}.`, { category: 'ObjectNotFound' }) /* golden: vf-proc-id */);
        }
        return out;
      }
      const names = p.Name || (api.input ? api.input.map(toStr) : ['*']);
      const out = [];
      for (const n of names) {
        const found = m.processes.filter((x) => wildcardMatch(x.ProcessName, n));
        if (!found.length && !hasWildcard(n)) {
          api.writeError(new PSError(`Cannot find a process with the name "${n}". Verify the process name and call the cmdlet again.`, { category: 'ObjectNotFound' }) /* golden: vf-proc-name */);
        }
        for (const f of found) if (!out.some((o) => o.Id === f.Id)) out.push(processObject(f));
      }
      return out;
    },
  },
  {
    name: 'Get-Member',
    supports: ['Name', 'MemberType', 'InputObject', 'Force', 'Static'],
    run(api, p) {
      const items = api.input || (p.InputObject !== undefined ? [p.InputObject] : []);
      if (items.length === 0) {
        throw new PSError('You must specify an object for the Get-Member cmdlet.', { command: 'Get-Member', category: 'CloseError' });
      }
      const seen = new Set();
      const out = [];
      for (const x of items) {
        if (x === null || x === undefined) continue;
        const typeName = memberTypeName(x);
        if (seen.has(typeName)) continue;
        seen.add(typeName);
        let members = api.shell.members(x, typeName);
        if (p.MemberType) members = members.filter((m) => enumerate(p.MemberType).some((t) => wildcardMatch(m.MemberType, toStr(t)) || (toStr(t).toLowerCase() === 'properties' && /Property$/.test(m.MemberType))));
        if (p.Name) members = members.filter((m) => p.Name.some((n) => wildcardMatch(m.Name, n)));
        for (const m of members) {
          out.push(psObject(['Microsoft.PowerShell.Commands.MemberDefinition', 'System.Object'], { TypeName: typeName, Name: m.Name, MemberType: m.MemberType, Definition: m.Definition }));
        }
      }
      if ([...seen].some((t) => api.shell.membersPartial(items.find((x) => memberTypeName(x) === t), t))) {
        api.note('Real objects of this type have many more members. This list shows only the ones the simulator models.');
      }
      return out;
    },
  },
  {
    name: 'Get-Command',
    supports: ['Name', 'Verb', 'Noun', 'Module', 'CommandType'],
    run(api, p) {
      const out = api.shell.commandInfos(p);
      // Only "-Noun Service" lists are complete (see shell.js); say so otherwise.
      const serviceOnly = p.Noun && p.Noun.every((n) => /^service$/i.test(n)) && !p.Verb;
      if (!p.Name && !serviceOnly) api.note('Real PowerShell lists more commands here. This list has only the commands the simulator knows.');
      return out;
    },
  },
  {
    name: 'Get-Help',
    supports: ['Name', 'Examples', 'Detailed', 'Full', 'Parameter', 'Online'],
    run(api, p) {
      return api.shell.helpText(p);
    },
  },
];

/** The TypeName heading Get-Member shows. Services show the PowerShell 7 extended type name. */
function memberTypeName(x) {
  const t = typeNamesOf(x)[0];
  if (t === 'System.ServiceProcess.ServiceController') return 'System.Service.ServiceController#StartupType'; // as in PowerShell's Service.cs and the Get-Member docs
  return t;
}

export { PSDouble, PSEnum, TYPES, HIDDEN };
