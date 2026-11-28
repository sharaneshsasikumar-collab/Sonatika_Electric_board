#!/usr/bin/env node
/* =====================================================================
   generate-design-tokens.mjs
   ---------------------------------------------------------------------
   Generates two things that would be painful to write by hand:

   1. SPRING EASINGS (Material 3 Expressive motion)
      A spring is described by its stiffness k and damping ratio ζ.
      For a unit mass, its position over time is
          ζ < 1  :  x(t) = 1 − e^(−ζω₀t) · (cos ω_d t + (ζω₀/ω_d) · sin ω_d t)
          ζ = 1  :  x(t) = 1 − e^(−ω₀t) · (1 + ω₀t)
      where ω₀ = √k and ω_d = ω₀ · √(1 − ζ²).
      We sample x(t) until the spring settles and write the samples into a
      CSS `linear()` easing, so plain CSS transitions can bounce like springs.

   2. MORPHABLE SHAPES (Material 3 Expressive shape library)
      Every shape is written as a CSS polygon() with the SAME number of
      points, all measured from the centre at the same angles. Because the
      point counts match, the browser can smoothly morph one shape into
      another (cookie → circle, burst → clover …) with a normal transition.

   Run:  node scripts/generate-design-tokens.mjs
   It rewrites the blocks between the "@generated" markers in
   public/css/tokens.css and public/css/shapes.css.
   ===================================================================== */
import { readFileSync, writeFileSync } from 'node:fs';

const round = (n, d = 3) => Number(n.toFixed(d));

/* ---------- 1. Springs ------------------------------------------------ */
export function spring(stiffness, damping) {
  const w0 = Math.sqrt(stiffness);
  const wd = w0 * Math.sqrt(Math.max(0, 1 - damping ** 2));
  const position = t => damping < 1
    ? 1 - Math.exp(-damping * w0 * t) * (Math.cos(wd * t) + (damping * w0 / wd) * Math.sin(wd * t))
    : 1 - Math.exp(-w0 * t) * (1 + w0 * t);
  // Settled = within 0.1 % of the target for good.
  let duration = 0;
  for (let t = 0; t < 3; t += 0.001) if (Math.abs(1 - position(t)) > 0.001) duration = t;
  duration = Math.ceil(duration * 100) / 100;
  const samples = 40;
  const points = [];
  for (let i = 0; i <= samples; i++) points.push(round(i === samples ? 1 : position(duration * i / samples)));
  return { duration: Math.round(duration * 1000), easing: `linear(${points.join(', ')})` };
}

const SPRINGS = {
  'fast-spatial': [800, 0.6],      // press, nav pill: quick with a small bounce
  'default-spatial': [380, 0.8],   // page content, cards
  'slow-spatial': [200, 0.8],      // large surfaces, FAB menu
  'fast-effects': [3800, 1],       // colour / opacity, no bounce
  'default-effects': [1600, 1],
};

const springCss = Object.entries(SPRINGS).map(([name, [k, z]]) => {
  const s = spring(k, z);
  return `  /* ${name}: stiffness ${k}, damping ratio ${z} */\n  --md-spring-${name}: ${s.easing};\n  --md-spring-${name}-duration: ${s.duration}ms;`;
}).join('\n');

/* ---------- 2. Shapes ------------------------------------------------- */
const POINTS = 64;
const angles = Array.from({ length: POINTS }, (_, i) => -Math.PI / 2 + (2 * Math.PI * i) / POINTS);
const polar = fn => angles.map(a => [a, fn(a)]);
// Distance from the centre to a convex outline along angle a (ray casting).
const ray = hit => angles.map(a => [a, hit(Math.cos(a), Math.sin(a))]);
const roundedPolygon = (n, softness, rotate = 0) => polar(a => {
  const seg = (2 * Math.PI) / n;
  const local = ((a - rotate) % seg + seg) % seg - seg / 2;
  const sharp = Math.cos(Math.PI / n) / Math.cos(local);
  return sharp * (1 - softness) + softness * Math.cos(Math.PI / n);
});

const SHAPES = {
  circle: polar(() => 1),
  cookie: polar(a => 0.9 + 0.1 * Math.cos(9 * (a + Math.PI / 2))),            // 9 soft scallops
  scallop: polar(a => 0.93 + 0.07 * Math.cos(12 * (a + Math.PI / 2))),        // 12 gentle scallops
  clover: polar(a => 0.72 + 0.28 * Math.abs(Math.cos(2 * (a + Math.PI / 4))) ** 0.7), // 4 leaves
  burst: polar(a => 0.8 + 0.2 * Math.cos(10 * (a + Math.PI / 2))),            // soft 10-point burst
  pentagon: roundedPolygon(5, 0.35, -Math.PI / 2),
  square: roundedPolygon(4, 0.3, Math.PI / 4),
  // Arch: semicircle on top, straight sides, flat bottom (door / window shape)
  arch: ray((dx, dy) => (dy < 0 ? 1 : Math.min(1 / Math.max(Math.abs(dx), 1e-6), 1 / Math.max(dy, 1e-6)))),
};

function polygon(points) {
  // Normalise so the widest point touches the edge of the box.
  const max = Math.max(...points.map(([a, r]) => Math.max(Math.abs(r * Math.cos(a)), Math.abs(r * Math.sin(a)))));
  return `polygon(${points.map(([a, r]) => `${round(50 + (50 * r * Math.cos(a)) / max, 2)}% ${round(50 + (50 * r * Math.sin(a)) / max, 2)}%`).join(',')})`;
}
const shapeCss = Object.entries(SHAPES).map(([name, pts]) => `  --shape-${name}: ${polygon(pts)};`).join('\n');

/* ---------- Write into the CSS files --------------------------------- */
function inject(file, marker, content) {
  const url = new URL(`../public/css/${file}`, import.meta.url);
  const css = readFileSync(url, 'utf8');
  const start = `/* @generated ${marker} start */`, end = `/* @generated ${marker} end */`;
  const from = css.indexOf(start), to = css.indexOf(end);
  if (from < 0 || to < 0) throw new Error(`Markers for ${marker} not found in ${file}`);
  writeFileSync(url, css.slice(0, from + start.length) + '\n' + content + '\n  ' + css.slice(to));
  console.log(`updated ${file} (${marker})`);
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  inject('tokens.css', 'springs', springCss);
  inject('shapes.css', 'shapes', shapeCss);
}
