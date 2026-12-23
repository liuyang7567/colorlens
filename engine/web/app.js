"use strict";

const byId = (identifier) => document.getElementById(identifier);
const state = {asset: null, image: null, rois: [], sampleGroups:null, sampleId:null, control: null, selected: null, nextId: 1, result: null, mode: "research", tab: "overview", tool: "select", zoom: 1, busy: false, draft: null, savedId: null, photoReviewDifference: null, assayId: "generic", path: "photo", instrumentResult: null, instrumentFilename: ""};
const canvas = byId("specimen-canvas");
const context = canvas.getContext("2d");
const roiGeometry = window.ColorLensRoi;
const shapeLabels = {rectangle:"矩形", circle:"圆形", polygon:"多边形", freehand:"自由区域"};
const toolHelp = {draw:"按住拖动，框出测量区域。", circle:"按住拖动，用正方形外框确定圆的直径。", polygon:"点击添加顶点，完成后按 Enter 或点击「闭合多边形」。", freehand:"按住并沿区域边缘画一圈，松开后闭合。"};
const colors = {green: "#3f7659", selected: "#eef5c3", caution: "#ba8d4a"};
const number = (value, digits = 2) => value === null || value === undefined ? "—" : Number(value).toFixed(digits);
const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({"&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;"}[char]));
const rgbCss = (rgb) => rgb ? `rgb(${rgb.map((value) => Math.round(value)).join(",")})` : "#e1e7d9";
const statuses = {ok: "可用", caution: "需复核", invalid: "不可用"};
let toastTimer;
const undoHistory = [], redoHistory = [];
let busyButton = null;

function showArrival(node) {
  if (document.documentElement.dataset.motion !== "full") return;
  node.classList.remove("operation-arrived");
  void node.offsetWidth;
  node.classList.add("operation-arrived");
}

function goToPhotoSection(id) {
  window.ColorLensResearch?.revealSection(id);
  const heading = byId(id);
  heading.focus({preventScroll:true});
  heading.scrollIntoView({block:"start", behavior:"instant"});
  showArrival(heading.parentElement);
}

function toast(message, error = false) {
  const element = byId("toast");
  element.textContent = message;
  element.classList.toggle("error", error);
  element.hidden = false;
  document.dispatchEvent(new CustomEvent("colorlens-feedback", {detail: {text: String(message), failed: Boolean(error)}}));
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {element.hidden = true;}, error ? 8000 : 4500);
}

async function api(path, payload, onProgress) {
  await window.ColorLensCloud.ready;
  return window.ColorLensCloud.api(path, payload, onProgress);
}

function setBusy(busy, message = "正在分析…", trigger = document.activeElement, processingPhoto = false) {
  state.busy = busy;
  byId("photo-workspace").toggleAttribute("data-processing-photo",busy && processingPhoto);
  if (busyButton) busyButton.removeAttribute("aria-busy");
  busyButton = busy && trigger?.matches("#analysis-view button") ? trigger : null;
  if (busyButton) busyButton.setAttribute("aria-busy","true");
  document.querySelectorAll("#analysis-view button:not(.close-dialog)").forEach((button) => {button.disabled = busy;});
  document.querySelectorAll("#analysis-view input,#analysis-view select,#analysis-view textarea").forEach((element) => {element.disabled = busy;});
  byId("import-kind").disabled = busy || Boolean(state.asset?.simulated);
  byId("analyze-button").querySelector("span").textContent = busy ? message : "开始分析";
  if (busy) {
    byId("analysis-status").textContent = message;
  } else if (state.result) {
    byId("analysis-status").textContent = `已分析 ${state.result.results.length} 个区域`;
  } else {
    byId("analysis-status").textContent = state.rois.length ? "选区已就绪，可以开始分析。" : "在照片上框选测量区域。";
  }
  window.ColorLensMethods?.renderPath();
  renderInspector();
  renderRoiHistory();
  updateDrawingHelp();
  window.ColorLensComparison?.refresh();
  window.ColorLensPhotoSamples?.refresh();
  window.ColorLensLesson?.refresh();
  window.ColorLensPrecision?.refresh();
}

function parameters() {
  return {inset: Number(byId("inset-range").value) / 100, min_pixels: Number(byId("minimum-pixels").value), clip_warning: Number(byId("clipping-threshold").value) / 100};
}

function experiment() {
  const data = {name: (state.path === "instrument" ? byId("shared-experiment-name").value : byId("experiment-name").value).trim() || "未命名实验", date: byId("experiment-date").value, operator: byId("experiment-operator").value, device: byId("experiment-device").value, lighting: byId("experiment-lighting").value, reaction_time: byId("experiment-reaction-time").value, notes: byId("experiment-notes").value};
  for (const key of ["manufacturer", "catalog_number", "species", "lot", "protocol_version"]) data[key] = byId(`experiment-${key.replaceAll("_", "-")}`).value;
  return data;
}

function payload() {
  if (!state.asset) throw new Error("请先导入照片。");
  if (!state.rois.length) throw new Error("请先框选至少一个测量区域。");
  return {image_id: state.asset.image_id, rois: state.rois, control_id: state.control, parameters: parameters(), mode: state.mode, experiment: experiment(), assay_id: state.assayId,
    ...(state.sampleGroups ? {sample_setup:state.sampleGroups} : {}),
    ...(state.mode==='research'?window.ColorLensNotebook?.analysisLink():{}), ...window.ColorLensComparison.payload()};
}

function invalidate(message = "区域或参数已修改，请重新分析。") {
  clearRemovedRegion();
  state.result = null;
  state.photoReviewDifference = null;
  state.savedId = state.savedEntryId = null;
  byId("analysis-status").textContent = message;
  renderMetrics();
  renderResults();
  renderRois();
  drawCanvas();
}

function setMode(mode) {
  state.mode = mode;
  for (const item of ["teaching", "research"]) {
    byId(`mode-${item}`).classList.toggle("selected", item === mode);
    byId(`mode-${item}`).setAttribute("aria-pressed", String(item === mode));
  }
  byId("research-parameters").hidden = mode !== "research";
  byId("research-parameters").open = mode === "research";
  if (mode === "research") byId("experiment-details").open = true;
  renderResults();
}

function setTool(tool) {
  if (state.tool !== tool && (state.draft || state.drag)) cancelDrag();
  state.tool = tool;
  if (tool !== "pan") window.ColorLensStudio?.showAnnotations();
  for (const name of ["select", "draw", "pan", "circle", "polygon", "freehand"]) {
    byId("tool-" + name)?.classList.toggle("active", tool === name);
    byId("tool-" + name)?.setAttribute("aria-pressed", String(tool === name));
  }
  canvas.classList.toggle("select-mode", tool === "select");
  canvas.classList.toggle("pan-mode", tool === "pan");
  updateDrawingHelp();
}

function updateZoom(value) {
  state.zoom = value === "original" ? value : Math.max(1, Math.min(8, value));
  byId("zoom-label").textContent = state.zoom === "original" ? "1:1" : `${Math.round(state.zoom * 100)}%`;
  window.ColorLensStudio.resize({fit: state.zoom === 1});
  drawCanvas();
}

