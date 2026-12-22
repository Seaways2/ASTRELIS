import asleep from "../assets/lamb-asleep.webp";
import awake from "../assets/lamb-awake.webp";

/** The sidebar lamb: awake while music plays, asleep otherwise (lamb.css). */
export function LambFigure() {
  return <span className="lamb-figure">
    <img className="lamb-awake" src={awake} alt="" decoding="sync" draggable={false} />
    <img className="lamb-asleep" src={asleep} alt="" decoding="sync" draggable={false} />
    <b className="lamb-awake">♪</b><b className="lamb-asleep">zZ</b>
  </span>;
}
