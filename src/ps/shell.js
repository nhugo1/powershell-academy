// The simulated shell: the one object the UI and the tests talk to.
//
//   const sh = createShell(data)          data = the JSON files from /content
//   const r = sh.run('Get-Service | Where-Object Status -eq Running')
//   r.text      -> what the console shows
//   r.events    -> the same, as typed pieces (output / host / error / prompt)
//   r.stages    -> objects after each pipeline stage (for the visualizer)
//   r.commands  -> commands that ran, with bound parameters (for PBQ grading)
//   r.prompt    -> set if a Yes/No question needs an answer; call
//                  sh.run(line, { answers: ['Y'] }) to continue
//
// Prompts work by REPLAY: when a command needs an answer, the run is undone
// (machine and variables restored) and the UI asks; then the whole line runs
// again with the answer queued. Commands are deterministic, so this is the
// same as pausing.

import { parse } from './parser.js';
import { pushAll } from './util.js';
import { Evaluator } from './evaluator.js';
import { PSError, NeedsPrompt, MSG, renderError } from './errors.js';
import { createFormatter } from './format.js';
import { createMachine, cloneMachine } from './machine.js';
import { strings } from './strings.js';
import { complete } from './complete.js';
import { psObject, toStr, typeNamesOf, isPSObject, PSDouble, PSEnum, PSDate, PSHashtable } from './values.js';
import { wildcardMatch, hasWildcard } from './compare.js';
import services from './cmdlets/services.js';
import filesystem from './cmdlets/filesystem.js';
import pipeline from './cmdlets/pipeline.js';
import output from './cmdlets/output.js';
import data_ from './cmdlets/data.js';
import extras from './cmdlets/extras.js';

const ALL_CMDLETS = [...services, ...filesystem, ...pipeline, ...output, ...data_, ...extras];

// Real commands the simulator knows about but does not run (taught later).
const KNOWN_NOT_SIMULATED = [
  'Get-WinEvent', 'Get-EventLog', 'Get-CimInstance', 'Get-WmiObject', 'Test-NetConnection', 'Resolve-DnsName',
  'Get-NetIPConfiguration', 'Get-NetIPAddress', 'Get-NetAdapter', 'Invoke-Command', 'Enter-PSSession', 'New-PSSession',
  'Get-ADUser', 'Unlock-ADAccount', 'Set-ADAccountPassword', 'Get-ADGroupMember', 'Add-ADGroupMember', 'Connect-MgGraph',
  'Get-MgUser', 'Connect-ExchangeOnline', 'Get-Mailbox', 'ConvertFrom-Json',
  'Select-String', 'Get-ScheduledTask', 'Get-LocalUser', 'Get-LocalGroupMember', 'Get-Volume', 'Get-Disk',
  'Set-ExecutionPolicy', 'Get-ExecutionPolicy', 'Invoke-WebRequest', 'Invoke-RestMethod', 'Invoke-Expression',
  'Stop-Process', 'Start-Process', 'Get-History',
  'Out-GridView', 'Get-Variable', 'Clear-Host', 'Get-PSDrive', 'Get-ItemProperty', 'Get-Hotfix', 'Restart-Computer',
  'Stop-Computer', 'Get-Credential', 'Install-Module', 'Import-Module', 'Get-Module', 'Update-Help', 'Out-String',
];
// Real cmdlets that Get-Command lists but the simulator does not run, so
// lists like "Get-Command -Noun Service" are complete. Source: Microsoft docs,
// reference/7.5/Microsoft.PowerShell.Management (one page per cmdlet).
const LISTED_NOT_SIMULATED = ['New-Service', 'Remove-Service', 'Resume-Service', 'Set-Service', 'Suspend-Service']
  .map((name) => ({ name, module: 'Microsoft.PowerShell.Management', version: '7.0.0.0' }));
KNOWN_NOT_SIMULATED.push(...LISTED_NOT_SIMULATED.map((c) => c.name));

const WINDOWS_PROGRAMS = ['ipconfig', 'ping', 'nslookup', 'tracert', 'whoami', 'hostname', 'netstat', 'gpupdate', 'gpresult',
  'sfc', 'dism', 'chkdsk', 'net', 'netsh', 'shutdown', 'tasklist', 'taskkill', 'systeminfo', 'robocopy', 'xcopy', 'cmd', 'notepad', 'sc.exe', 'msiexec', 'wmic', 'curl', 'wget'];

