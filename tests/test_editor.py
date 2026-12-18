#!/usr/bin/env python3
"""End-to-end tests for the editor, run in a headless browser.

    pip install pylindas playwright pyyaml
    python -m playwright install chromium
    python tests/test_editor.py

Set CHROME=/path/to/chrome to use an installed Chrome instead of Playwright's Chromium.
Checks:
  1. schema/ and js/schema.js are identical to the schema shipped with the installed pylindas
  2. every fixture (pylindas' own example descriptions) survives import -> export unchanged
     and the exported YAML passes pylindas' validator
  3. expert -> contributor link -> fill in -> return link -> YAML round trip
  4. fresh start is empty (Visualize and opendata.swiss on) and asks for all language fields by default;
     tools/shape_to_description.py produces a valid template
  5. drag & drop import
  6. time columns follow cube.link
  7. import from LINDAS against a local stand-in SPARQL endpoint (rdflib runs the editor's real queries)
  8. every language field is asked: cube, columns (also added by hand or imported) and annotation names
  9. links made with earlier versions still open as they were made; broken or newer links fall back sanely
 10. contributor title and message, version (semver, CHANGELOG, stamping), issue links
 11. unit field: QUDT units and currencies from LINDAS PROD, labels in the UI language, symbols,
     search by code, name and symbol
 12. random example from PROD, copy organisations and contact from a LINDAS cube, chapter index,
     foldable chapters, "Copy YAML" in the status bar
 13. dates are shown as DD.MM.YYYY (Swiss) in every interface language, stored as YYYY-MM-DD
 14. alignment with the Cube Creator manual: measures need a unit, shapes need addresses, role help
"""
import re
import subprocess
import tempfile
import importlib.util
import datetime
import functools
import http.server
import json
import os
import pathlib
import sys
import threading

import yaml
from playwright.sync_api import sync_playwright
from pylindas.pycube.schema.validate import load_schema, validate_description

ROOT = pathlib.Path(__file__).resolve().parent.parent
FIXTURES = sorted((ROOT / "tests" / "fixtures").glob("*.yml"))
FAILURES = []


EXAMPLE_JS = (ROOT / "tests" / "fixtures" / "example_template.js").read_text(encoding="utf-8")


def load_example(page):
    """Load the mock example template (tests/fixtures/example_template.js) through the editor's test hook."""
    page.add_script_tag(content=EXAMPLE_JS)
    page.evaluate("CubeEditor.loadTemplate(window.CUBE_EXAMPLE)")


def check(cond, msg):
    print(("  ✔ " if cond else "  ✖ ") + msg)
    if not cond:
        FAILURES.append(msg)


def normalise(v):
    """Make a python-loaded YAML comparable with the editor's export."""
    if isinstance(v, (datetime.date, datetime.datetime)):
        return v.isoformat()[:10]
    if isinstance(v, dict):
        out = {}
        for k, x in v.items():
            x = normalise(x)
            if x in (None, "", [], {}):
                continue
            if isinstance(k, str) and k in ("DE", "FR", "IT", "EN", "RM", "LA"):
                k = k.lower()
            if k == "data-kind" and isinstance(x, str):
                # the editor turns the short form into {type: ...}; pylindas ignores the short form
                x = {"type": x}
            out[str(k)] = x
        return out
    if isinstance(v, list):
        return [y for y in (normalise(x) for x in v) if y not in (None, "", [], {})]
    return v


LANG_PATTERNS = ["/Name", "/Description", "/dimensions/*/name", "/dimensions/*/description", "/dimensions/*/annotation/*/name"]
MOCK_CUBE = "https://environment.ld.admin.ch/foen/wood-processing-survey/1"
MOCK_LOG = []          # (endpoint name, query) for every request to the stand-in endpoint


def mock_graph():
    """The wood-processing shape plus cube metadata like pylindas writes it, a cube without a
    French name and an expired cube."""
    import rdflib
    g = rdflib.Dataset(default_union=True)
    g.parse(ROOT / "tests" / "fixtures" / "wood-processing-survey.shape.ttl", format="turtle")
    # TERMDAT as LINDAS has it (named graph, entries with names, parts, URL, status); shape seen on LINDAS PROD
    g.parse(data="""
        @prefix schema: <http://schema.org/> . @prefix sld: <https://schema.ld.admin.ch/> .
        @prefix xsd: <http://www.w3.org/2001/XMLSchema#> . @prefix td: <https://register.ld.admin.ch/termdat/> .
        <https://lindas.admin.ch/fch/termdat> {
          td:3178 a schema:DefinedTerm, sld:ValidatedEntry ;
            schema:name "Bundesamt für Umwelt"@de, "Office fédéral de l'environnement"@fr, "Ufficio federale dell'ambiente"@it,
              "Federal Office for the Environment"@en, "Uffizi federal d'ambient"@rm ;
            schema:URL "https://www.termdat.bk.admin.ch/entry/3178"^^xsd:anyURI ; schema:hasPart <https://register.ld.admin.ch/termdat/3178/abbr> .
          <https://register.ld.admin.ch/termdat/3178/abbr> a schema:DefinedTerm ; schema:name "BAFU"@de, "OFEV"@fr ; schema:position 2 .
          td:470896 a schema:DefinedTerm, sld:ValidatedEntry ; schema:name "Umwelt"@de, "environnement"@fr ;
            schema:URL "https://www.termdat.bk.admin.ch/entry/470896"^^xsd:anyURI .
          td:999 a schema:DefinedTerm, sld:InProgressEntry ; schema:name "Umweltschutz"@de ;
            schema:URL "https://www.termdat.bk.admin.ch/entry/999"^^xsd:anyURI ; schema:hasPart <https://register.ld.admin.ch/termdat/999/term> .
          <https://register.ld.admin.ch/termdat/999/term> a schema:DefinedTerm ; schema:name "protection de l'environnement"@fr ; schema:position 1 .
          td:1000 a schema:DefinedTerm, sld:ValidatedEntry ; schema:name "Zitat \\"x\\""@de, "citation"@fr ;
            schema:URL "https://www.termdat.bk.admin.ch/entry/1000"^^xsd:anyURI .
        }
    """, format="trig")
    g.parse(data=f"""
        @prefix schema: <http://schema.org/> . @prefix cube: <https://cube.link/> .
        @prefix dcat: <http://www.w3.org/ns/dcat#> . @prefix dct: <http://purl.org/dc/terms/> .
        @prefix xsd: <http://www.w3.org/2001/XMLSchema#> .
        <{MOCK_CUBE}> a cube:Cube ;
            schema:name "Holzverarbeitungserhebung"@de, "Enquête sur la transformation du bois"@fr ;
            schema:description "Rundholzeinschnitt der Sägereien, \\"Kubikmeter\\", Zürich"@de ;
            schema:publisher <https://register.ld.admin.ch/opendataswiss/org/bundesamt-fur-umwelt-bafu> ;
            schema:creator <https://register.ld.admin.ch/opendataswiss/org/bundesamt-fur-umwelt-bafu> ;
            schema:contributor <https://register.ld.admin.ch/opendataswiss/org/wsl> ;
            schema:contactPoint [ schema:name "Sektion Holzwirtschaft" ; schema:email "wood@bafu.admin.ch" ] ;
            schema:dateCreated "2024-03-01"^^xsd:date ; schema:datePublished "2024-04-02"^^xsd:date ;
            schema:dateModified "2025-01-15T10:00:00Z"^^xsd:dateTime ;
            schema:creativeWorkStatus <https://ld.admin.ch/vocabulary/CreativeWorkStatus/Published> ;
            schema:workExample <https://ld.admin.ch/application/visualize> ;
            dcat:theme <http://publications.europe.eu/resource/authority/data-theme/AGRI> ;
            dct:accrualPeriodicity <http://publications.europe.eu/resource/authority/frequency/ANNUAL> ;
            cube:observationConstraint <{MOCK_CUBE}/shape> .
        @prefix qudt: <http://qudt.org/schema/qudt/> . @prefix unit: <http://qudt.org/vocab/unit/> .
        @prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .
        @prefix cur: <http://qudt.org/vocab/currency/> .
        unit:M3 a qudt:Unit ; rdfs:label "Cubic Metre"@en, "Kubikmeter"@de, "mètre cube"@fr ; qudt:symbol "m³" .
        unit:PERCENT a qudt:Unit ; rdfs:label "Percent"@en, "Prozent"@de ; qudt:symbol "%" .
        cur:CHF a qudt:CurrencyUnit ; rdfs:label "Swiss Franc"@en, "Schweizer Franken"@de ; qudt:symbol "CHF" .
        unit:CCY_EUR a qudt:CurrencyUnit, qudt:Unit ; rdfs:label "Euro"@en ; qudt:symbol "€" .
        cur:EUR a qudt:CurrencyUnit ; rdfs:label "Euro"@en, "Euro (Deutsch)"@de ; qudt:symbol "€" .
        unit:KiloGM a qudt:Unit ; rdfs:label "Kilogram"@en .
        unit:NUM a qudt:Unit ; rdfs:label "Number"@en, "Anzahl"@de, "Zahl"@de .
        <https://example.org/not-qudt/FOO> a qudt:Unit ; rdfs:label "Foo"@en .
        <https://example.org/only-german/1> a cube:Cube ; schema:name "Nur Deutsch"@de ;
            schema:dateModified "2023-01-01"^^xsd:date .
        <https://example.org/expired/1> a cube:Cube ; schema:name "Abgelaufen"@de, "Expiré"@fr ;
            schema:dateModified "2026-01-01"^^xsd:date ; schema:expires "2026-02-01"^^xsd:date .
    """, format="turtle")
    return g


