#include <WiFi.h>
#include <WiFiUdp.h>

// ── GPIO Pins (PWM + DIR for 3 Linear Actuators) ─────────────────────────────
// A1 = Base Actuator   (U = EXTEND, J = RETRACT) -> wired to GPIO 25 / 26
// A2 = Elbow Actuator  (I = EXTEND, K = RETRACT) -> wired to GPIO 27 / 14
// A3 = Bucket Actuator (O = EXTEND, L = RETRACT) -> wired to GPIO 33 / 32
const uint8_t PWM_A1 = 25;
const uint8_t DIR_A1 = 26;
const uint8_t PWM_A2 = 27;
const uint8_t DIR_A2 = 14;
const uint8_t PWM_A3 = 33;
const uint8_t DIR_A3 = 32;

// ── Speed (0 - 255) ──────────────────────────────────────────────────────────
const uint8_t SPEED_NORMAL = 255;
const uint8_t SPEED_STOP   = 0;

// ── Network Configuration (DHCP - Gateway auto-detects IP in 10.42.0.x) ─────
const char*     WIFI_SSID     = "Rover-Control";
const char*     WIFI_PASSWORD = "RoverSpaceclub";
const IPAddress DEFAULT_GATEWAY_IP(10, 42, 0, 1);
const uint16_t  UDP_PORT_ARM  = 4211;

WiFiUDP udp;
bool udpStarted = false;

// ── Timers & Watchdog ────────────────────────────────────────────────────────
const unsigned long HEARTBEAT_INTERVAL = 1000; // 1 Hz heartbeat
const unsigned long COMMAND_TIMEOUT_MS = 800;  // 800 ms deadman failsafe
const unsigned long WIFI_RETRY_MS      = 8000;

unsigned long lastHeartbeatTime = 0;
unsigned long lastCommandTimeA1 = 0;
unsigned long lastCommandTimeA2 = 0;
unsigned long lastCommandTimeA3 = 0;
unsigned long lastWifiAttempt   = 0;
unsigned long heartbeatSeq      = 0;

// ── Actuator States (0 = STOP, 1 = EXTEND, -1 = RETRACT) ─────────────────────
int stateA1 = 0;
int stateA2 = 0;
int stateA3 = 0;

#ifndef LED_BUILTIN
#define LED_BUILTIN 2
#endif

bool cmdHas(const String& cmd, const char* token) {
  return cmd.indexOf(token) >= 0;
}

// ── PWM + DIR Drive (1 kHz analogWrite, matches esp32_locomotion.ino) ────────
void driveActuator(uint8_t pwmPin, uint8_t dirPin, uint8_t speed, bool dir) {
  digitalWrite(dirPin, dir);
  analogWrite(pwmPin, constrain(speed, 0, 255));
}

// ── Actuator Actions ─────────────────────────────────────────────────────────
void extendActuator1()  { driveActuator(PWM_A1, DIR_A1, SPEED_NORMAL, HIGH); stateA1 =  1; lastCommandTimeA1 = millis(); }
void retractActuator1() { driveActuator(PWM_A1, DIR_A1, SPEED_NORMAL, LOW);  stateA1 = -1; lastCommandTimeA1 = millis(); }
void stopActuator1()    { driveActuator(PWM_A1, DIR_A1, SPEED_STOP,   LOW);  stateA1 =  0; }

void extendActuator2()  { driveActuator(PWM_A2, DIR_A2, SPEED_NORMAL, HIGH); stateA2 =  1; lastCommandTimeA2 = millis(); }
void retractActuator2() { driveActuator(PWM_A2, DIR_A2, SPEED_NORMAL, LOW);  stateA2 = -1; lastCommandTimeA2 = millis(); }
void stopActuator2()    { driveActuator(PWM_A2, DIR_A2, SPEED_STOP,   LOW);  stateA2 =  0; }

