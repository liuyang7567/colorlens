(() => {
  "use strict";

  const byId = id => document.getElementById(id);
  const page = byId("plate-review-page");
  if (!page) return;

  const analysisView = byId("analysis-view");
  const entrySelect = byId("plate-review-entry-select");
  const recordSelect = byId("plate-review-record-select");
  const candidateRows = byId("plate-review-candidate-rows");
  const historyList = byId("plate-review-history");
  const historyOutput = byId("plate-review-history-output");
  const allowedCorrectionFields = ["well", "sample_id", "group", "raw_value", "parsed_value", "role", "unit"];
  const sampleCandidates = [
    {candidate_id: "candidate-a", well: "A1", sample_id: "S-01", group: "对照", role: "sample", unit: "AU", raw_value: "0.42", parsed_value: 0.42, source_row: 2},
    {candidate_id: "candidate-b", well: "A2", sample_id: "S-02", group: "处理", role: "sample", unit: "AU", raw_value: "0.84", parsed_value: 0.84, source_row: 3},
    {candidate_id: "candidate-c", well: "A3", sample_id: "S-03", group: "处理", role: "sample", unit: "AU", raw_value: "0.79", parsed_value: 0.79, source_row: 4},
    {candidate_id: "candidate-d", well: "A4", sample_id: "Blank", group: "空白", role: "blank", unit: "AU", raw_value: "0.08", parsed_value: 0.08, source_row: 5}
  ];
  const state = {
    serial: 0,
    entries: [],
    records: [],
    entryId: "",
    entryRevision: 0,
    review: null,
    baseCandidates: [],
    candidates: [],
    versions: [],
    opened: false,
    busy: false
  };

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
    node.textContent = message || "";
    node.dataset.error = String(Boolean(error));
  }

  function setBusy(value) {
    state.busy = value;
    page.dataset.busy = String(value);
    page.inert = value;
  }

  function currentToken(token, entryId = state.entryId, reviewId = state.review?.id || "") {
    return token === state.serial && state.entryId === entryId && (state.review?.id || "") === reviewId;
  }

  function updateBinding() {
    const values = [
      state.entryId || "—",
      state.entryId ? String(state.entryRevision || "—") : "—",
      state.review?.id || "—",
      state.review ? String(state.review.revision) : "—"
    ];
    [...byId("plate-review-binding").querySelectorAll("dd")].forEach((node, index) => { node.textContent = values[index]; });
    byId("plate-review-entry-identity").textContent = state.entryId
      ? `entry_id ${state.entryId} · entry_revision ${state.entryRevision}`
      : "未选择实验记录";
    byId("plate-review-record-identity").textContent = state.review
      ? `review ${state.review.id.slice(0, 8)} · revision ${state.review.revision}`
      : "新建排板记录";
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
      const option = new Option(`${entry.data?.title || "未命名实验"} · ${entry.data?.date || "无日期"} · ${entry.data?.status === "complete" ? "已完成" : "进行中"}`, entry.id);
      option.title = entry.id;
      entrySelect.append(option);
    }
    entrySelect.value = state.entryId;
  }

  function renderRecordOptions() {
    recordSelect.replaceChildren(new Option("新建排板复核", ""));
    for (const item of state.records) {
      const option = new Option(`${item.plate_label || "未命名板次"} · revision ${item.revision}`, item.id);
      option.title = `${item.id} · entry_id ${item.entry_id}`;
      recordSelect.append(option);
    }
    recordSelect.disabled = !state.entryId;
    recordSelect.value = state.review?.id || "";
  }

  function confirmationMap() {
    return new Map((state.review?.confirmed_wells || []).map(item => [item.candidate_id, item]));
  }

  function renderRows() {
    candidateRows.replaceChildren();
    if (!state.candidates.length) {
      const row = document.createElement("tr");
      const cell = document.createElement("td");
      cell.colSpan = 9;
      cell.className = "plate-review-empty";
      cell.textContent = "先选择实验记录，或读取候选孔位 JSON。";
      row.append(cell);
      candidateRows.append(row);
      return;
    }
    const confirmations = confirmationMap();
    const fields = ["sample_id", "group", "role", "unit", "raw_value", "parsed_value"];
    for (const candidate of state.candidates) {
      const row = document.createElement("tr");
      row.dataset.candidateId = candidate.candidate_id;
      const wellCell = document.createElement("td");
      const well = document.createElement("input");
      well.type = "text";
      well.value = candidate.well;
      well.dataset.plateField = "well";
      well.setAttribute("aria-label", `${candidate.candidate_id} 孔位`);
      const id = document.createElement("small");
      id.className = "plate-review-candidate-id";
      id.textContent = candidate.candidate_id;
      wellCell.append(well, id);
      row.append(wellCell);
      for (const field of fields) {
        const cell = document.createElement("td");
        const input = document.createElement("input");
        input.type = "text";
        input.value = candidate[field] === null || candidate[field] === undefined ? "" : String(candidate[field]);
        input.dataset.plateField = field;
        input.setAttribute("aria-label", `${candidate.candidate_id} ${field}`);
        cell.append(input);
        row.append(cell);
      }
      const statusCell = document.createElement("td");
      const status = document.createElement("select");
      status.dataset.plateConfirmation = "status";
      for (const value of ["pending", "confirmed", "rejected"]) status.append(new Option(value, value));
      status.value = confirmations.get(candidate.candidate_id)?.status || "pending";
      status.setAttribute("aria-label", `${candidate.candidate_id} 确认状态`);
      statusCell.append(status);
      row.append(statusCell);
      const noteCell = document.createElement("td");
      const note = document.createElement("input");
      note.type = "text";
      note.value = confirmations.get(candidate.candidate_id)?.note || "";
      note.dataset.plateConfirmation = "note";
      note.setAttribute("aria-label", `${candidate.candidate_id} 逐孔备注`);
      noteCell.append(note);
      row.append(noteCell);
      candidateRows.append(row);
    }
  }

  function readCandidates() {
    const rows = [...candidateRows.querySelectorAll("tr[data-candidate-id]")];
    if (!rows.length) throw new Error("请先读取至少一个候选孔位。");
    const sourceById = new Map(state.candidates.map(item => [item.candidate_id, item]));
    return rows.map(row => {
      const value = field => row.querySelector(`[data-plate-field="${field}"]`).value;
      const parsedText = value("parsed_value").trim();
      const parsed = parsedText === "" ? null : Number(parsedText);
      if (parsed !== null && !Number.isFinite(parsed)) throw new Error(`${row.dataset.candidateId} 的解析读数不是有效数字。`);
      const source = sourceById.get(row.dataset.candidateId) || {};
      return {
        candidate_id: row.dataset.candidateId,
        well: value("well").trim().toUpperCase(),
        sample_id: value("sample_id").trim(),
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
    if (!text) return {entry_id: state.entryId, entry_revision: state.entryRevision, candidate_count: candidates.length};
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

  function renderChangeSummary() {
    if (!state.candidates.length) {
      byId("plate-review-change-summary").textContent = "尚无候选孔位";
      byId("plate-review-save").disabled = true;
      return;
    }
    try {
      const candidates = readCandidates();
      const corrections = correctionList(candidates, "待保存人工修订");
      const confirmed = readConfirmations().filter(item => item.status === "confirmed").length;
      byId("plate-review-change-summary").textContent = `${candidates.length} 个候选孔位 · ${confirmed} 个已确认 · ${Math.max(0, corrections.length - (state.review?.manual_corrections?.length || 0))} 条待写入修订`;
      byId("plate-review-save").disabled = !state.entryId;
    } catch (error) {
      byId("plate-review-change-summary").textContent = errorMessage(error);
      byId("plate-review-save").disabled = true;
    }
  }

  function renderHistory() {
    historyList.replaceChildren();
    if (!state.review || !state.versions.length) {
      const empty = document.createElement("li");
      empty.className = "plate-review-empty";
      empty.textContent = "保存后显示不可变版本。";
      historyList.append(empty);
      historyOutput.hidden = true;
      return;
    }
    for (const version of state.versions) {
      const item = document.createElement("li");
      const button = document.createElement("button");
      button.type = "button";
      const strong = document.createElement("strong");
      strong.textContent = `版本 ${version.revision}`;
      const small = document.createElement("small");
      small.textContent = `${formatTime(version.created_at)} · ${version.reason}`;
      button.append(strong, small);
      button.onclick = () => run(() => showHistory(version.revision));
      item.append(button);
      historyList.append(item);
    }
  }

  function renderEditor() {
    const review = state.review;
    byId("plate-review-label").value = review?.plate_label || (state.entryId ? `${entryTitle(state.entryId)} · 排板复核` : "");
    byId("plate-review-source-kind").value = review?.source_kind || "manual";
    byId("plate-review-source-label").value = review?.source_label || "隔离工作台输入";
    byId("plate-review-reason").value = "";
    byId("plate-review-candidate-json").value = state.candidates.length ? JSON.stringify(state.candidates, null, 2) : "";
    byId("plate-review-raw-json").value = review?.raw_input ? JSON.stringify(review.raw_input, null, 2) : state.entryId ? JSON.stringify({entry_id: state.entryId, entry_revision: state.entryRevision}, null, 2) : "";
    renderRows();
    renderRecordOptions();
    renderHistory();
    updateBinding();
    renderChangeSummary();
  }

  function prepareNew() {
    state.review = null;
    state.baseCandidates = [];
    state.candidates = [];
    state.versions = [];
    renderEditor();
    setStatus(state.entryId ? "可读取候选孔位并创建新的排板复核记录。" : "请先选择实验记录。");
  }

  function applyCandidateJson() {
    let parsed;
    try { parsed = JSON.parse(byId("plate-review-candidate-json").value); } catch { throw new Error("候选孔位 JSON 格式错误。"); }
    if (!Array.isArray(parsed) || !parsed.length) throw new Error("候选孔位 JSON 必须是非空数组。");
    const normalized = parsed.map(normalizeCandidate);
    const seenIds = new Set();
    for (const candidate of normalized) {
      if (!candidate.candidate_id || seenIds.has(candidate.candidate_id)) throw new Error("候选孔编号不能为空且不能重复。");
      seenIds.add(candidate.candidate_id);
    }
    state.candidates = normalized;
    if (!state.review) state.baseCandidates = clone(normalized);
    renderEditor();
    setStatus(`已读取 ${normalized.length} 个候选孔位，仍需保存。`);
  }

  function loadSample() {
    byId("plate-review-candidate-json").value = JSON.stringify(sampleCandidates, null, 2);
    if (!byId("plate-review-raw-json").value.trim()) byId("plate-review-raw-json").value = JSON.stringify({source: "隔离模拟数据", rows: sampleCandidates.map(item => ({well: item.well, signal: item.raw_value}))}, null, 2);
    applyCandidateJson();
  }

  async function loadEntries() {
    const token = ++state.serial;
    setStatus("正在读取本机实验记录…");
    const result = await api("/api/notebook?trash=false");
    if (token !== state.serial) return;
    state.entries = (result.entries || []).filter(item => item && item.id && item.data);
    renderEntryOptions();
    const linked = window.ColorLensNotebook?.getEntry?.();
    const preferred = state.entryId && state.entries.some(item => item.id === state.entryId)
      ? state.entryId
      : linked && state.entries.some(item => item.id === linked.id) ? linked.id : state.entries[0]?.id || "";
    if (preferred) {
      entrySelect.value = preferred;
      await chooseEntry(preferred);
    } else {
      state.entryId = "";
      state.records = [];
      prepareNew();
    }
  }

  async function chooseEntry(entryId) {
    const token = ++state.serial;
    state.entryId = entryId;
    state.entryRevision = 0;
    state.records = [];
    state.review = null;
    state.baseCandidates = [];
    state.candidates = [];
    state.versions = [];
    renderEditor();
    if (!entryId) {
      setStatus("请先选择实验记录。");
      return;
    }
    setStatus("正在读取该实验的排板记录…");
    const result = await api(`/api/plate-review?entry_id=${encodeURIComponent(entryId)}`);
    if (token !== state.serial || state.entryId !== entryId) return;
    if (result.entry_id !== entryId) throw new Error("排板列表与当前 entry_id 不一致。");
    state.entryRevision = Number(result.entry_revision);
    state.records = result.items || [];
    renderRecordOptions();
    updateBinding();
    if (state.records.length) await chooseReview(state.records[0].id);
    else prepareNew();
  }

  async function chooseReview(reviewId) {
    const entryId = state.entryId;
    const token = ++state.serial;
    if (!reviewId) {
      prepareNew();
      return;
    }
    state.review = null;
    state.candidates = [];
    state.baseCandidates = [];
    state.versions = [];
    renderEditor();
    setStatus("正在读取候选孔位与修订历史…");
    const result = await api(`/api/plate-review/detail/${reviewId}`);
    if (!currentToken(token, entryId, "")) return;
    if (!result.review || result.review.entry_id !== entryId) throw new Error("排板详情与当前 entry_id 不一致，已拒绝显示。");
    state.review = result.review;
    state.entryRevision = Number(result.review.entry_revision);
    state.candidates = clone(result.review.candidate_wells || []);
    state.baseCandidates = clone(result.review.candidate_wells || []);
    state.versions = result.versions || [];
    renderEditor();
    setStatus(`已读取 ${state.candidates.length} 个候选孔位 · revision ${state.review.revision}`);
  }

  async function showHistory(revision) {
    if (!state.review) return;
    const entryId = state.entryId;
    const reviewId = state.review.id;
    const token = state.serial;
    const result = await api(`/api/plate-review/revision/${reviewId}/${revision}`);
    if (token !== state.serial || state.entryId !== entryId || state.review?.id !== reviewId) return;
    if (result.entry_id !== entryId || result.review_id !== reviewId || Number(result.revision) !== Number(revision)) throw new Error("历史版本与当前对象不一致。");
    if (result.snapshot?.entry_id !== entryId) throw new Error("历史快照的 entry_id 不一致。");
    historyOutput.hidden = false;
    historyOutput.textContent = `版本 ${result.revision}\n原因：${result.reason}\n时间：${formatTime(result.created_at)}\n\n${JSON.stringify(result.snapshot, null, 2)}`;
  }

  async function save(event) {
    event.preventDefault();
    if (!state.entryId) throw new Error("请先选择实验记录。");
    const candidates = readCandidates();
    const reason = byId("plate-review-reason").value.trim() || (state.review ? "保存排板新修订" : "创建排板复核记录");
    const payload = {
      entry_id: state.entryId,
      entry_revision: state.entryRevision,
      plate_label: byId("plate-review-label").value.trim(),
      source_kind: byId("plate-review-source-kind").value,
      source_label: byId("plate-review-source-label").value.trim(),
      raw_input: parseRawInput(candidates),
      candidate_wells: candidates,
      confirmed_wells: readConfirmations(),
      manual_corrections: correctionList(candidates, reason),
      reason
    };
    const reviewId = state.review?.id || "";
    const previousRevision = state.review?.revision || 0;
    if (reviewId) {
      payload.id = reviewId;
      payload.revision = previousRevision;
    }
    const token = state.serial;
    const entryId = state.entryId;
    setBusy(true);
    setStatus("正在保存本机排板修订…");
    try {
      const response = await api("/api/plate-review/save", payload);
      if (!currentToken(token, entryId, reviewId)) return;
      const saved = response?.review;
      if (!saved || saved.entry_id !== entryId || (reviewId && saved.id !== reviewId)) throw new Error("保存响应与当前对象不一致，已保留当前页面。");
      const expectedRevision = reviewId ? previousRevision + 1 : 1;
      if (Number(saved.revision) !== expectedRevision) throw new Error("保存响应的 revision 不符合预期，已保留当前页面。");
      state.review = saved;
      state.entryRevision = Number(saved.entry_revision);
      state.candidates = clone(saved.candidate_wells || []);
      state.baseCandidates = clone(saved.candidate_wells || []);
      state.versions = response.versions || [];
      const summary = {
        id: saved.id,
        entry_id: saved.entry_id,
        entry_revision: saved.entry_revision,
        plate_label: saved.plate_label,
        source_kind: saved.source_kind,
        source_label: saved.source_label,
        revision: saved.revision,
        created_at: saved.created_at,
        updated_at: saved.updated_at
      };
      state.records = [summary, ...state.records.filter(item => item.id !== saved.id)];
      renderEditor();
      recordSelect.value = saved.id;
      setStatus(`已保存到本机 · entry_revision ${saved.entry_revision} · 排板 revision ${saved.revision}`);
    } finally {
      setBusy(false);
    }
  }

  function showOnlyPage() {
    byId("notebook-view").hidden = true;
    byId("research-settings").hidden = true;
    analysisView.hidden = false;
    for (const child of analysisView.children) child.hidden = child !== page;
    page.hidden = false;
    document.documentElement.dataset.workspaceView = "plate-review";
    byId("page-location").textContent = "排板复核";
    for (const id of ["nav-notebook", "nav-project-workbench", "nav-workbench"]) {
      const item = byId(id);
      if (!item) continue;
      const active = id === "nav-workbench";
      item.classList.toggle("active", active);
      if (active) item.setAttribute("aria-current", "page"); else item.removeAttribute("aria-current");
    }
    state.opened = true;
    byId("plate-review-heading").focus({preventScroll: true});
  }

  function restoreAnalysisPage() {
    page.hidden = true;
    analysisView.hidden = false;
    for (const child of analysisView.children) child.hidden = child.id === "project-workbench-page" || child.id === "plate-review-page";
    document.documentElement.dataset.workspaceView = "analysis";
    byId("page-location").textContent = "分析工具";
    window.ColorLensResearch?.updateNavigation?.();
    state.opened = false;
  }

  async function open() {
    if (!analysisView || analysisView.hidden || !byId("project-workbench-page").hidden) {
      await window.ColorLensNotebook?.openAnalysisPath?.("photo");
    }
    showOnlyPage();
    if (!state.entries.length) await loadEntries(); else { renderEntryOptions(); updateBinding(); }
  }

  async function close() {
    await window.ColorLensNotebook?.openAnalysisPath?.("photo");
    restoreAnalysisPage();
  }

  function run(operation) {
    return Promise.resolve().then(operation).catch(error => {
      setStatus(errorMessage(error), true);
      console.error(error);
    });
  }

  function init() {
    byId("open-plate-review").onclick = () => run(open);
    byId("pwb-open-plate-review").onclick = () => run(open);
    byId("plate-review-close").onclick = () => run(close);
    byId("plate-review-refresh").onclick = () => run(loadEntries);
    byId("plate-review-new").onclick = () => {
      state.serial++;
      recordSelect.value = "";
      prepareNew();
    };
    entrySelect.onchange = () => run(() => chooseEntry(entrySelect.value));
    recordSelect.onchange = () => run(() => chooseReview(recordSelect.value));
    byId("plate-review-apply-json").onclick = () => run(applyCandidateJson);
    byId("plate-review-load-sample").onclick = () => run(loadSample);
    byId("plate-review-form").onsubmit = event => run(() => save(event));
    candidateRows.addEventListener("input", renderChangeSummary);
    candidateRows.addEventListener("change", renderChangeSummary);
    window.ColorLensPlateReview = {open, close};
  }

  document.addEventListener("DOMContentLoaded", init);
})();
