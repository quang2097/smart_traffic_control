# Smart Traffic Android

**Mô phỏng bản đồ** uploads the selected PNG/`.nodes`/`.signals` scenario and optional training-notebook deployment policy to the authenticated backend. The server runs the simulation and policy; the app displays state and pauses advancement in the background. The server needs the built simulation runtime and policy dependencies. See [simulation setup and model contract](../Simulation/README.md). Run `npm run test:simulation` against a disposable emulator and test database for the native workflow check.

Capacitor Android application using the shared web interface and native HTTP/cookie transport. See the [client setup and connection guide](../README.md).

The app bundles the current web workspaces, administrator account lock/unlock/delete controls and simplified traffic simulation. Phone layouts use stacked account cards, full-width comparison controls, touch-sized buttons and safe-area padding. ESP32 controls follow the map on narrow screens; the map remains scrollable until touch interaction is enabled. Confirmation dialogs support Android Back; permanent deletion requires the account email. No browser `confirm()` or `prompt()` is used by account management.

Rebuild and install the APK after shared UI changes. `npm run test:smoke` checks the installed debug APK using its real native HTTP/session transport and synthetic account fixtures, including lock/unlock/delete, email confirmation, Back cancellation, failure recovery, ordinary-user access restrictions and the trimmed simulation screen. Set `ANDROID_HOME` and `ANDROID_SERIAL` when testing a non-default SDK or emulator. Screenshots are written under `android/app/build/outputs`.

Install dependencies in `Web/frontend` and `Android`, then run `npm run build` here for a debug APK, or `npm run sync` and `npm run open` to work in Android Studio. Java 21 and Android SDK 36 are required. The default backend is `http://10.0.2.2:3000` for the Android emulator; a physical phone needs the backend PC's LAN address or USB port reversal. Change this in the app's connection panel.

The Hanoi camera viewer supports road/camera selection, demo images, snapshots and MJPEG through the native authenticated media bridge. Camera playback stops when the activity goes to the background and can be reconnected on return. Configure authorized camera sources on the backend as described in [the camera guide](../Web/CAMERAS.md). After installing a current debug APK on a disposable emulator, `npm run test:camera` runs real camera/backend integration tests and saves a screenshot.

## Default server library

The backend lists files in `Web/backend/demo-library/videos`, `models` and `policies` (or an absolute `AI_LIBRARY_DIR` with these subfolders). Add your own videos/checkpoints and refresh the library in the app. No sample assets are passed off as real traffic data. The video route supports authenticated byte-range playback and seeking. Classification models selected from the server stay on the server; inference runs there.
Android only offers server videos and server model/policy selectors. No local video, model or configuration file pickers are rendered. Touch-drag a crop box, choose the input resolution, then play to classify. The RL screen remains under development and does not execute policies. Use `npm run test:ai` with a disposable debug emulator and initialized test database for the real native workflow test.
