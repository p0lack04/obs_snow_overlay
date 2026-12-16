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
