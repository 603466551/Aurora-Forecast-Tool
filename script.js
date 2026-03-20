const NOAA_OVATION_URL = "https://services.swpc.noaa.gov/json/ovation_aurora_latest.json";
const NOAA_KP_URL = "https://services.swpc.noaa.gov/json/planetary_k_index_1m.json";
const NOAA_KP_FORECAST_URL = "https://services.swpc.noaa.gov/products/noaa-planetary-k-index-forecast.json";
const GEOCODE_URL = "https://geocoding-api.open-meteo.com/v1/search";
const SUN_URL = "https://api.open-meteo.com/v1/forecast";
const DEFAULT_CITY = "Fairbanks";
const MAP_EDGE_LAT = 35;
const MAP_POLAR_LAT = 90;

const elements = {
  form: document.querySelector("#forecast-form"),
  cityInput: document.querySelector("#city-input"),
  submitButton: document.querySelector("#submit-button"),
  statusLine: document.querySelector("#status-line"),
  probabilityValue: document.querySelector("#probability-value"),
  probabilityNote: document.querySelector("#probability-note"),
  kpValue: document.querySelector("#kp-value"),
  kpNote: document.querySelector("#kp-note"),
  requiredKpValue: document.querySelector("#required-kp-value"),
  requiredKpNote: document.querySelector("#required-kp-note"),
  bestTimeValue: document.querySelector("#best-time-value"),
  bestTimeNote: document.querySelector("#best-time-note"),
  darkWindowValue: document.querySelector("#dark-window-value"),
  peakWindowValue: document.querySelector("#peak-window-value"),
  timeSummary: document.querySelector("#time-summary"),
  kpChart: document.querySelector("#kp-chart"),
  kpSummary: document.querySelector("#kp-summary"),
  cityName: document.querySelector("#city-name"),
  cityCoordinates: document.querySelector("#city-coordinates"),
  insightList: document.querySelector("#insight-list"),
  nightBadge: document.querySelector("#night-badge"),
  stormBadge: document.querySelector("#storm-badge"),
  map: document.querySelector("#aurora-map"),
  year: document.querySelector("#current-year")
};

const state = {
  ovation: null,
  kpSeries: [],
  kpForecast: [],
  selectedCity: null
};

if (elements.year) {
  elements.year.textContent = new Date().getFullYear();
}

const revealTargets = document.querySelectorAll(".section, .metric-card, .panel, .card");
const revealObserver = new IntersectionObserver(
  (entries) => {
    entries.forEach((entry) => {
      if (entry.isIntersecting) {
        entry.target.classList.add("reveal", "is-visible");
        revealObserver.unobserve(entry.target);
      }
    });
  },
  { threshold: 0.12 }
);

revealTargets.forEach((target) => {
  target.classList.add("reveal");
  revealObserver.observe(target);
});

