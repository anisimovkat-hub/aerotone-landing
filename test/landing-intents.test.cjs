'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const api=require('../landing-intents.js');
const positives=[
 ['main','сервис для командировок','platform'],
 ['main','система бронирования командировок','booking'],
 ['main','программа для управления командировками','management'],
 ['tickets','покупка авиабилетов для юридических лиц по безналичному расчету','flight-account'],
 ['tickets','оформление авиабилетов через расчетный счет для юридических лиц','flight-account'],
 ['tickets','авиабилеты за границу для компании','flight-abroad'],
 ['hotels','отели для юридических лиц по счету','hotel-account'],
 ['hotels','отели за границей для юридических лиц','hotel-abroad'],
 ['hotels','как оплатить проживание в заграничной командировке отелю по счету','hotel-abroad-account'],
 ['visas','бизнес-виза в Китай срочно','visa-china'],
 ['visas','помощь в подготовке документов для деловой визы','visa-documents'],
];
for(const [service,query,key]of positives)test('intent: '+query,()=>assert.equal(api.classify(service,query),key));
const negatives=[
 'программа для расчета командировочных','программа для расчета командировок в Беларуси',
 'какой программой посчитать деньги за командировку военнослужащему',
 'нормы на проживание в командировке за границей',
 'авиабилет в командировку за счет сотрудника какие документы нужны для отчетности в бухгалтерию',
 'гамильтон платформа для командировок','миллениум платформа для командировок личный',
 'милленниум командировочные решения читать инструкцию по работе с программой для компаний',
 'командировано плановая система','отчетные документы за проживание в заграничной гостинице при заграничной командировке',
 'программа для кадрового учета командировок','программа пребывания в командировке',
 'разработка системы управления командировками сотрудников','бизнес туры в китай',
 'какие документы нужны для получения бизнес визы в китай',
 '<script>сервис для командировок</script>','＜script＞сервис для командировок＜/script＞',
 'сервис для команди\u200bровок','авиабилеты с ндс для юридических лиц','ж/д и авиабилеты для организации',
 'сервис для командировок в 1С','островок сервис для командировок','отзывы сервис для командировок',
 'как рассчитать суточные','визовая карта для компании','карта для деловых поездок без визы в страны брикс'
];
for(const query of negatives)test('fallback: '+query,()=>{for(const service of ['main','tickets','hotels','visas'])assert.equal(api.classify(service,query),'',service);});
test('fixed intent is service-bound and overrides keyword',()=>{
 assert.equal(api.resolve('hotels','?intent=hotel-account&utm_term=foo'),'hotel-account');
 assert.equal(api.resolve('tickets','?intent=hotel-account&utm_term=авиабилеты+по+счету+для+компании'),'');
 for(const value of ['__proto__','constructor','toString','','<img>','%253Cscript%253E'])assert.equal(api.resolve('hotels','?intent='+encodeURIComponent(value)),'');
 assert.equal(api.resolve('hotels','?intent=hotel-account&intent=hotel-abroad'),'');
 assert.equal(api.resolve('hotels','?utm_term=отели+по+счету&utM_term=foo'),'hotel-account');
 assert.equal(api.resolve('hotels','?utm_term=отели+по+счету&utm_term=отели'),'');
});
test('operators and UTF-8 normalize without raw-copy output',()=>{
 assert.equal(api.resolve('tickets','?utm_term='+encodeURIComponent('"!авиабилеты +для юридических лиц по безналичному расчёту"')),'flight-account');
 assert.equal(api.resolve('main','?utm_term=%7Bkeyword%7D'),'');
 assert.equal(api.resolve('main','?utm_term='+encodeURIComponent('x'.repeat(201))),'');
 assert.equal(api.resolve('main',''),'');
 assert.equal(api.normalize(null),'');
 assert.equal(api.normalize(1),'');
});
