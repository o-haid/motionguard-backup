import './motion-views.css';

export function MotionProcessing({progress,label='Триває обробка'}) {
  const known=Number.isFinite(progress);
  const percent=known?Math.round(100*Math.max(0,Math.min(1,progress))):null;
  return <div className="motion-processing" aria-busy="true">
    <svg viewBox="4 0 32 36" className="motion-processing-logo" aria-hidden="true">
      {[[18.4,4.4,4.1,2.2,-24],[15.8,10.8,4.9,2.2,-17],[15.5,17.2,5.8,2.2,3],
        [19.2,23.6,6.9,2.3,17],[22.4,30,8,2.3,24]].map(([cx,cy,rx,ry,turn],index)=>
        <ellipse key={cx} cx={cx} cy={cy} rx={rx} ry={ry} transform={`rotate(${turn} ${cx} ${cy})`}
          style={{fillOpacity:percent===null?0:Math.max(0,Math.min(1,(percent-index*20)/20))}}/>)}
    </svg>
    <p role="status">{label}<span className="motion-processing-dots" aria-hidden="true">...</span></p>
    <progress className="motion-processing-meter" aria-label={label} max={100} value={percent??undefined}/>
    {known&&<output aria-hidden="true">{percent}%</output>}
  </div>;
}
