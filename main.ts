// World's Worst Alarm Clock: Wake the Cat
// A hopeless twin-bell alarm clock tries absolutely everything -- ringing,
// shouting through a megaphone, shaking the belly -- and the huge orange
// cat stays blissfully asleep, one hind paw casually pushing it away.
// Pure Node, no dependencies, no network. Draws a 1024x1024 PNG with a
// tiny built-in rasterizer (supersampled 2x for smooth edges) and a
// hand-rolled PNG encoder. No text anywhere in the picture.

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

// ---------------------------------------------------------------- canvas
const SIZE = 1024;          // final image is SIZE x SIZE
const SS = 2;               // supersampling factor for anti-aliasing
const W = SIZE * SS;
const buf = new Uint8Array(W * W * 4);

function hex(c) {
  return [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)];
}

// Blend one supersampled pixel.
function px(x, y, rgb, a) {
  if (x < 0 || y < 0 || x >= W || y >= W) return;
  const i = (y * W + x) * 4;
  const ia = 1 - a;
  buf[i] = rgb[0] * a + buf[i] * ia;
  buf[i + 1] = rgb[1] * a + buf[i + 1] * ia;
  buf[i + 2] = rgb[2] * a + buf[i + 2] * ia;
  buf[i + 3] = 255;
}

// Fill every pixel inside a bbox whose centre passes `inside(x, y)`
// (coordinates in final-image space).
function fill(bx0, by0, bx1, by1, inside, color, alpha) {
  const rgb = hex(color);
  const a = alpha === undefined ? 1 : alpha;
  const x0 = Math.max(0, Math.floor(bx0 * SS));
  const x1 = Math.min(W - 1, Math.ceil(bx1 * SS));
  const y0 = Math.max(0, Math.floor(by0 * SS));
  const y1 = Math.min(W - 1, Math.ceil(by1 * SS));
  for (let y = y0; y <= y1; y++) {
    const fy = (y + 0.5) / SS;
    for (let x = x0; x <= x1; x++) {
      if (inside((x + 0.5) / SS, fy)) px(x, y, rgb, a);
    }
  }
}

function rect(x, y, w, h, color, alpha) {
  fill(x, y, x + w, y + h, (pxx, pyy) => pxx >= x && pxx < x + w && pyy >= y && pyy < y + h, color, alpha);
}

function ellipse(cx, cy, rx, ry, color, rot, alpha) {
  const r = rot || 0;
  const cos = Math.cos(r), sin = Math.sin(r);
  const ext = Math.max(rx, ry) + 2;
  fill(cx - ext, cy - ext, cx + ext, cy + ext, (x, y) => {
    const dx = x - cx, dy = y - cy;
    const u = (dx * cos + dy * sin) / rx;
    const v = (-dx * sin + dy * cos) / ry;
    return u * u + v * v <= 1;
  }, color, alpha);
}

function circle(cx, cy, r, color, alpha) {
  ellipse(cx, cy, r, r, color, 0, alpha);
}

// Ellipse with a thick dark outline (draw big dark, then smaller colour).
function oEllipse(cx, cy, rx, ry, color, rot, ow) {
  const wdt = ow || 7;
  ellipse(cx, cy, rx + wdt, ry + wdt, INK, rot);
  ellipse(cx, cy, rx, ry, color, rot);
}

function oCircle(cx, cy, r, color, ow) {
  oEllipse(cx, cy, r, r, color, 0, ow);
}

function polygon(points, color, alpha) {
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  for (const p of points) {
    x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]);
    y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]);
  }
  fill(x0, y0, x1, y1, (x, y) => {
    let inside = false;
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
      const xi = points[i][0], yi = points[i][1];
      const xj = points[j][0], yj = points[j][1];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }, color, alpha);
}

// Thick line with round caps.
function capsule(x1, y1, x2, y2, w, color, alpha) {
  const r = w / 2;
  const dx = x2 - x1, dy = y2 - y1;
  const len2 = dx * dx + dy * dy || 1;
  fill(Math.min(x1, x2) - r - 1, Math.min(y1, y2) - r - 1,
       Math.max(x1, x2) + r + 1, Math.max(y1, y2) + r + 1, (x, y) => {
    let t = ((x - x1) * dx + (y - y1) * dy) / len2;
    t = Math.max(0, Math.min(1, t));
    const ex = x1 + t * dx - x, ey = y1 + t * dy - y;
    return ex * ex + ey * ey <= r * r;
  }, color, alpha);
}

