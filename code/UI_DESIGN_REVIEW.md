# Smart Traffic — UI/UX review and change backlog

Reviewed: 18 December 2026. Scope: the shared web interface, Windows/Electron app, and Android/Capacitor app, including phone and tablet layouts.

## 1. Does the current design make sense?

**The feature grouping makes sense for a technical prototype, but the interface needs a clearer hierarchy before it will feel like a polished product.** Monitoring, cameras, video classification, map simulation, and device management are useful capabilities. Today, account administration and setup instructions compete with the information people came to see.

The biggest improvement is to put the user's current task first. On a phone, an intersection, camera image, or running simulation should appear promptly; it should not sit below a large account card, a wrapped navigation row, and several paragraphs of explanation.

Keep the forest-green identity, warm background, restrained borders, rounded cards, and explicit demo labels. Improve readability, navigation, task flow, and state feedback before adding decorative effects.

### What already works

- The green/cream palette is coherent and appropriate for the traffic theme.
- Authentication fields have visible labels, password visibility controls, and autocomplete attributes.
- Signal states include text alongside color; retain this redundancy.
- Camera screens distinguish demo images, periodic snapshots, and MJPEG streams.
- Traffic polling preserves unsaved configuration forms and clears stale signal colors after errors.
- AI has a clear preview/result area and distinguishes its unfinished reinforcement-learning tab.
- Map simulation already has zoom buttons, keyboard navigation, and a text object inspector. Build on these instead of replacing them.
- Camera and AI work pause when their screen/app is left; provide clearer explanations when the user returns.

### Review evidence and limits

| Evidence | What was checked | Confidence / limitation |
| --- | --- | --- |
| Current source | Shared markup, CSS, authentication/recovery, connection setup, traffic, cameras, AI, map simulation, fleet deployment, ESP32 management, Electron window/menu, Android configuration/activity | Current working tree, including existing uncommitted changes |
| Fresh browser inspection | Login at the default desktop viewport, 390 × 844 phone viewport, and 768 × 1024 tablet viewport; recovery at 390 px and DOM measurements at 320 px | Current frontend served locally. Backend was not running, so the desktop/phone login showed the connection-error state; no authenticated backend workflows were exercised |
| Existing desktop/browser captures | `desktop.png`, `mobile-layout.png`, `desktop-simulation.png` dated 17 December; AI/server-library and mobile-camera captures dated 1 December | Visual evidence from previous test runs; not a fresh verification of every current authenticated screen |
| Existing Android captures | `android-dashboard.png`, `android-ai-device-screen.png`, `android-simulation.png` dated 1 December | Actual saved Android test images. They predate recent fleet/device changes and were compared with current source |
| Secondary tool | Source of [SUMO test bench](Train/traffic_training/ui/index.html) | Source review only; not a fresh visual/runtime review |

Desktop/browser captures are under `Desktop/release/screenshots/`; Android captures are under `Android/android/app/build/outputs/`. These are ignored build outputs and may not exist in another checkout. They contain synthetic fixture content; the traffic names/results are not evidence of real deployment quality.

No native iOS, macOS, or Linux client was validated. Mobile Safari, other browser engines, Android rotation/keyboard/TalkBack, and Windows display scaling remain validation work. Recommendations for these surfaces are targets, not verified defects. The separate native submodule map editor, notebooks, and Wokwi editor are outside the shared application's screen audit.

## 2. Priority and implementation order

**P0:** core usability or misleading information; resolve in the first redesign pass. **P1:** workflow and platform improvements for the next pass. **P2:** additional polish after the core experience works.

Implementation pass: 18 December 2026. Checked items have an implementation in the shared frontend or native host. This is not a claim of accessibility conformance or completed physical-device validation. See [implementation and verification notes](UI_IMPLEMENTATION_NOTES.md) for coverage, partial items, and host limitations.

| Order | Changes | Why they come first | Main files |
| --- | --- | --- | --- |
| 1 | V01–V03: readable type, contrast, touch targets | Small, faint text and tiny secondary actions affect every workflow | `style.css`, `ai-demo.css`, `simulation.css` |
| 2 | N01–N04: compact shell, task navigation, sensible landing screen, routes | The current phone-sized dashboard shows no intersection in its first viewport | `main.ts`, shared CSS |
| 3 | S01–S02: truthful status and connection labels | Signing in, server health, demo state, and encrypted transport mean different things | `main.ts`, `connection.ts`, workspace modules |
| 4 | A01–A04: compact login and easier recovery | Mobile/tablet space and recovery guidance need improvement | `main.ts`, `recovery.ts`, `style.css` |
| 5 | T01–T04 and C01–C03: monitoring and camera hierarchy | The useful data should be easier to find and scan | `traffic.ts`, `cameras.ts`, shared CSS |
| 6 | I01–I05 and M01–M04: guided AI/simulation setup | Complex tools currently present too much setup before useful output | `ai-demo.ts`, `simulation.ts`, their CSS |
| 7 | D01–D05: device and fleet clarity | Current controls need clearer grouping, selection, and lifecycle feedback | `embedded.ts`, `simulation-fleet.ts` |
| 8 | Platform checklist and remaining P1/P2 items | Verify the design in each host, then add themes and personalization | Android, Desktop, shared frontend |

