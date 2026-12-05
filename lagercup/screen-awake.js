// Screen wake lock is best effort: device power settings can still override it.
export function createScreenAwake({ navigator: nav = globalThis.navigator, document: doc = globalThis.document, window: win = globalThis.window, onChange = () => {} } = {}) {
  let enabled = false, suspended = false, disposed = false;
  let status = 'off', sentinel = null, pending = null, epoch = 0;
  const supported = typeof nav?.wakeLock?.request === 'function';
  const visible = () => !doc.hidden && doc.visibilityState !== 'hidden';
  const wanted = () => enabled && !disposed && !suspended && visible();
  function report(next) {
    status = next;
    onChange({ status, enabled });
  }
  function release(lock) {
    if (lock && !lock.released) Promise.resolve().then(() => lock.release()).catch(() => {});
  }
  function retire() {
    epoch += 1;
    const previous = sentinel;
    sentinel = null;
    release(previous);
  }
  function request() {
    if (!enabled || disposed) return Promise.resolve();
    if (!supported) { report('unsupported'); return Promise.resolve(); }
    if (!wanted()) { report('paused'); return Promise.resolve(); }
    if (sentinel && !sentinel.released) { report('active'); return Promise.resolve(); }
    if (pending) return pending;
    const requestedEpoch = epoch;
    report('requesting');
    pending = Promise.resolve().then(() => nav.wakeLock.request('screen')).then((lock) => {
      if (requestedEpoch !== epoch || !wanted()) { release(lock); return; }
      sentinel = lock;
      lock.addEventListener('release', () => {
        if (sentinel !== lock) return;
        sentinel = null;
        report(enabled ? 'paused' : 'off');
      }, { once: true });
      report(lock.released ? 'paused' : 'active');
    }).catch(() => {
      if (requestedEpoch === epoch && wanted()) report('blocked');
    }).finally(() => {
      pending = null;
      // Resume only after a lifecycle change, never loop on denial/system release.
      if (requestedEpoch !== epoch && wanted()) void request();
    });
    return pending;
  }
  function setEnabled(value) {
    if (disposed) return Promise.resolve();
    enabled = Boolean(value);
    if (!enabled) { retire(); report('off'); return Promise.resolve(); }
    return request();
  }
  function visibilityChanged() {
    if (!visible()) { retire(); if (enabled) report('paused'); }
    else void request();
  }
  function pageHidden() {
    suspended = true;
    retire();
    if (enabled) report('paused');
  }
  function pageShown() { suspended = false; void request(); }
  function fullscreenChanged() { void request(); }
  doc.addEventListener('visibilitychange', visibilityChanged);
  doc.addEventListener('fullscreenchange', fullscreenChanged);
  win.addEventListener('pagehide', pageHidden);
  win.addEventListener('pageshow', pageShown);
  return {
    setEnabled,
    retry: request,
    get status() { return status; },
    get enabled() { return enabled; },
    dispose() {
      if (disposed) return;
      enabled = false;
      disposed = true;
      retire();
      report('off');
      doc.removeEventListener('visibilitychange', visibilityChanged);
      doc.removeEventListener('fullscreenchange', fullscreenChanged);
      win.removeEventListener('pagehide', pageHidden);
      win.removeEventListener('pageshow', pageShown);
    }
  };
}