export function createShell(data) {
  const formatter = createFormatter(data.views);
  let machine = createMachine(data.machine);

  const cmdlets = new Map(ALL_CMDLETS.map((c) => [c.name.toLowerCase(), c]));
  // Aliases (PowerShell 7 on Windows) whose target the simulator runs.
  const aliases = new Map(Object.entries(data.aliases.ps7Windows)
    .filter(([, target]) => cmdlets.has(target.toLowerCase()))
    .map(([a, target]) => [a.toLowerCase(), target]));

  const shell = {
    get machine() { return machine; },
    params: data.params,
    formatter,
    strings,
    cmdlets,
    aliases,
    functions: new Map(),   // functions the learner defined: name (lowercase) -> definition

    pathInfo() {
      return psObject(['System.Management.Automation.PathInfo', 'System.Object'], {
        Drive: 'C', Provider: 'Microsoft.PowerShell.Core\\FileSystem', ProviderPath: machine.cwd, Path: machine.cwd,
      }, { ToString() { return this.Path; } });
    },

    envVar(name) {
      const env = {
        username: machine.userName, computername: machine.computerName, userprofile: machine.home,
        temp: machine.home + '\\AppData\\Local\\Temp', windir: 'C:\\Windows', systemroot: 'C:\\Windows',
        userdomain: machine.computerName, homedrive: 'C:',
      };
      return env[name.toLowerCase()] ?? null;
    },

    unknownCommandError(name) {
      const lower = name.toLowerCase();
      const only51 = Object.entries(data.aliases.only51).find(([a]) => a.toLowerCase() === lower);
      if (lower === 'sc') {
        return new PSError('In PowerShell 7 on Windows, "sc" runs the Windows program sc.exe (Service Control), because PowerShell 7 removed the sc alias. In Windows PowerShell 5.1, sc was an alias for Set-Content. The simulator does not run Windows programs.', { sim: true });
      }
      if (only51) {
        return new PSError(`${name} is an alias for ${only51[1]} in Windows PowerShell 5.1 only. PowerShell 7 does not have it.`, { sim: true });
      }
      const known = KNOWN_NOT_SIMULATED.find((k) => k.toLowerCase() === lower);
      if (known) return new PSError(`${known} is a real PowerShell command, but this simulator does not run it. Later sections explain it.`, { sim: true });
      if (WINDOWS_PROGRAMS.includes(lower.replace(/\.exe$/, '')) || lower.endsWith('.exe')) {
        return new PSError(`${name} is a Windows program, not a PowerShell cmdlet. Real PowerShell can run it, but this simulator only runs PowerShell cmdlets.`, { sim: true });
      }
      return new PSError(MSG.commandNotFound(name), { command: name, category: 'ObjectNotFound' });
    },

    /** Get-Command results. */
    renderErrorText: (err) => renderError(err),
    /** [alias, target] pairs (PowerShell 7 on Windows) for Get-Alias. */
    aliasList() { return Object.entries(data.aliases.ps7Windows); },
    commandInfos(p) {
      const infos = [];
      const cmdletList = [
        ...ALL_CMDLETS.map((c) => ({ name: c.name, module: data.params.cmdlets[c.name].module, version: data.params.cmdlets[c.name].version })),
        ...LISTED_NOT_SIMULATED,
      ];
      for (const c of cmdletList) {
        const [verb, noun] = c.name.split('-');
        infos.push(psObject(['System.Management.Automation.CmdletInfo', 'System.Management.Automation.CommandInfo', 'System.Object'], {
          CommandType: 'Cmdlet', Name: c.name, DisplayName: c.name, Version: c.version, Source: c.module,
          Verb: verb, Noun: noun, ModuleName: c.module,
        }, { ToString() { return this.Name; } }));
      }
      for (const [a, target] of Object.entries(data.aliases.ps7Windows)) {
        if (!cmdlets.has(target.toLowerCase())) continue;
        infos.push(psObject(['System.Management.Automation.AliasInfo', 'System.Management.Automation.CommandInfo', 'System.Object'], {
          CommandType: 'Alias', Name: a, DisplayName: `${a} -> ${target}`, Version: '', Source: '',
          Definition: target, ReferencedCommand: target, Verb: '', Noun: '', ModuleName: '',
        }, { ToString() { return this.Name; } }));
      }
      let list = infos;
      if (p.Verb) list = list.filter((i) => i.CommandType === 'Cmdlet' && p.Verb.some((v) => wildcardMatch(i.Verb, v)));
      if (p.Noun) list = list.filter((i) => i.CommandType === 'Cmdlet' && p.Noun.some((n) => wildcardMatch(i.Noun, n)));
      if (p.CommandType) list = list.filter((i) => p.CommandType.some((t) => wildcardMatch(i.CommandType, toStr(t))));
      if (p.Name) {
        const out = [];
        for (const n of p.Name) {
          const matches = list.filter((i) => wildcardMatch(i.Name, n));
          if (!matches.length && !hasWildcard(n)) {
            throw new PSError(MSG.commandNotFound(n), { command: 'Get-Command', category: 'ObjectNotFound' }); // golden: vf-gcm-missing
          }
          pushAll(out, sortCommands(matches).filter((x) => !out.includes(x)));
        }
        return out;
      }
      return sortCommands(list);
    },

    /** Get-Help text (shortened from Microsoft's docs). */
    helpText(p) {
      const name = p.Name ? toStr(p.Name) : null;
      if (!name) {
        return ['', 'TOPIC', '    PowerShell Help System', '', 'SHORT DESCRIPTION',
          '    Displays help about PowerShell cmdlets.', '', 'EXAMPLES',
          '    Get-Help Get-Service             Help for one cmdlet',
          '    Get-Help Get-Service -Examples   Only the examples',
          '    Get-Command *Service*            Find commands by name', ''];
      }
      const target = aliases.get(name.toLowerCase()) || name;
      if (hasWildcard(target)) {
        const rows = Object.entries(data.help.cmdlets).filter(([n]) => wildcardMatch(n, target))
          .map(([n, h]) => psObject(['HelpInfoShort', 'System.Object'], { Name: n, Category: 'Cmdlet', Module: data.params.cmdlets[n]?.module ?? '', Synopsis: h.synopsis }));
        return rows;
      }
      const key = Object.keys(data.help.cmdlets).find((k) => k.toLowerCase() === target.toLowerCase());
      if (!key) {
        throw new PSError(`Get-Help could not find ${name} in a help file in this session. To download updated help topics type: "Update-Help". To get help online, search for the help topic in the TechNet library at https://go.microsoft.com/fwlink/?LinkID=107116.`, { command: 'Get-Help', category: 'ResourceUnavailable' }); // golden: vf-help-missing
      }
      const h = data.help.cmdlets[key];
      const wrap = (text) => wrapText(text, 4, 100);
      const lines = ['', 'NAME', '    ' + key, '', 'SYNOPSIS', ...wrap(h.synopsis), ''];
      if (p.Examples) {
        h.examples.forEach((e) => {
          lines.push(`    --------- ${e.title} ---------`, '');
          for (const cl of e.code.split('\n')) lines.push('    ' + cl);
          lines.push('');
          if (e.intro) lines.push(...wrap(e.intro), '');
        });
      } else {
        lines.push('', 'SYNTAX');
        for (const s of h.syntax) lines.push(...wrapText(s, 4, 100), '');
        lines.push('', 'DESCRIPTION');
        for (const d of h.description) lines.push(...wrap(d), '');
        lines.push('', 'REMARKS', `    To see the examples, type: "Get-Help ${key} -Examples".`);
      }
      lines.push('', '    (Simulator: shortened from the Microsoft Learn documentation.)', '');
      return lines;
    },

    /**
     * True when the simulator's member list for this type is incomplete:
     * no captured or documented list, and not a PSCustomObject (whose
     * properties are all known). Get-Member and Format-List * then say so.
     */
    membersPartial(x, typeName) {
      if (data.members.types[typeName]) return false;
      return isPSObject(x) && !/PSCustomObject$|^Selected\./.test(typeName) && !/PSCustomObject$/.test(typeNamesOf(x)[1] || '');
    },

    /** Get-Member data for one value. */
    members(x, typeName) {
      const canned = data.members.types[typeName];
      if (canned) return canned.members;
      const base = [
        { Name: 'Equals', MemberType: 'Method', Definition: 'bool Equals(System.Object obj)' },
        { Name: 'GetHashCode', MemberType: 'Method', Definition: 'int GetHashCode()' },
        { Name: 'GetType', MemberType: 'Method', Definition: 'type GetType()' },
        { Name: 'ToString', MemberType: 'Method', Definition: 'string ToString()' },
      ];
      if (!isPSObject(x)) return base;
      const custom = /PSCustomObject$/.test(typeNamesOf(x)[1] || '') || typeName === 'System.Management.Automation.PSCustomObject';
      const props = Object.keys(x).map((k) => {
        const t = defType(x[k]);
        return custom
          ? { Name: k, MemberType: 'NoteProperty', Definition: `${t} ${k}=${toStr(x[k])}` }
          : { Name: k, MemberType: 'Property', Definition: `${t} ${k} {get;}` };
      });
      if (!custom) props.sort((a, b) => a.Name.localeCompare(b.Name, 'en', { sensitivity: 'base' }));
      return [...base, ...props];
    },
  };

  const evaluator = new Evaluator(shell);

  /**
   * An error on the 2nd line or later of a typed script shows the line it
   * came from, with ~~~ under the spot (PowerShell 7 ConciseView, golden b06-typed-err).
   * An error on line 1 stays a single line.
   */
  function withLine(err, source) {
    if (!err.span || err.sim || !source) return err;
    const before = source.slice(0, err.span.start);
    const lineNo = before.split('\n').length;
    if (lineNo === 1) return err;
    const lineStart = before.lastIndexOf('\n') + 1;
    let lineEnd = source.indexOf('\n', lineStart);
    if (lineEnd < 0) lineEnd = source.length;
    const text = source.slice(lineStart, lineEnd).replace(/\r$/, '');
    let a = err.span.start;
    let z = Math.min(err.span.end, lineEnd);
    while (a < z && /\s/.test(source[a])) a++;   // underline the text, not the space before it
    while (z > a && /\s/.test(source[z - 1])) z--;
    const col = a - lineStart;
    const len = Math.max(1, z - a);
    const msg = `\nLine |\n${String(lineNo).padStart(4)} |  ${text}\n     |  ${' '.repeat(col)}${'~'.repeat(len)}\n     | ${err.message.split('\n').join('\n     | ')}`;
    const copy = new PSError(msg, { command: err.command || err.reason || 'Error', category: err.category });
    return copy;
  }

  function render(events, source = '') {
    const out = [];
    let glue = false;   // the last Write-Host used -NoNewline: the next host text continues its line
    for (const e of events) {
      const was = glue; glue = false;
      if (e.type === 'output') pushAll(out, e.lines);
      else if (e.type === 'host') {
        if (was && out.length) out[out.length - 1] += e.text; else out.push(e.text);
        glue = !!e.noNewline;
      }
      else if (e.type === 'error') out.push(renderError(withLine(e.err, source)));
      else if (e.type === 'prompt' && e.kind === 'text') out.push('', ...e.lines, e.label + e.answer);
      else if (e.type === 'prompt') out.push('', e.caption, e.message, `${strings.promptChoices} ${e.answer}`);
      else if (e.type === 'note') out.push(e.text);
    }
    return out.join('\n');
  }

  const api = {
    shell,
    evaluator,
    /**
     * Is this text an unfinished script (open brace, quote, trailing pipe)?
     * The terminal uses it: Enter adds a new line instead of running.
     */
    isIncomplete(text) {
      try { parse(text); return false; } catch (err) {
        if (!(err instanceof PSError)) return false;
        if (/missing the terminator/.test(err.message)) return true;
        return (err.pos ?? 0) >= text.trimEnd().length - 1;
      }
    },
    /** Tab completion, see complete.js. */
    complete(line, cursor) { return complete(api, line, cursor); },
    reset() { machine = createMachine(data.machine); evaluator.global.vars.clear(); evaluator.global.setLocal('ErrorActionPreference', 'Continue'); evaluator.errorList = []; shell.functions.clear(); },
    get machine() { return machine; },
    set machine(m) { machine = m; },
    get cwd() { return machine.cwd; },

    run(line, { answers = [] } = {}) {
      const result = { events: [], stages: null, commands: [], prompt: null, hadError: false, text: '' };
      let ast;
      try {
        ast = parse(line);
      } catch (err) {
        if (!(err instanceof PSError)) throw err;
        result.events.push({ type: 'error', err: parserError(line, err) });
        result.hadError = true;
        result.parseError = err;
        result.text = render(result.events);
        return result;
      }
      // Snapshot for replay if a prompt interrupts.
      const savedMachine = cloneMachine(machine);
      const savedVars = new Map(evaluator.global.vars);
      const savedFunctions = new Map(shell.functions);
      const queue = answers.slice();
      evaluator.halted = false;
      for (const st of ast.statements) {
        if (evaluator.halted) break;
        if (st.type === 'Pipeline' && st.elements.length === 1 && st.elements[0].type === 'Command' &&
            ['cls', 'clear', 'clear-host'].includes(st.elements[0].name.toLowerCase())) {
          result.events.push({ type: 'clear' });
          continue;
        }
        const ctx = { events: result.events, stages: null, commands: result.commands, answers: queue, hadError: false };
        try {
          const items = evaluator.runStatement(st, ctx);
          if (ctx.stages) result.stages = ctx.stages;
          const f = formatter.formatOutput(items);
          if (f.lines.length) result.events.push({ type: 'output', lines: f.lines });
          if (f.error) result.events.push({ type: 'error', err: new PSError(f.error, { command: 'out-lineoutput', verify: true }) });
        } catch (err) {
          if (err instanceof NeedsPrompt) {
            machine = savedMachine;
            evaluator.global.vars = savedVars;
            shell.functions = savedFunctions;
            return { ...result, events: result.events.filter((e) => e.type === 'prompt'), prompt: err.prompt, text: '' };
          }
          if (!(err instanceof PSError)) {
            // A bug in the simulator: show it plainly instead of crashing.
            result.events.push({ type: 'error', err: new PSError(`Internal simulator error: ${err.message}`, { sim: true }) });
            console.error(err);
          } else {
            result.events.push({ type: 'error', err });
            if (!err.sim) evaluator.recordError(err);
            if (err.scriptTerminating) { result.hadError = true; break; } // -ErrorAction Stop / throw end the script
          }
          ctx.hadError = true;
        }
        if (ctx.hadError) result.hadError = true;
        if (result.events.some((e) => e.type === 'error')) result.hadError = true;
      }
      result.text = render(result.events, line);
      return result;
    },
  };
  return api;
}