## 3. Visual foundation

Sources: [shared styles](Web/frontend/src/style.css), [AI styles](Web/frontend/src/ai-demo.css), [simulation styles](Web/frontend/src/simulation.css), [HTML entry](Web/frontend/index.html).

- [x] **V01 · P0 — Increase essential text sizes.** Login labels are 11 px; options and password reveal are 10 px; decorative/footer text reaches 8–9 px. Use 16 px body text on phones, 14–16 px for dense desktop content, and 14 px for field labels/helper text. Use `rem` and comfortable line height, and test Vietnamese diacritics. Keep tiny uppercase lettering out of actionable information.
- [x] **V02 · P0 — Replace low-contrast text colors.** Adjust secondary text, field placeholders, timestamps, and footer copy against their actual surfaces. Preserve the strong primary button contrast. Meet 4.5:1 for ordinary text and 3:1 for qualifying large text; verify interactive borders and focus treatments separately. These text thresholds come from [WCAG contrast guidance](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html).
- [x] **V03 · P0 — Enlarge all interactive hit areas.** Include password reveal, recovery/back links, checkboxes, disclosure summaries, map zoom buttons, pagination, and secondary actions. Aim for 44–48 CSS px on touch web layouts and 48 dp in native Android areas. The recovery back button measured approximately 121 × 14 CSS px at 320 px width. Native-only CSS fixes currently leave mobile web with smaller actions. WCAG's AA minimum is 24 × 24 CSS px with exceptions, while larger product targets improve usability; see [WCAG target size](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html) and [Android touch targets](https://support.google.com/accessibility/android/answer/7101858?hl=en).
- [x] **V04 · P1 — Make typography consistent across hosts.** `Be Vietnam Pro` is declared but no font import or `@font-face` was found in the shared frontend. Bundle a licensed Vietnamese-capable font locally or intentionally use a system stack. Test offline loading in Electron and Android; the selected font should not depend on an external network request.
- [x] **V05 · P1 — Introduce shared design tokens.** Define colors, spacing, type, radii, borders, focus rings, and button variants once. AI defines its own border variable, while other sections repeat literals. Use the same field, card, toolbar, notice, and status styles across workspaces.
- [x] **V06 · P1 — Establish an action hierarchy.** Give each task one visually dominant next action. Move logout/password/account actions into a profile menu; use secondary styling for refresh, export, and cancel. Reserve destructive styling for actions that stop/release/reconfigure something. Stop giving every account action the same solid-green weight.
- [x] **V07 · P1 — Simplify iconography and spacing.** Use one SVG icon set with consistent stroke and size, paired with text for unfamiliar actions. Replace the repeated `↗` on internal actions with an appropriate icon or no icon. Use a shared spacing scale so the header is compact while cards still have breathing room.
- [x] **V08 · P2 — Add an optional dark theme.** Validate chart, canvas, modal, disabled, focus, and semantic colors in both themes. Keep camera/video imagery unchanged. Make the theme a user preference and respect the system preference on first use.

### Measured contrast examples

These ratios were calculated from source color pairs using relative luminance. They identify specific text combinations to change, not a complete accessibility conformance assessment.

| Existing text color / background | Approximate contrast | Action |
| --- | --- | --- |
| Subtitle `#7c8780` / `#f9faf6` | 3.56:1 | Darken ordinary subtitle text |
| Section tag `#738877` / `#f9faf6` | 3.63:1 | Darken useful small text; reduce excessive tracking |
| Footer `#96a094` / `#f9faf6` | 2.58:1 | Increase contrast for meaningful footer copy |
| Muted/status `#6b7c70` / `#f9faf6` | 4.22:1 | Slightly darken ordinary small status text |
| Placeholder `#a0a69f` / white | 2.49:1 | Darken; keep the persistent label |
| Primary `#214e39` / white | 9.49:1 | Retain the strong contrast |

