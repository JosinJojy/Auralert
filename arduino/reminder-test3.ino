/*
 * auralert_test.ino
 * Continuous upcoming-reminder monitor. 
 * Connects to WiFi, syncs UTC time, and polls a Supabase 'reminders' table.
 * * Flow:
 * 1. POLLING: Checks Supabase every 15s for the next upcoming reminder today.
 * 2. WAITING_FOR_REMINDER_TIME: Pauses polling, waits for the scheduled UTC time.
 * 3. ALERT_ACTIVE: Reaches scheduled time. Plays a beep every 30s. Monitors button.
 * - Button pressed in 3 mins -> PATCH "clicked", is_completed=true.
 * - Timeout after 3 mins -> PATCH "missed", is_completed=false.
 * - Returns to POLLING.
 */

#include <WiFi.h>
#include <HTTPClient.h>
#include <WiFiClientSecure.h>
#include <time.h>
#include <ArduinoJson.h> // Ensure ArduinoJson v7 is installed

// ==========================================
// USER-EDITABLE CREDENTIALS
// ==========================================
const char* WIFI_SSID     = "realme P3 5G 484E";
const char* WIFI_PASSWORD = "jygm2557";
const char* SUPABASE_URL  = "https://hoykjlfblyqltubgmwad.supabase.co";
const char* SUPABASE_KEY  = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImhveWtqbGZibHlxbHR1Ymdtd2FkIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzk1NzgxNzgsImV4cCI6MjA5NTE1NDE3OH0.BQW80K8UvB9kWUAh6yjez05stUoWeJcU3y5p3qPddXc";

// ==========================================
// PINS & CONSTANTS
// ==========================================
const int DAC_PIN_1 = 25;
const int DAC_PIN_2 = 26;
const int BUTTON_PIN = 18;

const unsigned long POLL_INTERVAL_MS = 15000;         // 15 seconds
const unsigned long ALERT_REPEAT_INTERVAL_MS = 10000; // 10 seconds
const unsigned long ALERT_TIMEOUT_MS = 60000;        // 1 minutes
const unsigned long BUTTON_DEBOUNCE_MS = 300;         // 300 ms

// ==========================================
// APP STATE MACHINE
// ==========================================
enum AppState {
  POLLING,
  WAITING_FOR_REMINDER_TIME,
  ALERT_ACTIVE
};

AppState currentState = POLLING;

// ==========================================
// TRACKED REMINDER DATA
// ==========================================
String activeReminderId = "";
String activeReminderName = "";
String activeReminderIsoTime = "";
time_t activeReminderEpoch = 0;

// ==========================================
// TIMING GLOBALS
// ==========================================
unsigned long lastPollTime = 0;
unsigned long alertStartTime = 0;
unsigned long lastBeepTime = 0;
unsigned long lastButtonPressTime = 0;

// ==========================================
// FUNCTION DECLARATIONS
// ==========================================
void connectWiFi();
void syncTime();
String formatISO8601(time_t t);
time_t parseISO8601ToEpoch(const String& isoTime);
void playBeepPattern();
void checkForUpcomingReminderToday();
bool performPatchWithRetry(String url, String payload);
void markClicked(String reminderId);
void markMissed(String reminderId);
void clearTrackedReminder();

// ==========================================
// SETUP
// ==========================================
void setup() {
  Serial.begin(115200);
  while (!Serial) { delay(10); }

  Serial.println("\n[BOOT] Starting auralert_test firmware...");

  // Configure Button
  pinMode(BUTTON_PIN, INPUT_PULLUP);
  Serial.println("[GPIO] Button pin configured as INPUT_PULLUP");

  // Play startup beep test
  Serial.println("[BOOT] Playing startup beep test...");
  playBeepPattern();

  // Enforce UTC timezone for internal mktime calculations
  setenv("TZ", "UTC0", 1);
  tzset();

  connectWiFi();
  syncTime();

  // Force first poll immediately
  lastPollTime = millis() - POLL_INTERVAL_MS;
  currentState = POLLING;

  Serial.println("[BOOT] Setup complete.");
  Serial.println("=============================================");
}