def serve():
    graph = mock_graph()

    class Quiet(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def do_POST(self):
            # stand-in SPARQL endpoint: /mock-sparql/<name>
            if not self.path.startswith("/mock-sparql/"):
                self.send_error(404)
                return
            import urllib.parse
            body = self.rfile.read(int(self.headers.get("Content-Length", 0))).decode("utf-8")
            query = urllib.parse.parse_qs(body)["query"][0]
            MOCK_LOG.append((self.path.rsplit("/", 1)[-1], query))
            result = graph.query(query)
            if result.type == "CONSTRUCT":
                payload, ctype = result.graph.serialize(format="nt"), "application/n-triples"
            else:
                payload, ctype = result.serialize(format="json").decode("utf-8"), "application/sparql-results+json"
            data = payload.encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", ctype)
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

    handler = functools.partial(Quiet, directory=str(ROOT))
    httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd, f"http://127.0.0.1:{httpd.server_address[1]}/index.html"


def main():
    print("1. schema in sync with installed pylindas")
    repo_schema = json.loads((ROOT / "schema" / "cube_description.schema.json").read_text(encoding="utf-8"))
    check(repo_schema == load_schema(), "schema/cube_description.schema.json matches pylindas")
    js = (ROOT / "js" / "schema.js").read_text(encoding="utf-8")
    js_json = js[js.index("window.CUBE_SCHEMA = ") + len("window.CUBE_SCHEMA = "):].rstrip().rstrip(";")
    check(json.loads(js_json) == repo_schema, "js/schema.js matches schema/cube_description.schema.json")

    httpd, url = serve()
    with sync_playwright() as p:
        launch = {"executable_path": os.environ["CHROME"]} if os.environ.get("CHROME") else {}
        browser = p.chromium.launch(**launch)
        ctx = browser.new_context(locale="de-CH")
        page = ctx.new_page()
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.on("dialog", lambda d: d.accept())
        page.goto(url)
        page.wait_for_function("window.CubeEditor !== undefined")

        print("2. import / export round trip of pylindas example descriptions")
        for fx in FIXTURES:
            text = fx.read_text(encoding="utf-8")
            ok = page.evaluate("t => CubeEditor.importYamlText(t)", text)
            exported = page.evaluate("CubeEditor.exportData()")
            yml = page.evaluate("CubeEditor.toYaml()")
            check(ok and exported == normalise(yaml.safe_load(text)), f"{fx.name}: content unchanged")
            violations = validate_description(yaml.safe_load(yml))
            check(not violations, f"{fx.name}: exported YAML valid for pylindas {violations or ''}")

        print("3. expert -> contributor -> expert")
        load_example(page)
        link = page.evaluate("CubeEditor.linkFor('contrib', false)")
        check(len(link) < 4000, f"contributor link is {len(link)} characters")
        c = ctx.new_page()
        c.on("pageerror", lambda e: errors.append(str(e)))
        c.goto(link)
        c.wait_for_selector("#progress")
        check(c.locator(".mode-badge.contrib").count() == 1, "link opens in contributor view")
        check(c.locator('.others input[data-path="/Identifier"]').is_disabled(), "unmarked fields are read-only")
        # required by default: de, fr, it, en (rm optional)
        c.locator('textarea[data-path="/Description/fr"]').fill("Un exemple de cube")
        c.locator('textarea[data-path="/Description/it"]').fill("Un esempio di cubo")
        for dk in ("Jahr", "Station", "Wert", "Standardfehler"):
            for lang in ("fr", "it", "en"):
                c.locator(f'textarea[data-path="/dimensions/{dk}/description/{lang}"]').fill(f"Text {dk} {lang}")
        c.locator('input[data-path="/dimensions/Wert/unit"]').fill("KiloGM")
        c.wait_for_timeout(500)
        check(c.locator("#progress .label").inner_text().startswith("12 von 12"), "progress shows all marked fields done")
        check(c.locator("#status .ok").count() == 1, "status bar says ready for pylindas")
        ret = c.evaluate("CubeEditor.linkFor('expert', true)")
        r = ctx.new_page()
        r.goto(ret)
        r.wait_for_selector(".banner")
        check(r.locator('textarea[data-path="/Description/fr"]').input_value() == "Un exemple de cube", "return link carries the input")
        final = yaml.safe_load(r.evaluate("CubeEditor.toYaml()"))
        check(final["dimensions"]["Wert"]["unit"] == "KiloGM", "unit is in the exported YAML")
        check(not validate_description(final), "final YAML valid for pylindas")
        print("4. fresh start")
        spec = importlib.util.spec_from_file_location("s2d", ROOT / "tools" / "shape_to_description.py")
        s2d = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(s2d)
        _, converted = s2d.convert(str(ROOT / "tests" / "fixtures" / "wood-processing-survey.shape.ttl"))
        wp_yaml = s2d.to_yaml(converted)          # the shape as a description.yml (used again in 11 and 12)
        check(yaml.safe_load(wp_yaml) == converted, "tools/shape_to_description.py writes the template as YAML")
        filled = json.loads(json.dumps(converted))
        filled.update({"Name": {"de": "Holzverarbeitung"}, "Description": {"de": "Erhebung"},
                       "Contact Point": {"E-Mail": "x@example.ch", "Name": "BAFU"}})
        check(not validate_description(filled), "template + name/description/contact is valid for pylindas")
        f = ctx.new_page()
        f.on("pageerror", lambda e: errors.append(str(e)))
        f.on("dialog", lambda d: d.accept())
        f.goto(url)
        f.wait_for_function("window.CubeEditor !== undefined")
        f.wait_for_selector(".card.welcome")
        check(f.evaluate("CubeEditor.state.data") == {"Visualize": True, "Opendataswiss": True},
              "fresh start is empty, with Visualize and opendata.swiss ticked")
        check(f.locator('input[data-path="/Visualize"]').is_checked() and f.locator('input[data-path="/Opendataswiss"]').is_checked(),
              "both checkboxes are shown ticked")
        check(f.evaluate("CubeEditor.state.ui.highlight") == LANG_PATTERNS,
              "default: all language fields are asked")
        clink = f.evaluate("CubeEditor.linkFor('contrib', false)")
        cf = ctx.new_page()
        cf.goto(clink)
        cf.wait_for_selector("#progress")
        paths = cf.eval_on_selector_all(".yourpart .field[data-path]", "els => els.map(e => e.dataset.path)")
        check(paths == ["/Name", "/Description"], f"contributor of an empty template is asked for the cube's title and description {paths}")
        cf.close()

        print("5. drag & drop import")
        drop_js = """([name, text]) => {
            const dt = new DataTransfer(); dt.items.add(new File([text], name, {type: 'text/yaml'}));
            for (const type of ['dragenter', 'dragover', 'drop'])
              document.dispatchEvent(new DragEvent(type, {dataTransfer: dt, bubbles: true, cancelable: true}));
        }"""
        f.evaluate(drop_js, ["notes.txt", "hello"])
        f.wait_for_timeout(300)
        check(f.evaluate("CubeEditor.state.data") == {"Visualize": True, "Opendataswiss": True}, "dropping a non-YAML file changes nothing")
        f.evaluate(drop_js, ["description.yml", (ROOT / "tests" / "fixtures" / "mock.yml").read_text(encoding="utf-8")])
        f.wait_for_function("CubeEditor.state.data.Identifier === 'mock-example'")
        check(True, "dropping a description.yml imports it")
        check(f.locator("#drop-overlay.show").count() == 0, "drop overlay is hidden again")
        f.close()

        print("6. time columns follow cube.link :TemporalDimensionConstraint")
        # expected verdicts were cross-checked with pyshacl against cube.link validation/profile-visualize.ttl
        rejected = set()
        for dt in ("gYear", "gYearMonth", "date", "dateTime"):
            rejected.add((dt, "ordinal", False))
        for dt in ("float", None):
            rejected.add((dt, "interval", False))
        ok_rule = True
        for dt in ("gYear", "gYearMonth", "date", "dateTime", "float", None):
            for scale in ("ordinal", "interval"):
                for unit in (False, True):
                    dk = {"type": "temporal", **({"unit": "year"} if unit else {})}
                    dim = {"name": {"de": "x"}, "description": {"de": "x"}, "path": "y",
                           "dimension-type": "Key Dimension", "scale-type": scale, "data-kind": dk}
                    if dt:
                        dim["datatype"] = dt
                    levels = page.evaluate(
                        "d => { CubeEditor.state.data = {dimensions: {y: d}};"
                        " return CubeEditor.validate().filter(i => i.path == '/dimensions/y/data-kind').map(i => i.level) }", dim)
                    expected_error = (dt, scale, unit) in rejected
                    if ("error" in levels) != expected_error or (not unit and not expected_error and "warn" not in levels):
                        ok_rule = False
                        print(f"     mismatch: {dt} {scale} unit={unit} -> {levels}")
        check(ok_rule, "24 combinations of data type, scale and unit match cube.link")
        print("7. import from LINDAS (stand-in endpoint)")
        import rdflib
        shape_nt = rdflib.Graph().parse(ROOT / "tests" / "fixtures" / "wood-processing-survey.shape.ttl",
                                        format="turtle").serialize(format="nt")
        js_conv = page.evaluate("nt => LINDAS.toDescription(LINDAS.parseNTriples(nt), null)", shape_nt)
        check(js_conv == converted, "js/lindas.js and tools/shape_to_description.py convert the shape identically")
        tricky_nt = (r'<http://a> <http://b> "Z\u00FCrich \"x\""@DE-ch .' + "\n"
                     + r'_:b1.x <http://b> "2"^^<http://www.w3.org/2001/XMLSchema#int> .')
        tricky = page.evaluate("nt => LINDAS.parseNTriples(nt).triples.map(t => t[2])", tricky_nt)
        check(tricky == [{"t": "lit", "v": 'Zürich "x"', "lang": "de-ch"},
                         {"t": "lit", "v": "2", "dt": "http://www.w3.org/2001/XMLSchema#int"}], "N-Triples escapes, language tags and datatypes")
        lp = ctx.new_page()
        lp.on("pageerror", lambda e: errors.append(str(e)))
        lp.on("dialog", lambda d: d.accept())
        lp.goto(url)
        lp.wait_for_function("window.CubeEditor !== undefined")
        lp.select_option("header select", "fr")
        lp.evaluate("""base => { for (const k of Object.keys(LINDAS.ENDPOINTS)) LINDAS.ENDPOINTS[k].url = base + '/mock-sparql/' + k; }""",
                    url.rsplit("/", 1)[0])
        MOCK_LOG.clear()
        lp.evaluate("CubeEditor.state.ui.highlight = []")      # the expert had removed all marks
        lp.get_by_role("button", name="⌕ Charger depuis LINDAS").click()
        lp.wait_for_selector(".lindas-item")
        names = lp.eval_on_selector_all(".lindas-item .lindas-name", "els => els.map(e => e.textContent)")
        check(MOCK_LOG and MOCK_LOG[-1][0] == "PROD", "PROD is the default endpoint")
        check('FILTER(LANG(?name) = "fr")' in MOCK_LOG[-1][1], "list query filters names in the app language (fr)")
        check(names == ["Enquête sur la transformation du bois"], f"only current cubes with a French name are listed {names}")
        lp.select_option("dialog select", "INT")
        lp.wait_for_timeout(500)
        check(MOCK_LOG[-1][0] == "INT", "switching to INT queries the INT endpoint")
        lp.select_option("dialog select", "TEST")
        lp.wait_for_selector(".lindas-item")
        check(MOCK_LOG[-1][0] == "TEST", "switching to TEST queries the TEST endpoint")
        lp.fill("dialog input[type=search]", "nichts-passt")
        check(lp.locator(".lindas-item").count() == 0, "search filters the list")
        lp.fill("dialog input[type=search]", "bois")
        lp.locator(".lindas-item").first.click()
        lp.wait_for_function("CubeEditor.state.data.Name && CubeEditor.state.data.Name.fr")
        check(any("CONSTRUCT" in q and MOCK_CUBE in q and "observationConstraint" in q for _, q in MOCK_LOG), "the chosen cube is fetched with CONSTRUCT")
        d = lp.evaluate("CubeEditor.exportData()")
        check(d["Name"] == {"de": "Holzverarbeitungserhebung", "fr": "Enquête sur la transformation du bois"}, "cube names imported")
        check(d["Description"]["de"].endswith('"Kubikmeter", Zürich'), "cube description imported (escapes intact)")
        check(d["Contact Point"] == {"E-Mail": "wood@bafu.admin.ch", "Name": "Sektion Holzwirtschaft"}, "contact point imported")
        check(d["Contributor"] == [{"IRI": "https://register.ld.admin.ch/opendataswiss/org/wsl"}], "organisations come from the cube, not observedBy")
        check((d["Date Created"], d["Date Published"], d["Work Status"], d["Visualize"], d["Accrual Periodicity"]) ==
              ("2024-03-01", "2024-04-02", "Published", True, "yearly"), "dates, status, visualize and update frequency imported")
        check(d["Themes"] == [{"IRI": "http://publications.europe.eu/resource/authority/data-theme/AGRI"}], "themes imported")
        check(d["dimensions"] == converted["dimensions"], "all 6 columns imported with the full shape")
        check(not validate_description(yaml.safe_load(lp.evaluate("CubeEditor.toYaml()"))),
              "imported cube is a complete, valid description for pylindas")
        check(lp.locator("dialog[open]").count() == 0, "dialog closes after the import")
        check(set(lp.evaluate("CubeEditor.state.ui.highlight")) >= set(LANG_PATTERNS), "after a LINDAS import all language fields are asked again")
        lp.close()

        print("8. every language field is asked")
        ap = ctx.new_page()
        ap.on("pageerror", lambda e: errors.append(str(e)))
        ap.on("dialog", lambda d: d.accept())
        ap.goto(url)
        ap.wait_for_function("window.CubeEditor !== undefined")
        check(ap.evaluate("CubeEditor.state.ui.highlight") == LANG_PATTERNS, "default marks cover all five kinds of language fields")
        ap.evaluate("CubeEditor.state.ui.highlight = []")      # the expert had removed all marks
        gl_text = (ROOT / "tests" / "fixtures" / "greenhouse_limit.yml").read_text(encoding="utf-8")
        ap.evaluate("t => CubeEditor.importYamlText(t)", gl_text)
        check(set(ap.evaluate("CubeEditor.state.ui.highlight")) >= set(LANG_PATTERNS), "after a YAML import all language fields are asked again")
        gl = yaml.safe_load(gl_text)
        n_ann = sum(len(d.get("annotation") or []) for d in gl["dimensions"].values())
        check(n_ann > 0, f"fixture has {n_ann} annotations")
        # expert view: annotation names are form fields, synced with the raw YAML box
        dk_ann = next(k for k, d in gl["dimensions"].items() if d.get("annotation"))
        ann_rm = f'/dimensions/{dk_ann}/annotation/0/name/rm'
        ap.locator(f'.raw-details >> nth=0').evaluate("d => d.open = true")
        ap.locator(f'input[data-path="{ann_rm}"]').fill("Finamira 2030")
        raw_txt = ap.locator(f'textarea[data-path="/dimensions/{dk_ann}/annotation"]').input_value()
        check("Finamira 2030" in raw_txt, "editing an annotation name updates the raw YAML box")
        # a column added by hand
        ap.get_by_role("button", name="Spalte hinzufügen").first.click()
        ap.fill("dialog input", "Neue Spalte")
        ap.locator("dialog").get_by_role("button", name="OK").click()
        ap.wait_for_function("CubeEditor.state.data.dimensions['Neue Spalte'] !== undefined")
        clink = ap.evaluate("CubeEditor.linkFor('contrib', false)")
        cp = ctx.new_page()
        cp.on("pageerror", lambda e: errors.append(str(e)))
        cp.on("dialog", lambda d: d.accept())
        cp.goto(clink)
        cp.wait_for_selector("#progress")
        paths = cp.eval_on_selector_all(".yourpart .field[data-path]", "els => els.map(e => e.dataset.path)")
        n_dims = len(gl["dimensions"]) + 1
        expected = 2 + 2 * n_dims + n_ann
        check(len(paths) == expected, f"contributor is asked for {len(paths)} language fields (expected {expected}: "
              f"2 cube + 2×{n_dims} columns incl. the new one + {n_ann} annotation names)")
        check(all(p.split("/")[-1] in ("Name", "Description", "name", "description") for p in paths), "and nothing else")
        check('/dimensions/Neue Spalte/name' in paths and '/dimensions/Neue Spalte/description' in paths, "the column added by hand is included")
        cp.locator(f'input[data-path="/dimensions/{dk_ann}/annotation/1/name/rm"]').fill("Finamira 2050")
        cp.wait_for_timeout(300)
        out = yaml.safe_load(cp.evaluate("CubeEditor.toYaml()"))
        a1 = out["dimensions"][dk_ann]["annotation"][1]
        orig = gl["dimensions"][dk_ann]["annotation"][1]
        check(a1["name"]["rm"] == "Finamira 2050" and a1["value"] == orig["value"] and a1["context"] == orig["context"],
              "contributor's annotation name is saved; value and context stay untouched")
        cp.close()
        ap.close()

        print("9. links made with earlier versions")
        links = json.loads((ROOT / "tests" / "fixtures" / "links.json").read_text(encoding="utf-8"))
        for link in links:
            ex = link["expect"]
            op = ctx.new_page()
            op.on("pageerror", lambda e: errors.append(str(e)))
            op.goto(url + "#" + link["hash"])
            op.wait_for_function("window.CubeEditor !== undefined && CubeEditor.state.data.Identifier !== undefined")
            st = op.evaluate("""() => { const S = CubeEditor.state; return {mode: S.mode, returned: S.returned,
                identifier: S.data.Identifier, highlight: S.ui.highlight, langs: S.ui.langs, notes: S.ui.notes,
                title: S.ui.title, toast: document.querySelector('#toast').className.includes('show')}; }""")
            value = op.evaluate("p => p.split('/').slice(1).reduce((o, k) => o && o[k], CubeEditor.state.data)", ex["path"])
            ok = (st["mode"] == ex["mode"] and st["returned"] == ex["returned"] and st["identifier"] == ex["identifier"]
                  and st["highlight"] == ex["highlight"] and st["langs"] == ex["langs"] and st["notes"] == ex["notes"]
                  and st["title"] == ex["title"] and value == ex["value"] and not st["toast"])
            if ex["mode"] == "contrib":
                ok = ok and op.locator(".mode-badge.contrib").count() == 1
            if ex["returned"]:
                ok = ok and op.locator(".banner").count() == 1
            check(ok, f'{link["made_with"]}: {link["kind"]} opens as it was made')
            op.close()
        fb = ctx.new_page()
        fb.on("pageerror", lambda e: errors.append(str(e)))
        fb.goto(url + "#" + links[0]["hash"][:300])          # cut off, as by an e-mail program
        fb.wait_for_selector("#toast.show")
        check("konnte nicht gelesen werden" in fb.locator("#toast").inner_text()
              and fb.evaluate("CubeEditor.state.data") == {"Visualize": True, "Opendataswiss": True},
              "a cut-off link opens an empty editor with a message")
        newer = fb.evaluate("CubeEditor.encodePayload({v: 99, m: 'c', d: {}, u: {}})")
        fb.goto(url + "#" + newer)
        fb.reload()
        fb.wait_for_selector("#toast.show")
        check("neueren Version" in fb.locator("#toast").inner_text()
              and fb.evaluate("CubeEditor.state.mode") == "expert",
              "a link from a newer editor version opens an empty editor with a message")
        fb.close()

        print("10. title, message, version, issue links")
        vjs = (ROOT / "js" / "version.js").read_text(encoding="utf-8")
        version = re.search(r'version:\s*"([^"]+)"', vjs).group(1)
        check(re.fullmatch(r"(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[0-9A-Za-z.-]+)?", version) is not None,
              f"js/version.js has a semver version ({version})")
        check(f"## [{version}]" in (ROOT / "CHANGELOG.md").read_text(encoding="utf-8"), f"CHANGELOG.md has an entry for {version}")
        with tempfile.TemporaryDirectory() as tmp:
            vcopy = pathlib.Path(tmp) / "version.js"
            vcopy.write_text(vjs, encoding="utf-8")
            subprocess.run([sys.executable, str(ROOT / "tools" / "stamp_version.py"), str(vcopy), "--commit", "0123456789abcdef0123456789abcdef01234567",
                            "--repository", "new-owner/editor", "--built", "2026-12-19T14:00:00Z"], check=True, capture_output=True)
            stamped = vcopy.read_text(encoding="utf-8")
        check('commit: "0123456789abcdef0123456789abcdef01234567",' in stamped and 'repository: "new-owner/editor",' in stamped
              and f'version: "{version}"' in stamped, "tools/stamp_version.py fills in commit and repository, keeps the version")
        tpl_dir = ROOT / ".github" / "ISSUE_TEMPLATE"
        bug_tpl = yaml.safe_load((tpl_dir / "bug_report.yml").read_text(encoding="utf-8"))
        fields = [b for b in bug_tpl["body"] if b["type"] != "markdown"]
        yaml.safe_load((tpl_dir / "feature_request.yml").read_text(encoding="utf-8"))
        consent = fields[-1]["attributes"]["options"][0]["label"] if fields[-1].get("id") == "privacy" else ""
        check(fields[-2]["id"] == "link" and fields[-2]["type"] == "input" and fields[-1]["id"] == "privacy"
              and not {"version", "language", "view"} & {f.get("id") for f in fields} and "browser" in {f.get("id") for f in fields},
              "issue templates are valid; the bug form has the link as a one-line field right above the privacy checkbox, no fields the link holds")
        check(consent.startswith("**") and consent.count("**") >= 4 and "Link zum Nachvollziehen" in consent and "Link to reproduce" in consent,
              "the privacy consent is bold (de and en) and covers the data in the link field")
        vp = ctx.new_page()
        vp.on("pageerror", lambda e: errors.append(str(e)))
        vp.on("dialog", lambda d: d.accept())
        vp.goto(url)
        vp.wait_for_function("window.CubeEditor !== undefined")
        check(vp.locator("#editor-version").inner_text() == f"Version v{version}", "footer shows the version")
        check(vp.locator("#report-issue").count() == 0, "issue links are hidden when the repository is unknown (local)")
        cases = [("rdataflow.github.io", "/pylindas-description-editor/", "rdataflow/pylindas-description-editor"),
                 ("New-Owner.github.io", "/pylindas-description-editor/index.html", "New-Owner/pylindas-description-editor"),
                 ("bafu.github.io", "/", "bafu/bafu.github.io"), ("bafu.github.io", "/index.html", "bafu/bafu.github.io"),
                 ("editor.example.ch", "/", None), ("127.0.0.1", "/index.html", None)]
        got = [vp.evaluate("([h, p]) => CubeEditor.repoFromLocation(h, p)", [h_, p_]) for h_, p_, _ in cases]
        check(got == [c[2] for c in cases], f"repository is derived from the GitHub Pages address {got}")
        vp.evaluate("""() => { Object.assign(CubeEditor.editor, {commit: '0123456789abcdef0123456789abcdef01234567',
                                                               repository: 'new-owner/editor'}); CubeEditor.render(); }""")
        check(vp.locator("#editor-version").inner_text() == f"Version v{version} (0123456)"
              and vp.locator("#editor-version").get_attribute("href") == "https://github.com/new-owner/editor/commit/0123456789abcdef0123456789abcdef01234567",
              "footer shows the commit and links it")
        bug = vp.locator("#report-issue").get_attribute("href")
        from urllib.parse import urlparse, parse_qs
        bq = parse_qs(urlparse(bug).query)
        check(bug.startswith("https://github.com/new-owner/editor/issues/new?template=bug_report.yml&")
              and set(bq) == {"template", "link", "browser"} and bq["link"][0] == vp.url
              and bq["browser"][0].endswith(f"· Editor v{version} (0123456)"),
              "bug link pre-fills the current editor link and the browser (incl. editor version)")
        check(vp.locator("#suggest-idea").get_attribute("href") == "https://github.com/new-owner/editor/issues/new?template=feature_request.yml",
              "idea link opens the feature template")
        load_example(vp)
        vp.wait_for_function("location.hash.startsWith('#z=')")
        vp.wait_for_function("new URL(document.querySelector('#report-issue').href).searchParams.get('link') === location.href")
        check(True, "after a change the bug link carries the new editor link")
        vp.evaluate("""() => { let t = ''; for (let i = 0; i < 12000; i++) t += Math.random().toString(36).slice(2, 3);
                              CubeEditor.state.data.Description.de = t; }""")
        vp.locator('textarea[data-path="/Description/fr"]').fill("x")          # triggers the address update
        vp.wait_for_function("!new URL(document.querySelector('#report-issue').href).searchParams.has('link')")
        href_long = vp.locator("#report-issue").get_attribute("href")
        check(len(href_long) < 8000 and "browser=" in href_long, "a link too long for GitHub is left out, the rest stays")
        load_example(vp)
        clink = vp.evaluate("CubeEditor.linkFor('contrib', false)")
        check(vp.evaluate(f"CubeEditor.decodeHash('#' + {json.dumps(clink.split('#', 1)[1])})").get("ev") == version,
              "new links record the editor version (optional field ev)")
        tp = ctx.new_page()
        tp.goto(clink)
        tp.wait_for_selector(".intro h1")
        check(tp.locator(".intro h1").inner_text() == "Mock Cube – bitte ergänzen", "contributor title uses the cube name")
        check(tp.locator(".intro .message").inner_text().startswith("Vielen Dank, dass Sie bei der Beschreibung"),
              "generic default message without languages or measured values")
        tp.select_option("header select", "fr")
        check(tp.locator(".intro h1").inner_text() == "Cube fictif – merci de compléter", "title follows the interface language")
        tp.close()
        vp.close()

        print("11. unit field")
        up = ctx.new_page()
        up.on("pageerror", lambda e: errors.append(str(e)))
        up.on("dialog", lambda d: d.accept())
        up.goto(url)
        up.wait_for_function("window.CubeEditor !== undefined")
        MOCK_LOG.clear()
        up.evaluate("t => CubeEditor.importYamlText(t)", wp_yaml)
        up.evaluate("""base => { for (const k of Object.keys(LINDAS.ENDPOINTS)) LINDAS.ENDPOINTS[k].url = base + '/mock-sparql/' + k;
                                CubeEditor.clearUnitCache(); CubeEditor.render(); }""", url.rsplit("/", 1)[0])
        unit_input = up.locator('input[data-path="/dimensions/data/unit"]')
        unit_input.click()
        up.wait_for_selector(".combo-option")
        check(MOCK_LOG and MOCK_LOG[-1][0] == "PROD" and "FILTER(LANG(?label_prefered) = 'de')" in MOCK_LOG[-1][1]
              and "OPTIONAL" in MOCK_LOG[-1][1] and "qudt:symbol" in MOCK_LOG[-1][1] and "qudt:CurrencyUnit" in MOCK_LOG[-1][1],
              "units and currencies are queried from PROD with symbol and labels in the UI language (de)")
        ids = up.eval_on_selector_all(".combo-option .combo-id", "els => els.map(e => e.textContent)")
        check(ids == ["CCY_CHF", "CCY_EUR", "KiloGM", "M3", "NUM", "PERCENT"],
              f"QUDT units and currencies (both forms), each code once, sorted {ids}")
        check(up.locator('.field[data-path="/dimensions/data/unit"] .unit-hint').inner_text() == "= Kubikmeter (m³)",
              "the chosen unit's name and symbol are shown under the field")
        syms = up.eval_on_selector_all(".combo-option", "els => els.map(e => [e.querySelector('.combo-id').textContent, e.querySelector('.combo-symbol').textContent])")
        check(["M3", "m³"] in syms and ["PERCENT", "%"] in syms, "the list shows the symbols")
        unit_input.fill("chf")
        first = up.locator(".combo-option").first
        check(first.locator(".combo-id").inner_text() == "CCY_CHF" and first.locator(".combo-badge").inner_text() == "Währung"
              and first.locator(".combo-label").inner_text() == "Schweizer Franken",
              "a QUDT 2.1 currency (currency/CHF) is offered as CCY_CHF, marked as currency, label in German")
        unit_input.fill("€")
        eur = up.eval_on_selector_all(".combo-option", "els => els.map(e => e.textContent)")
        check(eur == ["CCY_EUR€Euro (Deutsch)Währung"], f"search by symbol; a currency in both forms appears once {eur}")
        unit_input.fill("chf")
        unit_input.press("ArrowDown")
        unit_input.press("Enter")
        check(up.evaluate("CubeEditor.state.data.dimensions.data.unit") == "CCY_CHF", "choosing CHF stores the code pylindas can write (CCY_CHF)")
        from pylindas.lindas.namespaces import UNIT
        check(str(getattr(UNIT, "CCY_CHF")) == "http://qudt.org/vocab/unit/CCY_CHF", "pylindas turns it into http://qudt.org/vocab/unit/CCY_CHF")
        unit_input.fill("kubik")
        check(up.eval_on_selector_all(".combo-option .combo-id", "els => els.map(e => e.textContent)") == ["M3"], "search by name (Kubik → M3)")
        unit_input.fill("kilo")
        labels = up.eval_on_selector_all(".combo-option", "els => els.map(e => e.textContent)")
        check(labels == ["KiloGMKilogram"], f"search by code; English label when there is none in German {labels}")
        unit_input.fill("pro")
        unit_input.press("ArrowDown")
        unit_input.press("Enter")
        check(up.evaluate("CubeEditor.state.data.dimensions.data.unit") == "PERCENT", "choose with the keyboard (Prozent → PERCENT)")
        unit_input.fill("FOO")
        up.wait_for_timeout(400)
        check(any(i["path"] == "/dimensions/data/unit" and i["level"] == "warn" for i in up.evaluate("CubeEditor.validate()")),
              "a code that is not in the LINDAS unit list gets a hint")
        unit_input.fill("M3")
        up.wait_for_timeout(400)
        check(not any(i["path"] == "/dimensions/data/unit" for i in up.evaluate("CubeEditor.validate()")), "a known code gets no hint")
        up.select_option("header select", "fr")
        unit_input = up.locator('input[data-path="/dimensions/data/unit"]')
        unit_input.click()
        up.wait_for_selector(".combo-option")
        check("FILTER(LANG(?label_prefered) = 'fr')" in MOCK_LOG[-1][1] and up.locator('.field[data-path="/dimensions/data/unit"] .unit-hint').inner_text() == "= mètre cube (m³)",
              "switching the interface to French loads French unit names")
        up.close()
        op2 = ctx.new_page()
        op2.on("pageerror", lambda e: errors.append(str(e)))
        op2.goto(url)
        op2.wait_for_function("window.CubeEditor !== undefined")
        op2.evaluate("t => CubeEditor.importYamlText(t)", wp_yaml)
        op2.evaluate("() => { LINDAS.ENDPOINTS.PROD.url = 'http://127.0.0.1:9/query'; CubeEditor.clearUnitCache(); CubeEditor.render(); }")
        op2.locator('input[data-path="/dimensions/data/unit"]').click()
        op2.wait_for_selector(".combo-option")
        check("konnte nicht geladen werden" in op2.locator(".combo-list:not([hidden])").inner_text()
              and op2.locator(".combo-option").count() > 10, "without LINDAS: short offline list with a note")
        op2.close()

        print("12. random example, copy contacts, index, folding, Copy YAML")
        mock_base = url.rsplit("/", 1)[0]
        rp = ctx.new_page()
        rp.on("pageerror", lambda e: errors.append(str(e)))
        rp.on("dialog", lambda d: d.accept())
        rp.goto(url)
        rp.wait_for_function("window.CubeEditor !== undefined")
        rp.evaluate("base => { for (const k of Object.keys(LINDAS.ENDPOINTS)) LINDAS.ENDPOINTS[k].url = base + '/mock-sparql/' + k; }", mock_base)
        MOCK_LOG.clear()
        rp.get_by_role("button", name="⚄ Beispiel laden").click()
        rp.wait_for_function("CubeEditor.state.data.Identifier === 'wood-processing-survey'", timeout=20000)
        check(all(name == "PROD" for name, _ in MOCK_LOG) and 'FILTER(LANG(?name) = "de")' in MOCK_LOG[0][1],
              "random example comes from PROD (cube list in the interface language); a cube without shape is skipped")
        check(len(rp.evaluate("Object.keys(CubeEditor.state.data.dimensions)")) == 6, "the example is loaded completely")
        # copy organisations and contact: only that chapter changes
        rp.evaluate("""() => { const d = CubeEditor.state.data; d.Name = {de: 'Mein Cube'};
            d['Contact Point'] = {Name: 'Alt', 'E-Mail': 'alt@example.ch'}; d.Publisher = [{IRI: 'https://example.org/alt'}]; CubeEditor.render(); }""")
        before = rp.evaluate("JSON.stringify(Object.fromEntries(Object.entries(CubeEditor.state.data).filter(([k]) => !['Publisher','Creator','Contributor','Contact Point'].includes(k))))")
        rp.get_by_role("button", name="⌕ Aus LINDAS laden").click()
        rp.wait_for_selector(".lindas-contacts")
        check(rp.locator(".lindas-entry").count() == rp.locator(".lindas-contacts").count() > 0, "every LINDAS entry has a person button")
        rp.locator(".lindas-entry", has_text="Holzverarbeitungserhebung").locator(".lindas-contacts").click()
        rp.wait_for_function("CubeEditor.state.data['Contact Point'].Name === 'Sektion Holzwirtschaft'")
        d = rp.evaluate("CubeEditor.state.data")
        after = rp.evaluate("JSON.stringify(Object.fromEntries(Object.entries(CubeEditor.state.data).filter(([k]) => !['Publisher','Creator','Contributor','Contact Point'].includes(k))))")
        check(d["Contact Point"] == {"E-Mail": "wood@bafu.admin.ch", "Name": "Sektion Holzwirtschaft"}
              and d["Publisher"] == [{"IRI": "https://register.ld.admin.ch/opendataswiss/org/bundesamt-fur-umwelt-bafu"}]
              and d["Contributor"] == [{"IRI": "https://register.ld.admin.ch/opendataswiss/org/wsl"}],
              "the person button replaces organisations and contact with those of the cube")
        check(before == after and d["Name"] == {"de": "Mein Cube"}, "everything else stays as it was")
        construct = [q for _, q in MOCK_LOG if "CONSTRUCT" in q]
        check(construct and "observationConstraint" not in construct[-1], "it fetches only the cube's metadata, not the shape")
        check(rp.locator("dialog[open]").count() == 0, "dialog closes after copying")
        # index and foldable chapters
        idx = rp.eval_on_selector_all(".chapter-index a", "els => els.map(e => e.dataset.indexChapter)")
        check(idx == ["general", "orgs", "publication", "dimensions", "advanced"], f"index lists the chapters in order {idx}")
        rp.locator("#chap-expert-general > summary").click()
        check(not rp.locator("#chap-expert-general").evaluate("d => d.open") and not rp.locator('[data-path="/Identifier"]').first.is_visible(),
              "a chapter folds when its heading is clicked")
        rp.evaluate("() => { delete CubeEditor.state.data.Identifier; CubeEditor.validate(); }")
        rp.locator("#status").get_by_role("button", name="Anzeigen").click()
        rp.locator(".issue-list button", has_text="Kennung").first.click()
        rp.wait_for_timeout(500)
        check(rp.locator("#chap-expert-general").evaluate("d => d.open") and rp.locator('[data-path="/Identifier"]').first.is_visible(),
              "jumping to a problem opens the folded chapter")
        check(rp.locator('.chapter-index [data-count-chapter="general"]').inner_text() != "", "the index shows the number of problems per chapter")
        rp.locator("#chap-expert-orgs > summary").click()
        rp.evaluate("CubeEditor.render()")
        check(not rp.locator("#chap-expert-orgs").evaluate("d => d.open"), "folded chapters stay folded when the page is redrawn")
        rp.locator('.chapter-index a[data-index-chapter="orgs"]').click()
        check(rp.locator("#chap-expert-orgs").evaluate("d => d.open"), "clicking a chapter in the index opens it")
        # Copy YAML lives in the status bar
        check(rp.locator("#status").get_by_role("button", name="YAML kopieren").count() == 1
              and rp.locator(".toolbar").get_by_role("button", name="YAML kopieren").count() == 0,
              "Copy YAML is in the status bar next to Download, not in the toolbar")
        rp.get_by_role("button", name="⌫ Löschen").click()
        check(rp.evaluate("CubeEditor.state.data") == {"Visualize": True, "Opendataswiss": True}, "Clear: Visualize and opendata.swiss ticked")
        rp.close()

        print("13. dates in Swiss format DD.MM.YYYY")
        dp = ctx.new_page()
        dp.on("pageerror", lambda e: errors.append(str(e)))
        dp.goto(url)
        dp.wait_for_function("window.CubeEditor !== undefined")
        load_example(dp)                                        # Date Created: 2024-08-26
        date_in = lambda: dp.locator('input[data-path="/Date Created"]')
        shown = {}
        for lang in ("de", "fr", "it", "en", "rm"):
            dp.select_option("header select", lang)
            shown[lang] = (date_in().input_value(), date_in().get_attribute("placeholder"))
        check(shown == {"de": ("26.08.2024", "TT.MM.JJJJ"), "fr": ("26.08.2024", "JJ.MM.AAAA"), "it": ("26.08.2024", "GG.MM.AAAA"),
                        "en": ("26.08.2024", "DD.MM.YYYY"), "rm": ("26.08.2024", "DD.MM.OOOO")},
              f"every language shows DD.MM.YYYY, with a placeholder in its own words {shown}")
        dp.select_option("header select", "en")
        date_in().fill("5/3/2024")
        date_in().blur()
        check(dp.evaluate("CubeEditor.state.data['Date Created']") == "2024-03-05" and date_in().input_value() == "05.03.2024",
              "other separators are accepted: 5/3/2024 → stored 2024-03-05, shown 05.03.2024")
        dp.select_option("header select", "de")
        date_in().fill("1.12.25")
        date_in().blur()
        check(dp.evaluate("CubeEditor.state.data['Date Created']") == "2025-12-01" and date_in().input_value() == "01.12.2025",
              "German: 1.12.25 → stored 2025-12-01, shown 01.12.2025")
        date_in().fill("2024-12-24")
        date_in().blur()
        check(dp.evaluate("CubeEditor.state.data['Date Created']") == "2024-12-24", "an ISO date is accepted too")
        date_in().fill("31.02.2024")
        date_in().blur()
        dp.wait_for_timeout(200)
        bad = [i for i in dp.evaluate("CubeEditor.validate()") if i["path"] == "/Date Created" and i["level"] == "error"]
        check(bad and "TT.MM.JJJJ" in bad[0]["msg"] and dp.evaluate("CubeEditor.state.data['Date Created']") == "2024-12-24",
              "an impossible date (31.02.) gets an error and does not overwrite the stored date")
        date_in().fill("28.02.2024")
        date_in().blur()
        dp.wait_for_timeout(200)
        check(not [i for i in dp.evaluate("CubeEditor.validate()") if i["path"] == "/Date Created" and i["level"] == "error"]
              and dp.evaluate("CubeEditor.state.data['Date Created']") == "2024-02-28", "correcting it removes the error")
        dp.evaluate("""() => { const pk = document.querySelector('.field[data-path="/Date Published"] .date-picker');
                               pk.value = '2025-01-15'; pk.dispatchEvent(new Event('change')); }""")
        check(dp.evaluate("CubeEditor.state.data['Date Published']") == "2025-01-15"
              and dp.locator('input[data-path="/Date Published"]').input_value() == "15.01.2025", "the calendar button's picker fills in the field")
        check(dp.locator('.field[data-path="/Date Created"] .date-button').count() == 1, "each date field has a calendar button")
        out = yaml.safe_load(dp.evaluate("CubeEditor.toYaml()"))
        check(out["Date Created"] == "2024-02-28" and out["Date Published"] == "2025-01-15", "the YAML keeps YYYY-MM-DD")
        date_in().fill("")
        date_in().blur()
        check("Date Created" not in dp.evaluate("CubeEditor.exportData()"), "an emptied field removes the date")
        check(dp.evaluate("CubeEditor.parseDate('29.2.2023')") is None and dp.evaluate("CubeEditor.parseDate('29.2.2024')") == "2024-02-29",
              "leap years are checked")
        dp.close()

        print("14. Cube Creator manual: units for measures, shapes, role help")
        mp = ctx.new_page()
        mp.on("pageerror", lambda e: errors.append(str(e)))
        mp.goto(url)
        mp.wait_for_function("window.CubeEditor !== undefined")
        load_example(mp)                       # Wert: Measure Dimension without unit; Standardfehler: Standard Error with unit
        issues = lambda path: [i["level"] for i in mp.evaluate("CubeEditor.validate()") if i["path"] == path]
        check(issues("/dimensions/Wert/unit") == ["error"], "a measure without unit is an error")
        check(mp.locator('.field[data-path="/dimensions/Wert/unit"] .req').count() == 1
              and mp.locator('.field[data-path="/dimensions/Jahr/unit"] .req').count() == 0,
              "the unit field is marked required for measures only")
        mp.evaluate("() => { delete CubeEditor.state.data.dimensions.Standardfehler.unit; }")
        check(issues("/dimensions/Standardfehler/unit") == [], "a standard error column without unit is fine")
        mp.locator('input[data-path="/dimensions/Wert/unit"]').fill("NUM")
        mp.wait_for_timeout(300)
        check(issues("/dimensions/Wert/unit") == [], "with a unit the error is gone")
        mp.evaluate("""() => { const d = CubeEditor.state.data.dimensions;
            d.Station['data-kind'] = {type: 'spatial-shape'}; d.Jahr['data-kind'] = {type: 'spatial-shape'}; d.Jahr.datatype = 'string'; }""")
        check(issues("/dimensions/Station/data-kind") == [] and "warn" in issues("/dimensions/Jahr/data-kind"),
              "Area (shape) on addresses (URI) is fine, on other values it gets a hint")
        role_help = mp.locator('.field[data-path="/dimensions/Wert/dimension-type"] .help').inner_text()
        check("Annotation" in role_help and "optionale Filter" in role_help, "the role help explains columns that are neither key nor measure")
        check("NUM" in mp.locator('.field[data-path="/dimensions/Wert/unit"] .help').inner_text()
              and "Pflicht bei Messwerten" in mp.locator('.field[data-path="/dimensions/Wert/unit"] .help').inner_text(),
              "the unit help says it is required for measures")
        mp.close()
        check("https://cube-validator.lindas.admin.ch/select" in (ROOT / "README.md").read_text(encoding="utf-8"),
              "README points to the LINDAS Cube Validator")

        print("15. CSV import: the header row adds columns, nothing else")
        cp = ctx.new_page()
        cp.on("pageerror", lambda e: errors.append(str(e)))
        cp.on("dialog", lambda d: d.accept())
        cp.goto(url)
        cp.wait_for_function("window.CubeEditor !== undefined")
        cp.select_option('select[aria-label="Language"]', "en")
        hdr = lambda text: cp.evaluate("t => CubeEditor.parseCsvHeader(t)", text)
        check(hdr("a,b,c\n1,2,3") == {"names": ["a", "b", "c"], "sep": ",", "bom": False}, "comma is the default separator")
        check(hdr("a;b;c\r\n1,5;2,5;3")["sep"] == ";" and hdr("a\tb\n1\t2")["sep"] == "\t", "semicolon and tab are recognised")
        check(hdr('"Wert, roh";"Ort ""alt""";x\n1;2;3')["names"] == ["Wert, roh", 'Ort "alt"', "x"], "quoted names keep separators and quotes")
        check(hdr('x\n')["names"] == ["x"] and hdr("")["names"] == [""], "single column and empty file")
        check(cp.locator('.toolbar input[type=file]').get_attribute("accept") == ".yml,.yaml,.json,.csv", "the file picker offers CSV too")
        check("CSV" in cp.locator(".toolbar button", has_text="Open file").get_attribute("title"), "the open button's tooltip mentions CSV")
        cp.evaluate(drop_js, ["description.yml", (ROOT / "tests" / "fixtures" / "mock.yml").read_text(encoding="utf-8")])
        cp.wait_for_function("CubeEditor.state.data.Identifier === 'mock-example'")
        before = cp.evaluate("JSON.stringify(CubeEditor.state.data.dimensions.Jahr)")
        csv = "Jahr;Station;Wert;Kanton-Nr.;Lärm (dB);value\n2020;Bern;1,5;2;55;x\n"
        cp.evaluate(drop_js, ["data.csv", csv])
        cp.wait_for_selector("dialog.dlg .csv-summary")
        dims = cp.evaluate("CubeEditor.state.data.dimensions")
        check(list(dims) == ["Jahr", "Station", "Wert", "Standardfehler", "Status", "Kanton-Nr.", "Lärm (dB)", "value"],
              "new columns are added after the existing ones, in CSV order")
        check(cp.evaluate("JSON.stringify(CubeEditor.state.data.dimensions.Jahr)") == before, "existing columns are kept unchanged")
        check(dims["Kanton-Nr."]["path"] == "kanton-nr" and dims["Lärm (dB)"]["path"] == "larm-db" and dims["value"]["path"] == "value-2",
              f"technical names are made from the column name and kept unique {[dims[k]['path'] for k in ('Kanton-Nr.', 'Lärm (dB)', 'value')]}")
        check(dims["Kanton-Nr."]["name"] == {} and dims["Kanton-Nr."]["description"] == {}, "new columns start with empty names and descriptions")
        summary = cp.locator("dialog.dlg").inner_text()
        check("3 new column" in summary and "Separator: ;" in summary, "the summary names the new columns and the separator")
        check("Standardfehler" in summary and "Status" in summary and "not in the CSV" in summary,
              "columns of the description missing from the CSV are listed")
        check("2020" not in json.dumps(cp.evaluate("CubeEditor.exportData()")) and "Bern" not in cp.evaluate("CubeEditor.linkFor('contrib', false)"),
              "no data values end up in the description or the link")
        hl = cp.evaluate("CubeEditor.state.ui.highlight")
        check(all(pt in hl for pt in LANG_PATTERNS), "language fields of the new columns are asked")
        cp.locator("dialog.dlg .dlg-foot button").click()
        n_dims = len(dims)
        cp.evaluate(drop_js, ["again.csv", "\ufeffJahr,,Jahr, Ort \n"])
        cp.wait_for_selector("dialog.dlg .csv-summary")
        summary = cp.locator("dialog.dlg").inner_text()
        dims = cp.evaluate("CubeEditor.state.data.dimensions")
        check(" Ort " in dims and "\ufeffJahr" not in dims and len(dims) == n_dims + 1, "the BOM is not part of the first name")
        check("without BOM" in summary and "more than once" in summary and "Column(s) 2 have no name" in summary and "space" in summary,
              "BOM, duplicate, nameless and space-padded columns get a warning")
        cp.locator("dialog.dlg .dlg-foot button").click()
        cp.evaluate("""() => { const dt = new DataTransfer();
            dt.items.add(new File([new Uint8Array([0x4a, 0x61, 0x68, 0x72, 0x3b, 0x4f, 0x72, 0x74, 0xe4, 0x0a])], 'latin1.csv', {type: 'text/csv'}));
            for (const type of ['dragenter', 'dragover', 'drop'])
              document.dispatchEvent(new DragEvent(type, {dataTransfer: dt, bubbles: true, cancelable: true})); }""")
        cp.wait_for_selector("dialog.dlg .msg.error")
        check("CSV UTF-8" in cp.locator("dialog.dlg").inner_text() and len(cp.evaluate("CubeEditor.state.data.dimensions")) == n_dims + 1,
              "a file that is not UTF-8 is refused with a hint and changes nothing")
        cp.locator("dialog.dlg .dlg-foot button").click()
        # columns of the description missing in the CSV: the summary asks whether to delete them
        before = cp.evaluate("CubeEditor.state.data.dimensions")
        cp.evaluate(drop_js, ["few.csv", "Jahr,Station,Wert\n"])
        cp.wait_for_selector("dialog.dlg .csv-missing")
        text = cp.locator("dialog.dlg .csv-missing").inner_text()
        n_missing = len(before) - 3
        check("Should they be deleted" in text and f"Yes, delete {n_missing} column(s)" in text, "the summary asks whether the missing columns may be deleted")
        cp.locator("dialog.dlg .csv-missing button", has_text="No, keep them").click()
        check(cp.evaluate("CubeEditor.state.data.dimensions") == before and "kept" in cp.locator("dialog.dlg").inner_text(), "'No' keeps them")
        cp.locator("dialog.dlg .dlg-foot button").click()
        cp.evaluate("""() => { CubeEditor.state.ui.highlight.push('/dimensions/Status/name'); }""")
        cp.evaluate(drop_js, ["few.csv", "Jahr,Station,Wert\n"])
        cp.wait_for_selector("dialog.dlg .csv-missing button.danger")
        cp.locator("dialog.dlg .csv-missing button.danger").click()
        check(list(cp.evaluate("CubeEditor.state.data.dimensions")) == ["Jahr", "Station", "Wert"], "'Yes' deletes exactly the missing columns")
        check(f"{n_missing} column(s) deleted" in cp.locator("dialog.dlg").inner_text(), "and confirms it")
        check(not any(x.startswith("/dimensions/Status") for x in cp.evaluate("CubeEditor.state.ui.highlight")), "their marks are gone too")
        cp.locator("dialog.dlg .dlg-foot button").click()
        check(cp.locator('.dim-card[data-path="/dimensions/Status"]').count() == 0, "the form no longer shows them")
        cp.close()

        print("16. CSV import: type, time and role suggestions")
        sp = ctx.new_page()
        sp.on("pageerror", lambda e: errors.append(str(e)))
        sp.on("dialog", lambda d: d.accept())
        sp.goto(url)
        sp.wait_for_function("window.CubeEditor !== undefined")
        sp.select_option('select[aria-label="Language"]', "en")
        sg = lambda name, vals: sp.evaluate("([n, v]) => { const r = CubeEditor.suggestColumn(n, v); return r && Object.assign({}, r.values, {dc: !!r.decimalComma}); }", [name, vals])
        key = lambda dt, sc, unit=None: dict({"datatype": dt, "dimension-type": "Key Dimension", "scale-type": sc, "dc": False},
                                             **({"data-kind": {"type": "temporal", "unit": unit}} if unit else {}))
        meas = lambda dt, dc=False: {"datatype": dt, "dimension-type": "Measure Dimension", "scale-type": "ratio", "dc": dc}
        cases = [
            ("Datum", ["2020-01-31", "2020-02-29"], key("date", "interval", "day"), "YYYY-MM-DD -> date, time column (day)"),
            ("Zeit", ["2020-01-31T10:00:00", "2020-01-31T11:00:00Z"], key("dateTime", "interval", "second"), "YYYY-MM-DDThh:mm:ss -> dateTime (second)"),
            ("Zeit", ["2020-01-31 10:00"], key("string", "nominal"), "other date/time formats are text"),
            ("Datum", ["2021-02-29"], key("string", "nominal"), "an impossible date is text"),
            ("Jahr", ["2020", "2021"], key("gYear", "interval", "year"), "a column named like a year -> gYear (year)"),
            ("x", ["2020", "2020", "2021", "2021"], key("gYear", "interval", "year"), "year-range values that stay or grow -> year"),
            ("x", ["2020"], meas("integer"), "a single 4-digit number without a year name stays a measure"),
            ("Kanton", ["1", "2", "3", "1", "2", "3"], key("integer", "nominal"), "IDs repeated per block (1-ZH, 2-BE, …) -> key"),
            ("Kanton", ["7", "7", "7"], key("integer", "nominal"), "constant numbers -> key"),
            ("BFS-Nr", ["351", "1"], key("integer", "nominal"), "a column named like an ID -> key"),
            ("Anzahl", ["17", "3", "250", "8"], meas("integer"), "arbitrary whole numbers -> measure"),
            ("Wert", ["1.5", "2"], meas("float"), "decimals -> measure (float)"),
            ("Wert", ["2", "1.5"], meas("float"), "second line whole, later decimal -> float"),
            ("Wert", ["1,5", "2"], meas("float", True), "decimal comma is recognised"),
            ("Wert", ["2", "abc"], key("string", "nominal"), "numbers mixed with text -> text"),
            ("Ort", ["Bern"], key("string", "nominal"), "text -> key, nominal"),
            ("Link", ["https://ld.admin.ch/canton/1"], key("URI", "nominal"), "addresses -> URI"),
            ("Wert", ["", "NA", "2", "5", "3"], meas("integer"), "pandas' empty values are skipped"),
        ]
        for name, vals, want, msg in cases:
            got = sg(name, vals)
            check(got == want, f"{msg} {'' if got == want else got}")
        check(sg("leer", ["", "NA"]) is None, "a column without values gets no suggestion")
        check(sp.evaluate("CubeEditor.parseCsv('a;b\\n\"x;1\";2\\n\\n3;4\\n', 10).rows") == [["x;1", "2"], ["3", "4"]],
              "data rows are split like the header, empty lines skipped")

        sp.evaluate(drop_js, ["description.yml", (ROOT / "tests" / "fixtures" / "mock.yml").read_text(encoding="utf-8")])
        sp.wait_for_function("CubeEditor.state.data.Identifier === 'mock-example'")
        csv = ("Jahr;Station;Wert;Datum;Kanton;Anzahl;Anteil;leer\n"
               "2020;Bern;1;2020-01-31;1;17;0,5;\n2020;Bern;1;2020-02-01;2;3;1,25;\n2021;Basel;2;2020-02-02;1;250;2;\n")
        cp_ = sp
        cp_.evaluate(drop_js, ["data.csv", csv])
        cp_.wait_for_selector("dialog.dlg .csv-sugg")
        summary = cp_.locator("dialog.dlg").inner_text()
        check("Suggestion" in summary and "date (YYYY-MM-DD)" in summary and "no values" in summary, "the summary shows a suggestion per new column")
        check('--sep ";" --decimal ","' in summary, "the summary names the pylindas options for separator and decimal comma")
        cp_.locator("dialog.dlg .dlg-foot button").click()
        dims = cp_.evaluate("CubeEditor.state.data.dimensions")
        check(dims["Datum"]["data-kind"] == {"type": "temporal", "unit": "day"} and dims["Kanton"]["dimension-type"] == "Key Dimension"
              and dims["Anzahl"]["dimension-type"] == "Measure Dimension" and dims["Anteil"]["datatype"] == "float",
              "suggestions are filled into the new columns")
        check("datatype" not in dims["leer"] and dims["Jahr"]["datatype"] == "URI", "no suggestion without values; existing columns untouched")
        sugg = cp_.evaluate("CubeEditor.state.ui.suggested")
        check("/dimensions/Datum/data-kind" in sugg and not any(x.startswith("/dimensions/Jahr/") for x in sugg),
              "suggested fields are remembered, only for new columns")
        marked = cp_.eval_on_selector_all('.dim-card[data-path="/dimensions/Datum"] .field.suggested', "els => els.map(e => e.dataset.path)")
        check(sorted(marked) == ["/dimensions/Datum/data-kind", "/dimensions/Datum/datatype", "/dimensions/Datum/dimension-type", "/dimensions/Datum/scale-type"],
              f"the suggested fields are marked in the form {marked}")
        check(cp_.locator('.field[data-path="/dimensions/Datum/datatype"] .sugg-badge').inner_text().strip() == "✎ Suggestion", "with a 'Suggestion' badge")
        cp_.evaluate("CubeEditor.validate()")
        iss = cp_.evaluate("CubeEditor.state.issues")
        check(any(i["path"] == "/dimensions/Datum" and "suggested" in i["msg"] for i in iss), "the problem list reminds to check the suggestions")
        check(not any(i["path"].startswith("/dimensions/Datum/data-kind") for i in iss), "the suggested time column passes the cube.link time rule")
        check(any(i["path"] == "/dimensions/Anzahl/unit" and i["level"] == "error" for i in iss), "a suggested measure still asks for a unit")
        link = cp_.evaluate("CubeEditor.linkFor('expert', false)")
        check(cp_.evaluate("async (l) => (await CubeEditor.decodeHash(l.split('#')[1])).u.suggested", link) == sugg, "the marks travel in the expert's link")
        cp_.select_option('select[data-path="/dimensions/Anzahl/scale-type"]', "interval")
        cp_.wait_for_timeout(200)
        sugg = cp_.evaluate("CubeEditor.state.ui.suggested")
        check("/dimensions/Anzahl/scale-type" not in sugg and "/dimensions/Anzahl/datatype" in sugg, "changing a field removes only its mark")
        check(cp_.locator('.field[data-path="/dimensions/Anzahl/scale-type"].suggested').count() == 0, "and the badge is gone")
        cp_.locator('.dim-card[data-path="/dimensions/Datum"] .sugg-accept').click()
        cp_.wait_for_timeout(200)
        sugg = cp_.evaluate("CubeEditor.state.ui.suggested")
        check(not any(x.startswith("/dimensions/Datum/") for x in sugg) and cp_.evaluate("CubeEditor.state.data.dimensions.Datum.datatype") == "date",
              "'Accept suggestions' keeps the values and removes the marks of that column")
        check(cp_.locator('.dim-card[data-path="/dimensions/Datum"] .field.suggested').count() == 0, "no marks left on that column")
        key_input = cp_.locator('.dim-card[data-path="/dimensions/Kanton"] .key-input')
        key_input.fill("Kanton-Nr"); key_input.dispatch_event("change")
        cp_.wait_for_timeout(200)
        sugg = cp_.evaluate("CubeEditor.state.ui.suggested")
        check("/dimensions/Kanton-Nr/datatype" in sugg and not any("/Kanton/" in x for x in sugg), "renaming a column keeps its marks")
        cp_.evaluate("t => CubeEditor.importYamlText(t)", (ROOT / "tests" / "fixtures" / "mock.yml").read_text(encoding="utf-8"))
        cp_.wait_for_timeout(200)
        check(cp_.evaluate("CubeEditor.state.ui.suggested") is None, "loading another description clears the marks")
        cp_.close()

        print("17. drag & drop of text: YAML, editor links, CSV header lines")
        tp = ctx.new_page()
        tp.on("pageerror", lambda e: errors.append(str(e)))
        tp.on("dialog", lambda d: d.accept())
        tp.goto(url)
        tp.wait_for_function("window.CubeEditor !== undefined")
        tp.select_option('select[aria-label="Language"]', "en")
        text_drop = """([text, sel]) => {
            const target = sel ? document.querySelector(sel) : document.body;
            const dt = new DataTransfer(); dt.setData('text/plain', text);
            let prevented = false;
            for (const type of ['dragenter', 'dragover', 'drop']) {
              const ev = new DragEvent(type, {dataTransfer: dt, bubbles: true, cancelable: true});
              target.dispatchEvent(ev);
              if (type === 'drop') prevented = ev.defaultPrevented;
            }
            return prevented;
        }"""
        mock_text = (ROOT / "tests" / "fixtures" / "mock.yml").read_text(encoding="utf-8")
        kind = lambda txt: tp.evaluate("async (t) => (await CubeEditor.classifyDroppedText(t)).kind", txt)
        check(kind(mock_text) == "yaml" and kind('{"Name": {"de": "X"}}') == "yaml", "a description in YAML or JSON is recognised")
        check(kind("a: 1\nb: 2") is None and kind("just a sentence") is None and kind("Jahr") is None,
              "other YAML, prose and a single word are not")
        check(kind("Jahr;Station;Wert") == "csv" and kind("Jahr,Wert\n2020,1.5\n") == "csv", "a CSV header line (with or without rows) is recognised")
        check(kind("https://example.org/editor/#z=not-a-payload") is None, "a link that cannot be read is not loaded")

        before = tp.evaluate("JSON.stringify(CubeEditor.state.data)")
        check(not tp.evaluate(text_drop, ["Jahr;Wert", 'input[type="text"]']) and tp.evaluate("JSON.stringify(CubeEditor.state.data)") == before,
              "text dropped into an input field is left to the browser")
        tp.evaluate(text_drop, ["random words", None])
        tp.wait_for_timeout(200)
        check(tp.evaluate("JSON.stringify(CubeEditor.state.data)") == before and "neither" in tp.locator(".toast").last.inner_text(),
              "unknown text changes nothing and says why")

        check(tp.evaluate(text_drop, [mock_text, None]), "text dropped outside fields is taken by the editor")
        tp.wait_for_function("CubeEditor.state.data.Identifier === 'mock-example'")
        check(True, "dropping YAML text loads the description")

        tp.evaluate("() => { CubeEditor.state.data.Identifier = 'from-link'; }")
        link = tp.evaluate("CubeEditor.linkFor('expert', false)")
        tp.evaluate("t => CubeEditor.importYamlText(t)", mock_text)
        tp.wait_for_function("CubeEditor.state.data.Identifier === 'mock-example'")
        tp.evaluate(text_drop, [link, None])
        tp.wait_for_function("CubeEditor.state.data.Identifier === 'from-link'")
        check(True, "dropping an editor link opens its content")
        tp.evaluate(text_drop, [link.split("#")[0] + "#z=AAAA", None])
        tp.wait_for_timeout(300)
        check(tp.evaluate("CubeEditor.state.data.Identifier") == "from-link", "a broken editor link changes nothing")
        check("Nothing was changed" in tp.locator(".toast").last.inner_text(), "and says so")
        def paste(text):
            tp.locator(".toolbar button", has_text="Paste file").click()
            tp.locator("dialog.dlg textarea").fill(text)
            tp.locator("dialog.dlg button.primary").click()
        old_link = "https://old-owner.github.io/pylindas-metadata-editor/#" + link.split("#")[1]
        tp.evaluate("t => CubeEditor.importYamlText(t)", mock_text)
        tp.wait_for_function("CubeEditor.state.data.Identifier === 'mock-example'")
        paste(old_link)
        tp.wait_for_function("CubeEditor.state.data.Identifier === 'from-link'")
        check(True, "Paste file opens an editor link, also one from an old address")
        paste(link.split("#")[0] + "#z=AAAA")
        tp.wait_for_timeout(300)
        check(tp.evaluate("CubeEditor.state.data.Identifier") == "from-link" and "Nothing was changed" in tp.locator(".toast").last.inner_text(),
              "a broken link pasted changes nothing and says so")
        paste(mock_text)
        tp.wait_for_function("CubeEditor.state.data.Identifier === 'mock-example'")
        check(True, "Paste file still loads YAML")
        tp.evaluate("() => { CubeEditor.state.data.Identifier = 'from-link'; }")

        n_dims = len(tp.evaluate("CubeEditor.state.data.dimensions"))
        tp.evaluate(text_drop, ["Jahr;Gemeinde;Anteil\n2020;Bern;0,5\n2021;Thun;1,5\n", None])
        tp.wait_for_selector("dialog.dlg")
        confirm_text = tp.locator("dialog.dlg").inner_text()
        check("2 column(s)" in confirm_text and "Gemeinde" in confirm_text and "Jahr" not in confirm_text,
              "dropped CSV text asks before adding columns, listing only the new ones")
        tp.locator("dialog.dlg .dlg-foot button.btn:not(.primary)").click()
        tp.wait_for_timeout(200)
        check(len(tp.evaluate("CubeEditor.state.data.dimensions")) == n_dims, "cancel adds nothing")
        tp.evaluate(text_drop, ["Jahr;Gemeinde;Anteil\n2020;Bern;0,5\n2021;Thun;1,5\n", None])
        tp.wait_for_selector("dialog.dlg button.primary")
        tp.locator("dialog.dlg button.primary").click()
        tp.wait_for_selector("dialog.dlg .csv-summary")
        dims = tp.evaluate("CubeEditor.state.data.dimensions")
        check(len(dims) == n_dims + 2 and dims["Anteil"]["datatype"] == "float" and dims["Gemeinde"]["datatype"] == "string",
              "confirmed, new columns are added with suggestions from the rows")
        tp.locator("dialog.dlg .dlg-foot button").click()
        contrib = tp.evaluate("CubeEditor.linkFor('contrib', false)")
        tp.goto(contrib)
        tp.wait_for_selector("#progress")
        before = tp.evaluate("JSON.stringify(CubeEditor.state.data)")
        tp.evaluate(text_drop, [mock_text, None])
        tp.wait_for_timeout(300)
        check(tp.evaluate("JSON.stringify(CubeEditor.state.data)") == before, "in the contributor view dropped text changes nothing")
        tp.close()

        print("18. cube.link opendata.swiss profile and LINDAS practice: one publisher, one creator, identifier name@org")
        op = ctx.new_page()
        op.on("pageerror", lambda e: errors.append(str(e)))
        op.on("dialog", lambda d: d.accept())
        op.goto(url)
        op.wait_for_function("window.CubeEditor !== undefined")
        op.select_option('select[aria-label="Language"]', "en")
        load_example(op)
        def errs(path):
            op.evaluate("CubeEditor.validate()")
            return [i["msg"] for i in op.evaluate("CubeEditor.state.issues") if i["path"] == path and i["level"] == "error"]
        check(errs("/Publisher") == [] and errs("/Creator") == [] and errs("/Identifier") == [], "the example meets all three rules")
        org = {"IRI": "https://register.ld.admin.ch/opendataswiss/org/other"}
        field = lambda k: op.locator(f'.field[data-path="/{k}"]')
        for k in ("Publisher", "Creator"):
            check(field(k).locator('input[type="url"]').count() == 1 and field(k).locator(".list button").count() == 0
                  and field(k).locator('input[type="text"]').count() == 0, f"{k}: exactly one IRI field, no name, no add/remove")
            op.evaluate("([k, o]) => { CubeEditor.state.data[k].push(o); CubeEditor.render(); }", [k, org])
            check(any("Exactly one" in m and "Now: 2" in m for m in errs("/" + k)), f"two entries in {k} (older data) are an error")
            check(field(k).locator('input[type="url"]').count() == 2 and field(k).locator("button.icon").count() == 2
                  and field(k).locator(".list > button.btn").count() == 0, f"{k}: older data shows both entries with remove, no add")
            field(k).locator("button.icon").last.click()
            check(errs("/" + k) == [] and field(k).locator(".list button").count() == 0, f"{k}: after removing one, back to a single field")
            op.evaluate("(k) => { delete CubeEditor.state.data[k]; CubeEditor.render(); }", k)
            check(errs("/" + k) != [] and field(k).locator('input[type="url"]').count() == 1, f"{k}: empty, the single field stays and it is an error")
            field(k).locator('input[type="url"]').fill(org["IRI"])
            check(op.evaluate("(k) => CubeEditor.exportData()[k]", k) == [org] and errs("/" + k) == [], f"{k}: typing into the field fills it")
        c = field("Contributor")
        check(c.locator('input[type="text"]').count() == 0 and c.locator('.list > button.btn').count() == 1, "Contributors: IRI only, several possible")
        c.locator('.list > button.btn').click()
        check(field("Contributor").locator('input[type="url"]').count() == op.evaluate("CubeEditor.state.data.Contributor.length"), "Contributors: add gives another IRI field")
        ok = lambda v: op.evaluate("(v) => { CubeEditor.state.data.Identifier = v; return true; }", v) and errs("/Identifier") == []
        check(ok("air-quality@bafu") and ok("UZ_2404@BAFU") and ok("a@b") and ok("mock-example") and ok("UZ-2404"),
              "identifiers with or without @organisation are accepted (any case, - and _)")
        check(not ok("air quality") and not ok("air quality@bafu") and not ok("a@b@c") and not ok("luft.zh@bafu")
              and not ok("@bafu") and not ok("bafu@"), "other identifiers are an error")
        warns = lambda: [i["msg"] for i in op.evaluate("CubeEditor.validate(), CubeEditor.state.issues") if i["path"] == "/Identifier" and i["level"] == "warn"]
        op.evaluate("() => { CubeEditor.state.data.Identifier = 'air-quality'; CubeEditor.state.data.Creator = [{IRI: 'https://example.org/org/office.of.mock'}]; }")
        check(any("@office.of.mock" in m for m in warns()), "without @, a creator slug that does not fit the pattern gets a warning")
        op.evaluate("() => { CubeEditor.state.data.Identifier = 'air-quality@mock'; }")
        check(warns() == [], "with its own @organisation the slug does not matter")
        op.evaluate("() => { CubeEditor.state.data.Identifier = 'air-quality'; CubeEditor.state.data.Creator = [{IRI: 'https://register.ld.admin.ch/opendataswiss/org/bundesamt-fur-umwelt-bafu'}]; }")
        check(warns() == [], "a fitting creator slug gives no warning")
        fhelp = op.locator('.field[data-path="/Identifier"]').inner_text()
        check("@organisation" in fhelp, "the identifier help explains @organisation")
        op.close()

        print("19. brand: Metablix with bolt logo and tagline, privacy notice with icon")
        bp = ctx.new_page()
        bp.on("pageerror", lambda e: errors.append(str(e)))
        for lang in ("de", "fr", "en"):
            bp.goto(url)
            bp.wait_for_function("window.CubeEditor !== undefined")
            bp.select_option('select[aria-label="Language"]', lang)
            tagline = {"de": "dein Editor für Metadaten", "fr": "ton éditeur de métadonnées", "en": "your editor for metadata"}[lang]
            check(bp.locator("#header .title").inner_text() == "Metablix" and bp.locator("#header .tagline").inner_text() == tagline
                  and bp.title() == "Metablix", f"{lang}: title Metablix with the tagline under it")
            box_t, box_s = bp.locator("#header .title").bounding_box(), bp.locator("#header .tagline").bounding_box()
            check(box_s["y"] >= box_t["y"] + box_t["height"] - 1 and abs(box_s["x"] - box_t["x"]) < 2, f"{lang}: the tagline sits under the name, left-aligned")
            check(bp.locator("#footer").inner_text().startswith("🕶"), f"{lang}: privacy notice starts with 🕶")
        check(float(bp.evaluate("parseFloat(getComputedStyle(document.querySelector('#header .title')).fontSize)")) >= 24,
              "the title is shown larger")
        check(bp.evaluate("document.querySelector('#header img.logo').naturalWidth") > 0
              and bp.evaluate("document.querySelector('link[rel=icon]').getAttribute('href')") == "img/metablix.svg",
              "the bolt logo shows in the header and is the favicon")
        bp.close()

        print("20. Report a problem: a link too long for the issue form is copied instead")
        ip = ctx.new_page()
        ip.on("pageerror", lambda e: errors.append(str(e)))
        ip.goto(url)
        ip.wait_for_function("window.CubeEditor !== undefined")
        ip.evaluate("() => { CubeEditor.editor.repository = 'Rdataflow/pylindas-metadata-editor'; }")
        ip.select_option('select[aria-label="Language"]', "en")
        load_example(ip)
        ip.evaluate("""() => { window.__copied = [];
            Object.defineProperty(navigator, 'clipboard', {value: {writeText: (s) => { window.__copied.push(s); return Promise.resolve(); }}, configurable: true});
            window.addEventListener('click', (ev) => { if (ev.target.closest('#report-issue')) ev.preventDefault(); }, true); }""")
        has_report = ip.locator("#report-issue").count() == 1
        if has_report:
            href = ip.locator("#report-issue").get_attribute("href")
            check("link=" in href and ip.locator("#report-issue").get_attribute("data-link-omitted") == "", "a normal link goes into the issue address")
            ip.locator("#report-issue").click()
            check(ip.evaluate("window.__copied") == [], "and nothing is copied")
            ip.evaluate("""() => { const d = CubeEditor.state.data.dimensions; const rnd = () => Array.from({length: 240}, () => Math.random().toString(36)[2]).join('');
                for (let i = 0; i < 60; i++) d['col' + i] = {name: {de: rnd()}, description: {de: rnd()}, path: 'col-' + i};
                CubeEditor.render(); }""")
            ip.wait_for_timeout(500)
            href = ip.locator("#report-issue").get_attribute("href")
            check(len(ip.evaluate("location.href")) > 8000 and "link=" not in href and len(href) <= 8000
                  and ip.locator("#report-issue").get_attribute("data-link-omitted") == "1", "a too long link is left out of the issue address")
            ip.locator("#report-issue").click()
            ip.wait_for_timeout(300)
            check(ip.evaluate("window.__copied") == [ip.evaluate("location.href")], "and copied to the clipboard on click")
            check("paste it into “Link to reproduce”" in ip.locator("#toast").inner_text(), "with a hint where to paste it")
        else:
            check(False, "the footer has a 'Report a problem' link")
        ip.close()

        print("21. TERMDAT suggestions (via LINDAS), privacy notice, consent for services outside admin.ch")
        tp2 = ctx.new_page()
        tp2.on("pageerror", lambda e: errors.append(str(e)))
        tp2.on("dialog", lambda d: d.accept())
        tp2.goto(url)
        tp2.wait_for_function("window.CubeEditor !== undefined")
        tp2.select_option('select[aria-label="Language"]', "de")
        tp2.evaluate("base => { for (const k of Object.keys(LINDAS.ENDPOINTS)) LINDAS.ENDPOINTS[k].url = base + '/mock-sparql/' + k; }", mock_base)
        check(tp2.evaluate("TERMDAT.literal('a \"b\" \\\\ c', 'de')") == '"a \\"b\\" \\\\ c"@de', "texts become safe SPARQL literals")
        check(tp2.evaluate("TERMDAT.variants('bundesamt  für Umwelt')") == ["bundesamt für Umwelt", "bundesamt für umwelt", "Bundesamt für umwelt", "Bundesamt für Umwelt"],
              "the exact search tries a few spellings")
        def termdat(text, contains=False):
            tp2.evaluate("t => { CubeEditor.state.data.Name = {de: t}; CubeEditor.render(); }", text)
            n = len(MOCK_LOG)
            tp2.locator('.field[data-path="/Name"] .termdat-btn').click()
            tp2.wait_for_function("document.querySelector('dialog.dlg[open]') && !document.querySelector('dialog.dlg[open] [role=status]')")
            if contains:
                tp2.locator("dialog.dlg[open] .termdat-more").click()
                tp2.wait_for_function("!document.querySelector('dialog.dlg[open] .termdat-more') && !document.querySelector('dialog.dlg[open] [role=status]')")
            return MOCK_LOG[n:]
        termdat("umwelt")
        check("environnement" in tp2.locator("dialog.dlg[open]").inner_text(), "found despite lower case (spelling variants)")
        tp2.locator("dialog.dlg[open] .dlg-foot button").click()
        sent = termdat("Bundesamt für Umwelt")
        check(len(sent) == 1 and sent[0][0] == "PROD" and "GRAPH <https://lindas.admin.ch/fch/termdat>" in sent[0][1]
              and '"Bundesamt für Umwelt"@de' in sent[0][1] and "CONTAINS" not in sent[0][1],
              "one exact query to LINDAS PROD, in the TERMDAT graph, with the spellings of the field's text")
        dlg_text = tp2.locator("dialog.dlg[open]").inner_text()
        check("Office fédéral de l'environnement" in dlg_text and "Federal Office for the Environment" in dlg_text
              and "Uffizi federal d'ambient" in dlg_text and "Bundeskanzlei" in dlg_text and "validiert" in dlg_text,
              "suggestions per language, with status and source")
        fr_rows = tp2.locator("dialog.dlg[open] .termdat-row", has_text="FR").all_inner_texts()
        check(len(fr_rows) == 2 and "Office fédéral" in fr_rows[0] and "OFEV" in fr_rows[1], "the main name comes before abbreviations and synonyms")
        check(tp2.locator("dialog.dlg[open] .termdat-list a").first.get_attribute("href") == "https://www.termdat.bk.admin.ch/entry/3178", "each entry links to its TERMDAT page")
        tp2.locator("dialog.dlg[open] .termdat-row", has_text="Office fédéral").locator("button").click()
        check(tp2.evaluate("CubeEditor.state.data.Name.fr") == "Office fédéral de l'environnement", "'Übernehmen' fills the empty language")
        tp2.locator("dialog.dlg[open] .dlg-foot button").click()
        check(tp2.locator('.field[data-path="/Name"] input[lang="fr"]').input_value() == "Office fédéral de l'environnement", "and the form shows it")
        sent = termdat("Umwelt", contains=True)
        items = tp2.locator("dialog.dlg[open] .termdat-list > li").all_inner_texts()
        check(len(sent) == 2 and 'REGEX(?n, "Umwelt", "i") && LANG(?n) = "de"' in sent[1][1], "on request a second query looks for entries containing the term (REGEX, same language)")
        check(tp2.evaluate("TERMDAT.regex('CO2 (t)*')") == "CO2 \\(t\\)\\*", "regular expression characters in the text are taken literally")
        check(len(items) == 3 and items[0].startswith("Umwelt") and "protection de l'environnement" in "".join(items) and "in Bearbeitung" in "".join(items),
              "exact match first, then entries containing the term (also in progress ones)")
        tp2.locator("dialog.dlg[open] .dlg-foot button").click()
        termdat('Zitat "x"')
        check("citation" in tp2.locator("dialog.dlg[open]").inner_text(), "quotes in the text are escaped correctly")
        tp2.locator("dialog.dlg[open] .dlg-foot button").click()
        sent = termdat("Unbekanntes Wort")
        txt = tp2.locator("dialog.dlg[open]").inner_text()
        check(len(sent) == 2 and "REGEX" in sent[1][1] and "Kein TERMDAT-Eintrag" in txt and "Auch kein Eintrag" in txt
              and tp2.locator("dialog.dlg[open] .termdat-more").count() == 0,
              "no exact match: the search for entries containing the term follows by itself, then a clear message")
        tp2.locator("dialog.dlg[open] .dlg-foot button").click()
        sent = termdat("Umweltsch")
        check(len(sent) == 2 and "protection de l'environnement" in tp2.locator("dialog.dlg[open]").inner_text(),
              "a part of a word finds the entry without a click")
        tp2.locator("dialog.dlg[open] .dlg-foot button").click()
        tp2.evaluate("() => { LINDAS.ENDPOINTS.PROD.url = 'http://127.0.0.1:9/query'; }")
        tp2.locator('.field[data-path="/Name"] .termdat-btn').click()
        tp2.wait_for_function("document.querySelector('dialog.dlg[open]') && document.querySelector('dialog.dlg[open]').innerText.includes('nicht abgefragt')")
        check(True, "LINDAS unreachable: a message with a link to the TERMDAT website")
        tp2.locator("dialog.dlg[open] .dlg-foot button").click()
        n = len(MOCK_LOG)
        tp2.evaluate("() => { CubeEditor.state.data.Name = {de: 'x'.repeat(120)}; CubeEditor.render(); }")
        tp2.locator('.field[data-path="/Name"] .termdat-btn').click()
        check("keine Sätze" in tp2.locator("dialog.dlg[open]").inner_text() and len(MOCK_LOG) == n, "long texts are not sent: TERMDAT knows terms, not sentences")
        tp2.locator("dialog.dlg[open] .dlg-foot button").click()
        # services: admin.ch needs no consent, anything else asks once per browser session
        check(tp2.evaluate("Net.isFederal('register.ld.admin.ch') && Net.isFederal('ld.admin.ch') && !Net.isFederal('admin.ch.evil.example') && !Net.isFederal('github.com')")
              and tp2.evaluate("Net.isLocal('127.0.0.1') && Net.isLocal('localhost') && !Net.isLocal('127.0.0.1.example')"),
              "admin.ch and its subdomains count as federal, nothing else")
        tp2.route("https://external.example/**", lambda route: route.fulfill(status=200, body="ok", headers={"Access-Control-Allow-Origin": "*"}))
        tp2.evaluate("() => { window.__r = Net.fetch('https://external.example/x').then(r => r.text(), e => 'refused:' + !!e.noConsent); }")
        tp2.wait_for_selector("dialog.dlg[open] >> text=external.example")
        check("privacy_" not in tp2.locator("dialog.dlg[open]").inner_text(), "an unlisted service is named by its host")
        tp2.locator("dialog.dlg[open] button.btn:not(.primary)", has_text="Ablehnen").click()
        check(tp2.evaluate("window.__r") == "refused:true", "declined: nothing is sent")
        check(tp2.evaluate("Net.fetch('https://external.example/y').then(r => 'sent', e => 'refused')") == "refused" and tp2.locator("dialog.dlg[open]").count() == 0,
              "the answer holds for the session, no second question")
        tp2.evaluate("Net.resetConsents()")
        tp2.evaluate("() => { window.__r = Net.fetch('https://external.example/x').then(r => r.text(), e => 'refused'); }")
        tp2.wait_for_selector("dialog.dlg[open] button.primary")
        tp2.locator("dialog.dlg[open] button.primary").click()
        check(tp2.evaluate("window.__r") == "ok" and tp2.evaluate("Net.fetch('https://external.example/z').then(r => r.text())") == "ok",
              "agreed: requests are sent, without asking again")
        stored = tp2.evaluate("JSON.parse(localStorage.getItem('metablix.consent.external.example'))")
        check(stored["answer"] == "yes" and stored["at"][:4] == str(datetime.date.today().year), "consent is kept per user in the browser, with its date")
        tp2.reload()
        tp2.wait_for_function("window.CubeEditor !== undefined")
        tp2.route("https://external.example/**", lambda route: route.fulfill(status=200, body="ok", headers={"Access-Control-Allow-Origin": "*"}))
        check(tp2.evaluate("Net.fetch('https://external.example/again').then(r => r.text())") == "ok" and tp2.locator("dialog.dlg[open]").count() == 0,
              "after a reload (or a new tab) the stored answer still applies, no new question")
        tp2.locator("#privacy-link").click()
        ptext = tp2.locator("dialog.dlg[open]").inner_text()
        check("LINDAS" in ptext and "TERMDAT" in ptext and "GitHub" in ptext and "api.termdat" not in ptext and "admin.ch" in ptext,
              "the privacy notice names every service, what is sent, and the admin.ch rule")
        check("GitHub Pages" in ptext and "localStorage" in ptext and
              tp2.locator("dialog.dlg[open] a", has_text="Datenschutzerklärung des Anbieters").count() == len(tp2.evaluate("Net.SERVICES")),
              "it also names the hosting, the browser storage and links each provider's own privacy statement")
        check(tp2.locator("#privacy-full").get_attribute("href").endswith("/blob/main/PRIVACY.md"), "and links the full privacy statement")
        tp2.locator("dialog.dlg[open] button", has_text="Gespeicherte Zustimmungen löschen").click()
        check(tp2.evaluate("Net.consentOf('external.example')") is None and tp2.evaluate("localStorage.getItem('metablix.consent.external.example')") is None,
              "'Gespeicherte Zustimmungen löschen' withdraws all consents")
        # every service is described in all five languages and in both privacy statements
        root = pathlib.Path(__file__).resolve().parent.parent
        statements = {f: (root / f).read_text(encoding="utf-8") for f in ("PRIVACY.md", "PRIVACY.en.md")}
        missing = []
        for svc in tp2.evaluate("Net.SERVICES"):
            for lang in ("de", "fr", "it", "en", "rm"):
                for part in ("name", "when", "data"):
                    if tp2.evaluate("([l, k]) => I18N[l].ui[k] === undefined", [lang, f"privacy_{svc['id']}_{part}"]):
                        missing.append(f"{lang}:privacy_{svc['id']}_{part}")
            for f, text in statements.items():
                for host in svc["hosts"]:
                    if host not in text:
                        missing.append(f"{f}:{host}")
                if svc.get("policy") and svc["policy"] not in text:
                    missing.append(f"{f}:{svc['policy']}")
        check(not missing, f"every service in Net.SERVICES is in the in-app notice (5 languages) and in PRIVACY.md / PRIVACY.en.md {missing}")
        tp2.locator("dialog.dlg[open] .dlg-foot button").click()
        tp2.close()

        check(not errors, f"no JavaScript errors {errors or ''}")
        browser.close()
    httpd.shutdown()

    print("\nFAILED: " + str(len(FAILURES)) if FAILURES else "\nAll checks passed.")
    return 1 if FAILURES else 0


if __name__ == "__main__":
    sys.exit(main())
