// "See it work", right under the first screen: one example in six frames (story-data.mjs SEE), in one desktop window
// and one phone. Plain HTML: with scripts off it shows the first frame and the six captions as a list. With a script
// (SeePlayer) the captions choose a frame and Play goes through them; it plays by itself only once it is in view,
// and never when reduced motion is asked for. No video file: each frame is a picture, fetched when it is shown.
import { Pic } from './Pic';
import { SeePlayer } from './SeePlayer';
import { SEE } from './story-data.mjs';

export function SeeItWork() {
  // Each device shows its own latest frame: before the first phone frame, the phone shows that one.
  const firstPhone = SEE.findIndex((f) => f.device === 'phone');
  const shownAt = (device: string, i: number) => {
    for (let j = i; j >= 0; j--) if (SEE[j].device === device) return j;
    return device === 'phone' ? firstPhone : 0;
  };
  return (
    <section className="see" aria-labelledby="see-title" data-see data-frame="0" data-on={SEE[0].device}>
      <div className="wrap">
        <div className="section-head">
          <p className="t-kicker">See it work</p>
          <h2 id="see-title" className="t-h2">From one line to a session that goes on</h2>
        </div>
        <div className="see-stage">
          <div className="see-desktop window" aria-hidden="true">
            <div className="chrome"><i /><i /><i /><b>Hoprig</b></div>
            {SEE.map((f, i) => (f.device === 'desktop' ? <div key={i} className="see-pic" data-at={i} hidden={shownAt('desktop', 0) !== i}><Pic name={f.shot} form="desktop" sizes="(max-width: 699px) 92vw, (max-width: 1179px) 74vw, 860px" alt="" /></div> : null))}
          </div>
          <div className="see-phone" aria-hidden="true">
            {SEE.map((f, i) => (f.device === 'phone' ? <div key={i} className="see-pic" data-at={i} hidden={shownAt('phone', 0) !== i}><Pic name={f.shot} form="phone" sizes="(max-width: 699px) 64vw, 240px" alt="" /></div> : null))}
          </div>
        </div>
        <ol className="see-steps">
          {SEE.map((f, i) => (
            <li key={i} data-at={i} aria-current={i === 0 ? 'step' : undefined}>
              <button type="button" className="see-pick" data-pick={i}><span className="see-n">{i + 1}</span><span>{f.caption}</span></button>
            </li>
          ))}
        </ol>
        <p className="see-said" aria-live="polite">{SEE[0].caption}</p>
        <button type="button" className="btn btn-small see-play" data-play aria-pressed="false">Play</button>
      </div>
      <SeePlayer frames={SEE.map((f) => ({ device: f.device, caption: f.caption }))} />
    </section>
  );
}
