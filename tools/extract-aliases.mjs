// Extracts PowerShell's built-in aliases from its source code
// (src/System.Management.Automation/engine/InitialSessionState.cs), keeping
// track of the #if blocks:
//   #if !UNIX     -> present on Windows only
//   #if !CORECLR  -> Windows PowerShell 5.1 only (not in PowerShell 7)
// Usage: node tools/extract-aliases.mjs <InitialSessionState.cs> > content/ps-aliases.json
import { readFileSync } from 'node:fs';
const src = readFileSync(process.argv[2], 'utf8');
const start = src.search(/static\s+\S+\s+BuiltInAliases/);
const body = src.slice(start, src.indexOf('\n        }', start));
const stack = [];
const ps7Windows = {};
const only51 = {};
const notOnUnix = [];
for (const line of body.split('\n')) {
  const t = line.trim();
  if (t.startsWith('#if')) { stack.push(t.slice(3).trim()); continue; }
  if (t.startsWith('#endif')) { stack.pop(); continue; }
  if (t.startsWith('#else')) { stack.push('!' + stack.pop()); continue; }
  const m = t.match(/SessionStateAliasEntry\("([^"]+)", "([^"]+)"/);
  if (!m) continue;
  if (stack.includes('DEBUG')) continue;
  const [, alias, target] = m;
  if (stack.includes('!CORECLR')) { only51[alias] = target; continue; }
  ps7Windows[alias] = target;
  if (stack.includes('!UNIX')) notOnUnix.push(alias);
}
console.log(JSON.stringify({
  source: 'ps-source: PowerShell v7.7.1 src/System.Management.Automation/engine/InitialSessionState.cs (BuiltInAliases)',
  note: 'help and mkdir are functions in real PowerShell; man and md point to them.',
  ps7Windows, only51, notOnUnix,
}, null, 1));
