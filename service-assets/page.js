'use strict';
const tabs=[...document.querySelectorAll('[role=tab]')];
function activateTab(tab,focus=false){
 for(const item of tabs){const active=item===tab;item.setAttribute('aria-selected',String(active));item.tabIndex=active?0:-1;document.getElementById(item.getAttribute('aria-controls')).hidden=!active;}
 if(focus)tab.focus();
}
for(const tab of tabs){
 tab.addEventListener('click',()=>activateTab(tab));
 tab.addEventListener('keydown',event=>{let i=tabs.indexOf(tab);if(event.key==='ArrowRight')i=(i+1)%tabs.length;else if(event.key==='ArrowLeft')i=(i-1+tabs.length)%tabs.length;else if(event.key==='Home')i=0;else if(event.key==='End')i=tabs.length-1;else return;event.preventDefault();activateTab(tabs[i],true);});
}
const sticky=document.querySelector('.mobile-cta');
if(sticky&&'IntersectionObserver'in window){
 let heroVisible=true,formVisible=false;
 const update=()=>sticky.classList.toggle('is-hidden',heroVisible||formVisible);
 new IntersectionObserver(e=>{heroVisible=e[0].isIntersecting;update();},{threshold:0}).observe(document.querySelector('.hero'));
 new IntersectionObserver(e=>{formVisible=e[0].isIntersecting;update();},{threshold:0}).observe(document.querySelector('#request'));
}

// The optional monthly range uses the existing CRM quiz field and value labels.
document.querySelectorAll('[data-lead-form="main"]').forEach(form=>{
 const ranges=[...form.querySelectorAll('[name="monthly_trips"]')];
 if(!ranges.length)return;
 const sync=()=>{
  const value=ranges.find(input=>input.checked)?.value||'';
  form.dataset.quiz=JSON.stringify(value?{'1':value}:{});
 };
 form.addEventListener('change',event=>{if(event.target.name==='monthly_trips')sync();});
 form.addEventListener('reset',()=>queueMicrotask(sync));
 sync();
});