void extendActuator3()  { driveActuator(PWM_A3, DIR_A3, SPEED_NORMAL, HIGH); stateA3 =  1; lastCommandTimeA3 = millis(); }
void retractActuator3() { driveActuator(PWM_A3, DIR_A3, SPEED_NORMAL, LOW);  stateA3 = -1; lastCommandTimeA3 = millis(); }
void stopActuator3()    { driveActuator(PWM_A3, DIR_A3, SPEED_STOP,   LOW);  stateA3 =  0; }

void beginWifi() {
  WiFi.mode(WIFI_STA);
  WiFi.setSleep(false);
  WiFi.setAutoReconnect(true);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  lastWifiAttempt = millis();
}

void stopUdp() {
  if (!udpStarted) return;
  udp.stop();
  udpStarted = false;
}

void startUdp() {
  if (udpStarted) return;
  udp.begin(UDP_PORT_ARM);
  udpStarted = true;
  Serial.println("[WIFI] Connected! IP: " + WiFi.localIP().toString());
  Serial.println("[UDP] Listening on port 4211");
}

// ── Command Parser (plain "A1:EXTEND" and JSON "A1":"EXTEND") ────────────────
void parseAndExecuteCommand(String cmd) {
  cmd.trim();
  cmd.toUpperCase();
  if (cmd.length() == 0) return;

  if      (cmdHas(cmd, "A1:EXTEND")  || cmdHas(cmd, "\"A1\":\"EXTEND\""))  { extendActuator1();  Serial.println("[ARM] A1 (Base) EXTEND"); }
  else if (cmdHas(cmd, "A1:RETRACT") || cmdHas(cmd, "\"A1\":\"RETRACT\"")) { retractActuator1(); Serial.println("[ARM] A1 (Base) RETRACT"); }
  else if (cmdHas(cmd, "A1:STOP")    || cmdHas(cmd, "\"A1\":\"STOP\""))    { stopActuator1();    Serial.println("[ARM] A1 (Base) STOP"); }

  if      (cmdHas(cmd, "A2:EXTEND")  || cmdHas(cmd, "\"A2\":\"EXTEND\""))  { extendActuator2();  Serial.println("[ARM] A2 (Elbow) EXTEND"); }
  else if (cmdHas(cmd, "A2:RETRACT") || cmdHas(cmd, "\"A2\":\"RETRACT\"")) { retractActuator2(); Serial.println("[ARM] A2 (Elbow) RETRACT"); }
  else if (cmdHas(cmd, "A2:STOP")    || cmdHas(cmd, "\"A2\":\"STOP\""))    { stopActuator2();    Serial.println("[ARM] A2 (Elbow) STOP"); }

  if      (cmdHas(cmd, "A3:EXTEND")  || cmdHas(cmd, "\"A3\":\"EXTEND\""))  { extendActuator3();  Serial.println("[ARM] A3 (Bucket) EXTEND"); }
  else if (cmdHas(cmd, "A3:RETRACT") || cmdHas(cmd, "\"A3\":\"RETRACT\"")) { retractActuator3(); Serial.println("[ARM] A3 (Bucket) RETRACT"); }
  else if (cmdHas(cmd, "A3:STOP")    || cmdHas(cmd, "\"A3\":\"STOP\""))    { stopActuator3();    Serial.println("[ARM] A3 (Bucket) STOP"); }
}

