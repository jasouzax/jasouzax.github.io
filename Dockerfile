# syntax=docker/dockerfile:1
ARG NODE_IMAGE=node:24-bookworm-slim
ARG TERRAFORM_IMAGE=hashicorp/terraform:1.17.2
FROM ${TERRAFORM_IMAGE} AS terraform

FROM ${NODE_IMAGE} AS executable
RUN apt-get update && apt-get install -y --no-install-recommends build-essential ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /code
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY tsconfig.json Dockerfile .dockerignore ./
COPY src/ ./src/
COPY engine/ ./engine/
COPY desk/ ./desk/
COPY shared/ ./shared/
COPY cloud/ ./cloud/
COPY extension/ ./extension/
COPY build/ ./build/
ARG JAZU_INFRA_REVISION
RUN node -e 'const fs=require("node:fs"),p=JSON.parse(fs.readFileSync("package.json")),revision=Number(process.env.JAZU_INFRA_REVISION||p.jazu_build?.infra_revision);if(!Number.isSafeInteger(revision)||revision<=0)throw Error("Pass the public cloud commit timestamp as JAZU_INFRA_REVISION");p.jazu_build={...p.jazu_build,infra_revision:revision};fs.writeFileSync("package.json",JSON.stringify(p))'
RUN node --import tsx --input-type=module -e 'import {native_build} from "./src/action/build/native.ts";import {renameSync} from "node:fs";const application=await native_build("/tmp/native");renameSync(application,"/application")'
RUN node src/main.ts build layers /application /layers

FROM debian:bookworm-slim AS runtime
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates tor git python3 python-is-python3 npm build-essential \
    xvfb xauth dbus libgtk-3-0 libgtk-4-1 libnss3 libasound2 libgbm1 \
    libxss1 libxtst6 libatk-bridge2.0-0 libdrm2 fonts-liberation \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --gid 1000 jazu && useradd --uid 1000 --gid 1000 --create-home jazu
COPY --from=terraform /bin/terraform /usr/local/bin/terraform
COPY --from=executable /usr/local/bin/node /usr/local/bin/node
WORKDIR /opt/jazu
COPY --from=executable /layers/00/ ./
COPY --from=executable /layers/01/ ./
COPY --from=executable /layers/02/ ./
COPY --from=executable /layers/03/ ./
COPY --from=executable /layers/04/ ./
COPY --from=executable /layers/05/ ./
COPY --from=executable /layers/06/ ./
COPY --from=executable /layers/07/ ./
COPY --from=executable /layers/08/ ./
COPY --from=executable /layers/09/ ./
COPY --from=executable /layers/10/ ./
COPY --from=executable /layers/11/ ./
COPY --from=executable /layers/12/ ./
COPY --from=executable /layers/13/ ./
COPY --from=executable /layers/14/ ./
COPY --from=executable /layers/15/ ./
COPY --from=executable /layers/16/ ./
COPY --from=executable /layers/17/ ./
COPY --from=executable /layers/18/ ./
COPY --from=executable /layers/19/ ./
COPY --chmod=0755 src/action/operator/container/xvfb-run.sh /usr/local/bin/xvfb-run
RUN ln -s /opt/jazu/jazu /usr/local/bin/jazu \
    && chown root:root runtime/chrome-sandbox && chmod 4755 runtime/chrome-sandbox \
    && mkdir -p /site/code/.server && chown -R jazu:jazu /site
USER jazu
ENV ELECTRON_RUN_AS_NODE=1 JAZU_VIRTUAL_DISPLAY=1
WORKDIR /site
EXPOSE 8080
VOLUME /site
ENTRYPOINT ["/opt/jazu/jazu"]
CMD ["help"]