async function loadAsset(data) {
  clearRoiHistory();
  state.draft = state.drag = null;
  if (data.assay_id) window.ColorLensMethods?.selectAssay(data.assay_id);
  state.asset = data;
  state.rois = data.rois || [];
  state.sampleGroups = data.sample_setup || null;
  state.sampleId = null;
  state.control = data.control_id || null;
  state.selected = state.rois[0]?.id || null;
  state.nextId = Math.max(0, ...state.rois.map((roi) => Number(roi.id.replace(/^R/, "")) || 0)) + 1;
  state.result = null;
  state.photoReviewDifference = null;
  state.savedId = state.savedEntryId = null;
  if (data.parameters) {
    byId("inset-range").value = data.parameters.inset * 100;
    byId("minimum-pixels").value = data.parameters.min_pixels;
    byId("clipping-threshold").value = data.parameters.clip_warning * 100;
  }
  byId("inset-label").textContent = `${byId("inset-range").value}%`;
  if (data.experiment) {
    for (const [key, value] of Object.entries(data.experiment)) {
      const element = byId(`experiment-${key.replaceAll("_", "-")}`);
      if (element) element.value = value;
    }
  }
  // A legacy snapshot's mode is metadata, not permission to enter the sandbox.
  if (data.mode && !window.ColorLensLesson?.active) setMode('research');
  byId("shared-experiment-name").value = byId("experiment-name").value;
  const image = new Image();
  image.src = data.image_url;
  await image.decode();
  state.image = image;
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  await window.ColorLensComparison.primaryChanged(data);
  window.ColorLensStudio.load(image);
  window.ColorLensPhotoSamples.reset();
  byId("stage-loading").hidden = true;
  byId("image-size").textContent = `${data.image.width} × ${data.image.height} px`;
  byId("image-filename").textContent = data.image.filename;
  byId("source-badge").textContent = data.simulated ? "模拟数据" : "原始照片";
  byId("source-badge").classList.toggle("neutral", !data.simulated);
  byId("import-kind").value = data.simulated ? "simulated" : "real";
  byId("import-kind").disabled = data.simulated;
  byId("demo-notice").classList.toggle("real", !data.simulated);
  byId("demo-notice").hidden = false;
  byId("demo-notice").querySelector("span:nth-child(2)").innerHTML = data.simulated ? "<strong>正在查看模拟实验。</strong> 图片由程序生成，仅用于体验操作与验证软件流程，不能证明真实测量精度。" : "<strong>已导入实际照片。</strong> 按 sRGB 解释，未做设备校准。请核对光照、对焦和反光。";
  const profile = data.image.has_icc_profile ? "文件含 ICC 配置" : "文件中未检测到嵌入的 ICC 配置";
  byId("image-provenance").textContent = `SHA-256 ${data.image.sha256} · ${profile} · ${data.image.color_management?.label||'旧记录 · 颜色未经核实'} · 保存快照时将原件写入本机`;
  updateZoom(1);
  setTool(state.rois.length ? "select" : "draw");
  renderRois();
  renderEditor();
  renderMetrics();
  renderResults();
  drawCanvas();
}

async function demo() {
  if (state.busy) return;
  if (state.path === "instrument") window.ColorLensMethods?.selectAssay("generic");
  setBusy(true, "载入演示…", undefined, true);
  try {
    const data = await api("/api/demo", {});
    byId("experiment-name").value = "五组溶液显色对比";
    byId("experiment-device").value = "程序生成的模拟图像";
    byId("experiment-notes").value = "模拟数据，仅用于软件演示与流程验证。";
    await loadAsset(data);
    state.result = await api("/api/analyze", payload());
    renderAll();
  } catch (error) {toast(error.message, true);}
  finally {setBusy(false);}
}

async function importFile(file) {
  if (!file || state.busy) return;
  if (file.size > 20 * 1024 * 1024) return toast("请选择 20 MB 以内的照片。", true);
  setBusy(true, "导入照片…", undefined, true);
  try {
    const simulated = byId("import-kind").value === "simulated" && !state.asset;
    const data = await api("/api/import", {file, simulated});
    byId("experiment-name").value = file.name.replace(/\.[^.]+$/, "");
    byId("experiment-device").value = "";
    byId("experiment-notes").value = "";
    await loadAsset(data);
    toast("照片已导入。请选择“框选区域”，拖拽框出液体中央。");
  } catch (error) {toast(error.message, true);}
  finally {byId("file-input").value = ""; setBusy(false);}
}

function drawCanvas() {
  if (!state.image) return;
  context.clearRect(0, 0, canvas.width, canvas.height);
  const selected = state.rois.find(roi => roi.id === state.selected);
  const preview = state.drag?.roi?.id === selected?.id ? state.drag?.preview : null;
  const members = window.ColorLensPhotoSamples.selectedIds();
  const highlighted = state.rois.filter(roi => members.includes(roi.id))
    .map(roi => preview && roi.id === selected?.id ? {...roi,...preview} : roi);
  window.ColorLensStudio.drawReference(highlighted);
  const ratio = canvas.width / (canvas.getBoundingClientRect().width || 800);
  if (window.ColorLensStudio.showRegions) {
    drawAnnotations(context,ratio);
    if (preview) drawRegionDimensions(context,preview,ratio);
  }
  window.ColorLensComparison.drawMarks(context,"primary",ratio);
}

function drawAnnotations(context, ratio, interactive = true) {
  const thickness = Math.max(2, ratio * 1.3);
  context.lineJoin = "round";
  const selectedIds = window.ColorLensPhotoSamples.selectedIds();
  for (const stored of state.rois) {
    const roi = interactive && state.drag?.preview && state.drag.roi?.id === stored.id ? {...stored, ...state.drag.preview} : stored;
    const selected = state.selected === roi.id;
    const member = selectedIds.includes(roi.id);
    const included = window.ColorLensPhotoSamples.included(roi.id);
    const row = state.result?.results.find((item) => item.id === roi.id);
    const stroke = member ? "#abf0f1" : row?.status === "invalid" ? "#bf765e" : "#61c2ce";
    context.globalAlpha = included ? 1 : .42;
    context.strokeStyle = stroke;
    context.lineWidth = thickness * (member ? 1.6 : 1);
    context.setLineDash([6 * ratio, 4 * ratio]);
    roiGeometry.traceRegion(context, roi);
    context.stroke();
    const inset = parameters().inset;
    context.save();
    if (roi.shape === "polygon" || roi.shape === "freehand") context.clip("evenodd");
    context.setLineDash([]);
    context.lineWidth = thickness;
    context.strokeStyle = "#f4f7e6";
    roiGeometry.traceRegion(context, roi, roiGeometry.insetRegion(roi, inset));
    context.stroke();
    context.restore();
    context.setLineDash([]);
    if (selected) {
      for (const [x, y] of [[roi.x, roi.y], [roi.x + roi.w, roi.y], [roi.x, roi.y + roi.h], [roi.x + roi.w, roi.y + roi.h]]) {
        context.fillStyle = "#abf0f1";
        context.fillRect(x - 2.5 * ratio, y - 2.5 * ratio, 5 * ratio, 5 * ratio);
      }
    }
    const stateLabel = !included ? " / 排除" : state.control === roi.id ? " / 对照" : "";
    const label = interactive && ratio > 2.5 ? roi.id : `${roi.id} · ${roi.label}${stateLabel}`;
    context.font = `${Math.max(12, 10 * ratio)}px "Microsoft YaHei", sans-serif`;
    const width = context.measureText(label).width + 12 * ratio;
    const y = Math.max(0, roi.y - 25 * ratio);
    context.fillStyle = selected ? "#c3edf0" : "#265865";
    context.fillRect(roi.x - thickness / 2, y, width, 20 * ratio);
    context.fillStyle = selected ? "#153d47" : "#f0f8fa";
    context.fillText(label, roi.x + 6 * ratio, y + 13.5 * ratio);
  }
  context.globalAlpha = 1;
  if (interactive && state.draft) {
    const draft = state.draft, bounds = drawingBounds(draft);
    context.strokeStyle = "#f3f7cd";
    context.lineWidth = thickness * 1.5;
    context.setLineDash([6 * ratio, 4 * ratio]);
    context.fillStyle = "#f4f4c328";
    if (draft.points) {
      context.beginPath();
      for (const point of draft.points) context.lineTo(point.x, point.y);
      if (draft.cursor) context.lineTo(draft.cursor.x, draft.cursor.y);
    } else {
      roiGeometry.traceRegion(context, bounds);
      context.fill();
    }
    context.stroke();
    context.setLineDash([]);
    drawRegionDimensions(context,bounds,ratio,draft.shape === "polygon" ? `${draft.points.length} 个顶点` : undefined);
  }
}

