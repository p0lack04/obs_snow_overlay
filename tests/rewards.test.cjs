const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const script = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8')
  .split('<script>')[1].split('</script>')[0];
const overlay = script('obs_snow_soft.html');
const builder = script('index.html');
const generator = builder.match(/function obsRaw\(effect\) \{[\s\S]*?\n\}/)[0];
const obsRaw = vm.runInNewContext(generator + '\nobsRaw');

function scene({preview=false, file=false}={}) {
  const events = {};
  let now=0, depth=0, images=0, shapes=0;
  const g = {
    createLinearGradient:()=>({addColorStop(){}}),
    setTransform(){}, clearRect(){}, arc(){}, beginPath(){}, fill(shape){if(shape) shapes++;},
    stroke(){}, ellipse(){}, scale(){}, rotate(){}, translate(){},
    save(){depth++;}, restore(){assert.ok(depth>0); depth--;},
    drawImage(image,...args){assert.ok(args.every(Number.isFinite)); images++;}
  };
  const canvas = {getContext:()=>g};
  const page = vm.createContext({
    document:{getElementById:()=>canvas,createElement:()=>({getContext:()=>g})},
    URLSearchParams, Path2D:class {}, performance:{now:()=>now},
    location:{search:'?tree=0',origin:file?'file://':'https://example.org',protocol:file?'file:':'https:'},
    innerWidth:1280, innerHeight:720, devicePixelRatio:1,
    addEventListener:(name,fn)=>{events[name]=fn;}, requestAnimationFrame(){},
    Math:Object.assign(Object.create(Math),{random:()=>.5})
  });
  page.window=page;
  page.parent=preview?{}:page;
  vm.runInContext(overlay,page);
  return {
    // Используем JSON из конструктора. obs-browser передаёт объект event_data в detail.
    redeem(effect) {
      const command = JSON.parse(obsRaw(effect));
      assert.equal(command.requestType,'CallVendorRequest');
      assert.equal(command.requestData.vendorName,'obs-browser');
      assert.equal(command.requestData.requestType,'emit_event');
      const {event_name,event_data} = command.requestData.requestData;
      assert.deepEqual(event_data,{effect});
      events[event_name]({detail:event_data});
    },
    message(effect, overrides={}) {
      events.message({source:page.parent,origin:file?'null':page.location.origin,
        data:{type:'snow-preview-reward',effect},...overrides});
    },
    draw(ms) {
      now=ms;
      images=shapes=0;
      vm.runInContext('drawRewards(performance.now())',page);
      assert.equal(depth,0);
      return [images>0,shapes>0];
    }
  };
}

test('Обе команды OBS Raw работают при выключенной ёлке и завершаются независимо',()=>{
  const s=scene();
  assert.deepEqual(s.draw(0),[false,false]);
  s.redeem('burgers');
  s.redeem('seal');
  assert.deepEqual(s.draw(1800),[true,true]);
  assert.deepEqual(s.draw(4510),[true,false]);
  assert.deepEqual(s.draw(5400),[false,false]);
});

test('Повторная награда ждёт окончания предыдущей без потери запусков',()=>{
  const s=scene();
  s.redeem('seal');
  s.draw(3200);
  s.redeem('seal');
  s.redeem('seal');
  for(const ms of [4500,6700,9000,11200]) assert.deepEqual(s.draw(ms),[false,true]);
  assert.deepEqual(s.draw(13500),[false,false]);
});

test('Сторонние команды и сообщения предпросмотра не запускают эффекты в OBS',()=>{
  const s=scene();
  for(const effect of ['unknown','__proto__','constructor',{},null]) s.redeem(effect);
  s.message('seal');
  assert.deepEqual(s.draw(1500),[false,false]);
});

test('Превью принимает команды только от своего конструктора, включая локальный файл',()=>{
  for(const file of [false,true]) {
    const s=scene({preview:true,file});
    s.redeem('seal');
    s.message('seal',{source:{}});
    s.message('seal',{origin:'https://other.example.org'});
    assert.deepEqual(s.draw(1000),[false,false]);
    s.message('seal');
    assert.deepEqual(s.draw(2200),[false,true]);
    s.message('seal');
    assert.deepEqual(s.draw(5600),[false,true]);
    assert.deepEqual(s.draw(6700),[false,false]);
  }
});
