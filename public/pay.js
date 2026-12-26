import { money, main, cfg, h, api, age, avatar, paidTag, ext, copyBtn, every, net, loadProfiles, go, onLeave, route } from './core.js';

/* Pay DEX */
// Crops to the center and shrinks in the browser, so any photo works and the upload stays small.
async function crop(file, w, ht, type) {
  let bmp; try { bmp = await createImageBitmap(file); } catch { throw new Error('That file isn’t an image we can read. Use PNG, JPG or WebP.'); }
  if (bmp.width < 100 || bmp.height < 100) throw new Error('That picture is too small. Use at least 100 × 100.');
  const c = h('canvas', { width: w, height: ht }), k = Math.max(w / bmp.width, ht / bmp.height), x = c.getContext('2d');
  if (type === 'image/jpeg') x.fillRect(0, 0, w, ht);
  x.imageSmoothingQuality = 'high'; x.drawImage(bmp, (w - bmp.width * k) / 2, (ht - bmp.height * k) / 2, bmp.width * k, bmp.height * k);
  return c.toDataURL(type, 0.88);
}
export async function payPage() {
  const q = new URLSearchParams(location.search), from = q.get('update'); let old = null;
  if (from) {
    let alive = true; onLeave(() => { alive = false; });
    main.replaceChildren(h('div', { class: 'empty' }, 'Loading profile…'));
    let why = 'This order’s profile is not published right now, so it can’t be updated.';
    try { old = (await api('/orders/' + encodeURIComponent(from))).current; } catch (e) { why = e.message; }
    if (!alive) return;
    if (!old) { main.replaceChildren(h('div', { class: 'empty' }, why)); return; }
  }
  const payNets = cfg.networks.filter(n => n.pay);
  document.title = `${old ? 'Update profile' : 'Pay DEX'} | ${cfg.siteName}`;
  let logo = null, banner = null, token = null, checkRun = 0;
  const err = h('p', { class: 'msg', role: 'alert', hidden: true }), found = h('small', { role: 'status' }), preview = h('div', { class: 'preview' }), sample = h('aside', { class: 'sample' }, h('h2', {}, 'How it looks'), preview, h('h2', {}, 'What you get'), h('ul', { class: 'gets' }, ['The yellow “DEX paid” tag in every list', 'A spot in the paid row at the top of the home page', 'Your picture, banner, story and links on the coin page'].map(t => h('li', {}, t))),
    h('p', { class: 'muted' }, 'It’s a profile, not an ad campaign. We can’t promise buyers or a price.'));
  const f = { net: h('select', { id: 'f-net', onchange: check }, cfg.networks.map(n => h('option', { value: n.id, selected: n.id === q.get('network') }, n.name))),
    token: h('input', { id: 'f-token', required: true, value: q.get('token') ?? '', autocomplete: 'off', spellcheck: 'false', oninput: () => { clearTimeout(check.t); check.t = setTimeout(check, 500); } }),
    description: h('textarea', { id: 'f-desc', required: true, rows: 4, minlength: 10, maxlength: 400, oninput: draw }, old?.description), website: h('input', { id: 'f-site', placeholder: 'https://', value: old?.website ?? '', oninput: draw }),
    x: h('input', { id: 'f-x', placeholder: '@username', value: old?.x ?? '', oninput: draw }), telegram: h('input', { id: 'f-tg', placeholder: '@group', value: old?.telegram ?? '', oninput: draw }) };
  const field = (label, el, hint) => h('div', { class: 'field' }, h('label', { for: el.id }, label), el, hint && (hint.nodeType ? hint : h('small', {}, hint)));
  // One dashed box per picture; it shows the result once chosen.
  function drop(id, cls, current, w, ht, type, done) {
    const face = h('span', {}, 'Choose a picture'), input = h('input', { id, type: 'file', accept: 'image/png,image/jpeg,image/webp' }), box = h('label', { class: 'drop ' + cls, for: id }, input, face);
    const show = src => face.replaceChildren(h('img', { src, alt: '' })); if (current) show(current);
    const take = async file => { if (!file) return; fail(''); try { const src = await crop(file, w, ht, type); show(src); done(src); draw(); } catch (e) { fail(e.message); } };
    input.onchange = () => take(input.files[0]);
    box.ondragover = e => { e.preventDefault(); box.classList.add('over'); }; box.ondragleave = () => box.classList.remove('over');
    box.ondrop = e => { e.preventDefault(); box.classList.remove('over'); take(e.dataTransfer.files[0]); };
    return box;
  }
  const upload = (title, id, box, hint) => h('div', { class: 'field' }, h('span', { class: 'cap', id: id + '-t' }, title), box, h('small', {}, hint));
  const logoBox = drop('f-logo', 'sq', old?.logo, 400, 400, 'image/webp', v => { logo = v; }), bannerBox = drop('f-banner', 'wide', old?.banner, 1200, 400, 'image/jpeg', v => { banner = v; });
  logoBox.firstChild.setAttribute('aria-label', 'Coin picture'); bannerBox.firstChild.setAttribute('aria-label', 'Banner');
  const submit = h('button', { class: 'big' }, 'See amount and pay');
  const fail = t => { err.textContent = t; err.hidden = !t; };
  function draw() {
    const cover = banner ?? old?.banner;
    preview.replaceChildren(cover ? h('img', { class: 'cover', src: cover, alt: '' }) : h('div', { class: 'cover' }), h('div', { class: 'tok' }, avatar(logo ?? old?.logo ?? token?.image, token?.symbol ?? '?'), h('span', {}, h('b', {}, token?.symbol ?? 'Your coin'), paidTag(), h('span', { class: 'sub' }, token?.name ?? 'Enter the contract'))),
      h('p', { style: 'overflow-wrap:anywhere;white-space:pre-line' }, f.description.value || h('span', { class: 'muted' }, 'Your story shows up here.')), h('div', { class: 'links' }, [['Website', f.website], ['X', f.x], ['Telegram', f.telegram]].filter(([, e]) => e.value.trim()).map(([t]) => h('span', { class: 'btn' }, t))));
  }
  async function check() {
    const a = f.token.value.trim(), mine = ++checkRun; token = null; draw();
    if (!a) { found.textContent = 'The coin’s contract, not the pair address.'; return; }
    found.textContent = 'Looking for the token…';
    try { const t = await api(`/token/${f.net.value}/${encodeURIComponent(a)}`); if (mine !== checkRun) return; token = t; found.textContent = `Found: ${t.name} (${t.symbol}).` + (t.paid ? ` This token already has a profile. If approved, yours replaces it. Already own that profile? Open your order link to update it for ${money(cfg.updatePriceUsd)}.` : ''); }
    catch (e) { if (mine !== checkRun) return; found.textContent = e.status === 404 ? 'Token not found on this network. Check the network and the contract.' : e.message; }
    draw();
  }
  const form = h('form', { class: 'stack', onsubmit: async e => {
    e.preventDefault(); fail(''); if (!payNets.length) return;
    if (!logo && !old) return fail('Choose a picture for your coin.');
    submit.disabled = true; submit.textContent = 'Creating order…';
    try { const o = await api('/orders', { body: { update: from ?? undefined, net: f.net.value, token: f.token.value, description: f.description.value, website: f.website.value, x: f.x.value, telegram: f.telegram.value, logo, banner, payNet: form.elements.pay.value } }); go('/order/' + o.id); }
    catch (x) { fail(x.message); submit.disabled = false; submit.textContent = 'See amount and pay'; }
  } },
    !old && [field('Chain', f.net), field('Coin address (CA)', f.token, found)],
    upload('Coin picture', 'f-logo', logoBox, 'Square, at least 100 × 100. We crop it to fit.'), upload('Banner (optional)', 'f-banner', bannerBox, 'Wide, 1200 × 400 works best. We crop it to fit.'),
    field('Story', f.description, '10 to 400 characters.'), field('Website', f.website, 'Add at least one link: website, X or Telegram.'), h('div', { class: 'row2' }, field('X', f.x), field('Telegram', f.telegram)),
payNets.length > 0 && h('fieldset', {}, h('legend', {}, 'Pay with'), h('div', { class: 'choices' }, payNets.map((n, i) => h('label', {}, h('input', { type: 'radio', name: 'pay', value: n.id, checked: n.id === q.get('network') || i === 0 }), `${n.coin} on ${n.name}`)))), payNets.length ? [err, submit] : [err, h('p', { class: 'msg' }, 'Payments open soon. You can already see how your profile will look.')]);
  const price = money(old ? cfg.updatePriceUsd : cfg.priceUsd);
  main.replaceChildren(h('div', { class: 'pay-card' }, h('h1', {}, old ? `Update ${old.symbol} for ${price}` : `Pay DEX for ${price}`),
    h('p', { class: 'lead' }, old ? 'Change the picture, banner, story or links. The current profile stays up until the new one is published. ' : `${price} adds your coin’s picture, banner, story and links to ${cfg.siteName}. `, cfg.autoApprove ? 'It goes live once the payment is confirmed.' : 'We check the links after payment, then publish.'),
    h('div', { class: 'pay' }, form, sample),
    h('p', { class: 'muted fine' }, `The profile only applies to ${cfg.siteName}. It does not change the coin’s page on DEX Screener or any other site.`)));
  if (old) token = old; else check();
  draw();
}

