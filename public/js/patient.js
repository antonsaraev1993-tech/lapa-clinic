// Пациенты: список, карточка, приём с проверкой аллергий, запись, оплата и диалоги карточки.
import { api, esc, icon, btn, badge, alertChip, toast, showError, openModal, closeModal, formData, field, input, textarea, select, choice,
  isoDate, nowLocal, addDays, fmtDate, fmtShort, fmtDay, fmtDayTime, weekday, rub, kg, age, plural, speciesIcon, emptyState } from './ui.js';
import { store, can, refs, rerender } from './app.js';

const SPECIES = [['cat', 'Кошка / кот'], ['dog', 'Собака'], ['other', 'Другое']];
const CONTACT = [['telegram', 'Telegram'], ['whatsapp', 'WhatsApp'], ['call', 'Звонок'], ['sms', 'СМС']];
const CONTACT_LABEL = Object.fromEntries(CONTACT);
const VSTATUS = { overdue: ['Просрочена', 'critical'], soon: ['Скоро', 'warning'], ok: ['Действует', 'success'], none: ['Без срока', 'neutral'] };
const initials = name => name.split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase();

/* ============ Список пациентов ============ */
export async function patientView(page, id) {
  if (id) return cardView(page, id);
  page.innerHTML = `<div class="page-head"><h1>Пациенты</h1><div class="topbar__spacer"></div>${can('patients.write') ? btn('Новый пациент', { variant: 'primary', ic: 'plus', act: 'new' }) : ''}</div>
    <section class="panel"><div class="toolbar"><div class="search search--inline">${icon('search')}<input class="palette__q" id="plist-q" placeholder="Кличка, имя владельца, телефон или номер чипа" autocomplete="off"></div></div><div id="plist"></div></section>`;
  const q = page.querySelector('#plist-q'), list = page.querySelector('#plist');
  let timer;
  const load = async () => {
    const { results } = await api('GET', `/api/search?q=${encodeURIComponent(q.value)}`);
    list.innerHTML = results.length ? `<table class="table"><thead><tr><th>Пациент</th><th>Владелец</th><th>Телефон</th><th></th></tr></thead><tbody>${results.map(r => `<tr class="row-link" data-act="open" data-id="${r.id}"><td><div style="display:flex;gap:10px;align-items:center"><span class="pet__ava">${speciesIcon(r.species)}</span><div><div class="cell-main">${esc(r.name)}</div><div class="cell-sub">${esc([r.species_label, r.breed].filter(Boolean).join(', '))}</div></div></div></td><td>${esc(r.client_name)}</td><td class="num">${esc(r.phone)}</td><td class="t-right">${r.archived_at ? badge('Архив', 'neutral', true) : r.critical ? badge('Аллергия или риск', 'critical') : ''}</td></tr>`).join('')}</tbody></table>`
      : emptyState({ title: q.value ? 'Никого не нашли' : 'Пациентов пока нет', text: q.value ? 'Проверьте написание или поищите по телефону владельца.' : 'Заведите первого пациента: владелец, кличка и предупреждения.', actions: can('patients.write') ? btn('Новый пациент', { variant: 'primary', ic: 'plus', act: 'new' }) : '' });
  };
  q.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => load().catch(showError), 150); });
  page.addEventListener('click', e => {
    const a = e.target.closest('[data-act]'); if (!a) return;
    if (a.dataset.act === 'open') location.hash = `#/patients/${a.dataset.id}`;
    if (a.dataset.act === 'new') newPatientModal({ onCreated: pid => { location.hash = `#/patients/${pid}`; } });
  });
  setTimeout(() => q.focus(), 30);
  await load();
}

/* ============ Ячейки сводки ============ */
export function summaryCells(card, keys) {
  const cur = card.vaccinations.current;
  const vaccLine = v => `<div class="summary__line"><span>${icon(v.kind === 'parasite' ? 'shield' : 'syringe', 'muted')} ${esc(v.name)}</span>${v.booked ? badge(`Записан ${fmtShort(v.booked)}`, 'info') : badge(v.status === 'overdue' ? `Просрочена с ${fmtShort(v.next_due)}` : v.status === 'soon' ? `До ${fmtShort(v.next_due)}` : VSTATUS[v.status][0], VSTATUS[v.status][1])}</div>`;
  const sortedV = [...cur].sort((a, b) => ['overdue', 'soon', 'ok', 'none'].indexOf(a.status) - ['overdue', 'soon', 'ok', 'none'].indexOf(b.status));
  const hasOverdue = cur.some(v => v.status === 'overdue' && !v.booked);
  const n = card.upcoming[0];
  const cells = {
    next: `<div class="summary__cell"><span class="section-label">Ближайший визит</span>${n ? `<div class="summary__value num">${esc(fmtDayTime(n.starts_at))}</div><div class="summary__meta">${esc(n.doctor_name)}${n.service ? ' · ' + esc(n.service) : ''}${n.confirmed ? ' · подтверждён' : ''}</div>` : `<div class="summary__meta">Не записан</div>`}${can('schedule.write') && !card.patient.archived_at ? `<div>${btn(n ? 'Перенести' : 'Записать', { size: 'sm', act: n ? 'reschedule' : 'book', attrs: n ? `data-id="${n.id}"` : '' })}</div>` : ''}</div>`,
    vacc: `<div class="summary__cell${hasOverdue ? ' summary__cell--alert' : ''}"><span class="section-label">Прививки и обработки</span>${sortedV.length ? sortedV.slice(0, 3).map(vaccLine).join('') : '<div class="summary__meta">Нет данных</div>'}</div>`,
    rx: `<div class="summary__cell"><span class="section-label">Текущие назначения</span>${card.activeRx.length ? card.activeRx.slice(0, 4).map(r => `<div class="summary__line"><span>${esc(r.text.split(/,| \d| ×/)[0])}</span><span class="summary__meta num">${r.until_date ? 'до ' + fmtShort(r.until_date) : 'постоянно'}</span></div>`).join('') : '<div class="summary__meta">Нет</div>'}</div>`,
    dx: `<div class="summary__cell"><span class="section-label">Последний диагноз</span>${card.lastDiagnosis ? `<div class="summary__value">${esc(card.lastDiagnosis.diagnosis)}</div><div class="summary__meta">${fmtDate(card.lastDiagnosis.started_at)}, ${esc(card.lastDiagnosis.doctor_name)}</div>` : '<div class="summary__meta">Приёмов ещё не было</div>'}</div>`,
    remind: `<div class="summary__cell${hasOverdue ? ' summary__cell--alert' : ''}"><span class="section-label">Напомнить владельцу</span>${sortedV.filter(v => v.status === 'overdue' || v.status === 'soon').length ? sortedV.filter(v => v.status === 'overdue' || v.status === 'soon').map(v => `<div class="summary__line"><span>${esc(v.name)}</span><span style="display:inline-flex;gap:4px;align-items:center">${v.booked ? badge(`Записан ${fmtShort(v.booked)}`, 'info') : `${btn('Напомнить', { variant: 'text', size: 'sm', ic: 'send', act: 'remind', attrs: `data-id="${v.id}"` })}${badge(v.status === 'overdue' ? 'Просрочена' : `До ${fmtShort(v.next_due)}`, VSTATUS[v.status][1])}`}</span></div>`).join('') : '<div class="summary__meta">Все прививки в срок</div>'}</div>`,
    visits: `<div class="summary__cell"><span class="section-label">Визиты за год</span><div class="summary__value num">${plural(card.stats.visitsYear, 'визит', 'визита', 'визитов')}</div><div class="summary__meta">${card.visits.find(v => v.status === 'done') ? 'Последний ' + fmtDate(card.visits.find(v => v.status === 'done').started_at) : 'Ещё не было'}</div></div>`,
  };
  return keys.map(k => cells[k]).join('');
}

