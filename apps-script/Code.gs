/**
 * Воскресные тренировки. Все данные лежат в Firestore, сайт читает и пишет их сам (см. firestore.rules).
 * Скрипт считает места, рассылает сообщения и ведёт лог для админа. С Google-таблицей два режима:
 *   чтение (обычный)  таблицу не меняет никогда; раз в 5 минут и после записи на сайте берёт из неё то, что в ней изменилось
 *   запись            FEATURE_SHEET_WRITE = true: таблица - копия базы, правки в ней не читаются и затираются
 *
 * Настройки: Project Settings -> Script Properties
 *   ORIGINAL_SHEET_ID      ID таблицы (обязательно; в код и репозиторий не вписывать)
 *   FEATURE_SIGNUP         true = запись на сайте; иначе сайт отправляет записываться в таблицу
 *   FEATURE_SHEET_WRITE    true = писать в таблицу; только с согласия её владельца
 *   FIREBASE_PROJECT_ID, FIREBASE_API_KEY   проект Firebase
 *   ADMIN_EMAILS           админы сайта, через запятую; пусто = владелец скрипта
 *   ADMIN_NAME, ADMIN_ALIASES, FEATURE_AUTO_REGISTER   автозапись админа (true = включена)
 *
 * sync запускает сайт после каждого изменения, tick - таймер раз в 5 минут, на случай если сайт не достучался.
 */
var TZ = 'Europe/Tallinn';
var SHEETS_TO_SCAN = 3;       // новые месяцы стоят первыми
var AUTO_CUTOFF_HOURS = 3;    // за столько часов до начала автозапись останавливается
var DATE_RE = /(\d{1,2})\.(\d{1,2})\.(\d{4})/;
var TIME_RE = /(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})/;
var APP_URL = 'https://werun-prants-team.web.app';

/* ---------- Запросы сайта ---------- */

function doGet() { return json_({ ok: false, error: 'moved' }); } // данные теперь в Firestore

// {token, action: 'sync'} - данные изменились; {token, action: 'calendar', id, lang} - письмо с событием
function doPost(e) {
  var out = { ok: true };
  try {
    var req = JSON.parse(e.postData.contents), who = verify_(req.token);
    if (req.action === 'sync') sync_(false);
    else if (req.action === 'calendar') sendInvite_(who, req);
    else fail_('error');
  } catch (err) {
    if (!err.code) console.error(err);
    out = { ok: false, error: err.code || 'error', name: err.who || '' };
  }
  return json_(out);
}

function json_(out) {
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

function fail_(code, who) {
  var err = new Error(code);
  err.code = code; err.who = who;
  throw err;
}

function prop_(k) { return PropertiesService.getScriptProperties().getProperty(k) || ''; }

// Подлинность токена проверяет сам Firebase; возвращает постоянный ID пользователя.
function verify_(token) {
  if (!token || typeof token !== 'string') fail_('auth');
  var res = UrlFetchApp.fetch('https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' + prop_('FIREBASE_API_KEY'),
    { method: 'post', contentType: 'application/json', payload: JSON.stringify({ idToken: token }), muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) fail_('auth');
  var u = (JSON.parse(res.getContentText()).users || [])[0];
  var google = u && (u.providerUserInfo || []).some(function (p) { return p.providerId === 'google.com'; });
  if (!google || u.disabled) fail_('auth');
  return { uid: u.localId, email: u.emailVerified ? String(u.email || '').toLowerCase() : '' };
}

function admins_() {
  return (prop_('ADMIN_EMAILS').trim() || Session.getEffectiveUser().getEmail()).toLowerCase().split(',')
    .map(function (s) { return s.trim(); }).filter(String);
}

// Объявления видны всем, а ссылка на таблицу может давать право её править.
function hideLinks_(s) {
  return s.replace(/(https?:\/\/)?(docs|drive|sheets)\.google\.com\/\S*/gi, '').split(prop_('ORIGINAL_SHEET_ID') || '\n\n\n').join('').trim();
}

/* ---------- Из базы в таблицу ---------- */

function setup() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'tick') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('tick').timeBased().everyMinutes(5).create();
  tick();
  console.log('Лог изменений: https://docs.google.com/spreadsheets/d/' + prop_('LOG_SPREADSHEET_ID'));
}

function tick() { sync_(true); }

// full = по таймеру: ещё и лог, автозапись, сообщения о датах и отложенные письма
function sync_(full) {
  if (!prop_('ORIGINAL_SHEET_ID')) { console.log('Не задано свойство ORIGINAL_SHEET_ID'); return; }
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(full ? 1000 : 20000)) return;
  var props = PropertiesService.getScriptProperties(), post = { inbox: {}, mail: [] };
  try {
    if (!props.getProperty('DB_READY')) {
      if (!full) return;
      // Свойство могли стереть в редакторе: второй раз профили не переносим
      if (fsGet_(['config/site'])[0]) props.setProperty('DB_READY', new Date().toISOString()); else migrate_(props);
    }
    var write = props.getProperty('FEATURE_SHEET_WRITE') === 'true';
    if (!write) guard_(function () { importSheet_(props, post); });
    var trainings = loadTrainings_();
    if (full) guard_(function () { watch_(trainings, props, post); });
    guard_(function () { saveCounts_(trainings); });
    trainings.forEach(function (t) { trackQueue_(t, props, post); });
    if (write) guard_(function () { mirror_(trainings, props); });
    if (full) {
      guard_(function () { updateLog_(trainings, props); });
      guard_(function () { newsPost_(collectNews_(trainings, props), post); });
      guard_(function () { saveConfig_(props); });
      props.getKeys().forEach(function (k) {
        if (k.indexOf('SHEET_') === 0) props.deleteProperty(k); // осталось от прошлой версии, теперь это в базе
        if (k.indexOf('WAIT_') === 0 && time_(k.slice(5), '23:59') < Date.now()) props.deleteProperty(k);
      });
    }
    guard_(function () { saveInbox_(post.inbox); });
  } finally {
    lock.releaseLock();
  }
  guard_(function () { sendMail_(post.mail, props, full); }); // после блокировки: письма медленные
}

// Сбой одной части (например, нет доступа к таблице) не должен мешать остальным
function guard_(fn) { try { fn(); } catch (err) { console.error(err); } }

// Будущие тренировки со списками. names: сначала записанные по порядку, потом отменившие (struck).
function loadTrainings_() {
  var docs = fsQuery_('trainings', 'end', Date.now());
  if (!docs.length) return [];
  var lists = fsGet_(docs.map(function (d) { return 'lists/' + d.id; }));
  return docs.map(function (d, i) { return training_(d.id, d.data, lists[i]); })
    .sort(function (a, b) { return a.start - b.start; });
}

