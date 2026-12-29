"use strict";

// Kept independent of the document so navigation and revision checks can run without a renderer.
function createPlateReviewSession({api, enter, linkedEntry, confirmDiscard, render, report}) {
  const state = {
    serial: 0, opened: false, dirty: false, busy: false, entries: [], records: [],
    entryId: "", entryRevision: 0, review: null, baseCandidates: [], candidates: [],
    versions: [], selected: "", samples: [], sampleError: false
  };
  const validId = id => typeof id === "string" && /^[a-f0-9]{32}$/.test(id);
  const validRevision = value => Number.isSafeInteger(value) && value > 0;
  const active = entry => validId(entry?.id) && !entry.deleted && entry.data;
  const binding = () => `entry_id ${state.entryId} · entry_revision ${state.entryRevision}`;
  let opening = 0, historySerial = 0, traceSerial = 0;

  function currentToken(token, entryId, reviewId) {
    return state.opened && token === state.serial && state.entryId === entryId && (state.review?.id || "") === reviewId;
  }

  function leave() {
    ++opening;
    if (!state.opened) return;
    state.opened = false;
    ++state.serial;
  }

  function edit() {
    ++state.serial;
    state.dirty = true;
  }

  function validReview(review, entryId, reviewId) {
    return validId(reviewId) && review?.id === reviewId && review.entry_id === entryId &&
      validRevision(review.revision) && validRevision(review.entry_revision) &&
      Array.isArray(review.candidate_wells) && review.candidate_wells.length > 0;
  }

  async function open(options = {}, returning = false) {
    if (state.busy) return false;
    const ticket = ++opening;
    ++state.serial;
    if (await enter() !== true || ticket !== opening) return false;
    state.opened = true;
    const {entryId, reviewId} = options;
    if (state.dirty && ((entryId !== undefined && entryId !== state.entryId) ||
        (reviewId !== undefined && reviewId !== state.review?.id))) {
      ++state.serial;
      report("已保留原实验和排板草稿。请先保存，或在本页手动切换。", true);
      return false;
    }
    return load({entryId, reviewId, returning});
  }

  // Read into local variables first. A rejected target, cancelled replacement or late
  // response must never reset the editor, even when the target is on a later page.
  async function load({entryId: requested, reviewId, refresh = false, create = false, returning = false} = {}) {
    if (!state.opened || state.busy) return false;
    const token = ++state.serial;
    const current = () => state.opened && token === state.serial;
    try {
      if ((requested !== undefined && !validId(requested)) ||
          (reviewId !== undefined && (!validId(reviewId) || !validId(requested)))) {
        throw new Error("实验或板次链接无效，请重新选择。");
      }
      const linked = linkedEntry();
      const target = requested ?? (state.entryId || (active(linked) ? linked.id : undefined));
      const sameEntry = target && target === state.entryId;
      const sameBoard = sameEntry && !create && (reviewId === undefined || reviewId === state.review?.id);
      const resume = sameBoard && !refresh;
      report("正在核对实验和排板…");
      const page = await api("/api/notebook?trash=false");
      if (!current()) return false;
      const entries = page.entries.filter(active);
      const entryId = target ?? entries[0]?.id ?? "";
      if (entryId && !entries.some(item => item.id === entryId)) {
        if (!validId(entryId)) throw new Error("实验链接已失效。");
        const entry = await api(`/api/notebook/entry/${entryId}`);
        if (!current()) return false;
        if (!active(entry) || entry.id !== entryId) throw new Error("目标实验不存在或已移入回收站。");
        entries.unshift(entry);
      }
      if (!entryId) {
        if (state.dirty) throw new Error("未找到可用实验，已保留当前输入。");
        state.entries = entries;
        render(false);
        report("请先在笔记中创建实验。");
        return true;
      }
      const result = await api(`/api/plate-review?entry_id=${encodeURIComponent(entryId)}`);
      if (!current()) return false;
      if (result.entry_id !== entryId || !validRevision(result.entry_revision) || !Array.isArray(result.items) ||
          result.items.some(item => !validId(item.id) || item.entry_id !== entryId || !validRevision(item.revision))) {
        throw new Error("排板列表与所选实验不符，请刷新后重试。");
      }
      const records = result.items;
      const targetReview = create ? "" : reviewId ?? (sameEntry ? state.review?.id || "" : records[0]?.id || "");
      const record = records.find(item => item.id === targetReview);
      if (targetReview && !record) throw new Error("所选板次不存在或不属于这个实验。");
      const keep = resume && (returning || state.dirty || (state.entryRevision === result.entry_revision &&
        state.review?.revision === record?.revision));
      let review = null, versions = [];
      if (record && !keep) {
        const details = await api(`/api/plate-review/detail/${targetReview}`);
        if (!current()) return false;
        review = details.review;
        if (!validReview(review, entryId, targetReview) || review.revision !== record.revision ||
            review.entry_revision !== record.entry_revision || review.entry_revision > result.entry_revision) {
          throw new Error("板次或实验版本已变化，请重新选择。");
        }
        versions = details.versions || [];
      }
      let samples = [], sampleError = false;
      try {
        const linked = await api("/api/samples/for-note", {entry_id: entryId});
        samples = linked.samples.filter(sample => validId(sample?.id));
      } catch {
        sampleError = true;
      }
      if (!current()) return false;
      if (!keep && state.dirty && (!await confirmDiscard() || !current())) {
        if (current()) report("保留了原板次和未保存的输入。");
        return false;
      }
      Object.assign(state, {entries, records, samples, sampleError});
      if (keep && state.review && record.revision !== state.review.revision) {
        state.records = records.map(item => item.id === state.review.id ? state.review : item);
      }
      if (!keep) {
        Object.assign(state, {
          entryId, entryRevision: result.entry_revision, review, versions, dirty: false,
          candidates: review?.candidate_wells || [], baseCandidates: review?.candidate_wells || [],
          selected: resume ? state.selected : ""
        });
      }
      render(Boolean(keep));
      if (keep && (state.entryRevision !== result.entry_revision || state.review?.revision !== record?.revision)) {
        report("实验或排板已有新版本。已保留你的输入，请核对后再刷新。", true);
      } else if (state.dirty) report("已保留未保存的复核内容。");
      else if (state.review) report(`已读取 ${state.candidates.length} 个检测孔。`);
      else report("可手工添加检测孔，或导入已有的孔位数据。");
      return true;
    } catch (error) {
      if (current()) report(error.status === 404 ? "实验或板次不存在，或已无权访问。" : error.message, true);
      return false;
    }
  }

  function select(candidateId) {
    if (state.selected !== candidateId) ++traceSerial;
    state.selected = candidateId;
  }

  function traceTicket(row) {
    if (!row.valid || row.candidateId !== state.selected || !state.samples.some(item => item.id === row.sampleId)) {
      throw new Error("请先为所选检测孔指定本实验的样本。");
    }
    const ticket = ++traceSerial, token = state.serial, source = binding();
    const reviewId = state.review?.id || "", revision = state.review?.revision;
    const matches = () => ticket === traceSerial && source === binding() && state.selected === row.candidateId &&
      (state.review?.id || "") === reviewId && state.review?.revision === revision;
    return {
      entryId: state.entryId, reviewId, sampleId: row.sampleId, well: row.well,
      current: () => state.serial === token && state.opened && matches(),
      // Leaving invalidates requests, but not this exact board, well and draft.
      canReturn: matches
    };
  }

  async function history(revision) {
    if (!state.review || !validRevision(revision)) return;
    const {serial: token, entryId, review: {id: reviewId}} = state;
    const request = ++historySerial;
    const current = () => request === historySerial && currentToken(token, entryId, reviewId);
    try {
      const result = await api(`/api/plate-review/revision/${reviewId}/${revision}`);
      if (!current()) return;
      if (result.entry_id !== entryId || result.review_id !== reviewId || result.revision !== revision ||
          !validReview(result.snapshot, entryId, reviewId) || result.snapshot.revision !== revision) {
        throw new Error("历史版本不属于当前实验或板次。");
      }
      return result;
    } catch (error) {
      if (current()) report(error.message, true);
    }
  }

  async function save(payload) {
    if (!state.opened || state.busy || !state.entryId) return false;
    const entryId = state.entryId, reviewId = state.review?.id || "", token = ++state.serial;
    const expectedRevision = (state.review?.revision || 0) + 1;
    state.busy = true;
    try {
      const response = await api("/api/plate-review/save", {
        ...payload, entry_id: entryId, entry_revision: state.entryRevision,
        ...(reviewId ? {id: reviewId, revision: state.review.revision} : {})
      });
      if (!currentToken(token, entryId, reviewId)) return false;
      const saved = response?.review;
      if (!saved || saved.entry_id !== entryId || !validReview(saved, entryId, reviewId || saved.id) ||
          saved.entry_revision !== state.entryRevision || saved.revision !== expectedRevision) {
        throw new Error("保存结果与当前实验、板次或版本不符。已保留输入，请先核对。");
      }
      state.review = saved;
      state.candidates = state.baseCandidates = saved.candidate_wells;
      state.versions = response.versions || [];
      state.records = [saved, ...state.records.filter(item => item.id !== saved.id)];
      state.dirty = false;
      render(false);
      report(`已保存排板第 ${saved.revision} 版，关联实验第 ${saved.entry_revision} 版。`);
      return true;
    } catch (error) {
      if (currentToken(token, entryId, reviewId)) report(error.status === 409 ?
        "实验或板次已变更。已保留当前输入，请核对最新版本。" : error.message, true);
      return false;
    } finally {
      state.busy = false;
    }
  }
  return {state, open, load, leave, edit, select, traceTicket, history, save, validId};
}

