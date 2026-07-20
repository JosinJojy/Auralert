/*
 * Auralert IoT Medicine Reminder Device - Production Firmware
 * Fully refactored for robust state machine operation, atomic Supabase claims,
 * and reliable hardware-first lifecycle management.
 */

#include <WiFi.h>
#include <HTTPClient.h>
#include <WiFiClientSecure.h>
#include <time.h>
#include <ArduinoJson.h>
#include <Preferences.h>

// ==============================================================================
// CONFIGURATION & CREDENTIALS
// ==============================================================================
// Supabase credentials are found in Supabase dashboard -> Settings -> API (use the "anon" public key)
const char* WIFI_SSID     = "realme P3 5G 484E";
const char* WIFI_PASSWORD = "jygm2557";
const char* SUPABASE_URL  = "https://hoykjlfblyqltubgmwad.supabase.co";
const char* SUPABASE_KEY  = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImhveWtqbGZibHlxbHR1Ymdtd2FkIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzk1NzgxNzgsImV4cCI6MjA5NTE1NDE3OH0.BQW80K8UvB9kWUAh6yjez05stUoWeJcU3y5p3qPddXc";

const int DAC_PIN_1 = 25;
const int DAC_PIN_2 = 26;
const int BUTTON_PIN = 18;

const unsigned long POLL_INTERVAL_MS = 15000;
const unsigned long REPEAT_INTERVAL_MS = 10000;
const unsigned long TIMEOUT_MS = 100000; // 5 minutes
const unsigned long BUTTON_DEBOUNCE_MS = 300;

const int MAX_HTTP_FAILURES = 10;
const int MAX_WIFI_FAILURES = 20;

// ==============================================================================
// ENUMS & STRUCTURES
// ==============================================================================
enum DeviceState {
  STATE_IDLE,
  STATE_ALERT_ACTIVE
};

struct ActiveReminder {
  String id;
  String name;
  String scheduledTime;
  bool valid;
};

// ==============================================================================
// GLOBAL STATE
// ==============================================================================
DeviceState currentState = STATE_IDLE;
ActiveReminder currentReminder = {"", "", "", false};

unsigned long reminderStartTime = 0;
unsigned long lastRepeatTime = 0;
unsigned long lastPollTime = 0;
unsigned long lastHeartbeatTime = 0;

bool buttonWasPressed = false;
unsigned long lastButtonChangeTime = 0;

int consecutiveHttpFailures = 0;
int consecutiveWiFiFailures = 0;
unsigned long lastWiFiAttemptTime = 0;
unsigned long wifiBackoffTime = 2000;

Preferences preferences;

struct HttpResponse {
  int code;
  String payload;
};

// ==============================================================================
// FUNCTION DECLARATIONS
// ==============================================================================
void saveStateNVS();
void clearStateNVS();
void loadStateNVS();
void clearActiveState();
bool syncTimeNTP();
bool isTimeValid();
void maintainTime();
void maintainWiFiNonBlocking();
void checkWatchdogs();
HttpResponse sendHttpRequest(const char* method, String endpoint, String body = "", bool returnRepresentation = false);
void playAlertAudio();
String formatISO8601(time_t t);
bool fetchNextPendingReminder(ActiveReminder &outReminder);
bool claimReminderAsActive(const String &id);
bool markReminderCompleted(const String &id);
bool markReminderMissed(const String &id);
bool checkButtonPress();

// ==============================================================================
// STATE MANAGEMENT & NVS RECOVERY
// ==============================================================================
void saveStateNVS() {
  preferences.begin("auralert", false);
  preferences.putString("activeId", currentReminder.id);
  preferences.putString("activeName", currentReminder.name);
  preferences.end();
  Serial.println("[STATE] Saved active reminder state to NVS.");
}

void clearStateNVS() {
  preferences.begin("auralert", false);
  preferences.clear();
  preferences.end();
  Serial.println("[STATE] Cleared active reminder state from NVS.");
}