/* ============ Карточка пациента ============ */
async function cardView(page, id) {
  let card, tab = 'visits';
  const open = new Set();
  let visitState = null, saveTimer = null;

  async function load(keepTab = true) {
    card = await api('GET', `/api/patients/${id}`);
    if (!keepTab) tab = 'visits';
    if (card.openVisit && can('clinical.write')) {
      if (!visitState || visitState.id !== card.openVisit.id) visitState = toVisitState(card.openVisit);
    } else visitState = null;
    render();
  }
  const toVisitState = v => ({ id: v.id, reason: v.reason, anamnesis: v.anamnesis, exam: v.exam, weight_kg: v.weight_kg == null ? '' : String(v.weight_kg).replace('.', ','), diagnosis: v.diagnosis, recommendations: v.recommendations,
    prescriptions: v.prescriptions.map(r => ({ drug_code: r.drug_code, text: r.text, until_date: r.until_date || '', allergy_override: !!r.allergy_override, check: null })), started_at: v.started_at, errors: {} });

  function header() {
    const p = card.patient, archived = !!p.archived_at;
    const facts = [esc([p.species_label || SPECIES.find(s => s[0] === p.species)?.[1], p.breed].filter(Boolean).join(', ')), p.sex === 'female' ? (p.neutered ? 'Самка, стерилизована' : 'Самка') : (p.neutered ? 'Самец, кастрирован' : 'Самец'),
      p.birth_date ? `<span title="Дата рождения ${fmtDate(p.birth_date)}">${esc(age(p.birth_date))}</span>` : '',
      card.weights.length ? `<span class="weight">${icon('scale')} ${esc(kg(card.weights.at(-1).kg))}${card.weights.length > 1 ? (() => { const d = card.weights.at(-1).kg - card.weights.at(-2).kg; return Math.abs(d) >= 0.05 ? ` <span class="trend${d < 0 ? ' trend--down' : ''}" title="было ${esc(kg(card.weights.at(-2).kg))} ${fmtDate(card.weights.at(-2).date)}">${icon('arrowUp')}${d > 0 ? '+' : '−'}${esc(kg(Math.abs(d)))}</span>` : ''; })() : ''}</span>` : ''].filter(Boolean).join('<span class="sep">·</span>');
    const acts = [];
    if (!archived) {
      if (card.openVisit && can('clinical.write')) acts.push(btn('К приёму', { variant: 'primary', ic: 'play', act: 'to-visit' }));
      else {
        if (can('schedule.write')) acts.push(btn('Записать на приём', { variant: can('clinical.write') ? 'secondary' : 'primary', ic: 'calendar', act: 'book' }));
        if (can('clinical.write')) acts.push(btn('Начать приём', { variant: 'primary', ic: 'stetho', act: 'start' }));
      }
    } else if (can('patients.write')) acts.push(btn('Вернуть из архива', { act: 'restore' }));
    if (can('patients.write')) acts.push(btn('Изменить данные', { variant: 'icon', ic: 'edit', iconOnly: true, act: 'edit' }));
    const status = card.openVisit ? `<div class="entity__status"><span class="pulse"></span>На приёме с ${esc(card.openVisit.started_at.slice(11, 16))} · ${esc(card.visits.find(v => v.id === card.openVisit.id)?.doctor_name || '')}</div>`
      : archived ? `<div class="entity__status">${icon('archive')}Карточка в архиве с ${fmtDate(p.archived_at)}${p.archive_reason ? '. ' + esc(p.archive_reason) : ''}. Только просмотр</div>` : '';
    return `<section class="entity${card.openVisit ? ' entity--active' : ''}${archived ? ' entity--archived' : ''}" aria-label="Пациент ${esc(p.name)}">${status}
      <div class="entity__row"><div class="entity__avatar">${speciesIcon(p.species)}</div>
        <div class="entity__main"><div class="entity__title"><h1 class="entity__name">${esc(p.name)}</h1>${archived ? badge('Архив', 'neutral', true) : ''}</div>
          <div class="entity__facts">${facts}</div>
          <div class="entity__ids"><span>Карта <b class="num">№ ${p.card_no}</b></span>${p.chip ? `<span>Чип <b class="num">${esc(p.chip)}</b></span>` : '<span>Чип не указан</span>'}</div></div>
        <div class="entity__actions">${acts.join('')}</div></div>
      <div class="alerts">${card.alerts.map(a => `<span class="alert-wrap">${alertChip(a, archived)}${can('clinical.write') && !archived ? `<button class="alert__x" data-act="del-alert" data-id="${a.id}" aria-label="Удалить предупреждение «${esc(a.text)}»" title="Удалить">${icon('x')}</button>` : ''}</span>`).join('')}
        ${!card.alerts.length ? `<span class="summary__meta">${icon('info', 'muted')} Аллергии и особенности не указаны. Спросите владельца.</span>` : ''}
        ${can('patients.write') && !archived ? btn('Предупреждение', { variant: 'text', size: 'sm', ic: 'plus', act: 'add-alert' }) : ''}</div>
    </section>`;
  }

  function ownerAside() {
    const c = card.client, f = card.finance;
    return `<section class="panel contact" aria-label="Владелец">
      <div class="panel__head"><span class="panel__title">Владелец</span>${can('patients.write') ? btn('Изменить владельца', { variant: 'icon', ic: 'edit', size: 'sm', act: 'edit-client' }).replace('btn--icon btn--bordered', 'btn--icon') : ''}</div>
      <div class="contact__row"><div class="contact__person"><span class="avatar">${esc(initials(c.name))}</span><div><div class="contact__name">${esc(c.name)}</div><div class="summary__meta">Клиент с ${c.created_at.slice(0, 4)} года</div></div></div></div>
      <div class="contact__row"><span class="contact__phone num">${esc(c.phone)}</span>${c.phone ? `<a class="btn btn--icon btn--bordered btn--sm" href="tel:${esc(c.phone.replace(/[^\d+]/g, ''))}" aria-label="Позвонить" title="Позвонить">${icon('phone')}</a>` : ''}</div>
      <div class="contact__row"><span class="pref">${icon('send')} Предпочитает <b>&nbsp;${esc(CONTACT_LABEL[c.contact_pref])}</b></span></div>
      ${c.note ? `<div class="contact__row"><span class="summary__meta">${esc(c.note)}</span></div>` : ''}
      <div class="contact__row"><div class="pets"><div class="section-label" style="margin-bottom:4px">Животные владельца</div>
        ${card.pets.map(p => `<a class="pet${p.id === card.patient.id ? ' is-current' : ''}" href="#/patients/${p.id}"${p.id === card.patient.id ? ' aria-current="page"' : ''}><span class="pet__ava">${speciesIcon(p.species)}</span><span class="pet__name">${esc(p.name)}<small>${esc([p.species_label, p.birth_date ? age(p.birth_date) : ''].filter(Boolean).join(', '))}${p.archived_at ? ', архив' : ''}</small></span>${p.id === card.patient.id ? badge('Открыт', 'primary', true) : icon('chevRight', 'muted')}</a>`).join('')}
        ${can('patients.write') ? btn('Добавить животное', { variant: 'text', size: 'sm', ic: 'plus', act: 'add-pet' }) : ''}</div></div>
      ${f ? `<div class="contact__row">${f.balance > 0 ? `<div class="balance balance--debt"><div><div class="section-label">Долг</div><div class="balance__sum num">${rub(f.balance)}</div><div class="summary__meta">${esc(plural(f.unpaid.length, 'неоплаченный счёт', 'неоплаченных счёта', 'неоплаченных счетов'))}</div></div>${can('finance.write') ? btn('Принять оплату', { variant: 'primary', size: 'sm', ic: 'wallet', act: 'pay' }) : ''}</div>` : `<div class="balance"><div><div class="section-label">Баланс</div><div class="summary__value" style="color:var(--c-success-text)">Долга нет</div></div></div>`}</div>`
        : `<div class="contact__row"><div class="locked"><span class="locked__icon">${icon('lock')}</span><div><b>Баланс скрыт</b>У вашей роли нет доступа к финансам</div></div></div>`}
    </section>`;
  }

  function timeline() {
    const items = card.visits.filter(v => v.status === 'done');
    if (!items.length) return emptyState({ ic: 'stetho', title: 'Истории визитов пока нет', text: 'Здесь появятся приёмы, диагнозы и назначения.', actions: can('clinical.write') && !card.patient.archived_at && !card.openVisit ? btn('Начать приём', { variant: 'primary', ic: 'stetho', act: 'start' }) : '' });
    return `<div class="toolbar"><div class="topbar__spacer"></div>${btn(open.size ? 'Свернуть все' : 'Развернуть все', { variant: 'text', size: 'sm', act: open.size ? 'collapse' : 'expand' })}</div><ol class="timeline">${items.map(v => {
      const isOpen = open.has(v.id);
      const blocked = v.prescriptions.some(r => r.allergy_override);
      const inv = v.invoice ? (v.invoice.due > 0 ? badge(`Долг ${rub(v.invoice.due)}`, 'critical') : badge('Оплачено', 'success')) : '';
      return `<li class="tl${isOpen ? ' is-open' : ''}"><div class="tl__date num">${fmtShort(v.started_at)}<small>${v.started_at.slice(0, 4)} · ${weekday(v.started_at)}</small></div>
        <div class="tl__rail"><span class="tl__dot${blocked ? ' tl__dot--critical' : ''}"></span></div>
        <div class="tl__body" data-act="toggle" data-id="${v.id}" role="button" tabindex="0" aria-expanded="${isOpen}">
          <div class="tl__head"><span class="tl__reason">${esc(v.reason || v.visit_type)}</span>${inv}${badge(v.visit_type, 'neutral', true)}${icon('chevDown', 'chevron')}</div>
          <div class="tl__meta"><span>${icon('user')}${esc(v.doctor_name)}</span><span class="tl__dx">${esc(v.diagnosis)}</span></div>
          ${v.prescriptions.length ? `<div class="chips" style="margin-top:6px">${v.prescriptions.map(r => `<span class="chip${r.allergy_override ? ' chip--danger' : ''}">${icon(r.allergy_override ? 'critical' : 'pill')}<span>${esc(r.text)}</span></span>`).join('')}</div>` : ''}
          ${isOpen ? `<div class="tl__details">
            ${v.anamnesis ? `<div class="tl__full"><div class="section-label">Анамнез</div><p>${esc(v.anamnesis)}</p></div>` : ''}
            ${v.exam || v.weight_kg ? `<div><div class="section-label">Осмотр</div><p>${esc([v.weight_kg ? 'вес ' + kg(v.weight_kg) : '', v.exam].filter(Boolean).join(' · '))}</p></div>` : ''}
            ${v.prescriptions.length ? `<div><div class="section-label">Назначения</div><ul class="rx">${v.prescriptions.map(r => `<li>${esc(r.text)}${r.until_date ? `, до ${fmtDate(r.until_date)}` : ''}${r.allergy_override ? ' · назначено несмотря на аллергию' : ''}</li>`).join('')}</ul></div>` : ''}
            ${v.recommendations ? `<div class="tl__full"><div class="section-label">Рекомендации</div><p>${esc(v.recommendations)}</p></div>` : ''}
          </div>` : ''}
        </div></li>`;
    }).join('')}</ol>`;
  }

  function vaccTab() {
    const rows = card.vaccinations.all;
    const curIds = new Set(card.vaccinations.current.map(v => v.id));
    const statusOf = v => card.vaccinations.current.find(c => c.id === v.id);
    return `<div class="toolbar"><span class="summary__meta">Последняя запись по каждому препарату определяет срок следующей</span><div class="topbar__spacer"></div>${can('patients.write') && !card.patient.archived_at ? btn('Добавить запись', { size: 'sm', ic: 'plus', act: 'add-vacc' }) : ''}</div>
      ${rows.length ? `<table class="table"><thead><tr><th style="width:36%">Препарат</th><th>Сделано</th><th>Следующая</th><th>Статус</th><th class="t-right"></th></tr></thead><tbody>${rows.map(v => {
        const s = statusOf(v);
        const st = s ? (s.booked ? ['info', `Записан на ${fmtShort(s.booked)}`] : [VSTATUS[s.status][1], s.status === 'overdue' ? 'Просрочена' : s.status === 'soon' ? `Скоро, до ${fmtShort(v.next_due)}` : VSTATUS[s.status][0]]) : ['neutral', 'Заменена новой записью'];
        return `<tr class="${s && s.status === 'overdue' && !s.booked ? 'row--critical' : s && s.status === 'soon' && !s.booked ? 'row--warning' : ''}${curIds.has(v.id) ? '' : ' row--muted'}">
          <td><div class="cell-main">${esc(v.name)}</div><div class="cell-sub">${esc([v.kind === 'parasite' ? 'Обработка' : 'Прививка', v.protects].filter(Boolean).join(' · '))}</div></td>
          <td><div class="num">${fmtDate(v.done_at)}</div><div class="cell-sub">${esc(v.done_by)}</div></td><td class="num">${fmtDate(v.next_due) || '—'}</td>
          <td>${badge(st[1], st[0])}</td>
          <td class="t-right">${s && (s.status === 'overdue' || s.status === 'soon') && !s.booked && !card.patient.archived_at ? `<div class="row-actions">${can('schedule.write') ? btn('Записать', { variant: s.status === 'overdue' ? 'primary' : 'secondary', size: 'sm', act: 'book-vacc', attrs: `data-name="${esc(v.name)}"` }) : ''} ${can('patients.write') ? btn('Напомнить', { size: 'sm', ic: 'send', act: 'remind', attrs: `data-id="${v.id}"` }) : ''}</div>` : ''}</td></tr>`;
      }).join('')}</tbody></table>` : emptyState({ ic: 'syringe', sm: true, title: 'Нет данных о прививках', text: 'Если у животного есть ветпаспорт, перенесите прививки из него, чтобы клиника напоминала о следующих.', actions: can('patients.write') ? btn('Перенести из паспорта', { size: 'sm', ic: 'plus', act: 'add-vacc' }) : '' })}`;
  }

  function weightTab() {
    const w = card.weights;
    if (w.length < 2) return emptyState({ ic: 'scale', sm: true, title: w.length ? `Одно взвешивание: ${kg(w[0].kg)}` : 'Взвешиваний пока нет', text: 'Вес записывается на приёме. С двух взвешиваний здесь появится график.' });
    const W = 860, H = 260, pl = 48, pr = 24, pt = 24, pb = 32;
    const vals = w.map(x => x.kg), mn = Math.min(...vals), mx = Math.max(...vals), span = Math.max(0.4, mx - mn);
    const lo = mn - span * 0.2, hi = mx + span * 0.2;
    const x = i => pl + 20 + (i / (w.length - 1)) * (W - pl - pr - 40), y = v => pt + (1 - (v - lo) / (hi - lo)) * (H - pt - pb);
    const fmt = v => String(Math.round(v * 10) / 10).replace('.', ',');
    const ticks = [0, 1, 2, 3].map(i => lo + (hi - lo) * i / 3);
    return `<div class="chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Вес: от ${fmt(mn)} до ${fmt(mx)} кг">
      ${ticks.map(t => `<line class="grid" x1="${pl}" x2="${W - pr}" y1="${y(t)}" y2="${y(t)}"/><text x="${pl - 8}" y="${y(t) + 4}" text-anchor="end">${fmt(t)}</text>`).join('')}
      <path class="line" d="${w.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(p.kg).toFixed(1)}`).join(' ')}"/>
      ${w.map((p, i) => `<circle class="pt${i === w.length - 1 ? ' pt--last' : ''}" cx="${x(i)}" cy="${y(p.kg)}" r="${i === w.length - 1 ? 5 : 4}"/><text class="lbl" x="${x(i)}" y="${y(p.kg) - 12}" text-anchor="middle">${fmt(p.kg)}</text><text x="${x(i)}" y="${H - 10}" text-anchor="middle">${fmtShort(p.date)}</text>`).join('')}
    </svg></div>
    <div class="stats"><div class="stat"><div class="section-label">Сейчас</div><div class="stat__v num">${esc(kg(vals.at(-1)))}</div><div class="summary__meta">${fmtDate(w.at(-1).date)}</div></div>
      <div class="stat"><div class="section-label">С прошлого визита</div><div class="stat__v num">${vals.at(-1) >= vals.at(-2) ? '+' : '−'}${esc(kg(Math.abs(vals.at(-1) - vals.at(-2))))}</div><div class="summary__meta">было ${esc(kg(vals.at(-2)))}</div></div>
      <div class="stat"><div class="section-label">Минимум и максимум</div><div class="stat__v num">${fmt(mn)}–${fmt(mx)} кг</div><div class="summary__meta">${plural(w.length, 'взвешивание', 'взвешивания', 'взвешиваний')}</div></div></div>`;
  }

  function notesTab() {
    return `<div class="notes">${can('notes.write') ? `<form class="note-form" data-note><textarea class="input" name="text" rows="2" placeholder="Заметка для коллег: как держать на осмотре, удобное время записи, просьбы владельца"></textarea>${btn('Добавить', { variant: 'secondary', size: 'sm', type: 'submit' })}</form>` : ''}
      ${card.notes.length ? card.notes.map(n => `<div class="note"><div class="summary__meta">${esc(n.author || 'Сотрудник')} · ${fmtDate(n.created_at)}</div><p>${esc(n.text)}</p></div>`).join('') : '<p class="summary__meta" style="padding:8px 0">Заметок пока нет</p>'}
      ${card.reminders.length ? `<div class="section-label" style="margin:16px 0 4px">Отправленные напоминания</div>${card.reminders.map(r => `<div class="note"><div class="summary__meta">${esc(r.sent_by_name || '')} · ${fmtDate(r.sent_at)} · ${esc(CONTACT_LABEL[r.channel] || r.channel)}</div><p>${esc(r.topic)}</p></div>`).join('')}` : ''}</div>`;
  }

  /* ---------- Форма приёма ---------- */
  function visitForm() {
    const v = visitState;
    const rxRows = v.prescriptions.map((r, i) => {
      const c = r.check;
      const blocked = c?.level === 'block' && !r.allergy_override;
      return `<div class="rx-row${blocked ? ' rx-row--blocked' : r.allergy_override ? ' rx-row--override' : ''}">
        <span class="rx-row__ic">${icon(c?.level === 'block' ? 'critical' : c?.level === 'warn' ? 'warning' : 'pill')}</span>
        <input class="input" value="${esc(r.text)}" data-rx="${i}" data-rx-field="text" aria-label="Назначение">
        <label class="rx-row__until"><span class="summary__meta">до</span><input class="input" type="date" value="${esc(r.until_date)}" data-rx="${i}" data-rx-field="until_date" aria-label="Принимать до"></label>
        ${btn('Убрать назначение', { variant: 'icon', ic: 'x', size: 'sm', act: 'rx-del', attrs: `data-i="${i}"` }).replace('btn--icon btn--bordered', 'btn--icon')}
        ${blocked ? `<div class="conflict" role="alert"><span class="conflict__icon">${icon('critical', 'icon--lg')}</span><div><b>Нельзя назначать: ${esc(c.reasons[0].alert)}</b><p>${esc(c.reasons.map(x => x.why).join('. '))}.</p>
          <div class="conflict__actions">${btn('Убрать', { variant: 'primary', size: 'sm', act: 'rx-del', attrs: `data-i="${i}"` })}${btn('Назначить под мою ответственность', { variant: 'text', size: 'sm', act: 'rx-override', attrs: `data-i="${i}"` })}</div></div></div>` : ''}
        ${c?.level === 'warn' ? `<div class="suggest">${icon('warning')}<span>${esc(c.reasons.map(x => `${x.alert}: ${x.why}`).join('. '))}</span></div>` : ''}
        ${r.allergy_override ? `<div class="field__error" style="grid-column:1/-1">${icon('critical')}Назначено под ответственность врача, в истории будет отметка</div>` : ''}
      </div>`;
    }).join('');
    const overdue = card.vaccinations.current.filter(x => x.status === 'overdue' && !x.booked);
    const pastDx = [...new Set(card.visits.filter(x => x.diagnosis && x.status === 'done').map(x => x.diagnosis))];
    return `<section class="panel visit" id="visit-form" aria-label="Текущий приём">
      <div class="panel__head"><span class="panel__title">Приём ${fmtDate(v.started_at)} ${v.reason ? '· ' + esc(v.reason) : ''}</span><span class="summary__meta" data-saved>Черновик сохраняется сам</span></div>
      <div class="visit__body">
        <div class="visit__grid">${field('Причина обращения', input('reason', v.reason, { placeholder: 'Контроль, жалоба, вакцинация' }), { id: 'f-reason' })}
          ${field('Вес, кг', input('weight_kg', v.weight_kg, { placeholder: '0,0', attrs: 'inputmode="decimal"' }), { id: 'f-weight_kg' })}</div>
        ${field('Жалобы и анамнез', textarea('anamnesis', v.anamnesis, { placeholder: 'Со слов владельца' }), { id: 'f-anamnesis' })}
        ${field('Осмотр', textarea('exam', v.exam, { placeholder: 'Температура, ЧСС, слизистые, что нашли' }), { id: 'f-exam' })}
        ${field('Диагноз', `${input('diagnosis', v.diagnosis, { placeholder: 'Обязательно для завершения приёма', attrs: 'list="dx-list"' })}<datalist id="dx-list">${pastDx.map(d => `<option value="${esc(d)}">`).join('')}</datalist>`, { id: 'f-diagnosis', error: v.errors.diagnosis })}
        <div class="field${v.errors.prescriptions ? ' has-error' : ''}"><div class="field__label"><span>Назначения</span><span class="summary__meta">каждое проверяется по предупреждениям пациента</span></div>
          ${rxRows ? `<div class="rx-list">${rxRows}</div>` : ''}
          ${v.errors.prescriptions ? `<div class="field__error">${icon('critical')}${esc(v.errors.prescriptions)}</div>` : ''}
          <div class="rx-add"><input class="input" id="rx-new" list="drug-list" placeholder="Препарат из справочника или своё назначение" autocomplete="off"><datalist id="drug-list">${store.drugs.drugs.map(d => `<option value="${esc(d.name)}">${esc(d.dose)}</option>`).join('')}</datalist>${btn('Добавить', { size: 'sm', ic: 'plus', act: 'rx-add' })}</div>
        </div>
        ${overdue.length ? `<div class="suggest">${icon('syringe')}<span>Просрочено: ${esc(overdue.map(x => x.name).join(', '))}. Прививку можно сделать на этом приёме, отметьте её в услугах при завершении.</span></div>` : ''}
        ${field('Рекомендации владельцу', textarea('recommendations', v.recommendations, { placeholder: 'Что делать дома и когда прийти снова' }), { id: 'f-recommendations' })}
      </div>
      <div class="visit__foot"><span class="summary__meta">${icon('info', 'muted')} Справочник препаратов неполный и не заменяет решение врача</span><div class="topbar__spacer"></div>${btn('Завершить приём', { variant: 'primary', ic: 'check', act: 'finish' })}</div>
    </section>`;
  }
  const payload = () => ({ ...Object.fromEntries(['reason', 'anamnesis', 'exam', 'weight_kg', 'diagnosis', 'recommendations'].map(k => [k, visitState[k]])), prescriptions: visitState.prescriptions.map(r => ({ drug_code: r.drug_code, text: r.text, until_date: r.until_date, allergy_override: r.allergy_override })) });
  async function saveVisit() {
    clearTimeout(saveTimer);
    if (!visitState) return;
    const r = await api('PATCH', `/api/visits/${visitState.id}`, payload());
    const el = page.querySelector('[data-saved]'); if (el) el.textContent = `Сохранено в ${r.savedAt.slice(11, 16)}`;
  }
  const queueSave = () => { clearTimeout(saveTimer); const el = page.querySelector('[data-saved]'); if (el) el.textContent = 'Сохраняю…'; saveTimer = setTimeout(() => saveVisit().catch(showError), 700); };
  async function checkRx(r) { r.check = await api('POST', '/api/allergy-check', { patient_id: id, drug_code: r.drug_code, text: r.text }); }

  function render() {
    const p = card.patient;
    const role = store.me.role;
    const sumKeys = role === 'reception' ? ['next', 'remind', 'visits'] : ['next', 'vacc', 'rx', 'dx'];
    const TABS = [['visits', 'История визитов', card.visits.filter(v => v.status === 'done').length], ['vacc', 'Прививки и обработки', card.vaccinations.current.filter(v => v.status === 'overdue' && !v.booked).length || '', true], ['weight', 'Вес'], ['notes', 'Заметки', card.notes.length || '']];
    const content = tab === 'visits' ? timeline() : tab === 'vacc' ? vaccTab() : tab === 'weight' ? weightTab() : notesTab();
    page.innerHTML = `<nav class="crumbs" aria-label="Навигация"><a href="#/patients">Пациенты</a>${icon('chevRight')}<span>${esc(p.name)}</span></nav>
      ${header()}
      <div class="card-layout"><div class="card-layout__main">
        <section class="panel"><div class="panel__head"><span class="panel__title">${role === 'reception' ? 'Визиты и напоминания' : 'Сейчас важно'}</span><span class="summary__meta">на ${fmtDate(isoDate())}</span></div><div class="summary${sumKeys.length === 3 ? ' summary--3' : ''}">${summaryCells(card, sumKeys)}</div></section>
        ${visitState ? visitForm() : card.openVisit ? `<div class="banner">${icon('stetho', 'muted')}<span>Идёт приём у ${esc(card.visits.find(v => v.id === card.openVisit.id)?.doctor_name || 'врача')} с ${esc(card.openVisit.started_at.slice(11, 16))}</span></div>` : ''}
        <section class="panel"><div class="tabs" role="tablist">${TABS.map(([k, l, c, al]) => `<button type="button" class="tab${k === tab ? ' is-active' : ''}" role="tab" aria-selected="${k === tab}" data-act="tab" data-tab="${k}">${l}${c ? `<span class="tab__count${al ? ' tab__count--alert' : ''}">${c}</span>` : ''}</button>`).join('')}</div>${content}</section>
      </div><aside class="card-layout__aside">${ownerAside()}${can('patients.write') && !p.archived_at ? `<button type="button" class="link-danger" data-act="archive">${icon('archive')}Перенести карточку в архив</button>` : ''}</aside></div>`;
  }

  /* ---------- События ---------- */
  async function onAct(act, el) {
    const p = card.patient;
    switch (act) {
      case 'tab': tab = el.dataset.tab; return render();
      case 'toggle': { const vid = Number(el.dataset.id); open.has(vid) ? open.delete(vid) : open.add(vid); return render(); }
      case 'expand': card.visits.forEach(v => open.add(v.id)); return render();
      case 'collapse': open.clear(); return render();
      case 'start': await startVisit(p.id); return;
      case 'to-visit': return document.getElementById('visit-form')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      case 'book': return bookingModal({ patientId: p.id, onDone: () => load() });
      case 'reschedule': return bookingModal({ patientId: p.id, appointment: card.upcoming.find(a => a.id === Number(el.dataset.id)), onDone: () => load() });
      case 'book-vacc': return bookingModal({ patientId: p.id, preset: { service: el.dataset.name }, onDone: () => load() });
      case 'remind': return remindModal(p.id, Number(el.dataset.id), () => load());
      case 'pay': return payModal(card, () => load());
      case 'add-alert': return alertModal(p.id, c => { card = c; render(); });
      case 'del-alert': {
        const a = card.alerts.find(x => x.id === Number(el.dataset.id));
        if (!confirm(`Удалить предупреждение «${a.text}»?`)) return;
        card = await api('DELETE', `/api/alerts/${a.id}`); return render();
      }
      case 'add-vacc': return vaccinationModal(p.id, c => { card = c; render(); });
      case 'edit': return editPatientModal(card, () => load());
      case 'edit-client': return editClientModal(card.client, () => load());
      case 'add-pet': return newPatientModal({ clientId: card.client.id, clientName: card.client.name, onCreated: pid => { location.hash = `#/patients/${pid}`; } });
      case 'archive': return archiveModal(p, c => { card = c; render(); });
      case 'restore': card = await api('POST', `/api/patients/${p.id}/archive`, { restore: true }); toast('Карточка возвращена из архива'); return render();
      case 'rx-add': {
        const inp = page.querySelector('#rx-new'); const val = inp.value.trim(); if (!val) return inp.focus();
        const drug = store.drugs.drugs.find(d => d.name.toLowerCase() === val.toLowerCase());
        const r = { drug_code: drug?.code || null, text: drug ? `${drug.name} ${drug.dose}` : val, until_date: '', allergy_override: false, check: null };
        await checkRx(r);
        visitState.prescriptions.push(r); visitState.errors.prescriptions = '';
        render(); queueSave();
        if (r.check.level === 'block') page.querySelector('.rx-row--blocked:last-of-type')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        setTimeout(() => page.querySelector('#rx-new')?.focus(), 20);
        return;
      }
      case 'rx-del': visitState.prescriptions.splice(Number(el.dataset.i), 1); render(); return queueSave();
      case 'rx-override': {
        const r = visitState.prescriptions[Number(el.dataset.i)];
        if (!confirm(`Назначить «${r.text}», несмотря на предупреждение «${r.check.reasons[0].alert}»? В истории будет отметка, что решение принял врач.`)) return;
        r.allergy_override = true; visitState.errors.prescriptions = ''; render(); return queueSave();
      }
      case 'finish': {
        await saveVisit();
        if (!visitState.diagnosis.trim()) { visitState.errors.diagnosis = 'Укажите диагноз, без него приём не закрыть'; render(); return page.querySelector('.has-error')?.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
        if (visitState.prescriptions.some(r => r.check?.level === 'block' && !r.allergy_override)) { visitState.errors.prescriptions = 'Решите, что делать с опасным назначением'; render(); return page.querySelector('.has-error')?.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
        return finishModal(card, visitState, async res => { visitState = null; await load(); open.add(card.visits.find(v => v.status === 'done')?.id); render(); window.scrollTo({ top: 0, behavior: 'smooth' }); toast(res.total ? `Приём завершён. Счёт ${rub(res.total)} передан администратору` : 'Приём завершён'); }, err => {
          if (err.data?.field) { visitState.errors[err.data.field] = err.message; render(); page.querySelector('.has-error')?.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
        });
      }
    }
  }
  const onClick = e => { const el = e.target.closest('[data-act]'); if (!el || !page.contains(el)) return; if (el.tagName === 'A') return; e.preventDefault(); onAct(el.dataset.act, el).catch(showError); };
  const onInput = e => {
    if (!visitState) return;
    const t = e.target;
    if (t.closest('#visit-form') && t.name && t.name in visitState) { visitState[t.name] = t.value; if (visitState.errors[t.name]) { visitState.errors[t.name] = ''; t.closest('.field')?.classList.remove('has-error'); t.closest('.field')?.querySelector('.field__error')?.remove(); } queueSave(); }
    if (t.dataset.rx != null) { visitState.prescriptions[Number(t.dataset.rx)][t.dataset.rxField] = t.value; queueSave(); }
  };
  const onChange = async e => {
    const t = e.target;
    if (t.dataset.rx != null && t.dataset.rxField === 'text') {
      const r = visitState.prescriptions[Number(t.dataset.rx)];
      const drug = store.drugs.drugs.find(d => t.value.toLowerCase().startsWith(d.name.toLowerCase()));
      r.drug_code = drug?.code || null; r.allergy_override = false;
      try { await checkRx(r); render(); } catch (err) { showError(err); }
    }
  };
  const onKey = e => {
    if (e.key === 'Enter' && e.target.id === 'rx-new') { e.preventDefault(); onAct('rx-add').catch(showError); }
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('.tl__body')) { e.preventDefault(); onAct('toggle', e.target).catch(showError); }
  };
  const onSubmit = async e => {
    if (!e.target.matches('[data-note]')) return;
    e.preventDefault();
    const text = e.target.text.value.trim(); if (!text) return;
    try { card = await api('POST', `/api/patients/${id}/notes`, { text }); render(); toast('Заметка добавлена'); } catch (err) { showError(err); }
  };
  page.addEventListener('click', onClick);
  page.addEventListener('input', onInput);
  page.addEventListener('change', onChange);
  page.addEventListener('keydown', onKey);
  page.addEventListener('submit', onSubmit);
  await refs();
  await load(false);
  if (visitState) {
    for (const r of visitState.prescriptions) await checkRx(r).catch(() => {});
    render();
    if (sessionStorage.getItem('lapa-scroll-visit')) { sessionStorage.removeItem('lapa-scroll-visit'); setTimeout(() => document.getElementById('visit-form')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 80); }
  }
  return { destroy() { if (visitState && saveTimer) saveVisit().catch(() => {}); } };
}

