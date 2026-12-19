// Parses the "### -Param" blocks of Microsoft's cmdlet docs (PowerShell-Docs
// repo, the source of Microsoft Learn) into the same shape as the pwsh capture.
// Used for cmdlets that do not exist on Linux (the service cmdlets).
// Usage: node tools/parse-docs-params.mjs <docs.md>... > tests/golden/params-docs-services.json
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';

const out = { source: 'MicrosoftDocs/PowerShell-Docs main, reference/7.5/Microsoft.PowerShell.Management', cmdlets: {} };
for (const file of process.argv.slice(2)) {
  const md = readFileSync(file, 'utf8');
  const name = basename(file, '.md');
  const params = [];
  const blocks = md.split(/^### -/m).slice(1);
  for (const b of blocks) {
    const pname = b.split('\n')[0].trim();
    if (!/^[A-Za-z]+$/.test(pname)) continue;
    const yaml = (b.match(/```yaml\n([\s\S]*?)```/g) || []).map((y) => y.slice(8, -3));
    const field = (y, f) => (y.match(new RegExp('^' + f + ':[ \\t]*(.*)$', 'm')) || [])[1]?.trim();
    const sets = yaml.map((y) => ({ sets: field(y, 'Parameter Sets'), position: field(y, 'Position') }));
    const y0 = yaml[0] || '';
    const type = (field(y0, 'Type') || '').replace(/^System\.(ServiceProcess\.|Management\.Automation\.)?/, '');
    const aliases = (field(y0, 'Aliases') || '').split(',').map((s) => s.trim()).filter(Boolean);
    const pipe = field(y0, 'Accept pipeline input') || '';
    params.push({
      name: pname, aliases, type: type.replace('SwitchParameter', 'SwitchParameter'),
      switch: type === 'SwitchParameter',
      positions: sets.map((s) => ({ sets: s.sets, position: s.position })),
      fromPipeline: /ByValue/.test(pipe), fromPipelineByName: /ByPropertyName/.test(pipe),
    });
  }
  out.cmdlets[name] = { params };
}
console.log(JSON.stringify(out, null, 1));
