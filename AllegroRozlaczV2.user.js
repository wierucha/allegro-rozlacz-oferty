// ==UserScript==
// @name         Allegro – rozłącz te same oferty
// @namespace    https://github.com/wierucha/allegro-rozlacz-oferty
// @version      2.0.0
// @description  Przywraca na Allegro rozłączanie ofert: wszystkie oferty na jednej liście, z koszykiem, ulubionymi, porównywarką, ukrywaniem sprzedawców, historią cen i szukaniem w opisach
// @author       wierucha (fork projektu picakia/allegro-rozlacz-oferty)
// @license      MIT
// @homepageURL  https://github.com/wierucha/allegro-rozlacz-oferty
// @supportURL   https://github.com/wierucha/allegro-rozlacz-oferty/issues
// @updateURL    https://raw.githubusercontent.com/wierucha/allegro-rozlacz-oferty/master/AllegroRozlaczV2.user.js
// @downloadURL  https://raw.githubusercontent.com/wierucha/allegro-rozlacz-oferty/master/AllegroRozlaczV2.user.js
// @match        https://allegro.pl/kategoria/*
// @match        https://allegro.pl/listing*
// @match        https://geo.captcha-delivery.com/captcha/*
// @icon         https://www.google.com/s2/favicons?sz=64&domain=allegro.pl
// @grant        GM_xmlhttpRequest
// @connect      allegrolokalnie.pl
// ==/UserScript==

// --- Captcha auto-solver: runs inside geo.captcha-delivery.com iframe ---
if (window.location.hostname === "geo.captcha-delivery.com") {
  (async () => {
    const sleep = ms => new Promise(r => setTimeout(r, ms));

    const waitForEl = (selector, timeout = 15000) => new Promise((resolve, reject) => {
      const start = Date.now();
      const check = setInterval(() => {
        const el = document.querySelector(selector);
        if (el) { clearInterval(check); resolve(el); }
        else if (Date.now() - start > timeout) { clearInterval(check); reject(new Error(`Timeout waiting for ${selector}`)); }
      }, 200);
    });

    try {
      const confirmBtn = await waitForEl('#captcha_display_button button', 10000);
      confirmBtn.click();

      await sleep(500);
      const sliderIcon = await waitForEl('.sliderIcon', 15000);
      const targetIcon = await waitForEl('.sliderTargetIcon', 5000);
      await sleep(300 + Math.random() * 200);

      const startRect = sliderIcon.getBoundingClientRect();
      const endRect = targetIcon.getBoundingClientRect();
      const startX = startRect.left + startRect.width / 2;
      const startY = startRect.top + startRect.height / 2;
      const endX = endRect.left + endRect.width / 2;
      const endY = endRect.top + endRect.height / 2;

      const fire = (type, x, y, target) => {
        target.dispatchEvent(new MouseEvent(type, {
          bubbles: true, cancelable: true, clientX: x, clientY: y, buttons: 1, view: unsafeWindow
        }));
      };

      fire('mousemove', startX, startY, sliderIcon);
      await sleep(100 + Math.random() * 150);
      fire('mousedown', startX, startY, sliderIcon);
      await sleep(50);

      const steps = 40;
      for (let i = 0; i <= steps; i++) {
        const progress = i / steps;
        const ease = progress < 0.5 ? 2 * progress * progress : 1 - Math.pow(-2 * progress + 2, 2) / 2;
        const currentX = startX + (endX - startX) * ease;
        const currentY = startY + (endY - startY) * ease + (Math.random() - 0.5) * 2;
        const target = document.elementFromPoint(currentX, currentY) || document.body;
        fire('mousemove', currentX, currentY, target);
        await sleep(8 + Math.random() * 12);
      }

      await sleep(50 + Math.random() * 120);
      const finalTarget = document.elementFromPoint(endX, endY) || document.body;
      fire('mouseup', endX, endY, finalTarget);
    } catch (e) {
      console.warn('[Captcha solver]', e.message);
    }
  })();
  return;
}

// Settings management (localStorage-backed)
const SETTINGS_PREFIX = "allegro_rozlacz_";
const SETTINGS_DEFAULTS = {
  fastMode: false,
  burstLimit: 50,
  burstStaggerMs: 10,
  cleanOffers: false,
  earlyBlacklist: false,
  blacklistEnabled: false,
  autoClearCookies: false,
  burstReset: false,
  // 2.0
  promotedMode: "end", // "normal" | "end" | "hide"
  onlyFreeShipping: false,
  groupBySeller: false,
  trackPrices: true,
  autoRestore: false,
  autoRestoreMaxPages: 2,
};
const getSetting = key => {
  const raw = localStorage.getItem(SETTINGS_PREFIX + key);
  if (raw === null) return SETTINGS_DEFAULTS[key];
  if (raw === "true") return true;
  if (raw === "false") return false;
  const num = Number(raw);
  return isNaN(num) ? raw : num;
};
const setSetting = (key, val) => localStorage.setItem(SETTINGS_PREFIX + key, String(val));

// Convenience accessors
const isFastMode = () => getSetting("fastMode");
const getBurstLimit = () => getSetting("burstLimit");
const getBurstStaggerMs = () => getSetting("burstStaggerMs");
const isCleanOffers = () => getSetting("cleanOffers");
const isAutoClearCookies = () => getSetting("autoClearCookies");
const isBurstReset = () => getSetting("burstReset");
const isEarlyBlacklist = () => getSetting("earlyBlacklist");
const promotedMode = () => (["normal", "end", "hide"].includes(getSetting("promotedMode")) ? getSetting("promotedMode") : "end");
const isOnlyFreeShipping = () => getSetting("onlyFreeShipping");
const isGroupBySeller = () => getSetting("groupBySeller");
const isTrackPrices = () => getSetting("trackPrices");
const isAutoRestore = () => getSetting("autoRestore");
const autoRestoreMaxPages = () => Math.max(1, Number(getSetting("autoRestoreMaxPages")) || 2);

let articleList = [];
let _burstCount = 0;

const escapeHTML = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

// Blacklist management
const BLACKLIST_KEY = "allegro_rozlacz_blacklist";
const getBlacklist = () => {
  try {
    const list = JSON.parse(localStorage.getItem(BLACKLIST_KEY) || "[]");
    return Array.isArray(list) ? list.filter(p => typeof p === "string" && p.trim()) : [];
  } catch (e) {
    console.warn("Blacklist in localStorage is corrupted, ignoring it", e);
    return [];
  }
};
const isBlacklisted = (title, blacklist = getBlacklist()) => {
  const lower = String(title || "").toLowerCase();
  return blacklist.find(phrase => lower.includes(phrase.toLowerCase())) || null;
};
const saveBlacklist = list => localStorage.setItem(BLACKLIST_KEY, JSON.stringify(list));
const isBlacklistEnabled = () => getSetting("blacklistEnabled");
const setBlacklistEnabled = val => setSetting("blacklistEnabled", val);

// =====================================================================
// Settings + word-list windows (plain language for non-technical users)
// =====================================================================
const SPEED_PRESETS = {
  safe: { fastMode: false, burstLimit: SETTINGS_DEFAULTS.burstLimit, burstStaggerMs: SETTINGS_DEFAULTS.burstStaggerMs },
  fast: { fastMode: true, burstLimit: 15, burstStaggerMs: 150 },
  turbo: { fastMode: true, burstLimit: 50, burstStaggerMs: 10 },
};
const currentSpeed = () => {
  if (!isFastMode()) return "safe";
  for (const key of ["fast", "turbo"]) {
    const p = SPEED_PRESETS[key];
    if (getBurstLimit() === p.burstLimit && getBurstStaggerMs() === p.burstStaggerMs) return key;
  }
  return "custom";
};
const wordsLabel = n => n + " " + plural(n, "słowo", "słowa", "słów");

// Shared modal shell: overlay click, × and Esc close it
const openModal = (id, html, onClose = () => {}, { wide = false } = {}) => {
  if (document.getElementById(id)) return null;
  const overlay = document.createElement("div");
  overlay.id = id;
  overlay.className = "rz-modal-overlay";
  overlay.innerHTML = `<div class="rz-modal${wide ? " rz-wide" : ""}" role="dialog" aria-modal="true">${html}</div>`;
  document.body.appendChild(overlay);
  const onKey = e => {
    if (e.key === "Escape" && overlay === [...document.querySelectorAll(".rz-modal-overlay")].pop()) close();
  };
  const close = () => {
    if (!overlay.isConnected) return;
    document.removeEventListener("keydown", onKey, true);
    overlay.remove();
    onClose();
  };
  document.addEventListener("keydown", onKey, true);
  overlay.addEventListener("click", e => {
    if (e.target === overlay || e.target.closest("[data-close]")) close();
  });
  return { overlay, close };
};

const switchRow = (key, title, desc, checked, extra = "") => `
  <label class="rz-row">
    <span class="rz-row-text"><span class="rz-row-title">${title}</span><span class="rz-row-desc">${desc}</span>${extra}</span>
    <input type="checkbox" class="rz-switch" data-setting="${key}" ${checked ? "checked" : ""}>
  </label>`;

const openBlacklistPopup = (onClose = () => {}) => {
  const modal = openModal("blacklistPopup", `
    <div class="rz-modal-head"><h3>Słowa do ukrycia</h3><button type="button" class="rz-x" data-close aria-label="Zamknij">×</button></div>
    <p class="rz-modal-intro">Oferty, których tytuł zawiera któreś z tych słów, nie pojawią się na liście. Wpisz jedno słowo lub frazę w każdej linii — wielkość liter nie ma znaczenia.</p>
    <textarea id="blacklistTextarea" class="rz-textarea" spellcheck="false" placeholder="np.\netui\nuszkodzony\nna części"></textarea>
    <div class="rz-modal-foot"><span id="blacklistCount" class="rz-muted"></span><button type="button" class="rz-primary" data-close>Gotowe</button></div>
  `, () => {
    // Words added with the filter switched off: switch it on, that's what the user expects
    if (getBlacklist().length && !isBlacklistEnabled()) {
      setBlacklistEnabled(true);
      toast("Włączono ukrywanie ofert z wybranymi słowami.", { type: "ok", timeout: 3500 });
    }
    onClose();
  });
  if (!modal) return;
  const textarea = modal.overlay.querySelector("#blacklistTextarea");
  const countEl = modal.overlay.querySelector("#blacklistCount");
  textarea.value = getBlacklist().join("\n");
  const update = save => {
    const phrases = textarea.value.split("\n").map(l => l.trim()).filter(Boolean);
    if (save) saveBlacklist(phrases);
    countEl.textContent = phrases.length ? "Na liście: " + wordsLabel(phrases.length) : "Lista jest pusta";
  };
  update(false);
  textarea.addEventListener("input", () => update(true));
  textarea.focus();
};

const openSettingsPopup = () => {
  const speed = currentSpeed();
  const speedOption = (value, title, desc, badge = "") => `
    <label class="rz-option">
      <input type="radio" name="rzSpeed" value="${value}" ${speed === value ? "checked" : ""}>
      <span class="rz-option-body"><span class="rz-row-title">${title}${badge ? ` <span class="rz-badge">${badge}</span>` : ""}</span><span class="rz-row-desc">${desc}</span></span>
    </label>`;
  const blDesc = () => {
    const n = getBlacklist().length;
    return n ? `Na liście: ${wordsLabel(n)}.` : "Lista jest jeszcze pusta.";
  };
  const hiddenDesc = () => {
    const s = hiddenSellerNames().length, o = hiddenOffers().size;
    if (!s && !o) return "Na razie nic nie ukryto. Ukryć ofertę albo sprzedawcę możesz przyciskiem ⋯ na karcie oferty.";
    return "Ukryto " + [s ? `${s} ${plural(s, "sprzedawcę", "sprzedawców", "sprzedawców")}` : "", o ? `${o} ${plural(o, "ofertę", "oferty", "ofert")}` : ""]
      .filter(Boolean).join(" i ") + ".";
  };
  const pm = promotedMode();
  const modal = openModal("settingsPopup", `
    <div class="rz-modal-head"><h3>Ustawienia rozłączania</h3><button type="button" class="rz-x" data-close aria-label="Zamknij">×</button></div>

    <section class="rz-section">
      <h4>Szybkość pobierania</h4>
      <div class="rz-options">
        ${speedOption("safe", "Bezpieczna", "Pobiera oferty po kolei. Wolniej, ale Allegro prawie nigdy nie blokuje.", "zalecana")}
        ${speedOption("fast", "Szybka", "Kilka zapytań naraz. Czasem trzeba potwierdzić, że nie jesteś robotem.")}
        ${speedOption("turbo", "Bardzo szybka", "Najszybciej, ale Allegro często blokuje pobieranie na chwilę.")}
      </div>
      <p class="rz-hint" id="rzSpeedCustom" ${speed === "custom" ? "" : "hidden"}>Używasz własnych ustawień z sekcji „Zaawansowane”. Wybierz tryb powyżej, aby wrócić do gotowego.</p>
    </section>

    <section class="rz-section">
      <h4>Które oferty pokazywać</h4>
      ${switchRow("cleanOffers", "Tylko trafne oferty",
        "Ukrywa oferty, w których tytule brakuje któregoś słowa z wyszukiwania. Np. przy „koszulka deftones” zniknie „koszulka metallica”.",
        isCleanOffers())}
      ${switchRow("blacklistEnabled", "Ukrywaj oferty z wybranymi słowami",
        `Np. „etui”, „uszkodzony”. <span id="rzBlacklistInfo">${blDesc()}</span>`,
        isBlacklistEnabled(),
        '<button type="button" class="rz-link" id="sEditBlacklist">Edytuj słowa</button>')}
      ${switchRow("onlyFreeShipping", "Tylko z darmową dostawą",
        "Pokazuje wyłącznie oferty, za których dostawę nie trzeba dopłacać.",
        isOnlyFreeShipping())}
      <label class="rz-row">
        <span class="rz-row-text"><span class="rz-row-title">Oferty promowane</span><span class="rz-row-desc">Sprzedawcy płacą Allegro za wyróżnienie tych ofert, więc często nie są najtańsze.</span></span>
        <select class="rz-select" id="sPromoted">
          <option value="normal"${pm === "normal" ? " selected" : ""}>pokazuj normalnie</option>
          <option value="end"${pm === "end" ? " selected" : ""}>przenoś na koniec</option>
          <option value="hide"${pm === "hide" ? " selected" : ""}>ukrywaj</option>
        </select>
      </label>
      <div class="rz-row rz-row-static">
        <span class="rz-row-text"><span class="rz-row-title">Ukryte oferty i sprzedawcy</span><span class="rz-row-desc" id="rzHiddenInfo">${hiddenDesc()}</span>
        <button type="button" class="rz-link" id="sEditHidden">Zobacz listę ukrytych</button></span>
      </div>
    </section>

    <section class="rz-section">
      <h4>Wygodniejsze przeglądanie</h4>
      ${switchRow("trackPrices", "Zapamiętuj oferty i ceny",
        "Gdy znów rozłączysz to samo wyszukiwanie, nowe oferty i zmiany cen zostaną oznaczone. Wszystko zostaje tylko w tej przeglądarce.",
        isTrackPrices(),
        '<button type="button" class="rz-link" id="sClearHistory">Wyczyść zapamiętane ceny</button>')}
      ${switchRow("groupBySeller", "Grupuj oferty według sprzedawców",
        "Oferty jednego sprzedawcy są obok siebie — łatwiej kupić kilka rzeczy z jedną przesyłką.",
        isGroupBySeller())}
      ${switchRow("autoRestore", "Rozłączaj od razu małe wyszukiwania",
        `Gdy wyników jest najwyżej ${autoRestoreMaxPages()} ${plural(autoRestoreMaxPages(), "strona", "strony", "stron")}, skrypt sam rozłączy oferty, bez klikania.`,
        isAutoRestore())}
    </section>

    <section class="rz-section">
      <h4>Gdy Allegro zablokuje pobieranie</h4>
      ${switchRow("autoClearCookies", "Próbuj odblokować automatycznie",
        "Skrypt sam wyczyści ciasteczka zabezpieczeń Allegro i spróbuje ponownie. Czasem trzeba się potem znów zalogować.",
        isAutoClearCookies())}
    </section>

    <details class="rz-advanced">
      <summary>Zaawansowane</summary>
      ${switchRow("earlyBlacklist", "Pomijaj całe grupy z wybranymi słowami",
        "Mniej zapytań, ale sprawdza tylko nazwę grupy ofert, a nie tytuł każdej oferty.",
        isEarlyBlacklist())}
      ${switchRow("burstReset", "Po odblokowaniu znów przyspiesz",
        "W trybie szybkim: po rozwiązaniu captchy znów wysyła kilka zapytań naraz.",
        isBurstReset())}
      <label class="rz-row">
        <span class="rz-row-text"><span class="rz-row-title">Zapytania wysyłane naraz</span><span class="rz-row-desc">Tylko w trybie szybkim i bardzo szybkim.</span></span>
        <input id="sBurstLimit" class="rz-number" type="number" min="1" max="500" value="${getBurstLimit()}">
      </label>
      <label class="rz-row">
        <span class="rz-row-text"><span class="rz-row-title">Odstęp między nimi (ms)</span><span class="rz-row-desc">Większy odstęp to mniejsze ryzyko blokady.</span></span>
        <input id="sBurstStagger" class="rz-number" type="number" min="0" max="5000" value="${getBurstStaggerMs()}">
      </label>
      <label class="rz-row">
        <span class="rz-row-text"><span class="rz-row-title">Ile stron rozłączać bez klikania</span><span class="rz-row-desc">Dotyczy opcji „Rozłączaj od razu małe wyszukiwania”.</span></span>
        <input id="sAutoPages" class="rz-number" type="number" min="1" max="10" value="${autoRestoreMaxPages()}">
      </label>
    </details>

    <div class="rz-modal-foot">
      <button type="button" class="rz-link" id="sReset">Przywróć domyślne</button>
      <button type="button" class="rz-primary" data-close>Gotowe</button>
    </div>
  `, () => refreshView());
  if (!modal) return;
  const root = modal.overlay;
  const $ = sel => root.querySelector(sel);
  const syncNumbers = () => {
    $("#sBurstLimit").value = getBurstLimit();
    $("#sBurstStagger").value = getBurstStaggerMs();
    $("#rzSpeedCustom").hidden = currentSpeed() !== "custom";
  };

  root.querySelectorAll("[data-setting]").forEach(input =>
    input.addEventListener("change", () => setSetting(input.dataset.setting, input.checked)),
  );
  root.querySelectorAll('input[name="rzSpeed"]').forEach(radio =>
    radio.addEventListener("change", () => {
      for (const [k, v] of Object.entries(SPEED_PRESETS[radio.value])) setSetting(k, v);
      syncNumbers();
    }),
  );
  $("#sPromoted").addEventListener("change", e => setSetting("promotedMode", e.target.value));

  // Clamp to the input's min/max; 0 is a valid stagger
  const readNumber = (input, fallback) => {
    const v = parseInt(input.value, 10);
    if (Number.isNaN(v)) return fallback;
    return Math.min(Number(input.max), Math.max(Number(input.min), v));
  };
  const wireNumber = (sel, key) =>
    $(sel).addEventListener("change", e => {
      const v = readNumber(e.target, SETTINGS_DEFAULTS[key]);
      e.target.value = v;
      setSetting(key, v);
      const s = currentSpeed();
      root.querySelectorAll('input[name="rzSpeed"]').forEach(r => (r.checked = r.value === s));
      $("#rzSpeedCustom").hidden = s !== "custom";
    });
  wireNumber("#sBurstLimit", "burstLimit");
  wireNumber("#sBurstStagger", "burstStaggerMs");
  wireNumber("#sAutoPages", "autoRestoreMaxPages");

  // Buttons inside a <label>: stop them from toggling the switch next to them
  $("#sEditBlacklist").addEventListener("click", e => {
    e.preventDefault();
    openBlacklistPopup(() => {
      const info = $("#rzBlacklistInfo");
      if (info) info.textContent = blDesc();
      $('[data-setting="blacklistEnabled"]').checked = isBlacklistEnabled();
    });
  });
  $("#sEditHidden").addEventListener("click", e => {
    e.preventDefault();
    openHiddenManager(() => {
      const info = $("#rzHiddenInfo");
      if (info) info.textContent = hiddenDesc();
    });
  });
  $("#sClearHistory").addEventListener("click", async e => {
    e.preventDefault();
    await clearPriceHistory();
    toast("Wyczyszczono zapamiętane oferty i ceny.", { type: "ok", timeout: 3500 });
  });

  $("#sReset").addEventListener("click", () => {
    // Word list and hidden offers are kept — only the options go back to defaults
    for (const key of Object.keys(SETTINGS_DEFAULTS)) localStorage.removeItem(SETTINGS_PREFIX + key);
    modal.close();
    openSettingsPopup();
    toast("Przywrócono domyślne ustawienia. Lista słów i ukryte oferty zostały bez zmian.", { type: "ok", timeout: 4000 });
  });
};

const getDOM = () => {
  return {
    rozlaczButton: document.getElementById("myButton"),
    mainArticles: document.querySelector(".opbox-listing ul:not(.rz-list)"),
    pagination: document.querySelector('[aria-label="paginacja"] > span'),
    aiShit: document.querySelector(
      '[data-box-name="allegro.dynamicQueryNarrowing"]',
    ),
  };
};

let _captchaPromise = null;

