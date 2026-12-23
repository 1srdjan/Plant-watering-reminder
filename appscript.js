const CONFIG = {
  RECIPIENT_EMAIL: Session.getActiveUser().getEmail(), // or youremail@example.com
  SHEET_LOGS: "Logs",
  SHEET_WATERINGS: "Waterings",
  EMAIL_COOLDOWN_MINUTES: 180, // da ne šalje mejl na svakih 10-20 min dok čeka zalivanje
  DEFAULT_SLEEP_SECONDS: 3600, // 1h
  MIN_SLEEP_SECONDS: 300,      // 5 min
  MAX_SLEEP_SECONDS: 86400 * 7 // 7 dana
};

function doGet(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);

  try {
    const params = (e && e.parameter) ? e.parameter : {};
    const action = String(params.action || "status").toLowerCase();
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

    if (action === "watered") {
      // ESP32 je detektovao suvo zemljište i traži podsetnik / početak ciklusa zalivanja
      if (shouldSendReminderEmail(logsSheet, now)) {
        sendWateringEmail(validMoisture, now);
        emailSent = true;
        note = "Reminder email sent";
      } else {
        note = "Reminder skipped (cooldown)";
      }

      // Beleži događaj zalivanja/intervencije za istoriju (poslednjih 5 unosa)
      wateringsSheet.appendRow([now, validMoisture]);
    } else if (action === "status") {
      note = "Status sync";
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

  // Gledamo poslednjih 30 redova da nađemo poslednji poslati mejl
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

  const subject = "Podsetnik: Zalij biljku (ESP32)";
  const body =
    "Zdravo,\n\n" +
    "Senzor vlage zemljišta je prijavio nizak nivo vlage: " + moisture + ".\n" +
    "Vreme očitavanja: " + timestamp.toLocaleString("sr-RS") + "\n\n" +
    "Potrebno je da zaliješ biljku.";

  MailApp.sendEmail(recipient, subject, body);
}

function computeNextSleepSeconds(wateringsSheet, now) {
  const lastRow = wateringsSheet.getLastRow();
  if (lastRow < 3) {
    // Nemamo dovoljno intervala (potrebna su bar 2 unosa za 1 razmak)
    return CONFIG.DEFAULT_SLEEP_SECONDS;
  }

  // Uzimamo poslednjih 5 unosa
  const count = Math.min(5, lastRow - 1);
  const startRow = lastRow - count + 1;
  const values = wateringsSheet.getRange(startRow, 1, count, 1).getValues();

  const timestamps = values
    .map(r => new Date(r[0]).getTime())
    .filter(t => !isNaN(t))
    .sort((a, b) => a - b);

  if (timestamps.length < 2) {
    return CONFIG.DEFAULT_SLEEP_SECONDS;
  }

  // Prosečan interval između poslednjih zalivanja (u sekundama)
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

  // Blaga sigurnosna margina (85% prosečnog intervala) da se biljka ne bi previše isušila
  const recommended = Math.round(avgIntervalSec * 0.85);

  return clamp(recommended, CONFIG.MIN_SLEEP_SECONDS, CONFIG.MAX_SLEEP_SECONDS);
}

function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

function jsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
// za sad