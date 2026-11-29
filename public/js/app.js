// Точка входа: вход, первая настройка, каркас, поиск и маршрутизация по #адресам.
import { api, esc, icon, btn, toast, showError, openModal, closeModal, formData, field, input, speciesIcon, badge } from './ui.js';
import { scheduleView } from './schedule.js';
import { patientView, newPatientModal, bookingModal } from './patient.js';
import { remindersView } from './reminders.js';
import { settingsView, passwordModal } from './settings.js';

export const store = { me: null, clinic: null, doctors: [], drugs: null, services: null };
export const can = perm => !!store.me?.perms?.includes(perm);
const root = document.getElementById('app');

export async function loadMe() {
  const r = await api('GET', '/api/me');
  Object.assign(store, { me: r.user, clinic: r.clinic, doctors: r.doctors });
  return r;
}
export async function refs() {
  if (!store.drugs) { const [d, s] = await Promise.all([api('GET', '/api/drugs'), api('GET', '/api/services')]); store.drugs = d; store.services = s.services; }
  return store;
}

/* ---------- Вход и первая настройка ---------- */
function authPage(title, sub, formHtml, submitLabel) {
  root.innerHTML = `<div class="auth"><form class="auth__card" novalidate>
    <div class="auth__brand"><span class="sidebar__logo">${icon('paw')}</span><div><b>Лапа</b><div class="summary__meta">${esc(sub)}</div></div></div>
    <h1 class="auth__title">${esc(title)}</h1>${formHtml}
    <div class="auth__error" role="alert"></div>
    ${btn(submitLabel, { variant: 'primary', type: 'submit' })}
  </form></div>`;
  const form = root.querySelector('form');
  setTimeout(() => form.querySelector('input')?.focus(), 30);
  return form;
}
function setupView() {
  const form = authPage('Настройка клиники', 'Первый запуск', `
    <p class="secondary">Создайте учётную запись руководителя. Потом в настройках вы добавите врачей и администраторов.</p>
    ${field('Название клиники', input('clinic', '', { placeholder: 'Ветклиника на Гагарина' }), { id: 'f-clinic' })}
    ${field('Телефон клиники', input('phone', '', { placeholder: '+7 …', type: 'tel' }), { id: 'f-phone', hint: 'для напоминаний владельцам' })}
    ${field('Ваше имя', input('name', '', { placeholder: 'Имя и фамилия' }), { id: 'f-name' })}
    ${field('Логин', input('login', '', { attrs: 'autocomplete="username" autocapitalize="off"' }), { id: 'f-login' })}
    ${field('Пароль', input('password', '', { type: 'password', attrs: 'autocomplete="new-password" minlength="8"' }), { id: 'f-password', hint: 'не короче 8 символов' })}`, 'Создать клинику');
  form.addEventListener('submit', async e => {
    e.preventDefault();
    try { await api('POST', '/api/setup', formData(form)); location.hash = '#/schedule'; boot(); }
    catch (err) { form.querySelector('.auth__error').textContent = err.message; }
  });
}
function loginView(clinic) {
  const form = authPage('Вход', clinic || 'Программа для ветклиники', `
    ${field('Логин', input('login', '', { attrs: 'autocomplete="username" autocapitalize="off"' }), { id: 'f-login' })}
    ${field('Пароль', input('password', '', { type: 'password', attrs: 'autocomplete="current-password"' }), { id: 'f-password' })}`, 'Войти');
  form.addEventListener('submit', async e => {
    e.preventDefault();
    try { await api('POST', '/api/login', formData(form)); location.hash = '#/schedule'; boot(); }
    catch (err) { form.querySelector('.auth__error').textContent = err.message; }
  });
}

/* ---------- Каркас ---------- */
const NAV = [['schedule', 'calendar', 'Расписание'], ['patients', 'paw', 'Пациенты'], ['reminders', 'bell', 'Напоминания']];
function shell(active, content) {
  const u = store.me;
  const ini = u.name.split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase();
  return `<div class="app">
    <aside class="sidebar">
      <div class="sidebar__brand"><span class="sidebar__logo">${icon('paw')}</span><span class="sidebar__brand-text">Лапа<div class="sidebar__clinic">${esc(store.clinic.name)}</div></span></div>
      ${NAV.map(([k, ic, l]) => `<a class="nav-item${k === active ? ' is-active' : ''}" href="#/${k}">${icon(ic, 'icon--lg')}<span>${l}</span></a>`).join('')}
      <div class="sidebar__spacer"></div>
      ${can('staff') ? `<a class="nav-item${active === 'settings' ? ' is-active' : ''}" href="#/settings">${icon('settings', 'icon--lg')}<span>Настройки</span></a>` : ''}
    </aside>
    <div class="main">
      <header class="topbar">
        <button class="search" data-act="search" type="button">${icon('search')}<span>Кличка, владелец или телефон</span><kbd class="kbd">⌘K</kbd></button>
        <div class="topbar__spacer"></div>
        ${can('patients.write') ? btn('Новый пациент', { ic: 'plus', act: 'new-patient' }) : ''}
        ${can('schedule.write') ? btn('Новая запись', { variant: 'primary', ic: 'calendar', act: 'new-appointment' }) : ''}
        <div class="user-menu">
          <button class="user" type="button" data-act="user-menu" aria-haspopup="true"><span class="avatar">${esc(ini)}</span><div><div class="user__name">${esc(u.name)}</div><div class="user__role">${esc(u.roleLabel)}</div></div></button>
          <div class="menu" hidden>
            <button type="button" data-act="password">${icon('key')}Сменить пароль</button>
            <button type="button" data-act="logout">${icon('logout')}Выйти</button>
          </div>
        </div>
      </header>
      <div class="page" id="page">${content}</div>
    </div>
  </div>`;
}

