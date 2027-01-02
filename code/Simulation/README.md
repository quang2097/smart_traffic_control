# Shared traffic simulation runtime

## Prepared website demonstration

Start with the [supported website quick-start](../DEMO_QUICKSTART.md) for the packaged scenario, approved-policy setup, server computation and comparison methodology. Browser execution now defaults to the server; select local computation explicitly for the companion instructions below. The packaged four-group scenario is version 1.0.0 from Native revision `9387d70fd0029dbc5ba3d0727c7a45ad190dd1fb`.

### Recorded reward profiles

Policy loading preserves the export's reward version and positive recorded scales. `sum_max_wait_v3` exports with `max_wait_scale_s: 6` are supported; the older Python helper's hard-coded 10-second check is adapted when staging the loader. Formula, population, discounting, camera/group bindings and embedded/sidecar consistency checks remain enforced. The model's `controller.switch_penalty` is forwarded to Native instead of silently using zero. `state.nativeRewardProfile` and the viewer's technical inspector report the executable's actual reward version, scales and switch penalty; the manifest fingerprints the training header and deployment validator too.

For the checked-in Native source, `sum_max_wait_v3` uses camera-visible stopped-vehicle seconds plus integrated squared maximum-wait urgency with a 6-second scale, and subtracts the recorded switch penalty per actual switch. This differs from `mean_max_wait_v2`, which also has a mean-wait term. Deployment inference does not retrain the model or change its objective. A historical export may record different scales; inspect both its embedded contract and the effective Native profile when comparing reward scores.

To diagnose an existing deployment file without changing it:

```powershell
node scripts/check-simulation-policy.cjs D:/cql_weights_v3_run5/traffic_policy.pt
node scripts/check-simulation-policy.cjs D:/cql_weights_v3_run5/traffic_policy.onnx --shared
```

Run these commands from `code` after `npm --prefix Simulation run build`. They load the prepared four-group scenario, advance 30 simulated seconds, print both reward contracts and release their workers. Use a model matching this scenario's camera bindings. A backend/companion/Desktop process already running must be restarted after rebuilding the runtime.

Sign in as an administrator and open **Mô phỏng bản đồ** on web, Desktop or Android. Select the **PNG map**, **.nodes network** and matching **.signals** companion saved by `submodule/Traffic_Simulation`. There is no map editor here. The viewer shows the imported map, nodes, vehicles, signal colors and live group queue/wait metrics. Pan, zoom, play, pause, step, reset with the same seed, or export results as JSON.

## Where computation runs

| Client | Simulation and policy inference |
| --- | --- |
| Electron Desktop | Local C++ child process and local Python policy worker, through the isolated IPC bridge |
| Desktop browser | Server by default; optional local companion at `http://127.0.0.1:8766` |
| Android | The configured backend's authenticated `/api/simulation/*` routes; the phone renders returned state |

Browser/Android default to server computation. Desktop defaults to local computation; **Tính toán mô phỏng** also offers the server. Inputs remain local in local mode and are uploaded in server mode. An explicit admin link can mirror a model run to one registered Wokwi/ESP32 demo controller.

## Fleet deployment choices

Apply backend migrations with `npm run db:migrate` in `Web/backend`, including `006_simulation_fleet.sql`, then restart the backend. In the admin dashboard open **ESP32 · Bộ điều khiển Wokwi** and use **Tạo nút giao và ESP32** to register each traffic system in one step. Choose its controller mode at enrollment and paste the one-time Serial JSON into that board. Existing devices retain queue mode. Give every board its own device ID and token. The searchable device panel displays 10 systems per page.

- **Connected controllers** can use their individual queues. To mirror a loaded local or server run, select an existing device under **Đầu ra ESP32** and click **Gửi trực tiếp đến ESP32**. A queue device with current firmware can follow two groups once its commands finish. Use **Ngắt liên kết** to return to manual commands and the default timer.
- **Independent AI simulations:** choose **Máy chủ**, load a model scenario, leave it paused, open **Triển khai demo**, refresh the device list, select up to 50 unlinked mirror devices and use **chạy model độc lập**. The template becomes the first run; the remaining systems get cloned scenarios, independent Native processes, seeds, clocks and policy decisions. All selected links are prepared before playback. A preparation failure removes the new links and clones.

The group field uses 1-based Native group numbers in local lamp order, for example `1,2,3,4` for the current four-group map. Choose 1–4 distinct groups within the run. Unused lamp groups stay red. Each device and run can have only one link; unlink before replacing it. Use the dashboard to remove any existing link. Queue and mirror modes use separate firmware/API protocols.

