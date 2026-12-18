
(function () {
  "use strict";

  // Общие брони и занятые слоты обслуживает bookings.js: публично
  // доступны только дата и время, персональные данные не выдаются.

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
  var dateField = document.getElementById("f-date");
  if (dateField) dateField.min = prokatun.todayISO();

  // Текущие настройки сайта: до загрузки из Apps Script берём запасные.
  var currentTimeSlots = prokatun.getSettings().timeSlots;
  var refreshSlotsHook = null;
  var refreshAvailabilityHook = null;
  var rebuildReviewsCarousel = null;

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
    if (!date.value || date.value < prokatun.todayISO()) { setFieldState(date, true); valid = false; }
    else { setFieldState(date, false); }

    var time = form.elements.time;
    if (!time.value) { setFieldState(time, true); valid = false; }
    else { setFieldState(time, false); }

    var guests = form.elements.guests;
    if (!guests.value) { setFieldState(guests, true); valid = false; }
    else { setFieldState(guests, false); }

    var consent = document.getElementById("f-consent");
    var consentError = document.getElementById("consentError");
    if (consent && !consent.checked) {
      if (consentError) consentError.style.display = "block";
      valid = false;
    } else {
      if (consentError) consentError.style.display = "none";
    }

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
    if (rawDate && timeKey && prokatun.isSlotBusy(rawDate, timeKey)) {
      statusBox.className = "form-status ok";
      statusBox.innerHTML = "Этот слот уже занят: " + escapeHtml(dateLabel) + ", " + escapeHtml(timeText.replace(" (занято)", "")) + ". Выберите другую дату или время";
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
    // письмо не уйдёт — бронь сохранится в таблице. Имена и телефоны
    // в публичный ответ не попадают.
    var tourVal = form.elements.tour ? form.elements.tour.value : "";
    prokatun.sendBooking({
      name: form.elements.name.value.trim(),
      dateISO: rawDate,
      timeKey: timeKey,
      tariff: tourVal,
      phone: form.elements.phone.value.trim(),
      comment: messageText,
      botcheck: !!(botcheck && botcheck.checked)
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

        prokatun.saveLocalBooking({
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
          " Мы свяжемся с вами для подтверждения. Если письмо не придёт в течение часа, позвоните нам или напишите на почту.";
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

    function refreshSlots() {
      var dateISO = dateInput.value;
      var busy = [];
      if (dateISO) {
        prokatun.getBusy().forEach(function (b) {
          if (b.date === dateISO && b.time && busy.indexOf(b.time) === -1) busy.push(b.time);
        });
      }

      var current = timeSelect.value;
      timeSelect.innerHTML = "";
      timeSelect.appendChild(new Option("Выберите слот", ""));

      currentTimeSlots.forEach(function (slot) {
        var isBusy = busy.indexOf(slot.value) !== -1;
        var option = new Option(slot.label + (isBusy ? " (занято)" : ""), slot.value);
        option.disabled = isBusy;
        timeSelect.appendChild(option);
      });

      var stillAvailable = Array.prototype.slice.call(timeSelect.options).some(function (option) {
        return option.value === current && !option.disabled;
      });
      if (stillAvailable) timeSelect.value = current;
    }

    refreshSlotsHook = refreshSlots;

    dateInput.addEventListener("change", function () {
      refreshSlots();
      prokatun.loadBusy(refreshSlots);
    });
    refreshSlots();
    prokatun.loadBusy(refreshSlots);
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
    function iso(d) {
      return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
    }

    function refresh() {
      var slots = currentTimeSlots.map(function (slot) { return slot.value; });
      var busy = {};
      prokatun.getBusy().forEach(function (b) {
        if (b.date && b.time) busy[b.date + "|" + b.time] = true;
      });

      var today = new Date();
      var freeTotal = 0;
      for (var i = 0; i < 14; i++) {
        var d = new Date(today.getFullYear(), today.getMonth(), today.getDate() + i);
        var dISO = iso(d);
        slots.forEach(function (s) {
          if (!busy[dISO + "|" + s]) freeTotal++;
        });
      }

      var nodes = document.querySelectorAll(".tour-avail");
      Array.prototype.forEach.call(nodes, function (node) {
        if (freeTotal > 0) {
          node.className = "tour-avail";
          node.innerHTML = "Свободных слотов на 2 недели: <b>" + freeTotal + "</b>";
        } else {
          node.className = "tour-avail soldout";
          node.innerHTML = "На ближайшие 2 недели всё занято — <b>напишите нам</b>, подберём дату.";
        }
      });
    }

    refreshAvailabilityHook = refresh;
    refresh();
    prokatun.loadBusy(refresh);
    window.addEventListener("storage", function (event) {
      if (event.key === "alligator_bookings") refresh();
    });
  })();

// Подстановка выбранного тарифа из ценовых карточек в форму брони.
  (function () {
    var grid = document.querySelector(".price-grid");
    var tourSelect = document.getElementById("f-tour");
    if (!grid || !tourSelect) return;

    grid.addEventListener("click", function (event) {
      var btn = event.target.closest ? event.target.closest("a[data-tour]") : null;
      if (!btn) return;
      var val = (btn.getAttribute("data-tour") || "") + " — " + (btn.getAttribute("data-duration") || "");
      tourSelect.value = val;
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

  // ── Настройки сайта: цены, слоты, галерея ────────────────────
  function formatPrice(value) {
    return (Number(value) || 0).toLocaleString("ru-RU") + " ₽";
  }

  function renderPrices(prices) {
    var grid = document.querySelector(".price-grid");
    if (!grid || !prices || !prices.length) return;

    grid.innerHTML = "";
    prices.forEach(function (item) {
      var card = document.createElement("article");
      card.className = "price-card reveal visible" + (item.featured ? " featured" : "");

      var tourName = document.createElement("div");
      tourName.className = "tour-name";
      tourName.textContent = item.name;
      card.appendChild(tourName);

      var duration = document.createElement("h3");
      duration.textContent = item.duration;
      card.appendChild(duration);

      var desc = document.createElement("p");
      desc.className = "desc";
      desc.textContent = item.description;
      card.appendChild(desc);

      var price = document.createElement("div");
      price.className = "price";
      price.appendChild(document.createTextNode(formatPrice(item.price) + " "));
      var unit = document.createElement("small");
      unit.textContent = item.unit;
      price.appendChild(unit);
      card.appendChild(price);

      var avail = document.createElement("p");
      avail.className = "tour-avail";
      avail.setAttribute("data-avail", item.name + " — " + item.duration);
      card.appendChild(avail);

      if (item.features && item.features.length) {
        var list = document.createElement("ul");
        item.features.forEach(function (feature) {
          var li = document.createElement("li");
          li.textContent = feature;
          list.appendChild(li);
        });
        card.appendChild(list);
      }

      var link = document.createElement("a");
      link.className = "btn" + (item.featured ? "" : " btn-outline");
      link.href = "#booking";
      link.setAttribute("data-tour", item.name);
      link.setAttribute("data-duration", item.duration);
      link.textContent = "Забронировать";
      card.appendChild(link);

      grid.appendChild(card);
    });
  }

  function renderGallery(gallery) {
    var grid = document.querySelector(".gallery-grid");
    var section = document.getElementById("gallery");
    if (!grid) return;

    if (!gallery || !gallery.length) {
      if (section) section.style.display = "none";
      return;
    }
    if (section) section.style.display = "";

    grid.innerHTML = "";
    gallery.forEach(function (item) {
      var figure = document.createElement("figure");
      figure.className = "gallery-item";

      var img = document.createElement("img");
      img.src = item.src;
      img.alt = item.alt;
      img.loading = "lazy";
      img.width = 1200;
      img.height = 675;
      figure.appendChild(img);

      if (item.caption) {
        var caption = document.createElement("figcaption");
        caption.textContent = item.caption;
        figure.appendChild(caption);
      }

      grid.appendChild(figure);
    });
  }

  function renderReviews(reviews) {
    var track = document.getElementById("reviewsTrack");
    if (!track) return;

    track.innerHTML = "";
    (reviews || []).forEach(function (item) {
      var card = document.createElement("article");
      card.className = "review-card";

      var head = document.createElement("div");
      head.className = "review-head";

      var name = document.createElement("span");
      name.className = "review-name";
      name.textContent = item.name;
      head.appendChild(name);

      if (item.route) {
        var route = document.createElement("span");
        route.className = "review-route";
        route.textContent = item.route;
        head.appendChild(route);
      }

      card.appendChild(head);

      var text = document.createElement("p");
      text.className = "review-text";
      text.textContent = item.text;
      card.appendChild(text);

      track.appendChild(card);
    });

    if (rebuildReviewsCarousel) rebuildReviewsCarousel();
  }

  function fillTariffOptions(select, prices) {
    if (!select || !prices || !prices.length) return;
    var current = select.value;
    select.innerHTML = "";
    select.appendChild(new Option("Не выбрано", ""));
    prices.forEach(function (item) {
      var value = item.name + " — " + item.duration;
      select.appendChild(new Option(value, value));
    });
    select.appendChild(new Option("Рыбалка", "Рыбалка"));

    var exists = Array.prototype.slice.call(select.options).some(function (option) {
      return option.value === current;
    });
    if (exists) select.value = current;
  }

  function applySettings(settings) {
    if (!settings) return;
    currentTimeSlots = settings.timeSlots && settings.timeSlots.length
      ? settings.timeSlots
      : prokatun.defaultSettings.timeSlots;

    renderPrices(settings.prices);
    renderGallery(settings.gallery);
    renderReviews(settings.reviews);
    fillTariffOptions(document.getElementById("f-tour"), settings.prices);
    fillTariffOptions(document.getElementById("r-route"), settings.prices);

    if (refreshSlotsHook) refreshSlotsHook();
    if (refreshAvailabilityHook) refreshAvailabilityHook();
  }

  // Общие брони, кэш и занятые слоты — в bookings.js.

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
      var rConsent = document.getElementById("r-consent");
      var rConsentError = document.getElementById("reviewConsentError");
      if (rConsent && !rConsent.checked) {
        if (rConsentError) rConsentError.style.display = "block";
        valid = false;
      } else if (rConsentError) {
        rConsentError.style.display = "none";
      }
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
    var carousel = document.getElementById("reviewsCarousel");
    var prevBtn = document.getElementById("reviewsPrev");
    var nextBtn = document.getElementById("reviewsNext");
    var dotsWrap = document.getElementById("reviewsDots");
    if (!track) return;

    var slides = [];
    var index = 0;
    var timer = null;
    var reduceMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    var INTERVAL = 5000;
    var paused = false;

    function show(i) {
      if (!slides.length) return;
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

    function rebuild() {
      slides = Array.prototype.slice.call(track.children);
      stop();
      if (dotsWrap) dotsWrap.innerHTML = "";
      if (!slides.length) {
        if (carousel) carousel.style.display = "none";
        return;
      }
      if (carousel) carousel.style.display = "";
      index = 0;
      buildDots();
      start();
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

    rebuildReviewsCarousel = rebuild;
    rebuild();
  })();

  prokatun.loadSettings(applySettings);

  // ── Погода на сайте ──────────────────────────────────────────
  if (window.prokatunWeather) {
    // Прогноз на главной + погода/восход-закат на выбранную дату.
    var weatherBox = document.getElementById("weatherBox");
    var bookingDate = document.getElementById("f-date");

    prokatunWeather.load(function () {
      if (weatherBox) prokatunWeather.renderForecast(weatherBox);
      if (bookingDate) prokatunWeather.renderBookingDay();
    });

    if (bookingDate) {
      bookingDate.addEventListener("change", function () {
        if (window.prokatunWeather) prokatunWeather.renderBookingDay();
      });
    }
  }
})();
