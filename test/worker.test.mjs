import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import worker,{clean,encrypt,decrypt,sessionURL} from '../worker/index.mjs';
const db=new DatabaseSync(':memory:');db.exec(readFileSync(new URL('../worker/schema.sql',import.meta.url),'utf8'));
const DB={prepare(q){return {bind(...a){const sync=()=>({meta:{changes:Number(db.prepare(q).run(...a).changes)}});return {first:async()=>db.prepare(q).get(...a),all:async()=>({results:db.prepare(q).all(...a)}),run:async()=>sync(),sync}}}},async batch(list){db.exec("BEGIN");try{const result=list.map(x=>x.sync());db.exec("COMMIT");return result}catch(err){db.exec("ROLLBACK");throw err}}};
const e={DB,APP_URL:'https://example.com/app/',ADMIN_CODE:'a'.repeat(64),DATA_KEY:Buffer.alloc(32,2).toString('base64')};
async function req(path,method='GET',token,body,origin='https://example.com'){const h={Origin:origin};if(token)h.Authorization='Bearer '+token;if(body!==undefined)h['Content-Type']='application/json';const r=await worker.fetch(new Request('https://example.worker.dev'+path,{method,headers:h,body:body===undefined?undefined:JSON.stringify(body)}),e);return [r.status,await r.json()]}
let admin,member,other,org,otherOrg,memberId;
test('safe filenames and secure URL',()=>{assert.equal(clean(' ملف.pdf '),'ملف.pdf');for(const s of ['../bad','a/b','a\\b','.'])assert.throws(()=>clean(s));assert.throws(()=>sessionURL('https://attacker.test/upload/drive/v3/files'));assert.ok(sessionURL('https://www.googleapis.com/upload/drive/v3/files?upload_id=x'))});
test('refresh/session encryption roundtrip',async()=>{const s=await encrypt(e,'private-token');assert.notEqual(s,'private-token');assert.equal(await decrypt(e,s),'private-token')});
test('health and wrong origin',async()=>{assert.equal((await req('/health'))[0],200);assert.equal((await req('/health','GET',null,undefined,'https://bad.test'))[0],403)});
test('unknown/short credentials are rejected',async()=>assert.equal((await req('/api/login','POST',null,{code:'abc'}))[0],401));
test('administrator login and create two orgs',async()=>{const [s,v]=await req('/api/login','POST',null,{code:e.ADMIN_CODE});assert.equal(s,200);admin=v.token;assert.equal(v.role,'admin');org=(await req('/api/admin/orgs','POST',admin,{name:'Office'}))[1].id;otherOrg=(await req('/api/admin/orgs','POST',admin,{name:'Other'}))[1].id;assert.ok(org&&otherOrg)});
test('admin creates member, member code is never returned in listing',async()=>{const [s,v]=await req('/api/admin/members','POST',admin,{name:'Member',org});assert.equal(s,201);memberId=v.id;member=(await req('/api/login','POST',null,{code:v.code}))[1].token;assert.ok(member);const x=(await req('/api/admin/members','GET',admin))[1].members[0];assert.equal(x.name,'Member');assert.equal(x.code_hash,undefined);assert.equal(x.code,undefined);const o=(await req('/api/admin/members','POST',admin,{name:'Other',org:otherOrg}))[1];other=(await req('/api/login','POST',null,{code:o.code}))[1].token});
test('member profile title is separate from privilege and admin-only',async()=>{const p='/api/admin/members/'+memberId+'/profile';assert.equal((await req(p,'PUT',member,{jobTitle:'Admin'}))[0],403);assert.equal((await req(p,'PUT',admin,{jobTitle:'x'.repeat(81)}))[0],400);assert.equal((await req(p,'PUT',admin,{jobTitle:'المصور',teamRole:'توثيق',role:'admin'}))[0],200);const [status,v]=await req('/api/me','GET',member);assert.equal(status,200);assert.equal(v.user.jobTitle,'المصور');assert.equal(v.user.teamRole,'توثيق');assert.equal(v.user.role,'member');assert.equal((await req('/api/admin/members','GET',admin))[1].members.find(x=>x.id===memberId).jobTitle,'المصور')});
test('member sees own organization only',async()=>{const [s,v]=await req('/api/me','GET',member);assert.equal(s,200);assert.equal(v.orgs.length,1);assert.equal(v.orgs[0].id,org)});
test('member cannot grant privileges or trash files',async()=>{for(const [p,m,b] of [['/api/admin/orgs','POST',{name:'X'}],['/api/admin/members','GET',undefined],['/api/admin/oauth','POST',{}],['/api/admin/trash','POST',{id:'x'}],['/api/admin/members/'+memberId,'PATCH',{active:false}]])assert.equal((await req(p,m,member,b))[0],403)});
test('cross-organization folder and upload access blocked',async()=>{assert.equal((await req('/api/folders?org='+otherOrg,'GET',member))[0],403);assert.equal((await req('/api/folders','POST',member,{org:otherOrg,parts:['x']}))[0],403);assert.equal((await req('/api/uploads','POST',member,{org:otherOrg,parts:['x'],name:'x',size:1}))[0],403)});
test('invalid size and unconnected drive do not upload',async()=>{assert.equal((await req('/api/uploads','POST',member,{org,parts:['x'],name:'x',size:0}))[0],400);assert.equal((await req('/api/uploads','POST',member,{org,parts:['x'],name:'x',size:1}))[0],503)});
test('upload session ownership enforced and members cannot see other uploads',async()=>{const id='e'.repeat(64);db.prepare('INSERT INTO uploads(id,org,member,folder,name,mime,size,status,created,updated) VALUES(?,?,?,?,?,?,?,?,?,?)').run(id,org,memberId,'event','x.mp4','video/mp4',8,'complete',Date.now(),Date.now());assert.equal((await req('/api/uploads/'+id+'/status','GET',other))[0],403);const x=(await req('/api/uploads','GET',other))[1];assert.equal(x.uploads.length,0);const v=(await req('/api/uploads','GET',member))[1];assert.equal(v.uploads.length,1);assert.equal(v.uploads[0].session,undefined);assert.equal(v.uploads[0].driveId,undefined)});
test('disabled users immediately lose session',async()=>{assert.equal((await req('/api/admin/members/'+memberId,'PATCH',admin,{active:false}))[0],200);assert.equal((await req('/api/me','GET',member))[0],401)});
test('mocked Drive resumable upload: bytes, status, completion and archive permission',async()=>{
 const real=globalThis.fetch;let stored=0,creates=0;
 const m=(await req('/api/admin/members','POST',admin,{name:'Upload user',org}))[1];
 const user=(await req('/api/login','POST',null,{code:m.code}))[1].token;
 db.prepare('INSERT INTO config(key,value) VALUES(?,?)').run('refresh',await encrypt(e,'refresh'));
 db.prepare('INSERT INTO config(key,value) VALUES(?,?)').run('access',await encrypt(e,JSON.stringify({token:'access',expires:Date.now()+3600000})));
 db.prepare('UPDATE orgs SET root=? WHERE id=?').run('ROOT',org);
 globalThis.fetch=async(url,init)=>{
   const u=new URL(url);
   if(u.pathname==='/drive/v3/files'&&init.method==='POST'){creates++;const b=JSON.parse(init.body);assert.equal(b.parents[0],'ROOT');return new Response(JSON.stringify({id:'FOLDER'}),{status:200})}
   if(u.pathname==='/upload/drive/v3/files'&&init.method==='POST'){const b=JSON.parse(init.body);assert.equal(b.parents[0],'FOLDER');assert.equal(b.name,'test.mp4');return new Response(null,{status:200,headers:{Location:'https://www.googleapis.com/upload/drive/v3/files?upload_id=secret'}})}
   if(u.pathname==='/upload/drive/v3/files'&&init.method==='PUT'){
     if(init.headers['Content-Range'].startsWith('bytes */'))return new Response(null,{status:308,headers:stored?{Range:'bytes=0-'+(stored-1)}:{}});
     assert.equal(init.body.byteLength,Number(init.headers['Content-Length']));stored+=init.body.byteLength;
     return stored===262145?new Response(JSON.stringify({id:'DRIVE_FILE',size:'262145'}),{status:200}):new Response(null,{status:308,headers:{Range:'bytes=0-'+(stored-1)}})
   }
   throw Error('Unexpected Google URL '+url)
 };
 try{
 const [s,v]=await req('/api/uploads','POST',user,{org,parts:['event'],name:'test.mp4',mime:'video/mp4',size:262145});assert.equal(s,201);assert.equal(v.session,undefined);assert.equal(creates,1);const id=v.id;
 const put=async(start,end)=>{const payload=new Uint8Array(end-start+1);const r=await worker.fetch(new Request('https://example.worker.dev/api/uploads/'+id+'/chunk',{method:'PUT',headers:{Origin:'https://example.com',Authorization:'Bearer '+user,'Content-Range':'bytes '+start+'-'+end+'/262145','Content-Length':String(payload.length)},body:payload}),e);return [r.status,await r.json()]};
 assert.equal((await put(5,262144))[0],409);const [s1,v1]=await put(0,262143);assert.equal(s1,200);assert.equal(v1.offset,262144);assert.equal((await req('/api/uploads/'+id+'/status','GET',user))[1].offset,262144);const [s2,v2]=await put(262144,262144);assert.equal(s2,200);assert.equal(v2.status,'complete');assert.equal(stored,262145);assert.equal((await req('/api/uploads/'+id+'/chunk','PUT',other,{}))[0],403);assert.equal((await req('/api/admin/trash','POST',user,{id}))[0],403);
 const hist=(await req('/api/uploads','GET',user))[1].uploads.find(x=>x.id===id);assert.equal(hist.status,'complete');assert.equal(hist.driveId,undefined);
 }finally{globalThis.fetch=real}
});

