'use strict';
const {test,beforeEach}=require('node:test');
const assert=require('node:assert/strict');
const crm=require('../server/amo.cjs');
const good={request_id:'fe0c6d70-91eb-4c2a-8521-bd1745395a87',form_type:'main',name:'Тест',company:'Компания',
 email:'test@example.com',phone:'+79990000001',page:'https://b2b.aerotone.ru/',consent:true,consent_version:'2026-11-30',
 quiz:{},attribution:{utm_source:'yandex',yclid:'12345678901234567890'},tracking:{state:'enabled',counter_id:'114786604',client_id:'12345678901234567890'}};
const env={AMO_ACCESS_TOKEN:'unit-test-token',SHEET_WEBAPP_URL:'https://script.google.com/macros/s/test/exec',SHEET_INGEST_KEY:'unit-secret',AMO_TEST_MODE:'false'};
beforeEach(()=>crm.resetCache());
function fake(options={}){
 const state={state:'reserved',lead_id:null,notes:0,creates:0,owner:'',test_mode:false,payloads:[]};
 const response=(body,status=200)=>({ok:status>=200&&status<300,status,json:async()=>body});
 async function send(url,opts={}){
  if(url.includes('/leads/pipelines'))return response({_embedded:{pipelines:options.duplicatePipeline?
   [{id:1,name:'Продажи'},{id:2,name:'Продажи'}]:[{id:1,name:'Продажи',_embedded:{statuses:[{id:2,name:'Заявка с сайта'}]}}]}});
  if(url.includes('/custom_fields'))return response({_embedded:{custom_fields:[
   {id:11,name:'ClientID Метрики',type:'text'},{id:12,name:'Компания',type:'text'},
   {id:13,name:'География командировок',type:'select',enums:[{id:31,value:'По России'}]}]}});
  if(url.includes('script.google.com')){
   const b=JSON.parse(opts.body);
   assert.equal(b.key,env.SHEET_INGEST_KEY);
   if(options.oldJournal)return response({ok:true,request_id:b.request_id});
   if(b.op==='crm_reserve'){
    if(state.state==='reserved' || state.state==='lead_created')state.owner=b.owner;
    if(!state.started){state.started=true;state.test_mode=b.test_mode;}
   }else{
    if(options.failReceipt&&b.state==='lead_created')throw Error('lost journal write');
    state.state=b.state;
    if(b.lead_id)state.lead_id=b.lead_id;
   }
   return response({ok:true,protocol:2,request_id:b.request_id,state:state.state,owner:state.owner,lead_id:state.lead_id,test_mode:state.test_mode});
  }
  assert.ok(url.startsWith('https://aeroton.amocrm.ru/'));
  assert.equal(opts.headers.Authorization,'Bearer '+env.AMO_ACCESS_TOKEN);
  if(url.endsWith('/leads/complex')){
   state.creates++;state.payloads.push(JSON.parse(opts.body));
   if(options.timeoutCreate)throw Error('connection lost');
   if(options.createStatus)return response({},options.createStatus);
   return response([{id:123,request_id:options.mismatchReceipt?['wrong']:[JSON.parse(opts.body)[0].request_id],merged:false}]);
  }
  if(url.endsWith('/notes')){
   state.notes++;
   state.note=JSON.parse(opts.body);
   if(options.timeoutNote)throw Error('connection lost');
   return response({_embedded:{notes:[{id:555}]}});
  }
  throw Error('Unexpected URL: '+url);
 }
 return {state,send};
}
test('main contact fields, existing company and ClientID string; safe default test marker',async()=>{
 const {state,send}=fake();
 assert.equal(await crm.deliver(crm.prepare(good),env,send),true);
 const lead=state.payloads[0][0];
 assert.equal(lead.pipeline_id,1);assert.equal(lead.status_id,2);
 assert.ok(lead.name.includes(good.request_id));assert.equal(lead.request_id,good.request_id);
 assert.equal(lead._embedded.contacts[0].name,'Тест');
 assert.deepEqual(lead._embedded.contacts[0].custom_fields_values.map(v=>v.field_code),['PHONE','EMAIL']);
 assert.equal(lead.custom_fields_values.find(f=>f.field_id===11).values[0].value,good.tracking.client_id);
 assert.ok(lead._embedded.tags.some(t=>t.name==='integration-test')); // example.com always test
 assert.ok(state.note[0].params.text.includes('ID заявки: '+good.request_id));
});
test('all six answers survive in human-readable note, existing select gets enum ID',async()=>{
 const {state,send}=fake();const quiz={'1':'2','2':'ru','3':'short','4':'office','5':'edo','6':'auto'};
 assert.equal(await crm.deliver(crm.prepare({...good,name:'',company:'',form_type:'quiz',quiz}),env,send),true);
 assert.equal(state.payloads[0][0].custom_fields_values.find(f=>f.field_id===13).values[0].enum_id,31);
 for(const item of ['1–3','По России','1–2 дня','Через офис-менеджера','Всё приходит по ЭДО','Есть, и они работают автоматически'])assert.ok(state.note[0].params.text.includes(item));
});
test('same ID after delivery creates neither another deal nor another note',async()=>{
 const {state,send}=fake();const data=crm.prepare(good);
 await crm.deliver(data,env,send);await crm.deliver(data,env,send);
 assert.equal(state.creates,1);assert.equal(state.notes,1);
});
test('uncertain create and lost journal confirmation never automatically create twice',async()=>{
 for(const options of [{timeoutCreate:true},{failReceipt:true}]){
  crm.resetCache();const {state,send}=fake(options);const data=crm.prepare(good);
  try{await crm.deliver(data,env,send);}catch(_){}
  assert.equal(await crm.deliver(data,env,send),false);assert.equal(state.creates,1);assert.equal(state.notes,0);
 }
});
test('uncertain note never duplicates deal or repeats note blindly',async()=>{
 const {state,send}=fake({timeoutNote:true});const data=crm.prepare(good);
 assert.equal(await crm.deliver(data,env,send),false);
 assert.equal(await crm.deliver(data,env,send),false);
 assert.equal(state.creates,1);assert.equal(state.notes,1);assert.equal(state.lead_id,123);
});
test('legacy journal, missing token and ambiguous pipeline fail closed before create',async()=>{
 for(const options of [{oldJournal:true},{duplicatePipeline:true}]){
  crm.resetCache();const {state,send}=fake(options);
  await assert.rejects(()=>crm.deliver(crm.prepare(good),env,send));assert.equal(state.creates,0);
 }
 const {send}=fake();await assert.rejects(()=>crm.deliver(crm.prepare(good),{...env,AMO_ACCESS_TOKEN:''},send));
});
test('analytics refusal removes IDs without changing the request fingerprint',()=>{
 const a=crm.prepare(good);const b=crm.prepare({...good,tracking:{state:'disabled'}});
 assert.equal(b.tracking.client_id,'');assert.equal(b.attribution.yclid,undefined);assert.equal(a.fingerprint,b.fingerprint);
});
test('unknown or incomplete quiz is rejected; ID fields never coerced to floating point',()=>{
 assert.throws(()=>crm.prepare({...good,form_type:'quiz',quiz:{'1':'2'}}));
 assert.throws(()=>crm.prepare({...good,quiz:{'2':'injected'}}));
 assert.equal(crm.customField({id:1,type:'numeric'},'12345678901234567890'),null);
 assert.equal(crm.customField({id:1,type:'select',enums:[{id:2,value:'Другое'}]},'По России'),null);
});
test('failed/5xx creates are not silently retried',async()=>{
 for(const code of [400,401,500]){
  crm.resetCache();const {state,send}=fake({createStatus:code});const data=crm.prepare(good);
  assert.equal(await crm.deliver(data,env,send),false);assert.equal(await crm.deliver(data,env,send),false);assert.equal(state.creates,1);
 }
});

