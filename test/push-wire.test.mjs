import test from 'node:test';
import assert from 'node:assert/strict';
import {createECDH,hkdfSync,createDecipheriv,randomBytes} from 'node:crypto';
import {pushPayload} from '../worker/index.mjs';
test('RFC8291: independent receiver decrypts real generated payload, rejects tampering',async()=>{
 const receiver=createECDH('prime256v1');receiver.generateKeys();const publicKey=receiver.getPublicKey(),auth=randomBytes(16);
 const sub={endpoint:'https://fcm.googleapis.com/fcm/send/qa',keys:{p256dh:publicKey.toString('base64url'),auth:auth.toString('base64url')}};
 const encrypted=Buffer.from(await pushPayload(sub,'complete')),salt=encrypted.subarray(0,16);
 assert.equal(encrypted.readUInt32BE(16),4096);const pubLen=encrypted[20];assert.equal(pubLen,65);
 const sender=encrypted.subarray(21,21+pubLen),record=encrypted.subarray(21+pubLen);
 const shared=receiver.computeSecret(sender);
 const ikm=hkdfSync('sha256',shared,auth,Buffer.concat([Buffer.from('WebPush: info\0'),publicKey,sender]),32);
 const cek=hkdfSync('sha256',ikm,salt,Buffer.from('Content-Encoding: aes128gcm\0'),16),nonce=hkdfSync('sha256',ikm,salt,Buffer.from('Content-Encoding: nonce\0'),12);
 function decrypt(r){const d=createDecipheriv('aes-128-gcm',cek,nonce);d.setAuthTag(r.subarray(-16));return Buffer.concat([d.update(r.subarray(0,-16)),d.final()])}
 const clear=decrypt(record);assert.equal(clear.at(-1),2);assert.deepEqual(JSON.parse(clear.subarray(0,-1).toString()),{event:'complete'});
 const tampered=Buffer.from(record);tampered[0]^=1;assert.throws(()=>decrypt(tampered));assert.notDeepEqual(Buffer.from(await pushPayload(sub,'complete')),encrypted);
});