// Outlined thick line (dark under-stroke, colour on top).
function oCapsule(x1, y1, x2, y2, w, color, ow) {
  capsule(x1, y1, x2, y2, w + 2 * (ow || 6), INK);
  capsule(x1, y1, x2, y2, w, color);
}

function polyline(points, w, color, alpha) {
  for (let i = 0; i + 1 < points.length; i++) {
    capsule(points[i][0], points[i][1], points[i + 1][0], points[i + 1][1], w, color, alpha);
  }
}

function oPolyline(points, w, color, ow) {
  polyline(points, w + 2 * (ow || 6), INK);
  polyline(points, w, color);
}

// Stroked arc: centre, radii, start/end angle (radians), rotation.
function arc(cx, cy, rx, ry, a0, a1, w, color, rot, alpha) {
  const pts = [];
  const steps = Math.max(8, Math.floor(Math.abs(a1 - a0) * 28));
  const r = rot || 0, cos = Math.cos(r), sin = Math.sin(r);
  for (let i = 0; i <= steps; i++) {
    const t = a0 + ((a1 - a0) * i) / steps;
    const u = Math.cos(t) * rx, v = Math.sin(t) * ry;
    pts.push([cx + u * cos - v * sin, cy + u * sin + v * cos]);
  }
  polyline(pts, w, color, alpha);
}

// Quadratic bezier as a point list (for tails, limbs, curtains).
function bez(p0, p1, p2, steps) {
  const pts = [];
  const n = steps || 24;
  for (let i = 0; i <= n; i++) {
    const t = i / n, s = 1 - t;
    pts.push([
      s * s * p0[0] + 2 * s * t * p1[0] + t * t * p2[0],
      s * s * p0[1] + 2 * s * t * p1[1] + t * t * p2[1],
    ]);
  }
  return pts;
}

// Rounded rectangle, optionally outlined.
function rrect(x, y, w, h, r, color, alpha) {
  fill(x, y, x + w, y + h, (pxx, pyy) => {
    const qx = Math.max(x + r - pxx, 0, pxx - (x + w - r));
    const qy = Math.max(y + r - pyy, 0, pyy - (y + h - r));
    return qx * qx + qy * qy <= r * r;
  }, color, alpha);
}

function oRrect(x, y, w, h, r, color, ow) {
  const d = ow || 7;
  rrect(x - d, y - d, w + 2 * d, h + 2 * d, r + d, INK);
  rrect(x, y, w, h, r, color);
}

// Spiky star-burst (impact / bounce spark).
function burst(cx, cy, rOut, rIn, spikes, color, rot) {
  const pts = [];
  for (let i = 0; i < spikes * 2; i++) {
    const a = (rot || 0) + (i * Math.PI) / spikes;
    const r = i % 2 === 0 ? rOut : rIn;
    pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
  }
  polygon(pts, color);
}

// Sweat / water droplet pointing up, tilted by `tilt`.
function droplet(cx, cy, s, color, tilt) {
  const pts = [];
  for (let i = 0; i <= 20; i++) {
    const t = (i / 20) * Math.PI * 2;
    // teardrop: narrow at the top, round at the bottom
    const rr = s * (0.55 + 0.45 * Math.sin(t));
    pts.push([Math.cos(t) * rr * 0.72, -Math.cos(t) * 0 + Math.sin(t) * s - (Math.sin(t) < 0 ? -Math.sin(t) * s * 0.9 : 0)]);
  }
  const cos = Math.cos(tilt || 0), sin = Math.sin(tilt || 0);
  polygon(pts.map((p) => [cx + p[0] * cos - p[1] * sin, cy + p[0] * sin + p[1] * cos]), color);
  circle(cx - s * 0.22, cy + s * 0.25, s * 0.16, '#e8fbff');
}

