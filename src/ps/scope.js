// Variable scopes.
//
// Reading a variable looks in the current scope, then each parent.
// Writing is different, and this is a classic PowerShell surprise:
// inside a FUNCTION, assigning to a name creates a new local variable, even
// if the caller has a variable with the same name. The caller's value is not
// changed. (Blocks such as if / foreach / script blocks passed to
// ForEach-Object do not start a function scope, so they can change the
// variables around them.)

export class Scope {
  constructor(parent = null, isFunction = false) {
    this.parent = parent;
    this.isFunction = isFunction;
    this.vars = new Map();
  }

  /** The scope that holds `name` (for reading), or null. */
  find(name) {
    const k = name.toLowerCase();
    for (let s = this; s; s = s.parent) if (s.vars.has(k)) return s;
    return null;
  }

  get(name) {
    const s = this.find(name);
    return s ? s.vars.get(name.toLowerCase()) : undefined;
  }

  /** The scope an assignment should change: stop at the function boundary. */
  findWritable(name) {
    const k = name.toLowerCase();
    for (let s = this; s; s = s.parent) {
      if (s.vars.has(k)) return s;
      if (s.isFunction) return null;
    }
    return null;
  }

  set(name, v) { (this.findWritable(name) || this).vars.set(name.toLowerCase(), v); }
  setLocal(name, v) { this.vars.set(name.toLowerCase(), v); }
}
