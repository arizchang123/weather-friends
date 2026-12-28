# AGENTS.md

Guide for coding agents working on **Weather Friends** — a minimalistic, mobile-first social weather PWA for close friend groups.

## Project Summary & Core Constraints

- **Product goal:** Let a small circle of friends see each other's live local weather, temperature, and local time using a single shared invite code.
- **Strict $0/month architecture:**
  - **Hosting:** Static SPA on **GitHub Pages** (`https://weather.arizchang.com/` via `public/CNAME` and `.github/workflows/deploy.yml`). Do not introduce servers, paid GCP resources, or Firebase Blaze-only features (e.g. Cloud Functions).
  - **Backend:** **Firebase Spark** (free tier) using Google Sign-In and Cloud Firestore.
  - **Feedback delivery (free tier):** Cloudflare Worker (`workers/feedback/`, hosted at `https://weather-feedback.arizchang.com/feedback`) on Workers Free + Cloudflare Email Sending to a verified owner address, protected by Firebase ID token RS256 verification and per-user rate limiting.
  - **External APIs (free, keyless, client-side):** Open-Meteo Forecast API, BigDataCloud client reverse geocoding, and OpenStreetMap Nominatim (fallback).
- **Privacy-first location:** Never add background GPS tracking. Foreground coordinates must be rounded on-device to **1 decimal place (`0.1°`, ~11 km grid)** via `roundCoord()` *before* reverse geocoding or writing to Firestore.
- **Stack:** React 19, TypeScript (`tsc -b`), Vite 8, Bun (package manager & test runner), `firebase` Web SDK v13, `lucide-react`, and plain CSS (`src/index.css` — no CSS framework).

## Project Directory Structure

```text
weather-friends/
├── .github/
│   └── workflows/
│       └── deploy.yml              # GitHub Actions: Bun build -> GitHub Pages deploy on push to main
├── public/
│   ├── CNAME                       # Custom domain for GitHub Pages (weather.arizchang.com)
│   ├── favicon.svg                 # App favicon
│   ├── manifest.webmanifest        # PWA manifest (standalone, portrait-primary, icons)
│   ├── sw.js                       # Production app-shell service worker (same-origin only)
│   └── icons/                      # PWA & iOS Home Screen PNG icons (180/192/512/maskable)
├── src/
│   ├── main.tsx                    # React entry point + production service worker registration
│   ├── App.tsx                     # Root state orchestrator: auth, Firestore sync, weather/geo auto-sync, board UI
│   ├── types.ts                    # Shared TypeScript interfaces and union types
│   ├── index.css                   # All styling: design tokens, dark/light themes, weather gradients, sheets, safe areas
│   ├── components/
│   │   ├── BottomSheet.tsx         # Accessible reusable modal sheet (backdrop click + Escape key close)
│   │   ├── FriendCard.tsx          # Weather-reactive friend card with expandable details drawer
│   │   ├── GroupsDrawer.tsx        # Minimalist header-switcher drawer: group list (max 5), scoped create/join group views
│   │   ├── GroupSheet.tsx          # Active group invite code display/share, solo sample toggle, leave group
│   │   ├── SettingsSheet.tsx       # Minimal settings sheet with temperature unit toggle, inline feedback form, and sign-out action
│   │   ├── SignInPrompt.tsx        # Landing Google Sign-In gate when Firebase is configured (+ preview escape hatch)
│   │   └── WeatherGlyph.tsx        # Maps WeatherIconKey to lucide-react weather icons
│   └── lib/
│       ├── firebase.ts             # Conditional Firebase Spark init, Google popup auth, structured Firestore error wrapper
│       ├── feedback.ts             # Authenticated client for submitting Settings feedback to the Cloudflare Worker
│       ├── groupStore.ts           # Firestore CRUD, atomic writeBatch group mutations (max 5 groups), realtime listeners, invite helpers
│       ├── weather.ts              # Deduplicated batched Open-Meteo client, 20-min localStorage cache, WMO code mapping
│       ├── geo.ts                  # 0.1° rounding, cell keys, BigDataCloud/Nominatim reverse geocode, foreground GPS lookup
│       ├── time.ts                 # Friend local clock, sunrise/sunset, and relative-time formatting
│       └── demoData.ts             # Sample friend groups/members for Preview mode
├── workers/
│   └── feedback/
│       ├── wrangler.jsonc          # Cloudflare Worker config (SQLite DO, IP ratelimits, send_email, custom domain, observability)
│       └── src/
│           ├── worker.js           # Workers entrypoint exporting FeedbackRateLimiter SQLite Durable Object & fetch handler
│           ├── index.js            # Request handler: RS256 Firebase ID token verification, JWKS cooldown, atomic quotas, email builder
│           └── rateLimiterCore.js  # Pure SQLite quota logic & in-memory test double (60s cooldown, 5/day user, 50/day global)
├── tests/
│   ├── feedbackClient.test.ts      # Bun unit tests for feedback endpoint resolution
│   ├── feedbackWorker.test.ts      # Bun unit tests for Worker CORS, RS256 JWT, JWKS cooldown, atomic rate limits, and headers
│   ├── groupSync.test.ts           # Bun unit tests for server-confirmed multi-group sync, photoURL allowlist, and invite tombstones
│   └── securityHeaders.test.ts     # Bun unit tests for no-referrer meta tag and production CSP directives
├── .env.example                    # Template for optional VITE_FIREBASE_* and VITE_FEEDBACK_ENDPOINT variables
├── .oxlintrc.json                  # Oxlint config (react, typescript, oxc plugins)
├── bun.lock                        # Bun lockfile (used with --frozen-lockfile in CI)
├── eslint.config.js                # ESLint config strictly for linting firestore.rules
├── firebase-blueprint.json         # Declarative schema specification of all Firestore entities & paths
├── firebase.json                   # Firestore rules/indexes config (hosting block is unused; production uses GitHub Pages)
├── firestore.indexes.json          # Composite Firestore indexes (currently empty)
├── firestore.rules                 # Audited Firestore security rules enforcing membership, schemas, 5-group cap, and server timestamps
├── index.html                      # HTML shell with iOS/Android PWA meta tags, no-referrer, safe-area viewport, Inter font
├── package.json                    # Scripts and dependencies
├── tsconfig.json                   # TypeScript project references root
├── tsconfig.app.json               # Strict app compiler config (verbatimModuleSyntax, erasableSyntaxOnly)
├── tsconfig.node.json              # Node/Vite config TypeScript settings
└── vite.config.ts                  # Vite config with configurable VITE_BASE_PATH (defaults to '/') and build-time CSP injection
```

