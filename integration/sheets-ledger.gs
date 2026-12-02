/** Existing private Sheet receiver + durable CRM delivery journal. No tokens in this file. */
const SHEET_ID = '1eGnnikYonJeNMA4TzyXNfun0ir0FbxZNNXTUnGqZq3M';
const SHEET_NAME = 'Лиды';
const JOURNAL_NAME = '_CRM_доставка';
const JOURNAL_HEADERS = ['request_id','fingerprint','state','lead_id','note_id','owner','lease_until','test_mode','updated_at'];
function doGet(){return json_({ok:false,error:'POST required'});}
function doPost(e){
 try{
  const raw=e&&e.postData&&e.postData.contents;
  if(!raw||raw.length>24000)return json_({ok:false,error:'Invalid body'});
  const data=JSON.parse(raw);
  const expected=PropertiesService.getScriptProperties().getProperty('INGEST_KEY');
  if(!expected||!data.key||data.key!==expected)return json_({ok:false,error:'Unauthorized'});
  if(data.consent!==true)return json_({ok:false,error:'Consent required'});
  const id=String(data.request_id||'');
  if(!/^[A-Za-z0-9_-]{12,80}$/.test(id)||!data.email||!data.phone)return json_({ok:false,error:'Invalid lead'});
  const lock=LockService.getScriptLock();
  if(!lock.tryLock(5000))return json_({ok:false,error:'Busy'});
  try{
   const book=SpreadsheetApp.openById(SHEET_ID);
   const sheet=book.getSheetByName(SHEET_NAME);
   if(!sheet)throw Error('Missing lead sheet');
   if(data.op==='crm_reserve'||data.op==='crm_mark')return json_(crm_(book,sheet,data));
   if(data.op)return json_({ok:false,error:'Unknown operation'});
   const duplicate=Boolean(findRow_(sheet,id,2));
   if(!duplicate)appendLead_(sheet,data);
   SpreadsheetApp.flush();
   return json_({ok:true,request_id:id,duplicate});
  }finally{lock.releaseLock();}
 }catch(_){return json_({ok:false,error:'Write failed'});}
}
function findRow_(sheet,id,column){
 const last=sheet.getLastRow();
 if(last<2)return 0;
 const found=sheet.getRange(2,column,last-1,1).createTextFinder(id).matchEntireCell(true).findNext();
 return found?found.getRow():0;
}
function extraColumns_(sheet){
 const names=['Ответы квиза','ClientID Метрики','Счётчик Метрики'];
 const headers=sheet.getRange(1,1,1,sheet.getLastColumn()).getValues()[0];
 return names.map(name=>{
  let i=headers.indexOf(name);
  if(i<0){i=headers.length;headers.push(name);sheet.getRange(1,i+1).setValue(name);}
  return i+1;
 });
}
function appendLead_(sheet,data){
 const utm=Object.assign({},(data.tracking&&data.tracking.last_touch&&data.tracking.last_touch.params)||{},data.attribution||{},data.utm||{});
 sheet.appendRow([
  Utilities.formatDate(new Date(),'Europe/Moscow','yyyy-MM-dd HH:mm:ss'),
  String(data.request_id),safe_(data.form||data.form_type,30),safe_(data.name,120),safe_(data.company,160),
  safe_(data.email,254),safe_(data.phone,40),safe_(data.contact_preference||data.preferred_contact,80),
  safe_(utm.source||utm.utm_source,100),safe_(utm.medium||utm.utm_medium,100),safe_(utm.campaign||utm.utm_campaign,160),
  safe_(utm.content||utm.utm_content,160),safe_(utm.term||utm.utm_term,160),safe_(data.page,600),
  'Да',safe_(data.crm_status,40)||'Ожидает CRM',safe_(data.consent_version,60),safe_(utm.yclid,200)
 ]);
 const row=sheet.getLastRow(),cols=extraColumns_(sheet);
 sheet.getRange(row,cols[0]).setValue(safe_(JSON.stringify(data.quiz||{}),4000));
 sheet.getRange(row,cols[1]).setNumberFormat('@').setValue(safe_(data.tracking&&data.tracking.client_id,30));
 sheet.getRange(row,cols[2]).setNumberFormat('@').setValue(safe_(data.tracking&&data.tracking.counter_id,30));
 return row;
}
function crm_(book,leads,data){
 const id=data.request_id,now=Date.now(),owner=String(data.owner||'');
 if(!/^[a-f0-9-]{36}$/i.test(owner))return {ok:false,error:'Invalid owner'};
 let journal=book.getSheetByName(JOURNAL_NAME);
 if(!journal){
  if(data.op!=='crm_reserve')return {ok:false,error:'Missing journal'};
  journal=book.insertSheet(JOURNAL_NAME);
  journal.getRange(1,1,1,JOURNAL_HEADERS.length).setValues([JOURNAL_HEADERS]);
 }
 let row=findRow_(journal,id,1);
 let record=row?journal.getRange(row,1,1,9).getValues()[0]:null;
 let leadRow=findRow_(leads,id,2);
 if(data.op==='crm_reserve'){
  if(!/^[a-f0-9]{64}$/.test(data.fingerprint||''))return {ok:false,error:'Invalid fingerprint'};
  if(!record){
   // A pre-existing sheet-only receipt must never be silently replayed into CRM.
   if(leadRow)return {ok:false,error:'Legacy receipt requires review'};
   leadRow=appendLead_(leads,Object.assign({},data,{crm_status:data.test_mode?'Тест: ожидает CRM':'Ожидает CRM'}));
   record=[id,data.fingerprint,'reserved','','',owner,now+180000,data.test_mode===true,now];
   journal.appendRow(record);row=journal.getLastRow();
  }else{
   if(record[1]!==data.fingerprint)return {ok:false,error:'Request ID conflict'};
   if(['reserved','lead_created'].indexOf(record[2])>=0 && Number(record[6])<=now){
    record[5]=owner;record[6]=now+180000;record[8]=now;
    journal.getRange(row,1,1,9).setValues([record]);
   }
  }
 }else{
  if(!record||record[5]!==owner)return {ok:false,error:'Owner mismatch'};
  const transitions={reserved:['creating'],creating:['lead_created','reserved','failed'],
   lead_created:['note_sending'],note_sending:['delivered','lead_created','failed']};
  if(!(transitions[record[2]]||[]).includes(data.state))return {ok:false,error:'Invalid transition'};
  if(data.state==='creating'&&Number(record[6])<=now)return {ok:false,error:'Lease expired'};
  if(data.lead_id!==undefined){
   if(!Number.isSafeInteger(data.lead_id)||data.lead_id<=0||(record[3]&&Number(record[3])!==data.lead_id))return {ok:false,error:'Invalid lead ID'};
   record[3]=data.lead_id;
  }
  if(['lead_created','note_sending','delivered'].includes(data.state)&&!record[3])return {ok:false,error:'Missing lead ID'};
  if(data.state==='delivered'){
   if(!Number.isSafeInteger(data.note_id)||data.note_id<=0)return {ok:false,error:'Missing note ID'};
   record[4]=data.note_id;
  }
  record[2]=data.state;record[6]=now+(data.retry_after===60000?60000:0);record[8]=now;
  if(['creating','lead_created','note_sending'].includes(data.state)&&data.retry_after!==60000)record[6]=now+180000;
  journal.getRange(row,1,1,9).setValues([record]);
  if(leadRow){
   const text=record[2]==='delivered'?(record[7]?'Тест: в CRM':'В CRM'):
    record[2]==='failed'?'CRM: ошибка':'CRM: проверка доставки';
   leads.getRange(leadRow,16).setValue(text);
  }
 }
 SpreadsheetApp.flush();
 return {ok:true,protocol:2,request_id:id,state:record[2],lead_id:Number(record[3])||null,
  note_id:Number(record[4])||null,owner:record[5],test_mode:record[7]===true};
}
function safe_(value,maxLength){
 let text=String(value==null?'':value).trim().slice(0,maxLength);
 if(/^[=+\-@\t\r]/.test(text))text="'"+text;
 return text;
}
function json_(value){return ContentService.createTextOutput(JSON.stringify(value)).setMimeType(ContentService.MimeType.JSON);}
