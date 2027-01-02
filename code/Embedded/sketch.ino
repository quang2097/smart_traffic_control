#include <Arduino.h>
#include <WiFi.h>
#include <esp_http_client.h>
#include <esp_freertos_hooks.h>
#include <sdkconfig.h>
#if CONFIG_MBEDTLS_CERTIFICATE_BUNDLE && !CONFIG_MBEDTLS_CERTIFICATE_BUNDLE_DEFAULT_NONE
#include <esp_crt_bundle.h>
#include <mbedtls/ssl.h>
#define TRAFFIC_BUILTIN_CA 1
#else
#define TRAFFIC_BUILTIN_CA 0
#endif
#include <Preferences.h>
#include <ArduinoJson.h>
#include <esp_timer.h>
#include <TM1637Display.h>

#include "StrictController.h"
#include "MirrorController.h"

const uint8_t LAMP_PINS[2][3] = {
    {25, 26, 27}, // North/South: red, yellow, green
    {18, 19, 21}  // East/West
};

enum class ControllerMode {
    Queue,
    Mirror
};

StrictController queueController;
QueueFallback fallback;
MirrorController mirrorController;
portMUX_TYPE controllerMux = portMUX_INITIALIZER_UNLOCKED;
TM1637Display direction1Display(4, 5);
TM1637Display direction2Display(16, 17);

String backend;
String deviceId;
String token;
String ssid;
String password;
String ca;
String bootId;
ControllerMode controllerMode = ControllerMode::Queue;
esp_http_client_handle_t http = nullptr;
String reply;
bool serverConnected = false;
uint64_t retryAfter = 0;
constexpr int REPORT_TIMEOUT_MS = 10000;
constexpr int WOKWI_HTTPS_CONNECT_MS = 30000;
uint64_t requestStarted = 0;
bool requestConnected = false;

#if TRAFFIC_BUILTIN_CA && defined(MBEDTLS_KEY_EXCHANGE_ECDHE_RSA_ENABLED) && defined(MBEDTLS_GCM_C)
// Some tunnel edges offer both ECDSA and RSA certificates. After a failed
// handshake, try RSA signature verification once per Wi-Fi association.
// Both options use ephemeral ECDH and the normal hostname and CA checks.
bool tryRsaCertificate = false;
bool triedRsaCertificate = false;

esp_err_t attachBundleForRsa(void* conf) {
    const esp_err_t result = esp_crt_bundle_attach(conf);
    if (result != ESP_OK) return result;
    static const int suites[] = {
        MBEDTLS_TLS_ECDHE_RSA_WITH_AES_128_GCM_SHA256,
        MBEDTLS_TLS_ECDHE_RSA_WITH_AES_256_GCM_SHA384,
        0
    };
    mbedtls_ssl_conf_ciphersuites(static_cast<mbedtls_ssl_config*>(conf), suites);
    return ESP_OK;
}
#define TRAFFIC_WOKWI_RSA 1
#else
#define TRAFFIC_WOKWI_RSA 0
#endif

#if INCLUDE_eTaskGetState && !configIDLE_SHOULD_YIELD
TaskHandle_t networkTask = nullptr;

// On CPU 0, let IDLE0 run normally, then give the rest of its slice to
// the equal-priority network worker only when that worker is runnable.
// Never wait, allocate, log or perform I/O in the idle hook.
bool yieldToWokwiNetwork() {
    if (eTaskGetState(networkTask) != eReady) return true;
    taskYIELD();
    return false;
}
#endif

uint64_t nowMs() {
    return static_cast<uint64_t>(esp_timer_get_time()) / 1000ULL;
}

const char* phaseName(Phase phase) {
    switch (phase) {
        case Phase::Green:
            return "green";
        case Phase::Yellow:
            return "yellow";
        case Phase::Clearance:
            return "clearance";
        default:
            return "waiting";
    }
}

