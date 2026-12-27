(() => {
  "use strict";
  const root = document.documentElement;
  const preferences = window.ColorLensWorkbenchPreferences;
  const byId = id => document.getElementById(id);
  const icons = {
    settings: '<path d="M4 6h16M4 12h16M4 18h16"/><path d="M8 4v4m8 2v4m-5 2v4"/>',
    instrument: '<path d="M3 19h18M5 15l4-3 4 2 5-8"/><path d="M5 5v14"/>',
    layout: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/>',
    command: '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="m6.5 9 3 3-3 3m6 0h4"/>',
    focus: '<path d="M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5"/>'
  };
  const navigationIcons = {
    "plate-review":["M3 4h18v16H3zM9 4v16m6-16v16M3 12h18","M5 8h2m4 0h2m4 0h2M5 16h2m4 0h2m4 0h2"],
    subjects:["M8 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 20v-1a6 5 0 0 1 12 0v1","M15 5a4 4 0 0 1 0 7m2 2q5 0 5 6"],
    review:["M4 3h16v18H4zM8 8h8m-8 4h5","m10 16 2 2 5-5"],
    search: ["M17 17l4 4M17.5 10.5a7 7 0 1 1-14 0 7 7 0 0 1 14 0Z", "M7 10a4 4 0 0 1 4-4"],
    notebook: ["M6 4h12a2 2 0 0 1 2 2v14H7a2 2 0 0 1-2-2V5m4-1v16", "M12 8h5m-5 4h5m-5 4h3"],
    "project-workbench": ["M4 5h16v14H4z", "M8 9h8M8 13h5M8 17h3"],
    optics: ["m2.5 10 1.5-3m17.5 3L20 7M2.5 10 4 16h6l2-4 2 4h6l1.5-6z", "m5 13 4-1m6 1 4-1"],
    workbench: ["M8 3H4v4m12-4h4v4M4 17v4h4m12-4v4h-4", "M7 15h2v-4H7zm4 0h2V8h-2zm4 0h2v-6h-2z"],
    instrument: ["M4 5v14h16", "M7 15h2l3-6 3 5 2-3h3"],
    ai: ["M6 4h12a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-6l-5 3v-3H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z", "m12 7 1 3 3 1-3 1-1 3-1-3-3-1 3-1Z"],
    archive: ["M6 6h13a2 2 0 0 1 2 2v10H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2zM4 21h14", "m10 12 2 2 4-4"],
    templates: ["M7 3h9l4 4v13H7zm9 0v5h4M4 7v14", "M10 11h7m-7 3h7m-7 3h4"],
    samples: ["M7 4h10m-9 0v12a4 4 0 0 0 8 0V4", "M12 9v7m-3-5.25 6 3.5m0-3.5-6 3.5"],
    inventory: ["m4 8 8-4 8 4v9l-8 4-8-4zm0 0 8 4 8-4m-8 4v9", "m8 6 8 4v4"],
    equipment: ["M4 7h16v12H4zm0 3h16m-12-6v4m8-4v4", "M8 14h1m3 0h1m3 0h1m-9 2h1m3 0h1"],
    teams: ["M3 19v-1a4 4 0 0 1 8 0v1m4-5h6v6h-6zM10 8a3 3 0 1 1-6 0 3 3 0 0 1 6 0z", "m16 17 1.2 1.2 2.8-2.7"],
    collaboration: ["M4 6h14a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-5l-4 3v-3H6", "M4 10h11m-2-2 2 2-2 2m4 2H6m2-2-2 2 2 2"],
    backup: ["M4 14h16v6H4zm3 3h1m3 0h1", "M12 3v8m-3-3 3 3 3-3"],
    guide: ["M3 6h5c2 0 4 1 4 3v12c0-2-2-3-4-3H3zm18 0h-5c-2 0-4 1-4 3m9-3v12h-5c-2 0-4 1-4 3", "M6 10h3m-3 4h3m6-4h3m-3 4h3"],
    settings: ["M3 6h18M3 12h18M3 18h18", "M8 4v4m8 2v4m-5 2v4"]
  };
  function navigationIcon(id) {
    const [outline, detail] = navigationIcons[id];
    const contour = '<path d="' + outline + '"/>';
    const icon = document.createElement("span");
    icon.className = "workbench-nav-icon";
    icon.dataset.lens = id;
    icon.setAttribute("aria-hidden", "true");
    icon.innerHTML = '<span class="workbench-nav-icon-volume">' +
      '<svg class="workbench-nav-icon-depth" viewBox="0 0 24 24">' + contour + '</svg>' +
      '<svg class="workbench-nav-icon-face" viewBox="0 0 24 24">' + contour +
      '<path class="workbench-nav-icon-detail" pathLength="1" d="' + detail + '"/></svg></span>';
    return icon;
  }
  function button(label, action, icon) {
    const element = document.createElement("button");
    element.type = "button";
    element.className = "button secondary";
    if (icon) element.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true">' + icons[icon] + '</svg>';
    const text = document.createElement("span");
    text.textContent = label;
    element.append(text);
    element.addEventListener("click", action);
    return element;
  }

  const navigation = [
    ["research", "课题与实验", [["notebook", "实验记录"], ["project-workbench", "课题工作台"], ["templates", "实验模板"], ["review", "课题复盘"]]],
    ["measurement", "采集与分析", [["optics", "眼镜采集"], ["workbench", "图像显色分析"], ["instrument", "仪器数据分析"], ["plate-review", "排板与复核"], ["archive", "分析快照"]]],
    ["biology", "个体与样本", [["subjects", "个体与观察"], ["samples", "样本与冻存"]]],
    ["resources", "实验室资源", [["equipment", "设备与预约"], ["inventory", "库存与采购"]]],
    ["system", "系统与帮助", [["backup", "数据与备份"], ["guide", "使用指南"], ["settings", "系统设置"]]]
  ];
  const photo = byId("photo-workspace");
  const sidebar = document.querySelector(".sidebar nav");
  const mobileNav = document.querySelector(".mobile-nav");
  const topbar = document.querySelector(".topbar");
  const result = byId("results-section");
  const viewport = document.querySelector(".image-panel");
  const list = byId("roi-list");
  const inspector = document.querySelector("#photo-workspace .roi-panel");
  let navigationToggle;
  let navigationIndicator;
  let inspectorToggle;
  let resultsToggle;
  let resultsBody;
  let inspectorWidth;
  let selectedName;
  let selectedSwatch;
  let selectedQuality;
  const readings = new Map();

  function updateNavigation() {
    if (!navigationToggle) return;
    const inAnalysis = root.dataset.workspaceView === "analysis";
    const isPhoto = inAnalysis && !photo.hidden;
    const settings = root.dataset.workspaceView === "settings";
    const projectPage = root.dataset.workspaceView === "project-workbench";
    for (const [id, active] of [["workbench", isPhoto], ["instrument", inAnalysis && !isPhoto && !projectPage], ["project-workbench", projectPage && !["review","subjects"].includes(root.dataset.flowTab)], ["review", projectPage && root.dataset.flowTab==="review"], ["subjects", projectPage && root.dataset.flowTab==="subjects"], ["plate-review", root.dataset.workspaceView==="plate-review"], ["settings", settings]]) {
      const item = byId("nav-" + id);
      item.classList.toggle("active", active);
      for (const control of [item, byId("mobile-nav-" + id)]) {
        if (!control) continue;
        if (active) control.setAttribute("aria-current", "page");
        else control.removeAttribute("aria-current");
      }
    }
    const current = sidebar.querySelector('[aria-current="page"]');
    if (current) current.closest("details").open = true;
    positionNavigationIndicator();
    const entry = window.ColorLensNotebook?.getEntry();
    const project = byId("active-workbench-project");
    project.textContent = entry?.data?.project || "本机工作区";
    project.title = entry?.data?.project || "";
    if (inAnalysis) {
      const heading = isPhoto ? "图像显色分析" : "仪器数据分析";
      byId("page-location").textContent = heading;
      document.querySelector("#analysis-view .page-heading h1").firstChild.textContent = heading;
      document.querySelector("#analysis-view .page-heading p").textContent = isPhoto ? "测量样本颜色，比较同图选区或已配准的两张照片。" : "整理 OD 读数，或按所选方法分析 ELISA 和 qPCR。";
    }
  }

  function positionNavigationIndicator() {
    const current = sidebar.querySelector('[aria-current="page"]');
    if (current?.closest("details").open && current.getClientRects().length) {
      const item = current.getBoundingClientRect();
      const nav = sidebar.getBoundingClientRect();
      navigationIndicator.style.setProperty("--nav-current-top", item.top - nav.top + sidebar.scrollTop + (item.height - 22) / 2 + "px");
      navigationIndicator.hidden = false;
    } else {
      navigationIndicator.hidden = true;
    }
  }

  function updateInspector(roi, row) {
    if (!selectedName) return;
    selectedName.textContent = roi ? roi.id + " · " + roi.label : "选择一个测量区域";
    selectedSwatch.hidden = !row?.rgb;
    if (row?.rgb) selectedSwatch.style.backgroundColor = rgbCss(row.rgb);
    const values = {rgb: row?.rgb?.map(x => number(x, 1)).join(" / "), lab: row?.lab?.map(x => number(x)).join(" / "), hsv: row?.hsv?.map(x => number(x, 1)).join(" / "), delta: row?.delta_e == null ? null : number(row.delta_e), pixels: row?.pixels?.toLocaleString(), clipped: row?.clipped == null ? null : number(row.clipped * 100) + "%"};
    for (const [key, value] of readings) value.textContent = values[key] ?? "—";
    selectedQuality.textContent = row ? (row.warnings.join(" · ") || "未触发质量提示，仍需人工复核。") : "分析后显示质量提示。";
    selectedQuality.dataset.quality = row?.status || "pending";

  }

  function setInspector(open) {
    photo.dataset.inspector = open ? "open" : "closed";
    inspector.hidden = !open;
    inspectorToggle.setAttribute("aria-expanded", String(open));
    preferences.storage.set("inspector", open ? "open" : "closed");
  }

  function setWidth(value) {
    const width = Number(value);
    if (!Number.isInteger(width) || width < 280 || width > 360) return;
    photo.style.setProperty("--inspector-width", width + "px");
    inspectorWidth.value = width;
    preferences.storage.set("inspector-width", String(width));
  }

  function setResults(open) {
    resultsBody.hidden = !open;
    resultsToggle.setAttribute("aria-expanded", String(open));
    resultsToggle.firstElementChild.textContent = open ? "收起结果" : "展开结果";
  }

  window.ColorLensResearch = {
    updateInspector,
    updateNavigation,
    revealSection(id) {
      if (id === "results-heading") setResults(true);
      if (id === "regions-heading") setInspector(true);
    }
  };

  function buildNavigationLabel() {
    const label = document.createElement("div");
    label.id = "workbench-nav-label";
    label.setAttribute("aria-hidden", "true");
    label.hidden = true;
    document.body.append(label);
    let active;
    let timer;

    function hide() {
      clearTimeout(timer);
      label.hidden = true;
      active = null;
    }

    function show(item) {
      if (root.dataset.workbenchNav !== "collapsed") return;
      const {top, height} = item.getBoundingClientRect();
      if (!height) return;
      clearTimeout(timer);
      active = item;
      label.textContent = item.getAttribute("aria-label");
      const center = Math.max(16, Math.min(window.innerHeight - 16, top + height / 2));
      label.style.top = center + "px";
      label.hidden = false;
    }

    function leave() {
      if (!active || active.matches(":focus-visible")) return;
      clearTimeout(timer);
      timer = setTimeout(hide, 150);
    }

    for (const item of sidebar.querySelectorAll(".nav-button")) {
      item.addEventListener("mouseenter", () => show(item));
      item.addEventListener("mouseleave", leave);
      item.addEventListener("focus", () => { if (item.matches(":focus-visible")) show(item); });
      item.addEventListener("blur", () => {
        if (active === item && !item.matches(":hover") && !label.matches(":hover")) hide();
      });
    }
    label.addEventListener("mouseenter", () => clearTimeout(timer));
    label.addEventListener("mouseleave", leave);
    sidebar.addEventListener("scroll", hide, {capture: true, passive: true});
    window.addEventListener("resize", hide);
    window.addEventListener("blur", hide);
    document.addEventListener("keydown", event => { if (event.key === "Escape") hide(); });
    preferences.onChange(() => { if (root.dataset.workbenchNav !== "collapsed") hide(); });
  }

  function buildNavigation() {
    const settings = button("系统设置", () => window.ColorLensNotebook.openSettings(), "settings");
    settings.id = "nav-settings";
    const instrument = button("仪器数据分析", () => window.ColorLensNotebook.openAnalysisPath("instrument"), "instrument");
    instrument.id = "nav-instrument";
    sidebar.append(settings, instrument);
    for(const id of ["subjects","review","plate-review"]){
      const item=button("",()=>window.ColorLensFlow.navigate(id));
      item.id="nav-"+id;
      sidebar.append(item);
    }
    byId("nav-workbench").onclick = () => window.ColorLensNotebook.openAnalysisPath("photo");
    navigationIndicator = document.createElement("span");
    navigationIndicator.className = "workbench-nav-indicator";
    navigationIndicator.setAttribute("aria-hidden", "true");
    navigationIndicator.hidden = true;
    sidebar.prepend(navigationIndicator);
    const observer = new ResizeObserver(positionNavigationIndicator);
    const groups = [];
    for (const [key, label, routes] of navigation) {
      const group = document.createElement("details");
      group.className = "workbench-nav-group";
      group.dataset.group=key;
      groups.push([group, key]);
      const summary = document.createElement("summary");
      summary.textContent = label;
      group.append(summary);
      summary.addEventListener("click", event => {
        if(group.open && group.querySelector('[aria-current="page"]')){event.preventDefault();return;}
        if (root.dataset.workbenchNav !== "collapsed") preferences.storage.set("group." + key, group.open ? "closed" : "open");
      });
      group.addEventListener("toggle", positionNavigationIndicator);
      for (const [id, name] of routes) {
        const item = byId("nav-" + id);
        if (!item) continue;
        const text = document.createElement("span");
        text.className = "workbench-nav-text";
        text.textContent = name;
        item.className = "nav-button";
        item.setAttribute("aria-label", name);
        item.replaceChildren(navigationIcon(id), text);
        group.append(item);
      }
      sidebar.append(group);
      observer.observe(group);
    }
    sidebar.querySelectorAll(".nav-group").forEach(group => group.remove());
    buildNavigationLabel();
    const mobilePhoto = mobileNav.querySelector('[data-view="analysis"]');
    mobilePhoto.id = "mobile-nav-workbench";
    const photoLabel = document.createElement("span");
    photoLabel.textContent = "图像分析";
    mobilePhoto.replaceChildren(photoLabel);
    mobilePhoto.onclick = () => byId("nav-workbench").click();
    const mobileMore = mobileNav.querySelector(".mobile-tools-list");
    for (const [id, label] of [["instrument", "仪器数据分析"], ["settings", "系统设置"]]) {
      const item = button(label, () => byId("nav-" + id).click());
      item.id = "mobile-nav-" + id;
      item.className = "";
      mobileMore.append(item);
    }
    const mobileLenses = {analysis:"workbench", snapshots:"archive"};
    for (const item of mobileNav.querySelectorAll("button")) {
      const route = item.dataset.view || item.id.replace("mobile-nav-", "");
      const lens = mobileLenses[route] || route;
      if (!navigationIcons[lens]) continue;
      const originalIcon = item.querySelector(":scope > svg");
      if (originalIcon) originalIcon.replaceWith(navigationIcon(lens));
      else item.prepend(navigationIcon(lens));
      item.classList.remove("button", "secondary");
      item.classList.add("optical-control");
    }
    navigationToggle = button("主导航", () => {
      preferences.setNav(root.dataset.workbenchNav === "collapsed" ? "expanded" : "collapsed");
    }, "layout");
    navigationToggle.id = "workbench-nav-toggle";
    navigationToggle.classList.add("workbench-icon-action");
    sidebar.id = "workbench-navigation";
    navigationToggle.setAttribute("aria-controls", sidebar.id);
    topbar.prepend(navigationToggle);
    const project = document.createElement("span");
    project.id = "active-workbench-project";
    document.querySelector(".breadcrumb").prepend(project);
    document.querySelector(".breadcrumb").childNodes.forEach(node => {if (node.nodeType === Node.TEXT_NODE) node.textContent = "";});
    const navMode = byId("workbench-nav-mode");
    let wasCollapsed;
    function applyNavigationLayout() {
      const collapsed = root.dataset.workbenchNav === "collapsed";
      navMode.value = preferences.navMode;
      if (collapsed === wasCollapsed) return;
      wasCollapsed = collapsed;
      navigationToggle.setAttribute("aria-expanded", String(!collapsed));
      const label = collapsed ? "展开主导航" : "折叠主导航";
      navigationToggle.setAttribute("aria-label", label);
      navigationToggle.title = label;
      for (const [group, key] of groups) {
        group.open = collapsed || Boolean(group.querySelector('[aria-current="page"]')) || preferences.storage.get("group." + key) !== "closed";
      }
      positionNavigationIndicator();
    }
    preferences.onChange(applyNavigationLayout);
    navMode.addEventListener("change", () => preferences.setNav(navMode.value));
    applyNavigationLayout();
    const network = byId("workspace-network");
    network.textContent = "本机工作区";
    network.dataset.online = "true";
  }

  function buildCommandPalette() {
    const dialog = document.createElement("dialog");
    dialog.className = "workbench-command";
    dialog.setAttribute("aria-labelledby", "workbench-command-heading");
    dialog.innerHTML = '<div class="dialog-header"><h2 id="workbench-command-heading">搜索功能</h2></div><label for="workbench-command-query">功能名称<input id="workbench-command-query" type="search" autocomplete="off" maxlength="60"></label><p class="command-empty" hidden>没有找到匹配的功能。</p><div class="command-results"></div>';
    const search = dialog.querySelector("input");
    const results = dialog.querySelector(".command-results");
    const empty = dialog.querySelector(".command-empty");
    const routes = navigation.flatMap(([, , items]) => items).map(([id, name]) => [name, () => byId("nav-" + id).click(), id]);
    routes.unshift(["新建实验", () => byId("note-new").click(), "notebook"], ["搜索实验记录", () => window.ColorLensNotebook.focusSearch(), "search"]);
    function filter() {
      const term = search.value.trim().toLocaleLowerCase();
      const matches = routes.filter(([name]) => name.toLocaleLowerCase().includes(term));
      results.replaceChildren(...matches.map(([name, run, id]) => {
        const item = button(name, () => { dialog.close(); run(); });
        item.classList.add("optical-control");
        item.prepend(navigationIcon(id));
        return item;
      }));
      empty.hidden = matches.length > 0;
    }
    const trigger = button("搜索功能", () => {
      if (document.querySelector("dialog[open], #cloud-auth:not([hidden])")) return;
      search.value = "";
      filter();
      dialog.showModal();
      search.focus();
    }, "command");
    trigger.id = "workspace-command-open";
    trigger.setAttribute("aria-label", "搜索功能");
    trigger.title = "搜索功能（Ctrl / Cmd + Shift + K）";
    trigger.setAttribute("aria-keyshortcuts", "Control+Shift+K Meta+Shift+K");
    topbar.querySelector(".topbar-right").prepend(trigger);
    dialog.querySelector(".dialog-header").append(button("关闭", () => dialog.close()));
    search.addEventListener("input", filter);
    search.addEventListener("keydown", event => {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); dialog.close(); }
if (event.key === "ArrowDown") { event.preventDefault(); results.firstElementChild?.focus(); }
      if (event.key === "Enter") { event.preventDefault(); results.firstElementChild?.click(); }
    });
    document.addEventListener("keydown", event => {
      if ((event.ctrlKey || event.metaKey) && event.shiftKey && !event.altKey && event.key.toLowerCase() === "k") {
        event.preventDefault();
        trigger.click();
      }
    });
    document.body.append(dialog);
  }

  function buildPhoto() {
    const methodDetails = document.querySelector(".assay-reference");
    methodDetails.querySelector("summary").textContent = "常用方法与参考来源";
    methodDetails.querySelector("summary").after(byId("method-shortcuts"));
    inspector.id = "workbench-inspector";
    const panelHeader = viewport.querySelector(".panel-actions");
    inspectorToggle = button("分析属性", () => setInspector(inspector.hidden), "layout");
    inspectorToggle.setAttribute("aria-controls", inspector.id);
    panelHeader.append(inspectorToggle);
    const intro = document.createElement("div");
    intro.className = "workbench-measurement";
    intro.innerHTML = '<div class="selected-measurement"><span id="selected-swatch" aria-hidden="true" hidden></span><strong id="selected-measurement-name"></strong></div><dl></dl><p class="measurement-quality"></p>';
    const names = {rgb: "RGB（0–255）", lab: "Lab（L* / a* / b*）", hsv: "HSV（° / % / %）", delta: "ΔE₀₀（与对照）", pixels: "有效像素", clipped: "饱和像素"};
    for (const [key, label] of Object.entries(names)) {
      const term = document.createElement("dt");
      term.textContent = label;
      const value = document.createElement("dd");
      value.textContent = "—";
      intro.querySelector("dl").append(term, value);
      readings.set(key, value);
    }
    selectedName = intro.querySelector("strong");
    selectedSwatch = intro.querySelector("#selected-swatch");
    selectedQuality = intro.querySelector("p");
    inspector.querySelector(".panel-header").after(intro);
    const analysisActions = inspector.querySelector(".analyze-action");
    byId("regions-heading").textContent = "样本检查器";
    const tabs = document.createElement("div");
    tabs.className = "inspector-tabs";
    tabs.setAttribute("role", "tablist");
    tabs.setAttribute("aria-label", "样本检查器");
    inspector.querySelector(".panel-header").after(tabs);
    const panels = [
      ["samples", "样本", [byId("studio-sample-groups"), list]],
      ["regions", "ROI 区域", [byId("add-roi"), byId("roi-editor")]],
      ["properties", "属性", [intro, inspector.querySelector(".experiment-name"), inspector.querySelector(".roi-options")]]
    ];
    const labels = [];
    const sections = [];
    for (const [id, label, children] of panels) {
      const tab = button(label, () => selectInspectorTab(labels.indexOf(tab)));
      tab.id = "inspector-tab-" + id;
      tab.setAttribute("role", "tab");
      const section = document.createElement("section");
      section.id = "inspector-panel-" + id;
      section.className = "inspector-tab-content";
      section.setAttribute("role", "tabpanel");
      section.setAttribute("aria-labelledby", tab.id);
      section.tabIndex = 0;
      tab.setAttribute("aria-controls", section.id);
      tabs.append(tab);
      section.append(...children);
      inspector.insertBefore(section, analysisActions);
      labels.push(tab);
      sections.push(section);
    }
    function selectInspectorTab(index) {
      labels.forEach((tab, i) => {
        tab.tabIndex = i === index ? 0 : -1;
        tab.setAttribute("aria-selected", String(i === index));
        sections[i].hidden = i !== index;
      });
    }
    tabs.addEventListener("keydown", event => {
      const index = labels.indexOf(event.target);
      const last = labels.length - 1;
      const next = {ArrowLeft:(index + last) % labels.length, ArrowRight:(index + 1) % labels.length, Home:0, End:last}[event.key];
      if (index < 0 || next === undefined) return;
      event.preventDefault();
      selectInspectorTab(next);
      labels[next].focus();
    });
    selectInspectorTab(0);
    const width = document.createElement("label");
    width.className = "inspector-width";
    width.textContent = "面板宽度";
    inspectorWidth = document.createElement("input");
    Object.assign(inspectorWidth, {type: "range", min: "280", max: "360", step: "8"});
    inspectorWidth.addEventListener("input", () => setWidth(inspectorWidth.value));
    width.append(inspectorWidth);
    inspector.append(width);

    resultsBody = document.createElement("div");
    resultsBody.id = "workbench-results-body";
    result.append(resultsBody);
    for (const child of [...result.children].slice(1,-1)) resultsBody.append(child);
    resultsToggle = button("收起结果", () => setResults(resultsBody.hidden));
    resultsToggle.setAttribute("aria-controls", resultsBody.id);
    result.querySelector(".panel-header").append(resultsToggle);
    const toolbar = viewport.querySelector(".image-toolbar");
    const pan = button("平移", () => setTool("pan"));
    pan.id = "tool-pan";
    pan.className = "tool";
    pan.setAttribute("aria-pressed", "false");
    toolbar.querySelector(".tool-group").append(pan);
    const original = button("原始尺寸", () => updateZoom("original"));
    original.className = "text-button fit-button";
    const fullscreen = button("全屏", () => {
      const request = document.fullscreenElement === viewport ? document.exitFullscreen() : viewport.requestFullscreen();
      request.catch(() => toast("暂时无法全屏。", true));
    });
    fullscreen.className = "text-button fit-button";
    fullscreen.hidden = !document.fullscreenEnabled;
    document.addEventListener("fullscreenchange", () => {
      fullscreen.firstElementChild.textContent = document.fullscreenElement === viewport ? "退出全屏" : "全屏";
      fullscreen.title = fullscreen.firstElementChild.textContent;
      requestAnimationFrame(drawCanvas);
    });
    byId("zoom-fit").after(original, fullscreen);
    setResults(true);
    setWidth(Number(preferences.storage.get("inspector-width")) || 296);
    setInspector(preferences.storage.get("inspector") !== "closed");
    updateInspector(null, null);
    byId("reset-layout").addEventListener("click", () => {
      preferences.setNav("auto");
      sidebar.querySelectorAll("details").forEach(group => { group.open = true; });
      setWidth(296);
      setInspector(true);
      setResults(true);
      toast("已恢复默认布局。");
    });
  }

  function buildRecordTools() {
    const dashboard = byId("notebook-dashboard");
    dashboard.querySelector("h1").textContent = "科研工作台";
    dashboard.querySelector(".notebook-heading p").textContent = "实验记录、进度与分析";
    const quickActions = dashboard.querySelector(".workspace-quick-actions");
    const imageShortcut = quickActions.querySelector(".tool-analysis");
    imageShortcut.querySelector("strong").textContent = "图像显色分析";
    imageShortcut.querySelector("small").textContent = "照片、区域与色差";
    imageShortcut.onclick = () => window.ColorLensNotebook.openAnalysisPath("photo");
    const instrument = button("仪器数据分析", () => window.ColorLensNotebook.openAnalysisPath("instrument"));
    instrument.className = "workspace-tool optical-control";
    const copy = instrument.firstElementChild;
    const label = document.createElement("strong");
    label.textContent = copy.textContent;
    const detail = document.createElement("small");
    detail.textContent = "OD、ELISA 与 qPCR";
    copy.replaceChildren(label, detail);
    instrument.prepend(navigationIcon("instrument"));
    quickActions.append(instrument);
    for (const [selector, id] of [[".tool-analysis", "workbench"]]) {
      const item = quickActions.querySelector(selector);
      item.classList.add("optical-control");
      item.querySelector(".workspace-tool-symbol").replaceWith(navigationIcon(id));
    }
    quickActions.querySelectorAll(".tool-arrow").forEach(arrow => arrow.remove());

    const overview = dashboard.querySelector(".workspace-overview");
    const library = dashboard.querySelector(".notebook-library");
    const columns = document.createElement("div");
    columns.className = "dashboard-columns";
    const main = document.createElement("div");
    main.className = "dashboard-main";
    const rail = document.createElement("aside");
    rail.className = "dashboard-rail";
    rail.setAttribute("aria-label", "工具与近期活动");
    const tools = document.createElement("aside");
    tools.className = "dashboard-tools";
    tools.setAttribute("aria-labelledby", "dashboard-tools-title");
    const toolsTitle = document.createElement("h2");
    toolsTitle.id = "dashboard-tools-title";
    toolsTitle.textContent = "实验工具";
    const progress = document.createElement("section");
    progress.className = "panel dashboard-progress";
    progress.setAttribute("aria-labelledby", "dashboard-progress-title");
    progress.innerHTML = '<h2 id="dashboard-progress-title">实验进度</h2><div class="dashboard-progress-track" aria-hidden="true"><span></span></div>';
    progress.querySelector("h2").after(dashboard.querySelector(".notebook-stats"));
    const activity = document.createElement("section");
    activity.className = "panel dashboard-activity";
    activity.setAttribute("aria-labelledby", "dashboard-activity-title");
    activity.innerHTML = '<h2 id="dashboard-activity-title">近期更新</h2><p class="dashboard-activity-message" role="status">正在读取实验记录…</p><ol class="dashboard-timeline" hidden></ol>';
    overview.before(columns);
    columns.append(main, rail);
    main.append(overview, progress, library);
    rail.append(tools, activity);
    tools.append(toolsTitle, quickActions);

    const editor = byId("notebook-editor");
    const focus = button("专注编辑", () => {
      const focused = editor.classList.toggle("note-focus-mode");
      focus.setAttribute("aria-pressed", String(focused));
      focus.lastElementChild.textContent = focused ? "退出专注" : "专注编辑";
    }, "focus");
    focus.setAttribute("aria-pressed", "false");
    editor.querySelector(".note-editor-top").append(focus);
    const fileTarget = byId("note-upload");
    if (fileTarget) {
      fileTarget.addEventListener("dragover", event => {
        if (fileTarget.disabled || !event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
        fileTarget.dataset.drop = "active";
      });
      fileTarget.addEventListener("dragleave", () => delete fileTarget.dataset.drop);
      fileTarget.addEventListener("drop", event => {
        delete fileTarget.dataset.drop;
        if (!event.dataTransfer.files.length) return;
        event.preventDefault();
        if (fileTarget.disabled) return;
        const input = byId("note-files");
        input.files = event.dataTransfer.files;
        input.dispatchEvent(new Event("change", {bubbles:true}));
      });
    }
  }

  function buildInstrumentPreview() {
    const source = byId("instrument-csv");
    const panel = document.createElement("details");
    panel.className = "instrument-preview";
    panel.innerHTML = '<summary>原始数据预览与列映射</summary><p role="status"></p><div class="instrument-mapping"></div><div class="table-scroll"></div>';
    source.closest("label").after(panel);
    const message = panel.querySelector("p");
    const mapping = panel.querySelector(".instrument-mapping");
    const tableArea = panel.querySelector(".table-scroll");
    const required = [["sample_id","样本编号"], ["role","角色"], ["od","主波长读数"]];
    let original = null;
    const restore = button("恢复原始输入", () => {
      source.value = original;
      original = null;
      source.dispatchEvent(new Event("input", {bubbles:true}));
    });
    restore.hidden = true;
    panel.append(restore);
    function render() {
      if (!panel.open) return;
      mapping.replaceChildren();
      tableArea.replaceChildren();
      restore.hidden = original === null;
      if (!source.value.trim()) { message.textContent = "导入或粘贴 CSV 后查看前 10 行。"; return; }
      let rows;
      try { rows = window.ColorLensCsv.parse(source.value, []); }
      catch (error) { message.textContent = error.message; return; }
      const headers = Object.keys(rows[0]);
      const hasAll = required.every(([key]) => headers.includes(key));
      const missing = hasAll ? rows.filter(row => required.some(([key]) => !row[key]?.trim())).length : 0;
      message.textContent = `${rows.length} 条原始读数 · 显示前 ${Math.min(rows.length, 10)} 条` + (!hasAll ? " · 请选择三个必填列" : missing ? " · " + missing + " 条有空白必填值" : "");
      const table = document.createElement("table");
      const heading = table.createTHead().insertRow();
      for (const name of headers) {
        const th = document.createElement("th");
        th.scope = "col";
        th.textContent = name;
        heading.append(th);
      }
      const body = table.createTBody();
      for (const record of rows.slice(0,10)) {
        const row = body.insertRow();
        for (const name of headers) row.insertCell().textContent = record[name] || "—";
      }
      tableArea.append(table);
      if (hasAll) return;
      const selections = required.map(([key, name]) => {
        const label = document.createElement("label");
        label.textContent = name;
        const select = document.createElement("select");
        select.add(new Option("选择列", ""));
        for (const header of headers.filter(Boolean)) select.add(new Option(header, header));
        select.value = headers.includes(key) ? key : "";
        label.append(select);
        mapping.append(label);
        return select;
      });
      mapping.append(button("将映射应用到分析副本", () => {
        const mapped = selections.map(select => select.value);
        if (mapped.includes("") || new Set(mapped).size !== mapped.length) { message.textContent = "请为三个字段选择不同的原始列。"; return; }
        const renamed = headers.map(header => mapped.includes(header) ? required[mapped.indexOf(header)][0] : header);
        if (new Set(renamed).size !== renamed.length) { message.textContent = "当前映射会生成重复列名，请重新选择。"; return; }
        const csvRow = cells => cells.map(cell => '"' + cell.replaceAll('"','""') + '"').join(",");
        original = source.value;
        source.value = [csvRow(renamed), ...rows.map(record => csvRow(headers.map(header => record[header])))].join("\n");
        source.dispatchEvent(new Event("input", {bubbles:true}));
        message.textContent += " · 已应用映射，可恢复原始输入。";
      }));
    }
    source.addEventListener("input", render);
    byId("assay-select").addEventListener("change", () => { original = null; render(); });
    // File and demo loaders use the same source field but update it programmatically.
    new MutationObserver(() => { original = null; render(); }).observe(byId("instrument-filename"), {childList:true});
    panel.addEventListener("toggle", render);
  }

  function buildThemeControls() {
    const select = byId("workbench-theme");
    const status = byId("theme-preview-state");
    const form = byId("workbench-theme-schedule");
    const lightTime = byId("workbench-light-time");
    const darkTime = byId("workbench-dark-time");
    const feedback = byId("theme-schedule-feedback");
    let loadedSchedule = "";
    function render() {
      if (select.value !== preferences.theme) select.value = preferences.theme;
      const hideSchedule = preferences.theme !== "auto";
      if (form.hidden !== hideSchedule) form.hidden = hideSchedule;
      const {lightAt, darkAt} = preferences.schedule;
      const schedule = lightAt + "/" + darkAt;
      if (schedule !== loadedSchedule) {
        loadedSchedule = schedule;
        lightTime.value = lightAt;
        darkTime.value = darkAt;
        feedback.textContent = "";
      }
      const appearance = root.dataset.workbenchTheme === "dark" ? "深色 · 黑夜" : "浅色";
      const message = "当前为" + appearance + "主题。";
      if (status.textContent !== message) status.textContent = message;
    }
    select.addEventListener("change", () => {
      feedback.textContent = "";
      preferences.setTheme(select.value);
    });
    form.addEventListener("submit", event => {
      event.preventDefault();
      const saved = preferences.setSchedule(lightTime.value, darkTime.value);
      feedback.dataset.error = String(!saved);
      feedback.textContent = saved ? "已保存切换时间。" : "浅色和深色的切换时间需要不同。";
    });
    for (const input of [lightTime, darkTime]) input.addEventListener("input", () => {
      feedback.dataset.error = "false";
      feedback.textContent = "";
    });
    preferences.onChange(render);
    render();
  }

  document.addEventListener("DOMContentLoaded", () => {
    buildNavigation();
    const updateTopbarBackdrop = () => topbar.toggleAttribute("data-at-page-top", window.scrollY < 1);
    updateTopbarBackdrop();
    window.addEventListener("scroll", updateTopbarBackdrop, {passive:true});
    window.addEventListener("pageshow", updateTopbarBackdrop);
    buildCommandPalette();
    buildPhoto();
    buildRecordTools();
    buildInstrumentPreview();
    buildThemeControls();
    byId("research-settings").querySelectorAll("button[data-workbench-nav]").forEach(item => item.addEventListener("click", () => {
      window.ColorLensNotebook.openPage(item.dataset.workbenchNav).catch(error => toast(error.message, true));
    }));
    updateNavigation();
    renderEditor();
  });
})();

