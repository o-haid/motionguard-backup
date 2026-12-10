import { execFile } from 'node:child_process';

const azureVoices=new Set(['uk-UA-PolinaNeural','uk-UA-OstapNeural']);
const entities={'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'};

export function azureSpeechEnabled() {
  return Boolean(process.env.AZURE_SPEECH_KEY?.trim()||process.env.AZURE_SPEECH_REGION?.trim());
}

async function azureSpeech(text,signal) {
  const key=process.env.AZURE_SPEECH_KEY?.trim();
  const region=process.env.AZURE_SPEECH_REGION?.trim();
  const voice=process.env.AZURE_SPEECH_VOICE?.trim()||'uk-UA-PolinaNeural';
  if (!key||!region||!/^[a-z][a-z0-9]*$/.test(region)||!azureVoices.has(voice)) {
    throw new Error('Check AZURE_SPEECH_KEY, AZURE_SPEECH_REGION and AZURE_SPEECH_VOICE');
  }
  const phrase=text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,' ').replace(/[&<>"']/g,char=>entities[char]);
  const timeout=AbortSignal.timeout(8000);
  const response=await fetch(`https://${region}.tts.speech.microsoft.com/cognitiveservices/v1`,{
    method:'POST',redirect:'error',signal:signal?AbortSignal.any([signal,timeout]):timeout,
    headers:{'Ocp-Apim-Subscription-Key':key,'User-Agent':'MotionGuard',
      'Content-Type':'application/ssml+xml','X-Microsoft-OutputFormat':'riff-24khz-16bit-mono-pcm'},
    body:`<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="uk-UA"><voice name="${voice}">${phrase}</voice></speak>`,
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`Azure Speech returned HTTP ${response.status}`);
  }
  const wave=Buffer.from(await response.arrayBuffer());
  if (!isWave(wave)) throw new Error('Azure Speech returned invalid WAV audio');
  return wave;
}

function isWave(wave) {
  return wave.length>=46&&wave.toString('ascii',0,4)==='RIFF'&&wave.toString('ascii',8,12)==='WAVE';
}

export function ukrainianSpeech(text,signal) {
  if (azureSpeechEnabled()) return azureSpeech(text,signal);
  return new Promise((resolve,reject)=>{
    const child=execFile(process.env.MG_ESPEAK_BINARY||'espeak-ng',['--stdin','--stdout','-v','uk','-b','1'],
      {encoding:'buffer',timeout:8000,maxBuffer:12*1024*1024,windowsHide:true,signal},(error,wave)=>{
        if (error) {reject(error);return;}
        if (!isWave(wave)) {
          reject(new Error('Invalid synthesized audio'));return;
        }
        // Streaming WAV uses placeholder lengths. Browser audio decoders need the final sizes.
        wave.writeUInt32LE(wave.length-8,4);
        for (let offset=12;offset+8<=wave.length;) {
          if (wave.toString('ascii',offset,offset+4)==='data') {
            wave.writeUInt32LE(wave.length-offset-8,offset+4);
            resolve(wave);return;
          }
          const size=wave.readUInt32LE(offset+4);
          offset+=8+size+(size%2);
        }
        reject(new Error('Missing audio data'));
      });
    child.stdin?.on('error',()=>{});
    child.stdin?.end(text,'utf8');
  });
}
