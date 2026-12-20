'use strict';
(()=>{
  function prepare(id,text){
    const draft=selected===id||typeof drafts==='undefined'?els.input.value:drafts.get(id);
    if(draft?.trim()&&!confirm('작성 중인 문장 아래에 내용을 추가할까요?'))return;
    closeModal();
    openChat(id);
    els.input.value=draft?.trim()?draft+'\n\n'+text:text;
    els.input.focus();
    els.input.setSelectionRange(els.input.value.length,els.input.value.length);
  }

  function list(notes){
    openModal('아이디어 노트',`
      <div class="idea-actions"><b>${esc(project.name)} · ${notes.length}개</b>
      <button class="mini-btn hot" id="newIdea">＋ 새 노트</button></div>
      ${notes.length?'<input class="idea-field" id="findIdea" type="search" aria-label="노트 검색" placeholder="제목이나 내용 검색">':
      '<p>아직 노트가 없어요. 직접 적거나 단풍이 답변 아래에서 저장해 보세요.</p>'}
      <div id="ideaList"></div>`);
    $('#newIdea').onclick=()=>edit({});
    const render=()=>{
      const query=($('#findIdea')?.value||'').trim().toLowerCase();
      $('#ideaList').innerHTML=notes.map((n,i)=>(n.title+' '+n.text).toLowerCase().includes(query)?
        `<button class="idea-row" data-index="${i}"><small>${new Date(n.updated).toLocaleDateString('ko-KR')}</small>
        <b>${esc(n.title)}</b><span>${esc(n.text.slice(0,130))}</span></button>`:'').join('')||(query?'검색 결과가 없어요.':'');
    };
    if(notes.length)$('#findIdea').oninput=render;
    $('#ideaList').onclick=e=>{
      const button=e.target.closest('[data-index]');
      if(button)edit(notes[button.dataset.index]);
    };
    render();
    els.modalBody.scrollTop=0;
  }
  async function browse(){
    try{list((await api('/api/ideas',{action:'list'})).notes);}
    catch(e){alert(e.message);}
  }
  function edit(note){
    openModal(note.id?'아이디어 편집':'새 아이디어',`
      <form id="ideaForm">
        <label>제목<input required maxlength="100" class="idea-field" name="title" placeholder="어떤 문제를 해결하고 싶나요?"></label>
        <label>내용<textarea required maxlength="50000" class="idea-field" name="text" placeholder="사용자와 불편한 점, 해결 방법, 먼저 확인할 가설을 적어 보세요."></textarea></label>
        <div class="idea-actions"><button type="button" class="mini-btn" id="ideasBack">목록</button>
        ${note.id?'<button type="button" class="mini-btn" id="deleteIdea">삭제</button>':''}
        <button class="mini-btn hot" type="submit">저장</button></div>
        <p role="alert" id="ideaError"></p>
        ${note.id?`<div class="idea-actions"><button type="button" class="mini-btn" id="discussIdea">단풍이와 이어서 논의</button>
        <button type="button" class="mini-btn" id="buildIdea">도토리에게 개발 의뢰</button></div>
        <small>현재 내용을 채팅창에 넣어요. 전송 전에 수정할 수 있어요.</small>`:''}
      </form>`);
    const form=$('#ideaForm'),{title,text}=form.elements;
    title.value=note.title||'';
    text.value=note.text||'';
    els.modalBody.scrollTop=0;
    if(!note.id)title.focus();
    $('#ideasBack').onclick=()=>browse();
    async function change(action){
      const error=$('#ideaError');
      const buttons=form.querySelectorAll('button');
      buttons.forEach(b=>b.disabled=true);
      try{
        const result=await api('/api/ideas',{action,id:note.id,version:note.version,title:title.value,text:text.value});
        if(form.isConnected)list(result.notes);
      }catch(e){error.textContent=e.message;}
      finally{buttons.forEach(b=>b.disabled=false);}
    }
    form.onsubmit=e=>{e.preventDefault();change(note.id?'edit':'create');};
    if(!note.id)return;
    $('#deleteIdea').onclick=()=>{if(confirm('이 노트를 삭제할까요?'))change('delete');};
    function use(id,request){
      if(form.reportValidity())prepare(id,request+'\n\n[아이디어 노트 · 참고 자료]\n'+title.value+'\n'+text.value);
    }
    $('#discussIdea').onclick=()=>use('danpung','이 아이디어를 이어서 논의하자. 가장 불확실한 가정과 작게 검증할 방법부터 같이 살펴보자.');
    $('#buildIdea').onclick=()=>use('dotori','아래 아이디어의 핵심 기능을 최소 범위로 구현하고 검증해 줘. 중요한 요구사항이 모호하면 먼저 질문해 줘.');
  }
  $('#ideaBook').onclick=browse;
  $('#brainstorm').onclick=()=>prepare('danpung',EXAMPLES.danpung);
  els.messages.addEventListener('click',e=>{
    const button=e.target.closest('[data-idea]');
    if(!button||selected!=='danpung')return;
    const message=agents.get(selected).messages.find(m=>String(m.id)===button.dataset.idea);
    if(message)edit({title:message.text.trim().split('\n')[0].replace(/^[#*\s]+|\*+$/g,'').slice(0,80),text:message.text});
  });
})();