/* P01/P02/P06 stays in this source file so the desktop bundle can be rebuilt by
   the coordinator without changing the existing build pipeline. */
(() => {
  "use strict";
  const root = document.documentElement;
  const byId = id => document.getElementById(id);
  const page = byId("project-workbench-page");
  if (!page) return;
  const labels = {observation:"观察",weight:"体重",medication:"给药",imaging:"影像",epigenetic:"表观",deviation:"偏差",endpoint:"终点",death:"死亡",sudden_death:"猝死",custom:"自定义"};
  const state = {overview:null,detail:null,projectId:"",serial:0,projectDirty:false,childDirty:false,eventDirty:false,individualDirty:false,reviewSelection:{entry_ids:[],individual_ids:[],event_ids:[]},review:null,reviewNotice:"",working:false};
  const api = async (path,payload) => {await window.ColorLensCloud.ready;return window.ColorLensCloud.api(path,payload);};
  const fail = error => typeof toast==="function" ? toast(error.message,true) : console.error(error);
  const unique = values => [...new Set(values)];
  function localEventTime(value){
    if(!value)return "";
    if(!/(?:Z|[+-]\d\d:\d\d)$/.test(value))return value.slice(0,16);
    const date=new Date(value);
    return Number.isFinite(+date)?new Date(+date-date.getTimezoneOffset()*60000).toISOString().slice(0,16):"";
  }
  // A date-only legacy value needs an editable local control without losing the original precision.
  function eventInputTime(value){
    const local=localEventTime(value);
    return local.length===10?local+"T00:00":local;
  }
  function timeForSave(field,existing){
    const value=byId(field).value;
    if(existing&&value===eventInputTime(existing))return existing;
    if(!value)return "";
    const date=new Date(value);
    if(!Number.isFinite(+date)||localEventTime(date.toISOString())!==value.slice(0,16))throw Error("请核对本机时间。");
    return date.toISOString();
  }
  const formatTime=value=>localEventTime(value).replace("T"," ")||"未填写";
  const period=window.ColorLensProjectPeriod({
    labels,localEventTime,formatTime,api,dirty:setChildDirty,filterTimeline:renderEvents,changeRange
  });
  function additionalData(prefix,raw={}){
    const data={...raw};
    const note=typeof data.record_note==="string"?data.record_note:"";
    byId(prefix+"-note").value=note;
    if(note)delete data.record_note;
    const extra=prefix==="pwb-event"?period.loadEvent({kind:byId("pwb-event-kind").value,data}):data;
    byId(prefix+"-data").value=Object.keys(extra).length?JSON.stringify(extra,null,2):"";
  }
  function withNote(data,field){
    const note=byId(field).value.trim();
    if(note&&Object.hasOwn(data,"record_note"))throw Error("高级字段已含 record_note，请只保留一处备注。");
    return note?{...data,record_note:note}:data;
  }
  function childClean(kind){
    state[kind+"Dirty"]=false;
    state.childDirty=state.eventDirty||state.individualDirty;
  }
  function startEdit(kind,operation){
    if(state[kind+"Dirty"]){fail(Error("请先保存或清空当前表单，再编辑另一条记录。"));return;}
    operation();
  }
  const jsonInput = (value,label) => {
    const raw=value.trim();
    if (!raw) return {};
    let parsed;
    try {parsed=JSON.parse(raw);} catch {throw new Error(label+"需要有效 JSON。");}
    if (!parsed || typeof parsed!=="object" || Array.isArray(parsed)) throw new Error(label+"需要 JSON 对象。");
    return parsed;
  };
  const tagsInput = value => unique(value.split(/[,，]/).map(item=>item.trim()).filter(Boolean));
  const projectOf = response => response?.detail?.project || response?.project;
  const detailOf = response => response?.detail || (response?.project && response?.individuals ? response : null);
  function assertProject(response,id,revision,serial) {
    if (serial!==state.serial) return null;
    const project=projectOf(response);
    if (!project || project.id!==id || project.revision!==revision) throw new Error("课题对象或版本已变化，已保留当前页面。");
    return project;
  }
  function setStatus(message,error=false) {
    const node=byId("pwb-project-state");node.textContent=message;node.dataset.error=String(error);
  }
  function hasDirtyInput() {return state.projectDirty||state.childDirty;}
  async function confirmDiscard() {
    if (!hasDirtyInput()) return true;
    return Boolean(window.ColorLensNotebook?.confirmAction
      ? await window.ColorLensNotebook.confirmAction("离开课题工作台","当前页面有未保存内容，继续后这些输入会被清空。")
      : window.confirm("当前页面有未保存内容，继续后这些输入会被清空。"));
  }
  async function mayLeave() {
    if (state.working) return false;
    return confirmDiscard();
  }
  function clearForm(id) {byId(id).reset();}
  function setProjectDirty() {state.projectDirty=true;byId("pwb-project-save-state").textContent="有未保存的课题修改";}
  function setChildDirty(event) {state.childDirty=true;state[event.target.id.startsWith("pwb-event-")?"eventDirty":"individualDirty"]=true;}
  function disableForm(disabled) {page.inert=disabled;state.working=disabled;}
  function renderProjectOptions() {
    const select=byId("pwb-project-select"),current=state.projectId;
    select.replaceChildren(new Option("请选择或新建课题",""));
    for (const project of state.overview.projects||[]) {
      const option=new Option(`${project.title} · ${project.stage}`,project.id);option.title=project.id;select.append(option);
    }
    select.value=(state.overview.projects||[]).some(item=>item.id===current)?current:"";
  }
  function renderProjectForm() {
    const project=state.detail?.project;
    const disabled=!project;
    const preserve=Boolean(project&&state.projectDirty);
    for (const id of ["pwb-project-title","pwb-project-objective","pwb-project-plan","pwb-project-stage","pwb-project-tags","pwb-project-save"]) byId(id).disabled=disabled;
    byId("pwb-project-revision").textContent=project?`版本 ${project.revision}`:"未选择";
    if (!preserve) {
      byId("pwb-project-title").value=project?.title||"";
      byId("pwb-project-objective").value=project?.objective||"";
      byId("pwb-project-plan").value=project?.plan||"";
      byId("pwb-project-stage").value=project?.stage||"planning";
      byId("pwb-project-tags").value=project?.tags?.join(", ")||"";
    }
    byId("pwb-project-save-state").textContent=project?(state.projectDirty?"有未保存的课题修改":`已保存到本机 · 版本 ${project.revision}`):"";
    const history=byId("pwb-project-history");history.replaceChildren();
    for (const item of state.detail?.versions||[]) {
      const row=document.createElement("li");row.textContent=`版本 ${item.revision} · ${formatTime(item.created_at)} · ${item.reason}`;history.append(row);
    }
  }
  function renderEntries() {
    const linked=new Set((state.detail?.entries||[]).map(item=>item.entry_id));
    const select=byId("pwb-entry-select");select.replaceChildren(new Option("选择实验记录",""));
    for (const entry of (state.overview?.entries||[]).filter(item=>!item.deleted&&!linked.has(item.entry_id))) select.append(new Option(`${entry.title} · ${entry.date||"无日期"} · ${entry.entry_id.slice(0,8)}`,entry.entry_id));
    const list=byId("pwb-entry-list");list.replaceChildren();
    for (const entry of state.detail?.entries||[]) {
      const row=document.createElement("div");row.className="project-workbench-list-item";
      const main=document.createElement("div"),title=document.createElement("strong"),meta=document.createElement("small"),button=document.createElement("button");
      title.textContent=entry.title;meta.textContent=`${entry.date||"无日期"} · ${entry.deleted?"回收站":entry.status==="complete"?"已锁定":"进行中"} · ${entry.entry_id.slice(0,8)}`;button.type="button";button.className="text-button";button.textContent="解除关联";button.onclick=()=>run(()=>linkEntry(entry.entry_id,"unlink"));
      const open=document.createElement("button");
      open.type="button";open.className="text-button";open.textContent="打开";open.disabled=entry.deleted;
      open.onclick=()=>window.ColorLensFlow.openEntry(entry.entry_id,state.detail.project.id);
      main.append(title,meta);row.append(main,open,button);list.append(row);
    }
  }
  function renderIndividuals() {
    const items=state.detail?.individuals||[];byId("pwb-individual-count").textContent=String(items.filter(item=>!item.deleted).length);
    const select=byId("pwb-event-individual"),previous=select.value,preserve=Boolean(state.childDirty);
    select.replaceChildren(new Option("先选择个体",""));
    for (const item of items.filter(item=>!item.deleted)) select.append(new Option(`${item.label} · ${item.id.slice(0,8)}`,item.id));
    if (preserve && [...select.options].some(option=>option.value===previous)) select.value=previous;
    const list=byId("pwb-individual-list");list.replaceChildren();
    for (const item of items) {
      const row=document.createElement("div");row.className="project-workbench-list-item";const main=document.createElement("div"),title=document.createElement("strong"),meta=document.createElement("small"),button=document.createElement("button");
      title.textContent=item.label+(item.deleted?" · 已归档":"");meta.textContent=`${item.species||"物种未填"} · ${item.group_name||"未分组"} · 版本 ${item.revision}`;button.type="button";button.className="text-button";button.textContent="编辑";button.disabled=item.deleted;button.onclick=()=>startEdit("individual",()=>editIndividual(item));
      main.append(title,meta);row.append(main,button);list.append(row);
    }
  }
  function renderEvents() {
    const items=period.filteredEvents(state.detail?.events||[]);
    byId("pwb-event-count").textContent=String(items.filter(item=>!item.deleted).length);
    const list=byId("pwb-event-list");
    list.replaceChildren();
    for (const item of items) {
      const individual=(state.detail?.individuals||[]).find(row=>row.id===item.individual_id);const row=document.createElement("div");row.className="project-workbench-list-item";const main=document.createElement("div"),title=document.createElement("strong"),meta=document.createElement("small"),button=document.createElement("button");
      title.textContent=`${labels[item.kind]||item.kind} · ${individual?.label||item.individual_id.slice(0,8)}`;meta.textContent=`计划 ${formatTime(item.planned_at)} · 实际 ${formatTime(item.actual_at)} · 补录 ${formatTime(item.recorded_at)} · 版本 ${item.revision}`;button.type="button";button.className="text-button";button.textContent="编辑";button.disabled=item.deleted;button.onclick=()=>startEdit("event",()=>editEvent(item));
      if(typeof item.data?.record_note==="string")meta.textContent+=" · "+item.data.record_note;
      if(item.data?.source==="batch-observation"){
        const status={normal:"正常",abnormal:"异常",unobserved:"未观察"}[item.data.status];
        title.textContent+=" · "+status;
        const experiment=state.detail.entries.find(e=>e.entry_id===item.data.entry_id);
        meta.textContent=[experiment?.title||"原实验已解除关联",item.data.entry_id.slice(0,8),new Date(item.actual_at).toLocaleString("zh-CN",{hour12:false}),item.data.description,item.data.note,"版本 "+item.revision].filter(Boolean).join(" · ");
        button.textContent="更正";button.disabled=item.deleted||!experiment||experiment.deleted;
        button.onclick=()=>run(()=>observe(item));
      }
      main.append(title,meta);
      const summary=item.data?.source==="batch-observation"?"":period.summary(item);
      if(summary){
        const fields=document.createElement("div");
        fields.className="pwb-event-summary";
        fields.textContent=summary;
        main.append(fields);
      }
      main.append(period.history(item));
      row.append(main,button);
      list.append(row);
    }
  }
  const checklistId = {
    entry: item => item.entry_id,
    individual: item => item.id,
    event: item => item.id
  };
  function checklist(containerId,items,type,checked) {
    const box=byId(containerId);box.replaceChildren();
    items=period.reviewItems(items,type);
    if (!items.length) {const empty=document.createElement("small");empty.textContent="暂无可选对象";box.append(empty);return;}
    const readId=checklistId[type];
    if (!readId) throw new Error("复盘对象类型无效。");
    const selected=new Set(checked||[]);
    for (const item of items) {
      const objectId=readId(item);
      if (typeof objectId!=="string" || !objectId) continue;
      const label=document.createElement("label"),input=document.createElement("input"),textNode=document.createElement("span");
      input.type="checkbox";
      input.value=objectId;
      input.checked=selected.has(objectId);
      input.onchange=selectionChanged;
      textNode.textContent=type==="entry"?`${item.title} · ${item.date||"无日期"} · ${item.entry_id.slice(0,8)}`:type==="individual"?`${item.label} · ${item.id.slice(0,8)}`:`${labels[item.kind]||item.kind} · ${state.detail.individuals.find(i=>i.id===item.individual_id)?.label||item.individual_id.slice(0,8)} · ${period.eventLabel(item)} · ${objectId.slice(0,8)}`;label.append(input,textNode);box.append(label);
    }
  }
  function selectionChanged(){
    const next=collectSelection(),changed=JSON.stringify(next)!==JSON.stringify(state.reviewSelection);
    state.reviewSelection=next;
    if(changed&&state.review){state.review=null;invalidateReview("选择已变化，旧预览已失效，请重新生成离线预览。");}
    else if(changed)invalidateReview("选择已变化，旧预览已失效，请重新生成离线预览。");
    period.countSelection(next);
  }
  function changeRange(action){
    const error=period.reviewDates.error();
    if(action==="filter"){
      invalidateReview(error||"复盘日期范围已变化，旧预览已失效，请重新生成离线预览。");
      renderChecklist();
      return;
    }
    if(action==="apply"){
      if(error||!period.reviewDates.range()){
        invalidateReview(error||"请先填写复盘日期范围。");
        period.countSelection(state.reviewSelection);
        return;
      }
      invalidateReview("已用日期范围内的条目替换实验和事件选择，个体选择未改；旧预览已失效，请重新生成离线预览。");
      for(const id of ["pwb-review-entries","pwb-review-events"]){
        for(const input of byId(id).querySelectorAll("input"))input.checked=true;
      }
      state.reviewSelection=collectSelection();
      period.countSelection(state.reviewSelection);
      return;
    }
    if(action==="uncheck"){
      invalidateReview("已清空复盘勾选，旧预览已失效，请重新选择。");
      for(const id of ["pwb-review-entries","pwb-review-individuals","pwb-review-events"]){
        for(const input of byId(id).querySelectorAll("input"))input.checked=false;
      }
      state.reviewSelection=collectSelection();
      period.countSelection(state.reviewSelection);
    }
  }
  function collectSelection() {
    const read=id=>[...byId(id).querySelectorAll("input:checked")].map(input=>input.value);
    const selection={entry_ids:unique(read("pwb-review-entries")),individual_ids:unique(read("pwb-review-individuals")),event_ids:unique(read("pwb-review-events"))};
    const range=period.reviewDates.range();
    if(range)selection.date_range=range;
    return selection;
  }
  function renderChecklist() {
    checklist("pwb-review-entries",(state.detail?.entries||[]).filter(item=>!item.deleted),"entry",state.reviewSelection.entry_ids);
    checklist("pwb-review-individuals",(state.detail?.individuals||[]).filter(item=>!item.deleted),"individual",state.reviewSelection.individual_ids);
    checklist("pwb-review-events",(state.detail?.events||[]).filter(item=>!item.deleted),"event",state.reviewSelection.event_ids);
    state.reviewSelection=collectSelection();
    period.countSelection(state.reviewSelection);
  }
  function renderReview() {
    resetHistory();byId("pwb-review-state").textContent="";
    renderChecklist();
    byId("pwb-review-save").disabled=!state.review;
    if (!state.review) byId("pwb-review-preview-output").textContent=state.reviewNotice||(state.detail?.project?"请选择对象后生成离线预览。":"请选择课题后生成预览。");
  }
  function invalidateReview(message="课题数据或选择已变化，请重新生成离线预览。") {
    state.review=null;
    ++reviewTicket;state.reviewNotice=message;
    byId("pwb-review-save").disabled=true;
    byId("pwb-review-preview-output").textContent=message;
    byId("pwb-review-state").textContent=message;
  }
  function renderDetail() {
    period.sync(state.detail);
    renderProjectForm();renderEntries();renderIndividuals();renderEvents();renderReview();
    const validEntries=(state.detail?.entries||[]).filter(e=>!e.deleted).map(e=>e.entry_id);
    if(state.detail)window.ColorLensNotebook.detachIfUnlinked(validEntries);
    byId("pwb-entry-link").disabled=!state.detail;
    byId("pwb-entry-select").disabled=!state.detail;
    byId("pwb-observe").disabled=!state.detail || !validEntries.length;
    for(const control of page.querySelectorAll("#pwb-individual-form :is(button,input,textarea),#pwb-event-form :is(button,input,textarea,select)"))control.disabled=!state.detail;
    if(byId("pwb-event-id").value)byId("pwb-event-individual").disabled=true;
    byId("pwb-observe").title=validEntries.length?"在已关联的实验下记录":"请先在方案与实验中关联实验";
    window.ColorLensFlow?.projectChanged(state.detail);
    const project=state.detail?.project;setStatus(project?`${project.title} · ${project.id.slice(0,8)}`:"尚未选择课题");
  }
  async function loadOverview(selectFirst=true) {
    const serial=++state.serial;setStatus("正在读取本机课题…");
    const overview=await api("/api/project-workbench/overview");if(serial!==state.serial)return;state.overview=overview;renderProjectOptions();
    const next=state.projectId&&overview.projects.some(item=>item.id===state.projectId)?state.projectId:(selectFirst?overview.projects[0]?.id||"":"");
    if(next) return loadProject(next); else {state.detail=null;state.projectId="";renderDetail();return true;}
  }
  async function loadProject(id) {
    const serial=++state.serial;state.review=null;state.reviewNotice="";state.reviewSelection={entry_ids:[],individual_ids:[],event_ids:[]};setStatus("正在读取课题…");
    const detail=await api("/api/project-workbench/project/detail",{id});if(serial!==state.serial)return;if(detail.project.id!==id)throw new Error("课题对象与响应不一致。");
    state.projectId=id;state.detail=detail;state.projectDirty=false;state.childDirty=state.eventDirty=state.individualDirty=false;resetIndividual();resetEvent();byId("pwb-project-select").value=id;renderDetail();return true;
  }
  async function switchProject(id) {
    if(hasDirtyInput()&&!await confirmDiscard()){byId("pwb-project-select").value=state.projectId;return;}
    if(!id){state.serial++;state.projectId="";state.detail=null;state.projectDirty=false;state.childDirty=state.eventDirty=state.individualDirty=false;state.review=null;state.reviewNotice="";state.reviewSelection={entry_ids:[],individual_ids:[],event_ids:[]};renderDetail();return;}
    disableForm(true);try{await loadProject(id);}finally{disableForm(false);}
  }
  async function createProject() {
    if(!await confirmDiscard())return;
    const serial=++state.serial;disableForm(true);try{const response=await api("/api/project-workbench/project/create",{title:"未命名课题",objective:"",plan:"",stage:"planning",tags:[]});if(serial!==state.serial)return;const detail=detailOf(response);if(!detail)throw new Error("新课题响应无效。");const overview=await api("/api/project-workbench/overview");if(serial!==state.serial)return;state.overview=overview;resetIndividual();resetEvent();state.projectId=detail.project.id;state.detail=detail;state.projectDirty=false;state.childDirty=state.eventDirty=state.individualDirty=false;state.review=null;state.reviewNotice="";state.reviewSelection={entry_ids:[],individual_ids:[],event_ids:[]};renderProjectOptions();byId("pwb-project-select").value=state.projectId;renderDetail();byId("pwb-project-title").focus();byId("pwb-project-title").select();}finally{disableForm(false);}}
  async function saveProject(event) {
    event.preventDefault();if(!state.detail)return;
    const id=state.detail.project.id,revision=state.detail.project.revision,serial=state.serial;disableForm(true);try{const response=await api("/api/project-workbench/project/save",{id,revision,title:byId("pwb-project-title").value,objective:byId("pwb-project-objective").value,plan:byId("pwb-project-plan").value,stage:byId("pwb-project-stage").value,tags:tagsInput(byId("pwb-project-tags").value),reason:"保存课题总档"});if(serial!==state.serial)return;assertProject(response,id,revision+1,serial);const detail=detailOf(response);state.detail=detail;state.projectDirty=false;invalidateReview();renderDetail();}finally{disableForm(false);}}
  async function linkEntry(entryId,action) {if(!state.detail)return;const project=state.detail.project,id=project.id,revision=project.revision,serial=state.serial;const alreadyLinked=state.detail.entries.some(item=>item.entry_id===entryId);const changes=(action==="link"&&!alreadyLinked)||(action==="unlink"&&alreadyLinked);disableForm(true);try{const response=await api("/api/project-workbench/project/link-entry",{project_id:id,revision,entry_id:entryId,action});if(serial!==state.serial)return;assertProject(response,id,revision+(changes?1:0),serial);state.detail=detailOf(response);invalidateReview();renderDetail();}finally{disableForm(false);}}
  function editIndividual(item) {byId("pwb-individual-id").value=item.id;byId("pwb-individual-label").value=item.label;byId("pwb-individual-species").value=item.species;byId("pwb-individual-group").value=item.group_name;byId("pwb-individual-sample").value=item.sample_id||"";const extra={...item.metadata};byId("pwb-individual-note").value=typeof extra.record_note==="string"?extra.record_note:"";if(byId("pwb-individual-note").value)delete extra.record_note;byId("pwb-individual-metadata").value=Object.keys(extra).length?JSON.stringify(extra,null,2):"";byId("pwb-individual-save").textContent="保存个体版本";byId("pwb-individual-label").focus();}
  function resetIndividual() {childClean("individual");byId("pwb-individual-id").value="";byId("pwb-individual-form").reset();byId("pwb-individual-save").textContent="新增个体";}
  async function saveIndividual(event) {event.preventDefault();if(!state.detail)return;const project=state.detail.project,id=byId("pwb-individual-id").value,body={project_id:project.id,project_revision:project.revision,label:byId("pwb-individual-label").value,species:byId("pwb-individual-species").value,group_name:byId("pwb-individual-group").value,sample_id:byId("pwb-individual-sample").value,metadata:withNote(jsonInput(byId("pwb-individual-metadata").value,"个体元数据"),"pwb-individual-note")};if(id){const item=state.detail.individuals.find(row=>row.id===id);body.id=id;body.revision=item.revision;body.reason="保存个体档案";}const serial=state.serial;disableForm(true);try{const response=await api(id?"/api/project-workbench/individual/save":"/api/project-workbench/individual/create",body);if(serial!==state.serial)return;assertProject(response,project.id,project.revision,serial);state.detail=detailOf(response);state.childDirty=false;invalidateReview();resetIndividual();renderDetail();}finally{disableForm(false);}}
  function editEvent(item) {byId("pwb-event-id").value=item.id;byId("pwb-event-individual").value=item.individual_id;byId("pwb-event-individual").disabled=true;byId("pwb-event-kind").value=item.kind;byId("pwb-event-planned").value=eventInputTime(item.planned_at);byId("pwb-event-actual").value=eventInputTime(item.actual_at);byId("pwb-event-sample").value=item.sample_id||"";additionalData("pwb-event",item.data);byId("pwb-event-save").textContent="保存事件版本";}
  function resetEvent() {childClean("event");byId("pwb-event-individual").disabled=false;byId("pwb-event-id").value="";byId("pwb-event-form").reset();period.loadEvent();byId("pwb-event-save").textContent="新增事件";}
  async function saveEvent(event) {
    event.preventDefault();if(!state.detail)return;
    const project=state.detail.project,id=byId("pwb-event-id").value,previous=state.detail.events.find(row=>row.id===id);
    const data=period.eventData(jsonInput(byId("pwb-event-data").value,"事件数据"));
    const body={project_id:project.id,project_revision:project.revision,individual_id:byId("pwb-event-individual").value,kind:byId("pwb-event-kind").value,planned_at:timeForSave("pwb-event-planned",previous?.planned_at),actual_at:timeForSave("pwb-event-actual",previous?.actual_at),sample_id:byId("pwb-event-sample").value,data:withNote(data,"pwb-event-note")};
    if(id){const item=state.detail.events.find(row=>row.id===id);body.id=id;body.revision=item.revision;body.reason="保存个体事件";}
    const serial=state.serial;disableForm(true);try{const response=await api(id?"/api/project-workbench/event/save":"/api/project-workbench/event/create",body);if(serial!==state.serial)return;assertProject(response,project.id,project.revision,serial);state.detail=detailOf(response);state.childDirty=false;invalidateReview();resetEvent();renderDetail();}finally{disableForm(false);}
  }
  const observationLabels={normal:"正常",abnormal:"异常",unobserved:"未观察"};
  function renderReport(target,value) {
    const el=(tag,text)=>{const item=document.createElement(tag);item.textContent=text;return item;};
    const {project,experiments,individuals,events}=value;
    const stamp=new Date(value.generated_at).toLocaleString("zh-CN",{hour12:false});
    target.replaceChildren(el("h3","课题 "+project.project_id.slice(0,8)+" · 第 "+project.revision+" 版"),
      el("small",stamp+"  ·  本机整理，仅汇总勾选的记录"));
    if(value.date_range)target.append(el("small","复盘日期范围："+period.rangeLabel(value.date_range)));
    const totals=el("div","");totals.className="review-totals";
    for(const [label,list] of [["实验",experiments],["个体",individuals],["事件",events]]){
      const cell=el("span",label+"  ");cell.append(el("strong",list.length));totals.append(cell);
    }
    target.append(totals);
    const stats=Object.entries(observationLabels).map(([key,label])=>[label,events.filter(e=>e.kind==="observation"&&e.data?.safe?.status===key).length]);
    if(stats.some(([,n])=>n))target.append(el("p","观察记录  ·  "+stats.map(([name,n])=>name+" "+n).join("   /   ")));
    const list=el("ul","");
    for(const e of experiments)list.append(el("li",["实验",e.entry_id.slice(0,8),e.date||"未填日期","版本 "+e.revision].join("  ·  ")));
    for(const i of individuals)list.append(el("li",["个体",i.individual_id.slice(0,8),i.event_count+" 条入选事件","版本 "+i.revision].join("  ·  ")));
    for(const e of events){
      const recorded=e.actual_at?new Date(e.actual_at).toLocaleString("zh-CN",{hour12:false}):"未填实际时间";
      list.append(el("li",[labels[e.kind]||"事件",observationLabels[e.data?.safe?.status],recorded,
        "个体 "+e.individual_id.slice(0,8),"事件 "+e.event_id.slice(0,8),"版本 "+e.revision].filter(Boolean).join("  ·  ")));
    }
    target.append(list);
    const raw=el("details","");raw.append(el("summary","查看结构化来源"),el("pre",JSON.stringify(value,null,2)));target.append(raw);
  }
  let historyTicket=0,historyRows=[];
  function resetHistory(){
    ++historyTicket;historyRows=[];
    byId("pwb-history").open=false;
    byId("pwb-history-list").replaceChildren();
    byId("pwb-history-version").replaceChildren();
    byId("pwb-history-output").replaceChildren();
  }
  function showVersion(){
    const row=historyRows.find(r=>String(r.revision)===byId("pwb-history-version").value);
    if(row&&row.snapshot.id===byId("pwb-history-list").value&&row.snapshot.project_id===state.detail?.project.id)
      renderReport(byId("pwb-history-output"),row.snapshot.preview);
  }
  async function openHistory(reload){
    const serial=state.serial,id=state.detail?.project.id,ticket=++historyTicket;
    const list=byId("pwb-history-list"),versions=byId("pwb-history-version"),target=byId("pwb-history-output");
    const current=()=>ticket===historyTicket&&state.serial===serial&&state.detail?.project.id===id&&byId("pwb-history").open;
    historyRows=[];versions.replaceChildren();if(reload)list.replaceChildren();
    target.textContent=id?"正在读取本机记录…":"请先选择课题。";
    if(!id)return;
    try{
      if(reload){
        const {reviews}=await api("/api/project-workbench/review/list?project_id="+id);
        if(!current())return;
        for(const r of reviews)list.append(new Option(new Date(r.updated_at).toLocaleString("zh-CN",{hour12:false})+" · "+r.id.slice(0,8),r.id));
      }
      const selected=list.value;
      if(!selected){target.textContent="还没有已保存的复盘。";return;}
      const data=await api("/api/project-workbench/review/detail",{id:selected});
      if(!current()||list.value!==selected)return;
      if(data.review.project_id!==id||data.review.id!==selected)throw Error("复盘不属于当前课题。");
      historyRows=data.versions.filter(v=>v.snapshot.project_id===id&&v.snapshot.id===selected);
      for(const v of historyRows)versions.append(new Option("版本 "+v.revision,String(v.revision)));
      if(historyRows.length)showVersion();else target.textContent="没有可读的版本。";
    }catch(e){if(current())target.textContent=e.message}
  }
  let reviewTicket=0;
  async function reviewAction(save){
    if(!state.detail||state.working||(save&&!state.review))return;
    const rangeError=period.reviewDates.error();
    if(rangeError){invalidateReview(rangeError);return;}
    const project=state.detail.project,serial=state.serial,review=state.review;
    state.reviewSelection=collectSelection();
    const selectionKey=JSON.stringify(state.reviewSelection),ticket=++reviewTicket;
    const report=byId("pwb-review-preview-output"),message=byId("pwb-review-state");
    if(!Object.values(state.reviewSelection).some(ids=>ids.length)){
      invalidateReview("请先勾选本次要整理的实验、个体或事件。");return;
    }
    if(!save){state.review=null;report.textContent="正在核对来源…";byId("pwb-review-save").disabled=true;}
    const payload={project_id:project.id,project_revision:project.revision,...state.reviewSelection};
    if(save){
      payload.sources=review.sources;
      if(review.id){payload.id=review.id;payload.revision=review.revision;}
    }
    message.textContent=save?"正在保存本机复盘版本…":"正在本机生成预览…";
    if(save)disableForm(true);
    try{
      const response=await api("/api/project-workbench/review/"+(save?"save":"preview"),payload);
      if(ticket!==reviewTicket||serial!==state.serial||JSON.stringify(collectSelection())!==selectionKey)return;
      if(!save)assertProject(response,project.id,project.revision,serial);
      const result=save?response.review:response;
      if(result.preview?.project.project_id!==project.id||(save&&(result.project_id!==project.id||(review.id&&review.id!==result.id))))throw Error("复盘对象与响应不一致。");
      state.review={id:result.id,revision:result.revision,sources:payload.sources||response.sources};
      state.reviewNotice="";renderReport(report,result.preview);
      byId("pwb-review-save").disabled=false;
      message.textContent=save?"已保存本机复盘版本 "+result.revision+"，未上传。":"预览已生成，仍未上传。";
      if(save)resetHistory();
    }catch(error){
      if(ticket===reviewTicket&&serial===state.serial&&JSON.stringify(collectSelection())===selectionKey)invalidateReview(error.message);
    }finally{if(save)disableForm(false)}
  }
  function leavePage() {
    state.serial++;
    state.projectDirty=false;state.childDirty=state.eventDirty=state.individualDirty=false;state.working=false;
    page.inert=false;page.hidden=true;
  }
  async function open({projectId,section="overview"}={}) {
    if(!page.hidden && (!projectId || projectId===state.detail?.project.id)) {
      window.ColorLensFlow.setTab(section);
      return true;
    }
    if(!await window.ColorLensNotebook.enterTool("project-workbench"))return false;
    disableForm(true);
    resetIndividual();resetEvent();
    state.projectDirty=false;state.childDirty=state.eventDirty=state.individualDirty=false;state.detail=null;
    state.projectId=projectId||window.ColorLensFlow?.preferredProject()||"";
    state.review=null;state.reviewNotice="";state.reviewSelection={entry_ids:[],individual_ids:[],event_ids:[]};
    window.ColorLensFlow.setTab(section);
    try {
      const loaded=await loadOverview(!state.projectId && !window.ColorLensNotebook.getEntry());
      if(!loaded||page.hidden)return false;
      if(projectId && projectId!==state.detail?.project?.id)throw new Error("课题已失效，请重新选择。");
      return true;
    }catch(error){if(!page.hidden){state.detail=null;renderDetail();fail(error);}return false;}
    finally{disableForm(false);}
  }
  async function observe(record) {
    if(!state.detail||hasDirtyInput()||state.working)throw new Error("请先选择课题并保存当前修改。");
    const {detail,serial}=state;
    await window.ColorLensObservations.open({detail,editId:record?.id,entryId:record?.data.entry_id||window.ColorLensNotebook.getEntry()?.id||"",onSaved:async()=>{
      if(!page.hidden && state.serial===serial && state.detail?.project.id===detail.project.id){
        disableForm(true);try{await loadProject(detail.project.id);}finally{disableForm(false);}
      }
    }});
  }
  function run(operation) {return Promise.resolve().then(operation).catch(fail);}
  function init() {
    const nav=byId("nav-project-workbench");nav.onclick=()=>run(open);
    byId("pwb-project-select").onchange=()=>run(()=>switchProject(byId("pwb-project-select").value));
    byId("pwb-new-project").onclick=()=>run(createProject);
    byId("pwb-project-form").onsubmit=event=>{event.preventDefault();run(()=>saveProject(event))};
    byId("pwb-entry-link").onclick=()=>run(()=>{const id=byId("pwb-entry-select").value;if(!id)throw new Error("请选择要关联的实验记录。");return linkEntry(id,"link");});
    byId("pwb-individual-form").onsubmit=event=>{event.preventDefault();run(()=>saveIndividual(event))};
    byId("pwb-event-form").onsubmit=event=>{event.preventDefault();run(()=>saveEvent(event))};
    for(const [kind,reset] of [["individual",resetIndividual],["event",resetEvent]])byId("pwb-"+kind+"-reset").onclick=()=>run(async()=>{
      const ticket=state.serial;
      if(state[kind+"Dirty"]&&!await window.ColorLensNotebook.confirmAction("清空表单","本次表单未保存的修改将被清空。"))return;
      if(ticket!==state.serial)return;
      reset();window.ColorLensFlow.sync();
    });
    byId("pwb-review-preview").onclick=()=>run(()=>reviewAction(false));
    byId("pwb-review-save").onclick=()=>run(()=>reviewAction(true));
    byId("pwb-history").ontoggle=()=>{if(byId("pwb-history").open)openHistory(true);else ++historyTicket};
    byId("pwb-history-list").onchange=()=>openHistory(false);
    byId("pwb-history-version").onchange=showVersion;
    for(const id of ["pwb-project-title","pwb-project-objective","pwb-project-plan","pwb-project-stage","pwb-project-tags"]) for(const type of ["input","change"]) byId(id).addEventListener(type,setProjectDirty);
    for(const id of ["pwb-individual-label","pwb-individual-species","pwb-individual-group","pwb-individual-sample","pwb-individual-metadata","pwb-event-individual","pwb-event-kind","pwb-event-planned","pwb-event-actual","pwb-event-sample","pwb-event-data","pwb-individual-note","pwb-event-note"]) for(const type of ["input","change"]) byId(id).addEventListener(type,setChildDirty);
    byId("pwb-observe").onclick=()=>run(observe);
    byId("pwb-switch").onclick=()=>window.ColorLensFlow.choose();
    window.addEventListener("beforeunload",event=>{if(hasDirtyInput()||state.working){event.preventDefault();event.returnValue="";}});
  }
  document.addEventListener("DOMContentLoaded",init);
  window.ColorLensProjectWorkbench={open,mayLeave,leave:leavePage,hasDirtyInput,detail:()=>page.hidden?null:state.detail};
})();