function setStatus(message, isError = false) {
  elements.statusLine.textContent = message;
  elements.statusLine.classList.toggle("is-error", isError);
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function round(value, digits = 1) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function isNumeric(value) {
  return Number.isFinite(Number(value));
}

function fetchJson(url) {
  return fetch(url, { cache: "no-store" }).then((response) => {
    if (!response.ok) {
      throw new Error(`Request failed for ${url}`);
    }
    return response.json();
  });
}

async function geocodeCity(query) {
  const url = new URL(GEOCODE_URL);
  url.searchParams.set("name", query);
  url.searchParams.set("count", "1");
  url.searchParams.set("language", "en");
  url.searchParams.set("format", "json");

  const data = await fetchJson(url.toString());
  if (!data.results || !data.results.length) {
    throw new Error("City not found. Try a more specific city or region name.");
  }

  const place = data.results[0];
  return {
    name: [place.name, place.admin1, place.country].filter(Boolean).join(", "),
    latitude: Number(place.latitude),
    longitude: Number(place.longitude),
    timezone: place.timezone || "UTC"
  };
}

async function fetchSunWindow(latitude, longitude) {
  const url = new URL(SUN_URL);
  url.searchParams.set("latitude", latitude);
  url.searchParams.set("longitude", longitude);
  url.searchParams.set("daily", "sunrise,sunset");
  url.searchParams.set("forecast_days", "3");
  url.searchParams.set("timezone", "UTC");
  url.searchParams.set("timeformat", "unixtime");

  const data = await fetchJson(url.toString());
  return {
    sunrise: data.daily?.sunrise || [],
    sunset: data.daily?.sunset || []
  };
}

function normalizeKpSeries(raw) {
  if (!Array.isArray(raw)) {
    return [];
  }

  if (raw.length && Array.isArray(raw[0])) {
    const header = raw[0].map((item) => String(item).toLowerCase());
    const timeIndex = header.findIndex((item) => item.includes("time"));
    const kpIndex = header.findIndex((item) => item.includes("kp"));

    return raw.slice(1)
      .map((row) => ({
        timeTag: row[timeIndex],
        kp: Number(row[kpIndex])
      }))
      .filter((item) => item.timeTag && Number.isFinite(item.kp));
  }

  return raw
    .map((item) => ({
      timeTag: item.time_tag || item.timeTag || item.observed_time || item.forecast_time,
      kp: Number(item.kp_index ?? item.kp ?? item.value)
    }))
    .filter((item) => item.timeTag && Number.isFinite(item.kp));
}

function normalizeKpForecast(raw) {
  return normalizeKpSeries(raw);
}

function normalizeOvation(raw) {
  const points = [];
  let observationTime = null;
  let forecastTime = null;

  if (!Array.isArray(raw)) {
    return { points, observationTime, forecastTime };
  }

  raw.forEach((entry) => {
    if (Array.isArray(entry)) {
      if (entry.length >= 3 && isNumeric(entry[0]) && isNumeric(entry[1]) && isNumeric(entry[2])) {
        points.push({
          longitude: Number(entry[0]),
          latitude: Number(entry[1]),
          probability: clamp(Number(entry[2]), 0, 100)
        });
      } else if (entry[0] === "Observation Time" && entry[1]) {
        observationTime = entry[1];
      } else if (entry[0] === "Forecast Time" && entry[1]) {
        forecastTime = entry[1];
      }
    } else if (entry && typeof entry === "object") {
      const longitude = Number(entry.longitude ?? entry.lon ?? entry.lng);
      const latitude = Number(entry.latitude ?? entry.lat);
      const probability = Number(entry.probability ?? entry.value ?? entry.intensity);

      if (Number.isFinite(longitude) && Number.isFinite(latitude) && Number.isFinite(probability)) {
        points.push({
          longitude,
          latitude,
          probability: clamp(probability, 0, 100)
        });
      }

      observationTime ||= entry.observation_time || entry.observed_time || null;
      forecastTime ||= entry.forecast_time || null;
    }
  });

  return { points, observationTime, forecastTime };
}

function formatDateTime(dateInput, timeZone, options = {}) {
  const date = new Date(dateInput);
  return new Intl.DateTimeFormat("en-US", {
    timeZone,
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    ...options
  }).format(date);
}

function formatShortTime(dateInput, timeZone) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour: "numeric",
    minute: "2-digit"
  }).format(new Date(dateInput));
}

function formatShortHour(dateInput, timeZone) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour: "numeric"
  }).format(new Date(dateInput));
}

function getRequiredKp(latitude) {
  const absLat = Math.abs(latitude);
  if (absLat >= 67) return 1;
  if (absLat >= 64) return 2;
  if (absLat >= 61) return 3;
  if (absLat >= 58) return 4;
  if (absLat >= 55) return 5;
  if (absLat >= 52) return 6;
  if (absLat >= 49) return 7;
  if (absLat >= 46) return 8;
  return 9;
}

function distanceInDegrees(lat1, lon1, lat2, lon2) {
  const latDelta = lat1 - lat2;
  const lonDelta = Math.min(Math.abs(lon1 - lon2), 360 - Math.abs(lon1 - lon2));
  return Math.sqrt(latDelta ** 2 + lonDelta ** 2);
}

