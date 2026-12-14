/**
 * prokatun — приём заявок, выдача занятых слотов и настройки сайта.
 *
 * Разворачивается как веб-приложение Apps Script, привязанное к таблице броней.
 * Настройка:
 *   1. PropertiesService → Script properties → ADMIN_KEY = длинный пароль.
 *   2. Развернуть как веб-приложение: Execute as «Me», Who has access «Anyone».
 *   3. При обновлении кода: Manage deployments → Edit → New version → Deploy.
 *
 * Публично доступны только занятые слоты (дата + время) и настройки
 * цен/времени/фото — без имён и телефонов. Полный список броней и
 * сохранение настроек — только по ключу ADMIN_KEY.
 */

var SHEET_ID = "1V8T-P1JABriGhmPPQyga0kWSd7qdAVkS1vkUTdfZFZk";
var BOOKING_TOKEN = "prokatun-booking-v1";
var SETTINGS_SHEET = "Настройки";
var SHEET_TZ = "";
var SPREADSHEET = null;

var LIMITS = {
  prices: 12,
  slots: 24,
  gallery: 24,
  name: 60,
  duration: 40,
  unit: 30,
  description: 300,
  feature: 120,
  features: 12,
  alt: 160,
  caption: 80,
  url: 1000,
  label: 40,
  reviews: 50,
  reviewName: 60,
  reviewRoute: 60,
  reviewText: 500
};

var DEFAULT_SETTINGS = {
  prices: [
    {
      name: "Экспресс",
      duration: "30 минут",
      price: 2500,
      unit: "за человека",
      description: "Размяться и почувствовать скорость: быстрый выезд вдоль берега.",
      features: ["До 4 человек", "Жилеты и инструктаж", "Фото-пауза по пути"],
      featured: false
    },
    {
      name: "Стандарт",
      duration: "60 минут",
      price: 4500,
      unit: "за человека",
      description: "Закатный рейс или прогулка по воде с остановками — самый популярный формат.",
      features: ["До 4 человек", "Закат или дневной выезд", "Горячий чай в термосе", "Остановка для фото"],
      featured: true
    },
    {
      name: "Прайм",
      duration: "90 минут",
      price: 6500,
      unit: "за человека",
      description: "Выход к островам с высадкой и пикником — полноценное приключение.",
      features: ["До 4 человек", "Высадка на острове", "Пикник-бокс", "Горячий чай в термосе"],
      featured: false
    }
  ],
  timeSlots: [
    { value: "09:00", label: "09:00 — утро" },
    { value: "11:00", label: "11:00" },
    { value: "13:00", label: "13:00" },
    { value: "15:00", label: "15:00" },
    { value: "17:00", label: "17:00" },
    { value: "19:00", label: "19:00 — закат" },
    { value: "21:00", label: "21:00 — закат" }
  ],
  gallery: [
    { src: "img/katun-valley.jpg", alt: "Долина реки Катунь осенью", caption: "Катунь осенью" },
    { src: "img/boat-bow.jpg", alt: "Вид на Катунь с носа аэролодки", caption: "С носа лодки" },
    { src: "img/katun-river.jpg", alt: "Река Катунь среди осенних гор", caption: "Долина Катуни" },
    { src: "img/katun-rapids.jpg", alt: "Перекаты и пороги на Катуни", caption: "Перекаты" },
    { src: "img/katun-shore.jpg", alt: "Каменный берег Катуни", caption: "Каменный берег" },
    { src: "img/guest-lifevest.jpg", alt: "Гость в спасательном жилете на борту", caption: "Гость на борту" }
  ],
  reviews: [
    { name: "Аркадий", route: "Стандарт — 60 минут", text: "Было очень здорово!" },
    { name: "Анатолий Александрович", route: "Прайм — 90 минут", text: "Очень понравилось!" },
    { name: "Афанасий", route: "Рыбалка", text: "Рыбалка была шикарная!!!" }
  ]
};

