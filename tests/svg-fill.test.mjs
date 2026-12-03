import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { staticSvg, MAX_SVG_BYTES } from "../src/static-svg.mjs";

const bin = fileURLToPath(new URL("../bin/peen.mjs", import.meta.url));
const art = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 8">
  <title>Badge &amp; mark</title>
  <defs>
    <linearGradient id="teal"><stop offset="0" stop-color="#1972c8"/><stop offset="1" stop-color="#1972c8"/></linearGradient>
    <path id="half" d="M0 0h8v8H0z"/>
  </defs>
  <rect width="16" height="8" fill="#edae28"/>
  <use href="#half" style="fill:url(#teal)"/>
</svg>`;

function doc(t, ref, bytes = art, name = 'badge.svg') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'peen-svg-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  if (bytes !== null) fs.writeFileSync(path.join(dir, name), bytes);
  const file = path.join(dir, 'source.pen');
  fs.writeFileSync(file, JSON.stringify({version: '2.26', children: [{type: 'page', id: 'p', children: [{
    type: 'frame', id: 'board', width: 96, height: 64, layout: 'none', fill: '#fefefe', children: [{
      type: 'rectangle', id: 'image', x: 8, y: 8, width: 48, height: 48,
      fill: { type: 'image', url: ref, mode: 'contain' },
    }],
  }]}]}));
  const cli = (cmd, ...args) => {
    const res = spawnSync(process.execPath, [bin, cmd, file, ...args], {encoding: 'utf8', timeout: 5000});
    assert.equal(res.status, 0, res.stderr);
    return JSON.parse(res.stdout);
  };
  return { dir, cli };
}

test('local SVG art survives compositing, scaling, inspection and byte-exact extraction', async (t) => {
  const { cli, dir } = doc(t, './badge.svg');
  const image = path.join(dir, 'out.png');
  const { warnings } = cli('render', '--id', 'board', '--scale', '2', '--out', image);
  assert.deepEqual(warnings, []);
  const {data, info} = await sharp(image).ensureAlpha().raw().toBuffer({resolveWithObject: true});
  assert.deepEqual([info.width, info.height], [192,128]);
  const pixel = (x,y) => [...data.subarray((y*info.width+x)*4, (y*info.width+x)*4+4)];
  assert.deepEqual(pixel(32, 52), [25,114,200,255], 'left half: use of the gradient-painted local path');
  assert.deepEqual(pixel(90, 52), [237,174,40,255], 'right half');
  assert.deepEqual(pixel(32, 22), [254,254,254,255], 'contain preserves the artwork aspect ratio');
  const svg = path.join(dir, 'out.svg');
  assert.deepEqual(cli('render', '--id', 'image', '--out', svg).warnings, []);
  assert.match(fs.readFileSync(svg, 'utf8'), /data:image\/svg\+xml;base64,/);
  const html = path.join(dir, 'out.html');
  assert.deepEqual(cli('render', '--id', 'image', '--out', html).warnings, []);
  assert.match(fs.readFileSync(html, 'utf8'), /background-image:url\(&quot;data:image\/svg\+xml;base64,/);
  const {assets:[entry], exported:[output]} = cli('assets', '--out', path.join(dir, 'assets'));
  assert.equal(entry.renderable, true);
  assert.equal(fs.readFileSync(output.output, 'utf8'), art);
});

test('the embedded base64 form follows the same SVG rendering policy', async (t) => {
  const { cli, dir } = doc(t, `data:image/svg+xml;base64,${Buffer.from(art).toString('base64')}`, null);
  const file = path.join(dir, 'out.png');
  assert.deepEqual(cli('render', '--id', 'image', '--out', file).warnings, []);
  const pixel = await sharp(file).extract({left:6,top:24,width:1,height:1}).ensureAlpha().raw().toBuffer();
  assert.deepEqual([...pixel], [25,114,200,255]);
});

test('opaque input is not a render source: XML directives, undeclared presentation and over-budget assets fail closed', () => {
  for (const [xml, reason] of [
    ['<!DOCTYPE svg><svg/>', /document type/],
    ['<?test ok?><svg/>', /processing instruction/],
    ['<svg><style/></svg>', /element: style/],
    ['<svg><circle onclick=""/></svg>', /attribute.*onclick/],
    ['<svg width="4097" height="5"/>', /4096/],
    ['<svg><g id="a"><use href="#a"/></g></svg>', /cyclic/],
  ]) assert.throws(() => staticSvg(Buffer.from(xml)), reason);
  assert.throws(() => staticSvg(Buffer.alloc(MAX_SVG_BYTES + 1)), /1 MiB/);
});

test('external files behind symbolic links stay outside SVG compositing and extraction', (t) => {
  const {cli, dir} = doc(t, './linked.svg', null);
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'peen-separate-'));
  t.after(() => fs.rmSync(outside, {recursive:true, force:true}));
  const target = path.join(outside, 'art.svg');
  fs.writeFileSync(target, art);
  fs.symlinkSync(target, path.join(dir, 'linked.svg'));
  const {assets:[entry], exported} = cli('assets', '--out', path.join(dir, 'unused'));
  assert.equal(entry.status, 'unsupported');
  assert.equal(entry.renderable, false);
  assert.deepEqual(exported, []);
  assert.match(cli('render', '--id', 'board', '--out', path.join(dir, 'skip.png')).warnings[0], /document folder/);
});

for (const [caseName, ref, bytes, reason] of [
  ['missing file', 'absent.svg', null, /not found/i],
  ['unsupported element', 'badge.svg', '<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>', /element.*script/i],
  ['external paint', 'badge.svg', '<svg xmlns="http://www.w3.org/2000/svg"><rect width="8" height="8" fill="url(palette.svg#ink)"/></svg>', /local fragment|local paint/i],
  ['missing internal reference', 'badge.svg', '<svg xmlns="http://www.w3.org/2000/svg"><use href="#absent"/></svg>', /fragment.*not found/i],
  ['malformed artwork', 'badge.svg', '<svg><path></svg>', /invalid.*XML/i],
  ['mislabelled raster', 'badge.png', art, /format|signature/i],
]) {
  test(`${caseName}: only the fill is skipped; report the reason without changing extraction policy`, (t) => {
    const {cli, dir} = doc(t, ref, bytes, ref);
    const out = path.join(dir, 'out.svg');
    const {warnings} = cli('render', '--id', 'board', '--out', out);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /image fill on image/i);
    assert.match(warnings[0], reason);
    assert.doesNotMatch(fs.readFileSync(out, 'utf8'), /<image\b/);
    const {assets:[entry]} = cli('assets');
    assert.equal(entry.renderable, false);
    assert.equal(entry.status, bytes === null ? 'missing' : 'available');
    assert.match(entry.renderReason ?? entry.reason, reason);
  });
}
