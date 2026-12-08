# SXC: Skill Execution Contract

**Status: proposed open standard.** This draft can be read and used independently of any tool, package registry, or agent framework. The [English](sxc-cheatsheet-en.png) and [Russian](sxc-cheatsheet-ru.png) cheatsheets summarize it; this text defines the contract.

SXC pairs a `SKILL.md` that teaches an agent how to work with a tool and a standalone, non-interactive CLI that performs the work. The skill is optional at execution time. A human, agent, or CI job can invoke the same command directly.

**Must** marks a requirement; **should** marks a recommendation that can be adapted to the tool.

## What a tool provides

- **Discoverable skill.** `SKILL.md` must explain when to use the tool, how to obtain and verify it, how to complete a typical task, and how to update or remove it. Any required references must remain usable when the skill is installed outside its source repository.
- **Standalone command.** The CLI must run non-interactively in user space, without administrator privileges or a mandatory agent SDK, host-specific extension, or companion server. Any runtime, network access, and credentials the underlying task requires must be documented. An optional interactive interface may coexist with the CLI.
- **Operational help.** `tool --help` and subcommand help should make the operation discoverable together. The help must provide enough information to complete a representative task without the skill: required inputs, a usable example, expected output, and any material side effects or prerequisites. Commands must report failures through exit status and diagnostics. Structured output is recommended where callers consume results programmatically.
- **Pinnable distribution.** The tool must be obtainable at an explicit release version or immutable revision. The instructions must identify the distribution source and a way to verify the version being run. The same release should work for humans, agents, and CI.

## Lifecycle

1. **Obtain.** Follow the documented, user-space installation or launch path for the intended version. Use the package manager or distribution process appropriate to the tool.
2. **Verify.** Check the release identity and reported version before use. Verify checksums or signatures when the distribution supplies them.
3. **Operate.** Select the command from its help, pass explicit inputs, and check its result and exit status. Respect the caller's permissions and documented side effects.
4. **Update.** Choose the intended replacement version, review relevant compatibility notes, and verify the version again before using it. Instructions should distinguish changing a one-off version pin from updating an installed tool.
5. **Remove.** Document how to remove the installed tool and skill, if applicable. Distinguish tool-owned files from user data and shared caches. When nothing was installed persistently, say so.

An agent's ability to perform a lifecycle step does not authorize it to install software, alter data, or remove files without the permission required by its host and user.

## Self-sufficiency test

Give a fresh operator or agent a representative task, the input it needs, and access to the pinned CLI. Do not provide `SKILL.md`, its references, or a command transcript. Starting at `tool --help`, the operator must discover the workflow, complete the task, and verify its result. Judge the intended effects and any data that must remain unchanged, not just whether a command returned zero. Keep the task and observed result as evidence if claiming conformance.

## Relationship to MCP

SXC defines how a CLI and its operating instructions are distributed and used together. It does not define a wire protocol, shared tool schemas, session handling, or a permission model. MCP defines interactions between clients and servers; a project can use MCP and also distribute an SXC-style CLI. Neither is required to implement the other.
