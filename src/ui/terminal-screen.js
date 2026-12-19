// The Terminal tab: a free practice terminal on the simulated machine.
// The machine (services, files, current folder) and the command history are
// saved after every command, under their own keys (state/keys.js).
// Variables live only while the app is open.
import { h, mount } from './dom.js';
import { newSimShell, restoreMachine, saveableMachine } from '../engine/sim.js';
import { createTerminal } from './terminal.js';
import { strings } from '../ps/strings.js';

let session = null; // kept while the app is open, so switching tabs keeps variables and output

async function getSession(ctx) {
  if (session) return session;
  const sh = await newSimShell();
  restoreMachine(sh, ctx.store.readExtra('machine'));
  const term = createTerminal({
    sh,
    history: ctx.store.readExtra('history') || [],
    onSave: (hist) => {
      ctx.store.writeExtra('machine', saveableMachine(sh));
      ctx.store.writeExtra('history', hist);
    },
  });
  term.print('Try: Get-Service   ·   Get-ChildItem   ·   Get-Help Get-Service', 'muted');
  session = { sh, term };
  return session;
}

export async function renderTerminal(view, ctx) {
  mount(view, h('h1', {}, 'Terminal'), h('p', { class: 'muted' }, 'Loading the practice machine…'));
  const { sh, term } = await getSession(ctx);
  const reset = () => {
    if (!confirm('Reset the practice machine? Services, files and the current folder go back to the start. Your lessons and XP are not touched.')) return;
    sh.reset();
    ctx.store.writeExtra('machine', saveableMachine(sh));
    term.clear();
    term.refreshPrompt();
    term.print('The practice machine was reset.', 'muted');
  };
  mount(view,
    h('div', { class: 'term-head' },
      h('h1', {}, 'Terminal'),
      h('div', { class: 'btn-row tight' }, term.wrapBtn, h('button', { type: 'button', class: 'btn small ghost', onclick: reset }, 'Reset machine'))),
    h('div', { class: 'terminal-banner' }, strings.banner),
    term.el,
    h('p', { class: 'small muted' }, `Practice machine ${sh.machine.computerName}, signed in as ${sh.machine.userName}. PowerShell 7 behavior. Nothing here touches a real computer.`));
}

/** For tests and backups: forget the in-memory session. */
export function resetTerminalSession() { session = null; }
