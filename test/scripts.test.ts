import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { conflictLines } from '../scripts/check-conflicts.ts';
import { decode, fileId, findHits, isNoreply, parseDenylist, scanFiles } from '../scripts/check-private.ts';
import { readPin, versionInfo } from '../scripts/build-installer.ts';
import { ico } from '../scripts/icons.ts';
import { licenceText, PARTS, START } from '../scripts/package.ts';
import { cleanVersion, stampVersion } from '../scripts/stamp-version.ts';

const root = resolve(import.meta.dirname, '..');
const read = (path: string) => readFileSync(join(root, path), 'utf8');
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

describe('what a release is made of', () => {
  it('bundles a pinned Node.js 24 or newer', () => {
    const pin = readPin(read('installer/node.json'));
    assert.ok(Number(pin.version.split('.')[0]) >= 24);
    assert.throws(() => readPin(JSON.stringify({ ...pin, url: 'https://example.com/node.zip' })));
    assert.equal(versionInfo('1.2.3-beta.1'), '1.2.3.0');
  });

  it('carries no settings, credentials or data, only their examples', () => {
    for (const part of PARTS) assert.doesNotMatch(part, /(^|\/)(config\.json|\.env|data)$/, part);
    assert.ok(PARTS.includes('config.example.json') && PARTS.includes('.env.example'));
  });

  it("carries every package's licence", () => {
    const dir = temp();
    const pkg = join(dir, 'node_modules', 'some-lib');
    mkdirSync(pkg, { recursive: true });
    writeFileSync(join(pkg, 'package.json'), '{ "name": "some-lib", "version": "1.0.0", "license": "MIT" }');
    writeFileSync(join(pkg, 'LICENSE'), 'MIT licence text');
    assert.match(licenceText(join(dir, 'node_modules')), /some-lib 1\.0\.0 \(MIT\)[\s\S]*MIT licence text/);
  });

  it('starts from start.sh with Node.js 24', () => {
    assert.match(START, /-lt 24/);
    assert.match(START, /exec node server\/dist\/server\.js/);
  });

  it('has git hooks and scripts that run on Linux too', () => {
    const modes = spawnSync('git', ['ls-files', '-s', '.githooks', 'deploy/linux/install.sh', 'research/run.sh'], { cwd: root, encoding: 'utf8' }).stdout;
    for (const line of modes.trim().split('\n')) assert.match(line, /^100755 /, line);
  });
});

describe('the Windows installer', () => {
  const iss = read('installer/launch-monitor.iss');
  const tray = read('installer/LaunchMonitor.cs');

  it('installs for this user only, and needs no administrator', () => {
    assert.match(iss, /^PrivilegesRequired=lowest$/m);
    assert.match(iss, /^DefaultDirName=\{autopf\}\\Launch Monitor$/m);
  });

  it('asks for the data folder, providers and email once, and keeps them on update', () => {
    assert.match(iss, /CreateInputDirPage/);
    assert.match(iss, /CreateInputOptionPage/);
    assert.match(iss, /EmailPage\.Add\('Gmail app password:', True\)/, 'the password is typed into a password box');
    assert.match(iss, /if not HasConfig then\s+WriteConfig;/);
    assert.match(iss, /if not HasEnv then\s+WriteEnv;/);
  });

  it('never deletes settings or data on uninstall', () => {
    const block = /\[UninstallDelete\]([\s\S]*?)\n\[/.exec(iss)![1]!;
    const lines = block.split(/\r?\n/).filter((l) => /^Type:/.test(l));
    assert.deepEqual(lines, ['Type: files; Name: "{localappdata}\\Launch Monitor\\server.log"']);
  });

  it('can start with Windows, in the background', () => {
    assert.match(iss, /CurrentVersion\\Run.*--background.*Tasks: startup/);
  });

  it('has a tray program that runs the server with its settings and quits on request', () => {
    assert.match(tray, /--quit/);
    assert.match(tray, /EnvironmentVariables\["LAUNCH_MONITOR_HOME"\] = settingsDir/);
    assert.match(tray, /EnvironmentVariables\["LAUNCH_MONITOR_PARENT"\] = "stdin"/);
  });
});

describe('the icon', () => {
  it('is a valid .ico with every size asked for', () => {
    const file = ico([16, 32, 256]);
    assert.equal(file.readUInt16LE(2), 1);
    assert.equal(file.readUInt16LE(4), 3);
    assert.equal(file.readUInt8(6 + 32), 0, '256 is written as 0');
    const last = 6 + 32;
    assert.equal(file.readUInt32LE(last + 8) + file.readUInt32LE(last + 12), file.length);
  });
});

describe('the repository setup', () => {
  it('releases the files the workflows build, and commits nothing to master', () => {
    const config = JSON.parse(read('.releaserc.json')) as { branches: string[]; plugins: [string, { assets?: { path: string }[] }][] };
    assert.deepEqual(config.branches, ['master']);
    const names = config.plugins.map((p) => p[0]);
    assert.ok(!names.includes('@semantic-release/git') && !names.includes('@semantic-release/npm'));
    const assets = config.plugins.find((p) => p[0] === '@semantic-release/github')![1].assets!.map((a) => a.path);
    assert.deepEqual(assets, ['release-assets/launch-monitor-setup-*.exe', 'release-assets/launch-monitor-v*.tar.gz', 'release-assets/SHA256SUMS']);
  });

  it('pins every action to a commit, and semantic-release to versions', () => {
    for (const file of ['ci.yml', 'codeql.yml', 'installer.yml', 'release.yml']) {
      for (const m of read(`.github/workflows/${file}`).matchAll(/uses: ([^\s]+)/g)) {
        if (m[1]!.startsWith('./')) continue;
        assert.match(m[1]!, /@[0-9a-f]{40}$/, `${file}: ${m[1]}`);
      }
    }
    const tools = JSON.parse(read('.github/release-tools/package.json')) as { dependencies: Record<string, string> };
    for (const [name, version] of Object.entries(tools.dependencies)) assert.match(version, /^\d+\.\d+\.\d+$/, name);
  });

  it('ignores personal files but keeps the examples', () => {
    const ignored = (path: string) => spawnSync('git', ['check-ignore', '-q', '--no-index', path], { cwd: root }).status === 0;
    for (const path of ['CLAUDE.local.md', 'config.json', '.env', 'data/x.json', 'research/research.log']) assert.ok(ignored(path), path);
    for (const path of ['config.example.json', '.env.example']) assert.ok(!ignored(path), path);
  });

  it('builds a Docker image on pinned bases that runs as an unprivileged user', () => {
    const dockerfile = read('Dockerfile');
    const bases = [...dockerfile.matchAll(/^FROM (?:--platform=\S+ )?(\S+)/gm)].map((m) => m[1]!);
    assert.equal(bases.length, 2);
    for (const base of bases) assert.match(base, /^node:24[\w.-]*@sha256:[0-9a-f]{64}$/, base);
    assert.match(dockerfile, /^USER node$/m);
    assert.match(dockerfile, /LAUNCH_MONITOR_BIND=container/);
    // Loopback only on the host: never a bare port, which Docker publishes on every address.
    assert.match(read('compose.yaml'), /- "127\.0\.0\.1:8790:8790"/);
  });

  it('keeps settings, secrets, data and private notes out of the Docker build', () => {
    const ignore = read('.dockerignore').split(/\r?\n/);
    for (const entry of ['.git', 'config.json', '.env', '.env.*', 'data', '*.local.md', '**/node_modules']) assert.ok(ignore.includes(entry), entry);
    assert.ok(ignore.includes('!.env.example'));
  });
});