// ==========================================
// MAIN LOOP
// ==========================================
void loop() {
  // 1. Maintain WiFi connection
  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("[WIFI] Connection lost. Reconnecting...");
    connectWiFi();
  }

  // 2. State Machine Handling
  switch (currentState) {

    case POLLING:
      if (millis() - lastPollTime >= POLL_INTERVAL_MS) {
        lastPollTime = millis();
        checkForUpcomingReminderToday();
      }
      break;

    case WAITING_FOR_REMINDER_TIME:
      // Compare current UTC time against stored future epoch
      if (time(nullptr) >= activeReminderEpoch) {
        Serial.println("\n[STATE] Scheduled time reached! Transitioning to ALERT_ACTIVE.");
        Serial.println("[REMINDER] Reminder is now DUE: " + activeReminderName);
        
        currentState = ALERT_ACTIVE;
        alertStartTime = millis();
        
        // Force the first beep to happen immediately
        lastBeepTime = millis() - ALERT_REPEAT_INTERVAL_MS;
      }
      break;

    case ALERT_ACTIVE:
      // Repeat Beep Pattern
      if (millis() - lastBeepTime >= ALERT_REPEAT_INTERVAL_MS) {
        lastBeepTime = millis();
        playBeepPattern();
      }

      // Check Button (LOW = pressed)
      if (digitalRead(BUTTON_PIN) == LOW) {
        if (millis() - lastButtonPressTime > BUTTON_DEBOUNCE_MS) {
          lastButtonPressTime = millis();
          Serial.println("\n[BUTTON] Press detected during active alert!");
          
          markClicked(activeReminderId);
          clearTrackedReminder();
          
          Serial.println("[STATE] Returning to POLLING.");
          currentState = POLLING;
          lastPollTime = millis(); // Reset poll timer
        }
      }

      // Check Timeout
      if (millis() - alertStartTime >= ALERT_TIMEOUT_MS) {
        Serial.println("\n[TIMEOUT] 3-minute alert window expired without a button press.");
        
        markMissed(activeReminderId);
        clearTrackedReminder();
        
        Serial.println("[STATE] Returning to POLLING.");
        currentState = POLLING;
        lastPollTime = millis(); // Reset poll timer
      }
      break;
  }

  // 3. Independent Button Tracking (Ignore if not in ALERT_ACTIVE)
  if (currentState != ALERT_ACTIVE) {
    if (digitalRead(BUTTON_PIN) == LOW) {
      if (millis() - lastButtonPressTime > BUTTON_DEBOUNCE_MS) {
        lastButtonPressTime = millis();
        Serial.println("[BUTTON] Press detected outside of alert window. Ignored.");
      }
    }
  }

  // Yield to system
  delay(10);
}

// ==========================================
// WIFI & TIME
// ==========================================
void connectWiFi() {
  Serial.print("[WIFI] Connecting to ");
  Serial.println(WIFI_SSID);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  
  unsigned long startAttempt = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - startAttempt < 15000) {
    delay(500);
    Serial.print(".");
  }
  
  if (WiFi.status() == WL_CONNECTED) {
    Serial.println("\n[WIFI] Connected successfully.");
    Serial.print("[WIFI] IP Address: ");
    Serial.println(WiFi.localIP());
  } else {
    Serial.println("\n[WIFI] Failed to connect.");
  }
}

void syncTime() {
  Serial.println("[TIME] Syncing UTC time via NTP...");
  configTime(0, 0, "pool.ntp.org", "time.nist.gov");
  
  time_t now = time(nullptr);
  unsigned long start = millis();
  
  // Wait until time is synced (epoch > 1,000,000,000)
  while (now < 1000000000 && millis() - start < 20000) {
    delay(500);
    Serial.print(".");
    now = time(nullptr);
  }
  
  if (now > 1000000000) {
    Serial.println("\n[TIME] Sync success.");
    Serial.print("[TIME] Current UTC: ");
    Serial.println(formatISO8601(now));
  } else {
    Serial.println("\n[TIME] Sync failed.");
  }
}

