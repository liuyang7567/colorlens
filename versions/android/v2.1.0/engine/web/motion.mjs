const systemPreference = matchMedia('(prefers-reduced-motion: reduce)');
const storageKey = 'colorlens.motion';
const decorationKey = 'colorlens.motion.decoration';
let reduced = false;
let decorative = true;
let introPlayed = false;
const cardObservers = new WeakMap();
try {
  reduced = localStorage.getItem(storageKey) === 'reduced';
  decorative = localStorage.getItem(decorationKey) !== 'off';
} catch { /* Storage can be unavailable in private browsing. */ }

function renderButton(button) {
  const enabled = !reduced && !systemPreference.matches;
  button.setAttribute('aria-pressed', String(enabled));
  button.disabled = systemPreference.matches;
  button.title = systemPreference.matches ? '已跟随系统减少动态效果' : enabled ? '关闭界面动效' : '开启界面动效';
  button.querySelector('span').textContent = enabled ? '动效已开' : '动效已关';
}

function applyPreference() {
  const minimal = reduced || systemPreference.matches;
  document.documentElement.dataset.motion = minimal ? 'reduced' : 'full';
  document.documentElement.dataset.motionDecoration = decorative && !minimal ? 'on' : 'off';
  document.querySelectorAll('[data-motion-toggle]').forEach(renderButton);
  if (settings) {
    settings.preference.value = reduced ? 'reduced' : 'system';
    settings.decoration.checked = decorative;
    settings.status.textContent = minimal ? '当前已减少动效，操作状态仍会显示。'
      : decorative ? '装饰动画与操作反馈均已启用。' : '仅显示操作反馈动画。';
  }
}

let settings;

function setReduced(value) {
  reduced = value;
  try { localStorage.setItem(storageKey, reduced ? 'reduced' : 'system'); } catch { /* Still applies to this tab. */ }
  applyPreference();
}

export function mountMotionSettings() {
  const preference = document.getElementById('motion-preference');
  const decoration = document.getElementById('motion-decoration');
  settings = {preference, decoration, status:document.getElementById('motion-status')};
  preference.addEventListener('change', () => setReduced(preference.value === 'reduced'));
  decoration.addEventListener('change', () => {
    decorative = decoration.checked;
    try { localStorage.setItem(decorationKey, decorative ? 'on' : 'off'); } catch { /* Still applies to this tab. */ }
    applyPreference();
  });
  applyPreference();
}

export function motionButton() {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'motion-toggle';
  button.dataset.motionToggle = '';
  button.setAttribute('aria-label', '界面动效');
  button.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 14h4l3-8 4 13 3-10 2 5h4"/></svg><span></span>';
  renderButton(button);
  button.addEventListener('click', () => setReduced(!reduced));
  return button;
}

systemPreference.addEventListener('change', applyPreference);
window.addEventListener('storage', event => {
  if (event.key === storageKey || event.key === null) reduced = event.newValue === 'reduced';
  else if (event.key !== decorationKey) return;
  if (event.key === decorationKey || event.key === null) decorative = event.newValue !== 'off';
  applyPreference();
});
applyPreference();

function updateVisibility(){
  document.documentElement.dataset.motionVisible=String(!document.hidden);
}
document.addEventListener('visibilitychange',updateVisibility);
updateVisibility();

export function playBrandIntro(){
  if(introPlayed||document.hidden||document.documentElement.dataset.motionDecoration!=='on')return;
  introPlayed=true;
  const intro=document.createElement('div');
  intro.className='colorlens-intro';
  intro.setAttribute('aria-hidden','true');
  intro.innerHTML='<span class="colorlens-intro-optic"><span class="colorlens-intro-points"></span><img src="/favicon.svg" alt=""></span>';
  const listeners = new AbortController();
  const finish = () => {
    clearTimeout(timeout);
    listeners.abort();
    intro.remove();
  };
  const timeout = setTimeout(finish, 900);
  for (const type of ['pointerdown', 'keydown', 'scroll']) {
    document.addEventListener(type, finish, {capture:true, passive:true, signal:listeners.signal});
  }
  intro.addEventListener('animationend', event => { if (event.target === intro) finish(); });
  document.body.append(intro);
}

export function revealCards(container, selector) {
  cardObservers.get(container)?.disconnect();
  if (document.documentElement.dataset.motion !== 'full' || !window.IntersectionObserver) return;
  const observer = new IntersectionObserver(entries => {
    let index = 0;
    for (const {target, isIntersecting} of entries) {
      if (!isIntersecting) continue;
      observer.unobserve(target);
      if (document.hidden || document.documentElement.dataset.motion !== 'full') continue;
      target.style.setProperty('--card-entry-delay', Math.min(index++, 3) * 35 + 'ms');
      target.classList.add('card-entering');
      setTimeout(() => target.classList.remove('card-entering'), 400);
    }
  });
  cardObservers.set(container, observer);
  container.querySelectorAll(selector).forEach(card => observer.observe(card));
}
