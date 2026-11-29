// Справочник препаратов и групп для проверки аллергий.
// Справочник неполный и не заменяет решение врача. Его можно расширять: добавьте препарат в DRUGS.

export const ALLERGY_GROUPS = {
  penicillins: 'Пенициллины',
  cephalosporins: 'Цефалоспорины',
  nsaids: 'НПВС',
  sulfonamides: 'Сульфаниламиды',
  fluoroquinolones: 'Фторхинолоны',
  tetracyclines: 'Тетрациклины',
  macrolides: 'Макролиды',
};

// Перекрёстные реакции: аллергия на ключ даёт предупреждение (не запрет) на группы из значения
const CROSS = {
  penicillins: ['cephalosporins'],
  cephalosporins: ['penicillins'],
};

export const DRUGS = [
  { code: 'amoxicillin', name: 'Амоксициллин', group: 'penicillins', dose: '10–20 мг/кг × 2 р/д' },
  { code: 'amoxiclav', name: 'Амоксиклав (амоксициллин + клавуланат)', group: 'penicillins', dose: '12,5 мг/кг × 2 р/д' },
  { code: 'synulox', name: 'Синулокс', group: 'penicillins', dose: '12,5 мг/кг × 2 р/д' },
  { code: 'ampicillin', name: 'Ампициллин', group: 'penicillins', dose: '20 мг/кг × 3 р/д' },
  { code: 'benzylpenicillin', name: 'Бензилпенициллин', group: 'penicillins', dose: 'по схеме' },
  { code: 'cefazolin', name: 'Цефазолин', group: 'cephalosporins', dose: '22 мг/кг × 2 р/д' },
  { code: 'ceftriaxone', name: 'Цефтриаксон', group: 'cephalosporins', dose: '25 мг/кг × 1 р/д' },
  { code: 'cefovecin', name: 'Конвения (цефовецин)', group: 'cephalosporins', dose: '8 мг/кг однократно' },
  { code: 'cephalexin', name: 'Цефалексин', group: 'cephalosporins', dose: '15–30 мг/кг × 2 р/д' },
  { code: 'meloxicam', name: 'Мелоксикам', group: 'nsaids', dose: '0,05 мг/кг × 1 р/д' },
  { code: 'robenacoxib', name: 'Онсиор (робенакоксиб)', group: 'nsaids', dose: '1 мг/кг × 1 р/д' },
  { code: 'carprofen', name: 'Карпрофен', group: 'nsaids', dose: '4 мг/кг × 1 р/д' },
  { code: 'tmps', name: 'Триметоприм + сульфаметоксазол', group: 'sulfonamides', dose: '15 мг/кг × 2 р/д' },
  { code: 'enrofloxacin', name: 'Энрофлоксацин', group: 'fluoroquinolones', dose: '5 мг/кг × 1 р/д' },
  { code: 'marbofloxacin', name: 'Марбофлоксацин', group: 'fluoroquinolones', dose: '2 мг/кг × 1 р/д' },
  { code: 'doxycycline', name: 'Доксициклин', group: 'tetracyclines', dose: '5 мг/кг × 2 р/д' },
  { code: 'azithromycin', name: 'Азитромицин', group: 'macrolides', dose: '5 мг/кг × 1 р/д' },
  { code: 'ipakitine', name: 'Ипакитине', group: null, dose: '1 г на 5 кг × 2 р/д с кормом' },
  { code: 'benazepril', name: 'Беназеприл', group: null, dose: '0,5 мг/кг × 1 р/д' },
  { code: 'telmisartan', name: 'Семинтра (телмисартан)', group: null, dose: '1 мг/кг × 1 р/д' },
  { code: 'maropitant', name: 'Серения (маропитант)', group: null, dose: '1 мг/кг × 1 р/д' },
  { code: 'renal-diet', name: 'Ренальная диета', group: null, dose: 'постоянно' },
];

const norm = s => String(s || '').toLowerCase().replace(/ё/g, 'е');

export function findDrug(code) { return DRUGS.find(d => d.code === code) || null; }

// Проверить назначение против предупреждений пациента.
// Возвращает { level: 'block' | 'warn' | 'ok', reasons: [...] }
export function checkAllergy(alerts, { drug_code, text }) {
  const drug = findDrug(drug_code);
  const reasons = [];
  let level = 'ok';
  const group = drug?.group;
  const words = norm(drug ? drug.name : text).split(/[^a-zа-я0-9]+/).filter(w => w.length >= 5);
  for (const a of alerts) {
    if (a.allergy_group && group && a.allergy_group === group) {
      level = 'block';
      reasons.push({ level: 'block', alert: a.text, why: `${drug.name} относится к группе «${ALLERGY_GROUPS[group]}»` });
    } else if (a.allergy_group && group && (CROSS[a.allergy_group] || []).includes(group)) {
      if (level !== 'block') level = 'warn';
      reasons.push({ level: 'warn', alert: a.text, why: `Возможна перекрёстная реакция: ${ALLERGY_GROUPS[group]} и ${ALLERGY_GROUPS[a.allergy_group]}` });
    } else if (/аллерг|реакц|непереноси/.test(norm(a.text)) && words.some(w => norm(a.text).includes(w.slice(0, -1)))) {
      // Аллергия записана свободным текстом и упоминает этот препарат
      level = 'block';
      reasons.push({ level: 'block', alert: a.text, why: 'Препарат упомянут в предупреждении об аллергии' });
    }
  }
  return { level, reasons };
}
