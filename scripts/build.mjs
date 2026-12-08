import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import os from 'node:os';
import { constants } from 'node:fs';
import { access, chmod, copyFile, lstat, mkdir, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const bazelisk = path.join(root, 'node_modules/@bazel/bazelisk/bazelisk.js');
const declaredAssets = ['index.html', 'styles.css'];

async function requireFile(file, message, executable = false) {
  const info = await lstat(file).catch(() => null);
  if (!info?.isFile() || info.isSymbolicLink()) throw new Error(message);
  if (executable) await access(file, constants.X_OK).catch(() => { throw new Error(message); });
}

async function main() {
  const telemetry = process.env.HERMETIQ_TELEMETRY_ENABLED;
  if (telemetry && telemetry !== 'true' && telemetry !== 'false') {
    throw new Error('HERMETIQ_TELEMETRY_ENABLED must be true, false, or unset.');
  }
  const enabled = telemetry === 'true';
  const startup = ['--batch', '--host_jvm_args=-Xmx512m', `--output_user_root=${path.join(os.tmpdir(), `hermetiq-vercel-bazel-${createHash('sha256').update(root).digest('hex').slice(0, 16)}`)}`, '--nosystem_rc', '--nohome_rc', '--noworkspace_rc'];
  const config = [];
  if (enabled) {
    await requireFile(path.join(root, '.bazelrc.hermetiq'), 'Reporting requested: copy your project-generated Quickstart Bazel configuration to .bazelrc.hermetiq first.');
    await requireFile(path.join(root, 'tools/hermetiq-credential-helper'), 'Reporting requested: download your project-generated credential helper to tools/hermetiq-credential-helper and make it executable.', true);
    await requireFile(path.join(root, 'tools/set-build-metadata.py'), 'Reporting requested: download your project-generated build metadata script to tools/set-build-metadata.py and make it executable.', true);
    if (!process.env.HERMETIQ_M2M_CLIENT_ID || !process.env.HERMETIQ_M2M_CLIENT_SECRET) {
      throw new Error('Reporting requested: configure both Hermetiq M2M credentials in the build environment secret store. No interactive credential prompt runs during this build.');
    }
    const python = spawnSync('python3', ['--version'], { stdio: 'ignore' });
    if (python.error || python.status !== 0) throw new Error('Reporting requested: Python 3 is required by the generated Cloud helper and metadata script.');
    startup.push(`--bazelrc=${path.join(root, '.bazelrc.hermetiq')}`);
    config.push('--config=hermetiq');
  }
  await requireFile(bazelisk, 'Install the pinned build dependency first: npm ci --ignore-scripts.');
  const artifacts = path.join(root, '.artifacts');
  await mkdir(artifacts, { recursive: true });
  function bazel(args, capture = false) {
    const result = spawnSync(process.execPath, [bazelisk, ...startup, ...args], {
      cwd: root,
      env: { ...process.env },
      stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit',
      encoding: 'utf8',
      maxBuffer: 1024 * 1024,
    });
    if (result.error) throw new Error(`Bazel could not start: ${result.error.message}`);
    if (result.status !== 0) {
      throw new Error(`Bazel ${args[0]} failed; deployment output was not updated.`);
    }
    return result.stdout?.trim();
  }
  console.log(enabled ? 'Hermetiq reporting enabled for the project configured in .bazelrc.hermetiq.' : 'Hermetiq reporting disabled. Build events are saved locally only.');
  bazel(['test', '//:release_gate_test', ...config, '--test_output=errors', `--build_event_json_file=${path.join(artifacts, 'test.bep.json')}`]);
  bazel(['build', '//:site', ...config, `--build_event_json_file=${path.join(artifacts, 'build.bep.json')}`]);
  const bin = bazel(['info', 'bazel-bin'], true);
  const output = path.join(root, 'dist');
  const outputInfo = await lstat(output).catch(() => null);
  if (outputInfo && (!outputInfo.isDirectory() || outputInfo.isSymbolicLink())) {
    throw new Error('dist must be a regular directory, not a symbolic link or file.');
  }
  if (outputInfo) {
    const unexpected = (await readdir(output)).filter((name) => !declaredAssets.includes(name));
    if (unexpected.length) throw new Error('dist contains files outside this template’s declared assets; use a fresh output directory before deploying.');
    for (const asset of declaredAssets) {
      const existing = await lstat(path.join(output, asset)).catch(() => null);
      if (existing && (!existing.isFile() || existing.isSymbolicLink())) throw new Error('dist contains an unexpected asset type; use a fresh output directory before deploying.');
    }
  }
  await mkdir(output, { recursive: true });
  for (const asset of declaredAssets) {
    const destination = path.join(output, asset);
    // Bazel artifacts are read-only. Keep generated deployment copies writable
    // so a later successful build can replace them after its release gate passes.
    await chmod(destination, 0o644).catch((error) => { if (error.code !== 'ENOENT') throw error; });
    await copyFile(path.join(bin, 'site', asset), destination);
    await chmod(destination, 0o644);
  }
  console.log(`Deployment output: dist/ (${declaredAssets.join(', ')}).`);
}

main().catch((error) => {
  console.error(`Build stopped: ${error.message}`);
  process.exitCode = 1;
});
