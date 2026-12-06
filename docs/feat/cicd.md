# Branch pipeline deployment

Pushes to `staging` and the owner-managed `master` branch run `.github/workflows/deploy.yaml`. The validation job checks types, Engine/content behavior, pipeline authentication and component import boundaries. The deployment job uses a fresh checkout without npm installation, signs a small branch signal, and waits for that exact commit's durable Node pipeline result. A newer branch tip supersedes an older invocation.

The `staging` Actions environment is restricted to the `staging` branch. Its `JAZU_PIPELINE_SECRET` matches the staging Worker's `PIPELINE_SECRET`; `PIPELINE_BRANCH` is `staging`. The production environment needs a separate key and `PIPELINE_BRANCH=master`. Actions receives no Cloudflare deployment credentials or SSH connection. Its token is read-only for repository contents; checkout/setup-node are pinned to verified immutable revisions.

`POST /api/_/pipeline/sync` accepts exactly `{project,repository,branch,commit}` with the shared, time-bound, replay-checked `github-actions` signature. Body size is bounded to 2 KiB. The Worker requires the configured branch and a matching public GitHub source in its repository catalog, then creates a fresh `pipeline-sync` origin signature. It strips visitor credentials and adds only the node's Access service-token headers. Private/confidential declarations never qualify.

The node verifies that separate origin signature and its own public/active project declaration. Its configured engine branch rejects cross-branch signals. It fetches the configured upstream ref, imports a fast-forward and queues ordinary CI; the supplied SHA never becomes a fetch refspec, command or arbitrary Git object. Replayed/concurrent signals share an in-flight sync and the durable queue remains idempotent. Actual upstream history and the normal runner retain authority.

After acknowledgement, the Actions client signs GET `/api/_/pipeline/runs?project={id}&branch={branch}` on that same Worker. This endpoint validates the same branch/key/catalog boundary and forwards only the ordinary public run projection; the dispatch key never reaches the node. It waits at most 15 minutes, fails on a failed run, and checks both commit and branch. This is bounded completion waiting after a push, with no idle source polling. The existing XML pipeline performs installation, build and publication with its scoped credentials. An unchanged output can pass with `deployed:false`.

## Provisioning

Clean validation runners first run `node src/action/build/program_artifacts.ts restore`. `desk/program/artifacts.json` pins a public, content-addressed archive in the isolated staging asset bucket, its exact size/SHA-256, every file's size/SHA-256, and Git blob IDs for tracked program recipes. WASM hashes must also match each `program.json`. The archive includes only the Engine's declared compiled inputs, loaders, licenses and upstream/port sources, including optional language runtimes; toolchains, vendor trees and private settings are excluded. Restoration uses a bounded regular-file-only USTAR reader, rejects links and duplicate/unexpected paths, and verifies all bytes before replacing outputs. Existing verified files avoid the download.

After rebuilding programs from their tracked recipes, commit the recipe changes and run `node src/action/build/program_artifacts.ts pack`. This writes the public manifest and the ignored `.cache/program-artifacts/programs-{sha256}.tar.gz`. Publish that exact archive to the manifest's staging R2 key, verify its public checksum, and commit the manifest with the recipe update. Packing/restoring needs only Node and Git; publication remains an operator action using credentials held outside Actions. Keep referenced immutable archive objects when publishing later website assets.

Provision the Worker code/catalog and matching Node endpoint before pushing the workflow. Create a branch-restricted Actions environment and install a random 32-byte dispatch key into its encrypted `JAZU_PIPELINE_SECRET` and the matching Worker's secret binding. Keep the key out of files, command arguments and logs. The independent dispatch key grants only upstream branch synchronization, not website sessions, arbitrary execution, Git pushes or Cloudflare account access. Rotation must update both holders together.

Staging's initial activation used the existing isolated `jazu-node-staging` image: five public source files were verified and activated in its writable code layer, with public-file backups and a readiness probe. The image/dependency layers were retained because the host has about 1 GiB free; a later managed image rebuild incorporates these files normally. Its private environment, host mounts and production installation were untouched. The staging Worker retained its ten prior secret bindings plus the dedicated dispatch key.

The owner must activate production from the master branch: deploy the updated production Worker and node, provision its separate production key/environment restricted to `master`, and verify the Blue run. Production activation is independent of the verified Green setup.

## Verification

```sh
node --import tsx --test tests/cloud/api/pipeline.test.ts tests/src/server/pipeline/dispatch.test.ts tests/src/action/operator/pipeline.test.ts tests/src/action/build/program_artifacts.test.ts
```

Tests include real signed HTTP and Git synchronization on temporary repositories, replay/time/body/branch checks, private-source rejection, credential stripping, failed-run handling, bounded waits and superseded commits. Infrastructure tests preserve existing dispatch secrets without requiring local copies.

The public artifact bootstrap was verified from a clean worktree with no compiled program outputs: the published 301-file archive matched its pinned checksum, restored successfully, and passed all 77 Engine and 26 content tests. Hosted Ubuntu validation also passed restore, types, Engine/content suites and transport/boundary checks. Artifact regressions cover corrupted/oversized downloads, unsafe or duplicate archive members, missing end markers, stale recipes, declared WASM integrity, and both live and dangling destination links before any download or external write.

[Hosted run 47030771562](https://github.com/jasouzax/jasouzax.github.io/actions/runs/47030771562) validated and deployed `3fc7851cccde096aa40d8cb407c704ee856ae28c` through Actions → staging Worker → staging Node → Pages/R2. The durable Node result passed all five pipeline steps with `deployed:true`; no SSH synchronization or manual import triggered the release. The earlier clean-runner failure stopped at validation and never dispatched a deployment.

The final multi-commit merge `f0d8b71c1aa7addf25b44671ef38241de334fbdd` also passed [hosted run 47031747322](https://github.com/jasouzax/jasouzax.github.io/actions/runs/47031747322), published that exact Pages revision, and returned successful public home, Work, Server, session and online-status responses. Production activation remains owner-managed and separate from this staging proof.

References: [GitHub deployment environments](https://docs.github.com/en/actions/concepts/workflows-and-actions/deployment-environments), [environment secrets](https://docs.github.com/en/rest/actions/secrets), and [branch restrictions](https://docs.github.com/en/rest/deployments/branch-policies).