void applyLamps(const uint8_t phases[2]) {
    for (uint8_t group = 0; group < 2; ++group) {
        digitalWrite(LAMP_PINS[group][0], phases[group] == 0 ? HIGH : LOW);
        digitalWrite(LAMP_PINS[group][1], phases[group] == 1 ? HIGH : LOW);
        digitalWrite(LAMP_PINS[group][2], phases[group] == 2 ? HIGH : LOW);
    }
}

void updateCountdownDisplays(uint32_t now) {
    uint32_t northSouthSeconds = 0;
    uint32_t eastWestSeconds = 0;

    portENTER_CRITICAL(&controllerMux);
    if (controllerMode == ControllerMode::Queue && !fallback.mirroring(queueController)) {
        const auto& timer = fallback.output(queueController);
        northSouthSeconds =
            (timer.remainingForDirection(true, now) + 999U) / 1000U;
        eastWestSeconds =
            (timer.remainingForDirection(false, now) + 999U) / 1000U;
    }
    portEXIT_CRITICAL(&controllerMux);

    // setup() already drew zeros. Avoid repeated GPIO transfers while the
    // simulated CPU is handling TLS or the displayed values have not changed.
    static uint32_t previousNorth = 0, previousEast = 0;
    if (northSouthSeconds != previousNorth) {
        direction1Display.showNumberDec(northSouthSeconds > 9999U ? 9999U : northSouthSeconds, false);
        previousNorth = northSouthSeconds;
    }
    if (eastWestSeconds != previousEast) {
        direction2Display.showNumberDec(eastWestSeconds > 9999U ? 9999U : eastWestSeconds, false);
        previousEast = eastWestSeconds;
    }
}

void configure(const String& line) {
    StaticJsonDocument<8192> doc;
    if (deserializeJson(doc, line)) {
        Serial.println("Invalid JSON configuration.");
        return;
    }

    portENTER_CRITICAL(&controllerMux);
    bool idle = controllerMode == ControllerMode::Queue && !fallback.liveRequested()
        ? queueController.phase == Phase::Waiting && !queueController.active.id
        : mirrorController.deadline == 0;
    portEXIT_CRITICAL(&controllerMux);

    if (!idle) {
        Serial.println("Configuration is locked while a phase is active.");
        return;
    }

    String url = doc["server"] | "";
    String id = doc["deviceId"] | "";
    String key = doc["token"] | "";
    if (!doc["ca"].isNull() && !doc["ca"].is<const char*>()) {
        Serial.println("The ca field must be a PEM string. Omit ca to use the ESP32 CA bundle.");
        return;
    }
    String root = doc["ca"] | "";
    // Serial JSON can contain a PEM copied from a second JSON string.
    // Normalize escaped line breaks before checking its boundaries and size.
    root.replace("\\r\\n", "\n");
    root.replace("\\n", "\n");
    root.replace("\r\n", "\n");
    root.trim();
    if (root.startsWith("\xEF\xBB\xBF")) root.remove(0, 3);
    if (root.length() >= 2 && root.startsWith("\"") && root.endsWith("\"")) {
        root.remove(root.length() - 1);
        root.remove(0, 1);
    }
    root.trim();
    String mode = doc["mode"] | "queue";
    if (
        (!url.startsWith("http://") && !url.startsWith("https://")) ||
        id.length() != 36 ||
        key.length() != 64 ||
        (mode != "queue" && mode != "simulation_mirror")
    ) {
        Serial.println(
            "Supply server, deviceId, token and mode."
        );
        return;
    }

    while (url.endsWith("/")) url.remove(url.length() - 1);
    if (url.startsWith("https://")) {
        if (root.isEmpty() && !TRAFFIC_BUILTIN_CA) {
            Serial.println("No built-in CA bundle. Choose CA PEM on the ESP32 page and copy the JSON again.");
            return;
        }
        if (root.length() >= 4000) {
            Serial.println("HTTPS ca is too long. Supply one root PEM under 4000 bytes.");
            return;
        }
        if (!root.isEmpty() && (!root.startsWith("-----BEGIN CERTIFICATE-----") ||
            !root.endsWith("-----END CERTIFICATE-----"))) {
            Serial.println("HTTPS ca has missing or damaged PEM markers. Copy the complete JSON from the ESP32 page.");
            if (TRAFFIC_BUILTIN_CA) Serial.println("Choose short JSON without ca to use the ESP32 CA bundle.");
            return;
        }
    }

    Preferences prefs;
    if (!prefs.begin("traffic", false)) {
        Serial.println("Cannot open connection storage.");
        return;
    }
    prefs.putString("server", url);
    prefs.putString("id", id);
    prefs.putString("token", key);
    prefs.putString("ssid", doc["ssid"] | "Wokwi-GUEST");
    prefs.putString("password", doc["password"] | "");
    if (root.isEmpty()) {
        if (prefs.isKey("ca")) prefs.remove("ca");
    } else prefs.putString("ca", root);
    prefs.putString("mode", mode);
    const bool saved = prefs.getString("server", "") == url &&
        prefs.getString("id", "") == id && prefs.getString("token", "") == key &&
        prefs.getString("ca", "") == root && prefs.getString("mode", "") == mode &&
        prefs.getString("ssid", "") == (doc["ssid"] | "Wokwi-GUEST") &&
        prefs.getString("password", "") == (doc["password"] | "");
    prefs.end();
    if (!saved) {
        Serial.println("Could not save the complete connection. Check storage and re-enter the JSON.");
        return;
    }

    // A user may paste a replacement URL while the default cycle is running.
    // Leave the lamp loop in charge until it reaches the end of clearance.
    if (controllerMode == ControllerMode::Queue) {
        portENTER_CRITICAL(&controllerMux);
        fallback.inhibit();
        bool finishing = fallback.active();
        portEXIT_CRITICAL(&controllerMux);
        if (finishing) Serial.println("Configuration saved. Waiting for the local cycle to finish.");
        while (finishing) {
            vTaskDelay(pdMS_TO_TICKS(20));
            portENTER_CRITICAL(&controllerMux);
            finishing = fallback.active();
            portEXIT_CRITICAL(&controllerMux);
        }
    }
    Serial.println("Connection saved. Restarting with both directions red.");
    delay(50);
    ESP.restart();
}

