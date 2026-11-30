
(function () {
  "use strict";

  // ── Константы Google-таблицы (общие брони) ────────────────────
  // Заявка пишется в таблицу (Apps Script web app), «шахматка» и
  // блокировка слотов читают таблицу через Google Visualization API
  // (JSONP, без CORS). Если таблица недоступна — работает местный список.
  var SHEET_ID = "1V8T-P1JABriGhmPPQyga0kWSd7qdAVkS1vkUTdfZFZk";
  var SHEET_WEB_APP = "https://script.google.com/macros/s/AKfycbzOj7bxOQujUGA87pmKrDLIPhgUU82TDg80t8Jn4H3kqzj0xvCdkxjnfLLxcMKDDbzh/exec";
  var SHEET_TOKEN = "prokatun-booking-v1";
  var REMOTE_CACHE_KEY = "alligator_bookings_remote";

  var header = document.getElementById("header");
  var menuToggle = document.getElementById("menuToggle");
  var navLinks = document.getElementById("navLinks");

  function onScroll() {
    header.classList.toggle("scrolled", window.scrollY > 20);
  }
  window.addEventListener("scroll", onScroll, { passive: true });
  onScroll();

  menuToggle.addEventListener("click", function () {
    var open = navLinks.classList.toggle("open");
    menuToggle.setAttribute("aria-expanded", open ? "true" : "false");
    menuToggle.textContent = open ? "✕" : "☰";
  });

  navLinks.addEventListener("click", function (event) {
    if (event.target.tagName === "A") {
      navLinks.classList.remove("open");
      menuToggle.setAttribute("aria-expanded", "false");
      menuToggle.textContent = "☰";
    }
  });

  // Reveal on scroll
  var revealEls = document.querySelectorAll(".reveal");
  if ("IntersectionObserver" in window) {
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) {
          entry.target.classList.add("visible");
          io.unobserve(entry.target);
        }
      });
    }, { threshold: 0.12 });
    revealEls.forEach(function (el) { io.observe(el); });
  } else {
    revealEls.forEach(function (el) { el.classList.add("visible"); });
  }

  // Booking form
  var form = document.getElementById("booking");
  var statusBox = document.getElementById("formStatus");

  function setFieldState(input, invalid) {
    var field = input.closest(".field");
    if (!field) return;
    field.classList.toggle("invalid", invalid);
  }

  function validate(form) {
    var valid = true;

    var name = form.elements.name;
    if (!name.value.trim()) { setFieldState(name, true); valid = false; }
    else { setFieldState(name, false); }

    var phone = form.elements.phone;
    var phoneDigits = phone.value.replace(/[^\d+]/g, "");
    if (!/^\+?\d{10,15}$/.test(phoneDigits)) { setFieldState(phone, true); valid = false; }
    else { setFieldState(phone, false); }

    var date = form.elements.date;
    if (!date.value) { setFieldState(date, true); valid = false; }
    else { setFieldState(date, false); }

    var time = form.elements.time;
    if (!time.value) { setFieldState(time, true); valid = false; }
    else { setFieldState(time, false); }

    var guests = form.elements.guests;
    if (!guests.value) { setFieldState(guests, true); valid = false; }
    else { setFieldState(guests, false); }

    return valid;
  }

  function clearError(input) {
    input.addEventListener("input", function () { setFieldState(input, false); });
  }
  ["name", "phone", "date", "time", "guests"].forEach(function (n) {
    clearError(form.elements[n]);
  });

  form.addEventListener("submit", function (event) {
    event.preventDefault();
    statusBox.className = "form-status";
    statusBox.innerHTML = "";

    if (!validate(form)) {
      var firstInvalid = form.querySelector(".field.invalid input, .field.invalid select");
      if (firstInvalid) firstInvalid.focus();
      return;
    }

    // Собираем данные формы: дата (ISO + читаемая), слот времени (ключ + текст).
    var rawDate = form.elements.date.value;
    var d = new Date(rawDate + "T00:00:00");
    var dateLabel = isNaN(d.getTime())
      ? rawDate
      : d.toLocaleDateString("ru-RU", { day: "numeric", month: "long", year: "numeric" });
    var timeKey = form.elements.time.value;
    var timeText = form.elements.time.options[form.elements.time.selectedIndex].text;
    var messageText = form.elements.message.value.trim();

    // Защита от двойной брони: слот (дата + время) занят — отменяем отправку.
    if (rawDate && timeKey && isSlotBusy(rawDate, timeKey)) {
      statusBox.className = "form-status ok";
      statusBox.innerHTML = "Этот слот уже занят: " + escapeHtml(dateLabel) + ", " + escapeHtml(timeText) + ". Выберите другую дату или время";
      return;
    }

    var payload = {
      access_key: "0e521ec0-e231-477b-b11c-6382da8088a9",
      subject: "Заявка на прогулку: " + form.elements.name.value.trim(),
      name: form.elements.name.value.trim(),
      phone: form.elements.phone.value.trim(),
      date: dateLabel,
      time: timeText,
      guests: form.elements.guests.value
    };
    if (messageText) payload.message = messageText;

    // Honeypot: если скрытое поле botcheck заполнено — это бот.
    var botcheck = form.elements.botcheck;
    if (botcheck && botcheck.checked) payload.botcheck = botcheck.checked;

    // Дублируем заявку в Google-таблицу (общая база броней): даже если
    // письмо не уйдёт — бронь сохранится в таблице.
    var tourVal = form.elements.tour ? form.elements.tour.value : "";
    sendToSheet({
      token: SHEET_TOKEN,
      name: form.elements.name.value.trim(),
      date: dateLabel,
      time: timeText,
      tariff: tourVal,
      phone: form.elements.phone.value.trim(),
      comment: messageText
    });

    var submitBtn = form.querySelector("button[type=submit]");
    submitBtn.disabled = true;
    var originalText = submitBtn.textContent;
    submitBtn.textContent = "Отправляем…";

    var finished = false;
    function done(ok) {
      if (finished) return;
      finished = true;
      statusBox.className = "form-status ok";
      if (ok) {
        var tourVal = form.elements.tour ? form.elements.tour.value : "";
        var guestsVal = form.elements.guests.value;
        var summaryParts = [];
        if (tourVal) summaryParts.push(tourVal);
        if (dateLabel) summaryParts.push(dateLabel);
        if (timeText) summaryParts.push(timeText);
        if (guestsVal) summaryParts.push(guestsVal + " чел.");
        var summary = summaryParts.length ? summaryParts.join(" · ") : "";

        saveBooking({
          name: form.elements.name.value.trim(),
          phone: form.elements.phone.value.trim(),
          dateISO: rawDate,
          date: dateLabel,
          timeKey: timeKey,
          time: timeText,
          tour: tourVal,
          guests: form.elements.guests.value,
          message: messageText,
          createdAt: new Date().toISOString()
        });
        statusBox.innerHTML = "Спасибо, " + escapeHtml(form.elements.name.value.trim()) + "! Заявка отправлена." +
          (summary ? "<br><b>Ваша бронь:</b> " + escapeHtml(summary) : "") +
          " Мы свяжемся с вами для подтверждения. Если письмо не придёт в течение часа, позвоните нам или напишите";
      } else {
        statusBox.innerHTML = "Не удалось отправить заявку. Попробуйте ещё раз; если ошибка повторится, позвоните нам";
      }
      form.reset();
      submitBtn.disabled = false;
      submitBtn.textContent = originalText;
    }

    fetch(form.action, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Accept": "application/json"
      },
      body: JSON.stringify(payload)
    })
      .then(function (res) {
        return res.json().catch(function () { return {}; }).then(function (data) {
          if (!res.ok || !data.success) throw new Error("submit failed");
        });
      })
      .then(function () { done(true); })
      .catch(function () { done(false); });
  });

