// Errors, and how they are displayed.
//
// The display follows PowerShell 7's default "ConciseView" for a command typed
// at the prompt (one line: "Command: message"). Captured from pwsh 7.7.1, see
// tests/golden. Windows PowerShell 5.1 shows a longer, multi-line format.
//
// Error message TEXT that was captured from real PowerShell is marked in the
// templates below with "golden". Text not captured is marked verify.

export class PSError extends Error {
  /**
   * @param {string} message      the error text
   * @param {object} o
   *   command     name shown before the colon ("Get-Service")
   *   category    PowerShell error category (informational)
   *   terminating stops the whole statement (parse/binding errors)
   *   sim         a limitation of the simulator, not a real PowerShell error
   *   reason      shown before the colon when there is no command, the way
   *               PowerShell 7 shows expression errors ("InvalidArgument: ...")
   *   span        where in the typed text the error happened (for the Line | display)
   *   verify      wording not yet checked against real PowerShell
   */
  constructor(message, { command = null, category = 'NotSpecified', terminating = true, sim = false, verify = false, reason = null, span = null } = {}) {
    super(message);
    this.command = command;
    this.category = category;
    this.terminating = terminating;
    this.sim = sim;
    this.verify = verify;
    this.reason = reason;
    this.span = span; // { start, end } in the typed text: where the error happened
  }
}

/** Thrown to stop a pipeline when the learner must answer a prompt. */
export class NeedsPrompt extends Error {
  constructor(prompt) { super('prompt'); this.prompt = prompt; }
}

/** Format an error the way the console shows it. */
export function renderError(err) {
  if (err.sim) return `[Simulator] ${err.message}`;
  if (err.command) return `${err.command}: ${err.message}`;
  return err.reason ? `${err.reason}: ${err.message}` : err.message;
}

// ---- message templates ----
export const MSG = {
  // golden: err-notfound
  commandNotFound: (name) =>
    `The term '${name}' is not recognized as a name of a cmdlet, function, script file, or executable program.\n` +
    'Check the spelling of the name, or if a path was included, verify that the path is correct and try again.',
  // golden: err-param
  paramNotFound: (name) => `A parameter cannot be found that matches parameter name '${name}'.`,
  // golden: err-ambig-rm (matches the documented text)
  ambiguous: (name, matches) =>
    `Parameter cannot be processed because the parameter name '${name}' is ambiguous. Possible matches include: ${matches.map((m) => '-' + m).join(' ')}.`,
  // golden: err-positional-gl
  positional: (arg) => `A positional parameter cannot be found that accepts argument '${arg}'.`,
  // golden: err-path
  pathNotFound: (path) => `Cannot find path '${path}' because it does not exist.`,
  // golden: err-missing-arg
  missingArgument: (name, type) => `Missing an argument for parameter '${name}'. Specify a parameter of type '${type}' and try again.`,
  // verify: not captured (Get-Service does not exist on Linux)
  serviceNotFound: (name) => `Cannot find any service with service name '${name}'.`,
  // verify
  serviceDisplayNotFound: (name) => `Cannot find any service with display name '${name}'.`,
  // verify
  dependents: (svc) => `Cannot stop service '${svc.DisplayName} (${svc.Name})' because it has dependent services. It can only be stopped if the Force flag is set.`,
  // verify
  cannotStart: (svc) => `Service '${svc.DisplayName} (${svc.Name})' cannot be started due to the following error: Cannot start service ${svc.Name} on computer '.'.`,
  // golden: err-gc-dir
  contentIsDirectory: (path) => `Unable to get content because it is a directory: '${path}'. Please use 'Get-ChildItem' instead.`,
  // golden: err-ni-exists
  fileExists: (path) => `The file '${path}' already exists.`,
  // verify (Windows-specific wording)
  readOnly: (path) => `Cannot remove item ${path}: You do not have sufficient access rights to perform this operation.`,
  // golden: vf-setcontent-dir
  contentDirectory: (path) => `Unable to clear content of '${path}' because it is a directory. Clear-Content is only supported on files.`,
  // verify
  accessDenied: (path) => `Access to the path '${path}' is denied.`,
  // golden: err-expr-pipe
  exprNotFirst: () => 'Expressions are only allowed as the first element of a pipeline.',
};
