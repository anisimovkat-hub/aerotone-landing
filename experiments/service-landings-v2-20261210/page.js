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

// Только фиксированный вариант первого экрана для сравнения формулировок.
const procurementCopy = Object.freeze({"tickets": {"title": "Билеты для служебных командировок", "accent": "с оплатой по счёту", "lead": "Бронирование авиабилетов для сотрудников. Перелёты по России и за рубежом, корпоративная оплата и документы для бухгалтерии.", "sources": "№ 1, 3, 8, 10, 18, 20"}, "hotels": {"title": "Бронирование проживания сотрудников", "accent": "в России и за рубежом", "lead": "Отели для служебных командировок с оплатой от компании. Подбор, оформление и документы — через Аэротон.", "sources": "№ 1, 3, 8, 10, 18, 20"}, "visas": {"title": "Визовое сопровождение", "accent": "деловых поездок сотрудников", "lead": "Консультация по визовым требованиям и помощь с подготовкой документов. Доступный состав сопровождения согласуем под вашу поездку.", "sources": "№ 3 и 8"}});
if (new URLSearchParams(location.search).get('variant') === 'procurement') {
  const service = document.body.dataset.service;
  if (Object.hasOwn(procurementCopy, service)) {
    const copy = procurementCopy[service];
    const heading = document.querySelector('#hero-title');
    const lead = document.querySelector('.hero-copy .lead');
    if (heading && lead) {
      const accent = document.createElement('em');
      accent.textContent = copy.accent;
      heading.replaceChildren(document.createTextNode(copy.title + ' '), accent);
      lead.textContent = copy.lead;
      document.title = copy.title + ' — Аэротон';
      document.body.dataset.headlineVariant = 'procurement';
    }
  }
}

