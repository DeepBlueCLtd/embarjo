# AI contributions and human verification

This record states, in general terms, how AI tools contribute to this project, and lists
each occasion on which a human verified that work. It is updated as part of the review
checklist (`CONTRIBUTING.md`) and linked from every release report.

## General nature of AI contributions

- **Tools:** Claude (Anthropic), used through Claude Code and the Claude apps.
- **What AI produces:** drafts of requirements, decision records and plans; research
  spikes (throwaway code and findings); application code; tests; documentation; and
  independent reviews of documents and pull requests by fresh AI sessions.
- **What AI does not do:** approve requirements or decisions, sign off changes to
  interfaces or user data, approve releases, or validate the science of models.
- **Information processed:** project documents and synthetic data. Real customer data and
  names are not given to AI tools.

## Human verification log

| Date | What was verified | By | Evidence |
|---|---|---|---|
| 2026-12-09 – 2026-12-10 | All decisions recorded in the SRD v1.0 draft, decision records 0001 and 0002, the delivery plan and this strategy were made by the owner in discussion; AI drafted the text | Project tech lead | `docs/history.md`; decision records |
| 2026-12-10 | Two independent AI document reviews and one AI strategy review were read; each finding was accepted or rejected by the owner | Project tech lead | Decision record 0002 |
| 2026-12-19 | The verification environment's design (decision record 0008) was chosen by the owner in a recorded interview and reviewed as a slide deck in three versions; the owner ran the two-interpreter spike on their own iPad and Chromebox. AI drafted the record and wrote the code; the contract and requirement changes await sign-off | Project tech lead | Decision record 0008 |
| 2026-12-17 – 2026-12-19 | Decision record 0007 (one row per sensor pack) was decided and drafted by the owner; AI merged it onto the current documents, and the owner chose each open point (pack identification, multi-pack timeline, `align` ties: the earlier reading) | Project tech lead | Decision record 0007 |
| 2026-12-22 | The screen layout (decision record 0009) was chosen by the owner from three compared approaches, tried by the owner as a prototype and then as the default on the mock with synthetic trips, and accepted; not yet reviewed by analysts | Project tech lead | Decision record 0009, PRs 31 and 32 |
| 2026-12-23 | Decision record 0010 (Timeline and Scatter plot) was decided by the owner in discussion, tried by the owner in the preview on the mock with synthetic trips, and accepted; not yet reviewed by analysts | Project tech lead | Decision record 0010, PR 33 |
| 2026-12-26 | The software project plan and software quality plan (`docs/project-plan.md`, `docs/quality-plan.md`) were asked for by the owner, who set their form (one page each: tables, diagrams, checklists, on public standards' outlines), read both and judged them satisfactory. The owner set up the protection of main that the quality plan records. AI drafted the text; not yet reviewed by the business's quality staff | Project tech lead | PR 54 |
