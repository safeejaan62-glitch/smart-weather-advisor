(() => {
  "use strict";

  const API = "api/index.php";
  const STORAGE = {
    location: "fieldwise.location.v1",
    alerts: "fieldwise.alerts.v1",
    sound: "fieldwise.sound.v1",
    notifications: "fieldwise.browser-notifications.v1",
    seen: "fieldwise.alerts-seen.v1",
  };
  const WEATHER_FIELDS = "temperature_2m,relative_humidity_2m,apparent_temperature,is_day,precipitation,rain,showers,weather_code,wind_speed_10m,wind_direction_10m";
  const WMO = {
    0: ["Clear sky", "sun"], 1: ["Mainly clear", "sun"], 2: ["Partly cloudy", "cloud-sun"],
    3: ["Overcast", "cloud"], 45: ["Foggy", "cloud-fog"], 48: ["Depositing rime fog", "cloud-fog"],
    51: ["Light drizzle", "cloud-drizzle"], 53: ["Drizzle", "cloud-drizzle"], 55: ["Dense drizzle", "cloud-drizzle"],
    56: ["Freezing drizzle", "cloud-snow"], 57: ["Heavy freezing drizzle", "cloud-snow"],
    61: ["Slight rain", "cloud-rain"], 63: ["Moderate rain", "cloud-rain"], 65: ["Heavy rain", "cloud-rain"],
    66: ["Freezing rain", "cloud-snow"], 67: ["Heavy freezing rain", "cloud-snow"],
    71: ["Slight snowfall", "cloud-snow"], 73: ["Moderate snowfall", "cloud-snow"], 75: ["Heavy snowfall", "cloud-snow"],
    77: ["Snow grains", "cloud-snow"], 80: ["Rain showers", "cloud-rain"], 81: ["Moderate showers", "cloud-rain"],
    82: ["Heavy showers", "cloud-rain"], 85: ["Snow showers", "cloud-snow"], 86: ["Heavy snow showers", "cloud-snow"],
    95: ["Thunderstorm", "cloud-lightning"], 96: ["Thunderstorm with hail", "cloud-lightning"],
    99: ["Severe thunderstorm", "cloud-lightning"],
  };

  const state = {
    csrf: "",
    user: null,
    location: null,
    weather: null,
    fields: [],
    fieldWeather: new Map(),
    currentFieldAlerts: [],
    alerts: [],
    charts: [],
    activePage: "overview",
    locationLoading: false,
    defaultWeatherPromise: null,
    requestSequence: 0,
    refreshTimer: null,
    browserNotifications: localStorage.getItem(STORAGE.notifications) === "true",
    sound: localStorage.getItem(STORAGE.sound) === "true",
  };

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char]);
  const num = (value, digits = 0) => Number.isFinite(Number(value)) ? Number(value).toFixed(digits) : "—";
  const dateLabel = (value, options = { weekday: "short", month: "short", day: "numeric" }) =>
    new Intl.DateTimeFormat(undefined, options).format(new Date(value));
  const hourLabel = (value) => new Intl.DateTimeFormat(undefined, { hour: "numeric" }).format(new Date(value));
  const currentWeather = () => state.weather?.current;
  const readStoredArray = (key) => {
    try {
      const value = JSON.parse(localStorage.getItem(key) || "[]");
      return Array.isArray(value) ? value : [];
    } catch {
      localStorage.removeItem(key);
      return [];
    }
  };

  function icon(name, extra = "") {
    return `<i data-lucide="${esc(name)}" ${extra}></i>`;
  }

  function refreshIcons() {
    $$("i[data-lucide]").forEach((placeholder) => {
      const name = placeholder.dataset.lucide;
      if (!/^[a-z0-9-]+$/.test(name || "")) return;
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("viewBox", "0 0 24 24");
      svg.setAttribute("aria-hidden", "true");
      const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
      use.setAttribute("href", `/assets/icons/sprite.svg#${name}`);
      svg.append(use);
      placeholder.replaceWith(svg);
    });
  }

  function showToast(title, message, iconName = "check-circle-2") {
    const region = $("#toast-region");
    const toast = document.createElement("div");
    toast.className = "toast";
    toast.innerHTML = `${icon(iconName)}<span><strong>${esc(title)}</strong>${esc(message)}</span>`;
    region.append(toast);
    refreshIcons();
    window.setTimeout(() => toast.remove(), 4800);
  }

  async function api(action, options = {}) {
    const method = options.method || "GET";
    const url = `${API}?action=${encodeURIComponent(action)}${options.query ? `&${options.query}` : ""}`;
    const response = await fetch(url, {
      method,
      credentials: "same-origin",
      headers: {
        Accept: "application/json",
        ...(method !== "GET" ? { "Content-Type": "application/json", "X-CSRF-Token": state.csrf } : {}),
      },
      ...(method !== "GET" ? { body: JSON.stringify(options.body || {}) } : {}),
    });
    let payload;
    try { payload = await response.json(); }
    catch { throw new Error("The server returned an unreadable response."); }
    if (!response.ok) {
      if (response.status === 401 && action !== "login") {
        state.user = null;
        showPublicPage();
        showToast("Session expired", "Sign in again to continue to your workspace.", "lock-keyhole");
      }
      throw new Error(payload.error || "The request could not be completed.");
    }
    return payload;
  }

  async function getSession() {
    const result = await api("session");
    state.csrf = result.csrfToken;
    if (result.authenticated) {
      state.user = result.user;
      showWorkspace();
    }
  }

  function showPublicPage() {
    $("#workspace").classList.add("hidden");
    $("#site-header").classList.remove("hidden");
    $("#site-header").classList.remove("workspace-active");
    $$(".site-header .public-nav, .site-header .header-actions").forEach((el) => el.classList.remove("hidden"));
    $$("main, .site-footer").forEach((el) => el.classList.remove("hidden"));
    $("#workspace-open").classList.toggle("hidden", !state.user);
    $("#login-open").classList.toggle("hidden", Boolean(state.user));
    if (!["#home", "#about", "#features", "#how-it-works", "#contact"].includes(location.hash)) {
      history.replaceState(null, "", "#home");
    }
  }

  function showWorkspace() {
    $("#workspace").classList.remove("hidden");
    $("#site-header").classList.add("hidden");
    $$("main, .site-footer").forEach((el) => el.classList.add("hidden"));
    $("#login-modal").classList.add("hidden");
    document.body.classList.remove("modal-open");
    const email = state.user?.email || "Administrator";
    const letter = email.charAt(0).toUpperCase();
    $("#sidebar-user-name").textContent = email;
    $("#sidebar-avatar").textContent = letter;
    $("#top-avatar").textContent = letter;
    $("#current-date").textContent = new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric" }).format(new Date());
    const hashPage = location.hash.replace("#", "");
    state.activePage = ["overview", "weather", "forecast", "advisor", "fields", "analytics", "notifications", "settings"].includes(hashPage) ? hashPage : "overview";
    renderPage();
    if (!state.fields.length) loadFields();
    if (!state.weather) loadDefaultWeather();
  }

  function openLogin() {
    $("#login-modal").classList.remove("hidden");
    document.body.classList.add("modal-open");
    $("#login-error").classList.add("hidden");
    window.setTimeout(() => $('[name="email"]', $("#login-form"))?.focus(), 30);
  }

  function closeLogin() {
    $("#login-modal").classList.add("hidden");
    document.body.classList.remove("modal-open");
  }

  function weatherDetails(code) {
    return WMO[Number(code)] || ["Weather conditions", "cloud"];
  }

  function setLocationLabel(locationInfo) {
    if (!locationInfo) return;
    state.location = {
      name: locationInfo.name,
      region: locationInfo.admin1 || "",
      country: locationInfo.country || "",
      latitude: Number(locationInfo.latitude),
      longitude: Number(locationInfo.longitude),
    };
    $("#current-location-label").textContent = state.location.name + (state.location.country ? `, ${state.location.country}` : "");
    localStorage.setItem(STORAGE.location, JSON.stringify(state.location));
  }

  async function geocode(query) {
    const response = await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(query)}&count=7&language=en&format=json`);
    if (!response.ok) throw new Error("Location search is temporarily unavailable.");
    const payload = await response.json();
    if (!Array.isArray(payload.results) || !payload.results.length) throw new Error("No matching places found. Try a nearby town or city.");
    return payload.results;
  }

  async function getForecast(latitude, longitude) {
    const params = new URLSearchParams({
      latitude: String(latitude),
      longitude: String(longitude),
      current: WEATHER_FIELDS,
      hourly: "temperature_2m,relative_humidity_2m,precipitation_probability,precipitation,wind_speed_10m,weather_code",
      daily: "weather_code,temperature_2m_max,temperature_2m_min,sunrise,sunset,precipitation_sum,precipitation_probability_max,wind_speed_10m_max",
      forecast_days: "7",
      timezone: "auto",
      wind_speed_unit: "kmh",
    });
    const response = await fetch(`https://api.open-meteo.com/v1/forecast?${params}`);
    if (!response.ok) throw new Error(response.status === 429 ? "The weather service is busy. Please try again shortly." : "Could not load the forecast for this location.");
    const payload = await response.json();
    if (!payload.current || !payload.daily || !payload.hourly) throw new Error("The weather service returned incomplete forecast data.");
    return payload;
  }

  async function selectLocation(place, { quiet = false } = {}) {
    const requestId = ++state.requestSequence;
    const changed = !state.location
      || Math.abs(Number(state.location.latitude) - Number(place.latitude)) > 0.0001
      || Math.abs(Number(state.location.longitude) - Number(place.longitude)) > 0.0001;
    setLocationLabel(place);
    state.locationLoading = true;
    state.weatherError = "";
    if (changed) {
      state.weather = null;
      if (state.user) renderPage();
    }
    try {
      const forecast = await getForecast(place.latitude, place.longitude);
      if (requestId !== state.requestSequence) return;
      state.weather = forecast;
      state.weatherFetchedAt = Date.now();
      state.locationLoading = false;
      renderHeroWeather();
      renderPage();
      processAlerts();
      updateWeatherEnvironment();
      if (!quiet) showToast("Location updated", `Showing the forecast for ${place.name}.`);
    } catch (error) {
      if (requestId !== state.requestSequence) return;
      state.locationLoading = false;
      state.weatherError = error.message;
      renderHeroWeather();
      renderPage();
      if (!quiet) showToast("Weather unavailable", error.message, "cloud-off");
    }
  }

  async function loadDefaultWeather() {
    if (state.weather) return;
    if (state.defaultWeatherPromise) return state.defaultWeatherPromise;
    state.locationLoading = true;
    state.defaultWeatherPromise = (async () => {
      try {
        const saved = JSON.parse(localStorage.getItem(STORAGE.location) || "null");
        if (saved && Number.isFinite(saved.latitude) && Number.isFinite(saved.longitude)) {
          await selectLocation(saved, { quiet: true });
          return;
        }
      } catch {
        localStorage.removeItem(STORAGE.location);
      }
      try {
        const places = await geocode("Nairobi");
        await selectLocation(places[0], { quiet: true });
      } catch (error) {
        state.locationLoading = false;
        showWeatherUnavailable(error.message);
      }
    })();
    try { await state.defaultWeatherPromise; }
    finally { state.defaultWeatherPromise = null; }
  }

  function renderHeroWeather() {
    const current = currentWeather();
    if (!current) {
      if (state.weatherError) {
        $("#hero-location").textContent = state.location?.name || "Your location";
        $("#hero-condition").textContent = "Live forecast unavailable";
        $(".weather-live").innerHTML = `<span class="live-dot"></span> FORECAST UNAVAILABLE`;
        refreshIcons();
      }
      return;
    }
    const [condition] = weatherDetails(current.weather_code);
    $("#hero-location").textContent = state.location ? [state.location.name, state.location.country].filter(Boolean).join(", ") : "Your location";
    $("#hero-temperature").innerHTML = `${Math.round(current.temperature_2m)}<span>°</span>`;
    $("#hero-condition").textContent = condition;
    const dailyRain = state.weather.daily.precipitation_probability_max?.[0];
    $("#hero-rain").textContent = `${Math.round(dailyRain ?? 0)}%`;
    $("#hero-wind").textContent = num(current.wind_speed_10m);
    $(".weather-live").innerHTML = `<span class="live-dot"></span> ${state.weatherError ? "LAST FORECAST" : "LIVE FORECAST"}`;
  }

  function pageHeader(kicker, title, subtitle, action = "") {
    return `<div class="page-heading"><div><div class="eyebrow-small">${esc(kicker)}</div><h1>${esc(title)}</h1><p>${esc(subtitle)}</p></div>${action}</div>`;
  }

  function weatherPanel() {
    const current = currentWeather();
    if (!current) {
      if (state.locationLoading) return `<div class="weather-skeleton" aria-label="Loading weather"></div>`;
      return `<div class="empty-state"><span>${icon("cloud-off")}</span><h3>Weather data is unavailable</h3><p>${esc(state.weatherError || "Check your internet connection and retry your forecast.")}</p><button class="button button-green workspace-btn" data-action="retry-weather">Try again ${icon("rotate-cw")}</button></div>`;
    }
    const [condition, conditionIcon] = weatherDetails(current.weather_code);
    const today = state.weather.daily;
    const dateIndex = Math.max(0, today.time.findIndex((date) => date === current.time.slice(0, 10)));
    const sunrise = today.sunrise[dateIndex];
    const sunset = today.sunset[dateIndex];
    const weatherTone = Number(current.weather_code) >= 51 ? "rainy" : Number(current.weather_code) >= 2 ? "cloudy" : "sunny";
    const locationText = state.location ? [state.location.name, state.location.country].filter(Boolean).join(", ") : "Current location";
    const rainProbability = today.precipitation_probability_max?.[dateIndex] ?? 0;
    const weatherMarkup = `<section class="weather-hero-panel">
      <div class="weather-hero-copy"><div class="eyebrow-small">CURRENT CONDITIONS</div><h2>${esc(locationText)}</h2><p>As of ${esc(hourLabel(current.time))} local time · ${state.weatherError ? `Refresh unavailable · last updated ${esc(new Date(state.weatherFetchedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }))}` : `Updated ${esc(new Date(state.weatherFetchedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }))}`}</p></div>
      <div class="current-temp-block"><span class="current-temp">${Math.round(current.temperature_2m)}<sup>°</sup></span><span class="weather-condition-icon ${weatherTone}">${icon(conditionIcon)}</span></div>
      <div class="weather-hero-meta"><span>${esc(condition)}<b>${Math.round(current.apparent_temperature)}° feels like</b></span><i></i><span>Rain chance<b>${Math.round(rainProbability)}%</b></span></div>
    </section>
    <div class="stat-grid">
      ${statCard("Humidity", `${num(current.relative_humidity_2m)}%`, "droplets", "Relative humidity")}
      ${statCard("Wind speed", `${num(current.wind_speed_10m)}<small>km/h</small>`, "wind", `${num(current.wind_direction_10m)}° direction`)}
      ${statCard("Rainfall", `${num(current.precipitation, 1)}<small>mm</small>`, "cloud-rain", "Current precipitation")}
      ${statCard("Rain probability", `${Math.round(rainProbability)}<small>%</small>`, "cloud-drizzle", "Today's forecast")}
    </div>
    <div class="dashboard-grid">
      <section class="panel"><div class="panel-heading"><div><h3>Coming up today</h3><p>Hourly forecast from Open-Meteo</p></div><a class="text-link" href="#forecast">Full forecast ${icon("arrow-right")}</a></div>${renderHourly()}</section>
      <section class="panel"><div class="panel-heading"><div><h3>Daylight</h3><p>Local solar times</p></div>${icon("sun")}</div><div class="sun-times"><div class="sun-time">${icon("sunrise")}<div><span>Sunrise</span><strong>${sunrise ? esc(new Date(sunrise).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })) : "—"}</strong></div></div><div class="sun-time">${icon("sunset")}<div><span>Sunset</span><strong>${sunset ? esc(new Date(sunset).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })) : "—"}</strong></div></div></div></section>
    </div>`;
    return weatherMarkup;
  }

  function statCard(label, value, iconName, hint) {
    return `<article class="stat-card"><div class="stat-card-top"><span>${esc(label)}</span><span class="stat-icon">${icon(iconName)}</span></div><strong>${value}</strong><small>${esc(hint)}</small></article>`;
  }

  function renderHourly() {
    const hourly = state.weather?.hourly;
    if (!hourly) return "";
    const now = new Date();
    let start = hourly.time.findIndex((value) => new Date(value) >= now);
    if (start < 0) start = 0;
    return `<div class="hourly-strip">${hourly.time.slice(start, start + 6).map((time, index) => {
      const i = start + index;
      const [, iconName] = weatherDetails(hourly.weather_code[i]);
      return `<div class="hourly-item"><span>${i === start ? "Now" : esc(hourLabel(time))}</span>${icon(iconName)}<strong>${Math.round(hourly.temperature_2m[i])}°</strong><span class="rain-small">${Math.round(hourly.precipitation_probability[i] || 0)}%</span></div>`;
    }).join("")}</div>`;
  }

  function alertsForForecast(forecast, place, scope = "location") {
    if (!forecast || !place) return [];
    const { daily, hourly } = forecast;
    const alerts = [];
    const day = daily.time[0];
    const locationId = `${scope}:${Number(place.latitude).toFixed(2)},${Number(place.longitude).toFixed(2)}`;
    const placeName = place.name || "your field";
    const rainIndexes = hourly.time.map((time, i) => ({ time, rain: Number(hourly.precipitation[i] || 0), probability: Number(hourly.precipitation_probability[i] || 0), code: Number(hourly.weather_code[i] || 0) }))
      .filter((entry) => new Date(entry.time).getTime() > Date.now() && new Date(entry.time).getTime() < Date.now() + 24 * 60 * 60 * 1000 && (entry.rain >= 0.2 || entry.probability >= 55 || entry.code >= 95));
    if (rainIndexes.length) {
      const peak = rainIndexes.reduce((best, current) => current.rain > best.rain ? current : best, rainIndexes[0]);
      const expected = rainIndexes.reduce((sum, entry) => sum + entry.rain, 0);
      const type = peak.code >= 95 ? "storm" : expected >= 10 ? "heavy-rain" : "rain";
      const title = type === "storm" ? "Storm conditions forecast" : type === "heavy-rain" ? "Heavy rainfall forecast" : "Rain expected";
      alerts.push({ id: `${locationId}:${day}:${type}`, type, title, detail: `Rain is expected near ${placeName} ${dateLabel(peak.time, { hour: "numeric" })}. Forecast rainfall in the next 24 hours: ${expected.toFixed(1)} mm (${Math.max(...rainIndexes.map((e) => e.probability))}% peak probability). Avoid unnecessary irrigation and protect harvested crops.`, time: peak.time });
    }
    const maximum = Math.max(...daily.temperature_2m_max.slice(0, 2).map(Number));
    const minimum = Math.min(...daily.temperature_2m_min.slice(0, 2).map(Number));
    if (maximum >= 36 || minimum <= 3) {
      const type = maximum >= 36 ? "extreme-heat" : "extreme-cold";
      alerts.push({ id: `${locationId}:${day}:${type}`, type, title: maximum >= 36 ? "High temperatures forecast" : "Low temperatures forecast", detail: maximum >= 36 ? `Forecast highs near ${Math.round(maximum)}°C. Check soil moisture and monitor sensitive crops for heat stress.` : `Forecast lows near ${Math.round(minimum)}°C. Consider protection for temperature-sensitive crops.`, time: daily.time[0] });
    }
    const windMaximum = Math.max(...daily.wind_speed_10m_max.slice(0, 2).map(Number));
    if (windMaximum >= 45) {
      alerts.push({ id: `${locationId}:${day}:strong-wind`, type: "strong-wind", title: "Strong winds forecast", detail: `Wind gust exposure may be significant, with forecast speeds near ${Math.round(windMaximum)} km/h. Secure light structures and check support for tall crops.`, time: daily.time[0] });
    }
    return alerts;
  }

  function alertsForWeather() {
    return alertsForForecast(state.weather, state.location);
  }

  function processAlerts(fieldAlerts = null) {
    if (fieldAlerts) state.currentFieldAlerts = fieldAlerts;
    const currentAlerts = [...alertsForWeather(), ...state.currentFieldAlerts];
    const history = readStoredArray(STORAGE.alerts);
    const seen = new Set(readStoredArray(STORAGE.seen));
    const all = new Map([...currentAlerts, ...history].map((alert) => [alert.id, alert]));
    state.alerts = [...all.values()].sort((a, b) => new Date(b.time) - new Date(a.time));
    for (const alert of currentAlerts) {
      if (seen.has(alert.id)) continue;
      seen.add(alert.id);
      if (state.user) {
        showToast(alert.title, alert.detail, alert.type === "rain" || alert.type === "heavy-rain" ? "cloud-rain" : "triangle-alert");
        if (state.browserNotifications && "Notification" in window && Notification.permission === "granted") {
          new Notification(alert.title, { body: alert.detail, tag: alert.id, icon: "/assets/icons/fieldwise.svg" });
        }
        if (state.sound) playAlertTone();
      }
    }
    localStorage.setItem(STORAGE.seen, JSON.stringify([...seen].slice(-150)));
    localStorage.setItem(STORAGE.alerts, JSON.stringify(state.alerts.slice(0, 60)));
    const count = currentAlerts.length;
    $("#alert-count").textContent = String(count);
    $("#alert-count").classList.toggle("hidden", !count);
    $(".notification-pip").classList.toggle("hidden", !count);
    if (state.activePage === "notifications" || state.activePage === "overview") renderPage();
  }

  function playAlertTone() {
    try {
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      if (!AudioContext) return;
      const context = new AudioContext();
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = "sine";
      oscillator.frequency.value = 660;
      gain.gain.setValueAtTime(0.06, context.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, context.currentTime + 0.28);
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.start();
      oscillator.stop(context.currentTime + 0.28);
      oscillator.onended = () => context.close();
    } catch (error) { console.warn("The weather alert sound could not be played.", error); }
  }

  function updateWeatherEnvironment() {
    const code = Number(currentWeather()?.weather_code);
    const rain = [51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82, 95, 96, 99].includes(code);
    const cloudy = [3, 45, 48, 71, 73, 75, 77, 85, 86].includes(code) || (code >= 2 && !rain);
    document.body.dataset.weather = Number.isFinite(code) ? (rain ? "rain" : cloudy ? "cloudy" : "sunny") : "unknown";
    let layer = $(".rain-animation");
    if (!layer) {
      layer = document.createElement("div");
      layer.className = "rain-animation";
      layer.setAttribute("aria-hidden", "true");
      document.body.append(layer);
    }
    layer.classList.toggle("active", rain);
  }

  function overviewPage() {
    const displayName = state.user?.email?.split("@")[0] || "Administrator";
    const firstName = displayName.split(/[._-]/)[0];
    const current = currentWeather();
    const greeting = new Date().getHours() < 12 ? "Good morning" : new Date().getHours() < 17 ? "Good afternoon" : "Good evening";
    const location = state.location?.name || "your farm";
    const rainAlerts = [...alertsForWeather(), ...state.currentFieldAlerts];
    const notice = rainAlerts.length
      ? `<div class="rain-alert ${rainAlerts.some((a) => a.type === "heavy-rain" || a.type === "storm") ? "warning" : ""}"><span class="rain-alert-icon">${icon("cloud-rain")}</span><div><strong>${esc(rainAlerts[0].title)}</strong><p>${esc(rainAlerts[0].detail)}</p></div></div>`
      : `<div class="rain-alert"><span class="rain-alert-icon">${icon("cloud-sun")}</span><div><strong>No significant weather alerts right now</strong><p>We'll flag rain, temperature extremes, strong winds, and storms when forecast data indicates them.</p></div></div>`;
    const forecastSnippet = current ? `<section class="panel"><div class="panel-heading"><div><h3>Coming five days</h3><p>Forecast from Open-Meteo</p></div><a class="text-link" href="#forecast">View all ${icon("arrow-right")}</a></div>${forecastList(5)}</section>` : `<section class="panel"><div class="panel-heading"><div><h3>Forecast outlook</h3><p>Connect to live weather data to see your outlook</p></div></div></section>`;
    const advice = current ? advisorItems().slice(0, 2).map(adviceMarkup).join("") : `<div class="empty-state"><span>${icon("sprout")}</span><h3>Advice follows the forecast</h3><p>Select a location to get suggestions based on real weather conditions.</p></div>`;
    return `${pageHeader(`${greeting.toUpperCase()} / FIELDWISE`, `${greeting}, ${firstName}.`, `Here’s the weather picture for ${location} and a little help planning what comes next.`)}
      ${weatherPanel()}
      <div class="dashboard-grid" style="margin-top:14px"><section class="panel"><div class="panel-heading"><div><h3>Weather watch</h3><p>Forecast alerts for this location and saved fields</p></div><a class="text-link" href="#notifications">History ${icon("arrow-right")}</a></div>${notice}</section>${forecastSnippet}</div>
      <section class="panel" style="margin-top:14px"><div class="panel-heading"><div><h3>Field notes for today</h3><p>General guidance based on the current forecast</p></div><a class="text-link" href="#advisor">All advice ${icon("arrow-right")}</a></div><div class="advice-list">${advice}</div><p class="disclaimer">General guidance only. The right action depends on crop type, soil, growth stage, and local conditions.</p></section>`;
  }

  function forecastList(count) {
    const daily = state.weather?.daily;
    if (!daily) return `<p class="forecast-weather-note">A live forecast will appear once weather data is available.</p>`;
    return `<div class="forecast-days">${daily.time.slice(0, count).map((day, i) => {
      const [condition, iconName] = weatherDetails(daily.weather_code[i]);
      return `<div class="forecast-day"><span class="forecast-day-name">${i === 0 ? "Today" : esc(dateLabel(day))}</span>${icon(iconName)}<span class="day-condition">${esc(condition)}</span><span class="rain-chance">${Math.round(daily.precipitation_probability_max[i] || 0)}% rain</span><span class="day-temps">${Math.round(daily.temperature_2m_max[i])}° <span>${Math.round(daily.temperature_2m_min[i])}°</span></span></div>`;
    }).join("")}</div>`;
  }

  function forecastPage() {
    return `${pageHeader("PLAN AHEAD / WEATHER", "Five-day forecast", "A practical outlook for the next five days, refreshed from Open-Meteo.")}<section class="panel"><div class="panel-heading"><div><h3>${esc(state.location?.name || "Your location")} forecast</h3><p>Daily conditions, high and low temperatures, rain probability</p></div><button class="button button-outline workspace-btn" data-action="refresh-weather">${icon("rotate-cw")} Refresh forecast</button></div>${state.weather ? forecastList(5) : weatherPanel()}<p class="forecast-weather-note">Forecasts are estimates and can change. Check local conditions before making time-sensitive decisions.</p></section>
      ${state.weather ? `<div class="dashboard-grid" style="margin-top:14px"><section class="panel"><div class="panel-heading"><div><h3>Temperature outlook</h3><p>Daily high and low temperatures</p></div></div><div class="chart-wrap"><canvas id="forecast-temp-chart" class="chart-canvas" aria-label="Daily temperature forecast"></canvas></div></section><section class="panel"><div class="panel-heading"><div><h3>Rain outlook</h3><p>Forecast rain probability and amount</p></div></div><div class="chart-wrap"><canvas id="forecast-rain-chart" class="chart-canvas" aria-label="Rain forecast"></canvas></div></section></div>` : ""}`;
  }

  function weatherPage() {
    return `${pageHeader("RIGHT HERE / WEATHER", "Live weather", "Current conditions and the next hours in your selected location.", `<button class="button button-outline workspace-btn" data-action="locate">${icon("locate")} Use my location</button>`)}${weatherPanel()}`;
  }

  function predictionAverage(values) {
    if (!values.length) return null;
    const baseline = values.reduce((sum, value) => sum + value, 0) / values.length;
    const moving = [];
    for (let i = 0; i < values.length; i++) {
      const window = values.slice(Math.max(0, i - 2), Math.min(values.length, i + 3));
      moving.push(window.reduce((sum, value) => sum + value, 0) / window.length);
    }
    return { baseline, moving };
  }

  function advisorItems() {
    const current = currentWeather();
    if (!current || !state.weather) return [];
    const daily = state.weather.daily;
    const rainChance = Number(daily.precipitation_probability_max?.[0] || 0);
    const nextRain = Math.max(...state.weather.hourly.precipitation_probability.slice(0, 24).map(Number));
    const wind = Number(current.wind_speed_10m);
    const temperature = Number(current.temperature_2m);
    const code = Number(current.weather_code);
    const entries = [];
    if (nextRain >= 55 || Number(current.precipitation) >= 1) {
      entries.push({ icon: "cloud-rain", title: "Irrigation: consider waiting", body: `Rain probability reaches ${Math.round(nextRain)}% in the next 24 hours. Review soil moisture before irrigating; the forecast can shift.` });
    } else if (temperature >= 28) {
      entries.push({ icon: "droplets", title: "Irrigation: check soil moisture", body: `It is ${Math.round(temperature)}°C now and rain chances are limited. Check the root zone and use crop-specific irrigation timing.` });
    } else {
      entries.push({ icon: "droplets", title: "Irrigation: check before watering", body: `Rain probability today is ${Math.round(rainChance)}%. Use a field soil check to decide whether irrigation is needed.` });
    }
    if (temperature >= 34) entries.push({ icon: "sun", title: "Heat: monitor sensitive crops", body: `Forecast temperatures near ${Math.round(temperature)}°C may stress some crops. Consider shade, moisture, and local crop guidance.` });
    else if (temperature <= 5) entries.push({ icon: "thermometer-snowflake", title: "Cold: review crop protection", body: `Temperatures near ${Math.round(temperature)}°C can affect sensitive plants. Check crop-specific frost thresholds and local advice.` });
    else if (code >= 51 || rainChance >= 65) entries.push({ icon: "umbrella", title: "Rain protection: plan ahead", body: "Rain appears in the forecast. Consider covering harvested produce and keeping drainage paths clear." });
    else entries.push({ icon: "sprout", title: "Sowing: check field readiness", body: "No extreme conditions stand out in the current forecast. Confirm soil moisture, temperature, and crop-specific planting guidance before sowing." });
    if (wind >= 30) entries.push({ icon: "wind", title: "Wind: postpone delicate field work", body: `Wind is around ${Math.round(wind)} km/h. Review local conditions before spraying or working with lightweight covers.` });
    else entries.push({ icon: "wind", title: "Wind: conditions are moderate", body: `Current wind is ${Math.round(wind)} km/h. Check product labels and local conditions for any wind-sensitive application.` });
    if (daily.precipitation_sum?.[0] >= 5) entries.push({ icon: "wheat", title: "Harvesting: protect gathered crops", body: `The forecast expects ${Number(daily.precipitation_sum[0]).toFixed(1)} mm of rain today. Consider a dry-weather window for harvesting and storage.` });
    return entries.slice(0, 4);
  }

  function adviceMarkup(item) {
    return `<article class="advice-item"><span class="advice-mark">${icon(item.icon)}</span><div><h4>${esc(item.title)}</h4><p>${esc(item.body)}</p></div></article>`;
  }

  function advisorPage() {
    const daily = state.weather?.daily;
    const average = daily ? predictionAverage(daily.temperature_2m_max.slice(0, 5).map(Number)) : null;
    const prediction = average ? `<section class="panel"><div class="panel-heading"><div><h3>Temperature trend estimate</h3><p>Five-day moving-average smoothing, based on forecast daily highs</p></div><span class="stat-icon">${icon("trending-up")}</span></div><div class="stat-grid">${average.moving.map((value, i) => statCard(dateLabel(daily.time[i], { weekday: "short" }), `${Math.round(value)}<small>°C trend</small>`, "thermometer", `Forecast high ${Math.round(daily.temperature_2m_max[i])}°C`)).join("")}</div><p class="forecast-weather-note">This is a simple smoothing estimate of the forecast—not a separate weather prediction. It averages nearby daily highs to make trends easier to see.</p></section>` : "";
    const advice = state.weather ? `<section class="panel"><div class="panel-heading"><div><h3>Weather-aware suggestions</h3><p>Conditions in ${esc(state.location?.name || "your selected location")}</p></div>${icon("sparkles")}</div><div class="advice-list">${advisorItems().map(adviceMarkup).join("") || `<div class="empty-state"><h3>No guidance yet</h3><p>Weather data is required to prepare suggestions.</p></div>`}</div><p class="disclaimer">General guidance, not agronomic or emergency advice. Recommendations depend on crop type, soil, growth stage, and local conditions. Confirm important decisions with a local agricultural extension specialist.</p></section>` : `<div class="empty-state"><span>${icon("cloud-sun")}</span><h3>Choose a location to get started</h3><p>Suggestions are based on actual weather conditions, never random sample data.</p></div>`;
    return `${pageHeader("PRACTICAL GUIDANCE / ADVISOR", "Farming advisor", "Weather-aware suggestions to bring the forecast closer to the field.")}${advice}${prediction ? `<div style="height:14px"></div>${prediction}` : ""}`;
  }

  async function loadFields() {
    if (!state.user) return;
    try {
      const result = await api("fields");
      state.fields = result.fields || [];
      const savedIds = new Set(state.fields.map((field) => String(field.id)));
      for (const id of state.fieldWeather.keys()) {
        if (!savedIds.has(id)) state.fieldWeather.delete(id);
      }
      if (state.activePage === "fields" || state.activePage === "overview") renderPage();
      monitorSavedFields();
    } catch (error) {
      if (error.message !== "Please sign in to continue.") showToast("Fields unavailable", error.message, "triangle-alert");
    }
  }

  function fieldsPage() {
    const action = `<button class="button button-green workspace-btn" data-action="add-field">${icon("plus")} Add a field</button>`;
    const cards = state.fields.map((field) => `<article class="field-card" data-field-id="${field.id}"><div class="field-card-head"><div><h3>${esc(field.name)}</h3><p>${esc(field.location)}</p></div><button class="field-menu" data-action="field-menu" data-id="${field.id}" aria-label="Field actions">${icon("ellipsis")}</button></div>${fieldWeatherMarkup(field)}<div class="field-actions"><button class="text-link" data-action="view-field" data-id="${field.id}">View forecast ${icon("arrow-right")}</button><button class="text-link" data-action="edit-field" data-id="${field.id}">Edit</button></div></article>`).join("");
    const content = state.fields.length
      ? `<div class="field-grid">${cards}</div>`
      : `<div class="empty-state"><span>${icon("map")}</span><h3>Start with a field you know</h3><p>Save a field name and location to see its local forecast alongside your other growing areas.</p><button class="button button-green workspace-btn" data-action="add-field">${icon("plus")} Add your first field</button></div>`;
    return `${pageHeader("YOUR GROWING PLACES / FIELDS", "My fields", "Keep track of weather across the places you care for.", action)}${content}`;
  }

  function fieldWeatherMarkup(field) {
    const forecast = state.fieldWeather.get(String(field.id));
    if (!forecast) {
      const failed = state.fieldWeather.has(String(field.id));
      const status = failed ? "Unavailable" : "Checking forecast…";
      const hint = failed ? "Try again later" : "Checking forecast…";
      return `<div class="field-metrics" data-weather-id="${field.id}"><span>Temperature<strong>${status}</strong></span><span>Rain forecast<strong>${hint}</strong></span></div>`;
    }
    return `<div class="field-metrics" data-weather-id="${field.id}"><span>Temperature<strong>${Math.round(forecast.current.temperature_2m)}°C · ${esc(weatherDetails(forecast.current.weather_code)[0])}</strong></span><span>Rain forecast<strong>${Math.round(forecast.daily.precipitation_probability_max?.[0] ?? 0)}% chance</strong></span></div>`;
  }

  async function monitorSavedFields() {
    if (!state.user) return;
    const fieldAlerts = [];
    for (let offset = 0; offset < state.fields.length; offset += 4) {
      const batch = state.fields.slice(offset, offset + 4);
      await Promise.all(batch.map(async (field) => {
        try {
          const forecast = await getForecast(field.latitude, field.longitude);
          state.fieldWeather.set(String(field.id), forecast);
          fieldAlerts.push(...alertsForForecast(forecast, field, `field-${field.id}`));
        } catch {
          state.fieldWeather.set(String(field.id), null);
        }
      }));
    }
    state.currentFieldAlerts = fieldAlerts;
    processAlerts(fieldAlerts);
    if (state.activePage === "fields" || state.activePage === "analytics") renderPage();
  }

  function analyticsPage() {
    if (!state.weather) return `${pageHeader("WEATHER PATTERNS / ANALYTICS", "Weather analytics", "Explore forecast signals for the selected location.")}<div class="empty-state"><span>${icon("chart-no-axes-combined")}</span><h3>Analytics appear with live weather</h3><p>Choose a location and charts will use current Open-Meteo forecast data.</p></div>`;
    return `${pageHeader("WEATHER PATTERNS / ANALYTICS", "Weather analytics", `Actual forecast data for ${state.location?.name || "your selected location"}.`)}<div class="chart-grid"><section class="panel chart-panel"><div class="panel-heading"><div><h3>Five-day temperature</h3><p>Forecast daily high and low · °C</p></div></div><div class="chart-wrap"><canvas id="analytics-temp" class="chart-canvas"></canvas></div></section><section class="panel chart-panel"><div class="panel-heading"><div><h3>Rain outlook</h3><p>Probability and daily rainfall</p></div></div><div class="chart-wrap"><canvas id="analytics-rain" class="chart-canvas"></canvas></div></section><section class="panel chart-panel"><div class="panel-heading"><div><h3>Humidity by hour</h3><p>Relative humidity · next 24 hours</p></div></div><div class="chart-wrap"><canvas id="analytics-humidity" class="chart-canvas"></canvas></div></section><section class="panel chart-panel"><div class="panel-heading"><div><h3>Wind speed by hour</h3><p>Forecast wind · km/h</p></div></div><div class="chart-wrap"><canvas id="analytics-wind" class="chart-canvas"></canvas></div></section></div>${state.fields.length > 1 ? `<section class="panel" style="margin-top:14px"><div class="panel-heading"><div><h3>Field-wise comparison</h3><p>Current temperature and today's rain probability from each saved field</p></div></div><div class="field-grid" id="comparison-fields">${state.fields.map((field) => `<div class="field-card" data-field-id="${field.id}"><div class="field-card-head"><div><h3>${esc(field.name)}</h3><p>${esc(field.location)}</p></div></div>${fieldWeatherMarkup(field)}</div>`).join("")}</div></section>` : ""}`;
  }

  function notificationsPage() {
    const active = [...alertsForWeather(), ...state.currentFieldAlerts];
    const all = new Map([...active, ...state.alerts].map((alert) => [alert.id, alert]));
    const alerts = [...all.values()].sort((a, b) => new Date(b.time) - new Date(a.time));
    const rows = alerts.map((alert) => `<article class="advice-item"><span class="advice-mark">${icon(alert.type.includes("rain") || alert.type === "storm" ? "cloud-rain" : alert.type === "strong-wind" ? "wind" : "thermometer")}</span><div><h4>${esc(alert.title)}</h4><p>${esc(alert.detail)}</p><p style="margin-top:5px">${esc(dateLabel(alert.time, { weekday: "short", month: "short", day: "numeric", hour: "numeric" }))}</p></div></article>`).join("");
    return `${pageHeader("STAY IN THE LOOP / ALERTS", "Notifications", "Forecast-driven alerts for your selected location and saved fields.", `<button class="button button-outline workspace-btn" data-action="enable-notifications">${icon("bell-ring")} ${state.browserNotifications ? "Browser alerts on" : "Enable browser alerts"}</button>`)}${active.length ? `<div class="rain-alert warning" style="margin-bottom:14px"><span class="rain-alert-icon">${icon("triangle-alert")}</span><div><strong>${esc(active.length)} current weather ${active.length === 1 ? "alert" : "alerts"}</strong><p>These are based on the latest Open-Meteo forecasts for your locations.</p></div></div>` : ""}<section class="panel"><div class="panel-heading"><div><h3>Alert history</h3><p>Recent rain, temperature, wind, and storm conditions</p></div></div>${rows ? `<div class="advice-list">${rows}</div>` : `<div class="empty-state"><span>${icon("bell-off")}</span><h3>Nothing to flag right now</h3><p>When the forecast suggests meaningful rain, unusual temperature, strong wind, or storms, the alert will appear here.</p></div>`}</section><p class="forecast-weather-note">Browser notifications require permission and a supported browser. They may not appear when the site is closed unless the browser supports push notifications, which this project does not configure.</p>`;
  }

  function settingsPage() {
    return `${pageHeader("MAKE IT YOURS / SETTINGS", "Settings", "Tune alerts and update your weather location.")}<div class="settings-grid"><section class="panel"><div class="panel-heading"><div><h3>Weather alerts</h3><p>Choose how this browser lets you know</p></div>${icon("bell")}</div><div class="setting-row"><div><strong>Browser notifications</strong><p>Show forecast alerts while Fieldwise is open.</p></div><input class="switch" type="checkbox" data-setting="browserNotifications" ${state.browserNotifications ? "checked" : ""} aria-label="Browser notifications"></div><div class="setting-row"><div><strong>Alert sound</strong><p>Play a short tone when a new alert appears.</p></div><input class="switch" type="checkbox" data-setting="sound" ${state.sound ? "checked" : ""} aria-label="Alert sound"></div><div class="setting-row"><div><strong>Automatic weather refresh</strong><p>Update current conditions every 15 minutes.</p></div><input class="switch" type="checkbox" data-setting="autoRefresh" ${localStorage.getItem("fieldwise.auto-refresh") !== "false" ? "checked" : ""} aria-label="Automatic weather refresh"></div></section><section class="panel"><div class="panel-heading"><div><h3>Location & account</h3><p>Your selected forecast location is saved in this browser.</p></div>${icon("map-pin")}</div><div class="setting-row"><div><strong>Current location</strong><p>${esc(state.location ? [state.location.name, state.location.country].filter(Boolean).join(", ") : "Not selected")}</p></div><button class="button button-outline workspace-btn" data-action="locate">${icon("locate")} Detect</button></div><div class="setting-row"><div><strong>Admin account</strong><p>${esc(state.user?.email || "Signed in")}</p></div><button class="text-link" data-action="logout">Log out ${icon("log-out")}</button></div><div class="setting-row"><div><strong>Weather provider</strong><p>Open-Meteo forecast and geocoding</p></div><a class="text-link" href="https://open-meteo.com/" target="_blank" rel="noopener noreferrer">Learn more ${icon("arrow-up-right")}</a></div></section></div>`;
  }

  function renderPage() {
    if (!state.user) return;
    const content = $("#workspace-content");
    const pages = {
      overview: overviewPage,
      weather: weatherPage,
      forecast: forecastPage,
      advisor: advisorPage,
      fields: fieldsPage,
      analytics: analyticsPage,
      notifications: notificationsPage,
      settings: settingsPage,
    };
    content.innerHTML = (pages[state.activePage] || overviewPage)();
    $$(".sidebar-nav a").forEach((link) => link.classList.toggle("active", link.dataset.page === state.activePage));
    refreshIcons();
    if (state.activePage === "analytics") renderAnalyticsCharts();
    if (state.activePage === "forecast") renderForecastCharts();
    updateWeatherEnvironment();
  }

  const chartColors = { green: "#16875a", blue: "#77add2", amber: "#d59e3e", grid: "#edf1ed", text: "#89968e" };
  function chartOptions(unit = "") {
    return {
      responsive: true, maintainAspectRatio: false, interaction: { intersect: false, mode: "index" },
      plugins: { legend: { display: false }, tooltip: { backgroundColor: "#123d2a", padding: 10, titleFont: { family: "DM Sans", size: 10 }, bodyFont: { family: "DM Sans", size: 10 }, callbacks: { label: (ctx) => `${ctx.dataset.label}: ${ctx.parsed.y}${unit}` } } },
      scales: { x: { grid: { display: false }, border: { display: false }, ticks: { color: chartColors.text, font: { family: "DM Sans", size: 9 }, maxRotation: 0 } }, y: { border: { display: false, dash: [3, 3] }, grid: { color: chartColors.grid }, ticks: { color: chartColors.text, font: { family: "DM Sans", size: 9 }, padding: 7 } } },
    };
  }

  function destroyCharts() {
    state.charts.forEach((chart) => chart.destroy());
    state.charts = [];
  }

  function addChart(id, config) {
    const canvas = $(`#${id}`);
    if (!canvas) return;
    if (window.Chart) {
      state.charts.push(new Chart(canvas, config));
      return;
    }
    drawFallbackChart(canvas, config);
  }

  function drawFallbackChart(canvas, config) {
    const labels = config.data.labels || [];
    const datasets = config.data.datasets || [];
    const values = datasets.flatMap((dataset) => dataset.data.map(Number)).filter(Number.isFinite);
    if (!labels.length || !values.length) return;
    const width = 620;
    const height = 205;
    const left = 40;
    const right = 12;
    const top = 14;
    const bottom = 32;
    const plotWidth = width - left - right;
    const plotHeight = height - top - bottom;
    let minimum = Math.min(0, ...values);
    let maximum = Math.max(...values);
    if (minimum === maximum) maximum += 1;
    const x = (index) => left + (labels.length < 2 ? plotWidth / 2 : (index * plotWidth) / (labels.length - 1));
    const y = (value) => top + ((maximum - value) / (maximum - minimum)) * plotHeight;
    const parts = [];
    for (let tick = 0; tick <= 4; tick++) {
      const value = minimum + ((maximum - minimum) * tick) / 4;
      const yy = y(value);
      parts.push(`<path d="M${left} ${yy}H${width - right}" stroke="#edf1ed" stroke-dasharray="3 4"/>`);
      parts.push(`<text x="${left - 7}" y="${yy + 3}" text-anchor="end" fill="#89968e" font-size="9">${esc(Math.round(value))}</text>`);
    }
    datasets.forEach((dataset, datasetIndex) => {
      const isBar = dataset.type === "bar" || (config.type === "bar" && dataset.type !== "line");
      if (isBar) {
        const groupWidth = plotWidth / labels.length;
        const barWidth = Math.max(4, Math.min(19, (groupWidth * 0.62) / Math.max(1, datasets.filter((entry) => entry.type !== "line").length)));
        const barDatasets = datasets.filter((entry) => entry.type !== "line");
        const barIndex = barDatasets.indexOf(dataset);
        dataset.data.forEach((value, i) => {
          const xx = left + i * groupWidth + groupWidth / 2 - (barDatasets.length * barWidth) / 2 + barIndex * barWidth;
          const yy = y(Number(value));
          parts.push(`<rect x="${xx}" y="${yy}" width="${barWidth - 2}" height="${Math.max(1, top + plotHeight - yy)}" rx="3" fill="${esc(dataset.backgroundColor || dataset.borderColor || chartColors.green)}"><title>${esc(dataset.label)}: ${esc(value)}</title></rect>`);
        });
      } else {
        const points = dataset.data.map((value, i) => `${i ? "L" : "M"}${x(i)} ${y(Number(value))}`).join(" ");
        parts.push(`<path d="${points}" fill="none" stroke="${esc(dataset.borderColor || chartColors.green)}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>`);
        dataset.data.forEach((value, i) => parts.push(`<circle cx="${x(i)}" cy="${y(Number(value))}" r="2.7" fill="${esc(dataset.borderColor || chartColors.green)}"><title>${esc(dataset.label)}: ${esc(value)}</title></circle>`));
      }
    });
    labels.forEach((label, index) => {
      const xx = labels.length === 1 ? left + plotWidth / 2 : x(index);
      parts.push(`<text x="${xx}" y="${height - 8}" text-anchor="middle" fill="#89968e" font-size="9">${esc(label)}</text>`);
    });
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", canvas.getAttribute("aria-label") || "Weather forecast chart");
    svg.setAttribute("preserveAspectRatio", "none");
    svg.innerHTML = parts.join("");
    canvas.replaceWith(svg);
  }

  function temperatureChart(labels, high, low, id) {
    addChart(id, { type: "line", data: { labels, datasets: [
      { label: "High", data: high, borderColor: chartColors.green, backgroundColor: "rgba(22,135,90,.09)", fill: true, tension: .36, pointRadius: 3, borderWidth: 2 },
      { label: "Low", data: low, borderColor: chartColors.blue, backgroundColor: "rgba(119,173,210,.05)", fill: true, tension: .36, pointRadius: 3, borderWidth: 2 },
    ] }, options: { ...chartOptions("°C"), plugins: { ...chartOptions("°C").plugins, legend: { display: true, labels: { color: chartColors.text, usePointStyle: true, boxWidth: 6, font: { family: "DM Sans", size: 9 } } } } } });
  }

  function rainChart(labels, probability, amount, id) {
    addChart(id, { type: "bar", data: { labels, datasets: [
      { label: "Rain chance", data: probability, backgroundColor: "rgba(119,173,210,.65)", borderRadius: 4, yAxisID: "y" },
      { label: "Rainfall", data: amount, type: "line", borderColor: chartColors.green, pointRadius: 3, tension: .3, yAxisID: "y1" },
    ] }, options: { ...chartOptions(), plugins: { ...chartOptions().plugins, legend: { display: true, labels: { color: chartColors.text, usePointStyle: true, boxWidth: 6, font: { family: "DM Sans", size: 9 } } } }, scales: { ...chartOptions().scales, y: { ...chartOptions().scales.y, suggestedMax: 100, max: 100 }, y1: { position: "right", border: { display: false }, grid: { display: false }, ticks: { color: chartColors.text, font: { family: "DM Sans", size: 9 } } } } } });
  }

  function renderAnalyticsCharts() {
    if (!state.weather) return;
    destroyCharts();
    const daily = state.weather.daily;
    const labels = daily.time.slice(0, 5).map((value) => dateLabel(value, { weekday: "short" }));
    temperatureChart(labels, daily.temperature_2m_max.slice(0, 5), daily.temperature_2m_min.slice(0, 5), "analytics-temp");
    rainChart(labels, daily.precipitation_probability_max.slice(0, 5), daily.precipitation_sum.slice(0, 5), "analytics-rain");
    const hourly = state.weather.hourly;
    let start = hourly.time.findIndex((value) => new Date(value) >= new Date());
    if (start < 0) start = 0;
    const hours = hourly.time.slice(start, start + 24);
    const labelsHourly = hours.map(hourLabel);
    addChart("analytics-humidity", { type: "line", data: { labels: labelsHourly, datasets: [{ label: "Humidity", data: hourly.relative_humidity_2m.slice(start, start + 24), borderColor: chartColors.blue, backgroundColor: "rgba(119,173,210,.1)", fill: true, tension: .35, pointRadius: 0 }] }, options: chartOptions("%") });
    addChart("analytics-wind", { type: "line", data: { labels: labelsHourly, datasets: [{ label: "Wind", data: hourly.wind_speed_10m.slice(start, start + 24), borderColor: chartColors.green, backgroundColor: "rgba(22,135,90,.08)", fill: true, tension: .35, pointRadius: 0 }] }, options: chartOptions(" km/h") });
  }

  function renderForecastCharts() {
    if (!state.weather) return;
    destroyCharts();
    const daily = state.weather.daily;
    const labels = daily.time.slice(0, 5).map((value) => dateLabel(value, { weekday: "short" }));
    temperatureChart(labels, daily.temperature_2m_max.slice(0, 5), daily.temperature_2m_min.slice(0, 5), "forecast-temp-chart");
    rainChart(labels, daily.precipitation_probability_max.slice(0, 5), daily.precipitation_sum.slice(0, 5), "forecast-rain-chart");
  }

  function showWeatherUnavailable(message) {
    state.weatherError = message;
    renderHeroWeather();
    if (state.activePage === "overview" || state.activePage === "weather" || state.activePage === "forecast") renderPage();
  }

  async function runSearch() {
    const input = $("#location-search");
    const query = input.value.trim();
    if (!query) { input.focus(); return; }
    const results = $("#search-results");
    results.innerHTML = `<div class="search-result">${icon("loader-circle")}Searching places…</div>`;
    results.classList.remove("hidden");
    refreshIcons();
    try {
      const places = await geocode(query);
      results.innerHTML = places.map((place, i) => `<button class="search-result" data-place-index="${i}">${icon("map-pin")}<span>${esc([place.name, place.admin1, place.country].filter(Boolean).join(", "))}</span></button>`).join("");
      results.dataset.places = JSON.stringify(places.map((place) => ({ name: place.name, admin1: place.admin1, country: place.country, latitude: place.latitude, longitude: place.longitude })));
      refreshIcons();
    } catch (error) {
      results.innerHTML = `<div class="search-result">${icon("circle-alert")}${esc(error.message)}</div>`;
      refreshIcons();
    }
  }

  function useBrowserLocation() {
    if (!("geolocation" in navigator)) {
      showToast("Location unavailable", "This browser does not support location access.", "map-pin-off");
      return;
    }
    showToast("Finding your location", "Allow location access in your browser when prompted.", "locate");
    navigator.geolocation.getCurrentPosition(async (position) => {
      const { latitude, longitude } = position.coords;
      const locationInfo = { name: "Your location", admin1: "", country: "", latitude, longitude };
      try {
        const response = await fetch(`https://geocoding-api.open-meteo.com/v1/reverse?latitude=${latitude}&longitude=${longitude}&language=en&format=json`);
        if (response.ok) {
          const data = await response.json();
          const result = data.results?.[0];
          if (result) Object.assign(locationInfo, { name: result.name, admin1: result.admin1 || "", country: result.country || "" });
        }
      } catch (error) { console.warn("Reverse geocoding was unavailable; using your coordinates.", error); }
      await selectLocation(locationInfo);
      if (state.activePage === "fields") {
        const input = $("#field-location");
        if (input) input.value = locationInfo.name;
      }
    }, (error) => {
      const messages = {
        1: "Location access was denied. You can still search for a place above.",
        2: "Your location could not be determined. Try searching for a nearby town.",
        3: "Location request timed out. Please try again.",
      };
      showToast("Location not available", messages[error.code] || "Try searching for a location instead.", "map-pin-off");
    }, { enableHighAccuracy: false, timeout: 12000, maximumAge: 300000 });
  }

  function showFieldDialog(field = null) {
    const overlay = document.createElement("div");
    overlay.className = "modal-backdrop";
    overlay.id = "field-modal";
    overlay.innerHTML = `<section class="login-dialog" style="min-height:auto;max-width:440px;display:block;padding:28px" role="dialog" aria-modal="true" aria-labelledby="field-modal-title"><button class="modal-close icon-button" data-action="close-field" aria-label="Close dialog">${icon("x")}</button><div class="section-kicker">FIELD MANAGEMENT</div><h2 id="field-modal-title" style="font:700 23px Manrope;color:var(--forest);margin:9px 0">${field ? "Edit this field" : "Add a field"}</h2><p style="font-size:10px;color:#87938b;margin:0 0 20px">Save a name and a searchable location to see local weather.</p><form id="field-form"><label class="contact-form">Field name<input name="name" required maxlength="80" placeholder="e.g. North orchard" value="${esc(field?.name || "")}"></label><label class="contact-form" style="margin-top:14px">Location<input name="location" id="field-location" required maxlength="160" placeholder="Search a town or city" value="${esc(field?.location || "")}"></label><input type="hidden" name="id" value="${field ? esc(field.id) : ""}"><div class="login-error hidden" id="field-error" style="margin-top:12px"></div><div style="display:flex;justify-content:flex-end;gap:8px;margin-top:18px"><button type="button" class="button button-outline workspace-btn" data-action="close-field">Cancel</button><button type="submit" class="button button-green workspace-btn">${field ? "Save changes" : "Save field"} ${icon("arrow-right")}</button></div></form></section>`;
    document.body.append(overlay);
    refreshIcons();
    $('[name="name"]', overlay).focus();
    overlay.addEventListener("click", (event) => {
      if (event.target === overlay) overlay.remove();
    });
  }

  async function submitField(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const name = String(data.get("name") || "").trim();
    const query = String(data.get("location") || "").trim();
    const errorEl = $("#field-error");
    const submit = $('button[type="submit"]', form);
    submit.disabled = true;
    submit.textContent = "Finding location…";
    try {
      const existing = state.fields.find((item) => String(item.id) === String(data.get("id")));
      let place;
      if (existing && existing.location.toLowerCase() === query.toLowerCase()) {
        place = { latitude: existing.latitude, longitude: existing.longitude };
      } else {
        place = (await geocode(query))[0];
      }
      submit.textContent = "Saving…";
      const body = { name, location: query, latitude: Number(place.latitude), longitude: Number(place.longitude) };
      if (data.get("id")) body.id = Number(data.get("id"));
      await api("fields", { method: "POST", body });
      $("#field-modal")?.remove();
      await loadFields();
      showToast(data.get("id") ? "Field updated" : "Field saved", `${name} is ready for its weather forecast.`);
    } catch (error) {
      errorEl.textContent = error.message;
      errorEl.classList.remove("hidden");
      submit.disabled = false;
      submit.innerHTML = `${data.get("id") ? "Save changes" : "Save field"} ${icon("arrow-right")}`;
      refreshIcons();
    }
  }

  async function deleteField(id) {
    const field = state.fields.find((entry) => Number(entry.id) === Number(id));
    if (!field || !window.confirm(`Remove "${field.name}" from your saved fields?`)) return;
    try {
      await api("fields", { method: "DELETE", query: `id=${encodeURIComponent(id)}` });
      await loadFields();
      showToast("Field removed", `${field.name} has been removed.`);
    } catch (error) { showToast("Could not remove field", error.message, "triangle-alert"); }
  }

  async function enableNotifications() {
    if (!("Notification" in window)) {
      showToast("Not supported here", "This browser does not support web notifications.", "bell-off");
      return;
    }
    try {
      const permission = Notification.permission === "default" ? await Notification.requestPermission() : Notification.permission;
      if (permission === "granted") {
        state.browserNotifications = true;
        localStorage.setItem(STORAGE.notifications, "true");
        renderPage();
        showToast("Browser alerts enabled", "New forecast alerts can appear while this site is open.");
      } else {
        state.browserNotifications = false;
        localStorage.setItem(STORAGE.notifications, "false");
        renderPage();
        showToast("Permission not granted", "You can enable notifications in your browser's site settings.", "bell-off");
      }
    } catch (error) { showToast("Notifications unavailable", error.message, "bell-off"); }
  }

  function setRoute(page) {
    state.activePage = page;
    if (!location.hash.endsWith(page)) history.replaceState(null, "", `#${page}`);
    $("#sidebar").classList.remove("open");
    renderPage();
  }

  function routeFromHash() {
    const page = location.hash.replace("#", "");
    const pages = ["overview", "weather", "forecast", "advisor", "fields", "analytics", "notifications", "settings"];
    if (state.user && pages.includes(page)) {
      if (state.activePage !== page) {
        state.activePage = page;
        renderPage();
      }
      return;
    }
    if (page === "workspace" && !state.user) {
      openLogin();
      history.replaceState(null, "", "#home");
    }
    if (["home", "about", "features", "how-it-works", "contact"].includes(page)) {
      $("#public-nav").classList.remove("open");
      $("#mobile-menu-toggle").setAttribute("aria-expanded", "false");
    }
  }

  async function submitContact(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const status = $("#contact-status");
    const button = $('button[type="submit"]', form);
    const values = Object.fromEntries(new FormData(form));
    button.disabled = true;
    status.textContent = "Sending…";
    try {
      const result = await api("contact", { method: "POST", body: values });
      status.textContent = result.message;
      form.reset();
    } catch (error) {
      status.textContent = error.message;
      status.style.color = "#b6493d";
    } finally { button.disabled = false; }
  }

  function applySetting(input) {
    const setting = input.dataset.setting;
    if (setting === "browserNotifications") {
      if (input.checked) enableNotifications();
      else {
        state.browserNotifications = false;
        localStorage.setItem(STORAGE.notifications, "false");
        renderPage();
      }
    }
    if (setting === "sound") {
      state.sound = input.checked;
      localStorage.setItem(STORAGE.sound, String(state.sound));
      if (state.sound) playAlertTone();
    }
    if (setting === "autoRefresh") {
      localStorage.setItem("fieldwise.auto-refresh", String(input.checked));
      configureRefresh();
    }
  }

  function configureRefresh() {
    clearInterval(state.refreshTimer);
    if (localStorage.getItem("fieldwise.auto-refresh") === "false") return;
    state.refreshTimer = window.setInterval(() => {
      if (state.location) selectLocation(state.location, { quiet: true });
      if (state.user) monitorSavedFields();
    }, 15 * 60 * 1000);
  }

  async function logout() {
    try {
      await api("logout", { method: "POST" });
      state.user = null;
      state.weather = null;
      state.fields = [];
      state.fieldWeather.clear();
      state.currentFieldAlerts = [];
      state.activePage = "overview";
      destroyCharts();
      showPublicPage();
      await getSession();
      window.scrollTo({ top: 0, behavior: "smooth" });
      showToast("Signed out", "Your admin workspace session has ended.");
    } catch (error) { showToast("Could not sign out", error.message, "triangle-alert"); }
  }

  document.addEventListener("click", async (event) => {
    const target = event.target.closest("button, a");
    if (!target) {
      if (!event.target.closest(".topbar-search")) $("#search-results")?.classList.add("hidden");
      return;
    }
    if (target.id === "login-open") { event.preventDefault(); openLogin(); }
    if (target.id === "login-close") closeLogin();
    if (target.id === "workspace-open") { event.preventDefault(); setRoute("overview"); }
    if (target.id === "mobile-menu-toggle") {
      const open = $("#public-nav").classList.toggle("open");
      target.setAttribute("aria-expanded", String(open));
      $("#site-header").classList.toggle("menu-open", open);
    }
    if (target.id === "sidebar-toggle") $("#sidebar").classList.toggle("open");
    if (target.id === "search-location") runSearch();
    if (target.id === "current-location" || target.dataset.action === "locate") useBrowserLocation();
    if (target.id === "notification-shortcut") setRoute("notifications");
    if (target.dataset.placeIndex !== undefined) {
      const results = $("#search-results");
      const places = JSON.parse(results.dataset.places || "[]");
      const place = places[Number(target.dataset.placeIndex)];
      if (place) {
        $("#location-search").value = "";
        results.classList.add("hidden");
        await selectLocation(place);
      }
    }
    if (target.dataset.page) {
      event.preventDefault();
      setRoute(target.dataset.page);
    }
    if (target.id === "logout-button" || target.dataset.action === "logout") logout();
    if (target.dataset.action === "refresh-weather" || target.dataset.action === "retry-weather") {
      if (state.location) await selectLocation(state.location);
      else loadDefaultWeather();
    }
    if (target.dataset.action === "add-field") showFieldDialog();
    if (target.dataset.action === "edit-field") showFieldDialog(state.fields.find((item) => Number(item.id) === Number(target.dataset.id)));
    if (target.dataset.action === "close-field") $("#field-modal")?.remove();
    if (target.dataset.action === "field-menu") {
      const field = state.fields.find((item) => Number(item.id) === Number(target.dataset.id));
      if (!field) return;
      const choice = window.prompt(`Field: ${field.name}\nType "edit" to update it or "delete" to remove it.`);
      if (choice?.toLowerCase() === "edit") showFieldDialog(field);
      if (choice?.toLowerCase() === "delete") deleteField(field.id);
    }
    if (target.dataset.action === "view-field") {
      const field = state.fields.find((item) => Number(item.id) === Number(target.dataset.id));
      if (field) {
        await selectLocation({ name: field.location, country: "", latitude: Number(field.latitude), longitude: Number(field.longitude) });
        setRoute("weather");
      }
    }
    if (target.dataset.action === "enable-notifications") enableNotifications();
    if (target.id === "forgot-password") showToast("Password reset", "Self-service reset is not configured. Ask your system administrator to provision a new account.", "info");
    if (target.id === "password-toggle") {
      const password = $("#login-password");
      const show = password.type === "password";
      password.type = show ? "text" : "password";
      target.setAttribute("aria-label", show ? "Hide password" : "Show password");
      target.innerHTML = icon(show ? "eye-off" : "eye");
      refreshIcons();
    }
    if (target.id === "login-modal" && event.target === target) closeLogin();
  });

  document.addEventListener("submit", async (event) => {
    if (event.target.id === "login-form") {
      event.preventDefault();
      const form = event.target;
      const errorEl = $("#login-error");
      const submit = $('button[type="submit"]', form);
      const values = Object.fromEntries(new FormData(form));
      submit.disabled = true;
      $("span", submit).textContent = "Signing in…";
      errorEl.classList.add("hidden");
      try {
        const result = await api("login", { method: "POST", body: { email: values.email, password: values.password, remember: Boolean(values.remember) } });
        state.user = result.user;
        state.csrf = result.csrfToken;
        showWorkspace();
        history.replaceState(null, "", "#overview");
        showToast("Welcome to Fieldwise", "Your farm workspace is ready.");
      } catch (error) {
        errorEl.textContent = error.message;
        errorEl.classList.remove("hidden");
      } finally {
        submit.disabled = false;
        $("span", submit).textContent = "Sign in securely";
      }
    }
    if (event.target.id === "field-form") submitField(event);
    if (event.target.id === "contact-form") submitContact(event);
  });

  document.addEventListener("change", (event) => {
    if (event.target.matches("[data-setting]")) applySetting(event.target);
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      closeLogin();
      $("#field-modal")?.remove();
      $("#search-results")?.classList.add("hidden");
    }
    if (event.key === "Enter" && event.target.id === "location-search") {
      event.preventDefault();
      runSearch();
    }
  });

  window.addEventListener("scroll", () => $("#site-header").classList.toggle("scrolled", window.scrollY > 24), { passive: true });
  window.addEventListener("hashchange", routeFromHash);
  window.addEventListener("online", () => showToast("Back online", "Weather updates can resume.", "wifi"));
  window.addEventListener("offline", () => showToast("You’re offline", "Live weather and location searches need an internet connection.", "wifi-off"));
  window.addEventListener("DOMContentLoaded", async () => {
    $("#copyright-year").textContent = String(new Date().getFullYear());
    $("#site-header").classList.toggle("scrolled", window.scrollY > 24);
    $("#contact-form").addEventListener("submit", submitContact);
    try { await getSession(); }
    catch (error) { console.error("Could not read the admin session.", error); }
    if (!state.weather) loadDefaultWeather();
    configureRefresh();
    refreshIcons();
    window.setTimeout(refreshIcons, 100);
  });
})();
