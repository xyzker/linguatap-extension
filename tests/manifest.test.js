'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));

function exists(relativePath) {
  return fs.existsSync(path.join(root, relativePath));
}

test('manifest is Manifest V3 with minimal permissions', () => {
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.name, 'LinguaTap');
  assert.deepEqual([...manifest.permissions].sort(), ['offscreen', 'storage']);
  assert.deepEqual(manifest.host_permissions, [
    'https://dict.youdao.com/*',
    'https://translate.googleapis.com/*',
    'https://api.mymemory.translated.net/*'
  ]);
  assert.equal(manifest.background.service_worker, 'src/background/service-worker.js');
  assert.equal(manifest.action.default_popup, 'src/popup/popup.html');
});

test('every file referenced by the manifest exists', () => {
  const files = [
    ...Object.values(manifest.icons),
    ...Object.values(manifest.action.default_icon),
    manifest.action.default_popup,
    manifest.background.service_worker
  ];
  for (const script of manifest.content_scripts) {
    files.push(...script.js, ...(script.css || []), ...script.matches.filter((m) => false));
  }
  for (const file of files) {
    assert.ok(exists(file), `missing ${file}`);
  }
});

test('content scripts load shared helpers before the page helper', () => {
  const scripts = manifest.content_scripts[0].js;
  const order = (name) => scripts.indexOf(name);
  assert.ok(order('src/shared/ja-lang.js') >= 0);
  assert.ok(order('src/shared/ja-lang.js') < order('src/shared/text-tools.js'));
  assert.ok(order('src/shared/text-tools.js') >= 0);
  assert.ok(order('src/shared/text-tools.js') < order('src/shared/vocabulary-data.js'));
  assert.ok(order('src/shared/text-tools.js') < order('src/shared/speaker.js'));
  assert.equal(scripts[scripts.length - 1], 'src/content/content.js');
  assert.ok(manifest.content_scripts[0].css.includes('src/content/highlight.css'));
  assert.ok(manifest.content_scripts[0].matches.includes('http://*/*'));
  assert.ok(manifest.content_scripts[0].matches.includes('https://*/*'));
});

test('content scripts are not excluded from YouTube', () => {
  const script = manifest.content_scripts[0];
  assert.equal(script.exclude_matches, undefined);
  assert.ok(script.matches.includes('https://*/*'));
});

test('every script and stylesheet referenced by extension pages exists', () => {
  const pages = [
    'src/popup/popup.html',
    'src/vocabulary/vocabulary.html',
    'src/demo/demo.html',
    'src/offscreen/offscreen.html'
  ];
  for (const page of pages) {
    const html = fs.readFileSync(path.join(root, page), 'utf8');
    if (html.includes('shared/text-tools.js')) {
      assert.ok(
        html.indexOf('shared/ja-lang.js') >= 0 &&
          html.indexOf('shared/ja-lang.js') < html.indexOf('shared/text-tools.js'),
        `${page} must load ja-lang.js before text-tools.js`
      );
    }
    const refs = [...html.matchAll(/(?:src|href)="([^"]+)"/g)]
      .map((match) => match[1])
      .filter((ref) => !/^(https?:|#|data:)/.test(ref));
    for (const ref of refs) {
      const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(page), ref));
      assert.ok(exists(resolved), `${page} references missing ${ref}`);
    }
  }
});
