# Radio w grze

Klawisz **V** w grze przełącza stacje z `stations.json` (po ostatniej – radio wyłączone).

Stacja na żywo – publiczny strumień stacji (HTTPS, MP3/AAC; HLS `.m3u8` nie działa w Chrome):

```json
{ "name": "Radio Lublin", "stream": "https://streaming.radio.lublin.pl:8843/128k", "site": "https://radio.lublin.pl/" }
```

Stacja z plików – utwory w tym folderze (tylko muzyka, do której masz prawa, np. CC0):

```json
{ "name": "Moja stacja", "tracks": [{ "file": "moja/utwor1.mp3", "title": "Tytuł", "artist": "Wykonawca" }] }
```

Adresy strumieni można sprawdzić np. w katalogu radio-browser.info.
