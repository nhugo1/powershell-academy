// Fixed text shown by the simulator, in ONE place so it is easy to update
// when PowerShell changes wording. Each string notes where it was verified.

// golden: whatif-rm-file (pwsh 7.7.1). Older docs show the older wording
// 'What if: Performing operation "Remove File" on Target "..."'.
export const whatIf = (action, target) => `What if: Performing the operation "${action}" on target "${target}".`;

// golden: rm-children-prompt
export const promptChoices = '[Y] Yes  [A] Yes to All  [N] No  [L] No to All  [S] Suspend  [?] Help (default is "Y"):';

// golden: rm-children-prompt (the console wraps this text to its width)
export const childrenPrompt = (path) =>
  `The item at ${path} has children and the Recurse parameter was not specified. If you continue, all children will be removed with the item. Are you sure you want to continue?`;

export const banner = 'Simulated PowerShell. Close to the real thing, but not identical.';

export const strings = { whatIf, promptChoices, childrenPrompt, banner };
