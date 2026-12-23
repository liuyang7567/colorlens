(() => {
  "use strict";
  const list = byId("studio-sample-list");
  const form = byId("studio-sample-form");
  const add = byId("studio-add-sample");
  const edit = byId("studio-edit-sample");
  const remove = byId("studio-remove-sample");
  const nameInput = byId("studio-sample-name");
  const groupInput = byId("studio-sample-group");
  const tools = document.createElement("div");
  tools.className = "sample-filter";
  tools.innerHTML = `<input id="sample-search" type="search" aria-label="筛选样本、分组或编号" placeholder="筛选样本或分组"><select id="sample-order" aria-label="样本排序"><option value="id">编号</option><option value="name">名称</option><option value="group">分组</option><option value="delta">最大 ΔE₀₀ ↓</option><option value="pixels">有效像素 ↓</option></select>`;
  list.before(tools);
  const search = byId("sample-search"), order = byId("sample-order");
  search.oninput = order.onchange = () => refresh();
  const notesInput = byId("studio-sample-note");
  const includedInput = byId("studio-sample-included");
  const assignment = byId("roi-sample");
  const palette = ["#286d75","#8e591c","#5e61a2","#28765b","#a74362","#53687c","#825b7e","#266f91"];
  let editing = false;

  function groups() {
    return state.sampleGroups ?? state.rois.map((roi,index) => ({
      id:"S"+(index+1),name:roi.label || roi.id,notes:"",included:true,roi_ids:[roi.id]
    }));
  }

  function groupForRoi(id) {
    return groups().find(sample => sample.roi_ids.includes(id));
  }

  function selectedGroup() {
    return groups().find(sample => sample.id === state.sampleId) || groupForRoi(state.selected) || groups()[0];
  }

  function materialize() {
    state.sampleGroups ??= groups();
    return state.sampleGroups;
  }

  function newGroup(samples, name) {
    const sequence = Math.max(0,...samples.map(sample => Number(sample.id.slice(1))))+1;
    const group = {id:"S"+sequence,name:name || "样本 "+sequence,notes:"",included:true,roi_ids:[]};
    samples.push(group);
    return group;
  }

  function color(sample) {
    return palette[(Number(sample.id.slice(1))-1) % palette.length];
  }

  function status(sample) {
    if (!sample.roi_ids.length) return "待关联选区";
    if (!sample.included) return "已排除";
    if (!state.result) return "待测量";
    const measured = state.result.results.filter(row => sample.roi_ids.includes(row.id));
    const valid = measured.filter(row => row.status !== "invalid").length;
    if (measured.some(row => row.status !== "ok")) return `${valid}/${measured.length} 可用 · 需复核`;
    return `${valid} 个有效读数`;
  }

  function syncForm(sample) {
    editing = Boolean(editing && sample);
    form.hidden = !editing;
    edit.setAttribute("aria-expanded",String(editing));
    if (editing) {
      nameInput.value = sample.name;
      groupInput.value = sample.group || "";
      notesInput.value = sample.notes;
      includedInput.checked = sample.included;
    }
  }

  function refresh({sync = false} = {}) {
    const samples = groups(), selected = selectedGroup();
    const focusedId = document.activeElement?.dataset.studioSample;
    const query = search.value.trim().toLocaleLowerCase();
    const rows = new Map(state.result?.results.map(row => [row.id,row]));
    const visible = samples.filter(s => [s.name,s.group,s.id,...s.roi_ids].some(v=>v?.toLocaleLowerCase().includes(query))).map(sample=>{
      const measured=sample.roi_ids.map(id=>rows.get(id)).filter(Boolean);
      return {sample,measured,delta:Math.max(-1,...measured.map(row=>row.delta_e??-1)),pixels:measured.reduce((sum,row)=>sum+row.pixels,0)};
    });
    const key = order.value;
    if (key !== 'id') visible.sort((a,b)=>key==='pixels'||key==='delta'?b[key]-a[key]:(a.sample[key]||'').localeCompare(b.sample[key]||'','zh'));
    const matches = visible.map(({sample,measured,delta}) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "studio-sample-card";
      button.dataset.studioSample = sample.id;
      button.setAttribute("aria-pressed",String(sample.id === selected?.id));
      const reading = measured.find(row=>row.id===state.selected) || measured[0];
      button.style.setProperty("--sample-mark",reading?.rgb ? rgbCss(reading.rgb) : "var(--line)");
      button.disabled = state.busy;
      button.dataset.quality=measured.some(row=>row.status!=='ok')?'warning':'normal';
      const label = document.createElement("strong");
      label.textContent = [sample.id,sample.name,sample.group].filter(Boolean).join(" · ");
      label.title=label.textContent;
      const detail = document.createElement("small");
      detail.textContent = `${sample.roi_ids.length} 个选区 · ${status(sample)}`;
      const value = document.createElement('span');
      value.textContent = sample.roi_ids.includes(state.control) ? '对照' : delta < 0 ? '—' : (measured.length>1?'最大 ':'') + number(delta);
      value.title='与对照 ROI 的 ΔE₀₀；多选区显示最大值';
      button.append(label,detail,value);
      return button;
    });
    list.replaceChildren(...matches);
    if (!matches.length) list.textContent = samples.length ? '无匹配样本' : '暂无样本';
    if (focusedId) matches.find(button => button.dataset.studioSample === focusedId)?.focus({preventScroll:true});
    add.disabled = state.busy || !state.asset || samples.length >= 32;
    edit.disabled = state.busy || !selected;
    remove.disabled = state.busy || !selected || Boolean(selected.roi_ids.length);
    remove.title = remove.disabled && selected?.roi_ids.length ? "请先调整所关联的选区" : "";
    if (sync || !selected) syncForm(selected);
  }

  function useRoi(id, sampleId = groupForRoi(id)?.id || null) {
    state.sampleId = sampleId;
    const selected = selectedGroup();
    // Selection alone never changes filtering, sorting or aggregate readings.
    for (const button of list.querySelectorAll('[data-studio-sample]')) {
      const active = button.dataset.studioSample === selected?.id;
      if (!active && button.getAttribute('aria-pressed') !== 'true') continue;
      button.setAttribute('aria-pressed',String(active));
      const sample = active ? selected : groups().find(s => s.id === button.dataset.studioSample);
      const rows = state.result?.results;
      const row = (active && rows?.find(r => r.id === id)) || rows?.find(r => sample?.roi_ids.includes(r.id));
      button.style.setProperty('--sample-mark',row?.rgb ? rgbCss(row.rgb) : 'var(--line)');
    }
    remove.disabled = state.busy || !selected || Boolean(selected.roi_ids.length);
    remove.title = selected?.roi_ids.length ? '请先调整所关联的选区' : '';
    syncForm(selected);
  }

  function updateAssignment(roi) {
    const samples = groups();
    if (assignment.options.length !== samples.length || samples.some((s,i) =>
      assignment.options[i].value !== s.id || assignment.options[i].textContent !== s.id+' · '+s.name)) {
      assignment.replaceChildren(...samples.map(sample => new Option(sample.id+" · "+sample.name,sample.id)));
    }
    if (roi) assignment.value = groupForRoi(roi.id)?.id || "";
    assignment.disabled = state.busy || !roi;
  }

  function change(message) {
    invalidate(message);
    renderEditor();
    refresh({sync:true});
  }

  function boundsFor(areas) {
    const left = Math.min(...areas.map(roi => roi.x));
    const top = Math.min(...areas.map(roi => roi.y));
    const right = Math.max(...areas.map(roi => roi.x+roi.w));
    const bottom = Math.max(...areas.map(roi => roi.y+roi.h));
    return {x:left,y:top,w:right-left,h:bottom-top};
  }

  list.addEventListener("click",event => {
    const group = groups().find(item => item.id === event.target.closest("[data-studio-sample]")?.dataset.studioSample);
    if (state.busy || !group) return;
    const areas = state.rois.filter(roi => group.roi_ids.includes(roi.id));
    chooseRoi(areas[0]?.id || null, false, group.id);
    if (areas.length) {
      const bounds = boundsFor(areas);
      window.ColorLensStudio.locate(bounds,areas);
    }
  });

  add.onclick = () => {
    search.value = '';
    recordRoiEdit();
    const group = newGroup(materialize());
    state.sampleId = group.id;
    state.selected = null;
    editing = true;
    change("已新增样本，可在 ROI 区域中关联选区。");
    nameInput.focus();
    nameInput.select();
  };

  edit.onclick = () => {
    editing = !editing;
    syncForm(selectedGroup());
    if (editing) nameInput.focus();
  };

  form.onsubmit = event => {
    event.preventDefault();
    if (state.busy) return;
    const selected = selectedGroup();
    const name = nameInput.value.trim(), notes = notesInput.value.trim(), included = includedInput.checked;
    if (!name) {
      nameInput.focus();
      return toast("请输入样本名称。",true);
    }
    const group = groupInput.value.trim();
    if (!selected || selected.name === name && selected.notes === notes && selected.included === included && (selected.group||'')===group) return;
    recordRoiEdit();
    const sample = materialize().find(item => item.id === selected.id);
    Object.assign(sample,{name,notes,included});
    if(group) sample.group=group; else delete sample.group;
    editing=false;
    search.value='';
    if (!included && sample.roi_ids.includes(state.control)) {
      setPhotoControl(null);
      change("原对照样本已排除，请重新指定对照区域。");
    } else change("已应用样本修改，请重新分析。");
  };

  remove.onclick = () => {
    const sample = selectedGroup();
    if (!sample || sample.roi_ids.length || state.busy) return;
    recordRoiEdit();
    state.sampleGroups = materialize().filter(group => group.id !== sample.id);
    state.sampleId = null;
    editing = false;
    change("已删除空样本。");
    edit.focus();
  };

  assignment.onchange = () => {
    const roi = state.rois.find(item => item.id === state.selected);
    const target = groups().find(sample => sample.id === assignment.value);
    if (!roi || !target || target.id === groupForRoi(roi.id)?.id || state.busy) return;
    recordRoiEdit();
    for (const sample of materialize()) {
      sample.roi_ids = sample.roi_ids.filter(id => id !== roi.id);
      if (sample.id === target.id) sample.roi_ids.push(roi.id);
    }
    state.sampleId = target.id;
    if (state.control === roi.id && !target.included) setPhotoControl(null);
    change("已更新选区关联，请重新分析。");
  };

  window.ColorLensPhotoSamples = {
    refresh,color,groups,groupForRoi,updateAssignment,useRoi,
    selectedIds() {return selectedGroup()?.roi_ids || [];},
    get editing() {return editing;},
    reset(open=false) {editing=open;search.value='';refresh({sync:true});},
    attach(roi) {
      if (!state.sampleGroups) return;
      const groups = state.sampleGroups;
      const sample = selectedGroup() || newGroup(groups,roi.label);
      sample.roi_ids.push(roi.id);
      state.sampleId = sample.id;
    },
    detach(id) {
      for (const sample of state.sampleGroups || []) sample.roi_ids = sample.roi_ids.filter(roiId => roiId !== id);
    },
    included(id) {return groupForRoi(id)?.included !== false;},
    ensureIncluded(id) {
      const sample = state.sampleGroups?.find(item => item.roi_ids.includes(id));
      if (sample) sample.included = true;
    }
  };
})();
