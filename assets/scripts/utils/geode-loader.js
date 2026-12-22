(function () {
  "use strict";

  const STORAGE_KEY = "geode_web_mods_v1";
  const SETTINGS_KEY = "geode_web_settings_v1";
  const DEFAULT_SETTINGS = { autoLoadScripts: true, confirmJsImports: true };
  const WORKSHOP_API_URL = String(window.GEODE_WORKSHOP_API_URL || "").replace(/\/+$/, "");
  const WORKSHOP_CATALOG_URL = "assets/mods/workshop/catalog.json";
  const WORKSHOP_MODS_PATH = "assets/mods/workshop/mods/";
  const MAX_ZIP_SIZE = 12 * 1024 * 1024;
  const MAX_SOURCE_SIZE = 2 * 1024 * 1024;
  window.platformerMode = !!window.platformerMode;
  const hooks = {};
  const catalog = [
    { id: "preset-fps-counter", name: "FPS Counter", description: "Show the game's frames per second.", author: "Web Dashers Geode", version: "1.0.0", preset: { showFPS: true } },
    { id: "preset-hitbox-viewer", name: "Hitbox Viewer", description: "Display player and object hitboxes while playing.", author: "Web Dashers Geode", version: "1.0.0", preset: { showHitboxes: true } },
    { id: "preset-portal-guides", name: "Portal Guides", description: "Show helpful indicators on portals.", author: "Web Dashers Geode", version: "1.0.0", preset: { enablePortalGuide: true } },
    { id: "preset-particle-saver", name: "Particle Saver", description: "Turn off particle effects for a cleaner view.", author: "Web Dashers Geode", version: "1.0.0", preset: { enableParticles: false } },
    { id: "preset-cps-counter", name: "CPS Counter", description: "Show your clicks per second during a level.", author: "Web Dashers Geode", version: "1.0.0", preset: { showCPS: true } },
    { id: "preset-plataformer", name: "Plataformer", description: "Play with manual left/right movement and jumping.", author: "Web Dashers Geode", version: "1.0.0", preset: { platformerMode: true } }
  ];
  const presetKeys = ["showFPS", "showHitboxes", "enablePortalGuide", "enableParticles", "showCPS", "platformerMode"];
  let presetDefaults = null;
  let settings = Object.assign({}, DEFAULT_SETTINGS);
  let mods = [];
  let workshopCatalogPromise = null;

  function loadStoredMods() {
    try {
      const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
      mods = Array.isArray(stored) ? stored : [];
    } catch (error) {
      console.warn("Geode: could not read saved mods", error);
      mods = [];
    }
  }

  function save() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(mods));
    } catch (error) {
      console.warn("Geode: could not save mods", error);
    }
  }

  function loadSettings() {
    try {
      const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}");
      settings = Object.assign({}, DEFAULT_SETTINGS, saved);
    } catch (error) {
      console.warn("Geode: could not read saved settings", error);
      settings = Object.assign({}, DEFAULT_SETTINGS);
    }
  }

  function saveSettings() {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch (error) {
      console.warn("Geode: could not save settings", error);
    }
  }

  function normalizeMod(mod, fallbackName) {
    const name = String(mod.name || fallbackName || "Unnamed Mod").trim();
    const id = String(mod.id || name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "mod-" + Date.now());
    return {
      id,
      name,
      description: String(mod.description || ""),
      author: String(mod.author || "Unknown"),
      version: String(mod.version || "1.0.0"),
      enabled: mod.enabled !== false,
      source: typeof mod.source === "string" ? mod.source : "",
      fileName: String(mod.fileName || ""),
      preset: mod.preset && typeof mod.preset === "object" ? Object.assign({}, mod.preset) : null
    };
  }

  function register(mod) {
    const normalized = normalizeMod(mod);
    const index = mods.findIndex((item) => item.id === normalized.id);
    if (index >= 0) {
      mods[index] = Object.assign(mods[index], normalized);
    } else {
      mods.push(normalized);
    }
    save();
    window.dispatchEvent(new CustomEvent("geode-mod-changed", { detail: normalized }));
    return normalized;
  }

  async function runSource(mod) {
    if (!mod.source) return;
    try {
      const script = document.createElement("script");
      script.textContent = mod.source;
      script.dataset.geodeMod = mod.id;
      document.head.appendChild(script);
    } catch (error) {
      console.error("Geode: failed to load " + mod.name, error);
    }
  }

  function setEnabled(id, enabled) {
    const mod = mods.find((item) => item.id === id);
    if (!mod) return false;
    mod.enabled = !!enabled;
    save();
    applyPresets();
    window.dispatchEvent(new CustomEvent("geode-mod-changed", { detail: mod }));
    return mod.enabled;
  }

  function applyPresets(captureDefaults) {
    if (!window._gameScene) return;
    if (captureDefaults || !presetDefaults) {
      presetDefaults = {};
      presetKeys.forEach((key) => { presetDefaults[key] = window[key]; });
    }

    const values = Object.assign({}, presetDefaults);
    mods.filter((mod) => mod.enabled && mod.preset).forEach((mod) => {
      Object.keys(mod.preset).forEach((key) => {
        if (presetKeys.includes(key)) values[key] = mod.preset[key];
      });
    });

    presetKeys.forEach((key) => { window[key] = values[key]; });
    if (window.Geode && window.Geode.dispatch) window.Geode.dispatch("presets-applied", values);
  }

  function installPreset(id) {
    const preset = catalog.find((item) => item.id === id);
    if (!preset) throw new Error("Unknown Geode preset: " + id);
    const installed = mods.find((mod) => mod.id === preset.id);
    if (installed) return Object.assign({}, installed);
    const mod = register(Object.assign({}, preset, { enabled: false, source: "", fileName: "" }));
    return mod;
  }

  function setSetting(key, value) {
    if (!Object.prototype.hasOwnProperty.call(DEFAULT_SETTINGS, key)) {
      throw new Error("Unknown Geode setting: " + key);
    }
    settings[key] = !!value;
    saveSettings();
    window.dispatchEvent(new CustomEvent("geode-settings-changed", { detail: getSettings() }));
    return settings[key];
  }

  function getSettings() {
    return Object.assign({}, settings);
  }

  async function getWorkshopCatalog() {
    if (!workshopCatalogPromise) {
      const apiBase = WORKSHOP_API_URL ? new URL(WORKSHOP_API_URL, document.baseURI) : null;
      const catalogUrl = apiBase ? new URL("/catalog", apiBase).href : WORKSHOP_CATALOG_URL;
      workshopCatalogPromise = fetch(catalogUrl, { cache: "no-store" })
        .then((response) => {
          if (!response.ok) throw new Error("Workshop catalog request failed (" + response.status + ").");
          return response.json();
        })
        .then((entries) => {
          if (!Array.isArray(entries)) throw new Error("Workshop catalog has an invalid format.");
          const ids = new Set();
          const allowedPath = apiBase ? "/mods/" : new URL(WORKSHOP_MODS_PATH, document.baseURI).pathname;
          return entries.map((entry) => {
            if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
              throw new Error("Workshop catalog contains an invalid mod entry.");
            }
            const id = String(entry.id || "");
            const url = new URL(String(entry.url || ""), apiBase || document.baseURI);
            if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(id) || ids.has(id)) {
              throw new Error("Workshop catalog contains an invalid or duplicate mod ID.");
            }
            ids.add(id);
            if (url.origin !== (apiBase ? apiBase.origin : location.origin) ||
                url.username || url.password || !url.pathname.startsWith(allowedPath)) {
              throw new Error("Workshop catalog contains a mod URL outside the workshop directory.");
            }
            if (!/\.zip$/i.test(url.pathname)) throw new Error("Workshop packages must be ZIP files.");
            return {
              id,
              name: String(entry.name || "Unnamed Mod"),
              description: String(entry.description || ""),
              author: String(entry.author || "Unknown"),
              version: String(entry.version || "1.0.0"),
              url: url.href
            };
          });
        })
        .catch((error) => {
          workshopCatalogPromise = null;
          throw error;
        });
    }
    return workshopCatalogPromise;
  }

  async function findZipEntry(archive, wantedName) {
    const view = new DataView(archive);
    const bytes = new Uint8Array(archive);
    const minimumOffset = Math.max(0, archive.byteLength - 22 - 65535);
    let endOffset = -1;
    for (let offset = archive.byteLength - 22; offset >= minimumOffset; offset--) {
      if (view.getUint32(offset, true) === 0x06054b50) {
        endOffset = offset;
        break;
      }
    }
    if (endOffset < 0 || view.getUint16(endOffset + 4, true) !== 0 ||
        view.getUint16(endOffset + 6, true) !== 0) {
      throw new Error("This ZIP file is invalid or uses an unsupported format.");
    }
    const entryCount = view.getUint16(endOffset + 10, true);
    const centralSize = view.getUint32(endOffset + 12, true);
    const centralOffset = view.getUint32(endOffset + 16, true);
    if (entryCount > 256 || centralOffset + centralSize > endOffset) {
      throw new Error("This ZIP file contains an unsupported directory.");
    }

    const decoder = new TextDecoder();
    let offset = centralOffset;
    for (let index = 0; index < entryCount; index++) {
      if (offset + 46 > archive.byteLength || view.getUint32(offset, true) !== 0x02014b50) {
        throw new Error("This ZIP file has a damaged directory.");
      }
      const flags = view.getUint16(offset + 8, true);
      const method = view.getUint16(offset + 10, true);
      const compressedSize = view.getUint32(offset + 20, true);
      const uncompressedSize = view.getUint32(offset + 24, true);
      const nameLength = view.getUint16(offset + 28, true);
      const extraLength = view.getUint16(offset + 30, true);
      const commentLength = view.getUint16(offset + 32, true);
      const localOffset = view.getUint32(offset + 42, true);
      const nameStart = offset + 46;
      const name = decoder.decode(bytes.subarray(nameStart, nameStart + nameLength));
      if (name === wantedName) {
        if ((flags & 1) !== 0 || (method !== 0 && method !== 8) ||
            uncompressedSize > MAX_SOURCE_SIZE || localOffset + 30 > archive.byteLength ||
            view.getUint32(localOffset, true) !== 0x04034b50) {
          throw new Error("The mod ZIP uses an unsupported or unsafe entry format.");
        }
        const localNameLength = view.getUint16(localOffset + 26, true);
        const localExtraLength = view.getUint16(localOffset + 28, true);
        const dataOffset = localOffset + 30 + localNameLength + localExtraLength;
        if (dataOffset + compressedSize > archive.byteLength) {
          throw new Error("The mod ZIP contains a truncated file.");
        }
        const compressed = bytes.slice(dataOffset, dataOffset + compressedSize);
        if (method === 0) {
          if (compressed.length !== uncompressedSize) throw new Error("The mod ZIP contains an invalid file size.");
          return compressed;
        }
        if (typeof DecompressionStream === "undefined") {
          throw new Error("This browser cannot unpack compressed ZIP files.");
        }
        let decompressed;
        try {
          decompressed = await new Response(
            new Blob([compressed]).stream().pipeThrough(new DecompressionStream("deflate-raw"))
          ).arrayBuffer();
        } catch (error) {
          throw new Error("Could not unpack the mod ZIP entry.");
        }
        if (decompressed.byteLength !== uncompressedSize || decompressed.byteLength > MAX_SOURCE_SIZE) {
          throw new Error("The mod ZIP contains an invalid or oversized file.");
        }
        return new Uint8Array(decompressed);
      }
      offset = nameStart + nameLength + extraLength + commentLength;
    }
    return null;
  }

  async function importZip(file, expectedId) {
    if (file.size > MAX_ZIP_SIZE) throw new Error("Mod ZIP files must be 12 MB or smaller.");
    const archive = await file.arrayBuffer();
    const decoder = new TextDecoder();
    const manifestBytes = await findZipEntry(archive, "mod.json");
    if (!manifestBytes) throw new Error("The ZIP must contain a root-level mod.json file.");
    let manifest;
    try {
      manifest = JSON.parse(decoder.decode(manifestBytes));
    } catch (error) {
      throw new Error("The mod ZIP contains an invalid mod.json file.");
    }
    if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
      throw new Error("The mod ZIP manifest must be a JSON object.");
    }
    if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(String(manifest.id || ""))) {
      throw new Error("mod.json must include an ID using lowercase letters, numbers, and hyphens.");
    }
    const entryName = String(manifest.entry || "index.js");
    if (!entryName || entryName.startsWith("/") || entryName.split("/").includes("..")) {
      throw new Error("mod.json must point to a safe JavaScript entry file.");
    }
    const sourceBytes = await findZipEntry(archive, entryName);
    if (!sourceBytes) throw new Error("The mod ZIP is missing its JavaScript entry file.");
    const source = decoder.decode(sourceBytes);
    if (expectedId && manifest.id !== expectedId) {
      throw new Error("The mod ZIP ID does not match the workshop catalog.");
    }
    if ((expectedId || settings.confirmJsImports) &&
        !window.confirm("This ZIP contains JavaScript that can run code on this page. Only install mods you trust. Continue?")) {
      return null;
    }
    const mod = normalizeMod(Object.assign({}, manifest, {
      enabled: true,
      source,
      fileName: file.name
    }), file.name);
    register(mod);
    await runSource(mod);
    return mod;
  }

  async function installWorkshopMod(id) {
    const entry = (await getWorkshopCatalog()).find((mod) => mod.id === id);
    if (!entry) throw new Error("This mod is not in the workshop catalog.");
    const response = await fetch(entry.url);
    if (!response.ok) throw new Error("Mod download failed (" + response.status + ").");
    const blob = await response.blob();
    if (blob.size > MAX_ZIP_SIZE) throw new Error("Mod ZIP files must be 12 MB or smaller.");
    return importZip(new File([blob], id + ".zip", { type: "application/zip" }), id);
  }

  async function submitWorkshopMod(file, mod) {
    if (!WORKSHOP_API_URL) {
      throw new Error("Workshop uploads are not configured. Deploy the Workshop Worker and set GEODE_WORKSHOP_API_URL.");
    }
    if (!file || (file.name.split(".").pop() || "").toLowerCase() !== "zip" || !mod) {
      throw new Error("Only imported ZIP mods can be shared through the Workshop.");
    }
    if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(mod.id)) {
      throw new Error("The mod ID must use lowercase letters, numbers, and hyphens to be shared.");
    }
    if (file.size > MAX_ZIP_SIZE) throw new Error("Mod ZIP files must be 12 MB or smaller.");

    const form = new FormData();
    form.append("file", file, file.name);
    form.append("metadata", JSON.stringify({
      id: mod.id,
      name: mod.name,
      description: mod.description,
      author: mod.author,
      version: mod.version
    }));
    const response = await fetch(new URL("/submit", WORKSHOP_API_URL), {
      method: "POST",
      body: form,
      credentials: "omit"
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || "Workshop upload failed (" + response.status + ").");
    if (response.status !== 202 || result.status !== "pending-review" ||
        typeof result.submissionId !== "string") {
      throw new Error("Workshop returned an invalid submission response.");
    }
    return result;
  }

  function reset() {
    mods = [];
    settings = Object.assign({}, DEFAULT_SETTINGS);
    save();
    saveSettings();
    applyPresets();
    window.dispatchEvent(new CustomEvent("geode-mod-changed", { detail: null }));
    window.dispatchEvent(new CustomEvent("geode-settings-changed", { detail: getSettings() }));
  }

  async function importFile(file) {
    if (!file) return null;
    const extension = (file.name.split(".").pop() || "").toLowerCase();
    if (extension === "zip") return importZip(file);
    const text = await file.text();
    let mod;

    if (extension === "json" || extension === "geode" || /^\s*\{/.test(text)) {
      try {
        mod = normalizeMod(JSON.parse(text), file.name);
      } catch (error) {
        throw new Error("This Geode mod file is not valid JSON.");
      }
      mod.fileName = file.name;
      mod.source = typeof mod.source === "string" ? mod.source : "";
    } else {
      mod = normalizeMod({
        name: file.name.replace(/\.[^.]+$/, ""),
        fileName: file.name,
        source: text,
        description: "JavaScript mod imported locally",
        author: "Local"
      }, file.name);
    }

    if (mod.source && settings.confirmJsImports &&
        !window.confirm("JavaScript mods can run code on this page. Only import mods you trust. Continue?")) {
      return null;
    }

    mod.fileName = file.name;
    mod.enabled = true;
    register(mod);
    await runSource(mod);
    return mod;
  }

  function remove(id) {
    const index = mods.findIndex((item) => item.id === id);
    if (index < 0) return false;
    const removed = mods.splice(index, 1)[0];
    save();
    applyPresets();
    window.dispatchEvent(new CustomEvent("geode-mod-changed", { detail: removed }));
    return true;
  }

  function on(name, callback) {
    if (!hooks[name]) hooks[name] = [];
    hooks[name].push(callback);
  }

  function dispatch(name, value) {
    const callbacks = hooks[name] || [];
    callbacks.slice().forEach((callback) => {
      try {
        callback(value);
      } catch (error) {
        console.error("Geode hook error (" + name + ")", error);
      }
    });
  }

  loadStoredMods();
  loadSettings();

  window.Geode = {
    name: "Geode",
    version: "1.0.0",
    register,
    setEnabled,
    installPreset,
    getCatalog: () => catalog.map((mod) => Object.assign({}, mod)),
    getWorkshopCatalog,
    installWorkshopMod,
    submitWorkshopMod,
    isWorkshopUploadConfigured: () => !!WORKSHOP_API_URL,
    applyPresets: () => applyPresets(),
    getSettings,
    setSetting,
    reset,
    importFile,
    remove,
    getMods: () => mods.map((mod) => Object.assign({}, mod)),
    reload: async () => {
      const scripts = document.querySelectorAll("script[data-geode-mod]");
      scripts.forEach((script) => script.remove());
      await Promise.all(mods.filter((mod) => mod.enabled).map(runSource));
    },
    on,
    dispatch
  };

  Promise.resolve().then(async () => {
    if (settings.autoLoadScripts) {
      await Promise.all(mods.filter((mod) => mod.enabled && mod.source).map(runSource));
    }
  });
})();