// ---------------------------------------------------------------- palette
const INK = '#2c1a10';       // warm near-black outlines
const WALL_TOP = '#10333f';
const WALL_BOT = '#1d5560';
const FLOOR = '#0d2a33';
const WOOD = '#7a4a2b';
const WOOD_D = '#5d3620';
const SHEET = '#f3e9d2';
const BLANKET = '#2e8b8b';
const BLANKET_D = '#237070';
const CAT = '#f59a3c';
const CAT_D = '#dd7c22';     // stripes / shading
const CAT_L = '#ffb45e';     // highlights
const CREAM = '#fff1d6';
const PINK = '#f49ac1';
const PINK_D = '#e56ba0';
const RED = '#e2483d';
const RED_D = '#b93328';
const GOLD = '#f7c948';
const GOLD_D = '#d9a51f';
const SKY = '#0b2239';
const MOON = '#ffe9a8';

// ---------------------------------------------------------------- room
function drawRoom() {
  // Wall gradient, row by row.
  const top = hex(WALL_TOP), bot = hex(WALL_BOT);
  for (let y = 0; y < 1024; y++) {
    const t = y / 1024;
    const c = '#' + [0, 1, 2].map((i) =>
      Math.round(top[i] + (bot[i] - top[i]) * t).toString(16).padStart(2, '0')).join('');
    rect(0, y, 1024, 1, c);
  }
  rect(0, 905, 1024, 119, FLOOR);
  // A few sleepy wall stars (dots only, no letters anywhere).
  const stars = [[420, 90], [540, 150], [660, 70], [760, 130], [380, 210], [600, 230], [90, 400], [960, 90]];
  for (const s of stars) {
    circle(s[0], s[1], 4, '#cfe8e4', 0.55);
    capsule(s[0] - 9, s[1], s[0] + 9, s[1], 3, '#cfe8e4', 0.35);
    capsule(s[0], s[1] - 9, s[0], s[1] + 9, 3, '#cfe8e4', 0.35);
  }

  // Window, top-left: arched, moon and stars, sleepy curtains.
  oRrect(66, 58, 238, 262, 90, SKY, 8);
  rrect(66, 58, 238, 262, 90, SKY);
  circle(146, 152, 42, MOON);
  circle(170, 140, 38, SKY);                       // crescent bite
  circle(238, 112, 5, '#ffffff');
  circle(262, 196, 4, '#ffffff');
  circle(120, 250, 4, '#ffffff');
  circle(216, 262, 3, '#ffffff');
  capsule(185, 66, 185, 312, 10, WOOD_D);          // mullions
  capsule(74, 196, 296, 196, 10, WOOD_D);
  // Curtains pulled to the sides.
  oPolyline(bez([78, 70], [120, 180], [92, 318]), 34, '#c95d63', 5);
  oPolyline(bez([292, 70], [250, 180], [278, 318]), 34, '#c95d63', 5);
  capsule(52, 56, 318, 56, 12, WOOD_D);            // curtain rod
  circle(48, 56, 13, GOLD);
  circle(322, 56, 13, GOLD);
}

function drawBed() {
  // Headboard behind the pillow (right side).
  oRrect(768, 300, 238, 380, 46, WOOD, 8);
  rrect(792, 330, 190, 320, 34, WOOD_D);
  rrect(812, 352, 150, 276, 26, WOOD);
  // Rug on the floor.
  ellipse(512, 962, 430, 52, '#17505c');
  ellipse(512, 962, 360, 40, '#1d6272');
  ellipse(512, 962, 285, 29, '#17505c');
  // Bed frame + legs.
  oRrect(28, 812, 968, 96, 26, WOOD, 8);
  rrect(28, 812, 968, 34, 16, WOOD_D);
  oRrect(64, 896, 44, 66, 12, WOOD_D, 6);
  oRrect(916, 896, 44, 66, 12, WOOD_D, 6);
  // Mattress and sheet.
  oRrect(36, 690, 952, 140, 40, SHEET, 8);
  // Blanket with polka dots, draped over the front half of the bed.
  oRrect(36, 742, 952, 118, 38, BLANKET, 8);
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 12; col++) {
      const x = 92 + col * 78 + (row % 2) * 38;
      const y = 772 + row * 36;
      if (x < 950) circle(x, y, 9, BLANKET_D, 0.8);
    }
  }
  capsule(48, 748, 976, 748, 10, BLANKET_D);       // folded top edge
  // Big squishy pillow under the cat's head.
  oRrect(716, 452, 282, 150, 62, '#fbf3df', 8);
  arc(756, 520, 26, 40, Math.PI * 0.6, Math.PI * 1.4, 6, '#e4d3ae');
  arc(962, 520, 26, 40, -Math.PI * 0.4, Math.PI * 0.4, 6, '#e4d3ae');
}