function drawRegionDimensions(context, bounds, ratio, caption = `${bounds.w} × ${bounds.h} px`) {
  context.font = `${11 * ratio}px "Microsoft YaHei", sans-serif`;
  const width = context.measureText(caption).width + 10 * ratio;
  const x = clamp(bounds.x,0,Math.max(0,canvas.width-width));
  const y = Math.max(0,bounds.y-20*ratio);
  context.fillStyle = "#172b39";
  context.fillRect(x,y,width,18*ratio);
  context.fillStyle = "#f3f7cd";
  context.fillText(caption,x+5*ratio,y+13*ratio);
}

window.ColorLensAnnotatedImage = () => {
  const output = document.createElement("canvas");
  output.width = canvas.width;
  output.height = canvas.height;
  const target = output.getContext("2d", {colorSpace:"srgb"});
  target.drawImage(state.image, 0, 0);
  drawAnnotations(target, output.width / 960, false);
  const preview = document.createElement("canvas");
  const scale = Math.min(1, 96 / Math.max(output.width, output.height));
  preview.width = Math.max(1, Math.round(output.width * scale));
  preview.height = Math.max(1, Math.round(output.height * scale));
  preview.getContext("2d", {colorSpace:"srgb"}).drawImage(output, 0, 0, preview.width, preview.height);
  const thumbnail = preview.toDataURL("image/png").split(",")[1];
  return new Promise(resolve => output.toBlob(annotation => resolve({annotation,thumbnail}), "image/png"));
};

function renderRois() {
  byId("roi-count").textContent = state.rois.length;
  byId("roi-list").innerHTML = state.rois.map((roi) => {
    const row = state.result?.results.find((item) => item.id === roi.id);
    const group = state.sampleGroups && window.ColorLensPhotoSamples.groupForRoi(roi.id);
    const sampleLabel = group ? ` · ${group.id}` : "";
    const marker = group?.included === false ? '<span class="control-pill">排除</span>' : roi.id === state.control
      ? '<span class="control-pill">对照</span>' : `<span class="sample-status ${row?.status || ""}" title="${statuses[row?.status] || "待分析"}"></span>`;
    return `<div class="roi-item${state.selected === roi.id ? " selected" : ""}" role="button" tabindex="0" data-roi="${escapeHtml(roi.id)}" aria-label="选择 ${escapeHtml(roi.label)}" aria-pressed="${state.selected === roi.id}"><span class="roi-swatch" style="background:${rgbCss(row?.rgb)}"><span class="roi-id">${escapeHtml(roi.id)}</span></span><span><span class="roi-title">${escapeHtml(roi.label)}</span><span class="roi-subtitle" style="display:block">${shapeLabels[roi.shape] || shapeLabels.rectangle} · ${roi.w} × ${roi.h} px${escapeHtml(sampleLabel)}</span></span>${marker}</div>`;
  }).join("");
  window.ColorLensPhotoSamples.refresh();
}

function renderEditor() {
  const roi = state.rois.find((item) => item.id === state.selected);
  renderInspector(roi);
  window.ColorLensPhotoSamples.updateAssignment(roi);
  byId("roi-editor").hidden = !roi;
  if (!roi) return;
  byId("editor-id").textContent = `${roi.id} · ${shapeLabels[roi.shape] || shapeLabels.rectangle}`;
  byId("roi-label").value = roi.label;
  for (const key of ["x", "y", "w", "h"]) byId(`roi-${key}`).value = roi[key];
  byId("set-control").textContent = state.control === roi.id ? "当前已设为对照组" : "设为对照组";
}

function groupPairMetrics(result) {
  if (!result) return {closest:null,maximum:null};
  const pairs = [];
  const groupIds = result.results.map(row => window.ColorLensPhotoSamples.groupForRoi(row.id)?.id);
  for (const [index,row] of result.matrix.entries()) {
    for (let other=index+1;other<row.length;other++) {
      const value = row[other];
      if (!Number.isFinite(value) || state.sampleGroups && groupIds[index] === groupIds[other]) continue;
      pairs.push({left:result.results[index],right:result.results[other],value});
    }
  }
  if (!pairs.length) return {closest:null,maximum:null};
  const minimum = pairs.reduce((best,pair) => pair.value < best.value ? pair : best);
  return {closest:{ids:[minimum.left.id,minimum.right.id],labels:[minimum.left.label,minimum.right.label],delta_e:minimum.value},
    maximum:Math.max(...pairs.map(pair => pair.value))};
}

function renderMetrics() {
  renderInspector();
  const result = state.result;
  const measured = result?.results.length || 0;
  const valid = result?.results.filter((row) => row.status !== "invalid").length || 0;
  byId("metric-count").textContent = result ? valid : "—";
  byId("metric-count-note").textContent = result ? `共测量 ${measured} 个区域` : `已选 ${state.rois.length} 个区域`;
  const share = byId("metric-region-share");
  share.style.setProperty("--valid-region-share", measured ? `${100 * valid / measured}%` : "0%");
  share.hidden = !measured;
  const {closest,maximum} = groupPairMetrics(result);
  byId("metric-pair").textContent = closest ? closest.ids.join(" ↔ ") : "—";
  byId("metric-pair-note").textContent = closest ? closest.labels.join(" / ") : result ? "需要两个有有效测量的样本" : "完成分析后显示最小色差";
  byId("metric-delta").textContent = number(closest?.delta_e, 2);
  byId("metric-delta-max").textContent = number(maximum);
  const cautions = result?.results.filter((row) => row.status === "caution").length || 0;
  const invalid = result ? result.results.length - valid : 0;
  byId("metric-quality").textContent = !result ? "待分析" : invalid ? `${invalid} 个不可用` : cautions ? "建议人工复核" : "全部区域可用";
  byId("metric-quality-note").textContent = !result ? "检查反光、像素数与颜色均匀度" : `${valid}/${result.results.length} 个区域可计算 · ${cautions} 个需注意`;
  byId("results-badge").textContent = result ? result.simulated ? "模拟分析结果" : "计算已完成" : "待重新分析";
  byId("quality-count").textContent = result ? result.results.reduce((sum, row) => sum + row.warnings.length, 0) : "";
}

function renderInspector(roi = state.rois.find(item => item.id === state.selected)) {
  window.ColorLensResearch?.updateInspector(roi, state.result?.results.find(item => item.id === roi?.id));
  window.ColorLensPrecision?.current();
}

function resultSelection() {
  const active = window.ColorLensPhotoSamples.selectedIds();
  byId("result-content").querySelectorAll("[data-result-roi]").forEach(item => {
    const current = String(active.includes(item.dataset.resultRoi));
    if (item.getAttribute('aria-current') !== current) item.setAttribute('aria-current',current);
  });
}

function renderColorDistribution(rows) {
  const colors = rows.filter(row => row.lab && row.rgb);
  if (!colors.length) return "";
  const extent = Math.max(10,Math.ceil(Math.max(...colors.flatMap(({lab}) => [Math.abs(lab[1]),Math.abs(lab[2])]))/10)*10);
  const points = colors.map(row => {
    const position = `--a:${(row.lab[1]/extent+1)*50}%;--b:${(1-row.lab[2]/extent)*50}%;--sample-color:${rgbCss(row.rgb)}`;
    const label = `${row.label} · a* ${number(row.lab[1])} · b* ${number(row.lab[2])}`;
    return `<button type="button" data-result-roi="${escapeHtml(row.id)}" class="studio-color-point" style="${position}" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}"></button>`;
  }).join("");
  const cards = colors.map(row => `<button type="button" data-result-roi="${escapeHtml(row.id)}" class="studio-sample-chip">
    <span class="table-swatch" style="background:${rgbCss(row.rgb)}"></span>
    <span>${escapeHtml(row.label)}</span><small>L* ${number(row.lab[0],1)}</small>
  </button>`).join("");
  return `<section class="studio-distribution"><h3>样本颜色分布</h3>
    <p>每个点代表一个区域的 Lab 中位色。坐标为 a* 和 b*，色卡同时列出 L*。</p>
    <div class="studio-color-graph" role="group" aria-label="Lab 样本颜色分布，a 星与 b 星范围为正负 ${extent}">
      <span class="studio-color-axis studio-color-a" aria-hidden="true">a* →</span>
      <span class="studio-color-axis studio-color-b" aria-hidden="true">↑ b*</span>${points}
    </div><div class="studio-sample-chips">${cards}</div>
  </section>`;
}

