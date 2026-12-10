import { createHash } from 'node:crypto';

export const librarySchema = `
  CREATE TABLE IF NOT EXISTS exercises (
    id TEXT PRIMARY KEY, doctor TEXT NOT NULL, created TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS exercise_versions (
    exercise TEXT NOT NULL REFERENCES exercises(id), version INTEGER NOT NULL, definition TEXT NOT NULL,
    PRIMARY KEY(exercise,version)
  );
  CREATE TABLE IF NOT EXISTS drafts (
    id TEXT PRIMARY KEY, doctor TEXT NOT NULL, exercise TEXT, config TEXT NOT NULL, published TEXT
  );
  CREATE TABLE IF NOT EXISTS complexes (
    id TEXT PRIMARY KEY, doctor TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS complex_versions (
    complex TEXT NOT NULL REFERENCES complexes(id), version INTEGER NOT NULL, definition TEXT NOT NULL,
    PRIMARY KEY(complex,version)
  );
  CREATE TABLE IF NOT EXISTS complex_category_colors (
    doctor TEXT NOT NULL, category TEXT NOT NULL, color TEXT NOT NULL,
    PRIMARY KEY(doctor,category)
  );
  CREATE TABLE IF NOT EXISTS library_catalog_imports (
    doctor TEXT NOT NULL, catalog TEXT NOT NULL, created TEXT NOT NULL,
    PRIMARY KEY(doctor,catalog)
  );
`;

const exercise = (slug, name, englishName, instruction, dosage, dosageText, equipment) =>
  ({slug,name,englishName,instruction,dosage,dosageText,equipment});

