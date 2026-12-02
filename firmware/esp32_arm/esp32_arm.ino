#include <WiFi.h>
#include <WiFiUdp.h>

// ==============================================================================
// ROVER 3-ACTUATOR ROBOTIC ARM CONTROLLER FIRMWARE (ESP32)
// Hardware: 3 Linear Actuators (12V, 7 mm/s, 100 mm stroke) via PWM + DIR Drivers
//   Actuator 1 (Main Arm): PWM = GPIO 27, DIR = GPIO 14
//   Actuator 2 (Elbow):    PWM = GPIO 25, DIR = GPIO 26
//   Actuator 3 (Bucket):   PWM = GPIO 33, DIR = GPIO 32
// ==============================================================================

// --- GPIO Pin Definitions ---
const uint8_t PWM_A1 = 27;
const uint8_t DIR_A1 = 14;

const uint8_t PWM_A2 = 25;
const uint8_t DIR_A2 = 26;

const uint8_t PWM_A3 = 33;
const uint8_t DIR_A3 = 32;

// --- Direction Polarity ---
// Note: If an actuator moves in the opposite direction when pressing EXTEND/RETRACT,
// swap HIGH/LOW below for that actuator without needing to rewire.
const bool DIR_A1_EXTEND  = HIGH;
const bool DIR_A1_RETRACT = LOW;

const bool DIR_A2_EXTEND  = HIGH;
const bool DIR_A2_RETRACT = LOW;

const bool DIR_A3_EXTEND  = HIGH;
const bool DIR_A3_RETRACT = LOW;

// --- Speed Settings (0 - 255) ---
const uint8_t SPEED_NORMAL = 200; // ~78% power
const uint8_t SPEED_STOP   = 0;

// --- Network Configuration (Pi 5 Hotspot: DHCP in 10.42.0.x, Gateway 10.42.0.1) ---
const char*     WIFI_SSID          = "Rover-Control";
const char*     WIFI_PASSWORD      = "RoverSpaceclub";
const IPAddress DEFAULT_GATEWAY_IP(10, 42, 0, 1);
const uint16_t  UDP_PORT_ARM       = 4211;

WiFiUDP udp;
bool udpStarted = false;

// --- Watchdog & Heartbeat Timers ---
const unsigned long HEARTBEAT_INTERVAL = 1000; // 1 Hz heartbeat to Raspberry Pi 5
const unsigned long COMMAND_TIMEOUT_MS = 800;  // 800 ms deadman failsafe stop

unsigned long lastHeartbeatTime = 0;
unsigned long lastWifiLogTime   = 0;
unsigned long lastCommandTimeA1 = 0;
unsigned long lastCommandTimeA2 = 0;
unsigned long lastCommandTimeA3 = 0;
unsigned long heartbeatSeq      = 0;

// Actuator States: 0 = STOP, 1 = EXTEND, -1 = RETRACT
int stateA1 = 0;
int stateA2 = 0;
int stateA3 = 0;

// Onboard Status LED (GPIO 2 on standard ESP32 boards)
#ifndef LED_BUILTIN
#define LED_BUILTIN 2
#endif

// ==============================================================================
// ACTUATOR CONTROL PRIMITIVES
// ==============================================================================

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

  if      (cmd.indexOf("A1:EXTEND")  >= 0) { extendActuator1();  Serial.println("[ARM] A1 EXTEND");  matched = true; }
  else if (cmd.indexOf("A1:RETRACT") >= 0) { retractActuator1(); Serial.println("[ARM] A1 RETRACT"); matched = true; }
  else if (cmd.indexOf("A1:STOP")    >= 0) { stopActuator1();    Serial.println("[ARM] A1 STOP");    matched = true; }

  if      (cmd.indexOf("A2:EXTEND")  >= 0) { extendActuator2();  Serial.println("[ARM] A2 EXTEND");  matched = true; }
  else if (cmd.indexOf("A2:RETRACT") >= 0) { retractActuator2(); Serial.println("[ARM] A2 RETRACT"); matched = true; }
  else if (cmd.indexOf("A2:STOP")    >= 0) { stopActuator2();    Serial.println("[ARM] A2 STOP");    matched = true; }

  if      (cmd.indexOf("A3:EXTEND")  >= 0) { extendActuator3();  Serial.println("[ARM] A3 EXTEND");  matched = true; }
  else if (cmd.indexOf("A3:RETRACT") >= 0) { retractActuator3(); Serial.println("[ARM] A3 RETRACT"); matched = true; }
  else if (cmd.indexOf("A3:STOP")    >= 0) { stopActuator3();    Serial.println("[ARM] A3 STOP");    matched = true; }

  if (!matched) {
    Serial.print("[ARM] Unknown command received: ");
    Serial.println(cmd);
  }
}

// ==============================================================================
// WIFI RESILIENCE MONITOR
// ==============================================================================

void checkWiFiConnection() {
  if (WiFi.status() == WL_CONNECTED) {
    if (!udpStarted) {
      udp.begin(UDP_PORT_ARM);
      udpStarted = true;
      Serial.print("[WIFI] Connected! Assigned IP: ");
      Serial.println(WiFi.localIP());
      Serial.print("[UDP] Listening on port: ");
      Serial.println(UDP_PORT_ARM);
      digitalWrite(LED_BUILTIN, HIGH);
    }
    return;
  }

  // Visual indication: LED off when disconnected
  udpStarted = false;
  digitalWrite(LED_BUILTIN, LOW);

  if (millis() - lastWifiLogTime >= 10000) {
    lastWifiLogTime = millis();
    Serial.println("[WIFI] Link pending; waiting for reconnection...");
  }
}