function isPlateCoordinate(well) {
  return /^[A-P](?:[1-9]|1\d|2[0-4])$/.test(well);
}

function plateWellLayout(rows, selected, filter = "") {
  const counts = new Map();
  for (const {well} of rows) counts.set(well, (counts.get(well) || 0) + 1);
  const items = rows.map(row => ({
    ...row, visible: !filter || filter === row.status,
    valid: isPlateCoordinate(row.well) && counts.get(row.well) === 1
  }));
  const visible = items.filter(row => row.visible);
  const current = visible.find(row => row.candidateId === selected) || visible[0];
  return {items, current, invalid: items.find(row => !row.valid)};
}

// Display-only. A missing reading can coexist with any review decision, including
// a confirmed well. Filtering changes neither the plate dimensions nor progress.
function plateReadingMissing(raw, parsed) {
  return [raw, parsed].every(value => !String(value ?? "").trim());
}

function plateReviewOverview(items) {
  let columns = 12, rows = 8;
  const positions = new Map();
  const counts = {pending: 0, confirmed: 0, rejected: 0, missing: 0, visible: 0};
  for (const item of items) {
    counts[item.status]++;
    if (item.missing) counts.missing++;
    if (item.visible) counts.visible++;
    if (!isPlateCoordinate(item.well)) continue;
    if (item.well[0] > "H" || Number(item.well.slice(1)) > 12) { columns = 24; rows = 16; }
    // Duplicates occupy one position, but cannot be selected or mistaken for an empty well.
    positions.set(item.well, item.valid ? item : null);
  }
  const capacity = columns * rows;
  return {
    columns, rows, capacity, positions, counts, vacant: capacity - positions.size,
    total: items.length, reviewed: counts.confirmed + counts.rejected
  };
}

