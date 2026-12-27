import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const code=readFileSync(new URL('../apps-script/Code.gs',import.meta.url),'utf8');
const key='a'.repeat(64);
const make=()=>{
 let calls=0;
 const ctx=vm.createContext({
 ContentService:{MimeType:{JSON:'JSON'},createTextOutput:s=>({setMimeType:()=>JSON.parse(s)})},
 PropertiesService:{getScriptProperties:()=>({getProperty:()=>key})},
 Drive:{About:{get:()=>{calls++;return {user:{emailAddress:'office@example.com'}}}},Files:{create:(r)=>{calls++;return {id:'folder'}},get:()=>({appProperties:{}}),update:()=>{calls++;throw Error('should never be called')}}},
 });
 vm.runInContext(code,ctx);return {ctx,calls:()=>calls,post:x=>ctx.doPost({postData:{contents:JSON.stringify(x)}})};
};
test('Apps Script denies unauthenticated, unknown and unrelated requests without Drive mutation',()=>{
 const m=make();assert.equal(m.ctx.doGet().ok,false);assert.equal(m.post({action:'health',key:'bad'}).ok,false);assert.equal(m.post({action:'folder',key:'a'.repeat(63),name:'x'}).ok,false);assert.equal(m.post({action:'trash',key,id:'unrelated'}).ok,false);assert.equal(m.post({action:'folder',key,name:'../bad'}).ok,false);assert.equal(m.calls(),0);
 assert.equal(m.post({action:'health',key}).email,'office@example.com');assert.equal(m.post({action:'folder',key,name:'test'}).data.id,'folder');assert.equal(m.calls(),2);
});
test('V2: storage quota is protected and no scope expansion is needed',()=>{
 const src=readFileSync(new URL('../apps-script/appsscript.json',import.meta.url),'utf8');
 assert.deepEqual(JSON.parse(src).oauthScopes,['https://www.googleapis.com/auth/drive.file','https://www.googleapis.com/auth/script.external_request']);
 let calls=0;
 const ctx=vm.createContext({ContentService:{MimeType:{JSON:'JSON'},createTextOutput:s=>({setMimeType:()=>JSON.parse(s)})},PropertiesService:{getScriptProperties:()=>({getProperty:()=>key})},Drive:{About:{get:(args)=>{assert.equal(args.fields,'storageQuota');calls++;return {storageQuota:{limit:'1000',usage:'100'}}}}}});
 vm.runInContext(code,ctx);const post=x=>ctx.doPost({postData:{contents:JSON.stringify(x)}});
 assert.equal(post({action:'storage',key:'x'.repeat(64)}).ok,false);assert.equal(calls,0);assert.equal(post({action:'storage',key}).storageQuota.usage,'100');assert.equal(calls,1);
});
