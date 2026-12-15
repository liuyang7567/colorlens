(() => {
  // web/motion.mjs
  var systemPreference = matchMedia("(prefers-reduced-motion: reduce)");
  var storageKey = "colorlens.motion";
  var decorationKey = "colorlens.motion.decoration";
  var reduced = false;
  var decorative = true;
  try {
    reduced = localStorage.getItem(storageKey) === "reduced";
    decorative = localStorage.getItem(decorationKey) !== "off";
  } catch {
  }
  function renderButton(button) {
    const enabled = !reduced && !systemPreference.matches;
    button.setAttribute("aria-pressed", String(enabled));
    button.disabled = systemPreference.matches;
    button.title = systemPreference.matches ? "\u5DF2\u8DDF\u968F\u7CFB\u7EDF\u51CF\u5C11\u52A8\u6001\u6548\u679C" : enabled ? "\u5173\u95ED\u754C\u9762\u52A8\u6548" : "\u5F00\u542F\u754C\u9762\u52A8\u6548";
    button.querySelector("span").textContent = enabled ? "\u52A8\u6548\u5DF2\u5F00" : "\u52A8\u6548\u5DF2\u5173";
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

  // src/common.mjs
  var encoder = new TextEncoder();
  var hex = (bytes) => Array.from(new Uint8Array(bytes), (value) => value.toString(16).padStart(2, "0")).join("");
  var sha = async (value) => hex(await crypto.subtle.digest("SHA-256", typeof value === "string" ? encoder.encode(value) : value));
  function base64(bytes) {
    let result = "";
    for (let offset = 0; offset < bytes.length; offset += 32768) result += String.fromCharCode(...bytes.subarray(offset, offset + 32768));
    return btoa(result);
  }

  // web/transport.mjs
  async function request(path, payload, options = {}) {
    let response;
    try {
      response = await fetch(path, { ...payload === void 0 ? { cache: "no-store" } : { method: "POST", headers: { "Content-Type": "application/json", "X-ColorLens-Token": window.COLORLENS?.token || "" }, body: JSON.stringify(payload) }, ...options.signal ? { signal: options.signal } : {} });
    } catch (error) {
      if (error.name !== "TypeError") throw error;
      throw new Error(payload === void 0 ? "\u8FDE\u63A5\u4E2D\u65AD\uFF0C\u8BF7\u68C0\u67E5\u7F51\u7EDC\u540E\u91CD\u8BD5\u3002" : "\u672A\u6536\u5230\u670D\u52A1\u5668\u786E\u8BA4\u3002\u8BF7\u68C0\u67E5\u7F51\u7EDC\uFF0C\u5E76\u6838\u5BF9\u64CD\u4F5C\u7ED3\u679C\u3002", { cause: error });
    }
    let content;
    try {
      content = await response.json();
    } catch {
      throw new Error("\u670D\u52A1\u5668\u672A\u8FD4\u56DE\u6709\u6548\u5185\u5BB9\uFF0C\u8BF7\u68C0\u67E5\u7F51\u7EDC\u540E\u91CD\u8BD5\u3002");
    }
    if (!response.ok) {
      const error = new Error(content.error || "\u8BF7\u6C42\u672A\u5B8C\u6210\u3002");
      error.status = response.status;
      error.detail = content;
      throw error;
    }
    return content;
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

  // web/reporting.mjs
  function renderRecord(target, entry, imageUrl) {
    const heading = document.createElement("h1");
    heading.textContent = entry.data.title;
    const metadata = document.createElement("p");
    metadata.textContent = `${entry.data.date} \xB7 ${entry.data.project || "\u672A\u5206\u7C7B"} \xB7 ${entry.data.operator || "\u672A\u586B\u5199\u64CD\u4F5C\u8005"} \xB7 \u7248\u672C ${entry.revision}`;
    target.append(heading, metadata);
    if (entry.data.template_binding) {
      const binding = entry.data.template_binding, section = document.createElement("section"), title = document.createElement("h2");
      title.textContent = "\u6A21\u677F\u6765\u6E90\u4E0E\u7ED3\u6784\u5316\u5B57\u6BB5";
      section.append(title);
      const source = document.createElement("p");
      source.textContent = `${binding.definition.title} \xB7 \u7248\u672C ${binding.revision} \xB7 ${binding.source === "imported" ? "\u5BFC\u5165\u6765\u6E90" : "\u521B\u5EFA\u65F6\u6A21\u677F\u5FEB\u7167"}`;
      section.append(source);
      for (const field of binding.definition.fields) {
        const row = document.createElement("p");
        const value = entry.data.template_values[field.key];
        row.textContent = field.label + "\uFF1A" + (field.type === "checkbox" ? value ? "\u5DF2\u52FE\u9009" : "\u672A\u52FE\u9009" : value || "\u672A\u586B\u5199") + (field.unit ? " " + field.unit : "");
        section.append(row);
      }
      for (const [index, step] of binding.definition.steps.entries()) {
        const row = document.createElement("p");
        row.textContent = (entry.data.template_checks[index] ? "\u5DF2\u52FE\u9009 \xB7 " : "\u672A\u52FE\u9009 \xB7 ") + step;
        section.append(row);
      }
      target.append(section);
    }
    const labels = { body: "\u5B9E\u9A8C\u7B14\u8BB0", purpose: "\u5B9E\u9A8C\u76EE\u7684", materials: "\u6750\u6599\u4E0E\u8BD5\u5242", procedure: "\u5B9E\u9A8C\u65B9\u6848\u4E0E\u6B65\u9AA4", results: "\u5B9E\u9645\u7ED3\u679C", discussion: "\u8BA8\u8BBA\u4E0E\u4E0B\u4E00\u6B65" };
    for (const [key, title] of Object.entries(labels)) {
      const value = entry.data[key];
      if (!value) continue;
      const section = document.createElement("section"), label = document.createElement("h2");
      label.textContent = title;
      section.append(label);
      const parts = key === "body" && entry.data.body_format === "inline-images-v1" ? value.split(/\[\[colorlens-image:([a-f0-9]{32})\]\]/g) : [value];
      for (const [index, part] of parts.entries()) {
        if (index % 2) {
          const file = entry.attachments.find((item) => item.id === part);
          if (!file) continue;
          const figure = document.createElement("figure"), image = document.createElement("img"), caption = document.createElement("figcaption");
          image.alt = file.filename;
          image.dataset.attachment = part;
          if (imageUrl) image.src = imageUrl(part);
          caption.textContent = file.filename;
          figure.append(image, caption);
          section.append(figure);
        } else {
          const text = document.createElement("pre");
          text.textContent = part;
          section.append(text);
        }
      }
      target.append(section);
    }
    const timeline = document.createElement("h2");
    timeline.textContent = "\u8FC7\u7A0B\u65F6\u95F4\u7EBF";
    target.append(timeline);
    for (const event of entry.events || []) {
      const row = document.createElement("p");
      row.textContent = event.created_at + " \xB7 " + event.text;
      target.append(row);
    }
    const footer = document.createElement("small");
    footer.textContent = `\u955C\u6790 ColorLens V0.4 \xB7 ${entry.id} \xB7 \u5BFC\u51FA/\u67E5\u770B\u7248\u672C ${entry.revision}\u3002\u539F\u59CB\u89C2\u5BDF\u4E0E AI \u8349\u7A3F\u5206\u5F00\uFF1B\u54C8\u5E0C\u4E0D\u662F\u7535\u5B50\u7B7E\u540D\u3002\u975E\u4E34\u5E8A\u7528\u9014\u3002`;
    target.append(footer);
  }

  // web/report.mjs
  var status = document.getElementById("report-status");
  document.getElementById("report-print").onclick = () => window.print();
  (async () => {
    const id = location.hash.slice(1);
    if (!/^[a-f0-9]{32}$/.test(id)) throw new Error("\u5B9E\u9A8C\u7F16\u53F7\u65E0\u6548\u3002");
    const entry = await request("/api/notebook/entry/" + id);
    document.title = entry.data.title + " \xB7 \u5B9E\u9A8C\u62A5\u544A";
    renderRecord(document.getElementById("report-record"), entry);
    for (const image of document.querySelectorAll("[data-attachment]")) {
      const file = entry.attachments.find((item) => item.id === image.dataset.attachment), bytes = await getBytes(file.id);
      if (await sha(bytes) !== file.sha256) throw new Error("\u6B63\u6587\u56FE\u7247\u5B8C\u6574\u6027\u6821\u9A8C\u5931\u8D25\u3002");
      const mime = /\.png$/i.test(file.filename) ? "image/png" : /\.webp$/i.test(file.filename) ? "image/webp" : "image/jpeg";
      image.src = `data:${mime};base64,${base64(bytes)}`;
    }
    const label = document.createElement("h2");
    label.textContent = "\u9644\u4EF6\u7D22\u5F15";
    document.getElementById("report-record").append(label);
    for (const file of entry.attachments) {
      const paragraph = document.createElement("p");
      paragraph.textContent = `${file.filename} \xB7 ${file.size} bytes \xB7 SHA-256 ${file.sha256}`;
      document.getElementById("report-record").append(paragraph);
    }
    status.textContent = "\u56FE\u6587\u5DF2\u52A0\u8F7D\u3002\u6B64\u62A5\u544A\u4E0D\u81EA\u52A8\u63D2\u5165 AI \u8349\u7A3F\uFF0C\u4E5F\u4E0D\u5305\u542B\u539F\u4EF6\u4E0B\u8F7D\uFF1B\u5B8C\u6574\u539F\u4EF6\u8BF7\u5BFC\u51FA\u5B9E\u9A8C ZIP\u3002";
    document.getElementById("report-save").onclick = () => {
      const styles = "body{max-width:880px;margin:35px auto;padding:24px;font:15px/1.9 sans-serif;color:#263b2c}img{max-width:100%}pre{white-space:pre-wrap;overflow-wrap:anywhere;font:inherit}h2{font-size:18px}small{overflow-wrap:anywhere}";
      saveBlob(new Blob(['<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>\u955C\u6790\u5B9E\u9A8C\u8BB0\u5F55</title><style>' + styles + "</style>" + document.getElementById("report-record").outerHTML + "</html>"], { type: "text/html;charset=utf-8" }), "ColorLens-report-" + id + ".html");
    };
  })().catch((error) => {
    status.textContent = error.message;
    document.getElementById("report-save").disabled = true;
  });
})();
