/*
 * Import a cube from a LINDAS SPARQL endpoint and turn it into a pylindas description.
 *   LINDAS.listCubes(endpointUrl, lang)  -> [{cube, name, modified}]
 *   LINDAS.fetchCube(endpointUrl, cubeIri) -> description data
 *   LINDAS.parseNTriples(text) / LINDAS.toDescription(store, cubeIri)  (pure, used by the tests)
 * The shape part mirrors tools/shape_to_description.py; the tests check that both give the same result.
 */
window.LINDAS = (function () {
  "use strict";

  const ENDPOINTS = {
    PROD: { label: "PROD – ld.admin.ch", url: "https://ld.admin.ch/query" },
    INT: { label: "INT – int.ld.admin.ch", url: "https://int.ld.admin.ch/query" },
    TEST: { label: "TEST – test.ld.admin.ch", url: "https://test.ld.admin.ch/query" }
  };
  const LANGS = ["de", "fr", "it", "en", "rm"];

  const NS = {
    rdf: "http://www.w3.org/1999/02/22-rdf-syntax-ns#",
    sh: "http://www.w3.org/ns/shacl#",
    cube: "https://cube.link/",
    meta: "https://cube.link/meta/",
    schema: "http://schema.org/",
    qudt: "http://qudt.org/schema/qudt/",
    time: "http://www.w3.org/2006/time#",
    xsd: "http://www.w3.org/2001/XMLSchema#",
    dcat: "http://www.w3.org/ns/dcat#",
    dct: "http://purl.org/dc/terms/"
  };
  const I = (prefix, local) => NS[prefix] + local;

  /* ------------------------------------------------------------ queries */
  function listQuery(lang) {
    if (!LANGS.includes(lang)) lang = "de";      // only fixed values ever go into the query
    return `PREFIX rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
PREFIX cube: <https://cube.link/>
PREFIX schema: <http://schema.org/>

SELECT * WHERE {
  ?cube a cube:Cube .
  ?cube schema:name ?name .
  FILTER(LANG(?name) = "${lang}")
  ?cube schema:dateModified ?modified .
  FILTER NOT EXISTS { ?cube schema:expires ?expires . }
}
ORDER BY DESC(?modified)
LIMIT 10000`;
  }

  // QUDT units and currencies with symbol and a label in the UI language where there is one, else the English label.
  // (The preferred label is OPTIONAL: a plain FILTER on it would drop every unit without such a label.)
  // Currencies exist in two forms: current QUDT has them as units (unit:CCY_CHF, a qudt:Unit), QUDT 2.1 in its own
  // namespace (http://qudt.org/vocab/currency/CHF, only a qudt:CurrencyUnit). Both are fetched.
  function unitQuery(lang) {
    if (!LANGS.includes(lang)) lang = "de";      // only fixed values ever go into the query
    return `PREFIX rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
PREFIX qudt: <http://qudt.org/schema/qudt/>
PREFIX unit: <http://qudt.org/vocab/unit/>
PREFIX cur: <http://qudt.org/vocab/currency/>

SELECT ?unit ?label ?label_prefered ?label_en ?symbol WHERE {
  {
    ?unit a qudt:Unit .
  } UNION {
    ?unit a qudt:CurrencyUnit .
    FILTER(STRSTARTS(STR(?unit), STR(cur:)))
  }
  ?unit rdfs:label ?label_en .
  FILTER(LANG(?label_en) = 'en')
  OPTIONAL {
    ?unit rdfs:label ?label_prefered .
    FILTER(LANG(?label_prefered) = '${lang}')
  }
  OPTIONAL { ?unit qudt:symbol ?symbol . }
  BIND(COALESCE(?label_prefered, ?label_en) AS ?label)
}
LIMIT 10000`;
  }

  const UNIT_NS = "http://qudt.org/vocab/unit/";
  const CURRENCY_NS = "http://qudt.org/vocab/currency/";
  // -> [{id, label, labelEn, symbol, currency}], one entry per code, sorted by code.
  // pylindas writes a unit as http://qudt.org/vocab/unit/<id>, so every entry gets a code in that namespace:
  // a QUDT 2.1 currency (currency/CHF) becomes CCY_CHF, the code of the same currency in current QUDT.
  async function listUnits(endpoint, lang) {
    const json = await sparql(endpoint, unitQuery(lang), "application/sparql-results+json");
    const byId = new Map();
    for (const b of (json.results && json.results.bindings) || []) {
      const iri = b.unit && b.unit.value;
      if (!iri) continue;
      let id, fromUnitNs;
      if (iri.startsWith(UNIT_NS)) { id = iri.slice(UNIT_NS.length); fromUnitNs = true; }
      else if (iri.startsWith(CURRENCY_NS)) { id = "CCY_" + iri.slice(CURRENCY_NS.length); fromUnitNs = false; }
      else continue;
      if (!id || id.includes("/")) continue;
      const entry = {
        id,
        label: (b.label_prefered && b.label_prefered.value) || (b.label && b.label.value) || (b.label_en ? b.label_en.value : ""),
        labelEn: b.label_en ? b.label_en.value : "",
        symbol: b.symbol ? b.symbol.value : "",
        currency: id.startsWith("CCY_"),
        preferred: !!b.label_prefered,
        fromUnitNs
      };
      const prev = byId.get(id);
      if (!prev) { byId.set(id, entry); continue; }
      // the same code more than once (several labels or symbols, or a currency in both forms):
      // prefer the current QUDT entry and a label in the UI language; keep a symbol found anywhere
      const better = (entry.fromUnitNs && !prev.fromUnitNs) || (entry.fromUnitNs === prev.fromUnitNs && entry.preferred && !prev.preferred);
      const keep = better ? entry : prev, other = better ? prev : entry;
      if (!keep.symbol) keep.symbol = other.symbol;
      if (!keep.preferred && other.preferred) { keep.label = other.label; keep.preferred = true; }
      byId.set(id, keep);
    }
    return [...byId.values()].map(({ id, label, labelEn, symbol, currency }) => ({ id, label, labelEn, symbol, currency }))
      .sort((a, b) => a.id.localeCompare(b.id, "en", { sensitivity: "base" }));
  }

  // Only the cube's own triples and its contact point (no shape): enough for the organisations and contact.
  function cubeMetaQuery(cubeIri) {
    if (!/^https?:\/\/[^\s<>"{}|\\^`]+$/.test(cubeIri)) throw new Error("invalid cube IRI");
    return `PREFIX schema: <http://schema.org/>

CONSTRUCT { ?s ?p ?o } WHERE {
  {
    BIND(<${cubeIri}> AS ?s)
    ?s ?p ?o .
  } UNION {
    <${cubeIri}> schema:contactPoint ?s .
    ?s ?p ?o .
  }
}`;
  }

  const CONTACT_KEYS = ["Publisher", "Creator", "Contributor", "Contact Point"];
  // -> the "Organisations and contact" part of a cube's description (only the keys the cube has)
  async function fetchCubeContacts(endpoint, cubeIri) {
    const st = parseNTriples(await sparql(endpoint, cubeMetaQuery(cubeIri), "application/n-triples"));
    const meta = cubeMetadata(st, cubeIri);
    const out = {};
    for (const k of CONTACT_KEYS) if (meta[k] !== undefined) out[k] = meta[k];
    return out;
  }

  // The cube's own triples, its contact point, and the whole shape (blank nodes and property shapes).
  function cubeQuery(cubeIri) {
    if (!/^https?:\/\/[^\s<>"{}|\\^`]+$/.test(cubeIri)) throw new Error("invalid cube IRI");
    return `PREFIX rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#>
PREFIX sh: <http://www.w3.org/ns/shacl#>
PREFIX cube: <https://cube.link/>
PREFIX meta: <https://cube.link/meta/>
PREFIX schema: <http://schema.org/>

CONSTRUCT { ?s ?p ?o } WHERE {
  {
    BIND(<${cubeIri}> AS ?s)
    ?s ?p ?o .
  } UNION {
    <${cubeIri}> schema:contactPoint ?s .
    ?s ?p ?o .
  } UNION {
    <${cubeIri}> cube:observationConstraint ?shape .
    ?shape (sh:property|sh:in|sh:or|rdf:first|rdf:rest|sh:path|meta:dataKind|meta:inHierarchy|meta:nextInHierarchy|meta:dimensionRelation)* ?s .
    FILTER(?s = ?shape || isBlank(?s) || EXISTS { ?shape sh:property ?s })
    ?s ?p ?o .
  }
}`;
  }

  async function sparql(endpoint, query, accept) {
    const res = await window.Net.fetch(endpoint, {        // all outside requests: js/net.js
      method: "POST",
      headers: { "Accept": accept, "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ query })
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => "");
      throw new Error("HTTP " + res.status + (txt ? ": " + txt.slice(0, 200) : ""));
    }
    return accept.includes("json") ? res.json() : res.text();
  }

  async function listCubes(endpoint, lang) {
    const json = await sparql(endpoint, listQuery(lang), "application/sparql-results+json");
    const seen = new Set();
    const out = [];
    for (const b of (json.results && json.results.bindings) || []) {
      const cube = b.cube && b.cube.value;
      if (!cube || seen.has(cube)) continue;      // a cube with two names or dates appears once
      seen.add(cube);
      out.push({ cube, name: b.name ? b.name.value : cube, modified: b.modified ? b.modified.value : "" });
    }
    return out;
  }

  async function fetchCube(endpoint, cubeIri) {
    const nt = await sparql(endpoint, cubeQuery(cubeIri), "application/n-triples");
    const store = parseNTriples(nt);
    return toDescription(store, cubeIri);
  }

  /* ------------------------------------------------------------ N-Triples */
  function unescapeNT(s) {
    return s.replace(/\\(?:u([0-9A-Fa-f]{4})|U([0-9A-Fa-f]{8})|(.))/g, (m, u4, u8, c) => {
      if (u4) return String.fromCharCode(parseInt(u4, 16));
      if (u8) return String.fromCodePoint(parseInt(u8, 16));
      return { t: "\t", n: "\n", r: "\r", b: "\b", f: "\f", '"': '"', "'": "'", "\\": "\\" }[c] ?? c;
    });
  }
  function parseNTriples(text) {
    const triples = [];
    const lines = text.split(/\r?\n/);
    for (let n = 0; n < lines.length; n++) {
      const line = lines[n];
      let i = 0;
      const ws = () => { while (i < line.length && (line[i] === " " || line[i] === "\t")) i++; };
      const term = () => {
        ws();
        const c = line[i];
        if (c === "<") {
          const j = line.indexOf(">", i);
          const v = unescapeNT(line.slice(i + 1, j)); i = j + 1;
          return { t: "iri", v };
        }
        if (c === "_" && line[i + 1] === ":") {
          let j = i + 2;
          while (j < line.length && !/[\s.]/.test(line[j])) j++;
          // a label may contain '.', but not end with it
          while (j < line.length && line[j] === "." && j + 1 < line.length && !/\s/.test(line[j + 1])) { j++; while (j < line.length && !/[\s.]/.test(line[j])) j++; }
          const v = line.slice(i + 2, j); i = j;
          return { t: "bnode", v };
        }
        if (c === '"') {
          let j = i + 1;
          while (j < line.length && line[j] !== '"') j += line[j] === "\\" ? 2 : 1;
          const v = unescapeNT(line.slice(i + 1, j)); i = j + 1;
          if (line[i] === "@") {
            let k = i + 1; while (k < line.length && /[A-Za-z0-9-]/.test(line[k])) k++;
            const lang = line.slice(i + 1, k).toLowerCase(); i = k;
            return { t: "lit", v, lang };
          }
          if (line[i] === "^" && line[i + 1] === "^") {
            i += 2;
            const dt = term();
            return { t: "lit", v, dt: dt.v };
          }
          return { t: "lit", v };
        }
        throw new Error("N-Triples line " + (n + 1) + ": unexpected '" + c + "'");
      };
      ws();
      if (i >= line.length || line[i] === "#") continue;
      const s = term(), p = term(), o = term();
      triples.push([s, p, o]);
    }
    return makeStore(triples);
  }

  /* ------------------------------------------------------------ tiny triple store */
  const key = (term) => (term.t === "bnode" ? "_:" : "") + term.v;
  function makeStore(triples) {
    const bySubject = new Map();
    for (const tr of triples) {
      const k = key(tr[0]);
      if (!bySubject.has(k)) bySubject.set(k, []);
      bySubject.get(k).push(tr);
    }
    const st = {
      triples,
      objects: (s, p) => (bySubject.get(typeof s === "string" ? s : key(s)) || []).filter((tr) => tr[1].v === p).map((tr) => tr[2]),
      value: (s, p) => st.objects(s, p)[0],
      subjects: (p, o) => triples.filter((tr) => tr[1].v === p && tr[2].v === o).map((tr) => tr[0]),
      list: (head) => {
        const out = [];
        let node = head, guard = 0;
        while (node && node.v !== I("rdf", "nil") && guard++ < 100000) {
          const first = st.value(node, I("rdf", "first"));
          if (first) out.push(first);
          node = st.value(node, I("rdf", "rest"));
        }
        return out;
      }
    };
    return st;
  }

  /* ------------------------------------------------------------ conversion */
  const ROLES = { [I("cube", "KeyDimension")]: "Key Dimension", [I("cube", "MeasureDimension")]: "Measure Dimension" };
  const RELATIONS = { StandardError: "Standard Error", UpperUncertainty: "Upper uncertainty", LowerUncertainty: "Lower uncertainty" };
  const SCALES = { NominalScale: "nominal", OrdinalScale: "ordinal", IntervalScale: "interval", RatioScale: "ratio" };
  const FREQUENCY = { DAILY: "daily", WEEKLY: "weekly", MONTHLY: "monthly", ANNUAL: "yearly", IRREG: "irregular" };

  function ml(st, node, prop) {
    const out = {};
    for (const o of st.objects(node, prop)) if (o.t === "lit" && LANGS.includes(o.lang) && o.v.trim()) out[o.lang] = o.v;
    const r = {};
    for (const l of LANGS) if (out[l] !== undefined) r[l] = out[l];
    return r;
  }
  const lastSegment = (iri) => iri.replace(/[/#]+$/, "").split(/[/#]/).pop();
  function local(iri, base) {
    let s = iri;
    if (s.startsWith(base)) s = s.slice(base.length).replace(/^[/#]+/, "");
    else s = lastSegment(s);
    return s || iri;
  }
  function commonBase(iris) {
    if (!iris.length) return null;
    let prefix = iris[0];
    for (const i of iris) { let k = 0; while (k < prefix.length && k < i.length && prefix[k] === i[k]) k++; prefix = prefix.slice(0, k); }
    prefix = prefix.slice(0, prefix.lastIndexOf("/") + 1);
    return prefix && iris.every((i) => !i.slice(prefix.length).includes("/")) ? prefix : null;
  }
  function nextInHierarchy(st, node) {
    const name = st.value(node, I("schema", "name"));
    const d = { name: name ? name.v : "" };
    const path = st.value(node, I("sh", "path"));
    const inv = path && path.t === "bnode" ? st.value(path, I("sh", "inversePath")) : null;
    if (inv) d["inverse-path"] = inv.v;
    else if (path) d.path = path.v;
    const tc = st.value(node, I("sh", "targetClass"));
    if (tc) d["target-class"] = tc.v;
    const nxt = st.value(node, I("meta", "nextInHierarchy"));
    if (nxt) d["next-in-hierarchy"] = nextInHierarchy(st, nxt);
    return d;
  }

  function convertDimension(st, prop, base) {
    const d = { name: ml(st, prop, I("schema", "name")), description: ml(st, prop, I("schema", "description")) };
    const path = st.value(prop, I("sh", "path"));
    const p = local(path.v, base);
    d.path = p;
    let role = null;
    for (const tp of st.objects(prop, I("rdf", "type"))) if (ROLES[tp.v]) role = ROLES[tp.v];
    const rel = st.value(prop, I("meta", "dimensionRelation"));
    if (rel) {
      const rtype = st.value(rel, I("rdf", "type"));
      if (rtype && RELATIONS[rtype.v.split("/").pop()]) role = RELATIONS[rtype.v.split("/").pop()];
      const target = st.value(rel, I("meta", "relatesTo"));
      if (target) d["relates-to"] = local(target.v, base);
    }
    if (role) d["dimension-type"] = role;
    const scale = st.value(prop, I("qudt", "scaleType"));
    if (scale && scale.v.startsWith(NS.qudt) && SCALES[scale.v.slice(NS.qudt.length)]) d["scale-type"] = SCALES[scale.v.slice(NS.qudt.length)];
    let dt = st.value(prop, I("sh", "datatype"));
    if (!dt) {
      const orHead = st.value(prop, I("sh", "or"));
      for (const alt of orHead ? st.list(orHead) : []) {
        const v = st.value(alt, I("sh", "datatype"));
        if (v && v.v !== I("cube", "Undefined")) dt = v;
      }
    }
    const nodeKind = st.value(prop, I("sh", "nodeKind"));
    if (nodeKind && nodeKind.v === I("sh", "IRI")) d.datatype = "URI";
    else if (dt && dt.v.startsWith(NS.xsd)) d.datatype = dt.v.slice(NS.xsd.length);
    const unit = st.value(prop, I("qudt", "hasUnit")) || st.value(prop, I("qudt", "unit"));
    if (unit) d.unit = unit.v.split("/").pop();
    const kind = st.value(prop, I("meta", "dataKind"));
    if (kind) {
      const ktype = st.value(kind, I("rdf", "type"));
      if (ktype && ktype.v === I("time", "GeneralDateTimeDescription")) {
        const dk = { type: "temporal" };
        const u = st.value(kind, I("time", "unitType"));
        if (u) dk.unit = u.v.split("#unit").pop().toLowerCase();
        d["data-kind"] = dk;
      } else if (ktype && ktype.v === I("schema", "GeoShape")) d["data-kind"] = { type: "spatial-shape" };
      else if (ktype && ktype.v === I("schema", "GeoCoordinates")) d["data-kind"] = { type: "spatial-coordinates" };
    }
    if (d.datatype === "URI") {
      const inHead = st.value(prop, I("sh", "in"));
      const b = commonBase(inHead ? st.list(inHead).map((x) => x.v) : []);
      if (b) d.mapping = { type: "additive", base: b };
    }
    const hierarchies = [];
    for (const hNode of st.objects(prop, I("meta", "inHierarchy"))) {
      const root = st.value(hNode, I("meta", "hierarchyRoot"));
      const name = st.value(hNode, I("schema", "name"));
      const hd = { root: root ? root.v : "", name: name ? name.v : "" };
      const nxt = st.value(hNode, I("meta", "nextInHierarchy"));
      if (nxt) hd["next-in-hierarchy"] = nextInHierarchy(st, nxt);
      hierarchies.push(hd);
    }
    if (hierarchies.length) d.hierarchy = hierarchies;
    const order = st.value(prop, I("sh", "order"));
    return { key: p, order: order ? parseInt(order.v, 10) : 10000, d };
  }

  // Metadata of the cube itself (as pylindas writes it): names, organisations, contact, dates, status, …
  function cubeMetadata(st, cubeIri) {
    const data = {};
    const name = ml(st, cubeIri, I("schema", "name"));
    const desc = ml(st, cubeIri, I("schema", "description"));
    if (Object.keys(name).length) data.Name = name;
    if (Object.keys(desc).length) data.Description = desc;
    for (const [k, p] of [["Publisher", "publisher"], ["Creator", "creator"], ["Contributor", "contributor"]]) {
      const orgs = st.objects(cubeIri, I("schema", p)).filter((o) => o.t === "iri").map((o) => ({ IRI: o.v }));
      if (orgs.length) data[k] = orgs;
    }
    const cp = st.value(cubeIri, I("schema", "contactPoint"));
    if (cp) {
      const c = {};
      const nm = st.value(cp, I("schema", "name")), em = st.value(cp, I("schema", "email"));
      if (em) c["E-Mail"] = em.v.replace(/^mailto:/i, "");
      if (nm) c.Name = nm.v;
      if (cp.t === "iri") c.IRI = cp.v;
      if (Object.keys(c).length) data["Contact Point"] = c;
    }
    for (const [k, p] of [["Date Created", "dateCreated"], ["Date Published", "datePublished"]]) {
      const v = st.value(cubeIri, I("schema", p));
      if (v) data[k] = v.v.slice(0, 10);
    }
    const status = st.value(cubeIri, I("schema", "creativeWorkStatus"));
    if (status && /\/(Published|Draft)$/.test(status.v)) data["Work Status"] = status.v.split("/").pop();
    const works = st.objects(cubeIri, I("schema", "workExample")).map((o) => o.v);
    if (works.includes("https://ld.admin.ch/application/visualize")) data.Visualize = true;
    if (works.includes("https://ld.admin.ch/application/opendataswiss")) data.Opendataswiss = true;
    const themes = st.objects(cubeIri, I("dcat", "theme")).filter((o) => o.t === "iri").map((o) => ({ IRI: o.v }));
    if (themes.length) data.Themes = themes;
    const freq = st.value(cubeIri, I("dct", "accrualPeriodicity"));
    if (freq && FREQUENCY[freq.v.split("/").pop()]) data["Accrual Periodicity"] = FREQUENCY[freq.v.split("/").pop()];
    return data;
  }

  function toDescription(st, cubeIri) {
    // find the shape: via the cube, or the only cube:Constraint in the data
    let shape = cubeIri ? st.value(cubeIri, I("cube", "observationConstraint")) : null;
    if (!shape) shape = st.subjects(I("rdf", "type"), I("cube", "Constraint"))[0];
    if (!shape) throw new Error("no shape (cube:observationConstraint) found");
    const cubeHasData = cubeIri && st.objects(cubeIri, I("rdf", "type")).length > 0;

    // <Base-URI>/<Identifier>/<Version>  (pylindas builds the cube IRI this way)
    let m = cubeHasData ? /^(.*)\/([^/]+)\/([^/]+)\/?$/.exec(cubeIri) : null;
    if (!m) m = /^(.*)\/([^/]+)\/([^/]+)\/shape\/?$/.exec(shape.v);
    if (!m) throw new Error("cannot derive Base-URI / Identifier / Version from " + (cubeIri || shape.v));
    const [, base, identifier, version] = m;
    const data = { Identifier: identifier, Version: /^\d+$/.test(version) ? parseInt(version, 10) : version, "Base-URI": base };

    if (cubeHasData) Object.assign(data, cubeMetadata(st, cubeIri));

    const dims = new Map();
    for (const prop of st.objects(shape, I("sh", "property"))) {
      const path = st.value(prop, I("sh", "path"));
      if (!path) continue;
      if (path.v === I("cube", "observedBy")) {
        // pylindas writes cube:observedBy from Creator[0]; use it when the cube itself has no organisations
        const inHead = st.value(prop, I("sh", "in"));
        const orgs = inHead ? st.list(inHead).map((x) => x.v) : [];
        if (orgs.length) for (const k of ["Publisher", "Creator", "Contributor"]) if (!data[k]) data[k] = [{ IRI: orgs[0] }];
        continue;
      }
      if (path.v === I("rdf", "type")) continue;
      const dim = convertDimension(st, prop, base);
      dims.set(dim.key, dim);
    }
    // deterministic order: time, place, other keys, measures, the rest; then sh:order, then path
    const group = ({ d }) => {
      const kind = (d["data-kind"] || {}).type || "";
      if (d["dimension-type"] === "Key Dimension") return kind === "temporal" ? 0 : kind.startsWith("spatial") ? 1 : 2;
      return d["dimension-type"] === "Measure Dimension" ? 3 : 4;
    };
    const sorted = [...dims.values()].sort((a, b) => group(a) - group(b) || a.order - b.order ||
      (a.key.toLowerCase() < b.key.toLowerCase() ? -1 : a.key.toLowerCase() > b.key.toLowerCase() ? 1 : 0));
    data.dimensions = {};
    for (const x of sorted) data.dimensions[x.key] = x.d;
    return data;
  }

  return { ENDPOINTS, LANGS, CONTACT_KEYS, listQuery, cubeQuery, cubeMetaQuery, unitQuery, listCubes, listUnits, fetchCube,
    fetchCubeContacts, sparql, parseNTriples, toDescription };
})();
