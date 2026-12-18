# Changelog

All notable changes to the editor are listed here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/spec/v2.0.0.html) (see CONTRIBUTING.md, "Versions").

## [Unreleased]

## [0.2.0] - 2026-12-18

### Added
- *Suggestions from TERMDAT* under every language field: looks up the filled languages in TERMDAT, the
  terminology database of the federal administration, and offers translations for the empty ones (one click each).
  The data comes from the TERMDAT copy on LINDAS (SPARQL), because the TERMDAT API cannot be called from a web page
  (no CORS). The search is exact by default (well under a second); a search for entries containing the term (REGEX, about
  2–2.5 seconds) follows by itself when the exact search finds nothing, and otherwise runs on request.
- *Privacy* link in the footer: lists every service the editor contacts, when, and what is sent.
- Consent: services outside the federal administration (`admin.ch`) are contacted only after the user agrees, asked
  once per user and kept in the browser (with its date) until deleted under *Privacy*. All requests now go through
  one place (`js/net.js`).
- Privacy statement `PRIVACY.md` (German, prevails) and `PRIVACY.en.md`: what goes to GitHub Pages, LINDAS (also
  for the TERMDAT suggestions) and GitHub, with the applicable provisions of each operator; linked from the *Privacy* dialog, which now
  also lists the hosting, the browser storage and each provider's own privacy statement.
- CONTRIBUTING.md and AGENTS.md: rule "Third-party services and privacy" (name every service in the privacy
  notice and in `PRIVACY.md`, consent once per user, `admin.ch` whitelisted).
- *Report a problem*: when the editor link is too long for GitHub's issue address, it is copied to the clipboard on
  click, with a message to paste it into *Link to reproduce* (before, it was just left out).
