// Loads the /content JSON files the simulator needs, for tests.
import { readFileSync } from 'node:fs';
import { createShell } from '../../src/ps/shell.js';

const read = (f) => JSON.parse(readFileSync(new URL('../../content/' + f, import.meta.url), 'utf8'));

export function loadData() {
  return {
    machine: read('machine.json'),
    views: read('views.json'),
    params: read('ps-params.json'),
    aliases: read('ps-aliases.json'),
    help: read('help.json'),
    members: read('ps-members.json'),
  };
}

export const newShell = () => createShell(loadData());
