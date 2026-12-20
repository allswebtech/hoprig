# Code the way its stack recommends

Use for: writing, changing or reviewing code in a project built on a framework, the way that framework recommends.

The project's own rules and patterns win: its rules for agents, its lint and format settings, and the way its code
already does the same thing. A framework's advice fills only what they leave open.

## Procedure
1. **Find the stack** in the manifests at the root and in each app folder: `package.json` (its lockfile for the
   versions), `pubspec.yaml`, a Dockerfile or compose file, SQL migrations or a Postgres driver, an MCP SDK among the
   dependencies; `pyproject.toml`, `go.mod`, `Cargo.toml` or `composer.json` for other stacks. Say the framework and
   its major version in one line. The version decides which advice holds (the App Router or the Pages Router,
   React 19 or older).
2. **Read the project's way** before writing: its rules for agents, its lint and format settings, and two or three
   files that do what the change does. Follow their layout, state, data access, naming and tests even where a
   framework rule says otherwise, and name the difference in the report.
3. **Read the stack's companion** (table below) when it is among this session's skills: its SKILL.md first. Most hold
   an index of rules, one file per rule. Open only the rules whose topic touches the change, as its SKILL.md says,
   never the whole set.
4. **Apply only what touches the change**, in the lines you write or change:
   - No refactor of code the task does not touch, even where it breaks a rule. Ideas go in one "Could also" line in
     the report.
   - A rule that needs a new dependency, a new tool or a new structure is a proposal to the user, not part of the
     change.
   - A companion that says to install a skill, a tool or a package first: that is the user's step. Say what it would
     add and carry on without it.
5. **No companion for the stack installed:** work from the project's code and the framework's official docs for its
   version. Say once in the report which catalog skill the user can add.
6. **Prove it** with the project's own checks for what changed (type check, lint, tests, build, as its scripts name
   them) and the kit's `prove.md`.
7. **Report** each rule applied in one line: its name as the companion gives it, and the file. Then the checks with
   their results, and "Could also".

A review the user asked for: the rules the code under review breaks, the most severe first, each with its file and
line. Change nothing outside what the user asked for.

## Example
- "Add a status filter to the orders list" in a Next.js app on Postgres: the stack in one line (Next.js 16, App
  Router, Postgres through its driver); the filter built the way the project's other lists are; from
  react-best-practices, the two rules that touch the change (the two queries started together, the heavy chart loaded
  only when opened); from postgres-best-practices, an index for the new filter column; type check, tests and build
  passed; "Could also: the list re-renders on every key press".

## Companions
This file is complete without them. When a companion is among this session's skills, read its own SKILL.md and use
it in the step below, the way that SKILL.md says today. Its advice is a candidate: the project's way and the steps
above decide. Not installed: work without it, and say in the report that the user can add it.

| Catalog id | Step | Purpose |
|---|---|---|
| react-best-practices | 3, 4 | React and Next.js: components, data fetching, rendering and bundle size in the changed code; in the session as vercel-react-best-practices |
| next-bundle-optimizer | 4 | Next.js: a slow page or a heavy client import; it audits first and changes code only when the task asks |
| next-dev-loop | 6 | Next.js: the change checked in the running dev server; its own needs unmet, prove by `prove.md` and go on |
| react-native-skills | 3, 4 | React Native and Expo: lists, animations, navigation, images, native modules; in the session as vercel-react-native-skills |
| flutter-architecture | 3, 4 | Flutter: the layers of a new feature, while an app with a structure of its own keeps it; in the session as flutter-apply-architecture-best-practices |
| postgres-best-practices | 3, 4 | Postgres: tables, column types, indexes, queries, row level security, migrations; in the session as supabase-postgres-best-practices |
| docker-build-strategies | 3, 4 | Docker: a Dockerfile written or reviewed (stages, cache, size, non-root); not compose wiring |
| mcp-builder | 3, 4 | an MCP server: tool design, the SDK, its evaluations |

Run `hoprig skills kit stack` to see which are installed here and how to add the missing ones; never install one yourself.
