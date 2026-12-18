/**
 * Погода на сайте prokatun: прогноз на главной, погода на выбранную дату
 * брони и время восхода/заката. Данные бесплатного сервиса Open-Meteo
 * (без ключа, CORS разрешён). Координаты — Усть-Коксинский район, Катунь.
 */
(function (global) {
  "use strict";

  var LAT = 50.265;
  var LON = 85.615;
  var API = "https://api.open-meteo.com/v1/forecast";
  var CACHE_KEY = "prokatun_weather_cache";
  var CACHE_TTL = 60 * 60 * 1000; // 1 час

  // Коды погоды WMO → состояние, иконка, признак «опасно».
  var WEATHER_CODES = {
    0:   { icon: "☀️", label: "ясно", bad: false },
    1:   { icon: "🌤", label: "почти ясно", bad: false },
    2:   { icon: "⛅", label: "переменная облачность", bad: false },
    3:   { icon: "☁️", label: "пасмурно", bad: false },
    45:  { icon: "🌫", label: "туман", bad: true },
    48:  { icon: "🌫", label: "туман с изморозью", bad: true },
    51:  { icon: "🌦", label: "морось", bad: false },
    53:  { icon: "🌦", label: "морось", bad: false },
    55:  { icon: "🌧", label: "морось", bad: false },
    56:  { icon: "🌧", label: "ледяная морось", bad: true },
    57:  { icon: "🌧", label: "ледяная морось", bad: true },
    61:  { icon: "🌧", label: "дождь", bad: true },
    63:  { icon: "🌧", label: "дождь", bad: true },
    65:  { icon: "🌧", label: "сильный дождь", bad: true },
    66:  { icon: "🌧", label: "ледяной дождь", bad: true },
    67:  { icon: "🌧", label: "ледяной дождь", bad: true },
    71:  { icon: "🌨", label: "снег", bad: true },
    73:  { icon: "🌨", label: "снег", bad: true },
    75:  { icon: "❄️", label: "сильный снег", bad: true },
    77:  { icon: "❄️", label: "снежные зёрна", bad: true },
    80:  { icon: "🌦", label: "ливень", bad: true },
    81:  { icon: "🌧", label: "ливень", bad: true },
    82:  { icon: "⛈", label: "сильный ливень", bad: true },
    85:  { icon: "🌨", label: "снежные заряды", bad: true },
    86:  { icon: "❄️", label: "сильные снежные заряды", bad: true },
    95:  { icon: "⛈", label: "гроза", bad: true },
    96:  { icon: "⛈", label: "гроза с градом", bad: true },
    99:  { icon: "⛈", label: "гроза с градом", bad: true }
  };

  var cache = null;

  function readCache() {
    try {
      var raw = localStorage.getItem(CACHE_KEY);
      if (!raw) return null;
      var parsed = JSON.parse(raw);
      if (!parsed || !parsed.ts || !parsed.data) return null;
      if (Date.now() - parsed.ts > CACHE_TTL) return null;
      return parsed.data;
    } catch (e) {
      return null;
    }
  }

  function writeCache(data) {
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify({ ts: Date.now(), data: data }));
    } catch (e) {}
  }

  function pad2(n) {
    n = String(n);
    return n.length < 2 ? "0" + n : n;
  }

  function iso(d) {
    return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate());
  }

  function todayISO() {
    return iso(new Date());
  }

  // HH:MM (UTC → локальное) из строки Open-Meteo вида «2026-12-18T09:12».
  function toLocalHM(isoDateTime) {
    if (!isoDateTime) return "";
    var m = /T(\d{1,2}):(\d{2})/.exec(isoDateTime);
    if (!m) return "";
    return pad2(Number(m[1])) + ":" + m[2];
  }

  function describe(index) {
    var tmp = { icon: "", label: "", bad: false };
    try {
      var w = WEATHER_CODES[Number(index)];
      if (w) return w;
    } catch (e) {}
    return tmp;
  }

  function load(callback) {
    callback = callback || function () {};
    var cached = readCache();
    if (cached) {
      cache = cached;
      callback(cached);
    }

    var url = API +
      "?latitude=" + LAT +
      "&longitude=" + LON +
      "&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,precipitation_sum,wind_speed_10m_max,sunrise,sunset" +
      "&timezone=auto&forecast_days=9";

    fetch(url)
      .then(function (res) { return res.json().catch(function () { return null; }); })
      .then(function (data) {
        if (!data || !data.daily || !data.daily.time) return;
        var daily = data.daily;
        var list = [];
        for (var i = 0; i < daily.time.length; i++) {
          list.push({
            date: daily.time[i],
            code: daily.weather_code ? Number(daily.weather_code[i]) : null,
            tMax: daily.temperature_2m_max ? daily.temperature_2m_max[i] : null,
            tMin: daily.temperature_2m_min ? daily.temperature_2m_min[i] : null,
            precipProb: daily.precipitation_probability_max ? daily.precipitation_probability_max[i] : null,
            wind: daily.wind_speed_10m_max ? daily.wind_speed_10m_max[i] : null,
            sunrise: daily.sunrise ? toLocalHM(daily.sunrise[i]) : "",
            sunset: daily.sunset ? toLocalHM(daily.sunset[i]) : ""
          });
        }
        cache = { list: list };
        writeCache(cache);
        callback(cache);
      })
      .catch(function () {});
  }

  // Погода на конкретную дату «YYYY-MM-DD».
  function findByDate(dateISO) {
    if (!cache || !cache.list) return null;
    for (var i = 0; i < cache.list.length; i++) {
      if (cache.list[i].date === dateISO) return cache.list[i];
    }
    return null;
  }

  // Компактная строка-пиктограмма для ячеек шахматки: «⛅ -8°».
  function cellWeather(dateISO) {
    var day = findByDate(dateISO);
    if (!day) return "";
    var w = describe(day.code);
    var s = w.icon || "";
    if (day.tMax != null) s += " " + day.tMax.toFixed(0) + "°";
    return s;
  }

  // Плохая ли погода для прогулки (дождь/снег/гроза/сильный ветер).
  function isBad(day) {
    if (!day) return false;
    if (day.code != null && describe(day.code).bad) return true;
    if (day.wind != null && day.wind > 35) return true; // км/ч
    if (day.precipProb != null && day.precipProb >= 60) return true;
    return false;
  }

  function escapeHtml(str) {
    var div = document.createElement("div");
    div.textContent = String(str == null ? "" : str);
    return div.innerHTML;
  }

  // Блок прогноза на 7 дней → в #weatherBox (HTML-строка).
  function renderForecast(box) {
    if (!box || !cache || !cache.list) return;
    var rows = cache.list.slice(0, 7).map(function (d) {
      var w = describe(d.code);
      var dayName = new Date(d.date + "T00:00:00").toLocaleDateString("ru-RU", { weekday: "short", day: "numeric", month: "short" });
      var wIcon = w.icon || "";
      var wLabel = w.label || "";
      var t = (d.tMax != null ? d.tMax.toFixed(0) + "°" : "") +
              (d.tMin != null ? " / " + d.tMin.toFixed(0) + "°" : "");
      var precip = d.precipProb != null ? '<span class="w-precip">💧 ' + d.precipProb + "%</span>" : "";
      return '<div class="w-day' + (isBad(d) ? " w-bad" : "") + '"><div class="w-day-name">' + escapeHtml(dayName) + "</div>" +
        '<div class="w-day-icon">' + wIcon + "</div>" +
        '<div class="w-day-main"><span class="w-day-label">' + escapeHtml(wLabel) + "</span>" +
        '<span class="w-day-temp">' + escapeHtml(t) + "</span>" +
        (precip ? "</div><div>" + precip : "") + "</div></div>";
    }).join("");
    box.innerHTML = rows;
  }

  // Инлайн погода для формы брони: #bookingWeather, #sunInfo.
  function renderBookingDay() {
    var dateInput = document.getElementById("f-date");
    var weatherBox = document.getElementById("bookingWeather");
    var sunBox = document.getElementById("bookingSun");
    if (!dateInput) return;

    var banner = document.getElementById("weatherBanner");
    if (banner) banner.hidden = true;

    var dateISO = dateInput.value;
    if (!dateISO || !cache || !cache.list) return;

    var day = findByDate(dateISO);
    if (!day) return;

    var w = describe(day.code);
    var isBadDay = isBad(day);
    var parts = [];
    if (w.label) parts.push(w.icon + " " + w.label);
    if (day.tMax != null) parts.push(day.tMax.toFixed(0) + "°");
    if (day.tMin != null) parts.push("мин " + day.tMin.toFixed(0) + "°");
    if (day.precipProb != null) parts.push("осадки " + day.precipProb + "%");
    if (day.wind != null) parts.push("ветер " + day.wind.toFixed(0) + " км/ч");

    if (weatherBox) {
      var hasWeather = parts.length > 0;
      weatherBox.innerHTML = hasWeather
        ? '<span class="wb-inline">' + parts.map(escapeHtml).join(" · ") + "</span>"
        : "";
      weatherBox.hidden = !hasWeather;
    }

    if (sunBox) {
      var sun = [];
      if (day.sunrise) sun.push("Восход: " + day.sunrise);
      if (day.sunset) sun.push("Закат: " + day.sunset);
      sunBox.innerHTML = sun.join(" · ");
      sunBox.hidden = sun.length === 0;
    }

    if (isBadDay) {
      if (banner) banner.hidden = false;
    }
  }

  global.prokatunWeather = {
    load: load,
    renderForecast: renderForecast,
    renderBookingDay: renderBookingDay,
    isBad: isBad,
    findByDate: findByDate,
    cellWeather: cellWeather
  };
})(window);