function imageQuality() {
  const image = state.asset?.image;
  if (!image) return "";
  const lighting = byId("experiment-lighting").value.trim();
  const reference = window.ColorLensComparison.referenceMetadata;
  return `<dl class="studio-image-quality">
    <div><dt>原图尺寸</dt><dd>${image.width} × ${image.height} px</dd></div>
    <div><dt>颜色配置</dt><dd>${image.has_icc_profile ? "检测到 ICC 配置" : "未检测到嵌入的 ICC 配置"}</dd></div>
    <div><dt>颜色空间</dt><dd>${escapeHtml(image.color_management?.label||'旧记录 · 颜色未经核实')} · sRGB 画布采样</dd></div>
    ${[image,reference].some(m=>m&&!m.color_management?.verified)?'<div><dt>颜色警告</dt><dd>至少一张图的颜色来源不确定，请核对原件和工作色彩空间。仅供定性复核。</dd></div>':''}
    <div><dt>校准状态</dt><dd>未应用设备校准，按原图相对颜色报告</dd></div>
    <div><dt>拍摄条件</dt><dd>${escapeHtml(lighting || "实验记录中尚未填写光照条件")}</dd></div>
    <div><dt>曝光与白平衡</dt><dd>按区域查看暗部、饱和和高亮提示。白平衡需结合参照物和拍摄设置复核。</dd></div>
    ${reference ? `<div><dt>参考图</dt><dd>${escapeHtml(reference.filename)} · ${reference.width} × ${reference.height} px · ${escapeHtml(reference.color_management?.label||'旧记录 · 颜色未经核实')}</dd></div>` : ""}
  </dl>`;
}

function renderCrossImageResults(comparison, rows) {
  if (!comparison) return "";
  const reference = comparison.reference_image;
  const results = comparison.pairs.map((pair,index) => {
    const base = comparison.reference_rows[index], current = rows[index];
    const lab = row => row.lab?.map(value => number(value)).join(" / ") || "—";
    return `<tr data-result-roi="${escapeHtml(pair.id)}"><th scope="row"><button type="button" class="text-button" data-result-roi="${escapeHtml(pair.id)}">${escapeHtml(current.label)}</button></th><td>${lab(base)}</td><td>${lab(current)}</td><td>${number(pair.delta_e)}</td></tr>`;
  }).join("");
  return `<section class="studio-cross-results"><h3>同一选区的跨图色差</h3>
    <p>参考图 ${escapeHtml(reference.filename)} · ${comparison.reference_simulated ? "模拟数据" : "实际照片"}。对照图 ${comparison.primary_simulated ? "模拟数据" : "实际照片"}。</p>
    <p>第 4 对点的校验误差为左 ${number(comparison.reference_error,1)} px、右 ${number(comparison.primary_error,1)} px。结果按两图原始像素分别采样，光照和白平衡差异会影响读数。</p>
    <div class="table-scroll"><table><thead><tr><th>样本</th><th>参考图 Lab</th><th>对照图 Lab</th><th>跨图 ΔE₀₀</th></tr></thead><tbody>${results}</tbody></table></div>
  </section>`;
}

function renderSampleResults(result) {
  if (!state.sampleGroups) return "";
  const rows = state.sampleGroups.map(sample => {
    const measured = result.results.filter(row => sample.roi_ids.includes(row.id));
    const stateLabel = sample.included ? `${measured.filter(row => row.status !== "invalid").length} / ${sample.roi_ids.length} 个有效` : "已排除";
    return `<tr><th scope="row">${escapeHtml(sample.id+" · "+sample.name)}</th><td>${escapeHtml(sample.group||"—")}</td><td>${escapeHtml(sample.roi_ids.join("、") || "—")}</td><td>${stateLabel}</td><td>${escapeHtml(sample.notes || "—")}</td></tr>`;
  }).join("");
  return `<section class="studio-group-results"><h3>样本与测量区域</h3>
    <p>同一样本各选区独立报告。组间最小和最大色差取不同样本之间的有效测量。</p>
    <div class="table-scroll"><table><thead><tr><th>样本</th><th>分组</th><th>关联选区</th><th>测量</th><th>备注</th></tr></thead><tbody>${rows}</tbody></table></div></section>`;
}