void handleNetworkFault() {
    portENTER_CRITICAL(&controllerMux);
    queueController.networkFault();
    mirrorController.fault();
    portEXIT_CRITICAL(&controllerMux);
}

esp_err_t receiveHttp(esp_http_client_event_t* event) {
    if (event->event_id == HTTP_EVENT_ON_CONNECTED) {
        requestConnected = true;
        if (backend.startsWith("https://")) {
            Serial.printf("HTTPS handshake complete after %lu ms. Sending device report.\n",
                static_cast<unsigned long>(nowMs() - requestStarted));
        }
    } else if (event->event_id == HTTP_EVENT_HEADER_SENT) {
        requestConnected = true;
    }
    if (event->event_id == HTTP_EVENT_ON_DATA && event->data_len > 0 &&
        esp_http_client_get_status_code(event->client) == 200 &&
        reply.length() + event->data_len <= 2048) {
        reply.concat(static_cast<const char*>(event->data), event->data_len);
    }
    return ESP_OK;
}

void closeHttp() {
    if (http) esp_http_client_cleanup(http);
    http = nullptr;
    serverConnected = false;
}

bool postJson(const String& path, const String& payload, String& responseBody) {
    // A configuration change reboots the controller, so the endpoint stays
    // fixed for the lifetime of this client. Reuse TLS between reports.
    if (!http) {
        String url = backend + path;
        esp_http_client_config_t config = {};
        config.url = url.c_str();
        config.method = HTTP_METHOD_POST;
        config.timeout_ms = REPORT_TIMEOUT_MS;
        config.disable_auto_redirect = true;
        config.event_handler = receiveHttp;
        if (backend.startsWith("https://")) {
            // Wokwi can take several simulated seconds to verify the certificate chain.
            if (ssid == "Wokwi-GUEST") config.timeout_ms = WOKWI_HTTPS_CONNECT_MS;
            if (!ca.isEmpty()) config.cert_pem = ca.c_str();
#if TRAFFIC_BUILTIN_CA
            else {
                config.crt_bundle_attach = esp_crt_bundle_attach;
#if TRAFFIC_WOKWI_RSA
                if (tryRsaCertificate) {
                    Serial.println("Wokwi HTTPS: trying ECDHE-RSA with the ESP32 CA bundle.");
                    config.crt_bundle_attach = attachBundleForRsa;
                }
#endif
            }
#else
            else {
                Serial.println("HTTPS needs a CA PEM on this ESP32 build.");
                retryAfter = nowMs() + 15000;
                return false;
            }
#endif
        }
        http = esp_http_client_init(&config);
        if (!http) {
            Serial.println("Cannot initialize HTTP client. Check the server URL.");
            retryAfter = nowMs() + 10000;
            return false;
        }
        esp_http_client_set_header(http, "Content-Type", "application/json");
        esp_http_client_set_header(http, "Authorization", ("Bearer " + token).c_str());
        if (backend.startsWith("https://")) {
            const char* provider = backend.endsWith(".trycloudflare.com") ? "Cloudflare" :
                backend.endsWith(".ngrok-free.dev") || backend.endsWith(".ngrok-free.app") ? "ngrok" : "custom host";
            Serial.printf("Connecting to HTTPS server (%s)...\n", provider);
        }
    }
    reply = "";
    requestConnected = false;
    requestStarted = nowMs();
    esp_http_client_set_post_field(http, payload.c_str(), payload.length());
    esp_err_t err = esp_http_client_perform(http);
    const int status = esp_http_client_get_status_code(http);
    if (err != ESP_OK || status != 200) {
        if (err != ESP_OK) {
            Serial.printf("%s after %lu ms (%s). Retrying in 5 s.\n", esp_err_to_name(err),
                static_cast<unsigned long>(nowMs() - requestStarted),
                requestConnected ? "report exchange" : "connection setup");
#if TRAFFIC_WOKWI_RSA
            if (err == ESP_ERR_HTTP_CONNECT && !requestConnected &&
                ssid == "Wokwi-GUEST" && ca.isEmpty() &&
                backend.startsWith("https://") && backend.endsWith(".trycloudflare.com")) {
                if (!triedRsaCertificate) {
                    triedRsaCertificate = tryRsaCertificate = true;
                } else if (tryRsaCertificate) {
                    tryRsaCertificate = false;
                    Serial.println("Alternate handshake failed. Returning to default TLS. Local option: Start-Wokwi-Local.ps1 in VS Code.");
                }
            }
#endif
        } else if (status == 401 || status == 403) {
            portENTER_CRITICAL(&controllerMux);
            fallback.inhibit();
            portEXIT_CRITICAL(&controllerMux);
            Serial.printf("HTTP %d: check device ID, token, mode and enabled status.\n", status);
        } else {
            Serial.printf("HTTP %d: check the current tunnel URL and backend.\n", status);
        }
        closeHttp();
        retryAfter = nowMs() + 5000;
        return false;
    }
    if (!serverConnected) esp_http_client_set_timeout_ms(http, REPORT_TIMEOUT_MS);
    responseBody = reply;
    return true;
}

