// node --test tests/december.test.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Проверяем код именно из автономного файла OBS, без отдельной копии календаря.
const html = fs.readFileSync(path.join(__dirname, '..', 'obs_snow_soft.html'), 'utf8');
const code = html.split('<script>')[1].split('</script>')[0];
const schedule = vm.runInNewContext(code.slice(
  code.indexOf('function winterSchedule('), code.indexOf('function createWinterScene(')
) + '\nwinterSchedule');
const defaults = schedule('09:00', '14:00');
const local = (day, hm, year=2026) => Date.parse(year + '-12-' + day + 'T' + hm + '+05:00');
const at = (day, hm) => defaults.at(local(day, hm));
const count = (state, kind) => state.done.filter(job => job.kind === kind).length;

test('Границы сезона и смены в UTC+5, независимо от часового пояса компьютера', () => {
  assert.equal(at(20,'23:59:59'), null);
  assert.equal(defaults.at(Date.UTC(2026,11,20,19)).day, 21);
  assert.equal(defaults.at(Date.UTC(2026,11,21,3,59,59)).active, false);
  assert.equal(defaults.at(Date.UTC(2026,11,21,4)).active, true);
  assert.equal(at(21,'13:59:59').active, true);
  assert.equal(at(21,'14:00').active, false);
  assert.equal(at(31,'23:59:59').day, 31);
  assert.equal(defaults.at(Date.UTC(2026,11,31,19)), null);
  assert.equal(defaults.at(local(21,'09:00',2027)).done.length, 0);
});

test('Сборка занимает два дня, ширма открывается к 13:00 второго дня', () => {
  assert.equal(count(at(21,'14:00'),'tier'), 3);
  assert.deepEqual(at(21,'14:00').done,at(22,'08:59').done);
  assert.equal(count(at(22,'12:59:59'),'reveal'), 0);
  assert.equal(count(at(22,'13:00'),'reveal'), 1);
  assert.equal(count(at(22,'13:00'),'tier'), 6);
  assert.equal(count(at(23,'08:59'),'ball'), 0);
});

test('Украшения накапливаются, звезда появляется 25-го, 26–27-го эльфы отдыхают', () => {
  for (const [day, balls, strings] of [[23,6,1],[24,11,3],[25,16,4]]) {
    const s = at(day,'13:00');
    assert.equal(count(s,'ball'), balls);
    assert.equal(count(s,'lights'), strings);
  }
  assert.equal(count(at(25,'12:59:59'),'star'), 0);
  assert.equal(count(at(25,'13:00'),'star'), 1);
  for (const day of [26,27]) {
    assert.equal(at(day,'11:00').active, false);
    assert.deepEqual(at(day,'11:00').done,at(25,'14:00').done);
  }
});

test('Три доставки в сутки, после перезапуска сохраняется точный этап', () => {
  for (let day=28; day<=31; day++) {
    for (const [i, time] of ['09:00','09:00:12','11:00:06','13:00'].entries()) {
      const expected = (day-28)*3+i;
      const s = schedule('09:00','14:00').at(local(day,time));
      assert.equal(count(s,'gift'), expected);
      assert.deepEqual(s,at(day,time));
    }
  }
  assert.equal(count(at(31,'23:59'),'gift'),12);
});

test('Нестандартные часы с минутами сдвигают и масштабируют события', () => {
  const alt = schedule('16:17','17:32');
  assert.equal(alt.at(local(25,'16:16:59')).active, false);
  assert.equal(alt.at(local(25,'16:17')).active, true);
  assert.equal(count(alt.at(local(25,'17:16:59')),'star'), 0);
  assert.equal(count(alt.at(local(25,'17:17')),'star'), 1);
  assert.equal(alt.at(local(25,'17:32')).active, false);
  for (const pair of [['14:00','09:00'],['10:00','10:00'],['','12:00'],['24:00','25:00']]) {
    assert.deepEqual(schedule(...pair).at(local(23,'12:30')), at(23,'12:30'));
  }
});

test('Короткая смена, демонстрация и непрерывность анимации', () => {
  const short = schedule('00:00','00:01');
  for(let day=21; day<=31; day++) {
    const preview = short.at(short.demoStart(day)+1);
    assert.equal(preview.day, day);
    if(day===26 || day===27) continue;
    assert.ok(preview.job);
    let completed = 0;
    for(let i=0; i<60000; i+=100) {
      const s = short.at(local(day,'00:00')+i);
      assert.ok(s.active && s.u>=0 && s.u<=1);
      assert.ok(s.done.length>=completed);
      completed = s.done.length;
    }
    assert.equal(completed,at(day,'14:00').done.length);
  }
});

