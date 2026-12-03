# Offline-Texterkennung

fahrWerk bündelt die folgenden unveränderten Browserdateien, damit die Texterkennung nach Einrichtung des Offline-Modus ohne Netzverbindung funktioniert.

- [Tesseract.js 7.0.0](https://www.npmjs.com/package/tesseract.js/v/7.0.0) liefert die Browserbibliothek und den Worker.
- [Tesseract.js Core 7.0.0](https://www.npmjs.com/package/tesseract.js-core/v/7.0.0) liefert die drei LSTM-WebAssembly-Varianten für unterschiedliche Browser.
- [Tesseract.js-Datenpaket Englisch 1.0.0](https://www.npmjs.com/package/@tesseract.js-data/eng/v/1.0.0) liefert das Modell aus `4.0.0_best_int`.

Die entsprechenden Lizenztexte liegen neben den Dateien und unter `licenses/`. Die eingebundenen C-Bibliotheken entsprechen den in der [Core-Version 7.0.0](https://github.com/naptha/tesseract.js-core/tree/v7.0.0/third_party) referenzierten Ständen.
