#include <WiFi.h>
#include <WiFiUdp.h>

// ==============================================================================
// ROVER 3-ACTUATOR ROBOTIC ARM CONTROLLER FIRMWARE (ESP32)
// Hardware: 3 Linear Actuators (12V, 7 mm/s, 100 mm stroke, ~2A)
// Controlled Operation MVP — Hold-to-Run (Deadman Safety Failsafe)
//
// Actuator Mapping:
//   A1: Main Arm  (Base / Shoulder Joint)
//   A2: Elbow     (Elbow Joint)
//   A3: Bucket    (Bucket Joint)
//
// Driver Topology:
//   Works with 2-pin H-Bridge drivers (IN1/IN2 or PWM/DIR)
//   - IN1=HIGH, IN2=LOW  -> EXTEND
//   - IN1=LOW,  IN2=HIGH -> RETRACT
//   - IN1=LOW,  IN2=LOW  -> STOP / BRAKE
// ==============================================================================

// --- GPIO Pin Definitions (Configurable for your wiring) ---
// Actuator 1: Main Arm
const int PIN_A1_IN1 = 18;
const int PIN_A1_IN2 = 19;

// Actuator 2: Elbow
const int PIN_A2_IN1 = 22;
const int PIN_A2_IN2 = 23;

// Actuator 3: Bucket
const int PIN_A3_IN1 = 32;
const int PIN_A3_IN2 = 33;

// Onboard Status LED
#ifndef LED_BUILTIN
#define LED_BUILTIN 2
#endif

// --- Communication & Safety Watchdog ---
// If no command is received within COMMAND_TIMEOUT_MS, all actuators STOP
// immediately. CRITICAL: Linear actuators have NO limit switches; hold-to-run
// safety is strictly enforced.
const unsigned long COMMAND_TIMEOUT_MS = 600;  // 600 ms failsafe timeout
const unsigned long HEARTBEAT_INTERVAL = 1000; // 1 Hz heartbeat to Pi 5

unsigned long lastCommandTimeA1 = 0;
unsigned long lastCommandTimeA2 = 0;
unsigned long lastCommandTimeA3 = 0;
unsigned long lastHeartbeatTime = 0;
unsigned long heartbeatSeq = 0;

// Track active states: 0 = STOP, 1 = EXTEND, -1 = RETRACT
int stateA1 = 0;
int stateA2 = 0;
int stateA3 = 0;

// --- Network Configuration (Optional Wi-Fi / UDP mode) ---
const char *WIFI_SSID = "Rover-Control";
const char *WIFI_PASSWORD = "RoverSpaceclub";
const IPAddress DEFAULT_GATEWAY_IP(10, 42, 0, 1);
const IPAddress STATIC_ARM_IP(10, 42, 0, 123);
const IPAddress SUBNET_MASK(255, 255, 255, 0);

WiFiUDP udp;
const unsigned int UDP_PORT_ARM = 4211;
bool wifiEnabled = false;

// ==============================================================================
// ACTUATOR CONTROL PRIMITIVES
// ==============================================================================

void stopActuator1() {
  digitalWrite(PIN_A1_IN1, LOW);
  digitalWrite(PIN_A1_IN2, LOW);
  stateA1 = 0;
}

void extendActuator1() {
  digitalWrite(PIN_A1_IN1, HIGH);
  digitalWrite(PIN_A1_IN2, LOW);
  stateA1 = 1;
  lastCommandTimeA1 = millis();
}

void retractActuator1() {
  digitalWrite(PIN_A1_IN1, LOW);
  digitalWrite(PIN_A1_IN2, HIGH);
  stateA1 = -1;
  lastCommandTimeA1 = millis();
}

void stopActuator2() {
  digitalWrite(PIN_A2_IN1, LOW);
  digitalWrite(PIN_A2_IN2, LOW);
  stateA2 = 0;
}

void extendActuator2() {
  digitalWrite(PIN_A2_IN1, HIGH);
  digitalWrite(PIN_A2_IN2, LOW);
  stateA2 = 1;
  lastCommandTimeA2 = millis();
}

void retractActuator2() {
  digitalWrite(PIN_A2_IN1, LOW);
  digitalWrite(PIN_A2_IN2, HIGH);
  stateA2 = -1;
  lastCommandTimeA2 = millis();
}

void stopActuator3() {
  digitalWrite(PIN_A3_IN1, LOW);
  digitalWrite(PIN_A3_IN2, LOW);
  stateA3 = 0;
}

void extendActuator3() {
  digitalWrite(PIN_A3_IN1, HIGH);
  digitalWrite(PIN_A3_IN2, LOW);
  stateA3 = 1;
  lastCommandTimeA3 = millis();
}

void retractActuator3() {
  digitalWrite(PIN_A3_IN1, LOW);
  digitalWrite(PIN_A3_IN2, HIGH);
  stateA3 = -1;
  lastCommandTimeA3 = millis();
}

void stopAllActuators() {
  stopActuator1();
  stopActuator2();
  stopActuator3();
  digitalWrite(LED_BUILTIN, LOW);
}

// ==============================================================================
// COMMAND PARSER
// Accepts commands via USB Serial or UDP in formats:
//   "A1:EXTEND", "A1:RETRACT", "A1:STOP"
//   "A2:EXTEND", "A2:RETRACT", "A2:STOP"
//   "A3:EXTEND", "A3:RETRACT", "A3:STOP"
//   "STOP_ALL"
// Or JSON: {"target":"a1","action":"EXTEND"}
// ==============================================================================

