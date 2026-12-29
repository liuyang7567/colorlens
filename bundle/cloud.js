(() => {
  // engine/src/common.mjs
  var encoder = new TextEncoder();
  var hex = (bytes) => Array.from(new Uint8Array(bytes), (value) => value.toString(16).padStart(2, "0")).join("");
  var sha = async (value) => hex(await crypto.subtle.digest("SHA-256", typeof value === "string" ? encoder.encode(value) : value));
  function unbase64(value) {
    if (typeof Uint8Array.fromBase64 === "function") return Uint8Array.fromBase64(value);
    const binary = atob(value), bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
    return bytes;
  }
  function base64(bytes) {
    let result = "";
    for (let offset = 0; offset < bytes.length; offset += 32768) result += String.fromCharCode(...bytes.subarray(offset, offset + 32768));
    return btoa(result);
  }
  var AppError = class extends Error {
    constructor(status, message) {
      super(message);
      this.status = status;
    }
  };
  function check(condition, message, status = 400) {
    if (!condition) throw new AppError(status, message);
  }
  function text(value, maximum, label = "\u5185\u5BB9", required = false) {
    check(typeof value === "string" && value.length <= maximum && !value.includes("\0") && (!required || value.trim()), `${label}\u683C\u5F0F\u9519\u8BEF\u6216\u8D85\u51FA ${maximum} \u5B57\u3002`);
    return value;
  }
  var escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]);

  // engine/src/instrument.mjs
  function parseCsv(raw, requiredColumns = ["sample_id", "role", "od"], delimiter = ",") {
    check(typeof raw === "string" && raw.trim() && new TextEncoder().encode(raw).length <= 2e6, "\u8BF7\u63D0\u4F9B 2 MB \u4EE5\u5185\u7684 CSV\u3002");
    const records = [];
    let row = [], field2 = "", quoted2 = false, closed = false;
    const source = raw.replace(/^\uFEFF/, "");
    for (let index = 0; index < source.length; index++) {
      const character = source[index];
      if (quoted2) {
        if (character === '"' && source[index + 1] === '"') {
          field2 += '"';
          index++;
        } else if (character === '"') {
          quoted2 = false;
          closed = true;
        } else field2 += character;
      } else if (character === '"') {
        check(!field2 && !closed, "CSV \u5F15\u53F7\u4F4D\u7F6E\u9519\u8BEF\u3002");
        quoted2 = true;
      } else if (character === delimiter || character === "\n" || character === "\r") {
        row.push(field2);
        field2 = "";
        closed = false;
        if (character !== delimiter) {
          if (character === "\r" && source[index + 1] === "\n") index++;
          if (row.some((value) => value.trim())) records.push(row);
          row = [];
        }
      } else {
        check(!closed, "CSV \u5F15\u53F7\u540E\u6709\u591A\u4F59\u5B57\u7B26\u3002");
        field2 += character;
      }
      check(records.length <= 2049, "\u6700\u591A\u652F\u6301 2048 \u6761\u8BFB\u6570\u3002");
    }
    check(!quoted2, "CSV \u5F15\u53F7\u672A\u95ED\u5408\u3002");
    row.push(field2);
    if (row.some((value) => value.trim())) records.push(row);
    const header = records.shift() || [];
    check(requiredColumns.every((key) => header.includes(key)) && new Set(header).size === header.length, "CSV \u81F3\u5C11\u9700\u8981 " + requiredColumns.join("\u3001") + " \u5217\uFF0C\u5217\u540D\u4E0D\u80FD\u91CD\u590D\u3002");
    check(records.length > 0 && records.length <= 2048, "\u8BFB\u6570\u6761\u6570\u9700\u4E3A 1\u20132048\u3002");
    return records.map((record, index) => {
      check(record.length === header.length, `CSV \u7B2C ${index + 2} \u884C\u5217\u6570\u4E0D\u5339\u914D\u3002`);
      return Object.fromEntries(header.map((key, position) => [key, record[position]]));
    });
  }

  // engine/src/instrument-input.mjs
  var odColumns = ["sample_id", "role", "od"];
  function decode(raw, required, delimiter) {
    const header = typeof raw === "string" ? raw.split(/\r?\n/, 1)[0] : "";
    const tab = (header.match(/\t/g) || []).length > (header.match(/,/g) || []).length;
    const separator = delimiter ?? (tab ? "	" : ",");
    const records = parseCsv(raw, [], separator);
    const names = Object.keys(records[0]), keys = names.map((key) => key.trim());
    check(
      required.every((k) => keys.includes(k)) && new Set(keys).size === keys.length,
      "CSV \u81F3\u5C11\u9700\u8981 " + required.join("\u3001") + " \u5217\uFF0C\u5217\u540D\u4E0D\u80FD\u91CD\u590D\u3002"
    );
    const trimmed = keys.some((key, i) => key !== names[i]);
    const rows2 = trimmed ? records.map((row) => Object.fromEntries(keys.map((key, i) => [key, row[names[i]]]))) : records;
    return { rows: rows2, keys, trimmed, separator };
  }
  function parseCsv2(raw, required = odColumns, delimiter) {
    return decode(raw, required, delimiter).rows;
  }

  // engine/web/value-import.mjs
  var MAX = 4 * 1024 * 1024;
  function assert(condition, message) {
    if (!condition) throw Error(message);
  }
  var column = (s) => [...s].reduce((x, c) => x * 26 + c.charCodeAt(0) - 64, 0) - 1;
  var elements = (xml, key) => Array.from(xml.getElementsByTagNameNS("*", key));
  async function book(file) {
    assert(file.size <= MAX, "\u8BF7\u9009\u62E9 4 MB \u4EE5\u5185\u7684\u5355\u677F\u5DE5\u4F5C\u7C3F\u3002");
    const buf = await file.arrayBuffer(), bytes = new Uint8Array(buf), v = new DataView(buf), decoder = new TextDecoder("utf-8", { fatal: true });
    const u162 = (n) => v.getUint16(n, true), u32 = (n) => v.getUint32(n, true);
    let tail = bytes.length - 22;
    while (tail >= 0 && u32(tail) !== 101010256) tail--;
    assert(tail >= 0 && u162(tail + 10) <= 512, "\u65E0\u6CD5\u89E3\u6790\u6B64\u5DE5\u4F5C\u7C3F\uFF0C\u8BF7\u53E6\u5B58\u4E3A\u666E\u901A XLSX \u6216 CSV\u3002");
    const directory = /* @__PURE__ */ new Map();
    let pos = u32(tail + 16);
    for (let j = 0; j < u162(tail + 10); j++) {
      assert(u32(pos) === 33639248, "\u76EE\u5F55\u635F\u574F");
      const len = u162(pos + 28), path = decoder.decode(bytes.slice(pos + 46, pos + 46 + len));
      assert(!directory.has(path), "\u5DE5\u4F5C\u7C3F\u5B58\u5728\u91CD\u590D\u9879\u76EE\u3002");
      directory.set(path, pos);
      pos += 46 + len + u162(pos + 30) + u162(pos + 32);
    }
    async function xml(path) {
      const k = directory.get(path);
      assert(k != null, "\u627E\u4E0D\u5230\u5DE5\u4F5C\u8868\u6587\u4EF6\u3002");
      const off = u32(k + 42), size = u32(k + 24), method = u162(k + 10), compressed = u32(k + 20);
      assert(size <= MAX && compressed <= MAX && u32(off) === 67324752 && !(u162(k + 8) & 1) && [0, 8].includes(method), "\u4E0D\u652F\u6301\u5927\u8868\u6216\u52A0\u5BC6\u8868\u3002");
      const begin = off + 30 + u162(off + 26) + u162(off + 28);
      let data = bytes.slice(begin, begin + compressed);
      if (method) {
        const reader2 = new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
        data = new Uint8Array(size);
        let n = 0;
        for (; ; ) {
          const { value, done } = await reader2.read();
          if (done) break;
          if (n + value.length > size) {
            await reader2.cancel();
            throw Error("\u5DE5\u4F5C\u7C3F\u5927\u5C0F\u5F02\u5E38\u3002");
          }
          data.set(value, n);
          n += value.length;
        }
        assert(n === size, "\u5DE5\u4F5C\u8868\u6570\u636E\u4E0D\u5B8C\u6574\u3002");
      }
      let crc3 = -1;
      for (const b of data) {
        crc3 ^= b;
        for (let c = 0; c < 8; c++) crc3 = crc3 >>> 1 ^ (crc3 & 1 ? 3988292384 : 0);
      }
      assert(~crc3 >>> 0 === u32(k + 16), "\u5DE5\u4F5C\u8868\u6821\u9A8C\u5931\u8D25\uFF0C\u8BF7\u91CD\u65B0\u5BFC\u51FA\u3002");
      const txt = decoder.decode(data);
      assert(!/<!DOCTYPE|<!ENTITY/i.test(txt), "\u4E0D\u652F\u6301\u8BE5\u7C7B XML\u3002");
      const doc = new DOMParser().parseFromString(txt, "application/xml");
      assert(!doc.querySelector("parsererror"), "\u5DE5\u4F5C\u8868\u89E3\u6790\u5931\u8D25\u3002");
      return doc;
    }
    const rel = elements(await xml("xl/_rels/workbook.xml.rels"), "Relationship");
    const strings = directory.has("xl/sharedStrings.xml") ? elements(await xml("xl/sharedStrings.xml"), "si").map((x) => x.textContent.trim()) : [];
    const sheets = elements(await xml("xl/workbook.xml"), "sheet").map((x) => {
      const r = rel.find((y) => y.getAttribute("Id") === x.getAttribute("r:id"));
      const target = r?.getAttribute("Target") || "";
      return { name: x.getAttribute("name"), path: target.startsWith("/") ? target.slice(1) : "xl/" + target };
    }).filter((s) => /^xl\/worksheets\/[\w.-]+\.xml$/.test(s.path));
    assert(sheets.length, "\u6CA1\u6709\u666E\u901A\u5DE5\u4F5C\u8868\u3002");
    return { sheets, async load(j) {
      const data = await xml(sheets[j].path), rows2 = [];
      assert(!elements(data, "mergeCell").length, "\u5DE5\u4F5C\u8868\u5305\u542B\u5408\u5E76\u5355\u5143\u683C\uFF0C\u8BF7\u5148\u62C6\u5206\u3002");
      assert(!elements(data, "f").length, "\u672C\u8868\u5305\u542B\u516C\u5F0F\u3002\u4E3A\u907F\u514D\u8BEF\u8BFB\u7F13\u5B58\uFF0C\u8BF7\u590D\u5236\u539F\u59CB\u6570\u503C\u6216\u5BFC\u51FA\u7EAF\u503C\u8868\u3002");
      for (const el of elements(data, "c")) {
        const [, x, y] = /^([A-Z]+)(\d+)$/.exec(el.getAttribute("r")) || [];
        assert(x && column(x) < 128 && y > 0 && y <= 2500, "\u8BF7\u88C1\u51FA\u5355\u677F\u6570\u636E\uFF0C\u4E0D\u8981\u5408\u5E76\u5355\u5143\u683C\u3002");
        const raw = elements(el, "v")[0]?.textContent ?? "", kind = el.getAttribute("t");
        assert(kind !== "e" && kind !== "b" && kind !== "d", "\u8868\u5185\u542B\u9519\u8BEF\u3001\u903B\u8F91\u503C\u6216\u65E5\u671F\uFF0C\u8BF7\u4EC5\u5BFC\u51FA\u8BFB\u6570\u3002");
        if (kind === "s") assert(/^\d+$/.test(raw), "\u7F3A\u5C11\u5B57\u7B26\u4E32\u7D22\u5F15\u3002");
        const val = kind === "s" ? strings[+raw] : kind === "inlineStr" ? el.textContent : raw;
        assert(val != null, "\u6587\u5B57\u7D22\u5F15\u65E0\u6548\u3002");
        const row = rows2[+y - 1] ??= [];
        assert(!(column(x) in row), "\u91CD\u590D\u7684\u5355\u5143\u683C\u5750\u6807\u3002");
        row[column(x)] = val.trim();
      }
      return Array.from(rows2, (r) => Array.from(r || [], (x) => x || ""));
    } };
  }
  function sheetCsv(sheet) {
    const rows2 = sheet.filter((r) => r.some((x) => x.trim() !== ""));
    const width = rows2[0]?.length;
    assert(width > 0 && width <= 128, "\u672A\u627E\u5230\u8868\u5934\u3002");
    assert(rows2[0].every((x) => x.trim()), "\u8868\u5934\u4E0D\u80FD\u7559\u7A7A\u3002");
    return rows2.map((row) => {
      assert(row.length <= width, "\u5B58\u5728\u672A\u547D\u540D\u7684\u5217\uFF0C\u8BF7\u8865\u9F50\u8868\u5934\u3002");
      return Array.from({ length: width }, (_, i) => {
        const value = row[i] ?? "";
        assert(!value.includes("	"), "\u5355\u5143\u683C\u542B\u5236\u8868\u7B26\uFF0C\u8BF7\u53E6\u5B58\u4E3A CSV \u518D\u8BD5\u3002");
        return /[",\n\r]/.test(value) ? '"' + value.replaceAll('"', '""') + '"' : value;
      }).join(",");
    }).join("\n");
  }
  function inspectValues(raw, method) {
    const max2 = method === "OD" ? 2e6 : 2e5;
    assert(new TextEncoder().encode(raw).length <= max2, "\u6240\u9009\u6570\u636E\u8FC7\u5927\uFF0C\u8BF7\u53EA\u4FDD\u7559\u672C\u6B21\u6D4B\u91CF\u3002");
    const header = raw.replace(/^\uFEFF/, "").split(/\r?\n/, 1)[0].split(/[,\t]/).map((x) => x.trim().replace(/^"|"$/g, ""));
    const keys = method === "qPCR" ? ["sample_id", "group", ...header.includes("ct_target") ? ["ct_target"] : header.includes("gene") ? ["gene", "ct"] : ["delta_ct"]] : ["sample_id", "role", "od", ...method === "ELISA" ? ["standard_concentration", "dilution"] : []];
    const rows2 = parseCsv2(raw, keys);
    assert(method === "OD" || rows2.length <= 512, "\u6B64\u65B9\u6CD5\u6700\u591A\u8BFB\u53D6 512 \u884C\uFF0C\u8BF7\u5206\u6279\u5BFC\u5165\u3002");
    return rows2;
  }
  var inProgress = false;
  async function previewValues(file, method, apply) {
    if (inProgress || !file) return;
    const note = () => window.ColorLensNotebook.getEntry();
    const target = note(), hash = location.hash, assay = state.assayId;
    const field2 = document.getElementById({ OD: "instrument", ELISA: "elisa", qPCR: "qpcr" }[method] + "-csv");
    const previous = field2.value;
    const current = () => location.hash === hash && target === note() && document.documentElement.dataset.workspaceView === "analysis" && state.path === "instrument" && state.assayId === assay && !state.busy && field2.value === previous && (method === "qPCR" ? state.assayId === "qpcr" : method === "ELISA" === Boolean(window.ColorLensElisa?.active()));
    const dlg = document.createElement("dialog");
    dlg.className = "value-import";
    dlg.setAttribute("aria-labelledby", "value-import-title");
    dlg.innerHTML = '<header><h2 id="value-import-title">\u6838\u5BF9\u4EEA\u5668\u8868\u683C</h2><button type="button" class="flow-close" aria-label="\u53D6\u6D88\u5BFC\u5165">\xD7</button></header><p class="value-owner"></p><label>\u5DE5\u4F5C\u8868<select id="value-sheet" disabled></select></label><p id="value-status" role="status">\u6B63\u5728\u8BFB\u53D6\u2026</p><div class="value-table"></div><p>\u786E\u8BA4\u540E\u5C06\u66FF\u6362\u5F53\u524D\u65B9\u6CD5\u7684\u8F93\u5165\uFF0C\u8BA1\u7B97\u7ED3\u679C\u9700\u8981\u91CD\u65B0\u6838\u5BF9\u3002\u5F52\u6863\u4FDD\u7559\u6240\u9009\u8868\u7684\u503C\uFF0C\u8BF7\u53E6\u5B58\u539F\u6587\u4EF6\u3002</p><footer><label><input type="checkbox" id="value-simulated" checked> \u6A21\u62DF\u6570\u636E</label><button id="value-apply" type="button" class="button primary" disabled>\u786E\u8BA4\u586B\u5165</button></footer>';
    const find = (s) => dlg.querySelector(s);
    const sheet = find("select"), status = find("#value-status"), confirm = find("#value-apply"), area = find(".value-table");
    find(".value-owner").textContent = [target ? target.data.title + " \xB7 " + target.id.slice(0, 8) : "\u72EC\u7ACB\u5206\u6790", method, file.name].join("  /  ");
    let serial = 0, raw = "", name = "";
    const fail = (e) => {
      status.textContent = e instanceof RangeError ? "\u6587\u4EF6\u4E0D\u5B8C\u6574\uFF0C\u8BF7\u91CD\u65B0\u5BFC\u51FA\u3002" : e.message;
      status.dataset.error = "true";
      confirm.disabled = true;
    };
    const xlsx = /\.xlsx$/i.test(file.name);
    const close = () => {
      serial++;
      inProgress = false;
      dlg.remove();
    };
    find(".flow-close").onclick = () => dlg.close();
    dlg.addEventListener("close", close, { once: true });
    document.body.append(dlg);
    dlg.showModal();
    inProgress = true;
    async function preview(getText) {
      const request2 = ++serial;
      confirm.disabled = true;
      area.replaceChildren();
      status.dataset.error = "false";
      status.textContent = "\u6B63\u5728\u8BFB\u53D6\u2026";
      try {
        const text2 = await getText();
        if (!dlg.open || request2 !== serial) return;
        const rows2 = inspectValues(text2, method), table3 = document.createElement("table");
        for (const [i, values] of [Object.keys(rows2[0]), ...rows2.slice(0, 10).map(Object.values)].entries()) {
          const tr = table3.insertRow();
          for (const v of values) {
            const cell2 = document.createElement(i ? "td" : "th");
            cell2.textContent = v;
            tr.append(cell2);
          }
        }
        area.append(table3);
        status.textContent = "\u5171 " + rows2.length + " \u884C\u8BFB\u6570\uFF0C\u9884\u89C8\u524D " + Math.min(10, rows2.length) + " \u884C\u3002\u8BF7\u6838\u5BF9\u6837\u672C\u3001\u5355\u4F4D\u548C\u65B9\u6CD5\u3002";
        raw = text2;
        name = xlsx ? file.name.slice(0, -5) + "-" + sheet.selectedOptions[0].textContent + ".csv" : file.name;
        confirm.disabled = false;
      } catch (e) {
        if (request2 === serial) fail(e);
      }
    }
    confirm.onclick = () => {
      if (!current()) {
        fail(Error("\u5B9E\u9A8C\u6216\u65B9\u6CD5\u5DF2\u53D8\u66F4\uFF0C\u539F\u8F93\u5165\u5DF2\u4FDD\u7559\u3002\u8BF7\u91CD\u65B0\u5BFC\u5165\u3002"));
        return;
      }
      try {
        apply(raw, name, find("#value-simulated").checked);
        dlg.close();
      } catch (e) {
        fail(e);
      }
    };
    try {
      if (xlsx) {
        const data = await book(file);
        if (!dlg.open) return;
        for (const [i, s] of data.sheets.entries()) sheet.add(new Option(s.name, String(i)));
        sheet.disabled = false;
        sheet.onchange = () => preview(async () => sheetCsv(await data.load(Number(sheet.value))));
        await sheet.onchange();
      } else {
        assert(file.size <= 2e6, "\u8868\u683C\u6587\u4EF6\u4E0D\u80FD\u8D85\u8FC7 2 MB\u3002");
        sheet.add(new Option("\u6587\u672C\u8868\u683C", "0"));
        await preview(async () => {
          const bytes = await file.arrayBuffer();
          try {
            return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
          } catch {
            return new TextDecoder("gb18030", { fatal: true }).decode(bytes);
          }
        });
      }
    } catch (e) {
      if (dlg.open) fail(e);
    }
  }

  // engine/web/transport.mjs
  async function request(path, payload, options = {}) {
    let response;
    try {
      response = await fetch(path, { ...payload === void 0 ? { cache: "no-store" } : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) }, ...options.signal ? { signal: options.signal } : {} });
    } catch (error) {
      if (error.name !== "TypeError") throw error;
      throw new Error(payload === void 0 ? "\u672C\u673A\u8BFB\u53D6\u4E2D\u65AD\uFF0C\u8BF7\u91CD\u8BD5\u3002" : "\u672A\u6536\u5230\u672C\u673A\u5199\u5165\u786E\u8BA4\uFF0C\u8BF7\u6838\u5BF9\u5B9E\u9A8C\u8BB0\u5F55\u3002", { cause: error });
    }
    let content;
    try {
      content = await response.json();
    } catch {
      throw new Error("\u672C\u673A\u8FD4\u56DE\u5185\u5BB9\u65E0\u6548\uFF0C\u8BF7\u91CD\u8BD5\u3002");
    }
    if (!response.ok) {
      const error = new Error(content.error || "\u8BF7\u6C42\u672A\u5B8C\u6210\u3002");
      error.status = response.status;
      error.detail = content;
      throw error;
    }
    return content;
  }
  async function uploadFile(entry, filename, bytes, onProgress, review) {
    const ticket = await request("/api/files/begin", { id: entry.id, revision: entry.revision, filename, size: bytes.length, sha256: await sha(bytes) });
    try {
      onProgress?.(0, bytes.length, ticket.id);
      for (let position = 0; position < ticket.chunks; position++) {
        const end = Math.min((position + 1) * 786432, bytes.length);
        await request("/api/files/chunk", { upload_id: ticket.id, position, data: base64(bytes.subarray(position * 786432, end)) });
        onProgress?.(end, bytes.length, ticket.id);
      }
      const result = await request("/api/files/finish", { upload_id: ticket.id, revision: entry.revision, reading_review: review });
      return { entry: result, file: result.attachments.find((item) => item.id === ticket.id) };
    } catch (error) {
      await request("/api/files/cancel", { upload_id: ticket.id }).catch(() => {
      });
      throw error;
    }
  }
  async function getBytes(id) {
    const response = await fetch("/api/notebook/attachment/" + id, { cache: "no-store" });
    if (!response.ok) throw new Error((await response.json()).error || "\u9644\u4EF6\u8BFB\u53D6\u5931\u8D25\u3002");
    return new Uint8Array(await response.arrayBuffer());
  }
  function saveBlob(blob, filename) {
    const url = URL.createObjectURL(blob), link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 6e4);
  }

  // engine/web/action-dialog.mjs
  function mountActionDialog() {
    const dialog = document.createElement("dialog");
    dialog.id = "note-action-dialog";
    dialog.setAttribute("aria-labelledby", "note-action-title");
    dialog.setAttribute("aria-describedby", "note-action-description");
    dialog.innerHTML = `
    <form method="dialog">
      <div class="dialog-header"><h2 id="note-action-title"></h2></div>
      <p id="note-action-description" class="dialog-description"></p>
      <label id="note-action-reason-field"><span>\u4FEE\u8BA2\u539F\u56E0</span>
        <input id="note-action-reason" type="text" maxlength="1000" required>
      </label>
      <div class="cloud-actions">
        <button class="button secondary" id="note-action-cancel" type="button" autofocus>\u53D6\u6D88</button>
        <button class="button primary" id="note-action-confirm" type="submit" value="confirmed"></button>
      </div>
    </form>`;
    document.body.append(dialog);
    const reason = dialog.querySelector("#note-action-reason");
    const reasonField = dialog.querySelector("#note-action-reason-field");
    dialog.querySelector("#note-action-cancel").onclick = () => dialog.close();
    let pending = false;
    return (title, description, { collectReason = false, reasonLabel = "\u4FEE\u8BA2\u539F\u56E0", minimumReasonLength = 1, invoker, tone = "default" } = {}) => {
      if (pending) return Promise.resolve(null);
      dialog.querySelector("#note-action-title").textContent = title;
      dialog.querySelector("#note-action-description").textContent = description;
      const destructive = /移入回收站|清空|删除|丢弃|放弃|替换当前孔位|归档模板/.test(title);
      const confirm = dialog.querySelector("#note-action-confirm");
      confirm.textContent = title;
      confirm.className = "button " + (tone === "danger" || tone === "default" && destructive ? "danger" : "primary");
      reasonField.hidden = !collectReason;
      reasonField.querySelector("span").textContent = reasonLabel;
      reason.disabled = !collectReason;
      reason.value = "";
      reason.pattern = "\\s*\\S(?:.*\\S){" + (minimumReasonLength - 1) + ",}\\s*";
      dialog.returnValue = "";
      dialog.showModal();
      pending = true;
      if (collectReason) reason.focus();
      return new Promise((resolve) => {
        dialog.addEventListener("close", () => {
          pending = false;
          if (dialog.returnValue !== "confirmed") {
            invoker?.focus({ preventScroll: true });
            resolve(null);
            return;
          }
          resolve(collectReason ? reason.value.trim() : true);
        }, { once: true });
      });
    };
  }

  // engine/node_modules/fflate/esm/browser.js
  var ch2 = {};
  var wk = (function(c, id, msg, transfer, cb) {
    var w = new Worker(ch2[id] || (ch2[id] = URL.createObjectURL(new Blob([
      c + ';addEventListener("error",function(e){e=e.error;postMessage({$e$:[e.message,e.code,e.stack]})})'
    ], { type: "text/javascript" }))));
    w.onmessage = function(e) {
      var d = e.data, ed = d.$e$;
      if (ed) {
        var err2 = new Error(ed[0]);
        err2["code"] = ed[1];
        err2.stack = ed[2];
        cb(err2, null);
      } else
        cb(null, d);
    };
    w.postMessage(msg, transfer);
    return w;
  });
  var u8 = Uint8Array;
  var u16 = Uint16Array;
  var i32 = Int32Array;
  var fleb = new u8([
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    1,
    1,
    1,
    1,
    2,
    2,
    2,
    2,
    3,
    3,
    3,
    3,
    4,
    4,
    4,
    4,
    5,
    5,
    5,
    5,
    0,
    /* unused */
    0,
    0,
    /* impossible */
    0
  ]);
  var fdeb = new u8([
    0,
    0,
    0,
    0,
    1,
    1,
    2,
    2,
    3,
    3,
    4,
    4,
    5,
    5,
    6,
    6,
    7,
    7,
    8,
    8,
    9,
    9,
    10,
    10,
    11,
    11,
    12,
    12,
    13,
    13,
    /* unused */
    0,
    0
  ]);
  var clim = new u8([16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15]);
  var freb = function(eb, start) {
    var b = new u16(31);
    for (var i = 0; i < 31; ++i) {
      b[i] = start += 1 << eb[i - 1];
    }
    var r = new i32(b[30]);
    for (var i = 1; i < 30; ++i) {
      for (var j = b[i]; j < b[i + 1]; ++j) {
        r[j] = j - b[i] << 5 | i;
      }
    }
    return { b, r };
  };
  var _a = freb(fleb, 2);
  var fl = _a.b;
  var revfl = _a.r;
  fl[28] = 258, revfl[258] = 28;
  var _b = freb(fdeb, 0);
  var fd = _b.b;
  var revfd = _b.r;
  var rev = new u16(32768);
  for (i = 0; i < 32768; ++i) {
    x = (i & 43690) >> 1 | (i & 21845) << 1;
    x = (x & 52428) >> 2 | (x & 13107) << 2;
    x = (x & 61680) >> 4 | (x & 3855) << 4;
    rev[i] = ((x & 65280) >> 8 | (x & 255) << 8) >> 1;
  }
  var x;
  var i;
  var hMap = (function(cd, mb, r) {
    var s = cd.length;
    var i = 0;
    var l = new u16(mb);
    for (; i < s; ++i) {
      if (cd[i])
        ++l[cd[i] - 1];
    }
    var le = new u16(mb);
    for (i = 1; i < mb; ++i) {
      le[i] = le[i - 1] + l[i - 1] << 1;
    }
    var co;
    if (r) {
      co = new u16(1 << mb);
      var rvb = 15 - mb;
      for (i = 0; i < s; ++i) {
        if (cd[i]) {
          var sv = i << 4 | cd[i];
          var r_1 = mb - cd[i];
          var v = le[cd[i] - 1]++ << r_1;
          for (var m = v | (1 << r_1) - 1; v <= m; ++v) {
            co[rev[v] >> rvb] = sv;
          }
        }
      }
    } else {
      co = new u16(s);
      for (i = 0; i < s; ++i) {
        if (cd[i]) {
          co[i] = rev[le[cd[i] - 1]++] >> 15 - cd[i];
        }
      }
    }
    return co;
  });
  var flt = new u8(288);
  for (i = 0; i < 144; ++i)
    flt[i] = 8;
  var i;
  for (i = 144; i < 256; ++i)
    flt[i] = 9;
  var i;
  for (i = 256; i < 280; ++i)
    flt[i] = 7;
  var i;
  for (i = 280; i < 288; ++i)
    flt[i] = 8;
  var i;
  var fdt = new u8(32);
  for (i = 0; i < 32; ++i)
    fdt[i] = 5;
  var i;
  var flm = /* @__PURE__ */ hMap(flt, 9, 0);
  var flrm = /* @__PURE__ */ hMap(flt, 9, 1);
  var fdm = /* @__PURE__ */ hMap(fdt, 5, 0);
  var fdrm = /* @__PURE__ */ hMap(fdt, 5, 1);
  var max = function(a) {
    var m = a[0];
    for (var i = 1; i < a.length; ++i) {
      if (a[i] > m)
        m = a[i];
    }
    return m;
  };
  var bits = function(d, p, m) {
    var o = p / 8 | 0;
    return (d[o] | d[o + 1] << 8) >> (p & 7) & m;
  };
  var bits16 = function(d, p) {
    var o = p / 8 | 0;
    return (d[o] | d[o + 1] << 8 | d[o + 2] << 16) >> (p & 7);
  };
  var shft = function(p) {
    return (p + 7) / 8 | 0;
  };
  var slc = function(v, s, e) {
    if (s == null || s < 0)
      s = 0;
    if (e == null || e > v.length)
      e = v.length;
    return new u8(v.subarray(s, e));
  };
  var ec = [
    "unexpected EOF",
    "invalid block type",
    "invalid length/literal",
    "invalid distance",
    "stream finished",
    "no stream handler",
    ,
    // determined by compression function
    "no callback",
    "invalid UTF-8 data",
    "extra field too long",
    "date not in range 1980-2099",
    "filename too long",
    "stream finishing",
    "invalid zip data"
    // determined by unknown compression method
  ];
  var err = function(ind, msg, nt) {
    var e = new Error(msg || ec[ind]);
    e.code = ind;
    if (Error.captureStackTrace)
      Error.captureStackTrace(e, err);
    if (!nt)
      throw e;
    return e;
  };
  var inflt = function(dat, st, buf, dict) {
    var sl = dat.length, dl = dict ? dict.length : 0;
    if (!sl || st.f && !st.l)
      return buf || new u8(0);
    var noBuf = !buf;
    var resize = noBuf || st.i != 2;
    var noSt = st.i;
    if (noBuf)
      buf = new u8(sl * 3);
    var cbuf = function(l2) {
      var bl = buf.length;
      if (l2 > bl) {
        var nbuf = new u8(Math.max(bl * 2, l2));
        nbuf.set(buf);
        buf = nbuf;
      }
    };
    var final = st.f || 0, pos = st.p || 0, bt = st.b || 0, lm = st.l, dm = st.d, lbt = st.m, dbt = st.n;
    var tbts = sl * 8;
    do {
      if (!lm) {
        final = bits(dat, pos, 1);
        var type = bits(dat, pos + 1, 3);
        pos += 3;
        if (!type) {
          var s = shft(pos) + 4, l = dat[s - 4] | dat[s - 3] << 8, t = s + l;
          if (t > sl) {
            if (noSt)
              err(0);
            break;
          }
          if (resize)
            cbuf(bt + l);
          buf.set(dat.subarray(s, t), bt);
          st.b = bt += l, st.p = pos = t * 8, st.f = final;
          continue;
        } else if (type == 1)
          lm = flrm, dm = fdrm, lbt = 9, dbt = 5;
        else if (type == 2) {
          var hLit = bits(dat, pos, 31) + 257, hcLen = bits(dat, pos + 10, 15) + 4;
          var tl = hLit + bits(dat, pos + 5, 31) + 1;
          pos += 14;
          var ldt = new u8(tl);
          var clt = new u8(19);
          for (var i = 0; i < hcLen; ++i) {
            clt[clim[i]] = bits(dat, pos + i * 3, 7);
          }
          pos += hcLen * 3;
          var clb = max(clt), clbmsk = (1 << clb) - 1;
          var clm = hMap(clt, clb, 1);
          for (var i = 0; i < tl; ) {
            var r = clm[bits(dat, pos, clbmsk)];
            pos += r & 15;
            var s = r >> 4;
            if (s < 16) {
              ldt[i++] = s;
            } else {
              var c = 0, n = 0;
              if (s == 16)
                n = 3 + bits(dat, pos, 3), pos += 2, c = ldt[i - 1];
              else if (s == 17)
                n = 3 + bits(dat, pos, 7), pos += 3;
              else if (s == 18)
                n = 11 + bits(dat, pos, 127), pos += 7;
              while (n--)
                ldt[i++] = c;
            }
          }
          var lt = ldt.subarray(0, hLit), dt = ldt.subarray(hLit);
          lbt = max(lt);
          dbt = max(dt);
          lm = hMap(lt, lbt, 1);
          dm = hMap(dt, dbt, 1);
        } else
          err(1);
        if (pos > tbts) {
          if (noSt)
            err(0);
          break;
        }
      }
      if (resize)
        cbuf(bt + 131072);
      var lms = (1 << lbt) - 1, dms = (1 << dbt) - 1;
      var lpos = pos;
      for (; ; lpos = pos) {
        var c = lm[bits16(dat, pos) & lms], sym = c >> 4;
        pos += c & 15;
        if (pos > tbts) {
          if (noSt)
            err(0);
          break;
        }
        if (!c)
          err(2);
        if (sym < 256)
          buf[bt++] = sym;
        else if (sym == 256) {
          lpos = pos, lm = null;
          break;
        } else {
          var add = sym - 254;
          if (sym > 264) {
            var i = sym - 257, b = fleb[i];
            add = bits(dat, pos, (1 << b) - 1) + fl[i];
            pos += b;
          }
          var d = dm[bits16(dat, pos) & dms], dsym = d >> 4;
          if (!d)
            err(3);
          pos += d & 15;
          var dt = fd[dsym];
          if (dsym > 3) {
            var b = fdeb[dsym];
            dt += bits16(dat, pos) & (1 << b) - 1, pos += b;
          }
          if (pos > tbts) {
            if (noSt)
              err(0);
            break;
          }
          if (resize)
            cbuf(bt + 131072);
          var end = bt + add;
          if (bt < dt) {
            var shift = dl - dt, dend = Math.min(dt, end);
            if (shift + bt < 0)
              err(3);
            for (; bt < dend; ++bt)
              buf[bt] = dict[shift + bt];
          }
          for (; bt < end; ++bt)
            buf[bt] = buf[bt - dt];
        }
      }
      st.l = lm, st.p = lpos, st.b = bt, st.f = final;
      if (lm)
        final = 1, st.m = lbt, st.d = dm, st.n = dbt;
    } while (!final);
    return bt != buf.length && noBuf ? slc(buf, 0, bt) : buf.subarray(0, bt);
  };
  var wbits = function(d, p, v) {
    v <<= p & 7;
    var o = p / 8 | 0;
    d[o] |= v;
    d[o + 1] |= v >> 8;
  };
  var wbits16 = function(d, p, v) {
    v <<= p & 7;
    var o = p / 8 | 0;
    d[o] |= v;
    d[o + 1] |= v >> 8;
    d[o + 2] |= v >> 16;
  };
  var hTree = function(d, mb) {
    var t = [];
    for (var i = 0; i < d.length; ++i) {
      if (d[i])
        t.push({ s: i, f: d[i] });
    }
    var s = t.length;
    var t2 = t.slice();
    if (!s)
      return { t: et, l: 0 };
    if (s == 1) {
      var v = new u8(t[0].s + 1);
      v[t[0].s] = 1;
      return { t: v, l: 1 };
    }
    t.sort(function(a, b) {
      return a.f - b.f;
    });
    t.push({ s: -1, f: 25001 });
    var l = t[0], r = t[1], i0 = 0, i1 = 1, i2 = 2;
    t[0] = { s: -1, f: l.f + r.f, l, r };
    while (i1 != s - 1) {
      l = t[t[i0].f < t[i2].f ? i0++ : i2++];
      r = t[i0 != i1 && t[i0].f < t[i2].f ? i0++ : i2++];
      t[i1++] = { s: -1, f: l.f + r.f, l, r };
    }
    var maxSym = t2[0].s;
    for (var i = 1; i < s; ++i) {
      if (t2[i].s > maxSym)
        maxSym = t2[i].s;
    }
    var tr = new u16(maxSym + 1);
    var mbt = ln(t[i1 - 1], tr, 0);
    if (mbt > mb) {
      var i = 0, dt = 0;
      var lft = mbt - mb, cst = 1 << lft;
      t2.sort(function(a, b) {
        return tr[b.s] - tr[a.s] || a.f - b.f;
      });
      for (; i < s; ++i) {
        var i2_1 = t2[i].s;
        if (tr[i2_1] > mb) {
          dt += cst - (1 << mbt - tr[i2_1]);
          tr[i2_1] = mb;
        } else
          break;
      }
      dt >>= lft;
      while (dt > 0) {
        var i2_2 = t2[i].s;
        if (tr[i2_2] < mb)
          dt -= 1 << mb - tr[i2_2]++ - 1;
        else
          ++i;
      }
      for (; i >= 0 && dt; --i) {
        var i2_3 = t2[i].s;
        if (tr[i2_3] == mb) {
          --tr[i2_3];
          ++dt;
        }
      }
      mbt = mb;
    }
    return { t: new u8(tr), l: mbt };
  };
  var ln = function(n, l, d) {
    return n.s == -1 ? Math.max(ln(n.l, l, d + 1), ln(n.r, l, d + 1)) : l[n.s] = d;
  };
  var lc = function(c) {
    var s = c.length;
    while (s && !c[--s])
      ;
    var cl = new u16(++s);
    var cli = 0, cln = c[0], cls = 1;
    var w = function(v) {
      cl[cli++] = v;
    };
    for (var i = 1; i <= s; ++i) {
      if (c[i] == cln && i != s)
        ++cls;
      else {
        if (!cln && cls > 2) {
          for (; cls > 138; cls -= 138)
            w(32754);
          if (cls > 2) {
            w(cls > 10 ? cls - 11 << 5 | 28690 : cls - 3 << 5 | 12305);
            cls = 0;
          }
        } else if (cls > 3) {
          w(cln), --cls;
          for (; cls > 6; cls -= 6)
            w(8304);
          if (cls > 2)
            w(cls - 3 << 5 | 8208), cls = 0;
        }
        while (cls--)
          w(cln);
        cls = 1;
        cln = c[i];
      }
    }
    return { c: cl.subarray(0, cli), n: s };
  };
  var clen = function(cf, cl) {
    var l = 0;
    for (var i = 0; i < cl.length; ++i)
      l += cf[i] * cl[i];
    return l;
  };
  var wfblk = function(out, pos, dat) {
    var s = dat.length;
    var o = shft(pos + 2);
    out[o] = s & 255;
    out[o + 1] = s >> 8;
    out[o + 2] = out[o] ^ 255;
    out[o + 3] = out[o + 1] ^ 255;
    for (var i = 0; i < s; ++i)
      out[o + i + 4] = dat[i];
    return (o + 4 + s) * 8;
  };
  var wblk = function(dat, out, final, syms, lf, df, eb, li, bs, bl, p) {
    wbits(out, p++, final);
    ++lf[256];
    var _a2 = hTree(lf, 15), dlt = _a2.t, mlb = _a2.l;
    var _b2 = hTree(df, 15), ddt = _b2.t, mdb = _b2.l;
    var _c = lc(dlt), lclt = _c.c, nlc = _c.n;
    var _d = lc(ddt), lcdt = _d.c, ndc = _d.n;
    var lcfreq = new u16(19);
    for (var i = 0; i < lclt.length; ++i)
      ++lcfreq[lclt[i] & 31];
    for (var i = 0; i < lcdt.length; ++i)
      ++lcfreq[lcdt[i] & 31];
    var _e = hTree(lcfreq, 7), lct = _e.t, mlcb = _e.l;
    var nlcc = 19;
    for (; nlcc > 4 && !lct[clim[nlcc - 1]]; --nlcc)
      ;
    var flen = bl + 5 << 3;
    var ftlen = clen(lf, flt) + clen(df, fdt) + eb;
    var dtlen = clen(lf, dlt) + clen(df, ddt) + eb + 14 + 3 * nlcc + clen(lcfreq, lct) + 2 * lcfreq[16] + 3 * lcfreq[17] + 7 * lcfreq[18];
    if (bs >= 0 && flen <= ftlen && flen <= dtlen)
      return wfblk(out, p, dat.subarray(bs, bs + bl));
    var lm, ll, dm, dl;
    wbits(out, p, 1 + (dtlen < ftlen)), p += 2;
    if (dtlen < ftlen) {
      lm = hMap(dlt, mlb, 0), ll = dlt, dm = hMap(ddt, mdb, 0), dl = ddt;
      var llm = hMap(lct, mlcb, 0);
      wbits(out, p, nlc - 257);
      wbits(out, p + 5, ndc - 1);
      wbits(out, p + 10, nlcc - 4);
      p += 14;
      for (var i = 0; i < nlcc; ++i)
        wbits(out, p + 3 * i, lct[clim[i]]);
      p += 3 * nlcc;
      var lcts = [lclt, lcdt];
      for (var it = 0; it < 2; ++it) {
        var clct = lcts[it];
        for (var i = 0; i < clct.length; ++i) {
          var len = clct[i] & 31;
          wbits(out, p, llm[len]), p += lct[len];
          if (len > 15)
            wbits(out, p, clct[i] >> 5 & 127), p += clct[i] >> 12;
        }
      }
    } else {
      lm = flm, ll = flt, dm = fdm, dl = fdt;
    }
    for (var i = 0; i < li; ++i) {
      var sym = syms[i];
      if (sym > 255) {
        var len = sym >> 18 & 31;
        wbits16(out, p, lm[len + 257]), p += ll[len + 257];
        if (len > 7)
          wbits(out, p, sym >> 23 & 31), p += fleb[len];
        var dst = sym & 31;
        wbits16(out, p, dm[dst]), p += dl[dst];
        if (dst > 3)
          wbits16(out, p, sym >> 5 & 8191), p += fdeb[dst];
      } else {
        wbits16(out, p, lm[sym]), p += ll[sym];
      }
    }
    wbits16(out, p, lm[256]);
    return p + ll[256];
  };
  var deo = /* @__PURE__ */ new i32([65540, 131080, 131088, 131104, 262176, 1048704, 1048832, 2114560, 2117632]);
  var et = /* @__PURE__ */ new u8(0);
  var dflt = function(dat, lvl, plvl, pre, post, st) {
    var s = st.z || dat.length;
    var o = new u8(pre + s + 5 * (1 + Math.ceil(s / 7e3)) + post);
    var w = o.subarray(pre, o.length - post);
    var lst = st.l;
    var pos = (st.r || 0) & 7;
    if (lvl) {
      if (pos)
        w[0] = st.r >> 3;
      var opt = deo[lvl - 1];
      var n = opt >> 13, c = opt & 8191;
      var msk_1 = (1 << plvl) - 1;
      var prev = st.p || new u16(32768), head = st.h || new u16(msk_1 + 1);
      var bs1_1 = Math.ceil(plvl / 3), bs2_1 = 2 * bs1_1;
      var hsh = function(i2) {
        return (dat[i2] ^ dat[i2 + 1] << bs1_1 ^ dat[i2 + 2] << bs2_1) & msk_1;
      };
      var syms = new i32(25e3);
      var lf = new u16(288), df = new u16(32);
      var lc_1 = 0, eb = 0, i = st.i || 0, li = 0, wi = st.w || 0, bs = 0;
      for (; i + 2 < s; ++i) {
        var hv = hsh(i);
        var imod = i & 32767, pimod = head[hv];
        prev[imod] = pimod;
        head[hv] = imod;
        if (wi <= i) {
          var rem = s - i;
          if ((lc_1 > 7e3 || li > 24576) && (rem > 423 || !lst)) {
            pos = wblk(dat, w, 0, syms, lf, df, eb, li, bs, i - bs, pos);
            li = lc_1 = eb = 0, bs = i;
            for (var j = 0; j < 286; ++j)
              lf[j] = 0;
            for (var j = 0; j < 30; ++j)
              df[j] = 0;
          }
          var l = 2, d = 0, ch_1 = c, dif = imod - pimod & 32767;
          if (rem > 2 && hv == hsh(i - dif)) {
            var maxn = Math.min(n, rem) - 1;
            var maxd = Math.min(32767, i);
            var ml = Math.min(258, rem);
            while (dif <= maxd && --ch_1 && imod != pimod) {
              if (dat[i + l] == dat[i + l - dif]) {
                var nl = 0;
                for (; nl < ml && dat[i + nl] == dat[i + nl - dif]; ++nl)
                  ;
                if (nl > l) {
                  l = nl, d = dif;
                  if (nl > maxn)
                    break;
                  var mmd = Math.min(dif, nl - 2);
                  var md = 0;
                  for (var j = 0; j < mmd; ++j) {
                    var ti = i - dif + j & 32767;
                    var pti = prev[ti];
                    var cd = ti - pti & 32767;
                    if (cd > md)
                      md = cd, pimod = ti;
                  }
                }
              }
              imod = pimod, pimod = prev[imod];
              dif += imod - pimod & 32767;
            }
          }
          if (d) {
            syms[li++] = 268435456 | revfl[l] << 18 | revfd[d];
            var lin = revfl[l] & 31, din = revfd[d] & 31;
            eb += fleb[lin] + fdeb[din];
            ++lf[257 + lin];
            ++df[din];
            wi = i + l;
            ++lc_1;
          } else {
            syms[li++] = dat[i];
            ++lf[dat[i]];
          }
        }
      }
      for (i = Math.max(i, wi); i < s; ++i) {
        syms[li++] = dat[i];
        ++lf[dat[i]];
      }
      pos = wblk(dat, w, lst, syms, lf, df, eb, li, bs, i - bs, pos);
      if (!lst) {
        st.r = pos & 7 | w[pos / 8 | 0] << 3;
        pos -= 7;
        st.h = head, st.p = prev, st.i = i, st.w = wi;
      }
    } else {
      for (var i = st.w || 0; i < s + lst; i += 65535) {
        var e = i + 65535;
        if (e >= s) {
          w[pos / 8 | 0] = lst;
          e = s;
        }
        pos = wfblk(w, pos + 1, dat.subarray(i, e));
      }
      st.i = s;
    }
    return slc(o, 0, pre + shft(pos) + post);
  };
  var crct = /* @__PURE__ */ (function() {
    var t = new Int32Array(256);
    for (var i = 0; i < 256; ++i) {
      var c = i, k = 9;
      while (--k)
        c = (c & 1 && -306674912) ^ c >>> 1;
      t[i] = c;
    }
    return t;
  })();
  var crc = function() {
    var c = -1;
    return {
      p: function(d) {
        var cr = c;
        for (var i = 0; i < d.length; ++i)
          cr = crct[cr & 255 ^ d[i]] ^ cr >>> 8;
        c = cr;
      },
      d: function() {
        return ~c;
      }
    };
  };
  var dopt = function(dat, opt, pre, post, st) {
    if (!st) {
      st = { l: 1 };
      if (opt.dictionary) {
        var dict = opt.dictionary.subarray(-32768);
        var newDat = new u8(dict.length + dat.length);
        newDat.set(dict);
        newDat.set(dat, dict.length);
        dat = newDat;
        st.w = dict.length;
      }
    }
    return dflt(dat, opt.level == null ? 6 : opt.level, opt.mem == null ? st.l ? Math.ceil(Math.max(8, Math.min(13, Math.log(dat.length))) * 1.5) : 20 : 12 + opt.mem, pre, post, st);
  };
  var mrg = function(a, b) {
    var o = {};
    for (var k in a)
      o[k] = a[k];
    for (var k in b)
      o[k] = b[k];
    return o;
  };
  var wcln = function(fn, fnStr, td2) {
    var dt = fn();
    var st = fn.toString();
    var ks = st.slice(st.indexOf("[") + 1, st.lastIndexOf("]")).replace(/\s+/g, "").split(",");
    for (var i = 0; i < dt.length; ++i) {
      var v = dt[i], k = ks[i];
      if (typeof v == "function") {
        fnStr += ";" + k + "=";
        var st_1 = v.toString();
        if (v.prototype) {
          if (st_1.indexOf("[native code]") != -1) {
            var spInd = st_1.indexOf(" ", 8) + 1;
            fnStr += st_1.slice(spInd, st_1.indexOf("(", spInd));
          } else {
            fnStr += st_1;
            for (var t in v.prototype)
              fnStr += ";" + k + ".prototype." + t + "=" + v.prototype[t].toString();
          }
        } else
          fnStr += st_1;
      } else
        td2[k] = v;
    }
    return fnStr;
  };
  var ch = [];
  var cbfs = function(v) {
    var tl = [];
    for (var k in v) {
      if (v[k].buffer) {
        tl.push((v[k] = new v[k].constructor(v[k])).buffer);
      }
    }
    return tl;
  };
  var wrkr = function(fns, init, id, cb) {
    if (!ch[id]) {
      var fnStr = "", td_1 = {}, m = fns.length - 1;
      for (var i = 0; i < m; ++i)
        fnStr = wcln(fns[i], fnStr, td_1);
      ch[id] = { c: wcln(fns[m], fnStr, td_1), e: td_1 };
    }
    var td2 = mrg({}, ch[id].e);
    return wk(ch[id].c + ";onmessage=function(e){for(var k in e.data)self[k]=e.data[k];onmessage=" + init.toString() + "}", id, td2, cbfs(td2), cb);
  };
  var bDflt = function() {
    return [u8, u16, i32, fleb, fdeb, clim, revfl, revfd, flm, flt, fdm, fdt, rev, deo, et, hMap, wbits, wbits16, hTree, ln, lc, clen, wfblk, wblk, shft, slc, dflt, dopt, deflateSync, pbf];
  };
  var pbf = function(msg) {
    return postMessage(msg, [msg.buffer]);
  };
  var cbify = function(dat, opts, fns, init, id, cb) {
    var w = wrkr(fns, init, id, function(err2, dat2) {
      w.terminate();
      cb(err2, dat2);
    });
    w.postMessage([dat, opts], opts.consume ? [dat.buffer] : []);
    return function() {
      w.terminate();
    };
  };
  var b2 = function(d, b) {
    return d[b] | d[b + 1] << 8;
  };
  var b4 = function(d, b) {
    return (d[b] | d[b + 1] << 8 | d[b + 2] << 16 | d[b + 3] << 24) >>> 0;
  };
  var b8 = function(d, b) {
    return b4(d, b) + b4(d, b + 4) * 4294967296;
  };
  var wbytes = function(d, b, v) {
    for (; v; ++b)
      d[b] = v, v >>>= 8;
  };
  var zls = function(d, dict) {
    if ((d[0] & 15) != 8 || d[0] >> 4 > 7 || (d[0] << 8 | d[1]) % 31)
      err(6, "invalid zlib data");
    if ((d[1] >> 5 & 1) == +!dict)
      err(6, "invalid zlib data: " + (d[1] & 32 ? "need" : "unexpected") + " dictionary");
    return (d[1] >> 3 & 4) + 2;
  };
  function deflate(data, opts, cb) {
    if (!cb)
      cb = opts, opts = {};
    if (typeof cb != "function")
      err(7);
    return cbify(data, opts, [
      bDflt
    ], function(ev) {
      return pbf(deflateSync(ev.data[0], ev.data[1]));
    }, 0, cb);
  }
  function deflateSync(data, opts) {
    return dopt(data, opts || {}, 0, 0);
  }
  function inflateSync(data, opts) {
    return inflt(data, { i: 2 }, opts && opts.out, opts && opts.dictionary);
  }
  function unzlibSync(data, opts) {
    return inflt(data.subarray(zls(data, opts && opts.dictionary), -4), { i: 2 }, opts && opts.out, opts && opts.dictionary);
  }
  var fltn = function(d, p, t, o) {
    for (var k in d) {
      var val = d[k], n = p + k, op = o;
      if (Array.isArray(val))
        op = mrg(o, val[1]), val = val[0];
      if (ArrayBuffer.isView(val))
        t[n] = [val, op];
      else {
        t[n += "/"] = [new u8(0), op];
        fltn(val, n, t, o);
      }
    }
  };
  var te = typeof TextEncoder != "undefined" && /* @__PURE__ */ new TextEncoder();
  var td = typeof TextDecoder != "undefined" && /* @__PURE__ */ new TextDecoder();
  var tds = 0;
  try {
    td.decode(et, { stream: true });
    tds = 1;
  } catch (e) {
  }
  var dutf8 = function(d) {
    for (var r = "", i = 0; ; ) {
      var c = d[i++];
      var eb = (c > 127) + (c > 223) + (c > 239);
      if (i + eb > d.length)
        return { s: r, r: slc(d, i - 1) };
      if (!eb)
        r += String.fromCharCode(c);
      else if (eb == 3) {
        c = ((c & 15) << 18 | (d[i++] & 63) << 12 | (d[i++] & 63) << 6 | d[i++] & 63) - 65536, r += String.fromCharCode(55296 | c >> 10, 56320 | c & 1023);
      } else if (eb & 1)
        r += String.fromCharCode((c & 31) << 6 | d[i++] & 63);
      else
        r += String.fromCharCode((c & 15) << 12 | (d[i++] & 63) << 6 | d[i++] & 63);
    }
  };
  function strToU8(str, latin1) {
    if (latin1) {
      var ar_1 = new u8(str.length);
      for (var i = 0; i < str.length; ++i)
        ar_1[i] = str.charCodeAt(i);
      return ar_1;
    }
    if (te)
      return te.encode(str);
    var l = str.length;
    var ar = new u8(str.length + (str.length >> 1));
    var ai = 0;
    var w = function(v) {
      ar[ai++] = v;
    };
    for (var i = 0; i < l; ++i) {
      if (ai + 5 > ar.length) {
        var n = new u8(ai + 8 + (l - i << 1));
        n.set(ar);
        ar = n;
      }
      var c = str.charCodeAt(i);
      if (c < 128 || latin1)
        w(c);
      else if (c < 2048)
        w(192 | c >> 6), w(128 | c & 63);
      else if (c > 55295 && c < 57344)
        c = 65536 + (c & 1023 << 10) | str.charCodeAt(++i) & 1023, w(240 | c >> 18), w(128 | c >> 12 & 63), w(128 | c >> 6 & 63), w(128 | c & 63);
      else
        w(224 | c >> 12), w(128 | c >> 6 & 63), w(128 | c & 63);
    }
    return slc(ar, 0, ai);
  }
  function strFromU8(dat, latin1) {
    if (latin1) {
      var r = "";
      for (var i = 0; i < dat.length; i += 16384)
        r += String.fromCharCode.apply(null, dat.subarray(i, i + 16384));
      return r;
    } else if (td) {
      return td.decode(dat);
    } else {
      var _a2 = dutf8(dat), s = _a2.s, r = _a2.r;
      if (r.length)
        err(8);
      return s;
    }
  }
  var slzh = function(d, b) {
    return b + 30 + b2(d, b + 26) + b2(d, b + 28);
  };
  var zh = function(d, b, z) {
    var fnl = b2(d, b + 28), efl = b2(d, b + 30), fn = strFromU8(d.subarray(b + 46, b + 46 + fnl), !(b2(d, b + 8) & 2048)), es = b + 46 + fnl;
    var _a2 = z64hs(d, es, efl, z, b4(d, b + 20), b4(d, b + 24), b4(d, b + 42)), sc = _a2[0], su = _a2[1], off = _a2[2];
    return [b2(d, b + 10), sc, su, fn, es + efl + b2(d, b + 32), off];
  };
  var z64hs = function(d, b, l, z, sc, su, off) {
    var nsc = sc == 4294967295, nsu = su == 4294967295, noff = off == 4294967295, e = b + l;
    var nf = nsc + nsu + noff;
    if (z && nf) {
      for (; b + 4 < e; b += 4 + b2(d, b + 2)) {
        if (b2(d, b) == 1) {
          return [
            nsc ? b8(d, b + 4 + 8 * nsu) : sc,
            nsu ? b8(d, b + 4) : su,
            noff ? b8(d, b + 4 + 8 * (nsu + nsc)) : off,
            1
          ];
        }
      }
      if (z < 2)
        err(13);
    }
    return [sc, su, off, 0];
  };
  var exfl = function(ex) {
    var le = 0;
    if (ex) {
      for (var k in ex) {
        var l = ex[k].length;
        if (l > 65535)
          err(9);
        le += l + 4;
      }
    }
    return le;
  };
  var wzh = function(d, b, f, fn, u, c, ce, co) {
    var fl2 = fn.length, ex = f.extra, col = co && co.length;
    var exl = exfl(ex);
    wbytes(d, b, ce != null ? 33639248 : 67324752), b += 4;
    if (ce != null)
      d[b++] = 20, d[b++] = f.os;
    d[b] = 20, b += 2;
    d[b++] = f.flag << 1 | (c < 0 && 8), d[b++] = u && 8;
    d[b++] = f.compression & 255, d[b++] = f.compression >> 8;
    var dt = new Date(f.mtime == null ? Date.now() : f.mtime), y = dt.getFullYear() - 1980;
    if (y < 0 || y > 119)
      err(10);
    wbytes(d, b, y << 25 | dt.getMonth() + 1 << 21 | dt.getDate() << 16 | dt.getHours() << 11 | dt.getMinutes() << 5 | dt.getSeconds() >> 1), b += 4;
    if (c != -1) {
      wbytes(d, b, f.crc);
      wbytes(d, b + 4, c < 0 ? -c - 2 : c);
      wbytes(d, b + 8, f.size);
    }
    wbytes(d, b + 12, fl2);
    wbytes(d, b + 14, exl), b += 16;
    if (ce != null) {
      wbytes(d, b, col);
      wbytes(d, b + 6, f.attrs);
      wbytes(d, b + 10, ce), b += 14;
    }
    d.set(fn, b);
    b += fl2;
    if (exl) {
      for (var k in ex) {
        var exf = ex[k], l = exf.length;
        wbytes(d, b, +k);
        wbytes(d, b + 2, l);
        d.set(exf, b + 4), b += 4 + l;
      }
    }
    if (col)
      d.set(co, b), b += col;
    return b;
  };
  var wzf = function(o, b, c, d, e) {
    wbytes(o, b, 101010256);
    wbytes(o, b + 8, c);
    wbytes(o, b + 10, c);
    wbytes(o, b + 12, d);
    wbytes(o, b + 16, e);
  };
  function zip(data, opts, cb) {
    if (!cb)
      cb = opts, opts = {};
    if (typeof cb != "function")
      err(7);
    var r = {};
    fltn(data, "", r, opts);
    var k = Object.keys(r);
    var lft = k.length, o = 0, tot = 0;
    var slft = lft, files = new Array(lft);
    var term = [];
    var tAll = function() {
      for (var i2 = 0; i2 < term.length; ++i2)
        term[i2]();
    };
    var cbd = function(a, b) {
      mt(function() {
        cb(a, b);
      });
    };
    mt(function() {
      cbd = cb;
    });
    var cbf = function() {
      var out = new u8(tot + 22), oe = o, cdl = tot - o;
      tot = 0;
      for (var i2 = 0; i2 < slft; ++i2) {
        var f = files[i2];
        try {
          var l = f.c.length;
          wzh(out, tot, f, f.f, f.u, l);
          var badd = 30 + f.f.length + exfl(f.extra);
          var loc = tot + badd;
          out.set(f.c, loc);
          wzh(out, o, f, f.f, f.u, l, tot, f.m), o += 16 + badd + (f.m ? f.m.length : 0), tot = loc + l;
        } catch (e) {
          return cbd(e, null);
        }
      }
      wzf(out, o, files.length, cdl, oe);
      cbd(null, out);
    };
    if (!lft)
      cbf();
    var _loop_1 = function(i2) {
      var fn = k[i2];
      var _a2 = r[fn], file = _a2[0], p = _a2[1];
      var c = crc(), size = file.length;
      c.p(file);
      var f = strToU8(fn), s = f.length;
      var com = p.comment, m = com && strToU8(com), ms = m && m.length;
      var exl = exfl(p.extra);
      var compression = p.level == 0 ? 0 : 8;
      var cbl = function(e, d) {
        if (e) {
          tAll();
          cbd(e, null);
        } else {
          var l = d.length;
          files[i2] = mrg(p, {
            size,
            crc: c.d(),
            c: d,
            f,
            m,
            u: s != fn.length || m && com.length != ms,
            compression
          });
          o += 30 + s + exl + l;
          tot += 76 + 2 * (s + exl) + (ms || 0) + l;
          if (!--lft)
            cbf();
        }
      };
      if (s > 65535)
        cbl(err(11, 0, 1), null);
      if (!compression)
        cbl(null, file);
      else if (size < 16e4) {
        try {
          cbl(null, deflateSync(file, p));
        } catch (e) {
          cbl(e, null);
        }
      } else
        term.push(deflate(file, p, cbl));
    };
    for (var i = 0; i < slft; ++i) {
      _loop_1(i);
    }
    return tAll;
  }
  function zipSync(data, opts) {
    if (!opts)
      opts = {};
    var r = {};
    var files = [];
    fltn(data, "", r, opts);
    var o = 0;
    var tot = 0;
    for (var fn in r) {
      var _a2 = r[fn], file = _a2[0], p = _a2[1];
      var compression = p.level == 0 ? 0 : 8;
      var f = strToU8(fn), s = f.length;
      var com = p.comment, m = com && strToU8(com), ms = m && m.length;
      var exl = exfl(p.extra);
      if (s > 65535)
        err(11);
      var d = compression ? deflateSync(file, p) : file, l = d.length;
      var c = crc();
      c.p(file);
      files.push(mrg(p, {
        size: file.length,
        crc: c.d(),
        c: d,
        f,
        m,
        u: s != fn.length || m && com.length != ms,
        o,
        compression
      }));
      o += 30 + s + exl + l;
      tot += 76 + 2 * (s + exl) + (ms || 0) + l;
    }
    var out = new u8(tot + 22), oe = o, cdl = tot - o;
    for (var i = 0; i < files.length; ++i) {
      var f = files[i];
      wzh(out, f.o, f, f.f, f.u, f.c.length);
      var badd = 30 + f.f.length + exfl(f.extra);
      out.set(f.c, f.o + badd);
      wzh(out, o, f, f.f, f.u, f.c.length, f.o, f.m), o += 16 + badd + (f.m ? f.m.length : 0);
    }
    wzf(out, o, files.length, cdl, oe);
    return out;
  }
  var mt = typeof queueMicrotask == "function" ? queueMicrotask : typeof setTimeout == "function" ? setTimeout : function(fn) {
    fn();
  };
  function unzipSync(data, opts) {
    var files = {};
    var e = data.length - 22;
    for (; b4(data, e) != 101010256; --e) {
      if (!e || data.length - e > 65558)
        err(13);
    }
    ;
    var c = b2(data, e + 8);
    if (!c)
      return {};
    var o = b4(data, e + 16);
    var z = b4(data, e - 20) == 117853008;
    if (z) {
      var ze = b4(data, e - 12);
      z = b4(data, ze) == 101075792;
      if (z) {
        c = b4(data, ze + 32);
        o = b4(data, ze + 48);
      }
    }
    var fltr = opts && opts.filter;
    for (var i = 0; i < c; ++i) {
      var _a2 = zh(data, o, z), c_2 = _a2[0], sc = _a2[1], su = _a2[2], fn = _a2[3], no = _a2[4], off = _a2[5], b = slzh(data, off);
      o = no;
      if (!fltr || fltr({
        name: fn,
        size: sc,
        originalSize: su,
        compression: c_2
      })) {
        if (!c_2)
          files[fn] = slc(data, b, b + sc);
        else if (c_2 == 8)
          files[fn] = inflateSync(data.subarray(b, b + sc), { out: new u8(su) });
        else
          err(14, "unknown compression type " + c_2);
      }
    }
    return files;
  }

  // engine/src/eln.mjs
  var jsonBytes = (value) => strToU8(JSON.stringify(value, null, 2));
  var hasType = (node5, type) => [node5?.["@type"]].flat().includes(type);
  var safeName = (value) => String(value || "attachment.bin").replace(/[\\/\x00-\x1f\x7f]/g, "_").slice(0, 180);
  var fileId = (value) => "./" + value.split("/").map(encodeURIComponent).join("/");
  var supported = /\.(jpe?g|png|webp|csv|pdf|txt|md|xlsx|docx|pptx|json|zip)$/i;
  function validPath(value) {
    check(typeof value === "string" && value.length <= 1e3 && !value.startsWith("/") && !value.includes("\\") && !/[\x00-\x1f\x7f]/.test(value) && !value.split("/").some((part3) => part3 === "." || part3 === "..") && !/^[a-z]:/i.test(value), "ELN \u8DEF\u5F84\u65E0\u6548\u3002");
    return value;
  }
  function unpackEln(bytes) {
    check(bytes instanceof Uint8Array && bytes.length <= 128 * 1048576, "ELN \u538B\u7F29\u5305\u6700\u5927 128 MB\u3002");
    let count = 0, total = 0;
    const seen = /* @__PURE__ */ new Set();
    const files = unzipSync(bytes, { filter: (file) => {
      validPath(file.name);
      check(!seen.has(file.name), "ELN \u5305\u542B\u91CD\u590D\u8DEF\u5F84\u3002");
      seen.add(file.name);
      count++;
      total += file.originalSize;
      check(count <= 5e3 && total <= 256 * 1048576 && file.originalSize <= 32 * 1048576, "ELN \u6587\u4EF6\u6570\u91CF\u6216\u5C55\u5F00\u5927\u5C0F\u8D85\u9650\u3002");
      return !file.name.endsWith("/");
    } });
    const names = Object.keys(files), folders = new Set(names.map((name) => name.split("/")[0]));
    check(folders.size === 1 && names.every((name) => name.includes("/")), "ELN \u5FC5\u987B\u53EA\u6709\u4E00\u4E2A\u9876\u5C42\u76EE\u5F55\u3002");
    const folder = [...folders][0];
    check(files[folder + "/ro-crate-metadata.json"], "ELN \u7F3A\u5C11 ro-crate-metadata.json\u3002");
    return { folder, files };
  }
  async function encodeEln(archives, blobs, createdAt = (/* @__PURE__ */ new Date()).toISOString()) {
    check(Array.isArray(archives) && archives.length > 0 && archives.length <= 200, "\u4E00\u6B21\u5BFC\u51FA 1\u2013200 \u6761\u5B9E\u9A8C\u3002");
    const folder = "ColorLens-" + createdAt.replace(/[^0-9]/g, "").slice(0, 14), files = {}, graph = [{ "@id": "ro-crate-metadata.json", "@type": "CreativeWork", about: { "@id": "./" }, conformsTo: { "@id": "https://w3id.org/ro/crate/1.1" }, sdPublisher: { "@id": "#colorlens" } }, { "@id": "./", "@type": "Dataset", name: "\u955C\u6790\u5B9E\u9A8C\u8BB0\u5F55", description: "\u7528\u6237\u4E3B\u52A8\u5BFC\u51FA\u7684\u79C1\u4EBA\u5B9E\u9A8C\u8D44\u6599\uFF1B\u4E0D\u542B\u8D26\u53F7\u51ED\u636E\uFF0C\u4E0D\u6539\u53D8\u539F\u59CB\u8D44\u6599\u4F7F\u7528\u6743\u9650\u3002", datePublished: createdAt, license: { "@id": "#rights" }, hasPart: [] }, { "@id": "#colorlens", "@type": "Organization", name: "\u955C\u6790 ColorLens", url: "https://ly070326.cn/" }, { "@id": "#rights", "@type": "CreativeWork", name: "\u539F\u6709\u8D44\u6599\u6743\u9650\u4FDD\u6301\u4E0D\u53D8", description: "\u5BFC\u51FA\u4E0D\u6388\u4E88\u989D\u5916\u4F7F\u7528\u8BB8\u53EF\uFF1B\u8BF7\u5411\u8D44\u6599\u6743\u5229\u4EBA\u786E\u8BA4\u3002" }];
    let total = 0;
    const ids = /* @__PURE__ */ new Set();
    async function addFile(relative, bytes2, mime) {
      check(bytes2 instanceof Uint8Array, "ELN \u6587\u4EF6\u5185\u5BB9\u65E0\u6548\u3002");
      total += bytes2.length;
      check(total <= 256 * 1048576, "ELN \u5C55\u5F00\u8D85\u8FC7 256 MB\u3002");
      const id = fileId(relative);
      files[folder + "/" + relative] = bytes2;
      graph.push({ "@id": id, "@type": "File", name: relative.split("/").at(-1), encodingFormat: mime, contentSize: String(bytes2.length), sha256: await sha(bytes2) });
      return { "@id": id };
    }
    for (const archive of archives) {
      const entry = archive?.entry;
      check(entry && /^[a-f0-9]{32}$/.test(entry.id) && !ids.has(entry.id) && Array.isArray(entry.attachments), "ELN \u5B9E\u9A8C\u7F16\u53F7\u6216\u9644\u4EF6\u7ED3\u6784\u65E0\u6548\u3002");
      ids.add(entry.id);
      const relative = "experiments/" + entry.id, dataset = { "@id": fileId(relative) + "/", "@type": "Dataset", name: entry.data.title, identifier: entry.id, dateCreated: entry.created_at, dateModified: entry.updated_at, keywords: (entry.data.tags || []).join(","), text: "", hasPart: [] }, mapping = [];
      graph[1].hasPart.push({ "@id": dataset["@id"] });
      graph.push(dataset);
      if (entry.data.operator) {
        const person = "#operator-" + entry.id;
        graph.push({ "@id": person, "@type": "Person", name: entry.data.operator });
        dataset.author = { "@id": person };
      }
      for (const attachment of entry.attachments) {
        const bytes2 = blobs[attachment.sha256];
        check(bytes2 && bytes2.length === attachment.size && await sha(bytes2) === attachment.sha256, "ELN \u5BFC\u51FA\u9644\u4EF6\u6821\u9A8C\u5931\u8D25\u3002");
        const attachmentPath = relative + "/attachments/" + attachment.id + "-" + safeName(attachment.filename);
        dataset.hasPart.push(await addFile(attachmentPath, bytes2, "application/octet-stream"));
        mapping.push({ id: attachment.id, path: attachmentPath, sha256: attachment.sha256, size: attachment.size });
      }
      dataset.text = ["title", "purpose", "materials", "procedure", "results", "discussion", "body"].map((key) => "<section><h2>" + escapeHtml({ title: "\u6807\u9898", purpose: "\u76EE\u7684", materials: "\u6750\u6599", procedure: "\u6B65\u9AA4", results: "\u7ED3\u679C", discussion: "\u8BA8\u8BBA", body: "\u6B63\u6587" }[key]) + "</h2><pre>" + escapeHtml(entry.data[key] || "") + "</pre></section>").join("\n");
      dataset.hasPart.push(await addFile(relative + "/record.json", jsonBytes({ schema: "colorlens-eln-record-1", archive, attachments: mapping }), "application/json"));
      dataset.hasPart.push(await addFile(relative + "/index.html", strToU8('<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src &#39;none&#39;; style-src &#39;unsafe-inline&#39;"><title>' + escapeHtml(entry.data.title) + "</title><body>" + dataset.text + "</body></html>"), "text/html"));
    }
    files[folder + "/ro-crate-metadata.json"] = jsonBytes({ "@context": "https://w3id.org/ro/crate/1.1/context", "@graph": graph });
    const bytes = zipSync(files, { level: 1 });
    check(bytes.length <= 128 * 1048576, "ELN \u538B\u7F29\u540E\u8D85\u8FC7 128 MB\u3002");
    return { bytes, filename: folder + ".eln" };
  }
  async function decodeEln(bytes) {
    const { folder, files } = unpackEln(bytes), metadata = JSON.parse(strFromU8(files[folder + "/ro-crate-metadata.json"]));
    check(typeof metadata["@context"] === "string" && /^https:\/\/w3id.org\/ro\/crate\/1\.[123]\/context$/.test(metadata["@context"]), "\u76EE\u524D\u4EC5\u5BFC\u5165 RO-Crate 1.1\u20131.3 \u57FA\u7840\u4E0A\u4E0B\u6587\uFF0C\u4E0D\u8054\u7F51\u5C55\u5F00\u81EA\u5B9A\u4E49 JSON-LD\u3002");
    const graph = metadata["@graph"];
    check(Array.isArray(graph) && graph.length <= 5e3, "ELN \u56FE\u7ED3\u6784\u65E0\u6548\u3002");
    const nodes = /* @__PURE__ */ new Map();
    for (const node5 of graph) {
      check(node5 && typeof node5["@id"] === "string" && !nodes.has(node5["@id"]), "ELN \u8282\u70B9\u7F16\u53F7\u7F3A\u5931\u6216\u91CD\u590D\u3002");
      nodes.set(node5["@id"], node5);
    }
    const root = nodes.get("./"), descriptor = nodes.get("ro-crate-metadata.json");
    check(hasType(root, "Dataset") && hasType(descriptor, "CreativeWork") && descriptor.about?.["@id"] === "./", "ELN \u6839\u76EE\u5F55\u6216\u5143\u6570\u636E\u63CF\u8FF0\u65E0\u6548\u3002");
    check(/^https:\/\/w3id.org\/ro\/crate\/1\.[123]$/.test(descriptor.conformsTo?.["@id"] || ""), "ELN \u7F3A\u5C11 RO-Crate \u7248\u672C\u58F0\u660E\u3002");
    const warnings = [], verified = /* @__PURE__ */ new Map();
    function relative(id) {
      check(typeof id === "string" && !/^[a-z][a-z0-9+.-]*:|^\//i.test(id), "\u4E0D\u81EA\u52A8\u4E0B\u8F7D ELN \u5916\u90E8\u8D44\u6E90\u3002");
      const stripped = id.startsWith("./") ? id.slice(2) : id;
      let decoded;
      try {
        decoded = stripped.split("/").map((part3) => {
          const value = decodeURIComponent(part3);
          check(!value.includes("/") && !value.includes("\\"), "ELN \u7F16\u7801\u8DEF\u5F84\u65E0\u6548\u3002");
          return value;
        }).join("/");
      } catch {
        check(false, "ELN \u7F16\u7801\u8DEF\u5F84\u65E0\u6548\u3002");
      }
      return validPath(decoded);
    }
    for (const node5 of graph.filter((node6) => hasType(node6, "File"))) {
      const pathname = relative(node5["@id"]), content = files[folder + "/" + pathname];
      check(content, "ELN \u7F3A\u5C11\u5F15\u7528\u7684\u672C\u5730\u6587\u4EF6\u3002");
      check(node5.contentSize === void 0 || String(content.length) === node5.contentSize, "ELN \u6587\u4EF6\u957F\u5EA6\u4E0D\u7B26\u3002");
      const digest = await sha(content);
      check(node5.sha256 === void 0 || typeof node5.sha256 === "string" && digest === node5.sha256.toLowerCase(), "ELN \u6587\u4EF6 SHA-256 \u4E0D\u7B26\u3002");
      if (node5.sha256 === void 0) warnings.push("\u90E8\u5206\u5916\u90E8\u6587\u4EF6\u6CA1\u6709 SHA-256\uFF0C\u53EA\u80FD\u68C0\u67E5\u5305\u7ED3\u6784\u548C\u5B9E\u9645\u5927\u5C0F\u3002");
      verified.set(node5["@id"], { pathname, content, digest, node: node5 });
    }
    if (files[folder + "/ro-crate-metadata.json.minisig"]) warnings.push("\u5305\u5185\u5B58\u5728\u7B7E\u540D\uFF0C\u672C\u7248\u4E0D\u9A8C\u8BC1 minisign\uFF0C\u4E5F\u4E0D\u58F0\u79F0\u6765\u6E90\u771F\u5B9E\u3002");
    check(Array.isArray(root.hasPart) && root.hasPart.length > 0 && root.hasPart.length <= 200, "ELN \u6839\u76EE\u5F55\u987B\u76F4\u63A5\u5217\u51FA 1\u2013200 \u4EFD\u53EF\u5BFC\u5165 Dataset\u3002");
    const sources = [], blobs = {}, seenDatasets = /* @__PURE__ */ new Set();
    for (const reference of root.hasPart) {
      let collect = function(node5) {
        check(node5 && !visited.has(node5["@id"]), "ELN \u5F15\u7528\u5FAA\u73AF\u6216\u7F3A\u5931\u8282\u70B9\u3002");
        visited.add(node5["@id"]);
        check(visited.size <= 5e3, "ELN \u5F15\u7528\u8FC7\u591A\u3002");
        for (const part3 of node5.hasPart || []) {
          const child = nodes.get(part3["@id"]);
          check(child, "ELN \u5F15\u7528\u4E0D\u5B58\u5728\u3002");
          if (hasType(child, "File")) {
            check(verified.has(child["@id"]), "ELN \u9644\u4EF6\u672A\u6821\u9A8C\u3002");
            if (!members.some((item) => item.node["@id"] === child["@id"])) members.push(verified.get(child["@id"]));
          } else if (hasType(child, "Dataset")) collect(child);
        }
      };
      const dataset = nodes.get(reference["@id"]);
      check(hasType(dataset, "Dataset") && !seenDatasets.has(dataset["@id"]), "ELN \u53EA\u80FD\u5BFC\u5165\u6839\u76EE\u5F55\u76F4\u63A5\u5217\u51FA\u7684\u4E0D\u91CD\u590D Dataset\u3002");
      seenDatasets.add(dataset["@id"]);
      const members = [], visited = /* @__PURE__ */ new Set();
      collect(dataset);
      let native;
      for (const member of members.filter((item) => item.pathname.endsWith("/record.json"))) {
        try {
          const candidate = JSON.parse(strFromU8(member.content));
          if (candidate.schema === "colorlens-eln-record-1") native = candidate;
        } catch {
          check(false, "ELN record.json \u65E0\u6548\u3002");
        }
      }
      if (native) {
        check(native.archive?.entry?.data && Array.isArray(native.archive.entry.attachments) && Array.isArray(native.attachments), "\u955C\u6790 ELN \u539F\u751F\u8BB0\u5F55\u7ED3\u6784\u65E0\u6548\u3002");
        check(native.attachments.length === native.archive.entry.attachments.length, "ELN \u539F\u751F\u9644\u4EF6\u6E05\u5355\u4E0D\u4E00\u81F4\u3002");
        const used = /* @__PURE__ */ new Set();
        for (const attachment of native.archive.entry.attachments) {
          const mapping = native.attachments.find((item) => item.id === attachment.id);
          check(mapping && !used.has(attachment.id), "ELN \u539F\u751F\u9644\u4EF6\u6620\u5C04\u65E0\u6548\u3002");
          used.add(attachment.id);
          const file = members.find((item) => item.pathname === mapping.path);
          check(file && file.digest === attachment.sha256 && file.content.length === attachment.size && mapping.sha256 === attachment.sha256 && mapping.size === attachment.size, "ELN \u539F\u751F\u9644\u4EF6\u5B8C\u6574\u6027\u5931\u8D25\u3002");
          blobs[attachment.sha256] = file.content;
        }
        sources.push(native.archive);
      } else {
        check(typeof dataset.name === "string" && dataset.name.length <= 200 && typeof (dataset.text ?? "") === "string" && (dataset.text ?? "").length <= 1e5, "\u5916\u90E8 ELN \u540D\u79F0\u6216\u6587\u5B57\u8FC7\u957F\u3002");
        const attachments = [];
        for (const [index, member] of members.entries()) {
          check(member.content.length > 0 && member.content.length <= 20 * 1048576, "\u5916\u90E8 ELN \u9644\u4EF6\u987B\u4E3A 1 \u5B57\u8282\u81F3 20 MB\u3002");
          let content = member.content, filename = safeName(member.node.name || member.pathname.split("/").at(-1));
          if (!supported.test(filename)) {
            content = zipSync({ [filename]: content }, { level: 1 });
            filename += ".zip";
            warnings.push("\u4E0D\u652F\u6301\u76F4\u63A5\u4E0A\u4F20\u7684\u539F\u6587\u4EF6\u7C7B\u578B\u5DF2\u65E0\u635F\u5C01\u88C5\u4E3A\u5355\u6587\u4EF6 ZIP\u3002");
          }
          const digest = await sha(content), id = String(index + 1).padStart(32, "0");
          blobs[digest] = content;
          attachments.push({ id, filename, size: content.length, sha256: digest });
        }
        check(attachments.length < 100, "\u5355\u4EFD\u5916\u90E8 ELN \u9644\u4EF6\u8FC7\u591A\u3002");
        sources.push({ entry: { id: "external-" + sources.length, data: { title: dataset.name, body: dataset.text ?? "", discussion: "\u6765\u81EA\u5916\u90E8 .eln\u3002\u539F\u59CB HTML \u4EC5\u4F5C\u4E3A\u6587\u5B57\u4FDD\u7559\uFF0C\u4E0D\u6267\u884C\u811A\u672C\u3001\u4E0D\u52A0\u8F7D\u5916\u94FE\uFF1B\u5BFC\u5165\u4E0D\u662F\u53EF\u4FE1\u7B7E\u7F72\u6216\u539F\u751F\u5386\u53F2\u6062\u590D\u3002", tags: typeof dataset.keywords === "string" ? dataset.keywords.split(",").map((tag3) => tag3.trim()).filter(Boolean).slice(0, 12) : [] }, attachments, events: [], analyses: [] }, external_eln: { dataset, metadata } });
        warnings.push("\u5916\u90E8 Dataset \u6309\u57FA\u7840\u6587\u5B57\u4E0E\u672C\u5730\u6587\u4EF6\u5BFC\u5165\u65B0\u526F\u672C\uFF1B\u81EA\u5B9A\u4E49\u5B57\u6BB5\u4FDD\u5B58\u5728\u6765\u6E90 JSON\uFF0C\u4E0D\u4F2A\u88C5\u4E3A\u955C\u6790\u539F\u751F\u5386\u53F2\u3002");
      }
    }
    return { sources, blobs, warnings: [...new Set(warnings)] };
  }

  // engine/web/archives.mjs
  async function zipFiles(files, filename, level = 1) {
    const hashes = {};
    let size = 0;
    for (const [name, bytes2] of Object.entries(files)) {
      size += bytes2.length;
      if (size > 256 * 1048576) throw new Error("\u5907\u4EFD\u5C55\u5F00\u8D85\u8FC7 256 MB\uFF0C\u8BF7\u6309\u5355\u6761\u5B9E\u9A8C\u5BFC\u51FA\u3002");
      hashes[name] = await sha(bytes2);
    }
    files["manifest.json"] = strToU8(JSON.stringify({ schema: "colorlens-cloud-1", files: hashes }));
    const bytes = await new Promise((resolve, reject) => zip(files, { level }, (error, result) => error ? reject(error) : resolve(result)));
    if (bytes.length > 128 * 1048576) throw new Error("\u5907\u4EFD\u8D85\u8FC7 128 MB\uFF0C\u8BF7\u5206\u6B21\u5BFC\u51FA\u3002");
    saveBlob(new Blob([bytes], { type: "application/zip" }), filename);
  }
  var csvCell = (value) => {
    const raw = String(value ?? "");
    const safe2 = typeof value === "string" && /^[\t\r\n ]*[=+@-]/.test(raw) ? "'" + raw : raw;
    return `"${safe2.replaceAll('"', '""')}"`;
  };
  function tableCsv(rows2) {
    if (!rows2.length) return "";
    const keys = Object.keys(rows2[0]);
    return "\uFEFF" + [keys.map(csvCell).join(","), ...rows2.map((row) => keys.map((key) => csvCell(typeof row[key] === "object" ? JSON.stringify(row[key]) : row[key])).join(","))].join("\r\n");
  }
  async function analysisFiles(record, readAttachment = getBytes) {
    const files = { "analysis.json": strToU8(JSON.stringify(record, null, 2)) };
    if (record.analysis_type === "instrument") {
      files["input.csv"] = strToU8(record.instrument_input.csv);
      files["processed.csv"] = strToU8(tableCsv(record.result.rows));
      files["groups.csv"] = strToU8(tableCsv(record.result.groups));
      if (record.result.measurement === "qpcr" && record.instrument_input.standards_csv) files["standards.csv"] = strToU8(record.instrument_input.standards_csv);
      if (record.result.input_type === "multi_ct") {
        files["reference-config.csv"] = strToU8(record.instrument_input.reference_genes_csv);
        files["gene-ct.csv"] = strToU8(tableCsv(record.result.gene_rows));
        files["gene-summary.csv"] = strToU8(tableCsv(record.result.gene_summary));
        files["reference-summary.csv"] = strToU8(tableCsv(record.result.reference_summary));
      }
      if (record.result.measurement === "elisa") {
        files["standards.csv"] = strToU8(tableCsv(record.result.curve.points));
        files["curve.json"] = strToU8(JSON.stringify({ algorithm: record.result.algorithm, formula: record.result.formula, unit: record.result.unit, curve: record.result.curve }, null, 2));
      }
    } else {
      files["results.csv"] = strToU8(tableCsv(record.result.results));
      if (record.photo_input?.sample_setup) {
        const samples = record.photo_input.sample_setup.map((row) => ({ ...row, group: row.group ?? "" }));
        files["samples.csv"] = strToU8(tableCsv(samples));
      }
      files["matrix.csv"] = strToU8(record.result.matrix.map((row) => row.map(csvCell).join(",")).join("\r\n"));
      const original = await readAttachment(record.original_attachment_id);
      if (await sha(original) !== record.result.image.sha256) throw new Error("\u539F\u56FE\u54C8\u5E0C\u6821\u9A8C\u5931\u8D25\uFF0C\u5BFC\u51FA\u5DF2\u505C\u6B62\u3002");
      files["original." + record.result.image.filename.split(".").at(-1).toLowerCase()] = original;
      if (record.annotated_attachment_id) files["annotated.png"] = await readAttachment(record.annotated_attachment_id);
      if (record.result.comparison) {
        const comparison = record.result.comparison;
        const reference = await readAttachment(record.reference_attachment_id);
        if (await sha(reference) !== comparison.reference_image.sha256) throw new Error("\u53C2\u8003\u539F\u56FE\u54C8\u5E0C\u6821\u9A8C\u5931\u8D25\uFF0C\u5BFC\u51FA\u5DF2\u505C\u6B62\u3002");
        files["reference." + comparison.reference_image.filename.split(".").at(-1).toLowerCase()] = reference;
        files["reference-results.csv"] = strToU8(tableCsv(comparison.reference_rows));
        files["comparison.csv"] = strToU8(tableCsv(comparison.pairs));
      }
    }
    return files;
  }
  async function downloadAnalysis(id, filename = "ColorLens-analysis-" + id + ".zip") {
    const record = await request("/api/restore", { id });
    await zipFiles(await analysisFiles(record), filename);
  }
  async function downloadNotebook(id, filename, status = () => {
  }) {
    const entries = id ? [await request("/api/notebook/entry/" + id)] : (await request("/api/notebook/backup-index")).entries;
    const files = {}, archives = [];
    for (const [index, entry] of entries.entries()) {
      status(`\u6B63\u5728\u6821\u9A8C\u5E76\u5BFC\u51FA ${index + 1}/${entries.length} \u6761\u5B9E\u9A8C\u2026`);
      const archive = await request("/api/notebook/archive/" + entry.id);
      archives.push(archive);
      for (const attachment of entry.attachments) {
        if (files["blobs/" + attachment.sha256]) continue;
        const bytes = await getBytes(attachment.id);
        if (bytes.length !== attachment.size || await sha(bytes) !== attachment.sha256) throw new Error("\u9644\u4EF6\u6821\u9A8C\u5931\u8D25\uFF1A" + attachment.filename);
        files["blobs/" + attachment.sha256] = bytes;
      }
    }
    files["archive.json"] = strToU8(JSON.stringify({ schema: "colorlens-cloud-1", created_at: (/* @__PURE__ */ new Date()).toISOString(), archives }));
    files["README.txt"] = strToU8("\u955C\u6790 Windows V2.5.0 \u4E2A\u4EBA\u5B9E\u9A8C\u5907\u4EFD\u3002archive.json \u5305\u542B\u7B14\u8BB0\u3001\u5206\u6790\u4E0E\u4FEE\u6539\u5386\u53F2\uFF1Bblobs \u5305\u542B\u539F\u4EF6\u3002\u5BFC\u5165\u65F6\u5EFA\u7ACB\u65B0\u526F\u672C\uFF0C\u539F\u5386\u53F2\u548C\u5206\u6790\u4F5C\u4E3A\u6765\u6E90\u9644\u4EF6\u4FDD\u7559\uFF0C\u4E0D\u8986\u76D6\u73B0\u6709\u8BB0\u5F55\u3002\u52FF\u516C\u5F00\u6B64 ZIP\u3002SHA-256 \u4E0D\u662F\u7535\u5B50\u7B7E\u540D\u3002");
    await zipFiles(files, filename || "ColorLens-lab-backup.zip");
  }
  function unpack(bytes) {
    let count = 0, total = 0;
    const files = unzipSync(bytes, { filter: (file) => {
      count++;
      total += file.originalSize;
      if (count > 5e3 || total > 256 * 1048576 || file.originalSize > 32 * 1048576 || !file.name || file.name.startsWith("/") || file.name.includes("\\") || file.name.split("/").some((part3) => part3 === ".." || part3 === ".") || file.name.includes("\0")) throw new Error("\u5907\u4EFD\u6587\u4EF6\u8DEF\u5F84\u3001\u6570\u91CF\u6216\u89E3\u538B\u5927\u5C0F\u65E0\u6548\u3002");
      return true;
    } });
    return files;
  }
  async function importBackup(bytes, status = () => {
  }) {
    if (bytes.length > 128 * 1048576) throw new Error("\u8BF7\u9009\u62E9 128 MB \u4EE5\u5185\u7684\u5907\u4EFD ZIP\u3002");
    const files = unpack(bytes);
    const manifest = JSON.parse(strFromU8(files["manifest.json"] || new Uint8Array()));
    if (!manifest.files || Object.keys(manifest.files).length > 5e3) throw new Error("\u5907\u4EFD\u6821\u9A8C\u6E05\u5355\u65E0\u6548\u3002");
    for (const [name, hash] of Object.entries(manifest.files)) if (!files[name] || await sha(files[name]) !== hash) throw new Error("\u5907\u4EFD\u6587\u4EF6\u5B8C\u6574\u6027\u6821\u9A8C\u5931\u8D25\uFF1A" + name);
    let sources;
    if (files["archive.json"] && manifest.files["archive.json"]) {
      const archive = JSON.parse(strFromU8(files["archive.json"]));
      if (archive.schema !== "colorlens-cloud-1" || !Array.isArray(archive.archives)) throw new Error("\u8BF7\u4F7F\u7528\u955C\u6790\u4E2A\u4EBA\u5B9E\u9A8C\u5907\u4EFD ZIP\u3002");
      sources = archive.archives;
    } else if (files["notebook.json"] && manifest.files["notebook.json"]) {
      const archive = JSON.parse(strFromU8(files["notebook.json"]));
      if (archive.schema !== "colorlens-notebook-1" || !Array.isArray(archive.tables?.entries)) throw new Error("\u4E0D\u662F\u955C\u6790 V0.3 \u5907\u4EFD\u3002");
      const tables = archive.tables;
      sources = tables.entries.map((entry) => ({ entry: { ...entry, data: typeof entry.data === "string" ? JSON.parse(entry.data) : entry.data, attachments: tables.attachments.filter((item) => item.entry_id === entry.id), events: tables.events.filter((item) => item.entry_id === entry.id), analyses: tables.analyses.filter((item) => item.entry_id === entry.id) }, revisions: tables.revisions.filter((item) => item.entry_id === entry.id), source_files: Object.keys(files).filter((name) => name.startsWith("analyses/") && tables.analyses.some((item) => item.entry_id === entry.id && name.startsWith("analyses/" + item.record_id + "/"))).map((name) => ({ name, sha256: manifest.files[name] })) }));
    } else throw new Error("\u5907\u4EFD\u7F3A\u5C11\u53D7\u6821\u9A8C\u7684\u8D44\u6599\u7D22\u5F15\u3002");
    return importSources(sources, files, manifest.files, status);
  }
  async function importSources(sources, files, hashes, status) {
    if (sources.length > 200) throw new Error("\u4E00\u6B21\u6700\u591A\u5BFC\u5165 200 \u6761\u5B9E\u9A8C\uFF0C\u8BF7\u5206\u6B21\u5BFC\u51FA\u3002");
    let imported = 0;
    for (const source of sources) {
      const original = source.entry;
      if (!original?.data || !Array.isArray(original.attachments)) throw new Error("\u5907\u4EFD\u8BB0\u5F55\u7ED3\u6784\u65E0\u6548\u3002");
      const filename = "\u5BFC\u5165\u6765\u6E90-" + original.id + ".json";
      const provenance = strToU8(JSON.stringify(source, null, 2));
      if (provenance.length > 20 * 1048576) throw new Error("\u6765\u6E90\u5386\u53F2\u8D85\u8FC7\u5355\u9644\u4EF6\u4E0A\u9650\uFF0C\u8BF7\u62C6\u5206\u5907\u4EFD\u3002");
      for (const attachment of original.attachments) if (!files["blobs/" + attachment.sha256] || !hashes["blobs/" + attachment.sha256]) throw new Error("\u5907\u4EFD\u7F3A\u5931\u53D7\u6821\u9A8C\u9644\u4EF6\uFF1A" + attachment.filename);
      const sourceFiles = source.source_files || [];
      for (const file of sourceFiles) if (!file.sha256 || !hashes[file.name] || hashes[file.name] !== file.sha256 || !files[file.name]) throw new Error("\u6765\u6E90\u5206\u6790\u6587\u4EF6\u672A\u901A\u8FC7\u6E05\u5355\u6821\u9A8C\u3002");
      if (original.attachments.length + sourceFiles.length + 1 > 100) throw new Error("\u8BE5\u6761\u5BFC\u5165\u8D44\u6599\u8D85\u8FC7 100 \u4E2A\u9644\u4EF6\uFF0C\u8BF7\u62C6\u5206\u8D44\u6599\u5305\u3002");
      status(`\u6B63\u5728\u5BFC\u5165 ${imported + 1}/${sources.length}\uFF1A${original.data.title}\u3002\u5931\u8D25\u65F6\u5DF2\u5BFC\u5165\u526F\u672C\u4F1A\u4FDD\u7559\uFF0C\u8BF7\u52FF\u76F2\u76EE\u91CD\u590D\u5BFC\u5165\u3002`);
      const data = { ...original.data, status: "draft", body: "\u5BFC\u5165\u8FDB\u884C\u4E2D\uFF1B\u6765\u6E90\u8BB0\u5F55 " + original.id + "\u3002\u5B8C\u6574\u5386\u53F2\u5C06\u5728\u6765\u6E90\u9644\u4EF6\u4FDD\u7559\u3002", body_format: void 0, event_draft: "" };
      let entry = await request("/api/notebook/create", { data });
      const mapping = /* @__PURE__ */ new Map();
      for (const attachment of original.attachments) {
        const uploaded2 = await uploadFile(entry, attachment.filename, files["blobs/" + attachment.sha256]);
        entry = uploaded2.entry;
        mapping.set(attachment.id, uploaded2.file.id);
      }
      for (const file of sourceFiles) {
        const uploaded2 = await uploadFile(entry, "\u6765\u6E90\u5206\u6790-" + file.name.replaceAll("/", "-"), files[file.name]);
        entry = uploaded2.entry;
      }
      const uploaded = await uploadFile(entry, filename, provenance);
      entry = uploaded.entry;
      const body = original.data.body_format === "inline-images-v1" ? original.data.body.replace(/\[\[colorlens-image:([a-f0-9]{32})\]\]/g, (_, id) => {
        if (!mapping.has(id)) throw new Error("\u6765\u6E90\u6B63\u6587\u56FE\u7247\u7F3A\u5931\u3002");
        return `[[colorlens-image:${mapping.get(id)}]]`;
      }) : original.data.body;
      const timeline = (original.events || []).map((event) => `${event.created_at} ${event.text}`).join("\n");
      entry = await request("/api/notebook/save", { id: entry.id, revision: entry.revision, data: { ...original.data, template_binding: entry.data.template_binding, body, status: "draft", event_draft: "", discussion: (original.data.discussion || "") + (timeline ? "\n\n\u3010\u5BFC\u5165\u7684\u539F\u59CB\u8FC7\u7A0B\u65F6\u95F4\u7EBF\u3011\n" + timeline : "") } });
      imported++;
    }
    return { imported, skipped: 0 };
  }
  async function downloadEln(id, status = () => {
  }) {
    const entries = id ? [await request("/api/notebook/entry/" + id)] : (await request("/api/notebook/backup-index")).entries, archives = [], blobs = {};
    for (const [index, entry] of entries.entries()) {
      status(`\u6B63\u5728\u51C6\u5907 ELN ${index + 1}/${entries.length}\u2026`);
      const archive = await request("/api/notebook/archive/" + entry.id);
      archives.push(archive);
      for (const attachment of archive.entry.attachments) if (!blobs[attachment.sha256]) blobs[attachment.sha256] = await getBytes(attachment.id);
    }
    const output = await encodeEln(archives, blobs);
    saveBlob(new Blob([output.bytes], { type: "application/vnd.eln+zip" }), output.filename);
  }
  async function inspectEln(bytes) {
    return decodeEln(bytes);
  }
  async function importEln(inspected, status = () => {
  }) {
    const files = {}, hashes = {};
    for (const [digest, bytes] of Object.entries(inspected.blobs)) {
      files["blobs/" + digest] = bytes;
      hashes["blobs/" + digest] = digest;
    }
    return importSources(inspected.sources, files, hashes, status);
  }

  // engine/src/roi-geometry.mjs
  var maxRegionVertices = 128;
  function validRegion(roi, width, height) {
    if (!roi || !["x", "y", "w", "h"].every((key) => Number.isSafeInteger(roi[key])) || roi.x < 0 || roi.y < 0 || roi.w < 1 || roi.h < 1 || roi.x + roi.w > width || roi.y + roi.h > height) return false;
    if (roi.shape === void 0 || roi.shape === "rectangle") return true;
    if (roi.shape === "circle") return roi.w === roi.h;
    if (!["polygon", "freehand"].includes(roi.shape) || !Array.isArray(roi.points) || roi.points.length < 3 || roi.points.length > maxRegionVertices) return false;
    if (!roi.points.every((point) => Array.isArray(point) && point.length === 2 && Number.isSafeInteger(point[0]) && Number.isSafeInteger(point[1]) && point[0] >= 0 && point[0] <= roi.w && point[1] >= 0 && point[1] <= roi.h)) return false;
    const [originX, originY] = roi.points[0];
    const direction = roi.points.find(([x, y]) => x !== originX || y !== originY);
    return Boolean(direction && roi.points.some(([x, y]) => (direction[0] - originX) * (y - originY) !== (direction[1] - originY) * (x - originX)));
  }
  function insetRegion({ x, y, w, h }, inset) {
    const dx = Math.floor(w * inset), dy = Math.floor(h * inset);
    return { x: x + dx, y: y + dy, w: w - 2 * dx, h: h - 2 * dy };
  }
  function traceRegion(context, roi, frame = roi) {
    context.beginPath();
    if (roi.shape === "circle") {
      context.ellipse(frame.x + frame.w / 2, frame.y + frame.h / 2, frame.w / 2, frame.h / 2, 0, 0, Math.PI * 2);
    } else if (roi.shape === "polygon" || roi.shape === "freehand") {
      for (const [x, y] of roi.points) context.lineTo(frame.x + x * frame.w / roi.w, frame.y + y * frame.h / roi.h);
      context.closePath();
    } else {
      context.rect(frame.x, frame.y, frame.w, frame.h);
    }
  }
  function horizontalCrossings(roi, frame, y) {
    if (roi.shape === "circle") {
      const vertical = (y - frame.y) * 2 / frame.h - 1;
      const radius = frame.w / 2 * Math.sqrt(Math.max(0, 1 - vertical ** 2));
      return [frame.x + frame.w / 2 - radius, frame.x + frame.w / 2 + radius];
    }
    const localY = (y - frame.y) * roi.h / frame.h;
    const intersections = [];
    let previous = roi.points.at(-1);
    for (const next of roi.points) {
      if (previous[1] > localY !== next[1] > localY) {
        const crossing = previous[0] + (next[0] - previous[0]) * (localY - previous[1]) / (next[1] - previous[1]);
        intersections.push(frame.x + crossing * frame.w / roi.w);
      }
      previous = next;
    }
    return intersections.sort((a, b) => a - b);
  }
  function containsRegionPoint(roi, x, y) {
    if (x < roi.x || y < roi.y || x > roi.x + roi.w || y > roi.y + roi.h) return false;
    if (!roi.shape || roi.shape === "rectangle") return true;
    const crossings = horizontalCrossings(roi, roi, y);
    for (let index = 0; index < crossings.length; index += 2) {
      if (x >= crossings[index] && x <= crossings[index + 1]) return true;
    }
    return false;
  }
  function regionMask(roi, frame, sampleOutline) {
    if (!roi.shape || roi.shape === "rectangle") return null;
    const mask = new Uint8Array(frame.w * frame.h);
    let count = 0;
    for (let row = 0; row < frame.h; row++) {
      const centerY = frame.y + row + 0.5;
      const outer = horizontalCrossings(roi, roi, centerY);
      const inner = sampleOutline ? horizontalCrossings(sampleOutline, sampleOutline, centerY) : horizontalCrossings(roi, frame, centerY);
      let outerIndex = 0, innerIndex = 0;
      while (outerIndex < outer.length && innerIndex < inner.length) {
        const left = Math.max(0, Math.ceil(Math.max(outer[outerIndex], inner[innerIndex]) - frame.x - 0.5));
        const outerEnd = outer[outerIndex + 1], innerEnd = inner[innerIndex + 1];
        const right = Math.min(frame.w, Math.floor(Math.min(outerEnd, innerEnd) - frame.x - 0.5) + 1);
        if (left < right) {
          for (let column2 = left; column2 < right; column2++) {
            const pixel = row * frame.w + column2;
            if (!mask[pixel]) {
              mask[pixel] = 1;
              count++;
            }
          }
        }
        if (outerEnd <= innerEnd) outerIndex += 2;
        if (innerEnd <= outerEnd) innerIndex += 2;
      }
    }
    return { mask, count };
  }

  // engine/src/photo.mjs
  var round = (value, digits = 4) => Number(value.toFixed(digits));
  var radians = (value) => value * Math.PI / 180;
  var degrees = (value) => value * 180 / Math.PI;
  function deltaE(firstLab, secondLab) {
    const [lightFirst, redFirst, blueFirst] = firstLab, [lightSecond, redSecond, blueSecond] = secondLab;
    const chromaFirst = Math.hypot(redFirst, blueFirst), chromaSecond = Math.hypot(redSecond, blueSecond);
    const averageChroma = (chromaFirst + chromaSecond) / 2;
    const correction = 0.5 * (1 - Math.sqrt(averageChroma ** 7 / (averageChroma ** 7 + 25 ** 7)));
    const adjustedFirst = (1 + correction) * redFirst, adjustedSecond = (1 + correction) * redSecond;
    const magnitudeFirst = Math.hypot(adjustedFirst, blueFirst), magnitudeSecond = Math.hypot(adjustedSecond, blueSecond);
    const hue = (red, blue) => red === 0 && blue === 0 ? 0 : (degrees(Math.atan2(blue, red)) + 360) % 360;
    const hueFirst = hue(adjustedFirst, blueFirst), hueSecond = hue(adjustedSecond, blueSecond);
    let hueDifference = hueSecond - hueFirst;
    if (!magnitudeFirst || !magnitudeSecond) hueDifference = 0;
    else if (hueDifference > 180) hueDifference -= 360;
    else if (hueDifference < -180) hueDifference += 360;
    const lightDifference = lightSecond - lightFirst, chromaDifference = magnitudeSecond - magnitudeFirst;
    const hueDistance = 2 * Math.sqrt(magnitudeFirst * magnitudeSecond) * Math.sin(radians(hueDifference / 2));
    const meanLight = (lightFirst + lightSecond) / 2, meanMagnitude = (magnitudeFirst + magnitudeSecond) / 2;
    let meanHue = (hueFirst + hueSecond) / 2;
    if (!magnitudeFirst || !magnitudeSecond) meanHue = hueFirst + hueSecond;
    else if (Math.abs(hueFirst - hueSecond) > 180) meanHue += hueFirst + hueSecond < 360 ? 180 : -180;
    const weight = 1 - 0.17 * Math.cos(radians(meanHue - 30)) + 0.24 * Math.cos(radians(2 * meanHue)) + 0.32 * Math.cos(radians(3 * meanHue + 6)) - 0.2 * Math.cos(radians(4 * meanHue - 63));
    const lightScale = 1 + 0.015 * (meanLight - 50) ** 2 / Math.sqrt(20 + (meanLight - 50) ** 2);
    const chromaScale = 1 + 0.045 * meanMagnitude, hueScale = 1 + 0.015 * meanMagnitude * weight;
    const rotation = -2 * Math.sqrt(meanMagnitude ** 7 / (meanMagnitude ** 7 + 25 ** 7)) * Math.sin(radians(60 * Math.exp(-(((meanHue - 275) / 25) ** 2))));
    return Math.sqrt((lightDifference / lightScale) ** 2 + (chromaDifference / chromaScale) ** 2 + (hueDistance / hueScale) ** 2 + rotation * (chromaDifference / chromaScale) * (hueDistance / hueScale));
  }
  function rgbLab(rgb) {
    const linear = rgb.map((value) => {
      const normalized = value / 255;
      return normalized > 0.04045 ? ((normalized + 0.055) / 1.055) ** 2.4 : normalized / 12.92;
    });
    const [red, green, blue] = linear;
    const xyz = [(0.412453 * red + 0.35758 * green + 0.180423 * blue) / 0.95047, 0.212671 * red + 0.71516 * green + 0.072169 * blue, (0.019334 * red + 0.119193 * green + 0.950227 * blue) / 1.08883].map((value) => value > 8856e-6 ? Math.cbrt(value) : 7.787 * value + 16 / 116);
    return [116 * xyz[1] - 16, 500 * (xyz[0] - xyz[1]), 200 * (xyz[1] - xyz[2])];
  }
  function median(values) {
    values.sort();
    const middle = Math.floor(values.length / 2);
    return values.length % 2 ? values[middle] : (values[middle - 1] + values[middle]) / 2;
  }
  function hsv(rgb) {
    const maximum = Math.max(...rgb), minimum = Math.min(...rgb), range = maximum - minimum;
    let hue = 0;
    if (range) hue = maximum === rgb[0] ? (rgb[1] - rgb[2]) / range : maximum === rgb[1] ? (rgb[2] - rgb[0]) / range + 2 : (rgb[0] - rgb[1]) / range + 4;
    return [(hue * 60 % 360 + 360) % 360, maximum ? range / maximum * 100 : 0, maximum / 255 * 100].map((value) => round(value, 3));
  }
  var defaultPhotoParameters = Object.freeze({ inset: 0.1, min_pixels: 400, clip_warning: 0.05 });
  function analyzePixels(width, height, pixels, rois, controlId, parameters, simulated = false, metadata = {}, samplingOutlines) {
    const params = { ...defaultPhotoParameters, ...parameters };
    check(Number.isFinite(params.inset) && params.inset >= 0 && params.inset <= 0.3 && Number.isInteger(params.min_pixels) && params.min_pixels >= 25 && params.min_pixels <= 1e5 && Number.isFinite(params.clip_warning) && params.clip_warning >= 1e-3 && params.clip_warning <= 1, "\u91C7\u6837\u53C2\u6570\u65E0\u6548\u3002");
    check(Array.isArray(rois) && rois.length > 0 && rois.length <= 32 && new Set(rois.map((roi) => roi.id)).size === rois.length && rois.some((roi) => roi.id === controlId), "\u8BF7\u9009\u62E9 1\u201332 \u4E2A\u4E0D\u91CD\u590D\u533A\u57DF\u548C\u6709\u6548\u5BF9\u7167\u3002");
    let totalPixels = 0;
    for (const roi of rois) {
      check(validRegion(roi, width, height), "\u533A\u57DF\u5C3A\u5BF8\u3001\u8F6E\u5ED3\u6216\u5750\u6807\u65E0\u6548\uFF0C\u6216\u8D85\u51FA\u56FE\u50CF\u3002");
      totalPixels += roi.w * roi.h;
    }
    check(totalPixels <= 2e6, "\u6D4F\u89C8\u5668\u7248\u6BCF\u6B21\u6700\u591A\u91C7\u6837 200 \u4E07\u4E2A\u533A\u57DF\u50CF\u7D20\uFF0C\u8BF7\u7F29\u5C0F ROI\uFF1B\u4E0D\u81EA\u52A8\u964D\u91C7\u6837\u3002");
    const results = rois.map((roi, index) => {
      const outline = samplingOutlines?.[index];
      if (outline) check(validRegion(outline, width, height), "\u91C7\u6837\u8F6E\u5ED3\u8D85\u51FA\u56FE\u50CF\u3002");
      const frame = outline ?? insetRegion(roi, params.inset);
      const { x: left, y: top, w: sampleWidth, h: sampleHeight } = frame;
      const area = sampleWidth * sampleHeight;
      const selection = regionMask(roi, frame, outline);
      const mask = selection?.mask;
      const count = selection?.count ?? area;
      const result = { id: roi.id, label: roi.label, role: roi.id === controlId ? "control" : "sample", sample_bounds: [left, top, left + sampleWidth, top + sampleHeight], pixels: count, delta_e: null, status: "ok", warnings: [] };
      if (count < params.min_pixels) return { ...result, status: "invalid", warnings: ["\u6709\u6548\u50CF\u7D20\u8FC7\u5C11\uFF0C\u8BF7\u6269\u5927\u533A\u57DF\u6216\u91CD\u65B0\u62CD\u6444\u3002"], rgb: null, hsv: null, lab: null, spread: null, clipped: null, dark: null, sharpness: null };
      const rgbChannels = Array.from({ length: 3 }, () => new Float64Array(count));
      const labs = Array.from({ length: 3 }, () => new Float64Array(count));
      const gray = new Float64Array(area);
      let clipped = 0, dark = 0, white = 0;
      let sampleIndex = 0;
      for (let position = 0; position < area; position++) {
        if (mask && !mask[position]) continue;
        const pixel = ((top + Math.floor(position / sampleWidth)) * width + left + position % sampleWidth) * 4;
        check(pixels[pixel + 3] === 255, "\u533A\u57DF\u542B\u900F\u660E\u50CF\u7D20\uFF0C\u8BF7\u4F7F\u7528\u4E0D\u900F\u660E\u5B9E\u9A8C\u7167\u7247\u3002");
        const rgb2 = [pixels[pixel], pixels[pixel + 1], pixels[pixel + 2]], lab2 = rgbLab(rgb2);
        for (let channel = 0; channel < 3; channel++) {
          rgbChannels[channel][sampleIndex] = rgb2[channel];
          labs[channel][sampleIndex] = lab2[channel];
        }
        gray[position] = (rgb2[0] + rgb2[1] + rgb2[2]) / 3;
        sampleIndex++;
        if (Math.max(...rgb2) >= 254) clipped++;
        if (Math.max(...rgb2) <= 5) dark++;
        if (Math.min(...rgb2) >= 245) white++;
      }
      const rgb = rgbChannels.map((channel) => median(channel));
      const lab = labs.map((channel) => median(channel.slice()));
      const distances = new Float64Array(count);
      let laplaceSum = 0, laplaceSquares = 0;
      sampleIndex = 0;
      for (let position = 0; position < area; position++) {
        if (mask && !mask[position]) continue;
        distances[sampleIndex] = Math.hypot(labs[0][sampleIndex] - lab[0], labs[1][sampleIndex] - lab[1], labs[2][sampleIndex] - lab[2]);
        sampleIndex++;
        const column2 = position % sampleWidth, row = Math.floor(position / sampleWidth);
        const leftPixel = column2 && (!mask || mask[position - 1]) ? position - 1 : position;
        const rightPixel = column2 < sampleWidth - 1 && (!mask || mask[position + 1]) ? position + 1 : position;
        const upperPixel = row && (!mask || mask[position - sampleWidth]) ? position - sampleWidth : position;
        const lowerPixel = row < sampleHeight - 1 && (!mask || mask[position + sampleWidth]) ? position + sampleWidth : position;
        const laplace = gray[leftPixel] + gray[rightPixel] + gray[upperPixel] + gray[lowerPixel] - 4 * gray[position];
        laplaceSum += laplace;
        laplaceSquares += laplace * laplace;
      }
      const sharpness = Math.max(0, laplaceSquares / count - (laplaceSum / count) ** 2), spread = median(distances);
      if (clipped / count >= params.clip_warning) result.warnings.push("\u5B58\u5728\u901A\u9053\u9971\u548C\uFF0C\u989C\u8272\u5DEE\u5F02\u53EF\u80FD\u88AB\u538B\u7F29\uFF1B\u6D45\u8272\u6837\u672C\u4E5F\u53EF\u80FD\u89E6\u53D1\u6B64\u63D0\u793A\u3002");
      if (dark / count > 0.1) result.warnings.push("\u6697\u90E8\u50CF\u7D20\u8F83\u591A\uFF0C\u8BF7\u68C0\u67E5\u906E\u6321\u548C\u66DD\u5149\u3002");
      if (white / count > 0.1) result.warnings.push("\u9AD8\u4EAE\u533A\u57DF\u8F83\u591A\uFF0C\u8BF7\u68C0\u67E5\u53CD\u5149\uFF1B\u672A\u81EA\u52A8\u5254\u9664\u50CF\u7D20\u3002");
      if (Math.min(sampleWidth, sampleHeight) < 20) result.warnings.push("\u91C7\u6837\u533A\u57DF\u8F83\u7A84\uFF0C\u5EFA\u8BAE\u63D0\u9AD8\u6709\u6548\u5206\u8FA8\u7387\u3002");
      if (spread > 8) result.warnings.push("\u533A\u57DF\u989C\u8272\u4E0D\u5747\u5300\uFF0C\u8BF7\u68C0\u67E5\u7BA1\u58C1\u3001\u80CC\u666F\u3001\u9634\u5F71\u6216\u53CD\u5149\u3002");
      if (sharpness < 2) result.warnings.push("\u7EB9\u7406\u8F83\u5C11\u6216\u53EF\u80FD\u5931\u7126\uFF1B\u5747\u5300\u6EB6\u6DB2\u4E5F\u4F1A\u89E6\u53D1\uFF0C\u8BF7\u4EBA\u5DE5\u590D\u6838\u3002");
      return { ...result, status: result.warnings.length ? "caution" : "ok", rgb: rgb.map((value) => round(value, 2)), hsv: hsv(rgb), lab: lab.map((value) => round(value, 5)), spread: round(spread), clipped: round(clipped / count, 5), dark: round(dark / count, 5), sharpness: round(sharpness, 3) };
    });
    const matrix = results.map(() => results.map(() => null)), control = results.find((row) => row.id === controlId);
    let closest = null;
    for (let firstIndex = 0; firstIndex < results.length; firstIndex++) {
      const row = results[firstIndex];
      if (!row.lab) continue;
      if (control.lab) row.delta_e = round(deltaE(row.lab, control.lab));
      for (let secondIndex = firstIndex; secondIndex < results.length; secondIndex++) {
        const other = results[secondIndex];
        if (!other.lab) continue;
        const difference = round(deltaE(row.lab, other.lab));
        matrix[firstIndex][secondIndex] = matrix[secondIndex][firstIndex] = difference;
        if (secondIndex > firstIndex && (!closest || difference < closest.delta_e)) closest = { ids: [row.id, other.id], labels: [row.label, other.label], delta_e: difference };
      }
    }
    return { analysis_type: "photo", parameters: params, rois, control_id: controlId, results, matrix, closest, simulated, image: metadata, algorithm: "browser-srgb-lab-de00-1", provenance: "\u6D4F\u89C8\u5668 sRGB Canvas \u89E3\u7801\u4E0E\u8BA1\u7B97\uFF0C\u672A\u7531\u4E91\u7AEF\u91CD\u65B0\u6D4B\u91CF\uFF1B\u542B ICC \u7684\u56FE\u50CF\u53EF\u80FD\u4E0E\u65E7 Python \u7248\u4E0D\u540C\u3002", disclaimer: "\u7167\u7247\u53EA\u652F\u6301\u540C\u56FE\u76F8\u5BF9\u989C\u8272\u6BD4\u8F83\uFF0C\u4E0D\u80FD\u66FF\u4EE3\u5438\u5149\u5EA6\uFF0C\u4E0D\u4F30\u8BA1\u6D53\u5EA6\u3001\u9176\u6D3B\u6027\u6216\u7EDF\u8BA1\u663E\u8457\u6027\uFF1B\u975E\u4E34\u5E8A\u7528\u9014\u3002", quality_method: "\u672A\u5728\u771F\u5B9E\u5B9E\u9A8C\u7167\u7247\u4E0A\u9A8C\u8BC1\u7684\u5DE5\u7A0B\u9608\u503C\uFF0C\u4E0D\u81EA\u52A8\u5254\u9664\u50CF\u7D20\u3002" };
  }

  // engine/src/photo-comparison.mjs
  function transformPoint([a, b, c, d, e, f], [x, y]) {
    return [a * x + c * y + e, b * x + d * y + f];
  }
  function fitAffine(from, to) {
    const [origin, first2, second] = from;
    const dx = first2[0] - origin[0], dy = first2[1] - origin[1];
    const sx = second[0] - origin[0], sy = second[1] - origin[1];
    const denominator = dx * sy - dy * sx;
    const [target, targetFirst, targetSecond] = to;
    const columnX = targetFirst.map((coordinate, index) => coordinate - target[index]);
    const columnY = targetSecond.map((coordinate, index) => coordinate - target[index]);
    const [a, b] = columnX.map((coordinate, index) => (coordinate * sy - columnY[index] * dy) / denominator);
    const [c, d] = columnY.map((coordinate, index) => (coordinate * dx - columnX[index] * sx) / denominator);
    return [a, b, c, d, target[0] - a * origin[0] - c * origin[1], target[1] - b * origin[0] - d * origin[1]];
  }
  function knownImage(image) {
    return image && Number.isSafeInteger(image.width) && Number.isSafeInteger(image.height) && image.width > 0 && image.height > 0 && image.width * image.height <= 32e6;
  }
  function validAnchors(points, image) {
    if (!points.every((point) => Array.isArray(point) && point.length === 2 && point.every(Number.isSafeInteger) && point[0] >= 0 && point[0] < image.width && point[1] >= 0 && point[1] < image.height)) return false;
    const normalized = points.map(([x, y]) => [x / image.width, y / image.height]);
    const [origin, first2, second] = normalized;
    const area = (first2[0] - origin[0]) * (second[1] - origin[1]) - (first2[1] - origin[1]) * (second[0] - origin[0]);
    return Math.abs(area) >= 0.02 && normalized.every(([x, y], index) => normalized.slice(index + 1).every(([otherX, otherY]) => Math.hypot(x - otherX, y - otherY) >= 0.035));
  }
  function fitPhotoRegistration(anchors, primaryImage, referenceImage) {
    const pending = { valid: false, reason: "\u5728\u4E24\u5F20\u56FE\u4E0A\u6807\u51FA 4 \u5BF9\u5BF9\u5E94\u70B9\u3002" };
    if (!knownImage(primaryImage) || !knownImage(referenceImage) || !Array.isArray(anchors) || anchors.length !== 4) return pending;
    const primary = anchors.map((pair) => pair?.primary), reference = anchors.map((pair) => pair?.reference);
    if (!validAnchors(primary, primaryImage) || !validAnchors(reference, referenceImage)) {
      return { valid: false, reason: "\u5BF9\u5E94\u70B9\u592A\u96C6\u4E2D\u6216\u524D\u4E09\u70B9\u63A5\u8FD1\u5171\u7EBF\u3002\u8BF7\u9009\u5206\u5E03\u66F4\u5E7F\u7684\u70B9\u3002" };
    }
    const forward = fitAffine(primary, reference), reverse = fitAffine(reference, primary);
    const [rx, ry] = transformPoint(forward, primary[3]);
    const [px, py] = transformPoint(reverse, reference[3]);
    const referenceError = Math.hypot(rx - reference[3][0], ry - reference[3][1]);
    const primaryError = Math.hypot(px - primary[3][0], py - primary[3][1]);
    const limit3 = (image) => Math.max(3, Math.min(10, Math.hypot(image.width, image.height) * 0.01));
    const valid2 = referenceError <= limit3(referenceImage) && primaryError <= limit3(primaryImage);
    return {
      valid: valid2,
      forward,
      reverse,
      primaryError,
      referenceError,
      reason: valid2 ? "\u914D\u51C6\u6821\u9A8C\u901A\u8FC7" : "\u7B2C 4 \u5BF9\u70B9\u7684\u6821\u9A8C\u8BEF\u5DEE\u504F\u5927\u3002\u8BF7\u91CD\u65B0\u6807\u8BB0\u5BF9\u5E94\u70B9\u3002"
    };
  }
  function outlinePoints(roi) {
    if (roi.shape === "circle") {
      return Array.from({ length: 64 }, (_, index) => {
        const angle = index * Math.PI / 32;
        return [roi.w / 2 * (1 + Math.cos(angle)), roi.h / 2 * (1 + Math.sin(angle))];
      });
    }
    if (roi.shape === "polygon" || roi.shape === "freehand") return roi.points;
    return [[0, 0], [roi.w, 0], [roi.w, roi.h], [0, roi.h]];
  }
  function projectPhotoRegion(roi, forward, referenceImage, inset = 0) {
    const frame = insetRegion(roi, inset);
    const outline = outlinePoints(roi).map(([x2, y2]) => transformPoint(forward, [
      frame.x + x2 * frame.w / roi.w,
      frame.y + y2 * frame.h / roi.h
    ]));
    if (outline.some(([x2, y2]) => x2 < -1e-6 || y2 < -1e-6 || x2 > referenceImage.width + 1e-6 || y2 > referenceImage.height + 1e-6)) return null;
    const points = outline.map(([x2, y2]) => [Math.round(x2), Math.round(y2)]);
    const xs = points.map((point) => point[0]), ys = points.map((point) => point[1]);
    const x = Math.min(...xs), y = Math.min(...ys);
    const mapped = { ...roi, shape: "polygon", x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y, points: points.map(([px, py]) => [px - x, py - y]) };
    return validRegion(mapped, referenceImage.width, referenceImage.height) ? mapped : null;
  }
  function comparePhotoRegions(result, reference, anchors) {
    const registration = fitPhotoRegistration(anchors, result.image, reference.image);
    check(registration.valid, registration.reason);
    const mapped = result.rois.map((roi) => {
      const region = projectPhotoRegion(roi, registration.forward, reference.image);
      check(region, `\u300C${roi.label || roi.id}\u300D\u5728\u53C2\u8003\u56FE\u4E2D\u7684\u6620\u5C04\u8D85\u51FA\u56FE\u50CF\u6216\u533A\u57DF\u8FC7\u5C0F\uFF0C\u8BF7\u8C03\u6574\u9009\u533A\u3002`);
      return region;
    });
    const samplingOutlines = result.rois.map((roi) => {
      const outline = projectPhotoRegion(roi, registration.forward, reference.image, result.parameters.inset);
      check(outline, `\u300C${roi.label || roi.id}\u300D\u5728\u53C2\u8003\u56FE\u7684\u6709\u6548\u91C7\u6837\u8F6E\u5ED3\u8FC7\u5C0F\uFF0C\u8BF7\u6269\u5927\u533A\u57DF\u6216\u8C03\u6574\u5185\u7F29\u3002`);
      return outline;
    });
    const sampled = analyzePixels(
      reference.image.width,
      reference.image.height,
      reference.pixels,
      mapped,
      result.control_id,
      result.parameters,
      reference.simulated,
      reference.image,
      samplingOutlines
    );
    const pairs = result.results.map((row, index) => {
      const against = sampled.results[index];
      return { id: row.id, delta_e: row.lab && against.lab ? Number(deltaE(row.lab, against.lab).toFixed(4)) : null };
    });
    return {
      ...result,
      simulated: result.simulated || reference.simulated,
      disclaimer: "\u7ED3\u679C\u63CF\u8FF0\u4E24\u5F20\u539F\u56FE\u4E2D\u5BF9\u5E94\u533A\u57DF\u7684\u76F8\u5BF9\u989C\u8272\u5DEE\u5F02\u3002\u62CD\u6444\u6761\u4EF6\u3001\u767D\u5E73\u8861\u548C\u914D\u51C6\u8BEF\u5DEE\u4F1A\u5F71\u54CD\u8BFB\u6570\u3002\u5438\u5149\u5EA6\u3001\u6D53\u5EA6\u548C\u9176\u6D3B\u6027\u987B\u901A\u8FC7\u76F8\u5E94\u4EEA\u5668\u6D4B\u91CF\u3002\u975E\u4E34\u5E8A\u7528\u9014\u3002",
      comparison: {
        method: "affine-4-anchor",
        primary_simulated: result.simulated,
        reference_simulated: reference.simulated,
        reference_image: reference.image,
        anchors,
        primary_error: registration.primaryError,
        reference_error: registration.referenceError,
        reference_rois: mapped,
        reference_sample_rois: samplingOutlines,
        reference_rows: sampled.results,
        pairs
      }
    };
  }

  // engine/src/photo-compute.mjs
  function measurePhoto({ primary, reference, rois, controlId, parameters, anchors }) {
    const { image, pixels, simulated } = primary;
    const result = analyzePixels(image.width, image.height, pixels, rois, controlId, parameters, simulated, image);
    return reference ? comparePhotoRegions(result, reference, anchors) : result;
  }

  // engine/src/image-format.mjs
  var pngSignature = [137, 80, 78, 71, 13, 10, 26, 10];
  var tag = (bytes, offset, length) => String.fromCharCode(...bytes.subarray(offset, offset + length));
  function inspectImageFormat(bytes) {
    const view2 = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let hasIcc = false, declaredSrgb = false, animated = false;
    if (pngSignature.every((byte, index) => bytes[index] === byte)) {
      for (let offset = 8; offset + 12 <= bytes.length; ) {
        const size = view2.getUint32(offset);
        const type = tag(bytes, offset + 4, 4);
        const end = offset + 12 + size;
        if (end > bytes.length) break;
        if (type === "iCCP" && size > 2) hasIcc = true;
        if (type === "sRGB" && size === 1 && bytes[offset + 8] <= 3) declaredSrgb = true;
        if (type === "acTL" && size === 8) animated = true;
        if (type === "IEND") break;
        offset = end;
      }
      return { mime: "image/png", hasIcc, declaredSrgb, animated };
    }
    if (bytes[0] === 255 && bytes[1] === 216) {
      for (let offset = 2; offset + 3 < bytes.length && bytes[offset] === 255; ) {
        while (bytes[offset] === 255) offset++;
        const marker = bytes[offset++];
        if (marker === 218 || marker === 217 || offset + 2 > bytes.length) break;
        if (marker === 1 || marker >= 208 && marker <= 215) continue;
        const size = view2.getUint16(offset);
        if (size < 2 || offset + size > bytes.length) break;
        if (marker === 226 && size >= 17 && tag(bytes, offset + 2, 12) === "ICC_PROFILE\0") {
          const sequence = bytes[offset + 14], total = bytes[offset + 15];
          if (sequence > 0 && sequence <= total) hasIcc = true;
        }
        offset += size;
      }
      return { mime: "image/jpeg", hasIcc, declaredSrgb, animated };
    }
    if (bytes.length >= 12 && tag(bytes, 0, 4) === "RIFF" && tag(bytes, 8, 4) === "WEBP") {
      const end = Math.min(bytes.length, 8 + view2.getUint32(4, true));
      for (let offset = 12; offset + 8 <= end; ) {
        const type = tag(bytes, offset, 4), size = view2.getUint32(offset + 4, true);
        const next = offset + 8 + size;
        if (next > end) break;
        if (type === "ICCP" && size > 0) hasIcc = true;
        if (type === "ANIM" || type === "ANMF" || type === "VP8X" && size === 10 && Boolean(bytes[offset + 8] & 2)) animated = true;
        offset = next + size % 2;
      }
      return { mime: "image/webp", hasIcc, declaredSrgb, animated };
    }
    return null;
  }

  // engine/src/color-profile.mjs
  var limit = 1024 * 1024;
  var tag2 = (b, i, n = 4) => String.fromCharCode(...b.subarray(i, i + n));
  var view = (b) => new DataView(b.buffer, b.byteOffset, b.byteLength);
  function valid(ok) {
    if (!ok) throw new Error("\u989C\u8272\u914D\u7F6E\u7ED3\u6784\u5F02\u5E38");
  }
  function joined(parts) {
    const result = new Uint8Array(parts.reduce((n, b) => n + b.length, 0));
    let i = 0;
    for (const part3 of parts) {
      result.set(part3, i);
      i += part3.length;
    }
    return result;
  }
  function crc2(bytes) {
    let c = -1;
    for (const b of bytes) {
      c ^= b;
      for (let i = 0; i < 8; i++) c = c >>> 1 ^ (c & 1 ? 3988292384 : 0);
    }
    return ~c >>> 0;
  }
  function inflateProfile(data) {
    const end = data.indexOf(0);
    valid(end >= 1 && end <= 79 && data[end + 1] === 0 && data.length <= limit && data.length > end + 8);
    const raw = unzlibSync(data.subarray(end + 2), { out: new Uint8Array(limit + 1) });
    valid(raw.length <= limit);
    let a = 1, b = 0;
    for (const x of raw) {
      a = (a + x) % 65521;
      b = (b + a) % 65521;
    }
    valid((b << 16 | a) >>> 0 === view(data).getUint32(data.length - 4));
    return raw;
  }
  function png(bytes, omit) {
    const dv = view(bytes);
    let profile, declared = false, auxiliary = false, seenPixels = false;
    for (let i = 8; i + 12 <= bytes.length; ) {
      const n = dv.getUint32(i), key = tag2(bytes, i + 4), end = i + 12 + n;
      valid(end <= bytes.length);
      if (key === "IDAT" || key === "PLTE") seenPixels = true;
      if (key === "cICP") throw new Error("\u5C1A\u4E0D\u652F\u6301 cICP \u8F6C\u6362");
      if (["iCCP", "sRGB", "gAMA", "cHRM"].includes(key)) {
        valid(n <= limit && !seenPixels && crc2(bytes.subarray(i + 4, end - 4)) === dv.getUint32(end - 4));
        if (key === "iCCP") {
          valid(!profile && !declared && [2, 3, 6].includes(bytes[25]) && bytes[24] <= 8);
          profile = inflateProfile(bytes.subarray(i + 8, end - 4));
        } else if (key === "sRGB") {
          valid(!declared && !profile && n === 1 && bytes[i + 8] < 4);
          declared = true;
        } else auxiliary = true;
        omit(i, end);
      }
      if (key === "IEND") break;
      i = end;
    }
    valid(profile || declared || !auxiliary);
    return { profile, declared };
  }
  function jpeg(bytes, omit) {
    const dv = view(bytes), parts = /* @__PURE__ */ new Map();
    let count = 0, total = 0, components;
    for (let i = 2; i + 3 < bytes.length && bytes[i] === 255; ) {
      const from = i;
      while (bytes[i] === 255) i++;
      const marker = bytes[i++];
      if (marker === 218 || marker === 217) break;
      if (marker === 1 || marker >= 208 && marker <= 215) continue;
      const n = dv.getUint16(i), end = i + n;
      valid(n >= 2 && end <= bytes.length);
      if ([192, 193, 194].includes(marker)) components = bytes[i + 7];
      if (marker === 226 && tag2(bytes, i + 2, 12) === "ICC_PROFILE\0") {
        const index = bytes[i + 14], size = bytes[i + 15];
        total += n - 16;
        valid(n > 16 && total <= limit && index > 0 && index <= size && (!count || count === size) && !parts.has(index));
        count = size;
        parts.set(index, bytes.subarray(i + 16, end));
        omit(from, end);
      }
      i = end;
    }
    valid(count === parts.size && (!count || components === 3));
    return { profile: count ? joined(Array.from({ length: count }, (_, i) => parts.get(i + 1))) : null };
  }
  function webp(bytes, omit) {
    const dv = view(bytes), length = dv.getUint32(4, true) + 8;
    valid(length === bytes.length);
    let profile, flag = false, seenPixels = false;
    for (let i = 12; i + 8 <= length; ) {
      const key = tag2(bytes, i), size = dv.getUint32(i + 4, true), end = i + 8 + size;
      valid(end + size % 2 <= length);
      if (key === "VP8X") {
        valid(i === 12 && size === 10);
        flag = !!(bytes[i + 8] & 32);
      }
      if (key === "VP8 " || key === "VP8L") seenPixels = true;
      if (key === "ICCP") {
        valid(flag && !profile && !seenPixels && size <= limit);
        profile = bytes.subarray(i + 8, end);
        omit(i, end + size % 2);
      }
      i = end + size % 2;
    }
    valid(flag === !!profile);
    return { profile };
  }
  var uncertain = () => ({ status: "color-unverified", working_space: "sRGB", verified: false, label: "\u989C\u8272\u914D\u7F6E\u672A\u6838\u5B9E \xB7 \u6D4F\u89C8\u5668 sRGB \xB7 \u4EC5\u5B9A\u6027\u590D\u6838" });
  function planDecode(bytes, format3) {
    const chunks = [];
    let pos = 0;
    const omit = (start, end) => {
      chunks.push(bytes.subarray(pos, start));
      pos = end;
    };
    try {
      const reader2 = { "image/png": png, "image/jpeg": jpeg, "image/webp": webp }[format3.mime];
      const { profile, declared } = reader2(bytes, omit);
      if (!profile) {
        valid(!format3.hasIcc);
        return { bytes, color: declared ? { status: "srgb-declared", working_space: "sRGB", verified: true, label: "\u6E90\u6587\u4EF6\u58F0\u660E sRGB" } : { status: "srgb-assumed", working_space: "sRGB", verified: false, label: "\u672A\u5D4C\u5165 ICC \xB7 \u5047\u5B9A sRGB \xB7 \u4EC5\u5B9A\u6027\u590D\u6838" } };
      }
      valid(profile.length >= 132 && profile.length <= limit && view(profile).getUint32(0) === profile.length && tag2(profile, 36) === "acsp" && tag2(profile, 16) === "RGB ");
      chunks.push(bytes.subarray(pos));
      const raw = joined(chunks);
      if (format3.mime === "image/webp") {
        view(raw).setUint32(4, raw.length - 8, true);
        raw[20] &= ~32;
      }
      return { bytes: raw, profile: profile.slice() };
    } catch {
      return { bytes, color: uncertain() };
    }
  }

  // engine/src/photo-samples.mjs
  function photoSampleSelection(setup, rois, controlId, image) {
    check(Number.isSafeInteger(image?.width) && Number.isSafeInteger(image?.height) && image.width > 0 && image.height > 0 && image.width * image.height <= 32e6, "\u539F\u56FE\u5C3A\u5BF8\u65E0\u6548\u3002");
    check(Array.isArray(rois) && rois.length > 0 && rois.length <= 32, "\u8BF7\u4FDD\u7559 1\u201332 \u4E2A\u6D4B\u91CF\u533A\u57DF\u3002");
    const allowed = /* @__PURE__ */ new Set();
    for (const roi of rois) {
      check(typeof roi?.id === "string" && roi.id.length > 0 && roi.id.length <= 64 && !allowed.has(roi.id) && validRegion(roi, image?.width, image?.height), "\u9009\u533A\u7F16\u53F7\u6216\u539F\u56FE\u5750\u6807\u65E0\u6548\u3002");
      allowed.add(roi.id);
    }
    check(Array.isArray(setup) && setup.length > 0 && setup.length <= 32, "\u8BF7\u4FDD\u7559 1\u201332 \u4E2A\u6837\u672C\u3002");
    const sampleIds = /* @__PURE__ */ new Set(), assigned = /* @__PURE__ */ new Set(), measured = /* @__PURE__ */ new Set();
    const samples = setup.map((sample) => {
      check(/^S[1-9]\d{0,5}$/.test(sample?.id) && !sampleIds.has(sample.id) && typeof sample.name === "string" && typeof sample.notes === "string" && typeof sample.included === "boolean" && Array.isArray(sample.roi_ids) && sample.roi_ids.length <= 32, "\u6837\u672C\u7F16\u53F7\u6216\u8D44\u6599\u65E0\u6548\u3002");
      sampleIds.add(sample.id);
      const name = text(sample.name.trim(), 80, "\u6837\u672C\u540D\u79F0", true);
      const notes = text(sample.notes.trim(), 500, "\u6837\u672C\u5907\u6CE8");
      for (const id of sample.roi_ids) {
        check(allowed.has(id) && !assigned.has(id), "\u9009\u533A\u5FC5\u987B\u5173\u8054\u5230\u4E00\u4E2A\u73B0\u5B58\u6837\u672C\u3002");
        assigned.add(id);
        if (sample.included) measured.add(id);
      }
      const group = sample.group == null ? "" : text(sample.group, 48, "\u6837\u672C\u5206\u7EC4").trim();
      return { id: sample.id, name, notes, ...group ? { group } : {}, included: sample.included, roi_ids: [...sample.roi_ids] };
    });
    check(assigned.size === rois.length, "\u8BF7\u4E3A\u6BCF\u4E2A\u9009\u533A\u6307\u5B9A\u6240\u5C5E\u6837\u672C\u3002");
    check(measured.size > 0, "\u81F3\u5C11\u542F\u7528\u4E00\u4E2A\u5E26\u9009\u533A\u7684\u6837\u672C\u540E\u624D\u80FD\u5206\u6790\u3002");
    check(measured.has(controlId), "\u8BF7\u5728\u53C2\u4E0E\u6D4B\u91CF\u7684\u6837\u672C\u4E2D\u8BBE\u5B9A\u5BF9\u7167\u533A\u57DF\u3002");
    return { samples, measuredRois: rois.filter((roi) => measured.has(roi.id)) };
  }

  // engine/web/motion.mjs
  var systemPreference = matchMedia("(prefers-reduced-motion: reduce)");
  var storageKey = "colorlens.motion";
  var decorationKey = "colorlens.motion.decoration";
  var reduced = false;
  var decorative = true;
  var cardObservers = /* @__PURE__ */ new WeakMap();
  try {
    reduced = localStorage.getItem(storageKey) === "reduced";
    decorative = localStorage.getItem(decorationKey) !== "off";
  } catch {
  }
  function renderButton(button4) {
    const enabled = !reduced && !systemPreference.matches;
    button4.setAttribute("aria-pressed", String(enabled));
    button4.disabled = systemPreference.matches;
    button4.title = systemPreference.matches ? "\u5DF2\u8DDF\u968F\u7CFB\u7EDF\u51CF\u5C11\u52A8\u6001\u6548\u679C" : enabled ? "\u5173\u95ED\u754C\u9762\u52A8\u6548" : "\u5F00\u542F\u754C\u9762\u52A8\u6548";
    button4.querySelector("span").textContent = enabled ? "\u52A8\u6548\u5DF2\u5F00" : "\u52A8\u6548\u5DF2\u5173";
  }
  function applyPreference() {
    const minimal = reduced || systemPreference.matches;
    document.documentElement.dataset.motion = minimal ? "reduced" : "full";
    document.documentElement.dataset.motionDecoration = decorative && !minimal ? "on" : "off";
    document.querySelectorAll("[data-motion-toggle]").forEach(renderButton);
    if (settings) {
      settings.preference.value = reduced ? "reduced" : "system";
      settings.decoration.checked = decorative;
      settings.status.textContent = minimal ? "\u5F53\u524D\u5DF2\u51CF\u5C11\u52A8\u6548\uFF0C\u64CD\u4F5C\u72B6\u6001\u4ECD\u4F1A\u663E\u793A\u3002" : decorative ? "\u88C5\u9970\u52A8\u753B\u4E0E\u64CD\u4F5C\u53CD\u9988\u5747\u5DF2\u542F\u7528\u3002" : "\u4EC5\u663E\u793A\u64CD\u4F5C\u53CD\u9988\u52A8\u753B\u3002";
    }
  }
  var settings;
  function setReduced(value) {
    reduced = value;
    try {
      localStorage.setItem(storageKey, reduced ? "reduced" : "system");
    } catch {
    }
    applyPreference();
  }
  function mountMotionSettings() {
    const preference = document.getElementById("motion-preference");
    const decoration = document.getElementById("motion-decoration");
    settings = { preference, decoration, status: document.getElementById("motion-status") };
    preference.addEventListener("change", () => setReduced(preference.value === "reduced"));
    decoration.addEventListener("change", () => {
      decorative = decoration.checked;
      try {
        localStorage.setItem(decorationKey, decorative ? "on" : "off");
      } catch {
      }
      applyPreference();
    });
    applyPreference();
  }
  function motionButton() {
    const button4 = document.createElement("button");
    button4.type = "button";
    button4.className = "motion-toggle";
    button4.dataset.motionToggle = "";
    button4.setAttribute("aria-label", "\u754C\u9762\u52A8\u6548");
    button4.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 14h4l3-8 4 13 3-10 2 5h4"/></svg><span></span>';
    renderButton(button4);
    button4.addEventListener("click", () => setReduced(!reduced));
    return button4;
  }
  systemPreference.addEventListener("change", applyPreference);
  window.addEventListener("storage", (event) => {
    if (event.key === storageKey || event.key === null) reduced = event.newValue === "reduced";
    else if (event.key !== decorationKey) return;
    if (event.key === decorationKey || event.key === null) decorative = event.newValue !== "off";
    applyPreference();
  });
  applyPreference();
  function updateVisibility() {
    document.documentElement.dataset.motionVisible = String(!document.hidden);
  }
  document.addEventListener("visibilitychange", updateVisibility);
  updateVisibility();
  function revealCards(container, selector) {
    cardObservers.get(container)?.disconnect();
    if (document.documentElement.dataset.motion !== "full" || !window.IntersectionObserver) return;
    const observer = new IntersectionObserver((entries) => {
      let index = 0;
      for (const { target, isIntersecting } of entries) {
        if (!isIntersecting) continue;
        observer.unobserve(target);
        if (document.hidden || document.documentElement.dataset.motion !== "full") continue;
        target.style.setProperty("--card-entry-delay", Math.min(index++, 3) * 35 + "ms");
        target.classList.add("card-entering");
        setTimeout(() => target.classList.remove("card-entering"), 400);
      }
    });
    cardObservers.set(container, observer);
    container.querySelectorAll(selector).forEach((card) => observer.observe(card));
  }

  // engine/src/qpcr.mjs
  var qpcrMethods = { dct: "\u5185\u53C2\u5F52\u4E00\u5316 \xB7 2^(-\u0394Ct)", ddct: "\u76F8\u5BF9\u8868\u8FBE\u500D\u6570 \xB7 2^(-\u0394\u0394Ct)", efficiency: "\u7B49\u6548\u7387\u6821\u6B63 \xB7 (1+\u6548\u7387)^(-\u0394\u0394Ct)", pfaffl: "Pfaffl \xB7 \u76EE\u6807/\u5185\u53C2\u4E0D\u540C\u6548\u7387", standard: "\u6807\u51C6\u66F2\u7EBF \xB7 \u5DF2\u77E5\u6807\u51C6\u54C1\u6A21\u677F\u91CF" };

  // engine/web/chart-inspection.mjs
  function append(parent, tag3, className, text2) {
    const element8 = document.createElement(tag3);
    if (className) element8.className = className;
    if (text2) element8.textContent = text2;
    parent.append(element8);
    return element8;
  }
  var pointSelector = "[data-chart-reading], circle:has(title)";
  var readingOf = (point) => point?.dataset.chartReading ?? point?.querySelector("title")?.textContent ?? "";
  function mountChartInspection(viewport, series, { onSelect } = {}) {
    viewport.classList.add("spectral-chart-viewport");
    const panel = document.createElement("div");
    panel.className = "spectral-chart-inspection";
    const legend = append(panel, "ul", "spectral-chart-legend");
    legend.setAttribute("aria-label", "\u56FE\u4F8B");
    for (const { name, mark } of series) {
      const item = append(legend, "li", "spectral-chart-legend-item");
      const icon = append(item, "span", "spectral-chart-mark");
      icon.dataset.mark = mark;
      icon.setAttribute("aria-hidden", "true");
      append(item, "span", "", name);
    }
    const label = append(panel, "label", "spectral-chart-pick", "\u67E5\u770B\u6570\u636E\u70B9");
    const select = append(label, "select");
    select.add(new Option("\u8BF7\u9009\u62E9", ""));
    const value = append(panel, "output", "spectral-chart-reading");
    value.setAttribute("aria-live", "polite");
    const hint = append(panel, "div", "spectral-chart-tooltip");
    hint.hidden = true;
    hint.setAttribute("aria-hidden", "true");
    let points = [];
    let selected;
    const pointAt = (target) => target instanceof Element ? target.closest(pointSelector) : null;
    function choose(point) {
      selected?.removeAttribute("data-chart-selected");
      if (selected instanceof HTMLButtonElement) selected.setAttribute("aria-pressed", "false");
      selected = point;
      if (selected) selected.dataset.chartSelected = "";
      if (selected instanceof HTMLButtonElement) selected.setAttribute("aria-pressed", "true");
      const text2 = readingOf(selected);
      if (value.textContent !== text2) value.textContent = text2;
      onSelect?.(selected);
    }
    function refresh({ preserveSelection = true } = {}) {
      const previous = preserveSelection ? select.value : "";
      points = [...viewport.querySelectorAll(pointSelector)];
      while (select.options.length > points.length + 1) select.remove(select.options.length - 1);
      points.forEach((point, index) => {
        const text2 = readingOf(point);
        const option4 = select.options[index + 1];
        if (!option4) select.add(new Option(text2, String(index)));
        else if (option4.textContent !== text2) option4.textContent = text2;
      });
      label.hidden = !points.length;
      select.disabled = !points.length;
      select.value = previous !== "" && points[Number(previous)] ? previous : "";
      choose(select.value === "" ? void 0 : points[Number(select.value)]);
      hint.hidden = true;
    }
    select.addEventListener("change", () => choose(select.value === "" ? void 0 : points[Number(select.value)]));
    viewport.addEventListener("click", (event) => {
      const index = points.indexOf(pointAt(event.target));
      if (index < 0) return;
      select.value = String(index);
      choose(points[index]);
    });
    viewport.addEventListener("pointerover", (event) => {
      const point = pointAt(event.target);
      if (!point || point === pointAt(event.relatedTarget) || event.pointerType !== "mouse") return;
      hint.textContent = readingOf(point);
      hint.hidden = false;
      const left = Math.min(event.clientX + 12, window.innerWidth - hint.offsetWidth - 8);
      const top = Math.min(event.clientY + 12, window.innerHeight - hint.offsetHeight - 8);
      hint.style.left = Math.max(8, left) + "px";
      hint.style.top = Math.max(8, top) + "px";
    });
    viewport.addEventListener("pointerout", (event) => {
      if (pointAt(event.target) !== pointAt(event.relatedTarget)) hint.hidden = true;
    });
    viewport.before(panel);
    refresh();
    return { panel, refresh };
  }
  function chartMarkup(plot2) {
    const copy = plot2.cloneNode(true);
    copy.querySelector("[data-chart-selected]")?.removeAttribute("data-chart-selected");
    return new XMLSerializer().serializeToString(copy);
  }

  // engine/web/qpcr-chart.mjs
  var namespace = "http://www.w3.org/2000/svg";
  var format = (value) => value === 0 ? "0" : Math.abs(value) < 1e-3 || Math.abs(value) >= 1e4 ? value.toExponential(2) : String(Number(value.toPrecision(4)));
  function qpcrChartData(result, target) {
    const key = result.method === "standard" ? "quantity" : result.method === "dct" ? "normalized_expression" : "fold_change";
    const label = key === "quantity" ? "\u6A21\u677F\u91CF\uFF08" + result.quantity_unit + "\uFF09" : key === "fold_change" ? "\u76F8\u5BF9\u8868\u8FBE\u500D\u6570 RQ" : "\u5185\u53C2\u5F52\u4E00\u5316\u76F8\u5BF9\u91CF";
    const grouped = /* @__PURE__ */ new Map();
    for (const row of result.rows.filter((item) => item.target === target)) {
      const value = row[key];
      if (!Number.isFinite(value)) throw new Error("\u7ED3\u679C\u5305\u542B\u65E0\u6CD5\u7ED8\u56FE\u7684\u6570\u503C\uFF0C\u8BF7\u68C0\u67E5\u539F\u59CB\u8BA1\u7B97\u3002");
      if (!grouped.has(row.group)) grouped.set(row.group, []);
      grouped.get(row.group).push({ id: row.sample_id, value });
    }
    const groups = [...grouped].map(([name, points]) => {
      const mean = points.reduce((total, point) => total + point.value, 0) / points.length;
      const sd = points.length > 1 ? Math.sqrt(points.reduce((total, point) => total + (point.value - mean) ** 2, 0) / (points.length - 1)) : null;
      if (!Number.isFinite(mean) || sd !== null && !Number.isFinite(sd)) throw new Error("\u6570\u503C\u8DE8\u5EA6\u8D85\u51FA\u56FE\u5F62\u652F\u6301\u8303\u56F4\uFF0C\u8BF7\u67E5\u770B\u539F\u59CB\u7ED3\u679C\u8868\u3002");
      return { name, points, mean, sd };
    });
    if (!groups.length) throw new Error("\u6B64\u76EE\u6807\u57FA\u56E0\u6CA1\u6709\u53EF\u7ED8\u56FE\u7684\u6837\u672C\u3002");
    return { target, key, label, groups };
  }
  function svgElement(parent, tag3, attributes = {}, text2) {
    const node5 = document.createElementNS(namespace, tag3);
    for (const [key, value] of Object.entries(attributes)) node5.setAttribute(key, String(value));
    if (text2 !== void 0) node5.textContent = text2;
    parent.append(node5);
    return node5;
  }
  function plot(data, result) {
    const width = Math.max(720, 140 + data.groups.length * 110), height = 460, left = 105, right = 25, top = 68, bottom = 108;
    const lower = Math.min(0, ...data.groups.map((group) => group.mean - (group.sd ?? 0))), upper = Math.max(...data.groups.flatMap((group) => [group.mean + (group.sd ?? 0), ...group.points.map((point) => point.value)]));
    const minimum = lower < 0 ? lower * 1.08 : 0, maximum = upper > minimum ? upper + (upper - minimum) * 0.12 : minimum + 1;
    if (!Number.isFinite(minimum) || !Number.isFinite(maximum) || !Number.isFinite(maximum - minimum)) throw new Error("\u6570\u503C\u8DE8\u5EA6\u8D85\u51FA\u56FE\u5F62\u5750\u6807\u652F\u6301\u8303\u56F4\uFF0C\u8BF7\u67E5\u770B\u7ED3\u679C\u8868\u3002");
    const ordinate = (value) => height - bottom - (value - minimum) / (maximum - minimum) * (height - top - bottom);
    const svg = document.createElementNS(namespace, "svg");
    svg.setAttribute("width", width);
    svg.setAttribute("height", height);
    svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", data.target + " " + data.label + "\uFF0C\u6837\u672C\u70B9\u548C\u7B97\u672F\u5747\u503C\xB1\u6837\u672CSD");
    svgElement(svg, "title", {}, (result.simulated ? "\u6A21\u62DF\u6570\u636E \xB7 " : "") + data.target + " \xB7 " + data.label);
    svgElement(svg, "desc", {}, "\u6BCF\u70B9\u4E3A\u5408\u5E76\u6280\u672F\u884C\u540E\u7684\u4E00\u4E2A\u6837\u672CID\u3002\u77ED\u6A2A\u7EBF\u4E3A\u7B97\u672F\u5747\u503C\uFF0C\u8BEF\u5DEE\u7EBF\u4E3A\u6837\u672CSD\uFF0C\u4E0D\u662FSEM\u6216\u7F6E\u4FE1\u533A\u95F4\u3002\u4E0D\u8FDB\u884C\u663E\u8457\u6027\u68C0\u9A8C\u3002");
    svgElement(svg, "metadata", {}, JSON.stringify({ algorithm: result.algorithm, method: result.method, formula: result.formula, input_type: result.input_type, target: data.target, reference_gene: result.reference_gene, reference_config: result.reference_config, normalization: result.normalization, reference_summary: result.reference_summary, control_group: result.control_group, calibration: result.calibration, replicate_kind: result.replicate_kind, target_efficiency: result.target_efficiency, reference_efficiency: result.reference_efficiency, quantity_unit: result.quantity_unit, simulated: result.simulated, groups: data.groups }));
    svgElement(svg, "rect", { width, height, fill: "#ffffff" });
    const font = { "font-family": "Arial, Microsoft YaHei, sans-serif", fill: "#234335", "font-size": 12 };
    svgElement(svg, "text", { ...font, x: left, y: 26, "font-size": 17, "font-weight": 600 }, (result.simulated ? "\u6A21\u62DF\u6570\u636E \xB7 " : "") + data.target + " \xB7 " + result.method_name);
    svgElement(svg, "text", { ...font, x: left, y: 47 }, "\u70B9\uFF1D\u6837\u672C ID\uFF1B\u6A2A\u7EBF\uFF1D\u7B97\u672F\u5747\u503C\uFF1B\u8BEF\u5DEE\u7EBF\uFF1D\u6837\u672C SD\uFF08n<2 \u4E0D\u663E\u793A\uFF09\uFF1B\u65E0\u663E\u8457\u6027\u6807\u8BB0");
    for (let tick = 0; tick <= 4; tick++) {
      const value = minimum + (maximum - minimum) * tick / 4, position = ordinate(value);
      svgElement(svg, "line", { x1: left, y1: position, x2: width - right, y2: position, stroke: "#e1e8df" });
      svgElement(svg, "text", { ...font, x: left - 12, y: position + 4, "text-anchor": "end" }, format(value));
    }
    svgElement(svg, "text", { ...font, x: left, y: top - 8 }, data.label);
    svgElement(svg, "line", { x1: left, y1: ordinate(0), x2: width - right, y2: ordinate(0), stroke: "#809384" });
    const spacing = (width - left - right) / data.groups.length;
    for (const [index, group] of data.groups.entries()) {
      const center = left + spacing * (index + 0.5);
      if (group.sd !== null) {
        svgElement(svg, "line", { x1: center, y1: ordinate(group.mean - group.sd), x2: center, y2: ordinate(group.mean + group.sd), stroke: "#315d49", "stroke-width": 2 });
        for (const endpoint of [group.mean - group.sd, group.mean + group.sd]) svgElement(svg, "line", { x1: center - 9, y1: ordinate(endpoint), x2: center + 9, y2: ordinate(endpoint), stroke: "#315d49", "stroke-width": 2 });
      }
      for (const [pointIndex, point] of group.points.entries()) {
        const jitter = group.points.length === 1 ? 0 : (pointIndex * 7 % 13 - 6) * 3;
        const circle = svgElement(svg, "circle", { cx: center + jitter, cy: ordinate(point.value), r: 4, fill: "#648e72", "fill-opacity": 0.7 });
        svgElement(circle, "title", {}, point.id + " \xB7 " + group.name + " \xB7 " + format(point.value));
      }
      svgElement(svg, "line", { x1: center - 24, y1: ordinate(group.mean), x2: center + 24, y2: ordinate(group.mean), stroke: "#173c2b", "stroke-width": 3 });
      const label = svgElement(svg, "text", { ...font, x: center, y: height - bottom + 24, "text-anchor": "middle" }, group.name.length > 12 ? group.name.slice(0, 11) + "\u2026" : group.name);
      svgElement(label, "title", {}, group.name);
      svgElement(svg, "text", { ...font, x: center, y: height - bottom + 44, "text-anchor": "middle" }, "\u6837\u672C ID n=" + group.points.length);
    }
    svgElement(svg, "text", { ...font, x: left, y: height - 30 }, "\u6837\u672C\u5206\u7EC4 \xB7 " + (result.replicate_kind === "biological" ? "\u7528\u6237\u58F0\u660E\u4E3A\u72EC\u7ACB\u751F\u7269\u6837\u672C" : "\u672A\u58F0\u660E\u72EC\u7ACB\u751F\u7269\u91CD\u590D\uFF0Cn \u4E0D\u89E3\u91CA\u4E3A\u751F\u7269\u5B66 n"));
    svgElement(svg, "text", { ...font, x: left, y: height - 10 }, "\u56FE\u5F62\u4F9D\u636E\u5F53\u524D\u6837\u672C\u7ED3\u679C\u751F\u6210\uFF1BSD \u53EF\u8DE8\u8FC7\u96F6\uFF0C\u4E0D\u8868\u793A\u771F\u5B9E\u8868\u8FBE\u91CF\u4E3A\u8D1F\u3002");
    return svg;
  }
  function renderQpcrChart(target, result) {
    const section = document.createElement("section");
    section.className = "qpcr-chart";
    const heading = document.createElement("h3");
    heading.textContent = "\u6837\u672C\u5206\u5E03\u4E0E\u5206\u7EC4\u63CF\u8FF0\u56FE";
    section.append(heading);
    const controls = document.createElement("div");
    controls.className = "cloud-actions spectral-chart-toolbar";
    const label = document.createElement("label");
    label.textContent = "\u76EE\u6807\u57FA\u56E0 ";
    const select = document.createElement("select");
    select.setAttribute("aria-label", "\u56FE\u8868\u76EE\u6807\u57FA\u56E0");
    for (const gene of [...new Set(result.rows.map((row) => row.target))]) {
      const option4 = document.createElement("option");
      option4.value = gene;
      option4.textContent = gene;
      select.append(option4);
    }
    label.append(select);
    controls.append(label);
    const vector = document.createElement("button"), raster = document.createElement("button");
    for (const button4 of [vector, raster]) {
      button4.type = "button";
      button4.className = "button secondary";
    }
    vector.textContent = "\u5BFC\u51FA\u56FE\u5F62 SVG";
    raster.textContent = "\u5BFC\u51FA\u56FE\u5F62 PNG";
    controls.append(vector, raster);
    section.append(controls);
    const viewport = document.createElement("div");
    viewport.className = "qpcr-chart-viewport";
    viewport.tabIndex = 0;
    section.append(viewport);
    const status = document.createElement("p");
    status.className = "cloud-status";
    status.setAttribute("role", "status");
    section.append(status);
    target.append(section);
    const inspection = mountChartInspection(viewport, [
      { name: "\u6837\u672C ID", mark: "sample" },
      { name: "\u7B97\u672F\u5747\u503C", mark: "mean" },
      { name: "\u6837\u672C SD", mark: "sd" }
    ]);
    let current;
    function update() {
      viewport.replaceChildren();
      current = null;
      try {
        current = plot(qpcrChartData(result, select.value), result);
        viewport.append(current);
        status.textContent = "\u56FE\u5F62\u4EC5\u7528\u4E8E\u63CF\u8FF0\uFF1B\u672A\u8BA1\u7B97 p \u503C\u3002\u5BFC\u51FA\u4EC5\u5728\u4E3B\u52A8\u70B9\u51FB\u65F6\u6267\u884C\u3002";
      } catch (error) {
        status.textContent = error.message;
      }
      inspection.panel.hidden = !current;
      inspection.refresh({ preserveSelection: false });
      vector.disabled = raster.disabled = !current;
    }
    select.onchange = update;
    update();
    const blob = () => new Blob([chartMarkup(current)], { type: "image/svg+xml;charset=utf-8" });
    const filename = () => ("ColorLens-qPCR-" + select.value).replace(/[^\p{L}\p{N}_.-]/gu, "_").slice(0, 120);
    vector.onclick = () => {
      if (current) saveBlob(blob(), filename() + ".svg");
    };
    raster.onclick = async () => {
      if (!current) return;
      const svg = current, width = Number(svg.getAttribute("width")) * 2, height = Number(svg.getAttribute("height")) * 2;
      if (width > 8192 || width * height > 32e6) {
        status.textContent = "\u56FE\u5F62\u8FC7\u5BBD\uFF0C\u8BF7\u5BFC\u51FA SVG \u6216\u51CF\u5C11\u5206\u7EC4\u540E\u5BFC\u51FA PNG\u3002";
        return;
      }
      raster.disabled = true;
      select.disabled = true;
      const outputName = filename(), url = URL.createObjectURL(blob());
      try {
        const image = new Image();
        image.src = url;
        await image.decode();
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        canvas.getContext("2d").drawImage(image, 0, 0, width, height);
        const output = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
        if (!output) throw new Error("PNG \u7F16\u7801\u5931\u8D25\uFF0C\u8BF7\u6539\u7528 SVG\u3002");
        saveBlob(output, outputName + ".png");
        status.textContent = "PNG \u5DF2\u8BF7\u6C42\u53E6\u5B58\u4E3A\u6587\u4EF6\u3002";
      } catch (error) {
        status.textContent = error.message;
      } finally {
        URL.revokeObjectURL(url);
        raster.disabled = !current;
        select.disabled = false;
      }
    };
  }

  // engine/web/qpcr.mjs
  var number = (value) => value === null || value === void 0 ? "\u2014" : typeof value === "number" ? String(Number(value.toPrecision(7))) : String(value);
  function textNode(target, tag3, value) {
    const node5 = document.createElement(tag3);
    node5.textContent = value;
    target.append(node5);
    return node5;
  }
  function resultTable(target, headers, values) {
    const scroll = document.createElement("div");
    scroll.className = "table-scroll";
    scroll.tabIndex = 0;
    const table3 = document.createElement("table"), head = document.createElement("thead"), body = document.createElement("tbody"), heading = document.createElement("tr");
    for (const title of headers) {
      const cell2 = textNode(heading, "th", title);
      cell2.scope = "col";
    }
    head.append(heading);
    for (const valuesRow of values) {
      const row = document.createElement("tr");
      for (const value of valuesRow) textNode(row, "td", number(value));
      body.append(row);
    }
    table3.append(head, body);
    scroll.append(table3);
    target.append(scroll);
  }
  function renderQpcrResult(target, result) {
    target.replaceChildren();
    target.classList.add("qpcr-output");
    textNode(target, "h3", result.method_name);
    textNode(target, "p", result.formula);
    textNode(target, "p", `${result.simulated ? "\u6A21\u62DF\u6570\u636E \xB7 " : ""}\u5185\u53C2\uFF1A${result.reference_gene || "\u672A\u586B\u5199 / \u672C\u65B9\u6CD5\u4E0D\u4F7F\u7528"} \xB7 \u5BF9\u7167\uFF1A${result.control_group || "\u672C\u65B9\u6CD5\u4E0D\u4F7F\u7528"} \xB7 ${result.calibration === "paired" ? "\u6309 pair_id \u914D\u5BF9" : result.calibration === "group" ? "\u6BCF\u4E2A\u76EE\u6807\u57FA\u56E0\u7684\u5BF9\u7167\u6837\u672C\u5747\u503C" : "\u65E0\u5BF9\u7167\u6821\u51C6"}`);
    textNode(target, "p", `\u8F93\u5165\uFF1A${result.input_type === "multi_ct" ? "\u591A\u5185\u53C2\u539F\u59CB Ct \u957F\u8868" : result.input_type === "ct" ? "\u539F\u59CB Ct" : "\u5DF2\u6709 \u0394Ct"} \xB7 \u91CD\u590D\u58F0\u660E\uFF1A${{ biological: "\u72EC\u7ACB\u751F\u7269\u6837\u672C", technical: "\u4EC5\u6280\u672F\u91CD\u590D", unknown: "\u672A\u786E\u8BA4" }[result.replicate_kind]}${result.method === "standard" ? "" : result.input_type === "multi_ct" ? ` \xB7 \u76EE\u6807\u6548\u7387\uFF1A${number(result.target_efficiency)}%\uFF1B\u9010\u5185\u53C2\u6548\u7387\u89C1\u914D\u7F6E\u8868` : ` \xB7 \u4F7F\u7528\u7684\u76EE\u6807/\u5185\u53C2\u6548\u7387\uFF1A${number(result.target_efficiency)}% / ${number(result.reference_efficiency)}%`}`);
    textNode(target, "p", "\u540C\u4E00\u76EE\u6807\u57FA\u56E0 + \u6837\u672C ID \u7684\u6280\u672F\u884C\u5148\u5408\u5E76\uFF1Bn \u662F\u6837\u672C ID \u6570\uFF0C\u53EA\u6709\u660E\u786E\u58F0\u660E\u72EC\u7ACB\u751F\u7269\u91CD\u590D\u65F6\u624D\u6709\u751F\u7269\u5B66 n\u3002\u7EC4\u7EDF\u8BA1\u4E0D\u542B\u663E\u8457\u6027\u68C0\u9A8C\u3002");
    renderQpcrChart(target, result);
    if (result.input_type === "multi_ct") {
      textNode(target, "h3", "\u591A\u5185\u53C2\u914D\u7F6E \xB7 \u7528\u6237\u6307\u5B9A\uFF0C\u4E0D\u81EA\u52A8\u8BC1\u660E\u7A33\u5B9A");
      resultTable(target, ["\u5185\u53C2\u57FA\u56E0", "\u58F0\u660E\u6269\u589E\u6548\u7387 %"], result.reference_config.map((reference) => [reference.gene, reference.efficiency_percent]));
      textNode(target, "p", "\u6BCF\u4E2A\u57FA\u56E0\u5148\u72EC\u7ACB\u5E73\u5747\u6280\u672F\u5B54 Ct\uFF0C\u518D\u5C06\u5404\u5185\u53C2\u76F8\u5BF9\u91CF\u7B49\u6743\u51E0\u4F55\u5F52\u4E00\u5316\u3002\u76EE\u6807\u6280\u672F\u5B54\u6570\u53EF\u4E0E\u5185\u53C2\u4E0D\u540C\uFF0C\u4E0D\u6309\u5B54\u53F7\u731C\u6D4B\u914D\u5BF9\u3002\u591A\u5185\u53C2 Pfaffl \u4E0D\u663E\u793A\u4F20\u7EDF \u0394Ct / \u0394\u0394Ct \u6216\u5355\u4E00\u5185\u53C2 Ct\u3002");
      const details = document.createElement("details");
      textNode(details, "summary", "\u67E5\u770B\u9010\u57FA\u56E0 Ct \u5747\u503C\u3001\u6280\u672F\u5B54\u6570\u4E0E\u539F\u59CB\u5B54\u4F4D\u6765\u6E90");
      resultTable(details, ["\u6837\u672C", "\u7EC4", "\u914D\u5BF9 ID", "\u57FA\u56E0", "\u89D2\u8272", "\u5E73\u5747 Ct", "\u6280\u672F\u5B54\u6570", "Ct \u6837\u672C SD"], result.gene_summary.map((row) => [row.sample_id, row.group, row.pair_id, row.gene, row.role === "reference" ? "\u5185\u53C2" : "\u76EE\u6807", row.mean_ct, row.technical_n, row.ct_sd]));
      resultTable(details, ["\u6837\u672C", "\u57FA\u56E0", "\u539F\u59CB Ct", "\u677F\u6B21\uFF08\u4E0D\u81EA\u52A8\u6821\u51C6\uFF09", "\u5B54\u4F4D"], result.gene_rows.map((row) => [row.sample_id, row.gene, row.ct, row.plate_id, row.well]));
      target.append(details);
    }
    if (result.method === "standard") {
      textNode(target, "h3", "\u6807\u51C6\u66F2\u7EBF\u4E0E\u6A21\u677F\u91CF \xB7 " + result.quantity_unit);
      resultTable(target, ["\u76EE\u6807", "\u659C\u7387", "\u622A\u8DDD", "R\xB2", "\u6548\u7387 %", "\u6807\u51C6\u4E0B\u9650", "\u6807\u51C6\u4E0A\u9650"], result.curves.map((curve) => [curve.target, curve.slope, curve.intercept, curve.r_squared, curve.efficiency_percent, curve.min_quantity, curve.max_quantity]));
      resultTable(target, ["\u6837\u672C", "\u76EE\u6807", "\u7EC4", "\u6280\u672F\u884C\u6570", "\u5E73\u5747 Ct", "\u6A21\u677F\u91CF\uFF08" + result.quantity_unit + "\uFF09", "\u662F\u5426\u5916\u63A8", "\u63D0\u793A"], result.rows.map((row) => [row.sample_id, row.target, row.group, row.technical_n, row.ct_target, row.quantity, row.extrapolated ? "\u662F" : "\u5426", row.warnings.join("\uFF1B")]));
    } else {
      textNode(target, "h3", "\u5404\u6837\u672C\u8868\u8FBE\u91CF\u7ED3\u679C");
      resultTable(target, ["\u6837\u672C", "\u76EE\u6807", "\u7EC4", "\u914D\u5BF9 ID", result.input_type === "multi_ct" ? "\u76EE\u6807\u6280\u672F\u5B54\u6570" : "\u6280\u672F\u884C\u6570", "\u5E73\u5747\u76EE\u6807 Ct", result.input_type === "multi_ct" ? "\u7EFC\u5408\u5185\u53C2 Ct\uFF08\u7B49\u6548\u7387\u65F6\uFF09" : "\u5E73\u5747\u5185\u53C2 Ct", "\u5E73\u5747 \u0394Ct", "\u5BF9\u7167 \u0394Ct", "\u0394\u0394Ct", "\u5185\u53C2\u5F52\u4E00\u5316\u76F8\u5BF9\u91CF", "\u8868\u8FBE\u500D\u6570 RQ", "log\u2082FC"], result.rows.map((row) => [row.sample_id, row.target, row.group, row.pair_id || "\u2014", row.technical_n, row.ct_target, row.ct_reference, row.delta_ct, row.calibrator_delta_ct, row.delta_delta_ct, row.normalized_expression, row.fold_change, row.log2_fold_change]));
    }
    textNode(target, "h3", "\u5206\u7EC4\u63CF\u8FF0\u7EDF\u8BA1");
    resultTable(target, ["\u76EE\u6807", "\u7EC4", "\u6837\u672C ID \u6570 n", "\u5DF2\u58F0\u660E\u751F\u7269\u5B66 n", "\u5E73\u5747 \u0394Ct", "\u0394Ct SD", "\u5E73\u5747\u5F52\u4E00\u5316\u91CF", "\u500D\u6570\u7B97\u672F\u5747\u503C", "\u500D\u6570\u51E0\u4F55\u5747\u503C", "\u500D\u6570 SD", "\u5E73\u5747\u6A21\u677F\u91CF", "\u63D0\u793A"], result.groups.map((group) => [group.target, group.group, group.n, group.biological_n, group.mean_delta_ct, group.sd_delta_ct, group.mean_normalized_expression, group.mean_fold_change, group.geometric_fold_change, group.sd_fold_change, group.mean_quantity, group.warnings.join("\uFF1B")]));
    for (const warning of result.warnings) textNode(target, "p", warning);
  }
  var element = (id) => document.getElementById("qpcr-" + id);
  var quoted = (value) => '"' + String(value).replaceAll('"', '""') + '"';
  function quickValues(raw, pairedColumns) {
    const content = raw.trim();
    if (!content) return [];
    return pairedColumns ? content.split(/\r?\n/).filter((line) => line.trim()).map((line) => {
      const values = line.trim().split(/[,\t ]+/);
      if (values.length !== 2) throw new Error("\u539F\u59CB Ct \u6A21\u5F0F\u6BCF\u884C\u9700\u8981\u201C\u76EE\u6807Ct,\u5185\u53C2Ct\u201D\u4E24\u4E2A\u6570\u503C\uFF1B\u8BF7\u5148\u6C47\u603B\u6216\u5339\u914D\u6280\u672F\u91CD\u590D\u3002");
      return values;
    }) : content.split(/[,，;；\s]+/).filter(Boolean).map((value) => [value]);
  }
  function mountQpcr() {
    const panel = document.createElement("section");
    panel.id = "qpcr-workspace";
    panel.className = "panel qpcr-workspace";
    panel.hidden = true;
    panel.innerHTML = `<div class="panel-header"><div><span class="eyebrow">QPCR / RT-QPCR</span><h2>\u4ECE Ct / \u0394Ct \u5230\u53EF\u8FFD\u6EAF\u7684\u8868\u8FBE\u91CF\u7ED3\u679C</h2></div></div><p class="cloud-warning">\u5FEB\u6377\u4E0E\u6279\u91CF\u4E24\u79CD\u5165\u53E3\u4F7F\u7528\u540C\u4E00\u8BA1\u7B97\u5185\u6838\u3002\u0394Ct\uFF1D\u76EE\u6807 Ct\u2212\u5185\u53C2 Ct\u3002\u76F8\u5BF9\u8868\u8FBE\u500D\u6570\u4E0D\u662F\u7EDD\u5BF9\u62F7\u8D1D\u6570\uFF1B\u6807\u51C6\u66F2\u7EBF\u6CD5\u5FC5\u987B\u63D0\u4F9B\u5DF2\u77E5\u6807\u51C6\u54C1\uFF0CPfaffl \u5FC5\u987B\u63D0\u4F9B\u76EE\u6807\u548C\u5185\u53C2\u539F\u59CB Ct\u3002\u4E0D\u8FDB\u884C\u663E\u8457\u6027\u68C0\u9A8C\u3002</p><div class="qpcr-fields"><label>\u8F93\u5165\u7248\u672C<select id="qpcr-entrymode"><option value="quick">\u5FEB\u6377\u8BA1\u7B97 \xB7 \u5C11\u91CF\u6837\u672C</option><option value="batch">\u6279\u91CF\u5206\u6790 \xB7 CSV / Excel \u7C98\u8D34\u8868\u683C</option></select></label><label>\u8BA1\u7B97\u65B9\u6CD5<select id="qpcr-method">${Object.entries(qpcrMethods).map(([key, label]) => `<option value="${key}"${key === "ddct" ? " selected" : ""}>${label}</option>`).join("")}</select></label><label>\u8F93\u5165\u6570\u503C\u7C7B\u578B<select id="qpcr-input-type"><option value="dct">\u5DF2\u6709 \u0394Ct</option><option value="ct">\u539F\u59CB Ct\uFF08\u81EA\u52A8\u8BA1\u7B97 \u0394Ct\uFF09</option></select></label><label>\u76EE\u6807\u57FA\u56E0\uFF08\u6279\u91CF target \u5217\u53EF\u8986\u76D6\uFF09<input id="qpcr-target-gene" maxlength="80" placeholder="\u4F8B\u5982 IL6"></label><label id="qpcr-reference-label">\u5185\u53C2\u57FA\u56E0<input id="qpcr-reference-gene" maxlength="80" placeholder="\u4F8B\u5982 GAPDH\uFF1B\u9700\u6309\u5B9E\u9A8C\u9A8C\u8BC1\u7A33\u5B9A\u6027"></label><label id="qpcr-control-label">\u5BF9\u7167\u7EC4\u540D\u79F0<input id="qpcr-control-group" maxlength="80" value="\u5BF9\u7167\u7EC4"></label><label id="qpcr-treated-label">\u5FEB\u6377\u7248\u5904\u7406\u7EC4\u540D\u79F0<input id="qpcr-treated-group" maxlength="80" value="\u5904\u7406\u7EC4"></label><label id="qpcr-calibration-label">\u5BF9\u7167\u6821\u51C6\u65B9\u5F0F<select id="qpcr-calibration"><option value="group">\u6BCF\u4E2A\u76EE\u6807\u57FA\u56E0\u7684\u5BF9\u7167\u6837\u672C\u5747\u503C</option><option value="paired">\u914D\u5BF9\uFF1A\u6279\u91CF\u7528 pair_id\uFF0C\u5FEB\u6377\u6309\u884C\u4E00\u4E00\u5BF9\u5E94</option></select></label><label>\u91CD\u590D\u7C7B\u578B\u58F0\u660E<select id="qpcr-replicate-kind"><option value="unknown">\u672A\u786E\u8BA4 \xB7 \u4E0D\u79F0\u4E3A\u751F\u7269\u5B66 n</option><option value="biological">\u6BCF\u4E2A\u6837\u672C ID \u662F\u72EC\u7ACB\u751F\u7269\u6837\u672C</option><option value="technical">\u4EC5\u6280\u672F\u91CD\u590D \xB7 \u4E0D\u80FD\u7B97\u751F\u7269\u5B66 n</option></select></label><label id="qpcr-target-efficiency-label">\u76EE\u6807\u6269\u589E\u6548\u7387 %\uFF08100 \u8868\u793A\u6BCF\u8F6E\u7FFB\u500D\uFF09<input id="qpcr-target-efficiency" type="number" value="100" min="0.000001" max="200" step="any"></label><label id="qpcr-reference-efficiency-label">\u5185\u53C2\u6269\u589E\u6548\u7387 %<input id="qpcr-reference-efficiency" type="number" value="100" min="0.000001" max="200" step="any"></label></div><p id="qpcr-method-help" class="cloud-status"></p><div id="qpcr-quick" class="qpcr-quick"><label>\u6837\u672C / \u5904\u7406\u7EC4\u6570\u503C<textarea id="qpcr-quick-samples" rows="4" maxlength="12000" placeholder="\u6BCF\u884C\u4E00\u4E2A\u5DF2\u5408\u5E76\u6280\u672F\u91CD\u590D\u7684\u72EC\u7ACB\u6837\u672C \u0394Ct\uFF0C\u4F8B\u5982 4"></textarea></label><label id="qpcr-quick-controls-label">\u5BF9\u7167\u7EC4\u6570\u503C\uFF08\u53EA\u77E5\u9053\u5747\u503C\u5C31\u53EA\u586B\u4E00\u884C\uFF09<textarea id="qpcr-quick-controls" rows="4" maxlength="12000" placeholder="\u4F8B\u5982 6"></textarea></label><p>\u0394Ct \u53EF\u7528\u6362\u884C\u6216\u9017\u53F7\u5206\u9694\uFF1B\u539F\u59CB Ct \u6A21\u5F0F\u6BCF\u884C\u586B\u201C\u76EE\u6807Ct,\u5185\u53C2Ct\u201D\u3002\u5FEB\u6377\u7248\u6BCF\u884C\u4F1A\u751F\u6210\u4E00\u4E2A\u6837\u672C ID\uFF0C\u4E0D\u628A\u540C\u4E00\u884C\u5F53\u4F5C\u591A\u4E2A\u91CD\u590D\u3002\u9700\u8981\u540C\u4E00\u6837\u672C\u591A\u4E2A\u6280\u672F\u5B54\u65F6\u8BF7\u7528\u6279\u91CF\u7248\u3002</p></div><div id="qpcr-batch" hidden><div class="cloud-actions"><button id="qpcr-import" type="button" class="button secondary" data-optic="import">\u5BFC\u5165\u8868\u683C</button><span id="qpcr-filename">\u4E5F\u53EF\u76F4\u63A5\u7C98\u8D34\u5E26\u8868\u5934\u7684 Excel \u8868\u683C</span></div><label>\u6279\u91CF\u6570\u636E<textarea id="qpcr-csv" rows="9" maxlength="200000" spellcheck="false"></textarea></label><p id="qpcr-csv-help" class="cloud-status"></p><p>\u6BCF\u884C\u4E00\u6761\u8F93\u5165\uFF1B\u76F8\u540C target + sample_id \u7684\u591A\u884C\u5408\u5E76\u4E3A\u6280\u672F\u91CD\u590D\u3002\u4E0D\u540C\u72EC\u7ACB\u6837\u672C\u5FC5\u987B\u7528\u4E0D\u540C ID\uFF1Btarget \u53EF\u7701\u7565\uFF0Cpair_id \u4EC5\u5728\u914D\u5BF9\u65F6\u5FC5\u586B\u3002\u6700\u591A 512 \u884C\uFF0C\u4E0D\u81EA\u52A8\u5220\u9664\u5F02\u5E38\u6216\u672A\u6269\u589E\u6570\u636E\u3002</p></div><section id="qpcr-standards" hidden><h3>\u672C\u6279\u6B21\u5DF2\u77E5\u6807\u51C6\u54C1\uFF08\u4E0D\u53EF\u53EA\u586B \u0394Ct\uFF09</h3><label>\u6807\u51C6\u54C1\u8868\u683C<textarea id="qpcr-standards-csv" rows="5" maxlength="100000" placeholder="quantity,ct&#10;1,40&#10;10,36.6780719051&#10;100,33.3561438102"></textarea></label><label>\u6807\u51C6\u54C1\u6570\u91CF\u5355\u4F4D<input id="qpcr-quantity-unit" maxlength="40" placeholder="\u4F8B\u5982 copies/\u53CD\u5E94 \u6216 ng/\u53CD\u5E94\uFF0C\u5FC5\u987B\u4E0E\u6807\u51C6\u54C1\u4E00\u81F4"></label><p>\u81F3\u5C11 3 \u4E2A\u4E0D\u540C\u6B63\u6570\u91CF\u3002\u53EF\u52A0 target \u5217\uFF0C\u4E3A\u6BCF\u4E2A\u76EE\u6807\u57FA\u56E0\u5206\u522B\u63D0\u4F9B\u6807\u51C6\u3002\u5404\u6570\u91CF\u6280\u672F\u5B54\u5148\u5E73\u5747 Ct\uFF0C\u518D\u6309\u6D53\u5EA6\u7B49\u6743\u62DF\u5408\uFF1B\u8FD9\u4E0D\u4EE3\u8868\u5DF2\u9A8C\u8BC1\u5B9A\u91CF\u8303\u56F4\u3002\u672A\u81EA\u52A8\u6821\u6B63\u63D0\u53D6\u3001\u9006\u8F6C\u5F55\u6216\u7A00\u91CA\u3002</p></section><label class="cloud-consent"><input id="qpcr-assumptions" type="checkbox">\u6211\u786E\u8BA4\u8F93\u5165\u7C7B\u578B\u4E0E \u0394Ct \u5B9A\u4E49\uFF0C\u7406\u89E3\u6240\u9009\u65B9\u6CD5\u7684\u6548\u7387\u3001\u5185\u53C2\u3001\u5BF9\u7167/\u6807\u51C6\u54C1\u524D\u63D0\uFF1B\u8F6F\u4EF6\u65E0\u6CD5\u4EE3\u66FF\u539F\u59CB\u66F2\u7EBF\u4E0E\u5B9E\u9A8C\u6709\u6548\u6027\u68C0\u67E5\u3002</label><label class="cloud-consent"><input id="qpcr-simulated" type="checkbox">\u8FD9\u662F\u6A21\u62DF / \u6F14\u793A\u6570\u636E</label><div class="cloud-actions"><button id="qpcr-calculate" class="button primary" data-optic="graph">\u8BA1\u7B97\u8868\u8FBE\u91CF</button><button id="qpcr-save" class="button secondary" data-optic="write">\u4FDD\u5B58 qPCR \u5206\u6790\u5FEB\u7167</button><button id="qpcr-demo" class="button secondary">\u8F7D\u5165\u660E\u786E\u6807\u8BB0\u7684\u6A21\u62DF\u6570\u636E</button><button id="qpcr-clear" class="button secondary">\u6E05\u7A7A\u8F93\u5165\uFF0C\u5F00\u59CB\u65B0\u6570\u636E</button></div><p id="qpcr-status" class="cloud-status" role="status" aria-live="polite"></p><div id="qpcr-result" aria-live="polite"></div><input id="qpcr-file" type="file" accept=".xlsx,.csv,.tsv,.txt,text/csv,text/tab-separated-values" hidden>`;
    document.getElementById("instrument-workspace").after(panel);
    const multiOption = document.createElement("option");
    multiOption.value = "multi_ct";
    multiOption.textContent = "\u591A\u5185\u53C2\u539F\u59CB Ct \xB7 \u957F\u8868\uFF082\u20135 \u4E2A\u5185\u53C2\uFF09";
    element("input-type").append(multiOption);
    const configuration = document.createElement("section");
    configuration.id = "qpcr-multiref-config";
    configuration.hidden = true;
    configuration.innerHTML = '<h3>\u591A\u5185\u53C2\u914D\u7F6E</h3><label>\u5DF2\u9A8C\u8BC1\u5185\u53C2\u53CA\u5404\u81EA\u6548\u7387\uFF08CSV / TSV\uFF09<textarea id="qpcr-reference-genes-csv" rows="4" maxlength="20000" placeholder="gene,efficiency_percent&#10;GAPDH,100&#10;ACTB,100"></textarea></label><p>\u660E\u786E\u586B\u5199 2\u20135 \u4E2A\u4E0D\u540C\u5185\u53C2\uFF0C100 \u8868\u793A\u6269\u589E\u56E0\u5B50 2\u3002\u6240\u9009\u5185\u53C2\u9700\u81EA\u884C\u9A8C\u8BC1\u7A33\u5B9A\u6027\uFF1B\u672C\u529F\u80FD\u4E0D\u81EA\u52A8\u8FD0\u884C geNorm / NormFinder\u3002\u0394Ct / \u0394\u0394Ct \u6A21\u578B\u6BCF\u4E2A\u5185\u53C2\u586B 100\uFF1B\u7B49\u6548\u7387\u6CD5\u4E0E\u76EE\u6807\u6548\u7387\u76F8\u540C\uFF1B\u6548\u7387\u4E0D\u540C\u65F6\u7528 Pfaffl\uFF0C\u5E76\u586B\u5199\u76EE\u6807\u53CA\u6BCF\u4E2A\u5185\u53C2\u6548\u7387\u3002</p><p>\u539F\u59CB\u957F\u8868\u6BCF\u884C\u4E3A\u4E00\u4E2A\u6837\u672C\u3001\u4E00\u4E2A\u57FA\u56E0\u7684\u4E00\u6761 Ct\u3002\u6240\u6709\u6837\u672C\u9700\u63D0\u4F9B\u76F8\u540C\u76EE\u6807\u96C6\u5408\u548C\u6BCF\u4E2A\u6240\u9009\u5185\u53C2\uFF1B\u7F3A\u5931\u3001\u672A\u6269\u589E\u6216 Ct=0 \u4F1A\u62D2\u7EDD\uFF0C\u4E0D\u81EA\u52A8\u63D2\u8865\u3002\u53EF\u9644 plate_id / well \u8FFD\u6EAF\uFF0C\u4F46\u4E0D\u81EA\u52A8\u8FDB\u884C\u8DE8\u677F\u6821\u51C6\u3002</p>';
    element("batch").before(configuration);
    const multiDemo = document.createElement("button");
    multiDemo.id = "qpcr-multiref-demo";
    multiDemo.className = "button secondary";
    multiDemo.type = "button";
    multiDemo.textContent = "\u8F7D\u5165\u591A\u5185\u53C2\u6A21\u62DF\u6570\u636E";
    element("demo").after(multiDemo);
    let filename = "pasted-qpcr.csv", simulatedLocked = false, activeInputType = "dct";
    let currentMethod = element("method").value;
    const inputTools = document.createElement("div");
    inputTools.className = "input-tools";
    const inputHeading = document.createElement("h3");
    inputHeading.textContent = "\u6837\u672C\u6570\u636E";
    inputTools.append(inputHeading, element("demo"), multiDemo, element("clear"));
    element("quick").before(inputTools);
    element("result").after(element("save"));
    let generation = 0;
    function invalidate() {
      ++generation;
      state.instrumentResult = null;
      element("save").hidden = true;
      element("result").replaceChildren();
      element("status").textContent = "\u8F93\u5165\u5DF2\u66F4\u6539\uFF0C\u8BF7\u91CD\u65B0\u8BA1\u7B97\uFF1B\u5DF2\u4FDD\u5B58\u7684\u5FEB\u7167\u4E0D\u4F1A\u6539\u52A8\u3002";
    }
    function sync() {
      currentMethod = element("method").value;
      element("save").hidden = state.instrumentResult?.measurement !== "qpcr";
      const method = element("method").value, absolute = method === "standard", comparison = ["ddct", "efficiency", "pfaffl"].includes(method), rawRequired = ["pfaffl", "standard"].includes(method);
      if (absolute || rawRequired && element("input-type").value === "dct") element("input-type").value = "ct";
      element("input-type").disabled = state.busy || absolute;
      element("input-type").querySelector('option[value="dct"]').disabled = rawRequired;
      multiOption.disabled = absolute;
      element("simulated").disabled = state.busy || simulatedLocked;
      if (element("input-type").value !== activeInputType) {
        if (activeInputType === "multi_ct") element("reference-gene").value = "";
        activeInputType = element("input-type").value;
        for (const identifier of ["quick-samples", "quick-controls", "csv"]) element(identifier).value = "";
        element("assumptions").checked = false;
        element("status").textContent = "Ct\u3001\u0394Ct \u4E0E\u591A\u5185\u53C2\u957F\u8868\u4E0D\u80FD\u76F4\u63A5\u4E92\u6362\uFF1B\u5DF2\u6E05\u7A7A\u65E7\u6570\u503C\uFF0C\u8BF7\u6309\u65B0\u8F93\u5165\u7C7B\u578B\u91CD\u65B0\u586B\u5199\u3002";
      }
      const multi = element("input-type").value === "multi_ct";
      if (multi) element("entrymode").value = "batch";
      element("entrymode").querySelector('option[value="quick"]').disabled = multi;
      configuration.hidden = !multi;
      const quick = element("entrymode").value === "quick", raw = element("input-type").value === "ct";
      element("quick").hidden = !quick;
      element("batch").hidden = quick;
      element("standards").hidden = !absolute;
      element("reference-label").hidden = absolute || multi;
      element("target-gene").closest("label").hidden = multi;
      element("control-label").hidden = !comparison;
      element("calibration-label").hidden = !comparison;
      element("quick-controls-label").hidden = !comparison;
      element("treated-label").hidden = !quick;
      element("target-efficiency-label").hidden = !["efficiency", "pfaffl"].includes(method);
      element("reference-efficiency-label").hidden = method !== "pfaffl" || multi;
      const columns = multi ? "sample_id,group,gene,ct" : raw ? absolute ? "sample_id,group,ct_target" : "sample_id,group,ct_target,ct_reference" : "sample_id,group,delta_ct";
      element("csv").placeholder = columns;
      element("csv-help").textContent = "\u5FC5\u9700\u8868\u5934\uFF1A" + columns + "\uFF1BCSV \u6216\u5236\u8868\u7B26\u5206\u9694\uFF0C\u6570\u5B57\u4F7F\u7528\u5C0F\u6570\u70B9\u3002";
      element("method-help").textContent = absolute ? "\u6807\u51C6\u66F2\u7EBF\u8BA1\u7B97\u4E0E\u6807\u51C6\u54C1\u540C\u5355\u4F4D\u7684\u6A21\u677F\u91CF\uFF0C\u4E0D\u662F\u76F4\u63A5\u7531 \u0394Ct \u5F97\u5230\u7684\u7EDD\u5BF9 mRNA \u8868\u8FBE\u91CF\u3002" : method === "pfaffl" ? "Pfaffl \u9700\u8981\u76EE\u6807\u548C\u5185\u53C2\u5404\u81EA\u7684\u539F\u59CB Ct\u3001\u5404\u81EA\u7684\u6269\u589E\u6548\u7387\uFF08\u767E\u5206\u6570\uFF09\uFF0C\u4EE5\u53CA\u672C\u76EE\u6807\u57FA\u56E0\u5BF9\u7167\u3002\u6548\u7387\u4E0D\u540C\u4E0D\u80FD\u53EA\u7528 \u0394Ct\u3002" : method === "efficiency" ? "\u7B49\u6548\u7387\u6821\u6B63\u8981\u6C42\u76EE\u6807\u548C\u5185\u53C2\u5177\u6709\u76F8\u540C\u4E14\u5DF2\u9A8C\u8BC1\u7684\u6269\u589E\u6548\u7387\uFF1B\u4E0D\u540C\u6548\u7387\u8BF7\u9009 Pfaffl\u3002" : method === "dct" ? "\u6CA1\u6709\u5904\u7406/\u5BF9\u7167\u6BD4\u8F83\uFF0C\u53EA\u8BA1\u7B97\u5185\u53C2\u5F52\u4E00\u5316\u76F8\u5BF9\u91CF 2^(-\u0394Ct)\uFF1B\u57FA\u6570 2 \u9700\u8981\u63A5\u8FD1 100% \u7684\u6269\u589E\u6548\u7387\u3002" : "\u5148\u6309\u76EE\u6807\u57FA\u56E0\u9009\u62E9\u5BF9\u7167\uFF0C\u518D\u8BA1\u7B97 \u0394\u0394Ct \u548C 2^(-\u0394\u0394Ct)\u3002\u76EE\u6807\u53CA\u5185\u53C2\u6269\u589E\u6548\u7387\u5E94\u63A5\u8FD1 100% \u4E14\u76F8\u8FD1\u3002";
      if (multi) element("csv-help").textContent += " \u53EF\u9009 pair_id,plate_id,well\uFF1B\u6BCF\u4E2A\u6837\u672C ID \u5FC5\u987B\u5305\u542B\u5168\u90E8\u76EE\u6807\u4E0E\u6240\u9009\u5185\u53C2\uFF0C\u6280\u672F\u5B54\u5148\u6309\u57FA\u56E0\u5206\u522B\u6C47\u603B\u3002";
      element("quick-samples").placeholder = raw ? absolute ? "\u6BCF\u884C\u4E00\u4E2A\u76EE\u6807 Ct\uFF0C\u4F8B\u5982 35.6780719" : "\u6BCF\u884C \u76EE\u6807Ct,\u5185\u53C2Ct\uFF0C\u4F8B\u5982 24,20" : "\u6BCF\u884C\u4E00\u4E2A \u0394Ct\uFF0C\u4F8B\u5982 4";
      if (state.instrumentResult?.measurement === "qpcr") renderQpcrResult(element("result"), state.instrumentResult);
      else element("result").replaceChildren();
    }
    function payload() {
      const method = element("method").value, raw = element("input-type").value === "ct", absolute = method === "standard", comparison = ["ddct", "efficiency", "pfaffl"].includes(method), target = element("target-gene").value.trim() || "\u76EE\u6807\u57FA\u56E0";
      let csv = element("csv").value;
      if (element("entrymode").value === "quick") {
        const samples = quickValues(element("quick-samples").value, raw && !absolute), controls = comparison ? quickValues(element("quick-controls").value, raw) : [];
        if (!samples.length) throw new Error("\u8BF7\u81F3\u5C11\u8F93\u5165\u4E00\u4E2A\u6837\u672C\u6570\u503C\u3002");
        if (comparison && !controls.length) throw new Error("\u6B64\u65B9\u6CD5\u9700\u8981\u5BF9\u7167\u7EC4\u6570\u503C\uFF1B\u6CA1\u6709\u5BF9\u7167\u53EF\u9009\u62E9 2^(-\u0394Ct)\u3002");
        if (comparison && element("control-group").value.trim() === element("treated-group").value.trim()) throw new Error("\u5FEB\u6377\u7248\u7684\u5BF9\u7167\u7EC4\u4E0E\u5904\u7406\u7EC4\u4E0D\u80FD\u540C\u540D\uFF0C\u4EE5\u514D\u6DF7\u6210\u540C\u4E00\u7EC4\u3002");
        if (comparison && element("calibration").value === "paired" && controls.length !== samples.length) throw new Error("\u5FEB\u6377\u914D\u5BF9\u8981\u6C42\u5BF9\u7167\u548C\u6837\u672C\u884C\u6570\u4E00\u81F4\uFF0C\u5E76\u7531\u4F60\u786E\u8BA4\u6309\u8F93\u5165\u987A\u5E8F\u4E00\u4E00\u5BF9\u5E94\u3002");
        const lines = [["sample_id", "group", "target", "pair_id", ...raw ? absolute ? ["ct_target"] : ["ct_target", "ct_reference"] : ["delta_ct"]]];
        for (const [prefix, group, values] of [["C", element("control-group").value, controls], ["S", element("treated-group").value, samples]]) for (const [index, valuesRow] of values.entries()) lines.push([prefix + (index + 1), group, target, "P" + (index + 1), ...valuesRow]);
        csv = lines.map((line) => line.map(quoted).join(",")).join("\n");
      }
      return { assay_id: "qpcr", csv, method, input_type: element("input-type").value, reference_genes_csv: element("input-type").value === "multi_ct" ? element("reference-genes-csv").value : null, target_gene: target, reference_gene: element("reference-gene").value.trim(), control_group: element("control-group").value.trim(), calibration: element("calibration").value, replicate_kind: element("replicate-kind").value, target_efficiency: element("target-efficiency").value, reference_efficiency: element("reference-efficiency").value, standards_csv: element("standards-csv").value, quantity_unit: element("quantity-unit").value.trim(), assumptions_confirmed: element("assumptions").checked, simulated: element("simulated").checked, filename, experiment: experiment(), mode: state.mode, ...window.ColorLensNotebook.analysisLink() };
    }
    async function calculate() {
      if (state.busy) return;
      setBusy(true, "\u8BA1\u7B97 qPCR\u2026");
      element("status").textContent = "\u6B63\u5728\u8BA1\u7B97\u8868\u8FBE\u91CF\u2026";
      try {
        state.instrumentResult = await api("/api/instrument/analyze", payload());
        renderQpcrResult(element("result"), state.instrumentResult);
        showArrival(element("result"));
        element("status").textContent = "\u8BA1\u7B97\u5B8C\u6210 \xB7 \u7ED3\u679C\u4EC5\u6839\u636E\u5F53\u524D\u8F93\u5165\uFF0C\u5C1A\u672A\u4FDD\u5B58\u3002";
      } catch (error) {
        state.instrumentResult = null;
        element("result").replaceChildren();
        element("status").textContent = error.message;
      } finally {
        setBusy(false);
      }
    }
    async function save() {
      if (state.busy) return;
      if (state.instrumentResult?.measurement !== "qpcr") {
        element("status").textContent = "\u8BF7\u5148\u8BA1\u7B97\u5F53\u524D qPCR \u8F93\u5165\uFF0C\u518D\u4FDD\u5B58\u3002";
        return;
      }
      try {
        await window.ColorLensNotebook.prepareAnalysis();
      } catch (error) {
        element("status").textContent = error.message;
        return;
      }
      setBusy(true, "\u4FDD\u5B58 qPCR\u2026");
      try {
        const saved = await api("/api/instrument/export", payload());
        await window.ColorLensNotebook.analysisSaved(saved);
        state.savedId = saved.id;
        element("status").textContent = "qPCR \u8F93\u5165\u3001\u65B9\u6CD5\u548C\u7ED3\u679C\u5DF2\u4FDD\u5B58\u5230\u539F\u5B9E\u9A8C\u3002\u65E5\u5E38\u53EF\u5728\u5206\u6790\u5FEB\u7167\u4E2D\u672C\u673A\u67E5\u770B\uFF0C\u4E0D\u9700\u8981\u4E0B\u8F7D\u3002";
        document.getElementById("saved-path").value = saved.path;
        document.getElementById("download-link").href = saved.download_url;
        document.getElementById("export-note").textContent = "\u4FDD\u5B58\u4E86\u539F\u59CB\u8F93\u5165\u8868\u3001\u65B9\u6CD5\u53CA\u6548\u7387/\u5BF9\u7167\u8BBE\u7F6E\u3001\u6837\u672C\u7ED3\u679C\u3001\u5206\u7EC4\u63CF\u8FF0\u7EDF\u8BA1\u548C\u6821\u9A8C\u6E05\u5355\u3002\u53EA\u6709\u4E3B\u52A8\u70B9\u51FB\u4E0B\u8F7D\u624D\u751F\u6210 ZIP\u3002" + (saved.simulated ? " \u6B64\u5FEB\u7167\u662F\u6A21\u62DF\u6570\u636E\u3002" : "");
        document.querySelector("#export-dialog>p").textContent = "qPCR \u8868\u8FBE\u91CF\u7ED3\u679C\u5DF2\u5173\u8054\u4FDD\u5B58\u3002";
        document.querySelector("#export-dialog .export-file-list").innerHTML = "<span>\u539F\u59CB\u8F93\u5165 CSV</span><span>\u6837\u672C\u7ED3\u679C CSV</span><span>\u5206\u7EC4\u7EDF\u8BA1 CSV</span><span>\u65B9\u6CD5\u4E0E\u53C2\u6570 JSON</span><span>\u6807\u51C6\u54C1\uFF08\u5982\u6709\uFF09</span><span>SHA-256 \u6E05\u5355</span>";
        if (element("input-type").value === "multi_ct") for (const title of ["\u591A\u5185\u53C2\u914D\u7F6E\u4E0E\u6548\u7387", "\u9010\u57FA\u56E0\u539F\u59CB Ct", "\u9010\u57FA\u56E0\u4E0E\u5185\u53C2\u6C47\u603B"]) textNode(document.querySelector("#export-dialog .export-file-list"), "span", title);
        document.getElementById("export-dialog").showModal();
      } catch (error) {
        element("status").textContent = error.message;
      } finally {
        setBusy(false);
      }
    }
    function loadCsv(raw, name, simulated) {
      const columns = Object.keys(parseCsv2(raw, [])[0]);
      const types2 = [columns.includes("ct_target") && "ct", columns.includes("gene") && columns.includes("ct") && "multi_ct", columns.includes("delta_ct") && "dct"].filter(Boolean);
      if (types2.length !== 1) throw Error("\u9700\u8981\u660E\u786E\u7684\u4E00\u79CD qPCR \u8BFB\u6570\u5217\uFF0C\u8BF7\u68C0\u67E5\u8868\u5934\u3002");
      if (types2[0] === "dct" && element("method").value === "pfaffl" || types2[0] !== "ct" && element("method").value === "standard") throw Error("\u8868\u683C\u5217\u4E0E\u5F53\u524D\u65B9\u6CD5\u4E0D\u5339\u914D\uFF0C\u8BF7\u5148\u6838\u5BF9\u65B9\u6CD5\u3002");
      element("entrymode").value = "batch";
      element("csv").value = raw;
      element("input-type").value = types2[0];
      activeInputType = element("input-type").value;
      element("quick-samples").value = "";
      element("quick-controls").value = "";
      filename = name;
      simulatedLocked = Boolean(simulated);
      element("simulated").checked = Boolean(simulated);
      element("filename").textContent = name;
      element("assumptions").checked = false;
      invalidate();
      sync();
      element("status").textContent = "\u6570\u636E\u5DF2\u8F7D\u5165\uFF1B\u8BF7\u68C0\u67E5\u65B9\u6CD5\u3001\u5185\u53C2\u3001\u5BF9\u7167\u7EC4\u4E0E\u91CD\u590D\u7C7B\u578B\uFF0C\u518D\u786E\u8BA4\u5E76\u8BA1\u7B97\u3002";
    }
    const modeControls = ["entrymode", "method", "input-type"].map(element);
    const readoutFields = ["quick-controls", "quick-samples", "csv", "standards-csv"];
    function hasInput(realOnly = false) {
      return (!realOnly || !element("simulated").checked) && readoutFields.some((id) => element(id).value.trim());
    }
    function clearInputs() {
      for (const id of [...readoutFields, "quantity-unit", "target-gene", "reference-gene", "reference-genes-csv"]) element(id).value = "";
      simulatedLocked = false;
      element("simulated").checked = false;
      element("assumptions").checked = false;
      filename = "pasted-qpcr.csv";
      element("filename").textContent = "\u4E5F\u53EF\u76F4\u63A5\u7C98\u8D34\u5E26\u8868\u5934\u7684 Excel \u8868\u683C";
      invalidate();
      sync();
    }
    panel.addEventListener("input", (event) => {
      if (event.target.matches("input,textarea,select") && !modeControls.includes(event.target) && !element("result").contains(event.target)) invalidate();
    });
    for (const control of modeControls) control.addEventListener("change", async () => {
      const method = element("method").value, type = element("input-type").value;
      const nextType = method === "standard" || method === "pfaffl" && type === "dct" ? "ct" : type;
      if (nextType !== activeInputType && ["quick-controls", "quick-samples", "csv"].some((id) => element(id).value.trim())) {
        const previousMethod = currentMethod, previousType = activeInputType, route = location.hash;
        element("method").value = previousMethod;
        element("input-type").value = previousType;
        if (!await window.ColorLensNotebook.confirmAction(
          "\u6E05\u7A7A\u8BFB\u6570\u5E76\u5207\u6362",
          "Ct\u3001\u0394Ct \u548C\u591A\u5185\u53C2\u957F\u8868\u4F7F\u7528\u4E0D\u540C\u683C\u5F0F\u3002\u5207\u6362\u540E\u8BF7\u6309\u65B0\u683C\u5F0F\u91CD\u65B0\u586B\u5199\u6837\u672C\u8BFB\u6570\u3002",
          { invoker: control }
        )) return;
        if (state.busy || state.assayId !== "qpcr" || location.hash !== route || currentMethod !== previousMethod || activeInputType !== previousType) return;
        element("method").value = method;
        element("input-type").value = type;
      }
      element("assumptions").checked = false;
      invalidate();
      sync();
    });
    element("calculate").onclick = calculate;
    element("save").onclick = save;
    element("import").onclick = () => element("file").click();
    element("file").onchange = async () => {
      const file = element("file").files[0];
      element("file").value = "";
      if (file) await window.ColorLensCloud.previewValues(file, "qPCR", loadCsv);
    };
    element("demo").onclick = async () => {
      if (state.busy) return;
      const token2 = ++generation, route = location.hash;
      const live = () => token2 === generation && location.hash === route && state.assayId === "qpcr" && state.path === "instrument" && !state.busy;
      try {
        const demo = await api("/api/instrument/demo", { assay_id: "qpcr" });
        if (!live() || document.querySelector("#reading-photo-dialog[open]")) return;
        element("method").value = demo.method;
        element("input-type").value = demo.input_type;
        activeInputType = demo.input_type;
        element("target-gene").value = "IL6";
        element("reference-gene").value = "GAPDH";
        element("control-group").value = "\u5BF9\u7167\u7EC4";
        element("treated-group").value = "\u5904\u7406\u7EC4";
        element("calibration").value = "group";
        element("replicate-kind").value = "biological";
        element("quick-controls").value = "6\n6";
        element("quick-samples").value = "4\n4";
        element("csv").value = demo.csv;
        filename = demo.filename;
        element("filename").textContent = filename;
        simulatedLocked = true;
        element("simulated").checked = true;
        element("assumptions").checked = false;
        invalidate();
        sync();
        element("status").textContent = "\u5DF2\u8F7D\u5165\u6A21\u62DF\u6570\u636E\uFF1A\u5BF9\u7167 \u0394Ct=6\u3001\u5904\u7406 \u0394Ct=4\uFF0C\u9884\u671F \u0394\u0394Ct=-2\u3001\u8868\u8FBE\u500D\u6570=4\u3002\u786E\u8BA4\u65B9\u6CD5\u524D\u63D0\u540E\u8BA1\u7B97\u3002";
      } catch (error) {
        if (live()) element("status").textContent = error.message;
      }
    };
    window.addEventListener("hashchange", () => {
      ++generation;
    });
    element("clear").onclick = async () => {
      const route = location.hash;
      if (await window.ColorLensNotebook.confirmAction("\u6E05\u7A7A qPCR \u8F93\u5165", "\u6E05\u7A7A\u672C\u9875\u8F93\u5165\u540E\u53EF\u4EE5\u5F00\u59CB\u4E00\u4EFD\u65B0\u6570\u636E\u3002\u5DF2\u4FDD\u5B58\u7684\u7ED3\u679C\u4ECD\u53EF\u5728\u5206\u6790\u5FEB\u7167\u4E2D\u67E5\u770B\u3002") && location.hash === route && state.assayId === "qpcr" && !state.busy) clearInputs();
    };
    multiDemo.onclick = async () => {
      if (state.busy) return;
      setBusy(true, "\u8F7D\u5165\u591A\u5185\u53C2\u6A21\u62DF\u6570\u636E\u2026");
      try {
        const demo = await api("/api/instrument/demo", { assay_id: "qpcr", input_type: "multi_ct" });
        element("method").value = demo.method;
        element("input-type").value = "multi_ct";
        activeInputType = "multi_ct";
        element("entrymode").value = "batch";
        element("csv").value = demo.csv;
        element("reference-genes-csv").value = demo.reference_genes_csv;
        element("control-group").value = demo.control_group;
        element("calibration").value = demo.calibration;
        element("replicate-kind").value = demo.replicate_kind;
        element("target-efficiency").value = demo.target_efficiency;
        simulatedLocked = true;
        element("simulated").checked = true;
        element("assumptions").checked = false;
        filename = demo.filename;
        element("filename").textContent = filename;
        invalidate();
        sync();
        element("status").textContent = "\u5DF2\u8F7D\u5165\u591A\u5185\u53C2\u6A21\u62DF\u6570\u636E\uFF1AGAPDH / ACTB \u7B49\u6743\u5F52\u4E00\u5316\uFF0C\u5904\u7406\u7EC4\u9884\u671F\u8868\u8FBE\u500D\u6570 4\uFF1B\u6280\u672F\u5B54\u6570\u4E0D\u7B49\u3002\u8BF7\u786E\u8BA4\u5B9E\u9645\u65B9\u6CD5\u524D\u63D0\u3002";
      } catch (error) {
        element("status").textContent = error.message;
      } finally {
        setBusy(false);
      }
    };
    async function restore(record) {
      const inputs = record.instrument_input;
      for (const key of ["method", "input_type", "target_gene", "reference_gene", "control_group", "calibration", "replicate_kind", "target_efficiency", "reference_efficiency", "standards_csv", "quantity_unit", "reference_genes_csv"]) if (inputs[key] !== null && inputs[key] !== void 0) element(key.replaceAll("_", "-")).value = inputs[key];
      element("entrymode").value = "batch";
      element("csv").value = inputs.csv;
      element("assumptions").checked = inputs.assumptions_confirmed;
      simulatedLocked = inputs.simulated;
      element("simulated").checked = inputs.simulated;
      filename = inputs.filename || "restored-qpcr.csv";
      element("filename").textContent = filename;
      activeInputType = inputs.input_type;
      element("quick-samples").value = "";
      element("quick-controls").value = "";
      for (const [key, value] of Object.entries(record.experiment)) {
        const input = document.getElementById("experiment-" + key.replaceAll("_", "-"));
        if (input) input.value = value;
      }
      document.getElementById("shared-experiment-name").value = record.experiment.name || "";
      state.instrumentResult = await api("/api/instrument/analyze", payload());
      sync();
      element("status").textContent = "\u5DF2\u6309\u4FDD\u5B58\u7684 qPCR \u8F93\u5165\u4E0E\u65B9\u6CD5\u91CD\u65B0\u8BA1\u7B97\uFF0C\u539F\u5FEB\u7167\u6CA1\u6709\u88AB\u8986\u76D6\u3002";
    }
    sync();
    return { sync, save, restore, loadCsv, hasInput, clearInputs };
  }

  // engine/src/elisa.mjs
  var elisaAssays = ["il6", "il10", "tnfa", "il1b", "ifng"];

  // engine/web/elisa.mjs
  var element2 = (id) => document.getElementById("elisa-" + id);
  var number2 = (value) => value === null || value === void 0 ? "\u2014" : typeof value === "number" ? String(Number(value.toPrecision(7))) : String(value);
  function append2(target, tag3, value) {
    const node5 = document.createElement(tag3);
    if (value !== void 0) node5.textContent = value;
    target.append(node5);
    return node5;
  }
  function table(target, headings, rows2) {
    const scroll = append2(target, "div");
    scroll.className = "table-scroll";
    scroll.tabIndex = 0;
    const grid = append2(scroll, "table"), head = append2(grid, "thead"), header = append2(head, "tr"), body = append2(grid, "tbody");
    for (const title of headings) append2(header, "th", title).scope = "col";
    for (const values of rows2) {
      const row = append2(body, "tr");
      for (const value of values) append2(row, "td", number2(value));
    }
  }
  var svgNamespace = "http://www.w3.org/2000/svg";
  function svgNode(parent, tag3, attributes = {}, value) {
    const node5 = document.createElementNS(svgNamespace, tag3);
    for (const [key, current] of Object.entries(attributes)) node5.setAttribute(key, current);
    if (value !== void 0) node5.textContent = value;
    parent.append(node5);
    return node5;
  }
  function chart(target, result) {
    const curve = result.curve, viewport = append2(target, "div");
    viewport.className = "qpcr-chart-viewport";
    viewport.tabIndex = 0;
    const svg = svgNode(viewport, "svg", { width: 760, height: 390, viewBox: "0 0 760 390", role: "img", "aria-label": "ELISA \u672C\u6279\u6B21\u6807\u51C6\u66F2\u7EBF\u3001\u6807\u51C6\u5747\u503C\u70B9\u4E0E\u672A\u77E5\u6837\u672C\u4E0A\u677F\u6D53\u5EA6" });
    svgNode(svg, "title", {}, (result.simulated ? "\u6A21\u62DF\u6570\u636E \xB7 " : "") + result.assay.name + " " + result.model.toUpperCase());
    svgNode(svg, "metadata", {}, JSON.stringify({ algorithm: result.algorithm, formula: result.formula, unit: result.unit, curve, samples: result.groups.filter((group) => group.dilution !== null) }));
    svgNode(svg, "rect", { width: 760, height: 390, fill: "#ffffff" });
    const minimum = Math.log10(curve.positive_min_concentration), maximum = Math.log10(curve.max_concentration), minY = Math.min(...curve.points.map((point) => Math.min(point.mean_od, point.fitted_od))), maxY = Math.max(...curve.points.map((point) => Math.max(point.mean_od, point.fitted_od))), range = maxY - minY;
    const xPosition = (value) => 100 + (Math.log10(value) - minimum) / (maximum - minimum) * 620, yPosition = (value) => 300 - (value - minY + range * 0.06) / (range * 1.12) * 240;
    const style = { "font-family": "Arial, Microsoft YaHei, sans-serif", "font-size": 12, fill: "#234335" };
    svgNode(svg, "text", { ...style, x: 100, y: 26, "font-size": 17 }, (result.simulated ? "\u6A21\u62DF\u6570\u636E \xB7 " : "") + result.assay.name + " \xB7 " + result.model.toUpperCase());
    svgNode(svg, "text", { ...style, x: 100, y: 48 }, "\u5B9E\u5FC3\u70B9\uFF1D\u6807\u51C6\u6D53\u5EA6\u5747\u503C\uFF1B\u7A7A\u5FC3\u70B9\uFF1D\u8303\u56F4\u5185\u6837\u672C\uFF1B\u6A2A\u8F74\u4E3A\u4E0A\u677F\u6D53\u5EA6\uFF08\u672A\u4E58\u7A00\u91CA\u500D\u6570\uFF09");
    for (let tick = 0; tick <= 4; tick++) {
      const concentration = 10 ** (minimum + (maximum - minimum) * tick / 4), response = minY + range * tick / 4, position = yPosition(response);
      svgNode(svg, "line", { x1: 100, y1: position, x2: 720, y2: position, stroke: "#e1e8df" });
      svgNode(svg, "text", { ...style, x: 88, y: position + 4, "text-anchor": "end" }, String(Number(response.toPrecision(3))));
      svgNode(svg, "text", { ...style, x: xPosition(concentration), y: 324, "text-anchor": "middle" }, String(Number(concentration.toPrecision(3))));
    }
    const path = [];
    for (let index = 0; index <= 120; index++) {
      const concentration = 10 ** (minimum + (maximum - minimum) * index / 120), response = curve.A + (curve.D - curve.A) / (1 + (curve.C / concentration) ** curve.B) ** curve.G;
      path.push((index ? "L" : "M") + xPosition(concentration) + "," + yPosition(response));
    }
    svgNode(svg, "path", { d: path.join(" "), fill: "none", stroke: "#315d49", "stroke-width": 2, pathLength: 1 });
    for (const point of curve.points.filter((point2) => point2.concentration > 0)) {
      const circle = svgNode(svg, "circle", { cx: xPosition(point.concentration), cy: yPosition(point.mean_od), r: 4, fill: "#315d49" });
      svgNode(circle, "title", {}, "\u6807\u51C6 " + point.concentration + " " + result.unit + "\uFF1Bn=" + point.n + "\uFF1BOD=" + number2(point.mean_od));
    }
    for (const group of result.groups.filter((group2) => group2.curve_concentration >= curve.positive_min_concentration && group2.curve_concentration !== null)) {
      const circle = svgNode(svg, "circle", { cx: xPosition(group.curve_concentration), cy: yPosition(group.mean_od), r: 5, fill: "#ffffff", stroke: "#b77639", "stroke-width": 2 });
      svgNode(circle, "title", {}, group.sample_id + " \u4E0A\u677F\u6D53\u5EA6 " + number2(group.curve_concentration) + " " + result.unit);
    }
    svgNode(svg, "text", { ...style, x: 12, y: 58 }, "\u5904\u7406\u540E OD");
    svgNode(svg, "text", { ...style, x: 100, y: 353 }, "\u6807\u51C6\u6D53\u5EA6\uFF08" + result.unit + "\uFF09\uFF0Clog\u2081\u2080 \u6A2A\u8F74\uFF1B\u96F6\u6807\u51C6\u89C1\u8868\uFF0C\u4E0D\u653E\u5728\u5BF9\u6570\u8F74\u4E0A\u3002");
    svgNode(svg, "text", { ...style, x: 100, y: 376 }, "\u96F6\u6807\u51C6\u4E0E\u5BF9\u6570\u8F74\u663E\u793A\u8303\u56F4\u5916\u7684\u6837\u672C\u89C1\u8868\uFF1B\u4E0D\u8F93\u51FA\u663E\u8457\u6027\u6216\u5B9A\u91CF\u6709\u6548\u6027\u7ED3\u8BBA\u3002");
    mountChartInspection(viewport, [
      { name: "\u6807\u51C6\u5747\u503C\u70B9", mark: "standard" },
      { name: "\u6807\u51C6\u62DF\u5408\u66F2\u7EBF", mark: "fit" },
      { name: "\u672A\u77E5\u6837\u672C\u4E0A\u677F\u6D53\u5EA6", mark: "unknown" }
    ]);
    const button4 = append2(target, "button", "\u5BFC\u51FA\u6807\u51C6\u66F2\u7EBF SVG");
    button4.type = "button";
    button4.className = "button secondary";
    button4.onclick = () => saveBlob(new Blob([chartMarkup(svg)], { type: "image/svg+xml;charset=utf-8" }), "ColorLens-ELISA-" + result.assay.id + ".svg");
  }
  function renderElisaResult(target, result) {
    target.replaceChildren();
    target.classList.add("qpcr-output");
    append2(target, "h3", result.model.toUpperCase() + " \u6807\u51C6\u66F2\u7EBF\u4E0E\u672A\u77E5\u6D53\u5EA6");
    append2(target, "p", result.formula);
    append2(target, "p", `${result.simulated ? "\u6A21\u62DF\u6570\u636E \xB7 " : ""}\u6D53\u5EA6\u5355\u4F4D\uFF1A${result.unit}\uFF1B\u65B9\u5411\uFF1A${result.curve_direction === "increasing" ? "\u968F\u6D53\u5EA6\u589E\u52A0\u800C\u5347\u9AD8" : "\u968F\u6D53\u5EA6\u589E\u52A0\u800C\u964D\u4F4E"}\uFF1B\u4E3B / \u53C2\u8003\u6CE2\u957F\uFF1A${result.wavelength} / ${result.reference_wavelength ?? "\u65E0"} nm\uFF1B\u7EDF\u4E00\u7A7A\u767D\u6263\u9664\uFF1A${result.subtract_blank ? "\u5DF2\u6267\u884C\u4E00\u6B21" : "\u672A\u6267\u884C"}\u3002`);
    append2(target, "p", "\u6BCF\u4E2A\u6807\u51C6\u6D53\u5EA6\u7684\u5E73\u5747 OD \u7B49\u6743\u62DF\u5408\u3002\u5404\u6837\u672C\u5148\u5E73\u5747\u6280\u672F\u5B54 OD\uFF0C\u518D\u53CD\u7B97\u4E0A\u677F\u6D53\u5EA6\uFF0C\u6700\u540E\u4E58\u7528\u6237\u586B\u5199\u7684\u7A00\u91CA\u500D\u6570\uFF1B\u4E0D\u540C\u7A00\u91CA\u8BF7\u4F7F\u7528\u4E0D\u540C\u6837\u672C ID\u3002");
    chart(target, result);
    const curve = result.curve;
    table(target, ["A\uFF08\u5DE6\u7AEF\uFF09", "D\uFF08\u53F3\u7AEF\uFF09", "C\uFF08\u5C3A\u5EA6\uFF09", "B", "G", "R\xB2", "OD RMSE", "\u6807\u51C6\u6D53\u5EA6\u533A\u95F4"], [[curve.A, curve.D, curve.C, curve.B, curve.G, curve.r_squared, curve.rmse, `${curve.min_concentration}\u2013${curve.max_concentration} ${result.unit}`]]);
    const status = { within_standard_range: "\u6807\u51C6\u533A\u95F4\u5185\uFF08\u4E0D\u7B49\u4E8E\u5B9A\u91CF\u5408\u683C\uFF09", below_standard_range: "\u4F4E\u4E8E\u6807\u51C6\u533A\u95F4", above_standard_range: "\u9AD8\u4E8E\u6807\u51C6\u533A\u95F4", not_invertible: "\u65E0\u6CD5\u7A33\u5B9A\u53CD\u7B97" };
    append2(target, "h3", "\u6837\u672C\u4E0E\u5BF9\u7167\u7ED3\u679C");
    table(target, ["\u6837\u672C ID", "\u89D2\u8272", "\u6280\u672F\u5B54\u6570", "\u5E73\u5747 OD", "OD SD", "OD CV %", "\u7A00\u91CA\u500D\u6570", "\u4E0A\u677F\u6D53\u5EA6", "\u7A00\u91CA\u6362\u7B97\u6D53\u5EA6\uFF08" + result.unit + "\uFF09", "\u8303\u56F4\u63D0\u793A", "\u68C0\u67E5\u63D0\u793A"], result.groups.filter((group) => group.dilution !== null).map((group) => [group.sample_id, group.role === "control" ? "\u5BF9\u7167" : "\u6837\u672C", group.n, group.mean_od, group.sd, group.cv_percent, group.dilution, group.curve_concentration, group.concentration, status[group.range_status], group.warnings.join("\uFF1B")]));
    append2(target, "h3", "\u6807\u51C6\u54C1\u53CD\u7B97\u4E0E\u6B8B\u5DEE");
    table(target, ["\u5DF2\u77E5\u6D53\u5EA6", "\u6280\u672F\u5B54\u6570", "\u5E73\u5747 OD", "\u62DF\u5408 OD", "\u6B8B\u5DEE OD", "\u53CD\u7B97\u6D53\u5EA6", "\u53CD\u7B97 / \u5DF2\u77E5 %\uFF08\u975E\u5408\u683C\u5224\u5B9A\uFF09"], curve.points.map((point) => [point.concentration, point.n, point.mean_od, point.fitted_od, point.residual, point.back_calculated_concentration, point.recovery_percent]));
    const details = append2(target, "details");
    append2(details, "summary", "\u67E5\u770B\u5168\u90E8\u539F\u59CB\u8BFB\u6570\u4E0E\u6821\u6B63");
    table(details, ["\u6837\u672C", "\u89D2\u8272", "\u5B54\u4F4D", "\u539F\u59CB OD", "\u53C2\u8003 OD", "\u53C2\u8003\u6821\u6B63\u540E OD", "\u7A7A\u767D\u5904\u7406\u540E OD"], result.rows.map((row) => [row.sample_id, row.role, row.well, row.od, row.reference_od, row.reference_corrected, row.corrected_od]));
    for (const warning of result.warnings) append2(target, "p", warning);
    append2(target, "p", result.disclaimer);
  }
  function mountElisa() {
    const selector = document.createElement("section");
    selector.id = "elisa-selector";
    selector.className = "panel qpcr-workspace";
    selector.hidden = true;
    selector.innerHTML = '<h3>ELISA \u5206\u6790\u65B9\u5F0F</h3><label>\u9009\u62E9\u7528\u9014<select id="elisa-mode"><option value="od">\u4EC5\u6574\u7406 OD \u4E0E\u6280\u672F\u91CD\u590D\uFF08\u539F\u529F\u80FD\uFF09</option><option value="curve">\u672C\u6279\u6B21\u6807\u51C6\u66F2\u7EBF\u5B9A\u91CF \xB7 4PL / 5PL</option></select></label><p>\u66F2\u7EBF\u5B9A\u91CF\u9700\u8981\u5B9E\u9645\u6807\u51C6\u54C1\u3001\u660E\u786E\u7684\u6D53\u5EA6\u5355\u4F4D\u548C\u6837\u672C\u7A00\u91CA\u500D\u6570\uFF1B\u4E0D\u80FD\u7528\u7167\u7247\u4EE3\u66FF\u4EEA\u5668 OD\u3002</p>';
    const panel = document.createElement("section");
    panel.id = "elisa-workspace";
    panel.className = "panel qpcr-workspace";
    panel.hidden = true;
    panel.innerHTML = '<h2>ELISA \xB7 \u4ECE\u672C\u6279\u6B21\u6807\u51C6\u54C1\u8BA1\u7B97\u6D53\u5EA6</h2><p class="cloud-warning">4PL \u81F3\u5C11 6 \u4E2A\u4E0D\u540C\u6D53\u5EA6\uFF0C5PL \u81F3\u5C11 8 \u4E2A\uFF0C\u5176\u4E2D\u81F3\u591A\u4E00\u4E2A\u4E3A 0\u3002blank \u4E0D\u81EA\u52A8\u5F53\u4F5C\u96F6\u6807\u51C6\u3002\u53EA\u5728\u6807\u51C6\u533A\u95F4\u5185\u53CD\u7B97\uFF0C\u4E0D\u81EA\u52A8\u5916\u63A8\u6216\u628A\u7F3A\u5931\u7ED3\u679C\u586B\u4E3A 0\uFF1B\u4E0D\u662F\u8BD5\u5242\u76D2\u6709\u6548\u6027\u6216\u4E34\u5E8A\u5224\u5B9A\u3002</p><div class="qpcr-fields"><label>\u62DF\u5408\u6A21\u578B<select id="elisa-model"><option value="4pl">4PL \xB7 \u5BF9\u79F0\u66F2\u7EBF</option><option value="5pl">5PL \xB7 \u542B\u975E\u5BF9\u79F0\u53C2\u6570</option></select></label><label>\u54CD\u5E94\u65B9\u5411<select id="elisa-curve-direction"><option value="increasing">\u6D53\u5EA6\u589E\u52A0\uFF0COD \u5347\u9AD8</option><option value="decreasing">\u6D53\u5EA6\u589E\u52A0\uFF0COD \u964D\u4F4E</option></select></label><label>\u6807\u51C6\u54C1\u4E0E\u7ED3\u679C\u6D53\u5EA6\u5355\u4F4D<input id="elisa-unit" maxlength="40" placeholder="\u4F8B\u5982 pg/mL\uFF0C\u5FC5\u987B\u4E0E\u6807\u51C6\u54C1\u4E00\u81F4"></label><label>\u4E3B\u6CE2\u957F nm<input id="elisa-wavelength" type="number" min="200" max="1000" value="450"></label><label>\u53C2\u8003\u6CE2\u957F nm\uFF08\u65E0\u53C2\u8003\u5219\u7559\u7A7A\uFF09<input id="elisa-reference-wavelength" type="number" min="200" max="1000"></label></div><label class="cloud-consent"><input id="elisa-subtract" type="checkbox">\u672C\u8F6F\u4EF6\u7EDF\u4E00\u6263\u9664\u672C\u6279\u6B21 blank \u5E73\u5747\u503C\uFF08\u4EC5\u5728\u6B64\u524D\u672A\u6263\u7A7A\u767D\u65F6\u9009\u62E9\uFF09</label><label>CSV / TSV / Excel \u7C98\u8D34\u8868\u683C<textarea id="elisa-csv" rows="10" maxlength="200000" spellcheck="false" placeholder="sample_id,role,od,standard_concentration,dilution"></textarea></label><p>\u5FC5\u9700\u5217\uFF1Asample_id,role,od,standard_concentration,dilution\uFF1B\u53EF\u9009 well,reference_od\u3002role \u4F7F\u7528 standard / blank / sample / control\u3002\u6807\u51C6\u54C1\u586B\u5DF2\u77E5\u6D53\u5EA6\uFF1Bsample / control \u5FC5\u987B\u586B\u7A00\u91CA\u500D\u6570\uFF0C\u672A\u7A00\u91CA\u586B 1\u3002\u540C ID \u4E3A\u6280\u672F\u5B54\uFF0C\u4E0D\u662F\u72EC\u7ACB\u751F\u7269\u91CD\u590D\u3002\u4E0D\u540C\u677F\u6B21 / \u6279\u6B21\u987B\u5206\u5F00\u8BA1\u7B97\u3002</p><div class="cloud-actions"><button id="elisa-import" class="button secondary" data-optic="import">\u5BFC\u5165\u8868\u683C</button><button id="elisa-demo" class="button secondary">\u8F7D\u5165\u6A21\u62DF\u6570\u636E</button><button id="elisa-clear" class="button secondary">\u6E05\u7A7A\u5E76\u5F00\u59CB\u65B0\u6570\u636E</button><span id="elisa-filename">\u4E5F\u53EF\u7C98\u8D34\u5E26\u82F1\u6587\u8868\u5934\u7684 Excel \u6570\u636E</span></div><label class="cloud-consent"><input id="elisa-assumptions" type="checkbox">\u6211\u786E\u8BA4\u6A21\u578B\u3001\u5355\u4F4D\u3001\u6CE2\u957F\u3001\u6807\u51C6\u54C1\u4E0E\u7A00\u91CA\u6765\u81EA\u5B9E\u9645\u65B9\u6848\uFF0C\u5DF2\u6838\u5BF9\u662F\u5426\u6263\u8FC7\u53C2\u8003 / \u7A7A\u767D\uFF1B\u7406\u89E3\u672C\u8F6F\u4EF6\u672A\u9A8C\u8BC1\u8BD5\u5242\u76D2\u3001\u5B9A\u91CF\u9650\u6216\u5B9E\u9A8C\u6709\u6548\u6027\u3002</label><label class="cloud-consent"><input id="elisa-simulated" type="checkbox">\u8FD9\u662F\u6A21\u62DF / \u6F14\u793A\u6570\u636E</label><div class="cloud-actions"><button id="elisa-calculate" class="button primary" data-optic="graph">\u8BA1\u7B97\u6807\u51C6\u66F2\u7EBF\u4E0E\u6D53\u5EA6</button><button id="elisa-save" class="button secondary" data-optic="write">\u4FDD\u5B58 ELISA \u5206\u6790\u5FEB\u7167</button></div><p id="elisa-status" class="cloud-status" role="status" aria-live="polite"></p><div id="elisa-result"></div><input id="elisa-file" type="file" accept=".xlsx,.csv,.tsv,.txt,text/csv,text/tab-separated-values" hidden>';
    document.getElementById("instrument-workspace").before(selector);
    selector.after(panel);
    const insert = append2(element2("save").parentElement, "button", "\u5C06\u5DF2\u4FDD\u5B58\u7ED3\u679C\u6458\u8981\u8FFD\u52A0\u5230\u539F\u5B9E\u9A8C");
    insert.id = "elisa-insert";
    insert.type = "button";
    insert.className = "button secondary";
    insert.disabled = true;
    let previousAssay = state.assayId, filename = "pasted-elisa.csv", simulatedLocked = false, lastSaved = null;
    const resultActions = document.createElement("div");
    resultActions.className = "result-actions";
    resultActions.append(element2("save"), insert);
    element2("result").after(resultActions);
    const active = () => elisaAssays.includes(state.assayId) && element2("mode").value === "curve" && state.path === "instrument";
    const hasInput = (realOnly = false) => (!realOnly || !element2("simulated").checked) && Boolean(element2("csv").value.trim());
    function invalidate() {
      state.instrumentResult = null;
      lastSaved = null;
      insert.disabled = true;
      resultActions.hidden = true;
      element2("result").replaceChildren();
      element2("status").textContent = "\u8F93\u5165\u5DF2\u66F4\u6539\uFF0C\u8BF7\u91CD\u65B0\u8BA1\u7B97\uFF1B\u539F\u5FEB\u7167\u4E0D\u4F1A\u8986\u76D6\u3002";
    }
    function clear() {
      for (const id of ["csv", "unit", "reference-wavelength"]) element2(id).value = "";
      element2("subtract").checked = false;
      element2("simulated").checked = false;
      element2("assumptions").checked = false;
      simulatedLocked = false;
      filename = "pasted-elisa.csv";
      element2("filename").textContent = "\u4E5F\u53EF\u7C98\u8D34\u5E26\u82F1\u6587\u8868\u5934\u7684 Excel \u6570\u636E";
      invalidate();
    }
    function sync() {
      const eligible = elisaAssays.includes(state.assayId) && state.path === "instrument";
      selector.hidden = !eligible;
      panel.hidden = !active();
      if (previousAssay !== state.assayId) {
        previousAssay = state.assayId;
        clear();
      }
      document.getElementById("instrument-workspace").hidden = state.path !== "instrument" || state.assayId === "qpcr" || active();
      for (const input of [...panel.querySelectorAll("input,textarea,select,button"), element2("mode")]) input.disabled = state.busy;
      element2("simulated").disabled = state.busy || simulatedLocked;
      insert.disabled = state.busy || !lastSaved;
      resultActions.hidden = state.instrumentResult?.measurement !== "elisa";
      insert.hidden = !lastSaved;
    }
    function payload() {
      return { assay_id: state.assayId, quantification: "elisa", model: element2("model").value, curve_direction: element2("curve-direction").value, unit: element2("unit").value.trim(), csv: element2("csv").value, wavelength: element2("wavelength").value, reference_wavelength: element2("reference-wavelength").value || null, subtract_blank: element2("subtract").checked, assumptions_confirmed: element2("assumptions").checked, simulated: element2("simulated").checked, filename, experiment: experiment(), mode: state.mode, ...window.ColorLensNotebook.analysisLink() };
    }
    async function calculate() {
      if (state.busy) return;
      setBusy(true, "\u62DF\u5408 ELISA\u2026");
      element2("status").textContent = "\u6B63\u5728\u62DF\u5408\u672C\u6279\u6B21\u6807\u51C6\u66F2\u7EBF\u2026";
      try {
        state.instrumentResult = await api("/api/instrument/analyze", payload());
        renderElisaResult(element2("result"), state.instrumentResult);
        showArrival(element2("result"));
        element2("status").textContent = "\u8BA1\u7B97\u5B8C\u6210 \xB7 \u5C1A\u672A\u4FDD\u5B58 \xB7 \u8303\u56F4\u5916\u6D53\u5EA6\u7559\u7A7A\u3002";
      } catch (error) {
        invalidate();
        element2("status").textContent = error.message;
      } finally {
        setBusy(false);
      }
    }
    async function save() {
      if (state.busy) return;
      if (state.instrumentResult?.measurement !== "elisa") {
        element2("status").textContent = "\u8BF7\u5148\u8BA1\u7B97\u5F53\u524D ELISA \u8F93\u5165\u3002";
        return;
      }
      try {
        await window.ColorLensNotebook.prepareAnalysis();
      } catch (error) {
        element2("status").textContent = error.message;
        return;
      }
      setBusy(true, "\u4FDD\u5B58 ELISA\u2026");
      try {
        const saved = await api("/api/instrument/export", payload());
        await window.ColorLensNotebook.analysisSaved(saved);
        lastSaved = saved;
        state.savedId = saved.id;
        element2("status").textContent = "\u5DF2\u4FDD\u5B58\u539F\u59CB\u8BFB\u6570\u3001\u6807\u51C6\u66F2\u7EBF\u3001\u7A00\u91CA\u53C2\u6570\u548C\u7ED3\u679C\uFF1B\u53EF\u5728\u201C\u5206\u6790\u5FEB\u7167\u201D\u672C\u673A\u67E5\u770B\uFF0C\u65E0\u9700\u4E0B\u8F7D\u3002";
        toast("ELISA \u5206\u6790\u5FEB\u7167\u5DF2\u4FDD\u5B58\u3002");
      } catch (error) {
        element2("status").textContent = error.message;
      } finally {
        setBusy(false);
      }
    }
    insert.onclick = async () => {
      if (state.busy || !lastSaved) return;
      const saved = lastSaved;
      let cancelled = false;
      setBusy(true, "\u8FFD\u52A0\u7ED3\u679C\u6458\u8981\u2026");
      try {
        await window.ColorLensNotebook.flush();
        const record = await api("/api/restore", { id: saved.id }), entry = await api("/api/notebook/entry/" + saved.entry_id), result = record.result;
        if (entry.data.results.includes(saved.id)) throw new Error("\u6B64\u5FEB\u7167\u6458\u8981\u5DF2\u5728\u539F\u5B9E\u9A8C\u7ED3\u679C\u4E2D\uFF0C\u4E0D\u91CD\u590D\u8FFD\u52A0\u3002");
        if (entry.data.status !== "draft") throw new Error("\u539F\u5B9E\u9A8C\u5DF2\u5B8C\u6210\uFF0C\u8BF7\u5148\u6062\u590D\u7F16\u8F91\uFF1B\u672C\u64CD\u4F5C\u4E0D\u4F1A\u7ED5\u8FC7\u8BB0\u5F55\u9501\u5B9A\u3002");
        const route = location.hash;
        if (!await window.ColorLensNotebook.confirmAction(
          "\u8FFD\u52A0\u7ED3\u679C\u6458\u8981",
          "\u5C06\u5DF2\u4FDD\u5B58\u7684\u6458\u8981\u8FFD\u52A0\u5230\u201C" + entry.data.title + "\u201D\u7684\u7ED3\u679C\u680F\u76EE\uFF0C\u4FDD\u7559\u539F\u6709\u6587\u5B57\u3002"
        )) {
          cancelled = true;
          return;
        }
        if (location.hash !== route || lastSaved !== saved) return;
        const samples = result.groups.filter((group) => group.dilution !== null), lines = [`${result.simulated ? "\u6A21\u62DF\u6570\u636E \xB7 " : ""}ELISA ${result.model.toUpperCase()} \xB7 ${result.assay.name}`, `\u6765\u6E90\uFF1A\u5206\u6790\u5FEB\u7167 ${saved.id}\uFF1B${record.created_at}\uFF1B${result.algorithm}`, `\u6807\u51C6\u533A\u95F4 ${result.curve.min_concentration}\u2013${result.curve.max_concentration} ${result.unit}\uFF1BR\xB2=${number2(result.curve.r_squared)}\uFF1B\u7B49\u6743\u6D53\u5EA6\u5747\u503C\u62DF\u5408\uFF1B\u5148\u5E73\u5747 OD \u518D\u53CD\u7B97\u3002`, ...samples.slice(0, 20).map((group) => `${group.sample_id}\uFF1A\u5E73\u5747 OD=${number2(group.mean_od)}\uFF1B\u7A00\u91CA=${group.dilution}\uFF1B\u4E0A\u677F\u6D53\u5EA6=${number2(group.curve_concentration)}\uFF1B\u7A00\u91CA\u6362\u7B97\u6D53\u5EA6=${number2(group.concentration)} ${result.unit}\uFF1B${group.range_status}`), ...samples.length > 20 ? ["\u4EC5\u5217\u524D 20 \u4E2A\u6837\u672C\uFF0C\u5B8C\u6574\u7ED3\u679C\u89C1\u539F\u5FEB\u7167\u3002"] : [], "\u8303\u56F4\u5916\u6D53\u5EA6\u7559\u7A7A\uFF0C\u4E0D\u662F\u96F6\uFF1B\u6807\u51C6\u533A\u95F4\u4E0D\u662F\u5B9A\u91CF\u9650\uFF0C\u672A\u63D0\u4F9B\u663E\u8457\u6027\u6216\u5B9E\u9A8C\u6709\u6548\u6027\u7ED3\u8BBA\u3002"];
        const results = [entry.data.results, lines.join("\n")].filter(Boolean).join("\n\n");
        if (results.length > 4e4) throw new Error("\u7ED3\u679C\u680F\u76EE\u5BB9\u91CF\u4E0D\u8DB3\uFF0C\u672A\u8986\u76D6\u539F\u6587\u3002\u8BF7\u4FDD\u7559\u5FEB\u7167\u6216\u624B\u52A8\u6574\u7406\u3002");
        await api("/api/notebook/save", { id: entry.id, revision: entry.revision, data: { ...entry.data, results } });
        await window.ColorLensNotebook.openEntry(entry.id);
        toast("\u5DF2\u8FFD\u52A0\u5E26\u6765\u6E90\u7684\u7ED3\u679C\u6458\u8981\uFF0C\u539F\u7ED3\u679C\u4FDD\u7559\u3002");
      } catch (error) {
        element2("status").textContent = error.message;
        toast(error.message, true);
      } finally {
        setBusy(false);
        if (cancelled) insert.focus({ preventScroll: true });
      }
    };
    function loadCsv(raw, name, simulated) {
      clear();
      element2("csv").value = raw;
      filename = name;
      element2("filename").textContent = name;
      simulatedLocked = Boolean(simulated);
      element2("simulated").checked = simulatedLocked;
      sync();
      element2("status").textContent = "\u8BF7\u586B\u5199\u5355\u4F4D\u3001\u68C0\u67E5\u6807\u51C6\u54C1\u4E0E\u7A00\u91CA\u5217\uFF0C\u786E\u8BA4\u6821\u6B63\u548C\u65B9\u6CD5\u524D\u63D0\u540E\u8BA1\u7B97\u3002";
    }
    element2("mode").onchange = () => {
      invalidate();
      window.ColorLensMethods.renderPath();
    };
    panel.addEventListener("input", (event) => {
      if (event.target.matches("input,textarea,select")) invalidate();
    });
    for (const id of ["model", "curve-direction", "unit", "wavelength", "reference-wavelength", "subtract"]) element2(id).addEventListener("change", () => {
      element2("assumptions").checked = false;
    });
    element2("calculate").onclick = calculate;
    element2("save").onclick = save;
    element2("clear").onclick = async () => {
      const route = location.hash, assay = state.assayId;
      if (await window.ColorLensNotebook.confirmAction("\u6E05\u7A7A ELISA \u8F93\u5165", "\u6E05\u7A7A\u672C\u9875\u8BFB\u6570\u4E0E\u53C2\u6570\u540E\u53EF\u4EE5\u5F00\u59CB\u4E00\u4EFD\u65B0\u6570\u636E\u3002\u5DF2\u4FDD\u5B58\u7684\u66F2\u7EBF\u548C\u7ED3\u679C\u4ECD\u53EF\u5728\u5206\u6790\u5FEB\u7167\u4E2D\u67E5\u770B\u3002") && location.hash === route && state.assayId === assay && active() && !state.busy) {
        clear();
        sync();
      }
    };
    element2("import").onclick = () => element2("file").click();
    element2("file").onchange = async () => {
      const file = element2("file").files[0];
      element2("file").value = "";
      if (file) await window.ColorLensCloud.previewValues(file, "ELISA", loadCsv);
    };
    function apply(input) {
      for (const [id, key] of [["csv", "csv"], ["model", "model"], ["curve-direction", "curve_direction"], ["unit", "unit"], ["wavelength", "wavelength"], ["reference-wavelength", "reference_wavelength"]]) element2(id).value = input[key] ?? "";
      element2("subtract").checked = input.subtract_blank;
      simulatedLocked = input.simulated;
      element2("simulated").checked = input.simulated;
      element2("assumptions").checked = input.assumptions_confirmed;
      filename = input.filename || "restored-elisa.csv";
      element2("filename").textContent = filename;
      sync();
    }
    element2("demo").onclick = async () => {
      if (state.busy) return;
      setBusy(true, "\u8F7D\u5165\u6A21\u62DF\u6570\u636E\u2026");
      try {
        const input = await api("/api/instrument/demo", { assay_id: state.assayId, quantification: "elisa" });
        apply(input);
        invalidate();
        element2("status").textContent = "\u6A21\u62DF\u6570\u636E\uFF1ASample-A \u4E0A\u677F\u6D53\u5EA6 25 pg/mL\uFF0C\u7A00\u91CA 4 \u500D\u540E\u4E3A 100 pg/mL\uFF1BToo-high \u5E94\u7559\u7A7A\u3002\u8BF7\u5148\u786E\u8BA4\u65B9\u6CD5\u524D\u63D0\u3002";
      } catch (error) {
        element2("status").textContent = error.message;
      } finally {
        setBusy(false);
      }
    };
    async function restore(record) {
      element2("mode").value = "curve";
      previousAssay = state.assayId;
      apply(record.instrument_input);
      for (const [key, value] of Object.entries(record.experiment)) {
        const input = document.getElementById("experiment-" + key.replaceAll("_", "-"));
        if (input) input.value = value;
      }
      document.getElementById("shared-experiment-name").value = record.experiment.name || "";
      state.instrumentResult = await api("/api/instrument/analyze", payload());
      renderElisaResult(element2("result"), state.instrumentResult);
      element2("status").textContent = "\u5DF2\u6309\u4FDD\u5B58\u7684\u8BFB\u6570\u4E0E\u6A21\u578B\u91CD\u65B0\u8BA1\u7B97\uFF0C\u539F\u5FEB\u7167\u6CA1\u6709\u88AB\u8986\u76D6\u3002";
    }
    sync();
    return { active, sync, save, restore, loadCsv, hasInput };
  }

  // engine/web/analysis-view.mjs
  var format2 = (value) => value === null || value === void 0 ? "\u2014" : Array.isArray(value) ? value.map(format2).join(" / ") : typeof value === "number" ? String(Number(value.toFixed(5))) : String(value);
  function appendText(target, tag3, value) {
    const node5 = document.createElement(tag3);
    node5.textContent = value;
    target.append(node5);
    return node5;
  }
  function savedImage(target, side, image) {
    const profile = image.color_management?.label || "\u5386\u53F2\u5FEB\u7167\u672A\u8BB0\u5F55\u8272\u5F69\u8F6C\u6362\u72B6\u6001\uFF0C\u9700\u590D\u6838";
    appendText(target, "p", `${side} ${image.filename} \xB7 ${image.width} \xD7 ${image.height} px \xB7 ${profile} \xB7 SHA-256 ${image.sha256}`);
  }
  function table2(target, headings, rows2) {
    const scroll = document.createElement("div");
    scroll.className = "table-scroll";
    scroll.tabIndex = 0;
    const grid = document.createElement("table"), head = document.createElement("thead"), body = document.createElement("tbody"), header = document.createElement("tr");
    for (const heading of headings) {
      const cell2 = appendText(header, "th", heading);
      cell2.scope = "col";
    }
    head.append(header);
    for (const values of rows2) {
      const row = document.createElement("tr");
      for (const value of values) appendText(row, "td", format2(value));
      body.append(row);
    }
    grid.append(head, body);
    scroll.append(grid);
    target.append(scroll);
  }
  function renderSnapshot(target, record) {
    const result = record.result;
    appendText(target, "h3", record.experiment.name || "\u672A\u547D\u540D\u5B9E\u9A8C");
    appendText(target, "p", `${result.simulated ? "\u6A21\u62DF\u6570\u636E \xB7 " : ""}${result.assay.name} \xB7 ${record.created_at} \xB7 ${result.algorithm}`);
    const metadata = document.createElement("dl");
    metadata.className = "analysis-snapshot-meta";
    const labels3 = { date: "\u5B9E\u9A8C\u65E5\u671F", operator: "\u64CD\u4F5C\u8005", manufacturer: "\u5382\u5BB6", catalog_number: "\u8D27\u53F7", species: "\u7269\u79CD", lot: "\u6279\u53F7", protocol_version: "\u8BF4\u660E\u4E66\u7248\u672C", device: "\u8BBE\u5907", lighting: "\u5149\u7167", reaction_time: "\u53CD\u5E94\u65F6\u95F4", notes: "\u5907\u6CE8" };
    for (const [key, label] of Object.entries(labels3)) if (record.experiment[key]) {
      appendText(metadata, "dt", label);
      appendText(metadata, "dd", record.experiment[key]);
    }
    target.append(metadata);
    if (result.measurement === "qpcr") {
      const section = document.createElement("section");
      target.append(section);
      renderQpcrResult(section, result);
      return;
    }
    if (result.measurement === "elisa") {
      const section = document.createElement("section");
      target.append(section);
      renderElisaResult(section, result);
      return;
    }
    if (record.analysis_type === "instrument") {
      appendText(target, "h3", "\u5DF2\u4FDD\u5B58\u7684\u91CD\u590D\u5B54\u7EDF\u8BA1");
      appendText(target, "p", `\u4E3B\u6CE2\u957F ${result.wavelength} nm \xB7 \u53C2\u8003\u6CE2\u957F ${format2(result.reference_wavelength)} nm \xB7 \u7EDF\u4E00\u7A7A\u767D\u6263\u9664\uFF1A${result.subtract_blank ? "\u5DF2\u6267\u884C\u4E00\u6B21" : "\u672A\u6267\u884C"}`);
      table2(target, ["\u6837\u672C", "\u89D2\u8272", "\u5B54\u6570 n", "\u5E73\u5747 OD", "\u6837\u672C SD", "CV %", "\u5DF2\u77E5\u6807\u51C6\u6D53\u5EA6", "\u68C0\u67E5\u63D0\u793A"], result.groups.map((group) => [group.sample_id, group.role, group.n, group.mean_od, group.sd, group.cv_percent, group.standard_concentration, group.warnings.join("\uFF1B")]));
      const details = document.createElement("details");
      appendText(details, "summary", "\u67E5\u770B\u5DF2\u4FDD\u5B58\u7684\u9010\u5B54\u8BFB\u6570");
      table2(details, ["\u6837\u672C", "\u5B54\u4F4D", "\u539F\u59CB OD", "\u53C2\u8003 OD", "\u53C2\u8003\u6821\u6B63\u540E OD", "\u5904\u7406\u540E OD"], result.rows.map((row) => [row.sample_id, row.well, row.od, row.reference_od, row.reference_corrected, row.corrected_od]));
      target.append(details);
      if (record.instrument_input.unit) appendText(target, "p", "\u5DF2\u77E5\u6807\u51C6\u6D53\u5EA6\u5355\u4F4D\uFF1A" + record.instrument_input.unit);
    } else {
      appendText(target, "h3", "\u5DF2\u4FDD\u5B58\u7684\u7167\u7247\u989C\u8272\u7ED3\u679C");
      savedImage(target, "\u539F\u56FE", result.image);
      table2(target, ["\u533A\u57DF", "\u72B6\u6001", "RGB", "HSV", "Lab", "\u5BF9\u7167 \u0394E\u2080\u2080", "\u68C0\u67E5\u63D0\u793A"], result.results.map((row) => [row.label, { ok: "\u53EF\u7528", caution: "\u9700\u590D\u6838", invalid: "\u4E0D\u53EF\u7528" }[row.status] || row.status, row.rgb, row.hsv, row.lab, row.delta_e, row.warnings.join("\uFF1B")]));
      const details = document.createElement("details");
      appendText(details, "summary", "\u67E5\u770B\u4FDD\u5B58\u7684\u8272\u5DEE\u77E9\u9635\u4E0E\u6D4B\u91CF\u53C2\u6570");
      table2(details, ["\u0394E\u2080\u2080", ...result.results.map((row) => row.label)], result.matrix.map((row, index) => [result.results[index].label, ...row]));
      appendText(details, "pre", JSON.stringify({ parameters: result.parameters, control_id: result.control_id, rois: result.rois }, null, 2));
      target.append(details);
      if (result.closest) appendText(target, "p", `\u6700\u63A5\u8FD1\u7684\u4E24\u7EC4\uFF1A${result.closest.labels.join(" / ")} \xB7 \u0394E\u2080\u2080 ${format2(result.closest.delta_e)}`);
      if (record.photo_input?.sample_setup) {
        appendText(target, "h3", "\u5DF2\u4FDD\u5B58\u7684\u6837\u672C\u8BBE\u7F6E");
        table2(target, ["\u6837\u672C\u7F16\u53F7", "\u6837\u672C", "\u5206\u7EC4", "\u6D4B\u91CF\u72B6\u6001", "\u9009\u533A", "\u5907\u6CE8"], record.photo_input.sample_setup.map((sample) => [
          sample.id,
          sample.name,
          sample.group || "\u2014",
          sample.included ? "\u53C2\u4E0E\u6D4B\u91CF" : "\u5DF2\u6392\u9664",
          sample.roi_ids.join(" / "),
          sample.notes
        ]));
      }
      if (result.comparison) {
        const pair = result.comparison;
        const reference = pair.reference_image;
        appendText(target, "h3", "\u53CC\u56FE\u914D\u51C6\u4E0E\u6837\u672C\u6BD4\u5BF9");
        savedImage(target, "\u53C2\u8003\u56FE", reference);
        appendText(target, "p", `\u53C2\u8003\u56FE ${pair.reference_simulated ? "\u6A21\u62DF\u6570\u636E" : "\u5B9E\u9645\u7167\u7247"} \xB7 \u5BF9\u7167\u56FE ${pair.primary_simulated ? "\u6A21\u62DF\u6570\u636E" : "\u5B9E\u9645\u7167\u7247"} \xB7 \u6821\u9A8C\u70B9\u8BEF\u5DEE ${format2(pair.reference_error)} px\uFF08\u5DE6\uFF09 / ${format2(pair.primary_error)} px\uFF08\u53F3\uFF09`);
        table2(target, ["\u6837\u672C", "\u53C2\u8003\u56FE Lab", "\u5BF9\u7167\u56FE Lab", "\u8DE8\u56FE \u0394E\u2080\u2080"], pair.pairs.map((match, index) => [
          result.results[index].label,
          pair.reference_rows[index].lab,
          result.results[index].lab,
          match.delta_e
        ]));
      }
    }
    for (const warning of result.warnings || []) appendText(target, "p", warning);
    if (result.provenance) appendText(target, "p", result.provenance);
    appendText(target, "p", result.disclaimer);
  }
  function mountAnalysisView() {
    const view2 = document.createElement("section");
    view2.id = "analysis-record-view";
    view2.className = "workspace-page";
    view2.hidden = true;
    view2.tabIndex = -1;
    view2.setAttribute("aria-labelledby", "analysis-view-title");
    view2.innerHTML = '<div class="dialog-header"><h1 id="analysis-view-title">\u67E5\u770B\u672C\u673A\u5206\u6790\u8BB0\u5F55</h1><a id="analysis-view-back" class="button secondary" href="#snapshots">\u8FD4\u56DE\u5FEB\u7167\u5217\u8868</a></div><p class="cloud-warning">\u9ED8\u8BA4\u53EA\u8BFB\u53D6\u5DF2\u4FDD\u5B58\u7684\u7ED3\u679C\uFF0C\u4E0D\u4E0B\u8F7D ZIP\u3001\u4E0D\u81EA\u52A8\u52A0\u8F7D\u539F\u56FE\uFF0C\u4E5F\u4E0D\u91CD\u65B0\u8BA1\u7B97\u3002\u9700\u8981\u68C0\u67E5\u539F\u59CB\u6570\u636E\u65F6\u518D\u9009\u62E9\u201C\u8F7D\u5165\u5DE5\u5177\u590D\u6838\u201D\uFF1B\u4FDD\u5B58\u7684\u539F\u5FEB\u7167\u4E0D\u4F1A\u88AB\u8986\u76D6\u3002</p><p id="analysis-view-status" class="cloud-status" role="status" aria-live="polite"></p><div id="analysis-view-content" class="analysis-snapshot"></div><div class="cloud-actions"><button id="analysis-view-review" class="button secondary" disabled>\u8F7D\u5165\u5DE5\u5177\u590D\u6838</button><button id="analysis-view-download" class="button secondary" disabled>\u4E0B\u8F7D ZIP\uFF08\u53EF\u9009\uFF09</button></div>';
    document.querySelector("main").append(view2);
    const content = view2.querySelector("#analysis-view-content"), status = view2.querySelector("#analysis-view-status"), review = view2.querySelector("#analysis-view-review"), download2 = view2.querySelector("#analysis-view-download");
    let current = null, sequence = 0;
    const clear = () => {
      sequence++;
      current = null;
      content.replaceChildren();
      status.textContent = "";
      review.disabled = true;
      download2.disabled = true;
    };
    review.onclick = async () => {
      const record = current;
      if (!record) return;
      try {
        await window.ColorLensNotebook.reviewAnalysis(record.id, record.entry_id, record.result);
      } catch (error) {
        toast(error.message, true);
      }
    };
    download2.onclick = async () => {
      if (!current || download2.disabled) return;
      const id = current.id;
      download2.disabled = true;
      status.textContent = "\u6B63\u5728\u6309\u4F60\u7684\u9009\u62E9\u6821\u9A8C\u5E76\u5BFC\u51FA ZIP\u2026";
      try {
        await downloadAnalysis(id);
        if (current?.id === id) status.textContent = "ZIP \u5DF2\u8BF7\u6C42\u53E6\u5B58\u4E3A\u6587\u4EF6\uFF0C\u8BF7\u786E\u8BA4\u4FDD\u5B58\u5B8C\u6210\u3002";
      } catch (error) {
        if (current?.id === id) status.textContent = error.message;
      } finally {
        if (current?.id === id) download2.disabled = false;
      }
    };
    const open = async (id) => {
      const ticket = ++sequence;
      current = null;
      content.replaceChildren();
      review.disabled = true;
      download2.disabled = true;
      status.textContent = "\u6B63\u5728\u8BFB\u53D6\u5DF2\u4FDD\u5B58\u7ED3\u679C\uFF0C\u4E0D\u4E0B\u8F7D\u539F\u4EF6\u2026";
      try {
        await window.ColorLensNotebook.flush();
        const record = await request("/api/restore", { id });
        if (ticket !== sequence || view2.hidden) return;
        renderSnapshot(content, record);
        current = record;
        review.disabled = false;
        download2.disabled = false;
        status.textContent = record.analysis_type === "photo" ? "\u672C\u673A\u5FEB\u7167\u5B8C\u6574\u6027\u6821\u9A8C\u901A\u8FC7 \xB7 \u53EA\u8BFB\u67E5\u770B \xB7 \u672A\u81EA\u52A8\u52A0\u8F7D\u539F\u56FE" : "\u672C\u673A\u5FEB\u7167\u5B8C\u6574\u6027\u6821\u9A8C\u901A\u8FC7 \xB7 \u53EA\u8BFB\u67E5\u770B \xB7 \u672A\u91CD\u65B0\u8BA1\u7B97";
      } catch (error) {
        if (ticket === sequence && !view2.hidden) {
          content.replaceChildren();
          status.textContent = error.message;
        }
      }
    };
    return { open, clear };
  }

  // engine/web/snapshot-library.mjs
  var types = { photo: "\u56FE\u50CF\u663E\u8272", comparison: "\u53CC\u56FE\u663E\u8272\u5BF9\u6BD4", instrument: "\u4EEA\u5668\u8BFB\u6570", qpcr: "qPCR / RT-qPCR", elisa: "ELISA \u5B9A\u91CF" };
  var timeFormat = new Intl.DateTimeFormat("zh-CN", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Shanghai" });
  var dateFormat = new Intl.DateTimeFormat("sv-SE", { dateStyle: "short", timeZone: "Asia/Shanghai" });
  function make(tag3, text2, className) {
    const node5 = document.createElement(tag3);
    if (text2) node5.textContent = text2;
    if (className) node5.className = className;
    return node5;
  }
  var category = (record) => record.comparison ? "comparison" : record.measurement || record.analysis_type;
  function mountSnapshotLibrary() {
    const page = document.getElementById("records-dialog"), list = document.getElementById("records-list");
    const placeholder = document.getElementById("workspace-loading-rows");
    const tools = make("div", null, "snapshot-library-controls");
    tools.innerHTML = '<label>\u641C\u7D22\u5206\u6790\u5FEB\u7167<input type="search" id="snapshot-search" maxlength="120" placeholder="\u5B9E\u9A8C\u3001\u6587\u4EF6\u540D\u6216\u8BB0\u5F55\u7F16\u53F7"></label><label>\u5206\u6790\u7C7B\u578B<select id="snapshot-type"><option value="">\u5168\u90E8</option></select></label><button type="button" id="snapshot-compare" class="button primary" disabled data-optic="graph">\u5BF9\u6BD4\u5FEB\u7167 (0/2)</button>';
    const search = tools.querySelector("input"), type = tools.querySelector("select"), compare = tools.querySelector("button");
    for (const [key, label] of Object.entries(types)) type.add(new Option(label, key));
    const status = make("p", null, "cloud-status");
    status.setAttribute("role", "status");
    const comparison = make("section", null, "snapshot-comparison");
    comparison.hidden = true;
    comparison.setAttribute("aria-labelledby", "snapshot-compare-heading");
    const compareHeading = make("h2", "\u5FEB\u7167\u5BF9\u6BD4");
    compareHeading.id = "snapshot-compare-heading";
    compareHeading.tabIndex = -1;
    const closeComparison = make("button", "\u6536\u8D77\u5BF9\u6BD4", "button secondary");
    closeComparison.type = "button";
    const compareHeader = make("div", null, "dialog-header");
    compareHeader.append(compareHeading, closeComparison);
    const compareBody = make("div", null, "snapshot-comparison-grid");
    const compareStatus = make("p", null, "cloud-status");
    compareStatus.setAttribute("role", "status");
    comparison.append(compareHeader, compareStatus, compareBody);
    list.before(tools, status, comparison);
    list.classList.add("snapshot-timeline");
    let records = [], sequence = 0, compareSequence = 0;
    const chosen = /* @__PURE__ */ new Set();
    function resetComparison() {
      compareSequence++;
      comparison.hidden = true;
      compareBody.replaceChildren();
      compareBody.removeAttribute("aria-busy");
      compareStatus.textContent = "";
      compare.disabled = chosen.size !== 2;
      compare.textContent = `\u5BF9\u6BD4\u5FEB\u7167 (${chosen.size}/2)`;
    }
    closeComparison.onclick = () => {
      resetComparison();
      compare.focus();
    };
    function rowFor(record) {
      const row = make("article", null, "record-row snapshot-card"), image = make("div", null, "snapshot-thumbnail");
      const method = types[category(record)] || "\u5206\u6790\u5FEB\u7167";
      image.setAttribute("aria-hidden", "true");
      for (const rgb of record.colors || []) {
        const swatch = make("span");
        swatch.style.backgroundColor = "rgb(" + rgb.join(",") + ")";
        image.append(swatch);
      }
      if (!image.childElementCount) image.append(make("strong", method));
      if (record.thumbnail) {
        const img = make("img");
        img.alt = "";
        img.loading = "lazy";
        img.decoding = "async";
        image.dataset.loading = "true";
        img.addEventListener("load", () => delete image.dataset.loading, { once: true });
        img.addEventListener("error", () => {
          img.remove();
          delete image.dataset.loading;
        }, { once: true });
        img.src = "/api/analysis/thumbnail/" + encodeURIComponent(record.id);
        image.append(img);
      }
      const info = make("div", null, "record-main"), title = make("strong", record.name || "\u672A\u547D\u540D\u5FEB\u7167");
      info.append(title);
      if (record.valid) {
        const countLabel = record.analysis_type === "photo" ? "\u4E2A\u533A\u57DF" : record.measurement === "qpcr" ? "\u884C\u7ED3\u679C" : "\u6761\u8BFB\u6570";
        info.append(make("small", `${method} \xB7 ${record.roi_count} ${countLabel} \xB7 ${record.simulated ? "\u6A21\u62DF\u6570\u636E" : "\u5B9E\u9645\u6570\u636E"}`));
        if (record.source_name) info.append(make("small", record.source_name));
        if (record.entry_title) {
          const original = make("a", "\u5B9E\u9A8C \xB7 " + record.entry_title, "snapshot-entry-link");
          original.href = "#entry/" + encodeURIComponent(record.entry_id);
          info.append(original);
        }
      } else info.append(make("small", "\u5FEB\u7167\u65E0\u6CD5\u8BFB\u53D6"));
      const created = new Date(record.created_at), time = make("time", timeFormat.format(created) + " \xB7 \u5317\u4EAC\u65F6\u95F4");
      time.dateTime = record.created_at;
      info.append(time);
      row.append(image, info);
      if (!record.valid) return row;
      const actions2 = make("div", null, "snapshot-card-actions"), open = make("button", "\u67E5\u770B\u5FEB\u7167", "button secondary restore-record");
      open.type = "button";
      open.dataset.record = record.id;
      const zip2 = make("a", "\u4E0B\u8F7D ZIP", "button secondary");
      zip2.href = "/api/download/" + encodeURIComponent(record.id);
      zip2.download = "";
      const label = make("label", null, "snapshot-compare-choice"), checkbox = make("input");
      checkbox.type = "checkbox";
      checkbox.dataset.compareRecord = record.id;
      checkbox.setAttribute("aria-label", "\u5BF9\u6BD4 " + title.textContent);
      checkbox.checked = chosen.has(record.id);
      checkbox.disabled = !checkbox.checked && chosen.size === 2;
      checkbox.onchange = () => {
        if (checkbox.checked) chosen.add(record.id);
        else chosen.delete(record.id);
        resetComparison();
        for (const input of list.querySelectorAll("[data-compare-record]")) input.disabled = !input.checked && chosen.size === 2;
      };
      label.append(checkbox, document.createTextNode("\u52A0\u5165\u5BF9\u6BD4"));
      actions2.append(open, zip2, label);
      row.append(actions2);
      return row;
    }
    function render() {
      const query2 = search.value.trim().toLocaleLowerCase();
      const visible = records.filter((record) => (!type.value || category(record) === type.value) && (!query2 || [record.id, record.name, record.entry_title, record.source_name].some((value) => value?.toLocaleLowerCase().includes(query2))));
      status.textContent = visible.length === records.length ? `\u6700\u8FD1 ${records.length} \u4E2A\u5FEB\u7167` : `\u663E\u793A ${visible.length} \u4E2A\uFF0C\u5171 ${records.length} \u4E2A\u5FEB\u7167`;
      const nodes = [];
      let previousDate, group;
      for (const record of visible) {
        const date = dateFormat.format(new Date(record.created_at));
        if (date !== previousDate) {
          const day2 = make("h2", date, "snapshot-day");
          group = make("section", null, "snapshot-day-group");
          group.append(day2);
          nodes.push(group);
          previousDate = date;
        }
        group.append(rowFor(record));
      }
      if (!nodes.length) {
        const empty = make("div", null, "empty-result");
        empty.append(make("p", records.length ? "\u6CA1\u6709\u5339\u914D\u7684\u5FEB\u7167\u3002" : "\u8FD8\u6CA1\u6709\u5FEB\u7167\u3002\u5B8C\u6210\u5206\u6790\u540E\u53EF\u4FDD\u5B58\u5230\u8FD9\u91CC\u3002"));
        if (records.length) {
          const clearFilters = make("button", "\u6E05\u9664\u7B5B\u9009", "button secondary");
          clearFilters.type = "button";
          clearFilters.onclick = () => {
            search.value = "";
            type.value = "";
            render();
            search.focus();
          };
          empty.append(clearFilters);
        }
        nodes.push(empty);
      }
      list.replaceChildren(...nodes);
    }
    search.oninput = render;
    type.onchange = render;
    compare.onclick = async () => {
      if (chosen.size !== 2) return;
      const ticket = ++compareSequence;
      compare.disabled = true;
      comparison.hidden = false;
      compareBody.replaceChildren();
      compareBody.setAttribute("aria-busy", "true");
      compareStatus.textContent = "\u6B63\u5728\u8BFB\u53D6\u4E24\u4EFD\u5FEB\u7167\u7684\u4FDD\u5B58\u503C\u2026";
      compareHeading.focus();
      try {
        const pair = await Promise.all([...chosen].map((id) => request("/api/restore", { id })));
        if (ticket !== compareSequence) return;
        const cards = pair.map((record) => {
          const card = make("section", null, "analysis-snapshot");
          renderSnapshot(card, record);
          return card;
        });
        compareBody.replaceChildren(...cards);
        compareStatus.textContent = "\u6309\u9009\u62E9\u987A\u5E8F\u5E76\u6392\u663E\u793A\u4E24\u4EFD\u539F\u5FEB\u7167\u7684\u4FDD\u5B58\u503C\u3002\u8BF7\u6838\u5BF9\u5404\u81EA\u7684\u5355\u4F4D\u4E0E\u65B9\u6CD5\u3002";
      } catch (error) {
        if (ticket === compareSequence) compareStatus.textContent = error.message;
      } finally {
        if (ticket === compareSequence) {
          compareBody.removeAttribute("aria-busy");
          compare.disabled = false;
        }
      }
    };
    function clear() {
      sequence++;
      records = [];
      chosen.clear();
      resetComparison();
      list.removeAttribute("aria-busy");
      search.value = "";
      type.value = "";
      status.textContent = "";
      list.replaceChildren();
    }
    return {
      clear,
      async open() {
        const ticket = ++sequence;
        search.disabled = type.disabled = compare.disabled = true;
        list.setAttribute("aria-busy", "true");
        status.textContent = "\u6B63\u5728\u8BFB\u53D6\u5206\u6790\u5FEB\u7167\u2026";
        list.replaceChildren(placeholder.content.cloneNode(true));
        try {
          const result = await request("/api/records");
          if (ticket !== sequence || page.hidden) return;
          records = result;
          const available = new Set(records.filter((record) => record.valid).map((record) => record.id));
          for (const id of chosen) if (!available.has(id)) chosen.delete(id);
          resetComparison();
          render();
          revealCards(list, ".snapshot-card");
          search.disabled = type.disabled = false;
          compare.disabled = chosen.size !== 2;
        } catch (error) {
          if (ticket !== sequence || page.hidden) return;
          status.textContent = "";
          list.replaceChildren();
          throw error;
        } finally {
          if (ticket === sequence) list.removeAttribute("aria-busy");
        }
      }
    };
  }

  // engine/web/pages.mjs
  async function confirmWorkspaceAction(page, title, description, invoker) {
    const route = location.hash;
    const wasHidden = page.hidden;
    const confirmed = await window.ColorLensNotebook.confirmAction(title, description, { invoker });
    return Boolean(confirmed && location.hash === route && page.hidden === wasHidden);
  }
  function workspaceAction(page, reportError) {
    const clearError = (form) => form?.querySelector(":scope > .spectral-form-error")?.remove();
    page.addEventListener("reset", (event) => clearError(event.target));
    async function run(operation, focusAfter, form) {
      if (page.inert) return;
      let focus = document.activeElement;
      let notice;
      clearError(form);
      page.inert = true;
      try {
        await operation();
        if (focusAfter) focus = focusAfter;
      } catch (error) {
        reportError(error);
        if (form && !page.hidden && !form.closest("[hidden]")) {
          notice = document.createElement("p");
          notice.className = "spectral-form-error";
          notice.setAttribute("role", "alert");
          notice.tabIndex = -1;
          notice.textContent = error.message;
          form.append(notice);
        }
      } finally {
        page.inert = false;
        if (!page.hidden && document.activeElement === document.body) {
          if (notice) notice.focus();
          else if (focus instanceof HTMLElement && page.contains(focus)) focus.focus({ preventScroll: true });
        }
      }
    }
    run.submit = (event, operation) => {
      event.preventDefault();
      return run(operation, void 0, event.currentTarget);
    };
    return run;
  }
  var listLoads = /* @__PURE__ */ new WeakMap();
  function startListLoad(list) {
    const load = {};
    listLoads.set(list, load);
    list.setAttribute("aria-busy", "true");
    if (!list.childElementCount) {
      list.append(document.getElementById("workspace-loading-rows").content.cloneNode(true));
    }
    return () => {
      if (listLoads.get(list) !== load) return;
      listLoads.delete(list);
      list.removeAttribute("aria-busy");
      list.querySelector(":scope > .workspace-loading-rows")?.remove();
    };
  }
  function mountWorkspacePages() {
    const main = document.querySelector("main");
    function convert(id, title) {
      const original = document.getElementById(id), page = document.createElement("section");
      page.id = id;
      page.className = "workspace-page";
      page.hidden = true;
      page.tabIndex = -1;
      page.append(...original.childNodes);
      original.replaceWith(page);
      main.append(page);
      const heading = page.querySelector(".dialog-header h2"), replacement = document.createElement("h1");
      replacement.id = id + "-heading";
      replacement.textContent = title;
      heading.replaceWith(replacement);
      page.setAttribute("aria-labelledby", replacement.id);
      const back = document.createElement("a");
      back.href = "#notebook";
      back.className = "button secondary";
      back.textContent = "\u8FD4\u56DE\u6211\u7684\u5B9E\u9A8C";
      page.querySelector(".close-dialog").replaceWith(back);
      return page;
    }
    convert("records-dialog", "\u5206\u6790\u5FEB\u7167");
    const backup = convert("note-backup-dialog", "\u6570\u636E\u4E0E\u5907\u4EFD");
    const [backupIntro, importExplanation, quotaExplanation] = backup.querySelectorAll(".dialog-description");
    const dataPath = backup.querySelector("label"), actions2 = backup.querySelector(".backup-actions");
    const storage = document.createElement("section");
    storage.className = "backup-panel";
    storage.innerHTML = `
    <h2 tabindex="-1">\u672C\u673A\u7528\u91CF</h2>
    <p class="cloud-status" id="storage-status" role="status"></p>
    <div class="cloud-storage-summary">
      <section><h3>\u539F\u59CB\u9644\u4EF6</h3><p id="storage-files-used">\u2014</p><meter id="storage-files-meter" min="0" max="4294967296" value="0" aria-label="\u672C\u673A\u9644\u4EF6\u7528\u91CF" hidden></meter></section>
      <section><h3>\u6587\u5B57\u4E0E\u5386\u53F2</h3><p id="storage-documents-used">\u2014</p><meter id="storage-documents-meter" min="0" max="536870912" value="0" aria-label="\u672C\u673A\u6587\u5B57\u4E0E\u5386\u53F2\u7528\u91CF" hidden></meter></section>
    </div>
    <button type="button" class="button secondary" id="storage-retry" hidden data-optic="sync">\u91CD\u65B0\u8BFB\u53D6\u7528\u91CF</button>`;
    dataPath.before(storage);
    storage.append(dataPath, quotaExplanation);
    const storageStatus = storage.querySelector("#storage-status");
    const storageRetry = storage.querySelector("#storage-retry");
    const usage = storage.querySelector(".cloud-storage-summary");
    const pathInput = dataPath.querySelector("input");
    const usageRows = [
      { key: "file_bytes", text: storage.querySelector("#storage-files-used"), meter: storage.querySelector("#storage-files-meter") },
      { key: "doc_bytes", text: storage.querySelector("#storage-documents-used"), meter: storage.querySelector("#storage-documents-meter") }
    ];
    let storageRequest = 0;
    async function loadStorage() {
      const ticket = ++storageRequest;
      usage.setAttribute("aria-busy", "true");
      storageStatus.textContent = "\u6B63\u5728\u8BFB\u53D6\u672C\u673A\u7528\u91CF\u2026";
      storageRetry.setAttribute("aria-disabled", "true");
      dataPath.hidden = true;
      for (const { text: text2, meter: meter2 } of usageRows) {
        text2.textContent = "\u2014";
        meter2.hidden = true;
      }
      try {
        await window.ColorLensCloud.ready;
        const info = await request("/api/notebook/info");
        if (ticket !== storageRequest) return;
        for (const { key, text: text2, meter: meter2 } of usageRows) {
          text2.textContent = `\u5DF2\u7528 ${(info[key] / 1048576).toFixed(2)} / ${meter2.max / 1048576} MB`;
          meter2.value = Math.min(info[key], meter2.max);
          meter2.hidden = false;
        }
        pathInput.value = info.data_directory;
        dataPath.hidden = false;
        storageStatus.textContent = storageRetry.hidden ? "" : "\u5DF2\u66F4\u65B0\u672C\u673A\u7528\u91CF\u3002";
        if (document.activeElement === storageRetry) storage.querySelector("h2").focus({ preventScroll: true });
        storageRetry.hidden = true;
      } catch (error) {
        if (ticket !== storageRequest) return;
        for (const { text: text2 } of usageRows) text2.textContent = "\u6682\u65F6\u65E0\u6CD5\u8BFB\u53D6";
        storageStatus.textContent = "\u8BFB\u53D6\u7528\u91CF\u5931\u8D25\u3002" + error.message;
        storageRetry.hidden = false;
      } finally {
        if (ticket === storageRequest) {
          usage.removeAttribute("aria-busy");
          storageRetry.removeAttribute("aria-disabled");
        }
      }
    }
    storageRetry.onclick = () => {
      if (!usage.hasAttribute("aria-busy")) void loadStorage();
    };
    const zip2 = document.createElement("section");
    zip2.className = "backup-panel";
    zip2.innerHTML = "<h2>\u4E2A\u4EBA\u5B9E\u9A8C\u5907\u4EFD ZIP</h2>";
    actions2.before(zip2);
    zip2.append(backupIntro, actions2, importExplanation, backup.querySelector("#note-backup-status"));
    const guide = convert("notebook-guide-dialog", "\u4F7F\u7528\u6307\u5357"), analysis = document.getElementById("guide-dialog"), chapter = document.createElement("section");
    chapter.id = "guide-dialog";
    chapter.className = "guide-chapter";
    chapter.append(...analysis.childNodes);
    analysis.replaceWith(chapter);
    chapter.querySelector(".close-dialog").remove();
    guide.append(chapter);
    chapter.querySelector(".guide-steps li:last-child p").textContent = "\u4FDD\u5B58\u5FEB\u7167\u540E\uFF0C\u5728\u5206\u6790\u5FEB\u7167\u5217\u8868\u4E2D\u67E5\u770B\u3002\u8F7D\u5165\u5DE5\u5177\u590D\u6838\u53EF\u6253\u5F00\u539F\u56FE\u3002";
    const desktop = document.createElement("section");
    desktop.className = "guide-chapter";
    desktop.innerHTML = "<h2>Windows \u5FEB\u6377\u952E\u4E0E\u5907\u4EFD</h2><p>\u5728\u56FE\u50CF\u5206\u6790\u9875\u9762\u6309 Ctrl+O \u9009\u62E9\u56FE\u7247\uFF0CCtrl+Enter \u5206\u6790\uFF0CCtrl+S \u4FDD\u5B58\u5FEB\u7167\u3002\u5728\u5B9E\u9A8C\u7B14\u8BB0\u4E2D\u6309 Ctrl+S \u4FDD\u5B58\u6B63\u6587\u3002\u6559\u5B66\u6A21\u5F0F\u4E0B\u4E0D\u4FDD\u5B58\u79D1\u7814\u5FEB\u7167\u3002</p><p>\u5FEB\u6377\u952E Ctrl+Shift+B \u53EF\u5C06\u5DF2\u4FDD\u5B58\u7684\u5B9E\u9A8C\u5E93\u5907\u4EFD\u5230\u53E6\u4E00\u5757\u78C1\u76D8\u3002\u5907\u4EFD\u4E3A\u672A\u52A0\u5BC6 SQLite \u6587\u4EF6\uFF0C\u5305\u542B\u9644\u4EF6\u3002\u53EF\u5728\u201C\u6570\u636E\u4E0E\u5907\u4EFD\u201D\u4E2D\u5355\u72EC\u4EA4\u6362\u5B9E\u9A8C\u3002</p><h3>\u672C\u673A\u53F0\u8D26</h3><p>\u6837\u672C\u3001\u5E93\u5B58\u548C\u8BBE\u5907\u6309\u672C\u673A\u5DE5\u4F5C\u533A\u767B\u8BB0\u3002\u65E0\u56E2\u961F\u5171\u4EAB\u548C\u8DE8\u7AEF\u9884\u7EA6\u3002\u8BF7\u5728\u672C\u673A\u53F0\u8D26\u5185\u6838\u5BF9\u7F16\u53F7\u4E0E\u53D8\u5316\u8BB0\u5F55\u3002</p>";
    guide.append(desktop);
    const templates = document.createElement("section");
    templates.className = "guide-chapter";
    templates.innerHTML = "<h2>\u5B9E\u9A8C\u6A21\u677F\u4E0E\u7248\u672C\u6765\u6E90</h2><p>\u5728\u201C\u5B9E\u9A8C\u6A21\u677F\u201D\u67E5\u770B\u539F\u521B qPCR\u3001ELISA\u3001BCA \u8BB0\u5F55\u6846\u67B6\uFF0C\u6216\u65B0\u5EFA\u81EA\u5DF1\u7684\u6A21\u677F\u3002\u53EF\u7F16\u8F91\u4E94\u4E2A\u8BB0\u5F55\u680F\u76EE\u3001\u6587\u672C/\u6570\u503C/\u65E5\u671F/\u4E0B\u62C9/\u52FE\u9009\u5B57\u6BB5\u4E0E\u68C0\u67E5\u5355\u3002\u5185\u7F6E\u6A21\u677F\u53EA\u80FD\u53E6\u5B58\u4E2A\u4EBA\u526F\u672C\uFF0C\u4E0D\u66FF\u4EE3\u5B9E\u9645\u8BD5\u5242\u76D2\u8BF4\u660E\u4E66\u3002</p><p>\u70B9\u51FB\u201C\u4F7F\u7528\u6A21\u677F\u65B0\u5EFA\u201D\u540E\uFF0C\u8BB0\u5F55\u4FDD\u5B58\u5F53\u65F6\u7684\u6A21\u677F\u7248\u672C\uFF1B\u4EE5\u540E\u4FEE\u6539\u6A21\u677F\u4E0D\u4F1A\u66F4\u6539\u65E7\u5B9E\u9A8C\u3002\u8349\u7A3F\u5141\u8BB8\u5FC5\u586B\u9879\u7559\u7A7A\uFF0C\u5B8C\u6210\u8BB0\u5F55\u524D\u5FC5\u987B\u8865\u9F50\uFF1B\u518D\u6B21\u5B9E\u9A8C\u4FDD\u7559\u6A21\u677F\u7248\u672C\uFF0C\u4F46\u6E05\u7A7A\u539F\u5B57\u6BB5\u503C\u4E0E\u52FE\u9009\u3002\u4E2A\u4EBA\u6A21\u677F\u4EC5\u81EA\u5DF1\u53EF\u89C1\uFF0C\u6A21\u677F\u7F16\u8F91\u9700\u4E3B\u52A8\u4FDD\u5B58\u3002</p><p>\u5355\u4E2A\u6A21\u677F\u53EF\u4E3B\u52A8\u5BFC\u51FA/\u5BFC\u5165 JSON\u3002\u5DF2\u4F7F\u7528\u7684\u6A21\u677F\u5B9A\u4E49\u3001\u5B57\u6BB5\u548C\u68C0\u67E5\u72B6\u6001\u968F\u5B9E\u9A8C ZIP \u4FDD\u5B58\uFF0C\u5BFC\u5165\u5EFA\u7ACB\u6807\u8BB0\u6765\u6E90\u7684\u65B0\u526F\u672C\uFF0C\u4E0D\u8986\u76D6\u539F\u8BB0\u5F55\u3002\u5B9E\u9A8C ZIP \u4E0D\u5305\u542B\u672A\u4F7F\u7528\u7684\u6A21\u677F\u5E93\u53CA\u5176\u5168\u90E8\u5386\u53F2\u3002\u68C0\u67E5\u5355\u4E0D\u662F\u7535\u5B50\u7B7E\u540D\u6216\u5916\u90E8\u8BA4\u8BC1\u3002</p>";
    guide.append(templates);
    const qpcr = document.createElement("section");
    qpcr.className = "guide-chapter";
    qpcr.innerHTML = '<h2>qPCR / RT-qPCR \u8868\u8FBE\u91CF\u5206\u6790</h2><ol class="guide-steps"><li><h3>\u9009\u62E9\u8F93\u5165\u7248\u672C\u4E0E\u65B9\u6CD5</h3><p>\u5728\u201C\u5206\u6790\u5DE5\u5177\u201D\u7684\u65B9\u6CD5\u9009\u62E9\u4E2D\u9009 qPCR\u3002\u5FEB\u6377\u7248\u9002\u5408\u5C11\u91CF\u6837\u672C\uFF1B\u6279\u91CF\u7248\u53EF\u5BFC\u5165 CSV / TSV \u6216\u7C98\u8D34\u5E26\u82F1\u6587\u8868\u5934\u7684 Excel \u8868\u683C\u3002\u9009\u62E9\u5DF2\u6709 \u0394Ct \u6216\u539F\u59CB Ct\uFF0C\u0394Ct \u5B9A\u4E49\u4E3A\u76EE\u6807 Ct\u2212\u5185\u53C2 Ct\u3002\u5207\u6362\u6570\u503C\u7C7B\u578B\u4F1A\u6E05\u7A7A\u65E7\u6570\u503C\uFF0C\u907F\u514D\u8BEF\u7B97\u3002</p></li><li><h3>\u6839\u636E\u5B9E\u9A8C\u524D\u63D0\u9009\u62E9\u516C\u5F0F</h3><p>\u65E0\u5BF9\u7167\u65F6\u7528 2^(-\u0394Ct)\uFF0C\u4EC5\u4E3A\u5185\u53C2\u5F52\u4E00\u5316\u76F8\u5BF9\u91CF\uFF1B\u6709\u5BF9\u7167\u65F6\u7528 2^(-\u0394\u0394Ct)\u3002\u7B49\u6548\u7387\u6821\u6B63\u9700\u8981\u76EE\u6807\u4E0E\u5185\u53C2\u5177\u6709\u76F8\u540C\u3001\u5DF2\u9A8C\u8BC1\u7684\u6548\u7387\uFF1B\u4E0D\u540C\u6548\u7387\u7528 Pfaffl\uFF0C\u5FC5\u987B\u63D0\u4F9B\u4E24\u79CD\u539F\u59CB Ct \u548C\u5404\u81EA\u6548\u7387\u3002\u6807\u51C6\u66F2\u7EBF\u6CD5\u9700\u8981\u81F3\u5C11\u4E09\u4E2A\u4E0D\u540C\u7684\u5DF2\u77E5\u6B63\u6570\u91CF\u6807\u51C6\u54C1\u53CA Ct\uFF0C\u8F93\u51FA\u4E0E\u6807\u51C6\u54C1\u540C\u5355\u4F4D\u7684\u6A21\u677F\u91CF\uFF0C\u4E0D\u80FD\u53EA\u9760 \u0394Ct \u63A8\u7B97\u7EDD\u5BF9\u62F7\u8D1D\u6570\u3002</p></li><li><h3>\u6B63\u786E\u533A\u5206\u6837\u672C\u4E0E\u6280\u672F\u5B54</h3><p>\u6279\u91CF \u0394Ct \u5FC5\u9700\u8868\u5934\u4E3A sample_id,group,delta_ct\uFF1B\u539F\u59CB Ct \u4E3A sample_id,group,ct_target,ct_reference\uFF0C\u6807\u51C6\u66F2\u7EBF\u672A\u77E5\u6837\u672C\u4E0D\u9700 ct_reference\u3002\u53EF\u52A0 target \u5217\uFF1B\u914D\u5BF9\u5206\u6790\u52A0 pair_id\u3002\u76F8\u540C target + sample_id \u5148\u5E73\u5747\u6280\u672F\u884C\uFF0C\u518D\u6309\u6837\u672C ID \u7B49\u6743\u7EDF\u8BA1\u3002\u72EC\u7ACB\u6837\u672C\u4F7F\u7528\u4E0D\u540C ID\uFF1B\u4EC5\u6280\u672F\u91CD\u590D\u4E0D\u8981\u58F0\u660E\u4E3A\u751F\u7269\u91CD\u590D\u3002\u6548\u7387\u6821\u6B63 / Pfaffl \u672C\u7248\u8BF7\u9010\u4E2A\u76EE\u6807\u57FA\u56E0\u5206\u6790\u3002</p></li><li><h3>\u8BA1\u7B97\u3001\u4FDD\u5B58\u4E0E\u590D\u6838</h3><p>\u586B\u5199\u5185\u53C2\u3001\u5BF9\u7167\u6216\u6807\u51C6\u54C1\uFF0C\u786E\u8BA4\u65B9\u6CD5\u524D\u63D0\u540E\u8BA1\u7B97\u3002\u7ED3\u679C\u5305\u62EC \u0394Ct\u3001\u9002\u7528\u65F6\u7684 \u0394\u0394Ct\u3001\u8868\u8FBE\u500D\u6570\u3001log\u2082FC \u548C\u5206\u7EC4\u63CF\u8FF0\u7EDF\u8BA1\uFF1B\u4E0D\u4EA7\u751F p \u503C\u6216\u663E\u8457\u6027\u3002\u6807\u51C6\u66F2\u7EBF\u663E\u793A\u62DF\u5408\u53C2\u6570\u3001\u6548\u7387\u4E0E\u5916\u63A8\u63D0\u793A\u3002\u4FDD\u5B58\u540E\u5728\u201C\u5206\u6790\u5FEB\u7167\u201D\u672C\u673A\u67E5\u770B\uFF0C\u53EA\u6709\u4E3B\u52A8\u5BFC\u51FA\u624D\u4E0B\u8F7D ZIP\u3002\u9700\u8981 DeepSeek \u89E3\u8BFB\u65F6\uFF0C\u5148\u5728\u5B9E\u9A8C\u8BB0\u5F55\u4E2D\u9009\u62E9\u5FEB\u7167\u3001\u9884\u89C8\u53D1\u9001\u5185\u5BB9\u5E76\u6388\u6743\u3002</p></li></ol><p class="cloud-warning">\u57FA\u6570 2 \u9700\u8981\u76EE\u6807\u548C\u5185\u53C2\u6269\u589E\u6548\u7387\u63A5\u8FD1 100% \u4E14\u76F8\u8FD1\u3002\u672A\u6269\u589E\u3001Undetermined\u3001\u7A7A\u767D\u6216 Ct=0 \u4E0D\u80FD\u586B\u4F5C\u6709\u6548 Ct\u3002\u8F6F\u4EF6\u4E0D\u68C0\u67E5\u539F\u59CB\u6269\u589E / \u7194\u89E3\u66F2\u7EBF\u3001NTC\u3001\u5185\u53C2\u7A33\u5B9A\u6027\u53CA\u68C0\u51FA\u9650\uFF1B\u8F93\u51FA\u4E0D\u662F\u4E34\u5E8A\u7ED3\u8BBA\u3002</p>';
    guide.append(qpcr);
    const chart2 = document.createElement("p");
    chart2.textContent = "\u7ED3\u679C\u56FE\u6309\u76EE\u6807\u57FA\u56E0\u5207\u6362\uFF0C\u6BCF\u70B9\u4E3A\u5408\u5E76\u6280\u672F\u884C\u540E\u7684\u4E00\u4E2A\u6837\u672C ID\uFF0C\u6A2A\u7EBF\u4E3A\u7B97\u672F\u5747\u503C\uFF0C\u8BEF\u5DEE\u7EBF\u4E3A\u6837\u672C SD\uFF1Bn<2 \u4E0D\u663E\u793A SD\u3002\u4E0D\u662F SEM\u3001\u7F6E\u4FE1\u533A\u95F4\u6216\u663E\u8457\u6027\u68C0\u9A8C\u3002SVG / PNG \u4EC5\u5728\u4E3B\u52A8\u70B9\u51FB\u56FE\u5F62\u5BFC\u51FA\u65F6\u4E0B\u8F7D\uFF0C\u67E5\u770B\u8BB0\u5F55\u4E0D\u4F1A\u81EA\u52A8\u4E0B\u8F7D\u3002";
    qpcr.append(chart2);
    const elisa = document.createElement("section");
    elisa.className = "guide-chapter";
    elisa.innerHTML = '<h2>ELISA \u6807\u51C6\u66F2\u7EBF\u4E0E\u6D53\u5EA6</h2><p>\u5728\u201C\u5206\u6790\u5DE5\u5177\u201D\u9009\u62E9 IL-6\u3001IL-10\u3001TNF-\u03B1\u3001IL-1\u03B2 \u6216 IFN-\u03B3\uFF0C\u518D\u628A\u201CELISA \u5206\u6790\u65B9\u5F0F\u201D\u5207\u6362\u4E3A\u672C\u6279\u6B21\u6807\u51C6\u66F2\u7EBF\u5B9A\u91CF\u3002\u539F\u6709\u201C\u4EC5\u6574\u7406 OD\u201D\u4ECD\u4FDD\u7559\u3002\u8F93\u5165\u5B9E\u9645\u6807\u51C6\u54C1\u3001\u6837\u672C\u8BFB\u6570\u3001\u6D53\u5EA6\u5355\u4F4D\u53CA\u7A00\u91CA\u500D\u6570\uFF1B\u672A\u7A00\u91CA\u586B 1\u3002</p><p>4PL \u81F3\u5C11 6 \u4E2A\u4E0D\u540C\u6D53\u5EA6\u30015PL \u81F3\u5C11 8 \u4E2A\uFF0C\u5176\u4E2D\u81F3\u591A\u4E00\u4E2A\u4E3A\u96F6\u6807\u51C6\uFF1Bblank \u4E0D\u81EA\u52A8\u7B97\u96F6\u6807\u51C6\u3002\u53C2\u8003 OD \u987B\u5168\u586B\u6216\u5168\u7559\u7A7A\uFF1B\u53EA\u6709\u672A\u5728\u4EEA\u5668\u7AEF\u6263\u8FC7\u7A7A\u767D\u65F6\u624D\u52FE\u9009\u8F6F\u4EF6\u6263\u9664\uFF0C\u9632\u6B62\u91CD\u590D\u6821\u6B63\u3002\u5404\u6D53\u5EA6\u5747\u503C\u7B49\u6743\u62DF\u5408\uFF0C\u6837\u672C\u5148\u5E73\u5747\u6280\u672F\u5B54 OD\uFF0C\u518D\u53CD\u7B97\u4E0A\u677F\u6D53\u5EA6\u5E76\u4E58\u7A00\u91CA\u500D\u6570\u3002</p><p>\u8303\u56F4\u5916\u6216\u65E0\u6CD5\u53CD\u7B97\u7684\u6D53\u5EA6\u7559\u7A7A\uFF0C\u4E0D\u586B\u96F6\u3001\u4E0D\u5916\u63A8\u3002\u66F2\u7EBF\u53EF\u4E3B\u52A8\u5BFC\u51FA SVG\uFF1B\u4FDD\u5B58\u540E\u80FD\u672C\u673A\u67E5\u770B\u3001\u8F7D\u5165\u5DE5\u5177\u590D\u6838\u3001\u5BFC\u51FA\u542B\u539F\u8BFB\u6570\u548C\u53C2\u6570\u7684 ZIP\u3002\u53EF\u4E3B\u52A8\u628A\u5DF2\u4FDD\u5B58\u6458\u8981\u8FFD\u52A0\u5230\u539F\u5B9E\u9A8C\u7ED3\u679C\uFF0C\u4FDD\u7559\u5FEB\u7167\u7F16\u53F7\uFF1B\u4E0D\u4F1A\u8986\u76D6\u539F\u6587\u5B57\u6216\u7ED5\u8FC7\u5B8C\u6210\u9501\u5B9A\u3002DeepSeek \u4ECD\u9700\u9884\u89C8\u5E76\u6388\u6743\uFF0C\u4E0D\u66FF\u4F60\u8BA1\u7B97\u6D53\u5EA6\u3002</p><p class="cloud-warning">\u6807\u51C6\u533A\u95F4\u4E0D\u7B49\u4E8E\u7ECF\u8FC7\u9A8C\u8BC1\u7684\u5B9A\u91CF\u9650\u3002R\xB2\u3001\u6B8B\u5DEE\u6216\u56DE\u6536\u7387\u4E0D\u81EA\u52A8\u5224\u5B9A\u5B9E\u9A8C\u5408\u683C\uFF0COD \u6280\u672F\u91CD\u590D\u7684 SD \u4E0D\u662F\u6D53\u5EA6\u4E0D\u786E\u5B9A\u5EA6\uFF1B\u8F6F\u4EF6\u672A\u9A8C\u8BC1\u771F\u5B9E\u8BD5\u5242\u76D2\u6216\u4E34\u5E8A\u7528\u9014\u3002</p>';
    guide.append(elisa);
    const multi = document.createElement("section");
    multi.className = "guide-chapter";
    multi.innerHTML = "<h2>qPCR \u591A\u5185\u53C2\u539F\u59CB Ct \u957F\u8868</h2><p>\u5728 qPCR \u7684\u8F93\u5165\u7C7B\u578B\u9009\u62E9\u201C\u591A\u5185\u53C2\u539F\u59CB Ct\u201D\u3002\u4EC5\u4F7F\u7528\u6279\u91CF\u7248\uFF1B\u586B\u5199 2\u20135 \u4E2A\u5DF2\u9A8C\u8BC1\u5185\u53C2\u53CA\u5404\u81EA\u6548\u7387\uFF0C\u539F\u59CB\u8868\u5934\u4E3A sample_id,group,gene,ct\uFF0C\u53EF\u9009 pair_id,plate_id,well\u3002\u6BCF\u4E2A\u6837\u672C\u5FC5\u987B\u6709\u5168\u90E8\u76EE\u6807\u53CA\u6240\u9009\u5185\u53C2\uFF0C\u7F3A\u5931/\u672A\u6269\u589E\u4E0D\u81EA\u52A8\u63D2\u8865\u3002\u57FA\u56E0\u540D\u533A\u5206\u5927\u5C0F\u5199\u3002</p><p>\u5148\u6309\u6837\u672C\u548C\u57FA\u56E0\u5206\u522B\u5E73\u5747\u6280\u672F\u5B54 Ct\uFF0C\u518D\u5BF9\u5404\u5185\u53C2\u7684\u76F8\u5BF9\u91CF\u7B49\u6743\u53D6\u51E0\u4F55\u5747\u503C\uFF1B\u4E0D\u662F\u5BF9 Ct \u672C\u8EAB\u53D6\u51E0\u4F55\u5747\u503C\uFF0C\u4E5F\u4E0D\u6309\u5185\u53C2\u5B54\u6570\u52A0\u6743\u3002\u666E\u901A \u0394Ct/\u0394\u0394Ct \u4F7F\u7528\u6A21\u578B\u6548\u7387 100%\uFF1B\u7B49\u6548\u7387\u6CD5\u7684\u6BCF\u4E2A\u5185\u53C2\u4E0E\u76EE\u6807\u6548\u7387\u76F8\u540C\uFF1B\u4E0D\u540C\u6548\u7387\u9009\u62E9 Pfaffl \u5F62\u5F0F\u7684\u591A\u5185\u53C2\u63A8\u5E7F\u5E76\u9010\u4E2A\u76EE\u6807\u5206\u6790\u3002\u8BE5\u6A21\u5F0F\u4E0D\u628A\u4F20\u7EDF \u0394Ct/\u0394\u0394Ct \u6216\u5355\u4E00\u5185\u53C2\u6548\u7387\u7528\u4E8E\u4E0D\u540C\u6548\u7387\u7ED3\u679C\u3002</p><p>\u5185\u53C2\u914D\u7F6E\u3001\u9010\u57FA\u56E0\u6280\u672F\u5B54\u6570\u548C Ct \u5747\u503C\u53EF\u5728\u7ED3\u679C\u4E0E\u672C\u673A\u5FEB\u7167\u6838\u5BF9\uFF0C\u4E3B\u52A8 ZIP \u5305\u542B\u539F\u59CB\u957F\u8868\u3001\u914D\u7F6E\u548C\u6C47\u603B\u3002\u56FE\u5F62\u6BCF\u70B9\u4ECD\u662F\u4E00\u4E2A\u6837\u672C ID\uFF0C\u4E0D\u56E0\u5185\u53C2\u6570\u91CF\u589E\u52A0 n\u3002\u53EF\u586B\u5199\u677F\u6B21/\u5B54\u4F4D\u4F5C\u8FFD\u6EAF\uFF0C\u4F46\u4E0D\u81EA\u52A8\u505A\u8DE8\u677F\u6821\u51C6\u3001\u5185\u53C2\u7A33\u5B9A\u6027\u8BC4\u4F30\u3001\u6548\u7387\u8BEF\u5DEE\u4F20\u64AD\u6216\u663E\u8457\u6027\u68C0\u9A8C\u3002</p>";
    guide.append(multi);
    const helpIndex = document.createElement("div");
    helpIndex.className = "guide-index";
    helpIndex.innerHTML = '<label>\u67E5\u627E\u4F7F\u7528\u8BF4\u660E<input type="search" maxlength="120" placeholder="\u4F8B\u5982 qPCR\u3001\u51BB\u5B58\u3001\u79BB\u7EBF"></label><nav aria-label="\u4F7F\u7528\u6307\u5357\u76EE\u5F55"></nav><p class="cloud-status" role="status"></p>';
    const guideSearch = helpIndex.querySelector("input"), guideLinks = helpIndex.querySelector("nav"), guideStatus = helpIndex.querySelector("p");
    const general = document.createElement("section");
    general.className = "guide-chapter guide-start";
    general.innerHTML = "<h2>\u8BB0\u5F55\u4E00\u6B21\u5B9E\u9A8C</h2>";
    const steps = guide.querySelector(":scope > .guide-steps"), warning = guide.querySelector(":scope > .guide-warning");
    steps.before(helpIndex, general);
    general.append(steps, warning, guide.querySelector("#note-analysis-guide"));
    const topics = [...guide.querySelectorAll(":scope > .guide-chapter")].map((section) => {
      const title = section.querySelector("h2");
      title.tabIndex = -1;
      const control = document.createElement("button");
      control.type = "button";
      control.className = "button secondary";
      control.textContent = title.textContent;
      const visit = () => {
        section.scrollIntoView({ block: "start" });
        title.focus({ preventScroll: true });
      };
      control.onclick = visit;
      guideLinks.append(control);
      return { section, control, visit, text: section.textContent.toLocaleLowerCase() };
    });
    const filterGuide = () => {
      const terms = guideSearch.value.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
      let matched = 0;
      for (const { section, control, text: text2 } of topics) {
        const visible = terms.every((term) => text2.includes(term));
        section.hidden = control.hidden = !visible;
        if (visible) matched++;
      }
      guideStatus.textContent = terms.length ? matched + " \u4E2A\u76F8\u5173\u4E3B\u9898\u3002" : "";
    };
    guideSearch.oninput = filterGuide;
    document.getElementById("note-analysis-guide").addEventListener("click", () => {
      guideSearch.value = "";
      filterGuide();
      topics.find(({ section }) => section === chapter).visit();
    });
    return loadStorage;
  }

  // engine/web/templates.mjs
  var labels = { purpose: "\u5B9E\u9A8C\u76EE\u7684", materials: "\u6750\u6599\u4E0E\u8BD5\u5242", procedure: "\u65B9\u6848\u4E0E\u6B65\u9AA4", results: "\u7ED3\u679C\u8BB0\u5F55\u63D0\u793A", discussion: "\u8BA8\u8BBA\u4E0E\u504F\u5DEE\u63D0\u793A" };
  var kindLabels = { course: "\u8BFE\u7A0B\u5B9E\u9A8C", research: "\u8BFE\u9898\u7814\u7A76", general: "\u5176\u4ED6\u5B9E\u9A8C" };
  var element3 = (id) => document.getElementById(id);
  function node(tag3, text2, className) {
    const result = document.createElement(tag3);
    if (text2 !== void 0) result.textContent = text2;
    if (className) result.className = className;
    return result;
  }
  function mountTemplates() {
    const page = node("section");
    page.id = "templates-page";
    page.className = "workspace-page";
    page.hidden = true;
    page.tabIndex = -1;
    page.setAttribute("aria-labelledby", "templates-title");
    page.innerHTML = '<div class="dialog-header"><div><h1 id="templates-title">\u5B9E\u9A8C\u6A21\u677F\u5E93</h1><p>\u4ECE\u5B9E\u9645\u5B9E\u9A8C\u6D41\u7A0B\u5F00\u59CB\uFF0C\u800C\u4E0D\u662F\u4ECE\u7A7A\u767D\u8BB0\u5F55\u5F00\u59CB\u3002</p></div><a href="#notebook" class="button secondary">\u8FD4\u56DE\u6211\u7684\u5B9E\u9A8C</a></div><p class="cloud-warning">\u5185\u7F6E\u6A21\u677F\u53EA\u63D0\u4F9B\u8BB0\u5F55\u6846\u67B6\uFF0C\u4E0D\u66FF\u4EE3\u5B9E\u9645\u8BF4\u660E\u4E66\u3002\u4E2A\u4EBA\u6A21\u677F\u4EC5\u81EA\u5DF1\u53EF\u89C1\uFF1B\u5386\u53F2\u8BB0\u5F55\u7ED1\u5B9A\u4F7F\u7528\u5F53\u65F6\u7684\u6A21\u677F\u7248\u672C\uFF0C\u540E\u7EED\u4FEE\u6539\u4E0D\u4F1A\u56DE\u5199\u65E7\u5B9E\u9A8C\u3002\u5FC5\u586B\u5B57\u6BB5\u4EC5\u5728\u201C\u5B8C\u6210\u8BB0\u5F55\u201D\u65F6\u6821\u9A8C\u3002</p><div class="cloud-actions"><button id="template-new" class="button primary" data-optic="create">\u65B0\u5EFA\u4E2A\u4EBA\u6A21\u677F</button><button id="template-import" class="button secondary" data-optic="import">\u5BFC\u5165\u6A21\u677F JSON</button><label><input id="template-show-archived" type="checkbox"> \u663E\u793A\u5DF2\u5F52\u6863\u6A21\u677F</label></div><p id="templates-status" role="status" aria-live="polite"></p><div id="template-catalog" class="template-catalog"></div><form id="template-editor" hidden><h2 id="template-editor-heading">\u7F16\u8F91\u6A21\u677F</h2><p id="template-provenance" class="cloud-status"></p><label id="template-version-label">\u67E5\u770B\u7248\u672C<select id="template-version" aria-label="\u6A21\u677F\u5386\u53F2\u7248\u672C"></select></label><label>\u6A21\u677F\u540D\u79F0<input id="template-title" maxlength="100" required></label><label>\u6A21\u677F\u8BF4\u660E<textarea id="template-description" rows="2" maxlength="1000"></textarea></label><label>\u5B9E\u9A8C\u7C7B\u522B<select id="template-kind"><option value="course">\u8BFE\u7A0B\u5B9E\u9A8C</option><option value="research">\u8BFE\u9898\u7814\u7A76</option><option value="general">\u5176\u4ED6\u5B9E\u9A8C</option></select></label><div id="template-sections" class="template-sections"></div><h3>\u7ED3\u6784\u5316\u5B57\u6BB5\uFF08\u6700\u591A 12 \u4E2A\uFF09</h3><p>\u4F7F\u7528\u72EC\u7ACB\u5B57\u6BB5\u4FDD\u5B58\u6837\u672C\u6279\u6B21\u3001\u5355\u4F4D\u3001\u8D27\u53F7\u7B49\u4FE1\u606F\u3002\u82F1\u6587\u6807\u8BC6\u7528\u4E8E\u4FDD\u5B58\u6570\u636E\uFF0C\u540C\u4E00\u6A21\u677F\u5185\u4E0D\u80FD\u91CD\u590D\u3002</p><div id="template-fields"></div><button id="template-add-field" type="button" class="button secondary">\uFF0B \u6DFB\u52A0\u5B57\u6BB5</button><label>\u68C0\u67E5\u6E05\u5355\uFF08\u6BCF\u884C\u4E00\u9879\uFF0C\u6700\u591A 16 \u9879\uFF1B\u52FE\u9009\u72B6\u6001\u4EC5\u4F5C\u8BB0\u5F55\u63D0\u9192\uFF09<textarea id="template-steps" rows="4" maxlength="2600"></textarea></label><p class="cloud-status">\u6A21\u677F\u4FEE\u6539\u53EA\u5728\u70B9\u51FB\u201C\u4FDD\u5B58\u201D\u540E\u5199\u5165\u3002\u79BB\u5F00\u672C\u9875\u518D\u8FD4\u56DE\u4F1A\u4FDD\u7559\u5F53\u524D\u7F16\u8F91\uFF1B\u5173\u95ED\u7A97\u53E3\u524D\u4ECD\u8BF7\u4FDD\u5B58\u3002</p><div class="cloud-actions"><button id="template-save" class="button primary" type="submit" data-optic="write">\u4FDD\u5B58\u4E2A\u4EBA\u6A21\u677F</button><button id="template-export" type="button" class="button secondary" data-optic="export">\u5BFC\u51FA\u5F53\u524D\u6A21\u677F JSON</button></div></form><input id="template-file" type="file" accept=".json,application/json" hidden>';
    document.querySelector("main").append(page);
    const controls = node("div", void 0, "template-search-controls");
    controls.innerHTML = '<label>\u641C\u7D22\u6A21\u677F<input id="template-search" type="search" maxlength="120" placeholder="\u540D\u79F0\u6216\u76F8\u5173\u5173\u952E\u8BCD"></label><label>\u6A21\u677F\u6765\u6E90<select id="template-source"><option value="all">\u5185\u7F6E\u548C\u4E2A\u4EBA</option><option value="builtin">\u5185\u7F6E\u6846\u67B6</option><option value="private">\u4E2A\u4EBA\u6A21\u677F</option></select></label>';
    const resultCount = node("p", void 0, "cloud-status");
    resultCount.setAttribute("role", "status");
    element3("template-catalog").before(controls, resultCount);
    const search = element3("template-search"), source = element3("template-source"), catalogList = element3("template-catalog");
    const navigation = node("button", "\u5B9E\u9A8C\u6A21\u677F", "nav-button");
    navigation.id = "nav-templates";
    navigation.dataset.view = "templates";
    element3("nav-archive").before(navigation);
    const mobile = node("button", "\u5B9E\u9A8C\u6A21\u677F");
    mobile.dataset.view = "templates";
    document.querySelector(".mobile-nav").append(mobile);
    for (const button4 of [navigation, mobile]) button4.onclick = () => window.ColorLensNotebook.openPage("templates").catch((error) => toast(error.message, true));
    const shortcut = node("button", "\u4ECE\u6A21\u677F\u65B0\u5EFA", "button secondary");
    shortcut.type = "button";
    shortcut.onclick = () => window.ColorLensNotebook.openPage("templates").catch((error) => toast(error.message, true));
    element3("note-new").after(shortcut);
    const bindingPanel = node("section");
    bindingPanel.id = "note-template-binding";
    bindingPanel.hidden = true;
    element3("note-structured").before(bindingPanel);
    for (const [key, title] of Object.entries(labels)) {
      const label = node("label", title), input = node("textarea");
      input.id = "template-section-" + key;
      input.rows = 3;
      input.maxLength = 6e3;
      label.append(input);
      element3("template-sections").append(label);
    }
    let catalog = null, editing = null, displayed = null, dirty = false, busy = false, serial = 0, catalogRequest = 0;
    const status = (message) => {
      element3("templates-status").textContent = message;
    };
    const safe2 = (operation) => Promise.resolve().then(operation).catch((error) => status(error.message));
    function fieldRow(field2) {
      const row = node("fieldset");
      row.className = "template-field-row";
      row.dataset.templateDefinition = "field";
      row.innerHTML = '<legend>\u6A21\u677F\u5B57\u6BB5</legend><label>\u82F1\u6587\u6807\u8BC6<input data-key="key" maxlength="40" required></label><label>\u663E\u793A\u540D\u79F0<input data-key="label" maxlength="80" required></label><label>\u7C7B\u578B<select data-key="type"><option value="text">\u6587\u672C</option><option value="number">\u6570\u503C</option><option value="date">\u65E5\u671F</option><option value="select">\u4E0B\u62C9\u9009\u9879</option><option value="checkbox">\u52FE\u9009</option></select></label><label>\u5355\u4F4D<input data-key="unit" maxlength="30"></label><label>\u586B\u5199\u8BF4\u660E<input data-key="description" maxlength="240"></label><label>\u4E0B\u62C9\u9009\u9879\uFF08\u6BCF\u884C\u4E00\u4E2A\uFF09<textarea data-key="options" rows="2" maxlength="2500"></textarea></label><label><input data-key="required" type="checkbox"> \u5B8C\u6210\u8BB0\u5F55\u65F6\u5FC5\u586B</label><button type="button" class="button secondary">\u79FB\u9664\u6B64\u5B57\u6BB5</button>';
      const value = field2 ?? { key: "field_" + ++serial, label: "\u65B0\u5B57\u6BB5", type: "text", unit: "", description: "", options: [], required: false };
      for (const input of row.querySelectorAll("[data-key]")) {
        const current = value[input.dataset.key];
        if (input.type === "checkbox") input.checked = current === true;
        else input.value = Array.isArray(current) ? current.join("\n") : current ?? "";
      }
      row.querySelector("button").onclick = () => {
        row.remove();
        dirty = true;
      };
      element3("template-fields").append(row);
    }
    function definition() {
      return { title: element3("template-title").value, description: element3("template-description").value, kind: element3("template-kind").value, sections: Object.fromEntries(Object.keys(labels).map((key) => [key, element3("template-section-" + key).value])), fields: [...element3("template-fields").children].map((row) => Object.fromEntries([...row.querySelectorAll("[data-key]")].map((input) => [input.dataset.key, input.type === "checkbox" ? input.checked : input.dataset.key === "options" ? input.value.split(/\r?\n/).map((value) => value.trim()).filter(Boolean) : input.value]))), steps: element3("template-steps").value.split(/\r?\n/).map((value) => value.trim()).filter(Boolean) };
    }
    async function canReplace(invoker) {
      if (busy) {
        status("\u6B63\u5728\u5904\u7406\u6A21\u677F\uFF0C\u8BF7\u7A0D\u5019\u3002");
        return false;
      }
      return (!dirty || await confirmWorkspaceAction(page, "\u653E\u5F03\u6A21\u677F\u4FEE\u6539", "\u786E\u8BA4\u540E\u5C06\u653E\u5F03\u5F53\u524D\u6A21\u677F\u4E2D\u5C1A\u672A\u4FDD\u5B58\u7684\u4FEE\u6539\u3002", invoker)) && !busy;
    }
    function edit(record, asCopy = false, latest = record?.revision) {
      displayed = record;
      editing = record && !record.builtin && !record.archived && !asCopy && latest === record.revision ? record : null;
      const data = record?.definition ?? { title: "", description: "", kind: "course", sections: {}, fields: [], steps: [] };
      element3("template-editor").hidden = false;
      element3("template-title").value = data.title + (asCopy ? "\uFF08\u526F\u672C\uFF09" : "");
      element3("template-description").value = data.description;
      element3("template-kind").value = data.kind;
      for (const key of Object.keys(labels)) element3("template-section-" + key).value = data.sections[key] ?? "";
      element3("template-fields").replaceChildren();
      serial = 0;
      for (const field2 of data.fields) fieldRow(field2);
      serial = data.fields.length + 100;
      element3("template-steps").value = data.steps.join("\n");
      element3("template-editor-heading").textContent = editing ? "\u4FEE\u6539\u4E2A\u4EBA\u6A21\u677F" : record ? "\u6A21\u677F\u9884\u89C8\u4E0E\u53E6\u5B58" : "\u65B0\u5EFA\u4E2A\u4EBA\u6A21\u677F";
      element3("template-provenance").textContent = record ? `${record.builtin ? "\u5185\u7F6E\u53C2\u8003" : "\u4E2A\u4EBA\u6A21\u677F"} \xB7 \u7248\u672C ${record.revision} \xB7 SHA-256 ${record.sha256}${record.archived ? " \xB7 \u5DF2\u5F52\u6863\uFF08\u53EA\u80FD\u53E6\u5B58\uFF09" : ""}` : "\u65B0\u6A21\u677F \xB7 \u4FDD\u5B58\u540E\u624D\u5EFA\u7ACB\u7B2C\u4E00\u7248";
      element3("template-version-label").hidden = !record || record.builtin;
      const versions = element3("template-version");
      versions.replaceChildren();
      for (let revision = latest ?? 1; revision >= 1; revision--) {
        const option4 = node("option", "\u7248\u672C " + revision);
        option4.value = revision;
        option4.selected = revision === record?.revision;
        versions.append(option4);
      }
      dirty = false;
      element3("template-editor").scrollIntoView({ block: "start" });
      element3("template-title").focus({ preventScroll: true });
    }
    async function createFrom(record) {
      if (busy) return;
      if (window.ColorLensBridge) return window.ColorLensBridge.newFromTemplate(record);
      busy = true;
      try {
        await window.ColorLensNotebook.flush();
        const entry = await request("/api/notebook/create", { data: { template_ref: { id: record.id, revision: record.revision } } });
        await window.ColorLensNotebook.openEntry(entry.id);
      } finally {
        busy = false;
      }
    }
    function renderCatalog() {
      if (!catalog) return;
      const query2 = search.value.trim().toLocaleLowerCase();
      const showArchived = element3("template-show-archived").checked;
      const records = catalog.filter((record) => {
        if (record.archived && !showArchived) return false;
        if (source.value !== "all" && source.value === "builtin" !== record.builtin) return false;
        const { title, description, kind, fields: fields2 } = record.definition;
        return !query2 || [title, description, kindLabels[kind], ...fields2.map((field2) => field2.label)].some((value) => value?.toLocaleLowerCase().includes(query2));
      });
      catalogList.replaceChildren();
      resultCount.textContent = `${records.length} \u5957\u6A21\u677F`;
      if (!records.length) {
        catalogList.append(node("p", query2 ? "\u6CA1\u6709\u5339\u914D\u7684\u6A21\u677F\u3002" : source.value === "private" ? "\u6682\u65E0\u4E2A\u4EBA\u6A21\u677F\u3002\u53EF\u65B0\u5EFA\u3001\u5BFC\u5165\u6216\u4ECE\u5185\u7F6E\u6846\u67B6\u53E6\u5B58\u3002" : "\u6B64\u7B5B\u9009\u6761\u4EF6\u4E0B\u6682\u65E0\u6A21\u677F\u3002", "template-empty"));
      }
      for (const record of records) {
        const { title, description, kind, fields: fields2, steps } = record.definition;
        const article = node("article", void 0, "template-card");
        article.dataset.templateId = record.id;
        const meta = node("small", `${record.builtin ? "\u5185\u7F6E\u6846\u67B6" : "\u4E2A\u4EBA\u6A21\u677F"} \xB7 ${kindLabels[kind]} \xB7 v${record.revision}${record.archived ? " \xB7 \u5DF2\u5F52\u6863" : ""}`, "template-card-meta");
        article.append(meta, node("h2", title));
        if (description) article.append(node("p", description));
        if (fields2.length || steps.length) article.append(node("small", `${fields2.length} \u4E2A\u7ED3\u6784\u5316\u5B57\u6BB5 \xB7 ${steps.length} \u9879\u68C0\u67E5`));
        const actions2 = node("div");
        actions2.className = "cloud-actions";
        const inspect = node("button", record.builtin || record.archived ? "\u9884\u89C8\u6A21\u677F" : "\u67E5\u770B / \u7F16\u8F91", "button secondary");
        inspect.type = "button";
        inspect.onclick = async (event) => {
          if (await canReplace(event.currentTarget)) edit(record);
        };
        actions2.append(inspect);
        if (!record.archived) {
          const use = node("button", "\u4F7F\u7528\u6A21\u677F\u65B0\u5EFA", "button primary");
          use.type = "button";
          use.className += " template-use";
          use.onclick = () => safe2(() => createFrom(record));
          actions2.append(use);
        }
        if (!record.builtin && !record.archived) {
          const archive = node("button", "\u5F52\u6863", "button secondary");
          archive.type = "button";
          archive.onclick = () => safe2(async () => {
            if (!await confirmWorkspaceAction(page, "\u5F52\u6863\u6A21\u677F", "\u5F52\u6863\u540E\uFF0C\u6B64\u6A21\u677F\u5C06\u4ECE\u65B0\u5EFA\u5B9E\u9A8C\u7684\u9009\u9879\u4E2D\u79FB\u9664\u3002\u5DF2\u6709\u5B9E\u9A8C\u548C\u6A21\u677F\u5386\u53F2\u4F1A\u4FDD\u7559\u3002", archive)) return;
            await request("/api/templates/archive", { id: record.id, revision: record.revision });
            await open();
            status("\u5DF2\u5F52\u6863\uFF1B\u65E7\u5B9E\u9A8C\u7684\u6A21\u677F\u6765\u6E90\u4E0D\u4F1A\u6539\u53D8\u3002");
          });
          actions2.append(archive);
        }
        article.append(actions2);
        catalogList.append(article);
      }
    }
    async function open() {
      const ticket = ++catalogRequest;
      const finish = startListLoad(catalogList);
      status("");
      try {
        const { items } = await request("/api/templates");
        if (ticket !== catalogRequest) return;
        catalog = items;
        renderCatalog();
        revealCards(catalogList, ".template-card");
      } catch (error) {
        if (ticket !== catalogRequest) return;
        if (catalog) status("\u663E\u793A\u4E0A\u6B21\u8BFB\u53D6\u7684\u6A21\u677F\u3002");
        throw error;
      } finally {
        if (ticket === catalogRequest) finish();
      }
    }
    search.oninput = renderCatalog;
    source.onchange = renderCatalog;
    element3("template-new").onclick = async (event) => {
      if (await canReplace(event.currentTarget)) edit(null);
    };
    element3("template-show-archived").onchange = renderCatalog;
    element3("template-add-field").onclick = () => {
      if (element3("template-fields").children.length >= 12) {
        status("\u6700\u591A 12 \u4E2A\u5B57\u6BB5\u3002");
        return;
      }
      fieldRow();
      dirty = true;
    };
    element3("template-editor").addEventListener("input", () => {
      dirty = true;
    });
    element3("template-editor").onsubmit = (event) => {
      event.preventDefault();
      safe2(async () => {
        if (busy) return;
        const payload = { definition: definition(), ...editing ? { id: editing.id, revision: editing.revision } : {} };
        busy = true;
        for (const input of element3("template-editor").elements) input.disabled = true;
        try {
          const record = await request("/api/templates/save", payload);
          edit(record);
          await open();
          status("\u4E2A\u4EBA\u6A21\u677F\u5DF2\u4FDD\u5B58\u4E3A\u7248\u672C " + record.revision + "\uFF1B\u65E7\u5B9E\u9A8C\u4FDD\u6301\u539F\u7248\u672C\u3002");
        } finally {
          busy = false;
          for (const input of element3("template-editor").elements) input.disabled = false;
        }
      });
    };
    element3("template-version").onchange = () => safe2(async () => {
      const versions = element3("template-version"), revision = Number(versions.value);
      versions.value = displayed.revision;
      if (!await canReplace(versions)) return;
      const latest = catalog?.find((item) => item.id === displayed.id)?.revision ?? displayed.revision;
      const record = await request("/api/templates/version", { id: displayed.id, revision });
      edit(record, false, latest);
    });
    element3("template-export").onclick = () => saveBlob(new Blob([JSON.stringify({ schema: "colorlens-template-1", definition: definition(), notice: "\u6A21\u677F\u6846\u67B6\uFF0C\u4E0D\u5305\u542B\u5B9E\u9645\u5B9E\u9A8C\u7ED3\u679C\uFF1B\u5BFC\u5165\u540E\u5EFA\u7ACB\u81EA\u5DF1\u7684\u7B2C\u4E00\u7248\u3002" }, null, 2)], { type: "application/json" }), "ColorLens-template.json");
    element3("template-import").onclick = () => {
      if (!busy) element3("template-file").click();
    };
    element3("template-file").onchange = () => safe2(async () => {
      try {
        const file = element3("template-file").files[0];
        if (!file) return;
        if (file.size > 2e5) throw new Error("\u8BF7\u9009\u62E9 200 KB \u4EE5\u5185\u7684\u6A21\u677F JSON\u3002");
        const value = JSON.parse(await file.text());
        if (value.schema !== "colorlens-template-1" || !value.definition) throw new Error("\u4E0D\u662F\u652F\u6301\u7684\u955C\u6790\u6A21\u677F\u6587\u4EF6\u3002");
        if (page.hidden || !await canReplace(element3("template-import"))) return;
        const record = await request("/api/templates/save", { definition: value.definition });
        edit(record);
        await open();
        status("\u5DF2\u5BFC\u5165\u4E3A\u81EA\u5DF1\u7684\u65B0\u6A21\u677F v1\uFF0C\u539F\u5E93\u548C\u8BB0\u5F55\u6CA1\u6709\u88AB\u8986\u76D6\u3002");
      } finally {
        element3("template-file").value = "";
      }
    });
    window.addEventListener("beforeunload", (event) => {
      if (dirty || busy) {
        event.preventDefault();
        event.returnValue = "";
      }
    });
    function renderNote(entry) {
      bindingPanel.replaceChildren();
      const binding = entry.data.template_binding;
      bindingPanel.hidden = !binding;
      if (!binding) return;
      bindingPanel.append(node("h3", "\u6A21\u677F\u5B57\u6BB5 \xB7 " + binding.definition.title), node("p", `\u4F7F\u7528\u7248\u672C ${binding.revision} \xB7 ${binding.source === "imported" ? "\u5BFC\u5165\u6765\u6E90\uFF0C\u672A\u7ED1\u5B9A\u5F53\u524D\u6A21\u677F\u5E93" : "\u521B\u5EFA\u65F6\u7684\u6A21\u677F\u5FEB\u7167"} \xB7 \u4FEE\u6539\u6A21\u677F\u5E93\u4E0D\u4F1A\u66F4\u65B0\u672C\u8BB0\u5F55`, "cloud-status"));
      const fields2 = node("div");
      fields2.className = "template-note-fields";
      for (const field2 of binding.definition.fields) {
        const label = node("label", field2.label + (field2.unit ? "\uFF08" + field2.unit + "\uFF09" : "") + (field2.required ? " \xB7 \u5B8C\u6210\u65F6\u5FC5\u586B" : ""));
        let input;
        if (field2.type === "select") {
          input = node("select");
          input.append(node("option", "\u8BF7\u9009\u62E9"));
          input.firstChild.value = "";
          for (const value of field2.options) {
            const option4 = node("option", value);
            option4.value = value;
            input.append(option4);
          }
        } else {
          input = node("input");
          input.type = field2.type === "number" ? "number" : field2.type === "date" ? "date" : field2.type === "checkbox" ? "checkbox" : "text";
          if (field2.type === "number") input.step = "any";
          input.maxLength = 500;
        }
        input.dataset.templateField = field2.key;
        input.setAttribute("aria-label", field2.label);
        if (field2.type === "checkbox") input.checked = entry.data.template_values[field2.key] === true;
        else input.value = entry.data.template_values[field2.key] ?? "";
        label.append(input);
        if (field2.description) label.append(node("small", field2.description));
        fields2.append(label);
      }
      bindingPanel.append(fields2);
      if (binding.definition.steps.length) bindingPanel.append(node("h3", "\u5B9E\u9A8C\u68C0\u67E5\u6E05\u5355\uFF08\u63D0\u9192\uFF0C\u4E0D\u66FF\u4EE3\u5B9E\u9645\u64CD\u4F5C\u8BB0\u5F55\uFF09"));
      for (const [index, step] of binding.definition.steps.entries()) {
        const label = node("label", step);
        label.className = "template-step";
        const checkbox = node("input");
        checkbox.type = "checkbox";
        checkbox.dataset.templateStep = index;
        checkbox.checked = entry.data.template_checks[index] === true;
        label.prepend(checkbox);
        bindingPanel.append(label);
      }
    }
    function readNote(entry) {
      if (!entry?.data.template_binding) return {};
      return { template_binding: entry.data.template_binding, template_values: Object.fromEntries([...bindingPanel.querySelectorAll("[data-template-field]")].map((input) => [input.dataset.templateField, input.type === "checkbox" ? input.checked : input.value])), template_checks: [...bindingPanel.querySelectorAll("[data-template-step]")].map((input) => input.checked) };
    }
    return { open, renderNote, readNote };
  }

  // engine/web/sample-batch.mjs
  var limit2 = 48;
  var boxLabel = (box) => [box.freezer, box.rack, box.name].join(" / ");
  var entryLabel = (entry) => entry ? `${entry.title} \xB7 \u7F16\u53F7 ${entry.id} \xB7 \u7248\u672C ${entry.revision}` : "\u672C\u6279\u4E0D\u5173\u8054\u5B9E\u9A8C";
  function cell(tag3, text2) {
    const item = document.createElement(tag3);
    item.textContent = text2;
    return item;
  }
  function openSampleBatch({ settings: settings2, boxes, source, isCurrent, confirm }) {
    if (document.getElementById("sample-batch-dialog")?.open) throw Error("\u6279\u91CF\u5EFA\u6863\u7A97\u53E3\u5DF2\u7ECF\u6253\u5F00\u3002");
    if (!document.querySelector('link[href="/sample-batch.css"]')) {
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = "/sample-batch.css";
      document.head.append(link);
    }
    const dialog = document.createElement("dialog");
    dialog.id = "sample-batch-dialog";
    dialog.setAttribute("aria-labelledby", "sample-batch-title");
    dialog.innerHTML = `
    <header><div><h2 id="sample-batch-title">\u6279\u91CF\u5EFA\u6863</h2>
      <p>\u6211\u7684\u79C1\u6709\u6837\u672C \xB7 \u9694\u79BB\u9884\u89C8\u8BF7\u4F7F\u7528\u6A21\u62DF\u8D44\u6599 \xB7 \u7F16\u53F7\u548C\u5355\u4F4D\u4FDD\u5B58\u540E\u56FA\u5B9A\uFF0C\u7559\u7A7A\u76D2\u4F4D\u5C06\u6807\u8BB0\u4E3A\u5F85\u5B9A\u4F4D\u3002</p></div>
      <strong id="sample-batch-count"></strong>
    </header>
    <div class="sb-body">
      <form id="sample-batch-editor" autocomplete="off">
        <div class="sb-link">
          <label>\u67E5\u627E\u4E2A\u4EBA\u5B9E\u9A8C<input id="sample-batch-query" type="search" maxlength="200" placeholder="\u6807\u9898\u3001\u7F16\u53F7\u6216\u65E5\u671F"></label>
          <label>\u5173\u8054\u5B9E\u9A8C\uFF08\u5168\u6279\u53EF\u9009\uFF09<select id="sample-batch-entry"></select></label>
          <button class="button secondary" type="button" id="sample-batch-reload">\u5237\u65B0\u5B9E\u9A8C</button>
        </div>
        <p id="sample-batch-source" aria-live="polite"></p>
        <details class="sb-common"><summary>\u5171\u540C\u8D44\u6599\uFF08\u53EF\u9009\uFF09</summary>
          <div><label>\u6765\u6E90<input name="origin" maxlength="200" placeholder="\u8BF7\u52FF\u586B\u5199\u8EAB\u4EFD\u4FE1\u606F" aria-label="\u6765\u6E90"></label>
          <label>\u6279\u6B21<input name="batch" maxlength="100" aria-label="\u6279\u6B21"></label>
          <label>\u91C7\u96C6\u65E5\u671F<input name="collected_on" type="date" aria-label="\u91C7\u96C6\u65E5\u671F"></label></div>
        </details>
        <div class="sb-toolbar"><h3>\u9010\u7BA1\u767B\u8BB0</h3>
          <small>\u65B0\u589E\u7A7A\u884C\u6CBF\u7528\u4E0A\u4E00\u7BA1\u7684\u7C7B\u522B\u548C\u5355\u4F4D</small>
          <button class="button secondary" type="button" id="sample-batch-add">\u65B0\u589E\u7A7A\u884C</button>
        </div>
        <div id="sample-batch-rows"></div>
      </form>
      <section id="sample-batch-review" tabindex="-1" hidden>
        <h3>\u6838\u5BF9\u5EFA\u6863\u6E05\u5355</h3>
        <p class="sb-target"></p><p class="sb-summary"></p>
        <div class="sb-table-wrap"><table><thead><tr><th>\u7F16\u53F7</th><th>\u540D\u79F0 / \u90E8\u4F4D</th><th>\u7C7B\u522B</th><th>\u521D\u59CB\u6570\u91CF</th><th>\u51BB\u5B58\u4F4D\u7F6E</th></tr></thead>
          <tbody></tbody></table></div>
      </section>
    </div>
    <p id="sample-batch-message" role="status" aria-live="polite"></p>
    <footer>
      <button class="button secondary" type="button" id="sample-batch-cancel">\u53D6\u6D88</button>
      <button class="button secondary" type="button" id="sample-batch-edit" hidden>\u8FD4\u56DE\u4FEE\u6539</button>
      <button class="button secondary" type="button" id="sample-batch-preview">\u9884\u89C8\u6E05\u5355</button>
      <button class="button primary" type="button" id="sample-batch-save" disabled>\u786E\u8BA4\u5EFA\u6863</button>
    </footer>`;
    const get = (id) => dialog.querySelector("#sample-batch-" + id);
    const form = get("editor"), review = get("review"), list = get("rows"), add = get("add");
    const search = get("query"), select = get("entry"), refresh = get("reload"), message = get("message");
    const preview = get("preview"), edit = get("edit"), save = get("save"), cancel = get("cancel");
    const locations = new Map(boxes.map((box) => [box.id, boxLabel(box)]));
    let options = /* @__PURE__ */ new Map(), pending = null, saved = null, busy = false, dirty = false, loading = false;
    const live = () => dialog.open && isCurrent();
    const notify2 = (text2 = "", error = false) => {
      message.textContent = text2;
      message.toggleAttribute("data-error", error);
    };
    function editing() {
      pending = null;
      review.hidden = edit.hidden = save.disabled = true;
      form.hidden = preview.hidden = false;
      notify2();
    }
    function changed() {
      dirty = true;
      editing();
    }
    form.oninput = form.onchange = changed;
    form.onsubmit = (event) => event.preventDefault();
    function showEntry() {
      const entry = options.get(select.value);
      const state2 = get("source");
      state2.textContent = select.value === "?" ? "\u8BF7\u91CD\u65B0\u9009\u62E9\u5B9E\u9A8C\uFF0C\u6216\u660E\u786E\u9009\u62E9\u201C\u4E0D\u5173\u8054\u5B9E\u9A8C\u201D\u3002" : entryLabel(entry);
      state2.dataset.state = select.value === "?" ? "warning" : entry ? "linked" : "unlinked";
    }
    function fillEntries(selected) {
      const query2 = search.value.trim().toLowerCase();
      const placeholder = new Option("\u8BF7\u9009\u62E9\u5B9E\u9A8C\u6216\u4E0D\u5173\u8054", "?");
      placeholder.disabled = true;
      select.replaceChildren(placeholder, new Option("\u4E0D\u5173\u8054\u5B9E\u9A8C", ""));
      for (const entry of options.values()) {
        if (query2 && ![entry.title, entry.id, entry.date].some((value) => value.toLowerCase().includes(query2))) continue;
        select.add(new Option(`${entry.id.slice(0, 8)} \xB7 ${entry.title} \xB7 ${entry.date} \xB7 \u7248\u672C ${entry.revision}`, entry.id));
      }
      select.value = selected;
      showEntry();
    }
    async function loadEntries(initial) {
      if (busy || loading) return;
      const mustChoose = initial ? Boolean(source) : Boolean(select.value || search.value);
      loading = select.disabled = search.disabled = refresh.disabled = preview.disabled = true;
      editing();
      search.value = "";
      get("source").textContent = "\u6B63\u5728\u8BFB\u53D6\u672C\u673A\u5B9E\u9A8C\u2026";
      try {
        const result = await request("/api/samples/entry-options", {});
        if (!dialog.open) return;
        options = new Map(result.entries.map((entry) => [entry.id, entry]));
        const match = initial && source && live() && options.get(source.id)?.revision === source.revision;
        fillEntries(match ? source.id : mustChoose ? "?" : "");
        if (initial && source && !match) notify2("\u6765\u6E90\u5B9E\u9A8C\u5DF2\u53D8\u5316\uFF0C\u8BF7\u6838\u5BF9\u7F16\u53F7\u548C\u7248\u672C\u540E\u91CD\u65B0\u9009\u62E9\u3002", true);
      } catch (error) {
        options.clear();
        fillEntries("?");
        notify2("\u8BFB\u53D6\u4E2A\u4EBA\u5B9E\u9A8C\u5931\u8D25\uFF0C\u8BF7\u5237\u65B0\u6216\u660E\u786E\u9009\u62E9\u4E0D\u5173\u8054\u3002" + error.message, true);
      } finally {
        loading = select.disabled = search.disabled = refresh.disabled = preview.disabled = false;
      }
    }
    select.onchange = showEntry;
    search.oninput = () => fillEntries("?");
    refresh.onclick = () => loadEntries(false);
    function renumber() {
      const count = list.childElementCount;
      get("count").textContent = count + " / " + limit2 + " \u7BA1";
      add.disabled = count >= limit2;
      for (const [i, row] of Array.from(list.children).entries()) {
        row.setAttribute("aria-label", `\u7B2C ${i + 1} \u7BA1`);
        row.querySelector("strong").textContent = String(i + 1).padStart(2, "0");
        const remove = row.querySelector("button");
        remove.setAttribute("aria-label", `\u5220\u9664\u7B2C ${i + 1} \u7BA1`);
        remove.disabled = count === 1;
      }
    }
    async function discard(title, description, button4) {
      if (busy) return false;
      busy = true;
      try {
        return await confirm(title, description, button4);
      } finally {
        busy = false;
      }
    }
    function appendRow() {
      if (busy || list.childElementCount >= limit2) return;
      const previous = list.lastElementChild;
      const row = document.createElement("div");
      row.className = "sb-row";
      row.setAttribute("role", "group");
      row.innerHTML = `
      <strong></strong>
      <label>\u6837\u672C\u7F16\u53F7<input name="code" maxlength="60" required></label>
      <label>\u540D\u79F0 / \u90E8\u4F4D<input name="name" maxlength="120" required></label>
      <label>\u7C7B\u522B<select name="kind"></select></label>
      <label>\u521D\u59CB\u6570\u91CF<input name="quantity" inputmode="decimal" maxlength="16" required></label>
      <label>\u5355\u4F4D<select name="unit"></select></label>
      <label>\u51BB\u5B58\u76D2<select name="box_id"><option value="">\u5F85\u5B9A\u4F4D</option></select></label>
      <label>\u5B54\u4F4D<input name="slot" maxlength="3" placeholder="\u5982 A1" disabled></label>
      <button type="button" class="button secondary">\u5220\u9664</button>`;
      for (const [key, items, fallback] of [["kind", settings2.kinds, "\u5176\u4ED6"], ["unit", settings2.units, "\u652F"]]) {
        const selector = '[name="' + key + '"]', control = row.querySelector(selector);
        for (const item of items) control.add(new Option(item, item));
        control.value = previous?.querySelector(selector).value ?? fallback;
      }
      const box = row.querySelector("[name=box_id]"), slot = row.querySelector("[name=slot]");
      for (const [id, label] of locations) box.add(new Option(label, id));
      box.onchange = () => {
        slot.value = "";
        slot.disabled = !box.value;
        slot.required = Boolean(box.value);
        box.title = locations.get(box.value) || "\u5F85\u5B9A\u4F4D";
      };
      const remove = row.querySelector("button");
      remove.onclick = async () => {
        if (busy || list.childElementCount <= 1) return;
        if ((box.value || Array.from(row.querySelectorAll("input")).some((input) => input.value)) && !await discard("\u5220\u9664\u8FD9\u7BA1", row.getAttribute("aria-label") + "\u7684\u8F93\u5165\u5C06\u4ECE\u672C\u6279\u6E05\u5355\u4E2D\u79FB\u9664\u3002", remove)) return;
        row.remove();
        renumber();
        changed();
        add.focus();
      };
      list.append(row);
      renumber();
      return row;
    }
    add.onclick = () => {
      const row = appendRow();
      if (row) {
        changed();
        row.querySelector("input").focus();
      }
    };
    appendRow();
    appendRow();
    function read() {
      const entry = options.get(select.value);
      if (select.selectedIndex < 0 || select.value && !entry) throw Error("\u8BF7\u6838\u5BF9\u5173\u8054\u5B9E\u9A8C\uFF0C\u6216\u9009\u62E9\u201C\u4E0D\u5173\u8054\u5B9E\u9A8C\u201D\u3002");
      const shared = Object.fromEntries(Array.from(form.querySelectorAll(".sb-common input"), (input) => [input.name, input.value.trim()]));
      const samples = Array.from(list.children, (row) => {
        const item = Object.fromEntries(Array.from(row.querySelectorAll("input,select"), (input) => [input.name, input.value.trim()]));
        return { ...shared, ...item, box_id: item.box_id || null, slot: item.slot.toUpperCase() || null };
      });
      return entry ? { samples, entry_id: entry.id, entry_revision: entry.revision } : { samples };
    }
    function showPlan(result) {
      const { samples, entry } = result, shared = samples[0];
      const placed = samples.filter((item) => item.box_id).length;
      review.querySelector(".sb-target").textContent = entry ? `\u9010\u7BA1\u5173\u8054\u81F3 ${entryLabel(entry)}` : entryLabel(null);
      review.querySelector(".sb-summary").textContent = [
        `${samples.length} \u7BA1`,
        `\u5DF2\u6307\u5B9A\u4F4D\u7F6E ${placed} \u7BA1`,
        `\u5F85\u5B9A\u4F4D ${samples.length - placed} \u7BA1`,
        shared.origin && "\u6765\u6E90 " + shared.origin,
        shared.batch && "\u6279\u6B21 " + shared.batch,
        shared.collected_on && "\u91C7\u96C6\u65E5\u671F " + shared.collected_on
      ].filter(Boolean).join(" \xB7 ");
      const body = review.querySelector("tbody");
      body.replaceChildren();
      for (const sample of samples) {
        const row = document.createElement("tr");
        const position = sample.box_id ? locations.get(sample.box_id) + " / " + sample.slot : "\u5F85\u5B9A\u4F4D";
        for (const value of [sample.code, sample.name, sample.kind, sample.quantity + " " + sample.unit, position]) {
          row.append(cell("td", value));
        }
        body.append(row);
      }
      form.hidden = preview.hidden = true;
      review.hidden = edit.hidden = save.disabled = false;
      dialog.querySelector(".sb-body").scrollTop = 0;
      notify2("\u8BF7\u9010\u7BA1\u6838\u5BF9\u3002\u786E\u8BA4\u540E\u4E00\u6B21\u5199\u5165\u672C\u673A\u53F0\u8D26\uFF0C\u4EFB\u4E00\u51B2\u7A81\u5C06\u6574\u6279\u53D6\u6D88\u3002");
    }
    async function send(commit) {
      if (busy || loading || saved || commit !== Boolean(pending) || !dialog.open) return;
      let restoreFocus = null;
      try {
        if (!live()) throw Error("\u6837\u672C\u9875\u6216\u6765\u6E90\u5B9E\u9A8C\u5DF2\u53D8\u5316\uFF0C\u8BF7\u53D6\u6D88\u540E\u91CD\u65B0\u6253\u5F00\u3002");
        if (!commit && !form.reportValidity()) return;
        const data = read(), snapshot = JSON.stringify(data);
        if (commit && pending.snapshot !== snapshot) throw Error("\u6E05\u5355\u5DF2\u53D8\u5316\uFF0C\u8BF7\u91CD\u65B0\u9884\u89C8\u3002");
        busy = dialog.inert = true;
        notify2(commit ? "\u6B63\u5728\u767B\u8BB0\u672C\u6279\u6837\u672C\u2026" : "\u6B63\u5728\u6838\u5BF9\u7F16\u53F7\u3001\u76D2\u4F4D\u4E0E\u5B9E\u9A8C\u7248\u672C\u2026");
        if (commit) {
          saved = await request("/api/samples/create-batch", { ...data, key: pending.key });
          dialog.close();
          return;
        }
        const result = await request("/api/samples/create-preview", data);
        if (!live() || JSON.stringify(read()) !== snapshot || result.entry?.id !== data.entry_id || result.entry?.revision !== data.entry_revision || result.samples.length !== data.samples.length || !result.key) {
          throw Error("\u9884\u89C8\u4E0E\u5F53\u524D\u9009\u62E9\u4E0D\u7B26\uFF0C\u8BF7\u6838\u5BF9\u540E\u91CD\u65B0\u9884\u89C8\u3002");
        }
        pending = { snapshot, key: result.key };
        showPlan(result);
      } catch (error) {
        editing();
        restoreFocus = preview;
        notify2(error.message, true);
      } finally {
        busy = dialog.inert = false;
        if (dialog.open) (pending ? review : restoreFocus)?.focus({ preventScroll: true });
      }
    }
    edit.onclick = () => {
      editing();
      preview.focus();
    };
    preview.onclick = () => send(false);
    save.onclick = () => send(true);
    async function close() {
      if (busy || saved) return;
      if (!dirty || await discard("\u653E\u5F03\u672C\u6279\u8F93\u5165", "\u53D6\u6D88\u5EFA\u6863\u5C06\u6E05\u7A7A\u672C\u6B21\u586B\u5199\u7684\u6240\u6709\u6837\u672C\uFF0C\u53F0\u8D26\u4FDD\u6301\u4E0D\u53D8\u3002", cancel)) dialog.close();
    }
    cancel.onclick = close;
    dialog.oncancel = (event) => {
      event.preventDefault();
      void close();
    };
    const guardUnload = (event) => {
      if (dialog.open && dirty && !saved) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", guardUnload);
    return new Promise((resolve) => {
      dialog.onclose = () => {
        window.removeEventListener("beforeunload", guardUnload);
        dialog.remove();
        resolve(saved);
      };
      document.body.append(dialog);
      dialog.showModal();
      list.querySelector("input").focus();
      void loadEntries(true);
    });
  }

  // engine/web/samples.mjs
  var validId = (value) => typeof value === "string" && /^[a-f0-9]{32}$/.test(value);
  function requireLinkedNote(sample, entryId) {
    const note = sample.linked_notes?.find((item) => item.id === entryId);
    if (!validId(entryId) || !note || note.deleted) throw new Error("\u8FD9\u4E2A\u5B9E\u9A8C\u5DF2\u79FB\u5165\u56DE\u6536\u7AD9\u6216\u5173\u8054\u5DF2\u89E3\u9664\uFF0C\u8BF7\u5237\u65B0\u540E\u6838\u5BF9\u3002");
  }
  function checkedSample(sample, id, entryId) {
    if (!validId(id) || sample?.id !== id) throw new Error("\u6837\u672C\u4E0E\u6240\u9009\u8BB0\u5F55\u4E0D\u7B26\uFF0C\u5DF2\u505C\u6B62\u6253\u5F00\u3002");
    if (entryId !== void 0) requireLinkedNote(sample, entryId);
    return sample;
  }
  function storageLocation(sample) {
    if (!sample.box_id && !sample.slot) return sample.status === "archived" ? "\u5DF2\u5F52\u6863\uFF0C\u672A\u5360\u7528\u76D2\u4F4D" : "\u672A\u6307\u5B9A\u51BB\u5B58\u76D2\u4F4D";
    const { box, slot } = sample;
    if (!box || box.id !== sample.box_id || !slot || !/^[A-P](?:[1-9]|1\d|2[0-4])$/.test(slot) || slot.charCodeAt(0) - 65 >= box.rows || Number(slot.slice(1)) > box.columns) return "\u76D2\u4F4D\u8D44\u6599\u4E0D\u4E00\u81F4\uFF0C\u8BF7\u5237\u65B0\u6837\u672C\u540E\u6838\u5BF9\u3002";
    return [box.freezer, box.rack, box.name, slot].join(" / ");
  }
  function createSampleTrace(read, notebook) {
    let pending = null, serial = 0;
    async function verify(target) {
      const { sampleId, entryId } = target;
      if (!validId(sampleId) || !validId(entryId)) throw new Error("\u6837\u672C\u6216\u5B9E\u9A8C\u94FE\u63A5\u65E0\u6548\u3002");
      let sample;
      try {
        sample = await read("/api/samples/detail", { id: sampleId });
      } catch (error) {
        if (error.status === 403 || error.status === 404) throw new Error("\u6837\u672C\u4E0D\u5B58\u5728\u6216\u5DF2\u65E0\u6743\u8BBF\u95EE\uFF0C\u8BF7\u91CD\u65B0\u9009\u62E9\u3002");
        throw error;
      }
      return checkedSample(sample, sampleId, entryId);
    }
    async function follow(target, destination) {
      const ticket = ++serial;
      const current = () => ticket === serial && target.current();
      if (!current()) return false;
      try {
        await verify(target);
      } catch (error) {
        if (!current()) return false;
        throw error;
      }
      if (!current()) return false;
      if (destination === "note") {
        target.beforeOpen?.();
        return await notebook.openEntry(target.entryId) !== false;
      }
      pending = target;
      try {
        await notebook.openPage("samples", target.sampleId);
        return pending !== target && ticket === serial;
      } finally {
        if (pending === target) pending = null;
      }
    }
    function consume(id) {
      if (!pending || pending.sampleId !== id) return null;
      const target = pending;
      pending = null;
      return target;
    }
    return { follow, consume };
  }
  var element4 = (id) => document.getElementById(id);
  var roleNames = { owner: "\u672C\u673A\u7528\u6237", editor: "\u7F16\u8F91\u8005", reviewer: "\u8BC4\u9605\u8005\uFF08\u6837\u672C\u53EA\u8BFB\uFF09", viewer: "\u53EA\u8BFB\u6210\u5458" };
  var actionNames = { create: "\u767B\u8BB0", edit: "\u8D44\u6599\u4FEE\u8BA2", consume: "\u9886\u7528", add: "\u8865\u5165", correct: "\u76D8\u70B9\u6821\u6B63", move: "\u79FB\u5E93", aliquot: "\u5206\u88C5\u8F6C\u51FA", retire: "\u8017\u5C3D\u5F52\u6863", restore: "\u6062\u590D" };
  function node2(tag3, text2, className) {
    const result = document.createElement(tag3);
    if (text2 !== void 0) result.textContent = text2;
    if (className) result.className = className;
    return result;
  }
  function option(value, label) {
    const result = node2("option", label);
    result.value = value;
    return result;
  }
  function button(label, action) {
    const result = node2("button", label, "button secondary");
    result.type = "button";
    result.onclick = action;
    return result;
  }
  function metadataFields(prefix) {
    return `<label>\u6837\u672C\u540D\u79F0<input id="${prefix}-name" maxlength="120" required></label><label>\u7C7B\u522B<select id="${prefix}-kind"></select></label><label>\u6765\u6E90\uFF08\u52FF\u586B\u5199\u8EAB\u4EFD\u4FE1\u606F\uFF09<input id="${prefix}-origin" maxlength="200"></label><label>\u6279\u6B21<input id="${prefix}-batch" maxlength="100"></label><label>\u91C7\u96C6\u65E5\u671F<input id="${prefix}-collected_on" type="date"></label><label>\u5907\u6CE8<textarea id="${prefix}-notes" rows="3" maxlength="4000"></textarea></label>`;
  }
  function locationFields(prefix) {
    return `<label>\u51BB\u5B58\u76D2<select id="${prefix}-box"></select></label><label>\u5B54\u4F4D\uFF08\u5982 A1\uFF0C\u65E0\u76D2\u65F6\u7559\u7A7A\uFF09<input id="${prefix}-slot" maxlength="3" pattern="[A-P]([1-9]|1[0-9]|2[0-4])" placeholder="A1"></label>`;
  }
  function mountSamples() {
    const page = node2("section");
    page.id = "samples-page";
    page.className = "workspace-page";
    page.hidden = true;
    page.tabIndex = -1;
    page.setAttribute("aria-labelledby", "samples-title");
    page.innerHTML = `<div class="dialog-header"><div><h1 id="samples-title">\u6837\u672C\u4E0E\u51BB\u5B58</h1><p>\u4ECE\u6837\u672C\u7F16\u53F7\u5230\u5206\u88C5\u4E0E\u9886\u7528\uFF0C\u6BCF\u6B21\u53D8\u5316\u6709\u636E\u53EF\u67E5\u3002</p></div><a href="#notebook" class="button secondary">\u8FD4\u56DE\u6211\u7684\u5B9E\u9A8C</a></div>
    <p class="cloud-warning">\u6B64\u53F0\u8D26\u4EC5\u5728\u672C\u673A\u8BB0\u5F55\u6837\u672C\u4E0E\u51BB\u5B58\u4F4D\u7F6E\u3002\u4E0D\u4F1A\u8FDE\u63A5\u8BBE\u5907\u6216\u5171\u4EAB\u79C1\u4EBA\u7B14\u8BB0\u3002</p>
    <p id="samples-status" class="cloud-status" role="status" aria-live="polite"></p><label>\u6837\u672C\u7A7A\u95F4<select id="sample-workspace"><option value="private">\u6211\u7684\u79C1\u6709\u6837\u672C</option></select></label><p id="sample-scope-label"></p><p id="sample-context" hidden></p>
    <div class="cloud-actions"><button id="sample-refresh" type="button" class="button secondary" data-optic="sync">\u5237\u65B0\u6837\u672C</button><button id="sample-new" type="button" class="button primary" data-optic="create">\u767B\u8BB0\u6837\u672C</button><button id="sample-box-new" type="button" class="button secondary" data-optic="create">\u65B0\u589E\u51BB\u5B58\u76D2</button></div>
    <form id="sample-box-form" hidden><h2>\u65B0\u589E\u51BB\u5B58\u76D2</h2><p>\u8DEF\u5F84\u4E3A\u201C\u51B0\u7BB1/\u5E93\u4F4D \u2192 \u67B6/\u5C42 \u2192 \u76D2\u201D\uFF0C\u521B\u5EFA\u540E\u8DEF\u5F84\u4E0E\u5C3A\u5BF8\u56FA\u5B9A\uFF0C\u907F\u514D\u65E7\u5B54\u4F4D\u88AB\u91CD\u65B0\u89E3\u91CA\u3002</p><div class="sample-fields"><label>\u51B0\u7BB1 / \u5E93\u4F4D<input id="sample-box-freezer" maxlength="100" required></label><label>\u67B6 / \u5C42<input id="sample-box-rack" maxlength="60" required></label><label>\u76D2\u540D\u79F0<input id="sample-box-name" maxlength="100" required></label><label>\u58F0\u660E\u4FDD\u5B58\u6761\u4EF6\uFF08\u975E\u5B9E\u6D4B\uFF09<input id="sample-box-condition" maxlength="60" placeholder="\u5982 -80 \xB0C"></label><label>\u884C\u6570\uFF08A\u2013P\uFF09<input id="sample-box-rows" type="number" min="1" max="16" value="9" required></label><label>\u5217\u6570\uFF081\u201324\uFF09<input id="sample-box-columns" type="number" min="1" max="24" value="9" required></label></div><label id="sample-box-consent-label" class="cloud-consent"><input id="sample-box-consent" type="checkbox"> \u6211\u6709\u6743\u5C06\u8FD9\u4E2A\u4F4D\u7F6E\u767B\u8BB0\u5230\u5F53\u524D\u56E2\u961F\uFF0C\u6240\u6709\u56E2\u961F\u6210\u5458\u53EF\u89C1\u3002</label><div class="cloud-actions"><button class="button primary">\u4FDD\u5B58\u51BB\u5B58\u76D2</button><button id="sample-box-cancel" type="button" class="button secondary">\u53D6\u6D88</button></div></form>
    <form id="sample-create-form" hidden><h2>\u767B\u8BB0\u65B0\u6837\u672C</h2><div class="sample-fields"><label>\u7F16\u53F7\uFF08\u7A7A\u95F4\u5185\u552F\u4E00\uFF0C\u4FDD\u5B58\u540E\u56FA\u5B9A\uFF09<input id="sample-create-code" maxlength="60" required></label>${metadataFields("sample-create")}<label>\u6570\u91CF\u5355\u4F4D\uFF08\u4FDD\u5B58\u540E\u56FA\u5B9A\uFF09<select id="sample-create-unit"></select></label><label>\u521D\u59CB\u4F59\u91CF\uFF08\u6700\u591A 6 \u4F4D\u5C0F\u6570\uFF09<input id="sample-create-quantity" type="text" inputmode="decimal" maxlength="16" value="0" required></label>${locationFields("sample-create")}</div><label id="sample-create-consent-label" class="cloud-consent"><input id="sample-create-consent" type="checkbox"> \u6211\u6709\u6743\u5C06\u4EE5\u4E0A\u6837\u672C\u8D44\u6599\u767B\u8BB0\u5230\u5F53\u524D\u56E2\u961F\uFF0C\u6240\u6709\u56E2\u961F\u6210\u5458\u53EF\u89C1\u3002</label><div class="cloud-actions"><button class="button primary">\u4FDD\u5B58\u6837\u672C</button><button id="sample-create-cancel" type="button" class="button secondary">\u53D6\u6D88</button></div></form>
    <section class="freezer-workspace" aria-labelledby="sample-map-heading"><div class="freezer-heading"><h2 id="sample-map-heading">\u51BB\u5B58\u76D2\u4F4D\u56FE</h2><label>\u51BB\u5B58\u76D2<select id="sample-map-box"><option value="">\u8BF7\u9009\u62E9\u76D2</option></select></label></div><p id="sample-map-description" class="cloud-status" role="status"></p><div class="sample-map-scroll" tabindex="0" aria-label="\u51BB\u5B58\u76D2\u4F4D\u56FE\uFF0C\u53EF\u6A2A\u5411\u6EDA\u52A8" hidden><div id="sample-map" class="sample-map"></div></div></section>
    <form id="sample-filter-form" class="sample-filters"><label>\u641C\u7D22\u7F16\u53F7 / \u540D\u79F0 / \u6279\u6B21 / \u5907\u6CE8<input id="sample-query" maxlength="200" type="search"></label><label>\u72B6\u6001<select id="sample-status-filter"><option value="active">\u4F7F\u7528\u4E2D</option><option value="archived">\u5DF2\u5F52\u6863</option><option value="all">\u5168\u90E8</option></select></label><button class="button secondary">\u7B5B\u9009</button></form><p id="sample-count"></p><div id="sample-list" class="template-catalog"></div>
    <section id="sample-detail" hidden><div class="dialog-header"><h2 id="sample-detail-title"></h2><div class="cloud-actions"><button id="sample-detail-refresh" type="button" class="button secondary" data-optic="sync">\u5237\u65B0\u6B64\u6837\u672C</button><button id="sample-export" type="button" class="button secondary" data-optic="export">\u5BFC\u51FA\u6B64\u6837\u672C JSON</button></div></div><div class="cloud-actions" id="sample-detail-trace"></div><p id="sample-detail-summary"></p><dl id="sample-metadata" class="analysis-snapshot-meta"></dl><div id="sample-lineage"></div>
    <form id="sample-action-form"><h3>\u8BB0\u5F55\u4E00\u6B21\u53D8\u5316</h3><label>\u64CD\u4F5C<select id="sample-action"><option value="consume">\u9886\u7528 / \u6D88\u8017</option><option value="add">\u8865\u5165\u540C\u4E00\u6837\u672C</option><option value="correct">\u76D8\u70B9\u6821\u6B63\u4E3A\u6307\u5B9A\u4F59\u91CF</option><option value="move">\u79FB\u52A8 / \u79FB\u51FA\u51BB\u5B58\u76D2</option><option value="edit">\u4FEE\u8BA2\u540D\u79F0\u7B49\u8D44\u6599</option><option value="retire">\u8017\u5C3D\u540E\u5F52\u6863\uFF08\u91CA\u653E\u5B54\u4F4D\uFF09</option><option value="restore">\u6062\u590D\u5DF2\u5F52\u6863\u6837\u672C</option></select></label><label id="sample-action-quantity-label">\u672C\u6B21\u6570\u91CF<input id="sample-action-quantity" type="text" inputmode="decimal" maxlength="16"></label><div id="sample-action-location" class="sample-fields">${locationFields("sample-action")}</div><div id="sample-action-metadata" class="sample-fields">${metadataFields("sample-edit")}</div><label>\u539F\u56E0 / \u7528\u9014\uFF08\u5FC5\u586B\uFF09<textarea id="sample-action-reason" rows="3" maxlength="2000" required></textarea></label><button class="button primary">\u4FDD\u5B58\u6D41\u6C34</button></form>
    <details id="sample-aliquot-section"><summary>\u5206\u88C5\u4E3A\u65B0\u6837\u672C</summary><form id="sample-aliquot-form"><p>\u4ECE\u5F53\u524D\u4F59\u91CF\u6263\u9664\uFF0C\u518D\u5EFA\u7ACB\u540C\u5355\u4F4D\u7684\u5B50\u6837\u672C\u3002\u5931\u8D25\u65F6\u4E24\u8005\u4E00\u8D77\u56DE\u6EDA\uFF1B\u4E0D\u81EA\u52A8\u6362\u7B97\u5355\u4F4D\u3002\u6BCD\u7BA1\u5373\u4F7F\u4F59\u91CF\u4E3A\u96F6\u4E5F\u4E0D\u4F1A\u81EA\u52A8\u91CA\u653E\u5B54\u4F4D\u3002</p><div class="sample-fields"><label>\u5B50\u6837\u672C\u7F16\u53F7<input id="sample-aliquot-code" maxlength="60" required></label><label>\u5B50\u6837\u672C\u540D\u79F0<input id="sample-aliquot-name" maxlength="120" required></label><label>\u8F6C\u5165\u5B50\u6837\u672C\u7684\u6570\u91CF<input id="sample-aliquot-quantity" type="text" inputmode="decimal" maxlength="16" required></label>${locationFields("sample-aliquot")}</div><label>\u5206\u88C5\u539F\u56E0<textarea id="sample-aliquot-reason" maxlength="2000" rows="2" required></textarea></label><button class="button primary">\u786E\u8BA4\u5206\u88C5</button></form></details>
    <section id="sample-linked-experiments"><h3>\u5173\u8054\u5B9E\u9A8C</h3><p>\u53EA\u5173\u8054\u81EA\u5DF1\u6709\u6743\u6253\u5F00\u7684\u79C1\u4EBA\u5B9E\u9A8C\uFF0C\u4E0D\u5411\u56E2\u961F\u516C\u5F00\u5B9E\u9A8C\u6807\u9898\u3001\u7F16\u53F7\u3001\u539F\u6587\u6216\u9644\u4EF6\u3002\u5173\u8054\u4E0D\u4FEE\u6539\u5B9E\u9A8C\u5B8C\u6210\u9501\u5B9A\u6216\u6837\u672C\u4F59\u91CF\u3002</p><div id="sample-note-links"></div><form id="sample-link-form"><label>\u641C\u7D22\u81EA\u5DF1\u7684\u5DF2\u4FDD\u5B58\u5B9E\u9A8C<input id="sample-note-query" maxlength="200" type="search"></label><button id="sample-find-notes" type="button" class="button secondary" data-optic="find">\u641C\u7D22\u5B9E\u9A8C</button><label>\u9009\u62E9\u5B9E\u9A8C\uFF08\u6700\u591A\u524D 40 \u6761\uFF09<select id="sample-note-select" required></select></label><button class="button secondary">\u5173\u8054\u5230\u6B64\u6837\u672C</button></form></section>
    <h3>\u4E0D\u53EF\u8986\u76D6\u7684\u64CD\u4F5C\u6D41\u6C34</h3><div id="sample-events"></div></section>`;
    document.querySelector("main").append(page);
    const navigation = button("\u6837\u672C\u4E0E\u51BB\u5B58", () => window.ColorLensNotebook.openPage("samples").catch((error) => toast(error.message, true)));
    navigation.className = "nav-button";
    navigation.id = "nav-samples";
    navigation.dataset.view = "samples";
    element4("nav-archive").before(navigation);
    const mobile = button("\u6837\u672C\u4E0E\u51BB\u5B58", navigation.onclick);
    mobile.dataset.view = "samples";
    document.querySelector(".mobile-nav").append(mobile);
    let workspace = "private", settings2 = null, listing = null, current = null, context = null, dirty = false, noteSerial = 0, viewSerial = 0;
    let mapSerial = 0, findSerial = 0, origin = null, parked2 = false, sourceSerial = 0;
    const notebook = window.ColorLensNotebook;
    const trace = createSampleTrace(request, notebook);
    const openFromPlate = (target) => trace.follow(target, "samples");
    function openFromNote({ entryId, sampleId }) {
      const token2 = viewSerial, serial = noteSerial;
      const stillHere = () => {
        const note = notebook.getEntry();
        return token2 === viewSerial && serial === noteSerial && document.documentElement.dataset.workspaceView === "notebook" && note?.id === entryId && !note.deleted;
      };
      const previous = origin?.entryId === entryId && origin.sampleId === sampleId && origin.canReturn?.() ? origin : null;
      return trace.follow({ ...previous, entryId, sampleId, current: stillHere }, "samples");
    }
    const showError = (error) => {
      status(error.message);
      toast(error.message, true);
    };
    const bar = node2("div", void 0, "sample-trace-bar");
    bar.hidden = true;
    function returnButton(target) {
      return button(`\u8FD4\u56DE\u6392\u677F \xB7 \u68C0\u6D4B\u5B54 ${target.well}`, async () => {
        if (page.inert || target !== origin) return;
        if (!target.canReturn()) {
          status("\u539F\u677F\u6B21\u5DF2\u66F4\u6539\uFF0C\u8BF7\u4ECE\u6392\u677F\u590D\u6838\u91CD\u65B0\u9009\u62E9\u3002");
          return;
        }
        ++sourceSerial;
        parked2 = dirty;
        try {
          await target.back();
        } catch (error) {
          showError(error);
        } finally {
          if (!page.hidden) parked2 = false;
        }
      });
    }
    function setOrigin(target) {
      origin = target;
      element4("samples-status").before(bar);
      bar.replaceChildren();
      bar.hidden = !target?.back;
      if (target?.back) bar.append(returnButton(target), node2("span", "\u8FD4\u56DE\u65F6\u4FDD\u7559\u539F\u6392\u677F\u7684\u8F93\u5165\u548C\u7B5B\u9009\u3002"));
    }
    async function openSource(value, note) {
      const token2 = viewSerial, ticket = ++sourceSerial;
      const valid2 = () => isCurrent(token2) && current === value && ticket === sourceSerial && !page.inert;
      if (!valid2()) return;
      try {
        requireLinkedNote(value, note.id);
        await trace.follow({ sampleId: value.id, entryId: note.id, current: valid2, beforeOpen: () => {
          parked2 = dirty;
        } }, "note");
      } catch (error) {
        if (valid2()) showError(error);
      } finally {
        if (!page.hidden && ticket === sourceSerial) parked2 = false;
      }
    }
    function showLinks(value) {
      const links = element4("sample-note-links");
      links.replaceChildren();
      for (const note of value.linked_notes) {
        const paragraph = node2("p");
        const label = note.title || "\u672A\u547D\u540D\u5B9E\u9A8C";
        if (note.deleted || !validId(note.id)) paragraph.append(node2("span", `${label}\uFF08${note.deleted ? "\u5DF2\u79FB\u5165\u56DE\u6536\u7AD9" : "\u5173\u8054\u5DF2\u5931\u6548"}\uFF09`));
        else {
          const action = button(`${origin?.entryId === note.id ? "\u6253\u5F00\u6765\u6E90\u5B9E\u9A8C" : "\u6253\u5F00\u5B9E\u9A8C\u7B14\u8BB0"} \xB7 ${label}`, () => openSource(value, note));
          action.dataset.entryId = note.id;
          paragraph.append(action);
        }
        if (validId(note.id)) paragraph.append(button("\u89E3\u9664\u6211\u7684\u5173\u8054", async (event) => {
          if (current !== value || !await mayReplace(event.currentTarget) || current !== value) return;
          run(async () => {
            const token2 = viewSerial;
            await request("/api/samples/link", { id: value.id, revision: value.revision, entry_id: note.id, active: false });
            if (!isCurrent(token2) || current !== value) return;
            if (origin?.entryId === note.id && !origin.back) setOrigin(null);
            await loadSample(value.id);
            refreshNotePanel();
          });
        }));
        links.append(paragraph);
      }
      if (!value.linked_notes.length) links.append(node2("p", "\u8FD8\u6CA1\u6709\u5173\u8054\u5B9E\u9A8C\u3002\u53EF\u5728\u4E0B\u65B9\u641C\u7D22\u5E76\u9009\u62E9\u81EA\u5DF1\u7684\u5B9E\u9A8C\u3002"));
    }
    function showLocation(value) {
      const target = element4("sample-metadata");
      target.replaceChildren();
      for (const [label, text2] of [["\u51BB\u5B58\u4F4D\u7F6E", storageLocation(value)], ["\u7C7B\u522B", value.kind], ["\u6765\u6E90\u8BF4\u660E", value.origin], ["\u6279\u6B21", value.batch], ["\u91C7\u96C6\u65E5\u671F", value.collected_on], ["\u5907\u6CE8", value.notes]]) {
        target.append(node2("dt", label), node2("dd", text2 || "\u672A\u586B\u5199"));
      }
      const actions2 = element4("sample-detail-trace");
      actions2.replaceChildren();
      if (origin?.back && origin.sampleId === value.id) actions2.append(bar);
      if (value.box && value.box.id === value.box_id && listing.boxes.some((box) => box.id === value.box_id)) {
        actions2.append(button("\u5728\u51BB\u5B58\u76D2\u4E2D\u5B9A\u4F4D", () => run(async () => {
          const token2 = viewSerial;
          if (current !== value) return;
          element4("sample-map-box").value = value.box_id;
          const loaded = await renderMap(void 0, token2);
          if (!isCurrent(token2) || current !== value) return;
          const cell2 = element4("sample-map").querySelector('[aria-current="true"]');
          if (!loaded || cell2?.dataset.slot !== value.slot) {
            status("\u5F53\u524D\u76D2\u4F4D\u4E0E\u8BE6\u60C5\u4E0D\u7B26\uFF0C\u8BF7\u5237\u65B0\u6837\u672C\u3002");
            return;
          }
          cell2.scrollIntoView({ block: "center", inline: "center" });
        })));
      }
    }
    const status = (value) => {
      element4("samples-status").textContent = value;
    };
    const teamInput = () => ({ team_id: workspace === "private" ? null : workspace });
    const canWrite = () => listing && ["owner", "editor"].includes(listing.role);
    const isCurrent = (token2) => token2 === viewSerial && !page.hidden;
    const mayReplace = async (invoker) => !page.inert && (!dirty || await confirmWorkspaceAction(
      page,
      "\u653E\u5F03\u672A\u63D0\u4EA4\u8F93\u5165",
      "\u6837\u672C\u4E0E\u51BB\u5B58\u4E2D\u6709\u5C1A\u672A\u63D0\u4EA4\u7684\u8F93\u5165\u3002\u786E\u8BA4\u540E\u5C06\u653E\u5F03\u8FD9\u4E9B\u8F93\u5165\u3002",
      invoker
    )) && !page.inert;
    const run = workspaceAction(page, showError);
    const bulk = button("\u6279\u91CF\u79FB\u4F4D", batchDialog);
    bulk.id = "sample-batch";
    bulk.hidden = true;
    element4("sample-box-new").after(bulk);
    const bulkCreate = button("\u6279\u91CF\u5EFA\u6863", batchCreateDialog);
    bulkCreate.id = "sample-batch-new";
    bulkCreate.hidden = true;
    element4("sample-box-new").after(bulkCreate);
    let moving = false, creating = false;
    async function batchCreateDialog(event) {
      if (moving || creating || page.inert || page.hidden || workspace !== "private" || !canWrite() || !listing || !settings2) return;
      if (!await mayReplace(event.currentTarget) || page.hidden || page.inert) return;
      if (dirty) resetDetails();
      const token2 = viewSerial, selected = listing;
      const source = context && context.revision && notebook.getEntry()?.id === context.id ? context : void 0;
      creating = true;
      let saved;
      try {
        saved = await openSampleBatch({
          settings: settings2,
          boxes: selected.boxes,
          source,
          isCurrent: () => isCurrent(token2) && selected === listing,
          confirm: (title, description, invoker) => confirmWorkspaceAction(page, title, description, invoker)
        });
      } catch (error) {
        showError(error);
      } finally {
        creating = false;
      }
      if (!saved || !isCurrent(token2) || selected !== listing) return;
      dirty = false;
      await run(async () => {
        if (!await refreshList(void 0, token2)) return;
        refreshNotePanel();
        status(`\u5DF2\u767B\u8BB0 ${saved.samples.length} \u7BA1 \xB7 \u6279\u6B21 ${saved.batch}` + (saved.entry ? " \xB7 \u5DF2\u5173\u8054\u5B9E\u9A8C\u201C" + saved.entry.title + "\u201D\u3002" : "\u3002"));
      });
    }
    function batchDialog() {
      if (moving || page.inert || page.hidden || workspace !== "private" || !canWrite()) return;
      if (dirty) {
        showError(Error("\u8BF7\u5148\u4FDD\u5B58\u5F53\u524D\u6837\u672C\u7684\u4FEE\u6539\uFF0C\u518D\u5B89\u6392\u6279\u91CF\u79FB\u4F4D\u3002"));
        return;
      }
      const samples = listing.samples.filter((row) => row.status === "active");
      if (!listing.boxes.length || !samples.length) {
        showError(Error("\u8BF7\u5148\u767B\u8BB0\u51BB\u5B58\u76D2\uFF0C\u5E76\u67E5\u627E\u4F7F\u7528\u4E2D\u7684\u6837\u672C\u3002"));
        return;
      }
      const token2 = viewSerial, selectedListing = listing;
      const dlg = node2("dialog", void 0, "batch-move");
      dlg.setAttribute("aria-labelledby", "batch-heading");
      dlg.innerHTML = `<h2 id="batch-heading">\u6279\u91CF\u79FB\u4F4D</h2>
      <p>\u9009\u62E9\u540C\u4E00\u6279\u79FB\u52A8\u7684\u6837\u672C\u548C\u76EE\u6807\u76D2\u4F4D\u3002\u652F\u6301\u4E92\u6362\u4F4D\u7F6E\uFF0C\u51B2\u7A81\u65F6\u6574\u6279\u4FDD\u7559\u539F\u4F4D\u3002</p>
      <label>\u79FB\u4F4D\u539F\u56E0<input id="batch-reason" maxlength="800" placeholder="\u586B\u5199\u672C\u6279\u7684\u79FB\u4F4D\u539F\u56E0"></label>
      <div class="move-list"></div><div class="move-plan" role="status"></div>
      <footer><button class="button secondary" id="batch-cancel">\u53D6\u6D88</button>
      <button class="button secondary" id="batch-preview">\u9884\u89C8\u79FB\u4F4D</button>
      <button class="button primary" id="batch-save" disabled>\u786E\u8BA4\u79FB\u4F4D</button></footer>`;
      const get = (s) => dlg.querySelector(s), list = get(".move-list"), plan = get(".move-plan");
      const save = get("#batch-save"), preview = get("#batch-preview"), cancel = get("#batch-cancel");
      let key = "", busy = false;
      const label = (box) => box ? [box.freezer, box.rack, box.name].join(" / ") : "\u5F85\u5B9A\u4F4D";
      const boxes = new Map(listing.boxes.map((box) => [box.id, box]));
      const where = (id, slot) => [label(boxes.get(id)), slot].filter(Boolean).join(" / ");
      const fields2 = samples.map((s) => {
        const row = node2("div", void 0, "move-item"), check2 = node2("input"), dest = node2("select"), slot = node2("input");
        check2.type = "checkbox";
        check2.value = s.id;
        const title = node2("label");
        title.append(check2, node2("strong", s.code + " \xB7 " + s.name), node2("small", where(s.box_id, s.slot)));
        dest.append(option("", "\u9009\u62E9\u76EE\u6807\u76D2"));
        for (const [id, box] of boxes) dest.append(option(id, label(box)));
        dest.value = s.box_id || "";
        dest.setAttribute("aria-label", s.code + " \u76EE\u6807\u76D2");
        slot.setAttribute("aria-label", s.code + " \u76EE\u6807\u5B54");
        slot.placeholder = "\u5982 A1";
        slot.maxLength = 3;
        slot.disabled = dest.disabled = true;
        check2.onchange = () => {
          slot.disabled = dest.disabled = !check2.checked;
        };
        row.append(title, dest, slot);
        list.append(row);
        return { s, check: check2, dest, slot };
      });
      function clear() {
        key = "";
        save.disabled = true;
        plan.replaceChildren();
        plan.removeAttribute("data-error");
      }
      dlg.oninput = dlg.onchange = clear;
      async function send(commit) {
        if (busy || commit && !key) return;
        if (!isCurrent(token2) || selectedListing !== listing) {
          plan.textContent = "\u6837\u672C\u9875\u5DF2\u66F4\u65B0\uFF0C\u8BF7\u91CD\u65B0\u6253\u5F00\u3002";
          return;
        }
        const moves = fields2.filter((f) => f.check.checked).map(({ s, dest, slot }) => ({ id: s.id, revision: s.revision, box_id: dest.value, slot: slot.value.trim().toUpperCase() }));
        const reason = get("#batch-reason").value.trim();
        if (!moves.length || !reason || moves.some((m) => !m.box_id || !m.slot)) {
          plan.textContent = "\u8BF7\u52FE\u9009\u6837\u672C\uFF0C\u586B\u597D\u76EE\u6807\u76D2\u3001\u76EE\u6807\u5B54\u548C\u79FB\u4F4D\u539F\u56E0\u3002";
          return;
        }
        busy = true;
        dlg.inert = true;
        try {
          const data = await request("/api/samples/" + (commit ? "move-batch" : "move-preview"), { moves, reason, key });
          if (!isCurrent(token2) || selectedListing !== listing) return;
          if (commit) {
            dlg.close();
            moving = false;
            await run(async () => {
              const id = current?.id;
              if (!await refreshList(void 0, token2)) return;
              if (id) await loadSample(id, void 0, token2);
              refreshNotePanel();
              status("\u5DF2\u79FB\u52A8 " + data.moves.length + " \u7BA1 \xB7 \u6279\u6B21 " + data.batch + "\u3002");
            });
            return;
          }
          clear();
          plan.append(node2("strong", "\u9010\u9879\u6838\u5BF9 \xB7 " + data.moves.length + " \u7BA1"));
          for (const m of data.moves) {
            const sample = samples.find((s) => s.id === m.id);
            plan.append(node2("p", sample.code + " \xB7 " + where(m.from_box, m.from_slot) + " \u2192 " + where(m.box_id, m.slot)));
          }
          key = data.key;
          save.disabled = false;
          plan.scrollIntoView({ block: "nearest" });
        } catch (e) {
          clear();
          plan.textContent = e.message;
          plan.dataset.error = "true";
        } finally {
          busy = dlg.inert = false;
        }
      }
      cancel.onclick = () => dlg.close();
      preview.onclick = () => send(false);
      save.onclick = () => send(true);
      dlg.oncancel = (event) => {
        if (busy) event.preventDefault();
      };
      dlg.onclose = () => {
        moving = false;
        dlg.remove();
      };
      document.body.append(dlg);
      moving = true;
      dlg.showModal();
    }
    element4("sample-lineage").before(element4("sample-linked-experiments"));
    function readMetadata(prefix) {
      return Object.fromEntries(["name", "kind", "origin", "batch", "collected_on", "notes"].map((key) => [key, element4(prefix + "-" + key).value]));
    }
    function readLocation(prefix) {
      return { box_id: element4(prefix + "-box").value || null, slot: element4(prefix + "-slot").value.trim().toUpperCase() };
    }
    function fillLocations() {
      for (const prefix of ["sample-create", "sample-action", "sample-aliquot"]) {
        const select = element4(prefix + "-box"), value = select.value;
        select.replaceChildren(option("", "\u4E0D\u653E\u5165\u51BB\u5B58\u76D2"));
        for (const box of listing.boxes) select.append(option(box.id, `${box.freezer} / ${box.rack} / ${box.name}`));
        if ([...select.options].some((item) => item.value === value)) select.value = value;
      }
    }
    function markCurrentSample() {
      for (const control of page.querySelectorAll("[data-current-sample]")) {
        if (control.dataset.currentSample === current?.id) control.setAttribute("aria-current", "true");
        else control.removeAttribute("aria-current");
      }
    }
    function resetDetails() {
      current = null;
      dirty = false;
      for (const id of ["sample-detail", "sample-create-form", "sample-box-form"]) element4(id).hidden = true;
      element4("sample-events").replaceChildren();
      element4("sample-note-links").replaceChildren();
      markCurrentSample();
    }
    async function refreshList(signal, token2 = viewSerial) {
      const target = element4("sample-list"), count = element4("sample-count");
      const query2 = element4("sample-query").value.trim(), filter = element4("sample-status-filter").value;
      count.setAttribute("role", "status");
      count.textContent = "\u6B63\u5728\u8BFB\u53D6\u6837\u672C\u2026";
      target.querySelector(":scope > .empty-result")?.remove();
      const finishLoading = startListLoad(target);
      try {
        const result = await request("/api/samples/list", { ...teamInput(), q: query2, status: filter }, { signal });
        signal?.throwIfAborted();
        if (!isCurrent(token2)) return false;
        listing = result;
      } catch (error) {
        if (isCurrent(token2) && !signal?.aborted) count.textContent = "\u6837\u672C\u5217\u8868\u672A\u80FD\u8F7D\u5165\u3002";
        throw error;
      } finally {
        finishLoading();
      }
      bulk.hidden = bulkCreate.hidden = workspace !== "private" || !canWrite();
      element4("sample-scope-label").textContent = listing.workspace + " \xB7 " + roleNames[listing.role] + (workspace === "private" ? " \xB7 \u53EA\u6709\u81EA\u5DF1\u53EF\u89C1" : " \xB7 \u6B64\u7A7A\u95F4\u7684\u6837\u672C/\u76D2\u4F4D\u5BF9\u6574\u4E2A\u56E2\u961F\u53EF\u89C1");
      element4("sample-new").hidden = element4("sample-box-new").hidden = !canWrite();
      target.replaceChildren();
      for (const sample of listing.samples) {
        const article = node2("article", void 0, "template-card");
        article.dataset.sampleId = sample.id;
        const open2 = button("\u67E5\u770B / \u8BB0\u5F55\u53D8\u5316", async (event) => {
          if (await mayReplace(event.currentTarget)) run(() => loadSample(sample.id), element4("sample-detail-title"));
        });
        open2.dataset.currentSample = sample.id;
        article.append(node2("h3", sample.code + " \xB7 " + sample.name), node2("p", `${sample.kind} \xB7 ${sample.quantity} ${sample.unit} \xB7 ${sample.status === "active" ? "\u4F7F\u7528\u4E2D" : "\u5DF2\u5F52\u6863"}${sample.box_id ? " \xB7 " + sample.slot : " \xB7 \u672A\u6307\u5B9A\u76D2\u4F4D"}`), open2);
        target.append(article);
      }
      count.textContent = "\u5F53\u524D\u7B5B\u9009 " + listing.samples.length + " \u4E2A\u6837\u672C\uFF1B\u4E0D\u540C\u5355\u4F4D\u4E0D\u76F8\u52A0\u3002";
      if (!listing.samples.length) {
        const empty = node2("div", void 0, "empty-result");
        const filtered = Boolean(query2) || filter !== "all";
        empty.append(node2("p", filtered ? "\u6CA1\u6709\u7B26\u5408\u6761\u4EF6\u7684\u6837\u672C\u3002" : "\u6B64\u7A7A\u95F4\u8FD8\u6CA1\u6709\u6837\u672C\u3002"));
        if (filtered) empty.append(button("\u67E5\u770B\u5168\u90E8\u6837\u672C", () => run(async () => {
          element4("sample-query").value = "";
          element4("sample-status-filter").value = "all";
          await refreshList();
        }, element4("sample-query"))));
        target.append(empty);
      }
      markCurrentSample();
      fillLocations();
      const select = element4("sample-map-box"), selected = select.value;
      select.replaceChildren(option("", "\u8BF7\u9009\u62E9\u76D2"));
      for (const box of listing.boxes) select.append(option(box.id, `${box.freezer} / ${box.rack} / ${box.name} \xB7 ${box.rows}\xD7${box.columns}`));
      if (listing.boxes.some((box) => box.id === selected)) select.value = selected;
      else if (listing.boxes.length === 1) select.value = listing.boxes[0].id;
      await renderMap(signal, token2);
      return isCurrent(token2);
    }
    async function renderMap(signal, token2 = viewSerial) {
      const ticket = ++mapSerial, target = element4("sample-map"), description = element4("sample-map-description");
      const id = element4("sample-map-box").value;
      target.parentElement.hidden = true;
      target.replaceChildren();
      target.removeAttribute("aria-busy");
      if (!isCurrent(token2)) return false;
      if (!id) {
        description.textContent = listing.boxes.length ? "\u9009\u62E9\u51BB\u5B58\u76D2\u67E5\u770B\u5B54\u4F4D\u3002" : canWrite() ? "\u65B0\u589E\u51BB\u5B58\u76D2\u540E\uFF0C\u53EF\u5728\u4F4D\u56FE\u4E2D\u76F4\u63A5\u9009\u62E9\u7A7A\u4F4D\u767B\u8BB0\u6837\u672C\u3002" : "\u6B64\u7A7A\u95F4\u6682\u65E0\u51BB\u5B58\u76D2\u3002";
        return;
      }
      description.textContent = "\u6B63\u5728\u8BFB\u53D6\u51BB\u5B58\u76D2\u4F4D\u2026";
      target.setAttribute("aria-busy", "true");
      let data;
      try {
        data = await request("/api/samples/box", { id }, { signal });
        signal?.throwIfAborted();
      } catch (error) {
        if (ticket === mapSerial && isCurrent(token2) && !signal?.aborted) description.textContent = "\u8BFB\u53D6\u76D2\u4F4D\u5931\u8D25\u3002" + error.message;
        return;
      } finally {
        if (ticket === mapSerial) target.removeAttribute("aria-busy");
      }
      if (ticket !== mapSerial || !isCurrent(token2) || element4("sample-map-box").value !== id) return false;
      if (data?.box?.id !== id || !Array.isArray(data.occupants) || data.occupants.some((item) => item.box_id !== id)) {
        description.textContent = "\u51BB\u5B58\u76D2\u4E0E\u6240\u9009\u8BB0\u5F55\u4E0D\u7B26\uFF0C\u8BF7\u91CD\u65B0\u9009\u62E9\u3002";
        return false;
      }
      const { box, occupants } = data, bySlot = new Map(occupants.map((sample) => [sample.slot, sample]));
      const free = box.rows * box.columns - occupants.length, writable = canWrite(), cells = [];
      target.style.gridTemplateColumns = `repeat(${box.columns},minmax(76px,1fr))`;
      description.textContent = `${occupants.length} \u4E2A\u5DF2\u5360\u7528\uFF0C${free} \u4E2A\u7A7A\u4F4D\u3002\u767B\u8BB0\u7684\u4FDD\u5B58\u6761\u4EF6\u4E3A${box.storage_condition || "\u672A\u586B\u5199"}\u3002` + (free && writable ? "\u9009\u62E9\u7A7A\u4F4D\u53EF\u76F4\u63A5\u767B\u8BB0\u3002" : "");
      for (let row = 0; row < box.rows; row++) {
        for (let column2 = 1; column2 <= box.columns; column2++) {
          const slot = String.fromCharCode(65 + row) + column2, sample = bySlot.get(slot);
          const cell2 = button("", async (event) => {
            if (!await mayReplace(event.currentTarget)) return;
            if (sample) run(() => loadSample(sample.id), element4("sample-detail-title"));
            else beginCreate(box.id, slot);
          });
          cell2.className = "sample-cell" + (sample ? " occupied" : "");
          cell2.dataset.slot = slot;
          if (sample) cell2.dataset.currentSample = sample.id;
          cell2.disabled = !sample && !writable;
          cell2.setAttribute("aria-label", slot + "\uFF0C" + (sample ? sample.code + "\uFF0C" + sample.quantity + " " + sample.unit : writable ? "\u7A7A\u4F4D\uFF0C\u767B\u8BB0\u6837\u672C" : "\u7A7A\u4F4D"));
          cell2.append(node2("strong", slot), node2("span", sample?.code ?? "\u7A7A\u4F4D"));
          if (sample) cell2.append(node2("small", sample.quantity + " " + sample.unit));
          cells.push(cell2);
        }
      }
      target.replaceChildren(...cells);
      target.parentElement.hidden = false;
      markCurrentSample();
      return true;
    }
    element4("sample-map").addEventListener("keydown", (event) => {
      const start = event.target.closest("button[data-slot]");
      const direction = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] }[event.key];
      if (!start || !direction || event.altKey || event.ctrlKey || event.metaKey) return;
      event.preventDefault();
      const box = listing?.boxes.find((item) => item.id === element4("sample-map-box").value);
      if (!box) return;
      const [rowStep, columnStep] = direction;
      let row = start.dataset.slot.charCodeAt(0) - 65 + rowStep;
      let column2 = Number(start.dataset.slot.slice(1)) + columnStep;
      while (row >= 0 && row < box.rows && column2 >= 1 && column2 <= box.columns) {
        const next = element4("sample-map").querySelector(`[data-slot="${String.fromCharCode(65 + row)}${column2}"]:enabled`);
        if (next) {
          next.focus();
          return;
        }
        row += rowStep;
        column2 += columnStep;
      }
    });
    async function open(id, signal) {
      const token2 = ++viewSerial;
      const source = trace.consume(id) ?? (!signal && !id && origin?.back && origin.sampleId === current?.id ? origin : null);
      sourceSerial++;
      if (parked2 && dirty) {
        parked2 = false;
        if (!id || current?.id === id) {
          if (source) {
            try {
              checkedSample(current, id, source.entryId);
            } catch {
              status("\u6837\u672C\u5173\u8054\u5DF2\u53D8\u5316\uFF0C\u4FDD\u7559\u4E86\u539F\u6709\u8F93\u5165\u3002\u8BF7\u5148\u4FDD\u5B58\u6216\u53D6\u6D88\uFF0C\u518D\u91CD\u65B0\u6253\u5F00\u6837\u672C\u3002");
              return;
            }
          }
          setOrigin(source);
          if (current) {
            showLocation(current);
            showLinks(current);
          }
          status("\u5DF2\u4FDD\u7559\u4E0A\u6B21\u672A\u63D0\u4EA4\u7684\u6837\u672C\u8F93\u5165\u548C\u7B5B\u9009\u3002");
          return;
        }
        if (!await mayReplace() || !isCurrent(token2)) {
          if (isCurrent(token2)) status("\u5DF2\u4FDD\u7559\u539F\u6837\u672C\u548C\u672A\u63D0\u4EA4\u7684\u8F93\u5165\u3002");
          return;
        }
      }
      parked2 = false;
      setOrigin(source);
      if (id) {
        resetDetails();
        if (source?.canReturn && !source.canReturn()) {
          setOrigin(null);
          throw new Error("\u539F\u68C0\u6D4B\u5B54\u5DF2\u53D8\u66F4\uFF0C\u8BF7\u56DE\u5230\u6392\u677F\u91CD\u65B0\u9009\u62E9\u3002");
        }
        if (!validId(id)) throw new Error("\u6837\u672C\u94FE\u63A5\u65E0\u6548\uFF0C\u8BF7\u91CD\u65B0\u9009\u62E9\u3002");
        context = null;
        element4("sample-context").hidden = true;
      }
      const result = await request("/api/samples", void 0, { signal });
      signal?.throwIfAborted();
      if (!isCurrent(token2)) return;
      settings2 = result;
      const select = element4("sample-workspace");
      select.replaceChildren();
      for (const item of settings2.workspaces) select.append(option(item.team_id ?? "private", item.name));
      for (const prefix of ["sample-create", "sample-edit"]) {
        const target = element4(prefix + "-kind"), value = target.value;
        target.replaceChildren(...settings2.kinds.map((kind) => option(kind, kind)));
        if (settings2.kinds.includes(value)) target.value = value;
      }
      const units = element4("sample-create-unit"), unit = units.value;
      units.replaceChildren(...settings2.units.map((value) => option(value, value)));
      units.value = settings2.units.includes(unit) ? unit : "\xB5L";
      if (!settings2.workspaces.some((item) => (item.team_id ?? "private") === workspace)) {
        workspace = "private";
        resetDetails();
      }
      if (id) {
        const sample = await request("/api/samples/detail", { id }, { signal });
        signal?.throwIfAborted();
        if (!isCurrent(token2)) return;
        checkedSample(sample, id, source?.entryId);
        const scope = sample.team_id ?? "private";
        if (!settings2.workspaces.some((item) => (item.team_id ?? "private") === scope)) throw new Error("\u65E0\u6743\u8BBF\u95EE\u8BE5\u6837\u672C\u7A7A\u95F4\u3002");
        workspace = scope;
        select.value = workspace;
        if (!await refreshList(signal, token2)) return;
        signal?.throwIfAborted();
        if (!isCurrent(token2) || dirty) return;
        if (await showSample(sample, signal, token2)) element4("sample-detail-title").focus({ preventScroll: true });
        return;
      }
      select.value = workspace;
      if (!dirty) {
        const previous = current?.id;
        if (!await refreshList(signal, token2)) return;
        signal?.throwIfAborted();
        if (previous) await loadSample(previous, signal, token2);
      }
      signal?.throwIfAborted();
      if (!isCurrent(token2)) return;
      status(dirty ? "\u5C1A\u6709\u672A\u63D0\u4EA4\u7684\u8F93\u5165\uFF0C\u8BF7\u4FDD\u5B58\u6216\u4E3B\u52A8\u53D6\u6D88\u3002" : "\u6837\u672C\u53F0\u8D26\u5DF2\u8BFB\u53D6\uFF1B\u4E0D\u4F1A\u81EA\u52A8\u4E0B\u8F7D\u539F\u4EF6\u6216\u5BFC\u51FA\u6587\u4EF6\u3002");
    }
    function beginCreate(boxId = null, slot = "") {
      ++viewSerial;
      dirty = false;
      element4("sample-create-form").reset();
      element4("sample-create-unit").value = "\xB5L";
      fillLocations();
      element4("sample-create-box").value = boxId ?? "";
      element4("sample-create-slot").value = slot;
      element4("sample-create-form").hidden = false;
      element4("sample-box-form").hidden = true;
      element4("sample-create-consent-label").hidden = workspace === "private";
      element4("sample-create-consent").required = workspace !== "private";
      element4("sample-create-form").scrollIntoView({ block: "start" });
      element4("sample-create-code").focus({ preventScroll: true });
    }
    async function loadSample(id, signal, token2 = ++viewSerial) {
      if (!validId(id)) throw new Error("\u6837\u672C\u94FE\u63A5\u65E0\u6548\u3002");
      const value = await request("/api/samples/detail", { id }, { signal });
      signal?.throwIfAborted();
      if (!isCurrent(token2)) return;
      checkedSample(value, id);
      if ((value.team_id ?? "private") !== workspace) throw new Error("\u6837\u672C\u4E0D\u5C5E\u4E8E\u5F53\u524D\u7A7A\u95F4\u3002");
      await showSample(value, signal, token2);
    }
    function actionVisibility() {
      const action = element4("sample-action").value;
      for (const [id, visible] of [["sample-action-quantity-label", ["consume", "add", "correct"].includes(action)], ["sample-action-location", action === "move"], ["sample-action-metadata", action === "edit"]]) {
        element4(id).hidden = !visible;
        for (const input of element4(id).querySelectorAll("input,select,textarea")) input.disabled = !visible;
      }
      element4("sample-action-quantity").required = ["consume", "add", "correct"].includes(action);
      element4("sample-action-quantity-label").firstChild.textContent = (action === "correct" ? "\u6821\u6B63\u540E\u7684\u603B\u4F59\u91CF" : "\u672C\u6B21\u53D8\u5316\u91CF") + "\uFF08" + (current?.unit ?? "") + "\uFF09";
    }
    async function showSample(value, signal, token2 = viewSerial) {
      if (!isCurrent(token2)) return false;
      if (origin && origin.sampleId !== value.id) setOrigin(null);
      parked2 = false;
      ++sourceSerial;
      current = value;
      dirty = false;
      element4("sample-create-form").hidden = element4("sample-box-form").hidden = true;
      element4("sample-detail").hidden = false;
      element4("sample-detail-title").textContent = value.code + " \xB7 " + value.name;
      element4("sample-detail-summary").textContent = `${value.workspace} \xB7 ${value.quantity} ${value.unit} \xB7 ${value.status === "active" ? "\u4F7F\u7528\u4E2D" : "\u5DF2\u5F52\u6863"} \xB7 \u4FEE\u8BA2 ${value.revision} \xB7 \u7F16\u53F7\u4E0E\u5355\u4F4D\u56FA\u5B9A`;
      element4("sample-detail-title").tabIndex = -1;
      markCurrentSample();
      showLocation(value);
      const lineage = element4("sample-lineage");
      lineage.replaceChildren(node2("h3", "\u5206\u88C5\u8C31\u7CFB"));
      if (value.parent) lineage.append(button("\u6BCD\u6837\u672C\uFF1A" + value.parent.code, async (event) => {
        if (await mayReplace(event.currentTarget)) run(() => loadSample(value.parent.id));
      }));
      for (const child of value.children) lineage.append(button("\u5B50\u6837\u672C\uFF1A" + child.code + " \xB7 " + child.quantity + " " + child.unit, async (event) => {
        if (await mayReplace(event.currentTarget)) run(() => loadSample(child.id));
      }));
      if (!value.parent && !value.children.length) lineage.append(node2("p", "\u5C1A\u65E0\u5206\u88C5\u5173\u7CFB\u3002"));
      const write = ["owner", "editor"].includes(value.role);
      element4("sample-action-form").hidden = !write;
      element4("sample-aliquot-section").hidden = !write || value.status !== "active";
      element4("sample-aliquot-section").open = false;
      element4("sample-action-form").reset();
      element4("sample-aliquot-form").reset();
      for (const key of ["name", "kind", "origin", "batch", "collected_on", "notes"]) element4("sample-edit-" + key).value = value[key];
      fillLocations();
      element4("sample-action-box").value = value.box_id ?? "";
      element4("sample-action-slot").value = value.slot ?? "";
      const action = element4("sample-action");
      for (const item of action.options) item.disabled = value.status === "archived" ? item.value !== "restore" : item.value === "restore";
      action.value = value.status === "archived" ? "restore" : "consume";
      actionVisibility();
      showLinks(value);
      const events = element4("sample-events");
      events.replaceChildren();
      for (const event of value.events) {
        const article = node2("article", void 0, "team-event");
        article.append(
          node2("strong", `\u4FEE\u8BA2 ${event.revision} \xB7 ${actionNames[event.kind]} \xB7 ${event.delta} ${value.unit} \u2192 ${event.balance} ${value.unit}`),
          node2("small", `${event.actor_name} \xB7 ${event.created_at}`),
          node2("pre", event.reason)
        );
        const details = node2("details"), data = event.data;
        const box = listing.boxes.find((item) => item.id === data.box_id);
        const location2 = data.box_id && !box ? "\u539F\u51BB\u5B58\u76D2\u4E0D\u53EF\u7528" : storageLocation({ ...data, box });
        details.append(node2("summary", "\u67E5\u770B\u5F53\u65F6\u7684\u8D44\u6599\u4E0E\u4F4D\u7F6E"), node2("pre", [
          `${data.code} \xB7 ${data.name}`,
          data.kind,
          location2,
          data.metadata?.origin,
          data.metadata?.batch,
          data.metadata?.collected_on,
          data.metadata?.notes
        ].filter(Boolean).join("\n")));
        article.append(details);
        events.append(article);
      }
      let searchFailed = false;
      try {
        await findNotes(signal, token2);
      } catch (error) {
        if (signal?.aborted) throw error;
        if (!isCurrent(token2) || current !== value) return false;
        searchFailed = true;
        element4("sample-note-select").replaceChildren(option("", "\u8BF7\u91CD\u65B0\u641C\u7D22\u5B9E\u9A8C"));
      }
      signal?.throwIfAborted();
      if (!isCurrent(token2) || current !== value) return false;
      element4("sample-detail").scrollIntoView({ block: "start" });
      status(searchFailed ? "\u6837\u672C\u5DF2\u8BFB\u53D6\uFF0C\u5B9E\u9A8C\u5217\u8868\u6682\u65F6\u65E0\u6CD5\u8BFB\u53D6\u3002\u53EF\u7A0D\u540E\u91CD\u65B0\u641C\u7D22\u3002" : "\u5DF2\u8BFB\u53D6\u6837\u672C\u4E0E\u6D41\u6C34\u3002\u53EA\u6709\u4F60\u80FD\u67E5\u770B\u81EA\u5DF1\u5173\u8054\u7684\u5B9E\u9A8C\u3002");
      return true;
    }
    async function findNotes(signal, token2 = viewSerial) {
      const ticket = ++findSerial, query2 = element4("sample-note-query").value;
      const result = await request("/api/notebook?" + new URLSearchParams({ q: query2, offset: "0" }), void 0, { signal });
      signal?.throwIfAborted();
      if (ticket !== findSerial || !isCurrent(token2) || query2 !== element4("sample-note-query").value) return;
      if (context && (notebook.getEntry()?.id !== context.id || notebook.getEntry()?.deleted)) {
        context = null;
        element4("sample-context").hidden = true;
      }
      const select = element4("sample-note-select");
      select.replaceChildren(option("", "\u8BF7\u9009\u62E9\u81EA\u5DF1\u7684\u5B9E\u9A8C"));
      for (const entry of result.entries) if (!entry.deleted && validId(entry.id)) select.append(option(entry.id, entry.data.title));
      if (context) {
        if (![...select.options].some((item) => item.value === context.id)) select.append(option(context.id, context.title));
        select.value = context.id;
      }
    }
    async function afterMutation(sample, token2 = viewSerial) {
      if (!isCurrent(token2)) return;
      dirty = false;
      if (!await refreshList(void 0, token2) || !isCurrent(token2)) return;
      await showSample(sample, void 0, token2);
      if (isCurrent(token2)) refreshNotePanel();
    }
    element4("sample-workspace").onchange = async (event) => {
      const select = event.currentTarget, selected = select.value;
      select.value = workspace;
      if (!await mayReplace(select)) return;
      run(async () => {
        ++viewSerial;
        workspace = selected;
        select.value = workspace;
        setOrigin(null);
        resetDetails();
        element4("sample-map-box").value = "";
        element4("sample-query").value = "";
        await refreshList();
        status("\u5DF2\u5207\u6362\u7A7A\u95F4\uFF0C\u4E0D\u4F1A\u8F6C\u79FB\u6216\u5171\u4EAB\u539F\u7A7A\u95F4\u6837\u672C\u3002");
      });
    };
    element4("sample-refresh").onclick = async (event) => {
      if (await mayReplace(event.currentTarget)) run(async () => {
        dirty = false;
        await open();
      });
    };
    element4("sample-new").onclick = async (event) => {
      if (await mayReplace(event.currentTarget)) beginCreate();
    };
    element4("sample-box-new").onclick = async (event) => {
      if (!await mayReplace(event.currentTarget)) return;
      ++viewSerial;
      dirty = false;
      element4("sample-box-form").reset();
      element4("sample-box-form").hidden = false;
      element4("sample-create-form").hidden = true;
      element4("sample-box-consent-label").hidden = workspace === "private";
      element4("sample-box-consent").required = workspace !== "private";
    };
    for (const prefix of ["sample-box", "sample-create"]) element4(prefix + "-cancel").onclick = async (event) => {
      if (await mayReplace(event.currentTarget)) {
        element4(prefix + "-form").hidden = true;
        dirty = false;
      }
    };
    element4("sample-map-box").onchange = () => run(() => renderMap());
    element4("sample-filter-form").onsubmit = (event) => {
      event.preventDefault();
      run(() => refreshList());
    };
    element4("sample-box-form").onsubmit = (event) => run.submit(event, async () => {
      const token2 = viewSerial;
      const result = await request("/api/samples/box-create", { ...teamInput(), freezer: element4("sample-box-freezer").value, rack: element4("sample-box-rack").value, name: element4("sample-box-name").value, storage_condition: element4("sample-box-condition").value, rows: Number(element4("sample-box-rows").value), columns: Number(element4("sample-box-columns").value), consent: element4("sample-box-consent").checked });
      if (!isCurrent(token2)) return;
      dirty = false;
      element4("sample-box-form").hidden = true;
      if (!await refreshList(void 0, token2) || !isCurrent(token2)) return;
      element4("sample-map-box").value = result.id;
      await renderMap(void 0, token2);
      if (isCurrent(token2)) status("\u51BB\u5B58\u76D2\u5DF2\u767B\u8BB0\uFF1B\u4FDD\u5B58\u6761\u4EF6\u662F\u4EBA\u5DE5\u58F0\u660E\uFF0C\u4E0D\u662F\u5B9E\u6D4B\u6E29\u5EA6\u3002");
    });
    element4("sample-create-form").onsubmit = (event) => run.submit(event, async () => {
      const token2 = viewSerial;
      const result = await request("/api/samples/create", { ...teamInput(), code: element4("sample-create-code").value, ...readMetadata("sample-create"), unit: element4("sample-create-unit").value, quantity: element4("sample-create-quantity").value, ...readLocation("sample-create"), consent: element4("sample-create-consent").checked });
      await afterMutation(result, token2);
      if (isCurrent(token2)) status("\u6837\u672C\u5DF2\u767B\u8BB0\uFF1B\u79C1\u4EBA\u5B9E\u9A8C\u548C\u539F\u4EF6\u6CA1\u6709\u88AB\u516C\u5F00\u3002");
    });
    element4("sample-action").onchange = actionVisibility;
    element4("sample-action-form").onsubmit = (event) => run.submit(event, async () => {
      const token2 = viewSerial, target = current;
      if (!target) return;
      const result = await request("/api/samples/action", { id: target.id, revision: target.revision, action: element4("sample-action").value, quantity: element4("sample-action-quantity").value, ...readMetadata("sample-edit"), ...readLocation("sample-action"), reason: element4("sample-action-reason").value });
      if (!isCurrent(token2) || current !== target) return;
      await afterMutation(result, token2);
      if (isCurrent(token2)) status("\u6D41\u6C34\u5DF2\u4FDD\u5B58\uFF0C\u539F\u6D41\u6C34\u6CA1\u6709\u88AB\u8986\u76D6\u3002");
    });
    element4("sample-aliquot-form").onsubmit = (event) => run.submit(event, async () => {
      const token2 = viewSerial, target = current;
      if (!target) return;
      const result = await request("/api/samples/aliquot", { id: target.id, revision: target.revision, code: element4("sample-aliquot-code").value, name: element4("sample-aliquot-name").value, quantity: element4("sample-aliquot-quantity").value, ...readLocation("sample-aliquot"), reason: element4("sample-aliquot-reason").value });
      if (!isCurrent(token2) || current !== target) return;
      await afterMutation(result, token2);
      if (isCurrent(token2)) status("\u5DF2\u539F\u5B50\u5206\u88C5\uFF1A\u6BCD\u6837\u672C\u6263\u91CF\u4E0E\u5B50\u6837\u672C\u767B\u8BB0\u540C\u65F6\u5B8C\u6210\u3002");
    });
    element4("sample-detail-refresh").onclick = async (event) => {
      if (await mayReplace(event.currentTarget)) run(() => loadSample(current.id));
    };
    element4("sample-export").onclick = () => run(async () => {
      const archive = await request("/api/samples/archive", { id: current.id });
      saveBlob(new Blob([JSON.stringify(archive, null, 2)], { type: "application/json" }), "ColorLens-sample-" + current.id + ".json");
      status("\u5DF2\u4E3B\u52A8\u5BFC\u51FA\u6B64\u6837\u672C JSON\uFF1B\u4E0D\u662F\u6574\u4E2A\u7A7A\u95F4\u5907\u4EFD\u3002");
    });
    element4("sample-find-notes").onclick = () => run(findNotes);
    element4("sample-link-form").onsubmit = (event) => run.submit(event, async () => {
      const token2 = viewSerial, target = current;
      if (!target) return;
      const result = await request("/api/samples/link", { id: target.id, revision: target.revision, entry_id: element4("sample-note-select").value, active: true });
      if (!isCurrent(token2) || current !== target) return;
      checkedSample(result, target.id, element4("sample-note-select").value);
      await showSample(result, void 0, token2);
      if (isCurrent(token2)) {
        refreshNotePanel();
        status("\u5DF2\u5EFA\u7ACB\u4EC5\u81EA\u5DF1\u53EF\u89C1\u7684\u5B9E\u9A8C\u5173\u8054\uFF1B\u672A\u6539\u53D8\u5B9E\u9A8C\u5185\u5BB9\u6216\u6837\u672C\u4F59\u91CF\u3002");
      }
    });
    page.addEventListener("input", (event) => {
      if (event.target.closest("form") && !event.target.closest("#sample-filter-form") && event.target.id !== "sample-note-query") dirty = true;
    });
    window.addEventListener("beforeunload", (event) => {
      if (dirty || page.inert || moving) {
        event.preventDefault();
        event.returnValue = "";
      }
    });
    const notePanel = node2("section");
    notePanel.id = "note-sample-links";
    element4("note-template-binding").after(notePanel);
    async function renderNote(entry) {
      const serial = ++noteSerial;
      const currentEntry = () => serial === noteSerial && notebook.getEntry()?.id === entry.id;
      notePanel.replaceChildren(node2("h3", "\u5173\u8054\u6837\u672C\uFF08\u4E0D\u4F1A\u5206\u4EAB\u6B64\u5B9E\u9A8C\uFF09"));
      if (entry.deleted || !validId(entry.id)) {
        notePanel.append(node2("p", "\u6062\u590D\u5B9E\u9A8C\u540E\u53EF\u67E5\u770B\u5173\u8054\u6837\u672C\u3002"));
        return;
      }
      try {
        const result = await request("/api/samples/for-note", { entry_id: entry.id });
        if (!currentEntry()) return;
        for (const sample of result.samples) {
          if (!validId(sample.id)) continue;
          notePanel.append(button(`${sample.code} \xB7 ${sample.name}`, async () => {
            if (!currentEntry()) return;
            try {
              await openFromNote({ entryId: entry.id, sampleId: sample.id });
            } catch (error) {
              if (currentEntry()) toast(error.message, true);
            }
          }));
        }
        if (!result.samples.length) notePanel.append(node2("p", "\u5C1A\u672A\u5173\u8054\u6837\u672C\u3002"));
      } catch (error) {
        if (currentEntry()) notePanel.append(node2("p", error.message));
      }
    }
    function refreshNotePanel() {
      const entry = notebook.getEntry();
      if (entry) renderNote(entry);
    }
    const shortcut = button("\u5173\u8054\u6837\u672C", async () => {
      const id = notebook.getEntry()?.id, token2 = viewSerial;
      try {
        await notebook.flush();
        const entry = notebook.getEntry();
        if (viewSerial !== token2 || !id || entry?.id !== id || entry.deleted) return;
        context = { id: entry.id, title: entry.data.title, revision: entry.revision };
        element4("sample-context").hidden = false;
        element4("sample-context").textContent = `\u6B63\u5728\u5173\u8054\u5B9E\u9A8C\u201C${context.title}\u201D\u3002\u9009\u62E9\u6837\u672C\u540E\uFF0C\u5728\u201C\u5173\u8054\u5B9E\u9A8C\u201D\u4E2D\u786E\u8BA4\u3002`;
        await notebook.openPage("samples");
      } catch (error) {
        toast(error.message, true);
      }
    });
    shortcut.id = "note-link-sample";
    element4("note-tool-list").append(shortcut);
    function leave() {
      viewSerial++;
      mapSerial++;
      findSerial++;
      sourceSerial++;
      if (!parked2) {
        dirty = false;
        if (!page.hidden) {
          context = null;
          element4("sample-context").hidden = true;
        }
      }
    }
    return { open, openFromPlate, openFromNote, mayReplace, mayLeave: () => !moving && !page.inert && (parked2 || mayReplace()), leave, renderNote };
  }

  // engine/web/inventory.mjs
  var element5 = (id) => document.getElementById(id);
  var statusNames = { pending: "\u5F85\u5BA1\u6279", approved: "\u5DF2\u6279\u51C6\uFF0C\u5F85\u5230\u8D27", partial: "\u5206\u6279\u5230\u8D27\u4E2D", received: "\u5DF2\u5168\u90E8\u5230\u8D27", rejected: "\u5DF2\u9A73\u56DE", cancelled: "\u5DF2\u53D6\u6D88", closed: "\u5DF2\u5173\u95ED\u5269\u4F59\u91CF" };
  var actionNames2 = { create: "\u9996\u6B21\u767B\u8BB0/\u7533\u8BF7", consume: "\u9886\u7528", add: "\u8865\u5165", correct: "\u76D8\u70B9\u6821\u6B63", edit: "\u8D44\u6599\u4FEE\u8BA2", dispose: "\u62A5\u5E9F", retire: "\u8017\u5C3D\u5F52\u6863", restore: "\u6062\u590D", receive: "\u5230\u8D27\u5165\u5E93", approve: "\u5BA1\u6279\u901A\u8FC7", reject: "\u9A73\u56DE", cancel: "\u53D6\u6D88", close: "\u5173\u95ED\u672A\u5230\u8D27\u4F59\u91CF", comment: "\u8FFD\u52A0\u8BF4\u660E" };
  var expiryNames = { expired: "\u5DF2\u8FC7\u767B\u8BB0\u6709\u6548\u671F\uFF0C\u7981\u6B62\u6B63\u5E38\u9886\u7528", today: "\u4ECA\u5929\u5230\u671F", soon: "30 \u5929\u5185\u5230\u671F", unknown: "\u6709\u6548\u671F\u672A\u767B\u8BB0", valid: "\u6709\u6548\u671F\u672A\u4E34\u8FD1" };
  var roleNames2 = { owner: "\u672C\u673A\u7528\u6237", editor: "\u7F16\u8F91\u8005", reviewer: "\u8BC4\u9605\u8005\uFF08\u5E93\u5B58\u4E0E\u91C7\u8D2D\u53EA\u8BFB\uFF09", viewer: "\u53EA\u8BFB\u6210\u5458" };
  var summaryLabels = { active: "\u4F7F\u7528\u4E2D", low: "\u4F4E\u5E93\u5B58", soon: "30 \u5929\u5185\u5230\u671F", expired: "\u5DF2\u8FC7\u671F", unknown: "\u6709\u6548\u671F\u672A\u767B\u8BB0", archived: "\u5DF2\u5F52\u6863" };
  var purchaseStates = { pending: "\u5F85\u5BA1\u6279", approved: "\u5F85\u5230\u8D27", partial: "\u5206\u6279\u5230\u8D27", closed: "\u5DF2\u7ED3\u675F" };
  var closedStates = /* @__PURE__ */ new Set(["received", "rejected", "cancelled", "closed"]);
  var dateTime = new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Shanghai" });
  function node3(tag3, text2, className) {
    const result = document.createElement(tag3);
    if (text2 !== void 0) result.textContent = text2;
    if (className) result.className = className;
    return result;
  }
  function option2(value, label) {
    const result = node3("option", label);
    result.value = value;
    return result;
  }
  function button2(label, operation) {
    const result = node3("button", label, "button secondary");
    result.type = "button";
    result.onclick = operation;
    return result;
  }
  function metadataFields2(prefix, identity = false) {
    return `<label>\u54C1\u540D<input id="${prefix}-name" maxlength="120" required></label>${identity ? `<label>\u5382\u5BB6<input id="${prefix}-manufacturer" maxlength="200"></label><label>\u8D27\u53F7<input id="${prefix}-catalogue" maxlength="100"></label><label>\u6279\u6B21\uFF08\u672A\u77E5\u65F6\u8BF7\u660E\u786E\u586B\u5199\u5F85\u6838\u5BF9\uFF09<input id="${prefix}-lot" maxlength="100" required></label>` : ""}<label>\u767B\u8BB0\u6709\u6548\u671F\uFF08\u622A\u6B62\u5F53\u65E5\u4ECD\u53EF\u7528\uFF0C\u6B21\u65E5\u8FC7\u671F\uFF09<input id="${prefix}-expires_on" type="date"></label><label>\u5F00\u5C01\u65E5\u671F<input id="${prefix}-opened_on" type="date"></label><label>\u4F4E\u5E93\u5B58\u9608\u503C<input id="${prefix}-minimum" inputmode="decimal" maxlength="16" value="0" required></label><label>\u5B58\u653E\u4F4D\u7F6E / \u6761\u4EF6\uFF08\u4EBA\u5DE5\u767B\u8BB0\uFF09<input id="${prefix}-storage" maxlength="200"></label><label>\u5907\u6CE8<textarea id="${prefix}-notes" rows="3" maxlength="4000"></textarea></label>`;
  }
  function mountInventory() {
    const page = node3("section");
    page.id = "inventory-page";
    page.className = "workspace-page";
    page.hidden = true;
    page.tabIndex = -1;
    page.setAttribute("aria-labelledby", "inventory-title");
    page.innerHTML = `<div class="dialog-header"><div><h1 id="inventory-title">\u5E93\u5B58\u4E0E\u91C7\u8D2D</h1><p>\u6309\u6279\u6B21\u7559\u5E93\u5B58\uFF0C\u6309\u5BA1\u6279\u548C\u5230\u8D27\u7559\u51ED\u636E\u3002</p></div><a href="#notebook" class="button secondary">\u8FD4\u56DE\u6211\u7684\u5B9E\u9A8C</a></div><p class="cloud-warning">\u5E93\u5B58\u548C\u6279\u6B21\u4EC5\u4FDD\u5B58\u5728\u672C\u673A\u5B9E\u9A8C\u5E93\uFF0C\u4EC5\u5F53\u524D Windows \u7528\u6237\u53EF\u89C1\u3002</p><p id="inventory-status" class="cloud-status" role="status" aria-live="polite"></p>
    <label>\u5E93\u5B58\u7A7A\u95F4<select id="inventory-workspace"><option value="private">\u6211\u7684\u79C1\u6709\u5E93\u5B58</option></select></label><p id="inventory-role"></p><div class="cloud-actions"><button id="inventory-refresh" type="button" class="button secondary" data-optic="sync">\u5237\u65B0\u53F0\u8D26</button><button id="inventory-new" type="button" class="button primary" data-optic="create">\u767B\u8BB0\u8BD5\u5242\u6279\u6B21</button><button id="purchase-new" type="button" class="button secondary" hidden data-optic="create">\u7533\u8BF7\u91C7\u8D2D</button></div><p id="purchase-rule">\u91C7\u8D2D\u4EC5\u5728\u56E2\u961F\u4E2D\uFF0C\u7531\u7F16\u8F91\u8005\u63D0\u4EA4\u3001\u8D1F\u8D23\u4EBA\u72EC\u7ACB\u5BA1\u6279\uFF1B\u4E0D\u652F\u6301\u8D1F\u8D23\u4EBA\u81EA\u6279\u6216\u4EE3\u7533\u8BF7\u3002</p>
    <form id="inventory-create-form" hidden><h2>\u767B\u8BB0\u65B0\u6279\u6B21</h2><p>\u7F16\u53F7\u3001\u5382\u5BB6\u3001\u8D27\u53F7\u3001\u6279\u6B21\u548C\u5355\u4F4D\u4FDD\u5B58\u540E\u56FA\u5B9A\uFF1B\u4E0D\u540C\u6279\u6B21\u8BF7\u65B0\u5EFA\uFF0C\u4E0D\u7528\u201C\u8865\u5165\u201D\u6DF7\u6279\u3002</p><div class="sample-fields"><label>\u6279\u6B21\u53F0\u8D26\u7F16\u53F7<input id="inventory-create-code" maxlength="60" required></label>${metadataFields2("inventory-create", true)}<label>\u5355\u4F4D<select id="inventory-create-unit"></select></label><label>\u521D\u59CB\u4F59\u91CF<input id="inventory-create-quantity" inputmode="decimal" maxlength="16" value="0" required></label></div><label id="inventory-consent-label" class="cloud-consent"><input id="inventory-consent" type="checkbox"> \u6211\u6709\u6743\u5411\u5F53\u524D\u56E2\u961F\u767B\u8BB0\u4EE5\u4E0A\u6279\u6B21\u8D44\u6599\uFF0C\u6240\u6709\u6210\u5458\u53EF\u89C1\u3002</label><div class="cloud-actions"><button class="button primary">\u4FDD\u5B58\u6279\u6B21</button><button id="inventory-create-cancel" type="button" class="button secondary">\u53D6\u6D88</button></div></form>
    <form id="purchase-create-form" hidden><h2>\u63D0\u4EA4\u5355\u54C1\u91C7\u8D2D\u7533\u8BF7</h2><p>\u6279\u51C6\u6570\u91CF\u3001\u5355\u4F4D\u4E0E\u9884\u8BA1\u603B\u989D\u4FDD\u5B58\u540E\u56FA\u5B9A\uFF1B\u586B\u5199\u9519\u8BEF\u53EF\u53D6\u6D88\u540E\u91CD\u65B0\u7533\u8BF7\uFF0C\u4E0D\u8986\u76D6\u5386\u53F2\u3002\u603B\u989D\u4E3A\u4EBA\u6C11\u5E01\u4F30\u8BA1\u503C\uFF0C\u4E0D\u662F\u5355\u4EF7\u6216\u5B9E\u9645\u4ED8\u6B3E\u3002</p><div class="sample-fields"><label>\u54C1\u540D<input id="purchase-create-name" maxlength="120" required></label><label>\u5382\u5BB6<input id="purchase-create-manufacturer" maxlength="200"></label><label>\u8D27\u53F7<input id="purchase-create-catalogue" maxlength="100"></label><label>\u4F9B\u5E94\u5546\uFF08\u4EBA\u5DE5\u586B\u5199\uFF09<input id="purchase-create-supplier" maxlength="200"></label><label>\u7533\u8BF7\u6570\u91CF<input id="purchase-create-quantity" inputmode="decimal" maxlength="16" required></label><label>\u5355\u4F4D<select id="purchase-create-unit"></select></label><label>\u9884\u8BA1\u603B\u989D CNY\uFF08\u672A\u4F30\u4EF7\u53EF\u586B 0\uFF09<input id="purchase-create-estimated" inputmode="decimal" maxlength="12" value="0.00" required></label><label>\u5907\u6CE8<textarea id="purchase-create-notes" maxlength="4000" rows="2"></textarea></label></div><label>\u7533\u8BF7\u539F\u56E0<textarea id="purchase-create-reason" maxlength="2000" rows="3" required></textarea></label><label class="cloud-consent"><input id="purchase-consent" type="checkbox" required> \u6211\u6709\u6743\u5C06\u4EE5\u4E0A\u91C7\u8D2D\u8D44\u6599\u4E0E\u9884\u8BA1\u603B\u989D\u63D0\u4EA4\u7ED9\u5F53\u524D\u56E2\u961F\u7684\u6240\u6709\u6210\u5458\u3002</label><div class="cloud-actions"><button class="button primary">\u63D0\u4EA4\u5F85\u5BA1\u6279\u7533\u8BF7</button><button id="purchase-create-cancel" type="button" class="button secondary">\u53D6\u6D88</button></div></form>
    <h2>\u6279\u6B21\u4E0E\u63D0\u9192</h2><form id="inventory-filter-form" class="sample-filters"><label>\u641C\u7D22\u7F16\u53F7 / \u54C1\u540D / \u6279\u6B21 / \u8D27\u53F7<input id="inventory-query" type="search" maxlength="200"></label><label>\u72B6\u6001<select id="inventory-state"><option value="active">\u4F7F\u7528\u4E2D</option><option value="archived">\u5DF2\u5F52\u6863</option><option value="all">\u5168\u90E8</option></select></label><label>\u63D0\u9192<select id="inventory-alert-filter"><option value="all">\u5168\u90E8</option><option value="low">\u4F4E\u5E93\u5B58</option><option value="expired">\u5DF2\u8FC7\u671F</option><option value="soon">\u4ECA\u65E5 / 30 \u5929\u5185\u5230\u671F</option><option value="unknown">\u6709\u6548\u671F\u672A\u767B\u8BB0</option></select></label><button class="button secondary">\u7B5B\u9009</button></form><p id="inventory-count"></p><div id="inventory-list" class="template-catalog"></div>
    <section id="inventory-detail" hidden><div class="dialog-header"><h2 id="inventory-detail-title"></h2><div class="cloud-actions"><button id="inventory-detail-refresh" type="button" class="button secondary" data-optic="sync">\u5237\u65B0\u6B64\u6279\u6B21</button><button id="inventory-export" type="button" class="button secondary" data-optic="export">\u5BFC\u51FA\u6B64\u6279\u6B21 JSON</button></div></div><p id="inventory-detail-summary"></p><dl id="inventory-metadata" class="analysis-snapshot-meta"></dl>
    <form id="inventory-action-form"><h3>\u8BB0\u5F55\u5E93\u5B58\u53D8\u5316</h3><label>\u64CD\u4F5C<select id="inventory-action"><option value="consume">\u6B63\u5E38\u9886\u7528</option><option value="add">\u8865\u5165\u540C\u4E00\u6279\u6B21</option><option value="correct">\u76D8\u70B9\u6821\u6B63\u4E3A\u6307\u5B9A\u4F59\u91CF</option><option value="dispose">\u62A5\u5E9F / \u635F\u8017</option><option value="edit">\u4FEE\u8BA2\u540D\u79F0/\u9608\u503C/\u65E5\u671F/\u4F4D\u7F6E</option><option value="retire">\u8017\u5C3D\u540E\u5F52\u6863</option><option value="restore">\u6062\u590D\u5F52\u6863\u6279\u6B21</option></select></label><label id="inventory-link-label">\u5173\u8054\u5B9E\u9A8C\uFF08\u9009\u586B\uFF09<select id="inventory-entry"><option value="">\u6682\u4E0D\u5173\u8054</option></select></label><label id="inventory-action-quantity-label">\u672C\u6B21\u53D8\u5316\u91CF<input id="inventory-action-quantity" inputmode="decimal" maxlength="16"></label><div id="inventory-action-metadata" class="sample-fields">${metadataFields2("inventory-edit")}</div><label>\u64CD\u4F5C\u539F\u56E0<textarea id="inventory-action-reason" maxlength="2000" rows="3" required></textarea></label><button class="button primary">\u4FDD\u5B58\u5E93\u5B58\u6D41\u6C34</button></form><h3>\u6765\u6E90\u5230\u8D27\u8BB0\u5F55</h3><div id="inventory-receipts"></div><h3>\u6279\u6B21\u64CD\u4F5C\u6D41\u6C34</h3><div id="inventory-events"></div></section>
    <h2 id="purchase-heading">\u56E2\u961F\u91C7\u8D2D</h2><p id="purchase-heading-help">\u6B64\u5904\u4E0D\u53D7\u4E0A\u65B9\u5E93\u5B58\u7B5B\u9009\u5F71\u54CD\uFF1B\u63D0\u9192\u53EA\u5728\u9875\u9762\u663E\u793A\uFF0C\u4E0D\u53D1\u9001\u90AE\u4EF6\u6216\u901A\u77E5\u3002</p><div id="purchase-list" class="template-catalog"></div><section id="purchase-detail" hidden><div class="dialog-header"><h2 id="purchase-detail-title"></h2><div class="cloud-actions"><button id="purchase-detail-refresh" type="button" class="button secondary" data-optic="sync">\u5237\u65B0\u6B64\u7533\u8BF7</button><button id="purchase-export" type="button" class="button secondary" data-optic="export">\u5BFC\u51FA\u6B64\u7533\u8BF7 JSON</button></div></div><p id="purchase-detail-summary"></p><pre id="purchase-metadata"></pre><form id="purchase-action-form"><h3>\u5BA1\u6279 / \u5904\u7406</h3><label>\u64CD\u4F5C<select id="purchase-action"></select></label><label>\u8BF4\u660E<textarea id="purchase-action-reason" maxlength="2000" rows="3" required></textarea></label><button class="button primary">\u4FDD\u5B58\u91C7\u8D2D\u5904\u7406</button></form>
    <form id="inventory-receive-form"><h3>\u4EBA\u5DE5\u786E\u8BA4\u5230\u8D27\u5E76\u5165\u5E93</h3><p class="cloud-warning">\u5230\u8D27\u7F16\u53F7\u5728\u672C\u7533\u8BF7\u5185\u552F\u4E00\u3002\u540C\u7F16\u53F7\u540C\u6570\u636E\u91CD\u8BD5\u4E0D\u4F1A\u91CD\u590D\u5165\u5E93\uFF0C\u6539\u52A8\u6570\u636E\u5219\u62D2\u7EDD\u3002\u7F51\u7EDC\u5F02\u5E38\u8BF7\u4FDD\u7559\u539F\u7F16\u53F7\u91CD\u8BD5\uFF0C\u4E0D\u8981\u91CD\u65B0\u7F16\u4E00\u4E2A\u7F16\u53F7\u3002\u5165\u5E93\u53EA\u8BB0\u5F55\u4EBA\u5DE5\u58F0\u660E\uFF0C\u4E0D\u7B49\u4E8E\u8D28\u91CF\u68C0\u9A8C\u6216\u771F\u5B9E\u4ED8\u6B3E\u3002</p><div class="sample-fields"><label>\u5230\u8D27\u7F16\u53F7\uFF08\u5982 DELIVERY-001\uFF09<input id="receive-reference" maxlength="60" required></label><label>\u672C\u6B21\u5230\u8D27\u6570\u91CF<input id="receive-quantity" inputmode="decimal" maxlength="16" required></label><label>\u5165\u5E93\u65B9\u5F0F<select id="receive-mode"><option value="new">\u5EFA\u7ACB\u65B0\u6279\u6B21\u53F0\u8D26</option><option value="existing">\u8865\u5165\u5DF2\u6709\u5339\u914D\u6279\u6B21</option></select></label></div><label id="receive-existing-label">\u76EE\u6807\u6279\u6B21\uFF08\u540C\u5355\u4F4D\u3001\u5382\u5BB6/\u8D27\u53F7\uFF1B\u65E0\u8D27\u53F7\u65F6\u8FD8\u9700\u540C\u540D\uFF09<select id="receive-lot"></select></label><div id="receive-new-fields" class="sample-fields"><label>\u65B0\u6279\u6B21\u53F0\u8D26\u7F16\u53F7<input id="receive-code" maxlength="60" required></label><label>\u5B9E\u9645\u5230\u8D27\u6279\u6B21<input id="receive-lot-number" maxlength="100" required></label><label>\u6709\u6548\u671F<input id="receive-expires" type="date"></label><label>\u4F4E\u5E93\u5B58\u9608\u503C<input id="receive-minimum" inputmode="decimal" maxlength="16" value="0" required></label><label>\u5B58\u653E\u4F4D\u7F6E / \u6761\u4EF6<input id="receive-storage" maxlength="200"></label><label>\u672C\u6279\u6B21\u5907\u6CE8<textarea id="receive-notes" maxlength="4000" rows="2"></textarea></label></div><label>\u5230\u8D27\u8BF4\u660E<textarea id="receive-reason" maxlength="2000" rows="3" required></textarea></label><button class="button primary">\u786E\u8BA4\u5230\u8D27\u5E76\u5165\u5E93</button></form><h3>\u5206\u6279\u5230\u8D27</h3><div id="purchase-receipts"></div><h3>\u7533\u8BF7\u4E0E\u5BA1\u6279\u6D41\u6C34</h3><div id="purchase-events"></div></section>`;
    document.querySelector("main").append(page);
    const filterForm = element5("inventory-filter-form"), inventoryList = element5("inventory-list");
    const overview = node3("dl", void 0, "inventory-overview");
    overview.setAttribute("aria-label", "\u5F53\u524D\u7A7A\u95F4\u5E93\u5B58\u6982\u89C8");
    overview.hidden = true;
    const counters = Object.fromEntries(Object.entries(summaryLabels).map(([key, label]) => {
      const card = node3("div"), value = node3("dd", "0");
      card.append(node3("dt", label), value);
      overview.append(card);
      return [key, value];
    }));
    element5("purchase-rule").after(overview);
    const reminders = node3("details", void 0, "inventory-reminders");
    reminders.innerHTML = "<summary></summary><ul></ul>";
    reminders.hidden = true;
    overview.after(reminders);
    const purchaseList = element5("purchase-list"), purchaseFilters = node3("div", void 0, "inventory-purchase-filters");
    purchaseFilters.setAttribute("role", "group");
    purchaseFilters.setAttribute("aria-label", "\u6309\u91C7\u8D2D\u72B6\u6001\u7B5B\u9009");
    purchaseList.before(purchaseFilters);
    inventoryList.className = "inventory-batch-table";
    const navigation = button2("\u5E93\u5B58\u4E0E\u91C7\u8D2D", () => window.ColorLensNotebook.openPage("inventory").catch((error) => toast(error.message, true)));
    navigation.className = "nav-button";
    navigation.id = "nav-inventory";
    navigation.dataset.view = "inventory";
    element5("nav-archive").before(navigation);
    const mobile = button2("\u5E93\u5B58\u4E0E\u91C7\u8D2D", navigation.onclick);
    mobile.dataset.view = "inventory";
    document.querySelector(".mobile-nav").append(mobile);
    let workspace = "private", settings2 = null, listing = null, selected = null, targets = [], dirty = false, viewSerial = 0;
    let previousWorkspace = null, purchaseFilter = "all";
    const status = (value) => {
      element5("inventory-status").textContent = value;
    };
    const teamInput = () => ({ team_id: workspace === "private" ? null : workspace });
    const canWrite = () => listing && ["owner", "editor"].includes(listing.role);
    const isCurrent = (token2) => token2 === viewSerial && !page.hidden;
    const mayReplace = async (invoker) => !page.inert && (!dirty || await confirmWorkspaceAction(
      page,
      "\u653E\u5F03\u672A\u63D0\u4EA4\u8F93\u5165",
      "\u5E93\u5B58\u4E0E\u91C7\u8D2D\u4E2D\u6709\u5C1A\u672A\u63D0\u4EA4\u7684\u8F93\u5165\u3002\u786E\u8BA4\u540E\u5C06\u653E\u5F03\u8FD9\u4E9B\u8F93\u5165\u3002",
      invoker
    )) && !page.inert;
    const run = workspaceAction(page, (error) => {
      status(error.message);
      toast(error.message, true);
    });
    function markCurrentRecord() {
      for (const control of page.querySelectorAll("[data-inventory-record]")) {
        if (control.dataset.inventoryRecord === selected?.record.id) control.setAttribute("aria-current", "true");
        else control.removeAttribute("aria-current");
      }
    }
    function clearDetail() {
      selected = null;
      dirty = false;
      for (const id of ["inventory-detail", "purchase-detail", "inventory-create-form", "purchase-create-form"]) element5(id).hidden = true;
      markCurrentRecord();
    }
    function readMetadata(prefix, identity = false) {
      const keys = ["name", "expires_on", "opened_on", "minimum", "storage", "notes", ...identity ? ["manufacturer", "catalogue", "lot"] : []];
      return Object.fromEntries(keys.map((key) => [key, element5(prefix + "-" + key).value]));
    }
    function renderEvents(target, events, unit = null) {
      const timeline = node3("ol", void 0, "inventory-timeline");
      for (const event of [...events].reverse()) {
        const item = node3("li"), title = `\u4FEE\u8BA2 ${event.revision} \xB7 ${actionNames2[event.kind]}`;
        const balance = unit ? ` \xB7 ${event.delta} ${unit} \u2192 ${event.balance} ${unit}` : "";
        const time = node3("time", dateTime.format(new Date(event.created_at)));
        time.dateTime = event.created_at;
        if (event.entry_id) {
          item.dataset.usageId = event.id;
          item.append(button2("\u6253\u5F00\u9886\u7528\u5B9E\u9A8C \xB7 " + event.entry_id.slice(0, 8), () => window.ColorLensFlow.openEntry(event.entry_id)));
        }
        item.append(node3("strong", title + balance), time, node3("small", event.actor_name + " \xB7 " + event.owner.slice(0, 8)), node3("p", event.reason, "inventory-event-reason"));
        const details = node3("details");
        details.append(node3("summary", "\u67E5\u770B\u5F53\u65F6\u7684\u53F0\u8D26\u5FEB\u7167"), node3("pre", JSON.stringify(event.data, null, 2)));
        item.append(details);
        timeline.append(item);
      }
      target.replaceChildren(timeline);
    }
    function renderOverview() {
      const sameWorkspace = previousWorkspace === workspace;
      for (const [key, value] of Object.entries(counters)) {
        const prior = value.textContent, next = String(listing.summary[key]);
        if (!sameWorkspace || document.documentElement.dataset.motion !== "full") {
          value.textContent = next;
          continue;
        }
        if (prior === next) continue;
        const outgoing = node3("span", void 0, "inventory-count-before");
        outgoing.dataset.count = prior;
        outgoing.setAttribute("aria-hidden", "true");
        const incoming = node3("span", next, "inventory-count-current");
        const finish = () => {
          if (incoming.parentElement === value) value.textContent = next;
        };
        incoming.addEventListener("animationend", finish, { once: true });
        incoming.addEventListener("animationcancel", finish, { once: true });
        value.dataset.direction = Number(next) > Number(prior) ? "up" : "down";
        value.replaceChildren(outgoing, incoming);
      }
      overview.hidden = false;
      previousWorkspace = workspace;
      const total = listing.summary.expired + listing.summary.soon;
      reminders.querySelector("summary").textContent = total ? `\u6709\u6548\u671F\u63D0\u9192 \xB7 ${total} \u4E2A\u6279\u6B21` : "\u6709\u6548\u671F\u63D0\u9192 \xB7 \u6682\u65E0";
      reminders.hidden = false;
      if (!sameWorkspace) reminders.open = total > 0;
      const list = reminders.querySelector("ul");
      list.replaceChildren();
      for (const reminder of listing.reminders) {
        const item = node3("li");
        item.append(
          button2(reminder.name + " \xB7 " + reminder.code, async (event) => {
            if (await mayReplace(event.currentTarget)) run(() => loadLot(reminder.id));
          }),
          node3("span", reminder.expires_on + " \xB7 " + (reminder.expiry === "expired" ? "\u5DF2\u8FC7\u671F" : expiryNames[reminder.expiry]))
        );
        list.append(item);
      }
      if (!total) list.append(node3("li", "\u4F7F\u7528\u4E2D\u7684\u6279\u6B21\u6CA1\u6709\u5DF2\u8FC7\u671F\u6216 30 \u5929\u5185\u5230\u671F\u7684\u8BB0\u5F55\u3002"));
      if (total > listing.reminders.length) list.append(node3("li", "\u4EC5\u5217\u51FA\u6700\u65E9\u7684 5 \u4E2A\u6279\u6B21\u3002\u53EF\u7528\u4E0B\u65B9\u7B5B\u9009\u67E5\u770B\u5176\u4F59\u8BB0\u5F55\u3002"));
    }
    function renderLots(previousRevisions) {
      element5("inventory-count").textContent = `\u5F53\u524D\u7B5B\u9009 ${listing.lots.length} \u4E2A\u6279\u6B21`;
      if (!listing.lots.length) {
        const empty = node3("div", void 0, "empty-result");
        const filtered = Boolean(element5("inventory-query").value.trim()) || element5("inventory-state").value !== "all" || element5("inventory-alert-filter").value !== "all";
        empty.append(node3("p", filtered ? "\u6CA1\u6709\u7B26\u5408\u7B5B\u9009\u6761\u4EF6\u7684\u6279\u6B21\u3002" : "\u6B64\u7A7A\u95F4\u8FD8\u6CA1\u6709\u5E93\u5B58\u6279\u6B21\u3002"));
        if (filtered) empty.append(button2("\u67E5\u770B\u5168\u90E8\u6279\u6B21", () => run(async () => {
          element5("inventory-query").value = "";
          element5("inventory-state").value = "all";
          element5("inventory-alert-filter").value = "all";
          await refreshList();
        }, element5("inventory-query"))));
        inventoryList.replaceChildren(empty);
        return;
      }
      const table3 = node3("table"), header = table3.createTHead(), head = header.insertRow(), body = table3.createTBody();
      table3.setAttribute("aria-label", "\u5E93\u5B58\u6279\u6B21");
      table3.setAttribute("role", "table");
      header.setAttribute("role", "rowgroup");
      head.setAttribute("role", "row");
      body.setAttribute("role", "rowgroup");
      const headings = ["\u54C1\u540D / \u7F16\u53F7", "\u6279\u6B21 / \u8D27\u53F7", "\u4F59\u91CF / \u9608\u503C", "\u767B\u8BB0\u6709\u6548\u671F", "\u72B6\u6001", "\u64CD\u4F5C"];
      for (const label of headings) {
        const heading = node3("th", label);
        heading.scope = "col";
        heading.setAttribute("role", "columnheader");
        head.append(heading);
      }
      for (const lot of listing.lots) {
        const row = body.insertRow();
        row.dataset.lotId = lot.id;
        row.setAttribute("role", "row");
        const priorRevision = previousRevisions.get(lot.id);
        row.toggleAttribute("data-revision-updated", priorRevision !== void 0 && priorRevision !== lot.revision);
        const name = node3("th");
        name.scope = "row";
        name.setAttribute("role", "rowheader");
        name.append(node3("strong", lot.name), node3("small", lot.code));
        row.append(name);
        const values = [
          [lot.lot, lot.catalogue],
          [lot.quantity + " " + lot.unit, "\u9608\u503C " + lot.minimum + " " + lot.unit],
          [lot.expires_on || "\u672A\u767B\u8BB0", lot.expires_on ? expiryNames[lot.alerts.expiry] : ""],
          [lot.status === "archived" ? "\u5DF2\u5F52\u6863" : "\u4F7F\u7528\u4E2D", lot.alerts.low_stock && lot.status === "active" ? "\u4F4E\u5E93\u5B58" : ""]
        ];
        for (const [value, detail] of values) {
          const cell2 = row.insertCell();
          cell2.dataset.label = headings[cell2.cellIndex];
          cell2.setAttribute("role", "cell");
          cell2.append(node3("span", value));
          if (detail) cell2.append(node3("small", detail));
        }
        const action = row.insertCell();
        action.setAttribute("role", "cell");
        action.append(button2("\u67E5\u770B\u6279\u6B21", async (event) => {
          if (await mayReplace(event.currentTarget)) run(() => loadLot(lot.id), element5("inventory-detail-title"));
        }));
        action.firstChild.dataset.inventoryRecord = lot.id;
        action.firstChild.setAttribute("aria-label", "\u67E5\u770B\u6279\u6B21 " + lot.code);
        row.dataset.alert = lot.status === "active" ? lot.alerts.expiry : "";
      }
      inventoryList.replaceChildren(table3);
    }
    function renderPurchases() {
      const purchases = listing.purchases;
      const groupOf = (item) => closedStates.has(item.status) ? "closed" : item.status;
      purchaseFilters.hidden = workspace === "private";
      purchaseFilters.replaceChildren();
      for (const [key, label] of Object.entries({ all: "\u5168\u90E8", ...purchaseStates })) {
        const count = key === "all" ? purchases.length : purchases.filter((item) => groupOf(item) === key).length;
        const control = button2(`${label} ${count}`, () => {
          purchaseFilter = key;
          renderPurchases();
          purchaseFilters.querySelector("[aria-pressed=true]").focus();
        });
        control.setAttribute("aria-pressed", String(purchaseFilter === key));
        purchaseFilters.append(control);
      }
      purchaseList.replaceChildren();
      const visible = purchases.filter((item) => purchaseFilter === "all" || groupOf(item) === purchaseFilter);
      for (const item of visible) {
        const article = node3("article", void 0, "template-card inventory-purchase");
        article.dataset.purchaseId = item.id;
        article.dataset.status = item.status;
        const open2 = button2("\u67E5\u770B\u7533\u8BF7", async (event) => {
          if (await mayReplace(event.currentTarget)) run(() => loadPurchase(item.id), element5("purchase-detail-title"));
        });
        open2.dataset.inventoryRecord = item.id;
        article.append(
          node3("span", statusNames[item.status], "inventory-purchase-status"),
          node3("h3", item.name),
          node3("p", `\u5DF2\u5230\u8D27 ${item.received} / ${item.quantity} ${item.unit} \xB7 \u9884\u8BA1\u603B\u989D \xA5${item.estimated_total}`),
          open2
        );
        purchaseList.append(article);
      }
      if (!visible.length) {
        const empty = node3("div", void 0, "empty-result");
        empty.append(node3("p", workspace === "private" ? "\u5207\u6362\u5230\u56E2\u961F\u7A7A\u95F4\u67E5\u770B\u91C7\u8D2D\u7533\u8BF7\u3002" : purchases.length ? "\u8BE5\u72B6\u6001\u6682\u65E0\u91C7\u8D2D\u7533\u8BF7\u3002" : "\u5F53\u524D\u56E2\u961F\u6682\u65E0\u91C7\u8D2D\u7533\u8BF7\u3002"));
        if (purchases.length) empty.append(button2("\u67E5\u770B\u5168\u90E8\u7533\u8BF7", () => {
          purchaseFilter = "all";
          renderPurchases();
          purchaseFilters.querySelector("[aria-pressed=true]").focus();
        }));
        purchaseList.append(empty);
      }
      markCurrentRecord();
    }
    async function refreshList(signal, token2 = viewSerial) {
      const previousRevisions = new Map(previousWorkspace === workspace ? listing?.lots.map((lot) => [lot.id, lot.revision]) : []);
      const count = element5("inventory-count");
      count.setAttribute("role", "status");
      count.textContent = "\u6B63\u5728\u8BFB\u53D6\u5E93\u5B58\u6279\u6B21\u2026";
      const finishLots = startListLoad(inventoryList), finishPurchases = startListLoad(purchaseList);
      try {
        const result = await request("/api/inventory/list", { ...teamInput(), q: element5("inventory-query").value, status: element5("inventory-state").value, alert: element5("inventory-alert-filter").value }, { signal });
        signal?.throwIfAborted();
        if (!isCurrent(token2)) return false;
        listing = result;
      } catch (error) {
        if (!signal?.aborted) count.textContent = "\u5E93\u5B58\u6279\u6B21\u672A\u80FD\u8F7D\u5165\u3002";
        throw error;
      } finally {
        finishLots();
        finishPurchases();
      }
      const privateSpace = workspace === "private";
      element5("purchase-heading").hidden = element5("purchase-heading-help").hidden = element5("purchase-rule").hidden = purchaseList.hidden = privateSpace;
      element5("inventory-role").textContent = listing.workspace + " \xB7 " + roleNames2[listing.role] + " \xB7 \u4E1A\u52A1\u65E5\u671F " + listing.business_date + "\uFF08Asia/Shanghai\uFF09";
      element5("inventory-new").hidden = !canWrite();
      element5("purchase-new").hidden = privateSpace || listing.role !== "editor";
      if (previousWorkspace !== workspace) purchaseFilter = "all";
      renderOverview();
      renderLots(previousRevisions);
      renderPurchases();
      return isCurrent(token2);
    }
    async function open(target, signal) {
      const token2 = ++viewSerial;
      if (target) clearDetail();
      const result = await request("/api/inventory", void 0, { signal });
      signal?.throwIfAborted();
      if (!isCurrent(token2)) return;
      settings2 = result;
      const select = element5("inventory-workspace");
      select.replaceChildren(...settings2.workspaces.map((item) => option2(item.team_id ?? "private", item.name)));
      for (const id of ["inventory-create-unit", "purchase-create-unit"]) {
        const input = element5(id), previous = input.value;
        input.replaceChildren(...settings2.units.map((unit) => option2(unit, unit)));
        input.value = settings2.units.includes(previous) ? previous : "mL";
      }
      if (!settings2.workspaces.some((item) => (item.team_id ?? "private") === workspace)) {
        workspace = "private";
        clearDetail();
      }
      if (target) {
        const [kind, id] = target.split("/");
        const record = await request(kind === "purchase" ? "/api/inventory/purchase" : "/api/inventory/detail", { id }, { signal });
        signal?.throwIfAborted();
        if (!isCurrent(token2)) return;
        workspace = record.team_id ?? "private";
        select.value = workspace;
        if (!await refreshList(signal, token2)) return;
        signal?.throwIfAborted();
        if (kind === "purchase") await showPurchase(record, signal, token2);
        else if (isCurrent(token2)) showLot(record);
        return;
      }
      select.value = workspace;
      if (!dirty) {
        const previous = selected;
        if (!await refreshList(signal, token2)) return;
        signal?.throwIfAborted();
        if (previous?.kind === "purchase") await loadPurchase(previous.record.id, signal, token2);
        if (previous?.kind === "lot") await loadLot(previous.record.id, signal, token2);
      }
      signal?.throwIfAborted();
      status(dirty ? "\u672A\u63D0\u4EA4\u8F93\u5165\u4ECD\u4FDD\u7559\uFF0C\u8BF7\u4FDD\u5B58\u6216\u4E3B\u52A8\u53D6\u6D88\u3002" : "\u53F0\u8D26\u5DF2\u8BFB\u53D6\uFF1B\u67E5\u770B\u4E0D\u81EA\u52A8\u4E0B\u8F7D\u6216\u4EA7\u751F\u5916\u90E8\u8BA2\u5355\u3002");
    }
    function inventoryActionVisibility() {
      const action = element5("inventory-action").value, numeric = ["consume", "add", "correct", "dispose"].includes(action);
      const canLink = action === "consume" && !selected?.record.team_id;
      element5("inventory-link-label").hidden = !canLink;
      if (!canLink) element5("inventory-entry").value = "";
      element5("inventory-action-quantity-label").hidden = !numeric;
      element5("inventory-action-quantity").disabled = !numeric;
      element5("inventory-action-quantity").required = numeric;
      element5("inventory-action-quantity-label").firstChild.textContent = (action === "correct" ? "\u6821\u6B63\u540E\u7684\u603B\u4F59\u91CF" : "\u672C\u6B21\u53D8\u5316\u91CF") + "\uFF08" + (selected?.record.unit ?? "") + "\uFF09";
      element5("inventory-action-metadata").hidden = action !== "edit";
      for (const input of element5("inventory-action-metadata").querySelectorAll("input,textarea")) input.disabled = action !== "edit";
    }
    function showLot(record) {
      selected = { kind: "lot", record };
      dirty = false;
      for (const id of ["purchase-detail", "inventory-create-form", "purchase-create-form"]) element5(id).hidden = true;
      element5("inventory-detail").hidden = false;
      element5("inventory-detail-title").textContent = record.code + " \xB7 " + record.name;
      element5("inventory-detail-summary").textContent = `${record.workspace} \xB7 ${record.quantity} ${record.unit} \xB7 ${record.status === "active" ? "\u4F7F\u7528\u4E2D" : "\u5DF2\u5F52\u6863"} \xB7 \u4FEE\u8BA2 ${record.revision} \xB7 ${record.alerts.low_stock ? "\u4F4E\u5E93\u5B58 \xB7 " : ""}${expiryNames[record.alerts.expiry]}`;
      element5("inventory-detail-title").tabIndex = -1;
      markCurrentRecord();
      const link = element5("inventory-entry");
      link.replaceChildren(new Option("\u6682\u4E0D\u5173\u8054", ""));
      if (!record.team_id) request("/api/flow/index").then(({ entries }) => {
        if (selected?.record !== record) return;
        for (const e of entries) {
          const opt = new Option(e.title + " \xB7 " + (e.date || "\u672A\u586B\u65E5\u671F") + " \xB7 " + e.id.slice(0, 8), e.id);
          opt.dataset.revision = String(e.revision);
          link.append(opt);
        }
      }).catch(() => {
        if (selected?.record === record) link.options[0].textContent = "\u672A\u80FD\u8BFB\u53D6\u5B9E\u9A8C\uFF0C\u6682\u4E0D\u5173\u8054";
      });
      const metadata = element5("inventory-metadata");
      metadata.replaceChildren();
      for (const [label, value] of [["\u5382\u5BB6", record.manufacturer], ["\u8D27\u53F7", record.catalogue], ["\u6279\u6B21", record.lot], ["\u6709\u6548\u671F", record.expires_on], ["\u5F00\u5C01\u65E5\u671F", record.opened_on], ["\u4F4D\u7F6E / \u6761\u4EF6", record.storage], ["\u5907\u6CE8", record.notes]]) metadata.append(node3("dt", label), node3("dd", value || "\u672A\u586B\u5199"));
      element5("inventory-action-form").hidden = !["owner", "editor"].includes(record.role);
      element5("inventory-action-form").reset();
      for (const key of ["name", "expires_on", "opened_on", "minimum", "storage", "notes"]) element5("inventory-edit-" + key).value = record[key];
      const actions2 = element5("inventory-action");
      for (const item of actions2.options) item.disabled = record.status === "archived" ? item.value !== "restore" : item.value === "restore" || item.value === "consume" && record.alerts.expiry === "expired";
      actions2.value = record.status === "archived" ? "restore" : record.alerts.expiry === "expired" ? "dispose" : "consume";
      inventoryActionVisibility();
      renderEvents(element5("inventory-events"), record.events, record.unit);
      const receipts = element5("inventory-receipts");
      receipts.replaceChildren();
      for (const item of record.receipts) {
        const paragraph = node3("p", `${item.reference} \xB7 ${item.quantity} ${record.unit} \xB7 ${item.created_at} `);
        paragraph.append(button2("\u67E5\u770B\u91C7\u8D2D\u6765\u6E90", () => window.ColorLensNotebook.openPage("inventory", "purchase/" + item.purchase_id)));
        receipts.append(paragraph);
      }
      if (!record.receipts.length) receipts.append(node3("p", "\u6682\u65E0\u91C7\u8D2D\u6765\u6E90\uFF1B\u624B\u5DE5\u767B\u8BB0/\u8865\u5165\u4E0D\u7B49\u4E8E\u5DF2\u7ECF\u5BA1\u6279\u91C7\u8D2D\u3002"));
      element5("inventory-detail").scrollIntoView({ block: "start" });
      status("\u6279\u6B21\u53F0\u8D26\u5DF2\u8BFB\u53D6\uFF1B\u8EAB\u4EFD\u3001\u5355\u4F4D\u56FA\u5B9A\uFF0C\u4FEE\u8BA2\u53EA\u8FFD\u52A0\u6D41\u6C34\u3002");
    }
    async function loadLot(id, signal, token2 = viewSerial) {
      const record = await request("/api/inventory/detail", { id }, { signal });
      signal?.throwIfAborted();
      if (isCurrent(token2)) showLot(record);
    }
    function receiveVisibility() {
      const existing = element5("receive-mode").value === "existing";
      element5("receive-existing-label").hidden = !existing;
      element5("receive-lot").disabled = !existing;
      element5("receive-lot").required = existing;
      element5("receive-new-fields").hidden = existing;
      for (const input of element5("receive-new-fields").querySelectorAll("input,textarea")) input.disabled = existing;
    }
    async function showPurchase(record, signal, token2 = viewSerial) {
      if (!isCurrent(token2)) return false;
      selected = { kind: "purchase", record };
      dirty = false;
      for (const id of ["inventory-detail", "inventory-create-form", "purchase-create-form"]) element5(id).hidden = true;
      element5("purchase-detail").hidden = false;
      element5("purchase-detail-title").textContent = record.name + " \xB7 " + statusNames[record.status];
      element5("purchase-detail-summary").textContent = `${record.workspace} \xB7 \u5DF2\u5230 ${record.received} / \u6279\u51C6 ${record.quantity} ${record.unit} \xB7 \u5269\u4F59 ${record.remaining} ${record.unit} \xB7 \u9884\u8BA1\u603B\u989D CNY ${record.estimated_total}\uFF08\u975E\u5B9E\u9645\u4ED8\u6B3E\uFF09 \xB7 \u4FEE\u8BA2 ${record.revision}`;
      element5("purchase-metadata").textContent = `\u5382\u5BB6\uFF1A${record.manufacturer || "\u672A\u586B\u5199"}
\u8D27\u53F7\uFF1A${record.catalogue || "\u672A\u586B\u5199"}
\u4F9B\u5E94\u5546\uFF1A${record.supplier || "\u672A\u586B\u5199"}
\u7533\u8BF7\u8005\u8D26\u53F7\uFF1A${record.creator}
\u7533\u8BF7\u539F\u56E0\uFF1A${record.justification}
\u5907\u6CE8\uFF1A${record.notes}`;
      element5("purchase-detail-title").tabIndex = -1;
      markCurrentRecord();
      const write = ["owner", "editor"].includes(record.role), owner = record.role === "owner", own = record.creator === settings2.user_id, allowed = write ? ["comment"] : [];
      if (owner && record.status === "pending" && !own) allowed.push("approve", "reject");
      if (write && (owner || own) && ["pending", "approved"].includes(record.status) && record.received === "0") allowed.push("cancel");
      if (owner && record.status === "partial") allowed.push("close");
      element5("purchase-action-form").hidden = !allowed.length;
      element5("purchase-action-form").reset();
      element5("purchase-action").replaceChildren(...allowed.map((action) => option2(action, actionNames2[action])));
      renderEvents(element5("purchase-events"), record.events);
      const receipts = element5("purchase-receipts");
      receipts.replaceChildren();
      for (const item of record.receipts) {
        const paragraph = node3("p", `${item.reference} \xB7 ${item.quantity} ${record.unit} \xB7 ${item.created_at} `);
        paragraph.append(button2("\u6279\u6B21 " + item.code, () => window.ColorLensNotebook.openPage("inventory", "lot/" + item.lot_id)));
        receipts.append(paragraph);
      }
      if (!record.receipts.length) receipts.append(node3("p", "\u5C1A\u672A\u8BB0\u5F55\u5230\u8D27\u3002"));
      const receive = write && ["approved", "partial"].includes(record.status);
      const receiveForm = element5("inventory-receive-form");
      receiveForm.hidden = true;
      receiveForm.reset();
      targets = [];
      if (receive) {
        const all = await request("/api/inventory/list", { team_id: record.team_id, status: "active" }, { signal });
        signal?.throwIfAborted();
        if (!isCurrent(token2) || selected?.record !== record) return false;
        const normalize = (value) => value.trim().normalize("NFC").toUpperCase();
        targets = all.lots.filter((lot) => lot.unit === record.unit && normalize(lot.manufacturer) === normalize(record.manufacturer) && normalize(lot.catalogue) === normalize(record.catalogue) && (record.catalogue || normalize(lot.name) === normalize(record.name)));
      }
      element5("receive-lot").replaceChildren(option2("", "\u8BF7\u9009\u62E9\u5339\u914D\u6279\u6B21"), ...targets.map((lot) => option2(lot.id, lot.code + " \xB7 " + lot.lot + " \xB7 " + lot.quantity + " " + lot.unit)));
      receiveVisibility();
      receiveForm.hidden = !receive;
      element5("purchase-detail").scrollIntoView({ block: "start" });
      status("\u91C7\u8D2D\u7533\u8BF7\u5DF2\u8BFB\u53D6\uFF1B\u5BA1\u6279\u4E0D\u81EA\u52A8\u4E0B\u5355\u3001\u4ED8\u6B3E\u6216\u53D1\u90AE\u4EF6\u3002");
      return true;
    }
    async function loadPurchase(id, signal, token2 = viewSerial) {
      const record = await request("/api/inventory/purchase", { id }, { signal });
      signal?.throwIfAborted();
      if (isCurrent(token2)) await showPurchase(record, signal, token2);
    }
    async function afterMutation(kind, record, token2 = viewSerial) {
      if (!isCurrent(token2)) return;
      dirty = false;
      if (!await refreshList(void 0, token2) || !isCurrent(token2)) return;
      if (kind === "purchase") await showPurchase(record, void 0, token2);
      else if (isCurrent(token2)) showLot(record);
    }
    element5("inventory-workspace").onchange = async (event) => {
      const select = event.currentTarget, next = select.value;
      select.value = workspace;
      if (!await mayReplace(select)) return;
      run(async () => {
        workspace = next;
        select.value = workspace;
        clearDetail();
        element5("inventory-query").value = "";
        await refreshList();
        status("\u5DF2\u5207\u6362\u7A7A\u95F4\uFF0C\u539F\u7A7A\u95F4\u5E93\u5B58\u4E0D\u4F1A\u8F6C\u79FB\u6216\u5171\u4EAB\u3002");
      });
    };
    element5("inventory-refresh").onclick = async (event) => {
      if (await mayReplace(event.currentTarget)) run(async () => {
        dirty = false;
        await open();
      });
    };
    filterForm.onsubmit = (event) => {
      event.preventDefault();
      run(refreshList);
    };
    element5("inventory-new").onclick = async (event) => {
      if (!await mayReplace(event.currentTarget)) return;
      clearDetail();
      element5("inventory-create-form").reset();
      element5("inventory-create-unit").value = "mL";
      element5("inventory-create-form").hidden = false;
      element5("inventory-consent-label").hidden = workspace === "private";
      element5("inventory-consent").required = workspace !== "private";
      element5("inventory-create-form").scrollIntoView({ block: "start" });
    };
    element5("purchase-new").onclick = async (event) => {
      if (!await mayReplace(event.currentTarget)) return;
      clearDetail();
      element5("purchase-create-form").reset();
      element5("purchase-create-unit").value = "mL";
      element5("purchase-create-form").hidden = false;
    };
    for (const prefix of ["inventory", "purchase"]) element5(prefix + "-create-cancel").onclick = async (event) => {
      if (await mayReplace(event.currentTarget)) {
        element5(prefix + "-create-form").hidden = true;
        dirty = false;
      }
    };
    element5("inventory-create-form").onsubmit = (event) => run.submit(event, async () => {
      const token2 = viewSerial;
      const record = await request("/api/inventory/create", { ...teamInput(), code: element5("inventory-create-code").value, ...readMetadata("inventory-create", true), unit: element5("inventory-create-unit").value, quantity: element5("inventory-create-quantity").value, consent: element5("inventory-consent").checked });
      await afterMutation("lot", record, token2);
      if (isCurrent(token2)) status("\u6279\u6B21\u5DF2\u767B\u8BB0\uFF1B\u79C1\u4EBA\u5B9E\u9A8C\u548C\u5176\u4ED6\u7A7A\u95F4\u8D44\u6599\u6CA1\u6709\u516C\u5F00\u3002");
    });
    element5("inventory-action").onchange = inventoryActionVisibility;
    element5("inventory-action-form").onsubmit = (event) => run.submit(event, async () => {
      const token2 = viewSerial, target = selected?.record;
      if (!target) return;
      const record = await request("/api/inventory/action", { id: target.id, revision: target.revision, action: element5("inventory-action").value, entry_id: element5("inventory-entry").value || null, entry_revision: Number(element5("inventory-entry").selectedOptions[0]?.dataset.revision) || null, quantity: element5("inventory-action-quantity").value, ...readMetadata("inventory-edit"), reason: element5("inventory-action-reason").value });
      if (!isCurrent(token2) || selected?.record !== target) return;
      await afterMutation("lot", record, token2);
      if (isCurrent(token2)) status("\u5E93\u5B58\u53D8\u5316\u5DF2\u4FDD\u5B58\u4E3A\u65B0\u6D41\u6C34\u3002");
    });
    element5("purchase-create-form").onsubmit = (event) => run.submit(event, async () => {
      const token2 = viewSerial;
      const record = await request("/api/inventory/purchase-create", { ...teamInput(), name: element5("purchase-create-name").value, manufacturer: element5("purchase-create-manufacturer").value, catalogue: element5("purchase-create-catalogue").value, supplier: element5("purchase-create-supplier").value, quantity: element5("purchase-create-quantity").value, unit: element5("purchase-create-unit").value, estimated_total: element5("purchase-create-estimated").value, reason: element5("purchase-create-reason").value, notes: element5("purchase-create-notes").value, consent: element5("purchase-consent").checked });
      await afterMutation("purchase", record, token2);
      if (isCurrent(token2)) status("\u5DF2\u63D0\u4EA4\u5F85\u5BA1\u6279\u7533\u8BF7\uFF0C\u6CA1\u6709\u53D1\u8D77\u771F\u5B9E\u8BA2\u5355\u6216\u4ED8\u6B3E\u3002");
    });
    element5("purchase-action-form").onsubmit = (event) => run.submit(event, async () => {
      const token2 = viewSerial, action = element5("purchase-action").value;
      const purchase = selected.record, reason = element5("purchase-action-reason").value;
      if (["cancel", "close"].includes(action) && !await confirmWorkspaceAction(
        page,
        action === "close" ? "\u5173\u95ED\u672A\u5230\u8D27\u4F59\u91CF" : "\u53D6\u6D88\u91C7\u8D2D\u7533\u8BF7",
        "\u6B64\u64CD\u4F5C\u4EC5\u66F4\u65B0\u5E73\u53F0\u91C7\u8D2D\u53F0\u8D26\u3002\u5B9E\u9645\u4F9B\u5E94\u5546\u8BA2\u5355\u9700\u53E6\u884C\u5904\u7406\u3002"
      )) return;
      if (!isCurrent(token2) || selected?.record !== purchase) return;
      const record = await request("/api/inventory/purchase-action", { id: purchase.id, revision: purchase.revision, action, reason });
      if (!isCurrent(token2) || selected?.record !== purchase) return;
      await afterMutation("purchase", record, token2);
      if (isCurrent(token2)) status("\u91C7\u8D2D\u5904\u7406\u5DF2\u4FDD\u5B58\uFF0C\u5386\u53F2\u7533\u8BF7\u4E0E\u5230\u8D27\u8BB0\u5F55\u672A\u8986\u76D6\u3002");
    });
    element5("receive-mode").onchange = receiveVisibility;
    element5("inventory-receive-form").onsubmit = (event) => run.submit(event, async () => {
      const token2 = viewSerial, purchase = selected?.record;
      if (!purchase) return;
      const existing = element5("receive-mode").value === "existing", target = targets.find((lot) => lot.id === element5("receive-lot").value), result = await request("/api/inventory/receive", { id: purchase.id, revision: purchase.revision, reference: element5("receive-reference").value, quantity: element5("receive-quantity").value, reason: element5("receive-reason").value, ...existing ? { lot_id: element5("receive-lot").value, lot_revision: target?.revision } : { code: element5("receive-code").value, lot: element5("receive-lot-number").value, expires_on: element5("receive-expires").value, minimum: element5("receive-minimum").value, storage: element5("receive-storage").value, notes: element5("receive-notes").value } });
      if (!isCurrent(token2) || selected?.record !== purchase) return;
      await afterMutation("purchase", result.purchase, token2);
      if (isCurrent(token2)) status(result.replayed ? "\u6B64\u5230\u8D27\u7F16\u53F7\u5DF2\u8BB0\u8D26\uFF0C\u672C\u6B21\u4EC5\u8FD4\u56DE\u73B0\u72B6\uFF0C\u6CA1\u6709\u91CD\u590D\u5165\u5E93\u3002" : "\u5230\u8D27\u6570\u91CF\u3001\u5E93\u5B58\u4E0E\u91C7\u8D2D\u72B6\u6001\u5DF2\u5728\u540C\u4E00\u4E8B\u52A1\u5185\u4FDD\u5B58\u3002");
    });
    element5("inventory-detail-refresh").onclick = async (event) => {
      if (await mayReplace(event.currentTarget)) run(() => loadLot(selected.record.id));
    };
    element5("purchase-detail-refresh").onclick = async (event) => {
      if (await mayReplace(event.currentTarget)) run(() => loadPurchase(selected.record.id));
    };
    for (const [id, kind, route] of [["inventory-export", "lot", "/api/inventory/archive"], ["purchase-export", "purchase", "/api/inventory/purchase-archive"]]) element5(id).onclick = () => run(async () => {
      const archive = await request(route, { id: selected.record.id });
      saveBlob(new Blob([JSON.stringify(archive, null, 2)], { type: "application/json" }), "ColorLens-" + kind + "-" + selected.record.id + ".json");
      status("\u5DF2\u4E3B\u52A8\u5BFC\u51FA\u5355\u4EFD\u53F0\u8D26\uFF0C\u4E0D\u662F\u6574\u4E2A\u7A7A\u95F4\u5907\u4EFD\u6216\u8D22\u52A1\u51ED\u8BC1\u3002");
    });
    page.addEventListener("input", (event) => {
      if (event.target.closest("form") && !event.target.closest("#inventory-filter-form")) dirty = true;
    });
    window.addEventListener("beforeunload", (event) => {
      if (dirty || page.inert) {
        event.preventDefault();
        event.returnValue = "";
      }
    });
    function leave() {
      viewSerial++;
      dirty = false;
    }
    return { open, mayReplace, leave };
  }

  // engine/web/equipment-schedule.mjs
  var minute = 6e4;
  var halfHour = 30 * minute;
  var day = 864e5;
  var pad = (n) => String(n).padStart(2, "0");
  function localInput(value) {
    const d = new Date(value);
    return new Date(d.getTime() - d.getTimezoneOffset() * minute).toISOString().slice(0, 16);
  }
  var dateKey = (value) => localInput(value).slice(0, 10);
  var moveDate = (date, days) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
  var weekday = new Intl.DateTimeFormat("zh-CN", { weekday: "short" });
  var shortDate = (d) => d.getMonth() + 1 + "\u6708" + d.getDate() + "\u65E5";
  var clock = (t) => localInput(t).slice(11);
  var intersects = (a, b, start, end) => a < end && b > start;
  var labels2 = { past: "\u5DF2\u8FC7\u671F", busy: "\u5DF2\u5360\u7528", mine: "\u6211\u7684\u9884\u7EA6", using: "\u4F7F\u7528\u4E2D", maintenance: "\u7EF4\u62A4\u4E2D", retired: "\u5DF2\u9000\u5F79", free: "\u7A7A\u95F2", invalid: "\u4E0D\u53EF\u7528" };
  var canEdit = (device) => ["owner", "editor"].includes(device.role);
  var canReserve = (device) => canEdit(device) && device.status === "available";
  function twoWeeks(now2) {
    const base = new Date(now2);
    return Array.from({ length: 14 }, (_, i) => moveDate(base, i));
  }
  function scheduleProblem(device, start, end, now2, manual = false) {
    if (!device || !canEdit(device)) return "\u53EA\u8BFB\u6743\u9650\uFF0C\u65E0\u6CD5\u9884\u7EA6\u3002";
    if (device.status !== "available") return "\u8BBE\u5907" + (labels2[device.status] || "\u4E0D\u53EF\u7528") + "\uFF0C\u65E0\u6CD5\u9884\u7EA6\u3002";
    if (!Number.isFinite(start) || !Number.isFinite(end)) return "\u8BF7\u9009\u62E9\u5B8C\u6574\u7684\u8D77\u6B62\u65F6\u95F4\u3002";
    if (end <= start) return "\u7ED3\u675F\u65F6\u95F4\u5E94\u665A\u4E8E\u5F00\u59CB\u65F6\u95F4\u3002";
    if (start < now2 - (manual ? 15 * minute : 0) || end <= now2) return "\u65F6\u6BB5\u5DF2\u8FC7\u671F\uFF0C\u8BF7\u91CD\u65B0\u9009\u62E9\u3002";
    if (start > now2 + 365 * day) return "\u5F00\u59CB\u65F6\u95F4\u987B\u5728\u672A\u6765\u4E00\u5E74\u5185\u3002";
    if (end - start < minute || end - start > 7 * day) return "\u65F6\u957F\u987B\u5728 1 \u5206\u949F\u81F3 7 \u5929\u4E4B\u95F4\u3002";
    if (!manual && end > moveDate(new Date(now2), 14).getTime()) return "\u8D85\u51FA\u4E24\u5468\u8303\u56F4\uFF0C\u8BF7\u7F29\u77ED\u65F6\u957F\u6216\u6539\u7528\u81EA\u7531\u65F6\u95F4\u3002";
    const conflict = device.bookings.find((b) => b.status === "confirmed" && intersects(b.starts_at, b.ends_at, start, end));
    if (conflict) return "\u4E0E " + shortDate(new Date(conflict.starts_at)) + " " + clock(conflict.starts_at) + " \u7684\u9884\u7EA6\u51B2\u7A81\uFF0C\u8BF7\u6362\u65F6\u95F4\u3002";
    return "";
  }
  function slotState(device, start, now2) {
    if (device.status !== "available") return device.status === "maintenance" ? "maintenance" : "retired";
    if (!Number.isFinite(start)) return "invalid";
    let occupied = "";
    for (const booking of device.bookings) {
      if (booking.status !== "confirmed" || !intersects(booking.starts_at, booking.ends_at, start, start + halfHour)) continue;
      if (booking.started_at != null) return "using";
      if (booking.owner === device.user_id) occupied = "mine";
      else if (!occupied) occupied = "busy";
    }
    if (occupied) return occupied;
    return start < now2 ? "past" : "free";
  }
  function parseLocal(value) {
    const t = Date.parse(value);
    return Number.isFinite(t) && localInput(t) === value ? t : NaN;
  }
  var paths = {
    back: "M20 12H4m7-7-7 7 7 7",
    calendar: "M4 5h16v16H4zM8 3v4m8-4v4M4 10h16M8 14h1m3 0h1m3 0h1m-9 3h1m3 0h1",
    check: "m4 12 5 5L20 6",
    clock: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l3 2",
    refresh: "M20 11a8 8 0 0 0-14-5L3 9m0-5v5h5M4 13a8 8 0 0 0 14 5l3-3m0 5v-5h-5",
    lock: "M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3m-4 4v3",
    tool: "M20 4l-5 5-2-2 4-5a6 6 0 0 0-7 7l-7 8a2.8 2.8 0 0 0 4 4l8-7a6 6 0 0 0 5-10z",
    list: "M8 6h13M8 12h13M8 18h13M3 6h1m-1 6h1m-1 6h1"
  };
  var scheduleIcon = (name) => `<svg class="eq-symbol" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[name]}"/></svg>`;
  var scheduleMarkup = `
  <section id="equipment-schedule" aria-labelledby="equipment-schedule-title">
    <div class="eq-week">
      <div class="eq-period">
        <h3 id="equipment-schedule-title">${scheduleIcon("calendar")}\u9884\u7EA6\u5468\u5386</h3>
        <span id="equipment-schedule-range"></span>
        <div class="eq-switch" role="group" aria-label="\u4ECE\u4ECA\u5929\u8D77\u7684\u4E24\u5468">
          <button type="button" data-week="0" id="equipment-schedule-week-0">\u7B2C 1 \u5468</button>
          <button type="button" data-week="1" id="equipment-schedule-week-1">\u7B2C 2 \u5468</button>
        </div>
      </div>
      <div id="equipment-schedule-scroll">
        <table id="equipment-schedule-grid" aria-label="\u672C\u673A\u65F6\u95F4\uFF0C\u6BCF\u683C 30 \u5206\u949F\uFF0C\u65B9\u5411\u952E\u79FB\u52A8\uFF0C\u56DE\u8F66\u9009\u62E9">
          <thead></thead><tbody></tbody>
        </table>
      </div>
      <div class="eq-legend">
        <span data-key="free">\u7A7A\u95F2</span><span data-key="past">\u5DF2\u8FC7</span><span data-key="selected">\u9009\u4E2D</span><span data-key="mine">\u6211\u7684\u9884\u7EA6</span>
        <span data-key="busy">\u5360\u7528</span><span data-key="using">\u4F7F\u7528\u4E2D</span><span data-key="maintenance">\u7EF4\u62A4</span>
        <button id="equipment-schedule-now" type="button">${scheduleIcon("clock")}\u6B64\u523B</button>
      </div>
    </div>
    <aside class="eq-confirm" aria-label="\u9884\u7EA6\u786E\u8BA4">
      <form id="equipment-book-form" novalidate>
        <div class="eq-confirm-head">
          <h3>\u786E\u8BA4\u9884\u7EA6</h3>
          <button type="button" id="equipment-book-free" aria-expanded="false" aria-controls="equipment-book-times">\u81EA\u7531\u65F6\u95F4</button>
        </div>
        <div class="eq-choice">
          <strong id="equipment-book-device"></strong>
          <span id="equipment-book-date"></span>
          <b id="equipment-book-range"></b>
          <button type="button" class="button secondary" id="equipment-book-return-week" hidden>\u8FD4\u56DE\u6240\u9009\u5468</button>
        </div>
        <div id="equipment-book-times" hidden>
          <label>\u5F00\u59CB\u65F6\u95F4<input id="equipment-book-start" type="datetime-local" required></label>
          <label>\u7ED3\u675F\u65F6\u95F4<input id="equipment-book-end" type="datetime-local" required></label>
          <small>\u53EF\u8865\u767B 15 \u5206\u949F\u5185\u5F00\u59CB\u4E14\u5C1A\u672A\u7ED3\u675F\u7684\u65F6\u6BB5\u3002\u70B9\u5468\u5386\u5C06\u91CD\u65B0\u9009\u62E9 30 \u5206\u949F\u3002</small>
        </div>
        <div id="equipment-book-presets">
          <span>\u4F7F\u7528\u65F6\u957F <small>\u5206\u949F</small></span>
          <div id="equipment-book-duration" class="eq-switch" role="group" aria-label="\u4F7F\u7528\u65F6\u957F\uFF08\u5206\u949F\uFF09">
            ${[30, 60, 90, 120, "custom"].map((n) => `<button type="button" data-duration="${n}">${n === "custom" ? "\u81EA\u5B9A\u4E49" : n}</button>`).join("")}
          </div>
          <label id="equipment-custom-field" hidden>\u81EA\u5B9A\u4E49\u5206\u949F\u6570<input type="number" min="1" max="10080" step="1" id="equipment-book-custom" value="150"></label>
        </div>
        <label>\u9884\u7EA6\u7528\u9014 <small>\u9009\u586B</small><textarea id="equipment-book-purpose" maxlength="500" rows="2" placeholder="\u586B\u5199\u672C\u6B21\u4F7F\u7528\u76EE\u7684"></textarea></label>
        <label id="equipment-entry-field">\u5173\u8054\u5B9E\u9A8C <small>\u9009\u586B</small><select id="equipment-book-entry"><option value="">\u6682\u4E0D\u5173\u8054</option></select></label>
        <div class="eq-submit">
          <p id="equipment-book-hint" role="status" aria-live="polite"></p>
          <button type="submit" class="button primary" id="equipment-book-save" disabled>${scheduleIcon("check")}\u786E\u8BA4\u9884\u7EA6</button>
        </div>
      </form>
      <div id="equipment-book-locked" hidden>
        ${scheduleIcon("lock")}<h3></h3><p></p>
        <button type="button" class="button secondary" id="equipment-locked-manage">\u8BBE\u5907\u7EF4\u62A4</button>
      </div>
    </aside>
  </section>`;
  var byId = (id) => document.getElementById("equipment-" + id);
  function part(parent, tag3, text2) {
    const el = document.createElement(tag3);
    if (text2 !== void 0) el.textContent = text2;
    parent.append(el);
    return el;
  }
  function mountSchedule(page, { changed, isCurrent }) {
    const root = byId("schedule"), table3 = byId("schedule-grid"), scroll = byId("schedule-scroll");
    const form = byId("book-form"), start = byId("book-start"), end = byId("book-end");
    const entry = byId("book-entry"), custom = byId("book-custom"), hint = byId("book-hint");
    const weeks = root.querySelectorAll("[data-week]"), durations = root.querySelectorAll("[data-duration]");
    let device, dates, week = 0, mode = "30", manual = false, cells = [], ticker, receipt = "";
    const live = () => device && isCurrent(device) && !page.inert && !page.hidden && !root.closest("[hidden]");
    const duration = () => Number(mode === "custom" ? custom.value : mode);
    const validLength = () => Number.isInteger(duration()) && duration() > 0 && duration() <= 10080;
    const toEnd = (at) => Number.isFinite(at) && validLength() ? localInput(at + duration() * minute) : "";
    function outsideWeek(from, until) {
      const first2 = dates[week * 7];
      return !manual && until > from && !intersects(from, until, +first2, +moveDate(first2, 7));
    }
    function problem(now2) {
      if (!manual && !validLength()) return "\u8BF7\u8F93\u5165 1 \u81F3 10080 \u4E4B\u95F4\u7684\u6574\u6570\u5206\u949F\u6570\u3002";
      if (!start.value && !manual) return "\u70B9\u9009\u7A7A\u95F2\u683C\uFF0C\u6BCF\u683C 30 \u5206\u949F\u3002";
      if (!manual && end.value !== toEnd(parseLocal(start.value))) return "\u8BF7\u91CD\u65B0\u9009\u62E9\u5F00\u59CB\u65F6\u6BB5\u3002";
      const from = parseLocal(start.value), until = parseLocal(end.value);
      const invalid = scheduleProblem(device, from, until, now2, manual);
      if (invalid) return invalid;
      if (outsideWeek(from, until)) return "\u6240\u9009\u65F6\u6BB5\u4E0D\u5728\u5F53\u524D\u5468\uFF0C\u8BF7\u8FD4\u56DE\u6838\u5BF9\u6216\u91CD\u65B0\u9009\u65F6\u3002";
      if (entry.selectedOptions[0]?.dataset.stale) return "\u5173\u8054\u5B9E\u9A8C\u6709\u53D8\u52A8\uFF0C\u8BF7\u91CD\u65B0\u9009\u62E9\u6216\u53D6\u6D88\u5173\u8054\u3002";
      return "";
    }
    function update(now2 = Date.now()) {
      const from = parseLocal(start.value), until = parseLocal(end.value), issue = problem(now2);
      const ready2 = Number.isFinite(from), complete = ready2 && until > from;
      const display = byId("book-range");
      const away = outsideWeek(from, until);
      const index = away ? dates.findIndex((d) => dateKey(d) === dateKey(from)) : -1;
      const back = byId("book-return-week");
      back.hidden = index < 0;
      if (index >= 0) back.textContent = "\u8FD4\u56DE\u7B2C " + (Math.floor(index / 7) + 1) + " \u5468\u6838\u5BF9";
      byId("book-date").textContent = ready2 ? (away ? "\u5DF2\u9009 \xB7 " : "") + dateKey(from) + "  " + weekday.format(from) : "\u672C\u673A\u65F6\u95F4";
      display.textContent = complete ? clock(from) + " \u2013 " + (dateKey(from) !== dateKey(until) ? shortDate(new Date(until)) + " " : "") + clock(until) : manual ? "\u586B\u5199\u8D77\u6B62\u65F6\u95F4" : "\u8BF7\u9009\u62E9\u65F6\u6BB5";
      display.classList.toggle("eq-prompt", !complete);
      byId("book-save").disabled = !!issue;
      hint.textContent = receipt || issue || (until - from) / minute + " \u5206\u949F \xB7 \u65F6\u6BB5\u53EF\u9884\u7EA6";
      hint.dataset.tone = receipt ? "saved" : issue ? ready2 || !validLength() ? "error" : "quiet" : "ok";
      byId("book-free").setAttribute("aria-expanded", String(manual));
      byId("book-free").textContent = manual ? "\u5468\u5386\u9009\u65F6" : "\u81EA\u7531\u65F6\u95F4";
      byId("book-times").hidden = !manual;
      byId("book-presets").hidden = manual;
      byId("custom-field").hidden = mode !== "custom";
      for (const b of durations) b.setAttribute("aria-pressed", String(b.dataset.duration === mode));
      for (const b of weeks) {
        const i = Number(b.dataset.week);
        b.setAttribute("aria-pressed", String(i === week));
        b.classList.toggle("eq-has-choice", complete && dates.slice(i * 7, i * 7 + 7).some((d) => dateKey(d) === dateKey(from)));
      }
      const previous = [];
      let firstAvailable, selectedStart, tab;
      for (const { button: button4, t, col, row } of cells) {
        const state2 = slotState(device, t, now2);
        const on = complete && intersects(t, t + halfHour, from, until);
        const first2 = on && from >= t, last = on && until <= t + halfHour;
        const blocked = state2 === "free" && (!canEdit(device) || !manual && validLength() && duration() !== 30 && scheduleProblem(device, t, t + duration() * minute, now2));
        const label = labels2[state2];
        let text2 = "";
        if (on && !issue) text2 = first2 ? clock(from) : last ? clock(until) : "\xB7";
        else if (on && issue) text2 = "\u51B2\u7A81";
        else if (state2 !== "free" && state2 !== "past" && (previous[col] !== state2 || row % 8 === 0)) text2 = label;
        if (button4.textContent !== text2) button4.textContent = text2;
        previous[col] = state2;
        button4.dataset.state = state2;
        button4.disabled = state2 !== "free" || !!blocked;
        button4.setAttribute("aria-pressed", String(on));
        button4.classList.toggle("eq-first", first2);
        button4.classList.toggle("eq-last", last);
        button4.classList.toggle("eq-invalid", on && !!issue);
        const reason = on ? issue || "\u5DF2\u9009\u62E9" : blocked === true ? "\u53EA\u8BFB" : blocked || (manual && state2 === "free" ? "\u5207\u6362\u5230\u5468\u5386\u5E76\u9009\u62E9 30 \u5206\u949F" : label);
        button4.title = button4.dataset.date + " " + button4.dataset.time + " \xB7 " + reason;
        button4.setAttribute("aria-label", button4.title);
        if (!button4.disabled) {
          if (!firstAvailable && row >= 16) firstAvailable = button4;
          if (first2) selectedStart = button4;
          if (button4 === document.activeElement) tab = button4;
        }
        button4.tabIndex = -1;
      }
      const focus = tab || selectedStart || firstAvailable || table3.querySelector("button:enabled");
      if (focus) focus.tabIndex = 0;
    }
    function scrollToRow(row) {
      const tr = table3.tBodies[0].rows[Math.max(0, row)];
      if (tr) scroll.scrollTop = tr.offsetTop - table3.tHead.offsetHeight;
    }
    function renderWeek(position = true) {
      const shown = dates.slice(week * 7, week * 7 + 7), first2 = shown[0], last = shown[6];
      const title = first2.getFullYear() + " \u5E74 " + shortDate(first2) + " \u2013 " + (last.getFullYear() !== first2.getFullYear() ? last.getFullYear() + " \u5E74 " : "") + shortDate(last);
      byId("schedule-range").textContent = title;
      root.dataset.weekIndex = String(week);
      const header = document.createElement("tr");
      part(header, "th", "\u65F6\u95F4").scope = "col";
      for (const d of shown) {
        const th = part(header, "th");
        th.scope = "col";
        th.dataset.date = dateKey(d);
        const today = +d === +dates[0];
        if (today) th.setAttribute("aria-current", "date");
        part(th, "span", today ? "\u4ECA\u5929" : weekday.format(d));
        part(th, "b", pad(d.getMonth() + 1) + "/" + pad(d.getDate()));
      }
      table3.tHead.replaceChildren(header);
      const rows2 = document.createDocumentFragment();
      cells = [];
      for (let row = 0; row < 48; row++) {
        const time = pad(Math.floor(row / 2)) + ":" + (row % 2 ? "30" : "00");
        const tr = part(rows2, "tr");
        part(tr, "th", time).scope = "row";
        shown.forEach((d, col) => {
          const button4 = part(part(tr, "td"), "button");
          button4.type = "button";
          button4.className = "equipment-slot";
          button4.dataset.date = dateKey(d);
          button4.dataset.time = time;
          button4.dataset.slot = button4.dataset.date + "T" + time;
          cells.push({ button: button4, t: parseLocal(button4.dataset.slot), col, row });
        });
      }
      table3.tBodies[0].replaceChildren(rows2);
      update();
      if (position) {
        const selected = cells.find((c) => c.button.classList.contains("eq-first")) || cells.find((c) => c.button.getAttribute("aria-pressed") === "true");
        scrollToRow(selected ? selected.row - 2 : 16);
      }
    }
    function edited() {
      receipt = "";
      form.querySelector(":scope > .spectral-form-error")?.remove();
      changed();
    }
    function choose(at, fromAgenda = false) {
      if (!live() || !canReserve(device)) return false;
      if (fromAgenda || manual || !validLength()) mode = "30";
      const now2 = Date.now(), stop = at + duration() * minute;
      const index = twoWeeks(now2).findIndex((d) => dateKey(d) === dateKey(at));
      const outside = fromAgenda && index < 0;
      if (slotState(device, at, now2) !== "free" || scheduleProblem(device, at, stop, now2, outside)) {
        update(now2);
        return false;
      }
      manual = outside;
      start.value = localInput(at);
      end.value = localInput(stop);
      edited();
      if (index >= 0 && Math.floor(index / 7) !== week) {
        week = Math.floor(index / 7);
        renderWeek();
      } else update(now2);
      if (!fromAgenda && matchMedia("(max-width:1070px)").matches) {
        form.scrollIntoView({ block: "nearest" });
      }
      if (fromAgenda) {
        const row = cells.find((c) => c.t === at)?.row;
        if (row != null) scrollToRow(row - 2);
        form.scrollIntoView({ block: "center" });
        byId("book-purpose").focus({ preventScroll: true });
      }
      return true;
    }
    table3.onclick = (event) => {
      const hit = event.target.closest("[data-slot]");
      if (hit && !hit.disabled) choose(parseLocal(hit.dataset.slot));
    };
    table3.onkeydown = (event) => {
      const step = { ArrowUp: -7, ArrowDown: 7, ArrowLeft: -1, ArrowRight: 1 }[event.key];
      if (!step || !live()) return;
      const current = cells.findIndex((c) => c.button === event.target);
      if (current === -1) return;
      event.preventDefault();
      for (let i = current + step; cells[i]; i += step) {
        if (Math.abs(step) === 1 && cells[i].row !== cells[current].row) break;
        if (cells[i].button.disabled) continue;
        event.target.tabIndex = -1;
        cells[i].button.tabIndex = 0;
        const next = cells[i].button;
        next.focus({ preventScroll: true });
        const bounds = scroll.getBoundingClientRect(), rect = next.getBoundingClientRect();
        const top = bounds.top + table3.tHead.offsetHeight + 1;
        if (rect.top < top) scroll.scrollTop -= top - rect.top;
        else if (rect.bottom > bounds.top + scroll.clientHeight) scroll.scrollTop += rect.bottom - bounds.top - scroll.clientHeight + 1;
        next.scrollIntoView?.({ block: "nearest", inline: "nearest", behavior: "instant" });
        break;
      }
    };
    for (const button4 of weeks) button4.onclick = () => {
      if (!live()) return;
      week = Number(button4.dataset.week);
      dates = twoWeeks(Date.now());
      renderWeek();
    };
    byId("book-return-week").onclick = () => {
      if (!live() || form.hidden || manual) return;
      dates = twoWeeks(Date.now());
      const from = parseLocal(start.value);
      const day2 = Number.isFinite(from) ? dates.findIndex((d) => dateKey(d) === dateKey(from)) : -1;
      if (day2 >= 0) week = Math.floor(day2 / 7);
      renderWeek();
      const selected = cells.find((c) => c.button.classList.contains("eq-first") && !c.button.disabled);
      const target = selected?.button || weeks[week];
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block: "nearest", inline: "nearest" });
    };
    byId("schedule-now").onclick = () => {
      if (!live()) return;
      week = 0;
      dates = twoWeeks(Date.now());
      renderWeek(false);
      const now2 = /* @__PURE__ */ new Date();
      scrollToRow(now2.getHours() * 2 + Math.floor(now2.getMinutes() / 30) - 1);
    };
    for (const button4 of durations) button4.onclick = () => {
      if (!live() || form.hidden) return;
      mode = button4.dataset.duration;
      if (start.value) {
        end.value = toEnd(parseLocal(start.value));
        edited();
      }
      update();
      if (mode === "custom") custom.focus();
    };
    byId("book-free").onclick = () => {
      if (!live() || form.hidden) return;
      manual = !manual;
      if (!manual && start.value) {
        const minutes = (parseLocal(end.value) - parseLocal(start.value)) / minute;
        if (Number.isInteger(minutes) && minutes >= 1 && minutes <= 10080) {
          mode = [30, 60, 90, 120].includes(minutes) ? String(minutes) : "custom";
          if (mode === "custom") custom.value = String(minutes);
        }
      }
      update();
      if (manual) start.focus();
    };
    form.addEventListener("input", (event) => {
      if (!live() || form.hidden) return;
      edited();
      if (event.target === custom) end.value = toEnd(parseLocal(start.value));
      if (event.target === start || event.target === end) manual = true;
      if (event.target !== byId("book-purpose") || hint.dataset.tone === "saved") update();
    });
    entry.addEventListener("change", () => {
      if (live()) {
        edited();
        update();
      }
    });
    byId("locked-manage").onclick = () => byId("see-admin").click();
    function tick() {
      if (!live() || document.hidden) return;
      if (dateKey(dates[0]) !== dateKey(Date.now())) {
        dates = twoWeeks(Date.now());
        renderWeek(false);
      } else update();
    }
    function clear() {
      clearInterval(ticker);
      device = null;
      receipt = "";
      form.reset();
      table3.tBodies[0].replaceChildren();
      cells = [];
    }
    function show(record, { keepDraft = false, savedAt } = {}) {
      const same = device?.id === record.id, keep = same && keepDraft;
      const top = scroll.scrollTop;
      device = record;
      if (!keep) {
        form.reset();
        start.value = end.value = "";
        mode = "30";
        manual = false;
      }
      receipt = savedAt ? "\u5DF2\u4FDD\u5B58 " + dateKey(savedAt) + " " + clock(savedAt) + " \u7684\u9884\u7EA6\u3002" : "";
      const locked = byId("book-locked");
      form.hidden = !canReserve(device);
      locked.hidden = !form.hidden;
      if (form.hidden) {
        locked.querySelector("h3").textContent = canEdit(device) ? labels2[device.status] : "\u4EC5\u53EF\u67E5\u770B";
        locked.querySelector("p").textContent = canEdit(device) ? "\u6B64\u8BBE\u5907\u6682\u505C\u9884\u7EA6\u3002\u8BF7\u6838\u5BF9\u8BBE\u5907\u8D44\u6599\u548C\u7EF4\u62A4\u8BB0\u5F55\u3002" : "\u4F60\u53EF\u4EE5\u67E5\u770B\u6B64\u8BBE\u5907\u7684\u9884\u7EA6\u5B89\u6392\u3002";
        byId("locked-manage").hidden = device.role !== "owner";
      }
      byId("entry-field").hidden = !!device.team_id;
      byId("book-device").textContent = device.code + " \xB7 " + device.name;
      byId("book-device").title = byId("book-device").textContent;
      dates = twoWeeks(Date.now());
      if (!same) week = 0;
      if (savedAt) {
        const i = dates.findIndex((d) => dateKey(d) === dateKey(savedAt));
        if (i >= 0) week = Math.floor(i / 7);
      }
      renderWeek(!same);
      if (same) scroll.scrollTop = top;
      if (savedAt) {
        const row = cells.find((c) => c.t <= savedAt && c.t + halfHour > savedAt)?.row;
        if (row != null) scrollToRow(row - 2);
      }
      clearInterval(ticker);
      ticker = setInterval(tick, 3e4);
    }
    function read(record) {
      if (device !== record || !isCurrent(record) || form.hidden || page.hidden || root.closest("[hidden]"))
        throw new Error("\u8BBE\u5907\u5DF2\u5207\u6362\uFF0C\u8BF7\u6838\u5BF9\u5F53\u524D\u8BBE\u5907\u3002");
      const now2 = Date.now();
      if (!manual && dateKey(dates[0]) !== dateKey(now2)) {
        dates = twoWeeks(now2);
        renderWeek();
        throw new Error(problem(now2) || "\u65E5\u671F\u5DF2\u53D8\u66F4\uFF0C\u8BF7\u6838\u5BF9\u66F4\u65B0\u540E\u7684\u5468\u5386\u518D\u786E\u8BA4\u9884\u7EA6\u3002");
      }
      const issue = problem(now2);
      if (issue) {
        update();
        throw new Error(issue);
      }
      return { start: new Date(parseLocal(start.value)).toISOString(), end: new Date(parseLocal(end.value)).toISOString() };
    }
    return { show, read, choose, clear, update };
  }

  // engine/web/equipment-gallery.mjs
  var drawingId = 0;
  function gradient(id, colours, direction = 'x2="0" y2="1"') {
    const stops = colours.map((colour, i) => `<stop offset="${i / (colours.length - 1)}" stop-color="${colour}"/>`);
    return `<linearGradient id="${id}" ${direction}>${stops.join("")}</linearGradient>`;
  }
  var diagonal = 'x2="1" y2="1"';
  var across = 'x2="1" y2="0"';
  var finishes = `
  ${gradient("porcelain", ["#ffffff", "#f1fcff", "#d7ecf6", "#b3d0e4"], diagonal)}
  ${gradient("edge", ["#f8ffff", "#ffffff", "#deeff8", "#a5c3dd"])}
  ${gradient("shade", ["#c3e1f0", "#8cadc8", "#668cae"], diagonal)}
  ${gradient("ink", ["#487597", "#183c5b", "#102f48", "#071e34"])}
  ${gradient("bezel", ["#7194ac", "#234b6a", "#0b263f", "#326285"], across)}
  ${gradient("chrome", ["#476a89", "#c9ebf9", "#fff", "#adccde", "#5985a6", "#30516e", "#a2c6db"], across)}
  ${gradient("window", ["#226886", "#0c3759", "#0e2948"], diagonal)}
  <radialGradient id="ground">
    <stop stop-color="#092743" stop-opacity=".46"/>
    <stop offset=".62" stop-color="#23587f" stop-opacity=".25"/>
    <stop offset="1" stop-color="#477c9d" stop-opacity="0"/>
  </radialGradient>`;
  var booth = `
  <defs>
    ${gradient("hood", ["#78e7e8", "#15b7b2", "#008881", "#045e71"])}
    ${gradient("wall", ["#5891ad", "#c0e9f1", "#ecffff", "#aedbec"])}
    ${gradient("bench", ["#a2c9de", "#f5ffff", "#d4e8f3"], diagonal)}
  </defs>
  <ellipse cx="119" cy="136" rx="116" ry="21" fill="url(#ground)"/>
  <path d="M29 122v8q0 3 4 4l124 13q5 0 8-2l42-21v-9z" fill="url(#ink)"/>
  <path d="M23 30q0-5 6-7L76 9q4-1 10 0l125 11q6 1 6 7v90q0 5-6 8l-46 21-141-16z" fill="url(#shade)" stroke="#6d9dbb"/>
  <path d="M24 27 77 10q4-1 9-.5l125 11q5 1 3 2l-51 19z" fill="url(#porcelain)"/>
  <path d="m169 46 48-19v10l-48 20zm1 90 47-21v5l-47 22z" fill="#406c8f" opacity=".5"/>
  <path d="m182 57 23-10m-23 15 23-10m-23 15 23-10m-23 15 23-10m-23 15 23-10" fill="none" stroke="#446987" stroke-width="2.3" stroke-linecap="round"/>
  <g transform="matrix(1 .098 0 1 22 24)">
    <rect width="149" height="107" rx="5" fill="url(#edge)" stroke="#8cb1c7"/>
    <path d="M1 6Q1 1 6 1h137q5 0 5 5v16H1z" fill="url(#hood)"/>
    <path d="M2 4q1-3 6-3h134q5 0 5 4" stroke="#f7ffff" stroke-width="2" fill="none"/>
    <rect x="9" y="7" width="31" height="10" rx="2" fill="url(#window)" stroke="#8df3ed"/>
    <path d="M13 11h15m-15 3h8" stroke="#affffd" stroke-width="1.3"/>
    <path d="M51 12h73" stroke="#044f63" stroke-width="8" stroke-dasharray="9 4"/>
    <path d="M51 11h73" stroke="#dbffff" stroke-width="6" stroke-dasharray="9 4"/>
    <circle cx="136" cy="12" r="5" fill="url(#ink)" stroke="#b5fbfb"/>
    <path d="M2 4h94L68 21H2z" fill="white" opacity=".15"/>
    <rect x="7" y="24" width="135" height="75" rx="2" fill="#2b516d"/>
    <path d="M8 25h133v55H43L8 96z" fill="url(#wall)"/>
    <path d="m8 25 35 10v44L8 96z" fill="url(#shade)"/>
    <path d="m8 25 35 11h98V25z" fill="#56859f"/>
    <path d="M15 27h123m-109 5h109" stroke="#dcffff" stroke-width="3.6"/>
    <path d="M43 36h98v36L43 54z" fill="#fff" opacity=".27"/>
    <path d="M43 79h98v19H8v-2z" fill="url(#bench)"/>
    <path d="M39 86h80l-9 6H27z" fill="#688da7" opacity=".35"/>
    <g transform="matrix(1 0 -.21 1 58 60)">
      <rect x="-2" y="2" width="61" height="25" rx="2" fill="#6e879f"/>
      <rect width="61" height="25" rx="2" fill="#fcffff" stroke="#aecbda"/>
      <path d="M4 7h53M4 18h53" stroke="#244966" stroke-width="8" stroke-dasharray="9 2"/>
      <path d="M4 7h9" stroke="#ed7889" stroke-width="8"/>
      <path d="M15 7h9" stroke="#ffc05e" stroke-width="8"/>
      <path d="M26 7h9" stroke="#55d5bc" stroke-width="8"/>
      <path d="M37 7h9" stroke="#3aa7ed" stroke-width="8"/>
      <path d="M48 7h9" stroke="#7d61cd" stroke-width="8"/>
      <path d="M4 18h9" stroke="#dce5ec" stroke-width="8"/>
      <path d="M15 18h9" stroke="#9bbace" stroke-width="8"/>
      <path d="M26 18h9" stroke="#66839f" stroke-width="8"/>
      <path d="M37 18h9" stroke="#35617e" stroke-width="8"/>
    </g>
    <path d="M7 99h135" stroke="#fff" stroke-width="2"/>
  </g>`;
  var cycler = `
  <defs>
    ${gradient("sapphire", ["#a6ebff", "#4aaff3", "#386fdf", "#2846a3", "#1b3976"])}
    ${gradient("hinge", ["#4d90ee", "#284aa8", "#102e70"], diagonal)}
  </defs>
  <ellipse cx="121" cy="134" rx="109" ry="23" fill="url(#ground)"/>
  <path d="M36 113v10q1 7 10 8l102 13q6 0 12-3l48-23v-10z" fill="url(#ink)"/>
  <path d="M30 56 96 26l111 12q7 2 8 11l-1 61q0 6-8 10l-49 23-126-24Z" fill="url(#shade)" stroke="#6b94b9"/>
  <path d="m169 100 35-16m-35 22 35-16m-35 22 35-16m-35 22 35-16m-35 22 35-16" stroke="#466c8d" stroke-width="2.7" stroke-linecap="round"/>
  <path d="M29 57q1-9 13-8l112 12q9 1 9 11l-1 63q0 10-13 8L39 129q-9-1-9-10z" fill="url(#porcelain)" stroke="#8baecb"/>
  <path d="M36 120q2 3 9 4l102 13q9 1 12-3" stroke="#a4c8de" fill="none" stroke-width="2"/>
  <path d="M29 67 162 82l53-22v6l-52 22L29 73z" fill="#436a8c"/>
  <path d="M29 55q-1-17 16-24L91 13q7-3 24-1l76 8q19 2 23 22l1 17-54 24L29 67z" fill="url(#hinge)" stroke="#4173b9"/>
  <path d="M33 42q3-8 14-12l44-17q7-3 24-1l76 8q10 1 13 5l-56 21z" fill="url(#sapphire)"/>
  <path d="M29 63V51q1-18 19-17l94 10q20 2 21 24v13L29 67z" fill="url(#sapphire)"/>
  <path d="M30 58v-6q0-18 18-18l93 10q20 2 21 24" fill="none" stroke="#bceeff" stroke-width="2"/>
  <path d="m52 31 46-17 61 6-51 20zm73 9 48-18 11 1-47 18z" fill="white" opacity=".32"/>
  <path d="M31 50q3-12 12-12l46 5-25 23-33-4z" fill="#beedff" opacity=".22"/>
  <path d="m62 61 67 8-3 8-58-7q-5-1-6-9Z" fill="#102f54"/>
  <path d="m62 60 67 8" stroke="#92caff" stroke-width="2" stroke-linecap="round"/>
  <path d="m55 79 75 8 11 39-3 5-91-11-2-4z" fill="#769bb8"/>
  <g transform="matrix(1 .116 -.19 1 54 77)">
    <rect width="87" height="40" rx="5" fill="url(#ink)" stroke="#a7cfe8" stroke-width="2"/>
    <rect x="5" y="5" width="60" height="30" rx="2" fill="url(#window)" stroke="#457399"/>
    <path d="M10 10v20h50M21 9v21m12-21v21m12-21v21M10 20h50" stroke="#5da4d0" opacity=".43" fill="none"/>
    <path d="M10 28C39 28 21 10 44 10h15" stroke="#69ffe2" stroke-width="2.1" fill="none"/>
    <path d="M10 29C49 29 32 16 51 16h8" stroke="#a4b4ff" stroke-width="2" fill="none"/>
    <path d="M5 5h42L19 35H5z" fill="white" opacity=".1"/>
    <circle cx="75" cy="14" r="5" fill="url(#bezel)" stroke="#84c5f4"/>
    <path d="M72 26h6m-6 4h6" stroke="#97d8ff" stroke-linecap="round" stroke-width="1.6"/>
  </g>`;
  var reader = `
  <defs>
    ${gradient("lagoon", ["#75e6ed", "#23b4c4", "#067d92", "#054466"])}
    <pattern id="plate" patternUnits="userSpaceOnUse" width="6" height="6">
      <circle cx="3" cy="3" r="2.6" fill="#176890" stroke="#e5ffff" stroke-width=".8"/>
      <circle cx="3" cy="3.6" r="1.6" fill="#62e3e1"/>
    </pattern>
  </defs>
  <ellipse cx="118" cy="123" rx="118" ry="27" fill="url(#ground)"/>
  <path d="M47 104v10q0 4 6 5l116 13 49-21v-11Z" fill="url(#ink)"/>
  <path d="M40 45 104 21l110 13q12 2 12 12v54q0 8-9 12l-48 18-129-16z" fill="url(#shade)" stroke="#7099b5"/>
  <path d="m183 53 43-15v40l-44 17z" fill="#124b66"/>
  <path d="M40 51q0-8 8-11l45-17q6-3 15-2l105 11q9 1 12 8l-48 20z" fill="url(#porcelain)" stroke="#93b5cc"/>
  <path d="m54 41 41-15 86 9-36 17z" fill="white" opacity=".62"/>
  <path d="M188 94 216 83m-28 17 28-11m-28 17 28-11m-28 17 28-11" fill="none" stroke="#567896" stroke-width="2.3" stroke-linecap="round"/>
  <g transform="matrix(1 .109 0 1 39 42)">
    <rect width="146" height="74" rx="9" fill="url(#edge)" stroke="#89acc6"/>
    <path d="M2 8q1-7 9-7h124q9 0 9 9" fill="none" stroke="white" stroke-width="2.4"/>
    <rect x="1" y="12" width="144" height="32" rx="4" fill="url(#lagoon)"/>
    <path d="M1 13h143M1 44h143" fill="none" stroke="#caffff" stroke-width="1.7"/>
    <rect x="10" y="21" width="99" height="22" rx="4" fill="#102e48" stroke="#4eb5cf" stroke-width="1.8"/>
    <rect x="14" y="25" width="91" height="17" rx="2" fill="#061b2e"/>
    <path d="m1 13 82 .2L70 21H10v11l-9 6z" fill="white" opacity=".28"/>
    <rect x="117" y="19" width="21" height="13" rx="2" fill="url(#window)" stroke="#a6f6ff"/>
    <path d="M121 23h12m-12 4h7" stroke="#86efff" stroke-width="1.5"/>
    <circle cx="127" cy="57" r="9" fill="url(#chrome)" stroke="#8baec6"/>
    <circle cx="127" cy="57" r="6.5" fill="url(#ink)" stroke="#fff"/>
    <path d="M124 54a4 4 0 1 0 6 0m-3-2v5" stroke="#94ecff" fill="none" stroke-width="1.5"/>
  </g>
  <path d="m6 111 47-30 93 9v9l-43 32-95-12z" fill="url(#bezel)"/>
  <path d="m6 111 46-32 94 10-43 34z" fill="url(#ink)" stroke="#456182" stroke-width="2"/>
  <path d="m9 112 93 11" stroke="#72d7e9" stroke-width="2.5"/>
  <g transform="matrix(1.06 .12 -.71 .52 58 81)">
    <rect y="7" width="76" height="52" rx="3" fill="#7aa8c2"/>
    <rect width="76" height="52" rx="3" fill="#c2f5ff" stroke="white" stroke-width="1.5"/>
    <rect width="72" height="48" transform="translate(2 2)" fill="url(#plate)"/>
    <path d="M3 2h21l9 48H12z" fill="white" opacity=".22"/>
  </g>`;
  var microscope = `
  <defs>
    ${gradient("violet", ["#c3bcff", "#8b79ee", "#6047bf", "#422f92"])}
    ${gradient("lens", ["#8affff", "#2fa4da", "#6049b3", "#121d38"], diagonal)}
  </defs>
  <ellipse cx="123" cy="140" rx="104" ry="18" fill="url(#ground)"/>
  <path d="m47 127 150-10v14l-33 16q-5 2-14 2l-96-9q-8-1-7-13z" fill="url(#ink)"/>
  <path d="m45 123 34-17 111 7q9 1 9 8v7l-37 17-112-10q-7-1-5-12z" fill="url(#shade)" stroke="#7196b1"/>
  <path d="m45 123 34-17 113 8 6 3-39 17z" fill="url(#porcelain)"/>
  <path d="m45 123 115 11v11L51 135q-8-1-6-12z" fill="url(#edge)"/>
  <path d="m54 128 28 3" stroke="#5a76b7" stroke-width="2"/>
  <path d="M173 119V49q1-9-10-10l-30-2V17l44 2q22 2 22 23v64q0 6-5 9l-16 7z" fill="url(#shade)" stroke="#7196b1"/>
  <path d="M162 120V48q0-11-15-12l-30-3V13l49 4q18 2 18 22v78l-9 9z" fill="url(#porcelain)" stroke="#8db3cd"/>
  <path d="M116 14 131 8l44 3q24 2 24 29l-15 5q0-24-17-26z" fill="url(#edge)" stroke="#91b3c7"/>
  <path d="M166 72V43q0-12-9-15" fill="none" stroke="#fff" stroke-width="3"/>
  <path d="m175 53 10 1 14-6v8l-14 6-10-1z" fill="url(#violet)"/>
  <path d="M103 14v21q12 6 29 0V14z" fill="url(#chrome)" stroke="#6286a2"/>
  <ellipse cx="117.5" cy="14" rx="14.5" ry="5.8" fill="url(#edge)" stroke="#658aa4"/>
  <ellipse cx="117.5" cy="14" rx="9" ry="3" fill="url(#bezel)"/>
  <path d="M104 24q12 5 27 0v8q-15 5-27 0z" fill="url(#violet)"/>
  <path d="M106 36v8l5 6v6q7 3 13 0v-6l5-6v-8z" fill="url(#ink)"/>
  <path d="M106 42q11 4 23 0" fill="none" stroke="#98bad5" stroke-width="2"/>
  <path d="M97 112v-16l20-6 28 6v21z" fill="url(#bezel)"/>
  <g transform="rotate(-23 112 96)">
    <rect x="91" y="75" width="12" height="23" rx="3" fill="url(#chrome)" stroke="#6b8ca7"/>
    <path d="M91 81h12" stroke="#426ae0" stroke-width="4"/>
  </g>
  <rect x="110" y="75" width="14" height="23" rx="3" fill="url(#chrome)" stroke="#567a9d"/>
  <path d="M110 82h14" stroke="#ffb65e" stroke-width="4"/>
  <g transform="rotate(22 123 96)">
    <rect x="131" y="76" width="12" height="22" rx="3" fill="url(#chrome)" stroke="#658aa4"/>
    <path d="M131 82h12" stroke="#17c6b8" stroke-width="4"/>
  </g>
  <ellipse cx="117" cy="97" rx="29" ry="6.6" fill="url(#bezel)" stroke="#152f50" stroke-width="2"/>
  <path d="M73 67v7l70 6 27-10v-7z" fill="url(#ink)"/>
  <path d="m73 67 26-10 71 6-26 11z" fill="url(#bezel)" stroke="#527597" stroke-width="1.3"/>
  <ellipse cx="117" cy="65" rx="14" ry="4" fill="#0a1d34"/>
  <path d="m93 66 15-6 34 3-16 6z" fill="#acf1ff" fill-opacity=".64" stroke="#bff7ff"/>
  <ellipse cx="117" cy="65" rx="7" ry="2.4" fill="#a688ff"/>
  <path d="m72 97 94 7 15-5v20l-32 14-97-10v-14z" fill="url(#shade)" stroke="#7092ab"/>
  <path d="m54 108 31-15 79 8 17-2-34 15z" fill="url(#porcelain)" stroke="#9abfd0"/>
  <path d="m52 108 96 6v19l-96-10z" fill="url(#edge)"/>
  <path d="m81 114 49 5v8l-49-5z" fill="url(#violet)"/>
  <path d="m166 110 11-4v15l-11 4z" fill="url(#bezel)"/>
  <circle cx="162" cy="118" r="15" fill="url(#bezel)" stroke="#365271"/>
  <circle cx="157" cy="119" r="13" fill="url(#ink)" stroke="#91b7d4" stroke-width="2"/>
  <circle cx="156" cy="119" r="8" fill="url(#violet)" stroke="#c4c3ff"/>
  <circle cx="154" cy="120" r="5" fill="url(#ink)"/>
  <path d="m46 67 16-6 25 24 2 16-18 9-14-11z" fill="url(#shade)" stroke="#6089a6"/>
  <path d="m41 72 17-6 19 22-7 15 16 8-16 13-22-5-4-21z" fill="url(#porcelain)" stroke="#82a6c1"/>
  <path d="M43 79 61 95l15-8-14-18z" fill="url(#violet)"/>
  <g transform="rotate(-39 59 66)">
    <rect x="53" y="26" width="17" height="48" rx="4" fill="url(#bezel)"/>
    <rect x="51" y="45" width="21" height="10" rx="1" fill="url(#chrome)"/>
    <rect x="51" y="24" width="21" height="13" rx="3" fill="url(#ink)"/>
    <ellipse cx="61.5" cy="25" rx="10.5" ry="4" fill="#0a2844" stroke="#6288ae"/>
    <ellipse cx="61.5" cy="25" rx="6.8" ry="2.5" fill="url(#lens)"/>
  </g>
  <g transform="rotate(-39 48 77)">
    <rect x="39" y="36" width="18" height="49" rx="4" fill="url(#bezel)"/>
    <rect x="37" y="57" width="22" height="10" rx="1" fill="url(#chrome)"/>
    <path d="M38 70h20" stroke="#937df4" stroke-width="3"/>
    <rect x="37" y="32" width="22" height="15" rx="3" fill="url(#ink)"/>
    <ellipse cx="48" cy="33" rx="11" ry="4.5" fill="#0a2844" stroke="#6288ae"/>
    <ellipse cx="48" cy="33" rx="7.2" ry="3" fill="url(#lens)"/>
  </g>`;
  var meter = `
  <defs>
    ${gradient("prism", ["#8063d7", "#427aef", "#00bcd7", "#2bc18c", "#ffc447", "#ea6c5d"], across)}
  </defs>
  <ellipse cx="123" cy="130" rx="112" ry="23" fill="url(#ground)"/>
  <path d="M39 113v10l120 17 53-22v-10z" fill="url(#ink)"/>
  <path d="M36 74q0-15 16-21l44-20q9-4 19-3l75 8q27 3 28 34v30q0 12-10 16l-48 20z" fill="url(#shade)" stroke="#759dba"/>
  <path d="M41 60q4-5 11-7l44-20q10-4 19-3l75 8q12 1 18 9l-51 23-97 1z" fill="url(#porcelain)"/>
  <path d="M34 73q0-19 22-17l91 11q22 2 22 26v36q0 12-14 10L43 124q-9-1-9-11z" fill="url(#edge)" stroke="#91b6ce"/>
  <path d="M36 76q0-20 20-18l91 11q19 2 20 24" fill="none" stroke="#fff" stroke-width="2.7"/>
  <path d="m179 114 30-13m-30 19 30-13m-30 1 30-13m-30 1 30-13m-30 19 30-13" stroke="#4d7393" stroke-width="2.6" stroke-linecap="round"/>
  <path d="m114 42 38 2 10 11-20 4-29-6z" fill="#5c7d99"/>
  <path d="m157 58 13-35-7-3-74-8-14 35 7 5z" fill="url(#shade)" stroke="#486684"/>
  <g transform="matrix(1 .116 -.34 1 89 11)">
    <rect width="75" height="38" rx="5" fill="url(#ink)" stroke="#5e809c" stroke-width="1.4"/>
    <rect x="5" y="5" width="65" height="28" rx="2" fill="url(#window)" stroke="#6497ae"/>
    <rect x="10" y="10" width="25" height="17" rx="2" fill="#4dd9d3"/>
    <path d="M40 12h21m-21 5h13m-13 5h18" stroke="#b7edff" stroke-width="2"/>
    <path d="M40 28h23" stroke="url(#prism)" stroke-width="3"/>
    <path d="M6 5h50L32 32H6z" fill="white" opacity=".16"/>
  </g>
  <path d="m107 88 50 6v6l-50-6z" fill="url(#prism)"/>
  <path d="m112 105 18 2" stroke="#6588a5" stroke-width="3" stroke-linecap="round"/>
  <circle cx="147" cy="118" r="9" fill="url(#chrome)" stroke="#94afbd"/>
  <circle cx="147" cy="118" r="6" fill="url(#window)" stroke="#e9ffff"/>
  <ellipse cx="73" cy="94" rx="31" ry="32" fill="url(#bezel)" stroke="#6c96ad"/>
  <ellipse cx="66" cy="96" rx="31" ry="32" fill="url(#chrome)" stroke="#537391" stroke-width="1.4"/>
  <ellipse cx="64" cy="96" rx="26" ry="28" fill="url(#ink)" stroke="white" stroke-width="1.7"/>
  <ellipse cx="64" cy="96" rx="19" ry="21" fill="#0b2239" stroke="#799fb8" stroke-width="4"/>
  <ellipse cx="64" cy="96" rx="11" ry="13" fill="url(#window)"/>
  <path d="M55 94q2-8 8-9" stroke="#a1e3fb" stroke-width="2" stroke-linecap="round" fill="none"/>
  <path d="m64 133-24 11-15-4-3-46 10-6 7 39 25-5Z" fill="url(#shade)" stroke="#517397"/>
  <path d="m23 92 9 2 5 43 13 3-7 5-18-3z" fill="url(#ink)"/>
  <ellipse cx="32" cy="93" rx="10" ry="17" fill="url(#chrome)" stroke="#507698"/>
  <ellipse cx="26" cy="95" rx="9" ry="15" fill="url(#bezel)" stroke="#cce3f6"/>
  <circle cx="33" cy="136" r="4.5" fill="url(#chrome)"/>`;
  var generic = `
  <ellipse cx="122" cy="130" rx="100" ry="21" fill="url(#ground)"/>
  <path d="M47 109v13l108 15 42-20v-12z" fill="url(#ink)"/>
  <path d="M42 49 91 27l103 12q11 1 11 10v60q0 7-7 10l-42 18-114-14z" fill="url(#shade)" stroke="#7d9ebd"/>
  <path d="m42 52 45-23q5-3 12-2l98 12q5 1 6 4l-46 21z" fill="url(#porcelain)" stroke="#aac1d9"/>
  <path d="m172 100 23-11m-23 18 23-11m-23 18 23-11m-23 18 23-11" stroke="#567493" stroke-width="3" stroke-linecap="round"/>
  <g transform="matrix(1 .123 0 1 40 47)">
    <rect width="124" height="77" rx="7" fill="url(#edge)" stroke="#81a9c4"/>
    <rect x="10" y="11" width="104" height="39" rx="5" fill="url(#ink)" stroke="#edfaff" stroke-width="2"/>
    <rect x="17" y="17" width="56" height="27" rx="3" fill="url(#window)" stroke="#6196c2"/>
    <path d="M18 17h40L31 44H18z" fill="white" opacity=".15"/>
    <circle cx="95" cy="30" r="13" fill="url(#chrome)"/>
    <circle cx="95" cy="30" r="9" fill="url(#ink)" stroke="#d9f0ff"/>
    <path d="M12 62h32" stroke="#7395b0" stroke-width="4" stroke-linecap="round"/>
  </g>`;
  var instruments = [
    [/标准光源箱|对色灯箱/, "booth", booth],
    [/荧光定量\s*PCR|qPCR/i, "cycler", cycler],
    [/酶标仪|微孔板读数仪/, "reader", reader],
    [/倒置(?:荧光)?显微镜/, "microscope", microscope],
    [/台式色差仪/, "meter", meter]
  ];
  var symbols = {
    available: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M8 12l3 3 5-6",
    booked: "M4 6h16v15H4zM4 10h16M8 3v5m8-5v5M8 15h3m3 0h2",
    using: "M5 5h14v14H5zM8 12h2l2-4 2 8 2-4",
    maintenance: "M20 4l-5 5-2-2 4-5a6 6 0 0 0-7 7l-7 8a2.8 2.8 0 0 0 4 4l8-7a6 6 0 0 0 5-10Z",
    retired: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M6 6l12 12",
    unknown: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M9 9a3 3 0 1 1 4.5 2.6Q12 12.5 12 14m0 3h.01",
    pin: "M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 0 1 16 0Zm-5 0a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z",
    features: "M3 7l9-4 9 4-9 4-9-4Zm0 5 9 4 9-4M3 17l9 4 9-4",
    clock: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l3 2"
  };
  function part2(tag3, className, text2, symbol) {
    const element8 = document.createElement(tag3);
    element8.className = className;
    if (symbol) element8.innerHTML = `<svg class="eg-icon" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"
    aria-hidden="true" focusable="false"><path d="${symbols[symbol]}"/></svg>`;
    if (text2) element8.append(text2);
    return element8;
  }
  function cardStatus({ status, schedule }) {
    if (status === "maintenance") return ["maintenance", "\u7EF4\u62A4\u4E2D", "\u6682\u505C\u9884\u7EA6"];
    if (status === "retired") return ["retired", "\u5DF2\u9000\u5F79", "\u5DF2\u505C\u6B62\u9884\u7EA6"];
    if (status !== "available") return ["unknown", "\u72B6\u6001\u672A\u77E5", "\u8BF7\u5237\u65B0\u8BBE\u5907"];
    if (schedule?.in_use === true) return ["using", "\u4F7F\u7528\u4E2D", "\u53F0\u8D26\u5DF2\u767B\u8BB0\u5F00\u59CB\uFF0C\u5C1A\u672A\u5F52\u8FD8"];
    if (schedule?.active === true) return ["booked", "\u9884\u7EA6\u4E2D", "\u5F53\u524D\u4E3A\u5DF2\u9884\u7EA6\u65F6\u6BB5"];
    if (schedule?.active === false && schedule.in_use === false) return ["available", "\u53EF\u9884\u7EA6", "\u8BBE\u5907\u5F00\u653E\u9884\u7EA6"];
    return ["unknown", "\u6392\u671F\u5F85\u67E5", "\u8BF7\u5237\u65B0\u8BBE\u5907"];
  }
  function illustration(name, prefix) {
    const [, kind, drawing] = instruments.find(([pattern]) => pattern.test(name)) || [null, "generic", generic];
    const art = part2("div", "eg-visual eg-extra");
    art.dataset.instrument = kind;
    const svg = `<svg class="eg-instrument" viewBox="0 0 240 160" aria-hidden="true" focusable="false"
    xmlns="http://www.w3.org/2000/svg"><defs>${finishes}</defs>${drawing}</svg>`;
    art.innerHTML = svg.replaceAll('id="', `id="${prefix}`).replaceAll("url(#", `url(#${prefix}`);
    return art;
  }
  function equipmentThumbnail(name) {
    return illustration(name, `eg-detail-${++drawingId}-`).querySelector("svg.eg-instrument");
  }
  var halfHour2 = 30 * 6e4;
  var validTime = (value) => Number.isSafeInteger(value) && value > 0 && value <= 864e13 - halfHour2;
  var twoDigits = (n) => String(n).padStart(2, "0");
  var clock2 = (date) => `${twoDigits(date.getHours())}:${twoDigits(date.getMinutes())}`;
  function dayLabel(date, now2) {
    if (date.toDateString() === now2.toDateString()) return "\u4ECA\u5929";
    const tomorrow = new Date(now2.getFullYear(), now2.getMonth(), now2.getDate() + 1);
    if (date.toDateString() === tomorrow.toDateString()) return "\u660E\u5929";
    return `${date.getMonth() + 1}\u6708${date.getDate()}\u65E5`;
  }
  function nextSlot(device, showAvailability, reason) {
    const slot = part2("div", "eg-slot eg-extra");
    const { next_free: free, next_booking: booking } = device.schedule || {};
    const now2 = /* @__PURE__ */ new Date();
    slot.append(part2("span", "eg-caption", showAvailability ? "\u6700\u8FD1\u53EF\u7EA6" : "\u9884\u7EA6\u72B6\u6001", "clock"));
    if (!showAvailability) {
      slot.append(part2("span", "eg-unavailable", reason));
    } else if (free === null) {
      slot.append(part2("span", "eg-unavailable", "14 \u5929\u5185\u65E0\u534A\u5C0F\u65F6\u7A7A\u6863"));
    } else if (!validTime(free) || free < +now2) {
      slot.append(part2("span", "eg-unavailable", "\u8BF7\u5237\u65B0\u6392\u671F"));
    } else {
      const start = new Date(free), end = new Date(free + halfHour2);
      const until = start.toDateString() === end.toDateString() ? clock2(end) : "\u6B21\u65E5 " + clock2(end);
      const time = part2("time", "eg-time", `${dayLabel(start, now2)} ${clock2(start)}\u2013${until}`);
      time.dateTime = start.toISOString();
      slot.append(time);
    }
    if (showAvailability && validTime(booking) && booking > +now2) {
      const date = new Date(booking);
      slot.title = `\u4E0B\u6B21\u9884\u7EA6\u5F00\u59CB\u4E8E${dayLabel(date, now2)} ${clock2(date)}\uFF08\u672C\u5730\u65F6\u95F4\uFF09`;
    }
    return slot;
  }
  function enhanceEquipmentCard(card, device) {
    const heading = card.querySelector("h3"), location2 = card.querySelector("p"), view2 = card.querySelector("button");
    if (!heading || !location2 || !view2) return;
    const prefix = `eg-${++drawingId}-`;
    const demo = window.desktopLab?.demo === true;
    const [state2, label, reason] = cardStatus(device);
    const visual = illustration(device.name, prefix);
    const badge = part2("span", "eg-state", label, state2);
    badge.dataset.state = state2;
    badge.title = reason;
    visual.append(badge);
    if (demo) visual.append(part2("span", "eg-demo", "\u6A21\u62DF\u8BBE\u5907"));
    for (const previous of card.querySelectorAll(":scope > .eg-extra")) previous.remove();
    card.classList.add("eg-card");
    heading.classList.add("eg-title");
    heading.id ||= prefix + "title";
    const showAvailability = device.status === "available" && state2 !== "unknown";
    const slot = nextSlot(device, showAvailability, reason);
    badge.id = heading.id + "-state";
    slot.id = heading.id + "-slot";
    if (!view2.hasAttribute("aria-describedby")) {
      view2.setAttribute("aria-describedby", [heading.id, badge.id, slot.id].join(" "));
    }
    view2.textContent = showAvailability ? "\u67E5\u770B / \u9884\u7EA6" : "\u67E5\u770B\u8BE6\u60C5";
    view2.classList.add("eg-open");
    location2.classList.add("eg-meta");
    const place = part2("span", "eg-place", device.location?.trim() || "\u672A\u767B\u8BB0\u4F4D\u7F6E");
    const model = part2("span", "eg-model", "\u578B\u53F7 " + (device.model?.trim() || "\u672A\u586B\u5199"));
    place.title = place.textContent;
    model.title = model.textContent;
    location2.replaceChildren(part2("span", "eg-pin", "", "pin"), place, model);
    const notes = device.notes?.trim() || "";
    const features = demo ? notes.replace(/\s*·\s*模拟设备$/, "") : notes;
    const info = part2("div", "eg-features eg-extra", "", "features");
    const summary = part2("span", "eg-summary", features || "\u672A\u586B\u5199\u8BBE\u5907\u8BF4\u660E");
    summary.title = summary.textContent;
    info.append(summary);
    heading.before(visual);
    view2.before(info, slot);
  }

  // engine/web/equipment.mjs
  var element6 = (id) => document.getElementById(id);
  var statuses = { available: "\u53EF\u9884\u7EA6", maintenance: "\u7EF4\u62A4\u4E2D", retired: "\u5DF2\u9000\u5F79", confirmed: "\u5DF2\u9884\u7EA6", cancelled: "\u5DF2\u53D6\u6D88", completed: "\u5DF2\u5B8C\u6210" };
  var actions = { create: "\u8BBE\u5907\u767B\u8BB0", edit: "\u8D44\u6599\u4FEE\u8BA2", maintenance: "\u8FDB\u5165\u7EF4\u62A4", available: "\u6062\u590D\u53EF\u9884\u7EA6", retire: "\u9000\u5F79", book: "\u9884\u7EA6", cancel: "\u53D6\u6D88", complete: "\u4EBA\u5DE5\u4F7F\u7528\u8BB0\u5F55" };
  function node4(tag3, text2, className) {
    const result = document.createElement(tag3);
    if (text2 !== void 0) result.textContent = text2;
    if (className) result.className = className;
    return result;
  }
  function option3(value, label) {
    const result = node4("option", label);
    result.value = value;
    return result;
  }
  function button3(label, operation) {
    const result = node4("button", label, "button secondary");
    result.type = "button";
    result.onclick = operation;
    return result;
  }
  function fields(prefix) {
    return `<label>\u8BBE\u5907\u540D\u79F0<input id="${prefix}-name" maxlength="120" required></label><label>\u578B\u53F7<input id="${prefix}-model" maxlength="120"></label><label>\u5E8F\u5217\u53F7<input id="${prefix}-serial" maxlength="120"></label><label>\u4F4D\u7F6E<input id="${prefix}-location" maxlength="200"></label><label>\u8BF4\u660E<textarea id="${prefix}-notes" maxlength="2000" rows="3"></textarea></label>`;
  }
  var displayTime = (value) => new Date(value).toLocaleString("zh-CN");
  var displayDay = new Intl.DateTimeFormat("zh-CN", { month: "numeric", day: "numeric", weekday: "short" });
  var displayClock = new Intl.DateTimeFormat("zh-CN", { hour: "2-digit", minute: "2-digit" });
  var utcInput = (id) => {
    const value = element6(id).value;
    if (!value || !Number.isFinite(new Date(value).getTime())) throw new Error("\u8BF7\u586B\u5199\u6709\u6548\u7684\u672C\u5730\u65F6\u95F4\u3002");
    return new Date(value).toISOString();
  };
  function mountEquipment() {
    const page = node4("section");
    page.id = "equipment-page";
    page.className = "workspace-page";
    page.hidden = true;
    page.tabIndex = -1;
    page.setAttribute("aria-labelledby", "equipment-title");
    page.innerHTML = `
    <div class="dialog-header eq-head">
      <div><span class="p4-seal">${scheduleIcon("calendar")}</span><h1 id="equipment-title">\u8BBE\u5907\u4E0E\u9884\u7EA6</h1>
      <p>${window.desktopLab?.demo ? "\u6A21\u62DF\u4F53\u9A8C \xB7 \u9009\u62E9\u4EEA\u5668\u540E\uFF0C\u70B9\u9009\u5468\u5386\u4E2D\u7684\u7A7A\u95F2\u65F6\u6BB5\u3002" : "\u672C\u673A\u4E2A\u4EBA\u53F0\u8D26 \xB7 \u6309\u7535\u8111\u65F6\u533A\u9009\u65F6\uFF0C\u4FDD\u5B58\u4E3A UTC\u3002"}</p></div>
      <div class="cloud-actions"><a href="#notebook" class="button secondary">\u8FD4\u56DE\u6211\u7684\u5B9E\u9A8C</a>
      <button id="equipment-new" type="button" class="button primary" data-optic="create">\u767B\u8BB0\u8BBE\u5907</button></div>
    </div>
    <p id="equipment-status" class="cloud-status" role="status" aria-live="polite"></p>
    <div class="eq-catalog">
      <div class="eq-space">
        <label>\u8BBE\u5907\u7A7A\u95F4<select id="equipment-workspace"><option value="private">\u6211\u7684\u79C1\u6709\u8BBE\u5907</option></select></label>
        <p id="equipment-role"></p>
        <button id="equipment-refresh" type="button" class="button secondary" data-optic="sync">\u5237\u65B0\u8BBE\u5907</button>
      </div>
    <form id="equipment-create-form" hidden><h2>\u767B\u8BB0\u8BBE\u5907</h2><div class="sample-fields"><label>\u552F\u4E00\u8BBE\u5907\u7F16\u53F7<input id="equipment-create-code" maxlength="60" required></label>${fields("equipment-create")}</div><label id="equipment-consent-label" class="cloud-consent"><input id="equipment-consent" type="checkbox"> \u6211\u6709\u6743\u5411\u5F53\u524D\u56E2\u961F\u767B\u8BB0\u6B64\u8BBE\u5907\uFF0C\u9884\u7EA6\u7528\u9014\u548C\u4F7F\u7528\u8BB0\u5F55\u5BF9\u6574\u4E2A\u56E2\u961F\u53EF\u89C1\u3002</label><div class="cloud-actions"><button class="button primary">\u4FDD\u5B58\u8BBE\u5907</button><button id="equipment-create-cancel" type="button" class="button secondary">\u53D6\u6D88</button></div></form><div class="flow-equipment-filter"><label>\u5730\u70B9<select id="equipment-location-filter"><option value="">\u5168\u90E8\u5730\u70B9</option></select></label><label>\u8BBE\u5907\u6216\u529F\u80FD<input type="search" id="equipment-find" placeholder="\u6309\u540D\u79F0\u3001\u7F16\u53F7\u3001\u578B\u53F7\u6216\u8BBE\u5907\u8BF4\u660E\u67E5\u627E"></label><span id="equipment-found" role="status"></span></div><div id="equipment-list" class="template-catalog"></div>
      <p id="equipment-empty" hidden>\u6CA1\u6709\u5339\u914D\u7684\u4EEA\u5668\uFF0C\u8BF7\u66F4\u6362\u5730\u70B9\u6216\u641C\u7D22\u8BCD\u3002</p>
    </div>
    <section id="equipment-detail" hidden>
      <div class="eq-detail-head">
        <button id="equipment-back" type="button" class="button secondary">${scheduleIcon("back")}\u6362\u8BBE\u5907</button>
        <span class="eq-miniature" aria-hidden="true"></span>
        <div><h2 id="equipment-detail-title"></h2><span id="equipment-detail-summary"></span></div>
        <div class="cloud-actions">
          <button id="equipment-detail-refresh" type="button" class="button secondary" aria-label="\u5237\u65B0\u6B64\u8BBE\u5907" title="\u5237\u65B0\u6B64\u8BBE\u5907">${scheduleIcon("refresh")}</button>
          <button id="equipment-see-agenda" type="button" class="button secondary">${scheduleIcon("list")}\u4F7F\u7528\u4E0E\u5F52\u8FD8</button>
          <button id="equipment-see-admin" type="button" class="button secondary">${scheduleIcon("tool")}\u8BBE\u5907\u8D44\u6599</button>
        </div>
      </div>
      ${scheduleMarkup}
      <details id="equipment-admin"><summary>\u8BBE\u5907\u8D44\u6599\u4E0E\u7EF4\u62A4</summary>
      <pre id="equipment-metadata"></pre>
      <button id="equipment-export" type="button" class="button secondary" data-optic="export">\u5BFC\u51FA\u6B64\u8BBE\u5907 JSON</button>
    <form id="equipment-manage-form"><h3>\u8BBE\u5907\u7EF4\u62A4\u4E0E\u4FEE\u8BA2</h3><label>\u64CD\u4F5C<select id="equipment-action"><option value="edit">\u4FEE\u8BA2\u8BBE\u5907\u8D44\u6599</option><option value="maintenance">\u8FDB\u5165\u7EF4\u62A4</option><option value="available">\u6062\u590D\u53EF\u9884\u7EA6</option><option value="retire">\u9000\u5F79</option></select></label><div id="equipment-edit-fields" class="sample-fields">${fields("equipment-edit")}</div><label>\u539F\u56E0<textarea id="equipment-manage-reason" rows="2" maxlength="1000" required></textarea></label><p>\u7EF4\u62A4/\u9000\u5F79\u524D\u987B\u660E\u786E\u53D6\u6D88\u6240\u6709\u672A\u7ED3\u675F\u9884\u7EA6\uFF0C\u4E0D\u4F1A\u9759\u9ED8\u53D6\u6D88\u5DF2\u6709\u5B89\u6392\u3002</p><button class="button secondary">\u4FDD\u5B58\u8BBE\u5907\u53D8\u5316</button></form>
    </details>
    <section class="equipment-agenda" aria-labelledby="equipment-agenda-title"><div class="equipment-agenda-heading"><h3 id="equipment-agenda-title">\u9884\u7EA6\u8BB0\u5F55\u4E0E\u5B9E\u9645\u4F7F\u7528</h3><button id="equipment-jump-book" type="button" class="button primary" hidden>\u586B\u5199\u9884\u7EA6</button></div><div class="equipment-week-controls"><label>\u8D77\u59CB\u65E5\u671F<input id="equipment-week" type="date"></label><label>\u9884\u7EA6\u72B6\u6001<select id="equipment-booking-state"><option value="all">\u5168\u90E8</option><option value="confirmed">\u5DF2\u9884\u7EA6</option><option value="cancelled">\u5DF2\u53D6\u6D88</option><option value="completed">\u5DF2\u5B8C\u6210</option></select></label><div class="equipment-week-actions"><button id="equipment-week-prev" type="button" class="button secondary">\u524D\u4E03\u5929</button><button id="equipment-week-today" type="button" class="button secondary">\u4ECE\u4ECA\u5929\u8D77</button><button id="equipment-week-next" type="button" class="button secondary">\u540E\u4E03\u5929</button></div></div><p id="equipment-booking-count" class="cloud-status" role="status"></p><ol id="equipment-days" aria-label="\u4E03\u5929\u9884\u7EA6\u6570\u91CF"></ol><div id="equipment-bookings"></div></section>
    <form id="equipment-booking-action-form" hidden><h3 id="equipment-booking-action-title">\u5904\u7406\u9884\u7EA6</h3><label>\u64CD\u4F5C<select id="equipment-booking-action"><option value="cancel">\u53D6\u6D88\u9884\u7EA6</option><option value="complete">\u586B\u5199\u5B9E\u9645\u4F7F\u7528\u8BB0\u5F55</option></select></label><div id="equipment-actual-fields" class="sample-fields"><label>\u5B9E\u9645\u5F00\u59CB\uFF08\u4EBA\u5DE5\u586B\u5199\uFF09<input id="equipment-actual-start" type="datetime-local" required></label><label>\u5B9E\u9645\u7ED3\u675F\uFF08\u4EBA\u5DE5\u586B\u5199\uFF09<input id="equipment-actual-end" type="datetime-local" required></label></div><label>\u8BF4\u660E<textarea id="equipment-booking-reason" maxlength="1000" rows="2" required></textarea></label><button class="button primary">\u4FDD\u5B58\u9884\u7EA6\u5904\u7406</button></form><details id="equipment-audit"><summary>\u64CD\u4F5C\u8BB0\u5F55</summary><p id="equipment-events-count"></p><div id="equipment-events"></div></details></section>`;
    document.querySelector("main").append(page);
    const navigation = button3("\u8BBE\u5907\u4E0E\u9884\u7EA6", () => window.ColorLensNotebook.openPage("equipment").catch((error) => toast(error.message, true)));
    navigation.className = "nav-button";
    navigation.id = "nav-equipment";
    navigation.dataset.view = "equipment";
    element6("nav-archive").before(navigation);
    const mobile = button3("\u8BBE\u5907\u4E0E\u9884\u7EA6", navigation.onclick);
    mobile.dataset.view = "equipment";
    document.querySelector(".mobile-nav").append(mobile);
    const agenda = page.querySelector(".equipment-agenda"), week = element6("equipment-week"), bookingState = element6("equipment-booking-state");
    const detail = element6("equipment-detail"), catalog = page.querySelector(".eq-catalog"), admin = element6("equipment-admin");
    catalog.before(detail);
    admin.before(agenda, element6("equipment-booking-action-form"));
    const schedule = mountSchedule(page, {
      changed: () => {
        dirty = true;
      },
      isCurrent: (device) => current === device
    });
    element6("equipment-back").onclick = async (e) => {
      const id = current?.id;
      if (!await mayReplace(e.currentTarget) || id !== current?.id) return;
      clear();
      status("\u9009\u62E9\u8BBE\u5907\u67E5\u770B\u672A\u6765\u4E24\u5468\u7684\u9884\u7EA6\u3002");
      window.scrollTo({ top: 0 });
      const selected = catalog.querySelector('[data-device-id="' + id + '"] button');
      (selected?.closest("[hidden]") ? element6("equipment-find") : selected)?.focus({ preventScroll: true });
    };
    element6("equipment-see-admin").onclick = () => {
      admin.open = true;
      admin.scrollIntoView({ block: "start" });
      admin.querySelector("summary").focus({ preventScroll: true });
    };
    const activeUse = () => current?.bookings.find((b) => b.status === "confirmed" && b.started_at != null && b.owner === settings2.user_id);
    element6("equipment-see-agenda").onclick = () => {
      const active = activeUse();
      if (active) {
        if (!agenda.querySelector('[data-use="return"]')) {
          week.value = dateKey(active.starts_at);
          bookingState.value = "all";
          renderBookings();
        }
        const target = agenda.querySelector('[data-use="return"]');
        if (target) {
          target.scrollIntoView({ block: "center" });
          target.focus({ preventScroll: true });
          return;
        }
      }
      agenda.scrollIntoView({ block: "start" });
      week.focus({ preventScroll: true });
    };
    let workspace = "private", settings2 = null, listing = null, current = null, booking = null, dirty = false;
    const status = (value) => {
      element6("equipment-status").textContent = value;
    };
    const mayReplace = async (invoker) => !page.inert && (!dirty || await confirmWorkspaceAction(
      page,
      "\u653E\u5F03\u672A\u63D0\u4EA4\u8F93\u5165",
      "\u8BBE\u5907\u4E0E\u9884\u7EA6\u4E2D\u6709\u5C1A\u672A\u63D0\u4EA4\u7684\u8F93\u5165\u3002\u786E\u8BA4\u540E\u5C06\u653E\u5F03\u8FD9\u4E9B\u8F93\u5165\u3002",
      invoker
    )) && !page.inert;
    const readFields = (prefix) => Object.fromEntries(["name", "model", "serial", "location", "notes"].map((key) => [key, element6(prefix + "-" + key).value]));
    const run = workspaceAction(page, (error) => {
      status(error.message);
      toast(error.message, true);
    });
    const filter = element6("equipment-find"), locationFilter = element6("equipment-location-filter");
    function filterDevices() {
      const q = filter.value.trim().toLocaleLowerCase();
      let found = 0;
      const cards = element6("equipment-list").querySelectorAll("[data-device-id]");
      for (const card of cards) {
        const device = listing.devices.find((x) => x.id === card.dataset.deviceId);
        card.hidden = !device || locationFilter.value !== "" && locationFilter.value !== device.location || ![device.name, device.code, device.notes, device.model, device.location].join(" ").toLocaleLowerCase().includes(q);
        if (!card.hidden) found++;
      }
      element6("equipment-found").textContent = found + " \u53F0\u8BBE\u5907";
      element6("equipment-empty").hidden = found > 0 || !listing?.devices.length;
    }
    filter.oninput = filterDevices;
    locationFilter.onchange = filterDevices;
    function showSlots(day2) {
      const target = element6("equipment-slots"), form = element6("equipment-book-form");
      target.replaceChildren();
      target.hidden = form.hidden;
      if (form.hidden || !day2) return;
      const id = current.id, revision = current.revision;
      const start = /* @__PURE__ */ new Date(day2 + "T00:00:00"), limit3 = moveDate(start, 1).getTime();
      const caption = node4("p", day2 + " \xB7 \u6BCF\u683C 30 \u5206\u949F\uFF0C\u70B9\u9009\u540E\u53EF\u4FEE\u6539\u8D77\u6B62\u65F6\u95F4\u3002\u5DF2\u5360\u7528\u548C\u8FC7\u53BB\u7684\u65F6\u6BB5\u4E0D\u53EF\u9009\u3002");
      target.append(caption);
      const grid = node4("div", void 0, "slot-grid");
      const now2 = Date.now();
      let first2 = false;
      for (let t = start.getTime(); t < limit3; t += 18e5) {
        const end = t + 18e5;
        const conflict = current.bookings.some((b) => b.status === "confirmed" && b.starts_at < end && b.ends_at > t);
        const label = displayClock.format(t);
        const slot = button3(label, () => {
          if (current?.id !== id || current.revision !== revision || page.inert || form.hidden) return;
          if (!schedule.choose(t, true)) {
            showSlots(day2);
            return;
          }
          status("\u5DF2\u586B\u5165 " + day2 + " " + label + " \u7684\u65F6\u6BB5\u3002\u786E\u8BA4\u9884\u7EA6\u540E\u624D\u4F1A\u5199\u5165\u53F0\u8D26\u3002");
        });
        slot.disabled = conflict || t < now2 || t > now2 + 365 * 864e5;
        slot.title = label + (conflict ? " \xB7 \u5DF2\u5360\u7528" : slot.disabled ? " \xB7 \u4E0D\u53EF\u9009" : " \xB7 \u53EF\u9009");
        slot.setAttribute("aria-label", slot.title);
        if (!first2 && !slot.disabled) {
          slot.dataset.first = "true";
          first2 = true;
        }
        grid.append(slot);
      }
      target.append(grid);
      grid.querySelector("[data-first]")?.focus({ preventScroll: true });
    }
    function appointmentLabel(device, item) {
      return device.code + " \xB7 " + device.name + "\uFF0C" + displayTime(item.start) + " \u81F3 " + displayTime(item.end);
    }
    async function trackUsage(device, item, invoker) {
      const action = item.started_at ? "return" : "start", label = item.started_at ? "\u5F52\u8FD8\u8BBE\u5907" : "\u5F00\u59CB\u4F7F\u7528";
      if (!await mayReplace(invoker) || current !== device) return;
      const question = appointmentLabel(device, item) + "\u3002" + (item.started_at ? "\u5C06\u4EE5\u5F53\u524D\u65F6\u95F4\u7ED3\u675F\u4F7F\u7528\u5E76\u91CA\u653E\u5269\u4F59\u65F6\u6BB5\u3002" : "\u5C06\u4EE5\u5F53\u524D\u65F6\u95F4\u767B\u8BB0\u4F7F\u7528\u3002\u6B64\u64CD\u4F5C\u53EA\u8BB0\u5F55\u672C\u673A\u53F0\u8D26\u3002");
      if (!await confirmWorkspaceAction(page, label, question, invoker) || current !== device) return;
      await run(async () => {
        if (current !== device) return;
        const requestBody = {
          id: device.id,
          revision: device.revision,
          booking_id: item.id,
          booking_revision: item.revision,
          action,
          reason: "\u4EBA\u5DE5\u767B\u8BB0 \xB7 " + label
        };
        await after(await request("/api/equipment/booking-action", requestBody), dateKey(item.starts_at));
        status(item.started_at ? "\u5DF2\u5F52\u8FD8\u5E76\u8BB0\u5F55\u5B9E\u9645\u65F6\u957F\u3002" : "\u4F7F\u7528\u5DF2\u5F00\u59CB\uFF0C\u5F52\u8FD8\u65F6\u5C06\u8BB0\u5F55\u5B9E\u9645\u65F6\u957F\u3002");
      });
    }
    function markCurrentDevice() {
      for (const card of element6("equipment-list").querySelectorAll("[data-device-id]")) {
        const control = card.querySelector("button");
        if (card.dataset.deviceId === current?.id) control.setAttribute("aria-current", "true");
        else control.removeAttribute("aria-current");
      }
    }
    function clear() {
      schedule.clear();
      bookingLookup++;
      page.dataset.detail = "false";
      current = null;
      booking = null;
      dirty = false;
      element6("equipment-create-form").hidden = element6("equipment-detail").hidden = true;
      markCurrentDevice();
    }
    async function refreshList(signal) {
      const target = element6("equipment-list"), finishLoading = startListLoad(target);
      status("\u6B63\u5728\u8BFB\u53D6\u8BBE\u5907\u5217\u8868\u2026");
      try {
        const result = await request("/api/equipment/list", { team_id: workspace === "private" ? null : workspace }, { signal });
        signal?.throwIfAborted();
        listing = result;
      } catch (error) {
        if (!signal?.aborted) status("\u8BBE\u5907\u5217\u8868\u672A\u80FD\u8F7D\u5165\u3002");
        throw error;
      } finally {
        finishLoading();
      }
      element6("equipment-role").textContent = listing.workspace + " \xB7 " + (listing.role === "owner" ? "\u672C\u673A\u7528\u6237\uFF0C\u53EF\u7EF4\u62A4\u4E0E\u9884\u7EA6" : listing.role === "editor" ? "\u7F16\u8F91\u8005\uFF0C\u53EF\u9884\u7EA6" : "\u53EA\u8BFB\u6210\u5458\uFF0C\u4E0D\u53EF\u7EF4\u62A4\u6216\u9884\u7EA6");
      element6("equipment-new").hidden = listing.role !== "owner";
      target.replaceChildren();
      for (const device of listing.devices) {
        const card = node4("article", void 0, "template-card");
        card.dataset.deviceId = device.id;
        const view2 = button3("\u67E5\u770B / \u9884\u7EA6", async (event) => {
          if (await mayReplace(event.currentTarget)) run(() => loadDevice(device.id), element6("equipment-detail-title"));
        });
        card.append(node4("h3", device.code + " \xB7 " + device.name), node4("p", statuses[device.status] + " \xB7 " + (device.location || "\u672A\u767B\u8BB0\u4F4D\u7F6E")), view2);
        enhanceEquipmentCard(card, device);
        target.append(card);
      }
      const last = locationFilter.value;
      const locations = [...new Set(listing.devices.map((d) => d.location).filter(Boolean))].sort();
      locationFilter.replaceChildren(option3("", "\u5168\u90E8\u5730\u70B9"), ...locations.map((x) => option3(x, x)));
      if (locations.includes(last)) locationFilter.value = last;
      filterDevices();
      if (!listing.devices.length) target.append(node4("p", "\u6B64\u7A7A\u95F4\u8FD8\u6CA1\u6709\u8BBE\u5907\uFF0C\u79C1\u4EBA\u8BBE\u5907\u4E0D\u4F1A\u81EA\u52A8\u51FA\u73B0\u5728\u56E2\u961F\u4E2D\u3002", "empty-result"));
      markCurrentDevice();
    }
    async function open(id, signal) {
      if (id) {
        clear();
        filter.value = "";
        locationFilter.value = "";
      }
      const result = await request("/api/equipment", void 0, { signal });
      signal?.throwIfAborted();
      settings2 = result;
      const selector = element6("equipment-workspace");
      selector.replaceChildren(...settings2.workspaces.map((item) => option3(item.team_id ?? "private", item.name)));
      if (!settings2.workspaces.some((item) => (item.team_id ?? "private") === workspace)) {
        workspace = "private";
        clear();
      }
      if (id) {
        const device = await request("/api/equipment/detail", { id }, { signal });
        signal?.throwIfAborted();
        workspace = device.team_id ?? "private";
        selector.value = workspace;
        await refreshList(signal);
        signal?.throwIfAborted();
        showDevice(device);
        return;
      }
      selector.value = workspace;
      if (!dirty) {
        const previous = current?.id;
        await refreshList(signal);
        signal?.throwIfAborted();
        if (previous) await loadDevice(previous, signal);
      }
      signal?.throwIfAborted();
      status(dirty ? "\u672A\u63D0\u4EA4\u8F93\u5165\u4ECD\u4FDD\u7559\u3002" : window.desktopLab?.demo ? "\u6A21\u62DF\u53F0\u8D26\u4EC5\u4FDD\u5B58\u5728\u8FD9\u53F0\u7535\u8111\uFF0C\u4E0D\u4F1A\u5360\u7528\u771F\u5B9E\u4EEA\u5668\u3002" : "\u8BBE\u5907\u53F0\u8D26\u5DF2\u8BFB\u53D6\uFF0C\u4E0D\u8FDE\u63A5\u6216\u63A7\u5236\u4EEA\u5668\u3002");
    }
    function manageVisibility() {
      const visible = element6("equipment-action").value === "edit";
      element6("equipment-edit-fields").hidden = !visible;
      for (const input of element6("equipment-edit-fields").querySelectorAll("input,textarea")) input.disabled = !visible;
    }
    function actualVisibility() {
      const visible = element6("equipment-booking-action").value === "complete";
      element6("equipment-actual-fields").hidden = !visible;
      for (const input of element6("equipment-actual-fields").querySelectorAll("input")) input.disabled = !visible;
    }
    function renderBookings() {
      if (!current) return;
      const start = /* @__PURE__ */ new Date((week.value || dateKey(Date.now())) + "T00:00:00");
      if (!week.value) week.value = dateKey(start);
      const end = moveDate(start, 7), state2 = bookingState.value, target = element6("equipment-bookings");
      const visible = current.bookings.filter((item) => item.starts_at < end.getTime() && item.ends_at > start.getTime() && (state2 === "all" || item.status === state2)).sort((a, b) => a.starts_at - b.starts_at);
      target.replaceChildren();
      element6("equipment-booking-count").textContent = `${visible.length} \u6761\u9884\u7EA6\uFF0C\u4F7F\u7528\u672C\u673A\u65F6\u533A\u3002\u9009\u62E9\u65E5\u671F\u67E5\u770B 30 \u5206\u949F\u65F6\u6BB5\u3002`;
      const days = element6("equipment-days");
      days.replaceChildren();
      let slots = element6("equipment-slots");
      if (!slots) {
        slots = node4("div");
        slots.id = "equipment-slots";
        days.after(slots);
      }
      slots.replaceChildren();
      slots.hidden = true;
      const groups = /* @__PURE__ */ new Map();
      for (let offset = 0; offset < 7; offset++) {
        const day2 = moveDate(start, offset), next = moveDate(start, offset + 1), key = dateKey(day2), label = displayDay.format(day2);
        const count = visible.filter((item2) => item2.starts_at < next.getTime() && item2.ends_at > day2.getTime()).length;
        const item = node4("li");
        item.dataset.hasBooking = String(count > 0);
        if (!element6("equipment-book-form").hidden) {
          const choose = button3(label, () => {
            days.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b === choose)));
            showSlots(key);
          });
          choose.title = "\u9009\u62E9 " + key + " \u7684\u534A\u5C0F\u65F6\u65F6\u6BB5";
          choose.setAttribute("aria-pressed", "false");
          item.append(choose);
        } else item.append(node4("strong", label));
        item.append(node4("span", count + " \u6761"));
        days.append(item);
        groups.set(key, { label, bookings: [] });
      }
      for (const item of visible) groups.get(dateKey(Math.max(start.getTime(), item.starts_at))).bookings.push(item);
      for (const { label, bookings } of groups.values()) {
        if (!bookings.length) continue;
        const group = node4("section", void 0, "equipment-booking-group");
        group.append(node4("h4", label));
        for (const item of bookings) {
          const article = node4("article", void 0, "template-card equipment-booking");
          article.dataset.bookingId = item.id;
          article.dataset.status = item.status;
          const range = dateKey(item.starts_at) === dateKey(item.ends_at) && item.starts_at >= start.getTime() ? displayClock.format(item.starts_at) + " \u2013 " + displayClock.format(item.ends_at) : displayTime(item.start) + " \u2013 " + displayTime(item.end);
          const meta = node4("div", void 0, "equipment-booking-time");
          meta.append(node4("strong", range), node4("span", item.status === "confirmed" && item.started_at ? "\u4F7F\u7528\u4E2D" : statuses[item.status], "equipment-booking-status"));
          const content = node4("div");
          if (item.entry_id) content.append(button3("\u67E5\u770B\u5B9E\u9A8C \xB7 " + item.entry_id.slice(0, 8), () => window.ColorLensFlow.openEntry(item.entry_id), "text-button"));
          content.append(node4("p", item.purpose || "\u672A\u586B\u5199\u7528\u9014"), node4("small", item.actor_name + " \xB7 " + item.owner.slice(0, 8)));
          if (item.started_at) content.append(node4("small", "\u5DF2\u767B\u8BB0\u5F00\u59CB \xB7 " + displayTime(item.started_at)));
          if (item.status === "confirmed" && item.owner === settings2.user_id && !current.team_id && current.status === "available" && (item.started_at || item.starts_at <= Date.now() && item.ends_at > Date.now())) {
            const device = current;
            const action = button3(item.started_at ? "\u5F52\u8FD8\u8BBE\u5907" : "\u5F00\u59CB\u4F7F\u7528", (e) => trackUsage(device, item, e.currentTarget));
            action.dataset.use = item.started_at ? "return" : "start";
            content.append(action);
          }
          if (item.actual_minutes !== null) content.append(node4("p", "\u4EBA\u5DE5\u8BB0\u5F55\u4F7F\u7528 " + Number(item.actual_minutes.toFixed(2)) + " \u5206\u949F\u3002"));
          article.append(meta, content);
          if (["owner", "editor"].includes(current.role) && item.status === "confirmed" && (current.role === "owner" || item.owner === settings2.user_id)) {
            article.append(button3("\u5904\u7406\u9884\u7EA6", async (event) => {
              if (!await mayReplace(event.currentTarget)) return;
              booking = item;
              dirty = false;
              element6("equipment-booking-action-form").reset();
              element6("equipment-booking-action-form").hidden = false;
              element6("equipment-booking-action-title").textContent = "\u5904\u7406\u9884\u7EA6 \xB7 " + appointmentLabel(current, item);
              element6("equipment-actual-start").value = localInput(item.started_at || item.starts_at);
              element6("equipment-actual-end").value = localInput(Date.now());
              actualVisibility();
              element6("equipment-booking-action-form").scrollIntoView({ block: "start" });
              element6("equipment-booking-action").focus({ preventScroll: true });
            }));
          }
          group.append(article);
        }
        target.append(group);
      }
      if (!visible.length) {
        const empty = node4("div", void 0, "empty-result");
        empty.append(node4("p", "\u6240\u9009\u65E5\u671F\u548C\u72B6\u6001\u4E0B\u6CA1\u6709\u9884\u7EA6\u3002"));
        if (state2 !== "all") empty.append(button3("\u67E5\u770B\u5168\u90E8\u72B6\u6001", () => {
          bookingState.value = "all";
          renderBookings();
          const trigger = bookingState.nextElementSibling?.querySelector("button[role=combobox]");
          (trigger || bookingState).focus();
        }));
        target.append(empty);
      }
    }
    let bookingLookup = 0;
    function showDevice(device, bookedDate = null, { keepDraft = false, savedAt } = {}) {
      page.dataset.detail = "true";
      if (!keepDraft) {
        admin.open = false;
        element6("equipment-audit").open = false;
      }
      const previous = element6("equipment-book-entry").selectedOptions[0];
      const sameDevice = current?.id === device.id;
      current = device;
      booking = null;
      dirty = keepDraft;
      element6("equipment-create-form").hidden = true;
      element6("equipment-detail").hidden = false;
      element6("equipment-detail-title").textContent = device.code + " \xB7 " + device.name;
      element6("equipment-detail-title").tabIndex = -1;
      detail.querySelector(".eq-miniature").replaceChildren(equipmentThumbnail(device.name));
      markCurrentDevice();
      const availability = activeUse() ? "\u4F7F\u7528\u4E2D \xB7 \u5F85\u5F52\u8FD8" : device.status === "available" ? "\u5F00\u653E\u9884\u7EA6" : statuses[device.status];
      element6("equipment-detail-summary").textContent = [device.location || "\u4F4D\u7F6E\u672A\u767B\u8BB0", availability, window.desktopLab?.demo ? "\u6A21\u62DF\u8BBE\u5907 \xB7 \u672C\u673A\u65F6\u95F4" : device.workspace + " \xB7 \u672C\u673A\u65F6\u95F4"].join("   \xB7   ");
      element6("equipment-metadata").textContent = `\u578B\u53F7\uFF1A${device.model || "\u672A\u586B\u5199"}
\u5E8F\u5217\u53F7\uFF1A${device.serial || "\u672A\u586B\u5199"}
\u4F4D\u7F6E\uFF1A${device.location || "\u672A\u586B\u5199"}
\u8BF4\u660E\uFF1A${device.notes}`;
      element6("equipment-manage-form").reset();
      element6("equipment-manage-form").hidden = device.role !== "owner";
      for (const key of ["name", "model", "serial", "location", "notes"]) element6("equipment-edit-" + key).value = device[key];
      manageVisibility();
      const canBook = ["owner", "editor"].includes(device.role) && device.status === "available";
      const target = element6("equipment-book-entry");
      target.replaceChildren(new Option("\u6682\u4E0D\u5173\u8054", ""));
      const retain = keepDraft && previous?.value;
      if (retain) {
        const stale = new Option(previous.textContent + "\uFF08\u8BF7\u91CD\u9009\uFF09", previous.value, false, true);
        stale.disabled = true;
        stale.dataset.stale = "true";
        target.append(stale);
      }
      const token2 = ++bookingLookup;
      if (canBook && !device.team_id) request("/api/flow/index").then(({ entries }) => {
        if (token2 !== bookingLookup || current !== device) return;
        for (const e of entries) {
          const opt = new Option(e.title + " \xB7 " + (e.date || "\u672A\u586B\u65E5\u671F") + " \xB7 " + e.id.slice(0, 8), e.id);
          opt.dataset.revision = String(e.revision);
          target.append(opt);
          if (retain && e.id === retain && previous.dataset.revision === opt.dataset.revision && target.selectedOptions[0]?.dataset.stale) {
            target.selectedOptions[0].remove();
            opt.selected = true;
          }
        }
        schedule.update();
      }).catch(() => {
        if (token2 === bookingLookup) target.options[0].textContent = "\u672A\u80FD\u8BFB\u53D6\u5B9E\u9A8C\uFF0C\u6682\u4E0D\u5173\u8054";
      });
      schedule.show(device, { keepDraft, savedAt });
      element6("equipment-jump-book").hidden = !canBook;
      if (!sameDevice || !week.value || bookedDate) week.value = bookedDate || dateKey(Date.now());
      if (!sameDevice || bookedDate) bookingState.value = "all";
      element6("equipment-booking-action-form").hidden = true;
      renderBookings();
      element6("equipment-events-count").textContent = "\u663E\u793A\u6700\u8FD1 " + device.events.length + " / " + device.events_total + " \u6761\uFF0C\u4E3B\u52A8 JSON \u5BFC\u51FA\u5305\u542B\u5168\u90E8\u8BB0\u5F55\u3002";
      const events = element6("equipment-events");
      events.replaceChildren();
      for (const event of device.events) {
        const article = node4("article", void 0, "team-event");
        article.append(node4("strong", "\u4FEE\u8BA2 " + event.revision + " \xB7 " + (event.kind === "book" && event.data.booking?.started_at ? "\u5F00\u59CB\u4F7F\u7528" : actions[event.kind])), node4("small", event.actor_name + " \xB7 " + event.owner.slice(0, 8) + " \xB7 " + event.created_at), node4("pre", event.reason));
        const details = node4("details");
        details.append(node4("summary", "\u67E5\u770B\u5F53\u65F6\u8BBE\u5907\u4E0E\u9884\u7EA6"), node4("pre", JSON.stringify(event.data, null, 2)));
        article.append(details);
        events.append(article);
      }
      if (!keepDraft) {
        if (bookedDate && !savedAt) agenda.scrollIntoView({ block: "start" });
        else window.scrollTo({ top: 0, behavior: "instant" });
      }
      status("\u8BBE\u5907\u53CA\u9884\u7EA6\u5DF2\u8BFB\u53D6\uFF0C\u5B9E\u9645\u4F7F\u7528\u8BB0\u5F55\u5747\u4E3A\u4EBA\u5DE5\u7533\u62A5\u3002");
    }
    async function loadDevice(id, signal) {
      const device = await request("/api/equipment/detail", { id }, { signal });
      signal?.throwIfAborted();
      showDevice(device);
    }
    async function after(record, bookedDate, options) {
      showDevice(record, bookedDate, options);
      await refreshList().catch(() => toast("\u5199\u5165\u5DF2\u6210\u529F\uFF0C\u8BBE\u5907\u5217\u8868\u5F85\u5237\u65B0\u3002", true));
    }
    element6("equipment-workspace").onchange = async (event) => {
      const select = event.currentTarget, next = select.value;
      select.value = workspace;
      if (!await mayReplace(select)) return;
      run(async () => {
        workspace = next;
        select.value = workspace;
        clear();
        await refreshList();
        status("\u5DF2\u5207\u6362\u7A7A\u95F4\uFF0C\u6CA1\u6709\u8F6C\u79FB\u6216\u516C\u5F00\u79C1\u4EBA\u8BBE\u5907\u3002");
      });
    };
    element6("equipment-refresh").onclick = async (event) => {
      if (await mayReplace(event.currentTarget)) run(async () => {
        dirty = false;
        await open();
      });
    };
    element6("equipment-new").onclick = async (event) => {
      if (!await mayReplace(event.currentTarget)) return;
      clear();
      element6("equipment-create-form").reset();
      element6("equipment-create-form").hidden = false;
      element6("equipment-consent-label").hidden = workspace === "private";
      element6("equipment-consent").required = workspace !== "private";
    };
    element6("equipment-create-cancel").onclick = async (event) => {
      if (await mayReplace(event.currentTarget)) {
        element6("equipment-create-form").hidden = true;
        dirty = false;
      }
    };
    element6("equipment-create-form").onsubmit = (event) => run.submit(event, async () => {
      await after(await request("/api/equipment/create", { team_id: workspace === "private" ? null : workspace, code: element6("equipment-create-code").value, ...readFields("equipment-create"), consent: element6("equipment-consent").checked }));
    });
    element6("equipment-action").onchange = manageVisibility;
    element6("equipment-manage-form").onsubmit = (event) => run.submit(event, async () => {
      await after(await request("/api/equipment/action", { id: current.id, revision: current.revision, action: element6("equipment-action").value, ...readFields("equipment-edit"), reason: element6("equipment-manage-reason").value }));
    });
    element6("equipment-book-form").onsubmit = (event) => run.submit(event, async () => {
      const device = current;
      const { start, end } = schedule.read(device);
      const selected = element6("equipment-book-entry").selectedOptions[0];
      const body = {
        id: device.id,
        revision: device.revision,
        start,
        end,
        entry_id: selected?.value || null,
        entry_revision: Number(selected?.dataset.revision) || null,
        purpose: element6("equipment-book-purpose").value
      };
      let record;
      try {
        record = await request("/api/equipment/book", body);
      } catch (error) {
        if ([404, 409].includes(error.status) && current === device) {
          const latest = await request("/api/equipment/detail", { id: device.id }).catch(() => null);
          if (latest?.id === device.id && current === device) {
            showDevice(latest, null, { keepDraft: true });
            throw Error(error.message + " \u5DF2\u5237\u65B0\u5468\u5386\u5E76\u4FDD\u7559\u9884\u7EA6\u8F93\u5165\uFF0C\u8BF7\u91CD\u65B0\u6838\u5BF9\u3002");
          }
        }
        throw error;
      }
      if (current !== device || record.id !== device.id) throw Error("\u8BBE\u5907\u5DF2\u5207\u6362\uFF0C\u8BF7\u5728\u539F\u4EEA\u5668\u6838\u5BF9\u9884\u7EA6\u7ED3\u679C\u3002");
      await after(record, dateKey(start), { savedAt: Date.parse(start) });
      status("\u9884\u7EA6\u5DF2\u4FDD\u5B58\u3002");
    });
    element6("equipment-jump-book").onclick = () => {
      element6("equipment-schedule").scrollIntoView({ block: "start" });
      (element6("equipment-schedule-grid").querySelector('[tabindex="0"]') || element6("equipment-book-free")).focus({ preventScroll: true });
    };
    for (const [id, days] of [["prev", -7], ["next", 7]]) element6("equipment-week-" + id).onclick = () => {
      const date = /* @__PURE__ */ new Date((week.value || dateKey(Date.now())) + "T00:00:00");
      week.value = dateKey(moveDate(date, days));
      renderBookings();
    };
    element6("equipment-week-today").onclick = () => {
      week.value = dateKey(Date.now());
      renderBookings();
    };
    week.onchange = renderBookings;
    bookingState.onchange = renderBookings;
    element6("equipment-booking-action").onchange = actualVisibility;
    element6("equipment-booking-action-form").onsubmit = (event) => run.submit(event, async () => {
      const action = element6("equipment-booking-action").value;
      const device = current, appointment = booking, reason = element6("equipment-booking-reason").value;
      if (!appointment || !device?.bookings.includes(appointment)) throw Error("\u8BBE\u5907\u6216\u9884\u7EA6\u5DF2\u5207\u6362\uFF0C\u8BF7\u91CD\u65B0\u9009\u62E9\u9884\u7EA6\u3002");
      if (action === "cancel") {
        const warning = appointment.started_at ? "\u5DF2\u7ECF\u767B\u8BB0\u5F00\u59CB\u3002\u6B63\u5E38\u7ED3\u675F\u4F7F\u7528\u8BF7\u9009\u201C\u5F52\u8FD8\u8BBE\u5907\u201D\u3002\u4EC5\u5728\u8BEF\u767B\u8BB0\u65F6\u53D6\u6D88\u3002" : "\u6B64\u65F6\u6BB5\u5C06\u88AB\u91CA\u653E\uFF0C\u53D6\u6D88\u539F\u56E0\u4FDD\u7559\u5728\u5386\u53F2\u4E2D\u3002";
        if (!await confirmWorkspaceAction(page, "\u53D6\u6D88\u9884\u7EA6", appointmentLabel(device, appointment) + "\u3002" + warning)) return;
      }
      if (current !== device || booking !== appointment) return;
      await after(await request("/api/equipment/booking-action", { id: device.id, revision: device.revision, booking_id: appointment.id, booking_revision: appointment.revision, action, reason, ...action === "complete" ? { actual_start: utcInput("equipment-actual-start"), actual_end: utcInput("equipment-actual-end") } : {} }));
      status("\u9884\u7EA6\u5904\u7406\u5DF2\u8BB0\u5F55\uFF0C\u6CA1\u6709\u8986\u76D6\u539F\u7528\u9014\u6216\u65F6\u6BB5\u3002");
    });
    element6("equipment-detail-refresh").onclick = async (event) => {
      if (await mayReplace(event.currentTarget)) run(() => loadDevice(current.id));
    };
    element6("equipment-export").onclick = () => run(async () => {
      const archive = await request("/api/equipment/archive", { id: current.id });
      saveBlob(new Blob([JSON.stringify(archive, null, 2)], { type: "application/json" }), "ColorLens-equipment-" + current.id + ".json");
      status("\u5DF2\u4E3B\u52A8\u5BFC\u51FA\u5355\u8BBE\u5907 JSON\uFF1B\u4E0D\u662F\u5168\u7A7A\u95F4\u5907\u4EFD\u6216\u4EEA\u5668\u539F\u59CB\u65E5\u5FD7\u3002");
    });
    page.addEventListener("input", (event) => {
      if (event.target.closest("form")) dirty = true;
    });
    window.addEventListener("beforeunload", (event) => {
      if (dirty || page.inert) {
        event.preventDefault();
        event.returnValue = "";
      }
    });
    return { open, mayReplace };
  }

  // engine/web/interoperability.mjs
  function mountInteroperability() {
    const section = document.createElement("section");
    section.className = "guide-chapter";
    section.innerHTML = '<h2>\u6807\u51C6 .eln \u4EA4\u6362</h2><p>\u5BFC\u51FA\u57FA\u4E8E\u5355\u76EE\u5F55 RO-Crate 1.1\uFF0C\u542B\u8BB0\u5F55\u6587\u5B57\u3001\u539F\u9644\u4EF6\u548C\u955C\u6790\u6765\u6E90 JSON\uFF1B\u4E0D\u662F\u628A\u73B0\u6709 ZIP \u6539\u6269\u5C55\u540D\u3002\u53EF\u5BFC\u5165\u57FA\u7840 Dataset/\u672C\u5730\u6587\u4EF6\uFF1B\u5916\u90E8 HTML \u6309\u6587\u5B57\u4FDD\u7559\uFF0C\u4E0D\u6267\u884C\u811A\u672C\u6216\u8054\u7F51\u53D6\u8D44\u6E90\u3002\u81EA\u5B9A\u4E49 JSON-LD \u8BED\u4E49\u3001\u7B7E\u540D\u548C\u5176\u4ED6\u5382\u5546\u7684\u539F\u751F\u6743\u9650\u4E0D\u80FD\u5B8C\u6574\u8F6C\u6362\u3002</p><div class="cloud-actions"><button id="eln-export-all" class="button secondary" type="button" data-optic="export">\u5BFC\u51FA\u6211\u7684\u5168\u90E8\u5B9E\u9A8C .eln</button><button id="eln-export-current" class="button secondary" type="button" data-optic="export">\u5BFC\u51FA\u5F53\u524D\u5B9E\u9A8C .eln</button></div><label>\u9009\u62E9 .eln\uFF08\u6700\u5927 128 MB\uFF09<input id="eln-import-file" type="file" accept=".eln,application/vnd.eln+zip"></label><button id="eln-inspect" class="button secondary" type="button">\u6821\u9A8C\u5E76\u9884\u89C8\u5BFC\u5165\u8303\u56F4</button><pre id="eln-preview" hidden></pre><label class="cloud-consent"><input id="eln-consent" type="checkbox">\u6211\u786E\u8BA4\u8D44\u6599\u6388\u6743\u5E76\u540C\u610F\u5728\u672C\u673A\u5BFC\u5165\u65B0\u526F\u672C\uFF1B\u4E0D\u8986\u76D6\u539F\u8BB0\u5F55\uFF0C\u6765\u6E90\u5386\u53F2\u4E0D\u662F\u539F\u751F\u53EF\u4FE1\u5BA1\u6838\u3002</label><button id="eln-import" class="button primary" type="button" disabled data-optic="import">\u786E\u8BA4\u5BFC\u5165\u65B0\u526F\u672C</button><p id="eln-status" role="status" aria-live="polite"></p>';
    document.getElementById("note-backup-dialog").append(section);
    let inspected = null, busy = false;
    const element8 = (id) => document.getElementById(id), status = (value) => {
      element8("eln-status").textContent = value;
    }, run = (operation) => {
      if (busy) return;
      busy = true;
      section.inert = true;
      Promise.resolve().then(() => window.ColorLensNotebook.flush()).then(operation).catch((error) => status(error.message + " \u5DF2\u5BFC\u5165\u526F\u672C\u53EF\u80FD\u4FDD\u7559\uFF0C\u8BF7\u6838\u5BF9\u540E\u518D\u91CD\u8BD5\u3002")).finally(() => {
        busy = false;
        section.inert = false;
      });
    };
    element8("eln-export-all").onclick = () => run(async () => {
      const owner = window.COLORLENS.user?.id;
      if (!await window.ColorLensConfirmAction("\u5BFC\u51FA\u5168\u90E8\u5B9E\u9A8C", "ELN \u4F1A\u4E0B\u8F7D\u5168\u90E8\u5B9E\u9A8C\u7684\u539F\u9644\u4EF6\u4E0E\u6765\u6E90\u5386\u53F2\u3002\u6587\u4EF6\u672A\u52A0\u5BC6\u3002") || window.COLORLENS.user?.id !== owner) return;
      await downloadEln(null, status);
      status("\u5DF2\u5BFC\u51FA\u5168\u90E8\u5B9E\u9A8C ELN\u3002");
    });
    element8("eln-export-current").onclick = () => run(async () => {
      const entry = window.ColorLensNotebook.getEntry();
      if (!entry) throw new Error("\u8BF7\u5148\u6253\u5F00\u4E00\u4EFD\u5B9E\u9A8C\uFF0C\u518D\u8FD4\u56DE\u6B64\u9875\u5BFC\u51FA\u5F53\u524D\u5B9E\u9A8C\u3002");
      await downloadEln(entry.id, status);
      status("\u5DF2\u4E3B\u52A8\u5BFC\u51FA\u6B64\u5B9E\u9A8C ELN\u3002");
    });
    function invalidate() {
      inspected = null;
      element8("eln-preview").hidden = true;
      element8("eln-consent").checked = false;
      element8("eln-import").disabled = true;
    }
    element8("eln-import-file").onchange = invalidate;
    element8("eln-inspect").onclick = () => run(async () => {
      invalidate();
      const file = element8("eln-import-file").files[0];
      if (!file || file.size > 128 * 1048576) throw new Error("\u8BF7\u9009\u62E9 128 MB \u4EE5\u5185\u7684 .eln \u6587\u4EF6\u3002");
      inspected = await inspectEln(new Uint8Array(await file.arrayBuffer()));
      element8("eln-preview").textContent = JSON.stringify({ records: inspected.sources.map((source) => ({ title: source.entry.data.title, attachments: source.entry.attachments.length })), warnings: inspected.warnings, notice: "\u5C1A\u672A\u5199\u5165\u3002\u786E\u8BA4\u540E\u9010\u6761\u5BFC\u5165\u65B0\u526F\u672C\uFF1B\u4E2D\u65AD\u65F6\u5DF2\u521B\u5EFA\u526F\u672C\u4FDD\u7559\u3002" }, null, 2);
      element8("eln-preview").hidden = false;
      status("\u672C\u5730\u6821\u9A8C\u5B8C\u6210\uFF0C\u5C1A\u672A\u5BFC\u5165\u3002");
    });
    element8("eln-consent").onchange = () => {
      element8("eln-import").disabled = !inspected || !element8("eln-consent").checked;
    };
    element8("eln-import").onclick = () => run(async () => {
      if (!inspected || !element8("eln-consent").checked) throw new Error("\u8BF7\u5148\u6821\u9A8C\u548C\u6388\u6743\u3002");
      const result = await importEln(inspected, status);
      invalidate();
      status("\u5DF2\u5BFC\u5165 " + result.imported + " \u4EFD\u65B0\u526F\u672C\uFF0C\u539F\u8BB0\u5F55\u672A\u8986\u76D6\u3002");
    });
  }

  // engine/node_modules/lucide/dist/esm/defaultAttributes.js
  /**
   * @license lucide v1.8.0 - ISC
   *
   * This source code is licensed under the ISC license.
   * See the LICENSE file in the root directory of this source tree.
   */
  var defaultAttributes = {
    xmlns: "http://www.w3.org/2000/svg",
    width: 24,
    height: 24,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    "stroke-width": 2,
    "stroke-linecap": "round",
    "stroke-linejoin": "round"
  };

  // engine/node_modules/lucide/dist/esm/createElement.js
  /**
   * @license lucide v1.8.0 - ISC
   *
   * This source code is licensed under the ISC license.
   * See the LICENSE file in the root directory of this source tree.
   */
  var createSVGElement = ([tag3, attrs, children]) => {
    const element8 = document.createElementNS("http://www.w3.org/2000/svg", tag3);
    Object.keys(attrs).forEach((name) => {
      element8.setAttribute(name, String(attrs[name]));
    });
    if (children?.length) {
      children.forEach((child) => {
        const childElement = createSVGElement(child);
        element8.appendChild(childElement);
      });
    }
    return element8;
  };
  var createElement = (iconNode, customAttrs = {}) => {
    const tag3 = "svg";
    const attrs = {
      ...defaultAttributes,
      ...customAttrs
    };
    return createSVGElement([tag3, attrs, iconNode]);
  };

  // engine/node_modules/lucide/dist/esm/icons/columns-2.js
  /**
   * @license lucide v1.8.0 - ISC
   *
   * This source code is licensed under the ISC license.
   * See the LICENSE file in the root directory of this source tree.
   */
  var Columns2 = [
    ["rect", { width: "18", height: "18", x: "3", y: "3", rx: "2" }],
    ["path", { d: "M12 3v18" }]
  ];

  // engine/node_modules/lucide/dist/esm/icons/expand.js
  /**
   * @license lucide v1.8.0 - ISC
   *
   * This source code is licensed under the ISC license.
   * See the LICENSE file in the root directory of this source tree.
   */
  var Expand = [
    ["path", { d: "m15 15 6 6" }],
    ["path", { d: "m15 9 6-6" }],
    ["path", { d: "M21 16v5h-5" }],
    ["path", { d: "M21 8V3h-5" }],
    ["path", { d: "M3 16v5h5" }],
    ["path", { d: "m3 21 6-6" }],
    ["path", { d: "M3 8V3h5" }],
    ["path", { d: "M9 9 3 3" }]
  ];

  // engine/node_modules/lucide/dist/esm/icons/focus.js
  /**
   * @license lucide v1.8.0 - ISC
   *
   * This source code is licensed under the ISC license.
   * See the LICENSE file in the root directory of this source tree.
   */
  var Focus = [
    ["circle", { cx: "12", cy: "12", r: "3" }],
    ["path", { d: "M3 7V5a2 2 0 0 1 2-2h2" }],
    ["path", { d: "M17 3h2a2 2 0 0 1 2 2v2" }],
    ["path", { d: "M21 17v2a2 2 0 0 1-2 2h-2" }],
    ["path", { d: "M7 21H5a2 2 0 0 1-2-2v-2" }]
  ];

  // engine/node_modules/lucide/dist/esm/icons/hand.js
  /**
   * @license lucide v1.8.0 - ISC
   *
   * This source code is licensed under the ISC license.
   * See the LICENSE file in the root directory of this source tree.
   */
  var Hand = [
    ["path", { d: "M18 11V6a2 2 0 0 0-2-2a2 2 0 0 0-2 2" }],
    ["path", { d: "M14 10V4a2 2 0 0 0-2-2a2 2 0 0 0-2 2v2" }],
    ["path", { d: "M10 10.5V6a2 2 0 0 0-2-2a2 2 0 0 0-2 2v8" }],
    [
      "path",
      {
        d: "M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15"
      }
    ]
  ];

  // engine/node_modules/lucide/dist/esm/icons/image.js
  /**
   * @license lucide v1.8.0 - ISC
   *
   * This source code is licensed under the ISC license.
   * See the LICENSE file in the root directory of this source tree.
   */
  var Image2 = [
    ["rect", { width: "18", height: "18", x: "3", y: "3", rx: "2", ry: "2" }],
    ["circle", { cx: "9", cy: "9", r: "2" }],
    ["path", { d: "m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21" }]
  ];

  // engine/node_modules/lucide/dist/esm/icons/ratio.js
  /**
   * @license lucide v1.8.0 - ISC
   *
   * This source code is licensed under the ISC license.
   * See the LICENSE file in the root directory of this source tree.
   */
  var Ratio = [
    ["rect", { width: "12", height: "20", x: "6", y: "2", rx: "2" }],
    ["rect", { width: "20", height: "12", x: "2", y: "6", rx: "2" }]
  ];

  // engine/node_modules/lucide/dist/esm/icons/redo-2.js
  /**
   * @license lucide v1.8.0 - ISC
   *
   * This source code is licensed under the ISC license.
   * See the LICENSE file in the root directory of this source tree.
   */
  var Redo2 = [
    ["path", { d: "m15 14 5-5-5-5" }],
    ["path", { d: "M20 9H9.5A5.5 5.5 0 0 0 4 14.5A5.5 5.5 0 0 0 9.5 20H13" }]
  ];

  // engine/node_modules/lucide/dist/esm/icons/sliders-horizontal.js
  /**
   * @license lucide v1.8.0 - ISC
   *
   * This source code is licensed under the ISC license.
   * See the LICENSE file in the root directory of this source tree.
   */
  var SlidersHorizontal = [
    ["path", { d: "M10 5H3" }],
    ["path", { d: "M12 19H3" }],
    ["path", { d: "M14 3v4" }],
    ["path", { d: "M16 17v4" }],
    ["path", { d: "M21 12h-9" }],
    ["path", { d: "M21 19h-5" }],
    ["path", { d: "M21 5h-7" }],
    ["path", { d: "M8 10v4" }],
    ["path", { d: "M8 12H3" }]
  ];

  // engine/node_modules/lucide/dist/esm/icons/undo-2.js
  /**
   * @license lucide v1.8.0 - ISC
   *
   * This source code is licensed under the ISC license.
   * See the LICENSE file in the root directory of this source tree.
   */
  var Undo2 = [
    ["path", { d: "M9 14 4 9l5-5" }],
    ["path", { d: "M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5a5.5 5.5 0 0 1-5.5 5.5H11" }]
  ];

  // engine/node_modules/lucide/dist/esm/icons/zoom-in.js
  /**
   * @license lucide v1.8.0 - ISC
   *
   * This source code is licensed under the ISC license.
   * See the LICENSE file in the root directory of this source tree.
   */
  var ZoomIn = [
    ["circle", { cx: "11", cy: "11", r: "8" }],
    ["line", { x1: "21", x2: "16.65", y1: "21", y2: "16.65" }],
    ["line", { x1: "11", x2: "11", y1: "8", y2: "14" }],
    ["line", { x1: "8", x2: "14", y1: "11", y2: "11" }]
  ];

  // engine/node_modules/lucide/dist/esm/icons/zoom-out.js
  /**
   * @license lucide v1.8.0 - ISC
   *
   * This source code is licensed under the ISC license.
   * See the LICENSE file in the root directory of this source tree.
   */
  var ZoomOut = [
    ["circle", { cx: "11", cy: "11", r: "8" }],
    ["line", { x1: "21", x2: "16.65", y1: "21", y2: "16.65" }],
    ["line", { x1: "8", x2: "14", y1: "11", y2: "11" }]
  ];

  // engine/node_modules/lucide/dist/esm/lucide.js
  /**
   * @license lucide v1.8.0 - ISC
   *
   * This source code is licensed under the ISC license.
   * See the LICENSE file in the root directory of this source tree.
   */

  // engine/src/templates.mjs
  var sections = ["purpose", "materials", "procedure", "results", "discussion"];
  var plainObject = (value) => value && typeof value === "object" && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;
  function cleanTemplate(input) {
    check(plainObject(input), "\u6A21\u677F\u683C\u5F0F\u65E0\u6548\u3002");
    const result = { title: text(input.title, 100, "\u6A21\u677F\u540D\u79F0", true).trim(), description: text(input.description ?? "", 1e3, "\u6A21\u677F\u8BF4\u660E"), kind: input.kind ?? "course", sections: {}, fields: [], steps: [] };
    check(["course", "research", "general"].includes(result.kind), "\u6A21\u677F\u5B9E\u9A8C\u7C7B\u522B\u65E0\u6548\u3002");
    check(plainObject(input.sections ?? {}), "\u6A21\u677F\u680F\u76EE\u683C\u5F0F\u65E0\u6548\u3002");
    for (const key of sections) result.sections[key] = text(input.sections?.[key] ?? "", 6e3, "\u6A21\u677F\u680F\u76EE");
    check(Array.isArray(input.fields ?? []) && (input.fields ?? []).length <= 12, "\u6BCF\u4E2A\u6A21\u677F\u6700\u591A 12 \u4E2A\u7ED3\u6784\u5316\u5B57\u6BB5\u3002");
    const keys = /* @__PURE__ */ new Set();
    for (const item of input.fields ?? []) {
      check(plainObject(item), "\u6A21\u677F\u5B57\u6BB5\u683C\u5F0F\u65E0\u6548\u3002");
      check(typeof item.key === "string" && /^[a-z][a-z0-9_]{0,39}$/.test(item.key) && !["constructor", "prototype", "__proto__"].includes(item.key) && !keys.has(item.key), "\u5B57\u6BB5\u6807\u8BC6\u5FC5\u987B\u552F\u4E00\uFF0C\u4F7F\u7528\u5C0F\u5199\u82F1\u6587\u5B57\u6BCD\u3001\u6570\u5B57\u548C\u4E0B\u5212\u7EBF\u3002");
      keys.add(item.key);
      check(["text", "number", "date", "select", "checkbox"].includes(item.type), "\u4E0D\u652F\u6301\u6B64\u5B57\u6BB5\u7C7B\u578B\u3002");
      check(typeof item.required === "boolean", "\u8BF7\u660E\u786E\u5B57\u6BB5\u662F\u5426\u5FC5\u586B\u3002");
      const field2 = { key: item.key, label: text(item.label, 80, "\u5B57\u6BB5\u540D\u79F0", true).trim(), type: item.type, required: item.required, unit: text(item.unit ?? "", 30, "\u5355\u4F4D"), description: text(item.description ?? "", 240, "\u5B57\u6BB5\u8BF4\u660E"), options: [] };
      if (field2.type === "select") {
        check(Array.isArray(item.options) && item.options.length >= 2 && item.options.length <= 30, "\u4E0B\u62C9\u5B57\u6BB5\u9700\u8981 2\u201330 \u4E2A\u9009\u9879\u3002");
        field2.options = item.options.map((option4) => text(option4, 80, "\u9009\u9879", true).trim());
        check(new Set(field2.options).size === field2.options.length, "\u4E0B\u62C9\u9009\u9879\u4E0D\u80FD\u91CD\u590D\u3002");
      }
      result.fields.push(field2);
    }
    check(Array.isArray(input.steps ?? []) && (input.steps ?? []).length <= 16, "\u6BCF\u4E2A\u6A21\u677F\u6700\u591A 16 \u4E2A\u68C0\u67E5\u9879\u3002");
    result.steps = (input.steps ?? []).map((step) => text(step, 160, "\u68C0\u67E5\u9879", true).trim());
    check(new Set(result.steps).size === result.steps.length, "\u68C0\u67E5\u9879\u4E0D\u80FD\u91CD\u590D\u3002");
    check(encoder.encode(JSON.stringify(result)).length <= 5e4, "\u6A21\u677F\u8FC7\u5927\uFF0C\u8BF7\u7B80\u5316\u680F\u76EE\u548C\u5B57\u6BB5\u3002");
    return result;
  }
  var field = (key, label, type = "text", required = false, unit = "") => ({ key, label, type, required, unit });
  var builtinTemplates = [
    { id: "builtin-qpcr", revision: 1, definition: cleanTemplate({ title: "qPCR / RT-qPCR \u5B9E\u9A8C\u8BB0\u5F55", description: "\u8BB0\u5F55\u6837\u672C\u3001\u5185\u53C2\u3001\u539F\u59CB\u8BFB\u6570\u548C\u8BA1\u7B97\u524D\u63D0\uFF1B\u4E0D\u662F\u4EEA\u5668\u8BF4\u660E\u4E66\u6216\u663E\u8457\u6027\u5224\u5B9A\u3002", kind: "research", sections: { purpose: "\u8BB0\u5F55\u672C\u6B21\u6BD4\u8F83\u7684\u76EE\u6807\u57FA\u56E0\u3001\u7EC4\u522B\u53CA\u95EE\u9898\u3002", materials: "\u8BB0\u5F55\u8BD5\u5242\u3001\u5F15\u7269\u3001\u5185\u53C2\u9009\u62E9\u4F9D\u636E\u3001\u5382\u5BB6\u8D27\u53F7\u4E0E\u6279\u6B21\u3002", procedure: "\u6309\u5DF2\u9A8C\u8BC1\u7684\u672C\u5B9E\u9A8C\u5BA4\u65B9\u6848\u64CD\u4F5C\u3002\u8BB0\u5F55\u5BF9\u7167\u3001\u6280\u672F\u5B54\u4E0E\u72EC\u7ACB\u6837\u672C\u7684\u5BF9\u5E94\u5173\u7CFB\uFF0C\u4FDD\u7559\u539F\u59CB\u6269\u589E\u548C\u7194\u89E3\u8D44\u6599\u3002", results: "\u586B\u5199\u771F\u5B9E Ct / \u0394Ct \u6216\u5173\u8054\u5206\u6790\u5FEB\u7167\uFF1B\u4E0D\u8981\u628A\u672A\u6269\u589E\u586B\u4E3A 0\u3002", discussion: "\u68C0\u67E5\u6548\u7387\u3001\u5185\u53C2\u7A33\u5B9A\u6027\u3001\u5F02\u5E38\u4E0E\u672A\u6EE1\u8DB3\u7684\u524D\u63D0\uFF1B\u5047\u8BBE\u4E0E\u4E8B\u5B9E\u5206\u5F00\u8BB0\u5F55\u3002" }, fields: [field("sample_batch", "\u6837\u672C\u6279\u6B21", "text", true), field("reference_gene", "\u5185\u53C2\u540D\u79F0", "text", true), field("instrument", "\u4EEA\u5668"), field("kit_lot", "\u8BD5\u5242\u6279\u53F7")], steps: ["\u5DF2\u533A\u5206\u72EC\u7ACB\u6837\u672C\u548C\u6280\u672F\u91CD\u590D", "\u5DF2\u68C0\u67E5\u5BF9\u7167\u53CA\u539F\u59CB\u66F2\u7EBF", "\u5DF2\u4FDD\u7559\u539F\u59CB\u6570\u636E\u548C\u6240\u7528\u8BA1\u7B97\u65B9\u6CD5"] }) },
    { id: "builtin-elisa", revision: 1, definition: cleanTemplate({ title: "ELISA \u5B9E\u9A8C\u8BB0\u5F55", description: "\u7528\u4E8E\u89C4\u8303\u8BB0\u5F55\u5B9E\u9645\u8BD5\u5242\u76D2\u548C\u672C\u6279\u6B21\u6807\u51C6\u54C1\uFF1B\u5F53\u524D\u5E38\u89C4 OD \u5DE5\u5177\u4E0D\u81EA\u52A8\u53CD\u7B97\u672A\u77E5\u6D53\u5EA6\u3002", kind: "research", sections: { purpose: "\u8BB0\u5F55\u5F85\u6D4B\u6307\u6807\u3001\u6837\u672C\u4E0E\u6BD4\u8F83\u76EE\u7684\u3002", materials: "\u6309\u5B9E\u9645\u8BD5\u5242\u76D2\u586B\u5199\u5382\u5BB6\u3001\u8D27\u53F7\u3001\u7269\u79CD\u3001\u6279\u53F7\u548C\u8BF4\u660E\u4E66\u7248\u672C\u3002", procedure: "\u8BB0\u5F55\u672C\u6279\u6B21\u6807\u51C6\u54C1\u3001\u7A7A\u767D\u3001\u5BF9\u7167\u3001\u677F\u4F4D\u3001\u7A00\u91CA\u53CA\u4EEA\u5668\u8BFB\u6570\u8BBE\u7F6E\u3002\u64CD\u4F5C\u6761\u4EF6\u4EE5\u5B9E\u9645\u8BF4\u660E\u4E66\u548C\u5B9E\u9A8C\u5BA4\u65B9\u6848\u4E3A\u51C6\u3002", results: "\u4FDD\u5B58\u539F\u59CB OD\u3001\u80CC\u666F\u5904\u7406\u548C\u91CD\u590D\u5B54\u6570\u636E\uFF1B\u672A\u7ECF\u6821\u51C6\u4E0D\u5F97\u586B\u5165\u63A8\u6D4B\u6D53\u5EA6\u3002", discussion: "\u8BB0\u5F55\u5F02\u5E38\u3001\u8303\u56F4\u9650\u5236\u4E0E\u540E\u7EED\u590D\u6D4B\u8BA1\u5212\u3002" }, fields: [field("analyte", "\u68C0\u6D4B\u6307\u6807", "text", true), field("kit_lot", "\u8BD5\u5242\u76D2\u6279\u53F7", "text", true), field("sample_batch", "\u6837\u672C\u6279\u6B21"), field("dilution", "\u7A00\u91CA\u500D\u6570", "number", false, "\u500D")], steps: ["\u5DF2\u8BB0\u5F55\u5B9E\u9645\u8BF4\u660E\u4E66\u7248\u672C", "\u5DF2\u4FDD\u7559\u6807\u51C6\u54C1\u3001\u7A7A\u767D\u4E0E\u677F\u4F4D", "\u5DF2\u68C0\u67E5\u80CC\u666F\u6821\u6B63\u662F\u5426\u91CD\u590D\u6267\u884C"] }) },
    { id: "builtin-bca", revision: 1, definition: cleanTemplate({ title: "BCA \u86CB\u767D\u6D4B\u5B9A\u8BB0\u5F55", description: "\u89C4\u8303\u8BB0\u5F55\u6807\u51C6\u54C1\u3001\u6837\u672C\u4E0E\u8BFB\u6570\uFF1B\u4E0D\u63D0\u4F9B\u66FF\u4EE3\u5B9E\u9645\u8BD5\u5242\u76D2\u7684\u56FA\u5B9A\u64CD\u4F5C\u6761\u4EF6\u3002", kind: "course", sections: { purpose: "\u8BB0\u5F55\u672C\u6B21\u6D4B\u5B9A\u76EE\u6807\u548C\u6837\u672C\u6765\u6E90\u3002", materials: "\u8BB0\u5F55\u6807\u51C6\u54C1\u3001\u6837\u672C\u7F13\u51B2\u6DB2\u3001\u8BD5\u5242\u6279\u53F7\u4E0E\u5B9E\u9645\u64CD\u4F5C\u65B9\u6848\u3002", procedure: "\u6309\u8BF4\u660E\u4E66\u548C\u5B9E\u9A8C\u5BA4\u65B9\u6848\u64CD\u4F5C\uFF0C\u8BB0\u5F55\u7A7A\u767D\u3001\u6807\u51C6\u7CFB\u5217\u3001\u91CD\u590D\u5B54\u53CA\u6837\u672C\u7A00\u91CA\u3002", results: "\u4FDD\u7559\u5B9E\u9645\u8BFB\u6570\u548C\u5904\u7406\u8FC7\u7A0B\uFF0C\u8BF4\u660E\u662F\u5426\u5DF2\u5728\u4EEA\u5668\u7AEF\u6263\u9664\u7A7A\u767D\u3002", discussion: "\u8BB0\u5F55\u5E72\u6270\u56E0\u7D20\u3001\u6D4B\u5B9A\u8303\u56F4\u548C\u9700\u590D\u6D4B\u7684\u6837\u672C\u3002" }, fields: [field("sample_batch", "\u6837\u672C\u6279\u6B21", "text", true), field("standard_lot", "\u6807\u51C6\u54C1\u6279\u6B21"), field("dilution", "\u6837\u672C\u7A00\u91CA\u500D\u6570", "number", false, "\u500D")], steps: ["\u5DF2\u8BB0\u5F55\u6837\u672C\u7F13\u51B2\u6DB2", "\u5DF2\u533A\u5206\u6807\u51C6\u54C1\u3001\u7A7A\u767D\u548C\u672A\u77E5\u6837\u672C", "\u5DF2\u4FDD\u5B58\u539F\u59CB\u8BFB\u6570"] }) },
    ...[
      ["od", "\u5E38\u89C4\u8BFB\u6570", "\u5BF9\u7167\u4EEA\u5668\u6587\u4EF6\uFF0C\u4FDD\u7559\u8BFB\u6570\u7C7B\u578B\u3001\u539F\u59CB\u5355\u4F4D\u548C\u590D\u6838\u72B6\u6001\u3002", [field("series", "\u68C0\u6D4B\u9879\u76EE", "text", true), field("instrument", "\u4EEA\u5668\u7F16\u53F7"), field("unit", "\u539F\u59CB\u5355\u4F4D"), field("reference", "\u6E90\u6587\u4EF6\u7F16\u53F7")]],
      ["image", "\u56FE\u50CF\u663E\u8272", "\u8BB0\u5F55\u539F\u56FE\u6765\u6E90\u3001\u56FE\u50CF\u7F16\u53F7\u548C\u53C2\u7167\u8BF4\u660E\u3002", [field("image_id", "\u539F\u56FE\u7F16\u53F7", "text", true), field("series", "\u89C2\u5BDF\u9879\u76EE"), field("reference", "\u53C2\u7167\u8BF4\u660E")]],
      ["blot", "Western blot", "\u5C06\u539F\u56FE\u3001\u68C0\u6D4B\u6307\u6807\u548C\u5F52\u4E00\u5316\u8BF4\u660E\u4FDD\u5B58\u5728\u540C\u4E00\u6761\u8BB0\u5F55\u4E2D\u3002", [field("image_id", "\u539F\u56FE\u7F16\u53F7"), field("target", "\u68C0\u6D4B\u6307\u6807", "text", true), field("reference", "\u5F52\u4E00\u5316\u4F9D\u636E"), field("batch", "\u68C0\u6D4B\u6279\u6B21")]],
      ["flow", "\u6D41\u5F0F\u68C0\u6D4B", "\u767B\u8BB0\u6765\u6E90\u6587\u4EF6\u3001\u68C0\u6D4B\u6279\u6B21\u548C\u5206\u6790\u7248\u672C\u3002", [field("source_file", "\u6587\u4EF6\u7F16\u53F7", "text", true), field("target", "\u68C0\u6D4B\u6307\u6807"), field("batch", "\u6570\u636E\u6279\u6B21"), field("version", "\u5206\u6790\u7248\u672C")]],
      ["other", "\u5176\u4ED6\u68C0\u6D4B", "\u4FDD\u7559\u81EA\u5B9A\u4E49\u68C0\u6D4B\u540D\u79F0\u3001\u6279\u6B21\u3001\u8D44\u6599\u6765\u6E90\u53CA\u590D\u6838\u4EBA\u3002", [field("series", "\u68C0\u6D4B\u540D\u79F0", "text", true), field("batch", "\u6570\u636E\u6279\u6B21"), field("reference", "\u8D44\u6599\u6765\u6E90"), field("reviewer", "\u590D\u6838\u4EBA")]]
    ].map(([id, name, description, fields2]) => ({ id: "builtin-" + id, revision: 1, definition: cleanTemplate({
      title: name + "\u8BB0\u5F55",
      description,
      kind: "research",
      fields: fields2,
      steps: ["\u5DF2\u6838\u5BF9\u5B9E\u9A8C\u548C\u6765\u6E90\u7F16\u53F7", "\u5DF2\u4FDD\u7559\u539F\u59CB\u8D44\u6599", "\u5DF2\u6807\u660E\u5F02\u5E38\u6216\u5F85\u590D\u6838\u9879"]
    }) }))
  ];
  function templateData(payload, binding, complete = false) {
    if (!binding) return {};
    check(!payload.template_binding || JSON.stringify(payload.template_binding) === JSON.stringify(binding), "\u8BB0\u5F55\u7684\u6A21\u677F\u6765\u6E90\u4E0D\u80FD\u76F4\u63A5\u4FEE\u6539\u3002", 409);
    check(plainObject(payload.template_values ?? {}), "\u6A21\u677F\u5B57\u6BB5\u503C\u65E0\u6548\u3002");
    const values = {};
    for (const field2 of binding.definition.fields) {
      let value = payload.template_values?.[field2.key] ?? (field2.type === "checkbox" ? false : "");
      if (field2.type === "checkbox") check(typeof value === "boolean", field2.label + " \u5FC5\u987B\u662F\u52FE\u9009\u72B6\u6001\u3002");
      else {
        value = text(value, 500, field2.label).trim();
        if (value && field2.type === "number") check(/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(value) && Number.isFinite(Number(value)), field2.label + " \u9700\u8981\u6709\u9650\u6570\u503C\u3002");
        if (value && field2.type === "date") {
          const parsed = new Date(value);
          check(/^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value, field2.label + " \u65E5\u671F\u65E0\u6548\u3002");
        }
        if (value && field2.type === "select") check(field2.options.includes(value), field2.label + " \u4E0D\u5728\u5141\u8BB8\u9009\u9879\u4E2D\u3002");
      }
      if (complete && field2.required) check(value !== "" && value !== false, "\u5B8C\u6210\u8BB0\u5F55\u524D\u8BF7\u586B\u5199\uFF1A" + field2.label);
      values[field2.key] = value;
    }
    const checks = payload.template_checks ?? [];
    check(Array.isArray(checks) && checks.length <= binding.definition.steps.length && checks.every((value) => typeof value === "boolean"), "\u6A21\u677F\u68C0\u67E5\u9879\u65E0\u6548\u3002");
    return { template_binding: binding, template_values: values, template_checks: binding.definition.steps.map((step, index) => checks[index] ?? false) };
  }

  // engine/src/notebook.mjs
  var limits = { title: 200, project: 120, operator: 100, body: 1e5, purpose: 2e4, materials: 2e4, procedure: 4e4, results: 4e4, discussion: 4e4, event_draft: 4e3 };
  var localDay = () => {
    const date = /* @__PURE__ */ new Date(), offset = date.getTimezoneOffset();
    return new Date(date.getTime() - offset * 6e4).toISOString().slice(0, 10);
  };
  function cleanData(payload, binding = null) {
    check(payload && typeof payload === "object" && !Array.isArray(payload), "\u7B14\u8BB0\u683C\u5F0F\u65E0\u6548\u3002");
    const data = Object.fromEntries(Object.entries(limits).map(([key, maximum]) => [key, text(payload[key] ?? "", maximum, key)]));
    for (const key of ["title", "project", "operator"]) data[key] = data[key].trim();
    data.title ||= "\u672A\u547D\u540D\u5B9E\u9A8C";
    data.date = payload.date || localDay();
    const parsedDate = new Date(data.date);
    check(/^\d{4}-\d{2}-\d{2}$/.test(data.date) && !Number.isNaN(parsedDate.getTime()) && parsedDate.toISOString().slice(0, 10) === data.date, "\u5B9E\u9A8C\u65E5\u671F\u65E0\u6548\u3002");
    for (const [key, options, defaultValue] of [["kind", ["course", "research", "general"], "general"], ["template", ["free", "report"], "free"], ["status", ["draft", "complete"], "draft"]]) {
      data[key] = payload[key] || defaultValue;
      check(options.includes(data[key]), "\u8BB0\u5F55\u7C7B\u578B\u65E0\u6548\u3002");
    }
    check(Array.isArray(payload.tags ?? []), "\u6807\u7B7E\u683C\u5F0F\u65E0\u6548\u3002");
    data.tags = [...new Set((payload.tags ?? []).map((tag3) => text(tag3, 30, "\u6807\u7B7E", true).trim()))];
    check(data.tags.filter((tag3) => tag3 !== "\u6A21\u62DF\u6570\u636E").length <= 12, "\u6807\u7B7E\u6700\u591A 12 \u4E2A\u3002");
    if (payload.body_format !== void 0) {
      check(payload.body_format === "inline-images-v1", "\u56FE\u6587\u683C\u5F0F\u65E0\u6548\u3002");
      data.body_format = payload.body_format;
    }
    check(data.status !== "complete" || !data.event_draft.trim(), "\u8BF7\u5148\u63D0\u4EA4\u6216\u6E05\u7A7A\u8FC7\u7A0B\u8349\u7A3F\u3002");
    Object.assign(data, templateData(payload, binding, data.status === "complete"));
    return data;
  }
  function notebookDataMatches(entry, payload) {
    if (!entry || entry.deleted || entry.data?.status !== "draft") return false;
    try {
      return JSON.stringify(entry.data) === JSON.stringify(cleanData(payload, entry.data.template_binding ?? null));
    } catch {
      return false;
    }
  }

  // engine/web/desktop.mjs
  function mountDesktop() {
    const id = (key) => document.getElementById(key), ui = window.desktopLab;
    const text2 = (selector, copy) => {
      const item = document.querySelector(selector);
      if (item) item.textContent = copy;
    };
    text2(".privacy-label", "\u5B9E\u9A8C\u6570\u636E\u4FDD\u5B58\u5728\u672C\u673A");
    text2(".workspace-label span", "LOCAL");
    text2(".tiny-label", "\u672C\u673A\u5B9E\u9A8C\u5E93");
    text2(".notebook-footer span:last-child", "Windows 3.0 \u9884\u89C8 \xB7 \u9694\u79BB\u5E93 \xB7 \u975E\u4E34\u5E8A\u7528\u9014");
    text2("#notebook-guide-dialog .guide-warning", "\u4EC5\u5728\u6B64 Windows \u7528\u6237\u4E0B\u4FDD\u5B58\u3002\u5B9E\u9A8C\u5E93\u548C\u5BFC\u51FA\u6587\u4EF6\u672A\u52A0\u5BC6\uFF0C\u8BF7\u59A5\u5584\u4FDD\u7BA1\u3002\u8BF7\u5B9A\u671F\u5907\u4EFD\u81F3\u5176\u4ED6\u78C1\u76D8\u3002\u5386\u53F2\u4E0E\u54C8\u5E0C\u4E0D\u80FD\u66FF\u4EE3\u7535\u5B50\u7B7E\u540D\u3002");
    text2("#note-backup-import", "\u5BFC\u5165\u955C\u6790 ZIP \u4E3A\u65B0\u526F\u672C");
    text2("#export-dialog .saved-path-label > span", "\u672C\u673A\u8BB0\u5F55\u4F4D\u7F6E");
    text2("#records-dialog .dialog-description", "\u4ECE\u672C\u673A\u5B9E\u9A8C\u5E93\u8BFB\u53D6\u5FEB\u7167\u3002\u53EF\u5728\u67E5\u770B\u540E\u8F7D\u5165\u539F\u56FE\u590D\u6838\uFF0C\u6216\u5BFC\u51FA\u5305\u542B\u539F\u59CB\u8D44\u6599\u7684 ZIP\u3002");
    id("note-import-legacy").hidden = true;
    const backup = id("note-backup-dialog");
    const desc = backup.querySelectorAll(".dialog-description");
    desc[0].textContent = "\u5BFC\u51FA\u4E2A\u4EBA\u5B9E\u9A8C\u3001\u539F\u59CB\u9644\u4EF6\u548C\u76F8\u5173\u5386\u53F2\u3002\u6062\u590D\u65F6\u8BF7\u9009\u62E9\u4E2A\u4EBA\u5B9E\u9A8C\u5907\u4EFD ZIP\u3002\u5355\u4E2A\u5206\u6790\u5FEB\u7167\u7684 ZIP \u4EC5\u4F9B\u67E5\u770B\u548C\u590D\u6838\u3002";
    desc[1].textContent = "\u5BFC\u5165\u4F1A\u521B\u5EFA\u65B0\u526F\u672C\u3002\u539F\u59CB\u5386\u53F2\u4F5C\u4E3A\u6765\u6E90\u8D44\u6599\u4FDD\u7559\u3002ZIP \u6700\u5927 128 MB\uFF0C\u89E3\u538B\u540E\u6700\u591A 256 MB\u3002\u91CD\u590D\u5BFC\u5165\u4F1A\u751F\u6210\u591A\u4E2A\u526F\u672C\u3002";
    desc[2].textContent = "\u672C\u673A\u9644\u4EF6\u4E0A\u9650 4 GB\uFF0C\u6587\u5B57\u4E0E\u5386\u53F2\u4E0A\u9650 512 MB\u3002\u5B9E\u9645\u5360\u7528\u8FD8\u9700\u8BA1\u5165\u7D22\u5F15\u7B49\u6570\u636E\u3002";
    const panel = document.createElement("section");
    panel.className = "backup-panel desktop-panel";
    panel.innerHTML = '<div><h2>\u672C\u673A\u5B9E\u9A8C\u5E93</h2><p>\u5C06\u5DF2\u4FDD\u5B58\u7684\u5B9E\u9A8C\u3001\u5FEB\u7167\u3001\u539F\u56FE\u548C\u53F0\u8D26\u590D\u5236\u4E3A\u4E00\u4E2A SQLite \u6587\u4EF6\u3002\u773C\u955C\u5F55\u50CF\u8BF7\u5728\u5F55\u50CF\u5E93\u53E6\u884C\u5BFC\u51FA\u3002\u5907\u4EFD\u672A\u7ECF\u52A0\u5BC6\uFF0C\u8BF7\u59A5\u5584\u4FDD\u5B58\u3002</p></div><button type="button" class="button primary" data-desktop-backup>\u5907\u4EFD\u6574\u4E2A\u5B9E\u9A8C\u5E93</button>';
    backup.querySelector(".dialog-header").after(panel);
    const local = document.createElement("button");
    local.id = "desktop-db";
    local.type = "button";
    local.title = "\u8FDB\u5165\u6570\u636E\u4E0E\u5907\u4EFD \xB7 Ctrl+Shift+B \u5907\u4EFD\u5168\u5E93";
    local.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><ellipse cx="12" cy="5.5" rx="8" ry="3.3"/><path d="M4 5.5v13c0 4.4 16 4.4 16 0v-13M4 12c0 4.4 16 4.4 16 0"/></svg>\u672C\u673A\u5B9E\u9A8C\u5E93';
    local.onclick = () => id("nav-backup").click();
    id("workspace-network").after(local);
    const message = (v, flag = false) => window.toast(v, flag);
    async function execute2(action) {
      if (document.querySelector("dialog[open]")) return message("\u8BF7\u5148\u5B8C\u6210\u5F53\u524D\u5BF9\u8BDD\u6846\u4E2D\u7684\u64CD\u4F5C\u3002");
      if (state.busy) return message("\u8BF7\u7B49\u5F85\u5F53\u524D\u64CD\u4F5C\u5B8C\u6210\u3002");
      const book2 = window.ColorLensNotebook;
      try {
        if (action === "backup") {
          await book2.flush();
          await ui.backup();
          return;
        }
        if (action === "new") {
          id("note-new").click();
          return;
        }
        if (action === "open") {
          if (window.ColorLensLesson?.active) return message("\u8BF7\u5148\u8FD4\u56DE\u79D1\u7814\u6A21\u5F0F\u3002");
          if (id("analysis-view").hidden || state.path !== "photo") await book2.openAnalysisPath("photo");
          if (!id("analysis-view").hidden && state.path === "photo") id("file-input").click();
          return;
        }
        if (action === "save" && !id("notebook-view").hidden && !id("notebook-editor").hidden) {
          await book2.flush();
          message("\u5B9E\u9A8C\u7B14\u8BB0\u5DF2\u4FDD\u5B58\u5230\u672C\u673A\u3002");
          return;
        }
        if (action === "save" || action === "measure") {
          if (id("analysis-view").hidden || state.path !== "photo") return message("\u8BF7\u6253\u5F00\u56FE\u50CF\u663E\u8272\u5206\u6790\u9875\uFF0C\u6216\u4F7F\u7528\u672C\u9875\u7684\u4FDD\u5B58\u6309\u94AE\u3002");
          if (action === "save" && window.ColorLensLesson?.active) return message("\u6559\u5B66\u7EC3\u4E60\u4E0D\u4F1A\u5199\u5165\u79D1\u7814\u8BB0\u5F55\u3002");
          id(action === "measure" ? "analyze-button" : "photo-save-result").click();
          return;
        }
        if (["notebook", "archive", "backup-page", "guide", "workbench", "settings"].includes(action)) id("nav-" + (action === "backup-page" ? "backup" : action)).click();
      } catch (e) {
        message(e.message, true);
      }
    }
    ui.onCommand(execute2);
    ui.onNotice(({ message: copy, error }) => message(copy, error));
    document.querySelectorAll("[data-desktop-backup]").forEach((button4) => button4.onclick = () => execute2("backup"));
    window.addEventListener("beforeunload", (event) => {
      if (state.busy || !window.ColorLensLesson?.active && state.asset && !state.asset.simulated && !state.savedId && state.rois.length) {
        event.preventDefault();
        event.returnValue = "";
      }
    });
  }

  // engine/web/cloud.mjs
  document.addEventListener("DOMContentLoaded", () => requestAnimationFrame(() => {
    const tools = [
      ["#tool-pan", Hand],
      ["#tool-undo", Undo2],
      ["#tool-redo", Redo2],
      ["#zoom-in", ZoomIn],
      ["#zoom-out", ZoomOut],
      ["#reference-minus", ZoomOut],
      ["#reference-plus", ZoomIn],
      ["#reference-fit", Focus],
      ["#reference-original", Ratio],
      ["#zoom-fit", Focus],
      ["#zoom-fit + button", Ratio],
      ["#zoom-fit + button + button", Expand],
      ["#studio-single-mode", Image2],
      ["#studio-comparison-mode", Columns2],
      [".method-toggle", SlidersHorizontal]
    ];
    for (const [selector, icon] of tools) {
      const node5 = document.querySelector(selector);
      if (!node5) continue;
      node5.title ||= node5.getAttribute("aria-label") || node5.textContent.trim();
      node5.classList.add("bench-icon");
      node5.append(createElement(icon, { "aria-hidden": "true", width: "17", height: "17", "stroke-width": "1.75" }));
    }
  }));
  window.COLORLENS = { runtime: "desktop", version: "2.5.0" };
  window.ColorLensCsv = { parse: parseCsv2 };
  window.ColorLensRoi = { containsRegionPoint, insetRegion, maxRegionVertices, traceRegion, validRegion };
  window.ColorLensRegistration = { fitPhotoRegistration, projectPhotoRegion, transformPoint };
  var element7 = (id) => document.getElementById(id);
  var safe = (operation) => Promise.resolve().then(operation).catch((error) => window.toast ? toast(error.message, true) : alert(error.message));
  var resolveReady;
  var asset = null;
  var referenceAsset = null;
  var ready = new Promise((resolve) => {
    resolveReady = resolve;
  });
  var notify = (message) => {
    if (window.toast) toast(message);
  };
  function convertProfile(profile, pixels) {
    return new Promise((resolve, reject) => {
      const worker = new Worker("/icc-worker.js", { type: "module" });
      const done = (value) => {
        clearTimeout(timer);
        worker.terminate();
        if (value) resolve(value);
        else reject(new Error("ICC \u8F6C\u6362\u4E0D\u53EF\u7528"));
      };
      const timer = setTimeout(() => done(), 3e4);
      worker.onmessage = ({ data }) => done(data.pixels);
      worker.onerror = (event) => {
        event.preventDefault();
        done();
      };
      worker.onmessageerror = () => done();
      try {
        worker.postMessage({ profile, pixels }, [profile.buffer, pixels.buffer]);
      } catch {
        done();
      }
    });
  }
  async function loadImage(bytes, filename, simulated = false, fallback = false) {
    if (!bytes.length || bytes.length > 20 * 1048576) throw new Error("\u8BF7\u9009\u62E9 20 MB \u4EE5\u5185\u7684\u9759\u6001\u5B9E\u9A8C\u7167\u7247\u3002");
    const format3 = inspectImageFormat(bytes);
    if (!format3) throw new Error("\u53EA\u652F\u6301 JPEG\u3001PNG\u3001WebP\u3002");
    if (format3.animated) throw new Error("\u8BF7\u9009\u62E9\u9759\u6001\u56FE\u7247\uFF0C\u4E0D\u652F\u6301\u52A8\u753B\u3002");
    const plan = fallback ? { bytes, color: uncertain() } : planDecode(bytes, format3);
    let url = URL.createObjectURL(new Blob([plan.bytes], { type: format3.mime }));
    const image = new Image();
    image.src = url;
    try {
      await image.decode();
    } catch {
      URL.revokeObjectURL(url);
      if (plan.profile) return loadImage(bytes, filename, simulated, true);
      throw new Error("\u65E0\u6CD5\u89E3\u7801\u7167\u7247\uFF0C\u6587\u4EF6\u53EF\u80FD\u5DF2\u635F\u574F\u3002");
    }
    if (image.naturalWidth * image.naturalHeight > 32e6) {
      URL.revokeObjectURL(url);
      throw new Error("\u7167\u7247\u8D85\u8FC7 3200 \u4E07\u50CF\u7D20\uFF0C\u8BF7\u5148\u7F29\u5C0F\u3002");
    }
    const surface = document.createElement("canvas");
    surface.width = image.naturalWidth;
    surface.height = image.naturalHeight;
    try {
      const context = surface.getContext("2d", { willReadFrequently: true, colorSpace: "srgb" });
      context.drawImage(image, 0, 0);
      let { data: pixels } = context.getImageData(0, 0, surface.width, surface.height);
      if (format3.mime !== "image/jpeg") {
        for (let position = 3; position < pixels.length; position += 4) {
          if (pixels[position] !== 255) throw new Error("\u56FE\u7247\u5305\u542B\u900F\u660E\u50CF\u7D20\uFF0C\u8BF7\u4F7F\u7528\u5E26\u5B8C\u6574\u80CC\u666F\u7684\u7167\u7247\u3002");
        }
      }
      if (plan.profile) {
        try {
          pixels = await convertProfile(plan.profile, pixels);
          context.putImageData(new ImageData(pixels, surface.width, surface.height), 0, 0);
          const png2 = await new Promise((resolve) => surface.toBlob(resolve, "image/png"));
          if (!png2) throw new Error("\u8F6C\u6362\u9884\u89C8\u5931\u8D25");
          URL.revokeObjectURL(url);
          url = URL.createObjectURL(png2);
          plan.color = { status: "icc-converted", verified: true, working_space: "sRGB", engine: "lcms-wasm@1.0.5", intent: "perceptual", label: "ICC \u2192 sRGB \xB7 LittleCMS" };
        } catch {
          URL.revokeObjectURL(url);
          return loadImage(bytes, filename, simulated, true);
        }
      }
      const metadata = {
        filename: filename.replaceAll("\\", "/").split("/").at(-1).slice(0, 160),
        width: surface.width,
        height: surface.height,
        sha256: await sha(bytes),
        has_icc_profile: format3.hasIcc,
        color_interpretation: plan.color.label,
        color_management: plan.color,
        ...plan.color.status === "srgb-declared" ? { source_color_space: "sRGB" } : {}
      };
      return { image_id: crypto.randomUUID(), image_url: url, image: metadata, simulated, bytes, pixels };
    } catch (error) {
      URL.revokeObjectURL(url);
      throw error;
    } finally {
      surface.width = 0;
    }
  }
  function imagePreview({ image_id, image_url, image, simulated }) {
    return { image_id, image_url, image, simulated };
  }
  async function loadPhotoFile(file, simulated) {
    let buffer;
    try {
      buffer = await file.arrayBuffer();
    } catch {
      throw new Error("\u8BFB\u53D6\u6587\u4EF6\u5931\u8D25\uFF0C\u8BF7\u91CD\u8BD5\u3002");
    }
    return loadImage(new Uint8Array(buffer), file.name, simulated);
  }
  function replaceAsset(side, next) {
    const previous = side === "reference" ? referenceAsset : asset;
    if (previous && previous !== next) URL.revokeObjectURL(previous.image_url);
    if (side === "reference") referenceAsset = next;
    else asset = next;
    return next && imagePreview(next);
  }
  async function restoreImage(id, metadata, simulated, existing) {
    if (existing?.attachment_id === id && existing.image.sha256 === metadata.sha256 && existing.simulated === simulated) return existing;
    const bytes = await getBytes(id);
    if (await sha(bytes) !== metadata.sha256) throw new Error("\u539F\u56FE\u5B8C\u6574\u6027\u6821\u9A8C\u5931\u8D25\uFF0C\u5DF2\u505C\u6B62\u590D\u6838\u3002");
    const restored = await loadImage(bytes, metadata.filename, simulated);
    restored.attachment_id = id;
    return restored;
  }
  async function attachBase64(payload) {
    const entry = await request("/api/notebook/entry/" + payload.id);
    if (entry.revision !== payload.revision) throw new Error("\u8BB0\u5F55\u5DF2\u66F4\u65B0\uFF0C\u8BF7\u4FDD\u7559\u8F93\u5165\u540E\u5237\u65B0\u3002");
    return (await uploadFile(entry, payload.filename, unbase64(payload.data))).entry;
  }
  var photoPixels = ({ image, pixels, simulated }) => ({ image, pixels, simulated });
  var photoMeasurement = Promise.resolve();
  async function restoreMeasurementPixels(source, returned) {
    if (source.pixels.byteLength) return;
    if (returned instanceof Uint8ClampedArray && returned.byteLength === source.image.width * source.image.height * 4) {
      source.pixels = returned;
      return;
    }
    const restored = await loadImage(source.bytes, source.image.filename, source.simulated);
    URL.revokeObjectURL(restored.image_url);
    if (restored.image.color_management.status !== source.image.color_management.status) throw new Error("\u989C\u8272\u8F6C\u6362\u72B6\u6001\u5DF2\u53D8\u5316\uFF0C\u8BF7\u91CD\u65B0\u8F7D\u5165\u539F\u56FE\u3002");
    source.pixels = restored.pixels;
  }
  async function measureWithWorker(primary, reference, settings2) {
    const sources = reference ? [primary, reference] : [primary];
    for (const source of sources) await restoreMeasurementPixels(source);
    const input = { ...settings2, primary: photoPixels(primary), reference: reference ? photoPixels(reference) : null };
    const response = await new Promise((resolve) => {
      let worker;
      const finish = (value) => {
        worker?.terminate();
        resolve(value);
      };
      try {
        worker = new Worker("/photo-analysis-worker.js");
        worker.onmessage = ({ data }) => finish(data);
        worker.onmessageerror = () => finish(null);
        worker.onerror = (event) => {
          event.preventDefault();
          finish(null);
        };
        worker.postMessage({ ...input, returnPixels: true }, sources.map((source) => source.pixels.buffer));
      } catch {
        finish(null);
      }
    });
    for (const [index, source] of sources.entries()) await restoreMeasurementPixels(source, response?.pixels?.[index]);
    if (!response) return measurePhoto({ ...input, primary: photoPixels(primary), reference: reference ? photoPixels(reference) : null });
    if (response.error) throw new Error(response.error);
    return response.result;
  }
  function measureInBrowser(primary, reference, settings2) {
    const measurement = photoMeasurement.then(() => measureWithWorker(primary, reference, settings2));
    photoMeasurement = measurement.then(() => {
    }, () => {
    });
    return measurement;
  }
  async function cloudApi(path, payload, onProgress) {
    if (inLesson && ["/api/export", "/api/import", "/api/photo/reference", "/api/notebook/photo", "/api/restore"].includes(path))
      throw new Error("\u6559\u5B66\u4F1A\u8BDD\u4EC5\u4F7F\u7528\u5185\u7F6E\u6A21\u62DF\u56FE\uFF0C\u4E0D\u5199\u5165\u79D1\u7814\u8BB0\u5F55\u3002");
    const session = photoSession;
    function receive(next, existing) {
      if (session === photoSession) return next;
      if (next && next !== existing) URL.revokeObjectURL(next.image_url);
      throw new Error("\u5DE5\u4F5C\u6A21\u5F0F\u5DF2\u5207\u6362\uFF0C\u8BF7\u91CD\u65B0\u8F7D\u5165\u7167\u7247\u3002");
    }
    if (path === "/api/demo") {
      const response = await fetch("/samples/simulated_tubes_5.png");
      if (!response.ok) throw new Error("\u6A21\u62DF\u56FE\u7247\u672A\u8F7D\u5165\u3002");
      const data = replaceAsset("primary", receive(await loadImage(new Uint8Array(await response.arrayBuffer()), "SIMULATED-tubes.png", true)));
      replaceAsset("reference", null);
      return { ...data, rois: Array.from({ length: 5 }, (_, index) => ({ id: "R" + (index + 1), label: index ? "\u6837\u672C " + (index + 1) : "\u5BF9\u7167\u7EC4", role: index ? "sample" : "control", x: 225 + index * 247 - 34, y: 410, w: 68, h: 180 })), control_id: "R1" };
    }
    if (path === "/api/import") {
      const image = payload.file ? await loadPhotoFile(payload.file, payload.simulated) : await loadImage(unbase64(payload.data), payload.filename, payload.simulated);
      const preview = replaceAsset("primary", receive(image));
      return { ...preview, keep_reference: Boolean(referenceAsset) };
    }
    if (path === "/api/photo/reference") {
      return replaceAsset("reference", receive(await loadPhotoFile(payload.file, payload.simulated)));
    }
    if (path === "/api/photo/clear-reference") return replaceAsset("reference", null);
    if (path === "/api/mark-simulated") {
      if (!asset) throw new Error("\u8BF7\u5148\u8F7D\u5165\u7167\u7247\u3002");
      asset.simulated = true;
      return { simulated: true };
    }
    if (path === "/api/analyze") {
      if (!asset || payload.image_id !== asset.image_id) throw new Error("\u7167\u7247\u5DF2\u53D8\u66F4\uFF0C\u8BF7\u91CD\u65B0\u8F7D\u5165\u3002");
      const primary = asset, comparison = payload.comparison, reference = comparison ? referenceAsset : null;
      if (comparison && reference?.image_id !== comparison.reference_id) throw new Error("\u53C2\u8003\u56FE\u5DF2\u53D8\u66F4\uFF0C\u8BF7\u91CD\u65B0\u8F7D\u5165\u3002");
      const measuredRois = payload.sample_setup === void 0 ? payload.rois : photoSampleSelection(payload.sample_setup, payload.rois, payload.control_id, primary.image).measuredRois;
      const result = await measureInBrowser(primary, reference, {
        rois: measuredRois,
        controlId: payload.control_id,
        parameters: payload.parameters,
        anchors: comparison?.anchors
      });
      if (primary !== asset || comparison && reference !== referenceAsset) throw new Error("\u7167\u7247\u5DF2\u53D8\u66F4\uFF0C\u8BF7\u91CD\u65B0\u8F7D\u5165\u3002");
      const data = await request("/api/assays");
      const assay = data.assays.find((item) => item.id === (payload.assay_id || "generic"));
      if (!assay?.photo_allowed) throw new Error("\u6240\u9009\u65B9\u6CD5\u9700\u8981\u4EEA\u5668\u8BFB\u6570\uFF0C\u7167\u7247\u4E0D\u80FD\u66FF\u4EE3\u5438\u5149\u5EA6\u3002");
      if (primary !== asset || comparison && reference !== referenceAsset) throw new Error("\u7167\u7247\u5DF2\u53D8\u66F4\uFF0C\u8BF7\u91CD\u65B0\u8F7D\u5165\u3002");
      return { ...result, assay };
    }
    if (path === "/api/notebook/attach") return attachBase64(payload);
    if (path === "/api/notebook/photo") {
      const entry = window.ColorLensNotebook.getEntry(), file = entry.attachments.find((item) => item.id === payload.attachment_id);
      if (!file) throw new Error("\u9644\u4EF6\u4E0D\u5C5E\u4E8E\u5F53\u524D\u5B9E\u9A8C\u3002");
      const next = receive(await loadImage(await getBytes(file.id), file.filename, payload.simulated));
      next.attachment_id = file.id;
      replaceAsset("reference", null);
      return replaceAsset("primary", next);
    }
    if (path === "/api/export") {
      let checkOwner = function() {
        const link = window.ColorLensNotebook.analysisLink();
        if (session !== photoSession || asset !== primary || payload.comparison && referenceAsset !== reference || window.COLORLENS.user?.id !== owner || (link.entry_id || null) !== linkedEntry || linkedEntry && link.entry_revision !== payload.entry_revision)
          throw new Error("\u7167\u7247\u6216\u6240\u5173\u8054\u7684\u5B9E\u9A8C\u5DF2\u53D8\u5316\uFF0C\u8BF7\u91CD\u65B0\u4FDD\u5B58\u3002");
      };
      const primary = asset, reference = payload.comparison ? referenceAsset : null;
      if (!primary || primary.image_id !== payload.image_id) throw new Error("\u7167\u7247\u5DF2\u53D8\u66F4\uFF0C\u8BF7\u91CD\u65B0\u8F7D\u5165\u3002");
      const owner = window.COLORLENS.user?.id, linkedEntry = payload.entry_id || null;
      const uploadDescription = payload.comparison ? "\u4E24\u5F20\u539F\u56FE\u53CA\u5BF9\u7167\u56FE\u6807\u6CE8" : "\u539F\u56FE\u53CA\u6807\u6CE8\u56FE";
      if (!await window.ColorLensConfirmAction("\u4FDD\u5B58\u5230\u672C\u673A\u5B9E\u9A8C\u5E93", "\u786E\u8BA4\u540E\uFF0C" + uploadDescription + "\u548C\u5206\u6790\u7ED3\u679C\u5C06\u4FDD\u5B58\u5728\u6B64 Windows \u7528\u6237\u7684\u5B9E\u9A8C\u5E93\u4E2D\u3002"))
        throw new Error("\u5DF2\u53D6\u6D88\u4FDD\u5B58\uFF0C\u7167\u7247\u4ECD\u5728\u5F53\u524D\u5DE5\u4F5C\u53F0\u3002");
      checkOwner();
      const previous = primary.pendingPhotoSave;
      const experimentKey = JSON.stringify([payload.experiment.name, payload.experiment.date]);
      let pending = previous && previous.owner === owner && previous.linkedEntry === linkedEntry && (linkedEntry || previous.experimentKey === experimentKey) ? previous : null;
      const intent = JSON.stringify({ ...payload, entry_revision: void 0 });
      async function saveSnapshot() {
        checkOwner();
        onProgress?.("\u6B63\u5728\u4FDD\u5B58\u5206\u6790\u5FEB\u7167\u2026");
        const data = pending.request;
        let saved;
        try {
          saved = await request("/api/analysis/photo", data);
        } catch (error) {
          if (error.status >= 400 && error.status < 500 && error.status !== 408) pending.request = null;
          throw error;
        }
        checkOwner();
        primary.attachment_id = data.original_attachment_id;
        if (reference) reference.attachment_id = data.reference_attachment_id;
        delete primary.pendingPhotoSave;
        return saved;
      }
      if (pending?.request && pending.intent === intent) return saveSnapshot();
      onProgress?.("\u6B63\u5728\u51C6\u5907\u7167\u7247\u548C\u6807\u6CE8\u56FE\u2026");
      const result = await cloudApi("/api/analyze", payload);
      checkOwner();
      const { annotation: annotated, thumbnail } = await window.ColorLensAnnotatedImage();
      if (!annotated) throw new Error("\u6807\u6CE8\u56FE\u751F\u6210\u5931\u8D25\u3002");
      checkOwner();
      const entryId = linkedEntry || pending?.entryId;
      let entry = entryId ? await request("/api/notebook/entry/" + entryId) : await request("/api/notebook/create", { data: { title: payload.experiment.name, date: payload.experiment.date, tags: result.simulated ? ["\u6A21\u62DF\u6570\u636E"] : [] } });
      if (entryId && entry.id !== entryId || entry.deleted || entry.data.status !== "draft")
        throw new Error("\u5B9E\u9A8C\u5DF2\u53D8\u5316\u6216\u65E0\u6CD5\u7F16\u8F91\u3002\u8BF7\u6838\u5BF9\u539F\u5B9E\u9A8C\u3002");
      if (entryId && entry.revision !== (linkedEntry ? payload.entry_revision : pending.revision)) {
        const matchesUpload = pending?.uploadId && entry.revision === pending.revision + 1 && entry.attachments.some((item) => item.id === pending.uploadId && item.entry_id === entry.id && item.sha256 === pending.uploadHash);
        if (!pending || pending.sourceRevision !== payload.entry_revision || entry.revision !== pending.revision && !matchesUpload) {
          throw new Error("\u5B9E\u9A8C\u5DF2\u5728\u5176\u4ED6\u7A97\u53E3\u66F4\u65B0\u3002\u8BF7\u6838\u5BF9\u6700\u65B0\u5B9E\u9A8C\uFF0C\u5F53\u524D\u7167\u7247\u548C\u6D4B\u91CF\u7ED3\u679C\u4ECD\u5728\u6B64\u9875\u3002");
        }
      }
      pending = { owner, linkedEntry, experimentKey, entryId: entry.id, sourceRevision: payload.entry_revision, revision: entry.revision, intent };
      primary.pendingPhotoSave = pending;
      async function retain(filename, bytes, hash, label) {
        checkOwner();
        const existing = entry.attachments.find((item) => item.entry_id === entry.id && item.sha256 === hash && /\.(jpe?g|png|webp)$/i.test(item.filename));
        if (existing) return existing.id;
        onProgress?.("\u6B63\u5728\u5199\u5165" + label + "\u2026", 0, bytes.length);
        const uploaded = await uploadFile(entry, filename, bytes, (sent, total, id) => {
          checkOwner();
          pending.uploadId = id;
          pending.uploadHash = hash;
          onProgress?.(sent === total ? label + "\u5DF2\u5199\u5165\uFF0C\u6B63\u5728\u6821\u9A8C\u2026" : "\u6B63\u5728\u5199\u5165" + label + "\u2026", sent, total);
        });
        entry = uploaded.entry;
        pending.revision = entry.revision;
        pending.uploadId = null;
        return uploaded.file.id;
      }
      const originalId = await retain(primary.image.filename, primary.bytes, primary.image.sha256, result.comparison ? "\u5BF9\u7167\u539F\u56FE" : "\u539F\u59CB\u7167\u7247");
      const referenceId = result.comparison ? await retain(reference.image.filename, reference.bytes, reference.image.sha256, "\u53C2\u8003\u539F\u56FE") : null;
      const annotatedBytes = new Uint8Array(await annotated.arrayBuffer());
      const annotatedId = await retain("annotated-" + Date.now() + ".png", annotatedBytes, await sha(annotatedBytes), "\u6807\u6CE8\u56FE");
      pending.request = {
        ...payload,
        experiment: { ...payload.experiment, date: payload.experiment.date || entry.data.date },
        entry_id: entry.id,
        entry_revision: entry.revision,
        save_id: crypto.randomUUID().replaceAll("-", ""),
        result,
        ...thumbnail?.length <= 12e3 ? { thumbnail } : {},
        original_attachment_id: originalId,
        annotated_attachment_id: annotatedId,
        ...referenceId ? { reference_attachment_id: referenceId } : {}
      };
      return saveSnapshot();
    }
    if (path === "/api/restore") {
      const record = await request(path, payload);
      receive(null);
      if (record.analysis_type === "instrument") return record;
      const comparison = record.result.comparison;
      const original = asset, previousReference = referenceAsset;
      const primary = receive(await restoreImage(record.original_attachment_id, record.result.image, comparison?.primary_simulated ?? record.result.simulated, original), original);
      let reference = null;
      try {
        if (comparison) reference = receive(await restoreImage(record.reference_attachment_id, comparison.reference_image, comparison.reference_simulated, previousReference), previousReference);
      } catch (error) {
        if (primary !== original) URL.revokeObjectURL(primary.image_url);
        throw error;
      }
      const data = replaceAsset("primary", primary);
      const referencePreview = replaceAsset("reference", reference);
      return {
        ...data,
        ...record.photo_input,
        experiment: record.experiment,
        mode: record.mode,
        ...referencePreview ? { reference: referencePreview, anchors: comparison.anchors, registration_confirmed: true } : {}
      };
    }
    if (path === "/api/notebook/restore") {
      const owner = window.COLORLENS.user?.id;
      if (!await window.ColorLensConfirmAction("\u5BFC\u5165\u5907\u4EFD\u526F\u672C", "\u786E\u8BA4\u540E\u4F1A\u8BFB\u53D6 ZIP \u4E2D\u7684\u5B9E\u9A8C\u6587\u5B57\u3001\u539F\u4EF6\u4E0E\u6765\u6E90\u5386\u53F2\uFF0C\u5E76\u5728\u672C\u673A\u5DE5\u4F5C\u533A\u521B\u5EFA\u65B0\u526F\u672C\u3002\u91CD\u590D\u5BFC\u5165\u540C\u4E00\u5907\u4EFD\u4F1A\u4EA7\u751F\u591A\u4E2A\u526F\u672C\u3002"))
        throw new Error("\u5DF2\u53D6\u6D88\u5BFC\u5165\u3002");
      if (window.COLORLENS.user?.id !== owner) throw new Error("\u672C\u673A\u5DE5\u4F5C\u533A\u5DF2\u5207\u6362\uFF0C\u8BF7\u91CD\u65B0\u9009\u62E9\u5907\u4EFD\u3002");
      return importBackup(unbase64(payload.data), (message) => {
        element7("note-backup-status").textContent = message;
      });
    }
    if (path === "/api/instrument/export" && payload.entry_id) {
      const ref = window.ColorLensReadingHistory?.reference(payload);
      if (ref) payload = { ...payload, reading_review_id: ref };
    }
    return request(path, payload);
  }
  async function download(path, filename) {
    const status = (message) => {
      element7("note-backup-status").textContent = message;
    };
    if (path === "/api/notebook/backup") return downloadNotebook(null, filename, status);
    if (path.startsWith("/api/notebook/export/")) return downloadNotebook(path.split("/").at(-1), filename, status);
    throw new Error("\u672A\u77E5\u5BFC\u51FA\u7C7B\u578B\u3002");
  }
  window.ColorLensConfirmAction = mountActionDialog();
  var parked = { asset: null, referenceAsset: null };
  var inLesson = false;
  var photoSession = 0;
  function switchPhotoSession(lesson) {
    if (inLesson === lesson) return;
    photoSession++;
    const next = parked;
    parked = { asset, referenceAsset };
    ({ asset, referenceAsset } = next);
    inLesson = lesson;
  }
  async function verifyReading(entryId, file, review, csv) {
    const detail = await request("/api/flow/readings?entry=" + entryId + "&file=" + file.id);
    if (detail.file_sha256 !== file.sha256 || detail.table_sha256 !== await sha(csv) || !["method", "column", "assay", "simulated", "hand", "width", "height", "rotation", "rows", "cols"].every((key) => detail[key] === review[key])) return false;
    return detail.points?.length === review.points.length && review.points.every(({ x, y }, i) => detail.points[i]?.x === x && detail.points[i]?.y === y) && detail.items?.length === review.items.length && review.items.every((item, i) => {
      const saved = detail.items[i];
      return saved && ["well", "skip", "reviewed"].every((key) => saved[key] === item[key]) && ["flag", "candidate", "previous", "sample"].every((key) => saved[key] === (item[key] ?? "")) && saved.value === (item.skip ? "" : item.value) && saved.row === (item.skip ? null : item.row);
    });
  }
  var pendingReadings = /* @__PURE__ */ new WeakMap();
  async function keepReading(entry, file, review, csv) {
    const session = photoSession, owner = window.COLORLENS.user?.id;
    function checkOwner() {
      const link = window.ColorLensNotebook.analysisLink();
      if (inLesson || session !== photoSession || window.COLORLENS.user?.id !== owner || link.entry_id !== entry.id || link.entry_revision !== entry.revision)
        throw new Error("\u5DE5\u4F5C\u533A\u6216\u5B9E\u9A8C\u5DF2\u5207\u6362\uFF0C\u672A\u586B\u8868\u3002\u8BF7\u56DE\u539F\u5B9E\u9A8C\u6838\u5BF9\u4FDD\u5B58\u72B6\u6001\u3002");
    }
    checkOwner();
    const bytes = new Uint8Array(await file.arrayBuffer());
    const name = file.name || "SIMULATED-reading.png";
    const record = { ...review, entry_id: entry.id, table_sha256: await sha(csv) };
    async function reconcile(id) {
      checkOwner();
      const saved2 = await request("/api/notebook/entry/" + entry.id);
      checkOwner();
      const attachment = saved2.attachments.find((item) => item.id === id && item.entry_id === entry.id);
      if (saved2.id === entry.id && !saved2.deleted && saved2.data.status === "draft") {
        if (!attachment && saved2.revision === entry.revision) {
          pendingReadings.delete(file);
          return null;
        }
        if (attachment && saved2.revision === entry.revision + 1 && attachment.sha256 === await sha(bytes)) {
          checkOwner();
          const matches = await verifyReading(entry.id, attachment, review, csv);
          checkOwner();
          if (matches) {
            pendingReadings.delete(file);
            return { entry: saved2, file: attachment };
          }
        }
      }
      throw new Error("\u539F\u56FE\u3001\u5B9E\u9A8C\u7248\u672C\u6216\u6838\u5BF9\u8BB0\u5F55\u4E0D\u4E00\u81F4\uFF0C\u672A\u586B\u8868\u3002\u8BF7\u56DE\u5230\u539F\u5B9E\u9A8C\u6838\u5BF9\u3002");
    }
    let uploadId, finishing = false;
    checkOwner();
    const prior = pendingReadings.get(file);
    if (prior && prior.owner === owner && prior.session === session && prior.entry === entry) {
      const saved2 = await reconcile(prior.id);
      if (saved2) return saved2;
    }
    let saved;
    try {
      saved = await uploadFile(entry, name, bytes, (sent, total, id) => {
        checkOwner();
        uploadId = id;
        finishing = sent === total;
      }, record);
    } catch (error) {
      if (!finishing || !uploadId || error.status >= 400 && error.status < 500 && error.status !== 408) throw error;
      pendingReadings.set(file, { owner, session, entry, id: uploadId });
      const recovered = await reconcile(uploadId);
      if (!recovered) throw error;
      return recovered;
    }
    checkOwner();
    return saved;
  }
  window.ColorLensCloud = { keepReading, verifyReading, previewValues, ready, api: cloudApi, download, notebookDataMatches, mountChartInspection, switchPhotoSession };
  document.addEventListener("DOMContentLoaded", () => {
    document.querySelector(".topbar-right").prepend(motionButton());
    mountMotionSettings();
    mountDesktop();
    window.ColorLensCloud.loadStorage = mountWorkspacePages();
    window.ColorLensSnapshotLibrary = mountSnapshotLibrary();
    const snapshots = mountAnalysisView();
    window.ColorLensCloud.openRecord = snapshots.open;
    window.ColorLensCloud.closeRecord = snapshots.clear;
    window.ColorLensQpcr = mountQpcr();
    window.ColorLensElisa = mountElisa();
    window.ColorLensTemplates = mountTemplates();
    window.ColorLensSamples = mountSamples();
    window.ColorLensInventory = mountInventory();
    window.ColorLensEquipment = mountEquipment();
    mountInteroperability();
    request("/api/workspace").then(({ user }) => {
      window.COLORLENS.user = user;
      resolveReady();
    }).catch(() => {
      const notice = document.createElement("p");
      notice.className = "cloud-warning";
      notice.setAttribute("role", "alert");
      notice.textContent = "\u672C\u673A\u5DE5\u4F5C\u533A\u6682\u65F6\u65E0\u6CD5\u8BFB\u53D6\u3002\u8BF7\u9000\u51FA\u540E\u91CD\u65B0\u542F\u52A8\u955C\u6790\uFF0C\u4FDD\u7559\u539F\u5B9E\u9A8C\u5E93\u4E0E\u5907\u4EFD\u3002";
      document.querySelector("main").prepend(notice);
    });
    const footer = document.querySelector(".page-footer");
    footer.parentElement.append(footer);
    document.addEventListener("click", (event) => {
      const link = event.target.closest('a[href^="/api/download/"]');
      if (!link || event.ctrlKey || event.metaKey) return;
      event.preventDefault();
      safe(async () => {
        notify("\u6B63\u5728\u6821\u9A8C\u5E76\u6253\u5305\u5206\u6790\u5FEB\u7167\u2026");
        await downloadAnalysis(link.getAttribute("href").split("/").at(-1));
        notify("\u5DF2\u8BF7\u6C42\u4FDD\u5B58 ZIP\u3002");
      });
    });
  });
})();
