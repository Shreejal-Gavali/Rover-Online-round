#include <Servo.h>
#include <string.h>
#include <stdlib.h>
#include <stdio.h>

// ==============================================================================
// ROVER COMBINED LOCOMOTION + ROBOTIC ARM FIRMWARE (ARDUINO MEGA 2560 — USB)
// Connect Mega USB-B directly to Raspberry Pi 5 USB port (/dev/ttyACM0 @ 115200).
//
// Locomotion (6 Motors — Axle Order: Front, Middle, Rear + 4 Steering Servos):
//   Driver 1 (Front):  FR (PWM2/DIR2) -> PWM D2, DIR D53 | FL (PWM1/DIR1) -> PWM D3, DIR D52
//   Driver 2 (Middle): MR (PWM2/DIR2) -> PWM D4, DIR D51 | ML (PWM1/DIR1) -> PWM D5, DIR D50
//   Driver 3 (Rear):   RR (PWM2/DIR2) -> PWM D6, DIR D49 | RL (PWM1/DIR1) -> PWM D7, DIR D48
//   Steering Servos (Timer5 in Servo.h -> keeps D2..D12 HW PWM intact):
//     FL -> D35 | FR -> D37 | RL -> D39 | RR -> D41
//
// Robotic Arm (3 Linear Actuators):
//   A1 Base   (U/J) -> PWM D8,  DIR D28
//   A2 Elbow  (I/K) -> PWM D9,  DIR D29
//   A3 Bucket (O/L) -> PWM D10, DIR D30
// ==============================================================================

// --- Locomotion Pins (PWM1/DIR1 = Left, PWM2/DIR2 = Right) ---
const uint8_t PIN_PWM_FL = 3;   const uint8_t PIN_DIR_FL = 52; // Front Left  (PWM1/DIR1)
const uint8_t PIN_PWM_FR = 2;   const uint8_t PIN_DIR_FR = 53; // Front Right (PWM2/DIR2)

const uint8_t PIN_PWM_ML = 5;   const uint8_t PIN_DIR_ML = 50; // Middle Left  (PWM1/DIR1)
const uint8_t PIN_PWM_MR = 4;   const uint8_t PIN_DIR_MR = 51; // Middle Right (PWM2/DIR2)

const uint8_t PIN_PWM_RL = 7;   const uint8_t PIN_DIR_RL = 48; // Rear Left  (PWM1/DIR1)
const uint8_t PIN_PWM_RR = 6;   const uint8_t PIN_DIR_RR = 49; // Rear Right (PWM2/DIR2)

// --- 4-Corner Steering Servo Pins (Front 2 + Rear 2) ---
const uint8_t PIN_SERVO_FL = 35; // Front Left
const uint8_t PIN_SERVO_FR = 37; // Front Right
const uint8_t PIN_SERVO_RL = 39; // Rear Left
const uint8_t PIN_SERVO_RR = 41; // Rear Right

// --- Robotic Arm Pins ---
const uint8_t PWM_A1 = 8;   const uint8_t DIR_A1 = 28; // Base
const uint8_t PWM_A2 = 9;   const uint8_t DIR_A2 = 29; // Elbow
const uint8_t PWM_A3 = 10;  const uint8_t DIR_A3 = 30; // Bucket

// --- Wheel Direction Polarity (flip HIGH/LOW if any wheel spins reversed) ---
const bool DIR_FL_FWD = HIGH;  const bool DIR_FL_REV = LOW;
const bool DIR_ML_FWD = HIGH;  const bool DIR_ML_REV = LOW;
const bool DIR_RL_FWD = HIGH;  const bool DIR_RL_REV = LOW;

const bool DIR_FR_FWD = HIGH;  const bool DIR_FR_REV = LOW;
const bool DIR_MR_FWD = HIGH;  const bool DIR_MR_REV = LOW;
const bool DIR_RR_FWD = HIGH;  const bool DIR_RR_REV = LOW;

// --- Arm Actuator Polarity (flip HIGH/LOW if any actuator extends/retracts reversed) ---
const bool DIR_A1_EXTEND = HIGH;  const bool DIR_A1_RETRACT = LOW;
const bool DIR_A2_EXTEND = HIGH;  const bool DIR_A2_RETRACT = LOW;
const bool DIR_A3_EXTEND = HIGH;  const bool DIR_A3_RETRACT = LOW;

