'use strict';
const form=document.querySelector('.lead-form');
if(form){
  const status=form.querySelector('.form-status');
  form.addEventListener('submit',event=>{
    event.preventDefault();
    const fields=[...form.querySelectorAll('input:not([type=checkbox])')];
    fields.forEach(input=>input.value=input.value.trim());
    const phone=form.elements.phone;
    const phoneOK=/^[+\d\s()\-]+$/.test(phone.value)&&phone.value.replace(/\D/g,'').length>=10&&phone.value.replace(/\D/g,'').length<=15;
    phone.setCustomValidity(phoneOK?'':'Укажите телефон: от 10 до 15 цифр.');
    for(const input of form.querySelectorAll('input')) input.setAttribute('aria-invalid',String(!input.checkValidity()));
    if(!form.checkValidity()){
      status.textContent='Проверьте контактные данные и согласие на обработку.';
      form.querySelector(':invalid')?.focus();
      return;
    }
    status.textContent='Форма заполнена корректно. Это предпросмотр: заявка не отправлена, контакты никуда не переданы.';
  });
  form.addEventListener('input',event=>{if(event.target.name==='phone')event.target.setCustomValidity('');event.target.removeAttribute('aria-invalid');status.textContent='';});
  form.querySelector('button[type=submit]').disabled=false;
}
const sticky=document.querySelector('.mobile-cta');
if(sticky&&'IntersectionObserver' in window){
  const observer=new IntersectionObserver(entries=>{sticky.classList.toggle('is-hidden',entries[0].isIntersecting);},{threshold:0.1});
  observer.observe(document.querySelector('#request'));
}