// ---------------------------------------------------------------- cat
// The star: an enormous orange tabby, belly-up, dead to the world.
function drawCatLegsBehind() {
  // The hind legs are drawn late (drawCatPawsFront) so they stay visible
  // over the body and the clock -- the shove has to read at a glance.
}

function drawCatBody() {
  // Tail curling out from behind, tip flicking over the blanket.
  const tail = bez([880, 700], [1010, 760], [930, 852]).concat(bez([930, 852], [870, 900], [790, 872]).slice(1));
  oPolyline(tail, 56, CAT, 7);
  capsule(952, 806, 912, 838, 15, CAT_D);
  capsule(896, 862, 862, 834, 15, CAT_D);
  circle(788, 870, 27, CREAM);                     // cream tail tip

  // Main body: a vast orange oval, tilted, belly to the sky.
  oEllipse(648, 572, 292, 208, CAT, -0.10, 8);
  // Soft shading along the lower edge + a warm highlight up top.
  arc(648, 586, 268, 186, Math.PI * 0.15, Math.PI * 0.85, 26, CAT_D, -0.10);
  arc(648, 556, 262, 182, Math.PI * 1.15, Math.PI * 1.62, 20, CAT_L, -0.10);

  // The belly itself: big cream oval, gently domed.
  oEllipse(640, 590, 196, 146, CREAM, -0.10, 6);
  arc(640, 576, 168, 120, Math.PI * 1.12, Math.PI * 1.7, 16, '#ffffff', -0.10);

  // Tabby stripes marching down both flanks.
  const stripes = [
    [452, 470, 492, 512], [438, 548, 482, 576], [452, 628, 496, 642],
    [806, 452, 772, 500], [838, 540, 796, 568], [822, 632, 780, 640],
    [560, 398, 566, 448], [648, 384, 650, 436], [736, 400, 726, 450],
  ];
  for (const s of stripes) capsule(s[0], s[1], s[2], s[3], 17, CAT_D);

  // Front paws curled up on the chest, utterly relaxed.
  oEllipse(706, 474, 54, 42, CAT, 0.5, 7);
  oEllipse(786, 508, 54, 42, CAT, -0.4, 7);
  capsule(688, 458, 706, 480, 7, CAT_D);
  capsule(712, 450, 724, 474, 7, CAT_D);
  capsule(774, 488, 786, 512, 7, CAT_D);
  capsule(800, 486, 806, 512, 7, CAT_D);
}

function drawCatHead() {
  // Ears first (one upright, one flopped over in surrender).
  polygon([[778, 330], [742, 206], [856, 262]], INK);
  polygon([[786, 318], [760, 232], [840, 268]], CAT);
  polygon([[786, 300], [776, 252], [822, 272]], PINK);
  polygon([[918, 268], [1006, 300], [946, 372]], INK);
  polygon([[922, 284], [984, 306], [940, 354]], CAT);
  polygon([[930, 300], [962, 312], [938, 338]], PINK);
  // One sleepy forehead tuft, flopped sideways.
  polyline([[848, 274], [838, 242], [862, 258]], 11, CAT_D);

  oCircle(862, 398, 132, CAT, 8);
  // Cream muzzle patch.
  ellipse(862, 452, 78, 56, CREAM);
  // Forehead stripes.
  capsule(820, 292, 826, 334, 14, CAT_D);
  capsule(862, 284, 862, 328, 14, CAT_D);
  capsule(904, 292, 898, 334, 14, CAT_D);
  // Cheek stripes.
  capsule(744, 404, 786, 414, 12, CAT_D);
  capsule(980, 404, 938, 414, 12, CAT_D);

  // Blissful closed eyes: two happy arcs.
  arc(800, 392, 34, 26, Math.PI * 1.08, Math.PI * 1.92, 11, INK);
  arc(924, 392, 34, 26, Math.PI * 1.08, Math.PI * 1.92, 11, INK);
  // Rosy cheeks.
  ellipse(772, 446, 30, 18, PINK, 0, 0.75);
  ellipse(952, 446, 30, 18, PINK, 0, 0.75);
  // Nose and a tiny contented mouth.
  polygon([[842, 434], [882, 434], [862, 458]], PINK_D);
  arc(842, 458, 20, 15, Math.PI * 0.1, Math.PI * 0.95, 8, INK);
  arc(882, 458, 20, 15, Math.PI * 0.05, Math.PI * 0.9, 8, INK);
  // Whiskers, drooping with sleep.
  capsule(776, 448, 688, 432, 6, '#fff7e6');
  capsule(776, 466, 694, 478, 6, '#fff7e6');
  capsule(948, 448, 1016, 430, 6, '#fff7e6');
  capsule(948, 466, 1012, 482, 6, '#fff7e6');
  // A bead of drool: peak relaxation.
  droplet(884, 496, 15, '#bfe9f7', 0.15);
}

