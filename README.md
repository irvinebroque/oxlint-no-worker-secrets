# oxlint-no-worker-secrets

An Oxlint JS plugin that prevents legacy Cloudflare Worker secret bindings (`bindings.secret()`) and CLI secret uploads in favor of Cloudflare Secrets Store.

## The Problem

Managing credentials as per-Worker secrets (via `bindings.secret()`, `wrangler secret put`/`bulk`, `cf workers secrets put`/`update`, or `--secrets-file`) creates operational and security risks once a team standardizes on Cloudflare Secrets Store:

- **Secret sprawl and rotation drift:** Per-Worker secrets duplicate the same credential across multiple Workers, so rotating a key requires tracking down every Worker independently and risks partial outages when one Worker is missed.
- **Unreviewed out-of-band mutations:** Scripts calling `cf workers secrets put` or `wrangler versions secret put` mutate live Worker state outside declarative configuration and centralized access controls.
- **Easy bypass through aliases or argv wrappers:** Helper scripts often pass command tokens as arrays (`runCf(['workers', 'secrets', 'update', name])`), and config modules can alias or destructure `bindings` from `cf/config`, evading simple string checks.

## Problematic Code

### Legacy `cf/config` secret bindings

Resolved through lexical scope across any module importing or requiring `cf/config`, including namespace imports, aliases, computed properties, and `const` destructuring:

```ts
import { bindings as api } from 'cf/config';
import * as cf from 'cf/config';

api['secret']('API_KEY');
cf.bindings.secret('API_KEY');

const { secret: legacy } = api;
legacy('API_KEY');

const fn = cf.bindings.secret;
fn('API_KEY');
```

```js
const { bindings } = require('cf/config');
bindings.secret('API_KEY');
```

### Worker secret upload CLI commands and flags

Detected in string literals, template literals, and `argv` array expressions:

```js
runCf(['workers', 'secrets', 'put', name]);
runCf(['workers', 'secrets', 'update', name]);
spawn('wrangler', ['versions', 'secret', 'put', name]);
spawn('wrangler', ['secret', 'bulk', file]);
run(['--secrets-file', path]);

execSync('cf workers secrets put API_KEY');
execSync(`wrangler versions secret put ${name}`);
execSync(`cf deploy --secrets-file ${file}`);
```

## Safe Alternatives

Declare Secrets Store bindings in `cloudflare.config.ts` and manage secrets through Secrets Store:

```ts
import { bindings } from 'cf/config';

export default {
  bindings: [
    bindings.secretsStoreSecret('API_KEY', {
      store_id: '0123456789abcdef0123456789abcdef',
      secret_name: 'api_key',
    }),
  ],
};
```

Local objects or shadowing parameters named `bindings` that do not originate from `cf/config` are never flagged:

```ts
function helper(bindings: { secret(name: string): void }) {
  bindings.secret('LOCAL_ONLY');
}
```

## Usage

Install the plugin alongside Oxlint:

```sh
npm install -D oxlint oxlint-no-worker-secrets
```

Enable the rule in `.oxlintrc.json`:

```json
{
  "jsPlugins": ["oxlint-no-worker-secrets"],
  "rules": {
    "oxlint-no-worker-secrets/no-worker-secrets": "error"
  }
}
```

Or scope it with `overrides` (excluding tests or fixtures that intentionally construct example CLI commands):

```json
{
  "jsPlugins": ["oxlint-no-worker-secrets"],
  "overrides": [
    {
      "files": ["apps/**", "scripts/**", "cloudflare.config.ts"],
      "excludeFiles": ["**/test/**", "**/*.d.ts"],
      "rules": {
        "oxlint-no-worker-secrets/no-worker-secrets": "error"
      }
    }
  ]
}
```

### Programmatic usage

```js
import { rule as noWorkerSecrets } from 'oxlint-no-worker-secrets';

export default {
  meta: { name: 'custom' },
  rules: {
    'no-worker-secrets': noWorkerSecrets,
  },
};
```

## Development

```sh
npm install
npm test
```

## License

MIT © Brendan Irvine-Broque — see [LICENSE](LICENSE).