function training_(id, d, list) {
  var e = list && list.e || {}, owners = {};
  var rows = Object.keys(e).map(function (k) { return { k: k, name: e[k].name, uid: e[k].uid, at: e[k].at, off: e[k].off }; })
    .sort(function (a, b) { return (a.off - b.off) || (a.at < b.at ? -1 : a.at > b.at ? 1 : a.k < b.k ? -1 : 1); });
  rows.forEach(function (r) { if (!r.off && r.uid) owners[norm_(r.name)] = r.uid; });
  return {
    id: id, key: id.split('-').reverse().join('.'), start: d.start, end: d.end, title: d.title, capacity: d.capacity,
    cancelled: !!d.off, reason: d.off, notes: d.notes ? [d.notes] : [], taken: d.taken, waiting: d.waiting,
    names: rows.map(function (r) { return r.name; }), struck: rows.map(function (r) { return r.off; }), owners: owners
  };
}

// Счётчики видны и тем, кто не вошёл: имён им не показываем
function saveCounts_(trainings) {
  var writes = [];
  trainings.forEach(function (t) {
    var s = stats_(t);
    if (s.taken === t.taken && s.waiting === t.waiting) return;
    writes.push(fsUpdate_('trainings/' + t.id, { taken: s.taken, waiting: s.waiting }));
  });
  fsCommit_(writes);
}

function signupOn_() { return prop_('FEATURE_SIGNUP') === 'true'; }

function saveConfig_(props) {
  // site: флаги и адрес таблицы; их видят только вошедшие участники, в коде сайта адреса нет
  var list = admins_(), site = { signup: signupOn_(), write: props.getProperty('FEATURE_SHEET_WRITE') === 'true', sheet: prop_('ORIGINAL_SHEET_ID') };
  var text = JSON.stringify([list, site]);
  if (props.getProperty('CONFIG') === text) return;
  fsCommit_([fsSet_('config/admins', { emails: list }), fsSet_('config/site', site)]);
  props.setProperty('CONFIG', text);
}

function head_(t) {
  var p = t.id.split('-'), day = 'PETKNRL'.charAt(new Date(Date.UTC(p[0], p[1] - 1, p[2])).getUTCDay());
  return ' ' + day + ' ' + t.key + ' ' + (t.cancelled ? '-------- ' + t.reason : hours_(t).replace('–', '-') + (t.title ? ' ' + t.title : ''));
}

// Переписывает только колонки, которые изменились. Прошедшие даты и другие колонки не трогает.
function mirror_(trainings, props) {
  var was = JSON.parse(props.getProperty('MIRROR') || '{}'), now = {}, todo = [];
  trainings.forEach(function (t) {
    now[t.key] = hash_(JSON.stringify([head_(t), t.names, t.struck, t.notes]));
    if (now[t.key] !== was[t.key]) todo.push(t);
  });
  if (!todo.length) return;
  var book = SpreadsheetApp.openById(prop_('ORIGINAL_SHEET_ID')), columns = findColumns_(book), months = {};
  todo.forEach(function (t) { if (!columns[t.key]) (months[t.id.slice(0, 7)] = months[t.id.slice(0, 7)] || []).push(t); });
  Object.keys(months).sort().forEach(function (m) { addColumns_(book, m, months[m]); });
  if (Object.keys(months).length) columns = findColumns_(book);
  todo.forEach(function (t) {
    var c = columns[t.key];
    if (!c) throw new Error('В таблице нет колонки ' + t.key);
    writeColumn_(c, t);
    was[t.key] = now[t.key];
  });
  SpreadsheetApp.flush();
  Object.keys(was).forEach(function (k) { if (!now[k]) delete was[k]; });
  props.setProperty('MIRROR', JSON.stringify(was));
}

function findColumns_(book) {
  var out = {};
  book.getSheets().slice(0, SHEETS_TO_SCAN).forEach(function (sheet) {
    parsed_(sheet).forEach(function (c) { if (!out[c.key]) { c.sheet = sheet; out[c.key] = c; } });
  });
  return out;
}

function writeColumn_(c, t) {
  var head = c.firstRow - 1, n = c.struck.length, cells = c.sheet.getRange(c.firstRow, c.col, n, 1);
  var names = t.names.slice(0, n), lines = t.struck.slice(0, n), active = active_(t).length;
  if (active > n) names[n - 1] = '+ ' + (active - n + 1); // строк в таблице меньше, чем людей: полный список на сайте
  while (names.length < n) { names.push(''); lines.push(false); }
  cells.getMergedRanges().forEach(function (m) { m.breakApart(); });
  cells.setValues(names.map(function (x) { return [text_(x)]; }));
  cells.setFontLines(lines.map(function (x) { return [x ? 'line-through' : 'none']; }));
  c.sheet.getRange(head, c.col, 1, 1).setValue(head_(t)).setNote(t.notes.join('\n'));
  if (head > 1) {
    var top = c.sheet.getRange(1, c.nr, 1, 1);
    if (!top.getDisplayValue()) top.setValue('Registreerimine ainult siin / Запись только здесь: ' + APP_URL);
  }
}

var MONTHS = ['Jan', 'Veebr', 'Märts', 'Aprill', 'Mai', 'Juuni', 'Juuli', 'Aug', 'Sept', 'Okt', 'Nov', 'Dets'];

