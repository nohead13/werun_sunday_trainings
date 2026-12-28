/**
 * Воскресные тренировки: чтение таблицы, письма админу, автозапись админа.
 *
 * Настройки: Project Settings -> Script Properties
 *   SPREADSHEET_ID         ID таблицы (обязательно; в код и репозиторий не вписывать)
 *   ADMIN_NAME             имя, под которым вы записываетесь; без него автозапись не работает
 *   ADMIN_ALIASES          другие варианты вашего имени через запятую (необязательно)
 *   FEATURE_AUTO_REGISTER  true = автозапись включена; всё остальное = выключена
 *
 * Правило таблицы: отменённая запись не удаляется, а зачёркивается.
 * Зачёркнутые не считаются; основной состав - первые 16 незачёркнутых по порядку.
 *
 * doGet (публичный адрес) только читает. В общую таблицу пишут autoRegister_ (таймер)
 * и doPost (запись участников; вход через Google, доступ по коду или приглашению,
 * включается свойством FEATURE_WEB_SIGNUP). Лог изменений с именами лежит
 * в отдельной таблице на вашем Диске (LOG_SPREADSHEET_ID, создаётся сама).
 */
var TZ = 'Europe/Tallinn';
var SHEETS_TO_SCAN = 3;       // новые месяцы стоят первыми
var AUTO_CUTOFF_HOURS = 3;    // за столько часов до начала автозапись останавливается
var DATE_RE = /(\d{1,2})\.(\d{1,2})\.(\d{4})/;
var TIME_RE = /(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})/;

/* ---------- Публичный API, только чтение ---------- */

function doGet(e) {
  var name = String((e && e.parameter && e.parameter.name) || '').slice(0, 80);
  var out;
  try {
    var trainings = loadCached_();
    // Когда есть вход, проверять чужие имена без него нельзя
    if (signupOn_()) name = '';
    out = { ok: true, signup: signupOn_(), trainings: trainings.map(function (t) { return publicView_(t, name); }) };
  } catch (err) {
    console.error(err);
    out = { ok: false };
  }
  return ContentService.createTextOutput(JSON.stringify(out))
    .setMimeType(ContentService.MimeType.JSON);
}

function loadCached_() {
  var cache = CacheService.getScriptCache();
  var hit = cache.get('trainings');
  if (hit) return JSON.parse(hit);
  var data = readTrainings_();
  cache.put('trainings', JSON.stringify(data), 60);
  return data;
}

// Имена участников наружу не отдаём, только количество и место того, кто спросил.
function publicView_(t, name) {
  var s = stats_(t);
  return {
    key: t.key, start: t.start, end: t.end, title: t.title, cancelled: t.cancelled,
    reason: t.cancelled ? hideLinks_(t.reason || '') : '',
    capacity: t.capacity, taken: s.taken, waiting: s.waiting, notes: t.notes.map(hideLinks_).filter(String),
    me: name ? position_(t, [name]) : null
  };
}

// Объявления видны всем, а ссылка на таблицу может давать право её править.
function hideLinks_(s) {
  return s.replace(/(https?:\/\/)?(docs|drive|sheets)\.google\.com\/\S*/gi, '').split(prop_('SPREADSHEET_ID') || '\n\n\n').join('').trim();
}

/* ---------- Запись участников: вход через Google ---------- */

var MAX_PEOPLE = 6; // вместе с самим участником
var MAX_ROWS = 12;  // строк на аккаунт за тренировку: отменённые строки остаются, а место в таблице не бесконечно

// Тело запроса: JSON {token, action, ...}. Ответ всегда одной формы: профиль и тренировки.
function doPost(e) {
  var out, edited = null;
  try {
    var req = JSON.parse(e.postData.contents), who = verify_(req.token), uid = who.uid;
    // Просто открыли страницу: всё нужное из базы читаем одним заходом
    var got = req.action === 'me' ? dbGetAll_(['users/' + uid, 'signups/current', 'users/_faces']) : null;
    var user = got ? got[0] : dbGet_('users/' + uid);
    if (req.action === 'join') user = join_(uid, user, req);
    else if (req.action !== 'me') {
      if (!user) fail_('not_member');
      if (req.action === 'profile') user = saveProfile_(who, user, req);
      else if (req.action === 'signup') signup_(uid, user, req);
      else if (req.action === 'cancel') cancel_(uid, req);
      else if (req.action === 'calendar') sendInvite_(who, req);
      else if (req.action === 'dates' || req.action === 'edit') {
        if (!isAdmin_(who)) fail_('not_admin');
        if (req.action === 'dates') addDates_(req); else edited = editDate_(req);
      } else fail_('error');
    }
    if (user) user = saveContact_(who, user, req.lang);
    out = memberView_(uid, user, got && got.slice(1));
    out.admin = !!user && isAdmin_(who);
    if (edited) out.noMail = withoutMail_(edited.key, edited.names);
  } catch (err) {
    if (!err.code) console.error(err);
    out = { ok: false, error: err.code || 'error', name: err.who || '' };
  }
  return ContentService.createTextOutput(JSON.stringify(out))
    .setMimeType(ContentService.MimeType.JSON);
}

