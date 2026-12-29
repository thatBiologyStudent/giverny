# Third-party software

Giverny ships these libraries. Their license texts are in the folders named here.

| Library | License | Where |
|---|---|---|
| [PDF.js](https://github.com/mozilla/pdf.js) 4.10.38 (Mozilla), with its CMaps and standard fonts | Apache-2.0; the fonts have their own licenses in `standard_fonts` | `public/vendor/pdfjs` |
| [docx-preview](https://github.com/VolodymyrBaydalka/docxjs) (Volodymyr Baydalka) | Apache-2.0 | `public/vendor` |
| [JSZip](https://github.com/Stuk/jszip) 3.10.2 (Stuart Knightley), used here under the MIT license | MIT or GPL-3.0 | `public/vendor`, `server/vendor` |
| [SheetJS Community Edition](https://sheetjs.com) 0.20.3 | Apache-2.0 | `public/vendor` |
| [PptxGenJS](https://github.com/gitbrent/PptxGenJS) 4.0.1 (Brent Ely) | MIT | `server/vendor` |
| [docx](https://github.com/dolanmiu/docx) (Dolan Miu) | MIT | `server/vendor` |
| [pdf-lib](https://github.com/Hopding/pdf-lib) (Andrew Dillon) | MIT | `server/vendor` |
| [node-pty](https://github.com/microsoft/node-pty) 1.1.0 (Christopher Jeffrey, Daniel Imms, Microsoft Corporation), its unchanged run-time files for macOS and Windows | MIT | `server/vendor/node-pty` |
| [node-addon-api](https://github.com/nodejs/node-addon-api) (Node.js API collaborators), compiled into node-pty's binaries | MIT | `server/vendor/node-pty/node-addon-api.LICENSE.md` |
| [xterm.js](https://github.com/xtermjs/xterm.js) 6.0.0 and its fit add-on 0.11.0 (the xterm.js authors, SourceLair Private Company, Christopher Jeffrey) | MIT | `public/vendor/xterm` |

The desktop app is built with [Electron](https://github.com/electron/electron) (MIT), which includes Chromium
and Node.js. Their notices are in `LICENSES.chromium.html` in the installed app's files.

Mistral Vibe is a separate program that you install yourself. It is not part of Giverny.
