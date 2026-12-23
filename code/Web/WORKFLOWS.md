# Screens and workflows

Web, Desktop and Android share this navigation. Signing in opens **Tổng quan**, unless a permitted deep link or saved startup preference selects another page. On phones and tablets, the menu button opens the complete grouped navigation. Escape or the backdrop closes it.

| Group | Page | Purpose | Access |
| --- | --- | --- | --- |
| Vận hành | Tổng quan | Saved intersection counts, controller connectivity, intersection list and shortcuts | Both roles; controller counts are admin-only |
| Vận hành | Giám sát tín hiệu | Signal phases, countdowns, search, favorites, history and junction deletion | Both roles; deletion is admin-only |
| Quản lý | Nút giao & chu kỳ | Add intersections, edit signal timing and delete junctions | Admin |
| Quản lý | Bộ điều khiển ESP32 | Enrollment, connectivity, commands and reported output | Admin |
| Quản lý | Tài khoản & truy cập | Create accounts and review password recovery requests | Admin |
| Thử nghiệm | Mô phỏng giao thông | Scenario execution, AI policies, linked ESP32 and comparisons | Both roles; execution controls remain admin-only |
| Thử nghiệm | Phân tích video | Video classification experiments | Existing role permissions |
| Hệ thống | Cài đặt | Account details, password change, appearance, startup page and server connection | Both roles |

## Configure and monitor an intersection

1. As an administrator, open **Quản lý → Nút giao & chu kỳ**.
2. Choose **Thêm nút giao**, enter its name and location, and create it. New intersections start with an all-red hold.
3. Open **Cấu hình tín hiệu** on the intersection, select its mode, edit the timings, then save.
4. Open **Vận hành → Giám sát tín hiệu** to inspect signal phases and countdowns. Both roles can search, filter and inspect change history here.

Administrators can click **Xóa nút giao** directly on a junction card in monitoring or management. Confirmation identifies the junction and explains removal of its history and associated ESP32. Cancel leaves it intact. Deletion also revokes its live simulation link and refreshes the overview. Concurrent changes require reloading before deletion.

The hardware traffic-camera page is hidden from navigation, startup preferences and overview shortcuts by default. Simulated queue-camera measurements and local video experiments remain available.

Monitoring colors are calculated from saved timings and the server clock. Device reports belong to **Bộ điều khiển ESP32**. The overview presents configuration counts and connectivity, without treating them as confirmed lamp output or AI performance measurements. Failed requests show unavailable values and a retry action.

## Accounts and personal settings

Administrators create accounts from **Tài khoản & truy cập → Tạo tài khoản**. The form stays inside the application shell; cancel returns to account administration. A separate recovery card opens the existing identity review and password recovery process.

All users open **Cài đặt** for their account ID, password change, appearance and startup preference. The account menu also links to settings and provides sign-out. Browser Back/Forward and hashes such as `#monitor`, `#simulation` and `#administration` remain supported. Invalid, hidden or unauthorized destinations return to the overview.

## Run an experiment

Open **Thử nghiệm → Mô phỏng giao thông**, load the prepared example and start playback. See the [demo quick-start](../DEMO_QUICKSTART.md) for runtime, model and Wokwi setup. **Phân tích video** remains a separate experiment with its own media and models.

Use **Nhập cấu hình .traffic** next to the example action to load a configuration exported by the submodule. It restores the embedded map, road/lane network, signal groups and supported settings. See [configuration imports](SIMULATION_CONFIGURATIONS.md) for limits and model packaging.

The main simulation screen follows three steps: **1. Chọn kịch bản → 2. Chọn bộ điều khiển → 3. Chạy mô phỏng**. Scenario imports load the map, roads, signals, groups and simulation settings. Embedded model files, model metadata and saved AI-enabled flags are ignored.

For fixed timing, choose **Chu kỳ cố định · tự đặt thời gian** in step 2. Set green seconds for each group, yellow, all-red Tr and Tg, then click **Áp dụng thời gian trên web**. These values replace the scenario's saved timings in the running simulation; the original file stays unchanged. Green includes Tg. Groups rotate in order with Native applying yellow and Tr between them. Signal formats 8–9 are supported, including the current submodule configurations.

For AI, choose **AI · nạp mô hình riêng**, select the deployment `.pt`/`.pth`/`.onnx` file and optional JSON companion, then click **Nạp AI vào kịch bản**. The current map and network are reused. The model is validated against the scenario before the previous run is replaced. **Quyết định mới nhất của AI** opens when AI is active.

Applying either controller starts a fresh paused run at 0 seconds. Press **Phát** at step 3. Wokwi output and AI-versus-fixed comparisons are optional, collapsed sections; neither is required to watch the map.