void loadStateNVS() {
  preferences.begin("auralert", true);
  String savedId = preferences.getString("activeId", "");
  String savedName = preferences.getString("activeName", "");
  preferences.end();
  
  if (savedId != "") {
      Serial.println("[STATE] Recovered active reminder from NVS: " + savedId);
      currentReminder.id = savedId;
      currentReminder.name = savedName;
      currentReminder.scheduledTime = "unknown (recovered)";
      currentReminder.valid = true;
      
      currentState = STATE_ALERT_ACTIVE;
      
      // Restart the 5-minute window from the time of boot
      reminderStartTime = millis(); 
      lastRepeatTime = millis() - REPEAT_INTERVAL_MS; // Trigger audio immediately
      lastHeartbeatTime = millis() - 5000; // Trigger first heartbeat immediately
  } else {
      Serial.println("[STATE] No active reminder found in NVS on boot.");
  }
}

void clearActiveState() {
  currentReminder = {"", "", "", false};
  currentState = STATE_IDLE;
  clearStateNVS();
  lastPollTime = millis(); // Reset poll timer so we don't spam instantly after a cycle
  Serial.println("[STATE] Local state cleared. Returned to IDLE polling mode.");
}

// ==============================================================================
// AUDIO ARCHITECTURE
// ==============================================================================
void playAlertAudio() {
  Serial.println("[AUDIO] Playing alert beep pattern...");
  // Placeholder DAC output. Replace with actual voice TTS logic when required.
  for (int beep = 0; beep < 3; beep++) {
    unsigned long beepStart = millis();
    while (millis() - beepStart < 150) {
      dacWrite(DAC_PIN_1, 255);
      dacWrite(DAC_PIN_2, 255);
      delayMicroseconds(500);
      dacWrite(DAC_PIN_1, 0);
      dacWrite(DAC_PIN_2, 0);
      delayMicroseconds(500);
    }
    dacWrite(DAC_PIN_1, 0);
    dacWrite(DAC_PIN_2, 0);
    delay(100);
  }
  Serial.println("[AUDIO] Beep pattern complete.");
}

// ==============================================================================
// TIME MANAGEMENT
// ==============================================================================
bool isTimeValid() {
  return time(nullptr) > 1000000000;
}

bool syncTimeNTP() {
  Serial.println("[TIME] Syncing time via NTP (UTC)...");
  configTime(0, 0, "pool.ntp.org");
  unsigned long startWait = millis();
  while (!isTimeValid()) {
    if (millis() - startWait > 10000) { 
      Serial.println("\n[ERROR] [TIME] FAILED to sync time.");
      return false;
    }
    delay(500);
    Serial.print(".");
  }
  Serial.println("\n[TIME] Synced! Current UTC time: " + formatISO8601(time(nullptr)));
  return true;
}

void maintainTime() {
  if (!isTimeValid()) {
    Serial.println("[ERROR] [TIME] Time lost or invalid. Resyncing...");
    syncTimeNTP();
  }
}

String formatISO8601(time_t t) {
  struct tm timeinfo;
  gmtime_r(&t, &timeinfo);
  char buf[25];
  strftime(buf, sizeof(buf), "%Y-%m-%dT%H:%M:%SZ", &timeinfo);
  return String(buf);
}

// ==============================================================================
// WIFI & WATCHDOG RECOVERY
// ==============================================================================
void maintainWiFiNonBlocking() {
  if (WiFi.status() == WL_CONNECTED) {
    if (consecutiveWiFiFailures > 0) {
      Serial.println("[WIFI] Reconnected! IP: " + WiFi.localIP().toString());
      consecutiveWiFiFailures = 0;
      wifiBackoffTime = 2000;
      if (!isTimeValid()) syncTimeNTP();
    }
    return;
  }
  
  if (millis() - lastWiFiAttemptTime > wifiBackoffTime) {
    Serial.printf("[WIFI] Connection lost. Reconnecting... (Attempt %d)\n", consecutiveWiFiFailures + 1);
    WiFi.reconnect();
    
    consecutiveWiFiFailures++;
    wifiBackoffTime = min(wifiBackoffTime * 2, 60000UL); // Exponential backoff up to 60s
    lastWiFiAttemptTime = millis();
    checkWatchdogs();
  }
}

