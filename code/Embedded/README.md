# ESP32 traffic controller — Wokwi simulation

This project drives four groups of three LEDs. Admin enrollment selects either the existing two-direction strict queue or a Native model simulation mirror. It is a **simulation controller**, not a certified controller for public-road signal hardware.

For the website demonstration, start with [the supported quick-start](../DEMO_QUICKSTART.md). **Quản lý → Bộ điều khiển ESP32** guides network selection, downloads of the five maintained template files and private Serial setup. In **Mô phỏng giao thông**, load a server scenario, select the board and click **Kết nối Wokwi**. The app waits for the first fresh report and automatically links the board to that run. The fixed-timing example and AI model runs both work. Canceling the wait or disconnecting prevents automatic reconnection until you request it again.

## Native model demo mode

Use the admin **Tạo nút giao và ESP32** form with **Mô phỏng Wokwi · theo pha mô phỏng**. The Serial JSON includes `"mode":"simulation_mirror"`; firmware saves the mode with the device credential. In **Mô phỏng giao thông**, choose server computation and load the example or a policy, then use **Kết nối Wokwi**. Clusters A–D default to groups `1,2,3,4`; setup details allow 1–4 distinct Native groups. Advanced local links and independent model fleet deployment remain available. See [fleet setup](../Simulation/README.md#fleet-deployment-choices).

The board polls `/api/embedded/mirror/exchange` every 100 ms. Protocol 2 returns `snapshot:{linkId,runId,seq,phases:[0,1,2,0],simulationTime,playing,leaseMs}` or `null`. Phase codes are 0 red, 1 yellow, 2 green; only one group may be green, with no simultaneous yellow. Native startup may show yellow on several groups before all red. Sequence checks reject older or changed duplicate snapshots. A null/invalid response, Wi-Fi failure or expired source lease immediately sets all groups red. The source lease is at most five seconds. Pause, completion, disable and unlink lead to all red. Model phases follow Native Tg/yellow/Tr and simulated time, subject to network latency; the 10–180/3/2 queue timer is not applied to model snapshots.

Modes are fixed at registration and cannot be mixed by their API endpoints. The existing intersection-only registration form defaults to queue mode. Create a new demo system for mirror mode. Reconfiguration requires all-red. In queue mode groups 3 and 4 remain red.

## Strict timing contract

In queue mode an admin queues `{redAxis, redSeconds, requestId}`. `redAxis` is `north_south` or `east_west`; the other axis is green during the hold. `redSeconds` is an integer 10–180. Once a hold starts, its deadline is latched against the ESP32 monotonic clock. Incoming commands, changed server timing, HTTP latency and Wi-Fi loss cannot shorten, extend or restart that hold. The device polls the server on a separate FreeRTOS core; the GPIO/timer loop never waits on HTTP.

At expiry the previously green direction gets **3 seconds yellow**, then **2 seconds all-red**, then the opposite direction's next hold starts. These clearance intervals are additional to `redSeconds`. The red lamp can therefore remain on longer than the requested hold during clearance or offline waiting; `redSeconds` describes the red/green hold phase, not the full uninterrupted electrical red-lamp interval. Directions must alternate, so a second command cannot silently extend the same movement.

The server stores immutable commands and accepts an idempotency UUID (`requestId`) for retries. The ESP32 buffers one next command, rejects changed duplicates/replays, and never recalculates an active deadline. A pending command must have been refreshed within 5 seconds when it starts. With no fresh next command, it finishes the active hold, yellow and clearance, then holds both red. A reset starts both red and generates a new boot ID; the server aborts unfinished commands from a previous boot. Do not run two boards with the same device credential.

Administrators can disable/re-enable a device and cancel phases that have **never been offered** to firmware. Disable rejects exchanges and new commands and aborts never-offered work. An already delivered phase can still start before the board learns it was disabled; its active hold/yellow/clearance deadlines remain locked. Offered commands cannot be withdrawn remotely because an offline board may already have buffered them. On the next rejected, malformed or empty exchange response, firmware clears only its pending command. Device registration, token rotation, enable/disable and cancellation are recorded in management history without credentials. Apply the new backend migration with `npm run db:migrate` before using these controls.

## Circuit

`diagram.json` contains the ESP32, all twelve LEDs, all twelve **330-ohm** series resistors, Serial Monitor links and shared ground. The LED wiring is GPIO → resistor → LED anode A; LED cathode C → ESP32 GND. No relay or external power stage is required for the simulator.

| Movement | Red | Yellow | Green |
| --- | --- | --- | --- |
| North–South | GPIO25 | GPIO26 | GPIO27 |
| East–West / Native group 2 | GPIO18 | GPIO19 | GPIO21 |
| Native group 3 | GPIO22 | GPIO23 | GPIO13 |
| Native group 4 | GPIO14 | GPIO32 | GPIO33 |

Only one green output can be on. All permissive outputs are cleared before the next movement is enabled. Startup, no-command waiting and recovery states show both reds.

## Server setup and runtime timing

1. Start PostgreSQL and the backend normally; the standard npm start commands prepare its tables automatically. For standalone setup, run `.\Setup-Database.ps1` from the repository root. Start the web frontend (`npm run dev` in `../Web/frontend`) and sign in as admin.
2. Open **Quản lý → Bộ điều khiển ESP32**. Create a new simulation controller for the four-cluster Wokwi workflow, or register an existing intersection for the strict queue workflow below.
3. Select the intersection and register an ESP32. Each intersection has at most one device. The server displays a one-time device ID/token configuration. The token is stored only as a SHA-256 digest in PostgreSQL.
4. Enter a backend address reachable from Wokwi. With the Wokwi **private IoT gateway**, use `http://host.wokwi.internal:3000`. Wokwi's public gateway cannot reach your computer's localhost; it needs a publicly reachable backend/tunnel. For HTTPS, provide the server's CA PEM in the dashboard CA field (or the Serial JSON `ca` property). Firmware verifies certificates and never calls `setInsecure()`.
5. Run the simulator, paste the generated **one-line JSON** into Serial Monitor and send a newline. The board saves connection settings in Preferences/NVS and restarts while all-red. Default Wi-Fi is `Wokwi-GUEST` with an empty password. The JSON can additionally set `ssid` and `password` for another network.
6. Queue alternating directions and hold durations in the dashboard. The active timer never changes; new commands wait. All timing changes happen at runtime—**no rebuild or reflash**. The existing server-only cyclic signal simulation remains independent; device status is shown separately and labelled as device-reported, without lamp-sensor confirmation.

If a credential is lost, use **Tạo lại token kết nối** and enter the replacement Serial configuration while idle. Runtime connection changes are rejected during a hold/clearance; current timing cannot be cut short by a configuration update. A power reset necessarily restarts all-red. Simulator flash persistence across stopping/reopening a project depends on Wokwi; if settings disappear, paste the same Serial JSON again without rebuilding.

## Wokwi browser

Create a new **ESP32 Arduino** project in [Wokwi](https://wokwi.com/projects/new/esp32). Replace its `sketch.ino` and `diagram.json` with this project's files, add both `StrictController.h` and `MirrorController.h` as source files, and use `libraries.txt` (ArduinoJson 6.21.5) or add that library in Library Manager. Start simulation. Do not paste device tokens into a public project's source code; use Serial input. Initial firmware compilation is required, but changing durations never requires compilation.

## Wokwi for VS Code / PlatformIO

Open this directory in VS Code with the Wokwi extension. Build once with `pio run`, then select **Wokwi: Start Simulator**. `wokwi.toml` points to `.pio/build/esp32dev/firmware.bin` and its ELF. For the isolated tool installed during development, run `../Web/artifacts/pio-env/Scripts/python.exe -m platformio run` on Windows. Prebuilt binaries, when generated, are in `.pio/build/esp32dev/`.

Native timing tests: run `npm test` from this directory with a C++17 compiler (`CXX` can select it). The runner handles Windows compiler DLL lookup and removes its temporary binary. These exercise the same controller class compiled into the firmware, including deadline locking, immutable pending commands, replay rejection, clearance, offline waiting, revocation during every active phase and long uptime. The compiler command can also be run directly: `g++ -std=c++17 strict_timer_test.cpp -o strict_timer_test && ./strict_timer_test`.

## API

| Method | Endpoint | Authorization / body |
| --- | --- | --- |
| POST | `/api/embedded/systems` | Admin; `{name,location,controllerMode}` creates intersection + controller atomically |
| POST | `/api/embedded/devices/:id/link` | Admin; `{runId,source,groups}`; client sources also send frame + playing |
| POST | `/api/embedded/devices/:id/frame` | Linking admin; `{linkId,runId,frame,playing}` |
| POST | `/api/embedded/devices/:id/unlink` | Admin; `{linkId}` |
| POST | `/api/embedded/mirror/exchange` | Device bearer; `{deviceId,bootId,phases}` |
| GET | `/api/embedded/devices` | Admin session; status + latest 20 commands |
| POST | `/api/embedded/devices` | Admin; `{intersectionId,name}` → one-time `{deviceId,token}` |
| POST | `/api/embedded/devices/:id/credential` | Admin; rotate device token |
| POST | `/api/embedded/devices/:id/enabled` | Admin; `{enabled:boolean}`; disabling also cancels never-offered commands |
| POST | `/api/embedded/devices/:id/cancel-queued` | Admin; `{}`; cancel all never-offered commands, preserving offered/active phases |
| GET | `/api/embedded/devices/:id/history` | Admin; latest 50 management events |
| POST | `/api/embedded/devices/:id/queue` | Admin; `{redAxis,redSeconds,requestId}`; append only, at most 8 outstanding queued/offered commands |
| POST | `/api/embedded/exchange` | Device bearer token; `{deviceId,bootId,phase,activeId,completedId,remainingMs}` |

The exchange response is `{protocol:1,next:{id,redAxis,redSeconds,yellowSeconds:3,clearanceSeconds:2}|null,pollMs:1000}`. `activeId` remains attached through yellow/clearance; `completedId` advances only after clearance. The backend never sends a command for changing the active deadline. Queue responses distinguish a retry from a new command. Dashboard “online” means a report arrived within 10 seconds, not verified lamp operation. In mirror mode the backend or local Native model executes inference; the ESP32 only displays its linked phase snapshots.

Official references: [Wokwi networking and gateway requirements](https://docs.wokwi.com/guides/esp32-wifi), [Wokwi project configuration](https://docs.wokwi.com/vscode/project-config), [LED anode/cathode pins](https://docs.wokwi.com/parts/wokwi-led).
