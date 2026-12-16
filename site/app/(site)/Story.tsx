// The story, as plain HTML: four steps, each with its heading, its sentence and one pair of pictures of the demo (a
// large desktop screen and a phone screen) under one label. No script, no motion: the same with scripts off.
import { Pic } from './Pic';
import { STEPS } from './story-data.mjs';

export function Story() {
  return (
    <section className="story" aria-labelledby="story-title" data-story>
      <div className="wrap">
        <div className="section-head">
          <p className="t-kicker">How it goes</p>
          <h2 id="story-title" className="t-h2">From one computer to all of them</h2>
        </div>
        <ol className="story-steps">
          {STEPS.map((step, n) => (
            <li key={step.id} className="step" id={`story-${step.id}`} data-step={step.id}>
              <div className="step-words">
                <p className="step-tag">{n + 1} · {step.tag}</p>
                <h3 className="t-h3">{step.title}</h3>
                <p className="t-body">{step.text}</p>
              </div>
              <figure className="pair">
                <div className="pair-desktop"><Pic name={step.desktop} form="desktop" sizes="(max-width: 699px) 92vw, (max-width: 1179px) 70vw, 820px" /></div>
                <div className="pair-phone"><Pic name={step.phone} form="phone" sizes="(max-width: 699px) 70vw, 250px" /></div>
                <figcaption className="pair-label">{step.label}</figcaption>
              </figure>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
