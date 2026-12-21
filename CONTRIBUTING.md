# Contributing to Agent UI Kit

[中文开发指南](docs/contributing.md) · [MIT](LICENSE)

Start with one small, reproducible case. Include package versions, the operating system,
expected behavior and the shortest event sequence that demonstrates the issue.
Use synthetic examples. Remove keys, local paths, private messages and customer files
from patches, screenshots and logs.

## Test a UI change

Use Node.js 24.9+ for the examples. The package includes both React and Vue.

```sh
npm ci
npm test
npx playwright-core install chromium
export CHROMIUM_PATH="$(node --input-type=module -e "import {chromium} from 'playwright-core';console.log(chromium.executablePath())")"
node test/browser.mjs
```

Check new interactions with a keyboard and a narrow viewport. For state changes, replay
the same input in React and Vue. Include a short sanitized fixture for new adapters.
Add before and after images for layout changes. The [event contract](docs/contracts/ui-event.schema.json)
and checkpoints need to remain compatible with existing journals.

## Send a pull request

Describe the user-visible change, how to reproduce it, and which checks you ran.
Mention any migration or rollback requirement. Keep unrelated formatting out of
the patch. Do not commit generated packages, databases, credentials or test logs.