// --- Default Speeds (0..255) ---
const int     SPEED_NORMAL     = 200;
const int     SPEED_TURN_FAST  = 200;
const int     SPEED_TURN_SLOW  = 140;
const uint8_t ARM_SPEED_NORMAL = 255;
const uint8_t ARM_SPEED_STOP   = 0;

// --- Steering Servo Config (per-servo trim & polarity) ---
const int  SERVO_FL_CENTER_DEG = 90;
const int  SERVO_FR_CENTER_DEG = 90;
const int  SERVO_RL_CENTER_DEG = 90;
const int  SERVO_RR_CENTER_DEG = 90;
const int  SERVO_PHYS_MIN_DEG  = 0;
const int  SERVO_PHYS_MAX_DEG  = 180;
const int  SERVO_MIN_PULSE_US  = 500;
const int  SERVO_MAX_PULSE_US  = 2500;
const bool SERVO_FL_INVERT     = false;
const bool SERVO_FR_INVERT     = false;
const bool SERVO_RL_INVERT     = false;
const bool SERVO_RR_INVERT     = false;
const bool REAR_STEER_COUNTER  = true;  // true = opposite of front (tight turn), false = same (crab)
const int  DEFAULT_STEER_DEG   = 45;

// --- Serial & Watchdog Timers ---
const unsigned long SERIAL_BAUD        = 115200UL;
const unsigned long HEARTBEAT_INTERVAL = 1000UL; // 1 Hz dual heartbeats
const unsigned long COMMAND_TIMEOUT_MS = 800UL;  // 800 ms deadman failsafe

Servo servoFL;
Servo servoFR;
Servo servoRL;
Servo servoRR;

unsigned long lastHeartbeatTime  = 0;
unsigned long lastDriveCmdTime   = 0;
unsigned long lastArmCmdTimeA1   = 0;
unsigned long lastArmCmdTimeA2   = 0;
unsigned long lastArmCmdTimeA3   = 0;
unsigned long locoHeartbeatSeq   = 0;
unsigned long armHeartbeatSeq    = 0;

// Live Drive State
bool motorsStopped   = true;
int  currentLeftPwm  = 0;
int  currentRightPwm = 0;
int  currentSteerDeg = 0;

// Live Arm States (0 = STOP, 1 = EXTEND, -1 = RETRACT)
int stateA1 = 0;
int stateA2 = 0;
int stateA3 = 0;

char cmdBuf[96];
uint8_t cmdIdx = 0;

// ==============================================================================
// LOCOMOTION PRIMITIVES
// ==============================================================================