// Нет листа месяца - создаёт его первым по образцу последнего. Есть - добавляет колонки после последней даты.
function addColumns_(book, month, trainings) {
  var n = trainings.length, title = MONTHS[Number(month.slice(5)) - 1] + ' ' + month.slice(2, 4), sheets = book.getSheets();
  var sheet = sheets.filter(function (s) { return norm_(s.getName()) === norm_(title); })[0], sample = null;
  (sheet ? [sheet] : sheets.slice(0, SHEETS_TO_SCAN)).forEach(function (s) {
    parsed_(s).forEach(function (t) { if (!sample || (sample.t.cancelled && !t.cancelled)) sample = { sheet: s, t: t }; });
  });
  if (!sample) throw new Error('В таблице нет колонки-образца для ' + title);
  var t = sample.t, head = t.firstRow - 1, rows = t.struck.length + 1, look = sample.sheet.getRange(head, t.col, rows, 1);
  var width = sample.sheet.getColumnWidth(t.col), created = null, col;
  try {
    if (sheet) {
      var last = Math.max.apply(null, parsed_(sheet).map(function (x) { return x.col; }));
      sheet.insertColumnsAfter(last, n);
      col = last + 1;
    } else {
      sheet = created = book.insertSheet(title, 0, { template: sample.sheet });
      col = t.nr + 1;
      if (sheet.getMaxColumns() - t.nr < n) sheet.insertColumnsAfter(sheet.getMaxColumns(), n);
      var old = sheet.getRange(head, col, sheet.getMaxRows() - head + 1, sheet.getMaxColumns() - t.nr);
      old.breakApart();
      old.clear(); // это свежая копия: прошлые имена и объявления в новый месяц не переносим
      old.clearNote();
    }
    var target = sheet.getRange(head, col, rows, n);
    look.copyTo(target, { formatOnly: true });
    target.breakApart();
    target.setFontLine('none');
    sheet.setColumnWidths(col, n, width);
    sheet.getRange(head, col, 1, n).setValues([trainings.map(head_)]);
    SpreadsheetApp.flush();
  } catch (err) {
    if (created) book.deleteSheet(created); // недоделанный лист с чужими именами не оставляем
    throw err;
  }
}

/* ---------- Сообщения: внутри приложения всегда, на почту - важные ---------- */

var MAIL = {
  et: { fresh: 'Uued treeningud', off_: 'Treening jääb ära', on_: 'Treening siiski toimub', time: 'Uus kellaaeg', note: 'Teade', subject: 'Oled põhinimekirjas', body: 'Koht vabanes, nüüd põhinimekirjas:', cant: 'Ei saa tulla? Tühista registreering siin, et järgmine saaks koha:', off: 'Need kirjad saab välja lülitada profiilis.' },
  ru: { fresh: 'Новые тренировки', off_: 'Тренировка отменена', on_: 'Тренировка всё-таки будет', time: 'Новое время', note: 'Объявление', subject: 'Вы в основном составе', body: 'Освободилось место, теперь в основном составе:', cant: 'Не сможете прийти? Отмените запись здесь, чтобы место досталось следующему:', off: 'Эти письма можно отключить в профиле.' },
  en: { fresh: 'New trainings', off_: 'Training cancelled', on_: 'The training will take place after all', time: 'New time', note: 'Announcement', subject: 'You are on the main list', body: 'A place became free, now on the main list:', cant: 'Can’t come? Cancel here so that the next person gets the place:', off: 'You can turn these emails off in your profile.' }
};

// Кому: post.inbox = { uid: [сообщения] }, post.mail = [{ to, subject, body, until }]
function put_(post, uid, item) {
  item.id = Utilities.getUuid().slice(0, 8);
  item.at = Date.now();
  (post.inbox[uid] = post.inbox[uid] || []).push(item);
}

// Помнит очередь в свойстве WAIT_<дата> и пишет тем, кто был в ней, а теперь в основном составе.
function trackQueue_(t, props, post) {
  if (t.cancelled) return;
  guard_(function () {
    var key = 'WAIT_' + t.key, raw = props.getProperty(key), list = active_(t), main = list.slice(0, t.capacity);
    var was = JSON.parse(raw || '[]'), now = JSON.stringify(list.slice(t.capacity).map(norm_));
    // Сначала запоминаем, потом пишем: лучше одно потерянное сообщение, чем одно и то же каждые 5 минут
    if (now !== (raw || '[]')) props.setProperty(key, now);
    var up = main.filter(function (n) { return was.indexOf(norm_(n)) >= 0; }), byUser = {};
    if (!up.length || t.start <= Date.now()) return;
    up.forEach(function (n) {
      var uid = t.owners[norm_(n)];
      if (uid) (byUser[uid] = byUser[uid] || []).push(n);
    });
    var uids = Object.keys(byUser), users = fsGet_(uids.map(function (u) { return 'members/' + u; }));
    uids.forEach(function (uid, i) {
      put_(post, uid, { type: 'up', start: t.start, end: t.end, text: '', names: byUser[uid] });
      var user = users[i];
      if (!user || !user.email || user.notify === false) return;
      var m = MAIL[user.lang] || MAIL.en;
      post.mail.push({ to: user.email, until: t.start, subject: m.subject + ': ' + t.key,
        body: m.body + '\n' + byUser[uid].join('\n') + '\n\n' + t.key + ', ' + hours_(t) + (t.title ? ' ' + t.title : '') +
          '\n\n' + m.cant + '\n' + APP_URL + '\n\n' + m.off });
    });
  });
}

function hours_(t) {
  return Utilities.formatDate(new Date(t.start), TZ, 'HH:mm') + '–' + Utilities.formatDate(new Date(t.end), TZ, 'HH:mm');
}

// Сравнивает даты с теми, о которых уже писали. Ждёт, пока данные не меняются два запуска подряд:
// иначе на каждую правку админа уходило бы отдельное сообщение.
function collectNews_(trainings, props) {
  var saved = JSON.parse(props.getProperty('NEWS') || 'null'), cur = {}, events = [];
  trainings.forEach(function (t) { cur[t.key] = [t.start, t.end, t.cancelled ? 1 : 0, hash_(t.notes.join('\n'))]; });
  var seen = JSON.stringify(cur), known = saved ? saved.known : cur;
  if (saved && JSON.stringify(saved.seen) === seen) {
    trainings.forEach(function (t) {
      var a = known[t.key], b = cur[t.key];
      function add(type) { events.push({ type: type, t: t }); }
      if (!a) { add('fresh'); return; }
      if (a[2] !== b[2]) add(b[2] ? 'off_' : 'on_');
      else if (!b[2] && (a[0] !== b[0] || a[1] !== b[1])) add('time');
      if (a[3] !== b[3] && b[3] && !t.cancelled) add('note');
    });
    known = cur;
  }
  var next = JSON.stringify({ known: known, seen: JSON.parse(seen) });
  if (next !== props.getProperty('NEWS')) props.setProperty('NEWS', next);
  return events;
}

