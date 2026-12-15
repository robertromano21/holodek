# Holodek graphics handoff

On a Lenovo with Intel Iris Xe, ANGLE/D3D11 supported WebGL 2 and reported 1,024 fragment uniform vectors, but Holodek's world shader failed to link with an empty driver log. The server and game UI loaded.

WebGL stores its context before linking the world shader. On retry, a context-only check skips initialization even though the program is missing. The WebGPU wrapper still calls the WebGL world draw, so "Presentation path armed" can precede getAttribLocation throwing on a missing program.

Review holodek-graphics-patch.cjs in the repo root. It adds a simpler shader tier (eight world torch lights, reduced shadows), checks program readiness, and exposes ?graphics=compat. Installation, hash rejection, and JS syntax were verified on a copy. Rendering on the Lenovo is unverified. The installer pins three source hashes and assets/index.html now has other edits. Review or port the changes in isolation while preserving the current working tree.

Next verify normal rendering, forced compatibility, fallback after a link failure, and failure of both tiers. Use the affected hardware if available. Share findings before editing shared renderer files to avoid overlapping changes.

PM2 works via pm2.cmd when PowerShell blocks pm2.ps1. The downloaded launch required OPENAI_API_KEY in PM2's environment. Closing the last game tab intentionally stops gameServer. Chrome removed OpenGL from its Windows ANGLE menu. A separate profile using --use-gl=angle --use-angle=gl was proposed as a diagnostic. Its result is unknown.

## Current diff review

Blocking integration issue: index.html loads rendererWebGPU.js after rendererWebGL.js, and the WebGPU wrapper replaces window.webglDungeonRenderer. game.js passes a redraw callback to renderer.init, but the wrapper drops it when calling legacyRenderer.init(container). The WebGL renderer then takes its synchronous link branch and immediately replaces the viewport. The wrapper also does not expose startupState, pendingViewport, or renderFirstFrame. Wire the asynchronous first-frame contract through the wrapper and exercise the normal index.html script order in a regression test.