function evaluateCityAgainstOvation(city, ovationPoints, latestKp) {
  const isNorthernHemisphere = city.latitude >= 0;
  const hemispherePoints = ovationPoints.filter((point) => (
    isNorthernHemisphere
      ? point.latitude >= MAP_EDGE_LAT
      : point.latitude <= -MAP_EDGE_LAT
  ));
  let nearestPoint = null;
  let nearestDistance = Number.POSITIVE_INFINITY;
  let weightedSum = 0;
  let weightTotal = 0;

  hemispherePoints.forEach((point) => {
    const distance = distanceInDegrees(city.latitude, city.longitude, point.latitude, point.longitude);
    if (distance < nearestDistance) {
      nearestDistance = distance;
      nearestPoint = point;
    }

    if (distance <= 9) {
      const weight = 1 / Math.max(distance, 0.7);
      weightedSum += point.probability * weight;
      weightTotal += weight;
    }
  });

  const localOvalProbability = weightTotal > 0
    ? weightedSum / weightTotal
    : nearestPoint
      ? nearestPoint.probability * clamp(1 - nearestDistance / 16, 0, 1)
      : 0;

  const requiredKp = getRequiredKp(city.latitude);
  const kpBoost = clamp((latestKp - requiredKp + 1.8) / 3.6, 0, 1);
  const ovalReach = clamp(1 - nearestDistance / 14, 0, 1);
  const latitudeAdvantage = clamp((Math.abs(city.latitude) - 45) / 25, 0, 1);

  const probability = clamp(
    Math.round(localOvalProbability * 0.55 + kpBoost * 24 + ovalReach * 16 + latitudeAdvantage * 8),
    0,
    100
  );

  return {
    probability,
    requiredKp,
    nearestDistance,
    localOvalProbability: round(localOvalProbability, 1),
    nearestPoint
  };
}

function getNightWindow(sunData) {
  if (!sunData.sunset.length || !sunData.sunrise.length) {
    return null;
  }

  const sunset = new Date(Number(sunData.sunset[0]) * 1000);
  const nextSunrise = new Date(Number(sunData.sunrise[1] || sunData.sunrise[0]) * 1000);
  return { start: sunset, end: nextSunrise };
}

function isTimeWithinWindow(date, window) {
  return Boolean(window && date >= window.start && date <= window.end);
}

function choosePeakForecastWindow(forecastEntries, nightWindow) {
  if (!forecastEntries.length) {
    return null;
  }

  const now = Date.now();
  const forecastObjects = forecastEntries.map((entry) => ({
    date: new Date(entry.timeTag),
    kp: entry.kp
  })).filter((entry) => !Number.isNaN(entry.date.getTime()) && entry.date.getTime() >= now - 3 * 60 * 60 * 1000);

  const preferredNightEntries = forecastObjects.filter((entry) => isTimeWithinWindow(entry.date, nightWindow));
  const candidateEntries = preferredNightEntries.length ? preferredNightEntries : forecastObjects.slice(0, 8);

  if (!candidateEntries.length) {
    return null;
  }

  return candidateEntries.reduce((best, current) => {
    if (!best || current.kp > best.kp) {
      return current;
    }
    return best;
  }, null);
}

function buildInsights(city, analysis, latestKp, isNight) {
  const insights = [];

  if (analysis.probability >= 70) {
    insights.push("Current NOAA aurora activity and your latitude line up well. If skies are dark and clear, this city has a strong viewing setup.");
  } else if (analysis.probability >= 40) {
    insights.push("This city is in a watchable range, but success depends on whether the auroral oval expands a bit farther south during darkness.");
  } else {
    insights.push("The city is currently outside the strongest auroral reach. A sharper rise in Kp or a southward oval shift would improve the outlook.");
  }

  insights.push(`The tool estimates that ${city.name} usually needs about Kp ${analysis.requiredKp} for easier visibility under good conditions.`);
  insights.push(`The nearest active aurora grid cell is about ${round(analysis.nearestDistance, 1)} degrees away, with a local oval signal near ${analysis.localOvalProbability}%.`);

  if (!isNight) {
    insights.push("Local daylight reduces immediate viewing chances even when geomagnetic activity is elevated, so the next dark window matters a lot.");
  } else if (latestKp < analysis.requiredKp) {
    insights.push("It is dark locally, but current Kp is still below the typical latitude threshold, so this is more of a watch window than a likely event.");
  } else {
    insights.push("It is already dark locally and geomagnetic activity is supportive, so this is the best type of near-term setup for visible aurora.");
  }

  return insights;
}

