'use strict';
// The review plan owns copies of the rows. No DOM writes or instrument calculations here.
const ColorLensReadingPhotoCore = (() => {
  const failUnless = (ok, message) => { if (!ok) throw new Error(message); };
  const wellName = n => 'ABCDEFGH'[Math.floor(n / 12)] + String(n % 12 + 1);
  function wellIndex(raw) {
    const match = /^([A-H])0?([1-9]|1[0-2])$/.exec(String(raw).trim().toUpperCase());
    failUnless(match, '孔位应在 A1 至 H12 之间。');
    return (match[1].charCodeAt(0) - 65) * 12 + Number(match[2]) - 1;
  }
  function grid(start, rows, cols) {
    const first = wellIndex(start);
    failUnless(Number.isInteger(rows) && rows >= 1 && rows <= 8 &&
      Number.isInteger(cols) && cols >= 1 && cols <= 12, '行数应为 1–8，列数应为 1–12。');
    failUnless(rows + Math.floor(first / 12) <= 8 && cols + first % 12 <= 12,
      '所选范围越过 H12，请调整起始孔或行列数。');
    return {first, rows, cols};
  }

  function columns({method, type, standard}) {
    if (method === 'OD' || method === 'ELISA') return ['od', 'reference_od'];
    failUnless(method === 'qPCR', '请先选择仪器分析方法。');
    if (type === 'dct' && !standard) return ['delta_ct'];
    if (type === 'multi_ct' && !standard) return ['ct'];
    failUnless(type === 'ct', '请检查 qPCR 输入类型。');
    return standard ? ['ct_target'] : ['ct_target', 'ct_reference'];
  }

  function newHeader(options) {
    const {method, type} = options;
    if (method === 'qPCR') {
      return ['sample_id', 'group', ...(type === 'multi_ct' ? ['gene'] : []), ...columns(options), 'well'];
    }
    return ['sample_id', 'role', 'well', 'od', 'reference_od', 'standard_concentration',
      ...(method === 'ELISA' ? ['dilution'] : [])];
  }

  // Delegate CSV quoting, duplicate headers, BOM and TSV handling to the installed desktop parser.
  function template(text, options, parse) {
    const {method, column} = options;
    const required = method === 'qPCR' ? ['sample_id', 'group'] : ['sample_id', 'role'];
    if (method === 'ELISA') required.push('standard_concentration', 'dilution');
    if (options.type === 'multi_ct') required.push('gene');
    const rows = parse(text, required);
    const header = Object.keys(rows[0]);
    failUnless(!header.includes('') && header.every(key => !/[\r\n\t]/.test(key)), '请检查模板表头。');
    failUnless(method === 'OD' || rows.length <= 512, '本方法的模板最多 512 行。');
    if (method === 'qPCR') {
      const allowed = columns(options);
      const conflicts = ['delta_ct', 'ct_target', 'ct_reference', 'ct', 'gene'].filter(key =>
        header.includes(key) && !allowed.includes(key) && !(key === 'gene' && options.type === 'multi_ct'));
      failUnless(!conflicts.length, '当前模板与所选 qPCR 类型不符，请先切换输入类型或更换模板。');
      for (const key of allowed) failUnless(key === column || header.includes(key), '模板缺少 ' + key + ' 列。');
    } else {
      failUnless(column === 'od' || header.includes('od'), '请先提供主读数 od 列。');
    }
    if (!header.includes(column)) header.push(column);
    const wells = new Map();
    if (rows.some(row => row.well?.trim())) {
      rows.forEach((row, i) => {
        if (!row.well?.trim()) return; // Partially filled well columns never fall back to row order.
        const n = wellIndex(row.well);
        failUnless(!wells.has(n), '模板孔位重复（' + wellName(n) + '），请分板核对。');
        wells.set(n, i);
      });
    }
    return {rows, header, wells};
  }

  function plan(scanned, options, parse) {
    const {method, type, column, useTemplate, offset = 1} = options;
    const targets = columns(options);
    failUnless(targets.includes(column) || (useTemplate && column === 'sample_id'), '请选择与当前方法一致的写入列。');
    failUnless(scanned.length > 0 && scanned.length <= 96, '请先识别有效网格。');
    failUnless(Number.isInteger(offset) && offset >= 1 && offset <= 2048, '请检查模板起始行。');
    const {rows, header, wells} = useTemplate ? template(options.text, options, parse) :
      {rows: [], header: newHeader(options), wells: new Map()};
    failUnless(useTemplate || column === targets[0], '参考列和样本编号需使用现有模板。');
    const seen = new Set();
    const entries = scanned.map(({n, raw, tile, v, flag}, i) => {
      failUnless(Number.isInteger(n) && n >= 0 && n < 96 && !seen.has(n), '候选孔位重复或超出范围。');
      seen.add(n);
      const well = wellName(n);
      const index = useTemplate ? (wells.size ? wells.get(n) : offset - 1 + i) : i;
      const fields = useTemplate ? rows[index] : method === 'qPCR'
        ? {sample_id: well, well, group: '未分组', ...(type === 'multi_ct' ? {gene: options.gene || ''} : {})}
        : {sample_id: well, well, role: 'sample', ...(method === 'ELISA' ? {dilution: '1'} : {})};
      return {
        raw, tile, n, well, index, fields, original: fields?.[column] ?? '', v,
        flag: flag || (!v ? '空格' : options.hand ? '手写数字' : ''),
        value: v, skip: false, reviewed: false
      };
    });
    return {entries, header, rows, options, byWell: Boolean(wells.size)};
  }

  const decimal = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/;
  function valueIssue(raw, key) {
    const text = String(raw ?? '').trim();
    if (!text) return '空值，请补录或跳过';
    if (key === 'sample_id') return /^\d{1,80}$/.test(text) ? '' : '编号仅限数字，保留前导零';
    const number = Number(text);
    if (!decimal.test(text) || !Number.isFinite(number)) return '请填写十进制数';
    if (key === 'delta_ct') return Math.abs(number) <= 100 ? '' : 'ΔCt 应在 −100 到 100 之间';
    if (key.startsWith('ct')) return number > 0 && number <= 100 ? '' : 'Ct 应大于 0 且不超过 100';
    return Math.abs(number) <= 1000000 ? '' : '读数超出范围';
  }
  function issue(entry, {column, method, type, standard, useTemplate}) {
    if (entry.skip) return '';
    const {fields, value} = entry;
    if (!fields) return '未匹配模板，请跳过';
    const invalid = valueIssue(value, column);
    if (invalid) return invalid;
    if (column !== 'sample_id' && !fields.sample_id?.trim()) return '缺少样本编号';
    if (!useTemplate && method === 'ELISA') {
      const dilution = fields.dilution.trim();
      if (!decimal.test(dilution) || Number(dilution) < 1 || Number(dilution) > 1e9) return '请核对稀释倍数';
    }
    if (method === 'qPCR') {
      if (!fields.group?.trim()) return '请填写分组';
      if (type === 'multi_ct' && !fields.gene?.trim()) return '请填写基因';
      if (!useTemplate && type === 'ct' && !standard && valueIssue(fields.ct_reference, 'ct_reference')) {
        return '请补录有效的内参 Ct';
      }
    }
    if ((entry.flag || value !== entry.v) && !entry.reviewed) return '请对照原图勾选核对';
    return '';
  }

  function csvRow(values) {
    return values.map(value => /[",\r\n]/.test(value) ? '"' + value.replaceAll('"', '""') + '"' : value).join(',');
  }
  function compose(review, confirmed) {
    failUnless(confirmed, '请先人工确认。');
    const {entries, rows, header, options} = review;
    const result = rows.map(row => ({...row}));
    let count = 0;
    for (const entry of entries) {
      if (entry.skip) continue;
      const reason = issue(entry, options);
      failUnless(!reason, entry.well + ' · ' + reason);
      const record = {...entry.fields, [options.column]: entry.value.trim()};
      if (options.useTemplate) result[entry.index] = record;
      else result.push(record);
      count++;
    }
    failUnless(count, '请至少保留一格有效数字。');
    const csv = [csvRow(header), ...result.map(row => csvRow(header.map(key => row[key] ?? '')))].join('\n');
    failUnless(new TextEncoder().encode(csv).length <= (options.method === 'OD' ? 2000000 : 200000),
      '结果表格过大，请缩小模板。');
    return {csv, count};
  }

  // A late file decode or delayed scan may never operate on a newer session.
  function requests() {
    let serial = 0;
    return () => {
      const ticket = ++serial;
      return () => ticket === serial;
    };
  }
  function sameTarget(a, b) {
    return Boolean(a && b && a.entry === b.entry && a.field === b.field && a.route === b.route &&
      a.method === b.method && a.assay === b.assay && a.text === b.text && a.signature === b.signature);
  }
  return {wellIndex, wellName, grid, columns, plan, issue, compose, requests, sameTarget};
})();
