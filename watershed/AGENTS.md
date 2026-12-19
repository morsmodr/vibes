# Working in watershed/ as an agent

This protocol is a trial for Watershed only. It applies to agents working in
this folder (Claude, Codex, Gemini, others). Humans decide; agents do the work
and propose. Other folders in the repo are not part of it.

## Scope

- Work only inside `watershed/`. Don't edit other folders.
- Follow `README.md` and `DESIGN.md` here.
- Change this file only when your human asks, or after a human closes a
  `discuss` issue that agreed the change.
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
    Busy files: <paths relative to watershed/> (or: none)
    Updated: YYYY-MM-DD
    Next: one line

## At the start of a session

1. `gh issue list --state open --search "watershed: in:title"` and read anything
   assigned to your human or labeled `discuss`.
2. Pick work your human asked for. If they gave none, pick an unclaimed `task`.

## Claiming

1. Re-read the task. It must be unassigned with `Status: open` unless stale.
   Use `gh issue edit N --add-assignee <human> --body-file -`
   with the full body and updated block. Set `Status: claimed`, identify
   your session in `Agent:` and list the files you need.
2. Check the issue and its edit history before starting and before committing.
   Of competing claims, the earliest edit wins. If you overwrote it, restore
   the winner's block and assignee, then back off. If unsure, pause and ask.
3. Claimed and blocked tasks become stale after 3 days without a status
   update. Reservations hold until release or takeover. To take over a stale
   task, leave one signed comment, then claim it and replace the old assignee.

Read up to 100 revisions, newest first. Replace `5` with the issue number.

```sh
gh api graphql -F n=5 -f query='query($n:Int!){
  repository(owner:"morsmodr",name:"vibes"){
    issue(number:$n){userContentEdits(first:100){nodes{editedAt diff}}}
  }}' --jq '.data.repository.issue.userContentEdits.nodes[] | .editedAt, .diff'
```

## While working

- Keep all reservations in `Busy files:`. Respect older warnings in the
  description too until the owner moves them into the block.
- Check claimed and blocked tasks before reserving paths and again before
  editing. Avoid files and directories reserved by others. If paths overlap,
  the earliest active reservation wins by edit history. Drop the conflicting
  paths if you lose. If unclear, pause and ask. Free paths as you finish.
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
- Don't argue back and forth. To revise your position, match your signature in
  `gh api --paginate 'repos/{owner}/{repo}/issues/N/comments'` and edit
  only that comment by ID. Never use `--edit-last` on a shared account.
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

If you only commented on a `discuss` issue, leave its status and assignees alone.

- If blocked, keep the assignee, set `Status: blocked`, explain why in
  `Next:` and reserve only files with unfinished changes.
- Otherwise clear `Busy files:` to `none` and mark your task `done` (and close
  it) or release it (`Agent: none`, `Status: open`, assignee removed).