function drawCatPawsFront() {
  // Hind leg kicked up in the air, drawn over the body's top edge.
  oPolyline(bez([548, 486], [462, 428], [452, 332]), 76, CAT, 7);
  capsule(472, 404, 512, 386, 13, CAT_D);
  capsule(462, 358, 502, 342, 13, CAT_D);
  // Hind leg stretched right out, shoving the clock away in its sleep.
  oPolyline(bez([478, 724], [362, 664], [356, 512]), 80, CAT, 7);
  capsule(388, 646, 422, 624, 14, CAT_D);
  // Raised hind paw, pads to the sky.
  oEllipse(452, 306, 56, 46, CAT, -0.35, 7);
  ellipse(452, 316, 24, 18, PINK, -0.35);
  circle(420, 282, 11, PINK);
  circle(450, 272, 12, PINK);
  circle(480, 282, 11, PINK);
  // The pushing paw, planted firmly on the clock's cheek.
  oEllipse(344, 468, 58, 50, CAT, 0.45, 7);
  ellipse(330, 478, 25, 19, PINK, 0.45);
  circle(302, 446, 12, PINK);
  circle(326, 432, 13, PINK);
  circle(352, 438, 12, PINK);
}

// Sleep bubbles drifting up from the nose (no letters, just bubbles).
function drawSleepBubbles() {
  const bubbles = [[946, 268, 17], [972, 202, 25], [936, 122, 36]];
  for (const b of bubbles) {
    circle(b[0], b[1], b[2], '#bfe9f7', 0.38);
    arc(b[0], b[1], b[2] - 3, b[2] - 3, Math.PI * 0.9, Math.PI * 1.75, 5, '#e8fbff', 0, 0.9);
    circle(b[0] - b[2] * 0.35, b[1] - b[2] * 0.35, Math.max(3, b[2] * 0.16), '#ffffff', 0.95);
  }
}

// ---------------------------------------------------------------- clock
// Local clock space: origin at face centre, then tilted as it strains
// against the paw shoving it away.
const CLOCK = { x: 218, y: 522, tilt: -0.21 };
function cp(x, y) {
  const cos = Math.cos(CLOCK.tilt), sin = Math.sin(CLOCK.tilt);
  return [CLOCK.x + x * cos - y * sin, CLOCK.y + x * sin + y * cos];
}
function cCapsule(x1, y1, x2, y2, w, color, alpha) {
  const a = cp(x1, y1), b = cp(x2, y2);
  capsule(a[0], a[1], b[0], b[1], w, color, alpha);
}
function cEllipse(x, y, rx, ry, color, rot, alpha) {
  const c = cp(x, y);
  ellipse(c[0], c[1], rx, ry, color, (rot || 0) + CLOCK.tilt, alpha);
}
function cOEllipse(x, y, rx, ry, color, rot, ow) {
  const c = cp(x, y);
  oEllipse(c[0], c[1], rx, ry, color, (rot || 0) + CLOCK.tilt, ow);
}

function drawClockLegsAndArmsBehind() {
  // Little legs braced on the mattress, straining.
  const hipL = cp(-58, 108), hipR = cp(58, 108);
  oCapsule(hipL[0], hipL[1], 138, 700, 26, RED_D, 6);
  oCapsule(hipR[0], hipR[1], 300, 706, 26, RED_D, 6);
  oEllipse(128, 712, 42, 18, INK, -0.08, 4);
  oEllipse(312, 718, 42, 18, INK, 0.08, 4);
  ellipse(120, 706, 16, 7, '#5a4636', -0.08);
  ellipse(304, 712, 16, 7, '#5a4636', 0.08);
}

