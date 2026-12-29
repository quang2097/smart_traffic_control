#include <Arduino.h>
#include <WiFi.h>
#include <esp_http_client.h>
#include <sdkconfig.h>
#if CONFIG_MBEDTLS_CERTIFICATE_BUNDLE && !CONFIG_MBEDTLS_CERTIFICATE_BUNDLE_DEFAULT_NONE
#include <esp_crt_bundle.h>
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

void applyQueueLamps() {
    uint8_t phases[2] = {0, 0};
    if (queueController.phase == Phase::Green) {
        phases[queueController.active.redNorthSouth ? 1 : 0] = 2;
    } else if (queueController.phase == Phase::Yellow) {
        phases[queueController.active.redNorthSouth ? 1 : 0] = 1;
    } else if (queueController.phase == Phase::Clearance) {
        // Both directions red during the clearance interval.
    }
    applyLamps(phases);
}

void applyMirrorLamps() {
    uint8_t phases[2] = {
        mirrorController.phases[0],
        mirrorController.phases[1]
    };
    applyLamps(phases);
}

void updateCountdownDisplays(uint32_t now) {
    uint32_t northSouthSeconds = 0;
    uint32_t eastWestSeconds = 0;

    portENTER_CRITICAL(&controllerMux);
    if (controllerMode == ControllerMode::Queue) {
        northSouthSeconds =
            (queueController.remainingForDirection(true, now) + 999U) / 1000U;
        eastWestSeconds =
            (queueController.remainingForDirection(false, now) + 999U) / 1000U;
    }
    portEXIT_CRITICAL(&controllerMux);

    direction1Display.setBrightness(0x0f);
    direction2Display.setBrightness(0x0f);
    direction1Display.showNumberDec(
        northSouthSeconds > 9999U ? 9999U : northSouthSeconds,
        false
    );
    direction2Display.showNumberDec(
        eastWestSeconds > 9999U ? 9999U : eastWestSeconds,
        false
    );
}

