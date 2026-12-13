const queryInput = document.querySelector("#query");
const form = document.querySelector("#finder");
const suggestBox = document.querySelector("#suggest");
const status = document.querySelector("#status");
const topbar = document.querySelector(".topbar");
const stage = document.querySelector("#stage");
const watch = document.querySelector(".watch");
const queue = document.querySelector(".queue");
const side = document.querySelector(".side");
const belowPlayer = document.querySelector("#below-player");
const frame = document.querySelector(".frame");
const wideQuery = window.matchMedia("(min-width: 861px)");
const title = document.querySelector("#title");
const dockTitle = document.querySelector("#dock-title");
const expandButton = document.querySelector("#expand");
const author = document.querySelector("#author");
const results = document.querySelector("#results");
const resultsHeading = document.querySelector("#results-heading");
const home = document.querySelector("#home");
const searchView = document.querySelector("#search-view");
const homeLink = document.querySelector("#home-link");
const related = document.querySelector("#related");
const historyBox = document.querySelector("#history");
const themeButton = document.querySelector("#theme");
const clearHistory = document.querySelector("#clear-history");
const prevPage = document.querySelector("#prev-page");
const nextPage = document.querySelector("#next-page");
const pageLabel = document.querySelector("#page-label");
const autoNextInput = document.querySelector("#auto-next");
const incognitoInput = document.querySelector("#incognito");

const HISTORY_KEY = "freemium-tube-history";
const THEME_KEY = "freemium-tube-theme";
const AUTO_KEY = "freemium-tube-autonext";
const INCOGNITO_KEY = "freemium-tube-incognito";

let ytPlayer = null;
let apiReady;
let playerReady;
let nextQueue = [];
let currentId = "";
let usingPlaylist = false;
let videoOpen = false;
let advancing = false;
let playGeneration = 0;
let searchQuery = "";
let pageTokens = [""];
let pageIndex = 0;
let nextToken = "";
const HOME_SHELVES = [
  ["Music", "music"],
  ["News", "news"],
  ["Games", "gaming"],
  ["Talk", "podcast"],
];
let embedHost = "https://www.youtube.com";
let suppressEnd = false;
let suggestTimer = 0;
let suggestGeneration = 0;
let activeSuggest = -1;

function setStatus(message, kind = "") {
  status.textContent = message;
  status.dataset.kind = kind;
}

const VIDEO_ID = /^[a-zA-Z0-9_-]{11}$/;
const LIST_ID = /^[a-zA-Z0-9_-]{12,80}$/;

function parseTarget(input) {
  const raw = String(input || "").trim();
  if (!raw) return null;
  if (VIDEO_ID.test(raw)) return { videoId: raw, listId: null };
  let url;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^www\./, "");
  const youtubeHost = host === "youtu.be" || host === "youtube.com" || host.endsWith(".youtube.com") || host === "youtube-nocookie.com";
  if (!youtubeHost) return null;
  const listId = LIST_ID.test(url.searchParams.get("list") || "") ? url.searchParams.get("list") : null;
  if (host === "youtu.be") {
    const id = url.pathname.split("/").filter(Boolean)[0] || "";
    return VIDEO_ID.test(id) ? { videoId: id, listId } : null;
  }
  const watchId = url.searchParams.get("v") || "";
  if (VIDEO_ID.test(watchId)) return { videoId: watchId, listId };
  const parts = url.pathname.split("/").filter(Boolean);
  if (parts.length >= 2 && ["embed", "shorts", "live", "v"].includes(parts[0]) && VIDEO_ID.test(parts[1])) {
    return { videoId: parts[1], listId };
  }
  if (listId) return { videoId: null, listId };
  return null;
}