function fail_(code, who) {
  var err = new Error(code);
  err.code = code; err.who = who;
  throw err;
}

function prop_(k) { return PropertiesService.getScriptProperties().getProperty(k) || ''; }
function signupOn_() { return prop_('FEATURE_WEB_SIGNUP') === 'true'; }

// Подлинность токена проверяет сам Firebase; возвращает постоянный ID пользователя.
function verify_(token) {
  if (!token || typeof token !== 'string') fail_('auth');
  var res = UrlFetchApp.fetch('https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' + prop_('FIREBASE_API_KEY'),
    { method: 'post', contentType: 'application/json', payload: JSON.stringify({ idToken: token }), muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) fail_('auth');
  var u = (JSON.parse(res.getContentText()).users || [])[0];
  var google = u && (u.providerUserInfo || []).some(function (p) { return p.providerId === 'google.com'; });
  if (!google || u.disabled) fail_('auth');
  var photo = /^https:\/\/lh3\.googleusercontent\.com\/[\w\/=.-]+$/.test(u.photoUrl || '') ? u.photoUrl : '';
  return { uid: u.localId, photo: photo, email: u.emailVerified ? String(u.email || '').toLowerCase() : '' };
}

// Админ: аккаунт, в котором работает скрипт, и адреса из ADMIN_EMAILS через запятую.
function isAdmin_(who) {
  var list = (prop_('ADMIN_EMAILS') + ',' + Session.getEffectiveUser().getEmail()).toLowerCase().split(',')
    .map(function (s) { return s.trim(); });
  return !!who.email && list.indexOf(who.email) >= 0;
}

// Имя попадает в таблицу, поэтому только буквы, пробел, точка, дефис и апостроф.
function cleanName_(s) {
  var n = String(s || '').replace(/\s+/g, ' ').trim();
  if (n.length < 2 || n.length > 40 || !/^\p{L}[\p{L}\p{M} .'’-]*$/u.test(n) || /ei\s+toimu/i.test(n)) fail_('bad_name', n.slice(0, 40));
  return n;
}

function join_(uid, user, req) {
  if (user) return user;
  var name = cleanName_(req.name), cache = CacheService.getScriptCache(), tries = Number(cache.get('join_' + uid) || 0);
  if (tries >= 10) fail_('too_many_tries');
  var code = prop_('GROUP_CODE'), by = '';
  if (req.ref && /^[a-f0-9]{32}$/.test(req.ref)) by = (dbGet_('refs/' + req.ref) || {}).uid || '';
  // GROUP_CODE не задан = войти может любой с аккаунтом Google
  if (code && !by && norm_(req.code || '') !== norm_(code)) {
    cache.put('join_' + uid, String(tries + 1), 3600);
    fail_('bad_code');
  }
  user = { name: name, people: [], ref: Utilities.getUuid().replace(/-/g, ''), invitedBy: by || (code ? 'code' : 'open'), joined: Date.now() };
  dbSet_('refs/' + user.ref, { uid: uid });
  dbSet_('users/' + uid, user);
  return user;
}

function saveProfile_(who, user, req) {
  var all = [req.name].concat(Array.isArray(req.people) ? req.people : []).map(cleanName_);
  if (all.length > MAX_PEOPLE) fail_('too_many');
  all.forEach(function (n, i) {
    if (all.map(norm_).indexOf(norm_(n)) !== i) fail_('name_taken', n);
  });
  user.name = all[0];
  user.people = all.slice(1);
  if (typeof req.notify === 'boolean') user.notify = req.notify;
  if (typeof req.news === 'boolean') user.news = req.news;
  if (typeof req.photo === 'boolean') user.photo = req.photo ? who.photo : ''; // адрес берём у Google, а не со страницы
  dbSet_('users/' + who.uid, user);
  saveFace_(who.uid, user);
  return user;
}

// Адрес и язык для писем. Все письма отключены - адрес не храним.
function saveContact_(who, user, lang) {
  var email = who.email; // нужен и при отключённых письмах: об отмене и новом времени пишем всем записанным
  lang = MAIL.hasOwnProperty(lang) ? lang : user.lang || 'en';
  if (user.email === email && user.lang === lang) return user;
  user.email = email;
  user.lang = lang;
  dbSet_('users/' + who.uid, user);
  return user;
}

// Фото тех, кто сам его выбрал: {uid: {name, url}}. Один документ на всех, чтобы не читать каждый профиль.
function saveFace_(uid, user) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) fail_('busy');
  try {
    var faces = dbGet_('users/_faces') || {}, face = user.photo ? { name: norm_(user.name), url: user.photo } : undefined;
    if (JSON.stringify(faces[uid]) === JSON.stringify(face)) return;
    if (face) faces[uid] = face; else delete faces[uid];
    dbSet_('users/_faces', faces);
  } finally {
    lock.releaseLock();
  }
}

// Выполняет fn(тренировка, владельцы) под блокировкой, на свежих данных таблицы.
// Владельцы: {дата: {имя: uid}} - кто кого записал через страницу.
function withTraining_(key, fn) {
  if (!signupOn_()) fail_('signup_off');
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) fail_('busy');
  try {
    var t = readTrainings_().filter(function (x) { return x.key === key; })[0];
    if (!t || t.cancelled || t.start <= Date.now()) fail_('closed');
    var owners = dbGet_('signups/current') || {};
    Object.keys(owners).forEach(function (k) { if (time_(k, '23:59') < Date.now()) delete owners[k]; });
    owners[key] = owners[key] || {};
    fn(t, owners);
  } finally {
    CacheService.getScriptCache().remove('trainings');
    lock.releaseLock();
  }
}

