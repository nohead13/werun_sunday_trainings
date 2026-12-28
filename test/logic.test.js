// Имитация таблицы и сервисов Google. Запуск: node test/logic.test.js
// make(n) создаёт лист с n записями, X(i) зачёркивает строку i, at(i) читает имя в строке i.
const fs=require('fs'),vm=require('vm'),A=require('assert');
let struck=new Set();const line=(i,j)=>struck.has(i+','+j)?'line-through':'none';let now=Date.UTC(2026,11,22,10), grid, mails=[], props={};
class D extends Date{static now(){return now}}
const sheet={getLastRow:()=>grid.length,getLastColumn:()=>grid[0].length,getSheetId:()=>7,
 getRange:(r,c,n,m)=>({getDisplayValues:()=>grid.slice(r-1,r-1+n).map(x=>x.slice(c-1,c-1+m)),
  getFontLines:()=>grid.slice(r-1,r-1+n).map((x,i)=>x.slice(c-1,c-1+m).map((_,j)=>line(r-1+i,c-1+j))),getCell:(i,j)=>({setFontLine:()=>struck.add((r+i-2)+','+(c+j-2)),setValue:v=>{grid[r+i-2][c+j-2]=v;return{setFontLine:()=>struck.delete((r+i-2)+','+(c+j-2))}}})})};
// Таблица лога: books считает созданные файлы, logRows/view - содержимое вкладок
let books=0,logFail=false,tabs={};
const tab=n=>({setName(x){tabs[x]=tabs[n];return tab(x)},setFrozenRows(){},clearContents(){tabs[n].length=0},
 insertRowsBefore:(r,k)=>tabs[n].splice(r-1,0,...Array(k).fill([])),
 getRange:(r,c,h,w)=>({setNumberFormat(){},setValues:v=>{A.equal(v.length,h);v.forEach((x,i)=>{A.equal(x.length,w);tabs[n][r-1+i]=x})}})});
