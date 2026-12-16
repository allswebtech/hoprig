// A landing-page picture of the demo (site/story, made by scripts/story-shots.mjs), as one <picture>: the browser
// fetches only the file it shows, also with scripts off, and only when it comes near (lazy). Each file's width and
// height are read from the file at build time, so nothing moves when it arrives. A dark form is offered only where
// the dark files exist (the new pictures are light only, and the site shows them in both themes); a theme chosen on
// the switch sets the dark source's media (design/theme-script.ts, design/ThemeSwitch.tsx).
//
// `form`: 'desktop' (1280 px wide, with its 640, 1088 and 2176 forms for the width shown) or 'phone' (a phone screen,
// or a desktop screen taken at phone width).
import fs from 'node:fs';
import path from 'node:path';
import { imageSize } from '../../lib/images.mjs';
import { ROOT } from './content';
import { SHOTS } from './story-data.mjs';

export type Shot = (typeof SHOTS)[number] & { phone?: boolean; stand?: string; label: string };
export const shot = (name: string): Shot => {
  const s = SHOTS.find((x) => x.name === name);
  if (!s) throw new Error(`no story picture "${name}" in story-data.mjs`);
  return s as Shot;
};

const STORY = path.join(ROOT, 'site/story');
const has = (f: string) => fs.existsSync(path.join(STORY, f));

/** The files of a shot in one form and theme: [file, width][], the widest last. A new shot not taken yet shows its stand-in. */
export function filesOf(name: string, form: 'desktop' | 'phone', theme: 'light' | 'dark'): [string, number][] {
  const s = shot(name);
  const of = (n: string) => (form === 'phone' ? [s.phone ? `${n}-${theme}.webp` : `${n}-${theme}-phone.webp`] : [`${n}-${theme}-640.webp`, `${n}-${theme}-1088.webp`, `${n}-${theme}.webp`, `${n}-${theme}-2176.webp`]);
  let files = of(s.name).filter(has);
  if (!files.length && s.stand) files = of(s.stand).filter(has);
  return files.map((f) => [f, imageSize(path.join(STORY, f))!.width] as [string, number]);
}

export function Pic({ name, form, sizes, alt }: { name: string; form: 'desktop' | 'phone'; sizes: string; alt?: string }) {
  const s = shot(name);
  const light = filesOf(name, form, 'light');
  if (!light.length) throw new Error(`site/story has no ${form} picture of ${name} (scripts/story-shots.mjs makes it)`);
  const dark = filesOf(name, form, 'dark');
  const set = (files: [string, number][]) => files.map(([f, w]) => `/story/${f} ${w}w`).join(', ');
  const main = form === 'desktop' ? light.find(([f]) => /-light\.webp$/.test(f)) || light[light.length - 1] : light[0];
  const { width, height } = imageSize(path.join(STORY, main[0]))!;
  return (
    <picture>
      {dark.length ? <source data-dark media="(prefers-color-scheme: dark)" srcSet={set(dark)} sizes={sizes} width={width} height={height} /> : null}
      <img className="pic" src={`/story/${main[0]}`} srcSet={set(light)} sizes={sizes} width={width} height={height} alt={alt ?? s.alt} loading="lazy" decoding="async" />
    </picture>
  );
}
