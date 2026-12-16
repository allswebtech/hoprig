'use client';
// The player of "See it work" (SeeItWork.tsx): it moves the frame (each device shows its own latest picture), and
// plays the six frames in turn. It starts by itself only once the section is in view and the page has loaded, never
// with reduced motion (also when that is asked for later), and stops at a press of Pause or a caption, or when the
// section leaves the view. A hidden frame's picture is fetched only when it is shown.
import { useEffect } from 'react';

const STEP_MS = 3600;

export function SeePlayer({ frames }: { frames: { device: string; caption: string }[] }) {
  useEffect(() => {
    const root = document.querySelector<HTMLElement>('[data-see]');
    if (!root) return;
    const play = root.querySelector<HTMLButtonElement>('[data-play]')!;
    const said = root.querySelector<HTMLElement>('.see-said')!;
    const reduce = matchMedia('(prefers-reduced-motion: reduce)');
    let at = 0;
    let timer = 0;
    let started = false;
    const show = (i: number) => {
      at = (i + frames.length) % frames.length;
      root.dataset.frame = String(at);
      root.dataset.on = frames[at].device;
      for (const device of ['desktop', 'phone']) {
        let latest = -1;
        for (let j = at; j >= 0 && latest === -1; j--) if (frames[j].device === device) latest = j;
        if (latest === -1) latest = frames.findIndex((f) => f.device === device);
        for (const p of root.querySelectorAll<HTMLElement>(`.see-${device} .see-pic`)) p.hidden = Number(p.dataset.at) !== latest;
      }
      for (const li of root.querySelectorAll<HTMLElement>('.see-steps li')) {
        if (Number(li.dataset.at) === at) li.setAttribute('aria-current', 'step');
        else li.removeAttribute('aria-current');
      }
      said.textContent = frames[at].caption;
    };
    const stop = () => { clearInterval(timer); timer = 0; play.textContent = 'Play'; play.setAttribute('aria-pressed', 'false'); };
    const go = () => {
      if (timer) return;
      timer = window.setInterval(() => show(at + 1), STEP_MS);
      play.textContent = 'Pause';
      play.setAttribute('aria-pressed', 'true');
    };
    const onPlay = () => (timer ? stop() : (show(at + 1), go()));
    const onPick = (e: Event) => {
      const b = (e.target as Element).closest<HTMLButtonElement>('[data-pick]');
      if (!b) return;
      stop();
      show(Number(b.dataset.pick));
    };
    play.addEventListener('click', onPlay);
    root.addEventListener('click', onPick);
    const onReduce = () => { if (reduce.matches) stop(); };
    reduce.addEventListener('change', onReduce);
    // By itself only once, when it first comes into view; out of view it stops.
    const io = new IntersectionObserver((entries) => {
      const seen = entries.some((x) => x.isIntersecting);
      if (!seen) { if (timer) stop(); return; }
      if (!started && !reduce.matches) { started = true; go(); }
    }, { threshold: 0.4 });
    const arm = () => io.observe(root);
    if (document.readyState === 'complete') arm();
    else addEventListener('load', arm, { once: true });
    return () => { stop(); io.disconnect(); play.removeEventListener('click', onPlay); root.removeEventListener('click', onPick); reduce.removeEventListener('change', onReduce); removeEventListener('load', arm); };
  }, [frames]);
  return null;
}
