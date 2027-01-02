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

## Share the demo through ngrok

After local setup, stop any demo using port 3000. Use an ngrok installation signed in to the account that owns the assigned dev domain. Keep the ngrok authtoken in the agent's local configuration. The ESP32 uses its own device token.

From `code` in PowerShell, the first command runs optional offline checks and the second starts the demo.

```powershell
.\Start-Demo-Ngrok.ps1 -Check
.\Start-Demo-Ngrok.ps1
```

The launcher uses the assigned HTTPS address in `Start-Demo-Ngrok.ps1`. You can supply another assigned domain with `-Url https://your-domain.ngrok-free.dev`. The launcher listens on loopback, starts ngrok with local request inspection disabled, and checks the [local agent API](https://ngrok.com/docs/gateway/agent/api) on port 4040.

Both launch paths use ngrok's default HTTPS settings. The free account rejected the custom handshake policy with [ERR_NGROK_2263](https://ngrok.com/docs/errors/err_ngrok_2263). The launcher no longer requests that policy.

If Windows blocks Node from starting the ngrok Store app, run `.\Start-Demo-Ngrok.ps1 -AgentOnly` in one PowerShell window. Leave that window open and run `.\Start-Demo-Ngrok.ps1` in a second window. Use the same domain in both.

If Wokwi reports `mbedtls_ssl_handshake returned -0x7280`, the peer closed the connection during TLS setup. The [one-second ngrok handshake deadline](https://ngrok.com/docs/gateway/traffic-policy/actions/terminate-tls) can be too short for a simulated ESP32. Stop the demo and any separately started ngrok agent. Use the Cloudflare launcher below and refresh the ESP32 configuration before retrying.

Open the printed public website or use [localhost](http://localhost:3000). Anyone with the public URL can reach the sign-in page. Use demo data and accounts. The ngrok browser notice may appear on the first visit. Press `Ctrl+C` to stop the demo. If you started ngrok yourself, stop that window too before reusing port 3000.

Keep your dashboard on localhost when presenting from the host computer. Only remote clients and Wokwi need the public URL. The [free plan](https://ngrok.com/docs/pricing-limits/free-plan-limits) allows 20,000 HTTP requests per month. The queue sketch can send one report per second and the simulation mirror can send ten per second. Stop Wokwi between demonstrations to save requests.

## Share a temporary demo through Cloudflare

After the first local setup, stop the local demo to free port 3000. Run the following commands from `code` in PowerShell. The first command is an optional offline check. It builds the web client and server and tests the connector using a local fixture.

```powershell
.\Start-Demo-Cloudflare.ps1 -Check
.\Start-Demo-Cloudflare.ps1
```

The launcher requires `cloudflared` on PATH. It starts the prepared demo, runs a [Cloudflare Quick Tunnel](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/) and prints the temporary HTTPS address. Keep PowerShell open. Anyone with that URL can reach the demo. Sign-in, roles and device authentication still apply. You can also sign in at [localhost](http://localhost:3000). Use test data and demo accounts. This launcher uses development settings.

When switching from ngrok, refresh the dashboard at [localhost](http://localhost:3000) and select **Public Gateway** under **Quản lý → Bộ điều khiển ESP32 → Đăng ký thiết bị**. Check that the displayed server matches the new Cloudflare address.

Keep the Cloudflare launcher running. In a second PowerShell window on the same computer, run this command from `code` and paste only the current public HTTPS address.

```powershell
.\Start-Demo-Cloudflare.ps1 -TestUrl (Read-Host 'Cloudflare HTTPS URL')
```

The check first verifies that the demo on port 3000 recognizes the supplied URL. It then tests IPv4 DNS, TCP port 443, TLS 1.2 and the public device API separately. It tries a second IPv4 address when available if the first connection stalls. All probes send an empty report without a token and expect the device API's own HTTP 401 response. A final optional probe checks ECDHE-RSA support. Its failure leaves the main result unchanged.

| Last result | What to check |
| --- | --- |
| Local demo unreachable or URL mismatch | Check [localhost](http://localhost:3000) and use the `Public website` address from the running launcher. |
| DNS lookup failed | Wait for the tunnel to register. Run the printed `Resolve-DnsName` command to check the hostname on this computer. |
| TCP or TLS failed | Try opening the same public address in a browser on this computer. Check network access to port 443 and any certificate error. |
| Unexpected HTTP response or API timeout | Check the running `cloudflared` window for connection errors and confirm that the local site still responds. |
| `ESP32 public route OK` | The computer reached the public device API. Verify Wokwi separately by looking for HTTP 200 in Serial Monitor. |

If browser Wokwi shows `-0x7280`, the TLS connection closed before the handshake finished. A successful PC check can coexist with this error. On Wokwi-GUEST with a Quick Tunnel and **JSON ngắn**, the sketch tries an RSA certificate on the next connection after a setup failure if the build supports it. Both attempts verify the server name and certificate chain. If the alternate handshake fails, the sketch returns to the default TLS settings. Wait through the second attempt before judging the result.

## Run the simulated ESP32 locally while keeping Cloudflare online

The [Wokwi extension for VS Code](https://marketplace.visualstudio.com/items?itemName=Wokwi.wokwi-vscode) includes a [local gateway](https://docs.wokwi.com/vscode/project-config#iot-gateway-esp32-wifi) and requires a trial or license. The website can keep using the existing Cloudflare or ngrok URL. The board connects directly to the demo on the same PC through the local gateway.

1. Keep the demo running on port 3000. Stop any browser simulation using the same device.
2. Run `.\Start-Wokwi-Local.ps1` from `code`. This builds the project with Arduino CLI (also bundled with Arduino IDE 2) and the Espressif ESP32 board package. Missing TM1637 and ArduinoJson libraries are installed inside `Embedded/.wokwi-build`. To use your own trusted, compiled ESP32 application instead, run `.\Start-Wokwi-Local.ps1 -Firmware "C:\path\to\sketch.ino.bin"`. Use an application image, never a bootloader or merged flash dump. Add `-NoOpen` to prepare the firmware without opening VS Code.
3. In the new VS Code window, press F1 and select **Wokwi: Start Simulator**. If required, activate the extension's trial or license.
4. In your private one-line JSON, set `server` to `http://host.wokwi.internal:3000` and remove any `ca` field. Keep the ID, token and mode. Alternatively, on the updated ESP32 page choose **Backend trên máy này**, open **Cập nhật JSON đã lưu** and convert your previous JSON. This address is for the local gateway only. Keep HTTPS on the public tunnel.
5. Keep the simulator tab visible. In the **Terminal** panel, click **Wokwi Terminal**. The local build shows your full JSON as you type or paste it, including the device token. Keep terminal history and screenshots private. If the prompt still says input is hidden, stop the simulation and run `.\Start-Wokwi-Local.ps1 -NoOpen` from `code` to rebuild. Start the simulator again.
6. In **Wokwi Terminal**, paste the one-line JSON and press **Enter** once. **Ctrl+U** clears an unfinished line. Keep the JSON out of PowerShell and the Output panel. Expect `Connection saved`, a restart, `Wi-Fi connected` and `ESP32 connected: server accepted the device report (HTTP 200).` In queue mode, a connected board runs the default cycle whenever the command queue is empty.

## Connect Wokwi through either tunnel

Open **Quản lý → Bộ điều khiển ESP32** as an admin and choose **Public Gateway**. Update `sketch.ino`, `StrictController.h` and `diagram.json` together in Wokwi using the downloads in the guide. For a custom circuit, preserve your wiring and set `"cpuFrequency": "32"` in the ESP32 board's `attrs` instead of replacing the diagram.

With an active demo tunnel, open **Kết nối Wokwi & HTTPS nâng cao**. The default **JSON ngắn** option omits `ca` and verifies HTTPS with the board's built-in certificate bundle. If the board reports that its build needs a PEM, select **CA PEM** and wait for the verified root or supply one manually. Copy the updated JSON. Changing this option does not rotate your token.

To fix an old or damaged `ca` field, open **Cập nhật JSON đã lưu**, paste the previous one-line Wokwi JSON into **JSON cũ** and click **Cập nhật JSON**. The browser reads the device ID and token locally, uses the registered mode, and replaces the old server and CA with the selected settings. This cannot restore a revoked token.

Select **Hàng đợi timer cục bộ** for queue mode when creating a new intersection. For a registered device, reuse the saved credentials or choose **Điều khiển & quản lý thiết bị → Tạo lại mã kết nối** if you lost the token. Regeneration invalidates the previous token. Paste the private one-line JSON into Serial Monitor at 115200 baud while the controller is idle and press Enter. One restart is expected.

Watch for `Wi-Fi connected`, then `HTTPS handshake complete` and finally `ESP32 connected: server accepted the device report (HTTP 200).` The phase snapshot message only describes the local lights. If the simulator repeatedly reports `task_wdt` and `IDLE0` during HTTPS setup, confirm that you copied the current sketch and restarted the simulation. Its network task shares CPU 0 with the idle task while the traffic lights continue on CPU 1.

When switching providers or restarting a Cloudflare Quick Tunnel, update `server` and replace `ca` with the current root, or remove `ca` when using the built-in bundle. Keep the same device ID, token and mode if they are still valid. The assigned ngrok URL stays the same across restarts.

### Queue mode when the server is unreachable

In queue mode, the default timer starts on the first empty queue response or after 10 simulated seconds without a server response. Each direction gets 30 seconds of green, 3 seconds of yellow and 2 seconds with both directions red. Both countdown displays follow the cycle. The timing constants are in `QueueFallback` in `StrictController.h`.

The board continues polling while it cycles. Serial Monitor prints `Queue online` roughly every 15 simulated seconds while replies are arriving. Reconnecting with an empty queue leaves the countdown unchanged. When the website sends a command, the current cycle finishes through all-red before the command starts. After the last command finishes, the default timer resumes with the opposite direction. Unconfigured boards and boards receiving HTTP 401 or 403 do not start local cycles. Mirror mode follows the simulation and returns to all-red when its lease expires. These timings are for the Wokwi demo.

## Prepare the AI model

### Try a model without a .traffic file

1. Sign in as an administrator and open **Mô phỏng giao thông → Nạp mô hình AI**. Under **Bản đồ cho mô hình**, choose the sample with four groups and eight cameras or the one with two groups and four cameras. The two-group sample uses the submodule's `simulation_4_way_2_lane` map with groups `0,1,0,1` in signal ID order. With a run open, the default is **Bản đồ hiện tại** to reuse its map, road network, signal plan and scenario settings.
2. Choose a trusted TorchScript (`.pt`, `.pth`) or ONNX (`.onnx`) traffic signal policy up to 100 MB. The submodule's `weight/traffic_policy.pt` works on the sample intersection. Choose the matching `model_meta.json` if the export needs a separate contract. The model runs on the selected simulation host. Vehicle classifiers and raw training checkpoints cannot control the lights.
3. Select **Áp dụng mô hình**, then **Phát**. Check the filename under **Điều khiển đang hoạt động** and watch the AI decisions. **Dùng chu kỳ cố định** restores the original signal timings.

Changing controllers starts a new run at zero. Export results first if you need them, and reconnect any linked ESP32 after the change. If the model fails validation, the previous run is retained. To use another intersection, load its configuration or advanced map files first. You can uncheck the embedded model when importing a `.traffic` file.

### Configure the default example

The packaged scenario includes matching PNG, network and fixed timing files with SHA-256 integrity checks. It is version **1.0.0**, from Native revision `9387d70fd0029dbc5ba3d0727c7a45ad190dd1fb`. Without an approved model, **Chạy kịch bản mẫu** runs **Chu kỳ cố định**. Loading a model for one run leaves this default unchanged.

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

In **Quản lý → Bộ điều khiển ESP32**, use **Chọn cho mô phỏng** to remember an existing board in this tab. Keep its registration, mode and private JSON. If a queue device needs a firmware update, rebuild the local Wokwi project or update `sketch.ino` and `StrictController.h` in the browser project, then restart Wokwi.

For a new board, choose the network path, create a Demo device, open the linked Wokwi ESP32 project and download the five maintained files (`sketch.ino`, `StrictController.h`, `MirrorController.h`, `diagram.json` and `libraries.txt`). Paste the private one-line configuration into Serial Monitor.

The browser Public Gateway needs a public backend. For local access in the browser, the Private Gateway requires a paid plan and a separate gateway application. The VS Code extension includes its own local gateway. Both local options use `http://host.wokwi.internal:3000`. For custom HTTPS servers supply the verified root CA PEM. See [Wokwi networking](https://docs.wokwi.com/guides/esp32-wifi).

1. In **Mô phỏng giao thông**, load a fixed-timing scenario or use **Nạp mô hình AI** with a compatible map. For a two-group, four-camera model, choose **Ngã tư mẫu · 2 nhóm đèn · 4 camera**.
2. Under **Đầu ra ESP32**, check the selected board. Verify the mapping in **Thiết lập và ghép nhóm đèn**. Queue devices use A for north–south and B for east–west. Demo devices support up to four groups.
3. Click **Gửi trực tiếp đến ESP32**, then **Phát**. If Wokwi has yet to report, the website waits for it. **Hủy chờ kết nối** cancels the wait. Queue devices must finish pending commands before linking and complete the current default phase cycle before showing live colors. Manual commands are locked while linked.
4. Compare the simulation colors with the reported lamp colors. **Tạm dừng** requests all red and keeps the link. Use **Ngắt liên kết** before switching devices or returning to the queue and default timer.

Live output follows the current run, including local computation at 1× speed. Keep the simulation open while sending. Report age uses real time. Completion and loss of the live source request all red. Allow for network delay and the board's clearance interval. Standard backend startup prepares the required tables automatically.

## Release rehearsal

1. Run setup on the presentation machine, load the example and check fixed/AI source labels.
2. Evaluate the actual reviewed model with one seed, then three; export results and inspect demand matches, wait/throughput/unserved counts and removed vehicles.
3. Use the actual Wokwi project: first report, link, play, pause, disconnect/reconnect. Measure visible delay. This change does not include a verified live Wokwi result.
4. Restart the backend, create a fresh run and explicitly relink. Live runs are process-local and are not restored on restart.
5. Check the target browser, keyboard and phone layout. Electron layout tests do not establish Firefox/Safari or physical-phone compatibility.
