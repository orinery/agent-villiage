'use strict';
const fs=require('fs');
const path=require('path');
const {spawnSync}=require('child_process');
const safe=file=>/\.(?:[cm]?[jt]sx?|html?|css|scss|less|vue|svelte|py|go|rs|java|php|sql|rb|cs|swift|kt|c|cpp|h|svg|md|txt)$/i.test(file) &&
  !/(?:secret|password|credential|private.key|\.min\.|(?:^|[\\/])\.env)/i.test(file);
function read(dir,file) {
  const p=path.resolve(dir,file);
  try {
    if(!safe(file)||path.relative(fs.realpathSync(dir),fs.realpathSync(p)).startsWith('..')||
        fs.statSync(p).size>500000) return;
    return fs.readFileSync(p,'utf8');
  } catch { return; }
}
function baseline(dir,files) {
  const map=new Map();
  let remaining=8000000;
  for(const p of files) {
    if(remaining<=0) break;
    const file=path.relative(dir,p);
    const value=read(dir,file);
    if(value!==undefined){ map.set(file,value); remaining-=value.length; }
  }
  return map;
}
// Preserve context even for uncommitted files. Separate distant edits at matching lines.
function delta(a,b) {
  const left=a.split('\n'), right=b.split('\n');
  let i=0,j=0,count=0;
  const out=[];
  while(i<left.length||j<right.length){
    if(i<left.length && left[i]===right[j]) { i++;j++;continue; }
    const x=i,y=j;
    let skipA=left.length-i,skipB=right.length-j;
    outer:for(let d=1;d<=80;d++){
      for(let u=0;u<=d;u++){
        const v=d-u;
        if(i+u<left.length && j+v<right.length && left[i+u]===right[j+v] &&
          left[i+u+1]===right[j+v+1]) { skipA=u;skipB=v;break outer; }
      }
    }
    i+=skipA;j+=skipB;
    count+=skipA+skipB;
    out.push('@@ -'+(x+1)+' +'+(y+1)+' @@',...right.slice(Math.max(0,y-3),y).map(s=>' '+s));
    for(let k=x;k<i;k++) out.push('-'+left[k]);
    for(let k=y;k<j;k++) out.push('+'+right[k]);
    out.push(...right.slice(j,j+3).map(s=>' '+s));
    if(count>20000) {out.push('[일부 생략]');break;}
  }
  return {text:out.join('\n'),count};
}
function evidence(dir,files,base) {
  let text='',small=files.length===1,partial=false;
  for(const file of files){
    if(text.length>=16000) {partial=true;break;}
    const current=read(dir,file);
    const old=base.get(file);
    const change=current!==undefined && old!==undefined ? delta(old,current) : null;
    if(!change || change.count>6 || !/\.(css|html|md|txt)$/i.test(file) ||
        /script|https?:|url\(|on\w+\s*=|@import/i.test(change.text)) small=false;
    const body=current===undefined ? '[삭제 또는 읽기 불가]' : change?.text||current;
    text+='\n파일 '+file+'\n'+body;
    if(current===undefined||text.length>16000||body.includes('[일부 생략]')) partial=true;
  }
  if(!files.length){
    const diff=spawnSync('git',['diff','--no-ext-diff','--no-textconv','HEAD','--',
      ...['js','ts','tsx','jsx','vue','css','html','py','go','java','rs','php','scss','sql'].map(ext=>'*.'+ext)],
      {cwd:dir,encoding:'utf8',windowsHide:true,timeout:8000,maxBuffer:2000000});
    text=diff.status===0?diff.stdout:'';
    partial=text.length>16000;
  }
  return {small:small&&!partial,text:text.slice(0,16000)+(partial?'\n[자료 일부 누락. 확인 불가능한 범위는 명시하고 중요 부분 누락 시 BLOCKED]':'')};
}
module.exports={baseline,evidence,delta};
