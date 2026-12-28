// Имитация таблицы и сервисов Google. Запуск: node test/logic.test.js
// make(n) создаёт лист с n записями, X(i) зачёркивает строку i, at(i) читает имя в строке i.
const fs=require('fs'),vm=require('vm'),A=require('assert');
let struck=new Set();const line=(i,j)=>struck.has(i+','+j)?'line-through':'none';let now=Date.UTC(2026,11,22,10), grid, mails=[], props={};
class D extends Date{static now(){return now}}
const sheet={getLastRow:()=>grid.length,getLastColumn:()=>grid[0].length,getSheetId:()=>7,
 getRange:(r,c,n,m)=>({getDisplayValues:()=>grid.slice(r-1,r-1+n).map(x=>x.slice(c-1,c-1+m)),
  getFontLines:()=>grid.slice(r-1,r-1+n).map((x,i)=>x.slice(c-1,c-1+m).map((_,j)=>line(r-1+i,c-1+j))),getCell:(i,j)=>({setValue:v=>{grid[r+i-2][c+j-2]=v;return{setFontLine:()=>struck.delete((r+i-2)+','+(c+j-2))}}})})};
const ctx={console,JSON,Date:D,Math,String,
 SpreadsheetApp:{openById:()=>({getSheets:()=>[sheet]}),flush(){}},
 CacheService:{getScriptCache:()=>({get:()=>null,put(){}})},
 LockService:{getScriptLock:()=>({tryLock:()=>true,releaseLock(){}})},
 PropertiesService:{getScriptProperties:()=>({getProperty:k=>k in props?props[k]:null,setProperty:(k,v)=>props[k]=v})},
 MailApp:{sendEmail:(a,s,b)=>mails.push(b)},Session:{getEffectiveUser:()=>({getEmail:()=>'x'})},
 ContentService:{MimeType:{},createTextOutput:t=>({setMimeType:()=>t})},
 Utilities:{parseDate:s=>{const m=s.match(/\d+/g).map(Number);return new Date(Date.UTC(m[2],m[1]-1,m[0],m[3]-2,m[4]))}}};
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
// no admin name -> nothing written; no sheet id -> API reports an error
make(10);reset(1);delete props.ADMIN_NAME;ctx.tick();A.equal(at(11),'');
reset();delete props.SPREADSHEET_ID;ctx.console={error(){}};A.deepEqual(JSON.parse(ctx.doGet({})),{ok:false});
console.log('OK');
