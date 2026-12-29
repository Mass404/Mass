// 各家的图标（src/logos.js）：认得出的都有，认不出的用名字第一个字，不带行内样式（页面的 CSP 不让）
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { logo, has } = require('../src/logos'), ais = require('../src/ais'), { KNOWN } = require('../src/mcpout');
let n = 0; const ok = (name, fn) => { fn(); n++; console.log('过', name); };
ok('自带的几家都有图标', () => { for (const b of ais.BUILTIN) if (b.id !== 'monid') assert.ok(has(b.id), b.id); });
ok('「加一家」里认得的模型都有图标', () => { const all = ais.vendors(new Proxy({}, { get: () => ({ base: 'https://a.b/v1', api: 'x' }) })); assert.ok(all.length > 20); for (const v of all) assert.ok(has(v.id), v.id); });
ok('外面的服务：没图标的就是这几家，别的都有', () => assert.deepEqual(KNOWN.filter(k => !has(k.id)).map(k => k.id).sort(), ['clatterkit', 'context7', 'gaugedb', 'heygen', 'mailerlite', 'makegame', 'qqdocs', 'retrodiffusion', 'sfxmint', 'steamcozy', 'steammaho', 'tally']));
ok('加一家、加好了、自己加的模型，图标一样', () => { const a = logo({ id: '-mcp:gmail', name: 'Gmail' }); assert.match(a, /^<svg /); assert.equal(logo({ id: 'm-gmail-2', from: 'gmail', name: 'x' }), a); assert.equal(logo({ id: 'x-deepseek', from: 'deepseek' }), logo({ id: 'deepseek' })); });
ok('没图标的用第一个字，名字里的符号不当标签', () => { assert.match(logo({ id: 'monid', name: 'Monid' }), />M<\/i>$/); assert.match(logo({ name: '腾讯文档' }), />腾</); assert.match(logo({ name: '<b>' }), />&#60;</); assert.match(logo({ id: 'constructor', name: '' }), />\?</); assert.match(logo({ id: '__proto__', name: '甲' }), />甲</); });
ok('只有线，没有样式、脚本、外链', () => { const s = fs.readFileSync(path.join(__dirname, '..', 'src', 'logos.js'), 'utf8'); assert.ok(!/style=|<script|href=|url\(/.test(s)); assert.match(s, /MIT License/); });
ok('大窗口和球都载入了，排在用它的前面', () => { for (const [f, use] of [['index.html', 'aiui.js'], ['orb/page.html', 'cats.js']]) { const h = fs.readFileSync(path.join(__dirname, '..', 'src', f), 'utf8'); assert.ok(h.indexOf('logos.js') > 0 && h.indexOf('logos.js') < h.indexOf(`"${use}"`), f); } });
console.log(n, '项全过');