async function resolveLink(input) {
  const target = parseTarget(input);
  if (!target) throw new Error("Paste a YouTube link or an 11-character video id.");
  const video = {
    ...target,
    title: target.videoId ? "YouTube video" : "YouTube playlist",
    author: "",
    thumbnail: target.videoId ? `https://i.ytimg.com/vi/${target.videoId}/hqdefault.jpg` : "",
  };
  if (!target.videoId) return video;
  try {
    const endpoint = new URL("https://www.youtube.com/oembed");
    endpoint.searchParams.set("url", `https://www.youtube.com/watch?v=${target.videoId}`);
    endpoint.searchParams.set("format", "json");
    const response = await fetch(endpoint);
    if (response.ok) {
      const data = await response.json();
      video.title = data.title || video.title;
      video.author = data.author_name || "";
    }
  } catch {
    // The official player can still start when the title lookup fails.
  }
  return video;
}

async function getJson(path) {
  const url = new URL(path, location.origin);
  if (url.pathname === "/api/resolve") return resolveLink(url.searchParams.get("q") || "");
  if (url.pathname === "/api/related" || url.pathname === "/api/suggest") return { items: [] };
  if (url.pathname === "/api/search") {
    throw new Error("Search runs in the local app. Paste a YouTube link to play it here.");
  }
  throw new Error("Not available on this page.");
}

function readHistory() {
  try {
    const items = JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]");
    return Array.isArray(items) ? items : [];
  } catch {
    return [];
  }
}

function writeHistory(items) {
  localStorage.setItem(HISTORY_KEY, JSON.stringify(items.slice(0, 24)));
}

function remember(video) {
  if (!video.videoId || incognitoInput.checked) return;
  const next = [
    {
      id: video.videoId,
      title: video.title,
      channel: video.author || "",
      thumbnail: video.thumbnail,
    },
    ...readHistory().filter((item) => item.id !== video.videoId),
  ];
  writeHistory(next);
  renderHistory();
}

function card(video, onPick) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "card";
  const image = document.createElement("img");
  image.alt = "";
  image.src = video.thumbnail || `https://i.ytimg.com/vi/${video.id}/hqdefault.jpg`;
  const copy = document.createElement("span");
  copy.className = "copy";
  const heading = document.createElement("strong");
  heading.textContent = video.title || "Untitled";
  const meta = document.createElement("span");
  meta.textContent = [video.channel, video.duration, video.views, video.published].filter(Boolean).join(" · ");
  copy.append(heading, meta);
  button.append(image, copy);
  button.addEventListener("click", () => onPick(video));
  return button;
}

function fillCards(container, items, emptyText) {
  container.replaceChildren();
  if (!items.length) {
    const note = document.createElement("p");
    note.className = "empty";
    note.textContent = emptyText;
    container.append(note);
    return;
  }
  for (const item of items) {
    container.append(card(item, (video) => play(video.id)));
  }
}

function renderHistory() {
  const hidden = incognitoInput.checked;
  clearHistory.hidden = hidden;
  if (hidden) {
    historyBox.replaceChildren();
    const note = document.createElement("p");
    note.className = "empty";
    note.textContent = "Incognito is on. This browser keeps no watch list.";
    historyBox.append(note);
    return;
  }
  fillCards(historyBox, readHistory(), "No history yet.");
}

function syncStickyOffsets() {
  const bar = topbar.getBoundingClientRect().height;
  const docked = stage.classList.contains("is-docked");
  const stageH = stage.hidden || docked ? 0 : stage.getBoundingClientRect().height;
  const frameH = frame.getBoundingClientRect().height;
  document.documentElement.style.setProperty("--topbar-h", `${Math.ceil(bar)}px`);
  document.documentElement.style.setProperty("--stage-h", `${Math.ceil(stageH)}px`);
  document.documentElement.style.setProperty("--frame-h", `${Math.ceil(frameH)}px`);
}

function placeQueue() {
  const docked = stage.classList.contains("is-docked");
  if (!stage.hidden && !docked && wideQuery.matches) watch.append(queue);
  else if (!stage.hidden && !docked) belowPlayer.append(queue);
  else side.prepend(queue);
}