function renderResults() {
  window.ColorLensPrecision?.refresh();
  window.ColorLensLesson?.refresh();
  const result = state.result;
  const review = byId("photo-review-difference");
  review.hidden = !(result && state.photoReviewDifference);
  const original = byId("photo-review-original");
  if (review.hidden) original.removeAttribute("href");
  else original.href = "#snapshot/" + state.photoReviewDifference;
  byId("photo-view-results").hidden = !result;
  byId("photo-save-result").hidden = !result;
  if (!result) {
    byId("result-content").innerHTML = (state.tab === "quality" ? imageQuality() : "") +
      '<div class="empty-result">选择测量区域并指定对照组后，点击“开始分析”。</div>';
    return;
  }
  if (state.tab === "overview") {
    const maximum = Math.max(1, ...result.results.map((row) => row.delta_e || 0));
    const scaleMax = Math.ceil(maximum / 5) * 5;
    const bars = result.results.map((row) => `<div class="bar-row" data-result-roi="${escapeHtml(row.id)}"><span class="bar-name" title="${escapeHtml(row.label)}">${escapeHtml(row.label)}</span><span class="bar-track"><span class="bar-fill${row.id === state.control ? " control" : ""}" style="display:block;width:${row.delta_e === null ? 0 : row.delta_e / scaleMax * 100}%"></span></span><span class="bar-value">${number(row.delta_e)}</span></div>`).join("");
    const {closest} = groupPairMetrics(result);
    let closestCard = '<div class="closest-card"><div class="closest-title">有效区域不足</div><p class="closest-description">请增加至少两个可用区域，以比较两两色差。</p></div>';
    if (closest) {
      const first = result.results.find((row) => row.id === closest.ids[0]);
      const second = result.results.find((row) => row.id === closest.ids[1]);
      closestCard = `<div class="closest-card"><div class="closest-eyebrow">CLOSEST PAIR / 最接近的样本</div><div class="closest-title">${escapeHtml(closest.labels[0])}<span style="color:#b1bca5;margin:0 8px">↔</span>${escapeHtml(closest.labels[1])}</div><div class="pair-swatches"><span style="background:${rgbCss(first.rgb)}">${escapeHtml(first.id)}</span><span style="background:${rgbCss(second.rgb)}">${escapeHtml(second.id)}</span></div><div class="closest-reading">${number(closest.delta_e)}<small>ΔE₀₀ · 图像色差</small></div><p class="closest-description">这两个区域在当前图像中颜色最接近。色差大小需结合质量提示和实验条件理解，不直接表示实验效应。</p></div>`;
    }
    byId("result-content").innerHTML = `<div class="results-overview"><div><div class="chart-title">相对对照组的颜色差异<span>对照：${escapeHtml(result.results.find((row) => row.id === state.control)?.label || "—")}</span></div>${bars}<div class="chart-scale"><span>0</span><span>${number(scaleMax / 2, 0)}</span><span>${scaleMax}</span></div><div class="chart-axis">横轴：与对照的 ΔE₀₀（无量纲） · 纵轴：样本</div></div>${closestCard}</div>${renderColorDistribution(result.results)}`;
    if (result.comparison) byId("result-content").insertAdjacentHTML("afterbegin",renderCrossImageResults(result.comparison,result.results));
  } else if (state.tab === "data") {
    const research = state.mode === "research";
    const rows = result.results.map((row) => `<tr><td><span class="table-swatch" style="background:${rgbCss(row.rgb)}"></span>${escapeHtml(row.label)}</td><td>${row.rgb ? row.rgb.map((value) => number(value, 1)).join(" / ") : "—"}</td>${research ? `<td>${row.hsv ? row.hsv.map((value) => number(value, 1)).join(" / ") : "—"}</td>` : ""}<td>${row.lab ? row.lab.map((value) => number(value, 2)).join(" / ") : "—"}</td><td>${number(row.delta_e)}</td>${research ? `<td>${row.pixels.toLocaleString()}</td><td>${number(row.spread)}</td><td>${number(row.clipped === null ? null : row.clipped * 100)}%</td>` : ""}<td><span class="status-pill ${row.status}">${statuses[row.status]}</span></td></tr>`).join("");
    byId("result-content").innerHTML = `<div class="table-scroll"><table><thead><tr><th>样本</th><th>RGB 中位色（0–255）</th>${research ? "<th>HSV（° / % / %）</th>" : ""}<th>Lab（L* / a* / b*）</th><th>ΔE₀₀ 对照差</th>${research ? "<th>有效像素</th><th>Lab 离散度</th><th>饱和像素</th>" : ""}<th>质量</th></tr></thead><tbody>${rows}</tbody></table></div><p class="table-note">采样方式：内缩 ${number(result.parameters.inset * 100, 0)}%，保留全部区域像素。RGB 各通道取中位数；HSV 由该 RGB 中位色计算；Lab 逐像素转换后分别取中位数。${research ? "Lab 离散度为像素到代表 Lab 的欧氏距离中位数，仅描述区域不均匀程度。" : "切换科研模式可查看 HSV、有效像素与离散度。"}</p>`;
  } else if (state.tab === "matrix") {
    const maximum = Math.max(1, ...result.matrix.flat().filter((value) => value !== null));
    const rows = result.results.map((row, index) => `<tr><th>${escapeHtml(row.label)}</th>${result.matrix[index].map((value) => `<td style="--matrix-intensity:${value === null ? 0 : 4 + value / maximum * 31}%">${number(value)}</td>`).join("")}</tr>`).join("");
    byId("result-content").innerHTML = `<div class="table-scroll"><table class="matrix-table"><thead><tr><th>ΔE₀₀</th>${result.results.map((row) => `<th>${escapeHtml(row.label)}</th>`).join("")}</tr></thead><tbody>${rows}</tbody></table></div><p class="table-note">行与列为样本；单元格为两两 CIEDE2000 色差（无量纲）。色深表示差异更大，"—" 表示区域不可用。来源：当前图像当前区域，未做跨图校准。</p>`;
  } else {
    byId("result-content").innerHTML = `${imageQuality()}<div class="quality-list">${result.results.map((row) => `<div class="quality-row" data-result-roi="${escapeHtml(row.id)}"><div><strong>${escapeHtml(row.label)}</strong><span class="status-pill ${row.status}">${statuses[row.status]}</span><small>${row.pixels.toLocaleString()} 个有效像素</small></div><div><p>${row.warnings.length ? row.warnings.map(escapeHtml).join("<br>") : "未触发当前默认质量阈值。仍需人工确认区域有效。"}</p>${state.mode === "research" ? `<small>通道饱和 ${number(row.clipped === null ? null : row.clipped * 100)}% · 暗部 ${number(row.dark === null ? null : row.dark * 100)}% · 纹理指标 ${number(row.sharpness)} · Lab 离散度 ${number(row.spread)}</small>` : ""}</div></div>`).join("")}</div><p class="table-note">质量规则是尚待真实照片验证的工程提示。均匀或浅色液体可能触发低纹理或高亮提示。</p>`;
  }
  if (state.tab === "overview" || state.tab === "data") byId("result-content").insertAdjacentHTML("beforeend",renderSampleResults(result));
  resultSelection();
}

function renderAll() {renderRois(); renderEditor(); renderMetrics(); renderResults(); drawCanvas();}

function chooseRoi(identifier, locate = false, sampleId) {
  state.selected = identifier;
  window.ColorLensPhotoSamples.useRoi(identifier,sampleId);
  for (const item of byId('roi-list').querySelectorAll('[data-roi]')) {
    const active = item.dataset.roi === identifier;
    if (active === item.classList.contains('selected')) continue;
    item.classList.toggle('selected',active);
    item.setAttribute('aria-pressed',String(active));
  }
  renderEditor();
  drawCanvas();
  resultSelection();
  if (locate) window.ColorLensStudio.locate(state.rois.find(roi => roi.id === identifier));
}

byId("result-content").addEventListener("click", event => {
  const sample = event.target.closest("button[data-result-roi]");
  if (sample && !state.busy) chooseRoi(sample.dataset.resultRoi, true);
});

function addRoi(bounds) {
  if (state.rois.length >= 32) return toast("一个实验最多添加 32 个区域。", true);
  recordRoiEdit();
  const identifier = `R${state.nextId++}`;
  const roi = {id: identifier, label: `样本 ${state.rois.length + 1}`, role: "sample", ...bounds};
  state.rois.push(roi);
  window.ColorLensPhotoSamples.attach(roi);
  if (!state.control && window.ColorLensPhotoSamples.included(identifier)) {
    setPhotoControl(identifier);
    roi.label = "对照组";
  }
  state.selected = identifier;
  window.ColorLensPhotoSamples.useRoi(identifier);
  invalidate();
  renderEditor();
  setTool("select");
}

function deleteRoi() {
  if (!state.selected || state.busy) return;
  const index = state.rois.findIndex(roi => roi.id === state.selected);
  if (index < 0) return;
  const previous = state.rois[index];
  recordRoiEdit();
  state.rois = state.rois.filter((roi) => roi.id !== state.selected);
  window.ColorLensPhotoSamples.detach(previous.id);
  if (state.control === state.selected) setPhotoControl(state.rois.find(roi => window.ColorLensPhotoSamples.included(roi.id))?.id || null);
  state.selected = state.rois[0]?.id || null;
  window.ColorLensPhotoSamples.useRoi(state.selected);
  invalidate();
  renderEditor();
  window.ColorLensStudio.showRemoval(previous);
  byId("roi-undo-message").textContent = `已移除「${previous.label}」`;
  byId("roi-undo-bar").hidden = false;
  showArrival(byId("roi-undo-bar"));
  byId("undo-roi").focus({preventScroll:true});
}

function clearRemovedRegion() {
  byId("roi-undo-bar").hidden = true;
}

function currentRoiState() {
  const {rois, sampleGroups, sampleId, control, selected, nextId} = state;
  return structuredClone({rois,sampleGroups,sampleId,control,selected,nextId});
}

function renderRoiHistory() {
  byId("tool-undo").disabled = state.busy || !undoHistory.length;
  byId("tool-redo").disabled = state.busy || !redoHistory.length;
}

function clearRoiHistory() {
  undoHistory.length = redoHistory.length = 0;
  clearRemovedRegion();
  renderRoiHistory();
}

function recordRoiEdit() {
  undoHistory.push(currentRoiState());
  if (undoHistory.length > 64) undoHistory.shift();
  redoHistory.length = 0;
  renderRoiHistory();
}

