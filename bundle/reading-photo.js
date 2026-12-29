'use strict';
(() => {
  const core = ColorLensReadingPhotoCore;
  const digits = ColorLensReadingPhotoDigits;
  const $ = id => document.getElementById(id);
  const labels = {
    od: '主读数 OD', reference_od: '参考 OD', delta_ct: 'ΔCt', ct_target: '目标 Ct',
    ct_reference: '内参 Ct', ct: '长表 Ct', sample_id: '样本编号', group: '分组', gene: '基因', dilution: '稀释倍数'
  };
  const prefixes = {OD: 'instrument', ELISA: 'elisa', qPCR: 'qpcr'};
  let active = null;

  // Include the analysis owner, not just the visible notebook entry. Snapshot mutable values separately.
  function target() {
    if (state.busy || window.ColorLensLesson?.active || state.path !== 'instrument' ||
        document.documentElement.dataset.workspaceView !== 'analysis') return null;
    const book = window.ColorLensNotebook;
    const entry = book.getEntry();
    const link = book.analysisLink();
    if (entry ? entry.deleted || entry.data.status !== 'draft' || link.entry_id !== entry.id ||
      link.entry_revision !== entry.revision : link.entry_id) return null;
    const method = state.assayId === 'qpcr' ? 'qPCR' : window.ColorLensElisa.active() ? 'ELISA' : 'OD';
    const prefix = prefixes[method];
    const field = $(prefix + '-csv');
    const simulated = $(prefix + '-simulated').checked;
    const type = method === 'qPCR' ? $('qpcr-input-type').value : '';
    const standard = method === 'qPCR' && $('qpcr-method').value === 'standard';
    const controls = $(prefix + '-workspace').querySelectorAll('select,input:not([type=file]),textarea');
    const signature = JSON.stringify([window.COLORLENS?.user?.id, entry?.id, link.entry_id,
      $('shared-experiment-name')?.value, $('experiment-date')?.value,
      state.mode, $('assay-select').value, $('elisa-mode').value, $(prefix + '-filename').textContent,
      ...Array.from(controls, item => item === field ? null : [item.id, item.value, item.checked])]);
    return {entry, revision: entry?.revision, field, route: location.hash, method, assay: state.assayId, text: field.value,
      type, standard, simulated, signature};
  }

  // Importers invalidate the previous result synchronously. Keep the original nodes
  // (including chart listeners) and restore without re-entering a failed renderer.
  function checkpoint(owner, csv) {
    const prefix = prefixes[owner.method];
    const workspace = $(prefix + '-workspace');
    const name = $(prefix + '-filename'), simulated = $(prefix + '-simulated');
    const filename = state.instrumentFilename, result = state.instrumentResult;
    const locked = instrumentSimulatedLocked, label = name.textContent, wasLocked = simulated.disabled;
    const fields = new Set([owner.field, simulated, ...workspace.querySelectorAll('select,input:not([type=file]),textarea')]);
    const undo = [];
    for (const field of fields) {
      const {value, checked, disabled} = field;
      undo.push(() => {
        if (field.value !== value) field.value = value;
        if (field.checked !== checked) field.checked = checked;
        field.disabled = disabled;
      });
    }
    const od = owner.method === 'OD';
    const save = $(od ? 'od-save-result' : prefix + '-save');
    const actions = owner.method === 'ELISA' ? save.parentElement : save;
    const hidden = actions?.hidden;
    const content = [name, $(od ? 'od-status' : prefix + '-status'), $(prefix + '-result')];
    if (od) content.push($('instrument-source-badge'),
      ...workspace.querySelectorAll('.instrument-preview[open] > :is(p,.instrument-mapping,.table-scroll)'));
    for (const node of content) {
      const children = node.childNodes && [...node.childNodes], text = node.textContent;
      undo.push(() => {
        if (children) {
          if (children.length !== node.childNodes.length || children.some((child, i) => node.childNodes[i] !== child))
            node.replaceChildren(...children);
        } else node.textContent = text;
      });
    }
    return () => {
      if (!od && (name.textContent !== label || simulated.disabled !== wasLocked)) {
        // The existing loaders own private filename and simulation locks. Use
        // the validated schema even when the old table was blank or unfinished.
        const loader = owner.method === 'ELISA' ? window.ColorLensElisa : window.ColorLensQpcr;
        const placeholder = owner.method === 'ELISA' ? '也可粘贴带英文表头的 Excel 数据' : '也可直接粘贴带表头的 Excel 表格';
        const previous = label === placeholder ? 'pasted-' + prefix + '.csv' : label;
        try { loader.loadCsv(owner.method === 'ELISA' ? owner.text : csv, previous, wasLocked); }
        catch { /* A failing importer must never prevent restoration of the inputs. */ }
      }
      for (const restore of undo) restore();
      state.instrumentFilename = filename;
      instrumentSimulatedLocked = locked;
      state.instrumentResult = result;
      if (actions) actions.hidden = hidden;
      if (owner.method === 'qPCR') {
        const quick = $('qpcr-entrymode').value === 'quick';
        $('qpcr-quick').hidden = !quick;
        $('qpcr-batch').hidden = quick;
        $('qpcr-treated-label').hidden = !quick;
      }
    };
  }

  function writeInput(owner, csv, simulated) {
    const name = (simulated ? 'SIMULATED-' : '') + 'photo-' + owner.method + '.csv';
    if (owner.method === 'qPCR') {
      window.ColorLensQpcr.loadCsv(csv, name, simulated);
    } else if (owner.method === 'ELISA') {
      // The normal importer clears experiment parameters. Keep the operator's settings when filling a plate.
      const unit = $('elisa-unit').value;
      const reference = $('elisa-reference-wavelength').value;
      const subtract = $('elisa-subtract').checked;
      window.ColorLensElisa.loadCsv(csv, name, simulated);
      $('elisa-unit').value = unit;
      $('elisa-reference-wavelength').value = reference;
      $('elisa-subtract').checked = subtract;
    } else {
      // The attachment loader reselects the assay, resets its wavelength and labels the file as an attachment.
      // Follow the OD value importer instead, retaining the settings and its simulation lock.
      owner.field.value = csv;
      state.instrumentFilename = name;
      instrumentSimulatedLocked = simulated;
      $('instrument-simulated').checked = simulated;
      $('instrument-source-badge').textContent = simulated ? '模拟读数' : '照片数字 · 已核对';
      owner.field.dispatchEvent(new Event('input', {bubbles: true}));
      window.ColorLensMethods.renderPath();
      return name;
    }
  }

  const markup = `
    <header class="rp-head">
      <div><h2 id="reading-photo-title">照片数字录入</h2><p id="rp-owner"></p></div>
      <button type="button" id="rp-cancel">取消</button>
    </header>
    <div class="rp-body">
      <section class="rp-source" aria-label="照片与网格">
        <fieldset id="rp-setup">
          <legend>选择数字照片</legend>
          <div class="rp-tools">
            <input id="rp-file" type="file" accept="image/png,image/jpeg,image/webp" hidden>
            <button type="button" id="rp-pick">选择本地照片</button>
            <button type="button" id="rp-demo">模拟仪器表</button>
            <button type="button" id="rp-hand-demo">模拟手写表</button>
          </div>
          <p id="rp-source-name">PNG、JPEG 或 WebP，最大 20 MB。仅转录图上的数字，无法用颜色推算 OD。</p>
          <div class="rp-settings">
            <label>起始孔<input id="rp-start" value="A1" maxlength="3" autocomplete="off"></label>
            <label>行数<input id="rp-rows" type="number" min="1" max="8" value="2"></label>
            <label>列数<input id="rp-cols" type="number" min="1" max="12" value="4"></label>
            <label>字形<select id="rp-style"><option value="print">印刷数字</option><option value="hand">手写数字</option></select></label>
          </div>
          <div class="rp-target">
            <label>数据映射<select id="rp-map"><option value="template">沿用当前表格</option><option value="new">新建读数表</option></select></label>
            <label>写入列<select id="rp-column"></select></label>
            <label id="rp-offset-label">起始数据行<input id="rp-offset" type="number" min="1" max="2048" value="1"></label>
          </div>
          <p id="rp-map-hint"></p>
          <div class="rp-tools">
            <button type="button" id="rp-rotate" disabled>旋转 90°</button>
            <button type="button" id="rp-reset" disabled>恢复全图</button>
            <button type="button" class="rp-primary" id="rp-scan" disabled>识别网格</button>
          </div>
        </fieldset>
        <div class="rp-stage" id="rp-stage" hidden>
          <canvas id="rp-image" tabindex="0" aria-label="照片网格，按 1 至 4 选角，方向键移动"></canvas>
        </div>
        <div id="rp-image-tools" hidden>
          <label class="rp-check"><input id="rp-plain" type="checkbox">只看原图</label>
          <p id="rp-help">拖动四角校正透视，或从图内拖出矩形。按 1–4 选角，方向键微调，按住 Shift 加速。请避开表头、行号与单位。</p>
        </div>
      </section>
      <section class="rp-review" aria-label="逐格对照">
        <div class="rp-subhead">
          <h3>逐格核对</h3>
          <button type="button" id="rp-back" hidden>重新框选</button>
        </div>
        <p id="rp-intro">框选数字区域后点击“识别网格”。这里会显示每格原图、候选值与目标行。单个数字可用 1 行 1 列裁切。</p>
        <p id="rp-rule">反光、连笔、负号和小数点容易误读。请核对每一格，特别留意手写 29 可能被识别为 25。</p>
        <div id="rp-list"></div>
      </section>
    </div>
    <footer class="rp-foot">
      <p id="rp-status" role="status" aria-live="polite"></p>
      <div class="rp-commit">
        <label class="rp-check" id="rp-keep-label"><input type="checkbox" id="rp-keep">保留原图与逐格记录</label>
        <label class="rp-check"><input type="checkbox" id="rp-simulated" checked>模拟数据</label>
        <label class="rp-check"><input type="checkbox" id="rp-confirm" disabled><span id="rp-confirm-label">已核对原图、孔位、样本与读数，确认填入当前表格</span></label>
        <button type="button" class="rp-primary" id="rp-apply" disabled>确认填入</button>
      </div>
    </footer>`;

  function open() {
    if (active?.open || !window.ColorLensElisa || !window.ColorLensQpcr || !window.ColorLensNotebook) return false;
    let owner = target();
    if (!owner) {
      toast('请在可编辑的仪器分析页操作，并等待当前任务结束。', true);
      return false;
    }
    const dialog = document.createElement('dialog');
    dialog.id = 'reading-photo-dialog';
    dialog.setAttribute('aria-labelledby', 'reading-photo-title');
    dialog.innerHTML = markup;
    const el = id => dialog.querySelector('#rp-' + id);
    const canvas = el('image');
    const next = core.requests();
    const listeners = new AbortController();
    const simulated = el('simulated');
    const confirm = el('confirm');
    let original = null, rotation = 0, saving = false, retained = null;
    const keepLabel = el('keep-label');
    if (keepLabel) keepLabel.hidden = !owner.entry;
    let writing = false, stale = false, source = null, demo = false, points = [], corner = 0, pointer = null;
    let review = null, focusIndex = -1, dirty = false, loading = false;

    function status(message, error = false) {
      el('status').textContent = message;
      el('status').dataset.error = String(error);
    }
    function close() {
      next();
      listeners.abort();
      if (active === dialog) active = null;
      if (dialog.open) dialog.close();
      dialog.remove();
      source = review = original = retained = null;
    }
    function expire(message) {
      next();
      stale = true;
      el('setup').disabled = el('back').disabled = el('apply').disabled = confirm.disabled = true;
      confirm.checked = false;
      status(message, true);
      return false;
    }
    function current() {
      if (!dialog.open || active !== dialog || stale) return false;
      const now = target();
      if (core.sameTarget(owner, now) && owner.revision === now.revision) return true;
      return expire(retained
        ? '原图与核对记录已保存在原实验。实验或输入已变化，重试已失效，未填表。请关闭后回到原实验核对。'
        : '实验、方法或原输入已变化。本次识别已失效，原输入已保留。请取消后重新打开。');
    }
    function error(e) {
      status(e.message || '照片读取失败，请更换图片。', true);
    }
    function enableSetup() {
      el('setup').disabled = Boolean(review) || stale;
      el('scan').disabled = el('rotate').disabled = el('reset').disabled = loading || !source;
    }

    function mapSettings() {
      const use = el('map').value === 'template';
      const keys = core.columns(owner);
      const select = el('column');
      select.replaceChildren();
      for (const key of use ? [...keys, 'sample_id'] : [keys[0]]) {
        select.add(new Option(labels[key] + ' · ' + key, key));
      }
      let hasWell = false;
      if (use) {
        try { hasWell = window.ColorLensCsv.parse(owner.text, []).some(row => row.well?.trim()); }
        catch { /* The scan action reports the parser's exact error. */ }
      }
      el('offset-label').hidden = !use || hasWell;
      el('map-hint').textContent = use
        ? (hasWell ? '按 well 孔位匹配。' : '从指定数据行顺排，表头不计入行数。') + '只改所选列，跳过保留原值。'
        : '按孔位生成可编辑样本编号，跳过的格子不建行。' + (owner.method === 'ELISA'
          ? '新行均为 sample，默认稀释 1 倍。标准品请使用模板。'
          : owner.method === 'qPCR' ? '请逐行确认分组和基因设置。' : '新行均为 sample。其他角色请使用模板。');
      simulated.disabled = demo || (use && owner.simulated);
      if (simulated.disabled) simulated.checked = true;
      confirm.checked = false;
    }

    function settings() {
      return core.grid(el('start').value, Number(el('rows').value), Number(el('cols').value));
    }
    function draw() {
      if (!source) return;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(source, 0, 0);
      if (el('plain').checked) return;
      const unit = Math.max(canvas.width / 520, canvas.height / 340);
      ctx.lineWidth = 1.5 * unit;
      ctx.strokeStyle = '#00888a';
      function line(a, b) {
        ctx.beginPath(); ctx.moveTo(...a); ctx.lineTo(...b); ctx.stroke();
      }
      try {
        const project = digits.projection(points);
        const {rows, cols} = settings();
        for (let i = 0; i <= rows; i++) line(project(0, i / rows), project(1, i / rows));
        for (let i = 0; i <= cols; i++) line(project(i / cols, 0), project(i / cols, 1));
        if (focusIndex >= 0) {
          const x = focusIndex % cols, y = Math.floor(focusIndex / cols);
          ctx.strokeStyle = '#da5700'; ctx.lineWidth = 4 * unit;
          ctx.beginPath();
          ctx.moveTo(...project(x / cols, y / rows));
          ctx.lineTo(...project((x + 1) / cols, y / rows));
          ctx.lineTo(...project((x + 1) / cols, (y + 1) / rows));
          ctx.lineTo(...project(x / cols, (y + 1) / rows));
          ctx.closePath(); ctx.stroke();
        }
      } catch { /* Keep handles reachable even while a selection is invalid. */ }
      if (review) return;
      points.forEach((point, i) => {
        ctx.beginPath(); ctx.arc(point.x, point.y, unit * 8, 0, Math.PI * 2);
        ctx.fillStyle = i === corner ? '#ffc066' : '#fff';
        ctx.fill(); ctx.stroke();
      });
    }
    function reset() {
      const {width: x, height: y} = source;
      canvas.width = x; canvas.height = y;
      points = [{x: 0, y: 0}, {x, y: 0}, {x, y}, {x: 0, y}];
      corner = 0; pointer = null;
      el('plain').checked = false;
      draw();
    }

    async function load(file, sample) {
      if (review || !current()) return;
      const latest = next();
      loading = true;
      source = null;
      el('stage').hidden = el('image-tools').hidden = true;
      el('source-name').textContent = '';
      enableSetup();
      status('正在本机解码图片…');
      try {
        if (sample) {
          const png = digits.demo(sample === 'hand').split(',')[1];
          file = new Blob([Uint8Array.from(atob(png), ch => ch.charCodeAt(0))], {type: 'image/png'});
        }
        if (!file.size || file.size > 20 * 1024 * 1024 || !/^image\/(png|jpeg|webp)$/.test(file.type)) {
          throw new Error('请使用 20 MB 以内的 PNG、JPEG 或 WebP 图片。');
        }
        const bitmap = await createImageBitmap(file);
        try {
          if (!latest() || !current()) return;
          if (bitmap.width * bitmap.height > 40000000) throw new Error('照片超过 4000 万像素，请先裁出读数区域。');
          const scale = Math.min(1, 2400 / Math.max(bitmap.width, bitmap.height));
          const work = digits.canvas(Math.max(1, Math.round(bitmap.width * scale)), Math.max(1, Math.round(bitmap.height * scale)));
          const ctx = work.getContext('2d', {willReadFrequently: true});
          ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, work.width, work.height);
          ctx.drawImage(bitmap, 0, 0, work.width, work.height);
          source = work; original = file; rotation = 0;
        } finally { bitmap.close(); }
        demo = Boolean(sample);
        if (demo) {
          el('rows').value = '2'; el('cols').value = '4'; el('start').value = 'A1';
          el('style').value = sample;
        }
        simulated.disabled = demo || (el('map').value === 'template' && owner.simulated);
        simulated.checked = true;
        el('source-name').textContent = demo ? '模拟图片 · 2 行 4 列，需逐格对照' : file.name;
        el('stage').hidden = el('image-tools').hidden = false;
        reset();
        status('请检查选区、行列和写入列。识别只在本机运行。');
      } catch (e) {
        if (latest() && current()) error(e);
      } finally {
        if (latest()) { loading = false; enableSetup(); }
      }
    }

    function summary() {
      if (!review || stale) return;
      if (retained) {
        el('apply').disabled = !confirm.checked;
        status('原图与核对记录已保存。仅重试填表，不重复保存原图，也不会自动归档。');
        return;
      }
      let pending = 0, skipped = 0, corrected = 0, changed = 0;
      for (const item of review.entries) {
        if (item.skip) { skipped++; continue; }
        if (core.issue(item, review.options)) pending++;
        if (item.value !== item.v) corrected++;
        if (item.original && item.original !== item.value.trim()) changed++;
      }
      const total = review.entries.length - skipped;
      confirm.disabled = pending > 0 || !total;
      if (confirm.disabled) confirm.checked = false;
      el('apply').disabled = confirm.disabled || !confirm.checked;
      const replacement = review.options.useTemplate ? ' · 替换已有值 ' + changed + ' 格' :
        owner.text.trim() ? ' · 将替换原表' : '';
      status('拟填入 ' + total + ' 格 · 待核 ' + pending + ' · 更正 ' + corrected + ' · 跳过 ' + skipped +
        replacement + (total ? '' : ' · 至少保留一格'), pending > 0 || !total);
    }
    function add(parent, tag, text, className) {
      const node = document.createElement(tag);
      if (text !== undefined) node.textContent = text;
      if (className) node.className = className;
      parent.append(node);
      return node;
    }
    function renderEntry(item, i) {
      const {options} = review;
      const row = add(el('list'), 'article', undefined, 'rp-cell');
      row.dataset.index = String(i);
      const crop = add(row, 'div', undefined, 'rp-tile');
      const img = add(crop, 'img');
      img.src = item.tile;
      img.alt = item.raw + ' 原图切片';
      add(crop, 'small', '候选 ' + (item.v || '空') + (item.flag ? ' · ' + item.flag : ''));
      const body = add(row, 'div', undefined, 'rp-detail');
      const location = options.useTemplate ? item.fields ? ' → 第 ' + (item.index + 1) + ' 行' : ' · 无对应行' : '';
      add(body, 'strong', item.well + location);
      if (options.useTemplate && item.fields) {
        const f = item.fields;
        const context = [f.sample_id, f.role, f.group, f.gene, f.target, f.plate_id,
          f.standard_concentration && '标准 ' + f.standard_concentration,
          f.dilution && '稀释 ' + f.dilution, '原值 ' + (item.original || '空')];
        add(body, 'small', context.filter(Boolean).join(' · '));
      }
      const inputs = add(body, 'div', undefined, 'rp-edit');
      const editable = [];
      function field(key, reading = false) {
        const label = add(inputs, 'label', labels[key]);
        const input = add(label, 'input');
        input.setAttribute('aria-label', item.well + ' ' + labels[key]);
        input.dataset.column = key;
        input.maxLength = 80;
        input.autocomplete = 'off';
        input.spellcheck = false;
        input.value = reading ? item.value : item.fields[key] || '';
        if (reading || key === 'dilution' || key === 'ct_reference') input.inputMode = 'decimal';
        input.oninput = () => {
          if (reading) item.value = input.value;
          else item.fields[key] = input.value;
          item.reviewed = checked.checked = false;
          change();
        };
        editable.push(input);
      }
      if (item.fields) {
        field(options.column, true);
        if (!options.useTemplate) {
          field('sample_id');
          if (owner.method === 'ELISA') field('dilution');
          if (owner.method === 'qPCR') {
            field('group');
            if (owner.type === 'multi_ct') field('gene');
            if (owner.type === 'ct' && !owner.standard) field('ct_reference');
          }
        }
      }
      const checks = add(body, 'div', undefined, 'rp-checks');
      function checkbox(label) {
        const wrap = add(checks, 'label', undefined, 'rp-check');
        const input = add(wrap, 'input');
        input.type = 'checkbox';
        input.setAttribute('aria-label', item.well + ' ' + label);
        wrap.append(label);
        return input;
      }
      const checked = checkbox('已核对'), skipped = checkbox('跳过');
      const note = add(checks, 'span');
      checked.oninput = () => { item.reviewed = checked.checked; change(); };
      skipped.oninput = () => {
        item.skip = skipped.checked;
        item.reviewed = checked.checked = false;
        change();
      };
      function update() {
        const reason = core.issue(item, options);
        row.dataset.skipped = String(item.skip);
        row.dataset.issue = String(Boolean(reason));
        for (const field of editable) field.disabled = item.skip;
        checked.disabled = item.skip || !item.fields;
        note.textContent = item.skip ? (options.useTemplate ? '保留原表' : '不建行') : reason ||
          (item.value !== item.v ? '已更正' : '');
      }
      function change() {
        dirty = true;
        confirm.checked = false;
        el('back').textContent = '重新框选';
        update(); summary();
      }
      update();
    }

    function scan() {
      if (!source || loading || review || !current()) return;
      try {
        const {first, rows, cols} = settings();
        const hand = el('style').value === 'hand';
        const column = el('column').value;
        const options = {
          method: owner.method, type: owner.type, standard: owner.standard, text: owner.text,
          column, hand, useTemplate: el('map').value === 'template',
          offset: el('offset-label').hidden ? 1 : Number(el('offset').value),
          gene: $('qpcr-target-gene')?.value.trim()
        };
        const scanned = digits.scan(source, points, rows, cols, first, hand);
        review = core.plan(scanned, options, window.ColorLensCsv.parse);
        enableSetup();
        el('back').hidden = false;
        el('intro').textContent = (options.useTemplate ? review.byWell ? '按孔位匹配' : '按数据行顺排' : '新建读数表') +
          ' · ' + labels[column] + '。有疑点或改过的值请逐格勾选，漏读可补录或跳过。';
        el('list').replaceChildren();
        review.entries.forEach(renderEntry);
        el('list').scrollTop = 0;
        el('plain').checked = false;
        const replace = !options.useTemplate && owner.text.trim() ? '，替换当前整表' : '';
        const quick = owner.method === 'qPCR' && ($('qpcr-quick-controls').value.trim() || $('qpcr-quick-samples').value.trim())
          ? '，切换到批量并清空快捷读数' : '';
        el('confirm-label').textContent = '已核对原图、样本和读数，同意填入 ' + column + replace + quick;
        focusIndex = 0;
        summary(); draw();
      } catch (e) { error(e); }
    }
    function back() {
      if (retained || saving || !current()) return;
      if (dirty && el('back').textContent !== '放弃更正并重选') {
        el('back').textContent = '放弃更正并重选';
        status('重新框选会清除本轮更正，原始仪器表不会改变。再次点击可继续。', true);
        return;
      }
      review = null; dirty = false; focusIndex = -1;
      el('intro').textContent = '请重新选择区域与写入列，然后点击“识别网格”。';
      el('list').replaceChildren();
      el('back').hidden = true;
      el('back').textContent = '重新框选';
      el('confirm-label').textContent = '已核对原图、孔位、样本与读数，确认填入当前表格';
      confirm.checked = false;
      confirm.disabled = el('apply').disabled = true;
      status('尚未写入仪器表格。');
      enableSetup(); draw();
    }
    function acceptRetention(fileId, csv, lock, meta) {
      if (!dialog.open || active !== dialog) return false;
      const now = target();
      const file = now?.entry?.attachments?.find(item => item.id === fileId);
      // retainReading advances the notebook pointer by one revision. Never
      // rebase a changed form, another experiment, or an older attachment.
      if (stale || !fileId || !file || !file.sha256 || file.entry_id !== owner.entry.id ||
          owner.entry.attachments.some(item => item.id === fileId) ||
          now.revision !== owner.revision + 1 || !core.sameTarget({...owner, entry: now.entry}, now)) {
        return expire('原图保存后，实验版本、附件或输入已变化。未填表，请关闭后回到原实验核对。');
      }
      owner = now;
      retained = {fileId, sha256: file.sha256, csv, lock, meta};
      return true;
    }
    async function verifyRetry() {
      status('正在核对实验版本、原图和逐格记录…');
      const file = {id: retained.fileId, sha256: retained.sha256};
      const matches = await window.ColorLensCloud.verifyReading(owner.entry.id, file, retained.meta, retained.csv);
      if (!current()) return false;
      if (!matches) return expire('原图或逐格记录与本次核对不一致，未填表。请关闭后回到原实验核对。');
      // Read the revision last so an edit during the file integrity check also invalidates the retry.
      const latest = await window.ColorLensCloud.api('/api/notebook/entry/' + owner.entry.id);
      if (!current()) return false;
      if (latest.id !== owner.entry.id || latest.revision !== owner.revision || latest.deleted ||
          latest.data.status !== 'draft' || !latest.attachments.some(item => item.id === file.id &&
            item.entry_id === latest.id && item.sha256 === file.sha256)) {
        return expire('原图与核对记录已保存。实验版本或附件已变化，重试已失效，未填表。请关闭后回到原实验核对。');
      }
      return true;
    }
    function fillFailed(e) {
      confirm.checked = false;
      el('apply').disabled = true;
      if (retained) {
        // Only the exact confirmed table may reuse the saved review.
        el('back').disabled = el('keep').disabled = simulated.disabled = true;
        for (const field of el('list').querySelectorAll('input')) field.disabled = true;
        el('cancel').textContent = '关闭并保留原图';
        el('apply').textContent = '仅重试填表';
        el('confirm-label').textContent = '确认按已保存的核对记录重试填表';
        status('原图与核对记录已保存，填表未完成，原输入已保留。重新勾选后可仅重试填表。' + e.message, true);
      } else {
        status('填表未完成，原输入已保留。请重新确认后重试。' + e.message, true);
      }
    }
    async function apply() {
      if (saving || writing) return;
      if (!review || confirm.disabled || !confirm.checked || !current()) return;
      try {
        const {csv, count} = core.compose(review, confirm.checked);
        window.ColorLensCsv.parse(csv, review.header);
        const lock = demo || simulated.checked || (review.options.useTemplate && owner.simulated);
        if (!current()) return;
        const keep = Boolean(owner.entry && el('keep')?.checked);
        if (retained) {
          if (!keep || csv !== retained.csv || lock !== retained.lock) {
            return expire('核对内容与已保存记录不一致，未填表。请关闭后回到原实验核对。');
          }
          saving = dialog.inert = true;
          try {
            if (!await verifyRetry() || !current()) return;
          } catch (e) {
            if (!current()) return;
            if (e.status === 404 || e.status === 409)
              return expire('实验或原图核对记录已变化，重试已失效，未填表。请关闭后回到原实验核对。');
            fillFailed(e);
            return;
          } finally { saving = dialog.inert = false; }
        } else if (keep) {
          let nextRow = 0;
          const meta = {
            method: owner.method, column: review.options.column, assay: owner.assay,
            simulated: lock, hand: review.options.hand, width: source.width, height: source.height,
            points, rotation, rows: Number(el('rows').value), cols: Number(el('cols').value),
            items: review.entries.map(item => ({
              well: item.well, flag: item.flag, candidate: item.v, value: item.value.trim(),
              reviewed: item.reviewed, skip: item.skip, previous: item.original,
              row: item.skip ? null : review.options.useTemplate ? item.index + 1 : ++nextRow,
              sample: review.options.column === 'sample_id' && !item.skip ? item.value.trim() : item.fields?.sample_id
            }))
          };
          saving = dialog.inert = true;
          status('正在保存原图和逐格核对记录…');
          try {
            const fileId = await window.ColorLensNotebook.retainReading(owner.entry, original, meta, csv, current);
            if (!acceptRetention(fileId, csv, lock, meta)) return;
          } finally { saving = dialog.inert = false; }
        }
        let restore;
        writing = true;
        try {
          if (retained && !window.ColorLensReadingHistory?.record) throw Error('无法关联已保存的核对记录。');
          restore = checkpoint(owner, csv);
          const filename = writeInput(owner, csv, lock);
          if (retained && (owner.field.value !== csv || $(prefixes[owner.method] + '-simulated').checked !== lock))
            throw Error('无法确认表格与核对记录一致。');
          window.ColorLensReadingHistory?.record(owner, csv, lock, retained?.fileId);
          // An observed filename change permanently resets the preview's original-column mapping.
          if (filename) $('instrument-filename').textContent = filename + ' · 照片数字已核对';
        } catch (e) {
          restore?.();
          fillFailed(e);
          return;
        } finally { writing = false; }
        close();
        owner.field.focus();
        toast((keep ? '原图与核对记录已保存。' : '') + '已填入 ' + count + ' 格' + (lock ? '模拟' : '') + '数字，当前仍是未归档草稿。请核对其余输入与参数，再继续整理并保存。');
      } catch (e) { error(e); }
    }

    const clamp = (v, max) => Math.min(max, Math.max(0, v));
    function position(event) {
      const rect = canvas.getBoundingClientRect();
      return {x: clamp((event.clientX - rect.left) / rect.width * canvas.width, canvas.width),
        y: clamp((event.clientY - rect.top) / rect.height * canvas.height, canvas.height)};
    }
    canvas.onpointerdown = event => {
      if (!source || review || stale || pointer || event.button !== 0 || el('plain').checked) return;
      const p = position(event);
      const distances = points.map(pt => Math.hypot(pt.x - p.x, pt.y - p.y));
      const nearest = Math.min(...distances);
      corner = distances.indexOf(nearest);
      pointer = {id: event.pointerId, p, crop: nearest > canvas.width / canvas.clientWidth * 20};
      canvas.setPointerCapture(event.pointerId);
    };
    canvas.onpointermove = event => {
      if (pointer?.id !== event.pointerId || review || stale) return;
      const {x, y} = position(event);
      if (pointer.crop) {
        const left = Math.min(x, pointer.p.x), top = Math.min(y, pointer.p.y);
        const right = Math.max(x, pointer.p.x), bottom = Math.max(y, pointer.p.y);
        points = [{x: left, y: top}, {x: right, y: top}, {x: right, y: bottom}, {x: left, y: bottom}];
      } else points[corner] = {x, y};
      draw();
    };
    canvas.onlostpointercapture = () => { pointer = null; };
    canvas.onkeydown = event => {
      if (!source || review || stale || el('plain').checked) return;
      if (/^[1-4]$/.test(event.key)) { corner = Number(event.key) - 1; draw(); return; }
      const step = {ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1]}[event.key];
      if (!step) return;
      event.preventDefault();
      const point = points[corner], distance = event.shiftKey ? 10 : 1;
      point.x = clamp(point.x + step[0] * distance, canvas.width);
      point.y = clamp(point.y + step[1] * distance, canvas.height);
      draw();
    };
    el('rotate').onclick = () => {
      const rotated = digits.canvas(source.height, source.width);
      const ctx = rotated.getContext('2d', {willReadFrequently: true});
      ctx.translate(rotated.width, 0); ctx.rotate(Math.PI / 2); ctx.drawImage(source, 0, 0);
      source = rotated; rotation = (rotation + 1) % 4;
      reset();
    };
    el('reset').onclick = reset;
    el('plain').oninput = draw;
    const followCell = event => {
      const cell = event.target.closest('[data-index]');
      if (!cell || stale) return;
      focusIndex = Number(cell.dataset.index);
      draw();
    };
    el('list').onclick = followCell;
    el('list').addEventListener?.('focusin', followCell, {signal: listeners.signal});
    el('owner').textContent = (owner.entry ? owner.entry.data.title + ' · ' + owner.entry.id.slice(0, 8) : '独立分析') +
      ' / ' + owner.method + ' / ' + $('assay-select').selectedOptions[0].textContent;
    el('map').options[0].disabled = !owner.text.trim();
    el('map').value = owner.text.trim() ? 'template' : 'new';
    el('map').onchange = mapSettings;
    for (const id of ['start', 'rows', 'cols']) el(id).oninput = draw;
    el('pick').onclick = () => el('file').click();
    el('file').onchange = event => {
      const file = event.target.files[0];
      event.target.value = '';
      if (file) void load(file);
    };
    el('demo').onclick = () => load(null, 'print');
    el('hand-demo').onclick = () => load(null, 'hand');
    el('scan').onclick = scan;
    el('back').onclick = back;
    el('cancel').onclick = () => { if (!saving) close(); };
    if (el('keep')) el('keep').oninput = () => { confirm.checked = false; summary(); };
    dialog.oncancel = event => { event.preventDefault(); if (!saving) close(); };
    dialog.onclose = () => { if (active === dialog) close(); };
    el('apply').onclick = apply;
    simulated.oninput = () => { confirm.checked = false; summary(); };
    confirm.oninput = summary;
    mapSettings();
    status(owner.entry ? '勾选保留后，填表时会把原图和核对记录保存到当前实验。计算和归档仍需另行确认。' : '独立分析只填表，原图请另存。如需保留核对记录，请从实验打开。');
    document.body.append(dialog);
    dialog.showModal();
    active = dialog;
    const {signal} = listeners;
    window.addEventListener('hashchange', current, {signal});
    window.addEventListener('pagehide', close, {signal});
    for (const event of ['input', 'change']) document.addEventListener(event, e => {
      if (!writing && !dialog.contains(e.target)) current();
    }, {signal});
    return true;
  }

  function mount() {
    for (const [method, anchor] of [['OD', 'instrument-import'], ['ELISA', 'elisa-import'], ['qPCR', 'qpcr-demo']]) {
      const id = 'reading-photo-' + prefixes[method];
      if ($(id) || !$(anchor)) continue;
      const button = document.createElement('button');
      button.id = id;
      button.type = 'button';
      button.className = 'button secondary reading-photo-open';
      button.textContent = '照片数字录入';
      button.setAttribute('aria-haspopup', 'dialog');
      button.onclick = open;
      if (method === 'qPCR') $(anchor).before(button);
      else $(anchor).after(button);
    }
  }
  window.ColorLensReadingPhoto = Object.freeze({open});
  if (document.readyState === 'complete') mount();
  else document.addEventListener('DOMContentLoaded', mount, {once: true});
})();
