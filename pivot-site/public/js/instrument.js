/* Sofrito application-funnel instrumentation — Umami custom events (v2).
 *
 * Boundary enforcement: every event passes through sanitize() before it can
 * be sent. Only allowlisted event names, keys, and value categories survive;
 * anything else — unknown events, extra keys, free-text or PII-like values,
 * wrong value types — is dropped at this boundary, never sent.
 *
 * Fail-silent: track() never throws. Analytics failure cannot interrupt the
 * application.
 *
 * Test detection: the query string and web storage are checked in separate
 * guards, so a storage failure (blocked/throwing localStorage) can neither
 * break detection from the URL nor break live tracking.
 * NOTE: test mode suppresses these CUSTOM events only. It does not suppress
 * Umami's default pageview tracking, and it does not classify backend
 * records — server-side TEST classification remains the control for any
 * record a submission creates. */
(function () {
  'use strict';

  var SCHEMA = {
    quiz_started: {},
    quiz_completed: {},
    quiz_lead_accepted: {},
    offer_view: {},
    application_section_view: {},
    application_cta_click: { location: ['nav', 'page', 'footer', 'sticky', 'apply_section'] },
    application_form_focus: {},
    application_form_interaction: {},
    application_error: { code: ['missing_showcase', 'turnstile_unavailable', 'http_4xx', 'http_5xx', 'network', 'client_processing'] },
    application_success: { duplicate: 'boolean' }
  };

  function sanitize(name, data) {
    if (!Object.prototype.hasOwnProperty.call(SCHEMA, name)) return null;
    var rules = SCHEMA[name], out = {};
    if (data && typeof data === 'object') {
      Object.keys(rules).forEach(function (key) {
        var rule = rules[key], value = data[key];
        if (rule === 'boolean') {
          if (typeof value === 'boolean') out[key] = value;
        } else if (Array.isArray(rule)) {
          if (typeof value === 'string' && rule.indexOf(value) !== -1) out[key] = value;
        }
      });
    }
    return out;
  }

  var testByQuery = false, testByStorage = false;
  try { testByQuery = new URLSearchParams(window.location.search).get('test') === '1'; } catch (e) { /* query unreadable: not test mode by URL */ }
  try { testByStorage = window.localStorage.getItem('sofrito_test') === '1'; } catch (e) { /* storage unavailable: not test mode by storage */ }
  var TEST = testByQuery || testByStorage;
  window.sofritoTestMode = TEST;
  if (TEST) { window.__sofritoEvents = []; window.__sofritoDropped = []; }

  function track(name, data) {
    try {
      var clean = sanitize(name, data);
      if (clean === null) {
        if (TEST) window.__sofritoDropped.push({ name: name, data: data || {} });
        return;
      }
      if (TEST) { window.__sofritoEvents.push({ name: name, data: clean }); return; }
      if (window.umami && typeof window.umami.track === 'function') {
        window.umami.track(name, clean);
      }
    } catch (e) { /* instrumentation never breaks the page */ }
  }
  window.sofritoTrack = track;

  /* Visibility rule (applies to both view events): an element counts as
     viewed the first time at least 50% of it is inside the viewport
     (IntersectionObserver, threshold 0.5). Fires once per page load, then
     the observer disconnects. Targets are small elements chosen so 50% is
     reachable on any screen — never a whole tall section. */
  function watchView(el, eventName) {
    if (!el || !('IntersectionObserver' in window)) return;
    var seen = false;
    var io = new IntersectionObserver(function (entries) {
      for (var i = 0; i < entries.length; i++) {
        if (!seen && entries[i].isIntersecting && entries[i].intersectionRatio >= 0.5) {
          seen = true;
          track(eventName, {});
          io.disconnect();
          break;
        }
      }
    }, { threshold: [0.5] });
    io.observe(el);
  }

  function ctaLocation(a) {
    if (a.closest('#sticky-apply')) return 'sticky';
    if (a.closest('footer')) return 'footer';
    if (a.closest('header, nav')) return 'nav';
    if (a.closest('#apply')) return 'apply_section';
    return 'page';
  }

  function init() {
    var anchors = document.querySelectorAll('a[href="#apply"]');
    anchors.forEach(function (a) {
      a.addEventListener('click', function () {
        track('application_cta_click', { location: ctaLocation(a) });
      }, { passive: true });
    });

    /* The offer itself — spots, package, $997 — is stated in the hero
       paragraph directly under the headline. That paragraph is the target. */
    watchView(document.querySelector('#hero h1 + p'), 'offer_view');

    /* The application section is ~2 screens tall; its heading is the
       section's entry point and is the observed target. */
    watchView(document.querySelector('#apply h2'), 'application_section_view');

    var form = document.getElementById('lead-form');
    if (form) {
      var focused = false, interacted = false;
      form.addEventListener('focusin', function () {
        if (!focused) { focused = true; track('application_form_focus', {}); }
      });
      /* Meaningful interaction = the visitor actually changes a field.
         An 'input' event fires only on a real edit (typing, selecting,
         clearing) — never on focus or tabbing through. */
      form.addEventListener('input', function () {
        if (!interacted) { interacted = true; track('application_form_interaction', {}); }
      });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else { init(); }
})();