// Пункт 1: при выборе даты блокируем занятые слоты времени.
  (function () {
    var dateInput = document.getElementById("f-date");
    var timeSelect = document.getElementById("f-time");
    if (!dateInput || !timeSelect) return;

    var originalOptions = [];
    for (var i = 0; i < timeSelect.options.length; i++) {
      originalOptions.push({ value: timeSelect.options[i].value, text: timeSelect.options[i].textContent });
    }

    function refreshSlots() {
      var dateISO = dateInput.value;
      var busy = [];
      if (dateISO) {
        getAllBookings().forEach(function (b) {
          var bDate = bookingISODate(b);
          var bTime = b.timeKey || b.time || "";
          if (bDate === dateISO && bTime && busy.indexOf(bTime) === -1) busy.push(bTime);
        });
      }
      timeSelect.innerHTML = "";
      originalOptions.forEach(function (opt) {
        var o = document.createElement("option");
        o.value = opt.value;
        o.textContent = opt.text;
        if (opt.value && busy.indexOf(opt.value) !== -1) {
          o.disabled = true;
          o.textContent = opt.text + " (занято)";
        }
        timeSelect.appendChild(o);
      });
    }

    dateInput.addEventListener("change", function () {
      refreshSlots();
      loadRemoteBookings(refreshSlots);
    });
    refreshSlots();
    loadRemoteBookings(refreshSlots);
  })();

