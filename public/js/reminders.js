// Напоминания: прививки и обработки, у которых срок прошёл или наступит в ближайшие 2 недели.
import { api, esc, icon, btn, badge, toast, showError, openModal, textarea, fmtDate, fmtShort, speciesIcon, petAvatar, emptyState } from './ui.js';
import { can } from './app.js';

const CH = { telegram: 'Telegram', whatsapp: 'WhatsApp', call: 'Звонок', sms: 'СМС' };

export async function remindersView(page) {
  async function load() {
    const { items } = await api('GET', '/api/reminders/due');
    const overdue = items.filter(i => i.vaccination.status === 'overdue');
    const row = i => `<tr class="${i.vaccination.status === 'overdue' ? 'row--critical' : 'row--warning'}">
      <td><a class="pet" href="#/patients/${i.patient_id}" style="border:0;padding:0"><span class="pet__ava">${petAvatar(i)}</span><span class="pet__name">${esc(i.patient_name)}<small>${esc(i.client_name)}</small></span></a></td>
      <td><div class="cell-main">${esc(i.vaccination.name)}</div><div class="cell-sub">${i.vaccination.kind === 'parasite' ? 'Обработка' : 'Прививка'}${i.vaccination.protects ? ' · ' + esc(i.vaccination.protects) : ''}</div></td>
      <td>${badge(i.vaccination.status === 'overdue' ? `Просрочена с ${fmtShort(i.vaccination.next_due)}` : `До ${fmtShort(i.vaccination.next_due)}`, i.vaccination.status === 'overdue' ? 'critical' : 'warning')}</td>
      <td><div class="num">${esc(i.phone)}</div><div class="cell-sub">${esc(CH[i.contact_pref])}</div></td>
      <td class="cell-sub">${i.last_reminded ? `Напоминали ${fmtDate(i.last_reminded)}` : 'Ещё не напоминали'}</td>
      <td class="t-right">${can('patients.write') ? btn('Напомнить', { size: 'sm', ic: 'send', act: 'remind', attrs: `data-p="${i.patient_id}" data-v="${i.vaccination.id}"` }) : ''}</td></tr>`;
    page.innerHTML = `<div class="page-head"><h1>Напоминания</h1><span class="summary__meta">прививки и обработки: просроченные и на ближайшие 2 недели</span></div>
      <section class="panel">${items.length ? `<table class="table"><thead><tr><th>Пациент</th><th>Препарат</th><th>Срок</th><th>Связь</th><th>Последнее</th><th></th></tr></thead><tbody>${items.map(row).join('')}</tbody></table>`
        : emptyState({ ic: 'check', title: 'Всё в срок', text: 'Когда у кого-то подойдёт срок прививки или обработки, он появится здесь. Записанные на приём в список не попадают.' })}</section>
      ${overdue.length ? `<p class="summary__meta" style="margin-top:12px">${icon('info', 'muted')} Просрочено: ${overdue.length}. После записи на приём пациент исчезнет из списка.</p>` : ''}`;
  }
  page.addEventListener('click', async e => {
    const a = e.target.closest('[data-act="remind"]'); if (!a) return;
    try {
      const r = await api('POST', '/api/reminders', { patient_id: Number(a.dataset.p), vaccination_id: Number(a.dataset.v) });
      const label = { telegram: 'Открыть Telegram', whatsapp: 'Открыть WhatsApp', sms: 'Открыть СМС', call: 'Позвонить' }[r.channel];
      openModal({
        title: 'Напоминание владельцу',
        body: `<p class="secondary">Скопируйте текст или откройте мессенджер. Отметка о напоминании уже сохранена.</p>${textarea('text', r.text, { rows: 4 })}`,
        foot: `${btn('Скопировать текст', { ic: 'copy', act: 'copy' })}${r.link ? `<a class="btn btn--primary" href="${esc(r.link)}" target="_blank" rel="noopener">${icon('send')}${esc(label)}</a>` : ''}`,
        onAct: async (act, el, form) => { if (act === 'copy') { await navigator.clipboard.writeText(form.text.value).catch(() => form.text.select()); toast('Текст скопирован'); } },
        onClose: () => load().catch(showError),
      });
    } catch (err) { showError(err); }
  });
  await load();
}
