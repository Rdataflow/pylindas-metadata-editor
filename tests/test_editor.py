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
  4. fresh start shows the template from js/initial.js, asks for all language fields by default,
     and js/initial.js is in sync with tools/shape_to_description.py
  5. drag & drop import
  6. time columns follow cube.link
  7. import from LINDAS against a local stand-in SPARQL endpoint (rdflib runs the editor's real queries)
  8. every language field is asked: cube, columns (also added by hand or imported) and annotation names
  9. links made with earlier versions still open as they were made; broken or newer links fall back sanely
 10. contributor title and message, version (semver, CHANGELOG, stamping), issue links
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
    g = rdflib.Graph()
    g.parse(ROOT / "examples" / "templates" / "wood-processing-survey.shape.ttl", format="turtle")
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
        page.get_by_role("button", name="Beispiel laden").click()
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
        _, converted = s2d.convert(str(ROOT / "examples" / "templates" / "wood-processing-survey.shape.ttl"))
        js_init = (ROOT / "js" / "initial.js").read_text(encoding="utf-8")
        js_init = json.loads(js_init[js_init.index("window.CUBE_INITIAL = ") + len("window.CUBE_INITIAL = "):].rstrip().rstrip(";"))
        check(js_init["data"] == converted, "js/initial.js matches tools/shape_to_description.py output")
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
        check(f.evaluate("CubeEditor.state.data.Identifier") == "wood-processing-survey", "fresh start loads the shape template")
        check(f.evaluate("CubeEditor.state.ui.highlight") == LANG_PATTERNS,
              "default: all language fields are asked")
        clink = f.evaluate("CubeEditor.linkFor('contrib', false)")
        cf = ctx.new_page()
        cf.goto(clink)
        cf.wait_for_selector("#progress")
        paths = cf.eval_on_selector_all(".yourpart .field[data-path]", "els => els.map(e => e.dataset.path)")
        check(len(paths) == 2 + 2 * 6 and all(p.split("/")[-1] in ("Name", "Description", "name", "description") for p in paths),
              f"contributor sees only the {len(paths)} language fields")
        cf.close()

        print("5. drag & drop import")
        drop_js = """([name, text]) => {
            const dt = new DataTransfer(); dt.items.add(new File([text], name, {type: 'text/yaml'}));
            for (const type of ['dragenter', 'dragover', 'drop'])
              document.dispatchEvent(new DragEvent(type, {dataTransfer: dt, bubbles: true, cancelable: true}));
        }"""
        f.evaluate(drop_js, ["notes.txt", "hello"])
        f.wait_for_timeout(300)
        check(f.evaluate("CubeEditor.state.data.Identifier") == "wood-processing-survey", "dropping a non-YAML file changes nothing")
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
        shape_nt = rdflib.Graph().parse(ROOT / "examples" / "templates" / "wood-processing-survey.shape.ttl",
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
        lp.get_by_role("button", name="Importer depuis LINDAS…").click()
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
        check("CONSTRUCT" in MOCK_LOG[-1][1] and MOCK_CUBE in MOCK_LOG[-1][1], "the chosen cube is fetched with CONSTRUCT")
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
        check(lp.locator("dialog").count() == 0, "dialog closes after the import")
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
              and fb.evaluate("CubeEditor.state.data.Identifier") == "wood-processing-survey",
              "a cut-off link opens the start template with a message")
        newer = fb.evaluate("CubeEditor.encodePayload({v: 99, m: 'c', d: {}, u: {}})")
        fb.goto(url + "#" + newer)
        fb.reload()
        fb.wait_for_selector("#toast.show")
        check("neueren Version" in fb.locator("#toast").inner_text()
              and fb.evaluate("CubeEditor.state.mode") == "expert",
              "a link from a newer editor version opens the start template with a message")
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
        check(bug.startswith("https://github.com/new-owner/editor/issues/new?template=bug_report.yml&version=v")
              and "browser=" in bug and "language=DE" in bug and "view=Expert" in bug, "bug link opens the template, pre-filled")
        check(vp.locator("#suggest-idea").get_attribute("href") == "https://github.com/new-owner/editor/issues/new?template=feature_request.yml",
              "idea link opens the feature template")
        vp.get_by_role("button", name="Beispiel laden").click()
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

        check(not errors, f"no JavaScript errors {errors or ''}")
        browser.close()
    httpd.shutdown()

    print("\nFAILED: " + str(len(FAILURES)) if FAILURES else "\nAll checks passed.")
    return 1 if FAILURES else 0


if __name__ == "__main__":
    sys.exit(main())
