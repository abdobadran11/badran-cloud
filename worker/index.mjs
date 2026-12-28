const DRIVE="https://www.googleapis.com/drive/v3", UP="https://www.googleapis.com/upload/drive/v3/files", TOKEN="https://oauth2.googleapis.com/token";
const CHUNK=4*1024*1024, MAX=2*1024*1024*1024, now=()=>Date.now(), enc=new TextEncoder(), dec=new TextDecoder();
const random=()=>crypto.randomUUID().replaceAll("-","")+crypto.randomUUID().replaceAll("-","");
const hash=async s=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",enc.encode(s)))).map(b=>b.toString(16).padStart(2,"0")).join("");
const b64=a=>btoa(String.fromCharCode(...new Uint8Array(a))), un64=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
const key=async e=>crypto.subtle.importKey("raw",un64(e.DATA_KEY),"AES-GCM",false,["encrypt","decrypt"]);
const encrypt=async(e,s)=>{const iv=crypto.getRandomValues(new Uint8Array(12));return b64(iv)+":"+b64(await crypto.subtle.encrypt({name:"AES-GCM",iv},await key(e),enc.encode(s)))};
const decrypt=async(e,s)=>{const [iv,ct]=s.split(":");return dec.decode(await crypto.subtle.decrypt({name:"AES-GCM",iv:un64(iv)},await key(e),un64(ct)))};
class Err extends Error{constructor(status,message){super(message);this.status=status}}
const fail=(n,m)=>{throw new Err(n,m)};
const row=(e,q,...a)=>e.DB.prepare(q).bind(...a).first(), rows=async(e,q,...a)=>(await e.DB.prepare(q).bind(...a).all()).results, run=(e,q,...a)=>e.DB.prepare(q).bind(...a).run();
const j=(x,s=200,h={})=>new Response(JSON.stringify(x),{status:s,headers:{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store",...h}});
const clean=(s,max=150)=>{s=typeof s==="string"?s.trim().normalize("NFC"):"";if(!s||s.length>max||/[\\/\u0000-\u001f\u007f]/u.test(s)||s==="."||s==="..")fail(400,"اسم غير صالح");return s};
const getCfg=async(e,k)=>(await row(e,"SELECT value FROM config WHERE key=?",k))?.value;
const setCfg=(e,k,v)=>run(e,"INSERT INTO config(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",k,v);
const same=(a,b)=>{if(a.length!==b.length)return false;let n=0;for(let i=0;i<a.length;i++)n|=a.charCodeAt(i)^b.charCodeAt(i);return n===0};
const admin=u=>{if(u.role!=="admin")fail(403,"غير مصرح")};
const scope=(u,org)=>{if(u.role!=="admin"&&u.org!==org)fail(403,"غير مصرح")};
const owner=(u,x)=>{scope(u,x.org);if(u.role!=="admin"&&u.id!==x.member)fail(403,"غير مصرح")};
const query=(obj)=>new URLSearchParams(obj).toString();
const quote=s=>s.replaceAll("\\","\\\\").replaceAll("'","\\'");
const profileKey=id=>"member_profile:"+id;
const blankProfile=()=>({jobTitle:"",teamRole:""});
function readProfile(value){try{const p=JSON.parse(value||"{}");return {jobTitle:typeof p.jobTitle==="string"?p.jobTitle.slice(0,80):"",teamRole:typeof p.teamRole==="string"?p.teamRole.slice(0,100):""}}catch{return blankProfile()}}
function validateProfile(b){const field=(v,max)=>{if(v==null)return "";if(typeof v!=="string"||v.length>max||/[\u0000-\u001f\u007f]/u.test(v))fail(400,"مسمى وظيفي أو دور غير صالح");return v.trim().normalize("NFC")};return {jobTitle:field(b.jobTitle,80),teamRole:field(b.teamRole,100)}}
const profileStmt=(e,id,p)=>stmt(e,"INSERT INTO config(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",profileKey(id),JSON.stringify(p));
async function body(r){if(Number(r.headers.get("content-length")||0)>64*1024)fail(413,"طلب كبير");try{return await r.json()}catch{fail(400,"طلب غير صالح")}}
const MEMBER_EXPIRY=253402300799000, hex64=s=>typeof s==="string"&&/^[a-f0-9]{64}$/.test(s);
const stmt=(e,q,...a)=>e.DB.prepare(q).bind(...a);
const batch=(e,statements)=>e.DB.batch(statements);
function auditStmt(e,actor,action,target="",detail=""){
 return stmt(e,"INSERT INTO audit_log(id,actor,action,target,detail,created) VALUES(?,?,?,?,?,?)",random(),actor,action,String(target),String(detail).slice(0,500),now());
}
async function audit(e,actor,action,target="",detail=""){await auditStmt(e,actor,action,target,detail).run()}
function deviceLabel(r){
 const ua=r.headers.get("user-agent")||"";
 const platform=/iPhone|iPad|iPod/i.test(ua)?"iOS":/Android/i.test(ua)?"Android":/Windows/i.test(ua)?"Windows":/Macintosh|Mac OS/i.test(ua)?"macOS":/Linux/i.test(ua)?"Linux":"جهاز آخر";
 const browser=/Edg/i.test(ua)?"Edge":/Firefox|FxiOS/i.test(ua)?"Firefox":/Chrome|CriOS/i.test(ua)?"Chrome":/Safari/i.test(ua)?"Safari":"متصفح";
 return platform+" · "+browser;
}
async function touchDevice(e,r,s){
 // Never recreate the credential itself. The admin can revoke it at any time.
 const expiry=s.role==="member"?MEMBER_EXPIRY:s.expires;
 const d=await row(e,"SELECT last_seen FROM device_sessions WHERE hash=?",s.hash);
 if(!d||d.last_seen<now()-300000||s.expires!==expiry){
  await batch(e,[
   stmt(e,"UPDATE sessions SET expires=? WHERE hash=? AND expires>?",expiry,s.hash,now()),
   stmt(e,"INSERT INTO device_sessions(hash,member,role,label,created,last_seen) SELECT hash,member,role,?,?,? FROM sessions WHERE hash=? AND expires>? ON CONFLICT(hash) DO UPDATE SET last_seen=excluded.last_seen",deviceLabel(r),now(),now(),s.hash,now())
  ]);
 }
}
function normalizedParts(parts){
 if(!Array.isArray(parts)||!parts.length||parts.length>8)fail(400,"اختر مسار مجلد (1–8 مستويات)");
 return parts.map(p=>clean(p,100));
}
const canonical=parts=>normalizedParts(parts).join(" / ");
function pathAllowed(allowed,path){return !allowed.length||allowed.some(p=>path===p||path.startsWith(p+" / "))}
async function policy(e,u){if(u.role==="admin")return {quotaBytes:null,allowedPaths:[]};const p=await row(e,"SELECT quota_bytes,allowed_paths FROM member_policies WHERE member=?",u.id);return {quotaBytes:p?.quota_bytes??null,allowedPaths:p?JSON.parse(p.allowed_paths):[]}}
async function checkPath(e,u,path){const p=await policy(e,u);if(!pathAllowed(p.allowedPaths,path))fail(403,"هذا المجلد خارج صلاحيتك");return p}
const STORAGE_STATUS="('starting','uploading','complete')";
const sNum=v=>v==null?null:Number.isSafeInteger(Number(v))&&Number(v)>=0?Number(v):null;
async function storageInfo(e){
 if(!await driveConnected(e))fail(503,"لم يتم ربط Google Drive بعد");
 let q;
 if(bridgeEnabled(e)){const b=await bridgeCall(e,{action:"storage"});q=b.storageQuota}
 else q=(await (await drive(e,"/about?fields=storageQuota")).json()).storageQuota;
 if(!q||sNum(q.usage)===null)fail(502,"تعذر قراءة مساحة Google Drive");
 const limit=sNum(q.limit),used=sNum(q.usage);
 return {limit,used,driveUsed:sNum(q.usageInDrive),trash:sNum(q.usageInDriveTrash),remaining:limit===null?null:Math.max(0,limit-used),checkedAt:now()};
}
function intParam(v,fallback,min,max){if(v==null||v==="")return fallback;const n=Number(v);if(!Number.isSafeInteger(n)||n<min||n>max)fail(400,"معامل بحث غير صالح");return n}
async function archive(e,u,url){
 const where=[],args=[];
 if(u.role!=="admin"){where.push("uploads.member=? AND uploads.org=?");args.push(u.id,u.org)}
 const add=(s,v)=>{where.push(s);args.push(v)};
 const q=(url.searchParams.get("q")||"").trim();if(q.length>200)fail(400,"بحث طويل");
 if(q){const like="%"+q.replaceAll("!","!!").replaceAll("%","!%").replaceAll("_","!_")+"%";where.push("(uploads.name LIKE ? ESCAPE '!' OR uploads.folder LIKE ? ESCAPE '!'"+(u.role==="admin"?" OR COALESCE(members.name,'Abdo Badran') LIKE ? ESCAPE '!'":"")+")");args.push(like,like);if(u.role==="admin")args.push(like)}
 const org=url.searchParams.get("org");if(org){scope(u,org);add("uploads.org=?",org)}
 const member=url.searchParams.get("member");if(member){admin(u);add("uploads.member=?",member)}
 const status=url.searchParams.get("status");if(status){if(!["complete","uploading","starting","expired","trashed"].includes(status))fail(400,"حالة غير صالحة");add("uploads.status=?",status)}
 for(const [k,op] of [["from",">="],["to","<="]]){if(url.searchParams.has(k))add("uploads.created"+op+"?",intParam(url.searchParams.get(k),0,0,MEMBER_EXPIRY))}
 const limit=intParam(url.searchParams.get("limit"),300,1,300),offset=intParam(url.searchParams.get("offset"),0,0,100000);
 const clause=where.length?" WHERE "+where.join(" AND "):"";
 const from=" FROM uploads JOIN orgs ON orgs.id=uploads.org LEFT JOIN members ON members.id=uploads.member";
 const data=await rows(e,"SELECT uploads.*,COALESCE(members.name,'Abdo Badran') AS uploader,orgs.name AS organization"+from+clause+" ORDER BY uploads.created DESC,uploads.id DESC LIMIT ? OFFSET ?",...args,limit+1,offset);
 return {uploads:data.slice(0,limit).map(x=>({...safe(x),...(u.role==="admin"?{uploader:x.uploader,organization:x.organization,driveId:x.drive_id}: {})})),nextOffset:data.length>limit?offset+limit:null};
}
async function stats(e){
 const total=await row(e,"SELECT COUNT(*) AS files,COALESCE(SUM(size),0) AS bytes FROM uploads WHERE status='complete'");
 const byMember=await rows(e,"SELECT m.id,m.name,m.active,o.name AS organization,p.quota_bytes AS quotaBytes,COALESCE(SUM(CASE WHEN x.status='complete' THEN 1 ELSE 0 END),0) AS files,COALESCE(SUM(CASE WHEN x.status='complete' THEN x.size ELSE 0 END),0) AS bytes,COALESCE(SUM(CASE WHEN x.status IN ('starting','uploading','complete') THEN x.size ELSE 0 END),0) AS reservedBytes FROM members m JOIN orgs o ON o.id=m.org LEFT JOIN member_policies p ON p.member=m.id LEFT JOIN uploads x ON x.member=m.id GROUP BY m.id ORDER BY m.name LIMIT 500");
 const pending=await row(e,"SELECT COUNT(*) AS files,COALESCE(SUM(size),0) AS bytes FROM uploads WHERE status IN ('starting','uploading')");
 return {total,byMember,pending};
}
// Web Push RFC 8291, VAPID RFC 8292. Keys and endpoints encrypted at rest.
const url64=b=>b64(b).replaceAll("+","-").replaceAll("/","_").replace(/=+$/,"");
const fromURL64=s=>un64(s.replaceAll("-","+").replaceAll("_","/").padEnd(Math.ceil(s.length/4)*4,"="));
const concat=(...xs)=>{const out=new Uint8Array(xs.reduce((n,x)=>n+x.length,0));let o=0;for(const x of xs){out.set(x,o);o+=x.length}return out};
function validPushEndpoint(s){
 if(typeof s!=="string"||s.length>2048)return false;
 try{const u=new URL(s),h=u.hostname;
 return u.protocol==="https:"&&!u.username&&!u.password&&!u.port&&!u.hash&&!u.search&&u.pathname.length>1&&(h==="fcm.googleapis.com"||h==="updates.push.services.mozilla.com"||h==="web.push.apple.com"||h.endsWith(".push.apple.com")||h==="notify.windows.com"||h.endsWith(".notify.windows.com"))
 }catch{return false}
}
async function validateSubscription(v){
 if(!v||!validPushEndpoint(v.endpoint)||typeof v.keys?.p256dh!=="string"||typeof v.keys?.auth!=="string"||!(/^[A-Za-z0-9_-]{87}$/).test(v.keys.p256dh)||!(/^[A-Za-z0-9_-]{22}$/).test(v.keys.auth))fail(400,"اشتراك إشعارات غير صالح");
 try{await crypto.subtle.importKey("raw",fromURL64(v.keys.p256dh),{name:"ECDH",namedCurve:"P-256"},false,[])}catch{fail(400,"مفتاح إشعارات غير صالح")}
 return {endpoint:v.endpoint,keys:{p256dh:v.keys.p256dh,auth:v.keys.auth}};
}
async function pushKeyPair(algorithm,usages){
 const pair=await crypto.subtle.generateKey({name:algorithm,namedCurve:"P-256"},true,usages);
 if(!("publicKey" in pair)||!("privateKey" in pair))throw Error("Expected asymmetric key pair");
 return pair;
}
async function publicBytes(publicKey){
 const raw=await crypto.subtle.exportKey("raw",publicKey);
 if(!(raw instanceof ArrayBuffer))throw Error("Expected raw public key");
 return new Uint8Array(raw);
}
async function vapidKeys(e){
 const keyName="vapid_v3";let saved=await getCfg(e,keyName);
 if(!saved){const pair=await pushKeyPair("ECDSA",["sign","verify"]);const value={public:url64(await publicBytes(pair.publicKey)),private:await crypto.subtle.exportKey("jwk",pair.privateKey)};
 await run(e,"INSERT OR IGNORE INTO config(key,value) VALUES(?,?)",keyName,await encrypt(e,JSON.stringify(value)));saved=await getCfg(e,keyName)}
 return JSON.parse(await decrypt(e,saved));
}
async function hkdf(ikm,salt,info,len){const k=await crypto.subtle.importKey("raw",ikm,"HKDF",false,["deriveBits"]);return new Uint8Array(await crypto.subtle.deriveBits({name:"HKDF",hash:"SHA-256",salt,info},k,len*8))}
async function pushPayload(sub,event){
 const ua=fromURL64(sub.keys.p256dh),auth=fromURL64(sub.keys.auth),pair=await pushKeyPair("ECDH",["deriveBits"]),pub=await publicBytes(pair.publicKey),peer=await crypto.subtle.importKey("raw",ua,{name:"ECDH",namedCurve:"P-256"},false,[]);
 // Web Crypto uses the standard EcdhKeyDeriveParams.public field.
 const derive={name:"ECDH",public:peer};
 const secret=new Uint8Array(await crypto.subtle.deriveBits(derive,pair.privateKey,256)),salt=crypto.getRandomValues(new Uint8Array(16));
 const ikm=await hkdf(secret,auth,concat(enc.encode("WebPush: info\0"),ua,pub),32),cek=await hkdf(ikm,salt,enc.encode("Content-Encoding: aes128gcm\0"),16),nonce=await hkdf(ikm,salt,enc.encode("Content-Encoding: nonce\0"),12);
 const aes=await crypto.subtle.importKey("raw",cek,"AES-GCM",false,["encrypt"]),ct=new Uint8Array(await crypto.subtle.encrypt({name:"AES-GCM",iv:nonce},aes,concat(enc.encode(JSON.stringify({event})),Uint8Array.of(2))));
 return concat(salt,Uint8Array.of(0,0,16,0,pub.length),pub,ct);
}
async function sendPush(e,s,event){
 const sub=JSON.parse(await decrypt(e,s.subscription));if(!validPushEndpoint(sub.endpoint))return false;
 const keys=await vapidKeys(e),priv=await crypto.subtle.importKey("jwk",keys.private,{name:"ECDSA",namedCurve:"P-256"},false,["sign"]);
 const header=url64(enc.encode(JSON.stringify({typ:"JWT",alg:"ES256"}))),claims=url64(enc.encode(JSON.stringify({aud:new URL(sub.endpoint).origin,exp:Math.floor(now()/1000)+3600,sub:"mailto:"+e.STORAGE_EMAIL})));
 const unsigned=header+"."+claims,signature=url64(await crypto.subtle.sign({name:"ECDSA",hash:"SHA-256"},priv,enc.encode(unsigned)));
 const res=await fetch(sub.endpoint,{method:"POST",redirect:"manual",headers:{Authorization:"vapid t="+unsigned+"."+signature+", k="+keys.public,TTL:"3600","Content-Encoding":"aes128gcm","Content-Type":"application/octet-stream"},body:await pushPayload(sub,event)});
 if(res.status===404||res.status===410)await run(e,"DELETE FROM push_subscriptions WHERE session=? AND endpoint_hash=?",s.session,s.endpoint_hash);
 return res.ok;
}
async function notifyComplete(e,x){
 // No file names, member names or other office data sent to lock screens.
 const subs=await rows(e,"SELECT p.* FROM push_subscriptions p JOIN sessions s ON p.session=s.hash LEFT JOIN members m ON s.member=m.id WHERE s.expires>? AND (s.role='admin' OR (s.member=? AND m.active=1)) ORDER BY p.updated DESC LIMIT 8",now(),x.member);
 await Promise.allSettled(subs.map(s=>sendPush(e,s,"complete")));
}
async function pushRoute(r,e,u,p,m){
 if(p==="/api/push/key"&&m==="GET")return j({key:(await vapidKeys(e)).public});
 if(p==="/api/push/subscription"&&m==="GET")return j({enabled:!!await row(e,"SELECT session FROM push_subscriptions WHERE session=?",u.session)});
 if(p==="/api/push/subscription"&&m==="POST"){
  const sub=await validateSubscription(await body(r)),h=await hash(sub.endpoint);
  await batch(e,[stmt(e,"DELETE FROM push_subscriptions WHERE endpoint_hash=? AND session<>?",h,u.session),stmt(e,"INSERT INTO push_subscriptions(session,endpoint_hash,subscription,updated) VALUES(?,?,?,?) ON CONFLICT(session) DO UPDATE SET endpoint_hash=excluded.endpoint_hash,subscription=excluded.subscription,updated=excluded.updated",u.session,h,await encrypt(e,JSON.stringify(sub)),now())]);return j({ok:true});
 }
 if(p==="/api/push/subscription"&&m==="DELETE"){await run(e,"DELETE FROM push_subscriptions WHERE session=?",u.session);return j({ok:true})}
 if(p==="/api/push/test"&&m==="POST"){const sub=await row(e,"SELECT * FROM push_subscriptions WHERE session=?",u.session);if(!sub)fail(404,"فعّل الإشعارات أولًا");const changed=await run(e,"UPDATE push_subscriptions SET last_test=? WHERE session=? AND last_test<?",now(),u.session,now()-60000);if(!changed.meta.changes)fail(429,"انتظر دقيقة قبل إعادة الاختبار");if(!await sendPush(e,sub,"test"))fail(502,"تعذر إرسال الإشعار");return j({ok:true})}
 fail(404,"المسار غير موجود")
}

async function completeUpload(e,x,id){const changed=await run(e,"UPDATE uploads SET offset=size,status='complete',drive_id=?,session=NULL,updated=? WHERE id=? AND status='uploading'",id,now(),x.id);if(!changed.meta.changes){const current=await row(e,"SELECT status,drive_id FROM uploads WHERE id=?",x.id);if(current?.status!=="complete"||current.drive_id!==id)fail(409,"تغيرت حالة الملف")}else if(e.pushContext){e.pushContext.waitUntil(notifyComplete(e,x).catch(()=>{}))}return {id:x.id,offset:x.size,status:"complete"}}

async function auth(r,e){const t=r.headers.get("Authorization")?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];if(!t)fail(401,"سجل الدخول");const s=await row(e,"SELECT * FROM sessions WHERE hash=? AND expires>?",await hash(t),now());if(!s)fail(401,"انتهت الجلسة");if(s.role==="admin"){await touchDevice(e,r,s);return {role:"admin",id:"admin",name:"Abdo Badran",session:s.hash}};const m=await row(e,"SELECT * FROM members WHERE id=? AND active=1",s.member);if(!m)fail(401,"الحساب متوقف");await touchDevice(e,r,s);return {role:"member",id:m.id,org:m.org,name:m.name,session:s.hash}}
async function token(e){const stored=await getCfg(e,"refresh");if(!stored)fail(503,"لم يتم ربط Google Drive بعد");const cache=await getCfg(e,"access");if(cache){try{const a=JSON.parse(await decrypt(e,cache));if(a.expires>now()+60000)return a.token}catch{}}
 const r=await fetch(TOKEN,{method:"POST",body:new URLSearchParams({client_id:e.GOOGLE_CLIENT_ID,client_secret:e.GOOGLE_CLIENT_SECRET,refresh_token:await decrypt(e,stored),grant_type:"refresh_token"})});if(!r.ok)fail(503,"تعذر تجديد Google Drive؛ راجع ربط الحساب");const a=await r.json();await setCfg(e,"access",await encrypt(e,JSON.stringify({token:a.access_token,expires:now()+a.expires_in*1000})));return a.access_token}
const bridgeEnabled=e=>!!(e.DRIVE_BRIDGE_URL&&e.DRIVE_BRIDGE_KEY);
async function bridgeCall(e,data){
 const u=new URL(e.DRIVE_BRIDGE_URL);
 if(u.origin!=="https://script.google.com"||!/^\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(u.pathname)||u.search||u.hash)fail(503,"رابط ربط Drive غير صالح");
 let r=await fetch(u.href,{method:"POST",redirect:"manual",headers:{"Content-Type":"application/json"},body:JSON.stringify({...data,key:e.DRIVE_BRIDGE_KEY})});
 if([301,302,303].includes(r.status)){
  const loc=r.headers.get("location");if(!loc)fail(502,"تعذر الاتصال بموصل Drive");const dest=new URL(loc);
  if(dest.origin!=="https://script.googleusercontent.com"||dest.pathname!=="/macros/echo")fail(502,"وجهة غير صالحة للموصل");
  r=await fetch(dest.href,{method:"GET",redirect:"manual"});
 }
 if(!r.ok)fail(502,"تعذر الاتصال بموصل Drive");
 let b;try{b=await r.json()}catch{fail(502,"استجابة موصل Drive غير صالحة")}
 if(!b.ok)fail(b.quota?429:502,"تعذر تنفيذ العملية على Google Drive");return b;
}
async function driveConnected(e){return bridgeEnabled(e)?(await getCfg(e,"bridge_ready"))===await hash(e.DRIVE_BRIDGE_URL+"|"+e.STORAGE_EMAIL+"|"+e.DRIVE_BRIDGE_KEY):!!await getCfg(e,"refresh")}
async function bridgeDrive(e,path,init){
 if(!await driveConnected(e))fail(503,"لم يتم ربط Google Drive بعد");
 const p=new URL(path.startsWith("https://")?path:DRIVE+path),method=init.method||"GET";let data;
 if(p.origin!=="https://www.googleapis.com")fail(502,"وجهة Drive غير صالحة");
 if(p.pathname==="/drive/v3/files"&&method==="POST"){
  const b=JSON.parse(init.body);data={action:"folder",name:b.name,parent:b.parents?.[0]};
 }else if(p.pathname==="/upload/drive/v3/files"&&method==="POST"){
  const b=JSON.parse(init.body);data={action:"start",name:b.name,parent:b.parents[0],uploadId:b.appProperties.uploadId,org:b.appProperties.organization,uploader:b.appProperties.uploader,size:Number(init.headers["X-Upload-Content-Length"]),mime:init.headers["X-Upload-Content-Type"]};
 }else if(p.pathname==="/drive/v3/files"&&method==="GET"){
  const match=p.searchParams.get("q")?.match(/value='([a-f0-9]{64})'/);if(!match)fail(502,"طلب Drive غير صالح");data={action:"find",uploadId:match[1]};
 }else if(/^\/drive\/v3\/files\/[A-Za-z0-9_-]+$/.test(p.pathname)&&method==="PATCH"&&JSON.parse(init.body).trashed===true){
  data={action:"trash",id:p.pathname.split("/").pop()};
 }else fail(502,"طلب Drive غير مدعوم");
 const b=await bridgeCall(e,data);if(data.action==="start")return new Response(null,{status:200,headers:{Location:sessionURL(b.location)}});return j(b.data);
}
async function drive(e,path,init={}){if(bridgeEnabled(e))return bridgeDrive(e,path,init);const r=await fetch(path.startsWith("https://")?path:DRIVE+path,{...init,redirect:"manual",headers:{Authorization:"Bearer "+await token(e),...(init.headers||{})}});if(!r.ok)fail(r.status===429?429:502,"تعذر تنفيذ العملية على Google Drive");return r}
async function folder(e,name,parent){const v={name,mimeType:"application/vnd.google-apps.folder"};if(parent)v.parents=[parent];return (await (await drive(e,"/files?fields=id",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(v)})).json()).id}
async function orgRoot(e,org){if(org.root&&org.root!=="CREATING")return org.root;if(org.root==="CREATING")fail(409,"يتم تجهيز المجلد، حاول مرة أخرى");if(!await driveConnected(e))fail(503,"لم يتم ربط Google Drive بعد");const claim=await run(e,"UPDATE orgs SET root='CREATING' WHERE id=? AND root IS NULL",org.id);if(!claim.meta.changes)fail(409,"يتم تجهيز المجلد، حاول مرة أخرى");try{const id=await folder(e,"BADRAN CLOUD - "+org.name);await run(e,"UPDATE orgs SET root=? WHERE id=?",id,org.id);return id}catch(err){await run(e,"UPDATE orgs SET root=NULL WHERE id=? AND root='CREATING'",org.id);throw err}}
async function resolveFolder(e,org,parts){if(!Array.isArray(parts)||!parts.length||parts.length>8)fail(400,"اختر مسار مجلد (1–8 مستويات)");let p=await orgRoot(e,org), display=[];for(const raw of parts){const name=clean(raw,100);display.push(name);let f=await row(e,"SELECT * FROM folders WHERE org=? AND parent=? AND name=?",org.id,p,name);if(f&&!f.drive_id)fail(409,"يتم تجهيز المجلد، حاول مرة أخرى");if(!f){const id=random();const result=await run(e,"INSERT OR IGNORE INTO folders(id,org,parent,name,created) VALUES(?,?,?,?,?)",id,org.id,p,name,now());if(!result.meta.changes)fail(409,"يتم تجهيز المجلد، حاول مرة أخرى");try{const driveId=await folder(e,name,p);await run(e,"UPDATE folders SET drive_id=? WHERE id=?",driveId,id);f={drive_id:driveId}}catch(err){await run(e,"DELETE FROM folders WHERE id=? AND drive_id IS NULL",id);throw err}}p=f.drive_id}return {id:p,path:display.join(" / ")}}
async function uploadInfo(e,u,id){const x=await row(e,"SELECT * FROM uploads WHERE id=?",id);if(!x)fail(404,"الرفع غير موجود");owner(u,x);return x}
const safe=x=>({id:x.id,name:x.name,folder:x.folder,size:x.size,offset:x.offset,status:x.status,created:x.created});
function sessionURL(s){const u=new URL(s);if(u.origin!=="https://www.googleapis.com"||u.pathname!=="/upload/drive/v3/files")fail(502,"جلسة رفع غير صالحة");return u.href}
async function recordResult(e,x,r){if(r.status===308){const match=r.headers.get("range")?.match(/^bytes=0-(\d+)$/i);const offset=match?Number(match[1])+1:0;if(!Number.isSafeInteger(offset)||offset<0||offset>x.size)fail(502,"استجابة رفع غير صالحة");await run(e,"UPDATE uploads SET offset=?,updated=? WHERE id=? AND status='uploading'",offset,now(),x.id);return {id:x.id,offset,status:"uploading"}}
 if(r.ok){const f=await r.json();if(!f.id)fail(502,"لم يؤكد Google الملف");return completeUpload(e,x,f.id)}
 if(r.status===404||r.status===410){const result=await (await drive(e,"/files?"+query({q:"trashed = false and appProperties has { key='uploadId' and value='"+quote(x.id)+"' }",fields:"files(id,size),nextPageToken",pageSize:"10"}))).json();const found=result.files?.find(a=>Number(a.size)===x.size);if(found){return completeUpload(e,x,found.id)}await run(e,"UPDATE uploads SET status='expired',session=NULL,updated=? WHERE id=?",now(),x.id);fail(410,"انتهت جلسة الرفع؛ ابدأ من جديد")}
 fail(r.status===429?429:502,"الرفع غير مؤكد؛ حاول الاستكمال")}
async function probe(e,x){if(x.status==="complete")return safe(x);if(x.status==="expired"||x.status==="trashed")fail(410,"انتهت جلسة الرفع");if(x.status!=="uploading"||!x.session)fail(409,"جلسة الرفع غير جاهزة");const r=await fetch(sessionURL(await decrypt(e,x.session)),{method:"PUT",redirect:"manual",headers:{"Content-Range":"bytes */"+x.size,"Content-Length":"0"}});return recordResult(e,x,r)}
async function createUpload(r,e,u){
 const b=await body(r);scope(u,b.org);
 const o=await row(e,"SELECT * FROM orgs WHERE id=?",b.org);if(!o)fail(404,"المؤسسة غير موجودة");
 const name=clean(b.name,250),path=canonical(b.parts);
 if(!Number.isSafeInteger(b.size)||b.size<1||b.size>MAX)fail(400,"حجم الملف يجب أن يكون بين 1 بايت و2 جيجابايت");
 if(b.fingerprint!=null&&!hex64(b.fingerprint))fail(400,"بصمة غير صالحة");
 if(b.requestKey!=null&&!hex64(b.requestKey))fail(400,"معرف الطلب غير صالح");
 const fp=b.fingerprint||null,rk=b.requestKey||null;
 const pol=await checkPath(e,u,path);
 if(!await driveConnected(e))fail(503,"لم يتم ربط Google Drive بعد");
 // A 'starting' row never exposes a session; release abandoned reservations only.
 await run(e,"UPDATE uploads SET status='expired',updated=? WHERE status='starting' AND updated<?",now(),now()-900000);
 if(rk){
  const prior=await row(e,"SELECT x.*,m.fingerprint FROM uploads x JOIN upload_meta m ON m.id=x.id WHERE m.member=? AND m.request_key=?",u.id,rk);
  if(prior){
   if(prior.org!==o.id||prior.name!==name||prior.folder!==path||prior.size!==b.size||prior.fingerprint!==fp)fail(409,"طلب الرفع مختلف");
   if(prior.status==="expired"||prior.status==="trashed")fail(410,"انتهت جلسة الرفع؛ ابدأ من جديد");
   if(prior.status==="starting")fail(409,"يتم تجهيز الرفع، حاول مرة أخرى");
   if(prior.status==="uploading"||prior.status==="complete")return j({...safe(prior),chunkSize:CHUNK},200);
  }
 }
 // Authorize and reserve in one D1 transaction, before creating any Drive upload session.
 const mime=/^[a-zA-Z0-9.+-]+\/[a-zA-Z0-9.+-]+$/.test(b.mime||"")&&b.mime.length<=100?b.mime:"application/octet-stream";
 const id=random(),t=now();
 const reservation=await batch(e,[
  stmt(e,`INSERT INTO uploads(id,org,member,folder,name,mime,size,status,created,updated)
   SELECT ?,?,?,?,?,?,?,'starting',?,?
   WHERE (?='admin' OR (EXISTS(SELECT 1 FROM members WHERE id=? AND active=1 AND org=?)
    AND COALESCE((SELECT allowed_paths FROM member_policies WHERE member=?),'[]')=?
    AND COALESCE((SELECT quota_bytes FROM member_policies WHERE member=?),9007199254740991)
      >= ?+COALESCE((SELECT SUM(size) FROM uploads WHERE member=? AND status IN ${STORAGE_STATUS}),0)))
   AND (? IS NULL OR NOT EXISTS(SELECT 1 FROM uploads x JOIN upload_meta m ON x.id=m.id WHERE x.org=? AND x.folder=? AND m.fingerprint=? AND x.status IN ${STORAGE_STATUS}))
   AND (? IS NULL OR NOT EXISTS(SELECT 1 FROM upload_meta WHERE member=? AND request_key=?))`,
   id,o.id,u.id,path,name,mime,b.size,t,t,u.role,u.id,o.id,u.id,JSON.stringify(pol.allowedPaths),u.id,b.size,u.id,fp,o.id,path,fp,rk,u.id,rk),
  stmt(e,"INSERT INTO upload_meta(id,member,request_key,fingerprint) SELECT id,member,?,? FROM uploads WHERE id=?",rk,fp,id)
 ]);
 if(!reservation[0].meta.changes){
  if(rk&&await row(e,"SELECT id FROM upload_meta WHERE member=? AND request_key=?",u.id,rk))fail(409,"يتم تجهيز الرفع، حاول مرة أخرى");
  if(fp){const dup=await row(e,`SELECT x.status FROM uploads x JOIN upload_meta m ON m.id=x.id WHERE x.org=? AND x.folder=? AND m.fingerprint=? AND x.status IN ${STORAGE_STATUS} ORDER BY CASE WHEN x.status='complete' THEN 0 ELSE 1 END LIMIT 1`,o.id,path,fp);if(dup?.status==="complete")return j({duplicate:true,status:"duplicate",offset:b.size},200);if(dup)fail(409,"يوجد رفع مماثل قيد التنفيذ؛ حاول مرة أخرى")}
  if(u.role!=="admin"){await checkPath(e,u,path);if(!await row(e,"SELECT id FROM members WHERE id=? AND active=1",u.id))fail(401,"الحساب متوقف");fail(413,"تم تجاوز مساحة الرفع المخصصة للعضو")}
  fail(409,"تعذر حجز الرفع؛ حاول مرة أخرى");
 }
 try{
  const f=await resolveFolder(e,o,b.parts);
  const result=await drive(e,UP+"?uploadType=resumable&fields=id,size",{method:"POST",headers:{"Content-Type":"application/json; charset=UTF-8","X-Upload-Content-Length":String(b.size),"X-Upload-Content-Type":mime},body:JSON.stringify({name,parents:[f.id],appProperties:{uploadId:id,organization:o.id,uploader:u.id}})});
  const loc=result.headers.get("location");if(!loc)fail(502,"لم يتم إنشاء جلسة رفع");
  const changed=await run(e,"UPDATE uploads SET session=?,status='uploading',updated=? WHERE id=? AND status='starting'",await encrypt(e,sessionURL(loc)),now(),id);
  if(!changed.meta.changes)fail(410,"انتهت جلسة الرفع؛ ابدأ من جديد");
  if(u.role==="admin")await audit(e,u.id,"upload_start",id,name);
  return j({id,offset:0,status:"uploading",chunkSize:CHUNK},201);
 }catch(err){
  // The session has not been exposed yet; remove only the unused reservation.
  await batch(e,[stmt(e,"DELETE FROM upload_meta WHERE id=? AND EXISTS(SELECT 1 FROM uploads WHERE id=? AND status='starting')",id,id),stmt(e,"DELETE FROM uploads WHERE id=? AND status='starting'",id)]);
  throw err;
 }
}

// V4: Google identity is deliberately separate from archive OAuth and Drive access.
const googleSignIn=e=>!!(e.GOOGLE_SIGNIN_CLIENT_ID&&e.GOOGLE_SIGNIN_CLIENT_SECRET);
const v4roles=new Set(["uploader","photographer","editor","reviewer","coordinator"]);
const roleFor=async(e,u)=>u.role==="admin"?"admin":((await row(e,"SELECT role FROM v4_permissions WHERE member=?",u.id))?.role||"uploader");
const v4text=(v,max,required=false)=>{if(v==null)v="";if(typeof v!=="string"||v.length>max||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(v))fail(400,"نص غير صالح");v=v.trim();if(required&&!v)fail(400,"أدخل القيمة المطلوبة");return v};
const v4manager=(u,role)=>{if(u.role!=="admin"&&role!=="coordinator")fail(403,"غير مصرح")};
const v4reviewer=(u,role)=>{if(u.role!=="admin"&&!["coordinator","reviewer"].includes(role))fail(403,"غير مصرح")};
const v4scope=(u,org)=>{if(u.role!=="admin"&&u.org!==org)fail(403,"غير مصرح")};
const v4deleted=async(e,id)=>!!await row(e,"SELECT member FROM v4_deleted_members WHERE member=?",id);
const revokeStmts=(e,id)=>[stmt(e,"DELETE FROM push_subscriptions WHERE session IN (SELECT hash FROM sessions WHERE member=?)",id),stmt(e,"DELETE FROM device_sessions WHERE member=?",id),stmt(e,"DELETE FROM sessions WHERE member=?",id)];
async function consumeV4(e,secret,kind){
 if(!hex64(secret))fail(400,"طلب غير صالح");
 const v=await row(e,"DELETE FROM v4_oauth_tickets WHERE hash=? AND kind=? AND expires>? RETURNING payload",await hash(secret),kind,now());
 if(!v)fail(400,"انتهت صلاحية الطلب أو استُخدم سابقًا");return JSON.parse(v.payload);
}
async function putV4(e,secret,kind,payload,ttl){await run(e,"INSERT INTO v4_oauth_tickets(hash,kind,payload,expires) VALUES(?,?,?,?)",await hash(secret),kind,JSON.stringify(payload),now()+ttl)}
const googleReturn=(e,fragment)=>{const dest=new URL(e.APP_URL);dest.search="";dest.hash=fragment;return Response.redirect(dest.href,303)};
async function googleV4(r,e,p,m,url){
 if(p==="/api/v4/config"&&m==="GET")return j({googleEnabled:googleSignIn(e),version:"4.0.0"});
 if(!googleSignIn(e))fail(503,"تسجيل Google غير مُهيأ بعد");
 if(p==="/api/v4/google/start"&&m==="POST"){
  const b=await body(r);if(!hex64(b.challenge))fail(400,"طلب غير صالح");
  let link=null;if(b.link===true){const u=await auth(r,e);if(u.role!=="member")fail(403,"ربط Google متاح لحسابات الأعضاء");link={id:u.id,session:u.session}}
  await run(e,"DELETE FROM v4_oauth_tickets WHERE expires<=?",now());
  const state=random(),verifier=random(),redirect=url.origin+"/api/v4/google/callback";
  await putV4(e,state,"state",{challenge:b.challenge,verifier,redirect,link},600000);
  const pkce=url64(await crypto.subtle.digest("SHA-256",enc.encode(verifier)));
  return j({url:"https://accounts.google.com/o/oauth2/v2/auth?"+query({client_id:e.GOOGLE_SIGNIN_CLIENT_ID,redirect_uri:redirect,response_type:"code",scope:"openid email profile",state,code_challenge:pkce,code_challenge_method:"S256",prompt:"select_account"})});
 }
 if(p==="/api/v4/google/callback"&&m==="GET"){
  try{const s=await consumeV4(e,url.searchParams.get("state"),"state"),code=url.searchParams.get("code");
   if(!code||code.length>2048||s.redirect!==url.origin+"/api/v4/google/callback")throw Error("OAuth");
   const tr=await fetch(TOKEN,{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({code,client_id:e.GOOGLE_SIGNIN_CLIENT_ID,client_secret:e.GOOGLE_SIGNIN_CLIENT_SECRET,redirect_uri:s.redirect,grant_type:"authorization_code",code_verifier:s.verifier})});
   if(!tr.ok)throw Error("token");const tv=await tr.json();if(typeof tv.access_token!=="string")throw Error("token");
   const ur=await fetch("https://openidconnect.googleapis.com/v1/userinfo",{headers:{Authorization:"Bearer "+tv.access_token},redirect:"error"});
   if(!ur.ok)throw Error("userinfo");const g=await ur.json();if(typeof g.sub!=="string"||!g.sub||g.sub.length>255||g.email_verified!==true||typeof g.email!=="string"||!g.email.includes("@")||g.email.length>254)throw Error("identity");
   const ticket=random();await putV4(e,ticket,"ticket",{challenge:s.challenge,subject:await hash("google:"+g.sub),email:g.email,name:v4text(typeof g.name==="string"?g.name.slice(0,100):g.email.split("@")[0].slice(0,100),100)||"عضو Google",link:s.link},300000);
   return googleReturn(e,"google-ticket="+ticket);
  }catch{return googleReturn(e,"google-error=1")}
 }
 if(p==="/api/v4/google/finish"&&m==="POST"){
  const b=await body(r);if(!hex64(b.ticket)||!hex64(b.verifier))fail(400,"طلب غير صالح");
  const k=await hash(b.ticket),stored=await row(e,"SELECT payload FROM v4_oauth_tickets WHERE hash=? AND kind='ticket' AND expires>?",k,now());
  if(!stored||!same(JSON.parse(stored.payload).challenge,await hash(b.verifier)))fail(400,"طلب دخول غير مطابق");
  const g=await consumeV4(e,b.ticket,"ticket");
  if(g.link){
   const s=await row(e,"SELECT member FROM sessions WHERE hash=? AND member=? AND role='member' AND expires>?",g.link.session,g.link.id,now());
   if(!s||!await row(e,"SELECT id FROM members WHERE id=? AND active=1",g.link.id)||await v4deleted(e,g.link.id))fail(401,"انتهت الجلسة الأصلية");
   const u=await auth(r,e);if(u.id!==g.link.id||u.session!==g.link.session)fail(403,"اربط من الحساب الأصلي");
   const existing=await row(e,"SELECT member,status FROM v4_google_identities WHERE subject_hash=?",g.subject);
   if(existing?.status==="approved"&&existing.member===u.id)return j({linked:true});
   if(existing&&existing.status!=="pending")fail(409,"هذا الحساب مرتبط أو موقوف");
   if(await row(e,"SELECT subject_hash FROM v4_google_identities WHERE member=?",u.id))fail(409,"الحساب مرتبط سابقًا");
   try{await batch(e,[stmt(e,"INSERT INTO v4_google_identities(subject_hash,email,display_name,member,status,created,updated) VALUES(?,?,?,?,'approved',?,?) ON CONFLICT(subject_hash) DO UPDATE SET member=excluded.member,status='approved',updated=excluded.updated WHERE v4_google_identities.status='pending'",g.subject,g.email,g.name,u.id,now(),now()),auditStmt(e,u.id,"google_link",u.id)])}catch{fail(409,"الحساب مرتبط سابقًا")}
   const after=await row(e,"SELECT member,status FROM v4_google_identities WHERE subject_hash=?",g.subject);if(after?.member!==u.id||after.status!=="approved")fail(409,"تعذر الربط");return j({linked:true});
  }
  await run(e,"INSERT OR IGNORE INTO v4_google_identities(subject_hash,email,display_name,status,created,updated) VALUES(?,?,?,'pending',?,?)",g.subject,g.email,g.name,now(),now());
  const identity=await row(e,"SELECT member,status FROM v4_google_identities WHERE subject_hash=?",g.subject);
  if(identity.status==="pending")return j({pending:true});
  if(identity.status!=="approved"||!identity.member||await v4deleted(e,identity.member))fail(403,"الحساب غير مسموح له");
  const t=random(),h2=await hash(t);
  const result=await batch(e,[stmt(e,"INSERT INTO sessions(hash,member,role,expires) SELECT ?,id,'member',? FROM members WHERE id=? AND active=1",h2,MEMBER_EXPIRY,identity.member),stmt(e,"INSERT INTO device_sessions(hash,member,role,label,created,last_seen) SELECT hash,member,role,?,?,? FROM sessions WHERE hash=?",deviceLabel(r),now(),now(),h2)]);
  if(!result[0].meta.changes)fail(401,"الحساب متوقف");await audit(e,identity.member,"login",identity.member,"google");return j({token:t,role:"member",persistent:true});
 }
 fail(404,"المسار غير موجود");
}
const MEDIA_LIMIT=8*1024*1024,MEDIA_CHUNK=512*1024;
async function v4MediaAccess(e,u,role,id,share){
 const x=await row(e,"SELECT x.*,r.state AS review FROM uploads x LEFT JOIN v4_reviews r ON r.upload=x.id WHERE x.id=? AND x.status='complete'",id);
 if(!x||!x.drive_id)fail(404,"الملف غير موجود");
 if(share){if(!hex64(share)||x.review!=="approved"||!await row(e,"SELECT id FROM v4_shares WHERE id=? AND upload=? AND recipient=? AND expires>? AND revoked=0",share,id,u.id,now()))fail(403,"الرابط غير صالح أو منتهي")}
 else if(u.role!=="admin"){v4scope(u,x.org);if(!["reviewer","coordinator"].includes(role)&&!(role==="editor"&&x.review==="approved"))fail(403,"لا توجد صلاحية معاينة")}
 if(x.size>MEDIA_LIMIT)fail(413,"المعاينة الآمنة التجريبية حتى 8 ميجابايت؛ المدير يفتح الملفات الكبيرة من Drive");
 return x;
}
async function readV4Media(e,x,offset,length){
 if(!await driveConnected(e))fail(503,"Google Drive غير متصل");
 if(bridgeEnabled(e)){const res=await bridgeCall(e,{action:"read",id:x.drive_id,uploadId:x.id,org:x.org,size:x.size,offset,length});if(typeof res.data?.bytes!=="string"||res.data.bytes.length>Math.ceil(length/3)*4+4)fail(502,"استجابة غير صالحة");const bytes=un64(res.data.bytes);if(bytes.length!==length)fail(502,"طول غير صالح");return bytes}
 const res=await drive(e,"/files/"+encodeURIComponent(x.drive_id)+"?alt=media",{headers:{Range:"bytes="+offset+"-"+(offset+length-1)}});const bytes=new Uint8Array(await res.arrayBuffer());if(bytes.length!==length)fail(502,"طول غير صالح");return bytes;
}
async function v4Route(r,e,u,p,m,url){
 const role=await roleFor(e,u);
 const media=p.match(/^\/api\/v4\/media\/([a-f0-9]{64})$/);
 if(media&&m==="GET"){const x=await v4MediaAccess(e,u,role,media[1],url.searchParams.get("share"));const off=intParam(url.searchParams.get("offset"),0,0,x.size-1),length=intParam(url.searchParams.get("length"),Math.min(MEDIA_CHUNK,x.size-off),1,MEDIA_CHUNK);if(off+length>x.size)fail(400,"نطاق غير صالح");const bytes=await readV4Media(e,x,off,length);return new Response(bytes,{headers:{"Content-Type":"application/octet-stream","Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}})}
 if(p==="/api/v4/shares"&&m==="POST"){admin(u);const b=await body(r),x=await row(e,"SELECT x.id,x.org,x.size FROM uploads x JOIN v4_reviews r ON r.upload=x.id WHERE x.id=? AND x.status='complete' AND r.state='approved'",b.upload);if(!x||x.size>MEDIA_LIMIT)fail(400,"شارك ملفًا معتمدًا لا يتجاوز 8 ميجابايت");const recipient=await row(e,"SELECT id FROM members WHERE id=? AND org=? AND active=1",b.recipient,x.org);if(!recipient)fail(400,"اختر عضوًا مفعلًا بنفس المؤسسة");const hours=intParam(b.hours,24,1,168),id=random(),expires=now()+hours*3600000;await batch(e,[stmt(e,"INSERT INTO v4_shares(id,upload,recipient,expires,created) VALUES(?,?,?,?,?)",id,x.id,recipient.id,expires,now()),auditStmt(e,u.id,"share_create",x.id,recipient.id)]);return j({id,expires})}
 if(p==="/api/v4/shares"&&m==="GET"){const list=u.role==="admin"?await rows(e,"SELECT s.*,x.name,m.name AS recipientName FROM v4_shares s JOIN uploads x ON x.id=s.upload JOIN members m ON m.id=s.recipient ORDER BY s.created DESC LIMIT 200"):await rows(e,"SELECT s.id,s.upload,s.expires,x.name,x.size,x.mime FROM v4_shares s JOIN uploads x ON x.id=s.upload JOIN v4_reviews r ON r.upload=x.id WHERE s.recipient=? AND s.expires>? AND s.revoked=0 AND x.status='complete' AND r.state='approved' ORDER BY s.created DESC LIMIT 200",u.id,now());return j({shares:list})}
 const share=p.match(/^\/api\/v4\/shares\/([a-f0-9]{64})$/);
 if(share&&m==="DELETE"){admin(u);await batch(e,[stmt(e,"UPDATE v4_shares SET revoked=1 WHERE id=?",share[1]),auditStmt(e,u.id,"share_revoke",share[1])]);return j({ok:true})}

 if(p==="/api/v4/me"&&m==="GET"){const g=u.role==="member"?await row(e,"SELECT email FROM v4_google_identities WHERE member=? AND status='approved'",u.id):null;return j({role,googleLinked:!!g,googleEmail:g?.email||null,googleEnabled:googleSignIn(e)})}
 if(p==="/api/v4/admin/requests"&&m==="GET"){admin(u);return j({requests:await rows(e,"SELECT subject_hash AS id,email,display_name AS name,status,created FROM v4_google_identities WHERE status='pending' ORDER BY created DESC LIMIT 500")})}
 const request=p.match(/^\/api\/v4\/admin\/requests\/([a-f0-9]{64})$/);
 if(request&&m==="PUT"){admin(u);const b=await body(r),id=request[1],g=await row(e,"SELECT * FROM v4_google_identities WHERE subject_hash=? AND status='pending'",id);if(!g)fail(404,"الطلب غير موجود");
  if(b.action==="reject"){await batch(e,[stmt(e,"UPDATE v4_google_identities SET status='rejected',updated=? WHERE subject_hash=? AND status='pending'",now(),id),auditStmt(e,u.id,"google_reject",id)]);return j({ok:true})}
  if(b.action!=="approve")fail(400,"إجراء غير صالح");const org=await row(e,"SELECT id FROM orgs WHERE id=?",b.org);if(!org)fail(404,"المؤسسة غير موجودة");
  if(b.existingMember){const prior=await row(e,"SELECT id FROM members WHERE id=? AND org=? AND active=1",b.existingMember,org.id);if(!prior||await v4deleted(e,prior.id))fail(400,"الحساب الحالي غير صالح");if(await row(e,"SELECT subject_hash FROM v4_google_identities WHERE member=?",prior.id))fail(409,"الحساب مرتبط بالفعل");let changed;try{changed=await run(e,"UPDATE v4_google_identities SET member=?,status='approved',updated=? WHERE subject_hash=? AND status='pending'",prior.id,now(),id)}catch{fail(409,"الحساب مرتبط بالفعل")}if(!changed.meta.changes)fail(409,"تمت معالجة الطلب");await audit(e,u.id,"google_approve_existing",prior.id);return j({id:prior.id,ok:true})}
  const member=random(),code=await hash(random()),name=clean(b.name||g.display_name,100),profile=validateProfile(b);
  const result=await batch(e,[stmt(e,"INSERT INTO members(id,org,name,code_hash,created) SELECT ?,?,?,?,? WHERE EXISTS(SELECT 1 FROM v4_google_identities WHERE subject_hash=? AND status='pending')",member,org.id,name,code,now(),id),stmt(e,"UPDATE v4_google_identities SET member=?,status='approved',updated=? WHERE subject_hash=? AND status='pending' AND EXISTS(SELECT 1 FROM members WHERE id=?)",member,now(),id,member),stmt(e,"INSERT INTO config(key,value) SELECT ?,? WHERE EXISTS(SELECT 1 FROM members WHERE id=?)",profileKey(member),JSON.stringify(profile),member)]);
  if(!result[0].meta.changes||!result[1].meta.changes)fail(409,"تمت معالجة الطلب");await audit(e,u.id,"google_approve",member);return j({id:member,ok:true});
 }
 const account=p.match(/^\/api\/v4\/admin\/members\/([a-f0-9]{64})(?:\/(devices|permissions))?$/);
 if(account){admin(u);const id=account[1];if(!await row(e,"SELECT id FROM members WHERE id=?",id))fail(404,"العضو غير موجود");
  if(account[2]==="devices"&&m==="DELETE"){await batch(e,[...revokeStmts(e,id),auditStmt(e,u.id,"devices_revoke_all",id)]);return j({ok:true})}
  if(account[2]==="permissions"&&m==="PUT"){const b=await body(r);if(!v4roles.has(b.role)||await v4deleted(e,id))fail(400,"دور غير صالح");await batch(e,[stmt(e,"INSERT INTO v4_permissions(member,role) VALUES(?,?) ON CONFLICT(member) DO UPDATE SET role=excluded.role",id,b.role),auditStmt(e,u.id,"role_update",id,b.role)]);return j({ok:true})}
  if(!account[2]&&m==="DELETE"){if(await v4deleted(e,id))return j({ok:true});await batch(e,[stmt(e,"INSERT OR IGNORE INTO v4_deleted_members(member,deleted_at) VALUES(?,?)",id,now()),stmt(e,"UPDATE members SET active=0,code_hash=? WHERE id=?",await hash(random()),id),stmt(e,"UPDATE v4_google_identities SET status='deleted',email='',display_name='',updated=? WHERE member=?",now(),id),...revokeStmts(e,id),auditStmt(e,u.id,"member_delete",id)]);return j({ok:true})}
 }
 if(p==="/api/v4/admin/member-status"&&m==="GET"){admin(u);return j({members:await rows(e,"SELECT m.id,COALESCE(p.role,'uploader') AS workRole,g.email,d.deleted_at AS deleted FROM members m LEFT JOIN v4_permissions p ON m.id=p.member LEFT JOIN v4_google_identities g ON m.id=g.member AND g.status='approved' LEFT JOIN v4_deleted_members d ON m.id=d.member LIMIT 500")})}
 if(p==="/api/v4/events"&&m==="GET"){
  const events=u.role==="admin"?await rows(e,"SELECT e.*,o.name AS organization FROM v4_events e JOIN orgs o ON o.id=e.org ORDER BY day DESC LIMIT 200"):["coordinator","reviewer","editor"].includes(role)?await rows(e,"SELECT e.*,o.name AS organization FROM v4_events e JOIN orgs o ON o.id=e.org WHERE e.org=? ORDER BY day DESC LIMIT 200",u.org):await rows(e,"SELECT e.*,o.name AS organization FROM v4_events e JOIN orgs o ON o.id=e.org JOIN v4_tasks t ON t.event=e.id WHERE t.member=? ORDER BY day DESC LIMIT 200",u.id);
  const tasks=u.role==="admin"?await rows(e,"SELECT t.*,m.name FROM v4_tasks t JOIN members m ON m.id=t.member ORDER BY updated DESC LIMIT 500"):["coordinator","reviewer"].includes(role)?await rows(e,"SELECT t.*,m.name FROM v4_tasks t JOIN members m ON m.id=t.member JOIN v4_events e ON e.id=t.event WHERE e.org=? ORDER BY updated DESC LIMIT 500",u.org):await rows(e,"SELECT t.*,m.name FROM v4_tasks t JOIN members m ON m.id=t.member WHERE t.member=? ORDER BY updated DESC LIMIT 500",u.id);return j({events,tasks,role})
 }
 if(p==="/api/v4/events"&&m==="POST"){v4manager(u,role);const b=await body(r),o=await row(e,"SELECT id FROM orgs WHERE id=?",b.org);if(!o)fail(404,"المؤسسة غير موجودة");v4scope(u,o.id);const title=clean(b.title,100),day=b.day;if(typeof day!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(day)||!Number.isFinite(Date.parse(day))||new Date(day).toISOString().slice(0,10)!==day)fail(400,"تاريخ غير صالح");const id=random(),path="فعاليات / "+day+" / "+title;try{await batch(e,[stmt(e,"INSERT INTO v4_events(id,org,title,day,path,description,created) VALUES(?,?,?,?,?,?,?)",id,o.id,title,day,path,v4text(b.description,500),now()),auditStmt(e,u.id,"event_create",id,title)])}catch{fail(409,"قد تكون الفعالية موجودة بالفعل")}return j({id,path},201)}
 const task=p.match(/^\/api\/v4\/events\/([a-f0-9]{64})\/tasks$/);
 if(task&&m==="POST"){v4manager(u,role);const event=await row(e,"SELECT * FROM v4_events WHERE id=?",task[1]);if(!event)fail(404,"الفعالية غير موجودة");v4scope(u,event.org);const b=await body(r),member=await row(e,"SELECT id FROM members WHERE id=? AND org=? AND active=1",b.member,event.org);if(!member)fail(400,"عضو غير صالح");const id=random();await batch(e,[stmt(e,"INSERT INTO v4_tasks(id,event,member,instructions,state,updated) VALUES(?,?,?,?,'assigned',?) ON CONFLICT(event,member) DO UPDATE SET instructions=excluded.instructions,state='assigned',note='',updated=excluded.updated",id,event.id,member.id,v4text(b.instructions,500,true),now()),auditStmt(e,u.id,"task_assign",event.id)]);if(e.pushContext)e.pushContext.waitUntil((async()=>{const s=await rows(e,"SELECT p.* FROM push_subscriptions p JOIN sessions s ON s.hash=p.session WHERE s.member=? AND s.expires>? LIMIT 8",member.id,now());await Promise.allSettled(s.map(x=>sendPush(e,x,"task")))})().catch(()=>{}));return j({ok:true})}
 const change=p.match(/^\/api\/v4\/tasks\/([a-f0-9]{64})$/);
 if(change&&m==="PUT"){const t=await row(e,"SELECT t.*,e.org FROM v4_tasks t JOIN v4_events e ON e.id=t.event WHERE t.id=?",change[1]);if(!t)fail(404,"المهمة غير موجودة");v4scope(u,t.org);const b=await body(r);
  if(b.state==="submitted"){if(t.member!==u.id||!["assigned","redo"].includes(t.state))fail(403,"غير مصرح")}else{v4reviewer(u,role);if(!["approved","redo"].includes(b.state)||t.state!=="submitted")fail(400,"حالة غير صالحة")}
  const result=await run(e,"UPDATE v4_tasks SET state=?,note=?,updated=? WHERE id=? AND state=?",b.state,v4text(b.note,500),now(),t.id,t.state);if(!result.meta.changes)fail(409,"تغيرت حالة المهمة");await audit(e,u.id,"task_update",t.id,b.state);return j({ok:true})
 }
 if(p==="/api/v4/team"&&m==="GET"){v4manager(u,role);const list=u.role==="admin"?await rows(e,"SELECT id,name,org FROM members WHERE active=1 ORDER BY name LIMIT 500"):await rows(e,"SELECT id,name,org FROM members WHERE active=1 AND org=? ORDER BY name LIMIT 500",u.org);return j({members:list})}
 if(p==="/api/v4/reviews"&&m==="GET"){let clause="",args=[];if(u.role!=="admin"){if(["coordinator","reviewer","editor"].includes(role)){clause=" AND x.org=?";args.push(u.org);if(role==="editor")clause+=" AND r.state='approved'"}else{clause=" AND x.member=?";args.push(u.id)}}const list=await rows(e,"SELECT x.id,x.name,x.folder,x.size,x.created,x.org,x.mime,m.name AS uploader,r.state AS review,r.note"+(u.role==="admin"?",x.drive_id AS driveId":"")+" FROM uploads x LEFT JOIN members m ON m.id=x.member LEFT JOIN v4_reviews r ON r.upload=x.id WHERE x.status='complete'"+clause+" ORDER BY x.created DESC LIMIT 200",...args);return j({files:list,role})}
 const review=p.match(/^\/api\/v4\/reviews\/([a-f0-9]{64})$/);
 if(review&&m==="PUT"){v4reviewer(u,role);const x=await row(e,"SELECT org FROM uploads WHERE id=? AND status='complete'",review[1]);if(!x)fail(404,"الملف غير موجود");v4scope(u,x.org);const b=await body(r);if(!["approved","rejected","redo"].includes(b.state))fail(400,"حالة غير صالحة");await batch(e,[stmt(e,"INSERT INTO v4_reviews(upload,state,note,actor,updated) VALUES(?,?,?,?,?) ON CONFLICT(upload) DO UPDATE SET state=excluded.state,note=excluded.note,actor=excluded.actor,updated=excluded.updated",review[1],b.state,v4text(b.note,500),u.id,now()),auditStmt(e,u.id,"file_review",review[1],b.state)]);return j({ok:true})}
 fail(404,"المسار غير موجود");
}

async function route(r,e){const url=new URL(r.url),p=url.pathname.replace(/\/$/,"")||"/",m=r.method;
 if(p==="/health"&&m==="GET")return j({ok:true,version:"4.0.0",driveConnected:await driveConnected(e)});
 if(p==="/api/v4/config"||p.startsWith("/api/v4/google/"))return googleV4(r,e,p,m,url);
 if(p==="/oauth/callback"&&m==="GET"){const state=url.searchParams.get("state"),code=url.searchParams.get("code");if(!state||!code||state.length!==64)fail(400,"لم يكتمل التفويض");const consumed=await run(e,"DELETE FROM oauth_states WHERE hash=? AND expires>?",await hash(state),now());if(!consumed.meta.changes)fail(403,"طلب التفويض منتهي أو غير صالح");if(await getCfg(e,"refresh"))fail(409,"تم الربط مسبقًا");const result=await fetch(TOKEN,{method:"POST",body:new URLSearchParams({code,client_id:e.GOOGLE_CLIENT_ID,client_secret:e.GOOGLE_CLIENT_SECRET,redirect_uri:url.origin+"/oauth/callback",grant_type:"authorization_code"})});if(!result.ok)fail(502,"تعذر تفويض Google");const a=await result.json();if(!a.refresh_token||!(a.scope||"").includes("https://www.googleapis.com/auth/drive.file"))fail(400,"لم يُمنح تفويض تخزين مستمر");if(!e.STORAGE_EMAIL)fail(503,"لم يتم تحديد حساب الأرشيف المتوقع");const info=await fetch(DRIVE+"/about?fields=user(emailAddress)",{headers:{Authorization:"Bearer "+a.access_token}});if(!info.ok)fail(502,"تعذر التحقق من حساب Google");const profile=await info.json();if(profile.user?.emailAddress?.toLowerCase()!==e.STORAGE_EMAIL.trim().toLowerCase())fail(403,"اختر حساب الأرشيف المعتمد");await setCfg(e,"refresh",await encrypt(e,a.refresh_token));return Response.redirect(e.APP_URL+"?drive=connected",303)}
 if(p==="/api/login"&&m==="POST"){const b=await body(r),code=String(b.code||"").trim();if(code.length<24||code.length>128)fail(401,"رمز الدخول غير صحيح");const h=await hash(code);let s;if(e.ADMIN_CODE&&e.ADMIN_CODE.length>=24&&same(h,await hash(e.ADMIN_CODE)))s={role:"admin",id:"admin"};else{const a=await row(e,"SELECT id FROM members WHERE code_hash=? AND active=1",h);if(!a)fail(401,"رمز الدخول غير صحيح");s={role:"member",id:a.id}}const t=random(),h2=await hash(t),expiry=s.role==="member"?MEMBER_EXPIRY:now()+7*86400000;const result=await batch(e,[stmt(e,"INSERT INTO sessions(hash,member,role,expires) SELECT ?,?,?,? WHERE ?='admin' OR EXISTS(SELECT 1 FROM members WHERE id=? AND active=1 AND code_hash=?)",h2,s.id,s.role,expiry,s.role,s.id,h),stmt(e,"INSERT INTO device_sessions(hash,member,role,label,created,last_seen) SELECT hash,member,role,?,?,? FROM sessions WHERE hash=?",deviceLabel(r),now(),now(),h2)]);if(!result[0].meta.changes)fail(401,"الحساب متوقف");await audit(e,s.id,"login",s.id,s.role);return j({token:t,role:s.role,persistent:s.role==="member"})}
 const u=await auth(r,e);
 if(p.startsWith("/api/v4/"))return v4Route(r,e,u,p,m,url);
 if(p.startsWith("/api/push/"))return pushRoute(r,e,u,p,m);
 if(p==="/api/logout"&&m==="POST"){await batch(e,[stmt(e,"DELETE FROM sessions WHERE hash=?",u.session),stmt(e,"DELETE FROM device_sessions WHERE hash=?",u.session),stmt(e,"DELETE FROM push_subscriptions WHERE session=?",u.session),auditStmt(e,u.id,"logout",u.id)]);return j({ok:true})}
 if(p==="/api/me"&&m==="GET"){const orgs=u.role==="admin"?await rows(e,"SELECT id,name FROM orgs ORDER BY name"):await rows(e,"SELECT id,name FROM orgs WHERE id=?",u.org);return j({user:{id:u.id,name:u.name,role:u.role,org:u.org,...(u.role==="member"?readProfile(await getCfg(e,profileKey(u.id))):blankProfile())},features:{memberProfiles:true},orgs,driveConnected:await driveConnected(e),policy:await policy(e,u),persistent:u.role==="member"})}
 if(p==="/api/admin/oauth"&&m==="POST"){admin(u);if(bridgeEnabled(e)){const b=await bridgeCall(e,{action:"health"});if(!e.STORAGE_EMAIL||b.email?.toLowerCase()!==e.STORAGE_EMAIL.trim().toLowerCase())fail(403,"حساب الأرشيف غير صحيح");await setCfg(e,"bridge_ready",await hash(e.DRIVE_BRIDGE_URL+"|"+e.STORAGE_EMAIL+"|"+e.DRIVE_BRIDGE_KEY));await audit(e,u.id,"drive_connect","archive","Google Drive");return j({connected:true})}if(await getCfg(e,"refresh"))fail(409,"تم الربط بالفعل");if(!e.GOOGLE_CLIENT_ID||!e.GOOGLE_CLIENT_SECRET||!e.DATA_KEY||!e.STORAGE_EMAIL)fail(503,"أكمل إعداد مفاتيح Google في Cloudflare");const state=random();await run(e,"INSERT INTO oauth_states(hash,expires) VALUES(?,?)",await hash(state),now()+600000);return j({url:"https://accounts.google.com/o/oauth2/v2/auth?"+query({client_id:e.GOOGLE_CLIENT_ID,redirect_uri:url.origin+"/oauth/callback",response_type:"code",scope:"https://www.googleapis.com/auth/drive.file",access_type:"offline",prompt:"consent",state})})}
 if(p==="/api/admin/orgs"&&m==="POST"){admin(u);const b=await body(r),id=random(),name=clean(b.name,100);await batch(e,[stmt(e,"INSERT INTO orgs(id,name) VALUES(?,?)",id,name),auditStmt(e,u.id,"org_create",id,name)]);return j({id,name},201)}
 if(p==="/api/admin/members"&&m==="GET"){admin(u);return j({members:(await rows(e,"SELECT members.id,members.name,members.org,members.active,orgs.name AS organization,member_policies.quota_bytes AS quotaBytes,member_policies.allowed_paths,config.value AS profile_value FROM members JOIN orgs ON orgs.id=members.org LEFT JOIN member_policies ON member_policies.member=members.id LEFT JOIN config ON config.key=(\'member_profile:\' || members.id) ORDER BY members.created DESC LIMIT 500")).map(({profile_value,...m})=>({...m,...readProfile(profile_value)}))})}
 if(p==="/api/admin/members"&&m==="POST"){admin(u);const b=await body(r),org=await row(e,"SELECT id FROM orgs WHERE id=?",b.org);if(!org)fail(404,"المؤسسة غير موجودة");const code=random(),id=random(),name=clean(b.name,100),profile=validateProfile(b);await batch(e,[stmt(e,"INSERT INTO members(id,org,name,code_hash,created) VALUES(?,?,?,?,?)",id,org.id,name,await hash(code),now()),auditStmt(e,u.id,"member_create",id,name),profileStmt(e,id,profile)]);return j({id,name,code,...profile},201)}
 if(/^\/api\/admin\/members\/[a-f0-9]{64}\/profile$/.test(p)&&m==="PUT"){admin(u);const id=p.split("/")[4],b=await body(r),profile=validateProfile(b);if(!await row(e,"SELECT id FROM members WHERE id=?",id))fail(404,"العضو غير موجود");await batch(e,[profileStmt(e,id,profile),auditStmt(e,u.id,"member_profile",id,JSON.stringify(profile))]);return j(profile)}
 if(/^\/api\/admin\/members\/[a-f0-9]{64}$/.test(p)&&m==="PATCH"){admin(u);const id=p.split("/").pop(),b=await body(r);if(typeof b.active!=="boolean")fail(400,"حالة غير صالحة");if(await v4deleted(e,id))fail(410,"تم حذف الحساب نهائيًا");if(!await row(e,"SELECT id FROM members WHERE id=?",id))fail(404,"العضو غير موجود");const changes=[stmt(e,"UPDATE members SET active=? WHERE id=?",b.active?1:0,id),auditStmt(e,u.id,b.active?"member_enable":"member_disable",id)];if(!b.active)changes.push(stmt(e,"DELETE FROM push_subscriptions WHERE session IN (SELECT hash FROM sessions WHERE member=?)",id),stmt(e,"DELETE FROM sessions WHERE member=?",id),stmt(e,"DELETE FROM device_sessions WHERE member=?",id));await batch(e,changes);return j({ok:true})}
 if(p==="/api/admin/devices"&&m==="GET"){
  admin(u);const id=url.searchParams.get("member");
  const extra=id?" AND d.member=?":"",args=id?[now(),id]:[now()];
  const devices=await rows(e,"SELECT d.hash AS id,d.member,d.label,d.created,d.last_seen AS lastSeen,COALESCE(m.name,'Abdo Badran') AS name,d.role FROM device_sessions d JOIN sessions s ON s.hash=d.hash LEFT JOIN members m ON m.id=d.member WHERE s.expires>?"+extra+" ORDER BY d.last_seen DESC LIMIT 500",...args);
  return j({devices:devices.map(d=>({...d,current:d.id===u.session}))});
 }
 if(/^\/api\/admin\/devices\/[a-f0-9]{64}$/.test(p)&&m==="DELETE"){
  admin(u);const id=p.split("/").pop();if(id===u.session)fail(400,"استخدم تسجيل الخروج لجهازك الحالي");
  const d=await row(e,"SELECT member FROM sessions WHERE hash=?",id);if(!d)fail(404,"الجهاز غير موجود");
  await batch(e,[stmt(e,"DELETE FROM sessions WHERE hash=?",id),stmt(e,"DELETE FROM device_sessions WHERE hash=?",id),stmt(e,"DELETE FROM push_subscriptions WHERE session=?",id),auditStmt(e,u.id,"device_revoke",d.member,id.slice(0,12))]);return j({ok:true});
 }
 if(/^\/api\/admin\/members\/[a-f0-9]{64}\/policy$/.test(p)&&m==="PUT"){
  admin(u);const id=p.split("/")[4],b=await body(r);
  if(!await row(e,"SELECT id FROM members WHERE id=?",id))fail(404,"العضو غير موجود");
  if(b.quotaBytes!==null&&(!Number.isSafeInteger(b.quotaBytes)||b.quotaBytes<0||b.quotaBytes>100*1024**4))fail(400,"المساحة غير صالحة");
  if(!Array.isArray(b.allowedPaths)||b.allowedPaths.length>50)fail(400,"حدد حتى 50 مسارًا");
  const paths=[...new Set(b.allowedPaths.map(x=>{if(typeof x!=="string")fail(400,"مجلد غير صالح");return canonical(x.split("/"))}))];
  await batch(e,[stmt(e,"INSERT INTO member_policies(member,quota_bytes,allowed_paths,updated) VALUES(?,?,?,?) ON CONFLICT(member) DO UPDATE SET quota_bytes=excluded.quota_bytes,allowed_paths=excluded.allowed_paths,updated=excluded.updated",id,b.quotaBytes,JSON.stringify(paths),now()),auditStmt(e,u.id,"policy_update",id,JSON.stringify({quotaBytes:b.quotaBytes,allowedPaths:paths}))]);return j({quotaBytes:b.quotaBytes,allowedPaths:paths});
 }
 if(p==="/api/admin/stats"&&m==="GET"){admin(u);return j(await stats(e))}
 if(p==="/api/admin/storage"&&m==="GET"){admin(u);return j(await storageInfo(e))}
 if(p==="/api/admin/audit"&&m==="GET"){
  admin(u);const limit=intParam(url.searchParams.get("limit"),100,1,300),offset=intParam(url.searchParams.get("offset"),0,0,100000);
  const data=await rows(e,"SELECT a.id,a.actor,a.action,a.target,a.detail,a.created,COALESCE(m.name,CASE WHEN a.actor='admin' THEN 'Abdo Badran' ELSE a.actor END) AS actorName FROM audit_log a LEFT JOIN members m ON m.id=a.actor ORDER BY a.created DESC,a.id DESC LIMIT ? OFFSET ?",limit+1,offset);
  return j({events:data.slice(0,limit),nextOffset:data.length>limit?offset+limit:null});
 }
 if(p==="/api/admin/notifications"&&m==="GET"){
  admin(u);const since=Number(await getCfg(e,"notifications_seen")||0),through=now();
  const count=await row(e,"SELECT COUNT(*) AS count FROM uploads WHERE status='complete' AND updated>? AND updated<=?",since,through);
  const items=await rows(e,"SELECT x.id,x.name,x.folder,x.size,x.updated,COALESCE(m.name,'Abdo Badran') AS uploader FROM uploads x LEFT JOIN members m ON m.id=x.member WHERE x.status='complete' AND x.updated>? AND x.updated<=? ORDER BY x.updated DESC LIMIT 30",since,through);
  return j({count:count.count,items,through});
 }
 if(p==="/api/admin/notifications/read"&&m==="POST"){
  admin(u);const b=await body(r);if(!Number.isSafeInteger(b.through)||b.through<0||b.through>now())fail(400,"تاريخ غير صالح");
  await run(e,"INSERT INTO config(key,value) VALUES('notifications_seen',?) ON CONFLICT(key) DO UPDATE SET value=CAST(MAX(CAST(value AS INTEGER),CAST(excluded.value AS INTEGER)) AS TEXT)",String(b.through));return j({ok:true});
 }

 if(p==="/api/folders"&&m==="GET"){const org=url.searchParams.get("org");scope(u,org);const o=await row(e,"SELECT * FROM orgs WHERE id=?",org);if(!o)fail(404,"المؤسسة غير موجودة");const list=await rows(e,"SELECT name,parent,drive_id FROM folders WHERE org=? AND drive_id IS NOT NULL ORDER BY created LIMIT 2000",org);const paths=new Map([[o.root,""]]);for(let i=0;i<8;i++)for(const f of list)if(paths.has(f.parent))paths.set(f.drive_id,[paths.get(f.parent),f.name].filter(Boolean).join(" / "));const pol=await policy(e,u);return j({paths:[...paths.values()].filter(p=>p&&pathAllowed(pol.allowedPaths,p)).sort(),allowedPaths:pol.allowedPaths})}
 if(p==="/api/folders"&&m==="POST"){const b=await body(r);scope(u,b.org);const o=await row(e,"SELECT * FROM orgs WHERE id=?",b.org);if(!o)fail(404,"المؤسسة غير موجودة");await checkPath(e,u,canonical(b.parts));const f=await resolveFolder(e,o,b.parts);if(u.role==="admin")await audit(e,u.id,"folder_create",o.id,f.path);return j({path:f.path},201)}
 if(p==="/api/uploads"&&m==="GET")return j(await archive(e,u,url));
 if(p==="/api/uploads"&&m==="POST")return createUpload(r,e,u);
 const match=p.match(/^\/api\/uploads\/([a-f0-9]{64})(?:\/(chunk|status))?$/);
 if(match){const x=await uploadInfo(e,u,match[1]);if(x.status==="uploading")await checkPath(e,u,x.folder);if(match[2]==="status"&&m==="GET")return j(await probe(e,x));if(match[2]==="chunk"&&m==="PUT"){if(x.status!=="uploading"||!x.session)fail(409,"الرفع غير متاح");const range=r.headers.get("content-range")?.match(/^bytes (\d+)-(\d+)\/(\d+)$/);if(!range)fail(400,"نطاق غير صالح");const [start,end,total]=range.slice(1).map(Number),len=end-start+1;if(![start,end,total].every(Number.isSafeInteger)||start!==x.offset||end>=x.size||total!==x.size||len<=0||len>CHUNK||(end+1<total&&len%(256*1024)!==0))fail(409,"راجع موضع الاستكمال");const actual=Number(r.headers.get("content-length"));if(!r.body||actual!==len)fail(400,"طول غير صالح");const bytes=await r.arrayBuffer();if(bytes.byteLength!==len)fail(400,"الطول الفعلي غير صحيح");const result=await fetch(sessionURL(await decrypt(e,x.session)),{method:"PUT",redirect:"manual",headers:{"Content-Type":x.mime,"Content-Length":String(len),"Content-Range":r.headers.get("content-range")},body:bytes});return j(await recordResult(e,x,result))}}
 if(p==="/api/admin/trash"&&m==="POST"){admin(u);const b=await body(r),x=await row(e,"SELECT * FROM uploads WHERE id=? AND status='complete'",b.id);if(!x?.drive_id)fail(404,"الملف غير موجود");await drive(e,"/files/"+encodeURIComponent(x.drive_id),{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({trashed:true})});await batch(e,[stmt(e,"UPDATE uploads SET status='trashed',updated=? WHERE id=?",now(),x.id),auditStmt(e,u.id,"file_trash",x.id,x.name)]);return j({ok:true})}
 fail(404,"المسار غير موجود")}
export default {async fetch(r,e,ctx){e={...e,pushContext:ctx};let response;let allowed;try{allowed=new URL(e.APP_URL).origin}catch{return j({error:"التطبيق غير مهيأ"},503)}const origin=r.headers.get("origin");if(origin&&origin!==allowed)return j({error:"Origin not allowed"},403);const cors={"Access-Control-Allow-Origin":allowed,"Access-Control-Allow-Methods":"GET,POST,PUT,PATCH,DELETE,OPTIONS","Access-Control-Allow-Headers":"Authorization,Content-Type,Content-Range","Access-Control-Max-Age":"600","Vary":"Origin","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer"};try{if(r.method==="OPTIONS")response=new Response(null,{status:204});else response=await route(r,e)}catch(err){response=j({error:err instanceof Err?err.message:"خطأ في الخادم؛ حاول مرة أخرى"},err instanceof Err?err.status:500)}return new Response(response.body,{status:response.status,headers:{...Object.fromEntries(response.headers),...cors}})}};
export {clean,hash,encrypt,decrypt,sessionURL,CHUNK,validPushEndpoint,pushPayload};

