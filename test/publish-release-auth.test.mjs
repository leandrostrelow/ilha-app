import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, writeFile, readFile, chmod, access, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../scripts/publish-release.mjs', import.meta.url));
const sha = 'a'.repeat(40);
const deploymentId = 'dpl_SYNTHETIC';
const project = 'prj_MUb9rh43OwQGAKYmnNzcWMsksagx';
const team = 'team_haAWLhBkXXQTkFqaQx150ARq';
const checkNames = ['Lint, tipos, testes e build', 'Migrations em Postgres real e pgTAP', 'Publicação consistente'];
const checks = checkNames.map((name, index) => ({ id: index + 1, name, app: { slug: 'github-actions' }, status: 'completed', conclusion: 'success' }));
const deployment = {
  projectId: project, target: 'production', readyState: 'READY', source: 'git',
  meta: { githubCommitSha: sha, githubCommitRef: 'main', githubRepo: 'ilha-app', githubOrg: 'leandrostrelow' }
};

// The subprocess receives only a fixture PATH and no credentials. Both CLIs are
// local executables; an unexpected HTTP call is blocked before the script loads.
const fakeCli = String.raw`#!${process.execPath}
const fs = require('node:fs');
const path = require('node:path');
const name = path.basename(process.argv[1]);
const args = process.argv.slice(2);
const fixture = JSON.parse(fs.readFileSync(process.env.PUBLISH_TEST_FIXTURE, 'utf8'));
const call = { name, args, project: process.env.VERCEL_PROJECT_ID, team: process.env.VERCEL_ORG_ID };
if (args.includes('--input')) {
  call.inputPath = args[args.indexOf('--input') + 1];
  call.body = JSON.parse(fs.readFileSync(call.inputPath, 'utf8'));
}
fs.appendFileSync(process.env.PUBLISH_TEST_CALLS, JSON.stringify(call) + '\n');
function fail(message) { console.error(message); process.exit(1); }
if (name === 'gh') {
  if (fixture.ghError) fail('HTTP 403: synthetic-private-cli-detail');
  const route = args.find(arg => arg.startsWith('repos/')) || '';
  if (route.includes('git/ref/heads/main')) {
    if (fixture.invalidJson === 'main') { console.log('synthetic-private-json-detail'); process.exit(0); }
    console.log(JSON.stringify({ object: { sha: fixture.mainSha } }));
  } else if (route.includes('/check-runs?')) {
    if (fixture.invalidJson === 'checks') { console.log('synthetic-private-json-detail'); process.exit(0); }
    console.log(JSON.stringify({ check_runs: fixture.checks }));
  } else fail('Unexpected synthetic GitHub route');
} else if (name === 'pnpm') {
  const command = args[2], route = args[3] || '';
  if (command === 'promote') {
    if (fixture.promoteError) fail('Synthetic promotion failure');
    console.log('{}');
  } else if (command === 'api' && route.startsWith('/v13/deployments/')) {
    console.log(JSON.stringify(fixture.deployment));
  } else if (command === 'api' && args.includes('PATCH')) {
    console.log('{}');
  } else if (command === 'api' && route.startsWith('/v4/aliases/')) {
    console.log(JSON.stringify({ deploymentId: fixture.aliasId }));
  } else if (command === 'api' && route.startsWith('/v9/projects/')) {
    console.log(JSON.stringify({ autoAssignCustomDomains: fixture.autoAssign }));
  } else fail('Unexpected synthetic Vercel command');
} else fail('Unexpected fixture executable');
`;

