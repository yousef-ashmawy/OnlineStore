# Project Structure

## Applications and packages

- `apps/api` contains the Node.js API, PostgreSQL migrations, tests, and scripts.
- `apps/mobile` contains the Expo app, its app-specific assets, and mobile tests.
- `apps/web` contains the Vite storefront and the admin and seller portals.
- `packages/catalog` contains catalog logic shared by the web, mobile, and API workspaces.
- `docs` contains setup, operations, and QA documentation.

## Asset locations

- `apps/api/demo-assets` contains product photos used by the demo catalog seeder.
- `apps/api/data` is local runtime data, including demo databases, cached images, logs, and backups. It is ignored by Git and should not contain source assets.
- `apps/mobile/assets` contains mobile app artwork, fonts, and other bundled resources.
- `apps/web/public` contains static web assets such as brand icons.
- `docs/qa/mobile` contains captured mobile screenshots for visual review; these are not loaded by the application.

Keep an asset beside the application or feature that owns it. Do not put runtime data, build output, or QA captures in the repository root.