// Reviewed selection from AAOS, with original descriptions paraphrased in Ukrainian.
// Source dosage is educational metadata, not a fabricated camera reference.
export const aaosComplexes = [
  {
    slug:'spine', name:'Рухливість і стабілізація спини',
    source:{publisher:'AAOS / OrthoInfo',title:'Spine Conditioning Program',
      url:'https://www.orthoinfo.org/globalassets/pdfs/spine-conditioning-program_3-20-25.pdf'},
    equipment:'Килимок',
    exercises:[
      exercise('kneeling-back-extension','Розтягування спини навколішки','Kneeling Back Extension',
        'Станьте на долоні й коліна, розташувавши плечі над долонями. Плавно перемістіть тіло вперед, потім відведіть таз до п’ят, витягуючи руки. Затримуйтеся в обох положеннях по 5 секунд. Тримайте шию на одній лінії зі спиною.',
        {sets:1,repetitions:10,holdSeconds:5},'10 повторень; утримання обох положень по 5 с','Килимок'),
      exercise('knee-to-chest','Підтягування колін до грудей','Knee to Chest',
        'Ляжте на спину. Підтягніть спочатку одне коліно до грудей, потім інше, далі обидва разом. Напружуйте м’язи живота й зберігайте контакт спини з підлогою. Утримуйте положення 5 секунд.',
        {sets:3,repetitions:10,holdSeconds:5},'3 підходи по 10; утримання 5 с','Килимок'),
      exercise('bird-dog','Птах-собака','Bird Dog',
        'Станьте на долоні й коліна: плечі над долонями, таз над колінами. Напружте живіт, витягніть руку вперед, а протилежну ногу назад. Зберігайте рівну спину й утримуйте положення 15 секунд. Поверніться та змініть сторону.',
        {sets:1,repetitions:5,holdSeconds:15},'5 повторень; утримання 15 с','Килимок'),
      exercise('hip-bridge','Сідничний місток','Hip Bridge',
        'Ляжте на спину, зігніть коліна й поставте стопи на підлогу, руки вздовж тіла. Напружте м’язи живота та сідниць, підніміть таз до прямої лінії від плечей до колін. Утримуйте 15 секунд, потім повільно опустіть таз. Не напружуйте шию.',
        {sets:1,repetitions:5,holdSeconds:15},'5 повторень; утримання 15 с','Килимок'),
    ],
  },
  {
    slug:'shoulder', name:'Рухливість і зміцнення плечового поясу',
    source:{publisher:'AAOS / OrthoInfo',title:'Rotator Cuff and Shoulder Conditioning Program',
      url:'https://www.orthoinfo.org/globalassets/pdfs/rotator-cuff-and-shoulder-conditioning-program-2026.pdf'},
    equipment:'Стійкий стіл, еластична стрічка, підібране фахівцем обтяження',
    exercises:[
      exercise('pendulum','Маятник рукою','Pendulum',
        'Нахиліться вперед, спираючись однією рукою на стійкий стіл. Іншу руку розслабте й опустіть. Виконайте невеликі плавні рухи вперед-назад, убік і по колу. Повторіть іншою рукою. Не округлюйте спину й не блокуйте коліна.',
        {sets:2,repetitions:10,holdSeconds:0},'2 підходи по 10','Стійкий стіл для опори'),
      exercise('crossover-arm-stretch','Розтягування руки поперек грудей','Crossover Arm Stretch',
        'Розслабте плечі. Обережно притягніть одну руку поперек грудей, підтримуючи її за верхню частину руки. Утримуйте 30 секунд, розслабтеся на 30 секунд і змініть сторону. Не тисніть на лікоть.',
        {sets:1,repetitions:4,holdSeconds:30,perSide:true},'По 4 рази на сторону; утримання 30 с','Не потрібне'),
      exercise('standing-row','Тяга еластичної стрічки стоячи','Standing Row',
        'Надійно закріпіть еластичну стрічку на стійкій опорі. Стоячи, тримайте зігнутий лікоть біля тулуба й повільно відводьте його назад, зближуючи лопатки. Плавно поверніться у вихідне положення. Опір підбирає фахівець.',
        {sets:3,repetitions:8,holdSeconds:0},'3 підходи по 8','Еластична стрічка та стійка опора'),
      exercise('elbow-flexion','Згинання ліктя','Elbow Flexion',
        'Станьте рівно, рівномірно розподіливши вагу на обидві стопи. Тримайте лікоть біля тулуба й повільно піднімайте підібране обтяження до плеча. Затримайтеся на 2 секунди й плавно опустіть руку. Не розгойдуйте її.',
        {sets:3,repetitions:8,holdSeconds:2},'3 підходи по 8; утримання вгорі 2 с','Підібране фахівцем обтяження'),
    ],
  },
  {
    slug:'knee', name:'Зміцнення м’язів, що підтримують коліно',
    source:{publisher:'AAOS / OrthoInfo',title:'Knee Conditioning Program',
      url:'https://www.orthoinfo.org/bodypart/kneelower-leg/knee-conditioning-program/'},
    equipment:'Стійкий стілець і килимок; додаткову вагу визначає фахівець',
    exercises:[
      exercise('half-squats','Неглибоке присідання','Half Squats',
        'Поставте стопи на ширині плечей. Зберігаючи підняту грудну клітку, відведіть таз назад і неглибоко присядьте, наче сідаєте на стілець. Спирайтеся на п’яти, утримуйте 5 секунд і поверніться вгору. За потреби тримайтеся за опору.',
        {sets:3,repetitions:10,holdSeconds:5},'3 підходи по 10; утримання 5 с','Стійкий стілець або стіна за потреби'),
      exercise('hamstring-curls','Згинання коліна стоячи','Hamstring Curls',
        'Тримайтеся за спинку стільця або стіну. Зігніть коліно вибраної ноги й підніміть п’яту назад у комфортній безболісній амплітуді. Тримайте коліна близько одне до одного. Затримайтеся на 5 секунд і повільно опустіть стопу.',
        {sets:3,repetitions:10,holdSeconds:5},'3 підходи по 10; утримання 5 с','Стійкий стілець або стіна'),
      exercise('leg-extensions','Розгинання коліна сидячи','Leg Extensions',
        'Сядьте рівно на стілець. Напружте передню поверхню стегна й повільно випряміть та підніміть вибрану ногу. Утримуйте 5 секунд, розслабтеся й поверніть стопу на підлогу. Не розгойдуйте ногу.',
        {sets:3,repetitions:10,holdSeconds:5},'3 підходи по 10; утримання 5 с','Стілець'),
      exercise('straight-leg-raises','Піднімання прямої ноги','Straight-Leg Raises',
        'Напівлежачи з опорою на лікті під плечима, зігніть одну ногу й поставте її стопу на підлогу. Напружте стегно іншої, прямої ноги та повільно підніміть її на 15–25 см. Утримуйте 5 секунд і плавно опустіть. Розслабляйте шию та плечі.',
        {sets:3,repetitions:10,holdSeconds:5},'3 підходи по 10; утримання 5 с','Килимок'),
    ],
  },
];

