# Project rules

These rules apply to every change in this repository.

- Keep description simple and precise, don't write too much notes
- Use Bicep param file
- Project settings (name, abbreviation, resource groups, variables) live in `.sdlc/config.json`. Read them from there instead of hardcoding them.
- `environmentMode` in the config is `single` (repository secrets, no job sets `environment`) or `env` (every job sets `environment`, with its own secrets).

- Never write secrets, subscription IDs, tenant IDs or client IDs into tracked files. Use GitHub secrets, Key Vault, or an untracked `.env` file. The one exception is the subscription ID in `AZURE_CREDENTIALS_KEYVAULT` in `.sdlc/config.json`.
- Workflows only run tests and call `deploy/*.ps1`. Deployment logic lives in the scripts.
- The resource group is `rg-my-agenda`, not the abbreviation.
- Resource names use `<type>-myag`, for example `func-myag`, `web-myag`. Storage accounts take no hyphens.
- `infra/main.bicepparam` is the default and sets no `env`. Add `infra/main.<env>.bicepparam`, with `param env = '<env>'`, only for another environment; its resource names end with `-<env>`. Workflows pass a param file to the deployment scripts. Resource groups are named in the config.
- Comment only where the code needs clarification.
