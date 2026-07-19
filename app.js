(()=>{'use strict';

const STORE='kanjiLearningApp_v1';
const LEGACY_STORE='kanjiLearningApp2026_v1';
const DETAIL_CACHE='kanjiLearningApp_kanjiDetails_v1';
const API_BASE='https://kanjiapi.dev/v1/kanji/';
const FETCH_CONCURRENCY=8;
const $=selector=>document.querySelector(selector);
const $$=selector=>[...document.querySelectorAll(selector)];

const state={
  db:null,
  user:null,
  gradeData:{1:[],2:[],3:[],4:[],5:[],6:[]},
  detailCache:{version:1,updatedAt:null,details:{}},
  quiz:null,
  loading:false
};

const emptyDB=()=>({nextUserId:1,activeUserId:null,theme:'light',users:[]});
const emptyDetailCache=()=>({version:1,updatedAt:null,details:{}});
const esc=value=>String(value).replace(/[&<>"']/g,char=>({
  '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
}[char]));
const kataToHira=value=>String(value||'').replace(/[ァ-ヶ]/g,char=>String.fromCharCode(char.charCodeAt(0)-0x60));
const normalizeReading=value=>kataToHira(String(value||'').replace(/[.\-]/g,'').trim());

function loadDB(){
  let raw=localStorage.getItem(STORE);
  if(!raw){
    raw=localStorage.getItem(LEGACY_STORE);
    if(raw)localStorage.setItem(STORE,raw);
  }
  try{state.db=raw?JSON.parse(raw):emptyDB()}catch{state.db=emptyDB()}
  if(!Array.isArray(state.db.users))state.db.users=[];
  if(!Number.isInteger(state.db.nextUserId))state.db.nextUserId=1;
  if(!state.db.users.length){
    const user=createUser();
    state.db.users.push(user);
    state.db.activeUserId=user.id;
  }
  state.user=state.db.users.find(user=>user.id===state.db.activeUserId)||state.db.users[0];
  state.db.activeUserId=state.user.id;
  saveDB();
}

function createUser(){
  return {id:state.db.nextUserId++,name:'',grade:1,learned:{},results:[],createdAt:new Date().toISOString()};
}

function saveDB(){
  localStorage.setItem(STORE,JSON.stringify(state.db));
}

function loadDetailCache(){
  try{
    const parsed=JSON.parse(localStorage.getItem(DETAIL_CACHE));
    if(parsed&&parsed.version===1&&parsed.details&&typeof parsed.details==='object'){
      state.detailCache=parsed;
      return;
    }
  }catch{}
  state.detailCache=emptyDetailCache();
}

function saveDetailCache(){
  localStorage.setItem(DETAIL_CACHE,JSON.stringify(state.detailCache));
}

function buildGradeData(){
  const source=window.MEXT_ELEMENTARY_KANJI||{};
  for(let grade=1;grade<=6;grade++)state.gradeData[grade]=[];
  for(const [kanji,entry] of Object.entries(source)){
    const allReadings=Array.isArray(entry.readings)?entry.readings:[];
    const ordinary=allReadings.filter(item=>!item.special);
    const selected=ordinary.length?ordinary:allReadings;
    const readings=[...new Set(selected.map(item=>normalizeReading(item.reading)).filter(Boolean))];
    if(entry.grade>=1&&entry.grade<=6){
      state.gradeData[entry.grade].push({k:kanji,grade:entry.grade,readings});
    }
  }
}

function allKanjiItems(){
  return [1,2,3,4,5,6].flatMap(grade=>state.gradeData[grade]);
}

function currentGradeItems(){
  return state.gradeData[state.user.grade]||[];
}

function currentLearnedItems(){
  return currentGradeItems().filter(item=>state.user.learned?.[item.k]);
}

function renderUsers(){
  const select=$('#userSelect');
  select.innerHTML=state.db.users.map(user=>
    `<option value="${user.id}">ID ${user.id}${user.name?'：'+esc(user.name):''}</option>`
  ).join('');
  select.value=String(state.user.id);
  $('#userName').value=state.user.name||'';
  $('#gradeSelect').value=String(state.user.grade);
}

function renderKanji(){
  const data=currentGradeItems();
  $('#kanjiGrid').innerHTML=data.map(item=>
    `<button class="kanji-chip button ${state.user.learned?.[item.k]?'learned':''}" data-kanji="${item.k}" type="button" title="クリックで切り替え">${item.k}</button>`
  ).join('');

  $$('[data-kanji]').forEach(button=>{
    button.onclick=()=>{
      const kanji=button.dataset.kanji;
      state.user.learned=state.user.learned||{};
      if(state.user.learned[kanji])delete state.user.learned[kanji];
      else state.user.learned[kanji]=true;
      button.classList.toggle('learned',Boolean(state.user.learned[kanji]));
      saveDB();
      renderStats();
      updateCurrentQuizAvailability();
    };
  });
}

function renderStats(){
  const total=currentGradeItems().length;
  const learned=currentLearnedItems().length;
  const results=Array.isArray(state.user.results)?state.user.results:[];
  const answered=results.reduce((sum,result)=>sum+(Number(result.answered)||0),0);
  const correct=results.reduce((sum,result)=>sum+(Number(result.correct)||0),0);
  $('#statGrade').textContent=`${state.user.grade}年生`;
  $('#statLearned').textContent=`${learned} / ${total}`;
  $('#statQuiz').textContent=String(results.length);
  $('#statRate').textContent=answered?`${Math.round(correct/answered*100)}%`:'-';
}

function controlsHtml(scope){
  return `<div class="quiz-controls">
    <label>出題形式
      <select class="quizType" data-scope="${scope}">
        <option value="reading">漢字から読みを選ぶ</option>
        <option value="kanji">読みから漢字を選ぶ</option>
        <option value="mixed">2種類を混ぜる</option>
      </select>
    </label>
    <label>問題数
      <select class="quizCount" data-scope="${scope}">
        ${[10,20,30,50,100].map(count=>`<option value="${count}">${count}</option>`).join('')}
        <option value="all">すべて</option>
      </select>
    </label>
  </div>`;
}

function renderQuizControls(){
  $('#currentQuizControls').innerHTML=controlsHtml('current');
  $('#previousQuizControls').innerHTML=controlsHtml('previous');
  updateCurrentQuizAvailability();
  const previousButton=$('.start-quiz[data-scope="previous"]');
  const disabled=state.user.grade===1;
  previousButton.disabled=disabled;
  $('#previousDescription').textContent=disabled
    ?'1年生には前の学年がありません。'
    :`1年生から${state.user.grade-1}年生までの漢字から出題します。`;
}

function updateCurrentQuizAvailability(){
  const learned=currentLearnedItems().length;
  const button=$('.start-quiz[data-scope="current"]');
  const notice=$('#currentQuizNotice');
  const available=learned>=10;
  button.disabled=!available;
  notice.classList.toggle('ready',available);
  notice.textContent=available
    ?`現在${learned}字に「習った」印があります。クイズを開始できます。`
    :`10字以上に「習った」印を付けると利用できます。現在${learned}字です（あと${10-learned}字）。`;
}

function renderResults(){
  const results=Array.isArray(state.user.results)?state.user.results:[];
  $('#resultBody').innerHTML=results.length
    ?results.map(result=>`<tr>
      <td>${new Date(result.date).toLocaleString('ja-JP')}</td>
      <td>${result.scope==='current'?`${result.grade}年生`:`1〜${result.grade-1}年生`}</td>
      <td>${({reading:'読み選択',kanji:'漢字選択',mixed:'混合'})[result.type]||result.type}</td>
      <td>${result.correct}/${result.answered}（${result.answered?Math.round(result.correct/result.answered*100):0}%）</td>
      <td>${result.interrupted?'途中終了':'完了'}</td>
    </tr>`).join('')
    :'<tr><td colspan="5">まだ結果はありません。</td></tr>';
}

function renderAll(){
  renderUsers();
  renderKanji();
  renderStats();
  renderQuizControls();
  renderResults();
}

function shuffle(values){
  for(let index=values.length-1;index>0;index--){
    const other=Math.floor(Math.random()*(index+1));
    [values[index],values[other]]=[values[other],values[index]];
  }
  return values;
}

function randomReading(item){
  if(!item.readings?.length)return '';
  return item.readings[Math.floor(Math.random()*item.readings.length)];
}

function sourceFor(scope){
  if(scope==='current')return currentLearnedItems();
  const output=[];
  for(let grade=1;grade<state.user.grade;grade++)output.push(...(state.gradeData[grade]||[]));
  return output;
}

function readingMarkup(kanji,reading){
  const normalized=normalizeReading(reading);
  const detail=state.detailCache.details[kanji];
  const kun=Array.isArray(detail?.kun_readings)?detail.kun_readings:[];
  const matched=kun.find(value=>normalizeReading(value)===normalized&&String(value).includes('.'));
  if(!matched)return `<span class="reading-stem">${esc(normalized)}</span>`;
  const cleaned=kataToHira(String(matched).replace(/-/g,''));
  const dotIndex=cleaned.indexOf('.');
  if(dotIndex<0)return `<span class="reading-stem">${esc(normalized)}</span>`;
  const stem=cleaned.slice(0,dotIndex);
  const okuri=cleaned.slice(dotIndex+1).replace(/\./g,'');
  return `<span class="reading-stem">${esc(stem)}</span>${okuri?`<span class="reading-okuri">${esc(okuri)}</span>`:''}`;
}

function createQuestions(items,count){
  return shuffle([...items]).slice(0,count).map(item=>({item,reading:randomReading(item)}));
}

function makeReadingOptions(question,source){
  const options=[{value:question.reading,item:question.item}];
  const used=new Set([question.reading]);
  const candidates=shuffle([...source.filter(item=>item.k!==question.item.k)]);
  for(const item of candidates){
    const readings=shuffle([...(item.readings||[])]);
    const reading=readings.find(value=>value&&!used.has(value));
    if(!reading)continue;
    used.add(reading);
    options.push({value:reading,item});
    if(options.length===4)break;
  }
  if(options.length<4){
    const fallback=shuffle(allKanjiItems().filter(item=>item.k!==question.item.k));
    for(const item of fallback){
      const reading=(item.readings||[]).find(value=>value&&!used.has(value));
      if(!reading)continue;
      used.add(reading);
      options.push({value:reading,item});
      if(options.length===4)break;
    }
  }
  return shuffle(options);
}

function makeKanjiOptions(question,source){
  const values=[question.item.k];
  for(const item of shuffle([...source.filter(item=>item.k!==question.item.k)])){
    if(!values.includes(item.k))values.push(item.k);
    if(values.length===4)break;
  }
  return shuffle(values.map(value=>({value,item:source.find(item=>item.k===value)||question.item})));
}

function startQuiz(scope){
  if(scope==='current'&&currentLearnedItems().length<10){
    alert('今の学年の漢字クイズは、10字以上に「習った」印を付けると利用できます。');
    updateCurrentQuizAvailability();
    return;
  }
  if(scope==='previous'&&state.user.grade===1)return;

  const type=$(`.quizType[data-scope="${scope}"]`).value;
  const countValue=$(`.quizCount[data-scope="${scope}"]`).value;
  const source=sourceFor(scope).filter(item=>item.readings?.length);
  if(source.length<4){
    alert('出題できる漢字が不足しています。');
    return;
  }
  const count=countValue==='all'?source.length:Math.min(Number(countValue),source.length);
  state.quiz={
    scope,type,total:count,index:0,correct:0,answered:0,
    questions:createQuestions(source,count),source,answers:[],
    startedAt:new Date().toISOString(),current:null
  };

  $('#quizPanel').classList.remove('hidden');
  $('#quizScope').textContent=scope==='current'?`${state.user.grade}年生`:`1〜${state.user.grade-1}年生`;
  $('#quizTitle').textContent='漢字クイズ';
  $('#quitQuizBtn').disabled=false;
  $('#quitQuizBtn').textContent='途中でやめる';
  window.scrollTo({top:$('#quizPanel').offsetTop-20,behavior:'smooth'});
  showQuestion();
}

function showQuestion(){
  const quiz=state.quiz;
  if(!quiz)return;
  if(quiz.index>=quiz.total){
    finishQuiz(false);
    return;
  }

  const question=quiz.questions[quiz.index];
  const mode=quiz.type==='mixed'?(Math.random()<.5?'reading':'kanji'):quiz.type;
  const options=mode==='reading'
    ?makeReadingOptions(question,quiz.source)
    :makeKanjiOptions(question,quiz.source);
  const correctValue=mode==='reading'?question.reading:question.item.k;
  quiz.current={question,mode,correctValue,done:false};

  $('#quizProgressText').textContent=`${quiz.index+1} / ${quiz.total}問　正解 ${quiz.correct}問`;
  $('#progressBar').style.width=`${quiz.index/quiz.total*100}%`;
  $('#questionArea').innerHTML=mode==='reading'
    ?`<div class="question-kanji">${question.item.k}</div><div class="question-note">この漢字の読みを選びましょう</div>`
    :`<div class="question-reading">${readingMarkup(question.item.k,question.reading)}</div><div class="question-note">この読みに合う漢字を選びましょう</div>`;

  $('#answerArea').innerHTML=options.map(option=>{
    const label=mode==='reading'?readingMarkup(option.item.k,option.value):esc(option.value);
    return `<button type="button" data-answer="${esc(option.value)}">${label}</button>`;
  }).join('');
  $('#feedback').textContent='';
  $('#nextBtn').classList.add('hidden');
  $$('#answerArea button').forEach(button=>button.onclick=()=>answerQuestion(button.dataset.answer));
}

function answerQuestion(value){
  const quiz=state.quiz;
  if(!quiz||quiz.current?.done)return;
  quiz.current.done=true;
  quiz.answered++;
  const correct=value===quiz.current.correctValue;
  if(correct)quiz.correct++;
  quiz.answers.push({
    kanji:quiz.current.question.item.k,
    reading:quiz.current.question.reading,
    mode:quiz.current.mode,
    selected:value,
    correct:quiz.current.correctValue,
    ok:correct
  });

  $$('#answerArea button').forEach(button=>{
    button.disabled=true;
    if(button.dataset.answer===quiz.current.correctValue)button.classList.add('correct');
    else if(button.dataset.answer===value)button.classList.add('wrong');
  });
  $('#quizProgressText').textContent=`${quiz.index+1} / ${quiz.total}問　正解 ${quiz.correct}問`;
  $('#progressBar').style.width=`${(quiz.index+1)/quiz.total*100}%`;
  $('#feedback').textContent=correct?'正解です！':`正解は「${quiz.current.correctValue}」です。`;
  $('#nextBtn').textContent=quiz.index+1>=quiz.total?'結果を見る':'次の問題';
  $('#nextBtn').classList.remove('hidden');
}

function nextQuestion(){
  if(!state.quiz)return;
  state.quiz.index++;
  showQuestion();
}

function finishQuiz(interrupted){
  const quiz=state.quiz;
  if(!quiz)return;
  const result={
    id:Date.now(),date:new Date().toISOString(),scope:quiz.scope,grade:state.user.grade,
    type:quiz.type,total:quiz.total,answered:quiz.answered,correct:quiz.correct,
    interrupted,answers:quiz.answers
  };
  state.user.results=Array.isArray(state.user.results)?state.user.results:[];
  state.user.results.unshift(result);
  saveDB();

  $('#progressBar').style.width='100%';
  $('#quizProgressText').textContent=`${quiz.answered} / ${quiz.total}問　正解 ${quiz.correct}問`;
  $('#questionArea').innerHTML=`<div class="question-reading">${quiz.correct} / ${quiz.answered}</div><div class="question-note">正答率 ${quiz.answered?Math.round(quiz.correct/quiz.answered*100):0}%${interrupted?'（途中終了）':''}</div>`;
  $('#answerArea').innerHTML='';
  $('#feedback').textContent='結果を保存しました。';
  $('#nextBtn').classList.add('hidden');
  $('#quitQuizBtn').disabled=true;
  $('#quitQuizBtn').textContent='終了済み';
  state.quiz=null;
  renderResults();
  renderStats();
}

function switchUser(id){
  state.db.activeUserId=Number(id);
  state.user=state.db.users.find(user=>user.id===state.db.activeUserId)||state.db.users[0];
  saveDB();
  renderAll();
}

function csvEscape(value){
  const text=String(value??'');
  return /[",\n]/.test(text)?`"${text.replace(/"/g,'""')}"`:text;
}

function exportCSV(users,label){
  const rows=[['record_type','user_id','user_name','grade','kanji','learned','quiz_datetime','quiz_scope','quiz_type','quiz_total','quiz_answered','quiz_correct','quiz_status']];
  users.forEach(user=>{
    for(let grade=1;grade<=6;grade++){
      (state.gradeData[grade]||[]).forEach(item=>rows.push([
        'kanji',user.id,user.name,user.grade,item.k,user.learned?.[item.k]?'1':'0','','','','','',''
      ]));
    }
    (user.results||[]).forEach(result=>rows.push([
      'quiz',user.id,user.name,user.grade,'','','',result.date,result.scope,result.type,
      result.total,result.answered,result.correct,result.interrupted?'interrupted':'completed'
    ]));
  });
  const blob=new Blob(['\ufeff'+rows.map(row=>row.map(csvEscape).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'});
  const anchor=document.createElement('a');
  anchor.href=URL.createObjectURL(blob);
  anchor.download=`kanji_learning_${label}_${new Date().toISOString().replace(/[-:T]/g,'').slice(0,14)}.csv`;
  anchor.click();
  URL.revokeObjectURL(anchor.href);
}

function formatEta(seconds){
  if(!Number.isFinite(seconds)||seconds<0)return '残り時間を計算中';
  if(seconds<60)return `残り約${Math.max(1,Math.ceil(seconds))}秒`;
  const minutes=Math.ceil(seconds/60);
  return `残り約${minutes}分`;
}

function showLoading(){
  $('#loadingOverlay').classList.remove('hidden');
  $('#loadingRetryBtn').classList.add('hidden');
  $('#loadingContinueBtn').classList.add('hidden');
  $('.loading-spinner').classList.remove('hidden');
}

function hideLoading(){
  $('#loadingOverlay').classList.add('hidden');
}

function updateLoading(done,total,itemText,startDone,startTime){
  const percent=total?Math.round(done/total*100):100;
  $('#loadingProgress').setAttribute('aria-valuenow',String(percent));
  $('#loadingProgressBar').style.width=`${percent}%`;
  $('#loadingProgressText').textContent=`全体 ${done} / ${total}件（${percent}%）`;
  $('#loadingItemText').textContent=itemText||'準備中';
  const sessionDone=done-startDone;
  const elapsed=(performance.now()-startTime)/1000;
  const rate=sessionDone>0?sessionDone/elapsed:0;
  $('#loadingEta').textContent=rate?formatEta((total-done)/rate):'残り時間を計算中';
}

async function fetchJsonWithTimeout(url,timeoutMs=15000){
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),timeoutMs);
  try{
    const response=await fetch(url,{signal:controller.signal});
    if(!response.ok)throw new Error(`HTTP ${response.status}`);
    return await response.json();
  }finally{
    clearTimeout(timer);
  }
}

async function fetchKanjiDetail(kanji){
  let lastError;
  for(let attempt=0;attempt<2;attempt++){
    try{
      const data=await fetchJsonWithTimeout(`${API_BASE}${encodeURIComponent(kanji)}`);
      return {
        on_readings:Array.isArray(data.on_readings)?data.on_readings:[],
        kun_readings:Array.isArray(data.kun_readings)?data.kun_readings:[]
      };
    }catch(error){
      lastError=error;
      if(attempt===0)await new Promise(resolve=>setTimeout(resolve,400));
    }
  }
  throw lastError;
}

async function loadReadingDetails(force=false){
  if(state.loading)return;
  state.loading=true;
  if(force){
    state.detailCache=emptyDetailCache();
    saveDetailCache();
  }

  const all=allKanjiItems();
  const missing=all.filter(item=>!state.detailCache.details[item.k]);
  const total=all.length;
  const startDone=total-missing.length;
  if(!missing.length){
    $('#dataStatus').textContent='漢字データ準備完了';
    $('#dataStatus').title='学年別配当漢字と読み補助データを利用できます';
    hideLoading();
    state.loading=false;
    return;
  }

  showLoading();
  $('#loadingTitle').textContent='漢字データを準備しています';
  $('#loadingMessage').textContent='送り仮名表示を補う読み詳細データを取得しています。';
  const startTime=performance.now();
  let cursor=0;
  let done=startDone;
  const failed=[];
  updateLoading(done,total,'取得を開始します',startDone,startTime);

  const worker=async()=>{
    while(true){
      const index=cursor++;
      if(index>=missing.length)return;
      const item=missing[index];
      try{
        state.detailCache.details[item.k]=await fetchKanjiDetail(item.k);
      }catch{
        failed.push(item.k);
      }
      done++;
      updateLoading(done,total,`「${item.k}」を処理中`,startDone,startTime);
      if(done%20===0)saveDetailCache();
    }
  };

  await Promise.all(Array.from({length:Math.min(FETCH_CONCURRENCY,missing.length)},worker));
  state.detailCache.updatedAt=new Date().toISOString();
  saveDetailCache();

  if(failed.length){
    $('#dataStatus').textContent='読み補助データ一部未取得';
    $('#dataStatus').title=`${failed.length}字分を取得できませんでした`;
    $('#loadingTitle').textContent='一部のデータを取得できませんでした';
    $('#loadingMessage').textContent=`${failed.length}字分の読み詳細を取得できませんでした。クイズは文部科学省資料の収録データだけでも利用できます。`;
    $('#loadingItemText').textContent='通信環境を確認してください';
    $('#loadingEta').textContent='';
    $('.loading-spinner').classList.add('hidden');
    $('#loadingRetryBtn').classList.remove('hidden');
    $('#loadingContinueBtn').classList.remove('hidden');
  }else{
    $('#dataStatus').textContent='漢字データ準備完了';
    $('#dataStatus').title='学年別配当漢字と読み補助データを利用できます';
    $('#loadingTitle').textContent='漢字データの準備が完了しました';
    $('#loadingMessage').textContent='端末内に保存しました。次回からは保存済みデータを利用します。';
    updateLoading(total,total,'準備完了',startDone,startTime);
    setTimeout(hideLoading,500);
  }
  state.loading=false;
}

function bind(){
  document.documentElement.dataset.theme=state.db.theme||'light';
  $('#themeSelect').value=state.db.theme||'light';
  $('#themeSelect').onchange=event=>{
    state.db.theme=event.target.value;
    document.documentElement.dataset.theme=event.target.value;
    saveDB();
  };
  $('#userSelect').onchange=event=>switchUser(event.target.value);
  $('#saveUserBtn').onclick=()=>{
    state.user.name=$('#userName').value.trim();
    state.user.grade=Number($('#gradeSelect').value);
    saveDB();
    renderAll();
  };
  $('#newUserBtn').onclick=()=>{
    const user=createUser();
    state.db.users.push(user);
    state.db.activeUserId=user.id;
    state.user=user;
    saveDB();
    renderAll();
  };
  $('#deleteUserBtn').onclick=()=>{
    if(!confirm('このユーザーと学習データを削除しますか？'))return;
    state.db.users=state.db.users.filter(user=>user.id!==state.user.id);
    if(!state.db.users.length)state.db.users.push(createUser());
    state.user=state.db.users[0];
    state.db.activeUserId=state.user.id;
    saveDB();
    renderAll();
  };
  $('#deleteAllBtn').onclick=()=>{
    if(!confirm('全ユーザー、学習状況、クイズ結果、読み詳細データを削除しますか？'))return;
    [STORE,LEGACY_STORE,DETAIL_CACHE].forEach(key=>localStorage.removeItem(key));
    location.reload();
  };
  $('#exportUserBtn').onclick=()=>exportCSV([state.user],`user${state.user.id}`);
  $('#exportAllBtn').onclick=()=>exportCSV(state.db.users,'all');
  $$('.start-quiz').forEach(button=>button.onclick=()=>startQuiz(button.dataset.scope));
  $('#nextBtn').onclick=nextQuestion;
  $('#quitQuizBtn').onclick=()=>{
    if(!state.quiz)return;
    if(confirm('ここまでの結果を保存してクイズを終了しますか？'))finishQuiz(true);
  };
  $('#clearResultsBtn').onclick=()=>{
    if(confirm('このユーザーのクイズ結果をすべて削除しますか？')){
      state.user.results=[];
      saveDB();
      renderResults();
      renderStats();
    }
  };
  $('#helpBtn').onclick=()=>$('#helpDialog').showModal();
  $('#closeHelpBtn').onclick=()=>$('#helpDialog').close();
  $('#sourceBtn').onclick=()=>$('#sourceDialog').showModal();
  $('#closeSourceBtn').onclick=()=>$('#sourceDialog').close();
  $('#refreshDataBtn').onclick=()=>{
    $('#sourceDialog').close();
    loadReadingDetails(true);
  };
  $('#loadingRetryBtn').onclick=()=>loadReadingDetails(false);
  $('#loadingContinueBtn').onclick=hideLoading;
}

async function init(){
  loadDB();
  loadDetailCache();
  buildGradeData();
  bind();
  renderAll();
  await loadReadingDetails(false);
}

init().catch(error=>{
  console.error(error);
  $('#dataStatus').textContent='漢字データ準備エラー';
  hideLoading();
});
})();
