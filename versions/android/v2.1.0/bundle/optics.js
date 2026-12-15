(() => {
  // work/optics/and/engine/src/common.mjs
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

  // work/optics/and/engine/src/roi-geometry.mjs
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
          for (let column = left; column < right; column++) {
            const pixel = row * frame.w + column;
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

  // work/optics/and/engine/src/photo.mjs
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
        const column = position % sampleWidth, row = Math.floor(position / sampleWidth);
        const leftPixel = column && (!mask || mask[position - 1]) ? position - 1 : position;
        const rightPixel = column < sampleWidth - 1 && (!mask || mask[position + 1]) ? position + 1 : position;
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

  // work/optics/and/engine/web/transport.mjs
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
  async function uploadFile(entry, filename, bytes, onProgress) {
    const ticket = await request("/api/files/begin", { id: entry.id, revision: entry.revision, filename, size: bytes.length, sha256: await sha(bytes) });
    try {
      onProgress?.(0, bytes.length, ticket.id);
      for (let position = 0; position < ticket.chunks; position++) {
        const end = Math.min((position + 1) * 786432, bytes.length);
        await request("/api/files/chunk", { upload_id: ticket.id, position, data: base64(bytes.subarray(position * 786432, end)) });
        onProgress?.(end, bytes.length, ticket.id);
      }
      const result = await request("/api/files/finish", { upload_id: ticket.id, revision: entry.revision });
      return { entry: result, file: result.attachments.find((item) => item.id === ticket.id) };
    } catch (error) {
      await request("/api/files/cancel", { upload_id: ticket.id }).catch(() => {
      });
      throw error;
    }
  }
  function saveBlob(blob, filename) {
    const url = URL.createObjectURL(blob), link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 6e4);
  }

  // work/optics/and/engine/third-party/qr.mjs
  var qr_default = null;

  // work/optics/and/engine/web/optics.mjs
  var mobile = Boolean(window.LensLink);
  var serial = 0;
  var pending = /* @__PURE__ */ new Map();
  window.lensReply = (id, error, value) => {
    const task = pending.get(id);
    if (!task) return;
    pending.delete(id);
    clearTimeout(task.timer);
    error ? task.reject(Error(error)) : task.resolve(value);
  };
  async function call(command, data = {}) {
    if (!mobile) {
      const value = await window.desktopLab.optics(command, data);
      if (value?.errorMessage) throw Error(value.errorMessage);
      return value;
    }
    return new Promise((resolve, reject) => {
      const id = ++serial;
      const timer = setTimeout(() => window.lensReply(id, "\u64CD\u4F5C\u8D85\u65F6\uFF0C\u8BF7\u91CD\u65B0\u5C1D\u8BD5\u3002"), ["scan", "devices", "movieOpen"].includes(command) ? 18e4 : command === "movieFrame" ? 3e4 : 12e3);
      pending.set(id, { resolve, reject, timer });
      LensLink.dispatch(id, command, JSON.stringify(data));
    });
  }
  var make = (tag, text, cls) => {
    const item = document.createElement(tag);
    if (text) item.textContent = text;
    if (cls) item.className = cls;
    return item;
  };
  var now = (ms) => new Date(ms).toLocaleTimeString("zh-CN", { hour12: false });
  var mmss = (s) => Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
  var clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  var date = () => {
    const d = /* @__PURE__ */ new Date();
    return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
  };
  var modes = { live: "\u5B9E\u65F6\u9884\u89C8", hold: "\u51BB\u7ED3\u5E27", file: "\u672C\u673A\u7167\u7247", movie: "\u5F55\u50CF\u53D6\u5E27" };
  function launch() {
    const nav = document.getElementById("nav-optics");
    if (!nav) return;
    const win = make("dialog");
    win.id = "lens";
    win.setAttribute("aria-labelledby", "ls-title");
    const btn = (id, text, cls = "") => `<button type="button" id="ls-${id}" class="${cls}">${text}</button>`;
    const row = (id, label) => `<button type="button" id="ls-${id}" class="sample"><span class="swatch">${id.toUpperCase()}</span><span><b>${label}</b><span class="rgb">RGB\u3000\u2014</span><span class="lab">Lab\u3000\u2014</span></span></button>`;
    const connect = mobile ? `
    <p>\u6253\u5F00\u7535\u8111\u7AEF\u300C\u773C\u955C\u91C7\u96C6\u300D\uFF0C\u542F\u52A8\u63A5\u6536\u5E76\u663E\u793A\u914D\u5BF9\u7801\u3002\u4E24\u53F0\u8BBE\u5907\u9700\u8FDE\u63A5\u540C\u4E00\u53EF\u4FE1\u7F51\u7EDC\u3002</p>
    <div class="line">${btn("scan", "\u626B\u63CF\u7535\u8111\u914D\u5BF9\u7801", "go")}${btn("leave", "\u65AD\u5F00\u8FDE\u63A5", "danger")}</div>
    <details id="ls-manual"><summary>\u624B\u52A8\u7C98\u8D34\u914D\u5BF9\u7801</summary><div class="line"><input type="password" autocomplete="off" id="ls-code" placeholder="\u7C98\u8D34\u672C\u6B21\u914D\u5BF9\u7801" maxlength="190" aria-label="\u914D\u5BF9\u7801">${btn("pair", "\u8FDE\u63A5")}</div></details>
    <section><h3>\u773C\u955C\u4E0E\u624B\u673A</h3><div class="line">${btn("devices", "\u67E5\u770B\u5DF2\u914D\u5BF9\u8BBE\u5907")}${btn("bt", "\u84DD\u7259\u8BBE\u7F6E")}</div>
    <select id="ls-device" aria-label="\u6838\u5BF9\u84DD\u7259\u8BBE\u5907" hidden></select><p>\u84DD\u7259\u5217\u8868\u4EC5\u7528\u4E8E\u6838\u5BF9\u8BBE\u5907\u3002\u8BF7\u5728\u5C0F\u7C73\u773C\u955C App \u786E\u8BA4\u8FDE\u63A5\u5E76\u542F\u505C\u76F4\u64AD\u3002</p></section>
    ${btn("handoff", "\u590D\u5236\u63A8\u6D41\u5730\u5740\u5E76\u6253\u5F00\u5C0F\u7C73\u773C\u955C", "go wide")}` : `
    <div id="ls-net"><p>\u9009\u62E9\u4E0E\u624B\u673A\u540C\u4E00\u5C40\u57DF\u7F51\u7684\u7F51\u5361\u3002\u4EC5\u5728\u53EF\u4FE1\u7684\u4E13\u7528\u7F51\u7EDC\u4E2D\u63A5\u6536\u3002</p>
      <div class="line"><select id="ls-address" aria-label="\u672C\u673A\u7F51\u5361"></select>${btn("refresh", "\u5237\u65B0")}</div>${btn("start", "\u542F\u52A8\u63A5\u6536", "go wide")}</div>
    <div id="ls-receive" hidden><div class="line">${btn("invite", "\u663E\u793A\u914D\u5BF9\u7801", "go")}${btn("revoke", "\u64A4\u9500\u914D\u5BF9")}${btn("stop", "\u505C\u6B62\u63A5\u6536", "danger")}</div>
     <div id="ls-invitation" hidden><canvas id="ls-qr" aria-label="\u4EC5\u4F9B\u672C\u6B21\u624B\u673A\u8FDE\u63A5\u7684\u4E8C\u7EF4\u7801"></canvas><p id="ls-expiry"></p>${btn("copyPair", "\u590D\u5236\u914D\u5BF9\u7801")}</div>
     <p>\u624B\u673A\u6253\u5F00\u300C\u66F4\u591A \u2192 \u773C\u955C\u91C7\u96C6\u300D\u626B\u7801\u3002\u4E5F\u53EF\u4EE5\u76F4\u63A5\u5C06\u672C\u6B21\u63A8\u6D41\u5730\u5740\u4EA4\u7ED9\u5B98\u65B9 App\u3002</p>${btn("copy", "\u590D\u5236\u63A8\u6D41\u5730\u5740", "wide")}</div>`;
    const recording = mobile ? `<h3>\u7535\u8111\u7AEF\u5F55\u50CF</h3><p id="ls-permission">\u914D\u5BF9\u540E\uFF0C\u8BF7\u5728\u7535\u8111\u300C\u5F55\u50CF\u300D\u9875\u5141\u8BB8\u624B\u673A\u63A7\u5236\u9759\u97F3\u5F55\u50CF\u3002</p><div class="line">${btn("remote", "\u5F00\u59CB\u9759\u97F3\u5F55\u50CF", "go")}${btn("remoteEnd", "\u7ED3\u675F\u5F55\u50CF", "danger")}</div><p>\u624B\u673A\u53D1\u8D77\u7684\u7247\u6BB5\u4FDD\u5B58\u5230\u7535\u8111\u5F55\u50CF\u6536\u4EF6\u7BB1\u3002\u65AD\u5F00\u624B\u673A\u540E\u7535\u8111\u53EF\u7EE7\u7EED\u5F55\u50CF\uFF0C\u7ED3\u675F\u524D\u8BF7\u68C0\u67E5\u7535\u8111\u72B6\u6001\u3002</p>` : `
   <h3>\u4FDD\u5B58\u5230\u7535\u8111</h3><p>\u5728\u5F55\u50CF\u5E93\u9009\u62E9\u5B9E\u9A8C\u6216\u6536\u4EF6\u7BB1\u3002\u5F55\u50CF\u5355\u72EC\u5B58\u50A8\uFF0C\u8BF7\u53E6\u884C\u5BFC\u51FA\u5907\u4EFD\u3002</p><label id="ls-permit"><input id="ls-authorize" type="checkbox">\u5141\u8BB8\u672C\u6B21\u914D\u5BF9\u624B\u673A\u53D1\u8D77\u9759\u97F3\u5F55\u50CF</label>
   <label><input id="ls-audio" type="checkbox">\u5F55\u5165\u773C\u955C\u58F0\u97F3</label><label><input id="ls-split" type="checkbox" checked>\u81EA\u52A8\u7EED\u5F55\u4E0B\u4E00\u6BB5</label>
   <div class="line">${btn("record", "\u5F00\u59CB\u5F55\u50CF", "go")}${btn("finish", "\u7ED3\u675F\u5E76\u4FDD\u5B58", "danger")}</div>
   <p>\u5355\u6BB5\u6700\u957F 30 \u5206\u949F\u6216 512 MB\u3002\u5F55\u50CF\u5E93\u4E0A\u9650 4 GB\uFF0C\u63A5\u6536\u6700\u957F 2 \u5C0F\u65F6\u3002</p>
   <section><h3>\u5F55\u50CF\u5E93</h3><select id="ls-collection" aria-label="\u5F55\u50CF\u5F52\u5C5E"></select><div id="ls-clips"></div></section>
   <section><h3>\u8BED\u97F3\u6458\u8BB0</h3><p>\u4ECE\u76F4\u64AD\u97F3\u8F68\u8BFB\u53D6\u666E\u901A\u8BDD\uFF0C\u5728\u7535\u8111\u4E0A\u8F6C\u4E3A\u6587\u5B57\u3002\u6821\u5BF9\u540E\u53EF\u968F\u51BB\u7ED3\u5E27\u5F52\u6863\u3002</p>
   <div class="line">${btn("speech", "\u542C\u5199 6 \u79D2")}${btn("long", "\u542C\u5199 30 \u79D2")}${btn("cancelVoice", "\u53D6\u6D88\u542C\u5199")}</div><p id="ls-progress"></p></section>`;
    win.innerHTML = `<div class="ls-head"><span class="ls-mark"><svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round"><path d="M3 18 6 8q1-3 4-2M29 18 26 8q-1-3-4-2M13 18q3-3 6 0"/><circle cx="8" cy="19" r="5"/><circle cx="24" cy="19" r="5"/></svg></span><h2 id="ls-title">\u773C\u955C\u91C7\u96C6</h2><span id="ls-status"></span>${btn("exit", "\u8FD4\u56DE", "close-dialog")}</div>
 <div class="ls-body"><div class="viewer">
 <div class="ls-preview"><div id="ls-empty"><svg viewBox="0 0 168 92" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M1 22V1H22 M146 1h21v21M1 70v21h21M146 91h21V70"/><path d="M43 54l8-27q2-6 12-5M125 54l-8-27q-2-6-12-5M76 52q8-6 16 0" stroke-width="3"/><rect x="42" y="43" width="34" height="23" rx="10" stroke-width="3"/><rect x="92" y="43" width="34" height="23" rx="10" stroke-width="3"/></svg>
 <strong id="ls-wait"></strong><span id="ls-hint"></span></div>
 <div id="ls-image" hidden><canvas id="ls-frame" tabindex="0" aria-label="\u70B9\u51FB\u753B\u9762\u5B9A\u4F4D\uFF0C\u65B9\u5411\u952E\u5FAE\u8C03"></canvas><i id="ls-boxa">A</i><i id="ls-boxb">B</i></div>
 <div class="ls-tag" id="ls-rec" hidden></div><span id="ls-static" hidden></span>${btn("zoom", "\u653E\u5927 2\xD7")}</div>
 <div class="ls-meta"><strong id="ls-source">\u7B49\u5F85\u56FE\u50CF</strong><span id="ls-meta"></span></div>
 <div class="line actions">${btn("freeze", "\u51BB\u7ED3\u5F53\u524D\u5E27", "go")}${btn("load", "\u5BFC\u5165\u7167\u7247")}${btn("send", "\u8F6C\u5230\u663E\u8272\u5206\u6790")}<input type="file" id="ls-input" hidden accept="image/jpeg,image/png,image/webp"></div>
 <div class="line" id="ls-shared" hidden>${btn("pin", "\u5171\u4EAB\u5B9A\u683C")}${btn("getPin", "\u53D6\u540C\u4E00\u5E27")}</div>
 <p id="ls-tip">\u76F4\u64AD\u753B\u9762\u7ECF\u8FC7\u538B\u7F29\u3002\u5EFA\u8BAE\u56FA\u5B9A\u673A\u4F4D\u548C\u5149\u6E90\uFF0C\u4F7F\u7528\u9AD8\u6E05\u539F\u56FE\u590D\u6838\u3002</p>
 <div id="ls-banner" role="status" hidden></div>
 </div><div class="ls-aside"><div class="ls-tabs">${btn("connect", "\u8FDE\u63A5")}${btn("observe", "\u6D4B\u8272")}${btn("archive", "\u5F52\u6863")}${btn("video", "\u5F55\u50CF")}</div>
 <div class="ls-panels"><div id="ls-p-connect"><h3 id="ls-peer">\u8FDE\u63A5\u5DE5\u4F5C\u53F0</h3>${connect}
 <details><summary>\u5982\u4F55\u5F00\u59CB\u548C\u7ED3\u675F\u76F4\u64AD</summary><p>1\u3000\u7535\u8111\u542F\u52A8\u63A5\u6536\uFF0C\u624B\u673A\u914D\u5BF9\u3002\u914D\u5BF9\u7801\u4EC5\u80FD\u4F7F\u7528\u4E00\u6B21\uFF0C\u6709\u6548\u671F 2 \u5206\u949F\u3002</p><p>2\u3000\u590D\u5236\u5730\u5740\uFF0C\u5728\u5C0F\u7C73\u773C\u955C App \u7684\u81EA\u5B9A\u4E49 RTMP \u76F4\u64AD\u8BBE\u7F6E\u4E2D\u7C98\u8D34\u5B8C\u6574\u5730\u5740\u5E76\u5F00\u64AD\u3002\u8BF7\u52FF\u5916\u4F20\u6216\u4FDD\u7559\u526A\u8D34\u677F\u5185\u5BB9\u3002</p><p>3\u3000\u68C0\u67E5\u662F\u5426\u6536\u5230\u753B\u9762\u3002\u82E5\u4E00\u76F4\u7B49\u5F85\uFF0C\u8BF7\u786E\u8BA4\u8BBE\u5907\u5728\u540C\u4E00\u7F51\u6BB5\u3001\u8DEF\u7531\u5668\u5141\u8BB8\u8BBE\u5907\u4E92\u8BBF\u3001\u4E13\u7528\u7F51\u7EDC\u5141\u8BB8\u63A5\u6536\u7AEF\u53E3 1935 \u548C\u914D\u5BF9\u7AEF\u53E3 45847\u3002</p><p>4\u3000\u7ED3\u675F\u5F55\u50CF\u540E\u5728\u5B98\u65B9 App \u505C\u64AD\uFF0C\u518D\u5728\u7535\u8111\u505C\u6B62\u63A5\u6536\u3002\u65AD\u5F00\u624B\u673A\u914D\u5BF9\u4E0D\u4F1A\u4F7F\u5DF2\u590D\u5236\u7684\u63A8\u6D41\u5730\u5740\u5931\u6548\u3002</p></details></div>
 <div id="ls-p-observe" hidden><div class="ls-reading"><div><small>\u540C\u5E27\u8272\u5DEE \xB7 \u0394E00</small><strong id="ls-de">\u2014</strong></div><div><small>\u6B63\u65B9\u5F62\u8FB9\u957F</small><select id="ls-size" aria-label="\u91C7\u6837\u8FB9\u957F">${[9, 17, 25, 41, 65].map((x) => `<option ${x === 25 ? "selected" : ""} value="${x}">${x} px</option>`).join("")}</select></div></div>
 ${row("a", "\u6837\u672C")}${row("b", "\u53C2\u7167")}<p id="ls-point">\u9009\u62E9\u6837\u672C\u6216\u53C2\u7167\uFF0C\u518D\u8F7B\u70B9\u753B\u9762\u3002\u8BFB\u6570\u53D6\u533A\u57DF\u4E2D\u4F4D\u6570\u3002</p>
 <div class="line" id="ls-nudge" hidden><span>\u5FAE\u8C03 1 px</span>${btn("left", "\u2190")}${btn("up", "\u2191")}${btn("down", "\u2193")}${btn("right", "\u2192")}</div>
 <p id="ls-warn" hidden></p>
 <section><h3>\u8272\u5DEE\u8D8B\u52BF <span id="ls-count">0 \u70B9</span></h3><canvas id="ls-plot" width="620" height="128" aria-label="\u6309\u65F6\u95F4\u7ED8\u5236\u7684\u8272\u5DEE\u6298\u7EBF\u56FE"></canvas>
 <div class="line"><select id="ls-period" aria-label="\u95F4\u9694\u79D2\u6570"><option value="1">\u6BCF\u79D2</option><option value="5">5 \u79D2</option><option value="10">10 \u79D2</option><option value="30">30 \u79D2</option></select>${btn("trend", "\u5F00\u59CB\u91C7\u6837")}${btn("csv", "\u5BFC\u51FA CSV")}${btn("reset", "\u6E05\u7A7A")}</div><p>\u4EC5\u4F9B\u540C\u56FE\u76F8\u5BF9\u6BD4\u8F83\u3002\u66F2\u7EBF\u8BB0\u5F55\u5F53\u524D\u91C7\u6837\u4F4D\u7F6E\u7684\u53D8\u5316\uFF0C\u4E0D\u80FD\u66FF\u4EE3\u4EEA\u5668\u8BFB\u6570\u3002</p></section></div>
 <div id="ls-p-archive" hidden><h3>\u4FDD\u5B58\u5230\u672C\u673A\u5B9E\u9A8C</h3><p>\u9009\u62E9\u8349\u7A3F\u6216\u65B0\u5EFA\u5B9E\u9A8C\u3002\u53CC\u7AEF\u5B9E\u9A8C\u5E93\u5404\u81EA\u4FDD\u5B58\uFF0C\u914D\u5BF9\u4E0D\u4F1A\u540C\u6B65\u7B14\u8BB0\u3002</p>
 <input type="search" id="ls-search" placeholder="\u6309\u6807\u9898\u641C\u7D22\u5B9E\u9A8C" aria-label="\u641C\u7D22\u5B9E\u9A8C"><select id="ls-entry" aria-label="\u9009\u62E9\u5B9E\u9A8C"></select>
 <div class="line"><input id="ls-name" maxlength="80" placeholder="\u65B0\u5B9E\u9A8C\u540D\u79F0" aria-label="\u65B0\u5B9E\u9A8C\u540D\u79F0">${btn("new", "\u65B0\u5EFA")}</div>
 <section><h3>\u89C2\u5BDF\u8BB0\u5F55</h3><textarea id="ls-note" placeholder="\u586B\u5199\u6837\u672C\u3001\u65F6\u95F4\u70B9\u3001\u5149\u6E90\u6216\u6821\u5BF9\u8BED\u97F3\u6458\u8BB0" maxlength="4000"></textarea>
 <p id="ls-savehint">\u51BB\u7ED3\u753B\u9762\u6216\u5BFC\u5165\u7167\u7247\u540E\uFF0C\u4FDD\u5B58\u56FE\u50CF\u3001\u533A\u57DF\u8BFB\u6570\u4E0E\u65F6\u5E8F\u6570\u636E\u3002</p>${btn("save", "\u4FDD\u5B58\u56FE\u50CF\u548C\u8BFB\u6570", "go wide")}${btn("view", "\u67E5\u770B\u5B9E\u9A8C\u7B14\u8BB0", "wide")}</section></div>
 <div id="ls-p-video" hidden><details id="ls-playback"><summary>\u4ECE\u672C\u673A\u89C6\u9891\u4E2D\u53D6\u5E27</summary>
   <p>\u9009\u62E9\u4FDD\u5B58\u5728\u672C\u673A\u7684\u773C\u955C\u5F55\u50CF\uFF0C\u5728\u64AD\u653E\u5668\u4E2D\u5B9A\u4F4D\u5230\u9700\u8981\u6BD4\u8F83\u7684\u753B\u9762\u3002\u539F\u59CB\u89C6\u9891\u7559\u5728\u539F\u5904\u3002</p>
   ${btn("chooseVideo", "\u9009\u62E9\u89C6\u9891", "wide")}<input id="ls-film" type="file" hidden accept="video/mp4,video/webm,video/quicktime">
   <div id="ls-localFilm" hidden><video id="ls-movie" preload="auto" playsinline muted controls controlslist="nodownload noremoteplayback"></video>
   <div id="ls-vstrip" hidden><img id="ls-still" alt="\u5F55\u50CF\u5B9A\u4F4D\u753B\u9762"><input type="range" min="0" step="1" id="ls-slider" aria-label="\u5F55\u50CF\u4F4D\u7F6E"><p>\u62D6\u52A8\u5B9A\u4F4D\uFF0C\u677E\u624B\u540E\u66F4\u65B0\u753B\u9762\u3002\u53D6\u6700\u8FD1\u53EF\u89E3\u7801\u5E27\uFF0C\u6700\u957F\u8FB9\u4E0D\u8D85\u8FC7 1920 px\u3002</p></div>
   <div class="line">${btn("earlier", "\u22120.2 \u79D2")}${btn("later", "+0.2 \u79D2")}${btn("take", "\u53D6\u5F53\u524D\u5E27", "go")}</div>
   <p id="ls-duration"></p>${btn("unload", "\u5173\u95ED\u89C6\u9891", "wide")}</div></details><section>${recording}</section></div></div></div></div>`;
    document.body.append(win);
    const el = (id) => win.querySelector("#ls-" + id), book = () => window.ColorLensNotebook;
    const allowed = ["connect", "observe", "archive", "video"];
    const visible = (key, f) => el(key).hidden = !f;
    const enable = (key, f) => {
      if (el(key)) el(key).disabled = !f;
    };
    let zoom = 1, pane = "connect", selected = "a", spots = { a: [0.35, 0.5], b: [0.65, 0.5] }, current = null, readings = null, held = false, loop = null, stamp = 0, until = 0, decoded = 0, sampleAt = 0, trend = false, rows = [], status = {}, source = "", flashTimer, inviting = false;
    let receiving = false, measureAt = 0, seq = 0, savePending = false, activeEntry = "", going = false, archiveId = "", lookup = 0, hadFrame = false, unfiled = false;
    const frame = el("frame"), ctx = frame.getContext("2d", { willReadFrequently: true }), plot = el("plot");
    function alertUser(message, bad = false, ms = 5800) {
      clearTimeout(flashTimer);
      el("banner").textContent = message;
      el("banner").classList.toggle("bad", bad);
      visible("banner", true);
      flashTimer = setTimeout(() => visible("banner", false), ms);
    }
    let savedRows = 0, noteSaved = "", videoVersion = 0, clipRequest = 0, showing = false;
    const hasDraft = () => savePending || showing || unfiled || rows.length > savedRows || el("note").value !== noteSaved;
    if (!mobile) window.addEventListener("beforeunload", (event) => {
      if (hasDraft()) {
        event.preventDefault();
        event.returnValue = "";
      }
    });
    const fail = (e) => alertUser(e.message || "\u672C\u6B21\u64CD\u4F5C\u6CA1\u6709\u5B8C\u6210\uFF0C\u8BF7\u91CD\u8BD5\u3002", true, 9e3);
    function on(name, fn) {
      const b = el(name);
      if (!b) return;
      b.onclick = async () => {
        const replace = ["load", "take", "pin", "getPin", "freeze", "send", "view", "save"].includes(name);
        if (b.dataset.busy || !win.open || replace && (showing || savePending)) return;
        b.dataset.busy = "1";
        if (replace) showing = true;
        try {
          await fn();
        } catch (e) {
          fail(e);
        } finally {
          delete b.dataset.busy;
          if (replace) showing = false;
        }
      };
    }
    function ask(title, copy, confirm = "\u7EE7\u7EED") {
      return new Promise((resolve) => {
        const q = make("dialog");
        q.className = "ls-question";
        const no = make("button", "\u53D6\u6D88", "close-dialog"), yes = make("button", confirm, "go");
        q.append(make("h3", title), make("p", copy), no, yes);
        document.body.append(q);
        no.onclick = () => q.close();
        yes.onclick = () => q.close("ok");
        q.onclose = () => {
          q.remove();
          resolve(q.returnValue === "ok");
        };
        q.showModal();
      });
    }
    function tab(next) {
      if (next !== pane) visible("banner", false);
      if (next !== "video") el("movie").pause();
      pane = next;
      for (const key of allowed) {
        visible("p-" + key, key === next);
        el(key).setAttribute("aria-pressed", key === next);
      }
      win.querySelector(".ls-panels").scrollTop = 0;
      if (next === "video" && !mobile) clips().catch(fail);
      if (matchMedia("(max-width:760px)").matches && win.scrollTop > win.querySelector(".viewer").offsetHeight) win.scrollTop = 0;
    }
    allowed.forEach((k) => on(k, () => tab(k)));
    function cycle(key) {
      selected = key;
      position();
      for (const k of ["a", "b"]) {
        el(k).setAttribute("aria-pressed", k === key);
        el("box" + k).classList.toggle("active", k === key);
      }
    }
    for (const k of ["a", "b"]) on(k, () => cycle(k));
    cycle(selected);
    function resetTrend() {
      savedRows = 0;
      trend = false;
      rows = [];
      sampleAt = 0;
      drawPlot();
    }
    function pause() {
      if (trend) {
        trend = false;
        drawPlot();
      }
    }
    function drawPlot() {
      el("trend").textContent = trend ? "\u6682\u505C\u91C7\u6837" : rows.length ? "\u7EE7\u7EED\u91C7\u6837" : "\u5F00\u59CB\u91C7\u6837";
      el("count").textContent = rows.length + " \u70B9";
      const c = plot.getContext("2d");
      c.clearRect(0, 0, 620, 128);
      c.strokeStyle = "#d9e5e4";
      c.lineWidth = 1;
      for (let y = 12; y <= 112; y += 50) {
        c.beginPath();
        c.moveTo(0, y);
        c.lineTo(620, y);
        c.stroke();
      }
      c.font = "21px sans-serif";
      c.fillStyle = "#526f72";
      if (!rows.length) {
        c.fillText("\u7B49\u5F85\u5B9E\u65F6\u91C7\u6837", 240, 73);
        return;
      }
      const hi = Math.max(1, Math.ceil(Math.max(...rows.map((r) => r.de)))), span = Math.max(1e3, rows.at(-1).time - rows[0].time);
      c.fillText(String(hi), 0, 21);
      c.fillText("0", 0, 119);
      c.lineWidth = 4;
      c.strokeStyle = "#008279";
      c.beginPath();
      rows.forEach((r, i) => {
        const x = 60 + (r.time - rows[0].time) / span * 550, y = 112 - r.de / hi * 100;
        c[i ? "lineTo" : "moveTo"](x, y);
        if (!i) c.fillRect(x - 3, y - 3, 6, 6);
      });
      c.stroke();
    }
    function position() {
      const container = el("image"), stage = win.querySelector(".ls-preview");
      if (!current || !win.open) return;
      const w = frame.width, h = frame.height, scale = zoom * Math.min(stage.clientWidth / w, stage.clientHeight / h);
      const offset = (outer, inner, fraction) => inner <= outer ? (outer - inner) / 2 : clamp(outer / 2 - inner * fraction, outer - inner, 0);
      container.style.inset = "auto";
      container.style.margin = 0;
      container.style.left = offset(stage.clientWidth, w * scale, spots[selected][0]) + "px";
      container.style.top = offset(stage.clientHeight, h * scale, spots[selected][1]) + "px";
      container.style.width = w * scale + "px";
      container.style.height = h * scale + "px";
      for (const r of areas()) {
        const box = el("box" + r.id);
        box.classList.toggle("low", r.y * scale < 25);
        Object.assign(box.style, { left: r.x * scale + "px", top: r.y * scale + "px", width: r.w * scale + "px", height: r.h * scale + "px" });
      }
    }
    new ResizeObserver(position).observe(win.querySelector(".ls-preview"));
    function areas() {
      const w = frame.width, h = frame.height, n = Math.min(w, h, +el("size").value);
      return ["a", "b"].map((id) => {
        const [u, v] = spots[id];
        return { id, label: id === "a" ? "\u6837\u672C" : "\u53C2\u7167", x: clamp(Math.round(u * w) - Math.floor(n / 2), 0, w - n), y: clamp(Math.round(v * h) - Math.floor(n / 2), 0, h - n), w: n, h: n, shape: "rectangle" };
      });
    }
    function measure() {
      if (!current) return;
      measureAt = performance.now();
      const regions = areas(), n = regions[0].w;
      const strip = new Uint8ClampedArray(8 * n * n);
      regions.forEach((r2, i) => strip.set(ctx.getImageData(r2.x, r2.y, n, n).data, i * 4 * n * n));
      readings = null;
      const r = analyzePixels(n, 2 * n, strip, regions.map((q, i) => ({ ...q, x: 0, y: i * n })), "b", { inset: 0, min_pixels: 25 });
      const [a, b] = r.results;
      if (a.delta_e == null) throw Error("\u6709\u6548\u50CF\u7D20\u592A\u5C11\uFF0C\u8BF7\u4F7F\u7528\u66F4\u5927\u7684\u56FE\u50CF\u3002");
      readings = { regions, a, b, de: a.delta_e, time: current.time, algorithm: r.algorithm };
      for (const p of [a, b]) {
        const root = el(p.id);
        root.querySelector(".rgb").textContent = "RGB   " + p.rgb.join(" \xB7 ");
        root.querySelector(".lab").textContent = "Lab    " + p.lab.map((x) => x.toFixed(2)).join(" \xB7 ");
        const dot = root.querySelector(".swatch");
        dot.style.background = `rgb(${p.rgb.join(",")})`;
        dot.style.color = p.lab[0] < 58 ? "white" : "#13252d";
      }
      el("de").textContent = a.delta_e.toFixed(4);
      const warnings = [.../* @__PURE__ */ new Set([...a.warnings, ...b.warnings])];
      if (Math.abs(regions[0].x - regions[1].x) < n && Math.abs(regions[0].y - regions[1].y) < n) warnings.unshift("\u4E24\u4E2A\u533A\u57DF\u6709\u91CD\u53E0\u3002");
      visible("warn", warnings.length);
      el("warn").textContent = warnings.join(" ");
      if (trend && !held && current.time - sampleAt >= +el("period").value * 1e3) {
        rows.push({ source: current.source, width: frame.width, height: frame.height, time: current.time, de: a.delta_e, a, b, regions });
        sampleAt = current.time;
        if (rows.length >= 7200) {
          trend = false;
          alertUser("\u5DF2\u91C7\u96C6 7200 \u70B9\u3002\u8BF7\u5148\u5BFC\u51FA\u518D\u65B0\u5EFA\u66F2\u7EBF\u3002");
        }
        drawPlot();
      }
    }
    function point(x, y) {
      if (!current) return;
      if (rows.length) return alertUser("\u8BF7\u5148\u5BFC\u51FA\u5E76\u6E05\u7A7A\u73B0\u6709\u66F2\u7EBF\uFF0C\u518D\u8C03\u6574\u4F4D\u7F6E\u3002", true);
      spots[selected] = [clamp(x, 0, 1), clamp(y, 0, 1)];
      position();
      measure();
      if (held) unfiled = true;
    }
    on("zoom", () => {
      zoom = zoom === 1 ? 2 : zoom === 2 ? 4 : 1;
      el("zoom").textContent = zoom === 4 ? "\u8FD8\u539F" : `\u653E\u5927 ${zoom * 2}\xD7`;
      position();
    });
    for (const [name, dx, dy] of [["left", -1, 0], ["right", 1, 0], ["up", 0, -1], ["down", 0, 1]]) on(name, () => point(spots[selected][0] + dx / frame.width, spots[selected][1] + dy / frame.height));
    frame.onclick = (e) => {
      const b = frame.getBoundingClientRect();
      point((e.clientX - b.left) / b.width, (e.clientY - b.top) / b.height);
    };
    frame.onkeydown = (e) => {
      const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      if (step) {
        e.preventDefault();
        point(spots[selected][0] + step[0] / frame.width, spots[selected][1] + step[1] / frame.height);
      }
    };
    el("size").onchange = () => {
      if (held) unfiled = true;
      position();
      measure();
    };
    function clearImage() {
      zoom = 1;
      el("zoom").textContent = "\u653E\u5927 2\xD7";
      current = null;
      readings = null;
      frame.width = frame.height = 1;
      visible("image", false);
      visible("empty", true);
      el("de").textContent = "\u2014";
      visible("warn", false);
      el("source").textContent = "\u7B49\u5F85\u56FE\u50CF";
      el("meta").textContent = "";
      for (const k of ["a", "b"]) {
        el(k).querySelector(".swatch").style.cssText = "";
        el(k).querySelector(".rgb").textContent = "RGB\u3000\u2014";
        el(k).querySelector(".lab").textContent = "Lab\u3000\u2014";
      }
    }
    async function show(item) {
      const revision = ++decoded, bitmap = await createImageBitmap(item.file);
      try {
        if (item.kind !== "live" && (!win.open || decoded !== revision)) throw Error("\u5DF2\u53D6\u6D88\u8F7D\u5165\u56FE\u50CF\u3002");
        if (decoded !== revision || !win.open || item.kind === "live" && (held || document.hidden || performance.now() - stamp >= 3e3)) return;
        if (Math.min(bitmap.width, bitmap.height) < 9 || bitmap.width * bitmap.height > 24e6) throw Error("\u8BF7\u4F7F\u7528\u8FB9\u957F\u81F3\u5C11 9 px \u4E14\u4E0D\u8D85\u8FC7 2400 \u4E07\u50CF\u7D20\u7684\u7167\u7247\u3002");
        if (item.kind === "file") {
          const test = make("canvas");
          test.width = bitmap.width;
          test.height = bitmap.height;
          const tc = test.getContext("2d", { willReadFrequently: true });
          tc.drawImage(bitmap, 0, 0);
          for (let y = 0; y < bitmap.height; y += 128) {
            const bytes = tc.getImageData(0, y, bitmap.width, Math.min(128, bitmap.height - y)).data;
            for (let i = 3; i < bytes.length; i += 4) if (bytes[i] !== 255) throw Error("\u7167\u7247\u542B\u900F\u660E\u533A\u57DF\uFF0C\u8BF7\u9009\u62E9\u4E0D\u900F\u660E\u539F\u56FE\u3002");
          }
          test.width = 1;
        }
        if (rows.length && item.kind === "live" && (rows[0].width !== bitmap.width || rows[0].height !== bitmap.height)) {
          if (trend) alertUser("\u753B\u9762\u5C3A\u5BF8\u53D1\u751F\u53D8\u5316\uFF0C\u5DF2\u6682\u505C\u91C7\u6837\u3002\u8BF7\u5BFC\u51FA\u5E76\u6E05\u7A7A\u65E7\u66F2\u7EBF\u3002", true);
          pause();
        }
        if (frame.width !== bitmap.width || frame.height !== bitmap.height) {
          frame.width = bitmap.width;
          frame.height = bitmap.height;
        }
        ctx.drawImage(bitmap, 0, 0);
        current = item;
        visible("empty", false);
        visible("image", true);
        position();
        if (item.kind !== "live" || performance.now() - measureAt >= 210 || !readings) measure();
        describe();
      } finally {
        bitmap.close();
      }
    }
    function describe() {
      if (!current) return;
      el("source").textContent = (current.shared ? "\u5171\u4EAB\u5B9A\u683C" : modes[current.kind]) + (current.kind === "file" ? "" : " \xB7 \u538B\u7F29");
      el("meta").textContent = `${frame.width} \xD7 ${frame.height}\u3000${now(current.time)}`;
    }
    function suspend() {
      pause();
      if (!held && current) {
        clearImage();
      }
      source = "";
    }
    function render() {
      const s = status, live = !!s.live, connected = mobile ? s.paired : s.running, record = s.recording;
      visible("zoom", !!current);
      visible("nudge", !!current && !rows.length);
      visible("shared", !!s.paired && (live || !!s.shared));
      enable("pin", live && !held && !savePending);
      enable("getPin", s.shared && s.shared !== current?.id && !savePending);
      el("getPin").textContent = s.shared ? current?.id === s.shared ? "\u540C\u4E00\u5E27\u5DF2\u8F7D\u5165" : "\u53D6\u540C\u4E00\u5E27 " + now(s.sharedTime) : "\u53D6\u540C\u4E00\u5E27";
      if (mobile) {
        enable("remote", s.remote && live && !record);
        enable("remoteEnd", s.remote && s.phoneJob);
        el("permission").textContent = s.remote ? "\u7535\u8111\u5DF2\u5141\u8BB8\u672C\u6B21\u9759\u97F3\u5F55\u50CF\u3002" : record ? "\u8BF7\u5728\u7535\u8111\u7ED3\u675F\u672C\u6B21\u5F55\u50CF\u3002" : "\u914D\u5BF9\u540E\uFF0C\u8BF7\u5728\u7535\u8111\u300C\u5F55\u50CF\u300D\u9875\u5141\u8BB8\u624B\u673A\u63A7\u5236\u9759\u97F3\u5F55\u50CF\u3002";
      } else {
        visible("permit", s.paired);
        el("authorize").checked = !!s.remote;
      }
      if (record && pane === "video" && !mobile) {
        const first = el("clips").querySelector("p[data-live]");
        if (first) first.textContent = record.phase === "starting" ? "\u6B63\u5728\u7B49\u5F85\u89C6\u9891\u5E27" : record.phase === "finalizing" ? "\u6B63\u5728\u4FDD\u5B58" : "\u6B63\u5728\u5199\u5165 \xB7 " + mmss(record.seconds);
      }
      const label = s.lost ? "\u8FDE\u63A5\u4E2D\u65AD" : live ? "\u6B63\u5728\u63A5\u6536" : s.online ? "\u7B49\u5F85\u65B0\u5E27" : connected ? hadFrame ? "\u76F4\u64AD\u4E2D\u65AD" : "\u7B49\u5F85\u5F00\u64AD" : "\u5C1A\u672A\u8FDE\u63A5";
      visible("static", held && !!current);
      el("static").textContent = current?.kind === "movie" ? "\u5F55\u50CF " + current.seconds.toFixed(2) + " s" : held && current?.kind === "file" ? "\u672C\u673A\u7167\u7247" : "\u5DF2\u51BB\u7ED3";
      el("status").textContent = label;
      el("status").classList.toggle("online", live);
      el("tip").textContent = held && live ? "\u5F53\u524D\u753B\u9762\u5DF2\u56FA\u5B9A\u3002\u70B9\u300C\u8FD4\u56DE\u5B9E\u65F6\u300D\u540E\u53EF\u67E5\u770B\u76F4\u64AD\u5E76\u5F00\u59CB\u91C7\u6837\u3002" : current?.kind === "movie" ? "\u65F6\u95F4\u4E3A\u5B9A\u4F4D\u4F4D\u7F6E\uFF0C\u53D6\u9644\u8FD1\u53EF\u89E3\u7801\u5E27\u3002\u5EFA\u8BAE\u7528\u539F\u56FE\u590D\u6838\u989C\u8272\u3002" : current?.kind === "file" ? "\u5728\u6D4B\u8272\u9875\u9009\u62E9 A \u6216 B\uFF0C\u518D\u8F7B\u70B9\u56FE\u7247\u8BBE\u7F6E\u91C7\u6837\u533A\u57DF\u3002" : "\u76F4\u64AD\u753B\u9762\u7ECF\u8FC7\u538B\u7F29\u3002\u5EFA\u8BAE\u56FA\u5B9A\u673A\u4F4D\u548C\u5149\u6E90\uFF0C\u4F7F\u7528\u9AD8\u6E05\u539F\u56FE\u590D\u6838\u3002";
      el("wait").textContent = connected ? label : "\u8FDE\u63A5\u773C\u955C\uFF0C\u89C2\u5BDF\u663E\u8272\u53D8\u5316";
      el("hint").textContent = connected ? s.online ? "\u6B63\u5728\u89E3\u7801\u753B\u9762\uFF0C\u8BF7\u7A0D\u5019" : "\u8BF7\u5728\u5C0F\u7C73\u773C\u955C App \u4E2D\u5F00\u64AD" : mobile ? "\u5148\u626B\u63CF\u7535\u8111\u914D\u5BF9\u7801\uFF0C\u6216\u5BFC\u5165\u624B\u673A\u7167\u7247" : "\u542F\u52A8\u63A5\u6536\uFF0C\u6216\u5BFC\u5165\u672C\u673A\u7167\u7247\u8FDB\u884C\u6BD4\u8F83";
      el("peer").textContent = connected ? (s.address || "\u672C\u673A") + (s.remaining ? "\u3000\u5269\u4F59 " + mmss(s.remaining) : "") : mobile ? "\u8FDE\u63A5\u7535\u8111" : "\u63A5\u6536\u773C\u955C\u76F4\u64AD";
      if (mobile) {
        visible("scan", !connected || s.lost);
        visible("leave", connected || s.lost);
        visible("manual", !connected || s.lost);
        enable("handoff", connected && !s.lost);
      } else {
        visible("net", !connected);
        visible("receive", connected);
        if (until && Date.now() >= until && !s.paired && connected) alertUser("\u914D\u5BF9\u7801\u5DF2\u8FC7\u671F\u3002\u8BF7\u91CD\u65B0\u663E\u793A\u914D\u5BF9\u7801\u3002");
        if (!connected || s.paired || Date.now() >= until) hideInvite();
        else el("expiry").textContent = "\u4EC5\u9650\u672C\u6B21 \xB7 " + Math.ceil((until - Date.now()) / 1e3) + " \u79D2\u540E\u5931\u6548";
        el("invite").textContent = s.paired ? s.here ? "\u624B\u673A\u5DF2\u914D\u5BF9" : "\u624B\u673A\u5DF2\u914D\u5BF9 \xB7 \u6682\u79BB" : until ? "\u5237\u65B0\u914D\u5BF9\u7801" : "\u663E\u793A\u914D\u5BF9\u7801";
        enable("invite", !s.paired && !inviting);
        visible("revoke", !!s.paired || !!until);
        enable("record", live && !record);
        enable("finish", !!record);
        enable("split", !record);
        enable("audio", s.audio && !record);
        if (!s.audio) el("audio").checked = false;
        const voice = s.speech && s.speech !== "idle";
        enable("speech", s.audio && !voice);
        enable("long", s.audio && !voice);
        enable("cancelVoice", voice);
        el("progress").textContent = { connecting: "\u6B63\u5728\u8FDE\u63A5\u97F3\u8F68", listening: "\u8BFB\u53D6\u8BED\u97F3\u4E2D\u2026", recognizing: "\u6B63\u5728\u672C\u673A\u8F6C\u5199\u2026" }[s.speech] || "";
      }
      visible("rec", !!record);
      if (record) el("rec").textContent = "\u25CF " + (record.phase === "starting" ? "\u51C6\u5907\u5F55\u50CF" : record.phase === "finalizing" ? "\u6B63\u5728\u4FDD\u5B58" : "\u5F55\u50CF " + mmss(record.seconds)) + (record.audio ? " \xB7 \u6709\u58F0" : " \xB7 \u9759\u97F3");
      enable("freeze", !savePending && (held || live && current));
      el("freeze").textContent = held ? connected ? "\u8FD4\u56DE\u5B9E\u65F6" : "\u5173\u95ED\u56FE\u50CF" : "\u51BB\u7ED3\u5F53\u524D\u5E27";
      enable("save", held && readings && !savePending && activeEntry);
      enable("send", held && current && !savePending);
      enable("view", !!activeEntry);
      enable("trend", !held && live && current && rows.length < 7200);
      enable("csv", rows.length);
      enable("reset", rows.length);
      enable("size", !rows.length);
      enable("period", !trend);
      nav.classList.toggle("ls-running", !!connected);
      nav.title = record ? "\u5F55\u50CF\u4E2D \xB7 " + mmss(record.seconds) : connected ? "\u773C\u955C\u91C7\u96C6\u4E2D" : "\u773C\u955C\u91C7\u96C6";
    }
    function hideInvite() {
      if (mobile) return;
      visible("invitation", false);
      el("qr").width = 1;
      until = 0;
    }
    async function poll() {
      if (receiving || !win.open || document.hidden || going) return;
      receiving = true;
      const generation = seq, start = performance.now();
      try {
        const s = await call("screen", { last: held ? "metadata" : current?.id || "" });
        if (generation !== seq || !win.open) return;
        if (s.live && performance.now() - start + s.age >= 3e3) s.live = false;
        if (s.error && s.error !== status.error) alertUser(s.error, true);
        if (!mobile && status.recording?.id !== s.recording?.id) {
          if (s.phoneJob) el("collection").value = "inbox";
          clips().catch(fail);
        }
        if (!s.live) {
          pause();
          if (!held && current) suspend();
          if (!s.running && !s.lost) hadFrame = false;
        }
        if (s.live && !held && s.jpeg) {
          if (rows.length && rows[0].source !== s.source && trend) {
            pause();
            alertUser("\u76F4\u64AD\u6765\u6E90\u5DF2\u66F4\u6362\uFF0C\u66F2\u7EBF\u5DF2\u6682\u505C\u3002\u8BF7\u5148\u5BFC\u51FA\u518D\u6E05\u7A7A\u3002", true);
          }
          source = s.source;
          stamp = performance.now() - s.age - (performance.now() - start);
          hadFrame = true;
          await show({ file: new File([unbase64(s.jpeg)], `\u773C\u955C\u76F4\u64AD\u5E27-${s.stamp}.jpg`, { type: "image/jpeg" }), id: s.id, time: s.stamp, kind: "live", source: s.source });
        }
        delete s.jpeg;
        status = s;
        render();
      } catch (e) {
        if (generation === seq) {
          if (!status.lost) fail(e);
          status = { lost: true };
          suspend();
          render();
        }
      } finally {
        receiving = false;
        clearTimeout(loop);
        if (win.open && !document.hidden) loop = setTimeout(poll, status.lost ? 2500 : status.live && !held ? mobile ? 160 : 95 : 680);
      }
    }
    function refresh() {
      seq++;
      clearTimeout(loop);
      if (!receiving) loop = setTimeout(poll, 0);
    }
    setInterval(() => {
      if (win.open && !held && current && current.kind === "live" && performance.now() - stamp >= 3e3) {
        status.live = false;
        suspend();
        render();
      }
    }, 250);
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) {
        seq++;
        decoded++;
        pause();
        if (!held) {
          clearImage();
          status.live = false;
          render();
        }
      } else if (win.open) refresh();
    });
    async function networks() {
      const list = (await call("networks")).networks, box = el("address"), old = box.value;
      box.replaceChildren(...list.map((n) => new Option(n.name + " \xB7 " + n.address, n.address)));
      if (list.some((n) => n.address === old)) box.value = old;
      if (!list.length) box.add(new Option("\u672A\u53D1\u73B0\u5C40\u57DF\u7F51\uFF0C\u8BF7\u8FDE\u63A5 Wi-Fi", ""));
      enable("start", list.length);
    }
    on("refresh", networks);
    on("start", async () => {
      enable("start", false);
      try {
        await call("start", { address: el("address").value });
        hadFrame = false;
        refresh();
      } finally {
        enable("start", true);
      }
    });
    on("stop", async () => {
      if (!await ask("\u505C\u6B62\u7535\u8111\u63A5\u6536\uFF1F", "\u5C06\u7ED3\u675F\u5F55\u50CF\u4E0E\u624B\u673A\u8FDE\u63A5\u3002\u8BF7\u53E6\u884C\u5728\u5C0F\u7C73\u773C\u955C App \u505C\u64AD\u3002", "\u505C\u6B62\u63A5\u6536")) return;
      await call("stop");
      pause();
      hideInvite();
      refresh();
      await networks();
    });
    on("invite", async () => {
      inviting = true;
      enable("invite", false);
      try {
        const payload = await call("invite");
        if (!win.open) {
          await call("dismiss");
          return;
        }
        until = payload.until;
        const qr = qr_default.create(payload.code, { errorCorrectionLevel: "M" }).modules;
        const q = el("qr");
        q.width = q.height = (qr.size + 8) * 6;
        const pen = q.getContext("2d");
        pen.fillStyle = "white";
        pen.fillRect(0, 0, q.width, q.height);
        pen.fillStyle = "#09242c";
        for (let i = 0; i < qr.size; i++) for (let j = 0; j < qr.size; j++) if (qr.get(i, j)) pen.fillRect((j + 4) * 6, (i + 4) * 6, 6, 6);
        visible("invitation", true);
        render();
        refresh();
      } finally {
        inviting = false;
      }
    });
    on("revoke", async () => {
      await call("revoke");
      hideInvite();
      refresh();
      alertUser("\u624B\u673A\u914D\u5BF9\u5DF2\u64A4\u9500\u3002\u8981\u4F7F\u63A8\u6D41\u5730\u5740\u5931\u6548\uFF0C\u8BF7\u505C\u6B62\u63A5\u6536\u3002");
    });
    for (const key of ["copy", "copyPair"]) on(key, async () => {
      await call("copy", { pair: key === "copyPair" });
      alertUser("\u5DF2\u590D\u5236" + (key === "copyPair" ? "\u914D\u5BF9\u7801" : "\u63A8\u6D41\u5730\u5740") + "\uFF0C\u8BF7\u4EC5\u4EA4\u7ED9\u672C\u6B21\u4F7F\u7528\u7684\u8BBE\u5907\u3002");
    });
    for (const key of ["pair", "scan"]) on(key, async () => {
      const code = el("code").value.trim();
      el("code").value = "";
      el("manual").open = false;
      const s = await call(key, { code });
      if (s.paired) {
        alertUser("\u7535\u8111\u5DF2\u914D\u5BF9\u3002\u8BF7\u590D\u5236\u63A8\u6D41\u5730\u5740\uFF0C\u5E76\u5728\u5C0F\u7C73\u773C\u955C App \u5F00\u64AD\u3002");
        refresh();
      }
    });
    on("leave", async () => {
      await call("leave");
      status = {};
      suspend();
      render();
      refresh();
      alertUser("\u624B\u673A\u5DF2\u65AD\u5F00\u3002\u8BF7\u5728\u5B98\u65B9 App \u505C\u64AD\uFF0C\u5E76\u5728\u7535\u8111\u7AEF\u505C\u6B62\u63A5\u6536\u3002");
    });
    on("bt", () => call("bluetooth"));
    on("devices", async () => {
      const { names } = await call("devices");
      const list = el("device");
      list.replaceChildren(...names.map((x) => new Option(x, x)));
      visible("device", names.length);
      if (!names.length) alertUser("\u6682\u672A\u627E\u5230\u5DF2\u914D\u5BF9\u8BBE\u5907\u3002\u8BF7\u6253\u5F00\u84DD\u7259\u8BBE\u7F6E\u3002");
    });
    on("handoff", async () => {
      const v = await call("handoff");
      if (!v.paired && !("opened" in v)) throw Error("\u8BF7\u5148\u914D\u5BF9\u7535\u8111\u3002");
      alertUser(v.opened ? "\u8BF7\u5728\u5C0F\u7C73\u773C\u955C App \u7C98\u8D34\u5730\u5740\u5E76\u5F00\u64AD\u3002" : "\u5730\u5740\u5DF2\u590D\u5236\u3002\u672A\u627E\u5230\u5C0F\u7C73\u773C\u955C App\uFF0C\u8BF7\u68C0\u67E5\u5B89\u88C5\u3002");
    });
    if (!mobile) el("authorize").onchange = async () => {
      const enabled = el("authorize").checked;
      el("authorize").checked = false;
      if (enabled && !await ask("\u5141\u8BB8\u624B\u673A\u63A7\u5236\u9759\u97F3\u5F55\u50CF\uFF1F", "\u672C\u6B21\u914D\u5BF9\u7684\u624B\u673A\u53EF\u4EE5\u5728\u7535\u8111\u4E0A\u5F00\u59CB\u9759\u97F3\u5F55\u50CF\u5E76\u7ED3\u675F\u5B83\u53D1\u8D77\u7684\u5F55\u50CF\u3002\u6587\u4EF6\u4FDD\u5B58\u5728\u5F55\u50CF\u6536\u4EF6\u7BB1\u3002\u64A4\u9500\u914D\u5BF9\u5C06\u540C\u65F6\u5173\u95ED\u6B64\u6388\u6743\u3002", "\u5141\u8BB8")) return;
      try {
        await call("authorize", { enabled });
        refresh();
      } catch (e) {
        fail(e);
      }
    };
    on("remote", async () => {
      if (!await ask("\u5F00\u59CB\u7535\u8111\u9759\u97F3\u5F55\u50CF\uFF1F", "\u8BF7\u786E\u8BA4\u6D89\u53CA\u4EBA\u5458\u5DF2\u7ECF\u540C\u610F\u3002\u5F55\u50CF\u53EA\u4FDD\u5B58\u5728\u7535\u8111\u7684\u6536\u4EF6\u7BB1\u3002", "\u5F00\u59CB\u5F55\u50CF")) return;
      if (!(await call("record")).ok) throw Error("\u672A\u80FD\u542F\u52A8\u5F55\u50CF\uFF0C\u8BF7\u6838\u5BF9\u7535\u8111\u7AEF\u6388\u6743\u4E0E\u63A5\u6536\u72B6\u6001\u3002");
      refresh();
    });
    on("remoteEnd", async () => {
      if (!(await call("finish")).ok) throw Error("\u8BF7\u5728\u7535\u8111\u6838\u5BF9\u5F55\u50CF\u72B6\u6001\u3002");
      alertUser("\u5DF2\u901A\u77E5\u7535\u8111\u7ED3\u675F\u5F55\u50CF\u3002\u8BF7\u5728\u7535\u8111\u6838\u5BF9\u6587\u4EF6\u3002");
      refresh();
    });
    for (const key of ["pin", "getPin"]) on(key, async () => {
      if (unfiled && held && !await ask("\u5207\u6362\u5230\u5171\u4EAB\u753B\u9762\uFF1F", "\u672C\u673A\u51BB\u7ED3\u5E27\u8FD8\u672A\u5F52\u6863\uFF0C\u5207\u6362\u540E\u5C06\u88AB\u66FF\u6362\u3002", "\u5207\u6362")) return;
      const pin = await call(key);
      if (!pin.jpeg) throw Error("\u914D\u5BF9\u6216\u5171\u4EAB\u5DF2\u7ED3\u675F\u3002");
      if (rows.length && rows[0].source !== pin.source) throw Error("\u6765\u6E90\u53D8\u5316\uFF0C\u8BF7\u5148\u5BFC\u51FA\u5E76\u6E05\u7A7A\u73B0\u6709\u66F2\u7EBF\u3002");
      if (!win.open) return;
      const previous = held;
      pause();
      held = true;
      try {
        await show({ file: new File([unbase64(pin.jpeg)], `\u773C\u955C\u76F4\u64AD\u5E27-${pin.stamp}.jpg`, { type: "image/jpeg" }), id: pin.id, time: pin.stamp, kind: "hold", source: pin.source, shared: true });
        unfiled = true;
      } catch (e) {
        held = previous;
        throw e;
      }
      tab("observe");
      render();
      refresh();
      alertUser(key === "pin" ? "\u5DF2\u5B9A\u683C\u3002\u53E6\u4E00\u7AEF\u53EF\u4EE5\u9009\u62E9\u300C\u53D6\u540C\u4E00\u5E27\u300D\u3002" : "\u5DF2\u8F7D\u5165\u540C\u4E00\u5E27\u3002\u4F7F\u7528\u76F8\u540C\u7684\u53D6\u6837\u4F4D\u7F6E\u53EF\u590D\u6838\u7ED3\u679C\u3002");
    });
    on("freeze", async () => {
      if (held) {
        if (unfiled && !await ask("\u79BB\u5F00\u5F53\u524D\u56FE\u50CF\uFF1F", "\u672C\u5E27\u672A\u5F52\u6863\uFF0C\u79BB\u5F00\u540E\u53EA\u80FD\u4FDD\u7559\u5DF2\u91C7\u96C6\u7684\u66F2\u7EBF\u3002", "\u79BB\u5F00")) return;
        held = false;
        unfiled = false;
        clearImage();
        refresh();
        render();
        return;
      }
      if (!current || !status.live || performance.now() - stamp >= 3e3) throw Error("\u6CA1\u6709\u65B0\u753B\u9762\uFF0C\u8BF7\u68C0\u67E5\u8FDE\u63A5\u3002");
      pause();
      decoded++;
      held = true;
      unfiled = true;
      current.kind = "hold";
      measure();
      describe();
      tab("observe");
      render();
    });
    on("load", async () => {
      if (rows.length) throw Error("\u5207\u6362\u56FE\u50CF\u524D\uFF0C\u8BF7\u5BFC\u51FA\u5E76\u6E05\u7A7A\u91C7\u6837\u66F2\u7EBF\u3002");
      if (unfiled && !await ask("\u66F4\u6362\u56FE\u50CF\uFF1F", "\u5F53\u524D\u5E27\u8FD8\u672A\u5F52\u6863\u3002", "\u9009\u62E9\u7167\u7247")) return;
      el("input").click();
    });
    el("input").onchange = async () => {
      const file = el("input").files[0];
      el("input").value = "";
      if (!file) return;
      if (showing || savePending || !win.open || rows.length) return;
      showing = true;
      const prev = held;
      try {
        if (!/\.(jpg|jpeg|png|webp)$/i.test(file.name) || file.size > 20 * 1024 * 1024) throw Error("\u8BF7\u9009\u62E9 20 MB \u4EE5\u5185\u7684 JPEG\u3001PNG \u6216 WebP\u3002");
        held = true;
        pause();
        await show({ file, id: crypto.randomUUID(), time: Date.now(), kind: "file" });
        unfiled = true;
        tab("observe");
      } catch (e) {
        held = prev;
        fail(e);
      } finally {
        showing = false;
        render();
      }
    };
    on("send", async () => {
      if (!held || !current || state.busy || window.ColorLensLesson?.active) throw Error("\u8BF7\u5148\u5B8C\u6210\u5F53\u524D\u5206\u6790\u6216\u9000\u51FA\u7EC3\u4E60\uFF0C\u518D\u6253\u5F00\u51BB\u7ED3\u5E27\u3002");
      if (state.asset && !state.asset.simulated && !state.savedId) throw Error("\u663E\u8272\u9875\u8FD8\u6709\u672A\u4FDD\u5B58\u7684\u56FE\u50CF\u3002\u8BF7\u5148\u4FDD\u5B58\u6216\u79FB\u9664\uFF0C\u51BB\u7ED3\u5E27\u4F1A\u4FDD\u7559\u5728\u6B64\u5904\u3002");
      if (!await ask("\u6253\u5F00\u56FE\u50CF\u663E\u8272\u5206\u6790\uFF1F", "\u5C06\u8F7D\u5165\u5F53\u524D\u56FE\u50CF\u3002\u663E\u8272\u9875\u53EF\u91CD\u65B0\u6846\u9009\u533A\u57DF\u3001\u590D\u6838\u539F\u56FE\u5E76\u4FDD\u5B58\u5FEB\u7167\u3002\u539F\u9875\u5DF2\u4FDD\u5B58\u7684\u5FEB\u7167\u4F1A\u4FDD\u7559\u3002", "\u6253\u5F00\u5206\u6790")) return;
      const item = current;
      win.close();
      try {
        if (!await book().receiveFrame(item.file)) throw Error("\u672A\u5207\u6362\u5230\u663E\u8272\u5206\u6790\u3002\u53EF\u8FD4\u56DE\u773C\u955C\u91C7\u96C6\u7EE7\u7EED\u64CD\u4F5C\u3002");
        document.getElementById("experiment-device").value = item.kind === "file" ? "\u672C\u673A\u5BFC\u5165" : item.kind === "movie" ? "\u672C\u673A\u5F55\u50CF\u53D6\u5E27 \xB7 " + item.seconds.toFixed(2) + " s" : "\u773C\u955C\u76F4\u64AD \xB7 \u538B\u7F29\u5E27";
        document.getElementById("experiment-notes").value = el("note").value + "\n" + new Date(item.time).toISOString() + (item.kind === "file" ? " \u5BFC\u5165\u65F6\u95F4" : item.kind === "movie" ? " \u5F55\u50CF\u53D6\u5E27\u65F6\u95F4 \xB7 " + item.seconds.toFixed(3) + " s" : " \u63A5\u6536\u65F6\u95F4 \xB7 \u4EC5\u4F9B\u540C\u5E27\u6BD4\u8F83");
      } catch (e) {
        window.toast(e.message, true);
      }
    });
    const movie = el("movie");
    let movieURL = "", fileMeta;
    function dropMovie() {
      movie.pause();
      movie.removeAttribute("src");
      movie.load();
      if (movieURL) URL.revokeObjectURL(movieURL);
      movieURL = "";
      fileMeta = null;
      visible("localFilm", false);
    }
    async function seekVideo(ms) {
      const id = ++seekId;
      el("slider").value = String(ms);
      enable("take", false);
      el("duration").textContent = "\u6B63\u5728\u5B9A\u4F4D\u2026";
      let frame2;
      const target = +el("slider").value;
      try {
        frame2 = await call("movieFrame", { millis: target, preview: true });
      } catch (e) {
        if (id !== seekId) return;
        el("duration").textContent = "\u5B9A\u4F4D\u5931\u8D25\uFF0C\u8BF7\u8C03\u6574\u65F6\u95F4\u91CD\u8BD5\u3002";
        el("still").removeAttribute("src");
        throw e;
      }
      if (seekId !== id || !fileMeta || +el("slider").value !== target) return;
      el("still").src = "data:image/jpeg;base64," + frame2.base64;
      el("duration").textContent = `${(frame2.millis / 1e3).toFixed(3)} / ${(fileMeta.duration / 1e3).toFixed(3)} s`;
      enable("take", true);
    }
    let seekId = 0;
    el("slider").oninput = () => {
      seekId++;
      enable("take", false);
      el("duration").textContent = (+el("slider").value / 1e3).toFixed(3) + " s";
    };
    el("slider").onchange = () => seekVideo(+el("slider").value).catch(fail);
    on("chooseVideo", async () => {
      if (!mobile) return el("film").click();
      const round2 = ++videoVersion;
      seekId++;
      enable("take", false);
      let file;
      try {
        file = await call("movieOpen");
      } catch (e) {
        if (videoVersion === round2) {
          fileMeta = null;
          visible("localFilm", false);
          el("still").removeAttribute("src");
        }
        throw e;
      }
      if (!win.open || round2 !== videoVersion) return;
      if (!file.duration) {
        if (fileMeta) await seekVideo(+el("slider").value);
        return;
      }
      fileMeta = file;
      el("slider").max = String(file.duration - 1);
      visible("movie", false);
      visible("vstrip", true);
      visible("localFilm", true);
      await seekVideo(0);
      el("localFilm").scrollIntoView({ block: "center" });
    });
    on("unload", async () => {
      videoVersion++;
      seekId++;
      enable("take", false);
      if (mobile) {
        await call("movieClose");
        el("still").removeAttribute("src");
        visible("localFilm", false);
        fileMeta = null;
      } else dropMovie();
    });
    el("playback").ontoggle = () => {
      if (!el("playback").open) movie.pause();
    };
    el("film").onchange = () => {
      const f = el("film").files[0];
      el("film").value = "";
      if (!f) return;
      if (!f.size || !(/\.(mp4|mov|webm)$/i.test(f.name) || /^video\//.test(f.type))) return alertUser("\u8BF7\u9009\u62E9 MP4\u3001MOV \u6216 WebM \u5F55\u50CF\u3002", true);
      dropMovie();
      fileMeta = { name: f.name, bytes: f.size };
      movieURL = URL.createObjectURL(f);
      movie.src = movieURL;
      movie.muted = true;
      visible("localFilm", true);
      enable("take", false);
      el("duration").textContent = "\u6B63\u5728\u89E3\u7801\u2026";
    };
    movie.onerror = () => {
      if (movieURL) {
        dropMovie();
        alertUser("\u6B64\u89C6\u9891\u65E0\u6CD5\u8BFB\u53D6\uFF0C\u8BF7\u68C0\u67E5\u6587\u4EF6\uFF0C\u6216\u5C1D\u8BD5 H.264 \u7F16\u7801\u7684 MP4\u3002", true);
      }
    };
    function videoReady() {
      enable("take", !movie.seeking && movie.readyState >= 2);
      if (movieURL && Number.isFinite(movie.duration)) el("duration").textContent = `${movie.videoWidth} \xD7 ${movie.videoHeight}\u3000${movie.currentTime.toFixed(2)} / ${movie.duration.toFixed(2)} s`;
    }
    for (const event of ["timeupdate", "seeked", "seeking", "loadeddata", "canplay"]) movie.addEventListener(event, videoReady);
    for (const [id, n] of [["earlier", -0.2], ["later", 0.2]]) on(id, () => {
      if (mobile) return seekVideo(+el("slider").value + n * 1e3);
      movie.pause();
      if (Number.isFinite(movie.duration)) movie.currentTime = clamp(movie.currentTime + n, 0, Math.max(0, movie.duration - 0.01));
    });
    on("take", async () => {
      movie.pause();
      if (rows.length) throw Error("\u8BF7\u5148\u5BFC\u51FA\u5E76\u6E05\u7A7A\u76F4\u64AD\u66F2\u7EBF\uFF0C\u518D\u9009\u53D6\u5F55\u50CF\u753B\u9762\u3002");
      if (held && current && unfiled && !await ask("\u4F7F\u7528\u5F55\u50CF\u753B\u9762\uFF1F", "\u5F53\u524D\u51BB\u7ED3\u5E27\u672A\u4FDD\u5B58\uFF0C\u7EE7\u7EED\u5C06\u66FF\u6362\u5B83\u3002", "\u66FF\u6362")) return;
      if (mobile) {
        const origin = fileMeta, target = +el("slider").value, grab = await call("movieFrame", { millis: target, preview: false });
        if (!win.open || !origin || fileMeta !== origin || +el("slider").value !== target || rows.length) return;
        const previous2 = held;
        held = true;
        try {
          await show({ file: new File([unbase64(grab.base64)], "\u5F55\u50CF\u53D6\u5E27.png", { type: "image/png" }), time: Date.now(), kind: "movie", seconds: grab.millis / 1e3, video: origin });
        } catch (e) {
          held = previous2;
          throw e;
        }
        unfiled = true;
        tab("observe");
        render();
        win.scrollTop = 0;
        alertUser("\u5DF2\u53D6\u5F97\u6307\u5B9A\u4F4D\u7F6E\u9644\u8FD1\u7684\u753B\u9762\u3002\u53EF\u5728\u5F55\u50CF\u9875\u7EE7\u7EED\u9009\u62E9\u3002");
        return;
      }
      const seconds = movie.currentTime, w = movie.videoWidth, h = movie.videoHeight;
      if (movie.seeking || movie.readyState < 2 || !w || !h) throw Error("\u8BF7\u7B49\u5F85\u5B9A\u4F4D\u5B8C\u6210\u3002");
      if (w * h > 16e6) throw Error("\u6B64\u89C6\u9891\u5206\u8FA8\u7387\u8FC7\u5927\uFF0C\u8BF7\u9009\u7528 1600 \u4E07\u50CF\u7D20\u4EE5\u5185\u7684\u5F55\u50CF\u3002");
      const tmp = make("canvas");
      tmp.width = w;
      tmp.height = h;
      tmp.getContext("2d").drawImage(movie, 0, 0, w, h);
      const file = await new Promise((resolve) => tmp.toBlob(resolve, "image/png"));
      tmp.width = 1;
      if (!file || file.size > 20 * 1024 * 1024) throw Error("\u65E0\u6CD5\u751F\u6210 20 MB \u4EE5\u5185\u7684\u65E0\u635F\u56FE\u50CF\u3002");
      const previous = held;
      held = true;
      try {
        await show({ file: new File([file], "\u5F55\u50CF\u53D6\u5E27.png", { type: "image/png" }), time: Date.now(), kind: "movie", seconds, video: fileMeta });
      } catch (e) {
        held = previous;
        throw e;
      }
      unfiled = true;
      tab("observe");
      render();
      win.scrollTop = 0;
      alertUser("\u5DF2\u4ECE\u5F55\u50CF " + seconds.toFixed(2) + " \u79D2\u5904\u53D6\u5E27\u3002\u53EF\u56DE\u5230\u5F55\u50CF\u9875\u7EE7\u7EED\u9009\u62E9\u3002");
    });
    on("trend", () => {
      if (trend) {
        pause();
        render();
        return;
      }
      if (!current || held || !status.live) return;
      if (rows.length && (rows[0].source !== current.source || rows[0].width !== frame.width || rows[0].height !== frame.height)) throw Error("\u6765\u6E90\u6216\u5C3A\u5BF8\u5DF2\u53D8\u5316\uFF0C\u8BF7\u5148\u5BFC\u51FA\u5E76\u6E05\u7A7A\u66F2\u7EBF\u3002");
      trend = true;
      sampleAt = 0;
      measure();
      drawPlot();
      render();
    });
    on("reset", async () => {
      if (await ask("\u6E05\u7A7A\u672C\u6B21\u66F2\u7EBF\uFF1F", "\u6E05\u7A7A\u540E\u4E0D\u80FD\u6062\u590D\u3002\u5DF2\u5F52\u6863\u7684\u8BB0\u5F55\u4E0D\u53D7\u5F71\u54CD\u3002", "\u6E05\u7A7A")) {
        resetTrend();
        render();
      }
    });
    function csv() {
      const header = "\u63A5\u6536\u65F6\u95F4UTC,\u6837\u672CX,\u6837\u672CY,\u53C2\u7167X,\u53C2\u7167Y,\u8FB9\u957Fpx,A_R,A_G,A_B,A_L,A_a,A_b,B_R,B_G,B_B,B_L,B_a,B_b,DE00,\u6837\u672C\u8D28\u91CF,\u53C2\u7167\u8D28\u91CF";
      return "\uFEFF" + [header, ...rows.map((r) => [new Date(r.time).toISOString(), r.regions[0].x, r.regions[0].y, r.regions[1].x, r.regions[1].y, r.regions[0].w, ...r.a.rgb, ...r.a.lab, ...r.b.rgb, ...r.b.lab, r.de, r.a.status, r.b.status].join(","))].join("\r\n");
    }
    on("csv", () => saveBlob(new Blob([csv()], { type: "text/csv;charset=utf-8" }), "\u773C\u955C\u8272\u5DEE\u8D8B\u52BF-" + Date.now() + ".csv"));
    async function entries(pick = activeEntry) {
      const token = ++lookup;
      const result = await request("/api/notebook?status=draft&trash=0&offset=0&q=" + encodeURIComponent(el("search").value.trim()));
      if (token !== lookup) return;
      const list = el("entry");
      list.replaceChildren(new Option("\u9009\u62E9\u5B9E\u9A8C\u8349\u7A3F", ""), ...result.entries.map((e) => new Option(e.data.title + " \xB7 " + e.data.date, e.id)));
      list.value = pick;
      if (!list.value) list.value = "";
      activeEntry = list.value;
      if (!mobile) {
        const c = el("collection");
        const old = c.value;
        c.replaceChildren(new Option("\u5F55\u50CF\u6536\u4EF6\u7BB1", "inbox"), ...result.entries.map((e) => new Option(e.data.title, e.id)));
        c.value = activeEntry || old;
        if (!c.value) c.value = "inbox";
        await collections();
      }
      render();
    }
    async function collections() {
      const picker = el("collection");
      const { items } = await call("collections");
      for (const group of items) if (!Array.from(picker.options).some((x) => x.value === group.entry)) picker.add(new Option(group.name || "\u5386\u53F2\u5B9E\u9A8C \xB7 " + group.entry.slice(0, 8), group.entry));
    }
    let searchTimer;
    el("search").oninput = () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => entries().catch(fail), 300);
    };
    el("entry").onchange = () => {
      activeEntry = el("entry").value;
      if (!mobile) el("collection").value = activeEntry || "inbox";
      render();
    };
    on("new", async () => {
      const title = el("name").value.trim();
      if (!title) throw Error("\u8BF7\u8F93\u5165\u65B0\u5B9E\u9A8C\u540D\u79F0\u3002");
      await book().flush();
      const entry = await request("/api/notebook/create", { data: { title, date: date(), kind: "course" } });
      el("name").value = "";
      el("search").value = "";
      await entries(entry.id);
      alertUser("\u5B9E\u9A8C\u5DF2\u5EFA\u597D\uFF0C\u5DF2\u9009\u4E2D\u300C" + title + "\u300D\u3002");
    });
    el("note").oninput = () => {
      unfiled = true;
    };
    on("save", async () => {
      if (!held || !readings || !activeEntry || !current) return;
      const entryId = activeEntry, shot = current, data = readings, caption = el("note").value;
      const files = [], name = (shot.kind === "file" ? "\u5BFC\u5165\u7167\u7247" : shot.kind === "movie" ? "\u5F55\u50CF\u53D6\u5E27" : "\u773C\u955C\u51BB\u7ED3\u5E27") + "-" + shot.time;
      const series = rows.filter((r) => r.source === shot.source && r.width === frame.width && r.height === frame.height);
      if (rows.length && !series.length) throw Error("\u5DF2\u6709\u66F2\u7EBF\u4E0E\u672C\u5E27\u7684\u6765\u6E90\u6216\u5206\u8FA8\u7387\u4E0D\u540C\u3002\u8BF7\u5148\u5BFC\u51FA\u5E76\u6E05\u7A7A\u66F2\u7EBF\u3002");
      const info = {
        version: 1,
        shared: !!shot.shared,
        source: shot.kind === "file" ? "\u5BFC\u5165\u7167\u7247" : shot.kind === "movie" ? "\u672C\u673A\u5F55\u50CF\u63D0\u53D6\u5E27" : "\u773C\u955C RTMP \u538B\u7F29\u9884\u89C8\u5E27",
        video: shot.video,
        videoTimeSeconds: shot.seconds,
        videoTimeBasis: shot.kind === "movie" ? "\u7528\u6237\u5B9A\u4F4D\u65F6\u95F4\uFF0C\u5B9E\u9645\u89E3\u7801\u5E27\u53EF\u80FD\u76F8\u90BB" : void 0,
        timeKind: shot.kind === "file" ? "\u5BFC\u5165" : shot.kind === "movie" ? "\u53D6\u5E27" : "\u63A5\u6536",
        time: new Date(shot.time).toISOString(),
        width: frame.width,
        height: frame.height,
        note: caption,
        method: data.algorithm,
        regions: data.regions,
        results: [data.a, data.b].map((p, i) => {
          const r = data.regions[i];
          return { ...p, sample_bounds: [r.x, r.y, r.x + r.w, r.y + r.h] };
        }),
        deltaE00: data.de,
        trendCount: series.length,
        notice: "sRGB \u540C\u56FE\u989C\u8272\u6BD4\u8F83\u3002\u76F4\u64AD\u548C\u66DD\u5149\u53EF\u80FD\u6539\u53D8\u989C\u8272\uFF0C\u4E0D\u4F5C\u6D53\u5EA6\u6216\u4E34\u5E8A\u5224\u65AD\u3002"
      };
      const seriesCSV = series.length === rows.length && series.length ? csv() : "";
      savePending = true;
      render();
      try {
        await book().flush();
        let entry = await request("/api/notebook/entry/" + entryId);
        const bytes = new Uint8Array(await shot.file.arrayBuffer());
        info.sha256 = await sha(bytes);
        info.filename = name + "." + shot.file.name.split(".").at(-1).toLowerCase();
        const add = async (filename, content) => {
          const hash = await sha(content);
          if (!entry.attachments.some((x) => x.filename === filename && x.sha256 === hash)) entry = (await uploadFile(entry, filename, content)).entry;
          files.push({ filename, hash });
        };
        await add(info.filename, bytes);
        await add(name + "-\u8BFB\u6570.json", new TextEncoder().encode(JSON.stringify(info, null, 2)));
        if (seriesCSV) await add(name + "-\u8D8B\u52BF.csv", new TextEncoder().encode(seriesCSV));
        const check2 = await request("/api/notebook/entry/" + entryId);
        if (files.some((f) => !check2.attachments.some((x) => x.filename === f.filename && x.sha256 === f.hash))) throw Error("\u9644\u4EF6\u56DE\u8BFB\u4E0D\u4E00\u81F4\u3002");
        if (book().getEntry()?.id === entryId) await book().openEntry(entryId);
        if (current === shot && readings === data && el("note").value === caption) unfiled = false;
        if (seriesCSV && series[0] === rows[0]) savedRows = series.length;
        noteSaved = caption;
        archiveId = entryId;
        el("savehint").textContent = "\u5DF2\u4FDD\u5B58\u81F3\u300C" + entry.data.title + "\u300D \xB7 " + files.length + " \u4E2A\u9644\u4EF6\uFF0C" + now(Date.now());
        alertUser("\u5DF2\u6838\u5BF9\u56FE\u50CF\u4E0E\u8BFB\u6570\u3002\u53EF\u5728\u5B9E\u9A8C\u7B14\u8BB0\u4E2D\u67E5\u770B\u3002");
      } catch (e) {
        if (files.length) throw Error("\u5DF2\u5199\u5165 " + files.length + " \u9879\uFF0C\u8BF7\u68C0\u67E5\u5B9E\u9A8C\u540E\u518D\u91CD\u8BD5\u3002" + e.message);
        throw e;
      } finally {
        savePending = false;
        render();
      }
    });
    on("view", async () => {
      if (activeEntry) {
        await book().openEntry(activeEntry);
        win.close();
      }
    });
    if (!mobile) el("collection").onchange = () => clips().catch(fail);
    async function clips() {
      if (mobile) return;
      const check2 = ++clipRequest, entry = el("collection").value || "inbox", result = await call("list", { entry });
      if (check2 !== clipRequest || entry !== (el("collection").value || "inbox")) return;
      const list = el("clips");
      list.replaceChildren();
      if (!result.clips.length) list.append(make("p", "\u6B64\u5904\u6682\u65E0\u5F55\u50CF\u3002"));
      for (const c of result.clips) {
        const box = make("div", null, "ls-clip");
        box.append(make("b", new Date(c.requestedAt).toLocaleString("zh-CN") + " \xB7 " + mmss(Math.round(c.duration)) + " \xB7 " + (c.withAudio ? "\u6709\u58F0" : "\u9759\u97F3")), make("p", c.message + "\u3000" + (c.bytes / 1048576).toFixed(1) + " MB"));
        if (["starting", "recording", "finalizing"].includes(c.phase)) box.querySelector("p").dataset.live = "1";
        for (const [action, txt] of [["play", "\u64AD\u653E"], ["export", "\u5BFC\u51FA"], ["remove", "\u5220\u9664"]]) {
          if (action !== "remove" && !c.playable || ["starting", "recording", "finalizing"].includes(c.phase)) continue;
          const b = make("button", txt);
          box.append(b);
          b.onclick = async () => {
            try {
              if (action === "remove" && !await ask("\u5220\u9664\u672C\u673A\u7247\u6BB5\uFF1F", "\u5220\u9664\u540E\u65E0\u6CD5\u6062\u590D\uFF0C\u5916\u90E8\u5BFC\u51FA\u7684\u526F\u672C\u4E0D\u53D7\u5F71\u54CD\u3002", "\u5220\u9664")) return;
              if (action === "export") {
                b.disabled = true;
                b.textContent = "\u5BFC\u51FA\u4E2D\u2026";
              }
              const r = await call(action, { entry, id: c.id });
              if (r.bytes) alertUser("\u5DF2\u5BFC\u51FA MP4\uFF0C\u53EF\u5728\u7535\u8111\u6216\u624B\u673A\u4E0A\u53D6\u5E27\u3002");
              if (action === "remove") await clips();
            } catch (e) {
              fail(e);
            } finally {
              b.disabled = false;
              b.textContent = txt;
            }
          };
        }
        list.append(box);
      }
    }
    on("record", async () => {
      const dest = el("collection").selectedOptions[0], audio = el("audio").checked;
      if (!await ask("\u5F00\u59CB\u672C\u673A\u5F55\u50CF\uFF1F", (audio ? "\u540C\u65F6\u5F55\u5165\u58F0\u97F3\u3002" : "\u672C\u6B21\u4E3A\u9759\u97F3\u5F55\u50CF\u3002") + "\u8BF7\u786E\u8BA4\u6D89\u53CA\u4EBA\u5458\u5DF2\u7ECF\u540C\u610F\u3002\u7247\u6BB5\u5C06\u4FDD\u5B58\u81F3\u300C" + dest.textContent + "\u300D\u3002", "\u5F00\u59CB\u5F55\u50CF")) return;
      await call("record", { entry: dest.value, title: dest.textContent, consent: true, audio, split: el("split").checked });
      el("audio").checked = false;
      await clips();
      refresh();
    });
    on("finish", async () => {
      await call("finish");
      await clips();
      refresh();
      alertUser("\u5F55\u50CF\u5DF2\u7ED3\u675F\uFF0C\u8BF7\u6838\u5BF9\u7247\u6BB5\u3002");
    });
    for (const [id, seconds] of [["speech", 6], ["long", 30]]) on(id, async () => {
      if (!await ask("\u8BFB\u53D6\u76F4\u64AD\u58F0\u97F3\uFF1F", "\u8BF7\u5148\u786E\u8BA4\u5F55\u97F3\u8BB8\u53EF\u3002\u8BFB\u53D6 " + seconds + " \u79D2\u97F3\u8F68\u540E\u5728\u7535\u8111\u79BB\u7EBF\u8F6C\u5199\uFF0C\u7ED3\u679C\u9700\u4EBA\u5DE5\u6821\u5BF9\u3002", "\u5F00\u59CB\u542C\u5199")) return;
      const result = await call("speech", { consent: true, seconds });
      el("note").value += (el("note").value ? "\n" : "") + result.text;
      unfiled = true;
      tab("archive");
      alertUser("\u8BF7\u5728\u89C2\u5BDF\u8BB0\u5F55\u4E2D\u6821\u5BF9\u542C\u5199\u5185\u5BB9\u3002");
    });
    on("cancelVoice", () => call("cancelSpeech"));
    const indicator = make("button");
    indicator.id = "ls-reopen";
    indicator.hidden = true;
    document.body.append(indicator);
    async function open() {
      if (win.open) return;
      if (state.busy || window.ColorLensLesson?.active) return window.toast("\u8BF7\u7B49\u5F85\u5F53\u524D\u64CD\u4F5C\u5B8C\u6210\u6216\u9000\u51FA\u6559\u5B66\u6A21\u5F0F\u3002", true);
      try {
        await book().flush();
        indicator.hidden = true;
        win.showModal();
        win.scrollTop = 0;
        tab(current ? "observe" : "connect");
        drawPlot();
        position();
        render();
        refresh();
        if (!mobile) await networks();
        await entries(activeEntry || book().getEntry()?.id || "");
      } catch (e) {
        if (win.open) fail(e);
        else window.toast(e.message, true);
      }
    }
    nav.onclick = open;
    indicator.onclick = open;
    on("exit", () => {
      if (savePending || showing) return alertUser("\u8BF7\u7B49\u5F85\u5F53\u524D\u64CD\u4F5C\u5B8C\u6210\u3002");
      win.close();
    });
    win.oncancel = (e) => {
      if (savePending || showing) e.preventDefault();
    };
    win.onclose = () => {
      movie.pause();
      if (until && !mobile) call("dismiss").catch(() => {
      });
      el("code") && (el("code").value = "");
      seq++;
      decoded++;
      clearTimeout(loop);
      pause();
      hideInvite();
      if (!held) clearImage();
      indicator.hidden = !(status.running || status.paired || held || hasDraft());
      indicator.textContent = status.recording ? "\u25CF \u5F55\u50CF\u4E2D \xB7 \u8FD4\u56DE\u773C\u955C" : status.running || status.paired ? "\u773C\u955C\u91C7\u96C6 \xB7 \u8FD4\u56DE" : held ? "\u67E5\u770B\u51BB\u7ED3\u56FE\u50CF" : "\u67E5\u770B\u91C7\u96C6\u8BB0\u5F55";
    };
    setInterval(async () => {
      if (win.open || indicator.hidden || mobile || document.hidden) return;
      try {
        const s = await call("screen", { last: current?.id || "", meta: true });
        if (!win.open) {
          indicator.hidden = !s.running && !held && !hasDraft();
          indicator.textContent = s.recording ? "\u25CF \u5F55\u50CF\u4E2D " + mmss(s.recording.seconds) : s.running ? "\u773C\u955C\u63A5\u6536\u4E2D" : held ? "\u67E5\u770B\u51BB\u7ED3\u56FE\u50CF" : "\u67E5\u770B\u91C7\u96C6\u8BB0\u5F55";
          nav.classList.toggle("ls-running", s.running);
        }
      } catch {
      }
    }, 2500);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", launch);
  else launch();
})();
