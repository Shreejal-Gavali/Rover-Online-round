#include <WiFi.h>
#include <WiFiUdp.h>

// ==============================================================================
// ROVER 6-MOTOR LOCOMOTION CONTROLLER FIRMWARE (ESP32)
// Supports 3x Dual-Channel DC Motor Drivers (PWM + DIR per channel):
//   Driver 1 (Front Axle):  FL -> PWM=GPIO 27, DIR=GPIO 14 | FR -> PWM=GPIO 25, DIR=GPIO 26
//   Driver 2 (Middle Axle): ML -> PWM=GPIO 33, DIR=GPIO 32 | MR -> PWM=GPIO 18, DIR=GPIO 19
//   Driver 3 (Rear Axle):   RL -> PWM=GPIO 23, DIR=GPIO 22 | RR -> PWM=GPIO 21, DIR=GPIO 13
//
// Steering Logic:
//   - FORWARD (W):     All 6 motors forward at target speed
//   - REVERSE (S):     All 6 motors reverse at target speed
//   - PIVOT LEFT (A):  Left 3 motors STOP, Right 3 motors run FORWARD
//   - PIVOT RIGHT (D): Right 3 motors STOP, Left 3 motors run FORWARD
//   - GENTLE LEFT:     Left 3 motors run SLOW (~35%), Right 3 motors run FAST (100%)
//   - GENTLE RIGHT:    Right 3 motors run SLOW (~35%), Left 3 motors run FAST (100%)
// ==============================================================================

// --- Left Side GPIO Pin Definitions (3 Motors: FL, ML, RL) ---
const int PIN_PWM_FL = 27;  // Front-Left PWM  (Driver 1 Ch1 - ANG1)
const int PIN_DIR_FL = 14;  // Front-Left DIR  (Driver 1 Ch1 - DIR1)

const int PIN_PWM_ML = 33;  // Middle-Left PWM (Driver 2 Ch1 - ANG1)
const int PIN_DIR_ML = 32;  // Middle-Left DIR (Driver 2 Ch1 - DIR1)

const int PIN_PWM_RL = 23;  // Rear-Left PWM   (Driver 3 Ch1 - ANG1)
const int PIN_DIR_RL = 22;  // Rear-Left DIR   (Driver 3 Ch1 - DIR1)

// --- Right Side GPIO Pin Definitions (3 Motors: FR, MR, RR) ---
const int PIN_PWM_FR = 25;  // Front-Right PWM  (Driver 1 Ch2 - ANG2)
const int PIN_DIR_FR = 26;  // Front-Right DIR  (Driver 1 Ch2 - DIR2)

const int PIN_PWM_MR = 18;  // Middle-Right PWM (Driver 2 Ch2 - ANG2)
const int PIN_DIR_MR = 19;  // Middle-Right DIR (Driver 2 Ch2 - DIR2)

const int PIN_PWM_RR = 21;  // Rear-Right PWM   (Driver 3 Ch2 - ANG2)
const int PIN_DIR_RR = 13;  // Rear-Right DIR   (Driver 3 Ch2 - DIR2)

// --- Individual Wheel Direction Polarity ---
// If any individual wheel spins backwards when driving FORWARD, flip HIGH/LOW for that wheel below.
const bool DIR_FL_FWD = HIGH;  const bool DIR_FL_REV = LOW;
const bool DIR_ML_FWD = HIGH;  const bool DIR_ML_REV = LOW;
const bool DIR_RL_FWD = HIGH;  const bool DIR_RL_REV = LOW;

const bool DIR_FR_FWD = HIGH;  const bool DIR_FR_REV = LOW;
const bool DIR_MR_FWD = HIGH;  const bool DIR_MR_REV = LOW;
const bool DIR_RR_FWD = HIGH;  const bool DIR_RR_REV = LOW;

// --- Default Speed Settings (0 - 255) for legacy discrete commands ---
const int SPEED_NORMAL    = 200; // ~78% power
const int SPEED_TURN_FAST = 200; // Outer side speed on turn
const int SPEED_TURN_SLOW = 75;  // Inner side slow speed for gentle turns (~30%)

// --- Network Configuration (Pi 5 Hotspot: 10.42.0.1) ---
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

bool motorsStopped  = true;
int  currentLeftPwm  = 0; // Signed PWM (-255..255)
int  currentRightPwm = 0; // Signed PWM (-255..255)

// Onboard Status LED (GPIO 2 on standard ESP32 boards)
#ifndef LED_BUILTIN
#define LED_BUILTIN 2
#endif

// ==============================================================================
// 6-MOTOR CONTROL PRIMITIVES
// ==============================================================================

void setMotorChannel(int pwmPin, int dirPin, int speed, bool dir) {
  digitalWrite(dirPin, dir);
  analogWrite(pwmPin, constrain(speed, 0, 255));
}

