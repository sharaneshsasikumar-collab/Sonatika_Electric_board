import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const source = readFileSync(new URL('../public/liquid-glass.js', import.meta.url), 'utf8');
const GROUPS = '.nav,.role-tabs,.period-tabs,.payment-methods,.lang-switch';

// A small DOM fixture lets the real spring run on a deterministic clock.
function fixture() {
  let time = 0, nextFrame = 0;
  const queue = new Map();
  const motion = { matches: false, addEventListener() {} };
  function element(tag) {
    const node = {
      tag, className: '', children: [], dataset: {}, attributes: {}, isConnected: true,
      style: { setProperty(key, value) { this[key] = value; }, removeProperty(key) { delete this[key]; } },
      setAttribute(key, value) { this.attributes[key] = value; },
      append(...children) { this.children.push(...children); },
      prepend(child) { this.children.unshift(child); child.parentElement = this; },
      matches(selector) { return selector === GROUPS && this === group; },
    };
    node.classList = {
      add(...names) { node.className = [...new Set([...node.className.split(' ').filter(Boolean), ...names])].join(' '); },
      remove(...names) { node.className = node.className.split(' ').filter(n => !names.includes(n)).join(' '); },
      contains(name) { return node.className.split(' ').includes(name); },
      toggle(name, on) { on ? node.classList.add(name) : node.classList.remove(name); },
    };
    if (tag === 'canvas') {
      node.getContext = () => ({ createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }), putImageData() {} });
      node.toDataURL = () => 'data:image/png;base64,fixture';
    }
    return node;
  }
  function makeGroup(activeIndex) {
    const node = element('div');
    node.className = 'role-tabs';
    node.buttons = ['consumer', 'administrator'].map((role, index) => {
      const button = element('button');
      Object.assign(button, { offsetLeft: 5 + index * 141, offsetTop: 5, offsetWidth: 138, offsetHeight: 36, parentElement: node, textContent: role });
      button.dataset.loginRole = role;
      button.className = index === activeIndex ? 'active' : '';
      return button;
    });
    node.querySelectorAll = selector => (selector.endsWith('button.active') ? node.buttons.filter(b => b.classList.contains('active')) : node.buttons);
    node.querySelector = () => node.children.find(child => child.className.split(' ').includes('liquid-lens'));
    return node;
  }
  let group = makeGroup(0);
  const loose = element('button');
  Object.assign(loose, { offsetWidth: 160, offsetHeight: 48, className: 'btn-filled', parentElement: element('div') });
  const document = {
    body: element('body'), documentElement: element('html'),
    createElement: element, createElementNS: (_, tag) => element(tag),
    querySelectorAll: selector => (selector === GROUPS ? [group] : selector.startsWith('button') ? [...group.buttons, loose] : []),
    addEventListener() {},
  };
  const context = {
    document, window: {}, navigator: {},
    matchMedia: query => (query.includes('reduced-motion') ? motion : { matches: false, addEventListener() {} }),
    getComputedStyle: () => ({ borderTopLeftRadius: '999px' }),
    ResizeObserver: class { observe() {} unobserve() {} },
    MutationObserver: class { observe() {} },
    requestAnimationFrame(callback) { queue.set(++nextFrame, callback); return nextFrame; },
    setTimeout,
  };
  context.globalThis = context;
  vm.runInNewContext(source, context);
  const glass = context.window.SonatikaGlass;
  function advance(milliseconds) {
    for (let n = 0; n < milliseconds / (1000 / 60); n++) {
      time += 1000 / 60;
      const callbacks = [...queue.values()];
      queue.clear();
      for (const callback of callbacks) callback(time);
    }
  }
  function select(index, replace = false) {
    if (replace) { group.isConnected = false; group = makeGroup(index); }
    else group.buttons.forEach((button, i) => { button.className = i === index ? 'active' : ''; });
    glass.sync();
  }
  // Visual box of the pill: the element has the target size, the rest is a transform.
  function position() {
    const lens = group.querySelector();
    const m = lens.style.transform.match(/translate3d\(([-\d.]+)px,([-\d.]+)px,0\) scale\(([-\d.]+),([-\d.]+)\)/);
    return { x: Number(m[1]), y: Number(m[2]), w: parseFloat(lens.style.width) * Number(m[3]), h: parseFloat(lens.style.height) * Number(m[4]) };
  }
  glass.sync();
  advance(100);
  return { glass, select, advance, position, motion, queue, group: () => group, loose };
}

test('the pill glides, stretches while travelling, then settles and stops animating', () => {
  const f = fixture();
  f.select(1);
  assert.equal(Math.round(f.position().x), 5);
  f.advance(60);
  assert.ok(f.position().x > 5 && f.position().x < 146, 'moves continuously');
  assert.ok(f.position().w > 138, 'stretches along the direction of travel');
  f.advance(2000);
  assert.equal(Math.round(f.position().x), 146);
  assert.equal(Math.round(f.position().w), 138);
  assert.equal(f.queue.size, 0, 'idle glass uses no animation frames');
});

test('only transform changes while moving (width is set once per destination)', () => {
  const f = fixture();
  f.select(1);
  const lens = f.group().querySelector();
  const width = lens.style.width;
  f.advance(120);
  assert.equal(lens.style.width, width);
  assert.equal(lens.style.willChange, 'transform', 'will-change only while moving');
  f.advance(2000);
  assert.equal(lens.style.willChange, '');
});

test('a re-rendered group continues from where the pill was (no jump, no fly-in)', () => {
  const f = fixture();
  f.select(1);
  f.advance(100);
  const before = f.position();
  f.select(0, true);
  assert.deepEqual(f.position(), before);
  f.advance(2000);
  assert.equal(Math.round(f.position().x), 5);
  assert.equal(f.queue.size, 0);
});

test('reduced motion lands directly on the active button', () => {
  const f = fixture();
  f.motion.matches = true;
  f.select(1, true);
  f.advance(17);
  assert.equal(Math.round(f.position().x), 146);
  assert.equal(Math.round(f.position().w), 138);
});

test('sync never adds classes to buttons (the cause of the old fly-in bug)', () => {
  const f = fixture();
  assert.equal(f.loose.className, 'btn-filled');
  assert.match(f.loose.style['--lg-f'], /^url\("#lg-/, 'button gets its lens filter through a custom property');
});

test('the lens map bends inward at the rim, magnifies slightly and is calm in the centre', () => {
  const { glass } = fixture();
  const w = 200, h = 48;
  const { data, scale } = glass.lensMap(w, h, 24, w, h);
  const px = (x, y) => [data[(y * w + x) * 4], data[(y * w + x) * 4 + 1]];
  const [cr, cg] = px(100, 24);
  assert.ok(Math.abs(cr - 128) <= 2 && Math.abs(cg - 128) <= 2, 'centre is nearly neutral');
  assert.ok(px(1, 24)[0] > 150, 'left rim samples towards the inside (+x)');
  assert.ok(px(198, 24)[0] < 106, 'right rim samples towards the inside (−x)');
  assert.ok(px(100, 1)[1] > 150, 'top rim samples downwards (+y)');
  assert.ok(px(60, 24)[0] > 128, 'magnification: left half samples closer to the centre');
  assert.ok(scale >= 60 && scale <= 120, 'displacement scale stays in the 60–120 range');
});
