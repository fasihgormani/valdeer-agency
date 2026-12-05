
## YouTube automation

`.claude/skills/youtube-automation/` uploads and schedules videos, edits
metadata, pulls channel analytics and watches comments through the official
YouTube Data API v3 and YouTube Analytics API. It is plain Python 3.9+ with
no packages to install, and Claude can drive it as the `youtube-automation`
skill ("schedule this video for Friday 6 pm", "how did my channel do this
week", "any new comments?").

### Setup (about 10 minutes, once)

1. **Google Cloud project.** Go to <https://console.cloud.google.com/>,
   create a project (e.g. "valdeer-youtube").
2. **Turn on the APIs.** In *APIs & Services → Library*, enable
   **YouTube Data API v3** and **YouTube Analytics API**.
3. **Consent screen.** In *APIs & Services → OAuth consent screen* (Google
   Auth Platform), choose *External*, fill in the app name and your email,
   and add yourself under *Test users*. Then click **Publish app** so it is
   *In production*: while it stays in *Testing*, Google expires the refresh
   token after 7 days. For your own channel you do not need Google's
   verification; you will just click through an "unverified app" warning
   once.
4. **OAuth client.** In *Credentials → Create credentials → OAuth client ID*,
   pick **Desktop app**. Copy the client ID and client secret.
5. **`.env`.** In the repo root:
   ```bash
   cp .env.example .env      # .env is git-ignored
   # edit .env: set YOUTUBE_CLIENT_ID, YOUTUBE_CLIENT_SECRET, YOUTUBE_TIMEZONE
   ```
6. **Sign in once** with the Google account that owns the channel (opens a
   browser; run this on your own computer):
   ```bash
   python3 .claude/skills/youtube-automation/yt.py auth --save-env
   python3 .claude/skills/youtube-automation/yt.py whoami   # prints your channel name
   ```

All secrets live only in environment variables or `.env`; nothing secret is
committed. In CI or a server, set `YOUTUBE_CLIENT_ID`,
`YOUTUBE_CLIENT_SECRET` and `YOUTUBE_REFRESH_TOKEN` as secrets instead of a
`.env` file.

> **Public uploads need an audit.** Videos uploaded through an API project
> that Google has not audited are locked to *private*. Scheduling and
> private uploads work right away; to let uploads go public on their own,
> request the [YouTube API audit](https://support.google.com/youtube/contact/yt_api_form).
> Until then, upload with the tool and flip the video to public in YouTube
> Studio.

### Use

```bash
YT=".claude/skills/youtube-automation/yt.py"

# Upload now, or schedule it to go public later (time in YOUTUBE_TIMEZONE)
python3 $YT upload lesson1.mp4 --title "Lesson 1" --description-file lesson1.txt \
    --tags "deen,quran" --category 27 --thumbnail lesson1.jpg \
    --publish-at "2026-12-12 18:00" --dry-run      # drop --dry-run to send it

# Upload queue: add videos whenever, a scheduled job uploads them
python3 $YT queue add lesson2.mp4 --title "Lesson 2" --publish-at "2026-12-19 18:00"
python3 $YT queue list
python3 $YT queue run

# Edit an existing video
python3 $YT update VIDEO_ID --title "New title" --add-tags "ramadan"

# Analytics to youtube/analytics/*.json and *.csv
python3 $YT analytics --days 28 --by day --write
python3 $YT analytics --days 7 --by video --write

# Comments: only new ones, each reported once, with needs-reply / spam? flags
python3 $YT comments check --write
python3 $YT comments reply COMMENT_ID "JazakAllah khair!"
python3 $YT comments moderate COMMENT_ID rejected
```

Everything it writes goes to `youtube/` (git-ignored).

### Run it on a schedule

With cron on any always-on machine (run from the repo root so `.env` is found):

```cron
# every 30 minutes: upload anything due in the queue
*/30 * * * *  cd /path/to/valdeer-agency && python3 .claude/skills/youtube-automation/yt.py queue run >> youtube/cron.log 2>&1
# every hour: new comments
0 * * * *     cd /path/to/valdeer-agency && python3 .claude/skills/youtube-automation/yt.py comments check --write >> youtube/cron.log 2>&1
# every Monday 08:00: last week's numbers
0 8 * * 1     cd /path/to/valdeer-agency && python3 .claude/skills/youtube-automation/yt.py analytics --days 7 --by video --write >> youtube/cron.log 2>&1
```

Or ask Claude to set up a scheduled task that runs the same commands and
summarises the new comments and the weekly numbers for you.

### Limits worth knowing

- Uploads have their own quota of 100 calls a day; everything else shares
  10,000 units a day (reads cost 1, edits, thumbnails, replies and
  moderation 50). `queue run` stops at a quota error and retries the rest
  next time.
- Analytics lag by a day or two, so pulls end yesterday.
- Tests run offline: `python3 .claude/skills/youtube-automation/test_yt.py`.
