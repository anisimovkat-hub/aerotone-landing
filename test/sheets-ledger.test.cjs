'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');
const fs=require('node:fs');const vm=require('node:vm');
function sheet(rows){
 const s={rows};
 s.getLastRow=()=>s.rows.length;s.getLastColumn=()=>Math.max(...s.rows.map(r=>r.length));
 s.appendRow=r=>s.rows.push([...r]);
 s.getRange=(row,col,n=1,m=1)=>({
  getValues:()=>Array.from({length:n},(_,i)=>Array.from({length:m},(_,j)=>s.rows[row+i-1]?.[col+j-1]??'')),
  setValues(values){values.forEach((r,i)=>r.forEach((v,j)=>{s.rows[row+i-1]??=[];s.rows[row+i-1][col+j-1]=v;}));return this;},
  setValue(v){s.rows[row-1]??=[];s.rows[row-1][col-1]=v;return this;},setNumberFormat(){return this;},
  createTextFinder(id){return {matchEntireCell(){return this;},findNext(){
   for(let i=row-1;i<row+n-1;i++)if(s.rows[i]?.[col-1]===id)return {getRow:()=>i+1};return null;
  }};}
 });return s;
}
function setup(){
 const sheets={'Лиды':sheet([Array.from({length:18},(_,i)=>'H'+i)])};
 const book={getSheetByName:n=>sheets[n],insertSheet:n=>(sheets[n]=sheet([]))};
 const context={SpreadsheetApp:{openById:()=>book,flush(){}},Utilities:{formatDate:()=> '2026-12-02 12:00:00'},
  PropertiesService:{getScriptProperties:()=>({getProperty:()=> 'test-key'})},
  LockService:{getScriptLock:()=>({tryLock:()=>true,releaseLock(){}})},
  ContentService:{MimeType:{JSON:'json'},createTextOutput:t=>({setMimeType:()=>JSON.parse(t)})},Date,JSON,Number,Object,String,Error};
 vm.createContext(context);vm.runInContext(fs.readFileSync('integration/sheets-ledger.gs','utf8'),context);
 const data={key:'test-key',request_id:'fe0c6d70-91eb-4c2a-8521-bd1745395a87',email:'qa@example.com',phone:'+79990000001',
  form_type:'quiz',consent:true,fingerprint:'a'.repeat(64),owner:'aa0c6d70-91eb-4c2a-8521-bd1745395a87',test_mode:true};
 const post=patch=>context.doPost({postData:{contents:JSON.stringify({...data,...patch})}});
 return {sheets,post,data};
}
test('legacy receiver still stores once and formula-escapes contacts',()=>{
 const {sheets,post}=setup();assert.equal(post({name:'=bad'}).ok,true);assert.equal(post({}).duplicate,true);
 assert.equal(sheets['Лиды'].rows.length,2);assert.equal(sheets['Лиды'].rows[1][3],"'=bad");
});
test('reserve is durable, concurrent owner cannot steal, fingerprint collision rejected',()=>{
 const {sheets,post}=setup();const r=post({op:'crm_reserve'});assert.equal(r.state,'reserved');
 const other='bb0c6d70-91eb-4c2a-8521-bd1745395a87';
 assert.notEqual(post({op:'crm_reserve',owner:other}).owner,other);
 assert.equal(post({op:'crm_mark',owner:other,state:'creating'}).ok,false);
 assert.equal(post({op:'crm_reserve',fingerprint:'b'.repeat(64)}).ok,false);
 assert.equal(sheets['Лиды'].rows.length,2);assert.equal(sheets['_CRM_доставка'].rows.length,2);
});
test('uncertain create remains blocked after lease expiry; known lead resumes without creating',()=>{
 const {sheets,post}=setup();post({op:'crm_reserve'});post({op:'crm_mark',state:'creating'});
 const row=sheets['_CRM_доставка'].rows[1];row[6]=0;
 const other='bb0c6d70-91eb-4c2a-8521-bd1745395a87';
 assert.equal(post({op:'crm_reserve',owner:other}).state,'creating');
 assert.notEqual(post({op:'crm_reserve',owner:other}).owner,other);
 post({op:'crm_mark',state:'lead_created',lead_id:123});row[6]=0;
 const retry=post({op:'crm_reserve',owner:other});assert.equal(retry.owner,other);assert.equal(retry.lead_id,123);
 assert.equal(post({op:'crm_mark',owner:other,state:'creating'}).ok,false);
});
test('full state path requires deal and note IDs, preserves server test flag',()=>{
 const {sheets,post}=setup();post({op:'crm_reserve'});post({op:'crm_mark',state:'creating'});
 assert.equal(post({op:'crm_mark',state:'lead_created'}).ok,false);
 post({op:'crm_mark',state:'lead_created',lead_id:123});post({op:'crm_mark',state:'note_sending'});
 assert.equal(post({op:'crm_mark',state:'delivered',lead_id:123}).ok,false);
 const result=post({op:'crm_mark',state:'delivered',lead_id:123,note_id:456});
 assert.equal(result.state,'delivered');assert.equal(result.test_mode,true);
 assert.equal(sheets['Лиды'].rows[1][15],'Тест: в CRM');
 assert.equal(post({op:'crm_reserve',test_mode:false}).test_mode,true);
});
test('does not backfill legacy sheet rows into CRM, unauthorized operations do nothing',()=>{
 const {sheets,post}=setup();post({});
 assert.equal(post({op:'crm_reserve'}).ok,false);
 assert.equal(post({key:'wrong',op:'crm_reserve'}).ok,false);
 assert.equal(sheets['Лиды'].rows.length,2);
});
