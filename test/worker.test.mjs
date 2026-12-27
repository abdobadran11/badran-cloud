import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import worker,{clean,encrypt,decrypt,sessionURL} from '../worker/index.mjs';
const db=new DatabaseSync(':memory:');db.exec(readFileSync(new URL('../worker/schema.sql',import.meta.url),'utf8'));
const DB={prepare(q){return {bind(...a){return {first:async()=>db.prepare(q).get(...a),all:async()=>({results:db.prepare(q).all(...a)}),run:async()=>({meta:{changes:Number(db.prepare(q).run(...a).changes)}})}}}}};
const e={DB,APP_URL:'https://example.com/app/',ADMIN_CODE:'a'.repeat(64),DATA_KEY:Buffer.alloc(32,2).toString('base64')};
async function req(path,method='GET',token,body,origin='https://example.com'){const h={Origin:origin};if(token)h.Authorization='Bearer '+token;if(body!==undefined)h['Content-Type']='application/json';const r=await worker.fetch(new Request('https://example.worker.dev'+path,{method,headers:h,body:body===undefined?undefined:JSON.stringify(body)}),e);return [r.status,await r.json()]}
let admin,member,other,org,otherOrg,memberId;
test('safe filenames and secure URL',()=>{assert.equal(clean(' ملف.pdf '),'ملف.pdf');for(const s of ['../bad','a/b','a\\b','.'])assert.throws(()=>clean(s));assert.throws(()=>sessionURL('https://attacker.test/upload/drive/v3/files'));assert.ok(sessionURL('https://www.googleapis.com/upload/drive/v3/files?upload_id=x'))});
test('refresh/session encryption roundtrip',async()=>{const s=await encrypt(e,'private-token');assert.notEqual(s,'private-token');assert.equal(await decrypt(e,s),'private-token')});
test('health and wrong origin',async()=>{assert.equal((await req('/health'))[0],200);assert.equal((await req('/health','GET',null,undefined,'https://bad.test'))[0],403)});
test('unknown/short credentials are rejected',async()=>assert.equal((await req('/api/login','POST',null,{code:'abc'}))[0],401));
test('administrator login and create two orgs',async()=>{const [s,v]=await req('/api/login','POST',null,{code:e.ADMIN_CODE});assert.equal(s,200);admin=v.token;assert.equal(v.role,'admin');org=(await req('/api/admin/orgs','POST',admin,{name:'Office'}))[1].id;otherOrg=(await req('/api/admin/orgs','POST',admin,{name:'Other'}))[1].id;assert.ok(org&&otherOrg)});
test('admin creates member, member code is never returned in listing',async()=>{const [s,v]=await req('/api/admin/members','POST',admin,{name:'Member',org});assert.equal(s,201);memberId=v.id;member=(await req('/api/login','POST',null,{code:v.code}))[1].token;assert.ok(member);const x=(await req('/api/admin/members','GET',admin))[1].members[0];assert.equal(x.name,'Member');assert.equal(x.code_hash,undefined);assert.equal(x.code,undefined);const o=(await req('/api/admin/members','POST',admin,{name:'Other',org:otherOrg}))[1];other=(await req('/api/login','POST',null,{code:o.code}))[1].token});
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
