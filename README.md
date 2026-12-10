# NULL//VOID

A 2D real-time action platformer where SQL is your tactical interface. Early Alpha for Windows.

**Website: https://null-void-game.pages.dev** · **[Download the latest version](https://github.com/POPSTAR-RUINA/NULL-VOID-releases/releases/latest)**

This repository holds the game's builds (on the Releases page) and its website (`site/`, served by Cloudflare Pages).
The browser version lives in `site/play/` and runs at https://null-void-game.pages.dev/play/ (built from the private source
repository with `tools/build-web.ps1`).
The game's source code is not here.

## How to start

1. Download `NULL-VOID-windows-x64.zip` from the latest release and unpack it.
2. Run `NULL-VOID\NULL-VOID.exe`. Keep the `data_NullVoid.Game_windows_x86_64` folder next to it: it holds the
   bundled .NET runtime and the game's code.
3. If Windows SmartScreen warns about an unknown app, choose *More info* → *Run anyway*. The Alpha is not code-signed.

Needs Windows 10 or 11 (64-bit) and a graphics card with OpenGL 3.3. Nothing else to install.

## The website

`site/` is a static page with no build step. Cloudflare Pages settings: framework preset *None*, no build command,
build output directory `site`. Every push to `main` redeploys it to https://null-void-game.pages.dev (project
`null-void-game`).

© 2026 POPSTAR-RUINA. All rights reserved.
