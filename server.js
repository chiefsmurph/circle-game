// Start script (pm2 / `npm start`): runs the bundled server built by `npm run build`.
const fs = require('fs');
const path = require('path');
const bundle = path.join(__dirname, 'dist', 'server.cjs');
if (!fs.existsSync(bundle)) {
  console.error('dist/server.cjs not found. Run `npm ci && npm run build` first.');
  process.exit(1);
}
require(bundle);
