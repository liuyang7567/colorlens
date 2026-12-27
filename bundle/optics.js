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
  function saveBlob(blob, filename) {
    const url = URL.createObjectURL(blob), link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 6e4);
  }

  // engine/third-party/qr.mjs
  var __getOwnPropNames = Object.getOwnPropertyNames;
  var __commonJS = (cb, mod) => function __require() {
    return mod || (0, cb[__getOwnPropNames(cb)[0]])((mod = { exports: {} }).exports, mod), mod.exports;
  };
  var require_utils = __commonJS({
    "work/g2/node_modules/qrcode/lib/core/utils.js"(exports) {
      var toSJISFunction;
      var CODEWORDS_COUNT = [
        0,
        // Not used
        26,
        44,
        70,
        100,
        134,
        172,
        196,
        242,
        292,
        346,
        404,
        466,
        532,
        581,
        655,
        733,
        815,
        901,
        991,
        1085,
        1156,
        1258,
        1364,
        1474,
        1588,
        1706,
        1828,
        1921,
        2051,
        2185,
        2323,
        2465,
        2611,
        2761,
        2876,
        3034,
        3196,
        3362,
        3532,
        3706
      ];
      exports.getSymbolSize = function getSymbolSize(version) {
        if (!version) throw new Error('"version" cannot be null or undefined');
        if (version < 1 || version > 40) throw new Error('"version" should be in range from 1 to 40');
        return version * 4 + 17;
      };
      exports.getSymbolTotalCodewords = function getSymbolTotalCodewords(version) {
        return CODEWORDS_COUNT[version];
      };
      exports.getBCHDigit = function(data) {
        let digit = 0;
        while (data !== 0) {
          digit++;
          data >>>= 1;
        }
        return digit;
      };
      exports.setToSJISFunction = function setToSJISFunction(f) {
        if (typeof f !== "function") {
          throw new Error('"toSJISFunc" is not a valid function.');
        }
        toSJISFunction = f;
      };
      exports.isKanjiModeEnabled = function() {
        return typeof toSJISFunction !== "undefined";
      };
      exports.toSJIS = function toSJIS(kanji) {
        return toSJISFunction(kanji);
      };
    }
  });
  var require_error_correction_level = __commonJS({
    "work/g2/node_modules/qrcode/lib/core/error-correction-level.js"(exports) {
      exports.L = { bit: 1 };
      exports.M = { bit: 0 };
      exports.Q = { bit: 3 };
      exports.H = { bit: 2 };
      function fromString(string) {
        if (typeof string !== "string") {
          throw new Error("Param is not a string");
        }
        const lcStr = string.toLowerCase();
        switch (lcStr) {
          case "l":
          case "low":
            return exports.L;
          case "m":
          case "medium":
            return exports.M;
          case "q":
          case "quartile":
            return exports.Q;
          case "h":
          case "high":
            return exports.H;
          default:
            throw new Error("Unknown EC Level: " + string);
        }
      }
      exports.isValid = function isValid(level) {
        return level && typeof level.bit !== "undefined" && level.bit >= 0 && level.bit < 4;
      };
      exports.from = function from(value, defaultValue) {
        if (exports.isValid(value)) {
          return value;
        }
        try {
          return fromString(value);
        } catch (e) {
          return defaultValue;
        }
      };
    }
  });
  var require_bit_buffer = __commonJS({
    "work/g2/node_modules/qrcode/lib/core/bit-buffer.js"(exports, module) {
      function BitBuffer() {
        this.buffer = [];
        this.length = 0;
      }
      BitBuffer.prototype = {
        get: function(index) {
          const bufIndex = Math.floor(index / 8);
          return (this.buffer[bufIndex] >>> 7 - index % 8 & 1) === 1;
        },
        put: function(num, length) {
          for (let i = 0; i < length; i++) {
            this.putBit((num >>> length - i - 1 & 1) === 1);
          }
        },
        getLengthInBits: function() {
          return this.length;
        },
        putBit: function(bit) {
          const bufIndex = Math.floor(this.length / 8);
          if (this.buffer.length <= bufIndex) {
            this.buffer.push(0);
          }
          if (bit) {
            this.buffer[bufIndex] |= 128 >>> this.length % 8;
          }
          this.length++;
        }
      };
      module.exports = BitBuffer;
    }
  });
  var require_bit_matrix = __commonJS({
    "work/g2/node_modules/qrcode/lib/core/bit-matrix.js"(exports, module) {
      function BitMatrix(size) {
        if (!size || size < 1) {
          throw new Error("BitMatrix size must be defined and greater than 0");
        }
        this.size = size;
        this.data = new Uint8Array(size * size);
        this.reservedBit = new Uint8Array(size * size);
      }
      BitMatrix.prototype.set = function(row, col, value, reserved) {
        const index = row * this.size + col;
        this.data[index] = value;
        if (reserved) this.reservedBit[index] = true;
      };
      BitMatrix.prototype.get = function(row, col) {
        return this.data[row * this.size + col];
      };
      BitMatrix.prototype.xor = function(row, col, value) {
        this.data[row * this.size + col] ^= value;
      };
      BitMatrix.prototype.isReserved = function(row, col) {
        return this.reservedBit[row * this.size + col];
      };
      module.exports = BitMatrix;
    }
  });
  var require_alignment_pattern = __commonJS({
    "work/g2/node_modules/qrcode/lib/core/alignment-pattern.js"(exports) {
      var getSymbolSize = require_utils().getSymbolSize;
      exports.getRowColCoords = function getRowColCoords(version) {
        if (version === 1) return [];
        const posCount = Math.floor(version / 7) + 2;
        const size = getSymbolSize(version);
        const intervals = size === 145 ? 26 : Math.ceil((size - 13) / (2 * posCount - 2)) * 2;
        const positions = [size - 7];
        for (let i = 1; i < posCount - 1; i++) {
          positions[i] = positions[i - 1] - intervals;
        }
        positions.push(6);
        return positions.reverse();
      };
      exports.getPositions = function getPositions(version) {
        const coords = [];
        const pos = exports.getRowColCoords(version);
        const posLength = pos.length;
        for (let i = 0; i < posLength; i++) {
          for (let j = 0; j < posLength; j++) {
            if (i === 0 && j === 0 || // top-left
            i === 0 && j === posLength - 1 || // bottom-left
            i === posLength - 1 && j === 0) {
              continue;
            }
            coords.push([pos[i], pos[j]]);
          }
        }
        return coords;
      };
    }
  });
  var require_finder_pattern = __commonJS({
    "work/g2/node_modules/qrcode/lib/core/finder-pattern.js"(exports) {
      var getSymbolSize = require_utils().getSymbolSize;
      var FINDER_PATTERN_SIZE = 7;
      exports.getPositions = function getPositions(version) {
        const size = getSymbolSize(version);
        return [
          // top-left
          [0, 0],
          // top-right
          [size - FINDER_PATTERN_SIZE, 0],
          // bottom-left
          [0, size - FINDER_PATTERN_SIZE]
        ];
      };
    }
  });
  var require_mask_pattern = __commonJS({
    "work/g2/node_modules/qrcode/lib/core/mask-pattern.js"(exports) {
      exports.Patterns = {
        PATTERN000: 0,
        PATTERN001: 1,
        PATTERN010: 2,
        PATTERN011: 3,
        PATTERN100: 4,
        PATTERN101: 5,
        PATTERN110: 6,
        PATTERN111: 7
      };
      var PenaltyScores = {
        N1: 3,
        N2: 3,
        N3: 40,
        N4: 10
      };
      exports.isValid = function isValid(mask) {
        return mask != null && mask !== "" && !isNaN(mask) && mask >= 0 && mask <= 7;
      };
      exports.from = function from(value) {
        return exports.isValid(value) ? parseInt(value, 10) : void 0;
      };
      exports.getPenaltyN1 = function getPenaltyN1(data) {
        const size = data.size;
        let points = 0;
        let sameCountCol = 0;
        let sameCountRow = 0;
        let lastCol = null;
        let lastRow = null;
        for (let row = 0; row < size; row++) {
          sameCountCol = sameCountRow = 0;
          lastCol = lastRow = null;
          for (let col = 0; col < size; col++) {
            let module2 = data.get(row, col);
            if (module2 === lastCol) {
              sameCountCol++;
            } else {
              if (sameCountCol >= 5) points += PenaltyScores.N1 + (sameCountCol - 5);
              lastCol = module2;
              sameCountCol = 1;
            }
            module2 = data.get(col, row);
            if (module2 === lastRow) {
              sameCountRow++;
            } else {
              if (sameCountRow >= 5) points += PenaltyScores.N1 + (sameCountRow - 5);
              lastRow = module2;
              sameCountRow = 1;
            }
          }
          if (sameCountCol >= 5) points += PenaltyScores.N1 + (sameCountCol - 5);
          if (sameCountRow >= 5) points += PenaltyScores.N1 + (sameCountRow - 5);
        }
        return points;
      };
      exports.getPenaltyN2 = function getPenaltyN2(data) {
        const size = data.size;
        let points = 0;
        for (let row = 0; row < size - 1; row++) {
          for (let col = 0; col < size - 1; col++) {
            const last = data.get(row, col) + data.get(row, col + 1) + data.get(row + 1, col) + data.get(row + 1, col + 1);
            if (last === 4 || last === 0) points++;
          }
        }
        return points * PenaltyScores.N2;
      };
      exports.getPenaltyN3 = function getPenaltyN3(data) {
        const size = data.size;
        let points = 0;
        let bitsCol = 0;
        let bitsRow = 0;
        for (let row = 0; row < size; row++) {
          bitsCol = bitsRow = 0;
          for (let col = 0; col < size; col++) {
            bitsCol = bitsCol << 1 & 2047 | data.get(row, col);
            if (col >= 10 && (bitsCol === 1488 || bitsCol === 93)) points++;
            bitsRow = bitsRow << 1 & 2047 | data.get(col, row);
            if (col >= 10 && (bitsRow === 1488 || bitsRow === 93)) points++;
          }
        }
        return points * PenaltyScores.N3;
      };
      exports.getPenaltyN4 = function getPenaltyN4(data) {
        let darkCount = 0;
        const modulesCount = data.data.length;
        for (let i = 0; i < modulesCount; i++) darkCount += data.data[i];
        const k = Math.abs(Math.ceil(darkCount * 100 / modulesCount / 5) - 10);
        return k * PenaltyScores.N4;
      };
      function getMaskAt(maskPattern, i, j) {
        switch (maskPattern) {
          case exports.Patterns.PATTERN000:
            return (i + j) % 2 === 0;
          case exports.Patterns.PATTERN001:
            return i % 2 === 0;
          case exports.Patterns.PATTERN010:
            return j % 3 === 0;
          case exports.Patterns.PATTERN011:
            return (i + j) % 3 === 0;
          case exports.Patterns.PATTERN100:
            return (Math.floor(i / 2) + Math.floor(j / 3)) % 2 === 0;
          case exports.Patterns.PATTERN101:
            return i * j % 2 + i * j % 3 === 0;
          case exports.Patterns.PATTERN110:
            return (i * j % 2 + i * j % 3) % 2 === 0;
          case exports.Patterns.PATTERN111:
            return (i * j % 3 + (i + j) % 2) % 2 === 0;
          default:
            throw new Error("bad maskPattern:" + maskPattern);
        }
      }
      exports.applyMask = function applyMask(pattern, data) {
        const size = data.size;
        for (let col = 0; col < size; col++) {
          for (let row = 0; row < size; row++) {
            if (data.isReserved(row, col)) continue;
            data.xor(row, col, getMaskAt(pattern, row, col));
          }
        }
      };
      exports.getBestMask = function getBestMask(data, setupFormatFunc) {
        const numPatterns = Object.keys(exports.Patterns).length;
        let bestPattern = 0;
        let lowerPenalty = Infinity;
        for (let p = 0; p < numPatterns; p++) {
          setupFormatFunc(p);
          exports.applyMask(p, data);
          const penalty = exports.getPenaltyN1(data) + exports.getPenaltyN2(data) + exports.getPenaltyN3(data) + exports.getPenaltyN4(data);
          exports.applyMask(p, data);
          if (penalty < lowerPenalty) {
            lowerPenalty = penalty;
            bestPattern = p;
          }
        }
        return bestPattern;
      };
    }
  });
  var require_error_correction_code = __commonJS({
    "work/g2/node_modules/qrcode/lib/core/error-correction-code.js"(exports) {
      var ECLevel = require_error_correction_level();
      var EC_BLOCKS_TABLE = [
        // L  M  Q  H
        1,
        1,
        1,
        1,
        1,
        1,
        1,
        1,
        1,
        1,
        2,
        2,
        1,
        2,
        2,
        4,
        1,
        2,
        4,
        4,
        2,
        4,
        4,
        4,
        2,
        4,
        6,
        5,
        2,
        4,
        6,
        6,
        2,
        5,
        8,
        8,
        4,
        5,
        8,
        8,
        4,
        5,
        8,
        11,
        4,
        8,
        10,
        11,
        4,
        9,
        12,
        16,
        4,
        9,
        16,
        16,
        6,
        10,
        12,
        18,
        6,
        10,
        17,
        16,
        6,
        11,
        16,
        19,
        6,
        13,
        18,
        21,
        7,
        14,
        21,
        25,
        8,
        16,
        20,
        25,
        8,
        17,
        23,
        25,
        9,
        17,
        23,
        34,
        9,
        18,
        25,
        30,
        10,
        20,
        27,
        32,
        12,
        21,
        29,
        35,
        12,
        23,
        34,
        37,
        12,
        25,
        34,
        40,
        13,
        26,
        35,
        42,
        14,
        28,
        38,
        45,
        15,
        29,
        40,
        48,
        16,
        31,
        43,
        51,
        17,
        33,
        45,
        54,
        18,
        35,
        48,
        57,
        19,
        37,
        51,
        60,
        19,
        38,
        53,
        63,
        20,
        40,
        56,
        66,
        21,
        43,
        59,
        70,
        22,
        45,
        62,
        74,
        24,
        47,
        65,
        77,
        25,
        49,
        68,
        81
      ];
      var EC_CODEWORDS_TABLE = [
        // L  M  Q  H
        7,
        10,
        13,
        17,
        10,
        16,
        22,
        28,
        15,
        26,
        36,
        44,
        20,
        36,
        52,
        64,
        26,
        48,
        72,
        88,
        36,
        64,
        96,
        112,
        40,
        72,
        108,
        130,
        48,
        88,
        132,
        156,
        60,
        110,
        160,
        192,
        72,
        130,
        192,
        224,
        80,
        150,
        224,
        264,
        96,
        176,
        260,
        308,
        104,
        198,
        288,
        352,
        120,
        216,
        320,
        384,
        132,
        240,
        360,
        432,
        144,
        280,
        408,
        480,
        168,
        308,
        448,
        532,
        180,
        338,
        504,
        588,
        196,
        364,
        546,
        650,
        224,
        416,
        600,
        700,
        224,
        442,
        644,
        750,
        252,
        476,
        690,
        816,
        270,
        504,
        750,
        900,
        300,
        560,
        810,
        960,
        312,
        588,
        870,
        1050,
        336,
        644,
        952,
        1110,
        360,
        700,
        1020,
        1200,
        390,
        728,
        1050,
        1260,
        420,
        784,
        1140,
        1350,
        450,
        812,
        1200,
        1440,
        480,
        868,
        1290,
        1530,
        510,
        924,
        1350,
        1620,
        540,
        980,
        1440,
        1710,
        570,
        1036,
        1530,
        1800,
        570,
        1064,
        1590,
        1890,
        600,
        1120,
        1680,
        1980,
        630,
        1204,
        1770,
        2100,
        660,
        1260,
        1860,
        2220,
        720,
        1316,
        1950,
        2310,
        750,
        1372,
        2040,
        2430
      ];
      exports.getBlocksCount = function getBlocksCount(version, errorCorrectionLevel) {
        switch (errorCorrectionLevel) {
          case ECLevel.L:
            return EC_BLOCKS_TABLE[(version - 1) * 4 + 0];
          case ECLevel.M:
            return EC_BLOCKS_TABLE[(version - 1) * 4 + 1];
          case ECLevel.Q:
            return EC_BLOCKS_TABLE[(version - 1) * 4 + 2];
          case ECLevel.H:
            return EC_BLOCKS_TABLE[(version - 1) * 4 + 3];
          default:
            return void 0;
        }
      };
      exports.getTotalCodewordsCount = function getTotalCodewordsCount(version, errorCorrectionLevel) {
        switch (errorCorrectionLevel) {
          case ECLevel.L:
            return EC_CODEWORDS_TABLE[(version - 1) * 4 + 0];
          case ECLevel.M:
            return EC_CODEWORDS_TABLE[(version - 1) * 4 + 1];
          case ECLevel.Q:
            return EC_CODEWORDS_TABLE[(version - 1) * 4 + 2];
          case ECLevel.H:
            return EC_CODEWORDS_TABLE[(version - 1) * 4 + 3];
          default:
            return void 0;
        }
      };
    }
  });
  var require_galois_field = __commonJS({
    "work/g2/node_modules/qrcode/lib/core/galois-field.js"(exports) {
      var EXP_TABLE = new Uint8Array(512);
      var LOG_TABLE = new Uint8Array(256);
      (function initTables() {
        let x = 1;
        for (let i = 0; i < 255; i++) {
          EXP_TABLE[i] = x;
          LOG_TABLE[x] = i;
          x <<= 1;
          if (x & 256) {
            x ^= 285;
          }
        }
        for (let i = 255; i < 512; i++) {
          EXP_TABLE[i] = EXP_TABLE[i - 255];
        }
      })();
      exports.log = function log(n) {
        if (n < 1) throw new Error("log(" + n + ")");
        return LOG_TABLE[n];
      };
      exports.exp = function exp(n) {
        return EXP_TABLE[n];
      };
      exports.mul = function mul(x, y) {
        if (x === 0 || y === 0) return 0;
        return EXP_TABLE[LOG_TABLE[x] + LOG_TABLE[y]];
      };
    }
  });
  var require_polynomial = __commonJS({
    "work/g2/node_modules/qrcode/lib/core/polynomial.js"(exports) {
      var GF = require_galois_field();
      exports.mul = function mul(p1, p2) {
        const coeff = new Uint8Array(p1.length + p2.length - 1);
        for (let i = 0; i < p1.length; i++) {
          for (let j = 0; j < p2.length; j++) {
            coeff[i + j] ^= GF.mul(p1[i], p2[j]);
          }
        }
        return coeff;
      };
      exports.mod = function mod(divident, divisor) {
        let result = new Uint8Array(divident);
        while (result.length - divisor.length >= 0) {
          const coeff = result[0];
          for (let i = 0; i < divisor.length; i++) {
            result[i] ^= GF.mul(divisor[i], coeff);
          }
          let offset = 0;
          while (offset < result.length && result[offset] === 0) offset++;
          result = result.slice(offset);
        }
        return result;
      };
      exports.generateECPolynomial = function generateECPolynomial(degree) {
        let poly = new Uint8Array([1]);
        for (let i = 0; i < degree; i++) {
          poly = exports.mul(poly, new Uint8Array([1, GF.exp(i)]));
        }
        return poly;
      };
    }
  });
  var require_reed_solomon_encoder = __commonJS({
    "work/g2/node_modules/qrcode/lib/core/reed-solomon-encoder.js"(exports, module) {
      var Polynomial = require_polynomial();
      function ReedSolomonEncoder(degree) {
        this.genPoly = void 0;
        this.degree = degree;
        if (this.degree) this.initialize(this.degree);
      }
      ReedSolomonEncoder.prototype.initialize = function initialize(degree) {
        this.degree = degree;
        this.genPoly = Polynomial.generateECPolynomial(this.degree);
      };
      ReedSolomonEncoder.prototype.encode = function encode(data) {
        if (!this.genPoly) {
          throw new Error("Encoder not initialized");
        }
        const paddedData = new Uint8Array(data.length + this.degree);
        paddedData.set(data);
        const remainder = Polynomial.mod(paddedData, this.genPoly);
        const start = this.degree - remainder.length;
        if (start > 0) {
          const buff = new Uint8Array(this.degree);
          buff.set(remainder, start);
          return buff;
        }
        return remainder;
      };
      module.exports = ReedSolomonEncoder;
    }
  });
  var require_version_check = __commonJS({
    "work/g2/node_modules/qrcode/lib/core/version-check.js"(exports) {
      exports.isValid = function isValid(version) {
        return !isNaN(version) && version >= 1 && version <= 40;
      };
    }
  });
  var require_regex = __commonJS({
    "work/g2/node_modules/qrcode/lib/core/regex.js"(exports) {
      var numeric = "[0-9]+";
      var alphanumeric = "[A-Z $%*+\\-./:]+";
      var kanji = "(?:[u3000-u303F]|[u3040-u309F]|[u30A0-u30FF]|[uFF00-uFFEF]|[u4E00-u9FAF]|[u2605-u2606]|[u2190-u2195]|u203B|[u2010u2015u2018u2019u2025u2026u201Cu201Du2225u2260]|[u0391-u0451]|[u00A7u00A8u00B1u00B4u00D7u00F7])+";
      kanji = kanji.replace(/u/g, "\\u");
      var byte = "(?:(?![A-Z0-9 $%*+\\-./:]|" + kanji + ")(?:.|[\r\n]))+";
      exports.KANJI = new RegExp(kanji, "g");
      exports.BYTE_KANJI = new RegExp("[^A-Z0-9 $%*+\\-./:]+", "g");
      exports.BYTE = new RegExp(byte, "g");
      exports.NUMERIC = new RegExp(numeric, "g");
      exports.ALPHANUMERIC = new RegExp(alphanumeric, "g");
      var TEST_KANJI = new RegExp("^" + kanji + "$");
      var TEST_NUMERIC = new RegExp("^" + numeric + "$");
      var TEST_ALPHANUMERIC = new RegExp("^[A-Z0-9 $%*+\\-./:]+$");
      exports.testKanji = function testKanji(str) {
        return TEST_KANJI.test(str);
      };
      exports.testNumeric = function testNumeric(str) {
        return TEST_NUMERIC.test(str);
      };
      exports.testAlphanumeric = function testAlphanumeric(str) {
        return TEST_ALPHANUMERIC.test(str);
      };
    }
  });
  var require_mode = __commonJS({
    "work/g2/node_modules/qrcode/lib/core/mode.js"(exports) {
      var VersionCheck = require_version_check();
      var Regex = require_regex();
      exports.NUMERIC = {
        id: "Numeric",
        bit: 1 << 0,
        ccBits: [10, 12, 14]
      };
      exports.ALPHANUMERIC = {
        id: "Alphanumeric",
        bit: 1 << 1,
        ccBits: [9, 11, 13]
      };
      exports.BYTE = {
        id: "Byte",
        bit: 1 << 2,
        ccBits: [8, 16, 16]
      };
      exports.KANJI = {
        id: "Kanji",
        bit: 1 << 3,
        ccBits: [8, 10, 12]
      };
      exports.MIXED = {
        bit: -1
      };
      exports.getCharCountIndicator = function getCharCountIndicator(mode, version) {
        if (!mode.ccBits) throw new Error("Invalid mode: " + mode);
        if (!VersionCheck.isValid(version)) {
          throw new Error("Invalid version: " + version);
        }
        if (version >= 1 && version < 10) return mode.ccBits[0];
        else if (version < 27) return mode.ccBits[1];
        return mode.ccBits[2];
      };
      exports.getBestModeForData = function getBestModeForData(dataStr) {
        if (Regex.testNumeric(dataStr)) return exports.NUMERIC;
        else if (Regex.testAlphanumeric(dataStr)) return exports.ALPHANUMERIC;
        else if (Regex.testKanji(dataStr)) return exports.KANJI;
        else return exports.BYTE;
      };
      exports.toString = function toString(mode) {
        if (mode && mode.id) return mode.id;
        throw new Error("Invalid mode");
      };
      exports.isValid = function isValid(mode) {
        return mode && mode.bit && mode.ccBits;
      };
      function fromString(string) {
        if (typeof string !== "string") {
          throw new Error("Param is not a string");
        }
        const lcStr = string.toLowerCase();
        switch (lcStr) {
          case "numeric":
            return exports.NUMERIC;
          case "alphanumeric":
            return exports.ALPHANUMERIC;
          case "kanji":
            return exports.KANJI;
          case "byte":
            return exports.BYTE;
          default:
            throw new Error("Unknown mode: " + string);
        }
      }
      exports.from = function from(value, defaultValue) {
        if (exports.isValid(value)) {
          return value;
        }
        try {
          return fromString(value);
        } catch (e) {
          return defaultValue;
        }
      };
    }
  });
  var require_version = __commonJS({
    "work/g2/node_modules/qrcode/lib/core/version.js"(exports) {
      var Utils = require_utils();
      var ECCode = require_error_correction_code();
      var ECLevel = require_error_correction_level();
      var Mode = require_mode();
      var VersionCheck = require_version_check();
      var G18 = 1 << 12 | 1 << 11 | 1 << 10 | 1 << 9 | 1 << 8 | 1 << 5 | 1 << 2 | 1 << 0;
      var G18_BCH = Utils.getBCHDigit(G18);
      function getBestVersionForDataLength(mode, length, errorCorrectionLevel) {
        for (let currentVersion = 1; currentVersion <= 40; currentVersion++) {
          if (length <= exports.getCapacity(currentVersion, errorCorrectionLevel, mode)) {
            return currentVersion;
          }
        }
        return void 0;
      }
      function getReservedBitsCount(mode, version) {
        return Mode.getCharCountIndicator(mode, version) + 4;
      }
      function getTotalBitsFromDataArray(segments, version) {
        let totalBits = 0;
        segments.forEach(function(data) {
          const reservedBits = getReservedBitsCount(data.mode, version);
          totalBits += reservedBits + data.getBitsLength();
        });
        return totalBits;
      }
      function getBestVersionForMixedData(segments, errorCorrectionLevel) {
        for (let currentVersion = 1; currentVersion <= 40; currentVersion++) {
          const length = getTotalBitsFromDataArray(segments, currentVersion);
          if (length <= exports.getCapacity(currentVersion, errorCorrectionLevel, Mode.MIXED)) {
            return currentVersion;
          }
        }
        return void 0;
      }
      exports.from = function from(value, defaultValue) {
        if (VersionCheck.isValid(value)) {
          return parseInt(value, 10);
        }
        return defaultValue;
      };
      exports.getCapacity = function getCapacity(version, errorCorrectionLevel, mode) {
        if (!VersionCheck.isValid(version)) {
          throw new Error("Invalid QR Code version");
        }
        if (typeof mode === "undefined") mode = Mode.BYTE;
        const totalCodewords = Utils.getSymbolTotalCodewords(version);
        const ecTotalCodewords = ECCode.getTotalCodewordsCount(version, errorCorrectionLevel);
        const dataTotalCodewordsBits = (totalCodewords - ecTotalCodewords) * 8;
        if (mode === Mode.MIXED) return dataTotalCodewordsBits;
        const usableBits = dataTotalCodewordsBits - getReservedBitsCount(mode, version);
        switch (mode) {
          case Mode.NUMERIC:
            return Math.floor(usableBits / 10 * 3);
          case Mode.ALPHANUMERIC:
            return Math.floor(usableBits / 11 * 2);
          case Mode.KANJI:
            return Math.floor(usableBits / 13);
          case Mode.BYTE:
          default:
            return Math.floor(usableBits / 8);
        }
      };
      exports.getBestVersionForData = function getBestVersionForData(data, errorCorrectionLevel) {
        let seg;
        const ecl = ECLevel.from(errorCorrectionLevel, ECLevel.M);
        if (Array.isArray(data)) {
          if (data.length > 1) {
            return getBestVersionForMixedData(data, ecl);
          }
          if (data.length === 0) {
            return 1;
          }
          seg = data[0];
        } else {
          seg = data;
        }
        return getBestVersionForDataLength(seg.mode, seg.getLength(), ecl);
      };
      exports.getEncodedBits = function getEncodedBits(version) {
        if (!VersionCheck.isValid(version) || version < 7) {
          throw new Error("Invalid QR Code version");
        }
        let d = version << 12;
        while (Utils.getBCHDigit(d) - G18_BCH >= 0) {
          d ^= G18 << Utils.getBCHDigit(d) - G18_BCH;
        }
        return version << 12 | d;
      };
    }
  });
  var require_format_info = __commonJS({
    "work/g2/node_modules/qrcode/lib/core/format-info.js"(exports) {
      var Utils = require_utils();
      var G15 = 1 << 10 | 1 << 8 | 1 << 5 | 1 << 4 | 1 << 2 | 1 << 1 | 1 << 0;
      var G15_MASK = 1 << 14 | 1 << 12 | 1 << 10 | 1 << 4 | 1 << 1;
      var G15_BCH = Utils.getBCHDigit(G15);
      exports.getEncodedBits = function getEncodedBits(errorCorrectionLevel, mask) {
        const data = errorCorrectionLevel.bit << 3 | mask;
        let d = data << 10;
        while (Utils.getBCHDigit(d) - G15_BCH >= 0) {
          d ^= G15 << Utils.getBCHDigit(d) - G15_BCH;
        }
        return (data << 10 | d) ^ G15_MASK;
      };
    }
  });
  var require_numeric_data = __commonJS({
    "work/g2/node_modules/qrcode/lib/core/numeric-data.js"(exports, module) {
      var Mode = require_mode();
      function NumericData(data) {
        this.mode = Mode.NUMERIC;
        this.data = data.toString();
      }
      NumericData.getBitsLength = function getBitsLength(length) {
        return 10 * Math.floor(length / 3) + (length % 3 ? length % 3 * 3 + 1 : 0);
      };
      NumericData.prototype.getLength = function getLength() {
        return this.data.length;
      };
      NumericData.prototype.getBitsLength = function getBitsLength() {
        return NumericData.getBitsLength(this.data.length);
      };
      NumericData.prototype.write = function write(bitBuffer) {
        let i, group, value;
        for (i = 0; i + 3 <= this.data.length; i += 3) {
          group = this.data.substr(i, 3);
          value = parseInt(group, 10);
          bitBuffer.put(value, 10);
        }
        const remainingNum = this.data.length - i;
        if (remainingNum > 0) {
          group = this.data.substr(i);
          value = parseInt(group, 10);
          bitBuffer.put(value, remainingNum * 3 + 1);
        }
      };
      module.exports = NumericData;
    }
  });
  var require_alphanumeric_data = __commonJS({
    "work/g2/node_modules/qrcode/lib/core/alphanumeric-data.js"(exports, module) {
      var Mode = require_mode();
      var ALPHA_NUM_CHARS = [
        "0",
        "1",
        "2",
        "3",
        "4",
        "5",
        "6",
        "7",
        "8",
        "9",
        "A",
        "B",
        "C",
        "D",
        "E",
        "F",
        "G",
        "H",
        "I",
        "J",
        "K",
        "L",
        "M",
        "N",
        "O",
        "P",
        "Q",
        "R",
        "S",
        "T",
        "U",
        "V",
        "W",
        "X",
        "Y",
        "Z",
        " ",
        "$",
        "%",
        "*",
        "+",
        "-",
        ".",
        "/",
        ":"
      ];
      function AlphanumericData(data) {
        this.mode = Mode.ALPHANUMERIC;
        this.data = data;
      }
      AlphanumericData.getBitsLength = function getBitsLength(length) {
        return 11 * Math.floor(length / 2) + 6 * (length % 2);
      };
      AlphanumericData.prototype.getLength = function getLength() {
        return this.data.length;
      };
      AlphanumericData.prototype.getBitsLength = function getBitsLength() {
        return AlphanumericData.getBitsLength(this.data.length);
      };
      AlphanumericData.prototype.write = function write(bitBuffer) {
        let i;
        for (i = 0; i + 2 <= this.data.length; i += 2) {
          let value = ALPHA_NUM_CHARS.indexOf(this.data[i]) * 45;
          value += ALPHA_NUM_CHARS.indexOf(this.data[i + 1]);
          bitBuffer.put(value, 11);
        }
        if (this.data.length % 2) {
          bitBuffer.put(ALPHA_NUM_CHARS.indexOf(this.data[i]), 6);
        }
      };
      module.exports = AlphanumericData;
    }
  });
  var require_byte_data = __commonJS({
    "work/g2/node_modules/qrcode/lib/core/byte-data.js"(exports, module) {
      var Mode = require_mode();
      function ByteData(data) {
        this.mode = Mode.BYTE;
        if (typeof data === "string") {
          this.data = new TextEncoder().encode(data);
        } else {
          this.data = new Uint8Array(data);
        }
      }
      ByteData.getBitsLength = function getBitsLength(length) {
        return length * 8;
      };
      ByteData.prototype.getLength = function getLength() {
        return this.data.length;
      };
      ByteData.prototype.getBitsLength = function getBitsLength() {
        return ByteData.getBitsLength(this.data.length);
      };
      ByteData.prototype.write = function(bitBuffer) {
        for (let i = 0, l = this.data.length; i < l; i++) {
          bitBuffer.put(this.data[i], 8);
        }
      };
      module.exports = ByteData;
    }
  });
  var require_kanji_data = __commonJS({
    "work/g2/node_modules/qrcode/lib/core/kanji-data.js"(exports, module) {
      var Mode = require_mode();
      var Utils = require_utils();
      function KanjiData(data) {
        this.mode = Mode.KANJI;
        this.data = data;
      }
      KanjiData.getBitsLength = function getBitsLength(length) {
        return length * 13;
      };
      KanjiData.prototype.getLength = function getLength() {
        return this.data.length;
      };
      KanjiData.prototype.getBitsLength = function getBitsLength() {
        return KanjiData.getBitsLength(this.data.length);
      };
      KanjiData.prototype.write = function(bitBuffer) {
        let i;
        for (i = 0; i < this.data.length; i++) {
          let value = Utils.toSJIS(this.data[i]);
          if (value >= 33088 && value <= 40956) {
            value -= 33088;
          } else if (value >= 57408 && value <= 60351) {
            value -= 49472;
          } else {
            throw new Error(
              "Invalid SJIS character: " + this.data[i] + "\nMake sure your charset is UTF-8"
            );
          }
          value = (value >>> 8 & 255) * 192 + (value & 255);
          bitBuffer.put(value, 13);
        }
      };
      module.exports = KanjiData;
    }
  });
  var require_dijkstra = __commonJS({
    "work/g2/node_modules/dijkstrajs/dijkstra.js"(exports, module) {
      "use strict";
      var dijkstra = {
        single_source_shortest_paths: function(graph, s, d) {
          var predecessors = {};
          var costs = {};
          costs[s] = 0;
          var open = dijkstra.PriorityQueue.make();
          open.push(s, 0);
          var closest, u, v, cost_of_s_to_u, adjacent_nodes, cost_of_e, cost_of_s_to_u_plus_cost_of_e, cost_of_s_to_v, first_visit;
          while (!open.empty()) {
            closest = open.pop();
            u = closest.value;
            cost_of_s_to_u = closest.cost;
            adjacent_nodes = graph[u] || {};
            for (v in adjacent_nodes) {
              if (adjacent_nodes.hasOwnProperty(v)) {
                cost_of_e = adjacent_nodes[v];
                cost_of_s_to_u_plus_cost_of_e = cost_of_s_to_u + cost_of_e;
                cost_of_s_to_v = costs[v];
                first_visit = typeof costs[v] === "undefined";
                if (first_visit || cost_of_s_to_v > cost_of_s_to_u_plus_cost_of_e) {
                  costs[v] = cost_of_s_to_u_plus_cost_of_e;
                  open.push(v, cost_of_s_to_u_plus_cost_of_e);
                  predecessors[v] = u;
                }
              }
            }
          }
          if (typeof d !== "undefined" && typeof costs[d] === "undefined") {
            var msg = ["Could not find a path from ", s, " to ", d, "."].join("");
            throw new Error(msg);
          }
          return predecessors;
        },
        extract_shortest_path_from_predecessor_list: function(predecessors, d) {
          var nodes = [];
          var u = d;
          var predecessor;
          while (u) {
            nodes.push(u);
            predecessor = predecessors[u];
            u = predecessors[u];
          }
          nodes.reverse();
          return nodes;
        },
        find_path: function(graph, s, d) {
          var predecessors = dijkstra.single_source_shortest_paths(graph, s, d);
          return dijkstra.extract_shortest_path_from_predecessor_list(
            predecessors,
            d
          );
        },
        /**
         * A very naive priority queue implementation.
         */
        PriorityQueue: {
          make: function(opts) {
            var T = dijkstra.PriorityQueue, t = {}, key;
            opts = opts || {};
            for (key in T) {
              if (T.hasOwnProperty(key)) {
                t[key] = T[key];
              }
            }
            t.queue = [];
            t.sorter = opts.sorter || T.default_sorter;
            return t;
          },
          default_sorter: function(a, b) {
            return a.cost - b.cost;
          },
          /**
           * Add a new item to the queue and ensure the highest priority element
           * is at the front of the queue.
           */
          push: function(value, cost) {
            var item = { value, cost };
            this.queue.push(item);
            this.queue.sort(this.sorter);
          },
          /**
           * Return the highest priority element in the queue.
           */
          pop: function() {
            return this.queue.shift();
          },
          empty: function() {
            return this.queue.length === 0;
          }
        }
      };
      if (typeof module !== "undefined") {
        module.exports = dijkstra;
      }
    }
  });
  var require_segments = __commonJS({
    "work/g2/node_modules/qrcode/lib/core/segments.js"(exports) {
      var Mode = require_mode();
      var NumericData = require_numeric_data();
      var AlphanumericData = require_alphanumeric_data();
      var ByteData = require_byte_data();
      var KanjiData = require_kanji_data();
      var Regex = require_regex();
      var Utils = require_utils();
      var dijkstra = require_dijkstra();
      function getStringByteLength(str) {
        return unescape(encodeURIComponent(str)).length;
      }
      function getSegments(regex, mode, str) {
        const segments = [];
        let result;
        while ((result = regex.exec(str)) !== null) {
          segments.push({
            data: result[0],
            index: result.index,
            mode,
            length: result[0].length
          });
        }
        return segments;
      }
      function getSegmentsFromString(dataStr) {
        const numSegs = getSegments(Regex.NUMERIC, Mode.NUMERIC, dataStr);
        const alphaNumSegs = getSegments(Regex.ALPHANUMERIC, Mode.ALPHANUMERIC, dataStr);
        let byteSegs;
        let kanjiSegs;
        if (Utils.isKanjiModeEnabled()) {
          byteSegs = getSegments(Regex.BYTE, Mode.BYTE, dataStr);
          kanjiSegs = getSegments(Regex.KANJI, Mode.KANJI, dataStr);
        } else {
          byteSegs = getSegments(Regex.BYTE_KANJI, Mode.BYTE, dataStr);
          kanjiSegs = [];
        }
        const segs = numSegs.concat(alphaNumSegs, byteSegs, kanjiSegs);
        return segs.sort(function(s1, s2) {
          return s1.index - s2.index;
        }).map(function(obj) {
          return {
            data: obj.data,
            mode: obj.mode,
            length: obj.length
          };
        });
      }
      function getSegmentBitsLength(length, mode) {
        switch (mode) {
          case Mode.NUMERIC:
            return NumericData.getBitsLength(length);
          case Mode.ALPHANUMERIC:
            return AlphanumericData.getBitsLength(length);
          case Mode.KANJI:
            return KanjiData.getBitsLength(length);
          case Mode.BYTE:
            return ByteData.getBitsLength(length);
        }
      }
      function mergeSegments(segs) {
        return segs.reduce(function(acc, curr) {
          const prevSeg = acc.length - 1 >= 0 ? acc[acc.length - 1] : null;
          if (prevSeg && prevSeg.mode === curr.mode) {
            acc[acc.length - 1].data += curr.data;
            return acc;
          }
          acc.push(curr);
          return acc;
        }, []);
      }
      function buildNodes(segs) {
        const nodes = [];
        for (let i = 0; i < segs.length; i++) {
          const seg = segs[i];
          switch (seg.mode) {
            case Mode.NUMERIC:
              nodes.push([
                seg,
                { data: seg.data, mode: Mode.ALPHANUMERIC, length: seg.length },
                { data: seg.data, mode: Mode.BYTE, length: seg.length }
              ]);
              break;
            case Mode.ALPHANUMERIC:
              nodes.push([
                seg,
                { data: seg.data, mode: Mode.BYTE, length: seg.length }
              ]);
              break;
            case Mode.KANJI:
              nodes.push([
                seg,
                { data: seg.data, mode: Mode.BYTE, length: getStringByteLength(seg.data) }
              ]);
              break;
            case Mode.BYTE:
              nodes.push([
                { data: seg.data, mode: Mode.BYTE, length: getStringByteLength(seg.data) }
              ]);
          }
        }
        return nodes;
      }
      function buildGraph(nodes, version) {
        const table = {};
        const graph = { start: {} };
        let prevNodeIds = ["start"];
        for (let i = 0; i < nodes.length; i++) {
          const nodeGroup = nodes[i];
          const currentNodeIds = [];
          for (let j = 0; j < nodeGroup.length; j++) {
            const node = nodeGroup[j];
            const key = "" + i + j;
            currentNodeIds.push(key);
            table[key] = { node, lastCount: 0 };
            graph[key] = {};
            for (let n = 0; n < prevNodeIds.length; n++) {
              const prevNodeId = prevNodeIds[n];
              if (table[prevNodeId] && table[prevNodeId].node.mode === node.mode) {
                graph[prevNodeId][key] = getSegmentBitsLength(table[prevNodeId].lastCount + node.length, node.mode) - getSegmentBitsLength(table[prevNodeId].lastCount, node.mode);
                table[prevNodeId].lastCount += node.length;
              } else {
                if (table[prevNodeId]) table[prevNodeId].lastCount = node.length;
                graph[prevNodeId][key] = getSegmentBitsLength(node.length, node.mode) + 4 + Mode.getCharCountIndicator(node.mode, version);
              }
            }
          }
          prevNodeIds = currentNodeIds;
        }
        for (let n = 0; n < prevNodeIds.length; n++) {
          graph[prevNodeIds[n]].end = 0;
        }
        return { map: graph, table };
      }
      function buildSingleSegment(data, modesHint) {
        let mode;
        const bestMode = Mode.getBestModeForData(data);
        mode = Mode.from(modesHint, bestMode);
        if (mode !== Mode.BYTE && mode.bit < bestMode.bit) {
          throw new Error('"' + data + '" cannot be encoded with mode ' + Mode.toString(mode) + ".\n Suggested mode is: " + Mode.toString(bestMode));
        }
        if (mode === Mode.KANJI && !Utils.isKanjiModeEnabled()) {
          mode = Mode.BYTE;
        }
        switch (mode) {
          case Mode.NUMERIC:
            return new NumericData(data);
          case Mode.ALPHANUMERIC:
            return new AlphanumericData(data);
          case Mode.KANJI:
            return new KanjiData(data);
          case Mode.BYTE:
            return new ByteData(data);
        }
      }
      exports.fromArray = function fromArray(array) {
        return array.reduce(function(acc, seg) {
          if (typeof seg === "string") {
            acc.push(buildSingleSegment(seg, null));
          } else if (seg.data) {
            acc.push(buildSingleSegment(seg.data, seg.mode));
          }
          return acc;
        }, []);
      };
      exports.fromString = function fromString(data, version) {
        const segs = getSegmentsFromString(data, Utils.isKanjiModeEnabled());
        const nodes = buildNodes(segs);
        const graph = buildGraph(nodes, version);
        const path = dijkstra.find_path(graph.map, "start", "end");
        const optimizedSegs = [];
        for (let i = 1; i < path.length - 1; i++) {
          optimizedSegs.push(graph.table[path[i]].node);
        }
        return exports.fromArray(mergeSegments(optimizedSegs));
      };
      exports.rawSplit = function rawSplit(data) {
        return exports.fromArray(
          getSegmentsFromString(data, Utils.isKanjiModeEnabled())
        );
      };
    }
  });
  var require_qrcode = __commonJS({
    "work/g2/node_modules/qrcode/lib/core/qrcode.js"(exports) {
      var Utils = require_utils();
      var ECLevel = require_error_correction_level();
      var BitBuffer = require_bit_buffer();
      var BitMatrix = require_bit_matrix();
      var AlignmentPattern = require_alignment_pattern();
      var FinderPattern = require_finder_pattern();
      var MaskPattern = require_mask_pattern();
      var ECCode = require_error_correction_code();
      var ReedSolomonEncoder = require_reed_solomon_encoder();
      var Version = require_version();
      var FormatInfo = require_format_info();
      var Mode = require_mode();
      var Segments = require_segments();
      function setupFinderPattern(matrix, version) {
        const size = matrix.size;
        const pos = FinderPattern.getPositions(version);
        for (let i = 0; i < pos.length; i++) {
          const row = pos[i][0];
          const col = pos[i][1];
          for (let r = -1; r <= 7; r++) {
            if (row + r <= -1 || size <= row + r) continue;
            for (let c = -1; c <= 7; c++) {
              if (col + c <= -1 || size <= col + c) continue;
              if (r >= 0 && r <= 6 && (c === 0 || c === 6) || c >= 0 && c <= 6 && (r === 0 || r === 6) || r >= 2 && r <= 4 && c >= 2 && c <= 4) {
                matrix.set(row + r, col + c, true, true);
              } else {
                matrix.set(row + r, col + c, false, true);
              }
            }
          }
        }
      }
      function setupTimingPattern(matrix) {
        const size = matrix.size;
        for (let r = 8; r < size - 8; r++) {
          const value = r % 2 === 0;
          matrix.set(r, 6, value, true);
          matrix.set(6, r, value, true);
        }
      }
      function setupAlignmentPattern(matrix, version) {
        const pos = AlignmentPattern.getPositions(version);
        for (let i = 0; i < pos.length; i++) {
          const row = pos[i][0];
          const col = pos[i][1];
          for (let r = -2; r <= 2; r++) {
            for (let c = -2; c <= 2; c++) {
              if (r === -2 || r === 2 || c === -2 || c === 2 || r === 0 && c === 0) {
                matrix.set(row + r, col + c, true, true);
              } else {
                matrix.set(row + r, col + c, false, true);
              }
            }
          }
        }
      }
      function setupVersionInfo(matrix, version) {
        const size = matrix.size;
        const bits = Version.getEncodedBits(version);
        let row, col, mod;
        for (let i = 0; i < 18; i++) {
          row = Math.floor(i / 3);
          col = i % 3 + size - 8 - 3;
          mod = (bits >> i & 1) === 1;
          matrix.set(row, col, mod, true);
          matrix.set(col, row, mod, true);
        }
      }
      function setupFormatInfo(matrix, errorCorrectionLevel, maskPattern) {
        const size = matrix.size;
        const bits = FormatInfo.getEncodedBits(errorCorrectionLevel, maskPattern);
        let i, mod;
        for (i = 0; i < 15; i++) {
          mod = (bits >> i & 1) === 1;
          if (i < 6) {
            matrix.set(i, 8, mod, true);
          } else if (i < 8) {
            matrix.set(i + 1, 8, mod, true);
          } else {
            matrix.set(size - 15 + i, 8, mod, true);
          }
          if (i < 8) {
            matrix.set(8, size - i - 1, mod, true);
          } else if (i < 9) {
            matrix.set(8, 15 - i - 1 + 1, mod, true);
          } else {
            matrix.set(8, 15 - i - 1, mod, true);
          }
        }
        matrix.set(size - 8, 8, 1, true);
      }
      function setupData(matrix, data) {
        const size = matrix.size;
        let inc = -1;
        let row = size - 1;
        let bitIndex = 7;
        let byteIndex = 0;
        for (let col = size - 1; col > 0; col -= 2) {
          if (col === 6) col--;
          while (true) {
            for (let c = 0; c < 2; c++) {
              if (!matrix.isReserved(row, col - c)) {
                let dark = false;
                if (byteIndex < data.length) {
                  dark = (data[byteIndex] >>> bitIndex & 1) === 1;
                }
                matrix.set(row, col - c, dark);
                bitIndex--;
                if (bitIndex === -1) {
                  byteIndex++;
                  bitIndex = 7;
                }
              }
            }
            row += inc;
            if (row < 0 || size <= row) {
              row -= inc;
              inc = -inc;
              break;
            }
          }
        }
      }
      function createData(version, errorCorrectionLevel, segments) {
        const buffer = new BitBuffer();
        segments.forEach(function(data) {
          buffer.put(data.mode.bit, 4);
          buffer.put(data.getLength(), Mode.getCharCountIndicator(data.mode, version));
          data.write(buffer);
        });
        const totalCodewords = Utils.getSymbolTotalCodewords(version);
        const ecTotalCodewords = ECCode.getTotalCodewordsCount(version, errorCorrectionLevel);
        const dataTotalCodewordsBits = (totalCodewords - ecTotalCodewords) * 8;
        if (buffer.getLengthInBits() + 4 <= dataTotalCodewordsBits) {
          buffer.put(0, 4);
        }
        while (buffer.getLengthInBits() % 8 !== 0) {
          buffer.putBit(0);
        }
        const remainingByte = (dataTotalCodewordsBits - buffer.getLengthInBits()) / 8;
        for (let i = 0; i < remainingByte; i++) {
          buffer.put(i % 2 ? 17 : 236, 8);
        }
        return createCodewords(buffer, version, errorCorrectionLevel);
      }
      function createCodewords(bitBuffer, version, errorCorrectionLevel) {
        const totalCodewords = Utils.getSymbolTotalCodewords(version);
        const ecTotalCodewords = ECCode.getTotalCodewordsCount(version, errorCorrectionLevel);
        const dataTotalCodewords = totalCodewords - ecTotalCodewords;
        const ecTotalBlocks = ECCode.getBlocksCount(version, errorCorrectionLevel);
        const blocksInGroup2 = totalCodewords % ecTotalBlocks;
        const blocksInGroup1 = ecTotalBlocks - blocksInGroup2;
        const totalCodewordsInGroup1 = Math.floor(totalCodewords / ecTotalBlocks);
        const dataCodewordsInGroup1 = Math.floor(dataTotalCodewords / ecTotalBlocks);
        const dataCodewordsInGroup2 = dataCodewordsInGroup1 + 1;
        const ecCount = totalCodewordsInGroup1 - dataCodewordsInGroup1;
        const rs = new ReedSolomonEncoder(ecCount);
        let offset = 0;
        const dcData = new Array(ecTotalBlocks);
        const ecData = new Array(ecTotalBlocks);
        let maxDataSize = 0;
        const buffer = new Uint8Array(bitBuffer.buffer);
        for (let b = 0; b < ecTotalBlocks; b++) {
          const dataSize = b < blocksInGroup1 ? dataCodewordsInGroup1 : dataCodewordsInGroup2;
          dcData[b] = buffer.slice(offset, offset + dataSize);
          ecData[b] = rs.encode(dcData[b]);
          offset += dataSize;
          maxDataSize = Math.max(maxDataSize, dataSize);
        }
        const data = new Uint8Array(totalCodewords);
        let index = 0;
        let i, r;
        for (i = 0; i < maxDataSize; i++) {
          for (r = 0; r < ecTotalBlocks; r++) {
            if (i < dcData[r].length) {
              data[index++] = dcData[r][i];
            }
          }
        }
        for (i = 0; i < ecCount; i++) {
          for (r = 0; r < ecTotalBlocks; r++) {
            data[index++] = ecData[r][i];
          }
        }
        return data;
      }
      function createSymbol(data, version, errorCorrectionLevel, maskPattern) {
        let segments;
        if (Array.isArray(data)) {
          segments = Segments.fromArray(data);
        } else if (typeof data === "string") {
          let estimatedVersion = version;
          if (!estimatedVersion) {
            const rawSegments = Segments.rawSplit(data);
            estimatedVersion = Version.getBestVersionForData(rawSegments, errorCorrectionLevel);
          }
          segments = Segments.fromString(data, estimatedVersion || 40);
        } else {
          throw new Error("Invalid data");
        }
        const bestVersion = Version.getBestVersionForData(segments, errorCorrectionLevel);
        if (!bestVersion) {
          throw new Error("The amount of data is too big to be stored in a QR Code");
        }
        if (!version) {
          version = bestVersion;
        } else if (version < bestVersion) {
          throw new Error(
            "\nThe chosen QR Code version cannot contain this amount of data.\nMinimum version required to store current data is: " + bestVersion + ".\n"
          );
        }
        const dataBits = createData(version, errorCorrectionLevel, segments);
        const moduleCount = Utils.getSymbolSize(version);
        const modules = new BitMatrix(moduleCount);
        setupFinderPattern(modules, version);
        setupTimingPattern(modules);
        setupAlignmentPattern(modules, version);
        setupFormatInfo(modules, errorCorrectionLevel, 0);
        if (version >= 7) {
          setupVersionInfo(modules, version);
        }
        setupData(modules, dataBits);
        if (isNaN(maskPattern)) {
          maskPattern = MaskPattern.getBestMask(
            modules,
            setupFormatInfo.bind(null, modules, errorCorrectionLevel)
          );
        }
        MaskPattern.applyMask(maskPattern, modules);
        setupFormatInfo(modules, errorCorrectionLevel, maskPattern);
        return {
          modules,
          version,
          errorCorrectionLevel,
          maskPattern,
          segments
        };
      }
      exports.create = function create(data, options) {
        if (typeof data === "undefined" || data === "") {
          throw new Error("No input text");
        }
        let errorCorrectionLevel = ECLevel.M;
        let version;
        let mask;
        if (typeof options !== "undefined") {
          errorCorrectionLevel = ECLevel.from(options.errorCorrectionLevel, ECLevel.M);
          version = Version.from(options.version);
          mask = MaskPattern.from(options.maskPattern);
          if (options.toSJISFunc) {
            Utils.setToSJISFunction(options.toSJISFunc);
          }
        }
        return createSymbol(data, version, errorCorrectionLevel, mask);
      };
    }
  });
  var qr_default = require_qrcode();

  // engine/web/optics.mjs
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
 <div class="ls-panels"><div id="ls-conflict" hidden><p role="alert"><strong id="ls-owner"></strong></p>${btn("return", "\u8FD4\u56DE\u539F\u5B9E\u9A8C\u7EE7\u7EED\u91C7\u96C6", "go wide")}</div>
 <div id="ls-p-connect"><h3 id="ls-peer">\u8FDE\u63A5\u5DE5\u4F5C\u53F0</h3>${connect}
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
    let receiving = false, measureAt = 0, seq = 0, savePending = false, going = false, archiveId = "", lookup = 0, hadFrame = false, unfiled = false;
    let target = null, choices = /* @__PURE__ */ new Map(), openedFor = "", conflict = false, ready = false, selection = 0, searchTimer;
    const writable = (e) => !!e?.id && !e.deleted && e.data?.status === "draft";
    const notebookId = () => {
      const e = book().getEntry();
      return writable(e) ? e.id : "";
    };
    const entryLabel = (e) => [e.data.project || "\u672A\u8BBE\u8BFE\u9898", "\u7F16\u53F7 " + e.id, e.data.title, e.data.date].join(" \xB7 ");
    const inContext = () => win.open && ready && openedFor === notebookId();
    const selectedTarget = () => inContext() && !conflict && writable(target) && el("entry").value === target.id;
    const canSend = () => selectedTarget() || inContext() && !conflict && !target && !el("entry").value && !book().getEntry();
    const frame = el("frame"), ctx = frame.getContext("2d", { willReadFrequently: true }), plot = el("plot");
    function alertUser(message, bad = false, ms = 5800) {
      clearTimeout(flashTimer);
      el("banner").textContent = message;
      el("banner").classList.toggle("bad", bad);
      visible("banner", true);
      flashTimer = setTimeout(() => visible("banner", false), ms);
    }
    let savedRows = 0, noteSaved = "", videoVersion = 0, clipRequest = 0, showing = false;
    const dirty = () => unfiled || rows.length > savedRows || el("note").value !== noteSaved;
    const hasDraft = () => savePending || showing || dirty();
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
        const replace = ["load", "take", "pin", "getPin", "freeze", "send", "view", "return", "save"].includes(name);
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
      if (next === "archive" || next === "video") fitTargetPickers();
      if (next === "video" && !mobile && ready) clips().catch(fail);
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
      if (held) {
        unfiled = true;
        targetHint();
      }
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
      if (held) {
        unfiled = true;
        targetHint();
      }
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
    async function show(item, intent = selection) {
      const revision = ++decoded, bitmap = await createImageBitmap(item.file);
      try {
        if (item.kind !== "live" && (!win.open || decoded !== revision || intent !== selection)) throw Error("\u7A97\u53E3\u6216\u9009\u62E9\u5DF2\u53D8\u5316\uFF0C\u5DF2\u53D6\u6D88\u8F7D\u5165\u56FE\u50CF\u3002");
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
      visible("conflict", conflict);
      if (conflict) {
        const message = "\u672A\u5F52\u6863\u5185\u5BB9\u5C5E\u4E8E\u300C" + entryLabel(target) + "\u300D\u3002\u5F53\u524D\u7B14\u8BB0\u4E0D\u540C\u6216\u539F\u5B9E\u9A8C\u4E0D\u53EF\u5199\uFF0C\u5DF2\u6682\u505C\u4FDD\u5B58\uFF0C\u8BF7\u8FD4\u56DE\u539F\u5B9E\u9A8C\u3002";
        if (el("owner").textContent !== message) el("owner").textContent = message;
      }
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
        enable("record", live && !record && inContext() && !conflict && el("collection").value);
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
      enable("save", held && readings && !savePending && selectedTarget());
      enable("send", held && current && !savePending && canSend());
      enable("view", inContext() && target);
      enable("return", inContext() && target);
      for (const key of ["entry", "collection", "new"]) enable(key, inContext() && !conflict);
      enable("trend", !held && live && current && rows.length < 7200);
      enable("csv", rows.length);
      enable("reset", rows.length);
      enable("size", !rows.length);
      enable("period", !trend);
      targetHint();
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
        if (!mobile && ready && status.recording?.id !== s.recording?.id) clips().catch(fail);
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
      const intent = selection;
      if (unfiled && held && !await ask("\u5207\u6362\u5230\u5171\u4EAB\u753B\u9762\uFF1F", "\u672C\u673A\u51BB\u7ED3\u5E27\u8FD8\u672A\u5F52\u6863\uFF0C\u5207\u6362\u540E\u5C06\u88AB\u66FF\u6362\u3002", "\u5207\u6362")) return;
      const pin = await call(key);
      if (!pin.jpeg) throw Error("\u914D\u5BF9\u6216\u5171\u4EAB\u5DF2\u7ED3\u675F\u3002");
      if (rows.length && rows[0].source !== pin.source) throw Error("\u6765\u6E90\u53D8\u5316\uFF0C\u8BF7\u5148\u5BFC\u51FA\u5E76\u6E05\u7A7A\u73B0\u6709\u66F2\u7EBF\u3002");
      if (!win.open || intent !== selection) return;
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
    let photoIntent = null;
    on("load", async () => {
      const intent = selection;
      if (rows.length) throw Error("\u5207\u6362\u56FE\u50CF\u524D\uFF0C\u8BF7\u5BFC\u51FA\u5E76\u6E05\u7A7A\u91C7\u6837\u66F2\u7EBF\u3002");
      if (unfiled && !await ask("\u66F4\u6362\u56FE\u50CF\uFF1F", "\u5F53\u524D\u5E27\u8FD8\u672A\u5F52\u6863\u3002", "\u9009\u62E9\u7167\u7247")) return;
      if (intent !== selection || !win.open) return;
      photoIntent = intent;
      el("input").click();
    });
    el("input").oncancel = () => {
      photoIntent = null;
    };
    el("input").onchange = async () => {
      const file = el("input").files[0], intent = photoIntent ?? selection;
      photoIntent = null;
      el("input").value = "";
      if (!file || intent !== selection) return;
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
      if (!canSend() || !held || !current) return;
      const id = target?.id || "", item = current, caption = el("note").value, intent = ++selection;
      const unchanged = () => intent === selection && held && current === item && el("note").value === caption && el("entry").value === id && canSend();
      function check2() {
        if (!unchanged()) throw Error("\u91C7\u96C6\u5185\u5BB9\u6216\u5B9E\u9A8C\u5DF2\u53D8\u5316\uFF0C\u8BF7\u91CD\u65B0\u6838\u5BF9\u540E\u518D\u8F6C\u5206\u6790\u3002");
        if (state.busy || window.ColorLensLesson?.active) throw Error("\u8BF7\u5148\u5B8C\u6210\u5F53\u524D\u5206\u6790\u6216\u9000\u51FA\u7EC3\u4E60\uFF0C\u518D\u6253\u5F00\u51BB\u7ED3\u5E27\u3002");
        if (state.asset && !state.asset.simulated && !state.savedId) throw Error("\u663E\u8272\u9875\u8FD8\u6709\u672A\u4FDD\u5B58\u7684\u56FE\u50CF\u3002\u8BF7\u5148\u4FDD\u5B58\u6216\u79FB\u9664\uFF0C\u51BB\u7ED3\u5E27\u4F1A\u4FDD\u7559\u5728\u6B64\u5904\u3002");
      }
      check2();
      const owner = id ? "\u5206\u6790\u5C06\u5173\u8054\u5230\u5B9E\u9A8C\u300C" + entryLabel(target) + "\u300D\u3002" : "\u72EC\u7ACB\u5206\u6790\uFF0C\u4FDD\u5B58\u65F6\u5C06\u65B0\u5EFA\u5B9E\u9A8C\u3002";
      if (!await ask("\u6253\u5F00\u56FE\u50CF\u663E\u8272\u5206\u6790\uFF1F", owner + "\u5C06\u8F7D\u5165\u5F53\u524D\u56FE\u50CF\u548C\u5907\u6CE8\uFF0C\u539F\u9875\u5DF2\u4FDD\u5B58\u7684\u5FEB\u7167\u4F1A\u4FDD\u7559\u3002", "\u6253\u5F00\u5206\u6790")) return;
      check2();
      if (id && notebookId() !== id) {
        await book().openEntry(id);
        if (!win.open || notebookId() !== id) throw Error("\u672A\u80FD\u5207\u6362\u5230\u9009\u5B9A\u7684\u53EF\u5199\u5B9E\u9A8C\uFF0C\u56FE\u50CF\u672A\u8F6C\u5165\u5206\u6790\u3002");
        openedFor = id;
        check2();
      }
      win.inert = true;
      try {
        if (!await book().receiveFrame(item.file)) throw Error("\u672A\u8F6C\u5165\u663E\u8272\u5206\u6790\uFF0C\u91C7\u96C6\u539F\u7A3F\u5DF2\u4FDD\u7559\u3002");
        if (!unchanged() || notebookId() !== id || (book().analysisLink().entry_id || "") !== id) throw Error("\u5206\u6790\u5F52\u5C5E\u5DF2\u53D8\u5316\uFF0C\u672A\u586B\u5165\u91C7\u96C6\u5907\u6CE8\uFF0C\u8BF7\u6838\u5BF9\u5B9E\u9A8C\u3002");
        document.getElementById("experiment-device").value = item.kind === "file" ? "\u672C\u673A\u5BFC\u5165" : item.kind === "movie" ? "\u672C\u673A\u5F55\u50CF\u53D6\u5E27 \xB7 " + item.seconds.toFixed(2) + " s" : "\u773C\u955C\u76F4\u64AD \xB7 \u538B\u7F29\u5E27";
        document.getElementById("experiment-notes").value = caption + "\n" + new Date(item.time).toISOString() + (item.kind === "file" ? " \u5BFC\u5165\u65F6\u95F4" : item.kind === "movie" ? " \u5F55\u50CF\u53D6\u5E27\u65F6\u95F4 \xB7 " + item.seconds.toFixed(3) + " s" : " \u63A5\u6536\u65F6\u95F4 \xB7 \u4EC5\u4F9B\u540C\u5E27\u6BD4\u8F83");
        win.close();
      } finally {
        win.inert = false;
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
      const target2 = +el("slider").value;
      try {
        frame2 = await call("movieFrame", { millis: target2, preview: true });
      } catch (e) {
        if (id !== seekId) return;
        el("duration").textContent = "\u5B9A\u4F4D\u5931\u8D25\uFF0C\u8BF7\u8C03\u6574\u65F6\u95F4\u91CD\u8BD5\u3002";
        el("still").removeAttribute("src");
        throw e;
      }
      if (seekId !== id || !fileMeta || +el("slider").value !== target2) return;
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
      const intent = selection;
      movie.pause();
      if (rows.length) throw Error("\u8BF7\u5148\u5BFC\u51FA\u5E76\u6E05\u7A7A\u76F4\u64AD\u66F2\u7EBF\uFF0C\u518D\u9009\u53D6\u5F55\u50CF\u753B\u9762\u3002");
      if (held && current && unfiled && !await ask("\u4F7F\u7528\u5F55\u50CF\u753B\u9762\uFF1F", "\u5F53\u524D\u51BB\u7ED3\u5E27\u672A\u4FDD\u5B58\uFF0C\u7EE7\u7EED\u5C06\u66FF\u6362\u5B83\u3002", "\u66FF\u6362")) return;
      if (mobile) {
        const origin = fileMeta, target2 = +el("slider").value, grab = await call("movieFrame", { millis: target2, preview: false });
        if (!win.open || intent !== selection || !origin || fileMeta !== origin || +el("slider").value !== target2 || rows.length) return;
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
      if (!win.open || intent !== selection) return;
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
    const initialHint = el("savehint").textContent;
    let receipt = "";
    function targetHint() {
      const hint = openedFor !== notebookId() ? "\u7B14\u8BB0\u5DF2\u5207\u6362\uFF0C\u8BF7\u8FD4\u56DE\u540E\u91CD\u65B0\u8FDB\u5165\u91C7\u96C6\u3002" : !ready ? "\u6B63\u5728\u6838\u5BF9\u5B9E\u9A8C\u5F52\u5C5E\u2026" : dirty() ? "\u672A\u5F52\u6863 \xB7 " + (target ? entryLabel(target) : "\u8BF7\u9009\u62E9\u6216\u65B0\u5EFA\u5B9E\u9A8C") : archiveId && archiveId === target?.id ? receipt : initialHint;
      if (el("savehint").textContent !== hint) el("savehint").textContent = hint;
    }
    function fitTargetPickers() {
      for (const key of ["entry", "collection"]) {
        const button = el(key)?.nextElementSibling?.querySelector(".spectral-select-trigger");
        if (!button) continue;
        button.style.width = "100%";
        const text = button.querySelector("span");
        if (text) Object.assign(text.style, { whiteSpace: "normal", overflowWrap: "anywhere" });
      }
    }
    function showTargets(videoId = el("collection")?.value) {
      const list = el("entry"), video = el("collection"), prior = video?.selectedOptions[0];
      const options = () => Array.from(choices.values(), (e) => new Option(entryLabel(e), e.id));
      list.replaceChildren(new Option("\u9009\u62E9\u5B9E\u9A8C\u8349\u7A3F", ""), ...options());
      list.value = target?.id || "";
      if (video) {
        video.replaceChildren(new Option("\u5F55\u50CF\u6536\u4EF6\u7BB1", "inbox"), ...options());
        if (videoId && videoId !== "inbox" && !choices.has(videoId) && prior?.value === videoId) video.add(prior);
        video.value = videoId || list.value || "inbox";
      }
      fitTargetPickers();
      ready = true;
      render();
      if (pane === "video" && !mobile) clips().catch(fail);
    }
    async function entries(intent = selection) {
      const token = ++lookup, valid = () => win.open && token === lookup && openedFor === notebookId();
      try {
        const result = await request("/api/notebook?status=draft&trash=0&offset=0&q=" + encodeURIComponent(el("search").value.trim()));
        if (!valid()) return;
        const next = new Map(result.entries.filter(writable).map((e) => [e.id, e]));
        if (target && !next.has(target.id) && !ready) {
          const id = target.id;
          const detail = await request("/api/notebook/entry/" + id).catch((e) => {
            if (e.status !== 404) throw e;
          });
          if (!valid()) return;
          if (detail?.id === id && writable(detail)) next.set(id, detail);
          else if (dirty()) conflict = true;
          else target = null;
        }
        if (target) {
          target = next.get(target.id) || target;
          next.set(target.id, target);
        }
        choices = next;
        showTargets();
        if (mobile) return;
        const { items } = await call("collections");
        if (!valid()) return;
        const picker = el("collection");
        for (const group of items) if (!Array.from(picker.options).some((x) => x.value === group.entry))
          picker.add(new Option((group.name || "\u5386\u53F2\u5B9E\u9A8C") + " \xB7 \u7F16\u53F7 " + group.entry, group.entry));
      } catch (e) {
        if (valid() && intent === selection) fail(e);
      }
    }
    el("search").oninput = () => {
      clearTimeout(searchTimer);
      lookup++;
      searchTimer = setTimeout(entries, 300, selection);
    };
    el("entry").onchange = () => {
      if (!inContext() || conflict) {
        el("entry").value = target?.id || "";
        return;
      }
      const next = choices.get(el("entry").value);
      if (target && dirty() && !next) {
        el("entry").value = target.id;
        return;
      }
      selection++;
      target = next || null;
      visible("banner", false);
      if (!mobile) el("collection").value = target?.id || "inbox";
      render();
    };
    on("new", async () => {
      if (!inContext() || conflict) return;
      const title = el("name").value.trim();
      if (!title) throw Error("\u8BF7\u8F93\u5165\u65B0\u5B9E\u9A8C\u540D\u79F0\u3002");
      clearTimeout(searchTimer);
      const token = ++lookup, intent = ++selection, valid = () => inContext() && token === lookup && intent === selection && el("name").value.trim() === title;
      await book().flush();
      if (!valid()) return;
      const entry = await request("/api/notebook/create", { data: { title, date: date(), kind: "course" } }).catch((e) => {
        if (valid()) throw e;
      });
      if (!valid()) return;
      if (!writable(entry)) throw Error("\u65B0\u5B9E\u9A8C\u6682\u4E0D\u53EF\u5199\uFF0C\u8BF7\u91CD\u65B0\u6838\u5BF9\u3002");
      el("name").value = "";
      el("search").value = "";
      selection++;
      target = entry;
      choices.set(entry.id, entry);
      showTargets(entry.id);
      alertUser("\u5B9E\u9A8C\u5DF2\u5EFA\u597D\uFF0C\u5DF2\u9009\u4E2D\u300C" + entryLabel(entry) + "\u300D\u3002");
      entries();
    });
    el("note").oninput = targetHint;
    on("save", async () => {
      if (!held || !readings || !selectedTarget() || !current) return;
      const entryId = target.id, shot = current, data = readings, caption = el("note").value, intent = selection;
      const sameTarget = () => selection === intent && selectedTarget() && target.id === entryId;
      const verify = (e) => {
        if (e?.id !== entryId || !writable(e)) throw Error("\u5F52\u6863\u76EE\u6807\u4E0D\u4E00\u81F4\u6216\u5DF2\u4E0D\u53EF\u5199\uFF0C\u8BF7\u91CD\u65B0\u6838\u5BF9\u3002");
        return e;
      };
      const files = [], addedFiles = [], name = (shot.kind === "file" ? "\u5BFC\u5165\u7167\u7247" : shot.kind === "movie" ? "\u5F55\u50CF\u53D6\u5E27" : "\u773C\u955C\u51BB\u7ED3\u5E27") + "-" + shot.time;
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
        if (!sameTarget()) return;
        let entry = verify(await request("/api/notebook/entry/" + entryId));
        const bytes = new Uint8Array(await shot.file.arrayBuffer());
        info.sha256 = await sha(bytes);
        info.filename = name + "." + shot.file.name.split(".").at(-1).toLowerCase();
        const add = async (filename, content) => {
          const hash = await sha(content);
          if (!files.length && !sameTarget()) throw Error("\u5B9E\u9A8C\u5DF2\u5207\u6362\uFF0C\u8BF7\u6838\u5BF9\u540E\u91CD\u65B0\u4FDD\u5B58\u3002");
          if (!entry.attachments.some((x) => x.filename === filename && x.sha256 === hash)) {
            entry = verify((await uploadFile(entry, filename, content)).entry);
            addedFiles.push({ filename, hash });
          }
          files.push({ filename, hash });
        };
        await add(info.filename, bytes);
        await add(name + "-\u8BFB\u6570.json", new TextEncoder().encode(JSON.stringify(info, null, 2)));
        if (seriesCSV) await add(name + "-\u8D8B\u52BF.csv", new TextEncoder().encode(seriesCSV));
        const check2 = verify(await request("/api/notebook/entry/" + entryId));
        if (files.some((f) => !check2.attachments.some((x) => x.entry_id === entryId && x.filename === f.filename && x.sha256 === f.hash))) throw Error("\u9644\u4EF6\u56DE\u8BFB\u4E0D\u4E00\u81F4\u3002");
        if (!sameTarget()) return;
        if (openedFor === entryId) await book().openEntry(entryId);
        if (!sameTarget()) return;
        const unchanged = current === shot && readings === data && el("note").value === caption;
        unfiled = !unchanged;
        if (seriesCSV && series[0] === rows[0]) savedRows = series.length;
        noteSaved = caption;
        archiveId = entryId;
        receipt = "\u5DF2\u4FDD\u5B58\u81F3\u300C" + entryLabel(check2) + "\u300D \xB7 " + files.length + " \u4E2A\u9644\u4EF6\uFF0C" + now(Date.now());
        if (!dirty()) alertUser("\u5DF2\u6838\u5BF9\u56FE\u50CF\u4E0E\u8BFB\u6570\u3002\u53EF\u5728\u5B9E\u9A8C\u7B14\u8BB0\u4E2D\u67E5\u770B\u3002");
      } catch (e) {
        if (!sameTarget()) return;
        throw Error("\u5DF2\u5199\u5165 " + addedFiles.length + " \u9879\uFF0C\u8BF7\u68C0\u67E5\u5B9E\u9A8C\u540E\u518D\u91CD\u8BD5\u3002" + e.message);
      } finally {
        savePending = false;
        render();
      }
    });
    async function viewTarget(resume) {
      if (!inContext() || !target || el("entry").value !== target.id) return;
      const id = target.id, intent = ++selection;
      await book().openEntry(id);
      if (!win.open || selection !== intent || book().getEntry()?.id !== id) return;
      if (!resume || notebookId() !== id) {
        win.close();
        return;
      }
      openedFor = id;
      conflict = false;
      render();
      tab("archive");
    }
    on("view", () => viewTarget(false));
    on("return", () => viewTarget(true));
    if (!mobile) el("collection").onchange = () => {
      selection++;
      clips().catch(fail);
    };
    async function clips() {
      if (mobile || !ready || !win.open) return;
      const check2 = ++clipRequest, entry = el("collection").value, intent = selection;
      if (!entry) return;
      const valid = () => check2 === clipRequest && entry === el("collection").value && win.open;
      const list = el("clips");
      list.replaceChildren();
      let result;
      try {
        result = await call("list", { entry });
      } catch (e) {
        if (valid() && intent === selection) throw e;
        return;
      }
      if (!valid()) return;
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
      const dest = el("collection").selectedOptions[0], audio = el("audio").checked, intent = selection;
      const valid = () => inContext() && !conflict && intent === selection && dest?.value && dest.value === el("collection").value;
      if (!valid()) return;
      if (!await ask("\u5F00\u59CB\u672C\u673A\u5F55\u50CF\uFF1F", (audio ? "\u540C\u65F6\u5F55\u5165\u58F0\u97F3\u3002" : "\u672C\u6B21\u4E3A\u9759\u97F3\u5F55\u50CF\u3002") + "\u8BF7\u786E\u8BA4\u6D89\u53CA\u4EBA\u5458\u5DF2\u7ECF\u540C\u610F\u3002\u7247\u6BB5\u5C06\u4FDD\u5B58\u81F3\u300C" + dest.textContent + "\u300D\u3002", "\u5F00\u59CB\u5F55\u50CF")) return;
      if (!valid()) return;
      if (dest.value !== "inbox") {
        const entry = await request("/api/notebook/entry/" + dest.value);
        if (!valid()) return;
        if (entry.id !== dest.value || !writable(entry)) throw Error("\u5F55\u50CF\u76EE\u6807\u4E0D\u53EF\u5199\uFF0C\u8BF7\u91CD\u65B0\u9009\u62E9\u5B9E\u9A8C\u6216\u5F55\u50CF\u6536\u4EF6\u7BB1\u3002");
      }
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
      const intent = selection, result = await call("speech", { consent: true, seconds });
      if (!win.open || intent !== selection) return;
      el("note").value += (el("note").value ? "\n" : "") + result.text;
      targetHint();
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
      const intent = ++selection;
      try {
        await book().flush();
        if (intent !== selection || win.open) return;
        openedFor = notebookId();
        if (!dirty()) {
          if (archiveId && archiveId !== openedFor) {
            held = false;
            clearImage();
            resetTrend();
            el("note").value = noteSaved = "";
            archiveId = receipt = "";
          }
          target = openedFor ? book().getEntry() : null;
        }
        conflict = !!target && target.id !== openedFor;
        ready = false;
        clearTimeout(searchTimer);
        el("search").value = "";
        visible("banner", false);
        for (const key of ["entry", "collection"]) el(key)?.replaceChildren(new Option("\u6B63\u5728\u6838\u5BF9\u5B9E\u9A8C\u2026", ""));
        if (!mobile) el("clips").replaceChildren();
        indicator.hidden = true;
        win.showModal();
        win.scrollTop = 0;
        tab(conflict ? "archive" : current ? "observe" : "connect");
        drawPlot();
        position();
        render();
        refresh();
        entries();
        if (!mobile) await networks();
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
      if (win.open) return;
      selection++;
      lookup++;
      clipRequest++;
      clearTimeout(searchTimer);
      ready = false;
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