const stream = {
  treeBuild:'2026-12-21T09:00_2026-12-21T09:15',
  treeDecor:'2026-12-21T09:15_2026-12-21T10:00',
  treeGifts:'2026-12-21T10:00_2026-12-21T14:00',
  treeUntil:'2026-12-31',giftCount:'8'
};
const custom = (changes={})=>schedule('09:00','14:00',{...stream,...changes});

test('Все этапы одного стрима смыкаются без пауз, декор готов до подарков',()=>{
  const plan=custom(), state=hm=>plan.at(local(21,hm));
  assert.equal(plan.at(local(20,'23:59:59')),null);
  assert.equal(state('08:59').active,false);
  assert.equal(state('09:00').stage,'treeBuild');
  assert.equal(state('09:00').done.length,0);
  assert.equal(state('09:14:53').job.kind,'reveal');
  assert.equal(state('09:15').stage,'treeDecor');
  assert.equal(count(state('09:15'),'tier'),6);
  assert.equal(count(state('09:15'),'reveal'),1);
  assert.equal(count(state('09:15'),'ball'),0);
  assert.equal(state('09:59:53').job.kind,'star');
  const ready=state('10:00');
  assert.equal(ready.stage,'treeGifts');
  assert.equal(count(ready,'ball'),16);
  assert.equal(count(ready,'lights'),4);
  assert.equal(count(ready,'star'),1);
  assert.equal(count(ready,'gift'),0);
  assert.equal(state('14:00').active,false);
  assert.equal(count(plan.at(local(31,'23:59:59')),'gift'),8);
  assert.equal(plan.at(Date.parse('2027-01-01T00:00:00+05:00')),null);
  assert.equal(plan.at(local(21,'09:00',2027)),null);
});

test('По одному подарку каждые полчаса с сохранением при перезапуске',()=>{
  const plan=custom();
  for(let i=0;i<8;i++) {
    const time=local(21,'10:15')+i*1800000;
    assert.equal(plan.at(time-1000).job.kind,'gift');
    assert.equal(count(plan.at(time-1),'gift'),i);
    assert.equal(count(plan.at(time),'gift'),i+1);
    assert.deepEqual(custom().at(time),plan.at(time));
  }
  assert.equal(count(plan.at(local(21,'10:15')),'gift'),1);
  const once=custom({giftCount:'1'});
  assert.equal(count(once.at(local(21,'11:59:59')),'gift'),0);
  assert.equal(count(once.at(local(21,'12:00')),'gift'),1);
});

test('Разные часы по этапам, паузы между сменами и переход в январь',()=>{
  const plan=custom({
    treeBuild:'2026-12-29T18:00_2026-12-30T20:00',
    treeDecor:'2026-12-30T20:30_2026-12-31T23:00',
    treeGifts:'2027-01-02T03:00_2027-01-03T05:00',
    giftCount:2,treeUntil:'2027-01-04'
  });
  const state=(date,hm)=>plan.at(Date.parse(date+'T'+hm+'+05:00'));
  assert.equal(count(state('2026-12-29','21:00'),'tier'),3);
  assert.equal(state('2026-12-30','20:14').active,false);
  assert.equal(count(state('2026-12-30','20:14'),'reveal'),1);
  assert.equal(state('2026-12-30','20:30').stage,'treeDecor');
  assert.equal(state('2027-01-01','04:00').active,false);
  assert.equal(count(state('2027-01-01','04:00'),'star'),1);
  assert.equal(count(state('2027-01-02','04:00'),'gift'),1);
  assert.equal(count(state('2027-01-03','02:59'),'gift'),2);
  assert.equal(count(state('2027-01-03','04:30'),'gift'),4);
  assert.equal(count(state('2027-01-04','23:59'),'gift'),4);
  assert.equal(state('2027-01-05','00:00'),null);
});

test('Пропущенные этапы подготовлены к началу следующего, лишних подарков нет',()=>{
  const onlyGifts=custom({treeBuild:'off',treeDecor:'off'});
  const before=onlyGifts.at(local(21,'09:00'));
  assert.equal(before.active,false);
  assert.equal(count(before,'reveal'),1);
  assert.equal(count(before,'star'),1);
  assert.equal(onlyGifts.demoStart('star'),null);
  const skip=custom({treeDecor:'off'});
  assert.equal(count(skip.at(local(21,'09:30')),'star'),0);
  assert.equal(count(skip.at(local(21,'10:00')),'star'),1);
  assert.equal(count(skip.at(local(22,'10:00')),'star'),1);
  const noGifts=custom({treeGifts:'off'});
  assert.equal(count(noGifts.at(local(21,'23:00')),'gift'),0);
  assert.equal(noGifts.at(local(21,'10:30')).active,false);
  const justTree=custom({treeDecor:'off',treeGifts:'off'});
  assert.equal(count(justTree.at(local(21,'23:00')),'ball'),0);
});

