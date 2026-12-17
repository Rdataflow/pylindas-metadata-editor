#!/usr/bin/env python3
"""Turn a cube.link shape (SHACL, Turtle) into a pylindas description template for the editor.

Usage:
    python tools/shape_to_description.py examples/templates/wood-processing-survey.shape.ttl

This writes
    js/initial.js                                   (data the editor shows on a fresh start)
    examples/templates/<identifier>.description.yml (the same template as YAML)

What is taken over from the shape:
    Identifier, Version and Base-URI      from the shape IRI  <Base-URI>/<Identifier>/<Version>/shape
    Publisher / Creator / Contributor     from the sh:in of cube:observedBy
    per dimension                         name, description (all languages), path, role, scale, datatype,
                                          unit, data kind, hierarchies, and an "additive" mapping when all
                                          allowed IRIs share one base
What a shape does not contain (cube name and description, contact, dates, ...) stays empty and must be
filled in with the editor. (The editor's "Import from LINDAS" also reads those from the cube itself;
js/lindas.js uses the same shape logic as this script – the tests check that both agree.)
"""
import json
import os
import pathlib
import re
import sys

import yaml
from rdflib import BNode, Graph, Namespace, RDF, URIRef
from rdflib.collection import Collection

ROOT = pathlib.Path(__file__).resolve().parent.parent
SH = Namespace("http://www.w3.org/ns/shacl#")
CUBE = Namespace("https://cube.link/")
META = Namespace("https://cube.link/meta/")
SCHEMA = Namespace("http://schema.org/")
QUDT = Namespace("http://qudt.org/schema/qudt/")
TIME = Namespace("http://www.w3.org/2006/time#")
XSD = "http://www.w3.org/2001/XMLSchema#"
LANGS = ["de", "fr", "it", "en", "rm"]

ROLES = {CUBE.KeyDimension: "Key Dimension", CUBE.MeasureDimension: "Measure Dimension"}
RELATIONS = {"StandardError": "Standard Error", "UpperUncertainty": "Upper uncertainty",
             "LowerUncertainty": "Lower uncertainty"}
SCALES = {QUDT.NominalScale: "nominal", QUDT.OrdinalScale: "ordinal",
          QUDT.IntervalScale: "interval", QUDT.RatioScale: "ratio"}


def ml(g, node, prop):
    out = {}
    for lit in g.objects(node, prop):
        lang = getattr(lit, "language", None)
        if lang in LANGS and str(lit).strip():
            out[lang] = str(lit)
    return {k: out[k] for k in LANGS if k in out}


def local(iri, base):
    """Path of an IRI relative to the Base-URI; the last segment if it is not under the Base-URI."""
    s = str(iri)
    if s.startswith(base):
        return s[len(base):].lstrip("/#") or s
    return re.split(r"[/#]", s.rstrip("/#"))[-1] or s


def rdf_list(g, node):
    return list(Collection(g, node)) if node is not None else []


def common_base(iris):
    """Longest prefix ending in '/' shared by all IRIs, if the rest has no further '/'."""
    if not iris:
        return None
    prefix = os.path.commonprefix([str(i) for i in iris])
    prefix = prefix[: prefix.rfind("/") + 1]
    if prefix and all("/" not in str(i)[len(prefix):] for i in iris):
        return prefix
    return None


def next_in_hierarchy(g, node):
    d = {"name": str(g.value(node, SCHEMA.name) or "")}
    path = g.value(node, SH.path)
    if isinstance(path, BNode) and g.value(path, SH.inversePath) is not None:
        d["inverse-path"] = str(g.value(path, SH.inversePath))
    elif path is not None:
        d["path"] = str(path)
    tc = g.value(node, SH.targetClass)
    if tc is not None:
        d["target-class"] = str(tc)
    nxt = g.value(node, META.nextInHierarchy)
    if nxt is not None:
        d["next-in-hierarchy"] = next_in_hierarchy(g, nxt)
    return d