function signup_(uid, user, req) {
  var mine = [user.name].concat(user.people), want = (Array.isArray(req.names) ? req.names : []).map(norm_);
  var names = mine.filter(function (n) { return want.indexOf(norm_(n)) >= 0; });
  if (!names.length || names.length !== want.length) fail_('error');
  withTraining_(req.key, function (t, owners) {
    var own = owners[t.key], active = active_(t).map(norm_);
    names.forEach(function (n) { if (active.indexOf(norm_(n)) >= 0) fail_('name_taken', n); });
    var already = active.filter(function (n) { return own[n] === uid; }).length;
    if (already + names.length > MAX_PEOPLE) fail_('too_many');
    var used = own['#' + uid] || 0; // «#» в именах невозможен, с именем не совпадёт
    if (used + names.length > MAX_ROWS) fail_('too_many_changes');
    // Сначала владелец, потом таблица: иначе при сбое осталась бы запись, которую нельзя отменить.
    var before = JSON.stringify(owners);
    names.forEach(function (n) { own[norm_(n)] = uid; });
    own['#' + uid] = used + names.length;
    dbSet_('signups/current', owners);
    var problem = appendNames_(t, names);
    if (problem) {
      dbSet_('signups/current', JSON.parse(before));
      fail_(problem);
    }
    trackQueue_(t, owners);
  });
}

// Зачёркивает одно имя. Только то, которое этот же участник записал через страницу.
function cancel_(uid, req) {
  var name = norm_(req.name || '');
  withTraining_(req.key, function (t, owners) {
    if (owners[t.key][name] !== uid) fail_('not_yours');
    var row = -1;
    t.names.forEach(function (n, i) { if (row < 0 && n && !t.struck[i] && norm_(n) === name) row = i; });
    if (row >= 0) {
      var range = column_(t);
      if (!unchanged_(range, t)) fail_('busy');
      range.getCell(row + 1, 1).setFontLine('line-through');
      SpreadsheetApp.flush();
      t.struck[row] = true;
    }
    delete owners[t.key][name];
    dbSet_('signups/current', owners);
    trackQueue_(t, owners);
  });
}

// mine - свои: те, кто в профиле участника, и те, кого он записал.
// names - все действующие записи по порядку; их видят только вошедшие участники.
function memberView_(uid, user, got) {
  var out = { ok: true, signup: signupOn_(), member: !!user, needCode: !!prop_('GROUP_CODE') };
  if (user) out.profile = { name: user.name, people: user.people, ref: user.ref, max: MAX_PEOPLE, photo: !!user.photo, notify: user.notify !== false, news: user.news !== false };
  if (user && !got) got = dbGetAll_(['signups/current', 'users/_faces']);
  var owners = user && got[0] || {}, faces = user && got[1] || {};
  out.trainings = loadCached_().map(function (t) {
    var v = publicView_(t, ''), own = owners[t.key] || {};
    var mine = user ? [user.name].concat(user.people).map(norm_) : [];
    v.mine = !user ? [] : active_(t).map(function (n, i) {
      return { name: n, own: own[norm_(n)] === uid, list: i < t.capacity ? 'main' : 'wait',
        place: i < t.capacity ? i + 1 : i + 1 - t.capacity };
    }).filter(function (p) { return p.own || mine.indexOf(norm_(p.name)) >= 0; });
    if (user) {
      v.names = active_(t);
      // фото только у записи, которую человек сделал сам на своё имя; ключ - номер в names
      v.photos = {};
      v.names.forEach(function (n, i) {
        var face = faces[own[norm_(n)]];
        if (face && face.name === norm_(n)) v.photos[i] = face.url;
      });
      // отменившие: зачёркнуты и ниже заново не записаны
      var now = v.names.map(norm_), seen = {};
      v.gone = t.names.filter(function (n, i) {
        var k = norm_(n);
        if (!n || !t.struck[i] || now.indexOf(k) >= 0 || seen[k]) return false;
        return seen[k] = true;
      });
    }
    return v;
  });
  return out;
}

/* ---------- Письмо тому, кто перешёл из очереди в основной состав ---------- */