function renderInsights(items) {
  elements.insightList.innerHTML = "";
  items.forEach((item) => {
    const block = document.createElement("div");
    block.className = "insight";
    block.textContent = item;
    elements.insightList.appendChild(block);
  });
}

function sampleRecentKpSeries(series, sampleCount = 8) {
  if (series.length <= sampleCount) {
    return series;
  }

  const start = Math.max(0, series.length - 240);
  const windowed = series.slice(start);
  const step = Math.max(1, Math.floor(windowed.length / sampleCount));
  const sampled = [];

  for (let index = windowed.length - sampleCount * step; index < windowed.length; index += step) {
    if (index >= 0 && windowed[index]) {
      sampled.push(windowed[index]);
    }
  }

  return sampled.slice(-sampleCount);
}

function renderKpChart(series, timeZone) {
  const recent = sampleRecentKpSeries(series, 8);
  elements.kpChart.innerHTML = "";

  if (!recent.length) {
    elements.kpSummary.textContent = "Recent Kp data could not be loaded.";
    return;
  }

  recent.forEach((entry) => {
    const bar = document.createElement("div");
    bar.className = `kp-bar${entry.kp >= 5 ? " kp-bar--storm" : ""}`;

    const value = document.createElement("div");
    value.className = "kp-bar__value";
    value.textContent = round(entry.kp, 1);

    const column = document.createElement("div");
    column.className = "kp-bar__column";
    column.style.height = `${Math.max(24, (entry.kp / 9) * 150)}px`;

    const time = document.createElement("div");
    time.className = "kp-bar__time";
    time.textContent = formatShortHour(entry.timeTag, timeZone);

    bar.append(value, column, time);
    elements.kpChart.appendChild(bar);
  });

  const latest = recent[recent.length - 1];
  const average = recent.reduce((sum, item) => sum + item.kp, 0) / recent.length;
  elements.kpSummary.textContent = `Latest Kp is ${round(latest.kp, 1)} and the recent average is ${round(average, 1)}. Values above Kp 5 usually indicate storm-level geomagnetic activity.`;
}

function getCanvasContext() {
  if (!elements.map) {
    return null;
  }
  return elements.map.getContext("2d");
}

function lonToX(longitude, width) {
  return ((longitude + 180) / 360) * width;
}

function latToY(latitude, height, hemisphere) {
  if (hemisphere === "south") {
    return ((Math.abs(latitude) - MAP_EDGE_LAT) / (MAP_POLAR_LAT - MAP_EDGE_LAT)) * height;
  }

  return ((MAP_POLAR_LAT - latitude) / (MAP_POLAR_LAT - MAP_EDGE_LAT)) * height;
}