### Suggested token starting points

These are design starting points, subject to checking each actual use and state.

| Token | Proposed value / behavior |
| --- | --- |
| Background / surface / primary | Keep `#f9faf6` / white / `#214e39` |
| Main text / secondary text | `#203a33` / a darker muted green such as `#52665b` |
| Body / labels / helper | 16 / 14 / 14 px equivalent; desktop dense tables may use 14 px |
| Page heading / section heading | 28–32 / 20–24 px equivalent, responsive |
| Spacing | 4, 8, 12, 16, 24, 32 px equivalent |
| Radius | 8 px fields/buttons, 12 px cards/dialogs |
| Page gutters | 16 px compact, 24 px medium, 32 px expanded |
| Status | Text + icon + semantic color; separate status from brand color |
| Numbers | Tabular numerals for countdowns, times, confidence, FPS, and metrics |

## 4. Navigation and page structure

Sources: [application shell](Web/frontend/src/main.ts), [workspace navigation CSS](Web/frontend/src/ai-demo.css), [dashboard CSS](Web/frontend/src/style.css).

- [x] **N01 · P0 — Replace the large account block with a compact app header.** Show the product name, workspace title, connection indicator, and profile trigger. Put email, account ID/copy, password change, and logout in the profile area. Put account provisioning and recovery review under Administration, with a pending-request badge when available.
- [x] **N02 · P0 — Make navigation adapt to available width.** Use a sidebar on wide desktop windows, a rail or compact header on tablets, and a short labeled bottom navigation on phones. Suggested phone destinations: `Giám sát`, `Camera`, `Thử nghiệm`, `Thêm`. Keep all existing authorized capabilities reachable through these groups; do not squeeze four long workspace names into two rows.
- [x] **N03 · P0 — Open a useful task after sign-in.** Admins currently land in Video & AI demo; users are switched to the traffic screen. Default both roles to monitoring, then offer an explicit saved preferred workspace. Show admin-only actions only in their relevant context; if a workspace has no useful action for a role, provide an explanation or omit its entry.
- [x] **N04 · P1 — Give workspaces real navigation state.** Add routes or hashes for monitoring, camera, AI, simulation, and administration. Refresh and browser Back/Forward should restore the workspace. Android Back should close a dialog/drawer first, then navigate, without unexpectedly discarding input. Current workspace switching changes hidden sections without updating the URL.
- [x] **N05 · P1 — Preserve task context.** Retain the selected intersection/camera, list filters, scroll position, and unsaved edits when changing workspaces. Keep the existing pause behavior for local media; show a clear Resume action on return. Do not silently restart processing.
- [x] **N06 · P1 — Design a monitoring overview from existing data.** Show available intersection/device counts, last refresh, and entries requiring attention. Distinguish configuration mode from connection health. Provide useful empty states when there is no data. Add favorites/search before considering a new geographic-map feature; do not invent live metrics or operational claims.

### Suggested information architecture

```mermaid
flowchart TD
    App[Smart Traffic] --> Monitor[Giám sát]
    App --> Camera[Camera]
    App --> Lab[Thử nghiệm]
    App --> Admin[Quản trị — admin]
    App --> Profile[Tài khoản và kết nối]
    Monitor --> Junctions[Nút giao và tín hiệu]
    Monitor --> Devices[Thiết bị và trạng thái báo cáo]
    Lab --> Video[Video và phân loại AI]
    Lab --> Maps[Mô phỏng bản đồ]
    Admin --> Accounts[Tài khoản và yêu cầu khôi phục]
    Admin --> Enroll[Đăng ký thiết bị]
```

On compact screens, Administration and Profile can sit behind `Thêm`; keep the current workspace and important status visible.

## 5. Login, recovery, and account administration

Sources: [authentication UI](Web/frontend/src/main.ts), [recovery dialog](Web/frontend/src/recovery.ts).

