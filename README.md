# holodek

AI text adventure

## Windows desktop

Run `Holodek-Setup-x64.exe` from the project folder, then open **Holodek** from the Start menu. Setup installs for the current Windows user and bundles Electron, Node.js, and the game assets. Configure an OpenAI, xAI, or Groq API key and select a game model to start an adventure.

SID speech and local semantic memory ship with their models and run offline. Use **Utilities → Open Holodek Utilities** in the game, or open **Holodek Game Utilities** from the Start menu. The menu opens the SID Player / WAV Export, Room Portrait Workshop, and Environment Lab in separate windows and includes a SID voice preview. Save a provider API key from the utilities menu for AI generation.

Run `Holodek-Utilities-Setup-x64.exe` to install the workshops by themselves. Open **Holodek Utilities** from the Start menu. A standalone installation keeps its own settings and music archive. See `resources\game\models\NOTICES.txt` for the bundled model licenses.

Press **F11** to toggle full screen in the game or a utility window.

The desktop app keeps its own saves and settings. Saves are under `resources\game\.retort-data\saves` in the installation folder. Windows Settings can uninstall the app, and the saves remain in that folder.

From the project folder, use `powershell -ExecutionPolicy Bypass -File .\tools\update-helpers.ps1 -Windows -Check` to verify the game installer. Use `-Utilities -Check` to verify the standalone workshops. To build both installers with Node.js, Inno Setup, the pinned models in `tools/windows/models.json`, and Visual Studio's x64 C++ runtime build files, run `node tools/windows/build.cjs C:\path\to\ISCC.exe`.
