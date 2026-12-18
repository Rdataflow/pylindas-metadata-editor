# Metablix privacy statement

*Deutsche Fassung: [PRIVACY.md](PRIVACY.md). The German version prevails.*

As of: 20 December 2026

This statement covers the Metablix metadata editor (this repository) and every installation that runs it
unchanged. It says which data goes to whom, and when. In the editor, the **Privacy** link in the footer
summarises the same in five languages.

## 1. In short

- Metablix runs entirely in your browser. There is no Metablix server, no database, no account, no cookies and no
  statistics.
- Your description (`description.yml`) stays on your device and in the part of the link after `#`. Browsers do not
  send that part to any server, not even to the host of the page.
- Requests to other services are made only when you use a function that needs them (sections 5 to 7).
- Metablix uses services of the Swiss federal administration (`admin.ch` and all its subdomains) without asking.
  For any other service it asks for your consent first (section 8).

## 2. Controller

Whoever runs an installation of Metablix is responsible for it.

> **Operator of this installation:** *(to be filled in by the operator: name, address and contact for privacy
> requests)*

Through Metablix itself the operator receives no personal data from you (see section 1). The data that arises at
the services in sections 4 to 7 is the responsibility of their operators. Their provisions are summarised and
linked there.

## 3. Data in your browser

Metablix stores in your browser's storage (localStorage), only on your device:

| Entry | Content | Purpose |
|---|---|---|
| `cubeEditor.endpoint` | the LINDAS endpoint you last chose (PROD, INT or TEST) | preselected next time |
| `metablix.consent.<service>` | your answer (consent or refusal) and its date | so you are asked only once |

These entries do not leave your device. You can delete them at any time: the consents in the editor under
**Privacy → Delete saved consents**, everything in your browser settings (clear site data). If storage is
blocked, Metablix keeps the answer only until the page is closed.

Files you open (YAML, CSV) are read locally by the browser. From a CSV file Metablix takes only the column names;
the values are used in memory for suggestions and are not stored.

## 4. Hosting: GitHub Pages

The page is served by GitHub Pages (addresses under `github.io`). When the page loads, GitHub, like any web server, receives your IP address and
technical details of the request (browser, time, requested file). According to GitHub, the IP address of visitors
to a GitHub Pages site is logged and stored for security purposes, whether or not they are signed in to GitHub.
The part of the link after `#`, i.e. your description, is not transmitted.

- Operator: GitHub B.V. (Amsterdam, Netherlands) or GitHub, Inc. (San Francisco, USA).
- Data may be processed in the USA and other countries. For transfers from Switzerland GitHub relies on standard
  contractual clauses and is certified under the Swiss-U.S. Data Privacy Framework.
- Your rights towards GitHub: access, correction, deletion etc. via privacy@github.com, data protection officer
  dpo@github.com.
- Provisions: [GitHub General Privacy Statement](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement),
  [note on GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages).

Anyone running Metablix elsewhere replaces this section with the details of their own hosting.

## 5. Services of the federal administration (no question asked)

The [privacy statement of the federal administration](https://www.admin.ch/gov/de/start/rechtliches.html) for
websites and web services under `admin.ch` applies to the following services. In summary:

- Every access stores the IP address, date, time, the request and details of device, operating system and browser
  in log files. This is required for operation; objecting to it is not possible.
- Personal data is kept only as long as the purpose requires or the law prescribes.
- For web analytics the federal administration uses Matomo by default, run by the FOITT (BIT) and the Federal
  Chancellery on servers in Switzerland. According to the Confederation this data stays in Switzerland and is not
  combined with other data.
- You can obtain information about your data free of charge from the office concerned (see its legal notice);
  further rights such as correction or deletion exist within the law (Federal Act on Data Protection, FADP).

### 5.1 LINDAS (Swiss Federal Archives)

- Hosts: `ld.admin.ch`, `int.ld.admin.ch`, `test.ld.admin.ch` (SPARQL queries).
- When: unit list for measures, **Load from LINDAS**, **Load example**, taking over a cube's contacts,
  **Suggestions from TERMDAT** on a multilingual field.
- What is sent: the query with search text, cube address and interface language; for TERMDAT suggestions the
  text of that one field (at most 80 characters, from up to two languages) and the language codes. Never your
  description.
- The TERMDAT suggestions come from TERMDAT, the Federal Chancellery's terminology database, which LINDAS provides
  as a copy (graph `https://lindas.admin.ch/fch/termdat`). For this Metablix queries only LINDAS, not TERMDAT itself.

## 6. GitHub: "Report a problem" and "Suggest an idea"

These links open the repository's issue form on `github.com` in a new tab. Metablix sends nothing in the
background. With **Report a problem** the current editor link – and with it your description – is in the form. It
becomes public only if you submit the form on GitHub, which needs a GitHub account. GitHub's provisions apply
(section 4).

## 7. Links you open yourself

Links in the editor (e.g. to TERMDAT entries on `www.termdat.bk.admin.ch`, to documentation or to cubes on LINDAS) are opened by you. The
provisions of their operators apply to those pages.

## 8. Consent for services outside the federal administration

Before Metablix sends a background request to a service outside `admin.ch`, it asks once for your consent and names
the service. Your answer applies to this browser until you delete it under **Privacy** (section 3). Without consent
nothing is sent. Addresses on your own device (`localhost`) are exempt, because nothing leaves your device.

Currently Metablix uses no such service in the background. If one is added, it is listed here and in the editor
before it is used.

## 9. Your rights

Metablix itself stores no data about you that the operator could disclose, correct or delete; you can delete the
data in your browser (section 3) yourself. For data at the services in sections 4 to 6, contact their operators
using the contacts given there.

## 10. Changes

This statement is updated when Metablix starts using a service or uses one differently. Earlier versions and all
changes can be seen in the version history of this repository.