function doPost(e) {
  try {
    var data = JSON.parse(e.postData.contents);

    if (data.action === "saveSettings") {
      if (!adminKeyMatches(data.key)) {
        return jsonResponse({ ok: false, error: "forbidden" });
      }
      return jsonResponse(saveSettings(data.settings));
    }

    if (data.action === "cancelBooking") {
      if (!adminKeyMatches(data.key)) {
        return jsonResponse({ ok: false, error: "forbidden" });
      }
      return jsonResponse(cancelBooking(data));
    }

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
    } else if (action === "settings") {
      result = { ok: true, settings: getSettings() };
    } else if (action === "bookings" || action === "adminSettings") {
      if (!adminKeyMatches(params.key)) {
        result = { ok: false, error: "forbidden" };
      } else if (action === "bookings") {
        result = { ok: true, bookings: readBookings(getSheet()) };
      } else {
        result = { ok: true, settings: getSettings() };
      }
    } else {
      result = { ok: true };
    }
  } catch (err) {
    result = { ok: false, error: String(err) };
  }

  return jsonpResponse(result, callback);
}

function getSpreadsheet() {
  if (!SPREADSHEET) {
    SPREADSHEET = SHEET_ID
      ? SpreadsheetApp.openById(SHEET_ID)
      : SpreadsheetApp.getActiveSpreadsheet();
    SHEET_TZ = SPREADSHEET.getSpreadsheetTimeZone();
  }
  return SPREADSHEET;
}

function getSheet() {
  var sheets = getSpreadsheet().getSheets();
  for (var i = 0; i < sheets.length; i++) {
    if (sheets[i].getName() !== SETTINGS_SHEET) return sheets[i];
  }
  throw new Error("booking sheet not found");
}

function getSettingsSheet() {
  var ss = getSpreadsheet();
  var sheet = ss.getSheetByName(SETTINGS_SHEET);
  if (!sheet) {
    sheet = ss.insertSheet(SETTINGS_SHEET);
    sheet.getRange("A1").setValue(JSON.stringify(DEFAULT_SETTINGS));
    sheet.hideSheet();
    SpreadsheetApp.flush();
  }
  return sheet;
}

function getSettings() {
  var stored = null;
  try {
    var raw = getSettingsSheet().getRange("A1").getValue();
    if (raw) stored = JSON.parse(raw);
  } catch (e) {
    stored = null;
  }
  if (!stored) return cloneJson(DEFAULT_SETTINGS);
  var result = validateSettings(stored);
  if (!result.ok) return cloneJson(DEFAULT_SETTINGS);
  return migrateSettings(result.settings);
}

// Одноразовая миграция старых настроек: вместимость изменилась с 6 на 4.
function migrateSettings(settings) {
  var changed = false;
  (settings.prices || []).forEach(function (price) {
    if (!Array.isArray(price.features)) return;
    price.features = price.features.map(function (feature) {
      if (String(feature).trim() === "До 6 человек") {
        changed = true;
        return "До 4 человек";
      }
      return feature;
    });
  });
  if (!changed) return settings;
  var saved = saveSettings(settings);
  return saved.ok ? saved.settings : settings;
}

function saveSettings(input) {
  var result = validateSettings(input);
  if (!result.ok) {
    return { ok: false, error: result.error || "invalid_settings" };
  }
  var sheet = getSettingsSheet();
  sheet.getRange("A1").setValue(JSON.stringify(result.settings));
  SpreadsheetApp.flush();
  return { ok: true, settings: result.settings };
}

function cancelBooking(data) {
  var row = Number(data.row);
  var expectedDate = normalizeDate(data.dateISO || data.date);
  var expectedTime = normalizeTime(data.time);
  var expectedName = clean(data.name, 100);

  if (!row || row < 2 || !expectedDate || !expectedTime) {
    return { ok: false, error: "invalid" };
  }

  var sheet = getSheet();
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    if (row > sheet.getLastRow()) {
      return { ok: false, error: "not_found" };
    }
    var values = sheet.getRange(row, 1, 1, 6).getValues()[0];
    var name = clean(values[0], 100);
    var date = normalizeDate(values[1]);
    var time = normalizeTime(values[2]);

    if (!date || !time) {
      return { ok: false, error: "not_found" };
    }
    if (date !== expectedDate || time !== expectedTime) {
      return { ok: false, error: "stale" };
    }
    if (expectedName && name !== expectedName) {
      return { ok: false, error: "stale" };
    }

    sheet.deleteRow(row);
    return { ok: true };
  } finally {
    lock.releaseLock();
  }
}

