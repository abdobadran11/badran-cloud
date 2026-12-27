/* Local queue. Only explicitly selected files are stored; account/session isolated. */
'use strict';
const BCQueue=(()=>{
 const DB='badran-cloud-v3-queue', STORE='items', AUTH='auth', enc=new TextEncoder(), CHUNK=4194304;
 let dbp;
 function db(){return dbp ||= new Promise((ok,no)=>{const r=indexedDB.open(DB,1);r.onupgradeneeded=()=>{r.result.createObjectStore(STORE,{keyPath:'key'}).createIndex('scope','scope');r.result.createObjectStore(AUTH,{keyPath:'scope'})};r.onsuccess=()=>ok(r.result);r.onerror=()=>{dbp=null;no(r.error)};r.onblocked=()=>{dbp=null;no(Error('التخزين المحلي مشغول'))}})}
 async function tx(store,mode,fn){const d=await db();return new Promise((ok,no)=>{const t=d.transaction(store,mode),r=fn(t.objectStore(store));t.oncomplete=()=>ok(r?.result);t.onerror=()=>no(t.error);t.onabort=()=>no(t.error||Error('Storage aborted'))})}
 const hex=x=>Array.from(new Uint8Array(x),v=>v.toString(16).padStart(2,'0')).join('');
 const scope=async token=>hex(await crypto.subtle.digest('SHA-256',enc.encode(token)));
 const list=s=>tx(STORE,'readonly',o=>o.index('scope').getAll(s));
 const get=k=>tx(STORE,'readonly',o=>o.get(k));
 const put=x=>tx(STORE,'readwrite',o=>o.put(x));
 const del=k=>tx(STORE,'readwrite',o=>o.delete(k));
 const creds=s=>tx(AUTH,'readonly',o=>o.get(s));
 const authorize=(s,token,api)=>tx(AUTH,'readwrite',o=>o.put({scope:s,token,api}));
 const forget=async s=>{await tx(AUTH,'readwrite',o=>o.delete(s));for(const x of await list(s))await del(x.key)};
 const scopes=()=>tx(AUTH,'readonly',o=>o.getAllKeys());
 const lock=(s,fn)=>navigator.locks?navigator.locks.request('bc-v3:'+s,fn):fn();
 const random=()=>crypto.randomUUID().replaceAll('-','')+crypto.randomUUID().replaceAll('-','');
 async function fingerprint(file){const hashes=[];for(let i=0;i<file.size;i+=CHUNK)hashes.push(hex(await crypto.subtle.digest('SHA-256',await file.slice(i,i+CHUNK).arrayBuffer())));return hex(await crypto.subtle.digest('SHA-256',enc.encode('BC2:'+file.size+':'+hashes.join(':'))))}
 async function request(a,p,method='GET',body,headers={}){const h={Authorization:'Bearer '+a.token,...headers};if(body&&!(body instanceof Blob)){h['Content-Type']='application/json';body=JSON.stringify(body)}const c=new AbortController(),timer=setTimeout(()=>c.abort(),120000);try{const r=await fetch(a.api+p,{method,headers:h,body,cache:'no-store',signal:c.signal});const v=await r.json();if(!r.ok)throw Object.assign(Error(v.error||'تعذر الاتصال'),{status:r.status});return v}finally{clearTimeout(timer)}}
 // One bounded chunk per call. Persist request key before creating remote session.
 async function step(a,x){if(x.status==='complete'||x.status==='duplicate'||!x.started)return x;
  if(!x.fingerprint){x.fingerprint=await fingerprint(x.file);await put(x)}
  if(!x.requestKey){x.requestKey=random();await put(x)}
  try{
   if(!x.id){const v=await request(a,'/api/uploads','POST',{org:x.org,parts:x.path,name:x.name,mime:x.file.type||'application/octet-stream',size:x.file.size,fingerprint:x.fingerprint,requestKey:x.requestKey});if(v.duplicate){x.status='duplicate';x.offset=x.file.size;await put(x);return x}x.id=v.id;x.offset=v.offset;x.status=v.status;await put(x)}
   else {const v=await request(a,'/api/uploads/'+x.id+'/status');x.offset=v.offset;x.status=v.status}
   if(x.status!=='complete'){const end=Math.min(x.offset+CHUNK,x.file.size),v=await request(a,'/api/uploads/'+x.id+'/chunk','PUT',x.file.slice(x.offset,end),{'Content-Range':'bytes '+x.offset+'-'+(end-1)+'/'+x.file.size,'Content-Type':'application/octet-stream'});x.offset=v.offset;x.status=v.status}
   x.error='';await put(x);return x;
  }catch(e){if(e.status===410||e.status===404&&x.id){x.id=null;x.offset=0;x.requestKey=random();await put(x)}else if(e.status===401){await forget(x.scope)}else if(e.status&&![408,409,429].includes(e.status)&&e.status<500){x.started=false;x.status='error';x.error=e.message;await put(x)}throw e}
 }
 return {list,get,put,del,scope,authorize,creds,forget,scopes,lock,step,random};
})();