- README and SECURITY.md explain the browser-only architecture and why it keeps the security risk low.
- Checks for the cube.link `profile-opendataswiss`, which LINDAS applies together with `profile-visualize`: exactly
  one *Publisher*, and an *Identifier* of letters, digits, `-` and `_`, optionally with `@organisation` (the
  opendata.swiss CKAN endpoint appends `@` and the creator's slug otherwise; hint if that slug would not fit). Exactly one
  *Creator*, as practised by LINDAS. *Publisher* and *Creator* always show exactly one IRI field (no add/remove);
  help texts and README explain the rules. Older descriptions and links with more entries still open and show an
  error.
- CSV import: when columns of the description are missing in the CSV, the summary asks whether to delete them
  (*Yes, delete n column(s)* / *No, keep them*).
- *Paste YAML* also accepts a link of the editor and opens its content, also an old link whose address no longer
  opens (e.g. after the repository moved). README and CONTRIBUTING explain how links survive a move of the editor.
- Drag & drop of text (expert view): YAML or JSON of a description loads it, a link of the editor opens its content
  (only if it can be read), a CSV header line adds its new columns after a confirmation. Text dropped into an
  input field is inserted there as before; other text is refused with a message.
- Columns from a CSV file: *Open file* or drag & drop a CSV to add every column of its header row
  that the description does not have yet. Existing columns are kept; columns missing in the CSV, a BOM,
  nameless, duplicate or space-padded column names get a warning. Comma, semicolon and tab separators; UTF-8 only.
  Only the header is read, never the data.
- Suggestions for new CSV columns: role, scale, data type and time column are guessed from the second line of the
  CSV (checked against the next rows): dates `YYYY-MM-DD` / `YYYY-MM-DDThh:mm:ss`, years, ID-like whole numbers
  (constant or increasing) as keys, other numbers as measures, text and addresses as keys. Suggested fields are
  marked until changed or accepted, and the summary names the pylindas `--sep` / `--decimal` options the file
  needs. Data rows are read only in the browser and never stored.
- A *Measure* column now requires a unit (as in the Cube Creator manual); the unit field is marked required there
  and its help names NUM and PERCENT.
- Hint when *Area (shape)* is set on a column whose values are not addresses (shapes come only with shared
  dimensions).
- Role help explains that columns which are neither key nor measure (Cube Creator: optional filters) get the
  role *Annotation*, and that pylindas then expects plain values.
- README points to the LINDAS Cube Validator for checking published cubes.
- Date fields show dates the Swiss way (DD.MM.YYYY) in every interface language, independent of the browser's
  language, with a calendar button and a clear error for impossible dates. Stored as YYYY-MM-DD as before.
- Chapter index at the top (with problem counts per chapter); chapters can be folded, and jumping to a problem
  opens its chapter.
- *Import from LINDAS*: a person icon per cube copies only its organisations and contact into the current
  description.
- Unit field: searchable list of the QUDT units and currencies on LINDAS PROD, by code, name or symbol, with
  names in the interface language (English as fallback) and symbols. Currencies are marked and stored with their
  current QUDT code (e.g. `CCY_CHF`), which pylindas can write. The chosen unit's name and symbol are shown under
  the field. Codes not in the list get a hint. A short offline list is used when LINDAS can't be reached.

### Changed
- New name: **Metablix** (meta + Blitz), with a new logo: a white lightning bolt on red, also used as favicon
  (`img/metablix.svg`). The header shows logo and name, larger, with the tagline “dein Editor für Metadaten” under
  the name (in all five languages) in place of the old subtitle.
- Shorter labels: *Paste file* (was *Paste YAML*), *Load from LINDAS* (was *Import from LINDAS*), likewise in the
  other languages; the paste hint no longer says "also an old one".
- The privacy notice at the bottom starts with 🕶.
- Issue form: the field *Link to reproduce* sits right above the privacy checkbox, whose consent is in bold and covers
  the data in that field.
- Organisations (*Publisher*, *Creator*, *Contributor*) are entered by IRI only; the *Name* field is gone. A name in
  older files is kept unchanged in the description. *Contributor* still takes several IRIs.
- German labels of the scales start with a capital letter: *Nominal*, *Ordinal*.
- Shorter toolbar buttons, with symbols: *🗁 Open file*, *⎘ Paste YAML*, *⌕ Import from LINDAS*, *⚄ Load example*,
  *⌫ Clear* (was *Start empty*), *⚙ Settings*. Tooltips explain *Open file* (YAML, JSON or CSV), *Load example*
  and *Clear*.
- Symbols on the other buttons too: *⤓ Download YAML* (bottom bar; tooltip and send-back dialog keep
  *Download description.yml*), *⧉ Copy YAML* / *⧉ Copy*, *➦ Create link for
  contributor*, *✔ I'm done – send back*, and in the settings *文A Ask for all texts* and *☆ Remove all marks*.
- The editor starts empty; the start template generated from a shape is gone. New descriptions have
  *Show in visualize.admin.ch* and *Publish on opendata.swiss* ticked.
- *Load random example* loads a random current cube from LINDAS PROD instead of a built-in example.
- *Copy YAML* moved to the bar at the bottom, next to *Download description.yml*.
- `tools/shape_to_description.py` writes a `description.yml` template (no longer a start template for the page).
- Shorter problem report form: the editor link comes second as a one-line field; view, language and version are
  no longer asked separately because the link holds them. *Report a problem* fills in the current editor link and
  the browser with the editor version; the reporter confirms the link contains no confidential data.

### Fixed
- A dialog closed just before another one opens no longer stays in the page; on slower machines both were
  briefly present (browser tests failed in CI).
- Dropping a link that cannot be read now says that nothing was changed (it wrongly said the editor opened empty).

## [0.1.0] - 2026-12-17

First versioned release.

### Added
- Web form for pylindas `description.yml` files, checked live against the pylindas schema and the cube.link
  rules for time columns.
- Expert and contributor views. The template travels in the link; contributors send back a file or a link.
- Language fields for DE, FR, IT, EN, RM. DE, FR, IT and EN are required by default. Every multilingual field
  (cube, columns, annotation names) is asked from contributors by default.
- Start template generated from a cube shape (`tools/shape_to_description.py`).
- Import from YAML files (button, paste, drag & drop) and from LINDAS (PROD, INT, TEST).
- Automatic contributor title with the cube name and a generic default message.
- Version and commit shown in the footer; links to report problems and suggest ideas.
- Issue templates, security policy, contributor guidelines for people and AI assistants, Dependabot.
