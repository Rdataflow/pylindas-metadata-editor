/*
 * pylindas cube description editor
 * Plain JavaScript, no build step. Depends on: js-yaml (window.jsyaml),
 * Ajv 2020 (window.ajv2020), js/schema.js, js/i18n.js, js/example.js.
 */
(function () {
  "use strict";

  /* =========================================================== constants */
  const LANGS = ["de", "fr", "it", "en", "rm"];
  const EXTRA_LANGS = ["la"];                       // allowed by pylindas, not offered in the UI
  const SCHEMA = window.CUBE_SCHEMA;
  const SCHEMA_VERSION = "pylindas 1.2.3";
  // js/version.js; the deploy workflow fills in commit, repository and build date
  const EDITOR = Object.assign({ version: "0.0.0", commit: null, repository: null, built: null }, window.EDITOR_VERSION || {});
  const DEFS = SCHEMA.$defs;
  const RELATION_TYPES = ["Standard Error", "Upper uncertainty", "Lower uncertainty"];
  const TIME_UNITS = ["year", "month", "week", "day", "hour", "minute", "second"];
  const LINK_WARN_LEN = 2000;

  const UNIT_SUGGESTIONS = ["NUM", "PERCENT", "UNITLESS", "PPM", "GM", "KiloGM", "TONNE", "KiloTONNE", "MegaTONNE",
    "M", "KiloM", "M2", "HA", "KiloM2", "M3", "L", "DEG_C", "KiloW", "MegaW", "KiloW-HR", "MegaW-HR", "GigaW-HR",
    "TeraW-HR", "MicroGM-PER-M3", "MilliGM-PER-L", "YR", "DAY", "HR"];
  const THEME_BASE = "http://publications.europe.eu/resource/authority/data-theme/";
  const THEME_SUGGESTIONS = [["AGRI", "Agriculture, fisheries, forestry and food"], ["ECON", "Economy and finance"],
    ["EDUC", "Education, culture and sport"], ["ENER", "Energy"], ["ENVI", "Environment"],
    ["GOVE", "Government and public sector"], ["HEAL", "Health"], ["INTR", "International issues"],
    ["JUST", "Justice, legal system and public safety"], ["REGI", "Regions and cities"],
    ["SOCI", "Population and society"], ["TECH", "Science and technology"], ["TRAN", "Transport"]];

  /* Form definition. Enum values are read from the pylindas schema so they stay in sync. */
  const SECTIONS = [
    { id: "general", fields: [
      { key: "Name", type: "ml", req: true },
      { key: "Description", type: "ml", req: true, multiline: true },
      { key: "Identifier", type: "text", req: true, check: "nospace" },
      { key: "Version", type: "version", req: true },
      { key: "Work Status", type: "enum", values: SCHEMA.properties["Work Status"].enum, group: "Work Status" },
      { key: "Accrual Periodicity", type: "enum", values: SCHEMA.properties["Accrual Periodicity"].enum, group: "Accrual Periodicity" },
      { key: "Date Created", type: "date", check: "dateCreated" },
      { key: "Date Published", type: "date" }
    ] },
    { id: "orgs", fields: [
      { key: "Publisher", type: "orgs", req: true },
      { key: "Creator", type: "orgs", req: true },
      { key: "Contributor", type: "orgs", req: true },
      { key: "Contact Point", type: "group", req: true, fields: [
        { key: "Name", type: "text" },
        { key: "E-Mail", type: "email" },
        { key: "IRI", type: "url" }
      ] }
    ] },
    { id: "publication", fields: [
      { key: "Base-URI", type: "url", req: true },
      { key: "Namespace", type: "text", check: "nospace" },
      { key: "Themes", type: "themes" },
      { key: "Visualize", type: "bool" },
      { key: "Opendataswiss", type: "bool" }
    ] },
    { id: "dimensions", special: "dimensions" },
    { id: "advanced", expertOnly: true, fields: [
      { key: "Concepts", type: "raw", expert: true }
    ] }
  ];
  const DIM_FIELDS = [
    { key: "name", type: "ml", req: true },
    { key: "description", type: "ml", req: true, multiline: true },
    { key: "dimension-type", type: "enum", req: true, values: DEFS.dimension.properties["dimension-type"].enum, group: "dimension-type" },
    { key: "scale-type", type: "enum", req: true, values: DEFS.dimension.properties["scale-type"].enum, group: "scale-type" },
    { key: "path", type: "text", req: true, check: "nospace" },
    { key: "datatype", type: "enum", values: DEFS.datatype.enum },
    { key: "unit", type: "unit" },
    { key: "relates-to", type: "relates", showIf: (d) => RELATION_TYPES.includes(d["dimension-type"]) },
    { key: "data-kind", type: "datakind" }
  ];
  const DIM_RAW_FIELDS = [
    { key: "mapping", type: "raw", expert: true },
    { key: "annotation", type: "raw", expert: true },
    { key: "hierarchy", type: "raw", expert: true }
  ];
  // The contributor is asked for every language (multilingual) field of the pylindas schema and nothing else:
  // cube name and description, every column's name and description, and the name of every annotation.
  // The "*" rules also cover columns and annotations added later (by hand, by import or from a shape).
  const DEFAULT_HIGHLIGHT = ["/Name", "/Description", "/dimensions/*/name", "/dimensions/*/description",
    "/dimensions/*/annotation/*/name"];
  function ensureLanguageAsks() { for (const p of DEFAULT_HIGHLIGHT) setPattern(p, true); }
  const BULK_DIM_KEYS = ["name", "description", "dimension-type", "scale-type", "path", "datatype", "unit", "data-kind"];

  /* =========================================================== state */
  const S = {
    data: {},
    ui: defaultUi(),
    mode: "expert",           // "expert" | "contrib"
    returned: false,
    uiLang: "de",
    showProblems: false,
    issues: [],
    dirty: false,             // user changed something since the last load
    welcome: false            // show the "how it works" card
  };
  const rawText = {};         // path -> text typed in raw YAML boxes
  const rawErr = {};          // path -> YAML parse error
  let askedUnits = [];        // fields rendered in "Your part" (for progress)

  function defaultUi() {
    return {
      title: "", message: "", returnEmail: "",
      langs: { de: "required", fr: "required", it: "required", en: "required", rm: "optional" },
      othersEditable: false, lang: "de", highlight: DEFAULT_HIGHLIGHT.slice(), notes: {}
    };
  }

  /* =========================================================== i18n */
  function t(key, vars) {
    const d = I18N[S.uiLang] || I18N.en;
    let s = (d.ui && d.ui[key]) ?? I18N.en.ui[key] ?? key;
    if (vars) for (const k in vars) s = s.split("{" + k + "}").join(vars[k]);
    return s;
  }
  function fLabel(id) { const d = I18N[S.uiLang]; return ((d.f && d.f[id]) || I18N.en.f[id] || [id])[0]; }
  function fHelp(id) { const d = I18N[S.uiLang]; return ((d.f && d.f[id]) || I18N.en.f[id] || ["", ""])[1] || ""; }
  function eLabel(group, v) {
    if (!group) return v;
    const d = I18N[S.uiLang];
    return (d.e && d.e[group] && d.e[group][v]) || (I18N.en.e[group] && I18N.en.e[group][v]) || v;
  }

  /* =========================================================== JSON pointer helpers */
  const esc = (s) => String(s).replace(/~/g, "~0").replace(/\//g, "~1");
  const unesc = (s) => s.replace(/~1/g, "/").replace(/~0/g, "~");
  const ptr = (segs) => "/" + segs.map(esc).join("/");
  const segsOf = (p) => (p === "" || p === "/" ? [] : p.slice(1).split("/").map(unesc));

  function getIn(obj, segs) {
    let o = obj;
    for (const s of segs) { if (o == null || typeof o !== "object") return undefined; o = o[s]; }
    return o;
  }
  function setIn(obj, segs, val) {
    let o = obj;
    for (let i = 0; i < segs.length - 1; i++) {
      const s = segs[i];
      if (o[s] == null || typeof o[s] !== "object") o[s] = /^\d+$/.test(segs[i + 1]) ? [] : {};
      o = o[s];
    }
    const last = segs[segs.length - 1];
    if (val === undefined || val === "") { if (Array.isArray(o)) o[last] = undefined; else delete o[last]; }
    else o[last] = val;
  }

  /* =========================================================== highlight ("ask") logic */
  function patMatches(pat, path) {
    const a = segsOf(pat), b = segsOf(path);
    if (a.length > b.length) return false;
    for (let i = 0; i < a.length; i++) if (a[i] !== "*" && a[i] !== b[i]) return false;
    return true;
  }
  const isAsked = (path) => S.ui.highlight.some((p) => patMatches(p, path));
  const askedExact = (path) => S.ui.highlight.includes(path);
  const canEdit = (path) => S.mode === "expert" || isAsked(path) || S.ui.othersEditable;
  function toggleAsk(path) {
    const i = S.ui.highlight.indexOf(path);
    if (i >= 0) { S.ui.highlight.splice(i, 1); delete S.ui.notes[path]; }
    else S.ui.highlight.push(path);
    changed(true);
  }
  function setPattern(pat, on) {
    const i = S.ui.highlight.indexOf(pat);
    if (on && i < 0) S.ui.highlight.push(pat);
    if (!on && i >= 0) S.ui.highlight.splice(i, 1);
  }

  /* =========================================================== DOM helper */
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    if (attrs) for (const k in attrs) {
      const v = attrs[k];
      if (v == null || v === false) continue;
      if (k === "class") el.className = v;
      else if (k === "html") el.innerHTML = v;
      else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
      else if (k === "value") el.value = v;
      else if (k === "checked") el.checked = !!v;
      else el.setAttribute(k, v === true ? "" : v);
    }
    for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(kid));
    return el;
  }
  const $ = (sel, root) => (root || document).querySelector(sel);

  /* =========================================================== export / import */
  function prune(v) {
    if (v === null || v === undefined) return undefined;
    if (typeof v === "string") return v.trim() === "" ? undefined : v;
    if (Array.isArray(v)) { const a = v.map(prune).filter((x) => x !== undefined); return a.length ? a : undefined; }
    if (typeof v === "object") {
      const o = {};
      for (const k of Object.keys(v)) { const p = prune(v[k]); if (p !== undefined) o[k] = p; }
      return Object.keys(o).length ? o : undefined;
    }
    return v;
  }
  function ordered(obj, order) {
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) return obj;
    const out = {};
    for (const k of order) if (k in obj) out[k] = obj[k];
    for (const k of Object.keys(obj)) if (!(k in out)) out[k] = obj[k];
    return out;
  }
  const ML_ORDER = LANGS.concat(EXTRA_LANGS);
  function exportData() {
    const d = prune(JSON.parse(JSON.stringify(S.data))) || {};
    const out = ordered(d, Object.keys(SCHEMA.properties).filter((k) => k !== "$schema"));
    for (const k of ["Name", "Description"]) if (out[k]) out[k] = ordered(out[k], ML_ORDER);
    if (out["Contact Point"]) out["Contact Point"] = ordered(out["Contact Point"], Object.keys(DEFS.contactPoint.properties));
    for (const k of ["Publisher", "Creator", "Contributor"]) if (Array.isArray(out[k])) out[k] = out[k].map((o) => ordered(o, ["IRI", "Name"]));
    if (out.dimensions && typeof out.dimensions === "object") {
      for (const dk of Object.keys(out.dimensions)) {
        let dim = ordered(out.dimensions[dk], Object.keys(DEFS.dimension.properties));
        if (dim && dim.name) dim.name = ordered(dim.name, ML_ORDER);
        if (dim && dim.description) dim.description = ordered(dim.description, ML_ORDER);
        out.dimensions[dk] = dim;
      }
    }
    return out;
  }
  function toYaml() {
    const base = location.href.split("#")[0].replace(/index\.html$/, "");
    const head = "# yaml-language-server: $schema=" + base + "schema/cube_description.schema.json\n" +
      "# pylindas cube description – created with the cube description editor\n";
    return head + jsyaml.dump(exportData(), { lineWidth: -1, noRefs: true, quotingType: '"' });
  }
  function normalizeImported(d) {
    if (!d || typeof d !== "object" || Array.isArray(d)) throw new Error("not a YAML mapping");
    const lowerMl = (o) => {
      if (!o || typeof o !== "object") return o;
      const r = {};
      for (const k of Object.keys(o)) { const lk = /^(DE|FR|IT|EN|RM|LA)$/.test(k) ? k.toLowerCase() : k; r[lk] = o[k] == null ? o[k] : String(o[k]); }
      return r;
    };
    for (const k of ["Name", "Description"]) if (d[k]) d[k] = lowerMl(d[k]);
    for (const k of ["Date Created", "Date Published"]) if (d[k] instanceof Date) d[k] = d[k].toISOString().slice(0, 10);
    if (d.dimensions && typeof d.dimensions === "object") {
      for (const dk of Object.keys(d.dimensions)) {
        const dim = d.dimensions[dk];
        if (!dim || typeof dim !== "object") continue;
        if (dim.name) dim.name = lowerMl(dim.name);
        if (dim.description) dim.description = lowerMl(dim.description);
        if (typeof dim["data-kind"] === "string") dim["data-kind"] = { type: dim["data-kind"] };
      }
    }
    return d;
  }
  function importYamlText(text) {
    try {
      const d = normalizeImported(jsyaml.load(text, { schema: jsyaml.CORE_SCHEMA }));
      S.data = d;
      ensureLanguageAsks();
      for (const k in rawText) delete rawText[k];
      for (const k in rawErr) delete rawErr[k];
      changed(true);
      S.dirty = false;
      toast(t("importOk"));
      return true;
    } catch (e) {
      toast(t("importFail", { msg: e.message }), true);
      return false;
    }
  }

  /* =========================================================== link encoding */
  const b64url = (bytes) => {
    let s = ""; const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) s += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  };
  const unb64url = (s) => {
    s = s.replace(/-/g, "+").replace(/_/g, "/"); while (s.length % 4) s += "=";
    const bin = atob(s); const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  };
  async function pipe(bytes, stream) {
    const res = new Response(new Blob([bytes]).stream().pipeThrough(stream));
    return new Uint8Array(await res.arrayBuffer());
  }
  async function encodePayload(payload) {
    const bytes = new TextEncoder().encode(JSON.stringify(payload));
    if (typeof CompressionStream !== "undefined") return "z=" + b64url(await pipe(bytes, new CompressionStream("deflate-raw")));
    return "j=" + b64url(bytes);
  }
  async function decodeHash(hash) {
    const m = /^#?([zj])=(.+)$/.exec(hash || "");
    if (!m) return null;
    let bytes = unb64url(m[2]);
    if (m[1] === "z") bytes = await pipe(bytes, new DecompressionStream("deflate-raw"));
    return JSON.parse(new TextDecoder().decode(bytes));
  }
  function payload(mode, returned) {
    return { v: 1, ev: EDITOR.version, m: mode === "contrib" ? "c" : "e", r: returned ? 1 : 0, l: mode === "contrib" ? S.ui.lang : S.uiLang, d: S.data, u: S.ui };
  }
  const baseUrl = () => location.href.split("#")[0];
  async function linkFor(mode, returned) { return baseUrl() + "#" + (await encodePayload(payload(mode, returned))); }

  let urlTimer = null;
  function scheduleUrlUpdate() {
    clearTimeout(urlTimer);
    urlTimer = setTimeout(async () => {
      const code = await encodePayload(Object.assign(payload(S.mode, S.returned), { l: S.uiLang }));
      history.replaceState(null, "", "#" + code);
    }, 400);
  }

  /* =========================================================== change handling */
  let valTimer = null;
  function changed(structural) {
    S.dirty = true;
    if (structural) render();
    clearTimeout(valTimer);
    valTimer = setTimeout(() => { validate(); updateProgress(); }, structural ? 0 : 250);
    scheduleUrlUpdate();
  }
  function setValue(path, v) {
    setIn(S.data, segsOf(path), v);
    // a form field inside a raw YAML box (e.g. an annotation name): refresh that box's text
    for (const rp of Object.keys(rawText)) {
      if (!path.startsWith(rp + "/")) continue;
      const val = getIn(S.data, segsOf(rp));
      rawText[rp] = val === undefined ? "" : jsyaml.dump(val, { lineWidth: -1 });
      delete rawErr[rp];
      const ta = document.querySelector('textarea[data-path="' + CSS.escape(rp) + '"]');
      if (ta && document.activeElement !== ta) ta.value = rawText[rp];
    }
    changed(false);
  }

  /* =========================================================== validation */
  let ajvValidate = null;
  function initAjv() {
    const Ajv = window.ajv2020.default || window.ajv2020;
    const ajv = new Ajv({ allErrors: true, strict: false });
    ajvValidate = ajv.compile(SCHEMA);
  }
  /*
   * Time columns, mirroring cube.link validation/profile-visualize.ttl (:TemporalDimensionConstraint).
   * Exactly ONE of these must hold (sh:xone):
   *   1. datatype is gYear / gYearMonth / date / dateTime and there is no time unit
   *   2. there is a time unit
   *   3. scale is ordinal and there is no time unit
   * Returns "error" when cube.link would reject the column, "warn" when cube.link accepts it
   * without a unit but pylindas (<= 1.2.3) cannot write that yet, else null.
   * A missing unit is legitimate (e.g. FOEN NFI inventory periods: IRI values, ordinal scale, no unit),
   * so the hint must not push users to invent a unit.
   */
  const TEMPORAL_DATATYPES = ["gYear", "gYearMonth", "date", "dateTime"];
  function temporalCheck(dim) {
    const dk = dim && dim["data-kind"];
    if (!dk || typeof dk !== "object" || dk.type !== "temporal") return null;
    const hasUnit = !!dk.unit;
    const branches = [TEMPORAL_DATATYPES.includes(dim.datatype) && !hasUnit, hasUnit, dim["scale-type"] === "ordinal" && !hasUnit];
    if (branches.filter(Boolean).length !== 1) return "error";
    return hasUnit ? null : "warn";
  }
  function requiredLangs() { return LANGS.filter((l) => S.ui.langs[l] === "required"); }
  const isUrl = (s) => /^https?:\/\/\S+$/.test(s);

  function validate() {
    const data = exportData();
    const issues = [];
    const add = (path, level, msg) => { if (!issues.some((i) => i.path === path && i.msg === msg)) issues.push({ path, level, msg }); };

    // 1) the pylindas JSON schema (same file pylindas uses)
    if (!ajvValidate(data)) {
      const errs = ajvValidate.errors || [];
      const oneOfPaths = errs.filter((e) => e.keyword === "oneOf").map((e) => e.instancePath);
      for (const e of errs) {
        if (e.schemaPath.includes("/oneOf/") && oneOfPaths.some((p) => e.instancePath.startsWith(p))) continue;
        let path = e.instancePath || "";
        let msg;
        switch (e.keyword) {
          case "required": path = path + "/" + esc(e.params.missingProperty); msg = t("err_required"); break;
          case "enum": msg = t("err_enum"); break;
          case "type": msg = t("err_type", { type: e.params.type }); break;
          case "additionalProperties": msg = t("err_additional", { prop: e.params.additionalProperty }); break;
          case "oneOf": msg = t("err_oneOf"); break;
          default: msg = e.message;
        }
        add(path || "/", "error", msg);
      }
    }
    // 2) things pylindas needs that the schema does not enforce
    const req = requiredLangs();
    const mlCheck = (path, obj, fieldRequired) => {
      if (!obj && !fieldRequired) return;
      if (!obj) return; // "Required." comes from the schema
      const miss = req.filter((l) => !obj[l]);
      if (miss.length) add(path, "error", t("err_lang", { langs: miss.map((l) => l.toUpperCase()).join(", ") }));
    };
    mlCheck("/Name", data.Name, true);
    mlCheck("/Description", data.Description, true);
    if (!data.Contributor) add("/Contributor", "error", t("err_contributor"));
    if (!data["Date Created"]) add("/Date Created", "warn", t("warn_dateCreated"));
    const urlWarn = (path, v) => { if (v && !isUrl(v)) add(path, "warn", t("warn_url")); };
    const spaceWarn = (path, v) => { if (typeof v === "string" && /\s/.test(v)) add(path, "warn", t("warn_spaces")); };
    urlWarn("/Base-URI", data["Base-URI"]);
    spaceWarn("/Identifier", data.Identifier);
    spaceWarn("/Namespace", data.Namespace);
    for (const k of ["Publisher", "Creator", "Contributor"]) (data[k] || []).forEach((o, i) => o && urlWarn(ptr([k, i, "IRI"]), o.IRI));
    (data.Themes || []).forEach((o, i) => o && urlWarn(ptr(["Themes", i, "IRI"]), o.IRI));
    const cp = data["Contact Point"] || {};
    if (cp["E-Mail"] && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(cp["E-Mail"])) add("/Contact Point/E-Mail", "warn", t("warn_email"));
    urlWarn("/Contact Point/IRI", cp.IRI);
    const dims = data.dimensions || {};
    for (const dk of Object.keys(dims)) {
      const d = dims[dk] || {};
      const base = ["dimensions", dk];
      mlCheck(ptr(base.concat("name")), d.name, true);
      mlCheck(ptr(base.concat("description")), d.description, true);
      if (Array.isArray(d.annotation)) d.annotation.forEach((a, i) => { if (a && typeof a === "object") mlCheck(ptr(base.concat("annotation", i, "name")), a.name, true); });
      if (RELATION_TYPES.includes(d["dimension-type"]) && !d["relates-to"]) add(ptr(base.concat("relates-to")), "error", t("err_relatesTo"));
      const tc = temporalCheck(d);
      if (tc === "error") add(ptr(base.concat("data-kind")), "error", t("err_temporalUnit"));
      if (tc === "warn") add(ptr(base.concat("data-kind")), "warn", t("warn_temporalPylindas"));
      spaceWarn(ptr(base.concat("path")), d.path);
      if (typeof d.unit === "string" && /\s/.test(d.unit)) add(ptr(base.concat("unit")), "warn", t("warn_unit"));
    }
    for (const p in rawErr) if (rawErr[p]) add(p, "error", t("yamlError", { msg: rawErr[p] }));

    S.issues = issues;
    showIssues();
  }

  function humanPath(path) {
    const segs = segsOf(path);
    const out = [];
    let ctx = "top";
    for (let i = 0; i < segs.length; i++) {
      const s = segs[i];
      if (ctx === "top") {
        if (s === "dimensions") { out.push(t("sec_dimensions")); ctx = "dimkey"; }
        else if (s === "Contact Point") { out.push(fLabel(s)); ctx = "cp"; }
        else { out.push(fLabel(s)); ctx = "inner"; }
      } else if (ctx === "dimkey") { out.push(s); ctx = "dim"; }
      else if (ctx === "dim") { out.push(fLabel("dim." + s)); ctx = "inner"; }
      else if (ctx === "cp") { out.push(fLabel("Contact Point." + s)); ctx = "inner"; }
      else if (/^\d+$/.test(s)) out.push("#" + (Number(s) + 1));
      else if (s === "name" && segs[i - 2] === "annotation") out.push(fLabel("dim.annotation.name"));
      else if (LANGS.includes(s) || EXTRA_LANGS.includes(s)) out.push(s.toUpperCase());
      else out.push(s);
    }
    return out.join(" › ") || "/";
  }
  function findTarget(path) {
    let segs = segsOf(path);
    while (true) {
      const p = segs.length ? ptr(segs) : "/";
      const el = document.querySelector('[data-path="' + CSS.escape(p) + '"]');
      if (el && el.offsetParent !== null) return el;
      if (!segs.length) return null;
      segs = segs.slice(0, -1);
    }
  }
  function showIssues() {
    document.querySelectorAll(".msgs").forEach((m) => (m.textContent = ""));
    document.querySelectorAll(".has-error,.has-warn").forEach((e) => e.classList.remove("has-error", "has-warn"));
    for (const is of S.issues) {
      const el = findTarget(is.path);
      if (!el) continue;
      el.classList.add(is.level === "error" ? "has-error" : "has-warn");
      const field = el.closest(".field");
      const msgs = field ? field.querySelector(":scope > .msgs") : el.querySelector(":scope > .msgs");
      if (msgs) msgs.append(h("div", { class: "msg " + is.level }, is.msg));
    }
    renderStatus();
  }
  function renderStatus() {
    const bar = $("#status");
    if (!bar) return;
    bar.textContent = "";
    const errs = S.issues.filter((i) => i.level === "error");
    const warns = S.issues.filter((i) => i.level === "warn");
    const summary = h("div", { class: "status-summary" },
      errs.length === 0 ? h("span", { class: "ok" }, "✔ " + t("valid")) : h("span", { class: "bad" }, "✖ " + t("problems", { n: errs.length })),
      warns.length ? h("span", { class: "warnc" }, "⚠ " + t("warnings", { n: warns.length })) : null,
      S.issues.length ? h("button", { class: "link", type: "button", onclick: () => { S.showProblems = !S.showProblems; renderStatus(); } },
        S.showProblems ? t("hideProblems") : t("showProblems")) : null);
    const actions = h("div", { class: "status-actions" });
    if (S.mode === "contrib") {
      actions.append(h("button", { type: "button", class: "btn", onclick: downloadYaml }, t("downloadYaml")),
        h("button", { type: "button", class: "btn primary", onclick: openSendBack }, t("sendBack")));
    } else {
      actions.append(h("button", { type: "button", class: "btn", onclick: downloadYaml }, t("downloadYaml")),
        h("button", { type: "button", class: "btn primary", onclick: openShare }, t("share")));
    }
    bar.append(h("div", { class: "status-row" }, summary, actions));
    if (S.showProblems && S.issues.length) {
      const ul = h("ul", { class: "issue-list" });
      for (const is of S.issues) {
        ul.append(h("li", { class: is.level },
          h("button", { type: "button", class: "link", onclick: () => jumpTo(is.path) }, humanPath(is.path)), " – " + is.msg));
      }
      bar.append(ul);
    }
  }
  function jumpTo(path) {
    const det = document.querySelector("details.others");
    let el = findTarget(path);
    if (!el && det && !det.open) { det.open = true; el = findTarget(path); }
    if (!el) return;
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    const inp = el.matches("input,select,textarea") ? el : el.querySelector("input,select,textarea");
    if (inp && !inp.disabled) setTimeout(() => inp.focus({ preventScroll: true }), 300);
  }

  /* =========================================================== progress (contributor) */
  function unitDone(u) {
    const v = getIn(S.data, segsOf(u.path));
    switch (u.def.type) {
      case "ml": {
        if (!v || typeof v !== "object") return false;
        const req = requiredLangs();
        return req.length ? req.every((l) => v[l]) : LANGS.some((l) => v[l]);
      }
      case "orgs": case "themes": return Array.isArray(v) && v.some((o) => o && o.IRI);
      case "bool": return true;
      case "datakind": return temporalCheck(getIn(S.data, segsOf(u.path).slice(0, -1))) !== "error";
      case "dimensions": return v && Object.keys(v).length > 0;
      default: return v !== undefined && v !== null && String(v).trim() !== "";
    }
  }
  function updateProgress() {
    const el = $("#progress");
    if (!el) return;
    const total = askedUnits.length;
    const done = askedUnits.filter(unitDone).length;
    el.querySelector(".bar > span").style.width = (total ? (100 * done) / total : 100) + "%";
    el.querySelector(".label").textContent = t("progress", { done, total });
  }

  /* =========================================================== field rendering */
  // ctx: { filter(path) -> bool, collect: bool }
  function fieldShell(def, id, path, ctx, control, opts) {
    opts = opts || {};
    const asked = isAsked(path);
    const editable = canEdit(path);
    const wrap = h("div", { class: "field" + (asked ? " asked" : "") + (editable ? "" : " ro") + (opts.cls ? " " + opts.cls : ""), "data-path": path });
    const head = h("div", { class: "field-head" },
      h("label", { for: opts.inputId || null }, def.labelText || fLabel(id), def.req ? h("span", { class: "req", title: "required" }, " *") : null));
    if (S.mode === "expert") head.append(askButton(path));
    wrap.append(head);
    const help = def.helpText !== undefined ? def.helpText : fHelp(id);
    if (help) wrap.append(h("div", { class: "help" }, help));
    const note = S.ui.notes[path];
    if (S.mode === "contrib" && note) wrap.append(h("div", { class: "note" }, "💬 " + note));
    wrap.append(control);
    if (S.mode === "expert" && askedExact(path)) {
      wrap.append(h("div", { class: "note-edit" },
        h("input", { type: "text", placeholder: t("noteFor"), "aria-label": t("noteFor"), value: S.ui.notes[path] || "",
          oninput: (ev) => { if (ev.target.value) S.ui.notes[path] = ev.target.value; else delete S.ui.notes[path]; scheduleUrlUpdate(); } })));
    }
    wrap.append(h("div", { class: "msgs", "aria-live": "polite" }));
    if (ctx.collect && asked) askedUnits.push({ path, def });
    return wrap;
  }
  function askButton(path, title) {
    const exact = askedExact(path);
    const viaRule = !exact && isAsked(path);
    return h("button", {
      type: "button", class: "ask" + (exact ? " on" : "") + (viaRule ? " rule" : ""),
      title: viaRule ? t("askedRule") : (title || t("askTitle")), "aria-pressed": exact ? "true" : "false",
      disabled: viaRule, onclick: () => toggleAsk(path)
    }, exact ? "★ " + t("asked") : viaRule ? "★ " + t("askedRule") : "☆ " + t("ask"));
  }

  let uid = 0;
  const nextId = () => "f" + (++uid);

  function renderField(def, id, path, ctx, parentObj) {
    const v = getIn(S.data, segsOf(path));
    const ro = !canEdit(path);
    const inputId = nextId();
    let control;
    switch (def.type) {
      case "ml": control = mlControl(def, path, v, ro); break;
      case "text": case "email": case "url": case "version": {
        const typ = def.type === "email" ? "email" : def.type === "url" ? "url" : "text";
        control = h("input", { id: inputId, type: typ, value: v == null ? "" : String(v), disabled: ro, "data-path": path,
          placeholder: def.type === "url" ? "https://…" : null,
          oninput: (ev) => {
            let val = ev.target.value;
            if (def.type === "version" && /^\d+$/.test(val.trim())) val = parseInt(val.trim(), 10);
            setValue(path, val);
          } });
        break;
      }
      case "date":
        control = h("input", { id: inputId, type: "date", value: typeof v === "string" ? v.slice(0, 10) : "", disabled: ro, "data-path": path,
          oninput: (ev) => setValue(path, ev.target.value) });
        break;
      case "enum": {
        const sel = h("select", { id: inputId, disabled: ro, "data-path": path, onchange: (ev) => { setValue(path, ev.target.value || undefined); if (def.key === "dimension-type") changed(true); } },
          h("option", { value: "" }, t("choose")));
        for (const val of def.values) sel.append(h("option", { value: val, selected: v === val }, def.group ? eLabel(def.group, val) : val));
        if (v && !def.values.includes(v)) sel.append(h("option", { value: v, selected: true }, String(v)));
        control = sel;
        break;
      }
      case "bool":
        control = h("label", { class: "check" },
          h("input", { id: inputId, type: "checkbox", checked: v === true, disabled: ro, "data-path": path, onchange: (ev) => setValue(path, ev.target.checked) }),
          " " + fLabel(id));
        break;
      case "unit":
        control = h("input", { id: inputId, type: "text", list: "unit-list", value: v == null ? "" : String(v), disabled: ro, "data-path": path,
          placeholder: "PERCENT, KiloGM, NUM …", oninput: (ev) => setValue(path, ev.target.value.trim()) });
        break;
      case "relates": {
        const dims = S.data.dimensions || {};
        const paths = Object.keys(dims).map((k) => dims[k] && dims[k].path).filter((p) => p && p !== (parentObj && parentObj.path));
        const sel = h("select", { id: inputId, disabled: ro, "data-path": path, onchange: (ev) => setValue(path, ev.target.value || undefined) },
          h("option", { value: "" }, t("choose")));
        for (const p of paths) {
          const dk = Object.keys(dims).find((k) => dims[k].path === p);
          const nm = dims[dk].name && (dims[dk].name[S.uiLang] || dims[dk].name.de || dims[dk].name.en);
          sel.append(h("option", { value: p, selected: v === p }, p + (nm ? " – " + nm : "")));
        }
        if (v && !paths.includes(v)) sel.append(h("option", { value: v, selected: true }, v));
        control = sel;
        break;
      }
      case "datakind": control = dataKindControl(path, v, ro, inputId); break;
      case "orgs": control = listControl(path, v, ro, "org"); break;
      case "themes": control = listControl(path, v, ro, "theme"); break;
      case "raw": control = rawControl(path, v, ro, inputId); break;
      default: control = h("span", null, "?");
    }
    return fieldShell(def, id, path, ctx, control, { inputId: def.type === "bool" ? null : inputId, cls: "t-" + def.type });
  }

  function mlControl(def, path, v, ro) {
    v = v && typeof v === "object" ? v : {};
    const box = h("div", { class: "ml" });
    const langs = LANGS.filter((l) => S.mode === "expert" || S.ui.langs[l] !== "hidden" || v[l]);
    for (const l of EXTRA_LANGS) if (v[l]) langs.push(l);
    for (const l of langs) {
      const lp = path + "/" + l;
      const id = nextId();
      const reqL = S.ui.langs[l] === "required";
      const attrs = { id, disabled: ro, "data-path": lp, lang: l, value: v[l] || "", oninput: (ev) => setValue(lp, ev.target.value) };
      const input = def.multiline ? h("textarea", Object.assign({ rows: 2 }, attrs)) : h("input", Object.assign({ type: "text" }, attrs));
      box.append(h("div", { class: "ml-row" + (S.ui.langs[l] === "hidden" ? " hidden-lang" : "") },
        h("label", { for: id, class: "lang" + (reqL ? " reqlang" : ""), title: (I18N[l] && I18N[l].name) || l }, l.toUpperCase() + (reqL ? "*" : "")), input));
    }
    return box;
  }

  function dataKindControl(path, v, ro, inputId) {
    const obj = v && typeof v === "object" ? v : {};
    const box = h("div", { class: "inline" });
    const sel = h("select", { id: inputId, disabled: ro, "data-path": path, onchange: (ev) => {
      const tp = ev.target.value;
      if (!tp) setIn(S.data, segsOf(path), undefined);
      else setIn(S.data, segsOf(path), tp === "temporal" ? { type: tp, unit: obj.unit || "" } : { type: tp });
      changed(true);
    } }, h("option", { value: "" }, t("none")));
    for (const tp of DEFS.dataKind.properties.type.enum) sel.append(h("option", { value: tp, selected: obj.type === tp }, eLabel("data-kind", tp)));
    box.append(sel);
    if (obj.type === "temporal") {
      const uid2 = nextId();
      const us = h("select", { id: uid2, disabled: ro, "data-path": path + "/unit", "aria-label": fLabel("dim.data-kind.unit"),
        onchange: (ev) => setValue(path + "/unit", ev.target.value || undefined) }, h("option", { value: "" }, fLabel("dim.data-kind.unit") + " …"));
      for (const u of TIME_UNITS) us.append(h("option", { value: u, selected: obj.unit === u }, eLabel("time-unit", u)));
      box.append(us);
    }
    return box;
  }

  function listControl(path, v, ro, kind) {
    const arr = Array.isArray(v) ? v : [];
    const box = h("div", { class: "list" });
    arr.forEach((item, i) => {
      if (item == null) return;
      const ip = path + "/" + i;
      const row = h("div", { class: "list-row", "data-path": ip });
      const iriId = nextId();
      row.append(h("div", { class: "cell grow" },
        h("label", { for: iriId, class: "small" }, fLabel(kind + ".IRI")),
        h("input", { id: iriId, type: "url", value: item.IRI || "", disabled: ro, "data-path": ip + "/IRI",
          list: kind === "theme" ? "theme-list" : null,
          placeholder: kind === "org" ? "https://register.ld.admin.ch/opendataswiss/org/…" : THEME_BASE + "…",
          oninput: (ev) => setValue(ip + "/IRI", ev.target.value.trim()) })));
      if (kind === "org") {
        const nmId = nextId();
        row.append(h("div", { class: "cell" },
          h("label", { for: nmId, class: "small" }, fLabel("org.Name")),
          h("input", { id: nmId, type: "text", value: item.Name || "", disabled: ro, "data-path": ip + "/Name", oninput: (ev) => setValue(ip + "/Name", ev.target.value) })));
      }
      if (!ro) row.append(h("button", { type: "button", class: "icon", title: t("remove"), "aria-label": t("remove"),
        onclick: () => { const a = getIn(S.data, segsOf(path)); a.splice(i, 1); if (!a.length) setIn(S.data, segsOf(path), undefined); changed(true); } }, "✕"));
      box.append(row);
    });
    if (!ro) box.append(h("button", { type: "button", class: "btn small", onclick: () => {
      let a = getIn(S.data, segsOf(path));
      if (!Array.isArray(a)) { a = []; setIn(S.data, segsOf(path), a); }
      a.push({ IRI: "" });
      changed(true);
    } }, "+ " + t("add")));
    return box;
  }

  function rawControl(path, v, ro, inputId) {
    if (!(path in rawText)) rawText[path] = v === undefined ? "" : jsyaml.dump(v, { lineWidth: -1 });
    const ta = h("textarea", { id: inputId, class: "code", rows: Math.min(14, Math.max(3, rawText[path].split("\n").length + 1)),
      disabled: ro, "data-path": path, spellcheck: "false", value: rawText[path],
      oninput: (ev) => {
        rawText[path] = ev.target.value;
        try {
          const parsed = ev.target.value.trim() === "" ? undefined : jsyaml.load(ev.target.value, { schema: jsyaml.CORE_SCHEMA });
          delete rawErr[path];
          setIn(S.data, segsOf(path), parsed === null ? undefined : parsed);
        } catch (e) { rawErr[path] = e.reason || e.message; }
        changed(false);
      },
      onchange: () => { if (!rawErr[path]) changed(true); } });
    return ta;
  }

  /* =========================================================== section rendering */
  function renderSection(sec, ctx) {
    if (sec.special === "dimensions") return renderDimensions(ctx);
    const body = h("div", { class: "section-body" });
    for (const def of sec.fields) {
      if (def.type === "group") {
        const gpath = ptr([def.key]);
        const sub = h("div", { class: "group-body" });
        for (const sd of def.fields) {
          const p = ptr([def.key, sd.key]);
          if (!ctx.filter(p)) continue;
          sub.append(renderField(sd, def.key + "." + sd.key, p, ctx));
        }
        if (!sub.childElementCount) continue;
        body.append(h("fieldset", { class: "group", "data-path": gpath },
          h("legend", null, fLabel(def.key), def.req ? h("span", { class: "req" }, " *") : null,
            S.mode === "expert" ? askButton(gpath) : null),
          fHelp(def.key) ? h("div", { class: "help" }, fHelp(def.key)) : null,
          h("div", { class: "msgs" }), sub));
        continue;
      }
      const p = ptr([def.key]);
      if (!ctx.filter(p)) continue;
      if (def.expert && S.mode !== "expert" && !isAsked(p) && getIn(S.data, [def.key]) === undefined) continue;
      body.append(renderField(def, def.key, p, ctx));
    }
    if (!body.childElementCount) return null;
    return h("section", { class: "card" }, h("h2", null, t("sec_" + sec.id)), body);
  }

  /* one line describing an annotation, e.g. "limit · 26.29 · Jahr: 2030" */
  function annotationSummary(a) {
    const parts = [];
    if (a.type) parts.push(a.type);
    if (a.value !== undefined) parts.push(String(a.value));
    else if (a["min-value"] !== undefined || a["max-value"] !== undefined) parts.push((a["min-value"] ?? "…") + " – " + (a["max-value"] ?? "…"));
    if (a.context && typeof a.context === "object") {
      parts.push(Object.keys(a.context).map((k) => {
        const v = a.context[k];
        if (v && typeof v === "object" && ("min" in v || "max" in v)) return k + ": " + (v.min ?? "…") + "–" + (v.max ?? "…");
        return k + ": " + (v && typeof v === "object" ? JSON.stringify(v) : v);
      }).join(", "));
    }
    return parts.join(" · ");
  }

  function dimDisplayName(dk, dim) {
    const n = dim && dim.name;
    const label = n && (n[S.uiLang] || n.de || n.fr || n.it || n.en || n.rm);
    return label && label !== dk ? dk + " – " + label : dk;
  }

  function renderDimensions(ctx) {
    const dims = S.data.dimensions && typeof S.data.dimensions === "object" ? S.data.dimensions : {};
    const keys = Object.keys(dims);
    const structEditable = S.mode === "expert" || isAsked("/dimensions");
    const body = h("div", { class: "section-body" });
    if (ctx.collect && isAsked("/dimensions")) askedUnits.push({ path: "/dimensions", def: { type: "dimensions" } });

    keys.forEach((dk, idx) => {
      const dim = dims[dk] || {};
      const base = ["dimensions", dk];
      const dpath = ptr(base);
      const fields = h("div", { class: "dim-fields" });
      for (const def of DIM_FIELDS) {
        if (def.showIf && !def.showIf(dim)) continue;
        const p = ptr(base.concat(def.key));
        if (!ctx.filter(p)) continue;
        fields.append(renderField(def, "dim." + def.key, p, ctx, dim));
      }
      if (Array.isArray(dim.annotation)) {
        dim.annotation.forEach((a, i) => {
          if (!a || typeof a !== "object") return;
          const p = ptr(base.concat("annotation", i, "name"));
          if (!ctx.filter(p)) return;
          const def = { key: "annotation-name", type: "ml", req: true,
            labelText: fLabel("dim.annotation.name") + " " + (i + 1), helpText: annotationSummary(a) };
          fields.append(renderField(def, "dim.annotation.name", p, ctx, dim));
        });
      }
      const rawBox = h("div", { class: "dim-fields" });
      for (const def of DIM_RAW_FIELDS) {
        const p = ptr(base.concat(def.key));
        if (!ctx.filter(p)) continue;
        if (S.mode !== "expert" && !isAsked(p) && dim[def.key] === undefined) continue;
        rawBox.append(renderField(def, "dim." + def.key, p, ctx, dim));
      }
      if (rawBox.childElementCount) {
        const anyAsked = DIM_RAW_FIELDS.some((d) => isAsked(ptr(base.concat(d.key))));
        fields.append(h("details", { class: "raw-details", open: anyAsked || DIM_RAW_FIELDS.some((d) => rawErr[ptr(base.concat(d.key))]) },
          h("summary", null, t("advancedRaw")), rawBox));
      }
      if (!fields.childElementCount) return;

      const head = h("div", { class: "dim-head" });
      if (structEditable && ctx.isMain) {
        const kid = nextId();
        head.append(h("div", { class: "dim-key" },
          h("label", { for: kid, class: "small" }, fLabel("dim.key")),
          h("input", { id: kid, type: "text", value: dk, class: "key-input", title: fHelp("dim.key"),
            onchange: (ev) => renameDim(dk, ev.target.value.trim(), ev.target) })));
        const tools = h("div", { class: "dim-tools" });
        if (S.mode === "expert") tools.append(askButton(dpath, t("askDimTitle")));
        tools.append(
          h("button", { type: "button", class: "icon", title: t("moveUp"), "aria-label": t("moveUp"), disabled: idx === 0, onclick: () => moveDim(dk, -1) }, "↑"),
          h("button", { type: "button", class: "icon", title: t("moveDown"), "aria-label": t("moveDown"), disabled: idx === keys.length - 1, onclick: () => moveDim(dk, 1) }, "↓"),
          h("button", { type: "button", class: "icon danger", title: t("remove"), "aria-label": t("remove"), onclick: () => deleteDim(dk) }, "✕"));
        head.append(tools);
      } else {
        head.append(h("h3", null, dimDisplayName(dk, dim)));
      }
      body.append(h("div", { class: "dim-card" + (isAsked(dpath) ? " asked" : ""), "data-path": dpath }, head, h("div", { class: "msgs" }), fields));
    });

    if (structEditable && ctx.isMain) {
      if (!keys.length) body.append(h("p", { class: "muted" }, t("dimEmpty")));
      body.append(h("button", { type: "button", class: "btn", onclick: addDim }, "+ " + t("addDimension")));
    }
    if (!body.childElementCount) return null;
    const h2 = h("h2", null, t("sec_dimensions"));
    if (S.mode === "expert") h2.append(askButton("/dimensions", t("askDimsTitle")));
    return h("section", { class: "card", "data-path": "/dimensions" }, h2, h("div", { class: "msgs" }), body);
  }

  function rewriteDimPaths(oldK, newK) {
    const oldP = ptr(["dimensions", oldK]), newP = ptr(["dimensions", newK]);
    const fix = (p) => (p === oldP || p.startsWith(oldP + "/") ? newP + p.slice(oldP.length) : p);
    S.ui.highlight = S.ui.highlight.map(fix);
    const notes = {};
    for (const k in S.ui.notes) notes[fix(k)] = S.ui.notes[k];
    S.ui.notes = notes;
    for (const store of [rawText, rawErr]) for (const k of Object.keys(store)) { const nk = fix(k); if (nk !== k) { store[nk] = store[k]; delete store[k]; } }
  }
  function renameDim(oldK, newK, input) {
    if (!newK || newK === oldK) { input.value = oldK; return; }
    const dims = S.data.dimensions;
    if (newK in dims) { toast(t("dimExists"), true); input.value = oldK; return; }
    const out = {};
    for (const k of Object.keys(dims)) out[k === oldK ? newK : k] = dims[k];
    S.data.dimensions = out;
    rewriteDimPaths(oldK, newK);
    changed(true);
  }
  function moveDim(k, delta) {
    const keys = Object.keys(S.data.dimensions);
    const i = keys.indexOf(k), j = i + delta;
    if (j < 0 || j >= keys.length) return;
    [keys[i], keys[j]] = [keys[j], keys[i]];
    const out = {};
    for (const key of keys) out[key] = S.data.dimensions[key];
    S.data.dimensions = out;
    changed(true);
  }
  function deleteDim(k) {
    if (!confirm(t("dimDelete", { name: k }))) return;
    delete S.data.dimensions[k];
    const p = ptr(["dimensions", k]);
    S.ui.highlight = S.ui.highlight.filter((x) => !(x === p || x.startsWith(p + "/")));
    changed(true);
  }
  async function addDim() {
    const name = await promptDialog(t("addDimension"), t("newDimPrompt"));
    if (!name) return;
    if (!S.data.dimensions || typeof S.data.dimensions !== "object") S.data.dimensions = {};
    if (name in S.data.dimensions) { toast(t("dimExists"), true); return; }
    const pathGuess = name.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    S.data.dimensions[name] = { name: {}, description: {}, path: pathGuess };
    ensureLanguageAsks();
    changed(true);
    setTimeout(() => {
      const card = document.querySelector('.dim-card[data-path="' + CSS.escape(ptr(["dimensions", name])) + '"]');
      if (card) { card.scrollIntoView({ behavior: "smooth", block: "center" }); const i = card.querySelector(".ml input"); if (i) i.focus({ preventScroll: true }); }
    }, 50);
  }

  /* =========================================================== title, message, version, issues */
  function cubeName() {
    const n = S.data && S.data.Name;
    if (!n || typeof n !== "object") return "";
    return n[S.uiLang] || n.de || n.fr || n.it || n.en || n.rm || "";
  }
  // Title shown to the contributor: the expert's own title ("{name}" = cube name), else an automatic one.
  function contribTitle() {
    const name = cubeName();
    if (S.ui.title) return S.ui.title.split("{name}").join(name);
    return name ? t("contribTitle", { name }) : t("contribTitleNoName");
  }
  const contribMessage = () => S.ui.message || t("contribMessageDefault");

  // GitHub repository "owner/repo" of this editor, for issue links.
  // 1. from the GitHub Pages address (owner.github.io/repo/) – follows the repo when it is transferred to a new owner
  // 2. else from the deploy workflow (js/version.js), e.g. for a custom domain
  function repoFromLocation(host, pathname) {
    const m = /^([a-z0-9-]+)\.github\.io$/i.exec(host || "");
    if (!m) return null;
    const first = (pathname || "/").split("/").filter(Boolean)[0];
    return m[1] + "/" + (first && !/\.html?$/i.test(first) ? first : m[1] + ".github.io");
  }
  const repository = () => repoFromLocation(location.hostname, location.pathname) || EDITOR.repository || null;
  function versionText() {
    return "v" + EDITOR.version + (EDITOR.commit ? " (" + EDITOR.commit.slice(0, 7) + ")" : "");
  }
  function issueUrl(kind) {
    const repo = repository();
    if (!repo) return null;
    const base = "https://github.com/" + repo + "/issues/new";
    if (kind === "feature") return base + "?template=feature_request.yml";
    const q = new URLSearchParams({ template: "bug_report.yml", version: versionText(),
      browser: navigator.userAgent, language: S.uiLang.toUpperCase(), view: S.mode === "expert" ? "Expert" : "Contributor" });
    return base + "?" + q.toString();
  }

  /* =========================================================== page rendering */
  function render() {
    uid = 0;
    askedUnits = [];
    const app = $("#app");
    const scrollY = window.scrollY;
    app.textContent = "";
    document.documentElement.lang = S.uiLang;
    document.title = S.mode === "contrib" ? contribTitle() + " – " + t("appTitle") : t("appTitle");

    // header
    const langSel = h("select", { "aria-label": "Language", onchange: (ev) => { S.uiLang = ev.target.value; changed(true); } });
    for (const l of LANGS) langSel.append(h("option", { value: l, selected: S.uiLang === l }, l.toUpperCase() + " – " + I18N[l].name));
    $("#header").textContent = "";
    $("#header").append(
      h("div", { class: "brand" }, h("div", { class: "logo", "aria-hidden": "true" }, "▦"),
        h("div", null, h("div", { class: "title" }, t("appTitle")), h("div", { class: "sub" }, t("appSub")))),
      h("div", { class: "header-tools" },
        h("span", { class: "mode-badge " + S.mode }, S.mode === "expert" ? t("modeExpert") : t("modeContrib")), langSel));

    if (S.returned && S.mode === "expert") app.append(h("div", { class: "banner" }, "↩ " + t("returnedBanner")));

    if (S.mode === "expert") renderExpert(app);
    else renderContrib(app);

    // footer
    $("#footer").textContent = "";
    $("#footer").append(
      h("span", null, t("footer", { v: SCHEMA_VERSION })), " · ",
      h("button", { type: "button", class: "link", onclick: () => { S.mode = S.mode === "expert" ? "contrib" : "expert"; changed(true); window.scrollTo(0, 0); } },
        S.mode === "expert" ? t("modeContrib") : t("modeExpert")),
      " · ", versionLink());
    const bug = issueUrl("bug"), idea = issueUrl("feature");
    if (bug) $("#footer").append(" · ", h("a", { id: "report-issue", href: bug, target: "_blank", rel: "noopener" }, t("reportIssue")),
      " · ", h("a", { id: "suggest-idea", href: idea, target: "_blank", rel: "noopener" }, t("suggestIdea")));

    window.scrollTo(0, scrollY);
    showIssues();
    updateProgress();
  }

  /* true when there is nothing the user would lose, or they agree to discard it */
  const mayDiscard = () => !S.dirty || confirm(t("confirmNew"));

  function versionLink() {
    const text = t("versionLabel") + " " + versionText();
    const repo = repository();
    if (EDITOR.commit && repo) {
      return h("a", { id: "editor-version", href: "https://github.com/" + repo + "/commit/" + EDITOR.commit, target: "_blank", rel: "noopener",
        title: EDITOR.built || null }, text);
    }
    return h("span", { id: "editor-version", title: EDITOR.built || null }, text);
  }

  function renderExpert(app) {
    const empty = !S.data || Object.keys(S.data).length === 0;
    const fileInput = h("input", { type: "file", accept: ".yml,.yaml,.json", hidden: true, onchange: async (ev) => {
      const f = ev.target.files[0]; ev.target.value = "";
      if (f && mayDiscard()) importYamlText(await f.text());
    } });
    app.append(h("div", { class: "toolbar" },
      fileInput,
      h("button", { type: "button", class: "btn", onclick: () => fileInput.click() }, t("importYaml")),
      h("button", { type: "button", class: "btn", onclick: openPaste }, t("pasteYaml")),
      h("button", { type: "button", class: "btn", onclick: openLindas }, "⌕ " + t("importLindas")),
      h("button", { type: "button", class: "btn", onclick: () => { if (mayDiscard()) loadExample(); } }, t("loadExample")),
      h("button", { type: "button", class: "btn", onclick: () => {
        if (!mayDiscard()) return;
        S.data = {}; S.ui = defaultUi(); S.returned = false; clearRaw(); changed(true); S.dirty = false;
      } }, t("newEmpty")),
      h("span", { class: "spacer" }),
      h("button", { type: "button", class: "btn", onclick: openSettings }, "⚙ " + t("settings")),
      h("button", { type: "button", class: "btn", onclick: copyYaml }, t("copyYaml"))));
    if (S.welcome || empty) {
      app.append(h("section", { class: "card welcome" },
        h("h2", null, t("welcomeTitle"), h("span", { class: "spacer" }),
          h("button", { type: "button", class: "icon", title: t("close"), "aria-label": t("close"), onclick: () => { S.welcome = false; render(); } }, "✕")),
        h("p", { html: t("welcomeText") })));
    }
    const ctx = { filter: () => true, collect: false, isMain: true };
    for (const sec of SECTIONS) { const el = renderSection(sec, ctx); if (el) app.append(el); }
  }

  function renderContrib(app) {
    const intro = h("section", { class: "card intro" });
    intro.append(h("h1", null, contribTitle()));
    intro.append(h("p", { class: "message" }, contribMessage()));
    intro.append(h("p", { class: "muted" }, t("yourPartIntro")));
    intro.append(h("div", { id: "progress", class: "progress" }, h("div", { class: "bar" }, h("span")), h("div", { class: "label" })));
    app.append(intro);

    const mine = h("div", { class: "yourpart" }, h("h2", { class: "part-title" }, "✎ " + t("yourPart")));
    const ctxMine = { filter: (p) => isAsked(p), collect: true, isMain: true };
    let n = 0;
    for (const sec of SECTIONS) { const el = renderSection(sec, ctxMine); if (el) { mine.append(el); n++; } }
    if (!n) mine.append(h("p", { class: "muted" }, t("nothingAsked")));
    app.append(mine);

    const ctxOther = { filter: (p) => !isAsked(p), collect: false, isMain: false };
    const det = h("details", { class: "others" }, h("summary", null, S.ui.othersEditable ? t("everythingElseEditable") : t("everythingElse")));
    for (const sec of SECTIONS) { const el = renderSection(sec, ctxOther); if (el) det.append(el); }
    det.addEventListener("toggle", showIssues);
    app.append(det);
  }

  /* =========================================================== dialogs */
  function dialog(title, body, buttons) {
    const dlg = h("dialog", { class: "dlg" },
      h("form", { method: "dialog" },
        h("div", { class: "dlg-head" }, h("h2", null, title), h("button", { class: "icon", value: "cancel", formnovalidate: true, "aria-label": t("close") }, "✕")),
        h("div", { class: "dlg-body" }, body),
        h("div", { class: "dlg-foot" }, buttons || h("button", { class: "btn", value: "cancel" }, t("close")))));
    document.body.append(dlg);
    dlg.addEventListener("close", () => dlg.remove());
    dlg.showModal();
    return dlg;
  }
  function promptDialog(title, label) {
    return new Promise((resolve) => {
      const id = nextId();
      const inp = h("input", { id, type: "text", required: true });
      const dlg = dialog(title, h("div", { class: "field" }, h("label", { for: id }, label), inp),
        [h("button", { class: "btn", value: "cancel", formnovalidate: true }, t("cancel")), h("button", { class: "btn primary", value: "ok" }, t("ok"))]);
      dlg.addEventListener("close", () => resolve(dlg.returnValue === "ok" ? inp.value.trim() : null));
      inp.focus();
    });
  }
  function copyField(text) {
    const ta = h("textarea", { class: "linkbox", readonly: true, rows: 3 }, text);
    const btn = h("button", { type: "button", class: "btn", onclick: async () => { await copyText(text, ta); btn.textContent = t("copied"); setTimeout(() => (btn.textContent = t("copy")), 1500); } }, t("copy"));
    return h("div", { class: "copyfield" }, ta, btn);
  }
  async function copyText(text, ta) {
    try { await navigator.clipboard.writeText(text); }
    catch (e) { if (ta) { ta.select(); document.execCommand("copy"); } }
  }

  async function openShare() {
    const link = await linkFor("contrib", false);
    const draft = await linkFor("expert", false);
    const body = h("div", null,
      h("p", null, t("shareIntro")),
      S.ui.highlight.length ? null : h("p", { class: "msg warn" }, "⚠ " + t("nothingAsked")),
      copyField(link),
      h("p", { class: "muted" }, t("linkSize", { n: link.length })),
      link.length > LINK_WARN_LEN ? h("p", { class: "msg warn" }, "⚠ " + t("linkLong")) : null,
      h("p", null, h("a", { href: link, target: "_blank", rel: "noopener" }, t("preview") + " ↗")),
      h("hr"),
      h("p", { class: "small" }, t("draftLink")),
      copyField(draft));
    dialog(t("shareTitle"), body);
  }

  async function openSendBack() {
    const link = await linkFor("expert", true);
    const errs = S.issues.filter((i) => i.level === "error").length;
    const mail = S.ui.returnEmail
      ? h("a", { class: "btn", href: "mailto:" + encodeURIComponent(S.ui.returnEmail) + "?subject=" + encodeURIComponent(t("returnSubject")) + "&body=" + encodeURIComponent(link) }, "✉ " + t("openMail"))
      : null;
    const body = h("div", null,
      errs ? h("p", { class: "msg warn" }, "⚠ " + t("stillProblems")) : null,
      h("p", null, t("sendBackIntro")),
      h("h3", null, t("sendBackFile")),
      h("p", null, h("button", { type: "button", class: "btn primary", onclick: downloadYaml }, "⬇ " + t("downloadYaml")),
        S.ui.returnEmail ? h("span", { class: "muted" }, "  → " + S.ui.returnEmail) : null),
      h("h3", null, t("sendBackLink")),
      copyField(link),
      mail ? h("p", null, mail) : null);
    dialog(t("sendBackTitle"), body);
  }

  function openPaste() {
    const id = nextId();
    const ta = h("textarea", { id, class: "code", rows: 16, spellcheck: "false" });
    const dlg = dialog(t("importTitle"), h("div", { class: "field" }, h("label", { for: id }, t("pasteHere")), ta),
      [h("button", { class: "btn", value: "cancel" }, t("cancel")), h("button", { class: "btn primary", value: "ok" }, t("ok"))]);
    dlg.addEventListener("close", () => { if (dlg.returnValue === "ok" && ta.value.trim()) importYamlText(ta.value); });
    ta.focus();
  }

  function openSettings() {
    const u = S.ui;
    const id1 = nextId(), id2 = nextId(), id3 = nextId(), id4 = nextId();
    const langTable = h("table", { class: "langs" }, h("tr", null, h("th"), ...["required", "optional", "hidden"].map((s) => h("th", null, t("lang_" + s)))));
    for (const l of LANGS) {
      const tr = h("tr", null, h("th", { scope: "row" }, l.toUpperCase() + " – " + I18N[l].name));
      for (const st of ["required", "optional", "hidden"]) {
        tr.append(h("td", null, h("input", { type: "radio", name: "lang-" + l, value: st, checked: u.langs[l] === st, "aria-label": l + " " + st,
          onchange: () => { u.langs[l] = st; changed(true); } })));
      }
      langTable.append(tr);
    }
    const uiLangSel = h("select", { id: id4, onchange: (ev) => { u.lang = ev.target.value; scheduleUrlUpdate(); } });
    for (const l of LANGS) uiLangSel.append(h("option", { value: l, selected: u.lang === l }, I18N[l].name));

    const bulk = h("div", { class: "bulk" });
    for (const k of BULK_DIM_KEYS) {
      const pat = "/dimensions/*/" + esc(k);
      bulk.append(h("label", { class: "check" }, h("input", { type: "checkbox", checked: u.highlight.includes(pat),
        onchange: (ev) => { setPattern(pat, ev.target.checked); changed(true); } }), " " + fLabel("dim." + k)));
    }
    const body = h("div", { class: "settings" },
      h("div", { class: "field" }, h("label", { for: id1 }, t("tplTitle")), h("div", { class: "help" }, t("tplTitleHelp")),
        h("input", { id: id1, type: "text", value: u.title, placeholder: cubeName() ? t("contribTitle", { name: cubeName() }) : t("contribTitleNoName"),
          oninput: (ev) => { u.title = ev.target.value; scheduleUrlUpdate(); } })),
      h("div", { class: "field" }, h("label", { for: id2 }, t("tplMessage")), h("div", { class: "help" }, t("tplMessageHelp")),
        h("textarea", { id: id2, rows: 3, value: u.message, placeholder: t("contribMessageDefault"),
          oninput: (ev) => { u.message = ev.target.value; scheduleUrlUpdate(); } })),
      h("div", { class: "field" }, h("label", { for: id3 }, t("returnEmail")),
        h("input", { id: id3, type: "email", value: u.returnEmail, oninput: (ev) => { u.returnEmail = ev.target.value.trim(); scheduleUrlUpdate(); } })),
      h("div", { class: "field" }, h("label", { for: id4 }, t("defaultUiLang")), uiLangSel),
      h("div", { class: "field" }, h("div", { class: "lbl" }, t("langsTitle")), h("div", { class: "help" }, t("langsHelp")), langTable),
      h("div", { class: "field" }, h("label", { class: "check" }, h("input", { type: "checkbox", checked: u.othersEditable,
        onchange: (ev) => { u.othersEditable = ev.target.checked; changed(true); } }), " " + t("othersEditable"))),
      h("div", { class: "field" }, h("div", { class: "lbl" }, t("bulkTitle")), bulk),
      h("div", { class: "field row-btns" },
        h("button", { type: "button", class: "btn", onclick: () => {
          ensureLanguageAsks();
          changed(true); toast("✓");
        } }, t("bulkTranslate")),
        h("button", { type: "button", class: "btn danger", onclick: () => { u.highlight = []; u.notes = {}; changed(true); toast("✓"); } }, t("clearAll"))));
    dialog(t("settings"), body);
  }

  /* =========================================================== import from LINDAS */
  const LINDAS_MAX_ROWS = 200;
  const lindasCache = {};                       // "<endpoint>|<lang>" -> list of cubes
  let lindasEndpoint = "PROD";
  try { const e = localStorage.getItem("cubeEditor.endpoint"); if (e && window.LINDAS.ENDPOINTS[e]) lindasEndpoint = e; } catch (e) { /* storage unavailable */ }

  function openLindas() {
    const L = window.LINDAS;
    const status = h("div", { class: "lindas-status", "aria-live": "polite" });
    const list = h("div", { class: "lindas-list" });
    const count = h("div", { class: "small" });
    const selId = nextId(), searchId = nextId();
    const sel = h("select", { id: selId, onchange: (ev) => {
      lindasEndpoint = ev.target.value;
      try { localStorage.setItem("cubeEditor.endpoint", lindasEndpoint); } catch (e) { /* ignore */ }
      load(false);
    } });
    for (const k of Object.keys(L.ENDPOINTS)) sel.append(h("option", { value: k, selected: k === lindasEndpoint }, L.ENDPOINTS[k].label));
    const search = h("input", { id: searchId, type: "search", placeholder: t("lindasSearch"), oninput: () => draw() });
    const body = h("div", { class: "lindas" },
      h("div", { class: "lindas-row-tools" },
        h("div", { class: "field" }, h("label", { for: selId }, t("lindasEndpoint")), sel),
        h("button", { type: "button", class: "btn", onclick: () => load(true) }, "↻ " + t("lindasReload"))),
      h("p", { class: "small" }, t("lindasLangNote", { lang: S.uiLang.toUpperCase() })),
      h("div", { class: "field" }, h("label", { for: searchId }, t("lindasSearch")), search),
      count, status, list);
    const dlg = dialog(t("lindasTitle"), body);
    dlg.classList.add("wide");
    let cubes = [];
    let token = 0;

    function draw() {
      list.textContent = "";
      const q = search.value.trim().toLowerCase();
      const hits = q ? cubes.filter((c) => c.name.toLowerCase().includes(q) || c.cube.toLowerCase().includes(q)) : cubes;
      count.textContent = cubes.length ? t("lindasCount", { shown: hits.length, total: cubes.length }) : "";
      for (const c of hits.slice(0, LINDAS_MAX_ROWS)) {
        list.append(h("button", { type: "button", class: "lindas-item", onclick: () => importCube(c) },
          h("span", { class: "lindas-name" }, c.name),
          h("span", { class: "lindas-meta" }, (c.modified || "").slice(0, 10) + " · " + c.cube)));
      }
      if (hits.length > LINDAS_MAX_ROWS) list.append(h("p", { class: "small" }, t("lindasMore", { n: LINDAS_MAX_ROWS })));
    }
    async function load(force) {
      const ep = L.ENDPOINTS[lindasEndpoint];
      const cacheKey = ep.url + "|" + S.uiLang;
      const my = ++token;
      cubes = []; draw();
      if (!force && lindasCache[cacheKey]) { cubes = lindasCache[cacheKey]; status.textContent = ""; draw(); return; }
      status.className = "lindas-status"; status.textContent = t("lindasLoading");
      try {
        const res = await L.listCubes(ep.url, S.uiLang);
        if (my !== token) return;
        lindasCache[cacheKey] = res; cubes = res;
        status.textContent = res.length ? "" : t("lindasNone", { lang: S.uiLang.toUpperCase() });
        draw();
        search.focus();
      } catch (e) {
        if (my !== token) return;
        showError(ep.url, e);
      }
    }
    function showError(url, e) {
      status.className = "lindas-status msg error";
      status.textContent = t("lindasError", { endpoint: url, msg: e.message || String(e) }) + " " + t("lindasErrorHint");
    }
    async function importCube(c) {
      if (!mayDiscard()) return;
      const ep = L.ENDPOINTS[lindasEndpoint];
      status.className = "lindas-status"; status.textContent = t("lindasImporting", { name: c.name });
      list.querySelectorAll("button").forEach((b) => (b.disabled = true));
      try {
        const data = await L.fetchCube(ep.url, c.cube);
        S.data = data; S.returned = false;
        ensureLanguageAsks();
        clearRaw();
        changed(true);
        S.dirty = false;
        dlg.close();
        toast(t("lindasImported", { name: c.name }));
      } catch (e) {
        list.querySelectorAll("button").forEach((b) => (b.disabled = false));
        showError(ep.url, e);
      }
    }
    load(false);
  }

  /* =========================================================== misc actions */
  function downloadYaml() {
    const blob = new Blob([toYaml()], { type: "text/yaml;charset=utf-8" });
    const a = h("a", { href: URL.createObjectURL(blob), download: "description.yml" });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  async function copyYaml() { await copyText(toYaml()); toast(t("copied")); }
  function clearRaw() {
    for (const k in rawText) delete rawText[k];
    for (const k in rawErr) delete rawErr[k];
  }
  function loadExample() {
    const ex = JSON.parse(JSON.stringify(window.CUBE_EXAMPLE));
    S.data = ex.data; S.ui = Object.assign(defaultUi(), ex.ui); S.returned = false;
    ensureLanguageAsks();
    clearRaw();
    changed(true);
    S.dirty = false;
  }
  /* the initial template (js/initial.js, generated from a cube shape); shown on a fresh start */
  function initialData() {
    const init = window.CUBE_INITIAL;
    return init && init.data ? JSON.parse(JSON.stringify(init.data)) : {};
  }
  let toastTimer = null;
  function toast(msg, bad) {
    const el = $("#toast");
    el.textContent = msg; el.className = "toast show" + (bad ? " bad" : "");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (el.className = "toast"), bad ? 6000 : 2500);
  }

  /* =========================================================== datalists */
  function addDatalists() {
    const ul = h("datalist", { id: "unit-list" });
    for (const u of UNIT_SUGGESTIONS) ul.append(h("option", { value: u }));
    const tl = h("datalist", { id: "theme-list" });
    for (const [code, label] of THEME_SUGGESTIONS) tl.append(h("option", { value: THEME_BASE + code }, label));
    document.body.append(ul, tl);
  }

  /* =========================================================== load from URL */
  async function loadFromHash() {
    let p = null;
    try { p = await decodeHash(location.hash); }
    catch (e) { console.error(e); p = null; toast(t("linkUnreadable"), true); }
    if (p && typeof p === "object" && p.v !== 1) {
      // made by a newer version of the editor (or not a link of this editor at all): open a fresh start
      console.warn("unsupported link version", p.v);
      toast(t("linkUnsupported"), true);
      p = null;
    }
    if (p && p.v === 1) {
      S.data = p.d && typeof p.d === "object" ? p.d : {};
      S.ui = Object.assign(defaultUi(), p.u || {});
      S.ui.langs = Object.assign(defaultUi().langs, (p.u && p.u.langs) || {});
      S.mode = p.m === "c" ? "contrib" : "expert";
      S.returned = !!p.r;
      if (LANGS.includes(p.l)) S.uiLang = p.l;
      clearRaw();
      S.welcome = false;
    } else {
      // fresh start: show the initial template
      const nav = (navigator.language || "de").slice(0, 2);
      S.uiLang = LANGS.includes(nav) ? nav : "de";
      S.mode = "expert";
      S.returned = false;
      S.data = initialData();
      S.ui = Object.assign(defaultUi(), (window.CUBE_INITIAL && window.CUBE_INITIAL.ui) || {});
      clearRaw();
      S.welcome = true;
    }
    S.dirty = false;
    render();
    validate();
    updateProgress();
  }

  /* =========================================================== drag & drop import */
  function setupDragDrop() {
    const overlay = h("div", { id: "drop-overlay", class: "drop-overlay", "aria-hidden": "true" }, h("div", { class: "drop-box" }));
    document.body.append(overlay);
    let depth = 0;
    const hasFiles = (ev) => ev.dataTransfer && Array.from(ev.dataTransfer.types || []).includes("Files");
    const hide = () => { depth = 0; overlay.classList.remove("show"); };
    document.addEventListener("dragenter", (ev) => {
      if (!hasFiles(ev)) return;
      ev.preventDefault();
      depth++;
      overlay.firstChild.textContent = S.mode === "expert" ? "⤓ " + t("dropHere") : t("dropExpertOnly");
      overlay.classList.toggle("blocked", S.mode !== "expert");
      overlay.classList.add("show");
    });
    document.addEventListener("dragover", (ev) => {
      if (!hasFiles(ev)) return;
      ev.preventDefault();   // without this the browser would open the file and the work would be lost
      ev.dataTransfer.dropEffect = S.mode === "expert" ? "copy" : "none";
    });
    document.addEventListener("dragleave", (ev) => { if (hasFiles(ev) && --depth <= 0) hide(); });
    document.addEventListener("drop", async (ev) => {
      if (!hasFiles(ev)) return;
      ev.preventDefault();
      hide();
      if (S.mode !== "expert") { toast(t("dropExpertOnly"), true); return; }
      const files = Array.from(ev.dataTransfer.files || []);
      const f = files.find((x) => /\.(ya?ml|json)$/i.test(x.name)) || files[0];
      if (!f) return;
      if (!/\.(ya?ml|json)$/i.test(f.name)) { toast(t("dropWrongType", { name: f.name }), true); return; }
      if (mayDiscard()) importYamlText(await f.text());
    });
  }

  /* =========================================================== init */
  function init() {
    initAjv();
    addDatalists();
    setupDragDrop();
    window.addEventListener("hashchange", loadFromHash);
    loadFromHash();
  }

  // small test hook for automated tests
  window.CubeEditor = { editor: EDITOR, repoFromLocation, issueUrl, render: () => render(), state: S, exportData, toYaml, validate: () => { validate(); return S.issues; }, encodePayload, decodeHash, importYamlText, linkFor };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