var APP_URL = 'https://werun-prants-team.web.app';
var MAIL = {
  et: { fresh: 'Uued treeningud', off_: 'Treening jääb ära', on_: 'Treening siiski toimub', time: 'Uus kellaaeg', note: 'Teade', subject: 'Oled põhinimekirjas', body: 'Koht vabanes, nüüd põhinimekirjas:', cant: 'Ei saa tulla? Tühista registreering siin, et järgmine saaks koha:', off: 'Need kirjad saab välja lülitada profiilis.' },
  ru: { fresh: 'Новые тренировки', off_: 'Тренировка отменена', on_: 'Тренировка всё-таки будет', time: 'Новое время', note: 'Объявление', subject: 'Вы в основном составе', body: 'Освободилось место, теперь в основном составе:', cant: 'Не сможете прийти? Отмените запись здесь, чтобы место досталось следующему:', off: 'Эти письма можно отключить в профиле.' },
  en: { fresh: 'New trainings', off_: 'Training cancelled', on_: 'The training will take place after all', time: 'New time', note: 'Announcement', subject: 'You are on the main list', body: 'A place became free, now on the main list:', cant: 'Can’t come? Cancel here so that the next person gets the place:', off: 'You can turn these emails off in your profile.' }
};

// Помнит очередь в свойстве WAIT_<дата> и пишет тем, кто был в ней, а теперь в основном составе.
// Вызывать под блокировкой. Сбой здесь не должен мешать записи и отмене.
function trackQueue_(t, owners) {
  if (t.cancelled) return;
  try {
    var props = PropertiesService.getScriptProperties(), key = 'WAIT_' + t.key, raw = props.getProperty(key);
    var list = active_(t), main = list.slice(0, t.capacity), mainKeys = main.map(norm_);
    var wait = list.slice(t.capacity).map(norm_).filter(function (n) { return mainKeys.indexOf(n) < 0; });
    var was = JSON.parse(raw || '[]'), now = JSON.stringify(wait);
    // Сначала запоминаем, потом пишем: при сбое лучше одно потерянное письмо, чем одно и то же каждые 5 минут
    if (now !== (raw || '[]')) props.setProperty(key, now);
    var up = main.filter(function (n) { return was.indexOf(norm_(n)) >= 0; });
    if (!up.length || t.start <= Date.now()) return;
    var own = (owners || dbGet_('signups/current') || {})[t.key] || {}, byUser = {};
    up.forEach(function (n) {
      var uid = own[norm_(n)];
      if (typeof uid === 'string') (byUser[uid] = byUser[uid] || []).push(n);
    });
    Object.keys(byUser).forEach(function (uid) { mailPromoted_(t, uid, byUser[uid]); });
  } catch (err) {
    console.error(err);
  }
}

function mailPromoted_(t, uid, names) {
  try {
    var user = dbGet_('users/' + uid);
    if (!user || !user.email || user.notify === false) return;
    var m = MAIL[user.lang] || MAIL.en;
    MailApp.sendEmail(user.email, m.subject + ': ' + t.key,
      m.body + '\n' + names.join('\n') + '\n\n' + t.key + ', ' + hours_(t) + (t.title ? ' ' + t.title : '') +
      '\n\n' + m.cant + '\n' + APP_URL + '\n\n' + m.off, { name: 'WERUN PRANTS TEAM' });
  } catch (err) {
    console.error(err); // письмо одному не должно мешать остальным
  }
}

/* ---------- Письма о новых датах и изменениях ---------- */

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
  var t = readTrainings_().filter(function (x) { return x.key === req.key; })[0];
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

function hours_(t) {
  return Utilities.formatDate(new Date(t.start), TZ, 'HH:mm') + '–' + Utilities.formatDate(new Date(t.end), TZ, 'HH:mm');
}

// Сравнивает даты с теми, о которых уже писали. Ждёт, пока таблица не меняется два запуска подряд:
// иначе на каждую правку админа уходило бы отдельное письмо. Возвращает события, письма шлёт sendNews_.
function collectNews_(trainings, props) {
  var saved = JSON.parse(props.getProperty('NEWS') || 'null'), cur = {}, events = [];
  trainings.forEach(function (t) { cur[t.key] = [t.start, t.end, t.cancelled ? 1 : 0, hash_(t.notes.join('\n'))]; });
  var known = saved ? saved.known : cur;
  var stable = saved && JSON.stringify(saved.seen) === JSON.stringify(cur);
  if (stable) {
    trainings.forEach(function (t) {
      var a = known[t.key], b = cur[t.key];
      var ev = { key: t.key, line: t.key + (t.cancelled ? ' – ' + hideLinks_(t.reason || '') : ', ' + hours_(t)) + (t.title ? ' ' + t.title : ''), names: namesOn_(t, props) };
      function add(type, line) { events.push({ type: type, key: ev.key, line: line || ev.line, names: ev.names }); }
      if (!a) { add('fresh'); return; }
      if (a[2] !== b[2]) add(b[2] ? 'off_' : 'on_');
      else if (!b[2] && (a[0] !== b[0] || a[1] !== b[1])) add('time');
      var text = t.notes.map(hideLinks_).filter(String).join('\n');
      if (a[3] !== b[3] && text && !t.cancelled) add('note', text);
    });
    // дата, пропавшая с листа, остаётся известной, пока не пройдёт
    Object.keys(known).forEach(function (k) { if (!cur[k] && time_(k, '23:59') > Date.now()) cur[k] = known[k]; });
    known = cur;
  }
  var seen = {};
  trainings.forEach(function (t) { seen[t.key] = [t.start, t.end, t.cancelled ? 1 : 0, hash_(t.notes.join('\n'))]; });
  var next = JSON.stringify({ known: known, seen: seen });
  if (next !== props.getProperty('NEWS')) props.setProperty('NEWS', next);
  return events;
}