- [x] **A01 · P0 — Shorten the compact login header.** At 390 px, the mobile-web promotional area consumes roughly the first 220 px before the form. Use the logo and one short welcome line on compact screens. Native Android already hides some promotional content at a narrow breakpoint; apply a coherent compact design to mobile web too.
- [x] **A02 · P1 — Rework the tablet sign-in layout.** At 768 × 1024, the current 48/52 split keeps a large decorative panel and a narrow form. Use a centered form with a compact branded header in portrait tablets. Retain the split only when both panels have comfortable space.
- [x] **A03 · P1 — Add field-level validation and progress.** Keep the global alert for form/server failures, but place validation next to the affected field and connect it with `aria-describedby`/`aria-invalid`. Display password rules before submission and confirmation mismatch beside the confirmation field. Preserve entries after recoverable failures.
- [x] **A04 · P1 — Make recovery understandable.** Use clear steps: identify account → verify email → set password. Explain where the account ID is issued and how to get help when it is unavailable. Clearly distinguish self-service OTP from an administrator-support request. Do not remove required verification information without a separate backend/security decision.
- [x] **A05 · P1 — Improve the OTP screen.** Show the masked email destination, expiry guidance, remaining resend cooldown, Resend when permitted, and Change email. Keep paste/autofill and numeric keyboard support. Implement resend through the existing challenge rules, or document any backend addition needed.
- [x] **A06 · P1 — Give account creation a useful completion screen.** After creation, show the new person's role and account ID with copy actions and clear next steps. Avoid placing critical onboarding information only in a temporary success message.
- [x] **A07 · P1 — Make recovery review scannable.** Replace a long modal containing up to 100 request forms with a list/detail view, status filters, and focused review of one request. On mobile use a full-screen detail sheet. Put identity details, notes, and action consequences close to Approve/Reject.

## 6. Connection, status, and feedback

Sources: [connection panel](Web/frontend/src/connection.ts), [global feedback and footer](Web/frontend/src/main.ts), individual workspace status elements.

- [x] **S01 · P0 — Make connection/security claims accurate.** The footer unconditionally says `Kết nối được bảo mật`, although native clients support HTTP and the reviewed web page used HTTP. Use neutral account/access copy unless the relevant transport is actually known. Label a native HTTP backend as an unencrypted development connection; do not infer backend transport security from the local WebView scheme.
- [x] **S02 · P0 — Separate sign-in, service health, and data freshness.** `KẾT NỐI THÀNH CÔNG` is a static signed-in heading, not a health check. Use separate compact states for account/session, API availability, camera freshness, local simulator availability, and device reports. Keep `Mô phỏng`, `DEMO`, and device-reported state visible near the data they qualify.
- [x] **S03 · P1 — Move server configuration into first-run setup and Settings.** The permanent full-width technical connection strip gives infrastructure more prominence than the task. After setup, show the server name/status in the header and open details on demand. Keep server changes explicit about the resulting sign-out.
- [x] **S04 · P1 — Let users test a candidate server before saving.** The current Test action rejects an edited address until it has been saved, and saving clears the session. Offer an explicit Test → Save sequence, useful URL examples for the current platform, and separate messages for invalid URL, unreachable server, timeout, and unavailable service.
- [ ] **S05 · P1 — Use consistent state components.** Define Loading, Empty, Ready, Running, Paused, Ended, Stale, Offline, and Error presentations. Put Retry beside the failing area. Use skeletons/placeholders with stable geometry. Give upload/model initialization stage feedback, elapsed time, and cancellation where supported rather than a permanently ambiguous busy state.
- [x] **S06 · P1 — Improve error placement and announcements.** Show traffic-save feedback beside the edited card and deployment feedback beside the relevant run/device. Announce important transitions, not every polling timestamp/countdown. Keep input and focus stable during refresh. Distinguish a missing service from an invalid server response; the fresh login currently displayed the latter when its backend was absent.
- [x] **S07 · P1 — Explain background and persistent execution.** Local media/simulation pauses and persistent server runs have different behavior. Before leaving a workflow, show whether it pauses, continues on the server, or releases resources. On return, show the actual state and an explicit resume/view action. Never apply a generic “everything stops when you leave” message to server fleet runs.

## 7. Traffic monitoring

Source: [traffic dashboard](Web/frontend/src/traffic.ts).

- [x] **T01 · P0 — Move the first intersection into the initial viewport.** Compact the shared header/account/navigation first. Keep a concise simulation badge and freshness line, then the intersection list. At a 390 × 844 design target, the first available intersection's name and state should be visible without scrolling past account controls.
- [x] **T02 · P1 — Strengthen each intersection card's reading order.** Show name/location → plan mode → two labeled signal states → prominent countdown → timing summary → actions. Use a simple direction/phase diagram if it helps explain North–South and East–West. Pair every colored lamp with a label and state text.
- [x] **T03 · P1 — Add search, filters, and a compact list view.** Let users find intersections by name/location and filter supported states. Provide card view for small sets and a dense desktop list for larger sets. Use only known server/model states; do not describe a simulated green signal as physical hardware health.
- [x] **T04 · P1 — Make timing edits easier to evaluate.** Use a focused editor with field ranges, units, a cycle timeline, total cycle duration, current versus proposed values, Save and Cancel, and a dirty indicator. Show that saving restarts at all-red clearance. On a version conflict, explain what changed and offer reload/reapply without silently losing the draft.
- [x] **T05 · P1 — Bring history next to the selected intersection.** The current history is appended below the entire list. Open a contextual drawer/panel or mobile detail view, with newest changes first, actor, date/time, and before/after timing differences. Provide a clear empty state.
- [ ] **T06 · P1 — Make freshness prominent but calm.** Show `Cập nhật … trước` and a distinct stale/offline treatment. Preserve the existing removal of stale active colors. Make the last known configuration distinguishable from currently confirmed simulation data.