function setDock(on) {
  stage.classList.toggle("is-docked", on);
  document.body.classList.toggle("has-dock", on);
  placeQueue();
  syncStickyOffsets();
}

function syncAddress(videoId) {
  const address = new URL(location.href);
  if (videoId && !incognitoInput.checked) address.searchParams.set("v", videoId);
  else address.searchParams.delete("v");
  history.replaceState({}, "", address);
}

function ensureApi() {
  if (window.YT?.Player) return Promise.resolve();
  if (apiReady) return apiReady;
  apiReady = new Promise((resolve) => {
    const previous = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      if (typeof previous === "function") previous();
      resolve();
    };
    const script = document.createElement("script");
    script.src = "https://www.youtube.com/iframe_api";
    document.head.append(script);
  });
  return apiReady;
}

function onStateChange(event) {
  if (suppressEnd) return;
  if (event.data !== window.YT?.PlayerState?.ENDED) return;
  if (advancing || !autoNextInput.checked || usingPlaylist || !nextQueue.length) return;
  const next = nextQueue[0];
  if (!next?.id || next.id === currentId) return;
  advancing = true;
  play(next.id, { keepDock: stage.classList.contains("is-docked") }).finally(() => {
    advancing = false;
  });
}

function desiredHost() {
  return incognitoInput.checked ? "https://www.youtube-nocookie.com" : "https://www.youtube.com";
}

function resetPlayerSlot() {
  const frame = document.querySelector(".frame");
  frame.replaceChildren();
  const slot = document.createElement("div");
  slot.id = "player";
  frame.append(slot);
}

async function mountPlayer(video) {
  await ensureApi();
  const host = desiredHost();
  if (ytPlayer && host !== embedHost) {
    suppressEnd = true;
    ytPlayer.destroy();
    ytPlayer = null;
    resetPlayerSlot();
  }
  const playerVars = {
    autoplay: 1,
    rel: 0,
    playsinline: 1,
    origin: location.origin,
  };
  if (video.listId && !incognitoInput.checked) {
    playerVars.list = video.listId;
    playerVars.listType = "playlist";
  }
  if (!ytPlayer) {
    playerReady = new Promise((resolve) => {
      ytPlayer = new YT.Player("player", {
        host,
        width: "100%",
        height: "100%",
        videoId: video.videoId || undefined,
        playerVars,
        events: {
          onReady: () => resolve(),
          onStateChange,
        },
      });
    });
    embedHost = host;
    try {
      await playerReady;
    } finally {
      suppressEnd = false;
    }
    return;
  }
  await playerReady;
  if (video.listId && !video.videoId) {
    ytPlayer.loadPlaylist({ list: video.listId, listType: "playlist" });
    return;
  }
  ytPlayer.loadVideoById(video.videoId);
}

