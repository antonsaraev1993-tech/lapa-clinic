// Расписание на день: колонки по врачам, записи, боковая панель с карточкой.
import { api, esc, icon, btn, badge, alertChip, toast, showError, isoDate, addDays, fmtDay, weekday, speciesIcon, age, kg } from './ui.js';
import { store, can, searchModal } from './app.js';
import { bookingModal, startVisit, summaryCells } from './patient.js';

const STATUS = { done: ['Приём завершён', 'neutral'], no_show: ['Не пришёл', 'warning'] };
const toMin = t => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const pad = n => String(n).padStart(2, '0');

export async function scheduleView(page) {
  let date = sessionStorage.getItem('lapa-date') || isoDate();
  let data;

  async function load() {
    data = await api('GET', `/api/schedule?date=${date}`);
    render();
  }
  function render() {
    const today = isoDate();
    const from = toMin(data.hours.from), to = toMin(data.hours.to);
    const rows = []; for (let m = from; m < to; m += 30) rows.push(`${pad(Math.floor(m / 60))}:${pad(m % 60)}`);
    const docs = data.doctors;
    const nowMin = date === today ? new Date().getHours() * 60 + new Date().getMinutes() : -1;
    let grid;
    if (!docs.length) grid = `<div class="panel"><div class="empty"><div class="empty__title">В клинике пока нет врачей</div><p class="empty__text">Руководитель добавляет врачей в настройках. После этого здесь появятся их колонки.</p></div></div>`;
    else {
      grid = `<div class="schedule" style="grid-template-columns:56px repeat(${docs.length}, minmax(160px, 1fr))"><div class="schedule__col-head" style="border-left:0"></div>${docs.map(d => `<div class="schedule__col-head">${esc(d.name)}<small>${esc([d.specialty, d.room].filter(Boolean).join(' · ') || ' ')}</small></div>`).join('')}`;
      rows.forEach(t => {
        grid += `<div class="schedule__time num">${t}</div>`;
        docs.forEach(d => {
          const m = toMin(t);
          const appts = data.appointments.filter(a => a.doctor_id === d.id && toMin(a.starts_at.slice(11, 16)) >= m && toMin(a.starts_at.slice(11, 16)) < m + 30);
          const past = date < today || (date === today && m + 30 <= nowMin);
          grid += `<div class="schedule__slot${past ? ' is-past' : ''}"${!past && !appts.length && can('schedule.write') ? ` data-act="slot" data-doctor="${d.id}" data-time="${t}" title="Записать на ${t}"` : ''}>${appts.map(a => {
            const h = Math.max(1, a.duration_min / 30) * 56 - 8;
            const st = STATUS[a.status];
            const cls = ['appt', a.status !== 'planned' ? 'appt--done' : '', a.critical ? 'appt--alert' : '', a.open_visit ? 'appt--sel' : ''].filter(Boolean).join(' ');
            return `<button type="button" class="${cls}" style="height:${h}px" data-act="appt" data-id="${a.id}"${a.critical ? ' title="Есть критичное предупреждение"' : ''}><b>${esc(a.patient_name)}</b>${esc([a.species_label, a.service].filter(Boolean).join(' · '))}${st ? `<span class="appt__status">${st[0]}</span>` : a.open_visit ? '<span class="appt__status">На приёме</span>' : ''}</button>`;
          }).join('')}</div>`;
        });
      });
      grid += '</div>';
    }
    const count = data.appointments.filter(a => a.status !== 'cancelled').length;
    page.innerHTML = `<div class="page-head">
        <h1>Расписание</h1>
        <div class="date-nav">${btn('Предыдущий день', { variant: 'icon', ic: 'chevLeft', iconOnly: true, act: 'prev' })}
          <input type="date" class="input input--date" value="${date}" data-date aria-label="Дата">
          ${btn('Следующий день', { variant: 'icon', ic: 'chevRight', iconOnly: true, act: 'next' })}
          ${date !== today ? btn('Сегодня', { variant: 'text', size: 'sm', act: 'today' }) : badge('Сегодня', 'primary', true)}</div>
        <span class="summary__meta">${weekday(date)}, ${fmtDay(date)} · ${count ? `${count} ${count === 1 ? 'запись' : count < 5 ? 'записи' : 'записей'}` : 'записей нет'}</span>
      </div>${grid}`;
    const dt = page.querySelector('[data-date]');
    dt.addEventListener('change', () => { if (dt.value) setDate(dt.value); });
  }
  function setDate(d) { date = d; sessionStorage.setItem('lapa-date', d); load().catch(showError); }

  async function openDrawer(apptId) {
    const a = data.appointments.find(x => x.id === apptId);
    const card = await api('GET', `/api/patients/${a.patient_id}`);
    const p = card.patient, c = card.client;
    const host = document.getElementById('drawer');
    const isToday = date === isoDate();
    const last = card.visits.find(v => v.status === 'done');
    const actions = [];
    if (can('schedule.write') && a.status === 'planned') {
      actions.push(btn('Перенести', { size: 'sm', act: 'reschedule' }), btn('Не пришёл', { size: 'sm', act: 'no-show' }), btn('Отменить запись', { variant: 'text', size: 'sm', act: 'cancel' }));
    }
    host.innerHTML = `<div class="overlay" data-act="close"></div><aside class="drawer" role="dialog" aria-label="Пациент ${esc(p.name)}">
      <div class="drawer__head"><span class="panel__title">${esc(a.starts_at.slice(11, 16))} · ${esc(a.service || 'Приём')}</span>${btn('Закрыть', { variant: 'icon', ic: 'x', act: 'close' }).replace('btn--icon btn--bordered', 'btn--icon')}</div>
      <div class="drawer__body">
        <section class="entity entity--compact"><div class="entity__row"><div class="entity__avatar">${speciesIcon(p.species)}</div><div class="entity__main">
          <div class="entity__title"><h2 class="entity__name">${esc(p.name)}</h2></div>
          <div class="entity__facts">${esc([p.species_label, p.breed].filter(Boolean).join(', '))}${p.birth_date ? `<span class="sep">·</span>${esc(age(p.birth_date))}` : ''}${card.weights.length ? `<span class="sep">·</span>${esc(kg(card.weights.at(-1).kg))}` : ''}</div>
          <div class="entity__ids"><span>Карта <b class="num">№ ${p.card_no}</b></span></div></div></div>
          ${card.alerts.length ? `<div class="alerts">${card.alerts.map(x => alertChip(x)).join('')}</div>` : ''}</section>
        <div class="summary summary--stack">${summaryCells(card, ['vacc', 'rx', 'dx'])}</div>
        <div class="drawer__section" style="display:flex;align-items:center;gap:12px"><span class="avatar">${esc(c.name.split(' ').map(w => w[0]).join('').slice(0, 2))}</span><div style="flex:1"><div style="font-weight:600">${esc(c.name)}</div><div class="summary__meta num">${esc(c.phone)}</div></div>${c.phone ? `<a class="btn btn--icon btn--bordered btn--sm" href="tel:${esc(c.phone.replace(/[^\d+]/g, ''))}" aria-label="Позвонить" title="Позвонить">${icon('phone')}</a>` : ''}</div>
        ${last ? `<div class="drawer__section"><div class="section-label" style="margin-bottom:6px">Последний визит, ${esc(last.started_at.slice(8, 10) + '.' + last.started_at.slice(5, 7))}</div><div style="font-weight:600">${esc(last.reason || last.visit_type)}</div><div class="summary__meta">${esc(last.doctor_name)} · ${esc(last.diagnosis)}</div></div>` : ''}
        ${actions.length ? `<div class="drawer__section" style="display:flex;gap:8px;flex-wrap:wrap;border-bottom:0">${actions.join('')}</div>` : ''}
      </div>
      <div class="drawer__foot">${btn('Открыть карточку', { ic: 'external', act: 'open' })}${can('clinical.write') && isToday && a.status === 'planned' && !p.archived_at ? btn(a.open_visit ? 'Продолжить приём' : 'Начать приём', { variant: 'primary', ic: 'stetho', act: 'start' }) : ''}</div>
    </aside>`;
    const close = () => { host.innerHTML = ''; document.removeEventListener('keydown', onKey); };
    const onKey = e => { if (e.key === 'Escape' && !document.getElementById('modal').innerHTML) close(); };
    document.addEventListener('keydown', onKey);
    host.onclick = async e => {
      const act = e.target.closest('[data-act]')?.dataset.act;
      if (!act) return;
      try {
        if (act === 'close') close();
        if (act === 'open') { close(); location.hash = `#/patients/${p.id}`; }
        if (act === 'start') { close(); await startVisit(p.id, a.id); }
        if (act === 'reschedule') { close(); bookingModal({ patientId: p.id, appointment: a, onDone: load }); }
        if (act === 'no-show') { await api('PATCH', `/api/appointments/${a.id}`, { status: 'no_show' }); close(); toast(`${p.name}: отмечено, что не пришёл`); load(); }
        if (act === 'cancel') { await api('PATCH', `/api/appointments/${a.id}`, { status: 'cancelled' }); close(); toast('Запись отменена'); load(); }
      } catch (err) { showError(err); }
    };
  }

  const onClick = e => {
    const el = e.target.closest('[data-act]');
    if (!el || !page.contains(el)) return;
    const act = el.dataset.act;
    if (act === 'prev') setDate(addDays(date, -1));
    if (act === 'next') setDate(addDays(date, 1));
    if (act === 'today') setDate(isoDate());
    if (act === 'appt') openDrawer(Number(el.dataset.id)).catch(showError);
    if (act === 'slot') {
      const doctorId = Number(el.dataset.doctor), time = el.dataset.time;
      searchModal({ title: `Запись на ${time}: кого записать?`, onPick: id => bookingModal({ patientId: id, preset: { doctorId, date, time }, onDone: load }) });
    }
  };
  page.addEventListener('click', onClick);
  await load();
  const timer = setInterval(() => { if (!document.getElementById('modal').innerHTML && !document.getElementById('drawer').innerHTML) load().catch(() => {}); }, 60000);
  return { destroy() { clearInterval(timer); page.removeEventListener('click', onClick); document.getElementById('drawer').innerHTML = ''; } };
}