const payable = () => cfg.networks.some(n => n.pay);
const STATUS = { waiting: 'Awaiting payment', review: 'Payment confirmed, profile in review', live: 'Profile is live', rejected: 'Profile rejected', removed: 'Profile taken down' };
export async function orderPage(id) {
  let alive = true; onLeave(() => { alive = false; });
  main.replaceChildren(h('div', { class: 'empty' }, 'Loading order…'));
  let o; try { o = await api('/orders/' + encodeURIComponent(id)); } catch (e) { if (alive) main.replaceChildren(h('div', { class: 'empty' }, e.message)); return; }
  if (!alive) return;
  const P = o.pay, n = net(P.net), wrap = h('div', { class: 'pay' }), pr = o.profile;
  main.replaceChildren(wrap);
  const side = h('aside', { class: 'sample' }, pr.banner && h('img', { class: 'cover', src: pr.banner, alt: '' }), h('div', { class: 'tok' }, avatar(pr.logo, pr.symbol), h('span', {}, h('b', {}, pr.symbol), paidTag(), h('span', { class: 'sub' }, pr.name))), h('p', { style: 'overflow-wrap:anywhere;white-space:pre-line' }, pr.description),
    h('p', { class: 'muted', style: 'margin-top:14px' }, 'Save this page’s link and keep it private. It’s how you track your order and update the profile later.'), h('div', { class: 'links' }, copyBtn(location.href, 'Copy link')));
  if (o.status !== 'waiting') {
    wrap.append(h('div', {}, h('h1', {}, STATUS[o.status]), h('p', { class: 'lead' }, { review: 'We’re checking the logo and links. This page updates by itself.', live: 'The yellow tag now shows next to the token. Keep this link: you need it to update the profile.', rejected: 'Contact the site team about a refund.', removed: 'Contact the site team to find out why.' }[o.status]),
      o.note && h('p', { class: 'msg', style: 'margin-top:16px' }, o.note), h('div', { class: 'links' }, h('a', { class: 'btn', href: `/${pr.net}/t:${pr.token}`, 'data-link': true }, 'View token'), o.current && o.status !== 'review' && payable() && h('a', { class: 'tag tag-btn', href: `/pay?update=${id}`, 'data-link': true }, `Update profile for ${money(cfg.updatePriceUsd)}`), o.tx && ext(n.tx + o.tx, 'View transaction'))), side);
    if (o.status === 'review') every(20000, async () => { try { const x = await api('/orders/' + id); if (alive && x.status !== o.status) { await loadProfiles(); route(); } } catch { /* try again */ } });
    return;
  }
  const msg = h('p', { class: 'msg', role: 'alert', hidden: true }), left = h('p'), say = t => { msg.textContent = t; msg.hidden = !t; };
  const expired = Date.now() > o.expiresAt;
  const tx = h('input', { id: 'tx', required: true, autocomplete: 'off', spellcheck: 'false' }), btn = h('button', { class: 'big' }, 'Verify payment');
  const form = h('form', { class: 'stack', onsubmit: async e => {
    e.preventDefault(); say(''); btn.disabled = true; btn.textContent = 'Checking the network…';
    try { const r = await api(`/orders/${id}/verify`, { body: { tx: tx.value } }); if (alive && r.status !== 'waiting') { await loadProfiles(); return route(); } } catch (x) { say(x.message); }
    btn.disabled = false; btn.textContent = 'Verify payment';
  } }, h('div', { class: 'field' }, h('label', { for: 'tx' }, 'Transaction hash'), tx, h('small', {}, 'Your wallet shows the hash after you send.')), msg, btn);
  async function wallet() {
    const eth = window.ethereum; if (!eth) return say('No wallet found in this browser. Copy the amount and address instead.');
    say('');
    try {
      const [from] = await eth.request({ method: 'eth_requestAccounts' });
      await eth.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: '0x' + P.chainId.toString(16) }] });
      tx.value = await eth.request({ method: 'eth_sendTransaction', params: [{ from, to: P.wallet, value: P.weiHex }] });
      say('Transaction sent. Wait about a minute, then click “Verify payment”.');
    } catch (x) { say(x.code === 4001 ? 'Payment canceled in the wallet.' : `The wallet didn't complete the transfer. Check that it has the ${P.name} network and enough balance.`); }
  }
  const instructions = expired ? h('p', { class: 'msg', style: 'margin:24px 0' }, 'This quote has expired. Don’t send anything else for this order. If you already paid, enter the hash below. ', h('a', { href: o.isUpdate ? `/pay?update=${id}` : `/pay?network=${pr.net}&token=${pr.token}`, 'data-link': true }, 'Start a new order')) : [
    h('div', { class: 'ticket' }, h('p', { class: 'amt num' }, `${P.amount} ${P.coin}`), h('p', {}, `on ${P.name}, about ${money(o.priceUsd)}`), left),
    h('div', { class: 'stack', style: 'display:grid;gap:14px' }, h('p', {}, 'The exact amount must arrive, down to the last decimal. That’s how we recognize your order. Pay from your own wallet: exchanges often take a fee out of the amount.'),
      h('div', { class: 'copy' }, h('code', {}, P.amount), copyBtn(P.amount, 'Copy amount')), h('div', { class: 'copy' }, h('code', {}, P.wallet), copyBtn(P.wallet, 'Copy address')),
      h('div', { class: 'links' }, P.kind === 'evm' ? h('button', { type: 'button', class: 'btn', onclick: wallet }, 'Pay with browser wallet') : h('a', { class: 'btn', href: `solana:${P.wallet}?amount=${P.amount}&label=${encodeURIComponent(cfg.siteName)}` }, 'Open in mobile wallet')))];
  wrap.append(h('div', {}, h('h1', {}, expired ? 'Quote expired' : 'Send the exact amount'), instructions, form), side);
  if (!expired) { const t = () => { const s = Math.max(0, Math.floor((o.expiresAt - Date.now()) / 1000)); if (!s) return route(); left.textContent = `Quote valid for ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }; t(); every(1000, t); }
}

/* Admin */
let adminPw = '';
export function adminPage() {
  document.title = `Admin | ${cfg.siteName}`;
  const auth = () => ({ authorization: 'Bearer ' + encodeURIComponent(adminPw) });
  const login = m => { const pw = h('input', { type: 'password', id: 'pw', required: true, autocomplete: 'current-password' });
    main.replaceChildren(h('div', { class: 'pay' }, h('form', { class: 'stack', onsubmit: e => { e.preventDefault(); adminPw = pw.value; load(); } }, h('h1', {}, 'Admin'), h('div', { class: 'field' }, h('label', { for: 'pw' }, 'Password'), pw), m && h('p', { class: 'msg', role: 'alert' }, m), h('button', { class: 'big' }, 'Sign in')))); };
  async function act(o, action, ask) {
    let note = ''; if (ask) { note = prompt(ask); if (note === null) return; }
    if (action === 'markPaid' && !confirm('Did you see this payment arrive in your wallet?')) return;
    try { await api('/admin/orders/' + o.id, { body: { action, note }, headers: auth() }); await loadProfiles(); load(); } catch (e) { alert(e.message); }
  }
  async function load() {
    let list, hid; try { list = await api('/admin/orders', { headers: auth() }); hid = cfg.hosted ? null : await api('/admin/hidden', { headers: auth() }); } catch (e) { adminPw = ''; return login(e.message); }
    const b = (o, a, t, ask) => h('button', { class: 'btn', onclick: () => act(o, a, ask) }, t), why = 'Reason (the customer sees this text):';
    main.replaceChildren(...[h('div', { class: 'head' }, h('h1', {}, `${list.filter(o => o.status === 'review').length} to review`), h('button', { class: 'btn', onclick: load }, 'Refresh')),
      list.length ? h('div', { class: 'orders' }, list.map(o => h('article', { class: 'order' }, avatar(o.profile.logo, o.profile.symbol, 'l'), h('div', {}, h('h2', {}, `${o.isUpdate ? 'Update: ' : ''}${o.profile.symbol} (${o.profile.name})`), h('p', { class: o.status === 'review' ? '' : 'muted' }, `${STATUS[o.status]}. ${o.pay.amount} ${o.pay.coin} on ${o.pay.name}. Ordered ${age(o.createdAt)} ago.`),
        o.replaces && h('p', { class: 'msg' }, 'Replaces a profile bought by someone else. Check who owns the token before publishing.'), o.note && h('p', { class: 'muted' }, o.note), h('p', {}, o.profile.description), o.profile.banner && h('img', { class: 'cover', src: o.profile.banner, alt: 'Banner' }), h('p', { class: 'muted' }, `Contract: ${o.profile.token} (${net(o.profile.net).name})`), [o.profile.website, o.profile.x, o.profile.telegram].filter(Boolean).map(u => h('p', {}, ext(u, u, ''))), o.tx && h('p', {}, ext(net(o.pay.net).tx + o.tx, 'View transaction', ''))),
        h('div', { class: 'acts' }, o.status === 'review' && [b(o, 'approve', 'Publish'), b(o, 'reject', 'Reject', why)], o.status === 'live' && b(o, 'remove', 'Take down', why), o.status === 'removed' && b(o, 'approve', 'Publish again'), o.status === 'waiting' && b(o, 'markPaid', 'Mark as paid'))))) : h('p', { class: 'empty' }, 'No orders yet.'), hid && hideBox(hid)].filter(Boolean));
  }
  function hideBox(hid) {
    const err = h('p', { class: 'msg', role: 'alert', hidden: true });
    const send = async (network, token, hide) => { try { await api('/admin/hidden', { body: { net: network, token, hide }, headers: auth() }); load(); } catch (e) { err.textContent = e.message; err.hidden = false; } };
    const s = h('select', { 'aria-label': 'Network' }, cfg.networks.map(n => h('option', { value: n.id }, n.name))), t = h('input', { required: true, placeholder: 'Token contract', 'aria-label': 'Token contract', autocomplete: 'off' });
    return h('section', { class: 'hidebox' }, h('h2', {}, 'Hidden tokens'), h('p', { class: 'muted' }, 'Hide tokens with offensive photos, scams or stolen brands. They leave every list and their page.'),
      h('form', { class: 'copy', onsubmit: e => { e.preventDefault(); send(s.value, t.value, true); } }, s, t, h('button', { class: 'btn' }, 'Hide token')), err,
      hid.map(x => h('p', { class: 'copy' }, h('span', {}, `${x.token} (${net(x.net).name})`), h('button', { class: 'btn', onclick: () => send(x.net, x.token, false) }, 'Show again'))));
  }
  adminPw ? load() : login();
}