bool acceptResponse(bool valid) {
    if (!valid) {
        Serial.println("HTTP 200 but unexpected response. Check the URL and device mode.");
        closeHttp();
        retryAfter = nowMs() + 5000;
        handleNetworkFault();
        return false;
    }
    if (!serverConnected) Serial.println("ESP32 connected: server accepted the device report (HTTP 200).");
    serverConnected = true;
    return true;
}

void applyMirrorSnapshot(JsonVariantConst snapshot, uint64_t requestedAt) {
    if (snapshot.isNull()) {
        portENTER_CRITICAL(&controllerMux);
        mirrorController.fault();
        portEXIT_CRITICAL(&controllerMux);
        return;
    }
    JsonArrayConst phases = snapshot["phases"];
    if (phases.size() != 4) { handleNetworkFault(); return; }
    uint8_t values[4];
    for (uint8_t i = 0; i < 4; ++i) {
        if (!phases[i].is<uint8_t>()) { handleNetworkFault(); return; }
        values[i] = phases[i];
    }
    const uint32_t sequence = snapshot["seq"] | 0;
    const char* linkId = snapshot["linkId"] | "";
    const uint32_t lease = snapshot["leaseMs"] | 0;
    portENTER_CRITICAL(&controllerMux);
    mirrorController.offer(linkId, sequence, values, lease, requestedAt);
    mirrorController.tick(nowMs());
    portEXIT_CRITICAL(&controllerMux);
}

