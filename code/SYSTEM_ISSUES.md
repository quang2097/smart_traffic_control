# System issues and fix priorities

Reviewed: **17 December 2026** · Repository revision: **8876885**

This backlog covers the Smart Traffic code in `Web`, `Desktop`, `Android`, `Embedded`, `Simulation`, `Train`, and the shared build scripts. It contains **27 findings**, ordered from urgent work to optional improvements. Each item explains the problem, evidence, and a concrete completion check.

This is a source review with selected executable checks, not a guarantee that every possible defect has been found. Deployment infrastructure, real camera feeds, physical devices, trained-model quality, and the entire upstream simulation submodule were not independently audited. Existing local secrets were not included in this report.

## How to use the priorities

| Priority | Meaning | Count |
| --- | --- | --- |
| P0 — Emergency | A demonstrated immediate critical failure. None was established in this review. | 0 |
| P1 — Urgent | Address before exposing the service beyond a trusted development environment or allowing broader model administration. | 5 |
| P2 — Important | Correctness, reliability, security hardening, and operating the system beyond a small demo. | 16 |
| P3 — Optional | Product expansion, release polish, and maintainability. Prioritize according to the intended product. | 6 |

**Evidence labels:** “Reproduced” means a controlled check demonstrated the behavior; its limitations are stated. “Source-confirmed” means the implementation establishes the behavior without a full deployment reproduction. “Gap” means a missing capability or repository-level operating procedure, rather than a demonstrated runtime failure.

## Simulation / Wokwi / ESP32 fix status — 17 December 2026

The original review below is preserved as evidence. The following changes have now been applied to the simulation and ESP32 paths:

| Findings | Result |
| --- | --- |
| 03 | Shared model/simulation upload admission runs before JSON buffering: 256 MiB reserved-body budget, one in-flight upload per account, compressed bodies rejected. Companion admits one import at a time and limits control bodies to 2 KiB. Capacity remains reserved if a client disconnects while processing continues. JSON/base64 transport remains; streaming uploads are future work. |
| 08 | Shared `401` handling clears the account workspace and disposes simulations, AI, dashboard polling and camera media. A visible authenticated client checks its session every 30 seconds and on return to the app, including while using a local simulation. |
| 10–13 | Fixed overlapping capacity accounting, renderer/page/server-change cleanup, consistent unavailable-state rendering, and non-destructive advance validation. Client-scoped cleanup cancels loads in progress; a 15-second heartbeat maintains a two-minute lease, with a 15-second expiry sweep as fallback for abrupt exits. |
| 14 — device portion | Added audited device disable/enable, management history and cancellation of **never-offered** queued commands. Device exchange and queue insertion reject disabled devices. Offered/started commands remain immutable: server administration cannot undo a phase already buffered on an offline board. Account deactivation/session-administration features remain separate work. Run backend `npm run db:migrate` to install `005_embedded_management.sql`. |
| 16 | Device summaries/history now use one indexed SQL request, plus authentication, independently of device count. Dashboard and device polling pause in hidden workspaces/background documents and refresh on return. |
| 18 — simulation/device portion | Added `scripts/test-simulation-embedded.mjs`: creates/removes an isolated local PostgreSQL cluster, applies migrations, builds the native engine, generates policy fixtures, requires all policy checks, and runs timer/API checks. `--ui` adds browser/Desktop checks; `--stress-uploads` adds the maximum-size upload check. Repository-wide CI, AI and Android device automation remain separate work. |
| 19 — Windows CPU simulation portion | Added a complete pinned, hash-checked CPython 3.12 Windows x86-64 CPU profile and resolved constraints, selected by `Simulation` Python setup. Validated a fresh installation from the lock. Policy simulation exports now record actual Python/platform/NumPy/PyTorch/ONNX Runtime versions. Training, image inference, other operating systems and GPU environment locks remain separate work. |
| 21 — simulation portion | Readiness executes a bounded native protocol probe, reports dead native/policy processes and exposes simulation component status under `/api/health`. AI watchdog/logging work from the original finding remains open. |
| 26 — map portion | Added keyboard pan/zoom/fit and a text inspector for every signal, node and vehicle. Video crop accessibility remains separate work. |
| 27 — simulation/device portion | Formatted the modified runtime/UI/router files, added typed device state, and extracted upload admission and visibility-aware polling helpers. Broader client-contract consolidation remains open. |