void setMotorChannel(uint8_t pwmPin, uint8_t dirPin, int speed, bool dir) {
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

void writeSteerServo(Servo &servo, int steerDeg, int centerDeg, bool invert) {
  int signedSteer = invert ? -steerDeg : steerDeg;
  int physDeg = constrain(centerDeg + signedSteer, SERVO_PHYS_MIN_DEG, SERVO_PHYS_MAX_DEG);
  int pulseUs = map(physDeg, SERVO_PHYS_MIN_DEG, SERVO_PHYS_MAX_DEG, SERVO_MIN_PULSE_US, SERVO_MAX_PULSE_US);
  servo.writeMicroseconds(pulseUs);
}

void setSteeringAngle(int steerDeg) {
  steerDeg = constrain(steerDeg, -180, 180);
  currentSteerDeg = steerDeg;

  int rearDeg = REAR_STEER_COUNTER ? -steerDeg : steerDeg;
  writeSteerServo(servoFL, steerDeg, SERVO_FL_CENTER_DEG, SERVO_FL_INVERT);
  writeSteerServo(servoFR, steerDeg, SERVO_FR_CENTER_DEG, SERVO_FR_INVERT);
  writeSteerServo(servoRL, rearDeg,  SERVO_RL_CENTER_DEG, SERVO_RL_INVERT);
  writeSteerServo(servoRR, rearDeg,  SERVO_RR_CENTER_DEG, SERVO_RR_INVERT);
}

void driveAllMotors(int leftSignedPwm, int rightSignedPwm) {
  setLeftSide(leftSignedPwm);
  setRightSide(rightSignedPwm);
  motorsStopped = (currentLeftPwm == 0 && currentRightPwm == 0);
}

void stopAllMotors() {
  driveAllMotors(0, 0);
  setSteeringAngle(0);
}

// ==============================================================================
// ARM PRIMITIVES
// ==============================================================================

void driveActuator(uint8_t pwmPin, uint8_t dirPin, uint8_t speed, bool dir) {
  digitalWrite(dirPin, dir);
  analogWrite(pwmPin, speed);
}

void extendActuator1()  { driveActuator(PWM_A1, DIR_A1, ARM_SPEED_NORMAL, DIR_A1_EXTEND);  stateA1 =  1; lastArmCmdTimeA1 = millis(); }
void retractActuator1() { driveActuator(PWM_A1, DIR_A1, ARM_SPEED_NORMAL, DIR_A1_RETRACT); stateA1 = -1; lastArmCmdTimeA1 = millis(); }
void stopActuator1()    { driveActuator(PWM_A1, DIR_A1, ARM_SPEED_STOP,   LOW);            stateA1 =  0; }

void extendActuator2()  { driveActuator(PWM_A2, DIR_A2, ARM_SPEED_NORMAL, DIR_A2_EXTEND);  stateA2 =  1; lastArmCmdTimeA2 = millis(); }
void retractActuator2() { driveActuator(PWM_A2, DIR_A2, ARM_SPEED_NORMAL, DIR_A2_RETRACT); stateA2 = -1; lastArmCmdTimeA2 = millis(); }
void stopActuator2()    { driveActuator(PWM_A2, DIR_A2, ARM_SPEED_STOP,   LOW);            stateA2 =  0; }

void extendActuator3()  { driveActuator(PWM_A3, DIR_A3, ARM_SPEED_NORMAL, DIR_A3_EXTEND);  stateA3 =  1; lastArmCmdTimeA3 = millis(); }
void retractActuator3() { driveActuator(PWM_A3, DIR_A3, ARM_SPEED_NORMAL, DIR_A3_RETRACT); stateA3 = -1; lastArmCmdTimeA3 = millis(); }
void stopActuator3()    { driveActuator(PWM_A3, DIR_A3, ARM_SPEED_STOP,   LOW);            stateA3 =  0; }

void stopAllActuators() {
  stopActuator1();
  stopActuator2();
  stopActuator3();
}

// ==============================================================================
// UNIFIED COMMAND PARSER (LOCOMOTION + ARM RUN INDEPENDENTLY)
// ==============================================================================

void executeCommandLine(char* rawCmd) {
  while (*rawCmd == ' ' || *rawCmd == '\t' || *rawCmd == '\r' || *rawCmd == '\n') {
    rawCmd++;
  }
  size_t len = strlen(rawCmd);
  while (len > 0 && (rawCmd[len - 1] == ' ' || rawCmd[len - 1] == '\t' || rawCmd[len - 1] == '\r' || rawCmd[len - 1] == '\n')) {
    rawCmd[--len] = '\0';
  }
  if (len == 0) return;

  for (size_t i = 0; i < len; i++) {
    if (rawCmd[i] >= 'a' && rawCmd[i] <= 'z') {
      rawCmd[i] = rawCmd[i] - 'a' + 'A';
    }
  }

  // Emergency full stop
  if (strcmp(rawCmd, "ALL:STOP") == 0) {
    stopAllMotors();
    stopAllActuators();
    return;
  }

  // --- Arm Commands (independent of drive state) ---
  bool isArmCmd = false;
  if      (strstr(rawCmd, "A1:EXTEND")  || strstr(rawCmd, "\"A1\":\"EXTEND\""))  { extendActuator1();  isArmCmd = true; }
  else if (strstr(rawCmd, "A1:RETRACT") || strstr(rawCmd, "\"A1\":\"RETRACT\"")) { retractActuator1(); isArmCmd = true; }
  else if (strstr(rawCmd, "A1:STOP")    || strstr(rawCmd, "\"A1\":\"STOP\""))    { stopActuator1();    isArmCmd = true; }

  if      (strstr(rawCmd, "A2:EXTEND")  || strstr(rawCmd, "\"A2\":\"EXTEND\""))  { extendActuator2();  isArmCmd = true; }
  else if (strstr(rawCmd, "A2:RETRACT") || strstr(rawCmd, "\"A2\":\"RETRACT\"")) { retractActuator2(); isArmCmd = true; }
  else if (strstr(rawCmd, "A2:STOP")    || strstr(rawCmd, "\"A2\":\"STOP\""))    { stopActuator2();    isArmCmd = true; }

  if      (strstr(rawCmd, "A3:EXTEND")  || strstr(rawCmd, "\"A3\":\"EXTEND\""))  { extendActuator3();  isArmCmd = true; }
  else if (strstr(rawCmd, "A3:RETRACT") || strstr(rawCmd, "\"A3\":\"RETRACT\"")) { retractActuator3(); isArmCmd = true; }
  else if (strstr(rawCmd, "A3:STOP")    || strstr(rawCmd, "\"A3\":\"STOP\""))    { stopActuator3();    isArmCmd = true; }

  if (isArmCmd && strncmp(rawCmd, "DRIVE:", 6) != 0 && strncmp(rawCmd, "STEER:", 6) != 0) {
    return;
  }

  // --- Drive Commands ("DRIVE:<L>:<R>:<STEER>", "STEER:<DEG>", "W/A/S/D/STOP") ---
  lastDriveCmdTime = millis();

  if (strncmp(rawCmd, "DRIVE:", 6) == 0) {
    char* p1 = rawCmd + 6;
    char* c2 = strchr(p1, ':');
    if (c2 != NULL) {
      *c2 = '\0';
      int leftPwm = atoi(p1);
      char* p2 = c2 + 1;
      char* c3 = strchr(p2, ':');
      int rightPwm = 0;
      int steerDeg = 0;
      if (c3 != NULL) {
        *c3 = '\0';
        rightPwm = atoi(p2);
        steerDeg = atoi(c3 + 1);
      } else {
        rightPwm = atoi(p2);
      }
      driveAllMotors(leftPwm, rightPwm);
      setSteeringAngle(steerDeg);
      return;
    }
  }

  if (strncmp(rawCmd, "STEER:", 6) == 0) {
    setSteeringAngle(atoi(rawCmd + 6));
    return;
  }

  if (strcmp(rawCmd, "FORWARD") == 0 || strcmp(rawCmd, "W") == 0) {
    driveAllMotors(SPEED_NORMAL, SPEED_NORMAL);
    setSteeringAngle(0);
  } else if (strcmp(rawCmd, "REVERSE") == 0 || strcmp(rawCmd, "BACKWARD") == 0 || strcmp(rawCmd, "S") == 0) {
    driveAllMotors(-SPEED_NORMAL, -SPEED_NORMAL);
    setSteeringAngle(0);
  } else if (strcmp(rawCmd, "LEFT") == 0 || strcmp(rawCmd, "A") == 0) {
    driveAllMotors(0, SPEED_TURN_FAST);
    setSteeringAngle(-DEFAULT_STEER_DEG);
  } else if (strcmp(rawCmd, "RIGHT") == 0 || strcmp(rawCmd, "D") == 0) {
    driveAllMotors(SPEED_TURN_FAST, 0);
    setSteeringAngle(DEFAULT_STEER_DEG);
  } else if (strcmp(rawCmd, "GENTLE_LEFT") == 0 || strcmp(rawCmd, "WA") == 0) {
    driveAllMotors(SPEED_TURN_SLOW, SPEED_TURN_FAST);
    setSteeringAngle(-DEFAULT_STEER_DEG);
  } else if (strcmp(rawCmd, "GENTLE_RIGHT") == 0 || strcmp(rawCmd, "WD") == 0) {
    driveAllMotors(SPEED_TURN_FAST, SPEED_TURN_SLOW);
    setSteeringAngle(DEFAULT_STEER_DEG);
  } else if (strcmp(rawCmd, "STOP") == 0) {
    // Plain "STOP" comes from drive key release — stop locomotion only so simultaneous arm work isn't interrupted
    stopAllMotors();
  }
}

void setup() {
  const uint8_t outputPins[] = {
    PIN_PWM_FL, PIN_DIR_FL, PIN_PWM_ML, PIN_DIR_ML, PIN_PWM_RL, PIN_DIR_RL,
    PIN_PWM_FR, PIN_DIR_FR, PIN_PWM_MR, PIN_DIR_MR, PIN_PWM_RR, PIN_DIR_RR,
    PWM_A1, DIR_A1, PWM_A2, DIR_A2, PWM_A3, DIR_A3, LED_BUILTIN
  };
  for (uint8_t i = 0; i < sizeof(outputPins) / sizeof(outputPins[0]); i++) {
    pinMode(outputPins[i], OUTPUT);
  }

  servoFL.attach(PIN_SERVO_FL, SERVO_MIN_PULSE_US, SERVO_MAX_PULSE_US);
  servoFR.attach(PIN_SERVO_FR, SERVO_MIN_PULSE_US, SERVO_MAX_PULSE_US);
  servoRL.attach(PIN_SERVO_RL, SERVO_MIN_PULSE_US, SERVO_MAX_PULSE_US);
  servoRR.attach(PIN_SERVO_RR, SERVO_MIN_PULSE_US, SERVO_MAX_PULSE_US);
  stopAllMotors();
  stopAllActuators();

  Serial.begin(SERIAL_BAUD);
  digitalWrite(LED_BUILTIN, HIGH);
}

void loop() {
  // 1. Non-blocking USB Serial reader
  while (Serial.available() > 0) {
    char ch = (char)Serial.read();
    if (ch == '\n' || ch == '\r') {
      if (cmdIdx > 0) {
        cmdBuf[cmdIdx] = '\0';
        executeCommandLine(cmdBuf);
        cmdIdx = 0;
      }
    } else if (cmdIdx < sizeof(cmdBuf) - 1) {
      cmdBuf[cmdIdx++] = ch;
    }
  }

  unsigned long now = millis();

  // 2. Independent 800 ms Deadman Watchdogs
  if ((!motorsStopped || currentSteerDeg != 0) && lastDriveCmdTime > 0 && (now - lastDriveCmdTime > COMMAND_TIMEOUT_MS)) {
    stopAllMotors();
  }
  if (stateA1 != 0 && (now - lastArmCmdTimeA1 > COMMAND_TIMEOUT_MS)) { stopActuator1(); }
  if (stateA2 != 0 && (now - lastArmCmdTimeA2 > COMMAND_TIMEOUT_MS)) { stopActuator2(); }
  if (stateA3 != 0 && (now - lastArmCmdTimeA3 > COMMAND_TIMEOUT_MS)) { stopActuator3(); }

  // 3. 1 Hz Dual Heartbeats (Pi 5 Gateway binds both Drive & Arm on this single USB port)
  if (now - lastHeartbeatTime >= HEARTBEAT_INTERVAL) {
    lastHeartbeatTime = now;
    locoHeartbeatSeq++;
    armHeartbeatSeq++;
    digitalWrite(LED_BUILTIN, (locoHeartbeatSeq % 2) ? HIGH : LOW);

    char hb[160];
    snprintf(
      hb,
      sizeof(hb),
      "{\"device\":\"esp32_locomotion\",\"status\":\"OK\",\"uptime_ms\":%lu,\"seq\":%lu,\"left_pwm\":%d,\"right_pwm\":%d,\"steer_deg\":%d}",
      now,
      locoHeartbeatSeq,
      currentLeftPwm,
      currentRightPwm,
      currentSteerDeg
    );
    Serial.println(hb);

    snprintf(
      hb,
      sizeof(hb),
      "{\"device\":\"esp32_arm\",\"status\":\"OK\",\"seq\":%lu,\"uptime_ms\":%lu,\"a1\":%d,\"a2\":%d,\"a3\":%d}",
      armHeartbeatSeq,
      now,
      stateA1,
      stateA2,
      stateA3
    );
    Serial.println(hb);
  }
}
