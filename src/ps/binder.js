// Parameter binding: matching what the learner typed to the cmdlet's real
// parameters. The parameter lists come from content/ps-params.json, which was
// captured from real PowerShell (or parsed from Microsoft docs), so prefixes
// and ambiguity errors behave like the real thing.
//
// Order PowerShell uses (simplified):
//   1. Named:  exact name, then alias, then a UNIQUE prefix (-Na -> -Name).
//              A prefix matching two parameters is an "ambiguous" error.
//   2. Positional: leftover values fill the positional slots in order,
//              skipping slots whose parameter was already given by name.
//   3. Pipeline input is handled by each cmdlet.

import { PSError, MSG } from './errors.js';
import { ScriptBlock, PSDate, toStr, toNumber, toBool, parseDate, isPSObject, TYPES, num } from './values.js';

const SYSTEM_TYPE = (t) => {
  if (!t) return 'System.Object';
  if (t === 'SwitchParameter') return 'System.Management.Automation.SwitchParameter';
  if (t.startsWith('ScriptBlock')) return 'System.Management.Automation.' + t;
  if (t.startsWith('ServiceController')) return 'System.ServiceProcess.' + t;
  if (t.startsWith('PSObject')) return 'System.Management.Automation.' + t;
  return 'System.' + t;
};

/** All parameters a cmdlet accepts: its own + common (+ WhatIf/Confirm). */
export function allParams(meta, shared) {
  return [...meta.params, ...shared.common, ...(meta.shouldProcess ? shared.shouldProcess : [])];
}

/** Resolve a typed parameter name to its canonical name. Throws like PowerShell. */
export function resolveParamName(meta, shared, typed, commandName) {
  const all = allParams(meta, shared);
  const t = typed.toLowerCase();
  const exact = all.find((p) => p.name.toLowerCase() === t || p.aliases.some((a) => a.toLowerCase() === t));
  if (exact) return exact;
  const prefixed = all.filter((p) => p.name.toLowerCase().startsWith(t) || p.aliases.some((a) => a.toLowerCase().startsWith(t)));
  // Static parameters first; provider (dynamic) parameters such as -File only
  // if no static one matches (pwsh 7.7.1: -Fil -> -Filter, -Di -> -Directory).
  const statics = prefixed.filter((p) => !p.dynamic);
  const matches = statics.length ? statics : prefixed;
  if (matches.length === 1) return matches[0];
  if (matches.length === 0) throw new PSError(MSG.paramNotFound(typed), { command: commandName, category: 'InvalidArgument' });
  const order = meta.order || [];
  const names = matches.map((p) => p.name).sort((a, b) => order.indexOf(a) - order.indexOf(b));
  throw new PSError(MSG.ambiguous(typed, names), { command: commandName, category: 'InvalidArgument', verify: !!meta.orderVerify });
}

/** Convert a value to a parameter's type, with PowerShell-style errors. */
function convert(param, value, commandName) {
  const type = param.type || 'Object';
  const isArray = type.endsWith('[]');
  const base = isArray ? type.slice(0, -2) : type;
  const fail = (v, detail) => new PSError(
    `Cannot bind parameter '${param.name}'. Cannot convert value "${toStr(v)}" to type "${SYSTEM_TYPE(base)}". Error: "${detail}"`,
    { command: commandName, category: 'InvalidArgument' });
  const one = (v) => {
    switch (base) {
      case 'String': return toStr(v);
      case 'Int32': case 'Int64': case 'UInt32': case 'Double': {
        const n = toNumber(v);
        if (Number.isNaN(n)) throw fail(v, `The input string '${toStr(v)}' was not in a correct format.`);
        return base === 'Double' ? n : num(Math.round(n));
      }
      case 'DateTime': {
        if (v instanceof PSDate) return v;
        const d = parseDate(toStr(v));
        if (!d) throw fail(v, `String '${toStr(v)}' was not recognized as a valid DateTime.`);
        return new PSDate(d);
      }
      case 'ScriptBlock':
        if (!(v instanceof ScriptBlock)) {
          throw new PSError(`Cannot bind parameter '${param.name}'. Cannot convert the "${toStr(v)}" value of type "${typeName(v)}" to type "System.Management.Automation.ScriptBlock".`, { command: commandName, category: 'InvalidArgument' }); // golden: vf-where-string
        }
        return v;
      case 'SwitchParameter': return toBool(v);
      default: return v;
    }
  };
  if (isArray) return (Array.isArray(value) ? value : [value]).map(one);
  if (Array.isArray(value) && ['String', 'Int32', 'Int64', 'DateTime'].includes(base)) {
    if (value.length === 1) return one(value[0]);
    throw new PSError(`Cannot convert 'System.Object[]' to the type '${SYSTEM_TYPE(base)}' required by parameter '${param.name}'. Specified method is not supported.`, { command: commandName, category: 'InvalidArgument' }); // golden: vf-expand-two
  }
  return one(value);
}