// Кто записан, вместе с очередью. У отменённой тренировки берём имена, оставшиеся в колонке,
// и последний список из лога: при отмене руками текст пишут поверх имён.
function listOn_(t, props) {
  if (!t.cancelled) return active_(t);
  var old = JSON.parse(props.getProperty('LIST_' + t.key) || 'null'), seen = {};
  return t.kept.concat(old ? old.active : []).filter(function (n) {
    var k = norm_(n);
    return seen[k] ? false : seen[k] = true;
  });
}
function namesOn_(t, props) { return listOn_(t, props).map(norm_); }

// Чьё это имя: записал со своего аккаунта или указал в профиле себя либо своего человека
function owns_(uid, user, own, name) {
  return own[name] === uid || [user.name].concat(user.people).map(norm_).indexOf(name) >= 0;
}

// Кому письмо не дойдёт: имя вписано только в таблицу или адреса ещё нет. Показываем админу.
function withoutMail_(key, names) {
  try {
    var own = (dbGet_('signups/current') || {})[key] || {}, users = dbList_('users');
    return names.filter(function (n) {
      return !Object.keys(users).some(function (uid) {
        return uid.charAt(0) !== '_' && users[uid].email && owns_(uid, users[uid], own, norm_(n));
      });
    });
  } catch (err) {
    console.error(err); // изменение уже записано, ошибкой его не показываем
    return names;
  }
}

// Новые даты - всем участникам, объявления - записанным на эту дату; их можно отключить (news).
// Отмена, возврат и новое время - всем записанным всегда. Каждому одно письмо.
function sendNews_(events) {
  if (!events.length) return;
  var owners = dbGet_('signups/current') || {}, users = dbList_('users'), left = MailApp.getRemainingDailyQuota() - 5, missed = 0;
  Object.keys(users).forEach(function (uid) {
    var u = users[uid];
    if (uid.charAt(0) === '_' || !u.email) return;
    var optional = false, m = MAIL[u.lang] || MAIL.en, parts = [], first = '';
    ['off_', 'time', 'on_', 'fresh', 'note'].forEach(function (type) {
      var lines = [], must = type !== 'fresh' && type !== 'note';
      if (!must && u.news === false) return;
      events.forEach(function (e) {
        var own = owners[e.key] || {};
        var concerns = type === 'fresh' || e.names.some(function (n) { return owns_(uid, u, own, n); });
        if (e.type === type && concerns && lines.indexOf(e.line) < 0) lines.push(e.line);
      });
      if (!lines.length) return;
      if (!must) optional = true;
      first = first || m[type] + (type === 'note' ? '' : ': ' + lines[0].slice(0, 10) + (lines.length > 1 ? ' +' + (lines.length - 1) : ''));
      parts.push(m[type] + ':\n' + lines.join('\n'));
    });
    if (!parts.length) return;
    if (left-- <= 0) { missed++; return; }
    try {
      MailApp.sendEmail(u.email, first, parts.join('\n\n') + '\n\n' + APP_URL + (optional ? '\n\n' + m.off : ''), { name: 'WERUN PRANTS TEAM' });
    } catch (err) {
      console.error(err);
    }
  });
  if (missed) console.error('Дневной лимит писем Google исчерпан, не отправлено: ' + missed);
}

/* ---------- Новые даты, только админ ---------- */

var MONTHS = ['Jan', 'Veebr', 'Märts', 'Aprill', 'Mai', 'Juuni', 'Juuli', 'Aug', 'Sept', 'Okt', 'Nov', 'Dets'];
var MAX_DATES = 15;

// req.month: '2027-01', req.dates: [{date: '2027-01-03', from: '15:30', to: '16:45'}]
// или без тренировки: {date: '2027-01-10', off: 'TRENNI EI TOIMU'}
function isTime_(from, to) {
  var hm = /^([01]\d|2[0-3]):[0-5]\d$/;
  return hm.test(from) && hm.test(to) && from < to;
}
function offText_(s) {
  s = s.replace(/\s+/g, ' ').trim();
  // дату и время в тексте таблица приняла бы за заголовок тренировки
  if (s.length > 60 || !/\p{L}{2}/u.test(s) || TIME_RE.test(s) || DATE_RE.test(s)) fail_('bad_text');
  return s;
}