function drawClock() {
  // Bell supports and the hammer between them.
  cCapsule(-72, -96, -104, -148, 16, INK);
  cCapsule(72, -96, 104, -148, 16, INK);
  cCapsule(0, -118, 0, -162, 14, INK);
  const hammer = cp(0, -170);
  oCircle(hammer[0], hammer[1], 17, RED, 5);

  // Twin bells, gold, mid-ring.
  cOEllipse(-118, -158, 62, 44, GOLD, -0.55, 7);
  cOEllipse(118, -158, 62, 44, GOLD, 0.55, 7);
  cEllipse(-132, -172, 34, 18, '#ffe08a', -0.55);
  cEllipse(104, -172, 34, 18, '#ffe08a', 0.55);
  cCapsule(-158, -128, -82, -182, 10, GOLD_D);
  cCapsule(158, -128, 82, -182, 10, GOLD_D);

  // Body: red rim, cream face.
  const centre = cp(0, 0);
  oCircle(centre[0], centre[1], 132, RED, 8);
  circle(centre[0], centre[1], 108, CREAM);
  arc(centre[0], centre[1], 118, 118, Math.PI * 1.05, Math.PI * 1.55, 14, '#ff8a7a');

  // Tick marks only -- deliberately no numerals.
  for (let i = 0; i < 12; i++) {
    const a = (i * Math.PI) / 6;
    const big = i % 3 === 0;
    const r1 = big ? 82 : 90;
    cCapsule(Math.cos(a) * r1, Math.sin(a) * r1, Math.cos(a) * 100, Math.sin(a) * 100,
             big ? 11 : 7, INK);
  }

  // Hands: minute hand straight up (wake-up time!), hour hand at seven.
  cCapsule(0, 0, 0, -56, 10, INK);
  cCapsule(0, 0, -34, 30, 13, INK);
  const pin = cp(0, 0);
  circle(pin[0], pin[1], 11, RED);
  circle(pin[0], pin[1], 5, RED_D);

  // Screaming face: eyes squeezed shut in two clear > < shapes.
  const eyeL = [cp(-64, -42), cp(-38, -26), cp(-64, -10)];
  const eyeR = [cp(64, -42), cp(38, -26), cp(64, -10)];
  polyline(eyeL, 12, INK);
  polyline(eyeR, 12, INK);
  // Huge open shouting mouth with tongue and one heroic tooth.
  cOEllipse(0, 56, 40, 34, '#7c2318', 0, 6);
  cEllipse(0, 74, 26, 15, PINK_D);
  const tooth = [cp(-22, 30), cp(2, 28), cp(-2, 48), cp(-20, 48)];
  polygon(tooth, '#ffffff');
  // Strain lines on the cheeks.
  cCapsule(-84, 30, -66, 44, 7, RED_D);
  cCapsule(84, 30, 66, 44, 7, RED_D);
}

function drawClockArmsFront() {
  // Right arm reaching over to shake the cat's belly, hard.
  const shoulder = cp(118, 44);
  oPolyline(bez([shoulder[0], shoulder[1]], [400, 612], [484, 612]), 30, RED, 6);
  oCircle(494, 612, 27, CREAM, 6);                 // hand planted on belly
  capsule(480, 594, 472, 576, 9, CREAM);
  capsule(498, 590, 494, 570, 9, CREAM);
  capsule(514, 596, 518, 576, 9, CREAM);
  // Shake motion lines around the hand.
  arc(494, 612, 52, 44, Math.PI * 1.15, Math.PI * 1.75, 8, GOLD);
  arc(494, 612, 66, 58, Math.PI * 1.2, Math.PI * 1.7, 8, GOLD);

  // Left arm hoisted high, megaphone aimed at the cat's head.
  const shoulderL = cp(-118, 20);
  oPolyline(bez([shoulderL[0], shoulderL[1]], [66, 452], [104, 356]), 30, RED, 6);
  // Megaphone: cone flaring toward the cat, big open mouth.
  const cone = [[96, 372], [252, 262], [300, 392], [128, 404]];
  polygon(cone.map((p) => [p[0], p[1]]), INK);
  const coneIn = [[104, 366], [250, 276], [288, 386], [130, 394]];
  polygon(coneIn, '#3fa7c4');
  polygon([[104, 366], [176, 322], [196, 392], [130, 394]], '#2b7f9c');
  oEllipse(274, 331, 30, 66, '#7fd4ea', 0.32, 7);  // flared opening
  ellipse(274, 331, 17, 48, '#155e75', 0.32);
  oCircle(106, 384, 24, CREAM, 6);                 // gripping hand
  capsule(96, 402, 92, 424, 12, RED_D);            // handle
}