## Architecture

### 1. Application Modes & State Orchestration (`src/App.tsx`)

There is no client-side router or global state library; `src/App.tsx` owns session, group, weather, and sheet state and renders one of five top-level views:

1. **Session loading (`isSessionLoading`):** Waiting for `onAuthStateChanged`, `ensureUserProfile()`, or initial active group snapshot.
2. **Sign-in gate (`showSignInGate`):** Shown when `isFirebaseConfigured` is true and the user is signed out (unless `previewOverride` is enabled). Preserves `?join=CODE` / `?code=CODE` URL parameters.
3. **Group sync error (`showGroupErrorCard`):** Shown if active group listeners fail after automatic backoff retries (`[400ms, 1200ms]`), offering retry or switching groups.
4. **Group onboarding (`showJoinPromptCard`):** Signed-in user with no groups (`groupIds.length === 0`); opens `GroupsDrawer` to join via invite code or create a group.
5. **Weather board (`showBoard`):** Main sorted grid of `FriendCard`s, header group switcher trigger (`GroupsDrawer`), invite sheet (`GroupSheet`), and settings sheet.

**Dual runtime modes:**
- **Preview mode (`isPreviewMode`):** Active automatically when `VITE_FIREBASE_*` vars are unset, or via `"Explore live preview"` from `SignInPrompt`. Uses `DEMO_GROUPS` (`Weekend Crew` + `Family`) with real live Open-Meteo weather; edits to `"You"` sync across preview groups and persist in `localStorage`.
- **Live mode (`isLiveSignedIn`):** Uses Google Sign-In (`signInWithPopup`) and live Firestore listeners. Subscribes to group metadata for up to 5 joined groups (`MAX_GROUPS_PER_USER = 5`) and attaches a single `members` listener strictly to the active group; switching groups updates `localStorage` with 0 Firestore writes. If a live group has `<= 1` member, `GroupSheet` offers a `"Preview with sample friends"` toggle (`showSampleWithLive`).

**Client storage keys:**
- `localStorage`: `weather_friends_cache_v1` (weather snapshots), `weather_friends_unit_v1` (`'F'` default or `'C'`), `weather_friends_sort_v1` (`warmest` | `coldest`), `weather_friends_active_group_v1` (last selected active group ID), `weather_friends_demo_self_v1` (preview self edits).
- `sessionStorage`: `weather_friends_sync_dismissed_v1` (dismissed location prompt banner).

