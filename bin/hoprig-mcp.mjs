#!/usr/bin/env node
// What Claude Code starts for a chat's own MCP server (the chat's --mcp-config: `mcp --setup`, `mcp --parts`). The same
// as `hoprig mcp ...`, without loading the rest of hoprig: these start with every chat process, and Claude Code waits
// for them before its first request.
import { main } from '../src/assistant/cli.mjs';

const [command, ...args] = process.argv.slice(2);
const code = await main(command, args);
if (Number.isInteger(code) && code !== 0) process.exitCode = code;