/* ---------- Поиск (⌘K) ---------- */
export function searchModal({ title = 'Поиск пациента', onPick } = {}) {
  let timer;
  const pick = onPick || (id => { location.hash = `#/patients/${id}`; });
  const close = openModal({
    title,
    body: `<div class="palette__input">${icon('search')}<input id="palette-q" class="palette__q" autocomplete="off" placeholder="Кличка, имя владельца или телефон"></div><div class="palette__list" id="palette-list"></div>`,
    onAct: (act, el) => { if (act === 'pick') { close(); pick(Number(el.dataset.id)); } if (act === 'new') { close(); newPatientModal({ onCreated: pick }); } },
    onMount: form => {
      const q = form.querySelector('#palette-q'), list = form.querySelector('#palette-list');
      const load = async () => {
        try {
          const { results } = await api('GET', `/api/search?q=${encodeURIComponent(q.value)}`);
          list.innerHTML = (q.value ? '' : '<div class="section-label" style="padding:8px 12px 4px">Недавние</div>') +
            (results.length ? results.map(r => `<button type="button" class="palette__item" data-act="pick" data-id="${r.id}"><span class="pet__ava">${speciesIcon(r.species)}</span><span class="pet__name">${esc(r.name)}<small>${esc([r.species_label, r.breed].filter(Boolean).join(', '))} · ${esc(r.client_name)} · ${esc(r.phone)}</small></span>${r.archived_at ? badge('Архив', 'neutral', true) : r.critical ? badge('Аллергия или риск', 'critical') : ''}</button>`).join('')
              : `<div class="palette__empty">Никого не нашли.${can('patients.write') ? ` ${btn('Завести нового пациента', { variant: 'text', size: 'sm', act: 'new' })}` : ''}</div>`);
        } catch (e) { showError(e); }
      };
      q.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(load, 150); });
      q.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); list.querySelector('.palette__item')?.click(); } });
      form.classList.add('modal--palette');
      load();
    },
  });
}

/* ---------- Маршруты ---------- */
let current = null;
async function route() {
  closeModal();
  const [, section = 'schedule', id] = location.hash.replace(/^#\/?/, '#/').split('/');
  if (!store.me) return;
  const views = { schedule: scheduleView, patients: patientView, reminders: remindersView, settings: settingsView };
  const view = views[section] || scheduleView;
  if (section === 'settings' && !can('staff')) { location.hash = '#/schedule'; return; }
  root.innerHTML = shell(section in views ? section : 'schedule', '<div class="page-loading">Загрузка…</div>');
  current?.destroy?.();
  try { current = await view(document.getElementById('page'), id ? Number(id) : null); }
  catch (e) { if (e.status !== 401) { document.getElementById('page').innerHTML = `<div class="panel" style="margin-top:16px">${`<div class="empty"><div class="empty__title">Не удалось открыть страницу</div><p class="empty__text">${esc(e.message)}</p></div>`}</div>`; } }
}
export function rerender() { route(); }

document.addEventListener('click', async e => {
  const a = e.target.closest('[data-act]');
  const menu = document.querySelector('.menu');
  if (menu && !e.target.closest('.user-menu')) menu.hidden = true;
  if (!a || a.closest('#modal') || a.closest('#page')) return;
  const act = a.dataset.act;
  if (act === 'search') searchModal();
  if (act === 'new-patient') newPatientModal({ onCreated: id => { location.hash = `#/patients/${id}`; } });
  if (act === 'new-appointment') searchModal({ title: 'Кого записать?', onPick: id => bookingModal({ patientId: id, onDone: () => rerender() }) });
  if (act === 'user-menu') { const m = a.parentElement.querySelector('.menu'); m.hidden = !m.hidden; }
  if (act === 'password') passwordModal();
  if (act === 'logout') { try { await api('POST', '/api/logout'); } catch {} store.me = null; location.hash = '#/login'; boot(); }
});
document.addEventListener('keydown', e => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k' && store.me) { e.preventDefault(); searchModal(); }
});
window.addEventListener('hashchange', () => { if (store.me && !location.hash.startsWith('#/login')) route(); });

export async function boot() {
  try {
    const status = await api('GET', '/api/status');
    if (status.needsSetup) return setupView();
    try { await loadMe(); } catch { return loginView(status.clinic); }
    if (location.hash.startsWith('#/login') || !location.hash) location.hash = '#/schedule';
    document.title = `Лапа · ${store.clinic.name}`;
    await route();
  } catch (e) {
    root.innerHTML = `<div class="auth"><div class="auth__card"><h1 class="auth__title">Сервер недоступен</h1><p class="secondary">${esc(e.message)}. Проверьте, что программа запущена на компьютере клиники.</p></div></div>`;
  }
}
boot();
