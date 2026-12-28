/** Source-level regression checks for the recovered review. Browser journeys remain a separate gate. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { tmpdir } from 'node:os';
const require = createRequire(import.meta.url);
const dir = await mkdtemp(join(tmpdir(), 'commune-green-'));
const output = join(dir, 'components.cjs');
await build({ stdin: {contents: `export { fresh, advance } from './src/green/operator-steps'; export { PricingPreview } from './src/green/PricingPreview'; export { CommuneWalkthrough, WALKTHROUGH_EXAMPLES } from './src/green/CommuneWalkthrough'; export { JournalLayout } from './src/green/JournalLayout'; export { default as GreenPages } from './src/green/GreenPages'; export { default as Home } from './src/green/TogetherMock';`, resolveDir: process.cwd(), loader:'tsx'}, outfile:output, bundle:true, platform:'node', format:'cjs', external:['react','react/jsx-runtime'], loader:{'.css':'empty'}, alias:{'@commune/core/stories':resolve('../packages/core/src/stories/index.ts')}, logLevel:'silent'});
// A transient bundle is loaded from the package so React resolves to this checkout.
const Module = require('node:module');
const compiled = new Module(output); compiled.paths = Module._nodeModulePaths(process.cwd()); compiled._compile(await readFile(output,'utf8'), output);
const {CommuneWalkthrough, WALKTHROUGH_EXAMPLES, JournalLayout, GreenPages, Home}=compiled.exports;
const React=require('react'); const {renderToStaticMarkup}=require('react-dom/server');
await rm(dir,{recursive:true});
const render = (Component, props={})=>renderToStaticMarkup(React.createElement(Component,props));
const guides=JSON.parse(await readFile('src/green/guides.json','utf8'));

test('All four fixed walkthrough examples total £60 and retain four participants',()=>{
 assert.deepEqual(Object.keys(WALKTHROUGH_EXAMPLES),['Equal','Exact','Percentage','Shares']);
 for(const example of Object.values(WALKTHROUGH_EXAMPLES)){assert.equal(example.shares.length,4);assert.equal(example.shares.reduce((a,b)=>a+b,0),60);assert.ok(example.shares.every(n=>n>0));}
});
test('Walkthrough starts as an explicit illustration, not an account or payment flow',()=>{
 const html=render(CommuneWalkthrough); for(const text of ['Add the shared cost','Add example expense','Nothing is saved and no money moves.','£60.00']) assert.ok(html.includes(text),text);
});
test('Company pages show proposed prices and no promise of an active trial or QR joining',()=>{
 const price=render(GreenPages,{page:'pricing'});for(const text of ['Proposed pricing','Proposed group price','Who would pay for a plan?','Planned'])assert.ok(price.includes(text),text);
 assert.ok(!price.includes('There is no free plan')); assert.ok(!price.includes('Start your free trial'));
 const how=render(GreenPages,{page:'how'}); assert.ok(how.includes('QR and sticker joining are planned'));assert.ok(how.includes('Illustrated Commune walkthrough'));
});
test('Homepage has working guide destinations without the prototype switcher',()=>{
 const html=render(Home);assert.ok(!html.includes('Journal options'));assert.ok(!html.includes('journal-g.html'));
 for(const id of ['home','work','trips'])assert.ok(html.includes(`/journal.html?guide=${id}`));
 assert.ok(html.includes('not a current app screenshot'));
});
test('All guides retain full worked examples',()=>{
 assert.deepEqual(guides.map(g=>g.id),['home','work','trips']);for(const guide of guides){assert.equal(guide.sections.length,4);assert.ok(guide.sections.some(s=>s.example));}
});
test('Editorial journal retains featured story, guide routes and story rail',()=>{
 const stories=[{id:'roast',title:'Sunday dinner',commune:'Maple House',cat:'Home',beats:[{h:'Together',img:'a'},{h:'Cooking together',img:'b'}]}];
 const html=render(JournalLayout,{guides,stories,asset:x=>`/${x}.jpg`,StoryViewer:()=>null,StoryRail:()=>React.createElement('div',null,'Story rail')});
 for(const text of ['Sunday dinner','Filter practical guides','journal-stories','Story rail','/journal.html?guide=home'])assert.ok(html.includes(text),text);
});

test('Mobile menu preserves the measured header origin and stable toggle width',async()=>{
 const source=await readFile('src/green/SiteMenu.tsx','utf8');
 const css=await readFile('src/green/site-menu.css','utf8');
 assert.ok(source.includes('setOpenTop(bar.current.getBoundingClientRect().top)'));
 assert.ok(source.includes("'--menu-open-top': `${openTop}px`"));
 assert.ok(css.includes('top:var(--menu-open-top,0px)'));
 assert.ok(css.includes('width:84px;flex:0 0 84px'));
 assert.ok(!css.includes('animation:site-menu-in .25s'));
});

test('The isolated preview shows one monthly pool and a separate sponsor proposal', () => {
  const html = render(compiled.exports.PricingPreview);
  for (const term of ['£4.99', '£9.99', '£29.99', '1 group', 'Up to 3 groups', 'Up to 5 groups',
    '8 member places', '30 pooled member places', '100 pooled member places', 'including yours',
    'All 30 in one group', 'only when accepted', 'Separate proposal', 'Talk to us', 'Reports and exports']) {
    assert.ok(html.includes(term), term);
  }
  const operator = html.split('<article id="operators"')[1].split('</article>')[0];
  assert.ok(html.indexOf('id="operators"') > html.indexOf('id="title-collective"'));
  assert.match(operator, /aria-haspopup="dialog"/);
  assert.doesNotMatch(operator, /mailto:|<form\b|type="submit"/);
  const cards = [...html.matchAll(/<article class="t-plan\b[^>]*>([\s\S]*?)<\/article>/g)];
  assert.equal(cards.length, 3);
  for (const [, card] of cards) assert.equal((card.match(/<li>/g) ?? []).length, 4);
  assert.match(operator, /choose whether to accept/);
  assert.doesNotMatch(operator, /£|checkout|signup/);
  assert.doesNotMatch(html, /per group|yearly|Start your free trial/i);
  assert.doesNotMatch(render(GreenPages, { page: 'pricing' }), /pooled member places|Sponsor a home/);
});

test('Operator preview validates, preserves Back, reviews, edits and clears all answers on consent', () => {
  const { fresh, advance } = compiled.exports;
  let state = fresh();
  const act = (type, value) => { state = advance(state, { type, value }); };
  const enter = value => { act('answer', value); act('next'); };
  act('finish');
  assert.equal(state.step, 'kind');
  act('choose', 'Housing association');
  enter(' ');
  assert.ok(state.error);
  enter('Maple Homes');
  for (const value of ['', '0', '-1', '2.5', '1e4']) {
    enter(value);
    assert.equal(state.step, 'homes');
    assert.ok(state.error);
  }
  enter('27');
  act('back');
  assert.equal(state.answers.homes, '27');
  act('next');
  enter('invalid');
  assert.ok(state.error);
  enter('someone@real.test');
  assert.ok(state.error);
  enter('alex@example.com');
  act('skip');
  assert.equal(state.step, 'review');
  assert.equal(state.answers.context, '');
  act('finish');
  assert.ok(state.error);
  act('consent', true);
  state = advance(state, { type: 'edit', field: 'homes' });
  assert.equal(state.consent, false);
  act('answer', '32');
  act('back');
  assert.equal(state.answers.homes, '27');
  state = advance(state, { type: 'edit', field: 'homes' });
  enter('42');
  assert.equal(state.step, 'review');
  assert.equal(state.answers.homes, '42');
  act('back');
  enter('A small pilot');
  assert.equal(state.step, 'review');
  act('consent', true);
  act('finish');
  assert.deepEqual(state, { ...fresh(), step: 'done' });
  act('reset');
  assert.deepEqual(state, fresh());
});

test('The enquiry has no submission, network, navigation or persistence path', async () => {
  for (const file of ['OperatorEnquiry.tsx', 'operator-steps.ts']) {
    const source = await readFile(`src/green/${file}`, 'utf8');
    assert.doesNotMatch(source, /<form\b|onSubmit|mailto:|fetch\s*\(|XMLHttpRequest|sendBeacon|WebSocket|https?:|\.submit\(|localStorage|sessionStorage|indexedDB|\.cookie|window\.open|location\./);
  }
});
