# Datenschutzerklärung Metablix

*English version: [PRIVACY.en.md](PRIVACY.en.md). Massgebend ist die deutsche Fassung.*

Stand: 20. Dezember 2026

Diese Erklärung gilt für den Metadaten-Editor Metablix (dieses Repository) und für jede Installation, die ihn
unverändert betreibt. Sie sagt, welche Daten wann an wen gehen. Im Editor fasst der Link **Datenschutz** in der
Fusszeile dasselbe in fünf Sprachen zusammen.

## 1. Kurz gesagt

- Metablix läuft ganz in Ihrem Browser. Es gibt keinen Server von Metablix, keine Datenbank, kein Konto, keine
  Cookies und keine Statistik.
- Ihre Beschreibung (`description.yml`) bleibt auf Ihrem Gerät und im Teil des Links nach `#`. Browser senden diesen
  Teil an keinen Server, auch nicht an das Hosting der Seite.
- Anfragen an andere Dienste gehen nur, wenn Sie eine Funktion auslösen, die sie braucht (Abschnitte 5 bis 7).
- Dienste der Bundesverwaltung (`admin.ch` und alle Subdomains) nutzt Metablix ohne Rückfrage. Für jeden anderen
  Dienst fragt Metablix vorher um Ihre Zustimmung (Abschnitt 8).

## 2. Verantwortliche Stelle

Verantwortlich für eine Installation von Metablix ist, wer sie betreibt.

> **Betreiber dieser Installation:** *(vom Betreiber zu ergänzen: Name, Adresse und Kontakt für
> Datenschutzanfragen)*

Der Betreiber erhält über Metablix selbst keine Personendaten von Ihnen (siehe Abschnitt 1). Für die Daten, die
bei den Diensten in den Abschnitten 4 bis 7 anfallen, sind deren Betreiber verantwortlich. Ihre Bestimmungen sind
dort zusammengefasst und verlinkt.

## 3. Daten in Ihrem Browser

Metablix speichert im Speicher Ihres Browsers (localStorage), nur auf Ihrem Gerät:

| Eintrag | Inhalt | Zweck |
|---|---|---|
| `cubeEditor.endpoint` | der zuletzt gewählte LINDAS-Endpunkt (PROD, INT oder TEST) | beim nächsten Mal wieder vorgewählt |
| `metablix.consent.<Dienst>` | Ihre Antwort (Zustimmung oder Ablehnung) und deren Datum | damit Sie nur einmal gefragt werden |

Diese Einträge verlassen Ihr Gerät nicht. Sie können sie jederzeit löschen: die Zustimmungen im Editor unter
**Datenschutz → Gespeicherte Zustimmungen löschen**, alles zusammen in den Einstellungen Ihres Browsers
(Website-Daten löschen). Ist der Speicher gesperrt, hält Metablix die Antwort nur bis zum Schliessen der Seite.

Dateien, die Sie öffnen (YAML, CSV), liest der Browser lokal. Aus einer CSV-Datei übernimmt Metablix nur die
Spaltennamen; die Werte dienen im Arbeitsspeicher als Vorschläge und werden nicht gespeichert.

## 4. Hosting: GitHub Pages

Die Seite wird von GitHub Pages ausgeliefert (Adressen unter `github.io`). Beim Laden der Seite erhält GitHub, wie jeder Webserver, Ihre
IP-Adresse und technische Angaben der Anfrage (Browser, Zeitpunkt, angefragte Datei). Laut GitHub wird die
IP-Adresse von Besucherinnen und Besuchern einer GitHub-Pages-Seite aus Sicherheitsgründen erfasst und gespeichert,
unabhängig davon, ob sie bei GitHub angemeldet sind. Der Teil des Links nach `#`, also Ihre Beschreibung, wird
nicht übertragen.

- Betreiber: GitHub B.V. (Amsterdam, Niederlande) bzw. GitHub, Inc. (San Francisco, USA).
- Daten können in den USA und weiteren Ländern bearbeitet werden. Für Übermittlungen aus der Schweiz stützt sich
  GitHub auf Standardvertragsklauseln und ist nach dem Swiss-U.S. Data Privacy Framework zertifiziert.
- Ihre Rechte gegenüber GitHub: Auskunft, Berichtigung, Löschung usw. über privacy@github.com,
  Datenschutzbeauftragter dpo@github.com.
- Bestimmungen: [GitHub General Privacy Statement](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement),
  [Hinweis zu GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages).

Wer Metablix anderswo betreibt, ersetzt diesen Abschnitt durch die Angaben zum eigenen Hosting.

## 5. Dienste der Bundesverwaltung (ohne Rückfrage)