/* ============ Действия и диалоги ============ */
export async function startVisit(patientId, appointmentId) {
  await api('POST', '/api/visits', { patient_id: patientId, appointment_id: appointmentId });
  sessionStorage.setItem('lapa-scroll-visit', '1');
  if (location.hash === `#/patients/${patientId}`) rerender(); else location.hash = `#/patients/${patientId}`;
}

function finishModal(card, v, onDone, onFieldError) {
  const services = store.services;
  const visitSvc = services.find(s => s.title.toLowerCase().startsWith(card.visits.some(x => x.status === 'done') ? 'повторный' : 'первичный'));
  const overdueNames = card.vaccinations.current.filter(x => x.status === 'overdue').map(x => x.name.toLowerCase());
  const body = `<p class="secondary">Отметьте, что сделали на приёме. Из услуг соберётся счёт для администратора, а прививки и обработки сразу попадут в карточку со сроком следующей.</p>
    <div class="svc-list">${services.map(s => `<label class="check svc"><input type="checkbox" name="svc" value="${s.id}"${s.id === visitSvc?.id ? ' checked' : ''}><span class="svc__title">${esc(s.title)}${s.vaccine_name && overdueNames.includes(s.vaccine_name.toLowerCase()) ? ' ' + badge('Просрочена', 'critical') : ''}</span><span class="num svc__price">${rub(s.price)}</span></label>`).join('')}</div>
    <div class="svc-total"><span>Итого</span><b class="num" data-total></b></div>`;
  openModal({
    title: `Завершить приём: ${card.patient.name}`, body,
    foot: `${btn('Отмена', { attrs: 'data-close' })}${btn('Завершить приём', { variant: 'primary', ic: 'check', type: 'submit' })}`,
    onMount: form => {
      const upd = () => { form.querySelector('[data-total]').textContent = rub([...form.querySelectorAll('[name=svc]:checked')].reduce((s, c) => s + services.find(x => x.id === Number(c.value)).price, 0)); };
      form.addEventListener('change', upd); upd();
    },
    onSubmit: async (form, close) => {
      try {
        const res = await api('POST', `/api/visits/${v.id}/finish`, { services: [...form.querySelectorAll('[name=svc]:checked')].map(c => Number(c.value)) });
        close(); await onDone(res);
      } catch (err) { if (err.data?.field) { close(); onFieldError(err); } throw err; }
    },
  });
}

