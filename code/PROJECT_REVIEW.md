# Smart Traffic project review

**Verdict:** This is a substantial implementation with a cohesive visual foundation. It demonstrates much of the required technology, but the first-use experience and deployment process still need work before it feels like a polished, easy-to-run AI traffic-control demonstration.

The highest-value improvement is to make the working Native simulation → policy → backend → Wokwi/ESP32 chain visible in one guided experience. The application already implements model-to-device mirroring; that integration does not need to be invented again.

| Criterion | Assessment | Main reason |
| --- | --- | --- |
| Professional appearance | Good foundation | Consistent green/cream identity, clear navigation, shared controls and responsive layouts. |
| Product polish | Mixed | Technical setup, raw identifiers and multiple related workspaces make the experience feel developer-oriented. |
| Ease of first use | Needs improvement | A newcomer needs an account, matching scenario files, a compatible policy, a computation choice and separate device setup. |
| Ease of deployment | Needs improvement | Compose currently starts PostgreSQL only. The application, Native runtime, Python environments and Wokwi connectivity require separate preparation. |
| Fit to the project idea | Good technical fit; presentation needs focus | Native policy inference and four-cluster ESP32 mirroring exist, but the default monitoring screen runs an independent clock-based signal model. |

**What to retain**

- Keep the existing design language. A wholesale visual rewrite would have lower value than improving the demonstration flow.
- Keep `Traffic_Simulation` as the simulation and policy authority. Its instructions identify Native as the current engine; retained SUMO functionality is legacy.
- Keep model inference on the computer/server and use ESP32s as networked simulated signal controllers. This is a valid architecture for this project; the website should explain where each part runs.
- Retain model-contract validation, explicit group mapping, timing/clearance behavior, device freshness labels and failure behavior. These are meaningful engineering strengths.
- Retain advanced import, local execution and fleet tools, with a simpler default path for visitors.

**Prioritized changes**

P0 means essential to the intended demonstration. P1 improves usability and polish. P2 is follow-up validation or maintenance.

1. **P0 — Make the AI demonstration the main destination.**

   The default `Giám sát` workspace presents signal colors calculated from saved server timing. The Native policy workspace and device workspace are separate. A visitor can therefore inspect a functioning dashboard without seeing AI-controlled traffic or the linked ESP32.

   Add an `AI traffic demo` destination containing the map, current controller, key results and linked device status. Offer a clear entry from sign-in and monitoring. Label each source accurately: fixed timing, Native policy output, device-reported output, or unavailable.

   **Done when:** a new visitor can identify the active controller, the affected intersection and its linked ESP32 from one screen. Values on that screen all belong to the same run.

2. **P0 — Ship a ready-to-run, validated scenario.**

   The current simulation starts with manual selection of PNG, `.nodes`, `.signals` and optionally policy/metadata files. The submodule contains maps and test fixtures, but the website has no packaged example-selection flow.

   Provide a default four-group scenario, matching deployment policy and fixed-timing plan. Bundle or version the associated assets together, with their engine/model contract and a small preview. Add a `Load example` action. Keep manual file import under advanced setup. Use a reviewed deployment model for the public demo; regression-test policies are not evidence of trained traffic performance.

   **Done when:** a prepared installation starts a meaningful traffic run without asking the visitor to locate files or understand model export formats.

3. **P0 — Show whether AI improves traffic outcomes.**

   The viewer shows useful counts and per-group queue/wait measurements, and JSON history includes actions. It does not provide a built-in fixed-timing-versus-policy comparison or a clear results summary demonstrating the benefit of AI.

   Add a comparison using the same scenario, arrival demand, seed and simulation horizon. Verify that offered demand matches between runs. Show waiting time, maximum wait, throughput and vehicles still waiting; disclose removed vehicles and unserved demand. Explain what each statistic measures. Avoid deriving an overall average by simply averaging group averages.

   Start with one clear comparison, then offer results across several seeds. State a measured gain only when supported by that evaluation.

   **Done when:** a viewer can answer “what improved, by how much, and under what traffic conditions?” directly in the website.