## 8. Camera observation

Sources: [camera viewer](Web/frontend/src/cameras.ts), camera styles in [style.css](Web/frontend/src/style.css).

- [x] **C01 · P1 — Put the image and camera identity earlier.** Keep road/camera selectors compact; reduce the large explanatory preamble to a short source/status line with expandable details. A demo/source badge must remain beside the image. On desktop, offer a selector list beside the viewer; on mobile, use a compact selector sheet.
- [x] **C02 · P1 — Make selection and discovery easier.** Add searchable road/camera selection and recently viewed cameras. Distinguish `No cameras on this road` from loading failure. Support a visible change-camera action while viewing, without forcing the user to scroll to the top.
- [x] **C03 · P1 — Separate connected, receiving, paused, and expired sessions.** For MJPEG, show the 60-second session limit and an explicit reconnect affordance. For snapshots, show refresh interval and received-image time. Keep the distinction between image receipt and verified capture time; never label periodically refreshed images as verified live video.
- [x] **C04 · P1 — Add a larger viewing mode.** Offer full-screen/expanded view and mobile landscape presentation with accessible close/stop controls. Preserve image aspect ratio and use contain fitting. Keep demo/source and stale information visible in expanded mode.
- [ ] **C05 · P2 — Add useful viewing preferences.** Favorites and a small desktop thumbnail strip can reduce repeat navigation. Defer simultaneous multi-camera playback until there is a demonstrated need and a resource budget.

## 9. Video and AI workspace

Sources: [AI workspace](Web/frontend/src/ai-demo.ts), [AI layout](Web/frontend/src/ai-demo.css).

- [x] **I01 · P1 — Turn setup into a short sequence.** Present `1. Chọn video`, `2. Chọn mô hình`, `3. Kiểm tra và chạy`, with completed/required states. The current panel mixes source choice, library refresh, file selection, model loading, cropping, resolution, and advanced options. Explain the next missing requirement beside Play.
- [x] **I02 · P1 — Prioritize preview on phones.** Below 500 px, the entire setup column appears before the preview. Show a compact setup summary, then preview/results, with an expandable setup sheet. Keep detailed controls accessible without making the user repeatedly traverse the full page.
- [x] **I03 · P1 — Simplify file and library selection.** Use understandable localized actions with a filename/details row rather than depending on the browser's English `Choose File` control. Provide clear local/server source choices on web and Windows, and server-library choices on Android. Keep valid selection while refreshing the library and show explicit empty/incompatible/error states.
- [x] **I04 · P1 — Give cropping a precise accessible alternative.** Keep drag-to-crop, add numeric region fields or keyboard-adjustable handles, and retain Full frame and Cancel. Current crop keyboard handling supports Escape but does not provide region creation/adjustment. On touch, use visible handles and a dedicated editing state so drawing and page scrolling do not compete.
- [x] **I05 · P1 — Make results and processing state clear.** Put prediction and confidence near the preview, with latency/FPS in secondary metrics. Associate results with the processed video timestamp and indicate stale results after source/crop/model changes. Use `Running` only while processing; avoid a static Ready badge alongside messages that say classification is running.
- [x] **I06 · P1 — Hide implementation details behind Advanced.** Keep technical facts that affect model selection or preprocessing available, but move `RGB / 255`, checkpoint jargon, and detailed resize behavior out of the default path. Use plain labels such as `Mô hình phân loại` and explain accepted format/limits at file selection.
- [x] **I07 · P1 — Remove the unfinished RL detour from the main task.** Place the non-executable video-RL placeholder under a roadmap/experimental area, and link users looking for working policy simulation to the map workspace. Clearly distinguish video classification, unfinished video RL, and executable map policies.
- [x] **I08 · P1 — Fit media without creating an excessively tall workspace.** Video `max-height` is explicitly reset to `none`; tall portrait videos can dominate the page. Introduce a viewport-aware media stage and keep overlays/crop coordinates aligned to the rendered video, including letterboxing. Keep playback and a result summary reachable.

