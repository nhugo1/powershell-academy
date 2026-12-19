// Get-Service, Start-Service, Stop-Service, Restart-Service.
// Messages come from PowerShell's source (ServiceResources.resx, Service.cs):
//   WhatIf target: "<DisplayName> (<Name>)", operation: the cmdlet name.

import { PSError, MSG } from '../errors.js';
import { serviceObject, findServices, getService, setServiceStatus } from '../machine.js';
import { hasWildcard } from '../compare.js';
import { TYPES, HIDDEN, isPSObject, toStr } from '../values.js';

/** Collect target services from -Name / -DisplayName / -InputObject / pipeline. */
function targets(api, p) {
  const m = api.machine;
  const out = [];
  const add = (s) => { if (s && !out.includes(s)) out.push(s); };
  const byNames = (names, display) => {
    for (const n of names) {
      const found = display ? findServices(m, { displayNames: [n] }) : findServices(m, { names: [n] });
      if (found.length === 0 && !hasWildcard(n)) {
        api.writeError(new PSError(display ? MSG.serviceDisplayNotFound(n) : MSG.serviceNotFound(n), { category: 'ObjectNotFound' }));
      }
      found.forEach(add);
    }
  };
  if (p.Name) byNames(p.Name, false);
  if (p.DisplayName) byNames(p.DisplayName, true);
  const objs = [...(p.InputObject || []), ...(api.input || [])];
  for (const o of objs) {
    if (isPSObject(o) && o[HIDDEN]?.kind === 'service') add(getService(m, o[HIDDEN].name));
    else if (isPSObject(o) && o.Name !== undefined) byNames([toStr(o.Name)], false); // by property name
    else if (o !== null && o !== undefined) byNames([toStr(o)], false);             // strings by value
  }
  return filterIncludeExclude(out, p);
}

function filterIncludeExclude(list, p) {
  const re = (pat) => new RegExp('^' + pat.replace(/[.+^${}()|\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$', 'i');
  return list.filter((s) => (!p.Include || p.Include.some((i) => re(i).test(s.Name))) &&
    (!p.Exclude || !p.Exclude.some((e) => re(e).test(s.Name))));
}

const label = (s) => `${s.DisplayName} (${s.Name})`;

export default [
  {
    name: 'Get-Service',
    supports: ['Name', 'DisplayName', 'InputObject', 'Include', 'Exclude', 'DependentServices', 'RequiredServices'],
    run(api, p) {
      const m = api.machine;
      let list;
      if (!p.Name && !p.DisplayName && !p.InputObject && !api.hasInput) list = filterIncludeExclude(m.services.slice(), p);
      else list = targets(api, p);
      if (p.DependentServices) list = list.flatMap((s) => s.DependentServices.map((n) => getService(m, n)).filter(Boolean));
      if (p.RequiredServices) list = list.flatMap((s) => s.ServicesDependedOn.map((n) => getService(m, n)).filter(Boolean));
      return list.map((s) => serviceObject(m, s));
    },
  },
  {
    name: 'Start-Service',
    supports: ['Name', 'DisplayName', 'InputObject', 'Include', 'Exclude', 'PassThru'],
    run(api, p) {
      const out = [];
      for (const s of targets(api, p)) {
        if (!api.shouldProcess(label(s), 'Start-Service')) continue;
        if (s.StartType === 'Disabled') {
          api.writeError(new PSError(MSG.cannotStart(s), { category: 'OpenError', verify: true }));
          continue;
        }
        setServiceStatus(api.machine, s.Name, 'Running');
        if (p.PassThru) out.push(serviceObject(api.machine, s));
      }
      return out;
    },
  },
  {
    name: 'Stop-Service',
    supports: ['Name', 'DisplayName', 'InputObject', 'Include', 'Exclude', 'PassThru', 'Force', 'NoWait'],
    run(api, p) {
      const out = [];
      for (const s of targets(api, p)) {
        if (!api.shouldProcess(label(s), 'Stop-Service')) continue;
        stop(api, s, p, out);
      }
      return out;
    },
  },
  {
    name: 'Restart-Service',
    supports: ['Name', 'DisplayName', 'InputObject', 'Include', 'Exclude', 'PassThru', 'Force'],
    run(api, p) {
      const out = [];
      for (const s of targets(api, p)) {
        if (!api.shouldProcess(label(s), 'Restart-Service')) continue;
        if (!stop(api, s, p, null)) continue;
        if (s.StartType === 'Disabled') {
          api.writeError(new PSError(MSG.cannotStart(s), { category: 'OpenError', verify: true }));
          continue;
        }
        setServiceStatus(api.machine, s.Name, 'Running');
        if (p.PassThru) out.push(serviceObject(api.machine, s));
      }
      return out;
    },
  },
];

/** Stop a service (and, with -Force, its running dependents). Returns false on error. */
function stop(api, s, p, out) {
  const m = api.machine;
  const runningDeps = s.DependentServices.map((n) => getService(m, n)).filter((d) => d && d.Status === 'Running');
  if (runningDeps.length && !p.Force) {
    api.writeError(new PSError(MSG.dependents(s), { category: 'InvalidOperation' }));
    return false;
  }
  for (const d of runningDeps) setServiceStatus(m, d.Name, 'Stopped');
  setServiceStatus(m, s.Name, 'Stopped');
  if (out && p.PassThru) out.push(serviceObject(m, s));
  return true;
}

export { TYPES };
