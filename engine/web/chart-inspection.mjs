function append(parent, tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text) element.textContent = text;
  parent.append(element);
  return element;
}

const pointSelector = '[data-chart-reading], circle:has(title)';
const readingOf = point => point?.dataset.chartReading ?? point?.querySelector('title')?.textContent ?? '';

export function mountChartInspection(viewport, series, {onSelect} = {}) {
  viewport.classList.add('spectral-chart-viewport');
  const panel = document.createElement('div');
  panel.className = 'spectral-chart-inspection';
  const legend = append(panel, 'ul', 'spectral-chart-legend');
  legend.setAttribute('aria-label', '图例');
  for (const {name, mark} of series) {
    const item = append(legend, 'li', 'spectral-chart-legend-item');
    const icon = append(item, 'span', 'spectral-chart-mark');
    icon.dataset.mark = mark;
    icon.setAttribute('aria-hidden', 'true');
    append(item, 'span', '', name);
  }
  const label = append(panel, 'label', 'spectral-chart-pick', '查看数据点');
  const select = append(label, 'select');
  select.add(new Option('请选择', ''));
  const value = append(panel, 'output', 'spectral-chart-reading');
  value.setAttribute('aria-live', 'polite');
  const hint = append(panel, 'div', 'spectral-chart-tooltip');
  hint.hidden = true;
  hint.setAttribute('aria-hidden', 'true');
  let points = [];
  let selected;
  const pointAt = target => target instanceof Element ? target.closest(pointSelector) : null;

  function choose(point) {
    selected?.removeAttribute('data-chart-selected');
    if (selected instanceof HTMLButtonElement) selected.setAttribute('aria-pressed', 'false');
    selected = point;
    if (selected) selected.dataset.chartSelected = '';
    if (selected instanceof HTMLButtonElement) selected.setAttribute('aria-pressed', 'true');
    const text = readingOf(selected);
    if (value.textContent !== text) value.textContent = text;
    onSelect?.(selected);
  }

  function refresh({preserveSelection = true} = {}) {
    const previous = preserveSelection ? select.value : '';
    points = [...viewport.querySelectorAll(pointSelector)];
    while (select.options.length > points.length + 1) select.remove(select.options.length - 1);
    points.forEach((point, index) => {
      const text = readingOf(point);
      const option = select.options[index + 1];
      if (!option) select.add(new Option(text, String(index)));
      else if (option.textContent !== text) option.textContent = text;
    });
    label.hidden = !points.length;
    select.disabled = !points.length;
    select.value = previous !== '' && points[Number(previous)] ? previous : '';
    choose(select.value === '' ? undefined : points[Number(select.value)]);
    hint.hidden = true;
  }

  select.addEventListener('change', () => choose(select.value === '' ? undefined : points[Number(select.value)]));
  viewport.addEventListener('click', event => {
    const index = points.indexOf(pointAt(event.target));
    if (index < 0) return;
    select.value = String(index);
    choose(points[index]);
  });
  viewport.addEventListener('pointerover', event => {
    const point = pointAt(event.target);
    if (!point || point === pointAt(event.relatedTarget) || event.pointerType !== 'mouse') return;
    hint.textContent = readingOf(point);
    hint.hidden = false;
    const left = Math.min(event.clientX + 12, window.innerWidth - hint.offsetWidth - 8);
    const top = Math.min(event.clientY + 12, window.innerHeight - hint.offsetHeight - 8);
    hint.style.left = Math.max(8, left) + 'px';
    hint.style.top = Math.max(8, top) + 'px';
  });
  viewport.addEventListener('pointerout', event => {
    if (pointAt(event.target) !== pointAt(event.relatedTarget)) hint.hidden = true;
  });
  viewport.before(panel);
  refresh();
  return {panel, refresh};
}

export function chartMarkup(plot) {
  const copy = plot.cloneNode(true);
  copy.querySelector('[data-chart-selected]')?.removeAttribute('data-chart-selected');
  return new XMLSerializer().serializeToString(copy);
}
