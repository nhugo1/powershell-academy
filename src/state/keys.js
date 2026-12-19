// Every storage key this app writes. All start with one prefix, because the
// origin (e.g. <user>.github.io) may be shared with other projects.
// Rule: never read, write or clear a key that does not start with PREFIX.

export const PREFIX = 'psacademy:v1:';

export const KEYS = {
  state: PREFIX + 'state',       // the one versioned progress object
  machine: PREFIX + 'machine',   // simulated machine state for the free terminal
  history: PREFIX + 'history',   // terminal command history
};

// Corrupt saves are moved aside (never deleted) under this prefix.
export const CORRUPT_PREFIX = PREFIX + 'corrupt:';

export function isOwnKey(key) {
  return typeof key === 'string' && key.startsWith(PREFIX);
}
