'use strict';
// Generated deployment bundle. No credentials. Source: server/* and api/lead.js.
const crm=(()=>{
 const module={exports:{}};
 'use strict';
const crypto = require('node:crypto');
const settings = {"subdomain":"aeroton","pipeline":"Продажи","stage":"Заявка с сайта","fields":{"company":["Компания","Название компании"],"preferred_contact":["Удобный способ связи","Предпочтительный способ связи"],"quiz_1":["Командировок в месяц","Количество командировок в месяц"],"quiz_2":["География командировок"],"quiz_3":["Длительность командировок"],"quiz_4":["Как оформляют командировки"],"quiz_5":["Получение документов"],"quiz_6":["Правила и лимиты"],"client_id":["B2B: ClientID Метрики","ClientID Метрики","ClientID","ym_client_id","_ym_uid"],"counter_id":["B2B: номер счётчика","Счётчик Метрики","ym_counter_id","_ym_counter"],"utm_source":["B2B: utm_source","utm_source","UTM Source"],"utm_medium":["B2B: utm_medium","utm_medium","UTM Medium"],"utm_campaign":["B2B: utm_campaign","utm_campaign","UTM Campaign"],"utm_content":["B2B: utm_content","utm_content","UTM Content"],"utm_term":["B2B: utm_term","utm_term","UTM Term"],"yclid":["B2B: yclid","yclid"],"form_type":["B2B: форма","Форма сайта","Тип формы"],"request_id":["B2B: ID заявки","ID заявки сайта"],"context":["B2B: контекст заявки"]}};
const QUIZ = {
 '1': ['Командировок в месяц', {'2':'1–3','7':'4–10','20':'11–30','40':'Больше 30'}],
 '2': ['География командировок', {ru:'По России',cis:'СНГ и ближнее зарубежье',world:'Дальнее зарубежье',mix:'По-разному'}],
 '3': ['Длительность командировок', {short:'1–2 дня',mid:'3–5 дней',long:'Неделя и больше'}],
 '4': ['Как оформляют командировки', {self:'Сотрудники сами, потом авансовые отчёты',office:'Через офис-менеджера',agency:'Через агентство',platform:'Через другую платформу'}],
 '5': ['Получение документов', {manual:'Собираем вручную: чеки, письма, курьеры',part:'Часть приходит сама, остальное вручную',edo:'Всё приходит по ЭДО'}],
 '6': ['Правила и лимиты', {none:'Нет, каждый решает сам',manual:'Есть, но проверяем вручную',auto:'Есть, и они работают автоматически'}],
};
const preference = {phone:'Телефон',email:'Email',messenger:'Мессенджер'};
const label = s => String(s || '').trim().toLowerCase().replace(/ё/g, 'е');
const sha = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
let cached = null;
function prepare(data) {
 const quiz = data.quiz || {};
 if (!quiz || typeof quiz !== 'object' || Array.isArray(quiz)) throw Error('invalid_quiz');
 for (const key of Object.keys(quiz)) if (!QUIZ[key] || !Object.hasOwn(QUIZ[key][1],quiz[key])) throw Error('invalid_quiz');
 const shortQuiz = Object.keys(quiz).length === 3 && ['1', '2', '4'].every(key => Object.hasOwn(quiz, key));
 const legacyQuiz = Object.keys(quiz).length === 6;
 if(data.form_type==='quiz' && !shortQuiz && !legacyQuiz)throw Error('incomplete_quiz');
 const result = { ...data, quiz:{...quiz}, attribution:{} };
 for (const [key,value] of Object.entries(data.attribution || {})) {
  if (!['utm_source','utm_medium','utm_campaign','utm_content','utm_term','utm_id','yclid','campaign_id','ad_id','phrase_id','device_type','region_id'].includes(key)) continue;
  if (typeof value !== 'string' || value.length > 200 || /[\x00-\x1f@]/.test(value)) continue;
  if (['yclid','campaign_id','ad_id','phrase_id','region_id'].includes(key) && !/^\d{1,200}$/.test(value)) continue;
  result.attribution[key]=value;
 }
 const t=data.tracking || {};
 const enabled=t.state==='enabled' && t.counter_id==='114786604';
 result.tracking={state:enabled?'enabled':t.state==='disabled'?'disabled':'unavailable',
  client_id:enabled && typeof t.client_id==='string' && /^\d{1,30}$/.test(t.client_id)?t.client_id:'',
  counter_id:enabled?'114786604':''};
 if (!enabled) delete result.attribution.yclid;
 result.name=typeof data.name==='string'?data.name.trim().slice(0,100):'';
 result.company=typeof data.company==='string'?data.company.trim().slice(0,160):'';
 result.preferred_contact=Object.hasOwn(preference,data.preferred_contact)?data.preferred_contact:'';
 // The receipt ID belongs to contact/form data. An analytics opt-out on retry is allowed.
 result.fingerprint=sha([result.form_type,result.name,result.company,result.email,result.phone,result.preferred_contact,
  result.consent_version,Object.entries(quiz).sort(),Object.entries(result.attribution).filter(([k])=>k!=='yclid').sort()]);
 return result;
}
async function amo(path, options, env, send) {
 const token=env.AMO_ACCESS_TOKEN;
 if (!token || /[\r\n]/.test(token)) throw Error('not_configured');
 return send('https://'+settings.subdomain+'.amocrm.ru'+path,{
  ...options,headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},
  signal:AbortSignal.timeout(9000),redirect:'error'});
}
async function read(path,env,send) {
 const r=await amo(path,{method:'GET'},env,send);
 if (!r.ok) throw Error('crm_metadata_unavailable');
 return r.json();
}
async function schema(env,send) {
 const key=sha([env.AMO_ACCESS_TOKEN,env.AMO_RESPONSIBLE_EMAIL||'',env.AMO_RESPONSIBLE_NAME||'',env.AMO_FIELD_MAP||'']);
 if(cached && cached.key===key && cached.until>Date.now()) return cached.value;
 const pipelines=(await read('/api/v4/leads/pipelines',env,send))._embedded?.pipelines || [];
 const candidates=pipelines.filter(p=>p.name===settings.pipeline);
 if(candidates.length!==1) throw Error('pipeline_not_unique');
 const pipeline=candidates[0];
 const statuses=(pipeline._embedded?.statuses||[]).filter(s=>s.name===settings.stage);
 if(statuses.length!==1) throw Error('stage_not_unique');
 const fields=[];
 for(let page=1;page<=20;page++){
  const r=await read('/api/v4/leads/custom_fields?limit=250&page='+page,env,send);
  const batch=r._embedded?.custom_fields||[];fields.push(...batch);
  if(!r._links?.next) break;
  if(page===20) throw Error('too_many_fields');
 }
 let responsible;
 if(env.AMO_RESPONSIBLE_EMAIL||env.AMO_RESPONSIBLE_NAME){
  const users=[];
  for(let page=1;page<=20;page++){
   const r=await read('/api/v4/users?limit=250&page='+page,env,send);
   users.push(...(r._embedded?.users||[]));
   if(!r._links?.next) break;
   if(page===20) throw Error('too_many_users');
  }
  const found=users.filter(u=>(env.AMO_RESPONSIBLE_EMAIL?label(u.email)===label(env.AMO_RESPONSIBLE_EMAIL):label(u.name)===label(env.AMO_RESPONSIBLE_NAME)) && u.rights?.is_active!==false);
  if(found.length!==1) throw Error('responsible_not_unique');
  responsible=found[0].id;
 }
 let overrides={};
 if(env.AMO_FIELD_MAP){overrides=JSON.parse(env.AMO_FIELD_MAP);if(!overrides||typeof overrides!=='object'||Array.isArray(overrides))throw Error('invalid_mapping');}
 const mapped={};
 for(const [key,aliases] of Object.entries(settings.fields)){
  let matches;
  if(Object.hasOwn(overrides,key)){
   const id=overrides[key];
   if(id===null)continue;
   if(!Number.isSafeInteger(id)||id<=0)throw Error('invalid_field_id');
   matches=fields.filter(f=>f.id===id);
   if(matches.length!==1)throw Error('field_not_found');
  } else matches=fields.filter(f=>aliases.some(a=>label(a)===label(f.name)||label(a)===label(f.code)));
  const b2b=matches.filter(f=>label(f.name).startsWith('b2b:'));
  if(b2b.length===1)matches=b2b;
  if(matches.length===1) mapped[key]=matches[0]; // Ambiguous/missing fields stay in the full note.
 }
 const ids=Object.values(mapped).map(f=>f.id);
 if(new Set(ids).size!==ids.length)throw Error('duplicate_mapping');
 const value={pipeline_id:pipeline.id,status_id:statuses[0].id,fields:mapped,responsible};
 cached={key,until:Date.now()+300000,value};return value;
}
function customField(field,raw){
 if(!field || raw===undefined || raw===null || raw==='')return null;
 const value=String(raw);
 if(['text','textarea','url','tracking_data'].includes(field.type))return {field_id:field.id,values:[{value}]};
 if(['select','radiobutton','multiselect'].includes(field.type)){
  const choices=(field.enums||[]).filter(e=>label(e.value)===label(value));
  if(choices.length===1)return {field_id:field.id,values:[{enum_id:choices[0].id}]};
 }
 // Never turn ID strings into lossy numbers or ranges into invented numeric values.
 return null;
}
function values(data){
 const v={company:data.company,preferred_contact:preference[data.preferred_contact]||'',form_type:data.form_type==='quiz'?'Квиз':'Основная форма',
  request_id:data.request_id,...data.attribution,client_id:data.tracking.client_id,counter_id:data.tracking.counter_id};
 for(const [n,answer] of Object.entries(data.quiz))v['quiz_'+n]=QUIZ[n][1][answer];
 v.context=[data.company?'Компания: '+data.company:'',v.preferred_contact?'Удобный способ связи: '+v.preferred_contact:'',...Object.keys(data.quiz).sort().map(n=>QUIZ[n][0]+': '+QUIZ[n][1][data.quiz[n]])].filter(Boolean).join('\n');
 return v;
}
function bodies(data,meta,testMode){
 const v=values(data),fields=[];
 for(const [key,value]of Object.entries(v)){const f=customField(meta.fields[key],value);if(f)fields.push(f);}
 const contact={name:data.name||'Контакт с сайта',custom_fields_values:[
  {field_code:'PHONE',values:[{value:data.phone,enum_code:'WORK'}]},
  {field_code:'EMAIL',values:[{value:data.email,enum_code:'WORK'}]}]};
 const tags=[{name:'aerotone-b2b'},{name:'form-'+data.form_type},...(testMode?[{name:'integration-test'}]:[])];
 const lead=[{name:'Заявка с сайта '+data.request_id+' — '+(data.company||data.name||'Квиз'),request_id:data.request_id,
  pipeline_id:meta.pipeline_id,status_id:meta.status_id,custom_fields_values:fields,
  ...(meta.responsible?{responsible_user_id:meta.responsible}:{}),_embedded:{contacts:[contact],tags}}];
 const note=[{note_type:'common',params:{text:[
  'Заявка с b2b.aerotone.ru',testMode?'ТЕСТ — не учитывать в продажах и офлайн-конверсиях':'',
  'ID заявки: '+data.request_id,'Форма: '+v.form_type,
  data.name?'Имя: '+data.name:'',data.company?'Компания: '+data.company:'',
  'Телефон: '+data.phone,'Email: '+data.email,
  v.preferred_contact?'Удобный способ связи: '+v.preferred_contact:'',
  ...Object.keys(data.quiz).sort().map(n=>QUIZ[n][0]+': '+QUIZ[n][1][data.quiz[n]]),
  ...Object.entries(data.attribution).map(([k,v])=>k+': '+v),
  data.tracking.client_id?'ClientID Метрики: '+data.tracking.client_id:'',
  data.tracking.counter_id?'Счётчик Метрики: '+data.tracking.counter_id:'',
  'Страница: '+data.page,'Согласие на обработку: да; версия '+data.consent_version,
 ].filter(Boolean).join('\n')}}];
 return {lead,note};
}
async function ledger(data,op,extra,env,send){
 const r=await send(env.SHEET_WEBAPP_URL,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},
  body:JSON.stringify({...data,key:env.SHEET_INGEST_KEY,op,...extra}),redirect:'follow',signal:AbortSignal.timeout(9000)});
 if(!r.ok)throw Error('journal_unavailable');
 const result=await r.json();
 if(result.ok!==true||result.protocol!==2||result.request_id!==data.request_id)throw Error('journal_not_confirmed');
 return result;
}
async function deliver(data,env=process.env,send=fetch){
 const owner=crypto.randomUUID();
 const testMode=env.AMO_TEST_MODE!=='false'||data.email.toLowerCase().endsWith('@example.com');
 let receipt=await ledger(data,'crm_reserve',{owner,test_mode:testMode},env,send);
 if(receipt.state==='delivered')return true;
 if(receipt.owner!==owner||!['reserved','lead_created'].includes(receipt.state))return false;
 const originalTest=receipt.test_mode===true;
 // Preserve the lead in the existing backup before depending on CRM availability.
 const meta=await schema(env,send);
 const body=bodies(data,meta,originalTest);
 async function mark(state,extra={}){
  receipt=await ledger(data,'crm_mark',{owner,state,...extra},env,send);
  if(receipt.owner!==owner||receipt.state!==state)throw Error('journal_transition_rejected');
 }
 let leadId=receipt.lead_id;
 if(!leadId){
  await mark('creating'); // Durable before any create POST; timeout must never trigger a second deal.
  let r;try{r=await amo('/api/v4/leads/complex',{method:'POST',body:JSON.stringify(body.lead)},env,send);}catch{return false;}
  if(!r.ok){if(r.status===429)await mark('reserved',{retry_after:60000});else if(r.status<500)await mark('failed');return false;}
  let created;try{created=await r.json();}catch{return false;}
  const item=created?.[0]||created?._embedded?.leads?.[0];
  const receiptIds=Array.isArray(item?.request_id)?item.request_id:[item?.request_id];
  if(receiptIds.length!==1||receiptIds[0]!==data.request_id)return false;
  leadId=item?.id;
  if(!Number.isSafeInteger(leadId)||leadId<=0)return false;
  await mark('lead_created',{lead_id:leadId});
 }
 await mark('note_sending');
 let r;try{r=await amo('/api/v4/leads/'+leadId+'/notes',{method:'POST',body:JSON.stringify(body.note)},env,send);}catch{return false;}
 if(!r.ok){if(r.status===429)await mark('lead_created',{lead_id:leadId,retry_after:60000});else if(r.status<500)await mark('failed',{lead_id:leadId});return false;}
 let result;try{result=await r.json();}catch{return false;}
 const noteId=result?._embedded?.notes?.[0]?.id;
 if(!Number.isSafeInteger(noteId)||noteId<=0)return false;
 await mark('delivered',{lead_id:leadId,note_id:noteId});return true;
}
module.exports={prepare,deliver,bodies,customField,QUIZ,configuration:async(env=process.env,send=fetch)=>{const m=await schema(env,send);return {account:settings.subdomain,pipeline_id:m.pipeline_id,status_id:m.status_id,mapped_fields:Object.fromEntries(Object.entries(m.fields).map(([key,f])=>[key,{id:f.id,name:f.name,type:f.type}])),responsible_id:m.responsible||null};},resetCache(){cached=null;}};

 return module.exports;
})();
const receive=(()=>{
 const module={exports:{}};
 'use strict';

const ALLOWED_ORIGIN = 'https://b2b.aerotone.ru';
const SERVICE_PATHS = ['/', '/index.html', '/авиабилеты/', '/отели/', '/визы/',
  '/авиабилеты/index.html', '/отели/index.html', '/визы/index.html'];
function allowedPage(value) {
  if (typeof value !== 'string') return false;
  try {
    const url = new URL(value);
    return url.origin === ALLOWED_ORIGIN && !url.username && !url.password &&
      !url.search && !url.hash && SERVICE_PATHS.includes(decodeURIComponent(url.pathname));
  } catch (_) { return false; }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]+\.[A-Za-z]{2,63}$/;

module.exports = async function lead(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Vary', 'Origin');
  const origin = req.headers.origin;
  if (origin !== ALLOWED_ORIGIN) return res.status(403).json({ status: 'rejected' });
  res.setHeader('Access-Control-Allow-Origin', ALLOWED_ORIGIN);
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ status: 'rejected' });
  if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) {
    return res.status(415).json({ status: 'rejected' });
  }

  const data = req.body;
  if (!data || typeof data !== 'object' || Array.isArray(data) ||
      Buffer.byteLength(JSON.stringify(data), 'utf8') > 12000 ||
      !UUID_RE.test(data.request_id || '') ||
      !['main', 'quiz'].includes(data.form_type) ||
      data.consent !== true || data.website ||
      !EMAIL_RE.test(data.email || '') ||
      typeof data.phone !== 'string' || !/^\+[1-9]\d{7,14}$/.test(data.phone) ||
      !allowedPage(data.page) ||
      typeof data.consent_version !== 'string') {
    return res.status(400).json({ status: 'rejected' });
  }

  const upstream = process.env.SHEET_WEBAPP_URL;
  const key = process.env.SHEET_INGEST_KEY;
  if (!upstream || !/^https:\/\/script\.google\.com\/macros\/s\/[^/]+\/exec$/.test(upstream) || !key) {
    return res.status(503).json({ status: 'pending' });
  }

  try {
    if (process.env.AMO_ENABLED === 'true') {
      // CRM module is bundled above.
      const accepted = await crm.deliver(crm.prepare(data));
      return accepted
        ? res.status(200).json({ status: 'created', request_id: data.request_id })
        : res.status(503).json({ status: 'pending' });
    }
    const response = await fetch(upstream, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ ...data, key,
        crm_status: data.email.toLowerCase().endsWith('@example.com') ? 'Тест' : 'Только таблица' }),
      redirect: 'follow',
      signal: AbortSignal.timeout(12000),
    });
    if (!response.ok) throw new Error('Upstream HTTP failure');
    const result = await response.json();
    if (result.ok !== true || result.request_id !== data.request_id) {
      throw new Error('Upstream did not confirm the request');
    }
    return res.status(200).json({ status: 'created', request_id: data.request_id });
  } catch (_) {
    // A retry with the same request_id is safe: the sheet sink deduplicates it.
    return res.status(503).json({ status: 'pending' });
  }
};

 return module.exports;
})();
exports.handler=async function(event){
 const method=String(event.httpMethod||'GET').toUpperCase();
 const headers=Object.fromEntries(Object.entries(event.headers||{}).map(([k,v])=>[k.toLowerCase(),v]));
 const response={statusCode:200,headers:{},body:''};
 const res={setHeader(k,v){response.headers[k]=v;},status(code){response.statusCode=code;return this;},
 json(value){response.headers['Content-Type']='application/json';response.body=JSON.stringify(value);return this;},end(){return this;}};
 if(method==='GET' && event.queryStringParameters?.health==='1'){
  response.headers['Cache-Control']='no-store';
  res.json({status:'ready',crm_enabled:process.env.AMO_ENABLED==='true',token_configured:Boolean(process.env.AMO_ACCESS_TOKEN)});
  return response;
 }
 let body;
 if(method==='POST'){
  try{
   if(typeof event.body!=='string'||event.body.length>18000)throw Error('invalid_body');
   const raw=event.isBase64Encoded?Buffer.from(event.body,'base64').toString('utf8'):event.body;
   if(Buffer.byteLength(raw)>12000)throw Error('oversized');
   body=JSON.parse(raw);
  }catch(_){res.status(400).json({status:'rejected'});return response;}
 }
 await receive({method,headers,body},res);
 return response;
};