def convert(ttl_path):
    g = Graph().parse(ttl_path, format="turtle")
    shape = next(g.subjects(RDF.type, CUBE.Constraint))
    m = re.match(r"^(.*)/([^/]+)/([^/]+)/shape/?$", str(shape))
    if not m:
        raise SystemExit(f"Shape IRI {shape} does not look like <Base-URI>/<Identifier>/<Version>/shape")
    base, identifier, version = m.groups()
    data = {
        "Identifier": identifier,
        "Version": int(version) if version.isdigit() else version,
        "Base-URI": base,
    }
    dims = {}
    for prop in g.objects(shape, SH.property):
        path = g.value(prop, SH.path)
        if path == CUBE.observedBy:
            orgs = [str(o) for o in rdf_list(g, g.value(prop, getattr(SH, "in")))]
            if orgs:   # pylindas writes cube:observedBy from Creator[0]
                for k in ("Publisher", "Creator", "Contributor"):
                    data[k] = [{"IRI": orgs[0]}]
            continue
        if path == RDF.type or path is None:
            continue
        d = {"name": ml(g, prop, SCHEMA.name), "description": ml(g, prop, SCHEMA.description)}
        p = local(path, base)
        d["path"] = p
        role = next((ROLES[t] for t in g.objects(prop, RDF.type) if t in ROLES), None)
        rel = g.value(prop, META.dimensionRelation)
        if rel is not None:
            rtype = g.value(rel, RDF.type)
            role = RELATIONS.get(str(rtype).rsplit("/", 1)[-1], role)
            target = g.value(rel, META.relatesTo)
            if target is not None:
                d["relates-to"] = local(target, base)
        if role:
            d["dimension-type"] = role
        scale = g.value(prop, QUDT.scaleType)
        if scale in SCALES:
            d["scale-type"] = SCALES[scale]
        dt = g.value(prop, SH.datatype)
        if dt is None:   # datatype may sit inside sh:or ( [ sh:datatype x ] [ sh:datatype cube:Undefined ] )
            for alt in rdf_list(g, g.value(prop, getattr(SH, "or"))):
                v = g.value(alt, SH.datatype)
                if v is not None and v != CUBE.Undefined:
                    dt = v
        if g.value(prop, SH.nodeKind) == SH.IRI:
            d["datatype"] = "URI"
        elif dt is not None and str(dt).startswith(XSD):
            d["datatype"] = str(dt)[len(XSD):]
        unit = g.value(prop, QUDT.hasUnit) or g.value(prop, QUDT.unit)
        if unit is not None:
            d["unit"] = str(unit).rsplit("/", 1)[-1]
        kind = g.value(prop, META.dataKind)
        if kind is not None:
            ktype = g.value(kind, RDF.type)
            if ktype == TIME.GeneralDateTimeDescription:
                dk = {"type": "temporal"}
                u = g.value(kind, TIME.unitType)
                if u is not None:
                    dk["unit"] = str(u).rsplit("#unit", 1)[-1].lower()
                d["data-kind"] = dk
            elif ktype == SCHEMA.GeoShape:
                d["data-kind"] = {"type": "spatial-shape"}
            elif ktype == SCHEMA.GeoCoordinates:
                d["data-kind"] = {"type": "spatial-coordinates"}
        if d.get("datatype") == "URI":
            b = common_base(rdf_list(g, g.value(prop, getattr(SH, "in"))))
            if b:
                d["mapping"] = {"type": "additive", "base": b}
        hierarchies = []
        for h in g.objects(prop, META.inHierarchy):
            hd = {"root": str(g.value(h, META.hierarchyRoot)), "name": str(g.value(h, SCHEMA.name) or "")}
            nxt = g.value(h, META.nextInHierarchy)
            if nxt is not None:
                hd["next-in-hierarchy"] = next_in_hierarchy(g, nxt)
            hierarchies.append(hd)
        if hierarchies:
            d["hierarchy"] = hierarchies
        order = g.value(prop, SH.order)
        dims[p] = (int(order) if order is not None else 10_000, d)
    # deterministic order: time, place, other keys, measures, the rest; then sh:order, then path
    def sort_key(kv):
        order, d = kv[1]
        kind = (d.get("data-kind") or {}).get("type", "")
        role = d.get("dimension-type")
        group = (0 if kind == "temporal" else 1 if kind.startswith("spatial") else 2) if role == "Key Dimension" \
            else 3 if role == "Measure Dimension" else 4
        return (group, order, kv[0].lower())
    data["dimensions"] = {key: d for key, (_, d) in sorted(dims.items(), key=sort_key)}
    return identifier, data


def main(argv):
    if len(argv) != 1:
        print(__doc__)
        return 2
    identifier, data = convert(argv[0])
    js = ("/* Initial template shown on a fresh start. Generated by tools/shape_to_description.py from\n"
          f" * {pathlib.Path(argv[0]).as_posix()} – do not edit by hand. */\n"
          "window.CUBE_INITIAL = " + json.dumps({"data": data}, indent=2, ensure_ascii=False) + ";\n")
    (ROOT / "js" / "initial.js").write_text(js, encoding="utf-8")
    out = ROOT / "examples" / "templates" / f"{identifier}.description.yml"
    out.write_text("# yaml-language-server: $schema=../../schema/cube_description.schema.json\n"
                   "# Template generated from a cube shape – fill in the empty fields with the editor.\n"
                   + yaml.safe_dump(data, sort_keys=False, allow_unicode=True, width=1000), encoding="utf-8")
    print(f"Wrote js/initial.js and {out.relative_to(ROOT)} ({len(data['dimensions'])} dimensions).")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
