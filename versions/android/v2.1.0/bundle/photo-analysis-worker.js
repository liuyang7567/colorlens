(() => {
  // work/optics/and/engine/src/common.mjs
  var encoder = new TextEncoder();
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

  // work/optics/and/engine/src/photo-comparison.mjs
  function transformPoint([a, b, c, d, e, f], [x, y]) {
    return [a * x + c * y + e, b * x + d * y + f];
  }
  function fitAffine(from, to) {
    const [origin, first, second] = from;
    const dx = first[0] - origin[0], dy = first[1] - origin[1];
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
    const [origin, first, second] = normalized;
    const area = (first[0] - origin[0]) * (second[1] - origin[1]) - (first[1] - origin[1]) * (second[0] - origin[0]);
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

  // work/optics/and/engine/src/photo-compute.mjs
  function measurePhoto({ primary, reference, rois, controlId, parameters, anchors }) {
    const { image, pixels, simulated } = primary;
    const result = analyzePixels(image.width, image.height, pixels, rois, controlId, parameters, simulated, image);
    return reference ? comparePhotoRegions(result, reference, anchors) : result;
  }

  // work/optics/and/engine/web/photo-analysis-worker.mjs
  self.onmessage = ({ data }) => {
    let response;
    try {
      response = { result: measurePhoto(data) };
    } catch (error) {
      response = { error: error?.message || "\u7167\u7247\u5206\u6790\u672A\u5B8C\u6210\u3002" };
    }
    const pixels = data.returnPixels ? [data.primary.pixels, data.reference?.pixels].filter(Boolean) : [];
    self.postMessage({ ...response, pixels }, pixels.map((buffer) => buffer.buffer));
  };
})();