Für die folgenden Dienste gilt die
[Datenschutzerklärung der Bundesverwaltung](https://www.admin.ch/gov/de/start/rechtliches.html) für Webseiten und
Webdienste unter `admin.ch`. Zusammengefasst:

- Bei jedem Zugriff werden IP-Adresse, Datum, Uhrzeit, die Anfrage und Angaben zu Gerät, Betriebssystem und
  Browser in Logfiles gespeichert. Diese Speicherung ist für den Betrieb zwingend; ein Widerspruch dagegen ist
  nicht möglich.
- Personendaten werden nur so lange aufbewahrt, wie der Zweck es verlangt oder das Gesetz es vorschreibt.
- Zur Webanalyse setzt die Bundesverwaltung standardmässig Matomo ein, betrieben vom BIT und von der Bundeskanzlei
  auf Servern in der Schweiz. Laut Bund bleiben diese Daten in der Schweiz und werden nicht mit anderen Daten
  verknüpft.
- Auskunft über Ihre Daten erhalten Sie kostenlos bei der zuständigen Stelle (siehe deren Impressum); weitere
  Rechte wie Berichtigung oder Löschung bestehen im gesetzlichen Rahmen (Datenschutzgesetz, DSG).

### 5.1 LINDAS (Schweizerisches Bundesarchiv)

- Hosts: `ld.admin.ch`, `int.ld.admin.ch`, `test.ld.admin.ch` (SPARQL-Abfragen).
- Wann: Einheitenliste bei Messwerten, **Aus LINDAS laden**, **Beispiel laden**, Kontakte eines Cubes übernehmen,
  **Vorschläge aus TERMDAT** bei einem mehrsprachigen Feld.
- Was gesendet wird: die Abfrage mit Suchtext, Cube-Adresse und Sprache der Oberfläche; bei den
  TERMDAT-Vorschlägen der Text dieses einen Feldes (höchstens 80 Zeichen, aus bis zu zwei Sprachen) und die
  Sprachcodes. Nie Ihre Beschreibung.
- Die TERMDAT-Vorschläge stammen aus TERMDAT, der Terminologiedatenbank der Bundeskanzlei, die LINDAS als Kopie
  bereitstellt (Graph `https://lindas.admin.ch/fch/termdat`). Metablix fragt dafür nur LINDAS ab, nicht TERMDAT
  selbst.

## 6. GitHub: «Problem melden» und «Idee vorschlagen»

Diese Links öffnen das Issue-Formular des Repositorys auf `github.com` in einem neuen Tab. Metablix sendet dabei im
Hintergrund nichts. Bei **Problem melden** steht der aktuelle Editor-Link – und damit Ihre Beschreibung – im
Formular. Öffentlich wird er erst, wenn Sie das Formular bei GitHub absenden; dafür brauchen Sie ein GitHub-Konto.
Es gelten die Bestimmungen von GitHub (Abschnitt 4).

## 7. Links, die Sie selbst öffnen

Links im Editor (z. B. zu TERMDAT-Einträgen auf `www.termdat.bk.admin.ch`, zur Dokumentation oder zu Cubes auf LINDAS) öffnen Sie selbst. Für
diese Seiten gelten die Bestimmungen ihrer Betreiber.

## 8. Zustimmung für Dienste ausserhalb der Bundesverwaltung

Bevor Metablix im Hintergrund eine Anfrage an einen Dienst ausserhalb von `admin.ch` sendet, fragt es einmal um
Ihre Zustimmung und nennt den Dienst. Ihre Antwort gilt für diesen Browser, bis Sie sie unter **Datenschutz**
löschen (Abschnitt 3). Ohne Zustimmung wird nichts gesendet. Adressen auf Ihrem eigenen Gerät (`localhost`) sind
ausgenommen, weil dabei nichts Ihr Gerät verlässt.

Derzeit nutzt Metablix im Hintergrund keinen solchen Dienst. Kommt einer dazu, wird er hier und im Editor
aufgeführt, bevor er genutzt wird.

## 9. Ihre Rechte

Über Metablix selbst werden keine Daten über Sie gespeichert, die der Betreiber herausgeben, berichtigen oder
löschen könnte; die Daten in Ihrem Browser (Abschnitt 3) können Sie selbst löschen. Für Daten bei den Diensten in
den Abschnitten 4 bis 6 wenden Sie sich an deren Betreiber über die dort genannten Kontakte.

## 10. Änderungen

Diese Erklärung wird angepasst, wenn Metablix einen Dienst neu nutzt oder anders nutzt. Frühere Fassungen und
alle Änderungen sind in der Versionsgeschichte dieses Repositorys einsehbar.
