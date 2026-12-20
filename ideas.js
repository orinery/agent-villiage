'use strict';
const {randomUUID}=require('node:crypto');

function changeIdeas(notes,body){
  const fail=(error,status=400)=>({status,error});
  if(!['create','edit','delete'].includes(body?.action))return fail('지원하지 않는 작업이에요.');
  const existing=notes.find(n=>n.id===body.id);
  if(body.action!=='create'&&(!existing||existing.version!==body.version))
    return fail('다른 창에서 변경했어요. 목록을 다시 열어 확인해 주세요.',409);
  if(body.action==='delete')return {notes:notes.filter(n=>n!==existing)};
  if(typeof body.title!=='string'||typeof body.text!=='string'||!body.title.trim()||!body.text.trim())
    return fail('제목과 내용을 모두 입력해 주세요.');
  if(body.title.length>100||body.text.length>50000)return fail('제목은 100자, 내용은 50,000자까지 저장할 수 있어요.');
  const prev=body.action==='edit'?existing:null;
  const note={id:prev?.id||randomUUID(),version:(prev?.version||0)+1,updated:Date.now(),
    title:body.title.trim(),text:body.text.trim()};
  return {notes:[note,...notes.filter(n=>n!==prev)]};
}
module.exports={changeIdeas};