// ==========================================
// TIME HELPERS
// ==========================================
String formatISO8601(time_t t) {
  struct tm timeinfo;
  gmtime_r(&t, &timeinfo);
  char buf[25];
  strftime(buf, sizeof(buf), "%Y-%m-%dT%H:%M:%SZ", &timeinfo);
  return String(buf);
}

time_t parseISO8601ToEpoch(const String& isoTime) {
  struct tm t = {0};
  int year, month, day, hour, minute, second;
  
  // Robust parser: Only looks at the YYYY-MM-DDTHH:MM:SS part and ignores .000Z or +00:00 suffixes
  if (sscanf(isoTime.c_str(), "%d-%d-%dT%d:%d:%d", &year, &month, &day, &hour, &minute, &second) >= 6) {
    t.tm_year = year - 1900;
    t.tm_mon = month - 1;
    t.tm_mday = day;
    t.tm_hour = hour;
    t.tm_min = minute;
    t.tm_sec = second;
    t.tm_isdst = 0;
    
    // Environment is configured with TZ=UTC0 in setup()
    return mktime(&t); 
  }
  
  Serial.println("[TIME] ERROR: Failed to parse ISO string: " + isoTime);
  return 0;
}

// ==========================================
// AUDIO
// ==========================================
void playBeepPattern() {
  Serial.println("[AUDIO] Playing alert beep pattern...");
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

// ==========================================
// STATE MANAGEMENT & SUPABASE HELPERS
// ==========================================
void clearTrackedReminder() {
  activeReminderId = "";
  activeReminderName = "";
  activeReminderIsoTime = "";
  activeReminderEpoch = 0;
  alertStartTime = 0;
  lastBeepTime = 0;
  Serial.println("[STATE] Cleared active reminder state.");
}

void checkForUpcomingReminderToday() {
  Serial.println("\n[POLL] Checking Supabase for the next upcoming reminder today...");

  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("[WIFI] Offline. Skipping poll.");
    return;
  }

  // Calculate <now> and <end_of_today> UTC bounds
  time_t nowEpoch = time(nullptr);
  String nowIso = formatISO8601(nowEpoch);

  struct tm timeinfo;
  gmtime_r(&nowEpoch, &timeinfo);
  timeinfo.tm_hour = 23;
  timeinfo.tm_min = 59;
  timeinfo.tm_sec = 59;
  time_t endOfTodayEpoch = mktime(&timeinfo);
  String endIso = formatISO8601(endOfTodayEpoch);

  Serial.println("[POLL] Window: " + nowIso + " to " + endIso);

  // Build REST query
  String url = String(SUPABASE_URL) + 
               "/rest/v1/reminders" +
               "?select=id,name,scheduled_time" +
               "&is_completed=eq.false" +
               "&scheduled_time=gte." + nowIso +
               "&scheduled_time=lte." + endIso +
               "&order=scheduled_time.asc" +
               "&limit=1";

  WiFiClientSecure client;
  client.setInsecure(); // Required for HTTPS without cert validation
  HTTPClient http;
  
  http.begin(client, url);
  http.addHeader("apikey", SUPABASE_KEY);
  http.addHeader("Authorization", String("Bearer ") + SUPABASE_KEY);

  int httpCode = http.GET();
  if (httpCode > 0) {
    if (httpCode == HTTP_CODE_OK) {
      String payload = http.getString();
      
      JsonDocument doc; 
      DeserializationError error = deserializeJson(doc, payload);

      if (!error) {
        if (doc.size() > 0) {
          activeReminderId = doc[0]["id"].as<String>();
          activeReminderName = doc[0]["name"].as<String>();
          activeReminderIsoTime = doc[0]["scheduled_time"].as<String>();
          activeReminderEpoch = parseISO8601ToEpoch(activeReminderIsoTime);

          Serial.println("[SUPABASE] Found upcoming reminder:");
          Serial.println("  ID:   " + activeReminderId);
          Serial.println("  Name: " + activeReminderName);
          Serial.println("  Time: " + activeReminderIsoTime);

          Serial.println("[STATE] Transitioning to WAITING_FOR_REMINDER_TIME. Polling paused.");
          currentState = WAITING_FOR_REMINDER_TIME;
        } else {
          Serial.println("[SUPABASE] No upcoming reminders found for today. Remaining in POLLING.");
        }
      } else {
        Serial.print("[SUPABASE] JSON Parsing failed: ");
        Serial.println(error.c_str());
      }
    } else {
      Serial.print("[SUPABASE] GET Request failed, HTTP Code: ");
      Serial.println(httpCode);
    }
  } else {
    Serial.print("[SUPABASE] GET Request connection error: ");
    Serial.println(http.errorToString(httpCode).c_str());
    
    // Zombie connection fix for polling
    Serial.println("[WIFI] Forcing disconnect to clear zombie connection...");
    WiFi.disconnect();
  }

  http.end();
  client.stop(); // Explicitly clear SSL context
}

