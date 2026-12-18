# Metablix

<img src="img/metablix.svg" alt="" width="64" height="64">

Metablix (meta + Blitz) is a web form for writing the `description.yml` files that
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
- **Starts empty.** A fresh start (no link) opens an empty description, with *Show in visualize.admin.ch* and
  *Publish on opendata.swiss* ticked. *Load example* fetches a random current cube from LINDAS PROD.
- **Chapters with an index.** The form is grouped into chapters (general information, organisations and contact,
  publication, columns, advanced). An index at the top jumps to each chapter and shows how many problems it has.
  Chapters can be folded; jumping to a problem opens its chapter.
- **Reuse contact information.** In *Load from LINDAS*, the person icon next to a cube copies only its
  organisations and contact (publisher, creator, contributors, contact point) into the current description.
- **All language fields are asked.** The contributor is asked for every multilingual field pylindas has, in every
  language, and nothing else:
  - the cube's title and description;
  - every column's name and description;
  - the name of every annotation (limit or target value).

  These are rules with `*` (e.g. `/dimensions/*/name`), so they also cover columns the expert adds by hand, and
  columns or annotations that come from an imported YAML file, a LINDAS cube or a shape. The rules are re-applied
  after every import and whenever a column is added. The expert can mark more fields with **Ask**.
- **Drag & drop.** In the expert view, drop a `description.yml` (or a CSV file, see below) anywhere on the page
  to load it. Dragged text works too, e.g. a selection from an e-mail or a text editor:
  - YAML (or JSON) text of a description loads it, like *Paste file*;
  - a link of this editor (`…#z=…`) opens its content; a link that cannot be read changes nothing;
  - a CSV header line (separators, no `:`; data rows below it are optional) adds its new columns after a
    confirmation, with suggestions from the rows as for a CSV file.

  Text dropped into an input field is inserted there as usual. Anything else is refused with a message.
- **Columns from a CSV file.** *Open file* or drag & drop a CSV: every name in its first line that
  is not yet a column becomes a new column (dimension), with a technical name made from it. Existing columns stay
  as they are; columns of the description that are missing in the CSV are listed, because pylindas needs the CSV
  header and the description to match exactly, and the editor asks whether to delete them. Comma, semicolon and tab separators are recognised; the file must be
  UTF-8 (without BOM preferred).
- **Suggestions from the CSV data.** For every new column the editor suggests role, scale, data type and, for
  dates, the time column, guessed from the second line of the CSV and checked against the next rows (up to 500):
  - `YYYY-MM-DD` → *date*, key, interval, time column (day); `YYYY-MM-DDThh:mm:ss` → *dateTime* (second).
    Other date formats count as text.
  - Years (1800–2100) in a column named like a year (*Jahr*, *year*, *année*, *anno*, *onn*) or whose values stay
    the same or grow → *gYear*, time column (year).
  - Whole numbers that stay the same or grow (dropping back only to start a new block, as canton numbers 1…26 per
    year), or in a column named like an ID (*Nr*, *ID*, *Code*, …) → key, nominal. Other numbers → measure, ratio
    (*integer* or *float*; a decimal comma is recognised).
  - Addresses → *URI*, key; other text → *string*, key, nominal. Columns without values get no suggestion.

  Suggested fields are marked (✎ *Suggestion*, dashed) and listed as hints until you change them or click
  *Accept suggestions* on the column. Measures still need a unit. The summary also names the pylindas options a
  file needs (`--sep ";"`, `--decimal ","`). The data rows are only read in your browser, never stored, and never
  go into the description or a link.
- **Units and currencies from LINDAS.** The unit field searches the QUDT units and currencies published on LINDAS
  PROD, by code (`M3`, `CHF`), by name (*Kubikmeter*, *Schweizer Franken*) or by symbol (`m³`, `€`). The list shows
  code, symbol and name, and marks currencies. Names are shown in the interface language where LINDAS has them,
  else in English; the name and symbol of the chosen unit are shown below the field. Any code can still be typed. A code that is not in the
  list gets a hint. Without access to LINDAS a short offline list is offered.
