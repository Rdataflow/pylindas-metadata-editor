/*
 * Metablix – editor for pylindas cube descriptions (description.yml). Name: meta + Blitz.
 * Plain JavaScript, no build step. Depends on: js-yaml (window.jsyaml),
 * Ajv 2020 (window.ajv2020), js/version.js, js/schema.js, js/i18n.js, js/lindas.js.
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

  // offline fallback when the unit list from LINDAS cannot be loaded
  const UNIT_SUGGESTIONS = ["NUM", "PERCENT", "UNITLESS", "PPM", "GM", "KiloGM", "TONNE", "KiloTONNE", "MegaTONNE",
    "M", "KiloM", "M2", "HA", "KiloM2", "M3", "L", "DEG_C", "KiloW", "MegaW", "KiloW-HR", "MegaW-HR", "GigaW-HR",
    "TeraW-HR", "MicroGM-PER-M3", "MilliGM-PER-L", "YR", "DAY", "HR", "CCY_CHF", "CCY_EUR", "CCY_USD"];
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
      { key: "Publisher", type: "orgs", req: true, max: 1 },   // opendata.swiss profile: exactly one
      { key: "Creator", type: "orgs", req: true, max: 1 },     // LINDAS practice: exactly one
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
    folded: new Set(),        // chapters the user has folded (keys like "expert:general"); not part of links
    welcome: false            // show the "how it works" card
  };
  const rawText = {};         // path -> text typed in raw YAML boxes
  const rawErr = {};          // path -> YAML parse error
  const dateErr = {};         // path -> text of a date field that could not be read
  let askedUnits = [];        // fields rendered in "Your part" (for progress)

  // A new, empty description: both publication checkboxes on by default.
  const newDescription = () => ({ Visualize: true, Opendataswiss: true });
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
      "# pylindas cube description – created with Metablix\n";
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
      delete S.ui.suggested;            // suggestions belong to the description they were made for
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
      refreshIssueLink();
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
  function scheduleValidate() { clearTimeout(valTimer); valTimer = setTimeout(() => { validate(); updateProgress(); }, 50); }
  function setValue(path, v) {
    setIn(S.data, segsOf(path), v);
    if (unsuggest(path)) { changed(true); return; }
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

  // cube.link profile-opendataswiss wants dcterms:identifier = ^[A-Z0-9-_]+@[A-Z0-9-_]+$ (flag i). The CKAN endpoint
  // (zazuko/trifid, packages/ckan) appends "@<last segment of the creator IRI>" when the identifier has no "@",
  // so both "name" and "name@organisation" are fine, as long as only these characters are used.
  const IDENTIFIER_RE = /^[A-Z0-9_-]+(@[A-Z0-9_-]+)?$/i;
  const SLUG_RE = /^[A-Z0-9_-]+$/i;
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
    // LINDAS checks the cube.link profiles opendataswiss and visualize together:
    // exactly one publisher (dcterms:publisher, maxCount 1); in practice exactly one creator (LINDAS team)
    for (const k of ["Publisher", "Creator"]) {
      const n = Array.isArray(data[k]) ? data[k].filter(Boolean).length : null;
      if (n !== null && n !== 1) add("/" + k, "error", t("err_exactlyOne_" + k, { n }));
    }
    // dcterms:identifier = Identifier: cube.link opendataswiss pattern ^[A-Z0-9-_]+@[A-Z0-9-_]+$ (case-insensitive)
    if (typeof data.Identifier === "string" && data.Identifier) {
      if (!IDENTIFIER_RE.test(data.Identifier)) add("/Identifier", "error", t("err_identifier"));
      else if (!data.Identifier.includes("@")) {
        // CKAN will append the creator's slug: it must fit the pattern too
        const cr = Array.isArray(data.Creator) && data.Creator.find((o) => o && o.IRI);
        const slug = cr ? String(cr.IRI).replace(/[/#]+$/, "").split(/[/#]/).pop() : "";
        if (slug && !SLUG_RE.test(slug)) add("/Identifier", "warn", t("warn_identifierSlug", { slug }));
      }
    }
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
      // a measure needs a unit (Cube Creator manual, "Unit": every measurement dimension needs to provide a unit)
      if (d["dimension-type"] === "Measure Dimension" && !d.unit) add(ptr(base.concat("unit")), "error", t("err_measureUnit"));
      // geographic shapes come only from shared dimensions, i.e. columns whose values are addresses (URI)
      const dk2 = d["data-kind"];
      if (dk2 && typeof dk2 === "object" && dk2.type === "spatial-shape" && d.datatype && d.datatype !== "URI")
        add(ptr(base.concat("data-kind")), "warn", t("warn_shapeNotUri"));
      const tc = temporalCheck(d);
      if (tc === "error") add(ptr(base.concat("data-kind")), "error", t("err_temporalUnit"));
      if (tc === "warn") add(ptr(base.concat("data-kind")), "warn", t("warn_temporalPylindas"));
      spaceWarn(ptr(base.concat("path")), d.path);
      if (typeof d.unit === "string" && /\s/.test(d.unit)) add(ptr(base.concat("unit")), "warn", t("warn_unit"));
      else if (typeof d.unit === "string" && unitsLoaded && !unitsLoaded.units.some((u) => u.id === d.unit))
        add(ptr(base.concat("unit")), "warn", t("warn_unitUnknown"));
    }
    if (S.mode === "expert") {
      const cols = new Set((S.ui.suggested || []).map((p) => ptr(segsOf(p).slice(0, 2))));
      for (const c of cols) add(c, "warn", "✎ " + t("warn_suggested"));
    }
    for (const p in rawErr) if (rawErr[p]) add(p, "error", t("yamlError", { msg: rawErr[p] }));
    for (const p in dateErr) if (dateErr[p]) add(p, "error", t("err_date", { format: t("datePlaceholder") }));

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
  // visible on screen? (content of a closed <details> is hidden, but newer browsers still give it an offsetParent)
  const isShown = (el) => (typeof el.checkVisibility === "function" ? el.checkVisibility() : el.offsetParent !== null);
  // like findTarget, but also finds elements inside folded chapters
  function findAny(path) {
    let segs = segsOf(path);
    while (true) {
      const el = document.querySelector('[data-path="' + CSS.escape(segs.length ? ptr(segs) : "/") + '"]');
      if (el) return el;
      if (!segs.length) return null;
      segs = segs.slice(0, -1);
    }
  }
  function openAncestors(el) {
    for (let d = el.closest("details"); d; d = d.parentElement ? d.parentElement.closest("details") : null) d.open = true;
  }
  function findTarget(path) {
    let segs = segsOf(path);
    while (true) {
      const p = segs.length ? ptr(segs) : "/";
      const el = document.querySelector('[data-path="' + CSS.escape(p) + '"]');
      if (el && isShown(el)) return el;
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
    updateIndexCounts();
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
      actions.append(h("button", { type: "button", class: "btn", title: t("downloadYaml"), onclick: downloadYaml }, "⤓ " + t("downloadYamlShort")),
        h("button", { type: "button", class: "btn", onclick: copyYaml }, "⧉ " + t("copyYaml")),
        h("button", { type: "button", class: "btn primary", onclick: openSendBack }, "✔ " + t("sendBack")));
    } else {
      actions.append(h("button", { type: "button", class: "btn", title: t("downloadYaml"), onclick: downloadYaml }, "⤓ " + t("downloadYamlShort")),
        h("button", { type: "button", class: "btn", onclick: copyYaml }, "⧉ " + t("copyYaml")),
        h("button", { type: "button", class: "btn primary", onclick: openShare }, "➦ " + t("share")));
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
    let el = findTarget(path);
    if (!el) {
      const hidden = findAny(path);
      if (!hidden) return;
      openAncestors(hidden);
      showIssues();
      el = findTarget(path) || hidden;
    }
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
    if (S.mode === "expert" && suggested(path)) {
      wrap.classList.add("suggested");
      head.append(h("span", { class: "sugg-badge", title: t("suggestionTitle") }, "✎ " + t("suggestion")));
    }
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
      disabled: viaRule, onclick: (ev) => { ev.preventDefault(); toggleAsk(path); }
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
      case "date": control = dateControl(path, v, ro, inputId); break;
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
      case "unit": control = unitControl(path, v, ro, inputId); break;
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
      case "orgs": control = listControl(path, v, ro, "org", def.max); break;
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
    if (!ro) box.append(h("div", { class: "ml-tools" }, h("button", { type: "button", class: "btn small termdat-btn",
      title: t("termdatTitle"), onclick: () => openTermdat(path, langs) }, "文A " + t("termdatButton"))));
    return box;
  }

  /* ---------- translation suggestions from TERMDAT (js/termdat.js): the filled languages of a field are searched,
     the empty ones get suggestions. Only the field's text and language codes leave the browser. */
  async function openTermdat(path, langs) {
    const T = window.TERMDAT;
    const v = getIn(S.data, segsOf(path)) || {};
    const order = [S.uiLang].concat(LANGS).filter((l, i, a) => a.indexOf(l) === i);
    const texts = {};
    for (const l of order) if (v[l] && String(v[l]).trim()) texts[l] = String(v[l]).trim();
    const targets = langs.filter((l) => LANGS.includes(l) && !(v[l] && String(v[l]).trim()));
    const body = h("div", { class: "termdat" });
    const dlg = dialog(t("termdatHeading"), body);
    const src = T.sources(texts);
    if (!Object.keys(texts).length) { body.append(h("p", null, t("termdatNeedText"))); return dlg; }
    if (!Object.keys(src).length) { body.append(h("p", null, t("termdatTooLong", { n: T.MAX_TEXT }))); return dlg; }
    if (!targets.length) { body.append(h("p", null, t("termdatAllFilled"))); return dlg; }
    const terms = Object.keys(src).map((l) => l.toUpperCase() + " «" + src[l] + "»").join(", ");
    const result = h("div", { class: "termdat-result" });
    body.append(result, h("p", { class: "small" }, t("termdatNote")));
    // exact first; when it finds nothing, the search for entries containing the term follows by itself
    async function run(mode, auto) {
      result.textContent = "";
      if (auto) result.append(h("p", null, t("termdatNone") + " " + t("termdatAuto")));
      result.append(h("p", { class: "small" }, t(mode === "contains" ? "termdatSearchingContains" : "termdatSearching", { terms })));
      const status = h("p", { class: "small", role: "status" }, mode === "contains" ? "⏳ " + t("termdatSlow") : "…");
      result.append(status);
      let entries;
      try { entries = await T.suggest(src, targets, mode); }
      catch (e) {
        console.warn("TERMDAT via LINDAS:", e);
        status.replaceWith(h("p", { class: "msg warn" }, "⚠ " + t("termdatUnreachable"), " ",
          h("a", { href: "https://www.termdat.bk.admin.ch/", target: "_blank", rel: "noopener" }, "termdat.bk.admin.ch")));
        return;
      }
      if (mode !== "contains" && !entries.length) return run("contains", true);
      status.replaceWith(h("p", { class: entries.length ? "small" : null }, entries.length ? t("termdatFound", { n: entries.length }) : t(mode === "contains" ? "termdatNoneContains" : "termdatNone")));
      if (entries.length) result.append(list(entries));
      if (mode !== "contains") {
        result.append(h("p", null, h("button", { type: "button", class: "btn small termdat-more", onclick: () => run("contains") }, "🔎 " + t("termdatContains"))));
      }
    }
    function list(entries) {
      const ul = h("ul", { class: "termdat-list" });
      for (const e of entries) {
        const rows = h("div", { class: "termdat-rows" });
        for (const l of targets) {
          for (const name of e.names[l] || []) {
            const take = h("button", { type: "button", class: "btn small" }, t("termdatApply"));
            take.onclick = () => {
              setValue(path + "/" + l, name);
              const input = document.querySelector('[data-path="' + CSS.escape(path + "/" + l) + '"]');
              if (input) input.value = name;
              take.disabled = true; take.textContent = "✓ " + t("termdatApplied");
            };
            rows.append(h("div", { class: "termdat-row" }, h("span", { class: "lang" }, l.toUpperCase()), h("span", { lang: l }, name), take));
          }
        }
        const known = Object.keys(src).map((l) => (e.names[l] || [])[0]).filter(Boolean)[0];
        ul.append(h("li", null,
          h("div", { class: "termdat-meta small" }, known ? h("strong", null, known) : null, known ? " · " : null,
            t(e.validated ? "termdatValidated" : "termdatInProgress"), " · ",
            h("a", { href: e.url || "https://www.termdat.bk.admin.ch/", target: "_blank", rel: "noopener" }, t("termdatOpen"))),
          rows));
      }
      return ul;
    }
    await run("exact");
    return dlg;
  }


  /* ---------- unit: searchable list of QUDT units from LINDAS PROD (search by code or name) */
  const UNIT_MAX_OPTIONS = 60;
  const UNIT_RETRY_MS = 60000;                   // after a failed load, use the offline list for a minute
  const unitCache = {};                         // lang -> {promise, failedAt}
  function loadUnits(lang) {
    const c = unitCache[lang];
    if (c && !(c.failedAt && Date.now() - c.failedAt > UNIT_RETRY_MS)) return c.promise;
    const entry = { failedAt: 0 };
    entry.promise = window.LINDAS.listUnits(window.LINDAS.ENDPOINTS.PROD.url, lang)
      .then((units) => (units.length ? { units, offline: false } : Promise.reject(new Error("empty unit list"))))
      .catch((e) => {
        console.warn("unit list from LINDAS unavailable:", e);
        entry.failedAt = Date.now();
        return { units: UNIT_SUGGESTIONS.map((id) => ({ id, label: "", labelEn: "", symbol: "", currency: id.startsWith("CCY_") })), offline: true };
      });
    unitCache[lang] = entry;
    return entry.promise;
  }
  let unitsLoaded = null;                       // {lang, units} once a list from LINDAS is loaded (for validation)
  const unitLabel = (u) => u.label || u.labelEn || "";
  function filterUnits(units, q) {
    q = q.trim().toLowerCase();
    if (!q) return units.slice(0, UNIT_MAX_OPTIONS);
    const scored = [];
    for (const u of units) {
      const id = u.id.toLowerCase(), lab = (u.label || "").toLowerCase(), en = (u.labelEn || "").toLowerCase();
      const sym = (u.symbol || "").toLowerCase();
      const code = u.currency ? id.replace(/^ccy_/, "") : "";   // a currency is also found by its plain code (chf)
      let score = -1;
      if (id === q || sym === q || code === q) score = 0;
      else if (id.startsWith(q) || code.startsWith(q)) score = 1;
      else if (lab.startsWith(q) || en.startsWith(q) || (sym && sym.startsWith(q))) score = 2;
      else if (id.includes(q)) score = 3;
      else if (lab.includes(q) || en.includes(q)) score = 4;
      if (score >= 0) scored.push([score, u]);
    }
    scored.sort((a, b) => a[0] - b[0] || a[1].id.length - b[1].id.length || a[1].id.localeCompare(b[1].id));
    return scored.slice(0, UNIT_MAX_OPTIONS).map((x) => x[1]);
  }
  function unitControl(path, v, ro, inputId) {
    const listId = inputId + "-list";
    const hint = h("div", { class: "unit-hint", "aria-live": "polite" });
    const list = h("ul", { id: listId, class: "combo-list", role: "listbox", hidden: true });
    let options = [], active = -1, units = null, offline = false, typed = false;
    const input = h("input", { id: inputId, type: "text", value: v == null ? "" : String(v), disabled: ro, "data-path": path,
      role: "combobox", "aria-autocomplete": "list", "aria-expanded": "false", "aria-controls": listId, autocomplete: "off",
      placeholder: t("unitPlaceholder") });
    const showHint = () => {
      const val = input.value.trim();
      const u = units && units.find((x) => x.id === val);
      hint.textContent = u && unitLabel(u) ? "= " + unitLabel(u) + (u.symbol && u.symbol !== u.id ? " (" + u.symbol + ")" : "") : "";
    };
    const close = () => { list.hidden = true; input.setAttribute("aria-expanded", "false"); input.removeAttribute("aria-activedescendant"); active = -1; };
    const choose = (u) => { input.value = u.id; setValue(path, u.id); close(); showHint(); };
    const setActive = (i) => {
      const items = list.querySelectorAll("[role=option]");
      items.forEach((el, k) => el.setAttribute("aria-selected", k === i ? "true" : "false"));
      active = i;
      if (items[i]) { input.setAttribute("aria-activedescendant", items[i].id); items[i].scrollIntoView({ block: "nearest" }); }
    };
    const draw = () => {
      list.textContent = "";
      if (!units) { list.append(h("li", { class: "combo-note" }, t("unitsLoading"))); }
      else {
        if (offline) list.append(h("li", { class: "combo-note" }, t("unitsOffline")));
        options = filterUnits(units, typed ? input.value : "");   // the whole list until the user types
        options.forEach((u, i) => {
          list.append(h("li", { id: listId + "-" + i, role: "option", "aria-selected": "false", class: "combo-option",
            onmousedown: (ev) => { ev.preventDefault(); choose(u); } },
            h("span", { class: "combo-id" }, u.id),
            h("span", { class: "combo-symbol" }, u.symbol || ""),
            unitLabel(u) ? h("span", { class: "combo-label" }, unitLabel(u)) : null,
            u.currency ? h("span", { class: "combo-badge" }, t("unitCurrency")) : null));
        });
        if (!options.length) list.append(h("li", { class: "combo-note" }, t("unitsNoMatch")));
      }
      list.hidden = false;
      input.setAttribute("aria-expanded", "true");
      active = -1;
    };
    const open = () => {
      if (ro) return;
      draw();
      const lang = S.uiLang;
      loadUnits(lang).then((res) => {
        if (!units || offline || !res.offline) { units = res.units; offline = res.offline; }
        if (!offline) { unitsLoaded = { lang, units }; scheduleValidate(); }
        if (document.activeElement === input) draw();
        showHint();
      });
    };
    input.addEventListener("focus", () => { typed = false; open(); });
    input.addEventListener("input", () => { typed = true; setValue(path, input.value.trim()); if (units) draw(); else open(); showHint(); });
    input.addEventListener("blur", () => setTimeout(close, 100));
    input.addEventListener("keydown", (ev) => {
      if (list.hidden && (ev.key === "ArrowDown" || ev.key === "ArrowUp")) { open(); ev.preventDefault(); return; }
      if (ev.key === "ArrowDown") { setActive(Math.min(active + 1, options.length - 1)); ev.preventDefault(); }
      else if (ev.key === "ArrowUp") { setActive(Math.max(active - 1, 0)); ev.preventDefault(); }
      else if (ev.key === "Enter" && !list.hidden && active >= 0 && options[active]) { choose(options[active]); ev.preventDefault(); }
      else if (ev.key === "Escape" && !list.hidden) { close(); ev.preventDefault(); }
    });
    // show the name of an already filled-in unit once the list is there (loaded in the background)
    if (v) loadUnits(S.uiLang).then((res) => { if (!units || (offline && !res.offline)) { units = res.units; offline = res.offline; } showHint(); });
    return h("div", { class: "combo" }, input, list, hint);
  }

  /* ---------- dates: shown in the Swiss way DD.MM.YYYY in every interface language, stored as YYYY-MM-DD.
     The browser's own date field follows the browser's language, not the page's, so a text field is used,
     with a calendar button (native picker) next to it. */
  const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})/;
  function formatDate(iso) {
    const m = typeof iso === "string" ? ISO_DATE.exec(iso) : null;
    if (!m) return iso == null ? "" : String(iso);            // not a date we know: show it as it is
    return m[3] + "." + m[2] + "." + m[1];
  }
  // -> "YYYY-MM-DD", "" for an empty field, or null if the text is not a valid date.
  // Accepts day, month, year in this order with any of . / - or space, 2-digit years (→ 20xx), and ISO dates.
  function parseDate(text) {
    const s = text.trim();
    if (!s) return "";
    let y, mo, d;
    let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
    if (m) { y = +m[1]; mo = +m[2]; d = +m[3]; }
    else {
      m = /^(\d{1,2})[.\/\- ]\s*(\d{1,2})[.\/\- ]\s*(\d{2}|\d{4})$/.exec(s);
      if (!m) return null;
      d = +m[1]; mo = +m[2]; y = m[3].length === 2 ? 2000 + +m[3] : +m[3];
    }
    const dt = new Date(Date.UTC(y, mo - 1, d));
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;   // e.g. 31.02.
    return String(y).padStart(4, "0") + "-" + String(mo).padStart(2, "0") + "-" + String(d).padStart(2, "0");
  }
  function dateControl(path, v, ro, inputId) {
    const text = h("input", { id: inputId, type: "text", inputmode: "numeric", autocomplete: "off", disabled: ro, "data-path": path,
      class: "date-text", placeholder: t("datePlaceholder"),
      value: path in dateErr ? dateErr[path] : formatDate(v) });
    const picker = h("input", { type: "date", class: "date-picker", tabindex: "-1", "aria-hidden": "true",
      value: typeof v === "string" && ISO_DATE.test(v) ? v.slice(0, 10) : "" });
    const commit = (iso) => {
      delete dateErr[path];
      setValue(path, iso || undefined);
      picker.value = iso || "";
    };
    text.addEventListener("input", () => {
      const iso = parseDate(text.value);
      if (iso !== null) commit(iso);
      else if (path in dateErr) { dateErr[path] = text.value; scheduleValidate(); }   // already flagged: keep the message current
    });
    text.addEventListener("blur", () => {
      const iso = parseDate(text.value);
      if (iso === null) { dateErr[path] = text.value; scheduleValidate(); }    // only complain once the field is left
      else { commit(iso); text.value = formatDate(iso); }
    });
    picker.addEventListener("change", () => {
      if (!picker.value) return;
      text.value = formatDate(picker.value);
      commit(picker.value);
    });
    const button = ro ? null : h("button", { type: "button", class: "icon date-button", title: t("dateCalendar"), "aria-label": t("dateCalendar"),
      onclick: () => {
        try { if (typeof picker.showPicker === "function") { picker.showPicker(); return; } } catch (e) { /* fall through */ }
        picker.focus(); picker.click();
      } }, "📅");
    return h("div", { class: "date-field" }, text, picker, button);
  }

  function dataKindControl(path, v, ro, inputId) {
    const obj = v && typeof v === "object" ? v : {};
    const box = h("div", { class: "inline" });
    const sel = h("select", { id: inputId, disabled: ro, "data-path": path, onchange: (ev) => {
      const tp = ev.target.value;
      if (!tp) setIn(S.data, segsOf(path), undefined);
      else setIn(S.data, segsOf(path), tp === "temporal" ? { type: tp, unit: obj.unit || "" } : { type: tp });
      unsuggest(path);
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

  // Lists of organisations (IRI only) and themes. With max 1 (Publisher, Creator) there is always exactly one IRI
  // field, without add/remove. Older data with more entries shows them all, with remove buttons, plus the error.
  // A "Name" from older files is kept in the data but not shown: LINDAS only needs the IRI.
  function listControl(path, v, ro, kind, max) {
    const arr = Array.isArray(v) ? v : [];
    const box = h("div", { class: "list" });
    const count = arr.filter((x) => x != null).length;
    const single = max === 1 && count <= 1;
    const row = (item, i, removable) => {
      const ip = path + "/" + i;
      const r = h("div", { class: "list-row", "data-path": ip });
      const iriId = nextId();
      r.append(h("div", { class: "cell grow" },
        h("label", { for: iriId, class: "small" }, fLabel(kind + ".IRI")),
        h("input", { id: iriId, type: "url", value: (item && item.IRI) || "", disabled: ro, "data-path": ip + "/IRI",
          list: kind === "theme" ? "theme-list" : null,
          placeholder: kind === "org" ? "https://register.ld.admin.ch/opendataswiss/org/…" : THEME_BASE + "…",
          oninput: (ev) => setValue(ip + "/IRI", ev.target.value.trim()) })));
      if (removable && !ro) r.append(h("button", { type: "button", class: "icon", title: t("remove"), "aria-label": t("remove"),
        onclick: () => { const a = getIn(S.data, segsOf(path)); a.splice(i, 1); if (!a.length) setIn(S.data, segsOf(path), undefined); changed(true); } }, "✕"));
      return r;
    };
    if (single) {
      const i = Math.max(0, arr.findIndex((x) => x != null));
      box.append(row(arr[i], i, false));
      return box;
    }
    arr.forEach((item, i) => { if (item != null) box.append(row(item, i, true)); });
    if (!ro && !(max && count >= max)) box.append(h("button", { type: "button", class: "btn small", onclick: () => {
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
    return chapter(sec.id, ctx, h("h2", null, t("sec_" + sec.id)), body);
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

  /* a chapter (section) as a foldable card; the fold state is kept per view while the page is open */
  function chapter(id, ctx, heading, ...content) {
    const path = typeof content[content.length - 1] === "string" ? content.pop() : null;
    const key = ctx.part + ":" + id;
    const det = h("details", { class: "card chapter", id: "chap-" + ctx.part + "-" + id, "data-chapter": id, "data-path": path,
      "data-fold-key": key, open: !S.folded.has(key) },
      h("summary", { class: "chapter-head" }, heading), h("div", { class: "chapter-body" }, ...content));
    det.addEventListener("toggle", () => { if (det.open) S.folded.delete(key); else S.folded.add(key); showIssues(); });
    return det;
  }
  // which chapter a field path belongs to (for the problem counts in the index)
  function chapterOf(path) {
    const top = segsOf(path)[0];
    if (top === "dimensions") return "dimensions";
    for (const sec of SECTIONS) if (sec.fields && sec.fields.some((f) => f.key === top)) return sec.id;
    return "general";
  }
  /* index of the chapters shown in a view, with the number of problems per chapter */
  function chapterIndex(container, part) {
    const chapters = [...container.querySelectorAll(":scope > details.chapter, :scope > .yourpart > details.chapter")];
    if (chapters.length < 2) return null;
    const nav = h("nav", { class: "card chapter-index", "aria-label": t("indexTitle") }, h("span", { class: "index-title" }, t("indexTitle")));
    const ol = h("ol");
    for (const c of chapters) {
      const id = c.dataset.chapter;
      ol.append(h("li", null, h("a", { href: "#" + c.id, "data-index-chapter": id, onclick: (ev) => {
        ev.preventDefault();                 // keep the editor link in the address bar
        c.open = true;
        c.scrollIntoView({ behavior: "smooth", block: "start" });
      } }, t("sec_" + id), h("span", { class: "index-count", "data-count-chapter": id }))));
    }
    nav.append(ol);
    return nav;
  }
  function updateIndexCounts() {
    const counts = {};
    for (const is of S.issues) if (is.level === "error") counts[chapterOf(is.path)] = (counts[chapterOf(is.path)] || 0) + 1;
    document.querySelectorAll("[data-count-chapter]").forEach((el) => {
      const n = counts[el.dataset.countChapter] || 0;
      el.textContent = n ? String(n) : "";
      el.title = n ? t("problems", { n }) : "";
    });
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
      for (let def of DIM_FIELDS) {
        if (def.showIf && !def.showIf(dim)) continue;
        if (def.key === "unit") def = Object.assign({}, def, { req: dim["dimension-type"] === "Measure Dimension" });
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
        if (S.mode === "expert" && dimSuggestions(dpath).length) {
          tools.append(h("button", { type: "button", class: "btn small sugg-accept", title: t("acceptSuggestionsTitle"),
            onclick: () => { for (const sp of dimSuggestions(dpath)) unsuggest(sp); changed(true); } }, "✓ " + t("acceptSuggestions")));
        }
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
    return chapter("dimensions", ctx, h2, h("div", { class: "msgs" }), body, "/dimensions");
  }

  function rewriteDimPaths(oldK, newK) {
    const oldP = ptr(["dimensions", oldK]), newP = ptr(["dimensions", newK]);
    const fix = (p) => (p === oldP || p.startsWith(oldP + "/") ? newP + p.slice(oldP.length) : p);
    S.ui.highlight = S.ui.highlight.map(fix);
    if (S.ui.suggested) S.ui.suggested = S.ui.suggested.map(fix);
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
    removeDim(k);
    changed(true);
  }
  // remove a column with its marks (no question, no redraw)
  function removeDim(k) {
    delete S.data.dimensions[k];
    const p = ptr(["dimensions", k]);
    S.ui.highlight = S.ui.highlight.filter((x) => !(x === p || x.startsWith(p + "/")));
    unsuggest(p);
  }
  // technical name (path) for a column: lower case, no accents, words joined by "-"
  const pathFromName = (name) => name.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  // a path no other column uses yet ("value", "value-2", …); "column" if the name has no usable letters
  function uniquePath(p) {
    const used = new Set(Object.values(S.data.dimensions || {}).map((d) => d && d.path));
    const base = p || "column";
    let cand = base, n = 2;
    while (used.has(cand)) cand = base + "-" + n++;
    return cand;
  }

  async function addDim() {
    const name = await promptDialog(t("addDimension"), t("newDimPrompt"));
    if (!name) return;
    if (!S.data.dimensions || typeof S.data.dimensions !== "object") S.data.dimensions = {};
    if (name in S.data.dimensions) { toast(t("dimExists"), true); return; }
    S.data.dimensions[name] = { name: {}, description: {}, path: uniquePath(pathFromName(name)) };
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
  // GitHub answers "414 URI Too Long" above its limit (browsers accept far more). Measured on 2026-12-20:
  // an issues/new address of 8,093 characters opened, one of 10,093 got 414. 8,000 keeps a small margin.
  const ISSUE_URL_MAX = 8000;
  // keep the "Report a problem" link in step with the current editor link (called whenever the address changes)
  function refreshIssueLink() {
    const a = document.getElementById("report-issue");
    const url = issueUrl("bug");
    if (a && url) { a.href = url; a.dataset.linkOmitted = issueLinkOmitted(url) ? "1" : ""; }
  }
  // the editor link did not fit into the issue address (see issueUrl)
  const issueLinkOmitted = (url) => !!url && !new URL(url).searchParams.has("link");
  // "Report a problem": if the link had to be left out, put it on the clipboard so it can be pasted into the form
  function onReportIssueClick(ev) {
    if (ev.currentTarget.dataset.linkOmitted !== "1") return;
    const link = location.href;
    const done = () => toast(t("issueLinkCopied"));
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(link).then(done, () => toast(t("issueLinkTooLong"), true));
      else toast(t("issueLinkTooLong"), true);
    } catch (e) { toast(t("issueLinkTooLong"), true); }
  }
  function issueUrl(kind) {
    const repo = repository();
    if (!repo) return null;
    const base = "https://github.com/" + repo + "/issues/new";
    if (kind === "feature") return base + "?template=feature_request.yml";
    // Pre-filled: the current editor link (it holds view, language, version and content; the form asks the
    // reporter to confirm it contains no confidential data) and the browser with the editor version.
    // A link that would make the address too long for GitHub is left out; the reporter can still paste it.
    const browser = navigator.userAgent + " · Editor " + versionText();
    const withLink = base + "?" + new URLSearchParams({ template: "bug_report.yml", link: location.href, browser }).toString();
    if (withLink.length <= ISSUE_URL_MAX) return withLink;
    return base + "?" + new URLSearchParams({ template: "bug_report.yml", browser }).toString();
  }

  /* =========================================================== page rendering */
  function render() {
    // remember which chapters are folded right now (the "toggle" event arrives asynchronously)
    document.querySelectorAll("details.chapter[data-fold-key]").forEach((d) => {
      if (d.open) S.folded.delete(d.dataset.foldKey); else S.folded.add(d.dataset.foldKey);
    });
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
      h("div", { class: "brand" }, h("img", { class: "logo", src: "img/metablix.svg", alt: "", width: 48, height: 48 }),
        h("div", { class: "brand-text" }, h("div", { class: "title" }, t("appTitle")), h("div", { class: "tagline" }, t("appTagline")))),
      h("div", { class: "header-tools" },
        h("span", { class: "mode-badge " + S.mode }, S.mode === "expert" ? t("modeExpert") : t("modeContrib")), langSel));

    if (S.returned && S.mode === "expert") app.append(h("div", { class: "banner" }, "↩ " + t("returnedBanner")));

    if (S.mode === "expert") renderExpert(app);
    else renderContrib(app);

    // footer
    $("#footer").textContent = "";
    $("#footer").append(
      h("span", null, h("span", { "aria-hidden": "true" }, "🕶 "), t("footer", { v: SCHEMA_VERSION })), " · ",
      h("a", { href: "#", id: "privacy-link", onclick: (ev) => { ev.preventDefault(); openPrivacy(); } }, t("privacyLink")), " · ",
      h("button", { type: "button", class: "link", onclick: () => { S.mode = S.mode === "expert" ? "contrib" : "expert"; changed(true); window.scrollTo(0, 0); } },
        S.mode === "expert" ? t("modeContrib") : t("modeExpert")),
      " · ", versionLink());
    const bug = issueUrl("bug"), idea = issueUrl("feature");
    if (bug) $("#footer").append(" · ", h("a", { id: "report-issue", href: bug, target: "_blank", rel: "noopener",
      "data-link-omitted": issueLinkOmitted(bug) ? "1" : "", onclick: onReportIssueClick }, t("reportIssue")),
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
    const fileInput = h("input", { type: "file", accept: ".yml,.yaml,.json,.csv", hidden: true, onchange: async (ev) => {
      const f = ev.target.files[0]; ev.target.value = "";
      if (f) openFile(f);
    } });
    app.append(h("div", { class: "toolbar" },
      fileInput,
      h("button", { type: "button", class: "btn", title: t("btnOpenTitle"), onclick: () => fileInput.click() }, "🗁 " + t("importYaml")),
      h("button", { type: "button", class: "btn", onclick: openPaste }, "⎘ " + t("pasteYaml")),
      h("button", { type: "button", class: "btn", onclick: openLindas }, "⌕ " + t("importLindas")),
      h("button", { type: "button", class: "btn", title: t("btnExampleTitle"), onclick: loadRandomExample }, "⚄ " + t("loadExample")),
      h("button", { type: "button", class: "btn", title: t("btnClearTitle"), onclick: () => {
        if (!mayDiscard()) return;
        S.data = newDescription(); S.ui = defaultUi(); S.returned = false; clearRaw(); changed(true); S.dirty = false;
      } }, "⌫ " + t("newEmpty")),
      h("span", { class: "spacer" }),
      h("button", { type: "button", class: "btn", onclick: openSettings }, "⚙ " + t("btnSettings"))));
    if (S.welcome) {
      app.append(h("section", { class: "card welcome" },
        h("h2", null, t("welcomeTitle"), h("span", { class: "spacer" }),
          h("button", { type: "button", class: "icon", title: t("close"), "aria-label": t("close"), onclick: () => { S.welcome = false; render(); } }, "✕")),
        h("p", { html: t("welcomeText") })));
    }
    const ctx = { filter: () => true, collect: false, isMain: true, part: "expert" };
    const chapters = h("div", { class: "chapters" });
    for (const sec of SECTIONS) { const el = renderSection(sec, ctx); if (el) chapters.append(el); }
    const index = chapterIndex(chapters, "expert");
    if (index) app.append(index);
    app.append(...chapters.childNodes);
  }

  function renderContrib(app) {
    const intro = h("section", { class: "card intro" });
    intro.append(h("h1", null, contribTitle()));
    intro.append(h("p", { class: "message" }, contribMessage()));
    intro.append(h("p", { class: "muted" }, t("yourPartIntro")));
    intro.append(h("div", { id: "progress", class: "progress" }, h("div", { class: "bar" }, h("span")), h("div", { class: "label" })));
    app.append(intro);

    const mine = h("div", { class: "yourpart" }, h("h2", { class: "part-title" }, "✎ " + t("yourPart")));
    const ctxMine = { filter: (p) => isAsked(p), collect: true, isMain: true, part: "mine" };
    let n = 0;
    for (const sec of SECTIONS) { const el = renderSection(sec, ctxMine); if (el) { mine.append(el); n++; } }
    if (!n) mine.append(h("p", { class: "muted" }, t("nothingAsked")));
    const index = chapterIndex(mine, "mine");
    if (index) mine.insertBefore(index, mine.children[1]);
    app.append(mine);

    const ctxOther = { filter: (p) => !isAsked(p), collect: false, isMain: false, part: "others" };
    const det = h("details", { class: "others" }, h("summary", null, S.ui.othersEditable ? t("everythingElseEditable") : t("everythingElse")));
    for (const sec of SECTIONS) { const el = renderSection(sec, ctxOther); if (el) det.append(el); }
    det.addEventListener("toggle", showIssues);
    app.append(det);
  }

  /* =========================================================== dialogs */
  function dialog(title, body, buttons) {
    // a dialog closed just before is removed only in its (later) close event: drop it now, so there is
    // never more than one dialog in the page
    for (const old of document.querySelectorAll("dialog.dlg:not([open])")) old.remove();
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
  // the one question before a service outside the federal administration is used (once per user, kept in the browser)
  function askServiceConsent(service) {
    return new Promise((resolve) => {
      const key = "privacy_" + service.id + "_name", name = t(key) === key ? service.hosts[0] : t(key);
      const dlg = dialog(t("consentTitle"),
        h("div", null, h("p", null, t("consentText", { service: name, host: service.hosts[0] })),
          h("p", { class: "small" }, t("consentSession"))),
        [h("button", { class: "btn", value: "cancel", formnovalidate: true }, t("consentNo")),
         h("button", { class: "btn primary", value: "ok" }, t("consentYes"))]);
      dlg.addEventListener("close", () => resolve(dlg.returnValue === "ok"));
    });
  }
  // full privacy statement (PRIVACY.md) in the repository this editor comes from
  const PRIVACY_REPO = "Rdataflow/pylindas-metadata-editor";
  const privacyUrl = () => "https://github.com/" + (repository() || PRIVACY_REPO) + "/blob/main/" + (S.uiLang === "en" ? "PRIVACY.en.md" : "PRIVACY.md");
  function openPrivacy() {
    const fmtDate = (iso) => { try { return new Date(iso).toLocaleDateString(S.uiLang + "-CH"); } catch (e) { return iso.slice(0, 10); } };
    const rows = window.Net.SERVICES.map((s) => {
      const info = window.Net.consentInfo(s.id) || {};
      const when = info.at ? fmtDate(info.at) : "–";
      const consent = s.federal ? t("privacyFederal") : s.hosting ? t("privacyHosting") : s.linkOnly ? t("privacyLinkOnly")
        : info.answer === "yes" ? t("privacyAgreed", { date: when }) : info.answer === "no" ? t("privacyDeclined", { date: when }) : t("privacyAsk");
      return h("tr", null, h("th", { scope: "row" }, t("privacy_" + s.id + "_name"), h("div", { class: "small" }, s.hosts.join(", ")),
          s.policy ? h("div", { class: "small" }, h("a", { href: s.policy, target: "_blank", rel: "noopener" }, t("privacyPolicy") + " ↗")) : null),
        h("td", null, t("privacy_" + s.id + "_when")), h("td", null, t("privacy_" + s.id + "_data")), h("td", null, consent));
    });
    const dlg = dialog(t("privacyTitle"), h("div", { class: "privacy" },
      h("p", null, t("privacyIntro")),
      h("table", { class: "privacy-table" },
        h("thead", null, h("tr", null, h("th", null, t("privacyService")), h("th", null, t("privacyWhen")), h("th", null, t("privacyData")), h("th", null, t("privacyConsent")))),
        h("tbody", null, ...rows)),
      h("p", { class: "small" }, t("privacyRule")),
      h("p", { class: "small" }, t("privacyStorage")),
      h("p", null, h("button", { type: "button", class: "btn small", onclick: (ev) => { window.Net.resetConsents(); ev.target.textContent = "✓ " + t("privacyResetDone"); } }, t("privacyReset"))),
      h("p", null, h("a", { id: "privacy-full", href: privacyUrl(), target: "_blank", rel: "noopener" }, t("privacyFull") + " ↗"))));
    dlg.classList.add("wide");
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
    const btn = h("button", { type: "button", class: "btn", onclick: async () => { await copyText(text, ta); btn.textContent = "✓ " + t("copied"); setTimeout(() => (btn.textContent = "⧉ " + t("copy")), 1500); } }, "⧉ " + t("copy"));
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
      h("p", null, h("button", { type: "button", class: "btn primary", onclick: downloadYaml }, "⤓ " + t("downloadYaml")),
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
    dlg.addEventListener("close", async () => {
      if (dlg.returnValue !== "ok" || !ta.value.trim()) return;
      // a link of this editor (from any address, also an old one that no longer opens) opens its content
      if (/^\s*https?:\/\//.test(ta.value)) {
        const c = await classifyDroppedText(ta.value);
        if (c.kind === "link") { if (mayDiscard()) openLinkHash(c.hash); return; }
        if (c.reason) { toast(t(c.reason), true); return; }
      }
      importYamlText(ta.value);
    });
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
        } }, "文A " + t("bulkTranslate")),
        h("button", { type: "button", class: "btn danger", onclick: () => { u.highlight = []; u.notes = {}; changed(true); toast("✓"); } }, "☆ " + t("clearAll"))));
    dialog(t("settings"), body);
  }

  /* =========================================================== import from LINDAS */
  const LINDAS_MAX_ROWS = 200;
  const lindasCache = {};                       // "<endpoint>|<lang>" -> Promise of the list of cubes
  function cubeList(url, lang, force) {
    const key = url + "|" + lang;
    if (force || !lindasCache[key]) {
      lindasCache[key] = window.LINDAS.listCubes(url, lang);
      lindasCache[key].catch(() => delete lindasCache[key]);   // failed: try again next time
    }
    return lindasCache[key];
  }
  // put an imported description into the editor (keeps the template settings, re-applies the language rules)
  function applyImported(data) {
    S.data = data; S.returned = false;
    delete S.ui.suggested;              // suggestions belong to the description they were made for
    ensureLanguageAsks();
    clearRaw();
    changed(true);
    S.dirty = false;
  }
  /* "Load example": a random current cube from LINDAS PROD */
  async function loadRandomExample() {
    if (!mayDiscard()) return;
    const L = window.LINDAS, url = L.ENDPOINTS.PROD.url;
    toast(t("exampleLoading"));
    try {
      const pool = (await cubeList(url, S.uiLang)).slice();
      if (!pool.length) throw new Error(t("lindasNone", { lang: S.uiLang.toUpperCase() }));
      let lastErr = null;
      for (let attempt = 0; attempt < 5 && pool.length; attempt++) {   // a cube without a usable shape: try another one
        const c = pool.splice(Math.floor(Math.random() * pool.length), 1)[0];
        try {
          applyImported(await L.fetchCube(url, c.cube));
          toast(t("exampleLoaded", { name: c.name }));
          return;
        } catch (e) { lastErr = e; console.warn("example cube not usable:", c.cube, e); }
      }
      throw lastErr || new Error("no example");
    } catch (e) {
      toast(t("exampleFailed", { msg: e.message || String(e) }), true);
    }
  }
  const PERSON_ICON = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false">' +
    '<circle cx="12" cy="8" r="4" fill="none" stroke="currentColor" stroke-width="2"/>' +
    '<path d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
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
        list.append(h("div", { class: "lindas-entry" },
          h("button", { type: "button", class: "lindas-item", onclick: () => importCube(c) },
            h("span", { class: "lindas-name" }, c.name),
            h("span", { class: "lindas-meta" }, (c.modified || "").slice(0, 10) + " · " + c.cube)),
          h("button", { type: "button", class: "lindas-contacts", title: t("lindasCopyContacts"), "aria-label": t("lindasCopyContacts") + ": " + c.name,
            html: PERSON_ICON, onclick: () => copyContacts(c) })));
      }
      if (hits.length > LINDAS_MAX_ROWS) list.append(h("p", { class: "small" }, t("lindasMore", { n: LINDAS_MAX_ROWS })));
    }
    async function load(force) {
      const ep = L.ENDPOINTS[lindasEndpoint];
      const my = ++token;
      cubes = []; draw();
      status.className = "lindas-status"; status.textContent = t("lindasLoading");
      try {
        const res = await cubeList(ep.url, S.uiLang, force);
        if (my !== token) return;
        cubes = res;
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
        applyImported(await L.fetchCube(ep.url, c.cube));
        dlg.close();
        toast(t("lindasImported", { name: c.name }));
      } catch (e) {
        list.querySelectorAll("button").forEach((b) => (b.disabled = false));
        showError(ep.url, e);
      }
    }
    // person icon: take over only the "Organisations and contact" chapter of that cube
    async function copyContacts(c) {
      const ep = L.ENDPOINTS[lindasEndpoint];
      status.className = "lindas-status"; status.textContent = t("lindasImporting", { name: c.name });
      list.querySelectorAll("button").forEach((b) => (b.disabled = true));
      try {
        const got = await L.fetchCubeContacts(ep.url, c.cube);
        const keys = Object.keys(got);
        list.querySelectorAll("button").forEach((b) => (b.disabled = false));
        if (!keys.length) { status.textContent = t("contactsNone", { name: c.name }); return; }
        const hasOwn = L.CONTACT_KEYS.some((k) => S.data[k] !== undefined && JSON.stringify(S.data[k]) !== "{}" && JSON.stringify(S.data[k]) !== "[]");
        if (hasOwn && !confirm(t("confirmContacts", { name: c.name }))) { status.textContent = ""; return; }
        for (const k of keys) S.data[k] = got[k];
        changed(true);
        dlg.close();
        toast(t("contactsCopied", { name: c.name, fields: keys.map((k) => fLabel(k)).join(", ") }));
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
    for (const k in dateErr) delete dateErr[k];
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
    const tl = h("datalist", { id: "theme-list" });
    for (const [code, label] of THEME_SUGGESTIONS) tl.append(h("option", { value: THEME_BASE + code }, label));
    document.body.append(tl);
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
      // fresh start: an empty description
      const nav = (navigator.language || "de").slice(0, 2);
      S.uiLang = LANGS.includes(nav) ? nav : "de";
      S.mode = "expert";
      S.returned = false;
      S.data = newDescription();
      S.ui = defaultUi();
      clearRaw();
      S.welcome = true;
    }
    S.dirty = false;
    render();
    validate();
    updateProgress();
  }

  /* =========================================================== open a file: description (YAML/JSON) or data (CSV) */
  const FILE_TYPES = /\.(ya?ml|json|csv)$/i;
  async function openFile(f) {
    if (/\.csv$/i.test(f.name)) return importCsvFile(f);           // adds columns, replaces nothing
    if (mayDiscard()) importYamlText(await f.text());
  }

  /* ---------- CSV: the header row becomes columns (dimensions). Only the column names are used; the data itself
     stays on the computer and never goes into the description or the link. pylindas compares the CSV header with
     the description exactly (both ways), so names are taken over unchanged. */
  // CSV text -> {names, sep, bom, rows}: the header and up to maxRows data rows (rows only in memory, never stored).
  // Separator: comma by default, ";" or tab if they clearly dominate the header line. Quotes are respected.
  function parseCsv(text, maxRows) {
    const bom = text.charCodeAt(0) === 0xfeff;
    if (bom) text = text.slice(1);
    let end = 0, inQ = false;
    for (; end < text.length; end++) {                 // a quoted name may contain separators or line breaks
      const c = text[end];
      if (c === '"') { if (inQ && text[end + 1] === '"') { end++; continue; } inQ = !inQ; }
      else if (!inQ && (c === "\n" || c === "\r")) break;
    }
    const counts = { ",": 0, ";": 0, "\t": 0 };
    inQ = false;
    for (const c of text.slice(0, end)) { if (c === '"') inQ = !inQ; else if (!inQ && c in counts) counts[c]++; }
    let sep = ",";
    if (counts[";"] > counts[","] && counts[";"] >= counts["\t"]) sep = ";";
    else if (counts["\t"] > counts[","] && counts["\t"] > counts[";"]) sep = "\t";
    const records = [];
    let rec = [], cur = "", q = false, k = 0;
    const limit = (maxRows || 0) + 1;
    const endRecord = () => { rec.push(cur); cur = ""; records.push(rec); rec = []; };
    for (; k < text.length && records.length < limit; k++) {
      const c = text[k];
      if (q) { if (c === '"') { if (text[k + 1] === '"') { cur += '"'; k++; } else q = false; } else cur += c; }
      else if (c === '"') q = true;
      else if (c === sep) { rec.push(cur); cur = ""; }
      else if (c === "\n" || c === "\r") { if (c === "\r" && text[k + 1] === "\n") k++; endRecord(); }
      else cur += c;
    }
    if (records.length < limit && (cur !== "" || rec.length || !records.length)) endRecord();
    const names = records[0];
    const rows = records.slice(1).filter((r) => !(r.length === 1 && r[0] === ""));   // skip empty lines
    return { names, sep, bom, rows };
  }
  function parseCsvHeader(text) { const { names, sep, bom } = parseCsv(text, 0); return { names, sep, bom }; }

  /* ---------- suggestions for new columns, from the data rows of the CSV (second line, checked against the
     following rows). Clearly marked as suggestions until the expert accepts or changes them. */
  const CSV_SAMPLE_ROWS = 500;
  // values pandas reads as "no value" by default
  const NA_VALUES = new Set(["", "NA", "N/A", "n/a", "NaN", "nan", "-NaN", "-nan", "null", "NULL", "None", "#N/A",
    "#N/A N/A", "#NA", "<NA>", "1.#IND", "1.#QNAN", "-1.#IND", "-1.#QNAN"]);
  function valueKind(v) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return validYmd(v) ? "date" : "text";
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})?$/.test(v)) return validYmd(v.slice(0, 10)) ? "datetime" : "text";
    if (/^[+-]?\d+$/.test(v)) return "int";
    if (/^[+-]?(\d+\.\d*|\.\d+)([eE][+-]?\d+)?$/.test(v) || /^[+-]?\d+[eE][+-]?\d+$/.test(v)) return "float";
    if (/^[+-]?\d+,\d+$/.test(v)) return "floatComma";
    if (isUrl(v)) return "uri";
    return "text";
  }
  function validYmd(v) {
    const [y, m, d] = v.split("-").map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
  }
  // constant or increasing values; a drop is only allowed back to the smallest value so far (a new block,
  // e.g. canton numbers 1…26 repeated for every year)
  function idLike(nums) {
    let min = nums[0];
    for (let i = 1; i < nums.length; i++) {
      if (nums[i] < nums[i - 1] && nums[i] !== min) return false;
      min = Math.min(min, nums[i]);
    }
    return true;
  }
  const ID_NAME = /(^|[^\p{L}])(id|nr|no|code|key|nummer|number|numero|numéro|bfs)(?=[^\p{L}]|$)/iu;
  const ID_SUFFIX = /\p{Ll}(Nr|ID|Id|Code)$/u;      // camel case: KantonNr, GemeindeID
  const YEAR_NAME = /jahr|(^|[^\p{L}])(year|ann[ée]e|anno|onn|an)(?=[^\p{L}]|$)/iu;
  // -> null (no values) or { values: {datatype, dimension-type, scale-type, data-kind?}, reason, decimalComma }
  function suggestColumn(name, values) {
    const vals = values.map((v) => (v == null ? "" : String(v).trim())).filter((v) => !NA_VALUES.has(v));
    if (!vals.length) return null;
    const kinds = new Set(vals.map(valueKind));
    let kind = valueKind(vals[0]);                     // the second line of the file (first value given)
    const only = (...ks) => [...kinds].every((k) => ks.includes(k));
    if (kind === "int" && !only("int")) kind = only("int", "float") ? "float" : only("int", "floatComma") ? "floatComma" : "text";
    else if ((kind === "float" && !only("int", "float")) || (kind === "floatComma" && !only("int", "floatComma"))) kind = "text";
    else if (["date", "datetime", "uri"].includes(kind) && !only(kind)) kind = "text";
    const key = (datatype, scale, reason, unit) => ({
      values: Object.assign({ datatype, "dimension-type": "Key Dimension", "scale-type": scale },
        unit ? { "data-kind": { type: "temporal", unit } } : {}), reason });
    const measure = (datatype, reason) => ({ values: { datatype, "dimension-type": "Measure Dimension", "scale-type": "ratio" }, reason });
    switch (kind) {
      case "date": return key("date", "interval", "sugDate", "day");
      case "datetime": return key("dateTime", "interval", "sugDateTime", "second");
      case "uri": return key("URI", "nominal", "sugUri");
      case "text": return key("string", "nominal", "sugText");
      case "float": return measure("float", "sugNumber");
      case "floatComma": return Object.assign(measure("float", "sugNumber"), { decimalComma: true });
    }
    const nums = vals.map(Number);
    const seq = nums.length >= 3 && idLike(nums);
    if (nums.every((n) => n >= 1800 && n <= 2100) && (YEAR_NAME.test(name) || seq)) return key("gYear", "interval", "sugYear", "year");
    if (ID_NAME.test(name) || ID_SUFFIX.test(name) || seq) return key("integer", "nominal", "sugId");
    return measure("integer", "sugNumber");
  }
  // fields marked as suggestions (JSON pointers; kept in the link so a reload keeps the marks)
  const suggested = (path) => (S.ui.suggested || []).includes(path);
  const dimSuggestions = (dpath) => (S.ui.suggested || []).filter((p) => p.startsWith(dpath + "/"));
  // drop the marks of `path`, of fields inside it, and of the field it lies in (editing data-kind/unit confirms data-kind)
  function unsuggest(path) {
    const list = S.ui.suggested || [];
    const keep = list.filter((p) => !(p === path || p.startsWith(path + "/") || path.startsWith(p + "/")));
    if (keep.length === list.length) return false;
    if (keep.length) S.ui.suggested = keep; else delete S.ui.suggested;
    return true;
  }

  async function importCsvFile(f) {
    let text;
    try { text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(await f.arrayBuffer()); }
    catch (e) { dialog(t("csvTitle"), h("p", { class: "msg error" }, t("csvNotUtf8", { name: f.name }))); return; }
    importCsvText(text, f.name);
  }
  function importCsvText(text, fileName) {
    const { names, sep, bom, rows } = parseCsv(text, CSV_SAMPLE_ROWS);
    const blank = [], dup = [], cols = [], seen = new Set();
    names.forEach((n, i) => {
      if (!n.trim()) { blank.push(i + 1); return; }
      if (seen.has(n)) { if (!dup.includes(n)) dup.push(n); return; }
      seen.add(n); cols.push(n);
    });
    const body = h("div", { class: "csv-summary" });
    if (fileName) body.append(h("p", { class: "small" }, fileName));
    if (!cols.length) {
      body.append(h("p", { class: "msg error" }, t("csvEmpty")));
      dialog(t("csvTitle"), body);
      return { added: [], kept: [], missing: [] };
    }
    if (!S.data.dimensions || typeof S.data.dimensions !== "object") S.data.dimensions = {};
    const dims = S.data.dimensions;
    const added = [], sugg = {};
    let decimalComma = false;
    for (const n of cols) {
      if (n in dims) continue;
      const dim = dims[n] = { name: {}, description: {}, path: uniquePath(pathFromName(n)) };
      added.push(n);
      const col = names.indexOf(n);
      const sg = suggestColumn(n, rows.map((r) => r[col]));
      if (!sg) continue;
      sugg[n] = sg;
      if (sg.decimalComma) decimalComma = true;
      Object.assign(dim, JSON.parse(JSON.stringify(sg.values)));
      const marks = Object.keys(sg.values).map((k) => ptr(["dimensions", n, k]));
      S.ui.suggested = (S.ui.suggested || []).concat(marks);
    }
    const kept = cols.filter((n) => !added.includes(n));
    const missing = Object.keys(dims).filter((k) => !seen.has(k));
    if (added.length) { ensureLanguageAsks(); changed(true); }
    const list = (items) => h("ul", { class: "csv-list" }, ...items.map((n) => h("li", null, h("code", null, n))));
    body.append(h("p", { class: "small" }, t("csvSeparator", { sep: sep === "\t" ? t("csvTab") : sep })));
    if (added.length) {
      body.append(h("p", null, t("csvAdded", { n: added.length })));
      const tbl = h("table", { class: "csv-sugg" }, h("thead", null, h("tr", null,
        h("th", null, t("csvColumn")), h("th", null, "✎ " + t("suggestion")))));
      const tb = h("tbody");
      for (const n of added) {
        const sg = sugg[n];
        let txt = t("sugNoValues");
        if (sg) {
          const v = sg.values;
          txt = [t(sg.reason), eLabel("dimension-type", v["dimension-type"]), eLabel("scale-type", v["scale-type"]), v.datatype]
            .concat(v["data-kind"] ? [eLabel("data-kind", "temporal") + " (" + eLabel("time-unit", v["data-kind"].unit) + ")"] : []).join(" · ");
        }
        tb.append(h("tr", null, h("td", null, h("code", null, n)), h("td", null, txt,
          sg && sg.reason === "sugId" ? h("div", { class: "small" }, t("sugIdMapping")) : null)));
      }
      tbl.append(tb);
      body.append(tbl);
      if (Object.keys(sugg).length) body.append(h("p", { class: "msg info" }, "✎ " + t("csvSuggestHint")));
    } else body.append(h("p", null, t("csvNothingNew")));
    const opts = (sep !== "," ? ["--sep " + (sep === "\t" ? "$'\\t'" : '"' + sep + '"')] : []).concat(decimalComma ? ['--decimal ","'] : []);
    if (opts.length) body.append(h("p", { class: "small" }, t("csvPylindasOptions"), " ", h("code", null, opts.join(" "))));
    if (kept.length) body.append(h("p", null, t("csvKept", { n: kept.length })));
    if (missing.length) {
      // ask whether these columns may be deleted; the button is the answer, so no second question
      const box = h("div", { class: "csv-missing" },
        h("p", { class: "msg warn" }, "⚠ " + t("csvMissing")), list(missing),
        h("p", null, t("csvRemoveAsk", { n: missing.length })));
      const keep = h("button", { type: "button", class: "btn small" }, t("csvRemoveNo"));
      const del = h("button", { type: "button", class: "btn small danger" }, "✕ " + t("csvRemoveYes", { n: missing.length }));
      keep.onclick = () => box.replaceWith(h("p", { class: "msg warn" }, "⚠ " + t("csvKeptMissing", { n: missing.length })));
      del.onclick = () => {
        for (const k of missing) removeDim(k);
        changed(true);
        box.replaceWith(h("p", { class: "msg ok" }, "✓ " + t("csvRemoved", { n: missing.length })));
      };
      box.append(h("p", { class: "row-btns" }, del, keep));
      body.append(box);
    }
    if (bom) body.append(h("p", { class: "msg warn" }, "⚠ " + t("csvBom")));
    if (dup.length) body.append(h("p", { class: "msg warn" }, "⚠ " + t("csvDuplicate")), list(dup));
    if (blank.length) body.append(h("p", { class: "msg warn" }, "⚠ " + t("csvBlank", { cols: blank.join(", ") })));
    const spaced = cols.filter((n) => n !== n.trim());
    if (spaced.length) body.append(h("p", { class: "msg warn" }, "⚠ " + t("csvSpaces")), list(spaced.map((n) => JSON.stringify(n))));
    dialog(t("csvTitle"), body);
    return { added, kept, missing, sep, bom, dup, blank, suggestions: Object.fromEntries(Object.entries(sugg).map(([k, v]) => [k, v.values])) };
  }

  /* =========================================================== drag & drop import */
  // Files (YAML, JSON, CSV) and dragged text: a description in YAML, a link of this editor, or a CSV header line.
  // Text dropped into an input field keeps the browser's normal behaviour (it is inserted there).
  const isEditable = (el) => !!(el && el.closest && el.closest("input, textarea, select, [contenteditable=''], [contenteditable=true]"));
  // top-level keys that only a cube description has
  const DESCRIPTION_KEYS = ["Name", "Identifier", "dimensions", "Description", "Publisher", "Creator", "Contact Point", "Base-URI"];
  // what a dropped text is: {kind: "link"|"yaml"|"csv"|null, …}
  async function classifyDroppedText(text) {
    const s = (text || "").replace(/^\ufeff/, "").trim();
    if (!s) return { kind: null };
    // a link of this editor (any copy of it): load only if the payload can be read, so a broken link changes nothing
    const lm = /^https?:\/\/\S*?(#[zj]=[A-Za-z0-9_\-]+={0,2})\s*$/.exec(s);
    if (lm) {
      try {
        const pl = await decodeHash(lm[1]);
        if (pl && typeof pl === "object" && pl.v === 1) return { kind: "link", hash: lm[1] };
      } catch (e) { /* fall through */ }
      return { kind: null, reason: "linkUnreadableKept" };
    }
    // YAML (or JSON) that looks like a cube description
    try {
      const d = jsyaml.load(s, { schema: jsyaml.CORE_SCHEMA });
      if (d && typeof d === "object" && !Array.isArray(d) && DESCRIPTION_KEYS.some((k) => k in d)) return { kind: "yaml", text: s };
    } catch (e) { /* not YAML */ }
    // a CSV header line (optionally with data rows): separators in the first line, no ":" there
    const first = s.split(/\r?\n/, 1)[0];
    if (/[,;\t]/.test(first) && !first.includes(":")) {
      const names = parseCsvHeader(s).names.filter((n) => n.trim());
      if (names.length >= 2) return { kind: "csv", text: s, names };
    }
    return { kind: null };
  }
  // Dropped text is less clear than a file, so new columns from it are confirmed first.
  function confirmCsvText(names) {
    return new Promise((resolve) => {
      const dlg = dialog(t("csvTextTitle"),
        h("div", null, h("p", null, t("csvTextConfirm", { n: names.length })),
          h("ul", { class: "csv-list" }, ...names.map((n) => h("li", null, h("code", null, n))))),
        [h("button", { class: "btn", value: "cancel", formnovalidate: true }, t("cancel")),
         h("button", { class: "btn primary", value: "ok" }, "+ " + t("csvTextAdd"))]);
      dlg.addEventListener("close", () => resolve(dlg.returnValue === "ok"));
    });
  }
  // open the content of an editor link here: hashchange -> loadFromHash
  function openLinkHash(hash) { if (location.hash === hash) loadFromHash(); else location.hash = hash; }
  async function dropText(text) {
    const c = await classifyDroppedText(text);
    if (c.kind === "link") { if (mayDiscard()) openLinkHash(c.hash); return; }
    if (c.kind === "yaml") { if (mayDiscard()) importYamlText(c.text); return; }
    if (c.kind === "csv") {
      // the text is passed on unchanged: data rows below the header give suggestions as with a file
      const dims = (S.data.dimensions && typeof S.data.dimensions === "object") ? S.data.dimensions : {};
      const fresh = [...new Set(c.names)].filter((n) => !(n in dims));
      if (!fresh.length || await confirmCsvText(fresh)) importCsvText(c.text, null);   // nothing new: just the summary
      return;
    }
    toast(t(c.reason || "dropTextUnknown"), true);
  }
  function setupDragDrop() {
    const overlay = h("div", { id: "drop-overlay", class: "drop-overlay", "aria-hidden": "true" }, h("div", { class: "drop-box" }));
    document.body.append(overlay);
    let depth = 0;
    const types = (ev) => Array.from((ev.dataTransfer && ev.dataTransfer.types) || []);
    const hasFiles = (ev) => types(ev).includes("Files");
    const hasText = (ev) => !hasFiles(ev) && (types(ev).includes("text/plain") || types(ev).includes("text/uri-list"));
    const ours = (ev) => hasFiles(ev) || (hasText(ev) && !isEditable(ev.target));
    const hide = () => { depth = 0; overlay.classList.remove("show"); };
    const show = (ev) => {
      overlay.firstChild.textContent = S.mode !== "expert" ? t("dropExpertOnly") : "⤓ " + t(hasFiles(ev) ? "dropHere" : "dropTextHere");
      overlay.classList.toggle("blocked", S.mode !== "expert");
      overlay.classList.add("show");
    };
    document.addEventListener("dragenter", (ev) => {
      if (hasFiles(ev)) { ev.preventDefault(); depth++; show(ev); }
    });
    document.addEventListener("dragover", (ev) => {
      if (hasText(ev)) {
        // text: the overlay follows the pointer, so dropping into a field still works as usual
        if (isEditable(ev.target)) { overlay.classList.remove("show"); return; }
        show(ev);
      }
      if (!ours(ev)) return;
      ev.preventDefault();   // without this the browser would open the file (or link) and the work would be lost
      ev.dataTransfer.dropEffect = S.mode === "expert" ? "copy" : "none";
    });
    document.addEventListener("dragleave", (ev) => {
      if (hasFiles(ev)) { if (--depth <= 0) hide(); }
      else if (hasText(ev) && !ev.relatedTarget) hide();      // the pointer left the window
    });
    document.addEventListener("dragend", hide);
    document.addEventListener("drop", async (ev) => {
      if (!ours(ev)) { hide(); return; }
      ev.preventDefault();
      hide();
      if (S.mode !== "expert") { toast(t("dropExpertOnly"), true); return; }
      if (hasText(ev)) { dropText(ev.dataTransfer.getData("text/plain") || ev.dataTransfer.getData("text/uri-list")); return; }
      const files = Array.from(ev.dataTransfer.files || []);
      const f = files.find((x) => FILE_TYPES.test(x.name)) || files[0];
      if (!f) return;
      if (!FILE_TYPES.test(f.name)) { toast(t("dropWrongType", { name: f.name }), true); return; }
      openFile(f);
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
  window.Net.setConsentHandler(askServiceConsent);
  window.CubeEditor = { editor: EDITOR, repoFromLocation, issueUrl, render: () => render(), parseCsvHeader, parseCsv, suggestColumn, importCsvText, openTermdat, openPrivacy, classifyDroppedText,
    loadTemplate: (tpl) => { const x = JSON.parse(JSON.stringify(tpl)); S.data = x.data; S.ui = Object.assign(defaultUi(), x.ui || {});
      S.returned = false; ensureLanguageAsks(); clearRaw(); changed(true); S.dirty = false; },
    formatDate, parseDate,
    clearUnitCache: () => { for (const k in unitCache) delete unitCache[k]; unitsLoaded = null; }, state: S, exportData, toYaml, validate: () => { validate(); return S.issues; }, encodePayload, decodeHash, importYamlText, linkFor };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
