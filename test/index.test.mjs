import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';

const root = resolve(import.meta.dirname, '..');
const pluginPath = join(root, 'src', 'index.mjs');
const oxlintBin =
  process.env.OXLINT_BIN ??
  (existsSync(join(root, 'node_modules/.bin/oxlint'))
    ? join(root, 'node_modules/.bin/oxlint')
    : 'oxlint');

function runOxlint(t, fixtures, configOverrides = {}) {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'oxlint-no-worker-secrets-')));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));

  const configPath = join(cwd, '.oxlintrc.json');
  writeFileSync(
    configPath,
    JSON.stringify({
      categories: { correctness: 'off' },
      jsPlugins: [pluginPath],
      rules: {
        'oxlint-no-worker-secrets/no-worker-secrets': 'error',
      },
      ...configOverrides,
    }),
  );

  for (const [file, source] of Object.entries(fixtures)) {
    const fullPath = join(cwd, file);
    mkdirSync(dirname(fullPath), { recursive: true });
    writeFileSync(fullPath, source);
  }

  const result = spawnSync(oxlintBin, ['-c', configPath, '-f', 'json', ...Object.keys(fixtures)], {
    cwd,
    encoding: 'utf8',
  });
  assert.ifError(result.error);
  assert.ok([0, 1].includes(result.status), result.stderr || result.stdout);
  return JSON.parse(result.stdout).diagnostics;
}

test('flags cf/config bindings.secret() calls in root config, nested configs, and helper modules', (t) => {
  const diagnostics = runOxlint(t, {
    'cloudflare.config.ts': `
      import { bindings as api } from 'cf/config';
      import * as cf from 'cf/config';
      api['secret']('NAME');
      cf.bindings.secret('NAME');
      const { secret: legacy } = api;
      legacy('NAME');
      const fn = cf.bindings.secret;
      fn('NAME');
      function local(api) { api.secret('local'); }
      // bindings.secret('not a declaration')
    `,
    'config/shared-bindings.cjs': `
      const { bindings } = require('cf/config');
      bindings.secret('TOKEN');
    `,
  });

  assert.equal(diagnostics.length, 5);
  for (const diagnostic of diagnostics) {
    assert.equal(diagnostic.code, 'oxlint-no-worker-secrets(no-worker-secrets)');
    assert.equal(diagnostic.message, 'Replace bindings.secret() with a Secrets Store binding.');
  }
});

test('flags Worker secret upload CLI commands, flags, templates, and argv arrays', (t) => {
  const diagnostics = runOxlint(t, {
    'scripts/upload.mjs': `
      runCf(['workers', 'secrets', 'update', name]);
      runCf(['workers', 'secrets', 'put', name]);
      spawn('wrangler', ['versions', 'secret', 'put', name]);
      spawn('wrangler', ['secret', 'bulk', file]);
      run(['--secrets-file', path]);
      execSync('cf workers secrets put API_KEY');
      execSync(\`wrangler versions secret put \${name}\`);
      execSync(\`cf deploy --secrets-file \${file}\`);
    `,
  });

  assert.equal(diagnostics.length, 8);
  for (const diagnostic of diagnostics) {
    assert.equal(diagnostic.code, 'oxlint-no-worker-secrets(no-worker-secrets)');
    assert.equal(diagnostic.message, 'Do not upload Worker secrets. Use Secrets Store.');
  }
});

test('allows Secrets Store bindings, local objects named bindings, and unrelated commands', (t) => {
  const diagnostics = runOxlint(t, {
    'cloudflare.config.ts': `
      import { bindings } from 'cf/config';
      bindings.secretsStoreSecret('API_KEY', {
        store_id: '0123456789abcdef0123456789abcdef',
        secret_name: 'api_key',
      });
    `,
    'src/unrelated.ts': `
      const bindings = { secret: (name: string) => name };
      bindings.secret('LOCAL_ONLY');
      // cf workers secrets put API_KEY
      runCf(['secrets-store', 'secret', 'create', name]);
      execSync('cf deploy');
    `,
  });

  assert.deepEqual(diagnostics, []);
});

test('supports scoping via Oxlint overrides', (t) => {
  const diagnostics = runOxlint(
    t,
    {
      'scripts/deploy.mjs': "runCf(['workers', 'secrets', 'put', name]);",
      'test/fixtures.mjs': "runCf(['workers', 'secrets', 'put', name]);",
    },
    {
      rules: {},
      overrides: [
        {
          files: ['scripts/**'],
          rules: {
            'oxlint-no-worker-secrets/no-worker-secrets': 'error',
          },
        },
      ],
    },
  );

  assert.deepEqual(
    diagnostics.map((d) => [d.filename, d.code]),
    [['scripts/deploy.mjs', 'oxlint-no-worker-secrets(no-worker-secrets)']],
  );
});