// Helper to reliably push data to Supabase even if the connection dropped during sleep
bool performPatchWithRetry(String url, String payload) {
  // Try up to 2 times to ensure we don't drop the database update on a zombie connection
  for (int attempt = 1; attempt <= 2; attempt++) {
    if (WiFi.status() != WL_CONNECTED) {
      Serial.println("[WIFI] Reconnecting before PATCH...");
      connectWiFi();
    }
    
    WiFiClientSecure client;
    client.setInsecure();
    client.setTimeout(5000);
    
    HTTPClient http;
    http.begin(client, url);
    http.addHeader("apikey", SUPABASE_KEY);
    http.addHeader("Authorization", String("Bearer ") + SUPABASE_KEY);
    http.addHeader("Content-Type", "application/json");
    http.addHeader("Prefer", "return=minimal");

    int httpCode = http.PATCH(payload);
    String errorMsg = http.errorToString(httpCode);
    
    http.end();
    client.stop();

    if (httpCode >= 200 && httpCode < 300) {
      Serial.print("[SUPABASE] PATCH success! HTTP Code: ");
      Serial.println(httpCode);
      return true;
    } else {
      Serial.print("[SUPABASE] PATCH failed on attempt ");
      Serial.print(attempt);
      Serial.print(", Code: ");
      Serial.println(httpCode > 0 ? String(httpCode) : errorMsg);
      
      if (attempt == 1) {
        Serial.println("[WIFI] Forcing disconnect to clear potential zombie connection before retry...");
        WiFi.disconnect();
        delay(1000); // Give the radio a second to settle
      }
    }
  }
  return false;
}

void markClicked(String reminderId) {
  Serial.println("[SUPABASE] Marking reminder as clicked...");
  String url = String(SUPABASE_URL) + "/rest/v1/reminders?id=eq." + reminderId;
  
  JsonDocument doc;
  doc["is_completed"] = true;
  doc["hardware_status"] = "clicked";
  doc["completed_at"] = formatISO8601(time(nullptr));
  
  String payload;
  serializeJson(doc, payload);

  if (performPatchWithRetry(url, payload)) {
    Serial.println("[SUPABASE] Status updated to 'clicked'.");
  } else {
    Serial.println("[SUPABASE] CRITICAL ERROR: Could not update 'clicked' status.");
  }
}

void markMissed(String reminderId) {
  Serial.println("[SUPABASE] Marking reminder as missed...");
  String url = String(SUPABASE_URL) + "/rest/v1/reminders?id=eq." + reminderId;
  
  JsonDocument doc;
  doc["is_completed"] = false;
  doc["hardware_status"] = "missed";
  
  String payload;
  serializeJson(doc, payload);

  if (performPatchWithRetry(url, payload)) {
    Serial.println("[SUPABASE] Status updated to 'missed'.");
  } else {
    Serial.println("[SUPABASE] CRITICAL ERROR: Could not update 'missed' status.");
  }
}