function checkDates_(req) {
  var list = Array.isArray(req.dates) ? req.dates : [], seen = {};
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(req.month) || !list.length || list.length > MAX_DATES) fail_('bad_date');
  return list.map(function (d) {
    var m = /^(\d{4}-\d{2})-(\d{2})$/.exec(d.date);
    var off = typeof d.off === 'string' ? offText_(d.off) : null;
    if (!m || m[1] !== req.month || (off === null && !isTime_(d.from, d.to))) fail_('bad_date', String(d.date).slice(0, 10));
    var y = Number(m[1].slice(0, 4)), mon = Number(m[1].slice(5)), day = new Date(Date.UTC(y, mon - 1, Number(m[2])));
    var key = m[2] + '.' + pad_(mon) + '.' + y;
    if (day.getUTCMonth() !== mon - 1 || time_(key, off === null ? d.from : '23:59') <= Date.now()) fail_('bad_date', key);
    if (seen[key]) fail_('date_exists', key);
    seen[key] = true;
    return { key: key, off: off, head: ' ' + 'PETKNRL'.charAt(day.getUTCDay()) + ' ' + key + ' ' + (off === null ? d.from + '-' + d.to : '--------') };
  }).sort(function (a, b) { return a.key < b.key ? -1 : 1; });
}

// Нет листа месяца - создаёт его первым по образцу последнего. Есть - добавляет колонки после последней даты.
function addDates_(req) {
  if (!signupOn_()) fail_('signup_off');
  var dates = checkDates_(req), n = dates.length;
  var title = MONTHS[Number(req.month.slice(5)) - 1] + ' ' + req.month.slice(2, 4);
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) fail_('busy');
  try {
    var book = SpreadsheetApp.openById(spreadsheetId_()), sheets = book.getSheets();
    var sheet = sheets.filter(function (s) { return norm_(s.getName()) === norm_(title); })[0], all = [], sample = null;
    sheets.slice(0, SHEETS_TO_SCAN).concat(sheet || []).forEach(function (s) {
      var list = parsed_(s);
      all = all.concat(list);
      // образец: обычная (не отменённая) колонка; для существующего месяца - с его же листа
      if (!sample || s === sheet) list.forEach(function (t) { if (!t.cancelled && (!sample || sample.sheet !== s)) sample = { sheet: s, t: t }; });
    });
    dates.forEach(function (d) {
      if (all.some(function (t) { return t.key === d.key; })) fail_('date_exists', d.key);
    });
    if (!sample || (sheet && sample.sheet !== sheet)) fail_('no_sample');

    var t = sample.t, head = t.firstRow - 1, rows = t.names.length + 1, look = sample.sheet.getRange(head, t.col, rows, 1);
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
      target.setFontLine('none');
      sheet.setColumnWidths(col, n, width);
      sheet.getRange(head, col, 1, n).setValues([dates.map(function (d) { return d.head; })]);
      dates.forEach(function (d, i) {
        if (d.off === null) return;
        // как в прошлых месяцах: одна большая ячейка на все места основного состава
        sheet.getRange(head + 1, col + i, t.capacity, 1).merge().setValue(text_(d.off))
          .setHorizontalAlignment('center').setVerticalAlignment('middle').setWrap(true);
      });
      SpreadsheetApp.flush();
    } catch (err) {
      if (created) book.deleteSheet(created); // недоделанный лист с чужими именами не оставляем
      throw err;
    }
  } finally {
    CacheService.getScriptCache().remove('trainings');
    lock.releaseLock();
  }
}

// Меняет одну дату: {key, from, to} - новое время или снова будет, {key, off: 'текст'} - отмена.
// Пишет только в заголовок колонки, записанные остаются на местах.
function editDate_(req) {
  if (!signupOn_()) fail_('signup_off');
  var off = typeof req.off === 'string' ? offText_(req.off) : null;
  if (off === null && !isTime_(req.from, req.to)) fail_('bad_date');
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) fail_('busy');
  try {
    var t = readTrainings_().filter(function (x) { return x.key === req.key; })[0];
    if (!t || (!t.cancelled && t.start <= Date.now())) fail_('closed');
    if (off === null && time_(t.key, req.from) <= Date.now()) fail_('bad_date', t.key);
    var range = column_(t), cell = range.offset(-1, 0, 1, 1), head = cell.getDisplayValue(), d = head.match(DATE_RE);
    // колонку могли сдвинуть, пока мы читали
    if (!d || pad_(d[1]) + '.' + pad_(d[2]) + '.' + d[3] !== t.key) fail_('busy');
    var props = PropertiesService.getScriptProperties(), saved = 'HEAD_' + t.key;
    var day = head.slice(0, d.index + d[0].length), hours = req.from + '-' + req.to, next;
    if (off !== null) {
      if (!t.cancelled) props.setProperty(saved, head); // чтобы вернуть название, если тренировка всё-таки будет
      next = day + ' -------- ' + off;
    } else if (!t.cancelled) next = head.replace(TIME_RE, hours);
    else {
      var was = props.getProperty(saved) || '';
      next = TIME_RE.test(was) ? was.replace(TIME_RE, hours) : day + ' ' + hours;
    }
    if (t.cancelled) clearReason_(range, t);
    cell.setValue(next);
    SpreadsheetApp.flush();
    if (off === null) props.deleteProperty(saved);
    return { key: t.key, names: listOn_(t, props) };
  } finally {
    CacheService.getScriptCache().remove('trainings');
    lock.releaseLock();
  }
}

