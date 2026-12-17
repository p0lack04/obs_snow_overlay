const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {webcrypto} = require('node:crypto');

const read = file=>fs.readFileSync(path.join(__dirname,'..',file),'utf8');
const code=read('twitch.js');
const html=read('index.html');
const builder=html.split('<script>')[1].split('</script>')[0];
const eventType='channel.channel_points_custom_reward_redemption.add';
const scope='channel:read:redemptions';
const site='https://example.org/obs_snow_overlay/';
const auth={clientId:'example-client',access:'example-access',userId:'45',burgers:'A',seal:'B'};
const profile={user_id:'45',client_id:auth.clientId,login:'channel',scopes:[scope],expires_in:14400};
const tick=()=>new Promise(resolve=>setImmediate(resolve));

function environment() {
 const requests=[],sockets=[],timers=new Map(),storage=new Map(),elements={};
 const el=id=>elements[id]??={
  value:'',options:[],scrollIntoView(){},
  replaceChildren(...opts){this.options=opts;this.value=opts[0]?.value || '';},
  add(option){this.options.push(option);}
 };
 const store={
  setItem:(key,value)=>storage.set(key,value),getItem:key=>storage.get(key)??null,
  removeItem:key=>storage.delete(key)
 };
 class Socket {
  constructor(url){this.url=url;sockets.push(this);}
  close(){this.closed=true;this.onclose?.();}
  send(type,payload) {
   return this.onmessage({data:JSON.stringify({metadata:{message_type:type},payload})});
  }
  welcome(id='abc') {
   return this.send('session_welcome',{session:{id,keepalive_timeout_seconds:10}});
  }
  notify(id,reward,owner='45',type=eventType) {
   return this.send('notification',{subscription:{type},event:{id,reward:{id:reward},broadcaster_user_id:owner}});
  }
 }
 const page=vm.createContext({
  crypto:webcrypto,TextEncoder,TextDecoder,URL,URLSearchParams,AbortController,atob,btoa,
  Date:class extends Date {static now(){return page.now;}},now:1000000,
  localStorage:store,sessionStorage:store,location:new URL(site),
  navigator:{clipboard:{writeText:async text=>{page.clipboard=text;}}},
  WebSocket:Socket,setTimeout(fn,ms){timers.set(fn,ms);return fn;},
  clearTimeout(fn){timers.delete(fn);},
  document:{getElementById:el},Option:class {constructor(title,value){Object.assign(this,{title,value});}},
  async fetch(url,options) {
   requests.push({url,options});
   const data=url.endsWith('/validate')?profile:url.includes('custom_rewards')?
    {data:['A','B'].map(id=>({id,title:'Reward '+id,cost:500,is_enabled:true}))}:{data:[]};
   return {ok:true,json:async()=>data};
  }
 });
 vm.runInContext(code,page);
 return {page,el,requests,sockets,storage,timers,async fire(ms) {
  const match=[...timers].find(([,delay])=>ms===delay);
  assert.ok(match,'Отсутствует таймер '+ms);
  timers.delete(match[0]);
  await match[0]();
 }};
}

test('Вход запрашивает только чтение. Public использует PKCE, секрет не нужен', async()=>{
 const {page,storage}=environment();
 const urls=[];
 for(const pkce of [false,true]) {
  const url=new URL(await page.twAuthorization(auth.clientId,pkce,site,'?tree=0'));
  const params=url.searchParams;
  const pending=JSON.parse(storage.get('snow.oauth'));
  assert.equal(url.origin,'https://id.twitch.tv');
  assert.equal(params.get('scope'),scope);
  assert.equal(params.get('redirect_uri'),site);
  assert.equal(params.get('response_type'),pkce?'code':'token');
  assert.equal(params.has('client_secret'),false);
  assert.equal(params.has('code_verifier'),false);
  assert.equal(params.get('state'),pending.state);
  if(pkce) {
   const hash=await webcrypto.subtle.digest('SHA-256',new TextEncoder().encode(pending.verifier));
   assert.equal(params.get('code_challenge'),Buffer.from(hash).toString('base64url'));
  }
  urls.push(url);
 }
 assert.notEqual(urls[0].searchParams.get('state'),urls[1].searchParams.get('state'));
});

test('Возврат с Twitch очищает URL, отклоняет чужой state и просроченные запросы',()=>{
 const callback=builder.slice(builder.indexOf('const authResponse ='),builder.indexOf('const params = new URLSearchParams(authResponse'));
 for(const [state,age,ok] of [['xyz',0,true],['abc',0,false],['xyz',610000,false]]) {
  const {page,storage}=environment();
  page.location=new URL(site+'#access_token=example-access&state='+state);
  page.history={replaceState(a,b,url){page.location=new URL(url,site);}};
  storage.set('snow.oauth',JSON.stringify({at:page.now-age,state:'xyz',settings:'?tree=0'}));
  const result=vm.runInContext(callback+'\nauthResponse',page);
  assert.equal(!!result.pending,ok);
  assert.equal(page.location.href,site+'?twitch=1');
  assert.equal(storage.size,0);
 }
});