function restoreRoiHistory(source, destination, message, fromDeletion = false) {
  if (state.busy || !source.length) return;
  if (state.drag || state.draft) cancelDrag();
  window.ColorLensStudio.clearRegionEffects();
  destination.push(currentRoiState());
  Object.assign(state,source.pop());
  invalidate(message);
  renderEditor();
  renderRoiHistory();
  window.ColorLensPhotoSamples.refresh({sync:true});
  if (fromDeletion) (byId("roi-label").getClientRects().length ? byId("roi-label") : canvas).focus({preventScroll:true});
}

byId("tool-undo").onclick = () =>
  restoreRoiHistory(undoHistory,redoHistory,"已撤销选区修改，请重新分析。");
byId("undo-roi").onclick = () =>
  restoreRoiHistory(undoHistory,redoHistory,"已撤销选区修改，请重新分析。",true);
byId("tool-redo").onclick = () =>
  restoreRoiHistory(redoHistory,undoHistory,"已重做选区修改，请重新分析。");

function resizedOutline(roi, bounds) {
  if (!roi.points) return bounds;
  const points = roi.points.map(([x,y]) => [Math.round(x*bounds.w/roi.w), Math.round(y*bounds.h/roi.h)]);
  return {...bounds, points};
}

function applyEditor() {
  const roi = state.rois.find((item) => item.id === state.selected);
  if (!roi) return;
  const values = {};
  for (const key of ["x", "y", "w", "h"]) {
    const input = byId(`roi-${key}`);
    if (input.value === "" || !Number.isInteger(Number(input.value))) return toast("区域坐标必须是整数。", true);
    values[key] = Number(input.value);
  }
  const updated = resizedOutline(roi, {...values, label:byId("roi-label").value.trim() || roi.id});
  if (!roiGeometry.validRegion({...roi, ...updated},canvas.width,canvas.height)) {
    return toast(roi.shape === "circle" ? "圆形的宽度和高度必须相同，并且位于图片内。" : "区域轮廓或尺寸无效，请检查坐标。", true);
  }
  commitRoi(roi, updated);
}

function pointerPosition(event) {
  const rect = canvas.getBoundingClientRect();
  return {x: Math.max(0, Math.min(canvas.width, Math.round((event.clientX - rect.left) / rect.width * canvas.width))), y: Math.max(0, Math.min(canvas.height, Math.round((event.clientY - rect.top) / rect.height * canvas.height)))};
}

const photoStage = byId("image-stage");
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
let pointerFrame = 0;

function transformedRoi(roi, dx, dy, corner) {
  const {x, y, w, h} = roi;
  if (!corner) return {x: clamp(x + dx, 0, canvas.width - w), y: clamp(y + dy, 0, canvas.height - h), w, h};
  const right = x + w;
  const bottom = y + h;
  const minW = Math.min(4, w);
  const minH = Math.min(4, h);
  const left = corner.left ? clamp(x + dx, 0, right - minW) : x;
  const top = corner.top ? clamp(y + dy, 0, bottom - minH) : y;
  const nextWidth = (corner.left ? right : clamp(right + dx, x + minW, canvas.width)) - left;
  const nextHeight = (corner.top ? bottom : clamp(bottom + dy, y + minH, canvas.height)) - top;
  if (roi.shape === "circle") {
    const target = Math.abs(nextWidth-w) >= Math.abs(nextHeight-h) ? nextWidth : nextHeight;
    const side = Math.min(target,corner.left ? right : canvas.width-x,corner.top ? bottom : canvas.height-y);
    return {x:corner.left ? right-side : x, y:corner.top ? bottom-side : y, w:side, h:side};
  }
  return resizedOutline(roi, {x:left, y:top, w:nextWidth, h:nextHeight});
}

function commitRoi(roi, bounds) {
  if (!roiGeometry.validRegion({...roi,...bounds},canvas.width,canvas.height)) return;
  if (Object.keys(bounds).every(key => key === "points"
    ? bounds.points.every(([x,y],index) => x === roi.points[index][0] && y === roi.points[index][1])
    : roi[key] === bounds[key])) return;
  recordRoiEdit();
  Object.assign(roi, bounds);
  invalidate();
  renderEditor();
}

function trackDrag(event) {
  const drag = state.drag;
  if (drag.tool === "pan") {
    photoStage.scrollTo(drag.scrollX + drag.clientX - event.clientX, drag.scrollY + drag.clientY - event.clientY);
    return;
  }
  const point = pointerPosition(event);
  if (drag.roi) drag.preview = transformedRoi(drag.roi, point.x - drag.start.x, point.y - drag.start.y, drag.corner);
  else if (state.draft.points) {
    const points = state.draft.points;
    const previous = points.at(-1);
    const distance = Math.hypot(point.x-previous.x, point.y-previous.y);
    const up = event.type === "pointerup";
    if (distance >= (up ? 1 : 2*canvas.width/canvas.getBoundingClientRect().width)) {
      points.push(point);
      if (points.length > 1024) state.draft.points = points.filter((_,index) => index % 2 === 0 || index === points.length-1);
    }
  } else state.draft.end = point;
}

function drawingBounds(draft) {
  if (draft.points) {
    const xs = draft.points.map(point => point.x);
    const ys = draft.points.map(point => point.y);
    const x = Math.min(...xs), y = Math.min(...ys);
    return {x,y,w:Math.max(...xs)-x,h:Math.max(...ys)-y};
  }
  const {start,end} = draft;
  const dx = end.x-start.x, dy = end.y-start.y;
  if (draft.shape === "circle") {
    const side = Math.min(Math.abs(dx),Math.abs(dy));
    return {shape:"circle", x:start.x+(dx<0 ? -side : 0), y:start.y+(dy<0 ? -side : 0), w:side, h:side};
  }
  return {x:Math.min(start.x,end.x), y:Math.min(start.y,end.y), w:Math.abs(dx), h:Math.abs(dy)};
}

function updateDrawingHelp() {
  const help = toolHelp[state.tool];
  const points = state.draft?.shape === "polygon" ? state.draft.points.length : 0;
  byId("studio-drawing").hidden = !help;
  byId("studio-tool-help").textContent = points ? `${points} 个顶点 · ${help}` : help || "";
  const close = byId("studio-close-polygon");
  close.hidden = state.tool !== "polygon";
  close.disabled = state.busy || points < 3;
}

function finishOutline(draft) {
  if (state.rois.length >= 32) {
    drawCanvas();
    return toast("一个实验最多添加 32 个区域。", true);
  }
  const bounds = drawingBounds(draft);
  let region = bounds;
  if (draft.points) {
    const points = draft.points;
    const count = Math.min(points.length,roiGeometry.maxRegionVertices);
    region = {...bounds, shape:draft.shape, points:Array.from({length:count},(_, index) => {
      const point = points[Math.round(index*(points.length-1)/Math.max(1,count-1))];
      return [point.x-bounds.x,point.y-bounds.y];
    })};
  }
  if (region.w < 4 || region.h < 4 || !roiGeometry.validRegion(region,canvas.width,canvas.height)) {
    drawCanvas();
    toast("选区太小或顶点未围成区域，请调整后再试。", true);
    return;
  }
  state.draft = null;
  addRoi(region);
  updateDrawingHelp();
}

byId("studio-close-polygon").onclick = () => {
  if (state.draft?.shape === "polygon" && !state.busy) {
    finishOutline(state.draft);
    canvas.focus({preventScroll:true});
  }
};

function selectedCorner(roi, point) {
  if (!roi) return;
  const tolerance = 7 * canvas.width / canvas.getBoundingClientRect().width;
  return [
    {left: true, top: true, x: roi.x, y: roi.y},
    {left: false, top: true, x: roi.x + roi.w, y: roi.y},
    {left: true, top: false, x: roi.x, y: roi.y + roi.h},
    {left: false, top: false, x: roi.x + roi.w, y: roi.y + roi.h}
  ].find(item => Math.hypot(point.x - item.x, point.y - item.y) <= tolerance);
}

