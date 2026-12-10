export function cameraFrameLight(pixels,width,height,previous) {
  let sum=0,bright=0,count=0;
  for (let y=Math.floor(height/5);y<Math.ceil(height*4/5);y++) {
    for (let x=Math.floor(width/5);x<Math.ceil(width*4/5);x++) {
      const i=(y*width+x)*4;
      const light=.2126*pixels[i]+.7152*pixels[i+1]+.0722*pixels[i+2];
      sum+=light;
      bright+=Number(light>=195);
      count++;
    }
  }
  if (!count) return previous??null;
  const threshold=previous==='light'?94:116;
  return sum/count>=threshold||bright/count>=.30?'light':'dark';
}