/** Commands sort with aliases first, then cmdlets, each by name. */
function sortCommands(list) {
  const rank = { Alias: 0, Function: 1, Cmdlet: 2 };
  return list.slice().sort((a, b) => rank[a.CommandType] - rank[b.CommandType] || a.Name.localeCompare(b.Name, 'en', { sensitivity: 'base' }));
}

function defType(v) {
  if (v === null || v === undefined) return 'object';
  if (typeof v === 'string') return 'string';
  if (typeof v === 'number') return 'int';
  if (typeof v === 'boolean') return 'bool';
  if (v instanceof PSDouble) return 'double';
  if (v instanceof PSEnum) return v.typeName;
  if (v instanceof PSDate) return 'datetime';
  if (v instanceof PSHashtable) return 'hashtable';
  if (Array.isArray(v)) return 'Object[]';
  return typeNamesOf(v)[0];
}

/** Wrap text to a width with an indent (for help text). */
function wrapText(text, indent, width) {
  const words = String(text).split(/\s+/);
  const lines = [];
  let cur = '';
  for (const w of words) {
    if ((cur + ' ' + w).trim().length > width - indent && cur) { lines.push(' '.repeat(indent) + cur); cur = w; }
    else cur = (cur + ' ' + w).trim();
  }
  if (cur) lines.push(' '.repeat(indent) + cur);
  return lines;
}

/** PowerShell 7's display of a syntax error (ConciseView), golden: err-unexpected-token. */
function parserError(line, err) {
  const first = line.split('\n')[0];
  const pos = Math.min(err.pos ?? 0, first.length);
  const tokenLen = Math.max(1, (first.slice(pos).match(/^\S+/) || [''])[0].length);
  const msg = `\nLine |\n   1 |  ${first}\n     |  ${' '.repeat(pos)}${'~'.repeat(tokenLen)}\n     | ${err.message}`;
  return new PSError(msg, { command: 'ParserError', category: 'ParserError' });
}