## 10. Map simulation

Sources: [simulation workspace](Web/frontend/src/simulation.ts), [map helpers](Web/frontend/src/simulation-map.ts), [simulation layout](Web/frontend/src/simulation.css).

- [ ] **M01 · P1 — Guide scenario import.** Use stages: scenario files → controller/policy → validation → open viewer. Show which required files are present, filename/size, matching-set validation, and actionable incompatibility messages before Load. Offer a clearly labeled example scenario only if valid distributable example assets exist; do not imply one already ships.
- [x] **M02 · P1 — Put the map first after successful loading.** Collapse import and training parameters into a scenario summary/inspector. Keep Play/Pause, speed, elapsed simulation time, and key metrics near the map. On phones, use a viewer with a bottom sheet; on desktop, place a settings inspector beside the map.
- [x] **M03 · P1 — Simplify computation selection.** Explain `This computer` versus `Server` by availability and behavior, showing runtime readiness and execution location. Android should show server execution plainly. Keep companion terminal commands and origin configuration in a setup/help panel revealed when needed, rather than the main simulation description.
- [ ] **M04 · P1 — Make controller compatibility understandable.** Clearly separate saved signal timings, compatible map policies, YOLO classification models, and SUMO/PPO exports. Use readable validation summaries for metadata/group/camera mismatch; keep the full technical contract in details/help. Retain the trusted-checkpoint guidance at the import step.
- [x] **M05 · P1 — Present advanced parameters by purpose.** Group traffic generation, timing, policy compatibility, and visualization settings. Mark automatically restored model settings and incompatible overrides. Add units, sensible defaults, and a reset for the relevant group; do not require ordinary users to understand training terminology to inspect a scenario.
- [x] **M06 · P1 — Improve map interaction on small screens.** Preserve existing zoom buttons, arrow-key panning, Home-to-fit, and text inspection. Make zoom hit areas wide enough; offer a dedicated interaction/full-screen mode so `touch-action:none` does not turn the main map into a page-scroll trap. Test pinch/drag and orientation changes rather than assuming they work.
- [ ] **M07 · P1 — Structure metrics and entity details.** Lead with elapsed time, active vehicles, and queue/wait measures supported by the engine. Put detailed group vectors behind selectable group cards. Use responsive camera measurement cards on phones, retaining the existing horizontally scrollable table on larger screens. Explain units and simulation time.
- [x] **M08 · P1 — Clarify lifecycle and export actions.** Distinguish pause, reset with the same seed, close/release, and export. Keep the current scenario name/run ID/execution location visible in details. Before a reset or release loses useful work, state the effect and offer export when applicable.

## 11. ESP32 and fleet management

Sources: [ESP32 panel](Web/frontend/src/embedded.ts), [simulation fleet panel](Web/frontend/src/simulation-fleet.ts).

- [x] **D01 · P1 — Give device management its own list/detail workspace.** Keep registration, device health, command queues, and management history out of a large details block underneath traffic monitoring. Provide searchable device rows with name, intersection, mode, enabled state, last report, linked run, and explicit reported-data freshness.
- [x] **D02 · P1 — Guide device registration.** Separate `Register for existing intersection` from `Create intersection and device`. Put backend/CA configuration in an advanced setup step. Show one-time connection JSON with Copy and a clear completion step; tokens should remain out of list views, screenshots, and ordinary diagnostics.
- [x] **D03 · P1 — Visualize command timing and lifecycle.** Show current locked phase, next queued phase, yellow/clearance stages, and the effect of cancelling unsent commands. Label telemetry as device-reported, not lamp-sensor confirmation. Explain enable/disable, unlink, and token regeneration next to those actions.
- [x] **D04 · P1 — Replace the fleet multi-select and comma-separated mapping.** Use a filterable checkbox list with selected count, availability/link state, and a clear maximum of 50. Use a labeled four-cluster mapping editor with group selectors/preview instead of requiring users to type `1,2,3,4`.
- [x] **D05 · P1 — Separate fleet tasks and show per-device outcomes.** Distinguish linking the current run to one device from deploying independent server runs. Show selected model/scenario, targets, mapping, and whether execution continues after closing the page. Present preparing/running/failed state per target and identify partial failure or cleanup results. Keep existing rollback behavior; expose its outcome clearly.
- [x] **D06 · P1 — Keep persistent runs discoverable.** Replace an opaque run dropdown with a list showing run name/short ID, model, device, state, and last update. Give View, Play/Pause, and Release distinct actions. Make it clear that a paused viewer is not necessarily a stopped persistent server run.

