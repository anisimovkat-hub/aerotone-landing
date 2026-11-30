const { readFileSync } = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const code = readFileSync(require('node:path').resolve(__dirname, '..', 'analytics.js'), 'utf8');
let checks = 0;
function setup(options = {}) {
  const calls = [], scripts = [], handlers = {};
  const storage = new Map(options.saved ? [['aerotone-analytics-v1', options.saved]] : []);
  if (options.legacy) storage.set('aerotone-cookie', 'ok');
  const banner = { hidden: true, querySelector() { return { focus() {} }; } };
  const document = {
    cookie: '',
    referrer: options.referrer || '',
    querySelector(s) { return s === '.cookie' ? banner : scripts.find(s => !s.removed) || null; },
    createElement() { return { dataset: {}, remove() { this.removed = true; } }; },
    head: { appendChild(s) { scripts.push(s); } },
    addEventListener(type, fn) { handlers[type] = fn; },
  };
  const window = { dispatchEvent() {}, AEROTONE_LEADS: { metrikaId: options.id === undefined ? '12345678' : options.id, metrikaMode: options.mode || 'optin' }, ym(...args) { calls.push(args); } };
  const location = { hostname: options.host || 'b2b.aerotone.ru', origin: 'https://b2b.aerotone.ru', pathname: '/', search: options.search || '', hash: '#private' };
  vm.runInNewContext(code, { window, document, location, localStorage: { getItem:k => storage.get(k), setItem:(k,v)=>storage.set(k,v) }, URL, URLSearchParams, Date, WeakSet, Set, Event });
  const click = (attrs = {}, href = '') => handlers.click({ target: { closest() { return { dataset: attrs, hasAttribute:n => n === 'data-cookie-settings' && attrs.settings || n === 'data-quiz-open' && attrs.quiz || n === 'data-cookie-notice' && attrs.notice, getAttribute:()=>href }; } } });
  const load = () => { if (scripts.length) scripts.at(-1).onload(); };
  return { calls, scripts, window, banner, handlers, click, load, storage };
}
function test(label, fn) { fn(); checks++; console.log('PASS', label); }
test('no consent: no requests, no goals, banner visible', () => {
  const x = setup(); x.window.aerotoneTrack('phone_click');
  assert.equal(x.scripts.length, 0); assert.equal(x.calls.length, 0); assert.equal(x.banner.hidden, false);
});
test('legacy OK does not grant analytics consent', () => { assert.equal(setup({legacy:true}).scripts.length, 0); });
test('empty counter and foreign host cannot start analytics', () => {
  for (const options of [{id:''}, {host:'anisimovkat-hub.github.io'}]) {
    const x=setup(options); x.click({cookie:'accepted'}); assert.equal(x.scripts.length,0); assert.equal(x.calls.length,0);
  }
});
test('explicit accept loads HTTPS script once and initializes after loading', () => {
  const x=setup(); x.click({cookie:'accepted'}); x.click({cookie:'accepted'});
  assert.equal(x.scripts.length,1); assert.equal(x.calls.length,0);
  assert.equal(x.scripts[0].src,'https://mc.yandex.ru/metrika/tag.js'); x.load();
  assert.deepEqual(x.calls.map(c=>c[1]),['init','hit']);
  assert.equal(x.calls[0][2].webvisor,false); assert.equal(x.calls[0][2].defer,true);
  assert.equal(x.calls[0][2].disableYtm,true);
});
test('decline before script load prevents delayed hits and goals', () => {
  const x=setup(); x.click({cookie:'accepted'}); x.click({cookie:'declined'}); x.load();
  x.window.aerotoneTrack('phone_click'); assert.equal(x.calls.length,0);
});
test('revocation destructs counter and prevents further goals', () => {
  const x=setup({saved:'accepted'}); x.load(); x.click({cookie:'declined'});
  const n=x.calls.length; x.window.aerotoneTrack('phone_click'); assert.equal(x.calls.length,n); assert.equal(x.calls.at(-1)[1],'destruct');
  assert.equal(setup({saved:'declined'}).scripts.length,0);
});
test('events before consent are discarded, not replayed', () => {
  const x=setup(); x.window.aerotoneTrack('quiz_complete'); x.click({cookie:'accepted'}); x.load();
  assert.equal(x.calls.filter(c=>c[1]==='reachGoal').length,0);
});
test('URL excludes private query and fragment, retains usable campaign fields', () => {
  const x=setup({saved:'accepted',search:'?email=private%40test.ru&utm_source=yandex&utm_content=private%40test.ru&utm_term=%2B79991234567&yclid=12345678901234567890'}); x.load();
  const url=new URL(x.calls[1][2]); assert.equal(url.searchParams.get('utm_source'),'yandex');
  assert.equal(url.searchParams.has('email'),false); assert.equal(url.searchParams.has('utm_content'),false); assert.equal(url.searchParams.has('utm_term'),false); assert.equal(url.hash,'');
  assert.equal(url.searchParams.get('yclid'),'12345678901234567890');
});
test('phone, email, demo CTA and quiz form are distinct goals', () => {
  const x=setup({saved:'accepted'}); x.load(); x.click({},'tel:+74954450077'); x.click({},'mailto:info@aerotone.ru'); x.click({},'#request'); x.click({quiz:true});
  assert.deepEqual(x.calls.filter(c=>c[1]==='reachGoal').map(c=>c[2]),['phone_click','email_click','demo_cta_click','quiz_form_open']);
});
test('referrer is nonempty and excludes previous-page path, credentials and query', () => {
  for (const referrer of ['', 'https://user:password@source.test/private/person?email=private%40test.ru']) {
    const x=setup({saved:'accepted',referrer}); x.load();
    const clean=x.calls[1][3].referer;
    assert.equal(clean,referrer ? 'https://source.test/' : 'https://b2b.aerotone.ru/');
    assert.equal(clean || referrer,clean);
  }
});
test('form start is one event and carries no entered values', () => {
  const x=setup({saved:'accepted'}); x.load(); const form={}; const field={name:'email',value:'private@test.ru',closest:()=>form};
  x.handlers.input({target:field}); x.handlers.input({target:field});
  const goals=x.calls.filter(c=>c[1]==='reachGoal'); assert.equal(goals.length,1); assert.equal(goals[0][2],'form_start'); assert.equal(goals[0].length,3);
});
test('confirmed lead event stays separate from CTA and form actions', () => {
  const x=setup({saved:'accepted'}); x.load(); x.click({},'#request');
  assert.equal(x.calls.some(c=>c[2]==='lead_submit_success'),false);
  x.window.aerotoneLeadConfirmed({goal:'invalid',formType:'main'});
  assert.equal(x.calls.some(c=>c[2]==='lead_submit_success'),false);
  x.window.aerotoneLeadConfirmed({goal:'lead_submit_success',formType:'quiz'});
  assert.deepEqual(x.calls.slice(-2).map(c=>c[2]),['lead_submit_success','lead_quiz_success']);
});
test('blocked script is retryable and does not emit fake events', () => {
  const x=setup({saved:'accepted'}); x.scripts[0].onerror(); x.window.aerotoneTrack('form_start'); assert.equal(x.calls.length,0);
  x.click({cookie:'accepted'}); assert.equal(x.scripts.length,2);
});
test('immediate mode starts before notice is acknowledged', () => {
  const x=setup({mode:'immediate'});
  assert.equal(x.scripts.length,1); assert.equal(x.banner.hidden,false);
  x.load(); assert.deepEqual(x.calls.map(c=>c[1]),['init','hit']);
  assert.equal(x.storage.has('aerotone-analytics-v1'),false);
});
test('notice dismissal neither starts another pageview nor invents consent', () => {
  const x=setup({mode:'immediate'}); x.load(); const count=x.calls.length;
  x.click({notice:true}); assert.equal(x.calls.length,count); assert.equal(x.banner.hidden,true);
  assert.equal(x.storage.get('aerotone-cookie-notice-v1'),'seen');
  assert.equal(x.storage.has('aerotone-analytics-v1'),false);
});
test('saved opt-out prevents requests even in immediate mode', () => {
  const x=setup({mode:'immediate',saved:'declined'});
  assert.equal(x.scripts.length,0); assert.equal(x.window.disableYaCounter12345678,true);
});
test('immediate mode opt-out and re-enable are independent of informational notice', () => {
  const x=setup({mode:'immediate'}); x.load(); x.click({cookie:'declined'});
  assert.equal(x.window.disableYaCounter12345678,true);
  const count=x.calls.length; x.window.aerotoneTrack('phone_click'); assert.equal(x.calls.length,count);
  x.click({cookie:'accepted'}); assert.equal(x.window.disableYaCounter12345678,false);
  assert.deepEqual(x.calls.slice(-2).map(c=>c[1]),['init','hit']);
});
console.log(`${checks} checks passed; no real analytics or CRM requests sent.`);