function drawAuroraMap(ovationPoints, city, analysis) {
  const context = getCanvasContext();
  if (!context) {
    return;
  }

  const width = elements.map.width;
  const height = elements.map.height;

  context.clearRect(0, 0, width, height);

  const gradient = context.createLinearGradient(0, 0, 0, height);
  gradient.addColorStop(0, "#0c1a21");
  gradient.addColorStop(1, "#081217");
  context.fillStyle = gradient;
  context.fillRect(0, 0, width, height);

  context.strokeStyle = "rgba(255,255,255,0.08)";
  context.lineWidth = 1;

  const hemisphere = city && city.latitude < 0 ? "south" : "north";
  const latitudeLabels = hemisphere === "south" ? [-40, -50, -60, -70, -80] : [40, 50, 60, 70, 80];

  latitudeLabels.forEach((latitude) => {
    const y = latToY(latitude, height, hemisphere);
    context.beginPath();
    context.moveTo(0, y);
    context.lineTo(width, y);
    context.stroke();

    context.fillStyle = "rgba(255,255,255,0.45)";
    context.font = "12px Space Grotesk";
    context.fillText(`${Math.abs(latitude)}${hemisphere === "south" ? "S" : "N"}`, 10, y - 6);
  });

  [-150, -90, -30, 30, 90, 150].forEach((longitude) => {
    const x = lonToX(longitude, width);
    context.beginPath();
    context.moveTo(x, 0);
    context.lineTo(x, height);
    context.stroke();
  });

  ovationPoints
    .filter((point) => (
      hemisphere === "south"
        ? point.latitude <= -MAP_EDGE_LAT
        : point.latitude >= MAP_EDGE_LAT
    ))
    .forEach((point) => {
      const x = lonToX(point.longitude, width);
      const y = latToY(point.latitude, height, hemisphere);
      const intensity = clamp(point.probability / 100, 0, 1);
      const radius = 2 + intensity * 3.6;
      const pointGradient = context.createRadialGradient(x, y, 0, x, y, radius * 2.8);

      pointGradient.addColorStop(0, `rgba(239, 143, 84, ${0.35 + intensity * 0.45})`);
      pointGradient.addColorStop(0.4, `rgba(132, 239, 201, ${0.18 + intensity * 0.42})`);
      pointGradient.addColorStop(1, "rgba(132, 239, 201, 0)");

      context.fillStyle = pointGradient;
      context.beginPath();
      context.arc(x, y, radius * 2.8, 0, Math.PI * 2);
      context.fill();
    });

  if (city) {
    const x = lonToX(city.longitude, width);
    const clampedLatitude = hemisphere === "south"
      ? clamp(city.latitude, -MAP_POLAR_LAT, -MAP_EDGE_LAT)
      : clamp(city.latitude, MAP_EDGE_LAT, MAP_POLAR_LAT);
    const y = latToY(clampedLatitude, height, hemisphere);

    context.fillStyle = "#f7f8f4";
    context.beginPath();
    context.arc(x, y, 5, 0, Math.PI * 2);
    context.fill();

    context.strokeStyle = "rgba(247,248,244,0.4)";
    context.lineWidth = 2;
    context.beginPath();
    context.arc(x, y, 12 + analysis.probability * 0.18, 0, Math.PI * 2);
    context.stroke();

    context.font = "bold 14px Space Grotesk";
    context.fillStyle = "#f7f8f4";
    context.fillText(city.name.split(",")[0], x + 12, y - 10);
  }
}

function updateBadges(isNight, latestKp, requiredKp) {
  elements.nightBadge.textContent = isNight ? "Local sky is currently dark" : "Local sky is not dark yet";
  elements.nightBadge.classList.toggle("is-warn", !isNight);

  const stormReady = latestKp >= requiredKp;
  elements.stormBadge.textContent = stormReady
    ? `Kp is supportive at ${round(latestKp, 1)}`
    : `Kp is below the estimated threshold at ${round(latestKp, 1)}`;
  elements.stormBadge.classList.toggle("is-warn", !stormReady);
}

async function loadNoaaData() {
  const [ovationRaw, kpRaw, kpForecastRaw] = await Promise.all([
    fetchJson(NOAA_OVATION_URL),
    fetchJson(NOAA_KP_URL),
    fetchJson(NOAA_KP_FORECAST_URL)
  ]);

  state.ovation = normalizeOvation(ovationRaw);
  state.kpSeries = normalizeKpSeries(kpRaw);
  state.kpForecast = normalizeKpForecast(kpForecastRaw);
}