// Новые даты - всем участникам, остальное - записанным на дату, вместе с очередью, и тем, кто их записал.
// Внутри приложения сообщение получают все. На почту: отмена, возврат и новое время - всегда,
// новые даты и объявления - только если человек сам включил (news). Каждому одно письмо.
function newsPost_(events, post) {
  if (!events.length) return;
  var users = fsList_('members');
  Object.keys(users).forEach(function (uid) {
    var u = users[uid], m = MAIL[u.lang] || MAIL.en, parts = [], first = '', optional = false, urgent = false, until = 0;
    var mine = [u.name].concat(u.people || []).map(norm_);
    ['off_', 'time', 'on_', 'fresh', 'note'].forEach(function (type) {
      var must = type !== 'fresh' && type !== 'note', lines = [];
      events.forEach(function (e) {
        var t = e.t, names = active_(t).filter(function (n) { return t.owners[norm_(n)] === uid || mine.indexOf(norm_(n)) >= 0; });
        if (e.type !== type || (type !== 'fresh' && !names.length)) return;
        var text = type === 'note' ? t.notes.join('\n') : t.reason;
        put_(post, uid, { type: type, start: t.start, end: t.end, text: text, names: type === 'fresh' ? [] : names });
        lines.push(type === 'note' ? t.key + ': ' + text : t.key + (t.cancelled ? ' – ' + t.reason : ', ' + hours_(t)) + (t.title ? ' ' + t.title : ''));
        until = Math.max(until, t.start);
      });
      if (!lines.length || (!must && u.news !== true)) return;
      if (must) urgent = true; else optional = true;
      first = first || m[type] + ': ' + lines[0].slice(0, 10) + (lines.length > 1 ? ' +' + (lines.length - 1) : '');
      parts.push(m[type] + ':\n' + lines.join('\n'));
    });
    if (parts.length && u.email) {
      post.mail.push({ to: u.email, until: until, later: !urgent, subject: first, body: parts.join('\n\n') + '\n\n' + APP_URL + (optional ? '\n\n' + m.off : '') });
    }
  });
}

var INBOX_SIZE = 30;

function saveInbox_(inbox) {
  var uids = Object.keys(inbox);
  if (!uids.length) return;
  var old = fsGet_(uids.map(function (u) { return 'inbox/' + u; }));
  fsCommit_(uids.map(function (uid, i) {
    return fsSet_('inbox/' + uid, { items: inbox[uid].reverse().concat(old[i] ? old[i].items : []).slice(0, INBOX_SIZE) });
  }));
}

// Что не поместилось в дневной лимит Google, ждёт в outbox/now и уходит, когда лимит обновится.
function sendMail_(list, props, full) {
  var waiting = props.getProperty('OUTBOX') === '1', left = MailApp.getRemainingDailyQuota();
  if (waiting && (full || list.length)) list = JSON.parse((fsGet_(['outbox/now'])[0] || { json: '[]' }).json).concat(list);
  else if (!list.length) return;
  var rest = [];
  list.sort(function (a, b) { return !!a.later - !!b.later; }); // отмены и очередь раньше новостей
  list.forEach(function (x) {
    if (x.until < Date.now()) return; // тренировка уже прошла
    if (left-- <= 0) { rest.push(x); return; }
    try {
      MailApp.sendEmail(x.to, x.subject, x.body, { name: 'WERUN PRANTS TEAM' });
    } catch (err) {
      console.error(err); // письмо одному не должно мешать остальным
    }
  });
  if (!rest.length && !waiting) return;
  fsCommit_([fsSet_('outbox/now', { json: JSON.stringify(rest) })]);
  if (rest.length) props.setProperty('OUTBOX', '1'); else props.deleteProperty('OUTBOX');
}

/* ---------- Письмо с событием: почта предлагает добавить тренировку в календарь ---------- */

var INVITE = {
  et: { title: 'Treening', body: 'Treeningu kalendrisse lisamiseks ava manus training.ics või kasuta linki.', link: 'Lisa Google Calendarisse', cant: 'See kiri ei registreeri sind treeningule. Registreerimine ja tühistamine:' },
  ru: { title: 'Тренировка', body: 'Чтобы добавить тренировку в календарь, откройте вложение training.ics или нажмите на ссылку.', link: 'Добавить в Google Calendar', cant: 'Это письмо не записывает на тренировку. Запись и отмена:' },
  en: { title: 'Training', body: 'To add the training to your calendar, open the attachment training.ics or use the link.', link: 'Add to Google Calendar', cant: 'This email does not sign you up for the training. Sign up or cancel here:' }
};
var MAX_INVITES = 10;    // писем на аккаунт за 6 часов
var MAIL_RESERVE = 20;   // остаток дневного лимита Google для писем об очереди и отменах

function sendInvite_(who, req) {
  if (!who.email) fail_('no_email');
  if (!/^\d{4}-\d\d-\d\d$/.test(req.id)) fail_('closed');
  var got = fsGet_(['trainings/' + req.id, 'members/' + who.uid]);
  if (!got[1]) fail_('not_member');
  var t = got[0] && training_(req.id, got[0], null);
  if (!t || t.cancelled || t.start <= Date.now()) fail_('closed');
  var cache = CacheService.getScriptCache(), sent = Number(cache.get('invite_' + who.uid) || 0);
  if (sent >= MAX_INVITES || MailApp.getRemainingDailyQuota() <= MAIL_RESERVE) fail_('mail_limit');
  cache.put('invite_' + who.uid, String(sent + 1), 21600);
  var m = INVITE.hasOwnProperty(req.lang) ? INVITE[req.lang] : INVITE.en;
  var title = 'WERUN: ' + m.title + (t.title ? ' ' + hideLinks_(t.title) : '');
  var notes = t.notes.map(hideLinks_).filter(String).concat(APP_URL).join('\n');
  var link = 'https://calendar.google.com/calendar/render?action=TEMPLATE&text=' + encodeURIComponent(title) +
    '&dates=' + utc_(t.start) + '/' + utc_(t.end) + '&details=' + encodeURIComponent(notes);
  MailApp.sendEmail(who.email, title + ', ' + t.key,
    t.key + ', ' + hours_(t) + '\n\n' + m.body + '\n\n' + m.link + ':\n' + link + '\n\n' + m.cant + '\n' + APP_URL,
    { name: 'WERUN PRANTS TEAM',
      htmlBody: '<p><b>' + html_(title) + '</b><br>' + t.key + ', ' + hours_(t) + '</p><p>' + m.body + '</p><p><a href="' + html_(link) +
        '" style="display:inline-block;padding:12px 20px;border-radius:8px;background:#0b705f;color:#fff;text-decoration:none">' + m.link + '</a></p><p>' +
        m.cant + ' <a href="' + APP_URL + '">' + APP_URL + '</a></p>',
      attachments: [Utilities.newBlob(ics_(t, title, notes), 'text/calendar; charset=utf-8; method=PUBLISH', 'training.ics')] });
}

