'use strict';
// Farbwelt eines Turniers aus dem Logo: main (Kopfzeile, Knöpfe, Überschriften) und soft (helle Flächen).
const Theme = (() => {
  const hex = rgb => '#' + rgb.map(v => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('');
  const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  function hsl([r, g, b]) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min, l = (max + min) / 2;
    if (!d) return [0, 0, l];
    const h = max === r ? (g - b) / d % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return [(h * 60 + 360) % 360, d / (1 - Math.abs(2 * l - 1)), l];
  }
  function fromHsl(h, s, l) {
    const f = n => { const k = (n + h / 30) % 12; return 255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1))); };
    return [f(0), f(8), f(4)];
  }
  const lum = c => { const [r, g, b] = c.map(v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }); return .2126 * r + .7152 * g + .0722 * b; };
  const contrastWhite = c => 1.05 / (lum(c) + .05);

  // dunkelt die Hauptfarbe so weit ab, dass weiße Schrift darauf und sie selbst auf hellen Flächen gut lesbar ist
  function readable(h) {
    let [a, s, l] = hsl(rgb(h)), c = rgb(h);
    while (contrastWhite(c) < 6.5 && l > .05) { l -= .01; c = fromHsl(a, s, l); }
    return hex(c);
  }
  const tint = (h, l) => { const [a, s] = hsl(rgb(h)); return hex(fromHsl(a, Math.min(s, .6), l)); };

  // data: Pixel des Logos (RGBA). null, wenn das Logo nur hell ist: dann gelten die Standardfarben
  function fromPixels(data) {
    const bins = Array.from({ length: 24 }, () => ({ w: 0, r: 0, g: 0, b: 0 }));
    let dark = 0, solid = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 128) continue;
      solid++;
      const px = [data[i], data[i + 1], data[i + 2]], [h, s, l] = hsl(px);
      if (l < .35 && s < .2) dark++;
      if (s < .2 || l < .06 || l > .93) continue; // Schwarz, Grau und Weiß sind keine Farbwelt
      const b = bins[Math.floor(h / 15) % 24], w = s * (1 - Math.abs(l - .45));
      b.w += w; b.r += px[0] * w; b.g += px[1] * w; b.b += px[2] * w;
    }
    const top = bins.map((b, i) => ({ ...b, i })).sort((a, b) => b.w - a.w), first = top[0];
    const color = b => hex([b.r / b.w, b.g / b.w, b.b / b.w]);
    if (first.w < solid * .01) return dark > solid * .1 ? { main: '#2b2f33', soft: '#e6e8ea' } : null;
    const apart = b => { const d = Math.abs(b.i - first.i); return Math.min(d, 24 - d) >= 3; };
    const second = top.find(b => apart(b) && b.w > first.w * .12);
    return { main: readable(color(first)), soft: tint(color(second || first), .89) };
  }

  // kräftige Akzentfarbe aus der zweiten Logofarbe; ist die grau, aus der Hauptfarbe
  function accent(t) {
    const [a, s] = hsl(rgb(t.soft)), [b, z] = hsl(rgb(t.main));
    return s > .12 ? hex(fromHsl(a, Math.max(s, .6), .5)) : hex(fromHsl(b, z, .55));
  }

  let now = '';
  function apply(t) {
    const key = t ? t.main + t.soft : '';
    if (key === now) return;
    now = key;
    const st = document.documentElement.style, set = (k, v) => (v ? st.setProperty(k, v) : st.removeProperty(k));
    set('--navy', t && readable(t.main));
    set('--sand', t && tint(t.soft, .89));
    set('--sand-l', t && tint(t.soft, .96));
    const a = t && accent(t);
    set('--accent', a);
    set('--accent-l', a && tint(a, .93));
    set('--accent-d', t && readable(t.main));
    document.querySelector('meta[name=theme-color]').content = t ? readable(t.main) : '#00375d';
  }
  return { fromPixels, apply, readable, tint };
})();