async function runForecast(cityQuery) {
  elements.submitButton.disabled = true;
  setStatus(`Resolving ${cityQuery} and refreshing the latest aurora feeds.`);

  try {
    if (!state.ovation || !state.kpSeries.length || !state.kpForecast.length) {
      await loadNoaaData();
    }

    const city = await geocodeCity(cityQuery);
    const sunData = await fetchSunWindow(city.latitude, city.longitude);

    const latestKp = state.kpSeries[state.kpSeries.length - 1]?.kp ?? 0;
    const analysis = evaluateCityAgainstOvation(city, state.ovation.points, latestKp);
    const nightWindow = getNightWindow(sunData);
    const currentNightState = isTimeWithinWindow(new Date(), nightWindow);
    const peakWindow = choosePeakForecastWindow(state.kpForecast, nightWindow);
    const insights = buildInsights(city, analysis, latestKp, currentNightState);

    state.selectedCity = city;

    elements.probabilityValue.textContent = `${analysis.probability}%`;
    elements.probabilityNote.textContent = "Derived from the live OVATION oval, current Kp, and the city's latitude.";
    elements.kpValue.textContent = round(latestKp, 1);
    elements.kpNote.textContent = `Latest NOAA SWPC reading${state.kpSeries.length ? ` at ${formatDateTime(state.kpSeries[state.kpSeries.length - 1].timeTag, city.timezone)}` : ""}.`;
    elements.requiredKpValue.textContent = analysis.requiredKp;
    elements.requiredKpNote.textContent = `Estimated threshold for ${round(city.latitude, 2)} degrees latitude.`;

    elements.cityName.textContent = city.name;
    elements.cityCoordinates.textContent = `${round(city.latitude, 2)} latitude, ${round(city.longitude, 2)} longitude, timezone ${city.timezone}.`;

    if (nightWindow) {
      elements.darkWindowValue.textContent = `${formatShortTime(nightWindow.start, city.timezone)} - ${formatShortTime(nightWindow.end, city.timezone)}`;
    } else {
      elements.darkWindowValue.textContent = "Night window unavailable";
    }

    if (peakWindow) {
      elements.peakWindowValue.textContent = `${formatDateTime(peakWindow.date, city.timezone)} at Kp ${round(peakWindow.kp, 1)}`;
      elements.bestTimeValue.textContent = formatDateTime(peakWindow.date, city.timezone);
      elements.bestTimeNote.textContent = `Best nearby forecast block from the NOAA Kp forecast for ${city.name}.`;
      elements.timeSummary.textContent = `The tool recommends prioritizing ${formatDateTime(peakWindow.date, city.timezone)} because it is the strongest forecast block near the local dark window.`;
    } else {
      elements.peakWindowValue.textContent = "Forecast window unavailable";
      elements.bestTimeValue.textContent = currentNightState ? "Now while dark" : "Next dark window";
      elements.bestTimeNote.textContent = "Using local darkness because the forecast series did not expose a stronger peak block.";
      elements.timeSummary.textContent = "The best viewing strategy is to watch the next fully dark period and refresh the tool for changes in Kp.";
    }

    updateBadges(currentNightState, latestKp, analysis.requiredKp);
    renderInsights(insights);
    renderKpChart(state.kpSeries, city.timezone);
    drawAuroraMap(state.ovation.points, city, analysis);

    setStatus(`Live forecast ready for ${city.name}. NOAA aurora and Kp feeds updated successfully.`);
  } catch (error) {
    console.error(error);
    setStatus(error.message || "Unable to calculate the aurora forecast right now.", true);
  } finally {
    elements.submitButton.disabled = false;
  }
}

elements.form?.addEventListener("submit", (event) => {
  event.preventDefault();
  const cityQuery = elements.cityInput.value.trim();
  if (!cityQuery) {
    setStatus("Enter a city before running the aurora forecast.", true);
    return;
  }

  runForecast(cityQuery);
});

window.addEventListener("resize", () => {
  if (state.ovation && state.selectedCity && state.kpSeries.length) {
    const latestKp = state.kpSeries[state.kpSeries.length - 1]?.kp ?? 0;
    const analysis = evaluateCityAgainstOvation(state.selectedCity, state.ovation.points, latestKp);
    drawAuroraMap(state.ovation.points, state.selectedCity, analysis);
  }
});

runForecast(DEFAULT_CITY);