void checkWatchdogs() {
  if (consecutiveHttpFailures >= MAX_HTTP_FAILURES) {
    Serial.println("[ERROR] Watchdog triggered: Max HTTP failures reached. Restarting ESP32...");
    delay(1000);
    ESP.restart();
  }
  if (consecutiveWiFiFailures >= MAX_WIFI_FAILURES) {
    Serial.println("[ERROR] Watchdog triggered: Max WiFi failures reached. Restarting ESP32...");
    delay(1000);
    ESP.restart();
  }
}

// ==============================================================================
// HTTP & SUPABASE LOGIC
// ==============================================================================
HttpResponse sendHttpRequest(const char* method, String endpoint, String body, bool returnRepresentation) {
  HttpResponse result = {-1, ""};
  
  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("[ERROR] [WIFI] HTTP request attempted without WiFi connection.");
    return result;
  }

  WiFiClientSecure client;
  client.setInsecure();
  
  HTTPClient http;
  String url = String(SUPABASE_URL) + endpoint;
  
  if (http.begin(client, url)) {
    http.setTimeout(10000);
    http.addHeader("apikey", SUPABASE_KEY);
    http.addHeader("Authorization", "Bearer " + String(SUPABASE_KEY));
    
    int code = -1;
    if (strcmp(method, "GET") == 0) {
      code = http.GET();
    } else if (strcmp(method, "PATCH") == 0) {
      http.addHeader("Content-Type", "application/json");
      if (returnRepresentation) {
        http.addHeader("Prefer", "return=representation");
      } else {
        http.addHeader("Prefer", "return=minimal");
      }
      code = http.PATCH(body);
    }

    result.code = code;
    if (code > 0) {
      if (code >= 200 && code < 300) {
         result.payload = http.getString();
         consecutiveHttpFailures = 0;
      } else {
         Serial.printf("[ERROR] [SUPABASE] HTTP %s failed, code: %d, error: %s, endpoint: %s\n", 
                       method, code, http.errorToString(code).c_str(), endpoint.c_str());
         consecutiveHttpFailures++;
      }
    } else {
      Serial.printf("[ERROR] [SUPABASE] HTTP %s failed, error: %s, endpoint: %s\n", 
                    method, http.errorToString(code).c_str(), endpoint.c_str());
      consecutiveHttpFailures++;
    }
    
    http.end();
  } else {
    Serial.println("[ERROR] [SUPABASE] Unable to initialize HTTP connection.");
    consecutiveHttpFailures++;
  }
  
  client.stop(); // Prevent TLS socket leakage
  return result;
}

// ==============================================================================
// WORKFLOW OPERATIONS
// ==============================================================================
bool fetchNextPendingReminder(ActiveReminder &outReminder) {
  if (!isTimeValid()) return false;
  
  String nowStr = formatISO8601(time(nullptr));

  // Query specifically for reminders currently pending and due
  String url = "/rest/v1/reminders?select=id,name,scheduled_time"
               "&is_completed=eq.false"
               "&hardware_status=eq.pending"
               "&scheduled_time=lte." + nowStr +
               "&order=scheduled_time.asc"
               "&limit=1";

  HttpResponse response = sendHttpRequest("GET", url, "", false);
  
  if (response.code >= 200 && response.code < 300) {
    JsonDocument doc;
    DeserializationError err = deserializeJson(doc, response.payload);
    
    if (err) {
      Serial.println("[ERROR] [POLL] JSON parse error: " + String(err.c_str()));
    } else if (doc.is<JsonArray>() && doc.size() > 0) {
      JsonObject r = doc[0];
      outReminder.id = r["id"].as<String>();
      outReminder.name = r["name"].as<String>();
      outReminder.scheduledTime = r["scheduled_time"].as<String>();
      outReminder.valid = true;
      
      Serial.printf("[POLL] Found due reminder -> ID: %s | Name: %s | Scheduled: %s\n", 
                    outReminder.id.c_str(), outReminder.name.c_str(), outReminder.scheduledTime.c_str());
      return true;
    } else {
      Serial.println("[POLL] No due reminders found.");
    }
  }
  return false;
}

