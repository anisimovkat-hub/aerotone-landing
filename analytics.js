// Immediate mode is independent of notice dismissal; activate only with a confirmed legal basis.
(() => {
  'use strict';
  const id = String((window.AEROTONE_LEADS || {}).metrikaId || '');
  const allowedHost = location.hostname === 'b2b.aerotone.ru';
  const available = allowedHost && /^[1-9][0-9]{3,11}$/.test(id);
  const key = 'aerotone-analytics-v1';
  const noticeKey = 'aerotone-cookie-notice-v1';
  const immediate = (window.AEROTONE_LEADS || {}).metrikaMode === 'immediate';
  const banner = document.querySelector('.cookie');
  let enabled = false;
  let active = false;
  let ready = false;
  let choice = null;
  try { choice = localStorage.getItem(key); } catch (_) { /* Keep an in-memory choice. */ }

  const goals = new Set([
    'demo_cta_click', 'phone_click', 'email_click', 'form_start',
    'quiz_start', 'quiz_complete', 'quiz_form_open',
    'lead_submit_success', 'lead_main_success', 'lead_quiz_success',
  ]);

  function pageURL() {
    // Only campaign parameters are retained. Never send arbitrary query strings or fragments.
    const out = new URL(location.origin + location.pathname);
    const query = new URLSearchParams(location.search);
    for (const name of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'yclid']) {
      const value = query.get(name);
      if (name === 'yclid') {
        if (value && /^[0-9]{1,200}$/.test(value)) out.searchParams.set(name, value);
        continue;
      }
      if (!value || value.length > 200 || /@|%40|(?:\+?\d[\s()-]*){7,}/i.test(value)) continue;
      out.searchParams.set(name, value);
    }
    return out.href;
  }

  function start() {
    if (!available || !enabled || active) return;
    if (typeof window.ym !== 'function') {
      window.ym = function () { (window.ym.a = window.ym.a || []).push(arguments); };
      window.ym.l = Date.now();
    }
    if (!ready) {
      if (!document.querySelector('script[data-aerotone-metrika]')) {
        const script = document.createElement('script');
        script.async = true;
        script.src = 'https://mc.yandex.ru/metrika/tag.js';
        script.dataset.aerotoneMetrika = 'true';
        script.onload = () => { ready = true; start(); };
        script.onerror = () => script.remove();
        document.head.appendChild(script);
      }
      return;
    }
    window.ym(Number(id), 'init', {
      defer: true, clickmap: false, trackLinks: false, webvisor: false,
      accurateTrackBounce: true, trackHash: false, disableYtm: true,
    });
    // Explicit pageview prevents raw URL/referrer values being used for the initial hit.
    let referer = location.origin + '/';
    try {
      const source = new URL(document.referrer);
      if (source.protocol === 'https:' || source.protocol === 'http:') referer = source.origin + '/';
    } catch (_) { /* A nonempty safe fallback prevents the library from using the raw referrer. */ }
    window.ym(Number(id), 'hit', pageURL(), { referer, title: 'Аэротон — командировки для бизнеса' });
    active = true;
    window.dispatchEvent(new Event('aerotone:analytics-ready'));
  }

  function choose(value) {
    enabled = value === 'accepted';
    try { localStorage.setItem(key, value); } catch (_) { /* Choice still applies for this page. */ }
    if (available) window['disableYaCounter' + id] = !enabled;
    if (enabled) start();
    else {
      if (active && typeof window.ym === 'function') window.ym(Number(id), 'destruct');
      active = false;
      window.dispatchEvent(new Event('aerotone:analytics-disabled'));
      // Shared parent-domain cookies may belong to the main site; do not delete them.
    }
    if (banner) banner.hidden = true;
  }

  window.aerotoneTrack = function (name) {
    if (!active || !enabled || !goals.has(name) || typeof window.ym !== 'function') return;
    // No field values, quiz answers, request IDs or contact details are attached.
    window.ym(Number(id), 'reachGoal', name);
  };
  window.aerotoneAnalyticsState = function () {
    return { state: !available ? 'unavailable' : !enabled ? 'disabled' : active ? 'enabled' : 'unavailable',
      counterId: available ? id : '' };
  };
  window.aerotoneLeadConfirmed = function (event) {
    if (!event || event.goal !== 'lead_submit_success') return;
    window.aerotoneTrack('lead_submit_success');
    if (event.formType === 'main') window.aerotoneTrack('lead_main_success');
    if (event.formType === 'quiz') window.aerotoneTrack('lead_quiz_success');
  };

  const startedForms = new WeakSet();
  document.addEventListener('input', (event) => {
    const field = event.target;
    const form = field.closest('[data-lead-form]');
    if (!form || !['name', 'company', 'phone', 'email'].includes(field.name) || !field.value.trim()) return;
    if (active && !startedForms.has(form)) {
      startedForms.add(form);
      window.aerotoneTrack('form_start');
    }
  });

  document.addEventListener('click', (event) => {
    const control = event.target.closest('[data-cookie], [data-cookie-settings], [data-cookie-notice], a[href], [data-quiz-open]');
    if (!control) return;
    if (control.hasAttribute('data-cookie-settings')) {
      if (banner) {
        banner.hidden = false;
        banner.querySelector('[data-analytics-options]').hidden = false;
        banner.querySelector('[data-cookie="declined"]').focus();
      }
      return;
    }
    if (control.hasAttribute('data-cookie-notice')) {
      try { localStorage.setItem(noticeKey, 'seen'); } catch (_) { /* Informational acknowledgment only. */ }
      if (banner) {
        banner.hidden = true;
        banner.querySelector('[data-analytics-options]').hidden = true;
      }
      return;
    }
    if (control.dataset.cookie) { choose(control.dataset.cookie); return; }
    if (control.hasAttribute('data-quiz-open')) { window.aerotoneTrack('quiz_form_open'); return; }
    const href = control.getAttribute('href') || '';
    if (href.startsWith('tel:')) window.aerotoneTrack('phone_click');
    else if (href.startsWith('mailto:')) window.aerotoneTrack('email_click');
    else if (href === '#request') window.aerotoneTrack('demo_cta_click');
  });

  // No positive consent is invented or saved by immediate mode.
  enabled = choice === 'accepted' || (immediate && choice !== 'declined');
  if (available) window['disableYaCounter' + id] = !enabled;
  if (enabled) start();
  let noticeSeen = false;
  try { noticeSeen = localStorage.getItem(noticeKey) === 'seen'; } catch (_) { /* Show notice. */ }
  if (banner) banner.hidden = noticeSeen;
})();
