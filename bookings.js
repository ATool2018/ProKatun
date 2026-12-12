/**
 * Общая логика броней ProKatun: занятые слоты, запись заявки и полный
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

  cleanupLegacy();

  global.ProKatun = {
    webAppUrl: WEB_APP_URL,
    loadBusy: loadBusy,
    getBusy: getBusy,
    isSlotBusy: isSlotBusy,
    sendBooking: sendBooking,
    loadAdminBookings: loadAdminBookings,
    localBookings: localBookings,
    saveLocalBooking: saveLocalBooking,
    clearLocalBookings: clearLocalBookings,
    normalizeDate: normalizeDate,
    normalizeTime: normalizeTime,
    formatDateRu: formatDateRu,
    todayISO: todayISO
  };
})(window);