if (typeof document !== "undefined") (() => {
  const byId = id => document.getElementById(id);
  const page = byId("plate-review-page");
  if (!page) return;

  const entrySelect = byId("plate-review-entry-select");
  const recordSelect = byId("plate-review-record-select");
  const candidateRows = byId("plate-review-candidate-rows");
  const historyList = byId("plate-review-history");
  const historyOutput = byId("plate-review-history-output");
  const allowedCorrectionFields = ["well", "sample_id", "group", "raw_value", "parsed_value", "role", "unit"];
  const sampleCandidates = [
    {candidate_id: "candidate-a", well: "A1", sample_id: "S-01", group: "对照", role: "样本", unit: "AU", raw_value: "0.42", parsed_value: 0.42, source_row: 2},
    {candidate_id: "candidate-b", well: "A2", sample_id: "S-02", group: "处理", role: "样本", unit: "AU", raw_value: "0.84", parsed_value: 0.84, source_row: 3},
    {candidate_id: "candidate-c", well: "A3", sample_id: "S-03", group: "处理", role: "样本", unit: "AU", raw_value: "0.79", parsed_value: 0.79, source_row: 4},
    {candidate_id: "candidate-d", well: "A4", sample_id: "Blank", group: "空白", role: "空白", unit: "AU", raw_value: "0.08", parsed_value: 0.08, source_row: 5}
  ];
  const clone = value => JSON.parse(JSON.stringify(value));
  const entryTitle = id => state.entries.find(item => item.id === id)?.data?.title || "当前实验";
  const formatTime = value => {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? String(value || "") : date.toLocaleString("zh-CN", {hour12: false});
  };
  const errorMessage = error => String(error?.message || error || "操作失败。");
  const api = async (path, payload) => {
    await window.ColorLensCloud.ready;
    return window.ColorLensCloud.api(path, payload);
  };

  function setStatus(message, error = false) {
    const node = byId("plate-review-state");
    node.textContent = (message || "").replaceAll("sample_id", "样本").replaceAll("raw_input", "原始输入");
    node.dataset.error = String(Boolean(error));
  }

  const labels = {well: "检测孔", sample_id: "样本", group: "分组", role: "角色", unit: "单位", raw_value: "原始读数", parsed_value: "解析读数"};
  const statuses = {pending: "待复核", confirmed: "已确认", rejected: "已排除"};
  const paths = {
    plate: "M5 3.5h14a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-13a2 2 0 0 1 2-2ZM7 8.5h.2m4.7 0h.2m4.7 0h.2M7 12h.2m4.7 0h.2m4.7 0h.2M7 15.5h.2m4.7 0h.2m4.7 0h.2",
    back: "M9 5 3 11l6 6M3 11h11a6 6 0 0 1 6 6v2",
    lock: "M6 10h12a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1Zm2 0V7a4 4 0 1 1 8 0v3m-4 4v3",
    plus: "M12 5v14M5 12h14",
    refresh: "M20 10a8.2 8.2 0 0 0-14-4L3 9m0-5v5h5m-4 5a8.2 8.2 0 0 0 14 4l3-3m0 5v-5h-5",
    target: "M12 4a8 8 0 1 0 .01 0M12 2v4m0 12v4M2 12h4m12 0h4M12 10a2 2 0 1 0 .01 0",
    progress: "M21 12a9 9 0 1 1-9-9v9Zm-5-9a9 9 0 0 1 5 5h-5Z",
    link: "M10 13a4 4 0 0 0 6 .2l4-4a4.1 4.1 0 0 0-5.8-5.8l-2.5 2.5M14 11a4 4 0 0 0-6-.2l-4 4a4.1 4.1 0 0 0 5.8 5.8l2.5-2.5",
    history: "M3 4v5h5M3 9a9 9 0 1 1 .2 6M12 7v5l3.5 2",
    table: "M3 4h18v16H3zM3 9h18M3 14.5h18M9 9v11",
    import: "M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5",
    file: "M14 3H5v18h14V8l-5-5v5h5M9 12h6m-6 4h5",
    save: "M4 3h12l5 5v13H3V3Zm3 0v6h9V3M7 21v-8h10v8",
    vial: "M7 3h10M8 3v14a4 4 0 0 0 8 0V3M8 10h8m-4 4h4",
    pending: "M12 4a8 8 0 1 0 .01 0M12 7.7v4.6l3.3 1.8",
    confirmed: "m5 12 4.5 4.5L19 7",
    rejected: "M5 12h14",
    missing: "M12 5v9m0 4v.2",
    close: "m6 6 12 12M18 6 6 18",
    next: "M4 12h16m-6-6 6 6-6 6",
    chevron: "m6 9 6 6 6-6"
  };
  // Only fixed icon paths and literal markup go through this template.
  const icon = name => `<svg class="plate-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="${paths[name]}"/></svg>`;
  const mark = name => `<span class="plate-mark" data-kind="${name}" aria-hidden="true">${paths[name] ? icon(name) : ""}</span>`;
  const heading = (name, text) => `<h2 class="plate-title">${icon(name)}${text}</h2>`;
  const form = byId("plate-review-form");
  const inputJson = byId("plate-review-candidate-json");
  const rawJson = byId("plate-review-raw-json");
  const book = () => window.ColorLensNotebook;
  const confirmDiscard = () => book().confirmAction("放弃未保存的排板修改", "继续后，当前板次未保存的输入和逐孔复核结果将丢失。");
  const session = createPlateReviewSession({
    api, enter: () => book().enterTool("plate-review"), linkedEntry: () => book().getEntry?.(),
    confirmDiscard, render: renderEditor, report: setStatus
  });
  const {state} = session;
  const rowsById = new Map();
  let links = new Map(), importedText = "", rowsEdited = false;
  const fieldOf = (row, key) => row.querySelector(`[data-plate-field="${key}"]`);
  const statusOf = row => row.querySelector('[data-plate-confirmation="status"]');
  const sampleOf = row => {
    const field = fieldOf(row, "sample_id");
    return field.dataset.sampleId || field.value.trim();
  };
  const wellOf = row => fieldOf(row, "well").value.trim().toUpperCase();
  const sampleTitle = sample => `${sample.code} · ${sample.name}${sample.status === "archived" ? "（已归档）" : ""}`;
  function bindSample(row, value) {
    const field = fieldOf(row, "sample_id");
    const linked = session.validId(value);
    field.readOnly = linked;
    field.dataset.sampleId = linked ? value : "";
    field.value = linked ? (links.has(value) ? sampleTitle(links.get(value)) : "待核对关联") : value;
    field.title = linked ? "请在检测孔上方选择或更换样本" : "可保留原表标记，或在孔位图中选择实验样本";
  }

  function updateBinding() {
    const title = state.entryId ? entryTitle(state.entryId) : "未选择实验";
    const label = byId("plate-review-label").value.trim() || "未命名板次";
    const values = [title, state.entryRevision || "—", state.entryId ? label : "—", state.review?.revision || "待保存"];
    [...byId("plate-review-binding").querySelectorAll("dd")].forEach((node, index) => { node.textContent = values[index]; });
    form.inert = !state.entryId;
    byId("plate-return-label").textContent = state.entryId ? "返回实验笔记" : "返回分析";
    byId("plate-review-entry-identity").textContent = state.entryId ? `实验第 ${state.entryRevision} 版` : "请先选择实验";
    byId("plate-review-record-identity").textContent = !state.entryId ? "未选择记录" :
      (state.review ? `排板第 ${state.review.revision} 版` : "新排板") + (state.dirty ? " · 未保存" : "");
    page.dataset.dirty = String(state.dirty);
    page.dataset.hasEntry = String(Boolean(state.entryId));
  }
  function normalizeCandidate(item, index) {
    const parsed = item?.parsed_value === null || item?.parsed_value === undefined ? "" : item.parsed_value;
    return {
      candidate_id: String(item?.candidate_id ?? `candidate-${index + 1}`).trim(),
      well: String(item?.well ?? "").trim().toUpperCase(),
      sample_id: String(item?.sample_id ?? "").trim(),
      group: String(item?.group ?? "").trim(),
      role: String(item?.role ?? "").trim(),
      unit: String(item?.unit ?? "").trim(),
      raw_value: item?.raw_value ?? item?.value ?? "",
      parsed_value: parsed,
      ...(item?.source_row === undefined || item?.source_row === null ? {} : {source_row: item.source_row})
    };
  }

  function renderEntryOptions() {
    entrySelect.replaceChildren(new Option("选择实验记录", ""));
    for (const entry of state.entries) {
      const option = new Option(`${entry.data?.title || "未命名实验"} · ${entry.data?.date || "无日期"} · ${entry.id.slice(0,8)} · ${entry.data?.status === "complete" ? "已完成" : "进行中"}`, entry.id);
      entrySelect.append(option);
    }
    entrySelect.value = state.entryId;
    entrySelect.title = entrySelect.selectedOptions[0]?.textContent || "";
  }

  function renderRecordOptions() {
    recordSelect.replaceChildren(new Option("新建排板复核", ""));
    for (const item of state.records) {
      const option = new Option(`${item.plate_label || "未命名板次"} · 第 ${item.revision} 版`, item.id);
      recordSelect.append(option);
    }
    recordSelect.disabled = !state.entryId;
    recordSelect.value = state.review?.id || "";
    recordSelect.title = recordSelect.selectedOptions[0]?.textContent || "";
  }

  function confirmationMap() {
    return new Map((state.review?.confirmed_wells || []).map(item => [item.candidate_id, item]));
  }

  function renderRows(confirmations = confirmationMap()) {
    candidateRows.replaceChildren();
    rowsById.clear();
    if (!state.candidates.length) {
      const row = document.createElement("tr");
      const cell = document.createElement("td");
      cell.colSpan = 9;
      cell.className = "plate-review-empty";
      cell.textContent = "添加一个检测孔，或导入已有孔位。";
      row.append(cell);
      candidateRows.append(row);
      return;
    }
    for (const candidate of state.candidates) appendRow(candidate, confirmations);
  }

  function appendRow(candidate, confirmations = new Map()) {
    const fields = ["sample_id", "group", "role", "unit", "raw_value", "parsed_value"];
    const row = document.createElement("tr");
    row.dataset.candidateId = candidate.candidate_id;
    rowsById.set(candidate.candidate_id, row);
    const label = "第 " + rowsById.size + " 行";
    const wellCell = document.createElement("td");
    const well = document.createElement("input");
    well.type = "text";
    well.value = candidate.well;
    well.dataset.plateField = "well";
    well.setAttribute("aria-label", `${label} 检测孔`);
    well.maxLength = 3;
    wellCell.append(well);
    row.append(wellCell);
    for (const field of fields) {
      const cell = document.createElement("td");
      const input = document.createElement("input");
      input.type = "text";
      input.value = candidate[field] === null || candidate[field] === undefined ? "" : String(candidate[field]);
      input.dataset.plateField = field;
      input.setAttribute("aria-label", `${label} ${labels[field]}`);
      cell.append(input);
      row.append(cell);
      if (field === "sample_id") bindSample(row, candidate.sample_id);
    }
    const statusCell = document.createElement("td");
    const status = document.createElement("select");
    status.dataset.plateConfirmation = "status";
    for (const value of ["pending", "confirmed", "rejected"]) status.append(new Option(statuses[value], value));
    status.value = confirmations.get(candidate.candidate_id)?.status || "pending";
    status.setAttribute("aria-label", `${label} 确认状态`);
    statusCell.append(status);
    row.append(statusCell);
    const noteCell = document.createElement("td");
    const note = document.createElement("input");
    note.type = "text";
    note.value = confirmations.get(candidate.candidate_id)?.note || "";
    note.dataset.plateConfirmation = "note";
    note.setAttribute("aria-label", `${label} 逐孔备注`);
    noteCell.append(note);
    row.append(noteCell);
    candidateRows.append(row);
  }


  function readCandidates() {
    const rows = [...candidateRows.querySelectorAll("tr[data-candidate-id]")];
    if (!rows.length) throw new Error("请先读取至少一个候选孔位。");
    const sourceById = new Map(state.candidates.map(item => [item.candidate_id, item]));
    return rows.map(row => {
      const value = field => row.querySelector(`[data-plate-field="${field}"]`).value;
      const parsedText = value("parsed_value").trim();
      const parsed = parsedText === "" ? null : Number(parsedText);
      if (parsed !== null && !Number.isFinite(parsed)) throw new Error(`请核对 ${wellOf(row) || "当前孔"} 的解析读数。`);
      const source = sourceById.get(row.dataset.candidateId) || {};
      return {
        candidate_id: row.dataset.candidateId,
        well: value("well").trim().toUpperCase(),
        sample_id: sampleOf(row),
        group: value("group").trim(),
        role: value("role").trim(),
        unit: value("unit").trim(),
        raw_value: value("raw_value"),
        parsed_value: parsed,
        ...(source.source_row === undefined ? {} : {source_row: source.source_row})
      };
    });
  }

  function readConfirmations() {
    return [...candidateRows.querySelectorAll("tr[data-candidate-id]")].map(row => ({
      candidate_id: row.dataset.candidateId,
      status: row.querySelector('[data-plate-confirmation="status"]').value,
      note: row.querySelector('[data-plate-confirmation="note"]').value.trim()
    }));
  }

  function parseRawInput(candidates) {
    const text = byId("plate-review-raw-json").value.trim();
    if (!text) return state.review?.raw_input ?? {entry_id: state.entryId, entry_revision: state.entryRevision, candidate_count: candidates.length};
    let value;
    try { value = JSON.parse(text); } catch { throw new Error("原始输入 JSON 格式错误。"); }
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("原始输入 JSON 必须是对象。");
    return value;
  }

  function comparable(value) {
    if (value === null || value === undefined || value === "") return "";
    return String(value);
  }

  function correctionList(candidates, reason) {
    const currentById = new Map(candidates.map(item => [item.candidate_id, item]));
    const baseById = new Map(state.baseCandidates.map(item => [item.candidate_id, item]));
    const existing = (state.review?.manual_corrections || []).filter(item => currentById.has(item.candidate_id));
    const next = [];
    for (const current of candidates) {
      const base = baseById.get(current.candidate_id);
      if (!base) continue;
      for (const field of allowedCorrectionFields) {
        const from = comparable(base[field]);
        const to = comparable(current[field]);
        if (from !== to) next.push({candidate_id: current.candidate_id, field, from, to, reason});
      }
    }
    return [...existing, ...next];
  }

  const missingReading = row => plateReadingMissing(fieldOf(row, "raw_value").value, fieldOf(row, "parsed_value").value);

  function selection() {
    const rows = Array.from(rowsById, ([candidateId, row]) => ({
      candidateId, well: wellOf(row), sampleId: sampleOf(row), status: statusOf(row).value, missing: missingReading(row)
    }));
    return plateWellLayout(rows, state.selected, byId("plate-well-filter").value);
  }

  function renderOverview({counts, total, reviewed, vacant, capacity, columns, rows}) {
    const filter = byId("plate-well-filter").value;
    byId("plate-format").textContent = state.entryId ? `${capacity} 孔 · ${rows} × ${columns}` : "";
    byId("plate-tally").textContent = filter ? `已显示 ${counts.visible} / ${total} 条` : `${total} 条记录`;
    const fraction = `${reviewed} / ${total}`;
    byId("plate-count-reviewed").textContent = total ? fraction : "尚未录入";
    byId("plate-reviewed-inline").textContent = total ? `已复核 ${fraction}` : "";
    const progress = byId("plate-progress");
    progress.setAttribute("aria-valuenow", String(total ? reviewed * 100 / total : 0));
    progress.setAttribute("aria-valuetext", `共 ${total} 条，已确认 ${counts.confirmed} 条，已排除 ${counts.rejected} 条`);
    for (const status of ["confirmed", "rejected"]) {
      progress.querySelector(`[data-kind="${status}"]`).style.width = `${total ? counts[status] * 100 / total : 0}%`;
    }
    for (const [kind, value] of Object.entries({...counts, vacant})) {
      const node = byId("plate-count-" + kind);
      if (node) node.textContent = state.entryId ? value : "—";
    }
    byId("plate-filter-empty").hidden = !filter || Boolean(counts.visible);
  }

  function renderInspection(row) {
    for (const key of ["raw_value", "parsed_value", "unit"]) {
      const node = byId("plate-display-" + key);
      const value = row ? fieldOf(row, key).value.trim() : "";
      node.textContent = value || (key === "unit" ? "" : "—");
      node.title = value;
    }
    byId("plate-missing").hidden = !row || !missingReading(row);
  }

  function highlightAxes(position, attribute) {
    const grid = byId("plate-well-grid");
    for (const axis of grid.querySelectorAll(`.plate-axis[${attribute}]`)) axis.removeAttribute(attribute);
    if (!position) return;
    for (const value of [position[0], position.slice(1)]) {
      grid.querySelector(`[data-axis="${value}"]`)?.setAttribute(attribute, "");
    }
  }

  // Traverse the physical grid in reading order, never the order of an import.
  function nextPendingCell() {
    const cells = Array.from(byId("plate-well-grid").querySelectorAll(".plate-well:enabled"));
    const index = cells.findIndex(cell => cell.getAttribute("aria-pressed") === "true");
    const pending = cell => cell.dataset.status === "pending";
    return cells.slice(index + 1).find(pending) || (index > 0 && cells.slice(0, index).find(pending));
  }

  function selectRow(current) {
    const selected = current?.candidateId || "";
    candidateRows.querySelector('[aria-current="true"]')?.removeAttribute("aria-current");
    session.select(selected);
    const row = rowsById.get(selected);
    row?.setAttribute("aria-current", "true");
    const picker = byId("plate-well-sample"), open = byId("plate-open-sample");
    const sample = links.get(current?.sampleId);
    picker.value = sample?.id || "";
    picker.title = picker.selectedOptions[0]?.textContent || "";
    picker.disabled = !current?.valid || !links.size;
    open.disabled = !current?.valid || !sample;
    const unbind = byId("plate-unbind-sample");
    const reference = session.validId(current?.sampleId);
    unbind.hidden = !current?.sampleId;
    unbind.textContent = sample ? "清除孔内样本" : reference ? "清除样本引用" : "清除原表标记";
    byId("plate-well-current").textContent = current?.valid ? current.well : current ? "孔位无效" : "尚未选孔";
    const status = byId("plate-current-status");
    status.hidden = !current;
    if (current) {
      status.dataset.kind = current.status;
      status.innerHTML = icon(current.status);
      status.append(statuses[current.status]);
    }
    const next = nextPendingCell();
    byId("plate-next").disabled = !next;
    byId("plate-next").title = next ? "转到待复核孔 " + next.dataset.well : "当前筛选下没有其他待复核孔";
    byId("plate-locate").disabled = !row;
    page.querySelectorAll("[data-decision]").forEach(b => {
      b.disabled = !current?.valid;
      b.setAttribute("aria-pressed", String(b.dataset.decision === current?.status));
    });
    highlightAxes(current?.valid ? current.well : "", "data-selected");
    renderInspection(row);
    byId("plate-well-hint").textContent = !current ? (rowsById.size ? "当前筛选下没有检测孔。" : "添加检测孔后，可在这里关联样本。")
      : !current.valid ? "孔位重复或超出范围，请在表格中修正。"
      : state.sampleError ? "暂时无法读取实验样本，请重新打开排板。"
      : sample ? sampleTitle(sample)
      : reference ? "原样本未关联本实验，请在实验笔记中核对。"
      : current.sampleId ? `原表标记「${current.sampleId}」· 未关联样本`
      : !links.size ? "请先在实验笔记中关联样本，再从这里选择。"
      : "请选择本实验的样本。";
  }

  function describeWell(cell, missing) {
    cell.toggleAttribute("data-missing", missing);
    cell.title = `${cell.dataset.well} · ${statuses[cell.dataset.status]}${missing ? " · 缺读数" : ""}`;
    cell.setAttribute("aria-label", cell.title);
  }

  function paintWells() {
    const {items, current, invalid} = selection();
    const grid = byId("plate-well-grid");
    const overview = plateReviewOverview(items);
    const {columns, rows, positions, capacity} = overview;
    const filtered = Boolean(byId("plate-well-filter").value);
    const cells = [];
    for (const item of items) {
      const row = rowsById.get(item.candidateId);
      row.hidden = !item.visible;
      row.dataset.status = item.status;
      fieldOf(row, "well").setAttribute("aria-invalid", String(!item.valid));
    }
    function axis(label, row, col) {
      const span = document.createElement("span");
      span.className = "plate-axis";
      span.textContent = label;
      span.dataset.axis = label;
      span.dataset.direction = row === 1 ? "column" : "row";
      span.setAttribute("aria-hidden", "true");
      span.style.gridColumn = col;
      span.style.gridRow = row;
      cells.push(span);
    }
    if (state.entryId) {
      for (let c = 1; c <= columns; c++) axis(c, 1, c + 1);
      for (let r = 1; r <= rows; r++) {
        const letter = String.fromCharCode(64 + r);
        axis(letter, r + 1, 1);
        for (let c = 1; c <= columns; c++) {
          const well = letter + c;
          const item = positions.get(well);
          const cell = document.createElement("button");
          cell.type = "button";
          cell.dataset.position = well;
          cell.style.gridColumn = c + 1;
          cell.style.gridRow = r + 1;
          if (item) {
            cell.className = "plate-well";
            cell.dataset.well = well;
            cell.dataset.status = item.status;
            cell.innerHTML = icon(item.status);
            describeWell(cell, item.missing);
            cell.setAttribute("aria-pressed", String(item === current));
            cell.disabled = !item.visible;
            cell.onclick = () => {
              grid.querySelector('[aria-pressed="true"]')?.setAttribute("aria-pressed", "false");
              cell.setAttribute("aria-pressed", "true");
              selectRow(item);
              grid.querySelectorAll("[data-position]").forEach(b => { b.tabIndex = b === cell ? 0 : -1; });
            };
          } else if (item === null) {
            cell.className = "plate-conflict";
            cell.title = well + " · 孔位重复";
            cell.setAttribute("aria-label", cell.title);
            cell.innerHTML = icon("close");
            cell.disabled = true;
          } else {
            cell.className = "plate-vacant";
            cell.tabIndex = !items.length && well === "A1" ? 0 : -1;
            cell.disabled = Boolean(invalid) || filtered;
            cell.title = "添加候选孔 " + well;
            cell.setAttribute("aria-label", cell.title);
            cell.onclick = () => run(() => addWell(well));
          }
          cells.push(cell);
        }
      }
    }
    grid.replaceChildren(...cells);
    const firstTarget = grid.querySelector('[aria-pressed="true"]:enabled') || grid.querySelector('button:enabled');
    grid.querySelectorAll('button').forEach(b => { b.tabIndex = firstTarget === b ? 0 : -1; });
    grid.hidden = !state.entryId;
    grid.dataset.capacity = capacity;
    grid.style.setProperty("--plate-columns", columns);
    byId("plate-well-tip").textContent = filtered ? "切回全部状态后可点空孔添加" : "点空孔添加，选中已有孔进行复核";
    byId("plate-well-error").textContent = invalid ? "孔位须为 A1 到 P24，且同一板次不能重复。" : "";
    renderOverview(overview);
    selectRow(current);
    const active = grid.querySelector('[aria-pressed="true"]');
    if (active) {
      // Keep the surrounding editor still, including for a sparse plate with only P24.
      if (active.offsetTop < grid.scrollTop || active.offsetTop + active.offsetHeight > grid.scrollTop + grid.clientHeight)
        grid.scrollTop = active.offsetTop - grid.clientHeight / 2;
      if (active.offsetLeft < grid.scrollLeft || active.offsetLeft + active.offsetWidth > grid.scrollLeft + grid.clientWidth)
        grid.scrollLeft = active.offsetLeft - grid.clientWidth / 2;
    }
    return invalid;
  }

  // Arrow keys move focus only. Native Enter and Space retain the button action.
  function moveWellFocus(event) {
    const cell = event.target.closest("button[data-position]");
    if (!cell || event.altKey || event.ctrlKey || event.metaKey) return;
    const directions = {ArrowLeft: [0,-1], ArrowRight: [0,1], ArrowUp: [-1,0], ArrowDown: [1,0]};
    const step = directions[event.key];
    if (!step) return;
    event.preventDefault();
    let row = cell.dataset.position.charCodeAt(0), col = Number(cell.dataset.position.slice(1));
    for (;;) {
      row += step[0];
      col += step[1];
      const next = event.currentTarget.querySelector(`[data-position="${String.fromCharCode(row)}${col}"]`);
      if (!next) break;
      if (!next.disabled) {
        next.focus();
        break;
      }
    }
  }

  function renderChangeSummary() {
    const summary = byId("plate-review-change-summary"), save = byId("plate-review-save");
    save.disabled = true;
    if (!state.candidates.length) {
      summary.textContent = "尚无候选孔位";
      return;
    }
    if (inputJson.value.trim() && inputJson.value !== importedText) {
      summary.textContent = "导入区有新内容，请先读取或清空后再保存。";
      return;
    }
    try {
      const candidates = readCandidates();
      const corrections = correctionList(candidates, "待保存人工修订");
      const confirmed = readConfirmations().filter(item => item.status === "confirmed").length;
      summary.textContent = `${candidates.length} 个检测孔 · ${confirmed} 个已确认 · ${Math.max(0, corrections.length - (state.review?.manual_corrections?.length || 0))} 条待写入修订`;
      save.disabled = !state.entryId || Boolean(byId("plate-well-error").textContent);
    } catch (error) {
      summary.textContent = errorMessage(error);
    }
  }
  function renderHistory() {
    historyOutput.hidden = true;
    historyOutput.textContent = "";
    historyList.replaceChildren();
    byId("plate-history-count").textContent = state.versions.length || "";
    if (!state.review || !state.versions.length) {
      const empty = document.createElement("li");
      empty.className = "plate-review-empty";
      empty.innerHTML = icon("file");
      empty.append("保存后可在这里查看每次修订。");
      historyList.append(empty);
      return;
    }
    for (const version of state.versions) {
      const item = document.createElement("li");
      const button = document.createElement("button");
      button.type = "button";
      const strong = document.createElement("strong");
      strong.textContent = `版本 ${version.revision}`;
      const time = document.createElement("time");
      time.textContent = formatTime(version.created_at);
      const small = document.createElement("small");
      small.textContent = version.reason;
      button.append(strong, time, small);
      button.dataset.revision = version.revision;
      button.setAttribute("aria-expanded", "false");
      button.setAttribute("aria-controls", historyOutput.id);
      button.onclick = () => run(() => showHistory(version.revision));
      item.append(button);
      historyList.append(item);
    }
  }


  const context = () => ({entryId: state.entryId, reviewId: state.review?.id, dirty: state.dirty, busy: state.busy});
  const notifyContext = () => document.dispatchEvent(new Event("colorlens:plate-context"));

  function renderEditor(keepDraft) {
    const review = state.review;
    book().adoptPlateEntry(state.entries.find(e=>e.id===state.entryId));
    renderEntryOptions();
    renderRecordOptions();
    links = new Map(state.samples.map(item => [item.id, item]));
    const picker = byId("plate-well-sample");
    picker.replaceChildren(new Option("选择本实验的样本", ""));
    for (const sample of links.values()) picker.append(new Option(sampleTitle(sample), sample.id));
    if (!keepDraft) {
      rowsEdited = false;
      byId("plate-review-label").value = review?.plate_label || (state.entryId ? `${entryTitle(state.entryId)} · 排板复核` : "");
      byId("plate-review-source-kind").value = review?.source_kind || "manual";
      byId("plate-review-source-label").value = review?.source_label || "手工录入";
      byId("plate-review-reason").value = "";
      importedText = inputJson.value = "";
      rawJson.value = "";
      rawJson.placeholder = review ? "留空保留原始记录" : "可选，粘贴原始记录";
      if (!state.selected) byId("plate-well-filter").value = "";
      renderRows();
      renderHistory();
    } else {
      // Keep even incomplete numbers, row notes, a pasted draft and the current filters.
      for (const row of rowsById.values()) {
        const id = fieldOf(row, "sample_id").dataset.sampleId;
        if (id) bindSample(row, id);
      }
    }
    updateBinding();
    paintWells();
    renderChangeSummary();
    notifyContext();
  }

  function changed() {
    const firstEdit = !state.dirty;
    session.edit();
    updateBinding();
    renderChangeSummary();
    setStatus("复核内容尚未保存。");
    if (firstEdit) notifyContext();
  }

  async function applyCandidateJson(example = false) {
    let parsed = sampleCandidates;
    if (!example) {
      try { parsed = JSON.parse(inputJson.value); } catch { throw new Error("候选孔位的 JSON 格式有误。"); }
    }
    if (!Array.isArray(parsed) || !parsed.length || parsed.length > 384) throw new Error("请提供 1 到 384 条候选孔位。");
    const normalized = parsed.map((item, index) => {
      if (!item || typeof item !== "object" || Array.isArray(item)) throw new Error(`第 ${index + 1} 行格式有误。`);
      const values = {...item};
      for (const [field, label] of Object.entries(labels)) if (Object.hasOwn(item, label)) values[field] = item[label];
      return normalizeCandidate(values, index);
    });
    const seenIds = new Set();
    for (const candidate of normalized) {
      if (!candidate.candidate_id || seenIds.has(candidate.candidate_id)) throw new Error("候选孔编号不能为空且不能重复。");
      seenIds.add(candidate.candidate_id);
    }
    const token = state.serial;
    if ((rowsEdited || rowsById.size || (example && inputJson.value.trim())) &&
        !await book().confirmAction("替换当前孔位", "将替换表格和未保存的逐孔备注。板名、来源和保存原因会保留。")) return;
    if (state.serial !== token || !state.opened) return;
    state.candidates = normalized;
    if (!state.review) state.baseCandidates = clone(normalized);
    session.select("");
    byId("plate-well-filter").value = "";
    if (example) {
      inputJson.value = "";
      if (!rawJson.value.trim()) rawJson.value = JSON.stringify({来源: "虚构示例", 读数: sampleCandidates.map(item => item.raw_value)});
    }
    importedText = inputJson.value;
    rowsEdited = true;
    renderRows(new Map());
    paintWells();
    changed();
    setStatus(`已读取 ${normalized.length} 个候选孔位，请逐孔复核后保存。`);
  }

  function addWell(requested = "") {
    if (!state.entryId) throw new Error("请先选择实验。");
    const used = new Set(Array.from(rowsById.values(), wellOf));
    if (requested && used.has(requested)) throw new Error("该孔已有记录，请先复核。");
    // Finish an 8 × 12 plate before extending it to 16 × 24. An explicitly
    // entered coordinate beyond H12 already denotes the larger plate.
    const columns = used.size < 96 && !Array.from(used).some(value =>
      isPlateCoordinate(value) && (value[0] > "H" || Number(value.slice(1)) > 12)) ? 12 : 24;
    const well = requested || Array.from({length: columns === 12 ? 96 : 384}, (_, i) =>
      String.fromCharCode(65 + Math.floor(i / columns)) + (i % columns + 1)).find(value => !used.has(value));
    if (!well || rowsById.size >= 384) throw new Error("每块板最多可录入 384 个检测孔。");
    const candidate = normalizeCandidate({candidate_id: crypto.randomUUID(), well}, rowsById.size);
    if (!rowsById.size) candidateRows.replaceChildren();
    state.candidates = [...state.candidates, candidate];
    appendRow(candidate);
    session.select(candidate.candidate_id);
    byId("plate-well-filter").value = "";
    rowsEdited = true;
    paintWells();
    changed();
    fieldOf(rowsById.get(state.selected), "well").select();
  }

  function resetConfirmation(row) {
    statusOf(row).value = "pending";
    const filter = byId("plate-well-filter");
    if (filter.value && filter.value !== "pending") filter.value = "";
  }

  function chooseSample(id) {
    const row = rowsById.get(state.selected);
    if (!row || (id && !links.has(id)) || id === sampleOf(row)) return;
    bindSample(row, id);
    resetConfirmation(row);
    rowsEdited = true;
    paintWells();
    changed();
  }

  async function openSample() {
    const {current} = selection();
    if (!current?.valid || !links.has(current.sampleId)) throw new Error("请先为有效检测孔选择本实验的样本。");
    const trace = session.traceTicket(current);
    const hint = byId("plate-well-hint");
    hint.textContent = "正在核对样本与来源实验…";
    try {
      const opened = await window.ColorLensSamples.openFromPlate({
        ...trace,
        back: async () => {
          const row = rowsById.get(current.candidateId);
          if (!trace.canReturn() || !row || wellOf(row) !== current.well || sampleOf(row) !== current.sampleId) {
            throw new Error("原板次或检测孔已变更，请从排板复核重新选择。");
          }
          const resumed = await session.open({entryId: trace.entryId, ...(trace.reviewId && {reviewId: trace.reviewId})}, true);
          if (resumed && trace.canReturn()) {
            const cell = byId("plate-well-grid").querySelector('[aria-pressed="true"]');
            cell?.scrollIntoView({block: "center", inline: "nearest"});
            cell?.focus({preventScroll: true});
          }
          return resumed;
        }
      });
      if (!opened && trace.current()) selectRow(current);
    } catch (error) {
      if (trace.current()) hint.textContent = errorMessage(error);
    }
  }

  async function showHistory(revision) {
    historyOutput.hidden = true;
    historyList.querySelector('[aria-expanded="true"]')?.setAttribute("aria-expanded", "false");
    const result = await session.history(revision);
    if (!result) return;
    const {snapshot} = result;
    const confirmations = new Map(snapshot.confirmed_wells.map(item => [item.candidate_id, item]));
    const lines = snapshot.candidate_wells.map(item => {
      const confirmation = confirmations.get(item.candidate_id);
      const name = session.validId(item.sample_id) ? links.get(item.sample_id)?.code || "已关联样本" : item.sample_id;
      return [item.well, name, item.group, item.raw_value, item.unit, statuses[confirmation?.status || "pending"], confirmation?.note]
        .filter(value => value || value === 0).join(" · ");
    });
    historyOutput.hidden = false;
    historyList.querySelector(`[data-revision="${revision}"]`)?.setAttribute("aria-expanded", "true");
    historyOutput.textContent = [`第 ${revision} 版 · ${formatTime(result.created_at)}`, result.reason,
      snapshot.plate_label, `实验第 ${snapshot.entry_revision} 版`, snapshot.source_label, ...lines].join("\n");
  }

  async function save() {
    if (!state.entryId) throw new Error("请先选择实验记录。");
    if (inputJson.value.trim() && inputJson.value !== importedText) throw new Error("请先读取导入区中的孔位数据。");
    if (selection().invalid) throw new Error("请先修正重复或无效的检测孔。");
    const candidates = readCandidates();
    const reason = byId("plate-review-reason").value.trim() || (state.review ? "保存排板新修订" : "创建排板复核记录");
    const payload = {
      plate_label: byId("plate-review-label").value.trim(),
      source_kind: byId("plate-review-source-kind").value,
      source_label: byId("plate-review-source-label").value.trim(),
      raw_input: parseRawInput(candidates),
      candidate_wells: candidates,
      confirmed_wells: readConfirmations(),
      manual_corrections: correctionList(candidates, reason),
      reason
    };
    page.dataset.busy = "true";
    page.inert = true;
    setStatus("正在保存排板修订…");
    try {
      const saving = session.save(payload);
      notifyContext();
      await saving;
    } finally {
      page.dataset.busy = "false";
      page.inert = false;
      notifyContext();
    }
  }

  function mountWellPicker() {
    const notice = page.querySelector(".plate-review-notice");
    notice.replaceChildren(byId("plate-review-state"));
    const header = page.querySelector(".plate-review-header");
    byId("plate-review-heading").textContent = "排板与复核";
    header.querySelector("p").replaceWith(notice);
    header.querySelector(".eyebrow").remove();
    header.firstElementChild.insertAdjacentHTML("afterbegin", '<span class="p4-seal">' + icon("plate") + '</span>');
    byId("plate-review-close").innerHTML = icon("back") + '<span id="plate-return-label">返回分析</span>';
    for (const [id, name] of [["refresh","refresh"],["new","plus"],["save","save"],["apply-json","import"]])
      byId("plate-review-" + id).insertAdjacentHTML("afterbegin", icon(name));
    const titles = page.querySelectorAll(".plate-review-card > .panel-header");
    const review = document.createElement("button");
    review.id = "plate-review-jump";
    review.type = "button";
    review.className = "button secondary";
    review.innerHTML = icon("save") + "核对并保存";
    review.title = "转到修订说明与保存按钮";
    review.onclick = () => {
      const reason = byId("plate-review-reason");
      reason.scrollIntoView({block: "center", behavior: "instant"});
      reason.focus({preventScroll:true});
    };
    titles[0].append(review);
    titles[0].firstElementChild.innerHTML = heading("target", "孔位复核") + '<span id="plate-format"></span><span id="plate-reviewed-inline"></span>';
    titles[1].firstElementChild.innerHTML = heading("link","当前对象");
    titles[2].firstElementChild.innerHTML = heading("history","修订历史") + '<span id="plate-history-count"></span>';
    const sidebar = page.querySelector(".plate-review-side");
    const keys = {...statuses, vacant:"空孔", missing:"缺读数"};
    sidebar.insertAdjacentHTML("afterbegin", `
      <section class="panel plate-review-card plate-metrics">
        <div class="panel-header">${heading("progress", "复核进度")}<strong id="plate-count-reviewed"></strong></div>
        <div class="plate-meters">
          <div id="plate-progress" role="progressbar" aria-label="已复核" aria-valuemin="0" aria-valuemax="100">
            <i data-kind="confirmed"></i><i data-kind="rejected"></i>
          </div>
          <div class="plate-counts">${Object.entries(keys).map(([key,label]) =>
            '<div>'+mark(key)+label+'<b id="plate-count-'+key+'"></b></div>').join("")}</div>
        </div>
      </section>`);
    const terms = ["实验名称", "实验版本", "板次名称", "排板版本"];
    byId("plate-review-binding").querySelectorAll("dt").forEach((node, i) => { node.textContent = terms[i]; });
    page.querySelectorAll(".plate-review-table th")[1].textContent = "样本或原表标记";
    byId("plate-review-reason").placeholder = "例如，核对了 A1 到 A8 的样本和读数";
    byId("plate-review-source-label").required = true;
    byId("plate-review-load-sample").textContent = "载入虚构示例";
    const tools = form.querySelector(".plate-review-input-tools");
    const details = document.createElement("details");
    details.className = "plate-review-import";
    details.innerHTML = "<summary>导入孔位数据与原始记录</summary>";
    tools.before(details);
    details.append(tools);
    const section = document.createElement("section");
    section.className = "plate-wells";
    section.setAttribute("aria-label", "检测孔位图");
    section.innerHTML = `
      <div class="plate-well-actions">
        <strong id="plate-tally"></strong><small id="plate-well-tip"></small>
        <button id="plate-next" type="button" class="button secondary">下个待复核 ${icon("next")}</button>
        <select id="plate-well-filter" aria-label="按复核状态筛选">
          <option value="">全部状态</option><option value="pending">待复核</option>
          <option value="confirmed">已确认</option><option value="rejected">已排除</option>
        </select>
        <button id="plate-well-add" type="button" class="button secondary">${icon("plus")}添加检测孔</button>
      </div>
      <p id="plate-filter-empty" hidden>没有符合条件的孔位，切回全部状态可继续录入。</p>
      <div class="plate-deck">
        <div class="plate-carrier">
          <div id="plate-well-grid" role="group" aria-label="选择检测孔，方向键定位，回车选择" hidden></div>
          <div id="plate-well-error" role="alert"></div>
          <div class="plate-key">${Object.entries(statuses).map(([key,text])=>'<span>'+mark(key)+text+'</span>').join("")}<span>${mark("vacant")}空孔</span></div>
        </div>
        <section class="plate-probe" aria-label="所选孔位">
          <div class="plate-read-head"><span>检测孔</span><strong id="plate-well-current"></strong>
            <span id="plate-current-status" hidden></span>
            <button type="button" class="button secondary" id="plate-locate">${icon("table")}编辑明细</button></div>
          <div class="plate-reads"><span>原始读数 <strong id="plate-display-raw_value"></strong></span>
            <span>解析读数 <strong id="plate-display-parsed_value"></strong> <small id="plate-display-unit"></small></span>
            <small id="plate-missing" hidden>缺读数</small></div>
          <div class="plate-decisions" role="group" aria-label="设置当前孔复核状态">
            ${Object.entries(statuses).map(([key,label])=>'<button type="button" data-decision="'+key+'">'+icon(key)+label+'</button>').join("")}
          </div>
          <p id="plate-well-hint" role="status"></p>
          <div class="plate-well-actions">
            <select id="plate-well-sample" aria-label="为所选检测孔指定样本" disabled></select>
            <button id="plate-unbind-sample" type="button" class="button secondary" hidden>清除孔内样本</button>
            <button id="plate-open-sample" type="button" class="button primary" disabled>${icon("vial")}查看样本与冻存位置</button>
          </div>
        </section>
      </div>`;
    form.prepend(section);
    const grid = byId("plate-well-grid");
    grid.onkeydown = moveWellFocus;
    grid.onpointerover = e => highlightAxes(e.target.closest("[data-position]")?.dataset.position,"data-hover");
    grid.onpointerleave = () => highlightAxes(null,"data-hover");
    byId("plate-next").onclick = () => {
      const target = nextPendingCell();
      if (!target || state.busy) return;
      target.click();
      target.scrollIntoView({block: "nearest", inline: "nearest"});
      target.focus({preventScroll: true});
    };
    byId("plate-locate").onclick = () => {
      const row = rowsById.get(state.selected);
      if (row) fieldOf(row, "raw_value").focus();
    };
    section.querySelectorAll("[data-decision]").forEach(button => {
      button.onclick = () => {
        const row = rowsById.get(state.selected);
        if (!row || row.hidden || state.busy) return;
        const field = statusOf(row);
        if (field.value === button.dataset.decision) return;
        field.value = button.dataset.decision;
        field.dispatchEvent(new Event("input",{bubbles:true}));
        field.dispatchEvent(new Event("change",{bubbles:true}));
      };
    });
    form.querySelector(".plate-review-form-grid").insertAdjacentHTML("beforebegin",heading("file","板次与来源"));
    form.querySelector(".plate-review-table-wrap").insertAdjacentHTML("beforebegin",heading("table","逐孔明细"));
    byId("plate-well-add").onclick = () => run(() => addWell());
    byId("plate-well-filter").onchange = paintWells;
    byId("plate-well-sample").onchange = event => {
      if (event.target.value) chooseSample(event.target.value);
      else selectRow(selection().current);
    };
    byId("plate-unbind-sample").onclick = () => chooseSample("");
    byId("plate-open-sample").onclick = () => run(openSample);
  }

  const open = options => session.open(options);
  const close = () => state.entryId ? book().openEntry(state.entryId) : book().openAnalysisPath("photo");
  function run(operation) {
    return Promise.resolve().then(operation).catch(error => {
      setStatus(errorMessage(error), true);
      return false;
    });
  }

  function init() {
    mountWellPicker();
    renderEntryOptions();
    renderRecordOptions();
    renderRows();
    paintWells();
    updateBinding();
    for (const id of ["open-plate-review", "pwb-open-plate-review"]) {
      const button = byId(id);
      if (button && !button.onclick) button.onclick = () => run(() => open({entryId:book().getEntry()?.id}));
    }
    byId("plate-review-close").onclick = () => run(close);
    byId("plate-review-refresh").onclick = () => session.load({refresh: true});
    byId("plate-review-new").onclick = () => session.load({create: true});
    entrySelect.onchange = () => {
      const entryId = entrySelect.value;
      entrySelect.value = state.entryId;
      entrySelect.title = entrySelect.selectedOptions[0]?.textContent || "";
      if (entryId) return session.load({entryId});
    };
    recordSelect.onchange = () => {
      const reviewId = recordSelect.value;
      recordSelect.value = state.review?.id || "";
      recordSelect.title = recordSelect.selectedOptions[0]?.textContent || "";
      return session.load(reviewId ? {entryId: state.entryId, reviewId} : {create: true});
    };
    byId("plate-review-apply-json").onclick = () => run(applyCandidateJson);
    byId("plate-review-load-sample").onclick = () => run(() => applyCandidateJson(true));
    form.onsubmit = event => {
      event.preventDefault();
      return run(save);
    };
    candidateRows.addEventListener("focusin", event => {
      const row = event.target.closest("tr[data-candidate-id]");
      if (!row || row.dataset.candidateId === state.selected) return;
      session.select(row.dataset.candidateId);
      paintWells();
    });
    form.addEventListener("input", event => {
      if (event.target.closest(".plate-wells")) return;
      if (candidateRows.contains(event.target)) {
        rowsEdited = true;
        const row = event.target.closest("tr");
        if (["sample_id", "well", "raw_value", "parsed_value", "unit"].includes(event.target.dataset.plateField)) resetConfirmation(row);
        if (event.target.dataset.plateConfirmation === "status" ||
            ["sample_id", "well", "raw_value", "parsed_value", "unit"].includes(event.target.dataset.plateField)) paintWells();
      }
      changed();
    });
    window.addEventListener("beforeunload", event => {
      if (state.dirty || state.busy) { event.preventDefault(); event.returnValue = ""; }
    });
    window.ColorLensPlateReview = {
      open, close, context, isOpen: () => state.opened, leave: session.leave, mayLeave: () => !state.busy
    };
  }

  document.addEventListener("DOMContentLoaded", init);
})();
