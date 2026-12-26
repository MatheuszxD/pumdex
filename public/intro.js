import { cfg, h, money, paidTag } from './core.js';

/* Opening screen: the price rolls into place, the yellow tag lands, a coin profile fills itself in.
   Shown on each page load, not when moving around inside the site. */
let shown = false;
export function intro() {
  if (shown || location.hash === '#coins') return null;
  shown = true;
  const price = money(cfg.updatePriceUsd ?? cfg.priceUsd);
  // Each digit is a strip of numbers that stops on the right one.
  const reel = (d, i) => {
    const n = 12 + i * 5, strip = Array.from({ length: n + 1 }, (_, k) => h('i', {}, (Number(d) + n - k) % 10));
    return h('span', { class: 'reel' }, h('span', { style: `--n:${n};--t:${1.1 + i * 0.28}s` }, strip));
  };
  const tag = () => h('div', { class: 'i-tag', 'aria-hidden': 'true' }, [...price].map((c, i) => /\d/.test(c) ? reel(c, i) : h('span', { class: 'fix' }, c)));
  const card = () => h('div', { class: 'i-card', 'aria-hidden': 'true' }, h('img', { class: 'i-banner', src: '/coin-banner.svg', alt: '' }), h('div', { class: 'i-row' }, h('img', { class: 'i-face', src: '/coin.svg', alt: '' }),
    h('div', {}, h('strong', {}, 'CAPYKING'), paidTag(), h('p', {}, 'Calm pond. Big crown.'))), h('div', { class: 'i-links' }, ['Website', 'X', 'Telegram'].map(t => h('span', { class: 'btn' }, t))));
  const stage = h('div', { class: 'i-stage' });
  const play = () => stage.replaceChildren(tag(), card());
  play();
  const el = h('section', { class: 'intro', 'aria-label': `Update your DEX for ${price}` },
    h('h2', {}, 'Update your DEX for', h('span', { class: 'skip' }, ` ${price}`)), stage,
    h('div', { class: 'i-go' }, h('a', { class: 'tag tag-btn', href: '/pay', 'data-link': true }, `Pay DEX for ${price}`),
      h('button', { type: 'button', class: 'btn', onclick: () => el.nextElementSibling.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }) }, 'See live coins'),
      h('button', { type: 'button', class: 'btn', onclick: play }, 'Play again')));
  return el;
}
