# Security policy

## Reporting a vulnerability

**Please do not report security problems in public issues, discussions or pull requests.**

Report them privately through GitHub instead:

1. Open the repository's **Security** tab.
2. Click **Report a vulnerability**.
3. Describe the problem: what an attacker can do, how to reproduce it (steps, a proof-of-concept link or file),
   and which editor version you saw it in (shown at the bottom of the editor page).

The report is visible only to you and the maintainers. We discuss it with you there, fix it, and publish a
security advisory when the fix is out. You will be credited if you wish.

We aim to acknowledge a report within 5 working days and to keep you informed about the progress.

## Supported versions

Only the latest version, the one published on GitHub Pages from the `main` branch, receives security fixes.
Metablix is a static web page, so updating means reloading the page.

## Why the risk is low

Metablix runs entirely in the browser: static files, no server code, no database, no accounts, no cookies, no
analytics. The content of a description stays in the page and in the part of the link after `#`, which browsers
never send to a server. Requests leave the browser only when you trigger them: to the LINDAS SPARQL endpoint you
choose (search text or cube address, never your description), to LINDAS for TERMDAT translation suggestions (the
text of one field and the language codes) and to GitHub when you open *Report a problem* or *Suggest an idea*. Services
outside `admin.ch` are contacted only after consent, asked once per user and kept in the browser. The *Privacy* link in the
footer lists every service; [PRIVACY.md](PRIVACY.md) is the full privacy statement. Details: README, "Architecture: everything runs in the browser".

## Scope

In scope, for example:
- script injection (XSS) through a crafted editor link, YAML file, or data returned by a SPARQL endpoint;
- leaking content of a description to third parties (the content is meant to stay in the browser and in
  the link part after `#`);
- query injection through the LINDAS import.

Out of scope:
- the LINDAS endpoints themselves (including the TERMDAT data), pylindas, and GitHub. Report those to their maintainers;
- the fact that anyone who has an editor link can read and change its content. This is by design: links are
  shared like documents (see README, "Not a security boundary").

## For maintainers

- Enable **Private vulnerability reporting**: Settings → Code security → Private vulnerability reporting.
- Keep **Dependabot alerts** and **Dependabot security updates** enabled in the same place.
- Handle reports in a draft security advisory. Request a CVE there if appropriate, and publish the advisory
  together with the fix.
