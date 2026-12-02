#include <WiFi.h>
#include <WiFiUdp.h>

// ==============================================================================
// ROVER 3-ACTUATOR ROBOTIC ARM CONTROLLER FIRMWARE (ESP32)
// Hardware: 3 Linear Actuators (12V, 7 mm/s, 100 mm stroke) via PWM + DIR Drivers
//   Actuator 1 (Base):   PWM = GPIO 25, DIR = GPIO 26  (U = EXTEND, J = RETRACT)
//   Actuator 2 (Elbow):  PWM = GPIO 27, DIR = GPIO 14  (I = EXTEND, K = RETRACT)
//   Actuator 3 (Bucket): PWM = GPIO 33, DIR = GPIO 32  (O = EXTEND, L = RETRACT)
// ==============================================================================

// --- GPIO Pin Definitions ---
const uint8_t PWM_A1 = 25;
const uint8_t DIR_A1 = 26;

const uint8_t PWM_A2 = 27;
const uint8_t DIR_A2 = 14;

const uint8_t PWM_A3 = 33;
const uint8_t DIR_A3 = 32;

// --- Direction Polarity ---
const bool DIR_A1_EXTEND  = HIGH;
const bool DIR_A1_RETRACT = LOW;

const bool DIR_A2_EXTEND  = HIGH;
const bool DIR_A2_RETRACT = LOW;

const bool DIR_A3_EXTEND  = HIGH;
const bool DIR_A3_RETRACT = LOW;

// --- Speed Settings (0 - 255) ---
const uint8_t SPEED_NORMAL = 255;
const uint8_t SPEED_STOP   = 0;

// --- Network Configuration (Pi 5 Hotspot: DHCP in 10.42.0.x, Gateway 10.42.0.1) ---
const char*     WIFI_SSID     = "Rover-Control";
const char*     WIFI_PASSWORD = "RoverSpaceclub";
const IPAddress DEFAULT_GATEWAY_IP(10, 42, 0, 1);
const uint16_t  UDP_PORT_ARM  = 4211;

WiFiUDP udp;
bool udpStarted = false;

// --- Watchdog & Heartbeat Timers ---
const unsigned long HEARTBEAT_INTERVAL = 1000; // 1 Hz heartbeat to Raspberry Pi 5
const unsigned long COMMAND_TIMEOUT_MS = 800;  // 800 ms deadman failsafe stop
const unsigned long WIFI_RETRY_MS      = 8000;

unsigned long lastHeartbeatTime = 0;
unsigned long lastCommandTimeA1 = 0;
unsigned long lastCommandTimeA2 = 0;
unsigned long lastCommandTimeA3 = 0;
unsigned long lastWifiAttempt   = 0;
unsigned long heartbeatSeq      = 0;

// Actuator States: 0 = STOP, 1 = EXTEND, -1 = RETRACT
int stateA1 = 0;
int stateA2 = 0;
int stateA3 = 0;

#ifndef LED_BUILTIN
#define LED_BUILTIN 2
#endif

bool cmdHas(const String& cmd, const char* token) {
  return cmd.indexOf(token) >= 0;
}

// --- PWM + DIR Drive (1 kHz analogWrite, matches esp32_locomotion.ino) ---
void driveActuator(uint8_t pwmPin, uint8_t dirPin, uint8_t speed, bool dir) {
  digitalWrite(dirPin, dir);
  analogWrite(pwmPin, constrain(speed, 0, 255));
}

void extendActuator1()  { driveActuator(PWM_A1, DIR_A1, SPEED_NORMAL, DIR_A1_EXTEND);  stateA1 =  1; lastCommandTimeA1 = millis(); }
void retractActuator1() { driveActuator(PWM_A1, DIR_A1, SPEED_NORMAL, DIR_A1_RETRACT); stateA1 = -1; lastCommandTimeA1 = millis(); }
void stopActuator1()    { driveActuator(PWM_A1, DIR_A1, SPEED_STOP,   LOW);            stateA1 =  0; }

void extendActuator2()  { driveActuator(PWM_A2, DIR_A2, SPEED_NORMAL, DIR_A2_EXTEND);  stateA2 =  1; lastCommandTimeA2 = millis(); }
void retractActuator2() { driveActuator(PWM_A2, DIR_A2, SPEED_NORMAL, DIR_A2_RETRACT); stateA2 = -1; lastCommandTimeA2 = millis(); }
void stopActuator2()    { driveActuator(PWM_A2, DIR_A2, SPEED_STOP,   LOW);            stateA2 =  0; }

void extendActuator3()  { driveActuator(PWM_A3, DIR_A3, SPEED_NORMAL, DIR_A3_EXTEND);  stateA3 =  1; lastCommandTimeA3 = millis(); }
void retractActuator3() { driveActuator(PWM_A3, DIR_A3, SPEED_NORMAL, DIR_A3_RETRACT); stateA3 = -1; lastCommandTimeA3 = millis(); }
void stopActuator3()    { driveActuator(PWM_A3, DIR_A3, SPEED_STOP,   LOW);            stateA3 =  0; }