// Кнопка «наверх»: показывается после прокрутки, ведёт к началу страницы.
  (function () {
    var toTop = document.getElementById("toTop");
    if (!toTop) return;
    function onScroll2() {
      toTop.classList.toggle("show", window.scrollY > 400);
    }
    window.addEventListener("scroll", onScroll2, { passive: true });
    onScroll2();
    toTop.addEventListener("click", function () {
      window.scrollTo({ top: 0, behavior: "smooth" });
    });
  })();

// Счётчик свободных слотов на карточках тарифов: сколько свободных
// дат/времени есть на ближайшие 14 дней (без учёта занятых броней).
  (function () {
    var el = document.querySelectorAll(".tour-avail");
    if (!el.length) return;
    var SLOTS = ["09:00", "11:00", "13:00", "15:00", "17:00", "19:00", "21:00"];

    function iso(d) {
      return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
    }

    function refresh() {
      var busy = {};
      getAllBookings().forEach(function (b) {
        var bd = bookingISODate(b);
        var bt = b.timeKey || b.time || "";
        if (bd && bt) busy[bd + "|" + bt] = true;
      });

      var today = new Date();
      var freeTotal = 0;
      for (var i = 0; i < 14; i++) {
        var d = new Date(today.getFullYear(), today.getMonth(), today.getDate() + i);
        var dISO = iso(d);
        SLOTS.forEach(function (s) {
          if (!busy[dISO + "|" + s]) freeTotal++;
        });
      }

      el.forEach(function (node) {
        if (freeTotal > 0) {
          node.className = "tour-avail";
          node.innerHTML = "Свободных слотов на 2 недели: <b>" + freeTotal + "</b>";
        } else {
          node.className = "tour-avail soldout";
          node.innerHTML = "На ближайшие 2 недели всё занято — <b>напишите нам</b>, подберём дату.";
        }
      });
    }

    refresh();
    loadRemoteBookings(refresh);
    window.addEventListener("storage", function (event) {
      if (event.key === "alligator_bookings" || event.key === REMOTE_CACHE_KEY) refresh();
    });
  })();

// Подстановка выбранного тарифа из ценовых карточек в форму брони.
  (function () {
    var buttons = document.querySelectorAll(".price-card a[data-tour]");
    var tourSelect = document.getElementById("f-tour");
    if (!tourSelect) return;
    buttons.forEach(function (btn) {
      btn.addEventListener("click", function () {
        var val = (btn.getAttribute("data-tour") || "") + " — " + (btn.getAttribute("data-duration") || "");
        tourSelect.value = val;
      });
    });
  })();

