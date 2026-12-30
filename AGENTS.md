# Deployment instructions

Read README.md. Treat this as a single-account Cloudflare Worker. Never inspect browser profiles, extract sessions, request tokens in chat, log secret values, or send personal data to a third party. Only the account holder enters secrets in their own dashboard. Do not deploy for an unsupported account or without permission to automate.

1. Verify Node 22, review package scripts, run npm ci, npm test, npm run build:disabled and npm run build:enabled. Report failures and stop on error. Unit tests use synthetic data.
2. Check the selected account and Worker name with the owner. Never overwrite an unrelated deployment. Ask for approval before any remote mutation. Never add a public route.
3. For a first deploy, regenerate disabled config immediately before deploying as documented. Verify no Cron. Stop for the owner to set INITIAL_SESSION privately. Never read it.
4. Only after explicit confirmation, regenerate enabled config and deploy. Verify the scheduled events, request only redacted status codes from the owner. Remind them to remove temporary secrets after initialization. Do not invoke live check-in for testing.
5. To stop, regenerate disabled config and redeploy with approval. Disabling Cron does not revoke authorization. Never commit account-specific files or enable automatic deployment on future pulls.
