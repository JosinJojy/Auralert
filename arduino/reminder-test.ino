#include <WiFi.h>
#include <HTTPClient.h>
#include <WiFiClientSecure.h>
#include <time.h>
#include <ArduinoJson.h>

// Supabase credentials are found in Supabase dashboard -> Settings -> API (use the "anon" public key)
const char* WIFI_SSID     = "YOUR_WIFI_SSID";
const char* WIFI_PASSWORD = "YOUR_WIFI_PASSWORD";
const char* SUPABASE_URL  = "YOUR_SUPABASE_PROJECT_URL";
const char* SUPABASE_KEY  = "YOUR_SUPABASE_ANON_KEY";

const int DAC_PIN_1 = 25;
const int DAC_PIN_2 = 26;
const int BUTTON_PIN = 18;
const unsigned long POLL_INTERVAL_MS = 15000;
const unsigned long REPEAT_INTERVAL_MS = 30000;
const unsigned long TIMEOUT_MS = 300000;
const unsigned long BUTTON_DEBOUNCE_MS = 300;

String activeReminderId = "";
String activeReminderName = "";
bool reminderActive = false;
unsigned long reminderStartTime = 0;
unsigned long lastRepeatTime = 0;
unsigned long lastPollTime = 0;
bool buttonWasPressed = false;
unsigned long lastButtonChangeTime = 0;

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

String formatISO8601(time_t t) {
  struct tm timeinfo;
  gmtime_r(&t, &timeinfo);
  char buf[25];
  strftime(buf, sizeof(buf), "%Y-%m-%dT%H:%M:%SZ", &timeinfo);
  return String(buf);
}

void checkForDueReminders() {
  Serial.println("[POLL] Checking Supabase for due reminders...");
  time_t now = time(nullptr);
  time_t windowStart = now - (now % 60);
  time_t windowEnd = windowStart + 59;
  String startStr = formatISO8601(windowStart);
  String endStr = formatISO8601(windowEnd);

  String url = String(SUPABASE_URL) +
    "/rest/v1/reminders?select=id,name,scheduled_time" +
    "&is_completed=eq.false" +
    "&scheduled_time=gte." + startStr +
    "&scheduled_time=lte." + endStr +
    "&limit=1";

  WiFiClientSecure client;
  client.setInsecure();
  HTTPClient http;
  http.begin(client, url);
  http.setTimeout(10000);
  http.addHeader("apikey", SUPABASE_KEY);
  http.addHeader("Authorization", "Bearer " + String(SUPABASE_KEY));

  int httpCode = http.GET();
  Serial.println("[POLL] HTTP response code: " + String(httpCode));

  if (httpCode == 200) {
    String payload = http.getString();
    JsonDocument doc;
    DeserializationError err = deserializeJson(doc, payload);
    if (err) {
      Serial.println("[POLL] JSON parse error: " + String(err.c_str()));
    } else if (doc.is<JsonArray>() && doc.size() > 0) {
      JsonObject r = doc[0];
      activeReminderId = r["id"].as<String>();
      activeReminderName = r["name"].as<String>();
      Serial.println("[POLL] FOUND reminder due now -> id: " + activeReminderId + " name: " + activeReminderName);
      reminderActive = true;
      reminderStartTime = millis();
      lastRepeatTime = millis() - REPEAT_INTERVAL_MS;
      Serial.println("[STATE] Reminder is now ACTIVE. Waiting for button press.");
    } else {
      Serial.println("[POLL] No reminders due right now.");
    }
  } else {
    Serial.println("[POLL] Request failed. Check WiFi, Supabase URL, and API key.");
  }
  http.end();
}

void markCompleted(String reminderId) {
  Serial.println("[SUPABASE] Marking reminder completed: " + reminderId);
  WiFiClientSecure client;
  client.setInsecure();
  HTTPClient http;
  String url = String(SUPABASE_URL) + "/rest/v1/reminders?id=eq." + reminderId;
  http.begin(client, url);
  http.setTimeout(10000);
  http.addHeader("apikey", SUPABASE_KEY);
  http.addHeader("Authorization", "Bearer " + String(SUPABASE_KEY));
  http.addHeader("Content-Type", "application/json");
  http.addHeader("Prefer", "return=minimal");
  String nowStr = formatISO8601(time(nullptr));
  String body = "{\"is_completed\":true,\"hardware_status\":\"completed\",\"completed_at\":\"" + nowStr + "\"}";
  int code = http.PATCH(body);
  Serial.println("[SUPABASE] PATCH response code: " + String(code));
  http.end();
}