## 12. Platform-specific changes

Responsive layout should follow the available window width and height, including split-screen, rather than a device name. Android's [adaptive layout guidance](https://developer.android.com/develop/adaptive-apps/guides/use-window-size-classes) recommends checking layout behavior across compact, medium, and expanded windows.

| Surface | Required design behavior | Verification target |
| --- | --- | --- |
| Desktop browser | Sidebar/header; monitoring list/detail and media/inspector layouts; usable keyboard focus; navigable workspace URLs; bounded readable content | 1280 × 720, 1440 × 900, 1920 × 1080; Chrome/Edge and Firefox |
| Mobile browser | Compact auth; labeled bottom navigation; primary content early; sheets for setup; touch targets; no viewport-wide overflow | 320, 360, 390, 430 px portrait and landscape; Safari on iOS and Chrome on Android |
| Tablet browser / Android tablet | Rail or compact navigation; intentional two-pane tasks where space allows; single pane in narrow split-screen; no narrow 48/52 login split | 768 × 1024, 1024 × 768, 600 px split window |
| Windows Electron | Same product structure plus native View/Zoom commands, useful window title, keyboard shortcuts, remembered window geometry, clear save/export destinations | Current 360 × 640 minimum, default 1360 × 900, maximize, Windows 125/150/200% display scaling |
| Android Capacitor | Insets-aware app bar/navigation/sheets; keyboard-safe forms; predictable Back; rotation/state retention; native export feedback; truthful server execution labels | Emulator and physical phone, gesture and three-button navigation, large text, TalkBack, portrait/landscape, background/resume |
| Future native iOS/macOS/Linux | Reuse task structure and tokens, then adapt host navigation/menus/files/shortcuts | Requires a separately scoped native build and validation; no native support is established by this review |

- [x] **P01 · P1 — Apply shared compact rules to mobile web and native clients.** Avoid separate usability levels caused by `.native-client`-only target sizing and header compression.
- [ ] **P02 · P1 — Add and validate Android insets/keyboard handling.** Shared CSS currently has no explicit safe-area rules. Account for status/navigation bars, cutouts, software keyboard, and sheet actions through the host/WebView inset behavior. Confirm on-device rather than assuming a CSS inset alone solves the problem.
- [x] **P03 · P1 — Add Electron View and navigation affordances.** The current menu provides reload/full-screen/quit and Edit, but no explicit Zoom In/Out/Reset commands. Add discoverable zoom and workspace shortcuts, preserve standard text editing, and show the workspace in the window title.
- [x] **P04 · P1 — Give exports a completion path.** Confirm filename/location after snapshot, simulation JSON, or configuration export, and expose Open/Share where the host supports it. Report cancellation/failure without pretending a file was saved.
- [x] **P05 · P1 — Design for limited height and long content.** Keep sticky headers/toolbars compact, ensure focused fields and modal actions remain reachable, and wrap long Vietnamese labels, emails, filenames, UUIDs, and model names. Sticky navigation must not cover content or focus outlines.
- [x] **P06 · P2 — Offer remembered preferences.** Save preferred workspace, favorites, optional density, and theme. Preserve form/scenario state across resize; do not store passwords or one-time device credentials as appearance preferences.

### Suggested layout transitions

Use these as initial CSS design breakpoints and adjust after content testing; they are not a claim that CSS px and Android dp are universally interchangeable.

| Available CSS width | Proposed structure |
| --- | --- |
| Below 600 px | Single pane, compact app bar, bottom navigation, full-width touch actions, setup/detail sheets |
| 600–1023 px | Rail/compact navigation, selective list/detail panes, centered auth form, collapsible inspector |
| 1024 px and above | Sidebar, list/detail or viewer/inspector, concise header and toolbars |

## 13. Accessibility, language, and help

