# holodek

AI text adventure

## Windows desktop

Run `Holodek-Setup-x64.exe` from the project folder, then open **Holodek** from the Start menu. Setup installs for the current Windows user and bundles Electron, Node.js, and the game assets. Select an AI model in the game and configure its provider key or local Ollama model to start an adventure.

The desktop app keeps its own saves and settings. Saves are under `resources\game\.retort-data\saves` in the installation folder. Windows Settings can uninstall the app, and the saves remain in that folder.

To verify the published installer, run `powershell -ExecutionPolicy Bypass -File .\tools\update-helpers.ps1 -Windows -Check` from the project folder. To build a new installer with Node.js and Inno Setup installed, run `node tools/windows/build.cjs C:\path\to\ISCC.exe`.
