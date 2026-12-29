// Скрипт на настоящем эмуляторе Firestore и имитации Google-таблицы. Запуск: см. README, раздел Tests
const fs=require('fs'),vm=require('vm'),path=require('path'),A=require('assert'),{execFileSync}=require('child_process'),host=process.env.FIRESTORE_EMULATOR_HOST;
if(!host){console.log('SKIP: нужен эмулятор, см. README');process.exit(0)}
const PROJECT='demo-sync';let calls=0;
// Apps Script ждёт ответа синхронно, поэтому запросы к эмулятору идут через curl
const web=(url,o)=>{
 if(url.includes('accounts:lookup')){const id=JSON.parse(o.payload).idToken;return id==='bad'?{getResponseCode:()=>400}:{getResponseCode:()=>200,getContentText:()=>JSON.stringify({users:[{localId:id,email:id+'@example.com',emailVerified:true,providerUserInfo:[{providerId:'google.com'}]}]})}}
 A(url.startsWith('https://firestore.googleapis.com/'));calls++;
 const out=execFileSync('curl',['-s','-g','-w','\n%{http_code}','-X',o.method.toUpperCase(),'-H','Authorization: Bearer owner','-H','Content-Type: application/json',...(o.payload?['--data-binary','@-']:[]),url.replace('https://firestore.googleapis.com','http://'+host)],{input:o.payload||''}).toString(),i=out.lastIndexOf('\n');
 return{getResponseCode:()=>+out.slice(i+1),getContentText:()=>out.slice(0,i)}};