test('bridge: wrong account and unverified endpoint fail closed; authenticated call permits resumable upload',async()=>{
 const real=globalThis.fetch;
 e.DRIVE_BRIDGE_URL='https://script.google.com/macros/s/test/exec';e.DRIVE_BRIDGE_KEY='b'.repeat(64);e.STORAGE_EMAIL='office@example.com';
 const newOrg=(await req('/api/admin/orgs','POST',admin,{name:'Bridge org'}))[1].id;
 const m=(await req('/api/admin/members','POST',admin,{name:'Bridge member',org:newOrg}))[1];
 const user=(await req('/api/login','POST',null,{code:m.code}))[1].token;
 let owner='incorrect@example.com',payload,folderCount=0;
 globalThis.fetch=async(url,init)=>{
  const u=new URL(url);
  if(u.origin==='https://script.google.com'){
   assert.equal(init.method,'POST');assert.equal(init.redirect,'manual');payload=JSON.parse(init.body);assert.equal(payload.key,e.DRIVE_BRIDGE_KEY);
   return new Response(null,{status:302,headers:{Location:'https://script.googleusercontent.com/macros/echo?user_content_key=fake'}});
  }
  if(u.origin==='https://script.googleusercontent.com'){
   assert.equal(init.method,'GET');assert.equal(init.body,undefined);assert.equal(init.headers,undefined);
   if(payload.action==='health')return new Response(JSON.stringify({ok:true,email:owner}));
   if(payload.action==='folder'){folderCount++;return new Response(JSON.stringify({ok:true,data:{id:'FOLDER'+folderCount}}))}
   if(payload.action==='start'){assert.equal(payload.name,'test.txt');assert.equal(payload.parent,'FOLDER2');return new Response(JSON.stringify({ok:true,location:'https://www.googleapis.com/upload/drive/v3/files?upload_id=fake'}))}
  }
  if(u.origin==='https://www.googleapis.com'&&init.method==='PUT')return new Response(JSON.stringify({id:'FILE'}));
  throw Error('Unexpected fetch');
 };
 try{
  assert.equal((await req('/health'))[1].driveConnected,false);
  assert.equal((await req('/api/admin/oauth','POST',user))[0],403);
  assert.equal((await req('/api/admin/oauth','POST',admin))[0],403);
  assert.equal((await req('/api/folders','POST',user,{org:newOrg,parts:['test']}))[0],503);
  owner=e.STORAGE_EMAIL;
  assert.equal((await req('/api/admin/oauth','POST',admin))[1].connected,true);
  assert.equal((await req('/health'))[1].driveConnected,true);
  const [s,v]=await req('/api/uploads','POST',user,{org:newOrg,parts:['test'],name:'test.txt',size:2,mime:'text/plain'});assert.equal(s,201);assert.equal(v.session,undefined);assert.equal(folderCount,2);
  const r=await worker.fetch(new Request('https://example.worker.dev/api/uploads/'+v.id+'/chunk',{method:'PUT',headers:{Origin:'https://example.com',Authorization:'Bearer '+user,'Content-Range':'bytes 0-1/2','Content-Length':'2'},body:new Uint8Array([65,66])}),e);assert.equal(r.status,200);assert.equal((await r.json()).status,'complete');
  assert.equal((await req('/api/admin/trash','POST',user,{id:v.id}))[0],403);
  e.DRIVE_BRIDGE_KEY='c'.repeat(64);assert.equal((await req('/health'))[1].driveConnected,false);
 }finally{globalThis.fetch=real;delete e.DRIVE_BRIDGE_KEY;delete e.DRIVE_BRIDGE_URL;delete e.STORAGE_EMAIL;}
});

