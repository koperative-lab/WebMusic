# WebMusic agent toolkit

Project-local skills, workflow entry points and tool recommendations.
[AGENTS.md](../AGENTS.md) is the instruction entry point. The
[development documentation](README.md) beside this file owns the project's
accepted design, current status and verification policy.

## Start here

| Resource | Use |
|---|---|
| [Tool recommendations](TOOLS.md) | Choose existing tools first; identify useful additions and what they would prove |
| [Rule ownership](rules/README.md) | Find the authoritative rule and its existing mechanical check |
| [Component review skill](skills/webmusic-component-review/SKILL.md) | Review musical algorithms, lifecycle and component boundaries |
| [Frontend skill](skills/webmusic-frontend-review/SKILL.md) | Build or review any visible UI to the required [visual design](design/VISUAL-DESIGN.md); inspect rendering, responsive composition and UIKit reuse |
| [Documentation maintenance skill](skills/webmusic-docs-maintenance/SKILL.md) | Align public contracts, examples, navigation and generated indexes |
| [Component review workflow](workflows/component-review.md) | Run an architecture/algorithm phase, including Audio-specific evidence |
| [Frontend review workflow](workflows/frontend-review.md) | Run the rendered UI acceptance phase |
| [Documentation workflow](workflows/docs-maintenance.md) | Reconcile references and verify a documentation change |

For the next Audio review, start with the component review skill and the agreed
capability. Apply frontend review when that phase is in scope. The
[Score workflow and Audio brief](log/2026-09-09-score-review-workflow.md)
explain the reusable sequence; current Audio behavior still requires inspection.

## What is usable now

The three skills and workflows are instruction resources ready to read by path.
No new browser dependency, MCP server, scheduled task, hook or command-approval
policy is installed by this toolkit.

For example, give the agent this request from the repository:

```text
Read .agents/skills/webmusic-component-review/SKILL.md and use it to review
Audio/play algorithms and component architecture. Keep frontend acceptance
for the next phase. Preserve the current working-tree changes.
```

`.agents/skills/` at the repository root is the project skill location that
Codex and VS Code document, so a client that reads it lists the three skills
without further setup. Verify discovery in the client you use; a file existing
here does not put it in the skill picker of a client that reads another
directory.

For such a client, link each named skill directory from its supported
location to the canonical directory here. Preserve existing client settings
and do not maintain copied skill bodies. These skills reference this
repository and are not standalone global skills. Client-specific directories
stay out of the repository; a team-shared client adapter would need an
intentional ignore-policy change.

## Keep the toolkit small

Skill descriptions select a task; workflows explain the procedure; rules link
to their owner. A new accepted contract belongs in its owning design
document, not only in a skill.
Put findings in [audits](audits/README.md), work records in
[log](log/README.md), and remaining work in [STATUS](STATUS.md).

Add a helper script only for repeated, demonstrated work. Reuse root package
scripts instead of maintaining a second build/test runner. Client-specific
subagents, hooks and MCP configuration can be added when an actual workflow
needs them; this recommendation set does not change execution permissions.

When adding a resource, link it here or from an existing workflow. Run
`npm run docs:sync` and the documentation checks in
[Development](DEVELOPMENT.md). `.agents/` Markdown participates in the
repository inventory, local-link validation and maintained-navigation check.