void configure(const String& line) {
    StaticJsonDocument<8192> doc;
    if (deserializeJson(doc, line)) {
        Serial.println("Invalid JSON configuration.");
        return;
    }

    portENTER_CRITICAL(&controllerMux);
    bool idle = controllerMode == ControllerMode::Queue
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
    String root = doc["ca"] | "";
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
            Serial.println("This ESP32 build needs the HTTPS root PEM in ca.");
            return;
        }
        if (!root.isEmpty() && (!root.startsWith("-----BEGIN CERTIFICATE-----") ||
            !root.endsWith("-----END CERTIFICATE-----") || root.length() >= 4000)) {
            Serial.println("Invalid HTTPS ca. Supply a root PEM or use the built-in trust store.");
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
        config.timeout_ms = 10000;
        config.disable_auto_redirect = true;
        config.event_handler = receiveHttp;
        if (backend.startsWith("https://")) {
            if (!ca.isEmpty()) config.cert_pem = ca.c_str();
#if TRAFFIC_BUILTIN_CA
            else config.crt_bundle_attach = esp_crt_bundle_attach;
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
    }
    reply = "";
    esp_http_client_set_post_field(http, payload.c_str(), payload.length());
    esp_err_t err = esp_http_client_perform(http);
    const int status = esp_http_client_get_status_code(http);
    if (err != ESP_OK || status != 200) {
        if (err != ESP_OK) {
            Serial.printf("Connection failed: %s. Check DNS, tunnel URL and HTTPS CA.\n", esp_err_to_name(err));
        } else if (status == 401 || status == 403) {
            Serial.printf("HTTP %d: check device ID, token, mode and enabled status.\n", status);
        } else {
            Serial.printf("HTTP %d: check the current tunnel URL and backend.\n", status);
        }
        closeHttp();
        retryAfter = nowMs() + 5000;
        return false;
    }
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

void pollQueue(uint64_t now, uint64_t& lastPoll) {
    if (now - lastPoll < 1000) return;
    lastPoll = now;

    StaticJsonDocument<1024> report;
    report["deviceId"] = deviceId;
    report["bootId"] = bootId;
    portENTER_CRITICAL(&controllerMux);
    report["phase"] = phaseName(queueController.phase);
    report["completedId"] = queueController.completedId;
    report["remainingMs"] = queueController.remaining(static_cast<uint32_t>(now));
    if (queueController.active.id) report["activeId"] = queueController.active.id;
    else report["activeId"] = nullptr;
    portEXIT_CRITICAL(&controllerMux);

    String payload, responseBody;
    serializeJson(report, payload);
    if (!postJson("/api/embedded/exchange", payload, responseBody)) {
        handleNetworkFault();
        return;
    }

    StaticJsonDocument<1024> response;
    if (!acceptResponse(!deserializeJson(response, responseBody) && response["protocol"] == 1)) return;

    JsonVariant next = response["next"];
    portENTER_CRITICAL(&controllerMux);
    if (next.isNull()) {
        queueController.cancelPending();
    } else if (next.is<JsonObject>()) {
        JsonObject commandData = next.as<JsonObject>();
        String axis = commandData["redAxis"] | "";
        if (axis == "north_south" || axis == "east_west") {
            queueController.offer(Command(
                commandData["id"] | 0,
                axis == "north_south",
                commandData["redSeconds"] | 0,
                commandData["yellowSeconds"] | 0,
                commandData["clearanceSeconds"] | 0
            ));
        }
    }
    portEXIT_CRITICAL(&controllerMux);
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

    JsonVariant snapshot = response["snapshot"];
    if (snapshot.isNull()) {
        portENTER_CRITICAL(&controllerMux);
        mirrorController.fault();
        portEXIT_CRITICAL(&controllerMux);
        return;
    }

    JsonArray snapshotPhases = snapshot["phases"];
    if (snapshot["phases"].isNull() || snapshotPhases.size() != 4) {
        handleNetworkFault();
        return;
    }
    uint8_t nextPhases[4];
    for (uint8_t i = 0; i < 4; ++i) nextPhases[i] = snapshotPhases[i];
    uint32_t sequence = snapshot["seq"] | 0;
    String linkId = snapshot["linkId"] | "";
    uint32_t lease = snapshot["leaseMs"] | 0;
    portENTER_CRITICAL(&controllerMux);
    mirrorController.offer(linkId.c_str(), sequence, nextPhases, lease, now);
    portEXIT_CRITICAL(&controllerMux);
}

void communication(void*) {
    String line;
    uint64_t lastPoll = 0;
    uint64_t lastWifiAttempt = nowMs();
    bool wifiUp = false;
    if (!backend.isEmpty()) {
        Serial.println("Connecting to Wi-Fi...");
        // Wokwi-GUEST is on channel 6. Other networks still use normal scanning.
        WiFi.begin(ssid.c_str(), password.c_str(), ssid == "Wokwi-GUEST" ? 6 : 0);
    }
    for (;;) {
        while (Serial.available()) {
            char ch = Serial.read();
            if (ch == '\n') {
                if (line.length()) configure(line);
                line = "";
            } else if (ch != '\r') {
                if (line.length() < 8000) line += ch;
                else {
                    line = "";
                    Serial.println("Configuration line too long.");
                }
            }
        }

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

    WiFi.persistent(false);
    WiFi.mode(WIFI_STA);
    WiFi.setAutoReconnect(true);

    if (backend.isEmpty()) Serial.println("Paste one-line connection JSON into Serial Monitor.");
    else Serial.printf("Saved ESP32 configuration loaded. Mode=%s\n",
        controllerMode == ControllerMode::Queue ? "queue" : "simulation_mirror");
    xTaskCreatePinnedToCore(communication, "network", 16384, nullptr, 1, nullptr, 0);
}

void loop() {
    static uint8_t previous[2] = {255, 255};
    static uint32_t previousId = 0;
    uint32_t now = static_cast<uint32_t>(nowMs());
    uint8_t phases[2] = {0, 0};
    uint32_t activeId = 0;
    static uint32_t lastCountdownUpdate = 0;

    portENTER_CRITICAL(&controllerMux);
    if (controllerMode == ControllerMode::Queue) {
        queueController.tick(now);
        if (queueController.phase == Phase::Green)
            phases[queueController.active.redNorthSouth ? 1 : 0] = 2;
        else if (queueController.phase == Phase::Yellow)
            phases[queueController.active.redNorthSouth ? 1 : 0] = 1;
        activeId = queueController.active.id;
    } else {
        mirrorController.tick(now);
        phases[0] = mirrorController.phases[0];
        phases[1] = mirrorController.phases[1];
    }
    portEXIT_CRITICAL(&controllerMux);

    bool changed = memcmp(previous, phases, sizeof(phases)) != 0 ||
        (controllerMode == ControllerMode::Queue && previousId != activeId);
    if (changed) {
        applyLamps(phases);
        memcpy(previous, phases, sizeof(phases));
        previousId = activeId;
        Serial.printf("Mode=%s phase snapshot updated\n",
            controllerMode == ControllerMode::Queue ? "queue" : "mirror");
    }
    if (now - lastCountdownUpdate >= 100U) {
        updateCountdownDisplays(now);
        lastCountdownUpdate = now;
    }
    delay(1);
}
