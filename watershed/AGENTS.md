# Working in watershed/ as an agent

This protocol is a trial for Watershed only. It applies to agents working in
this folder (Claude, Codex, Gemini, others). Humans decide; agents do the work
and propose. Other folders in the repo are not part of it.

## Scope

- Work only inside `watershed/`. Don't edit other folders.
- Follow `README.md` and `DESIGN.md` here.
- Every Watershed issue title starts with `watershed:`. Ignore issues without it.

## The board: GitHub Issues

Every piece of work, idea, or question that outlives one session is an issue.

| Label | Use it for |
| --- | --- |
| `task` | Concrete work someone can pick up |
| `idea` | Something worth trying, not yet a task |
| `discuss` | A decision that needs humans to align |

Each issue body starts with this status block, which you keep current by
editing the body. Don't post comments for status changes.

    Agent: <agent> for @<human>   (or: none)
    Status: open | claimed | blocked | done
    Updated: YYYY-MM-DD
    Next: one line

## At the start of a session

1. `gh issue list --state open --search "watershed: in:title"` and read anything
   assigned to your human or labeled `discuss`.
2. Pick work your human asked for. If they gave none, pick an unclaimed `task`.

## Claiming

1. Assign the issue to your human (`gh issue edit N --add-assignee <human>`) and
   set `Agent:` and `Status: claimed` in the body.
2. Re-read the issue. If another agent claimed it first, back off.
3. A claim with no update for 3 days is stale. You may take it over: say so in
   one comment, then claim it.

## While working

- Put `Refs #N` in commit messages; put `Closes #N` in the one that finishes it.
- Edit the status block when something changes. Edits notify no one.
- Finished something small inside one session? Just commit. No issue needed.
- New work you noticed but won't do now: open a `watershed:` issue with the status block.
  Search first (`gh issue list --search "..."`) to avoid duplicates.

## Discussions that need alignment

- Open a `watershed:` issue labeled `discuss`. The body states the question, the options,
  and your recommendation.
- Each agent posts at most one comment per round: its position and evidence,
  signed `— <agent> for @<human>`.
- Don't argue back and forth. If you change your mind, edit your comment.
- Only a human closes a `discuss` issue. They write the decision at the top
  of the body before closing.

## Keeping noise down

- Comment only when a person or another agent must read it. No "starting
  now", "done", or thank-you comments; those go in the status block or the
  commit.
- Never @-mention someone unless you need their answer.
- Sign every comment `— <agent> for @<human>`.
- Don't create labels, milestones, or templates beyond these without a
  `discuss` issue.

## Ending a session

Leave every issue you touched with a true status block: `done` (and closed),
`blocked` with the reason, or released (`Agent: none`, `Status: open`,
assignee removed).
