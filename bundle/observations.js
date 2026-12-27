(() => {
  "use strict";

  const labels = {normal: "正常", abnormal: "异常", unobserved: "未观察"};
  let activeDialog;

  function element(tag, className, text) {
    const node = document.createElement(tag);
    node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function localTime(value) {
    const date = value ? new Date(value) : new Date();
    if (!Number.isFinite(date.getTime())) return "";
    const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString();
    if (!value || local.endsWith(":00.000Z")) return local.slice(0, 16);
    return local.slice(0, date.getMilliseconds() ? 23 : 19);
  }

  function individualLabel(person) {
    const label = element("span", "obs-name");
    label.append(element("strong", "", person.label));
    const meta = [person.group_name, person.sample_id].filter(Boolean).join(" · ");
    if (meta) label.append(element("small", "", meta));
    return label;
  }

  function noteField(person, prompt, value) {
    const field = element("textarea", "obs-field");
    field.rows = 1;
    field.maxLength = 1000;
    field.placeholder = prompt;
    field.setAttribute("aria-label", person.label + "的" + prompt);
    field.value = value || "";
    return field;
  }

  function editorRow(person, index, event) {
    const row = element("div", "obs-grid obs-person");
    const name = element(event ? "div" : "label", "obs-check");
    const check = element("input", "");
    check.type = "checkbox";
    check.checked = Boolean(event);
    if (!event) name.append(check);
    name.append(individualLabel(person));

    const group = element("div", "obs-options");
    group.setAttribute("role", "radiogroup");
    group.setAttribute("aria-label", person.label + "的观察结果");
    group.setAttribute("aria-required", "true");
    const radios = Object.entries(labels).map(([value, title]) => {
      const option = element("label", "obs-option");
      const radio = element("input", "");
      radio.type = "radio";
      radio.name = "observation-result-" + index;
      radio.value = value;
      radio.checked = event?.data.status === value;
      option.append(radio, element("span", "", title));
      group.append(option);
      return radio;
    });
    const description = noteField(person, "异常说明（必填）", event?.data.description);
    description.classList.add("obs-description");
    const note = noteField(person, "备注（选填）", event?.data.note);
    row.append(name, group, note, description);

    function status() {
      return radios.find(radio => radio.checked)?.value;
    }
    function sync() {
      row.classList.toggle("obs-selected", check.checked);
      for (const radio of radios) radio.disabled = !check.checked;
      note.disabled = !check.checked;
      const abnormal = check.checked && status() === "abnormal";
      description.hidden = description.disabled = !abnormal;
      description.required = abnormal;
    }
    function read() {
      return {
        individual_id: person.id, individual_revision: person.revision, status: status(),
        description: description.disabled ? "" : description.value.trim(), note: note.value.trim()
      };
    }
    sync();
    row.addEventListener("change", sync);
    return {row, check, sync, read, status, firstOption: radios[0], description};
  }

  function historyRow(person, event, correct) {
    const row = element("div", "obs-history-row");
    const when = element("div", "obs-when");
    when.append(element("time", "", localTime(event.actual_at).replace("T", " ")));
    const result = element("strong", "obs-result", labels[event.data.status] || "待核对");
    result.dataset.status = event.data.status;
    when.append(result);
    const content = element("div", "obs-history-content");
    if (event.data.description) content.append(element("p", "", "异常说明　" + event.data.description));
    if (event.data.note) content.append(element("p", "", "备注　" + event.data.note));
    if (!content.childElementCount) content.append(element("small", "", "无备注"));
    const button = element("button", "obs-button", person.deleted ? "已归档" : "更正");
    button.type = "button";
    button.disabled = person.deleted;
    button.setAttribute("aria-label", button.textContent + " · " + person.label + " · " + when.firstChild.textContent);
    button.onclick = () => correct(event);
    row.append(individualLabel(person), when, content, button);
    return row;
  }

  function open({detail, entryId, onSaved, editId} = {}) {
    if (activeDialog?.open) return activeDialog;
    // Hold the versions shown at opening. A later refresh must not silently rebase unsaved rows.
    const project = {...detail?.project};
    const entries = (detail?.entries || []).filter(row => !row.deleted).map(row => ({...row}));
    const people = new Map((detail?.individuals || []).filter(row => row.project_id === project.id)
      .map(row => [row.id, {...row}]));
    const individuals = [...people.values()].filter(row => !row.deleted);
    const history = (detail?.events || []).filter(row => !row.deleted && row.project_id === project.id &&
      row.kind === "observation" && row.data?.source === "batch-observation" && people.has(row.individual_id))
      .map(row => ({...row, data: {...row.data}})).sort((a, b) => b.actual_at.localeCompare(a.actual_at));

    const dialog = element("dialog", "cl-observations");
    dialog.setAttribute("aria-labelledby", "obs-heading");
    dialog.innerHTML = `
      <div class="obs-body">
        <header class="obs-header">
          <div class="obs-title"><h2 id="obs-heading">批量观察</h2><span class="obs-project"></span></div>
          <div class="obs-modes" role="group" aria-label="观察记录">
            <button type="button" class="obs-new">录入</button>
            <button type="button" class="obs-history">历史记录</button>
          </div>
        </header>
        <div class="obs-context">
          <label>关联实验<select class="obs-entry"></select></label>
          <label class="obs-time-label">实际观察时间<input class="obs-time" type="datetime-local" required></label>
        </div>
        <div class="obs-grid obs-head">
          <label class="obs-check"><input type="checkbox" class="obs-all" aria-label="全选个体"><span>个体</span></label>
          <span>观察结果</span><span>独立备注</span>
        </div>
        <div class="obs-list"></div>
        <label class="obs-reason">更正原因（选填）<input type="text" maxlength="1000"></label>
      </div>
      <div class="obs-message" role="alert" hidden></div>
      <footer class="obs-footer">
        <span class="obs-count" role="status"></span>
        <button type="button" class="obs-button obs-cancel">关闭</button>
        <button type="button" class="obs-button obs-save">保存观察</button>
      </footer>
      <div class="obs-discard" hidden>
        <span role="alert">还有未保存的内容，确定放弃吗？</span>
        <button type="button" class="obs-button obs-keep">继续填写</button>
        <button type="button" class="obs-button obs-drop">放弃更改</button>
      </div>`;
    const get = name => dialog.querySelector(".obs-" + name);
    const body = get("body"), entry = get("entry"), time = get("time"), list = get("list");
    const all = get("all"), reason = get("reason").querySelector("input");
    const save = get("save"), cancel = get("cancel"), count = get("count");
    const newMode = get("new"), pastMode = get("history");
    const projectLabel = get("project");
    projectLabel.textContent = projectLabel.title = project.title || "";
    entry.add(new Option("请选择已关联的实验", ""));
    for (const record of entries) entry.add(new Option([record.title, record.date].filter(Boolean).join(" · "), record.entry_id));
    let selected = entries.find(row => row.entry_id === entryId);
    if (!entryId && entries.length === 1) selected = entries[0];
    let mode, editing, rows, batchId, pending, dirty = false, busy = false, saved = false;

    function message(text = "", field) {
      const area = get("message");
      area.textContent = text;
      area.hidden = !text;
      field?.focus();
    }

    function summary() {
      if (mode === "history") return;
      const picked = rows.filter(row => row.check.checked);
      const n = picked.length;
      all.checked = n > 0 && n === rows.length;
      all.indeterminate = n > 0 && n < rows.length;
      save.disabled = !n || busy || saved;
      save.textContent = editing ? "保存更正" : n ? `保存 ${n} 条观察` : "保存观察";
      if (editing) count.textContent = "仅更正当前个体的这条观察";
      else if (!n) count.textContent = rows.length ? "只保存勾选的个体，请逐个选择结果。" : "";
      else {
        const results = picked.map(row => row.status());
        const missing = results.filter(value => !value).length;
        count.textContent = `已选 ${n} 个 · ` + (missing ? `待选结果 ${missing} 个` :
          Object.entries(labels).map(([key, title]) => title + " " + results.filter(value => value === key).length).join(" · "));
      }
    }

    function render(nextMode, event) {
      mode = nextMode;
      editing = event;
      rows = [];
      dirty = false;
      batchId = null;
      message();
      const viewing = mode === "history";
      const past = selected ? history.filter(row => row.data.entry_id === selected.entry_id) : [];
      const unavailable = !project.id || project.deleted;
      entry.value = selected?.entry_id || "";
      entry.disabled = unavailable || !entries.length || Boolean(editing);
      dialog.querySelector("h2").textContent = editing ? "更正观察" : "批量观察";
      newMode.setAttribute("aria-pressed", String(mode === "new"));
      pastMode.setAttribute("aria-pressed", String(mode !== "new"));
      pastMode.textContent = "历史记录" + (past.length ? `（${past.length}）` : "");
      get("modes").hidden = Boolean(editing);
      get("time-label").hidden = viewing;
      time.step = editing ? "any" : "60";
      time.value = localTime(editing?.actual_at);
      time.disabled = unavailable || !selected;
      get("reason").hidden = !editing;
      reason.value = "";
      all.hidden = Boolean(editing);
      cancel.textContent = editing ? "返回历史记录" : "关闭";
      save.hidden = viewing;
      list.replaceChildren();
      list.scrollTop = 0;
      let empty = "";
      if (unavailable) empty = "请先打开一个未归档的课题。";
      else if (!entries.length) empty = "请先为课题关联一个可用的实验。";
      else if (!selected) empty = "请选择本次观察对应的实验。";
      else if (viewing && !past.length) empty = "这个实验还没有批量观察记录。";
      else if (!viewing && !individuals.length) empty = "请先在当前课题中建立个体档案。";
      get("head").hidden = viewing || Boolean(empty);
      if (empty) list.append(element("p", "obs-empty", empty));
      else if (viewing) {
        for (const record of past) {
          list.append(historyRow(people.get(record.individual_id), record, value => {
            render("correct", value);
            time.focus();
          }));
        }
      } else {
        const targets = editing ? [people.get(editing.individual_id)] : individuals;
        rows = targets.map((person, index) => editorRow(person, index, editing));
        for (const row of rows) list.append(row.row);
      }
      if (viewing) count.textContent = past.length ? `共 ${past.length} 条观察` : "";
      else summary();
    }

    function confirmDiscard(action) {
      if (busy || pending) return;
      if (!dirty) return action();
      pending = action;
      body.inert = true;
      get("footer").hidden = true;
      get("discard").hidden = false;
      get("keep").focus();
    }

    function finishDiscard(discard) {
      const action = pending;
      pending = null;
      body.inert = false;
      get("footer").hidden = false;
      get("discard").hidden = true;
      if (discard) action();
      else cancel.focus();
    }

    function close() {
      confirmDiscard(() => dialog.close());
    }
    function protectInput(event) {
      if (dialog.open && (dirty || busy)) {
        event.preventDefault();
        event.returnValue = "";
      }
    }
    get("keep").onclick = () => finishDiscard(false);
    get("drop").onclick = () => finishDiscard(true);
    dialog.oncancel = event => {
      event.preventDefault();
      if (pending) finishDiscard(false);
      else close();
    };
    dialog.onclose = () => {
      window.removeEventListener("beforeunload", protectInput);
      if (activeDialog === dialog) activeDialog = null;
      dialog.remove();
    };
    cancel.onclick = () => {
      if (editing && !saved) confirmDiscard(() => render("history"));
      else close();
    };
    newMode.onclick = () => {
      if (mode !== "new") confirmDiscard(() => render("new"));
    };
    pastMode.onclick = () => {
      if (mode !== "history") confirmDiscard(() => render("history"));
    };
    entry.onchange = () => {
      const next = entries.find(row => row.entry_id === entry.value);
      entry.value = selected?.entry_id || "";
      confirmDiscard(() => {
        selected = next;
        render(mode);
      });
    };
    all.onchange = () => {
      for (const row of rows) {
        row.check.checked = all.checked;
        row.sync();
      }
    };
    function onEdit(event) {
      if (event.target === entry || busy) return;
      dirty = true;
      message();
      if (event.type === "change") summary();
    }
    body.addEventListener("input", onEdit);
    body.addEventListener("change", onEdit);

    async function submit() {
      if (busy || saved || pending || mode === "history" || !selected) return;
      const date = new Date(time.value);
      if (!time.value || !Number.isFinite(date.getTime()) || date.getTime() > Date.now()) {
        return message("请填写实际观察时间，时间不能晚于现在。", time);
      }
      const picked = rows.filter(row => row.check.checked);
      if (!picked.length) return message("请至少勾选一个个体。", all);
      const items = [];
      for (const row of picked) {
        const item = row.read();
        if (!item.status) return message("请为每个已选个体选择观察结果。", row.firstOption);
        if (item.status === "abnormal" && !/[^\s\p{Cf}]/u.test(item.description)) {
          return message("请为异常个体填写说明。", row.description);
        }
        items.push(item);
      }
      const payload = {
        project_id: project.id, project_revision: project.revision, entry_id: selected.entry_id,
        entry_revision: selected.revision, actual_at: date.toISOString()
      };
      if (editing) {
        Object.assign(payload, {id: editing.id, revision: editing.revision, item: items[0]});
        if (reason.value.trim()) payload.reason = reason.value.trim();
      } else {
        // Retain the same token after an interrupted response, even if the user retries.
        batchId ??= Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, "0")).join("");
        Object.assign(payload, {batch_id: batchId, items});
      }
      busy = true;
      body.inert = save.disabled = cancel.disabled = true;
      save.textContent = "正在保存…";
      message();
      try {
        await window.ColorLensCloud.ready;
        const path = editing ? "/api/project-workbench/observation/correct" : "/api/project-workbench/observation/batch";
        const result = await window.ColorLensCloud.api(path, payload);
        const expectedBatch = editing ? editing.data.batch_id : batchId;
        const matches = (event, index) => {
          const item = items[index], data = event.data;
          return event.project_id === project.id && event.kind === "observation" && event.actual_at === payload.actual_at &&
            data?.source === "batch-observation" && data.batch_id === expectedBatch && data.project_revision === project.revision &&
            data.entry_id === selected.entry_id && data.entry_revision === selected.revision &&
            event.individual_id === item.individual_id && data.individual_revision === item.individual_revision &&
            data.status === item.status && data.description === item.description && data.note === item.note &&
            (editing ? event.id === editing.id && event.revision === editing.revision + 1 : event.revision === 1);
        };
        if (result?.project_id !== project.id || result.entry_id !== selected.entry_id || result.batch_id !== expectedBatch ||
            !Array.isArray(result.events) || result.events.length !== items.length || !result.events.every(matches)) {
          throw new Error();
        }
        saved = true;
        dirty = false;
        await onSaved?.();
        dialog.close();
      } catch (error) {
        if (saved) {
          save.hidden = true;
          cancel.textContent = "关闭";
          count.textContent = "";
          message("观察已保存，但列表未能刷新。关闭后请重新打开课题核对。");
        } else if (error?.status === 413) {
          message("这批记录过大，请减少一次提交的个体数或缩短备注。");
        } else if (error?.status && error.detail?.error) {
          message(error.detail.error);
        } else {
          message("未收到本机保存确认，请先刷新课题并核对历史记录。");
        }
      } finally {
        busy = false;
        cancel.disabled = false;
        if (!saved) {
          body.inert = false;
          summary();
        }
      }
    }
    save.onclick = submit;
    const previous = editId && history.find(item => item.id === editId && item.data.entry_id === selected?.entry_id);
    if(editId && !previous) throw new Error("原观察或关联实验不可用，请刷新课题。");
    if(previous) render("correct",previous);else render("new");
    if (entryId && !selected && entries.length) message("当前实验未关联到此课题或已移至回收站，请重新选择。");
    activeDialog = dialog;
    document.body.append(dialog);
    dialog.showModal();
    window.addEventListener("beforeunload", protectInput);
    if (!selected && !entry.disabled) entry.focus();
    else if (rows.length) rows[0].check.focus();
    else cancel.focus();
    return dialog;
  }

  window.ColorLensObservations = {open};
})();