// Убирает «TRENNI EI TOIMU» из самой колонки: там он стоит у дат, созданных без тренировки, и у отменённых вручную.
function clearReason_(range, t) {
  var values = range.getDisplayValues().map(function (r) { return r[0].trim(); }), one = values.filter(String).length === 1;
  values.forEach(function (v, i) {
    if (!v || !(/ei\s+toimu/i.test(v) || (one && v === t.reason))) return;
    var cell = range.getCell(i + 1, 1);
    cell.getMergedRanges().forEach(function (m) { m.breakApart(); });
    cell.setValue('');
  });
}

/* ---------- Firestore: доступ только у скрипта, правила базы закрыты для всех ---------- */

function dbRequest_(path, options) {
  options.headers = { Authorization: 'Bearer ' + ScriptApp.getOAuthToken(), 'x-goog-user-project': prop_('FIREBASE_PROJECT_ID') };
  options.muteHttpExceptions = true;
  options.url = 'https://firestore.googleapis.com/v1/projects/' + prop_('FIREBASE_PROJECT_ID') + '/databases/(default)/documents/' + path;
  return options;
}

function db_(path, options) {
  var r = dbRequest_(path, options), url = r.url;
  delete r.url;
  return UrlFetchApp.fetch(url, r);
}

function dbGet_(path) { return dbValue_(db_(path, { method: 'get' })); }

// Несколько документов одновременно: столько же времени, сколько один
function dbGetAll_(paths) {
  return UrlFetchApp.fetchAll(paths.map(function (p) { return dbRequest_(p, { method: 'get' }); })).map(dbValue_);
}

function dbValue_(res) {
  var code = res.getResponseCode();
  if (code === 404) return null;
  if (code !== 200) throw new Error('Firestore ' + code + ': ' + res.getContentText().slice(0, 300));
  return JSON.parse(JSON.parse(res.getContentText()).fields.json.stringValue);
}

// Все документы коллекции: {id: значение}
function dbList_(name) {
  var out = {}, page = '';
  do {
    var res = db_(name + '?pageSize=300' + (page ? '&pageToken=' + encodeURIComponent(page) : ''), { method: 'get' });
    if (res.getResponseCode() !== 200) throw new Error('Firestore ' + res.getResponseCode() + ': ' + res.getContentText().slice(0, 300));
    var data = JSON.parse(res.getContentText());
    (data.documents || []).forEach(function (d) { out[d.name.split('/').pop()] = JSON.parse(d.fields.json.stringValue); });
    page = data.nextPageToken;
  } while (page);
  return out;
}

function dbSet_(path, value) {
  var res = db_(path, { method: 'patch', contentType: 'application/json',
    payload: JSON.stringify({ fields: { json: { stringValue: JSON.stringify(value) } } }) });
  if (res.getResponseCode() !== 200) throw new Error('Firestore ' + res.getResponseCode() + ': ' + res.getContentText().slice(0, 300));
}

/* ---------- Чтение таблицы ---------- */

function spreadsheetId_() {
  var id = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');
  if (!id) throw new Error('Не задано свойство SPREADSHEET_ID в Script Properties');
  return id;
}

function readTrainings_() {
  var sheets = SpreadsheetApp.openById(spreadsheetId_()).getSheets().slice(0, SHEETS_TO_SCAN);
  var now = Date.now(), all = [];
  sheets.forEach(function (sh) { all = all.concat(parsed_(sh)); });
  return all.filter(function (t) { return t.end > now; })
    .sort(function (a, b) { return a.start - b.start; });
}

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
      cancelled: cancelled, reason: off, names: cancelled ? [] : names, struck: struck,
      kept: !cancelled ? [] : names.filter(function (n, i) { return n && !struck[i] && n !== off && !/ei\s+toimu/i.test(n); }), notes: notes
    });
  }
  return out;
}

function pad_(s) { return ('0' + s).slice(-2); }
function time_(day, hm) { return Utilities.parseDate(day + ' ' + hm, TZ, 'dd.MM.yyyy HH:mm').getTime(); }
function norm_(s) { return String(s).toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').trim(); }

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

/* ---------- Таймер: каждые 5 минут ---------- */

function setup() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'tick') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('tick').timeBased().everyMinutes(5).create();
  tick();
  console.log('Лог изменений: https://docs.google.com/spreadsheets/d/' +
    PropertiesService.getScriptProperties().getProperty('LOG_SPREADSHEET_ID'));
}

