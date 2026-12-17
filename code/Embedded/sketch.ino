#include <Arduino.h>
#include <WiFi.h>
#include <HTTPClient.h>
#include <WiFiClientSecure.h>
#include <Preferences.h>
#include <ArduinoJson.h>
#include <esp_timer.h>
#include <time.h>
#include "StrictController.h"
#include "MirrorController.h"

const int NS_R=25, NS_Y=26, NS_G=27, EW_R=18, EW_Y=19, EW_G=21;
StrictController controller;
MirrorController mirror;
bool mirrorMode=false;
const int groupPins[4][3]={{NS_R,NS_Y,NS_G},{EW_R,EW_Y,EW_G},{22,23,13},{14,32,33}};
portMUX_TYPE controllerMux = portMUX_INITIALIZER_UNLOCKED;
String backend, deviceId, token, ssid, password, ca, bootId;
uint64_t nowMs() { return uint64_t(esp_timer_get_time()) / 1000; }
const char* phaseName(Phase phase) {
  switch(phase) { case Phase::Green:return "green";case Phase::Yellow:return "yellow";case Phase::Clearance:return "clearance";default:return "waiting"; }
}
void showLamps(Phase phase, bool redNS) {
  bool nsGreen=phase==Phase::Green && !redNS, ewGreen=phase==Phase::Green && redNS;
  bool nsYellow=phase==Phase::Yellow && !redNS, ewYellow=phase==Phase::Yellow && redNS;
  // Remove both permissive outputs before enabling the next movement.
  digitalWrite(NS_G,LOW);digitalWrite(EW_G,LOW);digitalWrite(NS_Y,LOW);digitalWrite(EW_Y,LOW);
  digitalWrite(NS_R,!(nsGreen||nsYellow));digitalWrite(EW_R,!(ewGreen||ewYellow));
  digitalWrite(NS_Y,nsYellow);digitalWrite(EW_Y,ewYellow);digitalWrite(NS_G,nsGreen);digitalWrite(EW_G,ewGreen);
}
void showGroups(const uint8_t* phases) {
  for(int g=0;g<4;++g) {digitalWrite(groupPins[g][1],LOW);digitalWrite(groupPins[g][2],LOW);}
  for(int g=0;g<4;++g) digitalWrite(groupPins[g][0],phases[g]==0);
  for(int g=0;g<4;++g) {digitalWrite(groupPins[g][1],phases[g]==1);digitalWrite(groupPins[g][2],phases[g]==2);}
}
void configure(const String& line) {
  StaticJsonDocument<8192> doc;
  if(deserializeJson(doc,line)) { Serial.println("Invalid JSON configuration.");return; }
  portENTER_CRITICAL(&controllerMux); bool idle=mirrorMode ? !(mirror.phases[0]||mirror.phases[1]||mirror.phases[2]||mirror.phases[3]) : controller.phase==Phase::Waiting && !controller.active.id; if(idle)controller.networkFault(); portEXIT_CRITICAL(&controllerMux);
  if(!idle) { Serial.println("Configuration locked during an active phase. Retry while both directions are held red.");return; }
  String url=doc["server"]|"", id=doc["deviceId"]|"", key=doc["token"]|"", root=doc["ca"]|"";
  String mode=doc["mode"]|"queue";
  if(mode!="queue" && mode!="simulation_mirror") {Serial.println("Mode must be queue or simulation_mirror.");return;}
  if((!url.startsWith("http://")&&!url.startsWith("https://")) || id.length()!=36 || key.length()!=64 || (url.startsWith("https://") && root.isEmpty())) { Serial.println("Supply server URL, deviceId, token; HTTPS also needs a CA certificate in ca.");return; }
  while(url.endsWith("/"))url.remove(url.length()-1);
  Preferences prefs;prefs.begin("traffic",false);
  prefs.putString("server",url);prefs.putString("id",id);prefs.putString("token",key);
  prefs.putString("mode",mode);
  prefs.putString("ssid",doc["ssid"]|"Wokwi-GUEST");prefs.putString("password",doc["password"]|"");prefs.putString("ca",root);prefs.end();
  Serial.println("Connection saved. Restarting while all-red. Credentials are not printed.");delay(50);ESP.restart();
}
void communication(void*) {
  String line; uint64_t lastPoll=0,lastWifiAttempt=0;bool ntpStarted=false;
  for(;;) {
    while(Serial.available()) {
      char ch=Serial.read();
      if(ch=='\n') { if(line.length())configure(line);line=""; }
      else if(ch!='\r') { if(line.length()<8000)line+=ch;else {line="";Serial.println("Configuration line too long.");} }
    }
    uint64_t now=nowMs();
    if(backend.isEmpty()) { vTaskDelay(pdMS_TO_TICKS(20));continue; }
    if(WiFi.status()!=WL_CONNECTED) {
      portENTER_CRITICAL(&controllerMux);controller.networkFault();mirror.fault();portEXIT_CRITICAL(&controllerMux);
      if(now-lastWifiAttempt>=5000) { lastWifiAttempt=now;WiFi.begin(ssid.c_str(),password.c_str()); }
      vTaskDelay(pdMS_TO_TICKS(20));continue;
    }
    if(backend.startsWith("https://")) {
      if(!ntpStarted){configTime(0,0,"pool.ntp.org","time.nist.gov");ntpStarted=true;}
      if(time(nullptr)<1700000000){vTaskDelay(pdMS_TO_TICKS(50));continue;}
    }
    if(now-lastPoll<(mirrorMode?100:1000)) { vTaskDelay(pdMS_TO_TICKS(10));continue; } lastPoll=now;
    StaticJsonDocument<1024> report; report["deviceId"]=deviceId;report["bootId"]=bootId;
    portENTER_CRITICAL(&controllerMux);
    if(mirrorMode) {JsonArray values=report.createNestedArray("phases");for(int g=0;g<4;++g)values.add(mirror.phases[g]);}
    report["phase"]=phaseName(controller.phase);report["completedId"]=controller.completedId;report["remainingMs"]=controller.remaining(nowMs());
    if(controller.active.id)report["activeId"]=controller.active.id;else report["activeId"]=nullptr;
    portEXIT_CRITICAL(&controllerMux);
    String payload;serializeJson(report,payload);
    HTTPClient http;WiFiClient plain;WiFiClientSecure secure;
    String endpoint=backend+(mirrorMode?"/api/embedded/mirror/exchange":"/api/embedded/exchange");
    if(backend.startsWith("https://")) { secure.setCACert(ca.c_str());http.begin(secure,endpoint); }
    else http.begin(plain,endpoint);
    http.setConnectTimeout(1500);http.setTimeout(2000);http.addHeader("Content-Type","application/json");http.addHeader("Authorization","Bearer "+token);
    int status=http.POST(payload);
    StaticJsonDocument<1024> response;
    if(mirrorMode) {
      bool valid=status==200 && !deserializeJson(response,http.getString()) && response["protocol"]==2;
      JsonObject snapshot=response["snapshot"];
      uint8_t values[4]={0,0,0,0};
      bool shape=valid && !snapshot.isNull() && snapshot["phases"].is<JsonArray>() && snapshot["phases"].size()==4 && snapshot["seq"].is<uint32_t>() && snapshot["leaseMs"].is<uint32_t>();
      for(int g=0;g<4 && shape;++g) {if(!snapshot["phases"][g].is<unsigned int>() || snapshot["phases"][g].as<unsigned int>()>2)shape=false;else values[g]=snapshot["phases"][g];}
      portENTER_CRITICAL(&controllerMux);
      if(shape)mirror.offer(snapshot["linkId"]|"",snapshot["seq"],values,snapshot["leaseMs"],nowMs());else mirror.fault();
      portEXIT_CRITICAL(&controllerMux);
      http.end();vTaskDelay(pdMS_TO_TICKS(10));continue;
    }
    bool valid=status==200 && !deserializeJson(response,http.getString()) && response["protocol"]==1;
    bool accepted=false;
    if(valid && !response["next"].isNull()) {
      JsonObject next=response["next"];String axis=next["redAxis"]|"";
      if((axis=="north_south"||axis=="east_west") && next["yellowSeconds"]==3 && next["clearanceSeconds"]==2) {
        Command command{next["id"].as<uint32_t>(),axis=="north_south",next["redSeconds"].as<uint32_t>()};
        portENTER_CRITICAL(&controllerMux);accepted=controller.offer(command,nowMs());portEXIT_CRITICAL(&controllerMux);
      }
    }
    if(!accepted) { portENTER_CRITICAL(&controllerMux);controller.networkFault();portEXIT_CRITICAL(&controllerMux); }
    if(!valid) Serial.printf("Server unavailable/rejected (%d); active deadline retained.\n",status);
    http.end();vTaskDelay(pdMS_TO_TICKS(20));
  }
}
void setup() {
  Serial.begin(115200);Serial.setTimeout(10);
  for(int g=0;g<4;++g)for(int c=0;c<3;++c)pinMode(groupPins[g][c],OUTPUT);
  showGroups(mirror.phases);
  showLamps(Phase::Waiting,true);controller.begin(nowMs());
  char boot[33];snprintf(boot,sizeof(boot),"%08x%08x%08x%08x",esp_random(),esp_random(),esp_random(),esp_random());bootId=boot;
  Preferences prefs;prefs.begin("traffic",true);backend=prefs.getString("server","");deviceId=prefs.getString("id","");token=prefs.getString("token","");ssid=prefs.getString("ssid","Wokwi-GUEST");password=prefs.getString("password","");ca=prefs.getString("ca","");mirrorMode=prefs.getString("mode","queue")=="simulation_mirror";prefs.end();
  WiFi.mode(WIFI_STA);if(backend.length())WiFi.begin(ssid.c_str(),password.c_str());
  Serial.printf("Wokwi controller mode: %s. Paste one-line connection JSON into Serial (newline).\n",mirrorMode?"Native simulation mirror":"strict queue timer");
  xTaskCreatePinnedToCore(communication,"network",16384,nullptr,1,nullptr,0);
}
void loop() {
  if(mirrorMode) {
    static uint8_t previous[4]={255,255,255,255};uint8_t values[4];
    portENTER_CRITICAL(&controllerMux);mirror.tick(nowMs());memcpy(values,mirror.phases,4);portEXIT_CRITICAL(&controllerMux);
    if(memcmp(values,previous,4)!=0) {showGroups(values);memcpy(previous,values,4);Serial.printf("Native groups: %u %u %u %u (0 red, 1 yellow, 2 green)\n",values[0],values[1],values[2],values[3]);}
    delay(1);return;
  }
  static Phase previous=Phase::Clearance;static uint32_t previousId=0;
  portENTER_CRITICAL(&controllerMux);controller.tick(nowMs());Phase phase=controller.phase;bool axis=controller.active.redNorthSouth;uint32_t id=controller.active.id;portEXIT_CRITICAL(&controllerMux);
  if(phase!=previous || id!=previousId) {showLamps(phase,axis);Serial.printf("Phase=%s command=%u (local strict timer)\n",phaseName(phase),id);previous=phase;previousId=id;}
  delay(1);
}
