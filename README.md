# Wavely

Wavely is a Windows desktop music player built with Electron.

## Development

- Install dependencies with `npm install`.
- Start the application with `npm start`.
- Run the automated tests with `npm test`.
- Create a Windows installer without publishing it with `npm run build`.
- Publish a release with `npm run release` only when release credentials and versioning are ready.

Build output is written to `dist/`. The package includes the application source, UI assets, sounds, and the Wallpaper Engine project; tests and previous build output are excluded.

## Account storage

New passwords are stored as salted scrypt hashes. Existing accounts with a legacy plaintext password are migrated to a hash on their next successful login.
