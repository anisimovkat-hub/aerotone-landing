'use strict';
// Run only in a trusted server environment; reads CRM metadata, never creates leads.
const crm=require('../server/amo.cjs');
(async()=>{
 if(!process.env.AMO_ACCESS_TOKEN){console.log(JSON.stringify({configured:false,reason:'AMO_ACCESS_TOKEN is not set'}));return;}
 try{console.log(JSON.stringify({configured:true,...await crm.configuration()},null,2));}
 catch(_){console.error('CRM configuration could not be verified. Check private token, rights, pipeline/stage and field settings.');process.exitCode=1;}
})();
