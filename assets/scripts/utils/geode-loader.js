(function () {
  "use strict";

  const STORAGE_KEY = "geode_web_mods_v1";
  const SETTINGS_KEY = "geode_web_settings_v1";
  const DEFAULT_SETTINGS = { autoLoadScripts: true, confirmJsImports: true };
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
