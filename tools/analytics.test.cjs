const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const analytics = fs.readFileSync(path.join(root, 'analytics.js'), 'utf8');

function page(saved, { hostname = 'b2b.aerotone.ru', protocol = 'https:', counter = '114786604', blockedStorage = false, session = new Map(), oldAck = false } = {}) {
  const handlers = {}, scripts = [], events = [];
  const storage = new Map(saved ? [['aerotone-analytics-v1', saved]] : []);
  if (oldAck) storage.set('aerotone-cookie', 'ok');
  let writeBlocked = blockedStorage;
  const button = { hidden: false, textContent: '', attrs: {}, setAttribute(k,v) { this.attrs[k]=v; }, addEventListener: (_,fn) => handlers.toggle=fn };
  const window = { AEROTONE_LEADS: { metrikaId: counter }, dispatchEvent: e => events.push(e.type) };
  vm.runInNewContext(analytics, {
    window, Event: class { constructor(type) { this.type=type; } }, location: { protocol, hostname },
    localStorage: {
      getItem(k) { if (blockedStorage) throw Error('blocked'); return storage.get(k)||null; },
      setItem(k,v) { if (writeBlocked) throw Error('blocked'); storage.set(k,v); },
      removeItem(k) { if (writeBlocked) throw Error('blocked'); storage.delete(k); },
    },
    sessionStorage: { getItem:k=>session.get(k)||null, setItem:(k,v)=>session.set(k,v), removeItem:k=>session.delete(k) },
    document: { querySelectorAll:()=>[button], createElement:()=>({}), head:{appendChild:s=>scripts.push(s)} },
  });
  const calls=()=>Array.from(window.ym?.a||[],a=>Array.from(a));
  return {window,handlers,scripts,storage,button,events,calls,blockWrites(){writeBlocked=true;}};
}

test('immediate launch without a banner or fabricated consent', () => {
  for (const options of [{}, {oldAck:true}, {blockedStorage:true}]) {
    const p=page(null,options);
    assert.equal(p.scripts.length,1);
    assert.equal(p.calls()[0][0],114786604);
    assert.equal(p.calls()[0][1],'init');
    assert.equal(p.calls()[0][2].webvisor,true);
    assert.equal(p.storage.get('aerotone-analytics-v1'),undefined);
    assert.equal(p.window.aerotoneAnalyticsState().state,'enabled');
  }
});

test('previous refusals are respected, with explicit re-enabling', () => {
  const p=page('declined');
  assert.equal(p.scripts.length,0);
  assert.equal(p.window.aerotoneAnalyticsState().state,'disabled');
  assert.equal(p.button.textContent,'Включить аналитику');
  p.window.aerotoneLeadConfirmed({goal:'lead_submit_success'});
  assert.equal(p.calls().length,0);
  p.handlers.toggle();
  assert.equal(p.scripts.length,1);
  assert.equal(p.storage.get('aerotone-analytics-v1'),undefined);
  assert.equal(p.window.aerotoneAnalyticsState().state,'enabled');
});

test('only production HTTPS and the configured counter can start', () => {
  for (const options of [{hostname:'anisimovkat-hub.github.io'}, {hostname:'localhost'}, {protocol:'http:'}, {counter:'109402202'}, {counter:''}]) {
    const p=page(null,options);
    assert.equal(p.scripts.length,0);
    assert.equal(p.window.aerotoneAnalyticsState().state,'unavailable');
    assert.equal(p.button.hidden,true);
  }
});

test('one tag, protected goal name, and no PII in analytics calls', () => {
  const p=page();
  p.window.aerotoneLeadConfirmed({goal:'click',email:'not-sent@example.org'});
  assert.equal(p.calls().length,1);
  p.window.aerotoneLeadConfirmed({goal:'lead_submit_success',email:'not-sent@example.org',request_id:'not-sent'});
  assert.deepEqual(p.calls().at(-1),[114786604,'reachGoal','lead_submit_success']);
  assert.ok(!JSON.stringify(p.calls()).includes('not-sent'));
  p.handlers.toggle(); p.handlers.toggle();
  assert.equal(p.scripts.length,1);
});

test('disable cancels queued calls and survives in-flight script and failed local writes', () => {
  const session=new Map(),p=page('accepted',{session});
  p.blockWrites();
  p.handlers.toggle();
  assert.equal(p.window.aerotoneAnalyticsState().state,'disabled');
  assert.equal(p.storage.get('aerotone-analytics-v1'),'accepted');
  assert.ok(p.calls().every(c=>c[1]==='destruct'));
  p.scripts[0].onload();
  p.window.aerotoneLeadConfirmed({goal:'lead_submit_success'});
  assert.ok(p.calls().every(c=>c[1]==='destruct'));
  assert.ok(p.events.includes('aerotone:analytics-disabled'));
  assert.equal(page('accepted',{session}).scripts.length,0);
});

test('no consent popup markup remains; footer control and information are available', () => {
  const html=fs.readFileSync(path.join(root,'index.html'),'utf8');
  assert.ok(!/class="cookie"|data-analytics-choice|data-analytics-settings/.test(html));
  assert.ok(html.includes('data-analytics-toggle'));
  const privacy=fs.readFileSync(path.join(root,'privacy.html'),'utf8');
  assert.ok(privacy.includes('при открытии страницы запускается'));
  assert.ok(!privacy.includes('После выбора «Принять»'));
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