export async function newPatientModal({ clientId = null, clientName = '', onCreated } = {}) {
  await refs();
  const groups = Object.entries(store.drugs.groups);
  const body = `${clientId ? `<div class="banner">${icon('user', 'muted')}<span>Владелец: <b>${esc(clientName)}</b></span></div>` : `<div class="section-label">Владелец</div>
      <div class="form-grid">${field('Имя и фамилия', input('client_name', '', { placeholder: 'Анна Смирнова' }), { id: 'f-client_name' })}
      ${field('Телефон', input('client_phone', '', { type: 'tel', placeholder: '+7 …' }), { id: 'f-client_phone' })}</div>
      ${field('Как связываться', choice('contact_pref', CONTACT, 'telegram'))}`}
    <div class="section-label" style="margin-top:8px">Животное</div>
    <div class="form-grid">${field('Кличка', input('name', '', { placeholder: 'Бублик' }), { id: 'f-name' })}
      ${field('Вид', select('species', SPECIES, 'cat'), { id: 'f-species' })}
      ${field('Порода', input('breed', '', { placeholder: 'метис' }), { id: 'f-breed' })}
      ${field('Дата рождения', input('birth_date', '', { type: 'date', attrs: `max="${isoDate()}"` }), { id: 'f-birth_date', hint: 'можно примерно' })}
      ${field('Пол', select('sex', [['male', 'Самец'], ['female', 'Самка']], 'male'), { id: 'f-sex' })}
      ${field('Номер чипа', input('chip', '', { attrs: 'inputmode="numeric"' }), { id: 'f-chip', hint: 'если есть' })}</div>
    <label class="check"><input type="checkbox" name="neutered"> Кастрирован или стерилизована</label>
    <div class="section-label" style="margin-top:8px">Аллергии и особенности</div>
    <p class="summary__meta" style="margin-top:-8px">Спросите владельца. Аллергию на группу препаратов программа будет проверять в каждом назначении.</p>
    ${field('Аллергия на препараты', select('allergy_group', [['', 'Нет или не знают'], ...groups.map(([k, l]) => [k, l])], ''), { id: 'f-allergy_group' })}
    ${field('Другое важное', input('other_alert', '', { placeholder: 'Например: агрессивен, нужен намордник' }), { id: 'f-other_alert' })}`;
  openModal({
    title: clientId ? 'Новое животное владельца' : 'Новый пациент', body, wide: true,
    foot: `${btn('Отмена', { attrs: 'data-close' })}${btn('Создать карточку', { variant: 'primary', ic: 'check', type: 'submit' })}`,
    onSubmit: async (form, close) => {
      const f = formData(form);
      const alerts = [];
      if (f.allergy_group) alerts.push({ level: 'critical', text: `Аллергия: ${store.drugs.groups[f.allergy_group].toLowerCase()}`, allergy_group: f.allergy_group });
      if (f.other_alert?.trim()) alerts.push({ level: 'info', text: f.other_alert.trim() });
      const label = { cat: f.sex === 'female' ? 'Кошка' : 'Кот', dog: 'Собака', other: '' }[f.species];
      const r = await api('POST', '/api/patients', {
        client_id: clientId, client: clientId ? undefined : { name: f.client_name, phone: f.client_phone, contact_pref: f.contact_pref },
        patient: { name: f.name, species: f.species, species_label: label, breed: f.breed, birth_date: f.birth_date, sex: f.sex, chip: f.chip, neutered: !!f.neutered }, alerts,
      });
      close(); toast('Карточка создана'); onCreated?.(r.id);
    },
  });
}