test('V2: additive migration preserves V1 data and can be applied again',()=>{
 const before=db.prepare('SELECT COUNT(*) AS n FROM uploads').get().n;
 const sql=readFileSync(new URL('../worker/migrations/002-v2.sql',import.meta.url),'utf8');
 db.exec(sql); db.exec(sql);
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM uploads').get().n,before);
 assert.ok(db.prepare("SELECT name FROM sqlite_master WHERE name='device_sessions'").get());
});
let v2user,v2id,v2code,v2org,v2dev,v2other;
test('V2: persistent member sessions, separate devices, legacy active migration and admin expiry',async()=>{
 v2org=(await req('/api/admin/orgs','POST',admin,{name:'V2 Office'}))[1].id;
 const m=(await req('/api/admin/members','POST',admin,{name:'V2 staff',org:v2org}))[1];v2id=m.id;v2code=m.code;
 const a=(await req('/api/login','POST',null,{code:v2code}))[1];v2user=a.token;assert.equal(a.persistent,true);
 const h=await (await import('../worker/index.mjs')).hash(v2user);
 assert.equal(db.prepare('SELECT expires FROM sessions WHERE hash=?').get(h).expires,253402300799000);
 const adminh=await (await import('../worker/index.mjs')).hash(admin);
 assert.ok(db.prepare('SELECT expires FROM sessions WHERE hash=?').get(adminh).expires<Date.now()+8*86400000);
 db.prepare('UPDATE sessions SET expires=? WHERE hash=?').run(Date.now()+3600000,h);
 db.prepare('DELETE FROM device_sessions WHERE hash=?').run(h);
 assert.equal((await req('/api/me','GET',v2user))[1].persistent,true);assert.equal(db.prepare('SELECT expires FROM sessions WHERE hash=?').get(h).expires,253402300799000);
 v2other=(await req('/api/login','POST',null,{code:v2code}))[1].token;
 const devices=(await req('/api/admin/devices?member='+v2id,'GET',admin))[1].devices;
 assert.equal(devices.length,2);assert.ok(!devices.some(x=>x.id===v2user||x.id===v2other));v2dev=devices.find(x=>x.id===h).id;
 assert.equal((await req('/api/admin/devices','GET',v2user))[0],403);
 assert.equal((await req('/api/admin/devices/'+v2dev,'DELETE',v2user))[0],403);
 assert.equal((await req('/api/admin/devices/'+v2dev,'DELETE',admin))[0],200);assert.equal((await req('/api/me','GET',v2user))[0],401);assert.equal((await req('/api/me','GET',v2other))[0],200);
 v2user=v2other;
});
test('V2: member folder prefix enforcement and quota validation without Drive mutation',async()=>{
 const p='/api/admin/members/'+v2id+'/policy';
 assert.equal((await req(p,'PUT',v2user,{quotaBytes:100,allowedPaths:['allowed']}))[0],403);
 assert.equal((await req(p,'PUT',admin,{quotaBytes:-1,allowedPaths:[]}))[0],400);
 assert.equal((await req(p,'PUT',admin,{quotaBytes:100,allowedPaths:['../x']}))[0],400);
 assert.equal((await req(p,'PUT',admin,{quotaBytes:100,allowedPaths:['allowed / child']}))[0],200);
 const v=(await req('/api/me','GET',v2user))[1];assert.deepEqual(v.policy,{quotaBytes:100,allowedPaths:['allowed / child']});
 for(const parts of [['allowed'],['allowed','childX'],['private']]){
  assert.equal((await req('/api/folders','POST',v2user,{org:v2org,parts}))[0],403);
  assert.equal((await req('/api/uploads','POST',v2user,{org:v2org,parts,name:'file.txt',size:10}))[0],403);
 }
 assert.equal((await req('/api/admin/members/'+v2id+'/policy','PUT',admin,{quotaBytes:100,allowedPaths:['allowed']}))[0],200);
});
test('V2: transactional quota, idempotency, duplicate pending vs complete, search, notifications, audit',async()=>{
 const real=globalThis.fetch;let calls=0,folders=0;
 db.prepare('UPDATE orgs SET root=? WHERE id=?').run('V2ROOT',v2org);
 globalThis.fetch=async(url,init)=>{
   const u=new URL(url);
   if(u.pathname==='/drive/v3/files'&&init.method==='POST'){folders++;return new Response(JSON.stringify({id:'FOLDER'+folders}),{status:200})}
   if(u.pathname==='/upload/drive/v3/files'&&init.method==='POST'){calls++;return new Response(null,{status:200,headers:{Location:'https://www.googleapis.com/upload/drive/v3/files?upload_id=key'+calls}})}
   if(u.pathname==='/upload/drive/v3/files'&&init.method==='PUT')return new Response(JSON.stringify({id:'DRIVE_FILE_'+calls,size:'50'}),{status:200});
   if(u.pathname==='/drive/v3/about')return new Response(JSON.stringify({storageQuota:{limit:"1000000",usage:"250000",usageInDrive:"200000",usageInDriveTrash:"1000"}}));
   throw Error('Unexpected URL '+url)
 };
 try{
  const payload={org:v2org,parts:['allowed'],name:'quarterly_2026.pdf',mime:'application/pdf',size:50,fingerprint:'1'.repeat(64),requestKey:'2'.repeat(64)};
  const [s,one]=await req('/api/uploads','POST',v2user,payload);assert.equal(s,201);assert.equal(calls,1);
  const replay=await req('/api/uploads','POST',v2user,payload);assert.equal(replay[0],200);assert.equal(replay[1].id,one.id);assert.equal(calls,1);
  assert.equal((await req('/api/uploads','POST',v2user,{...payload,requestKey:'3'.repeat(64)}))[0],409);
  const [quota]=await req('/api/uploads','POST',v2user,{...payload,size:51,requestKey:'4'.repeat(64),fingerprint:'3'.repeat(64)});assert.equal(quota,413);assert.equal(calls,1);
  assert.equal((await req('/api/uploads','POST',v2user,{...payload,requestKey:'bad'}))[0],400);
  const put=await worker.fetch(new Request('https://example.worker.dev/api/uploads/'+one.id+'/chunk',{method:'PUT',headers:{Origin:'https://example.com',Authorization:'Bearer '+v2user,'Content-Range':'bytes 0-49/50','Content-Length':'50'},body:new Uint8Array(50)}),e);
  assert.equal(put.status,200);assert.equal((await put.json()).status,'complete');
  const dup=await req('/api/uploads','POST',v2user,{...payload,requestKey:'3'.repeat(64),name:'same-content.pdf'});assert.equal(dup[0],200);assert.equal(dup[1].duplicate,true);assert.equal(calls,1);
  const hist=(await req('/api/uploads?q=quarterly_2026&status=complete&limit=1','GET',v2user))[1];assert.equal(hist.uploads.length,1);assert.equal(hist.uploads[0].name,payload.name);assert.equal(hist.uploads[0].driveId,undefined);
  assert.equal((await req('/api/uploads?member='+v2id,'GET',v2user))[0],403);
  assert.equal((await req('/api/uploads?q=%25','GET',v2user))[1].uploads.length,0);
  const stats=(await req('/api/admin/stats','GET',admin))[1];const m=stats.byMember.find(x=>x.id===v2id);assert.equal(m.files,1);assert.equal(m.bytes,50);assert.equal(m.reservedBytes,50);assert.equal(m.quotaBytes,100);
  assert.equal((await req('/api/admin/stats','GET',v2user))[0],403);
  assert.equal((await req('/api/admin/storage','GET',v2user))[0],403);
  const storage=(await req('/api/admin/storage','GET',admin))[1];assert.equal(storage.remaining,750000);
  const n=(await req('/api/admin/notifications','GET',admin))[1];assert.ok(n.count>0);assert.ok(n.items.some(x=>x.id===one.id));assert.equal((await req('/api/admin/notifications','GET',v2user))[0],403);
  assert.equal((await req('/api/admin/notifications/read','POST',admin,{through:n.through}))[0],200);assert.equal((await req('/api/admin/notifications','GET',admin))[1].count,0);
  const audit=(await req('/api/admin/audit','GET',admin))[1].events;assert.ok(audit.some(x=>x.action==='policy_update'&&x.target===v2id));assert.ok(audit.some(x=>x.action==='device_revoke'));assert.ok(!JSON.stringify(audit).includes(v2code));assert.equal((await req('/api/admin/audit','GET',v2user))[0],403);
  assert.equal((await req('/api/admin/members/'+v2id,'PATCH',admin,{active:false}))[0],200);assert.equal((await req('/api/me','GET',v2user))[0],401);assert.equal((await req('/api/login','POST',null,{code:v2code}))[0],401);
  assert.equal((await req('/api/admin/devices?member='+v2id,'GET',admin))[1].devices.length,0);
 }finally{globalThis.fetch=real}
});
test('V2: simultaneous upload claims enforce quota with no duplicate Drive sessions',async()=>{
 const real=globalThis.fetch;let calls=0;
 const member=(await req('/api/admin/members','POST',admin,{name:'Racing',org:v2org}))[1];
 const u=(await req('/api/login','POST',null,{code:member.code}))[1].token;
 await req('/api/admin/members/'+member.id+'/policy','PUT',admin,{quotaBytes:100,allowedPaths:['allowed']});
 globalThis.fetch=async(url,init)=>{const t=new URL(url);if(t.pathname==='/upload/drive/v3/files'&&init.method==='POST'){calls++;await new Promise(r=>setTimeout(r,30));return new Response(null,{status:200,headers:{Location:'https://www.googleapis.com/upload/drive/v3/files?upload_id=x'}})}throw Error('unexpected URL')};
 try{
 const b={org:v2org,parts:['allowed'],name:'race1.txt',size:75,fingerprint:'c'.repeat(64),requestKey:'d'.repeat(64)};
 const result=await Promise.all([req('/api/uploads','POST',u,b),req('/api/uploads','POST',u,{...b,name:'race2.txt',fingerprint:'e'.repeat(64),requestKey:'f'.repeat(64)})]);
 assert.deepEqual(result.map(x=>x[0]).sort((a,b)=>a-b),[201,413]);assert.equal(calls,1);
 }finally{globalThis.fetch=real}
});
test('V3: push keys, server-side encrypted subscriptions, origin validation and rate limit',async()=>{
 const user=(await req('/api/login','POST',null,{code:e.ADMIN_CODE}))[1].token;
 const first=await req('/api/push/key','GET',user);assert.equal(first[0],200);assert.match(first[1].key,/^[A-Za-z0-9_-]{87}$/);assert.equal((await req('/api/push/key','GET',user))[1].key,first[1].key);
 assert.equal((await req('/api/push/key'))[0],401);
 const pair=await crypto.subtle.generateKey({name:'ECDH',namedCurve:'P-256'},true,['deriveBits']),pub=Buffer.from(await crypto.subtle.exportKey('raw',pair.publicKey)).toString('base64url'),auth=Buffer.alloc(16,7).toString('base64url');
 const sub={endpoint:'https://fcm.googleapis.com/fcm/send/test-subscription',keys:{p256dh:pub,auth}};
 for(const endpoint of ['http://fcm.googleapis.com/fcm/send/x','https://fcm.googleapis.com.evil.test/x','https://127.0.0.1/x','https://fcm.googleapis.com@evil.test/x','https://a.push.apple.com:444/x'])assert.equal((await req('/api/push/subscription','POST',user,{...sub,endpoint}))[0],400);
 assert.equal((await req('/api/push/subscription','GET',user))[1].enabled,false);assert.equal((await req('/api/push/subscription','POST',user,sub))[0],200);assert.equal((await req('/api/push/subscription','GET',user))[1].enabled,true);const saved=db.prepare('SELECT subscription FROM push_subscriptions').get().subscription;assert.equal(saved.includes(sub.endpoint),false);assert.deepEqual(JSON.parse(await decrypt(e,saved)),sub);
 const real=globalThis.fetch;let sent=0;globalThis.fetch=async(url,init)=>{assert.equal(url,sub.endpoint);assert.equal(init.redirect,'manual');assert.match(init.headers.Authorization,/^vapid t=/);assert.equal(init.headers['Content-Encoding'],'aes128gcm');assert.ok(init.body.length>100);sent++;return new Response(null,{status:201})};
 try{assert.equal((await req('/api/push/test','POST',user))[0],200);assert.equal((await req('/api/push/test','POST',user))[0],429);assert.equal(sent,1)}finally{globalThis.fetch=real}
 assert.equal((await req('/api/logout','POST',user))[0],200);assert.equal(db.prepare('SELECT COUNT(*) AS n FROM push_subscriptions').get().n,0);
});
test('V3: migration adds only push storage and is safely repeatable',()=>{const d=new DatabaseSync(':memory:');const schema=readFileSync(new URL('../worker/schema.sql',import.meta.url),'utf8'),migration=readFileSync(new URL('../worker/migrations/003-v3.sql',import.meta.url),'utf8');d.exec(schema.replace(migration,''));d.exec("INSERT INTO orgs(id,name) VALUES('existing','Existing')");d.exec(migration);d.exec(migration);assert.equal(d.prepare("SELECT name FROM orgs WHERE id='existing'").get().name,'Existing');assert.equal(d.prepare('SELECT COUNT(*) AS n FROM push_subscriptions').get().n,0);d.close()});
