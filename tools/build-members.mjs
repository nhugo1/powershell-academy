// Builds content/ps-members.json: Get-Member output for common types.
//   System.String, System.Int32, format types -> parsed from golden captures (pwsh 7.7.1)
//   ServiceController                          -> from the Get-Member docs example
// Run: node tools/build-members.mjs
import { readFileSync, writeFileSync } from 'node:fs';

function parseGm(text) {
  const types = {};
  let current = null;
  let cols = null;
  for (const line of text.split('\n')) {
    const tm = line.match(/^\s+TypeName: (.+)$/);
    if (tm) { current = tm[1].trim(); types[current] = []; cols = null; continue; }
    if (!current) continue;
    if (/^Name\s+MemberType\s+Definition/.test(line)) {
      cols = [0, line.indexOf('MemberType'), line.indexOf('Definition')];
      continue;
    }
    if (!cols || /^-+\s/.test(line) || !line.trim()) continue;
    types[current].push({
      Name: line.slice(0, cols[1]).trim(),
      MemberType: line.slice(cols[1], cols[2]).trim(),
      Definition: line.slice(cols[2]).trim(),
    });
  }
  return types;
}
const golden = (id) => readFileSync(`tests/golden/out/linux-core-7.7.1/${id}.txt`, 'utf8');
const docsGm = readFileSync(process.argv[2], 'utf8');
const ex1 = docsGm.split('### Example 1')[1].split('### Example 2')[0];
const svcBlock = ex1.match(/```Output\n([\s\S]*?)```/)[1];
const svc = parseGm(svcBlock);

const out = {
  _about: 'Get-Member data. See tools/build-members.mjs for sources.',
  types: {
    ...Object.fromEntries(Object.entries(parseGm(golden('gm-string'))).map(([k, v]) => [k, { source: 'golden:gm-string', members: v }])),
    ...Object.fromEntries(Object.entries(parseGm(golden('gm-int'))).map(([k, v]) => [k, { source: 'golden:gm-int', members: v }])),
    'System.ServiceProcess.ServiceController#StartupType': {
      source: 'docs:PowerShell-Docs reference/7.5 Get-Member.md Example 1',
      verify: true,
      note: 'The docs example heading reads "System.Service.ServiceController#StartupType"; the namespace is System.ServiceProcess, so the heading here uses that. Not checked on Windows.',
      members: Object.values(svc)[0],
    },
  },
};
writeFileSync('content/ps-members.json', JSON.stringify(out, null, 1) + '\n');
console.log(Object.keys(out.types).map((k) => `${k}: ${out.types[k].members.length}`).join('\n'));