export async function bookingModal({ patientId, appointment = null, preset = {}, onDone }) {
  await refs();
  const card = await api('GET', `/api/patients/${patientId}`);
  const p = card.patient;
  const doctors = store.doctors;
  if (!doctors.length) return toast('Сначала руководитель должен добавить врачей в настройках', 'error');
  const st = {
    doctorId: appointment?.doctor_id || preset.doctorId || (store.me.role === 'doctor' ? store.me.id : doctors[0].id),
    date: appointment ? appointment.starts_at.slice(0, 10) : preset.date && preset.date >= isoDate() ? preset.date : isoDate(),
    time: appointment ? appointment.starts_at.slice(11, 16) : preset.time || null,
  };
  const days = Array.from({ length: 14 }, (_, i) => addDays(isoDate(), i));
  const warn = card.alerts.filter(a => a.level !== 'info' || /стресс|агресс|намордник|ассистент/i.test(a.text));
  const body = `<div class="banner">${speciesIcon(p.species)}<span><b>${esc(p.name)}</b> · ${esc(card.client.name)}, ${esc(card.client.phone)}</span></div>
    ${warn.length ? `<div class="banner banner--info">${icon('info')}<span>Из карточки: ${esc(card.alerts.map(a => a.text).join('; '))}</span></div>` : ''}
    ${field('Услуга', `${input('service', appointment?.service || preset.service || '', { placeholder: 'Приём терапевта, вакцинация…', attrs: 'list="svc-list"' })}<datalist id="svc-list">${store.services.map(s => `<option value="${esc(s.title)}">`).join('')}</datalist>`, { id: 'f-service' })}
    ${field('Врач', `<div class="choice" data-doctors>${doctors.map(d => `<button type="button" class="opt opt--two${d.id === st.doctorId ? ' is-active' : ''}" data-act="doc" data-id="${d.id}">${esc(d.name)}<small>${esc([d.specialty, d.room].filter(Boolean).join(' · ') || ' ')}</small></button>`).join('')}</div>`)}
    ${field('День', `<div class="choice choice--days" data-days>${days.map(d => `<button type="button" class="opt opt--two${d === st.date ? ' is-active' : ''}" data-act="day" data-date="${d}">${weekday(d)}<small>${Number(d.slice(8, 10))} ${fmtDay(d).split(' ')[1].slice(0, 3)}</small></button>`).join('')}</div>`)}
    ${field('Время', '<div class="slots" data-slots><span class="summary__meta">Загрузка…</span></div>', { hint: 'серые слоты заняты' })}
    <div class="form-grid">${field('Длительность', select('duration_min', [['30', '30 минут'], ['60', '1 час'], ['90', '1,5 часа'], ['120', '2 часа']], appointment?.duration_min || 30), { id: 'f-duration_min' })}
      ${field('Комментарий', input('note', appointment?.note || '', { placeholder: 'Для врача и ресепшена' }), { id: 'f-note' })}</div>
    <label class="check"><input type="checkbox" name="confirmed"${appointment?.confirmed ? ' checked' : ''}> Владелец подтвердил время</label>`;
  let form;
  const submitLabel = () => st.time ? `${appointment ? 'Перенести' : 'Записать'} на ${fmtDayTime(`${st.date} ${st.time}`)}` : 'Выберите время';
  async function loadSlots() {
    const box = form.querySelector('[data-slots]');
    const { slots } = await api('GET', `/api/slots?doctor_id=${st.doctorId}&date=${st.date}`);
    const own = appointment && appointment.doctor_id === st.doctorId && appointment.starts_at.slice(0, 10) === st.date ? appointment.starts_at.slice(11, 16) : null;
    box.innerHTML = slots.length ? slots.map(s => { const busy = s.busy && s.time !== own; return `<button type="button" class="slot${s.time === st.time ? ' is-active' : ''}"${busy ? ` disabled aria-label="${s.time}, занято"` : ` data-act="time" data-time="${s.time}"`}>${s.time}</button>`; }).join('') : '<span class="summary__meta">В этот день приёма нет</span>';
    if (st.time && slots.find(s => s.time === st.time)?.busy && st.time !== own) st.time = null;
    upd();
  }
  const upd = () => { const b = form.querySelector('[type=submit]'); b.disabled = !st.time; b.lastChild.textContent = submitLabel(); };
  openModal({
    title: appointment ? 'Перенос записи' : 'Запись на приём', body, wide: true,
    foot: `${btn('Отмена', { attrs: 'data-close' })}${btn(submitLabel(), { variant: 'primary', ic: 'check', type: 'submit', disabled: !st.time })}`,
    onMount: f => { form = f; loadSlots().catch(showError); },
    onAct: (act, el) => {
      if (act === 'doc') { st.doctorId = Number(el.dataset.id); form.querySelectorAll('[data-doctors] .opt').forEach(o => o.classList.toggle('is-active', o === el)); loadSlots().catch(showError); }
      if (act === 'day') { st.date = el.dataset.date; form.querySelectorAll('[data-days] .opt').forEach(o => o.classList.toggle('is-active', o === el)); loadSlots().catch(showError); }
      if (act === 'time') { st.time = el.dataset.time; form.querySelectorAll('.slot').forEach(o => o.classList.toggle('is-active', o === el)); upd(); }
    },
    onSubmit: async (f, close) => {
      const d = formData(f);
      const at = `${st.date} ${st.time}`;
      if (appointment) await api('PATCH', `/api/appointments/${appointment.id}`, { starts_at: at, doctor_id: st.doctorId, confirmed: !!d.confirmed });
      else await api('POST', '/api/appointments', { patient_id: p.id, doctor_id: st.doctorId, starts_at: at, duration_min: Number(d.duration_min), service: d.service, note: d.note, confirmed: !!d.confirmed });
      close();
      toast(`${p.name}: ${appointment ? 'перенесено' : 'запись'} на ${fmtDayTime(at)}, врач ${doctors.find(x => x.id === st.doctorId).name}`);
      onDone?.();
    },
  });
}