const book={getId:()=>'log',setSpreadsheetTimeZone(){},getSheets:()=>[tab('Sheet1')],insertSheet:n=>{tabs[n]=[];return tab(n)},getSheetByName:tab};
const logRows=()=>tabs['Лог'].slice(1).map(r=>r.slice(1).map(x=>x.replace(/^'/,'')).join('|'));
let files=[],html='',sent=[],mailFail=false,quota=100; // письма участникам отдельно от писем админу
// Firebase: токен 'g:ID' = вход через Google; db = содержимое Firestore
let db={},cache={},dbFail=false,uuid=0;
const reply=(c,b)=>({getResponseCode:()=>c,getContentText:()=>JSON.stringify(b)});
const web=(url,o)=>{if(url.includes('accounts:lookup')){const [p,id]=JSON.parse(o.payload).idToken.split(':');
  return p==='bad'?reply(400,{}):reply(200,{users:[{localId:id,email:'u'+id+'@example.com',emailVerified:true,photoUrl:id==='2'?'https://evil.example/x.png':'https://lh3.googleusercontent.com/a/pic'+id+'=s96-c',disabled:p==='off',providerUserInfo:[{providerId:p==='mail'?'password':'google.com'}]}]})}
 const k=url.split('/documents/')[1];if(k.startsWith('users?'))return reply(200,{documents:Object.keys(db).filter(x=>x.startsWith('users/')).map(x=>({name:'p/documents/'+x,...db[x]}))});if(o.method==='patch'){if(dbFail)return reply(500,{});db[k]=JSON.parse(o.payload);return reply(200,{})}
 return db[k]?reply(200,db[k]):reply(404,{})};
const post=(token,action,x)=>JSON.parse(ctx.doPost({postData:{contents:JSON.stringify({token,action,...x})}}));
const ctx={console,UrlFetchApp:{fetch:web,fetchAll:l=>l.map(r=>web(r.url,r))},ScriptApp:{getOAuthToken:()=>'t'},JSON,Date:D,Math,String,
 SpreadsheetApp:{openById:id=>{if(id!=='log')return{getSheets:()=>[sheet]};if(logFail)throw new Error('log');return book},create:()=>{books++;tabs={Sheet1:[]};return book},flush(){}},
 CacheService:{getScriptCache:()=>({get:k=>/^(join|invite)_/.test(k)?cache[k]||null:null,put:(k,v)=>cache[k]=v,remove(){}})},
 LockService:{getScriptLock:()=>({tryLock:()=>true,releaseLock(){}})},
 PropertiesService:{getScriptProperties:()=>({getProperty:k=>k in props?props[k]:null,setProperty:(k,v)=>props[k]=v,getKeys:()=>Object.keys(props),deleteProperty:k=>{delete props[k]}})},
 MailApp:{getRemainingDailyQuota:()=>quota,sendEmail:(a,s,b,o)=>{files=o&&o.attachments||[];html=o&&o.htmlBody||'';if(mailFail)throw new Error('mail');if(a==='x')mails.push(b);else sent.push(a+'|'+s+'|'+b)}},Session:{getEffectiveUser:()=>({getEmail:()=>'x'})},
 ContentService:{MimeType:{},createTextOutput:t=>({setMimeType:()=>t})},
 Utilities:{newBlob:(text,type,name)=>({text,type,name}),formatDate:d=>new Date(+d+2*36e5).toISOString().slice(11,16),getUuid:()=>(++uuid+'').padStart(32,'0'),parseDate:s=>{const m=s.match(/\d+/g).map(Number);return new Date(Date.UTC(m[2],m[1]-1,m[0],m[3]-2,m[4]))}}};
vm.createContext(ctx);vm.runInContext(fs.readFileSync(require('path').join(__dirname,'../apps-script/Code.gs'),'utf8'),ctx);
const HEAD=' P 27.12.2026 15:30-17:30 "HO-HO-HO! WOD" Pidulik TRENN';
const X=i=>struck.add((3+i)+',2');
function make(n,extra={}){struck.clear();grid=[['','','',''],['','','SISESTA NIMI',''],['','','',''],['','nr',HEAD,'']];
 for(let i=1;i<=25;i++)grid.push(['',i==17?'OOTELIST: 17':''+i,i<=n?'P'+i:'',i==1?'На Pidulik Trenn можно надеть наряд':'']);
 for(const k in extra)grid[3+ +k][2]=extra[k];}
const at=i=>grid[3+i][2];
const reset=f=>{props={SPREADSHEET_ID:'test',ADMIN_NAME:'Test Admin'};if(f)props.FEATURE_AUTO_REGISTER='true';mails=[]};
// read-only API
make(16,{17:'Test  admin '});reset();
let o=JSON.parse(ctx.doGet({parameter:{name:'Test Admin'}}));let t=o.trainings[0];
A.equal(t.capacity,16);A.equal(t.taken,16);A.equal(t.waiting,1);A.equal(t.me.list,'wait');A.equal(t.me.place,1);A.equal(t.notes.length,1);
A(!JSON.stringify(o).includes('P1"'));A.equal(new Date(t.start).toISOString(),'2026-12-27T13:30:00.000Z');
// flag off
make(10);reset();ctx.tick();A.equal(at(11),'');
// flag on, free
make(10);reset(1);ctx.tick();A.equal(at(11),'Test Admin');
// struck by hand -> not again; row kept
X(11);ctx.tick();ctx.tick();A.equal(at(11),'Test Admin');A.equal(at(12),'');
// own fresh re-signup below the struck one is recognised
grid[15][2]='Test Admin';o=JSON.parse(ctx.doGet({parameter:{name:'test admin'}})).trainings[0];A.equal(o.taken,11);A.equal(o.me.place,11);
// deleted -> not again
make(10);reset(1);ctx.tick();grid[14][2]='';ctx.tick();A.equal(at(11),'');
// full -> queue end, then strikes promote him, nothing rewritten
make(18);reset(1);ctx.tick();A.equal(at(19),'Test Admin');mails=[];
X(5);X(6);ctx.tick();A.equal(mails.length,0);X(17);ctx.tick();A.equal(at(19),'Test Admin');A.equal(at(5),'P5');A.equal(mails.length,1);
// 16 rows used, 2 struck -> writes on row 17, is in main; residual strike cleared
make(16);X(2);X(3);X(17);reset(1);ctx.tick();A.equal(at(17),'Test Admin');o=JSON.parse(ctx.doGet({parameter:{name:'test admin'}})).trainings[0];A.equal(o.me.list,'main');A.equal(o.me.place,15);A.equal(o.taken,15);A.equal(o.waiting,0);
make(25);reset(1);ctx.tick();
make(10);reset(1);now=Date.UTC(2026,11,27,12);ctx.tick();A.equal(at(11),'');now=Date.UTC(2026,11,22,10);
// slot mail on strike, quiet when unchanged
make(16);reset();ctx.tick();A.equal(mails.length,0);X(4);ctx.tick();ctx.tick();A.equal(mails.length,1);
grid[4][3]='Принесите коврик и воду';ctx.tick();A.equal(mails.length,2);
make(0,{1:'TRENNI EI TOIMU'});reset(1);ctx.tick();A.equal(at(2),'');
// change log: baseline, sign-up, strike, erase, announcement; nothing when unchanged; one file only
const K='27.12.2026|';
make(14);reset();books=0;ctx.tick();A.deepEqual(logRows(),[K+'начало наблюдения||14/16']);
ctx.tick();A.equal(logRows().length,1);A.equal(books,1);
grid[3+15][2]='=EVIL()';ctx.tick();A.equal(logRows()[0],K+'запись|=EVIL()|15/16');A.equal(tabs['Лог'][1][3],"'=EVIL()");
X(2);ctx.tick();A.equal(logRows()[0],K+'отмена|P2|14/16');
grid[3+3][2]='';ctx.tick();A.equal(logRows()[0],K+'имя стёрто|P3|13/16');
grid[4][3]='Принесите коврик и воду';ctx.tick();A.equal(logRows()[0],K+'объявление|Принесите коврик и воду|13/16');
A.deepEqual(tabs['Обзор'].slice(1),[["'27.12.2026","'13/16",'свободно 3']]);
// moving a name to another row is not a change
let n0=logRows().length;grid[3+20][2]='P5';grid[3+5][2]='';ctx.tick();A.equal(logRows().length,n0);
// header briefly broken -> no repeated "opened", changes made meanwhile are still logged
let h=grid[3][2];grid[3][2]='?';ctx.tick();grid[3][2]=h;X(6);ctx.tick();A.equal(logRows().length,n0+1);A.equal(logRows()[0],K+'отмена|P6|12/16');
// log failure: mail still goes out, the change is logged on the next run
ctx.console={error(){},log(){}};logFail=true;X(7);mails=[];ctx.tick();A.equal(mails.length,1);logFail=false;ctx.tick();A.equal(logRows()[0],K+'отмена|P7|11/16');
// cancelled and restored: no false "erased" events
let c1=grid[4][2];n0=logRows().length;grid[4][2]='TRENNI EI TOIMU';ctx.tick();grid[4][2]=c1;ctx.tick();A.equal(logRows().length,n0+2);A.equal(logRows()[0],K+'тренировка снова в силе||11/16');
// waiting list in the count; names never reach the public API; snapshot removed after the training
make(19);reset();ctx.tick();A.equal(logRows()[0],K+'начало наблюдения||16/16 +3');A(!ctx.doGet({}).includes('P1"'));A(!ctx.doGet({}).includes('names'));
now=Date.UTC(2026,11,28);ctx.tick();A(!Object.keys(props).some(k=>k.startsWith('LIST_')));now=Date.UTC(2026,11,22,10);
// the log must never be written to the shared sheet
make(3);reset();props.LOG_SPREADSHEET_ID='test';let g=JSON.stringify(grid);ctx.tick();A.equal(JSON.stringify(grid),g);
// no admin name -> nothing written; no sheet id -> API reports an error
make(10);reset(1);delete props.ADMIN_NAME;ctx.tick();A.equal(at(11),'');
reset();delete props.SPREADSHEET_ID;ctx.console={error(){}};A.deepEqual(JSON.parse(ctx.doGet({})),{ok:false});
// date header broken for a while, own name erased -> no second "opened" mail, no repeated sign-up
make(10);reset(1);ctx.tick();mails=[];{const h=grid[3][2];grid[3+11][2]='';grid[3][2]='?';ctx.tick();grid[3][2]=h;ctx.tick();}
A.equal(at(11),'');A(!mails.join().includes('открыта запись'));
// links to the sheet never leave through announcements; long announcements fit into STATE
make(3);reset();grid[4][3]='Смотрите https://docs.google.com/spreadsheets/d/SECRET/edit#gid=0 и форму одежды';
o=ctx.doGet({});A(!o.includes('SECRET'));A(o.includes('форму одежды'));
grid[4][3]='я'.repeat(6000);ctx.tick();A(props.STATE.length<500);A(props['LIST_27.12.2026'].length<3000);
// a sign-up list for another event is not an announcement: names stay private, only its header is shown
make(3);reset();grid[3][3]='COLOR PARTY L31.01.26 17:30';for(let i=1;i<=3;i++)grid[3+i][3]='Eesnimi Perenimi '+i;
o=ctx.doGet({});A(!o.includes('Perenimi'));A(o.includes('COLOR PARTY'));
grid[3][3]='';grid[7][3]='Eesnimi Perenimi 4';A(!ctx.doGet({}).includes('Perenimi'));
// ---- web sign-up
ctx.console=console;
const D1='27.12.2026',on=()=>{reset();db={};cache={};Object.assign(props,{GROUP_CODE:'test_code',FEATURE_WEB_SIGNUP:'true'})};
const err=(r,c)=>{A.equal(r.ok,false);A.equal(r.error,c)};
const isStruck=i=>struck.has((3+i)+',2');
// access: Google only, code or invitation, name required
make(14);on();
err(post('bad:1','me'),'auth');err(post('mail:1','me'),'auth');err(post('off:1','me'),'auth');err(post('','me'),'auth');
A.equal(post('g:1','me').member,false);A(!JSON.stringify(post('g:1','me')).includes('P1"'));A.equal(post('g:1','me').admin,false);err(post('g:1','signup',{key:D1,names:['Anna']}),'not_member');
err(post('g:1','join',{name:'Anna',code:'nope'}),'bad_code');err(post('g:1','join',{name:' ',code:'test_code'}),'bad_name');
let a1=post('g:1','join',{name:' Anna  Tamm ',code:' TEST_code '});A.equal(a1.member,true);A.equal(a1.profile.name,'Anna Tamm');
let b1=post('g:2','join',{name:'Boris',ref:a1.profile.ref});A.equal(b1.member,true);A.equal(JSON.parse(db['users/2'].fields.json.stringValue).invitedBy,'1');
err(post('g:3','join',{name:'Eve',ref:'f'.repeat(32)}),'bad_code');err(post('g:3','join',{name:'Eve',ref:'../users/1'}),'bad_code');
for(let i=0;i<8;i++)post('g:3','join',{name:'Eve',code:'x'});err(post('g:3','join',{name:'Eve',code:'test_code'}),'too_many_tries');
A.equal(post('g:4','me').needCode,true);err(post('g:4','join',{name:'Eve'}),'bad_code');
// no group code set -> any Google account may join, a name is still required
delete props.GROUP_CODE;A.equal(post('g:4','me').needCode,false);err(post('g:4','join',{name:''}),'bad_name');A.equal(post('g:4','join',{name:'Eve'}).member,true);props.GROUP_CODE='test_code';
// names cannot be formulas or cancel a training
for(const n of ['=EVIL()','TRENNI EI TOIMU','A','x'.repeat(41),'12'])err(post('g:1','profile',{name:'Anna Tamm',people:[n]}),'bad_name');
err(post('g:1','profile',{name:'Anna Tamm',people:['anna tamm']}),'name_taken');
err(post('g:1','profile',{name:'Anna Tamm',people:['Pa','Pb','Pc','Pd','Pe','Pf']}),'too_many');
A.deepEqual(post('g:1','profile',{name:'Anna Tamm',people:['Peeter','Õie-Liis']}).profile.people,['Peeter','Õie-Liis']);
// three at once: two in the main list, one waiting; own people only
let r1=post('g:1','signup',{key:D1,names:['Anna Tamm','Peeter','Õie-Liis']}).trainings[0];
A.deepEqual([at(15),at(16),at(17)],['Anna Tamm','Peeter','Õie-Liis']);
A.deepEqual(r1.mine.map(p=>p.name+p.list+p.place+p.own),['Anna Tammmain15true','Peetermain16true','Õie-Liiswait1true']);
A.deepEqual(r1.names.slice(13),['P14','Anna Tamm','Peeter','Õie-Liis']);err(post('g:1','dates',{month:'2027-01',dates:[]}),'not_admin');err(post('g:1','edit',{key:D1,off:'Paus'}),'not_admin');
err(post('g:1','signup',{key:D1,names:['Peeter']}),'name_taken');err(post('g:1','signup',{key:D1,names:['P1']}),'error');
A.deepEqual(post('g:2','me').trainings[0].mine,[]);
// cancel one: only that name is struck, the waiting one moves up; others' names are protected
err(post('g:2','cancel',{key:D1,name:'Peeter'}),'not_yours');err(post('g:1','cancel',{key:D1,name:'P1'}),'not_yours');
r1=post('g:1','cancel',{key:D1,name:'Peeter'}).trainings[0];
A.equal(at(16),'Peeter');A(isStruck(16)&&!isStruck(15)&&!isStruck(17));A.deepEqual(r1.mine.map(p=>p.name+p.list),['Anna Tammmain','Õie-Liismain']);
// and sign up again below
post('g:1','signup',{key:D1,names:['Peeter']});A.equal(at(18),'Peeter');A(isStruck(16));
// a name typed by hand is shown but cannot be cancelled from the page
grid[3+19][2]='Boris';r1=post('g:2','me').trainings[0];A.equal(r1.mine[0].own,false);err(post('g:2','cancel',{key:D1,name:'Boris'}),'not_yours');
// database failure or no rows left -> sheet untouched
make(5);on();post('g:1','join',{name:'Anna',code:'test_code'});let g1=JSON.stringify(grid);
ctx.console={error(){}};dbFail=true;err(post('g:1','signup',{key:D1,names:['Anna']}),'error');dbFail=false;ctx.console=console;A.equal(JSON.stringify(grid),g1);
make(25);err(post('g:1','signup',{key:D1,names:['Anna']}),'full');A(!db['signups/current'].fields.json.stringValue.includes('anna'));
// flag off, cancelled, unknown date, already started
make(5);delete props.FEATURE_WEB_SIGNUP;err(post('g:1','signup',{key:D1,names:['Anna']}),'signup_off');A.equal(at(6),'');
props.FEATURE_WEB_SIGNUP='true';err(post('g:1','signup',{key:'01.01.2020',names:['Anna']}),'closed');
now=Date.UTC(2026,11,27,14);err(post('g:1','signup',{key:D1,names:['Anna']}),'closed');now=Date.UTC(2026,11,22,10);
make(0,{1:'TRENNI EI TOIMU'});err(post('g:1','signup',{key:D1,names:['Anna']}),'closed');
// photo: only if chosen, only from Google, only on the person's own sign-up; cancelled people listed once
make(3);on();for(const [id,name] of [['1','Anna'],['2','Boris'],['3','Karl']])post('g:'+id,'join',{name,code:'test_code'});
post('g:1','profile',{name:'Anna',people:['Peeter']});post('g:1','signup',{key:D1,names:['Anna','Peeter']});post('g:2','signup',{key:D1,names:['Boris']});
A.deepEqual(post('g:3','me').trainings[0].photos,{});
A.equal(post('g:1','profile',{name:'Anna',people:['Peeter'],photo:true}).profile.photo,true);A.equal(post('g:2','profile',{name:'Boris',photo:true}).profile.photo,false);
A.deepEqual(post('g:3','me').trainings[0].photos,{3:'https://lh3.googleusercontent.com/a/pic1=s96-c'});
A.equal(post('g:1','profile',{name:'Anna',people:['Peeter']}).profile.photo,true);
post('g:3','profile',{name:'P1',photo:true});A.equal(post('g:2','me').trainings[0].photos[0],undefined);
A(!ctx.doGet({}).includes('googleusercontent'));A.equal(post('g:9','me').trainings[0].photos,undefined);
post('g:1','cancel',{key:D1,name:'Peeter'});post('g:1','cancel',{key:D1,name:'Anna'});post('g:1','signup',{key:D1,names:['Anna']});
r1=post('g:3','me').trainings[0];A.deepEqual(r1.gone,['Peeter']);A.deepEqual(r1.names,['P1','P2','P3','Boris','Anna']);
A.deepEqual(post('g:1','profile',{name:'Anna',photo:false}).trainings[0].photos,{});
// queue: an email goes out once when a person moves into the main list
const mainMails=()=>sent.map(x=>x.split('|').slice(0,2).join('|'));
make(15);on();sent=[];for(const [id,name,lang] of [['1','Anna','ru'],['2','Boris','et'],['3','Karl','en']])post('g:'+id,'join',{name,lang,code:'test_code'});
post('g:1','profile',{name:'Anna',lang:'ru',people:['Peeter']});post('g:3','signup',{key:D1,names:['Karl']});
post('g:1','signup',{key:D1,names:['Anna','Peeter'],lang:'ru'});post('g:2','signup',{key:D1,names:['Boris'],lang:'et'});A.equal(sent.length,0);
post('g:3','cancel',{key:D1,name:'Karl',lang:'en'});A.deepEqual(mainMails(),['u1@example.com|Вы в основном составе: 27.12.2026']);
A(sent[0].includes('\nAnna\n')&&!sent[0].includes('Peeter')&&sent[0].includes('15:30–17:30'));
ctx.tick();ctx.tick();A.equal(sent.length,1);
X(3);X(4);ctx.tick();A.deepEqual(mainMails().slice(1).sort(),['u1@example.com|Вы в основном составе: 27.12.2026','u2@example.com|Oled põhinimekirjas: 27.12.2026']);ctx.tick();A.equal(sent.length,3);
A(!ctx.doGet({}).includes('@'));A(!JSON.stringify(post('g:3','me')).includes('u1@'));
// off in the profile -> no email; a mail failure does not break cancelling or repeat
make(16);on();sent=[];post('g:1','join',{name:'Anna',code:'test_code'});A.equal(post('g:1','profile',{name:'Anna',notify:false}).profile.notify,false);
post('g:1','signup',{key:D1,names:['Anna']});X(1);ctx.tick();A.equal(sent.length,0);
make(15);on();post('g:1','join',{name:'Anna',code:'test_code'});post('g:3','join',{name:'Karl',code:'test_code'});
post('g:3','signup',{key:D1,names:['Karl']});post('g:1','signup',{key:D1,names:['Anna']});mailFail=true;ctx.console={error(){},log(){}};
A.equal(post('g:3','cancel',{key:D1,name:'Karl'}).ok,true);mailFail=false;ctx.console=console;ctx.tick();A.equal(sent.length,0);
// moved up by hand-written entries: nobody to write to; past dates are forgotten
make(17);reset();ctx.tick();X(1);ctx.tick();A.equal(sent.length,0);now=Date.UTC(2026,11,28);ctx.tick();A(!Object.keys(props).some(k=>k.startsWith('WAIT_')));now=Date.UTC(2026,11,22,10);
// news: new dates to everyone, changes only to those signed up, one email, only once the sheet has settled
const HEAD2=' P 03.01.2027 15:30-16:45',news=()=>sent.map(x=>x.split('|').slice(0,2).join('|')).sort();
const second=()=>{grid.forEach((row,i)=>{row[4]=i===3?HEAD2:''})};
make(2);on();sent=[];for(const [id,name,lang] of [['1','Anna','ru'],['2','Boris','et'],['3','Karl','en']])post('g:'+id,'join',{name,lang,code:'test_code'});
post('g:3','profile',{name:'Karl',lang:'en',news:false,photo:true});post('g:1','signup',{key:D1,names:['Anna'],lang:'ru'});
ctx.tick();ctx.tick();ctx.tick();A.equal(sent.length,0);
second();ctx.tick();A.equal(sent.length,0);ctx.tick();A.deepEqual(news(),['u1@example.com|Новые тренировки: 03.01.2027','u2@example.com|Uued treeningud: 03.01.2027']);
A(sent[0].includes('03.01.2027, 15:30–16:45'));ctx.tick();ctx.tick();A.equal(sent.length,2);
// header broken and repaired: nothing is sent again
grid[3][4]='?';ctx.tick();ctx.tick();ctx.tick();grid[3][4]=HEAD2;ctx.tick();ctx.tick();ctx.tick();A.equal(sent.length,2);
// new time and announcement in one email, only to Anna; links to the sheet are cut out
sent=[];grid[3][2]=HEAD.replace('15:30','16:00');ctx.tick();grid[4][3]='Принесите коврик https://docs.google.com/spreadsheets/d/SECRET';ctx.tick();A.equal(sent.length,0);ctx.tick();
A.deepEqual(news(),['u1@example.com|Новое время: 27.12.2026']);A(sent[0].includes('16:00–17:30')&&sent[0].includes('Принесите коврик')&&!sent[0].includes('SECRET'));
// cancelled although the names are overwritten, then on again
sent=[];{const p=grid[4][2];grid[4][2]='TRENNI EI TOIMU';ctx.tick();ctx.tick();ctx.tick();A.deepEqual(news(),['u1@example.com|Тренировка отменена: 27.12.2026']);grid[4][2]=p;ctx.tick();ctx.tick();A.deepEqual(news(),['u1@example.com|Тренировка всё-таки будет: 27.12.2026','u1@example.com|Тренировка отменена: 27.12.2026']);}
// Google's daily limit: no crash, no repeats
sent=[];quota=6;ctx.console={error(){},log(){}};grid.forEach((row,i)=>{row[5]=i===3?' P 10.01.2027 15:30-16:45':''});ctx.tick();ctx.tick();ctx.tick();A.equal(sent.length,1);quota=100;ctx.console=console;
// cancelled in the header, minutes after the last sign-up: everyone on the list is told, waiting list and switched-off news included;
// announcements stay optional; names without an address are listed for the admin
make(15);on();sent=[];for(const [id,name] of [['1','Anna'],['2','Boris'],['3','Karl'],['4','Olga']])post('g:'+id,'join',{name,lang:'ru',code:'test_code'});
post('g:2','profile',{name:'Boris',lang:'ru',notify:false,news:false});ctx.tick();ctx.tick();
post('g:1','signup',{key:D1,names:['Anna'],lang:'ru'});post('g:2','signup',{key:D1,names:['Boris'],lang:'ru'});post('g:3','signup',{key:D1,names:['Karl'],lang:'ru'});post('g:3','cancel',{key:D1,name:'Karl',lang:'ru'});
let bare=ctx.withoutMail_(D1,ctx.readTrainings_()[0].names.filter(n=>n&&n!=='Karl'));A.equal(bare.length,15);A(!bare.includes('Anna')&&!bare.includes('Boris'));
grid[3][2]=' P 27.12.2026 -------- Koolivaheaeg';A.equal(ctx.listOn_(ctx.readTrainings_()[0],{getProperty:()=>null}).length,17);
ctx.tick();ctx.tick();ctx.tick();A.deepEqual(news(),['u1@example.com|Тренировка отменена: 27.12.2026','u2@example.com|Тренировка отменена: 27.12.2026']);
A(sent[0].includes('Koolivaheaeg')&&!sent[0].includes('отключить')&&!sent[0].includes('P1'));
sent=[];grid[3][2]=HEAD.replace('15:30','16:00');ctx.tick();ctx.tick();ctx.tick();A.equal(sent.length,2);
sent=[];grid[4][3]='Принесите коврик, пожалуйста';ctx.tick();ctx.tick();ctx.tick();A.deepEqual(news(),['u1@example.com|Объявление']);
A(!JSON.stringify(ctx.doGet({parameter:{}})).includes('kept'));
// with login on, the public API no longer answers "is this person coming?"
make(5);on();A.equal(JSON.parse(ctx.doGet({parameter:{name:'P1'}})).trainings[0].me,null);
// someone removed from the profile can still be cancelled
post('g:1','join',{name:'Anna',code:'test_code'});post('g:1','profile',{name:'Anna',people:['Peeter']});
post('g:1','signup',{key:D1,names:['Peeter']});r1=post('g:1','profile',{name:'Anna',people:[]}).trainings[0];A.equal(r1.mine[0].name,'Peeter');
post('g:1','cancel',{key:D1,name:'Peeter'});A(isStruck(6));
// database fails after the strike -> repeating the cancel finishes it and strikes nothing else
post('g:1','signup',{key:D1,names:['Anna']});ctx.console={error(){}};dbFail=true;err(post('g:1','cancel',{key:D1,name:'Anna'}),'error');dbFail=false;ctx.console=console;
let k0=struck.size;A.equal(post('g:1','cancel',{key:D1,name:'Anna'}).ok,true);A.equal(struck.size,k0);
// one account cannot use up all rows by signing up and cancelling
make(0);on();post('g:1','join',{name:'Anna',code:'test_code'});let last;
for(let i=0;i<15;i++){last=post('g:1','signup',{key:D1,names:['Anna']});if(last.ok)post('g:1','cancel',{key:D1,name:'Anna'})}
err(last,'too_many_changes');A.equal(at(12),'Anna');A.equal(at(13),'');
// sheet edited by hand between reading and writing -> nothing overwritten
make(5);on();post('g:1','join',{name:'Anna',code:'test_code'});{const f=ctx.unchanged_;ctx.unchanged_=(r,t)=>{grid[3+6][2]='Hand';return f(r,t)};
err(post('g:1','signup',{key:D1,names:['Anna']}),'busy');ctx.unchanged_=f;}A.equal(at(6),'Hand');A.equal(at(7),'');
// calendar invitation by email: only on request, to the person's own address, readable as a calendar file
make(2);on();cache={};post('g:1','join',{name:'Anna',code:'test_code'});sent=[];
A.equal(post('g:1','calendar',{key:D1,lang:'ru'}).ok,true);A.equal(sent.length,1);A(sent[0].startsWith('u1@example.com|WERUN: Тренировка'));A.equal(files[0].type,'text/calendar; charset=utf-8; method=PUBLISH');
{const raw=files[0].text;A(raw.split('\r\n').every(l=>Buffer.byteLength(l)<=75));const x=raw.replace(/\r\n /g,'').split('\r\n');
for(const l of ['METHOD:PUBLISH','UID:27.12.2026@sunday-trainings','DTSTART:20261227T133000Z','DTEND:20261227T153000Z'])A(x.includes(l),l);
A(!/ORGANIZER|ATTENDEE|mailto/.test(x.join('\n')));A(html.includes('&quot;HO-HO-HO! WOD&quot;')&&!html.includes('docs.google.com'));A(!raw.includes('docs.google.com'));A(!sent[0].includes('docs.google.com'))}
A.equal(post('g:1','me').trainings[0].mine.length,0); // the email signs nobody up
err(post('g:1','calendar',{key:'01.01.2020'}),'closed');err(post('g:9','calendar',{key:D1}),'not_member');
quota=20;err(post('g:1','calendar',{key:D1}),'mail_limit');quota=100;
for(let i=0;i<9;i++)A.equal(post('g:1','calendar',{key:D1}).ok,true);err(post('g:1','calendar',{key:D1}),'mail_limit');A.equal(sent.length,10);
console.log('OK');
