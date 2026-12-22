import { useSkin } from "../stores/skinStore";

export function ProgressOrnament({progress}:{progress:number}) {
  const family=useSkin(s=>s.active.themeFamily);
  if (family==="classic" || family==="reference") return null;
  const x=Math.min(1, Math.max(0, progress));
  return <span aria-hidden="true" className="skin-cursor" style={{left:x*100+"%"}}>
    <span style={{left:`clamp(calc(-${x*100}cqi), -13px, calc(${100-x*100}cqi - 26px))`}}>
    {family==="lamb" ? <i className="lamb-walk" /> : <svg viewBox="0 0 40 32" width="100%" height="100%" strokeLinejoin="round">
    {family==="pawCafe" ? <g fill="#ed9438" stroke="#9b4d20" strokeWidth="1.25">
      <path fill="none" stroke="#e08230" strokeWidth="4.5" strokeLinecap="round" d="M12 20 Q3 20 3 9 Q4 4 7 8"/>
      <path className="step-a" d="M13 22l-2 8h5l2-8M26 22l2 8h5l-3-9"/>
      <path className="step-b" d="M10 22l6 8h5l-6-9M24 21l-3 9h5l2-9"/>
      <rect x="9" y="13" width="22" height="12" rx="6"/>
      <path d="M23 13L22 3l6 4 4-1 5-4v11q0 8-8 7-6-1-6-7Z"/>
      <path d="M15 14l1 4m3-4 1 3" fill="none" strokeWidth="2"/>
      <circle cx="33" cy="11" r="1.4" fill="#442113"/><path d="M30 16q4-4 7-2-3 6-7 2" fill="#fff3da" stroke="none"/>
    </g> : family==="snow" ? <g transform="translate(20 16)">
      {[0,72,144,216,288].map(a=><ellipse key={a} transform={`rotate(${a})`} cy="-7" rx="6" ry="8" fill="#ce2445" stroke="#851e2e"/>)}
      <circle r="4" fill="#ffe48c"/>
    </g> : <g fill="#c8222f" stroke="#ffdc79" strokeWidth="2">
      <path d="M8 12h24v18H8zM6 9h28v6H6zM20 9C0 9 14-8 20 9c20 0 6-17 0 0ZM20 10v20"/>
    </g>}
    </svg>}</span>
  </span>;
}