const extractCaptchaURL = responseText => {
  // Format 1: allegrocaptcha.com — HTML with iframe src
  const allegroMatch = responseText.match(/src="(https:\/\/allegrocaptcha\.com\/[^"]+)"/);
  if (allegroMatch) return { url: allegroMatch[1], type: "allegro" };
  // Format 2: DataDome captcha-delivery.com — JSON with url field
  try {
    const json = JSON.parse(responseText);
    if (json.url && json.url.includes("captcha-delivery.com")) {
      return { url: json.url, type: "datadome" };
    }
  } catch (e) {}
  // Format 3: DataDome URL in raw text
  const ddMatch = responseText.match(/(https:\/\/geo\.captcha-delivery\.com\/captcha\/[^\s"']+)/);
  if (ddMatch) return { url: ddMatch[1], type: "datadome" };
  return null;
};

const showCaptchaAndWait = (responseText, { silentBlock = false, autoClick = true } = {}) => {
  // Singleton: if captcha is already showing, all callers wait for the same resolution
  if (_captchaPromise) {
    console.log("Captcha already showing, waiting for existing resolution...");
    return _captchaPromise;
  }

  progress.setWaiting(true);
  _captchaPromise = new Promise(resolve => {
    const captchaInfo = extractCaptchaURL(responseText);
    // Always load allegro.pl — captcha will appear there and auto-solver handles it via @match
    const captchaSrc = "https://allegro.pl/";
    const captchaOrigin = "https://allegro.pl";
    const captchaType = captchaInfo ? captchaInfo.type : "datadome";

    const overlay = document.createElement("div");
    overlay.id = "captchaOverlay";
    overlay.className = "rz-modal-overlay rz-captcha-overlay";
    overlay.innerHTML = `
      <div class="rz-modal rz-captcha" role="dialog" aria-modal="true" aria-labelledby="rzCaptchaTitle">
        <div class="rz-captcha-head">
          <div class="rz-panel-icon" aria-hidden="true">${silentBlock ? "⏸" : "🛡"}</div>
          <div>
            <h3 id="rzCaptchaTitle">${silentBlock ? "Allegro przyhamowało pobieranie" : "Allegro chce sprawdzić, czy nie jesteś robotem"}</h3>
            <p class="rz-modal-intro">${silentBlock
              ? "Serwery Allegro przestały na chwilę odpowiadać. Poniżej wczytuje się strona Allegro — gdy się pokaże, pobieranie ruszy dalej samo. Może to chwilę potrwać."
              : "Rozwiąż zagadkę w okienku poniżej (zwykle wystarczy przesunąć suwak). Potem pobieranie ruszy dalej samo."}</p>
          </div>
        </div>
        <div class="rz-status" data-kind="wait"><span class="rz-spinner rz-small"></span><span class="rz-status-text">Czekam na potwierdzenie od Allegro…</span></div>
        <iframe class="rz-captcha-frame" title="Weryfikacja Allegro"></iframe>
        <div class="rz-help"><b>Widzisz „You have been blocked”?</b> Kliknij „Napraw blokadę” — skrypt wyczyści ciasteczka zabezpieczeń Allegro i wczyta stronę od nowa. Czasem trzeba się potem znów zalogować.</div>
        <div class="rz-modal-foot">
          <div class="rz-foot-group">
            <button type="button" class="rz-secondary" data-act="fix">Napraw blokadę</button>
            <button type="button" class="rz-link" data-act="refresh">Odśwież okienko</button>
          </div>
          <button type="button" class="rz-primary" data-act="continue" title="Użyj, jeśli zagadka jest rozwiązana, a okno nie zamknęło się samo">Kontynuuj</button>
        </div>
      </div>`;
    const iframe = overlay.querySelector("iframe");
    const statusEl = overlay.querySelector(".rz-status");
    const setStatus = (text, kind = "wait") => {
      statusEl.dataset.kind = kind;
      statusEl.querySelector(".rz-status-text").textContent = text;
      statusEl.querySelector(".rz-spinner").hidden = kind === "ok";
    };
    const fixBtn = overlay.querySelector('[data-act="fix"]');

    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      overlay.remove();
      _captchaPromise = null;
      if (isBurstReset()) _burstCount = 0;
      resolve(true);
    };

    // Auto-continue once allegro.pl in the frame shows its search form (= session is valid)
    let checkReady = null;
    const watchSession = (timeoutMs, onOk = () => {}) => {
      clearInterval(checkReady);
      checkReady = setInterval(() => {
        try {
          const doc = iframe.contentDocument || iframe.contentWindow?.document;
          if (doc && doc.querySelector('[data-role="search-form"]')) {
            clearInterval(checkReady);
            onOk();
            setStatus("Wszystko w porządku — wracam do pobierania ✓", "ok");
            setTimeout(finish, 700);
          }
        } catch (e) { /* cross-origin (captcha page) — keep waiting */ }
      }, 300);
      // Stop checking after a while; the user can still click "Kontynuuj"
      setTimeout(() => {
        clearInterval(checkReady);
        if (!finished) setStatus("Jeśli zagadka jest już rozwiązana, kliknij „Kontynuuj”.", "wait");
      }, timeoutMs);
    };
    iframe.addEventListener("load", () => watchSession(60000));
    iframe.src = captchaSrc;

    overlay.querySelector('[data-act="refresh"]').addEventListener("click", () => {
      setStatus("Wczytuję stronę Allegro od nowa…", "busy");
      iframe.src = captchaSrc;
    });

    fixBtn.addEventListener("click", () => {
      // Clear DataDome and captcha-related cookies, then load allegro.pl in the frame to get fresh ones
      for (const name of ["datadome", "wdctx"]) {
        document.cookie = name + "=; Max-Age=0; Domain=.allegro.pl; Path=/;";
        document.cookie = name + "=; Max-Age=0; Path=/;";
      }
      console.log("Cleared DataDome cookies, loading allegro.pl to fix cookies...");
      fixBtn.disabled = true;
      setStatus("Naprawiam blokadę i wczytuję Allegro od nowa…", "busy");
      iframe.classList.add("rz-dim");
      iframe.addEventListener("load", () => {
        iframe.classList.remove("rz-dim");
        setStatus("Wczytano — czekam na potwierdzenie od Allegro…", "wait");
        watchSession(30000);
        fixBtn.disabled = false;
      }, { once: true });
      iframe.src = captchaSrc;
    });

    overlay.querySelector('[data-act="continue"]').addEventListener("click", finish);

    // Auto-fix after 1s if the setting is on and auto-click is allowed
    if (isAutoClearCookies() && autoClick) setTimeout(() => !finished && fixBtn.click(), 1000);

    document.body.appendChild(overlay);

    if (captchaType === "allegro") {
      const wdctx = document.cookie.match("(^|;)\\s*wdctx\\s*=\\s*([^;]+)")?.pop() || "";
      // addEventListener (not onload=) so the session watcher above keeps working
      iframe.addEventListener("load", () => {
        try { iframe.contentWindow.postMessage({ type: "context", deviceCtx: wdctx }, captchaOrigin); } catch (e) {}
      });
      const messageHandler = event => {
        if (event.origin !== captchaOrigin) return;
        if (event.data?.type === "unlock") {
          if (event.data.value !== "") {
            document.cookie = "wdctx=" + event.data.value + "; Max-Age=2592000; Domain=.allegro.pl; Path=/; Secure";
          }
          window.removeEventListener("message", messageHandler);
          finish();
        } else if (event.data?.type === "reload") {
          iframe.src = captchaSrc;
        }
      };
      window.addEventListener("message", messageHandler);
    }
  });

  _captchaPromise.then(() => progress.setWaiting(false));
  return _captchaPromise;
};

// Adaptive pace: every sign of Allegro pushing back (429/403/network error) slows the next requests;
// a run of good answers speeds them up again
let _slow = 0, _okStreak = 0, _slowNoticeShown = false;
const SLOW_DELAYS = [0, 400, 1000, 2000, 3500];
const politeDelay = () => (_slow ? sleep(SLOW_DELAYS[_slow]) : null);
const noteOk = () => {
  if (_slow && ++_okStreak >= 25) {
    _slow--;
    _okStreak = 0;
  }
};
const noteTrouble = () => {
  _okStreak = 0;
  _slow = Math.min(SLOW_DELAYS.length - 1, _slow + 1);
  if (!_slowNoticeShown && _restoring) {
    _slowNoticeShown = true;
    toast("Allegro zaczyna ograniczać zapytania, więc skrypt zwalnia, żeby nie dostać blokady.", { type: "warn", timeout: 6000 });
  }
};

const getOpboxJSON = async (link, retries = 10) => {
  try {
    await politeDelay();
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(link, {
      headers: {
        accept: "application/vnd.opbox-web.v2+json",
      },
      signal: controller.signal,
    });
    clearTimeout(timeoutId);
    if (res.status === 503 && retries > 0) {
      console.warn(`503 Service Unavailable for ${link}, retrying in 5s... (${retries} retries left)`);
      await new Promise(r => setTimeout(r, 5000));
      return getOpboxJSON(link, retries - 1);
    }
    if (res.status === 429 || res.status === 403) {
      noteTrouble();
      const text = await res.text();
      console.error(`Failed to get Opbox json - STATUS: ${res.status}`);
      if (retries > 0) {
        console.log(`${res.status} detected, showing captcha/allegro.pl to user...`);
        const solved = await showCaptchaAndWait(text, { autoClick: res.status !== 429 });
        if (solved) {
          return getOpboxJSON(link, retries - 1);
        }
      }
      console.error(text);
      return {};
    }
    if (res.status !== 200) {
      console.error(`Failed to get Opbox json - STATUS: ${res.status}`);
      return {};
    }
    noteOk();
    return await res.json();
  } catch (err) {
    noteTrouble();
    console.error(`Failed to get offers for ${link}`);
    console.error(err.message);
    // Network errors (ERR_CONNECTION_RESET, Failed to fetch, AbortError) during rate limiting
    if (retries > 0) {
      // If captcha is already showing, wait for it to resolve before retrying
      if (_captchaPromise) {
        console.log(`Network error, waiting for captcha resolution before retrying ${link}...`);
        await _captchaPromise;
        return getOpboxJSON(link, retries - 1);
      }
      // Show allegro.pl in iframe to resolve block (same as 403)
      console.log(`Network error (${err.name}), showing allegro.pl to resolve block for ${link}...`);
      const solved = await showCaptchaAndWait("", { silentBlock: true });
      if (solved) {
        return getOpboxJSON(link, retries - 1);
      }
      return {};
    }
    return {};
  }
};
// Serialize a URL keeping spaces as %20 (URLSearchParams writes '+', Allegro answers that with 308).
// A literal '+' in a value is already encoded as %2B, so replacing '+' here is safe.
const urlWithSpaces = url => {
  const u = new URL(url);
  const qs = u.searchParams.toString().replaceAll('+', '%20');
  return u.origin + u.pathname + (qs ? '?' + qs : '') + u.hash;
};
// Same URL with page param `p` set (or removed for page 1)
const withPage = (url, page) => {
  const u = new URL(url);
  if (page > 1) u.searchParams.set("p", page);
  else u.searchParams.delete("p");
  return urlWithSpaces(u);
};

const gmFetch = url =>
  new Promise((resolve, reject) => {
    GM_xmlhttpRequest({
      method: "GET",
      url,
      timeout: 20000,
      onload: res => {
        if (res.status >= 200 && res.status < 300) resolve(res.responseText);
        else reject(new Error(`HTTP ${res.status} for ${url}`));
      },
      onerror: err => reject(err),
      ontimeout: () => reject(new Error(`Timeout for ${url}`)),
    });
  });

const buildLokalnieURL = mainURL => {
  const keyword = mainURL.searchParams.get("string")?.trim();
  if (!keyword) return null;

  // Extract category from /kategoria/.../slug-12345 path
  const pathSegments = mainURL.pathname.replace(/^\/kategoria\//, "").split("/");
  const lastSegment = pathSegments[pathSegments.length - 1];
  const hasCategory = /\d+$/.test(lastSegment);

  const basePath = hasCategory
    ? `https://allegrolokalnie.pl/oferty/${lastSegment}/q/${encodeURIComponent(keyword)}`
    : `https://allegrolokalnie.pl/oferty/q/${encodeURIComponent(keyword)}`;
  const lokalnieURL = new URL(basePath);
  lokalnieURL.searchParams.set("zrodlo", "lokalnie");

  // Mapping: allegro order -> lokalnie sort
  const orderMap = {
    p: "price-asc",
    pd: "price-desc",
    n: "startingTime-desc",
  };
  const order = mainURL.searchParams.get("order");
  if (order && orderMap[order]) {
    lokalnieURL.searchParams.set("sort", orderMap[order]);
  }

  // Price range
  const priceFrom = mainURL.searchParams.get("price_from");
  const priceTo = mainURL.searchParams.get("price_to");
  if (priceFrom) lokalnieURL.searchParams.set("price_from", priceFrom);
  if (priceTo) lokalnieURL.searchParams.set("price_to", priceTo);

  // Smart
  if (mainURL.searchParams.get("sm") === "1") {
    lokalnieURL.searchParams.set("dostawa_smart", "1");
  }

  return lokalnieURL.href;
};

const parseLokalnieHTML = html => {
  const parser = new DOMParser();
  const doc = parser.parseFromString(html, "text/html");

  // Pagination
  const paginationEl = doc.querySelector("[data-mlc-listing-bottom-pagination]");
  let pagesCount = 1;
  if (paginationEl) {
    try {
      const paginationData = JSON.parse(paginationEl.getAttribute("data-mlc-listing-bottom-pagination"));
      pagesCount = parseInt(paginationData.pages_count, 10) || 1;
    } catch (e) {}
  }
  // Safety cap, in case the pagination data is ever garbage
  pagesCount = Math.min(pagesCount, 100);
  const articles = doc.querySelectorAll("article.mlc-itembox__container");
  const items = Array.from(articles).map(article => {
    const link = article.querySelector("a.mlc-card[itemprop='url']");
    const href = link?.getAttribute("href") || "";
    const img = article.querySelector("img[itemprop='image']");
    const title = article.querySelector("h3.mlc-itembox__title");
    const priceEl = article.querySelector(".ml-offer-price__dollars");
    const centsEl = article.querySelector(".ml-offer-price__cents");
    const rawDollars = priceEl?.textContent?.trim().replace(/[\s,]/g, "") || "0";
    const rawCents = centsEl?.textContent?.trim().replace(/[^0-9]/g, "") || "";
    // If dollars already contained a comma decimal (e.g. "399,99") and no cents element exists, extract cents from dollars
    const commaMatch = priceEl?.textContent?.trim().match(/(\d[\d\s]*),(\d+)/);
    const dollars = commaMatch && !rawCents ? commaMatch[1].replace(/\s/g, "") : rawDollars;
    const cents = rawCents || (commaMatch ? commaMatch[2] : "00");
    const price = dollars + "." + cents;

    // Offer type: buy_now, classified, bidding
    const offerTypeEl = article.querySelector(".mlc-itembox__offer-type");
    const offerTypeClass = offerTypeEl?.className || "";
    const isBidding = offerTypeClass.includes("--bidding");
    const offerTypeText = offerTypeEl?.textContent?.trim() || "";

    // Parameters
    const paramEls = article.querySelectorAll(".mlc-itembox__params__param .ml-text-small");
    const parameters = Array.from(paramEls).map(el => {
      const text = el.textContent.trim();
      const colonIdx = text.indexOf(":");
      if (colonIdx === -1) return { name: text, values: [""] };
      return {
        name: text.substring(0, colonIdx).trim(),
        values: [text.substring(colonIdx + 1).trim()],
      };
    });

    // Smart
    const isSmart = !!article.querySelector(".mlc-smart-icon");

    // Location
    const locationEl = article.querySelector("address[itemprop='address']");
    const location = locationEl?.textContent?.trim() || null;

    // Badges
    const badgeEls = article.querySelectorAll(".ml-badges__badge");
    const badges = Array.from(badgeEls).map(b => b.textContent.trim());

    // Auction info
    let endingTime = null;
    let popularityLabel = null;
    if (isBidding) {
      const timeEl = article.querySelector("[data-mlc-itembox-bidding-remaining-time]");
      if (timeEl) {
        try {
          const timeData = JSON.parse(timeEl.getAttribute("data-mlc-itembox-bidding-remaining-time"));
          endingTime = timeData.endingAt;
        } catch (e) {}
      }
      const biddingProps = article.querySelectorAll(".mlc-itembox__bidding-props__prop");
      if (biddingProps.length >= 2) {
        popularityLabel = biddingProps[1].textContent.trim();
      }
    }

    return {
      href: href ? new URL(href, "https://allegrolokalnie.pl").href : "",
      name: title?.textContent?.trim() || "",
      image: img?.getAttribute("src") || "",
      price,
      isBidding,
      offerType: offerTypeText,
      parameters,
      isSmart,
      location,
      badges,
      endingTime,
      popularityLabel,
    };
  });
  return { items: items.filter(i => i.href), pagesCount };
};

const generateLokalnieProduct = item => {
  return {
    url: item.href,
    name: item.name,
    mainImg: item.image,
    images: item.image ? [item.image] : [],
    offerType: item.offerType,
    seller: {
      isCompany: false,
      isSuperSeller: false,
      login: item.location || "Allegro Lokalnie",
      positiveFeedbackPercent: null,
      positiveFeedbackCount: null,
    },
    isLokalnie: true,
    isPromoted: item.badges.some(b => /wyróżn|promow/i.test(b)),
    freeShipping: null,
    isSmart: item.isSmart,
    parameters: item.parameters,
    productState: item.parameters.find(p => p.name === "Stan")?.values?.[0] || null,
    whenDelivery: null,
    whenDeliveryColor: null,
    priceShipping: null,
    popularityLabel: item.popularityLabel,
    isBidding: item.isBidding,
    price: item.price,
    isBiddingBuyNow: false,
    biddingBuyNowPrice: 0,
    biddingTimeLeft: item.endingTime ? daysTillEnd(item.endingTime) : null,
    endingTime: item.endingTime,
  };
};

const daysTillEnd = endDate => {
  const millisecondsPerDay = 24 * 60 * 60 * 1000;
  const diff = new Date(endDate) - new Date();
  if (Number.isNaN(diff)) return null;
  // ceil: an auction ending in 5 hours is "1 dzień", not "0 dni"
  return Math.max(0, Math.ceil(diff / millisecondsPerDay));
};
const daysLabel = days => days + (days === 1 ? " dzień" : " dni");

// Allegro image URLs carry the size in the path (…allegroimg.com/s360/…); swap it for another size
const imgSize = (url, size) =>
  String(url || "").replace(/^(https?:\/\/[^/]*allegroimg\.com\/)(?:s\d+|original)\//, `$1${size}/`);
const imgKey = url => String(url || "").replace(/^https?:\/\/[^/]+\/(?:s\d+|original)\//, "");
// All photos of an offer, main thumbnail first, without size-duplicates
// Offer photos can sit under different keys depending on the API version, so walk the
// whole element and collect allegroimg URLs, skipping badges/icons/seller assets
const IMG_URL_RE = /^https?:\/\/[^/]*allegroimg\.com\/(?:s\d+|original)\/[0-9a-f]{6}\//i;
const IMG_SKIP_KEYS = /badge|icon|logo|seller|label|campaign|freebox|banner|brand|sponsor|promo|smart|delivery|shipping/i;
let _imgDebugLogged = false;
const extractImages = listingData => {
  const found = [];
  const walk = (v, depth) => {
    if (depth > 6 || found.length > 60 || v == null) return;
    if (typeof v === "string") {
      if (IMG_URL_RE.test(v)) found.push(v);
      return;
    }
    if (Array.isArray(v)) return v.forEach(x => walk(x, depth + 1));
    if (typeof v === "object") {
      for (const [k, x] of Object.entries(v)) if (!IMG_SKIP_KEYS.test(k)) walk(x, depth + 1);
    }
  };
  walk(listingData.mainThumbnail, 0);
  walk(listingData, 0);
  const seen = new Set();
  const images = found
    .filter(u => {
      const k = imgKey(u);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .slice(0, 30);
  if (images.length < 2 && !_imgDebugLogged) {
    _imgDebugLogged = true;
    console.log("[Rozłącz] offer without a photo list — element keys:", Object.keys(listingData || {}), listingData);
  }
  return images;
};
// Sponsored offers come through Allegro's click tracker; promoted/emphasized ones carry a flag.
// Field names vary between API versions, so several are checked.
const detectPromoted = (d, parsedUrl) => {
  if (parsedUrl?.pathname === "/events/clicks") return true;
  for (const k of ["promoted", "sponsored", "isPromoted", "isSponsored", "emphasized", "isEmphasized"]) {
    if (d[k] === true) return true;
  }
  if (d.promotion && typeof d.promotion === "object" && Object.values(d.promotion).some(v => v === true)) return true;
  return /sponsor|promot|advert/i.test(`${d.type || ""} ${d.placement || ""}`);
};
// true = free delivery, false = paid, null = unknown. "Free with Smart" is not free for everyone.
const detectFreeShipping = (d, p) => {
  if (d.shipping?.free === true || d.shipping?.freeDelivery === true) return true;
  const text = JSON.stringify([d.shipping?.summary, d.shipping?.labels, d.badges?.logistics] || "").toLowerCase();
  if (/darmow|gratis|bezpłatn/.test(text) && !/smart/.test(text)) return true;
  const price = parseAmount(p.price), withDelivery = parseAmount(p.priceShipping);
  if (price && withDelivery) return withDelivery - price < 0.005;
  return null;
};

// Custom format for product
const generateProduct = listingData => {
  //console.log(listingData);
  let parsedProduct = {};
  try {
    const parsedUrl = new URL(listingData.url);
    let offerUrl;
    if (parsedUrl.pathname === "/events/clicks") {
      const redirect = parsedUrl.searchParams.get("redirect");
      if (redirect) {
        const redirectUrl = new URL(decodeURIComponent(redirect));
        //console.log(`[EVENTS CLICKS] Redirect decoded: ${redirectUrl}`);
        offerUrl = redirectUrl.pathname;
      } else {
        //console.log(`[EVENTS CLICKS] NO Redirect decoded: ${parsedUrl}`);
        offerUrl = parsedUrl.pathname;
      }
    } else {
      offerUrl = parsedUrl.pathname + parsedUrl.search;
      // console.log(`[NORMAL LINK] Parsed URL: ${parsedUrl}`);
    }
    //console.log(`[FINAL URL] Generated offer URL: ${offerUrl}`);

    const seller = listingData.seller || {};
    const sellingMode = listingData.sellingMode || {};
    const shipping = listingData.shipping || {};
    const parameters = Array.isArray(listingData.parameters) ? listingData.parameters : [];
    const logisticsPart = listingData.badges?.logistics?.labels?.[0]?.labelParts?.[0];

    parsedProduct = {
      offerId: listingData.offerId || listingData.id,
      url: offerUrl,
      name: listingData.name || "",
      mainImg: listingData.mainThumbnail || "",
      images: extractImages(listingData),
      seller: {
        isCompany: !!seller.company,
        isSuperSeller: !!seller.superSeller,
        login: seller.login || "",
        positiveFeedbackPercent: seller.positiveFeedbackPercent,
        positiveFeedbackCount: seller.positiveFeedbackCount || "brak",
      },
      isSmart: !!listingData.freebox,
      parameters,
      // Look up "Stan" by name (parameters[0] is not always the condition); used by the local "stan" filter
      productState: parameters.find(p => /^stan$/i.test(String(p?.name || "").trim()))?.values?.[0] ?? null,
      whenDelivery: logisticsPart?.text || shipping.summary?.labels?.[0]?.text || null,
      whenDeliveryColor: logisticsPart?.style?.themes?.light?.textColor || null,
      // Only a real "with delivery" price; the old buyNow fallback printed the
      // item price as "z dostawą" (and was wrong for auctions)
      priceShipping: shipping.itemWithDelivery?.amount || null,
      popularityLabel: sellingMode.popularityLabel,
      isBidding: !!sellingMode.auction,
      price: String(sellingMode.buyNow?.price?.amount || "0.0"),
      isBiddingBuyNow: false,
      biddingBuyNowPrice: 0,
      biddingTimeLeft: null,
      endingTime: listingData.publication?.endingTime,
      isPromoted: detectPromoted(listingData, parsedUrl),
    };

    if (parsedProduct.isBidding) {
      parsedProduct.isBiddingBuyNow = !!sellingMode.buyNow;
      parsedProduct.biddingBuyNowPrice = sellingMode.buyNow?.price?.amount || "0.0";
      parsedProduct.price = String(sellingMode.auction.price?.amount || "0.0");
      parsedProduct.biddingTimeLeft = parsedProduct.endingTime
        ? daysTillEnd(parsedProduct.endingTime)
        : null;
    }
    parsedProduct.freeShipping = detectFreeShipping(listingData, parsedProduct);
  } catch (err) {
    console.log(listingData);
    console.error("Error when parsing article: ", err);
    return {};
  }
  //console.log({ parsedProduct });
  return parsedProduct;
};

const SKIPPED_ELEMENT_TYPES = new Set(["label", "banner", "slotInterline", "carousel"]);
const getListingElements = source =>
  (source?.data?.elements || []).filter(el => el && !SKIPPED_ELEMENT_TYPES.has(el.type));

const yieldToUI = () => new Promise(r => setTimeout(r, 1));

const SRC_PRODUCT = "listing-api-v3:allegro.listing:3.0";
const SRC_SEARCH = "listing-web-bff:allegro.listing:3.0";

const processProductPage = async (productLink, productName) => {
  let src = await fetchListingSource(productLink, SRC_PRODUCT);
  if (!src) {
    console.error(`No listings from Opbox api for ${productLink}`);
    return;
  }
  const pagination = src.metadata?.Pageable;
  if (!pagination) {
    console.error(`No pagination metadata from Opbox api for ${productLink}`);
    return;
  }
  const pageSize = Number(pagination.pageSize) || 0;
  const totalPages = pageSize > 0
    ? Math.max(1, Math.ceil((Number(pagination.totalCount) || 0) / pageSize))
    : 1;
  for (let i = 1; i <= totalPages; i++) {
    if (_cancelRequested) return;
    if (i > 1) {
      progress.update({ sub: `Sprawdzam: ${productName || "grupa ofert"} · część ${i} z ${totalPages}` });
      src = await fetchListingSource(withPage(productLink, i), SRC_PRODUCT);
      if (!src) {
        console.error(`No listings from Opbox api for nested page ${i} of ${productLink}`);
        continue;
      }
    }
    for (const nestedArticle of getListingElements(src)) {
      const parsedProduct = generateProduct(nestedArticle);
      if (!parsedProduct.url) continue;
      articleList.push(parsedProduct);
    }
    liveRefresh();
  }
};

const processSearchResults = async (queryParams, nextLink, pageCount, currentPage) => {
  const progressSplit = 100 / pageCount;
  const src = await fetchListingSource(nextLink, SRC_SEARCH);
  if (!src) {
    console.error(`No search results from Opbox api for ${nextLink}`);
    return;
  }
  const productsToProcess = getListingElements(src);

  // Read the blacklist once per page instead of once per article
  const earlyBlacklist = isEarlyBlacklist() && isBlacklistEnabled() ? getBlacklist() : [];

  const promiseArrayPrd = [];
  for (const [index, article] of productsToProcess.entries()) {
    if (_cancelRequested) break;
    // Search pages take 0–85% of the bar; Allegro Lokalnie and tidying up share the rest
    progress.update({
      percent: (progressSplit * (currentPage - 1) + (progressSplit / productsToProcess.length) * index) * 0.85,
      sub: `Sprawdzam: ${article.name || "grupa ofert"}`,
    });

    // Allegro Lokalnie offers are fetched separately at the end
    if (String(article.url || "").includes("allegrolokalnie.pl")) continue;

    // Early blacklist filtering - skip fetching nested pages for blacklisted titles
    if (earlyBlacklist.length) {
      const hit = isBlacklisted(article.name, earlyBlacklist);
      if (hit) {
        console.log(`Early blacklist: "${article.name}" contains "${hit}", skipped`);
        continue;
      }
    }

    const articleLink = article.productizationLinks?.productPage?.url;
    if (!articleLink) {
      // Single offer, no "Porównaj X ofert" group behind it
      const parsedProduct = generateProduct(article);
      if (!parsedProduct.url) continue;
      articleList.push(parsedProduct);
      liveRefresh();
      continue;
    }

    // Product page link — merge queryParams without duplicating keys already in articleLink
    const articleURL = new URL(articleLink, location.origin);
    for (const [key, value] of new URLSearchParams(queryParams)) {
      if (!articleURL.searchParams.has(key)) articleURL.searchParams.append(key, value);
    }
    // Always start the product page at page 1 (old code inherited ?p=N from the search page)
    articleURL.searchParams.delete("p");
    // URLSearchParams.toString() encodes spaces as '+', Allegro requires '%20'
    const fetchLink = urlWithSpaces(articleURL);

    // Fast modes fire a first batch in parallel — unless Allegro already started pushing back
    if (isFastMode() && !_slow && _burstCount < getBurstLimit()) {
      _burstCount++;
      promiseArrayPrd.push(processProductPage(fetchLink, article.name));
      await sleep(getBurstStaggerMs());
    } else {
      await processProductPage(fetchLink, article.name);
    }
  }
  await Promise.all(promiseArrayPrd);
};

let _restoring = false;

const restore = async () => {
  if (_restoring) return;
  _restoring = true;
  try {
    await restoreImpl();
  } catch (err) {
    console.error("Restore failed", err);
    progress.error(err.message);
    const btn = getDOM().rozlaczButton;
    if (btn) btn.style.display = "";
    // Keep whatever was already shown on the list
    if (_restored?.live) {
      _restored.live = false;
      refreshView();
    }
  } finally {
    _restoring = false;
  }
};

// =====================================================================
// Progress panel — friendly status shown above the results while restoring
// =====================================================================
// Polish plural: 1 oferta, 2–4 oferty, 5+ ofert (12–14 ofert)
const plural = (n, one, few, many) => {
  const n10 = n % 10, n100 = n % 100;
  if (n === 1) return one;
  return n10 >= 2 && n10 <= 4 && (n100 < 12 || n100 > 14) ? few : many;
};
const offersWord = n => plural(n, "oferta", "oferty", "ofert");
const SORT_LABELS = {
  pd: "od najwyższej ceny",
  d: "od najniższej ceny z dostawą",
  dd: "od najwyższej ceny z dostawą",
  t: "od kończących się najwcześniej",
};
const sortLabel = order => SORT_LABELS[order] || "od najniższej ceny";

let _cancelRequested = false;

const progress = (() => {
  let el = null;
  let st = {};
  const STEPS = ["search", "lokalnie", "finish"];

  const build = () => {
    el = document.createElement("div");
    el.id = "rzPanel";
    el.className = "rz-panel";
    el.setAttribute("role", "status");
    el.setAttribute("aria-live", "polite");
    el.innerHTML = `
      <div class="rz-panel-row">
        <div class="rz-panel-icon" aria-hidden="true"></div>
        <div class="rz-panel-main"><div class="rz-panel-title"></div><div class="rz-panel-sub"></div></div>
        <div class="rz-panel-count"><strong>0</strong><span>ofert</span></div>
        <button type="button" class="rz-panel-action"></button>
        <button type="button" class="rz-panel-close" aria-label="Zamknij" title="Zamknij">×</button>
      </div>
      <div class="rz-panel-progress"><div class="rz-panel-bar"><div class="rz-panel-fill"></div></div><span class="rz-panel-pct">0%</span></div>
      <ol class="rz-panel-steps">
        <li data-step="search">Wyniki wyszukiwania</li>
        <li data-step="lokalnie">Allegro Lokalnie</li>
        <li data-step="finish">Porządkowanie</li>
      </ol>`;
    el.querySelector(".rz-panel-close").addEventListener("click", () => hide());
    el.querySelector(".rz-panel-action").addEventListener("click", () => {
      if (st.status === "working") {
        _cancelRequested = true;
        update({ title: "Przerywam…", sub: "Kończę bieżące zapytanie i pokażę oferty znalezione do tej pory." });
      } else if (st.status === "error" || st.status === "cancelled") {
        restore();
      } else {
        hide();
      }
    });
  };

  // Allegro can re-render the page around us — put the panel back above the results
  const attach = () => {
    if (!el || st.hidden) return;
    if (el.isConnected) return;
    const anchor = document.querySelector(".opbox-listing");
    if (anchor) anchor.before(el);
    else document.body.prepend(el);
  };

  const render = () => {
    if (!el) build();
    attach();
    const working = st.status === "working";
    el.dataset.status = st.status;
    if (st.waiting) el.dataset.waiting = "";
    else delete el.dataset.waiting;
    const icon = el.querySelector(".rz-panel-icon");
    const iconHTML = working ? '<span class="rz-spinner"></span>'
      : st.status === "done" ? "✓" : st.status === "error" ? "!" : "■";
    if (icon.dataset.kind !== st.status) {
      icon.innerHTML = iconHTML;
      icon.dataset.kind = st.status;
    }
    el.querySelector(".rz-panel-title").textContent = st.title || "";
    el.querySelector(".rz-panel-sub").textContent = st.waiting
      ? "Allegro poprosiło o potwierdzenie, że nie jesteś robotem — rozwiąż zagadkę w okienku, a pobieranie ruszy dalej."
      : st.sub || "";
    const count = working ? articleList.length : 0;
    el.querySelector(".rz-panel-count strong").textContent = count.toLocaleString("pl-PL");
    el.querySelector(".rz-panel-count span").textContent = offersWord(count);
    const pct = Math.round(Math.min(100, Math.max(0, st.percent || 0)));
    el.querySelector(".rz-panel-fill").style.width = pct + "%";
    el.querySelector(".rz-panel-pct").textContent = pct + "%";
    const stepIdx = STEPS.indexOf(st.step);
    el.querySelectorAll(".rz-panel-steps li").forEach((li, i) => {
      li.classList.toggle("done", i < stepIdx);
      li.classList.toggle("active", i === stepIdx);
    });
    el.querySelector(".rz-panel-action").textContent =
      working ? "Przerwij" : st.status === "error" ? "Spróbuj ponownie" : st.status === "cancelled" ? "Wznów" : "Zamknij";
  };

  const update = patch => {
    Object.assign(st, patch);
    render();
  };
  const hide = () => {
    st.hidden = true;
    if (el) el.remove();
  };

  return {
    start: () => {
      _cancelRequested = false;
      st = { status: "working", step: "search", title: "Rozłączam oferty…", sub: "Wczytuję pierwszą stronę wyników", percent: 0 };
      render();
    },
    update: patch => {
      if (st.status === "working" && _cancelRequested && (patch.title || patch.sub)) return; // keep the "Przerywam…" message
      update(patch);
    },
    setWaiting: on => {
      if (el && !st.hidden && st.status === "working") update({ waiting: on });
    },
    done: patch => update({ status: "done", waiting: false, percent: 100, ...patch }),
    error: message => update({
      status: "error", waiting: false, hidden: false,
      title: "Nie udało się rozłączyć ofert",
      sub: message || "Odśwież stronę i spróbuj jeszcze raz.",
    }),
    // Shown after local filters change what's visible
    filterInfo: (shown, total) => {
      if (!el || st.hidden || (st.status !== "done" && st.status !== "cancelled")) return;
      update({ sub: shown === total ? st.baseSub : `Po filtrach widać ${shown} z ${total} ${total === 1 ? "oferty" : "ofert"}` });
    },
    attach,
    get status() { return st.hidden ? null : st.status; },
  };
})();

const RESUME_KEY = "allegro_rozlacz_resume";

const restoreImpl = async () => {
  _burstCount = 0;
  _slow = 0;
  _okStreak = 0;
  _slowNoticeShown = false;
  _liveCount = -1;
  articleList = []; // don't carry offers over from a previous run
  _restored = null;
  _rendered = [];
  hideOurList();
  const DOM = getDOM();

  if (!DOM.mainArticles) {
    throw new Error("Nie znaleziono listy ofert na stronie. Możliwe, że Allegro zmieniło wygląd strony.");
  }
  if (DOM.aiShit) DOM.aiShit.style.display = "none";

  progress.start();
  if (DOM.rozlaczButton) DOM.rozlaczButton.style.display = "none";

  const mainURL = new URL(window.location.href);
  // Start from page 1 no matter which page the button was clicked on
  mainURL.searchParams.delete("p");
  mainURL.hash = "";
  const mainURLQuery = new URLSearchParams(mainURL.search);
  mainURLQuery.delete("string");
  // URLSearchParams encodes spaces as '+', but Allegro requires '%20' (308 redirects otherwise)
  const queryParams = mainURLQuery.toString().replaceAll("+", "%20");
  const pageCount = Math.max(1, parseInt(DOM.pagination?.innerText, 10) || 1);
  const order = mainURL.searchParams.get("order");
  console.log(`Sorting set to ${order} - Page count ${pageCount}`);

  // An unfinished run of the same search (cancelled, blocked, page reloaded) continues from memory
  const sig = searchSignature(mainURL);
  let resumeSig = null;
  try {
    resumeSig = sessionStorage.getItem(RESUME_KEY);
    sessionStorage.setItem(RESUME_KEY, sig);
  } catch (e) {}
  _useFetchCache = resumeSig === sig;
  idbCleanupStore("fetch", "t", FETCH_TTL);
  if (_useFetchCache) progress.update({ sub: "Wznawiam — to, co już pobrano, biorę z pamięci" });

  // Offers show up on the list while the rest is still being fetched
  _restored = { baseURL: mainURL, products: [], href: location.href, savedAt: Date.now(), live: true };

  for (let i = 1; i <= pageCount; i++) {
    if (_cancelRequested) break;
    progress.update({ title: `Rozłączam oferty… strona ${i} z ${pageCount}`, sub: "Wczytuję stronę wyników" });
    // Search pages always processed sequentially (burst happens inside for product pages)
    await processSearchResults(queryParams, withPage(mainURL, i), pageCount, i);
  }

  // Allegro Lokalnie offers
  const lokalnieURL = _cancelRequested ? null : buildLokalnieURL(mainURL);
  if (lokalnieURL) {
    progress.update({ step: "lokalnie", percent: 85, title: "Szukam też na Allegro Lokalnie…", sub: "Ogłoszenia prywatnych sprzedawców" });
  }
  await yieldToUI();
  console.log(`Lokalnie URL: ${lokalnieURL}`);
  if (lokalnieURL) {
    try {
      const lokalnieHTML = await gmFetch(lokalnieURL);
      const { items: lokalnieItems, pagesCount: lokalniePages } = parseLokalnieHTML(lokalnieHTML);
      console.log(`Allegro Lokalnie: found ${lokalnieItems.length} offers on page 1/${lokalniePages}`);
      for (const item of lokalnieItems) articleList.push(generateLokalnieProduct(item));
      liveRefresh();
      for (let lp = 2; lp <= lokalniePages; lp++) {
        if (_cancelRequested) break;
        progress.update({ percent: 85 + (10 * (lp - 1)) / lokalniePages, sub: `Strona ${lp} z ${lokalniePages}` });
        const pageURL = new URL(lokalnieURL);
        pageURL.searchParams.set("page", lp);
        try {
          const { items: nextItems } = parseLokalnieHTML(await gmFetch(pageURL.href));
          console.log(`Allegro Lokalnie: found ${nextItems.length} offers on page ${lp}/${lokalniePages}`);
          if (nextItems.length === 0) break; // ran past the last real page
          for (const item of nextItems) articleList.push(generateLokalnieProduct(item));
          liveRefresh();
        } catch (err) {
          // One bad page doesn't throw away the remaining ones
          console.error(`Failed to fetch Allegro Lokalnie page ${lp}`, err);
        }
      }
    } catch (err) {
      console.error("Failed to fetch Allegro Lokalnie", err);
    }
  }

  const cancelled = _cancelRequested;
  progress.update({ step: "finish", percent: 96, title: "Porządkuję wyniki…", sub: "Usuwam powtórzenia i sortuję" });
  await yieldToUI();
  const { products, stats } = buildProducts(articleList, mainURL);
  const history = await annotateHistory(products, sig);
  console.log(`[Rozłącz] ${products.length} offers, ${products.filter(p => p.isPromoted).length} promoted, ` +
    `${products.filter(p => p.freeShipping).length} with free delivery`);

  _restored.products = products;
  _restored.live = false;
  _restored.savedAt = Date.now();
  saveRestoredCache();
  applyUrlFilters();
  if (!cancelled) {
    try { sessionStorage.removeItem(RESUME_KEY); } catch (e) {}
  }

  const n = products.length;
  const notes = [`Posortowane ${sortLabel(new URL(location.href).searchParams.get("order"))}`];
  if (history.newCount) notes.push(`${history.newCount} ${plural(history.newCount, "nowa", "nowe", "nowych")} od ostatniego razu`);
  if (history.cheaperCount) notes.push(`${history.cheaperCount} ${plural(history.cheaperCount, "potaniała", "potaniały", "potaniało")}`);
  if (stats.duplicates) notes.push(`pominięto ${stats.duplicates} ${plural(stats.duplicates, "powtórzenie", "powtórzenia", "powtórzeń")}`);
  if (stats.irrelevant) notes.push(`ukryto ${stats.irrelevant} nietrafnych`);
  if (stats.wordHidden) notes.push(`ukryto ${stats.wordHidden} z wybranymi słowami`);
  const baseSub = notes.join(" · ");
  progress.done({
    status: cancelled ? "cancelled" : "done",
    title: cancelled
      ? `Przerwano — pokazuję to, co udało się znaleźć: ${n} ${offersWord(n)}`
      : n ? `Gotowe! ${n} ${offersWord(n)} na jednej liście` : "Gotowe, ale nie znaleziono żadnych ofert",
    sub: cancelled ? `${baseSub} · „Wznów” dokończy pobieranie` : baseSub,
    baseSub,
  });
  _cancelRequested = false;

  // Clear DataDome cookies after finishing
  for (const name of ["datadome", "wdctx"]) {
    document.cookie = name + "=; Max-Age=0; Domain=.allegro.pl; Path=/;";
    document.cookie = name + "=; Max-Age=0; Path=/;";
  }
  console.log("Cleared DataDome cookies after restore finished.");
};

// =====================================================================
// Shared helpers
// =====================================================================
const sleep = ms => new Promise(r => setTimeout(r, ms));
const waitFor = async (fn, timeout = 10000, every = 250) => {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    try {
      const v = fn();
      if (v) return v;
    } catch (e) { /* page still loading */ }
    await sleep(every);
  }
  return null;
};

const toast = (message, { link, linkText, action, type = "info", timeout = 5000 } = {}) => {
  let box = document.getElementById("rzToasts");
  if (!box) {
    box = document.createElement("div");
    box.id = "rzToasts";
    document.body.appendChild(box);
  }
  const el = document.createElement("div");
  el.className = "rz-toast rz-toast-" + type;
  el.textContent = message;
  if (link) {
    const a = document.createElement("a");
    a.href = link;
    a.target = "_blank";
    a.rel = "noopener";
    a.textContent = linkText || "Otwórz";
    el.append(" ", a);
  }
  if (action) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "rz-toast-btn";
    b.textContent = action.label;
    b.addEventListener("click", () => {
      el.remove();
      action.onClick();
    });
    el.append(" ", b);
  }
  box.appendChild(el);
  setTimeout(() => el.remove(), timeout);
};

// =====================================================================
// Sorting + local (narrowing-only) filters on restored offers
// =====================================================================
let _restored = null; // { baseURL, products, href, savedAt, view, viewURL, filtersActive, suspended }
let _rendered = []; // products currently in the listing, indexed by li[data-rz-item]
const RESTORE_CACHE_KEY = "allegro_rozlacz_restored";
const RESTORE_CACHE_MAX_AGE = 2 * 60 * 60 * 1000; // 2 h

const sortProducts = (list, order) => {
  // Missing/unparseable prices go to the end instead of turning the sort into NaN chaos
  const num = v => {
    const n = parseFloat(v);
    return Number.isFinite(n) && n > 0 ? n : null;
  };
  const byValue = (getter, desc = false) => (a, b) => {
    const va = getter(a), vb = getter(b);
    if (va === null && vb === null) return 0;
    if (va === null) return 1;
    if (vb === null) return -1;
    return desc ? vb - va : va - vb;
  };
  const price = item => num(item.price);
  const priceWithShipping = item => num(item.priceShipping) ?? num(item.price);
  const endTime = item => {
    const t = new Date(item.endingTime).getTime();
    return Number.isFinite(t) ? t : null;
  };
  const out = list.slice();
  switch (order) {
    case "pd": // cena: od najwyższej
      return out.sort(byValue(price, true));
    case "d": // cena z dostawą: od najniższej
      return out.sort(byValue(priceWithShipping));
    case "dd": // cena z dostawą: od najwyższej
      return out.sort(byValue(priceWithShipping, true));
    case "t": // czas do końca: najmniej — offers without an end date go last
      return out.sort(byValue(endTime));
    case "n": // czas dodania: najnowsze — brak startingTime/createdAt w danych, nie da się posortować lokalnie
    // "m" (trafność), "qd" (popularność), "prd" (ocena produktu) — brak danych do lokalnego sortowania
    case "p": // cena: od najniższej
    default:
      return out.sort(byValue(price));
  }
};

const slugify = s =>
  String(s ?? "")
    .toLowerCase()
    .replace(/ł/g, "l")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
const parseAmount = v => {
  const n = parseFloat(String(v ?? "").replace(/\s/g, "").replace(",", "."));
  return Number.isFinite(n) ? n : null;
};
const isIgnoredParam = k =>
  ["order", "p", "bmatch", "reco_id", "sid", "ref", "navCategoryId"].includes(k) ||
  k.startsWith("bi_") || k.startsWith("utm_");
const sameValues = (a, b) => a.length === b.length && a.every(v => b.includes(v));
const isSubset = (a, b) => a.every(v => b.includes(v));
const offerTypesOf = params => {
  const t = new Set();
  if (params.has("offerTypeBuyNow")) t.add("buynow");
  if (params.has("offerTypeAuction")) t.add("auction");
  return t.size ? t : new Set(["buynow", "auction"]);
};
const stateStem = s => slugify(s).slice(0, 3); // "nowe"/"Nowy" → "now", "używane"/"Używany" → "uzy"

// Predicate for one changed URL param; { widens: true } when the change adds offers; null when unknown
const filterTest = (key, b, c, products) => {
  const lower = key.toLowerCase();
  if (lower === "price_from" || lower === "price_to") {
    const v = parseAmount(c[0]);
    if (v === null) return null;
    const old = b.length ? parseAmount(b[0]) : null;
    const from = lower === "price_from";
    if (old !== null && (from ? v < old : v > old)) return { widens: true };
    return {
      test: item => {
        const p = parseAmount(item.price);
        return p !== null && (from ? p >= v : p <= v);
      },
    };
  }
  if (lower === "string") {
    const words = s => String(s || "").toLowerCase().split(/\s+/).filter(Boolean);
    const nw = words(c[0]), ow = words(b[0]);
    if (!ow.every(w => nw.includes(w))) return { widens: true };
    return { test: item => nw.every(w => String(item.name || "").toLowerCase().includes(w)) };
  }
  // Multi-value filters are OR-ed by Allegro: only dropping values narrows
  if (b.length && !isSubset(c, b)) return { widens: true };
  if (lower === "stan") {
    const stems = c.map(stateStem);
    return { test: item => item.productState != null && stems.includes(stateStem(item.productState)) };
  }
  if (lower === "sm" || lower.includes("smart")) return { test: item => !!item.isSmart };
  if (lower.includes("super")) return { test: item => !!item.seller?.isSuperSeller };
  // Generic: a parameter shown on the offer cards (e.g. "Marka") whose name matches the URL key
  const k = slugify(key);
  const paramsOf = item => (Array.isArray(item.parameters) ? item.parameters : []);
  if (products.some(item => paramsOf(item).some(p => slugify(p?.name) === k))) {
    const wanted = c.map(slugify);
    return {
      test: item =>
        paramsOf(item).some(
          p => slugify(p?.name) === k && [].concat(p?.values ?? []).some(v => wanted.includes(slugify(v))),
        ),
    };
  }
  return null;
};

const FILTER_NAMES = { price_from: "cena od", price_to: "cena do", string: "szukana fraza", stan: "stan", sm: "Smart", order: "sortowanie" };
const filterName = key => FILTER_NAMES[key.toLowerCase()] || key.replace(/[-_]+/g, " ");

// Compare the URL the offers were restored for with the current one
const buildLocalFilter = (base, cur, products) => {
  if (base.pathname !== cur.pathname) {
    return { ok: false, reason: "Zmieniono kategorię, a pobrane oferty dotyczą poprzedniej." };
  }
  const tests = [];
  const bt = offerTypesOf(base.searchParams), ct = offerTypesOf(cur.searchParams);
  if (![...ct].every(t => bt.has(t))) return { ok: false, reason: "Po zmianie rodzaju oferty wyników będzie więcej niż pobranych ofert." };
  if (ct.size < bt.size) {
    tests.push(item => (item.isBidding ? ct.has("auction") || (ct.has("buynow") && item.isBiddingBuyNow) : ct.has("buynow")));
  }
  const keys = new Set([...base.searchParams.keys(), ...cur.searchParams.keys()]);
  for (const key of keys) {
    if (isIgnoredParam(key) || key === "offerTypeBuyNow" || key === "offerTypeAuction") continue;
    const b = base.searchParams.getAll(key), c = cur.searchParams.getAll(key);
    if (sameValues(b, c)) continue;
    if (!c.length) return { ok: false, reason: `Bez filtra „${filterName(key)}” wyników będzie więcej niż pobranych ofert.` };
    const t = filterTest(key, b, c, products);
    if (!t) return { ok: false, reason: `Filtra „${filterName(key)}” nie da się uwzględnić bez ponownego pobrania ofert.` };
    if (t.widens) return { ok: false, reason: `Po zmianie filtra „${filterName(key)}” wyników będzie więcej niż pobranych ofert.` };
    tests.push(t.test);
  }
  return { ok: true, active: tests.length > 0, test: item => tests.every(t => t(item)) };
};

// Our offers live in our OWN <ul id="rzList"> next to Allegro's list, and Allegro's list is hidden by CSS
// (html.rz-active). Allegro re-rendering its list (hydration, "Wstecz", filters) then can't wipe ours.
const allegroListUl = () =>
  [...document.querySelectorAll(".opbox-listing ul:not(.rz-list)")].find(u => u.querySelector(":scope > li article")) || null;
const ourListShown = () => {
  const ul = document.getElementById("rzList");
  return !!ul && ul.isConnected && document.documentElement.classList.contains("rz-active") && ul.getClientRects().length > 0;
};
let _renderCount = 0;

// ---------------------------------------------------------------------
// What the list shows: URL filters → hidden offers/sellers → toolbar filters → sort → promoted
// ---------------------------------------------------------------------
const offerKey = p => favKey(p);
const sellerKey = p => (p?.isLokalnie ? "" : String(p?.seller?.login || "").trim().toLowerCase());
const fmtPrice = v => {
  const n = typeof v === "number" ? v : parseAmount(v);
  if (n === null) return "";
  const [i, f] = n.toFixed(2).split(".");
  return i.replace(/\B(?=(\d{3})+(?!\d))/g, "\u00a0") + "," + f + "\u00a0zł";
};

const computeView = (base, order) => {
  const vs = _restored.viewState;
  const hs = hiddenSellers(), ho = hiddenOffers();
  let hiddenCount = 0;
  let list = base.filter(p => {
    if (ho.has(offerKey(p)) || (sellerKey(p) && hs.has(sellerKey(p)))) {
      hiddenCount++;
      return false;
    }
    return true;
  });
  const stats = {
    baseCount: base.length,
    hiddenCount,
    newCount: list.filter(p => p.isNew).length,
    cheaperCount: list.filter(p => p.priceDelta < 0).length,
    promotedCount: list.filter(p => p.isPromoted).length,
    freeKnown: list.some(p => p.freeShipping !== null && p.freeShipping !== undefined),
  };
  if (isOnlyFreeShipping()) list = list.filter(p => p.freeShipping === true);
  if (vs.onlyNew) list = list.filter(p => p.isNew);
  if (vs.onlyCheaper) list = list.filter(p => p.priceDelta < 0);
  if (vs.desc) list = list.filter(p => vs.desc.matches.has(offerKey(p)));
  const mode = promotedMode();
  if (mode === "hide") list = list.filter(p => !p.isPromoted);
  list = sortProducts(list, order);
  if (mode === "end") list = [...list.filter(p => !p.isPromoted), ...list.filter(p => p.isPromoted)];
  return { list, stats };
};

// Seller groups keep the order of each seller's best offer in the current sort
const renderItems = list => {
  if (!isGroupBySeller()) return list.map(genListing).join("");
  const groups = new Map();
  list.forEach((p, i) => {
    const k = p.isLokalnie ? "\u0001lokalnie" : sellerKey(p) || "\u0002nieznany";
    if (!groups.has(k)) groups.set(k, { first: p, idx: [] });
    groups.get(k).idx.push(i);
  });
  let html = "";
  for (const [k, g] of groups) {
    const lokalnie = k === "\u0001lokalnie";
    const login = lokalnie ? "" : g.first.seller?.login || "";
    const name = lokalnie ? "Allegro Lokalnie" : login || "Nieznany sprzedawca";
    const prices = g.idx.map(i => parseAmount(list[i].price)).filter(n => n > 0);
    const meta = [`${g.idx.length} ${offersWord(g.idx.length)}`];
    if (prices.length) meta.push("od " + fmtPrice(Math.min(...prices)));
    if (lokalnie) meta.push("prywatni sprzedawcy");
    else if (g.first.seller?.isSuperSeller) meta.push("Super Sprzedawca");
    html += `<li class="rz-seller-head" data-rz-seller="${escapeHTML(login)}">
      <div class="rz-seller-info"><span class="rz-seller-name">${escapeHTML(name)}</span><span class="rz-seller-meta">${escapeHTML(meta.join(" · "))}</span></div>
      ${login ? '<button type="button" class="rz-link-btn" data-rz-action="hide-seller-head">Ukryj tego sprzedawcę</button>' : ""}
    </li>`;
    html += g.idx.map(i => genListing(list[i], i)).join("");
  }
  return html;
};

const renderToolbar = tb => {
  const s = _restored.viewStats || {};
  const vs = _restored.viewState;
  const shown = _restored.view.length;
  const total = s.baseCount ?? _restored.products.length;
  const count = n => ` <span class="rz-chip-count">${n}</span>`;
  const chip = (key, label, on, extra = "", title = "") =>
    `<button type="button" class="rz-chip${on ? " on" : ""}" data-rz-tb="${key}" aria-pressed="${on}"${title ? ` title="${title}"` : ""}>${label}${extra}</button>`;
  const pm = promotedMode();
  const live = _restored.live ? '<span class="rz-spinner rz-small" aria-hidden="true"></span>' : "";
  tb.innerHTML = `
    <div class="rz-tb-count">${live}<span>${_restored.live ? "Wczytuję… " : ""}Pokazuję <strong>${shown.toLocaleString("pl-PL")}</strong> z ${total.toLocaleString("pl-PL")} ${total === 1 ? "oferty" : "ofert"}</span></div>
    <div class="rz-tb-chips">
      ${s.freeKnown || isOnlyFreeShipping() ? chip("free", "Darmowa dostawa", isOnlyFreeShipping()) : ""}
      ${s.newCount || vs.onlyNew ? chip("new", "Nowe", vs.onlyNew, count(s.newCount), "Oferty, których nie było przy poprzednim rozłączeniu tego wyszukiwania") : ""}
      ${s.cheaperCount || vs.onlyCheaper ? chip("cheaper", "Potaniały", vs.onlyCheaper, count(s.cheaperCount), "Oferty tańsze niż przy poprzednim rozłączeniu") : ""}
      ${chip("group", "Według sprzedawców", isGroupBySeller(), "", "Pokaż oferty każdego sprzedawcy razem")}
      ${vs.desc
        ? chip("desc", `W opisach: „${escapeHTML(vs.desc.phrase)}”`, true, ' <span aria-hidden="true">✕</span>', "Kliknij, żeby wyłączyć")
        : chip("desc", "Szukaj w opisach", false, "", "Sprawdź, które oferty mają podane słowa w opisie")}
      ${s.promotedCount || pm === "hide" ? `<label class="rz-tb-select">Promowane:
        <select data-rz-tb="promo">
          <option value="normal"${pm === "normal" ? " selected" : ""}>bez zmian</option>
          <option value="end"${pm === "end" ? " selected" : ""}>na koniec</option>
          <option value="hide"${pm === "hide" ? " selected" : ""}>ukryj</option>
        </select></label>` : ""}
      ${s.hiddenCount ? chip("hidden", "Ukryte", false, count(s.hiddenCount), "Zobacz i zmień listę ukrytych ofert i sprzedawców") : ""}
    </div>`;
};

// Idempotent: cheap when everything is already in place, so the watcher can call it often
const renderView = () => {
  if (!_restored?.view) return false;
  let ul = document.getElementById("rzList");
  if (!ul) {
    ul = document.createElement("ul");
    ul.id = "rzList";
    ul.className = "rz-list";
  }
  const anchor = allegroListUl();
  if (anchor) {
    const cls = anchor.className + " rz-list";
    if (ul.className !== cls) ul.className = cls; // reuse Allegro's list styling
    if (ul.nextElementSibling !== anchor) anchor.before(ul);
  } else if (!ul.isConnected) {
    // Allegro shows no list at all when its own results are empty
    const host = document.querySelector(".opbox-listing");
    if (!host) return false; // listing not rendered yet; the watcher retries
    host.prepend(ul);
  }
  let tb = document.getElementById("rzToolbar");
  if (!tb) {
    tb = document.createElement("div");
    tb.id = "rzToolbar";
    tb.className = "rz-toolbar";
  }
  if (ul.previousElementSibling !== tb) ul.before(tb);
  document.documentElement.classList.add("rz-active");
  const aiShit = getDOM().aiShit;
  if (aiShit && aiShit.style.display !== "none") aiShit.style.display = "none";

  // Rebuild the items only when the view changed (keeps gallery state, no flicker)
  if (ul._rzView !== _restored.view) {
    ul._rzView = _restored.view;
    hidePreview();
    closeCardMenu();
    _rendered = _restored.view;
    ul.innerHTML = renderItems(_rendered) ||
      `<li data-rz-item="-1" class="rz-empty">${_restored.live ? "Szukam ofert…" : "Brak ofert spełniających wybrane filtry."}</li>`;
    renderToolbar(tb);
    syncCompareUI();
    _renderCount++;
    if (!_restored.live) {
      console.log(`[Rozłącz] Rendered ${_rendered.length} offers (render #${_renderCount}), placed ${anchor ? "before Allegro's list" : "in .opbox-listing"}`);
    }
    progress.filterInfo(_restored.view.length, _restored.products.length);
  }
  return true;
};

// Show Allegro's own list again
const hideOurList = () => {
  document.documentElement.classList.remove("rz-active");
  document.getElementById("rzList")?.remove();
  document.getElementById("rzToolbar")?.remove();
  const aiShit = getDOM().aiShit;
  if (aiShit) aiShit.style.display = "";
  hidePreview();
  closeCardMenu();
};

const suspendRestored = reason => {
  if (!_restored || _restored.suspended) return;
  _restored.suspended = true;
  _restored.view = null;
  _rendered = [];
  hideOurList();
  const btn = document.getElementById("myButton");
  if (btn) btn.style.display = "";
  if (isAutoRestore()) return; // small searches get restored again on their own
  toast(`${reason} Kliknij „Rozłącz te same oferty”, żeby pobrać je od nowa.`, { type: "warn", timeout: 9000 });
};

const applyUrlFilters = () => {
  if (!_restored) return;
  _restored.viewState ||= { onlyNew: false, onlyCheaper: false, desc: null };
  const cur = new URL(location.href);
  // Allegro can open an offer without a page load — not a filter change, just wait for "Wstecz"
  if (!/^\/(kategoria|listing)/.test(cur.pathname)) {
    _restored.away = true;
    _scrollGen++;
    _restored.view = null;
    hideOurList();
    return;
  }
  const comingBack = _restored.away;
  _restored.away = false;
  const res = buildLocalFilter(_restored.baseURL, cur, _restored.products);
  if (!res.ok) {
    suspendRestored(res.reason);
    return;
  }
  _restored.suspended = false;
  _restored.filtersActive = res.active;
  _restored.viewURL = cur;
  const { list, stats } = computeView(res.active ? _restored.products.filter(res.test) : _restored.products, cur.searchParams.get("order"));
  _restored.view = list;
  _restored.viewStats = stats;
  renderView();
  if (comingBack) restoreScroll();
};
const refreshView = () => {
  if (_restored && !_restored.suspended && !_restored.away) applyUrlFilters();
};

// Runs on every DOM change (rAF-throttled) and on a timer
const checkRestoredView = () => {
  if (!_restored) return;
  if (location.href !== _restored.href) {
    _restored.href = location.href;
    applyUrlFilters();
  } else if (_restored.view) {
    // Allegro may have re-rendered or moved its list — make sure ours is still there
    renderView();
  }
};

// ---------------------------------------------------------------------
// Building the list (shared by the live preview and the final result)
// ---------------------------------------------------------------------
const buildProducts = (raw, mainURL) => {
  const stats = { found: raw.length, irrelevant: 0, duplicates: 0, wordHidden: 0 };
  let list = raw;
  const phrase = mainURL.searchParams.get("string")?.trim();
  if (isCleanOffers() && phrase) {
    const words = phrase.toLowerCase().split(/\s+/).filter(Boolean);
    list = list.filter(item => {
      const name = String(item.name || "").toLowerCase();
      return words.every(w => name.includes(w));
    });
    stats.irrelevant = raw.length - list.length;
  }
  const seen = new Set();
  const unique = list.filter(item => {
    const k = offerKey(item);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  stats.duplicates = list.length - unique.length;
  const blacklist = isBlacklistEnabled() ? getBlacklist() : [];
  const products = blacklist.length ? unique.filter(item => !isBlacklisted(item.name, blacklist)) : unique;
  stats.wordHidden = unique.length - products.length;
  return { products, stats };
};

// Live preview while restoring; refreshes less often as the list grows, so the page stays smooth
let _liveAt = 0, _liveCount = -1, _liveTimer = null;
const liveRefresh = () => {
  if (!_restored?.live) return;
  const wait = 1200 + Math.min(6000, _restored.products.length * 2);
  const since = Date.now() - _liveAt;
  if (since < wait) {
    if (!_liveTimer) _liveTimer = setTimeout(() => { _liveTimer = null; liveRefresh(); }, wait - since);
    return;
  }
  if (articleList.length === _liveCount) return;
  _liveAt = Date.now();
  _liveCount = articleList.length;
  _restored.products = buildProducts(articleList, _restored.baseURL).products;
  applyUrlFilters();
};

// ---------------------------------------------------------------------
// Storage: IndexedDB (no ~5 MB limit, which Allegro itself mostly uses up in sessionStorage)
//   restored — the restored list per browser tab (for "Wstecz")
//   meta     — remembered offers/prices, searches done before
//   fetch    — Allegro answers from the last 30 min, so an interrupted run can resume
// ---------------------------------------------------------------------
const RESTORE_SCROLL_KEY = "allegro_rozlacz_scroll";
const IDB_NAME = "allegro_rozlacz", IDB_VERSION = 2;
const FETCH_TTL = 30 * 60 * 1000;
const tabKey = () => {
  let k = sessionStorage.getItem("allegro_rozlacz_tab");
  if (!k) {
    k = Date.now().toString(36) + Math.random().toString(36).slice(2);
    sessionStorage.setItem("allegro_rozlacz_tab", k);
  }
  return k;
};
const idbOpen = () =>
  new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, IDB_VERSION);
    req.onupgradeneeded = () => {
      for (const name of ["restored", "meta", "fetch"]) {
        if (!req.result.objectStoreNames.contains(name)) req.result.createObjectStore(name);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
const idbRun = async (mode, fn, storeName = "restored") => {
  const db = await idbOpen();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    const result = fn(tx.objectStore(storeName));
    tx.oncomplete = () => { db.close(); resolve(result?.result); };
    tx.onerror = tx.onabort = () => { db.close(); reject(tx.error); };
  });
};
const idbGet = (storeName, key) => idbRun("readonly", s => s.get(key), storeName);
const idbPut = (storeName, key, value) => idbRun("readwrite", s => s.put(value, key), storeName);
const idbCleanupStore = (storeName, field, maxAge) =>
  idbRun("readwrite", store => {
    const cur = store.openCursor();
    cur.onsuccess = () => {
      const c = cur.result;
      if (!c) return;
      if (!c.value || Date.now() - (c.value[field] || 0) > maxAge) c.delete();
      c.continue();
    };
  }, storeName).catch(() => {});

// Allegro answers, cached for resuming an interrupted run of the same search
let _useFetchCache = false;
const _memFetch = new Map();
const fetchListingSource = async (link, sourceKey) => {
  if (_useFetchCache) {
    const hit = _memFetch.get(link) || (await idbGet("fetch", link).catch(() => null));
    if (hit && Date.now() - hit.t < FETCH_TTL && hit.d) return hit.d;
  }
  const opbox = await getOpboxJSON(link);
  const data = opbox?.dataSources?.[sourceKey] || null;
  if (data) {
    const rec = { t: Date.now(), d: data };
    _memFetch.set(link, rec);
    if (_memFetch.size > 400) _memFetch.delete(_memFetch.keys().next().value);
    idbPut("fetch", link, rec).catch(() => {});
  }
  return data;
};

// Same search = same path and filters; sort order and page don't matter
const searchSignature = url => {
  const u = new URL(url);
  const params = [...u.searchParams].filter(([k]) => !isIgnoredParam(k)).sort(([a, x], [b, y]) => (a + x).localeCompare(b + y));
  return u.pathname + "?" + params.map(([k, v]) => `${k}=${v}`).join("&");
};

// "New since last time" and price changes — remembered only in this browser
const SEEN_MAX = 30000, SEEN_DAYS = 60;
const annotateHistory = async (products, sig) => {
  const result = { newCount: 0, cheaperCount: 0 };
  if (!isTrackPrices()) return result;
  try {
    const seen = (await idbGet("meta", "seen")) || {};
    const runs = (await idbGet("meta", "runs")) || {};
    const ranBefore = !!runs[sig];
    const now = Date.now();
    for (const p of products) {
      const k = offerKey(p);
      const price = parseAmount(p.price);
      const prev = seen[k];
      p.isNew = ranBefore && !prev;
      p.priceDelta = prev && price !== null && prev.p !== null && Math.abs(price - prev.p) >= 0.01 ? Math.round((price - prev.p) * 100) / 100 : 0;
      if (p.isNew) result.newCount++;
      if (p.priceDelta < 0) result.cheaperCount++;
      seen[k] = { p: price, f: prev?.f || now, l: now };
    }
    // Forget offers not seen for 60 days, keep the store bounded
    const cutoff = now - SEEN_DAYS * 864e5;
    let entries = Object.entries(seen).filter(([, v]) => v && v.l >= cutoff);
    if (entries.length > SEEN_MAX) entries = entries.sort((a, b) => b[1].l - a[1].l).slice(0, SEEN_MAX);
    runs[sig] = now;
    for (const [k, t] of Object.entries(runs)) if (t < now - 90 * 864e5) delete runs[k];
    await idbPut("meta", "seen", Object.fromEntries(entries));
    await idbPut("meta", "runs", runs);
  } catch (e) {
    console.warn("[Rozłącz] Price history unavailable", e);
  }
  return result;
};
const clearPriceHistory = async () => {
  try {
    await idbPut("meta", "seen", {});
    await idbPut("meta", "runs", {});
  } catch (e) {}
};

const saveRestoredCache = async () => {
  if (!_restored) return;
  const data = { base: _restored.baseURL.href, savedAt: _restored.savedAt, products: _restored.products };
  try {
    await idbPut("restored", tabKey(), data);
    idbCleanupStore("restored", "savedAt", RESTORE_CACHE_MAX_AGE);
    console.log(`[Rozłącz] Saved ${data.products.length} restored offers for "Wstecz"`);
    return;
  } catch (e) {
    console.warn("[Rozłącz] IndexedDB save failed, trying sessionStorage", e);
  }
  try {
    sessionStorage.setItem(RESTORE_CACHE_KEY, JSON.stringify(data));
  } catch (e) {
    try { sessionStorage.removeItem(RESTORE_CACHE_KEY); } catch (e2) {}
    console.warn("[Rozłącz] Restored offers too large to remember", e);
    toast(`Nie udało się zapamiętać ${data.products.length} ofert — po wejściu w ofertę i cofnięciu trzeba będzie rozłączyć je jeszcze raz.`, { type: "warn", timeout: 9000 });
  }
};
const loadRestoredCache = async () => {
  try {
    const d = await idbGet("restored", tabKey());
    if (d) return d;
  } catch (e) {
    console.warn("[Rozłącz] IndexedDB read failed", e);
  }
  try {
    return JSON.parse(sessionStorage.getItem(RESTORE_CACHE_KEY) || "null");
  } catch (e) {
    return null;
  }
};

// Remember where the user was on the restored list when leaving it (e.g. into an offer)
const saveScroll = () => {
  if (!_restored?.view) return;
  try {
    sessionStorage.setItem(RESTORE_SCROLL_KEY, JSON.stringify({ href: location.href, y: window.scrollY }));
  } catch (e) {}
};
window.addEventListener("pagehide", saveScroll);
let _scrollGen = 0;
const restoreScroll = async () => {
  const gen = ++_scrollGen; // a newer call (e.g. another "Wstecz") cancels this one
  let saved = null;
  try {
    saved = JSON.parse(sessionStorage.getItem(RESTORE_SCROLL_KEY) || "null");
    sessionStorage.removeItem(RESTORE_SCROLL_KEY);
  } catch (e) {}
  if (!saved || saved.href !== location.href) return;
  // Wait for our list, then scroll; repeat once in case Allegro re-renders right after load
  for (const delay of [0, 700]) {
    await sleep(delay);
    if (!await waitFor(() => gen !== _scrollGen || ourListShown(), 8000, 100)) return;
    if (gen !== _scrollGen) return;
    window.scrollTo(0, saved.y);
  }
};
const tryRestoreFromCache = async () => {
  if (_restored || _restoring) return;
  const data = await loadRestoredCache();
  if (_restored || _restoring) return; // user clicked "Rozłącz" meanwhile
  if (!data || !Array.isArray(data.products)) {
    console.log("[Rozłącz] No remembered restored list in this tab");
    return;
  }
  if (Date.now() - data.savedAt > RESTORE_CACHE_MAX_AGE) {
    console.log("[Rozłącz] Remembered restored list is older than 2 h, ignoring");
    return;
  }
  const base = new URL(data.base);
  const check = buildLocalFilter(base, new URL(location.href), data.products);
  if (!check.ok) {
    console.log(`[Rozłącz] Remembered list is for ${data.base}, not usable here: ${check.reason}`);
    return;
  }
  try { history.scrollRestoration = "manual"; } catch (e) {} // we put the scroll back ourselves
  _restored = { baseURL: base, products: data.products, href: location.href, savedAt: data.savedAt };
  applyUrlFilters();
  restoreScroll();
  console.log(`[Rozłącz] Restored ${data.products.length} remembered offers`);
  // Coming back with "Wstecz" should feel seamless — only mention the cache on a fresh visit/reload
  const navType = performance.getEntriesByType?.("navigation")?.[0]?.type;
  if (navType !== "back_forward") {
    const mins = Math.max(1, Math.round((Date.now() - data.savedAt) / 60000));
    toast(`Pokazuję ${data.products.length} ${offersWord(data.products.length)} rozłączonych ${mins} min temu. Kliknij „Rozłącz te same oferty”, żeby pobrać je od nowa.`, { timeout: 6000 });
  }
};
// Page restored from the back/forward cache: make sure our list is (still) shown
window.addEventListener("pageshow", e => {
  if (!e.persisted) return;
  if (_restored) checkRestoredView();
  else tryRestoreFromCache();
});

// =====================================================================
// Photo gallery + hover preview
// =====================================================================
let _hover = null; // { gallery, timer, shown }

const productOf = el => {
  const li = el?.closest?.("[data-rz-item]");
  return li ? _rendered[Number(li.dataset.rzItem)] || null : null;
};
const imagesOf = product =>
  product?.images?.length ? product.images : product?.mainImg ? [product.mainImg] : [];

const previewEl = () => {
  let el = document.getElementById("rzPreview");
  if (!el) {
    el = document.createElement("div");
    el.id = "rzPreview";
    el.innerHTML = '<img alt=""><div class="rz-preview-count"></div>';
    const img = el.querySelector("img");
    // Not every size exists for every photo — fall back to the original file
    img.addEventListener("error", () => {
      const orig = imgSize(img.src, "original");
      if (orig !== img.src) img.src = orig;
    });
    img.addEventListener("load", () => positionPreview());
    document.body.appendChild(el);
  }
  return el;
};

const positionPreview = () => {
  const el = document.getElementById("rzPreview");
  if (!el || el.style.display !== "block" || !_hover?.gallery?.isConnected) return;
  const r = _hover.gallery.getBoundingClientRect();
  const w = el.offsetWidth, h = el.offsetHeight, gap = 12;
  let left = r.right + gap;
  if (left + w > innerWidth - 8) left = r.left - gap - w;
  if (left < 8) left = Math.max(8, innerWidth - w - 8);
  const top = Math.max(8, Math.min(r.top + r.height / 2 - h / 2, innerHeight - h - 8));
  el.style.left = left + "px";
  el.style.top = top + "px";
};

const showPreview = gallery => {
  if (_hover?.gallery !== gallery || !gallery.isConnected) return;
  const images = imagesOf(productOf(gallery));
  if (!images.length) return;
  const idx = Number(gallery.dataset.rzCur || 0);
  const el = previewEl();
  const img = el.querySelector("img");
  const src = imgSize(images[idx], "s720");
  if (img.getAttribute("src") !== src) img.src = src;
  el.querySelector(".rz-preview-count").textContent =
    images.length > 1 ? `${idx + 1} / ${images.length}  ·  strzałki ← → zmieniają zdjęcie` : "";
  el.style.display = "block";
  _hover.shown = true;
  positionPreview();
  // Preload neighbors so browsing feels instant
  for (const d of [1, -1]) {
    const u = images[(idx + d + images.length) % images.length];
    if (u && images.length > 1) new Image().src = imgSize(u, "s720");
  }
};

const hidePreview = () => {
  if (_hover) clearTimeout(_hover.timer);
  _hover = null;
  const el = document.getElementById("rzPreview");
  if (el) el.style.display = "none";
};

const setGalleryIndex = (gallery, i) => {
  const images = imagesOf(productOf(gallery));
  if (images.length < 2) return;
  const idx = ((i % images.length) + images.length) % images.length;
  gallery.dataset.rzCur = idx;
  const img = gallery.querySelector("img");
  if (img) img.src = imgSize(images[idx], "s360");
  gallery.querySelectorAll(".rz-dots span").forEach((d, j) => d.classList.toggle("on", j === idx));
  const counter = gallery.querySelector(".rz-counter");
  if (counter) counter.textContent = `${idx + 1}/${images.length}`;
  if (_hover?.gallery === gallery && _hover.shown) showPreview(gallery);
};
const stepGallery = (gallery, d) => gallery && setGalleryIndex(gallery, Number(gallery.dataset.rzCur || 0) + d);

// =====================================================================
// Add to cart / favorites — done by Allegro's own offer page in a hidden iframe,
// so it uses the user's session and survives API changes
// =====================================================================
const FAVS_KEY = "allegro_rozlacz_favs";
let _favs = null;
const favSet = () => {
  if (!_favs) {
    try {
      _favs = new Set(JSON.parse(localStorage.getItem(FAVS_KEY) || "[]"));
    } catch (e) {
      _favs = new Set();
    }
  }
  return _favs;
};
const favKey = p => (p.offerId ? "id:" + p.offerId : "url:" + p.url);
const setFavLocal = (p, on) => {
  const s = favSet();
  if (on) s.add(favKey(p));
  else s.delete(favKey(p));
  try {
    localStorage.setItem(FAVS_KEY, JSON.stringify([...s].slice(-3000)));
  } catch (e) {}
};

const offerAbsUrl = p => (/^https?:/.test(p.url) ? p.url : location.origin + p.url);

let _offerQueue = Promise.resolve();
// One offer page at a time — keeps request volume (and DataDome) calm
const queueOfferAction = fn => {
  const run = _offerQueue.then(fn);
  _offerQueue = run.catch(() => {});
  return run;
};

const withOfferFrame = async (url, fn) => {
  const iframe = document.createElement("iframe");
  iframe.className = "rz-action-frame";
  iframe.tabIndex = -1;
  iframe.setAttribute("aria-hidden", "true");
  const loaded = new Promise(resolve => iframe.addEventListener("load", resolve, { once: true }));
  iframe.src = url;
  document.body.appendChild(iframe);
  try {
    const ok = await Promise.race([loaded.then(() => true), sleep(25000).then(() => false)]);
    if (!ok) throw new Error("Strona oferty ładuje się zbyt długo (możliwa blokada Allegro).");
    const frame = {
      win: () => iframe.contentWindow,
      doc: () => {
        try { return iframe.contentDocument; } catch (e) { return null; }
      },
      href: () => {
        try { return iframe.contentWindow.location.href; } catch (e) { return ""; }
      },
    };
    if (!frame.doc()?.body) throw new Error("Nie udało się otworzyć strony oferty. Możliwe, że Allegro wymaga rozwiązania captchy.");
    return await fn(frame);
  } finally {
    iframe.remove();
  }
};

const isVisible = el => !!el && !el.disabled && el.getClientRects().length > 0;
const waitHydrated = async frame => {
  await waitFor(() => frame.doc()?.readyState === "complete", 15000);
  await sleep(1500); // buttons are server-rendered; give the scripts time to attach handlers
};
const markNetwork = frame => {
  const perf = frame.win()?.performance;
  try {
    perf.setResourceTimingBufferSize(5000);
    perf.clearResourceTimings();
  } catch (e) {}
  return perf ? perf.now() : 0;
};
const TRACKING_RE = /\/events?[/?]|analytics|collect|tracking|gtm|doubleclick|\/log\b/i;
const requestsSince = (frame, t0, re) => {
  try {
    return frame.win().performance.getEntriesByType("resource").filter(
      e =>
        e.startTime >= t0 &&
        (e.initiatorType === "fetch" || e.initiatorType === "xmlhttprequest") &&
        (!re || (re.test(e.name) && !TRACKING_RE.test(e.name) && !/\/oferta\//.test(e.name))),
    );
  } catch (e) {
    return [];
  }
};
const dialogText = frame =>
  [...(frame.doc()?.querySelectorAll('[role="dialog"], [role="alertdialog"], [aria-modal="true"]') || [])]
    .filter(d => d.getClientRects().length > 0)
    .map(d => d.textContent)
    .join(" ");
const isLoginState = frame => {
  let path = "";
  try { path = new URL(frame.href()).pathname; } catch (e) {}
  return /^\/(login|logowanie|auth)/i.test(path) || /zaloguj/i.test(dialogText(frame));
};

const CART_RE = /\/carts?\b|koszyk|basket/i;
const findCartButton = doc => {
  if (!doc) return null;
  const selectors = [
    '[data-role-type="add-to-cart-button"]',
    '[data-role="add-to-cart-button"]',
    "button#add-to-cart-button",
  ];
  for (const sel of selectors) {
    const el = [...doc.querySelectorAll(sel)].find(isVisible);
    if (el) return el;
  }
  return [...doc.querySelectorAll("button")].find(b => /^\s*dodaj do koszyka\s*$/i.test(b.textContent) && isVisible(b)) || null;
};

const addToCart = product =>
  queueOfferAction(() =>
    withOfferFrame(offerAbsUrl(product), async frame => {
      const first = await waitFor(() => findCartButton(frame.doc()), 12000);
      if (!first) {
        throw new Error("Na stronie oferty nie ma przycisku „Dodaj do koszyka”. Możliwe, że trzeba wybrać wariant, oferta się zakończyła albo Allegro blokuje zapytania.");
      }
      await waitHydrated(frame);
      for (let attempt = 0; attempt < 2; attempt++) {
        const btn = findCartButton(frame.doc());
        if (!btn) break;
        const t0 = markNetwork(frame);
        btn.click();
        const result = await waitFor(() => {
          if (requestsSince(frame, t0, CART_RE).length) return "ok";
          try {
            if (new URL(frame.href()).pathname.startsWith("/koszyk")) return "ok";
          } catch (e) {}
          if (/dodan\w*\s+do\s+koszyka|w\s+koszyku/i.test(dialogText(frame))) return "ok";
          if (isLoginState(frame)) return "login";
          return null;
        }, 6000, 200);
        if (result === "ok") {
          await sleep(500); // let the request settle before the frame goes away
          return "ok";
        }
        if (result === "login") throw new Error("Allegro wymaga zalogowania, żeby dodać ofertę do koszyka.");
        // Something happened but no clear confirmation — don't click again (could add twice)
        if (requestsSince(frame, t0).length) return "unknown";
      }
      throw new Error("Allegro nie zareagowało na „Dodaj do koszyka”.");
    }),
  );

const FAV_RE = /watch|observ|obserw|ulubion|favou?rite|wishlist|bookmark/i;
const favLabel = el => [el.getAttribute("aria-label"), el.getAttribute("title"), el.textContent].filter(Boolean).join(" ");
const findFavButton = doc => {
  if (!doc) return null;
  const candidates = [...doc.querySelectorAll('button, [role="button"]')]
    .filter(b => isVisible(b) && !b.closest('header, nav, [data-box-name*="arousel"], [data-box-name*="ecommend"]'))
    .map(b => ({ b, l: favLabel(b) }))
    .filter(x => /ulubion|obserwuj|obserwowan/i.test(x.l) && !/sprzeda|sklep|wyszukiwa|kategori/i.test(x.l));
  return (candidates.find(x => /ulubion/i.test(x.l)) || candidates[0])?.b || null;
};
// true = in favorites, false = not, null = can't tell
const favState = b => {
  if (!b) return null;
  const pressed = b.getAttribute("aria-pressed") ?? b.getAttribute("aria-checked");
  if (pressed === "true") return true;
  if (pressed === "false") return false;
  const l = favLabel(b).toLowerCase();
  if (/usuń|usun|przestań|nie obserwuj|w ulubionych|obserwujesz|obserwowana/.test(l)) return true;
  if (/dodaj|obserwuj/.test(l)) return false;
  return null;
};

const setFavorite = (product, want) =>
  queueOfferAction(() =>
    withOfferFrame(offerAbsUrl(product), async frame => {
      const first = await waitFor(() => findFavButton(frame.doc()), 12000);
      if (!first) throw new Error("Nie znaleziono przycisku ulubionych na stronie oferty.");
      await waitHydrated(frame);
      const before = favState(findFavButton(frame.doc()) || first);
      if (before === want) return "already";
      for (let attempt = 0; attempt < 2; attempt++) {
        const btn = findFavButton(frame.doc());
        if (!btn) break;
        const t0 = markNetwork(frame);
        btn.click();
        const result = await waitFor(() => {
          if (before !== null && favState(findFavButton(frame.doc())) === want) return "ok";
          if (requestsSince(frame, t0, FAV_RE).length) return "ok";
          if (isLoginState(frame)) return "login";
          return null;
        }, 6000, 200);
        if (result === "ok") {
          await sleep(500);
          return "ok";
        }
        if (result === "login") throw new Error("Allegro wymaga zalogowania, żeby zapisać ofertę w ulubionych.");
        if (requestsSince(frame, t0).length) return "unknown";
      }
      throw new Error("Allegro nie zareagowało na kliknięcie ulubionych.");
    }),
  );

const handleCartClick = async (btn, product) => {
  if (btn.disabled) return;
  const label = btn.querySelector("span");
  const original = label ? label.textContent : "";
  btn.disabled = true;
  btn.classList.add("rz-busy");
  if (label) label.textContent = "dodawanie…";
  let restoreAfter = 0;
  try {
    const r = await addToCart(product);
    if (r === "ok") {
      if (label) label.textContent = "w koszyku ✓";
      restoreAfter = 4000;
      toast(`Dodano do koszyka: ${product.name}`, { link: "https://allegro.pl/koszyk", linkText: "Przejdź do koszyka", type: "ok" });
    } else {
      toast("Kliknięto „Dodaj do koszyka”, ale Allegro tego nie potwierdziło — sprawdź koszyk.", {
        link: "https://allegro.pl/koszyk", linkText: "Koszyk", type: "warn", timeout: 9000,
      });
    }
  } catch (err) {
    console.warn("[Rozłącz] add to cart failed", err);
    toast(err.message, { link: offerAbsUrl(product), linkText: "Otwórz ofertę", type: "error", timeout: 10000 });
  } finally {
    btn.classList.remove("rz-busy");
    setTimeout(() => {
      btn.disabled = false;
      if (label) label.textContent = original;
    }, restoreAfter);
  }
};

const handleFavClick = async (btn, product) => {
  if (btn.classList.contains("rz-busy")) return;
  const want = !favSet().has(favKey(product));
  btn.classList.add("rz-busy");
  try {
    const r = await setFavorite(product, want);
    if (r === "unknown") {
      toast("Kliknięto serduszko, ale Allegro tego nie potwierdziło.", { link: offerAbsUrl(product), linkText: "Otwórz ofertę", type: "warn", timeout: 8000 });
      return;
    }
    setFavLocal(product, want);
    btn.classList.toggle("rz-on", want);
    btn.title = want ? "Usuń z ulubionych" : "Dodaj do ulubionych";
    const msg = r === "already"
      ? (want ? "Ta oferta już jest w ulubionych." : "Tej oferty nie było w ulubionych.")
      : (want ? "Dodano do ulubionych." : "Usunięto z ulubionych.");
    toast(msg, { type: "ok", timeout: 3000 });
  } catch (err) {
    console.warn("[Rozłącz] favorite failed", err);
    toast(err.message, { link: offerAbsUrl(product), linkText: "Otwórz ofertę", type: "error", timeout: 10000 });
  } finally {
    btn.classList.remove("rz-busy");
  }
};

// =====================================================================
// Hidden offers and sellers
// =====================================================================
const HIDDEN_SELLERS_KEY = "allegro_rozlacz_hidden_sellers";
const HIDDEN_OFFERS_KEY = "allegro_rozlacz_hidden_offers";
const readStringList = key => {
  try {
    const v = JSON.parse(localStorage.getItem(key) || "[]");
    return Array.isArray(v) ? v.filter(x => typeof x === "string" && x.trim()) : [];
  } catch (e) {
    return [];
  }
};
let _hiddenSellerNames = null, _hiddenSellers = null, _hiddenOffers = null;
const hiddenSellerNames = () => (_hiddenSellerNames ||= readStringList(HIDDEN_SELLERS_KEY));
const hiddenSellers = () => (_hiddenSellers ||= new Set(hiddenSellerNames().map(s => s.trim().toLowerCase())));
const hiddenOffers = () => (_hiddenOffers ||= new Set(readStringList(HIDDEN_OFFERS_KEY)));
const saveHiddenSellers = names => {
  const seen = new Set();
  _hiddenSellerNames = names.map(s => s.trim()).filter(s => s && !seen.has(s.toLowerCase()) && seen.add(s.toLowerCase()));
  _hiddenSellers = null;
  localStorage.setItem(HIDDEN_SELLERS_KEY, JSON.stringify(_hiddenSellerNames));
};
const saveHiddenOffers = () => localStorage.setItem(HIDDEN_OFFERS_KEY, JSON.stringify([...hiddenOffers()].slice(-5000)));

const hideOffer = product => {
  const k = offerKey(product);
  hiddenOffers().add(k);
  saveHiddenOffers();
  refreshView();
  toast("Ukryto ofertę.", {
    type: "ok",
    timeout: 6000,
    action: { label: "Cofnij", onClick: () => { hiddenOffers().delete(k); saveHiddenOffers(); refreshView(); } },
  });
};
const hideSeller = login => {
  if (!login) return;
  const before = hiddenSellerNames().slice();
  saveHiddenSellers([...before, login]);
  const n = (_restored?.products || []).filter(p => sellerKey(p) === login.toLowerCase()).length;
  refreshView();
  toast(`Ukryto ${n} ${plural(n, "ofertę", "oferty", "ofert")} sprzedawcy ${login}.`, {
    type: "ok",
    timeout: 7000,
    action: { label: "Cofnij", onClick: () => { saveHiddenSellers(before); refreshView(); } },
  });
};

const openHiddenManager = (onClose = () => {}) => {
  const modal = openModal("rzHiddenModal", `
    <div class="rz-modal-head"><h3>Ukryte oferty i sprzedawcy</h3><button type="button" class="rz-x" data-close aria-label="Zamknij">×</button></div>
    <p class="rz-modal-intro">Oferty tych sprzedawców nie pojawiają się na rozłączonej liście. Wpisz jeden login w każdej linii albo usuń login, żeby znów widzieć oferty sprzedawcy.</p>
    <textarea id="rzHiddenSellers" class="rz-textarea" spellcheck="false" placeholder="np.\nnazwa-sklepu\ninny_sprzedawca"></textarea>
    <div class="rz-row rz-row-static">
      <span class="rz-row-text"><span class="rz-row-title">Pojedyncze ukryte oferty</span><span class="rz-row-desc" id="rzHiddenOffersInfo"></span></span>
      <button type="button" class="rz-secondary" id="rzUnhideOffers">Pokaż je znowu</button>
    </div>
    <div class="rz-modal-foot"><span class="rz-muted" id="rzHiddenSellersCount"></span><button type="button" class="rz-primary" data-close>Gotowe</button></div>
  `, () => { refreshView(); onClose(); });
  if (!modal) return;
  const $ = sel => modal.overlay.querySelector(sel);
  const ta = $("#rzHiddenSellers");
  ta.value = hiddenSellerNames().join("\n");
  const sync = () => {
    const n = ta.value.split("\n").map(l => l.trim()).filter(Boolean).length;
    $("#rzHiddenSellersCount").textContent = n ? `Ukryci sprzedawcy: ${n}` : "Nie ukryto żadnego sprzedawcy";
    const o = hiddenOffers().size;
    $("#rzHiddenOffersInfo").textContent = o ? `Ukryto ${o} ${plural(o, "ofertę", "oferty", "ofert")}.` : "Nie ukryto żadnej oferty.";
    $("#rzUnhideOffers").disabled = !o;
  };
  ta.addEventListener("input", () => { saveHiddenSellers(ta.value.split("\n")); sync(); });
  $("#rzUnhideOffers").addEventListener("click", () => { hiddenOffers().clear(); saveHiddenOffers(); sync(); });
  sync();
};

// =====================================================================
// Card menu (⋯): hide offer, hide seller, compare, open in a new tab
// =====================================================================
const closeCardMenu = () => document.getElementById("rzMenu")?.remove();
const openCardMenu = (btn, product) => {
  closeCardMenu();
  const login = product.isLokalnie ? "" : product.seller?.login || "";
  const inCompare = _compare.has(offerKey(product));
  const m = document.createElement("div");
  m.id = "rzMenu";
  m.className = "rz-menu";
  m.setAttribute("role", "menu");
  m.innerHTML = `
    <button type="button" role="menuitem" data-rz-menu="hide-offer">Ukryj tę ofertę</button>
    ${login ? `<button type="button" role="menuitem" data-rz-menu="hide-seller">Ukryj wszystkie oferty sprzedawcy <strong>${escapeHTML(login)}</strong></button>` : ""}
    <button type="button" role="menuitem" data-rz-menu="compare">${inCompare ? "Usuń z porównania" : "Dodaj do porównania"}</button>
    <a role="menuitem" href="${escapeHTML(offerAbsUrl(product))}" target="_blank" rel="noopener">Otwórz w nowej karcie</a>`;
  m._product = product;
  document.body.appendChild(m);
  const r = btn.getBoundingClientRect();
  const left = Math.max(8, Math.min(r.right - m.offsetWidth, innerWidth - m.offsetWidth - 8));
  const top = r.bottom + 6 + m.offsetHeight > innerHeight ? r.top - 6 - m.offsetHeight : r.bottom + 6;
  m.style.left = left + "px";
  m.style.top = Math.max(8, top) + "px";
  m.querySelector("button")?.focus({ preventScroll: true });
};

// =====================================================================
// Compare up to 4 offers side by side
// =====================================================================
const COMPARE_MAX = 4;
const _compare = new Map();
const toggleCompare = product => {
  const k = offerKey(product);
  if (_compare.has(k)) _compare.delete(k);
  else if (_compare.size >= COMPARE_MAX) {
    toast(`Porównać można najwyżej ${COMPARE_MAX} oferty naraz.`, { type: "warn", timeout: 4000 });
    return;
  } else _compare.set(k, product);
  syncCompareUI();
};
const syncCompareUI = () => {
  document.querySelectorAll('#rzList [data-rz-action="compare"]').forEach(b => {
    const p = productOf(b);
    const on = !!p && _compare.has(offerKey(p));
    b.classList.toggle("rz-on", on);
    b.setAttribute("aria-pressed", String(on));
  });
  let bar = document.getElementById("rzCompareBar");
  if (!_compare.size) {
    bar?.remove();
    return;
  }
  if (!bar) {
    bar = document.createElement("div");
    bar.id = "rzCompareBar";
    bar.className = "rz-compare-bar";
    bar.addEventListener("click", e => {
      const act = e.target.closest("[data-rz-cmp]")?.dataset.rzCmp;
      if (act === "open") openCompareModal();
      if (act === "clear") { _compare.clear(); syncCompareUI(); }
    });
    document.body.appendChild(bar);
  }
  const n = _compare.size;
  bar.innerHTML = `
    <span class="rz-compare-text">Do porównania: <strong>${n}</strong> ${offersWord(n)}${n < 2 ? " — dodaj jeszcze jedną" : ""}</span>
    <button type="button" class="rz-link-btn" data-rz-cmp="clear">Wyczyść</button>
    <button type="button" class="rz-primary-btn" data-rz-cmp="open"${n < 2 ? " disabled" : ""}>Porównaj</button>`;
};
const openCompareModal = () => {
  const items = [..._compare.values()];
  if (items.length < 2) return;
  const prices = items.map(p => parseAmount(p.price));
  const totals = items.map(p => (p.freeShipping ? parseAmount(p.price) : parseAmount(p.priceShipping)));
  const best = arr => {
    const valid = arr.filter(v => v > 0);
    return valid.length ? Math.min(...valid) : null;
  };
  const bestPrice = best(prices), bestTotal = best(totals);
  const cell = (html, isBest = false) => `<td${isBest ? ' class="rz-best"' : ""}>${html || '<span class="rz-muted">—</span>'}</td>`;
  const row = (label, cells) => `<tr><th scope="row">${label}</th>${cells.join("")}</tr>`;
  const kind = p => (p.isLokalnie ? escapeHTML(p.offerType || "Ogłoszenie") : p.isBidding ? (p.isBiddingBuyNow ? "Licytacja lub Kup teraz" : "Licytacja") : "Kup teraz");
  const paramNames = [...new Set(items.flatMap(p => (p.parameters || []).map(x => x?.name).filter(Boolean)))];
  const paramValue = (p, name) => {
    const par = (p.parameters || []).find(x => x?.name === name);
    return par ? escapeHTML([].concat(par.values ?? []).join(", ")) : "";
  };
  const head = items.map(p => `<th scope="col">
      <a href="${escapeHTML(offerAbsUrl(p))}" target="_blank" rel="noopener" class="rz-cmp-offer">
        ${p.mainImg || p.images?.[0] ? `<img src="${escapeHTML(imgSize(p.images?.[0] || p.mainImg, "s360"))}" alt="">` : ""}
        <span>${escapeHTML(p.name)}</span>
      </a>
      <button type="button" class="rz-link-btn" data-rz-cmp-remove="${escapeHTML(offerKey(p))}">Usuń z porównania</button>
    </th>`).join("");
  const body = [
    row("Cena", items.map((p, i) => cell(fmtPrice(prices[i]), prices[i] === bestPrice && prices[i] > 0))),
    row("Z dostawą", items.map((p, i) => cell(p.freeShipping ? "darmowa dostawa" : fmtPrice(totals[i]), totals[i] === bestTotal && totals[i] > 0))),
    row("Kiedy u Ciebie", items.map(p => cell(escapeHTML(p.whenDelivery || "")))),
    row("Rodzaj oferty", items.map(p => cell(kind(p)))),
    row("Sprzedawca", items.map(p => cell(p.isLokalnie ? "Allegro Lokalnie" : escapeHTML(p.seller?.login || "") + (p.seller?.isSuperSeller ? " · Super Sprzedawca" : "")))),
    row("Poleca sprzedającego", items.map(p => cell(p.seller?.positiveFeedbackPercent != null ? escapeHTML(p.seller.positiveFeedbackPercent) + "%" : ""))),
    ...paramNames.map(name => row(escapeHTML(name), items.map(p => cell(paramValue(p, name))))),
  ].join("");
  const modal = openModal("rzCompareModal", `
    <div class="rz-modal-head"><h3>Porównanie ofert</h3><button type="button" class="rz-x" data-close aria-label="Zamknij">×</button></div>
    <p class="rz-modal-intro">Na zielono zaznaczono najkorzystniejszą cenę.</p>
    <div class="rz-compare-scroll"><table class="rz-compare-table"><thead><tr><th></th>${head}</tr></thead><tbody>${body}</tbody></table></div>
  `, () => {}, { wide: true });
  if (!modal) return;
  modal.overlay.addEventListener("click", e => {
    const k = e.target.closest("[data-rz-cmp-remove]")?.dataset.rzCmpRemove;
    if (!k) return;
    _compare.delete(k);
    syncCompareUI();
    modal.close();
    if (_compare.size >= 2) openCompareModal();
  });
};

// =====================================================================
// Search in offer descriptions (Allegro dropped this from its own search)
// =====================================================================
const DESC_LIMIT = 150;
const _descCache = new Map(); // offer → normalized text
const normText = s =>
  String(s || "").toLowerCase().replace(/ł/g, "l").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ");
const extractDescription = html => {
  const doc = new DOMParser().parseFromString(html, "text/html");
  doc.querySelectorAll("script, style, noscript, template, svg").forEach(e => e.remove());
  const selectors = ['[data-box-name*="escription"]', '[data-box-name*="Opis"]', '[itemprop="description"]', "#description", '[data-role="description"]'];
  const text = selectors.flatMap(sel => [...doc.querySelectorAll(sel)]).map(e => e.textContent).join(" ").trim();
  // No recognizable description block — fall back to the whole page body
  return normText(text.length > 40 ? text : (doc.querySelector("main") || doc.body)?.textContent || "");
};
const fetchOfferText = async product => {
  const k = offerKey(product);
  if (_descCache.has(k)) return { text: _descCache.get(k), cached: true };
  const url = offerAbsUrl(product);
  let html;
  if (product.isLokalnie) {
    html = await gmFetch(url);
  } else {
    await politeDelay();
    const res = await fetch(url, { credentials: "include" });
    if (res.status === 403 || res.status === 429) {
      noteTrouble();
      throw Object.assign(new Error("blocked"), { blocked: true });
    }
    if (!res.ok) throw new Error("HTTP " + res.status);
    noteOk();
    html = await res.text();
  }
  const text = extractDescription(html).slice(0, 60000);
  _descCache.set(k, text);
  return { text, cached: false };
};

const openDescSearch = () => {
  if (!_restored?.view) return;
  const targets = _restored.view.slice();
  const n = targets.length;
  const tooMany = n > DESC_LIMIT;
  const minutes = Math.max(1, Math.round((n * 1.2) / 60));
  const run = { cancel: false, running: false };
  const modal = openModal("rzDescModal", `
    <div class="rz-modal-head"><h3>Szukaj w opisach ofert</h3><button type="button" class="rz-x" data-close aria-label="Zamknij">×</button></div>
    <p class="rz-modal-intro">Allegro nie przeszukuje już opisów, więc skrypt otworzy po kolei każdą ofertę z listy i sprawdzi, czy opis zawiera wpisane słowa. Przydaje się np. przy numerach katalogowych części.</p>
    ${tooMany
      ? `<p class="rz-hint">Na liście jest teraz ${n} ${offersWord(n)}. Żeby Allegro nie zablokowało pobierania, opisy można przeszukać najwyżej w ${DESC_LIMIT} ofertach. Najpierw zawęź listę, np. filtrami Allegro albo przyciskami nad listą.</p>`
      : `<p class="rz-muted">Do sprawdzenia: ${n} ${offersWord(n)}, potrwa to około ${minutes} min.</p>`}
    <input type="search" id="rzDescPhrase" class="rz-input" placeholder="np. 6205-2RS, bawełna, 40 cm" ${tooMany ? "disabled" : ""} autocomplete="off">
    <div class="rz-desc-progress" hidden>
      <div class="rz-panel-bar"><div class="rz-panel-fill"></div></div>
      <div class="rz-muted rz-desc-status"></div>
    </div>
    <div class="rz-modal-foot">
      <button type="button" class="rz-link" data-close>Anuluj</button>
      <button type="button" class="rz-primary" id="rzDescGo" disabled>Szukaj</button>
    </div>
  `, () => { run.cancel = true; });
  if (!modal) return;
  const $ = sel => modal.overlay.querySelector(sel);
  const input = $("#rzDescPhrase");
  const go = $("#rzDescGo");
  input.addEventListener("input", () => { go.disabled = tooMany || !input.value.trim(); });
  input.addEventListener("keydown", e => { if (e.key === "Enter" && !go.disabled) go.click(); });
  if (!tooMany) input.focus();

  go.addEventListener("click", async () => {
    if (run.running) {
      run.cancel = true;
      return;
    }
    const phrase = input.value.trim();
    const words = normText(phrase).split(" ").filter(Boolean);
    if (!words.length) return;
    run.running = true;
    input.disabled = true;
    go.textContent = "Przerwij";
    $(".rz-desc-progress").hidden = false;
    const fill = $(".rz-panel-fill"), status = $(".rz-desc-status");
    const matches = new Set();
    let checked = 0, failed = 0, blocked = false;
    for (const p of targets) {
      if (run.cancel) break;
      status.textContent = `Sprawdzono ${checked} z ${targets.length} · pasuje: ${matches.size}`;
      fill.style.width = Math.round((checked / targets.length) * 100) + "%";
      try {
        const { text, cached } = await fetchOfferText(p);
        if (words.every(w => text.includes(w))) matches.add(offerKey(p));
        checked++;
        if (!cached) await sleep(700);
      } catch (e) {
        if (e.blocked) {
          blocked = true;
          break;
        }
        failed++;
        checked++;
      }
    }
    run.running = false;
    _restored.viewState.desc = { phrase, matches };
    modal.close();
    refreshView();
    const partial = checked < targets.length;
    toast(
      `Opis zawiera „${phrase}” w ${matches.size} z ${checked} ${plural(checked, "sprawdzonej oferty", "sprawdzonych ofert", "sprawdzonych ofert")}.` +
        (blocked ? " Allegro zaczęło blokować zapytania, więc przerwano wcześniej." : partial ? " Przerwano przed końcem." : "") +
        (failed ? ` ${failed} ${plural(failed, "oferty", "ofert", "ofert")} nie udało się otworzyć.` : ""),
      { type: blocked || partial ? "warn" : "ok", timeout: 9000 },
    );
  });
};

// =====================================================================
// Restore small searches without clicking
// =====================================================================
const AUTO_DONE_KEY = "allegro_rozlacz_auto";
let _autoHref = null, _autoHrefSince = 0, _autoCheckedHref = null;
const maybeAutoRestore = () => {
  if (!isAutoRestore() || _restoring) return;
  if (_restored && !_restored.suspended) return;
  if (!/^\/(kategoria|listing)/.test(location.pathname)) return;
  const href = location.href;
  // Wait until the URL settles and Allegro has drawn the results for it
  if (_autoHref !== href) {
    _autoHref = href;
    _autoHrefSince = Date.now();
    return;
  }
  if (Date.now() - _autoHrefSince < 1200 || _autoCheckedHref === href || !allegroListUl()) return;
  _autoCheckedHref = href;
  const sig = searchSignature(href);
  let done = [];
  try { done = JSON.parse(sessionStorage.getItem(AUTO_DONE_KEY) || "[]"); } catch (e) {}
  if (done.includes(sig)) return; // restored on its own once already in this tab
  const pages = Math.max(1, parseInt(getDOM().pagination?.innerText, 10) || 1);
  if (pages > autoRestoreMaxPages()) return;
  done.push(sig);
  try { sessionStorage.setItem(AUTO_DONE_KEY, JSON.stringify(done.slice(-50))); } catch (e) {}
  console.log(`[Rozłącz] Auto restore: ${pages} page(s)`);
  restore();
};

// =====================================================================
// Toolbar and card actions
// =====================================================================
const handleToolbar = (key, value) => {
  const vs = _restored?.viewState;
  if (!vs) return;
  switch (key) {
    case "free": setSetting("onlyFreeShipping", !isOnlyFreeShipping()); break;
    case "new": vs.onlyNew = !vs.onlyNew; break;
    case "cheaper": vs.onlyCheaper = !vs.onlyCheaper; break;
    case "group": setSetting("groupBySeller", !isGroupBySeller()); break;
    case "promo": setSetting("promotedMode", value); break;
    case "desc":
      if (vs.desc) vs.desc = null;
      else return openDescSearch();
      break;
    case "hidden": return openHiddenManager();
  }
  refreshView();
};

const zNode = document.createElement("div");
zNode.className = "mpof_5r mpof_vs_s mp4t_8 m3h2_16 mse2_40";
zNode.style.cssText = "display:flex;gap:8px;align-items:center;";
zNode.innerHTML =
  '<button id="settingsButton" type="button" title="Ustawienia rozłączania" aria-label="Ustawienia rozłączania" class="mgn2_14 mp0t_0a m9qz_yp mp7g_oh mse2_40 mqu1_40 mtsp_ib mli8_k4 mp4t_0 m3h2_0 mryx_0 munh_0 msbw_rf mldj_rf mtag_rf mm2b_rf msa3_z4 mqen_m6 meqh_en m0qj_5r msts_n7 mh36_16 mvrt_16 mg9e_0 mj7a_0 mjir_sv m2ha_2 m8qd_vz mjt1_n2 b1kk0 mgmw_u5g mrmn_qo mrhf_u8 m31c_kb m0ux_fp b1g6n mx7m_1 m911_co mefy_co mnyp_co mdwl_co mlkp_6x mqvr_g3 _1405b_ZtYZA" style="display:inline-flex;align-items:center;gap:6px;"><svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg></button>' +
  '<button id="myButton" type="button" title="Pobiera oferty ze wszystkich stron wyników i pokazuje je na jednej liście" class="mgn2_14 mp0t_0a m9qz_yp mp7g_oh mse2_40 mqu1_40 mtsp_ib mli8_k4 mp4t_0 m3h2_0 mryx_0 munh_0 msbw_rf mldj_rf mtag_rf mm2b_rf msa3_z4 mqen_m6 meqh_en m0qj_5r msts_n7 mh36_16 mvrt_16 mg9e_0 mj7a_0 mjir_sv m2ha_2 m8qd_vz mjt1_n2 b1kk0 mgmw_u5g mrmn_qo mrhf_u8 m31c_kb m0ux_fp b1g6n mx7m_1 m911_co mefy_co mnyp_co mdwl_co mlkp_6x mqvr_g3 _1405b_ZtYZA"><span class="mpof_z0_s">Rozłącz te same oferty</span><span class="mpof_5r mpof_z0_s mpof_z0_m" style="display:none;">Rozłącz</span></button>';
// Mobile: show short label. Allegro uses mpof_z0_s (hide on small) / mpof_5r + show on small
(function injectMobileStyle() {
  const style = document.createElement("style");
  style.textContent = "@media(max-width:767px){#myButton .mpof_z0_s{display:none!important}#myButton span:last-child{display:inline!important}}" + `
html.rz-active .opbox-listing ul:not(.rz-list):has(> li article){display:none!important}\nhtml.rz-active [data-role="paginationBottom"]{display:none!important}\n.rz-list{list-style:none}\n.rz-gallery{position:relative;width:180px;height:180px;flex-shrink:0;overflow:hidden}\n.rz-gallery>div,.rz-gallery>div>a{display:flex;width:100%;height:100%;align-items:center;justify-content:center}\n.rz-gallery img{width:100%!important;height:100%!important;max-width:100%!important;max-height:100%!important;object-fit:contain}\n@media(max-width:767px){.rz-gallery{width:128px;height:128px}}
.rz-gallery .rz-nav{position:absolute;top:50%;transform:translateY(-50%);z-index:2;width:30px;height:30px;padding:0;border:none;border-radius:50%;background:rgba(255,255,255,.92);color:#222;box-shadow:0 1px 4px rgba(0,0,0,.3);font-size:20px;line-height:30px;text-align:center;cursor:pointer;opacity:0;transition:opacity .15s}
.rz-gallery:hover .rz-nav{opacity:1}
.rz-gallery .rz-prev{left:4px}.rz-gallery .rz-next{right:4px}
.rz-gallery .rz-dots{position:absolute;left:0;right:0;bottom:4px;display:flex;justify-content:center;gap:4px;pointer-events:none;opacity:0;transition:opacity .15s}
.rz-gallery:hover .rz-dots{opacity:1}
.rz-gallery .rz-dots span{width:6px;height:6px;border-radius:50%;background:rgba(0,0,0,.25);box-shadow:0 0 0 1px rgba(255,255,255,.7)}
.rz-gallery .rz-dots span.on{background:#ff5a00}
.rz-gallery .rz-counter{left:auto;right:6px;padding:1px 6px;border-radius:8px;background:rgba(0,0,0,.6);color:#fff;font-size:11px}
#rzPreview{position:fixed;z-index:99998;display:none;padding:8px;border-radius:10px;background:#fff;box-shadow:0 8px 32px rgba(0,0,0,.35);pointer-events:none}
#rzPreview img{display:block;max-width:min(400px,40vw);max-height:min(400px,70vh);object-fit:contain}
#rzPreview .rz-preview-count{padding-top:6px;color:#666;font:12px Open Sans,sans-serif;text-align:center}
#rzPreview .rz-preview-count:empty{display:none}
.rz-fav .rz-heart-on{display:none;margin:auto}
.rz-fav.rz-on picture{display:none}
.rz-fav.rz-on .rz-heart-on{display:block}
.rz-busy{opacity:.5;cursor:progress!important}
.rz-action-frame{position:fixed;left:-20000px;top:0;width:1280px;height:900px;border:0;opacity:0;pointer-events:none}
#rzToasts{position:fixed;right:16px;bottom:16px;z-index:999998;display:flex;flex-direction:column;gap:8px;max-width:calc(100vw - 32px)}
.rz-toast{--rz-bg:#fff;--rz-fg:#222;--rz-border:#e2e2e2;box-sizing:border-box;max-width:380px;padding:12px 14px;border:1px solid var(--rz-border);border-left:4px solid #1a8a4a;border-radius:10px;background:var(--rz-bg);color:var(--rz-fg);font:14px/1.45 "Open Sans",system-ui,-apple-system,"Segoe UI",sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.18);animation:rz-toast-in .2s ease-out}
@media (prefers-color-scheme:dark){.rz-toast{--rz-bg:#1f1f1f;--rz-fg:#f1f1f1;--rz-border:#353535}}
@keyframes rz-toast-in{from{opacity:0;transform:translateY(8px)}}
.rz-toast-info{border-left-color:#ff5a00}.rz-toast-warn{border-left-color:#f5a623}.rz-toast-error{border-left-color:#d93025}
.rz-toast a{color:#ff5a00;font-weight:600;white-space:nowrap}
.rz-panel,.rz-modal{--rz-bg:#fff;--rz-fg:#222;--rz-muted:#656565;--rz-border:#e2e2e2;--rz-soft:#f3f3f3;--rz-accent:#ff5a00;--rz-accent-soft:rgba(255,90,0,.12);--rz-ok:#1a8a4a;--rz-ok-soft:rgba(26,138,74,.12);--rz-err:#d93025;--rz-err-soft:rgba(217,48,37,.12);font-family:"Open Sans",system-ui,-apple-system,"Segoe UI",sans-serif;color:var(--rz-fg)}
@media (prefers-color-scheme:dark){.rz-panel,.rz-modal{--rz-bg:#1f1f1f;--rz-fg:#f1f1f1;--rz-muted:#a9a9a9;--rz-border:#353535;--rz-soft:#2b2b2b;--rz-ok:#4cc27c;--rz-ok-soft:rgba(76,194,124,.15);--rz-err:#ff6b5e;--rz-err-soft:rgba(255,107,94,.15)}}
.rz-panel{box-sizing:border-box;margin:12px 0;padding:16px 18px;border:1px solid var(--rz-border);border-radius:12px;background:var(--rz-bg);box-shadow:0 2px 10px rgba(0,0,0,.06);font-size:14px;line-height:1.4}
.rz-panel-row{display:flex;align-items:center;gap:14px}
.rz-panel-icon{display:flex;flex-shrink:0;align-items:center;justify-content:center;width:38px;height:38px;border-radius:50%;background:var(--rz-accent-soft);color:var(--rz-accent);font-size:18px;font-weight:700}
.rz-panel[data-status=done] .rz-panel-icon{background:var(--rz-ok-soft);color:var(--rz-ok)}
.rz-panel[data-status=error] .rz-panel-icon{background:var(--rz-err-soft);color:var(--rz-err)}
.rz-panel[data-status=cancelled] .rz-panel-icon{font-size:12px}
.rz-spinner{width:18px;height:18px;box-sizing:border-box;border:2.5px solid var(--rz-accent-soft);border-top-color:var(--rz-accent);border-radius:50%;animation:rz-spin .8s linear infinite}
@keyframes rz-spin{to{transform:rotate(360deg)}}
.rz-panel-main{flex:1;min-width:0}
.rz-panel-title{font-size:15px;font-weight:700}
.rz-panel-sub{margin-top:2px;overflow:hidden;color:var(--rz-muted);font-size:13px;white-space:nowrap;text-overflow:ellipsis}
.rz-panel[data-waiting] .rz-panel-sub,.rz-panel[data-status=error] .rz-panel-sub{white-space:normal}
.rz-panel[data-waiting] .rz-panel-sub{color:var(--rz-accent);font-weight:600}
.rz-panel-count{flex-shrink:0;text-align:right;line-height:1.15}
.rz-panel-count strong{display:block;color:var(--rz-accent);font-size:20px;font-variant-numeric:tabular-nums}
.rz-panel-count span{color:var(--rz-muted);font-size:12px}
.rz-panel-action,.rz-modal button.rz-primary{flex-shrink:0;padding:8px 16px;border:1px solid var(--rz-border);border-radius:8px;background:transparent;color:var(--rz-fg);font-family:inherit;font-weight:600;font-size:13px;line-height:1.2;cursor:pointer;transition:border-color .15s,color .15s}
.rz-panel-action:hover{border-color:var(--rz-accent);color:var(--rz-accent)}
.rz-panel[data-status=error] .rz-panel-action,.rz-modal button.rz-primary{border-color:var(--rz-accent);background:var(--rz-accent);color:#fff}
.rz-modal button.rz-primary:hover,.rz-panel[data-status=error] .rz-panel-action:hover{filter:brightness(1.08);color:#fff}
.rz-panel-progress{display:flex;align-items:center;gap:10px;margin-top:14px}
.rz-panel-bar{flex:1;height:8px;overflow:hidden;border-radius:4px;background:var(--rz-soft)}
.rz-panel-fill{width:0;height:100%;border-radius:4px;background:linear-gradient(90deg,#ff8a3d,var(--rz-accent));transition:width .4s ease}
.rz-panel-pct{min-width:38px;color:var(--rz-muted);font-size:12px;font-weight:600;text-align:right;font-variant-numeric:tabular-nums}
.rz-panel-steps{display:flex;flex-wrap:wrap;gap:6px;margin:12px 0 0;padding:0;list-style:none}
.rz-panel-steps li{padding:3px 10px;border-radius:999px;background:var(--rz-soft);color:var(--rz-muted);font-size:12px}
.rz-panel-steps li.active{background:var(--rz-accent-soft);color:var(--rz-accent);font-weight:600}
.rz-panel-steps li.done{color:var(--rz-ok)}
.rz-panel-steps li.done::before{content:"✓ "}
.rz-panel:not([data-status=working]) .rz-panel-progress,.rz-panel:not([data-status=working]) .rz-panel-steps,.rz-panel:not([data-status=working]) .rz-panel-count{display:none}
@media(max-width:600px){.rz-panel-count{display:none}.rz-panel-row{flex-wrap:wrap}.rz-panel-main{flex-basis:calc(100% - 52px)}.rz-panel-action{margin-left:52px}}
.rz-modal-overlay{position:fixed;inset:0;z-index:100000;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(0,0,0,.45)}
.rz-modal{box-sizing:border-box;width:min(520px,100%);max-height:calc(100vh - 32px);overflow-y:auto;padding:22px 24px;border-radius:14px;background:var(--rz-bg);box-shadow:0 20px 60px rgba(0,0,0,.35);font-size:14px;line-height:1.45}
.rz-modal-head{display:flex;align-items:center;justify-content:space-between;margin-bottom:6px}
.rz-modal h3{margin:0;font-size:18px;font-weight:700}
.rz-modal h4{margin:0 0 8px;color:var(--rz-muted);font-size:12px;font-weight:700;letter-spacing:.04em;text-transform:uppercase}
.rz-modal .rz-x{width:32px;height:32px;padding:0;border:none;border-radius:50%;background:transparent;color:var(--rz-muted);font-size:22px;line-height:1;cursor:pointer}
.rz-modal .rz-x:hover{background:var(--rz-soft);color:var(--rz-fg)}
.rz-modal-intro{margin:0 0 12px;color:var(--rz-muted)}
.rz-section{padding:16px 0;border-bottom:1px solid var(--rz-border)}
.rz-options{display:grid;gap:8px}
.rz-option{display:flex;gap:10px;align-items:flex-start;padding:10px 12px;border:1px solid var(--rz-border);border-radius:10px;cursor:pointer;transition:border-color .15s,background .15s}
.rz-option:hover{border-color:var(--rz-accent)}
.rz-option:has(input:checked){border-color:var(--rz-accent);background:var(--rz-accent-soft)}
.rz-option input{margin:3px 0 0;accent-color:var(--rz-accent)}
.rz-option-body,.rz-row-text{display:flex;flex-direction:column;gap:2px;min-width:0}
.rz-row-title{font-weight:600}
.rz-row-desc{color:var(--rz-muted);font-size:13px}
.rz-badge{display:inline-block;margin-left:4px;padding:1px 7px;border-radius:999px;background:var(--rz-ok-soft);color:var(--rz-ok);font-size:11px;font-weight:700;vertical-align:1px}
.rz-hint{margin:8px 0 0;color:var(--rz-accent);font-size:13px}
.rz-row{display:flex;gap:16px;align-items:center;justify-content:space-between;padding:8px 0;cursor:pointer}
.rz-switch{flex-shrink:0;position:relative;width:42px;height:24px;margin:0;border-radius:12px;background:#b8b8b8;cursor:pointer;-webkit-appearance:none;appearance:none;transition:background .2s}
.rz-switch::before{content:"";position:absolute;top:3px;left:3px;width:18px;height:18px;border-radius:50%;background:#fff;box-shadow:0 1px 3px rgba(0,0,0,.3);transition:left .2s}
.rz-switch:checked{background:var(--rz-accent)}
.rz-switch:checked::before{left:21px}
.rz-switch:focus-visible,.rz-option input:focus-visible{outline:2px solid var(--rz-accent);outline-offset:2px}
.rz-modal button.rz-link{align-self:flex-start;margin-top:4px;padding:0;border:none;background:none;color:var(--rz-accent);font-family:inherit;font-weight:600;font-size:13px;cursor:pointer}
.rz-modal button.rz-link:hover{text-decoration:underline}
.rz-advanced{padding:14px 0 4px;border-bottom:1px solid var(--rz-border)}
.rz-advanced summary{color:var(--rz-muted);font-weight:600;cursor:pointer}
.rz-advanced[open] summary{margin-bottom:6px}
.rz-number{flex-shrink:0;width:80px;padding:6px 8px;border:1px solid var(--rz-border);border-radius:8px;background:var(--rz-soft);color:var(--rz-fg);font-family:inherit;font-size:14px;text-align:center}
.rz-textarea{box-sizing:border-box;width:100%;min-height:200px;padding:10px 12px;border:1px solid var(--rz-border);border-radius:10px;background:var(--rz-soft);color:var(--rz-fg);font-family:inherit;font-size:14px;line-height:1.6;resize:vertical}
.rz-textarea:focus,.rz-number:focus{border-color:var(--rz-accent);outline:none}
.rz-modal-foot{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-top:16px}
.rz-modal .rz-modal-foot button.rz-link{margin-top:0}
.rz-muted{color:var(--rz-muted);font-size:13px}
.rz-captcha-overlay{z-index:999999;background:rgba(0,0,0,.6)}
.rz-modal.rz-captcha{width:min(540px,100%)}
.rz-captcha-head{display:flex;gap:14px;align-items:flex-start;margin-bottom:12px}
.rz-captcha-head .rz-panel-icon{font-size:18px}
.rz-captcha-head h3{margin:6px 0 6px}
.rz-captcha-head .rz-modal-intro{margin:0}
.rz-status{display:flex;align-items:center;gap:8px;margin:0 0 10px;color:var(--rz-muted);font-size:13px;font-weight:600}
.rz-status[data-kind=ok]{color:var(--rz-ok)}
.rz-spinner.rz-small{width:14px;height:14px;border-width:2px}
.rz-spinner[hidden]{display:none}
.rz-captcha-frame{display:block;box-sizing:border-box;width:100%;height:min(460px,52vh);border:1px solid var(--rz-border);border-radius:10px;background:#fff;transition:opacity .2s}
.rz-captcha-frame.rz-dim{opacity:.35}
.rz-help{margin-top:12px;padding:10px 12px;border-radius:10px;background:var(--rz-soft);color:var(--rz-muted);font-size:13px}
.rz-help b{color:var(--rz-fg)}
.rz-foot-group{display:flex;flex-wrap:wrap;align-items:center;gap:14px}
.rz-modal button.rz-secondary{padding:8px 14px;border:1px solid var(--rz-border);border-radius:8px;background:transparent;color:var(--rz-fg);font-family:inherit;font-size:13px;font-weight:600;cursor:pointer;transition:border-color .15s,color .15s}
.rz-modal button.rz-secondary:hover:not(:disabled){border-color:var(--rz-accent);color:var(--rz-accent)}
.rz-modal button:disabled{opacity:.5;cursor:progress}
.rz-toolbar,.rz-list,.rz-menu,.rz-compare-bar{--rz-bg:#fff;--rz-fg:#222;--rz-muted:#656565;--rz-border:#e2e2e2;--rz-soft:#f3f3f3;--rz-accent:#ff5a00;--rz-accent-soft:rgba(255,90,0,.12);--rz-ok:#1a8a4a;--rz-ok-soft:rgba(26,138,74,.12);--rz-err:#d93025;--rz-err-soft:rgba(217,48,37,.12);--rz-info:#1a66c9;--rz-info-soft:rgba(26,102,201,.12)}
@media (prefers-color-scheme:dark){.rz-toolbar,.rz-list,.rz-menu,.rz-compare-bar{--rz-bg:#1f1f1f;--rz-fg:#f1f1f1;--rz-muted:#a9a9a9;--rz-border:#353535;--rz-soft:#2b2b2b;--rz-ok:#4cc27c;--rz-ok-soft:rgba(76,194,124,.15);--rz-err:#ff6b5e;--rz-err-soft:rgba(255,107,94,.15);--rz-info:#6aa8ff;--rz-info-soft:rgba(106,168,255,.15)}}
.rz-toolbar{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px 16px;box-sizing:border-box;margin:0 0 12px;padding:10px 14px;border:1px solid var(--rz-border);border-radius:12px;background:var(--rz-bg);color:var(--rz-fg);font:14px/1.4 "Open Sans",system-ui,-apple-system,"Segoe UI",sans-serif}
.rz-tb-count{display:flex;align-items:center;gap:8px;color:var(--rz-muted)}
.rz-tb-count strong{color:var(--rz-fg)}
.rz-tb-chips{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
.rz-chip{display:inline-flex;align-items:center;gap:6px;padding:6px 12px;border:1px solid var(--rz-border);border-radius:999px;background:var(--rz-bg);color:var(--rz-fg);font-family:inherit;font-size:13px;font-weight:600;line-height:1.2;cursor:pointer;transition:border-color .15s,background .15s,color .15s}
.rz-chip:hover{border-color:var(--rz-accent);color:var(--rz-accent)}
.rz-chip.on{border-color:var(--rz-accent);background:var(--rz-accent-soft);color:var(--rz-accent)}
.rz-chip-count{padding:0 6px;border-radius:999px;background:var(--rz-soft);color:var(--rz-muted);font-size:11px}
.rz-chip.on .rz-chip-count{background:var(--rz-accent);color:#fff}
.rz-tb-select{display:inline-flex;align-items:center;gap:6px;color:var(--rz-muted);font-size:13px;font-weight:600}
.rz-tb-select select,.rz-modal .rz-select{padding:5px 8px;border:1px solid var(--rz-border);border-radius:8px;background:var(--rz-bg);color:var(--rz-fg);font-family:inherit;font-size:13px}
.rz-card{position:relative}
.rz-card-menu-btn{position:absolute;top:8px;right:8px;z-index:3;width:32px;height:32px;padding:0;border:1px solid transparent;border-radius:50%;background:transparent;color:var(--rz-muted);font-size:20px;line-height:1;cursor:pointer;opacity:.55;transition:opacity .15s,background .15s}
.rz-card:hover .rz-card-menu-btn,.rz-card-menu-btn:focus-visible{opacity:1}
.rz-card-menu-btn:hover{background:var(--rz-soft);color:var(--rz-fg)}
.rz-tags{display:flex;flex-wrap:wrap;gap:6px;margin:4px 0 6px}
.rz-tag{display:inline-block;padding:2px 8px;border-radius:6px;font:700 11px/1.5 "Open Sans",system-ui,sans-serif}
.rz-tag-new{background:var(--rz-accent-soft);color:var(--rz-accent)}
.rz-tag-down{background:var(--rz-ok-soft);color:var(--rz-ok)}
.rz-tag-up{background:var(--rz-err-soft);color:var(--rz-err)}
.rz-tag-promo{background:var(--rz-soft);color:var(--rz-muted)}
.rz-tag-desc{background:var(--rz-info-soft);color:var(--rz-info)}
.rz-delivery{margin:4px 0 2px;color:var(--rz-muted);font-size:13px}
.rz-delivery strong{color:var(--rz-fg);font-size:14px}
.rz-delivery.rz-free{color:var(--rz-ok);font-weight:700}
.rz-compare{display:inline-flex;align-items:center;gap:6px;margin-top:8px;padding:4px 2px;border:none;background:none;color:var(--rz-muted);font:600 13px "Open Sans",system-ui,sans-serif;cursor:pointer}
.rz-compare:hover{color:var(--rz-accent)}
.rz-box{position:relative;display:inline-block;box-sizing:border-box;width:16px;height:16px;border:2px solid currentColor;border-radius:4px}
.rz-compare.rz-on{color:var(--rz-accent)}
.rz-compare.rz-on .rz-box{border-color:var(--rz-accent);background:var(--rz-accent)}
.rz-compare.rz-on .rz-box::after{content:"";position:absolute;left:3px;top:0;width:4px;height:8px;border:solid #fff;border-width:0 2px 2px 0;transform:rotate(45deg)}
.rz-empty{padding:32px;color:var(--rz-muted);text-align:center;list-style:none}
.rz-seller-head{display:flex;align-items:center;justify-content:space-between;gap:12px;margin:18px 0 8px;padding:10px 14px;border-left:4px solid var(--rz-accent);border-radius:8px;background:var(--rz-soft);font-family:"Open Sans",system-ui,sans-serif;list-style:none}
.rz-seller-head:first-child{margin-top:0}
.rz-seller-info{display:flex;flex-direction:column;min-width:0}
.rz-seller-name{color:var(--rz-fg);font-size:15px;font-weight:700}
.rz-seller-meta{color:var(--rz-muted);font-size:13px}
.rz-link-btn{flex-shrink:0;padding:0;border:none;background:none;color:var(--rz-accent);font:600 13px "Open Sans",system-ui,sans-serif;cursor:pointer}
.rz-link-btn:hover{text-decoration:underline}
.rz-menu{position:fixed;z-index:100001;display:flex;flex-direction:column;min-width:220px;max-width:320px;padding:6px;border:1px solid var(--rz-border);border-radius:10px;background:var(--rz-bg);box-shadow:0 10px 30px rgba(0,0,0,.2);font:14px/1.35 "Open Sans",system-ui,sans-serif}
.rz-menu button,.rz-menu a{display:block;padding:9px 12px;border:none;border-radius:6px;background:none;color:var(--rz-fg);font:inherit;text-align:left;text-decoration:none;cursor:pointer}
.rz-menu button:hover,.rz-menu a:hover,.rz-menu button:focus-visible{background:var(--rz-soft);outline:none}
.rz-compare-bar{position:fixed;left:50%;bottom:16px;z-index:99997;display:flex;align-items:center;gap:16px;padding:10px 12px 10px 18px;border:1px solid var(--rz-border);border-radius:999px;background:var(--rz-bg);color:var(--rz-fg);box-shadow:0 10px 30px rgba(0,0,0,.2);font:14px/1.4 "Open Sans",system-ui,sans-serif;transform:translateX(-50%)}
.rz-primary-btn{padding:8px 18px;border:none;border-radius:999px;background:var(--rz-accent);color:#fff;font:700 13px "Open Sans",system-ui,sans-serif;cursor:pointer}
.rz-primary-btn:disabled{opacity:.45;cursor:not-allowed}
body:has(#rzCompareBar) #rzToasts{bottom:76px}
.rz-modal.rz-wide{width:min(1040px,100%)}
.rz-compare-scroll{overflow-x:auto}
.rz-compare-table{width:100%;border-collapse:collapse;font-size:13px}
.rz-compare-table th,.rz-compare-table td{padding:9px 10px;border-bottom:1px solid var(--rz-border);text-align:left;vertical-align:top}
.rz-compare-table thead th{min-width:170px;font-weight:400}
.rz-compare-table tbody th{width:150px;color:var(--rz-muted);font-weight:600}
.rz-cmp-offer{display:flex;flex-direction:column;gap:6px;color:var(--rz-fg);font-weight:600;text-decoration:none}
.rz-cmp-offer:hover span{color:var(--rz-accent)}
.rz-cmp-offer img{width:100%;max-width:150px;height:110px;border-radius:8px;background:#fff;object-fit:contain}
.rz-compare-table .rz-link-btn{margin-top:6px}
.rz-compare-table td.rz-best{color:var(--rz-ok);font-weight:700}
.rz-input{box-sizing:border-box;width:100%;padding:10px 12px;border:1px solid var(--rz-border);border-radius:10px;background:var(--rz-soft);color:var(--rz-fg);font-family:inherit;font-size:15px}
.rz-input:focus{border-color:var(--rz-accent);outline:none}
.rz-desc-progress{margin-top:14px}
.rz-desc-status{margin-top:6px}
.rz-row-static{cursor:default}
.rz-row-static .rz-secondary{flex-shrink:0}
.rz-toast-btn{margin-left:4px;padding:0;border:none;background:none;color:#ff5a00;font:700 14px "Open Sans",system-ui,sans-serif;text-decoration:underline;cursor:pointer}
.rz-panel-close{flex-shrink:0;width:32px;height:32px;padding:0;border:none;border-radius:50%;background:transparent;color:var(--rz-muted);font-size:22px;line-height:1;cursor:pointer}
.rz-panel-close:hover{background:var(--rz-soft);color:var(--rz-fg)}
.rz-panel[data-status=working] .rz-panel-close{display:none}
@media (hover:none){.rz-gallery .rz-nav{opacity:.85}.rz-card-menu-btn{opacity:1}}
@media (max-width:767px){
.rz-toolbar{flex-direction:column;flex-wrap:nowrap;align-items:stretch;padding:10px}
.rz-tb-chips{flex-wrap:nowrap;min-width:0;overflow-x:auto;padding-bottom:4px;scrollbar-width:none}
.rz-chip,.rz-tb-select{flex-shrink:0}
.rz-chip{padding:8px 12px}
.rz-card-menu-btn{width:40px;height:40px}
.rz-compare{padding:8px 2px}
.rz-seller-head{flex-direction:column;align-items:flex-start}
.rz-compare-bar{left:8px;right:8px;bottom:8px;justify-content:space-between;border-radius:14px;transform:none}
.rz-modal-overlay{align-items:flex-end;padding:0}
.rz-modal{width:100%;max-height:92vh;padding:18px 16px;border-radius:16px 16px 0 0}
#rzToasts{left:8px;right:8px;bottom:8px}
.rz-toast{max-width:none}
}`;
  (document.head || document.documentElement).appendChild(style);
})();

function runWhenReady(readySelector, callback) {
  var numAttempts = 0;
  var tryNow = function () {
    var elem = document.querySelector(readySelector);
    if (elem) {
      callback(elem);
    } else {
      numAttempts++;
      if (numAttempts >= 34) {
        console.warn(
          "Giving up after 34 attempts. Could not find: " + readySelector,
        );
      } else {
        setTimeout(tryNow, 250 * Math.pow(1.1, numAttempts));
      }
    }
  };
  tryNow();
}

// Listeners are bound once on zNode itself, so re-attaching it never duplicates them
zNode.querySelector("#myButton").addEventListener("click", restore, false);
zNode.querySelector("#settingsButton").addEventListener("click", openSettingsPopup, false);

const attachButtons = () => {
  const host = document.querySelector('[data-role="aboveItems"]');
  if (host && !host.contains(zNode)) {
    host.appendChild(zNode);
    // Fresh listing render → the button must be clickable again
    if (!_restoring) zNode.querySelector("#myButton").style.display = "";
  }
};

runWhenReady('[data-role="aboveItems"]', () => {
  attachButtons();
  // Deferred: this callback can run synchronously, before genListing (bottom of file) exists
  setTimeout(tryRestoreFromCache, 0);
  // Allegro re-renders the listing client-side (filters, sorting) and drops our buttons
  let pending = false;
  new MutationObserver(() => {
    if (pending) return;
    pending = true;
    requestAnimationFrame(() => {
      pending = false;
      attachButtons();
      progress.attach();
      checkRestoredView();
    });
  }).observe(document.body, { childList: true, subtree: true });
});

const genListing = (listingData, idx) => {
  if (!listingData || !listingData.seller || !listingData.url) return "";
  const {
    url,
    name,
    mainImg,
    seller,
    isSmart,
    isLokalnie,
    parameters,
    productState,
    whenDelivery,
    whenDeliveryColor,
    priceShipping,
    popularityLabel,
    isBidding,
    price,
    isBiddingBuyNow,
    biddingBuyNowPrice,
    biddingTimeLeft,
    endingTime,
    offerType,
  } = listingData;
  const {
    isCompany,
    isSuperSeller,
    login,
    positiveFeedbackPercent,
    positiveFeedbackCount,
  } = seller;
  // Pre-escape all user-controlled strings for safe innerHTML insertion
  const eName = escapeHTML(name);
  const eUrl = escapeHTML(url);
  const eMainImg = escapeHTML(mainImg);
  const eLogin = escapeHTML(login);
  const eOfferType = offerType ? escapeHTML(offerType) : "";
  const eWhenDelivery = whenDelivery ? escapeHTML(whenDelivery) : "";
  const ePopularityLabel = popularityLabel ? escapeHTML(popularityLabel) : "";
  // price can be a number or a string; normalize to "123.45"
  const priceNum = parseFloat(price);
  const [priceInt, priceFrac] = (Number.isFinite(priceNum) ? priceNum.toFixed(2) : "0.00").split(".");
  // Thousands separator like Allegro does ("1 299,99")
  const ePriceSplit0 = escapeHTML(priceInt.replace(/\B(?=(\d{3})+(?!\d))/g, " "));
  const ePriceSplit1 = escapeHTML(priceFrac);
  const ePriceLabel = escapeHTML(priceInt + "," + priceFrac);
  const eFeedbackPercent = positiveFeedbackPercent != null ? escapeHTML(positiveFeedbackPercent) : "";
  // Only allow a plain color value inside the style attribute
  const safeDeliveryColor = /^(#[0-9a-f]{3,8}|[a-z]+|rgba?\([\d\s.,%]+\))$/i.test(whenDeliveryColor || "")
    ? whenDeliveryColor
    : "var(--m-color-text-secondary, #656565)";
  // Photo gallery: arrows + dots (or a counter for many photos), hover preview is handled globally
  const images = imagesOf(listingData);
  const eThumb = escapeHTML(imgSize(images[0] || mainImg, "s360"));
  const galleryNavHTML = images.length > 1
    ? '<button type="button" class="rz-nav rz-prev" data-rz-action="img-prev" aria-label="Poprzednie zdjęcie">‹</button>' +
      '<button type="button" class="rz-nav rz-next" data-rz-action="img-next" aria-label="Następne zdjęcie">›</button>' +
      (images.length <= 10
        ? '<div class="rz-dots">' + images.map((_, i) => (i ? "<span></span>" : '<span class="on"></span>')).join("") + "</div>"
        : '<div class="rz-dots rz-counter">1/' + images.length + "</div>")
    : "";
  const isFav = !isLokalnie && favSet().has(favKey(listingData));
  const inCompare = _compare.has(offerKey(listingData));
  // Small labels under the title
  const tags = [];
  if (listingData.isNew) tags.push('<span class="rz-tag rz-tag-new">Nowa</span>');
  if (listingData.priceDelta < 0) tags.push(`<span class="rz-tag rz-tag-down">Taniej o ${fmtPrice(-listingData.priceDelta)}</span>`);
  else if (listingData.priceDelta > 0) tags.push(`<span class="rz-tag rz-tag-up">Drożej o ${fmtPrice(listingData.priceDelta)}</span>`);
  if (listingData.isPromoted) tags.push('<span class="rz-tag rz-tag-promo" title="Sprzedawca zapłacił za wyróżnienie tej oferty">Promowana</span>');
  if (_restored?.viewState?.desc?.matches.has(offerKey(listingData))) tags.push('<span class="rz-tag rz-tag-desc">Pasuje w opisie</span>');
  const tagsHTML = tags.length ? `<div class="rz-tags">${tags.join("")}</div>` : "";
  // Price with delivery stands out: it's what the buyer really pays
  const priceN = parseAmount(price), shipN = parseAmount(priceShipping);
  const deliveryHTML = listingData.freeShipping
    ? '<p class="rz-delivery rz-free">Darmowa dostawa</p>'
    : shipN && shipN - (priceN || 0) >= 0.01
      ? `<p class="rz-delivery"><strong>${fmtPrice(shipN)}</strong> z dostawą</p>`
      : "";
  const timeLeftHTML = biddingTimeLeft != null
    ? '<p class="mg9e_0 mvrt_0 mj7a_0 mh36_0 mpof_uk mgn2_12 mp4t_0 m3h2_0 mryx_0 munh_0 _1e32a_LO84T">' + daysLabel(biddingTimeLeft) + '</p>'
    : '';
  return `<li data-rz-item="${idx}" class="mb54_5r mg9e_0 mvrt_0 mj7a_0 mh36_0 mp4t_0 m3h2_0 mryx_0 munh_0 mh85_56 mr3m_0 mli2_0 m7er_k4"><article class="rz-card mx7m_1 mnyp_co mlkp_ag mjyo_6x mse2_k4 _1e32a_kdIMd">
  <button type="button" class="rz-card-menu-btn" data-rz-action="menu" aria-label="Więcej opcji: ukryj ofertę, porównaj" title="Więcej opcji">⋯</button>
  <div
    class="mpof_ki mp7g_oh mh36_16 mh36_24_l mvrt_16 mvrt_24_l mg9e_8 mj7a_8 m7er_k4 mjyo_6x mgmw_3z m0ux_vh mp5q_jr m31c_kb _1e32a_R3NBG"
  >
    <div class="mpof_ki myre_zn m389_6m">
      <div class="mpof_ki myre_zn m389_6m mse2_56 _1e32a_aUcl-">
        <div class="mpof_ki mp7g_oh rz-gallery">
          <div aria-hidden="true">
            <a
              href="${eUrl}"
              rel="nofollow"
              tabindex="-1"
              class="msts_9u mg9e_0 mvrt_0 mj7a_0 mh36_0 mpof_ki m389_6m mx4z_6m m7f5_6m _1e32a_JQ-zn _1e32a_pBYpQ"
              ><img
                alt="${eName}"
                loading="lazy"
                src="${eThumb || eMainImg}"
            /></a>
          </div>
          ${galleryNavHTML}
        </div>
      </div>
    </div>
    <div class="mh36_8 mjyo_6x _1e32a_2Cd7P" style="width: 100%;">
      <div class="_1e32a_qDdj-">
        ${
          isLokalnie
            ? '<div class="mzmg_f9 _1e32a_v6GqI"><div><div class="mzmg_f9"><p class="mgmw_3z mpof_z0 mgn2_12 mp4t_0 mryx_0">Prywatny sprzedawca</p></div></div></div>'
            : isCompany
              ? '<div class="mzmg_f9 _1e32a_v6GqI"><div><div class="mzmg_f9"><p class="mgmw_3z mpof_z0 mgn2_12 mp4t_0 mryx_0">Firma</p></div></div></div>'
              : ""
        }
        <div class="_1e32a_meWPT _1e32a_WrGF-">
        ${
          isLokalnie && offerType
            ? '<div class="mpof_ki mwdn_1 mgn2_12 m389_6m"><p class="mpof_uk mryx_0 mp4t_0">' + eOfferType.toUpperCase() + '</p></div>' +
              (isBidding ? timeLeftHTML : '')
            : isBidding
              ? '<div class="mpof_ki mwdn_1 mgn2_12 m389_6m"><p class="mpof_uk mryx_0 mp4t_0">LICYTACJA</p></div>' + timeLeftHTML
              : ""
        }
          <h2 class="m9qz_yp mqu1_16 mp4t_0 m3h2_0 mryx_0 munh_0">
            <a
              href="${eUrl}"
              class="mgn2_14 mp0t_0a mgmw_wo mli8_k4 mqen_m6 l1o8h mj9z_5r l5s4b mpof_z0 mqu1_16 _1e32a_zIS-q"
              >${eName}</a
            >
          </h2>
          ${tagsHTML}
          ${
            isLokalnie
              ? `<div class="mpof_ki mwdn_1 m389_6m m389_a6_m">
            <p class="mgn2_12 mp4t_0 m3h2_0 mryx_0 munh_0"><span class="mgmw_wo">${eLogin}</span></p>
          </div>`
              : `<div class="mpof_ki mwdn_1 m389_6m m389_a6_m">
            ${
              isSuperSeller
                ? '<p class="mpof_ki m389_6m msa3_z4 mgn2_12 mryx_0 mp4t_0">od <span class="mpof_ki mp7g_oh msa3_ae _1e32a_cwPPZ"><span class="mp7g_oh mpof_ki"><button aria-label="Super Sprzedawca zobacz szczegóły" aria-expanded="false" class="mgn2_12 mp0t_0a mqu1_g3 mli8_k4 mgmw_3z mx7m_0 mp4t_0 m3h2_0 mryx_0 munh_0 mg9e_0 mvrt_0 mj7a_0 mh36_0 mzmg_7i msts_n7"><picture><source media="(prefers-color-scheme: dark)" srcset="https://a.allegroimg.com/original/34e1bf/82d1aebc4a9db9bef96345fd1e99/dark-information-common-super-seller-236577cfa7"><img src="https://a.allegroimg.com/original/34dd95/40d81c26458ca692070c8ed7eae5/information-common-super-seller-236577cfa7" alt="Super Sprzedawcy" class="m7er_56 _1e32a_97Mma mpof_ki _1e32a_Do2eA"></picture></button><span class="mpof_5r mpof_3f_l mpof_3f"><span class="mjyo_6x mp7g_f6 mjb5_w6 msbw_2 mldj_2 mtag_2 mm2b_2 mgmw_wo msts_n6 m7er_k4 ti1554 ti1nw9 mpof_5r ti7yw2"></span></span></span></span> Super Sprzedawcy</p><div class="mh36_4 mvrt_4 mpof_z0">|</div>'
                : '<div class="m3h2_4 mgn2_12">od</div>'
            }
            <div class="m3h2_8">
              <p class="mgn2_12 mp4t_0 m3h2_0 mryx_0 munh_0">
                <span class="mgmw_wo">${eLogin}</span>
              </p>
            </div>
            ${
              eFeedbackPercent
                ? '<div class="m3h2_8"><p class="mgn2_12 mp4t_0 m3h2_0 mryx_0 munh_0">Poleca sprzedającego: <span class="mgmw_wo">' +
                  eFeedbackPercent +
                  "%</span></p></div>"
                : ""
            }
            <p class="mgn2_12 mp4t_0 m3h2_0 mryx_0 munh_0">${escapeHTML(positiveFeedbackCount)} ocen</p>
          </div>`
          }
          <div>
            <dl class="mgn2_12 mp4t_0 m3h2_0 mryx_0 munh_0 mjru_k4 meqh_en msa3_ae m6ax_n4 mqu1_g3 _1e32a_hUR4a _1e32a_LsWHh">
              ${(parameters || []).map(p => `<dt class="mpof_uk mp4t_0 m3h2_0 mryx_0 munh_0 mgmw_3z _1e32a_bkpJC">${escapeHTML(p?.name ?? "")}</dt> <dd class="mpof_uk mp4t_0 m3h2_0 mryx_0 munh_0 mgmw_wo mvrt_8">${escapeHTML([].concat(p?.values ?? []).join(", "))}</dd>`).join("")}
            </dl>
          </div>
          <div class="mj7a_4 mg9e_4 _1e32a_IAwmj">
            <div class="mpof_ki m389_0a mwdn_1 _1e32a_ZDCQ-">
              <div class="msa3_z4 m3h2_8">
                <p aria-label="${ePriceLabel}&nbsp;zł aktualna cena" tabindex="0" class="mp4t_0 m3h2_0 mryx_0 munh_0 mpof_uk">
                  <span
                    class="mli8_k4 msa3_z4 mqu1_1 mp0t_ji m9qz_yo mgmw_qw mgn2_27 mgn2_30_s"
                    >${ePriceSplit0},<span class="mgn2_19 mgn2_21_s m9qz_yq">${ePriceSplit1}</span
                    >&nbsp;<span class="mgn2_19 mgn2_21_s m9qz_yq"
                      >zł</span
                    ></span
                  >
                </p>
              </div>
  ${
    isSmart
      ? '<span class="mpof_92 mp7g_oh"><span class="mp7g_oh"><button aria-label="Allegro Smart! zobacz szczegóły" aria-expanded="false" class="mgn2_12 mp0t_0a mqu1_g3 mli8_k4 mgmw_3z mx7m_0 mp4t_0 m3h2_0 mryx_0 munh_0 mg9e_0 mvrt_0 mj7a_0 mh36_0 mzmg_7i msts_n7"><span class="mgn2_12 mpof_z0 mp4t_0 m3h2_0 mryx_0 munh_0"><span class="mpof_uk mryx_0 mp4t_0 _1e32a_sjD6n"><picture><source media="(prefers-color-scheme: dark)" srcset="https://a.allegroimg.com/original/34611c/c433ab0c4bf9a76e4f1f15b5dd1f/dark-brand-subbrand-smart-2ecf1fa38c.svg"><img src="https://a.allegroimg.com/original/343b4d/ed3f5c04412ab7bd70dd0a34f0cd/brand-subbrand-smart-d8bfa93f10.svg" alt="Smart!" class="mupj_ka mpof_vs _1e32a_joQWU"></picture></span></span></button><span class="mpof_5r mpof_3f_l"><span class="mjyo_6x mp7g_f6 mjb5_w6 msbw_2 mldj_2 mtag_2 mm2b_2 mgmw_wo msts_n6 m7er_k4 ti1554 ti1nw9 mpof_5r ti7yw2"></span></span></span></span>'
      : ""
  }
            </div>
          </div>
          ${
            isBiddingBuyNow
              ? '<p class="mh36_0 mvrt_0 mp4t_0 m3h2_0 mryx_0 munh_0 mgn2_12 mqu1_g3 mpof_z0 mgmw_qw"><span class="msa3_z4 m9qz_yq m3h2_4">' +
                escapeHTML(biddingBuyNowPrice) +
                '&nbsp;zł</span><span class="m9qz_yp">kup teraz</span></p>'
              : ""
          }
          ${deliveryHTML}
          ${
            whenDelivery
              ? `<span class="mgn2_12 mpof_z0 mp4t_0 m3h2_0 mryx_0 munh_0">
            <span class="mpof_uk mryx_0 mp4t_0 _1e32a_sjD6n">
              <span
                style="
                  color: ${safeDeliveryColor};
                  font-weight: bold;
                  text-decoration: none;
                "
                >${eWhenDelivery}</span
              >
            </span>
          </span>`
              : ""
          }
          ${isLokalnie ? '<span class="mqu1_1"><picture><source media="(prefers-color-scheme: dark)" srcset="https://a.allegroimg.com/original/34cfc8/10ec4f874e53943e4874ec35cf46/dark-brand-subbrand-allegro-lokalnie-9ec666e2c7"><img src="https://a.allegroimg.com/original/34a54b/cf0e78534a3db96bc835307f3006/brand-subbrand-allegro-lokalnie-9d019981af" alt="Allegro Lokalnie"></picture></span>' : ""}
        </div>
        <div class="mg9e_4 mj7a_8 mpof_ki myre_zn myre_8v_l m389_a6 m389_6m_l m7f5_0a mp4t_0 mp4t_16_l _1e32a_orZUV">
          ${ePopularityLabel ? '<div class="mpof_vs mgn2_12 mqu1_1 mgmw_3z"><span>' + ePopularityLabel + "</span></div>" : ""}
          <div class="mpof_ki m389_6m mp4t_16 mp4t_0_l">
            ${
              isLokalnie
                ? '<a href="' +
                  eUrl +
                  '" target="_blank" rel="noreferrer" class="mgn2_16 mp0t_0a m9qz_yq mp7g_oh mtsp_ib mli8_k4 mp4t_0 mryx_0 m911_5r mefy_5r mnyp_5r mdwl_5r msbw_rf mldj_rf mtag_rf mm2b_rf mqvr_2 mqen_m6 meqh_en m0qj_5r msts_n7 mh36_16 mvrt_16 mg9e_8 mj7a_8 mjir_sv m2ha_2 m8qd_vz mjt1_n2 m09p_40 b89vd mgmw_u5g mrmn_qo mrhf_u8 m31c_kb m0ux_fp btnch b8x7t munh_0 munh_16_l m3h2_0 m3h2_8_m" style="text-decoration:none;display:inline-flex;align-items:center;justify-content:center;"><span>Zobacz ogłoszenie</span></a>'
                : !isBidding || isBiddingBuyNow
                  ? '<button type="button" data-rz-action="cart" class="mgn2_16 mp0t_0a m9qz_yq mp7g_oh mtsp_ib mli8_k4 mp4t_0 mryx_0 m911_5r mefy_5r mnyp_5r mdwl_5r msbw_rf mldj_rf mtag_rf mm2b_rf mqvr_2 mqen_m6 meqh_en m0qj_5r msts_n7 mh36_16 mvrt_16 mg9e_8 mj7a_8 mjir_sv m2ha_2 m8qd_vz mjt1_n2 m09p_40 b89vd mgmw_u5g mrmn_qo mrhf_u8 m31c_kb m0ux_fp btnch b8x7t munh_0 munh_16_l m3h2_0 m3h2_8_m"><span>dodaj do koszyka</span></button>'
                  : ""
            }${isLokalnie ? "" : `<button
              type="button"
              data-rz-action="fav"
              title="${isFav ? "Usuń z ulubionych" : "Dodaj do ulubionych"}"
              aria-label="Dodaj do ulubionych ${eName}"
              class="rz-fav${isFav ? " rz-on" : ""} m7er_40 mp0t_0a m9qz_yq mp7g_oh mtsp_ib mli8_k4 mp4t_0 m3h2_0 mryx_0 munh_0 m911_5r mefy_5r mnyp_5r mdwl_5r msbw_rf mldj_rf mtag_rf mm2b_rf mqvr_2 mqen_m6 meqh_en m0qj_5r msts_n7 mjir_sv m2ha_2 m8qd_vz mjt1_n2 m09p_40 b89vd mqu1_1 mgn2_13 mg9e_0 mvrt_0 mj7a_0 mh36_0 mse2_40 mgmw_u5g mrmn_qo mrhf_u8 m31c_kb m0ux_fp b2mt3"
            >
              <picture
                ><source
                  media="(prefers-color-scheme: dark)"
                  srcset="
                    https://a.allegroimg.com/original/34da48/7daf74174cbab949125433930aba/dark-action-common-heart-d21a0d364b
                  " />
                <img
                  src="https://a.allegroimg.com/original/342704/5df50ccf415c9dc190264897d100/action-common-heart-322d64f02b"
                  alt=""
                  aria-hidden="true"
                  class="mjyo_6x meqh_en msa3_z4 mhd5_0m i29rk mse2_40 mg9e_4 mvrt_4 mj7a_4 mh36_4 m0s5_ki"
              /></picture>
              <svg class="rz-heart-on" width="24" height="24" viewBox="0 0 24 24" aria-hidden="true"><path fill="#ff5a00" d="M12 21s-7.4-4.5-9.9-9.2C.5 8.5 2.5 4 6.5 4c2.2 0 3.7 1.2 4.5 2.6C11.8 5.2 13.3 4 15.5 4c4 0 6 4.5 4.4 7.8C19.4 16.5 12 21 12 21z"/></svg>
            </button>`}
          </div>
          <button type="button" class="rz-compare${inCompare ? " rz-on" : ""}" data-rz-action="compare" aria-pressed="${inCompare}"><span class="rz-box" aria-hidden="true"></span>Porównaj</button>
        </div>
      </div>
    </div>
  </div>
</article></li>`;
};

// =====================================================================
// Global listeners (registered after everything above is defined)
// =====================================================================
// Capture phase + stopPropagation keeps Allegro's own delegated handlers away from our buttons
document.addEventListener("click", e => {
  const menu = document.getElementById("rzMenu");
  // Card menu items
  const mi = e.target.closest?.("[data-rz-menu]");
  if (mi && menu?.contains(mi)) {
    e.preventDefault();
    e.stopPropagation();
    const product = menu._product;
    closeCardMenu();
    if (mi.dataset.rzMenu === "hide-offer") hideOffer(product);
    else if (mi.dataset.rzMenu === "hide-seller") hideSeller(product.seller?.login);
    else if (mi.dataset.rzMenu === "compare") toggleCompare(product);
    return;
  }
  // Any other click closes an open card menu (a link inside it still works)
  if (menu && !menu.contains(e.target) && !e.target.closest?.('[data-rz-action="menu"]')) closeCardMenu();

  // Toolbar above the list
  const tbBtn = e.target.closest?.("button[data-rz-tb]");
  if (tbBtn) {
    e.preventDefault();
    e.stopPropagation();
    handleToolbar(tbBtn.dataset.rzTb);
    return;
  }

  if (e.target.closest?.("li[data-rz-item] a[href]")) saveScroll();
  const t = e.target.closest?.("[data-rz-action]");
  if (!t) return;
  e.preventDefault();
  e.stopPropagation();
  if (t.dataset.rzAction === "hide-seller-head") {
    hideSeller(t.closest("[data-rz-seller]")?.dataset.rzSeller);
    return;
  }
  const product = productOf(t);
  if (!product) return;
  switch (t.dataset.rzAction) {
    case "img-prev": stepGallery(t.closest(".rz-gallery"), -1); break;
    case "img-next": stepGallery(t.closest(".rz-gallery"), 1); break;
    case "cart": handleCartClick(t, product); break;
    case "fav": handleFavClick(t, product); break;
    case "compare": toggleCompare(product); break;
    case "menu":
      if (document.getElementById("rzMenu")?._product === product) closeCardMenu();
      else openCardMenu(t, product);
      break;
  }
}, true);
document.addEventListener("change", e => {
  const sel = e.target.closest?.("select[data-rz-tb]");
  if (sel) handleToolbar(sel.dataset.rzTb, sel.value);
}, true);

// Hover preview: only with a real mouse; on touch screens it would get in the way
const canHover = window.matchMedia("(hover: hover) and (pointer: fine)");
document.addEventListener("mouseover", e => {
  if (!canHover.matches) return;
  const g = e.target.closest?.(".rz-gallery") || null;
  if (g === (_hover?.gallery || null)) return;
  hidePreview();
  if (g) _hover = { gallery: g, shown: false, timer: setTimeout(() => showPreview(g), 250) };
}, true);
document.documentElement.addEventListener("mouseleave", hidePreview);
window.addEventListener("scroll", () => {
  positionPreview();
  closeCardMenu();
}, { passive: true });
document.addEventListener("keydown", e => {
  if (e.key === "Escape" && document.getElementById("rzMenu")) {
    closeCardMenu();
    return;
  }
  if (!_hover?.shown || e.altKey || e.ctrlKey || e.metaKey) return;
  if (/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName)) return;
  if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
    e.preventDefault();
    stepGallery(_hover.gallery, e.key === "ArrowRight" ? 1 : -1);
  }
}, true);

// Phones: swipe left/right on a photo to browse the gallery
let _touch = null;
document.addEventListener("touchstart", e => {
  const g = e.target.closest?.(".rz-gallery");
  _touch = g && e.touches.length === 1 ? { g, x: e.touches[0].clientX, y: e.touches[0].clientY } : null;
}, { passive: true });
document.addEventListener("touchend", e => {
  if (!_touch) return;
  const t = e.changedTouches[0];
  const dx = t.clientX - _touch.x, dy = t.clientY - _touch.y;
  if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.5) stepGallery(_touch.g, dx < 0 ? 1 : -1);
  _touch = null;
}, { passive: true });

// URL changes from filters don't always touch the DOM right away
setInterval(() => {
  checkRestoredView();
  maybeAutoRestore();
}, 400);
