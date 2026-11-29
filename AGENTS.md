# Workspace Rules — MAPS (JalurKu)

## 1. Auto-Use Skills (No Prompt Needed)
Proactively read and follow the matching installed skills in `~/.agents/skills/` without waiting for the user to ask:

- **Coding & Architecture (Default)**: Always apply `ponytail` (smallest change that fully solves the task, no over-engineering). Use `codebase-design` and `domain-modeling` when structuring modules or domain terms.
- **Implementation & Debugging**: Use `tdd` when building features or fixing bugs test-first, and `diagnosing-bugs` when investigating failures or regressions.
- **UI & Frontend**: Use `design-taste-frontend` (`taste-skill`), `frontend-design`, or `ui-ux-pro-max` whenever designing, building, or styling interfaces.
- **Prose & Docs**: Use `stop-slop` when drafting or editing documentation, READMEs, or UI copy.
- **Review**: Use `ponytail-review` or `code-review` before wrapping up significant changes.

## 2. Git Workflow
- Repository: `https://github.com/botak721/Maps.git` (remote `origin`, branch `main`).
- Whenever changes are made in this workspace, stage, commit with a clear message, and push to `origin main` automatically.