### 2. Firestore Data Model & Security Rules

Defined in `firebase-blueprint.json`, enforced in `firestore.rules`, and accessed exclusively through `src/lib/groupStore.ts`:

| Path | Access | Purpose |
| :--- | :--- | :--- |
| `/users/{uid}` | Owner only (`list` denied) | Private user profile (`displayName`, `avatarEmoji`, optional `https://lh<N>.googleusercontent.com/...` `photoURL`, `groupIds` array capped at 5 unique IDs, fallback `groupId`, `tempUnit`, `updatedAt`). |
| `/invites/{code}` | `get` by signed-in user for active/absent codes (plus creator after `deletedAt`); `list`/`delete` denied; `update` by active group owner strictly for one-way `deletedAt` tombstone atomically with group deletion | Single-document lookup mapping a 6–8 char uppercase code to `groupId` + `groupName` without allowing group enumeration or deleted-code squatting. |
| `/groups/{groupId}` | Active group members (`get`), or tracked former members after `deletedAt` (`get`); active owner (`update` `name` or one-way `deletedAt` tombstone); `list`/`delete` denied | Group metadata (`name`, immutable `inviteCode`, `createdBy`, `createdAt`, optional immutable `deletedAt`). Client `delete` remains denied to prevent orphaned-subcollection hijacking; owner deletion atomically tombstones `/invites/{code}`, deletes the owner member doc, sets `deletedAt`, and updates the owner's `/users/{uid}`, then hard-deletes remaining `/members/*` docs while online/returning members automatically self-prune stale slots. |
| `/groups/{groupId}/members/{memberUid}` | Active group members (`get`/`list`); self (`create`/`update` on active group); self with atomic `/users/{uid}` cleanup (non-owners, or owner atomically with group `deletedAt` tombstone) or group creator for other members after `deletedAt` tombstone (`delete`) | Member profile & coarse city location (`city`, `country`, `lat`, `lon`, `locationSource`, immutable `uid`/`role`/`inviteCode`/`joinedAt`, `updatedAt`). |

**Atomic mutations & server-confirmation invariant (critical):**
- `createFriendGroup`, `joinFriendGroupByCode`, `leaveFriendGroup`, `deleteFriendGroup`, and `pruneDeletedGroups` use atomic `writeBatch` commits. `firestore.rules` validates cross-document consistency using `existsAfter()` / `getAfter()`, enforces the 5-group cap on both `/users/{uid}` and `/groups/{groupId}/members/{memberUid}`, requires `!existsAfter()` membership cleanup whenever group IDs are removed on `/users/{uid}` update/delete, requires atomic invite tombstone + owner-member + profile cleanup when tombstoning `/groups/{groupId}` with `deletedAt`, and enforces `updatedAt == request.time` (and `createdAt` / `joinedAt` / `deletedAt == request.time`).
- Firestore fires local optimistic snapshots (`metadata.hasPendingWrites: true`) on `users/{uid}` *before* the server finishes committing `groups/{groupId}/members/{uid}`. Subscribing to a newly added group during that window triggers `PERMISSION_DENIED` and permanently kills the listener.
- **How this is prevented:** `subscribeToUserProfile()` uses `{ includeMetadataChanges: true }`. `App.tsx` gates group/member subscriptions on `confirmedGroupIds`, detaches leaving/deleting-group listeners before committing deletes, sets `pendingGroupMutationRef` while a batch is in flight, and passes profile updates through `resolveConfirmedGroupIds()` (tested in `tests/groupSync.test.ts`). Preserve this flow whenever modifying group membership logic.

### 3. Weather Fetching, Deduplication & Caching (`src/lib/weather.ts`)

- `App.tsx` computes a sorted, deduplicated `cellSignature` of `cellKeyFor(lat, lon)` strings (e.g., `"37.8,-122.4"`) across all displayed members with a set city.
- `fetchBatchedWeather()` deduplicates friends in the same ~11 km cell, serves entries younger than `WEATHER_CACHE_TTL_MS` (**20 minutes**) from memory/`localStorage` unless `forceRefresh` is true, and fetches missing/stale cells from `https://api.open-meteo.com/v1/forecast` in chunks of up to 40 cells.
- All snapshots are stored in **Celsius** and converted on render via `convertTemp(tempC, unit)`. Entries older than `6 hours` are pruned on hydrate/persist. If a fetch fails offline or due to rate limits, stale cached entries are returned (`usedStaleFallback: true`).
- `describeWeatherCode(code, isDay)` maps WMO codes + day/night flag to a display label, CSS `WeatherTheme` (`data-theme` on `.friend-card`), and `WeatherIconKey`.