void stopAllActuators() {
  stopActuator1();
  stopActuator2();
  stopActuator3();
}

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
  Serial.println("[WIFI] Connected! Assigned IP: " + WiFi.localIP().toString());
  Serial.println("[UDP] Listening on port 4211");
  digitalWrite(LED_BUILTIN, HIGH);
}

// Command Parser (Matches Pi 5 Gateway: "A1:EXTEND", "A2:RETRACT", "STOP", etc.)
void parseAndExecuteCommand(const char* rawCmd) {
  String cmd(rawCmd);
  cmd.trim();
  cmd.toUpperCase();
  if (cmd.length() == 0) return;

  if (cmd == "STOP" || cmd == "ALL:STOP") {
    stopAllActuators();
    Serial.println("[ARM] ALL STOP");
    return;
  }

  bool matched = false;

  if      (cmdHas(cmd, "A1:EXTEND")  || cmdHas(cmd, "\"A1\":\"EXTEND\""))  { extendActuator1();  Serial.println("[ARM] A1 (Base) EXTEND");    matched = true; }
  else if (cmdHas(cmd, "A1:RETRACT") || cmdHas(cmd, "\"A1\":\"RETRACT\"")) { retractActuator1(); Serial.println("[ARM] A1 (Base) RETRACT");   matched = true; }
  else if (cmdHas(cmd, "A1:STOP")    || cmdHas(cmd, "\"A1\":\"STOP\""))    { stopActuator1();    Serial.println("[ARM] A1 (Base) STOP");      matched = true; }

  if      (cmdHas(cmd, "A2:EXTEND")  || cmdHas(cmd, "\"A2\":\"EXTEND\""))  { extendActuator2();  Serial.println("[ARM] A2 (Elbow) EXTEND");   matched = true; }
  else if (cmdHas(cmd, "A2:RETRACT") || cmdHas(cmd, "\"A2\":\"RETRACT\"")) { retractActuator2(); Serial.println("[ARM] A2 (Elbow) RETRACT");  matched = true; }
  else if (cmdHas(cmd, "A2:STOP")    || cmdHas(cmd, "\"A2\":\"STOP\""))    { stopActuator2();    Serial.println("[ARM] A2 (Elbow) STOP");     matched = true; }

  if      (cmdHas(cmd, "A3:EXTEND")  || cmdHas(cmd, "\"A3\":\"EXTEND\""))  { extendActuator3();  Serial.println("[ARM] A3 (Bucket) EXTEND");  matched = true; }
  else if (cmdHas(cmd, "A3:RETRACT") || cmdHas(cmd, "\"A3\":\"RETRACT\"")) { retractActuator3(); Serial.println("[ARM] A3 (Bucket) RETRACT"); matched = true; }
  else if (cmdHas(cmd, "A3:STOP")    || cmdHas(cmd, "\"A3\":\"STOP\""))    { stopActuator3();    Serial.println("[ARM] A3 (Bucket) STOP");    matched = true; }

  if (!matched) {
    Serial.print("[ARM] Unknown command received: ");
    Serial.println(cmd);
  }
}

void setup() {
  Serial.begin(115200);
  Serial.setTimeout(50);
  delay(200);

  pinMode(PWM_A1, OUTPUT);
  pinMode(DIR_A1, OUTPUT);
  pinMode(PWM_A2, OUTPUT);
  pinMode(DIR_A2, OUTPUT);
  pinMode(PWM_A3, OUTPUT);
  pinMode(DIR_A3, OUTPUT);

  stopAllActuators();

  pinMode(LED_BUILTIN, OUTPUT);
  digitalWrite(LED_BUILTIN, LOW);

  Serial.println();
  Serial.println("==================================================");
  Serial.println("   ROVER ESP32 3-ACTUATOR ARM CONTROLLER");
  Serial.println("   A1 (Base):   PWM=GPIO 25, DIR=GPIO 26");
  Serial.println("   A2 (Elbow):  PWM=GPIO 27, DIR=GPIO 14");
  Serial.println("   A3 (Bucket): PWM=GPIO 33, DIR=GPIO 32");
  Serial.println("   UDP Port:    4211 | Deadman Watchdog: 800 ms");
  Serial.println("==================================================");

  WiFi.persistent(false);
  WiFi.disconnect(true);
  delay(200);
  beginWifi();

  Serial.print("[WIFI] Connecting to SSID: ");
  Serial.println(WIFI_SSID);

  unsigned long startConnect = millis();
  while (WiFi.status() != WL_CONNECTED && (millis() - startConnect < 15000)) {
    delay(500);
    Serial.print(".");
    digitalWrite(LED_BUILTIN, !digitalRead(LED_BUILTIN));
  }

  if (WiFi.status() == WL_CONNECTED) {
    Serial.println();
    startUdp();
  } else {
    Serial.println();
    Serial.print("[WIFI] Connect pending (status=");
    Serial.print(WiFi.status());
    Serial.println("). Scanning 2.4GHz networks...");
    int n = WiFi.scanNetworks();
    bool found = false;
    for (int i = 0; i < n; i++) {
      Serial.printf("  - %s (RSSI %d, ch %d)\n", WiFi.SSID(i).c_str(), WiFi.RSSI(i), WiFi.channel(i));
      if (WiFi.SSID(i) == WIFI_SSID) found = true;
    }
    if (!found) {
      Serial.println("[WIFI] 'Rover-Control' NOT FOUND in 2.4GHz scan! Check Pi 5 hotspot is ON and set to 2.4GHz.");
    }
    WiFi.scanDelete();
    digitalWrite(LED_BUILTIN, LOW);
    beginWifi();
  }

  Serial.println("==================================================");
}