Server runs started with **Phát** or fleet deployment persist outside the viewer until completion, explicit release, backend shutdown or a runtime failure. Refresh **Run máy chủ của bạn** to inspect, pause, resume or release them. Paused/completed runs expire after 10 idle minutes unless a viewer maintains their heartbeat. Local runs retain their client lease and stop on viewer disposal. A backend restart does not restore running simulations; remove stale links and link new runs explicitly.

Mirror mode sends the current Native phases, preserving the model contract's Tg/yellow/Tr logic instead of converting it to 10–180 second queue commands. Devices poll at 100 ms; the source has a maximum 5-second lease. Pause, completion, unlink, source failure or rejected credentials produce all red. Linked local playback uses 0.1 simulated seconds per tick at 1×; server playback uses independent 0.1-second ticks and slows virtual time when busy. Network latency can delay or miss a short displayed phase; this is a Wokwi demonstration, not synchronized physical signal control.

A single backend process owns live jobs and snapshots. Do not load-balance these routes across independent backend processes without shared routing/state. Repeated credentials and last-seen writes are cached for at most one second; API unlink, disable and token rotation invalidate the device cache immediately. Real-time throughput depends on scenario size, model size and host resources. The 50-run regression uses a small untrained current-trainer ONNX fixture and five vehicles per run; it establishes functional capacity, not a benchmark for full trained workloads. Identical model artifacts share weights; different artifacts consume additional model memory.

`node scripts/test-simulation-embedded.mjs --fleet-only` runs the 50-system integration against a fresh temporary PostgreSQL cluster using an existing Native build and fixtures. The full test runner includes it automatically.

## Build and dependencies

Initialize the repository's existing `submodule/Traffic_Simulation` checkout. From `code/Simulation`:

```powershell
npm run build
```

Requires Node.js, CMake 3.20+, and a C++17 compiler. On Windows, the script detects the installed MSYS2 UCRT64 GCC/Ninja tools; otherwise use a configured compiler environment such as a Visual Studio developer terminal. On Linux, install the PNG development library as required by the submodule. Builds go into `.build`; the headless executable, policy bridge and upstream Python helper modules are staged into `dist`. No edits or builds are made in the submodule checkout. Rebuild after updating it; the adapter fails explicitly if its expected training-runner structure changes.

Saved-signal mode needs only the native executable. Policy mode additionally needs Python with NumPy, PyTorch and ONNX Runtime:

```powershell
npm run setup:python
```

This uses `uv` to create a Python 3.12 environment in `Simulation/.venv`. On Windows x86-64 it syncs the complete CPU profile from **requirements-windows-cpu.lock**, verifies package hashes and includes ONNX fixture-export dependencies. That profile was installed into a fresh Python 3.12.14 environment and checked with real TorchScript/ONNX export/load/execute tests. `constraints-windows-cpu.txt` records its resolved versions; regenerate the lock with `uv pip compile requirements-test.txt --constraint constraints-windows-cpu.txt --python-version 3.12 --python-platform x86_64-pc-windows-msvc --generate-hashes --output-file requirements-windows-cpu.lock`. Other platforms keep the existing `requirements.txt` installation path; they need separately validated locks before claiming the same reproducibility. Training and backend image inference have separate environments.

Alternatively set **TRAFFIC_SIM_PYTHON** to an existing compatible interpreter's absolute path. During repository development, the runtime also detects the existing backend inference or Train environments, using the appropriate Windows or Unix interpreter path. The local machine needs these dependencies for desktop/browser policy execution; the server needs them for Android policy execution. Policy-loaded simulation exports include the actual Python, platform and NumPy/PyTorch/ONNX Runtime versions under `policyContract.runtime`.

Desktop's `npm run pack` and `npm run dist` build and package the headless executable, Node runtime and policy loader. Python and its ML packages remain an explicitly installed dependency for policy mode in the packaged app; set `TRAFFIC_SIM_PYTHON` on that machine. The package does not need the source submodule to run saved-signal simulations. `npm start` during development uses the already-built runtime.

## Desktop browser companion

From `Simulation` run:

```powershell
npm start
```

Paste the terminal's connection code into the simulation panel and check the connection. The companion binds only to **127.0.0.1:8766** and requires this code for every request. The code stays in the current panel's memory and is not stored in local storage. Leave the companion running while using the browser viewer.

The default permitted page origins are `http://localhost:5173` and `http://127.0.0.1:5173`. For a deployed desktop website, set **SIMULATION_WEB_ORIGINS** to the exact comma-separated page origins before starting the companion. Browser local-network permission, when requested by the browser, is also required. HTTPS web pages still call the trustworthy loopback address; browser/network policy may restrict that access. Desktop IPC does not need this companion or browser permission. A companion connection failure is displayed; computation does not fall back to the remote server.

