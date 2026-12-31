# Start here

For link-only setup, review scripts/setup-check.mjs, scripts/simulate.mjs, both tests and both source modules. Run node scripts/setup-check.mjs without installing dependencies. Exit 2 means unsupported check-in authorization. Exit 1 means a local check failed. Report and stop in both cases. Never treat simulation as login or request credentials.

For login or one-click setup read OAUTH.md first. Default to offline tests. The isolated OAuth check does not grant daily check-in rights. If the goal is check-in and the required authorized interface is missing, stop before deploying or asking for secrets. Never map an Open API grant to INITIAL_SESSION. Do not publish an OAuth endpoint just to try check-in. Only use the login diagnostic when specifically requested for an approved app. Report authorization, deployment and live check-in as separate states.

The instructions below apply only to a separate, explicitly requested deployment with an authorized compatible session and permission to automate.

# Deployment instructions

Read README.md and DEPLOY.md. Treat this as a single-account Cloudflare Worker. Never inspect browser profiles, extract sessions, request tokens in chat, log secret values, or send personal data to a third party. Only the account holder enters secrets in their own dashboard. Do not deploy for an unsupported account or without permission to automate.

1. Verify Node 22.23.4, review package scripts, run npm ci, npm test, npm run build:disabled and npm run build:enabled. Report failures and stop on error. Unit tests use synthetic data.
2. Check the selected account and Worker name with the owner. Never overwrite an unrelated deployment. Ask for approval before any remote mutation. Never add a public route.
3. For a first deploy, regenerate disabled config immediately before deploying as documented. Verify no Cron. Stop for the owner to set INITIAL_SESSION privately. Never read it.
4. Only after explicit confirmation, regenerate enabled config and deploy. Verify the scheduled events, request only redacted status codes from the owner. Remind them to remove temporary secrets after initialization. Do not invoke live check-in for testing.
5. To stop, regenerate disabled config and redeploy with approval. Disabling Cron does not revoke authorization. Never commit account-specific files or enable automatic deployment on future pulls.
