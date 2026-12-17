# Cube description editor for pylindas

A web form for writing the `description.yml` files that
[pylindas](https://github.com/Kronmar-Bafu/lindas-pylindas) uses to build LINDAS cubes.
It is meant for people who have never seen YAML.

- **The template travels in the link.** An expert fills in what they know, marks the fields a domain expert should
  complete, and sends a link. Everything is packed (compressed) into the part of the URL after `#`. Browsers never send
  that part to the server, so nothing is uploaded or stored anywhere.
- **The contributor sees only their part.** Marked fields are highlighted and listed first, with a progress bar and
  help texts. All other fields are read-only and folded away.
- **Two ways back.** The contributor downloads `description.yml`, or sends back a return link that opens in the
  expert view.
- **The same rules as pylindas.** Input is checked live against the JSON schema shipped with pylindas
  (`pycube/schema/cube_description.schema.json`, copied here), plus a few things pylindas needs in practice (see below).
- **Starts from a real template.** A fresh start (no link) shows a template generated from a cube shape:
  the FOEN wood processing survey, `examples/templates/wood-processing-survey.shape.ttl`. See
  [Initial template](#initial-template).
- **All language fields are asked.** The contributor is asked for every multilingual field pylindas has, in every
  language, and nothing else:
  - the cube's title and description;
  - every column's name and description;
  - the name of every annotation (limit or target value).

  These are rules with `*` (e.g. `/dimensions/*/name`), so they also cover columns the expert adds by hand, and
  columns or annotations that come from an imported YAML file, a LINDAS cube or a shape. The rules are re-applied
  after every import and whenever a column is added. The expert can mark more fields with **Ask**.
- **Drag & drop.** In the expert view, drop a `description.yml` anywhere on the page to load it.
- **Import from LINDAS.** Browse the cubes published on LINDAS (PROD, INT or TEST) and turn any of them into a
  description: cube metadata and full shape. See [Import from LINDAS](#import-from-lindas).
- **Five languages.** Every text field has inputs for **DE · FR · IT · EN · RM**. By default DE, FR, IT and EN are
  *required* and RM is *optional*; the expert can set each language to *required*, *optional* or *hidden* in the
  template settings. The interface itself is also available in all five languages.

No build step and no server code: just static files. It runs on GitHub Pages as it is.

## Put it on GitHub Pages

1. Create a new repository on GitHub and upload all files of this folder (including the hidden `.nojekyll` and `.github/`).
2. Go to **Settings → Pages → Build and deployment** and set **Source** to **GitHub Actions**.
3. Push to `main`, or run the *deploy* workflow by hand (Actions tab). It runs the tests, stamps the version
   with the commit, and publishes the editor at `https://<user-or-org>.github.io/<repo>/`.
4. Recommended: enable **Private vulnerability reporting**, **Dependabot alerts** and **Dependabot security
   updates** under Settings → Code security (see [SECURITY.md](SECURITY.md)).

(*Deploy from a branch* also works, but then the footer shows only the version, without commit.)

**Version, problems and ideas.** The footer shows the editor version, e.g. `v0.1.0 (a1b2c3d)`. The commit links to
GitHub. *Report a problem* and *Suggest an idea* open the issue templates; the bug form is pre-filled with version,
browser, language and view. The repository is taken from the GitHub Pages address (`owner.github.io/repo`), so
after a transfer to a new owner the links point to the new owner's issues. On a custom domain the repository comes
from the deploy workflow. Without either (e.g. opened from disk), the two links are hidden.
Versioning rules: [CONTRIBUTING.md](CONTRIBUTING.md#versions); changes: [CHANGELOG.md](CHANGELOG.md).

To try it locally, run `python -m http.server` in this folder and open <http://localhost:8000>.
Opening `index.html` directly from disk also works in most browsers.

## How to use it

**Expert (prepares the template)**

1. Open the editor: it shows the initial template. Or load an existing `description.yml` (*Open YAML file…*,
   *Paste YAML…*, or drag the file onto the page), pick a published cube with *Import from LINDAS…*, use *Load example* (pylindas' mock cube),
   or *Start empty*. To get the start template back, open the editor's address without a link part (`#…`).
2. Fill in what you know.
3. All language fields are already marked (★). Click **☆ Ask** / **★ Asked** next to a field to add or remove it,
   and optionally add a note for the contributor under it.
   - The **Ask** button on a column card marks the whole column.
   - The **Ask** button next to *Columns (dimensions)* also lets the contributor add, rename and remove columns.
   - **⚙ Template settings** has bulk options: "in every column ask for: description, unit, …", "ask for all texts
     (translation job)". It also holds the title and message shown to the contributor, the send-back e-mail address,
     the required languages, the contributor's interface language, and whether unmarked fields stay editable.
4. Click **Create link for contributor** and send the link.
   The same dialog also gives you a link to continue editing yourself.

**Contributor**

1. Open the link. The title shows the cube's name ("<name> – please complete", in the contributor's language)
   unless the expert set their own title (`{name}` inserts the cube name). Without a message from the expert a
   general thank-you text is shown. Then fill in the yellow fields. The status bar at the bottom shows what is still missing.
2. Click **I'm done – send back** and either download `description.yml` and e-mail it, or copy the return link.
   If the expert set a send-back address, there is also an "Open in e-mail" button.

**Back with the expert:** the return link opens in the expert view with a "sent back" banner. Check, then *Download description.yml*.

Tip: the address bar always holds the current state. Reloading the page, or bookmarking it, keeps your work.

### Link length

The links for pylindas' example cubes come out at about 1,300–2,300 characters. Browsers handle much longer links.
Some e-mail programs wrap or cut links over roughly 2,000 characters, and the editor warns about this. If it happens,
send the YAML file instead, or shorten long descriptions in the template.

### Old links keep working

Every link stays usable after the editor is updated. A link keeps the settings it was made with: its marks, its
required languages, its messages. So a link sent before a change of defaults still opens exactly as before.
The tests open links made with earlier versions (`tests/fixtures/links.json`) and check this.
A broken link (e.g. cut off by an e-mail program), or one made by a newer editor version, opens the start template
with a message instead of an error. Rules for contributors: [CONTRIBUTING.md](CONTRIBUTING.md).

### Not a security boundary

The marks only guide people. Anyone who has a link can switch to the expert view (link in the footer) or edit
the link by hand. Treat returned content like any other e-mailed file: check it before you run pylindas.
Do not put secrets into a template.

## What gets checked

| Check | Source |
|---|---|
| Required fields, allowed values, field types, unknown keys | pylindas JSON schema (same file pylindas validates against) |
| Required languages filled in | template setting |
| At least one *Contributor* | pylindas' `write_cube` loops over `Contributor` and fails without it |
| *Belongs to measure* (`relates-to`) for standard error / uncertainty columns | pylindas uses it to link the columns |
| Time columns (*Special kind* = *Time*): **error** for the combinations cube.link rejects, **hint** whenever the time unit is missing | cube.link `profile-visualize.ttl` (`:TemporalDimensionConstraint`): exactly one of: date datatype (gYear, gYearMonth, date, dateTime) without unit / a unit / ordinal scale without unit. The hint is there because pylindas ≤ 1.2.3 cannot yet write a time column without a unit; it does not ask for a unit, since a missing unit is correct for e.g. irregular periods |
| Hints: e-mail and URL format, spaces in identifier/namespace/path/unit, missing *Date created* | sanity checks |

On import, the short form `data-kind: temporal` is turned into `data-kind: {type: temporal}`. pylindas accepts the
short form in its schema but ignores it when it writes the cube. After the conversion, the editor checks the column like
any other time column.

## Scope of version 1

- Proper form fields for all general information, organisations, contact, publication settings and the
  everyday column settings (name, description, role, scale, technical name, data type, unit, *relates-to*, time/place kind).
- **Raw YAML boxes** (expert view, under "Advanced settings") for `mapping`, `annotation`, `hierarchy` and the
  top-level `Concepts`. These are checked against the schema too. Annotation *names* are proper language fields
  (also for contributors) and stay in sync with the `annotation` box.
- Only the cube description (`description.yml`). The shared-dimension YAML of `pyshareddimension` has no schema yet.
- The theme list offers the EU data-theme IRIs as suggestions. Check with your LINDAS contact which theme IRIs you should use.

## Import from LINDAS

*Import from LINDAS…* (expert view) lists the current cubes of a LINDAS SPARQL endpoint:

| Endpoint | URL |
|---|---|
| PROD (default) | `https://ld.admin.ch/query` |
| INT | `https://int.ld.admin.ch/query` |
| TEST | `https://test.ld.admin.ch/query` |

The browser remembers the last endpoint you used. The list query keeps only cubes without `schema:expires`, newest
`schema:dateModified` first, up to 10,000. It filters cube names with `FILTER(LANG(?name) = "<xx>")`, where `<xx>` is
the editor's interface language (DE/FR/IT/EN/RM, top right). Cubes without a name in that language are not listed,
so switch the language to find them. The search box filters by name or cube address; the first 200 matches are shown.

Picking a cube runs one `CONSTRUCT` query. It fetches the cube's own triples, its contact point and the whole shape
(`cube:observationConstraint` with its property shapes, lists, hierarchies, data kinds and relations). The result is
converted in the browser by `js/lindas.js`:
- **From the cube:** name and description (all languages), publisher, creator, contributor, contact point,
  created/published dates, status, *Visualize* / *opendata.swiss*, themes, update frequency.
- **From the cube address** `<Base-URI>/<Identifier>/<Version>`: Base-URI, identifier and version, so a cube
  rebuilt with pylindas gets the same address.
- **From the shape:** the same as `tools/shape_to_description.py` (see below). The tests check that both
  converters give identical results.

Requests go straight from the browser to the endpoint, so the endpoint must allow cross-origin requests (CORS) from
the site that hosts the editor. If it doesn't, or you are offline, the dialog says so.

## Initial template

`js/initial.js` is generated from a cube shape (SHACL in Turtle) by `tools/shape_to_description.py`:

```bash
python tools/shape_to_description.py examples/templates/wood-processing-survey.shape.ttl
```

This rewrites `js/initial.js` and `examples/templates/<identifier>.description.yml`. To use a different start
template, run it on another `shape.ttl`. The tests check that `js/initial.js` matches the converter's output.

Taken over from the shape:
- **Identifier, Version and Base-URI**, from the shape IRI `<Base-URI>/<Identifier>/<Version>/shape`.
- **Publisher, Creator and Contributor**, from the `sh:in` of `cube:observedBy`. pylindas writes `observedBy` from `Creator[0]`.
- **For each column:** names and descriptions in all languages, path, role (including standard error and
  uncertainty with `relates-to`), scale, datatype (`URI` for IRI values), unit, data kind, and hierarchies.
- **Mappings:** an `additive` mapping when all allowed IRIs share one base.

Not in a shape, so left empty for the editor:
- cube title and description, contact, dates, status, themes;
- mappings for columns whose IRIs have different bases (in the example, *region*: cantons and forest zones).
  Either put full IRIs in the data or add a `replace` mapping;
- the column headers of your data file. The column keys are set to the technical names, so rename them in the editor.

Dimension IRIs: the example shape uses `https://environment.ld.admin.ch/foendata`, i.e. Base-URI and path without a
`/`. pylindas always inserts a `/`, so a cube built from this template gets `…/foen/data`.

## Files

```
index.html                  page shell
css/app.css                 styles
js/app.js                   the editor (form, marks, link encoding, validation, YAML import/export)
js/i18n.js                  all interface texts in de / fr / it / en / rm
js/version.js               editor version (semver), stamped with commit on deploy
js/example.js               the example template ("Load example")
js/initial.js               the start template (generated, see "Initial template")
js/lindas.js                LINDAS import: SPARQL queries, N-Triples parser, cube/shape -> description
js/schema.js                pylindas schema as a script (so the page also works from disk)
schema/…schema.json         the same schema as plain JSON (for VS Code, see below)
vendor/                     js-yaml 4.1.0 and Ajv 8.17.1 (local copies, no CDN)
examples/                   a filled-in description produced by the editor
examples/templates/         the cube shape behind the start template, and the template as YAML
tests/test_editor.py        browser tests (also run on GitHub Actions)
tests/fixtures/             pylindas' own example descriptions, used for round-trip tests
tools/validate_description.py  check YAML files with pylindas' validator
tools/sync_schema.py        copy a newer schema from the installed pylindas
tools/shape_to_description.py  turn a cube shape (shape.ttl) into the start template
tools/stamp_version.py      write commit/repository/date into version.js (deploy workflow)
.github/                    workflows (test, deploy), issue templates, Dependabot
CHANGELOG.md, SECURITY.md, CONTRIBUTING.md, AGENTS.md
```

Downloaded files start with `# yaml-language-server: $schema=…/schema/cube_description.schema.json`. Developers who
open them in VS Code with the Red Hat YAML extension therefore get autocompletion and checks for free.

## Development

```bash
pip install -r requirements-dev.txt
python -m playwright install chromium
python tests/test_editor.py                          # browser tests
python tools/validate_description.py my/description.yml
```

The tests run a local stand-in SPARQL endpoint (rdflib executes the editor's real queries), so the LINDAS import
is tested without network access. The tests also check that the schema copy matches the installed pylindas. They also import and export each of pylindas'
example descriptions and compare the result, and they walk through expert → contributor → return link.
The GitHub workflow runs them on every push and pull request.

**Dependabot** (`.github/dependabot.yml`) checks every Monday for new versions of the GitHub Actions and of the
Python packages in `requirements-dev.txt`, and opens pull requests. pylindas gets its own pull request: if a new
release changes the description schema, the "schema in sync" test fails there, and that is the signal to run
`tools/sync_schema.py`. The JavaScript libraries in `vendor/` are copies, not packages, so Dependabot doesn't see them.

**When pylindas changes its schema:** `pip install -U pylindas && python tools/sync_schema.py`. Then update
`SCHEMA_VERSION` in `js/app.js`, and add any new keys to `SECTIONS` / `DIM_FIELDS` and to `js/i18n.js`.

**Texts and translations** all live in `js/i18n.js`. The Romansh (Rumantsch Grischun) texts were machine-written and
should be reviewed by a native speaker.

### Link format

`#z=` followed by base64url(deflate-raw(JSON)). The JSON is
`{v:1, m:"c"|"e", r:0|1, l:<ui language>, d:<description data>, u:<template settings>}`.
`u.highlight` holds JSON-pointer patterns. `*` matches one path segment, and a pattern also covers everything below it
(e.g. `/dimensions/*/description`, `/Contact Point/E-Mail`, `/dimensions`). Browsers without `CompressionStream`
fall back to uncompressed `#j=`.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for people and [AGENTS.md](AGENTS.md) for AI coding assistants.
Security problems: [SECURITY.md](SECURITY.md) (please report privately).
The most important rule: **links that were already sent must keep working.**

## Licence

MIT, see `LICENSE`. The schema and test fixtures come from pylindas (MIT). js-yaml and Ajv are MIT.
