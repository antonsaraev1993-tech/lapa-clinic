// Общие функции интерфейса: запросы к API, экранирование, форматирование, кнопки, модальные окна, тосты.
import { icon } from './icons.js';
export { icon };

/* ---------- API ---------- */
export class ApiError extends Error { constructor(status, data) { super(data?.error || 'Ошибка'); this.status = status; this.data = data || {}; } }
export async function api(method, path, body) {
  const res = await fetch(path, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined, credentials: 'same-origin' });
  const data = res.headers.get('content-type')?.includes('json') ? await res.json() : null;
  if (!res.ok) {
    if (res.status === 401 && !path.startsWith('/api/login') && !path.startsWith('/api/setup')) { location.hash = '#/login'; }
    throw new ApiError(res.status, data);
  }
  return data;
}

/* ---------- Экранирование: всё, что пришло из базы, выводится только через esc ---------- */
export const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ---------- Даты и деньги ---------- */
const MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
const WD = ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];
const pad = n => String(n).padStart(2, '0');
export const isoDate = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const nowLocal = (d = new Date()) => `${isoDate(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
export const parseDate = s => { const [y, m, d] = s.slice(0, 10).split('-').map(Number); return new Date(y, m - 1, d); };
export const addDays = (iso, n) => { const d = parseDate(iso); d.setDate(d.getDate() + n); return isoDate(d); };
export const fmtDate = s => s ? `${s.slice(8, 10)}.${s.slice(5, 7)}.${s.slice(0, 4)}` : '';
export const fmtShort = s => s ? `${s.slice(8, 10)}.${s.slice(5, 7)}` : '';
export const fmtDay = s => { const d = parseDate(s); return `${d.getDate()} ${MONTHS[d.getMonth()]}`; };
export const fmtDayTime = s => `${fmtDay(s)}, ${s.slice(11, 16)}`;
export const weekday = s => WD[parseDate(s).getDay()];
export const rub = n => `${Math.round(n || 0).toLocaleString('ru-RU')} ₽`;
export const kg = v => v == null ? '' : `${String(Math.round(v * 10) / 10).replace('.', ',')} кг`;
export function age(birth) {
  if (!birth) return '';
  const b = parseDate(birth), n = new Date();
  let months = (n.getFullYear() - b.getFullYear()) * 12 + n.getMonth() - b.getMonth() - (n.getDate() < b.getDate() ? 1 : 0);
  if (months < 12) return `${Math.max(0, months)} мес.`;
  const y = Math.floor(months / 12), w = y % 10 === 1 && y % 100 !== 11 ? 'год' : [2, 3, 4].includes(y % 10) && ![12, 13, 14].includes(y % 100) ? 'года' : 'лет';
  return `${y} ${w}`;
}
export const plural = (n, one, few, many) => `${n} ${n % 10 === 1 && n % 100 !== 11 ? one : [2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100) ? few : many}`;

/* ---------- Компоненты ---------- */
export function btn(label, { variant = 'secondary', ic, size, act, attrs = '', iconOnly = false, disabled = false, type = 'button' } = {}) {
  if (variant === 'icon') iconOnly = true;
  const cls = ['btn', `btn--${variant}`, size ? `btn--${size}` : '', iconOnly ? 'btn--icon btn--bordered' : ''].filter(Boolean).join(' ');
  return `<button type="${type}" class="${cls}"${act ? ` data-act="${esc(act)}"` : ''}${iconOnly ? ` aria-label="${esc(label)}" title="${esc(label)}"` : ''}${disabled ? ' disabled' : ''} ${attrs}>${ic ? icon(ic) : ''}${iconOnly ? '' : esc(label)}</button>`;
}
export const badge = (text, tone = 'neutral', plain = false) => `<span class="badge badge--${tone}${plain ? ' badge--plain' : ''}">${esc(text)}</span>`;
export const alertChip = (a, muted = false) => `<span class="alert alert--${muted ? 'muted' : a.level}" title="${{ critical: 'Критично', warning: 'Внимание', info: 'Информация' }[a.level]}"><span class="alert__icon">${icon(a.level)}</span>${esc(a.text)}</span>`;
export const speciesIcon = s => icon(s === 'dog' ? 'dog' : s === 'cat' ? 'cat' : 'paw');
// Аватар человека: фото, если есть, иначе инициалы
export const personAvatar = (name, photo) => `<span class="avatar">${photo ? `<img class="pet-photo" src="${esc(photo)}" alt="" loading="lazy">` : esc(String(name || '').split(/\s+/).map(w => w[0] || '').join('').slice(0, 2).toUpperCase())}</span>`;
// Аватар пациента: фото, если есть, иначе иконка вида
export const petAvatar = p => p.photo ? `<img class="pet-photo" src="${esc(p.photo)}" alt="" loading="lazy">` : speciesIcon(p.species);
export const emptyState = ({ ic = 'paw', title, text = '', actions = '', sm = false }) => `<div class="empty${sm ? ' empty--sm' : ''}"><span class="empty__icon">${icon(ic, 'icon--xl')}</span><div class="empty__title">${esc(title)}</div>${text ? `<p class="empty__text">${esc(text)}</p>` : ''}${actions ? `<div class="empty__actions">${actions}</div>` : ''}</div>`;
export const field = (label, control, { hint = '', error = '', id = '' } = {}) => `<div class="field${error ? ' has-error' : ''}"><div class="field__label"><label${id ? ` for="${id}"` : ''}>${esc(label)}</label>${hint ? `<span class="summary__meta">${esc(hint)}</span>` : ''}</div>${control}${error ? `<div class="field__error">${icon('critical')}${esc(error)}</div>` : ''}</div>`;
export const input = (name, value = '', { type = 'text', placeholder = '', attrs = '' } = {}) => `<input class="input" id="f-${name}" name="${name}" type="${type}" value="${esc(value)}" placeholder="${esc(placeholder)}" ${attrs}>`;
export const textarea = (name, value = '', { rows = 2, placeholder = '' } = {}) => `<textarea class="input" id="f-${name}" name="${name}" rows="${rows}" placeholder="${esc(placeholder)}">${esc(value)}</textarea>`;
export const select = (name, options, value) => `<select class="input" id="f-${name}" name="${name}">${options.map(([v, l]) => `<option value="${esc(v)}"${String(v) === String(value) ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
export const choice = (name, options, value) => `<div class="choice" role="radiogroup">${options.map(([v, l, sub]) => `<label class="opt${sub ? ' opt--two' : ''}${String(v) === String(value) ? ' is-active' : ''}"><input type="radio" name="${name}" value="${esc(v)}"${String(v) === String(value) ? ' checked' : ''}>${esc(l)}${sub ? `<small>${esc(sub)}</small>` : ''}</label>`).join('')}</div>`;

/* ---------- Тост ---------- */
let toastTimer;
export function toast(text, tone = 'ok') {
  const el = document.getElementById('toast');
  el.innerHTML = `${icon(tone === 'error' ? 'critical' : 'check')}<span>${esc(text)}</span>`;
  el.className = `toast is-on${tone === 'error' ? ' toast--error' : ''}`;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('is-on'), tone === 'error' ? 6000 : 3500);
}
export const showError = e => toast(e?.message || 'Что-то пошло не так', 'error');

/* ---------- Модальное окно ---------- */
// open({ title, body, foot, wide, onSubmit(form), onAct(act, el), onMount(root) }) — возвращает close()
let modalCleanup = null;
export function openModal({ title, body, foot = '', wide = false, onSubmit, onAct, onMount, onClose }) {
  closeModal();
  const host = document.getElementById('modal');
  host.innerHTML = `<div class="overlay overlay--modal" data-close></div>
    <form class="modal${wide ? ' modal--wide' : ''}" role="dialog" aria-modal="true" aria-label="${esc(title)}" novalidate>
      <div class="modal__head"><span class="panel__title">${esc(title)}</span>${btn('Закрыть', { variant: 'icon', ic: 'x', attrs: 'data-close' }).replace('btn--icon btn--bordered', 'btn--icon')}</div>
      <div class="modal__body">${body}</div>
      ${foot ? `<div class="modal__foot">${foot}</div>` : ''}
    </form>`;
  const form = host.querySelector('form');
  const close = () => closeModal();
  const onClick = e => {
    if (e.target.closest('[data-close]')) { e.preventDefault(); return close(); }
    const a = e.target.closest('[data-act]');
    if (a && onAct) { e.preventDefault(); onAct(a.dataset.act, a, form); }
  };
  const onChange = e => {
    const r = e.target.closest('.choice input[type=radio]');
    if (r) r.closest('.choice').querySelectorAll('.opt').forEach(o => o.classList.toggle('is-active', o.contains(r)));
  };
  const onKey = e => { if (e.key === 'Escape') close(); };
  form.addEventListener('submit', async e => {
    e.preventDefault();
    if (!onSubmit) return;
    const sub = form.querySelector('[type=submit]'); if (sub) sub.disabled = true;
    try { await onSubmit(form, close); } catch (err) { showError(err); } finally { if (sub) sub.disabled = false; }
  });
  host.addEventListener('click', onClick);
  host.addEventListener('change', onChange);
  document.addEventListener('keydown', onKey);
  modalCleanup = () => { host.removeEventListener('click', onClick); host.removeEventListener('change', onChange); document.removeEventListener('keydown', onKey); host.innerHTML = ''; onClose?.(); };
  onMount?.(form);
  setTimeout(() => form.querySelector('input:not([type=hidden]):not([type=radio]):not([type=checkbox]), textarea, select')?.focus(), 30);
  return close;
}
export function closeModal() { if (modalCleanup) { const c = modalCleanup; modalCleanup = null; c(); } }
export const formData = form => Object.fromEntries(new FormData(form));
