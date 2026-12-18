import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { conflictLines } from '../scripts/check-conflicts.ts';
import { decode, fileId, findHits, isNoreply, parseDenylist, scanFiles } from '../scripts/check-private.ts';
import { cleanVersion, stampVersion } from '../scripts/stamp-version.ts';

const root = resolve(import.meta.dirname, '..');
const temp = () => mkdtempSync(join(tmpdir(), 'launch-monitor-scripts-'));
function privateCheck(text: string): number {
  return spawnSync(process.execPath, [join(root, 'scripts/check-private.ts'), '--stdin'], { input: text }).status!;
}

describe('the privacy check', () => {
  // Put together here, so this file passes the check itself.
  const at = '@';
  it('refuses home folders, private addresses, email addresses and Google credentials', () => {
    for (const text of [
      ['C:', 'Users', 'somebody', 'Notes'].join('\\'),
      ['', 'home', 'somebody', 'notes'].join('/'),
      ['100', '101', '102', '103'].join('.'),
      ['192', '168', '1', '20'].join('.'),
      `someone${at}mail-provider.net`,
      ['box', 'tail1234', 'ts', 'net'].join('.'),
      ['GOCSPX', 'abcdefghijklmnopqrstuvwx'].join('-'),
      ['ya29', 'a0AfB_byC1234567890abcdefghij'].join('.'),
      ['1', '', '0gAbCdEfGhIjKlMnOpQrStUvWxYz'].join('/'),
      `123456789012-${'abcdefghijklmnopqrstuvwxyz012345'}.apps.googleusercontent.com`,
    ]) {
      assert.notEqual(privateCheck(`see ${text} for more`), 0, text);
    }
  });

  it('allows the invented ones the documentation uses', () => {
    assert.equal(privateCheck(`C:\\Users\\you\\OneDrive\\Notes 100.64.0.10 127.0.0.1 me${at}example.com YOUR_CLIENT_ID.apps.googleusercontent.com`), 0);
  });

  it('is not fooled by spelling: case, full-width letters, invisible characters', () => {
    const zw = '\u200B';
    const word = 'my-laptop';
    const list = { deny: [word], allow: [] };
    for (const text of [
      `see ${word.slice(0, 3)}${zw}${word.slice(3)}`,
      `see ${word.slice(0, 3)}\u00AD${word.slice(3)}`,
      `see ${word.slice(0, 3)}\uFEFF${word.slice(3)}`,
      'see ' + [...word].map((c) => (/[a-z]/.test(c) ? String.fromCodePoint(c.charCodeAt(0) + 0xfee0) : c)).join(''),
      `see ${word.toUpperCase()}`,
      // Invisible characters that are not format characters: combining marks, variation selectors, fillers.
      ...['\u0301', '\uFE0F', '\u034F', '\u3164', '\u2800', '\u17B4', '\u180B'].map((c) => `see ${[...word].join(c)}`),
    ]) {
      assert.equal(findHits(text, list, 'x').length, 1, text);
    }
    for (const text of [
      ['C:', 'USERS', 'somebody'].join('\\'),
      ['c:', 'users', 'somebody'].join('\\'),
      ['', 'HOME', 'somebody'].join('/'),
      `someone\uFF20mail-provider.net`,
      `someone${at}mail\u200B-provider.net`,
      `someone${at}mail-provider.NET`,
      `noreply${at}some-company.com`,
      ['\uFF11\uFF10\uFF10', '101', '102', '103'].join('.'),
    ]) {
      assert.notEqual(privateCheck(`see ${text} for more`), 0, text);
    }
  });

  it('refuses every private address range, but not public ones or the documentation address', () => {
    for (const ip of [['10', '1', '2', '3'], ['10', '255', '0', '1'], ['172', '16', '0', '1'], ['172', '31', '9', '9'], ['192', '168', '0', '1'], ['100', '64', '0', '11'], ['10', '0', '0', '1/32']]) {
      assert.notEqual(privateCheck(`host ${ip.join('.')}`), 0, ip.join('.'));
    }
    for (const v6 of [['fd7a', '115c', 'a1e0', 'ab12::1'].join(':'), ['FD7A', '115C', 'A1E0::1'].join(':'), ['fc00', '1234::5'].join(':')]) {
      assert.notEqual(privateCheck(`host ${v6}`), 0, v6);
    }
    // A real network written with its mask is someone's own; only the ranges themselves are examples.
    for (const net of [['192', '168', '50', '0/24'].join('.'), ['10', '20', '0', '0/16'].join('.'), ['fd12', '3456', '789a::/48'].join(':')]) {
      assert.notEqual(privateCheck(`net ${net}`), 0, net);
    }
    for (const ip of ['172.15.0.1', '172.32.0.1', '11.1.2.3', '1.10.2.3', '8.8.8.8', '127.0.0.1', '100.64.0.10', '10.0.0.0/8', '100.64.0.0/10', ['fd7a', '115c', 'a1e0::/48'].join(':'), 'version 10.2.3']) {
      assert.equal(privateCheck(`host ${ip}`), 0, ip);
    }
  });

  it('takes linear time on a long line', () => {
    const started = Date.now();
    assert.equal(privateCheck('a'.repeat(200_000)), 0);
    assert.ok(Date.now() - started < 5000, 'a 200 KB line took too long');
  });

  it('allows only known noreply senders', () => {
    assert.ok(isNoreply(`12345+someone${at}users.noreply.github.com`));
    assert.ok(isNoreply(`noreply${at}anthropic.com`));
    assert.ok(!isNoreply(`noreply${at}some-company.com`));
    assert.equal(privateCheck(`Co-Authored-By: Claude <noreply${at}anthropic.com>`), 0);
  });

  it('reads UTF-16 files, and files with a stray zero byte, and skips only real binaries', () => {
    const line = ['C:', 'Users', 'somebody', 'Notes'].join('\\');
    const le = Buffer.from(line, 'utf16le');
    const be = Buffer.from(le).swap16();
    assert.equal(decode(Buffer.concat([Buffer.from([0xff, 0xfe]), le])), line);
    assert.equal(decode(Buffer.concat([Buffer.from([0xfe, 0xff]), be])), line);
    assert.equal(decode(le), line, 'little-endian without a mark');
    assert.equal(decode(be), line, 'big-endian without a mark');
    assert.match(decode(Buffer.from(`text\0 ${line}`))!, /Users/);
    assert.equal(decode(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2])), null);
    assert.equal(findHits(decode(le)!, { deny: [], allow: [] }, 'x').length, 1);
  });

  it('never prints a file name that is itself the hit, or what matched', () => {
    const secret = ['somebody', 'private-host'].join('-');
    const list = { deny: [secret], allow: [] };
    const name = `notes/${secret}.md`;
    const hits = scanFiles([name, 'ok.md', 'bad.md'], (p) => Buffer.from(p === 'bad.md' ? `ip ${['192', '168', '7', '7'].join('.')}` : `mentions ${secret}`), list);
    const shown = JSON.stringify(hits);
    assert.ok(!shown.includes(secret) && !shown.includes('192.168'), shown);
    assert.ok(hits.some((h) => h.where === `${fileId(name)} (file name)`));
    assert.ok(hits.some((h) => h.where === fileId(name)), 'its content hits are labelled by the hash too');
    assert.ok(hits.some((h) => h.where === 'bad.md'));
    assert.match(fileId(name), /^file #[0-9a-f]{8}$/);
  });

  it('reads a private list, with exceptions', () => {
    const list = parseDenylist('x\n<!-- denylist:start -->\n# note\nmy-laptop\n!my-laptop-notes\n\n<!-- denylist:end -->\nafter');
    assert.deepEqual(list, { deny: ['my-laptop'], allow: ['my-laptop-notes'] });
  });
});

