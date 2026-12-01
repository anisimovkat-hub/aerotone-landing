'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const handler = require('../api/lead.js');

const good = {
  request_id: 'fe0c6d70-91eb-4c2a-8521-bd1745395a87',
  form_type: 'main', consent: true, consent_version: '2026-11-30',
  email: 'qa@example.com', phone: '+79990000001', page: 'https://b2b.aerotone.ru/',
  website: '', name: 'Тест', company: 'Тестовая компания',
};
const request = (overrides = {}) => ({ method: 'POST',
  headers: { origin: 'https://b2b.aerotone.ru', 'content-type': 'application/json' },
  body: { ...good }, ...overrides });
function response() {
  return { code: 0, headers: {}, payload: null,
    setHeader(k, v) { this.headers[k] = v; },
    status(v) { this.code = v; return this; },
    json(v) { this.payload = v; return this; },
    end() { return this; } };
}
async function run(req) { const res = response(); await handler(req, res); return res; }

test('rejects other origins and does not contact sheet', async () => {
  let calls = 0; global.fetch = async () => { calls++; };
  const res = await run(request({ headers: { ...request().headers, origin: 'https://evil.example' } }));
  assert.equal(res.code, 403); assert.equal(calls, 0);
});
test('rejects missing consent, honeypot and malformed contact', async () => {
  for (const patch of [{ consent: false }, { website: 'spam' }, { phone: '123' }, { email: 'bad' }]) {
    const res = await run(request({ body: { ...good, ...patch } }));
    assert.equal(res.code, 400);
  }
});
test('confirms only a matching sheet receipt and hides the key', async () => {
  process.env.SHEET_WEBAPP_URL = 'https://script.google.com/macros/s/example/exec';
  process.env.SHEET_INGEST_KEY = 'server-only-test-key';
  let sent;
  global.fetch = async (_url, opts) => { sent = JSON.parse(opts.body); return {
    ok: true, json: async () => ({ ok: true, request_id: good.request_id }) }; };
  const res = await run(request());
  assert.equal(res.code, 200); assert.deepEqual(res.payload, { status: 'created', request_id: good.request_id });
  assert.equal(sent.key, 'server-only-test-key'); assert.equal(sent.crm_status, 'Тест');
  assert.ok(!JSON.stringify(res.payload).includes(sent.key));
});
test('does not mark success on sheet rejection, mismatch or timeout', async () => {
  for (const reply of [ { ok: false }, { ok: true, request_id: 'other' } ]) {
    global.fetch = async () => ({ ok: true, json: async () => reply });
    const res = await run(request()); assert.equal(res.code, 503); assert.equal(res.payload.status, 'pending');
  }
  global.fetch = async () => { throw new Error('timeout'); };
  const res = await run(request()); assert.equal(res.code, 503);
});
