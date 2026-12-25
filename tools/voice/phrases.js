/* Предложения для make_phrases.py: { код: "Текст." }. Код — как phCode() в index.html */
const fs=require("fs"),path=require("path"),R=path.join(__dirname,"..","..");global.window=global;
const html=fs.readFileSync(path.join(R,"index.html"),"utf8");
const FB=JSON.parse(/const FALLBACK=(\[.*?\]);\n/s.exec(html)[1]),SENT=JSON.parse(/const SENT=(\{.*?\});\n/s.exec(html)[1]);
require(path.join(R,"topics.js"));
const S=FB.map(x=>[x.ru,x.s.map(y=>y[1])]);
window.TOPICS.forEach(t=>(t.s||[]).forEach(x=>{const a=x.split("|");S.push([a[1],a.slice(2).map(y=>y.slice(2))])}));
for(const k in SENT)for(const w in SENT[k])S.push([SENT[k][w].ru,SENT[k][w].s.map(y=>y[1])]);
const code=s=>{let h=0x811c9dc5;for(const c of s){h^=c.charCodeAt(0);h=Math.imul(h,0x01000193)>>>0}return h.toString(16).padStart(8,"0")};
const out={};S.forEach(([ru,p])=>{const en=p.join(" ");out[code(en)]=en+(/\?$/.test(ru)?"?":/!$/.test(ru)?"!":".")});
process.stdout.write(JSON.stringify(out));
