(() => {
  "use strict";
  const {fitPhotoRegistration, projectPhotoRegion, transformPoint} = window.ColorLensRegistration;
  const views = window.ColorLensStudio;
  const single = byId("studio-single-mode");
  const dual = byId("studio-comparison-mode");
  const panel = byId("studio-registration");
  const pick = byId("studio-pick-registration");
  const undo = byId("studio-undo-anchor");
  const confirm = byId("studio-accept-registration");
  const status = byId("studio-registration-status");
  const sourceType = byId("studio-reference-simulated");
  const input = byId("studio-reference-file");
  const form = byId("studio-anchor-form");
  const fields = ["reference-x","reference-y","primary-x","primary-y"].map(name => form.elements.namedItem(name));
  const landmarks = byId("studio-anchor-list");
  const canvases = {reference:byId("reference-canvas"), primary:canvas};
  let enabled = false;
  let reference = null;
  let anchors = [];
  let held = null;
  let picking = false;
  let confirmed = false;
  let fit = null;

  function refresh() {
    const ready = Boolean(state.asset && reference);
    single.classList.toggle("active", !enabled);
    dual.classList.toggle("active", enabled);
    single.setAttribute("aria-pressed", String(!enabled));
    dual.setAttribute("aria-pressed", String(enabled));
    panel.hidden = !enabled;
    byId("reference-heading").textContent = enabled ? "参考图" : "原始图像";
    byId("annotated-heading").textContent = enabled ? "对照图 · ROI 标注" : "ROI 标注视图";
    byId("import-button").lastChild.textContent = enabled ? "导入对照图" : "导入照片";
    byId("studio-reference-summary").textContent = reference
      ? `${reference.preview.image.filename} · ${reference.preview.image.width} × ${reference.preview.image.height} px · ${reference.preview.simulated ? "模拟数据" : "实际照片"}`
      : "参考图尚未导入";
    if (!ready) status.textContent = "导入参考图和对照图后可标记对应点。";
    else if (anchors.length === 4) {
      const error = fit.referenceError === undefined ? "" : ` · 校验误差 左 ${number(fit.referenceError,1)} px / 右 ${number(fit.primaryError,1)} px`;
      status.textContent = fit.valid ? `${confirmed ? "已配准" : "校验通过，待确认"}${error}` : fit.reason + error;
    } else if (picking) {
      status.textContent = `第 ${anchors.length+1} 对 · ${held ? "点击右侧对照图上的同一点" : "点击左侧参考图上的参照点"}`;
    } else status.textContent = `已标记 ${anchors.length}/4 对。前三对用于定位，第 4 对用于校验，请选分布较广的固定特征。`;
    pick.textContent = picking ? "结束标记" : "在图上标记";
    pick.setAttribute("aria-pressed", String(picking));
    pick.disabled = state.busy || !ready || anchors.length === 4;
    undo.disabled = state.busy || (!anchors.length && !held);
    confirm.disabled = state.busy || !fit?.valid || confirmed;
    sourceType.disabled = state.busy;
    const available = ready && anchors.length < 4 && !state.busy;
    for (const [index, field] of fields.entries()) {
      field.disabled = !available;
      const image = (index < 2 ? reference?.preview : state.asset)?.image;
      if (image) field.max = (index % 2 ? image.height : image.width)-1;
    }
    form.querySelector("button").disabled = !available;
    landmarks.replaceChildren(...anchors.map(({reference,primary}) => {
      const item = document.createElement("li");
      item.textContent = `左 (${reference.join(", ")}) ↔ 右 (${primary.join(", ")})`;
      return item;
    }));
    document.querySelector(".studio-views").classList.toggle("is-picking", picking);
    views.refreshLinkLabel();
  }

  function recalculate() {
    confirmed = false;
    fit = fitPhotoRegistration(anchors,state.asset?.image,reference?.preview.image);
    refresh();
    invalidate("配准点已更新。");
  }

  function clearAnchors() {
    anchors = [];
    held = null;
    picking = confirmed = false;
    fit = null;
    form.reset();
  }

  function setMode(value) {
    if (state.busy || value === enabled) return;
    enabled = value;
    held = null;
    picking = false;
    views.loadReference(enabled ? reference?.image : state.image);
    refresh();
    updateZoom(1);
    invalidate(value ? "完成配准后可分析两张照片。" : "已切换到单图分析。");
  }

  single.onclick = () => setMode(false);
  dual.onclick = () => setMode(true);
  byId("studio-import-reference").onclick = () => input.click();
  input.onchange = async () => {
    const file = input.files[0];
    if (!file || state.busy) return;
    setBusy(true,"正在载入参考图…");
    try {
      const preview = await api("/api/photo/reference",{file,simulated:sourceType.checked});
      await setReference(preview);
      clearAnchors();
      views.loadReference(reference.image);
      updateZoom(1);
      invalidate("参考图已载入，可以开始配准。");
    } catch(error) {
      toast(error.message,true);
    } finally {
      input.value = "";
      setBusy(false);
    }
  };

  async function setReference(preview) {
    const image = new Image();
    image.src = preview.image_url;
    await image.decode();
    reference = {preview,image};
    sourceType.checked = preview.simulated;
  }

  pick.onclick = () => {
    if (state.draft || state.drag) cancelDrag();
    picking = !picking;
    if (!picking) held = null;
    refresh();
    drawCanvas();
  };
  undo.onclick = () => {
    if (held) held = null;
    else anchors.pop();
    recalculate();
  };
  confirm.onclick = () => {
    if (!fit?.valid) return;
    picking = false;
    confirmed = true;
    refresh();
    views.resize();
    invalidate("配准已确认，可以测量同一批样本。");
  };
  form.onsubmit = event => {
    event.preventDefault();
    if (state.busy || anchors.length === 4 || !form.reportValidity()) return;
    const [rx,ry,px,py] = fields.map(field => Number(field.value));
    appendPair({reference:[rx,ry],primary:[px,py]});
    form.reset();
    if (anchors.length < 4) fields[0].focus();
  };

  function appendPair(pair) {
    anchors.push(pair);
    held = null;
    if (anchors.length === 4) picking = false;
    recalculate();
  }

  for (const [side,element] of Object.entries(canvases)) {
    element.addEventListener("pointerdown",event => {
      if (!picking || state.busy || event.button !== 0) return;
      event.stopImmediatePropagation();
      event.preventDefault();
      if ((held ? "primary" : "reference") !== side) return;
      const image = (side === "primary" ? state.asset : reference.preview).image;
      const bounds = element.getBoundingClientRect();
      const point = [
        clamp(Math.floor((event.clientX-bounds.left)*image.width/bounds.width),0,image.width-1),
        clamp(Math.floor((event.clientY-bounds.top)*image.height/bounds.height),0,image.height-1)
      ];
      if (side === "reference") {
        held = point;
        refresh();
        drawCanvas();
      } else appendPair({reference:held,primary:point});
    },true);
  }

  function drawMarks(context,side,ratio) {
    if (!enabled || !reference || (!picking && confirmed)) return;
    context.save();
    context.setLineDash([]);
    const points = anchors.map(pair => pair[side]);
    if (held && side === "reference") points.push(held);
    points.forEach(([x,y],index) => {
      context.beginPath();
      context.arc(x,y,7*ratio,0,Math.PI*2);
      context.fillStyle = "#143341";
      context.strokeStyle = "#b1eeea";
      context.lineWidth = Math.max(1,ratio);
      context.fill();
      context.stroke();
      context.fillStyle = "#fff";
      context.textAlign = "center";
      context.textBaseline = "middle";
      context.font = `${9*ratio}px sans-serif`;
      context.fillText(index+1,x,y);
    });
    context.restore();
  }

  window.ColorLensComparison = {
    refresh,drawMarks,
    capture() {return {enabled,reference,anchors,held,picking,confirmed,fit,simulated:sourceType.checked};},
    resume(snapshot) {
      ({enabled,reference,anchors,held,picking,confirmed,fit}=snapshot || {enabled:false,reference:null,anchors:[],held:null,picking:false,confirmed:false,fit:null});
      sourceType.checked=Boolean(snapshot?.simulated);
      refresh();
    },
    get enabled() {return enabled;},
    get aligned() {return confirmed;},
    get referenceImage() {return enabled ? reference?.image : state.image;},
    get referenceMetadata() {return enabled ? reference?.preview.image : null;},
    get picking() {return picking;},
    cancelPicking() {
      held = null;
      picking = false;
      refresh();
      drawCanvas();
    },
    async primaryChanged(data) {
      clearAnchors();
      if (!data.keep_reference) reference = null;
      if (data.reference) {
        await setReference(data.reference);
        enabled = true;
        anchors = data.anchors;
        fit = fitPhotoRegistration(anchors,data.image,reference.preview.image);
        confirmed = fit.valid && data.registration_confirmed;
      }
      if (!reference) sourceType.checked = false;
      refresh();
    },
    clear() {
      api("/api/photo/clear-reference").catch(() => {});
      enabled = false;
      reference = null;
      clearAnchors();
      sourceType.checked = false;
      refresh();
    },
    payload() {
      if (!enabled) return {};
      if (!reference || !confirmed) throw new Error("请导入参考图并确认配准后再分析。");
      return {comparison:{reference_id:reference.preview.image_id,anchors}};
    },
    project(roi,inset = 0) {
      if (!enabled) return roi;
      return confirmed ? projectPhotoRegion(roi,fit.forward,reference.preview.image,inset) : null;
    },
    transform(point,side) {
      return transformPoint(side === "reference" ? fit.reverse : fit.forward,point);
    }
  };
})();
