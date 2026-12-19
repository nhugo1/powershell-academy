// Storage durability helpers.
//
// Known (iOS Safari): a normal tab's storage can be deleted after 7 days of
// Safari use without visiting the site; a Home Screen app is exempt. The
// installed app and Safari tabs have SEPARATE storage.
// navigator.storage.persist() is best effort only and may return false.

/** True when running as an installed app (Home Screen / installed PWA). */
export function isStandalone() {
  try {
    if (globalThis.matchMedia?.('(display-mode: standalone)').matches) return true;
    if (globalThis.matchMedia?.('(display-mode: fullscreen)').matches) return true;
    return globalThis.navigator?.standalone === true; // iOS Safari
  } catch {
    return false;
  }
}

/** Ask once for persistent storage. Result is not relied on. */
export async function requestPersist() {
  try {
    if (!navigator.storage?.persist) return null;
    return await navigator.storage.persist();
  } catch {
    return null;
  }
}

/** Real current answer of navigator.storage.persisted(), or null if unsupported. */
export async function getPersisted() {
  try {
    if (!navigator.storage?.persisted) return null;
    return await navigator.storage.persisted();
  } catch {
    return null;
  }
}

export function platformHint() {
  const ua = navigator.userAgent || '';
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'ios';
  if (/Android/.test(ua)) return 'android';
  return 'other';
}
