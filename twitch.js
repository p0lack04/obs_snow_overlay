'use strict';
// Подключается на странице конструктора и только в онлайн-источнике с twitch=1.
const TW_SCOPE = 'channel:read:redemptions';
const TW_EVENT = 'channel.channel_points_custom_reward_redemption.add';
const TW_STORE = 'obs-snow.twitch.v1';
const TW_LIFETIME = 10 * 60 * 1000;
const twEl = id => document.getElementById(id);
const twRandom = n => crypto.getRandomValues(new Uint8Array(n));
const twEncode = bytes => btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
const twDecode = text => Uint8Array.from(atob(text.replaceAll('-','+').replaceAll('_','/')), c=>c.charCodeAt(0));
const twText = value => new TextEncoder().encode(value);

async function twRequest(endpoint, options={}) {
 const controller=new AbortController();
 const timeout=setTimeout(()=>controller.abort(),12000);
 try {
  const response=await fetch(endpoint,{
   ...options, signal:controller.signal, redirect:'error', credentials:'omit',
   referrerPolicy:'no-referrer', cache:'no-store'
  });
  if(!response.ok) throw Object.assign(new Error('Twitch API'),{status:response.status});
  return await response.json();
 } finally {clearTimeout(timeout);}
}
function twToken(params) {
 return twRequest('https://id.twitch.tv/oauth2/token',{method:'POST',body:new URLSearchParams(params)});
}
function twHelix(auth, route, body) {
 const headers={'Client-Id':auth.clientId,Authorization:'Bearer '+auth.access};
 if(body) headers['Content-Type']='application/json';
 return twRequest('https://api.twitch.tv/helix/'+route,{
  headers,method:body?'POST':'GET',body:body?JSON.stringify(body):undefined
 });
}
async function twValidate(auth) {
 const profile=await twRequest('https://id.twitch.tv/oauth2/validate',{headers:{Authorization:'OAuth '+auth.access}});
 if(profile.client_id!==auth.clientId || !profile.user_id || (auth.userId && profile.user_id!==auth.userId)
    || !profile.scopes?.includes(TW_SCOPE)) throw Object.assign(new Error('Scope or account'),{status:403});
 return profile;
}

