import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, dirname, basename } from 'node:path';
import { get } from 'node:https';
import { readFileSync } from 'node:fs';

async function freePort() {
  const server=createServer();
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const port=server.address().port;
  await new Promise(resolve=>server.close(resolve));
  return port;
}

test('camera profiles and human calibration: real Python geometry, ownership, draft and independent verification', {timeout:60000}, async()=>{
  const fixture=spawnSync(process.env.CAMERA_PYTHON||'python',['-X','utf8','-c',
    "import sys,json;sys.path.insert(0,'server');from test_human_calibration import HumanCalibrationTests;t=HumanCalibrationTests();t.setUp();a=t.samples();b=t.samples(6);print(json.dumps(dict(profiles=t.profiles,samples=a,independent=b,baseline=t.baseline)))"],{encoding:'utf8'});
  assert.equal(fixture.status,0,fixture.stderr);
  const data=JSON.parse(fixture.stdout), token=randomUUID();
  const directory=await mkdtemp(join(tmpdir(),'mg-camera-setup-'));
  const [analysisPort,cameraPort]=await Promise.all([freePort(),freePort()]);
  const certificate=join(directory,'analysis.pem');
  const env={...process.env,MG_DATA_DIR:directory,MG_INTERNAL_TOKEN:token,HOST:'127.0.0.1',
    MG_ANALYSIS_TLS_CERT:certificate,MG_ANALYSIS_TLS_KEY:join(directory,'analysis.key'),
    NODE_EXTRA_CA_CERTS:certificate,ANALYSIS_URL:`https://127.0.0.1:${analysisPort}`,MG_PHONE_SERVER:'false'};
  const prepared=spawnSync(env.CAMERA_PYTHON||'python',['-B','server/analysis_tls.py'],{env,encoding:'utf8'});
  assert.equal(prepared.status,0,prepared.stderr);
  const ca=readFileSync(certificate,'utf8');
  function analysisReady() {
    return new Promise((resolve,reject)=>{
      const probe=get(env.ANALYSIS_URL+'/health',{ca,signal:AbortSignal.timeout(1000)},response=>{
        response.resume();
        resolve(response.statusCode===200);
      });
      probe.on('error',reject);
    });
  }
  const children=[spawn(env.CAMERA_PYTHON||'python',['-X','utf8','-u','server/analysis-service.py'],{env:{...env,PORT:String(analysisPort)},stdio:['ignore','pipe','pipe']}),
    spawn(process.execPath,['server/camera-service.js'],{env:{...env,PORT:String(cameraPort)},stdio:['ignore','pipe','pipe']})];
  const logs=[];
  children.forEach(child=>{child.stderr.on('data',chunk=>logs.push(chunk.toString()));child.stdout.on('data',()=>{});});
  async function request(path,{owner='owner-a',body,method=body?'POST':'GET',status=200}={}) {
    const response=await fetch(`http://127.0.0.1:${cameraPort}${path}`,{method,headers:{'X-MG-Internal':token,'X-MG-User':owner,'X-MG-Role':'patient','Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});
    const value=await response.json();
    assert.equal(response.status,status,`${path}: ${JSON.stringify(value)}\n${logs.join('')}`);
    return value;
  }
  try {
    for(const origin of [env.ANALYSIS_URL,`http://127.0.0.1:${cameraPort}`]) {
      let ready=false;
      let readinessError;
      for(let i=0;i<100&&!ready;i++) {
        try { ready=origin===env.ANALYSIS_URL ? await analysisReady() : (await fetch(`${origin}/health`)).ok; }
        catch(error) { readinessError=error.cause??error; }
        if(!ready)await new Promise(resolve=>setTimeout(resolve,100));
      }
      assert.ok(ready,[origin, readinessError, ...logs].join('\n'));
    }
    const ids=[];
    for(const [i,profile] of data.profiles.entries()) ids.push((await request('/api/cameras/profiles',{status:201,body:{name:`Camera ${i+1}`,profile}})).id);
    assert.equal((await request('/api/cameras/profiles')).items.length,2);
    assert.equal((await request('/api/cameras/profiles',{owner:'owner-b'})).items.length,0);
    await request('/api/cameras/profiles',{status:422,body:{name:'Bad',profile:{...data.profiles[0],K:[[0]]}}});
    const payload={operation:'human_calibrate',samples:data.samples,profileIds:ids,baseline:data.baseline,expectedAngle:90};
    await request('/api/cameras/process',{owner:'owner-b',body:payload,status:404});
    const draft=await request('/api/cameras/process',{body:payload});
    assert.equal(draft.calibration.verification.passed,false);
    await request(`/internal/calibrations/${draft.calibrationId}/owner-a`,{status:409});
    await request('/api/cameras/process',{status:422,body:{operation:'verify_calibration',calibrationId:draft.calibrationId,samples:data.samples.slice(0,4),measurement:{segment:'leftUpperArm',length:.3}}});
    const verified=await request('/api/cameras/process',{body:{operation:'verify_calibration',calibrationId:draft.calibrationId,samples:data.independent,measurement:{segment:'leftUpperArm',length:.3}}});
    assert.equal(verified.report.passed,true);
    assert.notEqual(verified.calibrationId,draft.calibrationId);
    const stored=await request(`/internal/calibrations/${verified.calibrationId}/owner-a`);
    assert.equal(stored.calibration.verification.passed,true);
    assert.deepEqual(stored.calibration.profileIds,ids);
    await request(`/internal/calibrations/${draft.calibrationId}/owner-a`,{status:409});
  } finally {
    await Promise.all(children.map(child=>new Promise(resolve=>{if(child.exitCode!==null)return resolve();child.once('exit',resolve);child.kill();})));
    assert.equal(dirname(resolve(directory)),resolve(tmpdir()));
    assert.ok(basename(directory).startsWith('mg-camera-setup-'));
    await rm(directory,{recursive:true,force:true});
  }
});
