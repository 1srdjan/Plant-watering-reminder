const CONFIG = {
  RECIPIENT_EMAIL: Session.getActiveUser().getEmail(), // or youremail@example.com
  SHEET_LOGS: "Logs",
  SHEET_WATERINGS: "Waterings",
  EMAIL_COOLDOWN_MINUTES: 180,
  DEFAULT_SLEEP_SECONDS: 3600, // 1 h
  MIN_SLEEP_SECONDS: 300,      // 5 min
  MAX_SLEEP_SECONDS: 86400 * 7 // 7 d
};

function doGet(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);

  try {
    const params = (e && e.parameter) ? e.parameter : {};
    const action = String(params.action || "log").toLowerCase();
    const moisture = Number(params.moisture);
    const validMoisture = Number.isFinite(moisture) ? moisture : -1;

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const logsSheet = getOrCreateSheet(ss, CONFIG.SHEET_LOGS, [
      "Timestamp", "Action", "Moisture", "NextSleepSeconds", "Note"
    ]);
    const wateringsSheet = getOrCreateSheet(ss, CONFIG.SHEET_WATERINGS, [
      "Timestamp", "MoistureAtEvent"
    ]);
    
    const now = new Date();
    let note = "OK";
    let emailSent = false;

    if (action === "dry") { // needs watering
      if (shouldSendReminderEmail(logsSheet, now)) {
        sendWateringEmail(validMoisture, now);
        emailSent = true;
        note = "Reminder sent";
      } else {
        note = "Reminder skipped (cooldown)";
      }
      wateringsSheet.appendRow([now, validMoisture]);
    } else if (action === "log") {
      note = "Log sync";
    } else {
      note = "Unknown action: " + action;
    }

    const nextSleepSeconds = computeNextSleepSeconds(wateringsSheet, now);

    logsSheet.appendRow([
      now,
      action,
      validMoisture,
      nextSleepSeconds,
      emailSent ? note + " (email)" : note
    ]);

    return jsonResponse({
      ok: true,
      action: action,
      moisture: validMoisture,
      nextSleepSeconds: nextSleepSeconds,
      emailSent: emailSent
    });
  } catch (err) {
    return jsonResponse({
      ok: false,
      error: String(err),
      nextSleepSeconds: CONFIG.DEFAULT_SLEEP_SECONDS
    });
  } finally {
    lock.releaseLock();
  }
}

function getOrCreateSheet(ss, name, headers) {
  let sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
    sheet.appendRow(headers);
  }
  return sheet;
}

function shouldSendReminderEmail(logsSheet, now) {
  const lastRow = logsSheet.getLastRow();
  if (lastRow < 2) return true;

  const startRow = Math.max(2, lastRow - 29);
  const rows = logsSheet.getRange(startRow, 1, lastRow - startRow + 1, 5).getValues();

  for (let i = rows.length - 1; i >= 0; i--) {
    const note = String(rows[i][4] || "");
    if (note.indexOf("Reminder email sent") !== -1) {
      const lastEmailTime = new Date(rows[i][0]);
      if (!isNaN(lastEmailTime.getTime())) {
        const diffMinutes = (now.getTime() - lastEmailTime.getTime()) / 60000;
        return diffMinutes >= CONFIG.EMAIL_COOLDOWN_MINUTES;
      }
    }
  }
  return true;
}

function sendWateringEmail(moisture, timestamp) {
  const recipient = CONFIG.RECIPIENT_EMAIL;
  if (!recipient) return;

  const subject = "Reminder: plant watering (ESP32)";
  const body =
    "Hi, this is your plant\n" +
    "I need water :(\n\n" +
    "Moisture level: " + moisture + ".\n" +
    "Time of reading: " + timestamp.toLocaleString("sr-RS") + "\n\n";

  MailApp.sendEmail(recipient, subject, body);
}

function computeNextSleepSeconds(wateringsSheet, now) {
  const lastRow = wateringsSheet.getLastRow();
  if (lastRow < 3) {    // not enough data
    return CONFIG.DEFAULT_SLEEP_SECONDS;
  }

  const count = Math.min(5, lastRow - 1);
  const startRow = lastRow - count + 1;
  const values = wateringsSheet.getRange(startRow, 1, count, 1).getValues();

  const timestamps = values
    .map(r => new Date(r[0]).getTime())
    .filter(t => !isNaN(t))
    .sort((a, b) => a - b);

  if (timestamps.length < 2) { //not enough valid data
    return CONFIG.DEFAULT_SLEEP_SECONDS;
  }

  let sumIntervalsSec = 0;
  let intervalCount = 0;
  for (let i = 1; i < timestamps.length; i++) {
    const diffSec = (timestamps[i] - timestamps[i - 1]) / 1000;
    if (diffSec > 0) {
      sumIntervalsSec += diffSec;
      intervalCount++;
    }
  }

  if (intervalCount === 0) {
    return CONFIG.DEFAULT_SLEEP_SECONDS;
  }

  const avgIntervalSec = sumIntervalsSec / intervalCount;

  const recommended = Math.round(avgIntervalSec * 0.9); //slight decrease, just in case

  return clamp(recommended, CONFIG.MIN_SLEEP_SECONDS, CONFIG.MAX_SLEEP_SECONDS);
}

function clamp(val, min, max) {
  return Math.max(Math.min(max, val), min); //ensures that the value is in the range (min,max)
}

function jsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
