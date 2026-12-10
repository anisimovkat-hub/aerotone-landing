'use strict';
const form=document.querySelector('.lead-form');
if(form){
 const status=form.querySelector('.form-status');
 form.addEventListener('submit',event=>{
  event.preventDefault();
  for(const input of form.querySelectorAll('input:not([type=checkbox])'))input.value=input.value.trim();
  const phone=form.elements.phone;
  const digits=phone.value.replace(/\D/g,'');
  phone.setCustomValidity(/^[+\d\s()\-]+$/.test(phone.value)&&digits.length>=10&&digits.length<=15?'':'Укажите телефон: от 10 до 15 цифр.');
  for(const input of form.querySelectorAll('input'))input.setAttribute('aria-invalid',String(!input.checkValidity()));
  if(!form.checkValidity()){
   status.textContent='Проверьте контактные данные и согласие на обработку.';
   form.querySelector(':invalid')?.focus();return;
  }
  status.textContent='Это предпросмотр. Форма заполнена корректно, заявка не отправлена и контакты никуда не переданы.';
 });
 form.addEventListener('input',event=>{if(event.target.name==='phone')event.target.setCustomValidity('');event.target.removeAttribute('aria-invalid');status.textContent='';});
 form.querySelector('button[type=submit]').disabled=false;
}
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
