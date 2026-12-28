// Document templates: plain Markdown, inserted at the cursor or into an empty file.
// The only substitution is {{date}}. Each one must open in rich mode (see test/catalog.test.ts),
// and be editable all over, so none uses footnotes, reference-style links or $$ math.

export interface DocumentTemplate {
  id: string;
  /** Where it is on an empty page. */
  group: "Write" | "Plan" | "When something breaks" | "For agents";
  label: string;
  description: string;
  /** Fields for the top of the file. One with fields can only start a file. */
  frontMatter?: string;
  markdown: string;
}

export const DOCUMENT_TEMPLATES: DocumentTemplate[] = [
  {
    id: "readme",
    group: "Write",
    label: "README",
    description: "Overview, install, usage, configuration",
    markdown: `# Project name

One sentence on what this project does and who it's for.

## Install

\`\`\`bash
npm install project-name
\`\`\`

## Usage

\`\`\`ts
import { thing } from "project-name";
\`\`\`

## Configuration

| Option | Default | Description |
| --- | --- | --- |
| \`option\` | \`false\` | What it changes |

## Contributing

Open an issue first for larger changes.

## License

MIT
`,
  },
  {
    id: "meeting-notes",
    group: "Write",
    label: "Meeting notes",
    description: "Attendees, agenda, decisions, action items",
    markdown: `# Meeting notes — {{date}}

**Attendees:**

## Agenda

- [ ] Topic one
- [ ] Topic two

## Notes

## Decisions

-

## Action items

- [ ] Owner — task — due date
`,
  },
  {
    id: "adr",
    group: "Plan",
    label: "Architecture decision record",
    description: "Status, context, decision, consequences",
    markdown: `# ADR: Title of the decision

**Status:** Proposed · **Date:** {{date}}

## Context

What problem are we solving, and what forces are at play?

## Decision

What we decided, in one or two sentences.

## Consequences

What becomes easier, and what becomes harder.

## Alternatives considered

| Option | Pros | Cons |
| --- | --- | --- |
| Option A |  |  |
| Option B |  |  |
`,
  },
  {
    id: "prd",
    group: "Plan",
    label: "PRD / feature spec",
    description: "Problem, goals, requirements, open questions",
    markdown: `# Feature name

## Problem

Who has this problem, and how do we know?

## Goals

-

## Non-goals

-

## User stories

- As a …, I want …, so that …

## Requirements

| # | Requirement | Priority |
| --- | --- | --- |
| 1 |  | Must |

## Open questions

- [ ]
`,
  },
  {
    id: "rfc",
    group: "Plan",
    label: "RFC / design doc",
    description: "Summary, motivation, design with diagram, rollout",
    markdown: `# RFC: Title

**Author:**  · **Date:** {{date}}

## Summary

## Motivation

## Design

\`\`\`mermaid
flowchart LR
  Client --> API --> Store
\`\`\`

## Rollout

1.

## Risks

-
`,
  },
  {
    id: "changelog",
    group: "Write",
    label: "Changelog entry",
    description: "Keep a Changelog sections",
    markdown: `## [x.y.z] - {{date}}

### Added

-

### Changed

-

### Fixed

-

### Removed

-
`,
  },
  {
    id: "bug-report",
    group: "When something breaks",
    label: "Bug report",
    description: "Steps, expected, actual, environment",
    markdown: `# Bug: Short description

## Steps to reproduce

1.
2.

## Expected

## Actual

## Environment

| Item | Value |
| --- | --- |
| Version |  |
| OS |  |

## Logs

\`\`\`text
\`\`\`
`,
  },
  {
    id: "runbook",
    group: "When something breaks",
    label: "Runbook",
    description: "Prerequisites, steps, rollback, contacts",
    markdown: `# Runbook: Task name

> [!NOTE]
> When to use this runbook, and what it changes.

## Prerequisites

- [ ]

## Steps

1.

## Rollback

1.

## Contacts

| Role | Name |
| --- | --- |
| Owner |  |
`,
  },
  {
    id: "pr-description",
    group: "Write",
    label: "PR description",
    description: "What, why, how to test",
    markdown: `## What

## Why

## How to test

1.

## Checklist

- [ ] Tests added or updated
- [ ] Docs updated
`,
  },
  {
    id: "postmortem",
    group: "When something breaks",
    label: "Incident postmortem",
    description: "Impact, timeline, root cause, follow-ups",
    markdown: `# Incident postmortem: Title

**Date:** {{date}} · **Severity:**

## Impact

## Timeline

| Time | Event |
| --- | --- |
|  |  |

## Root cause

## What went well

-

## Follow-ups

- [ ]
`,
  },
  {
    id: "weekly-status",
    group: "Write",
    label: "Weekly status",
    description: "Done, next, risks",
    markdown: `# Weekly status — {{date}}

## Done

-

## Next

-

## Risks and blockers

> [!WARNING]
>
`,
  },
  {
    id: "agents",
    group: "For agents",
    label: "AGENTS.md",
    description: "Instructions for coding agents: commands, style, limits",
    markdown: `# Project name

What this project is and who uses it, in one or two sentences.

## Commands

- Install: \`npm install\`
- Run: \`npm run dev\`
- Test: \`npm test\`
- Check before you finish: \`npm run lint\`

## Where things are

| Folder | What is in it |
| --- | --- |
| \`src/\` |  |
| \`test/\` |  |

## Code style

-

## Tests

-

## Limits

- Never commit secrets or \`.env\` files.
- Ask before you add a dependency.

## Pull requests

-
`,
  },
  {
    id: "skill",
    group: "For agents",
    label: "Agent skill (SKILL.md)",
    description: "Name and description, steps, rules, example",
    frontMatter: `---
name: # the same as its folder, such as my-skill
description: # what it does, and when to use it
---
`,
    markdown: `# Skill name

What this skill gets done, in one sentence.

## Steps

1. …
2. …
3. Check the result: …

## Rules

- Always …
- Never …

## Example

**Request:** …

**Result:** …
`,
  },
  {
    id: "cursor-rule",
    group: "For agents",
    label: "Cursor rule (.mdc)",
    description: "When it applies, do and don't, example",
    frontMatter: `---
description:
globs:
alwaysApply: false
---
`,
    markdown: `# Rule name

What this rule is for, in one sentence.

- Do …
- Don't …

## Example

\`\`\`ts
// Good

// Bad
\`\`\`
`,
  },
  {
    id: "spec-requirements",
    group: "Plan",
    label: "Spec: requirements",
    description: "requirements.md: what is needed, and how to check it",
    markdown: `# Requirements: Feature name

**Status:** Draft · **Date:** {{date}} · **Next:** [Design](design.md)

## Goal

Who needs this, and what it changes for them.

## Requirements

### R1: Short name

As a …, I want …, so that …

- When …, the system shall …
- If …, the system shall …

### R2: Short name

As a …, I want …, so that …

- When …, the system shall …

## Out of scope

-

## Open questions

- [ ]
`,
  },
  {
    id: "spec-design",
    group: "Plan",
    label: "Spec: design",
    description: "design.md: how it works, what changes, what can go wrong",
    markdown: `# Design: Feature name

**Status:** Draft · **Date:** {{date}} · **For:** [Requirements](requirements.md) · **Next:** [Tasks](tasks.md)

## Summary

## How it works

\`\`\`mermaid
flowchart LR
  User --> API --> Store
\`\`\`

## What changes

| Part | Change | Requirement |
| --- | --- | --- |
|  |  | R1 |

## Data

## When something goes wrong

| Case | What happens |
| --- | --- |
|  |  |

## Tests

-

## Decisions

| Decision | Why | Instead of |
| --- | --- | --- |
|  |  |  |
`,
  },
  {
    id: "spec-tasks",
    group: "Plan",
    label: "Spec: tasks",
    description: "tasks.md: a checklist an agent can work through",
    markdown: `# Tasks: Feature name

**For:** [Requirements](requirements.md) · [Design](design.md)

> [!NOTE]
> Do one task at a time, in this order. Tick it once its check passes.

## Prepare

- [ ] Task (R1)
  - Files:
  - Check:

## Build

- [ ] Task (R1)
  - Files:
  - Check:
- [ ] Task (R2)
  - Files:
  - Check:

## Finish

- [ ] All tests pass
- [ ] The docs are up to date
- [ ] Every requirement was checked
`,
  },
];

export function fillTemplate(markdown: string, now = new Date()): string {
  const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  return markdown.replaceAll("{{date}}", date);
}
