# Sakura im Microsoft Store

- Store-ID: 9PJD8PGG8VL2 – https://apps.microsoft.com/detail/9PJD8PGG8VL2
- Paketfamilie: EnergyPlay.SakuraBrowser_bcka1n6kqs4pj
- Das Store-Paket (`Sakura-Store-x.y.z.appx`) baut GitHub bei jeder Version automatisch mit und hängt es an das Release – sobald in `desktop/package.json` unter `build.appx.publisher` der Publisher-Wert (`CN=…`) aus Partner Center steht.
- Die Store-Version aktualisiert sich nicht selbst, das übernimmt der Store. Für ein Update einfach die neue `.appx` als neue Einreichung hochladen.

## Einreichen in Partner Center (partner.microsoft.com → Apps und Spiele → Sakura Browser)

1. **Preise und Verfügbarkeit:** Märkte „Alle“, Preis „Kostenlos“.
2. **Eigenschaften:** Kategorie „Produktivität“ (Unterkategorie keine), Datenschutzrichtlinie: `https://sakura-browser.netlify.app/datenschutz.html`, Website: `https://sakura-browser.netlify.app`, Supportkontakt: `https://github.com/EnergyPlayYT/sakura-browser/issues`.
   Häkchen: „Diese App greift auf das Internet zu“ – keine weiteren Systemanforderungen.
3. **Altersfreigaben:** Fragebogen ausfüllen. Bei der Frage nach uneingeschränktem Internetzugang „Ja“ (Browser) – ergibt meist „ab 12/16“, das ist für Browser normal.
4. **Pakete:** die Datei `Sakura-Store-x.y.z.appx` aus dem neuesten GitHub-Release hochladen.
5. **Store-Einträge:** zuerst **Englisch (Standard)**, dann **Deutsch** – Texte unten einfügen. Bilder (schon in der richtigen Größe, 1366 Pixel breit): englische aus `store/bilder/en/`, deutsche aus `store/bilder/de/`.
6. **Einreichungsoptionen:** Bei „Hinweise für Zertifizierung“ den Text unten einfügen. Dann **An Store übermitteln**.

## Store-Texte (Englisch – Standard)

**Description**

Sakura is a calm, fast browser in the style of Japanese cherry blossoms – free, without ads and without an account.

Ad and tracker blocking, protection against fraud sites and automatic rejection of cookie banners are built in. The password manager stores logins encrypted, suggests strong passwords, warns about data leaks and creates two-factor codes like an authenticator app.

Next to any page you can open the AI sidebar with ChatGPT, Gemini or Mistral – with your own account. Spaces keep your tabs apart for school, gaming or private. With a sync code you sync bookmarks, history, passwords and open tabs end-to-end encrypted with your phone.

For videos and streams: skip YouTube ads and sponsor segments, Twitch emotes from 7TV, BTTV and FFZ, picture-in-picture, clips of the last 30 seconds, volume per tab and watching together with friends.

Also: screenshot tool with blur and highlighter, controller support, reading mode and reading list, notes on web pages, focus mode against distraction, screen time, split screen, vertical tabs, command search with Ctrl+K and 18 themes with a glass interface. Available in 8 languages.

**What's new in this version**

Two-factor codes in the password manager, screenshot tool, browsing with a controller, new welcome screen, 8 languages, the start page now saves power.

**Features (one per line)**

- Ad, tracker and cookie banner blocker
- Password manager with two-factor codes and leak check
- AI sidebar with ChatGPT, Gemini and Mistral
- Encrypted sync with your phone – no account needed
- Screenshot tool: crop, draw, blur
- Browse with an Xbox or PlayStation controller
- Watch videos together with friends
- Focus mode and screen time
- 18 themes with a glass interface, 8 languages

**Short description**

Calm, fast browser with ad blocker, AI sidebar and encrypted sync.

**Search terms**

Browser, ad blocker, privacy, AI, Sakura, Chromium, password manager

## Store-Texte (Deutsch)

**Beschreibung**

Sakura ist ein ruhiger, schneller Browser im japanischen Kirschblüten-Stil – kostenlos, ohne Werbung und ohne Konto.

Werbe- und Trackerblocker, Schutz vor Betrugsseiten und automatisches Ablehnen von Cookie-Bannern sind eingebaut. Der Passwortmanager speichert Zugangsdaten verschlüsselt, schlägt starke Passwörter vor, warnt bei Datenlecks und erzeugt Zwei-Faktor-Codes wie eine Authenticator-App.

Neben jeder Seite öffnest du auf Wunsch die KI-Seitenleiste mit ChatGPT, Gemini oder Mistral – mit deinem eigenen Konto. Arbeitsbereiche trennen deine Tabs für Schule, Gaming oder Privat. Mit dem Sync-Code gleichst du Lesezeichen, Verlauf, Passwörter und offene Tabs Ende-zu-Ende-verschlüsselt mit deinem Handy ab.

Für Videos und Streams: YouTube-Werbung und Sponsor-Abschnitte überspringen, Twitch-Emotes von 7TV, BTTV und FFZ, Bild-in-Bild, Clips der letzten 30 Sekunden, Lautstärke pro Tab und gemeinsam mit Freunden schauen.

Dazu: Bildschirmfoto-Werkzeug mit Unkenntlich-Machen und Marker, Controller-Steuerung, Lesemodus und Leseliste, Notizen an Webseiten, Fokus-Modus gegen Ablenkung, Bildschirmzeit, geteilter Bildschirm, vertikale Tabs, Befehlssuche mit Strg+K und 18 Designs mit Glas-Oberfläche. In 8 Sprachen.

**Was ist neu in dieser Version**

Zwei-Faktor-Codes im Passwortmanager, Bildschirmfoto-Werkzeug, mit dem Controller surfen, neue Begrüßung, 8 Sprachen, die Startseite spart jetzt Strom.

**Funktionen (je eine Zeile)**

- Werbe-, Tracker- und Cookie-Banner-Blocker
- Passwortmanager mit Zwei-Faktor-Codes und Leck-Prüfung
- KI-Seitenleiste mit ChatGPT, Gemini und Mistral
- Verschlüsselter Sync mit dem Handy – ohne Konto
- Bildschirmfoto-Werkzeug: zuschneiden, malen, unkenntlich machen
- Mit Xbox- oder PlayStation-Controller surfen
- Videos gemeinsam mit Freunden schauen
- Fokus-Modus und Bildschirmzeit
- 18 Designs mit Glas-Oberfläche, 8 Sprachen

**Kurzbeschreibung**

Ruhiger, schneller Browser mit Werbeblocker, KI-Seitenleiste und verschlüsseltem Sync.

**Suchbegriffe**

Browser, Werbeblocker, Datenschutz, KI, Sakura, Chromium, Passwortmanager

**Hinweise für Zertifizierung**

Sakura ist ein Webbrowser auf Basis von Chromium (Electron). Die Rendering-Engine wird mit jedem Release aktualisiert; Electron-Sicherheitspatches werden wöchentlich automatisch übernommen. Es ist kein Testkonto nötig. Netzwerkzugriff wird zum Laden von Webseiten benötigt.
