# Signal Desk

Signal Desk brings a creator’s channels into one dashboard. A successful first platform connection creates the account. Returning creators can sign in with a linked platform and add another from Connections.

| Platform | Data shown |
| --- | --- |
| YouTube | Daily views, likes, watch time and estimated USD revenue where the channel has access |
| Instagram | Professional-account views and likes for the selected period |
| TikTok | A separate snapshot of views and likes across the account’s current public video catalogue |

Period totals combine compatible measurements. Daily charts use dated measurements, and a dash indicates unavailable data. The overview includes a labeled sample workspace for exploring the dashboard before connecting.

## Run locally

Use Node.js 22 or later. Run `npm start` and visit `http://localhost:3000` to preview the site. The application uses Node’s built-in server and browser modules.

## Enable creator accounts

1. Create or select a Supabase project dedicated to this website. Apply the SQL files in `supabase/migrations/` in filename order. The Node server uses the project’s Data API. The migration grants access to its server role.
2. Copy `.env.example` to `.env`. Set `SUPABASE_URL` and `SUPABASE_SECRET_KEY` from the project. Generate `APP_ENCRYPTION_KEY` with `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"`. Keep the key stable across replicas and restarts so stored provider credentials can be opened.
3. Set `PUBLIC_ORIGIN` to the exact public origin of this server. Use HTTPS for a public deployment. Register the appropriate callback below with each provider. Enable at least one provider and enter its client ID and secret in the server environment.
4. Start the configured server with `node --env-file=.env server/index.mjs`. From Connections, authorize a creator account. To verify linking, add another provider while signed in, sign out, then sign back in with that provider.

| Provider app | Callback path on your origin | Configuration |
| --- | --- | --- |
| Google OAuth web client | `/api/callback/youtube` | Enable YouTube Data API v3 and YouTube Analytics API. Allow read-only channel, analytics and monetary analytics scopes. |
| TikTok Login Kit for Web | `/api/callback/tiktok` | Use the client key as `TIKTOK_CLIENT_ID`. Enable `user.info.basic` and `video.list`. |
| Instagram API with Instagram Login | `/api/callback/instagram` | Request `instagram_business_basic` and `instagram_business_manage_insights` for a professional account. Select a supported Graph version for your app. |

Provider test users or app review may be needed before other creators can connect. Provider setup references are available in the [YouTube channel report guide](https://developers.google.com/youtube/analytics/channel_reports), [TikTok Display API overview](https://developers.tiktok.com/doc/display-api-overview/) and [Meta insights guides](https://developers.facebook.com/docs/insights/guides/).

## Verification

Run `npm test` for the JavaScript tests. GitHub Actions also applies the migration in a disposable PostgreSQL database and exercises signup, returning sign-in, linking, conflict rollback and access grants. Live API verification requires configured provider clients and creator consent.
