// Правила доступа на настоящем эмуляторе Firestore. Запуск:
//   npx firebase-tools emulators:exec --only firestore --project demo-test "node test/rules.test.js"
const A=require('assert'),host=process.env.FIRESTORE_EMULATOR_HOST;
if(!host){console.log('SKIP: нужен эмулятор, см. первую строку файла');process.exit(0)}
const root='projects/demo-test/databases/(default)/documents',url='http://'+host+'/v1/';
const enc=v=>v===null?{nullValue:null}:typeof v==='boolean'?{booleanValue:v}:typeof v==='number'?{integerValue:String(v)}:typeof v==='string'?{stringValue:v}:v instanceof Date?{timestampValue:v.toISOString()}:Array.isArray(v)?{arrayValue:{values:v.map(enc)}}:{mapValue:{fields:Object.fromEntries(Object.entries(v).map(([k,x])=>[k,enc(x)]))}};
const b64=o=>Buffer.from(JSON.stringify(o)).toString('base64url');
const user=(uid,x={})=>'Bearer '+b64({alg:'none',typ:'JWT'})+'.'+b64({sub:uid,user_id:uid,aud:'demo-test',iss:'https://securetoken.google.com/demo-test',iat:1,exp:9999999999,email:uid+'@example.com',email_verified:true,firebase:{sign_in_provider:'google.com',identities:{}},...x})+'.';
const call=async(path,who,body)=>{const r=await fetch(url+path,{method:body?'POST':'GET',headers:{...(who?{Authorization:who}:{}),'content-type':'application/json'},body:body&&JSON.stringify(body)});if(r.status!==200&&r.status!==403&&r.status!==404)A.fail(r.status+' '+await r.text());return r.status};
// mask = изменяемые поля, now = поле, куда сервер ставит время
const write=(who,doc,data,mask,now)=>call(root+':commit',who,{writes:[{update:{name:root+'/'+doc,fields:enc(data).mapValue.fields},...(mask?{updateMask:{fieldPaths:mask}}:{}),...(now?{updateTransforms:[{fieldPath:now,setToServerValue:'REQUEST_TIME'}]}:{})}]});
const read=(who,doc)=>call(root+'/'+doc,who);
const yes=async(p,m)=>A.notEqual(await p,403,'должно быть можно: '+m),no=async(p,m)=>A.equal(await p,403,'должно быть нельзя: '+m);
const T=Date.now(),H=36e5,owner='Bearer owner',D='2099-01-04';
const training=(x={})=>({start:T+48*H,end:T+49*H,title:'',capacity:16,off:'',notes:'',taken:0,waiting:0,...x});
const member=(uid,x={})=>({name:'Anna Tamm',people:['Peeter'],email:uid+'@example.com',lang:'ru',notify:true,news:false,seen:0,joined:T,...x});
const entry=(name,uid,off=false,at=new Date(T-H))=>({name,uid,at,off});
const put=(who,day,key,name,uid,x={})=>write(who,'lists/'+day,{k:key,e:{[key]:{name,uid,off:false,...x}}},['k','e.`'+key+'`'],'e.`'+key+'`.at');
const off=(who,day,key,v=true)=>write(who,'lists/'+day,{k:key,e:{[key]:{off:v}}},['k','e.`'+key+'`.off']);
(async()=>{
 const anna=user('anna'),boris=user('boris'),boss=user('boss'),guest=user('guest');
 for(const [d,x] of [[D,training()],['2099-01-11',training({off:'TRENNI EI TOIMU'})],['2020-01-05',training({start:T-2*H,end:T+H})]]){await write(owner,'trainings/'+d,x);await write(owner,'lists/'+d,{k:'',e:{karl:entry('Karl','karl'),'old':entry('Old','boris',true)}})}
 await write(owner,'config/admins',{emails:['boss@example.com']});await write(owner,'members/karl',member('karl'));await write(owner,'inbox/anna',{items:[]});await write(owner,'users/anna',{json:'x'});await write(owner,'faces/all',{karl:{name:'Karl',url:'https://lh3.googleusercontent.com/a/k'}});
 // the sign-up flag: missing or off - nobody, not even the admin, signs up or cancels
 {const karl=user('karl');await no(put(karl,D,'karl b','Karl','karl'),'флага нет');await write(owner,'config/site',{signup:false,sheet:'S'});await no(off(karl,D,'karl'),'отмена при выключенном флаге');
 await write(owner,'members/boss',member('boss'));await no(put(boss,D,'any','Any','boss'),'админ при выключенном флаге');await call(root+':commit',owner,{writes:[{delete:root+'/members/boss'}]});
 await yes(read(karl,'config/site'),'ссылка для участника');await no(read(null,'config/site'),'ссылка без входа');await no(read(guest,'config/site'),'ссылка без профиля');await no(write(karl,'config/site',{signup:true}),'включить самому');await write(owner,'config/site',{signup:true,sheet:'S'})}
 // gate: names are for members only
 await yes(read(null,'trainings/'+D),'даты без входа');
 for(const [w,m] of [[null,'без входа'],[guest,'вошёл, но без профиля']]){await no(read(w,'lists/'+D),'имена '+m);await no(read(w,'faces/all'),'фото '+m)}
 await no(write(null,'trainings/'+D,training()),'дата без входа');
 // profile: own only, own address, real names, Google only
 await yes(write(anna,'members/anna',member('anna')),'свой профиль');await yes(write(boris,'members/boris',member('boris',{name:'Boris',people:[]})),'профиль');await yes(write(boss,'members/boss',member('boss',{name:'Boss'})),'профиль админа');
 await yes(read(anna,'members/anna'),'читать свой');await no(read(anna,'members/karl'),'чужой профиль');await no(write(anna,'members/karl',member('anna')),'писать чужой');
 await no(call(root+'/members',anna),'список всех адресов');
 for(const [x,m] of [[{email:'boss@example.com'},'чужая почта'],[{name:'=EVIL()'},'формула'],[{name:'<b>x</b>'},'разметка'],[{people:['A1']},'цифра в имени'],[{people:['Aa','Bb','Cc','Dd','Ee','Ff']},'7 человек'],[{admin:true},'лишнее поле'],[{lang:'xx'},'язык']])await no(write(anna,'members/anna',member('anna',x)),m);
 await yes(write(anna,'members/anna',member('anna',{name:'Õie-Liis Ёлкина',people:["O'Neil Jr."]})),'обычные имена');await yes(write(anna,'members/anna',member('anna')),'вернуть');
 await no(write(user('x',{firebase:{sign_in_provider:'password'}}),'members/x',member('x')),'вход не через Google');await no(write(user('x',{email_verified:false}),'members/x',member('x')),'почта не подтверждена');
 // sign up: only yourself and your people, server time, open training
 await yes(read(anna,'lists/'+D),'участник видит имена');
 await yes(put(anna,D,'anna tamm','Anna Tamm','anna'),'записать себя');await yes(put(anna,D,'peeter','Peeter','anna'),'записать своего');
 await no(put(anna,D,'someone','Someone','anna'),'чужое имя');await no(put(anna,D,'peeter','Peeter','anna'),'второй раз, встал бы в конец');await no(put(boris,D,'boris','Boris','anna'),'от чужого имени');
 await no(write(boris,'lists/'+D,{k:'boris',e:{boris:entry('Boris','boris',false,new Date(T-99*H))}},['k','e.boris']),'своё время, чтобы обойти очередь');
 await no(put(boris,'2099-01-11','boris','Boris','boris'),'отменённая');await no(put(boris,'2020-01-05','boris','Boris','boris'),'уже началась');
 await no(write(boris,'lists/'+D,{k:'boris',e:{}}),'стереть список');await no(write(boris,'lists/'+D,{k:'boris',e:{boris:entry('Boris','boris')}},['k','e']),'заменить весь список');
 await no(put(guest,D,'guest','Guest','guest'),'без профиля');
 await yes(put(boris,D,'old','Boris','boris'),'место отменившего имени');
 // cancel: own only, nothing else changes
 await no(off(boris,D,'anna tamm'),'отменить чужого');await yes(off(anna,D,'peeter'),'отменить своего');await no(off(anna,D,'peeter',false),'вернуть старое место');
 await yes(put(anna,D,'peeter','Peeter','anna'),'записаться заново в конец');
 await no(write(anna,'lists/'+D,{k:'anna tamm',e:{'anna tamm':{off:true,uid:'boris'}}},['k','e.`anna tamm`.off','e.`anna tamm`.uid']),'сменить владельца');
 await no(write(anna,'lists/'+D,{k:'anna tamm',e:{karl:{off:true}}},['k','e.karl.off']),'ключ не совпадает');
 // admin: anyone's entry, dates; counters are for the script
 await yes(off(boss,D,'karl'),'админ отменяет');await yes(put(boss,D,'uus inimene','Uus Inimene','boss'),'админ записывает любого');await no(put(boss,D,'bad','=1+1','boss'),'формула от админа');
 await yes(write(boss,'trainings/'+D,{off:'Paus'},['off']),'админ отменяет тренировку');await yes(write(boss,'trainings/'+D,{off:''},['off']),'возвращает');
 await no(write(anna,'trainings/'+D,{off:'Paus'},['off']),'участник отменяет тренировку');await no(write(boss,'trainings/'+D,{taken:5},['taken']),'счётчик руками');
 await no(write(boss,'trainings/'+D,{start:T+50*H},['start']),'конец раньше начала');
 await yes(write(boss,'trainings/2099-02-01',training()),'новая дата');await yes(write(boss,'lists/2099-02-01',{k:'',e:{}}),'её список');await no(write(anna,'trainings/2099-02-08',training()),'дата от участника');
 await no(write(boss,'trainings/evil',training()),'неверная дата');
 // photos, messages, config, old data
 const url1='https://lh3.googleusercontent.com/a/x=s96-c';
 await yes(write(anna,'faces/all',{anna:{name:'Anna Tamm',url:url1}},['anna']),'своё фото');await no(write(anna,'faces/all',{karl:{name:'Karl',url:url1}},['karl']),'чужое фото');await no(write(anna,'faces/all',{anna:{name:'Anna',url:'https://evil.example/x.png'}},['anna']),'чужой сайт');await yes(write(anna,'faces/all',{},['anna']),'убрать фото');
 await yes(read(anna,'inbox/anna'),'свои сообщения');await no(read(boris,'inbox/anna'),'чужие');await no(write(anna,'inbox/anna',{items:[]}),'писать сообщения');
 await yes(read(boss,'config/admins'),'админ');await no(read(anna,'config/admins'),'адреса админов');await no(write(boss,'config/admins',{emails:[]}),'менять админов');
 for(const p of ['users/anna','signups/current','outbox/now'])await no(read(anna,p),p);
 console.log('OK');
})().catch(e=>{console.error(e.message||e);process.exit(1)});
