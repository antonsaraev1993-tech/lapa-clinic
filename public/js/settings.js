// Настройки руководителя: клиника, сотрудники, прайс, резервная копия. И смена своего пароля для всех.
import { api, esc, icon, btn, badge, toast, showError, openModal, formData, field, input, select, rub } from './ui.js';
import { store, loadMe } from './app.js';

const ROLES = [['doctor', 'Врач', 'приёмы, назначения, расписание'], ['reception', 'Администратор', 'запись, оплата, напоминания'], ['intern', 'Стажёр', 'только просмотр, без финансов'], ['owner', 'Руководитель', 'всё, включая сотрудников и копии']];
const ROLE_LABEL = Object.fromEntries(ROLES.map(r => [r[0], r[1]]));

export async function settingsView(page) {
  async function load() {
    const [{ users }, { settings }, { services }] = await Promise.all([api('GET', '/api/users'), api('GET', '/api/settings'), api('GET', '/api/services')]);
    page.innerHTML = `<div class="page-head"><h1>Настройки</h1></div>
      <div class="settings">
        <section class="panel"><div class="panel__head"><span class="panel__title">Сотрудники</span>${btn('Добавить сотрудника', { size: 'sm', ic: 'plus', act: 'add-user' })}</div>
          <table class="table"><thead><tr><th>Имя</th><th>Логин</th><th>Роль</th><th>Специализация, кабинет</th><th></th></tr></thead><tbody>${users.map(u => `<tr class="${u.active ? '' : 'row--muted'}">
            <td class="cell-main">${esc(u.name)}${u.active ? '' : ' ' + badge('Отключён', 'neutral', true)}</td><td class="num">${esc(u.login)}</td><td>${esc(ROLE_LABEL[u.role])}</td><td class="cell-sub">${esc([u.specialty, u.room].filter(Boolean).join(' · '))}</td>
            <td class="t-right">${btn('Изменить', { size: 'sm', act: 'edit-user', attrs: `data-id="${u.id}"` })}</td></tr>`).join('')}</tbody></table></section>

        <section class="panel"><div class="panel__head"><span class="panel__title">Клиника</span></div>
          <form class="panel__body form-grid" data-form="clinic">
            ${field('Название', input('clinic_name', settings.clinic_name), { id: 'f-clinic_name' })}
            ${field('Телефон', input('clinic_phone', settings.clinic_phone, { type: 'tel' }), { id: 'f-clinic_phone', hint: 'подставляется в напоминания' })}
            ${field('Адрес', input('clinic_address', settings.clinic_address || ''), { id: 'f-clinic_address' })}
            <div class="form-grid">${field('Начало дня', input('day_start', settings.day_start || '09:00', { type: 'time' }), { id: 'f-day_start' })}${field('Конец дня', input('day_end', settings.day_end || '20:00', { type: 'time' }), { id: 'f-day_end' })}</div>
            <div>${btn('Сохранить', { variant: 'primary', type: 'submit' })}</div>
          </form></section>

        <section class="panel"><div class="panel__head"><span class="panel__title">Услуги и цены</span>${btn('Добавить услугу', { size: 'sm', ic: 'plus', act: 'add-service' })}</div>
          <table class="table"><thead><tr><th>Услуга</th><th>Цена</th><th>Прививка или обработка</th><th></th></tr></thead><tbody>${services.map(s => `<tr>
            <td class="cell-main">${esc(s.title)}</td><td class="num">${rub(s.price)}</td><td class="cell-sub">${s.vaccine_name ? `${esc(s.vaccine_name)}, повтор через ${s.vaccine_months} мес.` : '—'}</td>
            <td class="t-right">${btn('Изменить', { size: 'sm', act: 'edit-service', attrs: `data-id="${s.id}"` })}</td></tr>`).join('')}</tbody></table></section>

        <section class="panel"><div class="panel__head"><span class="panel__title">Резервная копия</span></div>
          <div class="panel__body"><p class="secondary" style="margin-bottom:12px">Вся база клиники в одном файле: пациенты, приёмы, расписание, оплаты. Скачивайте копию хотя бы раз в неделю и храните отдельно от компьютера клиники. Чтобы восстановить базу, положите файл в каталог данных под именем lapa.sqlite.</p>
          <a class="btn btn--secondary" href="/api/backup" download>${icon('download')}Скачать копию базы</a></div></section>
      </div>`;
    page.querySelector('[data-form="clinic"]').addEventListener('submit', async e => {
      e.preventDefault();
      try { await api('PUT', '/api/settings', formData(e.target)); await loadMe(); toast('Настройки сохранены'); } catch (err) { showError(err); }
    });
    page.onclick = e => {
      const a = e.target.closest('[data-act]'); if (!a) return;
      const id = Number(a.dataset.id);
      if (a.dataset.act === 'add-user') userModal(null, load);
      if (a.dataset.act === 'edit-user') userModal(users.find(u => u.id === id), load);
      if (a.dataset.act === 'add-service') serviceModal(null, load);
      if (a.dataset.act === 'edit-service') serviceModal(services.find(s => s.id === id), load);
    };
  }
  await load();
}

