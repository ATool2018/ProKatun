/**
 * Общая логика броней prokatun: занятые слоты, запись заявки и полный
 * список для страницы броней. Персональные данные гостей публично не
 * отдаются: главная получает только дату и время занятых слотов.
 */
(function (global) {
  "use strict";

  var WEB_APP_URL = "https://script.google.com/macros/s/AKfycbzOj7bxOQujUGA87pmKrDLIPhgUU82TDg80t8Jn4H3kqzj0xvCdkxjnfLLxcMKDDbzh/exec";
  var TOKEN = "prokatun-booking-v1";
  var LOCAL_KEY = "alligator_bookings";
  var BUSY_CACHE_KEY = "alligator_busy_remote";
  var LEGACY_CACHE_KEY = "alligator_bookings_remote";
  var JSONP_TIMEOUT = 8000;
  var SETTINGS_CACHE_KEY = "prokatun_site_settings";
  var SETTINGS_CACHE_TTL = 10 * 60 * 1000;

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

  // Запасные значения: используются, пока настройки не загрузились
  // или если Apps Script недоступен. Совпадают с DEFAULT_SETTINGS в Code.gs.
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

  var currentSettings = cloneJson(DEFAULT_SETTINGS);

  var remoteBusy = [];
  var counter = 0;

  function cleanupLegacy() {
    try { localStorage.removeItem(LEGACY_CACHE_KEY); } catch (e) {}
  }

  function readBusyCache() {
    try {
      var raw = localStorage.getItem(BUSY_CACHE_KEY);
      if (!raw) return [];
      var parsed = JSON.parse(raw);
      if (Object.prototype.toString.call(parsed) !== "[object Array]") return [];
      return parsed.filter(function (item) {
        return item && item.date && item.time;
      });
    } catch (e) {
      return [];
    }
  }

  function writeBusyCache(list) {
    try { localStorage.setItem(BUSY_CACHE_KEY, JSON.stringify(list)); } catch (e) {}
  }

  function jsonp(url, callback, timeoutMs) {
    var name = "__prokatunJsonp" + (++counter) + "_" + Date.now();
    var script = document.createElement("script");
    var timer = null;
    var finished = false;

    function done(data) {
      if (finished) return;
      finished = true;
      if (timer) window.clearTimeout(timer);
      global[name] = function () {};
      window.setTimeout(function () {
        try { delete global[name]; } catch (e) {}
      }, 60000);
      if (script.parentNode) script.parentNode.removeChild(script);
      callback(data);
    }

    global[name] = done;
    script.async = true;
    script.onerror = function () { done(null); };
    timer = window.setTimeout(function () { done(null); }, timeoutMs || JSONP_TIMEOUT);
    script.src = url + "&callback=" + name;
    document.head.appendChild(script);
  }

  // «25 декабря 2026 г.» и «2026-12-25» → «2026-12-25».
  function normalizeDate(value) {
    if (!value) return "";
    var s = String(value).trim();
    var iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
    if (iso) return iso[1] + "-" + iso[2] + "-" + iso[3];

    var months = {
      "января": 1, "февраля": 2, "марта": 3, "апреля": 4, "мая": 5, "июня": 6,
      "июля": 7, "августа": 8, "сентября": 9, "октября": 10, "ноября": 11, "декабря": 12
    };
    var ru = /^(\d{1,2})\s+([а-яё]+)\s+(\d{4})/i.exec(s);
    if (!ru) return "";
    var month = months[ru[2].toLowerCase()];
    if (!month) return "";
    return ru[3] + "-" + pad2(month) + "-" + pad2(ru[1]);
  }

  // «09:00 — утро» → «09:00».
  function normalizeTime(value) {
    if (!value) return "";
    var m = /^(\d{1,2}):(\d{2})/.exec(String(value).trim());
    return m ? pad2(m[1]) + ":" + m[2] : "";
  }

  function pad2(n) {
    n = String(n);
    return n.length < 2 ? "0" + n : n;
  }

  function todayISO() {
    var d = new Date();
    return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate());
  }

  function formatDateRu(iso) {
    if (!iso) return "";
    var d = new Date(iso + "T00:00:00");
    if (isNaN(d.getTime())) return iso;
    return d.toLocaleDateString("ru-RU", { day: "numeric", month: "long", year: "numeric" });
  }

  function localBookings() {
    try {
      var raw = localStorage.getItem(LOCAL_KEY);
      if (!raw) return [];
      var parsed = JSON.parse(raw);
      return Object.prototype.toString.call(parsed) === "[object Array]" ? parsed : [];
    } catch (e) {
      return [];
    }
  }

  function saveLocalBooking(booking) {
    try {
      var list = localBookings();
      list.unshift(booking);
      localStorage.setItem(LOCAL_KEY, JSON.stringify(list));
    } catch (e) {}
  }

  function clearLocalBookings() {
    try { localStorage.removeItem(LOCAL_KEY); } catch (e) {}
  }

  function removeLocalBooking(match) {
    match = match || {};
    try {
      var list = localBookings();
      var date = normalizeDate(match.dateISO || match.date);
      var time = normalizeTime(match.timeKey || match.time);
      var next = list.filter(function (b) {
        var bDate = normalizeDate(b.dateISO || b.date);
        var bTime = normalizeTime(b.timeKey || b.time);
        var sameFields = String(b.name || "") === String(match.name || "") && bDate === date && bTime === time;
        if (!sameFields) return true;
        if (match.createdAt && b.createdAt) return b.createdAt !== match.createdAt;
        return false;
      });
      localStorage.setItem(LOCAL_KEY, JSON.stringify(next));
    } catch (e) {}
  }

  // Локальные записи → { date, time } (поддержка старых форматов).
  function localBusy() {
    var out = [];
    localBookings().forEach(function (b) {
      var date = normalizeDate(b.dateISO || b.date);
      var time = normalizeTime(b.timeKey || b.time);
      if (date && time) out.push({ date: date, time: time });
    });
    return out;
  }

  function getBusy() {
    return remoteBusy.concat(localBusy());
  }

  function isSlotBusy(dateISO, timeKey) {
    if (!dateISO || !timeKey) return false;
    var busy = getBusy();
    for (var i = 0; i < busy.length; i++) {
      if (busy[i].date === dateISO && busy[i].time === timeKey) return true;
    }
    return false;
  }

  function loadBusy(callback) {
    callback = callback || function () {};
    var url = WEB_APP_URL + "?action=busy&token=" + encodeURIComponent(TOKEN) + "&t=" + Date.now();
    jsonp(url, function (data) {
      if (data && data.ok && Object.prototype.toString.call(data.busy) === "[object Array]") {
        remoteBusy = data.busy.map(function (item) {
          return {
            date: normalizeDate(item && item.date),
            time: normalizeTime(item && item.time)
          };
        }).filter(function (item) { return item.date && item.time; });
        writeBusyCache(remoteBusy);
      }
      callback(getBusy());
    });
  }

  function sendBooking(booking) {
    var payload = {
      token: TOKEN,
      name: booking.name || "",
      dateISO: booking.dateISO || "",
      time: booking.timeKey || booking.time || "",
      tariff: booking.tariff || "",
      phone: booking.phone || "",
      comment: booking.comment || "",
      botcheck: !!booking.botcheck
    };
    try {
      fetch(WEB_APP_URL, {
        method: "POST",
        mode: "no-cors",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify(payload)
      }).catch(function () {});
    } catch (e) {}
  }

  function loadAdminBookings(key, callback) {
    callback = callback || function () {};
    var url = WEB_APP_URL + "?action=bookings&key=" + encodeURIComponent(key) + "&t=" + Date.now();
    jsonp(url, function (data) {
      callback(data || { ok: false, error: "network" });
    }, 12000);
  }

  // ── Настройки сайта ──────────────────────────────────────────
  function cloneJson(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function cleanText(value, maxLength) {
    return String(value == null ? "" : value).replace(/\s+/g, " ").trim().slice(0, maxLength || 500);
  }

  function isValidClock(value) {
    if (!/^\d{2}:\d{2}$/.test(value)) return false;
    var parts = value.split(":");
    return Number(parts[0]) <= 23 && Number(parts[1]) <= 59;
  }

  function isSafeImageUrl(url) {
    return /^https?:\/\/[^\s]+$/i.test(url) || /^img\/[A-Za-z0-9._\-\/]+$/.test(url);
  }

  // Ссылку «поделиться» из Google Диска превращаем в прямую ссылку на файл.
  function normalizeImageUrl(value) {
    var s = String(value == null ? "" : value).trim();
    var drive = /^https?:\/\/drive\.google\.com\/(?:file\/d\/|open\?id=|uc\?(?:[^#]*&)?id=)([A-Za-z0-9_-]+)/i.exec(s);
    if (drive) return "https://lh3.googleusercontent.com/d/" + drive[1];
    return s;
  }

  function normalizePrices(input) {
    if (Object.prototype.toString.call(input) !== "[object Array]") return [];
    var out = [];
    input.slice(0, LIMITS.prices).forEach(function (item) {
      item = item || {};
      var name = cleanText(item.name, LIMITS.name);
      var duration = cleanText(item.duration, LIMITS.duration);
      var price = Number(item.price);
      if (!name || !duration || !isFinite(price) || price < 0 || price > 1000000) return;

      var features = [];
      if (Object.prototype.toString.call(item.features) === "[object Array]") {
        item.features.slice(0, LIMITS.features).forEach(function (feature) {
          var text = cleanText(feature, LIMITS.feature);
          if (text) features.push(text);
        });
      }

      out.push({
        name: name,
        duration: duration,
        price: Math.round(price),
        unit: cleanText(item.unit, LIMITS.unit) || "за человека",
        description: cleanText(item.description, LIMITS.description),
        features: features,
        featured: !!item.featured
      });
    });
    return out;
  }

  function normalizeSlots(input) {
    if (Object.prototype.toString.call(input) !== "[object Array]") return [];
    var out = [];
    var seen = {};
    input.slice(0, LIMITS.slots).forEach(function (item) {
      item = item || {};
      var value = normalizeTime(item.value);
      if (!isValidClock(value) || seen[value]) return;
      seen[value] = true;
      out.push({
        value: value,
        label: cleanText(item.label, LIMITS.label) || value
      });
    });
    out.sort(function (a, b) {
      return a.value < b.value ? -1 : a.value > b.value ? 1 : 0;
    });
    return out;
  }

  function normalizeGallery(input) {
    if (Object.prototype.toString.call(input) !== "[object Array]") return [];
    var out = [];
    input.slice(0, LIMITS.gallery).forEach(function (item) {
      item = item || {};
      var src = normalizeImageUrl(item.src);
      if (!isSafeImageUrl(src)) return;
      out.push({
        src: src,
        alt: cleanText(item.alt, LIMITS.alt) || "Фото прогулки",
        caption: cleanText(item.caption, LIMITS.caption)
      });
    });
    return out;
  }

  function normalizeReviews(input) {
    if (Object.prototype.toString.call(input) !== "[object Array]") return [];
    var out = [];
    input.slice(0, LIMITS.reviews).forEach(function (item) {
      item = item || {};
      var name = cleanText(item.name, LIMITS.reviewName);
      var text = cleanText(item.text, LIMITS.reviewText);
      if (!name || !text) return;
      out.push({
        name: name,
        route: cleanText(item.route, LIMITS.reviewRoute),
        text: text
      });
    });
    return out;
  }

  function normalizeSettings(input) {
    var data = input && typeof input === "object" ? input : {};
    var prices = normalizePrices(data.prices);
    var timeSlots = normalizeSlots(data.timeSlots);
    var gallery = Object.prototype.toString.call(data.gallery) === "[object Array]"
      ? normalizeGallery(data.gallery)
      : cloneJson(DEFAULT_SETTINGS.gallery);
    var reviews = Object.prototype.toString.call(data.reviews) === "[object Array]"
      ? normalizeReviews(data.reviews)
      : cloneJson(DEFAULT_SETTINGS.reviews);

    return {
      prices: prices.length ? prices : cloneJson(DEFAULT_SETTINGS.prices),
      timeSlots: timeSlots.length ? timeSlots : cloneJson(DEFAULT_SETTINGS.timeSlots),
      gallery: gallery,
      reviews: reviews
    };
  }

  function readSettingsCache() {
    try {
      var raw = localStorage.getItem(SETTINGS_CACHE_KEY);
      if (!raw) return null;
      var parsed = JSON.parse(raw);
      if (!parsed || !parsed.settings || !parsed.ts) return null;
      if (Date.now() - parsed.ts > SETTINGS_CACHE_TTL) return null;
      return normalizeSettings(parsed.settings);
    } catch (e) {
      return null;
    }
  }

  function writeSettingsCache(settings) {
    try {
      localStorage.setItem(SETTINGS_CACHE_KEY, JSON.stringify({
        ts: Date.now(),
        settings: settings
      }));
    } catch (e) {}
  }

  function clearSettingsCache() {
    try { localStorage.removeItem(SETTINGS_CACHE_KEY); } catch (e) {}
  }

  function getSettings() {
    return currentSettings;
  }

  function loadSettings(callback) {
    callback = callback || function () {};
    var cached = readSettingsCache();
    if (cached) {
      currentSettings = cached;
      callback(cached);
    }

    var url = WEB_APP_URL + "?action=settings&t=" + Date.now();
    jsonp(url, function (data) {
      if (data && data.ok && data.settings) {
        var settings = normalizeSettings(data.settings);
        currentSettings = settings;
        writeSettingsCache(settings);
        callback(settings);
      } else if (!cached) {
        currentSettings = cloneJson(DEFAULT_SETTINGS);
        callback(currentSettings);
      }
    });
  }

  function getAdminSettings(key, callback) {
    callback = callback || function () {};
    var url = WEB_APP_URL + "?action=adminSettings&key=" + encodeURIComponent(key) + "&t=" + Date.now();
    jsonp(url, function (data) {
      callback(data || { ok: false, error: "network" });
    }, 12000);
  }

  function saveSettings(key, settings, callback) {
    callback = callback || function () {};
    try {
      fetch(WEB_APP_URL, {
        method: "POST",
        mode: "no-cors",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({
          action: "saveSettings",
          key: key,
          settings: settings
        })
      }).then(function () {
        window.setTimeout(function () { callback(true); }, 1400);
      }).catch(function () {
        callback(false);
      });
    } catch (e) {
      callback(false);
    }
  }

  function cancelBooking(key, booking, callback) {
    callback = callback || function () {};
    try {
      fetch(WEB_APP_URL, {
        method: "POST",
        mode: "no-cors",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({
          action: "cancelBooking",
          key: key,
          row: booking.row,
          name: booking.name,
          date: booking.date,
          time: booking.time
        })
      }).then(function () {
        window.setTimeout(function () { callback(true); }, 1600);
      }).catch(function () {
        callback(false);
      });
    } catch (e) {
      callback(false);
    }
  }

  cleanupLegacy();

  global.prokatun = {
    webAppUrl: WEB_APP_URL,
    defaultSettings: DEFAULT_SETTINGS,
    loadBusy: loadBusy,
    getBusy: getBusy,
    isSlotBusy: isSlotBusy,
    sendBooking: sendBooking,
    loadAdminBookings: loadAdminBookings,
    localBookings: localBookings,
    saveLocalBooking: saveLocalBooking,
    clearLocalBookings: clearLocalBookings,
    removeLocalBooking: removeLocalBooking,
    normalizeDate: normalizeDate,
    normalizeTime: normalizeTime,
    formatDateRu: formatDateRu,
    todayISO: todayISO,
    loadSettings: loadSettings,
    getSettings: getSettings,
    getAdminSettings: getAdminSettings,
    saveSettings: saveSettings,
    cancelBooking: cancelBooking,
    normalizeSettings: normalizeSettings,
    normalizeImageUrl: normalizeImageUrl,
    clearSettingsCache: clearSettingsCache
  };
})(window);
