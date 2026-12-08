import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { after, before, test } from 'node:test';
import { cp, mkdir, mkdtemp, readFile, readdir, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const source = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let scratch;
let app;
let server;
const env = { ...process.env };
for (const name of ['HERMETIQ_TELEMETRY_ENABLED', 'HERMETIQ_M2M_CLIENT_ID', 'HERMETIQ_M2M_CLIENT_SECRET']) delete env[name];

before(async () => {
  scratch = await mkdtemp(path.join(os.tmpdir(), 'hermetiq-vercel-template-test-'));
  app = path.join(scratch, 'app');
  await mkdir(app);
  for (const name of ['MODULE.bazel', 'MODULE.bazel.lock', '.bazelversion', 'BUILD.bazel', 'release_gate.bzl', 'release-state.txt', 'src', 'scripts', 'package.json']) {
    await cp(path.join(source, name), path.join(app, name), { recursive: true });
  }
  await symlink(path.join(source, 'node_modules'), path.join(app, 'node_modules'), 'dir');
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  // Keep this exact scratch directory for inspection; no broad cleanup runs.
  console.log(`Synthetic fixture retained: ${scratch}`);
});

function build(extra = {}) {
  return spawnSync(process.execPath, ['scripts/build.mjs'], {
    cwd: app,
    env: { ...env, ...extra },
    encoding: 'utf8',
    timeout: 180_000,
    maxBuffer: 4 * 1024 * 1024,
  });
}
function transcript(result) { return `${result.stdout}\n${result.stderr}`; }

function events(text) { return text.trim().split('\n').map((line) => JSON.parse(line)); }

test('the real Bazel gate/build produces and serves only declared assets; a failing gate blocks a new deployment', { timeout: 360_000 }, async () => {
  const buildSource = await readFile(path.join(app, 'scripts/build.mjs'), 'utf8');
  for (const option of ['--nosystem_rc', '--nohome_rc', '--noworkspace_rc']) assert.ok(buildSource.includes(option));
  const success = build();
  assert.equal(success.status, 0, transcript(success));
  assert.match(success.stdout, /Hermetiq reporting disabled/);
  assert.deepEqual((await readdir(path.join(app, 'dist'))).sort(), ['index.html', 'styles.css']);
  for (const asset of ['index.html', 'styles.css']) {
    assert.equal(await readFile(path.join(app, 'dist', asset), 'utf8'), await readFile(path.join(app, 'src', asset), 'utf8'));
  }
  const testEvents = events(await readFile(path.join(app, '.artifacts/test.bep.json'), 'utf8'));
  assert.ok(testEvents.some((event) => event.testSummary?.overallStatus === 'PASSED'), 'actual BEP must contain a passing test result');
  const buildEvents = events(await readFile(path.join(app, '.artifacts/build.bep.json'), 'utf8'));
  assert.ok(buildEvents.some((event) => event.finished?.overallSuccess === true), 'actual BEP must finish successfully');

  server = createServer(async (request, response) => {
    const asset = request.url === '/' ? 'index.html' : request.url === '/styles.css' ? 'styles.css' : null;
    if (!asset) { response.writeHead(404).end(); return; }
    response.setHeader('content-type', asset.endsWith('.css') ? 'text/css' : 'text/html');
    response.end(await readFile(path.join(app, 'dist', asset)));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  assert.match(await (await fetch(base)).text(), /This site was built from declared Bazel inputs/);
  assert.match(await (await fetch(`${base}/styles.css`)).text(), /:focus-visible/);
  assert.equal((await fetch(`${base}/.artifacts/test.bep.json`)).status, 404);

  const oldOutput = await readFile(path.join(app, 'dist/index.html'), 'utf8');
  await writeFile(path.join(app, 'release-state.txt'), 'blocked\n');
  await writeFile(path.join(app, 'src/index.html'), oldOutput.replace('A small build.', 'This unapproved change must not deploy.'));
  const failure = build();
  assert.notEqual(failure.status, 0, transcript(failure));
  assert.match(transcript(failure), /Release blocked/);
  assert.equal(await readFile(path.join(app, 'dist/index.html'), 'utf8'), oldOutput);
  const failedEvents = events(await readFile(path.join(app, '.artifacts/test.bep.json'), 'utf8'));
  assert.ok(failedEvents.some((event) => event.testSummary?.overallStatus === 'FAILED'), 'actual BEP must contain the failing test outcome');
  await writeFile(path.join(app, 'release-state.txt'), 'ready\n');
  const recovery = build();
  assert.equal(recovery.status, 0, transcript(recovery));
  assert.match(await readFile(path.join(app, 'dist/index.html'), 'utf8'), /This unapproved change must not deploy/);
});

test('requested reporting fails before Bazel if generated configuration is missing', () => {
  const result = build({ HERMETIQ_TELEMETRY_ENABLED: 'true' });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /copy your project-generated Quickstart Bazel configuration/);
  assert.doesNotMatch(transcript(result), /Analyzing:|Loading:/);
});

test('requested reporting requires the real helper and both build-only secrets', async () => {
  await writeFile(path.join(app, '.bazelrc.hermetiq'), '# synthetic setup fixture, never loaded\n');
  const missingHelper = build({ HERMETIQ_TELEMETRY_ENABLED: 'true' });
  assert.notEqual(missingHelper.status, 0);
  assert.match(missingHelper.stderr, /download your project-generated credential helper/);
  await mkdir(path.join(app, 'tools'));
  await writeFile(path.join(app, 'tools/hermetiq-credential-helper'), '#!/bin/sh\nexit 99\n', { mode: 0o755 });
  const missingMetadata = build({ HERMETIQ_TELEMETRY_ENABLED: 'true' });
  assert.notEqual(missingMetadata.status, 0);
  assert.match(missingMetadata.stderr, /download your project-generated build metadata script/);
  await writeFile(path.join(app, 'tools/set-build-metadata.py'), '#!/usr/bin/env python3\nraise SystemExit(99)\n', { mode: 0o755 });
  const missingSecret = build({ HERMETIQ_TELEMETRY_ENABLED: 'true' });
  assert.notEqual(missingSecret.status, 0);
  assert.match(missingSecret.stderr, /configure both Hermetiq M2M credentials/);
  assert.doesNotMatch(transcript(missingSecret), /Analyzing:|Loading:/);
});

test('invalid reporting switches fail before a build', () => {
  const result = build({ HERMETIQ_TELEMETRY_ENABLED: 'yes' });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /must be true, false, or unset/);
});
