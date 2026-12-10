'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');
const {handler}=require('../deployment/yandex/handler.js');
test('YC wrapper preflight, invalid JSON, origin and oversized body never contact upstream',async()=>{
 let calls=0;global.fetch=async()=>{calls++;throw Error('must not call')};
 const base={headers:{origin:'https://b2b.aerotone.ru','content-type':'application/json'}};
 assert.equal((await handler({...base,httpMethod:'OPTIONS'})).statusCode,204);
 for(const body of ['{','x'.repeat(20000)])assert.equal((await handler({...base,httpMethod:'POST',body})).statusCode,400);
 assert.equal((await handler({...base,httpMethod:'POST',headers:{...base.headers,origin:'https://bad.example'},body:'{}'})).statusCode,403);
 assert.equal(calls,0);
});
test('health has no secrets and disabled CRM default',async()=>{
 process.env.AMO_ACCESS_TOKEN='private-test';delete process.env.AMO_ENABLED;
 const r=await handler({httpMethod:'GET',queryStringParameters:{health:'1'}});
 const d=JSON.parse(r.body);assert.equal(d.crm_enabled,false);assert.equal(d.token_configured,true);
 assert.ok(!r.body.includes('private-test'));delete process.env.AMO_ACCESS_TOKEN;
});
test('sheet-only response and request ID are preserved through base64 YC input',async()=>{
 delete process.env.AMO_ENABLED;
 process.env.SHEET_WEBAPP_URL='https://script.google.com/macros/s/test/exec';process.env.SHEET_INGEST_KEY='test-key';
 const id='fe0c6d70-91eb-4c2a-8521-bd1745395a87';
 global.fetch=async()=>({ok:true,json:async()=>({ok:true,request_id:id})});
 const d={request_id:id,form_type:'main',consent:true,consent_version:'2026-11-30',email:'qa@example.com',phone:'+79990000001',page:'https://b2b.aerotone.ru/'};
 const r=await handler({httpMethod:'POST',headers:{origin:'https://b2b.aerotone.ru','content-type':'application/json'},isBase64Encoded:true,body:Buffer.from(JSON.stringify(d)).toString('base64')});
 assert.equal(r.statusCode,200);assert.equal(JSON.parse(r.body).request_id,id);
});

test('deployed bundle accepts short quiz and old full quiz, rejects incomplete contracts without network',()=>{
 const fs=require('node:fs'),vm=require('node:vm');
 const sandbox={exports:{},require(name){assert.equal(name,'node:crypto');return require(name);},process:{env:{}},fetch(){throw Error('network forbidden')}};
 const source=fs.readFileSync(require.resolve('../deployment/yandex/handler.js'),'utf8');
 vm.runInNewContext(source+'\nexports.prepareForTest=crm.prepare;',sandbox);
 const prepare=sandbox.exports.prepareForTest;
 const base={form_type:'quiz',email:'qa@example.com',phone:'+79990000001',quiz:{'1':'2','2':'world','4':'office'}};
 assert.deepEqual({...prepare(base).quiz},base.quiz);
 assert.throws(()=>prepare({...base,quiz:{'1':'2','2':'world','3':'short'}}),/incomplete_quiz/);
 const legacy={'1':'2','2':'ru','3':'short','4':'office','5':'edo','6':'auto'};
 assert.deepEqual({...prepare({...base,quiz:legacy}).quiz},legacy);
});
test('service pages keep the actual source URL; only the allowlisted paths reach upstream',async()=>{
 delete process.env.AMO_ENABLED;
 process.env.SHEET_WEBAPP_URL='https://script.google.com/macros/s/test/exec';process.env.SHEET_INGEST_KEY='test-key';
 const id='fe0c6d70-91eb-4c2a-8521-bd1745395a87';
 const d={request_id:id,form_type:'main',consent:true,consent_version:'2026-11-30',email:'qa@example.com',phone:'+79990000001'};
 let calls=0;
 global.fetch=async(_url,options)=>{calls++;const sent=JSON.parse(options.body);assert.equal(sent.page,d.page);return {ok:true,json:async()=>({ok:true,request_id:id})}};
 const send=()=>handler({httpMethod:'POST',headers:{origin:'https://b2b.aerotone.ru','content-type':'application/json'},body:JSON.stringify(d)});
 for(const path of ['/','/index.html','/авиабилеты/','/отели/','/визы/','/отели/index.html']){
  for(const encoded of [path,encodeURI(path)]){d.page='https://b2b.aerotone.ru'+encoded;assert.equal((await send()).statusCode,200);}
 }
 const before=calls;
 for(const page of ['https://evil.example/отели/','https://b2b.aerotone.ru/unknown/','https://b2b.aerotone.ru/отели/?email=x','https://b2b.aerotone.ru/отели/#x','https://user@b2b.aerotone.ru/отели/','https://b2b.aerotone.ru/%ZZ/']){
  d.page=page;assert.equal((await send()).statusCode,400);
 }
 assert.equal(calls,before);
});