// ── Setup ────────────────────────────────────────────────────────────────────
void setup() {
  Serial.begin(115200);
  Serial.setTimeout(50);
  pinMode(LED_BUILTIN, OUTPUT);

  pinMode(PWM_A1, OUTPUT);
  pinMode(DIR_A1, OUTPUT);
  pinMode(PWM_A2, OUTPUT);
  pinMode(DIR_A2, OUTPUT);
  pinMode(PWM_A3, OUTPUT);
  pinMode(DIR_A3, OUTPUT);

  stopActuator1();
  stopActuator2();
  stopActuator3();

  WiFi.disconnect(true);
  delay(200);
  beginWifi();

  Serial.print("[WIFI] Connecting to ");
  Serial.println(WIFI_SSID);
  unsigned long wifiStart = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - wifiStart < 10000) {
    delay(500);
    Serial.print('.');
  }

  if (WiFi.status() == WL_CONNECTED) {
    startUdp();
  } else {
    Serial.print("\n[WIFI] Not connected yet (status=");
    Serial.print(WiFi.status());
    Serial.println("). Scanning 2.4GHz networks...");
    int n = WiFi.scanNetworks();
    bool found = false;
    for (int i = 0; i < n; i++) {
      Serial.printf("  - %s (RSSI %d, ch %d)\n", WiFi.SSID(i).c_str(), WiFi.RSSI(i), WiFi.channel(i));
      if (WiFi.SSID(i) == WIFI_SSID) found = true;
    }
    if (!found) {
      Serial.println("[WIFI] 'Rover-Control' NOT FOUND in 2.4GHz scan! Check Pi5 hotspot is ON and set to 2.4GHz (bg).");
    }
    WiFi.scanDelete();
    beginWifi();
  }
}

// ── Loop ─────────────────────────────────────────────────────────────────────
void loop() {
  unsigned long now = millis();

  if (WiFi.status() != WL_CONNECTED) {
    stopUdp();
    if (now - lastWifiAttempt >= WIFI_RETRY_MS) {
      Serial.println("[WIFI] Retrying connection...");
      WiFi.disconnect();
      beginWifi();
    }
  } else {
    startUdp();
  }

  // 1. USB Serial commands
  if (Serial.available() > 0) {
    String serialLine = Serial.readStringUntil('\n');
    parseAndExecuteCommand(serialLine);
  }

  // 2. UDP packets on port 4211
  if (udpStarted && WiFi.status() == WL_CONNECTED) {
    int packetSize = udp.parsePacket();
    if (packetSize > 0) {
      char udpBuf[128] = {0};
      int len = udp.read(udpBuf, sizeof(udpBuf) - 1);
      if (len > 0) {
        udpBuf[len] = '\0';
        parseAndExecuteCommand(String(udpBuf));
      }
    }
  }

  // 3. Deadman watchdog failsafe
  now = millis();
  if (stateA1 != 0 && (now - lastCommandTimeA1 > COMMAND_TIMEOUT_MS)) {
    stopActuator1();
    Serial.println("[WATCHDOG] A1 timeout -> STOPPED");
  }
  if (stateA2 != 0 && (now - lastCommandTimeA2 > COMMAND_TIMEOUT_MS)) {
    stopActuator2();
    Serial.println("[WATCHDOG] A2 timeout -> STOPPED");
  }
  if (stateA3 != 0 && (now - lastCommandTimeA3 > COMMAND_TIMEOUT_MS)) {
    stopActuator3();
    Serial.println("[WATCHDOG] A3 timeout -> STOPPED");
  }

  // 4. 1 Hz Heartbeat
  if (now - lastHeartbeatTime >= HEARTBEAT_INTERVAL) {
    lastHeartbeatTime = now;
    heartbeatSeq++;
    digitalWrite(LED_BUILTIN, heartbeatSeq % 2);

    String hb = "{\"device\":\"esp32_arm\",\"status\":\"OK\",\"seq\":" + String(heartbeatSeq) +
                ",\"uptime_ms\":" + String(now) +
                ",\"a1\":" + String(stateA1) +
                ",\"a2\":" + String(stateA2) +
                ",\"a3\":" + String(stateA3) + "}";

    Serial.println(hb);

    if (udpStarted && WiFi.status() == WL_CONNECTED) {
      IPAddress targetIP = WiFi.gatewayIP();
      if (targetIP[0] == 0) targetIP = DEFAULT_GATEWAY_IP;
      udp.beginPacket(targetIP, UDP_PORT_ARM);
      udp.print(hb);
      udp.endPacket();
    }
  }
}
