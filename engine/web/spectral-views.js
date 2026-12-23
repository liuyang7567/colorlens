(() => {
  "use strict";
  const views = document.querySelector(".studio-views");
  const divider = byId("studio-divider");
  const reference = byId("reference-canvas");
  const refContext = reference.getContext("2d");
  const panes = [byId("reference-stage"), byId("image-stage")].map((stage,index) => ({
    stage, side:index === 0 ? "reference" : "primary", image:stage.querySelector(".studio-image"),
    width:0,height:0,suppressedScroll:null,effect:null
  }));
  let referenceScale = 1;
  let linked = true;
  let referenceZoom = 1;
  let linkedFrom = 1;
  let showRegions = true;
  let frame = 0;

  function fitWidth({stage,width,height}) {
    return width && Math.floor(Math.min(stage.offsetWidth,stage.offsetHeight*width/height));
  }

  function center({stage, image}) {
    const rect = image.getBoundingClientRect();
    if (!rect.width || !rect.height) return {x:.5, y:.5};
    const bounds = stage.getBoundingClientRect();
    return {
      x: clamp((bounds.left + stage.clientWidth / 2 - rect.left) / rect.width, 0, 1),
      y: clamp((bounds.top + stage.clientHeight / 2 - rect.top) / rect.height, 0, 1)
    };
  }

  function move(pane, {x, y}) {
    const {stage, image} = pane;
    const rect = image.getBoundingClientRect(), bounds = stage.getBoundingClientRect();
    if (!rect.width) return;
    stage.scrollBy(rect.left + x * rect.width - bounds.left - stage.clientWidth / 2, rect.top + y * rect.height - bounds.top - stage.clientHeight / 2);
    pane.suppressedScroll = {left:stage.scrollLeft, top:stage.scrollTop};
  }

  function resize({fit = false,fitLeft = false} = {}) {
    const centers = panes.map((pane,i)=>(i===0&&!linked?fitLeft:fit)?{x:.5,y:.5}:center(pane));
    const fitted = panes.map(fitWidth);
    if (!window.ColorLensComparison?.enabled && fitted.every(Boolean)) fitted.fill(Math.min(...fitted));
    panes.forEach((pane,index) => {
      if (!fitted[index]) return;
      const zoom=index===0&&!linked ? referenceZoom : state.zoom;
      const displayed = zoom === "original" ? pane.width : Math.max(1,Math.round(fitted[index]*zoom));
      pane.image.style.width = displayed + "px";
    });
    if (linked && !fit && panes.every(pane => pane.width)) {
      const source = panes[linkedFrom];
      move(source, centers[linkedFrom]);
      moveLinked(source, panes[1 - linkedFrom], center(source));
    } else {
      for (const [index, pane] of panes.entries()) move(pane, centers[index]);
    }
  }

  function loadPane(pane,image) {
    pane.effect?.remove();
    pane.effect = null;
    const source = pane.image.querySelector("img");
    pane.width = image?.naturalWidth || 0;
    pane.height = image?.naturalHeight || 0;
    pane.image.hidden = !image;
    if (image) {
      source.src = image.src;
      source.width = pane.width;
      source.height = pane.height;
    } else {
      source.removeAttribute("src");
      pane.stage.scrollTo(0,0);
    }
  }

  function loadReference(image) {
    linkedFrom = 1;
    referenceZoom=1;
    const pane = panes[0];
    loadPane(pane,image);
    refreshLinkLabel();
    referenceScale = image ? Math.min(1,1400/Math.max(pane.width,pane.height)) : 1;
    reference.width = Math.max(1,Math.round(pane.width*referenceScale));
    reference.height = Math.max(1,Math.round(pane.height*referenceScale));
    byId("studio-empty-reference").hidden = Boolean(image) || !window.ColorLensComparison?.enabled;
  }

  function load(image) {
    loadPane(panes[1],image);
    loadReference(window.ColorLensComparison.referenceImage);
  }

  function clear() {
    loadPane(panes[1],null);
    loadReference(null);
  }

  function drawReference(regions) {
    refContext.clearRect(0, 0, reference.width, reference.height);
    if (!panes[0].width) return;
    const pixelsPerUnit = reference.width / (reference.getBoundingClientRect().width || reference.width);
    refContext.save();
    refContext.scale(referenceScale,referenceScale);
    const ratio = pixelsPerUnit/referenceScale;
    for (const roi of showRegions && linked ? regions : []) {
      const mapped = window.ColorLensComparison.project(roi);
      if (!mapped) continue;
      refContext.strokeStyle = "#abf0f1";
      refContext.lineWidth = 2*ratio;
      refContext.setLineDash([5*ratio,4*ratio]);
      roiGeometry.traceRegion(refContext,mapped);
      refContext.stroke();
      if (window.ColorLensComparison.aligned) {
        const inner = window.ColorLensComparison.project(roi,parameters().inset);
        if (inner) {
          refContext.save();
          refContext.clip("evenodd");
          refContext.strokeStyle = "#f4f7e6";
          refContext.setLineDash([]);
          roiGeometry.traceRegion(refContext,inner);
          refContext.stroke();
          refContext.restore();
        }
      }
    }
    window.ColorLensComparison.drawMarks(refContext,"reference",ratio);
    refContext.restore();
  }

  for (const [index, pane] of panes.entries()) pane.stage.addEventListener("scroll", () => {
    const suppressed = pane.suppressedScroll;
    pane.suppressedScroll = null;
    if (suppressed?.left === pane.stage.scrollLeft && suppressed.top === pane.stage.scrollTop) return;
    if (linked && pane.width) {
      linkedFrom = index;
      moveLinked(pane, panes[1 - index], center(pane));
    }
  }, {passive:true});

  function moveLinked(source,target,position) {
    if (!target.width) return;
    if (window.ColorLensComparison.enabled && window.ColorLensComparison.aligned) {
      const point = [position.x*source.width,position.y*source.height];
      const [x,y] = window.ColorLensComparison.transform(point,source.side);
      move(target,{x:clamp(x/target.width,0,1),y:clamp(y/target.height,0,1)});
    } else move(target,position);
  }

  function showRegionEffect(pane,region,kind) {
    if (!showRegions || !region || !pane.width || !pane.height ||
      document.documentElement.dataset.motion !== "full") return;
    const rect = pane.image.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    pane.effect?.remove();
    const effect = document.createElement("div");
    effect.className = "studio-roi-effect";
    effect.dataset.effect = kind;
    effect.setAttribute("aria-hidden","true");
    effect.style.left = `calc(${region.x*100/pane.width}% - 4px)`;
    effect.style.top = `calc(${region.y*100/pane.height}% - 4px)`;
    effect.style.width = `calc(${region.w*100/pane.width}% + 8px)`;
    effect.style.height = `calc(${region.h*100/pane.height}% + 8px)`;
    if (kind === "removed") {
      const trace = document.createElement("canvas");
      const width = region.w*rect.width/pane.width+8, height = region.h*rect.height/pane.height+8;
      const quality = Math.min(2,768/Math.max(width,height));
      trace.width = Math.max(1,Math.round(width*quality));
      trace.height = Math.max(1,Math.round(height*quality));
      const render = trace.getContext("2d");
      render.setTransform(quality*(width-8)/region.w,0,0,quality*(height-8)/region.h,4*quality,4*quality);
      render.translate(-region.x,-region.y);
      roiGeometry.traceRegion(render,region);
      render.resetTransform();
      render.lineWidth = 2*quality;
      render.strokeStyle = "#abf0f1";
      render.stroke();
      effect.append(trace);
    }
    const finish = () => {
      effect.remove();
      if (pane.effect === effect) pane.effect = null;
    };
    effect.addEventListener("animationend",event => {if (event.target === effect && !event.pseudoElement) finish();});
    setTimeout(finish,450);
    pane.effect = effect;
    pane.image.append(effect);
  }

  function clearRegionEffects() {
    for (const pane of panes) {
      pane.effect?.remove();
      pane.effect = null;
    }
  }

  function showRemoval(roi) {
    showRegionEffect(panes[1],roi,"removed");
    if (linked) showRegionEffect(panes[0],window.ColorLensComparison.project(roi),"removed");
  }

  function locate(roi, regions = [roi]) {
    if (!roi || !panes[1].width) return;
    const position = {x:(roi.x+roi.w/2)/panes[1].width,y:(roi.y+roi.h/2)/panes[1].height};
    move(panes[1], position);
    showRegionEffect(panes[1],roi,"located");
    if (linked && regions.some(item => window.ColorLensComparison.project(item))) {
      linkedFrom = 1;
      moveLinked(panes[1],panes[0],position);
      showRegionEffect(panes[0],window.ColorLensComparison.project(roi),"located");
    }
  }

  function setDivider(percent) {
    const position = clamp(Math.round(percent), 25, 75);
    views.style.setProperty("--studio-left", position + "fr");
    views.style.setProperty("--studio-right", (100 - position) + "fr");
    divider.setAttribute("aria-valuenow", position);
  }

  divider.addEventListener("pointerdown", event => {
    if (event.button !== 0) return;
    divider.setPointerCapture(event.pointerId);
  });
  divider.addEventListener("pointermove", event => {
    if (!divider.hasPointerCapture(event.pointerId)) return;
    const bounds = views.getBoundingClientRect();
    setDivider((event.clientX - bounds.left) * 100 / bounds.width);
  });
  divider.addEventListener("keydown", event => {
    const value = Number(divider.getAttribute("aria-valuenow"));
    const next = {ArrowLeft:value - 5, ArrowRight:value + 5, Home:25, End:75}[event.key];
    if (next === undefined) return;
    event.preventDefault();
    setDivider(next);
  });

  let referenceDrag;
  reference.addEventListener("pointerdown", event => {
    if (state.busy || event.button !== 0 || referenceDrag) return;
    const {stage} = panes[0];
    referenceDrag = {id:event.pointerId, x:event.clientX, y:event.clientY, left:stage.scrollLeft, top:stage.scrollTop};
    reference.setPointerCapture(event.pointerId);
  });
  reference.addEventListener("pointermove", event => {
    if (referenceDrag?.id !== event.pointerId || state.tool !== "pan") return;
    const {x, y, left, top} = referenceDrag;
    panes[0].stage.scrollTo(left + x - event.clientX, top + y - event.clientY);
  });
  reference.addEventListener("pointerup", event => {
    if (referenceDrag?.id !== event.pointerId || state.tool !== "select" || !linked || !showRegions) return;
    const bounds = reference.getBoundingClientRect();
    const x = (event.clientX-bounds.left)*panes[0].width/bounds.width;
    const y = (event.clientY-bounds.top)*panes[0].height/bounds.height;
    const roi = state.rois.findLast(item => {
      const projected=window.ColorLensComparison.project(item);
      return projected && roiGeometry.containsRegionPoint(projected,x,y);
    });
    if (roi) chooseRoi(roi.id, true);
  });
  reference.addEventListener("lostpointercapture", () => {referenceDrag = null;});

  const sync = byId("studio-sync");
  function changeReferenceZoom(value){
    if(linked||!panes[0].width||state.busy)return;
    const current=referenceZoom==='original'?panes[0].width/Math.max(1,fitWidth(panes[0])):referenceZoom;
    referenceZoom=value==='original'?value:value===0?1:clamp(current+value,1,8);
    resize({fitLeft:value===0});
    refreshLinkLabel();
    drawCanvas();
  }
  for(const [id,value] of [['minus',-.25],['plus',.25],['fit',0],['original','original']]){
    byId('reference-'+id).onclick=()=>changeReferenceZoom(value);
  }
  function refreshLinkLabel() {
    byId('reference-zoom').hidden=byId('right-side-zoom').hidden=linked || !panes[0].width;
    byId('reference-ratio').value=referenceZoom==='original'?'1:1':Math.round(referenceZoom*100)+'%';
    sync.setAttribute("aria-pressed",String(linked));
    sync.textContent = !linked ? "独立操作" : window.ColorLensComparison?.enabled ?
      (window.ColorLensComparison.aligned ? "配准联动" : "比例联动") : "平移联动";
  }
  sync.addEventListener("click", () => {
    linked = !linked;
    if(!linked)referenceZoom=state.zoom;
    clearRegionEffects();
    refreshLinkLabel();
    if (linked && panes[1].width) {
      linkedFrom = 1;
      resize();
    }
    drawCanvas();
  });
  const visibility = byId("studio-regions");
  function setVisibility(value) {
    if (showRegions === value) return;
    showRegions = value;
    visibility.setAttribute("aria-pressed", String(showRegions));
    if (!showRegions) {
      clearRegionEffects();
      setTool("pan");
    }
    drawCanvas();
  }
  visibility.addEventListener("click", () => setVisibility(!showRegions));

  const observer = new ResizeObserver(() => {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      resize();
      drawCanvas();
    });
  });
  for (const {stage} of panes) observer.observe(stage);
  window.ColorLensStudio = {
    capture() {return {linked,referenceZoom,showRegions,linkedFrom,centers:panes.map(center),split:Number(divider.getAttribute('aria-valuenow'))};},
    resume(snapshot) {
      linked=snapshot?.linked??true;
      referenceZoom=snapshot?.referenceZoom??1;
      linkedFrom=snapshot?.linkedFrom??1;
      showRegions=snapshot?.showRegions??true;
      visibility.setAttribute('aria-pressed',String(showRegions));
      setDivider(snapshot?.split??50);
      refreshLinkLabel();
      resize({fit:true});
      if(snapshot) panes.forEach((pane,i)=>move(pane,snapshot.centers[i]));
      drawCanvas();
    },
    load, loadReference, clear, resize, drawReference, locate, showRemoval, clearRegionEffects, refreshLinkLabel,
    showAnnotations:() => setVisibility(true),
    get fitWidth() { return fitWidth(panes[1]) || panes[1].width || 1; },
    get showRegions() { return showRegions; }
  };
})();
