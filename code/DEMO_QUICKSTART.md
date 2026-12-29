# Website demo quick-start

The supported presentation path is **Windows x64, Node.js 24 LTS, server computation, one website/API origin**. Install CMake 3.20+, MSYS2 UCRT64 GCC/Ninja (detected at `C:\msys64\ucrt64\bin`), `uv`, and Docker Desktop with Linux containers. Initialize the parent repository's `submodule/Traffic_Simulation` first. Desktop, Android, training and video labs retain separate manuals.

In PowerShell, from `code`:

```powershell
.\Start-Demo.ps1 -Setup
```

Setup uses the first admin's `SEED_EMAIL`, `SEED_NAME` and `SEED_PASSWORD` from `Web/backend/.env` if configured; otherwise it prompts for them. It installs locked web dependencies, builds Native and the website/API, installs the hash-checked Windows CPU Python profile, starts PostgreSQL, applies **all six migrations (001–006)** and creates the admin if missing. Existing credentials are checked, and a mismatch stops setup with a clear message rather than claiming the new password was applied. Readiness actually loads and advances the bundled scenario; with an approved policy it also checks model load/inference. Downloads and builds may take several minutes; a failed step stops startup.

Open **http://localhost:3000**, sign in, then open **Thử nghiệm → Mô phỏng giao thông**. Select **Nạp ví dụ**, then **Phát**. Sign-in opens the system overview by default. Map, controller, metrics and linked ESP32 in the simulation page refer to the same run. Advanced imports/local execution are below the map. Browser/Android use server computation by default; Desktop retains local execution.

If you also run the Vite development frontend, **http://localhost:5173** can sign in to this same backend. The launcher configures both local origins; changing ports or upgrading this configuration requires a backend restart.

Daily startup uses one terminal:

```powershell
.\Start-Demo.ps1
```

`Ctrl+C` stops the application and Native workers, preserving the database volume. Stop PostgreSQL separately with `docker compose -f Web/compose.yaml stop postgres`. Daily startup rebuilds Native when its source, network loaders or app bridge change, so newer `.traffic` road formats are not sent to an older executable. `Start-Demo.ps1 -Check` reports an outdated build without changing it, and checks an already-running database and the built runtime without starting the website or Docker. The launcher reapplies repeatable migrations before its runtime check.

An existing `Web/backend/.env` and `DATABASE_URL` are preserved; back up the selected database before an upgrade. Otherwise Compose uses the existing `parking_data` volume at loopback port 5433. Port 3000 must be free. This launcher uses local development HTTP/OTP behavior; hosted production still requires the existing HTTPS, SMTP and origin configuration in [Web/README.md](Web/README.md).

Normal backend startup creates a missing configured startup admin as well. For login trouble, run `npm --prefix Web/backend run user:check` to check account existence, active/admin status and password match without showing the secret. `npm --prefix Web/backend run admin:ensure` provisions the missing configured admin. Existing-account password changes use the application's password-change/recovery flow.

## Share a temporary demo through Cloudflare

After the first local setup, stop the local demo to free port 3000. Run the following commands from `code` in PowerShell. The first command is an optional offline check. It builds the web client and server and tests the connector using a local fixture.

```powershell
.\Start-Demo-Cloudflare.ps1 -Check
.\Start-Demo-Cloudflare.ps1
```

