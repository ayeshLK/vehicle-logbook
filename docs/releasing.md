# Building, testing and releasing

## What runs on every change (CI)

`.github/workflows/ci.yml` runs on every pull request and every push to `main`:

- **Build and test:** type checks (server and screens), the server and screen builds, the licence-header check and the whole test suite, on
  the Node version in `.nvmrc`.
- **Container image:** starts the real stack from `docker-compose-dev.yml` (built from the change) with `docker compose up --wait` (the logbook and
  Caddy) and runs `scripts/check-stack.sh` against it. That script checks the stack the way a user meets it, over TLS only: just the TLS port is
  published, the certificate verifies with the root exported from Caddy and is rejected without it, an unlisted name is refused, the logbook
  runs as a non-root user with no way out to the internet and passes its own integrity check, and the agent endpoint works with certificate
  checking on and refuses a call without a token. You can run the same script against your own stack. On pushes to `main` it also builds
  the image for Intel/AMD and ARM, so an ARM build problem shows up before a release needs it.
- **Pull request title:** must follow the commit style below.

## Commit style

Releases and the changelog are worked out from commit messages in the [Conventional Commits](https://www.conventionalcommits.org) style:

| Prefix | Meaning | Effect on the version (before 1.0) |
| --- | --- | --- |
| `feat:` | A new capability | minor (0.1.0 to 0.2.0) |
| `fix:` | A bug fix | patch (0.1.0 to 0.1.1) |
| `perf:` | A speed-up | patch |
| `docs:` | Documentation only | appears in the changelog, no release on its own |
| `build:` `ci:` `chore:` `refactor:` `test:` | Housekeeping | no release on its own |

Add `!` after the prefix (`feat!: ...`) or a `BREAKING CHANGE:` line in the body for a change that breaks existing data or settings;
that bumps the minor version before 1.0 and the major version after.

Merge pull requests by **squash**, so the pull request title (checked by CI) is the one commit message that counts.

## How a release happens

`.github/workflows/release.yml` runs on every push to `main`, using [release-please](https://github.com/googleapis/release-please):

1. It keeps **one release pull request** open. It holds the next version number (in `package.json` and `package-lock.json`) and the changelog
   (`CHANGELOG.md`), worked out from the commits since the last release. Read it, edit the changelog text if you like, then merge it when
   you want to release.
   It also updates the release version named in `docker-compose.yml` (the line marked `x-release-please-version`), so the file users
   download always names the newest release.
2. Merging it creates the tag (`vehicle-logbook-v0.2.0`) and the GitHub release with the notes.
3. The same workflow then builds the image for **Intel/AMD and ARM** and publishes it to the GitHub Container Registry as
   `ghcr.io/<owner>/vehicle-logbook` with the tags `0.2.0`, `0.2` (and `1` once past 1.0, since `0` would mean "any 0.x") and `latest`, with a software bill of materials and
   build provenance attached.

4. Finally it **checks the published image**: pulls it (not a rebuild), confirms the version tags list both platforms, starts it through
   `docker-compose.yml` from the release's own tag on a Linux/Intel runner, and runs the same `scripts/check-stack.sh` over TLS. If this fails, the image is already public; fix forward with a new release, or take the version
   down from the package page.

Nothing is published until you merge the release pull request.

### Repeating an image publish

If the publish step fails or is incomplete after a release was made, run the **Release** workflow by hand (*Actions → Release → Run
workflow*) and enter the version, for example `0.1.0`. It builds that release's own tag and pushes its version tags (`0.1.0`, `0.1`); it
never moves `latest`, which only a new release sets. The release tags carry the component name (`vehicle-logbook-v0.1.0`); the image
tags are the plain version.

### The first release

The first release pull request is triggered by the `Release-As: 0.1.0` line in the commit that added the pipeline, so it proposes
`0.1.0`. The older commits are not in the conventional style, so the changelog will be short: edit it in the pull request.

## One-time setup on GitHub

After creating the repository and pushing:

```
gh repo create vehicle-logbook --public --source=. --remote=origin --push
```

1. **Let Actions open pull requests:** *Settings → Actions → General → Workflow permissions → tick "Allow GitHub Actions to create and approve
   pull requests".* Without it the release pull request cannot be created.
2. **Make the image public (after the first release):** a new container package starts private. *Your profile → Packages → vehicle-logbook →
   Package settings → Change visibility → Public*, so people can `docker pull` it without signing in. Also link it to the repository on
   that page so it inherits the licence and README.
3. **Squash merging:** *Settings → General → Pull Requests*: allow squash merging only, and set the default commit message to the pull
   request title.
4. **Protect `main` (recommended):** a ruleset that requires pull requests and the CI checks *Build and test* and *Container image* to pass.
5. **Optional token so checks run on the release pull request:** pull requests opened by the default workflow token do not start other
   workflows, so CI would not run on the release pull request. If you want it to, create a fine-grained personal access token limited to
   this repository with *Contents* and *Pull requests* read/write, and store it as the repository secret `RELEASE_PLEASE_TOKEN`. The workflow
   uses it automatically when present. Without it everything still works; you just merge the release pull request without those checks
   (it only changes the version and changelog, and the commits in it already passed CI).

## Keeping dependencies current

`.github/dependabot.yml` opens one grouped pull request a week each for the pinned GitHub Actions, the npm packages and the base images.
Their titles start with `chore(deps)`, so they do not trigger a release by themselves. Every action in the workflows is pinned to a full
commit hash (with the version in a comment) so a moved tag cannot change what runs; Dependabot updates them.

## The two compose files

`docker-compose.yml` is what users run (the release image, pinned). `docker-compose-dev.yml` builds from source and is what CI uses to test a
change. They are meant to differ only in the logbook's `image`/`build` lines, and CI checks exactly that, so change both together.

## Not verified yet

The release job that bumps the version in `docker-compose.yml` and the post-publish check have never run (they run for the first time with
the next release). The workflows are linted and the steps they run were run locally (the build, the tests, the compose start and checks), but the workflows
themselves have not run on GitHub, and neither has release-please, because the repository was not on GitHub when they were written. Expect
to fix small things on the first run.
