'use strict';

const ALLOWED_ORIGIN = 'https://b2b.aerotone.ru';
const SERVICE_PATHS = ['/', '/index.html', '/авиабилеты/', '/отели/', '/визы/',
  '/авиабилеты/index.html', '/отели/index.html', '/визы/index.html'];
function allowedPage(value) {
  if (typeof value !== 'string') return false;
  try {
    const url = new URL(value);
    return url.origin === ALLOWED_ORIGIN && !url.username && !url.password &&
      !url.search && !url.hash && SERVICE_PATHS.includes(decodeURIComponent(url.pathname));
  } catch (_) { return false; }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]+\.[A-Za-z]{2,63}$/;

module.exports = async function lead(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Vary', 'Origin');
  const origin = req.headers.origin;
  if (origin !== ALLOWED_ORIGIN) return res.status(403).json({ status: 'rejected' });
  res.setHeader('Access-Control-Allow-Origin', ALLOWED_ORIGIN);
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ status: 'rejected' });
  if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) {
    return res.status(415).json({ status: 'rejected' });
  }

  const data = req.body;
  if (!data || typeof data !== 'object' || Array.isArray(data) ||
      Buffer.byteLength(JSON.stringify(data), 'utf8') > 12000 ||
      !UUID_RE.test(data.request_id || '') ||
      !['main', 'quiz'].includes(data.form_type) ||
      data.consent !== true || data.website ||
      !EMAIL_RE.test(data.email || '') ||
      typeof data.phone !== 'string' || !/^\+[1-9]\d{7,14}$/.test(data.phone) ||
      !allowedPage(data.page) ||
      typeof data.consent_version !== 'string') {
    return res.status(400).json({ status: 'rejected' });
  }

  const upstream = process.env.SHEET_WEBAPP_URL;
  const key = process.env.SHEET_INGEST_KEY;
  if (!upstream || !/^https:\/\/script\.google\.com\/macros\/s\/[^/]+\/exec$/.test(upstream) || !key) {
    return res.status(503).json({ status: 'pending' });
  }

  try {
    if (process.env.AMO_ENABLED === 'true') {
      const crm = require('../server/amo.cjs');
      const accepted = await crm.deliver(crm.prepare(data));
      return accepted
        ? res.status(200).json({ status: 'created', request_id: data.request_id })
        : res.status(503).json({ status: 'pending' });
    }
    const response = await fetch(upstream, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ ...data, key,
        crm_status: data.email.toLowerCase().endsWith('@example.com') ? 'Тест' : 'Только таблица' }),
      redirect: 'follow',
      signal: AbortSignal.timeout(12000),
    });
    if (!response.ok) throw new Error('Upstream HTTP failure');
    const result = await response.json();
    if (result.ok !== true || result.request_id !== data.request_id) {
      throw new Error('Upstream did not confirm the request');
    }
    return res.status(200).json({ status: 'created', request_id: data.request_id });
  } catch (_) {
    // A retry with the same request_id is safe: the sheet sink deduplicates it.
    return res.status(503).json({ status: 'pending' });
  }
};
