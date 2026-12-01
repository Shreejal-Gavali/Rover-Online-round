#include <WiFi.h>
#include <WiFiUdp.h>

// ── GPIO Pins (PWM + DIR for 3 Linear Actuators) ─────────────────────────────
const uint8_t PWM_A1 = 27;
const uint8_t DIR_A1 = 14;
const uint8_t PWM_A2 = 25;
const uint8_t DIR_A2 = 26;
const uint8_t PWM_A3 = 33;
const uint8_t DIR_A3 = 32;

// ── Speed (0 - 255) ──────────────────────────────────────────────────────────
const uint8_t SPEED_NORMAL = 200;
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

unsigned long lastHeartbeatTime = 0;
unsigned long lastCommandTimeA1 = 0;
unsigned long lastCommandTimeA2 = 0;
unsigned long lastCommandTimeA3 = 0;
unsigned long heartbeatSeq      = 0;

// ── Actuator States (0 = STOP, 1 = EXTEND, -1 = RETRACT) ─────────────────────
int stateA1 = 0;
int stateA2 = 0;
int stateA3 = 0;

#ifndef LED_BUILTIN
#define LED_BUILTIN 2
#endif

// ── PWM Helpers (ESP32 Core 3.x) ─────────────────────────────────────────────
void attachPWM(uint8_t gpio, uint32_t freq = 20000) {
  ledcAttach(gpio, freq, 8);
}

void driveActuator(uint8_t pwmPin, uint8_t dirPin, uint8_t speed, bool dir) {
  digitalWrite(dirPin, dir);
  ledcWrite(pwmPin, speed);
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

// ── Command Parser (Matches Pi5 Gateway: "A1:EXTEND", "A2:RETRACT", etc.) ────
void parseAndExecuteCommand(String cmd) {
  cmd.trim();
  if (cmd.length() == 0) return;

  if      (cmd.indexOf("A1:EXTEND")  >= 0) { extendActuator1();  Serial.println("[ARM] A1 EXTEND"); }
  else if (cmd.indexOf("A1:RETRACT") >= 0) { retractActuator1(); Serial.println("[ARM] A1 RETRACT"); }
  else if (cmd.indexOf("A1:STOP")    >= 0) { stopActuator1();    Serial.println("[ARM] A1 STOP"); }

  if      (cmd.indexOf("A2:EXTEND")  >= 0) { extendActuator2();  Serial.println("[ARM] A2 EXTEND"); }
  else if (cmd.indexOf("A2:RETRACT") >= 0) { retractActuator2(); Serial.println("[ARM] A2 RETRACT"); }
  else if (cmd.indexOf("A2:STOP")    >= 0) { stopActuator2();    Serial.println("[ARM] A2 STOP"); }

  if      (cmd.indexOf("A3:EXTEND")  >= 0) { extendActuator3();  Serial.println("[ARM] A3 EXTEND"); }
  else if (cmd.indexOf("A3:RETRACT") >= 0) { retractActuator3(); Serial.println("[ARM] A3 RETRACT"); }
  else if (cmd.indexOf("A3:STOP")    >= 0) { stopActuator3();    Serial.println("[ARM] A3 STOP"); }
}

// ── Setup ────────────────────────────────────────────────────────────────────
void setup() {
  Serial.begin(115200);
  pinMode(LED_BUILTIN, OUTPUT);

  pinMode(DIR_A1, OUTPUT);
  pinMode(DIR_A2, OUTPUT);
  pinMode(DIR_A3, OUTPUT);

  attachPWM(PWM_A1);
  attachPWM(PWM_A2);
  attachPWM(PWM_A3);

  stopActuator1();
  stopActuator2();
  stopActuator3();

  WiFi.mode(WIFI_STA);
  WiFi.disconnect(true);
  delay(200);
  WiFi.setSleep(false);
  WiFi.setAutoReconnect(true);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);

  Serial.print("[WIFI] Connecting to ");
  Serial.println(WIFI_SSID);
  unsigned long wifiStart = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - wifiStart < 10000) {
    delay(500);
    Serial.print('.');
  }

  if (WiFi.status() == WL_CONNECTED) {
    udp.begin(UDP_PORT_ARM);
    udpStarted = true;
    Serial.println("\n[WIFI] Connected! IP: " + WiFi.localIP().toString());
    Serial.println("[UDP] Listening on port 4211");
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
  }
}

// ── Loop ─────────────────────────────────────────────────────────────────────
void loop() {
  unsigned long now = millis();

  // Auto-start UDP if Wi-Fi connects after setup()
  if (!udpStarted && WiFi.status() == WL_CONNECTED) {
    udp.begin(UDP_PORT_ARM);
    udpStarted = true;
    Serial.println("[WIFI] Connected! IP: " + WiFi.localIP().toString());
    Serial.println("[UDP] Listening on port 4211");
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

  // 4. 1 Hz Heartbeat (required keys: "device":"esp32_arm", "status":"OK", "seq", "uptime_ms")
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