4. **P0 — Package one supported deployment path.**

   `Web/compose.yaml` provisions the database. The complete demo additionally needs API/frontend builds, migrations, account provisioning, the C++ runtime and Python policy dependencies. Browser-local computation adds a companion process and connection code. The existing Windows CPU dependency lock is useful, but it is not a complete application deployment.

   Provide a root launcher or full Compose setup for the website, API, database and Native/policy runtime. Include initial configuration checks, migrations and a documented first-admin bootstrap. Build/package the Native executable and validate policy dependencies for the chosen deployment platform. For a hosted website demo, default to the already-supported server computation path; offer local computation as an explicit advanced choice.

   Add readiness checks for the database, Native executable and an actual policy load/inference. Serve the frontend and API through one configured public origin.

   **Done when:** someone can follow a short quick-start on a clean supported machine without manually coordinating several development terminals or discovering missing ML dependencies during the demo.

5. **P0 — Guide Wokwi setup and verify connectivity before starting.**

   Enrollment, one-time Serial JSON, controller modes and simulation linking are already implemented. They remain a multi-screen process involving an external simulator and network configuration.

   Offer a guided sequence: choose/create device → open the maintained Wokwi project/template → copy private Serial configuration → wait for its first report → map signal groups → start the linked run. Provide a clear public-backend versus private-gateway choice and a connection test. Keep one intersection/device as the default demonstration; put fleet deployment in advanced controls.

   Wokwi's public gateway cannot reach a local network. Its private gateway can reach local services through `host.wokwi.internal` and currently requires a paid plan. Make those prerequisites explicit before the user chooses a setup path. [Official Wokwi networking documentation](https://docs.wokwi.com/guides/esp32-wifi).

   **Done when:** a user sees a confirmed device report before linking, and network setup failures explain the next corrective step.

6. **P1 — Make AI decisions and device outputs understandable.**

   The current device summary displays mirror phases as numeric lists such as `0,1,2,0`, alongside a run UUID and group numbers. The main simulation view does not provide a decision timeline.

   Display four named lamp clusters with color plus text, the policy's latest requested action, the controller's effective phase and any pending clearance. Show the actual observed queue classes/ages alongside the action. Distinguish policy requests from timing constraints or controller overrides; do not invent a causal explanation from a model score.

   Place expected simulation phases and device-reported phases together. Include report age, link state and an explicit reason for an all-red state. Explain simulated time versus real report time, including transmission delay.

   **Done when:** a nontechnical viewer can follow a decision through to the reported LEDs and understand whether a mismatch is expected timing, stale reporting or a failed link.

7. **P1 — Improve the simulation screen's visual hierarchy.**

   The current 390 px browser layout places headings, explanatory text, a warning-colored note and expanded setup above the map. The identity is consistent, but the most interesting part of the project is initially out of view. Routine simulation guidance also occupies the same visual language as warnings.

   Lead with a scenario preview or loaded map, a compact start action and a small set of meaningful result cards. Use one primary action for the current step. Move detailed contracts, file formats and connection instructions into contextual help. Reserve warning treatments for conditions requiring attention. Make the setup steps reflect actual readiness.

   Give the map a clear legend, readable signal-group labels and optional camera/queue overlays. Default node IDs and other editing/debug details to an advanced view. On desktop, use the space beside the map for decision/device status; on phones, stack those panels beneath it.

   **Done when:** the first screen shows what the demo will do, while the prepared/running screen prioritizes traffic and results over configuration.

8. **P1 — Correct misleading and technical interface copy.**

   A confirmed example is `updateComputation()` in `Web/frontend/src/simulation.ts`: local mode says computation is on this computer, then says a persistent run continues on the server after leaving the screen. That server-lifecycle sentence appears in both branches. Local and server lifecycles differ.

   Fix that message. Use consistent Vietnamese product language for “run”, “policy” and “model”, with technical names available in details. Put long UUIDs and engine contracts in an inspector/copy action. Render mirror phase codes as named signal states. Use a short explanation of the complete architecture at the demo entry.

   **Done when:** ordinary operation does not require understanding Native contracts, raw phase codes or UUIDs, and lifecycle instructions match the selected execution mode.

9. **P1 — Focus the project presentation and provide a visitor path.**

   Camera observation, video classification, map policies, account administration, desktop/Android clients and legacy training tools create a broad project. Video classification is a separate experiment; it is not the observation source of the current Native policy run. The video-RL placeholder is already tucked into a roadmap disclosure, which is appropriate.

   Make the primary journey scenario → AI control → ESP32 output → measured result. Present camera/video experiments as optional labs and account administration as supporting functionality. Explain that the Native policy receives simulator-derived camera queue measurements; real-camera integration is not required to demonstrate this project idea.

   Add a short project overview before the account gate, and consider a restricted viewer or isolated demo session for assessors. Preserve authorization around provisioning, model uploads and control operations.

   **Done when:** an unfamiliar assessor understands the project and can view the prepared demonstration without first becoming its system administrator.

