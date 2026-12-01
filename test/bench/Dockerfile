# The image of the bench (test/bench/run.mjs builds it as r29bench-image when it is missing): Node and Claude Code,
# nothing of the computer it runs on. CLAUDE_CODE pins a version of the coding tool when given.
FROM node:24-slim
ARG CLAUDE_CODE=latest
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates git ripgrep \
  && rm -rf /var/lib/apt/lists/* \
  && npm install -g "@anthropic-ai/claude-code@${CLAUDE_CODE}" \
  && npm cache clean --force
