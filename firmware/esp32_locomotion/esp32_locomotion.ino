#include <WiFi.h>
#include <WiFiUdp.h>

// ==============================================================================
// ROVER LOCOMOTION CONTROLLER (ESP32)
// Stage 6A Hardware Integration Firmware
// ==============================================================================

// --- Network Configuration ---
const char* WIFI_SSID     = "Rover-Control";
const char* WIFI_PASSWORD = "RoverSpaceclub";

// Static IP Configuration for ESP32 on Raspberry Pi 5 Hotspot
const IPAddress LOCAL_IP(10, 42, 0, 122);
const IPAddress GATEWAY_IP(10, 42, 0, 1);
const IPAddress SUBNET(255, 255, 255, 0);
const IPAddress PRIMARY_DNS(10, 42, 0, 1);

// UDP Configuration
WiFiUDP udp;
const unsigned int UDP_PORT = 4210;

// --- Timing & Watchdog Constants ---
const unsigned long HEARTBEAT_INTERVAL = 1000;   // 1 Hz heartbeat transmission
const unsigned long COMMAND_TIMEOUT    = 500;    // 500 ms failsafe command timeout

// --- Runtime State ---
unsigned long lastHeartbeatTime = 0;
unsigned long lastCommandTime   = 0;
unsigned long lastWifiLogTime   = 0;
unsigned long heartbeatSequence = 0;

bool authorized = false;
bool motorsStopped = true;

// Onboard LED for status indication (GPIO 2 on most ESP32 DevKit boards)
#ifndef LED_BUILTIN
#define LED_BUILTIN 2
#endif

// ==============================================================================
// MOTOR SAFETY INTERLOCK & EMERGENCY STOP
// ==============================================================================

void stopAllMotors() {
  // STAGE 6A SAFETY INTERLOCK:
  // Motors are strictly disabled in this stage.
  // Hardware drive is not authorized.
  authorized = false;
  motorsStopped = true;
}

// ==============================================================================
// WIFI RESILIENCE MONITOR (Passive & Non-Aggressive)
// ==============================================================================

void checkWiFiConnection() {
  if (WiFi.status() == WL_CONNECTED) {
    return;
  }

  // Visual indication: LED off when not connected
  digitalWrite(LED_BUILTIN, LOW);

  // Passive log every 10 seconds without interfering with ESP32's native auto-reconnect task
  if (millis() - lastWifiLogTime >= 10000) {
    lastWifiLogTime = millis();
    Serial.println("[WIFI] Association pending; waiting for link...");
  }
}

// ==============================================================================
// SETUP
// ==============================================================================

void setup() {
  Serial.begin(115200);
  delay(500);

  pinMode(LED_BUILTIN, OUTPUT);
  digitalWrite(LED_BUILTIN, LOW);

  Serial.println();
  Serial.println("==================================================");
  Serial.println("   ROVER ESP32 LOCOMOTION CONTROLLER INITIALIZING");
  Serial.println("   STAGE 6A: REAL HEARTBEAT & FAILSAFE MONITORING");
  Serial.println("==================================================");

  // Initialize motors in fail-safe stopped state
  stopAllMotors();

  // 1. Clean Wi-Fi state initialization (prevents association comeback locks)
  WiFi.persistent(false);       // Do not save/read dirty Wi-Fi states in NVS
  WiFi.disconnect(true);        // Cleanly wipe any stale session on radio
  delay(200);                   // Let radio settle

  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);  // Native ESP-IDF background auto-reconnect
  WiFi.setSleep(false);         // Disable power-save sleep to prevent frame drops

  // 2. Configure Static IP (10.42.0.122)
  Serial.println("[WIFI] Configuring static IP (10.42.0.122)...");
  if (!WiFi.config(LOCAL_IP, GATEWAY_IP, SUBNET, PRIMARY_DNS)) {
    Serial.println("[WIFI] Static IP configuration notice: proceeding with network assignment.");
  }

  // 3. Initiate Connection to Raspberry Pi Hotspot
  Serial.print("[WIFI] Connecting to SSID: ");
  Serial.println(WIFI_SSID);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);

  // Wait patiently for Wi-Fi association (up to 25 seconds)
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
    digitalWrite(LED_BUILTIN, HIGH);
  } else {
    Serial.println();
    Serial.println("[WIFI] Initial connect taking longer than usual; ESP32 background task will continue associating.");
    digitalWrite(LED_BUILTIN, LOW);
  }

  // Start UDP listener
  udp.begin(UDP_PORT);
  Serial.print("[UDP] Listening on port: ");
  Serial.println(UDP_PORT);
  Serial.println("==================================================");
}

// ==============================================================================
// MAIN LOOP
// ==============================================================================

void loop() {
  // 1. Maintain Wi-Fi link resilience passively
  checkWiFiConnection();

  // 2. Periodic Non-Blocking 1Hz Heartbeat to Raspberry Pi 5 Gateway
  if (WiFi.status() == WL_CONNECTED && (millis() - lastHeartbeatTime >= HEARTBEAT_INTERVAL)) {
    lastHeartbeatTime = millis();
    heartbeatSequence++;

    // Pulse LED briefly on heartbeat transmission
    digitalWrite(LED_BUILTIN, LOW);

    udp.beginPacket(GATEWAY_IP, UDP_PORT);
    // Strict JSON format validated by RaspberryPi/gateway_client.py:
    // Requires: device="esp32_locomotion", status="OK", uptime_ms (int), seq (monotonically increasing int)
    udp.print("{\"device\":\"esp32_locomotion\",\"status\":\"OK\",\"uptime_ms\":");
    udp.print(millis());
    udp.print(",\"seq\":");
    udp.print(heartbeatSequence);
    udp.print(",\"rssi\":");
    udp.print(WiFi.RSSI());
    udp.print("}");
    udp.endPacket();

    digitalWrite(LED_BUILTIN, HIGH);

    Serial.print("[HEARTBEAT TX] Sent seq=");
    Serial.print(heartbeatSequence);
    Serial.print(" | Uptime: ");
    Serial.print(millis());
    Serial.println(" ms");
  }

  // 3. Receive & Parse Incoming UDP Packets
  int packetSize = udp.parsePacket();
  if (packetSize) {
    char packet[128] = {0};
    int len = udp.read(packet, sizeof(packet) - 1);

    if (len > 0) {
      packet[len] = '\0';
      lastCommandTime = millis();

      Serial.print("[UDP RX] Sender: ");
      Serial.print(udp.remoteIP());
      Serial.print(" | Payload: ");
      Serial.println(packet);

      if (strcmp(packet, "STOP") == 0) {
        authorized = false;
        stopAllMotors();
        Serial.println("[SAFETY] Emergency STOP command received and executed.");
      } else {
        // Stage 6A Default-Deny: Any movement command is rejected and inhibited
        Serial.println("[SAFETY INTERLOCK] Movement command rejected (Hardware Drive Not Authorized).");
        stopAllMotors();
      }
    }
  }

  // 4. Command Timeout Failsafe Watchdog
  if (lastCommandTime > 0 && (millis() - lastCommandTime > COMMAND_TIMEOUT)) {
    if (!motorsStopped) {
      Serial.println("[WATCHDOG] Command timeout expired. Failsafe stop engaged.");
      stopAllMotors();
    }
  }
}
