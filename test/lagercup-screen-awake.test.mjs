import test from 'node:test';
import assert from 'node:assert/strict';
import { createScreenAwake } from '../lagercup/screen-awake.js';

const settle = () => new Promise(resolve => setImmediate(resolve));
function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
class Sentinel extends EventTarget {
  released = false;
  releaseCalls = 0;
  async release() {
    this.releaseCalls += 1;
    if (!this.released) {
      this.released = true;
      this.dispatchEvent(new Event('release'));
    }
  }
}
function environment({ supported = true, request } = {}) {
  const doc = new EventTarget();
  doc.visibilityState = 'visible';
  Object.defineProperty(doc, 'hidden', { get: () => doc.visibilityState !== 'visible' });
  const win = new EventTarget();
  const requests = [], changes = [], sentinels = [];
  const nav = supported ? { wakeLock: { request(type) {
    requests.push(type);
    if (request) return request();
    const sentinel = new Sentinel();
    sentinels.push(sentinel);
    return Promise.resolve(sentinel);
  } } } : {};
  const controller = createScreenAwake({ navigator: nav, document: doc, window: win, onChange: state => changes.push({ ...state }) });
  return {
    doc, win, controller, requests, changes, sentinels,
    visibility(value) { doc.visibilityState = value; doc.dispatchEvent(new Event('visibilitychange')); }
  };
}

test('screen wake lock is opt-in, requests only screen and releases on disable', async () => {
  const env = environment();
  assert.equal(env.controller.enabled, false);
  assert.equal(env.controller.status, 'off');
  assert.deepEqual(env.requests, []);
  env.controller.setEnabled(true);
  await settle();
  assert.equal(env.controller.enabled, true);
  assert.equal(env.controller.status, 'active');
  assert.deepEqual(env.requests, ['screen']);
  env.controller.retry();
  env.doc.dispatchEvent(new Event('fullscreenchange'));
  await settle();
  assert.equal(env.requests.length, 1, 'an active sentinel must not be duplicated');
  env.controller.setEnabled(false);
  await settle();
  assert.equal(env.sentinels[0].releaseCalls, 1);
  assert.equal(env.controller.status, 'off');
  assert.equal(env.controller.enabled, false);
  env.controller.dispose();
});

test('concurrent activation, retry and fullscreen events share the pending request', async () => {
  const pending = deferred();
  const env = environment({ request: () => pending.promise });
  env.controller.setEnabled(true);
  env.controller.retry();
  env.controller.setEnabled(true);
  env.doc.dispatchEvent(new Event('fullscreenchange'));
  await settle();
  assert.equal(env.requests.length, 1);
  assert.equal(env.controller.status, 'requesting');
  const sentinel = new Sentinel();
  pending.resolve(sentinel);
  await settle();
  assert.equal(env.controller.status, 'active');
  assert.equal(sentinel.released, false);
  env.controller.dispose();
});

test('disabling during an outstanding request releases its late grant without reporting active', async () => {
  const pending = deferred();
  const env = environment({ request: () => pending.promise });
  env.controller.setEnabled(true);
  await settle();
  env.controller.setEnabled(false);
  const sentinel = new Sentinel();
  pending.resolve(sentinel);
  await settle();
  assert.equal(sentinel.released, true);
  assert.equal(env.controller.status, 'off');
  assert.equal(env.controller.enabled, false);
  assert.ok(!env.changes.some(change => change.status === 'active'));
  env.controller.dispose();
});

test('hiding a page invalidates a pending grant and returning requests a fresh sentinel', async () => {
  const pending = deferred();
  let calls = 0;
  const replacement = new Sentinel();
  const env = environment({ request: () => ++calls === 1 ? pending.promise : Promise.resolve(replacement) });
  env.controller.setEnabled(true);
  await settle();
  env.visibility('hidden');
  const stale = new Sentinel();
  pending.resolve(stale);
  await settle();
  assert.equal(stale.released, true);
  assert.equal(env.controller.status, 'paused');
  env.visibility('visible');
  await settle();
  assert.equal(env.requests.length, 2);
  assert.equal(env.controller.status, 'active');
  assert.equal(replacement.released, false);
  env.controller.dispose();
});