- **Load from LINDAS.** Browse the cubes published on LINDAS (PROD, INT or TEST) and turn any of them into a
  description: cube metadata and full shape. See [Load from LINDAS](#load-from-lindas).
- **Five languages.** Every text field has inputs for **DE · FR · IT · EN · RM**. By default DE, FR, IT and EN are
  *required* and RM is *optional*; the expert can set each language to *required*, *optional* or *hidden* in the
  template settings. The interface itself is also available in all five languages. Dates are shown the Swiss way,
  `19.12.2026`, in every interface language. A calendar button helps to pick one. In the YAML file they stay
  `2026-12-19`.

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
GitHub. *Report a problem* and *Suggest an idea* open the issue templates; the bug form gets the current editor link
(it holds the content, view, language and version), the browser and the editor version filled in. The
reporter must confirm that the link contains no confidential data, or delete it. A link that would make the
address too long for GitHub (over 8,000 characters) is left out of the address instead and copied to the clipboard
when you click *Report a problem*; a message says to paste it into *Link to reproduce*. GitHub answers longer
addresses with “414 URI Too Long” (measured: 8,093 characters worked, 10,093 did not); browsers accept far more. The repository is taken from the GitHub Pages address (`owner.github.io/repo`), so
after a transfer to a new owner the links point to the new owner's issues. On a custom domain the repository comes
from the deploy workflow. Without either (e.g. opened from disk), the two links are hidden.
Versioning rules: [CONTRIBUTING.md](CONTRIBUTING.md#versions); changes: [CHANGELOG.md](CHANGELOG.md).

To try it locally, run `python -m http.server` in this folder and open <http://localhost:8000>.
Opening `index.html` directly from disk also works in most browsers.

## How to use it

**Expert (prepares the template)**

1. Open the editor: it starts empty. Or load an existing `description.yml` (*Open file*, *Paste file*,
   or drag the file onto the page); a CSV file adds its columns, pick a published cube with *Load from LINDAS*, or use *Load example*. *Clear* empties the form.
   To reuse only the organisations and contact of a published cube, click the person icon next to it in the
   LINDAS list. *Copy YAML* and *Download description.yml* are in the bar at the bottom.
2. Fill in what you know.
3. All language fields are already marked (★). Click **☆ Ask** / **★ Asked** next to a field to add or remove it,
   and optionally add a note for the contributor under it.
   - The **Ask** button on a column card marks the whole column.
   - The **Ask** button next to *Columns (dimensions)* also lets the contributor add, rename and remove columns.
   - **⚙ Settings** has bulk options: "in every column ask for: description, unit, …", "ask for all texts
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

**Translation suggestions from TERMDAT.** Under every language field, *Suggestions from TERMDAT* looks up
[TERMDAT](https://www.termdat.bk.admin.ch/), the terminology database of the federal administration, in its copy
on LINDAS (graph `https://lindas.admin.ch/fch/termdat`, SPARQL on LINDAS PROD), with the text of the filled
languages (up to two, terms of at most 80 characters), and offers the names of the empty languages. *Use* fills
one language. The public TERMDAT API cannot be called from a web page (no CORS), LINDAS can.

- By default the search is **exact**: the text in a few spellings (as typed, lower case, first letter upper or
  lower case) is looked up as a literal, which LINDAS answers from its index in well under a second.
- *Also look for entries containing the term* runs a **substring** search: `REGEX` (case-insensitive) on the
  names of TERMDAT entries and their parts in the same language. It takes about 2–2.5 seconds on LINDAS PROD
  (a `CONTAINS(LCASE(…))` scan over all ~256,000 names took ~17 seconds), so it runs by itself when the exact search finds nothing, and otherwise on request.
- Entries with exactly the searched text come first, then those covering most of the empty languages, then
  validated ones. Each links to its TERMDAT page.

Tip: the address bar always holds the current state. Reloading the page, or bookmarking it, keeps your work.

### Link length

The links for pylindas' example cubes come out at about 1,300–2,300 characters. Browsers handle much longer links.
Some e-mail programs wrap or cut links over roughly 2,000 characters, and the editor warns about this. If it happens,
send the YAML file instead, or shorten long descriptions in the template.

### Old links keep working

Every link stays usable after the editor is updated. A link keeps the settings it was made with: its marks, its
required languages, its messages. So a link sent before a change of defaults still opens exactly as before.
The tests open links made with earlier versions (`tests/fixtures/links.json`) and check this.
A broken link (e.g. cut off by an e-mail program), or one made by a newer editor version, opens an empty editor
with a message instead of an error. Rules for contributors: [CONTRIBUTING.md](CONTRIBUTING.md).

A link also survives a move of the editor: if its address no longer opens (the repository moved to another owner,
or the domain changed), drag the old link onto the editor at its new address, or paste it into *Paste file*. The
editor reads the content after `#` regardless of the address in front of it. To keep old addresses working
without this step, see *Moving the repository* in [CONTRIBUTING.md](CONTRIBUTING.md).

### Architecture: everything runs in the browser

Metablix is a set of static files (HTML, CSS, JavaScript, the JSON schema and two vendored libraries). There is
no server code, no database, no account, no cookies and no analytics; GitHub Pages only delivers the files.

- **The content stays on the device.** The description lives in the page and in the part of the link after `#`.
  Browsers never send that part to a server, not even to GitHub Pages. Downloads (`description.yml`) are made in the
  browser.
- **Only these requests leave the browser, and only when you trigger them:** queries to the LINDAS SPARQL endpoint
  you choose (*Load from LINDAS*, *Load example*, unit list), which send a search text or a cube address, never your
  description; TERMDAT suggestions (*Suggestions from TERMDAT*), which query the TERMDAT copy on LINDAS with the text of that
  one field and the language codes; and the GitHub pages you open via
  *Report a problem* or *Suggest an idea*. *Report a problem* puts the current editor link into the new issue form,
  which only becomes public if you submit it. The *Privacy* link in the footer lists all of these.
- **Consent.** Services of the Swiss federal administration (`admin.ch` and its subdomains, e.g. LINDAS) are
  used without a question. For any other service the editor asks once per user before sending anything; the answer
  is kept in the browser until the user deletes it under *Privacy*. All requests go through `js/net.js`, which
  enforces this.
- **Privacy statement:** [PRIVACY.md](PRIVACY.md) (German, prevails) and [PRIVACY.en.md](PRIVACY.en.md) describe
  every service with the provisions of its operator, including the hosting (GitHub Pages). Whoever runs an
  installation fills in the operator in section 2.
- **Local storage** holds just the last LINDAS endpoint you picked and your answers to consent questions. CSV and other files you open are read in the
  browser; for CSV only the column names (and, for suggestions, values in memory) are used.
- The page sets `referrer` to `no-referrer`, and all libraries are served from this repository, not from a CDN.

Because nothing is stored or processed on a server, the security risk is low: there is no data store to leak and
no server to attack. What remains is the browser side — mainly that a crafted link, file or SPARQL answer must
not run code in the page (content from links, files and LINDAS is treated as data and never inserted as HTML;
only the app's own fixed texts are) — and the fact that a link
carries its content to whoever receives it (see below). [SECURITY.md](SECURITY.md) explains how to report a problem.

### Not a security boundary

The marks only guide people. Anyone who has a link can switch to the expert view (link in the footer) or edit
the link by hand. Treat returned content like any other e-mailed file: check it before you run pylindas.
Do not put secrets into a template.

## What gets checked

LINDAS checks published cubes against the cube.link profiles
[`profile-opendataswiss`](https://cube.link/ref/main/shape/profile-opendataswiss) and
[`profile-visualize`](https://cube.link/ref/main/shape/profile-visualize) **together**, both on top of the basic
cube constraints. `profile-opendataswiss` is the target *after* the
[CKAN endpoint](https://github.com/zazuko/trifid/blob/main/packages/ckan/README.md) (zazuko/trifid), which turns
published cubes into catalogue entries for opendata.swiss and adds some DCAT details on the way (e.g. `@organisation`
in the identifier, distributions). The editor applies the rules of both profiles that depend on the description.

| Check | Source |
|---|---|
| Required fields, allowed values, field types, unknown keys | pylindas JSON schema (same file pylindas validates against) |
| Required languages filled in | template setting |
| At least one *Contributor* | pylindas' `write_cube` loops over `Contributor` and fails without it |
| Exactly one *Publisher* | cube.link `profile-opendataswiss` (`dcterms:publisher`, `sh:minCount 1`, `sh:maxCount 1`) |
| Exactly one *Creator* | LINDAS practice, confirmed by the LINDAS team (cube.link itself sets no maximum) |
| *Identifier*: only letters, digits, `-` and `_` (any case), optionally followed by `@organisation`, e.g. `air-quality-zh` or `air-quality-zh@bafu`. Hint if there is no `@` and the end of the creator's IRI would not fit | cube.link `profile-opendataswiss` (`dcterms:identifier`, pattern `^[A-Z0-9-_]+@[A-Z0-9-_]+$`, flag `i`). pylindas writes the *Identifier* unchanged; the [CKAN endpoint](https://github.com/zazuko/trifid/tree/main/packages/ckan) for opendata.swiss appends `@` and the last segment of the creator's IRI when there is no `@` |
| *Belongs to measure* (`relates-to`) for standard error / uncertainty columns | pylindas uses it to link the columns |
| Time columns (*Special kind* = *Time*): **error** for the combinations cube.link rejects, **hint** whenever the time unit is missing | cube.link `profile-visualize.ttl` (`:TemporalDimensionConstraint`): exactly one of: date datatype (gYear, gYearMonth, date, dateTime) without unit / a unit / ordinal scale without unit. The hint is there because pylindas ≤ 1.2.3 cannot yet write a time column without a unit; it does not ask for a unit, since a missing unit is correct for e.g. irregular periods |
| A unit for every *Measure* column | Cube Creator manual (*Unit*: every measurement dimension needs a unit) |
| Hint: *Area (shape)* on a column whose values are not addresses (datatype other than `URI`) | Cube Creator manual (*Data Kind*: only concepts from shared dimensions provide shapes) |
| Hints: e-mail and URL format, spaces in identifier/namespace/path/unit, missing *Date created* | sanity checks |

pylindas also builds the cube's address from the *Identifier* (`<Base-URI>/<Identifier>/<Version>`). An identifier
without `@` therefore keeps the address free of `@`; the `@organisation` that opendata.swiss needs is added by the
CKAN endpoint. The checks for `profile-opendataswiss` describe the target after that endpoint.

**After publishing,** check the published cube with the
[LINDAS Cube Validator](https://cube-validator.lindas.admin.ch/select).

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

## Load from LINDAS

*Load from LINDAS* (expert view) lists the current cubes of a LINDAS SPARQL endpoint:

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

The unit list is loaded from PROD with this query, where `<xx>` is the interface language. A unit without a label
in that language falls back to its English label, because the preferred label is `OPTIONAL`:

```sparql
SELECT ?unit ?label ?label_prefered ?label_en ?symbol WHERE {
  { ?unit a qudt:Unit . }
  UNION
  { ?unit a qudt:CurrencyUnit . FILTER(STRSTARTS(STR(?unit), STR(cur:))) }   # cur: = http://qudt.org/vocab/currency/
  ?unit rdfs:label ?label_en .
  FILTER(LANG(?label_en) = 'en')
  OPTIONAL { ?unit rdfs:label ?label_prefered . FILTER(LANG(?label_prefered) = '<xx>') }
  OPTIONAL { ?unit qudt:symbol ?symbol . }
  BIND(COALESCE(?label_prefered, ?label_en) AS ?label)
}
LIMIT 10000
```

**Currencies come in two forms.**
- Current QUDT lists them as units: `http://qudt.org/vocab/unit/CCY_CHF`.
- QUDT 2.1 used its own namespace: `http://qudt.org/vocab/currency/CHF`, typed only `qudt:CurrencyUnit`.

The query fetches both. pylindas always writes a unit as `http://qudt.org/vocab/unit/` + code, so it can't refer to
the currency namespace. A currency is therefore stored with its current-QUDT code, e.g. `CHF` → `CCY_CHF`. A code
that appears in both forms is listed once.

If the list can't be loaded, the editor uses a short built-in list and tries LINDAS again after a minute.

Requests go straight from the browser to the endpoint, so the endpoint must allow cross-origin requests (CORS) from
the site that hosts the editor. If it doesn't, or you are offline, the dialog says so.

## From a shape file to a template

`tools/shape_to_description.py` turns a cube shape (SHACL in Turtle) into a `description.yml` template, which you
can then open in the editor:

```bash
python tools/shape_to_description.py shape.ttl -o description.yml
```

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
img/metablix.svg            logo and favicon
js/app.js                   the editor (form, marks, link encoding, validation, YAML import/export)
js/i18n.js                  all interface texts in de / fr / it / en / rm
js/version.js               editor version (semver), stamped with commit on deploy
js/lindas.js                LINDAS import: SPARQL queries, N-Triples parser, cube/shape -> description
js/net.js                   all requests to other sites, the list of services, consent once per user
js/termdat.js               translation suggestions from TERMDAT (Federal Chancellery), via LINDAS
js/schema.js                pylindas schema as a script (so the page also works from disk)
schema/…schema.json         the same schema as plain JSON (for VS Code, see below)
vendor/                     js-yaml 4.1.0 and Ajv 8.17.1 (local copies, no CDN)
examples/                   a filled-in description produced by the editor
tests/test_editor.py        browser tests (also run on GitHub Actions)
tests/fixtures/             pylindas' own example descriptions, used for round-trip tests
tools/validate_description.py  check YAML files with pylindas' validator
tools/sync_schema.py        copy a newer schema from the installed pylindas
tools/shape_to_description.py  turn a cube shape (shape.ttl) into a description.yml template
tools/stamp_version.py      write commit/repository/date into version.js (deploy workflow)
.github/                    workflows (test, deploy), issue templates, Dependabot
CHANGELOG.md, SECURITY.md, CONTRIBUTING.md, AGENTS.md, PRIVACY.md (privacy statement; PRIVACY.en.md in English)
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

**Pinned dependencies.** GitHub Actions are pinned to full commit SHAs, with the version as a comment
(`actions/checkout@3d3c42e… # v7.0.1`). Python packages are pinned with hashes: `requirements-dev.in` lists the four
top-level packages; `requirements-dev.txt` is generated from it with
`pip-compile --generate-hashes --allow-unsafe --strip-extras` and pins every package, dependencies included.
CI installs with `--require-hashes`. `.python-version` sets the Python version for CI and for Dependabot.

**Dependabot** (`.github/dependabot.yml`) checks every Monday for new versions and opens pull requests. It updates
both the SHA and the version comment of the actions, and re-runs pip-compile for the Python packages (hashes
included). pylindas gets its own pull request: if a new release changes the description schema, the
"schema in sync" test fails there, and that is the signal to run `tools/sync_schema.py`. The JavaScript libraries in
`vendor/` are copies, not packages, so Dependabot doesn't see them.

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