function payModal(card, onDone) {
  const f = card.finance;
  const body = `<div class="contact__person"><span class="avatar">${esc(initials(card.client.name))}</span><div><div class="contact__name">${esc(card.client.name)}</div><div class="summary__meta">${esc(card.client.phone)}</div></div></div>
    <table class="table table--boxed"><thead><tr><th>Счёт</th><th class="t-right">Осталось оплатить</th></tr></thead><tbody>${f.unpaid.map(i => `<tr><td><div class="cell-main">${esc(i.title)}${i.patient_name ? ' · ' + esc(i.patient_name) : ''}</div><div class="cell-sub">${fmtDate(i.created_at)} · всего ${rub(i.total)}${i.paid ? `, оплачено ${rub(i.paid)}` : ''}</div></td><td class="t-right num" style="font-weight:600">${rub(i.due)}</td></tr>`).join('')}</tbody></table>
    <div class="form-grid">${field('Сумма, ₽', input('amount', f.balance, { type: 'number', attrs: `min="1" max="${f.balance}" step="1"` }), { id: 'f-amount', hint: 'можно частично' })}
      ${field('Способ оплаты', choice('method', [['card', 'Карта'], ['cash', 'Наличные'], ['sbp', 'СБП']], 'card'))}</div>`;
  openModal({
    title: 'Принять оплату', body,
    foot: `${btn('Отмена', { attrs: 'data-close' })}${btn('Принять оплату', { variant: 'primary', ic: 'check', type: 'submit' })}`,
    onSubmit: async (form, close) => {
      const d = formData(form);
      const r = await api('POST', '/api/payments', { client_id: card.client.id, amount: Number(d.amount), method: d.method });
      close(); toast(r.balance ? `Оплата принята. Осталось ${rub(r.balance)}` : 'Оплата принята, долга нет'); onDone();
    },
  });
}

