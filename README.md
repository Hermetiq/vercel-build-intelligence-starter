# Build with Bazel, investigate with Hermetiq, deploy to Vercel

Run a small Bazel build and release test, deploy the resulting static site, and connect the build's evidence to your own Hermetiq project. The sample uses local execution; remote cache and execution are not required. It has no application runtime dependencies, database, model API, card entry or billing activation.

This is a standalone example. It is not a published Vercel Marketplace template and does not automatically create a Hermetiq account, project, credential or native Marketplace resource. You need an existing project or the ordinary signup/project-creation flow in the dashboard to send build data.

## Run it without a service account

Use macOS or Linux with Node.js 22 or later, npm, and network access to the official npm/Bazel distribution hosts for the initial tool download. Bazelisk is pinned in `package-lock.json`; `.bazelversion` selects Bazel 9.2.0.

From this directory:

```sh
npm ci --ignore-scripts
npm run build
python3 -m http.server 8080 --bind 127.0.0.1 --directory dist
```

Open http://127.0.0.1:8080. The build first runs `//:release_gate_test`, then builds `//:site` and copies its two declared assets into `dist/`. This is the same build command configured in `vercel.json`. `.artifacts/test.bep.json` and `.artifacts/build.bep.json` contain the actual local Bazel events. They are not deployed.

Run `npm test` to exercise the complete build, the deliberate failing gate, and reporting setup failures in scratch copies. No test sends build events to Hermetiq.

## Deploy the sample site

Import a copy of this directory as a repository into Vercel, or choose this directory as the project's Root Directory. Vercel uses the checked-in `vercel.json`: `npm ci --ignore-scripts`, `npm run build`, output directory `dist`. Leave reporting disabled for the first deployment. This creates a static site; it does not connect Hermetiq by itself. Use your existing Vercel plan, and stop if the platform asks you to add a card or enable a paid feature.

[Deploy this sample site](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2FHermetiq%2Fvercel-build-intelligence-starter). This uses the ordinary repository-import flow. Native Marketplace deployment is a separate flow that still needs an enabled provider, registered integration/product slugs and qualified provisioning. The sample button does not install a native Hermetiq resource or configure telemetry.

## Connect your own Hermetiq build data

Follow [Hermetiq's getting-started guide](https://www.hermetiq.com/docs/getting-started) in the correct deployment. For Hermetiq Cloud, Python 3 must also be available in the build environment because both generated scripts use it:

1. Sign in to https://dashboard.hermetiq.io, create or select your project, and open **Quickstart**.
2. Download that project's generated credential helper to `tools/hermetiq-credential-helper` and the generated build metadata script to `tools/set-build-metadata.py`. Make both executable. The Cloud helper contains configuration, not your secret; inspect the generated files before committing them. Customer-managed helpers may contain secrets and must stay out of git.
3. Copy the generated **isolated** `build:hermetiq` configuration to `.bazelrc.hermetiq`. Keep the generated project ID, endpoints, helper and metadata paths intact. Omit optional remote cache/execution lines for this local-execution example. This template does not infer a namespace or create a cache/worker pool.
4. Issue credentials in Quickstart only for the intended CI identity. Store the client ID and secret as build-only secrets named `HERMETIQ_M2M_CLIENT_ID` and `HERMETIQ_M2M_CLIENT_SECRET`. Never place them in HTML, a public-prefixed environment variable, a command argument, a repository file, or the deployment output. Issuing replacement credentials revokes the previous ones.
5. Set the build-only variable `HERMETIQ_TELEMETRY_ENABLED=true` after the generated setup and secrets are present. Run `npm run build`. The script explicitly loads `.bazelrc.hermetiq` and adds `--config=hermetiq` to the real Bazel test and build. It fails before running Bazel if required setup is missing; it never opens an interactive login prompt.
6. In Hermetiq **Build History**, confirm the test and build invocations appear under the selected project. Then follow [MCP setup](https://www.hermetiq.com/docs/mcp) to investigate them in a supported agent. Ask it to identify the failed test and its evidence before suggesting a change.

For a Vercel build, `.bazelrc.hermetiq` and the generated nonsecret Cloud helper/metadata script must be available in the cloned source. Review the generated configuration and remove its ignore entry before committing it, or supply it through an approved build setup process. The files must contain no secrets. Configure the M2M secrets in the Vercel project’s build environment. This starter does not grant native integration access or inject credentials automatically.

When reporting is disabled or unset, the build ignores system, home and workspace Bazel rc files; it does not load `.bazelrc.hermetiq` or add `--config=hermetiq`. It still downloads build tools if not cached. Reporting enabled sends build/test metadata and configured build artifacts to your chosen project, under its service terms and retention settings. Do not use customer source or credentials for a review demonstration.

## Make a real test fail

Change the single line in `release-state.txt` from `ready` to `blocked`, then run `npm run build`. The Bazel release test exits unsuccessfully, and no deployment output is updated. If reporting is enabled and ingestion succeeds, that failed test invocation is available in Build History. Restore `ready` and rerun to verify the repair. The sample does not fabricate a flaky test, cache miss, performance measurement or successful upload.

## Troubleshooting

- **Build tool download fails:** check outbound access to npm, GitHub/Bazel release hosts, and your Node/npm versions. No Hermetiq credentials are needed for a local build.
- **Reporting requested but setup missing:** use the selected project's real Quickstart outputs and CI secret store. Do not paste a token into chat or invent an endpoint.
- **Site deploys but no invocation appears:** deployment proves only that the static build passed. Check reporting was enabled, the project-specific helper/configuration exists, and the build log shows a successful BEP upload. Investigate ingestion in the expected project.
- **No cache or execution analytics:** this example intentionally runs locally. Those investigations require the additional configured telemetry; missing data is not a measured zero.
- **A payment prompt appears:** stop. No starter step requires activating a paid service or converting an evaluation to a subscription.

## License

Apache-2.0. Hermetiq names and logos remain Hermetiq trademarks.
