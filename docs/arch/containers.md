# Containers

`node src/main.ts build container` stages an allowlisted source context and packages the native application into the Docker image. Authored content, configuration, credentials and runtime state are supplied separately. The image runs the same CLI as the desktop executable; source-only `test` and `build` actions are rejected there.

Container installations isolate their runtime checkout, pipeline state and browser profile in persistent volumes. Updates retain the prior image until activation checks pass. Public registry publication is explicit, through `build registry` or `build release`; building an image does not publish it.

See [container capabilities and recovery](../feat/docker.md), [node lifecycle implementation](../src/action/node.md), and [staging isolation](staging.md).
