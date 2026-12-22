# SMS backup server

A small Cloudflare Worker with a D1 database that stores the app's SMS backup. Messages are encrypted on the phone, so the server only holds data it can't read. It runs on Cloudflare's free plan.

The server is optional: without it, the app still keeps an encrypted archive on the phone.

## Set up your own

You need [Bun](https://bun.sh) and a Cloudflare account. In this folder:

1. Install the tools and sign in:

   ```bash
   bun install
   bunx wrangler login
   ```

2. Create the database. If Wrangler offers to add it to your config, say no.

   ```bash
   bunx wrangler d1 create mifi-sms-backup
   ```

3. Create your config, then replace `<database_id>` in it with the ID from step 2. Git ignores this file.

   ```bash
   cp wrangler.example.jsonc wrangler.jsonc
   ```

4. Create the tables and deploy:

   ```bash
   bun run migrate
   bun run deploy
   ```

5. In the app, open SMS settings → Backup and enter the address that `deploy` printed. Choose a password and save it in your password manager before turning the backup on.

To update the server later, run `bun run migrate` and then `bun run deploy` again.

Connect straight after deploying: the server belongs to the first password that connects to it. Without that password, nobody can open the backup, including you. You can change it later in the app, from a phone that is connected.

To use another phone, choose "I have a password" and enter the same address and password.

## Checks

```bash
bun run test
bun run typecheck    # needs wrangler.jsonc
```