canvas.addEventListener("pointerdown", event => {
  if (state.busy || !state.image || event.button !== 0 || state.drag) return;
  const point = pointerPosition(event);
  if (state.tool === "polygon") {
    state.draft ??= {shape:"polygon",points:[]};
    const {points} = state.draft;
    const previous = points.at(-1);
    if (points.length >= 3 && Math.hypot(point.x-points[0].x,point.y-points[0].y) <= 7*canvas.width/canvas.getBoundingClientRect().width) {
      finishOutline(state.draft);
      return;
    }
    if (points.length >= roiGeometry.maxRegionVertices) {
      toast("已达到 128 个顶点，请闭合当前多边形。", true);
      return;
    }
    if (!previous || point.x !== previous.x || point.y !== previous.y) points.push(point);
    state.draft.cursor = null;
    updateDrawingHelp();
    drawCanvas();
    return;
  }
  const drag = {pointerId: event.pointerId, tool: state.tool, start: point};
  if (state.tool === "select") {
    const current = state.rois.find(item => item.id === state.selected);
    const corner = selectedCorner(current, point);
    const roi = corner ? current : state.rois.findLast(item => roiGeometry.containsRegionPoint(item,point.x,point.y));
    if (!roi) return;
    chooseRoi(roi.id);
    Object.assign(drag, {roi, corner});
  } else if (state.tool === "pan") {
    Object.assign(drag, {scrollX: photoStage.scrollLeft, scrollY: photoStage.scrollTop, clientX: event.clientX, clientY: event.clientY});
  } else {
    state.draft = state.tool === "freehand" ? {shape:"freehand",points:[point]} :
      {shape:state.tool === "circle" ? "circle" : undefined, start:point, end:point};
  }
  state.drag = drag;
  canvas.setPointerCapture(event.pointerId);
  drawCanvas();
});

canvas.addEventListener("pointermove", event => {
  if (state.busy) return;
  if (state.drag?.pointerId === event.pointerId) trackDrag(event);
  else if (state.draft?.shape === "polygon") state.draft.cursor = pointerPosition(event);
  else return;
  if (state.drag?.tool === "pan" || pointerFrame) return;
  pointerFrame = requestAnimationFrame(() => {
    pointerFrame = 0;
    if (state.drag || state.draft) drawCanvas();
  });
});
canvas.addEventListener("pointerleave", () => {
  if (state.draft?.shape === "polygon") {
    state.draft.cursor = null;
    drawCanvas();
  }
});

canvas.addEventListener("pointerup", event => {
  if (state.drag?.pointerId !== event.pointerId) return;
  trackDrag(event);
  const {roi, preview} = state.drag;
  const draft = state.draft;
  state.drag = state.draft = null;
  if (roi && preview) commitRoi(roi, preview);
  if (!draft) return drawCanvas();
  finishOutline(draft);
});

function cancelDrag() {
  state.drag = state.draft = null;
  updateDrawingHelp();
  drawCanvas();
}
for (const type of ["pointercancel", "lostpointercapture"]) canvas.addEventListener(type, event => {
  if (state.drag?.pointerId === event.pointerId) cancelDrag();
});
canvas.addEventListener("keydown", event => {
  if (event.key === "Escape" && (state.drag || state.draft)) {
    event.preventDefault();
    cancelDrag();
    return;
  }
  if (state.busy || !state.image || state.drag || event.altKey || event.ctrlKey || event.metaKey) return;
  if (state.draft?.shape === "polygon" && (event.key === "Enter" || event.key === "Backspace")) {
    event.preventDefault();
    if (event.key === "Enter") byId("studio-close-polygon").click();
    else {
      state.draft.points.pop();
      if (!state.draft.points.length) cancelDrag();
      updateDrawingHelp();
      drawCanvas();
    }
    return;
  }
  const moves = {ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1]};
  const move = moves[event.key];
  const roi = state.rois.find(item => item.id === state.selected);
  if (roi && move && state.tool === "select") {
    event.preventDefault();
    const step = event.shiftKey ? 10 : 1;
    commitRoi(roi, transformedRoi(roi, move[0] * step, move[1] * step));
  }
});


