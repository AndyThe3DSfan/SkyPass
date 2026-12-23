# SkyPass

A game based off Frutiger Aero and StreetPass, with Glass Fountain Plaza, glossy Pass Cards, and mini-games.

Play online at https://andythe3dsfan.github.io/SkyPass/ (forwards to the live backend at https://skypass.fly.dev)

## About this copy

This is the built/static version of SkyPass saved from the original Grok Build hosting. The original editable source files were not available, so this repository contains the compiled site (HTML, JS, CSS, icons and audio).

`index.html` forwards visitors to the live online backend (set by `ONLINE_URL` in the redirect script) so Discord sign-in, the Online Plaza, friends, live minigame rooms and cloud saves work. Add `?guest=1` to the GitHub Pages URL to play the static guest copy with local saves instead.

The replacement backend is hosted at https://skypass.fly.dev (source in `skybot/skypass-backend` on this PC; see its README for Discord app setup and hosting). If the backend URL changes, update `ONLINE_URL` in `index.html` and commit.

## Running locally

Open `index.html` in a browser, or serve the folder with any static web server (e.g. `python -m http.server`).
