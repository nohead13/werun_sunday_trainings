// Переводы страницы: во всех языках одни и те же ключи, у каждой ошибки сервера есть текст.
const fs=require('fs'),path=require('path'),A=require('assert');
const read=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8');
const html=read('public/index.html'),js=html.slice(html.indexOf('<script>')+8,html.lastIndexOf('</script>'));
new Function(js.replace(/\bimport\(/g,'load(')); // синтаксис
const TEXT=new Function('plural',js.slice(js.indexOf('const TEXT = {'),js.indexOf('// Язык:'))+';return TEXT')(()=>'');
const shape=o=>Object.keys(o).sort().map(k=>k+':'+(typeof o[k]==='object'?'{'+shape(o[k])+'}':typeof o[k])).join();
A.equal(shape(TEXT.et),shape(TEXT.en));A.equal(shape(TEXT.ru),shape(TEXT.en));
const codes=new Set([...read('apps-script/Code.gs').matchAll(/(?:fail_\(|return )'([a-z_]+)'/g)].map(m=>m[1]));codes.delete('not_member');
codes.forEach(c=>A(TEXT.en.errors[c],'нет перевода ошибки '+c));
[...js.matchAll(/\bL\.(\w+)/g)].forEach(m=>A(m[1] in TEXT.en,'нет текста '+m[1]));
[...html.matchAll(/data-t="(\w+)"/g)].forEach(m=>A(m[1] in TEXT.en,'нет текста '+m[1]));
console.log('OK');