function html_(s) { return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
function utc_(ms) { return new Date(ms).toISOString().replace(/[-:]|\.\d{3}/g, ''); }

// METHOD:PUBLISH без организатора и участников: в событии нет адреса админа, и ответы «приду / не приду» никому не уходят.
// UID у даты постоянный, а SEQUENCE растёт: повторное письмо обновляет событие, а не создаёт второе.
function ics_(t, title, notes) {
  var esc = function (s) { return s.replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/([,;])/g, '\\$1'); };
  // Строки не длиннее 75 байт; кириллица занимает 2 байта, поэтому режем по 35 знаков
  var fold = function (s) {
    return Array.from(s).reduce(function (a, ch) {
      if (a[a.length - 1].length >= 35) a.push(' ');
      a[a.length - 1] += ch;
      return a;
    }, ['']).join('\r\n');
  };
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//sunday-trainings//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'BEGIN:VEVENT',
    'UID:' + t.key + '@sunday-trainings', 'SEQUENCE:' + Math.floor(Date.now() / 60000), 'DTSTAMP:' + utc_(Date.now()),
    'DTSTART:' + utc_(t.start), 'DTEND:' + utc_(t.end), 'SUMMARY:' + esc(title), 'DESCRIPTION:' + esc(notes),
    'STATUS:CONFIRMED', 'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:' + esc(title), 'TRIGGER:-PT2H', 'END:VALARM',
    'END:VEVENT', 'END:VCALENDAR'].map(fold).join('\r\n') + '\r\n';
}

/* ---------- Firestore с правами владельца скрипта ---------- */

function fs_(method, path, body) {
  var res = UrlFetchApp.fetch('https://firestore.googleapis.com/v1/' + fsRoot_() + path, {
    method: method, contentType: 'application/json', payload: body ? JSON.stringify(body) : undefined, muteHttpExceptions: true,
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken(), 'x-goog-user-project': prop_('FIREBASE_PROJECT_ID') }
  });
  if (res.getResponseCode() !== 200) throw new Error('Firestore ' + res.getResponseCode() + ': ' + res.getContentText().slice(0, 300));
  return JSON.parse(res.getContentText());
}
function fsRoot_() { return 'projects/' + prop_('FIREBASE_PROJECT_ID') + '/databases/(default)/documents'; }

function enc_(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return { integerValue: String(Math.round(v)) };
  if (typeof v === 'string') return { stringValue: v };
  if (v.time) return { timestampValue: v.time };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(enc_) } };
  var f = {};
  Object.keys(v).forEach(function (k) { f[k] = enc_(v[k]); });
  return { mapValue: { fields: f } };
}
// Время остаётся строкой вида 2027-01-03T10:00:00.123456Z, приведённой к одной длине, чтобы её можно было сравнивать
function dec_(v) {
  if ('mapValue' in v) return decAll_(v.mapValue.fields);
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(dec_);
  if ('integerValue' in v) return Number(v.integerValue);
  if ('timestampValue' in v) {
    var p = v.timestampValue.replace('Z', '').split('.');
    return p[0] + '.' + ((p[1] || '') + '000000000').slice(0, 9);
  }
  if ('nullValue' in v) return null;
  return v[Object.keys(v)[0]];
}
function decAll_(fields) {
  var out = {};
  Object.keys(fields || {}).forEach(function (k) { out[k] = dec_(fields[k]); });
  return out;
}

// Несколько документов сразу, в том же порядке; нет документа - null
function fsGet_(paths) {
  if (!paths.length) return [];
  var by = {}, root = fsRoot_() + '/';
  fs_('post', ':batchGet', { documents: paths.map(function (p) { return root + p; }) }).forEach(function (r) {
    if (r.found) by[r.found.name.slice(root.length)] = decAll_(r.found.fields);
  });
  return paths.map(function (p) { return by[p] || null; });
}
function fsQuery_(collection, field, after) {
  return fs_('post', ':runQuery', { structuredQuery: { from: [{ collectionId: collection }],
    where: { fieldFilter: { field: { fieldPath: field }, op: 'GREATER_THAN', value: enc_(after) } } } })
    .filter(function (r) { return r.document; })
    .map(function (r) { return { id: r.document.name.split('/').pop(), data: decAll_(r.document.fields) }; });
}
// Вся коллекция: { id: данные }
function fsList_(collection) {
  var out = {}, page = '';
  do {
    var data = fs_('get', '/' + collection + '?pageSize=300' + (page ? '&pageToken=' + encodeURIComponent(page) : ''));
    (data.documents || []).forEach(function (d) { out[d.name.split('/').pop()] = decAll_(d.fields); });
    page = data.nextPageToken;
  } while (page);
  return out;
}
function fsSet_(path, data) { return { update: { name: fsRoot_() + '/' + path, fields: enc_(data).mapValue.fields } }; }
// Меняет только названные поля и только если документ есть
function fsUpdate_(path, data) {
  var w = fsSet_(path, data);
  w.updateMask = { fieldPaths: Object.keys(data) };
  w.currentDocument = { exists: true };
  return w;
}
function fsCommit_(writes) { if (writes.length) fs_('post', ':commit', { writes: writes }); }

/* ---------- Чтение таблицы: где какая колонка, и перенос старых данных ---------- */

function parsed_(sh) {
  var rows = Math.min(sh.getLastRow(), 80), cols = sh.getLastColumn();
  if (!rows || !cols) return [];
  var range = sh.getRange(1, 1, rows, cols);
  return parseSheet_(range.getDisplayValues(), range.getFontLines(), sh.getSheetId());
}

