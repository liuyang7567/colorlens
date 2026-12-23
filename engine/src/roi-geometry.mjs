export const maxRegionVertices = 128;

export function validRegion(roi, width, height) {
  if (!roi || !['x','y','w','h'].every(key => Number.isSafeInteger(roi[key])) ||
      roi.x < 0 || roi.y < 0 || roi.w < 1 || roi.h < 1 ||
      roi.x + roi.w > width || roi.y + roi.h > height) return false;
  if (roi.shape === undefined || roi.shape === 'rectangle') return true;
  if (roi.shape === 'circle') return roi.w === roi.h;
  if (!['polygon','freehand'].includes(roi.shape) || !Array.isArray(roi.points) ||
      roi.points.length < 3 || roi.points.length > maxRegionVertices) return false;
  if (!roi.points.every(point => Array.isArray(point) && point.length === 2 &&
      Number.isSafeInteger(point[0]) && Number.isSafeInteger(point[1]) &&
      point[0] >= 0 && point[0] <= roi.w && point[1] >= 0 && point[1] <= roi.h)) return false;
  const [originX, originY] = roi.points[0];
  const direction = roi.points.find(([x,y]) => x !== originX || y !== originY);
  return Boolean(direction && roi.points.some(([x,y]) =>
    (direction[0]-originX)*(y-originY) !== (direction[1]-originY)*(x-originX)));
}

export function insetRegion({x,y,w,h}, inset) {
  const dx = Math.floor(w*inset), dy = Math.floor(h*inset);
  return {x:x+dx, y:y+dy, w:w-2*dx, h:h-2*dy};
}

export function traceRegion(context, roi, frame = roi) {
  context.beginPath();
  if (roi.shape === 'circle') {
    context.ellipse(frame.x+frame.w/2,frame.y+frame.h/2,frame.w/2,frame.h/2,0,0,Math.PI*2);
  } else if (roi.shape === 'polygon' || roi.shape === 'freehand') {
    for (const [x,y] of roi.points) context.lineTo(frame.x+x*frame.w/roi.w,frame.y+y*frame.h/roi.h);
    context.closePath();
  } else {
    context.rect(frame.x,frame.y,frame.w,frame.h);
  }
}

function horizontalCrossings(roi, frame, y) {
  if (roi.shape === 'circle') {
    const vertical = (y-frame.y)*2/frame.h-1;
    const radius = frame.w/2*Math.sqrt(Math.max(0,1-vertical**2));
    return [frame.x+frame.w/2-radius,frame.x+frame.w/2+radius];
  }
  const localY = (y-frame.y)*roi.h/frame.h;
  const intersections = [];
  let previous = roi.points.at(-1);
  for (const next of roi.points) {
    if ((previous[1] > localY) !== (next[1] > localY)) {
      const crossing = previous[0]+(next[0]-previous[0])*(localY-previous[1])/(next[1]-previous[1]);
      intersections.push(frame.x+crossing*frame.w/roi.w);
    }
    previous = next;
  }
  return intersections.sort((a,b) => a-b);
}

export function containsRegionPoint(roi, x, y) {
  if (x < roi.x || y < roi.y || x > roi.x+roi.w || y > roi.y+roi.h) return false;
  if (!roi.shape || roi.shape === 'rectangle') return true;
  const crossings = horizontalCrossings(roi,roi,y);
  for (let index=0;index<crossings.length;index+=2) {
    if (x >= crossings[index] && x <= crossings[index+1]) return true;
  }
  return false;
}

// Pixel centers are tested against both outlines, so a concavity cannot introduce background.
export function regionMask(roi, frame, sampleOutline) {
  if (!roi.shape || roi.shape === 'rectangle') return null;
  const mask = new Uint8Array(frame.w*frame.h);
  let count = 0;
  for (let row=0;row<frame.h;row++) {
    const centerY = frame.y+row+.5;
    const outer = horizontalCrossings(roi,roi,centerY);
    const inner = sampleOutline ? horizontalCrossings(sampleOutline,sampleOutline,centerY) :
      horizontalCrossings(roi,frame,centerY);
    let outerIndex = 0, innerIndex = 0;
    while (outerIndex < outer.length && innerIndex < inner.length) {
      const left = Math.max(0,Math.ceil(Math.max(outer[outerIndex],inner[innerIndex])-frame.x-.5));
      const outerEnd = outer[outerIndex+1], innerEnd = inner[innerIndex+1];
      const right = Math.min(frame.w,Math.floor(Math.min(outerEnd,innerEnd)-frame.x-.5)+1);
      if (left < right) {
        // Adjacent intervals can share an exact boundary pixel.
        for (let column=left;column<right;column++) {
          const pixel = row*frame.w+column;
          if (!mask[pixel]) { mask[pixel]=1; count++; }
        }
      }
      if (outerEnd <= innerEnd) outerIndex+=2;
      if (innerEnd <= outerEnd) innerIndex+=2;
    }
  }
  return {mask,count};
}