- [x] **X01 · P1 — Audit semantic structure and focus.** Give each workspace a meaningful main heading, provide a skip link, preserve visible keyboard focus, label dialogs, return focus to the opener, and keep hidden panels out of keyboard navigation. Test existing tab and dialog behavior before replacing it.
- [ ] **X02 · P1 — Support enlarged text and reflow.** Test 200% text enlargement and 400% browser zoom. Ordinary page content should work at 320 CSS px without two-direction scrolling. Maps/video and data tables may need contained two-dimensional interaction, with accessible alternatives; see [WCAG reflow](https://www.w3.org/WAI/WCAG22/Understanding/reflow.html).
- [x] **X03 · P1 — Keep information accessible beyond the canvas.** Preserve map text inspection and DOM prediction metrics. Add equivalent numeric crop controls, meaningful media descriptions, and selected/focused entity details. Avoid announcing every animation frame or timer tick to screen readers.
- [x] **X04 · P1 — Use consistent Vietnamese product language.** Prefer `Mô hình`, `Máy chủ`, `Lần chạy`, and `Vùng ảnh` in normal paths; retain exact formats and technical terms in relevant help. Localize custom file actions and Electron menus. Offer English through a consistent locale system only if there is a product need.
- [x] **X05 · P1 — Put help where a decision occurs.** Explain formats and upload limits at selection, runtime setup at connection failure, source freshness at camera viewing, and command consequences at the action. Keep essential demo/source truth visible while moving lengthy implementation explanations into details/help.
- [x] **X06 · P2 — Respect user display preferences.** Check forced-colors/high-contrast mode and reduced-motion behavior; provide icons/text when color is overridden. If animation is added, avoid flashing and make nonessential motion optional.

## 14. Secondary tools and consistency

- [x] **B01 · P2 — Align the standalone SUMO bench with the main product.** Its source uses a separate blue/Segoe UI design and English copy. Reuse shared typography, spacing, state labels, and help patterns if it is intended for the same audience. Label it `SUMO test bench` and explain that its PPO export contract differs from the map workspace. Keep specialist controls grouped under advanced settings.
- [ ] **B02 · P2 — Explain transitions to external tools.** When sending users to the map editor, notebooks, or Wokwi, say what must be prepared there and which files return to Smart Traffic. These tools need their own visual review if they become part of the end-user product.

## 15. Completion criteria for the redesign

These are proposed validation tasks; they were not completed as part of this documentation review.

| Scenario | Acceptance condition |
| --- | --- |
| Sign in on a phone | Email, password, recovery, and submit are readable and reachable; branding does not dominate; keyboard never hides the active field/action |
| Open monitoring | With available data, first intersection name/state appears in the initial 390 × 844 viewport; account administration is out of the content path |
| Monitor as a standard user | Can find an intersection and camera without encountering a collection of unusable admin controls |
| Change signal timings | Ranges, units, cycle effect, dirty state, save result, and version conflict are understandable; draft input survives background polling |
| Open a demo camera | Demo label remains visible in normal/full-screen views; receipt time is distinguished from capture time; reconnect/stop are easy to activate |
| Prepare AI on web/Windows | Can identify missing video/model steps, inspect the selected input, create a crop without dragging, and start/pause classification |
| Prepare AI on Android | Uses server-library controls; explains unavailable files without exposing unsupported local-file actions |
| Load a map simulation | Required files and controller compatibility are validated; after loading, map and playback are primary; zoom and text inspection work |
| Deploy a fleet | Selected devices/mapping and continued-server-execution behavior are explicit; progress/outcomes are available per target |
| Lose connectivity | No false secure/connected/live state; affected area shows stale/offline with Retry; unsaved input survives |
| Leave and return | Local paused tasks offer Resume; persistent server tasks show their actual state; no ambiguous duplicate run is created |
| Resize/rotate/zoom | Chosen task, selections, and input persist; no clipped controls or page-wide overflow at target sizes |
| Use only a keyboard/screen reader | Navigation, dialogs, crop alternative, forms, media controls, and map text inspection are operable with meaningful feedback |
| Export on each host | User can tell whether saving succeeded, was cancelled, or failed and can find the output |

Use a small usability round with people unfamiliar with the implementation: ask them to sign in, locate an intersection, open a camera, prepare an AI session, and inspect a simulation. Record task completion, wrong turns, repeated scrolling, and requests for help. Use those observations to refine P1/P2 ordering; visual preferences alone will not establish usability.

## 16. Suggested delivery batches

1. **Foundation and shell:** implement V01–V07, N01–N05, S01–S06, and compact/tablet authentication. Review desktop, phone, and tablet mockups together before building all screens.
2. **Core observation:** monitoring, timing/history, camera selection/viewing, and administration navigation. Verify both roles and connection failures.
3. **Specialist tools:** guided AI, map import/viewer, devices, fleet lifecycle, and host export behavior. Keep existing engine and transport contracts intact unless a separately reviewed change is required.
4. **Platform validation and polish:** run the scenario matrix, fix native keyboard/inset/Back and desktop scaling issues, then add optional themes/preferences and secondary-tool alignment.

The intended result is a recognizable Smart Traffic interface in which the current task, current state, and next useful action are clear at every screen size.