10. **P1 — Reconcile the documentation with the implementation.**

    The root README still instructs users to apply “all four migrations”, while six numbered SQL files exist. `Web/README.md` lists three migrations in its setup section and retains older controller descriptions, including a six-LED reference, while the current circuit has four three-lamp clusters. Some browser-runtime descriptions predate the server-computation option.

    Create one short supported website-demo quick-start. Align the root, Web, Simulation and Embedded manuals with it, and keep specialist desktop/Android/training instructions separate. State the Native submodule/model versions used by the packaged scenario. Record measured model results and deployment limitations with the release.

    **Done when:** a fresh setup following the short guide reaches the same demonstrated system, without contradictory migration, execution or circuit instructions.

11. **P2 — Validate the complete presentation under realistic conditions.**

    Retain the existing automated tests and add a release rehearsal with the actual chosen trained policy and Wokwi project: fresh setup, start, pause, disconnect, reconnect and restart. Measure visible delay between Native phases and ESP32 reports. Keep result correctness and understandable failure states as acceptance criteria.

    Test a small real policy workload before advertising larger fleets. The documented 50-run regression uses small untrained fixtures and establishes functional capacity; it is not a trained-model or 50-Wokwi real-time performance benchmark. The 100 ms mirror polling interval also makes request load part of capacity planning.

    Check the actual target browser/device, keyboard use and screen-reader behavior. The Electron-based browser-layout checks are useful but do not establish Firefox/Safari or physical-phone compatibility.

    **Done when:** a prepared demonstration runs repeatably on the intended presentation machine and failures remain understandable to its audience.

**Review evidence and limits**

- Read the frontend, deployment scripts, simulation adapter/runtime, firmware documentation and current submodule guidance.
- Built both web projects successfully; frontend/backend unit suites passed all 19 tests.
- Passed all 25 Native runtime/lifecycle tests with no skips, including actual TorchScript/ONNX inference using exported test fixtures, current camera clocks, metadata validation and reset behavior. The firmware checks also passed for mirror leases/phases/replays and strict timing/clearance/offline behavior. These checks establish functional behavior, not trained-policy traffic improvement.
- Re-ran the repository's responsive design checks successfully for native desktop and browser-fetch modes. They cover six workspaces at 320/390/600/768/1024/1360 CSS px, 200%/400% zoom, touch targets, navigation, drafts, theme and offline handling. The native check also loaded, stepped, reset and released a real C++ simulation.
- Inspected the refreshed desktop/mobile UI captures. Those design checks use synthetic account/device data; they do not prove a live Wokwi connection.
- Confirmed that the existing backend Python environment imports NumPy, PyTorch and ONNX Runtime. This demonstrates local availability, not a reproducible clean-machine deployment.
- No trained-policy performance claim or live Wokwi behavior was verified in this review. The changes above distinguish existing implementation from presentation gaps and proposed additions.

Key implementation references: [workspace navigation](D:/whateveraboutit/smart_parking/code/Web/frontend/src/workspaces.ts), [independent monitoring dashboard](D:/whateveraboutit/smart_parking/code/Web/frontend/src/traffic.ts), [Native simulation viewer](D:/whateveraboutit/smart_parking/code/Web/frontend/src/simulation.ts), [simulation/device linking](D:/whateveraboutit/smart_parking/code/Web/frontend/src/simulation-fleet.ts), [device reporting UI](D:/whateveraboutit/smart_parking/code/Web/frontend/src/embedded.ts), [shared runtime](D:/whateveraboutit/smart_parking/code/Simulation/runtime/runtime.cjs), [deployment Compose file](D:/whateveraboutit/smart_parking/code/Web/compose.yaml), and [firmware/setup manual](D:/whateveraboutit/smart_parking/code/Embedded/README.md).

**Suggested implementation order:** deliver items 1–3 together as the core demonstration; complete items 4–5 so another person can run it; then finish the copy, visual hierarchy and presentation validation. The existing visual identity and Native/ESP32 integration are worth building on.