test('Демо выбирает нужное действие, даже когда даты совпадают',()=>{
  for (const plan of [custom(),custom({
    treeBuild:'2026-12-01T17:00_2026-12-07T21:00',
    treeDecor:'2026-12-09T15:00_2026-12-20T20:00',
    treeGifts:'2026-12-21T08:30_2026-12-25T13:00'
  })]) {
    for(const id of ['build','reveal','ball','lights','star','gift','lastGift']) {
      const s=plan.at(plan.demoStart(id)+1);
      assert.equal(s.job.kind,({build:'tier',lastGift:'gift'})[id] || id);
      assert.ok(s.u>=0 && s.u<.01);
    }
    const last=plan.at(plan.demoStart('complete'));
    assert.equal(last.active,false);
    assert.equal(last.delivered,plan.at(plan.demoStart('lastGift')).delivered+1);
    assert.equal(plan.demoStart('21'),null);
    assert.equal(plan.demoStart('__proto__'),null);
  }
});

test('Плотное расписание не пропускает задания даже за три минуты',()=>{
  const plan=custom({
    treeBuild:'2026-12-21T12:00_2026-12-21T12:01',
    treeDecor:'2026-12-21T12:01_2026-12-21T12:02',
    treeGifts:'2026-12-21T12:02_2026-12-21T12:03',giftCount:24
  });
  let completed=0;
  for(let i=0;i<180000;i+=100) {
    const s=plan.at(local(21,'12:00')+i);
    assert.ok(s.active && s.u>=0 && s.u<=1);
    assert.ok(s.done.length>=completed && s.done.length<=completed+1);
    completed=s.done.length;
  }
  assert.equal(completed,8+21+24);
});

test('Длинная серия ограничивает стопку и сохраняет порядок после перезапуска',()=>{
  const options={treeGifts:'2026-12-21T10:00_2026-12-31T14:00',giftCount:24};
  const plan=custom(options);
  const before=plan.at(local(30,'13:59:59'));
  assert.deepEqual(before.done,plan.at(local(31,'00:00')).done);
  const state=plan.at(local(31,'14:00'));
  assert.equal(state.delivered,11*24);
  assert.equal(count(state,'gift'),60);
  assert.deepEqual(state,custom(options).at(local(31,'14:00')));
  const pile=state.done.filter(job=>job.kind==='gift');
  assert.equal(new Set(pile.map(job=>job.x+','+job.y)).size,60);
});

test('Повреждённая или пересекающаяся программа безопасно возвращает декабрьский календарь',()=>{
  for(const broken of [
    {treeDecor:'2026-12-21T09:14_2026-12-21T10:00'},
    {treeGifts:'2026-12-21T10:00_2026-12-21T10:00'},
    {treeBuild:'2026-02-30T09:00_2026-02-30T09:15'},
    {treeBuild:'2026-12-21T25:00_2026-12-21T25:15'},
    {treeUntil:'2026-12-20'},{giftCount:0},{giftCount:'abc'},{giftCount:25},{giftCount:2.5},
    {treeBuild:'off',treeDecor:'off',treeGifts:'off'}
  ]) {
    assert.equal(custom(broken).custom,false);
    assert.deepEqual(custom(broken).at(local(21,'12:00')),at(21,'12:00'));
  }
});

test('Ускоренный показ охватывает все действия, не меняя состояние реального стрима',()=>{
  const plan=custom(), demo=plan.streamDemo();
  const before=plan.at(local(21,'09:07'));
  for(let i=0;i<37;i++) {
    const s=demo(i*1500+750);
    assert.ok(s.job);
    assert.equal(s.done.length,i);
    assert.ok(Math.abs(s.u-.5)<.001);
  }
  assert.equal(demo(55500).active,false);
  assert.equal(demo(55500).delivered,8);
  assert.deepEqual(plan.at(local(21,'09:07')),before);
  assert.equal(defaults.streamDemo(),null);
  assert.equal(custom({treeGifts:'2026-12-21T11:00_2026-12-22T13:00'}).streamDemo(),null);
});