byId("roi-list").addEventListener("click", (event) => {
  const item = event.target.closest("[data-roi]");
  if (item && !state.busy) chooseRoi(item.dataset.roi, true);
});
byId("roi-list").addEventListener("keydown", (event) => {
  if (event.key === "Enter" || event.key === " ") {event.preventDefault(); event.target.closest("[data-roi]")?.click();}
});
byId("add-roi").onclick = () => {
  if (!state.image) return toast("请先导入照片。", true);
  const width = Math.min(canvas.width, Math.max(10, Math.round(canvas.width * .09)));
  const height = Math.min(canvas.height, Math.max(10, Math.round(canvas.height * .2)));
  addRoi({x: Math.round((canvas.width - width) / 2), y: Math.round((canvas.height - height) / 2), w: width, h: height});
  toast("已添加中央区域。可拖框重建，或用坐标调整位置与大小。");
};
byId("update-roi").onclick = applyEditor;
byId("roi-label").addEventListener("keydown", (event) => {if (event.key === "Enter") applyEditor();});
byId("delete-roi").onclick = deleteRoi;
function setPhotoControl(id) {
  state.control = id;
  state.rois.forEach(roi => {roi.role = roi.id === id ? "control" : "sample";});
}
byId("set-control").onclick = () => {
  if (state.control === state.selected || !state.selected) return;
  recordRoiEdit();
  window.ColorLensPhotoSamples.ensureIncluded(state.selected);
  setPhotoControl(state.selected);
  invalidate(); renderEditor();
};
for (const tool of ["select", "draw", "circle", "polygon", "freehand"]) {
  byId("tool-" + tool).onclick = () => setTool(tool);
}
const fittedZoom = () => state.zoom === "original" ? Math.max(1, canvas.width / window.ColorLensStudio.fitWidth) : state.zoom;
byId("zoom-in").onclick = () => updateZoom(fittedZoom() + .25);
byId("zoom-out").onclick = () => updateZoom(fittedZoom() - .25);
byId("zoom-fit").onclick = () => updateZoom(1);
byId("inset-range").oninput = () => {byId("inset-label").textContent = `${byId("inset-range").value}%`; invalidate();};
byId("minimum-pixels").onchange = () => invalidate();
byId("clipping-threshold").onchange = () => invalidate();
byId("import-kind").onchange = async () => {
  if (!state.asset || byId("import-kind").value !== "simulated") return;
  try {
    await api("/api/mark-simulated", {image_id: state.asset.image_id});
    state.asset.simulated = true;
    byId("import-kind").disabled = true;
    byId("source-badge").textContent = "模拟数据";
    byId("demo-notice").classList.remove("real");
    byId("demo-notice").querySelector("span:nth-child(2)").innerHTML = "<strong>已将此图标记为模拟数据。</strong> 此标识会保留在界面与导出记录中，不能作为真实测量精度验证。";
    invalidate("数据类型已标记为模拟，请重新分析。");
  } catch (error) {toast(error.message, true);}
};
byId("mode-teaching").onclick = () => window.ColorLensLesson?.enter();
byId("mode-research").onclick = () => window.ColorLensLesson?.leave();
byId("file-input").onchange = (event) => importFile(event.target.files[0]);
for (const identifier of ["import-button", "notice-import"]) byId(identifier).onclick = () => byId("file-input").click();
for (const identifier of ["load-demo", "sidebar-demo"]) byId(identifier).onclick = demo;
byId("analyze-button").onclick = async () => {
  if (state.busy) return;
  let failure = "";
  try {
    const request = payload();
    setBusy(true, undefined, undefined, true);
    state.result = await api("/api/analyze", request);
    renderAll();
    showArrival(byId("photo-view-results"));
  } catch (error) {
    failure = error.message;
    state.result = null;
    renderAll();
  } finally {
    setBusy(false);
    if (failure) byId("analysis-status").textContent = failure;
  }
};
const resultTabs = [...document.querySelectorAll("[data-tab]")];
for (const [index, button] of resultTabs.entries()) {
  button.id = "result-tab-" + button.dataset.tab;
  button.setAttribute("aria-controls","result-content");
  button.tabIndex = button.dataset.tab === state.tab ? 0 : -1;
  button.onkeydown = event => {
    const target = {ArrowLeft:(index+resultTabs.length-1)%resultTabs.length, ArrowRight:(index+1)%resultTabs.length, Home:0, End:resultTabs.length-1}[event.key];
    if (target === undefined) return;
    event.preventDefault();
    resultTabs[target].focus();
    resultTabs[target].click();
  };
  button.onclick = () => {
    state.tab = button.dataset.tab;
    document.querySelectorAll("[data-tab]").forEach((item) => {item.classList.toggle("active", item === button); item.setAttribute("aria-selected", String(item === button));});
    renderResults();
    for (const item of resultTabs) item.tabIndex = item === button ? 0 : -1;
    byId("result-content").setAttribute("aria-labelledby",button.id);
    showArrival(byId("result-content"));
  };
}
byId("result-content").setAttribute("aria-labelledby","result-tab-overview");
byId("result-content").tabIndex = 0;
byId("photo-view-results").onclick = () => goToPhotoSection("results-heading");
for (const button of document.querySelectorAll("[data-photo-target]")) button.onclick = () => goToPhotoSection(button.dataset.photoTarget);
const photoNav = document.querySelector(".photo-sections");
let navFrame = 0;
function updatePhotoLocation() {
  navFrame = 0;
  if (!photoNav.getClientRects().length) return;
  const links = [...photoNav.querySelectorAll("button")];
  let current = links[0];
  const readingLine = photoNav.getBoundingClientRect().bottom + 48;
  for (const link of links) {
    if (byId(link.dataset.photoTarget).getBoundingClientRect().top <= readingLine) current = link;
  }
  for (const link of links) {
    if (link === current) link.setAttribute("aria-current","location");
    else link.removeAttribute("aria-current");
  }
}
function queuePhotoLocation() {
  if (!navFrame) navFrame = requestAnimationFrame(updatePhotoLocation);
}
window.addEventListener("scroll",queuePhotoLocation,{passive:true});
window.addEventListener("resize",queuePhotoLocation);
new ResizeObserver(queuePhotoLocation).observe(photoNav);
async function exportAnalysis(event) {
  if (state.busy) return;
  if (window.ColorLensLesson?.active) return toast('教学数据不写入科研记录。');
  if (state.path === "instrument") return window.ColorLensMethods.exportInstrument();
  if (!state.result) return toast("请先完成当前区域的分析，再保存结果。", true);
  const trigger = event.currentTarget;
  const dialog = byId("export-dialog");
  const restoreFocus = () => {if (trigger.getClientRects().length) trigger.focus({preventScroll:true});};
  const feedback = byId("photo-save-feedback"), phase = byId("photo-save-phase"), progress = byId("photo-save-progress");
  function showProgress(message, sent, total) {
    if (phase.textContent !== message) phase.textContent = message;
    if (total) {
      progress.max = total;
      progress.value = sent;
    } else progress.removeAttribute("value");
    feedback.hidden = false;
  }
  setBusy(true, "保存记录…", trigger);
  showProgress("正在核对实验记录…");
  try {
    await window.ColorLensNotebook?.prepareAnalysis();
    const saved = await api("/api/export", payload(), showProgress);
    state.savedId = saved.id;
    state.savedEntryId = saved.entry_id;
    byId("saved-path").value = saved.path;
    byId("download-link").href = saved.download_url;
    byId("export-note").textContent = saved.simulated ? "此记录保留“模拟数据”标识，仅用于软件流程演示。" : "记录已保存到本机实验库。建议下载完整 ZIP，并在另一块磁盘保存备份。";
    try {await window.ColorLensNotebook?.analysisSaved(saved);}
    catch {byId("export-note").textContent += " 快照已保存，实验页面可在重启后重新打开。";}
    document.querySelector("#export-dialog>p").textContent = state.result?.comparison ? "两张原图、配准点、测量区域和色差结果已关联保存。" : "原图、测量区域、实验方法与分析结果已关联保存。";
    document.querySelector("#export-dialog .export-file-list").innerHTML = (state.result?.comparison ? "<span>两张原图</span><span>双图对比 CSV</span>" : "<span>原始照片</span>") + "<span>标注图 PNG</span><span>结果 CSV</span><span>色差矩阵 CSV</span><span>完整 JSON</span><span>SHA-256 清单</span>";
    dialog.showModal();
    dialog.addEventListener("close", restoreFocus, {once:true});
  } catch (error) {
    const retry = error.cause?.name === "TypeError" ? " 当前测量仍在此页，可重新保存。" : "";
    toast(error.message + retry, true);
  }
  finally {
    feedback.hidden = true;
    setBusy(false);
    if (!dialog.open && document.activeElement === document.body) restoreFocus();
  }
}
for (const id of ["export-top", "photo-save-result", "od-save-result"]) byId(id).onclick = exportAnalysis;

async function loadRecordList() {
  await window.ColorLensSnapshotLibrary.open();
}
byId("nav-archive").onclick = () => loadRecordList().catch(error => toast(error.message, true));
byId("records-list").addEventListener("click", async (event) => {
  const button = event.target.closest(".restore-record");
  if (!button || state.busy) return;
  setBusy(true, "打开记录…");
  try {
    await window.ColorLensNotebook.openPage("snapshot", button.dataset.record);
  } catch (error) {toast(error.message, true);}
  finally {setBusy(false);}
});
byId("nav-workbench").onclick = () => window.scrollTo({top: 0, behavior: "smooth"});
document.querySelectorAll(".close-dialog").forEach((button) => {button.onclick = () => button.closest("dialog").close();});
document.querySelectorAll("dialog").forEach((dialog) => {dialog.addEventListener("click", (event) => {if (event.target === dialog) {const bounds = dialog.getBoundingClientRect(); if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) dialog.close();}});});
document.addEventListener("keydown", (event) => {
  if (byId("analysis-view").hidden || byId("photo-workspace").hidden || !state.image || state.busy ||
      event.defaultPrevented || event.altKey ||
      event.target.closest("input,textarea,select,dialog,[contenteditable]")) return;
  if (event.key === "Escape" && window.ColorLensComparison.picking) {
    window.ColorLensComparison.cancelPicking();
    return;
  }
  if (event.ctrlKey || event.metaKey) {
    if (event.key.toLowerCase() === "z" && event.target.closest(".image-panel,.roi-panel")) {
      event.preventDefault();
      byId(event.shiftKey ? "tool-redo" : "tool-undo").click();
    }
    return;
  }
  if (event.key === "Escape" && (state.drag || state.draft)) cancelDrag();
  if (event.key === "Delete" && state.selected && event.target.closest("#specimen-canvas,#roi-list [data-roi]")) {
    event.preventDefault();
    deleteRoi();
    return;
  }
  const action = {v:"tool-select", r:"tool-draw", c:"tool-circle", f:"zoom-fit", "+":"zoom-in", "-":"zoom-out"}[event.key.toLowerCase()];
  if (action && event.target.closest(".image-panel,.roi-panel")) {
    event.preventDefault();
    byId(action).click();
  }
});
byId("image-stage").addEventListener("dragover", (event) => {event.preventDefault();});
byId("image-stage").addEventListener("drop", (event) => {event.preventDefault(); importFile(event.dataTransfer.files[0]);});
window.addEventListener("resize", drawCanvas);
byId("runtime-label").textContent = window.COLORLENS.runtime === "desktop" ? "WINDOWS" : "WEB";
byId("experiment-date").value = new Intl.DateTimeFormat("en-CA", {timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit"}).format(new Date());
setMode("research");
window.ColorLensDemoReady = demo();
