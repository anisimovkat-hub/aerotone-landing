(() => {
  const counterId = Number((window.AEROTONE_LEADS || {}).metrikaId);
  const choiceKey = 'aerotone-analytics-v1';
  const deniedKey = choiceKey + '-denied';
  const eligible = location.protocol === 'https:' && location.hostname === 'b2b.aerotone.ru' && counterId === 114786604;
  const controls = document.querySelectorAll('[data-analytics-toggle]');
  let disabled = false;
  let started = false;
  let tag = null;
  try { disabled = localStorage.getItem(choiceKey) === 'declined'; } catch (_) { /* Storage is optional. */ }
  try { if (sessionStorage.getItem(deniedKey) === 'yes') disabled = true; } catch (_) { /* Storage is optional. */ }

  function refreshControls() {
    controls.forEach((button) => {
      button.hidden = !eligible;
      button.textContent = disabled ? 'Включить аналитику' : 'Отключить аналитику';
      button.setAttribute('aria-pressed', String(!disabled));
    });
  }

  function start() {
    if (!eligible || disabled || started) return;
    started = true;
    window.ym = window.ym || function () { (window.ym.a = window.ym.a || []).push(arguments); };
    window.ym.l = Date.now();
    if (!tag) {
      tag = document.createElement('script');
      tag.async = true;
      tag.src = 'https://mc.yandex.ru/metrika/tag.js?id=' + counterId;
      tag.onload = () => { if (disabled) window.ym(counterId, 'destruct'); };
      document.head.appendChild(tag);
    }
    window.ym(counterId, 'init', {
      webvisor: true, clickmap: true, trackLinks: true, accurateTrackBounce: true,
    });
    window.dispatchEvent(new Event('aerotone:analytics-ready'));
  }

  window.aerotoneAnalyticsState = () => ({
    state: !eligible ? 'unavailable' : disabled ? 'disabled' : started ? 'enabled' : 'unavailable',
    counterId: eligible ? String(counterId) : '',
  });

  // This callback is called only after a confirmed, matching receiver response.
  // Never forward contact details or arbitrary form parameters to Metrika.
  window.aerotoneLeadConfirmed = (event) => {
    if (!disabled && started && event && event.goal === 'lead_submit_success') {
      window.ym(counterId, 'reachGoal', 'lead_submit_success');
    }
  };

  controls.forEach((button) => button.addEventListener('click', () => {
    disabled = !disabled;
    try {
      if (disabled) sessionStorage.setItem(deniedKey, 'yes');
      else sessionStorage.removeItem(deniedKey);
    } catch (_) { /* Keep the current page choice if storage is unavailable. */ }
    try {
      if (disabled) localStorage.setItem(choiceKey, 'declined');
      else localStorage.removeItem(choiceKey);
    } catch (_) { /* Do not label the automatic launch as consent. */ }
    if (disabled) {
      const wasStarted = started;
      started = false;
      if (Array.isArray(window.ym?.a)) window.ym.a = window.ym.a.filter((call) => call[0] !== counterId);
      if (wasStarted) window.ym(counterId, 'destruct');
      window.dispatchEvent(new Event('aerotone:analytics-disabled'));
    } else start();
    refreshControls();
  }));

  refreshControls();
  // Launch immediately; a previously recorded refusal remains in force.
  start();
})();
