const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
const attribution = fs.readFileSync(path.join(root, 'attribution.js'), 'utf8');
const formCode = fs.readFileSync(path.join(root, 'lead-form.js'), 'utf8');
let checks = 0;
async function test(name, fn) { await fn(); checks++; console.log('PASS', name); }

function contextSetup(options = {}) {
  const storage = new Map(options.saved ? [['aerotone-attribution-v1', JSON.stringify(options.saved)]] : []);
  const events = {}, sdkCalls = [];
  let state = options.state || { state: 'enabled', counterId: '12345678' };
  const window = {
    aerotoneAnalyticsState: () => state,
    addEventListener: (n, fn) => { events[n] = fn; },
    ym: (id, method, cb) => { sdkCalls.push([id, method]); if (!options.blocked) cb(options.cid || '12345678901234567890'); },
  };
  vm.runInNewContext(attribution, {
    window, document: { referrer: options.referrer || 'https://source.test/private?email=private%40test.ru' },
    location: { origin: 'https://b2b.aerotone.ru', pathname: '/', search: options.query || '?utm_source=yandex&yclid=900719925474099312345' },
    sessionStorage: { getItem:k=>storage.get(k), setItem:(k,v)=>storage.set(k,v), removeItem:k=>storage.delete(k) },
    URL, URLSearchParams, Date, Object, Set, Promise, setTimeout, clearTimeout,
  });
  return { window, storage, events, sdkCalls, setState:x=>{state=x;} };
}

function formSetup(options = {}) {
  const handlers = {}, calls = [], goals = [];
  let counter = 0, contexts = 0;
  const input = value => ({ value, validity: {valid:true}, setCustomValidity(s) {this.validity.valid=!s;}, addEventListener() {} });
  const phone=input('+74951234567'), email=input('test@example.com'), fieldset={disabled:true}, status={textContent:''};
  const form = {
    dataset:{leadForm:'main'},
    querySelector:s=>s==='fieldset'?fieldset:s==='.form-status'?status:s==='[name="phone"]'?phone:email,
    addEventListener:(n,fn)=>{handlers[n]=fn;},
    reportValidity:()=>phone.validity.valid && email.validity.valid && options.consent!==false,
    reset() {},
  };
  const window={AEROTONE_LEADS:{endpoint:options.connected===false?'':'https://receiver.test/api/leads',consentVersion:'v1'},
    aerotoneLeadConfirmed:x=>goals.push(x)};
  if (!options.noHelper) window.aerotoneGetLeadContext=async()=>{
    contexts++;
    if(options.getContext) return options.getContext();
    return {attribution:{utm_source:'yandex'},tracking:{state:'enabled',client_id:'cid-'+contexts,counter_id:'12345678'}};
  };
  class FakeFormData {
    *[Symbol.iterator]() {
      yield ['name', 'Test']; yield ['company', 'Example']; yield ['phone',phone.value]; yield ['email',email.value];
      yield ['consent','on']; yield ['website','']; yield ['preferred_contact', options.preferred || ''];
    }
  }
  const fetch=async(url,opts)=>{
    const body=JSON.parse(opts.body); calls.push(body);
    if(options.fetch) return options.fetch(body,calls.length);
    return {ok:true,json:async()=>({status:'created',request_id:body.request_id})};
  };
  vm.runInNewContext(formCode,{
    window,document:{querySelectorAll:()=>[form]},location:{origin:'https://b2b.aerotone.ru',pathname:'/',search:'?utm_source=yandex'},
    crypto:{randomUUID:()=>('00000000-0000-4000-8000-'+String(++counter).padStart(12,'0'))},FormData:FakeFormData,URLSearchParams,AbortController,setTimeout,clearTimeout,fetch,
  });
  return {submit:()=>handlers.submit({preventDefault(){}}),calls,goals,fieldset,status,contexts:()=>contexts,phone,email,window};
}