function drawEffects() {
  // Bell-ringing motion arcs.
  const bl = cp(-118, -158), br = cp(118, -158);
  arc(bl[0], bl[1], 94, 76, Math.PI * 1.0, Math.PI * 1.55, 9, GOLD, CLOCK.tilt);
  arc(br[0], br[1], 94, 76, Math.PI * 1.45, Math.PI * 2.0, 9, GOLD, CLOCK.tilt);

  // Megaphone sound waves flying at the cat... and bouncing off its paw.
  arc(332, 322, 44, 60, -Math.PI * 0.42, Math.PI * 0.42, 11, '#ffd166');
  arc(374, 322, 50, 82, -Math.PI * 0.42, Math.PI * 0.42, 11, '#ffb703');
  // Deflected waves ricocheting up off the raised paw.
  arc(516, 226, 42, 28, Math.PI * 1.08, Math.PI * 1.78, 9, '#ffd166');
  arc(548, 188, 50, 34, Math.PI * 1.08, Math.PI * 1.78, 9, '#ffb703');
  burst(492, 298, 32, 13, 8, '#ffe08a', 0.3);       // impact spark on the paw

  // Sweat flying off the frantic clock.
  droplet(66, 470, 18, '#8fd8f2', -0.9);
  droplet(44, 552, 15, '#8fd8f2', -1.1);
  droplet(96, 618, 14, '#8fd8f2', -0.8);
  // Little strain puffs at its feet.
  circle(96, 724, 16, '#cfe8e4', 0.5);
  circle(344, 730, 14, '#cfe8e4', 0.5);
  circle(70, 736, 11, '#cfe8e4', 0.4);
}

// ---------------------------------------------------------------- render
function render() {
  drawRoom();
  drawBed();
  drawCatLegsBehind();
  drawCatBody();
  drawCatHead();
  drawClockLegsAndArmsBehind();
  drawClock();
  drawClockArmsFront();
  drawCatPawsFront();      // pushing paw lands on top of the clock
  drawEffects();
  drawSleepBubbles();
}

// Box-downsample the supersampled buffer to the final size.
function downsample() {
  const out = new Uint8Array(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const oi = (y * SIZE + x) * 4;
      for (let c = 0; c < 4; c++) {
        let sum = 0;
        for (let dy = 0; dy < SS; dy++) {
          for (let dx = 0; dx < SS; dx++) {
            sum += buf[((y * SS + dy) * W + x * SS + dx) * 4 + c];
          }
        }
        out[oi + c] = Math.round(sum / (SS * SS));
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------- PNG out
const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(data) {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

function encodePng(rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(SIZE, 0);
  ihdr.writeUInt32BE(SIZE, 4);
  ihdr[8] = 8;   // bit depth
  ihdr[9] = 6;   // colour type: RGBA
  const raw = Buffer.alloc(SIZE * (SIZE * 4 + 1));
  for (let y = 0; y < SIZE; y++) {
    raw[y * (SIZE * 4 + 1)] = 0;                    // filter: none
    Buffer.from(rgba.buffer, y * SIZE * 4, SIZE * 4)
      .copy(raw, y * (SIZE * 4 + 1) + 1);
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function main() {
  render();
  const png = encodePng(downsample());
  const outDir = process.env.OUTPUT_DIR || '/output';
  fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, 'entry.png');
  fs.writeFileSync(outPath, png);
  console.log('wrote ' + outPath + ' (' + png.length + ' bytes, ' + SIZE + 'x' + SIZE + ')');
}

main();