void pollQueue(uint64_t now, uint64_t& lastPoll) {
    static uint32_t interval = 1000;
    if (now - lastPoll < interval) return;
    lastPoll = now;

    StaticJsonDocument<1024> report;
    report["deviceId"] = deviceId;
    report["bootId"] = bootId;
    report["liveCapable"] = true;
    portENTER_CRITICAL(&controllerMux);
    const bool live = fallback.liveRequested();
    const bool mirroring = fallback.mirroring(queueController);
    const uint8_t ns = mirrorController.phases[0], ew = mirrorController.phases[1];
    const auto reportTime = static_cast<uint32_t>(nowMs());
    report["phase"] = phaseName(queueController.phase);
    report["completedId"] = queueController.completedId;
    report["remainingMs"] = queueController.remaining(reportTime);
    if (queueController.active.id) report["activeId"] = queueController.active.id;
    else report["activeId"] = nullptr;
    const bool local = fallback.active();
    const auto& timer = fallback.output(queueController);
    const Phase localPhase = timer.phase;
    const bool localRedNS = timer.active.redNorthSouth;
    const uint32_t localRemaining = timer.remaining(reportTime);
    portEXIT_CRITICAL(&controllerMux);
    if (mirroring) {
        JsonArray lamps = report.createNestedArray("livePhases");
        lamps.add(ns);
        lamps.add(ew);
    } else if (local) {
        report["fallback"]["phase"] = phaseName(localPhase);
        report["fallback"]["redAxis"] = localRedNS ? "north_south" : "east_west";
        report["fallback"]["remainingMs"] = localRemaining;
    }

    String payload, responseBody;
    serializeJson(report, payload);
    if (!postJson("/api/embedded/exchange", payload, responseBody)) {
        handleNetworkFault();
        return;
    }

    StaticJsonDocument<1024> response;
    if (!acceptResponse(!deserializeJson(response, responseBody) && response["protocol"] == 1 &&
                        response.containsKey("next") &&
                        (response["next"].isNull() || response["next"].is<JsonObject>()))) return;

    JsonVariantConst next = response["next"];
    const bool empty = next.isNull();
    if (response.containsKey("live")) {
        JsonVariantConst packet = response["live"];
        if (!empty || packet["protocol"] != 2 || !packet.containsKey("snapshot")) {
            handleNetworkFault();
            return;
        }
        interval = 250;
        portENTER_CRITICAL(&controllerMux);
        fallback.requestLive();
        portEXIT_CRITICAL(&controllerMux);
        if (!live) Serial.println("Live simulation linked. Waiting for local clearance.");
        // The first snapshot must have been requested after local clearance.
        if (mirroring) applyMirrorSnapshot(packet["snapshot"], now);
        return;
    }
    interval = 1000;
    if (live) Serial.println("Live simulation disconnected. Returning to queue.");
    const char* axis = next["redAxis"] | "";
    const bool redNS = strcmp(axis, "north_south") == 0;
    const Command command(next["id"] | 0, redNS, next["redSeconds"] | 0,
                          next["yellowSeconds"] | 0, next["clearanceSeconds"] | 0);
    const uint64_t acceptedAt = nowMs();
    portENTER_CRITICAL(&controllerMux);
    if (live) mirrorController.fault();
    fallback.accepted(acceptedAt, empty);
    const auto previousPending = queueController.pending.id;
    if (empty) {
        queueController.cancelPending();
    } else if (redNS || strcmp(axis, "east_west") == 0) {
        queueController.offer(command);
    }
    const auto pending = queueController.pending.id;
    const auto active = queueController.active.id;
    portEXIT_CRITICAL(&controllerMux);

    // Log successful polling periodically even when there is no lamp change.
    static uint64_t lastStatus = 0;
    if (pending && pending != previousPending) {
        Serial.printf("Queue: command #%lu received. Waiting for clearance.\n",
            static_cast<unsigned long>(pending));
    }
    if (!lastStatus || acceptedAt - lastStatus >= 15000) {
        lastStatus = acceptedAt;
        if (!active && empty) Serial.println("Queue online. No commands. Default timer running.");
        else Serial.printf("Queue online. Active #%lu, pending #%lu.\n",
            static_cast<unsigned long>(active), static_cast<unsigned long>(pending));
    }
}

