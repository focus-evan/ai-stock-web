import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {syncLibrary} from './sync-research-library.mjs';
import {verifyCatalogDigest} from './verify-catalog-digest.mjs';

test('catalog verification requires the activated bytes and a declared rewrite',()=>{
 const receipt={catalogSha256:'served',retirement:{changed:['catalog.json']}};
 verifyCatalogDigest('served','uploaded',receipt);
 verifyCatalogDigest('served','served',{catalogSha256:'served'});
 verifyCatalogDigest('served','uploaded',{catalogSha256:'served',preservedDouyin:{entries:1}});
 assert.throws(()=>verifyCatalogDigest('stale','uploaded',receipt),/verification failed/);
 assert.throws(()=>verifyCatalogDigest('uploaded','uploaded',receipt),/verification failed/);
 assert.throws(()=>verifyCatalogDigest('served','uploaded',{catalogSha256:'served'}),/verification failed/);
});

test('a committed Douyin source snapshot preserves the live overview and peer collections',async()=>{
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'douyin-scoped-sync-'));
 const full=path.join(temp,'full'),scoped=path.join(temp,'scoped'),destination=path.join(temp,'library'),reportFile=path.join(temp,'report.json');
 const write=(root,name,body)=>{const file=path.join(root,name);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,body);};
 try{
  write(destination, 'index.html', '<html><body>library</body></html>');
  write(destination, '_ui/reader.css', 'body {}');
  write(destination, '_ui/reader.js', '');
  write(full, 'douyin/methods/index.html', '<html><body>methods</body></html>');
  write(full,'index.html','<html><head><title>Overview</title></head><body>existing overview</body></html>');
  write(full,'stock-reports/index.html','<html><head><title>Peer report</title></head><body>keep peer</body></html>');
  write(full,'douyin/index.html','<html><head><title>Douyin</title></head><body>previous corpus</body></html>');
  await syncLibrary({source:full,destination,reportFile,scope:''});
  const overview=fs.readFileSync(path.join(destination,'content/index.html'),'utf8'),peer=fs.readFileSync(path.join(destination,'content/stock-reports/index.html'),'utf8');
  write(scoped,'index.html','<html><body>source-root marker; must not replace overview</body></html>');
  write(scoped,'douyin/index.html','<html><head><title>Updated corpus</title></head><body><a href="../stock-reports/index.html">peer</a><a href="new.html">new</a></body></html>');
  write(scoped,'douyin/new.html','<html><head><title>New transcript</title></head><body>actual text</body></html>');
  const {scopedFiles}=await syncLibrary({source:scoped,destination,reportFile,merge:true,scope:'douyin'});
  assert.deepEqual(scopedFiles,['catalog.json','.sync-manifest.json','content/douyin/index.html','content/douyin/new.html']);
  assert.equal(fs.readFileSync(path.join(destination,'content/index.html'),'utf8'),overview);
  assert.equal(fs.readFileSync(path.join(destination,'content/stock-reports/index.html'),'utf8'),peer);
  const body=fs.readFileSync(path.join(destination,'content/douyin/index.html'),'utf8');
  assert.ok(body.includes('href="../stock-reports/index.html"'));
  assert.ok(!body.includes('data-library-unavailable'));
  const catalog=JSON.parse(fs.readFileSync(path.join(destination,'catalog.json'),'utf8'));
  assert.deepEqual(new Set(catalog.collections.map(c=>c.id)),new Set(['douyin','stock-reports']));
  assert.ok(catalog.entries.some(e=>e.id==='douyin/new.html'));
  const verify = () => spawnSync(process.execPath, [fileURLToPath(new URL('./verify-research-library.mjs', import.meta.url))], {
    encoding: 'utf8',
    env: { ...process.env, RESEARCH_SOURCE_DIR: scoped, RESEARCH_LIBRARY_DIR: destination, RESEARCH_SOURCE_SCOPE: 'douyin' },
  });
  const verified = verify();
  assert.equal(verified.status, 0, verified.stdout + verified.stderr);
  const manifest=JSON.parse(fs.readFileSync(path.join(destination,'.sync-manifest.json'),'utf8'));
  const sizes=Object.fromEntries(manifest.files.map(name=>[name,fs.statSync(path.join(destination,'content',name)).size]));
  manifest.files.push('stock-reports/new-on-server.html');
  sizes['stock-reports/new-on-server.html']=435;
  const merged=await syncLibrary({source:scoped,destination,reportFile,merge:true,scope:'douyin',live:{manifest,sizes}});
  assert.equal(merged.copiedBytes,catalog.totalBytes+435);
  assert.deepEqual(merged.scopedFiles,scopedFiles);
  write(scoped, 'douyin/new.html', '<html><body>changed transcript</body></html>');
  const altered = verify();
  assert.notEqual(altered.status, 0);
  assert.ok(JSON.parse(altered.stdout).alteredReportText.includes('douyin/new.html'));
  await assert.rejects(syncLibrary({source:scoped,destination,reportFile,scope:'douyin'}),/requires merge/);
  await assert.rejects(syncLibrary({source:scoped,destination,reportFile,merge:true,scope:'../other'}),/Invalid source scope/);
 }finally{
  assert.equal(path.dirname(path.resolve(temp)),path.resolve(os.tmpdir()));assert.ok(path.basename(temp).startsWith('douyin-scoped-sync-'));
  fs.rmSync(temp,{recursive:true,force:true});
 }
});