void loop() {
  unsigned long now = millis();

  if (WiFi.status() != WL_CONNECTED) {
    stopUdp();
    digitalWrite(LED_BUILTIN, LOW);
    if (now - lastWifiAttempt >= WIFI_RETRY_MS) {
      Serial.println("[WIFI] Retrying connection...");
      WiFi.disconnect();
      beginWifi();
    }
  } else {
    startUdp();
  }

  // USB Serial commands (local bench testing fallback)
  if (Serial.available() > 0) {
    String serialLine = Serial.readStringUntil('\n');
    parseAndExecuteCommand(serialLine.c_str());
  }

  // Receive & Execute Incoming UDP Arm Commands on Port 4211
  if (udpStarted && WiFi.status() == WL_CONNECTED) {
    int packetSize = udp.parsePacket();
    if (packetSize > 0) {
      char packet[128] = {0};
      int len = udp.read(packet, sizeof(packet) - 1);

      if (len > 0) {
        packet[len] = '\0';
        while (len > 0 && (packet[len - 1] == '\r' || packet[len - 1] == '\n' || packet[len - 1] == ' ')) {
          packet[--len] = '\0';
        }
        Serial.print("[UDP RX] Sender: ");
        Serial.print(udp.remoteIP());
        Serial.print(" | Command: ");
        Serial.println(packet);
        parseAndExecuteCommand(packet);
      }
    }
  }

  // Deadman Watchdog Failsafe
  now = millis();
  if (stateA1 != 0 && (now - lastCommandTimeA1 > COMMAND_TIMEOUT_MS)) {
    stopActuator1();
    Serial.println("[WATCHDOG] A1 command timeout (> 800ms). Failsafe STOP engaged.");
  }
  if (stateA2 != 0 && (now - lastCommandTimeA2 > COMMAND_TIMEOUT_MS)) {
    stopActuator2();
    Serial.println("[WATCHDOG] A2 command timeout (> 800ms). Failsafe STOP engaged.");
  }
  if (stateA3 != 0 && (now - lastCommandTimeA3 > COMMAND_TIMEOUT_MS)) {
    stopActuator3();
    Serial.println("[WATCHDOG] A3 command timeout (> 800ms). Failsafe STOP engaged.");
  }

  // Periodic 1Hz Heartbeat to Raspberry Pi 5 Gateway
  if (now - lastHeartbeatTime >= HEARTBEAT_INTERVAL) {
    lastHeartbeatTime = now;
    heartbeatSeq++;

    String hb = "{\"device\":\"esp32_arm\",\"status\":\"OK\",\"seq\":" + String(heartbeatSeq) +
                ",\"uptime_ms\":" + String(now) +
                ",\"rssi\":" + String(WiFi.RSSI()) +
                ",\"a1\":" + String(stateA1) +
                ",\"a2\":" + String(stateA2) +
                ",\"a3\":" + String(stateA3) + "}";

    if (udpStarted && WiFi.status() == WL_CONNECTED) {
      IPAddress targetIP = WiFi.gatewayIP();
      if (targetIP[0] == 0) targetIP = DEFAULT_GATEWAY_IP;

      udp.beginPacket(targetIP, UDP_PORT_ARM);
      udp.print(hb);
      int txResult = udp.endPacket();

      digitalWrite(LED_BUILTIN, heartbeatSeq % 2);
      if (txResult == 1) {
        Serial.print("[HEARTBEAT TX OK] seq=");
        Serial.print(heartbeatSeq);
        Serial.print(" | A1="); Serial.print(stateA1);
        Serial.print(" A2="); Serial.print(stateA2);
        Serial.print(" A3="); Serial.println(stateA3);
      } else {
        Serial.println("[HEARTBEAT TX FAIL] Could not send UDP packet to Pi 5 gateway.");
      }
    } else {
      Serial.println(hb);
    }
  }
}
