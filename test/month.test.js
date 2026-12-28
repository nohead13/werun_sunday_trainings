// Создание месяца и добавление дат на имитации таблицы: ячейка = {v, line, bg}
const fs=require('fs'),vm=require('vm'),path=require('path'),A=require('assert');
const now=Date.UTC(2026,11,28,10);class D extends Date{static now(){return now}}
let book,props,failOn='',nextId;
function Sheet(name,cells,merges=[]){const s={id:nextId++,name,cells,merges,w:{},maxR:40,maxC:10};
 const at=(r,c)=>(s.cells[r+','+c]=s.cells[r+','+c]||{v:'',line:'none',bg:''});
 const used=i=>Math.max(0,...Object.entries(s.cells).filter(([,x])=>x.v).map(([k])=>+k.split(',')[i]));
 Object.assign(s,{getName:()=>s.name,getSheetId:()=>s.id,getLastRow:()=>used(0),getLastColumn:()=>used(1),getMaxRows:()=>s.maxR,getMaxColumns:()=>s.maxC,
  getColumnWidth:c=>s.w[c]||100,setColumnWidths:(c,n,w)=>{for(let i=0;i<n;i++)s.w[c+i]=w},
  insertColumnsAfter(c,n){const o={};for(const k in s.cells){const [r,x]=k.split(',').map(Number);o[r+','+(x>c?x+n:x)]=s.cells[k]}s.cells=o;s.maxC+=n},
  getRange(r,c,h=1,w=1){A(r+h-1<=s.maxR&&c+w-1<=s.maxC,'за границей листа');const each=f=>{for(let i=0;i<h;i++)for(let j=0;j<w;j++)f(at(r+i,c+j),i,j)};
   const read=k=>Array.from({length:h},(_,i)=>Array.from({length:w},(_,j)=>at(r+i,c+j)[k]));
   return{h,w,at:(i,j)=>at(r+i,c+j),getDisplayValues:()=>read('v'),getFontLines:()=>read('line'),breakApart(){s.merges=[]},clearNote(){},
    clear(){A.equal(s.merges.length,0);each(x=>Object.assign(x,{v:'',line:'none',bg:''}))},setFontLine:l=>each(x=>x.line=l),
    copyTo(t,o){A(o.formatOnly);for(let i=0;i<t.h;i++)for(let j=0;j<t.w;j++){const a=at(r+i,c);Object.assign(t.at(i,j),{line:a.line,bg:a.bg})}},
    merge(){s.merges.push([r,c,h,w]);return this},setValue(v){at(r,c).v=v.replace(/^'/,'');at(r,c).raw=v;return this},setHorizontalAlignment(){return this},setVerticalAlignment(){return this},setWrap(){return this},
    setValues(v){if(failOn==='setValues')throw new Error('boom');A.equal(v.length,h);v.forEach(x=>A.equal(x.length,w));each((x,i,j)=>x.v=v[i][j])}}}});
 return s}
function dets(){const c={};const put=(r,k,v,line='none')=>c[r+','+k]={v,line,bg:k>2&&k<5?'green':''};
 put(2,3,'SISESTA NIMI');put(4,2,'nr');put(4,3,' P 20.12.2026 15:30-16:45');put(4,4,' P 27.12.2026 15:30-17:30 "WOD"');put(5,5,'Принесите угощения');
 for(let i=1;i<=25;i++){put(4+i,2,i===17?'OOTELIST: 17':''+i);put(4+i,3,i<4?'Nimi'+i:'',i===2?'line-through':'none');put(4+i,4,i<6?'Nimi'+i:'')}
 const s=Sheet('Dets 26',c,['E5:E20']);s.w[3]=180;return s}
const ctx={console,JSON,Date:D,Math,String,Number,SpreadsheetApp:{openById:()=>book,flush(){}},CacheService:{getScriptCache:()=>({get:()=>null,put(){},remove(){}})},
 LockService:{getScriptLock:()=>({tryLock:()=>true,releaseLock(){}})},PropertiesService:{getScriptProperties:()=>({getProperty:k=>k in props?props[k]:null})},
 Session:{getEffectiveUser:()=>({getEmail:()=>'Owner@example.com'})},
 Utilities:{parseDate:s=>{const m=s.match(/\d+/g).map(Number);return new Date(Date.UTC(m[2],m[1]-1,m[0],m[3]-2,m[4]))}}};
vm.createContext(ctx);vm.runInContext(fs.readFileSync(path.join(__dirname,'../apps-script/Code.gs'),'utf8'),ctx);
const reset=()=>{nextId=1;failOn='';props={SPREADSHEET_ID:'test-sheet-id',FEATURE_WEB_SIGNUP:'true'};const list=[dets()];
 book={list,getSheets:()=>list.slice(),insertSheet(n,i,o){const t=o.template,s=Sheet(n,JSON.parse(JSON.stringify(t.cells)),[...t.merges]);s.w={...t.w};s.maxC=t.maxC;list.splice(i,0,s);return s},deleteSheet(s){list.splice(list.indexOf(s),1)}}};
const day=(d,from='15:30',to='16:45')=>({date:d,from,to});
const add=(month,...dates)=>ctx.addDates_({month,dates});
const err=(f,c)=>A.throws(f,e=>{A.equal(e.code,c);return true});
// new month: first tab, own dates and times, sorted, right weekday; no old names, strikes, titles or announcements
const filled=s=>JSON.stringify(Object.entries(s.cells).filter(([,x])=>x.v||x.line!=='none'||x.bg)); // без пустых ячеек: имитация создаёт их при чтении
reset();const before=filled(book.list[0]);
add('2027-01',day('2027-01-10'),day('2027-01-03'),day('2027-01-06','19:00','20:00'));
A.deepEqual(book.list.map(s=>s.name),['Jan 27','Dets 26']);A.equal(filled(book.list[1]),before);
let ts=ctx.readTrainings_();A.deepEqual(ts.map(t=>t.key),['03.01.2027','06.01.2027','10.01.2027']);
A.equal(book.list[0].cells['4,4'].v,' K 06.01.2027 19:00-20:00');A.equal(ts[1].end-ts[1].start,3600000);
ts.forEach(t=>{A.equal(t.capacity,16);A.equal(t.names.length,25);A(!t.names.join('')&&!t.struck.includes(true)&&!t.notes.length)});
A.equal(book.list[0].cells['5,5'].bg,'green');A.equal(book.list[0].w[5],180);A.equal(book.list[0].cells['2,3'].v,'SISESTA NIMI');
// more dates in the same month: new column after the last one, existing sign-ups stay
book.list[0].cells['5,3'].v='Anna';add('2027-01',day('2027-01-17'));A.equal(book.list.length,2);
ts=ctx.readTrainings_();A.deepEqual(ts.map(t=>t.key),['03.01.2027','06.01.2027','10.01.2027','17.01.2027']);A.equal(ts[0].names[0],'Anna');
err(()=>add('2027-01',day('2027-01-17')),'date_exists');err(()=>add('2027-01',day('2027-01-24'),day('2027-01-24')),'date_exists');
// dates without training: like in earlier months, default or own text, one merged cell; members see the text
reset();add('2027-02',day('2027-02-07'),{date:'2027-02-14',off:'TRENNI EI TOIMU'},{date:'2027-02-21',off:' =Jõulupaus  '});
A.equal(book.list[0].cells['4,4'].v,' P 14.02.2027 --------');A.equal(book.list[0].cells['5,4'].v,'TRENNI EI TOIMU');A.equal(book.list[0].cells['5,5'].raw,"'=Jõulupaus");
A.deepEqual(book.list[0].merges,[[5,4,16,1],[5,5,16,1]]);ts=ctx.readTrainings_();A.deepEqual(ts.map(t=>t.cancelled),[false,true,true]);
A.deepEqual(ts.map(t=>ctx.publicView_(t,'').reason),['','TRENNI EI TOIMU','=Jõulupaus']);A.equal(ts[2].names.length,0);
add('2027-02',{date:'2027-02-28',off:'Paus'});A.equal(ctx.readTrainings_()[3].reason,'Paus');
for(const off of ['','--','x'.repeat(61)])err(()=>add('2027-03',{date:'2027-03-07',off}),'bad_text');
// more dates than the sheet has columns
reset();add('2027-01',...Array.from({length:15},(_,i)=>day('2027-01-'+String(i+10))));A.equal(ctx.readTrainings_().length,15);
// bad input changes nothing
reset();for(const [m,...d] of [['2027-01'],['2027-13',day('2027-13-01')],['2027-01',day('2027-02-07')],['2027-02',day('2027-02-30')],['2026-12',day('2026-12-20')],
 ['2027-01',day('2027-01-03','16:45','15:30')],['2027-01',day('2027-01-03','25:00','26:00')],['2027-01',day('=EVIL()')]])err(()=>add(m,...d),'bad_date');
props.FEATURE_WEB_SIGNUP='';err(()=>add('2027-01',day('2027-01-03')),'signup_off');A.equal(book.list.length,1);
// failure halfway: the unfinished copy with old names is removed
reset();failOn='setValues';A.throws(()=>add('2027-01',day('2027-01-03')),/boom/);A.deepEqual(book.list.map(s=>s.name),['Dets 26']);
// admin = script owner or ADMIN_EMAILS, verified email only
reset();A(ctx.isAdmin_({email:'owner@example.com'}));A(!ctx.isAdmin_({email:'x@example.com'}));A(!ctx.isAdmin_({email:''}));
props.ADMIN_EMAILS='a@example.com, X@example.com';A(ctx.isAdmin_({email:'x@example.com'}));
console.log('OK');
