/**
 * ProKatun — приём заявок и выдача занятых слотов.
 *
 * Разворачивается как веб-приложение Apps Script, привязанное к таблице броней.
 * Настройка:
 *   1. PropertiesService → Script properties → ADMIN_KEY = длинный пароль.
 *   2. Развернуть как веб-приложение: Execute as «Me», Who has access «Anyone».
 *   3. При обновлении кода: Manage deployments → Edit → New version → Deploy.
 *
 * Публично доступны только занятые слоты (дата + время) — без имён и телефонов.
 * Полный список отдаётся только по ключу ADMIN_KEY (страница brony.html).
 */

var SHEET_ID = "1V8T-P1JABriGhmPPQyga0kWSd7qdAVkS1vkUTdfZFZk";
var BOOKING_TOKEN = "prokatun-booking-v1";
var SHEET_TZ = "";

function doPost(e) {
  try {
    var data = JSON.parse(e.postData.contents);
    if (String(data.token) !== BOOKING_TOKEN || data.botcheck) {
      return jsonResponse({ ok: false, error: "forbidden" });
    }

    var sheet = getSheet();

    var name = clean(data.name, 100);
    var date = normalizeDate(data.dateISO || data.date);
    var time = normalizeTime(data.time);
    var tariff = clean(data.tariff, 100);
    var phone = clean(data.phone, 30);
    var comment = clean(data.comment, 500);

    if (!name || !date || !time || !phone || date < todayISO()) {
      return jsonResponse({ ok: false, error: "invalid" });
    }
    if (!/^\+?\d{10,15}$/.test(phone.replace(/[^\d+]/g, ""))) {
      return jsonResponse({ ok: false, error: "invalid" });
    }

    var lock = LockService.getScriptLock();
    lock.waitLock(10000);
    try {
      if (isBusy(sheet, date, time)) {
        return jsonResponse({ ok: false, error: "slot_busy" });
      }
      sheet.appendRow([name, date, time, tariff, phone, comment]);
    } finally {
      lock.releaseLock();
    }

    return jsonResponse({ ok: true });
  } catch (err) {
    return jsonResponse({ ok: false, error: String(err) });
  }
}

function doGet(e) {
  var params = (e && e.parameter) || {};
  var action = params.action || "ping";
  var callback = params.callback || "";
  var result;

  try {
    if (action === "busy") {
      if (params.token && String(params.token) !== BOOKING_TOKEN) {
        result = { ok: false, error: "forbidden" };
      } else {
        result = { ok: true, busy: readBusy(getSheet()) };
      }
    } else if (action === "bookings") {
      if (!adminKeyMatches(params.key)) {
        result = { ok: false, error: "forbidden" };
      } else {
        result = { ok: true, bookings: readBookings(getSheet()) };
      }
    } else {
      result = { ok: true };
    }
  } catch (err) {
    result = { ok: false, error: String(err) };
  }

  return jsonpResponse(result, callback);
}

function getSheet() {
  var ss = SHEET_ID
    ? SpreadsheetApp.openById(SHEET_ID)
    : SpreadsheetApp.getActiveSpreadsheet();
  SHEET_TZ = ss.getSpreadsheetTimeZone();
  return ss.getSheets()[0];
}

function isBusy(sheet, date, time) {
  var rows = sheet.getDataRange().getValues();
  for (var i = 0; i < rows.length; i++) {
    var row = rows[i];
    if (normalizeDate(row[1]) === date && normalizeTime(row[2]) === time) {
      return true;
    }
  }
  return false;
}

function readBusy(sheet) {
  var rows = sheet.getDataRange().getValues();
  var seen = {};
  var out = [];
  for (var i = 0; i < rows.length; i++) {
    var date = normalizeDate(rows[i][1]);
    var time = normalizeTime(rows[i][2]);
    if (!date || !time) continue;
    var key = date + "|" + time;
    if (seen[key]) continue;
    seen[key] = true;
    out.push({ date: date, time: time });
  }
  return out;
}

function readBookings(sheet) {
  var rows = sheet.getDataRange().getValues();
  var out = [];
  for (var i = 0; i < rows.length; i++) {
    var row = rows[i];
    var name = clean(row[0], 100);
    var date = normalizeDate(row[1]);
    var time = normalizeTime(row[2]);
    if (!date || !time) continue;
    out.push({
      name: name,
      date: date,
      time: time,
      tariff: clean(row[3], 100),
      phone: clean(row[4], 30),
      comment: clean(row[5], 500)
    });
  }
  return out;
}

function adminKeyMatches(key) {
  var expected = PropertiesService.getScriptProperties().getProperty("ADMIN_KEY");
  return Boolean(expected) && String(key) === expected;
}

function normalizeDate(value) {
  if (value == null || value === "") return "";
  if (Object.prototype.toString.call(value) === "[object Date]") {
    return Utilities.formatDate(value, SHEET_TZ || Session.getScriptTimeZone(), "yyyy-MM-dd");
  }
  var s = String(value).trim();
  var iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (iso) return iso[1] + "-" + iso[2] + "-" + iso[3];

  var months = {
    "января": 1, "февраля": 2, "марта": 3, "апреля": 4, "мая": 5, "июня": 6,
    "июля": 7, "августа": 8, "сентября": 9, "октября": 10, "ноября": 11, "декабря": 12
  };
  var ru = /^(\d{1,2})\s+([а-яё]+)\s+(\d{4})/i.exec(s);
  if (ru) {
    var month = months[ru[2].toLowerCase()];
    if (month) {
      return ru[3] + "-" + pad2(month) + "-" + pad2(ru[1]);
    }
  }
  return "";
}

function normalizeTime(value) {
  if (value == null || value === "") return "";
  if (Object.prototype.toString.call(value) === "[object Date]") {
    return Utilities.formatDate(value, SHEET_TZ || Session.getScriptTimeZone(), "HH:mm");
  }
  var s = String(value).trim();
  var m1 = /^(\d{1,2}):(\d{2})/.exec(s);
  if (m1) return pad2(m1[1]) + ":" + m1[2];
  var m2 = /^(\d{1,2})\.(\d{2})/.exec(s);
  if (m2) return pad2(m2[1]) + ":" + m2[2];
  return "";
}

function todayISO() {
  return Utilities.formatDate(new Date(), SHEET_TZ || Session.getScriptTimeZone(), "yyyy-MM-dd");
}

function clean(value, maxLength) {
  if (value == null) return "";
  var s = String(value).replace(/\s+/g, " ").trim();
  return s.slice(0, maxLength || 500);
}

function pad2(n) {
  n = String(n);
  return n.length < 2 ? "0" + n : n;
}

function jsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function jsonpResponse(obj, callback) {
  var body = JSON.stringify(obj);
  if (callback && /^[A-Za-z_$][\w$]*$/.test(callback)) {
    return ContentService
      .createTextOutput(callback + "(" + body + ");")
      .setMimeType(ContentService.MimeType.JAVASCRIPT);
  }
  return jsonResponse(obj);
}
