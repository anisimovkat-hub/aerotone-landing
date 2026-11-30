(() => {
  const counterId = Number((window.AEROTONE_LEADS || {}).metrikaId);
  const consentKey = 'aerotone-analytics-v1';
  const deniedKey = consentKey + '-denied';
  const notice = document.querySelector('.cookie');
  const eligible = location.protocol === 'https:' && location.hostname === 'b2b.aerotone.ru' && counterId === 114786604;
  let consent = null;
  let started = false;
  let tag = null;
  try {
    consent = localStorage.getItem(consentKey);
    // Fail closed if a previously accepted choice cannot be updated/revoked.
    if (consent === 'accepted') localStorage.setItem(consentKey, consent);
  } catch (_) { consent = null; }
  try { if (sessionStorage.getItem(deniedKey) === 'yes') consent = 'declined'; } catch (_) { /* No session storage. */ }

  function start() {
    if (!eligible || consent !== 'accepted' || started) return;
    started = true;
    window.ym = window.ym || function () { (window.ym.a = window.ym.a || []).push(arguments); };
    window.ym.l = Date.now();
    if (!tag) {
      tag = document.createElement('script');
      tag.async = true;
      tag.src = 'https://mc.yandex.ru/metrika/tag.js?id=' + counterId;
      tag.onload = () => {
        if (consent !== 'accepted') window.ym(counterId, 'destruct');
      };
      document.head.appendChild(tag);
    }
    window.dispatchEvent(new Event('aerotone:analytics-ready'));
    window.ym(counterId, 'init', {
      webvisor: true, clickmap: true, trackLinks: true, accurateTrackBounce: true,
    });
  }

  window.aerotoneAnalyticsState = () => ({
    state: !eligible ? 'unavailable' : consent === 'declined' ? 'disabled' : consent === 'accepted' && started ? 'enabled' : 'unavailable',
    counterId: eligible ? String(counterId) : '',
  });

  // Only lead-form.js calls this after a confirmed, matching receiver response.
  // No contact details, request IDs, or arbitrary parameters are passed to Metrika.
  window.aerotoneLeadConfirmed = (event) => {
    if (consent === 'accepted' && started && event && event.goal === 'lead_submit_success') {
      window.ym(counterId, 'reachGoal', 'lead_submit_success');
    }
  };

  if (notice) {
    notice.hidden = consent === 'accepted' || consent === 'declined';
    notice.querySelectorAll('[data-analytics-choice]').forEach((button) => {
      button.addEventListener('click', () => {
        const wasStarted = started;
        consent = button.dataset.analyticsChoice;
        try {
          if (consent === 'declined') sessionStorage.setItem(deniedKey, 'yes');
          else sessionStorage.removeItem(deniedKey);
        } catch (_) { /* The local choice is still saved when possible. */ }
        try { localStorage.setItem(consentKey, consent); } catch (_) {
          try { localStorage.removeItem(consentKey); } catch (_) { /* Session-only choice. */ }
        }
        notice.hidden = true;
        if (consent === 'declined') window.dispatchEvent(new Event('aerotone:analytics-disabled'));
        if (consent === 'accepted') start();
        else if (wasStarted) {
          started = false;
          if (Array.isArray(window.ym.a)) {
            window.ym.a = window.ym.a.filter((call) => call[0] !== counterId);
          }
          window.ym(counterId, 'destruct');
        }
      });
    });
    document.querySelectorAll('[data-analytics-settings]').forEach((button) => {
      button.addEventListener('click', () => {
        notice.hidden = false;
        notice.querySelector('[data-analytics-choice]').focus();
      });
    });
  }
  // The old informational "Понятно" acknowledgment is deliberately ignored.
  start();
})();