function alertModal(patientId, onDone) {
  const groups = Object.entries(store.drugs.groups);
  openModal({
    title: 'Новое предупреждение',
    body: `${field('Насколько важно', choice('level', [['critical', 'Критично', 'аллергия, угроза жизни'], ['warning', 'Внимание', 'хронические болезни'], ['info', 'Информация', 'поведение, особенности']], 'critical'))}
      ${field('Текст', input('text', '', { placeholder: 'Аллергия на пенициллин' }), { id: 'f-text', hint: 'коротко, до 120 знаков' })}
      ${field('Это аллергия на группу препаратов?', select('allergy_group', [['', 'Нет'], ...groups]), { id: 'f-allergy_group', hint: 'тогда назначения будут проверяться' })}`,
    foot: `${btn('Отмена', { attrs: 'data-close' })}${btn('Добавить', { variant: 'primary', type: 'submit' })}`,
    onSubmit: async (form, close) => { const c = await api('POST', `/api/patients/${patientId}/alerts`, formData(form)); close(); toast('Предупреждение добавлено'); onDone(c); },
  });
}

function vaccinationModal(patientId, onDone) {
  openModal({
    title: 'Запись о прививке или обработке',
    body: `${field('Тип', choice('kind', [['vaccine', 'Прививка'], ['parasite', 'Обработка от паразитов']], 'vaccine'))}
      <div class="form-grid">${field('Препарат', input('name', '', { placeholder: 'Nobivac Rabies' }), { id: 'f-name' })}${field('От чего', input('protects', '', { placeholder: 'Бешенство' }), { id: 'f-protects' })}
      ${field('Когда сделали', input('done_at', isoDate(), { type: 'date', attrs: `max="${isoDate()}"` }), { id: 'f-done_at' })}${field('Следующая', input('next_due', '', { type: 'date' }), { id: 'f-next_due', hint: 'чтобы напомнить' })}</div>
      ${field('Кто делал', input('done_by', '', { placeholder: 'Другая клиника, по паспорту' }), { id: 'f-done_by' })}`,
    foot: `${btn('Отмена', { attrs: 'data-close' })}${btn('Сохранить', { variant: 'primary', type: 'submit' })}`,
    onSubmit: async (form, close) => { const c = await api('POST', `/api/patients/${patientId}/vaccinations`, formData(form)); close(); toast('Запись добавлена'); onDone(c); },
  });
}

