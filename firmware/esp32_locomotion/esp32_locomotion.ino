#include <WiFi.h>
#include <WiFiUdp.h>

// ==============================================================================
// ROVER 2-MOTOR LOCOMOTION TEST FIRMWARE (ESP32)
// Hardware: 2-Channel DC Motor Driver (PWM + DIR)
// Driver 1 (Left Side):  PWM1 = GPIO 27, DIR1 = GPIO 14
// Driver 2 (Right Side): PWM2 = GPIO 25, DIR2 = GPIO 26
// ==============================================================================

// --- GPIO Pin Definitions ---
const int PIN_PWM_LEFT   = 27;  // Driver 1 PWM (Left Motor)
const int PIN_DIR_LEFT   = 14;  // Driver 1 DIR (Left Motor)

const int PIN_PWM_RIGHT  = 25;  // Driver 2 PWM (Right Motor)
const int PIN_DIR_RIGHT  = 26;  // Driver 2 DIR (Right Motor)

// --- Direction Polarity ---
// Note: If a motor spins backwards relative to the rover's front,
// either swap HIGH/LOW below or swap the wires on M1A/M1B / M2A/M2B.
const bool DIR_LEFT_FWD  = HIGH;
const bool DIR_LEFT_REV  = LOW;

const bool DIR_RIGHT_FWD = HIGH;
const bool DIR_RIGHT_REV = LOW;

// --- Speed Settings (0 - 255) ---
const int SPEED_NORMAL     = 200; // Normal cruising speed (~78% power)
const int SPEED_TURN_FAST  = 200; // Outer wheel speed when turning
const int SPEED_TURN_SLOW  = 0;   // Inner wheel speed when turning (0 = pivot stop)

// --- Network Configuration ---
const char* WIFI_SSID     = "Rover-Control";
const char* WIFI_PASSWORD = "RoverSpaceclub";

const IPAddress DEFAULT_GATEWAY_IP(10, 42, 0, 1);
const IPAddress STATIC_LOCAL_IP(10, 42, 0, 122);
const IPAddress SUBNET_MASK(255, 255, 255, 0);

WiFiUDP udp;
const unsigned int UDP_PORT = 4210;
bool udpStarted = false;

// --- Watchdog & Heartbeat Timers ---
const unsigned long HEARTBEAT_INTERVAL = 1000; // 1 Hz heartbeat to Raspberry Pi 5
const unsigned long COMMAND_TIMEOUT    = 800;  // 800 ms failsafe stop if no GUI command received

unsigned long lastHeartbeatTime = 0;
unsigned long lastCommandTime   = 0;
unsigned long lastWifiLogTime   = 0;
unsigned long heartbeatSequence = 0;

bool motorsStopped = true;

// Onboard Status LED (GPIO 2 on standard ESP32 boards)
#ifndef LED_BUILTIN
#define LED_BUILTIN 2
#endif

// ==============================================================================
// MOTOR CONTROL PRIMITIVES
// ==============================================================================

void setLeftMotor(int speed, bool dir) {
  digitalWrite(PIN_DIR_LEFT, dir);
  analogWrite(PIN_PWM_LEFT, constrain(speed, 0, 255));
}

void setRightMotor(int speed, bool dir) {
  digitalWrite(PIN_DIR_RIGHT, dir);
  analogWrite(PIN_PWM_RIGHT, constrain(speed, 0, 255));
}

void stopAllMotors() {
  analogWrite(PIN_PWM_LEFT, 0);
  analogWrite(PIN_PWM_RIGHT, 0);
  digitalWrite(PIN_DIR_LEFT, LOW);
  digitalWrite(PIN_DIR_RIGHT, LOW);
  motorsStopped = true;
}

// Drive Execution: W, A, S, D
void executeDriveCommand(const char* cmd) {
  lastCommandTime = millis();

  if (strcmp(cmd, "FORWARD") == 0 || strcmp(cmd, "W") == 0) {
    setLeftMotor(SPEED_NORMAL, DIR_LEFT_FWD);
    setRightMotor(SPEED_NORMAL, DIR_RIGHT_FWD);
    motorsStopped = false;
    Serial.println("[DRIVE] FORWARD (Left=FWD, Right=FWD)");
  }
  else if (strcmp(cmd, "REVERSE") == 0 || strcmp(cmd, "BACKWARD") == 0 || strcmp(cmd, "S") == 0) {
    setLeftMotor(SPEED_NORMAL, DIR_LEFT_REV);
    setRightMotor(SPEED_NORMAL, DIR_RIGHT_REV);
    motorsStopped = false;
    Serial.println("[DRIVE] REVERSE (Left=REV, Right=REV)");
  }
  else if (strcmp(cmd, "LEFT") == 0 || strcmp(cmd, "A") == 0) {
    // User logic: Left stops, Right runs fast
    setLeftMotor(SPEED_TURN_SLOW, DIR_LEFT_FWD);
    setRightMotor(SPEED_TURN_FAST, DIR_RIGHT_FWD);
    motorsStopped = false;
    Serial.println("[DRIVE] TURN LEFT (Left=STOP, Right=RUN)");
  }
  else if (strcmp(cmd, "RIGHT") == 0 || strcmp(cmd, "D") == 0) {
    // User logic: Right stops, Left runs fast
    setLeftMotor(SPEED_TURN_FAST, DIR_LEFT_FWD);
    setRightMotor(SPEED_TURN_SLOW, DIR_RIGHT_FWD);
    motorsStopped = false;
    Serial.println("[DRIVE] TURN RIGHT (Left=RUN, Right=STOP)");
  }
  else if (strcmp(cmd, "STOP") == 0 || strcmp(cmd, " ") == 0 || strlen(cmd) == 0) {
    stopAllMotors();
    Serial.println("[DRIVE] STOP");
  }
  else {
    Serial.print("[DRIVE] Unknown command received: ");
    Serial.println(cmd);
  }
}