void pollMirror(uint64_t now, uint64_t& lastPoll) {
    if (now - lastPoll < 100) return;
    lastPoll = now;

    uint8_t phases[4] = {0, 0, 0, 0};
    portENTER_CRITICAL(&controllerMux);
    memcpy(phases, mirrorController.phases, sizeof(phases));
    portEXIT_CRITICAL(&controllerMux);

    StaticJsonDocument<512> report;
    report["deviceId"] = deviceId;
    report["bootId"] = bootId;
    JsonArray values = report.createNestedArray("phases");
    for (uint8_t phase : phases) values.add(phase);

    String payload, responseBody;
    serializeJson(report, payload);
    if (!postJson("/api/embedded/mirror/exchange", payload, responseBody)) {
        handleNetworkFault();
        return;
    }

    StaticJsonDocument<1024> response;
    if (!acceptResponse(!deserializeJson(response, responseBody) && response["protocol"] == 2)) return;

    applyMirrorSnapshot(response["snapshot"], now);
}

// Only the local VS Code build echoes incoming characters. Never print
// credentials loaded from storage. Both CR and LF submit a line.
#ifdef TRAFFIC_WOKWI_LOCAL
constexpr bool echoSerialInput = true;
#else
constexpr bool echoSerialInput = false;
#endif

void readSerialConfig() {
    static String line;
    static bool discard = false;
    while (Serial.available()) {
        const int ch = Serial.read();
        if (ch < 0) break;
        if (ch == 0x15 || ch == 0x03) { // Ctrl+U or Ctrl+C
            if (echoSerialInput && line.length()) Serial.println();
            line = "";
            discard = false;
            Serial.println("Input cleared. Paste one line and press Enter.");
        } else if (ch == '\r' || ch == '\n') {
            // Empty lines include the LF of a CRLF pair.
            if (!discard && line.length()) {
                if (echoSerialInput) Serial.println();
                if (line == "?") Serial.println("Serial input OK. Paste connection JSON and press Enter.");
                else configure(line);
            }
            line = "";
            discard = false;
        } else if (discard) {
            continue;
        } else if (ch == '\b' || ch == 0x7f) {
            if (line.length()) {
                line.remove(line.length() - 1);
                if (echoSerialInput) Serial.print("\b \b");
            }
        } else if (ch >= 0x20 || ch == '\t') {
            if (!line.length()) {
                if (ch == ' ' || ch == '\t') continue;
                if (!echoSerialInput) Serial.println("Input received (hidden). Enter to submit, Ctrl+U to clear.");
            }
            if (line.length() >= 8000 || !line.concat(static_cast<char>(ch))) {
                // Never parse a truncated credential or the tail of an oversized paste.
                line = "";
                discard = true;
                Serial.println("\r\nInput too long. Press Enter, then paste a shorter line.");
                continue;
            }
            if (echoSerialInput) Serial.write(static_cast<uint8_t>(ch));
        }
    }
}

