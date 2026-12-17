# Contributing

Thank you for helping. These rules apply to everyone, people and AI assistants alike.
AI assistants also follow [AGENTS.md](AGENTS.md).

## The one rule that must never break: links keep working

Experts send links to contributors, and contributors send links back. Those links live in e-mails, chats and
bookmarks for months. **No change may stop a link that was already created from working.**

- **Old links open as they were made.** A link keeps its own data and settings: marks (`u.highlight`), notes,
  required languages (`u.langs`), title, message, mode and the "returned" flag. A new default applies only to new
  templates, never to the content of an old link.
- **The link format is append-only.** The link holds `#z=` (compressed) or `#j=` (plain) followed by a JSON payload
  `{v, m, r, l, d, u}` (see README, "Link format").
  - Never rename or remove a field, and never change what an existing value means.
  - New fields are optional. Code must work when they are missing, using a default that keeps the old behaviour.
  - Unknown fields are ignored, not rejected.
  - If an incompatible format is truly needed, increase `v`. Keep reading every older `v`, converting it to the new
    form when the link is loaded.
- **Field paths are part of the format.** Marks and notes use JSON-pointer paths such as
  `/dimensions/*/description` or `/Contact Point/E-Mail`. If the editor renames or moves a field, translate the
  old paths when the link is loaded.
- **pylindas schema changes:** if a new pylindas renames or drops a key, convert old link data to the new key when
  loading. Don't leave the user with an invalid description they can't fix.
- **Sane fallback when it can't work.** A cut-off or damaged link, or one made by a newer editor version, opens the
  start template with an understandable message in the user's language. Never show a blank page or a JavaScript
  error, and never silently drop the user's data while pretending the link loaded.
- **The tests guard this.** `tests/fixtures/links.json` holds links made with earlier versions, and the tests open
  each one and check its content.
  - Never edit or delete these entries; only add.
  - When you change anything that ends up in a link, add links made with the version *before* your change, then
    show the tests still pass with your change.

## Reporting problems and security issues

- Problems and ideas: open an issue with one of the templates (the editor's footer links there, with the version
  already filled in). Never paste editor links or confidential content: issues are public.
- Security vulnerabilities: **never in public**. Follow [SECURITY.md](SECURITY.md) (private vulnerability reporting).

## Before you start

- Open an issue or discussion for larger changes, so the direction can be agreed first.
- Keep changes small and focused: one topic per pull request.

## How the project is built

- **Static files, no build step.** Plain HTML, CSS and JavaScript, served as-is by GitHub Pages. No framework,
  no bundler. It must also work when `index.html` is opened from disk.
- **No external requests at runtime.** Libraries are vendored in `vendor/`, not loaded from a CDN. The only network
  requests are those the user starts explicitly (the LINDAS import). Add no analytics, tracking or fonts from
  other sites.
- **Privacy.** The content of a description lives in the browser and in the link part after `#`, which browsers
  never send to the server. Keep it that way. Never put user content in the path or query (`?`) of a URL.
- **pylindas is the reference.** What the editor produces must pass `pylindas`' own validation and, where cube.link
  has rules (e.g. time columns), match them. Its schema copy is kept in sync with `tools/sync_schema.py`.

## Languages

- Every interface text exists in all five languages: **de, fr, it, en, rm** (`js/i18n.js`). Never add a text in
  one language only. If you can't translate it well, add your best version and say so in the pull request, so a
  native speaker can review it. This applies especially to Romansh (Rumantsch Grischun).
- Write for people who are not technical: short sentences, everyday words, no YAML or RDF jargon in the
  contributor view.
- Every multilingual field of the pylindas schema is asked from contributors by default (see README). If pylindas
  adds a new multilingual field, add it to `DEFAULT_HIGHLIGHT` in `js/app.js` and give it a proper language field
  in the form.

## Accessibility

Every input has a visible label. Everything can be operated with the keyboard. Don't rely on colour alone:
the marked fields also have a border and a ★.

## Tests

```bash
pip install -r requirements-dev.txt
python -m playwright install chromium
python tests/test_editor.py
python tools/validate_description.py tests/fixtures/*.yml examples/*.yml
```

- All checks must pass before you open a pull request. The same checks run on GitHub Actions.
- Add a test for each fix and feature, ideally in `tests/test_editor.py`, and in the same commit.
- Never weaken or delete a test to make a change pass. If a test is wrong, explain why in the pull request.
- Generated files must stay in sync with their source: `js/schema.js` (`tools/sync_schema.py`) and `js/initial.js`
  (`tools/shape_to_description.py`). The tests check both.

## Versions

The editor follows [Semantic Versioning](https://semver.org): `MAJOR.MINOR.PATCH`, starting at 0.1.0.

- **Single source:** `version` in `js/version.js`. The footer shows it. The deploy workflow adds the commit
  (`tools/stamp_version.py`), so every published page can be traced to its exact commit.
- **Every user-visible change** adds a line under `## [Unreleased]` in `CHANGELOG.md`, in the same pull request.
- **A release** moves those lines under a new version heading with the date, and sets the same version in
  `js/version.js`, in one commit. The tests check that the version in `js/version.js` has a CHANGELOG entry.
- **Which number:**
  - PATCH for fixes and text corrections;
  - MINOR for new features and new optional link fields;
  - MAJOR for anything that breaks compatibility, e.g. a new link format `v`, or behaviour old links can't keep.
    Old links must still open (see the first section).
  - While the version starts with 0, breaking changes may go into a MINOR release, but say so clearly in the
    CHANGELOG.
- Never reuse or lower a version number. Never change the version in `js/version.js` without a matching
  CHANGELOG entry.

## Commits and pull requests

- Commit messages: a short summary line in the imperative ("Add …", "Fix …"). Then a body that explains *what*
  changed and *why*, and mentions anything that affects existing links or files.
- Update `README.md` when behaviour visible to users changes.
- Don't commit secrets, personal data, or real contributor content from links.
- Keep `vendor/` files untouched, except to replace a library with a newer release (note the version in
  `LICENSE` and `vendor/*.LICENSE`).