test('metadata outage preserves backup reservation; delivered replay needs no live CRM',async()=>{
 const {state,send}=fake();const data=crm.prepare(good);let metadataCalls=0;
 const unavailable=async(url,opts)=>{
  if(url.includes('amocrm.ru')){metadataCalls++;return {ok:false,status:401,json:async()=>({})};}
  return send(url,opts);
 };
 await assert.rejects(()=>crm.deliver(data,env,unavailable));
 assert.equal(state.started,true);assert.equal(state.creates,0);
 state.state='delivered';assert.equal(await crm.deliver(data,{...env,AMO_ACCESS_TOKEN:''},unavailable),true);
 assert.equal(metadataCalls,1);
});

test('mismatched CRM receipt ID cannot confirm creation or start a note',async()=>{
 const {state,send}=fake({mismatchReceipt:true});
 assert.equal(await crm.deliver(crm.prepare(good),env,send),false);
 assert.equal(state.notes,0);assert.equal(state.state,'creating');
});

test('three-question quiz keeps legacy field meanings and omits removed answers',async()=>{
 const {state,send}=fake();
 const quiz={'1':'7','2':'ru','4':'office'};
 const data=crm.prepare({...good,name:'',company:'',form_type:'quiz',quiz});
 assert.deepEqual(data.quiz,quiz);
 assert.equal(await crm.deliver(data,env,send),true);
 const note=state.note[0].params.text;
 for(const text of ['4–10','По России','Через офис-менеджера'])assert.ok(note.includes(text));
 for(const label of ['Длительность командировок','Получение документов','Правила и лимиты'])assert.ok(!note.includes(label));
});
test('short quiz validates exact required keys and all allowed combinations',()=>{
 for(const volume of ['2','7','20','40'])for(const geography of ['ru','cis','world','mix'])for(const process of ['self','office','agency','platform']){
  const quiz={'1':volume,'2':geography,'4':process};
  assert.deepEqual(crm.prepare({...good,form_type:'quiz',quiz}).quiz,quiz);
 }
 for(const quiz of [{},{'1':'2','2':'ru'},{'1':'2','2':'ru','3':'short'},{'1':'2','2':'ru','4':'office','5':'edo'},{'1':'2','2':'ru','4':'unknown'}]){
  assert.throws(()=>crm.prepare({...good,form_type:'quiz',quiz}),/incomplete_quiz|invalid_quiz/);
 }
});
