# Application updates

Cloud deployment is owned by `jazu cloud plan`, `jazu cloud` and `jazu cloud force`; public revision metadata prevents an older executable from overwriting newer infrastructure. See [Cloud](feat/cloud.md) for the remaining bootstrap limitations. Private configuration stays with the host; published application artifacts contain no authored site or secrets.

Build the host application with `jazu build`, or the Linux image with `jazu build container`. Test the generated artifact before replacing a running application or selecting a new image tag. Container publishing is an explicit operator task through `src/tools/container/release.sh`; the public image hostname is `repo.jasouza.com`.

Remote node provisioning and `node go`, `node disable`, and `node update` remain incomplete. Until their implementation, replacing deployed native applications or images is managed by the operator. The old source/image mutation scripts and their `ops/` entry selector are retired.