describe('commit messages', () => {
  const check = (text: string) => {
    const file = join(temp(), 'msg');
    writeFileSync(file, text);
    return spawnSync(process.execPath, [join(root, 'scripts/check-commit-msg.ts'), file]).status;
  };
  it('must be conventional, and link to no private conversation', () => {
    assert.equal(check('feat: add a thing\n\nWhy.\n'), 0);
    assert.notEqual(check('Added a thing\n'), 0);
    assert.notEqual(check('feat: add a thing\n\nClaude-Session: https://claude.ai/code/session_x\n'), 0);
  });
});

describe('versions', () => {
  it('come from the tag', () => {
    assert.equal(cleanVersion('v1.2.3'), '1.2.3');
    assert.throws(() => cleanVersion('latest'));
    const dir = temp();
    writeFileSync(join(dir, 'package.json'), '{\n  "version": "0.0.0"\n}\n');
    stampVersion(dir, 'v2.0.1');
    assert.equal(JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).version, '2.0.1');
  });
});

describe('the conflict-marker check', () => {
  it('finds leftover markers and nothing else', () => {
    const mark = (c: string) => c.repeat(7);
    assert.deepEqual(conflictLines(`a\n${mark('<')} HEAD\nb\n${mark('=')}\nc\n${mark('>')} branch\n`), [2, 4, 6]);
    assert.deepEqual(conflictLines('a\n==== heading ====\n---\n'), []);
  });
});