function tick() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;
  var news = [];
  try {
    var props = PropertiesService.getScriptProperties();
    var me = adminNames_(props);
    var first = props.getProperty('STATE') === null;
    var old = JSON.parse(props.getProperty('STATE') || '{}');
    var trainings = readTrainings_(), msgs = [], state = {};

    trainings.forEach(function (t) {
      var o = old[t.key], pos = position_(t, me);
      // seen: ваше имя уже было в списке. Если оно зачёркнуто или стёрто, это отмена, заново не пишем.
      var seen = listed_(t, me) || !!(o && o.seen);
      if (props.getProperty('FEATURE_AUTO_REGISTER') === 'true') {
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
      state[t.key] = { free: free, main: !!(pos && pos.list === 'main'), seen: seen,
        cancelled: t.cancelled, notes: hash_(t.notes.join('\n')) };
    });
    // Дата пропала с листа (например, испортили заголовок): помним её, пока не пройдёт.
    Object.keys(old).forEach(function (k) {
      if (!state[k] && time_(k, '23:59') > Date.now()) state[k] = old[k];
    });

    props.setProperty('STATE', JSON.stringify(state));
    trainings.forEach(function (t) { trackQueue_(t); });
    props.getKeys().forEach(function (k) {
      if (k.indexOf('WAIT_') === 0 && time_(k.slice(5), '23:59') < Date.now()) props.deleteProperty(k);
    });
    try {
      updateLog_(trainings, props, first);
    } catch (err) {
      console.error(err); // сбой лога не должен мешать письмам
    }
    news = collectNews_(trainings, props);
    if (msgs.length) {
      MailApp.sendEmail(Session.getEffectiveUser().getEmail(), 'Тренировки: ' + msgs[0].split('\n')[0].slice(0, 90),
        msgs.join('\n\n') + '\n\nhttps://docs.google.com/spreadsheets/d/' + spreadsheetId_());
    }
  } finally {
    lock.releaseLock();
  }
  sendNews_(news); // после блокировки: много писем не должны задерживать чью-то запись
}

// Короткий отпечаток текста: одно свойство скрипта вмещает не больше 9 КБ.
function hash_(s) {
  var h = 0;
  for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return s ? s.length + ':' + h : '';
}

function describeChanges_(t, o, pos, free, waiting, msgs) {
  var notes = t.notes.join('\n'), inMain = !!(pos && pos.list === 'main');
  if (!o) {
    msgs.push(t.key + ': открыта запись, свободно ' + free + ' из ' + t.capacity + (notes ? '\n' + notes : ''));
    return;
  }
  if (t.cancelled) { if (!o.cancelled) msgs.push(t.key + ': тренировка отменена'); return; }
  if (inMain && !o.main && o.seen) msgs.push(t.key + ': вы в основном составе');
  if (!inMain && free > o.free) {
    msgs.push(t.key + ': освободилось место, свободно ' + free + (waiting ? ', в очереди ' + waiting : ''));
  }
  if (notes && hash_(notes) !== o.notes) msgs.push(t.key + ': новое объявление\n' + notes);
}

/* ---------- Лог изменений, только админ ---------- */

// Прошлый список каждой тренировки хранится в свойстве LIST_<дата>, пока она не закончится.
function updateLog_(trainings, props, first) {
  var now = new Date(Date.now()), rows = [], save = {};
  trainings.forEach(function (t) {
    var key = 'LIST_' + t.key, raw = props.getProperty(key), old = raw && JSON.parse(raw);
    var snap = {
      end: t.end, cancelled: t.cancelled, notes: t.notes.join('\n').slice(0, 1000),
      // у отменённой тренировки список не читается, поэтому помним прежний
      active: t.cancelled ? (old ? old.active : []) : active_(t).map(clip_),
      struck: t.cancelled ? (old ? old.struck : []) : t.names.filter(function (n, i) { return n && t.struck[i]; }).map(clip_)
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
  if (id && id === spreadsheetId_()) throw new Error('LOG_SPREADSHEET_ID не должен указывать на общую таблицу');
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

/**
 * Дописывает ваше имя в строку сразу после последней занятой, как это делают все.
 * Поэтому очередь не обходит: место определяется порядком строк. Чужие ячейки
 * и зачёркнутые записи не трогает.
 */
function autoRegister_(t, me, pos, seen) {
  if (!me.length || t.cancelled || pos || seen) return null;
  if (t.start - Date.now() < AUTO_CUTOFF_HOURS * 3600000) return null;
  if (appendNames_(t, [me[0]])) return null;
  var p = position_(t, me);
  return p.list === 'main' ? 'автозапись: вы в основном составе, место ' + p.place
    : 'автозапись: вы в очереди, номер ' + p.place;
}

/* ---------- Запись в общую таблицу ---------- */

// Высота по struck: у отменённой тренировки names пуст
function column_(t) {
  var sheet = SpreadsheetApp.openById(spreadsheetId_()).getSheets()
    .filter(function (s) { return s.getSheetId() === t.sheetId; })[0];
  return sheet.getRange(t.firstRow, t.col, t.struck.length, 1);
}

// Перечитываем прямо перед записью: люди правят таблицу и руками.
function unchanged_(range, t) {
  return range.getDisplayValues().map(function (r) { return r[0].trim(); }).join('\n') === t.names.join('\n');
}

// Дописывает имена подряд после последней занятой строки. Возвращает '' или код ошибки.
function appendNames_(t, names) {
  var to = 0;
  t.names.forEach(function (n, i) { if (n) to = i + 1; });
  if (to + names.length > t.names.length) return 'full'; // строки в таблице закончились
  var range = column_(t);
  if (!unchanged_(range, t)) return 'busy';
  names.forEach(function (n, i) {
    range.getCell(to + i + 1, 1).setValue(n).setFontLine('none');
    t.names[to + i] = n;
    t.struck[to + i] = false;
  });
  SpreadsheetApp.flush();
  return '';
}
