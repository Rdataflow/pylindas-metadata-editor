/*
 * Metablix – requests to other services.
 *
 * Every request the page makes to another site goes through Net.fetch, so the privacy rule (CONTRIBUTING.md,
 * "Third-party services") is kept in one place:
 * - services of the Swiss federal administration (admin.ch and its subdomains) are used without a question;
 * - any other service needs the user's consent, asked once per user (per browser) and kept in localStorage
 *   (fallback: sessionStorage, then memory) until the user changes it in the privacy notice. Without consent no
 *   request is made.
 * Addresses on the user's own computer (localhost, 127.x.x.x, [::1]) need no question either: nothing leaves the device.
 * Every service also has to be listed in Net.SERVICES, which the privacy notice (footer link) shows.
 */
(function () {
  "use strict";
  const KEY = "metablix.consent.";
  // shown in the privacy notice; the texts are in js/i18n.js (privacy_<id>_*)
  // policy: the provider's own privacy statement, linked from the privacy notice and PRIVACY.md
  const ADMIN_POLICY = "https://www.admin.ch/gov/de/start/rechtliches.html";
  const GITHUB_POLICY = "https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement";
  const SERVICES = [
    { id: "pages", hosts: ["github.io"], federal: false, hosting: true, policy: GITHUB_POLICY },
    { id: "lindas", hosts: ["ld.admin.ch", "int.ld.admin.ch", "test.ld.admin.ch"], federal: true, policy: ADMIN_POLICY },
    { id: "github", hosts: ["github.com"], federal: false, linkOnly: true, policy: GITHUB_POLICY },
  ];
  const isFederal = (host) => host === "admin.ch" || host.endsWith(".admin.ch");
  const isLocal = (host) => host === "localhost" || host.endsWith(".localhost") || /^127\.\d+\.\d+\.\d+$/.test(host) || host === "[::1]";
  const serviceFor = (host) => SERVICES.find((s) => s.hosts.some((h) => host === h || host.endsWith("." + h)))
    || { id: host, hosts: [host], federal: isFederal(host) };
  // consent per user: kept in this browser (localStorage) until changed; sessionStorage or memory if blocked
  const memory = {};
  function stores() {
    const out = [];
    for (const name of ["localStorage", "sessionStorage"]) { try { const st = window[name]; st.getItem(KEY); out.push(st); } catch (e) { /* blocked */ } }
    return out;
  }
  function consentInfo(id) {
    for (const st of stores()) {
      const raw = st.getItem(KEY + id);
      if (raw == null) continue;
      try { const v = JSON.parse(raw); if (v && (v.answer === "yes" || v.answer === "no")) return v; } catch (e) { /* old value */ }
      if (raw === "yes" || raw === "no") return { answer: raw, at: null };
    }
    return memory[id] || null;
  }
  const consentOf = (id) => (consentInfo(id) || {}).answer || null;
  function setConsent(id, answer) {
    if (answer == null) {
      delete memory[id];
      for (const st of stores()) st.removeItem(KEY + id);
      return;
    }
    const v = { answer, at: new Date().toISOString() };
    memory[id] = v;
    const st = stores()[0];
    try { if (st) st.setItem(KEY + id, JSON.stringify(v)); } catch (e) { /* full: kept in memory for this page */ }
  }
  let askConsent = null;                         // async (service) => true|false, set by the app
  const asking = {};                             // one question per service at a time
  async function ensureConsent(service) {
    const known = consentOf(service.id);
    if (known === "yes") return true;
    if (known === "no") return false;
    if (!askConsent) return false;
    asking[service.id] = asking[service.id] || Promise.resolve(askConsent(service)).finally(() => { delete asking[service.id]; });
    const ok = !!(await asking[service.id]);
    setConsent(service.id, ok ? "yes" : "no");
    return ok;
  }
  async function netFetch(url, opts) {
    const u = new URL(url, location.href);
    if (u.origin !== location.origin && !isFederal(u.hostname) && !isLocal(u.hostname)) {
      const service = serviceFor(u.hostname);
      if (!(await ensureConsent(service))) {
        const err = new Error("No consent for " + service.id + " in this browser");
        err.noConsent = true;
        throw err;
      }
    }
    return fetch(url, opts);
  }
  window.Net = {
    SERVICES, isFederal, isLocal, serviceFor, fetch: netFetch, consentOf, consentInfo,
    setConsentHandler: (fn) => { askConsent = fn; },
    resetConsents: () => {
      for (const k of Object.keys(memory)) delete memory[k];
      for (const st of stores()) for (const k of Object.keys(st)) if (k.startsWith(KEY)) st.removeItem(k);
    },
  };
})();