// ==============================================================================
// SETUP
// ==============================================================================

void setup() {
  Serial.begin(115200);
  delay(500);

  // Configure Actuator Driver GPIOs
  pinMode(PWM_A1, OUTPUT);
  pinMode(DIR_A1, OUTPUT);
  pinMode(PWM_A2, OUTPUT);
  pinMode(DIR_A2, OUTPUT);
  pinMode(PWM_A3, OUTPUT);
  pinMode(DIR_A3, OUTPUT);

  // Initialize all actuators in SAFE STOPPED state immediately
  stopAllActuators();

  pinMode(LED_BUILTIN, OUTPUT);
  digitalWrite(LED_BUILTIN, LOW);

  Serial.println();
  Serial.println("==================================================");
  Serial.println("   ROVER ESP32 3-ACTUATOR ARM CONTROLLER");
  Serial.println("   A1 (Main Arm): PWM=GPIO 27, DIR=GPIO 14");
  Serial.println("   A2 (Elbow):    PWM=GPIO 25, DIR=GPIO 26");
  Serial.println("   A3 (Bucket):   PWM=GPIO 33, DIR=GPIO 32");
  Serial.println("   UDP Port:      4211 | Deadman Watchdog: 800 ms");
  Serial.println("==================================================");

  // 1. Clean Wi-Fi state initialization (prevents stale flash credentials)
  WiFi.persistent(false);
  WiFi.disconnect(true);
  delay(200);

  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.setSleep(false); // Disable power-save to prevent UDP latency/drops

  // 2. Connect to Raspberry Pi Hotspot (DHCP on 10.42.0.x; Pi gateway auto-detects IP)
  Serial.print("[WIFI] Connecting to SSID: ");
  Serial.println(WIFI_SSID);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);

  unsigned long startConnect = millis();
  while (WiFi.status() != WL_CONNECTED && (millis() - startConnect < 15000)) {
    delay(500);
    Serial.print(".");
    digitalWrite(LED_BUILTIN, !digitalRead(LED_BUILTIN));
  }

  if (WiFi.status() == WL_CONNECTED) {
    Serial.println();
    Serial.print("[WIFI] Connected! Assigned IP: ");
    Serial.println(WiFi.localIP());
    Serial.print("[WIFI] Gateway (Raspberry Pi) IP: ");
    Serial.println(WiFi.gatewayIP());
    digitalWrite(LED_BUILTIN, HIGH);

    udp.begin(UDP_PORT_ARM);
    udpStarted = true;
    Serial.print("[UDP] Listening on port: ");
    Serial.println(UDP_PORT_ARM);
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
    digitalWrite(LED_BUILTIN, LOW);
  }

  Serial.println("==================================================");
}

// ==============================================================================
// MAIN LOOP
// ==============================================================================

void loop() {
  unsigned long now = millis();

  // 1. Wi-Fi Link Resilience
  checkWiFiConnection();

  // 2. USB Serial commands (local bench testing fallback)
  if (Serial.available() > 0) {
    String serialLine = Serial.readStringUntil('\n');
    parseAndExecuteCommand(serialLine.c_str());
  }

  // 3. Receive & Execute Incoming UDP Arm Commands on Port 4211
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

  // 4. Deadman Watchdog Failsafe (stops actuator if > 800ms since last command)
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

  // 5. Periodic 1Hz Heartbeat to Raspberry Pi 5 Gateway
  if (udpStarted && WiFi.status() == WL_CONNECTED && (now - lastHeartbeatTime >= HEARTBEAT_INTERVAL)) {
    lastHeartbeatTime = now;
    heartbeatSeq++;

    digitalWrite(LED_BUILTIN, LOW);

    IPAddress targetIP = WiFi.gatewayIP();
    if (targetIP[0] == 0) {
      targetIP = DEFAULT_GATEWAY_IP;
    }

    String hb = "{\"device\":\"esp32_arm\",\"status\":\"OK\",\"seq\":" + String(heartbeatSeq) +
                ",\"uptime_ms\":" + String(now) +
                ",\"rssi\":" + String(WiFi.RSSI()) +
                ",\"a1\":" + String(stateA1) +
                ",\"a2\":" + String(stateA2) +
                ",\"a3\":" + String(stateA3) + "}";

    udp.beginPacket(targetIP, UDP_PORT_ARM);
    udp.print(hb);
    int txResult = udp.endPacket();

    digitalWrite(LED_BUILTIN, HIGH);

    if (txResult == 1) {
      Serial.print("[HEARTBEAT TX OK] seq=");
      Serial.print(heartbeatSeq);
      Serial.print(" | A1=");
      Serial.print(stateA1);
      Serial.print(" A2=");
      Serial.print(stateA2);
      Serial.print(" A3=");
      Serial.println(stateA3);
    } else {
      Serial.println("[HEARTBEAT TX FAIL] Could not send UDP packet to Pi 5 gateway.");
    }
  }
}