### 4. Automatic Open/Resume Sync & Geolocation (`src/App.tsx`, `src/lib/geo.ts`)

There is intentionally **no manual refresh button**. Sync is driven by `openSyncEpoch`:

- **Triggers:** Initial mount, `visibilitychange` (`visible`) and `pageshow` (`persisted` bfcache restore) with a **60-second cooldown** (`RESUME_SYNC_COOLDOWN_MS`), browser `online` events (bypasses cooldown), and a 30-second interval that keeps friend clocks current and refreshes weather if left open past the 20-minute cache TTL.
- **Weather sync:** Each new `openSyncEpoch` forces a fresh batched Open-Meteo fetch for all active cells; adding/moving a single friend fetches only uncached/stale cells.
- **Foreground location auto-sync:** Runs once per `openSyncEpoch` when on the board (in Preview mode only after opting into GPS) and geolocation permission is not denied.
  - `requestForegroundCity()` calls `navigator.geolocation.getCurrentPosition` (`enableHighAccuracy: false`, 10s timeout, 3-min `maximumAge`).
  - `reverseGeocodeCoarse()` rounds coordinates to `0.1°` *first*, then queries BigDataCloud → Nominatim fallback → formatted coarse coordinates fallback.
  - Writes to Firestore only if location/source changed or `updatedAtMs` is at least **10 minutes** old (`SAME_CITY_TOUCH_MS`).

### 5. PWA, Styling & Offline Behavior

- **Service worker (`public/sw.js`):** Registered only in production (`import.meta.env.PROD` in `src/main.tsx`). Intercepts **same-origin GET requests only** (never Firebase, Open-Meteo, BigDataCloud, or Nominatim): network-first with `./index.html` fallback for navigations, stale-while-revalidate for static assets.
- **Styling (`src/index.css`):** Mobile-first layout (`max-width: 860px`), iOS `safe-area-inset-*` handling, automatic dark/light theme via `@media (prefers-color-scheme: light)`, and sky-gradient card themes keyed by `data-theme`.

## Development & Verification Commands

```bash
bun install                     # Install dependencies (CI uses bun install --frozen-lockfile)
bun run dev                     # Start Vite dev server (localhost; Firebase pre-authorizes localhost, not 127.0.0.1)
bun run build                   # Run tsc -b typecheck + Vite production bundle to dist/
bun run lint                    # Run oxlint across src/
bun test                        # Run Bun unit tests in tests/
npx eslint firestore.rules      # Lint Firestore security rules via @firebase/eslint-plugin-security-rules
```

## Configuration & Deployment

- **Local Firebase config:** Copy `.env.example` to `.env.local` and set `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_STORAGE_BUCKET`, `VITE_FIREBASE_MESSAGING_SENDER_ID`, `VITE_FIREBASE_APP_ID` (and optional `VITE_FIREBASE_DATABASE_ID`). Leaving them empty runs Preview mode.
- **Production deployment:** Pushing to `main` runs `.github/workflows/deploy.yml`, which injects `VITE_FIREBASE_*` from GitHub Actions Repository Variables, builds `dist/` with `VITE_BASE_PATH=/`, and publishes to GitHub Pages (`weather.arizchang.com`).
- **Firestore rules deployment:** `firestore.rules` is **not** deployed by GitHub Actions. Any rule changes must be linted (`npx eslint firestore.rules`), security-audited, and published to the Firebase project separately.

## Conventions & Guardrails

- **Schema sync:** Keep `firebase-blueprint.json`, `firestore.rules`, `src/types.ts`, and `src/lib/groupStore.ts` aligned whenever changing Firestore fields or validation limits.
- **TypeScript strictness:** `tsconfig.app.json` enables `verbatimModuleSyntax`, `erasableSyntaxOnly`, `noUnusedLocals`, and `noUnusedParameters` — use `import type` for type-only imports and avoid non-erasable TS constructs (like `enum` or parameter properties).
- **Auth popup resilience:** Keep the `127.0.0.1` → `localhost` redirect and standalone-browser fallback (`getStandaloneUrl()`, `isEmbeddedIframe()`) in `src/lib/firebase.ts` so sign-in works across local dev and embedded views.
- **Service worker hygiene:** Never cache cross-origin API calls in `public/sw.js`; bump `CACHE_NAME` if changing app-shell caching strategy.
- **Commits:** Prefer focused, atomic commits per feature using conventional prefixes (`feat:`, `fix:`, `chore:`, `docs:`).
