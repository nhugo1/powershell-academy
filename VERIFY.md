# Items to verify

Everything the app teaches is either checked (a captured PowerShell run, a Microsoft documentation source file, or the list of verified facts in the build brief) or marked `"verify": true` in its content file and listed here.

## Check environment

- PowerShell 7.7.1 on Linux (Ubuntu 24.04) is installed in the build container for golden capture.
- Windows PowerShell 5.1 and PowerShell on Windows: not available yet. A capture script will be provided (`tests/golden/capture.ps1`).
- Documentation: read from Microsoft's documentation source repositories on GitHub (the source of Microsoft Learn), since learn.microsoft.com itself is blocked in the build environment.

## Open items

None yet (milestone 1 contains no PowerShell teaching content).