void communication(void*) {
    uint64_t lastPoll = 0;
    uint64_t lastWifiAttempt = nowMs();
    bool wifiUp = false;
    if (!backend.isEmpty()) {
#if INCLUDE_eTaskGetState && !configIDLE_SHOULD_YIELD
        if (ssid == "Wokwi-GUEST" && backend.startsWith("https://")) {
            networkTask = xTaskGetCurrentTaskHandle();
            if (esp_register_freertos_idle_hook_for_cpu(yieldToWokwiNetwork, 0) != ESP_OK)
                Serial.println("Using default CPU time slicing.");
        }
#endif
        Serial.println("Connecting to Wi-Fi...");
        // Wokwi-GUEST is on channel 6. Other networks still use normal scanning.
        WiFi.begin(ssid.c_str(), password.c_str(), ssid == "Wokwi-GUEST" ? 6 : 0);
    }
    for (;;) {
        readSerialConfig();

        uint64_t now = nowMs();
        if (backend.isEmpty()) {
            vTaskDelay(pdMS_TO_TICKS(20));
            continue;
        }
        if (WiFi.status() != WL_CONNECTED) {
            if (wifiUp) {
                Serial.println("Wi-Fi disconnected. Waiting for reconnection.");
                wifiUp = false;
                lastWifiAttempt = now;
                closeHttp();
                handleNetworkFault();
            }
            // Let the driver finish association and DHCP before retrying.
            // Reapplying WiFi.begin() while associating rejects the configuration.
            if (now - lastWifiAttempt >= 30000) {
                Serial.printf("Still waiting for Wi-Fi (status %d). Retrying.\n", int(WiFi.status()));
                lastWifiAttempt = now;
                WiFi.reconnect();
            }
            vTaskDelay(pdMS_TO_TICKS(20));
            continue;
        }
        if (!wifiUp) {
            wifiUp = true;
            retryAfter = 0;
#if TRAFFIC_WOKWI_RSA
            triedRsaCertificate = tryRsaCertificate = false;
#endif
            Serial.printf("Wi-Fi connected. IP: %s\n", WiFi.localIP().toString().c_str());
            if (backend.startsWith("https://"))
                Serial.println(ca.isEmpty() ? "HTTPS: ESP32 CA bundle." : "HTTPS: configured CA.");
        }
        if (now < retryAfter) {
            vTaskDelay(pdMS_TO_TICKS(20));
            continue;
        }

        if (controllerMode == ControllerMode::Queue)
            pollQueue(now, lastPoll);
        else
            pollMirror(now, lastPoll);
        vTaskDelay(pdMS_TO_TICKS(20));
    }
}

