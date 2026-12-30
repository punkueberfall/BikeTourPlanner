# BikeTourPlanner · Exzellenzreview vom 30. Dezember 2026

[Prüfstand 2d1d495](https://github.com/punkueberfall/BikeTourPlanner/tree/2d1d4954b0616ba20cd65df4b12c26375ae734f8) nach PR [#116](https://github.com/punkueberfall/BikeTourPlanner/pull/116) · [Reviewauftrag #117](https://github.com/punkueberfall/BikeTourPlanner/issues/117) · [Chronik](#projektverlauf) · [Vollständiges Register](#register)

**7,35 von 10.** Die Routenplanung funktioniert in den geprüften Szenarien einschließlich Serverausfall und Wiederanlauf. Das größte Risiko liegt beim Abgleich mehrerer Geräte. Unter bestimmten Bedingungen kann eine Tour im falschen Konto landen oder eine gefahrene Strecke rückwirkend eine andere Länge bekommen. Beides ließ sich mit Testdaten zeigen. Es gibt hier keinen Nachweis eines Schadens im produktiven Betrieb.

**Empfehlung:** Vor einer breiteren Nutzung mit mehreren Konten zuerst [#118](https://github.com/punkueberfall/BikeTourPlanner/issues/118) und [#119](https://github.com/punkueberfall/BikeTourPlanner/issues/119) beheben. Für mobile Tests der neuen Kartenfunktionen anschließend [#125](https://github.com/punkueberfall/BikeTourPlanner/issues/125), [#123](https://github.com/punkueberfall/BikeTourPlanner/issues/123) und [#124](https://github.com/punkueberfall/BikeTourPlanner/issues/124) priorisieren. Die übrigen Punkte lassen sich unabhängig bearbeiten.

## Maßstab und Bewertung

Drei parallele Teilreviews untersuchten Karte und Bedienung, Datenhaltung und Sync sowie Gastzugang und NAS. Die Gesamtprüfung umfasste außerdem Routing, GPX, Statistik, Architektur, Tests, Betrieb, Dokumentation und die Git-Historie. Die Noten sind ein fachliches Urteil. Alle zehn Bereiche zählen gleich viel. 10 verlangt belastbare Nachweise einschließlich relevanter Fehlerfälle, 9 steht für geringe Restlücken, 7 für funktionierende Standardfälle mit reproduzierbaren Schwächen. Ein offener P1 verhindert die Empfehlung für einen breiten Rollout unabhängig vom Mittelwert.

| Kriterium | /10 | Begründung |
| --- | ---: | --- |
| Kontotrennung | 6,5 | Der Server prüft den erwarteten Benutzer. Beim ersten mehrteiligen Abgleich bleibt die Folgeanfrage ungebunden. |
| Fahrhistorie und Konfliktauflösung | 6,5 | Lokales Umplanen schützt gefahrene Touren. Gleichzeitige Offline-Änderungen können diesen Schutz umgehen. |
| Backup und Statistik | 7,0 | Struktur- und Größenprüfungen bestehen. Fehlerhafte Stopps und unmögliche Kalendertage passieren die Eingänge. |
| Routing und Höhenprofil | 8,0 | 22 Live-Tests bestanden. Längengradwechsel und vollständig ausgefallene Auffahrtensuchen bleiben problematisch. |
| Karte, Touch und Tastatur | 7,0 | Zwei-Finger-Bedienung sowie Legende funktionieren im Standardfall. Drei Grenzfälle verändern unerwartet den Plan. |
| Gastzugang | 7,0 | Eigener Zugang und Widerruf sind vorgesehen. Ein Tabwechsel kann eine erfolgreiche Einlösung verdecken. |
| NAS und Wiederanlauf | 7,0 | Gemeinsamer Downloadpfad und Wiederholungen sind vorhanden. Eine verwaiste Sperre blockiert Reparaturen dauerhaft. |
| Architektur und Wartbarkeit | 8,0 | Eigene Hooks und geprüfte Importgrenzen. Planner.tsx und MapView.tsx koordinieren mit 688 bzw. 676 Zeilen weiter viele Abläufe. 24 Hook-Warnungen verdienen Einzelprüfung. |
| Tests und Automatisierung | 8,5 | Breite Modul-, Integrations- und Browserabdeckung. Mehrgerätefälle und präzise Touch-Sequenzen fehlen. Containerprüfung für diesen Stand noch offen. |
| Dokumentation und Betriebshilfe | 8,0 | Setup, Gastzugang und Datenflüsse sind beschrieben. Die Übersicht endete bei [#104](https://github.com/punkueberfall/BikeTourPlanner/pull/104). Ein Verfahren für verwaiste Reparatursperren fehlt. |
| **Mittelwert** | **7,35** | **73,5 Punkte aus zehn Kriterien** |

## Befunde und Prüfaufträge

P1 bezeichnet hier mögliche Fehlzuordnung privater Daten oder Verlust der korrekten Fahrhistorie. P2 bezeichnet konkrete Fehler mit begrenzterem Auslöser. Die verlinkten Issues enthalten Quellstellen auf dem geprüften Commit, Reproduktion und Abnahmekriterien.

| Priorität | Issue | Beobachtung | Entscheidend für die Abnahme |
| --- | --- | --- | --- |
| P1 | [#118](https://github.com/punkueberfall/BikeTourPlanner/issues/118) | Beim ersten Sync kann die Sitzung zwischen Bedarfsmeldung und Upload wechseln. | Folgepakete an das zuerst bestätigte Konto binden. Keine Speicherung bei abweichender Identität. |
| P1 | [#119](https://github.com/punkueberfall/BikeTourPlanner/issues/119) | Eine auf Gerät A gefahrene 10-km-Tour wird durch die spätere Umplanung auf B als 50 km gezählt. | Beide Geometrien und 10 km Fahrleistung nach wiederholtem Abgleich in beiden Reihenfolgen erhalten. |
| P2 | [#120](https://github.com/punkueberfall/BikeTourPlanner/issues/120) | Ein Stopp ohne Koordinaten passiert Import und NAS und lässt die Wegpunktliste beim Öffnen abbrechen. | Fehlerhafte Stopps abfangen, alte Backups ohne Stopps weiter öffnen. |
| P2 | [#121](https://github.com/punkueberfall/BikeTourPlanner/issues/121) | Beim Einlösen eines Gastlinks überholt eine Statusabfrage die erfolgreiche Antwort. | Tabwechsel während der Einlösung sowie späteren Widerruf prüfen. |
| P2 | [#122](https://github.com/punkueberfall/BikeTourPlanner/issues/122) | Zwei Neustarts mit verwaister Reparatursperre lassen eine beschädigte Kachel unverändert. | Abgestürzte und aktive Reparatur sicher unterscheiden. |
| P2 | [#123](https://github.com/punkueberfall/BikeTourPlanner/issues/123) | Undo oder Umsortieren während des Drückens macht den gespeicherten Punktindex ungültig. | Keine Aktion auf einem fremden oder fehlenden Punkt. |
| P2 | [#124](https://github.com/punkueberfall/BikeTourPlanner/issues/124) | Tippen auf den gemeinsamen Pin kann die gesamte Freihandrunde entfernen. Undo bleibt möglich. | Beim Öffnen der Runde die übrige Linie erhalten oder eine explizite Löschentscheidung verlangen. |
| P2 | [#125](https://github.com/punkueberfall/BikeTourPlanner/issues/125) | 9 Pixel seitliche Bewegung beim Antippen eines Musters können einen Wegpunkt hinzufügen. | Muster treffen, ohne die Route zu ändern. Ziehen und Pin-Bedienung weiter erlauben. |
| P2 | [#126](https://github.com/punkueberfall/BikeTourPlanner/issues/126) | Eine Fahrt am 2026-13-40 zählt im Jahr und in keinem Monat. | Gültige Kalendertage prüfen und Summen abgleichen. |
| P2 | [#127](https://github.com/punkueberfall/BikeTourPlanner/issues/127) | Über die Datumsgrenze ergeben 0,02° am Äquator rund 40.073 km. Das Profil würde über zwei Millionen Proben anfordern. | Rund 2,23 km in beiden Richtungen und begrenzter Speicherbedarf. |
| P2 | [#128](https://github.com/punkueberfall/BikeTourPlanner/issues/128) | Sechs fehlgeschlagene Anfragen ergeben die Meldung, es gebe keine passenden Auffahrten. | Technischen Ausfall, leeres Ergebnis, Teilerfolg und Abbruch unterscheiden. |

## Prüfnachweise

| Prüfung | Ergebnis |
| --- | --- |
| Linux, Node 24.24.0, Webprojekt | Formatcheck, Biome, Typprüfung und Produktionsbuild erfolgreich. 24 Warnungen zu Hook-Abhängigkeiten und eine zu akkumuliertem Spread. Warnungen sind keine bestätigten Fehler. |
| Vitest | 289 regulär bestanden. Alle 22 im Standardlauf ausgesparten Live-Tests separat mit BRouter 1.7.11 und E15_N45 bestanden. Gesamt 311 unterschiedliche Tests. |
| Routing | Reales Kartenmaterial und lokaler Java-Server, zusätzlich Zugangsprüfung über routing/test/Access.java. Lokale Java-Version 21. |
| Browser | web/scripts/check.mjs mit 26 erfolgreichen Prüfmeldungen in Headless Chromium, darunter GPX, Offline-Wiederanlauf, App-Installation und Zwei-Finger-Gesten. |
| Ergänzende Kartenprüfung | Bei 350, 390 und 1280 CSS-Pixeln mit simuliertem Kartenstil und Routing bestanden. Hover, Enter, Fixieren, Moduswechsel und Ausblenden geprüft. Die erste Sofortabfrage las noch die alte Auswahl. Nach Warten auf die Zustandsänderung bestanden alle drei Breiten. |
| Weitere lokale Versuche | Testdaten für Merge und Backup, kontrollierte Serverantworten für Konto- und Gastwechsel, JSDOM mit Kartenstub für Gesten, temporäres Dateisystem für Kachelreparatur. Bei [#127](https://github.com/punkueberfall/BikeTourPlanner/issues/127) wurde die Probenzahl rechnerisch bestimmt. |
| Auslieferungsgröße | Einstieg 122,07 kB gzip, separater MapView-Chunk 276,61 kB gzip, PWA-Precache 26 Einträge mit 2.125,75 KiB. Keine Messung auf einem physischen Telefon. |

**Grenzen.** Der [GitHub-Lauf für den Prüfstand](https://github.com/punkueberfall/BikeTourPlanner/actions/runs/52846544401) stand beim Abruf in der Warteschlange. Docker war lokal nicht verfügbar. Damit fehlen der Image-Build und der Gastzugangs-Smoke-Test über nginx für diesen lokalen Review. Vor Freigabe den Lauf kontrollieren. Der [E2E-Workflow](../.github/workflows/e2e.yml) läuft wöchentlich oder manuell. Die lokalen Versionen weichen von Node 26 und Java 25 im Workflow ab. Kein Test am produktiven NAS, kein physischer Mobilgerätetest und kein Deployment. Zusätzliche Reproduktionen sind Prüfexperimente, noch keine eingecheckten Regressionstests.

## Projektverlauf

Die Historie beginnt mit dem ersten in diesem Repository erreichbaren Commit. Die Zeitangaben folgen Git. Die Einordnung trennt frühere Arbeitsaufträge von heute beobachtbaren Ergebnissen.

| Datum | Entwicklung | Bedeutung für den heutigen Stand |
| --- | --- | --- |
| 26.12.2026 | d4c6cec startet mit GraphHopper. 9972752 wechselt zu AGPL-3.0. Der [Archiv-Tag](https://github.com/punkueberfall/BikeTourPlanner/tree/archive/graphhopper-v1.0) verweist auf 73a80a1. | Ausgangspunkt vor dem Wechsel der Routing-Engine. |
| 26.12. | 0a44457 führt BRouter ein, 6ea365a und 9667dec ergänzen NAS und Portainer. b38ecaa übernimmt BRouter auf main. | Lokales Routing und selbst betriebene Infrastruktur werden Teil des Produkts. |
| 26.12. | v1.2, [#1](https://github.com/punkueberfall/BikeTourPlanner/issues/1) bis [#19](https://github.com/punkueberfall/BikeTourPlanner/issues/19). Suche, benannte Anstiege, Wind, Warnungen, Synchronisation und Kacheln bei Bedarf. | Die App verwaltet dauerhaft Touren und bezieht Daten von mehreren Diensten. |
| 26.12. | [#20](https://github.com/punkueberfall/BikeTourPlanner/issues/20) bis [#31](https://github.com/punkueberfall/BikeTourPlanner/issues/31) und PRs [#32](https://github.com/punkueberfall/BikeTourPlanner/pull/32) bis [#39](https://github.com/punkueberfall/BikeTourPlanner/pull/39). Kontoüberprüfung, kleinere Module, CI, Touch-Bedienung und Abhängigkeiten. | Automatisierte Prüfungen und Abgrenzung der Komponenten gewinnen an Gewicht. |
| 26.12. | [#40](https://github.com/punkueberfall/BikeTourPlanner/issues/40) bis [#71](https://github.com/punkueberfall/BikeTourPlanner/pull/71). PRs [#60](https://github.com/punkueberfall/BikeTourPlanner/pull/60), [#61](https://github.com/punkueberfall/BikeTourPlanner/pull/61), [#64](https://github.com/punkueberfall/BikeTourPlanner/pull/64) bis [#68](https://github.com/punkueberfall/BikeTourPlanner/pull/68) und [#71](https://github.com/punkueberfall/BikeTourPlanner/pull/71) behandeln Datensicherung, Container, Warnungen, Karte, Profile, Delta-Sync, Doku und Overpass. | Stand 820c7eb vor der ersten EX-Serie. [#59](https://github.com/punkueberfall/BikeTourPlanner/issues/59) korrigiert überzogene Dokumentationsaussagen. |
| 27.–28.12. | [#72](https://github.com/punkueberfall/BikeTourPlanner/issues/72) bis [#91](https://github.com/punkueberfall/BikeTourPlanner/issues/91) entsprechen EX-01 bis EX-20 mit je zehn P1 und P2. PRs [#92](https://github.com/punkueberfall/BikeTourPlanner/pull/92) und [#93](https://github.com/punkueberfall/BikeTourPlanner/pull/93) korrigieren GPX-Zeitangaben und Kachelwiederholungen. Bis [#104](https://github.com/punkueberfall/BikeTourPlanner/pull/104) folgen unter anderem Kontentrennung, Fahrhistorie, Datenschutz, Wiederanlauf und Export. | Alle 20 Issues waren beim Review geschlossen. [#118](https://github.com/punkueberfall/BikeTourPlanner/issues/118) bis [#120](https://github.com/punkueberfall/BikeTourPlanner/issues/120) und [#122](https://github.com/punkueberfall/BikeTourPlanner/issues/122) zeigen weitere Randfälle derselben Fachbereiche. |
| 28.12. | [#105](https://github.com/punkueberfall/BikeTourPlanner/pull/105) stabilisiert Zwei-Finger-Gesten, [#106](https://github.com/punkueberfall/BikeTourPlanner/pull/106) trennt Gastzugänge vom privaten Zugang. | Die Bedienung und der Einladungsablauf bekommen eigene Prüfanforderungen. |
| 30.12. | [#107](https://github.com/punkueberfall/BikeTourPlanner/pull/107) und [#108](https://github.com/punkueberfall/BikeTourPlanner/pull/108) schließen Rundkurse beim Zeichnen oder Tippen. [#109](https://github.com/punkueberfall/BikeTourPlanner/pull/109) ergänzt Belag und Wegtyp. [#116](https://github.com/punkueberfall/BikeTourPlanner/pull/116) ergänzt die interaktive Hervorhebung zu [#115](https://github.com/punkueberfall/BikeTourPlanner/issues/115). | [#110](https://github.com/punkueberfall/BikeTourPlanner/issues/110) bis [#114](https://github.com/punkueberfall/BikeTourPlanner/issues/114) dokumentieren die fünf vorangegangenen Änderungen nachträglich. Neue Gestenbefunde stehen in [#123](https://github.com/punkueberfall/BikeTourPlanner/issues/123) bis [#125](https://github.com/punkueberfall/BikeTourPlanner/issues/125). |

**Bewertungsverlauf.** Es gibt keine durchgehend vergleichbare Gesamtnote seit Projektbeginn. „10/10“ im Titel von [#31](https://github.com/punkueberfall/BikeTourPlanner/issues/31) war eine Zielbeschreibung. Einzelne Freigaben bewerteten jeweils einen Änderungsauftrag. Die heutige Tabelle ist der Referenzwert für künftige Vergleiche. Für den nächsten Review dieselben zehn Kriterien, dieselbe Gewichtung und die Reproduktionen aus [#118](https://github.com/punkueberfall/BikeTourPlanner/issues/118) bis [#128](https://github.com/punkueberfall/BikeTourPlanner/issues/128) verwenden.

### Messbare Entwicklung

Gezählt mit git ls-tree je Stand. Die beiden rechten Spalten zählen TypeScript- und TSX-Dateien unter web/src und Testdateien mit Endung .test.ts oder .test.tsx unter web/test. Dateizahlen messen Umfang, keine Testabdeckung.

| Stand | Meilenstein | Alle Dateien | Webquellen | Testdateien |
| --- | --- | ---: | ---: | ---: |
| [d4c6cec](https://github.com/punkueberfall/BikeTourPlanner/commit/d4c6cecb61f2994e0bbf3154ccad5140487b1ed3) | Start | 61 | 19 | 6 |
| [b38ecaa](https://github.com/punkueberfall/BikeTourPlanner/commit/b38ecaa8172f654e21487e239218e9a304c1a1cd) | BRouter auf main | 65 | 19 | 6 |
| [b6523e4](https://github.com/punkueberfall/BikeTourPlanner/commit/b6523e401c7ab691ac2467954b5bdeadde49f5aa) | Kacheln bei Bedarf | 80 | 26 | 11 |
| [c92827b](https://github.com/punkueberfall/BikeTourPlanner/commit/c92827bddc6dd876a0f58f6b6858d8c586f9a836) | Modularisierung und CI | 99 | 30 | 14 |
| [820c7eb](https://github.com/punkueberfall/BikeTourPlanner/commit/820c7eb4facdc9ba3c9e0e5d86b2985b9395bd9f) | Vor EX-01 bis EX-20 | 99 | 30 | 14 |
| [811612b](https://github.com/punkueberfall/BikeTourPlanner/commit/811612bd7db5215249552aec150f6a8a636716a0) | GPX und Kachel-Retries | 99 | 30 | 14 |
| [f59e10c](https://github.com/punkueberfall/BikeTourPlanner/commit/f59e10c34a783db46a050d419417c9bf7627ee56) | Nach PR [#104](https://github.com/punkueberfall/BikeTourPlanner/pull/104) | 114 | 33 | 25 |
| [074d722](https://github.com/punkueberfall/BikeTourPlanner/commit/074d722fd8bbc7b443cd166a81842c04e4e42214) | Gastzugang | 121 | 35 | 26 |
| [2d1d495](https://github.com/punkueberfall/BikeTourPlanner/commit/2d1d4954b0616ba20cd65df4b12c26375ae734f8) | Kartenlegende mit Hervorhebung | 126 | 38 | 28 |

## Register

Stand vor #117. Alle 81 Issues und 35 Pull Requests bis einschließlich #116 waren geschlossen. Der Status allein belegt weder eine erfolgreiche CI noch die Behebung aller Varianten eines Problems. Die Commitliste enthält auch die eingebundenen Seitenzweige. 67 der 97 Commits liegen auf der First-Parent-Linie.

<details>
<summary>97 Commits ab Projektstart in topologischer Reihenfolge</summary>

| Autorendatum | Commit | Originaltitel |
| --- | --- | --- |
| 2026-12-26 | [d4c6cec](https://github.com/punkueberfall/BikeTourPlanner/commit/d4c6cecb61f2994e0bbf3154ccad5140487b1ed3) | Initial commit: BikeTourPlanner |
| 2026-12-26 | [9972752](https://github.com/punkueberfall/BikeTourPlanner/commit/9972752027d5e20bd0bc634d97befb1394a24803) | Change license to AGPL-3.0 |
| 2026-12-26 | [787cb7e](https://github.com/punkueberfall/BikeTourPlanner/commit/787cb7eee2d757c7d8f54f94f4f88b8c6e8b56e4) | docs: align README with Ortinga Drive & add architecture, roadmap and UI review docs |
| 2026-12-26 | [73a80a1](https://github.com/punkueberfall/BikeTourPlanner/commit/73a80a15b34c85996ffeed63cac19884f356bf61) | docs: update main README & review docs to lead with BRouter (brouter branch) |
| 2026-12-26 | [0a44457](https://github.com/punkueberfall/BikeTourPlanner/commit/0a444571415b75cb6a4bac72db4139f1bd32ec7a) | Route with BRouter instead of GraphHopper |
| 2026-12-26 | [77e5836](https://github.com/punkueberfall/BikeTourPlanner/commit/77e5836776332bf8ac51efca7e0c4f7d20fe8a2c) | Keep route searches near water from hanging |
| 2026-12-26 | [6ea365a](https://github.com/punkueberfall/BikeTourPlanner/commit/6ea365a4f0b0039a99ea8c567724e7dbf2734783) | Run the BRouter version on a NAS |
| 2026-12-26 | [9667dec](https://github.com/punkueberfall/BikeTourPlanner/commit/9667dec5e33172f9d70fa194116a73ba66d1de34) | Let Portainer build the NAS version from the repository |
| 2026-12-26 | [a93dce2](https://github.com/punkueberfall/BikeTourPlanner/commit/a93dce22b98f34eae7b36323505611b25b503814) | docs: align brouter README with Ortinga Drive & add architecture, roadmap and UI review docs |
| 2026-12-26 | [b38ecaa](https://github.com/punkueberfall/BikeTourPlanner/commit/b38ecaa8172f654e21487e239218e9a304c1a1cd) | Merge branch 'brouter' into main (BRouter 1.7.11 is now default; GraphHopper preserved on 'graphhopper') |
| 2026-12-26 | [b8388de](https://github.com/punkueberfall/BikeTourPlanner/commit/b8388de8390b3181829abf81e27d23b5ca02c7b3) | docs: reflect main as default BRouter branch and graphhopper as preserved branch |
| 2026-12-26 | [c56f74a](https://github.com/punkueberfall/BikeTourPlanner/commit/c56f74a60e35a4090600fbd7e7dd0f4a61b8ecdc) | feat: v1.2 hardening, usability polish, named climbs, place search & live wind |
| 2026-12-26 | [b680acd](https://github.com/punkueberfall/BikeTourPlanner/commit/b680acdab7ade5afa05bbc439439210bce0e045b) | feat(sync): add optional self-hosted NAS tour sync sidecar & Cloud status UI |
| 2026-12-26 | [b6523e4](https://github.com/punkueberfall/BikeTourPlanner/commit/b6523e401c7ab691ac2467954b5bdeadde49f5aa) | feat(nas): add on-demand BRouter .rd5 tile download pipeline & auto-retry |
| 2026-12-26 | [a9dbdd2](https://github.com/punkueberfall/BikeTourPlanner/commit/a9dbdd27c0cd965b8ff679258ef72fb188ebe158) | fix(nas): use pathToFileURL for Linux sync entrypoint & non-blocking web depends_on |
| 2026-12-26 | [53db47f](https://github.com/punkueberfall/BikeTourPlanner/commit/53db47f8ff009b75160f80bf7243bc34b637f529) | fix(nas): omit top-level compose name for clean Portainer Total control |
| 2026-12-26 | [9f30556](https://github.com/punkueberfall/BikeTourPlanner/commit/9f305565991273d4189dbd3b895f12cff617850a) | feat(map): highlight searched place/pass with pulsing pin, label & 1-tap waypoint add |
| 2026-12-26 | [48cbd73](https://github.com/punkueberfall/BikeTourPlanner/commit/48cbd73852e765ae27637dda8067588773d0fc42) | feat(map): highlight route climbs & auto-discover pass climb approaches on map |
| 2026-12-26 | [5235156](https://github.com/punkueberfall/BikeTourPlanner/commit/52351565f1498385dbbabd31d444dc1b28e1b795) | feat(passes): check pass/road closures & summit snow (TomTom + OSM + Open-Meteo) |
| 2026-12-26 | [e6a9838](https://github.com/punkueberfall/BikeTourPlanner/commit/e6a9838d9b2676ec1e985f6b32d50e588a0178f2) | docs: sync README, architecture & UI review docs with full v1.2 feature set (#1-#12) |
| 2026-12-26 | [ae0c568](https://github.com/punkueberfall/BikeTourPlanner/commit/ae0c568accd19f3aa1db16b971d2d33f45f8283f) | feat(wind,map): wind-optimized loop discovery, weather analysis & right-click map pan |
| 2026-12-26 | [63d6a2e](https://github.com/punkueberfall/BikeTourPlanner/commit/63d6a2e780d4835b04d563f69dc3540926c930f0) | feat(sync): automatic per-user tour isolation via Cloudflare Access email header |
| 2026-12-26 | [37b57d8](https://github.com/punkueberfall/BikeTourPlanner/commit/37b57d841d068dd910e53769e5b73de7ae95a4bc) | Polish planner sidebar layout, typography, and card grid harmony |
| 2026-12-26 | [968a3fa](https://github.com/punkueberfall/BikeTourPlanner/commit/968a3fac38d7b4eee9977fd711edee473644607d) | feat(profile): show closure & snow info markers directly on the elevation profile (Closes #18) |
| 2026-12-26 | [8cd3566](https://github.com/punkueberfall/BikeTourPlanner/commit/8cd3566740a27f1765be3afdc1e2722122086465) | docs: update README, roadmap, architecture & UI docs for #15-#18 (Closes #19) |
| 2026-12-26 | [96551aa](https://github.com/punkueberfall/BikeTourPlanner/commit/96551aae16eb8049dac8c8cdf540087522864e07) | sec(nas,ops): verify CF Access JWT, harden sync/tiles/CSP & containers (Closes #20, Closes #21) |
| 2026-12-26 | [197c742](https://github.com/punkueberfall/BikeTourPlanner/commit/197c7425a8f352ec756e721b1b573b76567679b2) | feat(ui): fix saved state, toast stack & add wind reverse, tour search/rename & ARIA overlay (Closes #22, Closes #23) |
| 2026-12-26 | [e095115](https://github.com/punkueberfall/BikeTourPlanner/commit/e0951150ab18a55cfdf2eccfc428cb2215af6846) | arch(web,ci): modularize CSS/MapView/Planner, add sync contract & UI tests, harden CI (Closes #24, Closes #25) |
| 2026-12-26 | [be8cca6](https://github.com/punkueberfall/BikeTourPlanner/commit/be8cca67814de3182c6cf805032ae954bc674497) | docs: update README, roadmap, architecture & UI docs for excellence sprints (Closes #26) |
| 2026-12-26 | [2852161](https://github.com/punkueberfall/BikeTourPlanner/commit/28521616b49c7684a279da9ac2938da33bae5e77) | sec(ops): pin Docker base images by SHA-256 & enforce read_only + tmpfs for web/sync (Closes #27) |
| 2026-12-26 | [a1df845](https://github.com/punkueberfall/BikeTourPlanner/commit/a1df8456a27045d09a1e43200cb96897f5c6835b) | arch(ci): add Prettier format check in CI & headless Chrome E2E workflow (Closes #28) |
| 2026-12-26 | [6ecf09a](https://github.com/punkueberfall/BikeTourPlanner/commit/6ecf09a012650441e8306407863a77016677abe4) | feat(planner): drag-and-drop waypoint reordering & drag yellow route line to shape/insert via points (Closes #29) |
| 2026-12-26 | [32d5009](https://github.com/punkueberfall/BikeTourPlanner/commit/32d5009247390229569c64e0754eda9766fc5112) | docs: update README, docs & Wiki for #27-#29 (Closes #30) |
| 2026-12-26 | [c92827b](https://github.com/punkueberfall/BikeTourPlanner/commit/c92827bddc6dd876a0f58f6b6858d8c586f9a836) | chore,feat: read_only routing, Dependabot, Biome CI lint, route hover dot & touch reorder (Closes #31) |
| 2026-12-26 | [6b914a2](https://github.com/punkueberfall/BikeTourPlanner/commit/6b914a2ccbf97827fff8e6ac1cd15764439d0f0d) | chore(ci): remove retired brouter branch trigger |
| 2026-12-26 | [c44a071](https://github.com/punkueberfall/BikeTourPlanner/commit/c44a0710c7697c77c55b55b00507aed3ce56010e) | chore(deps): bump actions/setup-java from 4 to 6 (#32) |
| 2026-12-26 | [b33ddb5](https://github.com/punkueberfall/BikeTourPlanner/commit/b33ddb5c290b0ae0f534d204193f6e0192b309e3) | chore(deps): bump actions/cache from 4 to 6 (#33) |
| 2026-12-26 | [c079c20](https://github.com/punkueberfall/BikeTourPlanner/commit/c079c208c80fc2e7acd7d3d66ae4347456cf6fad) | chore(deps): bump actions/checkout from 4 to 7 (#34) |
| 2026-12-26 | [fbcf40e](https://github.com/punkueberfall/BikeTourPlanner/commit/fbcf40e45c57f5f25784cb4ad5645f6528f8f2b1) | chore(deps): bump alpine from 3.21 to 3.25 in /nas (#39) |
| 2026-12-26 | [3ce8327](https://github.com/punkueberfall/BikeTourPlanner/commit/3ce8327d2daf1f333ff78fcecc8b22e3b72aaf28) | chore(deps): bump nginx from 1.28-alpine to 1.31-alpine in /nas (#36) |
| 2026-12-26 | [375b8c6](https://github.com/punkueberfall/BikeTourPlanner/commit/375b8c62716c07fa787e64b04fdaf82dddeb219e) | chore(deps): bump node from 22-slim to 26-slim in /nas (#38) |
| 2026-12-26 | [4f7340b](https://github.com/punkueberfall/BikeTourPlanner/commit/4f7340b34bd476258092d7ee95bea9d4e1f43af0) | chore(deps): bump eclipse-temurin in /nas (#35) |
| 2026-12-26 | [03b2b88](https://github.com/punkueberfall/BikeTourPlanner/commit/03b2b881f59bdb19402924da6e27e91abf1afc2b) | chore(ci,deps): bump setup-node to v7 (Node 26), group Dependabot PRs & link graphhopper archive tag (Closes #37) |
| 2026-12-26 | [a43a505](https://github.com/punkueberfall/BikeTourPlanner/commit/a43a505cbe93f3da7888d864d1d4682eaabdcefb) | fix(closures): ignore motorway and expressway TomTom incidents irrelevant for cyclists (Closes #40) |
| 2026-12-26 | [95b4f7b](https://github.com/punkueberfall/BikeTourPlanner/commit/95b4f7b4c8cde40f2806c500e5dd64b93c32126d) | fix(ops): install curl in the routing image |
| 2026-12-26 | [389436a](https://github.com/punkueberfall/BikeTourPlanner/commit/389436a7a7f5b8f156a47941119f600f3ba15500) | fix(sync,tours): keep rides and tours when syncing, importing and saving |
| 2026-12-26 | [54c37aa](https://github.com/punkueberfall/BikeTourPlanner/commit/54c37aa350652c1830a90cfbc83d77d358594409) | Merge pull request #60 from punkueberfall/fix/data-safety |
| 2026-12-26 | [0bb21d4](https://github.com/punkueberfall/BikeTourPlanner/commit/0bb21d48c9d4d73c5675487b75e86574f791065c) | fix(e2e): follow the changed buttons in check.mjs and use Java 25 (Closes #54) |
| 2026-12-26 | [559c133](https://github.com/punkueberfall/BikeTourPlanner/commit/559c13357f01cc98e67cca9d6b83629d0a518fb9) | arch(ci): build the Docker images and wait for healthy containers (Closes #55) |
| 2026-12-26 | [9974929](https://github.com/punkueberfall/BikeTourPlanner/commit/997492919068dd5e895b511cbbd5cb9b0c83658d) | test(live): give the way preference searches more time on GitHub |
| 2026-12-26 | [f2193d4](https://github.com/punkueberfall/BikeTourPlanner/commit/f2193d412e6b2d7ecc23bf577b484fc61770c824) | fix(e2e): open the preview server under localhost, where it listens |
| 2026-12-26 | [dda3e7c](https://github.com/punkueberfall/BikeTourPlanner/commit/dda3e7c7eb44a084ea498208c24721fce14de00f) | fix(e2e): allow software WebGL on runners without a GPU |
| 2026-12-26 | [ec6b51d](https://github.com/punkueberfall/BikeTourPlanner/commit/ec6b51d092aa337825f1c4a3bc446bcdbe46aa2e) | Merge pull request #61 from punkueberfall/ci/docker-and-e2e |
| 2026-12-26 | [7cf7fd4](https://github.com/punkueberfall/BikeTourPlanner/commit/7cf7fd4eab1bf3e04c8ccd6ae7a6d1b3a6bb25c5) | fix(closures): say what was not checked, cover long routes, ask Overpass via the NAS |
| 2026-12-26 | [45ab3b0](https://github.com/punkueberfall/BikeTourPlanner/commit/45ab3b049147124d6902f7397ec7fba991ff233a) | fix(closures): keep the boxes of long straight routes below the span limit |
| 2026-12-26 | [33d2e3c](https://github.com/punkueberfall/BikeTourPlanner/commit/33d2e3cf9ed88846f5c7c921255948b704a2de51) | Merge pull request #64 from punkueberfall/fix/closure-warnings |
| 2026-12-26 | [180e357](https://github.com/punkueberfall/BikeTourPlanner/commit/180e357865149614b4b16aea25525b6ff5e0d084) | fix(map,planner): pin buttons, hidden map and running searches |
| 2026-12-26 | [4688dac](https://github.com/punkueberfall/BikeTourPlanner/commit/4688daccd2d00945d79af1d39442e0c6993eee35) | Merge branch 'ci/docker-and-e2e' into fix/map-and-drawing |
| 2026-12-26 | [51632bc](https://github.com/punkueberfall/BikeTourPlanner/commit/51632bcf258c95dd1586985c1ad85c0907a096d0) | chore: remove a stray file |
| 2026-12-26 | [9e305e5](https://github.com/punkueberfall/BikeTourPlanner/commit/9e305e5d87fe0e7c9d5bf53fc22209738b636aac) | Merge branch 'fix/closure-warnings' into fix/map-and-drawing |
| 2026-12-26 | [3905ade](https://github.com/punkueberfall/BikeTourPlanner/commit/3905adef42958090a77f64a0eb4ac139544e00c9) | Merge pull request #65 from punkueberfall/fix/map-and-drawing |
| 2026-12-26 | [dffab92](https://github.com/punkueberfall/BikeTourPlanner/commit/dffab9253c4f7e63ae9105c346e8666f77e82750) | fix(routing,profile): ride dead-end roads to the end, tell why a search failed |
| 2026-12-26 | [cfe6e6c](https://github.com/punkueberfall/BikeTourPlanner/commit/cfe6e6c276fea2ab5ee5f07f1885770fa6480ba5) | Merge branch 'fix/map-and-drawing' into fix/routing-and-profile |
| 2026-12-26 | [d13f45c](https://github.com/punkueberfall/BikeTourPlanner/commit/d13f45c4f541968fde65a8949082822b6e3cfe36) | Merge branch 'fix/map-and-drawing' into fix/routing-and-profile |
| 2026-12-26 | [1023c17](https://github.com/punkueberfall/BikeTourPlanner/commit/1023c17fff114f71d9601d2171bad6ffc039dc21) | Merge pull request #66 from punkueberfall/fix/routing-and-profile |
| 2026-12-26 | [3cddd1b](https://github.com/punkueberfall/BikeTourPlanner/commit/3cddd1b9dd495bda8d54215c284980e3fecd232a) | feat(sync): transfer only changed tours |
| 2026-12-26 | [48334a7](https://github.com/punkueberfall/BikeTourPlanner/commit/48334a7649bba9efe2312b19edac8063b63033f2) | Merge branch 'fix/routing-and-profile' into feat/delta-sync |
| 2026-12-26 | [4a56739](https://github.com/punkueberfall/BikeTourPlanner/commit/4a567391d1be13c305a3333ad25970e24fb43f1b) | fix(sync): sync again when something changed meanwhile, report full storage |
| 2026-12-26 | [792c812](https://github.com/punkueberfall/BikeTourPlanner/commit/792c812e2f519d5c59700fbdc384b19afb154860) | fix(sync): looking at a tour no longer marks it as changed (Closes #69) |
| 2026-12-26 | [50fc534](https://github.com/punkueberfall/BikeTourPlanner/commit/50fc534b984c0084e259439243e09cfc3991e817) | Merge pull request #67 from punkueberfall/feat/delta-sync |
| 2026-12-26 | [6a55156](https://github.com/punkueberfall/BikeTourPlanner/commit/6a551564f249e4b6007ff4474171858f70ec8777) | docs: correct outdated and exaggerated claims (Closes #59) |
| 2026-12-26 | [bf9adf5](https://github.com/punkueberfall/BikeTourPlanner/commit/bf9adf59058b938d08bdf5ddeefc6ab50d1e2437) | Merge branch 'feat/delta-sync' into docs/correct-claims |
| 2026-12-26 | [acc52ac](https://github.com/punkueberfall/BikeTourPlanner/commit/acc52aca9b80d3521f8b157842a1f62dbec3ee26) | Merge branch 'feat/delta-sync' into docs/correct-claims |
| 2026-12-26 | [e0b0cf4](https://github.com/punkueberfall/BikeTourPlanner/commit/e0b0cf481558f457f8d519c91b9abf14b6a2ce44) | Merge branch 'feat/delta-sync' into docs/correct-claims |
| 2026-12-26 | [34e9a1e](https://github.com/punkueberfall/BikeTourPlanner/commit/34e9a1ec31a41c021784e6b8c8fdeb68c2a334f2) | Merge pull request #68 from punkueberfall/docs/correct-claims |
| 2026-12-26 | [a88aaa1](https://github.com/punkueberfall/BikeTourPlanner/commit/a88aaa1e88e5adfaa8dc7d96bff36330d7c2832a) | fix(closures): give Overpass a break after a failure (Closes #70) |
| 2026-12-26 | [820c7eb](https://github.com/punkueberfall/BikeTourPlanner/commit/820c7eb4facdc9ba3c9e0e5d86b2985b9395bd9f) | Merge pull request #71 from punkueberfall/fix/overpass-pause |
| 2026-12-27 | [1dc9e8d](https://github.com/punkueberfall/BikeTourPlanner/commit/1dc9e8d988c7039504071af9b63f2be6c431d6c6) | fix(gpx): keep planned routes out of ride totals (#92) |
| 2026-12-27 | [811612b](https://github.com/punkueberfall/BikeTourPlanner/commit/811612bd7db5215249552aec150f6a8a636716a0) | fix(tiles): allow retries after low disk space or failed directory creation (#93) |
| 2026-12-28 | [7b4804b](https://github.com/punkueberfall/BikeTourPlanner/commit/7b4804be52a58247a0f3303841781b933b5185c2) | #86 · [EX-15][P2] fix(backup): reject malformed strokes before opening a tour (#95) |
| 2026-12-28 | [549d58f](https://github.com/punkueberfall/BikeTourPlanner/commit/549d58f8b5f7d257275d447e961c67dc7f9b05c2) | fix(search): clear previous places as soon as the query changes (#94) |
| 2026-12-28 | [1a55042](https://github.com/punkueberfall/BikeTourPlanner/commit/1a550426949d0be41ba43bfcf9990235d84046dd) | #81 · [EX-11][P2] fix(profile): detect climbs independently of chart resolution (#97) |
| 2026-12-28 | [8b250fb](https://github.com/punkueberfall/BikeTourPlanner/commit/8b250fb8c24475c55b33c834a6d9bc6f16214c53) | fix(tours): preserve ridden routes when geometry or elevation changes (#96) |
| 2026-12-28 | [1d5e58a](https://github.com/punkueberfall/BikeTourPlanner/commit/1d5e58aade242c8a05f66808bfee9f67798abb18) | #84 · [EX-13][P2] feat(privacy): provide controls for automatic external location requests (#98) |
| 2026-12-28 | [9281dd5](https://github.com/punkueberfall/BikeTourPlanner/commit/9281dd5e29cfbb7fe5d8ce694e3484077802308d) | #88 · [EX-17][P2] fix(a11y): keep keyboard focus on the moved waypoint (#99) |
| 2026-12-28 | [6b6f903](https://github.com/punkueberfall/BikeTourPlanner/commit/6b6f90398c286fd081e1f10a1fb0de686a1d450a) | #83 · [EX-12][P2] fix(planner): distinguish preferred ways from strict constraints (#101) |
| 2026-12-28 | [6208e34](https://github.com/punkueberfall/BikeTourPlanner/commit/6208e34e74000e11e5cc346d1a5d08882d39ad7b) | refactor(web): separate app lifecycle and protect tour writes across account changes (#102) |
| 2026-12-28 | [751e655](https://github.com/punkueberfall/BikeTourPlanner/commit/751e655b6e5ad05d9446457127d30f900be8f48f) | fix(nas): validate startup and on-demand tiles through one download path (#100) |
| 2026-12-28 | [a70e71f](https://github.com/punkueberfall/BikeTourPlanner/commit/a70e71f48e921e956458ab83013f703902b8508d) | fix(sync): isolate private plans, viewports and rider data by account (#73) (#103) |
| 2026-12-28 | [f59e10c](https://github.com/punkueberfall/BikeTourPlanner/commit/f59e10c34a783db46a050d419417c9bf7627ee56) | fix: protect tour data, route recovery, access restrictions and GPX boundaries (#104) |
| 2026-12-28 | [bb68190](https://github.com/punkueberfall/BikeTourPlanner/commit/bb681902eff7879616b164a9e64c73c5b85c4176) | docs: explain NAS upgrades, tour backups and routing changes through #104 |
| 2026-12-28 | [16b704f](https://github.com/punkueberfall/BikeTourPlanner/commit/16b704fd04d3d809da059175e6200c2b292ce31d) | fix(map): keep two-finger pan and pinch zoom level on mobile (#105) |
| 2026-12-28 | [074d722](https://github.com/punkueberfall/BikeTourPlanner/commit/074d722fd8bbc7b443cd166a81842c04e4e42214) | feat: add revocable guest links on an isolated NAS listener (#106) |
| 2026-12-30 | [388ee92](https://github.com/punkueberfall/BikeTourPlanner/commit/388ee92dc8755a22679bad81bd5b1bada434b220) | feat(map): snap drawn loops and dragged finishes to the start with a live ring (#107) |
| 2026-12-30 | [eff45c9](https://github.com/punkueberfall/BikeTourPlanner/commit/eff45c9a18fff74fb73abda922505c704cbfd296) | feat(map): close an open loop by tapping on or near the start (#108) |
| 2026-12-30 | [a208c8c](https://github.com/punkueberfall/BikeTourPlanner/commit/a208c8ce5c00cfefaa66f4587cdbbd6106d8c81d) | feat(map): toggle surface and road patterns with a distance legend (#109) |
| 2026-12-30 | [2d1d495](https://github.com/punkueberfall/BikeTourPlanner/commit/2d1d4954b0616ba20cd65df4b12c26375ae734f8) | feat(map): highlight matching route sections from the map and legend (#115) (#116) |

</details>

<details>
<summary>Alle Issues und Pull Requests von #1 bis #116</summary>

| GitHub | Typ | Originaltitel |
| --- | --- | --- |
| [#1](https://github.com/punkueberfall/BikeTourPlanner/issues/1) | Issue | perf(web): memoize suggestion riding-time calculations in Planner.tsx & tighten chunk limit |
| [#2](https://github.com/punkueberfall/BikeTourPlanner/issues/2) | Issue | perf(suggest): bound concurrent BRouter requests & add per-request timeouts and progress |
| [#3](https://github.com/punkueberfall/BikeTourPlanner/issues/3) | Issue | fix(gpx): prevent stack overflow on large GPX tracks & guard empty lat/lon attributes |
| [#4](https://github.com/punkueberfall/BikeTourPlanner/issues/4) | Issue | fix(map): persist last viewport / use geolocation instead of always opening on hardcoded Graz |
| [#5](https://github.com/punkueberfall/BikeTourPlanner/issues/5) | Issue | arch(ops): add NAS nginx security headers & rate limits, /cdn-cgi/ SW bypass & Docker healthchecks |
| [#6](https://github.com/punkueberfall/BikeTourPlanner/issues/6) | Issue | arch(ci): add GitHub Actions CI workflow, lint/format checks & architecture boundary test |
| [#7](https://github.com/punkueberfall/BikeTourPlanner/issues/7) | Issue | arch(web): add React Error Boundary, cap undo/draft persistence overhead & decompose Planner.tsx / styles.css |
| [#8](https://github.com/punkueberfall/BikeTourPlanner/issues/8) | Issue | ui(ergonomics): add touch-action manipulation, 44px touch targets, scroll containment & tactile press feedback |
| [#9](https://github.com/punkueberfall/BikeTourPlanner/issues/9) | Issue | ui(mobile): responsive RouteHero resize handling, bottom-sheet scrim/Escape dismiss & unsaved-state indicator |
| [#10](https://github.com/punkueberfall/BikeTourPlanner/issues/10) | Issue | feat(sync): optional self-hosted NAS tour sync across devices |
| [#11](https://github.com/punkueberfall/BikeTourPlanner/issues/11) | Issue | feat(profile): label major climbs & destination in elevation panorama (OSM passes + Photon reverse geocoding) |
| [#12](https://github.com/punkueberfall/BikeTourPlanner/issues/12) | Issue | feat(passes): check pass/road closures & summit snow (TomTom Incidents + OSM seasonal + Open-Meteo) |
| [#13](https://github.com/punkueberfall/BikeTourPlanner/issues/13) | Issue | feat(nas): on-demand BRouter .rd5 tile download pipeline & Portainer compose fixes |
| [#14](https://github.com/punkueberfall/BikeTourPlanner/issues/14) | Issue | feat(map): highlight searched place/pass, route climbs & auto-discover pass climb approaches |
| [#15](https://github.com/punkueberfall/BikeTourPlanner/issues/15) | Issue | feat(wind,map): wind-optimized loop discovery, weather analysis & right-click map pan |
| [#16](https://github.com/punkueberfall/BikeTourPlanner/issues/16) | Issue | feat(sync): automatic per-user tour isolation via Cloudflare Access email header |
| [#17](https://github.com/punkueberfall/BikeTourPlanner/issues/17) | Issue | ui(planner): refine sidebar layout, typography, 12-col profile grid & dropdown harmony |
| [#18](https://github.com/punkueberfall/BikeTourPlanner/issues/18) | Issue | feat(profile): show closure & snow info markers directly on the elevation profile |
| [#19](https://github.com/punkueberfall/BikeTourPlanner/issues/19) | Issue | docs: update README, docs & GitHub Wiki for #15-#18 |
| [#20](https://github.com/punkueberfall/BikeTourPlanner/issues/20) | Issue | sec(nas): verify Cloudflare Access JWT, harden sync queue, prototype pollution & body limits |
| [#21](https://github.com/punkueberfall/BikeTourPlanner/issues/21) | Issue | sec(ops): add strict CSP, fix nginx header inheritance, validate .rd5 downloads & harden containers |
| [#22](https://github.com/punkueberfall/BikeTourPlanner/issues/22) | Issue | fix(ui): structural saved-state check, non-clobbering toast stack & search cancel button |
| [#23](https://github.com/punkueberfall/BikeTourPlanner/issues/23) | Issue | feat(ui): 1-click wind reverse, tour search/sort/rename, tile-load hint & panorama ARIA fix |
| [#24](https://github.com/punkueberfall/BikeTourPlanner/issues/24) | Issue | arch(web): modularize styles.css, extract MapView/Planner helpers, memoize YearClimb & cap caches |
| [#25](https://github.com/punkueberfall/BikeTourPlanner/issues/25) | Issue | arch(ci): align Node version, add format check, sync contract tests & React UI tests |
| [#26](https://github.com/punkueberfall/BikeTourPlanner/issues/26) | Issue | docs: update README, docs & Wiki for excellence sprints (#20-#25) |
| [#27](https://github.com/punkueberfall/BikeTourPlanner/issues/27) | Issue | sec(ops): pin Docker base images by SHA-256 digest & enforce read_only + tmpfs for web/sync |
| [#28](https://github.com/punkueberfall/BikeTourPlanner/issues/28) | Issue | arch(ci): add Prettier format check in CI & automated headless Chrome E2E workflow |
| [#29](https://github.com/punkueberfall/BikeTourPlanner/issues/29) | Issue | feat(planner): drag-and-drop waypoint reordering & drag yellow route line to insert via points |
| [#30](https://github.com/punkueberfall/BikeTourPlanner/issues/30) | Issue | docs: update README, docs & Wiki for #27-#29 |
| [#31](https://github.com/punkueberfall/BikeTourPlanner/issues/31) | Issue | chore,feat: final 10/10 polish — read_only routing, Dependabot, Biome lint, route hover dot & touch reorder |
| [#32](https://github.com/punkueberfall/BikeTourPlanner/pull/32) | PR | chore(deps): bump actions/setup-java from 4 to 6 |
| [#33](https://github.com/punkueberfall/BikeTourPlanner/pull/33) | PR | chore(deps): bump actions/cache from 4 to 6 |
| [#34](https://github.com/punkueberfall/BikeTourPlanner/pull/34) | PR | chore(deps): bump actions/checkout from 4 to 7 |
| [#35](https://github.com/punkueberfall/BikeTourPlanner/pull/35) | PR | chore(deps): bump eclipse-temurin from 21-jre-jammy to 25-jre-jammy in /nas |
| [#36](https://github.com/punkueberfall/BikeTourPlanner/pull/36) | PR | chore(deps): bump nginx from 1.28-alpine to 1.31-alpine in /nas |
| [#37](https://github.com/punkueberfall/BikeTourPlanner/pull/37) | PR | chore(deps): bump actions/setup-node from 4 to 7 |
| [#38](https://github.com/punkueberfall/BikeTourPlanner/pull/38) | PR | chore(deps): bump node from 22-slim to 26-slim in /nas |
| [#39](https://github.com/punkueberfall/BikeTourPlanner/pull/39) | PR | chore(deps): bump alpine from 3.21 to 3.25 in /nas |
| [#40](https://github.com/punkueberfall/BikeTourPlanner/issues/40) | Issue | fix(closures): ignore motorway and expressway TomTom incidents irrelevant for cyclists |
| [#41](https://github.com/punkueberfall/BikeTourPlanner/issues/41) | Issue | fix(sync): removed rides come back after the next sync |
| [#42](https://github.com/punkueberfall/BikeTourPlanner/issues/42) | Issue | fix(sync): switching the account uploads local tours to the other user |
| [#43](https://github.com/punkueberfall/BikeTourPlanner/issues/43) | Issue | fix(sync): unreadable tours.json is treated as empty and overwritten |
| [#44](https://github.com/punkueberfall/BikeTourPlanner/issues/44) | Issue | fix(sync): sync server runs out of memory with many recorded GPX rides |
| [#45](https://github.com/punkueberfall/BikeTourPlanner/issues/45) | Issue | fix(backup): importing a backup overwrites newer rides |
| [#46](https://github.com/punkueberfall/BikeTourPlanner/issues/46) | Issue | fix(tours): two open tabs overwrite each other's rides |
| [#47](https://github.com/punkueberfall/BikeTourPlanner/issues/47) | Issue | fix(planner): saving while BRouter is down stores a mismatched route |
| [#48](https://github.com/punkueberfall/BikeTourPlanner/issues/48) | Issue | fix(closures): wrong or missing closure warnings |
| [#49](https://github.com/punkueberfall/BikeTourPlanner/issues/49) | Issue | fix(map): pin buttons also draw waypoints |
| [#50](https://github.com/punkueberfall/BikeTourPlanner/issues/50) | Issue | fix(export): export buttons also save the tour |
| [#51](https://github.com/punkueberfall/BikeTourPlanner/issues/51) | Issue | fix(planner): a running search replaces a drawing made meanwhile |
| [#52](https://github.com/punkueberfall/BikeTourPlanner/issues/52) | Issue | fix(map): map jumps after page changes and opened tours appear tiny |
| [#53](https://github.com/punkueberfall/BikeTourPlanner/issues/53) | Issue | fix(routing): drawn out-and-back roads end too early |
| [#54](https://github.com/punkueberfall/BikeTourPlanner/issues/54) | Issue | fix(e2e): check.mjs fails and the E2E workflow has never run |
| [#55](https://github.com/punkueberfall/BikeTourPlanner/issues/55) | Issue | arch(ci): build the Docker images in CI |
| [#56](https://github.com/punkueberfall/BikeTourPlanner/issues/56) | Issue | fix(closures): TomTom bounding box can exceed the API limit |
| [#57](https://github.com/punkueberfall/BikeTourPlanner/issues/57) | Issue | fix(search): show the real reason when no route is found |
| [#58](https://github.com/punkueberfall/BikeTourPlanner/issues/58) | Issue | fix(profile,gpx): missing climbs and invented ascent |
| [#59](https://github.com/punkueberfall/BikeTourPlanner/issues/59) | Issue | docs: correct outdated and exaggerated claims |
| [#60](https://github.com/punkueberfall/BikeTourPlanner/pull/60) | PR | fix(sync,tours): keep rides and tours when syncing, importing and saving |
| [#61](https://github.com/punkueberfall/BikeTourPlanner/pull/61) | PR | arch(ci): build the Docker images and repair the Chrome check |
| [#62](https://github.com/punkueberfall/BikeTourPlanner/issues/62) | Issue | sec(sync): do not trust an unverified Cloudflare Access e-mail by default |
| [#63](https://github.com/punkueberfall/BikeTourPlanner/issues/63) | Issue | fix(sync): a malformed URL stops the sync server |
| [#64](https://github.com/punkueberfall/BikeTourPlanner/pull/64) | PR | fix(closures): reliable closure warnings, safer header default |
| [#65](https://github.com/punkueberfall/BikeTourPlanner/pull/65) | PR | fix(map,planner): pin buttons, hidden map and running searches |
| [#66](https://github.com/punkueberfall/BikeTourPlanner/pull/66) | PR | fix(routing,profile): dead-end roads, search errors, climbs and GPX |
| [#67](https://github.com/punkueberfall/BikeTourPlanner/pull/67) | PR | feat(sync): transfer only changed tours |
| [#68](https://github.com/punkueberfall/BikeTourPlanner/pull/68) | PR | docs: correct outdated and exaggerated claims |
| [#69](https://github.com/punkueberfall/BikeTourPlanner/issues/69) | Issue | fix(sync): opening a tour can undo a change from another device |
| [#70](https://github.com/punkueberfall/BikeTourPlanner/issues/70) | Issue | fix(closures): give Overpass a break after a failure |
| [#71](https://github.com/punkueberfall/BikeTourPlanner/pull/71) | PR | fix(closures): give Overpass a break after a failure |
| [#72](https://github.com/punkueberfall/BikeTourPlanner/issues/72) | Issue | [EX-01][P1] fix(closures): prevent warning reports leaking across routes |
| [#73](https://github.com/punkueberfall/BikeTourPlanner/issues/73) | Issue | [EX-02][P1] fix(sync): isolate drafts, history and rider settings on account switch |
| [#74](https://github.com/punkueberfall/BikeTourPlanner/issues/74) | Issue | [EX-03][P1] fix(routing): preserve mandatory turns on BRouter retries |
| [#75](https://github.com/punkueberfall/BikeTourPlanner/issues/75) | Issue | [EX-04][P1] fix(gpx): respect track and segment boundaries |
| [#76](https://github.com/punkueberfall/BikeTourPlanner/issues/76) | Issue | [EX-05][P1] fix(gpx): keep metadata-only timestamps out of ride statistics |
| [#77](https://github.com/punkueberfall/BikeTourPlanner/issues/77) | Issue | [EX-06][P1] fix(planner): avoid cancelling slow recovery or rerouting another tour |
| [#78](https://github.com/punkueberfall/BikeTourPlanner/issues/78) | Issue | [EX-07][P1] fix(export): prevent exporting stale geometry after edits |
| [#79](https://github.com/punkueberfall/BikeTourPlanner/issues/79) | Issue | [EX-08][P1] fix(sync): align backup and server validation before persistence |
| [#80](https://github.com/punkueberfall/BikeTourPlanner/issues/80) | Issue | [EX-09][P1] fix(sync): keep deletion markers consistent with committed tour changes |
| [#81](https://github.com/punkueberfall/BikeTourPlanner/issues/81) | Issue | [EX-11][P2] fix(profile): detect climbs independently of chart resolution |
| [#82](https://github.com/punkueberfall/BikeTourPlanner/issues/82) | Issue | [EX-10][P1] fix(routing): flag dismount sections and respect pedestrian access |
| [#83](https://github.com/punkueberfall/BikeTourPlanner/issues/83) | Issue | [EX-12][P2] fix(planner): distinguish preferred ways from strict constraints |
| [#84](https://github.com/punkueberfall/BikeTourPlanner/issues/84) | Issue | [EX-13][P2] feat(privacy): provide controls for automatic external location requests |
| [#85](https://github.com/punkueberfall/BikeTourPlanner/issues/85) | Issue | [EX-14][P2] fix(tiles): release in-flight entries after low disk space |
| [#86](https://github.com/punkueberfall/BikeTourPlanner/issues/86) | Issue | [EX-15][P2] fix(backup): reject malformed strokes before opening a tour |
| [#87](https://github.com/punkueberfall/BikeTourPlanner/issues/87) | Issue | [EX-16][P2] fix(search): prevent selecting results from a previous query |
| [#88](https://github.com/punkueberfall/BikeTourPlanner/issues/88) | Issue | [EX-17][P2] fix(a11y): keep keyboard focus on the moved waypoint |
| [#89](https://github.com/punkueberfall/BikeTourPlanner/issues/89) | Issue | [EX-18][P2] refactor(web): separate app orchestration from planner and persistence |
| [#90](https://github.com/punkueberfall/BikeTourPlanner/issues/90) | Issue | [EX-19][P2] fix(tours): compare full route geometry before overwriting ride history |
| [#91](https://github.com/punkueberfall/BikeTourPlanner/issues/91) | Issue | [EX-20][P2] fix(nas): align startup and on-demand tile validation |
| [#92](https://github.com/punkueberfall/BikeTourPlanner/pull/92) | PR | fix(gpx): keep planned routes out of ride totals |
| [#93](https://github.com/punkueberfall/BikeTourPlanner/pull/93) | PR | fix(tiles): allow retries after low disk space or failed directory creation |
| [#94](https://github.com/punkueberfall/BikeTourPlanner/pull/94) | PR | fix(search): clear previous places as soon as the query changes |
| [#95](https://github.com/punkueberfall/BikeTourPlanner/pull/95) | PR | #86 · [EX-15][P2] fix(backup): reject malformed strokes before opening a tour |
| [#96](https://github.com/punkueberfall/BikeTourPlanner/pull/96) | PR | #90 · [EX-19][P2] fix(tours): compare full route geometry before overwriting ride history |
| [#97](https://github.com/punkueberfall/BikeTourPlanner/pull/97) | PR | #81 · [EX-11][P2] fix(profile): detect climbs independently of chart resolution |
| [#98](https://github.com/punkueberfall/BikeTourPlanner/pull/98) | PR | #84 · [EX-13][P2] feat(privacy): provide controls for automatic external location requests |
| [#99](https://github.com/punkueberfall/BikeTourPlanner/pull/99) | PR | #88 · [EX-17][P2] fix(a11y): keep keyboard focus on the moved waypoint |
| [#100](https://github.com/punkueberfall/BikeTourPlanner/pull/100) | PR | fix(nas): validate startup and on-demand tiles through one download path |
| [#101](https://github.com/punkueberfall/BikeTourPlanner/pull/101) | PR | #83 · [EX-12][P2] fix(planner): distinguish preferred ways from strict constraints |
| [#102](https://github.com/punkueberfall/BikeTourPlanner/pull/102) | PR | refactor(web): separate app lifecycle and protect tour writes across account changes |
| [#103](https://github.com/punkueberfall/BikeTourPlanner/pull/103) | PR | fix(sync): isolate drafts, history, viewport and rider settings on account switches |
| [#104](https://github.com/punkueberfall/BikeTourPlanner/pull/104) | PR | fix: protect tour sync, routing recovery, access restrictions and GPX boundaries |
| [#105](https://github.com/punkueberfall/BikeTourPlanner/pull/105) | PR | fix(map): keep two-finger pan and pinch zoom level on mobile |
| [#106](https://github.com/punkueberfall/BikeTourPlanner/pull/106) | PR | feat: add revocable guest links on an isolated NAS listener |
| [#107](https://github.com/punkueberfall/BikeTourPlanner/pull/107) | PR | feat(map): snap a drawn loop or dragged finish to its start |
| [#108](https://github.com/punkueberfall/BikeTourPlanner/pull/108) | PR | feat(map): close an open loop by tapping on or near the start |
| [#109](https://github.com/punkueberfall/BikeTourPlanner/pull/109) | PR | feat(map): toggle surface and road patterns with a distance legend |
| [#110](https://github.com/punkueberfall/BikeTourPlanner/issues/110) | Issue | fix(map): prevent accidental tilt and rotation during two-finger panning |
| [#111](https://github.com/punkueberfall/BikeTourPlanner/issues/111) | Issue | feat(guests): share the planner through revocable invitation links |
| [#112](https://github.com/punkueberfall/BikeTourPlanner/issues/112) | Issue | feat(map): snap a drawn loop or dragged finish to its start |
| [#113](https://github.com/punkueberfall/BikeTourPlanner/issues/113) | Issue | feat(map): close a loop with a tap on or near the start |
| [#114](https://github.com/punkueberfall/BikeTourPlanner/issues/114) | Issue | feat(map): show optional surface and road patterns along the route |
| [#115](https://github.com/punkueberfall/BikeTourPlanner/issues/115) | Issue | feat(map): highlight route sections from the legend or the map |
| [#116](https://github.com/punkueberfall/BikeTourPlanner/pull/116) | PR | feat(map): highlight matching route sections from the map and legend |

</details>
