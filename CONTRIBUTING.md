# Contributing

Thanks for contributing to `allure-testops-mcp`.

## Development Setup

```bash
npm install
npm run build
```

Run in dev mode:

```bash
npm run dev
```

Run smoke test:

```bash
ALLURE_TESTOPS_URL="https://allure-testops.instance.com/" \
ALLURE_TOKEN="your-api-token" \
ALLURE_PROJECT_ID="37" \
npm run test:integration
```

## Pull Request Guidelines

- Keep changes focused and small.
- Include clear PR description: what changed and why.
- Update docs if behavior, API, or setup changed.
- Ensure `npm run build` passes.
- Ensure `npm run lint` passes.
- If touching API behavior, run `npm run test:integration` where possible.
- CI must be green before merge.

## Local Validation Checklist

Run before opening a PR:

```bash
npm run build
npm run lint
```

Optional API smoke verification:

```bash
npm run test:integration
```

## Updating to a New Allure TestOps Version

The weekly `api-version-check` workflow opens an issue when a new release is published. Then:

1. Save the spec of an instance that already runs the new version. Set `ALLURE_TESTOPS_URL` in `.env` (see `.env.example`) once, or pass the URL or a downloaded JSON file as an argument. Without either, `demo.testops.cloud` is used. No token is needed:

   ```bash
   npm run api:save                  # ALLURE_TESTOPS_URL
   npm run api:save -- https://your-instance.testops.cloud
   ```

2. Compare it with the previous version:

   ```bash
   npm run api:diff                  # two latest saved versions
   npm run api:diff -- 26.3.1.3-sb 26.4.1.3
   ```

   The report names the MCP tools behind every changed endpoint. Work through `BROKEN`, `DEPRECATED` and `REVIEW`; `INFO` means only the response changed.

3. Check the listed tools on a live instance with `npm run test:integration` before editing them: the spec is sometimes wrong about what the server accepts.
4. Bump `supportedApiVersion` in `package.json` and add a CHANGELOG entry.

Specs are stored as `<version>.json` in `~/.local/share/allure-testops-mcp/api-specs` (override with `ALLURE_API_SPECS_DIR`), not in the repository.

## Branch Protection (Maintainers)

To enforce review and quality gates on the default branch:

- Require a pull request before merge
- Require at least one approval
- Require review from Code Owners
- Require status checks to pass (`CI / checks`)

Code owner is configured in [`.github/CODEOWNERS`](.github/CODEOWNERS) and points to `@iampopovich`.

## Commit Guidelines

- Use descriptive commit messages.
- Prefer one logical change per commit.

## Reporting Issues

- Use the issue templates.
- Include reproduction steps, expected result, and actual result.

## Scope

This project intentionally focuses on Allure TestOps workflows for:

- test cases
- launches
- test results
- test plans

Please discuss major scope expansions in an issue before implementation.
