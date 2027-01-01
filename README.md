# Schafkopf-Abrechnung

Smartphone-optimierte Web-App mit Firebase-Anmeldung und gemeinsamer Firestore-Datenhaltung.

## Lokaler Start

```powershell
cd "C:\Users\heine\OneDrive\Dokumente\Schafkopf App"
py -m http.server 8080
```

Danach `http://localhost:8080` im Browser öffnen. Für die Firebase-Anmeldung müssen Authentication, Firestore-Regeln und mindestens ein Mitgliedskonto eingerichtet sein.

## Firebase-Projekt einrichten

1. In der Firebase Console E-Mail/Passwort-Anmeldung aktivieren.
2. Eine Cloud-Firestore-Datenbank in einer europäischen Region anlegen.
3. Unter **Authentication > Users** ein Konto pro Mitspieler hinzufügen. Die App bietet absichtlich keine öffentliche Registrierung.
4. Für jedes Konto in Firestore einen Mitgliedseintrag anlegen:
   - Pfad: `groups/schafkopf/members/{Firebase-UID}`
   - Erstes Konto: Feld `role` (String) = `admin`
   - Weitere Konten: Feld `role` (String) = `member`
5. Firebase CLI installieren und anmelden:

   ```powershell
   npm install -g firebase-tools
   firebase login
   ```

6. Im Projektordner veröffentlichen:

   ```powershell
   firebase deploy --only firestore:rules,hosting
   ```

Die Web-App-Konfiguration liegt in `firebase-config.js`. Diese Firebase-Client-Konfiguration ist öffentlich; die Firestore-Regeln schützen die Daten. Keine Service-Account-Schlüssel in die Web-App eintragen.

Falls noch alte lokale Spiele vorhanden sind, übernimmt ein Admin sie über **„Lokale Daten in Firebase übernehmen“** einmalig. Nach erfolgreichem Import und bei aktiver Firebase-Verbindung speichert die App keine dauerhafte lokale Spielkopie mehr. Der Browser hält nur die gerade benötigten Daten im Arbeitsspeicher; der Service Worker cached ausschließlich App-Dateien.

## Kostenlos über GitHub Pages veröffentlichen

Das Repository muss bei GitHub Free öffentlich sein. Die App-Dateien und Firebase-Client-Konfiguration sind dadurch öffentlich einsehbar; Spielerdaten bleiben durch Firebase Authentication und Firestore-Regeln geschützt.

1. Ein öffentliches GitHub-Repository erstellen und die Projektdateien einschließlich `.github/workflows/deploy-pages.yml` hochladen.
2. Unter **Settings > Pages** als Quelle **GitHub Actions** auswählen.
3. Nach dem ersten erfolgreichen Workflow ist die App unter `https://<github-benutzername>.github.io/<repository-name>/` erreichbar.
4. In Firebase unter **Authentication > Settings > Authorized domains** den Host `<github-benutzername>.github.io` eintragen.

Jeder Push auf `main` veröffentlicht automatisch die neue Version. Firebase CLI und ein laufender PC sind dafür nicht erforderlich.

## Auf dem Smartphone installieren

Jeder Mitspieler öffnet `https://thronseth.github.io/Schafkopf-App/` auf dem eigenen Smartphone und kann die App dann als Kachel zum Startbildschirm hinzufügen:

- **Android (Chrome):** App öffnen, Menü `⋮` wählen und **„App installieren“** oder **„Zum Startbildschirm hinzufügen“** antippen.
- **iPhone (Safari):** App öffnen, auf **Teilen** tippen, **„Zum Home-Bildschirm“** auswählen und **„Hinzufügen“** bestätigen. Die Installation muss über Safari erfolgen.

Anschließend meldet sich jeder Mitspieler mit seinem eigenen Spielrunden-Konto an. Die Spielstände bleiben in Firebase und werden zwischen den Geräten synchronisiert.

## Abrechnung

- Grundwerte: Rufspiel 10 Cent, Solo 50 Cent, Wenz 30 Cent und Ramsch 10 Cent. Sie können für den jeweiligen Spieltag angepasst werden.
- Spielfehler: 50 Cent pro Fehler, getrennt pro Spieler und Spieltag erfasst. Die Fehlerkosten fließen nicht in die Spielwertung ein.
- In der Gesamthistorie werden Spieleinsätze und Fehlerstrafen je Spieler in getrennten Spalten angezeigt.
- Rufspiel: beide Gewinner erhalten den Spielwert, beide Verlierer zahlen ihn.
- Solo und Wenz: der Alleinspieler erhält bzw. zahlt dreimal den Spielwert; jeder Gegner erhält bzw. zahlt einmal.
- Ramsch: der ausgewählte Verlierer zahlt dreimal den Spielwert; die drei anderen Spieler erhalten jeweils einmal.
- Laufende sowie Schneider/Schwarz: jeweils 10 Cent Zusatz pro Anzahl.
- Verdopplungen (Klopfen etc.) verdoppeln den bis dahin errechneten Spielwert pro Anzahl.

## Tests

```powershell
node accounting.test.js
```
