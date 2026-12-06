const TIP_ID = 'app-tooltip';
const SHOW_DELAY_MS = 90;
const EDGE_GAP = 8;
const TIP_GAP = 8;

let tip: HTMLElement | null = null;
let current: HTMLElement | null = null;
let showTimer: number | null = null;

const ensureTip = (): HTMLElement => {
  if (tip) return tip;
  tip = document.createElement('div');
  tip.className = 'app-tooltip';
  tip.id = TIP_ID;
  tip.role = 'tooltip';
  document.body.appendChild(tip);
  return tip;
};

const clearShowTimer = (): void => {
  if (showTimer !== null) {
    window.clearTimeout(showTimer);
    showTimer = null;
  }
};

const hideTip = (): void => {
  clearShowTimer();
  if (current) current.removeAttribute('aria-describedby');
  current = null;
  tip?.classList.remove('is-visible');
};

const placeTip = (target: HTMLElement): void => {
  const el = ensureTip();
  const rect = target.getBoundingClientRect();
  const tipRect = el.getBoundingClientRect();
  const maxX = window.innerWidth - tipRect.width - EDGE_GAP;
  const x = Math.max(
    EDGE_GAP,
    Math.min(maxX, rect.left + rect.width / 2 - tipRect.width / 2)
  );
  let y = rect.top - tipRect.height - TIP_GAP;
  if (y < EDGE_GAP) y = rect.bottom + TIP_GAP;
  el.style.left = `${Math.round(x)}px`;
  el.style.top = `${Math.round(y)}px`;
};

const showTip = (target: HTMLElement): void => {
  if (current === target) return;
  hideTip();
  const text = target.dataset.tip?.trim();
  if (!text) return;
  current = target;
  showTimer = window.setTimeout(() => {
    showTimer = null;
    if (current !== target) return;
    const el = ensureTip();
    el.textContent = text;
    target.setAttribute('aria-describedby', TIP_ID);
    el.classList.add('is-visible');
    placeTip(target);
  }, SHOW_DELAY_MS);
};

const tipTarget = (target: EventTarget | null): HTMLElement | null =>
  target instanceof Element ? target.closest<HTMLElement>('[data-tip]') : null;

export const initTooltips = (): void => {
  document.addEventListener('mouseover', (e) => {
    const target = tipTarget(e.target);
    if (target) showTip(target);
  });
  document.addEventListener('mouseout', (e) => {
    if (!current) return;
    const next = e.relatedTarget;
    if (!(next instanceof Node) || !current.contains(next)) hideTip();
  });
  document.addEventListener('focusin', (e) => {
    const target = tipTarget(e.target);
    if (target) showTip(target);
  });
  document.addEventListener('focusout', (e) => {
    if (current && e.target instanceof Node && current.contains(e.target)) hideTip();
  });
  document.addEventListener('pointerdown', hideTip, true);
  document.addEventListener('scroll', hideTip, true);
  window.addEventListener('resize', hideTip);
};
