---
name: youtube-automation
description: >-
  YouTube automation for the user's channel through the YouTube Data and
  Analytics APIs. Uploads videos with title, description, tags, thumbnail and
  playlist, schedules them to go public at a set time, keeps an upload queue
  that a cron job or scheduled task drains, edits metadata of existing videos,
  pulls channel analytics (by day, by video, by country) to JSON and CSV, and
  checks new comments once each, flagging questions and likely spam, with
  replies and moderation on the user's yes. Credentials come only from env
  vars or a git-ignored .env. Use when the user says "upload this video",
  "schedule my video", "queue these uploads", "change the title", "add tags",
  "how is my channel doing", "YouTube analytics", "top videos this week",
  "any new comments", "reply to that comment", "hide that spam", or "connect
  my YouTube".
argument-hint: "[upload|queue|update|analytics|comments] ..."
---

# youtube-automation

`${CLAUDE_SKILL_DIR}` is this skill's folder. Run commands from the repo root
so `.env` and the `youtube/` data folder are found.

```bash
python3 "${CLAUDE_SKILL_DIR}/yt.py" whoami                       # is the channel connected?
python3 "${CLAUDE_SKILL_DIR}/yt.py" upload FILE --title "..." --description-file d.txt \
    --tags "a,b" --publish-at "2026-12-10 18:00" --thumbnail t.jpg --playlist PL... [--dry-run]
python3 "${CLAUDE_SKILL_DIR}/yt.py" queue add FILE --title "..." --publish-at "..."
python3 "${CLAUDE_SKILL_DIR}/yt.py" queue list | run | remove q3
python3 "${CLAUDE_SKILL_DIR}/yt.py" update VIDEO_ID --title "..." --add-tags "x,y" [--dry-run]
python3 "${CLAUDE_SKILL_DIR}/yt.py" analytics --days 28 --by day|video|country|total --write
python3 "${CLAUDE_SKILL_DIR}/yt.py" comments check [--write] [--held] [--peek]
python3 "${CLAUDE_SKILL_DIR}/yt.py" comments reply COMMENT_ID "text"
python3 "${CLAUDE_SKILL_DIR}/yt.py" comments moderate COMMENT_ID held|rejected|published
```

## Rules

- Never print, echo, commit or paste the client secret or refresh token. If
  `whoami` says a variable is missing, point the user to the README's YouTube
  setup section; `yt.py auth --save-env` must be run by the user on their own
  computer because it opens a Google sign-in page.
- Anything public is the user's call. Before `upload` or `queue add` with
  `--privacy public`, before `comments reply`, and before `comments moderate`,
  show the exact title / text / comment and get a yes. Run `--dry-run` first
  for uploads and updates and show the metadata.
- Default privacy is `private`. `--publish-at` uploads private and YouTube
  flips it to public at that time. Times without a zone are in
  `YOUTUBE_TIMEZONE`.
- An unverified Google Cloud project can only upload as private (YouTube
  locks them). If uploads come back locked private, say so; it is fixed by
  the API audit, not by retrying.
- Quota: uploads have their own bucket of 100 calls a day; everything else
  shares 10,000 units a day (a thumbnail, playlist add, metadata update,
  reply or moderation is 50 units, reads are 1). YouTube also has its own
  per-channel upload limit. `queue run` stops at the first quota or upload
  limit error and leaves the rest pending for the next run.

## Files (all under `youtube/`, git-ignored)

| file | what |
| --- | --- |
| `queue.json` | queued uploads with status pending / uploaded / failed |
| `analytics/<by>_<start>_<end>.json` / `.csv` | analytics pulls |
| `state/comments.json` | comment ids already reported |
| `comments-new.json` | the last batch of new comments (`--write`) |

## Comment flags

`needs-reply` when a comment has a question mark or words in
`YOUTUBE_COMMENT_FLAGS` (comma separated; default: how, where, when, link,
price, collab, sponsor). `spam?` for messenger / crypto / giveaway bait or two
or more links. Flags are hints for the user, never automatic moderation.

## Tests

`python3 .claude/skills/youtube-automation/test_yt.py` runs offline against a
fake YouTube.