## Training-notebook formats and timing

Use **traffic_policy.pt** (TorchScript) or **traffic_policy.onnx** from the updated submodule's deployment export. The new **train 12102026.ipynb** / `native_training_20261210.py` workflow exports the shared camera/group attention network (`native-20261210-v2`); the older classification/notebook architectures remain loadable. Both formats use the upstream policy loader and bundled Python helpers. The trainer's `training_state.pt` is a resume checkpoint: select the deployment policy rather than that checkpoint. Raw state dictionaries and the separate `Train` folder's PPO `.zip` models use incompatible contracts and are rejected. Only load trusted deployment models.

The current camera contract uses **2*C + 5*G** raw inputs: camera classes in signal-ID order, then the same cameras' queue ages, followed by phase/phase age/Tr remaining/Tg remaining/time since green for each group. Eight cameras and four groups use 36 inputs. The adapter supplies the native action mask and preserves inactive timer `-1` and completed-clearance marker `0`. Selection happens after the complete Tg → yellow → Tr pipeline; Hold is forbidden during late selection. Models normalize their own inputs. Legacy two-group, 28-feature exports remain supported.

Camera age follows the Native training contract: **time since the last class change**, including the `none` class. Every transition between none/short/moderate/long resets that camera's clock; a signal phase change alone does not. Every camera has an independent clock, advanced only by simulated time; inference latency does not add time. The integration does not substitute continuous occupied time for this model input.

The viewer shows each camera's class, class age and last class-change time. Frames and exported history include `cameras`, `cameraQueueAgeRule: "class_age_v1"`, `queueAge` and `queueChangedAt`. These measurements come directly from the same Native tracker that constructs policy inputs. The build runs a regression check covering all class transitions, stable empty periods, phase changes and independent camera clocks before staging the engine.

New exports embed a schema-1 deployment contract in TorchScript or ONNX. The app restores its controller timing, thresholds, decision interval, group order and open-junction cleanup settings. The form displays the effective settings and the new architecture version after loading. An optional JSON sidecar must agree with the embedded contract. The new trainer's `model_meta.json` wrapper is accepted and its inner deployment contract is validated; older normalization-only `model_meta.json` files remain informational. Normalization executes inside the exported model and is never applied twice.

The model's group count and ordered physical camera ID/group bindings must match the imported scenario. Optional group overrides use IDs 0-63 in stable signal-ID order. Otherwise the engine uses groups stored in `.signals`, falling back to OUT directions. Signal format 9 camera calibration and earlier file formats are handled by the original native loader. Scale and vehicle demand/speed settings still need to match the intended scenario.

Saved-signal mode runs the imported timing plan without the RL hold controller. Both modes show metrics for every group. Removed open-junction vehicles are reported separately from completed trips. Rendering does not submit extra policy actions, bypass clearance, or record partial frames as training transitions.

The build now targets submodule revision `9387d70`. `dist/runtime-manifest.json` records the runner, loader, camera measurement and new trainer source hashes, the measurement rule, and the source revision. Adapter anchors tolerate C++ whitespace changes and fail if a semantic hook is missing or ambiguous. Building also runs a native camera-clock regression for severity changes, empty/reset behavior, phase changes and independent cameras. Rebuild after a submodule update and restart the backend/companion/Desktop to replace existing sessions. Desktop packaging copies the complete policy helper bundle. Browser and Desktop computation remains local; Android uses the backend's copy of the same runtime.

Networks must already have valid, explicit lane exits and spawn nodes, as required by the original program. An invalid or mismatched map/network/signal set produces the original engine's validation error. This integration uses the submodule's **Native engine**, not its optional SUMO UI.

## Resources, lifecycle and exports

Server simulation endpoints require an active admin session and existing origin protection. Simulation IDs are scoped to the authenticated account; another account cannot step, reset, export or release them. The backend allows at most 50 active/starting sessions globally and per account, counted once throughout loading, execution and cleanup. Local runtimes retain four global slots and two per account. Invalid advance input returns 400 while preserving the run/history; native or policy execution failures release an unusable run.

UI imports carry a random client ID. Page exit, normal disposal, server changes and logout release that client's nonpersistent runs and cancel pending creation. Server Play explicitly detaches a run from its viewer so it can continue independently. Electron also releases runs independently on renderer navigation/crash and session clearing. Every 15 seconds the UI refreshes its run's two-minute lease; a 15-second sweep releases suspended/abandoned clients when exit cleanup could not arrive. Legacy API callers without client IDs retain the ten-minute idle timeout. Backgrounding and switching workspaces pause local advancement; independently playing server jobs continue. A visible authenticated client checks account expiry every 30 seconds and on app return; a 401 disposes workspaces and returns to sign-in. Errors clear the map, metrics, signal groups and text inspector together.