The launcher requires `cloudflared` on PATH. It starts the prepared demo, runs a [Cloudflare Quick Tunnel](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/) and prints the temporary HTTPS address. Keep PowerShell open. Anyone with that URL can reach the demo. Sign-in, roles and device authentication still apply. You can also sign in at [localhost](http://localhost:3000). Use test data and demo accounts. This launcher uses development settings.

For Wokwi, open **Quản lý → Bộ điều khiển ESP32** as an admin and choose **Public Gateway**. Replace the Wokwi project's `sketch.ino` with the current download from the guide. The form fills in the tunnel address while the server looks up its verified HTTPS root. If the lookup fails after three attempts, the page offers the ESP32's built-in certificate bundle. Leave CA empty in that case. If the board reports that its build needs a PEM, enter the verified root in **Kết nối Wokwi & HTTPS nâng cao**.

Select **Hàng đợi timer cục bộ** for queue mode when creating a new intersection. For a registered device, reuse the saved credentials or choose **Điều khiển & quản lý thiết bị → Tạo lại mã kết nối** if you lost the token. Regeneration invalidates the previous token. Paste the private one-line JSON into Serial Monitor at 115200 baud while the controller is idle and press Enter. One restart is expected. Look for `Wi-Fi connected` followed by `ESP32 connected: server accepted the device report (HTTP 200).` The phase snapshot message only describes the local lights.

Press `Ctrl+C` to stop the website and tunnel. Each new Quick Tunnel has a new address. Update `server` and replace `ca` with the current root, or remove `ca` when using the built-in bundle. Keep the same device ID and token if they are still valid.

## Prepare the AI model

The packaged scenario includes matching PNG, network and fixed timing files with SHA-256 integrity checks. It is version **1.0.0**, from Native revision `9387d70fd0029dbc5ba3d0727c7a45ad190dd1fb`. No test policy is presented as a trained demonstration. Without an approved model, **Nạp ví dụ** runs **Chu kỳ cố định** and says so. Trusted compatible policies can also be imported under advanced setup.

For a prepared AI installation, set `TRAFFIC_DEMO_POLICY_MANIFEST` in `Web/backend/.env` to an absolute path to an approved record:

```json
{
  "schema": 1,
  "scenarioVersion": "1.0.0",
  "status": "approved",
  "modelFile": "traffic_policy.onnx",
  "sha256": "REPLACE_WITH_MODEL_SHA256",
  "reviewedBy": "REPLACE_WITH_REVIEWER",
  "reviewedAt": "REPLACE_WITH_REVIEW_DATE",
  "trainingSummary": "REPLACE_WITH_TRAINING_PROVENANCE",
  "evaluationSummary": "REPLACE_WITH_MEASURED_RESULTS_AND_LIMITATIONS"
}
```

Use a reviewed TorchScript/ONNX deployment export with an embedded contract matching the bundled eight cameras/four groups. The model path is relative to this record. Compute its hash with `Get-FileHash -Algorithm SHA256`. The loader validates the hash and review/scenario fields; Native validates model/camera/timing compatibility during readiness and loading. The review record is operator-supplied provenance, not independent certification. Keep models and secrets outside source control.

## Measure the result

Load a policy on the server, then select **Chạy so sánh**. Choose 60/120/300 seconds and one or three seeds. Evaluations use separate runs with the same files, effective settings, seed and horizon, preserving the visible run. Completed runs export the actual offered-arrival trace fingerprint: time, source node and rate, at 1 µs resolution. A percentage is shown only when settings and demand traces match.

Waiting time means cumulative stopped seconds per observed vehicle, including completed, active and removed vehicles. The mean uses total seconds divided by actual vehicle count, not an average of group averages. The table also discloses maximum wait, completed trips, active/stopped vehicles, offered/inserted arrivals, unserved demand and removed vehicles. Export JSON to retain the results and embedded model contract. Results apply to the measured conditions; this feature does not establish general model superiority or real-time fleet capacity.

## Connect one ESP32

Follow **Quản lý → Bộ điều khiển ESP32**: choose the network path, create a Demo device, open the linked Wokwi ESP32 project, download the five maintained source/circuit files and paste the private one-line configuration into Serial Monitor. The template uses this repository's `sketch.ino`, `StrictController.h`, `MirrorController.h`, `diagram.json` and `libraries.txt`; no separately published project ID is required.

The Public Gateway needs a public backend and cannot reach local/private addresses. The Private Gateway requires a paid plan and its local gateway application. This launcher uses `http://host.wokwi.internal:3000`. For custom HTTPS servers supply the verified root CA PEM. See [Wokwi networking](https://docs.wokwi.com/guides/esp32-wifi).

In **Mô phỏng giao thông**, load the example using server computation, choose your ESP32 and click **Kết nối Wokwi**. You can click before Wokwi starts: the application waits for the first fresh report, then creates the connection automatically. **Hủy chờ kết nối** cancels the wait. The prepared fixed-timing example works without an AI model; a loaded AI model uses the same connection flow. Clusters A–D default to groups 1–4, with mapping available in the setup details. An existing device/run connection is never silently replaced.

Native expected colors and named device-reported clusters appear together. Press **Phát** to send phases; **Ngắt kết nối** removes the binding, and closing the simulation also removes it. Traffic time is simulated; report age uses real time. Stale reports show unavailable output. Pause, completion and source loss request all red; network/report delays still apply. Standard backend startup prepares the required tables automatically; `.\Setup-Database.ps1` is also available for standalone setup.

## Release rehearsal

1. Run setup on the presentation machine, load the example and check fixed/AI source labels.
2. Evaluate the actual reviewed model with one seed, then three; export results and inspect demand matches, wait/throughput/unserved counts and removed vehicles.
3. Use the actual Wokwi project: first report, link, play, pause, disconnect/reconnect. Measure visible delay. This change does not include a verified live Wokwi result.
4. Restart the backend, create a fresh run and explicitly relink. Live runs are process-local and are not restored on restart.
5. Check the target browser, keyboard and phone layout. Electron layout tests do not establish Firefox/Safari or physical-phone compatibility.
