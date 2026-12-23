# 🏋️ Gym Tracker (`gym-tracker.brehon.fr`)

A dead-simple, offline-first Android Progressive Web App (PWA) for tracking gym weights, muscle-group freshness, physical-therapy timed holds, and chronological workout history—with zero subscriptions, zero backend servers, and 100% local phone state.

---

## ✨ Key Features

- **3-Phase Routine Flow:**
  1. **Warm-up Cardio** (*Elliptical* or *Rowing Machine* — auto-collapses once one warm-up is logged).
  2. **Main Exercises** (auto-sorted by **Muscle Freshness**, placing your most-rested primary muscles at the top and muting muscles hit `< 3` days ago).
  3. **Lower Back & Stretches** (pinned every session regardless of recovery window).
- **Inline Variant Swaps (`⇄ Swap`):** Paired alternatives (e.g., *Forearm Plank ⇄ Dynamic Planks*, *RDL ⇄ Single-Leg KB RDL*, *Supermans ⇄ Bird Dogs*) share a single slot so you never get prompted to do both while preserving separate weight/rep/hold history for each movement.
- **Machine Weight Stack Increments:** Snaps `-` / `+` weight buttons to real dumbbell, kettlebell, or custom-calibrated cable stack plates (`⚙ Calibrate stack`).
- **Offline Posture Diagrams & Cues:** Includes 22 custom dark-mode instructional WebP diagrams + 1-line posture cues cached offline via Service Worker (see [`docs/diagram-prompt.md`](docs/diagram-prompt.md) for the exact prompt & `cwebp` pipeline to generate matching diagrams for future exercises).
- **Wake-Lock Stopwatch + Fumble Override:** Built-in timer for planks, side planks (`L+R`), supermans, and stretches with Screen Wake Lock, target-duration chime + haptic vibration, and `-5s / -1s / +1s / +5s` post-stop adjustments.
- **Zero-Ceremony Workout Log & 1-Tap Save to Drive Backup:** Chronological **`Log`** tab with a 28-day consistency strip, 1-tap Android Share (**Save to Drive**) JSON backup & restore, plus optional **Automatic HTTPS Sync**.

---

## ☁️ Optional Automatic HTTPS Sync

Gym Tracker works 100% offline with zero servers required. If you want automatic background backups of your workout log, custom catalog, and machine settings, open **Backup & Catalog Data → Automatic HTTPS Sync** and point it at any HTTPS endpoint:

- **Self-Hosted (Homelab / Docker):** Zero-dependency Python server with Bearer auth, CORS + Chrome Private Network Access headers, atomic file writes, and Prometheus `/metrics` — see [`examples/sync-server/`](examples/sync-server/README.md).
- **Google Drive (Zero-Hosting):** Paste [`examples/google-apps-script/Code.gs`](examples/google-apps-script/Code.gs) into a personal Google Apps Script Web App.

Sync URLs and tokens are stored strictly in a separate device-local key (`gym_tracker_sync_config_v1`) and are never included in exported workout backups.

---

## 🚀 Zero-Build Local Development

`src/` uses native browser ES Modules—no build step is required during local iteration:

```bash
python3 scripts/dev_server.py --port 3090
```

## 🧪 Automated Tests & Production Bundle

Zero third-party `npm` dependencies (uses Node 24's built-in `node:test` runner):

```bash
npm test
npm run build
```

---

## 📜 License

Licensed under the **GNU Affero General Public License v3.0 or later (`AGPL-3.0-or-later`)** — see [`LICENSE`](LICENSE) for the full text.