Verification after these changes: 26 simulation checks passed with **zero skips**, including real TorchScript/ONNX policies and native motion; simulation/device PostgreSQL integration checks and native strict-timer checks passed. The ESP32 PlatformIO firmware build passed. Browser companion and Electron UI checks passed for failure cleanup, keyboard inspection, hidden polling, renderer reload, native session clearing and session expiry while remaining in a local simulation. Backend, frontend and Desktop unit suites and TypeScript builds passed. The maximum-size buffering check accepted one 180 MiB JSON request, rejected three competing imports before buffering, and kept account/device routes responsive; this Windows run measured 90.0 MiB baseline RSS and 703.8 MiB peak RSS. That check measures JSON buffering/validation, not peak inference memory.

Submodule compatibility update (`9387d70`): the adapter now uses continuous nonempty camera queue ages, preserves them across severity/phase changes, and reports zero for empty queues. These measurements feed the model, viewer and exported history. Fresh `native-20261210-v2` attention-network TorchScript/ONNX deployment exports and wrapped `model_meta.json` are supported alongside earlier file formats. Build anchors tolerate upstream C++ formatting, and partial-step recorder finalization no longer breaks mid-run reset. A native camera-clock regression, actual new-trainer exports, metadata/mapping rejection and wall-clock-independent inference checks cover this update. See [Simulation/README.md](Simulation/README.md) for input order and deployment-file selection.

The real-camera → classifier → RL pipeline in (22), real model-quality evaluation (24), release signing (25), the remaining Python environments in (19), and the broader deployment/database-operating findings are not closed by these changes. The explicitly linked Native model → Wokwi demo is implemented; real-camera input, a training dataset and release signing remain separate work. Firmware was compiled and its shared timer tested natively; a live Wokwi gateway/physical-board round trip and Android device execution were not run.

Fleet demo update: admin registration now creates a traffic system and its controller atomically. The backend admits 50 independent Native runs and shares immutable policy weights in one Python worker. An explicit one-to-one simulation/device binding publishes four-group phase snapshots; firmware follows Native timing and expires stale sources to all-red. Local and server computation are selectable, with batch deployment and reconnect/pause/release controls for server jobs. Migration `006_simulation_fleet.sql` is required. The dedicated 50-controller/50-engine integration passed with generated current-trainer weights; this does not establish real-time performance of full trained scenarios.

## P1 — Urgent

### 01. Uploaded models execute with the backend's privileges and environment

**Type:** Source-confirmed trust boundary; urgent if model administrators are not also trusted server operators.