function parseSheet_(v, lines, sheetId) {
  var h = -1, nr = -1;
  for (var r = 0; r < v.length && h < 0; r++) {
    for (var c = 0; c < v[r].length; c++) {
      if (v[r][c].trim().toLowerCase() === 'nr') { h = r; nr = c; break; }
    }
  }
  if (h < 0) return [];

  var last = h, waitFrom = -1;
  for (r = h + 1; r < v.length; r++) {
    if (!/\d+\s*$/.test(v[r][nr])) break;
    if (waitFrom < 0 && /ootelist/i.test(v[r][nr])) waitFrom = r;
    last = r;
  }
  if (last === h) return [];
  var capacity = waitFrom < 0 ? last - h : waitFrom - h - 1;

  // Объявления: текст в колонках без даты, справа от номеров. Они видны всем, а рядом бывают
  // и списки имён на другие события. Поэтому из колонки с заголовком берём только заголовок,
  // а колонку без заголовка, где заполнено больше 3 ячеек, считаем списком и пропускаем.
  var notes = [];
  for (c = nr + 1; c < v[h].length; c++) {
    if (DATE_RE.test(v[h][c])) continue;
    var filled = v.slice(h + 1).filter(function (row) { return row[c].trim(); }).length;
    var until = v[h][c].trim() ? h + 1 : filled > 3 ? h : v.length;
    for (r = h; r < until; r++) {
      var text = v[r][c].trim();
      if (text.length > 10 && lines[r][c] !== 'line-through') notes.push(text);
    }
  }

  var out = [];
  for (c = nr + 1; c < v[h].length; c++) {
    var head = v[h][c], d = head.match(DATE_RE), tm = head.match(TIME_RE);
    if (!d) continue;
    var names = [], struck = [];
    for (r = h + 1; r <= last; r++) {
      names.push(v[r][c].trim());
      struck.push(lines[r][c] === 'line-through');
    }
    // Отмена: «ei toimu» в колонке или заголовке, либо «---» вместо времени, тогда текст в первой ячейке любой.
    // Текст может стоять и в заголовке после «---»: так отменяет страница, чтобы не трогать имена.
    var dashes = tm ? null : head.match(/-{3,}([\s\S]*)$/), filledIn = names.filter(String);
    var off = dashes && dashes[1].trim() || names.filter(function (n) { return /ei\s+toimu/i.test(n); })[0] || (/ei\s+toimu/i.test(head) ? 'TRENNI EI TOIMU' : '');
    // Причину видят все, поэтому ячейка считается текстом, только если она в колонке одна: иначе это имена
    if (!off && dashes) off = filledIn.length === 1 ? filledIn[0] : 'TRENNI EI TOIMU';
    var cancelled = !!off;
    if (!tm && !cancelled) continue; // дата есть, времени ещё нет
    var day = pad_(d[1]) + '.' + pad_(d[2]) + '.' + d[3];
    out.push({
      key: day, sheetId: sheetId, nr: nr + 1, col: c + 1, firstRow: h + 2, capacity: capacity,
      start: time_(day, tm ? pad_(tm[1]) + ':' + tm[2] : '00:00'),
      end: time_(day, tm ? pad_(tm[3]) + ':' + tm[4] : '23:59'),
      title: tm ? head.slice(head.indexOf(tm[0]) + tm[0].length).trim() : '',
      cancelled: cancelled, reason: off, struck: struck,
      rows: names.map(function (n, i) { return { name: cancelled && (n === off || /ei\s+toimu/i.test(n)) ? '' : n, off: struck[i] }; }), notes: notes
    });
  }
  return out;
}