function validateSettings(input) {
  if (!input || typeof input !== "object") {
    return { ok: false, error: "invalid_settings" };
  }

  var prices = validatePrices(input.prices);
  if (!prices.ok) return prices;

  var timeSlots = validateTimeSlots(input.timeSlots);
  if (!timeSlots.ok) return timeSlots;

  var gallery = validateGallery(input.gallery);
  if (!gallery.ok) return gallery;

  var reviews;
  if (Array.isArray(input.reviews)) {
    reviews = validateReviews(input.reviews);
    if (!reviews.ok) return reviews;
  } else {
    reviews = { ok: true, value: cloneJson(DEFAULT_SETTINGS.reviews) };
  }

  return {
    ok: true,
    settings: {
      prices: prices.value,
      timeSlots: timeSlots.value,
      gallery: gallery.value,
      reviews: reviews.value
    }
  };
}

function validatePrices(input) {
  if (!Array.isArray(input) || !input.length || input.length > LIMITS.prices) {
    return { ok: false, error: "invalid_prices" };
  }
  var out = [];
  var seen = {};
  for (var i = 0; i < input.length; i++) {
    var item = input[i] || {};
    var name = clean(item.name, LIMITS.name);
    var duration = clean(item.duration, LIMITS.duration);
    var unit = clean(item.unit, LIMITS.unit) || "за человека";
    var price = Number(item.price);
    if (!name || !duration || !isFinite(price) || price < 0 || price > 1000000) {
      return { ok: false, error: "invalid_prices" };
    }
    var key = name.toLowerCase() + "|" + duration.toLowerCase();
    if (seen[key]) return { ok: false, error: "duplicate_price" };
    seen[key] = true;

    var features = [];
    if (Array.isArray(item.features)) {
      for (var f = 0; f < item.features.length && features.length < LIMITS.features; f++) {
        var feature = clean(item.features[f], LIMITS.feature);
        if (feature) features.push(feature);
      }
    }

    out.push({
      name: name,
      duration: duration,
      price: Math.round(price),
      unit: unit,
      description: clean(item.description, LIMITS.description),
      features: features,
      featured: Boolean(item.featured)
    });
  }
  return { ok: true, value: out };
}

function validateTimeSlots(input) {
  if (!Array.isArray(input) || !input.length || input.length > LIMITS.slots) {
    return { ok: false, error: "invalid_slots" };
  }
  var out = [];
  var seen = {};
  for (var i = 0; i < input.length; i++) {
    var item = input[i] || {};
    var value = normalizeTime(item.value);
    if (!isValidClock(value)) {
      return { ok: false, error: "invalid_slots" };
    }
    if (seen[value]) return { ok: false, error: "duplicate_slot" };
    seen[value] = true;
    out.push({
      value: value,
      label: clean(item.label, LIMITS.label) || value
    });
  }
  out.sort(function (a, b) { return a.value < b.value ? -1 : a.value > b.value ? 1 : 0; });
  return { ok: true, value: out };
}

function validateReviews(input) {
  if (!Array.isArray(input) || input.length > LIMITS.reviews) {
    return { ok: false, error: "invalid_reviews" };
  }
  var out = [];
  for (var i = 0; i < input.length; i++) {
    var item = input[i] || {};
    var name = clean(item.name, LIMITS.reviewName);
    var text = clean(item.text, LIMITS.reviewText);
    if (!name || !text) {
      return { ok: false, error: "invalid_reviews" };
    }
    out.push({
      name: name,
      route: clean(item.route, LIMITS.reviewRoute),
      text: text
    });
  }
  return { ok: true, value: out };
}

function validateGallery(input) {
  if (!Array.isArray(input) || input.length > LIMITS.gallery) {
    return { ok: false, error: "invalid_gallery" };
  }
  var out = [];
  for (var i = 0; i < input.length; i++) {
    var item = input[i] || {};
    var src = String(item.src == null ? "" : item.src).trim().slice(0, LIMITS.url);
    if (!isSafeImageUrl(src)) {
      return { ok: false, error: "invalid_gallery" };
    }
    out.push({
      src: src,
      alt: clean(item.alt, LIMITS.alt) || "Фото прогулки",
      caption: clean(item.caption, LIMITS.caption)
    });
  }
  return { ok: true, value: out };
}

function isSafeImageUrl(url) {
  return /^https?:\/\/[^\s]+$/i.test(url) || /^img\/[A-Za-z0-9._\-\/]+$/.test(url);
}

function isValidClock(value) {
  if (!/^\d{2}:\d{2}$/.test(value)) return false;
  var parts = value.split(":");
  var h = Number(parts[0]);
  var m = Number(parts[1]);
  return h >= 0 && h <= 23 && m >= 0 && m <= 59;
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
      row: i + 1,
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

function cloneJson(value) {
  return JSON.parse(JSON.stringify(value));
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
