# Shared traffic simulation runtime

Sign in as an administrator and open **Mô phỏng bản đồ** on web, Desktop or Android. Select the **PNG map**, **.nodes network** and matching **.signals** companion saved by `submodule/Traffic_Simulation`. There is no map editor here. The viewer shows the imported map, nodes, vehicles, signal colors and live group queue/wait metrics. Pan, zoom, play, pause, step, reset with the same seed, or export results as JSON.

## Where computation runs

| Client | Simulation and policy inference |
| --- | --- |
| Electron Desktop | Local C++ child process and local Python policy worker, through the isolated IPC bridge |
| Desktop browser | Local companion at `http://127.0.0.1:8766`; it never substitutes the account server for local execution |
| Android | The configured backend's authenticated `/api/simulation/*` routes; the phone renders returned state |

The simulation is offline and never sends device/ESP32 or physical traffic-light commands. Android uploads selected scenario/model files to its configured server. Desktop and desktop browsers keep those simulation inputs on the user's computer. Account authentication still uses the existing backend.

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

This uses `uv` to create a Python 3.12 environment in `Simulation/.venv` and install `requirements.txt`. Alternatively set **TRAFFIC_SIM_PYTHON** to an existing compatible interpreter's absolute path. During repository development, the runtime also detects the existing backend inference or Train environments, using the appropriate Windows or Unix interpreter path. The local machine needs these dependencies for desktop/browser policy execution; the server needs them for Android policy execution.

Desktop's `npm run pack` and `npm run dist` build and package the headless executable, Node runtime and policy loader. Python and its ML packages remain an explicitly installed dependency for policy mode in the packaged app; set `TRAFFIC_SIM_PYTHON` on that machine. The package does not need the source submodule to run saved-signal simulations. `npm start` during development uses the already-built runtime.

## Desktop browser companion

From `Simulation` run:

```powershell
npm start
```

Paste the terminal's connection code into the simulation panel and check the connection. The companion binds only to **127.0.0.1:8766** and requires this code for every request. The code stays in the current panel's memory and is not stored in local storage. Leave the companion running while using the browser viewer.

The default permitted page origins are `http://localhost:5173` and `http://127.0.0.1:5173`. For a deployed desktop website, set **SIMULATION_WEB_ORIGINS** to the exact comma-separated page origins before starting the companion. Browser local-network permission, when requested by the browser, is also required. HTTPS web pages still call the trustworthy loopback address; browser/network policy may restrict that access. Desktop IPC does not need this companion or browser permission. A companion connection failure is displayed; computation does not fall back to the remote server.

## Training-notebook formats and timing

Use **traffic_policy.pt** (TorchScript) or **traffic_policy.onnx** exported by the submodule's training notebooks. Both formats use the original upstream policy loader and bundled Python helpers. Raw state dictionaries and the separate `Train` folder's PPO `.zip` models use incompatible contracts and are rejected. Only load trusted deployment models.

The December 8 update supports 2-64 group slots, including per-camera queue classes/clocks, time since each group's last green, and late green selection after the full Tg/yellow/Tr clearance. The adapter supplies the selected schema's exact feature order and signed timers, and passes the native action mask to inference. Hold is forbidden during late selection. Legacy two-group, 28-feature exports remain supported.

New exports embed a schema-1 deployment contract in TorchScript or ONNX. The app restores its controller timing, thresholds, decision interval, group order and open-junction cleanup settings. The form displays the effective settings after loading. An optional JSON sidecar must agree with the embedded contract; older normalization-only `model_meta.json` files remain informational. Normalization executes inside the exported model and is never applied twice.

The model's group count and ordered physical camera ID/group bindings must match the imported scenario. Optional group overrides use IDs 0-63 in stable signal-ID order. Otherwise the engine uses groups stored in `.signals`, falling back to OUT directions. Signal format 9 camera calibration and earlier file formats are handled by the original native loader. Scale and vehicle demand/speed settings still need to match the intended scenario.

Saved-signal mode runs the imported timing plan without the RL hold controller. Both modes show metrics for every group. Removed open-junction vehicles are reported separately from completed trips. Rendering does not submit extra policy actions, bypass clearance, or record partial frames as training transitions.

The build was checked against submodule revision `4e714fd` (December 8, 2026). `dist/runtime-manifest.json` records source hashes and, when Git is accessible, the source revision for each build. Rebuild the runtime after a submodule update; Desktop packaging copies the complete policy helper bundle. Browser and Desktop computation remains local; Android uses the backend's copy of the same runtime.

Networks must already have valid, explicit lane exits and spawn nodes, as required by the original program. An invalid or mismatched map/network/signal set produces the original engine's validation error. This integration uses the submodule's **Native engine**, not its optional SUMO UI.

## Resources, lifecycle and exports

Server simulation endpoints require an active admin session and existing origin protection. Simulation IDs are scoped to the authenticated account; another account cannot step, reset, export or release them. The server allows at most four active/starting sessions, two per account. Local runtimes have their own limits. Idle sessions expire after ten minutes. Closing a run releases child processes and temporary uploaded files. Normal logout releases the run before revoking authentication; abrupt disconnection uses idle expiry. Backgrounding and switching workspaces pause advancement, and returning requires Play.

Imports are bounded: PNG up to 12 MB and 4096 × 4096, `.nodes` up to 2 MB/20,000 nodes/50,000 connections, `.signals` up to 1 MB/1,024 signals, deployment model up to 100 MB. At most 1,000 vehicles are simulated/drawn. Playback speed is a wall-clock target subject to engine/network performance, with at most five simulated seconds per request.

**traffic-simulation.json** records selected input filenames, settings/seed, controller, the latest state, and approximately one metric sample per simulated second. It does not embed the input/model binaries or retrain the policy. Keep the original files alongside it to reproduce a run. The submodule training runner's internal recorder still executes, but its temporary files are removed with the session; this viewer is not a replacement for the submodule's training-dataset export workflow.

## Verification

```powershell
# Prepare untrained legacy and current notebook test exports:
../Web/backend/inference/.venv/Scripts/python.exe tests/make_policy_fixture.py
npm test
```

Fixture export additionally requires the `onnx` Python package. Tests cover real motion, deterministic reset, file validation, account ownership, exact-origin/pairing-code protection, real legacy/current TorchScript and ONNX inference, three-group late selection, camera binding validation, restored deployment timing and cleanup. Model-format tests explicitly report skipped fixtures if they have not been generated; random test policies are not trained traffic models.

Against a migrated disposable database, run `src/simulation.integration.ts` through the backend's test runner. From Desktop, run **npm run test:simulation** and **npm run test:simulation-web**. They verify actual UI file loading, the notebook export, playback, reset and release, and assert zero simulation sessions on the remote account server. With the current debug APK in a disposable emulator, Android's **npm run test:simulation** checks native session cookies, file upload, real server computation, background pause, reset and logout resource cleanup. These commands use the existing `DATABASE_URL` test-database convention.
