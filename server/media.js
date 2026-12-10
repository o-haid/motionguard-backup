import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rm, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { randomUUID } from 'node:crypto';
import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { fail } from './service.js';

const bucket = process.env.OCI_BUCKET;
const cloud = bucket ? new S3Client({
  endpoint:process.env.OCI_S3_ENDPOINT, region:process.env.OCI_REGION, forcePathStyle:true,
  credentials:{accessKeyId:process.env.OCI_ACCESS_KEY_ID,secretAccessKey:process.env.OCI_SECRET_ACCESS_KEY},
  requestChecksumCalculation:'WHEN_REQUIRED', responseChecksumValidation:'WHEN_REQUIRED',
}) : null;
if ((bucket || process.env.MG_REQUIRE_CLOUD === 'true') && ![
  bucket,process.env.OCI_S3_ENDPOINT,process.env.OCI_REGION,process.env.OCI_ACCESS_KEY_ID,process.env.OCI_SECRET_ACCESS_KEY,
].every(Boolean)) throw new Error('Oracle Object Storage configuration is incomplete');

const types = {'video/mp4':'mp4','video/webm':'webm'};
const maxBytes = 150 * 1024 * 1024;
const root = resolve(process.env.MG_DATA_DIR || 'data', 'media');
const filename = (key) => resolve(root,key.replace('/', '-'));

export async function uploadVideo(req, prefix) {
  const type = req.get('Content-Type');
  const declared = Number(req.get('Content-Length'));
  if (!types[type]) fail(415,'Завантажте MP4 або WebM.');
  if (Number.isFinite(declared) && declared > maxBytes) fail(413,'Обмеження для одного відео — 150 МБ.');
  await mkdir(root,{recursive:true});
  const key = `${prefix}/${randomUUID()}.${types[type]}`;
  const path = filename(key);
  let bytes = 0;
  let signature = Buffer.alloc(0);
  try {
    await pipeline(req,new Transform({transform(chunk,_encoding,next) {
      bytes += chunk.length;
      if (signature.length < 12) signature = Buffer.concat([signature,chunk.subarray(0,12-signature.length)]);
      if (bytes > maxBytes) return next(Object.assign(new Error('Обмеження для одного відео — 150 МБ.'),{status:413}));
      next(null,chunk);
    }}),createWriteStream(path,{flags:'wx'}));
    const valid = signature.length >= 12 && (type === 'video/mp4' ? signature.toString('ascii',4,8) === 'ftyp' : signature.readUInt32BE(0) === 0x1a45dfa3);
    if (!valid) fail(415,'Формат відео не відповідає файлу.');
    if (cloud) await cloud.send(new PutObjectCommand({Bucket:bucket,Key:key,Body:createReadStream(path),ContentType:type,ContentLength:bytes}),{abortSignal:AbortSignal.timeout(180000)});
    return {key,type,bytes};
  } catch (err) { await rm(path,{force:true}); throw err; }
  finally { if (cloud) await rm(path,{force:true}); }
}
export async function discardMedia(key) {
  if (cloud) await cloud.send(new DeleteObjectCommand({Bucket:bucket,Key:key}));
  else await rm(filename(key),{force:true});
}
export async function archiveJson(key, value) {
  const body = Buffer.from(JSON.stringify(value));
  if (cloud) await cloud.send(new PutObjectCommand({Bucket:bucket,Key:key,Body:body,ContentType:'application/json',ContentLength:body.length}),{abortSignal:AbortSignal.timeout(30000)});
}
export async function sendVideo(req,res,item) {
  res.set('Content-Type',item.type);
  if (!cloud) {
    await stat(filename(item.key));
    return res.sendFile(filename(item.key), {acceptRanges:true,cacheControl:false});
  }
  const range = req.get('Range');
  if (range && !/^bytes=(?:\d+-\d*|-\d+)$/.test(range)) fail(416,'Некоректний діапазон.');
  let result;
  try { result = await cloud.send(new GetObjectCommand({Bucket:bucket,Key:item.key,Range:range}),{abortSignal:AbortSignal.timeout(180000)}); }
  catch(error) { if (error.$metadata?.httpStatusCode === 416) fail(416,'Некоректний діапазон.'); throw error; }
  res.set('Accept-Ranges','bytes');
  if (result.ContentLength !== undefined) res.set('Content-Length',String(result.ContentLength));
  if (result.ContentRange) { res.set('Content-Range',result.ContentRange); res.status(206); }
  await pipeline(result.Body,res);
}
