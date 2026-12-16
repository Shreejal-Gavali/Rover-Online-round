// ==============================================================================
// ROVER 3-ACTUATOR ROBOTIC ARM CONTROLLER FIRMWARE (ESP32 — PURE UART)
// Wired UART2 (GPIO 16 RX2 / GPIO 17 TX2) <-> Raspberry Pi 5 UART3 (/dev/ttyAMA3)
//   Pi 5 Pin 7  (GPIO 4 TXD3) -> ESP32 GPIO 16 (RX2)
//   Pi 5 Pin 29 (GPIO 5 RXD3) <- ESP32 GPIO 17 (TX2)
//   Pi 5 Pin 9  (GND)         -- ESP32 GND
//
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

// --- UART Configuration (GPIO 16 RX2, GPIO 17 TX2 -> Pi 5 /dev/ttyAMA3) ---
const int PIN_UART2_RX = 16;
const int PIN_UART2_TX = 17;
const unsigned long UART_BAUD = 115200;

// --- Watchdog & Heartbeat Timers ---
const unsigned long HEARTBEAT_INTERVAL = 1000; // 1 Hz heartbeat to Raspberry Pi 5
const unsigned long COMMAND_TIMEOUT_MS = 800;  // 800 ms deadman failsafe stop

unsigned long lastHeartbeatTime = 0;
unsigned long lastCommandTimeA1 = 0;
unsigned long lastCommandTimeA2 = 0;
unsigned long lastCommandTimeA3 = 0;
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
  Serial.begin(UART_BAUD);
  Serial.setTimeout(25);
  Serial2.begin(UART_BAUD, SERIAL_8N1, PIN_UART2_RX, PIN_UART2_TX);
  Serial2.setTimeout(25);
  delay(200);

  pinMode(PWM_A1, OUTPUT);
  pinMode(DIR_A1, OUTPUT);
  pinMode(PWM_A2, OUTPUT);
  pinMode(DIR_A2, OUTPUT);
  pinMode(PWM_A3, OUTPUT);
  pinMode(DIR_A3, OUTPUT);

  stopAllActuators();

  pinMode(LED_BUILTIN, OUTPUT);
  digitalWrite(LED_BUILTIN, HIGH);

  Serial.println();
  Serial.println("==================================================");
  Serial.println("   ROVER ESP32 3-ACTUATOR ARM CONTROLLER (UART)");
  Serial.println("   A1 (Base):   PWM=GPIO 25, DIR=GPIO 26");
  Serial.println("   A2 (Elbow):  PWM=GPIO 27, DIR=GPIO 14");
  Serial.println("   A3 (Bucket): PWM=GPIO 33, DIR=GPIO 32");
  Serial.println("   UART2 -> RX2=GPIO16, TX2=GPIO17 @ 115200 baud (Wi-Fi OFF)");
  Serial.println("   Deadman Watchdog: 800 ms");
  Serial.println("==================================================");
}

void loop() {
  unsigned long now = millis();

  // 1. Raspberry Pi 5 GPIO UART2 commands (Primary)
  while (Serial2.available() > 0) {
    String uartLine = Serial2.readStringUntil('\n');
    parseAndExecuteCommand(uartLine.c_str());
  }

  // 2. USB Serial commands (Local bench testing fallback)
  while (Serial.available() > 0) {
    String serialLine = Serial.readStringUntil('\n');
    parseAndExecuteCommand(serialLine.c_str());
  }

  // 3. Deadman Watchdog Failsafe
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

  // 4. Periodic 1Hz JSON Heartbeat over UART2 (and USB Serial monitor)
  if (now - lastHeartbeatTime >= HEARTBEAT_INTERVAL) {
    lastHeartbeatTime = now;
    heartbeatSeq++;
    digitalWrite(LED_BUILTIN, heartbeatSeq % 2);

    String hb = "{\"device\":\"esp32_arm\",\"status\":\"OK\",\"seq\":" + String(heartbeatSeq) +
                ",\"uptime_ms\":" + String(now) +
                ",\"a1\":" + String(stateA1) +
                ",\"a2\":" + String(stateA2) +
                ",\"a3\":" + String(stateA3) + "}";

    Serial2.println(hb);
    Serial.println(hb);
  }
}