async function play(input, options = {}) {
  const generation = ++playGeneration;
  setStatus("Opening video…");
  const video = await getJson(`/api/resolve?q=${encodeURIComponent(input)}`);
  if (generation !== playGeneration) return;
  currentId = video.videoId || "";
  usingPlaylist = Boolean(video.listId) && !incognitoInput.checked;
  videoOpen = Boolean(video.videoId || video.listId);
  nextQueue = [];
  title.textContent = video.title;
  dockTitle.textContent = video.title;
  document.title = video.title ? `${video.title} — Freemium Tube` : "Freemium Tube";
  author.textContent = video.author || (video.listId ? "Playlist" : "");
  stage.hidden = false;
  if (!options.keepDock) {
    setDock(false);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
  syncAddress(video.videoId);
  remember(video);
  const mountTask = mountPlayer(video);
  if (!video.videoId) {
    related.replaceChildren();
    await mountTask;
    if (generation === playGeneration) setStatus("");
    return;
  }
  try {
    const data = await getJson(`/api/related?v=${video.videoId}`);
    if (generation !== playGeneration) return;
    nextQueue = data.items;
    fillCards(related, data.items, "No related videos.");
  } catch (error) {
    if (generation !== playGeneration) return;
    nextQueue = [];
    related.replaceChildren();
    setStatus(error.message, "error");
  }
  await mountTask;
  if (generation === playGeneration && !status.dataset.kind) setStatus("");
}

function markShelf(q) {
  for (const chip of document.querySelectorAll("[data-chip]")) {
    chip.setAttribute("aria-pressed", String(chip.dataset.chip === q));
  }
}

function showPager() {
  const paging = pageIndex > 0 || Boolean(nextToken);
  prevPage.hidden = pageIndex === 0;
  nextPage.hidden = !nextToken;
  pageLabel.hidden = !paging;
  pageLabel.textContent = paging ? `Page ${pageIndex + 1}` : "";
}

function shelfRow(items) {
  const row = document.createElement("div");
  row.className = "shelf-row";
  if (!items.length) {
    const note = document.createElement("p");
    note.className = "empty";
    note.textContent = "Nothing to show.";
    row.append(note);
    return row;
  }
  for (const item of items) row.append(card(item, (video) => play(video.id)));
  return row;
}

function showSearchView() {
  home.hidden = true;
  searchView.hidden = false;
}

async function showHome() {
  searchView.hidden = true;
  home.hidden = false;
  markShelf("");
  home.replaceChildren();
  if (!incognitoInput.checked && readHistory().length) {
    const section = document.createElement("section");
    section.className = "shelf";
    const heading = document.createElement("h2");
    heading.textContent = "Continue";
    section.append(heading, shelfRow(readHistory().slice(0, 8)));
    home.append(section);
  }
  const note = document.createElement("p");
  note.className = "empty";
  note.textContent = "Paste a YouTube link above. Search and related videos stay on the local app.";
  home.append(note);
}

async function search() {
  setStatus("Search runs in the local app. Paste a YouTube link to play it here.", "error");
}

expandButton.addEventListener("click", () => {
  setDock(false);
  window.scrollTo({ top: 0, behavior: "smooth" });
});

prevPage.addEventListener("click", () => {
  const page = pageIndex - 1;
  search(searchQuery, pageTokens[page] || "", page).catch((error) => setStatus(error.message, "error"));
});

nextPage.addEventListener("click", () => {
  if (!nextToken) return;
  search(searchQuery, nextToken, pageIndex + 1).catch((error) => setStatus(error.message, "error"));
});

function hideSuggest() {
  suggestBox.hidden = true;
  suggestBox.replaceChildren();
  queryInput.setAttribute("aria-expanded", "false");
  activeSuggest = -1;
}

function showSuggest(items) {
  suggestBox.replaceChildren();
  if (!items.length) {
    hideSuggest();
    return;
  }
  for (const text of items) {
    const option = document.createElement("button");
    option.type = "button";
    option.setAttribute("role", "option");
    option.textContent = text;
    option.addEventListener("mousedown", (event) => {
      event.preventDefault();
      queryInput.value = text;
      hideSuggest();
      search(text).catch((error) => setStatus(error.message, "error"));
    });
    suggestBox.append(option);
  }
  suggestBox.hidden = false;
  queryInput.setAttribute("aria-expanded", "true");
}

function scheduleSuggest() {
  clearTimeout(suggestTimer);
  const q = queryInput.value.trim();
  if (q.length < 2 || looksLikeVideo(q)) {
    hideSuggest();
    return;
  }
  suggestTimer = setTimeout(async () => {
    const generation = ++suggestGeneration;
    try {
      const data = await getJson(`/api/suggest?q=${encodeURIComponent(q)}`);
      if (generation !== suggestGeneration || queryInput.value.trim() !== q) return;
      showSuggest(data.items || []);
    } catch {
      if (generation === suggestGeneration) hideSuggest();
    }
  }, 160);
}

function moveSuggest(step) {
  const options = [...suggestBox.querySelectorAll("button")];
  if (!options.length) return;
  activeSuggest = (activeSuggest + step + options.length) % options.length;
  options.forEach((option, index) => {
    option.setAttribute("aria-selected", String(index === activeSuggest));
  });
}

queryInput.addEventListener("input", scheduleSuggest);
queryInput.addEventListener("keydown", (event) => {
  if (suggestBox.hidden) return;
  if (event.key === "ArrowDown") {
    event.preventDefault();
    moveSuggest(1);
  } else if (event.key === "ArrowUp") {
    event.preventDefault();
    moveSuggest(-1);
  } else if (event.key === "Escape") {
    hideSuggest();
  } else if (event.key === "Enter" && activeSuggest >= 0) {
    event.preventDefault();
    const chosen = suggestBox.querySelectorAll("button")[activeSuggest];
    queryInput.value = chosen.textContent;
    hideSuggest();
    form.requestSubmit();
  }
});
queryInput.addEventListener("blur", () => {
  setTimeout(hideSuggest, 120);
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  hideSuggest();
  const q = queryInput.value.trim();
  if (!q) return;
  try {
    if (looksLikeVideo(q)) await play(q);
    else await search(q);
  } catch (error) {
    setStatus(error.message, "error");
  }
});

function looksLikeVideo(value) {
  if (/^[a-zA-Z0-9_-]{11}$/.test(value)) return true;
  return /youtu\.be\/|youtube\.com|youtube-nocookie\.com/i.test(value);
}

for (const chip of document.querySelectorAll("[data-chip]")) {
  chip.addEventListener("click", async () => {
    queryInput.value = chip.dataset.chip;
    try {
      await search(chip.dataset.chip);
    } catch (error) {
      setStatus(error.message, "error");
    }
  });
}

clearHistory.addEventListener("click", () => {
  writeHistory([]);
  renderHistory();
  if (!home.hidden) showHome().catch((error) => setStatus(error.message, "error"));
});

homeLink.addEventListener("click", () => {
  queryInput.value = "";
  window.scrollTo({ top: 0, behavior: "smooth" });
  showHome().catch((error) => setStatus(error.message, "error"));
});

function applyTheme(theme) {
  document.body.dataset.theme = theme;
  const dark = theme === "dark";
  themeButton.textContent = dark ? "Light" : "Dark";
  themeButton.setAttribute("aria-pressed", String(dark));
  localStorage.setItem(THEME_KEY, theme);
}

themeButton.addEventListener("click", () => {
  applyTheme(document.body.dataset.theme === "dark" ? "light" : "dark");
});

autoNextInput.checked = localStorage.getItem(AUTO_KEY) !== "off";
autoNextInput.addEventListener("change", () => {
  localStorage.setItem(AUTO_KEY, autoNextInput.checked ? "on" : "off");
});

incognitoInput.checked = localStorage.getItem(INCOGNITO_KEY) === "on";
incognitoInput.addEventListener("change", () => {
  localStorage.setItem(INCOGNITO_KEY, incognitoInput.checked ? "on" : "off");
  syncAddress(incognitoInput.checked ? "" : currentId);
  renderHistory();
  if (!home.hidden) showHome().catch((error) => setStatus(error.message, "error"));
  if (videoOpen && currentId) {
    mountPlayer({ videoId: currentId }).catch((error) => setStatus(error.message, "error"));
  }
});

new ResizeObserver(() => syncStickyOffsets()).observe(topbar);
new ResizeObserver(() => syncStickyOffsets()).observe(stage);
new ResizeObserver(() => syncStickyOffsets()).observe(frame);
wideQuery.addEventListener("change", () => {
  placeQueue();
  syncStickyOffsets();
});
placeQueue();

applyTheme(localStorage.getItem(THEME_KEY) === "dark" ? "dark" : "light");
renderHistory();
showHome().catch((error) => setStatus(error.message, "error"));

const initial = new URL(location.href).searchParams.get("v");
if (initial) {
  play(initial).catch((error) => setStatus(error.message, "error"));
}