// ==============================================================================
// WIFI RESILIENCE MONITOR
// ==============================================================================

void checkWiFiConnection() {
  if (WiFi.status() == WL_CONNECTED) {
    if (!udpStarted) {
      udp.begin(UDP_PORT);
      udpStarted = true;
      Serial.print("[UDP] Listening on port: ");
      Serial.println(UDP_PORT);
    }
    return;
  }

  // Visual indication: LED off when disconnected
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

  // Configure Motor Driver GPIOs
  pinMode(PIN_PWM_LEFT, OUTPUT);
  pinMode(PIN_DIR_LEFT, OUTPUT);
  pinMode(PIN_PWM_RIGHT, OUTPUT);
  pinMode(PIN_DIR_RIGHT, OUTPUT);

  // Initialize all motors in SAFE STOPPED state
  stopAllMotors();

  pinMode(LED_BUILTIN, OUTPUT);
  digitalWrite(LED_BUILTIN, LOW);

  Serial.println();
  Serial.println("==================================================");
  Serial.println("   ROVER ESP32 2-MOTOR LOCOMOTION TEST CONTROLLER");
  Serial.println("   Left Motor:  PWM=GPIO 27, DIR=GPIO 14");
  Serial.println("   Right Motor: PWM=GPIO 25, DIR=GPIO 26");
  Serial.println("   Target IP:   10.42.0.122 | Port: 4210");
  Serial.println("==================================================");

  // 1. Clean Wi-Fi state initialization
  WiFi.persistent(false);
  WiFi.disconnect(true);
  delay(200);

  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.setSleep(false); // Disable power-save to prevent UDP latency/drops

  // 2. Configure Static IP (10.42.0.122)
  Serial.println("[WIFI] Configuring static IP (10.42.0.122)...");
  if (!WiFi.config(STATIC_LOCAL_IP, DEFAULT_GATEWAY_IP, SUBNET_MASK, DEFAULT_GATEWAY_IP)) {
    Serial.println("[WIFI] Static IP configuration notice: proceeding with network assignment.");
  }

  // 3. Connect to Raspberry Pi Hotspot
  Serial.print("[WIFI] Connecting to SSID: ");
  Serial.println(WIFI_SSID);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);

  unsigned long startConnect = millis();
  while (WiFi.status() != WL_CONNECTED && (millis() - startConnect < 25000)) {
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

    udp.begin(UDP_PORT);
    udpStarted = true;
    Serial.print("[UDP] Listening on port: ");
    Serial.println(UDP_PORT);
  } else {
    Serial.println();
    Serial.println("[WIFI] Connect taking longer than usual; background task will continue associating.");
    digitalWrite(LED_BUILTIN, LOW);
  }

  Serial.println("==================================================");
}

// ==============================================================================
// MAIN LOOP
// ==============================================================================

void loop() {
  // 1. Wi-Fi Link Resilience
  checkWiFiConnection();

  // 2. Periodic 1Hz Heartbeat to Raspberry Pi 5 Gateway
  if (WiFi.status() == WL_CONNECTED && (millis() - lastHeartbeatTime >= HEARTBEAT_INTERVAL)) {
    lastHeartbeatTime = millis();
    heartbeatSequence++;

    digitalWrite(LED_BUILTIN, LOW);

    IPAddress targetIP = WiFi.gatewayIP();
    if (targetIP[0] == 0) {
      targetIP = DEFAULT_GATEWAY_IP;
    }

    udp.beginPacket(targetIP, UDP_PORT);
    udp.print("{\"device\":\"esp32_locomotion\",\"status\":\"OK\",\"uptime_ms\":");
    udp.print(millis());
    udp.print(",\"seq\":");
    udp.print(heartbeatSequence);
    udp.print(",\"rssi\":");
    udp.print(WiFi.RSSI());
    udp.print("}");
    int txResult = udp.endPacket();

    digitalWrite(LED_BUILTIN, HIGH);

    if (txResult == 1) {
      Serial.print("[HEARTBEAT TX OK] Sent seq=");
      Serial.print(heartbeatSequence);
      Serial.print(" | Motors: ");
      Serial.println(motorsStopped ? "STOPPED" : "RUNNING");
    }
  }

  // 3. Receive & Execute Incoming UDP Drive Commands (W, A, S, D, STOP)
  int packetSize = udp.parsePacket();
  if (packetSize) {
    char packet[128] = {0};
    int len = udp.read(packet, sizeof(packet) - 1);

    if (len > 0) {
      packet[len] = '\0';

      // Trim any trailing carriage returns or newlines
      while (len > 0 && (packet[len - 1] == '\r' || packet[len - 1] == '\n' || packet[len - 1] == ' ')) {
        packet[--len] = '\0';
      }

      Serial.print("[UDP RX] Sender: ");
      Serial.print(udp.remoteIP());
      Serial.print(" | Command: ");
      Serial.println(packet);

      executeDriveCommand(packet);
    }
  }

  // 4. Command Timeout Failsafe Watchdog
  // If no new drive command is received for > 800ms, automatically stop motors
  if (!motorsStopped && lastCommandTime > 0 && (millis() - lastCommandTime > COMMAND_TIMEOUT)) {
    stopAllMotors();
    Serial.println("[WATCHDOG] Command timeout expired (> 800ms). Failsafe STOP engaged.");
  }
}