function typeName(v) {
  if (typeof v === 'string') return 'System.String';
  if (typeof v === 'number') return 'System.Int32';
  if (isPSObject(v)) return v[TYPES]?.[0] ?? 'System.Management.Automation.PSCustomObject';
  return 'System.Object';
}

/** Pick which candidate of a positional slot a value goes to (by type). */
function pickCandidate(slot, value, bound) {
  const free = slot.filter((c) => !(c.name in bound));
  if (free.length === 0) return null;
  if (value instanceof ScriptBlock) return free.find((c) => c.type.startsWith('ScriptBlock')) || free[0];
  if (isPSObject(value) && value[TYPES]?.[0] === 'System.ServiceProcess.ServiceController') {
    return free.find((c) => c.type.startsWith('ServiceController')) || free[0];
  }
  return free.find((c) => !c.type.startsWith('ScriptBlock') && !c.type.startsWith('ServiceController')) || free[0];
}

/**
 * Bind parsed arguments.
 *   args:     the Command node's args (from the parser)
 *   evalArg:  (exprNode) => value
 * Returns { bound: { ParamName: value }, order: [ParamName...] }
 */
export function bindParameters(meta, shared, commandName, args, evalArg) {
  const bound = {};
  const order = [];
  const positionalValues = [];
  const set = (param, value) => {
    if (param.name in bound) {
      throw new PSError(`Cannot bind parameter because parameter '${param.name}' is specified more than once. To provide multiple values to parameters that can accept multiple values, use the array syntax. For example, "-parameter value1,value2,value3".`, { command: commandName, category: 'InvalidArgument' });
    }
    bound[param.name] = convert(param, value, commandName);
    order.push(param.name);
  };

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.kind === 'param') {
      const param = resolveParamName(meta, shared, a.name, commandName);
      if (a.value) { set(param, evalArg(a.value)); continue; }
      if (param.switch) { set(param, true); continue; }
      const nextArg = args[i + 1];
      if (!nextArg || nextArg.kind === 'param') {
        throw new PSError(MSG.missingArgument(param.name, SYSTEM_TYPE(param.type)), { command: commandName, category: 'InvalidArgument' });
      }
      set(param, evalArg(nextArg.value));
      i++;
    } else {
      positionalValues.push({ value: evalArg(a.value), text: a.text });
    }
  }

  let slotIndex = 0;
  for (const pv of positionalValues) {
    let placed = false;
    while (slotIndex < (meta.positional || []).length) {
      const slot = meta.positional[slotIndex++];
      const cand = pickCandidate(slot, pv.value, bound);
      if (!cand) continue;
      const param = meta.params.find((p) => p.name === cand.name);
      set(param, pv.value);
      placed = true;
      break;
    }
    if (!placed) {
      throw new PSError(MSG.positional(toStr(pv.value) || pv.text), { command: commandName, category: 'InvalidArgument' });
    }
  }
  return { bound, order };
}