export const catalogId = 'aaos-approved-2026-11';
const ownedId = (doctor, slug) => `aaos-${createHash('sha256').update(doctor).digest('hex').slice(0,16)}-${slug}`;

export function referenceReady(value) {
  if (![2,3].includes(value.dimension)||!Array.isArray(value.videoIds)||!value.videoIds.length) return false;
  const validPhases=(phases,min)=>Array.isArray(phases)&&phases.length>=min&&phases.every(phase=>
    Array.isArray(phase?.criteria)&&phase.criteria.length>0&&phase.criteria.every(rule=>Number.isFinite(rule.target)));
  if (!value.views) return validPhases(value.phases,2);
  if (!Array.isArray(value.views)) return false;
  const tracks=value.views.filter(track=>track?.frames?.some(points=>points&&Object.keys(points).length));
  return tracks.length>0&&tracks.every(track=>validPhases(track.phases,1));
}

export function catalogMetadata(value) {
  return Object.fromEntries(['catalog','englishName','source','dosage','dosageText','equipment']
    .filter(key=>value?.[key]!==undefined).map(key=>[key,value[key]]));
}

export function seedAAOSLibrary(db, doctor) {
  if (typeof doctor!=='string' || !doctor) throw new Error('A doctor id is required');
  if (db.prepare('SELECT 1 FROM library_catalog_imports WHERE doctor=? AND catalog=?').get(doctor,catalogId)) return false;
  db.exec('BEGIN IMMEDIATE');
  try {
    const created=new Date().toISOString();
    for (const group of aaosComplexes) {
      const items=group.exercises.map(item=>{
        const id=ownedId(doctor,item.slug);
        const definition={...catalogMetadata(item),name:item.name,instruction:item.instruction,
          catalog:{id:catalogId,slug:item.slug,complex:group.slug},source:{...group.source,exercise:item.englishName},
          status:'needs-reference',dimension:null,videoIds:[],phases:[],repetitions:item.dosage.repetitions,
          errorLimit:10,tempoTolerance:35};
        db.prepare('INSERT OR IGNORE INTO exercises VALUES (?,?,?)').run(id,doctor,created);
        db.prepare('INSERT OR IGNORE INTO exercise_versions VALUES (?,?,?)').run(id,1,JSON.stringify(definition));
        return {id,version:1,name:item.name};
      });
      const id=ownedId(doctor,`complex-${group.slug}`);
      db.prepare('INSERT OR IGNORE INTO complexes VALUES (?,?)').run(id,doctor);
      db.prepare('INSERT OR IGNORE INTO complex_versions VALUES (?,?,?)').run(id,1,JSON.stringify({
        name:group.name,exercises:items,equipment:group.equipment,source:group.source,
        catalog:{id:catalogId,slug:group.slug},
      }));
    }
    db.prepare('INSERT INTO library_catalog_imports VALUES (?,?,?)').run(doctor,catalogId,created);
    db.exec('COMMIT');
    return true;
  } catch(error) { db.exec('ROLLBACK');throw error; }
}