(async()=>{
  await test('ClientID and yclid remain exact strings; SDK getClientID is used',async()=>{
    const x=contextSetup();const c=await x.window.aerotoneGetLeadContext();
    assert.equal(c.tracking.client_id,'12345678901234567890');assert.equal(c.attribution.yclid,'900719925474099312345');
    assert.equal(x.sdkCalls[0][1],'getClientID');
    assert.equal(c.tracking.first_touch.referrer,'https://source.test');
    assert.equal(c.tracking.first_touch.page,'https://b2b.aerotone.ru/');
  });
  await test('disabled analytics does not call SDK or expose stored first touch',async()=>{
    const x=contextSetup({state:{state:'disabled',counterId:'12345678'}});const c=await x.window.aerotoneGetLeadContext();
    assert.equal(c.tracking.state,'disabled');assert.equal(c.tracking.client_id,'');assert.equal(x.sdkCalls.length,0);
    assert.equal(c.tracking.first_touch,undefined);assert.equal(x.storage.size,0);
  });
  await test('blocked SDK resolves within bounded time without fabricating an ID',async()=>{
    const x=contextSetup({blocked:true});const start=Date.now();const c=await x.window.aerotoneGetLeadContext();
    assert.equal(c.tracking.client_id,'');assert.ok(Date.now()-start<1500);
  });
  await test('revocation while waiting removes ClientID and stored touches',async()=>{
    const x=contextSetup({blocked:true});const waiting=x.window.aerotoneGetLeadContext();
    x.setState({state:'disabled',counterId:'12345678'});x.events['aerotone:analytics-disabled']();
    const c=await waiting;assert.equal(c.tracking.client_id,'');assert.equal(c.tracking.state,'disabled');assert.equal(x.storage.size,0);
  });
  await test('direct return retains tab first touch and last campaign without inventing a new source',async()=>{
    const at=Math.floor(Date.now()/1000)-100;
    const old={at,page:'https://b2b.aerotone.ru/',referrer:'https://yandex.ru',params:{utm_source:'yandex',yclid:'12345678901234567890'}};
    const x=contextSetup({query:'',referrer:'https://b2b.aerotone.ru/',saved:{first_touch:old,last_touch:old}});
    const c=await x.window.aerotoneGetLeadContext();assert.equal(c.tracking.first_touch.at,at);assert.equal(c.tracking.last_touch.params.utm_source,'yandex');
  });
  await test('campaign parameters exclude contacts and malformed click IDs',async()=>{
    const x=contextSetup({query:'?email=private%40test.ru&utm_term=private%40test.ru&utm_source=yandex&yclid=123x&campaign_id=987&ad_id=999'});
    const c=await x.window.aerotoneGetLeadContext();assert.deepEqual(Object.keys(c.attribution).sort(),['ad_id','campaign_id','utm_source']);
  });
  await test('one confirmed request emits one success callback',async()=>{
    const x=formSetup();await x.submit();assert.equal(x.calls.length,1);assert.equal(x.goals.length,1);
    assert.equal(x.goals[0].goal,'lead_submit_success');assert.equal(x.goals[0].formType,'main');
  });
  await test('ambiguous retry reuses exact payload and ID even if ClientID later changes',async()=>{
    const x=formSetup({fetch:async(body,n)=>{if(n===1)throw new Error('timeout');return{ok:true,json:async()=>({status:'created',request_id:body.request_id})};}});
    await x.submit();await x.submit();assert.deepEqual(x.calls[0],x.calls[1]);assert.equal(x.contexts(),1);assert.equal(x.goals.length,1);
  });
  await test('double click during attribution lookup produces one POST',async()=>{
    let release;const wait=new Promise(resolve=>{release=resolve;});
    const x=formSetup({getContext:()=>wait});const first=x.submit();await x.submit();release({});await first;
    assert.equal(x.calls.length,1);assert.equal(x.contexts(),1);assert.equal(x.fieldset.disabled,false);
  });
  await test('fresh refusal overrides frozen retry without a new request ID',async()=>{
    const x=formSetup({fetch:async(body,n)=>{if(n===1)throw new Error('timeout');return{ok:true,json:async()=>({status:'created',request_id:body.request_id})};}});
    await x.submit();x.window.aerotoneAnalyticsState=()=>({state:'disabled',counterId:'12345678'});await x.submit();
    assert.equal(x.calls[0].request_id,x.calls[1].request_id);assert.equal(x.calls[1].tracking.state,'disabled');
    assert.equal(x.calls[1].tracking.client_id,'');assert.equal(x.calls[1].tracking.first_touch,undefined);
  });
  await test('pending, rejected and mismatched receipts never emit a success goal',async()=>{
    for(const result of [{status:'pending'},{status:'created',request_id:'wrong'},{status:'invalid'}]){
      const x=formSetup({fetch:async()=>({ok:true,json:async()=>result})});await x.submit();assert.equal(x.goals.length,0);
    }
  });
  await test('missing attribution helper never blocks the form or basic campaign labels',async()=>{
    const x=formSetup({noHelper:true});await x.submit();assert.equal(x.calls.length,1);assert.equal(x.calls[0].attribution.utm_source,'yandex');
  });
  await test('missing phone/email/consent or disconnected endpoint cannot create a lead',async()=>{
    const disabled=formSetup({connected:false});await disabled.submit();assert.equal(disabled.calls.length,0);
    const denied=formSetup({consent:false});await denied.submit();assert.equal(denied.calls.length,0);
    for(const name of ['phone','email']){
      const x=formSetup();x[name].value='bad';await x.submit();assert.equal(x.calls.length,0);
    }
  });
  await test('optional contact preference reaches the receiver payload',async()=>{
    const x=formSetup({preferred:'messenger'});await x.submit();assert.equal(x.calls[0].preferred_contact,'messenger');
  });
  console.log(`${checks} attribution/form checks passed; no actual CRM or Metrika requests.`);
})().catch(e=>{console.error(e);process.exitCode=1;});
