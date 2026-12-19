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
| 2026-12-17 – 2026-12-19 | Decision record 0007 (one row per sensor pack) was decided and drafted by the owner; AI merged it onto the current documents, and the owner chose each open point (pack identification, multi-pack timeline, `align` ties: the earlier reading) | Project tech lead | Decision record 0007 |