function userModal(u, onDone) {
  openModal({
    title: u ? `Сотрудник: ${u.name}` : 'Новый сотрудник', wide: true,
    body: `<div class="form-grid">${field('Имя', input('name', u?.name || '', { placeholder: 'Кузнецова Е. В.' }), { id: 'f-name', hint: 'так будет в расписании' })}
      ${field('Логин', input('login', u?.login || '', { attrs: `autocapitalize="off"${u ? ' disabled' : ''}` }), { id: 'f-login' })}</div>
      ${field('Роль', `<div class="choice">${ROLES.map(([v, l, sub]) => `<label class="opt opt--two${(u?.role || 'doctor') === v ? ' is-active' : ''}"><input type="radio" name="role" value="${v}"${(u?.role || 'doctor') === v ? ' checked' : ''}>${l}<small>${sub}</small></label>`).join('')}</div>`)}
      <div class="form-grid">${field('Специализация', input('specialty', u?.specialty || '', { placeholder: 'Терапевт, хирург' }), { id: 'f-specialty' })}${field('Кабинет', input('room', u?.room || '', { placeholder: 'каб. 2' }), { id: 'f-room' })}</div>
      ${field(u ? 'Новый пароль' : 'Пароль', input('password', '', { type: 'password', attrs: 'autocomplete="new-password"' }), { id: 'f-password', hint: u ? 'оставьте пустым, чтобы не менять' : 'не короче 8 символов, сотрудник сменит его сам' })}
      ${u ? `<label class="check"><input type="checkbox" name="active"${u.active ? ' checked' : ''}> Может входить в программу</label>` : ''}`,
    foot: `${btn('Отмена', { attrs: 'data-close' })}${btn(u ? 'Сохранить' : 'Добавить', { variant: 'primary', type: 'submit' })}`,
    onSubmit: async (form, close) => {
      const d = formData(form);
      if (u) await api('PATCH', `/api/users/${u.id}`, { ...d, active: !!d.active, password: d.password || undefined });
      else await api('POST', '/api/users', d);
      await loadMe(); close(); toast(u ? 'Сохранено' : 'Сотрудник добавлен. Передайте ему логин и пароль'); onDone();
    },
  });
}

function serviceModal(s, onDone) {
  openModal({
    title: s ? 'Услуга' : 'Новая услуга',
    body: `${field('Название', input('title', s?.title || ''), { id: 'f-title' })}${field('Цена, ₽', input('price', s?.price ?? '', { type: 'number', attrs: 'min="0" step="1"' }), { id: 'f-price' })}
      ${s ? `<label class="check"><input type="checkbox" name="active" checked> Показывать в списке услуг</label>` : `<div class="section-label">Если это прививка или обработка</div>
      <div class="form-grid">${field('Препарат', input('vaccine_name', '', { placeholder: 'Nobivac Rabies' }), { id: 'f-vaccine_name' })}${field('Повтор через, мес.', input('vaccine_months', '', { type: 'number', attrs: 'min="1" max="60"' }), { id: 'f-vaccine_months' })}
      ${field('От чего', input('vaccine_protects', '', { placeholder: 'Бешенство' }), { id: 'f-vaccine_protects' })}${field('Тип', select('vaccine_kind', [['vaccine', 'Прививка'], ['parasite', 'Обработка']], 'vaccine'), { id: 'f-vaccine_kind' })}</div>`}`,
    foot: `${btn('Отмена', { attrs: 'data-close' })}${btn('Сохранить', { variant: 'primary', type: 'submit' })}`,
    onSubmit: async (form, close) => {
      const d = formData(form);
      if (s) await api('PATCH', `/api/services/${s.id}`, { title: d.title, price: Number(d.price), active: !!d.active });
      else await api('POST', '/api/services', d);
      store.services = null; store.drugs = null; close(); toast('Сохранено'); onDone();
    },
  });
}

export function passwordModal() {
  openModal({
    title: 'Смена пароля',
    body: `${field('Текущий пароль', input('current', '', { type: 'password', attrs: 'autocomplete="current-password"' }), { id: 'f-current' })}
      ${field('Новый пароль', input('password', '', { type: 'password', attrs: 'autocomplete="new-password"' }), { id: 'f-password', hint: 'не короче 8 символов' })}`,
    foot: `${btn('Отмена', { attrs: 'data-close' })}${btn('Сменить пароль', { variant: 'primary', type: 'submit' })}`,
    onSubmit: async (form, close) => { await api('POST', '/api/me/password', formData(form)); close(); toast('Пароль изменён. На других устройствах нужно войти заново'); },
  });
}