bool claimReminderAsActive(const String &id) {
  // Use eq.pending in the PATCH endpoint to ensure atomic claim. 
  // If another device (or process) changed it, this PATCH updates 0 rows.
  String url = "/rest/v1/reminders?id=eq." + id + "&hardware_status=eq.pending";
  String body = "{\"hardware_status\":\"active\"}";
  
  // returnRepresentation = true forces Supabase to return the modified row
  HttpResponse response = sendHttpRequest("PATCH", url, body, true);
  
  if (response.code >= 200 && response.code < 300) {
    JsonDocument doc;
    DeserializationError err = deserializeJson(doc, response.payload);
    // If the array size is > 0, it means the row matched 'eq.pending' and was successfully updated.
    if (!err && doc.is<JsonArray>() && doc.size() > 0) {
      return true; 
    }
  }
  return false;
}

bool markReminderCompleted(const String &id) {
  Serial.println("[SUPABASE] Marking reminder completed: " + id);
  String nowStr = formatISO8601(time(nullptr));
  String body = "{\"is_completed\":true,\"hardware_status\":\"completed\",\"completed_at\":\"" + nowStr + "\"}";
  
  HttpResponse response = sendHttpRequest("PATCH", "/rest/v1/reminders?id=eq." + id, body, false);
  return (response.code >= 200 && response.code < 300);
}

bool markReminderMissed(const String &id) {
  Serial.println("[SUPABASE] Marking reminder missed: " + id);
  String body = "{\"hardware_status\":\"missed\"}";
  
  HttpResponse response = sendHttpRequest("PATCH", "/rest/v1/reminders?id=eq." + id, body, false);
  return (response.code >= 200 && response.code < 300);
}

// ==============================================================================
// HARDWARE HANDLERS
// ==============================================================================
bool checkButtonPress() {
  bool isPressed = (digitalRead(BUTTON_PIN) == LOW);
  unsigned long currentMillis = millis();
  bool triggered = false;

  if (isPressed && !buttonWasPressed && (currentMillis - lastButtonChangeTime > BUTTON_DEBOUNCE_MS)) {
    lastButtonChangeTime = currentMillis;
    buttonWasPressed = true;
    triggered = true; 
  } else if (!isPressed && buttonWasPressed && (currentMillis - lastButtonChangeTime > BUTTON_DEBOUNCE_MS)) {
    lastButtonChangeTime = currentMillis;
    buttonWasPressed = false;
  }
  
  return triggered;
}

// ==============================================================================
// MAIN SETUP & LOOP
// ==============================================================================
void setup() {
  Serial.begin(115200);
  delay(1000);
  Serial.println("");
  Serial.println("===== AURALERT HARDWARE PRODUCTION FIRMWARE =====");

  pinMode(BUTTON_PIN, INPUT_PULLUP);
  Serial.println("[GPIO] Button configured on GPIO" + String(BUTTON_PIN));

  Serial.println("[AUDIO] Playing startup test audio (confirms speaker wiring)...");
  playAlertAudio();

  Serial.println("[WIFI] Connecting to " + String(WIFI_SSID) + "...");
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  int wifiAttempts = 0;
  while (WiFi.status() != WL_CONNECTED && wifiAttempts < 40) {
    delay(500);
    Serial.print(".");
    wifiAttempts++;
  }
  Serial.println("");
  
  if (WiFi.status() == WL_CONNECTED) {
    Serial.println("[WIFI] Connected! IP address: " + WiFi.localIP().toString());
  } else {
    Serial.println("[ERROR] [WIFI] FAILED to connect initially. Will use background recovery.");
    consecutiveWiFiFailures++; 
  }

  syncTimeNTP();
  
  // Check if we crashed/rebooted during an active reminder
  loadStateNVS(); 

  // Force immediate initial poll if idle
  if (currentState == STATE_IDLE) {
    lastPollTime = millis() - POLL_INTERVAL_MS; 
  }

  Serial.println("[SETUP] Setup complete. Entering main loop.");
  Serial.println("======================================================");
}

