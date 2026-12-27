# Weather Friends

A minimalistic, mobile-first social weather PWA for close friend groups — designed to run at **$0/month** on **GitHub Pages + Firebase Spark + Open-Meteo**.

## Highlights

- **Minimalistic mobile PWA:** Installable to iOS & Android Home Screens (`standalone` display, safe-area insets, custom app icons, offline app-shell service worker, automatic dark/light theme).
- **Weather-reactive cards:** Each friend's card adapts its sky gradient and glyph to their live weather condition and local day/night, showing current temp, today's high/low, local clock, and relative update time (`2h ago`). Tap any card to expand feels-like temp, sunrise/sunset, and coarse grid coordinates.
- **Privacy-first city-level sync:** Zero background GPS tracking. Foreground geolocation auto-syncs on app open and rounds coordinates to **1 decimal place (~11 km)** on-device *before* reverse geocoding or saving, with a one-tap **check-in sheet** to sync your current city anytime.
- **Single invite code friend groups:** Create a private group or join via a 6-character invite code or `?join=CODE` share link.
- **Smart API efficiency:** Friends in the same rounded ~11 km cell are deduplicated before querying **Open-Meteo** in a single batched request, with instant local-cache hydration on open and automatic refresh on app open / foreground resume.
- **Instant `°F` / `°C` toggle** (defaults to `°F`) and quick sorting (`Warmest`, `Coldest`, `Local time`, `Updated`).

## Local Development

```bash
bun install
bun run dev
```

Without Firebase environment variables configured, Weather Friends automatically launches in **live-weather Preview mode** (using real Open-Meteo forecasts for sample global cities) so you can test the full UI, location check-in, sorting, and unit toggle right away.

## Connect Firebase Spark ($0/month, No Billing Account)

To enable private Google Sign-In friend groups on the free **Firebase Spark** plan:

1. **Create a free Spark project** in the [Firebase Console](https://console.firebase.google.com/?utm_source=antigravity) (keep the default **Spark** plan — do not upgrade to Blaze).
2. **Enable Google Sign-In:**
   - Go to **Authentication → Sign-in method → Google → Enable**.
   - Under **Authentication → Settings → Authorized domains**, add `weather.arizchang.com` (and `localhost` is already allowed for local dev).
3. **Create Cloud Firestore:**
   - Go to **Firestore Database → Create database** (Production mode, pick your nearest region).
   - Paste the contents of [`firestore.rules`](./firestore.rules) into **Firestore → Rules** and click **Publish** (or deploy via `firebase deploy --only firestore:rules` if using Firebase CLI locally).
4. **Register a Web App & add GitHub Pages build variables:**
   - In **Project Settings → Your apps → Add Web App**, copy the `firebaseConfig` values.
   - For local dev, copy `.env.example` to `.env.local` and fill in `VITE_FIREBASE_*`.
   - For the live GitHub Pages deployment, add the same keys under **GitHub Repo → Settings → Secrets and variables → Actions → Variables**:
     - `VITE_FIREBASE_API_KEY`
     - `VITE_FIREBASE_AUTH_DOMAIN`
     - `VITE_FIREBASE_PROJECT_ID`
     - `VITE_FIREBASE_STORAGE_BUCKET`
     - `VITE_FIREBASE_MESSAGING_SENDER_ID`
     - `VITE_FIREBASE_APP_ID`
   - Re-run the **Deploy Weather Friends PWA to GitHub Pages** workflow (or push a commit to `main`).

## Scripts

```bash
bun run dev     # Start local dev server
bun run build   # Typecheck (tsc -b) + production bundle
bun run lint    # Run oxlint across src/
npx eslint firestore.rules
```
