#include <WiFi.h>
#include <HTTPClient.h>
#include <esp_sleep.h>

const char* WIFI_SSID = "YOUR_WIFI";
const char* WIFI_PASS = "YOUR_PASSWORD";
const char* API_URL   = "https://script.google.com/macros/s/YOUR_DEPLOYMENT_ID/exec";

const int SOIL_PIN      = 34;
const int DRY_THRESHOLD = 1800;
const int WET_THRESHOLD = 2300;

const unsigned long US_PER_SEC    = 1000000ULL;
const unsigned long RETRY_SECONDS =    1200ULL;
const unsigned long DEFAULT_SLEEP =    3600ULL;

RTC_DATA_ATTR bool waitingForWatering = false; // stored across sleep cycles

void enterDeepSleep(uint64_t seconds) {
  WiFi.disconnect(true);
  WiFi.mode(WIFI_OFF);
  esp_sleep_enable_timer_wakeup(seconds * US_PER_SEC);
  esp_deep_sleep_start();
}

uint64_t getNextSleepSeconds(const String& payload) {
  const String key = "\"nextSleepSeconds\"";
  int keyIndex = payload.indexOf(key);
  if (keyIndex < 0) return DEFAULT_SLEEP;

  int colonIndex = payload.indexOf(':', keyIndex + key.length());
  if (colonIndex < 0) return DEFAULT_SLEEP;

  int start = colonIndex + 1;
  while (start < (int)payload.length() && !isDigit(payload[start])) {
    start++;
  }

  int end = start;
  while (end < (int)payload.length() && isDigit(payload[end])) {
    end++;
  }

  if (start >= end) return DEFAULT_SLEEP;

  uint64_t seconds = strtoull(payload.substring(start, end).c_str(), nullptr, 10);
  return (seconds >= 60) ? seconds : DEFAULT_SLEEP;
}

bool connectWiFi(unsigned long timeoutMs = 15000) {
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASS);

  unsigned long start = millis();
  while (WiFi.status() != WL_CONNECTED && (millis() - start) < timeoutMs) {
    delay(250);
  }
  return WiFi.status() == WL_CONNECTED;
}

uint64_t syncWithBackend(const char* action, int moisture) {
  if (!connectWiFi()) {
    return DEFAULT_SLEEP;
  }

  HTTPClient http;
  http.setFollowRedirects(HTTPCODE_STRICT_FOLLOW_REDIRECTS);

  String url = String(API_URL) + "?action=" + action + "&moisture=" + String(moisture);
  http.begin(url);

  int statusCode = http.GET();
  uint64_t nextSleep = DEFAULT_SLEEP;

  if (statusCode == 200) {
    String body = http.getString();
    nextSleep = getNextSleepSeconds(body);
  }

  http.end();
  return nextSleep;
}

void setup() {
  analogReadResolution(12);
  int moisture = analogRead(SOIL_PIN);

  if (waitingForWatering) {
    if (moisture >= WET_THRESHOLD) {
      waitingForWatering = false;
      uint64_t nextSleep = syncWithBackend("log", moisture);
      enterDeepSleep(nextSleep);
    } else {
      enterDeepSleep(RETRY_SECONDS);
    }
  }

  if (moisture < DRY_THRESHOLD) {
    syncWithBackend("dry", moisture);
    waitingForWatering = true;
    enterDeepSleep(RETRY_SECONDS);
  } else {
    uint64_t nextSleep = syncWithBackend("log", moisture);
    enterDeepSleep(nextSleep);
  }
}

void loop() {}