void setup() {
    Serial.setRxBufferSize(8192);
    Serial.begin(115200);
    Serial.setTimeout(10);
    direction1Display.setBrightness(0x0f);
    direction2Display.setBrightness(0x0f);
    direction1Display.showNumberDec(0, false);
    direction2Display.showNumberDec(0, false);
    for (uint8_t group = 0; group < 2; ++group)
        for (uint8_t pin : LAMP_PINS[group])
            pinMode(pin, OUTPUT);

    uint8_t allRed[2] = {0, 0};
    applyLamps(allRed);
    queueController.begin();
    mirrorController.fault();

    char boot[33];
    snprintf(boot, sizeof(boot), "%08x%08x%08x%08x",
        esp_random(), esp_random(), esp_random(), esp_random());
    bootId = boot;

    Preferences prefs;
    prefs.begin("traffic", true);
    backend = prefs.getString("server", "");
    deviceId = prefs.getString("id", "");
    token = prefs.getString("token", "");
    ssid = prefs.getString("ssid", "Wokwi-GUEST");
    password = prefs.getString("password", "");
    ca = prefs.getString("ca", "");
    controllerMode = prefs.getString("mode", "queue") == "simulation_mirror"
        ? ControllerMode::Mirror
        : ControllerMode::Queue;
    prefs.end();
    fallback.begin(nowMs(), controllerMode == ControllerMode::Queue && !backend.isEmpty());

    WiFi.persistent(false);
    WiFi.mode(WIFI_STA);
    WiFi.setAutoReconnect(true);

    if (backend.isEmpty()) {
        Serial.println(echoSerialInput
            ? "Paste connection JSON and press Enter. JSON and token are visible."
            : "Paste connection JSON and press Enter. Input is hidden. Type ? then Enter to test.");
    } else Serial.printf("Saved ESP32 configuration loaded. Mode=%s\n",
        controllerMode == ControllerMode::Queue ? "queue" : "simulation_mirror");
    // TLS can occupy CPU 0 longer than the watchdog interval before perform()
    // returns. Share time slices with IDLE0 even during that synchronous call.
    if (xTaskCreatePinnedToCore(communication, "network", 16384, nullptr,
                                tskIDLE_PRIORITY, nullptr, 0) != pdPASS) {
        Serial.println("Cannot start network task. Check available memory.");
    }
}

void loop() {
    static uint8_t previous[2] = {255, 255};
    static uint32_t previousId = 0;
    static bool wasLocal = false;
    const uint64_t clockMs = nowMs();
    const uint32_t now = static_cast<uint32_t>(clockMs);
    bool local = false;
    uint8_t phases[2] = {0, 0};
    uint32_t activeId = 0;
    static uint32_t lastCountdownUpdate = 0;

    portENTER_CRITICAL(&controllerMux);
    if (controllerMode == ControllerMode::Queue)
        fallback.tick(queueController, clockMs);
    const bool liveOutput = controllerMode == ControllerMode::Mirror || fallback.mirroring(queueController);
    if (!liveOutput) {
        local = fallback.active();
        const auto& timer = fallback.output(queueController);
        if (timer.phase == Phase::Green)
            phases[timer.active.redNorthSouth ? 1 : 0] = 2;
        else if (timer.phase == Phase::Yellow)
            phases[timer.active.redNorthSouth ? 1 : 0] = 1;
        activeId = queueController.active.id;
    } else {
        mirrorController.tick(clockMs);
        phases[0] = mirrorController.phases[0];
        phases[1] = mirrorController.phases[1];
    }
    portEXIT_CRITICAL(&controllerMux);

    if (local != wasLocal) {
        Serial.println(local ? "Default timer active. Alternating local phases." :
                               "Default cycle complete. Both directions cleared.");
        wasLocal = local;
    }
    bool changed = memcmp(previous, phases, sizeof(phases)) != 0 ||
        (controllerMode == ControllerMode::Queue && previousId != activeId);
    if (changed) {
        applyLamps(phases);
        memcpy(previous, phases, sizeof(phases));
        previousId = activeId;
        if (local) Serial.printf("Default timer: NS=%s EW=%s\n",
            phases[0] == 2 ? "green" : phases[0] == 1 ? "yellow" : "red",
            phases[1] == 2 ? "green" : phases[1] == 1 ? "yellow" : "red");
        else if (activeId) Serial.printf("Queue: command #%lu, phase=%s\n",
            static_cast<unsigned long>(activeId),
            phases[0] == 2 || phases[1] == 2 ? "green" :
            phases[0] == 1 || phases[1] == 1 ? "yellow" : "all-red");
        else if (liveOutput) Serial.printf("Live simulation: NS=%s EW=%s\n",
            phases[0] == 2 ? "green" : phases[0] == 1 ? "yellow" : "red",
            phases[1] == 2 ? "green" : phases[1] == 1 ? "yellow" : "red");
        else Serial.println("Mode=queue phase snapshot updated");
    }
    if (now - lastCountdownUpdate >= 100U) {
        updateCountdownDisplays(now);
        lastCountdownUpdate = now;
    }
    delay(1);
}