- **Problem / impact:** Admins can upload classification `.pt` checkpoints. The worker loads them through `YOLO(...)` and inherits the entire Node environment, including any configured database and mail credentials. A separate process and a loopback port do not isolate model code from the server account or its secrets. Admin-only access and trusted-checkpoint warnings already exist, but model administration currently grants much greater power than ordinary application administration.
- **Evidence:** [Worker spawning and environment](Web/backend/src/demo.ts#L26), [checkpoint loading](Web/backend/inference/app.py#L74), and the existing [model execution warning](Web/AI_DEMO.md). No malicious checkpoint was executed during this review.
- **Fix / completion check:** Run inference under a separate restricted identity or container, pass an explicit minimal environment, constrain filesystem/network access and resources, and define who may approve models. Verify that a test worker cannot read backend secrets or write application files. If this remains a trusted local research tool, explicitly preserve that deployment restriction.

### 02. Invalid authorizations can trigger expensive password hashing

**Type:** Source-confirmed resource-exhaustion risk.

- **Problem / impact:** Password reset hashes the proposed password before checking whether the reset token exists. Account creation and password change also hash before checking the database authorization. A random token with the correct shape can therefore trigger expensive work. Scrypt uses `N=131072`, `r=8`, and a 256 MiB allocation ceiling; multiple requests can pressure CPU and memory before they are rejected. The IP limiter helps, but does not impose a global hashing concurrency bound.
- **Evidence:** [Reset hashing before token lookup](Web/backend/src/app.ts#L414), [account creation](Web/backend/src/app.ts#L199), [password change](Web/backend/src/app.ts#L361), and [scrypt settings](Web/backend/src/security.ts#L2).
- **Fix / completion check:** Perform a cheap authorization lookup before hashing, revalidate inside the final transaction, and add a bounded hash-work queue. Verify that nonexistent reset/session tokens do not invoke the password hasher and that a valid authorization still remains single use.

### 03. Large uploads have per-request limits but no aggregate admission limit

**Type:** Source-confirmed availability risk; load impact was not measured.

- **Problem / impact:** The API accepts model JSON up to 135 MiB and simulation JSON up to 180 MiB. Base64 decoding, JSON parsing, serialization, and forwarding create additional copies. Python computation limits and simulation session limits are reached after substantial request buffering. Several simultaneous admin requests can exhaust memory even though each request is individually allowed.
- **Evidence:** [Model body parsing and forwarding](Web/backend/src/demo.ts#L61), [simulation body parsing](Web/backend/src/simulation.ts#L21), and [runtime admission](Simulation/runtime/runtime.cjs#L64).
- **Fix / completion check:** Reserve upload capacity before parsing, impose global and per-account in-flight byte/request budgets, and prefer bounded streaming or temporary-file uploads over large base64 JSON bodies. Measure memory during concurrent maximum-size requests and confirm overload is rejected predictably without taking down account/device endpoints.

### 04. An AI request timeout does not stop the worker operation

**Type:** Source-confirmed recovery gap.

- **Problem / impact:** Node times out its HTTP fetch to Python, but does not terminate a model load or forward pass that continues running. Python holds one global `compute` lock for the operation. A hung operation can leave all subsequent model/classification requests returning busy responses while the worker process remains alive. `startWorker()` accepts an existing child without testing whether computation can make progress.
- **Evidence:** [Worker reuse](Web/backend/src/demo.ts#L16), [proxy timeout](Web/backend/src/demo.ts#L61), [model lock](Web/backend/inference/app.py#L56), and [classification lock](Web/backend/inference/app.py#L109).
- **Fix / completion check:** Add a worker-operation watchdog and a controlled worker restart path that invalidates loaded-model IDs. Test with a deliberately stalled test operation and confirm service recovers within a stated bound without restarting the whole backend.

### 05. Release clients still allow unrestricted cleartext backend connections

**Type:** Deployment hardening gap; trusted local HTTP is an intentional supported development mode.

- **Problem / impact:** Desktop and Android accept arbitrary HTTP origins, and Android enables cleartext traffic globally. Over an untrusted network, passwords, session cookies, OTPs, and device credentials sent over HTTP lack transport protection. The current UI warns about development HTTP, but release builds do not enforce that boundary. The backend's secure cookie setting also depends entirely on `NODE_ENV=production`.
- **Evidence:** [Accepted backend schemes](Web/frontend/src/connection.ts#L29), [Android manifest](Android/android/app/src/main/AndroidManifest.xml#L6), [Capacitor configuration](Android/capacitor.config.json#L6), [desktop URL policy](Desktop/src/policy.cjs#L2), and [backend cookie settings](Web/backend/src/app.ts#L28).
- **Fix / completion check:** Separate development and release connection policies. Require HTTPS for remote release endpoints and explicitly scope any local HTTP exception. Test release clients against valid HTTPS, invalid certificates, and remote HTTP, and verify production cookies retain `Secure` and `HttpOnly`.

## P2 — Important

### 06. Password recovery reveals whether an administrator email exists

**Type:** Reproduced with a mock database and real HTTP routing.

- **Problem / impact:** An email-only recovery request returns `200` for an active administrator, but `400` for an unknown email or a normal user because identity fields are required for those cases. This exposes administrator account existence despite the generic successful response text.
- **Evidence:** [Role-dependent validation](Web/backend/src/app.ts#L239). A controlled check returned **200 versus 400** for an administrator and an unknown account using the same request shape; no real account was queried.
- **Fix / completion check:** Keep validation and outward response behavior independent of the stored role. Test admin, user, inactive, and unknown emails with identical request bodies and confirm equivalent public responses without issuing reset authorization to an invalid requester.

### 07. Authentication endpoints share one small IP quota and lack a proxy configuration

**Type:** Source-confirmed behavior; impact depends on deployment topology.

- **Problem / impact:** Login, account creation, OTP verification, and password operations share one limit of 20 requests per 15 minutes. Successful requests consume the same quota. Users behind one NAT can block each other; behind a reverse proxy, the lack of an explicit trusted-proxy configuration can collapse traffic onto the proxy IP. The default in-memory counters also do not provide a shared limit across backend replicas.
- **Evidence:** [Limiter and route reuse](Web/backend/src/app.ts#L95); no trusted-proxy configuration or shared limiter store is configured in that application.
- **Fix / completion check:** Define separate budgets for login, OTP issuance/verification, and admin operations, with appropriate account and IP keys. Configure only the actual trusted proxy hops and use a shared store when running multiple instances. Test shared-NAT users, spoofed forwarding headers, and the deployed proxy topology.

### 08. Session expiry does not consistently return clients to sign-in

**Type:** Source-confirmed UI behavior.

- **Problem / impact:** After the initial session check, the main API wrapper throws on `401` without clearing the current user or leaving the account workspace. Expired or revoked sessions leave controls and account state visible while requests repeatedly fail. Backend authorization still blocks those requests, but the client does not recover cleanly.
- **Evidence:** [Main API wrapper](Web/frontend/src/main.ts#L30), [initial-only session check](Web/frontend/src/main.ts#L273), and separate request handling in [simulation](Web/frontend/src/simulation.ts#L20) and [AI](Web/frontend/src/ai-demo.ts).
- **Fix / completion check:** Centralize authenticated-session failure handling across workspaces: stop polling/media/simulations as appropriate, clear user state, and show sign-in with an expiry message. Revoke a session while each workspace is open and verify recovery on web, Desktop, and Android.

### 09. Email delivery can outlast the client's recovery-request timeout

**Type:** Source-confirmed timeout mismatch; slow SMTP was not exercised.

- **Problem / impact:** Recovery waits for `sendMail()` before returning the OTP cookie and challenge ID. Ordinary frontend and Desktop requests time out after 10 seconds. Slow mail delivery can therefore send a code after the client has abandoned the response that binds that code to its browser. The per-account resend cooldown can then delay a usable retry.
- **Evidence:** [Awaited email and response ordering](Web/backend/src/app.ts#L291), [frontend timeout](Web/frontend/src/request-policy.ts#L8), and [desktop timeout](Desktop/src/policy.cjs#L14).
- **Fix / completion check:** Define bounded mail delivery and challenge-response behavior, with either a reliable queued delivery flow or matching server/client deadlines. Test delivery delayed beyond 10 seconds, delivery failure, and resend during cooldown; ensure a delivered OTP can be used by its intended requester.

### 10. Loading simulations are counted twice against capacity

**Type:** Reproduced with the real admission logic and a stub loader.

- **Problem / impact:** Admission adds `sessions.size` to the count of creations in progress, while `create()` also inserts a loading session into `sessions`. The same load is counted twice. With a global limit of two, a second owner can receive `429` while only one session is loading; the per-owner limit has the same overlap.
- **Evidence:** [Combined counters](Simulation/runtime/runtime.cjs#L64) and [early session insertion](Simulation/runtime/runtime.cjs#L120).
- **Fix / completion check:** Represent reservations and sessions without overlap. Test simultaneous successful and failed creations for the same owner and different owners, and confirm the configured capacity is usable without exceeding it.

### 11. Reloading or switching servers can strand simulation sessions

**Type:** Source-confirmed lifecycle gap.

- **Problem / impact:** Frontend disposal releases a simulation during normal app rendering, but there is no equivalent reload/page-exit release hook. Desktop keeps its runtime across renderer reloads; clearing the backend session cancels media but does not release simulations. A reloaded client loses the run ID, leaving its processes and capacity occupied until idle cleanup, approximately 10–11 minutes later.
- **Evidence:** [Frontend disposal and event hooks](Web/frontend/src/simulation.ts#L73), [Desktop session clearing](Desktop/src/main.cjs#L36), [window-close-only runtime cleanup](Desktop/src/main.cjs#L69), and [idle sweeper](Simulation/runtime/runtime.cjs#L59).
- **Fix / completion check:** Bind runs to a renderer/client lifecycle with explicit cleanup, leases, or reconnection support. Repeatedly reload and switch servers with an active run and verify runtime session count and child-process count return to the expected values.

### 12. Simulation errors leave old metrics, and reset failure can leave the old map

**Type:** Source-confirmed UI defect.

- **Problem / impact:** The advance error path clears the canvas but leaves `sim-metrics` and `sim-groups` populated. The reset error path drops the run reference without clearing the old canvas or metrics. Users can see measurements or signal drawings from a run that no longer exists.
- **Evidence:** [Advance failure](Web/frontend/src/simulation.ts#L42), [reset failure](Web/frontend/src/simulation.ts#L66), and the more complete cleanup already present in [release](Web/frontend/src/simulation.ts#L67).
- **Fix / completion check:** Use one consistent unavailable-state renderer that clears or explicitly labels all previous data. Inject advance and reset failures and confirm no old map, signal state, or metric appears current.

### 13. Invalid advance input destroys the entire simulation session

**Type:** Reproduced using the real native simulation engine.

- **Problem / impact:** `advance` validates the requested seconds inside a `try` whose catch releases the session for every advance error. An invalid input such as `seconds: 6` therefore removes a healthy simulation and its history, even though no engine step was necessary. Input validation errors should not have the same cleanup behavior as a failed engine process.
- **Evidence:** [Advance validation and unconditional error cleanup](Simulation/runtime/runtime.cjs#L79). A controlled run with the real engine confirmed that `seconds: 6` returns `400` and reduces the runtime session count from one to zero.
- **Fix / completion check:** Validate inputs before entering destructive failure handling, or classify errors by whether the engine state became unusable. After an invalid advance request, verify the same run can still export, advance normally, and reset.

### 14. Administrative revocation workflows are incomplete

**Type:** Operational capability gap.

- **Problem / impact:** Database rows support inactive users and disabled devices, but the application exposes account creation and device token rotation without user deactivation, explicit session revocation, device disabling, or cancellation of queued phases. Administrators need direct database intervention for routine incident response or retiring a device. Queued commands also need a way to be withdrawn before execution without changing a latched active timer.
- **Evidence:** [User schema](Web/backend/sql/001_auth.sql#L2), [device schema](Web/backend/sql/004_embedded.sql#L2), [account routes](Web/backend/src/app.ts), and [available device operations](Web/backend/src/embedded.ts#L53).
- **Fix / completion check:** Add audited management operations with last-admin protection and explicit effects on sessions and queued work. Verify disabled devices cannot exchange commands and queued cancellation preserves the firmware's active hold/yellow/clearance contract.

### 15. Expired authorization records have no scheduled retention cleanup

**Type:** Source-confirmed maintenance gap.

- **Problem / impact:** Session and reset expiry are checked when authorizing requests, but there is no periodic removal of expired sessions, resets, or OTPs. Some rows disappear during account-specific operations; abandoned sessions and recovery attempts can remain indefinitely. Completed device commands and recovery contact details also have no documented retention policy.
- **Evidence:** [Authentication tables](Web/backend/sql/001_auth.sql), [recovery records](Web/backend/sql/003_recovery_requests.sql), [device command history](Web/backend/sql/004_embedded.sql), and the deletion paths in [authentication code](Web/backend/src/app.ts).
- **Fix / completion check:** Define retention by record type, add bounded cleanup jobs and useful expiry indexes, and preserve necessary audit history separately. Seed expired and active records, run cleanup, and verify active authorizations and required history survive.

### 16. Device polling grows into an N+1 database workload, including hidden screens

**Type:** Source-confirmed scaling issue.

- **Problem / impact:** Listing devices performs one list query plus two queries per device. Each mounted admin dashboard polls devices and intersections every two seconds. Switching to another workspace keeps the hidden dashboard connected to the DOM, so its polls continue. Multiple viewers and devices can consume the same small database pool used by device exchanges.
- **Evidence:** [Per-device queries](Web/backend/src/embedded.ts#L53), [dashboard polling](Web/frontend/src/traffic.ts#L104), [device polling](Web/frontend/src/embedded.ts#L78), and [pool size](Web/backend/src/db.ts#L5).
- **Fix / completion check:** Batch device summaries/history, paginate where needed, and pause hidden/background polling with an immediate refresh on return. Measure query counts and device-exchange latency with multiple dashboards and a representative device count.

### 17. Database migrations have no version ledger or migration lock

**Type:** Source-confirmed deployment-maintenance gap.

- **Problem / impact:** Every migration run replays four hardcoded SQL files. There is no record of applied versions/checksums or lock against simultaneous migrators. The first SQL file includes role conversion and constraint replacement, so re-running is more than checking table existence. Future schema changes can drift or be partially applied across files.
- **Evidence:** [Migration runner](Web/backend/src/manage.ts#L6) and [authentication migration](Web/backend/sql/001_auth.sql).
- **Fix / completion check:** Add ordered immutable migrations, an applied-version/checksum table, and a database migration lock. Test a fresh database, an upgrade containing existing accounts, a repeated run, and two concurrent migration attempts.

### 18. Full verification depends on manually provisioned services and optional fixtures

**Type:** Repository-level test automation gap.

- **Problem / impact:** Useful unit and integration tests already exist, but integration tests use the configured database rather than provisioning an isolated one. Several policy/model checks skip when generated artifacts are absent. The checked-in application does not provide an automated pipeline that guarantees database, Python, native engine, and client checks all ran. A green subset can therefore omit important integrations.
- **Evidence:** [Database prerequisites](Web/TESTING.md), [fixture-dependent policy tests](Simulation/tests/runtime.test.cjs), [fixture-dependent AI test](Web/backend/src/demo.integration.ts#L13), and package scripts under each component.
- **Fix / completion check:** Provide an isolated test database and deterministic fixture setup in automation. Report skipped checks explicitly and require selected integration/release jobs to fail when their fixtures are missing. Include production cookie/origin behavior and the defects in this backlog in regression coverage.

### 19. Python environments are not reproducibly locked across training and inference

**Type:** Source-confirmed compatibility risk.

- **Problem / impact:** Training pins one Ultralytics version while inference allows a broad major-version range; Torch, Torchvision, ONNX Runtime, and most other Python packages also use ranges without a resolved lock. Two installations can load different dependency combinations, making checkpoint compatibility and results harder to reproduce.
- **Evidence:** [Training dependencies](Train/requirements.txt), [inference dependencies](Web/backend/inference/requirements.txt), [policy dependencies](Simulation/requirements.txt), and [inference setup](Web/backend/inference/manage.mjs).
- **Fix / completion check:** Commit supported resolved environments or constraints and record dependency versions with exported models. Test training-export-load-infer round trips using clean supported environments and the documented CPU/GPU platforms.

### 20. Production hosting and database recovery need a concrete operating procedure

**Type:** Repository-level deployment gap; external infrastructure may already supply parts of this.

- **Problem / impact:** Browser API requests are relative to the frontend origin. Development supplies a Vite proxy, but the production Vite bundle does not contain that server proxy, and the API server does not serve the frontend. A production deployment therefore needs explicit static hosting and `/api` routing. The repository also supplies a persistent development database volume without a documented backup/restore drill, service supervision, or coordinated upgrade/rollback procedure.
- **Evidence:** [Browser request routing](Web/frontend/src/connection.ts#L60), [development proxy](Web/frontend/vite.config.ts), [API server](Web/backend/src/server.ts), [development database](Web/compose.yaml), and [run manual](README.md).
- **Fix / completion check:** Add one supported HTTPS deployment recipe covering static hosting, API routing, trusted proxies, secrets, process restart, migrations, backups, and compatible rollback. Deploy from a clean host and restore a backup into a separate database before treating it as production-ready.

### 21. Health reporting and runtime diagnostics do not expose partial failures

**Type:** Source-confirmed observability gap.

- **Problem / impact:** `/api/health` only checks a database query. Simulation health checks executable existence, and AI health reports a static ready status without indicating a stuck compute operation. The Node AI launcher discards all worker stderr. Operators can receive an overall healthy response while an optional runtime is unusable, and lose the server-side detail needed to diagnose it.
- **Evidence:** [API health](Web/backend/src/app.ts#L470), [simulation health](Simulation/runtime/runtime.cjs#L61), [AI health](Web/backend/inference/app.py#L48), and [discarded stderr](Web/backend/src/demo.ts#L32).
- **Fix / completion check:** Separate liveness from component readiness, report configured/unconfigured/degraded dependencies accurately, and retain bounded sanitized runtime logs with request identifiers. Kill or stall an optional runtime and verify monitoring identifies the affected component without exposing secrets to clients.

## P3 — Optional / dependent on product goals

### 22. The end-to-end camera → classifier → RL → device workflow is unfinished

**Type:** Documented feature gap, not a regression in the working map simulator.

**Implemented demo portion:** An admin can now explicitly link one Native model simulation to one registered Wokwi/ESP32 controller and deploy up to 50 independent server runs. Protocol 2 mirrors Native phases, including startup yellow, Tg, yellow and Tr, and expires stale sources to all-red. The real-camera/classifier input pipeline described below remains separate work. See [fleet setup](Simulation/README.md#fleet-deployment-choices).

- **Problem / impact:** Classification produces labels, the video RL tab only selects files, SUMO training uses simulator observations, and the ESP32 accepts manually queued commands. These are separate working pieces; they do not yet provide automatic camera-driven signal control. The map simulation does execute supported exported policies and should not be described as unimplemented.
- **Evidence:** [Video RL placeholder](Web/frontend/src/ai-demo.ts#L31), [training contract and limitations](Train/README.md), [offline action preview](Train/traffic_training/sumo_env.py), and [future ESP32 adapter contract](Embedded/README.md).
- **Fix / completion check:** If automatic control is a goal, define observation units, camera-to-axis mapping, freshness/confidence handling, compatible policy actions, and a safe adapter to the existing immutable queue. Validate the complete loop in simulation, including missing/stale observations, before adding any hardware execution.

### 23. Official Hanoi feeds and additional camera protocols are not integrated

**Type:** Documented feature gap; relevant only if those sources are a requirement.

- **Problem / impact:** Development uses labelled demo frames unless sources are configured. `ihanoiConnected` is always false. Configured sources support snapshots and MJPEG; HLS, RTSP, and WebRTC are not implemented. The existing authorized HTTP source support is useful, but does not establish a working official Hanoi camera integration.
- **Evidence:** [Camera catalogue response](Web/backend/src/cameras.ts#L20), [accepted media formats](Web/backend/src/cameras.ts#L50), and [camera access/configuration notes](Web/CAMERAS.md).
- **Fix / completion check:** Obtain the required provider interface and feed access, then implement only the necessary provider/protocol adapter. Test actual authorized feeds on all supported clients and verify reconnect, expiry, and cancellation behavior.

### 24. Current test fixtures do not establish traffic-model quality

**Type:** Validation gap for accuracy or traffic-improvement claims.

- **Problem / impact:** The repository provides evaluation tools, but the checked-in inference tests use a tiny untrained classifier, and notebook smoke tests use generated images and short simulations. Those checks establish execution, not reliable traffic classification or improved real-junction control. No independent quality result was established in this review; ignored local outputs were not treated as a published benchmark.
- **Evidence:** [Inference fixture tests](Web/backend/inference/test_inference.py#L1), [notebook smoke runner](Train/scripts/smoke_notebooks.py), and [evaluation guidance](Train/README.md).
- **Fix / completion check:** Before making performance claims, define held-out camera/time splits, per-class targets and calibration, failure cases, and paired multi-seed RL baselines. Store a reproducible evaluation report tied to the dataset, exported artifact, settings, and environment versions.

### 25. Distribution needs release signing and a supported upgrade process

**Type:** Release capability gap; unnecessary for a local debug-only deployment.

- **Problem / impact:** The Android helper builds a debug APK, release signing is not configured in the checked-in Gradle file, and the Electron configuration does not define signing or update publishing. Version/upgrade coordination across the bundled frontend, native simulation runtime, and backend remains manual.
- **Evidence:** [Android build helper](scripts/build-android.mjs), [Android release configuration](Android/android/app/build.gradle#L19), and [Desktop packaging](Desktop/package.json).
- **Fix / completion check:** Define release identities, secure signing outside source control, version increments, distribution/update channels, and client/backend compatibility. Test installing and upgrading signed releases on clean machines/devices while retaining valid user settings.

### 26. Canvas interaction is incomplete for keyboard and assistive-technology users

**Type:** Source-confirmed accessibility gap.

- **Problem / impact:** Selecting a video crop requires a pointer drag; the canvas keyboard handler only supports Escape. Map panning is also pointer-only, and the full visual map state is not available as a navigable text representation. Existing labels, status regions, and zoom buttons help, but do not make these tasks fully keyboard-operable.
- **Evidence:** [Crop interaction](Web/frontend/src/ai-demo.ts#L172) and [map interaction](Web/frontend/src/simulation.ts#L71).
- **Fix / completion check:** Add numeric or keyboard crop controls, keyboard map navigation and inspection, and useful text alternatives for selected entities. Complete crop selection and map inspection using only a keyboard and verify screen-reader announcements.

### 27. Dense files and duplicated client contracts increase maintenance risk

**Type:** Maintainability improvement.

- **Problem / impact:** Several large modules compress whole handlers or UI sections onto single lines, and API shapes are frequently typed as `any`. Endpoint allowlists, timeout rules, media validation, and user/session behavior are maintained separately in TypeScript, Electron, and Java. Changes can drift between platforms and are difficult to review.
- **Evidence:** [Simulation runtime](Simulation/runtime/runtime.cjs), [simulation UI](Web/frontend/src/simulation.ts), [frontend request policy](Web/frontend/src/request-policy.ts), [Desktop policy](Desktop/src/policy.cjs), and [Android media bridge](Android/android/app/src/main/java/com/smarttraffic/android/CameraWebViewClient.java).
- **Fix / completion check:** Apply consistent formatting, split modules around stable responsibilities, introduce typed API contracts, and share or contract-test security-sensitive rules across clients. Preserve the existing routing, native cookie, media-cancellation, and timing regression checks during refactoring.

## Verification performed

| Check | Result |
| --- | --- |
| Backend `npm test` | Passed: 11 tests. |
| Backend `npm run build` | Passed. |
| Frontend `npm test` | Passed: 5 tests. |
| Frontend `npm run build` | Passed. |
| Desktop `npm test` | Passed: 5 tests. |
| Simulation companion test | Passed: 1 test. |
| Selected simulation runtime tests | Passed: 3 tests covering input validation, the real native engine/ownership/reset/cleanup, and saved-signal mode. |
| Recovery response reproduction | Confirmed `200`/`400` account-existence difference using mock database results and actual HTTP routing. |
| Simulation capacity reproduction | Confirmed premature `429` using the actual admission code with a stub loader. |
| Invalid simulation advance reproduction | Confirmed a healthy run is deleted after `seconds: 6`, using the real native engine. |
| PostgreSQL integration setup | Blocked: configured database connection returned `ECONNREFUSED`. No review schema was created and no application data was changed. |
| Training Python tests | Blocked: the existing environment's uv trampoline could not spawn its Python interpreter (`permission denied`, OS error 5). |
| Embedded native timer test | Not completed: the local C++ compiler returned exit code 1 without a diagnostic or executable. This does not establish a firmware defect. |
| Full AI/policy, browser/Desktop UI, Android/device, and live camera suites | Not run in this review. Passing unit/build checks do not establish these integrations. |

The original findings remain a backlog except for the fixes identified in the status table above. P3 feature work should follow explicit product requirements.
