(function () {
  "use strict";

  const STORAGE_KEY = "geode_web_mods_v1";
  const hooks = {};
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
      fileName: String(mod.fileName || "")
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
    window.dispatchEvent(new CustomEvent("geode-mod-changed", { detail: mod }));
    return mod.enabled;
  }

  async function importFile(file) {
    if (!file) return null;
    const text = await file.text();
    const extension = (file.name.split(".").pop() || "").toLowerCase();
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

  window.Geode = {
    name: "Geode",
    version: "1.0.0",
    register,
    setEnabled,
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
    await Promise.all(mods.filter((mod) => mod.enabled).map(runSource));
  });
})();