test('Сайт → зашифрованный буфер → OBS → выбор эффектов по ID и фильтрация дублей',async()=>{
 const web=environment(),obs=environment(),played=[];
 const result=new URLSearchParams({access_token:auth.access,state:'nonce'});
 await web.page.setupTwitchLogin({pending:{state:'nonce',clientId:auth.clientId,redirect:site},result},()=>site+'?twitch=1');
 assert.equal(result.has('access_token'),false);
 assert.equal(web.el('burgersReward').options.length,3);
 web.el('burgersReward').value='A';web.el('sealReward').value='A';web.el('sealReward').onchange();
 assert.ok(web.el('pack').disabled);
 web.el('sealReward').value='B';web.el('sealReward').onchange();
 await web.el('pack').onclick();
 assert.match(web.page.clipboard,/^snow1\./);
 assert.ok(!web.page.clipboard.includes(auth.access));
 assert.equal(web.storage.size,0);
 obs.page.setupTwitch(effect=>played.push(effect));
 obs.el('twData').value=web.page.clipboard;
 obs.el('twPin').value=web.el('pairCode').textContent;
 await obs.el('twLogin').onclick();
 assert.equal(obs.el('twData').value,'');
 const ws=obs.sockets[0];
 assert.equal(ws.url,'wss://eventsub.wss.twitch.tv/ws');
 await ws.welcome();
 const sub=obs.requests[1];
 assert.equal(sub.url,'https://api.twitch.tv/helix/eventsub/subscriptions');
 assert.equal(sub.options.headers.Authorization,'Bearer '+auth.access);
 assert.deepEqual(JSON.parse(sub.options.body),{type:eventType,version:'1',condition:{broadcaster_user_id:'45'},transport:{method:'websocket',session_id:'abc'}});
 assert.ok(obs.requests.every(r=>!r.url.includes(auth.access)));
 await ws.notify('1','A');await ws.notify('1','A');await ws.notify('2','B');
 await ws.notify('3','A','other');await ws.notify('4','X');await ws.notify('5','A','45','update');
 assert.deepEqual(played,['burgers','seal']);
 assert.equal(obs.storage.size,1);
 obs.el('twLogout').onclick();
 await ws.notify('6','A');
 assert.equal(played.length,2);
 assert.ok(ws.closed);
 assert.equal(obs.storage.size,0);
 assert.equal(obs.timers.size,0);
});

test('Подключение отвергает неверный код, подмену и просрочку',async()=>{
 const {page}=environment();
 const {packet,pin}=await page.twPack(auth);
 await assert.rejects(page.twUnpack(packet,(pin[0]==='1'?'2':'1')+pin.slice(1)));
 await assert.rejects(page.twUnpack(packet.slice(0,-5)+'x'));
 page.now+=601000;
 await assert.rejects(page.twUnpack(packet,pin),/expired/);
});

test('Перенос подписки без повторного POST, восстановление после потери связи и отзыв доступа',async()=>{
 const {page,requests,el,storage,sockets,fire}=environment();
 storage.set('obs-snow.twitch.v1',JSON.stringify(auth));
 const played=[];
 await page.setupTwitch(effect=>played.push(effect));
 const old=sockets[0];
 await old.welcome();
 await old.send('session_reconnect',{session:{reconnect_url:'wss://eventsub.wss.twitch.tv/ws?test=1'}});
 assert.ok(!old.closed);
 await old.notify('1','A');
 await sockets[1].welcome('transferred');
 assert.ok(old.closed);
 await sockets[1].notify('1','A');
 assert.deepEqual(played,['burgers']);
 assert.equal(requests.length,2);
 await fire(13000);
 assert.ok(sockets[1].closed);
 await fire(2000);
 await sockets[2].welcome('new');
 assert.equal(requests.length,4);
 await fire(3300000);
 assert.equal(requests.at(-1).url,'https://id.twitch.tv/oauth2/validate');
 await sockets[2].send('revocation',{subscription:{type:eventType}});
 assert.equal(storage.size,0);
 assert.equal(el('twStart').hidden,false);
});

test('При выходе во время проверки отложенный ответ не открывает сокет', async()=>{
 const {page,storage,sockets,el}=environment();
 storage.set('obs-snow.twitch.v1',JSON.stringify(auth));
 const pending=page.setupTwitch(()=>{});
 el('twLogout').onclick();
 await pending;await tick();
 assert.equal(sockets.length,0);
 assert.equal(storage.size,0);
});

test('У Public-клиента обновление токена сохраняет новый refresh token без секрета',async()=>{
 const {page,storage,sockets}=environment();
 storage.set('obs-snow.twitch.v1',JSON.stringify({...auth,refresh:'old-refresh'}));
 let refreshed=false,body;
 page.fetch=async(url,options)=>{
  if(url.endsWith('/token')) {
   refreshed=true;
   body=options.body;
   return {ok:true,json:async()=>({access_token:'new-access',refresh_token:'new-refresh'})};
  }
  if(!refreshed) return {ok:false,status:401};
  return {ok:true,json:async()=>profile};
 };
 await page.setupTwitch(()=>{});
 assert.equal(body.get('refresh_token'),'old-refresh');
 assert.equal(body.has('client_secret'),false);
 assert.equal(JSON.parse(storage.get('obs-snow.twitch.v1')).refresh,'new-refresh');
 assert.equal(sockets.length,1);
});

test('Несовпадение канала или разрешений блокирует подписку',async()=>{
 for(const data of [{...profile,user_id:'99'},{...profile,scopes:[]}]) {
  const {page,storage,sockets}=environment();
  storage.set('obs-snow.twitch.v1',JSON.stringify(auth));
  page.fetch=async()=>({ok:true,json:async()=>data});
  await page.setupTwitch(()=>{});
  assert.equal(sockets.length,0);
  assert.equal(storage.size,0);
 }
});