test('visibility restores the screen lock only while enabled', async () => {
  const env = environment();
  env.visibility('hidden');
  env.controller.setEnabled(true);
  await settle();
  assert.equal(env.requests.length, 0);
  assert.equal(env.controller.status, 'paused');
  env.visibility('visible');
  await settle();
  assert.equal(env.controller.status, 'active');
  env.visibility('hidden');
  await settle();
  assert.equal(env.sentinels[0].released, true);
  env.visibility('visible');
  await settle();
  assert.equal(env.requests.length, 2);
  env.controller.setEnabled(false);
  env.visibility('hidden');
  env.visibility('visible');
  await settle();
  assert.equal(env.requests.length, 2);
  assert.equal(env.controller.status, 'off');
  env.controller.dispose();
});

test('pagehide releases and pageshow restores for browser back-forward navigation', async () => {
  const env = environment();
  env.controller.setEnabled(true);
  await settle();
  env.win.dispatchEvent(new Event('pagehide'));
  await settle();
  assert.equal(env.sentinels[0].released, true);
  assert.equal(env.controller.status, 'paused');
  env.doc.dispatchEvent(new Event('fullscreenchange'));
  await settle();
  assert.equal(env.requests.length, 1, 'an unloaded page must not reacquire');
  env.win.dispatchEvent(new Event('pageshow'));
  await settle();
  assert.equal(env.requests.length, 2);
  assert.equal(env.controller.status, 'active');
  env.controller.dispose();
});

test('unsupported browsers report the limitation without calling an absent API', async () => {
  const env = environment({ supported: false });
  env.controller.setEnabled(true);
  await settle();
  assert.equal(env.controller.status, 'unsupported');
  env.controller.retry();
  env.doc.dispatchEvent(new Event('fullscreenchange'));
  await settle();
  assert.equal(env.controller.status, 'unsupported');
  assert.deepEqual(env.requests, []);
  env.controller.dispose();
});

test('a rejected request is recoverable by explicit retry without an automatic retry loop', async () => {
  let calls = 0;
  const sentinel = new Sentinel();
  const env = environment({ request: () => ++calls === 1 ? Promise.reject(new DOMException('Not permitted', 'NotAllowedError')) : Promise.resolve(sentinel) });
  env.controller.setEnabled(true);
  await settle();
  assert.equal(env.controller.status, 'blocked');
  await settle();
  assert.equal(env.requests.length, 1);
  env.controller.retry();
  await settle();
  assert.equal(env.controller.status, 'active');
  assert.equal(env.requests.length, 2);
  env.controller.dispose();
});

test('system release reports paused and waits for explicit recovery instead of reacquiring in a loop', async () => {
  const env = environment();
  env.controller.setEnabled(true);
  await settle();
  await env.sentinels[0].release();
  await settle();
  assert.equal(env.controller.status, 'paused');
  assert.equal(env.controller.enabled, true);
  assert.equal(env.requests.length, 1);
  env.controller.retry();
  await settle();
  assert.equal(env.requests.length, 2);
  assert.equal(env.controller.status, 'active');
  env.controller.dispose();
});

test('dispose removes lifecycle listeners and releases a request that finishes afterward', async () => {
  const pending = deferred();
  const env = environment({ request: () => pending.promise });
  env.controller.setEnabled(true);
  await settle();
  env.controller.dispose();
  const sentinel = new Sentinel();
  pending.resolve(sentinel);
  await settle();
  assert.equal(sentinel.released, true);
  env.win.dispatchEvent(new Event('pageshow'));
  env.doc.dispatchEvent(new Event('fullscreenchange'));
  env.visibility('hidden');
  env.visibility('visible');
  await settle();
  assert.equal(env.requests.length, 1);
  assert.ok(!env.changes.some(change => change.status === 'active'));
});

test('returning before an old request settles releases that grant then resumes exactly once', async () => {
  const pending = deferred();
  let calls = 0;
  const replacement = new Sentinel();
  const env = environment({ request: () => ++calls === 1 ? pending.promise : Promise.resolve(replacement) });
  env.controller.setEnabled(true);
  await settle();
  env.visibility('hidden');
  env.visibility('visible');
  env.controller.retry();
  await settle();
  assert.equal(env.requests.length, 1, 'the new lifecycle must not overlap an outstanding request');
  const stale = new Sentinel();
  pending.resolve(stale);
  await settle();
  assert.equal(stale.released, true);
  assert.equal(env.requests.length, 2);
  assert.equal(env.controller.status, 'active');
  assert.equal(replacement.released, false);
  env.controller.dispose();
});
