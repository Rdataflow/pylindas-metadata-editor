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
  editor empty with an understandable message in the user's language. Never show a blank page or a JavaScript
  error, and never silently drop the user's data while pretending the link loaded.
- **The tests guard this.** `tests/fixtures/links.json` holds links made with earlier versions, and the tests open
  each one and check its content.
  - Never edit or delete these entries; only add.
  - When you change anything that ends up in a link, add links made with the version *before* your change, then
    show the tests still pass with your change.

## Moving the repository

The address of the editor is part of every link. GitHub redirects the repository itself after a transfer to another
owner, but **not its GitHub Pages site**: `https://OLD.github.io/pylindas-metadata-editor/#z=…` stops opening.
Plan a move like this:

1. Prefer a custom domain that outlives any owner, set up *before* links are shared widely. After a move, add the
   same domain in the Pages settings of the moved repository and point its DNS (CNAME) to `NEW.github.io`.
   Links made with the custom domain then keep working unchanged.
2. For links already made with the `github.io` address, keep that address serving a redirect page that passes on
   the query and everything after `#` (e.g. `location.replace(NEW_URL + location.search + location.hash)`).
   Pages cannot send HTTP redirects, and a DNS entry can't be set for `github.io`, so the page must be served by
   the old owner, best from a folder `pylindas-metadata-editor/` in the repository `OLD.github.io`. Don't create a
   new repository with the old name: that breaks GitHub's own redirects for the repository, issues and `git push`.
3. As a last resort, any old link can still be opened by dragging it onto the editor at its new address or pasting
   it into *Paste file*; the editor reads the part after `#` from any address. Keep this working.

## Reporting problems and security issues

- Problems and ideas: open an issue with one of the templates (the editor's footer links there, with the editor link,
  browser and version already filled in). Issues are public: never paste confidential content. An editor link contains the whole
  description, so add one only if it holds no confidential or personal data.
- Security vulnerabilities: **never in public**. Follow [SECURITY.md](SECURITY.md) (private vulnerability reporting).

## Before you start

- Open an issue or discussion for larger changes, so the direction can be agreed first.
- Keep changes small and focused: one topic per pull request.

## How the project is built

- **Static files, no build step.** Plain HTML, CSS and JavaScript, served as-is by GitHub Pages. No framework,
  no bundler. It must also work when `index.html` is opened from disk.
- **No external requests at runtime.** Libraries are vendored in `vendor/`, not loaded from a CDN. The only network
  requests are those the user starts explicitly (LINDAS, including the TERMDAT suggestions), and they follow "Third-party services and
  privacy" below. Add no analytics, tracking or fonts from other sites.
- **Privacy.** The content of a description lives in the browser and in the link part after `#`, which browsers
  never send to the server. Keep it that way. Never put user content in the path or query (`?`) of a URL.
- **pylindas is the reference.** What the editor produces must pass `pylindas`' own validation and, where cube.link
  has rules (e.g. time columns), match them. Its schema copy is kept in sync with `tools/sync_schema.py`.

## Third-party services and privacy

Every request to another site is a privacy decision. These rules apply to every contribution, human or AI:

1. **Name every service in the privacy notice.** Each service the page contacts — including the hosting that
   delivers the page — is listed in `Net.SERVICES` (`js/net.js`) with its hosts and a link to its own privacy
   statement (`policy`), and described in all five languages in `js/i18n.js` (`privacy_<id>_name`,
   `privacy_<id>_when`, `privacy_<id>_data`): who runs it, which function contacts it, and exactly what is sent —
   including anything the service itself records (for example search statistics). The notice behind the
   *Privacy* link in the footer is built from this list, so a service missing from it is a bug. Pages the user opens
   in a new tab (like the GitHub issue form) are listed too, marked `linkOnly`; the hosting is marked `hosting`.
2. **Update the privacy statement** (`PRIVACY.md`, German, prevailing, and `PRIVACY.en.md`) in the same change:
   give the service its own section with the provisions of its operator that apply — operator, hosts, when it is
   contacted, what is sent and recorded, where the data is processed (and on what basis, if outside Switzerland),
   how to exercise rights, and a link to the operator's privacy statement. Summarise in your own words; do not copy
   the operator's text. Change the "Stand / As of" date. The in-app notice and `PRIVACY.md` must say the same; the
   tests check that every service in `Net.SERVICES` appears in both files.
3. **Send every request through `Net.fetch`**, never `fetch` or `XMLHttpRequest` directly, so the consent rule
   below cannot be skipped.
4. **Ask for consent once per user** (i.e. per browser) before the first request to any service outside the
   Swiss federal administration. `Net.fetch` does this; the answer is kept in the user's browser (`localStorage`)
   with its date until the user deletes it in the privacy notice — never on a server and never in the link.
   Without consent nothing is sent, and the function says so.
5. **Whitelist: services of the federal administration** — `admin.ch` and all its subdomains (e.g. LINDAS on
   `ld.admin.ch`) — need no consent question, but must still be named in the
   privacy notice. Addresses on the user's own computer (`localhost`, `127.x.x.x`, `[::1]`) need none either.
   Do not widen this whitelist without the maintainer's agreement, and update the in-app texts
   (`privacyRule`, `privacyFederal`) when it changes.
6. **Send as little as possible**: never the description itself, never content in the path or query of a link the
   user shares, and only what the function needs.
7. **Document the service** in the README ("Architecture: everything runs in the browser") and `SECURITY.md`
   ("Why the risk is low"), and add a CHANGELOG entry.
8. **Anything else stored in the browser** (new `localStorage` keys and the like) is listed in `PRIVACY.md`,
   section 3, and in the `privacyStorage` text, with how to delete it.

## Dependencies

- **GitHub Actions:** pin every action to a full commit SHA with the version as a comment, e.g.
  `uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1`. Dependabot keeps both up to date.
- **Python packages:** edit `requirements-dev.in`, never `requirements-dev.txt` by hand. Then regenerate the
  hashed file with the Python version from `.python-version`:
  `pip-compile --generate-hashes --allow-unsafe --strip-extras --no-emit-index-url requirements-dev.in -o requirements-dev.txt`
  (pip-tools).
- No runtime dependencies for the web page (see above); `vendor/` holds copies of released library files.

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
- `js/schema.js` is generated (`tools/sync_schema.py`) and must stay in sync with `schema/`. The tests check it.
- The editor starts empty; don't add start data to the page. Templates for tests belong in `tests/fixtures/`.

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