void setLeftSide(int signedPwm) {
  signedPwm = constrain(signedPwm, -255, 255);
  currentLeftPwm = signedPwm;

  if (signedPwm == 0) {
    setMotorChannel(PIN_PWM_FL, PIN_DIR_FL, 0, LOW);
    setMotorChannel(PIN_PWM_ML, PIN_DIR_ML, 0, LOW);
    setMotorChannel(PIN_PWM_RL, PIN_DIR_RL, 0, LOW);
  } else if (signedPwm > 0) {
    setMotorChannel(PIN_PWM_FL, PIN_DIR_FL, signedPwm, DIR_FL_FWD);
    setMotorChannel(PIN_PWM_ML, PIN_DIR_ML, signedPwm, DIR_ML_FWD);
    setMotorChannel(PIN_PWM_RL, PIN_DIR_RL, signedPwm, DIR_RL_FWD);
  } else {
    int spd = -signedPwm;
    setMotorChannel(PIN_PWM_FL, PIN_DIR_FL, spd, DIR_FL_REV);
    setMotorChannel(PIN_PWM_ML, PIN_DIR_ML, spd, DIR_ML_REV);
    setMotorChannel(PIN_PWM_RL, PIN_DIR_RL, spd, DIR_RL_REV);
  }
}

void setRightSide(int signedPwm) {
  signedPwm = constrain(signedPwm, -255, 255);
  currentRightPwm = signedPwm;

  if (signedPwm == 0) {
    setMotorChannel(PIN_PWM_FR, PIN_DIR_FR, 0, LOW);
    setMotorChannel(PIN_PWM_MR, PIN_DIR_MR, 0, LOW);
    setMotorChannel(PIN_PWM_RR, PIN_DIR_RR, 0, LOW);
  } else if (signedPwm > 0) {
    setMotorChannel(PIN_PWM_FR, PIN_DIR_FR, signedPwm, DIR_FR_FWD);
    setMotorChannel(PIN_PWM_MR, PIN_DIR_MR, signedPwm, DIR_MR_FWD);
    setMotorChannel(PIN_PWM_RR, PIN_DIR_RR, signedPwm, DIR_RR_FWD);
  } else {
    int spd = -signedPwm;
    setMotorChannel(PIN_PWM_FR, PIN_DIR_FR, spd, DIR_FR_REV);
    setMotorChannel(PIN_PWM_MR, PIN_DIR_MR, spd, DIR_MR_REV);
    setMotorChannel(PIN_PWM_RR, PIN_DIR_RR, spd, DIR_RR_REV);
  }
}

void driveAllMotors(int leftSignedPwm, int rightSignedPwm) {
  setLeftSide(leftSignedPwm);
  setRightSide(rightSignedPwm);
  motorsStopped = (currentLeftPwm == 0 && currentRightPwm == 0);
}

void stopAllMotors() {
  driveAllMotors(0, 0);
}

