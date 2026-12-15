(() => {
  // work/mobile_lab/engine/src/common.mjs
  var encoder = new TextEncoder();
  var uid = () => crypto.randomUUID().replaceAll("-", "");
  var now = () => (/* @__PURE__ */ new Date()).toISOString();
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
  var json = (value, status = 200, headers = {}) => new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json;charset=utf-8", ...headers } });
  var query = (env, sql, ...values) => env.DB.prepare(sql).bind(...values);
  var first = (env, sql, ...values) => query(env, sql, ...values).first();
  var rows = async (env, sql, ...values) => (await query(env, sql, ...values).all()).results;
  var execute = (env, sql, ...values) => query(env, sql, ...values).run();
  async function body(request, maximum = 5e5) {
    check(Number(request.headers.get("content-length") || 0) <= maximum, "\u8BF7\u6C42\u8FC7\u5927\u3002", 413);
    check(request.headers.get("content-type")?.startsWith("application/json"), "\u9700\u8981 JSON \u8BF7\u6C42\u3002", 415);
    const reader = request.body?.getReader();
    check(reader, "\u8BF7\u6C42\u4E3A\u7A7A\u3002");
    let size = 0;
    const chunks = [];
    while (true) {
      const item = await reader.read();
      if (item.done) break;
      size += item.value.byteLength;
      if (size > maximum) {
        await reader.cancel();
        throw new AppError(413, "\u8BF7\u6C42\u8FC7\u5927\u3002");
      }
      chunks.push(item.value);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.length;
    }
    let result;
    try {
      result = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    } catch {
      throw new AppError(400, "JSON \u683C\u5F0F\u65E0\u6548\u3002");
    }
    check(result && typeof result === "object" && !Array.isArray(result), "\u8BF7\u6C42\u683C\u5F0F\u9519\u8BEF\u3002");
    return result;
  }

  // work/mobile_lab/engine/src/templates.mjs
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
        field2.options = item.options.map((option) => text(option, 80, "\u9009\u9879", true).trim());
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
    { id: "builtin-bca", revision: 1, definition: cleanTemplate({ title: "BCA \u86CB\u767D\u6D4B\u5B9A\u8BB0\u5F55", description: "\u89C4\u8303\u8BB0\u5F55\u6807\u51C6\u54C1\u3001\u6837\u672C\u4E0E\u8BFB\u6570\uFF1B\u4E0D\u63D0\u4F9B\u66FF\u4EE3\u5B9E\u9645\u8BD5\u5242\u76D2\u7684\u56FA\u5B9A\u64CD\u4F5C\u6761\u4EF6\u3002", kind: "course", sections: { purpose: "\u8BB0\u5F55\u672C\u6B21\u6D4B\u5B9A\u76EE\u6807\u548C\u6837\u672C\u6765\u6E90\u3002", materials: "\u8BB0\u5F55\u6807\u51C6\u54C1\u3001\u6837\u672C\u7F13\u51B2\u6DB2\u3001\u8BD5\u5242\u6279\u53F7\u4E0E\u5B9E\u9645\u64CD\u4F5C\u65B9\u6848\u3002", procedure: "\u6309\u8BF4\u660E\u4E66\u548C\u5B9E\u9A8C\u5BA4\u65B9\u6848\u64CD\u4F5C\uFF0C\u8BB0\u5F55\u7A7A\u767D\u3001\u6807\u51C6\u7CFB\u5217\u3001\u91CD\u590D\u5B54\u53CA\u6837\u672C\u7A00\u91CA\u3002", results: "\u4FDD\u7559\u5B9E\u9645\u8BFB\u6570\u548C\u5904\u7406\u8FC7\u7A0B\uFF0C\u8BF4\u660E\u662F\u5426\u5DF2\u5728\u4EEA\u5668\u7AEF\u6263\u9664\u7A7A\u767D\u3002", discussion: "\u8BB0\u5F55\u5E72\u6270\u56E0\u7D20\u3001\u6D4B\u5B9A\u8303\u56F4\u548C\u9700\u590D\u6D4B\u7684\u6837\u672C\u3002" }, fields: [field("sample_batch", "\u6837\u672C\u6279\u6B21", "text", true), field("standard_lot", "\u6807\u51C6\u54C1\u6279\u6B21"), field("dilution", "\u6837\u672C\u7A00\u91CA\u500D\u6570", "number", false, "\u500D")], steps: ["\u5DF2\u8BB0\u5F55\u6837\u672C\u7F13\u51B2\u6DB2", "\u5DF2\u533A\u5206\u6807\u51C6\u54C1\u3001\u7A7A\u767D\u548C\u672A\u77E5\u6837\u672C", "\u5DF2\u4FDD\u5B58\u539F\u59CB\u8BFB\u6570"] }) }
  ];
  async function loadTemplate(env, user, id, revision) {
    const builtin = builtinTemplates.find((item) => item.id === id);
    if (builtin) {
      check(revision === void 0 || revision === 1, "\u6A21\u677F\u7248\u672C\u4E0D\u5B58\u5728\u3002", 404);
      return { ...builtin, builtin: true, archived: false, sha256: await sha(JSON.stringify(builtin.definition)) };
    }
    check(typeof id === "string" && /^[a-f0-9]{32}$/.test(id), "\u6A21\u677F\u4E0D\u5B58\u5728\u3002", 404);
    const current3 = await first(env, "SELECT * FROM experiment_templates WHERE id=? AND owner=?", id, user.id);
    check(current3, "\u6A21\u677F\u4E0D\u5B58\u5728\u6216\u65E0\u6743\u8BBF\u95EE\u3002", 404);
    const selected = revision ?? current3.revision;
    check(Number.isSafeInteger(selected) && selected > 0, "\u6A21\u677F\u7248\u672C\u65E0\u6548\u3002");
    const record = await first(env, "SELECT * FROM template_versions WHERE template_id=? AND owner=? AND revision=?", id, user.id, selected);
    check(record, "\u6A21\u677F\u7248\u672C\u4E0D\u5B58\u5728\u3002", 404);
    check(await sha(record.data) === record.sha256, "\u6A21\u677F\u5B8C\u6574\u6027\u6821\u9A8C\u5931\u8D25\u3002", 409);
    return { id, revision: selected, archived: Boolean(current3.archived), builtin: false, definition: JSON.parse(record.data), sha256: record.sha256 };
  }
  async function templateBinding(env, user, payload, trusted) {
    if (trusted) return structuredClone(trusted);
    if (payload.template_ref) {
      check(plainObject(payload.template_ref), "\u6A21\u677F\u5F15\u7528\u65E0\u6548\u3002");
      const loaded = await loadTemplate(env, user, payload.template_ref.id, payload.template_ref.revision);
      check(!loaded.archived, "\u6B64\u6A21\u677F\u5DF2\u5F52\u6863\uFF0C\u4E0D\u80FD\u7528\u4E8E\u65B0\u5EFA\u8BB0\u5F55\u3002", 409);
      return { id: loaded.id, revision: loaded.revision, sha256: loaded.sha256, source: "library", definition: loaded.definition };
    }
    if (payload.template_binding) {
      const source = payload.template_binding;
      check(plainObject(source) && Number.isSafeInteger(source.revision) && source.revision > 0, "\u5BFC\u5165\u6A21\u677F\u6765\u6E90\u65E0\u6548\u3002");
      const definition = cleanTemplate(source.definition);
      return { id: text(source.id, 80, "\u6765\u6E90\u6A21\u677F\u6807\u8BC6", true), revision: source.revision, sha256: await sha(JSON.stringify(definition)), source: "imported", definition };
    }
    return null;
  }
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
  async function templatesRoute(env, user, path, payload) {
    if (path === "/api/templates/version") return json(await loadTemplate(env, user, payload.id, payload.revision));
    if (path === "/api/templates") {
      const owned = await rows(env, "SELECT current.id,current.revision,current.archived,current.updated_at,version.data,version.sha256 FROM experiment_templates current JOIN template_versions version ON version.template_id=current.id AND version.revision=current.revision WHERE current.owner=? AND version.owner=? ORDER BY current.updated_at DESC LIMIT 100", user.id, user.id);
      const items = [];
      for (const item of builtinTemplates) items.push({ ...await loadTemplate(env, user, item.id, item.revision), updated_at: null });
      for (const item of owned) {
        check(await sha(item.data) === item.sha256, "\u6A21\u677F\u5B8C\u6574\u6027\u6821\u9A8C\u5931\u8D25\u3002", 409);
        items.push({ id: item.id, revision: item.revision, archived: Boolean(item.archived), builtin: false, updated_at: item.updated_at, sha256: item.sha256, definition: JSON.parse(item.data) });
      }
      return json({ items });
    }
    check(["/api/templates/save", "/api/templates/archive"].includes(path), "\u6A21\u677F\u63A5\u53E3\u4E0D\u5B58\u5728\u3002", 404);
    let current3 = null;
    if (payload.id) {
      current3 = await loadTemplate(env, user, payload.id);
      check(!current3.builtin, "\u5185\u7F6E\u6A21\u677F\u4E0D\u80FD\u8986\u76D6\uFF0C\u8BF7\u53E6\u5B58\u4E3A\u4E2A\u4EBA\u6A21\u677F\u3002");
      check(current3.revision === payload.revision, "\u6A21\u677F\u5DF2\u5728\u5176\u4ED6\u7A97\u53E3\u66F4\u65B0\uFF0C\u8BF7\u4FDD\u7559\u8F93\u5165\u540E\u91CD\u65B0\u6253\u5F00\u3002", 409);
      check(!current3.archived, "\u5F52\u6863\u6A21\u677F\u4E0D\u80FD\u4FEE\u6539\u3002", 409);
    }
    if (path.endsWith("/archive")) {
      check(current3, "\u8BF7\u9009\u62E9\u81EA\u5DF1\u7684\u6A21\u677F\u3002");
      await env.DB.batch([query(env, "UPDATE experiment_templates SET archived=1,updated_at=? WHERE id=? AND owner=? AND revision=? AND archived=0", now(), current3.id, user.id, current3.revision), query(env, "INSERT INTO mutation_guard VALUES(changes())"), query(env, "DELETE FROM mutation_guard")]);
      return json({ ok: true });
    }
    const definition = cleanTemplate(payload.definition), serialized = JSON.stringify(definition), id = current3?.id ?? uid(), revision = (current3?.revision ?? 0) + 1, date2 = now();
    check(revision <= 100, "\u4E00\u4E2A\u6A21\u677F\u6700\u591A\u4FDD\u7559 100 \u4E2A\u7248\u672C\uFF0C\u8BF7\u53E6\u5B58\u4E3A\u65B0\u6A21\u677F\u3002");
    if (!current3) check((await first(env, "SELECT COUNT(*) AS count FROM experiment_templates WHERE owner=?", user.id)).count < 100, "\u6BCF\u4E2A\u8D26\u53F7\u6700\u591A 100 \u4E2A\u4E2A\u4EBA\u6A21\u677F\uFF08\u542B\u5F52\u6863\uFF09\u3002");
    const statements = current3 ? [query(env, "UPDATE experiment_templates SET revision=?,updated_at=? WHERE id=? AND owner=? AND revision=? AND archived=0", revision, date2, id, user.id, current3.revision), query(env, "INSERT INTO mutation_guard VALUES(changes())"), query(env, "DELETE FROM mutation_guard")] : [query(env, "INSERT INTO experiment_templates VALUES(?,?,?,0,?)", id, user.id, revision, date2)];
    statements.push(query(env, "INSERT INTO template_versions VALUES(?,?,?,?,?,?)", id, user.id, revision, serialized, await sha(serialized), date2));
    await env.DB.batch(statements);
    return json(await loadTemplate(env, user, id, revision));
  }

  // work/mobile_lab/engine/src/guidance-store.mjs
  function guidanceView(row) {
    return { id: row.id, entry_id: row.entry_id, revision: row.revision, ...JSON.parse(row.data), monitor: { epoch: row.epoch, expires_at: row.consent_until, interval_s: row.interval_s, maximum: row.max_calls, used: row.used, busy: Boolean(row.busy_id) && row.last_call > Date.now() - 9e4 }, created_at: row.created_at, updated_at: row.updated_at };
  }
  async function guidanceEvents(env, user, id) {
    return (await rows(env, "SELECT id,kind,status,data,created_at,completed_at FROM guidance_events WHERE run_id=? AND owner=? ORDER BY created_at,id", id, user.id)).map((event) => ({ ...event, data: JSON.parse(event.data) }));
  }
  async function archiveGuidance(env, user, entryId) {
    const runs = await rows(env, "SELECT * FROM guidance_runs WHERE owner=? AND entry_id=? ORDER BY created_at,id", user.id, entryId);
    return Promise.all(runs.map(async (row) => {
      const state = guidanceView(row);
      delete state.monitor;
      delete state.source_nonce;
      return { ...state, events: await guidanceEvents(env, user, row.id), notice: "\u6765\u6E90\u6307\u5BFC\u8BB0\u5F55\uFF1BAI \u89C2\u5BDF\u672A\u7ECF\u72EC\u7ACB\u6838\u9A8C\uFF0C\u5BFC\u5165\u4E0D\u6062\u590D\u91C7\u96C6\u6388\u6743\u6216\u539F\u751F\u7B7E\u540D\u3002" };
    }));
  }

  // work/mobile_lab/engine/src/notebook.mjs
  var limits = { title: 200, project: 120, operator: 100, body: 1e5, purpose: 2e4, materials: 2e4, procedure: 4e4, results: 4e4, discussion: 4e4, event_draft: 4e3 };
  function cleanData(payload, binding = null) {
    check(payload && typeof payload === "object" && !Array.isArray(payload), "\u7B14\u8BB0\u683C\u5F0F\u65E0\u6548\u3002");
    const data = Object.fromEntries(Object.entries(limits).map(([key, maximum]) => [key, text(payload[key] ?? "", maximum, key)]));
    for (const key of ["title", "project", "operator"]) data[key] = data[key].trim();
    data.title ||= "\u672A\u547D\u540D\u5B9E\u9A8C";
    data.date = payload.date || now().slice(0, 10);
    const parsedDate = new Date(data.date);
    check(/^\d{4}-\d{2}-\d{2}$/.test(data.date) && !Number.isNaN(parsedDate.getTime()) && parsedDate.toISOString().slice(0, 10) === data.date, "\u5B9E\u9A8C\u65E5\u671F\u65E0\u6548\u3002");
    for (const [key, options, defaultValue] of [["kind", ["course", "research", "general"], "general"], ["template", ["free", "report"], "free"], ["status", ["draft", "complete"], "draft"]]) {
      data[key] = payload[key] || defaultValue;
      check(options.includes(data[key]), "\u8BB0\u5F55\u7C7B\u578B\u65E0\u6548\u3002");
    }
    check(Array.isArray(payload.tags ?? []) && (payload.tags ?? []).length <= 12, "\u6807\u7B7E\u6700\u591A 12 \u4E2A\u3002");
    data.tags = [...new Set((payload.tags ?? []).map((tag2) => text(tag2, 30, "\u6807\u7B7E", true).trim()))];
    if (payload.body_format !== void 0) {
      check(payload.body_format === "inline-images-v1", "\u56FE\u6587\u683C\u5F0F\u65E0\u6548\u3002");
      data.body_format = payload.body_format;
    }
    check(data.status !== "complete" || !data.event_draft.trim(), "\u8BF7\u5148\u63D0\u4EA4\u6216\u6E05\u7A7A\u8FC7\u7A0B\u8349\u7A3F\u3002");
    Object.assign(data, templateData(payload, binding, data.status === "complete"));
    return data;
  }
  function validateImages(data, attachments) {
    if (data.body_format !== "inline-images-v1") return;
    const references = [...data.body.matchAll(/\[\[colorlens-image:([a-f0-9]{32})\]\]/g)].map((match) => match[1]);
    check(references.length <= 50 && references.every((reference) => attachments.some((item) => item.id === reference && /\.(jpe?g|png|webp)$/i.test(item.filename))), "\u6B63\u6587\u56FE\u7247\u4E0D\u5C5E\u4E8E\u672C\u6761\u8BB0\u5F55\u6216\u6570\u91CF\u8D85\u8FC7 50 \u5F20\u3002");
  }
  async function detail(env, user, id) {
    check(typeof id === "string" && /^[a-f0-9]{32}$/.test(id), "\u8BB0\u5F55\u4E0D\u5B58\u5728\u3002", 404);
    const entry = await first(env, "SELECT doc FROM entries WHERE id=? AND owner=?", id, user.id);
    check(entry, "\u8BB0\u5F55\u4E0D\u5B58\u5728\u6216\u65E0\u6743\u8BBF\u95EE\u3002", 404);
    return JSON.parse(entry.doc);
  }
  function editable(entry, revision) {
    check(Number.isSafeInteger(revision) && revision === entry.revision, "\u8FD9\u6761\u8BB0\u5F55\u5DF2\u5728\u5176\u4ED6\u7A97\u53E3\u66F4\u65B0\u3002\u8BF7\u4E0B\u8F7D\u5F53\u524D\u8F93\u5165\u6587\u672C\uFF0C\u518D\u91CD\u65B0\u6253\u5F00\u8BB0\u5F55\u3002", 409);
    check(!entry.deleted && entry.data.status === "draft", "\u8BB0\u5F55\u5DF2\u5B8C\u6210\u6216\u5728\u56DE\u6536\u7AD9\uFF0C\u8BF7\u5148\u6DFB\u52A0\u4FEE\u8BA2\u6216\u6062\u590D\u3002", 409);
  }
  function updateStatements(env, user, entry, reason, previous) {
    entry.revision = previous + 1;
    entry.updated_at = now();
    const serialized = JSON.stringify(entry);
    check(encoder.encode(serialized).length <= 45e4, "\u7B14\u8BB0\u6216\u8FC7\u7A0B\u8FC7\u957F\uFF0C\u8BF7\u62C6\u6210\u65B0\u7684\u5B9E\u9A8C\u8BB0\u5F55\u3002");
    return [
      query(env, "UPDATE entries SET doc=?,revision=?,reason=?,updated_at=? WHERE id=? AND owner=? AND revision=?", serialized, entry.revision, reason, entry.updated_at, entry.id, user.id, previous),
      query(env, "INSERT INTO mutation_guard VALUES(changes())"),
      query(env, "DELETE FROM mutation_guard")
    ];
  }
  async function save(env, user, entry, reason, previous, extra = []) {
    await env.DB.batch([...extra, ...updateStatements(env, user, entry, reason, previous)]);
    return entry;
  }
  async function create(env, user, payload, trustedBinding = null) {
    const binding = await templateBinding(env, user, payload, trustedBinding);
    const initialized = binding ? { ...binding.definition.sections, kind: binding.definition.kind, template: "report", ...payload, template_binding: binding, title: payload.title || binding.definition.title } : payload;
    const data = cleanData({ ...initialized, status: "draft" }, binding);
    data.status = "draft";
    validateImages(data, []);
    const entry = { id: uid(), data, created_at: now(), updated_at: now(), revision: 1, deleted: 0, attachments: [], events: [], analyses: [] };
    await execute(env, "INSERT INTO entries VALUES(?,?,?,?,?,?)", entry.id, user.id, JSON.stringify(entry), 1, "\u521B\u5EFA\u8BB0\u5F55", entry.updated_at);
    return entry;
  }
  async function fileRow(env, user, id) {
    const file = await first(env, "SELECT * FROM files WHERE id=? AND owner=? AND ready=1", id, user.id);
    check(file, "\u9644\u4EF6\u4E0D\u5B58\u5728\u6216\u65E0\u6743\u8BBF\u95EE\u3002", 404);
    return file;
  }
  async function fileBytes(env, file) {
    const bytes = new Uint8Array(file.size);
    let offset = 0;
    for (let position = 0; position < file.chunks; position++) {
      const chunk = await first(env, "SELECT data FROM file_chunks WHERE file_id=? AND position=?", file.id, position);
      check(chunk, "\u9644\u4EF6\u6570\u636E\u5757\u672A\u4E0A\u4F20\u5B8C\u6574\u3002", 409);
      const part = unbase64(chunk.data);
      check(offset + part.length <= bytes.length, "\u9644\u4EF6\u6570\u636E\u5F02\u5E38\u3002", 409);
      bytes.set(part, offset);
      offset += part.length;
    }
    check(offset === file.size && await sha(bytes) === file.sha256, "\u9644\u4EF6\u5B8C\u6574\u6027\u6821\u9A8C\u5931\u8D25\u3002", 409);
    return bytes;
  }
  async function fileResponse(env, file, preview = false) {
    const extension = file.filename.split(".").at(-1).toLowerCase();
    const types = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp" };
    check(!preview || types[extension], "\u53EA\u80FD\u9884\u89C8\u56FE\u7247\u3002");
    let position = 0;
    const stream = new ReadableStream({ async pull(controller) {
      try {
        if (position >= file.chunks) {
          controller.close();
          return;
        }
        const chunk = await first(env, "SELECT data FROM file_chunks WHERE file_id=? AND position=?", file.id, position++);
        check(chunk, "\u9644\u4EF6\u5757\u7F3A\u5931\u3002", 409);
        controller.enqueue(unbase64(chunk.data));
      } catch (error) {
        controller.error(error);
      }
    } });
    return new Response(stream, { headers: { "Content-Type": preview ? types[extension] : "application/octet-stream", "Content-Disposition": `${preview ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(file.filename)}`, "Content-Length": String(file.size), "X-Content-Type-Options": "nosniff" } });
  }
  async function upload(env, user, path, payload) {
    if (path === "/api/files/begin") {
      const entry2 = await detail(env, user, payload.id);
      editable(entry2, payload.revision);
      check(entry2.attachments.length < 100, "\u6BCF\u6761\u8BB0\u5F55\u6700\u591A 100 \u4E2A\u9644\u4EF6\u3002");
      const filename = text(payload.filename, 200, "\u6587\u4EF6\u540D", true).replace(/[\\/\x00-\x1f\x7f]/g, "_");
      check(/\.(jpe?g|png|webp|csv|pdf|txt|md|xlsx|docx|pptx|json|zip)$/i.test(filename), "\u4E0D\u652F\u6301\u6B64\u9644\u4EF6\u7C7B\u578B\u3002");
      check(Number.isSafeInteger(payload.size) && payload.size > 0 && payload.size <= 20 * 1024 * 1024, "\u9644\u4EF6\u9700\u5728 1 \u5B57\u8282\u81F3 20 MB \u4E4B\u95F4\u3002");
      check(/^[a-f0-9]{64}$/.test(payload.sha256), "\u9644\u4EF6\u54C8\u5E0C\u65E0\u6548\u3002");
      await execute(env, "DELETE FROM files WHERE owner=? AND ready=0 AND expires<?", user.id, Math.floor(Date.now() / 1e3));
      const id = uid();
      const chunks = Math.ceil(payload.size / 786432);
      await execute(env, "INSERT INTO files(id,owner,entry_id,filename,size,sha256,chunks,expires,created_at) VALUES(?,?,?,?,?,?,?,?,?)", id, user.id, entry2.id, filename, payload.size, payload.sha256, chunks, Math.floor(Date.now() / 1e3) + 3600, now());
      return { id, chunks };
    }
    const file = await first(env, "SELECT * FROM files WHERE id=? AND owner=? AND ready=0 AND expires>?", payload.upload_id, user.id, Math.floor(Date.now() / 1e3));
    check(file, "\u4E0A\u4F20\u5DF2\u5B8C\u6210\u6216\u5DF2\u8FC7\u671F\uFF0C\u8BF7\u91CD\u8BD5\u3002", 404);
    if (path === "/api/files/cancel") {
      await execute(env, "DELETE FROM files WHERE id=? AND owner=? AND ready=0", file.id, user.id);
      return { ok: true };
    }
    if (path === "/api/files/chunk") {
      check(Number.isInteger(payload.position) && payload.position >= 0 && payload.position < file.chunks, "\u9644\u4EF6\u5757\u7F16\u53F7\u65E0\u6548\u3002");
      const encoded = text(payload.data, 1048576, "\u9644\u4EF6\u5757", true);
      check(encoded.length % 4 === 0 && !/[^A-Za-z0-9+/=]/.test(encoded) && !encoded.slice(0, -2).includes("="), "\u9644\u4EF6\u7F16\u7801\u65E0\u6548\u3002");
      const bytes2 = unbase64(encoded);
      const expected = payload.position === file.chunks - 1 ? file.size - payload.position * 786432 : 786432;
      check(bytes2.length === expected, "\u9644\u4EF6\u5757\u957F\u5EA6\u9519\u8BEF\u3002");
      await execute(env, "INSERT OR REPLACE INTO file_chunks VALUES(?,?,?)", file.id, payload.position, encoded);
      return { ok: true };
    }
    check(path === "/api/files/finish", "\u63A5\u53E3\u4E0D\u5B58\u5728\u3002", 404);
    const entry = await detail(env, user, file.entry_id);
    editable(entry, payload.revision);
    check(entry.attachments.length < 100, "\u6BCF\u6761\u8BB0\u5F55\u6700\u591A 100 \u4E2A\u9644\u4EF6\u3002");
    const bytes = await fileBytes(env, file);
    if (/\.(jpe?g|png|webp)$/i.test(file.filename)) {
      const jpeg = bytes[0] === 255 && bytes[1] === 216;
      const png = bytes.slice(0, 8).join(",") === "137,80,78,71,13,10,26,10";
      const webp = new TextDecoder().decode(bytes.slice(0, 4)) === "RIFF" && new TextDecoder().decode(bytes.slice(8, 12)) === "WEBP";
      const extension = file.filename.split(".").at(-1).toLowerCase();
      check({ jpg: jpeg, jpeg, png, webp }[extension], "\u56FE\u7247\u5185\u5BB9\u4E0E\u6269\u5C55\u540D\u4E0D\u5339\u914D\u3002");
    }
    entry.attachments.push({ id: file.id, entry_id: entry.id, filename: file.filename, size: file.size, sha256: file.sha256, created_at: file.created_at });
    return save(env, user, entry, "\u6DFB\u52A0\u539F\u59CB\u9644\u4EF6", payload.revision, [query(env, "UPDATE files SET ready=1 WHERE id=? AND owner=? AND ready=0", file.id, user.id)]);
  }
  async function notebookRoute(env, user, request, path, payload, url) {
    if (path === "/api/notebook/info") {
      const usage = await first(env, "SELECT doc_bytes,file_bytes FROM users WHERE id=?", user.id);
      return json({ data_directory: "\u672C\u673A\u5DE5\u4F5C\u533A \xB7 \u672C\u5730 SQLite \xB7 \u8BF7\u5728\u6570\u636E\u4E0E\u5907\u4EFD\u9875\u5907\u4EFD", ...usage });
    }
    if (path === "/api/notebook") {
      const all = (await rows(env, "SELECT doc FROM entries WHERE owner=? ORDER BY updated_at DESC", user.id)).map((row) => JSON.parse(row.doc));
      const active = all.filter((entry) => !entry.deleted);
      const search = (url.searchParams.get("q") || "").slice(0, 200).toLowerCase();
      const trash = url.searchParams.get("trash") === "true" || url.searchParams.get("trash") === "1";
      const selected = all.filter((entry) => Boolean(entry.deleted) === trash).filter((entry) => ["status", "project", "kind"].every((key) => !url.searchParams.get(key) || entry.data[key] === url.searchParams.get(key))).filter((entry) => !search || JSON.stringify(entry.data).toLowerCase().includes(search));
      const offset = Math.max(0, Number(url.searchParams.get("offset")) || 0);
      return json({ entries: selected.slice(offset, offset + 40), total: selected.length, counts: { total: active.length, draft: active.filter((entry) => entry.data.status === "draft").length, complete: active.filter((entry) => entry.data.status === "complete").length }, projects: [...new Set(active.map((entry) => entry.data.project).filter(Boolean))], offset });
    }
    if (path === "/api/notebook/create") return json(await create(env, user, payload.data || {}));
    if (path.startsWith("/api/notebook/entry/")) return json(await detail(env, user, path.split("/").at(-1)));
    if (path.startsWith("/api/notebook/history/")) {
      const id = path.split("/").at(-1);
      await detail(env, user, id);
      const offset = Math.max(0, Number(url.searchParams.get("offset")) || 0);
      return json({ items: await rows(env, "SELECT revision,reason,created_at FROM revisions WHERE entry_id=? AND owner=? ORDER BY revision DESC LIMIT 40 OFFSET ?", id, user.id, offset), total: (await first(env, "SELECT COUNT(*) AS count FROM revisions WHERE entry_id=? AND owner=?", id, user.id)).count });
    }
    if (path.startsWith("/api/notebook/revision/")) {
      const parts = path.split("/");
      await detail(env, user, parts.at(-2));
      const revision = await first(env, "SELECT snapshot FROM revisions WHERE entry_id=? AND owner=? AND revision=?", parts.at(-2), user.id, Number(parts.at(-1)));
      check(revision, "\u8BE5\u7248\u672C\u4E0D\u5B58\u5728\u3002", 404);
      return json(JSON.parse(revision.snapshot));
    }
    if (path.startsWith("/api/notebook/attachment/") || path.startsWith("/api/notebook/preview/")) return fileResponse(env, await fileRow(env, user, path.split("/").at(-1)), path.includes("/preview/"));
    if (path === "/api/notebook/backup-index") {
      return json({ schema: "colorlens-cloud-1", app_version: "0.4.0", created_at: now(), entries: (await rows(env, "SELECT doc FROM entries WHERE owner=? ORDER BY updated_at", user.id)).map((row) => JSON.parse(row.doc)) });
    }
    if (path.startsWith("/api/notebook/archive/")) {
      const entry = await detail(env, user, path.split("/").at(-1));
      const guidance = await archiveGuidance(env, user, entry.id);
      return json({ entry, revisions: await rows(env, "SELECT revision,snapshot,reason,created_at FROM revisions WHERE owner=? AND entry_id=? ORDER BY revision", user.id, entry.id), analyses: await rows(env, "SELECT id,data,sha256,created_at FROM analyses WHERE owner=? AND entry_id=?", user.id, entry.id), ai: await rows(env, "SELECT id,revision,input,input_hash,task,result,status,model,created_at,completed_at FROM ai_runs WHERE owner=? AND entry_id=?", user.id, entry.id), ...guidance.length ? { guidance } : {} });
    }
    if (path === "/api/notebook/import-legacy") throw new AppError(400, "\u8BF7\u5728 V0.3 \u5BFC\u51FA ZIP\uFF0C\u7136\u540E\u5728\u6B64\u9009\u62E9\u8BE5\u5907\u4EFD\u5BFC\u5165\u3002");
    if (path === "/api/notebook/duplicate") {
      const source = await detail(env, user, payload.id);
      return json(await create(env, user, { ...source.data, title: source.data.title + "\uFF08\u518D\u6B21\u5B9E\u9A8C\uFF09", date: now().slice(0, 10), body: "", body_format: void 0, results: "", discussion: "", event_draft: "", template_values: {}, template_checks: [], tags: source.data.tags.filter((tag2) => tag2 !== "\u6A21\u62DF\u6570\u636E") }, source.data.template_binding ?? null));
    }
    if (["/api/notebook/save", "/api/notebook/action", "/api/notebook/event"].includes(path)) {
      const entry = await detail(env, user, payload.id);
      check(entry.revision === payload.revision, "\u8BB0\u5F55\u5DF2\u5728\u5176\u4ED6\u7A97\u53E3\u4FEE\u6539\uFF0C\u8BF7\u5148\u4FDD\u7559\u8F93\u5165\u526F\u672C\u3002", 409);
      let reason = "\u4FDD\u5B58\u7B14\u8BB0";
      if (path.endsWith("/save")) {
        editable(entry, payload.revision);
        const data = cleanData(payload.data, entry.data.template_binding ?? null);
        validateImages(data, entry.attachments);
        if (JSON.stringify(data) === JSON.stringify(entry.data)) return json(entry);
        entry.data = data;
      } else if (path.endsWith("/event")) {
        editable(entry, payload.revision);
        check(entry.events.length < 1e3, "\u8FC7\u7A0B\u8BB0\u5F55\u8FC7\u591A\uFF0C\u8BF7\u5EFA\u7ACB\u4E0B\u4E00\u6761\u5B9E\u9A8C\u3002");
        entry.events.push({ id: uid(), entry_id: entry.id, text: text(payload.text, 4e3, "\u8FC7\u7A0B\u8BB0\u5F55", true), created_at: now() });
        entry.data.event_draft = "";
        reason = "\u6DFB\u52A0\u8FC7\u7A0B\u8BB0\u5F55";
      } else {
        check(["trash", "recover", "reopen"].includes(payload.action), "\u64CD\u4F5C\u65E0\u6548\u3002");
        if (payload.action === "reopen") {
          check(!entry.deleted && entry.data.status === "complete", "\u53EA\u6709\u5DF2\u5B8C\u6210\u8BB0\u5F55\u53EF\u4EE5\u6DFB\u52A0\u4FEE\u8BA2\u3002");
          reason = "\u91CD\u65B0\u7F16\u8F91\uFF1A" + text(payload.reason, 1e3, "\u4FEE\u8BA2\u539F\u56E0", true);
          entry.data.status = "draft";
        } else {
          entry.deleted = payload.action === "trash" ? 1 : 0;
          reason = payload.action === "trash" ? "\u79FB\u5165\u56DE\u6536\u7AD9" : "\u6062\u590D\u8BB0\u5F55";
        }
      }
      return json(await save(env, user, entry, reason, payload.revision));
    }
    throw new AppError(404, "\u63A5\u53E3\u4E0D\u5B58\u5728\u3002");
  }

  // work/mobile_lab/engine/src/assays.json
  var assays_default = [{ id: "generic", name: "\u901A\u7528\u989C\u8272\u6BD4\u8F83", category: "\u901A\u7528\u5DE5\u5177", principle: "\u540C\u4E00\u7167\u7247\u4E2D\u7684\u76F8\u5BF9\u989C\u8272\u6BD4\u8F83", wavelength: null, reference: "ColorLens V0.1 \u56FE\u50CF\u5206\u6790\u5185\u6838", source_url: "https://scikit-image.org/docs/stable/api/skimage.color.html", note: "RGB\u3001Lab\u3001\u0394E00 \u662F\u56FE\u50CF\u6307\u6807\uFF1B\u4E0D\u80FD\u7531\u6B64\u63A8\u51FA\u5438\u5149\u5EA6\u6216\u6D53\u5EA6\u3002", photo_allowed: true, instrument_allowed: false, preferred_path: "photo", direction: "increasing", species: "\u4E0D\u9002\u7528", verified_on: "2026-10-19", validation: "\u65B9\u6CD5\u8D44\u6599\u5DF2\u6838\u5BF9\uFF1B\u672C\u8F6F\u4EF6\u5C1A\u672A\u5B8C\u6210\u771F\u5B9E\u8BD5\u5242\u76D2\u9002\u914D\u9A8C\u8BC1", concentration_enabled: false }, { id: "il6", name: "IL-6\uFF08\u4EBA\uFF09ELISA", category: "\u7EC6\u80DE\u56E0\u5B50", principle: "\u5939\u5FC3 ELISA\uFF0C\u9176\u4FC3\u5E95\u7269\u663E\u8272", wavelength: 450, reference: "Invitrogen Human IL-6 ELISA\uFF0CKAC1261", source_url: "https://www.thermofisher.com/order/catalog/product/KAC1261/faqs", note: "\u5B9A\u91CF\u9700\u8981\u9176\u6807\u4EEA\u8BFB\u6570\u4E0E\u672C\u6279\u6807\u51C6\u54C1\uFF1B\u7167\u7247\u4E0D\u80FD\u6362\u7B97 pg/mL\u3002", photo_allowed: false, instrument_allowed: true, preferred_path: "instrument", direction: "increasing", species: "\u4EBA\uFF1B\u5B9E\u9645\u6837\u672C\u4E0E\u8D27\u53F7\u9700\u6838\u5BF9", verified_on: "2026-10-19", validation: "\u65B9\u6CD5\u8D44\u6599\u5DF2\u6838\u5BF9\uFF1B\u672C\u8F6F\u4EF6\u5C1A\u672A\u5B8C\u6210\u771F\u5B9E\u8BD5\u5242\u76D2\u9002\u914D\u9A8C\u8BC1", concentration_enabled: false }, { id: "il10", name: "IL-10\uFF08\u4EBA\uFF09ELISA", category: "\u7EC6\u80DE\u56E0\u5B50", principle: "\u5939\u5FC3 ELISA\uFF0C\u7EC8\u6B62\u540E\u7684\u5E95\u7269\u663E\u8272", wavelength: 450, reference: "R&D Systems Quantikine Human IL-10\uFF0CD1000B", source_url: "https://resources.rndsystems.com/pdfs/datasheets/d1000b.pdf", note: "\u6B64\u6A21\u677F\u662F IL-10 \u7EC6\u80DE\u56E0\u5B50\uFF0C\u4E0D\u662F IL-10 \u53D7\u4F53\uFF1B\u4E0D\u540C\u7269\u79CD\u548C\u8BD5\u5242\u76D2\u4E0D\u80FD\u5171\u7528\u66F2\u7EBF\u3002", photo_allowed: false, instrument_allowed: true, preferred_path: "instrument", direction: "increasing", species: "\u4EBA\uFF1B\u5B9E\u9645\u6837\u672C\u4E0E\u8D27\u53F7\u9700\u6838\u5BF9", verified_on: "2026-10-19", validation: "\u65B9\u6CD5\u8D44\u6599\u5DF2\u6838\u5BF9\uFF1B\u672C\u8F6F\u4EF6\u5C1A\u672A\u5B8C\u6210\u771F\u5B9E\u8BD5\u5242\u76D2\u9002\u914D\u9A8C\u8BC1", concentration_enabled: false }, { id: "tnfa", name: "TNF-\u03B1\uFF08\u4EBA\uFF09ELISA", category: "\u7EC6\u80DE\u56E0\u5B50", principle: "\u5939\u5FC3 ELISA\uFF0CTMB \u663E\u8272", wavelength: 450, reference: "R&D Systems Quantikine Human TNF-\u03B1\uFF0CDTA00D", source_url: "https://resources.rndsystems.com/pdfs/datasheets/dta00d.pdf", note: "\u7EC8\u6B62\u524D\u540E\u7684\u663E\u8272\u9636\u6BB5\u4E0D\u540C\uFF1B\u4EEA\u5668\u53C2\u8003\u6CE2\u957F\u548C\u8BFB\u6570\u65F6\u9650\u6309\u5B9E\u9645\u8BF4\u660E\u4E66\u6267\u884C\u3002", photo_allowed: false, instrument_allowed: true, preferred_path: "instrument", direction: "increasing", species: "\u4EBA\uFF1B\u5B9E\u9645\u6837\u672C\u4E0E\u8D27\u53F7\u9700\u6838\u5BF9", verified_on: "2026-10-19", validation: "\u65B9\u6CD5\u8D44\u6599\u5DF2\u6838\u5BF9\uFF1B\u672C\u8F6F\u4EF6\u5C1A\u672A\u5B8C\u6210\u771F\u5B9E\u8BD5\u5242\u76D2\u9002\u914D\u9A8C\u8BC1", concentration_enabled: false }, { id: "il1b", name: "IL-1\u03B2\uFF08\u4EBA\uFF09ELISA", category: "\u7EC6\u80DE\u56E0\u5B50", principle: "\u5939\u5FC3 ELISA\uFF0C\u7EC8\u70B9\u8BFB\u6570", wavelength: 450, reference: "Abcam Human IL-1 beta ELISA\uFF0Cab214025\uFF0Cprotocol v4", source_url: "https://content.abcam.com/content/dam/abcam/product/documents/214/ab214025/Human-IL-1-beta-ELISA-Kit-protocol-book-v4-ab214025%20%28website%29.pdf", note: "\u4EE5\u53C2\u8003\u4EA7\u54C1\u7EC8\u70B9\u6CD5\u4E3A\u4F8B\uFF1B\u4E0D\u628A\u5176\u4ED6\u54C1\u724C\u3001\u7269\u79CD\u6216\u52A8\u529B\u5B66\u65B9\u6CD5\u89C6\u4E3A\u5DF2\u9002\u914D\u3002", photo_allowed: false, instrument_allowed: true, preferred_path: "instrument", direction: "increasing", species: "\u4EBA\uFF1B\u5B9E\u9645\u6837\u672C\u4E0E\u8D27\u53F7\u9700\u6838\u5BF9", verified_on: "2026-10-19", validation: "\u65B9\u6CD5\u8D44\u6599\u5DF2\u6838\u5BF9\uFF1B\u672C\u8F6F\u4EF6\u5C1A\u672A\u5B8C\u6210\u771F\u5B9E\u8BD5\u5242\u76D2\u9002\u914D\u9A8C\u8BC1", concentration_enabled: false }, { id: "ifng", name: "IFN-\u03B3\uFF08\u4EBA\uFF09ELISA", category: "\u7EC6\u80DE\u56E0\u5B50", principle: "\u5939\u5FC3 ELISA\uFF0C\u9176\u4FC3\u663E\u8272", wavelength: 450, reference: "Invitrogen Human IFN gamma Platinum ELISA\uFF0CBMS228", source_url: "https://tools.thermofisher.com/content/sfs/manuals/228CE.pdf", note: "\u53EA\u6574\u7406\u771F\u5B9E\u9176\u6807\u4EEA\u6570\u636E\uFF1B\u6D53\u5EA6\u8BA1\u7B97\u5E94\u91C7\u7528\u5B9E\u9645\u8BD5\u5242\u76D2\u8981\u6C42\u548C\u672C\u6279\u6807\u51C6\u66F2\u7EBF\u3002", photo_allowed: false, instrument_allowed: true, preferred_path: "instrument", direction: "increasing", species: "\u4EBA\uFF1B\u5B9E\u9645\u6837\u672C\u4E0E\u8D27\u53F7\u9700\u6838\u5BF9", verified_on: "2026-10-19", validation: "\u65B9\u6CD5\u8D44\u6599\u5DF2\u6838\u5BF9\uFF1B\u672C\u8F6F\u4EF6\u5C1A\u672A\u5B8C\u6210\u771F\u5B9E\u8BD5\u5242\u76D2\u9002\u914D\u9A8C\u8BC1", concentration_enabled: false }, { id: "bca", name: "BCA \u86CB\u767D\u6D4B\u5B9A", category: "\u86CB\u767D\u4E0E\u7EC6\u80DE\u5B9E\u9A8C", principle: "\u94DC\u79BB\u5B50\u53CD\u5E94\u4E0E BCA \u914D\u4F4D\u663E\u7D2B\u8272", wavelength: 562, reference: "Thermo Scientific Pierce BCA Protein Assay", source_url: "https://www.thermofisher.com/TFS-Assets/LSG/manuals/MAN0011430_Pierce_BCA_Protein_Asy_UG.pdf", note: "\u9700\u8981\u6807\u51C6\u86CB\u767D\u3001\u7A7A\u767D\u53CA\u4E00\u81F4\u7684\u53CD\u5E94\u6761\u4EF6\uFF1B\u4E0D\u91C7\u7528\u8DE8\u6279\u901A\u7528\u7684\u989C\u8272\u2014\u6D53\u5EA6\u5173\u7CFB\u3002", photo_allowed: false, instrument_allowed: true, preferred_path: "instrument", direction: "increasing", species: "\u4E0D\u9002\u7528", verified_on: "2026-10-19", validation: "\u65B9\u6CD5\u8D44\u6599\u5DF2\u6838\u5BF9\uFF1B\u672C\u8F6F\u4EF6\u5C1A\u672A\u5B8C\u6210\u771F\u5B9E\u8BD5\u5242\u76D2\u9002\u914D\u9A8C\u8BC1", concentration_enabled: false }, { id: "bradford", name: "Bradford \u86CB\u767D\u6D4B\u5B9A", category: "\u86CB\u767D\u4E0E\u7EC6\u80DE\u5B9E\u9A8C", principle: "\u8003\u9A6C\u65AF\u4EAE\u84DD\u67D3\u6599\u7ED3\u5408\u86CB\u767D", wavelength: 595, reference: "Thermo Scientific Bradford Assays", source_url: "https://www.thermofisher.com/us/en/home/life-science/protein-biology/protein-assays-analysis/protein-assays/bradford-assays.html", note: "\u86CB\u767D\u79CD\u7C7B\u4E0E\u7F13\u51B2\u6DB2\u4F1A\u5F71\u54CD\u54CD\u5E94\uFF1BCSV \u4E2D\u7684\u6807\u51C6\u6D53\u5EA6\u53EA\u662F\u7528\u6237\u5DF2\u77E5\u8F93\u5165\uFF0C\u4E0D\u662F\u8F6F\u4EF6\u9884\u6D4B\u3002", photo_allowed: false, instrument_allowed: true, preferred_path: "instrument", direction: "increasing", species: "\u4E0D\u9002\u7528", verified_on: "2026-10-19", validation: "\u65B9\u6CD5\u8D44\u6599\u5DF2\u6838\u5BF9\uFF1B\u672C\u8F6F\u4EF6\u5C1A\u672A\u5B8C\u6210\u771F\u5B9E\u8BD5\u5242\u76D2\u9002\u914D\u9A8C\u8BC1", concentration_enabled: false }, { id: "lowry", name: "Lowry \u86CB\u767D\u6D4B\u5B9A", category: "\u86CB\u767D\u4E0E\u7EC6\u80DE\u5B9E\u9A8C", principle: "\u6539\u826F Lowry \u94DC\u53CD\u5E94\u4E0E Folin \u663E\u8272", wavelength: 750, reference: "Thermo Scientific Pierce Modified Lowry\uFF0C23240", source_url: "https://documents.thermofisher.com/TFS-Assets/LSG/manuals/MAN0011229_Mod_Lowry_Protein_Asy_UG.pdf", note: "\u91C7\u7528\u53C2\u8003\u4EA7\u54C1 750 nm \u8BFB\u6570\uFF1B\u4E0D\u540C Lowry \u53D8\u4F53\u9700\u6309\u81EA\u5DF1\u7684\u8BF4\u660E\u4E66\u8BBE\u7F6E\u3002", photo_allowed: false, instrument_allowed: true, preferred_path: "instrument", direction: "increasing", species: "\u4E0D\u9002\u7528", verified_on: "2026-10-19", validation: "\u65B9\u6CD5\u8D44\u6599\u5DF2\u6838\u5BF9\uFF1B\u672C\u8F6F\u4EF6\u5C1A\u672A\u5B8C\u6210\u771F\u5B9E\u8BD5\u5242\u76D2\u9002\u914D\u9A8C\u8BC1", concentration_enabled: false }, { id: "cck8", name: "CCK-8 \u7EC6\u80DE\u6D3B\u6027", category: "\u86CB\u767D\u4E0E\u7EC6\u80DE\u5B9E\u9A8C", principle: "WST-8 \u88AB\u8FD8\u539F\u5F62\u6210\u53EF\u6EB6\u6027\u7532\u81DC", wavelength: 450, reference: "Dojindo Cell Counting Kit-8\uFF0CCK04", source_url: "https://www.dojindo.co.jp/products_e/CK04/", note: "OD \u53CD\u6620\u4EE3\u8C22\u76F8\u5173\u4FE1\u53F7\uFF1B\u4E0D\u80FD\u76F4\u63A5\u7B49\u540C\u7EC6\u80DE\u6570\u3002\u9700\u7EC6\u80DE\u3001\u57F9\u517B\u57FA\u4E0E\u5904\u7406\u80CC\u666F\u5BF9\u7167\u3002", photo_allowed: false, instrument_allowed: true, preferred_path: "instrument", direction: "increasing", species: "\u4E0D\u9002\u7528", verified_on: "2026-10-19", validation: "\u65B9\u6CD5\u8D44\u6599\u5DF2\u6838\u5BF9\uFF1B\u672C\u8F6F\u4EF6\u5C1A\u672A\u5B8C\u6210\u771F\u5B9E\u8BD5\u5242\u76D2\u9002\u914D\u9A8C\u8BC1", concentration_enabled: false }, { id: "mtt", name: "MTT \u7EC6\u80DE\u6D3B\u6027", category: "\u86CB\u767D\u4E0E\u7EC6\u80DE\u5B9E\u9A8C", principle: "\u56DB\u5511\u76D0\u8FD8\u539F\u5F62\u6210\u7532\u81DC\uFF0C\u6EB6\u89E3\u540E\u8BFB\u6570", wavelength: 570, reference: "Invitrogen CyQUANT MTT\uFF0CV13154", source_url: "https://assets.thermofisher.com/TFS-Assets/LSG/manuals/MAN0019028_CyQUANT_MTT_CellProliferationAssayKit_PI.pdf", note: "\u7ED3\u6676\u672A\u5B8C\u5168\u6EB6\u89E3\u4F1A\u5F71\u54CD\u8BFB\u6570\u3002\u6B64\u5904\u53C2\u8003 V13154\uFF0C\u5176\u4ED6\u65B9\u6848\u6CE2\u957F\u53EF\u80FD\u4E0D\u540C\u3002", photo_allowed: false, instrument_allowed: true, preferred_path: "instrument", direction: "increasing", species: "\u4E0D\u9002\u7528", verified_on: "2026-10-19", validation: "\u65B9\u6CD5\u8D44\u6599\u5DF2\u6838\u5BF9\uFF1B\u672C\u8F6F\u4EF6\u5C1A\u672A\u5B8C\u6210\u771F\u5B9E\u8BD5\u5242\u76D2\u9002\u914D\u9A8C\u8BC1", concentration_enabled: false }, { id: "sod", name: "SOD \u6D3B\u6027\uFF08WST \u6CD5\uFF09", category: "\u86CB\u767D\u4E0E\u7EC6\u80DE\u5B9E\u9A8C", principle: "WST \u663E\u8272\u7684\u6291\u5236\u578B\u6D4B\u5B9A", wavelength: 450, reference: "Sigma-Aldrich SOD Determination Kit\uFF0C19160", source_url: "https://www.sigmaaldrich.com/deepweb/assets/sigmaaldrich/product/documents/254/301/19160dat.pdf", note: "\u4FE1\u53F7\u65B9\u5411\u4E0E\u666E\u901A\u663E\u8272\u53EF\u80FD\u76F8\u53CD\uFF1B\u6D3B\u6027\u8BA1\u7B97\u9700\u8981\u672C\u6CD5\u7684\u4E13\u7528\u591A\u7C7B\u7A7A\u767D\uFF0C\u4E0D\u80FD\u7528\u5355\u4E00\u7A7A\u767D\u516C\u5F0F\u4EE3\u66FF\u3002", photo_allowed: false, instrument_allowed: true, preferred_path: "instrument", direction: "decreasing", species: "\u4E0D\u9002\u7528", verified_on: "2026-10-19", validation: "\u65B9\u6CD5\u8D44\u6599\u5DF2\u6838\u5BF9\uFF1B\u672C\u8F6F\u4EF6\u5C1A\u672A\u5B8C\u6210\u771F\u5B9E\u8BD5\u5242\u76D2\u9002\u914D\u9A8C\u8BC1", concentration_enabled: false }, { id: "nadh", name: "NADH/NAD\u207A \u9176\u5B66\u8BFB\u6570", category: "\u86CB\u767D\u4E0E\u7EC6\u80DE\u5B9E\u9A8C", principle: "340 nm \u7D2B\u5916\u5438\u6536\u53CA\u5176\u968F\u65F6\u95F4\u53D8\u5316", wavelength: 340, reference: "Sigma-Aldrich Enzymatic Assay of Malic Dehydrogenase", source_url: "https://www.sigmaaldrich.com/US/en/technical-documents/protocol/protein-biology/enzyme-activity-assays/_enzymatic-assay-of-malic-dehydrogenase", note: "\u666E\u901A\u7167\u7247\u4E0D\u8BB0\u5F55\u6240\u9700\u7D2B\u5916\u5438\u5149\u5EA6\u3002\u672C\u7248\u53EA\u6574\u7406\u5355\u65F6\u95F4\u70B9 OD\uFF1B\u4E0D\u8BA1\u7B97 \u0394A/min \u6216\u9176\u6D3B\u6027\u3002", photo_allowed: false, instrument_allowed: true, preferred_path: "instrument", direction: "unspecified", species: "\u4E0D\u9002\u7528", verified_on: "2026-10-19", validation: "\u65B9\u6CD5\u8D44\u6599\u5DF2\u6838\u5BF9\uFF1B\u672C\u8F6F\u4EF6\u5C1A\u672A\u5B8C\u6210\u771F\u5B9E\u8BD5\u5242\u76D2\u9002\u914D\u9A8C\u8BC1", concentration_enabled: false }, { id: "sdh", name: "\u7425\u73C0\u9178\u8131\u6C22\u9176\u7ADE\u4E89\u6291\u5236", category: "\u5B66\u751F\u6559\u5B66\u5B9E\u9A8C", principle: "\u4E9A\u7532\u57FA\u84DD\u4F5C\u4E3A\u53D7\u6C22\u4F53\u7684\u892A\u8272\u89C2\u5BDF", wavelength: null, reference: "\u300A\u5B9E\u9A8C\u79D1\u5B66\u4E0E\u6280\u672F\u300B\uFF1A\u7425\u73C0\u9178\u8131\u6C22\u9176\u7684\u7ADE\u4E89\u6027\u6291\u5236\u4F5C\u7528\u7EFC\u5408\u5B9E\u9A8C\u8BBE\u8BA1", source_url: "https://www.sy.uestc.edu.cn/cn/article/id/7d0fd46b-402a-446a-951c-35303455c598", note: "\u8BB0\u5F55\u5206\u7EC4\u4E0E\u540C\u4E00\u65F6\u523B\u989C\u8272\uFF1B\u7C97\u9176\u6DB2\u6D51\u6D4A\u3001\u6C27\u6C14\u548C\u53CD\u5E94\u65F6\u95F4\u5747\u53EF\u5F71\u54CD\u89C2\u5BDF\uFF0C\u4E0D\u7531\u5355\u5F20\u7167\u7247\u8BA1\u7B97\u9176\u6D3B\u6027\u3002", photo_allowed: true, instrument_allowed: false, preferred_path: "photo", direction: "increasing", species: "\u4E0D\u9002\u7528", verified_on: "2026-10-19", validation: "\u65B9\u6CD5\u8D44\u6599\u5DF2\u6838\u5BF9\uFF1B\u672C\u8F6F\u4EF6\u5C1A\u672A\u5B8C\u6210\u771F\u5B9E\u8BD5\u5242\u76D2\u9002\u914D\u9A8C\u8BC1", concentration_enabled: false }, { id: "biuret", name: "\u53CC\u7F29\u8132\u86CB\u767D\u8D28\u53CD\u5E94", category: "\u5B66\u751F\u6559\u5B66\u5B9E\u9A8C", principle: "\u80BD\u952E\u76F8\u5173\u7684\u7D2B\u8272\u53CD\u5E94\u89C2\u5BDF", wavelength: null, reference: "Harrisburg Area Community College BIOL 101 Lab\uFF1AMacromolecules", source_url: "https://bio.libretexts.org/Courses/Harrisburg_Area_Community_College/BIOL_101%253A_Lab_Manual-_Version_2/03%253A_Macromolecules", note: "\u6559\u5B66\u89C2\u5BDF\u6A21\u677F\uFF1B\u6BD4\u8F83\u65F6\u4FDD\u7559\u9634\u6027\u3001\u9633\u6027\u5BF9\u7167\uFF0C\u4E0D\u81EA\u52A8\u6362\u7B97\u86CB\u767D\u6D53\u5EA6\u3002", photo_allowed: true, instrument_allowed: false, preferred_path: "photo", direction: "increasing", species: "\u4E0D\u9002\u7528", verified_on: "2026-10-19", validation: "\u65B9\u6CD5\u8D44\u6599\u5DF2\u6838\u5BF9\uFF1B\u672C\u8F6F\u4EF6\u5C1A\u672A\u5B8C\u6210\u771F\u5B9E\u8BD5\u5242\u76D2\u9002\u914D\u9A8C\u8BC1", concentration_enabled: false }, { id: "benedict", name: "Benedict \u8FD8\u539F\u7CD6\u5B9E\u9A8C", category: "\u5B66\u751F\u6559\u5B66\u5B9E\u9A8C", principle: "\u52A0\u70ED\u540E\u989C\u8272\u4E0E\u6C89\u6DC0\u7684\u89C2\u5BDF", wavelength: null, reference: "Harrisburg Area Community College BIOL 101 Lab\uFF1AMacromolecules", source_url: "https://bio.libretexts.org/Courses/Harrisburg_Area_Community_College/BIOL_101%253A_Lab_Manual-_Version_2/03%253A_Macromolecules", note: "\u6C89\u6DC0\u4E0E\u4E0A\u6E05\u4E0D\u662F\u5747\u5300\u6EB6\u6DB2\uFF1B\u7167\u7247\u7EDF\u8BA1\u53EA\u4F5C\u89C2\u5BDF\u8BB0\u5F55\uFF0C\u4E0D\u81EA\u52A8\u7ED9\u51FA\u7CD6\u542B\u91CF\u6216\u7B49\u7EA7\u3002", photo_allowed: true, instrument_allowed: false, preferred_path: "photo", direction: "increasing", species: "\u4E0D\u9002\u7528", verified_on: "2026-10-19", validation: "\u65B9\u6CD5\u8D44\u6599\u5DF2\u6838\u5BF9\uFF1B\u672C\u8F6F\u4EF6\u5C1A\u672A\u5B8C\u6210\u771F\u5B9E\u8BD5\u5242\u76D2\u9002\u914D\u9A8C\u8BC1", concentration_enabled: false }, { id: "iodine", name: "\u6DC0\u7C89\u2014\u7898\u663E\u8272", category: "\u5B66\u751F\u6559\u5B66\u5B9E\u9A8C", principle: "\u6DC0\u7C89\u4E0E\u7898\u6DB2\u7684\u989C\u8272\u53D8\u5316\u89C2\u5BDF", wavelength: null, reference: "Harrisburg Area Community College BIOL 101 Lab\uFF1AMacromolecules", source_url: "https://bio.libretexts.org/Courses/Harrisburg_Area_Community_College/BIOL_101%253A_Lab_Manual-_Version_2/03%253A_Macromolecules", note: "\u540C\u56FE\u6BD4\u8F83\u663E\u8272\u533A\u57DF\uFF0C\u4E0D\u51ED\u7167\u7247\u8F93\u51FA\u6DC0\u7C89\u6D53\u5EA6\u3002", photo_allowed: true, instrument_allowed: false, preferred_path: "photo", direction: "increasing", species: "\u4E0D\u9002\u7528", verified_on: "2026-10-19", validation: "\u65B9\u6CD5\u8D44\u6599\u5DF2\u6838\u5BF9\uFF1B\u672C\u8F6F\u4EF6\u5C1A\u672A\u5B8C\u6210\u771F\u5B9E\u8BD5\u5242\u76D2\u9002\u914D\u9A8C\u8BC1", concentration_enabled: false }, { id: "amylase", name: "\u6DC0\u7C89\u9176\u6C34\u89E3\u6DC0\u7C89", category: "\u5B66\u751F\u6559\u5B66\u5B9E\u9A8C", principle: "\u4EE5\u7898\u663E\u8272\u89C2\u5BDF\u5269\u4F59\u6DC0\u7C89", wavelength: null, reference: "Westfield State University\uFF1AEnzyme assay (amylase)", source_url: "https://chem.libretexts.org/Courses/Westfield_State_University/Chem0103%3A_Chemistry_of_the_Life_Sciences_%28Theis%29/05%3A_Labs/5.02%3A_Kitchen_labs/5.2.06%3A_Enzyme_assay", note: "\u5FC5\u987B\u8BB0\u5F55\u5404\u6837\u672C\u53CD\u5E94\u65F6\u95F4\uFF1B\u5355\u5F20\u7EC8\u70B9\u7167\u7247\u4E0D\u81EA\u52A8\u89E3\u91CA\u4E3A\u6C34\u89E3\u901F\u7387\u3002", photo_allowed: true, instrument_allowed: false, preferred_path: "photo", direction: "increasing", species: "\u4E0D\u9002\u7528", verified_on: "2026-10-19", validation: "\u65B9\u6CD5\u8D44\u6599\u5DF2\u6838\u5BF9\uFF1B\u672C\u8F6F\u4EF6\u5C1A\u672A\u5B8C\u6210\u771F\u5B9E\u8BD5\u5242\u76D2\u9002\u914D\u9A8C\u8BC1", concentration_enabled: false }, { id: "lamp", name: "\u6BD4\u8272 LAMP\uFF08\u915A\u7EA2\u89C2\u5BDF\uFF09", category: "\u5B66\u751F\u6559\u5B66\u5B9E\u9A8C", principle: "pH \u6307\u793A\u5242\u53C2\u4E0E\u7684\u6BD4\u8272\u6269\u589E\u89C2\u5BDF", wavelength: null, reference: "NEB WarmStart Colorimetric LAMP \u539F\u7406\u8BF4\u660E", source_url: "https://www.neb.com/en-gb/faqs/what-is-the-difference-between-using-colorimetric-lamp-and-regular-lamp-reactions", note: "\u9178\u78B1\u5EA6\u672C\u8EAB\u4E5F\u4F1A\u5F71\u54CD\u989C\u8272\uFF1B\u672C\u7248\u53EA\u8BB0\u5F55\u989C\u8272\uFF0C\u4E0D\u80FD\u81EA\u52A8\u5224\u5B9A\u6838\u9178\u9633\u6027\u6216\u9634\u6027\u3002", photo_allowed: true, instrument_allowed: false, preferred_path: "photo", direction: "increasing", species: "\u4E0D\u9002\u7528", verified_on: "2026-10-19", validation: "\u65B9\u6CD5\u8D44\u6599\u5DF2\u6838\u5BF9\uFF1B\u672C\u8F6F\u4EF6\u5C1A\u672A\u5B8C\u6210\u771F\u5B9E\u8BD5\u5242\u76D2\u9002\u914D\u9A8C\u8BC1", concentration_enabled: false }];

  // work/mobile_lab/engine/src/roi-geometry.mjs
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

  // work/mobile_lab/engine/src/image-format.mjs
  var pngSignature = [137, 80, 78, 71, 13, 10, 26, 10];
  var tag = (bytes, offset, length) => String.fromCharCode(...bytes.subarray(offset, offset + length));
  function inspectImageFormat(bytes) {
    const view3 = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let hasIcc = false, declaredSrgb = false, animated = false;
    if (pngSignature.every((byte, index) => bytes[index] === byte)) {
      for (let offset = 8; offset + 12 <= bytes.length; ) {
        const size = view3.getUint32(offset);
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
        const size = view3.getUint16(offset);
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
      const end = Math.min(bytes.length, 8 + view3.getUint32(4, true));
      for (let offset = 12; offset + 8 <= end; ) {
        const type = tag(bytes, offset, 4), size = view3.getUint32(offset + 4, true);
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

  // work/mobile_lab/engine/src/photo.mjs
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
  var defaultPhotoParameters = Object.freeze({ inset: 0.1, min_pixels: 400, clip_warning: 0.05 });

  // work/mobile_lab/engine/src/photo-comparison.mjs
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
    const limit = (image) => Math.max(3, Math.min(10, Math.hypot(image.width, image.height) * 0.01));
    const valid = referenceError <= limit(referenceImage) && primaryError <= limit(primaryImage);
    return {
      valid,
      forward,
      reverse,
      primaryError,
      referenceError,
      reason: valid ? "\u914D\u51C6\u6821\u9A8C\u901A\u8FC7" : "\u7B2C 4 \u5BF9\u70B9\u7684\u6821\u9A8C\u8BEF\u5DEE\u504F\u5927\u3002\u8BF7\u91CD\u65B0\u6807\u8BB0\u5BF9\u5E94\u70B9\u3002"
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

  // work/mobile_lab/engine/src/photo-samples.mjs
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
      const name2 = text(sample.name.trim(), 80, "\u6837\u672C\u540D\u79F0", true);
      const notes = text(sample.notes.trim(), 500, "\u6837\u672C\u5907\u6CE8");
      for (const id of sample.roi_ids) {
        check(allowed.has(id) && !assigned.has(id), "\u9009\u533A\u5FC5\u987B\u5173\u8054\u5230\u4E00\u4E2A\u73B0\u5B58\u6837\u672C\u3002");
        assigned.add(id);
        if (sample.included) measured.add(id);
      }
      const group = sample.group == null ? "" : text(sample.group, 48, "\u6837\u672C\u5206\u7EC4").trim();
      return { id: sample.id, name: name2, notes, ...group ? { group } : {}, included: sample.included, roi_ids: [...sample.roi_ids] };
    });
    check(assigned.size === rois.length, "\u8BF7\u4E3A\u6BCF\u4E2A\u9009\u533A\u6307\u5B9A\u6240\u5C5E\u6837\u672C\u3002");
    check(measured.size > 0, "\u81F3\u5C11\u542F\u7528\u4E00\u4E2A\u5E26\u9009\u533A\u7684\u6837\u672C\u540E\u624D\u80FD\u5206\u6790\u3002");
    check(measured.has(controlId), "\u8BF7\u5728\u53C2\u4E0E\u6D4B\u91CF\u7684\u6837\u672C\u4E2D\u8BBE\u5B9A\u5BF9\u7167\u533A\u57DF\u3002");
    return { samples, measuredRois: rois.filter((roi) => measured.has(roi.id)) };
  }

  // work/mobile_lab/engine/src/instrument.mjs
  var instrumentNotice = "\u4EC5\u6574\u7406\u7528\u6237\u63D0\u4F9B\u7684\u4EEA\u5668\u8BFB\u6570\u4E0E\u91CD\u590D\u5B54\u7EDF\u8BA1\uFF1B\u672A\u8BA1\u7B97\u6D53\u5EA6\u3001\u7EC6\u80DE\u6D3B\u7387\u3001\u6291\u5236\u7387\u6216\u9176\u6D3B\u6027\u3002\u6807\u51C6\u54C1\u6D53\u5EA6\u4E3A\u7528\u6237\u8F93\u5165\uFF0C\u672A\u62DF\u5408\u6821\u51C6\u66F2\u7EBF\u3002";
  function parseCsv(raw, requiredColumns = ["sample_id", "role", "od"], delimiter = ",") {
    check(typeof raw === "string" && raw.trim() && new TextEncoder().encode(raw).length <= 2e6, "\u8BF7\u63D0\u4F9B 2 MB \u4EE5\u5185\u7684 CSV\u3002");
    const records = [];
    let row = [], field2 = "", quoted = false, closed = false;
    const source = raw.replace(/^\uFEFF/, "");
    for (let index = 0; index < source.length; index++) {
      const character = source[index];
      if (quoted) {
        if (character === '"' && source[index + 1] === '"') {
          field2 += '"';
          index++;
        } else if (character === '"') {
          quoted = false;
          closed = true;
        } else field2 += character;
      } else if (character === '"') {
        check(!field2 && !closed, "CSV \u5F15\u53F7\u4F4D\u7F6E\u9519\u8BEF\u3002");
        quoted = true;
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
    check(!quoted, "CSV \u5F15\u53F7\u672A\u95ED\u5408\u3002");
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
  function numeric(value, label, optional = false) {
    const raw = String(value ?? "").trim();
    if (optional && !raw) return null;
    check(raw && /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(raw), `${label} \u5FC5\u987B\u4E3A\u6709\u9650\u5341\u8FDB\u5236\u6570\u3002`);
    const result = Number(raw);
    check(Number.isFinite(result) && Math.abs(result) <= 1e6, `${label} \u8D85\u51FA\u8303\u56F4\u3002`);
    return result;
  }
  function analyzeInstrument(payload, assays2) {
    const assay = assays2.find((item) => item.id === payload.assay_id);
    check(assay?.instrument_allowed, "\u6B64\u65B9\u6CD5\u6CA1\u6709\u5B9A\u4E49\u4EEA\u5668\u8BFB\u6570\u6D41\u7A0B\u3002");
    const wavelength = numeric(payload.wavelength, "\u4E3B\u6CE2\u957F");
    const referenceWavelength = numeric(payload.reference_wavelength, "\u53C2\u8003\u6CE2\u957F", true);
    check(wavelength >= 200 && wavelength <= 1e3 && (referenceWavelength === null || referenceWavelength >= 200 && referenceWavelength <= 1e3), "\u6CE2\u957F\u5E94\u5728 200\u20131000 nm\u3002");
    check(typeof payload.subtract_blank === "boolean" && typeof payload.simulated === "boolean", "\u6263\u9664\u7A7A\u767D\u548C\u6A21\u62DF\u6807\u8BB0\u65E0\u6548\u3002");
    const wells = /* @__PURE__ */ new Set(), identities = /* @__PURE__ */ new Map();
    const source = parseCsv(payload.csv);
    const readings = source.map((item) => {
      const sampleId = text(item.sample_id, 80, "\u6837\u672C\u540D", true).trim();
      const role = item.role.trim().toLowerCase();
      check(["blank", "standard", "sample", "control"].includes(role), "role \u9700\u4E3A blank / standard / sample / control\u3002");
      const well = (item.well || "").trim().slice(0, 30);
      check(!well || !wells.has(well), "\u5B54\u4F4D\u91CD\u590D\uFF0C\u8BF7\u5206\u5F00\u4E0D\u540C\u677F\u6B21\u5BFC\u5165\u3002");
      if (well) wells.add(well);
      const concentration = numeric(item.standard_concentration, "\u6807\u51C6\u54C1\u6D53\u5EA6", true);
      check(role !== "standard" || concentration !== null && concentration >= 0, "\u6807\u51C6\u54C1\u9700\u586B\u5199\u975E\u8D1F\u5DF2\u77E5\u6D53\u5EA6\u3002");
      const identity = JSON.stringify([role, concentration]);
      check(!identities.has(sampleId) || identities.get(sampleId) === identity, "\u540C\u540D\u6837\u672C\u7684\u89D2\u8272\u6216\u6807\u51C6\u6D53\u5EA6\u4E0D\u4E00\u81F4\u3002");
      identities.set(sampleId, identity);
      const od = numeric(item.od, "OD");
      const reference = numeric(item.reference_od, "\u53C2\u8003 OD", true);
      return { sample_id: sampleId, role, well, od, reference_od: reference, standard_concentration: concentration, reference_corrected: od - (reference || 0) };
    });
    const references = readings.filter((row) => row.reference_od !== null).length;
    check(references === 0 || references === readings.length, "\u53C2\u8003 OD \u9700\u5168\u90E8\u586B\u5199\u6216\u5168\u90E8\u7559\u7A7A\u3002");
    check(!references || referenceWavelength !== null && referenceWavelength !== wavelength, "\u53C2\u8003 OD \u9700\u8981\u4E0D\u540C\u4E8E\u4E3B\u6CE2\u957F\u7684\u53C2\u8003\u6CE2\u957F\u3002");
    check(!payload.subtract_blank || assay.id !== "sod", "SOD WST \u6CD5\u9700\u8981\u591A\u7C7B\u4E13\u7528\u7A7A\u767D\uFF0C\u4E0D\u80FD\u7B80\u5316\u4E3A\u7EDF\u4E00\u7A7A\u767D\u6263\u9664\u3002");
    const blanks = readings.filter((row) => row.role === "blank");
    check(!payload.subtract_blank || blanks.length, "\u52FE\u9009\u6263\u9664\u7A7A\u767D\u4F46\u6CA1\u6709 blank \u8BFB\u6570\u3002");
    const blankMean = blanks.length ? blanks.reduce((total, row) => total + row.reference_corrected, 0) / blanks.length : null;
    const groups = /* @__PURE__ */ new Map();
    for (const row of readings) {
      row.corrected_od = row.reference_corrected - (payload.subtract_blank ? blankMean : 0);
      if (!groups.has(row.sample_id)) groups.set(row.sample_id, []);
      groups.get(row.sample_id).push(row);
    }
    const summaries = [...groups].map(([sampleId, group]) => {
      const mean = group.reduce((total, row) => total + row.corrected_od, 0) / group.length;
      const deviation2 = group.length > 1 ? Math.sqrt(group.reduce((total, row) => total + (row.corrected_od - mean) ** 2, 0) / (group.length - 1)) : null;
      const cv = deviation2 !== null && Math.abs(mean) > 1e-12 && group[0].role !== "blank" ? deviation2 / Math.abs(mean) * 100 : null;
      return { sample_id: sampleId, role: group[0].role, standard_concentration: group[0].standard_concentration, n: group.length, mean_od: mean, sd: deviation2, cv_percent: cv, warnings: [...group.length < 2 ? ["\u4EC5\u4E00\u4E2A\u5B54\uFF0C\u4E0D\u80FD\u4F30\u8BA1\u91CD\u590D\u5B54\u79BB\u6563\u7A0B\u5EA6"] : [], ...mean < 0 ? ["\u6821\u6B63\u540E\u5747\u503C\u4E3A\u8D1F\uFF0C\u8BF7\u6838\u67E5\u7A7A\u767D\u4E0E\u6570\u636E\u5904\u7406\u9636\u6BB5"] : [], ...cv !== null && cv > 10 ? ["CV >10% \u5DE5\u7A0B\u63D0\u793A\uFF0C\u662F\u5426\u5408\u683C\u9700\u6309\u672C\u5B9E\u9A8C\u6807\u51C6\u5224\u65AD"] : []] };
    });
    const warnings = [instrumentNotice];
    if (wavelength !== assay.wavelength) warnings.push(`\u8F93\u5165\u6CE2\u957F ${wavelength} nm \u4E0E\u53C2\u8003\u6A21\u677F ${assay.wavelength} nm \u4E0D\u540C\uFF0C\u8BF7\u6838\u5BF9\u5B9E\u9645\u8BF4\u660E\u4E66\u3002`);
    if (["sod", "nadh"].includes(assay.id)) warnings.push(assay.note);
    warnings.push(payload.subtract_blank ? "\u5DF2\u6267\u884C\u4E00\u6B21\u7EDF\u4E00\u7A7A\u767D\u6263\u9664\uFF0C\u8BF7\u786E\u8BA4\u6B64\u524D\u5C1A\u672A\u6263\u8FC7\u7A7A\u767D\u3002" : "\u672A\u6267\u884C\u7EDF\u4E00\u7A7A\u767D\u6263\u9664\uFF1B\u8BF7\u8BF4\u660E\u662F\u5426\u5DF2\u5728\u4EEA\u5668\u7AEF\u6821\u6B63\u3002");
    return { analysis_type: "instrument", assay, catalog_version: "2026.10.19", wavelength, reference_wavelength: referenceWavelength, subtract_blank: payload.subtract_blank, blank_mean: blankMean, rows: readings, groups: summaries, simulated: payload.simulated, warnings, disclaimer: instrumentNotice, concentration_estimation: null, algorithm: "instrument-js-1" };
  }
  function instrumentDemo(assay) {
    check(assay?.instrument_allowed, "\u8BF7\u9009\u62E9\u4EEA\u5668\u6A21\u677F\u3002");
    const lines = ["sample_id,role,well,od,reference_od,standard_concentration"];
    for (const [index, concentration] of [0, 25, 50, 100, 200].entries()) {
      const signal = 0.08 + (assay.direction === "decreasing" ? 1 / (1 + concentration / 50) : concentration / 180);
      for (let replicate = 0; replicate < 2; replicate++) lines.push(`${index ? "STD-" + index : "Blank"},${index ? "standard" : "blank"},A${index * 2 + replicate + 1},${(signal + replicate * 6e-3).toFixed(4)},,${index ? concentration : ""}`);
    }
    for (const [index, value] of [0.52, 0.53, 0.68].entries()) lines.push(`Sample-A,sample,B${index + 1},${value},,`);
    return { csv: lines.join("\n"), simulated: true, wavelength: assay.wavelength, filename: "SIMULATED-instrument.csv", note: "\u4EFB\u610F\u6784\u9020\u7684\u6A21\u62DF\u6570\u5B57\uFF0C\u4E0D\u662F\u5382\u5BB6\u6807\u51C6\u66F2\u7EBF\u3002" };
  }

  // work/mobile_lab/engine/src/qpcr.mjs
  var qpcrMethods = { dct: "\u5185\u53C2\u5F52\u4E00\u5316 \xB7 2^(-\u0394Ct)", ddct: "\u76F8\u5BF9\u8868\u8FBE\u500D\u6570 \xB7 2^(-\u0394\u0394Ct)", efficiency: "\u7B49\u6548\u7387\u6821\u6B63 \xB7 (1+\u6548\u7387)^(-\u0394\u0394Ct)", pfaffl: "Pfaffl \xB7 \u76EE\u6807/\u5185\u53C2\u4E0D\u540C\u6548\u7387", standard: "\u6807\u51C6\u66F2\u7EBF \xB7 \u5DF2\u77E5\u6807\u51C6\u54C1\u6A21\u677F\u91CF" };
  var qpcrAssay = { id: "qpcr", name: "qPCR / RT-qPCR \u8868\u8FBE\u91CF\u5206\u6790", category: "\u6838\u9178\u4E0E\u57FA\u56E0\u8868\u8FBE", principle: "Ct / \u0394Ct \u5F52\u4E00\u5316\u3001\u76F8\u5BF9\u8868\u8FBE\u53CA\u6807\u51C6\u66F2\u7EBF", wavelength: null, reference: "Livak & Schmittgen 2001\uFF1BPfaffl 2001\uFF1BThermo Fisher \u6807\u51C6\u66F2\u7EBF\u8BF4\u660E", source_url: "https://apps.thermofisher.com/apps/help/MAN0010504/GUID-3B1F905C-88BF-49E0-A1E3-B4C8A2F61AAC.html", note: "\u76F8\u5BF9\u500D\u6570\u4E0D\u662F\u7EDD\u5BF9\u62F7\u8D1D\u6570\u3002\u0394Ct \u5B9A\u4E49\u4E3A\u76EE\u6807 Ct\u2212\u5185\u53C2 Ct\uFF1B\u4E0D\u540C\u65B9\u6CD5\u9700\u8981\u4E0D\u540C\u8F93\u5165\u548C\u6548\u7387\u524D\u63D0\u3002", photo_allowed: false, instrument_allowed: true, preferred_path: "instrument", species: "\u6309\u5B9E\u9645\u6837\u672C\u586B\u5199", verified_on: "2026-10-20", validation: "\u5DF2\u6838\u5BF9\u516C\u5F0F\uFF1B\u672A\u7528\u771F\u5B9E\u5B9E\u9A8C\u9A8C\u8BC1\u68C0\u6D4B\u6027\u80FD", concentration_enabled: false };
  var qpcrNotice = "\u4EC5\u6839\u636E\u8F93\u5165\u8BA1\u7B97\u3002\u0394Ct=\u76EE\u6807\u57FA\u56E0 Ct\u2212\u5185\u53C2 Ct\uFF1B\u672A\u68C0\u67E5\u539F\u59CB\u6269\u589E/\u7194\u89E3\u66F2\u7EBF\u3001NTC\u3001\u68C0\u51FA\u9650\u3001RNA\u8D28\u91CF\u3001\u5185\u53C2\u7A33\u5B9A\u6027\u6216\u5B9E\u9A8C\u8BBE\u8BA1\u3002\u672A\u8BA1\u7B97 p \u503C\u6216\u7EDF\u8BA1\u663E\u8457\u6027\uFF0C\u6280\u672F\u5B54\u4E0D\u7B49\u4E8E\u72EC\u7ACB\u751F\u7269\u91CD\u590D\uFF1B\u975E\u4E34\u5E8A\u7528\u9014\u3002";
  var average = (values) => values.reduce((total, value) => total + value, 0) / values.length;
  var deviation = (values) => values.length < 2 ? null : Math.sqrt(values.reduce((total, value) => total + (value - average(values)) ** 2, 0) / (values.length - 1));
  function numeric2(value, label, minimum = -100, maximum = 100) {
    const raw = String(value ?? "").trim();
    check(raw && /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(raw), label + " \u9700\u4E3A\u6709\u9650\u6570\u503C\uFF1BUndetermined\u3001\u672A\u6269\u589E\u3001\u7A7A\u767D\u4E0D\u80FD\u5F53\u4F5C 0\u3002");
    const result = Number(raw);
    check(Number.isFinite(result) && result >= minimum && result <= maximum, label + " \u8D85\u51FA\u672C\u7248\u652F\u6301\u8303\u56F4\u3002");
    return result;
  }
  var ct = (value, label) => {
    const result = numeric2(value, label, 0, 100);
    check(result > 0, label + " \u5FC5\u987B\u5927\u4E8E 0\uFF0C\u4E0D\u80FD\u7528 0 \u4EE3\u66FF\u672A\u6269\u589E\u3002");
    return result;
  };
  var finitePositive = (value) => {
    check(Number.isFinite(value) && value > 0, "\u8BA1\u7B97\u8D85\u51FA\u6570\u503C\u8303\u56F4\uFF0C\u8BF7\u68C0\u67E5 Ct\u3001\u6269\u589E\u6548\u7387\u548C\u6807\u51C6\u66F2\u7EBF\u3002");
    return value;
  };
  var name = (value, label, defaultValue = "") => text(value ?? defaultValue, 80, label, true).trim();
  function csv(raw, columns) {
    return parseCsv(raw, columns, String(raw).split(/\r?\n/)[0].includes("	") ? "	" : ",");
  }
  function curveFit(raw, targetDefault) {
    const byTarget = /* @__PURE__ */ new Map();
    for (const row of csv(raw, ["quantity", "ct"])) {
      const target = name(row.target, "\u6807\u51C6\u54C1\u76EE\u6807\u57FA\u56E0", targetDefault), quantity2 = numeric2(row.quantity, "\u6807\u51C6\u54C1 quantity", Number.MIN_VALUE, 1e15), value = ct(row.ct, "\u6807\u51C6\u54C1 Ct");
      if (!byTarget.has(target)) byTarget.set(target, /* @__PURE__ */ new Map());
      const levels = byTarget.get(target);
      if (!levels.has(quantity2)) levels.set(quantity2, []);
      levels.get(quantity2).push(value);
    }
    return [...byTarget].map(([target, levels]) => {
      check(levels.size >= 3, `${target} \u81F3\u5C11\u9700\u8981 3 \u4E2A\u4E0D\u540C\u7684\u6B63\u6570\u6807\u51C6\u54C1\u6570\u91CF\uFF1B\u91CD\u590D\u540C\u4E00\u6D53\u5EA6\u4E0D\u7B97\u591A\u4E2A\u6D53\u5EA6\u3002`);
      const points = [...levels].map(([quantity2, values]) => ({ quantity: quantity2, log10_quantity: Math.log10(quantity2), ct: average(values), technical_n: values.length }));
      const meanLog = average(points.map((point) => point.log10_quantity)), meanCt = average(points.map((point) => point.ct));
      const variance = points.reduce((total, point) => total + (point.log10_quantity - meanLog) ** 2, 0);
      const slope = points.reduce((total, point) => total + (point.log10_quantity - meanLog) * (point.ct - meanCt), 0) / variance, intercept = meanCt - slope * meanLog;
      check(Number.isFinite(slope) && slope < -1e-8, "\u6807\u51C6\u66F2\u7EBF\u659C\u7387\u5FC5\u987B\u4E3A\u8D1F\u6570\u4E14\u4E0D\u80FD\u63A5\u8FD1 0\u3002");
      const totalSquares = points.reduce((total, point) => total + (point.ct - meanCt) ** 2, 0), residuals = points.reduce((total, point) => total + (point.ct - (slope * point.log10_quantity + intercept)) ** 2, 0);
      check(totalSquares > 0, "\u6807\u51C6\u54C1 Ct \u6CA1\u6709\u53EF\u62DF\u5408\u7684\u53D8\u5316\u3002");
      const efficiency = (10 ** (-1 / slope) - 1) * 100;
      check(Number.isFinite(efficiency) && efficiency > 0, "\u6807\u51C6\u66F2\u7EBF\u6548\u7387\u8D85\u51FA\u8BA1\u7B97\u8303\u56F4\u3002");
      return { target, slope, intercept, r_squared: Math.max(0, Math.min(1, 1 - residuals / totalSquares)), efficiency_percent: efficiency, min_quantity: Math.min(...points.map((point) => point.quantity)), max_quantity: Math.max(...points.map((point) => point.quantity)), points, fit: "\u5404\u6D53\u5EA6\u6280\u672F\u5B54\u5148\u5E73\u5747 Ct\uFF0C\u518D\u6309\u6D53\u5EA6\u7B49\u6743\u6700\u5C0F\u4E8C\u4E58\uFF1ACt=slope\xD7log10(quantity)+intercept" };
    });
  }
  function analyzeQpcr(payload) {
    return payload.input_type === "multi_ct" ? analyzeMultiQpcr(payload) : analyzeQpcrCore(payload);
  }
  function analyzeQpcrCore(payload, referenceFactors = null) {
    check(typeof payload.method === "string" && Object.hasOwn(qpcrMethods, payload.method), "\u8BF7\u9009\u62E9\u652F\u6301\u7684 qPCR \u8BA1\u7B97\u65B9\u6CD5\u3002");
    const method = payload.method, absolute = method === "standard", comparison = ["ddct", "efficiency", "pfaffl"].includes(method), inputType = payload.input_type;
    check(["dct", "ct"].includes(inputType), "\u8F93\u5165\u7C7B\u578B\u5E94\u4E3A \u0394Ct \u6216\u539F\u59CB Ct\u3002");
    check(!["pfaffl", "standard"].includes(method) || inputType === "ct", "Pfaffl \u548C\u6807\u51C6\u66F2\u7EBF\u6CD5\u9700\u8981\u539F\u59CB Ct\uFF0C\u4E0D\u80FD\u53EA\u7528 \u0394Ct\u3002");
    check(payload.assumptions_confirmed === true, "\u8BF7\u5148\u786E\u8BA4 \u0394Ct \u5B9A\u4E49\u3001\u6240\u9009\u65B9\u6CD5\u7684\u6548\u7387\u524D\u63D0\u53CA\u6570\u636E\u6765\u6E90\u3002");
    check(typeof payload.simulated === "boolean", "\u8BF7\u660E\u786E\u6570\u636E\u662F\u5426\u4E3A\u6A21\u62DF\u3002");
    const targetDefault = name(payload.target_gene, "\u76EE\u6807\u57FA\u56E0", "\u76EE\u6807\u57FA\u56E0"), referenceGene = absolute ? "" : text(payload.reference_gene ?? "", 80, "\u5185\u53C2\u57FA\u56E0").trim();
    check(!(!absolute && inputType === "ct" && !referenceGene), "\u4F7F\u7528\u539F\u59CB Ct \u5F52\u4E00\u5316\u65F6\u8BF7\u586B\u5199\u5185\u53C2\u57FA\u56E0\u3002");
    const replicateKind = payload.replicate_kind ?? "unknown";
    check(["biological", "technical", "unknown"].includes(replicateKind), "\u8BF7\u9009\u62E9\u91CD\u590D\u7C7B\u578B\u3002");
    const calibration = payload.calibration ?? "group";
    check(["group", "paired"].includes(calibration), "\u8BF7\u9009\u62E9\u7EC4\u5747\u503C\u6216\u914D\u5BF9\u6821\u51C6\u3002");
    const controlGroup = comparison ? name(payload.control_group, "\u5BF9\u7167\u7EC4\u540D\u79F0") : null;
    const targetEfficiency = ["efficiency", "pfaffl"].includes(method) ? numeric2(payload.target_efficiency, "\u76EE\u6807\u6269\u589E\u6548\u7387\uFF08\u767E\u5206\u6570\uFF09", Number.MIN_VALUE, 200) : 100;
    const referenceEfficiency = method === "pfaffl" ? numeric2(payload.reference_efficiency, "\u5185\u53C2\u6269\u589E\u6548\u7387\uFF08\u767E\u5206\u6570\uFF09", Number.MIN_VALUE, 200) : targetEfficiency;
    const source = csv(payload.csv, inputType === "dct" ? ["sample_id", "group", "delta_ct"] : absolute ? ["sample_id", "group", "ct_target"] : ["sample_id", "group", "ct_target", "ct_reference"]);
    check(source.length <= 512, "qPCR \u6BCF\u6B21\u6700\u591A 512 \u884C\u8F93\u5165\uFF0C\u8BF7\u5206\u6279\u5206\u6790\u3002");
    const samples = /* @__PURE__ */ new Map();
    for (const row of source) {
      const target = name(row.target, "\u76EE\u6807\u57FA\u56E0", targetDefault), sampleId = name(row.sample_id, "\u6837\u672C ID"), group = name(row.group, "\u7EC4\u540D"), pairId = text(row.pair_id ?? "", 80, "\u914D\u5BF9 ID").trim();
      const targetCt = inputType === "ct" ? ct(row.ct_target, "\u76EE\u6807 Ct") : null, referenceCt = inputType === "ct" && !absolute ? ct(row.ct_reference, "\u5185\u53C2 Ct") : null;
      const deltaCt = absolute ? null : inputType === "dct" ? numeric2(row.delta_ct, "\u0394Ct") : targetCt - referenceCt;
      const key = JSON.stringify([target, sampleId]);
      if (!samples.has(key)) samples.set(key, { target, sample_id: sampleId, group, pair_id: pairId, values: [], target_values: [], reference_values: [] });
      const sample = samples.get(key);
      check(sample.group === group && sample.pair_id === pairId, "\u540C\u4E00\u76EE\u6807\u57FA\u56E0\u7684\u540C\u4E00\u6837\u672C ID \u4E0D\u80FD\u8DE8\u7EC4\u6216\u4F7F\u7528\u4E0D\u540C\u914D\u5BF9 ID\uFF1B\u72EC\u7ACB\u6837\u672C\u8BF7\u4F7F\u7528\u4E0D\u540C ID\u3002");
      if (deltaCt !== null) sample.values.push(deltaCt);
      if (targetCt !== null) sample.target_values.push(targetCt);
      if (referenceCt !== null) sample.reference_values.push(referenceCt);
    }
    const rows2 = [...samples.values()].map((sample) => ({ target: sample.target, sample_id: sample.sample_id, group: sample.group, pair_id: sample.pair_id, technical_n: Math.max(sample.values.length, sample.target_values.length), ct_target: sample.target_values.length ? average(sample.target_values) : null, ct_reference: sample.reference_values.length ? average(sample.reference_values) : null, delta_ct: sample.values.length ? average(sample.values) : null, technical_delta_ct_sd: deviation(sample.values), normalized_expression: null, calibrator_delta_ct: null, delta_delta_ct: null, fold_change: null, log2_fold_change: null, quantity: null, extrapolated: false, warnings: [] }));
    check(!["efficiency", "pfaffl"].includes(method) || new Set(rows2.map((row) => row.target)).size === 1, "\u4E0D\u540C\u76EE\u6807\u57FA\u56E0\u7684\u6548\u7387\u4E0D\u80FD\u6DF7\u7528\uFF1B\u6548\u7387\u6821\u6B63\u6CD5\u672C\u7248\u8BF7\u9010\u4E2A\u76EE\u6807\u57FA\u56E0\u5206\u6790\u3002");
    const curves = absolute ? curveFit(payload.standards_csv, targetDefault) : [], calibrators = [];
    for (const row of rows2) {
      if (absolute) {
        const curve = curves.find((item) => item.target === row.target);
        check(curve, `${row.target} \u7F3A\u5C11\u672C\u57FA\u56E0\u7684\u6807\u51C6\u66F2\u7EBF\uFF0C\u4E0D\u80FD\u501F\u7528\u5176\u4ED6\u57FA\u56E0\u7684\u66F2\u7EBF\u3002`);
        row.quantity = finitePositive(10 ** ((row.ct_target - curve.intercept) / curve.slope));
        row.extrapolated = row.quantity < curve.min_quantity * (1 - 1e-10) || row.quantity > curve.max_quantity * (1 + 1e-10);
        if (row.extrapolated) row.warnings.push("\u8D85\u51FA\u6807\u51C6\u54C1\u8303\u56F4\uFF0C\u662F\u5916\u63A8\u503C\uFF1B\u5E94\u7A00\u91CA/\u91CD\u6D4B\u6216\u9A8C\u8BC1\u8303\u56F4\uFF0C\u4E0D\u80FD\u5F53\u4F5C\u5DF2\u9A8C\u8BC1\u5B9A\u91CF\u3002");
        continue;
      }
      if (method !== "pfaffl") row.normalized_expression = finitePositive((1 + targetEfficiency / 100) ** -row.delta_ct);
      if (!comparison) continue;
      if (calibration === "paired") check(row.pair_id, "\u914D\u5BF9\u6821\u51C6\u8981\u6C42\u6BCF\u4E2A\u6837\u672C\u6709 pair_id\uFF0C\u4E0D\u80FD\u6309\u884C\u53F7\u731C\u6D4B\u914D\u5BF9\u3002");
      const controls = rows2.filter((item) => item.target === row.target && item.group === controlGroup && (calibration !== "paired" || item.pair_id === row.pair_id));
      check(controls.length, `${row.target} / ${row.pair_id || "\u672C\u7EC4"} \u627E\u4E0D\u5230\u5BF9\u7167\u7EC4\u201C${controlGroup}\u201D\u3002`);
      if (calibration === "paired") check(controls.length === 1, "\u6BCF\u4E2A\u76EE\u6807\u57FA\u56E0\u3001\u6BCF\u4E2A\u914D\u5BF9 ID \u5E94\u53EA\u6709\u4E00\u4E2A\u5BF9\u7167\u6837\u672C ID\uFF1B\u6280\u672F\u5B54\u8BF7\u4F7F\u7528\u76F8\u540C\u6837\u672C ID\u3002");
      const calibrator = { target: row.target, pair_id: calibration === "paired" ? row.pair_id : "", sample_count: controls.length, delta_ct: average(controls.map((item) => item.delta_ct)), ct_target: inputType === "ct" ? average(controls.map((item) => item.ct_target)) : null, ct_reference: inputType === "ct" ? average(controls.map((item) => item.ct_reference)) : null };
      if (!calibrators.some((item) => item.target === calibrator.target && item.pair_id === calibrator.pair_id)) calibrators.push(calibrator);
      row.calibrator_delta_ct = calibrator.delta_ct;
      row.delta_delta_ct = row.delta_ct - calibrator.delta_ct;
      const referenceTerm = referenceFactors ? average(controls.map((item) => referenceFactors.get(item.sample_id))) - referenceFactors.get(row.sample_id) : (calibrator.ct_reference - row.ct_reference) * Math.log2(1 + referenceEfficiency / 100);
      row.log2_fold_change = method === "pfaffl" ? (calibrator.ct_target - row.ct_target) * Math.log2(1 + targetEfficiency / 100) - referenceTerm : -row.delta_delta_ct * Math.log2(1 + targetEfficiency / 100);
      row.fold_change = finitePositive(2 ** row.log2_fold_change);
    }
    const grouped = /* @__PURE__ */ new Map();
    for (const row of rows2) {
      const key = JSON.stringify([row.target, row.group]);
      if (!grouped.has(key)) grouped.set(key, []);
      grouped.get(key).push(row);
    }
    const groups = [...grouped.values()].map((values) => {
      const deltas = values.map((row) => row.delta_ct).filter((value) => value !== null), folds = values.map((row) => row.fold_change).filter((value) => value !== null), quantities = values.map((row) => row.quantity).filter((value) => value !== null), expressions = values.map((row) => row.normalized_expression).filter((value) => value !== null);
      return { target: values[0].target, group: values[0].group, n: values.length, biological_n: replicateKind === "biological" ? values.length : null, mean_delta_ct: deltas.length ? average(deltas) : null, sd_delta_ct: deviation(deltas), mean_normalized_expression: expressions.length ? average(expressions) : null, mean_fold_change: folds.length ? average(folds) : null, geometric_fold_change: folds.length ? finitePositive(2 ** average(values.map((row) => row.log2_fold_change))) : null, sd_fold_change: deviation(folds), mean_quantity: quantities.length ? average(quantities) : null, sd_quantity: deviation(quantities), warnings: [...values.length < 2 ? ["\u4EC5\u4E00\u4E2A\u6837\u672C ID\uFF0C\u4E0D\u80FD\u4F30\u8BA1\u7EC4\u5185\u6837\u672C SD\u3002"] : [], ...replicateKind !== "biological" ? ["\u672A\u786E\u8BA4\u72EC\u7ACB\u751F\u7269\u91CD\u590D\uFF0Cn \u4EC5\u8868\u793A\u8F93\u5165\u6837\u672C ID \u6570\u3002"] : []] };
    });
    const warnings = [qpcrNotice, "\u76F8\u540C target + sample_id \u7684\u884C\u5148\u5408\u5E76\u6280\u672F\u91CD\u590D\uFF1B\u7EC4\u5747\u503C\u5BF9\u6837\u672C ID \u7B49\u6743\uFF0C\u4E0D\u6309\u6280\u672F\u5B54\u6570\u52A0\u6743\u3002\u5747\u503C\u3001SD \u548C\u500D\u6570\u53EA\u4F5C\u63CF\u8FF0\u7EDF\u8BA1\uFF1B\u4E0D\u542B\u5BF9\u7167\u4F30\u8BA1\u4E0D\u786E\u5B9A\u6027\u7684\u7F6E\u4FE1\u533A\u95F4\u3002"];
    if (!absolute && !referenceGene) warnings.push("\u672A\u586B\u5199\u5185\u53C2\u540D\u79F0\uFF1B\u5DF2\u8F93\u5165\u7684 \u0394Ct \u4ECD\u987B\u7531\u4F60\u786E\u8BA4\u57FA\u4E8E\u7A33\u5B9A\u3001\u5408\u9002\u7684\u5185\u53C2\u3002");
    if (["dct", "ddct"].includes(method)) warnings.push("\u57FA\u6570 2 \u5047\u8BBE\u76EE\u6807\u548C\u5185\u53C2\u6269\u589E\u6548\u7387\u5747\u63A5\u8FD1 100% \u4E14\u76F8\u8FD1\uFF1B\u53EA\u6709 \u0394Ct \u4E0D\u80FD\u9A8C\u8BC1\u8FD9\u4E00\u524D\u63D0\u3002");
    if (method === "efficiency") warnings.push("\u76EE\u6807\u548C\u5185\u53C2\u5FC5\u987B\u5177\u6709\u76F8\u540C\u7684\u5DF2\u9A8C\u8BC1\u6269\u589E\u6548\u7387\uFF1B\u6548\u7387\u4E0D\u540C\u8BF7\u6539\u7528 Pfaffl \u5E76\u63D0\u4F9B\u539F\u59CB Ct\u3002");
    if (method === "dct") warnings.push("2^(-\u0394Ct) \u53EA\u662F\u5185\u53C2\u5F52\u4E00\u5316\u7684\u76F8\u5BF9\u91CF\uFF0C\u4E0D\u662F\u76F8\u5BF9\u5904\u7406/\u5BF9\u7167\u500D\u6570\uFF0C\u66F4\u4E0D\u662F\u7EDD\u5BF9\u62F7\u8D1D\u6570\u3002");
    if (method === "pfaffl") warnings.push("Pfaffl \u4F7F\u7528\u76EE\u6807\u4E0E\u5185\u53C2\u5404\u81EA\u7684 Ct \u5DEE\u548C\u6269\u589E\u6548\u7387\uFF1B\u4E0D\u628A\u5355\u72EC\u7684 \u0394Ct \u8F6C\u6210 2^(-\u0394Ct)\u3002");
    if (absolute) warnings.push("\u6807\u51C6\u66F2\u7EBF\u8F93\u51FA\u4E0E\u6807\u51C6\u54C1\u76F8\u540C\u5355\u4F4D\u7684\u6A21\u677F\u91CF\uFF0C\u672A\u6821\u6B63\u63D0\u53D6\u3001\u9006\u8F6C\u5F55\u3001\u4E0A\u6837\u7A00\u91CA\u6216\u6837\u672C\u8D28\u91CF\uFF1B\u4E0D\u80FD\u76F4\u63A5\u79F0\u4E3A\u6BCF\u7EC6\u80DE mRNA \u8868\u8FBE\u91CF\u3002");
    if (["efficiency", "pfaffl"].includes(method) && (targetEfficiency < 90 || targetEfficiency > 110 || referenceEfficiency < 90 || referenceEfficiency > 110)) warnings.push("\u8F93\u5165\u6548\u7387\u5728\u5E38\u89C1 90\u2013110% \u8303\u56F4\u5916\uFF0C\u8BF7\u6838\u67E5\u6807\u51C6\u66F2\u7EBF\uFF1B\u6B64\u63D0\u793A\u4E0D\u662F\u901A\u7528\u5408\u683C\u5224\u5B9A\u3002");
    for (const curve of curves) if (curve.r_squared < 0.99 || curve.efficiency_percent < 90 || curve.efficiency_percent > 110) warnings.push(`${curve.target} \u7684 R\xB2/\u6548\u7387\u9700\u8981\u4EBA\u5DE5\u6838\u67E5\uFF1B\u6570\u5B66\u62DF\u5408\u6210\u529F\u4E0D\u4EE3\u8868\u5B9A\u91CF\u6027\u80FD\u5408\u683C\u3002`);
    const unit = absolute ? text(payload.quantity_unit, 40, "\u6807\u51C6\u54C1\u6570\u91CF\u5355\u4F4D", true).trim() : null;
    return { analysis_type: "instrument", measurement: "qpcr", assay: qpcrAssay, method, method_name: qpcrMethods[method], input_type: inputType, calibration: comparison ? calibration : null, control_group: controlGroup, reference_gene: referenceGene, replicate_kind: replicateKind, target_efficiency: targetEfficiency, reference_efficiency: referenceEfficiency, quantity_unit: unit, rows: rows2, groups, calibrators, curves, warnings, simulated: payload.simulated, algorithm: "qpcr-js-1", significance: null, concentration_estimation: null, disclaimer: qpcrNotice, provenance: "\u670D\u52A1\u5668\u6839\u636E\u8F93\u5165 Ct/\u0394Ct \u91CD\u65B0\u8BA1\u7B97\uFF1B\u539F\u59CB\u66F2\u7EBF\u548C\u68C0\u6D4B\u6709\u6548\u6027\u672A\u7531\u8F6F\u4EF6\u9A8C\u8BC1\u3002", formula: method === "standard" ? "Ct=slope\xD7log10(quantity)+intercept\uFF1Bquantity=10^((Ct\u2212intercept)/slope)" : method === "pfaffl" ? "RQ=Et^(Ct\u76EE\u6807\u5BF9\u7167\u2212Ct\u76EE\u6807\u6837\u672C)/Er^(Ct\u5185\u53C2\u5BF9\u7167\u2212Ct\u5185\u53C2\u6837\u672C)\uFF0CE=1+\u6548\u7387\u767E\u5206\u6570/100" : method === "dct" ? "\u5F52\u4E00\u5316\u76F8\u5BF9\u91CF=2^(-\u0394Ct)" : "\u0394\u0394Ct=\u0394Ct\u6837\u672C\u2212\u0394Ct\u5BF9\u7167\uFF1BRQ=(1+\u6548\u7387\u767E\u5206\u6570/100)^(-\u0394\u0394Ct)\uFF1Blog2FC=log2(RQ)" };
  }
  function analyzeMultiQpcr(payload) {
    check(["dct", "ddct", "efficiency", "pfaffl"].includes(payload.method), "\u591A\u5185\u53C2\u539F\u59CB Ct \u652F\u6301\u76F8\u5BF9\u5F52\u4E00\u5316\uFF1B\u6807\u51C6\u66F2\u7EBF\u6CD5\u4E0D\u4F7F\u7528\u6B64\u6A21\u5F0F\u3002");
    const referenceSource = csv(text(payload.reference_genes_csv, 2e4, "\u591A\u5185\u53C2\u914D\u7F6E", true), ["gene", "efficiency_percent"]);
    check(referenceSource.length >= 2 && referenceSource.length <= 5, "\u8BF7\u9009\u62E9 2\u20135 \u4E2A\u5DF2\u9A8C\u8BC1\u7684\u5185\u53C2\u57FA\u56E0\u3002");
    const references = /* @__PURE__ */ new Map();
    for (const row of referenceSource) {
      const gene = name(row.gene, "\u5185\u53C2\u57FA\u56E0");
      check(!references.has(gene), "\u5185\u53C2\u57FA\u56E0\u4E0D\u80FD\u91CD\u590D\u3002");
      references.set(gene, { gene, efficiency_percent: numeric2(row.efficiency_percent, "\u5185\u53C2\u6548\u7387\uFF08\u767E\u5206\u6570\uFF09", 1e-6, 200) });
    }
    const commonEfficiency = payload.method === "efficiency" ? numeric2(payload.target_efficiency, "\u5171\u540C\u6269\u589E\u6548\u7387\uFF08\u767E\u5206\u6570\uFF09", 1e-6, 200) : 100;
    if (["dct", "ddct"].includes(payload.method)) check([...references.values()].every((item) => item.efficiency_percent === 100), "2^(-\u0394Ct) / 2^(-\u0394\u0394Ct) \u8981\u6C42\u6BCF\u4E2A\u5185\u53C2\u7684\u6A21\u578B\u6548\u7387\u4E3A 100%\uFF1B\u5B9E\u9645\u6548\u7387\u4E0D\u540C\u8BF7\u9009 Pfaffl\u3002");
    if (payload.method === "efficiency") check([...references.values()].every((item) => item.efficiency_percent === commonEfficiency), "\u7B49\u6548\u7387\u65B9\u6CD5\u8981\u6C42\u76EE\u6807\u4E0E\u6BCF\u4E2A\u5185\u53C2\u5177\u6709\u76F8\u540C\u6548\u7387\uFF1B\u4E0D\u540C\u6548\u7387\u8BF7\u9009 Pfaffl\u3002");
    const source = csv(text(payload.csv, 2e5, "\u591A\u5185\u53C2\u539F\u59CB Ct", true), ["sample_id", "group", "gene", "ct"]);
    check(source.length <= 512, "qPCR \u6BCF\u6B21\u6700\u591A 512 \u884C\u8F93\u5165\uFF0C\u8BF7\u5206\u6279\u5206\u6790\u3002");
    const samples = /* @__PURE__ */ new Map(), wells = /* @__PURE__ */ new Set(), geneRows = [];
    for (const row of source) {
      const sampleId = name(row.sample_id, "\u6837\u672C ID"), group = name(row.group, "\u7EC4\u540D"), gene = name(row.gene, "\u57FA\u56E0\u540D"), pairId = text(row.pair_id ?? "", 80, "\u914D\u5BF9 ID").trim(), value = ct(row.ct, "\u539F\u59CB Ct");
      const plateId = text(row.plate_id ?? "", 80, "\u677F\u6B21").trim(), rawWell = text(row.well ?? "", 30, "\u5B54\u4F4D").trim().toUpperCase();
      let well = rawWell;
      if (well) {
        const match = /^([A-P])0*([1-9]|1\d|2[0-4])$/.exec(well);
        check(match, "\u5B54\u4F4D\u9700\u4E3A A1\u2013P24 \u8303\u56F4\u5185\u7684\u5E38\u89C4\u5B54\u53F7\u3002");
        well = match[1] + Number(match[2]);
        const key = JSON.stringify([plateId, well]);
        check(!wells.has(key), "\u540C\u4E00\u677F\u6B21\u5B54\u4F4D\u91CD\u590D\uFF0C\u8BF7\u68C0\u67E5\u5BFC\u5165\u8868\u3002");
        wells.add(key);
      }
      if (!samples.has(sampleId)) samples.set(sampleId, { sample_id: sampleId, group, pair_id: pairId, genes: /* @__PURE__ */ new Map() });
      const sample = samples.get(sampleId);
      check(sample.group === group && sample.pair_id === pairId, "\u540C\u4E00\u6837\u672C ID \u8DE8\u57FA\u56E0\u7684\u7EC4\u540D\u4E0E\u914D\u5BF9 ID \u5FC5\u987B\u4E00\u81F4\u3002");
      if (!sample.genes.has(gene)) sample.genes.set(gene, []);
      sample.genes.get(gene).push(value);
      geneRows.push({ sample_id: sampleId, group, pair_id: pairId, gene, role: references.has(gene) ? "reference" : "target", ct: value, plate_id: plateId, well });
    }
    const targets = [...new Set(geneRows.filter((row) => row.role === "target").map((row) => row.gene))];
    check(targets.length > 0, "\u957F\u8868\u9700\u81F3\u5C11\u5305\u542B\u4E00\u4E2A\u975E\u5185\u53C2\u7684\u76EE\u6807\u57FA\u56E0\u3002");
    check(!["efficiency", "pfaffl"].includes(payload.method) || targets.length === 1, "\u6548\u7387\u6821\u6B63\u6A21\u5F0F\u8BF7\u9010\u4E2A\u76EE\u6807\u57FA\u56E0\u5206\u6790\uFF0C\u907F\u514D\u6DF7\u7528\u76EE\u6807\u6548\u7387\u3002");
    const referenceSummary = [], geneSummary = [], factors = /* @__PURE__ */ new Map(), normalizedRows = [];
    for (const sample of samples.values()) {
      for (const gene of [...references.keys(), ...targets]) check(sample.genes.has(gene), `${sample.sample_id} \u7F3A\u5C11 ${gene} \u7684\u6709\u6548\u539F\u59CB Ct\uFF0C\u4E0D\u80FD\u8DF3\u8FC7\u6216\u7528\u5176\u4ED6\u6837\u672C\u4EE3\u66FF\u3002`);
      for (const [gene, values] of sample.genes) {
        const summary3 = { sample_id: sample.sample_id, group: sample.group, pair_id: sample.pair_id, gene, role: references.has(gene) ? "reference" : "target", mean_ct: average(values), technical_n: values.length, ct_sd: deviation(values) };
        geneSummary.push(summary3);
        if (references.has(gene)) referenceSummary.push({ ...summary3, efficiency_percent: references.get(gene).efficiency_percent });
      }
      const referenceMeans = [...references.values()].map((reference) => ({ ct: average(sample.genes.get(reference.gene)), efficiency: reference.efficiency_percent }));
      const meanReferenceCt = average(referenceMeans.map((reference) => reference.ct));
      factors.set(sample.sample_id, average(referenceMeans.map((reference) => reference.ct * Math.log2(1 + reference.efficiency / 100))));
      for (const target of targets) normalizedRows.push([sample.sample_id, sample.group, target, sample.pair_id, average(sample.genes.get(target)), meanReferenceCt]);
    }
    const quoted = (value) => '"' + String(value).replaceAll('"', '""') + '"';
    const normalizedCsv = [["sample_id", "group", "target", "pair_id", "ct_target", "ct_reference"], ...normalizedRows].map((row) => row.map(quoted).join(",")).join("\n");
    const result = analyzeQpcrCore({ ...payload, csv: normalizedCsv, input_type: "ct", reference_gene: "\u591A\u5185\u53C2\u7EFC\u5408\u503C\uFF08\u89C1\u9010\u57FA\u56E0\u8868\uFF09", reference_efficiency: 100 }, payload.method === "pfaffl" ? factors : null);
    for (const row of result.rows) {
      row.technical_n = samples.get(row.sample_id).genes.get(row.target).length;
      row.technical_delta_ct_sd = null;
      row.reference_normalization_log2 = -factors.get(row.sample_id);
      if (payload.method === "pfaffl") for (const key of ["ct_reference", "delta_ct", "calibrator_delta_ct", "delta_delta_ct"]) row[key] = null;
    }
    if (payload.method === "pfaffl") {
      for (const group of result.groups) {
        group.mean_delta_ct = null;
        group.sd_delta_ct = null;
      }
      for (const calibrator of result.calibrators) {
        calibrator.delta_ct = null;
        calibrator.ct_reference = null;
      }
    }
    result.warnings.push("\u591A\u5185\u53C2\u6309\u6BCF\u4E2A\u6837\u672C\u3001\u6BCF\u4E2A\u57FA\u56E0\u5148\u5E73\u5747\u6280\u672F\u5B54 Ct\uFF0C\u518D\u5BF9\u5185\u53C2\u7684\u76F8\u5BF9\u91CF\u53D6\u7B49\u6743\u51E0\u4F55\u5747\u503C\uFF1B\u4E0D\u662F\u5BF9 Ct \u672C\u8EAB\u53D6\u51E0\u4F55\u5747\u503C\uFF0C\u4E5F\u4E0D\u6309\u5404\u5185\u53C2\u5B54\u6570\u52A0\u6743\u3002", "\u5185\u53C2\u914D\u7F6E\u7531\u7528\u6237\u6307\u5B9A\uFF0C\u672A\u8FD0\u884C geNorm / NormFinder \u6216\u81EA\u52A8\u9A8C\u8BC1\u5185\u53C2\u7A33\u5B9A\u6027\uFF1B\u9009\u62E9\u591A\u4E2A\u57FA\u56E0\u4E0D\u7B49\u4E8E\u5DF2\u7ECF\u6D88\u9664\u504F\u5DEE\u3002", "\u9010\u57FA\u56E0\u6280\u672F\u5B54\u53EF\u4E0D\u7B49\u6570\uFF0C\u672A\u6309\u5B54\u53F7\u914D\u5BF9\u6216\u63A8\u7B97 \u0394Ct \u6280\u672F SD\uFF1B\u6280\u672F\u5B54\u6C47\u603B\u8868\u4E0E\u539F\u59CB\u957F\u8868\u4FDD\u7559\u3002");
    if (payload.method === "pfaffl") result.warnings.push("\u591A\u5185\u53C2\u6548\u7387\u4E0D\u540C\uFF1A\u6309\u6BCF\u4E2A\u5185\u53C2\u6548\u7387\u5206\u522B\u8BA1\u7B97\u51E0\u4F55\u5F52\u4E00\u5316\uFF1B\u4E0D\u62A5\u544A\u5355\u4E00\u5185\u53C2\u6548\u7387\u3001\u5E73\u5747\u5185\u53C2 Ct \u6216\u4F20\u7EDF \u0394Ct/\u0394\u0394Ct\u3002");
    if ([...references.values()].some((reference) => reference.efficiency_percent < 90 || reference.efficiency_percent > 110)) result.warnings.push("\u81F3\u5C11\u4E00\u4E2A\u5185\u53C2\u6548\u7387\u5728\u5E38\u89C1 90\u2013110% \u5916\uFF1B\u8BF7\u6838\u67E5\u5B9E\u9645\u5B9E\u9A8C\u9A8C\u8BC1\uFF0C\u6B64\u8303\u56F4\u4E0D\u662F\u901A\u7528\u5408\u683C\u5224\u5B9A\u3002");
    if (new Set(geneRows.map((row) => row.plate_id).filter(Boolean)).size > 1) result.warnings.push("\u957F\u8868\u5305\u542B\u591A\u4E2A\u677F\u6B21\uFF1A\u677F\u6B21/\u5B54\u4F4D\u4EC5\u7528\u4E8E\u8FFD\u6EAF\uFF0C\u672A\u505A\u8DE8\u677F\u6821\u51C6\u3002\u8BF7\u786E\u8BA4\u8FD9\u4E9B Ct \u5DF2\u6309\u5B9E\u9645\u5B9E\u9A8C\u8BBE\u8BA1\u9A8C\u8BC1\u53EF\u6BD4\u8F83\uFF0C\u4E0D\u80FD\u7531\u6B64\u5BA3\u79F0\u6279\u6B21\u6548\u5E94\u5DF2\u6D88\u9664\u3002");
    return { ...result, input_type: "multi_ct", algorithm: "qpcr-multiref-js-1", method_name: result.method_name + " \xB7 \u591A\u5185\u53C2", reference_gene: [...references.keys()].join(" + "), reference_efficiency: null, reference_config: [...references.values()], reference_summary: referenceSummary, gene_summary: geneSummary, gene_rows: geneRows, raw_input_rows: source.length, normalization: "geometric_reference_quantities", formula: payload.method === "pfaffl" ? "RQ = Et^(Ct\u76EE\u6807\u5BF9\u7167\u2212Ct\u76EE\u6807\u6837\u672C) / GM_j(Er_j^(Ct\u5185\u53C2j\u5BF9\u7167\u2212Ct\u5185\u53C2j\u6837\u672C))\uFF1B\u6BCF\u4E2A\u57FA\u56E0\u5148\u5E73\u5747\u6280\u672F\u5B54 Ct\uFF0C\u5185\u53C2\u7B49\u6743\u51E0\u4F55\u5F52\u4E00\u5316\u3002" : payload.method === "dct" ? "\u5F52\u4E00\u5316\u76F8\u5BF9\u91CF = 2^(-(\u5E73\u5747Ct\u76EE\u6807\u2212\u5185\u53C2Ct\u7B97\u672F\u5747\u503C))\uFF1B\u7B49\u4EF7\u4E8E\u76EE\u6807\u76F8\u5BF9\u91CF / GM(\u5404\u5185\u53C2\u76F8\u5BF9\u91CF)\uFF0C\u4E0D\u662F\u7EDD\u5BF9\u8868\u8FBE\u91CF\u3002" : "\u0394Ct = \u5E73\u5747Ct\u76EE\u6807\u2212\u5185\u53C2Ct\u7B97\u672F\u5747\u503C\uFF1B\u0394\u0394Ct = \u0394Ct\u6837\u672C\u2212\u0394Ct\u5BF9\u7167\uFF1BRQ = E^(-\u0394\u0394Ct)\uFF0CE=1+\u5171\u540C\u6548\u7387\u767E\u5206\u6570/100\uFF1B\u7B49\u4EF7\u4E8E\u76F8\u5BF9\u91CF\u7684\u591A\u5185\u53C2\u51E0\u4F55\u5F52\u4E00\u5316\u3002", provenance: "\u670D\u52A1\u5668\u6839\u636E\u539F\u59CB\u957F\u8868\u53CA\u7528\u6237\u58F0\u660E\u7684\u9010\u5185\u53C2\u6548\u7387\u8BA1\u7B97\uFF1B\u672A\u81EA\u52A8\u9009\u62E9/\u9A8C\u8BC1\u7A33\u5B9A\u5185\u53C2\uFF0C\u672A\u4F20\u64AD\u6548\u7387\u8BEF\u5DEE\u6216\u6821\u6B63\u8DE8\u677F\u504F\u5DEE\u3002" };
  }
  function qpcrDemo(inputType) {
    if (inputType === "multi_ct") {
      const lines = ["sample_id,group,gene,ct,pair_id,plate_id,well"];
      let serial = 0;
      for (const [sample, group, pair, genes] of [["C1", "\u5BF9\u7167\u7EC4", "P1", { IL6: [25.9, 26.1], GAPDH: [20, 20, 20], ACTB: [22] }], ["C2", "\u5BF9\u7167\u7EC4", "P2", { IL6: [27], GAPDH: [21], ACTB: [23] }], ["T1", "\u5904\u7406\u7EC4", "P1", { IL6: [24, 24], GAPDH: [21], ACTB: [21] }], ["T2", "\u5904\u7406\u7EC4", "P2", { IL6: [25], GAPDH: [22], ACTB: [22] }]]) for (const [gene, values] of Object.entries(genes)) for (const value of values) {
        const well = String.fromCharCode(65 + Math.floor(serial / 12)) + (serial % 12 + 1);
        serial++;
        lines.push([sample, group, gene, value, pair, "SIMULATED-plate", well].join(","));
      }
      return { ...qpcrDemo(), input_type: "multi_ct", csv: lines.join("\n"), reference_genes_csv: "gene,efficiency_percent\nGAPDH,100\nACTB,100", filename: "SIMULATED-qpcr-multiref.csv" };
    }
    return { csv: "sample_id,group,target,delta_ct\nC1,\u5BF9\u7167\u7EC4,IL6,6\nC2,\u5BF9\u7167\u7EC4,IL6,6\nT1,\u5904\u7406\u7EC4,IL6,4\nT2,\u5904\u7406\u7EC4,IL6,4", assay_id: "qpcr", method: "ddct", input_type: "dct", target_gene: "IL6", reference_gene: "GAPDH", control_group: "\u5BF9\u7167\u7EC4", replicate_kind: "biological", calibration: "group", target_efficiency: 100, reference_efficiency: 100, assumptions_confirmed: true, simulated: true, filename: "SIMULATED-qpcr.csv" };
  }

  // work/mobile_lab/engine/src/elisa.mjs
  var elisaAssays = ["il6", "il10", "tnfa", "il1b", "ifng"];
  var elisaFormula = "y = A + (D \u2212 A) / (1 + (C / x)^B)^G\uFF1B4PL \u56FA\u5B9A G=1\uFF1BC \u4E3A\u5C3A\u5EA6\u53C2\u6570\uFF0C5PL \u65F6\u4E0D\u4E00\u5B9A\u4E3A\u534A\u6700\u5927\u6D53\u5EA6\u3002";
  var average2 = (values) => values.reduce((total, value) => total + value, 0) / values.length;
  function numeric3(value, label, minimum, maximum) {
    const raw = String(value ?? "").trim();
    check(/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(raw), label + "\u9700\u8981\u5341\u8FDB\u5236\u6570\u503C\u3002");
    const number = Number(raw);
    check(Number.isFinite(number) && number >= minimum && number <= maximum, label + "\u8D85\u51FA\u652F\u6301\u8303\u56F4\u3002");
    return number;
  }
  function fraction(logConcentration, parameters) {
    if (logConcentration === -Infinity) return 0;
    const exponent = Math.exp(parameters[1]) * (parameters[0] - logConcentration);
    const softplus = Math.max(0, exponent) + Math.log1p(Math.exp(-Math.abs(exponent)));
    return Math.exp(-Math.exp(parameters[2] ?? 0) * softplus);
  }
  function elisaResponse(concentration, curve) {
    const proportion = fraction(concentration === 0 ? -Infinity : Math.log(concentration), [Math.log(curve.C), Math.log(curve.B), Math.log(curve.G)]);
    return curve.A + (curve.D - curve.A) * proportion;
  }
  function simplex(initial, objective) {
    let vertices = [initial, ...initial.map((value, index) => initial.map((other, position) => other + (index === position ? 0.35 : 0)))].map((parameters) => ({ parameters, score: objective(parameters).score }));
    let converged = false;
    for (let iteration = 0; iteration < 260; iteration++) {
      vertices.sort((first2, second) => first2.score - second.score);
      const best = vertices[0], worst = vertices.at(-1), dimensions = initial.length;
      if (worst.score - best.score < 1e-13 && Math.max(...vertices.flatMap((vertex) => vertex.parameters.map((value, index) => Math.abs(value - best.parameters[index])))) < 1e-4) {
        converged = true;
        break;
      }
      const center = initial.map((value, index) => average2(vertices.slice(0, -1).map((vertex) => vertex.parameters[index])));
      const candidate = (factor) => {
        const parameters = center.map((value, index) => value + factor * (value - worst.parameters[index]));
        return { parameters, score: objective(parameters).score };
      };
      const reflected = candidate(1);
      if (reflected.score < best.score) {
        const expanded = candidate(2);
        vertices[dimensions] = expanded.score < reflected.score ? expanded : reflected;
      } else if (reflected.score < vertices[dimensions - 1].score) vertices[dimensions] = reflected;
      else {
        const contracted = candidate(reflected.score < worst.score ? 0.5 : -0.5);
        if (contracted.score < Math.min(worst.score, reflected.score)) vertices[dimensions] = contracted;
        else vertices = vertices.map((vertex, index) => {
          if (!index) return vertex;
          const parameters = vertex.parameters.map((value, position) => (value + best.parameters[position]) / 2);
          return { parameters, score: objective(parameters).score };
        });
      }
    }
    vertices.sort((first2, second) => first2.score - second.score);
    return { ...vertices[0], converged };
  }
  function fitCurve(points, model, direction) {
    const positives = points.filter((point) => point.concentration > 0), logs = positives.map((point) => Math.log(point.concentration)), minimum = Math.min(...logs), maximum = Math.max(...logs);
    const responses = points.map((point) => point.mean_od), offset = Math.min(...responses), scale = Math.max(...responses) - offset;
    check(scale > 1e-10, "\u6807\u51C6\u54C1\u54CD\u5E94\u65E0\u6709\u6548\u53D8\u5316\uFF0C\u4E0D\u80FD\u62DF\u5408\u66F2\u7EBF\u3002");
    const normalized = responses.map((value) => (value - offset) / scale), meanY = average2(normalized), coordinates = points.map((point) => point.concentration === 0 ? -Infinity : Math.log(point.concentration));
    const limits2 = [[minimum - 6.9, maximum + 6.9], [Math.log(0.1), Math.log(10)], [Math.log(0.2), Math.log(5)]];
    function objective(parameters2) {
      if (parameters2.some((value, index) => !Number.isFinite(value) || value < limits2[index][0] || value > limits2[index][1])) return { score: Infinity };
      const fractions = coordinates.map((value) => fraction(value, parameters2)), meanX = average2(fractions), variance = fractions.reduce((total, value) => total + (value - meanX) ** 2, 0);
      if (variance < 1e-15) return { score: Infinity };
      const span = fractions.reduce((total, value, index) => total + (value - meanX) * (normalized[index] - meanY), 0) / variance;
      if (direction === "increasing" ? span <= 0 : span >= 0) return { score: Infinity };
      const intercept = meanY - span * meanX, score = fractions.reduce((total, value, index) => total + (normalized[index] - intercept - span * value) ** 2, 0);
      return { score, A: offset + scale * intercept, D: offset + scale * (intercept + span) };
    }
    const seeds = [0.25, 0.5, 0.75].flatMap((position) => [0.8, 1.6].map((slope) => [minimum + (maximum - minimum) * position, Math.log(slope)]));
    let fitted = seeds.map((seed) => simplex(seed, objective)).filter((item) => item.converged && Number.isFinite(item.score)).sort((first2, second) => first2.score - second.score)[0];
    check(fitted, "4PL \u6570\u503C\u62DF\u5408\u672A\u6536\u655B\uFF0C\u8BF7\u68C0\u67E5\u6807\u51C6\u54C1\u6216\u8865\u5145\u6D53\u5EA6\u8303\u56F4\u3002");
    if (model === "5pl") {
      const seed = fitted.parameters;
      fitted = [0.4, 1, 2.5].map((shape) => simplex([...seed, Math.log(shape)], objective)).filter((item) => item.converged && Number.isFinite(item.score)).sort((first2, second) => first2.score - second.score)[0];
      check(fitted, "5PL \u6570\u503C\u62DF\u5408\u672A\u6536\u655B\uFF1B\u8BF7\u68C0\u67E5\u6570\u636E\uFF0C\u6216\u5728\u5B9E\u9A8C\u524D\u63D0\u5141\u8BB8\u65F6\u9009\u62E9 4PL\u3002");
    }
    check(!fitted.parameters.some((value, index) => Math.min(value - limits2[index][0], limits2[index][1] - value) < 2e-3), "\u62DF\u5408\u53C2\u6570\u8FBE\u5230\u5DE5\u7A0B\u7EA6\u675F\u8FB9\u754C\uFF0C\u5F53\u524D\u6570\u636E\u4E0D\u8DB3\u4EE5\u7A33\u5B9A\u4F30\u8BA1\u6B64\u6A21\u578B\u3002");
    const profile = objective(fitted.parameters), parameters = fitted.parameters;
    const residualSS = profile.score * scale ** 2, totalSS = responses.reduce((total, value) => total + (value - average2(responses)) ** 2, 0);
    return { model, A: profile.A, D: profile.D, C: Math.exp(parameters[0]), B: Math.exp(parameters[1]), G: model === "4pl" ? 1 : Math.exp(parameters[2]), r_squared: 1 - residualSS / totalSS, rmse: Math.sqrt(residualSS / points.length), residual_ss: residualSS, weighting: "unweighted_concentration_means", converged: true, min_concentration: points[0].concentration, max_concentration: points.at(-1).concentration, positive_min_concentration: positives[0].concentration, points };
  }
  function inverse(response, curve) {
    const proportion = (response - curve.A) / (curve.D - curve.A);
    if (proportion === 0 && curve.min_concentration === 0) return 0;
    if (!(proportion > 0 && proportion < 1)) return null;
    const value = Math.exp(Math.log(curve.C) - Math.log(Math.expm1(-Math.log(proportion) / curve.G)) / curve.B);
    return Number.isFinite(value) ? value : null;
  }
  function analyzeElisa(payload, assays2) {
    check(elisaAssays.includes(payload.assay_id), "ELISA \u66F2\u7EBF\u6A21\u5F0F\u4EC5\u652F\u6301\u7EC6\u80DE\u56E0\u5B50 ELISA\uFF0C\u4E0D\u53EF\u7528\u4E8E\u7EC6\u80DE\u6D3B\u6027\u6216\u9176\u6D3B\u6027\u6362\u7B97\u3002");
    check(["4pl", "5pl"].includes(payload.model), "\u8BF7\u9009\u62E9 4PL \u6216 5PL\u3002");
    check(["increasing", "decreasing"].includes(payload.curve_direction), "\u8BF7\u9009\u62E9\u66F2\u7EBF\u65B9\u5411\u3002");
    check(payload.assumptions_confirmed === true, "\u8BF7\u5148\u786E\u8BA4\u5B9E\u9645\u8BD5\u5242\u76D2\u7684\u66F2\u7EBF\u3001\u6570\u636E\u6821\u6B63\u4E0E\u7A00\u91CA\u524D\u63D0\u3002");
    const unit = text(payload.unit, 40, "\u6D53\u5EA6\u5355\u4F4D", true).trim(), raw = text(payload.csv, 2e5, "ELISA \u6570\u636E", true);
    const source = parseCsv(raw, ["sample_id", "role", "od", "standard_concentration", "dilution"], raw.split(/\r?\n/)[0].includes("	") ? "	" : ",");
    check(source.length <= 512, "ELISA \u6BCF\u6279\u6700\u591A 512 \u6761\u8BFB\u6570\u3002");
    const keys = Object.keys(source[0]), csv2 = [keys, ...source.map((row) => keys.map((key) => row[key]))].map((row) => row.map((value) => '"' + String(value).replaceAll('"', '""') + '"').join(",")).join("\n");
    const base = analyzeInstrument({ ...payload, csv: csv2 }, assays2), dilutions = /* @__PURE__ */ new Map();
    for (const row of source) {
      if (!["sample", "control"].includes(row.role.trim().toLowerCase())) continue;
      const id = row.sample_id.trim(), dilution = numeric3(row.dilution, "\u6837\u672C\u7A00\u91CA\u500D\u6570", 1, 1e9);
      check(!dilutions.has(id) || dilutions.get(id) === dilution, "\u540C\u4E00\u6837\u672C ID \u7684\u7A00\u91CA\u500D\u6570\u4E0D\u4E00\u81F4\uFF0C\u8BF7\u4F7F\u7528\u4E0D\u540C ID \u8BB0\u5F55\u4E0D\u540C\u7A00\u91CA\u3002");
      dilutions.set(id, dilution);
    }
    check(dilutions.size > 0, "\u8BF7\u81F3\u5C11\u63D0\u4F9B\u4E00\u4E2A\u672A\u77E5\u6837\u672C\u6216\u5BF9\u7167\uFF0C\u5E76\u660E\u786E\u7A00\u91CA\u500D\u6570\uFF08\u672A\u7A00\u91CA\u586B 1\uFF09\u3002");
    const levels = /* @__PURE__ */ new Map();
    for (const row of base.rows.filter((row2) => row2.role === "standard")) {
      const concentration = row.standard_concentration;
      if (!levels.has(concentration)) levels.set(concentration, []);
      levels.get(concentration).push(row.corrected_od);
    }
    const points = [...levels].sort((first2, second) => first2[0] - second[0]).map(([concentration, values]) => ({ concentration, mean_od: average2(values), n: values.length }));
    const required = payload.model === "4pl" ? 6 : 8;
    check(points.length >= required && points.length <= 32 && points.filter((point) => point.concentration > 0).length >= required - 1, `${payload.model.toUpperCase()} \u9700\u81F3\u5C11 ${required} \u4E2A\u4E0D\u540C\u6D53\u5EA6\uFF08\u6700\u591A 32 \u4E2A\uFF09\uFF0C\u5176\u4E2D\u81F3\u5C11 ${required - 1} \u4E2A\u4E3A\u6B63\u6D53\u5EA6\uFF1Bblank \u4E0D\u81EA\u52A8\u7B97\u4F5C\u96F6\u6807\u51C6\u3002`);
    const curve = fitCurve(points, payload.model, payload.curve_direction), sign = payload.curve_direction === "increasing" ? 1 : -1;
    const minimumResponse = elisaResponse(curve.min_concentration, curve), maximumResponse = elisaResponse(curve.max_concentration, curve);
    for (const point of points) {
      point.fitted_od = elisaResponse(point.concentration, curve);
      point.residual = point.mean_od - point.fitted_od;
      point.back_calculated_concentration = inverse(point.mean_od, curve);
      point.recovery_percent = point.concentration > 0 && point.back_calculated_concentration !== null ? point.back_calculated_concentration / point.concentration * 100 : null;
    }
    const groups = base.groups.map((group) => {
      const dilution = dilutions.get(group.sample_id) ?? null, result = { ...group, dilution, curve_concentration: null, concentration: null, range_status: "not_applicable" };
      if (dilution === null) return result;
      const tolerance = 1e-9 * Math.max(1, Math.abs(minimumResponse), Math.abs(maximumResponse));
      if (sign * (group.mean_od - minimumResponse) < -tolerance) result.range_status = "below_standard_range";
      else if (sign * (group.mean_od - maximumResponse) > tolerance) result.range_status = "above_standard_range";
      else {
        const concentration = inverse(group.mean_od, curve);
        if (concentration !== null && concentration >= 0 && concentration >= curve.min_concentration - 1e-6 && concentration <= curve.max_concentration * (1 + 1e-6)) {
          result.range_status = "within_standard_range";
          result.curve_concentration = Math.max(curve.min_concentration, Math.min(curve.max_concentration, concentration));
          result.concentration = result.curve_concentration * dilution;
        } else result.range_status = "not_invertible";
      }
      if (result.concentration === null) result.warnings.push("\u4E0D\u5728\u672C\u6279\u6B21\u6807\u51C6\u66F2\u7EBF\u53EF\u53CD\u7B97\u8303\u56F4\u5185\uFF1B\u672A\u5916\u63A8\u3001\u672A\u586B 0\uFF0C\u8BF7\u6309\u5B9E\u9645\u65B9\u6848\u8C03\u6574\u7A00\u91CA\u6216\u590D\u6D4B\u3002");
      return result;
    });
    const warnings = [...base.warnings.filter((warning) => warning !== base.disclaimer), "\u4EC5\u5BF9\u540C\u4E00\u6279\u6B21\u7684\u5404\u6807\u51C6\u6D53\u5EA6\u5E73\u5747 OD \u7B49\u6743\u62DF\u5408\uFF1B\u5148\u5E73\u5747\u6837\u672C\u6280\u672F\u5B54 OD\uFF0C\u518D\u53CD\u7B97\u5E76\u4E58\u7A00\u91CA\u500D\u6570\uFF0C\u4E0D\u63D0\u4F9B\u6D53\u5EA6 SD\u3001\u7F6E\u4FE1\u533A\u95F4\u6216\u751F\u7269\u5B66\u663E\u8457\u6027\u3002", "\u6807\u51C6\u6D53\u5EA6\u533A\u95F4\u4E0D\u662F\u7ECF\u9A8C\u8BC1\u7684 LLOQ / ULOQ\uFF1BR\xB2 \u9AD8\u4E0D\u4EE3\u8868\u8BD5\u5242\u76D2\u6709\u6548\u3002\u6CA1\u6709\u81EA\u52A8\u5254\u9664\u5F02\u5E38\u5B54\u3001\u62DF\u5408\u52A0\u6743\u3001\u56DE\u6536\u7387\u5408\u683C\u5224\u5B9A\u6216\u8DE8\u6279\u6B21\u6821\u51C6\u3002"];
    if (curve.r_squared < 0.98) warnings.push("R\xB2 < 0.98 \u5DE5\u7A0B\u63D0\u9192\uFF1A\u8BF7\u68C0\u67E5\u6B8B\u5DEE\u4E0E\u6807\u51C6\u54C1\uFF1B\u6B64\u9608\u503C\u4E0D\u662F\u68C0\u6D4B\u5408\u683C\u6807\u51C6\u3002");
    if (points.some((point, index) => index > 0 && sign * (point.mean_od - points[index - 1].mean_od) < 0)) warnings.push("\u6807\u51C6\u6D53\u5EA6\u4E0E\u54CD\u5E94\u5B58\u5728\u9006\u5E8F\uFF0C\u8BF7\u68C0\u67E5\u6807\u51C6\u54C1\u548C\u8BFB\u6570\uFF1B\u672A\u81EA\u52A8\u5220\u9664\u6570\u636E\u3002");
    return { ...base, measurement: "elisa", algorithm: "elisa-js-1", model: payload.model, curve_direction: payload.curve_direction, unit, formula: elisaFormula, curve, groups, warnings, concentration_estimation: "current_batch_standard_curve", disclaimer: "\u672C\u6279\u6B21\u6807\u51C6\u54C1\u6570\u5B66\u53CD\u7B97\uFF0C\u4E0D\u8BA4\u8BC1\u8BD5\u5242\u76D2\u6216\u5B9E\u9A8C\u6709\u6548\u6027\u3002\u975E\u4E34\u5E8A\u7528\u9014\u3002", provenance: "\u670D\u52A1\u5668\u72EC\u7ACB\u91CD\u65B0\u8BA1\u7B97\u6807\u51C6\u66F2\u7EBF\u3001\u6837\u672C\u5E73\u5747 OD \u53CD\u7B97\u53CA\u7528\u6237\u58F0\u660E\u7684\u7A00\u91CA\u6362\u7B97\uFF1B\u4E0D\u662F AI \u751F\u6210\u6570\u636E\u3002" };
  }
  function elisaDemo(assayId = "il6") {
    check(elisaAssays.includes(assayId), "\u8BF7\u9009\u62E9\u652F\u6301\u7684\u7EC6\u80DE\u56E0\u5B50 ELISA \u65B9\u6CD5\u3002");
    const rows2 = ["sample_id,role,well,od,reference_od,standard_concentration,dilution", "Blank,blank,A1,0.05,,,"];
    let serial = 1;
    for (const concentration of [0, 1, 5, 15, 50, 150, 500, 2e3]) for (let replicate = 0; replicate < 2; replicate++) {
      const well = String.fromCharCode(65 + Math.floor(serial / 12)) + (serial % 12 + 1);
      serial++;
      rows2.push(`STD-${concentration},standard,${well},${0.15 + 1.8 * concentration / (50 + concentration)},,${concentration},`);
    }
    rows2.push("Sample-A,sample,C1,0.75,,,4", "Sample-A,sample,C2,0.75,,,4", "Too-high,sample,C3,2.3,,,1");
    return { assay_id: assayId, quantification: "elisa", model: "4pl", curve_direction: "increasing", csv: rows2.join("\n"), unit: "pg/mL", wavelength: 450, reference_wavelength: null, subtract_blank: true, simulated: true, assumptions_confirmed: false, filename: "SIMULATED-ELISA.csv" };
  }

  // work/mobile_lab/engine/src/analyses.mjs
  var assays = [...assays_default, qpcrAssay];
  var calculate = (payload) => payload.assay_id === "qpcr" ? analyzeQpcr(payload) : payload.quantification === "elisa" ? analyzeElisa(payload, assays) : analyzeInstrument(payload, assays);
  function validatePhotoRow(row) {
    check(row && ["ok", "caution", "invalid"].includes(row.status) && Array.isArray(row.warnings) && row.warnings.length <= 10, "\u7167\u7247\u8D28\u91CF\u6807\u8BB0\u65E0\u6548\u3002");
    for (const key of ["rgb", "hsv", "lab"]) {
      check(row[key] === null || Array.isArray(row[key]) && row[key].length === 3 && row[key].every(Number.isFinite), "\u7167\u7247\u989C\u8272\u6570\u636E\u65E0\u6548\u3002");
    }
    check(row.delta_e === null || Number.isFinite(row.delta_e) && row.delta_e >= 0, "\u8272\u5DEE\u6570\u636E\u65E0\u6548\u3002");
  }
  function validatePhotoComparison(result) {
    const comparison = result.comparison;
    check(comparison?.method === "affine-4-anchor" && typeof comparison.primary_simulated === "boolean" && typeof comparison.reference_simulated === "boolean" && result.simulated === (comparison.primary_simulated || comparison.reference_simulated), "\u53CC\u56FE\u6765\u6E90\u6807\u8BC6\u65E0\u6548\u3002");
    const fit = fitPhotoRegistration(comparison.anchors, result.image, comparison.reference_image);
    check(fit.valid, fit.reason);
    const { reference_rois, reference_sample_rois, reference_rows, pairs } = comparison;
    const inset = result.parameters?.inset;
    check(Number.isFinite(inset) && inset >= 0 && inset <= 0.3, "\u53CC\u56FE\u5185\u7F29\u53C2\u6570\u65E0\u6548\u3002");
    check(
      [reference_rois, reference_sample_rois, reference_rows, pairs].every((items) => Array.isArray(items) && items.length === result.rois.length),
      "\u53CC\u56FE\u9009\u533A\u548C\u7ED3\u679C\u6570\u91CF\u4E0D\u5339\u914D\u3002"
    );
    const sameOutline = (expected, actual) => expected && actual && ["id", "shape", "x", "y", "w", "h"].every((key) => expected[key] === actual[key]) && JSON.stringify(expected.points) === JSON.stringify(actual.points);
    for (const [index, roi] of result.rois.entries()) {
      const mapped = projectPhotoRegion(roi, fit.forward, comparison.reference_image);
      const sampling = projectPhotoRegion(roi, fit.forward, comparison.reference_image, inset);
      const stored = reference_rois[index], referenceRow = reference_rows[index], primaryRow = result.results[index], pair = pairs[index];
      validatePhotoRow(referenceRow);
      check(sameOutline(mapped, stored) && sameOutline(sampling, reference_sample_rois[index]) && primaryRow.id === roi.id && referenceRow.id === roi.id && pair?.id === roi.id, "\u53CC\u56FE\u9009\u533A\u4E0E\u914D\u51C6\u6620\u5C04\u4E0D\u5339\u914D\u3002");
      const expected = primaryRow.lab && referenceRow.lab ? Number(deltaE(primaryRow.lab, referenceRow.lab).toFixed(4)) : null;
      check(pair.delta_e === expected && (expected === null || Number.isFinite(expected)), "\u53CC\u56FE\u8272\u5DEE\u4E0E\u63D0\u4F9B\u7684 Lab \u503C\u4E0D\u5339\u914D\u3002");
    }
    return { ...comparison, primary_error: fit.primaryError, reference_error: fit.referenceError };
  }
  async function analysisRecord(env, user, id) {
    const record = await first(env, "SELECT entry_id,data,sha256 FROM analyses WHERE id=? AND owner=?", id, user.id);
    check(record, "\u5206\u6790\u5FEB\u7167\u4E0D\u5B58\u5728\u6216\u65E0\u6743\u8BBF\u95EE\u3002", 404);
    check(await sha(record.data) === record.sha256, "\u5206\u6790\u5FEB\u7167\u6821\u9A8C\u5931\u8D25\u3002", 409);
    return { ...JSON.parse(record.data), entry_id: record.entry_id };
  }
  function snapshotThumbnail(encoded) {
    if (typeof encoded !== "string" || encoded.length > 12e3 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) return null;
    try {
      const bytes = unbase64(encoded), format = inspectImageFormat(bytes);
      if (format?.mime !== "image/png" || format.animated || format.hasIcc || bytes.length < 33) return null;
      const view3 = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const width = view3.getUint32(16), height = view3.getUint32(20);
      if (view3.getUint32(8) !== 13 || view3.getUint32(12) !== 1229472850 || !width || !height || width > 128 || height > 128) return null;
      return bytes;
    } catch {
      return null;
    }
  }
  async function analysisRoute(env, user, path, payload) {
    if (path === "/api/assays") return json({ assays, catalog_version: "2026.10.19" });
    if (path === "/api/records") {
      const records = await rows(env, `SELECT a.id,a.created_at,a.entry_id,a.data,e.doc AS entry_doc
      FROM analyses a LEFT JOIN entries e ON e.id=a.entry_id AND e.owner=a.owner
      WHERE a.owner=? ORDER BY a.created_at DESC,a.id DESC LIMIT 100`, user.id);
      return json(records.map(({ id: id2, created_at, entry_id, data, entry_doc }) => {
        try {
          const record2 = JSON.parse(data), { result: result2 } = record2;
          const colors = (result2.results || []).map((item) => item.rgb).filter((rgb) => Array.isArray(rgb) && rgb.length === 3 && rgb.every((value) => Number.isFinite(value) && value >= 0 && value <= 255)).slice(0, 8);
          const entry2 = entry_doc ? JSON.parse(entry_doc) : null;
          return {
            id: id2,
            created_at,
            entry_id,
            entry_title: entry2?.data?.title ?? null,
            name: record2.experiment.name,
            valid: true,
            simulated: result2.simulated,
            roi_count: result2.rows?.length || result2.results?.length || 0,
            analysis_type: record2.analysis_type,
            measurement: result2.measurement || null,
            comparison: Boolean(result2.comparison),
            source_name: result2.image?.filename ?? record2.instrument_input?.filename ?? null,
            thumbnail: Boolean(record2.thumbnail),
            colors
          };
        } catch {
          return { id: id2, created_at, entry_id, valid: false };
        }
      }));
    }
    if (path.startsWith("/api/analysis/thumbnail/")) {
      const record2 = await analysisRecord(env, user, path.split("/").at(-1));
      const bytes = snapshotThumbnail(record2.thumbnail);
      check(bytes, "\u6B64\u5FEB\u7167\u6CA1\u6709\u56FE\u7247\u7F29\u7565\u56FE\u3002", 404);
      return new Response(bytes, { headers: { "Content-Type": "image/png" } });
    }
    if (path.startsWith("/api/notebook/analysis/")) {
      const record2 = await analysisRecord(env, user, path.split("/").at(-1));
      return json({ analysis_type: record2.analysis_type, assay_name: record2.result.assay.name, simulated: record2.result.simulated, algorithm: record2.result.algorithm });
    }
    if (path === "/api/restore") return json(await analysisRecord(env, user, payload.id));
    if (path === "/api/instrument/demo") return json(payload.assay_id === "qpcr" ? qpcrDemo(payload.input_type) : payload.quantification === "elisa" ? elisaDemo(payload.assay_id) : instrumentDemo(assays.find((item) => item.id === payload.assay_id)));
    if (path === "/api/instrument/analyze") return json(calculate(payload));
    check(["/api/instrument/export", "/api/analysis/photo"].includes(path), "\u63A5\u53E3\u4E0D\u5B58\u5728\u3002", 404);
    const computedResult = path === "/api/instrument/export" && (payload.assay_id === "qpcr" || payload.quantification === "elisa") ? calculate(payload) : null;
    if (computedResult) check(new TextEncoder().encode(JSON.stringify({ result: computedResult, input: payload })).length < 44e4, "\u5B9A\u91CF\u8F93\u5165\u4E0E\u7ED3\u679C\u5FEB\u7167\u8FC7\u5927\uFF0C\u8BF7\u5206\u6279\u5206\u6790\u540E\u4FDD\u5B58\u3002");
    const saveId = path === "/api/analysis/photo" ? payload.save_id : void 0;
    if (saveId !== void 0) check(typeof saveId === "string" && /^[a-f0-9]{32}$/.test(saveId) && payload.entry_id, "\u5FEB\u7167\u4FDD\u5B58\u7F16\u53F7\u65E0\u6548\u3002");
    let entry = payload.entry_id ? await detail(env, user, payload.entry_id) : await create(env, user, { title: payload.experiment?.name || "\u4EEA\u5668\u5206\u6790", tags: payload.simulated ? ["\u6A21\u62DF\u6570\u636E"] : [] });
    const requestHash = saveId ? await sha(JSON.stringify(payload)) : null;
    const acknowledge = (id2, simulated) => json({ id: id2, entry_id: entry.id, path: "\u672C\u673A\u5B9E\u9A8C\u5E93 / " + entry.id, download_url: "/api/download/" + id2, simulated });
    if (saveId && await first(env, "SELECT id FROM analyses WHERE id=? AND owner=?", saveId, user.id)) {
      const saved = await analysisRecord(env, user, saveId);
      check(!entry.deleted && saved.entry_id === entry.id && saved.request_hash === requestHash, "\u5FEB\u7167\u4FDD\u5B58\u7F16\u53F7\u5DF2\u7528\u4E8E\u5176\u4ED6\u8BF7\u6C42\u3002", 409);
      return acknowledge(saved.id, saved.result.simulated);
    }
    const previous = payload.entry_id ? payload.entry_revision : entry.revision;
    editable(entry, previous);
    check(entry.analyses.length < 100, "\u6BCF\u6761\u5B9E\u9A8C\u6700\u591A 100 \u4E2A\u5206\u6790\u5FEB\u7167\u3002");
    const experiment = {};
    for (const [key, value] of Object.entries(payload.experiment || {})) experiment[text(key, 40, "\u5B9E\u9A8C\u5B57\u6BB5")] = text(value, 4e3, "\u5B9E\u9A8C\u4FE1\u606F");
    experiment.name ||= entry.data.title;
    let result, input, original = null, annotated = null, reference = null;
    if (path === "/api/instrument/export") {
      result = computedResult || calculate(payload);
      input = {};
      const fields = payload.assay_id === "qpcr" ? ["csv", "assay_id", "method", "input_type", "target_gene", "reference_gene", "control_group", "calibration", "replicate_kind", "target_efficiency", "reference_efficiency", "standards_csv", "quantity_unit", "assumptions_confirmed", "simulated", "filename"] : ["csv", "assay_id", "wavelength", "reference_wavelength", "unit", "subtract_blank", "simulated", "filename"];
      for (const key of fields) input[key] = payload[key] ?? null;
      if (result.measurement === "elisa") for (const key of ["quantification", "model", "curve_direction", "assumptions_confirmed"]) input[key] = payload[key];
      if (result.measurement === "qpcr") {
        if (result.input_type === "multi_ct") input.reference_genes_csv = payload.reference_genes_csv;
        for (const key of ["method", "input_type", "reference_gene", "control_group", "calibration", "replicate_kind", "target_efficiency", "reference_efficiency", "quantity_unit", "simulated"]) input[key] = result[key];
        if (result.method !== "standard") input.standards_csv = null;
      }
    } else {
      original = await fileRow(env, user, payload.original_attachment_id);
      check(original.entry_id === entry.id && /\.(jpe?g|png|webp)$/i.test(original.filename), "\u5206\u6790\u539F\u56FE\u5FC5\u987B\u662F\u672C\u6761\u5B9E\u9A8C\u7684\u56FE\u7247\u9644\u4EF6\u3002");
      const assay = assays.find((item) => item.id === payload.assay_id);
      check(assay?.photo_allowed, "\u6B64\u65B9\u6CD5\u9700\u8981\u4EEA\u5668\u8BFB\u6570\uFF0C\u7167\u7247\u4E0D\u80FD\u66FF\u4EE3\u5438\u5149\u5EA6\u3002");
      result = payload.result;
      check(result && result.algorithm === "browser-srgb-lab-de00-1" && typeof result.simulated === "boolean", "\u7167\u7247\u7ED3\u679C\u683C\u5F0F\u65E0\u6548\u3002");
      check(Array.isArray(result.results) && result.results.length > 0 && result.results.length <= 32 && Array.isArray(result.rois) && result.rois.length === result.results.length, "\u7167\u7247\u533A\u57DF\u7ED3\u679C\u65E0\u6548\u3002");
      check(result.image?.sha256 === original.sha256, "\u5206\u6790\u539F\u56FE\u4E0E\u9644\u4EF6\u6821\u9A8C\u503C\u4E0D\u4E00\u81F4\u3002");
      if (result.comparison || result.rois.some((roi) => roi?.shape !== void 0)) {
        const { width, height } = result.image;
        check(Number.isSafeInteger(width) && Number.isSafeInteger(height) && width > 0 && height > 0 && width * height <= 32e6 && result.rois.every((roi) => validRegion(roi, width, height)), "\u7167\u7247\u9009\u533A\u8F6E\u5ED3\u4E0E\u5750\u6807\u65E0\u6548\u3002");
      }
      for (const row of result.results) validatePhotoRow(row);
      if (result.comparison || payload.reference_attachment_id) {
        const comparison = validatePhotoComparison(result);
        reference = await fileRow(env, user, payload.reference_attachment_id);
        check(reference.entry_id === entry.id && /\.(jpe?g|png|webp)$/i.test(reference.filename) && comparison.reference_image.sha256 === reference.sha256, "\u53C2\u8003\u539F\u56FE\u5FC5\u987B\u5C5E\u4E8E\u5F53\u524D\u5B9E\u9A8C\uFF0C\u4E14\u901A\u8FC7\u54C8\u5E0C\u6821\u9A8C\u3002");
        result = { ...result, comparison };
      }
      if (payload.annotated_attachment_id) {
        annotated = await fileRow(env, user, payload.annotated_attachment_id);
        check(annotated.entry_id === entry.id, "\u6807\u6CE8\u56FE\u4E0D\u5C5E\u4E8E\u672C\u5B9E\u9A8C\u3002");
      }
      result = { ...result, assay, provenance: "Windows \u5BA2\u6237\u7AEF\u672C\u673A\u8BA1\u7B97\u5E76\u6821\u9A8C\u5FEB\u7167\u54C8\u5E0C\u3002\u6D4B\u91CF\u771F\u5B9E\u6027\u9700\u53E6\u884C\u6838\u5BF9\u3002" };
      input = { assay_id: assay.id, rois: result.rois, control_id: result.control_id, parameters: result.parameters, simulated: result.comparison?.primary_simulated ?? result.simulated };
      if (payload.sample_setup !== void 0) {
        const { samples, measuredRois } = photoSampleSelection(payload.sample_setup, payload.rois, result.control_id, result.image);
        check(
          measuredRois.length === result.rois.length && measuredRois.every((roi, index) => JSON.stringify(roi) === JSON.stringify(result.rois[index]) && result.results[index].id === roi.id),
          "\u5FEB\u7167\u4E2D\u7684\u6D4B\u91CF\u533A\u57DF\u4E0E\u6837\u672C\u8BBE\u7F6E\u4E0D\u4E00\u81F4\u3002"
        );
        input = { ...input, rois: payload.rois, sample_setup: samples };
      }
    }
    const id = saveId || uid();
    const record = { id, analysis_type: result.analysis_type, result, instrument_input: result.analysis_type === "instrument" ? input : void 0, photo_input: result.analysis_type === "photo" ? input : void 0, original_attachment_id: original?.id || null, annotated_attachment_id: annotated?.id || null, ...reference ? { reference_attachment_id: reference.id } : {}, experiment, mode: payload.mode === "research" ? "research" : "teaching", created_at: now() };
    if (requestHash) record.request_hash = requestHash;
    if (annotated && snapshotThumbnail(payload.thumbnail)) {
      record.thumbnail = payload.thumbnail;
      if (new TextEncoder().encode(JSON.stringify(record)).length > 45e4) delete record.thumbnail;
    }
    const serialized = JSON.stringify(record);
    check(new TextEncoder().encode(serialized).length <= 45e4, "\u5206\u6790\u5FEB\u7167\u8FC7\u5927\uFF0C\u8BF7\u5206\u6279\u6574\u7406\u4EEA\u5668\u6570\u636E\u3002");
    entry.analyses.push({ entry_id: entry.id, record_id: id, created_at: record.created_at });
    if (result.simulated && !entry.data.tags.includes("\u6A21\u62DF\u6570\u636E") && entry.data.tags.length < 12) entry.data.tags.push("\u6A21\u62DF\u6570\u636E");
    await save(env, user, entry, "\u4FDD\u5B58\u5206\u6790\u5FEB\u7167", previous, [query(env, "INSERT INTO analyses VALUES(?,?,?,?,?,?)", id, user.id, entry.id, serialized, await sha(serialized), record.created_at)]);
    return acknowledge(id, result.simulated);
  }

  // work/mobile_lab/engine/src/lab.mjs
  var maximumQuantity = 999999999999999;
  function identifier(value) {
    check(typeof value === "string" && /^[a-f0-9]{32}$/.test(value), "\u8D44\u6599\u4E0D\u5B58\u5728\u6216\u6CA1\u6709\u6743\u9650\u3002", 404);
    return value;
  }
  function quantity(value, unit) {
    check(typeof value === "string" && /^(?:0|[1-9]\d{0,8})(?:\.\d{1,6})?$/.test(value), "\u6570\u91CF\u987B\u4E3A 0\u2013999999999.999999 \u7684\u5341\u8FDB\u5236\u6587\u672C\uFF0C\u6700\u591A 6 \u4F4D\u5C0F\u6570\uFF0C\u4E0D\u63A5\u53D7\u8D1F\u6570\u6216\u79D1\u5B66\u8BA1\u6570\u3002");
    const [whole, fraction2 = ""] = value.split("."), result = Number(whole) * 1e6 + Number(fraction2.padEnd(6, "0"));
    check(result <= maximumQuantity && !(["\u652F", "\u4EFD", "\u74F6", "\u76D2", "\u5305", "\u4E2A"].includes(unit) && result % 1e6), "\u8BA1\u6570\u5355\u4F4D\u5FC5\u987B\u4E3A\u6574\u6570\uFF0C\u6570\u91CF\u4E0D\u80FD\u8D85\u51FA\u4E0A\u9650\u3002");
    return result;
  }
  function amount(value) {
    const absolute = Math.abs(value), fraction2 = String(absolute % 1e6).padStart(6, "0").replace(/0+$/, "");
    return (value < 0 ? "-" : "") + Math.floor(absolute / 1e6) + (fraction2 ? "." + fraction2 : "");
  }
  function code(value) {
    const result = text(value, 60, "\u7F16\u53F7", true).trim().normalize("NFC").toUpperCase();
    check(result.length <= 60 && /^[\p{L}\p{N}_.-]+$/u.test(result), "\u7F16\u53F7\u4EC5\u652F\u6301\u6587\u5B57\u3001\u6570\u5B57\u3001\u4E0B\u5212\u7EBF\u3001\u70B9\u548C\u77ED\u6A2A\u7EBF\uFF0C\u89C4\u8303\u5316\u540E\u6700\u591A 60 \u5B57\u3002");
    return result;
  }
  async function scope(env, user, teamId, write = false) {
    if (teamId === void 0 || teamId === null) return { key: "user:" + user.id, role: "owner", team: null };
    check(false, "\u672C\u673A\u5DE5\u4F5C\u533A\u4EC5\u652F\u6301\u4E2A\u4EBA\u53F0\u8D26\u3002", 400);
  }
  async function storedScope(env, user, key, write = false) {
    if (key === "user:" + user.id) return scope(env, user, null, write);
    check(/^team:[a-f0-9]{32}$/.test(key), "\u8D44\u6599\u4E0D\u5B58\u5728\u6216\u6CA1\u6709\u6743\u9650\u3002", 404);
    return scope(env, user, key.slice(5), write);
  }
  function scopeGuard(env, user, access) {
    check(!access.team, "\u4EC5\u652F\u6301\u672C\u673A\u8D44\u6599");
    return [query(env, "INSERT INTO mutation_guard SELECT CASE WHEN EXISTS(SELECT 1 FROM users WHERE id=? AND disabled=0) THEN 1 ELSE 0 END", user.id), query(env, "DELETE FROM mutation_guard")];
  }
  function current(record, revision) {
    check(Number.isSafeInteger(revision) && record.revision === revision, "\u53F0\u8D26\u5DF2\u88AB\u66F4\u65B0\uFF0C\u8BF7\u4FDD\u7559\u8F93\u5165\u540E\u5237\u65B0\u91CD\u8BD5\u3002", 409);
  }
  function date(value, label) {
    const result = text(value ?? "", 10, label);
    check(!result || /^\d{4}-\d{2}-\d{2}$/.test(result) && !Number.isNaN(Date.parse(result)) && new Date(result).toISOString().slice(0, 10) === result, label + "\u65E0\u6548\u3002");
    return result;
  }
  var businessDay = () => new Date(Date.now() + 8 * 36e5).toISOString().slice(0, 10);

  // work/mobile_lab/engine/src/samples.mjs
  var units = ["\xB5L", "mL", "mg", "g", "\u652F", "\u4EFD"];
  var kinds = ["\u7EC4\u7EC7", "\u7EC6\u80DE", "\u8840\u6E05/\u8840\u6D46", "\u6838\u9178", "\u86CB\u767D", "\u83CC\u682A", "\u5176\u4ED6"];
  var guard = (env) => [query(env, "INSERT INTO mutation_guard VALUES(changes())"), query(env, "DELETE FROM mutation_guard")];
  function metadata(input) {
    check(kinds.includes(input.kind), "\u6837\u672C\u7C7B\u522B\u65E0\u6548\u3002");
    const collected = text(input.collected_on ?? "", 10, "\u91C7\u96C6\u65E5\u671F");
    check(!collected || /^\d{4}-\d{2}-\d{2}$/.test(collected) && !Number.isNaN(Date.parse(collected)) && new Date(collected).toISOString().slice(0, 10) === collected, "\u91C7\u96C6\u65E5\u671F\u65E0\u6548\u3002");
    return { name: text(input.name, 120, "\u6837\u672C\u540D\u79F0", true).trim(), kind: input.kind, origin: text(input.origin ?? "", 200, "\u6765\u6E90"), batch: text(input.batch ?? "", 100, "\u6279\u6B21"), collected_on: collected, notes: text(input.notes ?? "", 4e3, "\u6837\u672C\u5907\u6CE8") };
  }
  async function sampleRow(env, user, id, write = false) {
    const sample = await first(env, "SELECT * FROM lab_samples WHERE id=?", identifier(id));
    check(sample, "\u6837\u672C\u4E0D\u5B58\u5728\u6216\u6CA1\u6709\u6743\u9650\u3002", 404);
    return { sample, access: await storedScope(env, user, sample.scope, write) };
  }
  async function placement(env, access, boxId, slot) {
    if (boxId === void 0 || boxId === null || boxId === "") {
      check(slot === void 0 || slot === null || slot === "", "\u672A\u9009\u51BB\u5B58\u76D2\u65F6\u4E0D\u80FD\u586B\u5199\u5B54\u4F4D\u3002");
      return { box_id: null, slot: null };
    }
    const box = await first(env, "SELECT * FROM sample_boxes WHERE id=? AND scope=?", identifier(boxId), access.key);
    check(box, "\u51BB\u5B58\u76D2\u4E0D\u5B58\u5728\u6216\u4E0D\u5C5E\u4E8E\u5F53\u524D\u7A7A\u95F4\u3002", 404);
    check(typeof slot === "string" && /^[A-P](?:[1-9]|1\d|2[0-4])$/.test(slot) && slot.charCodeAt(0) - 65 < box.rows && Number(slot.slice(1)) <= box.columns, "\u5B54\u4F4D\u8D85\u51FA\u76D2\u5C3A\u5BF8\uFF0C\u4F7F\u7528 A1\u3001B2 \u7B49\u5750\u6807\u3002");
    return { box_id: box.id, slot };
  }
  function summary(sample) {
    return { id: sample.id, code: sample.code, name: sample.name ?? JSON.parse(sample.metadata).name, kind: sample.kind ?? JSON.parse(sample.metadata).kind, unit: sample.unit, quantity: amount(sample.quantity), parent_id: sample.parent_id, box_id: sample.box_id, slot: sample.slot, revision: sample.revision, status: sample.status };
  }
  function eventStatement(env, user, sample, kind, delta, reason, relatedId = null, previous = null) {
    const data = { ...summary(sample), metadata: JSON.parse(sample.metadata), related_id: relatedId, previous: previous ? summary(previous) : null };
    return query(env, "INSERT INTO sample_events VALUES(?,?,?,?,?,?,?,?,?,?,?)", uid(), sample.id, user.id, user.display_name || user.username, sample.revision, kind, delta, sample.quantity, JSON.stringify(data), reason, now());
  }
  function insertStatement(env, sample) {
    return query(env, "INSERT INTO lab_samples VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)", sample.id, sample.scope, sample.creator, sample.code, sample.unit, sample.quantity, sample.metadata, sample.parent_id, sample.box_id, sample.slot, sample.revision, sample.status, sample.created_at, sample.updated_at);
  }
  function updateStatements2(env, sample, previous) {
    return [query(env, "UPDATE lab_samples SET quantity=?,metadata=?,box_id=?,slot=?,revision=?,status=?,updated_at=? WHERE id=? AND scope=? AND revision=?", sample.quantity, sample.metadata, sample.box_id, sample.slot, sample.revision, sample.status, sample.updated_at, sample.id, sample.scope, previous.revision), ...guard(env)];
  }
  async function view(env, user, id) {
    const { sample, access } = await sampleRow(env, user, id), parent = sample.parent_id ? await first(env, "SELECT id,code FROM lab_samples WHERE id=? AND scope=?", sample.parent_id, access.key) : null;
    const events = await rows(env, "SELECT id,owner,actor_name,revision,kind,delta,balance,data,reason,created_at FROM sample_events WHERE sample_id=? ORDER BY revision", id);
    return {
      ...summary(sample),
      ...JSON.parse(sample.metadata),
      team_id: access.team?.id ?? null,
      workspace: access.team?.name ?? "\u6211\u7684\u79C1\u6709\u6837\u672C",
      role: access.role,
      parent,
      created_at: sample.created_at,
      updated_at: sample.updated_at,
      box: sample.box_id ? await first(env, "SELECT * FROM sample_boxes WHERE id=? AND scope=?", sample.box_id, access.key) : null,
      children: (await rows(env, "SELECT * FROM lab_samples WHERE parent_id=? AND scope=? ORDER BY created_at", id, access.key)).map(summary),
      events: events.map((event) => ({ ...event, delta: amount(event.delta), balance: amount(event.balance), data: JSON.parse(event.data) })),
      linked_notes: (await rows(env, `SELECT entries.id, entries.doc
      FROM sample_links JOIN entries ON entries.id=entry_id WHERE sample_id=? AND sample_links.owner=? AND entries.owner=? AND active=1 ORDER BY sample_links.created_at`, id, user.id, user.id)).map((row) => {
        const value = JSON.parse(row.doc);
        return { id: row.id, title: value.data.title, deleted: value.deleted };
      })
    };
  }
  async function samplesRoute(env, user, path, payload) {
    const input = payload ?? {};
    if (path === "/api/samples") return json({ units, kinds, workspaces: [{ team_id: null, name: "\u6211\u7684\u79C1\u6709\u6837\u672C", role: "owner" }, ...await rows(env, `SELECT teams.id AS team_id,teams.name,team_members.role FROM teams JOIN team_members ON team_id=teams.id
    JOIN users founder ON founder.id=teams.owner WHERE user_id=? AND founder.disabled=0 ORDER BY teams.created_at DESC`, user.id)] });
    if (path === "/api/samples/list") {
      const access = await scope(env, user, input.team_id), search = text(input.q ?? "", 200, "\u641C\u7D22\u8BCD").trim(), status = input.status ?? "active";
      check(["active", "archived", "all"].includes(status), "\u7B5B\u9009\u72B6\u6001\u65E0\u6548\u3002");
      const samples = await rows(env, `SELECT id,code,unit,quantity,parent_id,box_id,slot,revision,status,metadata FROM lab_samples
      WHERE scope=? AND (?='all' OR status=?) AND instr(lower(code||metadata),lower(?))>0 ORDER BY updated_at DESC`, access.key, status, status, search);
      return json({ role: access.role, workspace: access.team?.name ?? "\u6211\u7684\u79C1\u6709\u6837\u672C", samples: samples.map(summary), boxes: await rows(env, "SELECT * FROM sample_boxes WHERE scope=? ORDER BY created_at DESC", access.key) });
    }
    if (path === "/api/samples/box") {
      const box = await first(env, "SELECT * FROM sample_boxes WHERE id=?", identifier(input.id));
      check(box, "\u51BB\u5B58\u76D2\u4E0D\u5B58\u5728\u6216\u6CA1\u6709\u6743\u9650\u3002", 404);
      await storedScope(env, user, box.scope);
      return json({ box, occupants: (await rows(env, "SELECT * FROM lab_samples WHERE box_id=? ORDER BY slot", box.id)).map(summary) });
    }
    if (path === "/api/samples/box-create") {
      const access = await scope(env, user, input.team_id, true);
      check(!access.team || input.consent === true, "\u8BF7\u786E\u8BA4\u5411\u6574\u4E2A\u56E2\u961F\u767B\u8BB0\u51BB\u5B58\u4F4D\u7F6E\u3002");
      check(Number.isSafeInteger(input.rows) && input.rows >= 1 && input.rows <= 16 && Number.isSafeInteger(input.columns) && input.columns >= 1 && input.columns <= 24, "\u76D2\u5C3A\u5BF8\u987B\u4E3A 1\u201316 \u884C\u30011\u201324 \u5217\u3002");
      const freezer = text(input.freezer, 100, "\u51B0\u7BB1/\u5E93\u4F4D", true).trim().normalize("NFC"), rack = text(input.rack, 60, "\u67B6/\u5C42", true).trim().normalize("NFC"), name2 = text(input.name, 100, "\u76D2\u540D\u79F0", true).trim().normalize("NFC"), id = uid();
      await env.DB.batch([...scopeGuard(env, user, access), query(env, "INSERT INTO sample_boxes VALUES(?,?,?,?,?,?,?,?,?,?,?)", id, access.key, user.id, freezer, rack, name2, text(input.storage_condition ?? "", 60, "\u58F0\u660E\u4FDD\u5B58\u6761\u4EF6"), input.rows, input.columns, JSON.stringify([freezer, rack, name2].map((value) => value.toUpperCase())), now())]);
      return json({ id });
    }
    if (path === "/api/samples/create") {
      const access = await scope(env, user, input.team_id, true);
      check(!access.team || input.consent === true, "\u8BF7\u786E\u8BA4\u5411\u6574\u4E2A\u56E2\u961F\u767B\u8BB0\u6837\u672C\uFF1B\u79C1\u4EBA\u5B9E\u9A8C\u4E0D\u4F1A\u968F\u4E4B\u516C\u5F00\u3002");
      check(units.includes(input.unit), "\u6837\u672C\u5355\u4F4D\u65E0\u6548\u3002");
      const placed = await placement(env, access, input.box_id, input.slot), created = now(), sample = { id: uid(), scope: access.key, creator: user.id, code: code(input.code), unit: input.unit, quantity: quantity(input.quantity, input.unit), metadata: JSON.stringify(metadata(input)), parent_id: null, ...placed, revision: 1, status: "active", created_at: created, updated_at: created };
      await env.DB.batch([...scopeGuard(env, user, access), insertStatement(env, sample), eventStatement(env, user, sample, "create", sample.quantity, "\u9996\u6B21\u767B\u8BB0\uFF1B\u6570\u91CF\u4E3A\u7528\u6237\u7533\u62A5\u503C\u3002")]);
      return json(await view(env, user, sample.id));
    }
    if (path === "/api/samples/detail" || path === "/api/samples/archive") {
      const result = await view(env, user, input.id);
      return json(path.endsWith("/archive") ? { schema: "colorlens-sample-1", exported_at: now(), notice: "\u5355\u6837\u672C\u73B0\u72B6\u4E0E\u6D41\u6C34\uFF0C\u5305\u542B\u5F53\u524D\u7528\u6237\u81EA\u5DF1\u7684\u5B9E\u9A8C\u5173\u8054\uFF1B\u4E0D\u662F\u5168\u7A7A\u95F4\u5907\u4EFD\uFF0C\u4E0D\u5305\u542B\u539F\u5B9E\u9A8C\u6216\u9644\u4EF6\u3002", sample: result } : result);
    }
    if (path === "/api/samples/for-note") {
      await detail(env, user, input.entry_id);
      const samples = await rows(env, `SELECT lab_samples.* FROM sample_links JOIN lab_samples ON lab_samples.id=sample_id WHERE sample_links.owner=? AND entry_id=? AND active=1 AND
      (scope=? OR EXISTS(SELECT 1 FROM team_members JOIN teams ON teams.id=team_id JOIN users founder ON founder.id=teams.owner
      WHERE 'team:'||teams.id=lab_samples.scope AND user_id=? AND founder.disabled=0)) ORDER BY lab_samples.updated_at DESC`, user.id, input.entry_id, "user:" + user.id, user.id);
      return json({ samples: samples.map(summary) });
    }
    if (path === "/api/samples/link") {
      const { sample, access } = await sampleRow(env, user, input.id), entry = await detail(env, user, input.entry_id);
      check(typeof input.active === "boolean", "\u8BF7\u9009\u62E9\u5EFA\u7ACB\u6216\u89E3\u9664\u81EA\u5DF1\u7684\u5173\u8054\u3002");
      check(!input.active || !entry.deleted, "\u56DE\u6536\u7AD9\u8BB0\u5F55\u4E0D\u80FD\u5EFA\u7ACB\u65B0\u5173\u8054\u3002", 409);
      check(input.active || await first(env, "SELECT 1 FROM sample_links WHERE sample_id=? AND owner=? AND entry_id=?", sample.id, user.id, entry.id), "\u81EA\u5DF1\u7684\u5173\u8054\u4E0D\u5B58\u5728\u3002", 404);
      await env.DB.batch([...scopeGuard(env, user, access), ...input.active ? [query(env, "INSERT INTO mutation_guard SELECT CASE WHEN EXISTS(SELECT 1 FROM entries WHERE id=? AND owner=? AND revision=?) THEN 1 ELSE 0 END", entry.id, user.id, entry.revision), query(env, "DELETE FROM mutation_guard")] : [], query(env, "INSERT OR REPLACE INTO sample_links VALUES(?,?,?,?,?)", sample.id, user.id, entry.id, Number(input.active), now())]);
      return json(await view(env, user, sample.id));
    }
    if (path === "/api/samples/action" || path === "/api/samples/aliquot") {
      const { sample: previous, access } = await sampleRow(env, user, input.id, true);
      current(previous, input.revision);
      const reason = text(input.reason, 2e3, "\u64CD\u4F5C\u539F\u56E0", true).trim(), sample = { ...previous, revision: previous.revision + 1, updated_at: now() };
      if (path === "/api/samples/aliquot") {
        check(previous.status === "active", "\u5F52\u6863\u6837\u672C\u4E0D\u80FD\u5206\u88C5\u3002", 409);
        const transferred = quantity(input.quantity, previous.unit);
        check(transferred > 0 && transferred <= previous.quantity, "\u5206\u88C5\u6570\u91CF\u987B\u5927\u4E8E\u96F6\uFF0C\u4E14\u4E0D\u80FD\u8D85\u8FC7\u4F59\u91CF\u3002");
        const placed = await placement(env, access, input.box_id, input.slot), child = { ...previous, id: uid(), creator: user.id, code: code(input.code), quantity: transferred, metadata: JSON.stringify({ ...JSON.parse(previous.metadata), name: text(input.name, 120, "\u5206\u88C5\u6837\u672C\u540D\u79F0", true).trim() }), parent_id: previous.id, ...placed, revision: 1, created_at: now(), updated_at: now() };
        sample.quantity -= transferred;
        await env.DB.batch([...scopeGuard(env, user, access), ...updateStatements2(env, sample, previous), eventStatement(env, user, sample, "aliquot", -transferred, reason, child.id, previous), insertStatement(env, child), eventStatement(env, user, child, "create", transferred, reason, previous.id)]);
        return json(await view(env, user, child.id));
      }
      const action = input.action;
      check(["edit", "consume", "add", "correct", "move", "retire", "restore"].includes(action), "\u6837\u672C\u64CD\u4F5C\u65E0\u6548\u3002");
      check(previous.status === "active" || action === "restore", "\u6837\u672C\u5DF2\u5F52\u6863\uFF0C\u8BF7\u5148\u6062\u590D\u3002", 409);
      if (action === "restore") {
        check(previous.status === "archived", "\u53EA\u6709\u5F52\u6863\u6837\u672C\u53EF\u4EE5\u6062\u590D\u3002", 409);
        sample.status = "active";
      } else if (action === "edit") sample.metadata = JSON.stringify(metadata(input));
      else if (action === "move") {
        Object.assign(sample, await placement(env, access, input.box_id, input.slot));
        check(sample.box_id !== previous.box_id || sample.slot !== previous.slot, "\u4F4D\u7F6E\u6CA1\u6709\u6539\u53D8\u3002");
      } else if (action === "retire") {
        check(previous.quantity === 0, "\u8BF7\u5148\u6309\u771F\u5B9E\u60C5\u51B5\u8BB0\u5F55\u9886\u7528\u6216\u76D8\u70B9\uFF0C\u5C06\u4F59\u91CF\u5F52\u96F6\u540E\u518D\u5F52\u6863\u3002");
        sample.status = "archived";
        sample.box_id = null;
        sample.slot = null;
      } else {
        const value = quantity(input.quantity, previous.unit);
        check(action === "correct" || value > 0, "\u5165/\u51FA\u5E93\u6570\u91CF\u987B\u5927\u4E8E\u96F6\u3002");
        sample.quantity = action === "correct" ? value : previous.quantity + (action === "consume" ? -value : value);
        check(sample.quantity >= 0 && sample.quantity <= maximumQuantity, "\u9886\u7528\u8D85\u51FA\u4F59\u91CF\uFF0C\u6216\u5165\u5E93\u540E\u8D85\u8FC7\u6570\u91CF\u4E0A\u9650\u3002");
        check(sample.quantity !== previous.quantity, "\u6570\u91CF\u6CA1\u6709\u6539\u53D8\u3002");
      }
      await env.DB.batch([...scopeGuard(env, user, access), ...updateStatements2(env, sample, previous), eventStatement(env, user, sample, action, sample.quantity - previous.quantity, reason, null, previous)]);
      return json(await view(env, user, sample.id));
    }
    check(false, "\u63A5\u53E3\u4E0D\u5B58\u5728\u3002", 404);
  }

  // work/mobile_lab/engine/src/inventory.mjs
  var units2 = ["\xB5L", "mL", "L", "mg", "g", "kg", "\u652F", "\u4EFD", "\u74F6", "\u76D2", "\u5305", "\u4E2A"];
  var guard2 = (env) => [query(env, "INSERT INTO mutation_guard VALUES(changes())"), query(env, "DELETE FROM mutation_guard")];
  var workspaceName = (access) => access.team?.name ?? "\u6211\u7684\u79C1\u6709\u5E93\u5B58";
  function money(value) {
    check(typeof value === "string" && /^(?:0|[1-9]\d{0,8})(?:\.\d{1,2})?$/.test(value), "\u9884\u8BA1\u603B\u989D\u987B\u4E3A\u4EBA\u6C11\u5E01\u5341\u8FDB\u5236\u6587\u672C\uFF0C\u6700\u591A\u4E24\u4F4D\u5C0F\u6570\uFF0C\u4E0D\u80FD\u4E3A\u8D1F\u3002");
    const [whole, fraction2 = ""] = value.split(".");
    return Number(whole) * 100 + Number(fraction2.padEnd(2, "0"));
  }
  var moneyText = (value) => Math.floor(value / 100) + "." + String(value % 100).padStart(2, "0");
  var identityText = (value, maximum, label, required = false) => text(value ?? "", maximum, label, required).trim().normalize("NFC");
  function metadata2(input, identity = null) {
    return { name: identityText(input.name, 120, "\u8BD5\u5242\u540D\u79F0", true), manufacturer: identity?.manufacturer ?? identityText(input.manufacturer, 200, "\u5382\u5BB6"), catalogue: identity?.catalogue ?? identityText(input.catalogue, 100, "\u8D27\u53F7"), lot: identity?.lot ?? identityText(input.lot, 100, "\u6279\u6B21", true), expires_on: date(input.expires_on, "\u6709\u6548\u671F"), opened_on: date(input.opened_on, "\u5F00\u5C01\u65E5\u671F"), storage: text(input.storage ?? "", 200, "\u5B58\u653E\u4F4D\u7F6E/\u6761\u4EF6"), notes: text(input.notes ?? "", 4e3, "\u5907\u6CE8") };
  }
  function alerts(lot, day = businessDay()) {
    const expires = JSON.parse(lot.metadata).expires_on, soon = new Date(Date.parse(day + "T00:00:00Z") + 30 * 864e5).toISOString().slice(0, 10);
    return { low_stock: lot.quantity <= lot.minimum, expiry: !expires ? "unknown" : expires < day ? "expired" : expires === day ? "today" : expires <= soon ? "soon" : "valid", business_date: day };
  }
  function lotSummary(lot, day) {
    const data = JSON.parse(lot.metadata);
    return { id: lot.id, code: lot.code, name: data.name, manufacturer: data.manufacturer, catalogue: data.catalogue, lot: data.lot, expires_on: data.expires_on, unit: lot.unit, quantity: amount(lot.quantity), minimum: amount(lot.minimum), revision: lot.revision, status: lot.status, alerts: alerts(lot, day) };
  }
  function requestSummary(record) {
    return { id: record.id, team_id: record.team_id, creator: record.creator, ...JSON.parse(record.doc), unit: record.unit, quantity: amount(record.quantity), received: amount(record.received), remaining: amount(record.quantity - record.received), estimated_total: moneyText(record.estimated_cents), currency: "CNY", status: record.status, revision: record.revision, created_at: record.created_at, updated_at: record.updated_at };
  }
  async function lotRow(env, user, id, write = false) {
    const lot = await first(env, "SELECT * FROM inventory_lots WHERE id=?", identifier(id));
    check(lot, "\u5E93\u5B58\u4E0D\u5B58\u5728\u6216\u6CA1\u6709\u6743\u9650\u3002", 404);
    return { lot, access: await storedScope(env, user, lot.scope, write) };
  }
  async function purchaseRow(env, user, id, write = false) {
    const record = await first(env, "SELECT * FROM purchase_requests WHERE id=?", identifier(id));
    check(record, "\u91C7\u8D2D\u7533\u8BF7\u4E0D\u5B58\u5728\u6216\u6CA1\u6709\u6743\u9650\u3002", 404);
    return { record, access: await scope(env, user, record.team_id, write) };
  }
  function insertLot(env, lot) {
    return query(env, "INSERT INTO inventory_lots VALUES(?,?,?,?,?,?,?,?,?,?,?,?)", lot.id, lot.scope, lot.creator, lot.code, lot.unit, lot.quantity, lot.minimum, lot.metadata, lot.revision, lot.status, lot.created_at, lot.updated_at);
  }
  function updateLot(env, lot, previous) {
    return [query(env, "UPDATE inventory_lots SET quantity=?,minimum=?,metadata=?,revision=?,status=?,updated_at=? WHERE id=? AND scope=? AND revision=?", lot.quantity, lot.minimum, lot.metadata, lot.revision, lot.status, lot.updated_at, lot.id, lot.scope, previous.revision), ...guard2(env)];
  }
  function updatePurchase(env, record, previous) {
    return [query(env, "UPDATE purchase_requests SET received=?,status=?,revision=?,updated_at=? WHERE id=? AND revision=?", record.received, record.status, record.revision, record.updated_at, record.id, previous.revision), ...guard2(env)];
  }
  function lotEvent(env, user, lot, kind, delta, reason, purchaseId = null) {
    return query(env, "INSERT INTO inventory_events VALUES(?,?,?,?,?,?,?,?,?,?,?,?)", uid(), lot.id, user.id, user.display_name || user.username, lot.revision, kind, delta, lot.quantity, JSON.stringify({ ...lotSummary(lot), metadata: JSON.parse(lot.metadata) }), reason, purchaseId, now());
  }
  function purchaseEvent(env, user, record, kind, reason, relatedId = null) {
    return query(env, "INSERT INTO purchase_events VALUES(?,?,?,?,?,?,?,?,?)", uid(), record.id, user.id, user.display_name || user.username, record.revision, kind, JSON.stringify({ ...requestSummary(record), related_id: relatedId }), reason, now());
  }
  async function lotView(env, user, id) {
    const { lot, access } = await lotRow(env, user, id), events = await rows(env, "SELECT id,owner,actor_name,revision,kind,delta,balance,data,reason,purchase_id,created_at FROM inventory_events WHERE lot_id=? ORDER BY revision", lot.id);
    return { ...lotSummary(lot), ...JSON.parse(lot.metadata), workspace: workspaceName(access), team_id: access.team?.id ?? null, role: access.role, events: events.map((event) => ({ ...event, delta: amount(event.delta), balance: amount(event.balance), data: JSON.parse(event.data) })), receipts: (await rows(env, "SELECT id,purchase_id,reference,quantity,created_at FROM inventory_receipts WHERE lot_id=? ORDER BY created_at", lot.id)).map((item) => ({ ...item, quantity: amount(item.quantity) })) };
  }
  async function purchaseView(env, user, id) {
    const { record, access } = await purchaseRow(env, user, id);
    return { ...requestSummary(record), workspace: workspaceName(access), role: access.role, events: (await rows(env, "SELECT id,owner,actor_name,revision,kind,data,reason,created_at FROM purchase_events WHERE purchase_id=? ORDER BY revision", id)).map((event) => ({ ...event, data: JSON.parse(event.data) })), receipts: (await rows(env, "SELECT inventory_receipts.id,lot_id,inventory_lots.code,reference,inventory_receipts.quantity,inventory_receipts.created_at FROM inventory_receipts JOIN inventory_lots ON inventory_lots.id=lot_id WHERE purchase_id=? ORDER BY inventory_receipts.created_at", id)).map((item) => ({ ...item, quantity: amount(item.quantity) })) };
  }
  async function inventoryRoute(env, user, path, payload) {
    const input = payload ?? {};
    if (path === "/api/inventory") return json({ user_id: user.id, units: units2, business_date: businessDay(), workspaces: [{ team_id: null, name: "\u6211\u7684\u79C1\u6709\u5E93\u5B58", role: "owner" }, ...await rows(env, `SELECT teams.id AS team_id,teams.name,team_members.role FROM teams JOIN team_members ON team_id=teams.id JOIN users founder ON founder.id=teams.owner WHERE user_id=? AND founder.disabled=0 ORDER BY teams.created_at DESC`, user.id)] });
    if (path === "/api/inventory/list") {
      const access = await scope(env, user, input.team_id), search = text(input.q ?? "", 200, "\u641C\u7D22\u8BCD").trim().toLowerCase(), state = input.status ?? "active", alert = input.alert ?? "all";
      check(["active", "archived", "all"].includes(state) && ["all", "low", "expired", "soon", "unknown"].includes(alert), "\u7B5B\u9009\u6761\u4EF6\u65E0\u6548\u3002");
      const day = businessDay();
      const records = await rows(env, "SELECT * FROM inventory_lots WHERE scope=? ORDER BY updated_at DESC", access.key);
      const summary3 = { active: 0, archived: 0, low: 0, expired: 0, soon: 0, unknown: 0 }, lots = [], reminders = [];
      for (const record of records) {
        const lot = lotSummary(record, day), { expiry, low_stock } = lot.alerts, soon = expiry === "today" || expiry === "soon";
        summary3[lot.status]++;
        if (lot.status === "active") {
          if (low_stock) summary3.low++;
          if (soon) summary3.soon++;
          if (expiry === "unknown" || expiry === "expired") summary3[expiry]++;
          if (soon || expiry === "expired") reminders.push({
            id: lot.id,
            code: lot.code,
            name: lot.name,
            expires_on: lot.expires_on,
            expiry
          });
        }
        if (state !== "all" && lot.status !== state) continue;
        if (search && !(record.code + record.metadata).toLowerCase().includes(search)) continue;
        const matches = { all: true, low: low_stock, soon, expired: expiry === "expired", unknown: expiry === "unknown" };
        if (matches[alert]) lots.push(lot);
      }
      reminders.sort((left, right) => left.expires_on.localeCompare(right.expires_on));
      const purchases = access.team ? (await rows(env, "SELECT * FROM purchase_requests WHERE team_id=? ORDER BY updated_at DESC", access.team.id)).map(requestSummary) : [];
      return json({ workspace: workspaceName(access), role: access.role, lots, purchases, summary: summary3, reminders: reminders.slice(0, 5), business_date: day });
    }
    if (path === "/api/inventory/create") {
      const access = await scope(env, user, input.team_id, true);
      check(!access.team || input.consent === true, "\u8BF7\u786E\u8BA4\u5411\u6574\u4E2A\u56E2\u961F\u767B\u8BB0\u8BD5\u5242\u8D44\u6599\u3002");
      check(units2.includes(input.unit), "\u5E93\u5B58\u5355\u4F4D\u65E0\u6548\u3002");
      const created = now(), lot = { id: uid(), scope: access.key, creator: user.id, code: code(input.code), unit: input.unit, quantity: quantity(input.quantity, input.unit), minimum: quantity(input.minimum ?? "0", input.unit), metadata: JSON.stringify(metadata2(input)), revision: 1, status: "active", created_at: created, updated_at: created };
      await env.DB.batch([...scopeGuard(env, user, access), insertLot(env, lot), lotEvent(env, user, lot, "create", lot.quantity, "\u9996\u6B21\u767B\u8BB0\uFF0C\u6570\u91CF\u4E3A\u4EBA\u5DE5\u7533\u62A5\u3002")]);
      return json(await lotView(env, user, lot.id));
    }
    if (path === "/api/inventory/detail" || path === "/api/inventory/archive") {
      const lot = await lotView(env, user, input.id);
      return json(path.endsWith("/archive") ? { schema: "colorlens-inventory-lot-1", exported_at: now(), notice: "\u5355\u6279\u6B21\u53F0\u8D26\u4E0E\u6D41\u6C34\uFF0C\u4E0D\u662F\u6574\u4E2A\u7A7A\u95F4\u5907\u4EFD\u6216\u8D22\u52A1\u51ED\u8BC1\u3002", lot } : lot);
    }
    if (path === "/api/inventory/action") {
      const { lot: previous, access } = await lotRow(env, user, input.id, true);
      current(previous, input.revision);
      const action = input.action, reason = text(input.reason, 2e3, "\u64CD\u4F5C\u539F\u56E0", true).trim(), lot = { ...previous, revision: previous.revision + 1, updated_at: now() };
      check(["consume", "add", "correct", "edit", "dispose", "retire", "restore"].includes(action), "\u5E93\u5B58\u64CD\u4F5C\u65E0\u6548\u3002");
      check(previous.status === "active" || action === "restore", "\u5DF2\u5F52\u6863\uFF0C\u987B\u5148\u6062\u590D\u3002", 409);
      if (action === "restore") {
        check(previous.status === "archived", "\u53EA\u6709\u5F52\u6863\u6279\u6B21\u53EF\u4EE5\u6062\u590D\u3002", 409);
        lot.status = "active";
      } else if (action === "edit") {
        lot.metadata = JSON.stringify(metadata2(input, JSON.parse(previous.metadata)));
        lot.minimum = quantity(input.minimum ?? "0", previous.unit);
      } else if (action === "retire") {
        check(previous.quantity === 0, "\u4F59\u91CF\u987B\u4E3A\u96F6\u624D\u80FD\u5F52\u6863\uFF1B\u8BF7\u5148\u8BB0\u5F55\u5B9E\u9645\u9886\u7528\u3001\u62A5\u5E9F\u6216\u76D8\u70B9\u3002");
        lot.status = "archived";
      } else {
        if (action === "consume") check(alerts(previous).expiry !== "expired", "\u767B\u8BB0\u6709\u6548\u671F\u5DF2\u8FC7\uFF0C\u4E0D\u5141\u8BB8\u4F5C\u4E3A\u6B63\u5E38\u9886\u7528\uFF1B\u53EF\u8BB0\u5F55\u62A5\u5E9F\u6216\u6838\u5BF9\u6807\u7B7E\u3002");
        const value = quantity(input.quantity, previous.unit);
        check(action === "correct" || value > 0, "\u53D8\u5316\u91CF\u987B\u5927\u4E8E\u96F6\u3002");
        lot.quantity = action === "correct" ? value : previous.quantity + (["consume", "dispose"].includes(action) ? -value : value);
        check(lot.quantity >= 0 && lot.quantity <= maximumQuantity, "\u53D8\u5316\u91CF\u8D85\u51FA\u4F59\u91CF\u6216\u6570\u91CF\u4E0A\u9650\u3002");
        check(lot.quantity !== previous.quantity, "\u6570\u91CF\u6CA1\u6709\u6539\u53D8\u3002");
      }
      await env.DB.batch([...scopeGuard(env, user, access), ...updateLot(env, lot, previous), lotEvent(env, user, lot, action, lot.quantity - previous.quantity, reason)]);
      return json(await lotView(env, user, lot.id));
    }
    if (path === "/api/inventory/purchase-create") {
      check(input.team_id !== void 0 && input.team_id !== null, "\u91C7\u8D2D\u7533\u8BF7\u987B\u5C5E\u4E8E\u56E2\u961F\u3002");
      const access = await scope(env, user, input.team_id, true);
      check(access.role === "editor", "\u672C\u9636\u6BB5\u7531\u56E2\u961F\u7F16\u8F91\u8005\u7533\u8BF7\u3001\u8D1F\u8D23\u4EBA\u72EC\u7ACB\u5BA1\u6279\uFF0C\u4E0D\u652F\u6301\u8D1F\u8D23\u4EBA\u81EA\u6279\u6216\u4EE3\u7533\u8BF7\u3002", 403);
      check(input.consent === true, "\u8BF7\u786E\u8BA4\u5411\u6574\u4E2A\u56E2\u961F\u63D0\u4EA4\u91C7\u8D2D\u8D44\u6599\u548C\u9884\u8BA1\u603B\u989D\u3002");
      check(units2.includes(input.unit), "\u91C7\u8D2D\u5355\u4F4D\u65E0\u6548\u3002");
      const total = quantity(input.quantity, input.unit);
      check(total > 0, "\u91C7\u8D2D\u6570\u91CF\u987B\u5927\u4E8E\u96F6\u3002");
      const reason = text(input.reason, 2e3, "\u91C7\u8D2D\u539F\u56E0", true).trim(), created = now(), record = { id: uid(), team_id: access.team.id, creator: user.id, doc: JSON.stringify({ name: identityText(input.name, 120, "\u54C1\u540D", true), manufacturer: identityText(input.manufacturer, 200, "\u5382\u5BB6"), catalogue: identityText(input.catalogue, 100, "\u8D27\u53F7"), supplier: identityText(input.supplier, 200, "\u4F9B\u5E94\u5546"), justification: reason, notes: text(input.notes ?? "", 4e3, "\u91C7\u8D2D\u5907\u6CE8") }), unit: input.unit, quantity: total, received: 0, estimated_cents: money(input.estimated_total), status: "pending", revision: 1, created_at: created, updated_at: created };
      await env.DB.batch([...scopeGuard(env, user, access), query(env, "INSERT INTO purchase_requests VALUES(?,?,?,?,?,?,?,?,?,?,?,?)", record.id, record.team_id, user.id, record.doc, record.unit, record.quantity, 0, record.estimated_cents, record.status, 1, created, created), purchaseEvent(env, user, record, "create", reason)]);
      return json(await purchaseView(env, user, record.id));
    }
    if (path === "/api/inventory/purchase" || path === "/api/inventory/purchase-archive") {
      const purchase = await purchaseView(env, user, input.id);
      return json(path.endsWith("-archive") ? { schema: "colorlens-purchase-1", exported_at: now(), notice: "\u5355\u4EFD\u91C7\u8D2D\u53F0\u8D26\u53CA\u5230\u8D27\u8BB0\u5F55\uFF0C\u4E0D\u662F\u5B9E\u9645\u8BA2\u5355\u3001\u4ED8\u6B3E\u6216\u8D22\u52A1\u51ED\u8BC1\uFF1B\u4E0D\u5305\u542B\u5404\u6279\u6B21\u5168\u90E8\u5E93\u5B58\u6D41\u6C34\u3002", purchase } : purchase);
    }
    if (path === "/api/inventory/purchase-action") {
      const { record: previous, access } = await purchaseRow(env, user, input.id, true);
      current(previous, input.revision);
      const action = input.action, reason = text(input.reason, 2e3, "\u5BA1\u6279/\u64CD\u4F5C\u8BF4\u660E", true).trim(), record = { ...previous, revision: previous.revision + 1, updated_at: now() };
      if (["approve", "reject"].includes(action)) {
        check(access.role === "owner" && record.creator !== user.id, "\u53EA\u6709\u8D1F\u8D23\u4EBA\u53EF\u5BA1\u6279\u4ED6\u4EBA\u7684\u7533\u8BF7\u3002", 403);
        check(record.status === "pending", "\u53EA\u6709\u5F85\u5BA1\u6279\u7533\u8BF7\u53EF\u4EE5\u5BA1\u6279\u3002", 409);
        record.status = action === "approve" ? "approved" : "rejected";
      } else if (action === "cancel") {
        check(access.role === "owner" || record.creator === user.id, "\u53EA\u80FD\u53D6\u6D88\u81EA\u5DF1\u7684\u7533\u8BF7\u6216\u7531\u8D1F\u8D23\u4EBA\u53D6\u6D88\u3002", 403);
        check(["pending", "approved"].includes(record.status) && record.received === 0, "\u53EA\u80FD\u53D6\u6D88\u5C1A\u672A\u5230\u8D27\u7684\u5F85\u5BA1\u6279/\u5DF2\u6279\u51C6\u7533\u8BF7\u3002", 409);
        record.status = "cancelled";
      } else if (action === "close") {
        check(access.role === "owner", "\u53EA\u6709\u8D1F\u8D23\u4EBA\u53EF\u5173\u95ED\u672A\u5230\u8D27\u4F59\u91CF\u3002", 403);
        check(record.status === "partial", "\u53EA\u6709\u5206\u6279\u5230\u8D27\u4E2D\u7684\u7533\u8BF7\u53EF\u5173\u95ED\u4F59\u91CF\u3002", 409);
        record.status = "closed";
      } else check(action === "comment", "\u91C7\u8D2D\u64CD\u4F5C\u65E0\u6548\u3002");
      await env.DB.batch([...scopeGuard(env, user, access), ...updatePurchase(env, record, previous), purchaseEvent(env, user, record, action, reason)]);
      return json(await purchaseView(env, user, record.id));
    }
    if (path === "/api/inventory/receive") {
      const { record: previous, access } = await purchaseRow(env, user, input.id, true), reference = code(input.reference), receivedQuantity = quantity(input.quantity, previous.unit), reason = text(input.reason, 2e3, "\u5230\u8D27\u8BF4\u660E", true).trim();
      check(receivedQuantity > 0, "\u5230\u8D27\u6570\u91CF\u987B\u5927\u4E8E\u96F6\u3002");
      const newData = input.lot_id ? null : { code: code(input.code), lot: identityText(input.lot, 100, "\u5230\u8D27\u6279\u6B21", true), expires_on: date(input.expires_on, "\u6709\u6548\u671F"), minimum: quantity(input.minimum ?? "0", previous.unit), storage: text(input.storage ?? "", 200, "\u5B58\u653E\u6761\u4EF6"), notes: text(input.notes ?? "", 4e3, "\u6279\u6B21\u5907\u6CE8") }, targetId = input.lot_id ? identifier(input.lot_id) : null;
      const fingerprint = await sha(JSON.stringify({ id: previous.id, reference, quantity: receivedQuantity, reason, lot_id: targetId, new_lot: newData })), existing = await first(env, "SELECT * FROM inventory_receipts WHERE purchase_id=? AND reference=?", previous.id, reference);
      if (existing) {
        check(existing.fingerprint === fingerprint, "\u8BE5\u5230\u8D27\u7F16\u53F7\u5DF2\u7ECF\u7528\u4E8E\u53E6\u4E00\u7EC4\u6570\u636E\uFF0C\u4E0D\u80FD\u91CD\u590D\u5165\u5E93\u6216\u6539\u5199\uFF1B\u8BF7\u6838\u5BF9\u539F\u8BB0\u5F55\u3002", 409);
        return json({ replayed: true, purchase: await purchaseView(env, user, previous.id), lot: await lotView(env, user, existing.lot_id) });
      }
      current(previous, input.revision);
      check(["approved", "partial"].includes(previous.status), "\u987B\u5148\u5BA1\u6279\uFF0C\u4E14\u7533\u8BF7\u4ECD\u6709\u5F85\u6536\u8D27\u4F59\u91CF\u3002", 409);
      check(receivedQuantity <= previous.quantity - previous.received, "\u672C\u6B21\u5230\u8D27\u8D85\u8FC7\u6279\u51C6\u7684\u672A\u5230\u8D27\u4F59\u91CF\u3002");
      const doc = JSON.parse(previous.doc), created = now();
      let lot, previousLot;
      if (targetId) {
        const found = await lotRow(env, user, targetId, true);
        previousLot = found.lot;
        check(previousLot.scope === access.key, "\u5230\u8D27\u53EA\u80FD\u8FDB\u5165\u7533\u8BF7\u6240\u5728\u56E2\u961F\u3002", 403);
        current(previousLot, input.lot_revision);
        check(previousLot.status === "active" && previousLot.unit === previous.unit, "\u76EE\u6807\u6279\u6B21\u987B\u5728\u4F7F\u7528\u4E2D\uFF0C\u4E14\u4E0E\u7533\u8BF7\u5355\u4F4D\u76F8\u540C\u3002");
        const identity = JSON.parse(previousLot.metadata), normalize = (value) => value.trim().normalize("NFC").toUpperCase();
        check(normalize(identity.manufacturer) === normalize(doc.manufacturer) && normalize(identity.catalogue) === normalize(doc.catalogue) && (doc.catalogue || normalize(identity.name) === normalize(doc.name)), "\u76EE\u6807\u5382\u5BB6/\u8D27\u53F7\u6216\u65E0\u8D27\u53F7\u65F6\u7684\u54C1\u540D\u4E0E\u7533\u8BF7\u4E0D\u7B26\u3002");
        lot = { ...previousLot, quantity: previousLot.quantity + receivedQuantity, revision: previousLot.revision + 1, updated_at: created };
        check(lot.quantity <= maximumQuantity, "\u5165\u5E93\u540E\u8D85\u8FC7\u6570\u91CF\u4E0A\u9650\u3002");
      } else lot = { id: uid(), scope: access.key, creator: user.id, code: newData.code, unit: previous.unit, quantity: receivedQuantity, minimum: newData.minimum, metadata: JSON.stringify(metadata2({ ...doc, ...newData, opened_on: "" })), revision: 1, status: "active", created_at: created, updated_at: created };
      const receiptId = uid(), record = { ...previous, received: previous.received + receivedQuantity, revision: previous.revision + 1, updated_at: created };
      record.status = record.received === record.quantity ? "received" : "partial";
      await env.DB.batch([...scopeGuard(env, user, access), ...updatePurchase(env, record, previous), ...previousLot ? updateLot(env, lot, previousLot) : [insertLot(env, lot)], lotEvent(env, user, lot, "receive", receivedQuantity, reason, record.id), purchaseEvent(env, user, record, "receive", reason, receiptId), query(env, "INSERT INTO inventory_receipts VALUES(?,?,?,?,?,?,?,?)", receiptId, record.id, lot.id, user.id, reference, fingerprint, receivedQuantity, created)]);
      return json({ replayed: false, purchase: await purchaseView(env, user, record.id), lot: await lotView(env, user, lot.id) });
    }
    check(false, "\u63A5\u53E3\u4E0D\u5B58\u5728\u3002", 404);
  }

  // work/mobile_lab/engine/src/equipment.mjs
  var guard3 = (env) => [query(env, "INSERT INTO mutation_guard VALUES(changes())"), query(env, "DELETE FROM mutation_guard")];
  function metadata3(input) {
    return { name: text(input.name, 120, "\u8BBE\u5907\u540D\u79F0", true).trim(), model: text(input.model ?? "", 120, "\u578B\u53F7"), serial: text(input.serial ?? "", 120, "\u5E8F\u5217\u53F7"), location: text(input.location ?? "", 200, "\u4F4D\u7F6E"), notes: text(input.notes ?? "", 2e3, "\u8BBE\u5907\u8BF4\u660E") };
  }
  function timestamp(value) {
    check(typeof value === "string" && value.length <= 35 && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/.test(value) && Number.isFinite(Date.parse(value)), "\u65F6\u95F4\u987B\u4E3A\u5E26\u660E\u786E\u65F6\u533A\u7684 ISO \u65E5\u671F\u65F6\u95F4\uFF0C\u4E0D\u80FD\u4F7F\u7528\u65E0\u65F6\u533A\u65F6\u95F4\u3002");
    date(value.slice(0, 10), "\u9884\u7EA6\u65E5\u671F");
    return Date.parse(value);
  }
  function bookingView(booking) {
    return { ...booking, start: new Date(booking.starts_at).toISOString(), end: new Date(booking.ends_at).toISOString(), actual_start: booking.actual_start === null ? null : new Date(booking.actual_start).toISOString(), actual_end: booking.actual_end === null ? null : new Date(booking.actual_end).toISOString(), actual_minutes: booking.actual_start === null ? null : (booking.actual_end - booking.actual_start) / 6e4 };
  }
  function summary2(device) {
    return { id: device.id, code: device.code, ...JSON.parse(device.metadata), status: device.status, revision: device.revision, created_at: device.created_at, updated_at: device.updated_at };
  }
  async function deviceRow(env, user, id, write = false) {
    const device = await first(env, "SELECT * FROM equipment_devices WHERE id=?", identifier(id));
    check(device, "\u8BBE\u5907\u4E0D\u5B58\u5728\u6216\u6CA1\u6709\u6743\u9650\u3002", 404);
    return { device, access: await storedScope(env, user, device.scope, write) };
  }
  function updateDevice(env, device, previous) {
    return [query(env, "UPDATE equipment_devices SET metadata=?,status=?,revision=?,updated_at=? WHERE id=? AND scope=? AND revision=?", device.metadata, device.status, device.revision, device.updated_at, device.id, device.scope, previous.revision), ...guard3(env)];
  }
  function eventStatement2(env, user, device, kind, reason, booking = null) {
    return query(env, "INSERT INTO equipment_events VALUES(?,?,?,?,?,?,?,?,?)", uid(), device.id, user.id, user.display_name || user.username, device.revision, kind, JSON.stringify({ device: summary2(device), booking: booking ? bookingView(booking) : null }), reason, now());
  }
  async function view2(env, user, id) {
    const { device, access } = await deviceRow(env, user, id);
    return { ...summary2(device), team_id: access.team?.id ?? null, workspace: access.team?.name ?? "\u6211\u7684\u79C1\u6709\u8BBE\u5907", role: access.role, user_id: user.id, bookings: (await rows(env, "SELECT * FROM equipment_bookings WHERE device_id=? ORDER BY starts_at DESC", id)).map(bookingView), events: (await rows(env, "SELECT * FROM equipment_events WHERE device_id=? ORDER BY revision DESC LIMIT 50", id)).map((event) => ({ ...event, data: JSON.parse(event.data) })), events_total: (await first(env, "SELECT COUNT(*) AS count FROM equipment_events WHERE device_id=?", id)).count };
  }
  async function equipmentRoute(env, user, path, payload) {
    const input = payload ?? {};
    if (path === "/api/equipment") return json({ user_id: user.id, workspaces: [{ team_id: null, name: "\u6211\u7684\u79C1\u6709\u8BBE\u5907", role: "owner" }, ...await rows(env, `SELECT teams.id AS team_id,teams.name,team_members.role FROM teams JOIN team_members ON team_id=teams.id JOIN users founder ON founder.id=teams.owner WHERE user_id=? AND founder.disabled=0 ORDER BY teams.created_at DESC`, user.id)] });
    if (path === "/api/equipment/list") {
      const access2 = await scope(env, user, input.team_id);
      return json({ workspace: access2.team?.name ?? "\u6211\u7684\u79C1\u6709\u8BBE\u5907", role: access2.role, devices: (await rows(env, "SELECT * FROM equipment_devices WHERE scope=? ORDER BY updated_at DESC", access2.key)).map(summary2) });
    }
    if (path === "/api/equipment/create") {
      const access2 = await scope(env, user, input.team_id, true);
      check(access2.role === "owner", "\u56E2\u961F\u8BBE\u5907\u7531\u8D1F\u8D23\u4EBA\u767B\u8BB0\u548C\u7EF4\u62A4\uFF0C\u7F16\u8F91\u8005\u53EF\u9884\u7EA6\u3002", 403);
      check(!access2.team || input.consent === true, "\u8BF7\u786E\u8BA4\u5411\u6574\u4E2A\u56E2\u961F\u767B\u8BB0\u8BBE\u5907\u53CA\u9884\u7EA6\u7528\u9014\u3002");
      const created = now(), device2 = { id: uid(), scope: access2.key, creator: user.id, code: code(input.code), metadata: JSON.stringify(metadata3(input)), status: "available", revision: 1, created_at: created, updated_at: created };
      await env.DB.batch([...scopeGuard(env, user, access2), query(env, "INSERT INTO equipment_devices VALUES(?,?,?,?,?,?,?,?,?)", device2.id, device2.scope, user.id, device2.code, device2.metadata, device2.status, 1, created, created), eventStatement2(env, user, device2, "create", "\u9996\u6B21\u767B\u8BB0\uFF1B\u975E\u786C\u4EF6\u72B6\u6001\u91C7\u96C6\u3002")]);
      return json(await view2(env, user, device2.id));
    }
    if (path === "/api/equipment/detail") return json(await view2(env, user, input.id));
    if (path === "/api/equipment/archive") {
      const device2 = await view2(env, user, input.id), events = await rows(env, "SELECT * FROM equipment_events WHERE device_id=? ORDER BY revision", device2.id);
      return json({ schema: "colorlens-equipment-1", exported_at: now(), notice: "\u5355\u8BBE\u5907\u9884\u7EA6\u4E0E\u4EBA\u5DE5\u4F7F\u7528\u53F0\u8D26\uFF1B\u975E\u4EEA\u5668\u65E5\u5FD7\u3001\u8BA1\u8D39\u6216\u7535\u5B50\u7B7E\u7F72\u3002", device: device2, events: events.map((event) => ({ ...event, data: JSON.parse(event.data) })) });
    }
    const { device: previous, access } = await deviceRow(env, user, input.id, true);
    current(previous, input.revision);
    const device = { ...previous, revision: previous.revision + 1, updated_at: now() };
    if (path === "/api/equipment/action") {
      check(access.role === "owner", "\u4EC5\u79C1\u6709\u6240\u6709\u8005\u6216\u56E2\u961F\u8D1F\u8D23\u4EBA\u53EF\u7EF4\u62A4\u8BBE\u5907\u3002", 403);
      const action = input.action, reason = text(input.reason, 1e3, "\u7EF4\u62A4/\u4FEE\u8BA2\u539F\u56E0", true).trim();
      check(["edit", "maintenance", "available", "retire"].includes(action), "\u8BBE\u5907\u64CD\u4F5C\u65E0\u6548\u3002");
      if (action === "edit") device.metadata = JSON.stringify(metadata3(input));
      else {
        if (action !== "available") check(!await first(env, "SELECT 1 FROM equipment_bookings WHERE device_id=? AND status='confirmed' AND ends_at>? LIMIT 1", device.id, Date.now()), "\u5C1A\u6709\u672A\u7ED3\u675F\u9884\u7EA6\uFF0C\u8BF7\u5148\u660E\u786E\u53D6\u6D88\u540E\u518D\u505C\u7528\u8BBE\u5907\u3002", 409);
        device.status = action === "retire" ? "retired" : action;
      }
      await env.DB.batch([...scopeGuard(env, user, access), ...updateDevice(env, device, previous), eventStatement2(env, user, device, action, reason)]);
      return json(await view2(env, user, device.id));
    }
    if (path === "/api/equipment/book") {
      check(previous.status === "available", "\u8BBE\u5907\u7EF4\u62A4\u6216\u9000\u5F79\u4E2D\uFF0C\u4E0D\u80FD\u9884\u7EA6\u3002", 409);
      const start = timestamp(input.start), end = timestamp(input.end), clock = Date.now();
      check(start >= clock - 15 * 6e4 && start <= clock + 365 * 864e5 && end - start >= 6e4 && end - start <= 7 * 864e5, "\u9884\u7EA6\u9700\u5728\u672A\u6765\u4E00\u5E74\u5185\uFF08\u5141\u8BB8\u8865\u767B\u521A\u5F00\u59CB\u7684 15 \u5206\u949F\uFF09\uFF0C\u65F6\u957F 1 \u5206\u949F\u81F3 7 \u5929\u3002");
      const created = now(), booking = { id: uid(), device_id: device.id, owner: user.id, actor_name: user.display_name || user.username, starts_at: start, ends_at: end, purpose: text(input.purpose, 500, "\u9884\u7EA6\u7528\u9014", true).trim(), status: "confirmed", revision: 1, actual_start: null, actual_end: null, created_at: created, updated_at: created };
      await env.DB.batch([...scopeGuard(env, user, access), ...updateDevice(env, device, previous), query(env, "INSERT INTO equipment_bookings VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)", booking.id, device.id, user.id, booking.actor_name, start, end, booking.purpose, "confirmed", 1, null, null, created, created), eventStatement2(env, user, device, "book", booking.purpose, booking)]);
      return json(await view2(env, user, device.id));
    }
    if (path === "/api/equipment/booking-action") {
      const booking = await first(env, "SELECT * FROM equipment_bookings WHERE id=? AND device_id=?", identifier(input.booking_id), device.id);
      check(booking, "\u9884\u7EA6\u4E0D\u5B58\u5728\u6216\u6CA1\u6709\u6743\u9650\u3002", 404);
      current(booking, input.booking_revision);
      check(booking.owner === user.id || access.role === "owner", "\u53EA\u80FD\u5904\u7406\u81EA\u5DF1\u7684\u9884\u7EA6\uFF0C\u6216\u7531\u8D1F\u8D23\u4EBA\u5904\u7406\u3002", 403);
      check(booking.status === "confirmed", "\u9884\u7EA6\u5DF2\u53D6\u6D88\u6216\u5B8C\u6210\uFF0C\u4E0D\u8986\u76D6\u5386\u53F2\u3002", 409);
      const action = input.action, reason = text(input.reason, 1e3, "\u4F7F\u7528/\u53D6\u6D88\u8BF4\u660E", true).trim();
      check(["cancel", "complete"].includes(action), "\u9884\u7EA6\u64CD\u4F5C\u65E0\u6548\u3002");
      const changed = { ...booking, revision: booking.revision + 1, updated_at: now(), status: action === "cancel" ? "cancelled" : "completed" };
      if (action === "complete") {
        const start = timestamp(input.actual_start), end = timestamp(input.actual_end);
        check(Date.now() >= booking.starts_at && start <= Date.now() && end <= Date.now() + 6e4 && end > start && end - start <= 7 * 864e5, "\u5B9E\u9645\u4F7F\u7528\u65F6\u95F4\u987B\u5DF2\u53D1\u751F\uFF0C\u7ED3\u675F\u665A\u4E8E\u5F00\u59CB\uFF0C\u4E14\u4E0D\u8D85\u8FC7 7 \u5929\uFF1B\u4E0D\u662F\u81EA\u52A8\u4EEA\u5668\u6D4B\u91CF\u3002");
        changed.actual_start = start;
        changed.actual_end = end;
      }
      await env.DB.batch([...scopeGuard(env, user, access), ...updateDevice(env, device, previous), query(env, "UPDATE equipment_bookings SET status=?,revision=?,actual_start=?,actual_end=?,updated_at=? WHERE id=? AND revision=?", changed.status, changed.revision, changed.actual_start, changed.actual_end, changed.updated_at, booking.id, booking.revision), ...guard3(env), eventStatement2(env, user, device, action, reason, changed)]);
      return json(await view2(env, user, device.id));
    }
    check(false, "\u63A5\u53E3\u4E0D\u5B58\u5728\u3002", 404);
  }

  // work/mobile_lab/engine/web/local.mjs
  var tools = /* @__PURE__ */ new Map([["templates", templatesRoute], ["samples", samplesRoute], ["equipment", equipmentRoute], ["inventory", inventoryRoute]]);
  var notebookRead = /^\/api\/notebook(?:\/(?:info|backup-index|(?:attachment|preview|history|entry|archive)\/[a-f0-9]{32}|revision\/[a-f0-9]{32}\/\d+))?$/;
  var notebookWrite = /^\/api\/notebook\/(?:create|save|event|action|duplicate)$/;
  var analysisRead = /^\/api\/(?:assays|records|analysis\/thumbnail\/[a-f0-9]{32}|notebook\/analysis\/[a-f0-9]{32})$/;
  var analysisWrite = /^\/api\/(?:restore|analysis\/photo|instrument\/(?:demo|analyze|export))$/;
  var fileWrite = /^\/api\/files\/(?:begin|chunk|finish|cancel)$/;
  var native = window.LabDevice;
  function call(type, statements) {
    const result = JSON.parse(native.database(type, JSON.stringify(statements)));
    if (result.error) throw new Error(result.error);
    return result.value;
  }
  var DB = {
    prepare(sql) {
      return {
        sql,
        args: [],
        bind(...args) {
          this.args = args;
          return this;
        },
        first() {
          return call("first", [this])[0] ?? null;
        },
        all() {
          return { results: call("all", [this]) };
        },
        run() {
          return call("write", [this])[0];
        }
      };
    },
    batch(items) {
      return call("write", items);
    }
  };
  function openWorkspace() {
    const env = { DB }, user = DB.prepare("SELECT id,username,role FROM users JOIN desktop_workspace ON owner=id WHERE singleton=1 AND disabled=0").first();
    check(user, "\u65E0\u6CD5\u8BFB\u53D6\u5B9E\u9A8C\u5E93");
    let tail = Promise.resolve(), closing = false;
    function queue2(run) {
      if (closing) return Promise.reject(Error("\u6B63\u5728\u5173\u95ED\u5DE5\u4F5C\u533A"));
      const job = tail.then(run);
      tail = job.catch(() => {
      });
      return job;
    }
    async function dispatch(request) {
      const url = new URL(request.url), path = url.pathname, post = request.method === "POST";
      check(url.origin === location.origin && !url.username && !url.password, "\u5DE5\u4F5C\u533A\u5730\u5740\u65E0\u6548\u3002", 403);
      check(post || request.method === "GET", "\u8BF7\u6C42\u65B9\u5F0F\u65E0\u6548\u3002", 405);
      const payload = post ? await body(request, path === "/api/files/chunk" ? 11e5 : 5e5) : void 0;
      if (!post && path === "/api/workspace") return json({ user });
      if (post && fileWrite.test(path)) return json(await upload(env, user, path, payload));
      if ((post ? notebookWrite : notebookRead).test(path)) return notebookRoute(env, user, request, path, payload, url);
      if ((post ? analysisWrite : analysisRead).test(path)) return analysisRoute(env, user, path, payload);
      const match = /^\/api\/(templates|samples|inventory|equipment)(\/[a-z-]+)?$/.exec(path);
      if (match && Boolean(match[2]) === post) {
        check(!payload?.team_id, "\u4EC5\u652F\u6301\u672C\u673A\u4E2A\u4EBA\u53F0\u8D26\u3002");
        return tools.get(match[1])(env, user, path, payload);
      }
      throw new AppError(404, "\u672C\u673A\u5DE5\u4F5C\u533A\u6CA1\u6709\u6B64\u529F\u80FD\u3002");
    }
    function handle(request) {
      return queue2(async () => {
        try {
          return await dispatch(request);
        } catch (e) {
          if (e instanceof AppError) return json({ error: e.message }, e.status);
          const message = String(e.message || "");
          if (native.debug()) console.warn(pathLabel(request), message);
          for (const [pattern, error] of [
            [/FILE_QUOTA/, "\u672C\u673A\u9644\u4EF6\u5DF2\u8FBE 4 GB\uFF0C\u8BF7\u5148\u5907\u4EFD\u3002"],
            [/DOCUMENT_QUOTA/, "\u5355\u6761\u8BB0\u5F55\u8FC7\u5927\u6216\u672C\u673A\u6587\u5B57\u4E0E\u5386\u53F2\u5DF2\u8FBE 512 MB\u3002"],
            [/BOOKING_CONFLICT/, "\u8BBE\u5907\u5DF2\u88AB\u9884\u7EA6\uFF0C\u8BF7\u66F4\u6362\u65F6\u95F4\u3002"],
            [/UNIQUE constraint failed/, "\u7F16\u53F7\u6216\u4F4D\u7F6E\u5DF2\u88AB\u5360\u7528\uFF0C\u8BF7\u6838\u5BF9\u3002"],
            [/mutation_guard|value=1/, "\u6570\u636E\u5DF2\u53D8\u66F4\uFF0C\u8BF7\u5237\u65B0\u540E\u91CD\u8BD5\u3002"],
            [/disk is full/, "\u78C1\u76D8\u7A7A\u95F4\u4E0D\u8DB3\uFF0C\u8BF7\u5148\u817E\u51FA\u7A7A\u95F4\u3002"]
          ]) if (pattern.test(message)) return json({ error }, 409);
          return json({ error: "\u672C\u673A\u64CD\u4F5C\u5931\u8D25\uFF0C\u8BF7\u4FDD\u7559\u5F53\u524D\u8F93\u5165\u5E76\u6838\u5BF9\u6570\u636E\u5E93\u548C\u78C1\u76D8\u7A7A\u95F4\u3002" }, 500);
        }
      });
    }
    return { handle, backup: () => queue2(() => native.backup()) };
  }
  var pathLabel = (request) => new URL(request.url).pathname;
  var workspace;
  var current2 = () => workspace ??= openWorkspace();
  var originalFetch = window.fetch.bind(window);
  window.fetch = async (resource, options) => {
    const request = new Request(resource, options), url = new URL(request.url);
    if (url.origin !== location.origin) throw Error("\u4EC5\u652F\u6301\u79BB\u7EBF\u8D44\u6E90");
    if (!url.pathname.startsWith("/api/")) return originalFetch(request);
    if (request.signal.aborted) throw request.signal.reason;
    const response = await current2().handle(request);
    if (request.signal.aborted) throw request.signal.reason;
    return response;
  };
  var command;
  var notice;
  window.desktopLab = Object.freeze({ onCommand: (fn) => command = fn, onNotice: (fn) => notice = fn, backup: () => current2().backup() });
  window.labCommand = (name2) => command?.(name2);
  window.labNotice = (message, error = false) => notice ? notice({ message, error }) : native.notify(message);
  window.print = () => native.printReport();
  var queue = [];
  var writing = false;
  async function saveNext() {
    if (writing || !queue.length) return;
    writing = true;
    const { name: name2, blob } = queue.shift();
    try {
      if (!native.begin(name2, blob.size)) throw Error("\u5BFC\u51FA\u672A\u5C31\u7EEA\uFF0C\u8BF7\u7A0D\u540E\u91CD\u8BD5\u3002");
      for (let pos = 0; pos < blob.size; pos += 196608) {
        const bytes = new Uint8Array(await blob.slice(pos, pos + 196608).arrayBuffer());
        if (!native.append(base64(bytes))) throw Error("\u5199\u5165\u4E2D\u65AD\uFF0C\u8BF7\u68C0\u67E5\u8BBE\u5907\u7A7A\u95F4\u3002");
      }
      if (!native.finish()) throw Error("\u6587\u4EF6\u957F\u5EA6\u4E0D\u4E00\u81F4\uFF0C\u8BF7\u91CD\u65B0\u5BFC\u51FA\u3002");
    } catch (e) {
      native.cancel();
      window.labNotice(e.message, true);
      writing = false;
      saveNext();
    }
  }
  window.labSaved = () => {
    writing = false;
    saveNext();
  };
  async function download(link) {
    try {
      const data = await fetch(link.href);
      if (!data.ok) throw Error("\u6587\u4EF6\u8BFB\u53D6\u5931\u8D25");
      const original = data.headers.get("content-disposition")?.split("''")[1];
      const name2 = link.download || decodeURIComponent(original || "ColorLens.bin");
      queue.push({ name: name2, blob: await data.blob() });
      saveNext();
    } catch (e) {
      window.labNotice(e.message, true);
    }
  }
  function handleLink(a) {
    if (!a) return false;
    if (a.origin === location.origin && a.pathname === "/report.html") {
      native.report(a.hash.slice(1));
      return true;
    }
    if (a.protocol === "blob:" || a.pathname.startsWith("/api/notebook/attachment/")) {
      download(a);
      return true;
    }
    return false;
  }
  var click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function() {
    if (!handleLink(this)) click.call(this);
  };
  document.addEventListener("click", (e) => {
    if (handleLink(e.target.closest("a"))) {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  }, true);
  var sources = /* @__PURE__ */ new WeakMap();
  function imageResource(image) {
    const url = image.dataset.labSrc || "";
    if (!/^\/api\/(analysis\/thumbnail|notebook\/preview)\/[a-f0-9]{32}$/.test(url) || sources.get(image) === url) return;
    sources.set(image, url);
    fetch(url).then(async (r) => {
      if (!r.ok) throw Error();
      const blob = await r.blob();
      if (image.dataset.labSrc !== url) return;
      const reader = new FileReader();
      reader.onload = () => {
        if (image.dataset.labSrc === url) image.src = reader.result;
      };
      reader.readAsDataURL(blob);
    }).catch(() => {
      image.alt = "\u9884\u89C8\u4E0D\u53EF\u7528";
      image.dispatchEvent(new Event("error"));
    });
  }
  new MutationObserver((changes) => {
    for (const change of changes) {
      if (change.type === "attributes") imageResource(change.target);
      for (const node of change.addedNodes) if (node.nodeType === 1) {
        if (node.matches("img")) imageResource(node);
        for (const img of node.querySelectorAll("img[data-lab-src]")) imageResource(img);
      }
    }
  }).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-lab-src"] });
})();
