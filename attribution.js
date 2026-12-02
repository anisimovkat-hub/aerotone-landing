// Bounded attribution collection. Missing/blocked analytics never prevents a lead.
(() => {
  'use strict';
  const keys = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'utm_id',
    'yclid', 'campaign_id', 'ad_id', 'phrase_id', 'device_type', 'region_id'];
  const numeric = new Set(['yclid', 'campaign_id', 'ad_id', 'phrase_id', 'region_id']);
  const storageKey = 'aerotone-attribution-v1';
  function cleanParams(input) {
    const result = {};
    for (const key of keys) {
      const value = input[key];
      if (typeof value !== 'string' || !value || value.length > 200) continue;
      if (numeric.has(key)) {
        if (/^[0-9]{1,200}$/.test(value)) result[key] = value;
      } else if (!/[@\x00-\x1f]|%40|(?:\+?\d[\s()-]*){7,}/i.test(value)) result[key] = value;
    }
    return result;
  }
  function referrer() {
    try { const u = new URL(document.referrer); return /^https?:$/.test(u.protocol) ? u.origin : ''; }
    catch (_) { return ''; }
  }
  const current = {
    at: Math.floor(Date.now() / 1000), page: location.origin + location.pathname,
    referrer: referrer(), params: cleanParams(Object.fromEntries(new URLSearchParams(location.search))),
  };
  let memory = { first_touch: current, last_touch: current };

  function state() {
    try {
      return typeof window.aerotoneAnalyticsState === 'function'
        ? window.aerotoneAnalyticsState() : { state: 'unavailable', counterId: '' };
    } catch (_) { return { state: 'unavailable', counterId: '' }; }
  }
  function safeTouch(value) {
    if (!value || !Number.isInteger(value.at) || value.page !== current.page) return null;
    const now = Math.floor(Date.now() / 1000);
    if (value.at < now - 31 * 86400 || value.at > now + 300) return null;
    let origin = '';
    try { const u = new URL(value.referrer); if (/^https?:$/.test(u.protocol)) origin = u.origin; } catch (_) { /* No referrer. */ }
    return { at: value.at, page: current.page, referrer: origin, params: cleanParams(value.params || {}) };
  }
  function touches() {
    if (state().state !== 'enabled') {
      try { sessionStorage.removeItem(storageKey); } catch (_) { /* Optional storage. */ }
      return {};
    }
    try {
      const saved = JSON.parse(sessionStorage.getItem(storageKey) || 'null');
      if (saved) {
        const first = safeTouch(saved.first_touch), last = safeTouch(saved.last_touch);
        if (first && last) memory = { first_touch: first, last_touch: last };
      }
    } catch (_) { /* Corrupt/unavailable storage must not break the form. */ }
    const campaign = Object.keys(current.params).length > 0;
    const external = current.referrer && current.referrer !== location.origin;
    if (campaign || external) memory.last_touch = current;
    try { sessionStorage.setItem(storageKey, JSON.stringify(memory)); } catch (_) { /* In-memory fallback. */ }
    return memory;
  }
  // Store only after analytics is actually active; no cookie scraping is used.
  window.addEventListener('aerotone:analytics-ready', touches);
  window.addEventListener('aerotone:analytics-disabled', () => {
    try { sessionStorage.removeItem(storageKey); } catch (_) { /* No storage. */ }
    memory = { first_touch: current, last_touch: current };
  });

  window.aerotoneGetLeadContext = async function () {
    const initial = state();
    let clientId = '';
    if (initial.state === 'enabled' && /^[1-9][0-9]{3,11}$/.test(initial.counterId) && typeof window.ym === 'function') {
      clientId = await new Promise((resolve) => {
        let done = false;
        const finish = (value = '') => {
          if (done) return;
          done = true; clearTimeout(timer);
          resolve(typeof value === 'string' && /^[0-9]{1,30}$/.test(value) ? value : '');
        };
        const timer = setTimeout(finish, 700);
        try { window.ym(Number(initial.counterId), 'getClientID', finish); } catch (_) { finish(); }
      });
    }
    const now = state();
    const active = now.state === 'enabled' && now.counterId === initial.counterId;
    return {
      attribution: { ...current.params },
      tracking: {
        state: active ? 'enabled' : now.state === 'disabled' ? 'disabled' : 'unavailable',
        counter_id: active ? String(now.counterId) : '', client_id: active ? clientId : '',
        ...(active ? touches() : {}),
      },
    };
  };
  if (state().state === 'enabled') touches();
})();
