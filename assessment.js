/* Native assessment engine V2.0: local durable journal and one server batch per level. */
(function(g){'use strict';
const prefix='amm.v2.',bank=new Map();let offset=0;
const copy=x=>JSON.parse(JSON.stringify(x));
const canonical=x=>Array.isArray(x)?'['+x.map(canonical).join(',')+']':x&&typeof x==='object'?'{'+Object.keys(x).sort().map(k=>JSON.stringify(k)+':'+canonical(x[k])).join(',')+'}':JSON.stringify(x);
const fields=['id','family','sourceNo','variant','level','type','subtopic','prompt','difficulty','active','version','timeOverride','options','parts','left','right','unit'];
function display(q){let r={};fields.forEach(k=>{if(q[k]!==undefined)r[k]=copy(q[k]);});if(r.options)r.options.sort();if(r.right)r.right.sort();if(r.parts)r.parts=r.parts.map(p=>({label:p.label,prompt:p.prompt}));return r;}
async function digest(q){let bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(canonical(display(q))));return [...new Uint8Array(bytes)].map(x=>x.toString(16).padStart(2,'0')).join('');}
function randomHex(){return [...crypto.getRandomValues(new Uint8Array(32))].map(x=>x.toString(16).padStart(2,'0')).join('');}
function shuffle(a){let b=a.slice();for(let i=b.length-1;i>0;i--){let j=Math.floor(Math.random()*(i+1));[b[i],b[j]]=[b[j],b[i]];}return b;}
function get(k){try{return JSON.parse(localStorage.getItem(prefix+k)||'null');}catch(e){return null;}}
function put(k,x){try{localStorage.setItem(prefix+k,JSON.stringify(x));}catch(e){throw Error('Penyimpanan perangkat tidak tersedia atau penuh. Jangan menutup halaman; kosongkan ruang penyimpanan browser tanpa menghapus data situs ini.');}}
function remove(k){localStorage.removeItem(prefix+k);}
function now(){return Date.now()+offset;}
function localView(state){return {...copy(state.view),nativeLocal:true};}
function stateKey(id){return 'state.'+id;}
function load(id){return get(stateKey(id));}
function save(state){state.offset=offset;put(stateKey(state.view.sessionId),state);return localView(state);}
function clear(id){if(id)remove(stateKey(id));}
async function loadBank(){try{const res=await fetch('data/questions.json',{cache:'no-cache'});if(!res.ok)throw Error('bank');const json=await res.json();put('publicBank',json);json.questions.forEach(q=>bank.set(q.id,q));}catch(e){const cached=get('publicBank');if(cached)cached.questions.forEach(q=>bank.set(q.id,q));}}
async function publicConfig(fetcher){try{const c=await fetcher();put('config',c);return c;}catch(e){const c=get('config');if(c)return c;throw e;}}
async function remote(op,payload,auth){const url=g.AMM_API_URL;if(!url||!/^https:\/\/script\.google\.com\/macros\/s\/.+\/exec$/.test(url))throw Error('URL backend belum benar.');
 const controller=new AbortController(),tid=setTimeout(()=>controller.abort(),30000);let res;
 try{res=await fetch(url,{method:'POST',headers:{'Content-Type':'text/plain;charset=UTF-8'},body:JSON.stringify({op,payload,auth}),redirect:'follow',credentials:'omit',signal:controller.signal});if(!res.ok)throw Error('HTTP '+res.status);const body=await res.json();if(!body.ok)throw Error(body.error||'Permintaan gagal.');if(body.data?.serverNow){const t=Date.parse(body.data.serverNow);if(Number.isFinite(t))offset=t-Date.now();}return body.data;}catch(e){if(e.name==='AbortError'||e.name==='TypeError'||e.name==='SyntaxError')throw Error('Koneksi API gagal. Periksa internet, deployment Apps Script dan izin Anyone. Jawaban lokal tetap disimpan.');throw e;}finally{clearTimeout(tid);}}
async function resolveQuestions(list){if(!bank.size)await loadBank();let result=[];for(const ref of list||[]){let q=bank.get(ref.id);if(!q||await digest(q)!==ref.digest)q=ref.fallback;if(!q||await digest(q)!==ref.digest)throw Error('Bank soal tidak cocok dengan versi server. Segarkan halaman atau hubungi guru.');q=display(q);if(q.options)q.options=shuffle(q.options);if(q.right)q.right=shuffle(q.right);result.push(q);}return result;}
function budget(v){const mode=v.exam.timerMode||'question';if(mode==='level')return Number((v.exam.levelTimers||{1:900,2:1200,3:900})[v.level]);if(mode==='total')return Number(v.exam.maxSessionSeconds)||2700;return Number(v.question.timeOverride)||Number(v.exam.timers[v.question.level])||40;}
function activate(state,index,started){const v=state.view;state.index=index;state.questionStarted=started;v.question=state.questions[index];v.completed=v.levelStart+index;v.cursor=v.completed;v.stage='question';const mode=v.exam.timerMode||'question',seconds=budget(v),base=mode==='level'?Date.parse(v.levelStartedAt):started;v.dueAt=new Date(mode==='total'?Date.parse(v.maxDeadline):Math.min(base+seconds*1000,Date.parse(v.maxDeadline)||Infinity)).toISOString();}
async function adopt(v){let state={view:copy(v),questions:[],answers:[],index:0,questionStarted:0};delete state.view.levelQuestions;
 if(v.stage==='question'){state.questions=await resolveQuestions(v.levelQuestions);if(!state.questions.length)throw Error('Tidak ada soal level ini.');activate(state,0,Date.parse(v.levelStartedAt)||now());}
 else {state.view.question=null;state.view.dueAt='';}save(state);return {...copy(state.view),serverNow:v.serverNow};}
function resumeLocal(id){const s=load(id);if(s){offset=Number(s.offset)||0;return localView(s);}return null;}
async function request(req,current){const p=req.payload||{},auth=req.auth||'';switch(req.op){
 case 'join':{const identity=JSON.stringify([p.examId,p.name,p.className]);let pending=get('join');if(!pending||pending.identity!==identity){pending={identity,id:'S2-'+crypto.randomUUID(),token:randomHex()};put('join',pending);}const v=await remote('v2Join',{...p,joinId:pending.id,joinToken:pending.token},'');const token=v.token;delete v.token;const out=await adopt(v);localStorage.setItem('amm.v2.student.session',JSON.stringify({sessionId:out.sessionId,token}));remove('join');return {...out,token};}
 case 'resume':{const local=resumeLocal(p.sessionId);if(local)return local;return adopt(await remote('v2Resume',p,''));}
 case 'begin':{let s=load(p.sessionId);if(s&&s.view.stage!=='instructions')return localView(s);return adopt(await remote('v2Begin',p,''));}
 case 'answer':{let s=load(p.sessionId);if(!s)throw Error('Sesi lokal tidak tersedia.');offset=Number(s.offset)||0;const v=s.view,q=v.question;if(v.stage!=='question'||q.id!==p.questionId)return localView(s);const duration=budget(v);const t=now(),due=Date.parse(v.dueAt),timeout=!!p.timeout||t>=due,elapsed=Math.min(duration,Math.max(0,(Math.min(t,due)-s.questionStarted)/1000));
 s.answers.push({questionId:q.id,response:timeout?null:p.response,timeout,seconds:elapsed});const next=s.index+1;if(next<s.questions.length&&t<Date.parse(v.maxDeadline)&&((v.exam.timerMode||'question')==='question'||t<due)){activate(s,next,t);}else{for(let i=next;i<s.questions.length;i++)s.answers.push({questionId:s.questions[i].id,response:null,timeout:true,seconds:0});v.completed=v.levelStart+s.answers.length;v.cursor=v.completed;v.question=null;v.stage='sync';v.dueAt='';}return save(s);}
 case 'sync':{const s=load(p.sessionId);if(!s||s.view.stage!=='sync')throw Error('Tidak ada batch yang menunggu sinkronisasi.');const out=await remote('v2Batch',{...p,level:s.view.level,answers:s.answers},'');return adopt(out);}
 case 'nextLevel':return adopt(await remote('v2Next',p,''));
 case 'showResult':return adopt(await remote('v2Result',p,''));
 case 'heartbeat':case 'focusEvent':return {nativeLocal:true,status:current?.status,stage:current?.stage,focusCount:current?.focusCount};
 default:return remote(req.op,p,auth);
 }}
g.NativeAssessment={request,loadBank,publicConfig,clear,display,canonical,digest,load,now,resumeLocal,cachedConfig:()=>get('config')};
})(window);
