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
  var uid = () => crypto.randomUUID().replaceAll("-", "");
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
    constructor(status2, message) {
      super(message);
      this.status = status2;
    }
  };
  function check(condition, message, status2 = 400) {
    if (!condition) throw new AppError(status2, message);
  }

  // src/sealed.mjs
  var iterations = 31e4;
  async function deriveKey(password, salt2) {
    check(typeof password === "string" && password.length >= 12 && password.length <= 128, "\u52A0\u5BC6\u5BC6\u7801\u9700\u4E3A 12\u2013128 \u4E2A\u5B57\u7B26\uFF0C\u4E0D\u4F1A\u53D1\u9001\u7ED9\u670D\u52A1\u5668\u3002");
    check(salt2 instanceof Uint8Array && salt2.length === 16, "\u52A0\u5BC6\u76D0\u65E0\u6548\u3002");
    const material = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveKey"]);
    return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", iterations, salt: salt2 }, material, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  }
  function header(salt2, purpose2) {
    return { schema: "colorlens-sealed-1", algorithm: "AES-256-GCM", kdf: "PBKDF2-SHA256", iterations, salt: base64(salt2), purpose: purpose2 };
  }
  async function encryptBytes(bytes, key2, salt2, purpose2) {
    check(bytes instanceof Uint8Array && typeof purpose2 === "string" && purpose2.length <= 100, "\u52A0\u5BC6\u8D44\u6599\u65E0\u6548\u3002");
    const metadata = header(salt2, purpose2), iv = crypto.getRandomValues(new Uint8Array(12)), cipher = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: encoder.encode(JSON.stringify(metadata)) }, key2, bytes));
    return { ...metadata, iv: base64(iv), cipher: base64(cipher) };
  }
  async function decryptBytes(envelope, password, purpose2, maximum = 256 * 1048576) {
    check(envelope?.schema === "colorlens-sealed-1" && envelope.algorithm === "AES-256-GCM" && envelope.kdf === "PBKDF2-SHA256" && envelope.iterations === iterations && envelope.purpose === purpose2, "\u4E0D\u662F\u652F\u6301\u7684\u52A0\u5BC6\u8D44\u6599\u683C\u5F0F\u6216\u7528\u9014\u3002");
    for (const value of [envelope.salt, envelope.iv, envelope.cipher]) check(typeof value === "string" && value.length % 4 === 0 && /^[A-Za-z0-9+/]*={0,2}$/.test(value), "\u52A0\u5BC6\u8D44\u6599\u7F16\u7801\u65E0\u6548\u3002");
    check(envelope.cipher.length <= Math.ceil((maximum + 16) / 3) * 4, "\u52A0\u5BC6\u8D44\u6599\u8D85\u8FC7\u672C\u6B21\u5927\u5C0F\u9650\u5236\u3002");
    const salt2 = unbase64(envelope.salt), iv = unbase64(envelope.iv);
    check(salt2.length === 16 && iv.length === 12, "\u52A0\u5BC6\u53C2\u6570\u65E0\u6548\u3002");
    const key2 = await deriveKey(password, salt2);
    try {
      const bytes = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv, additionalData: encoder.encode(JSON.stringify(header(salt2, purpose2))) }, key2, unbase64(envelope.cipher)));
      check(bytes.length <= maximum, "\u89E3\u5BC6\u8D44\u6599\u8FC7\u5927\u3002");
      return { bytes, key: key2, salt: salt2 };
    } catch {
      throw new Error("\u5BC6\u7801\u9519\u8BEF\u6216\u52A0\u5BC6\u8D44\u6599\u5DF2\u635F\u574F\uFF1B\u6CA1\u6709\u6E05\u9664\u6216\u8986\u76D6\u539F\u8D44\u6599\u3002");
    }
  }

  // src/merge.mjs
  var sameValue = (left, right) => JSON.stringify(left) === JSON.stringify(right);
  function mergeFields(base, local, remote, fields2) {
    const data = { ...remote }, conflicts = [];
    for (const field of fields2) {
      if (sameValue(local[field], base[field])) continue;
      if (!sameValue(remote[field], base[field]) && !sameValue(remote[field], local[field])) conflicts.push(field);
      data[field] = local[field];
    }
    return { data, conflicts };
  }

  // web/vault-store.mjs
  var databaseName = "colorlens-encrypted-offline-v1";
  function database() {
    return new Promise((resolve, reject) => {
      const opened = indexedDB.open(databaseName, 1);
      opened.onupgradeneeded = () => opened.result.createObjectStore("vault");
      opened.onsuccess = () => resolve(opened.result);
      opened.onerror = () => reject(new Error("\u65E0\u6CD5\u6253\u5F00\u672C\u673A\u52A0\u5BC6\u5E93\uFF1B\u6D4F\u89C8\u5668\u53EF\u80FD\u7981\u7528\u4E86\u672C\u5730\u5B58\u50A8\u3002"));
    });
  }
  async function readVault() {
    const db = await database();
    try {
      return await new Promise((resolve, reject) => {
        const transaction = db.transaction("vault"), request2 = transaction.objectStore("vault").get("active");
        request2.onsuccess = () => resolve(request2.result ?? null);
        request2.onerror = () => reject(new Error("\u672C\u673A\u52A0\u5BC6\u5E93\u8BFB\u53D6\u5931\u8D25\u3002"));
      });
    } finally {
      db.close();
    }
  }
  async function writeVault(envelope, expectedGeneration) {
    const db = await database();
    try {
      return await new Promise((resolve, reject) => {
        const transaction = db.transaction("vault", "readwrite"), store = transaction.objectStore("vault"), request2 = store.get("active");
        let mismatch = false;
        request2.onsuccess = () => {
          if ((request2.result?.generation ?? 0) !== expectedGeneration) {
            mismatch = true;
            transaction.abort();
            return;
          }
          store.put({ generation: expectedGeneration + 1, envelope }, "active");
        };
        transaction.oncomplete = () => resolve(expectedGeneration + 1);
        transaction.onerror = transaction.onabort = () => reject(new Error(mismatch ? "\u53E6\u4E00\u79BB\u7EBF\u7A97\u53E3\u5DF2\u5199\u5165\uFF0C\u672A\u8986\u76D6\uFF1B\u8BF7\u5148\u5BFC\u51FA\u672C\u7A97\u53E3\u52A0\u5BC6\u526F\u672C\uFF0C\u518D\u91CD\u65B0\u89E3\u9501\u3002" : "\u672C\u673A\u4FDD\u5B58\u5931\u8D25\u6216\u7A7A\u95F4\u4E0D\u8DB3\uFF0C\u8F93\u5165\u4ECD\u5728\u5F53\u524D\u7A97\u53E3\uFF0C\u8BF7\u5BFC\u51FA\u52A0\u5BC6\u526F\u672C\u3002"));
      });
    } finally {
      db.close();
    }
  }
  async function deleteVault(expectedGeneration) {
    const db = await database();
    try {
      await new Promise((resolve, reject) => {
        const transaction = db.transaction("vault", "readwrite"), store = transaction.objectStore("vault");
        const request2 = store.get("active");
        let changed2 = false;
        request2.onsuccess = () => {
          changed2 = (request2.result?.generation ?? 0) !== expectedGeneration;
          if (changed2) transaction.abort();
          else store.delete("active");
        };
        transaction.oncomplete = () => resolve();
        transaction.onerror = transaction.onabort = () => reject(new Error(changed2 ? "\u53E6\u4E00\u79BB\u7EBF\u7A97\u53E3\u5DF2\u66F4\u65B0\u52A0\u5BC6\u5E93\u3002\u8BF7\u91CD\u65B0\u89E3\u9501\u5E76\u6838\u5BF9\u540E\u518D\u6E05\u9664\u3002" : "\u672C\u673A\u52A0\u5BC6\u5E93\u5220\u9664\u5931\u8D25\u3002"));
      });
    } finally {
      db.close();
    }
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

  // web/action-dialog.mjs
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
    let pending2 = false;
    return (title, description, { collectReason = false, reasonLabel = "\u4FEE\u8BA2\u539F\u56E0", minimumReasonLength = 1, invoker } = {}) => {
      if (pending2) return Promise.resolve(null);
      dialog.querySelector("#note-action-title").textContent = title;
      dialog.querySelector("#note-action-description").textContent = description;
      dialog.querySelector("#note-action-confirm").textContent = title;
      reasonField.hidden = !collectReason;
      reasonField.querySelector("span").textContent = reasonLabel;
      reason.disabled = !collectReason;
      reason.value = "";
      reason.pattern = "\\s*\\S(?:.*\\S){" + (minimumReasonLength - 1) + ",}\\s*";
      dialog.returnValue = "";
      dialog.showModal();
      pending2 = true;
      if (collectReason) reason.focus();
      return new Promise((resolve) => {
        dialog.addEventListener("close", () => {
          pending2 = false;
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

  // web/offline.mjs
  window.COLORLENS = { token: "" };
  var confirmAction = mountActionDialog();
  var element = (id) => document.getElementById(id);
  var purpose = "colorlens-offline-v1";
  var fields = ["title", "date", "operator", "project", "purpose", "materials", "procedure", "results", "discussion", "body"];
  var vault = null;
  var key = null;
  var salt = null;
  var generation = 0;
  var selected = null;
  var dirty = false;
  var busy = false;
  var serial = 0;
  var saving = Promise.resolve();
  var timer = null;
  var idle = null;
  var urls = [];
  var status = (message) => {
    element("offline-status").textContent = message;
  };
  var note = () => vault?.notes.find((item) => item.local_id === selected);
  var guarded = (operation) => Promise.resolve().then(operation).catch((error) => status(error.message));
  function setBusy(value) {
    busy = value;
    element("offline-workspace").inert = value;
    element("offline-locked").inert = value;
  }
  function validate(value) {
    if (value?.schema !== "colorlens-offline-data-1" || !value.account?.id || !/^[a-f0-9]{32}$/.test(value.account.id) || typeof value.origin !== "string" || !Array.isArray(value.notes) || value.notes.length > 100 || !value.blobs || value.notes.some((item) => !/^[a-f0-9]{32}$/.test(item.local_id) || !item.data || typeof item.data !== "object")) throw new Error("\u79BB\u7EBF\u5E93\u6570\u636E\u7ED3\u6784\u65E0\u6548\u3002");
    return value;
  }
  function persist() {
    const snapshot = JSON.stringify(vault), captured = serial;
    if (encoder.encode(snapshot).length > 40 * 1048576) return Promise.reject(new Error("\u672C\u673A\u5E93\u6700\u591A 40 MB\uFF0C\u8BF7\u5148\u5BFC\u51FA\u5E76\u51CF\u5C11\u7F13\u5B58\uFF1B\u5F53\u524D\u8F93\u5165\u672A\u6E05\u9664\u3002"));
    saving = saving.catch(() => {
    }).then(async () => {
      const envelope = await encryptBytes(encoder.encode(snapshot), key, salt, purpose);
      generation = await writeVault(envelope, generation);
      if (serial === captured) dirty = false;
    });
    return saving;
  }
  function changed() {
    dirty = true;
    serial++;
    clearTimeout(timer);
    timer = setTimeout(() => guarded(async () => {
      await persist();
      status("\u5DF2\u4FDD\u5B58\u5230\u672C\u673A\u52A0\u5BC6\u5E93\uFF1B\u672A\u540C\u6B65\u7684\u4FEE\u6539\u4ECD\u53EA\u5728\u672C\u673A\u3002");
      renderList();
    }), 350);
  }
  async function flush() {
    clearTimeout(timer);
    if (dirty) await persist();
    else await saving;
  }
  function pending(item) {
    return !item.base || !sameValue(item.data, item.base.data) || Boolean(item.pending_operation);
  }
  function renderList() {
    const target = element("offline-notes");
    target.replaceChildren();
    for (const item of vault.notes) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = item.data.title + " \xB7 " + (item.conflict ? "\u5F85\u89E3\u51B3\u51B2\u7A81" : pending(item) ? "\u5F85\u540C\u6B65" : "\u5DF2\u7F13\u5B58");
      button.dataset.localId = item.local_id;
      button.onclick = () => guarded(async () => {
        await flush();
        selected = item.local_id;
        renderEditor();
      });
      target.append(button);
    }
    if (!target.children.length) target.textContent = "\u5C1A\u65E0\u7F13\u5B58\uFF0C\u8054\u7F51\u9009\u62E9\u8BB0\u5F55\u6216\u65B0\u5EFA\u79BB\u7EBF\u8349\u7A3F\u3002";
  }
  function revokeUrls() {
    for (const url of urls) URL.revokeObjectURL(url);
    urls = [];
  }
  function renderEditor() {
    revokeUrls();
    const item = note();
    element("offline-editor").hidden = !item;
    if (!item) return;
    const readOnly = Boolean(item.base && (item.base.deleted || item.base.data.status !== "draft"));
    element("offline-note-state").textContent = (readOnly ? "\u4E91\u7AEF\u57FA\u51C6\u5DF2\u5B8C\u6210/\u5220\u9664\uFF0C\u4EC5\u53EA\u8BFB\u3002" : "\u53EF\u79BB\u7EBF\u7F16\u8F91\u3002") + (item.base ? " \xB7 \u57FA\u51C6\u4E91\u7AEF\u7248\u672C " + item.base.revision : " \xB7 \u5C1A\u672A\u5728\u4E91\u7AEF\u521B\u5EFA") + " \xB7 \u6B63\u6587\u56FE\u7247\u6807\u8BB0\u4E0D\u8981\u968F\u610F\u5220\u9664\u3002";
    for (const field of fields) {
      element("offline-" + field).value = item.data[field] ?? "";
      element("offline-" + field).disabled = readOnly;
    }
    element("offline-note-form").querySelector("button").disabled = readOnly;
    const conflict = item.conflict;
    element("offline-conflict").hidden = !conflict;
    element("offline-conflict-text").textContent = conflict ? conflict.conflict_fields.map((field) => field + "\n\u672C\u5730\uFF1A" + String(item.data[field] ?? "") + "\n\u4E91\u7AEF\uFF1A" + String(conflict.remote.data[field] ?? "")).join("\n\n") : "";
    const attachments = element("offline-attachments");
    attachments.replaceChildren();
    for (const attachment of item.base?.attachments || item.source_attachments || []) {
      const row = document.createElement("article"), bytes = vault.blobs[attachment.sha256];
      const text = document.createElement("p");
      text.textContent = attachment.filename + " \xB7 " + (bytes ? "\u5DF2\u52A0\u5BC6\u7F13\u5B58" : "\u672A\u7F13\u5B58\u539F\u4EF6\uFF0C\u9700\u8054\u7F51\u4ECE\u539F\u5B9E\u9A8C\u67E5\u770B");
      row.append(text);
      if (bytes) {
        const download = document.createElement("button");
        download.type = "button";
        download.textContent = "\u4E0B\u8F7D\u6B64\u9644\u4EF6";
        download.onclick = () => saveBlob(new Blob([unbase64(bytes)]), attachment.filename);
        row.append(download);
        if (/\.(png|jpe?g|webp)$/i.test(attachment.filename)) {
          const image = document.createElement("img"), extension = attachment.filename.split(".").at(-1).toLowerCase(), url = URL.createObjectURL(new Blob([unbase64(bytes)], { type: extension === "jpg" ? "image/jpeg" : "image/" + extension }));
          urls.push(url);
          image.src = url;
          image.alt = attachment.filename;
          row.append(image);
        }
      }
      attachments.append(row);
    }
  }
  function armIdle() {
    clearTimeout(idle);
    if (vault) idle = setTimeout(() => guarded(lock), 5 * 6e4);
  }
  function showUnlocked() {
    element("offline-locked").hidden = true;
    element("offline-workspace").hidden = false;
    element("offline-account").textContent = "\u4EC5\u540C\u6B65\u5230 " + vault.account.email + " \xB7 " + vault.origin + "\uFF1B\u4E94\u5206\u949F\u65E0\u64CD\u4F5C\u81EA\u52A8\u9501\u5B9A\u3002";
    element("offline-auto").checked = Boolean(vault.auto_sync);
    element("offline-password").value = "";
    element("offline-repeat").value = "";
    renderList();
    renderEditor();
    armIdle();
  }
  async function prepareOffline() {
    if (!("serviceWorker" in navigator)) throw new Error("\u6D4F\u89C8\u5668\u4E0D\u652F\u6301\u79BB\u7EBF\u9875\u9762\uFF1B\u52A0\u5BC6\u5E93\u5DF2\u4FDD\u7559\uFF0C\u4F46\u8BF7\u52FF\u4F9D\u8D56\u65AD\u7F51\u91CD\u5F00\u3002");
    const registration = await navigator.serviceWorker.register("/offline-worker.js", { scope: "/" });
    await Promise.race([navigator.serviceWorker.ready, new Promise((_, reject) => setTimeout(() => reject(new Error("\u79BB\u7EBF\u9875\u9762\u51C6\u5907\u8D85\u65F6\uFF0C\u8BF7\u4FDD\u6301\u8054\u7F51\u540E\u91CD\u8BD5\u3002")), 3e4))]);
    if (registration.waiting) status("\u68C0\u6D4B\u5230\u79BB\u7EBF\u9875\u9762\u66F4\u65B0\u3002\u5148\u4FDD\u5B58\u5E76\u5173\u95ED\u6B64\u7AD9\u6240\u6709\u7A97\u53E3\uFF0C\u518D\u91CD\u65B0\u6253\u5F00\uFF1B\u4E0D\u4F1A\u81EA\u52A8\u5237\u65B0\u4F60\u7684\u8BB0\u5F55\u3002");
  }
  async function onlineIdentity() {
    const result = await request("/api/auth/me");
    if (!result.user?.email_verified) throw new Error("\u8BF7\u5148\u53E6\u5F00\u8054\u7F51\u5E73\u53F0\uFF0C\u7528\u539F\u90AE\u7BB1\u5B8C\u6210\u767B\u5F55\uFF1B\u672C\u673A\u4FEE\u6539\u4ECD\u4FDD\u7559\u3002");
    if (vault && (result.user.id !== vault.account.id || vault.origin !== location.origin)) throw new Error("\u5F53\u524D\u4E91\u7AEF\u8D26\u53F7\u6216\u7AD9\u70B9\u4E0E\u6B64\u5E93\u4E0D\u4E00\u81F4\uFF0C\u62D2\u7EDD\u4E0A\u4F20\uFF1B\u8BF7\u767B\u5F55\u539F\u8D26\u53F7/\u539F\u7AD9\u70B9\u3002");
    window.COLORLENS.token = result.csrf;
    return result.user;
  }
  async function lock() {
    if (busy) return;
    await flush();
    vault = null;
    key = null;
    salt = null;
    selected = null;
    clearTimeout(idle);
    revokeUrls();
    for (const field of fields) element("offline-" + field).value = "";
    element("offline-account").textContent = "";
    element("offline-notes").replaceChildren();
    element("offline-cloud-notes").replaceChildren();
    element("offline-note-state").textContent = "";
    element("offline-editor").hidden = true;
    element("offline-attachments").replaceChildren();
    element("offline-conflict-text").textContent = "";
    element("offline-workspace").hidden = true;
    await lockedState();
    status("\u672C\u673A\u5E93\u5DF2\u9501\u5B9A\u3002\u5BC6\u7801\u548C\u660E\u6587\u4E0D\u6301\u4E45\u4FDD\u5B58\uFF1B\u8BF7\u81EA\u884C\u4FDD\u7BA1\u52A0\u5BC6\u526F\u672C\u3002");
  }
  async function lockedState() {
    const stored = await readVault();
    generation = stored?.generation ?? 0;
    element("offline-locked").hidden = false;
    element("offline-lock-heading").textContent = stored ? "\u89E3\u9501\u672C\u673A\u5E93" : "\u9996\u6B21\u542F\u7528\u672C\u673A\u52A0\u5BC6\u5E93\uFF08\u9700\u5148\u8054\u7F51\u767B\u5F55\uFF09";
    element("offline-repeat-label").hidden = Boolean(stored);
    element("offline-repeat").required = !stored;
    element("offline-consent-label").hidden = Boolean(stored);
    element("offline-consent").required = !stored;
    element("offline-unlock").textContent = stored ? "\u89E3\u9501" : "\u542F\u7528\u5E76\u7F13\u5B58\u79BB\u7EBF\u9875\u9762";
  }
  element("offline-unlock-form").onsubmit = (event) => {
    event.preventDefault();
    guarded(async () => {
      setBusy(true);
      try {
        const stored = await readVault(), password = element("offline-password").value;
        if (stored) {
          const opened = await decryptBytes(stored.envelope, password, purpose, 40 * 1048576);
          vault = validate(JSON.parse(new TextDecoder().decode(opened.bytes)));
          key = opened.key;
          salt = opened.salt;
          generation = stored.generation;
        } else {
          if (password !== element("offline-repeat").value || !element("offline-consent").checked) throw new Error("\u8BF7\u786E\u8BA4\u4E24\u6B21\u5BC6\u7801\u4E00\u81F4\u5E76\u6388\u6743\u672C\u673A\u4FDD\u5B58\u3002");
          const account = await onlineIdentity();
          salt = crypto.getRandomValues(new Uint8Array(16));
          key = await deriveKey(password, salt);
          vault = { schema: "colorlens-offline-data-1", account, origin: location.origin, notes: [], blobs: {}, auto_sync: false };
          generation = 0;
          serial++;
          await persist();
        }
        showUnlocked();
        status("\u5DF2\u89E3\u9501\u3002\u79BB\u7EBF\u5E93\u53EA\u5728\u6B64\u6D4F\u89C8\u5668\uFF1B\u672A\u7F13\u5B58\u9644\u4EF6\u4E0D\u4F1A\u81EA\u52A8\u4E0B\u8F7D\u3002");
        if (navigator.onLine) await prepareOffline();
      } finally {
        setBusy(false);
      }
    });
  };
  element("offline-note-form").oninput = () => {
    const item = note();
    if (!item || busy || item.base && (item.base.deleted || item.base.data.status !== "draft")) return;
    for (const field of fields) item.data[field] = element("offline-" + field).value;
    changed();
  };
  element("offline-note-form").onsubmit = (event) => {
    event.preventDefault();
    guarded(async () => {
      await flush();
      status("\u5DF2\u4FDD\u5B58\u5230\u672C\u673A\u52A0\u5BC6\u5E93\uFF1B\u7B49\u5F85\u8054\u7F51\u540C\u6B65\u3002");
      renderList();
    });
  };
  element("offline-lock").onclick = () => guarded(lock);
  element("offline-new").onclick = () => guarded(async () => {
    await flush();
    const item = { local_id: uid(), base: null, data: { title: "\u672A\u547D\u540D\u79BB\u7EBF\u5B9E\u9A8C", date: new Date(Date.now() + 8 * 36e5).toISOString().slice(0, 10), kind: "general", template: "free", status: "draft", tags: [], event_draft: "", ...Object.fromEntries(fields.filter((field) => !["title", "date"].includes(field)).map((field) => [field, ""])) }, pending_operation: null, conflict: null };
    if (vault.notes.length >= 100) throw new Error("\u672C\u673A\u5E93\u6700\u591A 100 \u4EFD\u8BB0\u5F55\u3002");
    vault.notes.push(item);
    selected = item.local_id;
    changed();
    await flush();
    renderList();
    renderEditor();
    status("\u5DF2\u65B0\u5EFA\u672C\u673A\u8349\u7A3F\uFF0C\u5C1A\u672A\u4E0A\u4F20\u3002");
  });
  element("offline-copy").onclick = () => guarded(async () => {
    await flush();
    const source = note();
    if (!source) return;
    if (vault.notes.length >= 100) throw new Error("\u672C\u673A\u5E93\u6700\u591A 100 \u4EFD\u8BB0\u5F55\u3002");
    const data = { ...structuredClone(source.data), title: source.data.title + "\uFF08\u79BB\u7EBF\u526F\u672C\uFF09", body: (source.data.body || "").replace(/\[\[colorlens-image:[a-f0-9]{32}\]\]/g, "\uFF3B\u56FE\u7247\u4FDD\u7559\u5728\u539F\u8BB0\u5F55/\u672C\u673A\u9644\u4EF6\uFF0C\u672A\u81EA\u52A8\u4E0A\u4F20\u5230\u6B64\u526F\u672C\uFF3D"), status: "draft", template: "free", body_format: void 0, template_binding: void 0, template_values: {}, template_checks: [], event_draft: "" };
    const item = { local_id: uid(), base: null, data, source_attachments: source.base?.attachments || source.source_attachments || [], pending_operation: null, conflict: null };
    vault.notes.push(item);
    selected = item.local_id;
    changed();
    await flush();
    renderList();
    renderEditor();
  });
  element("offline-fetch-list").onclick = () => guarded(async () => {
    setBusy(true);
    try {
      await onlineIdentity();
      const result = await request("/api/notebook/backup-index"), select = element("offline-cloud-notes");
      select.replaceChildren();
      for (const item of result.entries.filter((entry) => !entry.deleted)) {
        const option = document.createElement("option");
        option.value = item.id;
        option.textContent = item.data.title + " \xB7 v" + item.revision;
        select.append(option);
      }
      status("\u4EC5\u5217\u51FA\u8BB0\u5F55\uFF1B\u8BF7\u9009\u62E9\u5E76\u4E3B\u52A8\u7F13\u5B58\u3002");
    } finally {
      setBusy(false);
    }
  });
  element("offline-pin").onclick = () => guarded(async () => {
    setBusy(true);
    try {
      await flush();
      await onlineIdentity();
      const id = element("offline-cloud-notes").value;
      if (!id) throw new Error("\u8BF7\u5148\u8BFB\u53D6\u5E76\u9009\u62E9\u4E91\u7AEF\u8BB0\u5F55\u3002");
      const entry = await request("/api/notebook/entry/" + id), existing = vault.notes.find((item2) => item2.base?.id === entry.id);
      if (existing && pending(existing)) throw new Error("\u6B64\u8BB0\u5F55\u6709\u672C\u5730\u4FEE\u6539\uFF0C\u4E0D\u80FD\u88AB\u91CD\u65B0\u7F13\u5B58\u8986\u76D6\uFF1B\u8BF7\u5148\u540C\u6B65\u6216\u53E6\u5B58\u526F\u672C\u3002");
      if (!existing && vault.notes.length >= 100) throw new Error("\u672C\u673A\u5E93\u6700\u591A 100 \u4EFD\u8BB0\u5F55\u3002");
      const downloaded = {};
      if (element("offline-cache-files").checked) {
        if (entry.attachments.reduce((sum, item2) => sum + item2.size, 0) > 30 * 1048576) throw new Error("\u672C\u6B21\u9644\u4EF6\u5408\u8BA1\u8D85\u8FC7 30 MB\uFF0C\u8BF7\u51CF\u5C11\u7F13\u5B58\u8303\u56F4\u3002");
        for (const attachment of entry.attachments) {
          if (vault.blobs[attachment.sha256]) continue;
          const bytes = await getBytes(attachment.id);
          if (bytes.length !== attachment.size || await sha(bytes) !== attachment.sha256) throw new Error("\u539F\u9644\u4EF6\u6821\u9A8C\u5931\u8D25\uFF0C\u672A\u66FF\u6362\u7F13\u5B58\u3002");
          downloaded[attachment.sha256] = base64(bytes);
        }
      }
      const item = { local_id: existing?.local_id || uid(), base: entry, data: structuredClone(entry.data), pending_operation: null, conflict: null }, notes = existing ? vault.notes.map((value) => value === existing ? item : value) : [...vault.notes, item], candidate = { ...vault, notes, blobs: { ...vault.blobs, ...downloaded } };
      if (encoder.encode(JSON.stringify(candidate)).length > 40 * 1048576) throw new Error("\u672C\u6B21\u7F13\u5B58\u4F1A\u8D85\u51FA\u672C\u673A\u5E93 40 MB\uFF0C\u539F\u5E93\u672A\u6539\u53D8\u3002\u8BF7\u51CF\u5C11\u8BB0\u5F55\u6216\u4E0D\u52FE\u9009\u9644\u4EF6\u3002");
      vault = candidate;
      selected = item.local_id;
      changed();
      await flush();
      renderList();
      renderEditor();
      status("\u8BB0\u5F55\u5DF2\u52A0\u5BC6\u7F13\u5B58\u3002\u6CA1\u6709\u52FE\u9009\u7684\u539F\u4EF6\u4E0D\u4F1A\u4E0B\u8F7D\uFF1B\u73B0\u5728\u53EF\u65AD\u7F51\u4F7F\u7528\u3002");
    } finally {
      setBusy(false);
    }
  });
  element("offline-unpin").onclick = () => guarded(async () => {
    const item = note();
    if (!item || busy) return;
    const description = pending(item) ? "\u6B64\u8BB0\u5F55\u542B\u672A\u540C\u6B65\u4FEE\u6539\u3002\u79FB\u51FA\u524D\u53EF\u5BFC\u51FA\u52A0\u5BC6\u526F\u672C\u3002" : "\u786E\u8BA4\u540E\uFF0C\u6B64\u8BB0\u5F55\u5C06\u4ECE\u672C\u673A\u52A0\u5BC6\u5E93\u79FB\u51FA\u3002";
    if (!await confirmAction("\u79FB\u51FA\u672C\u673A\u5E93", description) || busy || note() !== item) return;
    await flush();
    if (busy || note() !== item) return;
    vault.notes = vault.notes.filter((value) => value !== item);
    const used = new Set(vault.notes.flatMap((value) => (value.base?.attachments || value.source_attachments || []).map((attachment) => attachment.sha256)));
    for (const digest of Object.keys(vault.blobs)) if (!used.has(digest)) delete vault.blobs[digest];
    selected = null;
    changed();
    await flush();
    renderList();
    renderEditor();
    status("\u8BB0\u5F55\u5DF2\u79FB\u51FA\u672C\u673A\u52A0\u5BC6\u5E93\u3002");
  });
  async function sync() {
    if (!vault || busy) return;
    setBusy(true);
    try {
      await flush();
      await onlineIdentity();
      let synchronized = 0;
      for (const item of vault.notes) {
        if (!pending(item) || item.conflict) continue;
        if (item.base && (item.base.deleted || item.base.data.status !== "draft")) continue;
        if (!item.pending_operation) {
          item.pending_operation = { operation_id: item.base ? uid() : item.local_id, entry_id: item.base?.id ?? null, base_revision: item.base?.revision ?? 0, data: structuredClone(item.data) };
          serial++;
          dirty = true;
          await persist();
        }
        const operation = item.pending_operation;
        let result;
        try {
          result = await request("/api/sync/apply", operation, { signal: AbortSignal.timeout(2e4) });
        } catch (error) {
          if (error.detail?.conflict_fields && error.detail.remote) {
            item.conflict = error.detail;
            serial++;
            dirty = true;
            await persist();
            continue;
          }
          throw error;
        }
        const unchanged = sameValue(item.data, operation.data);
        if (unchanged && result.replayed) result.entry = await request("/api/notebook/entry/" + result.entry.id);
        item.base = result.entry;
        if (unchanged) item.data = structuredClone(result.entry.data);
        item.pending_operation = null;
        item.conflict = null;
        serial++;
        dirty = true;
        await persist();
        synchronized++;
      }
      renderList();
      renderEditor();
      status(`\u5DF2\u786E\u8BA4\u540C\u6B65 ${synchronized} \u4EFD\uFF1B${vault.notes.filter((item) => item.conflict).length} \u4EFD\u5F85\u5904\u7406\u51B2\u7A81\u3002\u4E0D\u4F1A\u8986\u76D6\u540C\u5B57\u6BB5\u51B2\u7A81\u6216\u7ED5\u8FC7\u5B8C\u6210\u9501\u5B9A\u3002`);
    } finally {
      setBusy(false);
    }
  }
  element("offline-sync").onclick = () => guarded(sync);
  element("offline-auto").onchange = () => {
    vault.auto_sync = element("offline-auto").checked;
    changed();
  };
  window.addEventListener("online", () => {
    if (vault?.auto_sync) guarded(sync);
  });
  function resolveConflict(remoteChoice) {
    const item = note();
    if (!item?.conflict) return;
    const remote = item.conflict.remote, merged = mergeFields(item.base?.data || {}, item.data, remote.data, Object.keys(item.data));
    if (remoteChoice) for (const field of item.conflict.conflict_fields) merged.data[field] = remote.data[field];
    item.base = remote;
    item.data = merged.data;
    item.conflict = null;
    item.pending_operation = null;
    changed();
    renderList();
    renderEditor();
    status("\u51B2\u7A81\u9009\u62E9\u5DF2\u4FDD\u7559\u672C\u673A\uFF0C\u9700\u518D\u6B21\u540C\u6B65\u540E\u624D\u5199\u5165\u4E91\u7AEF\u3002");
  }
  element("offline-use-remote").onclick = () => guarded(() => resolveConflict(true));
  element("offline-keep-local").onclick = () => guarded(async () => {
    const item = note(), conflict = item?.conflict;
    if (busy || !conflict) return;
    if (await confirmAction("\u4FDD\u7559\u672C\u5730\u6587\u5B57", "\u7528\u521A\u67E5\u770B\u7684\u4E91\u7AEF\u7248\u672C\u4F5C\u4E3A\u65B0\u57FA\u51C6\u3002\u4E0B\u6B21\u540C\u6B65\u65F6\u4F1A\u91CD\u65B0\u68C0\u67E5\u5E76\u53D1\u4FEE\u6539\u3002") && !busy && note() === item && item.conflict === conflict) resolveConflict(false);
  });
  element("offline-export").onclick = () => guarded(async () => {
    const envelope = await encryptBytes(encoder.encode(JSON.stringify(vault)), key, salt, purpose);
    saveBlob(new Blob([JSON.stringify(envelope)], { type: "application/json" }), "ColorLens-offline-" + (/* @__PURE__ */ new Date()).toISOString().slice(0, 10) + ".clvault");
    status("\u5DF2\u4E3B\u52A8\u5BFC\u51FA\u52A0\u5BC6\u526F\u672C\u3002\u8BF7\u53E6\u884C\u4FDD\u5B58\u5BC6\u7801\uFF1B\u672C\u526F\u672C\u4E0D\u7B49\u4E8E\u5168\u5E73\u53F0\u5907\u4EFD\u3002");
  });
  element("offline-import").onchange = () => guarded(async () => {
    if (await readVault()) throw new Error("\u672C\u673A\u5DF2\u6709\u79BB\u7EBF\u5E93\u3002\u8BF7\u5148\u89E3\u9501\u5E76\u5BFC\u51FA\uFF0C\u4E0D\u80FD\u76F4\u63A5\u8986\u76D6\u3002");
    const file = element("offline-import").files[0];
    if (!file) return;
    if (file.size > 56 * 1048576) throw new Error("\u79BB\u7EBF\u526F\u672C\u8FC7\u5927\u3002");
    const envelope = JSON.parse(await file.text()), opened = await decryptBytes(envelope, element("offline-password").value, purpose, 40 * 1048576), imported = validate(JSON.parse(new TextDecoder().decode(opened.bytes)));
    generation = await writeVault(envelope, 0);
    vault = imported;
    key = opened.key;
    salt = opened.salt;
    showUnlocked();
    status("\u5DF2\u5728\u672C\u673A\u6062\u590D\u52A0\u5BC6\u5E93\uFF0C\u672A\u4E0A\u4F20\u3002\u53EA\u6709\u539F\u7AD9\u70B9/\u539F\u8D26\u53F7\u624D\u80FD\u540C\u6B65\u3002");
    if (navigator.onLine) await prepareOffline();
  });
  element("offline-delete").onclick = () => guarded(async () => {
    const field = element("offline-delete-confirm");
    if (field.value !== "\u5220\u9664\u672C\u673A\u79BB\u7EBF\u5E93") throw new Error("\u8BF7\u5148\u8F93\u5165\u201C\u5220\u9664\u672C\u673A\u79BB\u7EBF\u5E93\u201D\u3002");
    if (busy) return;
    const expectedGeneration = generation;
    if (!await confirmAction("\u6E05\u9664\u672C\u673A\u79BB\u7EBF\u5E93", "\u786E\u8BA4\u540E\u5C06\u6C38\u4E45\u6E05\u9664\u6B64\u6D4F\u89C8\u5668\u7684\u52A0\u5BC6\u5E93\uFF0C\u5305\u62EC\u5176\u4E2D\u672A\u540C\u6B65\u7684\u4FEE\u6539\u3002") || busy || generation !== expectedGeneration) return;
    if (vault) await lock();
    await deleteVault(expectedGeneration);
    field.value = "";
    await lockedState();
    status("\u672C\u673A\u52A0\u5BC6\u5E93\u5DF2\u6E05\u9664\uFF0C\u4E91\u7AEF\u8D44\u6599\u6CA1\u6709\u5220\u9664\u3002");
  });
  document.addEventListener("pointerdown", armIdle);
  document.addEventListener("keydown", armIdle);
  window.addEventListener("beforeunload", (event) => {
    if (dirty || busy) {
      event.preventDefault();
      event.returnValue = "";
    }
  });
  guarded(lockedState);
})();
