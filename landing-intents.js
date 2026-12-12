/* Fixed landing copy for advertising intents. Query text is never inserted into the page. */
(function (root, make) {
  'use strict';
  const api = make();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root && root.document) api.apply(root);
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';
  const variants = Object.freeze({
    platform: { service: 'main', top: 'Сервис для', accent: 'командировок',
      lead: 'Билеты, отели, визы и трансферы — онлайн или через менеджера. Организуйте поездки сотрудников в одном сервисе.' },
    booking: { service: 'main', top: 'Бронирование', accent: 'командировок',
      lead: 'Бронируйте билеты и отели онлайн или через менеджера. Согласования, оплата по счёту и документы — в одном сервисе.' },
    management: { service: 'main', top: 'Управление', accent: 'командировками',
      lead: 'Планируйте поездки сотрудников, согласовывайте расходы и получайте документы по ЭДО. Настроим сервис под правила вашей компании.' },
    'flight-account': { service: 'tickets', top: 'Авиабилеты', accent: 'с оплатой по счёту',
      lead: 'Бронируйте перелёты сотрудников по России и всему миру. Безналичная оплата и документы для бухгалтерии — по условиям договора.' },
    'flight-abroad': { service: 'tickets', top: 'Авиабилеты за границу', accent: 'для вашей компании',
      lead: 'Подберём международные перелёты сотрудников. Согласуем маршрут, условия оплаты и документы; поддержка на связи 24/7.' },
    'hotel-account': { service: 'hotels', top: 'Бронирование отелей', accent: 'с оплатой по счёту',
      lead: 'Отели для командировок в России и по всему миру. Бронируйте для сотрудников и оплачивайте по безналичному расчёту.' },
    'hotel-abroad': { service: 'hotels', top: 'Отели за границей', accent: 'для юридических лиц',
      lead: 'Подберём проживание для зарубежной командировки под маршрут и бюджет компании. Условия бронирования и оплаты согласует менеджер.' },
    'hotel-abroad-account': { service: 'hotels', top: 'Зарубежные отели', accent: 'с оплатой по счёту',
      lead: 'Организуйте проживание сотрудников за границей с безналичной оплатой. Варианты и порядок расчётов проверим для вашей поездки.' },
    'visa-china': { service: 'visas', top: 'Деловые визы в Китай', accent: 'для юридических лиц',
      lead: 'Поможем с требованиями и подготовкой документов для деловой поездки. Возможность сопровождения проверим по гражданству, цели и условиям поездки.' },
    'visa-documents': { service: 'visas', top: 'Визовая поддержка', accent: 'для вашей компании',
      lead: 'Поможем подготовить документы для деловой визы. Состав сопровождения зависит от страны, гражданства и цели поездки.' },
  });
  function normalize(value) {
    if (typeof value !== 'string' || value.length > 200 || /[<>{}%@\\=&;\x00-\x1f]/.test(value)) return '';
    const normalized = value.normalize('NFKC');
    if (/[<>{}%@\\=&;\x00-\x1f\u200b-\u200f\u202a-\u202e\u2060-\u206f]/.test(normalized)) return '';
    return normalized.toLowerCase().replace(/ё/g, 'е')
      .replace(/[«»“”"'!+[\]()|]/g, ' ').replace(/[-–—]/g, ' ').replace(/\s+/g, ' ').trim();
  }
  function classify(service, input) {
    const q = normalize(input);
    if (!q) return '';
    const competitors = /smartway|смарт\s*в[еэ]й|смартвей|смартвэй|onetwotrip|one\s*two\s*trip|ван\s*ту\s*трип|вантутрип|островок|ostrovok|авиасейлс|aviasales|озон|ozon|туту|tutu|tripster|трипстер|raketa|ракета|онлайнтревел|online\s*travel|рустрэвел|rustravel|гамильтон|hamilton|миллен{1,2}иум|millen|командировка\.ру/;
    const accounting = /расчет|рассчит|посчит|начисл|ндфл|налог|зарплат|табел|кадров|рабочего времен|бухгалтер|средн[а-я ]*заработ|за счет сотрудник|какие документ|какой программ|норм[а-я]*(?: на)? проживани|программ[а-я ]{0,30}(?:заполнен|ведени)|программ[а-я ]{0,20}пребывани|командировочн[а-я]* отчет|электронного документооборота.*водител|разработ|создан|инструкци|принимается ли|правильно|^отчетн[а-я]* документ/;
    const irrelevant = /(?:^|[^a-zа-я0-9])1\s*[cс](?:[^a-zа-я0-9]|$)|суточн|калькулятор|проводк|бланк|приказ|командировочное удостоверение|авансов|бухгалтерск.*программ|скачать|ваканси|вход|личный кабинет|бонус|спасибо|бесплатн|бизнес\s*класс|без\s*виз|ндс|(?:^|[^а-я])ж[\s/]*д(?:[^а-я]|$)|ржд|железнодорож/;
    if (competitors.test(q) || irrelevant.test(q) || accounting.test(q.replace(/безналичн[а-я]* расчет[а-я]*/g, ' ').replace(/расчетн[а-я]* счет[а-я]*/g, ' '))) return '';
    // This commercial payment question is present in the source search-query list.
    const hotelPaymentQuestion = q === 'как оплатить проживание в заграничной командировке отелю по счету';
    const airPaymentQuestion = q === 'где заказывать билеты на самолет с оплатой по счету через организацию';
    if (!hotelPaymentQuestion && !airPaymentQuestion &&
        /(?:^|\s)(?:как|что|почему|зачем|сколько|рейтинг|отзывы|можно ли|нужно ли)(?:\s|$)|образец|закон|постановлен/.test(q)) return '';
    const business = /юридическ|юр\s*лиц|юрлиц|компани|организац|корпоратив|командиров|командирован|бизнес|предприят|безнал|счет/.test(q);
    const account = /безнал|по счет[а-я]*(?:\s|$)|расчетн[а-я]* счет/.test(q);
    const abroad = /за границ|загран|зарубеж|за рубеж|международ|кита|оаэ|турци|казахстан|узбекистан|европ|шенген|дуба|германи|франци|итали|инди[яию]/.test(q);
    if (service === 'main') {
      const travel = /командиров(?:к|ок|очн)|командировани|делов[а-я]* поезд/.test(q);
      const software = /сервис|систем|платформ|автоматиз/.test(q) || (/программ/.test(q) && /управлен|планирован|оформлен|организац|бронирован|согласован/.test(q));
      if (!travel || !software) return '';
      if (/управлен|планирован|согласован|лимит/.test(q)) return 'management';
      if (/бронирован|брониров/.test(q)) return 'booking';
      return 'platform';
    }
    if (service === 'tickets') {
      if (!business || !/авиабилет|авиа билет|билет.{0,30}(?:самолет|авиа)|перелет/.test(q)) return '';
      if (abroad) return 'flight-abroad';
      return account ? 'flight-account' : '';
    }
    if (service === 'hotels') {
      if (!business || !/отел|гостиниц|проживани/.test(q)) return '';
      if (abroad && account) return 'hotel-abroad-account';
      if (abroad) return 'hotel-abroad';
      return account ? 'hotel-account' : '';
    }
    if (service === 'visas') {
      const visa = /(?:^|\s)виз(?:а|ы|у|е|ой|ами|ах)?(?:\s|$)|визов[а-я]*/.test(q);
      const corporateVisa = /делов|бизнес|коммерческ|юридическ|юрлиц|компани|корпоратив/.test(q);
      if (!visa || !corporateVisa) return '';
      if (/кита/.test(q)) return 'visa-china';
      return /документ|поддержк|сопровожд|помощ|консультац|оформлен/.test(q) ? 'visa-documents' : '';
    }
    return '';
  }
  function resolve(service, search) {
    try {
      const p = new URLSearchParams(search);
      if (p.has('intent')) {
        if (p.getAll('intent').length !== 1) return '';
        const key = p.get('intent');
        return Object.hasOwn(variants, key) && variants[key].service === service ? key : '';
      }
      if (p.getAll('utm_term').length !== 1) return '';
      return classify(service, p.get('utm_term'));
    } catch (_) { return ''; }
  }
  function apply(win) {
    const doc = win.document;
    const service = doc.body?.dataset.service || (/^\/(?:index\.html)?$/.test(win.location.pathname) ? 'main' : '');
    let key = resolve(service, win.location.search);
    const h1 = doc.querySelector('#hero-title'), lead = doc.querySelector('#hero-title + .lead');
    if (key && h1 && lead) {
      const v = variants[key], accent = doc.createElement('em');
      accent.textContent = v.accent;
      h1.replaceChildren(doc.createTextNode(v.top + ' '), accent);
      lead.textContent = v.lead;
    } else { key = ''; }
    if (doc.body) doc.body.dataset.landingVariant = key || 'default';
    let reported = false;
    function report() {
      try {
        const state = win.aerotoneAnalyticsState?.();
        if (reported || !service || state?.state !== 'enabled' || state.counterId !== '114786604' || typeof win.ym !== 'function') return;
        win.ym(114786604, 'params', { landing_variant: key || 'default', landing_service: service });
        reported = true;
      } catch (_) { /* Personalization never blocks forms or the base page. */ }
    }
    win.addEventListener('aerotone:analytics-ready', report);
    win.addEventListener('aerotone:analytics-disabled', () => { reported = false; });
    report();
  }
  return Object.freeze({ variants, normalize, classify, resolve, apply });
});
