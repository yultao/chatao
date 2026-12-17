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

const proseHtml = htmlFor(`look at ${remote}`);
assert.doesNotMatch(proseHtml, /<img\b/);
assert.match(proseHtml, /<a\b/);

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
assert.doesNotMatch(sentenceHtml, /<img\b/);
assert.match(sentenceHtml, /\/home\/ada\/Pictures\/cat\.png/);

const markdownRemote = htmlFor('![cat](https://cdn.example.com/not-an-image)');
assert.match(markdownRemote, /<img\b/);
assert.match(markdownRemote, /src="https:\/\/cdn\.example\.com\/not-an-image"/);
assert.match(markdownRemote, /alt="cat"/);

const markdownLocal = htmlFor(`![shot](${local})`);
assert.match(markdownLocal, /src="\/api\/local-images\?path=/);
assert.equal(visibleText(markdownLocal), '');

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

console.log('test-message-image: ok');