Restoring a page from browser history's page cache reloads it to revalidate the session and remount disposed workspaces.

On the map, use arrow keys to pan (Shift for a larger step), +/− to zoom and Home to fit. The text inspector lets keyboard/screen-reader users inspect any signal, network node or vehicle by type and number. Simulation readiness performs a native protocol startup probe with a five-second bound and reports dead session processes; backend `/api/health` includes this optional component separately from the database.

Imports are bounded: PNG up to 12 MB and 4096 × 4096, `.nodes` up to 2 MB/20,000 nodes/50,000 connections, `.signals` up to 1 MB/1,024 signals, deployment model up to 100 MB. At most 1,000 vehicles are simulated/drawn. Playback speed is a wall-clock target subject to engine/network performance, with at most five simulated seconds per request.

Before parsing an import the backend reserves the route's full body allowance against a shared 256 MiB model/simulation budget and a one-upload-per-account limit. Large JSON uploads therefore serialize across accounts at the current route sizes; overload returns 429 with Retry-After while account/device endpoints remain available. Compressed upload bodies are rejected. A disconnected client retains its reservation until ongoing processing stops. The loopback companion admits one import at a time and limits non-import requests to 2 KiB. Files still use bounded base64 JSON; the byte budget is not an operating-system memory limit.

**traffic-simulation.json** records selected input filenames, settings/seed, controller, the latest state, and approximately one metric sample per simulated second, including camera measurements and their timing rule. It does not embed the input/model binaries or retrain the policy. Keep the original files alongside it to reproduce a run. The submodule training runner's internal recorder still executes, but its temporary files are removed with the session; the adapter suppresses partial-step transitions, including recorder finalization during mid-run reset. This viewer is not a replacement for the submodule's training-dataset export workflow.

## Verification

For automated simulation/device verification, install the backend/client Node dependencies, a C++17 compiler, PostgreSQL server binaries and Python 3.12. On Windows x86-64, `npm run setup:python` installs the hash-checked CPU profile; elsewhere include `Simulation/requirements-test.txt` for fixture export. Run from `code`:

```powershell
$env:TEST_POSTGRES_BIN = 'C:\path\to\postgres\bin' # omit if initdb/postgres/pg_ctl are on PATH
$env:TRAFFIC_SIM_PYTHON = 'C:\path\to\python.exe' # optional; detects Simulation or backend inference venv
node scripts/test-simulation-embedded.mjs --ui --stress-uploads
```

This creates and removes a temporary loopback PostgreSQL cluster and ignores the existing `DATABASE_URL`. It builds the engine, generates the untrained TorchScript/ONNX fixtures, requires every fixture (`SIMULATION_REQUIRE_FIXTURES=1`), and runs capacity/lifecycle/native/policy/ESP32 timer/API tests. `--ui` adds account UI and both local simulation paths, including injected advance/reset failures, keyboard inspection, hidden polling, reload, session clearing and expiry cleanup with process-count checks. `--stress-uploads` adds a full 180 MiB JSON buffering trial and simultaneous admission rejection; `--uploads-only` runs that trial against an existing native build without repeating the engine/policy/timer/API suite. Physical hardware and a live Wokwi gateway are separate checks. Run PlatformIO in `Embedded` to compile the firmware.

```powershell
# Prepare untrained legacy and current notebook test exports:
../Web/backend/inference/.venv/Scripts/python.exe tests/make_policy_fixture.py
npm test
```

Fixture export additionally requires the `onnx` Python package. Tests cover real motion, deterministic reset, file validation, account ownership, exact-origin/pairing-code protection, real legacy/current TorchScript and ONNX inference, three-group late selection, camera binding validation, restored deployment timing and cleanup. Model-format tests explicitly report skipped fixtures if they have not been generated; random test policies are not trained traffic models.

Against a migrated disposable database, run `src/simulation.integration.ts` through the backend's test runner. From Desktop, run **npm run test:simulation** and **npm run test:simulation-web**. They verify actual UI file loading, the notebook export, playback, reset and release, and assert zero simulation sessions on the remote account server. With the current debug APK in a disposable emulator, Android's **npm run test:simulation** checks native session cookies, file upload, real server computation, background pause, reset and logout resource cleanup. These commands use the existing `DATABASE_URL` test-database convention.
