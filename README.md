# SkyPass

A game based off Frutiger Aero and StreetPass, with Glass Fountain Plaza, glossy Pass Cards, and mini-games.

Play online at https://andythe3dsfan.github.io/SkyPass/ (forwards to the live backend at https://skypass.fly.dev)

## About this copy

This is the built/static version of SkyPass saved from the original Grok Build hosting. The original editable source files were not available, so this repository contains the compiled site (HTML, JS, CSS, icons and audio).

`index.html` forwards visitors to the live online backend (set by `ONLINE_URL` in the redirect script) so Discord sign-in, the Online Plaza, friends, live minigame rooms and cloud saves work. Add `?guest=1` to the GitHub Pages URL to play the static guest copy with local saves instead.

The replacement backend is hosted at https://skypass.fly.dev (source in `skybot/skypass-backend` on this PC; see its README for Discord app setup and hosting). If the backend URL changes, update `ONLINE_URL` in `index.html` and commit.

## Features added in the client (`skypass-extras.js` / `.css`)

- **Daily Signal:** daily check-in streak + three daily quests (swap a Pass Card, play a minigame, chat in the Live Plaza) with Play Coin rewards.
- **Pass Card Album & rarity:** rarity based on how many people you've passed plus combined game skill; collected cards and Plaza Players view.
- **Plaza Rankings:** rankings across all 10 minigames plus overall skill, real players only (bots excluded); served by `/api/rankings`.
- **Live Plaza Events (30-min cycle, Live/Online Plaza only):** Party Time (5 min, 2× coins) → 5-min gap → Speed Mode (5 min, faster plaza and shorter minigame timers) → 5-min gap → MLG MODE (5 min, MLG map/effects and looping MLG video) → 5-min gap → repeat. Each event has its own theme and dedicated music (`audio/bgm-event-*.mp3`). Players outside the Live Plaza see the countdown and are told to join the Live Plaza to participate. Event state comes from `/api/events/state` with a deterministic local fallback.

## Running locally

Open `index.html` in a browser, or serve the folder with any static web server (e.g. `python -m http.server`).
