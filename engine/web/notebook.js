"use strict";

(() => {
  const notes = {entry: null, dirty: false, generation: 0, saving: null, timer: null, working: false, status: "", offset: 0, total: 0, historyOffset: 0, historyTotal: 0, listRequest: 0, analysisOwner: null, attachment: null, bodyFormat: null, bodyCursor: null};
  const fields = ["title", "date", "operator", "project", "kind", "template", "body", "purpose", "materials", "procedure", "results", "discussion"];
  const kinds = {course: "课程实验", research: "课题研究", general: "其他实验"};
  let navigation;
  let creatingNote = false;
  let viewRevision = 0;
  let pageLoad;
  let currentRoute = "notebook";
  const run = (operation) => Promise.resolve().then(operation).catch((error) => toast(error.message, true));
  const localDate = () => new Intl.DateTimeFormat("en-CA", {timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit"}).format(new Date());
  const stamp = (value) => Number.isNaN(Date.parse(value)) ? String(value) : new Date(value).toLocaleString("sv-SE", {timeZone: "Asia/Shanghai", hour12: false});
  const writable = () => notes.entry && !notes.entry.deleted && notes.entry.data.status === "draft";

  function workspaceForName(name) {
    return {
      samples: window.ColorLensSamples,
      inventory: window.ColorLensInventory,
      equipment: window.ColorLensEquipment,
      "project-workbench": window.ColorLensProjectWorkbench
    }[name] || null;
  }

  function workspaceForRoute(route) {
    return workspaceForName(String(route || "").split("/")[0]);
  }

  function rejectHashNavigation(ticket) {
    if (ticket.fromHash) setRoute(currentRoute);
  }

  async function prepareNavigation(targetName, ticket) {
    const currentWorkspace = workspaceForName(document.documentElement.dataset.workspaceView) || workspaceForRoute(currentRoute);
    if (currentWorkspace) {
      const guard = currentWorkspace.mayLeave || currentWorkspace.mayReplace;
      if (guard && !await guard()) {
        rejectHashNavigation(ticket);
        return false;
      }
      if (!ticket.current()) return false;
    }

    const plateReview = window.ColorLensPlateReview;
    if (plateReview?.isOpen?.()) {
      if (plateReview.mayLeave && !await plateReview.mayLeave()) {
        rejectHashNavigation(ticket);
        return false;
      }
      if (!ticket.current()) return false;
    }

    const targetWorkspace = workspaceForName(targetName);
    if (targetWorkspace && targetWorkspace !== currentWorkspace) {
      const guard = targetWorkspace.mayLeave || targetWorkspace.mayReplace;
      if (guard && !await guard()) {
        rejectHashNavigation(ticket);
        return false;
      }
      targetWorkspace.leave?.();
    }
    return ticket.current();
  }

  // Reserve the navigation before any await. A shared save still belongs to
  // the old editor, but only the latest request may replace it or take focus.
  function beginNavigation(fromHash = false) {
    if (!fromHash && navigation?.fromHash && navigation.current()) setRoute(currentRoute);
    const ticket = {
      fromHash, hash: location.hash,
      current: () => navigation === ticket && location.hash === ticket.hash,
      onError: (error) => {if (ticket.current()) throw error;},
    };
    navigation = ticket;
    return ticket;
  }

  function setRoute(route) {
    currentRoute = route;
    if (location.hash === "#" + route) return;
    window.history[navigation.fromHash ? "replaceState" : "pushState"](null, "", "#" + route);
    navigation.hash = location.hash;
  }

  function readForm() {
    const data = Object.fromEntries(fields.map((key) => [key, byId(`note-${key}`).value]));
    data.body = bodyContent();
    Object.assign(data, window.ColorLensTemplates.readNote(notes.entry));
    if (notes.bodyFormat) data.body_format = notes.bodyFormat;
    data.tags = byId("note-tags").value.split(/[,，]/).map((tag) => tag.trim()).filter(Boolean);
    data.status = notes.entry?.data.status || "draft";
    data.event_draft = byId("note-event-text").value;
    return data;
  }

  function bodyContent() {
    return [...byId("note-rich-body").children].map((element) => element.matches("textarea") ? element.value : `[[colorlens-image:${element.dataset.inlineImage}]]`).join("");
  }

  function growBodyText(element) {
    element.style.height = "auto";
    const minimum = byId("note-rich-body").classList.contains("has-images") ? 60 : 260;
    element.style.height = `${Math.max(minimum, element.scrollHeight)}px`;
  }

  function rememberBodyCursor(event) {
    const element = event.target;
    if (element.matches(".note-body-text")) notes.bodyCursor = {element, position: element.selectionStart};
  }

  function bodyText(text, first = false) {
    const element = document.createElement("textarea");
    element.className = "note-body-text";
    if (first) element.id = "note-body";
    element.rows = 2;
    element.maxLength = 100000;
    element.value = text;
    element.placeholder = first ? "写下实验计划与观察，可在文字中插入图片…" : "在图片后继续记录…";
    element.setAttribute("aria-label", first ? "实验笔记正文" : "图片后的正文文字");
    element.disabled = !writable() || notes.working;
    return element;
  }

  function bodyImage(attachmentId) {
    const attachment = notes.entry.attachments.find((item) => item.id === attachmentId);
    const figure = document.createElement("figure");
    figure.className = "note-inline-image";
    figure.dataset.inlineImage = attachmentId;
    const image = document.createElement("img");
    image.src = "/api/notebook/preview/" + attachmentId;
    image.alt = attachment?.filename || "正文图片";
    image.loading = "lazy";
    const caption = document.createElement("figcaption");
    const name = document.createElement("span");
    name.textContent = attachment?.filename || "图片附件不可用，请检查原始资料";
    const actions = document.createElement("span");
    const download = document.createElement("a");
    download.href = "/api/notebook/attachment/" + attachmentId;
    download.download = "";
    download.textContent = "下载原图";
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "text-button";
    remove.dataset.removeInline = attachmentId;
    remove.textContent = "移出正文";
    remove.disabled = !writable() || notes.working;
    image.addEventListener("error", () => {name.textContent = "图片预览失败，请检查原始附件或备份。";});
    actions.append(download, remove);
    caption.append(name, actions);
    figure.append(image, caption);
    return figure;
  }

  function renderBody() {
    const root = byId("note-rich-body");
    const data = notes.entry.data;
    notes.bodyFormat = data.body_format || null;
    notes.bodyCursor = null;
    const parts = notes.bodyFormat ? data.body.split(/\[\[colorlens-image:([0-9a-f]{32})\]\]/g) : [data.body];
    root.replaceChildren(...parts.map((part, index) => index % 2 ? bodyImage(part) : bodyText(part, index === 0)));
    root.classList.toggle("has-images", parts.length > 1);
    requestAnimationFrame(() => root.querySelectorAll("textarea").forEach(growBodyText));
  }

  function insertBodyImage(attachmentId, dirty = true) {
    if (!writable() || dirty && notes.working) throw new Error("记录只读或正在保存，请先恢复编辑。");
    const root = byId("note-rich-body");
    if (root.querySelectorAll("figure").length >= 50) throw new Error("每条正文最多插入 50 张图片。");
    const attachment = notes.entry.attachments.find((item) => item.id === attachmentId && /\.(jpe?g|png|webp)$/i.test(item.filename));
    if (!attachment) throw new Error("请插入本条实验中的 JPEG、PNG 或 WebP 图片。");
    const cursor = notes.bodyCursor;
    const target = cursor?.element && root.contains(cursor.element) ? cursor.element : root.lastElementChild;
    const position = cursor?.element === target ? Math.min(cursor.position, target.value.length) : target.value.length;
    const following = bodyText(target.value.slice(position));
    target.value = target.value.slice(0, position);
    target.after(bodyImage(attachmentId), following);
    root.classList.add("has-images");
    notes.bodyFormat = "inline-images-v1";
    notes.bodyCursor = {element: following, position: 0};
    root.querySelectorAll("textarea").forEach(growBodyText);
    if (!notes.working) {following.focus(); following.setSelectionRange(0, 0);}
    if (dirty) markDirty();
  }

  async function uploadBodyImages(files) {
    if (!files.length || notes.working || !writable()) return;
    if (files.some((file) => !/\.(jpe?g|png|webp)$/i.test(file.name) || !file.size || file.size > 20 * 1024 * 1024)) throw new Error("正文图片请选择 20 MB 以内的 JPEG、PNG 或 WebP 文件。");
    if (byId("note-rich-body").querySelectorAll("figure").length + files.length > 50) throw new Error("每条正文最多插入 50 张图片。");
    const entryId = notes.entry.id;
    const ticket = navigation;
    await flush();
    if (notes.entry?.id !== entryId || notes.working || !writable()) return;
    notes.working = true;
    lockEditor();
    let inserted = 0;
    try {
      for (const file of files) {
        saveStatus(`正在保留原图并插入 ${inserted + 1}/${files.length}…`, false, "working");
        notes.entry = await api("/api/notebook/attach", {id: notes.entry.id, revision: notes.entry.revision, filename: file.name, data: await fileBase64(file)});
        const attachment = notes.entry.attachments[notes.entry.attachments.length - 1];
        insertBodyImage(attachment.id, false);
        inserted += 1;
      }
    } catch (error) {
      if (!inserted) saveStatus("图片未插入，正文保留 · " + error.message, true);
      throw error;
    } finally {
      notes.working = false;
      byId("note-inline-files").value = "";
      renderRelated();
      if (inserted) {
        markDirty();
        await flush();
        if (ticket.current() && notes.entry?.id === entryId) notes.bodyCursor?.element.focus();
      }
    }
  }

  function saveStatus(text, error = false, phase = "saved") {
    const status = byId("note-save-state");
    status.dataset.phase = error ? "error" : phase;
    if (status.textContent !== text) status.textContent = text;
    status.classList.toggle("save-error", error);
  }

  function bodyPreview(data) {
    return data.body_format ? data.body.replace(/\[\[colorlens-image:[0-9a-f]{32}\]\]/g, " [图片] ") : data.body;
  }

  function structuredVisibility() {
    byId("note-structured").hidden = byId("note-template").value !== "report" && !["purpose", "materials", "procedure", "results", "discussion"].some((key) => byId(`note-${key}`).value);
  }

  function markDirty() {
    if (!writable()) return;
    notes.generation += 1;
    notes.dirty = true;
    saveStatus("有未保存的修改…", false, "pending");
    structuredVisibility();
    clearTimeout(notes.timer);
    notes.timer = setTimeout(() => run(flush), 700);
  }

  async function flush() {
    clearTimeout(notes.timer);
    if (notes.saving) return notes.saving;
    if (!notes.dirty || !notes.entry) return;
    const entryId = notes.entry.id;
    notes.saving = (async () => {
      while (notes.dirty && notes.entry?.id === entryId) {
        const generation = notes.generation;
        const request = {id: entryId, revision: notes.entry.revision, data: readForm()};
        saveStatus("正在保存到本机…", false, "working");
        let entry;
        try {
          const saved = await api("/api/notebook/save", request);
          if (saved.id !== entryId) throw new Error("保存回执的实验编号不符。");
          entry = saved;
        } catch (error) {
          // A lost response may follow a committed save; compare every normalized field before acknowledging it.
          try {
            const current = await api("/api/notebook/entry/" + entryId);
            if (current.id === entryId && window.ColorLensCloud.notebookDataMatches(current, request.data)) entry = current;
          } catch {}
          if (!entry) {
            if (notes.entry?.id === entryId) saveStatus("未保存，请勿关闭 · " + error.message, true);
            throw error;
          }
        }
        if (notes.entry?.id !== entryId) return;
        notes.entry = entry;
        if (notes.generation === generation) notes.dirty = false;
        saveStatus(notes.dirty ? "正在保存后续修改…" : `已保存 · ${stamp(entry.updated_at).slice(11)} · 版本 ${entry.revision}`, false, notes.dirty ? "working" : "saved");
        byId("note-editor-heading").textContent = entry.data.title;
      }
    })().finally(() => {notes.saving = null;});
    return notes.saving;
  }

  function lockEditor() {
    const locked = !writable() || notes.working;
    byId("note-form").querySelectorAll("input,select,textarea").forEach((element) => {element.disabled = locked;});
    for (const key of ["note-event-text", "note-add-event", "note-upload", "note-insert-image", "note-open-analysis", "note-complete", "note-save-now"]) byId(key).disabled = locked;
    byId("note-rich-body").querySelectorAll("button").forEach((button) => {button.disabled = locked;});
    for (const key of ["note-back", "note-new", "note-reopen", "note-duplicate", "note-trash", "note-recover", "note-export", "note-print"]) byId(key).disabled = notes.working;
    byId("note-lock-notice").hidden = writable();
    byId("note-lock-notice").textContent = notes.entry?.deleted ? "这条实验在回收站中，附件和历史仍然保留。恢复后可继续使用。" : "记录已完成，当前内容只读。需要补充时点击“添加修订”，填写原因后继续编辑；旧版本保留。";
    byId("note-complete").hidden = !writable();
    byId("note-reopen").hidden = !notes.entry || Boolean(notes.entry.deleted) || notes.entry.data.status !== "complete";
    byId("note-recover").hidden = !notes.entry?.deleted;
    byId("note-trash").hidden = Boolean(notes.entry?.deleted);
    byId("note-status-badge").textContent = notes.entry?.deleted ? "回收站" : notes.entry?.data.status === "complete" ? "已完成" : "进行中";
    document.querySelectorAll(".note-use-attachment").forEach((button) => {button.disabled = locked;});
    document.querySelectorAll(".note-insert-attachment").forEach((button) => {button.disabled = locked;});
  }

  function renderRelated() {
    if (!notes.entry) return;
    const entry = notes.entry;
    byId("note-attachment-count").textContent = entry.attachments.length;
    byId("note-attachments").innerHTML = entry.attachments.length ? entry.attachments.map((item) => {
      const photo = /\.(jpe?g|png|webp)$/i.test(item.filename);
      const csv = /\.csv$/i.test(item.filename);
      return `<article class="note-attachment">${photo ? `<a href="/api/notebook/attachment/${item.id}" download aria-label="下载 ${escapeHtml(item.filename)}"><img src="/api/notebook/preview/${item.id}" loading="lazy" alt="${escapeHtml(item.filename)}"></a>` : '<div class="attachment-file-icon" aria-hidden="true">▤</div>'}<div><strong title="${escapeHtml(item.filename)}">${escapeHtml(item.filename)}</strong><small>${(item.size / 1024).toFixed(1)} KB · SHA-256 校验</small><div class="attachment-actions"><a href="/api/notebook/attachment/${item.id}" download>下载原件</a>${photo || csv ? `<button class="text-button note-use-attachment" data-attachment="${item.id}" data-photo="${photo}">${photo ? "用于照片比较" : "用于读数整理"} ↗</button>` : ""}</div></div></article>`;
    }).join("") : '<div class="note-side-empty">还没有附件。<br>原始资料可以边做实验边补充。</div>';
    byId("note-attachments").querySelectorAll(".note-attachment").forEach((article, index) => {
      if (!/\.(jpe?g|png|webp)$/i.test(entry.attachments[index].filename)) return;
      const button = document.createElement("button");
      button.type = "button";
      button.className = "text-button note-insert-attachment";
      button.dataset.inlineAttachment = entry.attachments[index].id;
      button.textContent = "插入正文";
      article.querySelector(".attachment-actions").append(button);
    });
    byId("note-events").innerHTML = entry.events.length ? entry.events.map((event) => `<li><time>${escapeHtml(stamp(event.created_at))}</time><p>${escapeHtml(event.text)}</p></li>`).join("") : '<li class="timeline-empty">还没有过程记录。记录实际操作、观察与偏差，让结果有迹可循。</li>';
    byId("note-analyses").innerHTML = entry.analyses.length ? entry.analyses.map((item) => `<article class="note-analysis" data-analysis="${escapeHtml(item.record_id)}"><strong>分析快照</strong><small>${escapeHtml(item.record_id)}</small><span class="analysis-integrity">正在校验…</span><div><button class="text-button note-restore-analysis" data-record="${escapeHtml(item.record_id)}">查看记录</button><a href="/api/download/${escapeHtml(item.record_id)}" download>下载 ZIP（可选）</a></div></article>`).join("") : '<div class="note-side-empty">分析不是必填项。<br>没有数据也可以先记下实验。</div>';
    for (const item of entry.analyses) {
      api("/api/notebook/analysis/" + item.record_id).then((summary) => {
        if (notes.entry?.id !== entry.id) return;
        const row = [...byId("note-analyses").querySelectorAll("[data-analysis]")].find((element) => element.dataset.analysis === item.record_id);
        if (!row) return;
        row.querySelector("strong").textContent = summary.assay_name || (summary.analysis_type === "instrument" ? "仪器读数整理" : "照片颜色比较");
        row.querySelector(".analysis-integrity").textContent = summary.simulated ? "模拟数据 · 校验通过" : "用户输入数据 · 校验通过";
        row.querySelector(".analysis-integrity").classList.toggle("simulated", summary.simulated);
      }).catch(() => {
        const row = [...byId("note-analyses").querySelectorAll("[data-analysis]")].find((element) => element.dataset.analysis === item.record_id);
        if (row && notes.entry?.id === entry.id) row.querySelector(".analysis-integrity").textContent = "校验失败，请核对本机快照或备份";
      });
    }
    lockEditor();
  }

  function renderEditor() {
    const entry = notes.entry;
    for (const key of fields) byId(`note-${key}`).value = entry.data[key];
    byId("note-tags").value = entry.data.tags.join(", ");
    byId("note-editor-heading").textContent = entry.data.title;
    byId("note-editor-provenance").textContent = `创建于 ${stamp(entry.created_at)} · 记录 ${entry.id.slice(0, 8)}`;
    byId("note-editor-provenance").title = entry.id;
    byId("note-event-text").value = entry.data.event_draft || "";
    renderBody();
    window.ColorLensTemplates.renderNote(entry);
    window.ColorLensSamples.renderNote(entry);
    structuredVisibility();
    renderRelated();
    saveStatus(`已保存到本机 · 版本 ${entry.revision}`);
  }

  function view(name) {
    if(name!=='analysis') window.ColorLensLesson?.leaveForNavigation();
    for (const [route, workspace] of Object.entries({samples:window.ColorLensSamples, inventory:window.ColorLensInventory, equipment:window.ColorLensEquipment})) {
      if (name !== route) workspace?.leave?.();
    }
    if (name !== "project-workbench") window.ColorLensProjectWorkbench?.leave?.();
    if (name !== "plate-review") window.ColorLensPlateReview?.leave?.();
    pageLoad?.abort();
    viewRevision++;
    byId("workspace-load-status").hidden = true;
    const sections = {"project-workbench":"project-workbench-page","plate-review":"plate-review-page",notebook: "notebook-view", analysis: "analysis-view", templates: "templates-page", samples: "samples-page", inventory: "inventory-page", equipment: "equipment-page", snapshots: "records-dialog", snapshot: "analysis-record-view", backup: "note-backup-dialog", guide: "notebook-guide-dialog", settings: "research-settings"};
    for (const [route, identifier] of Object.entries(sections)) byId(identifier).hidden = name !== route;
    if (name !== "snapshot") window.ColorLensCloud.closeRecord();
    if (name !== "snapshots") window.ColorLensSnapshotLibrary?.clear();
    const labels = {"project-workbench":"课题工作台","plate-review":"排板与复核",glasses: "眼镜采集", analysis: "分析工具", templates: "实验模板", samples: "样本与冻存", inventory: "库存与采购", equipment: "设备与预约", snapshots: "分析快照", snapshot: "分析快照 · 查看记录", backup: "数据与备份", guide: "使用指南"};
    byId("page-location").textContent = name === "ai" ? "AI 科研助手" : name === "settings" ? "系统设置" : labels[name] || (notes.entry && !byId("notebook-editor").hidden ? "实验笔记" : "工作台");
    document.documentElement.dataset.workspaceView = name;
    const navigation = {notebook: "nav-notebook", analysis: "nav-workbench", templates: "nav-templates", samples: "nav-samples", inventory: "nav-inventory", equipment: "nav-equipment", snapshots: "nav-archive", backup: "nav-backup", guide: "nav-guide"};
    for (const [route, identifier] of Object.entries(navigation)) {
      const active = route === name || route === "snapshots" && name === "snapshot";
      byId(identifier).classList.toggle("active", active);
      if (active) byId(identifier).setAttribute("aria-current", "page"); else byId(identifier).removeAttribute("aria-current");
    }
    document.querySelectorAll(".mobile-nav [data-view]").forEach((button) => {
      const active = button.dataset.view === name || button.dataset.view === "snapshots" && name === "snapshot";
      if (active) button.setAttribute("aria-current", "page"); else button.removeAttribute("aria-current");
    });
    window.scrollTo({top: 0});
    if (name === "analysis") requestAnimationFrame(drawCanvas);
    const section = name === "notebook" ? byId(notes.entry ? "notebook-editor" : "notebook-dashboard") : byId(sections[name]);
    const heading = section.querySelector("h1, h2") || section;
    heading.tabIndex = -1;
    heading.focus({preventScroll:true});
    window.ColorLensResearch?.updateNavigation();
  }

  // Reserve the same navigation ticket as the notebook, before waiting for any save.
  async function enterTool(name) {
    if (!["project-workbench","plate-review"].includes(name)) return false;
    const ticket = beginNavigation();
    if (notes.working || !await prepareNavigation(name,ticket)) return false;
    await flush().catch(ticket.onError);
    if (!ticket.current() || notes.working || notes.dirty) return false;
    setRoute(name);
    view(name);
    return true;
  }

  async function enterPage(name, recordId, snapshotId, ticket = beginNavigation()) {
    if (["ai", "teams", "collaboration", "glasses"].includes(name)) throw new Error("此功能在网页版提供。");
    if (!await prepareNavigation(name, ticket)) return {};
    await flush().catch(ticket.onError);
    if (!ticket.current()) return {};
    if (name === "ai" && recordId && snapshotId) setRoute("ai/" + recordId + "/" + snapshotId);
    else setRoute(name === "snapshot" ? "snapshot/" + recordId : ["ai", "glasses", "samples", "inventory", "equipment", "collaboration"].includes(name) && recordId ? name + "/" + recordId : name);
    view(name);
    pageLoad = new AbortController();
    return {loaded: loadPageWithFeedback(name, recordId, snapshotId, pageLoad.signal)};
  }

  async function openPage(name, recordId, snapshotId) {
    const {loaded} = await enterPage(name, recordId, snapshotId);
    await loaded;
  }

  async function loadPageWithFeedback(name, recordId, snapshotId, signal) {
    const ticket = viewRevision;
    const feedback = byId("workspace-load-status");
    const message = byId("workspace-load-message");
    const retry = byId("workspace-retry");
    const label = byId("page-location").textContent;
    const loading = setTimeout(() => {
      if (ticket !== viewRevision || name === "snapshots" || name === "backup") return;
      message.textContent = "正在读取" + label + "…";
      retry.hidden = true;
      feedback.hidden = false;
    }, 250);
    try {
      await loadPage(name, recordId, snapshotId, signal);
      if (ticket === viewRevision) feedback.hidden = true;
    } catch (error) {
      if (ticket !== viewRevision) return;
      message.textContent = label + "未能载入。" + error.message;
      retry.hidden = false;
      retry.onclick = () => run(() => openPage(name, recordId, snapshotId));
      feedback.hidden = false;
    } finally {
      clearTimeout(loading);
    }
  }

  async function loadPage(name, recordId, snapshotId, signal) {
    if (name === "snapshots") await loadRecordList();
    else if (name === "backup") {
      await window.ColorLensCloud.loadStorage();
    } else if (name === "snapshot") await window.ColorLensCloud.openRecord(recordId);
    else if (name === "templates") await window.ColorLensTemplates.open();
    else if (name === "samples") await window.ColorLensSamples.open(recordId, signal);
    else if (name === "inventory") await window.ColorLensInventory.open(recordId, signal);
    else if (name === "equipment") await window.ColorLensEquipment.open(recordId, signal);
  }

  function emptyList(query) {
    const filtered = ["q", "project", "kind", "status"].some(key => query.get(key));
    if (filtered) return '<div class="notebook-empty"><h3>没有找到符合条件的实验</h3><p>试试其他关键词，或清除筛选查看全部记录。</p><button type="button" class="button secondary" id="note-clear-filters">清除筛选</button></div>';
    if (notes.status === "trash") return '<div class="notebook-empty"><h3>回收站是空的</h3><p>移入回收站的记录会显示在这里。</p></div>';
    return '<div class="notebook-empty"><h3>还没有实验记录</h3><p>新建实验后，可以写笔记、插入照片和保存分析。</p><button type="button" class="button secondary" id="note-empty-new" data-optic="create">新建实验记录</button></div>';
  }

  function renderDashboardActivity(entries, message) {
    const panel = document.querySelector(".dashboard-activity");
    if (!panel) return;
    const list = panel.querySelector(".dashboard-timeline");
    const state = panel.querySelector(".dashboard-activity-message");
    const rows = entries.slice(0, 4).map(entry => {
      const item = document.createElement("li");
      const action = document.createElement("button");
      action.type = "button";
      action.className = "dashboard-timeline-action";
      action.dataset.status = entry.data.status;
      const title = document.createElement("strong");
      title.textContent = entry.data.title;
      const detail = document.createElement("span");
      const date = document.createElement("time");
      if (!Number.isNaN(Date.parse(entry.updated_at))) {
        date.dateTime = entry.updated_at;
        date.textContent = stamp(entry.updated_at).slice(0, 16);
      }
      const status = document.createElement("span");
      status.textContent = entry.data.status === "complete" ? "已完成" : "进行中";
      detail.append(date, status, "记录 " + entry.id.slice(0, 8));
      action.title = entry.id;
      action.append(title, detail);
      action.onclick = () => run(() => openEntry(entry.id));
      item.append(action);
      return item;
    });
    list.replaceChildren(...rows);
    list.hidden = !rows.length;
    state.hidden = Boolean(rows.length);
    state.textContent = message;
  }

  async function listNotes() {
    const serial = ++notes.listRequest;
    const list = byId("note-list"), summary = byId("note-list-summary");
    const query = new URLSearchParams({q: byId("note-search").value.trim(), project: byId("note-project-filter").value, kind: byId("note-kind-filter").value, status: notes.status === "trash" ? "" : notes.status, trash: notes.status === "trash" ? "1" : "0", offset: String(notes.offset)});
    const unfiltered = !notes.offset && !notes.status && !["q", "project", "kind"].some(key => query.get(key));
    list.setAttribute("aria-busy", "true");
    summary.textContent = "正在读取实验记录…";
    if (!list.querySelector("[data-entry]")) list.replaceChildren(byId("workspace-loading-rows").content.cloneNode(true));
    let result;
    try {
      result = await api("/api/notebook?" + query);
    } catch (error) {
      if (serial !== notes.listRequest) return;
      summary.textContent = "记录列表读取失败";
      byId("note-recent").hidden = true;
      byId("note-prev").parentElement.hidden = true;
      list.innerHTML = '<div class="notebook-empty"><h3>暂时无法读取记录</h3><p></p><button type="button" class="button secondary" id="note-list-retry">重新读取</button></div>';
      list.querySelector("p").textContent = error.message;
      if (unfiltered) renderDashboardActivity([], "暂时无法读取近期更新。");
      return;
    } finally {
      if (serial === notes.listRequest) list.removeAttribute("aria-busy");
    }
    if (serial !== notes.listRequest) return;
    if (notes.offset > 0 && notes.offset >= result.total) {
      notes.offset = Math.floor(Math.max(0, result.total - 1) / 40) * 40;
      return listNotes();
    }
    if (unfiltered) renderDashboardActivity(result.entries, "更新的实验将显示在这里。");
    const recent = unfiltered && result.entries.find(entry => entry.data.status === "draft");
    const recentOpen = byId("note-recent-open");
    byId("note-recent").hidden = !recent;
    recentOpen.onclick = recent ? () => run(() => openEntry(recent.id)) : null;
    recentOpen.title = recent ? recent.id : "";
    byId("note-recent-title").textContent = recent ? recent.data.title : "";
    byId("note-recent-meta").textContent = recent ? [recent.data.date, recent.data.project || kinds[recent.data.kind], "记录 " + recent.id.slice(0, 8)].filter(Boolean).join(" · ") : "";
    notes.total = result.total;
    for (const [id, count] of [["note-total", result.counts.total], ["note-drafts", result.counts.draft], ["note-completed", result.counts.complete]]) {
      const metric = byId(id);
      if (metric.textContent === String(count)) continue;
      metric.textContent = count;
      showArrival(metric);
    }
    const progress = document.querySelector(".dashboard-progress-track");
    if (progress) {
      progress.style.setProperty("--dashboard-complete", result.counts.total ? result.counts.complete / result.counts.total : 0);
      progress.toggleAttribute("data-has-experiments", result.counts.total > 0);
    }
    const project = byId("note-project-filter").value;
    byId("note-project-filter").innerHTML = '<option value="">全部课程与课题</option>' + result.projects.map((item) => `<option>${escapeHtml(item)}</option>`).join("");
    byId("note-project-filter").value = project;
    byId("note-project-options").innerHTML = result.projects.map((item) => `<option value="${escapeHtml(item)}"></option>`).join("");
    summary.textContent = `${result.total} 条${notes.status === "trash" ? "回收站" : ""}记录`;
    byId("note-list").innerHTML = result.entries.length ? result.entries.map((entry) => `<button class="notebook-entry-row" data-entry="${entry.id}"><span class="entry-symbol" aria-hidden="true">${entry.data.kind === "research" ? "⌘" : "▤"}</span><span class="entry-row-main"><span class="entry-row-title">${escapeHtml(entry.data.title)}</span><span class="entry-row-description">${escapeHtml((bodyPreview(entry.data) || entry.data.purpose || "还没有正文，可以从计划或一个观察开始。").replace(/\s+/g, " ").slice(0, 100))}</span><span class="entry-row-tags">${entry.data.tags.slice(0, 4).map((tag) => `<span>${escapeHtml(tag)}</span>`).join("")}</span></span><span class="entry-row-meta"><span>${escapeHtml(entry.data.project || kinds[entry.data.kind])}</span><small>${escapeHtml(entry.data.date)}</small></span><span class="entry-state ${entry.data.status}">${entry.deleted ? "回收站" : entry.data.status === "complete" ? "已完成" : "进行中"}</span><span class="entry-arrow" aria-hidden="true">↗</span></button>`).join("") : emptyList(query);
    let previousDay;
    list.querySelectorAll(".notebook-entry-row").forEach((row, index) => {
      const id = result.entries[index].id;
      const meta = row.querySelector(".entry-row-meta small");
      meta.append(" · " + id.slice(0, 8));
      meta.title = id;
      const day = stamp(result.entries[index].updated_at).slice(0, 10);
      if (day === previousDay) return;
      previousDay = day;
      const heading = document.createElement("h3");
      heading.className = "notebook-update-day";
      heading.textContent = /^\d{4}-\d{2}-\d{2}$/.test(day) ? "更新于 " + day : "更新日期未记录";
      row.before(heading);
    });
    byId("note-prev").parentElement.hidden = result.total <= 40 && notes.offset === 0;
    byId("note-prev").disabled = notes.offset === 0;
    byId("note-next").disabled = notes.offset + 40 >= result.total;
    byId("note-page-label").textContent = result.total ? `${notes.offset + 1}–${Math.min(notes.offset + 40, result.total)} / ${result.total}` : "";
  }

  async function dashboard({focusSearch = false, loadInBackground = false} = {}, ticket = beginNavigation()) {
    if (notes.working) throw new Error("文件正在保存，请稍候。");
    if (!await prepareNavigation("notebook", ticket)) return;
    await flush().catch(ticket.onError);
    if (!ticket.current()) return;
    if (notes.working) throw new Error("文件正在保存，请稍候。");
    notes.entry = null;
    byId("notebook-dashboard").hidden = false;
    byId("notebook-editor").hidden = true;
    setRoute("notebook");
    view("notebook");
    if (focusSearch) {
      const input = byId("note-search");
      input.focus({preventScroll:true});
      input.select();
      input.scrollIntoView({block:"center", behavior:"instant"});
    }
    if (loadInBackground) void run(listNotes);
    else await listNotes();
  }

  async function openEntry(entryId, ticket = beginNavigation()) {
    if (!await prepareNavigation("notebook",ticket)) return false;
    if (notes.working) throw new Error("请等待当前文件保存完成。");
    await flush().catch(ticket.onError);
    if (!ticket.current()) return;
    const previous = notes.entry;
    const entry = await api("/api/notebook/entry/" + entryId).catch(ticket.onError);
    if (!ticket.current()) return;
    if (notes.working || notes.dirty || notes.saving || notes.entry !== previous) throw new Error("当前笔记已变化，已保留当前内容。请重新打开目标实验。");
    if (entry.id !== entryId || (previous?.id === entryId && entry.revision < previous.revision)) throw new Error("实验编号或版本不符，请重新打开。");
    notes.entry = entry;
    byId("note-more-tools").open = false;
    notes.dirty = false;
    byId("notebook-dashboard").hidden = true;
    byId("notebook-editor").hidden = false;
    renderEditor();
    setRoute("entry/" + entryId);
    view("notebook");
    return true;
  }

  async function createNote() {
    if (notes.working || creatingNote) return;
    creatingNote = true;
    const ticket = beginNavigation();
    const controls = [...document.querySelectorAll("#note-new, #note-empty-new")];
    const labels = controls.map(button => button.textContent);
    for (const button of controls) {
      button.disabled = true;
      button.textContent = "正在新建…";
    }
    try {
      await flush().catch(ticket.onError);
      if (!ticket.current()) return;
      if (!await prepareNavigation("notebook",ticket)) return;
      const entry = await api("/api/notebook/create", {data: {title: "未命名实验", date: localDate(), kind: "course"}}).catch(ticket.onError);
      if (!entry) return;
      if (!ticket.current()) {
        toast("新实验已创建，可在“我的实验”中打开。");
        if (currentRoute === "notebook" && byId("notebook-dashboard").querySelector("h1, h2")?.matches(":focus")) await listNotes();
        return;
      }
      await openEntry(entry.id, ticket);
      if (!ticket.current()) return;
      byId("note-title").focus();
      byId("note-title").select();
    } finally {
      creatingNote = false;
      controls.forEach((button, index) => {
        button.disabled = notes.working;
        button.textContent = labels[index];
      });
    }
  }

  async function mutate(path, extra = {}, entryId = notes.entry?.id) {
    if (notes.working) throw new Error("正在保存，请稍候。");
    await flush();
    if (!entryId || notes.entry?.id !== entryId) throw new Error("实验已切换，请重新执行操作。");
    if (notes.working) throw new Error("正在保存，请稍候。");
    notes.working = true;
    lockEditor();
    try {
      const entry = await api(path, {id: entryId, revision: notes.entry.revision, ...extra});
      notes.entry = entry;
      renderEditor();
      window.ColorLensFlow?.sync();
      return entry;
    } finally {
      notes.working = false;
      lockEditor();
    }
  }

  const confirmAction = window.ColorLensConfirmAction;

  async function download(path, filename) {
    await flush();
    await window.ColorLensCloud.download(path, filename);
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }

  async function fileBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result.split(",")[1]);
      reader.onerror = () => reject(new Error("文件读取失败，请重试。"));
      reader.readAsDataURL(file);
    });
  }

  function analysisLink() {
    if (!notes.entry || notes.analysisOwner !== notes.entry.id) return {};
    return {entry_id: notes.entry.id, entry_revision: notes.entry.revision};
  }

  async function prepareAnalysis() {
    await flush();
    if (notes.entry && notes.analysisOwner === notes.entry.id) {
      if (!writable()) throw new Error("请先返回笔记并添加修订，再保存新的分析。");
      byId("experiment-name").value = notes.entry.data.title;
      byId("shared-experiment-name").value = notes.entry.data.title;
      byId("experiment-date").value = notes.entry.data.date;
      byId("experiment-operator").value = notes.entry.data.operator;
    }
  }

  function analysisContext() {
    const linked = notes.entry && notes.analysisOwner === notes.entry.id;
    byId("analysis-context-label").textContent = linked ? `分析将保存到：${notes.entry.data.title}` : "独立分析 · 保存时会自动创建一条实验记录";
    byId("analysis-back-note").hidden = !linked;
    byId("analysis-unlink").hidden = !linked;
  }

  function markAnalysisNotesPending() {
    const status = byId("analysis-status");
    if (status) status.textContent = "当前分析草稿的备注有未保存修改。";
  }

  function resetAnalysis() {
    clearRoiHistory();
    state.asset = null;
    state.image = null;
    state.rois = [];
    state.sampleGroups = state.sampleId = null;
    state.selected = null;
    state.control = null;
    state.result = null;
    state.photoReviewDifference = null;
    state.savedId = state.savedEntryId = null;
    state.drag = state.draft = null;
    state.instrumentResult = null;
    state.instrumentFilename = "";
    window.ColorLensMethods.selectAssay("generic");
    window.ColorLensQpcr.clearInputs();
    byId("instrument-csv").value = "";
    byId("instrument-unit").value = "";
    byId("instrument-reference-wavelength").value = "";
    byId("instrument-subtract").checked = false;
    byId("instrument-simulated").checked = false;
    instrumentSimulatedLocked = false;
    for (const key of ["device", "lighting", "reaction-time", "notes", "manufacturer", "catalog-number", "species", "lot", "protocol-version"]) byId("experiment-" + key).value = "";
    context.clearRect(0, 0, canvas.width, canvas.height);
    window.ColorLensComparison.clear();
    window.ColorLensStudio.clear();
    window.ColorLensPhotoSamples.reset();
    byId("stage-loading").hidden = false;
    byId("stage-loading").innerHTML = "<span>请导入照片，或从实验附件中选择原图</span>";
    byId("image-provenance").textContent = "尚未导入照片";
    byId("image-filename").textContent = "选择照片以开始";
    byId("image-size").textContent = "—";
    byId("source-badge").textContent = "等待导入";
    byId("demo-notice").hidden = true;
    byId("import-kind").value = "real";
    byId("import-kind").disabled = false;
    renderAll();
    window.ColorLensMethods.renderPath();
  }

  async function showAnalysis(linked = true, review = false, entryId, ticket = beginNavigation()) {
    await window.ColorLensDemoReady;
    if (!ticket.current()) return false;
    window.ColorLensLesson?.leaveForNavigation();
    if (state.busy || notes.working) throw new Error("请等待当前操作完成。");
    if (!await prepareNavigation("analysis", ticket)) return false;
    await flush().catch(ticket.onError);
    if (!ticket.current()) return false;
    const owner = linked ? entryId || notes.entry?.id || null : null;
    if (owner !== notes.analysisOwner) {
      const priorInput = state.asset && !state.asset.simulated ||
        byId("instrument-csv").value.trim() || window.ColorLensElisa?.hasInput() || window.ColorLensQpcr?.hasInput();
      if (priorInput) {
        if (!await confirmAction("清空输入并切换", "切换实验会清空分析工具中尚未保存的输入。原始附件和已保存的快照可以从实验记录查看。")) return false;
        if (!ticket.current() || state.busy || notes.working) return false;
      }
    }
    if (entryId && notes.entry?.id !== entryId) await openEntry(entryId, ticket);
    if (!ticket.current()) return false;
    if (notes.working) throw new Error("请等待当前操作完成。");
    if (owner && !writable() && !review) throw new Error("已完成的记录请先添加修订，再新增分析。");
    if (owner !== notes.analysisOwner) resetAnalysis();
    notes.analysisOwner = owner;
    if (!linked) notes.entry = null;
    if (owner) {
      if (writable()) await prepareAnalysis();
      if (!ticket.current()) return false;
    }
    analysisContext();
    setRoute(owner ? "analysis/" + owner : "analysis");
    view("analysis");
    return true;
  }

  async function showAnalysisPath(path, ticket = beginNavigation()) {
    await window.ColorLensCatalogReady;
    if (!ticket.current() || !await showAnalysis(Boolean(notes.entry), false, undefined, ticket)) return false;
    if (!ticket.current() || !await window.ColorLensMethods.openPath(path) || !ticket.current()) return false;
    window.scrollTo({top: 0});
    return true;
  }

  async function receiveFrame(file) {
    const ticket = beginNavigation();
    if (!await showAnalysisPath("photo", ticket) || !ticket.current()) return false;
    const old = state.asset;
    byId("import-kind").value = "real";
    await importFile(file);
    return ticket.current() && old !== state.asset;
  }

  async function retainReading(original,file,review,csv,stillCurrent) {
    if(!writable()||notes.entry!==original||notes.analysisOwner!==original.id||notes.working||notes.dirty||notes.saving||state.busy||!stillCurrent())
      throw Error("实验或仪器已变化，请重新核对。");
    notes.working=true;
    lockEditor();
    try {
      const saved=await window.ColorLensCloud.keepReading(original,file,review,csv);
      const matched=stillCurrent() && notes.entry===original && notes.analysisOwner===original.id;
      if(saved.entry.id!==original.id||saved.entry.revision!==original.revision+1||!saved.file)throw Error("附件版本不一致，请回到实验核对。");
      // The new attachment is part of this experiment's next revision. Decide
      // whether the caller's UI is still current before advancing the pointer;
      // otherwise current() would compare the old owner with its own new version.
      if(notes.entry===original){
        notes.entry=saved.entry;
        window.ColorLensBridge?.revisionAdded(original.id,original.revision,saved.entry.revision);
      }
      if(!matched)throw Error("原图和核对记录已保存在原实验。仪器输入已变化，未填表。");
      return saved.file.id;
    } finally {
      notes.working=false;
      lockEditor();
    }
  }

  async function analysisSaved(saved) {
    if (notes.entry?.id !== saved.entry_id) return;
    const ticket = navigation;
    const previous = notes.entry;
    const generation = notes.generation;
    const entry = await api("/api/notebook/entry/" + saved.entry_id).catch(ticket.onError);
    if (!ticket.current() || notes.entry !== previous || notes.working || entry.id !== saved.entry_id || entry.revision < previous.revision) return;
    if (notes.dirty) {
      saveStatus("分析快照已关联保存；正文仍有未保存修改，请保留输入并核对版本。", true);
      return;
    }
    if (notes.saving || notes.generation !== generation) return;
    notes.entry = entry;
    notes.analysisOwner = saved.entry_id;
    if (currentRoute === "analysis" || currentRoute === "analysis/" + saved.entry_id) setRoute("analysis/" + saved.entry_id);
    analysisContext();
    renderEditor();
    byId("notebook-dashboard").hidden = true;
    byId("notebook-editor").hidden = false;
    await window.ColorLensBridge?.archived(saved);
  }

  function photoReadings(result) {
    const readings = rows => rows?.map(row => [row.id, row.rgb, row.hsv, row.lab, row.delta_e]);
    return JSON.stringify([
      readings(result.results), result.matrix, readings(result.comparison?.reference_rows),
      result.comparison?.pairs.map(pair => [pair.id, pair.delta_e]),
    ]);
  }

  async function restoreAnalysis(recordId, entryId, savedResult) {
    if (state.busy) return;
    const ticket = beginNavigation();
    if (entryId && notes.entry?.id !== entryId) await openEntry(entryId, ticket);
    if (!ticket.current() || !await showAnalysis(true, true, entryId, ticket)) return;
    if (!ticket.current()) return;
    setBusy(true, "复核分析快照…");
    try {
      const record = await api("/api/restore", {id: recordId});
      if (record.analysis_type === "instrument") await window.ColorLensMethods.restoreInstrument(record);
      else {
        await loadAsset(record);
        state.result = await api("/api/analyze", payload());
        if (savedResult && photoReadings(savedResult) !== photoReadings(state.result)) {
          state.photoReviewDifference = recordId;
        }
        renderAll();
      }
      toast(record.analysis_type !== "instrument" && state.photoReviewDifference
        ? "重新计算的读数与已保存快照不同。可在分析结果中打开原快照核对。"
        : "快照校验通过，已重新计算。原快照没有被覆盖。");
    } finally {setBusy(false);}
  }

  async function history(more = false) {
    const ticket = beginNavigation();
    await flush().catch(ticket.onError);
    if (!ticket.current() || !notes.entry) return;
    if (!more) {
      notes.historyOffset = 0;
      byId("note-history-list").innerHTML = "";
      byId("note-history-preview").hidden = true;
    }
    const result = await api(`/api/notebook/history/${notes.entry.id}?offset=${notes.historyOffset}`).catch(ticket.onError);
    if (!ticket.current()) return;
    notes.historyTotal = result.total;
    notes.historyOffset += result.items.length;
    byId("note-history-list").insertAdjacentHTML("beforeend", result.items.map((item) => `<button class="note-history-row" data-revision="${item.revision}"><span><strong>版本 ${item.revision}</strong> · ${escapeHtml(item.reason)}</span><small>${escapeHtml(stamp(item.created_at))}</small></button>`).join(""));
    byId("note-history-more").hidden = notes.historyOffset >= notes.historyTotal;
    if (!byId("note-history-dialog").open) byId("note-history-dialog").showModal();
  }

  async function openBackup() {
    await openPage("backup");
  }

  async function chooseAttachment(attachmentId, photo) {
    const ticket = beginNavigation();
    await flush().catch(ticket.onError);
    if (!ticket.current()) return;
    if (!writable()) throw new Error("请先添加修订或恢复记录。");
    notes.attachment = {id: attachmentId, photo};
    const item = notes.entry.attachments.find((attachment) => attachment.id === attachmentId);
    byId("note-attachment-description").textContent = `原始附件：${item.filename}。载入分析工具不会修改附件。`;
    byId("note-attachment-assay").innerHTML = (photo ? "" : '<option value="">请选择实际使用的方法</option>') + catalog.filter((assay) => photo ? assay.photo_allowed : assay.instrument_allowed).map((assay) => `<option value="${assay.id}">${escapeHtml(assay.name)}</option>`).join("");
    byId("note-attachment-simulated").checked = notes.entry.data.tags.includes("模拟数据");
    byId("note-attachment-dialog").showModal();
  }

  byId("note-form").onsubmit = (event) => event.preventDefault();
  byId("note-form").addEventListener("input", markDirty);
  const bodyRoot = byId("note-rich-body");
  bodyRoot.addEventListener("input", (event) => {
    if (event.target.matches(".note-body-text")) {growBodyText(event.target); rememberBodyCursor(event);}
  });
  for (const eventName of ["focusin", "focusout", "keyup", "pointerup", "select"]) bodyRoot.addEventListener(eventName, rememberBodyCursor);
  bodyRoot.addEventListener("click", (event) => run(() => {
    const button = event.target.closest("[data-remove-inline]");
    if (!button || !writable() || notes.working) return;
    event.preventDefault();
    const figure = button.closest("figure");
    const before = figure.previousElementSibling;
    const after = figure.nextElementSibling;
    const position = before.value.length;
    before.value += after.value;
    after.remove();
    figure.remove();
    bodyRoot.classList.toggle("has-images", Boolean(bodyRoot.querySelector("figure")));
    growBodyText(before);
    before.focus();
    before.setSelectionRange(position, position);
    notes.bodyCursor = {element: before, position};
    markDirty();
    toast("图片已移出正文，原始附件仍然保留。");
  }));
  bodyRoot.addEventListener("paste", (event) => {
    const files = [...event.clipboardData.files];
    if (!files.length) return;
    event.preventDefault();
    rememberBodyCursor(event);
    run(() => uploadBodyImages(files));
  });
  bodyRoot.addEventListener("dragover", (event) => {if (event.dataTransfer.types.includes("Files")) event.preventDefault();});
  bodyRoot.addEventListener("drop", (event) => {
    if (!event.dataTransfer.files.length) return;
    event.preventDefault();
    rememberBodyCursor(event);
    run(() => uploadBodyImages([...event.dataTransfer.files]));
  });
  byId("note-insert-image").onclick = () => byId("note-inline-files").click();
  byId("note-inline-files").onchange = () => run(() => uploadBodyImages([...byId("note-inline-files").files]));
  byId("note-event-text").addEventListener("input", markDirty);
  byId("note-new").onclick = () => run(createNote);
  byId("note-back").onclick = () => run(async () => {
    const entryId = notes.entry?.id;
    const ticket = beginNavigation();
    await dashboard({}, ticket);
    if (!ticket.current() || !entryId || !byId("notebook-dashboard").querySelector("h1, h2")?.matches(":focus")) return;
    const row = byId("note-list").querySelector(`[data-entry="${CSS.escape(entryId)}"]`);
    if (row) {
      row.focus({preventScroll:true});
      row.scrollIntoView({block:"nearest",behavior:"instant"});
    }
  });
  byId("nav-notebook").onclick = () => run(dashboard);
  // Opening the capture dialog or changing its target does not change the hash.
  document.addEventListener("click", (event) => {
    if (event.target.closest?.("#nav-optics, #ls-reopen, #ls-new")) beginNavigation();
  }, true);
  document.addEventListener("change", (event) => {
    if (event.target.id === "ls-entry") beginNavigation();
  }, true);
  byId("nav-workbench").onclick = () => run(() => showAnalysisPath("photo"));
  byId("nav-archive").onclick = () => run(() => openPage("snapshots"));
  byId("sidebar-demo").onclick = () => run(async () => {if (await showAnalysis(false)) await demo();});
  byId("note-save-now").onclick = () => run(flush);
  byId("note-save-now").setAttribute("aria-keyshortcuts","Control+s Meta+s");
  byId("note-save-now").title = "保存当前记录（Ctrl / Cmd + S）";
  document.addEventListener("keydown",event => {
    if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.isComposing || event.key.toLowerCase() !== "s") return;
    if (!byId("notebook-editor").getClientRects().length || document.querySelector("dialog[open], #cloud-auth:not([hidden])") || !writable()) return;
    event.preventDefault();
    if (!notes.working && !event.repeat) run(flush);
  });
  byId("note-list").onclick = (event) => run(async () => {
    const row = event.target.closest("[data-entry]");
    if (row) await openEntry(row.dataset.entry);
    else if (event.target.closest("#note-list-retry")) {
      beginNavigation();
      byId("note-list-retry").disabled = true;
      byId("note-search").focus({preventScroll:true});
      await listNotes();
    }
    else if (event.target.closest("#note-empty-new")) await createNote();
    else if (event.target.closest("#note-clear-filters")) {
      beginNavigation();
      clearTimeout(searchTimer);
      for (const control of ["note-search", "note-project-filter", "note-kind-filter"]) byId(control).value = "";
      setNoteStatus("");
      updateFilterLabel();
      byId("note-search").focus();
      await listNotes();
    }
  });
  let searchTimer;
  function scheduleSearch(event) {
    beginNavigation();
    clearTimeout(searchTimer);
    notes.listRequest++;
    if (event.isComposing) return;
    searchTimer = setTimeout(() => {notes.offset = 0; run(listNotes);}, 200);
  }
  byId("note-search").addEventListener("input", scheduleSearch);
  byId("note-search").addEventListener("compositionend", scheduleSearch);
  const toggleFilters = byId("note-toggle-filters");
  function updateFilterLabel() {
    const count = ["note-project-filter", "note-kind-filter"].filter(id => byId(id).value).length;
    toggleFilters.textContent = count ? `筛选（${count}）` : "筛选";
  }
  toggleFilters.onclick = () => toggleFilters.setAttribute("aria-expanded", String(toggleFilters.getAttribute("aria-expanded") !== "true"));
  byId("note-extra-filters").addEventListener("keydown", event => {
    if (event.key === "Escape" && toggleFilters.getClientRects().length) {
      toggleFilters.setAttribute("aria-expanded", "false");
      toggleFilters.focus();
    }
  });
  for (const key of ["note-project-filter", "note-kind-filter"]) byId(key).onchange = () => {
    beginNavigation();
    updateFilterLabel();
    notes.offset = 0;
    run(listNotes);
  };
  function setNoteStatus(status) {
    notes.status = status;
    notes.offset = 0;
    for (const item of document.querySelectorAll("[data-note-status]")) {
      const selected = item.dataset.noteStatus === status;
      item.classList.toggle("selected", selected);
      item.setAttribute("aria-pressed", String(selected));
    }
  }
  setNoteStatus(notes.status);
  document.querySelectorAll("[data-note-status]").forEach((button) => {button.onclick = () => {
    beginNavigation();
    setNoteStatus(button.dataset.noteStatus);
    run(listNotes);
  };});
  byId("note-prev").onclick = () => {beginNavigation(); notes.offset = Math.max(0, notes.offset - 40); run(listNotes);};
  byId("note-next").onclick = () => {beginNavigation(); notes.offset += 40; run(listNotes);};
  byId("note-add-event").onclick = () => run(() => mutate("/api/notebook/event", {text: byId("note-event-text").value}));
  byId("note-upload").onclick = () => byId("note-files").click();
  byId("experiment-notes").oninput = markAnalysisNotesPending;
  byId("note-files").onchange = () => run(async () => {
    const files = [...byId("note-files").files];
    if (!files.length) return;
    const entryId = notes.entry?.id;
    await flush();
    if (notes.entry?.id !== entryId || !writable() || notes.working) return;
    notes.working = true;
    lockEditor();
    let count = 0;
    try {
      for (const file of files) {
        if (!file.size || file.size > 20 * 1024 * 1024) throw new Error(`${file.name} 为空或超过 20 MB；此前已保存 ${count} 个附件。`);
        saveStatus(`正在保存附件 ${count + 1}/${files.length}…`, false, "working");
        notes.entry = await api("/api/notebook/attach", {id: notes.entry.id, revision: notes.entry.revision, filename: file.name, data: await fileBase64(file)});
        count += 1;
      }
      toast(`已保留 ${count} 个原始附件。`);
      saveStatus(`已保存 ${count} 个附件 · 版本 ${notes.entry.revision}`);
    } catch (error) {
      const filename = files[count]?.name || "附件";
      saveStatus(`已确认保存 ${count}/${files.length} 个附件。${filename} 未确认保存。重新打开记录核对后，可单独选择剩余文件。`, true);
      throw error;
    } finally {
      notes.working = false;
      byId("note-files").value = "";
      renderRelated();
    }
  });
  byId("note-attachments").onclick = (event) => {
    const inline = event.target.closest("[data-inline-attachment]");
    if (inline) return run(() => insertBodyImage(inline.dataset.inlineAttachment));
    const button = event.target.closest("[data-attachment]");
    if (button) run(() => chooseAttachment(button.dataset.attachment, button.dataset.photo === "true"));
  };
  byId("note-attachment-use").onclick = () => run(async () => {
    const selected = byId("note-attachment-assay").value;
    if (!selected) throw new Error("请先选择实际实验方法。");
    if (!await showAnalysis()) return;
    setBusy(true, "载入原始附件…");
    byId("note-attachment-use").disabled = true;
    try {
      const simulated = byId("note-attachment-simulated").checked;
      const attachment = notes.entry.attachments.find((item) => item.id === notes.attachment.id);
      if (notes.attachment.photo) {
        const asset = await api("/api/notebook/photo", {attachment_id: notes.attachment.id, simulated});
        window.ColorLensMethods.selectAssay(selected);
        await loadAsset({...asset, assay_id: selected});
      } else {
        const response = await fetch("/api/notebook/attachment/" + notes.attachment.id);
        if (!response.ok) throw new Error((await response.json()).error);
        const bytes = await response.arrayBuffer();
        let text;
        try {text = new TextDecoder("utf-8", {fatal: true}).decode(bytes);} catch {text = new TextDecoder("gb18030", {fatal: true}).decode(bytes);}
        window.ColorLensMethods.loadInstrumentAttachment(text, attachment.filename, simulated, selected);
      }
      await prepareAnalysis();
      byId("note-attachment-dialog").close();
      toast("原始附件已载入。请检查方法与参数，再执行分析。");
    } finally {setBusy(false); byId("note-attachment-use").disabled = false;}
  });
  byId("note-open-analysis").onclick = () => run(() => showAnalysis());
  byId("analysis-back-note").onclick = () => run(() => openEntry(notes.entry.id));
  byId("analysis-unlink").onclick = () => run(() => showAnalysis(false));
  byId("note-analyses").onclick = (event) => {
    const button = event.target.closest("[data-record]");
    if (button) run(() => openPage("snapshot", button.dataset.record));
  };
  byId("note-complete").onclick = () => run(async () => {
    const entryId = notes.entry?.id;
    if (!await confirmAction("完成并锁定", "完成后笔记将设为只读。以后补充内容时，需要填写修订原因。")) return;
    if (notes.entry?.id !== entryId) return;
    await flush();
    if (notes.entry?.id !== entryId) return;
    await mutate("/api/notebook/save", {data: {...notes.entry.data, status: "complete"}}, entryId);
  });
  byId("note-reopen").onclick = () => run(async () => {
    const entryId = notes.entry?.id;
    const reason = await confirmAction("添加修订", "填写原因后可继续编辑，先前版本会保留在修改历史中。", {collectReason: true});
    if (reason && notes.entry?.id === entryId) await mutate("/api/notebook/action", {action: "reopen", reason}, entryId);
  });
  byId("note-trash").onclick = () => run(async () => {
    const entryId = notes.entry?.id;
    const ticket = navigation;
    if (!await confirmAction("移入回收站", "可在回收站恢复这条实验，资料和修改历史都会保留。")) return;
    if (!ticket.current() || notes.entry?.id !== entryId) return;
    await mutate("/api/notebook/action", {action: "trash"}, entryId);
    if (ticket.current()) await dashboard();
  });
  byId("note-recover").onclick = () => run(() => mutate("/api/notebook/action", {action: "recover"}));
  byId("note-duplicate").onclick = () => run(async () => {
    const ticket = beginNavigation();
    const id = notes.entry.id;
    await flush().catch(ticket.onError);
    if (!ticket.current() || notes.entry?.id !== id) return;
    const entry = await api("/api/notebook/duplicate", {id}).catch(ticket.onError);
    if (!ticket.current()) return;
    await openEntry(entry.id, ticket);
    if (!ticket.current()) return;
    toast("已复制目的、材料与方案。旧笔记、结果、讨论、附件和分析没有复制。");
  });
  byId("note-export").onclick = () => run(() => download("/api/notebook/export/" + notes.entry.id, "ColorLens-experiment-" + notes.entry.id.slice(0, 8) + ".zip"));
  byId("note-print").onclick = () => run(async () => {
    await flush();
    const link = document.createElement("a");
    link.href = "/report.html#" + notes.entry.id;
    link.target = "_blank";
    link.rel = "noopener";
    link.click();
    toast("在报告窗口使用 Ctrl+P，可打印或另存为 PDF。");
  });
  byId("note-recovery-download").onclick = () => {
    const data = readForm();
    const content = JSON.stringify({notice: "当前界面输入副本，不代表已保存；可用来手动找回冲突输入。", entry_id: notes.entry.id, data}, null, 2);
    downloadBlob(new Blob([content], {type: "text/plain;charset=utf-8"}), "ColorLens-unsaved-note.txt");
  };
  byId("note-history").onclick = () => run(() => history());
  byId("note-history-more").onclick = () => run(() => history(true));
  byId("note-history-list").onclick = (event) => run(async () => {
    const row = event.target.closest("[data-revision]");
    if (!row) return;
    const ticket = navigation;
    const entry = await api(`/api/notebook/revision/${notes.entry.id}/${row.dataset.revision}`).catch(ticket.onError);
    if (!ticket.current() || !byId("note-history-dialog").open) return;
    byId("note-history-preview").textContent = JSON.stringify(entry, null, 2);
    byId("note-history-preview").hidden = false;
    byId("note-history-preview").focus();
  });
  byId("nav-backup").onclick = () => run(openBackup);
  byId("nav-guide").onclick = () => run(() => openPage("guide"));
  byId("note-backup-export").onclick = () => run(async () => {
    byId("note-backup-status").textContent = "正在校验并打包，请稍候…";
    try {
      await download("/api/notebook/backup", "ColorLens-backup-" + localDate() + ".zip");
      byId("note-backup-status").textContent = "请选择 ZIP 的保存位置，并确认文件写入完成。";
    } catch (error) {byId("note-backup-status").textContent = error.message; throw error;}
  });
  byId("note-backup-import").onclick = () => byId("note-backup-file").click();
  byId("note-backup-file").onchange = () => run(async () => {
    const file = byId("note-backup-file").files[0];
    if (!file) return;
    try {
      if (file.size > 128 * 1024 * 1024) throw new Error("请选择 128 MB 以内的镜析备份。");
      await flush();
      byId("note-backup-status").textContent = "正在校验备份并创建新副本…";
      const result = await api("/api/notebook/restore", {data: await fileBase64(file)});
      byId("note-backup-status").textContent = `已导入 ${result.imported} 条新副本。再次导入同一份备份会生成额外副本。`;
      await listNotes();
    } catch (error) {byId("note-backup-status").textContent = error.message; throw error;}
    finally {byId("note-backup-file").value = "";}
  });
  byId("note-import-legacy").onclick = () => run(async () => {
    await flush();
    byId("note-backup-status").textContent = "正在检查 D 盘 V0.1 / V0.2 记录，原文件不会修改…";
    const result = await api("/api/notebook/import-legacy", {});
    byId("note-backup-status").textContent = `旧版导入：新增 ${result.imported} 条，跳过重复 ${result.skipped} 条，异常 ${result.failures.length} 条。` + (result.failures.length ? "\n" + result.failures.map((item) => item.id + "：" + item.error).join("\n") : "");
    await listNotes();
  });
  document.querySelectorAll("[data-view]").forEach((button) => {button.onclick = () => run(() => button.dataset.view === "analysis" ? showAnalysisPath("photo") : button.dataset.view === "notebook" ? dashboard() : openPage(button.dataset.view));});
  window.addEventListener("beforeunload", (event) => {
    if (notes.dirty || notes.saving || notes.working) {event.preventDefault(); event.returnValue = "";}
  });
  document.addEventListener("visibilitychange", () => {if (document.visibilityState === "hidden" && notes.dirty) run(flush);});
  window.ColorLensNotebook = {enterTool, dashboard, showAnalysisPath, retainReading, adoptPlateEntry(entry) {
    if(document.documentElement.dataset.workspaceView!=="plate-review" || notes.dirty || notes.working || notes.saving)return;
    if(!entry?.data || entry.deleted || entry.id!==window.ColorLensPlateReview.context().entryId)return;
    if(notes.entry?.id===entry.id && notes.entry.revision>entry.revision)return;
    notes.entry=entry;
  }, detachIfUnlinked(ids) {
    if(document.documentElement.dataset.workspaceView==="project-workbench" && notes.entry && !ids.includes(notes.entry.id) && !notes.dirty && !notes.working && !notes.saving) notes.entry=null;
  },receiveFrame, analysisLink, prepareAnalysis, analysisSaved, confirmAction, flush, openEntry, openPage, openSettings: () => run(() => openPage("settings")), openAnalysisPath: (path) => run(() => showAnalysisPath(path)), focusSearch: () => run(() => dashboard({focusSearch:true})), reviewAnalysis: restoreAnalysis, getEntry: () => notes.entry};

  async function navigateHash(ticket) {
    const target = ticket.hash.slice(1).split("/");
    const previous = location.hash && location.hash !== ticket.hash ? location.hash.slice(1) : currentRoute;
    const page = (name, recordId) => enterPage(name, recordId, undefined, ticket);
    try {
      await Promise.all([window.ColorLensCatalogReady, window.ColorLensDemoReady]);
      if (!ticket.current()) return;
      if (target[0] === "entry" && /^[0-9a-f]{32}$/.test(target[1] || "")) {
        await openEntry(target[1], ticket);
      } else if (target[0] === "analysis") {
        const entryId = /^[0-9a-f]{32}$/.test(target[1] || "") ? target[1] : undefined;
        if (!await showAnalysis(Boolean(entryId), Boolean(entryId), entryId, ticket) && ticket.current()) setRoute(previous);
      }
      else if (["snapshots", "backup", "guide", "templates", "settings"].includes(target[0])) await page(target[0]);
      else if (target[0] === "samples") await page("samples", /^[a-f0-9]{32}$/.test(target[1] || "") ? target[1] : undefined);
      else if (target[0] === "inventory") await page("inventory", ["lot", "purchase"].includes(target[1]) && /^[a-f0-9]{32}$/.test(target[2] || "") ? target[1] + "/" + target[2] : undefined);
      else if (target[0] === "equipment") await page("equipment", /^[a-f0-9]{32}$/.test(target[1] || "") ? target[1] : undefined);
      else if (target[0] === "snapshot" && /^[a-f0-9]{32}$/.test(target[1] || "")) await page("snapshot", target[1]);
      else if (target[0] === "plate-review") await window.ColorLensPlateReview?.open({entryId:notes.entry?.id});
      else if (target[0] === "project-workbench") {
        const projectWorkbench = window.ColorLensProjectWorkbench?.open;
        if (typeof projectWorkbench !== "function") throw new Error("课题工作台尚未准备好。");
        await projectWorkbench();
      }
      else await dashboard({loadInBackground: true}, ticket);
    } catch (error) {
      if (!ticket.current()) return;
      setRoute(previous);
      throw error;
    } finally {ticket.fromHash = false;}
  }
  function followHash() {
    const ticket = beginNavigation(true);
    return run(() => navigateHash(ticket));
  }
  window.addEventListener("hashchange", followHash);
  followHash();
})();