async function remindModal(patientId, vaccinationId, onDone) {
  const r = await api('POST', '/api/reminders', { patient_id: patientId, vaccination_id: vaccinationId });
  const label = { telegram: 'Открыть Telegram', whatsapp: 'Открыть WhatsApp', sms: 'Открыть СМС', call: 'Позвонить' }[r.channel];
  openModal({
    title: 'Напоминание владельцу',
    body: `<p class="secondary">Текст готов. Скопируйте его или откройте мессенджер, в котором владелец просил связываться. Напоминание отмечено в карточке.</p>${textarea('text', r.text, { rows: 4 })}`,
    foot: `${btn('Скопировать текст', { ic: 'copy', act: 'copy' })}${r.link ? `<a class="btn btn--primary" href="${esc(r.link)}" target="_blank" rel="noopener">${icon('send')}${esc(label)}</a>` : ''}`,
    onAct: async (act, el, form) => { if (act === 'copy') { await navigator.clipboard.writeText(form.text.value).catch(() => form.text.select()); toast('Текст скопирован'); } },
    onClose: onDone,
  });
}

function editPatientModal(card, onDone) {
  const p = card.patient;
  openModal({
    title: `Данные: ${p.name}`, wide: true,
    body: `<div class="form-grid">${field('Кличка', input('name', p.name), { id: 'f-name' })}${field('Вид', select('species', SPECIES, p.species), { id: 'f-species' })}
      ${field('Как называть вид', input('species_label', p.species_label, { placeholder: 'Кот, кролик, хорёк' }), { id: 'f-species_label' })}${field('Порода', input('breed', p.breed), { id: 'f-breed' })}
      ${field('Дата рождения', input('birth_date', p.birth_date || '', { type: 'date' }), { id: 'f-birth_date' })}${field('Пол', select('sex', [['male', 'Самец'], ['female', 'Самка']], p.sex), { id: 'f-sex' })}
      ${field('Номер чипа', input('chip', p.chip), { id: 'f-chip' })}</div>
      <label class="check"><input type="checkbox" name="neutered"${p.neutered ? ' checked' : ''}> Кастрирован или стерилизована</label>`,
    foot: `${btn('Отмена', { attrs: 'data-close' })}${btn('Сохранить', { variant: 'primary', type: 'submit' })}`,
    onSubmit: async (form, close) => { const d = formData(form); await api('PATCH', `/api/patients/${p.id}`, { ...d, neutered: !!d.neutered }); close(); toast('Сохранено'); onDone(); },
  });
}

function editClientModal(c, onDone) {
  openModal({
    title: 'Владелец',
    body: `<div class="form-grid">${field('Имя и фамилия', input('name', c.name), { id: 'f-name' })}${field('Телефон', input('phone', c.phone, { type: 'tel' }), { id: 'f-phone' })}
      ${field('Эл. почта', input('email', c.email, { type: 'email' }), { id: 'f-email' })}</div>
      ${field('Как связываться', choice('contact_pref', CONTACT, c.contact_pref))}
      ${field('Заметка о владельце', input('note', c.note, { placeholder: 'Удобное время, просьбы' }), { id: 'f-note' })}`,
    foot: `${btn('Отмена', { attrs: 'data-close' })}${btn('Сохранить', { variant: 'primary', type: 'submit' })}`,
    onSubmit: async (form, close) => { await api('PATCH', `/api/clients/${c.id}`, formData(form)); close(); toast('Сохранено'); onDone(); },
  });
}

function archiveModal(p, onDone) {
  openModal({
    title: `Перенести ${p.name} в архив?`,
    body: `<p class="secondary">Карточка останется доступна для просмотра, но записать на приём будет нельзя. Будущие записи отменятся, напоминания перестанут приходить. Вернуть из архива можно в любой момент.</p>
      ${field('Причина', input('reason', '', { placeholder: 'Переезд, смерть животного, перешли в другую клинику' }), { id: 'f-reason' })}`,
    foot: `${btn('Отмена', { attrs: 'data-close' })}${btn('Перенести в архив', { variant: 'danger', ic: 'archive', type: 'submit' })}`,
    onSubmit: async (form, close) => { const c = await api('POST', `/api/patients/${p.id}/archive`, formData(form)); close(); toast('Карточка в архиве'); onDone(c); },
  });
}