function pad_(s) { return ('0' + s).slice(-2); }
function time_(day, hm) { return Utilities.parseDate(day + ' ' + hm, TZ, 'dd.MM.yyyy HH:mm').getTime(); }
function norm_(s) { return String(s).toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').trim(); }

// Один раз: профили из старых документов и все будущие даты из таблицы. Старые документы не удаляет.
// Прежние записи с сайта (signups) не берём: они делались на тестовой копии таблицы. Январские удаляем.
function migrate_(props) {
  var now = Date.now(), writes = [], users = {}, faces = {};
  var docs = fsList_('users');
  Object.keys(docs).forEach(function (uid) { if (uid.charAt(0) !== '_') users[uid] = JSON.parse(docs[uid].json); });
  faces = docs._faces ? JSON.parse(docs._faces.json) : {};

  Object.keys(users).forEach(function (uid) {
    var u = users[uid];
    writes.push(fsSet_('members/' + uid, { name: u.name, people: (u.people || []).slice(0, 5), email: u.email || '', lang: u.lang || 'et',
      notify: u.notify !== false, news: false, seen: now, joined: u.joined || now }));
  });
  writes.push(fsSet_('faces/all', faces));
  var old = fsGet_(['signups/current'])[0], kept = old && JSON.parse(old.json);
  if (kept) {
    Object.keys(kept).forEach(function (day) { if (/\.01\.2027$/.test(day)) delete kept[day]; });
    writes.push(fsSet_('signups/current', { json: JSON.stringify(kept) }));
  }

  fsCommit_(writes);
  // Служебные свойства остались от прошлой таблицы
  props.getKeys().forEach(function (k) { if (/^(STATE|NEWS|MIRROR|(LIST|WAIT)_\d.*)$/.test(k)) props.deleteProperty(k); });
  importSheet_(props, null);
  saveConfig_(props);
  props.setProperty('DB_READY', new Date(now).toISOString());
}

/* ---------- Из таблицы в базу, только чтение таблицы ---------- */

// Люди колонки по порядку. Отменил и записался снова: остаётся действующая запись.
// Два действующих тёзки: второй получает номер.
function sheetPeople_(rows) {
  var by = {}, out = [];
  [false, true].forEach(function (off) {
    rows.forEach(function (r, i) {
      if (!r.name || r.off !== off) return;
      var name = r.name.replace(/\s+/g, ' ').slice(0, 40), key = norm_(name);
      if (by[key] && off) return;
      for (var n = 2; by[key]; n++) { name = r.name.slice(0, 35) + ' (' + n + ')'; key = norm_(name); }
      by[key] = true;
      out.push([key, name, off, i]);
    });
  });
  return out;
}

// Прошлое состояние каждой колонки хранится в базе, sheet/<дата>: редактор свойств скрипта при сохранении
// может стереть то, что скрипт записал сам. В базу идёт только разница с прошлым состоянием,
// поэтому то, что сделано на сайте, остаётся, пока это же не изменят в таблице.
function importSheet_(props, post) {
  var now = Date.now(), found = {}, saved = fsList_('sheet');
  SpreadsheetApp.openById(prop_('ORIGINAL_SHEET_ID')).getSheets().slice(0, SHEETS_TO_SCAN).forEach(function (s) {
    parsed_(s).forEach(function (t) { if (!found[dayId_(t.key)]) found[dayId_(t.key)] = t; });
  });
  Object.keys(found).forEach(function (id) {
    var t = found[id];
    if (t.end <= now) return;
    var cur = { end: t.end, people: sheetPeople_(t.rows), head: { start: t.start, end: t.end, title: hideLinks_(t.title).slice(0, 80), capacity: t.capacity,
      off: t.cancelled ? hideLinks_(t.reason).slice(0, 60) || 'TRENNI EI TOIMU' : '', notes: t.notes.map(hideLinks_).filter(String).join('\n').slice(0, 1000) } };
    var raw = saved[id] && saved[id].json, was = raw ? JSON.parse(raw) : null;
    if (t.cancelled && raw) cur.people = was.people; // имена часто стирают, чтобы написать об отмене: людей не теряем
    var text = JSON.stringify(cur);
    if (raw !== text) importColumn_(id, was, cur, now, fsSet_('sheet/' + id, { json: text }));
  });
  Object.keys(saved).forEach(function (id) {
    if (found[id]) return;
    if (JSON.parse(saved[id].json).end > now) {
      if (!post) return;
      adminUids_().forEach(function (uid) {
        put_(post, uid, { type: 'admin', start: 0, end: 0, text: id.split('-').reverse().join('.') + ': в таблице этой даты больше нет, на сайте она осталась. Если тренировки не будет, отмените её на сайте.', names: [] });
      });
    }
    fsCommit_([{ delete: fsRoot_() + '/sheet/' + id }]);
  });
}

function dayId_(key) { return key.split('.').reverse().join('-'); }

function importColumn_(id, was, cur, now, save) {
  var docs = fsGet_(['trainings/' + id, 'lists/' + id]), day = docs[0], e = docs[1] && docs[1].e || {};
  var old = {}, here = {}, set = {}, drop = [], writes = [save];
  // Прошлого состояния нет: из таблицы пришли все, у кого нет uid
  if (!was) was = { head: {}, people: Object.keys(e).filter(function (k) { return !e[k].uid; }).map(function (k) { return [k, e[k].name, e[k].off, -1]; }) };
  was.people.forEach(function (p) { old[p[0]] = p; });
  cur.people.forEach(function (p) { here[p[0]] = p; });
  cur.people.forEach(function (p, n) {
    var key = p[0], o = old[key], x = e[key];
    if (o && o[2] === p[2] && o[1] === p[1]) return;
    if (p[2]) { // зачеркнули
      if (!x) set[key] = { name: p[1], uid: '', off: true, at: { time: new Date(now + n).toISOString() } };
      else if (o && !o[2] && !x.off) set[key] = { name: x.name, uid: x.uid, off: true, at: { time: stamp_(x.at) } };
      return;
    }
    if (x && !x.off) return;
    // Исправили имя или вернули зачёркнутое в той же строке: место в очереди сохраняется
    var before = o && o[3] === p[3] ? o : was.people.filter(function (q) { return q[3] === p[3] && !q[2] && !here[q[0]]; })[0];
    var y = before && e[before[0]], keep = y && !y.uid && (before === o || !y.off);
    set[key] = { name: p[1], uid: '', off: false, at: { time: keep ? stamp_(y.at) : new Date(now + n).toISOString() } };
    if (keep && before !== o) drop.push(before[0]);
  });
  was.people.forEach(function (p) { // стёрли из таблицы; записанных через сайт это не касается
    if (!here[p[0]] && e[p[0]] && !e[p[0]].uid && drop.indexOf(p[0]) < 0) drop.push(p[0]);
  });

  if (!day) {
    var data = { taken: 0, waiting: 0 };
    Object.keys(cur.head).forEach(function (k) { data[k] = cur.head[k]; });
    writes.push(fsSet_('trainings/' + id, data));
  } else {
    var diff = {};
    Object.keys(cur.head).forEach(function (k) { if (cur.head[k] !== was.head[k] && cur.head[k] !== day[k]) diff[k] = cur.head[k]; });
    if (Object.keys(diff).length) writes.push(fsUpdate_('trainings/' + id, diff));
  }
  if (!docs[1]) writes.push(fsSet_('lists/' + id, { e: set, k: '' }));
  else if (Object.keys(set).length || drop.length) {
    // Меняем только свои поля: в эту же секунду кто-то может записаться на сайте
    var w = fsUpdate_('lists/' + id, { e: set });
    w.updateMask.fieldPaths = Object.keys(set).concat(drop).map(function (k) { return 'e.`' + k.replace(/[\\`]/g, '\\$&') + '`'; });
    writes.push(w);
  }
  fsCommit_(writes);
}

function stamp_(at) { return /Z$/.test(at) ? at : at + 'Z'; }

/* ---------- Лог изменений и подсказки, только админ ---------- */

// Действующие записи по порядку: есть имя и оно не зачёркнуто.
function active_(t) {
  return t.names.filter(function (n, i) { return n && !t.struck[i]; });
}

function stats_(t) {
  var n = active_(t).length;
  return { taken: Math.min(n, t.capacity), waiting: Math.max(0, n - t.capacity) };
}

// null, если действующей записи нет; иначе {list: 'main'|'wait', place}
function position_(t, names) {
  var want = names.map(norm_), list = active_(t);
  for (var i = 0; i < list.length; i++) {
    if (want.indexOf(norm_(list[i])) >= 0) {
      return i < t.capacity ? { list: 'main', place: i + 1 } : { list: 'wait', place: i + 1 - t.capacity };
    }
  }
  return null;
}

// Имя есть в списке, пусть даже зачёркнутое.
function listed_(t, names) {
  var want = names.map(norm_);
  return t.names.some(function (n) { return n && want.indexOf(norm_(n)) >= 0; });
}

// Что изменилось с прошлого запуска, глазами админа: сообщение в приложении, не письмо
function watch_(trainings, props, post) {
  var me = adminNames_(props), first = props.getProperty('STATE') === null, old = JSON.parse(props.getProperty('STATE') || '{}');
  var msgs = [], state = {};
  trainings.forEach(function (t) {
    var o = old[t.key], pos = position_(t, me);
    // seen: ваше имя уже было в списке. Если запись отменена, заново не записываем.
    var seen = listed_(t, me) || !!(o && o.seen);
    if (signupOn_() && props.getProperty('FEATURE_AUTO_REGISTER') === 'true') {
      var done = autoRegister_(t, me, pos, seen);
      if (done) {
        msgs.push(t.key + ': ' + done);
        pos = position_(t, me);
        seen = true;
        if (o) o.main = true; // чтобы не сообщить об этом же второй раз
      }
    }
    var s = stats_(t), free = t.capacity - s.taken;
    if (!first) describeChanges_(t, o, pos, free, s.waiting, msgs);
    state[t.key] = { free: free, main: !!(pos && pos.list === 'main'), seen: seen, cancelled: t.cancelled, notes: hash_(t.notes.join('\n')) };
  });
  props.setProperty('STATE', JSON.stringify(state));
  if (msgs.length) adminUids_().forEach(function (uid) {
    msgs.forEach(function (text) { put_(post, uid, { type: 'admin', start: 0, end: 0, text: text, names: [] }); });
  });
}

function adminUids_() {
  var users = fsList_('members'), list = admins_();
  return Object.keys(users).filter(function (uid) { return list.indexOf(users[uid].email.toLowerCase()) >= 0; });
}

// Участник, на которого записывает автозапись: владелец скрипта
function adminUid_() {
  var users = fsList_('members'), mail = Session.getEffectiveUser().getEmail().toLowerCase();
  return Object.keys(users).filter(function (uid) { return users[uid].email.toLowerCase() === mail; })[0] || '';
}

// Короткий отпечаток текста: одно свойство скрипта вмещает не больше 9 КБ.
function hash_(s) {
  var h = 0;
  for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return s ? s.length + ':' + h : '';
}

// Об отмене, времени и объявлениях админ и так получает общее сообщение, если записан
function describeChanges_(t, o, pos, free, waiting, msgs) {
  if (!o || t.cancelled) return;
  if (!(pos && pos.list === 'main') && free > o.free) {
    msgs.push(t.key + ': освободилось место, свободно ' + free + (waiting ? ', в очереди ' + waiting : ''));
  }
}

// Прошлый список каждой тренировки хранится в свойстве LIST_<дата>, пока она не закончится.
function updateLog_(trainings, props) {
  var first = false, now = new Date(Date.now()), rows = [], save = {};
  trainings.forEach(function (t) {
    var key = 'LIST_' + t.key, raw = props.getProperty(key), old = raw && JSON.parse(raw);
    var snap = {
      end: t.end, cancelled: t.cancelled, notes: t.notes.join('\n').slice(0, 1000),
      active: active_(t).map(clip_),
      struck: t.names.filter(function (n, i) { return n && t.struck[i]; }).map(clip_)
    };
    logEvents_(old, snap, first).forEach(function (e) {
      rows.push([now, text_(t.key), text_(e[0]), text_(e[1]), text_(count_(t))]);
    });
    if (JSON.stringify(snap) !== raw) save[key] = JSON.stringify(snap);
  });

  var book = logBook_(props);
  if (rows.length) {
    var log = book.getSheetByName('Лог');
    log.insertRowsBefore(2, rows.length); // новые сверху
    log.getRange(2, 1, rows.length, 5).setValues(rows);
    log.getRange(2, 1, rows.length, 1).setNumberFormat('dd.MM.yyyy HH:mm');
  }
  var view = [['Тренировка', 'Записано', 'Статус']].concat(trainings.map(function (t) {
    var free = t.capacity - stats_(t).taken;
    return [text_(t.key), text_(count_(t)), t.cancelled ? 'отменена' : free ? 'свободно ' + free : 'мест нет'];
  }));
  var overview = book.getSheetByName('Обзор');
  overview.clearContents();
  overview.getRange(1, 1, view.length, 3).setValues(view);

  // Запоминаем только после записи: если она не удалась, изменения попадут в лог в следующий раз.
  Object.keys(save).forEach(function (k) { props.setProperty(k, save[k]); });
  props.getKeys().forEach(function (k) {
    if (k.indexOf('LIST_') === 0 && JSON.parse(props.getProperty(k)).end < now.getTime()) props.deleteProperty(k);
  });
}

function clip_(s) { return s.slice(0, 60); }

// Сравнивает по именам, а не по строкам: перестановка строк изменением не считается.
function logEvents_(old, cur, first) {
  if (!old) return [[first ? 'начало наблюдения' : 'открыта запись', '']];
  var out = [], names = {};
  if (cur.cancelled !== old.cancelled) out.push([cur.cancelled ? 'тренировка отменена' : 'тренировка снова в силе', '']);
  function num(list, k) { return list.filter(function (n) { return norm_(n) === k; }).length; }
  old.active.concat(cur.active).forEach(function (n) { names[norm_(n)] = n; });
  Object.keys(names).forEach(function (k) {
    var was = num(old.active, k), is = num(cur.active, k);
    if (is > was) out.push(['запись', names[k]]);
    if (is < was) out.push([num(cur.struck, k) > num(old.struck, k) ? 'отмена' : 'имя стёрто', names[k]]);
  });
  if (cur.notes !== old.notes) out.push([cur.notes ? 'объявление' : 'объявление убрано', cur.notes]);
  return out;
}

// «14/16», с очередью «16/16 +3»
function count_(t) {
  if (t.cancelled) return '';
  var s = stats_(t);
  return s.taken + '/' + t.capacity + (s.waiting ? ' +' + s.waiting : '');
}

// Апостроф = обычный текст: «14/16» не станет датой, а имя вида «=...» не выполнится как формула.
function text_(s) { return s ? "'" + s : ''; }

function logBook_(props) {
  var id = props.getProperty('LOG_SPREADSHEET_ID');
  if (id && id === prop_('ORIGINAL_SHEET_ID')) throw new Error('LOG_SPREADSHEET_ID не должен указывать на общую таблицу');
  if (id) return SpreadsheetApp.openById(id);
  var book = SpreadsheetApp.create('Тренировки: лог изменений');
  book.setSpreadsheetTimeZone(TZ);
  book.getSheets()[0].setName('Обзор').setFrozenRows(1);
  var log = book.insertSheet('Лог');
  log.getRange(1, 1, 1, 5).setValues([['Замечено', 'Тренировка', 'Событие', 'Имя или текст', 'Записано']]);
  log.setFrozenRows(1);
  props.setProperty('LOG_SPREADSHEET_ID', book.getId());
  return book;
}

/* ---------- Автозапись, только админ ---------- */

function adminNames_(props) {
  var extra = (props.getProperty('ADMIN_ALIASES') || '').split(',');
  return [props.getProperty('ADMIN_NAME') || ''].concat(extra)
    .map(function (s) { return s.trim(); }).filter(String);
}

// Записывает админа в конец списка, как это сделал бы он сам: место определяет время сервера.
function autoRegister_(t, me, pos, seen) {
  if (!me.length || t.cancelled || pos || seen) return null;
  if (t.start - Date.now() < AUTO_CUTOFF_HOURS * 3600000) return null;
  var uid = adminUid_(), key = norm_(me[0]), path = 'e.`' + key + '`', e = {};
  e[key] = { name: me[0], uid: uid, off: false };
  var w = fsUpdate_('lists/' + t.id, { e: e, k: key });
  w.updateMask.fieldPaths = [path, 'k'];
  w.updateTransforms = [{ fieldPath: path + '.at', setToServerValue: 'REQUEST_TIME' }];
  fsCommit_([w]);
  var at = active_(t).length;
  t.names.splice(at, 0, me[0]);
  t.struck.splice(at, 0, false);
  if (uid) t.owners[key] = uid;
  var p = position_(t, me);
  return p.list === 'main' ? 'автозапись: вы в основном составе, место ' + p.place
    : 'автозапись: вы в очереди, номер ' + p.place;
}
