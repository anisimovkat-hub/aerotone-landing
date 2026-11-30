const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const analytics = fs.readFileSync(path.join(root, 'analytics.js'), 'utf8');

function page(saved, { hostname = 'b2b.aerotone.ru', blockedStorage = false, readOnlyStorage = false, oldAck = false, session = new Map() } = {}) {
  const handlers = {};
  const scripts = [];
  const storage = new Map(saved ? [['aerotone-analytics-v1', saved]] : []);
  let writeBlocked = blockedStorage || readOnlyStorage;
  if (oldAck) storage.set('aerotone-cookie', 'ok');
  const accept = { dataset: { analyticsChoice: 'accepted' }, addEventListener: (_, f) => handlers.accept = f, focus() {} };
  const reject = { dataset: { analyticsChoice: 'declined' }, addEventListener: (_, f) => handlers.reject = f };
  const settings = { addEventListener: (_, f) => handlers.settings = f };
  const notice = { hidden: true, querySelectorAll: () => [accept, reject], querySelector: () => accept };
  let reloaded = false;
  const window = { dispatchEvent() {}, AEROTONE_LEADS: { metrikaId: '114786604' } };
  const context = {
    Event, window, location: { protocol: 'https:', hostname, reload() { reloaded = true; } },
    localStorage: {
      getItem(k) { if (blockedStorage) throw Error('blocked'); return storage.get(k) || null; },
      setItem(k, v) { if (writeBlocked) throw Error('blocked'); storage.set(k, v); },
      removeItem(k) { if (writeBlocked) throw Error('blocked'); storage.delete(k); },
    },
    sessionStorage: { getItem: k => session.get(k) || null, setItem: (k,v) => session.set(k,v), removeItem: k => session.delete(k) },
    document: { querySelector: () => notice, querySelectorAll: () => [settings], createElement: () => ({}), head: { appendChild: s => scripts.push(s) } },
  };
  vm.runInNewContext(analytics, context);
  const calls = () => Array.from(window.ym?.a || [], a => Array.from(a));
  return { window, handlers, scripts, storage, notice, calls, blockWrites() { writeBlocked = true; }, reloaded: () => reloaded };
}

test('no tracking before explicit consent, including old acknowledgment', () => {
  const p = page(null, { oldAck: true });
  assert.equal(p.scripts.length, 0);
  p.window.aerotoneLeadConfirmed({ goal: 'lead_submit_success' });
  assert.equal(p.calls().length, 0);
  assert.equal(p.notice.hidden, false);
  p.handlers.reject();
  assert.equal(p.scripts.length, 0);
  assert.equal(p.storage.get('aerotone-analytics-v1'), 'declined');
});

test('acceptance starts Webvisor once; only approved event name and no PII', () => {
  const p = page();
  p.handlers.accept();
  p.handlers.accept();
  assert.equal(p.scripts.length, 1);
  assert.equal(p.calls()[0][0], 114786604);
  assert.equal(p.calls()[0][2].webvisor, true);
  p.window.aerotoneLeadConfirmed({ goal: 'click', email: 'not-sent@example.org' });
  p.window.aerotoneLeadConfirmed({ goal: 'lead_submit_success', email: 'not-sent@example.org', request_id: 'not-sent' });
  assert.deepEqual(p.calls().at(-1), [114786604, 'reachGoal', 'lead_submit_success']);
  assert.equal(p.calls().length, 2);
  assert.ok(!JSON.stringify(p.calls()).includes('not-sent'));
});

test('saved consent, wrong host, blocked storage, and revocation', () => {
  assert.equal(page('accepted').scripts.length, 1);
  assert.equal(page('declined').scripts.length, 0);
  assert.equal(page('accepted', { hostname: 'anisimovkat-hub.github.io' }).scripts.length, 0);
  const blocked = page(null, { blockedStorage: true });
  blocked.handlers.accept();
  assert.equal(blocked.scripts.length, 1);
  const p = page('accepted');
  p.handlers.settings();
  assert.equal(p.notice.hidden, false);
  p.handlers.reject();
  assert.equal(p.reloaded(), false);
  assert.deepEqual(p.calls().at(-1), [114786604, 'destruct']);
  p.window.aerotoneLeadConfirmed({ goal: 'lead_submit_success' });
  assert.equal(p.calls().length, 1);
});