void markMissed(String reminderId) {
  Serial.println("[SUPABASE] Marking reminder missed: " + reminderId);
  WiFiClientSecure client;
  client.setInsecure();
  HTTPClient http;
  String url = String(SUPABASE_URL) + "/rest/v1/reminders?id=eq." + reminderId;
  http.begin(client, url);
  http.setTimeout(10000);
  http.addHeader("apikey", SUPABASE_KEY);
  http.addHeader("Authorization", "Bearer " + String(SUPABASE_KEY));
  http.addHeader("Content-Type", "application/json");
  http.addHeader("Prefer", "return=minimal");
  String body = "{\"hardware_status\":\"missed\"}";
  int code = http.PATCH(body);
  Serial.println("[SUPABASE] PATCH response code: " + String(code));
  http.end();
}

void setup() {
  Serial.begin(115200);
  delay(1000);
  Serial.println("");
  Serial.println("===== AURALERT HARDWARE TEST FIRMWARE - STAGE 1 =====");

  pinMode(BUTTON_PIN, INPUT_PULLUP);
  Serial.println("[GPIO] Button configured on GPIO" + String(BUTTON_PIN));

  Serial.println("[AUDIO] Playing startup test beep (confirms speaker wiring before anything else)...");
  playBeepPattern();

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
    Serial.println("[WIFI] FAILED to connect after 20 seconds. Check SSID and password.");
    Serial.println("[WIFI] Device will keep retrying in the main loop.");
  }

  Serial.println("[TIME] Syncing time via NTP (UTC)...");
  configTime(0, 0, "pool.ntp.org");
  int timeAttempts = 0;
  while (time(nullptr) < 1000000000 && timeAttempts < 20) {
    delay(500);
    Serial.print(".");
    timeAttempts++;
  }
  Serial.println("");
  if (time(nullptr) > 1000000000) {
    Serial.println("[TIME] Synced! Current UTC time: " + formatISO8601(time(nullptr)));
  } else {
    Serial.println("[TIME] FAILED to sync time. Reminder detection will not work correctly.");
  }

  lastPollTime = millis() - POLL_INTERVAL_MS;
  Serial.println("[SETUP] Setup complete. Entering main loop.");
  Serial.println("======================================================");
}

void loop() {
  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("[WIFI] Connection lost. Reconnecting...");
    WiFi.reconnect();
    delay(2000);
    return;
  }

  unsigned long currentMillis = millis();

  if (!reminderActive && (currentMillis - lastPollTime >= POLL_INTERVAL_MS)) {
    lastPollTime = currentMillis;
    checkForDueReminders();
  }

  if (reminderActive) {
    if (currentMillis - lastRepeatTime >= REPEAT_INTERVAL_MS) {
      lastRepeatTime = currentMillis;
      playBeepPattern();
    }
    if (currentMillis - reminderStartTime >= TIMEOUT_MS) {
      Serial.println("[TIMEOUT] 5 minutes elapsed with no button press.");
      markMissed(activeReminderId);
      Serial.println("[STATE] Reminder cycle ended (missed). Returning to idle polling.");
      reminderActive = false;
      activeReminderId = "";
      activeReminderName = "";
    }
  }

  bool buttonPressed = (digitalRead(BUTTON_PIN) == LOW);
  if (buttonPressed && !buttonWasPressed && (currentMillis - lastButtonChangeTime > BUTTON_DEBOUNCE_MS)) {
    lastButtonChangeTime = currentMillis;
    buttonWasPressed = true;
    if (reminderActive) {
      Serial.println("[BUTTON] Button pressed while reminder active!");
      markCompleted(activeReminderId);
      Serial.println("[STATE] Reminder cycle ended (completed). Returning to idle polling.");
      reminderActive = false;
      activeReminderId = "";
      activeReminderName = "";
    } else {
      Serial.println("[BUTTON] Button pressed but no reminder is active right now. Ignored.");
    }
  } else if (!buttonPressed) {
    buttonWasPressed = false;
  }

  delay(50);
}