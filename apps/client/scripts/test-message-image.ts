/**
 * Timeline image allow-list: remote http(s) pictures and local image paths.
 * Run: npm run test:message-image -w @chatao/client
 */
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MessageMarkdown } from '../src/chat/MessageMarkdown.tsx';
import {
  allowedImageKind,
  bareMessageImage,
  isLocalImagePath,
  isRemoteImageUrl,
  isSafeHttpUrl,
  preparedImageSrc,
  splitMessageImages,
} from '../src/chat/messageImage.ts';

function visibleText(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function htmlFor(text: string): string {
  return renderToStaticMarkup(createElement(MessageMarkdown, { text }));
}

const remote = 'https://cdn.example.com/photos/cat.png';
const local = '/home/ada/Pictures/cat.png';

assert.equal(isSafeHttpUrl(remote), true);
assert.equal(isSafeHttpUrl('HTTP://cdn.example.com/a.jpeg'), true);
assert.equal(isSafeHttpUrl('javascript:alert(1)'), false);
assert.equal(isSafeHttpUrl('data:image/png;base64,aaaa'), false);
assert.equal(isSafeHttpUrl('file:///tmp/cat.png'), false);
assert.equal(isSafeHttpUrl('//cdn.example.com/cat.png'), false);
assert.equal(isSafeHttpUrl('https://cdn.example.com/a.png extra'), false);

assert.equal(isRemoteImageUrl(remote), true);
assert.equal(isRemoteImageUrl('https://cdn.example.com/a.jpg'), true);
assert.equal(isRemoteImageUrl('https://cdn.example.com/a.jpeg'), true);
assert.equal(isRemoteImageUrl('https://cdn.example.com/a.gif'), true);
assert.equal(isRemoteImageUrl('https://cdn.example.com/a.webp'), true);
assert.equal(isRemoteImageUrl('https://cdn.example.com/a.avif'), true);
assert.equal(isRemoteImageUrl('https://cdn.example.com/a.SVG'), true);
assert.equal(isRemoteImageUrl('https://cdn.example.com/a.png?w=200'), true);
assert.equal(isRemoteImageUrl('http://cdn.example.com/a.png#x'), true);
assert.equal(isRemoteImageUrl('https://cdn.example.com/page'), false);
assert.equal(isRemoteImageUrl('https://cdn.example.com/a.svg.txt'), false);

assert.equal(isLocalImagePath(local), true);
assert.equal(isLocalImagePath('  /tmp/My cat.JPEG  '), true);
assert.equal(isLocalImagePath('~/Pictures/cat.webp'), true);
assert.equal(isLocalImagePath('/tmp/a.gif'), true);
assert.equal(isLocalImagePath('/tmp/a.avif'), true);
assert.equal(isLocalImagePath('/tmp/a.svg'), false);
assert.equal(isLocalImagePath('/tmp/../cat.png'), false);
assert.equal(isLocalImagePath('../cat.png'), false);
assert.equal(isLocalImagePath('cat.png'), false);
assert.equal(isLocalImagePath('file:///tmp/cat.png'), false);
assert.equal(isLocalImagePath('javascript:alert(1)'), false);
assert.equal(isLocalImagePath('https://cdn.example.com/cat.png'), false);
assert.equal(isLocalImagePath('/tmp/cat.png\0'), false);

assert.deepEqual(bareMessageImage(`  ${remote}  `), { kind: 'remote', src: remote });
assert.deepEqual(bareMessageImage(local), {
  kind: 'local',
  src: `/api/local-images?path=${encodeURIComponent(local)}`,
});
const queried = `${remote}?w=200&h=3`;
assert.deepEqual(bareMessageImage(queried), { kind: 'remote', src: queried });
assert.deepEqual(bareMessageImage(`  "${remote}"  `), { kind: 'remote', src: remote });
assert.deepEqual(bareMessageImage(`'${queried}'`), { kind: 'remote', src: queried });
assert.deepEqual(bareMessageImage(`\`${remote}\``), { kind: 'remote', src: remote });
assert.deepEqual(bareMessageImage(`"\`${remote}\`"`), { kind: 'remote', src: remote });
assert.deepEqual(bareMessageImage('```\n' + remote + '\n```'), { kind: 'remote', src: remote });
assert.deepEqual(bareMessageImage(`"${local}"`), {
  kind: 'local',
  src: `/api/local-images?path=${encodeURIComponent(local)}`,
});
assert.deepEqual(bareMessageImage(`\`${local}\``), {
  kind: 'local',
  src: `/api/local-images?path=${encodeURIComponent(local)}`,
});
const spaced = '/tmp/My cat.JPEG';
assert.deepEqual(bareMessageImage(`"${spaced}"`), {
  kind: 'local',
  src: `/api/local-images?path=${encodeURIComponent(spaced)}`,
});

assert.equal(bareMessageImage(`see ${remote}`), null);
assert.equal(bareMessageImage(`saved ${local}`), null);
assert.equal(bareMessageImage(`"${remote}" please`), null);
assert.equal(bareMessageImage(`"look at ${remote}"`), null);
assert.equal(bareMessageImage(`\`the file is ${local}\``), null);
assert.equal(bareMessageImage(`"${remote}`), null);
assert.equal(bareMessageImage(`'${remote}"`), null);
assert.equal(bareMessageImage('"hello"'), null);
assert.equal(bareMessageImage('`not a picture`'), null);
assert.equal(bareMessageImage('"/tmp/a.svg"'), null);
assert.equal(bareMessageImage('`javascript:alert(1)`'), null);
assert.equal(bareMessageImage('"file:///tmp/cat.png"'), null);
assert.equal(bareMessageImage('```text\n' + remote + '\n```'), null);
assert.equal(bareMessageImage('https://cdn.example.com/page'), null);
assert.equal(bareMessageImage('/tmp/a.svg'), null);
assert.equal(bareMessageImage('javascript:alert(1)'), null);
assert.equal(bareMessageImage('file:///tmp/cat.png'), null);
assert.equal(bareMessageImage('data:image/png;base64,aaaa'), null);

assert.equal(preparedImageSrc('HTTPS://cdn.example.com/not-an-image'), 'https://cdn.example.com/not-an-image');
assert.equal(preparedImageSrc(local), `/api/local-images?path=${encodeURIComponent(local)}`);
assert.equal(preparedImageSrc('javascript:alert(1)'), null);
assert.equal(preparedImageSrc('data:image/png;base64,aaaa'), null);
assert.equal(preparedImageSrc('file:///tmp/cat.png'), null);
assert.equal(allowedImageKind('https://cdn.example.com/not-an-image'), 'remote');
assert.equal(allowedImageKind('javascript:alert(1)'), null);
assert.equal(allowedImageKind(`/api/local-images?path=${encodeURIComponent('/tmp/../a.png')}`), null);
assert.equal(allowedImageKind(`/api/local-images?path=${encodeURIComponent(local)}`), 'local');

const bareRemoteHtml = htmlFor(remote);
assert.match(bareRemoteHtml, /<img\b/);
assert.match(bareRemoteHtml, new RegExp(`src="${remote.replace(/[.]/g, '\\.')}"`));
assert.equal(visibleText(bareRemoteHtml), '');
assert.doesNotMatch(bareRemoteHtml, /<a\b/);

const bareLocalHtml = htmlFor(local);
assert.match(bareLocalHtml, /<img\b/);
assert.match(bareLocalHtml, /src="\/api\/local-images\?path=/);
assert.match(bareLocalHtml, new RegExp(encodeURIComponent(local).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
assert.equal(visibleText(bareLocalHtml), '');
assert.doesNotMatch(bareLocalHtml, /<a\b/);

assert.deepEqual(splitMessageImages(`look at ${remote} now`), [
  { kind: 'text', value: 'look at ' },
  { kind: 'image', image: { kind: 'remote', src: remote } },
  { kind: 'text', value: ' now' },
]);
assert.deepEqual(splitMessageImages(`the picture is at ${local} today`), [
  { kind: 'text', value: 'the picture is at ' },
  {
    kind: 'image',
    image: { kind: 'local', src: `/api/local-images?path=${encodeURIComponent(local)}` },
  },
  { kind: 'text', value: ' today' },
]);
assert.deepEqual(splitMessageImages(`see "${remote}" please`), [
  { kind: 'text', value: 'see ' },
  { kind: 'image', image: { kind: 'remote', src: remote } },
  { kind: 'text', value: ' please' },
]);
assert.deepEqual(splitMessageImages('just a sentence about cats'), [
  { kind: 'text', value: 'just a sentence about cats' },
]);
assert.equal(
  splitMessageImages('see https://cdn.example.com/page today').some((part) => part.kind === 'image'),
  false,
);

const proseHtml = htmlFor(`look at ${remote} now`);
assert.match(proseHtml, /<img\b/);
assert.match(proseHtml, new RegExp(`src="${remote.replace(/[.]/g, '\\.')}"`));
assert.match(visibleText(proseHtml), /look at/);
assert.match(visibleText(proseHtml), /now/);
assert.doesNotMatch(proseHtml, /<a\b/);

const queryHtml = htmlFor(queried);
assert.match(queryHtml, /<img\b/);
assert.match(queryHtml, /w=200/);
assert.match(queryHtml, /h=3/);
assert.equal(visibleText(queryHtml), '');
assert.doesNotMatch(queryHtml, /<a\b/);

const quotedHtml = htmlFor(`"${remote}"`);
assert.match(quotedHtml, /<img\b/);
assert.match(quotedHtml, new RegExp(`src="${remote.replace(/[.]/g, '\\.')}"`));
assert.equal(visibleText(quotedHtml), '');

const tickedLocalHtml = htmlFor(`\`${local}\``);
assert.match(tickedLocalHtml, /<img\b/);
assert.match(tickedLocalHtml, /src="\/api\/local-images\?path=/);
assert.equal(visibleText(tickedLocalHtml), '');

const sentenceHtml = htmlFor(`the picture is at ${local} today`);
assert.match(sentenceHtml, /<img\b/);
assert.match(sentenceHtml, /src="\/api\/local-images\?path=/);
assert.match(sentenceHtml, new RegExp(encodeURIComponent(local).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
assert.match(visibleText(sentenceHtml), /the picture is at/);
assert.match(visibleText(sentenceHtml), /today/);
assert.doesNotMatch(visibleText(sentenceHtml), /\/home\/ada\/Pictures\/cat\.png/);

const plainHtml = htmlFor('just a sentence about cats');
assert.doesNotMatch(plainHtml, /<img\b/);
assert.match(visibleText(plainHtml), /just a sentence about cats/);

const pageHtml = htmlFor('see https://cdn.example.com/page today');
assert.doesNotMatch(pageHtml, /<img\b/);
assert.match(pageHtml, /<a\b/);
assert.match(visibleText(pageHtml), /see/);
assert.match(visibleText(pageHtml), /today/);
assert.match(visibleText(pageHtml), /https:\/\/cdn\.example\.com\/page/);

const quotedSentence = htmlFor(`"${remote}" please`);
assert.match(quotedSentence, /<img\b/);
assert.match(quotedSentence, new RegExp(`src="${remote.replace(/[.]/g, '\\.')}"`));
assert.match(visibleText(quotedSentence), /please/);
assert.doesNotMatch(visibleText(quotedSentence), /cdn\.example\.com/);

const tickedSentence = htmlFor(`saved \`${local}\` already`);
assert.match(tickedSentence, /<img\b/);
assert.match(tickedSentence, /src="\/api\/local-images\?path=/);
assert.match(visibleText(tickedSentence), /saved/);
assert.match(visibleText(tickedSentence), /already/);

const querySentence = htmlFor(`width ${queried} here`);
assert.match(querySentence, /<img\b/);
assert.match(querySentence, /w=200/);
assert.match(querySentence, /h=3/);
assert.match(visibleText(querySentence), /width/);
assert.match(visibleText(querySentence), /here/);
assert.doesNotMatch(querySentence, /<a\b/);

const spacedSentence = htmlFor('file is "/tmp/My cat.JPEG" today');
assert.match(spacedSentence, /<img\b/);
assert.match(spacedSentence, /My%20cat\.JPEG/);
assert.match(visibleText(spacedSentence), /file is/);
assert.match(visibleText(spacedSentence), /today/);

const twoHtml = htmlFor(`one ${remote} and ${local} end`);
assert.equal((twoHtml.match(/<img\b/g) ?? []).length, 2);
assert.match(visibleText(twoHtml), /one/);
assert.match(visibleText(twoHtml), /and/);
assert.match(visibleText(twoHtml), /end/);

const labeledHtml = htmlFor(`see [the shot](${remote}) here`);
assert.match(labeledHtml, /<img\b/);
assert.match(visibleText(labeledHtml), /see/);
assert.match(visibleText(labeledHtml), /the shot/);
assert.match(visibleText(labeledHtml), /here/);

const pageLink = htmlFor('see [the page](https://cdn.example.com/page) here');
assert.doesNotMatch(pageLink, /<img\b/);
assert.match(pageLink, /<a\b/);
assert.match(visibleText(pageLink), /the page/);

const angledHtml = htmlFor(`see <${remote}> here`);
assert.match(angledHtml, /<img\b/);
assert.match(visibleText(angledHtml), /see/);
assert.match(visibleText(angledHtml), /here/);
assert.doesNotMatch(angledHtml, /<a\b/);

const markdownRemote = htmlFor('![cat](https://cdn.example.com/not-an-image)');
assert.equal((markdownRemote.match(/<img\b/g) ?? []).length, 1);
assert.match(markdownRemote, /src="https:\/\/cdn\.example\.com\/not-an-image"/);
assert.match(markdownRemote, /alt="cat"/);

const markdownLocal = htmlFor(`![shot](${local})`);
assert.equal((markdownLocal.match(/<img\b/g) ?? []).length, 1);
assert.match(markdownLocal, /src="\/api\/local-images\?path=/);
assert.equal(visibleText(markdownLocal), '');

const onlyFence = htmlFor('```\n' + remote + '\n```');
assert.match(onlyFence, /<img\b/);
assert.equal(visibleText(onlyFence), '');

for (const blocked of [
  '![x](javascript:alert(1))',
  '![x](data:image/png;base64,aaaa)',
  '![x](file:///tmp/cat.png)',
  '![x](/tmp/../cat.png)',
  '![x](/tmp/cat.svg)',
]) {
  const html = htmlFor(blocked);
  assert.doesNotMatch(html, /<img\b/, blocked);
  assert.doesNotMatch(html, /javascript:/i, blocked);
  assert.doesNotMatch(html, /data:image/i, blocked);
  assert.doesNotMatch(html, /file:/i, blocked);
}

const svgRemote = htmlFor('https://cdn.example.com/icon.svg');
assert.match(svgRemote, /<img\b/);
assert.match(svgRemote, /src="https:\/\/cdn\.example\.com\/icon\.svg"/);

const svgLocal = htmlFor('/tmp/icon.svg');
assert.doesNotMatch(svgLocal, /<img\b/);
assert.match(visibleText(svgLocal), /\/tmp\/icon\.svg/);

const svgSentence = htmlFor('icon https://cdn.example.com/icon.svg here');
assert.match(svgSentence, /<img\b/);
assert.match(svgSentence, /src="https:\/\/cdn\.example\.com\/icon\.svg"/);
assert.match(visibleText(svgSentence), /icon/);
assert.match(visibleText(svgSentence), /here/);

const svgLocalSentence = htmlFor('not a picture /tmp/icon.svg here');
assert.doesNotMatch(svgLocalSentence, /<img\b/);
assert.match(visibleText(svgLocalSentence), /\/tmp\/icon\.svg/);
assert.match(visibleText(svgLocalSentence), /not a picture/);

for (const blockedSentence of [
  'see javascript:alert(1) now',
  'see data:image/png;base64,aaaa now',
  'see file:///tmp/cat.png now',
  'see /tmp/../cat.png now',
  'see https://cdn.example.com/a.png.txt now',
]) {
  const html = htmlFor(blockedSentence);
  assert.doesNotMatch(html, /<img\b/, blockedSentence);
  assert.match(visibleText(html), /see/, blockedSentence);
  assert.match(visibleText(html), /now/, blockedSentence);
}

const fenced = htmlFor('before\n```\n' + remote + '\n```\nafter');
assert.doesNotMatch(fenced, /<img\b/);
assert.match(visibleText(fenced), /before/);
assert.match(visibleText(fenced), /after/);
assert.match(visibleText(fenced), new RegExp(remote.replace(/[.]/g, '\\.')));

const stored = `look at ${remote} please`;
htmlFor(stored);
assert.equal(stored, `look at ${remote} please`);

// Watcher transcript header: bare full path with spaces in the
// filename, on its own line inside a longer message, renders.
const watcherHeader = htmlFor(
  'Meeting transcript from 1 screenshot(s):\n' +
    '/Users/yultao/Taobots/taobot_watcher/screenshots/Screenshot 2026-12-21 at 10.00.00 AM.png\n\n' +
    'Alice: hello',
);
assert.match(watcherHeader, /<img\b/);
assert.match(watcherHeader, /local-images/);
assert.match(visibleText(watcherHeader), /Alice: hello/);

console.log('test-message-image: ok');