void loop() {
  maintainWiFiNonBlocking();
  maintainTime();

  unsigned long currentMillis = millis();
  bool buttonPressedNow = checkButtonPress();

  // ---------------------------------------------------------
  // STATE: IDLE POLLING
  // ---------------------------------------------------------
  if (currentState == STATE_IDLE) {
    if (currentMillis - lastPollTime >= POLL_INTERVAL_MS) {
      lastPollTime = currentMillis;
      
      Serial.printf("[POLL] Idle polling... Time: %s | WiFi: %s\n", 
                    formatISO8601(time(nullptr)).c_str(), 
                    (WiFi.status() == WL_CONNECTED ? "Connected" : "Disconnected"));
                    
      ActiveReminder foundReminder;
      if (fetchNextPendingReminder(foundReminder)) {
        
        Serial.printf("[CLAIM] Attempting to claim reminder ID: %s...\n", foundReminder.id.c_str());
        
        if (claimReminderAsActive(foundReminder.id)) {
          Serial.println("[CLAIM] Claim SUCCESS!");
          
          currentReminder = foundReminder;
          currentState = STATE_ALERT_ACTIVE;
          
          reminderStartTime = millis();
          lastRepeatTime = millis() - REPEAT_INTERVAL_MS; // Trigger audio immediately
          lastHeartbeatTime = millis() - 5000;            // Trigger heartbeat immediately
          
          saveStateNVS(); 
          Serial.println("[STATE] Transitioned to ALERT_ACTIVE mode.");
        } else {
          Serial.println("[CLAIM] Claim FAILED (or reminder no longer pending). Staying in IDLE mode.");
        }
      }
    }
    
    if (buttonPressedNow) {
      Serial.println("[BUTTON] Button pressed but no reminder is active right now. Ignored.");
    }
  } 
  
  // ---------------------------------------------------------
  // STATE: ALERT ACTIVE
  // ---------------------------------------------------------
  else if (currentState == STATE_ALERT_ACTIVE) {
    
    // 1. Audio handling
    if (currentMillis - lastRepeatTime >= REPEAT_INTERVAL_MS) {
      lastRepeatTime = currentMillis;
      playAlertAudio();
    }
    
    // 2. Heartbeat logging
    if (currentMillis - lastHeartbeatTime >= 5000) {
      lastHeartbeatTime = currentMillis;
      long elapsed = (currentMillis - reminderStartTime) / 1000;
      long remaining = (TIMEOUT_MS - (currentMillis - reminderStartTime)) / 1000;
      if (remaining < 0) remaining = 0;
      
      Serial.printf("[STATE] Active reminder: %s | name: %s | elapsed: %lds | remaining: %lds\n",
                    currentReminder.id.c_str(), currentReminder.name.c_str(), elapsed, remaining);
    }
    
    // 3. Timeout handling
    if (currentMillis - reminderStartTime >= TIMEOUT_MS) {
      Serial.printf("[TIME] [TIMEOUT] Timeout! ID: %s | Name: %s\n", 
                    currentReminder.id.c_str(), currentReminder.name.c_str());
      
      bool success = markReminderMissed(currentReminder.id);
      Serial.printf("[STATE] Mark missed outcome: %s\n", success ? "SUCCESS" : "FAILED (local state will still clear)");
      
      // Rule 1: Always clear local state and return to idle, even if HTTP PATCH failed
      clearActiveState();
    }
    
    // 4. Button completion handling
    else if (buttonPressedNow) {
      Serial.printf("[BUTTON] Pressed! Completing ID: %s | Name: %s\n", 
                    currentReminder.id.c_str(), currentReminder.name.c_str());
                    
      bool success = markReminderCompleted(currentReminder.id);
      Serial.printf("[STATE] Mark completed outcome: %s\n", success ? "SUCCESS" : "FAILED (local state will still clear)");
      
      // Rule 1: Always clear local state and return to idle, even if HTTP PATCH failed
      clearActiveState();
    }
  }

  // Handle watchdog tracking for background recovery
  checkWatchdogs();
  delay(50); // Keep loop iteration cooperative
}
