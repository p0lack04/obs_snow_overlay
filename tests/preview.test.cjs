const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'obs_snow_soft.html'), 'utf8')
  .split('<script>')[1].split('</script>')[0];

test('Снег появляется и восстанавливается после временного размера iframe 0×0', () => {
  let nextFrame, onResize, drawn = 0;
  const ctx = {
    setTransform(){}, clearRect(){}, beginPath(){}, fill(){},
    arc(x, y, r) {
      assert.ok([x,y,r].every(Number.isFinite));
      drawn++;
    }
  };
  const page = vm.createContext({
    URLSearchParams, location:{search:'?tree=0'}, performance:{now:()=>0},
    // Снежинки в середине окна не попадают в сугробы во время проверки.
    Math:Object.assign(Object.create(Math), {random:()=>.5}),
    innerWidth:0, innerHeight:0, devicePixelRatio:1,
    document:{getElementById:()=>({getContext:()=>ctx})},
    addEventListener(type, cb) { if (type==='resize') onResize=cb; },
    requestAnimationFrame(cb) { nextFrame=cb; }
  });
  vm.runInContext(source,page);
  nextFrame(0);
  assert.equal(drawn,0);
  // Первый ненулевой размер может появиться до события resize.
  page.innerWidth=640;
  page.innerHeight=360;
  nextFrame(0);
  assert.equal(drawn,270);
  vm.runInContext('bank.fill(2)',page);
  for (const [w,h] of [[640,0],[0,0],[0,360]]) {
    page.innerWidth=w;
    page.innerHeight=h;
    onResize();
    nextFrame(20);
    assert.equal(drawn,270);
  }
  page.innerWidth=1280;
  page.innerHeight=720;
  onResize();
  assert.ok(vm.runInContext('bank.every(h=>h===4)',page));
  vm.runInContext('bank.fill(0)',page);
  nextFrame(20);
  assert.equal(drawn,540);
});

test('Для старых ссылок действует уменьшенный размер, для новых — выбранный масштаб', () => {
  for (const [value,expected] of [['',65],['abc',65],['10',30],['55',55],['100',100],['120',100]]) {
    const page = vm.createContext({
      URLSearchParams, location:{search:value ? '?treeSize='+value : ''},
      performance:{now:()=>0}, innerWidth:0, innerHeight:0, window:{},
      document:{getElementById:()=>({getContext:()=>({})}),createElement:()=>({getContext:()=>({})})},
      addEventListener(){}, requestAnimationFrame(){}
    });
    vm.runInContext(source,page);
    assert.equal(vm.runInContext('settings.treeSize',page),expected);
  }
});