async function publishFixture(overrides = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ilha-publish-test-'));
  try {
    const fixture = { deployment, mainSha: sha, checks, aliasId: deploymentId, autoAssign: false, ...overrides };
    const fixturePath = path.join(dir, 'fixture.json');
    const callsPath = path.join(dir, 'calls.jsonl');
    const networkGuard = path.join(dir, 'block-network.cjs');
    await writeFile(fixturePath, JSON.stringify(fixture));
    await writeFile(callsPath, '');
    await writeFile(networkGuard, `const block = () => { throw new Error('Network is forbidden in publication fixtures'); }; globalThis.fetch = block; for (const name of ['node:http', 'node:https']) { const mod = require(name); mod.request = block; mod.get = block; }`);
    for (const name of overrides.missingGh ? ['pnpm'] : ['gh', 'pnpm']) {
      const executable = path.join(dir, name);
      await writeFile(executable, fakeCli);
      await chmod(executable, 0o755);
    }
    const result = spawnSync(process.execPath, ['--require', networkGuard, script, deploymentId, sha, '--confirm'], {
      cwd: dir, encoding: 'utf8', timeout: 15_000,
      env: { PATH: dir, TMPDIR: dir, PUBLISH_TEST_FIXTURE: fixturePath, PUBLISH_TEST_CALLS: callsPath }
    });
    const calls = (await readFile(callsPath, 'utf8')).trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
    for (const call of calls.filter(call => call.inputPath)) {
      await assert.rejects(access(call.inputPath), { code: 'ENOENT' }, 'the temporary settings file must be removed');
    }
    assert.equal(result.error, undefined);
    return { ...result, calls, output: result.stdout + result.stderr };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

function promotionCalls(result) {
  return result.calls.filter(call => call.name === 'pnpm' && call.args[2] === 'promote');
}

function patchCalls(result) {
  return result.calls.filter(call => call.name === 'pnpm' && call.args.includes('PATCH'));
}

test('authenticated publication verifies Git main and CI before promotion, then restores manual domains', async () => {
  const result = await publishFixture();
  assert.equal(result.status, 0, result.output);
  const github = result.calls.filter(call => call.name === 'gh');
  assert.equal(github.length, 2);
  for (const call of github) {
    assert.equal(call.args[0], 'api');
    assert.equal(call.args[call.args.indexOf('--hostname') + 1], 'github.com');
    assert.equal(call.args[call.args.indexOf('--method') + 1], 'GET');
    assert.ok(call.args.includes('Accept: application/vnd.github+json'));
    assert.ok(call.args.includes('X-GitHub-Api-Version: 2022-11-28'));
    assert.equal(call.args.some(arg => /token|authorization/i.test(arg)), false);
  }
  assert.ok(github[0].args.includes('repos/leandrostrelow/ilha-app/git/ref/heads/main'));
  assert.ok(github[1].args.includes(`repos/leandrostrelow/ilha-app/commits/${sha}/check-runs?per_page=100`));
  assert.equal(promotionCalls(result).length, 1);
  assert.ok(result.calls.indexOf(promotionCalls(result)[0]) > result.calls.indexOf(github[1]));
  const patches = patchCalls(result);
  assert.equal(patches.length, 1);
  assert.deepEqual(patches[0].body, { autoAssignCustomDomains: false });
  assert.ok(result.calls.indexOf(patches[0]) > result.calls.indexOf(promotionCalls(result)[0]));
  for (const call of result.calls.filter(call => call.name === 'pnpm')) {
    assert.equal(call.project, project);
    assert.equal(call.team, team);
    assert.ok(call.args.includes('--scope'));
    assert.ok(call.args.includes('leandrostrelow'));
  }
  assert.match(result.output, /https:\/\/app\.ilhatenis\.com/);
  assert.match(result.output, /Publicação automática permanece desativada/);
});

for (const [label, fixture] of [
  ['CLI returns HTTP 403', { ghError: true }],
  ['CLI is unavailable', { missingGh: true }],
  ['main response is not JSON', { invalidJson: 'main' }],
  ['check-runs response is not JSON', { invalidJson: 'checks' }]
]) {
  test(`publication fails closed when GitHub ${label}`, async () => {
    const result = await publishFixture(fixture);
    assert.notEqual(result.status, 0);
    assert.match(result.output, /GitHub/);
    assert.equal(promotionCalls(result).length, 0);
    assert.equal(patchCalls(result).length, 0);
    assert.doesNotMatch(result.output, /synthetic-private-(?:cli|json)-detail/);
    assert.doesNotMatch(result.output, /Network is forbidden/);
  });
}

test('a different current main SHA blocks publication before reading checks or promoting', async () => {
  const result = await publishFixture({ mainSha: 'b'.repeat(40) });
  assert.notEqual(result.status, 0);
  assert.match(result.output, /main mudou/);
  assert.equal(result.calls.filter(call => call.name === 'gh').length, 1);
  assert.equal(promotionCalls(result).length, 0);
});

for (const [label, changed] of [
  ['failed', { status: 'completed', conclusion: 'failure' }],
  ['pending', { status: 'in_progress', conclusion: null }],
  ['from a different app', { app: { slug: 'untrusted-app' } }]
]) {
  test(`a required check that is ${label} blocks publication`, async () => {
    const result = await publishFixture({ checks: checks.map((check, index) => index === 1 ? { ...check, ...changed } : check) });
    assert.notEqual(result.status, 0);
    assert.match(result.output, /Verificação pendente ou reprovada/);
    assert.equal(promotionCalls(result).length, 0);
  });
}

test('an older successful check cannot hide a newer failed run', async () => {
  const result = await publishFixture({ checks: [...checks, { ...checks[0], id: 99, conclusion: 'failure' }] });
  assert.notEqual(result.status, 0);
  assert.equal(promotionCalls(result).length, 0);
});

for (const [label, changed] of [
  ['another project', { projectId: 'prj_OTHER' }],
  ['a preview', { target: 'preview' }],
  ['an unfinished build', { readyState: 'BUILDING' }],
  ['a CLI build', { source: 'cli' }],
  ['another SHA', { meta: { ...deployment.meta, githubCommitSha: 'b'.repeat(40) } }],
  ['another branch', { meta: { ...deployment.meta, githubCommitRef: 'feature' } }],
  ['another repository', { meta: { ...deployment.meta, githubRepo: 'other-app' } }],
  ['another owner', { meta: { ...deployment.meta, githubOrg: 'other-owner' } }]
]) {
  test(`deployment guard rejects ${label} before GitHub or promotion`, async () => {
    const result = await publishFixture({ deployment: { ...deployment, ...changed } });
    assert.notEqual(result.status, 0);
    assert.match(result.output, /build Git pronto da main/);
    assert.equal(result.calls.filter(call => call.name === 'gh').length, 0);
    assert.equal(promotionCalls(result).length, 0);
  });
}

test('a failed promotion still restores manual domain assignment', async () => {
  const result = await publishFixture({ promoteError: true });
  assert.notEqual(result.status, 0);
  assert.equal(promotionCalls(result).length, 1);
  assert.equal(patchCalls(result).length, 1);
  assert.deepEqual(patchCalls(result)[0].body, { autoAssignCustomDomains: false });
  assert.ok(result.calls.indexOf(patchCalls(result)[0]) > result.calls.indexOf(promotionCalls(result)[0]));
  assert.doesNotMatch(result.stdout, /Publicado/);
});

for (const [label, fixture] of [
  ['the official alias points elsewhere', { aliasId: 'dpl_OTHER' }],
  ['automatic assignment is still enabled', { autoAssign: true }]
]) {
  test(`publication is not reported successful when ${label}`, async () => {
    const result = await publishFixture(fixture);
    assert.notEqual(result.status, 0);
    assert.equal(patchCalls(result).length, 1);
    assert.match(result.output, /conferência final não passou/);
    assert.doesNotMatch(result.stdout, /Publicado/);
  });
}
