const crcTable=Uint32Array.from({length:256},(_,byte)=>{
  for(let bit=0;bit<8;bit++) byte=(byte>>>1)^((byte&1)?0xedb88320:0);
  return byte;
});

async function checksum(blob) {
  let crc=0xffffffff;
  const reader=blob.stream().getReader();
  try {
    for (;;) {
      const {value,done}=await reader.read();
      if (done) return (crc^0xffffffff)>>>0;
      for (const byte of value) crc=(crc>>>8)^crcTable[(crc^byte)&255];
    }
  } finally {reader.releaseLock();}
}

// Store videos in the archive as-is. MP4 and WebM are already compressed.
export async function videoArchive(files) {
  const data=[],directory=[];
  let offset=0,directorySize=0;
  for (const {name,blob} of files) {
    const filename=new TextEncoder().encode(name);
    const crc=await checksum(blob);
    const local=new DataView(new ArrayBuffer(30));
    local.setUint32(0,0x04034b50,true);
    local.setUint16(4,20,true);
    local.setUint16(12,33,true);
    local.setUint32(14,crc,true);
    local.setUint32(18,blob.size,true);
    local.setUint32(22,blob.size,true);
    local.setUint16(26,filename.length,true);
    data.push(local.buffer,filename,blob);
    const central=new DataView(new ArrayBuffer(46));
    central.setUint32(0,0x02014b50,true);
    central.setUint16(4,20,true);
    new Uint8Array(central.buffer,6,26).set(new Uint8Array(local.buffer,4,26));
    central.setUint32(42,offset,true);
    directory.push(central.buffer,filename);
    directorySize+=46+filename.length;
    offset+=30+filename.length+blob.size;
  }
  const end=new DataView(new ArrayBuffer(22));
  end.setUint32(0,0x06054b50,true);
  end.setUint16(8,files.length,true);
  end.setUint16(10,files.length,true);
  end.setUint32(12,directorySize,true);
  end.setUint32(16,offset,true);
  return new Blob([...data,...directory,end.buffer],{type:'application/zip'});
}