// Браузер и OBS не делят хранилище. В буфер попадает только зашифрованный пакет.
// Случайный код вводится отдельно. Ни код, ни пакет не входят в URL оверлея.
async function twKey(pin,salt) {
 const seed=await crypto.subtle.importKey('raw',twText(pin),'PBKDF2',false,['deriveKey']);
 return crypto.subtle.deriveKey({name:'PBKDF2',salt,hash:'SHA-256',iterations:600000},
  seed,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
}
async function twPack(auth) {
 const pin=Array.from(crypto.getRandomValues(new Uint32Array(4)),x=>String(x%10000).padStart(4,'0')).join('');
 const salt=twRandom(16), iv=twRandom(12);
 const data=twText(JSON.stringify({auth,created:Date.now()}));
 const encrypted=await crypto.subtle.encrypt({name:'AES-GCM',iv},await twKey(pin,salt),data);
 return {pin,packet:['snow1',twEncode(salt),twEncode(iv),twEncode(new Uint8Array(encrypted))].join('.')};
}
async function twUnpack(packet,pin) {
 const parts=packet.trim().split('.');
 pin=pin.replace(/\s/g,'');
 if(packet.length>8192 || parts.length!==4 || parts[0]!=='snow1' || !/^\d{16}$/.test(pin)) throw Error('format');
 const [,salt,iv,cipher]=parts.map((part,i)=>i?twDecode(part):part);
 const bytes=await crypto.subtle.decrypt({name:'AES-GCM',iv},await twKey(pin,salt),cipher);
 const {auth,created}=JSON.parse(new TextDecoder().decode(bytes));
 const age=Date.now()-created;
 if(!(age>=-30000 && age<TW_LIFETIME)) throw Error('expired');
 if(!auth?.access || !auth.clientId || !auth.userId || !(auth.burgers || auth.seal) || auth.burgers===auth.seal)
  throw Error('format');
 return auth;
}

async function twAuthorization(clientId,publicClient,redirect,settings) {
 const state=twEncode(twRandom(32));
 const pending={clientId,state,redirect,settings,at:Date.now()};
 const query=new URLSearchParams({
  client_id:clientId,redirect_uri:redirect,response_type:publicClient?'code':'token',
  state,scope:TW_SCOPE,force_verify:'true'
 });
 if(publicClient) {
  pending.verifier=twEncode(twRandom(48));
  const digest=await crypto.subtle.digest('SHA-256',twText(pending.verifier));
  query.set('code_challenge',twEncode(new Uint8Array(digest)));
  query.set('code_challenge_method','S256');
 }
 sessionStorage.setItem('snow.oauth',JSON.stringify(pending));
 return 'https://id.twitch.tv/oauth2/authorize?'+query;
}

function setupTwitchLogin(callback,sourceUrl) {
 const el=twEl;
 const redirect=new URL('./',location.href).href;
 const status=msg=>{el('loginStatus').textContent=msg;};
 const notice=msg=>{el('packStatus').textContent=msg;};
 const burgers=el('burgersReward'),seal=el('sealReward');
 let auth=null, expirePacket, expireLogin;
 el('redirectUrl').textContent=redirect;
 el('login').disabled=false;
 el('login').onclick=async()=>{
  const id=el('client').value.trim(), source=sourceUrl();
  if(!source) return status('Сначала исправь время активности ёлки.');
  if(!/^[a-z0-9]{20,64}$/i.test(id)) return status('Проверь Client ID в настройках приложения.');
  el('login').disabled=true;
  try {
   location.assign(await twAuthorization(id,el('clientType').value==='public',redirect,new URL(source).search));
  } catch {
   el('login').disabled=false;
   status('Открой сайт по HTTPS и разреши хранение данных в этой вкладке.');
  }
 };
 function clearPacket() {
  clearTimeout(expirePacket);
  el('pairInfo').hidden=true;
  el('manualPack').value=el('pairCode').textContent='';
  notice('');
 }
 function logout() {
  auth=null;
  clearTimeout(expireLogin);
  clearPacket();
  burgers.replaceChildren(); seal.replaceChildren();
  el('bindings').hidden=true;
  el('loginForm').hidden=false;
  status('Вход в этой вкладке завершён. Подключение в OBS сохраняется.');
 }
 el('forgetLogin').onclick=logout;
 function checkSelection() {
  clearPacket();
  const same=burgers.value===seal.value;
  el('pack').disabled=same;
  if(same) notice(burgers.value?'Выбери разные награды для двух эффектов.':'Выбери хотя бы одну награду.');
 }
 burgers.onchange=seal.onchange=checkSelection;
 async function rewards() {
  const current=auth;
  el('reloadRewards').disabled=true;
  try {
   const {data}=await twHelix(current,'channel_points/custom_rewards?broadcaster_id='+encodeURIComponent(current.userId));
   if(auth!==current) return;
   for(const select of [burgers,seal]) {
    const saved=select.value;
    select.replaceChildren(new Option('Отключено',''));
    for(const reward of data) {
     const paused=!reward.is_enabled || reward.is_paused;
     select.add(new Option(reward.title+' · '+reward.cost+(paused?' (пауза)':''),reward.id));
    }
    if(data.some(r=>r.id===saved)) select.value=saved;
   }
   checkSelection();
   if(!data.length) notice('Создай пользовательские награды в Twitch и нажми «Обновить награды».');
  } catch(error) {
   if(auth!==current) return;
   if(error.status===401) {logout();status('Сессия истекла. Войди снова.');}
   else notice('Не удалось получить награды. Проверь доступ к баллам канала и обнови список.');
  } finally {el('reloadRewards').disabled=false;}
 }
 el('reloadRewards').onclick=rewards;
 el('copySource').onclick=async()=>{
  clearPacket();
  const url=sourceUrl();
  if(!url) return notice('Проверь настройки времени ёлки.');
  try {
   await navigator.clipboard.writeText(url);
   notice('Ссылка скопирована. Вставь её в источник «Браузер» в OBS.');
  } catch {el('url').select();notice('Скопируй выделенную ссылку для OBS вручную.');}
 };
 el('pack').onclick=async()=>{
  if(!auth || burgers.value===seal.value) return;
  const current=auth;
  clearPacket();
  el('pack').disabled=true;
  try {
   const {packet,pin}=await twPack({...auth,burgers:burgers.value,seal:seal.value});
   if(current!==auth) return;
   el('pairCode').textContent=pin.match(/.{4}/g).join(' ');
   el('pairInfo').hidden=false;
   el('manualPack').hidden=true;
   expirePacket=setTimeout(()=>{clearPacket();notice('Код истёк. Скопируй подключение заново.');},TW_LIFETIME);
   try {
    await navigator.clipboard.writeText(packet);
    notice('Подключение скопировано. Сначала вставь его в OBS, затем введи код.');
   } catch {
    const box=el('manualPack');
    box.value=packet;box.hidden=false;box.select();
    notice('Скопируй выделенные данные вручную с помощью Ctrl+C или Cmd+C.');
   }
  } catch {notice('Не удалось зашифровать подключение. Открой сайт в современном браузере по HTTPS.');}
  finally {el('pack').disabled=burgers.value===seal.value;}
 };
 if(!callback) return;
 el('rewards').scrollIntoView({block:'start'});
 const {pending,result}=callback;
 if(!pending || pending.redirect!==redirect || result.get('state')!==pending.state) {
  status('Не удалось подтвердить запрос входа. Начни вход заново в этой же вкладке.');
  return;
 }
 el('client').value=pending.clientId;
 el('clientType').value=pending.verifier?'public':'confidential';
 if(result.has('error')) {status('Twitch не подтвердил вход. Проверь разрешение и адрес возврата.');return;}
 el('loginForm').hidden=true;
 status('Проверка канала…');
 async function finish() {
  try {
   const {clientId,verifier}=pending;
   const tokens=verifier ? await twToken({
    grant_type:'authorization_code',code:result.get('code'),client_id:clientId,
    code_verifier:verifier,redirect_uri:redirect
   }) : {access_token:result.get('access_token')};
   result.delete('access_token');result.delete('code');
   if(!tokens.access_token) throw Error('missing');
   const session={clientId,access:tokens.access_token,refresh:tokens.refresh_token};
   const profile=await twValidate(session);
   auth={...session,userId:profile.user_id};
   status('Канал @'+profile.login+' · Доступ к наградам подтверждён');
   el('bindings').hidden=false;
   el('pack').disabled=true;
   // После передачи в OBS вкладка больше не нужна. Не храним авторизацию сайта на диске.
   expireLogin=setTimeout(logout,Math.min(3300,profile.expires_in || 3300)*1000);
   await rewards();
  } catch {
   el('loginForm').hidden=false;
   status('Не удалось войти. Проверь тип приложения, адрес возврата и разрешение на чтение наград.');
  } finally {result.delete('access_token');result.delete('code');}
 }
 return finish();
}

// EventSub переносит подписку при session_reconnect. При обрыве нужна новая подписка.
function twEvents(auth,notify,ready,failed) {
 let active=null, next=null, heartbeat, welcome, stopped=false;
 function stop() {
  stopped=true;
  clearTimeout(heartbeat);clearTimeout(welcome);
  active?.close();next?.close();
 }
 function fail(error={}) {
  if(stopped) return;
  stop();
  failed(error);
 }
 function open(url,transfer=false) {
  let socket;
  try {socket=new WebSocket(url);}
  catch {queueMicrotask(()=>fail());return;}
  next=socket;
  welcome=setTimeout(()=>fail(),15000);
  let timeout=15000;
  function keepAlive() {
   clearTimeout(heartbeat);
   heartbeat=setTimeout(()=>fail(),timeout);
  }
  socket.onclose=()=>{
   if(stopped) return;
   if(socket===next || (socket===active && !next)) fail();
  };
  socket.onmessage=async({data})=>{
   if(stopped || (socket!==active && socket!==next)) return;
   let message;
   try {message=JSON.parse(data);} catch {return;}
   const {metadata,payload}=message || {};
   if(!metadata || !payload) return;
   const kind=metadata.message_type;
   if(kind==='session_welcome' && next===socket && payload.session?.id) {
    clearTimeout(welcome);
    const previous=active;
    active=socket;next=null;
    previous?.close();
    timeout=((Number(payload.session.keepalive_timeout_seconds)||10)+3)*1000;
    keepAlive();
    try {
     if(!transfer) {
      await twHelix(auth,'eventsub/subscriptions',{
       type:TW_EVENT,version:'1',condition:{broadcaster_user_id:auth.userId},
       transport:{method:'websocket',session_id:payload.session.id}
      });
     }
     if(!stopped && active===socket) ready();
    } catch(error) {if(socket===active) fail(error);}
    return;
   }
   if(socket!==active) return;
   if(kind==='notification' || kind==='session_keepalive') keepAlive();
   if(kind==='notification' && payload.subscription?.type===TW_EVENT) {
    notify(payload.event);
   } else if(kind==='revocation') {
    fail({status:403});
   } else if(kind==='session_reconnect' && !next) {
    const target=payload.session?.reconnect_url;
    try {
     const u=new URL(target);
     if(u.protocol!=='wss:' || !u.hostname.endsWith('.twitch.tv') || u.username || u.password) return fail();
    } catch {return fail();}
    clearTimeout(heartbeat);
    open(target,true);
   }
  };
 }
 open('wss://eventsub.wss.twitch.tv/ws');
 return stop;
}

function twRedeem(auth,event,seen,play) {
 if(!event?.id || event.broadcaster_user_id!==auth.userId || seen.has(event.id)) return;
 const id=event.reward?.id;
 if(!id) return;
 const effect=id===auth.burgers?'burgers':id===auth.seal?'seal':null;
 if(!effect) return;
 seen.add(event.id);
 if(seen.size>512) seen.delete(seen.values().next().value);
 play(effect);
}

function setupTwitch(play) {
 const el=twEl, seen=new Set();
 const status=text=>{el('twStatus').textContent=text;};
 const hint=text=>{el('twHint').textContent=text;};
 let auth, stopSocket, timer, failures=0, generation=0;
 function stop() {
  generation++;
  stopSocket?.(); stopSocket=null;
  clearTimeout(timer);
 }
 function disconnect(message) {
  stop();
  auth=null;seen.clear();
  el('twAccount').hidden=true;
  el('twStart').hidden=false;
  el('twSession').textContent='';
  hint('');
  try {localStorage.removeItem(TW_STORE);}
  catch {message+=' Не удалось очистить хранилище браузера.';}
  status(message);
 }
 function save() {
  try {localStorage.setItem(TW_STORE,JSON.stringify(auth));}
  catch {hint('Не удалось сохранить вход. После перезапуска потребуется повторное подключение.');}
 }
 function failure(error) {
  stop();
  if(error.status===401 || error.status===403 || error.status===400) {
   disconnect('Доступ Twitch недействителен. Войди в конструкторе и перенеси подключение заново.');
   return;
  }
  const seconds=Math.min(60,2**Math.min(6,++failures));
  status('Нет связи с Twitch. Повтор через '+seconds+' с.');
  timer=setTimeout(verify,seconds*1000);
 }
 async function verify() {
  const turn=generation;
  try {
   // У Public-клиента есть сменяемый refresh token. Для входа по implicit нужен повторный вход.
   let profile;
   try {profile=await twValidate(auth);}
   catch(error) {
    if(error.status!==401 || !auth?.refresh) throw error;
   }
   if(turn!==generation) return;
   if(!profile || (auth.refresh && profile.expires_in>0 && profile.expires_in<120)) {
    const tokens=await twToken({grant_type:'refresh_token',client_id:auth.clientId,refresh_token:auth.refresh});
    if(turn!==generation) return;
    if(!tokens.access_token) return failure({status:401});
    auth.access=tokens.access_token;
    auth.refresh=tokens.refresh_token || auth.refresh;
    save();
    profile=await twValidate(auth);
    if(turn!==generation) return;
   }
   el('twSession').textContent='Канал @'+profile.login;
   const ttl=profile.expires_in || 3600;
   const seconds=Math.max(1,Math.min(3300,auth.refresh && ttl>120?ttl-90:ttl));
   timer=setTimeout(verify,seconds*1000);
   if(stopSocket) return;
   status('Подписка на события Twitch…');
   stopSocket=twEvents(auth,
    event=>twRedeem(auth,event,seen,play),
    ()=>{
     failures=0;
     save();
     status('Twitch подключён. Можно закрыть панель.');
    },
    failure);
  } catch(error) {if(turn===generation) failure(error);}
 }
 function start(session) {
  stop();
  auth=session;
  failures=0;
  el('twStart').hidden=true;
  el('twAccount').hidden=false;
  hint('Активные эффекты — '+[auth.burgers && 'чизбургеры',auth.seal && 'тюлень'].filter(Boolean).join(', ')+'.');
  status('Проверка входа…');
  return verify();
 }
 el('twLogout').onclick=()=>disconnect('Twitch отключён на этом устройстве.');
 el('twLogin').onclick=async()=>{
  el('twLogin').disabled=true;
  const data=el('twData'), pin=el('twPin');
  try {
   const session=await twUnpack(data.value,pin.value);
   data.value=pin.value='';
   await start(session);
  } catch(error) {
   status(error.message==='expired'?'Код истёк. Скопируй подключение заново.':'Проверь данные из буфера обмена и 16 цифр кода.');
  } finally {el('twLogin').disabled=false;}
 };
 let stored;
 try {stored=JSON.parse(localStorage.getItem(TW_STORE));} catch {}
 if(stored?.access && stored.clientId && stored.userId) return start(stored);
 status('Ожидание подключения');
}