void parseAndExecuteCommand(const String &rawInput) {
  String cmd = rawInput;
  cmd.trim();
  cmd.toUpperCase();

  if (cmd.length() == 0)
    return;

  // Global Emergency Stop
  if (cmd == "STOP" || cmd == "STOP_ALL" || cmd == "ESTOP") {
    stopAllActuators();
    Serial.println("{\"ack\":\"STOP_ALL\",\"status\":\"STOPPED\"}");
    return;
  }

  // Actuator 1 (Main Arm)
  if (cmd.indexOf("A1:EXTEND") >= 0 || cmd.indexOf("\"A1\":\"EXTEND\"") >= 0) {
    extendActuator1();
    digitalWrite(LED_BUILTIN, HIGH);
    Serial.println("{\"ack\":\"A1\",\"action\":\"EXTEND\"}");
  } else if (cmd.indexOf("A1:RETRACT") >= 0 ||
             cmd.indexOf("\"A1\":\"RETRACT\"") >= 0) {
    retractActuator1();
    digitalWrite(LED_BUILTIN, HIGH);
    Serial.println("{\"ack\":\"A1\",\"action\":\"RETRACT\"}");
  } else if (cmd.indexOf("A1:STOP") >= 0 ||
             cmd.indexOf("\"A1\":\"STOP\"") >= 0) {
    stopActuator1();
    Serial.println("{\"ack\":\"A1\",\"action\":\"STOP\"}");
  }

  // Actuator 2 (Elbow)
  if (cmd.indexOf("A2:EXTEND") >= 0 || cmd.indexOf("\"A2\":\"EXTEND\"") >= 0) {
    extendActuator2();
    digitalWrite(LED_BUILTIN, HIGH);
    Serial.println("{\"ack\":\"A2\",\"action\":\"EXTEND\"}");
  } else if (cmd.indexOf("A2:RETRACT") >= 0 ||
             cmd.indexOf("\"A2\":\"RETRACT\"") >= 0) {
    retractActuator2();
    digitalWrite(LED_BUILTIN, HIGH);
    Serial.println("{\"ack\":\"A2\",\"action\":\"RETRACT\"}");
  } else if (cmd.indexOf("A2:STOP") >= 0 ||
             cmd.indexOf("\"A2\":\"STOP\"") >= 0) {
    stopActuator2();
    Serial.println("{\"ack\":\"A2\",\"action\":\"STOP\"}");
  }

  // Actuator 3 (Bucket)
  if (cmd.indexOf("A3:EXTEND") >= 0 || cmd.indexOf("\"A3\":\"EXTEND\"") >= 0) {
    extendActuator3();
    digitalWrite(LED_BUILTIN, HIGH);
    Serial.println("{\"ack\":\"A3\",\"action\":\"EXTEND\"}");
  } else if (cmd.indexOf("A3:RETRACT") >= 0 ||
             cmd.indexOf("\"A3\":\"RETRACT\"") >= 0) {
    retractActuator3();
    digitalWrite(LED_BUILTIN, HIGH);
    Serial.println("{\"ack\":\"A3\",\"action\":\"RETRACT\"}");
  } else if (cmd.indexOf("A3:STOP") >= 0 ||
             cmd.indexOf("\"A3\":\"STOP\"") >= 0) {
    stopActuator3();
    Serial.println("{\"ack\":\"A3\",\"action\":\"STOP\"}");
  }
}

// ==============================================================================
// SETUP
// ==============================================================================

void setup() {
  Serial.begin(115200);
  delay(200);

  // Configure output pins
  pinMode(PIN_A1_IN1, OUTPUT);
  pinMode(PIN_A1_IN2, OUTPUT);
  pinMode(PIN_A2_IN1, OUTPUT);
  pinMode(PIN_A2_IN2, OUTPUT);
  pinMode(PIN_A3_IN1, OUTPUT);
  pinMode(PIN_A3_IN2, OUTPUT);
  pinMode(LED_BUILTIN, OUTPUT);

  // Failsafe: Initialize all actuators in safe STOPPED state
  stopAllActuators();

  Serial.println();
  Serial.println("==================================================");
  Serial.println("   ROVER ESP32 3-ACTUATOR ARM CONTROLLER");
  Serial.println("   A1 (Main Arm): IN1=GPIO 18, IN2=GPIO 19");
  Serial.println("   A2 (Elbow):    IN1=GPIO 22, IN2=GPIO 23");
  Serial.println("   A3 (Bucket):   IN1=GPIO 32, IN2=GPIO 33");
  Serial.println("   Deadman Failsafe Watchdog: 600 ms");
  Serial.println("   USB Serial: 115200 baud");
  Serial.println("==================================================");

  // Optional: Connect to Wi-Fi if available
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.config(STATIC_ARM_IP, DEFAULT_GATEWAY_IP, SUBNET_MASK);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);

  // Non-blocking short wait (5 seconds max for Wi-Fi)
  unsigned long startWifi = millis();
  while (WiFi.status() != WL_CONNECTED && (millis() - startWifi < 4000)) {
    delay(200);
    digitalWrite(LED_BUILTIN, !digitalRead(LED_BUILTIN));
  }

  if (WiFi.status() == WL_CONNECTED) {
    udp.begin(UDP_PORT_ARM);
    wifiEnabled = true;
    Serial.print("[WIFI] Connected! IP: ");
    Serial.println(WiFi.localIP());
    Serial.print("[UDP] Listening on port: ");
    Serial.println(UDP_PORT_ARM);
  } else {
    Serial.println(
        "[WIFI] Standalone USB Serial Mode Active (Wi-Fi not connected).");
  }

  digitalWrite(LED_BUILTIN, LOW);
}

// ==============================================================================
// MAIN LOOP
// ==============================================================================
c