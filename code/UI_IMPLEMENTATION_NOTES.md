# UI implementation — 18 December 2026

The shared frontend now provides the same task structure and design foundation for web, Windows/Electron, and Android/Capacitor. Existing backend, signal timing, model, and simulator contracts are preserved. Existing unrelated working-tree changes were retained.

## Implemented

| Area | Result |
| --- | --- |
| Foundation | Offline system typography with Vietnamese support, shared color/spacing/field/card tokens, stronger secondary text, 44–48 px actions, visible focus, reduced motion and forced-color treatments, remembered system/light/dark theme. |
| Navigation | Compact account menu, desktop sidebar, tablet rail, labeled phone navigation with More, monitoring as the default, explicit preferred destination, role-specific destinations, hash routes and browser history, retained workspace DOM/edits/selection/scroll. Devices and administration have separate destinations. |
| Account | Compact phone and centered portrait-tablet sign-in, field errors and password rules, stepped recovery guidance, masked entered email, 60-second resend controls through the existing OTP challenge endpoint, edit identity, persistent account-creation receipt with copy action, filtered single-request recovery review and pending badge. |
| Connection | Session and API health are separate. Neutral account footer, truthful native HTTP/HTTPS labels, first-run/settings connection panel, candidate health test without changing the active native backend/session. |
| Monitoring | First signal visible in the tested 390 px phone viewport; search, mode/favorites filters, remembered favorites and desktop density, larger labeled signals, proposed cycle timeline/current plan, dirty state, inline save errors, preserved drafts on refresh, explicit conflict reload/reapply, contextual history with timing differences and progressive disclosure. Polling timestamps are not live announcements. |
| Cameras | Collapsible searchable source picker, recent cameras, explicit change/retry/reconnect/stop, source/demo overlay in fullscreen, close/stop inside fullscreen, receipt-time distinction and pause/expiry feedback. |
| AI | Readiness steps, collapsible setup, phone preview first, localized file controls and filename/size, preserved library selection, numeric percentage crop alongside dragging, viewport-bounded portrait media with matching overlay aspect ratio, processed-frame timestamp outside the live announcer, explicit resume, experimental video RL behind roadmap disclosure. |
| Simulation | File presence/size summary and naming warning, guided setup that collapses after loading, local/server explanation, grouped advanced settings and per-group reset, engine-restored field markers, map/playback first, optional interaction/expanded mode, pinch/drag logic, existing keyboard and text inspection, responsive camera measurement rows, explicit reset/release dialogs and export outcomes. |
| Devices/fleet | Searchable device workspace and collapsed per-device controls, separate enrollment flows with advanced connection setup, one-time credentials copy/hide, reported freshness, readable queue states and action consequences, searchable checkbox targets with 50-device limit, four-cluster selectors, per-target deployment/rollback outcomes, discoverable server-run list and distinct lifecycle actions. |
| Windows | Localized menus, zoom/reset commands, workspace shortcuts, workspace window title, remembered bounds, native save/cancel result with path and folder action. Candidate health testing uses an isolated session and omits credentials. |
| Android | Capacitor SystemBars CSS inset handling, safe-area-aware layout/navigation/dialogs, keyboard resize, Back closes dialogs/profile/expanded map/navigation before workspace history, saved/cancelled export results. |
| SUMO bench | Shared green/cream identity, system type, readable labels/helpers, larger targets and focus treatments, responsive active-run ordering, explicit explanation of its different PPO export contract. Specialist English terminology is retained. |

## Verification

- Frontend TypeScript/Vite builds and the frontend unit suite, including portrait crop coordinates.
- Desktop request-policy tests, JavaScript syntax checks, and the seven existing account/monitoring use-case flows.
- `Desktop/scripts/design-smoke.cjs`: ordinary browser fetch and the actual Electron bridge against synthetic local fixtures. Checks all six workspaces at 320, 390, 600, 768, 1024, and 1360 CSS px; touch targets, first monitoring signal, draft retention, browser Back, theme, and stale/offline signal handling. Also checks 200%/400% zoom.
- Native design smoke additionally exercises the actual C++ engine with the existing `4_Lanes` map and saved timings: load, step, reset, release, collapsed setup, candidate backend probe, and native export save/cancel. This does not exercise a Python policy.
- Android web bundle builds and Capacitor synchronization. The installed Capacitor inset implementation was inspected to use its existing safe-area/keyboard handling without adding a second competing inset listener.
- Screenshots are generated under `Desktop/release/screenshots/*-design-*.png` (ignored outputs). They contain synthetic data. An occasional Electron offscreen `UnknownVizError` can skip an individual capture; DOM/layout assertions still run.

## Partial and conditional suggestions

- **S05/T06:** Existing workspace states and retries are improved; a universal state/skeleton component and relative-age freshness display remain refinements. Monitoring retains the server receipt timestamp and explicitly removes active colors on connection failure.
- **C05:** Recent cameras are implemented. Thumbnails, camera favorites, and simultaneous playback are not added because no resource budget or product need is established.
- **M01/M04:** File presence, sizes, naming guidance, controller choice, and compatibility help are exposed. The engine remains the authoritative validator for graph/policy/camera contracts; the UI does not invent a second compatibility implementation or pretend that an example scenario ships.
- **M07:** Existing engine metrics, group details, textual inspection, and responsive camera measurements are retained. No aggregate queue/health measure is invented where its meaning would be ambiguous.
- **B02:** Existing map-file preparation and distinct SUMO contracts are explained. External notebooks, Wokwi, and the native map editor retain their own interfaces and need a separate review if promoted into the end-user flow.
- No new iOS, macOS, or Linux client is claimed. No security verification requirement was removed, and no executable video-RL feature is implied.

## Environment limits

- Full Android APK assembly hit a pre-existing Windows Gradle transform-cache directory move failure before Java compilation. The SDK was found outside the tool sandbox. A separate temporary-cache attempt was stopped; no cache or SDK permissions were changed. No emulator or physical device was connected, so rotation, native keyboard/Back, TalkBack, system bars and export dialogs still need on-device validation.
- Full trained-model inference/policy fixture checks require the missing local Python AI environment. The classifier fixture could not create its assets. A local database service was also stopped; an isolated temporary PostgreSQL cluster was used for fixture attempts and then stopped. The original service and database configuration were left unchanged.
- Fresh Firefox/Safari checks, physical Windows display scaling, real screen-reader operation, complete dark-theme contrast auditing, and a usability round with unfamiliar users remain validation work. Responsive assertions are not a substitute for those checks.

Useful commands: `npm --prefix Web/frontend run build`, `npm --prefix Web/frontend test`, `npm --prefix Desktop test`, `npm --prefix Desktop run test:smoke`, `npm --prefix Desktop run test:design`, and `npm --prefix Android run sync`.