// Drive Command Execution: supports "DRIVE:<left>:<right>" and discrete W/A/S/D/STOP
void executeDriveCommand(const char* rawCmd) {
  String cmd(rawCmd);
  cmd.trim();
  cmd.toUpperCase();
  if (cmd.length() == 0) return;

  lastCommandTime = millis();

  // Proportional / differential command from Pi Gateway: "DRIVE:<left_pwm>:<right_pwm>"
  if (cmd.startsWith("DRIVE:")) {
    int firstColon = cmd.indexOf(':');
    int secondColon = cmd.indexOf(':', firstColon + 1);
    if (secondColon > firstColon) {
      int leftPwm = cmd.substring(firstColon + 1, secondColon).toInt();
      int rightPwm = cmd.substring(secondColon + 1).toInt();
      driveAllMotors(leftPwm, rightPwm);
      Serial.print("[DRIVE 6M] L=");
      Serial.print(currentLeftPwm);
      Serial.print(" | R=");
      Serial.println(currentRightPwm);
      return;
    }
  }

  if (cmd == "FORWARD" || cmd == "W") {
    driveAllMotors(SPEED_NORMAL, SPEED_NORMAL);
    Serial.println("[DRIVE 6M] FORWARD (L=FWD, R=FWD)");
  }
  else if (cmd == "REVERSE" || cmd == "BACKWARD" || cmd == "S") {
    driveAllMotors(-SPEED_NORMAL, -SPEED_NORMAL);
    Serial.println("[DRIVE 6M] REVERSE (L=REV, R=REV)");
  }
  else if (cmd == "LEFT" || cmd == "A") {
    // Pivot Left: Left 3 motors STOP, Right 3 motors RUN
    driveAllMotors(0, SPEED_TURN_FAST);
    Serial.println("[DRIVE 6M] PIVOT LEFT (L=0, R=FWD)");
  }
  else if (cmd == "RIGHT" || cmd == "D") {
    // Pivot Right: Right 3 motors STOP, Left 3 motors RUN
    driveAllMotors(SPEED_TURN_FAST, 0);
    Serial.println("[DRIVE 6M] PIVOT RIGHT (L=FWD, R=0)");
  }
  else if (cmd == "GENTLE_LEFT" || cmd == "WA") {
    // Gentle Left: Left 3 motors SLOW, Right 3 motors FAST
    driveAllMotors(SPEED_TURN_SLOW, SPEED_TURN_FAST);
    Serial.println("[DRIVE 6M] GENTLE LEFT (L=SLOW, R=FAST)");
  }
  else if (cmd == "GENTLE_RIGHT" || cmd == "WD") {
    // Gentle Right: Left 3 motors FAST, Right 3 motors SLOW
    driveAllMotors(SPEED_TURN_FAST, SPEED_TURN_SLOW);
    Serial.println("[DRIVE 6M] GENTLE RIGHT (L=FAST, R=SLOW)");
  }
  else if (cmd == "STOP") {
    stopAllMotors();
    Serial.println("[DRIVE 6M] STOP");
  }
  else {
    Serial.print("[DRIVE 6M] Unknown command received: ");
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

  // Configure all 12 Motor Driver GPIOs (6 PWM + 6 DIR)
  const int allPins[] = {
    PIN_PWM_FL, PIN_DIR_FL, PIN_PWM_ML, PIN_DIR_ML, PIN_PWM_RL, PIN_DIR_RL,
    PIN_PWM_FR, PIN_DIR_FR, PIN_PWM_MR, PIN_DIR_MR, PIN_PWM_RR, PIN_DIR_RR
  };
  for (int i = 0; i < 12; i++) {
    pinMode(allPins[i], OUTPUT);
  }

  // Initialize all 6 motors in SAFE STOPPED state immediately
  stopAllMotors();

  pinMode(LED_BUILTIN, OUTPUT);
  digitalWrite(LED_BUILTIN, LOW);

  Serial.println();
  Serial.println("==========================================================");
  Serial.println("   ROVER ESP32 6-MOTOR LOCOMOTION CONTROLLER");
  Serial.println("   Driver 1 (Front):  FL(27,14) | FR(25,26)");
  Serial.println("   Driver 2 (Middle): ML(33,32) | MR(18,19)");
  Serial.println("   Driver 3 (Rear):   RL(23,22) | RR(21,13)");
  Serial.println("   Static IP: 10.42.0.122 | UDP Port: 4210");
  Serial.println("==========================================================");

  // 1. Clean Wi-Fi state initialization
  WiFi.persistent(false);
  WiFi.disconnect(true);
  delay(200);

  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.setSleep(false);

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
  while (WiFi.status() != WL_CONNECTED && (millis() - startConnect < 20000)) {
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
    Serial.println("[WIFI] Connect pending; background task will continue associating.");
    digitalWrite(LED_BUILTIN, LOW);
  }

  Serial.println("==========================================================");
}

// ==============================================================================
// MAIN LOOP
// ==============================================================================

void loop() {
  // 1. Wi-Fi Link Resilience
  checkWiFiConnection();

  // 2. USB Serial commands (local bench testing fallback)
  if (Serial.available() > 0) {
    String serialLine = Serial.readStringUntil('\n');
    executeDriveCommand(serialLine.c_str());
  }

  // 3. Periodic 1Hz Heartbeat to Raspberry Pi 5 Gateway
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
    udp.print(",\"left_pwm\":");
    udp.print(currentLeftPwm);
    udp.print(",\"right_pwm\":");
    udp.print(currentRightPwm);
    udp.print("}");
    int txResult = udp.endPacket();

    digitalWrite(LED_BUILTIN, HIGH);

    if (txResult == 1) {
      Serial.print("[HEARTBEAT TX OK] seq=");
      Serial.print(heartbeatSequence);
      Serial.print(" | L=");
      Serial.print(currentLeftPwm);
      Serial.print(" R=");
      Serial.println(currentRightPwm);
    }
  }

  // 4. Receive & Execute Incoming UDP Drive Commands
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

        executeDriveCommand(packet);
      }
    }
  }

  // 5. Command Timeout Failsafe Watchdog
  // If no new drive command is received for > 800ms, automatically stop all 6 motors
  if (!motorsStopped && lastCommandTime > 0 && (millis() - lastCommandTime > COMMAND_TIMEOUT)) {
    stopAllMotors();
    Serial.println("[WATCHDOG] Command timeout expired (> 800ms). Failsafe STOP engaged.");
  }
}
