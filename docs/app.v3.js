"use strict";
const $=id=>document.getElementById(id), el=(tag,txt,cls)=>{const t=document.createElement(tag);if(txt!==undefined)t.textContent=txt;if(cls)t.className=cls;return t};
const API=String(window.BADRAN_API||"").replace(/\/$/,""),configured=/^https:\/\/[^/]+$/.test(API),CHUNK=4*1024*1024,MAX=2*1024*1024*1024;
function read(store,k){try{return store.getItem(k)}catch{return null}}
function write(store,k,v){try{store.setItem(k,v);return true}catch{return false}}
function remove(store,k){try{store.removeItem(k)}catch{}}
let queueScope=null, restoring=false, queueLocal=true;
const MEMBER_TOKEN="bc-member-token-v2",SESSION_TOKEN="bc-token";
let token=read(sessionStorage,SESSION_TOKEN)||read(localStorage,MEMBER_TOKEN)||"",me=null,orgs=[],queue=[],running=false,paused=false,installPrompt=null,toastTimer,activePage="upload",notificationCount=null,notificationThrough=0,memberData=[],policyMember=null,statsData=null,historyOffset=null,auditOffset=null,historyGeneration=0,auditGeneration=0;
const size=n=>n==null?"غير محدد":n>=1073741824?(n/1073741824).toFixed(2)+" GB":n>=1048576?(n/1048576).toFixed(1)+" MB":n>=1024?(n/1024).toFixed(1)+" KB":n+" B";
const date=t=>new Date(t).toLocaleString("ar-EG");
const states={waiting:"جاهز للرفع",hashing:"فحص بصمة الملف",uploading:"قيد الرفع",starting:"تجهيز الرفع",retrying:"إعادة المحاولة تلقائيًا",complete:"مكتمل",duplicate:"ملف مكرر — تم تخطيه",expired:"انتهت الجلسة",paused:"متوقف مؤقتًا",error:"تعذر الرفع",trashed:"في المهملات"};
const final=x=>x.status==="complete"||x.status==="duplicate";
const demo=false; // Legacy defensive guards: preview is no longer reachable.
const admin=()=>me?.role==="admin"&&!demo;
const random=()=>crypto.randomUUID().replaceAll("-","")+crypto.randomUUID().replaceAll("-","");
function toast(s,err=false){$("toast").textContent=s;$("toast").className=err?"error":"";$("toast").hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>$("toast").hidden=true,6500)}
async function api(path,{method="GET",body,headers={}}={}){
 if(demo)throw Error("هذه معاينة فقط. لا يوجد ربط فعلي.");if(!configured)throw Error("الخادم غير مهيأ بعد");
 const h={...headers};if(token)h.Authorization="Bearer "+token;if(body&&!(body instanceof Blob)){h["Content-Type"]="application/json";body=JSON.stringify(body)}
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),120000);
 try{const r=await fetch(API+path,{method,headers:h,body,cache:"no-store",signal:controller.signal});let v;try{v=await r.json()}catch{v={error:"استجابة غير متوقعة"}}if(!r.ok){const err=Error(v.error||"تعذر الاتصال");err.status=r.status;throw err}return v}finally{clearTimeout(timer)}
}
function storeToken(role){if(role==="member"){if(write(localStorage,MEMBER_TOKEN,token))remove(sessionStorage,SESSION_TOKEN);else write(sessionStorage,SESSION_TOKEN,token)}else{remove(localStorage,MEMBER_TOKEN);write(sessionStorage,SESSION_TOKEN,token)}}
function loginAgain(err){if(err.status===401&&me&&!running){reset();toast("انتهت صلاحية الوصول؛ راجع المسؤول",true);return true}return false}
const act=f=>async e=>{e?.preventDefault();try{await f(e)}catch(err){if(!loginAgain(err))toast(err.message||"حدث خطأ",true)}};
const parts=()=>{const a=$("folder").value.split("/").map(x=>x.trim()).filter(Boolean);if(!a.length)throw Error("اكتب اسم المجلد أولًا");if($("type").value)a.push($("type").value);return a};
function fillSelect(id,items,all){const t=$(id),prev=t.value;t.replaceChildren();if(all!==undefined){const allOpt=el("option",all);allOpt.value="";t.append(allOpt)}for(const o of items){const opt=el("option",o.name);opt.value=o.id;t.append(opt)}if([...t.options].some(x=>x.value===prev))t.value=prev}
function fillOrgs(){for(const id of ["org","member-org"])fillSelect(id,orgs);fillSelect("filter-org",orgs,"كل المؤسسات");const l=$("org-list");l.replaceChildren(...orgs.map(o=>el("span",o.name)));if(!orgs.length)l.append(el("p","أضف مؤسسة أولًا","muted"));loadFolders()}
function showPolicy(){const p=me?.policy||{allowedPaths:[],quotaBytes:null};const l=$("policy-info"),lines=[];if(p.allowedPaths?.length)lines.push("المجلدات المسموح بها: "+p.allowedPaths.join("، "));if(p.quotaBytes!=null)lines.push("الحد الإجمالي: "+size(p.quotaBytes));l.textContent=lines.join(" · ");l.hidden=!lines.length}
async function loadFolders(){const l=$("folder-options");l.replaceChildren();if(demo||!$("org").value)return;try{const v=await api("/api/folders?org="+encodeURIComponent($("org").value));for(const p of new Set([...(v.paths||[]),...(v.allowedPaths||[])])){const o=el("option");o.value=p;l.append(o)}}catch(err){if(err.status===401)loginAgain(err)}}
function showMemberRole(){const title=me?.jobTitle||"عضو الفريق",team=me?.teamRole; $("role").textContent=me?.role==="admin"?"مدير النظام":[title,team,"رفع فقط"].filter(Boolean).join(" · ");}
function show(){const isAdmin=me.role==="admin";$("login").hidden=true;$("workspace").hidden=false;$("logout").hidden=false;for(const id of ["admin-nav","stats-nav","devices-nav","audit-nav"])$(id).hidden=!isAdmin;showMemberRole();if($("member-profile-fields"))$("member-profile-fields").hidden=!me.profileSupported;$("welcome").textContent="مرحبًا، "+me.name;$("drive-status").textContent=me.driveConnected?"Google Drive متصل":"Google Drive غير متصل";$("drive-status").className="pill"+(me.driveConnected?" ok":"");$("connect-drive").disabled=me.driveConnected||demo;$("export-history").hidden=!admin();$("filter-org-wrap").hidden=!isAdmin;$("filter-member-wrap").hidden=!isAdmin;showPolicy();fillOrgs();page("upload");if(admin()){refreshMemberData().catch(()=>{});pollNotifications().catch(()=>{})}}
async function loadMe(){const v=await api("/api/me");me={...v.user,profileSupported:!!v.features?.memberProfiles,driveConnected:v.driveConnected,policy:v.policy||{quotaBytes:null,allowedPaths:[]}};orgs=v.orgs;storeToken(me.role);$("retry-login").hidden=true;show();await restoreQueue();refreshPush().catch(()=>{})}
async function retryLogin(){if(!token)return;try{await loadMe()}catch(err){if(err.status===401){reset();toast("سجل الدخول مرة أخرى",true)}else{$("retry-login").hidden=false;toast("تعذر الاتصال مؤقتًا؛ تسجيل الدخول محفوظ",true)}}}
function page(name){if(!["upload","history"].includes(name)&&me?.role!=="admin")return;activePage=name;for(const p of ["upload","history","admin","stats","devices","audit"]){$("page-"+p).hidden=p!==name;document.querySelector('[data-page="'+p+'"]').classList.toggle("selected",p===name)}if(name==="history")loadHistory(true);if(name==="admin")members();if(name==="stats"){loadStats();pollNotifications().catch(()=>{})}if(name==="devices")loadDevices();if(name==="audit")loadAudit(true)}
function reset(){if(queueScope)BCQueue.forget(queueScope).catch(()=>{});queueScope=null;paused=true;me=null;token="";queue=[];notificationCount=null;notificationThrough=0;remove(sessionStorage,SESSION_TOKEN);remove(localStorage,MEMBER_TOKEN);$("workspace").hidden=true;$("login").hidden=false;$("logout").hidden=true;$("code").value="";$("invite").hidden=true;$("invite-code").value="";$("retry-login").hidden=true;$("notification-badge").hidden=true;renderQueue()}
$("setup").hidden=configured;
$("login-form").addEventListener("submit",act(async()=>{const v=await api("/api/login",{method:"POST",body:{code:$("code").value.trim()}});token=v.token;storeToken(v.role);$("code").value="";await retryLogin()}));
$("retry-login").onclick=retryLogin;
$("demo")?.remove(); // Also safe with an older cached HTML shell.
$("demo-banner")?.remove();
$("logout").onclick=act(async()=>{if(running){toast("أوقف الرفع مؤقتًا قبل الخروج",true);return}if(!demo){try{await api("/api/logout",{method:"POST"})}catch(err){if(err.status!==401)throw Error("تعذر إنهاء الجلسة على الخادم؛ اتصل بالإنترنت وحاول مجددًا")}}reset()});
document.querySelectorAll("nav button").forEach(b=>b.onclick=()=>page(b.dataset.page));
$("org").onchange=loadFolders;
$("make-folder").onclick=act(async()=>{if(!me.driveConnected)throw Error("يلزم ربط Google Drive أولًا");if(!$("org").value)throw Error("اختر المؤسسة");const x=await api("/api/folders",{method:"POST",body:{org:$("org").value,parts:parts()}});toast("تم إنشاء "+x.path);await loadFolders()});
$("choose").onclick=()=>$("files").click();$("camera").onclick=()=>$("capture").click();if($("video-camera"))$("video-camera").onclick=()=>$("video-capture").click();$("directory").onclick=()=>$("dir-files").click();
function addFiles(files){if(running){toast("أوقف الرفع قبل إضافة ملفات",true);return}for(const f of files){if(f.size<1||f.size>MAX){toast("ملف غير مدعوم: "+f.name,true);continue}queue.push({file:f,name:f.name,offset:0,status:"waiting",relative:f.webkitRelativePath?.split("/").slice(0,-1)||[]})}renderQueue()}
for(const id of ["files","capture","video-capture","dir-files"])if($(id))$(id).onchange=e=>{addFiles([...e.target.files]);e.target.value=""};
const drop=$("drop");drop.ondragover=e=>{e.preventDefault();drop.classList.add("drag")};drop.ondragleave=()=>drop.classList.remove("drag");drop.ondrop=e=>{e.preventDefault();drop.classList.remove("drag");addFiles([...e.dataTransfer.files])};
const percent=(offset,total,done)=>done?100:total>0?Math.min(99,Math.max(0,Math.floor(100*offset/total))):0;
function renderQueue(){const q=$("queue");q.replaceChildren();queue.forEach((x,i)=>{const item=el("div",undefined,"file-row"),input=el("input");input.value=x.name;input.maxLength=250;input.setAttribute("aria-label","اسم الملف "+(i+1));input.disabled=running||!!x.id||final(x)||!!x.key||!!x.localKey;input.oninput=()=>x.name=input.value;const line=el("div",undefined,"status-line");line.append(el("span",(states[x.status]||x.status)+(x.error?" — "+x.error:"")),el("span",percent(x.offset,x.file.size,final(x))+"% · "+size(x.offset)+" / "+size(x.file.size)));const pr=el("progress");pr.max=x.file.size;pr.value=x.offset;pr.setAttribute("aria-label","تقدم رفع "+x.name);item.append(input,line,pr);if(x.relative.length)item.append(el("small",x.relative.join(" / "),"muted"));if(!running&&!final(x)){const b=el("button","إزالة من القائمة","secondary");b.onclick=()=>{if(x.localKey)BCQueue.del(x.localKey).catch(()=>{});queue.splice(i,1);renderQueue()};item.append(b)}q.append(item)});$("start").disabled=running||!queue.some(x=>!final(x));$("start").textContent=queue.some(x=>x.id&&!final(x))?"استكمال الرفع":"بدء الرفع";$("pause").disabled=!running;$("stat-count").textContent=queue.length;const total=queue.reduce((n,x)=>n+x.file.size,0),uploaded=queue.reduce((n,x)=>n+Math.min(x.file.size,Math.max(0,x.offset||0)),0),pct=percent(uploaded,total,queue.length>0&&queue.every(final));$("stat-size").textContent=size(total);if($("stat-percent"))$("stat-percent").textContent=pct+"%";if($("stat-progress"))$("stat-progress").value=pct;$("stat-done").textContent=queue.filter(x=>x.status==="complete").length+(queue.some(x=>x.status==="duplicate")?" · مكرر "+queue.filter(x=>x.status==="duplicate").length:"")}
const hex=a=>Array.from(new Uint8Array(a)).map(v=>v.toString(16).padStart(2,"0")).join("");
async function digestFile(file){const hashes=[];for(let off=0;off<file.size;off+=CHUNK){if(paused)throw Error("تم إيقاف الرفع");hashes.push(hex(await crypto.subtle.digest("SHA-256",await file.slice(off,off+CHUNK).arrayBuffer())))}return hex(await crypto.subtle.digest("SHA-256",new TextEncoder().encode("BC2:"+file.size+":"+hashes.join(":"))))}
function resumeSet(k,v){try{localStorage.setItem(k,JSON.stringify(v))}catch{}}
function resumeGet(k){try{return JSON.parse(localStorage.getItem(k)||"null")}catch{return null}}
function resumeRemove(k){remove(localStorage,k)}
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
function retryable(err){return !err.status||err.status===408||err.status===409||err.status===429||err.status>=500}
async function waitRetry(x,attempt){
 x.status="retrying";x.error=navigator.onLine?"المحاولة "+attempt:"في انتظار الإنترنت";renderQueue();
 let until=Date.now()+Math.min(20000,700*2**attempt);
 while(!paused&&(!navigator.onLine||Date.now()<until))await sleep(500);
 if(paused)throw Error("تم إيقاف الرفع");
}
function saveResume(x){resumeSet(x.key,{id:x.id||null,requestKey:x.requestKey})}
function restartUpload(x){x.id=null;x.offset=0;x.requestKey=random();saveResume(x)}
async function uploadOne(x,org,base){
 x.path=x.path||[...base,...x.relative];x.org=x.org||org;
 if(!x.fingerprint){x.status="hashing";x.error="";renderQueue();x.fingerprint=await digestFile(x.file)}
 if(!x.key){
  x.key="bc2-upload:"+JSON.stringify([me.id,x.org,x.path,x.name,x.file.size,x.fingerprint]);let prev=resumeGet(x.key);
  if(!prev){const first=new Uint8Array(await x.file.slice(0,65536).arrayBuffer()),last=new Uint8Array(await x.file.slice(Math.max(0,x.file.size-65536)).arrayBuffer()),raw=new Uint8Array(first.length+last.length);raw.set(first);raw.set(last,first.length);const old=hex(await crypto.subtle.digest("SHA-256",raw));x.legacyKey="bc-upload:"+JSON.stringify([me.id,x.org,x.path,x.name,x.file.size,old]);const legacy=resumeGet(x.legacyKey);if(legacy?.id)prev={id:legacy.id};}
  x.requestKey=prev?.requestKey||random();x.id=prev?.id||null;saveResume(x);
 }
 let attempts=0,needsProbe=!!x.id;
 while(!paused&&!final(x)){
  try{
   if(!navigator.onLine)await waitRetry(x,0);
   if(!x.id){
    const v=await api("/api/uploads",{method:"POST",body:{org:x.org,parts:x.path,name:x.name,mime:x.file.type||"application/octet-stream",size:x.file.size,fingerprint:x.fingerprint,requestKey:x.requestKey}});
    if(v.duplicate){x.status="duplicate";x.offset=x.file.size;resumeRemove(x.key);toast("تم تخطي ملف مكرر: "+x.name);break}
    x.id=v.id;x.offset=v.offset;x.status=v.status;saveResume(x);needsProbe=false;
   }
   if(needsProbe&&x.id){const s=await api("/api/uploads/"+x.id+"/status");x.offset=s.offset;x.status=s.status;needsProbe=false}
   if(final(x))break;
   x.status="uploading";x.error="";renderQueue();
   if(x.offset>=x.file.size){needsProbe=true;throw Error("لم يؤكد الخادم اكتمال الملف")}
   const end=Math.min(x.file.size,x.offset+CHUNK),v=await api("/api/uploads/"+x.id+"/chunk",{method:"PUT",headers:{"Content-Range":"bytes "+x.offset+"-"+(end-1)+"/"+x.file.size,"Content-Type":"application/octet-stream"},body:x.file.slice(x.offset,end)});
   if(v.offset<=x.offset&&v.status!=="complete")throw Error("لم يؤكد الخادم الجزء السابق");
   x.offset=v.offset;x.status=v.status;attempts=0;renderQueue();
  }catch(err){
   if(paused)break;
   if(err.status===410||err.status===404&&x.id){restartUpload(x);needsProbe=false;if(++attempts>5)throw err;await waitRetry(x,attempts);continue}
   if(!retryable(err)||++attempts>5)throw err;
   needsProbe=!!x.id;await waitRetry(x,attempts);
  }
 }
 if(x.status==="complete"){resumeRemove(x.key);if(x.legacyKey)resumeRemove(x.legacyKey);toast("تم حفظ "+x.name)}else if(paused)x.status="paused";
}
function localMessage(t){$("queue-storage").textContent=t}
async function restoreQueue(){
 if(demo||!token||!me)return;const current=token;restoring=true;try{queueScope=await BCQueue.scope(token);const found=await BCQueue.list(queueScope);if(current!==token)return;for(const x of found){if(queue.some(q=>q.localKey===x.key))continue;queue.push({...x,localKey:x.key,relative:x.relative||[],key:undefined,offset:x.offset||0});if(final(x))BCQueue.del(x.key).catch(()=>{})}renderQueue();if(found.length)localMessage("تم استرجاع طابور الرفع من الجهاز");if(found.some(x=>x.started&&!final(x)))setTimeout(()=>{if(!running&&me&&navigator.onLine)startUploads(true).catch(e=>toast(e.message,true))},100)}catch{queueLocal=false;localMessage("تعذر الوصول إلى التخزين المحلي؛ الرفع المباشر متاح.")}finally{restoring=false}
}
async function persistItem(x,org,base){
 if(!queueScope||!queueLocal)return null;
 x.org=x.org||org;x.path=x.path||[...base,...x.relative];x.started=true;x.localKey=x.localKey||queueScope+":"+BCQueue.random();
 const prior=await BCQueue.get(x.localKey);
 if(prior?.prepared){prior.started=true;prior.status=prior.status==="error"?"waiting":prior.status;await BCQueue.put(prior);return prior}
 // Preserve V2 resumable IDs and request keys for files selected again.
 if(!x.fingerprint){x.status="hashing";renderQueue();x.fingerprint=await digestFile(x.file)}
 const v2Key="bc2-upload:"+JSON.stringify([me.id,x.org,x.path,x.name,x.file.size,x.fingerprint]);let prev=resumeGet(v2Key);
 if(!prev){const first=new Uint8Array(await x.file.slice(0,65536).arrayBuffer()),last=new Uint8Array(await x.file.slice(Math.max(0,x.file.size-65536)).arrayBuffer()),raw=new Uint8Array(first.length+last.length);raw.set(first);raw.set(last,first.length);const old=hex(await crypto.subtle.digest("SHA-256",raw));prev=resumeGet("bc-upload:"+JSON.stringify([me.id,x.org,x.path,x.name,x.file.size,old]))}
 const row={key:x.localKey,scope:queueScope,prepared:true,file:x.file,name:x.name,relative:x.relative,org:x.org,path:x.path,status:"waiting",offset:0,fingerprint:x.fingerprint,requestKey:prev?.requestKey||BCQueue.random(),id:prev?.id||null,started:true};
 await BCQueue.put(row);x.key=v2Key;saveResume({...x,id:row.id,requestKey:row.requestKey});return row;
}
async function syncRegister(){try{if(me?.role!=="member"||!queueScope||!navigator.locks||!("serviceWorker" in navigator))return;const reg=await navigator.serviceWorker.getRegistration();if(reg?.sync)await reg.sync.register("bc-v3-upload")}catch{}}
async function durableUpload(x,row){
 const a={token,api:API};if(me.role==="member")await BCQueue.authorize(queueScope,token,API).catch(()=>{});syncRegister();
 await BCQueue.lock(queueScope,async()=>{
  let state=await BCQueue.get(row.key);if(!state)return;let attempts=0;
  while(!paused&&state.started&&!final(state)){
   try{if(!navigator.onLine)await waitRetry(x,0);state=await BCQueue.step(a,state);attempts=0;Object.assign(x,{id:state.id,offset:state.offset,status:state.status,error:state.error||""});renderQueue()}
   catch(err){if(!retryable(err)&&err.status!==410&&err.status!==404||++attempts>5)throw err;state=await BCQueue.get(row.key);if(!state)throw err;await waitRetry(x,attempts)}
  }
  if(final(state)){x.started=false;Object.assign(x,{id:state.id,offset:state.offset,status:state.status});if(x.key)resumeRemove(x.key);await BCQueue.del(row.key);toast(state.status==="complete"?"تم حفظ "+x.name:"تم تخطي ملف مكرر");}
  else if(paused){state.started=false;state.status="paused";await BCQueue.put(state);x.status="paused"}
 });
}
$("pause").onclick=()=>{paused=true;for(const x of queue)if(x.localKey&&!final(x)){x.started=false;BCQueue.get(x.localKey).then(v=>{if(v){v.started=false;return BCQueue.put(v)}}).catch(()=>{})}toast("سيتم التوقف بعد انتهاء الجزء الحالي")};
async function startUploads(auto=false){
 if(!me?.driveConnected)throw Error("Google Drive غير متصل، لا يمكن رفع الملفات الآن");if(running)return;if(restoring)throw Error("انتظر استعادة قائمة الرفع");const org=$("org").value;if(!org)throw Error("اختر المؤسسة");const base=queue.some(x=>!final(x)&&!x.path)?parts():[];running=true;paused=false;let unauthorized=false;
 for(const id of ["org","folder","type","choose","camera","video-camera","directory","make-folder"])if($(id))$(id).disabled=true;renderQueue();
 try{
 // Stage every selected file before uploading the first one. No new destination is inferred on restore.
 if(!auto&&!demo&&queueScope&&queueLocal)for(const x of queue){if(final(x)||x.localKey)continue;try{x.org=x.org||org;x.path=x.path||[...base,...x.relative];x.localKey=queueScope+":"+BCQueue.random();x.started=true;await BCQueue.put({key:x.localKey,scope:queueScope,prepared:false,file:x.file,name:x.name,relative:x.relative,org:x.org,path:x.path,status:"waiting",offset:0,started:true})}catch{x.localKey=null;localMessage("بعض الملفات لم تُحفظ محليًا بسبب مساحة الجهاز؛ تحتاج لإعادة اختيارها عند الإغلاق.")}}
 for(const x of queue){if(paused)break;if(final(x))continue;try{let row=null;if(auto&&!x.started)continue;
 if(!demo&&queueScope&&queueLocal){try{row=await persistItem(x,org,base);localMessage("الطابور محفوظ على هذا الجهاز؛ يمكن متابعة الرفع عند العودة.")}catch(e){if(paused||x.localKey&&await BCQueue.get(x.localKey).catch(()=>null))throw e;localMessage("مساحة الجهاز لا تكفي لحفظ هذا الملف؛ يعتمد الاستكمال على إعادة اختياره.");}}
 if(row)await durableUpload(x,row);else if(!auto)await uploadOne(x,org,base)
 }catch(err){if(paused){x.status="paused";break}x.status="error";x.error=err.message||"تعذر الرفع";toast(x.error,true);if(err.status!==401&&"Notification" in window&&Notification.permission==="granted"&&"serviceWorker" in navigator)navigator.serviceWorker.getRegistration().then(r=>r?.showNotification("BADRAN CLOUD",{body:"تعذر استكمال رفع ملف. افتح التطبيق للمراجعة.",icon:"./icon-192.png",tag:"bc-upload-error"})).catch(()=>{});if(err.status===401){unauthorized=true;break}}renderQueue()}}
 finally{running=false;for(const id of ["org","folder","type","choose","camera","video-camera","directory","make-folder"])if($(id))$(id).disabled=false;renderQueue();if(unauthorized){reset();toast("تم إيقاف الوصول؛ راجع المسؤول",true)}else loadFolders()}
}
$("start").onclick=act(()=>startUploads(false));
function historyQuery(offset=0,limit=100){const f=new URLSearchParams({limit:String(limit),offset:String(offset)});if($("search").value.trim())f.set("q",$("search").value.trim());if($("filter-status").value)f.set("status",$("filter-status").value);if(admin()){if($("filter-org").value)f.set("org",$("filter-org").value);if($("filter-member").value)f.set("member",$("filter-member").value)}if($("filter-from").value)f.set("from",String(new Date($("filter-from").value+"T00:00:00").getTime()));if($("filter-to").value)f.set("to",String(new Date($("filter-to").value+"T23:59:59.999").getTime()));return f}
function archiveRecord(x){const box=el("article",undefined,"record");box.append(el("h3",x.name),el("div",x.folder+" · "+size(x.size)+" · "+(states[x.status]||x.status),"muted"),el("small",date(x.created)+(x.uploader?" · "+x.uploader+" · "+x.organization:""),"muted"));if(admin()&&x.status==="complete"&&x.driveId){const a=el("a","فتح الملف في Google Drive");a.href="https://drive.google.com/open?id="+encodeURIComponent(x.driveId);a.target="_blank";a.rel="noopener noreferrer";const b=el("button","نقل إلى المهملات","danger");b.onclick=act(async()=>{if(!confirm("نقل "+x.name+" إلى مهملات Google Drive؟"))return;await api("/api/admin/trash",{method:"POST",body:{id:x.id}});await loadHistory(true)});box.append(a,b)}return box}
async function loadHistory(resetPage=true){const list=$("history"),gen=++historyGeneration,offset=resetPage?0:historyOffset;if(offset==null)return;$("history-more").hidden=true;if(resetPage)list.replaceChildren(el("p","جاري التحميل…","muted"));if(demo){list.replaceChildren(el("p","لا توجد عمليات رفع حقيقية في المعاينة.","muted"));return}try{const v=await api("/api/uploads?"+historyQuery(offset));if(gen!==historyGeneration)return;if(resetPage)list.replaceChildren();if(!v.uploads.length&&!offset)list.append(el("p","لا توجد ملفات مطابقة.","muted"));for(const x of v.uploads)list.append(archiveRecord(x));historyOffset=v.nextOffset??null;$("history-more").hidden=historyOffset===null}catch(err){if(!loginAgain(err))list.replaceChildren(el("p",err.message,"muted"))}}
$("history-filter").onsubmit=act(()=>loadHistory(true));$("refresh-history").onclick=()=>loadHistory(true);$("history-more").onclick=()=>loadHistory(false);
const exportName=n=>"BADRAN-CLOUD-"+n+"-"+new Date().toISOString().slice(0,10);
async function collect(path,key,makeParams,max=10000){let data=[],offset=0;do{const v=await api(path+"?"+makeParams(offset,300));data.push(...v[key]);offset=v.nextOffset??null;if(data.length>=max){toast("وصل التصدير إلى حد "+max+" صف؛ استخدم فلترًا أضيق");break}}while(offset!==null);return data.slice(0,max)}
$("export-history").onclick=act(async()=>{if(!admin())return;const data=await collect("/api/uploads","uploads",(o,l)=>historyQuery(o,l));BC_XLSX.download([["الملف","المجلد","الحجم (بايت)","الحالة","العضو","المؤسسة","تاريخ الإنشاء"],...data.map(x=>[x.name,x.folder,x.size,states[x.status]||x.status,x.uploader,x.organization,date(x.created)])],exportName("archive"),"الأرشيف")});
$("connect-drive").onclick=act(async()=>{const v=await api("/api/admin/oauth",{method:"POST"});if(v.connected){await loadMe();toast("تم ربط Google Drive");return}const u=new URL(v.url);if(u.origin!=="https://accounts.google.com")throw Error("رابط غير صالح");location.assign(u.href)});
$("org-form").onsubmit=act(async()=>{const v=await api("/api/admin/orgs",{method:"POST",body:{name:$("org-name").value}});orgs.push(v);$("org-name").value="";fillOrgs();toast("تم إنشاء المؤسسة")});
$("member-form").onsubmit=act(async()=>{const v=await api("/api/admin/members",{method:"POST",body:{name:$("member-name").value,org:$("member-org").value,...(me.profileSupported?{jobTitle:$("member-title").value,teamRole:$("member-team-role").value}:{})}});$("member-name").value="";if($("member-title"))$("member-title").value="";if($("member-team-role"))$("member-team-role").value="";$("invite").hidden=false;$("invite-code").value=v.code;toast("تم إنشاء حساب العضو");await members()});
$("copy-code").onclick=act(async()=>{await navigator.clipboard.writeText($("invite-code").value);toast("تم نسخ الرمز")});
async function refreshMemberData(){if(!admin())return;const v=await api("/api/admin/members");memberData=v.members;fillSelect("filter-member",[...memberData,{id:"admin",name:"Abdo Badran — المدير"}],"كل الأعضاء");fillSelect("device-member",memberData,"كل الأجهزة")}
let profileMember=null;
function openProfile(x){profileMember=x;$("profile-member").textContent=x.name;$("profile-title").value=x.jobTitle||"";$("profile-team-role").value=x.teamRole||"";$("profile-dialog").showModal()}
if($("close-profile"))$("close-profile").onclick=()=>$("profile-dialog").close();if($("profile-form"))$("profile-form").onsubmit=act(async()=>{if(!profileMember||!admin()||!me.profileSupported)return;await api("/api/admin/members/"+profileMember.id+"/profile",{method:"PUT",body:{jobTitle:$("profile-title").value,teamRole:$("profile-team-role").value}});$("profile-dialog").close();toast("تم حفظ الدور والمسمى");await members()});
function openPolicy(x){policyMember=x;$("policy-member").textContent=x.name+" · "+x.organization;$("policy-quota").value=x.quotaBytes==null?"":Math.round(x.quotaBytes/1048576);let paths=[];try{paths=JSON.parse(x.allowed_paths||"[]")}catch{}$("policy-paths").value=paths.join("\n");$("policy-dialog").showModal()}
$("close-policy").onclick=()=>$("policy-dialog").close();
$("policy-form").onsubmit=act(async()=>{if(!policyMember)return;const q=$("policy-quota").value;await api("/api/admin/members/"+policyMember.id+"/policy",{method:"PUT",body:{quotaBytes:q===""?null:Number(q)*1048576,allowedPaths:$("policy-paths").value.split("\n").map(v=>v.trim()).filter(Boolean)}});$("policy-dialog").close();toast("تم حفظ الصلاحيات");await members()});
async function members(){const list=$("member-list");list.replaceChildren();if(demo){list.append(el("p","لا توجد حسابات حقيقية في المعاينة.","muted"));return}try{await refreshMemberData();if(!memberData.length)list.append(el("p","لا يوجد أعضاء حتى الآن.","muted"));for(const x of memberData){const r=el("div",undefined,"member-row");r.append(el("strong",x.name),...(x.jobTitle||x.teamRole?[el("small",[x.jobTitle,x.teamRole].filter(Boolean).join(" · "),"muted")]:[]),el("small",x.organization+" · "+(x.active?"مفعل":"متوقف")+" · الحد: "+size(x.quotaBytes),"muted"));const buttons=el("div",undefined,"button-row"),b=el("button",x.active?"إيقاف الوصول":"إعادة التفعيل",x.active?"danger":"secondary"),p=el("button","الصلاحيات والمساحة","secondary"),d=el("button","الأجهزة","secondary");b.onclick=act(async()=>{if(x.active&&!confirm("إيقاف كل أجهزة "+x.name+"؟"))return;await api("/api/admin/members/"+x.id,{method:"PATCH",body:{active:!x.active}});await members()});p.onclick=()=>openPolicy(x);d.onclick=()=>{$("device-member").value=x.id;page("devices")};buttons.append(b,p,d);if(me.profileSupported&&$("profile-dialog")){const profile=el("button","تعديل الدور والمسمى","secondary");profile.onclick=()=>openProfile(x);buttons.append(profile)}r.append(buttons);list.append(r)}}catch(err){if(!loginAgain(err))list.append(el("p",err.message,"muted"))}}
$("refresh-members").onclick=members;
function metric(label,v){const d=el("div",undefined,"metric");d.append(el("small",label,"muted"),el("strong",v));return d}
function table(headers,rows){const t=el("table",undefined,"data-table"),thead=el("thead"),tr=el("tr");for(const h of headers)tr.append(el("th",h));thead.append(tr);t.append(thead);const tbody=el("tbody");for(const r of rows){const row=el("tr");for(const v of r)row.append(el("td",String(v??"—")));tbody.append(row)}t.append(tbody);return t}
async function loadStats(){const summary=$("stats-summary");if(demo){summary.replaceChildren(el("p","بيانات حقيقية بعد تسجيل الدخول","muted"));return}try{const v=await api("/api/admin/stats");statsData=v;summary.replaceChildren(metric("ملفات مكتملة",v.total.files),metric("إجمالي الأرشيف",size(v.total.bytes)),metric("ملفات قيد الرفع",v.pending.files),metric("مساحة محجوزة",size(v.pending.bytes)));const chart=$("stats-chart");chart.replaceChildren();const max=Math.max(1,...v.byMember.map(m=>m.bytes));for(const m of v.byMember){const b=el("button",undefined,"chart-row");const p=el("progress");p.max=max;p.value=m.bytes;p.setAttribute("aria-label",m.name+" "+size(m.bytes));b.append(el("span",m.name),p,el("strong",size(m.bytes)));b.onclick=()=>{fillSelect("filter-member",[...memberData,{id:"admin",name:"Abdo Badran — المدير"}],"كل الأعضاء");$("filter-member").value=m.id;page("history")};chart.append(b)}$("stats-members").replaceChildren(table(["العضو","المؤسسة","ملفات مكتملة","حجم الملفات","محجوز","الحد"],v.byMember.map(x=>[x.name,x.organization,x.files,size(x.bytes),size(x.reservedBytes),size(x.quotaBytes)])))}catch(err){if(!loginAgain(err))summary.replaceChildren(el("p",err.message,"muted"))}}
$("refresh-stats").onclick=loadStats;
$("export-stats").onclick=act(async()=>{const v=await api("/api/admin/stats");BC_XLSX.download([["العضو","المؤسسة","الملفات المكتملة","الحجم بالبايت","المحجوز بالبايت","الحد بالبايت"],...v.byMember.map(x=>[x.name,x.organization,x.files,x.bytes,x.reservedBytes,x.quotaBytes??"غير محدد"])],exportName("stats"),"الإحصائيات")});
$("refresh-storage").onclick=act(async()=>{const l=$("storage-info");l.replaceChildren(el("p","جاري قراءة مساحة الحساب…","muted"));try{const v=await api("/api/admin/storage"),m=el("div",undefined,"metric-grid");m.append(metric("إجمالي الحد",size(v.limit)),metric("الاستخدام الفعلي",size(v.used)),metric("المتبقي",size(v.remaining)),metric("داخل Drive",size(v.driveUsed)));l.replaceChildren(m);if(v.limit!==null&&v.limit>0){const p=el("progress");p.max=v.limit;p.value=Math.min(v.used,v.limit);p.setAttribute("aria-label","استخدام مساحة Google Drive");l.append(p)}l.append(el("p","آخر قراءة: "+date(v.checkedAt)+" · أرقام حساب Google بالكامل، وليس ملفات التطبيق وحدها.","small muted"))}catch(err){l.replaceChildren(el("p",err.message,"muted"));throw err}});
async function pollNotifications(){if(!admin()||document.hidden)return;const v=await api("/api/admin/notifications");$("notification-badge").textContent=v.count>99?"99+":String(v.count);$("notification-badge").hidden=!v.count;notificationThrough=v.through;const l=$("notification-list");l.replaceChildren();if(!v.items.length)l.append(el("p","لا توجد ملفات جديدة غير مقروءة.","muted"));for(const x of v.items){const r=el("article",undefined,"record");r.append(el("h3",x.name),el("small",x.uploader+" · "+x.folder+" · "+size(x.size)+" · "+date(x.updated),"muted"));l.append(r)}if(notificationCount!==null&&v.count>notificationCount){toast("وصلت ملفات جديدة إلى الأرشيف");if(read(localStorage,"bc-notify")==="yes"&&"Notification" in window&&Notification.permission==="granted"){try{new Notification("BADRAN CLOUD",{body:"وصلت ملفات جديدة إلى الأرشيف."})}catch{}}}notificationCount=v.count}
$("read-notifications").onclick=act(async()=>{if(!notificationThrough)return;await api("/api/admin/notifications/read",{method:"POST",body:{through:notificationThrough}});await pollNotifications()});
$("desktop-notifications").onclick=act(async()=>{if(!("Notification" in window)){toast("المتصفح لا يدعم التنبيهات المباشرة؛ الإشعارات داخل التطبيق متاحة",true);return}const p=await Notification.requestPermission();if(p==="granted"){write(localStorage,"bc-notify","yes");toast("تم تفعيل تنبيهات المتصفح أثناء فتح التطبيق")}else toast("ستظل الإشعارات داخل التطبيق متاحة",true)});
async function loadDevices(){const l=$("device-list");if(demo){l.replaceChildren(el("p","لا توجد أجهزة حقيقية في المعاينة.","muted"));return}try{const member=$("device-member").value,v=await api("/api/admin/devices"+(member?"?member="+encodeURIComponent(member):""));l.replaceChildren();if(!v.devices.length)l.append(el("p","لا توجد جلسات نشطة.","muted"));for(const x of v.devices){const r=el("article",undefined,"record");r.append(el("h3",x.name+" · "+x.label),el("div",x.role==="admin"?"مدير النظام":"عضو الفريق","muted"),el("small","الدخول: "+date(x.created)+" · آخر نشاط: "+date(x.lastSeen),"muted"));const b=el("button",x.current?"جهازك الحالي":"إيقاف الجهاز","danger");b.disabled=x.current;b.onclick=act(async()=>{if(!confirm("إنهاء جلسة هذا الجهاز؟"))return;await api("/api/admin/devices/"+x.id,{method:"DELETE"});await loadDevices();toast("تم إيقاف الجهاز")});r.append(b);l.append(r)}}catch(err){if(!loginAgain(err))l.replaceChildren(el("p",err.message,"muted"))}}
$("refresh-devices").onclick=loadDevices;$("device-member").onchange=loadDevices;
const auditLabels={login:"تسجيل الدخول",logout:"تسجيل الخروج",org_create:"إنشاء مؤسسة",member_create:"إنشاء عضو",member_profile:"تعديل الدور والمسمى",member_disable:"إيقاف عضو",member_enable:"إعادة تفعيل عضو",device_revoke:"إيقاف جهاز",policy_update:"تحديث صلاحيات العضو",file_trash:"نقل ملف إلى المهملات",folder_create:"إنشاء مجلد",drive_connect:"ربط Google Drive",upload_start:"بدء رفع إداري"};
async function loadAudit(resetPage=true){const l=$("audit-list"),gen=++auditGeneration,off=resetPage?0:auditOffset;if(off==null)return;$("audit-more").hidden=true;if(demo){l.replaceChildren(el("p","لا توجد عمليات حقيقية في المعاينة.","muted"));return}try{const v=await api("/api/admin/audit?limit=100&offset="+off);if(gen!==auditGeneration)return;if(resetPage)l.replaceChildren();for(const a of v.events){const r=el("article",undefined,"record");r.append(el("h3",auditLabels[a.action]||a.action),el("small",a.actorName+" · "+date(a.created),"muted"),el("div",a.detail||a.target.slice(0,12),"muted"));l.append(r)}if(!v.events.length&&!off)l.append(el("p","لا توجد عمليات مسجلة بعد.","muted"));auditOffset=v.nextOffset??null;$("audit-more").hidden=auditOffset===null}catch(err){if(!loginAgain(err))l.replaceChildren(el("p",err.message,"muted"))}}
$("refresh-audit").onclick=()=>loadAudit(true);$("audit-more").onclick=()=>loadAudit(false);
$("export-audit").onclick=act(async()=>{const data=await collect("/api/admin/audit","events",(o,l)=>new URLSearchParams({offset:String(o),limit:String(l)}));BC_XLSX.download([["العملية","المسؤول","التاريخ","الهدف","التفاصيل"],...data.map(x=>[auditLabels[x.action]||x.action,x.actorName,date(x.created),x.target,x.detail])],exportName("audit"),"سجل الإدارة")});
$("about").onclick=()=>$("about-dialog").showModal();$("close-about").onclick=()=>$("about-dialog").close();
window.addEventListener("beforeinstallprompt",e=>{e.preventDefault();installPrompt=e;$("install").hidden=false});$("install").onclick=act(async()=>{if(installPrompt){await installPrompt.prompt();installPrompt=null}else $("about-dialog").showModal()});
if(window.matchMedia("(display-mode: standalone)").matches||navigator.standalone)$("install").hidden=true;
window.addEventListener("appinstalled",()=>$("install").hidden=true);
if("serviceWorker" in navigator)navigator.serviceWorker.register("./sw.js").catch(()=>{});
window.addEventListener("offline",()=>toast("الإنترنت غير متصل؛ سيُستكمل الرفع تلقائيًا عند عودته",true));
window.addEventListener("online",()=>{toast("عاد الاتصال");if(!me&&token)retryLogin();else if(me&&!running&&queue.some(x=>x.started&&!final(x)))startUploads(true).catch(()=>{})});
if(new URLSearchParams(location.search).get("drive")==="connected"){toast("تم تفويض الحساب بنجاح");window.history.replaceState(null,"",location.pathname)}
// Refresh role and permissions without resetting the current page or upload queue.
setInterval(async()=>{if(!me||demo||document.hidden||running)return;try{const v=await api("/api/me");me.policy=v.policy||me.policy;me.driveConnected=v.driveConnected;me.jobTitle=v.user.jobTitle;me.teamRole=v.user.teamRole;me.profileSupported=!!v.features?.memberProfiles;showMemberRole();showPolicy();if(admin())await pollNotifications()}catch(err){loginAgain(err)}},60000);
document.addEventListener("visibilitychange",()=>{if(!document.hidden){if(admin())pollNotifications().catch(()=>{});if(me&&!running&&queue.some(x=>x.started&&!final(x)))startUploads(true).catch(()=>{})}});
const themeModes=["auto","light","dark"];let theme=read(localStorage,"bc-theme")||"auto";
function themeRender(){if(theme==="auto")document.documentElement.removeAttribute("data-theme");else document.documentElement.dataset.theme=theme;$("theme-toggle").textContent="المظهر: "+({auto:"تلقائي",light:"نهاري",dark:"ليلي"}[theme])}
$("theme-toggle").onclick=()=>{theme=themeModes[(themeModes.indexOf(theme)+1)%3];write(localStorage,"bc-theme",theme);themeRender()};themeRender();
const ios=/iPhone|iPad|iPod/.test(navigator.userAgent)||navigator.platform==="MacIntel"&&navigator.maxTouchPoints>1;
const standalone=matchMedia("(display-mode: standalone)").matches||navigator.standalone;
$("device-status").textContent=ios?"iPhone / iPad · "+(standalone?"مثبت":"أضف للشاشة الرئيسية"):/Android/i.test(navigator.userAgent)?"Android":"كمبيوتر";
async function refreshPush(){
 const msg=$("push-status");if(demo||!me){$("push-toggle").disabled=true;return}
 $("push-toggle").disabled=false;
 if(!("serviceWorker" in navigator)||!("PushManager" in window)||!("Notification" in window)||ios&&!standalone){msg.textContent=ios?"ثبّت التطبيق على الشاشة الرئيسية ثم فعّل الإشعارات.":"إشعارات النظام غير مدعومة في هذا المتصفح.";return}
 const reg=await navigator.serviceWorker.getRegistration();const sub=await reg?.pushManager.getSubscription();const enabled=!!sub&&(await api("/api/push/subscription")).enabled;$("push-toggle").textContent=enabled?"إيقاف إشعارات الرفع":"تفعيل إشعارات الرفع";$("push-test").hidden=!enabled;
 msg.textContent=enabled?"الإشعارات مفعلة على هذا الجهاز.":"تستقبل إشعارًا عند تسجيل اكتمال الملف حتى إذا كان التطبيق مغلقًا.";
}
$("push-toggle").onclick=act(async()=>{
 if(ios&&!standalone){$("about-dialog").showModal();return}
 if(!("PushManager" in window)||!("Notification" in window))throw Error("الإشعارات غير مدعومة");
 const reg=await navigator.serviceWorker.getRegistration();if(!reg?.active)throw Error("انتظر تهيئة التطبيق وأعد المحاولة");
 const old=await reg.pushManager.getSubscription();
 if(old&&(await api("/api/push/subscription")).enabled){await api("/api/push/subscription",{method:"DELETE"});await old.unsubscribe();await refreshPush();return}
 const permission=await Notification.requestPermission();if(permission!=="granted")throw Error("لم يتم السماح بالإشعارات");
 const v=await api("/api/push/key");const raw=Uint8Array.from(atob(v.key.replace(/-/g,"+").replace(/_/g,"/").padEnd(Math.ceil(v.key.length/4)*4,"=")),c=>c.charCodeAt(0));
 const sub=old||await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:raw});
 try{await api("/api/push/subscription",{method:"POST",body:sub.toJSON()})}catch(e){await sub.unsubscribe();throw e}
 await refreshPush();toast("تم تفعيل إشعارات الجهاز");
});
$("push-test").onclick=act(async()=>{await api("/api/push/test",{method:"POST"});toast("تم قبول طلب إرسال الإشعار التجريبي")});
if(configured&&token)retryLogin();else if(!configured)token="";