// Контакты показываются только при наведении/фокусе.
  // Значения собираются из фрагментов прямо в JS — спам-боты не найдут
  // ни номер, ни адрес целиком в исходном коде страницы.
  (function () {
    var phone = "+7" + " (983) 583-48-97";
    var local = "wot1973_2";
    var dom = "mail" + "." + "ru";
    var email = local + "@" + dom;

    var phoneEl = document.querySelector('[data-reveal="phone"]');
    if (phoneEl) {
      phoneEl.querySelector(".reveal-value").innerHTML = '<a href="tel:+79835834897">' + phone + "</a>";
    }
    var emailEl = document.querySelector('[data-reveal="email"]');
    if (emailEl) {
      emailEl.querySelector(".reveal-value").innerHTML =
        '<a href="mailto:' + email + '">' + email + "</a>";
    }
  })();

  function escapeHtml(str) {
    var div = document.createElement("div");
    div.textContent = str;
    return div.innerHTML;
  }

  // ── Общие брони через Google-таблицу ──────────────────────────
  function getCachedRemote() {
    try {
      var raw = localStorage.getItem(REMOTE_CACHE_KEY);
      if (!raw) return [];
      var parsed = JSON.parse(raw);
      return Object.prototype.toString.call(parsed) === "[object Array]" ? parsed : [];
    } catch (e) { return []; }
  }

  function setCachedRemote(list) {
    try { localStorage.setItem(REMOTE_CACHE_KEY, JSON.stringify(list)); } catch (e) {}
  }

  // Строки таблицы (Имя, Дата, Время, Тариф, Телефон, Комментарий) → брони.
  function rowsToBookings(rows) {
    function cellText(c) {
      if (!c || c.v == null) return "";
      return typeof c.v === "string" ? c.v : String(c.v);
    }
    // Google может сохранить «09:00» как дату-время: "Date(1899,11,30,9,0,0)".
    function gvizDateParts(s) {
      var m = /^Date\((\d+),(\d+),(\d+),(\d+),(\d+)/.exec(s);
      return m ? { y: +m[1], mo: +m[2], d: +m[3], h: +m[4], mi: +m[5] } : null;
    }
    function timeKey(s) {
      var p = gvizDateParts(s);
      if (!p) return s;
      return String(p.h).padStart(2, "0") + ":" + String(p.mi).padStart(2, "0");
    }
    function dateISO(s) {
      var p = gvizDateParts(s);
      if (!p) return s;
      if (p.y === 1899 && p.mo === 11 && p.d === 30) return ""; // только время
      return p.y + "-" + String(p.mo + 1).padStart(2, "0") + "-" + String(p.d).padStart(2, "0");
    }

    var out = [];
    rows.forEach(function (r) {
      var cells = (r && r.c) || [];
      var name = cellText(cells[0]).trim();
      var date = dateISO(cellText(cells[1])).trim();
      var time = timeKey(cellText(cells[2])).trim();
      if (!name && !date && !time) return;
      out.push({
        name: name,
        date: date,
        timeKey: time,
        time: time,
        tour: cellText(cells[3]),
        phone: cellText(cells[4]),
        message: cellText(cells[5])
      });
    });
    return out;
  }

  // Загрузка всех броней из Google-таблицы (JSONP, без CORS).
  function loadRemoteBookings(callback) {
    callback = callback || function () {};
    var url = "https://docs.google.com/spreadsheets/d/" + SHEET_ID + "/gviz/tq?tqx=out:json&t=" + Date.now();
    var s = document.createElement("script");
    s.async = true;

    function cleanup() {
      window.clearTimeout(timer);
      if (s.parentNode) s.parentNode.removeChild(s);
      try { delete window.google.visualization.Query.setResponse; } catch (e) {}
    }

    var timer = window.setTimeout(function () { cleanup(); callback([]); }, 8000);

    window.google = window.google || {};
    window.google.visualization = window.google.visualization || {};
    window.google.visualization.Query = window.google.visualization.Query || {};
    window.google.visualization.Query.setResponse = function (resp) {
      var rows = [];
      try {
        if (resp && resp.status === "ok" && resp.table && resp.table.rows) {
          rows = resp.table.rows;
        }
      } catch (e) {}
      cleanup();
      callback(rowsToBookings(rows));
    };
    s.onerror = function () { cleanup(); callback([]); };
    s.src = url;
    document.head.appendChild(s);
  }

  // Все брони: локальный список + общие из таблицы (кэш).
  function getAllBookings() {
    return getBookings().concat(getCachedRemote());
  }

  // Запись брони в Google-таблицу (web app, token). Ошибка некритична:
  // письмо на почту всё равно уходит через Web3Forms.
  function sendToSheet(data) {
    try {
      fetch(SHEET_WEB_APP, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify(data)
      }).catch(function () {});
    } catch (e) {}
  }

  // Чтение броней из localStorage (общий ключ со страницей броней).
  function getBookings() {
    try {
      var raw = localStorage.getItem("alligator_bookings");
      if (!raw) return [];
      var parsed = JSON.parse(raw);
      return Object.prototype.toString.call(parsed) === "[object Array]" ? parsed : [];
    } catch (e) {
      return [];
    }
  }

  // Нормализует дату брони к YYYY-MM-DD (ISO или русская дата).
  function bookingISODate(b) {
    if (b.dateISO) return b.dateISO;
    if (!b.date) return "";
    var ru = /^(\d{1,2})\s+([а-яё]+)\s+(\d{4})/i.exec(String(b.date).trim());
    if (!ru) return b.date;
    var months = {
      "января":0,"февраля":1,"марта":2,"апреля":3,"мая":4,"июня":5,
      "июля":6,"августа":7,"сентября":8,"октября":9,"ноября":10,"декабря":11
    };
    var m = months[ru[2].toLowerCase()];
    if (m === undefined) return b.date;
    var dd = new Date(Number(ru[3]), m, Number(ru[1]));
    if (isNaN(dd.getTime())) return b.date;
    return dd.getFullYear() + "-" + String(dd.getMonth() + 1).padStart(2, "0") + "-" + String(dd.getDate()).padStart(2, "0");
  }

  // Занят ли слот (дата в формате YYYY-MM-DD + ключ времени), с учётом старых записей.
  function isSlotBusy(dateISO, timeKey) {
    var list = getAllBookings();
    for (var i = 0; i < list.length; i++) {
      var b = list[i];
      var bDate = bookingISODate(b);
      var bTime = b.timeKey || b.time || "";
      if (bDate === dateISO && bTime === timeKey) return true;
    }
    return false;
  }

  // Сохранение брони в localStorage: страница «Брони» (brony.html) читает
  // тот же ключ и показывает список. Данные остаются в браузере, где
  // была отправлена заявка.
  function saveBooking(booking) {
    try {
      var key = "alligator_bookings";
      var list = [];
      var raw = localStorage.getItem(key);
      if (raw) {
        var parsed = JSON.parse(raw);
        if (Object.prototype.toString.call(parsed) === "[object Array]") list = parsed;
      }
      list.unshift(booking);
      localStorage.setItem(key, JSON.stringify(list));
    } catch (e) {
      // localStorage может быть недоступен (приватный режим и т.п.) —
      // отправка на Web3Forms при этом всё равно работает.
    }
  }

  // Форма «Оставить отзыв»: отправка на Web3Forms (письмо владельцу),
  // публикация — после модерации вручную.
  (function () {
    var reviewForm = document.getElementById("reviewForm");
    var reviewStatus = document.getElementById("reviewStatus");
    if (!reviewForm || !reviewStatus) return;

    function setFieldState(input, invalid) {
      var field = input.closest(".field");
      if (!field) return;
      field.classList.toggle("invalid", invalid);
    }
    function clearError(input) {
      input.addEventListener("input", function () { setFieldState(input, false); });
    }
    clearError(reviewForm.elements.name);
    clearError(reviewForm.elements.message);

    reviewForm.addEventListener("submit", function (event) {
      event.preventDefault();
      reviewStatus.className = "form-status";
      reviewStatus.innerHTML = "";

      var valid = true;
      var nameEl = reviewForm.elements.name;
      var msgEl = reviewForm.elements.message;
      if (!nameEl.value.trim()) { setFieldState(nameEl, true); valid = false; }
      if (!msgEl.value.trim()) { setFieldState(msgEl, true); valid = false; }
      if (!valid) return;

      var botcheck = reviewForm.elements.botcheck;
      var payload = {
        access_key: "0e521ec0-e231-477b-b11c-6382da8088a9",
        subject: "Отзыв с сайта: " + nameEl.value.trim(),
        "Тип": "Отзыв",
        "Имя": nameEl.value.trim(),
        "Формат прогулки": reviewForm.elements.route && reviewForm.elements.route.value
          ? reviewForm.elements.route.options[reviewForm.elements.route.selectedIndex].text
          : "-",
        "Сообщение": msgEl.value.trim()
      };
      if (botcheck && botcheck.checked) payload.botcheck = botcheck.checked;

      var submitBtn = reviewForm.querySelector("button[type=submit]");
      submitBtn.disabled = true;
      var originalText = submitBtn.textContent;
      submitBtn.textContent = "Отправляем…";

      fetch("https://api.web3forms.com/submit", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Accept": "application/json"
        },
        body: JSON.stringify(payload)
      })
        .then(function (res) {
          return res.json().catch(function () { return {}; }).then(function (data) {
            if (!res.ok || !data.success) throw new Error("submit failed");
          });
        })
        .then(function () {
          reviewStatus.className = "form-status ok";
          reviewStatus.innerHTML = "Спасибо за отзыв! Он отправлен и появится на сайте после модерации.";
          reviewForm.reset();
        })
        .catch(function () {
          reviewStatus.className = "form-status ok";
          reviewStatus.innerHTML = "Не удалось отправить отзыв. Попробуйте ещё раз или напишите нам напрямую.";
        })
        .finally(function () {
          submitBtn.disabled = false;
          submitBtn.textContent = originalText;
        });
    });
  })();

  // Карусель отзывов: автопрокрутка, стрелки, точки, пауза при наведении.
  (function () {
    var track = document.getElementById("reviewsTrack");
    var prevBtn = document.getElementById("reviewsPrev");
    var nextBtn = document.getElementById("reviewsNext");
    var dotsWrap = document.getElementById("reviewsDots");
    if (!track || track.children.length === 0) return;

    var slides = Array.prototype.slice.call(track.children);
    var index = 0;
    var timer = null;
    var reduceMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    var INTERVAL = 5000;
    var paused = false;

    function show(i) {
      index = (i + slides.length) % slides.length;
      slides.forEach(function (slide, n) {
        slide.style.display = n === index ? "block" : "none";
      });
      if (dotsWrap) {
        var dots = dotsWrap.querySelectorAll("button");
        dots.forEach(function (d, n) {
          d.classList.toggle("active", n === index);
          d.setAttribute("aria-selected", n === index ? "true" : "false");
        });
      }
    }

    function buildDots() {
      if (!dotsWrap) return;
      dotsWrap.innerHTML = "";
      slides.forEach(function (_, n) {
        var btn = document.createElement("button");
        btn.type = "button";
        btn.setAttribute("role", "tab");
        btn.setAttribute("aria-label", "Отзыв " + (n + 1));
        btn.setAttribute("aria-selected", n === 0 ? "true" : "false");
        btn.addEventListener("click", function () {
          show(n);
          start();
        });
        dotsWrap.appendChild(btn);
      });
      show(0);
    }

    function next() { show(index + 1); }
    function prev() { show(index - 1); }

    function start() {
      if (reduceMotion || slides.length < 2) return;
      stop();
      timer = setInterval(function () {
        if (!paused) next();
      }, INTERVAL);
    }
    function stop() {
      if (timer) { clearInterval(timer); timer = null; }
    }

    if (prevBtn) prevBtn.addEventListener("click", function () { prev(); start(); });
    if (nextBtn) nextBtn.addEventListener("click", function () { next(); start(); });

    var wrap = track.parentElement;
    if (wrap && !reduceMotion) {
      wrap.addEventListener("mouseenter", function () { paused = true; });
      wrap.addEventListener("mouseleave", function () { paused = false; });
      wrap.addEventListener("focusin", function () { paused = true; });
      wrap.addEventListener("focusout", function () { paused = false; });
    }

    buildDots();
    start();
  })();
})();
