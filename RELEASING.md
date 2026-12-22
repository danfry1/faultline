# Releasing faultline

`faultline` and `eslint-plugin-faultline` are versioned with
[Changesets](https://github.com/changesets/changesets) and published from CI through
npm trusted publishing. No npm token exists, and nothing is installable until a
maintainer approves it with 2FA.

## How a release happens

1. Pull requests that change a published package carry a changeset
   (see [CONTRIBUTING.md](CONTRIBUTING.md)).
2. While changesets are pending on `main`, `.github/workflows/release.yml` keeps a
   "chore: version packages" pull request open. It bumps the versions and writes the
   changelogs.
3. Merging that pull request is the decision to release. The next run on `main`:
   - packs every package whose tag does not exist yet (`vX.Y.Z` for `faultline`,
     `eslint-plugin-vX.Y.Z` for the plugin);
   - stages the tarballs on npm with provenance, in a job that runs no project code;
   - creates the tags and the GitHub releases.

A prerelease version goes to the `beta` dist-tag, never `latest`.

## Approve the staged versions

```sh
npm stage list
npm stage download <id>    # inspect what will ship
npm stage approve <id>     # asks for 2FA
```

The **Staged Packages** tab on npmjs.com does the same.

## Check the release

```sh
npm view faultline dist-tags versions --json
npm install faultline@X.Y.Z && npm audit signatures    # in an empty project
```

Releases are immutable: once published, the tag and its files cannot change. Fix a
bad release with a new patch version.
