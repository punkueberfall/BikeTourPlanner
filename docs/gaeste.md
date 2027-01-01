# Gäste ohne Konto einladen

Ein Link kann von mehreren Personen verwendet und weitergeleitet werden. Jede Person mit dem Link erhält denselben Zugang. Für einzeln widerrufbare Einladungen je Gruppe oder Person einen eigenen Link anlegen.

## Einmalig auf dem NAS

1. Einen **neuen, bisher ungenutzten HTTPS-Hostnamen** für die Gäste wählen, etwa `demo.example.org`. Der private Host bleibt hinter der bisherigen Anmeldung. Die beiden Hosts müssen getrennt bleiben, damit Browserdaten und Service Worker getrennt sind.
2. Im Passwortmanager einen eigenen zufälligen Verwaltungsschlüssel erzeugen und dort aufbewahren. Beispiel für PowerShell 7 auf dem eigenen PC, erzeugt 64 Hexzeichen:

   ```powershell
   [Convert]::ToHexString([System.Security.Cryptography.RandomNumberGenerator]::GetBytes(32))
   ```

3. Im bestehenden Portainer-Stack unter **Environment variables** die folgenden Werte ergänzen. Den Verwaltungsschlüssel weder ins Repository noch in die Einladung schreiben.

   | Variable | Wert |
   | --- | --- |
   | `GUEST_ORIGIN` | `https://demo.example.org` durch den eigenen Gast-Host ersetzen, ohne Pfad, Port oder Schrägstrich am Ende. Mehrere Gast-Hosts lassen sich kommagetrennt angeben (z. B. `https://tour.example.org,https://demo.example.org`); der erste Eintrag wird für neue Einladungslinks verwendet. |
   | `GUEST_ADMIN_KEY` | Eigener Schlüssel mit 32–128 Zeichen aus Buchstaben, Ziffern, `-` oder `_`. Separat vom Sync-Token. |
   | `GUEST_BIND` | Standard `127.0.0.1:8789` für einen Tunnel auf dem Host. Bei einem separaten Tunnel-Container im selben Docker-Netz direkt `http://web:8080` verwenden. Bei einem Tunnel auf einem anderen Gerät die NAS-LAN-IP mit Port 8789 setzen und den Zugriff per Firewall auf den Tunnel beschränken. |
   | `GUEST_FEEDBACK_EMAIL` | Optional. Diese Adresse ist für Gäste sichtbar. Der Feedback-Button öffnet das Mailprogramm. |

4. **Pull and redeploy** ausführen. Die Dienste gemeinsam aktualisieren und die vorhandenen Volumes behalten. Für die Steiermark die Kachel `E15_N45` in `TILES` belassen. Gäste können nur mit bereits installierten Regionen planen.
5. Im Cloudflare Tunnel den **neuen** Gast-Host zum Gastport führen, bei einem Tunnel auf dem NAS-Host etwa zu `http://127.0.0.1:8789`. Den öffentlichen Host-Header beibehalten. Nur auf diesem Gast-Host ist keine Access-Anmeldung nötig. Die private Access-Regel unverändert lassen. Keine Cache-Regel für Sitzungen oder APIs aktivieren.

**Wichtig** — den Gast-Host niemals zum privaten Port 8788, Container-Port 80 oder direkt zum Sync-Dienst führen. Für Gäste ist ausschließlich der Gastport vorgesehen. Beide Verwaltungsvariablen leer lassen, um die Gast-API zu deaktivieren. Bei unvollständiger Konfiguration startet der Sync-Dienst nicht.

## Einen Link weitergeben

1. Im **privaten Planer** das Cloud-Symbol → **Gäste verwalten** öffnen. Alternativ an die private Adresse `/#/gaeste` anhängen. Nur über HTTPS auf die Verwaltung zugreifen.
2. Verwaltungsschlüssel eingeben, optional einen internen Namen setzen und die Laufzeit wählen (1–365 Tage, voreingestellt 30).
3. **Link erstellen → Link kopieren**. Die vollständige URL mit dem Teil ab `#invite=` weitergeben. Der Link wird nur einmal angezeigt. Bei Verlust den alten Link widerrufen und einen neuen erstellen.
4. Zum Test den Link in einem privaten Browserfenster öffnen. Oben steht **Gast**. Eine kurze Strecke planen und die Seite neu laden. Einen zweiten Browser ohne Link direkt auf dem Gast-Host öffnen. Dort muss die Aufforderung zur Einladung erscheinen.
5. Mit **+30 Tage** verlängern oder mit **Widerrufen** für alle Empfänger sperren. Abgelaufene Links können verlängert werden. Widerrufene Links werden entfernt. **Zuletzt geöffnet** bezieht sich auf das Einlösen des Links, nicht auf eine bestimmte Person.

## Was bleibt gespeichert?

- Im Gastbrowser liegen Touren, Entwürfe und Einstellungen lokal. Wer dasselbe Browserprofil auf demselben Gast-Host nutzt, verwendet dieselbe lokale Bibliothek, auch mit einem anderen Link. Für andere Geräte **Touren → Backup** und **GPX oder Backup laden** verwenden.
- Zum Öffnen ist eine Online-Prüfung nötig. Falls eine installierte Web-App die Sitzung nicht übernimmt, den Einladungslink im verwendeten Browser öffnen. Vor Ablauf die Touren sichern.
- Der Server prüft jede neue Routen- und Sperrenanfrage. Ein Widerruf sperrt neue Anfragen sofort. Die sichtbare App prüft die Sitzung zusätzlich bei Rückkehr und einmal pro Minute. Bereits geladene Daten, laufende Berechnungen und Exporte lassen sich nicht zurückholen.
- Die Gast-API kennt keine Touren-, Sync-, Kachelverwaltungs- oder Admin-Endpunkte. Für die Berechnung gehen Wegpunkte an den Server. Siehe auch [externe Datenquellen](../README.md#privacy--datenschutz). Gastlinks sind keine anonyme Netzwerkverbindung.
- Das Volume `tours` enthält auch `guest-links.json` mit Prüfwerten, internen Namen und Zeitangaben für bis zu 200 Links. Eine alte Sicherung kann widerrufene Links reaktivieren. Vor einer Wiederherstellung den Gast-Host deaktivieren und danach die Liste prüfen. Eine Änderung des Verwaltungsschlüssels allein widerruft keine Links.
