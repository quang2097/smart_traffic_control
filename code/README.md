# Smart Traffic — application run manual

This guide covers the web app, backend, Electron desktop app, Android app, map simulation, video/AI demo, training tools, and optional ESP32/Wokwi simulation.

**Start here for the website presentation:** [supported demo quick-start](DEMO_QUICKSTART.md). In PowerShell, run `.\Start-Demo.ps1 -Setup` once, then `.\Start-Demo.ps1` for daily startup. Website and API share http://localhost:3000; browser simulation defaults to the server. The commands below describe alternative development and specialist paths.

**The commands below use Windows Command Prompt (CMD)**, not PowerShell. They assume this checkout is at **D:\whateveraboutit\smart_parking\code**; replace that prefix if your checkout is elsewhere. Open a separate terminal for each long-running command and leave it open. Press **Ctrl+C** in that terminal to stop it.

## Contents

- [What needs to run](#what-needs-to-run)
- [First-time setup](#first-time-setup)
- [Daily startup: backend and website](#daily-startup-backend-and-website)
- [Run the desktop app](#run-the-desktop-app)
- [Run the Android app](#run-the-android-app)
- [Run map simulation](#run-map-simulation)
- [Run video classification and cameras](#run-video-classification-and-cameras)
- [Run training tools and the standalone SUMO bench](#run-training-tools-and-the-standalone-sumo-bench)
- [Run the original submodule editor](#run-the-original-submodule-editor)
- [Run the ESP32/Wokwi simulation](#run-the-esp32wokwi-simulation)
- [Stop the applications](#stop-the-applications)
- [Troubleshooting](#troubleshooting)
- [Checks and further documentation](#checks-and-further-documentation)

## What needs to run

**Use one database and one backend for all connected clients.** Starting Desktop or Android does not start PostgreSQL or the backend. Installed Desktop/Android apps bundle the UI and do not need Vite.

| Application or feature | What to start | Address / port |
| --- | --- | --- |
| Backend API and authentication | PostgreSQL, then the backend | http://localhost:3000 |
| Web frontend | Database + backend + Vite | http://localhost:5173 |
| Desktop app | Database + backend + Desktop | A native window; no Vite required |
| Android app | Database + backend + installed APK | Configure the backend address inside the app |
| Map simulation in a desktop browser | Native runtime on the backend; optional local companion | Server by default; local companion: http://127.0.0.1:8766 |
| Map simulation in Desktop | Desktop + built local simulation runtime | Uses local IPC; no companion terminal |
| Map simulation in Android | Android + simulation runtime installed on the backend computer | Runs through the existing backend on port 3000 |
| Video classification in any client | Backend AI environment + backend | Python worker starts automatically |
| Standalone training SUMO bench | Train Python environment + SUMO launcher | http://127.0.0.1:8765 |
| Original Traffic Lab editor | Built submodule GUI | A separate native window; no backend needed |
| ESP32/Wokwi LEDs | Database + backend + Wokwi project | Device connects to the backend |

PostgreSQL uses the port in your DATABASE_URL. The supplied Docker Compose file publishes **5433**; a separate PostgreSQL installation commonly uses **5432**. Neither is a web frontend port.

## First-time setup

Skip completed steps on later launches. Do not reinstall dependencies or create accounts on every startup.

### 1. Install prerequisites and JavaScript dependencies

- Node.js **22.12+** and npm.
- PostgreSQL, either an existing installation or the supplied Docker Compose service.
- Docker Desktop only if you choose the Compose database.
- Android Studio, Android SDK **platform 36**, and **JDK 21** for Android builds.
- For map simulation: Git, CMake **3.20+**, and a C++17 compiler. The simulation build script detects MSYS2 UCRT64 GCC/Ninja at C:\msys64\ucrt64\bin.
- For AI/policy inference or training: **uv**; the setup scripts create their own Python 3.12 environments.

Install the four JavaScript projects:

~~~cmd
cd /d D:\whateveraboutit\smart_parking\code
npm --prefix Web\backend ci
npm --prefix Web\frontend ci
npm --prefix Desktop ci
npm --prefix Android ci
~~~

Simulation has no separate npm dependencies to install. Its optional native/Python setup is described below.

### 2. Choose and start the database

**Option A — keep your existing PostgreSQL database.** If its Windows service already starts automatically, leave it running. Keep your existing DATABASE_URL, database name, account, password and port. If needed, start the service using Windows Services. You can find an installed service name from CMD:

~~~cmd
sc query state= all | findstr /I postgres
~~~

In an administrator CMD, use the reported SERVICE_NAME with the following command, replacing POSTGRESQL_SERVICE_NAME:

~~~cmd
net start POSTGRESQL_SERVICE_NAME
~~~

Ensure the database named in DATABASE_URL exists; the migration command below creates tables, not the database itself.

**Option B — use this repository's development database.** Open Docker Desktop manually and wait for its engine to be ready, then:

~~~cmd
cd /d D:\whateveraboutit\smart_parking\code\Web
docker compose up -d
docker compose ps
~~~

This creates/starts the Compose service **postgres**, with database **smart_parking**, user **parking**, password **parking**, and host port **5433**. Its persistent volume retains accounts and data. These credentials are for local development.

Choose the database your backend is configured to use; do not switch databases or overwrite an existing configuration just to follow an example. A separately running PostgreSQL server on 5432 is not the Compose database on 5433.

### 3. Configure the backend

Create the environment file only if it does not already exist:

~~~cmd
cd /d D:\whateveraboutit\smart_parking\code\Web\backend
if not exist .env copy .env.example .env
notepad .env
~~~

For the supplied Compose database, the main settings are:

~~~dotenv
PORT=3000
DATABASE_URL=postgresql://parking:parking@localhost:5433/smart_parking
APP_URL=http://localhost:5173
NODE_ENV=development
~~~

For an existing PostgreSQL installation, keep its actual DATABASE_URL instead. Client apps only receive the backend address; database credentials stay on the backend.

Apply all six migrations (001-006), including ESP32 management and simulation links:

~~~cmd
cd /d D:\whateveraboutit\smart_parking\code\Web\backend
npm run db:migrate
~~~

Rerun migrations after updating the project when new migrations are supplied. Do not reset or delete the database.

For a one-command database setup from the repository root, run `.\Setup-Database.ps1`. It uses the existing backend configuration and applies all migrations, including Wokwi simulation links. Normal backend startup with `npm run dev`, `npm start` or `npm run start:temporary-admin` also applies migrations before accepting connections. PostgreSQL and the database named in `DATABASE_URL` must already be available.

### 4. Create the first administrator

Skip this step if you already have an administrator account.

In Web\backend\.env, set SEED_EMAIL, SEED_NAME, SEED_ROLE=admin, and SEED_PASSWORD to your own unique password of **12–128 characters**. Then:

~~~cmd
cd /d D:\whateveraboutit\smart_parking\code\Web\backend
npm run user:create
~~~

Sign in using **SEED_EMAIL**, not SEED_NAME. Remove SEED_PASSWORD from .env afterward. Existing accounts are not overwritten; rerunning user:create does not reset their passwords.

Normal backend startup also creates a missing administrator when `SEED_EMAIL`, `SEED_NAME`, `SEED_ROLE=admin` and `SEED_PASSWORD` are configured. `Start-Demo.ps1 -Setup` reads the existing `.env` credentials before deciding whether to prompt. Setup verifies that the configured admin is active and its password matches; an existing different password produces a corrective message. Editing `.env` does not change a password already stored in the database. Use the account's password-change/recovery flow for that.

To diagnose startup credentials without displaying passwords or hashes, run `npm run user:check` in `Web/backend`. `npm run admin:ensure` creates a missing configured admin or verifies the existing one, reporting disabled accounts, non-admin email collisions and mismatched passwords.

Once signed in, an admin can create other admin/user accounts through **Tạo tài khoản**. Public registration is disabled.

**Alternative: temporary administrator.** Instead of the normal backend startup command, run:

~~~cmd
cd /d D:\whateveraboutit\smart_parking\code\Web\backend
npm run start:temporary-admin
~~~

It prompts for credentials and starts the backend itself. Do not also start another backend on port 3000. Use the temporary account to create a permanent admin if needed. Ctrl+C removes the temporary account on orderly shutdown; accounts it created remain. See [temporary admin and recovery details](Web/USE_CASES.md).

## Daily startup: backend and website

After first-time setup, start your chosen PostgreSQL database, then use these terminals. If using Docker, open Docker Desktop and run the Compose startup command above.

**Terminal 1 — backend:**

~~~cmd
cd /d D:\whateveraboutit\smart_parking\code\Web\backend
npm run dev
~~~

Leave this terminal open. The backend should report port **3000**. In another CMD, check the API and database together:

~~~cmd
curl.exe http://localhost:3000/api/health
~~~

Expected response:

~~~json
{"status":"ok"}
~~~

**Terminal 2 — web frontend:**

~~~cmd
cd /d D:\whateveraboutit\smart_parking\code\Web\frontend
npm run dev
~~~

Leave it open, then visit **http://localhost:5173** and sign in.

That is enough for accounts, the traffic dashboard and configured camera observation. AI inference and map simulation need the optional setup below. The frontend does not start the backend; npm/Vite/tsx can each have child processes, so several Node processes do not necessarily mean duplicate servers.

## Run the desktop app

Keep the database and backend running. You may close Vite if you are not also using the website.

### Development launch

In a separate CMD:

~~~cmd
cd /d D:\whateveraboutit\smart_parking\code\Desktop
npm start
~~~

This rebuilds the shared UI and opens Electron. For map simulation, build the runtime first as described below.

At the top of the window, expand **Kết nối máy chủ**, set **http://localhost:3000** when the backend is on this PC, save, then select **Kiểm tra kết nối**. Sign in afterward. Changing servers clears the device's local cookies.

### Run a previously built desktop app

Open:

~~~text
D:\whateveraboutit\smart_parking\code\Desktop\release\win-unpacked\Smart Traffic.exe
~~~

Or launch **Smart Traffic** from the Start menu if you installed it. A packaged app does not need an npm terminal or Vite, but it still needs the backend and database.

### Rebuild a package or installer

~~~cmd
cd /d D:\whateveraboutit\smart_parking\code\Desktop
npm run pack
~~~

This builds the simulation runtime and shared UI, then produces the unpacked app under Desktop\release\win-unpacked.

To produce the Windows NSIS installer instead:

~~~cmd
cd /d D:\whateveraboutit\smart_parking\code\Desktop
npm run dist
~~~

The installer is written under Desktop\release. Both commands require the simulation submodule and C++ build tools. Packaged map-policy inference also requires a local Python environment; see the map simulation section.

## Run the Android app

The backend and database run on the server/PC. The Android app does not run a second backend or need Vite.

### 1. Build the debug APK

Install Android Studio's SDK platform **36**, its build tools/platform tools, and an emulator image if you will use an emulator. Accept the SDK licenses through Android Studio's SDK tools before a CLI build.

The repository can download a local JDK 21. From CMD:

~~~cmd
cd /d D:\whateveraboutit\smart_parking\code
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\setup-local-java.ps1
~~~

If JAVA_HOME already points to a different Java version, use the local JDK in this build terminal:

~~~cmd
set "JAVA_HOME=D:\whateveraboutit\smart_parking\code\.tools\jdk-21"
~~~

Then build:

~~~cmd
cd /d D:\whateveraboutit\smart_parking\code\Android
npm run build
~~~

This rebuilds the shared UI, synchronizes Capacitor, and compiles:

~~~text
D:\whateveraboutit\smart_parking\code\Android\android\app\build\outputs\apk\debug\app-debug.apk
~~~

The build script detects the usual SDK directory at %LOCALAPPDATA%\Android\Sdk. If your SDK is elsewhere, set ANDROID_HOME to that SDK directory in the build terminal.

### 2. Install and launch

**Android Studio method:** synchronize and open the native project:

~~~cmd
cd /d D:\whateveraboutit\smart_parking\code\Android
npm run sync
npm run open
~~~

Select an emulator or USB device in Android Studio and click **Run**. The app opens on that device.

**CMD/ADB method:** first start an emulator from Android Studio's Device Manager, or connect a phone with USB debugging enabled and approve its debugging prompt. Then, for the default SDK location:

~~~cmd
set "PATH=%LOCALAPPDATA%\Android\Sdk\platform-tools;%PATH%"
adb devices
cd /d D:\whateveraboutit\smart_parking\code\Android
adb install -r android\app\build\outputs\apk\debug\app-debug.apk
adb shell am start -n com.smarttraffic.android/.MainActivity
~~~

If multiple devices are connected, add the intended serial after adb, for example **adb -s emulator-5554 install -r ...**. Use your actual SDK path if you customized it.

You can also copy the APK to a phone and install it through Android's package installer. This is a development APK; a distributable release needs your own signing configuration.

### 3. Connect Android to the correct server

Expand **Kết nối máy chủ** inside the app, save the backend's root address, and run **Kiểm tra kết nối** before signing in.

| Device connection | Backend address to enter |
| --- | --- |
| Android Studio emulator; backend on this PC | http://10.0.2.2:3000 |
| USB phone/emulator using adb reverse | http://localhost:3000 |
| Physical phone on the same Wi-Fi | http://YOUR_PC_LAN_IP:3000 |
| Remote backend with valid HTTPS | https://YOUR_BACKEND_HOST |

For USB port reversal, run while that device is connected:

~~~cmd
adb reverse tcp:3000 tcp:3000
~~~

For Wi-Fi, use **ipconfig** in CMD to find the PC's Wi-Fi/Ethernet IPv4 address. Connect the phone to the same reachable network and allow inbound TCP 3000 through the PC firewall on that private network. Localhost on a phone means the phone itself.

Enter a root URL without /api, query parameters, or embedded credentials. HTTPS certificates must be valid. A tunnel must expose the backend's /api routes, not only the Vite frontend.

After UI changes, rebuild/reinstall the APK or run sync and rebuild from Android Studio. Installed clients do not download new UI code from the backend.

## Run map simulation

This is **Mô phỏng bản đồ**, using the submodule's Native C++ engine. It is separate from the video demo's unfinished **Học tăng cường** tab and the standalone Train/SUMO bench.

### First-time runtime setup

From the code directory, initialize the existing parent repository's submodule:

~~~cmd
cd /d D:\whateveraboutit\smart_parking\code
git -C .. submodule update --init --recursive submodule/Traffic_Simulation
cd Simulation
npm run build
~~~

For TorchScript/ONNX policy inference, also install its Python environment:

~~~cmd
cd /d D:\whateveraboutit\smart_parking\code\Simulation
npm run setup:python
~~~

Saved .signals timing mode needs the native engine but does not need a policy or Python inference environment. Rebuild the runtime after updating the submodule.

### Browser: server by default; optional local companion

The prepared browser demo uses server computation and **Nạp ví dụ**. No companion is needed. Explicitly select **Máy tính này** under advanced setup before following the local instructions below.

Keep the backend and Vite terminals open. In **another CMD on the computer running the browser**:

~~~cmd
cd /d D:\whateveraboutit\smart_parking\code\Simulation
npm start
~~~

Keep this terminal open. The companion listens on **127.0.0.1:8766** and prints a connection code. In the website:

1. Sign in as an admin and select **Mô phỏng bản đồ**.
2. Paste the companion's connection code and check its connection.
3. Load a matching PNG map, .nodes network and .signals companion.
4. Choose saved signal timing or an exported policy, then select **Nạp mô phỏng**.
5. Use **Phát**, pause, step, reset, pan/zoom, inspect metrics, or export results.

The browser sends simulation files to its local companion, not to the account server. Its default allowed origins are localhost/127.0.0.1 on port 5173. For another website origin, configure SIMULATION_WEB_ORIGINS before starting the companion as documented in [Simulation/README.md](Simulation/README.md). Allow browser local-network access if prompted.

### Desktop: local IPC

Build the runtime on the desktop PC, launch Desktop, sign in as an admin, and open **Mô phỏng bản đồ**. It launches the local engine directly: **do not start a companion terminal for Desktop**.

In a packaged desktop app, policy inference needs an installed compatible Python interpreter. Set its absolute path before launching the app, for example using the environment prepared above:

~~~cmd
set "TRAFFIC_SIM_PYTHON=D:\whateveraboutit\smart_parking\code\Simulation\.venv\Scripts\python.exe"
"D:\whateveraboutit\smart_parking\code\Desktop\release\win-unpacked\Smart Traffic.exe"
~~~

### Android: server execution

Build the runtime and set up its Python environment **on the backend computer**. Restart the backend after installing/changing runtime dependencies, then open **Mô phỏng bản đồ** in Android.

Select and upload the matching map, nodes, signals and optional policy files. The server performs physics and policy inference; Android displays the returned state. No companion, C++ compiler, or Python environment is needed on the phone.

### Supported deployment policies

Use **traffic_policy.pt** or **traffic_policy.onnx** exported by the submodule's training notebooks. New models embed their controller/observation contract: the app restores timing and thresholds and validates group/camera bindings. Optional JSON sidecars must agree with that contract; older normalization-only **model_meta.json** files are informational. Legacy exports still require manually matching training settings.

The updated runtime supports 2-64 group slots, per-camera queue clocks, green history and the separate green-selection decision after clearance. Rebuild **Simulation** after updating the submodule. Browser/Android computation defaults to the server; Desktop and the optional browser companion support local computation. The PPO policy.zip from the separate Train notebooks and raw training checkpoints use different contracts.

Full file limits, setup and model details: [Simulation manual](Simulation/README.md).

## Run video classification and cameras

### YOLO video classification

Install the backend's AI environment once:

~~~cmd
cd /d D:\whateveraboutit\smart_parking\code\Web\backend
npm run ai:setup
~~~

Then start/restart the normal backend and open **Video & AI demo** as an admin. Python inference starts automatically on the backend; there is no second public Python server to launch.

Web/Desktop can select local videos/models or the server library. For Android's video demo, put files on the backend:

~~~text
Web\backend\demo-library\videos\    .mp4 / .webm
Web\backend\demo-library\models\    YOLO classification .pt
~~~

Refresh the server library in the UI, select video/model, load the model, choose the crop/resolution, and play. **Classification inference runs on the backend for all clients**, unlike the map simulator's local desktop/browser execution.

Only use trusted compatible checkpoints. The video demo's **Học tăng cường** tab remains a non-executable development placeholder. It is not the working map-policy simulation workspace. Details: [AI demo guide](Web/AI_DEMO.md).

### Camera observation and traffic dashboard

With the database/backend/client running, select **Camera** to choose a road and camera. Development demo frames are labelled DEMO; actual iHanoi feeds are not connected. Real snapshot/MJPEG sources need authorized backend configuration: [camera guide](Web/CAMERAS.md).

Select **Điều khiển giao thông** for intersection plans and simulated signal colors. Admins configure; users monitor. The dashboard's server-clock signal model, imported-map simulation and Wokwi device reports are separate; these do not confirm physical public-road lamps.

For password changes/recovery, configure SMTP in backend .env, or in development read OTPs from the backend terminal when SMTP is not configured. Detailed account/recovery behavior: [use cases](Web/USE_CASES.md).

## Run training tools and the standalone SUMO bench

These tools run separately from the app/backend. With uv installed, create the training environment once:

~~~cmd
cd /d D:\whateveraboutit\smart_parking\code\Train
uv venv --python 3.12 .venv
uv pip install --python .venv\Scripts\python.exe -r requirements.txt
~~~

**Notebooks:**

~~~cmd
cd /d D:\whateveraboutit\smart_parking\code\Train
.venv\Scripts\python.exe -m jupyterlab
~~~

Open the notebooks in Train\notebooks and use this environment's Python kernel. Configure your actual dataset and training settings before running cells. This launches Jupyter separately and does not need the application backend.

**Standalone SUMO visual bench:**

~~~cmd
cd /d D:\whateveraboutit\smart_parking\code\Train
Launch-SUMO-UI.cmd
~~~

Open **http://127.0.0.1:8765**. Select a scenario and fixed timing or a compatible PPO policy.zip with its policy_metadata.json, then load/play/step the simulation. Keep the launcher terminal open.

This bench uses the Train environment and does not need Vite, the application backend, or the map companion. It does not load the submodule notebook's DQN deployment exports. See [Train/README.md](Train/README.md) for SUMO setup, datasets and evaluation.

## Run the original submodule editor

Use this only when you need the full original Traffic Lab GUI, including creating/editing maps. It is separate from the shared app's map viewer.

After initializing submodules, with MSYS2 UCRT64 GCC/Ninja installed at the location below:

~~~cmd
cd /d D:\whateveraboutit\smart_parking\code
set "PATH=C:\msys64\ucrt64\bin;%PATH%"
cmake -S ..\submodule\Traffic_Simulation -B .cache\traffic-lab-ui -G Ninja -DCMAKE_BUILD_TYPE=Release -DTRAFFIC_BUILD_UI=ON -DTRAFFIC_UI_OUTPUT_NAME=traffic_lab
cmake --build .cache\traffic-lab-ui --target traffic_ui -j 4
.cache\traffic-lab-ui\traffic_lab.exe
~~~

Choose **Use Native** to run without the optional SUMO runtime. Save the PNG, .nodes and .signals files together before importing them into the shared app. The full editor's setup, optional SUMO engine and original training notebook are described in [the submodule README](../submodule/Traffic_Simulation/README.md).

## Run the ESP32/Wokwi simulation

This optional simulated LED controller needs the database/backend and an admin account.

1. In **Điều khiển giao thông**, create/select an intersection and expand **ESP32 · Bộ điều khiển Wokwi**.
2. Register a device and keep its one-time connection JSON.
3. From `code` in PowerShell, run `.\Start-Wokwi-Local.ps1` to build the current firmware and open `Embedded` in VS Code with the Wokwi extension.
4. Run **Wokwi: Start Simulator** in VS Code. Alternatively create an ESP32 Arduino browser project using Embedded's sketch.ino, StrictController.h, MirrorController.h, diagram.json and libraries.txt.
5. Provide a backend address reachable from Wokwi. With its private gateway, use **http://host.wokwi.internal:3000**; the public gateway needs a publicly reachable backend.
6. In VS Code, click **Wokwi Terminal** in the **Terminal** panel. Paste the one-line device JSON there and press **Enter**. The local build shows the entire line, including the token. Keep the terminal private. In the browser use Serial Monitor.

Runtime timing changes do not require reflashing. This is simulation hardware. Explicitly link a Native policy run and map its four groups in **Thử nghiệm → Mô phỏng giao thông** after the first fresh device report. See [the local Wokwi guide](DEMO_QUICKSTART.md#run-the-simulated-esp32-locally-while-keeping-cloudflare-online) for setup and serial input. The shared client opens on **Tổng quan**. [Screens and workflows](Web/WORKFLOWS.md) describes the navigation.

## Stop the applications

- In each running backend, Vite, companion, Jupyter or SUMO-launcher terminal, press **Ctrl+C**. Prefer this for graceful cleanup.
- Close Desktop normally. Close Android or stop the emulator through Android Studio.
- Closing Vite does not stop the backend, and closing a client does not stop PostgreSQL.
- With the Compose database, stop its container when you are done:

~~~cmd
cd /d D:\whateveraboutit\smart_parking\code\Web
docker compose stop
~~~

This preserves the database volume. Do not use a volume-deletion command as a normal shutdown step.

## Troubleshooting

### Port 5173 or 3000 is already in use

Find the exact listening ports from CMD:

~~~cmd
netstat -ano | findstr /C:":5173 " /C:":3000 " /C:":8766 " | findstr LISTENING
~~~

The last column is the PID. If port 5173 already serves this frontend, simply open http://localhost:5173. Do not launch a second instance.

If you need to stop an orphaned project server, replace 12345 below with the observed PID and identify it first:

~~~cmd
tasklist /FI "PID eq 12345"
powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter 'ProcessId=12345' | Format-List ProcessId,Name,CommandLine"
~~~

Only after confirming it is the unwanted project process:

~~~cmd
taskkill /PID 12345 /T /F
~~~

Use an administrator CMD if access is denied. Do not stop PostgreSQL, Windows services, or every node.exe process just to free one frontend port. Prefer Ctrl+C in the original terminal when available.

Vite intentionally requires port 5173. If you change frontend ports, also update backend APP_URL and the map companion's permitted origins, then restart the affected services.

### Backend starts but the database/health check fails

Check DATABASE_URL, its port and credentials; confirm that the intended database exists and is running. The example .env uses Compose port **5433**, which does not reach a native PostgreSQL server on **5432**. Run migrations against the configured database.

### Android cannot connect

Check the in-app address, emulator host **10.0.2.2**, USB adb reverse, or the PC's LAN IP as appropriate. Keep the backend running. For Wi-Fi, confirm the phone can reach the PC and TCP 3000 is allowed on the private network.

### Android build cannot find Java/SDK

Use the local JDK 21 setup above. Check JAVA_HOME and ANDROID_HOME; the SDK needs platform 36 and accepted licenses. To stop unused Gradle daemons when no build is running:

~~~cmd
cd /d D:\whateveraboutit\smart_parking\code\Android\android
gradlew.bat --stop
~~~

### Map runtime or policy fails to load

Run npm run build in Simulation, and npm run setup:python when using policies. For Android, do this on the backend host. For a packaged Desktop policy worker, set TRAFFIC_SIM_PYTHON to the correct interpreter before launch.

For browsers, keep the companion open and enter its current connection code. Use matching, already-valid PNG/.nodes/.signals files with assigned lane exits/spawn nodes. Do not substitute a YOLO classifier or PPO .zip for the submodule's TorchScript/ONNX deployment policy.

### Updated code is not visible in Desktop/Android

Rebuild/relaunch Desktop or recreate its package. For Android, rebuild and reinstall the APK (or sync and rebuild in Android Studio). Refreshing the backend does not update bundled client assets.

## Checks and further documentation

Basic build/unit checks, from the code directory:

~~~cmd
cd /d D:\whateveraboutit\smart_parking\code
npm --prefix Web\frontend test
npm --prefix Web\frontend run build
npm --prefix Web\backend test
npm --prefix Web\backend run build
npm --prefix Desktop test
~~~

Backend integration suites and native workflow tests need a migrated **test database**; use a disposable database/emulator rather than production data or your normal phone session. See [Web/TESTING.md](Web/TESTING.md) for coverage and prerequisites. Desktop smoke tests write screenshots under Desktop\release\screenshots; Android tests write under Android\android\app\build\outputs.

| Topic | Detailed guide |
| --- | --- |
| Web/API setup, roles, production deployment | [Web/README.md](Web/README.md) |
| Authentication and temporary admin | [Web/USE_CASES.md](Web/USE_CASES.md) |
| Desktop | [Desktop/README.md](Desktop/README.md) |
| Android | [Android/README.md](Android/README.md) |
| Native map simulation and deployment policies | [Simulation/README.md](Simulation/README.md) |
| Video classification demo | [Web/AI_DEMO.md](Web/AI_DEMO.md) |
| Camera sources | [Web/CAMERAS.md](Web/CAMERAS.md) |
| Training notebooks and SUMO bench | [Train/README.md](Train/README.md) |
| ESP32/Wokwi | [Embedded/README.md](Embedded/README.md) |

The interface is Vietnamese. Sessions stay in browser/native cookie stores; remembered login follows the backend's cookie expiry. Log out before switching servers when you want the old session revoked. This project demonstrates traffic simulation and observation; real sensor feedback, automatic CV-to-policy control and certified road-signal hardware are separate integrations.
