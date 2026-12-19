// Loads the simulator's data files once and creates shells from them.
import { createShell } from '../ps/shell.js';

const FILES = {
  machine: 'content/machine.json',
  views: 'content/views.json',
  params: 'content/ps-params.json',
  aliases: 'content/ps-aliases.json',
  help: 'content/help.json',
  members: 'content/ps-members.json',
};

let dataPromise = null;

/** All simulator data, fetched once (relative URLs, so subpaths work). */
export function loadSimData() {
  dataPromise ||= Promise.all(Object.entries(FILES).map(async ([k, url]) => {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Could not load ${url} (${res.status})`);
    return [k, await res.json()];
  })).then(Object.fromEntries).catch((e) => { dataPromise = null; throw e; });
  return dataPromise;
}

/** A new shell with a fresh practice machine. */
export async function newSimShell() {
  return createShell(await loadSimData());
}

const MACHINE_SCHEMA = 1;

/** A saved machine is used only if it looks complete and has the same schema. */
export function restoreMachine(sh, saved) {
  if (!saved || saved.schema !== MACHINE_SCHEMA || !saved.machine?.fs || !Array.isArray(saved.machine.services)) return false;
  sh.machine = saved.machine;
  return true;
}

export const saveableMachine = (sh) => ({ schema: MACHINE_SCHEMA, machine: sh.machine });