test('revocation survives storage write failure and an in-flight tag download', () => {
  assert.equal(page('accepted', { readOnlyStorage: true }).scripts.length, 0);
  const p = page('accepted');
  p.blockWrites();
  p.handlers.reject();
  assert.equal(p.reloaded(), false);
  assert.equal(p.storage.get('aerotone-analytics-v1'), 'accepted');
  assert.ok(p.calls().every(call => call[1] === 'destruct'));
  p.scripts[0].onload();
  p.window.aerotoneLeadConfirmed({ goal: 'lead_submit_success' });
  assert.ok(p.calls().every(call => call[1] === 'destruct'));
  p.handlers.accept();
  assert.equal(p.scripts.length, 1);
});

test('a session denial overrides stale acceptance after storage recovers', () => {
  const session = new Map();
  const p = page('accepted', { session });
  p.blockWrites();
  p.handlers.reject();
  const next = page(p.storage.get('aerotone-analytics-v1'), { session });
  assert.equal(next.scripts.length, 0);
  next.handlers.accept();
  assert.equal(next.scripts.length, 1);
});

async function submit({ endpoint = '/api/leads', status = 'created', ok = true, match = true, failure = false } = {}) {
  let handler, fetches = 0, goals = 0;
  const input = value => ({ value, validity: { valid: true }, setCustomValidity() {}, addEventListener() {} });
  const fields = { phone: input('+79161234567'), email: input('qa@example.org') };
  const fieldset = { disabled: true }, result = { textContent: '' };
  const form = {
    dataset: { leadForm: 'main' },
    querySelector(selector) { return selector === 'fieldset' ? fieldset : selector === '.form-status' ? result : selector.includes('phone') ? fields.phone : fields.email; },
    addEventListener(name, fn) { if (name === 'submit') handler = fn; },
    reportValidity: () => true, reset() {},
  };
  const window = { AEROTONE_LEADS: { endpoint, consentVersion: 'test' }, aerotoneLeadConfirmed() { goals++; } };
  vm.runInNewContext(fs.readFileSync(path.join(root, 'lead-form.js'), 'utf8'), {
    window, document: { querySelectorAll: () => [form] },
    FormData: class { [Symbol.iterator]() { return Object.entries({ phone: fields.phone.value, email: fields.email.value, consent: 'on' })[Symbol.iterator](); } },
    location: { origin: 'https://b2b.aerotone.ru', pathname: '/', search: '' },
    URLSearchParams, crypto: { randomUUID: () => 'mock-only-request' }, AbortController, setTimeout, clearTimeout,
    async fetch() { fetches++; if (failure) throw Error('offline'); return { ok, json: async () => ({ status, request_id: match ? 'mock-only-request' : 'other' }) }; },
  });
  await handler({ preventDefault() {} });
  return { fetches, goals, disabled: fieldset.disabled };
}

test('lead callback requires receiver success, matching request, HTTP success; failures recover', async () => {
  assert.equal((await submit()).goals, 1);
  for (const options of [{ status: 'pending' }, { status: 'failed' }, { ok: false }, { match: false }, { failure: true }, { endpoint: '' }]) {
    const r = await submit(options);
    assert.equal(r.goals, 0, JSON.stringify(options));
    assert.equal(r.disabled, false);
    if (options.endpoint === '') assert.equal(r.fetches, 0);
  }
});

test('all form inputs are masked for Webvisor; no unconsented noscript tracker', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const inputs = html.match(/<input\b[^>]*>/g);
  assert.ok(inputs.length > 0 && inputs.every(input => input.includes('ym-disable-keys')));
  assert.ok(!html.includes('mc.yandex.ru/watch/'));
});

test('CRM attribution state follows the actual configured counter and refusal', () => {
  const p = page();
  assert.equal(p.window.aerotoneAnalyticsState().state, 'unavailable');
  p.handlers.accept();
  assert.equal(p.window.aerotoneAnalyticsState().counterId, '114786604');
  assert.equal(p.window.aerotoneAnalyticsState().state, 'enabled');
  p.handlers.reject();
  assert.equal(p.window.aerotoneAnalyticsState().state, 'disabled');
});