/* ---- имитация таблицы ---- */
let nextId=1,book,sheetFail=false,readOnly=true;
function Sheet(name,cells,merges=[]){const s={id:nextId++,name,cells,merges,w:{},notes:{},maxR:40,maxC:10};
 const at=(r,c)=>(s.cells[r+','+c]=s.cells[r+','+c]||{v:'',line:'none',bg:''}),used=i=>Math.max(0,...Object.entries(s.cells).filter(([,x])=>x.v).map(([k])=>+k.split(',')[i]));
 const hit=(m,r,c,h,w)=>m[0]<r+h&&r<m[0]+m[2]&&m[1]<c+w&&c<m[1]+m[3];
 Object.assign(s,{getName:()=>s.name,getSheetId:()=>s.id,getLastRow:()=>used(0),getLastColumn:()=>used(1),getMaxRows:()=>s.maxR,getMaxColumns:()=>s.maxC,getColumnWidth:c=>s.w[c]||100,
  setColumnWidths(c,n,w){A(!readOnly);for(let i=0;i<n;i++)s.w[c+i]=w},
  insertColumnsAfter(c,n){A(!readOnly);const o={};for(const k in s.cells){const [r,x]=k.split(',').map(Number);o[r+','+(x>c?x+n:x)]=s.cells[k]}s.cells=o;s.maxC+=n},
  getRange(r,c,h=1,w=1){A(h>0&&w>0,'пустой диапазон');A(r>0&&c>0&&r+h-1<=s.maxR&&c+w-1<=s.maxC,'за границей листа');
   const each=f=>{for(let i=0;i<h;i++)for(let j=0;j<w;j++)f(at(r+i,c+j),i,j)},read=k=>Array.from({length:h},(_,i)=>Array.from({length:w},(_,j)=>at(r+i,c+j)[k]));
   const plain=v=>String(v).replace(/^'/,''),size=v=>{A.equal(v.length,h);v.forEach(x=>A.equal(x.length,w))};
   const R={h,w,at:(i,j)=>at(r+i,c+j),getDisplayValues:()=>read('v'),getDisplayValue:()=>at(r,c).v,getFontLines:()=>read('line'),clearNote(){},
    getMergedRanges:()=>s.merges.filter(m=>hit(m,r,c,h,w)).map(m=>({breakApart(){s.merges=s.merges.filter(x=>x!==m)}})),breakApart(){s.merges=s.merges.filter(m=>!hit(m,r,c,h,w));return R},
    clear(){A(!s.merges.some(m=>hit(m,r,c,h,w)));each(x=>Object.assign(x,{v:'',line:'none',bg:''}))},setFontLine(l){each(x=>x.line=l);return R},setFontLines(v){size(v);each((x,i,j)=>x.line=v[i][j]);return R},
    copyTo(t,o){A(o.formatOnly);for(let i=0;i<t.h;i++)for(let j=0;j<t.w;j++){const a=at(r+i,c);Object.assign(t.at(i,j),{line:a.line,bg:a.bg})}},
    setValue(v){if(sheetFail)throw new Error('sheet');at(r,c).v=plain(v);at(r,c).raw=v;return R},setNote(v){s.notes[r+','+c]=v;return R},
    setValues(v){if(sheetFail)throw new Error('sheet');size(v);each((x,i,j)=>{x.v=plain(v[i][j]);x.raw=v[i][j]});return R}};
   for(const k of ['breakApart','clear','clearNote','setFontLine','setFontLines','copyTo','setValue','setNote','setValues']){const f=R[k];R[k]=(...a)=>{if(readOnly)throw new Error('ЗАПИСЬ В ОРИГИНАЛ: '+k);return f(...a)}}
   return R}});
 return s}
function first(){const c={},put=(r,k,v,line='none')=>c[r+','+k]={v,line,bg:k>2&&k<6?'green':''};
 put(2,3,'SISESTA NIMI');put(4,2,'nr');put(4,3,' P 04.01.2099 15:30-17:30 "WOD"');put(4,4,' P 11.01.2099 --------');put(4,5,' P 18.01.2099 15:30-16:45');put(5,6,'Принесите угощения https://docs.google.com/spreadsheets/d/SECRET');
 for(let i=1;i<=25;i++){put(4+i,2,i===17?'OOTELIST: 17':''+i);put(4+i,3,'');put(4+i,4,i===1?'TRENNI EI TOIMU':'');put(4+i,5,'')}
 // Anna отменила и записалась снова, два Peeter, формула
 [['Anna'],['Old','x'],['Anna','x'],['Peeter'],['Peeter'],['=EVIL()']].forEach(([n,x],i)=>put(5+i,3,n,x?'line-through':'none'));
 return Sheet('Jan 99',c,[[5,4,16,1]])}
let logRows=[],mails=[],quota=100;
const tab=n=>({setName(){return this},setFrozenRows(){},clearContents(){},insertRowsBefore(){},getRange:(r,c,h)=>({setNumberFormat(){},setValues:v=>{if(n==='Лог'&&h&&r===2)logRows.unshift(...v.map(x=>x.slice(1).map(y=>String(y).replace(/^'/,'')).join('|')))}})});
const logBook={getId:()=>'log',setSpreadsheetTimeZone(){},getSheets:()=>[tab('Sheet1')],insertSheet:tab,getSheetByName:tab};
let props,cache={},errors=[],uuid=0;const tz=2*36e5;
const store={getProperty:k=>k in props?props[k]:null,setProperty:(k,v)=>{A(String(v).length<9000);props[k]=String(v)},deleteProperty:k=>{delete props[k]},getKeys:()=>Object.keys(props)};
const ctx={console:{error:e=>errors.push(String(e&&e.message||e)),log(){}},UrlFetchApp:{fetch:web},ScriptApp:{getOAuthToken:()=>'t'},
 SpreadsheetApp:{openById:id=>{if(id==='log')return logBook;A.equal(id,'sheet');return book},create:()=>logBook,flush(){}},CacheService:{getScriptCache:()=>({get:k=>cache[k]||null,put:(k,v)=>cache[k]=v})},
 LockService:{getScriptLock:()=>({tryLock:()=>true,releaseLock(){}})},PropertiesService:{getScriptProperties:()=>store},Session:{getEffectiveUser:()=>({getEmail:()=>'Boss@example.com'})},
 MailApp:{getRemainingDailyQuota:()=>quota,sendEmail:(to,subject,body,o)=>{A(quota-->0);mails.push({to,subject,body,o})}},ContentService:{MimeType:{},createTextOutput:t=>({setMimeType:()=>t})},
 Utilities:{formatDate:d=>new Date(+d+tz).toISOString().slice(11,16),getUuid:()=>(++uuid+'').padStart(36,'0').split('').reverse().join(''),newBlob:(text,type,name)=>({text,type,name}),parseDate:s=>{const m=s.match(/\d+/g).map(Number);return new Date(Date.UTC(m[2],m[1]-1,m[0],m[3]-2,m[4]))}}};
vm.createContext(ctx);vm.runInContext(fs.readFileSync(path.join(__dirname,'../apps-script/Code.gs'),'utf8'),ctx);
const get=p=>JSON.parse(JSON.stringify(ctx.fsGet_([p])[0])),post=(token,x)=>JSON.parse(ctx.doPost({postData:{contents:JSON.stringify({token,...x})}}));
const save=(...w)=>ctx.fsCommit_(w.map(([p,d])=>ctx.fsSet_(p,d))),upd=(p,d)=>ctx.fsCommit_([ctx.fsUpdate_(p,d)]);
const col=(c,s=book.list[0])=>Array.from({length:25},(_,i)=>{const x=s.cells[(5+i)+','+c]||{v:'',line:'none'};return x.v&&(x.line==='none'?x.v:'~'+x.v)}).filter(Boolean);
const head=(c,s=book.list[0])=>s.cells['4,'+c].v,J='2099-01-04',K='04.01.2099';
let clock=0;const at=()=>({time:new Date(Date.now()+ ++clock).toISOString()});
const sign=(day,name,uid)=>{const l=get('lists/'+day);l.e[ctx.norm_(name)]={name,uid,off:false,at:at()};for(const k in l.e)if(typeof l.e[k].at==='string')l.e[k].at={time:l.e[k].at+'Z'};save(['lists/'+day,l])};
const drop=(day,name)=>{const l=get('lists/'+day);l.e[ctx.norm_(name)].off=true;for(const k in l.e)l.e[k].at={time:l.e[k].at+'Z'};save(['lists/'+day,l])};
const settle=()=>{ctx.tick();ctx.tick();ctx.tick()},types=u=>((get('inbox/'+u)||{items:[]}).items).map(x=>x.type),ok=()=>{A.deepEqual(errors,[]);errors=[]};
execFileSync('curl',['-s','-X','DELETE','http://'+host+'/emulator/v1/projects/'+PROJECT+'/databases/(default)/documents']);
props={ORIGINAL_SHEET_ID:'sheet',FIREBASE_PROJECT_ID:PROJECT,ADMIN_NAME:'Boss',ADMIN_EMAILS:'second@example.com, Boss@example.com'};
{const list=[first()];book={list,getSheets:()=>list.slice(),insertSheet(n,i,o){A(!readOnly);const t=o.template,s=Sheet(n,JSON.parse(JSON.stringify(t.cells)),t.merges.map(m=>[...m]));s.w={...t.w};s.maxC=t.maxC;list.splice(i,0,s);return s},deleteSheet(s){list.splice(list.indexOf(s),1)}}}
// one-time move: people, owners, photos, times, reasons; links to the sheet and doubles are cleaned; the site cannot start it
const oldDoc=x=>({json:JSON.stringify(x)});
save(['signups/current',oldDoc({'03.01.2027':{anna:'anna'},'27.12.2026':{anna:'anna'}})],['users/anna',oldDoc({name:'Anna',people:['Liis'],email:'anna@example.com',lang:'ru',ref:'x',joined:5})],['users/boss',oldDoc({name:'Boss',people:[],lang:'et',email:'boss@example.com',notify:false,news:true})],
 ['users/_faces',oldDoc({anna:{name:'anna',url:'https://lh3.googleusercontent.com/a/x'}})]);
A.deepEqual(post('anna',{action:'sync'}),{ok:true});A.equal(get('trainings/'+J),null);
ctx.tick();ok();let t=get('trainings/'+J),e=get('lists/'+J).e;
A.equal(t.end-t.start,2*36e5);A.equal(t.title,'"WOD"');A.equal(t.off,'');A.equal(t.taken,4);A.equal(t.notes,'Принесите угощения');A.equal(get('trainings/2099-01-11').off,'TRENNI EI TOIMU');A.deepEqual(get('lists/2099-01-11').e,{});
A.deepEqual(Object.values(e).sort((a,b)=>a.at<b.at?-1:1).map(x=>[x.name,x.uid,x.off]),[['Anna','',false],['Peeter','',false],['Peeter (2)','',false],['=EVIL()','',false],['Old','',true]]);
A.deepEqual({...get('members/anna'),seen:0},{name:'Anna',people:['Liis'],email:'anna@example.com',lang:'ru',notify:true,news:false,seen:0,joined:5});A.equal(get('members/boss').notify,false);
A.deepEqual(get('config/site'),{signup:false,write:false,sheet:'sheet'});A.deepEqual(JSON.parse(get('signups/current').json),{'27.12.2026':{anna:'anna'}});A.deepEqual(get('config/admins').emails,['second@example.com','boss@example.com']);A.equal(get('faces/all').anna.name,'anna');A(get('users/anna'));
// ---- reading mode: any write to the sheet throws, only differences go to the database
const S=book.list[0],W=(row,name,line='none',c=3)=>{S.cells[row+','+c]={...S.cells[row+','+c],v:name,line}},E=(d=J)=>get('lists/'+d).e,order=(d=J)=>Object.values(E(d)).filter(x=>!x.off).sort((a,b)=>a.at<b.at?-1:1).map(x=>x.name),before=JSON.stringify(S.cells);
settle();ok();sign(J,'Site','anna');settle();ok();A.equal(JSON.stringify(S.cells),before);A.deepEqual(order(),['Anna','Peeter','Peeter (2)','=EVIL()','Site']);
W(11,'Uus Inimene?');settle();A.deepEqual(order().slice(-2),['Site','Uus Inimene?']);A.equal(get('trainings/'+J).taken,6);
W(11,'Uus Inimene');settle();A.deepEqual(order().slice(-2),['Site','Uus Inimene']);A(!E()['uus inimene?']); // renamed: same place
W(11,'Uus Inimene','line-through');settle();A.equal(E()['uus inimene'].off,true);W(11,'Uus Inimene');settle();A.equal(order().at(-1),'Uus Inimene');
W(12,'a`b\\c.d');settle();ok();A(E()['a`b\\c.d']);W(12,'');settle();A.equal(E()['a`b\\c.d'],undefined); // erased
W(12,'Site');settle();A.equal(E().site.uid,'anna');W(12,'');settle();A.equal(E().site.off,false); // erasing does not cancel a site sign-up
drop(J,'Uus Inimene');settle();A.equal(E()['uus inimene'].off,true); // cancelled by the admin on the site: the sheet does not bring it back
upd('trainings/'+J,{title:'Oma'});settle();A.equal(get('trainings/'+J).title,'Oma');mails=[];
W(4,' P 04.01.2099 -------- Haige');W(5,'');settle();A.equal(get('trainings/'+J).off,'Haige');A.equal(E().anna.off,false);A.deepEqual(mails.map(m=>m.to),['anna@example.com']);
W(5,'Anna');W(4,' P 04.01.2099 15:30-17:30 "WOD"');settle();A.equal(get('trainings/'+J).off,'');A.equal(E().anna.off,false);ok();
{const b=S.cells['4,5'];delete S.cells['4,5'];settle();A(get('inbox/boss').items.some(x=>x.type==='admin'&&x.text.includes('18.01.2099')));A(get('trainings/2099-01-18'));S.cells['4,5']=b;settle();ok()}
{const id=props.ORIGINAL_SHEET_ID;delete props.ORIGINAL_SHEET_ID;ctx.tick();ok();props.ORIGINAL_SHEET_ID=id}
// script properties wiped in the editor: no second move of profiles; leftovers of another sheet disappear, site sign-ups stay
{const keep={ORIGINAL_SHEET_ID:'sheet',FIREBASE_PROJECT_ID:PROJECT,ADMIN_NAME:'Boss',ADMIN_EMAILS:props.ADMIN_EMAILS},l=get('lists/'+J),n=order();upd('members/anna',{name:'Anna Uus'});
 for(const k in l.e)l.e[k].at={time:l.e[k].at+'Z'};l.e['võõras']={name:'Võõras',uid:'',off:false,at:{time:new Date().toISOString()}};l.e['kadunud']={...l.e['võõras'],name:'Kadunud',off:true};save(['lists/'+J,l]);
 ctx.fsCommit_([{delete:ctx.fsRoot_()+'/sheet/'+J}]);props=keep;mails=[];props['SHEET_'+K]='{}';settle();ok();A.deepEqual(order(),[...n,'Uus Inimene']);A(!E()['võõras']);A(!(('SHEET_'+K) in props));A(!E()['kadunud']);A.equal(get('members/anna').name,'Anna Uus');A.equal(mails.length,0);A(props.DB_READY);upd('members/anna',{name:'Anna'})}
// back to the starting data, then the writing mode
for(const c of [11,12])W(c,'');save(['lists/'+J,{k:'',e:Object.fromEntries(Object.entries(e).map(([k,x])=>[k,{...x,at:{time:x.at+'Z'}}]))}],['trainings/'+J,t],['inbox/anna',{items:[]}],['inbox/boss',{items:[]}]);
for(const k in props)if(/^(STATE|NEWS|(LIST|WAIT)_.*)$/.test(k))delete props[k];mails=[];logRows=[];uuid=100;readOnly=false;props.FEATURE_SHEET_WRITE='true';ctx.tick();ok();
// the sheet now mirrors the database: active first, cancelled struck below, no formulas, merged cell split, notice on top
A.deepEqual(col(3),['Anna','Peeter','Peeter (2)','=EVIL()','~Old']);A.equal(book.list[0].cells['8,3'].raw,"'=EVIL()");A.equal(head(3),' P 04.01.2099 15:30-17:30 "WOD"');
A.equal(head(4),' P 11.01.2099 -------- TRENNI EI TOIMU');A.deepEqual(col(4),[]);A.equal(book.list[0].merges.length,0);A(book.list[0].cells['1,2'].v.includes('werun-prants-team.web.app'));A.equal(book.list[0].cells['2,3'].v,'SISESTA NIMI');
A(!JSON.stringify(t).includes('SECRET'));settle();ok();A.equal(mails.length,0);A.deepEqual(types('anna'),[]);
// nothing changed -> the sheet is not touched and the database not written
{const f=book.getSheets;book.getSheets=()=>A.fail('таблицу открыли зря');calls=0;ctx.tick();A(calls<=2,'запросов '+calls);book.getSheets=f;ok()}
// sign-up on the site -> one ping -> sheet and counters
sign(J,'Liis','anna');A.deepEqual(post('anna',{action:'sync'}),{ok:true});ok();A.deepEqual(col(3),['Anna','Peeter','Peeter (2)','=EVIL()','Liis','~Old']);A.equal(get('trainings/'+J).taken,5);
A.equal(post('bad',{action:'sync'}).error,'auth');A.equal(JSON.parse(ctx.doGet()).ok,false);
// hand edits in the sheet do not reach the site and disappear with the next change of that column
book.list[0].cells['12,3'].v='Käsitsi';drop(J,'Peeter');post('anna',{action:'sync'});A(!col(3).includes('Käsitsi'));A.deepEqual(col(3).slice(-2).sort(),['~Old','~Peeter']);A(!JSON.stringify(get('lists/'+J)).includes('Käsitsi'));
ctx.tick();A(logRows.includes(K+'|отмена|Peeter|4/16'),logRows.join('\n'));A(logRows.includes(K+'|запись|Liis|5/16')||logRows.some(x=>x.includes('запись|Liis')));ok();
// waiting list: the first in the queue moves up at once, message in the app and email; notify off -> no email
for(let i=0;i<12;i++)sign(J,'Inimene '+String.fromCharCode(65+i),'');save(['members/karl',{...get('members/anna'),name:'Karl',people:[],email:'karl@example.com',lang:'en',notify:false,news:true}]);
sign(J,'Karl','karl');sign(J,'Ülo','anna');post('anna',{action:'sync'});A.equal(get('trainings/'+J).waiting,2);A.equal(book.list[0].cells['21,3'].v,'Karl');A.equal(mails.length,0);
drop(J,'Liis');post('anna',{action:'sync'});A.deepEqual(types('karl'),['up']);A.equal(mails.length,0);drop(J,'=EVIL()');post('anna',{action:'sync'});post('anna',{action:'sync'});
A.deepEqual(types('anna'),['up']);A.deepEqual(get('inbox/anna').items[0].names,['Ülo']);A.deepEqual(mails.map(m=>m.to+'|'+m.subject),['anna@example.com|Вы в основном составе: '+K]);ok();
// new time: only after the data has settled; app for everyone concerned, email always, even with switches off
settle();mails=[];upd('trainings/'+J,{start:t.start+36e5});post('boss',{action:'sync'});A.equal(head(3),' P 04.01.2099 16:30-17:30 "WOD"');A.equal(mails.length,0);settle();
A.deepEqual(mails.map(m=>m.to+'|'+m.subject).sort(),['anna@example.com|Новое время: '+K,'karl@example.com|New time: '+K]);A.deepEqual(types('boss'),[]);A.equal(types('karl')[0],'time');A(!mails[0].body.includes('профиле'));
// cancelled: names stay in the sheet; back on
mails=[];upd('trainings/'+J,{off:'Koolivaheaeg'});settle();A.equal(head(3),' P 04.01.2099 -------- Koolivaheaeg');A.equal(col(3)[0],'Anna');A.equal(mails.length,2);A(mails[0].body.includes('Koolivaheaeg'));A.equal(types('anna')[0],'off_');A.equal(get('inbox/anna').items[0].text,'Koolivaheaeg');
upd('trainings/'+J,{off:''});settle();A.equal(types('anna')[0],'on_');A.equal(head(3),' P 04.01.2099 16:30-17:30 "WOD"');
// changed and changed back quickly -> nobody is bothered
mails=[];upd('trainings/'+J,{off:'Paus'});ctx.tick();upd('trainings/'+J,{off:''});settle();A.equal(mails.length,0);ok();
// announcement and new dates: in the app for all, email only for those who asked (news); new sheet is made from the last one
mails=[];upd('trainings/'+J,{notes:'Принесите коврик'});settle();A.equal(types('anna')[0],'note');A.deepEqual(mails.map(m=>m.to),['karl@example.com']);A.equal(book.list[0].notes['4,3'],'Принесите коврик');
mails=[];const F=t.start+31*864e5,day={start:F,end:F+36e5,title:'',capacity:16,off:'',notes:'',taken:0,waiting:0};
save(['trainings/2099-02-01',{...day,start:F-4*864e5+864e5,end:F-3*864e5+36e5}],['lists/2099-02-01',{e:{},k:''}],['trainings/2099-02-08',{...day,off:'Paus',start:F+4*864e5,end:F+4*864e5+36e5}],['lists/2099-02-08',{e:{},k:''}]);
post('boss',{action:'sync'});ok();A.deepEqual(book.list.map(s=>s.name),['Veebr 99','Jan 99']);A.equal(head(3),' P 01.02.2099 15:30-16:30');A.equal(head(4),' P 08.02.2099 -------- Paus');A.deepEqual(col(3),[]);A.deepEqual(col(4),[]);A.equal(book.list[0].cells['5,3'].bg,'green');A(!(book.list[0].cells['5,6']||{}).v);A.equal(col(3,book.list[1])[0],'Anna');
settle();A.deepEqual(types('anna').slice(0,2),['fresh','fresh']);A.deepEqual(types('boss').filter(x=>x==='fresh').length,2);A.deepEqual(mails.map(m=>m.to),['karl@example.com']);A(mails[0].body.includes('profi'));
// one more date in an existing month: a new column after the last one
save(['trainings/2099-02-15',{...day,start:F+11*864e5,end:F+11*864e5+36e5}],['lists/2099-02-15',{e:{},k:''}]);post('boss',{action:'sync'});A.equal(head(5),' P 15.02.2099 15:30-16:30');A.equal(book.list.length,2);ok();
// Google's daily limit: the rest waits and is sent later, cancellations first
settle();mails=[];quota=1;upd('trainings/'+J,{off:'Haige treener'});settle();A.equal(mails.length,1);A.equal(JSON.parse(get('outbox/now').json).length,1);quota=100;ctx.tick();A.equal(mails.length,2);A.notEqual(mails[0].to,mails[1].to);ctx.tick();A.equal(mails.length,2);A(!props.OUTBOX);upd('trainings/'+J,{off:''});settle();
// the sheet is unavailable: people are still served, the sheet catches up later
errors=[];sheetFail=true;sign(J,'Uus','karl');post('karl',{action:'sync'});A(errors.length);A.equal(col(3,book.list[1]).includes('Uus'),false);errors=[];sheetFail=false;ctx.tick();A(col(3,book.list[1]).includes('Uus'));ok();
// more people than rows in the sheet
for(let i=0;i<14;i++)sign('2099-02-01','Rida '+String.fromCharCode(65+i)+'a','');for(let i=0;i<14;i++)sign('2099-02-01','Rida '+String.fromCharCode(65+i)+'b','');post('karl',{action:'sync'});A.equal(col(3).length,25);A.equal(col(3)[24],'+ 4');ok();
// calendar email: only members, only a real future training, without organiser and links to the sheet
mails=[];A.equal(post('anna',{action:'calendar',id:J,lang:'ru'}).ok,true);A(mails[0].o.attachments[0].text.includes('METHOD:PUBLISH')&&!/ORGANIZER|ATTENDEE/.test(mails[0].o.attachments[0].text));A.equal(mails[0].to,'anna@example.com');
A.equal(post('anna',{action:'calendar',id:'2099-01-11'}).error,'closed');A.equal(post('anna',{action:'calendar',id:'../x'}).error,'closed');A.equal(post('stranger',{action:'calendar',id:J}).error,'not_member');
// automatic sign-up of the admin: once, at the end, not again after cancelling
props.FEATURE_AUTO_REGISTER='true';ctx.tick();A.equal(get('lists/2099-01-18').e.boss,undefined);props.FEATURE_SIGNUP='true';ctx.tick();A.equal(get('config/site').signup,true);ok();e=get('lists/2099-01-18').e;A.equal(e.boss.uid,'boss');A.equal(e.boss.off,false);drop('2099-01-18','Boss');ctx.tick();A.equal(get('lists/2099-01-18').e.boss.off,true);A.equal(get('lists/2099-01-11').e.boss,undefined);A(types('boss').includes('admin'));
A(get('inbox/anna').items.length<=30);console.log('OK');
