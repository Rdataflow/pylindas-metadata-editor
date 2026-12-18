/*
 * Metablix – translation suggestions from TERMDAT, the terminology database of the Swiss federal administration
 * (Federal Chancellery), read from its copy in LINDAS (graph https://lindas.admin.ch/fch/termdat) with SPARQL.
 * The public TERMDAT API cannot be used from a web page (no CORS); LINDAS can, and it is already a service the
 * editor uses (js/net.js, privacy notice).
 *
 * Data model in LINDAS: an entry <https://register.ld.admin.ch/termdat/<id>> has schema:name in one or more
 * languages, schema:URL (its page on termdat.bk.admin.ch), the type schema-ld:ValidatedEntry when validated, and
 * schema:hasPart for further terms (synonyms, abbreviations, …), each with its own schema:name and schema:position.
 *
 * Two kinds of search, because the speed differs a lot (measured on LINDAS PROD, ~256 000 names):
 * - "exact" (default): the field's text in a few spellings (as typed, lower case, first letter upper/lower case)
 *   is looked up as a literal; the store answers from its index in well under a second;
 * - "contains" (on request): the text anywhere in a name (of the entry or of its parts) in the same language,
 *   with REGEX on the names of TERMDAT entries only (not LCASE/CONTAINS over every name): about 2–2.5 seconds,
 *   against ~17 seconds for a CONTAINS scan over all names.
 * Only the field's own text and the language codes are sent.
 */
(function () {
  "use strict";
  const T = {
    GRAPH: "https://lindas.admin.ch/fch/termdat",
    LANGS: ["de", "fr", "it", "en", "rm"],
    MAX_SOURCES: 2,                    // filled languages searched
    MAX_TEXT: 80,                      // longer texts are sentences, not terms: no suggestions
    MAX_ENTRIES: 20,                   // entries fetched per search
    MAX_SHOWN: 10,
  };
  // TERMDAT is published on LINDAS PROD only
  T.endpoint = () => window.LINDAS.ENDPOINTS.PROD.url;

  const norm = (s) => String(s).trim().replace(/\s+/g, " ");
  // a SPARQL string literal (quotes, backslashes and line breaks escaped), optionally with a language tag
  T.literal = function (s, lang) {
    const body = String(s).replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n").replace(/\r/g, "\\r").replace(/\t/g, "\\t");
    return '"' + body + '"' + (lang ? "@" + lang : "");
  };
  // a text as a case-insensitive regular expression that matches it literally
  T.regex = (s) => norm(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // spellings looked up by the exact search: as typed, lower case, first letter upper case, first letter lower case
  T.variants = function (s) {
    s = norm(s);
    const low = s.toLocaleLowerCase();
    const upFirst = (x) => x.charAt(0).toLocaleUpperCase() + x.slice(1);
    return [...new Set([s, low, upFirst(low), upFirst(s), s.charAt(0).toLocaleLowerCase() + s.slice(1)])];
  };
  // texts: {lang: text} (the languages searched in); langs: languages whose names are returned; mode: exact|contains
  T.query = function (texts, langs, mode) {
    const src = Object.keys(texts);
    const match = mode === "contains"
      ? "?e a schema:DefinedTerm ; schema:URL ?u0 . { ?e schema:name ?n } UNION { ?e schema:hasPart/schema:name ?n } FILTER(" +
        src.map((l) => "(REGEX(?n, " + T.literal(T.regex(texts[l])) + ', "i") && LANG(?n) = ' + T.literal(l) + ")").join(" || ") + ")"
      : "VALUES ?n { " + src.map((l) => T.variants(texts[l]).map((v) => T.literal(v, l)).join(" ")).join(" ") + " } ?x schema:name ?n . ?e schema:hasPart? ?x . ?e schema:URL ?u0 .";
    return `PREFIX schema: <http://schema.org/>
SELECT ?e ?url ?valid ?pos ?name WHERE {
  GRAPH <${T.GRAPH}> {
    { SELECT DISTINCT ?e WHERE { ${match} } LIMIT ${T.MAX_ENTRIES} }
    ?e schema:URL ?url .
    BIND(EXISTS { ?e a <https://schema.ld.admin.ch/ValidatedEntry> } AS ?valid)
    { ?e schema:name ?name . BIND(0 AS ?pos) }
    UNION
    { ?e schema:hasPart ?p . ?p schema:name ?name . OPTIONAL { ?p schema:position ?pp } BIND(COALESCE(?pp, 99) AS ?pos) }
    FILTER(LCASE(LANG(?name)) IN (${langs.map((l) => T.literal(l)).join(", ")}))
  }
}`;
  };
  // the texts that are searched: up to MAX_SOURCES filled languages with a term-sized text
  T.sources = function (texts) {
    const out = {};
    for (const l of Object.keys(texts)) {
      if (Object.keys(out).length >= T.MAX_SOURCES) break;
      if (norm(texts[l]) && norm(texts[l]).length <= T.MAX_TEXT) out[l] = norm(texts[l]);
    }
    return out;
  };
  // -> [{id, url, validated, exact, names: {lang: [name, …]}}], best first: an entry with exactly the searched
  //    text first, then the one covering most target languages, then validated entries
  T.suggest = async function (texts, targets, mode) {
    const src = T.sources(texts);
    if (!Object.keys(src).length) return [];
    const langs = [...new Set(Object.keys(src).concat(targets))];
    const json = await window.LINDAS.sparql(T.endpoint(), T.query(src, langs, mode), "application/sparql-results+json");
    const byId = new Map();
    for (const b of (json.results && json.results.bindings) || []) {
      if (!b.e || !b.name) continue;
      const id = b.e.value;
      if (!byId.has(id)) byId.set(id, { id, url: b.url ? b.url.value : "", validated: !!(b.valid && b.valid.value === "true"), raw: {} });
      const lang = (b.name["xml:lang"] || "").toLowerCase();
      const pos = b.pos ? Number(b.pos.value) : 99;
      (byId.get(id).raw[lang] = byId.get(id).raw[lang] || []).push({ name: b.name.value, pos });
    }
    const wanted = Object.keys(src).map((l) => [l, src[l].toLocaleLowerCase()]);
    const out = [];
    for (const e of byId.values()) {
      e.names = {};
      for (const l of Object.keys(e.raw)) {
        e.names[l] = [...new Set(e.raw[l].sort((a, b) => a.pos - b.pos).map((x) => x.name))];
      }
      delete e.raw;
      e.coverage = targets.filter((l) => e.names[l] && e.names[l].length).length;
      if (!e.coverage) continue;
      e.exact = wanted.some(([l, w]) => (e.names[l] || []).some((n) => n.toLocaleLowerCase() === w));
      out.push(e);
    }
    out.sort((a, b) => (b.exact - a.exact) || (b.coverage - a.coverage) || (b.validated - a.validated));
    return out.slice(0, T.MAX_SHOWN);
  };
  window.TERMDAT = T;
})();
