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
 * doGet (публичный адрес) только читает. Записывает лишь autoRegister_,
 * которую запускает таймер в вашем аккаунте.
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
    out = { ok: true, trainings: trainings.map(function (t) { return publicView_(t, name); }) };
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
    capacity: t.capacity, taken: s.taken, waiting: s.waiting, notes: t.notes,
    me: name ? position_(t, [name]) : null
  };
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
  sheets.forEach(function (sh) {
    var rows = Math.min(sh.getLastRow(), 80), cols = sh.getLastColumn();
    if (!rows || !cols) return;
    var range = sh.getRange(1, 1, rows, cols);
    all = all.concat(parseSheet_(range.getDisplayValues(), range.getFontLines(), sh.getSheetId()));
  });
  return all.filter(function (t) { return t.end > now; })
    .sort(function (a, b) { return a.start - b.start; });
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

  // Объявления: текст в колонках без даты, справа от номеров.
  var notes = [];
  for (c = nr + 1; c < v[h].length; c++) {
    if (DATE_RE.test(v[h][c])) continue;
    for (r = h; r < v.length; r++) {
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
    var cancelled = names.some(function (n) { return /ei\s+toimu/i.test(n); }) || /ei\s+toimu/i.test(head);
    if (!tm && !cancelled) continue; // дата есть, времени ещё нет
    var day = pad_(d[1]) + '.' + pad_(d[2]) + '.' + d[3];
    out.push({
      key: day, sheetId: sheetId, col: c + 1, firstRow: h + 2, capacity: capacity,
      start: time_(day, tm ? pad_(tm[1]) + ':' + tm[2] : '00:00'),
      end: time_(day, tm ? pad_(tm[3]) + ':' + tm[4] : '23:59'),
      title: tm ? head.slice(head.indexOf(tm[0]) + tm[0].length).trim() : '',
      cancelled: cancelled, names: cancelled ? [] : names, struck: struck, notes: notes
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
}

function tick() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;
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
        cancelled: t.cancelled, notes: t.notes.join('\n') };
    });

    props.setProperty('STATE', JSON.stringify(state));
    if (msgs.length) {
      MailApp.sendEmail(Session.getEffectiveUser().getEmail(), 'Тренировки: ' + msgs[0].split('\n')[0].slice(0, 90),
        msgs.join('\n\n') + '\n\nhttps://docs.google.com/spreadsheets/d/' + spreadsheetId_());
    }
  } finally {
    lock.releaseLock();
  }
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
  if (notes && notes !== o.notes) msgs.push(t.key + ': новое объявление\n' + notes);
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
  var to = 0;
  t.names.forEach(function (n, i) { if (n) to = i + 1; });
  if (to >= t.names.length) return null; // строки в таблице закончились

  var sheet = SpreadsheetApp.openById(spreadsheetId_()).getSheets()
    .filter(function (s) { return s.getSheetId() === t.sheetId; })[0];
  var range = sheet.getRange(t.firstRow, t.col, t.names.length, 1);
  // Перечитываем прямо перед записью: если список изменился, ждём следующего запуска.
  var fresh = range.getDisplayValues().map(function (r) { return r[0].trim(); });
  if (fresh.join('\n') !== t.names.join('\n')) return null;

  range.getCell(to + 1, 1).setValue(me[0]).setFontLine('none');
  SpreadsheetApp.flush();
  t.names[to] = me[0];
  t.struck[to] = false;
  var p = position_(t, me);
  return p.list === 'main' ? 'автозапись: вы в основном составе, место ' + p.place
    : 'автозапись: вы в очереди, номер ' + p.place;
}
