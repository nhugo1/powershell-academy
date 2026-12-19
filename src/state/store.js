// The progress store: one versioned object, saved after every meaningful action.
//
// `storage` is anything with getItem/setItem/removeItem (localStorage in the
// browser, a Map-backed fake in tests). If localStorage is unavailable
// (some private modes throw), main.js passes an in-memory fallback and shows
// a warning.

import { KEYS, CORRUPT_PREFIX, isOwnKey } from './keys.js';
import { migrate, defaultState } from './migrate.js';

export function createStore(storage, { now = () => Date.now() } = {}) {
  let state;
  // If set, saving is disabled so we never overwrite data we can't read
  // (e.g. a save made by a newer version of the app).
  let blockedReason = null;
  let lastSaveOk = true;
  const listeners = new Set();

  function load() {
    let raw = null;
    try { raw = storage.getItem(KEYS.state); } catch { raw = null; }
    if (raw == null) { state = defaultState(now()); return; }

    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      // Keep the unreadable text under a separate key; start fresh.
      safeSet(CORRUPT_PREFIX + now(), raw);
      state = defaultState(now());
      return;
    }
    const r = migrate(parsed, now());
    if (r.ok) {
      state = r.state;
    } else {
      blockedReason = r.error;
      state = defaultState(now());
    }
  }

  function safeSet(key, value) {
    if (!isOwnKey(key)) throw new Error('refusing to write foreign key ' + key);
    try { storage.setItem(key, value); return true; } catch { return false; }
  }

  /** Persist the current state. Returns false if the write failed. */
  function save() {
    if (blockedReason) return false;
    state.updatedAt = now();
    lastSaveOk = safeSet(KEYS.state, JSON.stringify(state));
    return lastSaveOk;
  }

  function emit() { for (const fn of listeners) fn(state); }

  load();

  return {
    /** Read-only view of the state. Mutate only through update(). */
    get: () => state,

    /** Apply `fn(state)` (mutate in place), then save and notify. */
    update(fn) {
      fn(state);
      const ok = save();
      emit();
      return ok;
    },

    /** Replace the whole state (used by backup import). Runs migrations. */
    replace(newState) {
      const r = migrate(newState, now());
      if (!r.ok) return r;
      state = r.state;
      blockedReason = null;
      save();
      emit();
      return { ok: true };
    },

    /** Delete only this app's keys, then start fresh. */
    reset() {
      for (const key of Object.values(KEYS)) {
        try { storage.removeItem(key); } catch { /* ignore */ }
      }
      blockedReason = null;
      state = defaultState(now());
      save();
      emit();
    },

    /**
     * Read/write one of the app's OTHER keys (terminal machine and history),
     * as JSON. Only names listed in KEYS (not 'state') are allowed.
     */
    readExtra(name) {
      if (!KEYS[name] || name === 'state') throw new Error('unknown key ' + name);
      try { const raw = storage.getItem(KEYS[name]); return raw == null ? null : JSON.parse(raw); } catch { return null; }
    },
    writeExtra(name, value) {
      if (!KEYS[name] || name === 'state') throw new Error('unknown key ' + name);
      return safeSet(KEYS[name], JSON.stringify(value));
    },

    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    blockedReason: () => blockedReason,
    lastSaveOk: () => lastSaveOk,
  };
}

/** Simple in-memory storage with the localStorage interface. */
export function memoryStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); },
    removeItem: (k) => { m.delete(k); },
    keys: () => [...m.keys()],
  };
}

/** Returns window.localStorage if it really works, else null. */
export function probeLocalStorage() {
  try {
    const ls = globalThis.localStorage;
    const k = KEYS.state + ':probe';
    ls.setItem(k, '1');
    ls.removeItem(k);
    return ls;
  } catch {
    return null;
  }
}
