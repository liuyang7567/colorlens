(() => {
  "use strict";
  const root = document.documentElement;
  const media = matchMedia("(prefers-color-scheme: dark)");
  const compactWidth = matchMedia("(max-width: 1199px)");
  const preferencePrefix = "colorlens.workbench.";
  const storage = {
    get(key) { try { return localStorage.getItem(preferencePrefix + key); } catch { return null; } },
    set(key, value) { try { localStorage.setItem(preferencePrefix + key, value); } catch {} }
  };
  const validThemes = new Set(["dark", "light", "system", "auto"]);
  const validNavModes = new Set(["auto", "expanded", "collapsed"]);
  const recentRouteKey = "recent-route";
  const defaultSchedule = {lightAt:"07:00", darkAt:"19:00"};
  const validTime = /^([01]\d|2[0-3]):[0-5]\d$/;
  const isTime = value => typeof value === "string" && validTime.test(value);
  const minutes = time => Number(time.slice(0,2)) * 60 + Number(time.slice(3));
  const listeners = new Set();
  let theme;
  let navMode;
  let schedule;
  let timer;

  function validRoute(value) {
    if (typeof value !== "string") return null;
    const route = value.startsWith("#") ? value.slice(1) : value;
    if (/^(?:notebook|analysis|project-workbench|templates|snapshots|backup|guide|settings)$/.test(route)) return route;
    if (/^(?:entry|analysis|snapshot)\/[0-9a-f]{32}$/.test(route)) return route;
    if (/^(?:samples|equipment)\/[0-9a-f]{32}$/.test(route)) return route;
    if (/^inventory\/(?:lot|purchase)\/[0-9a-f]{32}$/.test(route)) return route;
    return null;
  }

  function rememberRoute() {
    const route = validRoute(location.hash);
    if (route) storage.set(recentRouteKey, route);
  }

  function restoreRecentRoute() {
    const current = validRoute(location.hash);
    const recent = validRoute(storage.get(recentRouteKey));
    if (!recent || (current && current !== "analysis")) return;
    if (current !== recent) window.history.replaceState(null, "", "#" + recent);
  }

  for (const method of ["pushState", "replaceState"]) {
    const original = window.history[method];
    if (typeof original !== "function") continue;
    window.history[method] = function (...args) {
      const result = original.apply(this, args);
      rememberRoute();
      return result;
    };
  }
  window.addEventListener("hashchange", rememberRoute);
  window.addEventListener("popstate", rememberRoute);
  restoreRecentRoute();
  rememberRoute();

  function readPreferences() {
    const storedTheme = storage.get("theme");
    theme = validThemes.has(storedTheme) ? storedTheme : "light";
    const storedNavMode = storage.get("nav-mode");
    navMode = validNavModes.has(storedNavMode) ? storedNavMode : storage.get("nav") === "collapsed" ? "collapsed" : "auto";
    try {
      const stored = JSON.parse(storage.get("theme-schedule"));
      schedule = stored && isTime(stored.lightAt) && isTime(stored.darkAt) && stored.lightAt !== stored.darkAt
        ? {lightAt:stored.lightAt, darkAt:stored.darkAt} : defaultSchedule;
    } catch { schedule = defaultSchedule; }
  }

  function apply() {
    clearTimeout(timer);
    let resolved = theme;
    if (theme === "system") resolved = media.matches ? "dark" : "light";
    if (theme === "auto") {
      const now = new Date();
      const time = now.getHours() * 60 + now.getMinutes();
      const start = minutes(schedule.lightAt);
      const end = minutes(schedule.darkAt);
      const light = start < end ? time >= start && time < end : time >= start || time < end;
      resolved = light ? "light" : "dark";
      // Recheck the local clock at the next minute boundary, including timezone
      // and daylight saving changes, when no system-theme event is fired.
      timer = setTimeout(apply, 60000 - now.getSeconds() * 1000 - now.getMilliseconds());
    }
    if (root.dataset.workbenchTheme !== resolved) root.dataset.workbenchTheme = resolved;
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", resolved === "dark" ? "#121E28" : "#F3F6F8");
    const focusPhoto = root.dataset.workspaceView==='analysis' && !document.getElementById('photo-workspace')?.hidden;
    const nav = navMode === "auto" ? (compactWidth.matches || focusPhoto && innerWidth < 1600 ? "collapsed" : "expanded") : navMode;
    if (root.dataset.workbenchNav !== nav) root.dataset.workbenchNav = nav;
    for (const listener of listeners) listener();
  }
  readPreferences();
  apply();
  media.addEventListener("change", () => { if (theme === "system") apply(); });
  compactWidth.addEventListener("change", () => { if (navMode === "auto") apply(); });
  matchMedia('(min-width:1600px)').addEventListener('change',apply);
  document.addEventListener('DOMContentLoaded',()=>{
    const observer=new MutationObserver(apply);
    observer.observe(root,{attributes:true,attributeFilter:['data-workspace-view']});
    const photo=document.getElementById('photo-workspace');
    if(photo)observer.observe(photo,{attributes:true,attributeFilter:['hidden']});
  });
  document.addEventListener("visibilitychange", () => { if (theme === "auto" && !document.hidden) apply(); });
  window.addEventListener("focus", () => { if (theme === "auto") apply(); });
  window.addEventListener("storage", event => {
    if (event.key !== null && !["theme","theme-schedule","nav-mode"].some(key => event.key === preferencePrefix + key)) return;
    readPreferences();
    apply();
  });
  window.ColorLensWorkbenchPreferences = {
    storage,
    get theme() { return theme; },
    get navMode() { return navMode; },
    get schedule() { return {...schedule}; },
    onChange(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    setTheme(value) {
      if (!validThemes.has(value)) return;
      theme = value;
      storage.set("theme", theme);
      apply();
    },
    setSchedule(lightAt, darkAt) {
      if (!isTime(lightAt) || !isTime(darkAt) || lightAt === darkAt) return false;
      schedule = {lightAt, darkAt};
      storage.set("theme-schedule", JSON.stringify(schedule));
      apply();
      return true;
    },
    setNav(value) {
      if (!validNavModes.has(value)) return;
      navMode = value;
      storage.set("nav-mode", value);
      apply();
    }
  };
})();
