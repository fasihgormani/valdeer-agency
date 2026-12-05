# Tumbleberry Town: daily Short runbook

Channel: **Tumbleberry Town** (YouTube channel id `UCmWoFugwcfmOFPp1wKisihQ`), a kids' channel of original 3D
nursery rhymes starring Tumble, a purple berry. Every video is **made for kids**. Never use characters, songs, lyrics or
looks from other kids' channels. Work on branch `claude/project-thread-p33c4j`.

## 1. Pick today's rhyme
- `kids-channel/posted.json` lists what is already on the channel. `kids-channel/rhyme-studio/rhymes.json` lists every rhyme.
- Use the first rhyme in `rhymes.json` whose `id` is not in `posted.json` as a Short.
- If every rhyme has been posted, **write a new one** and append it to `rhymes.json`:
  - 6 lines, each speakable in under 2.5 s (about 7 to 9 words), AABBCC rhyme, simple words for ages 1 to 6, warm and kind.
  - Lines 1 to 5 introduce objects 1 to 5 (counting or colours); line 6 is a happy or sleepy ending.
  - `object`: one of `star apple duck balloon butterfly bee snowflake firefly raindrop`.
  - `setting`: one of `night summernight orchard pond sunset garden meadow snow rain`
    (`night` + acts `tuck`/`night` = bedtime with bed; `rain` + last act `rainbow`; `snow` + act `snowman` builds a snowman; `orchard` suits apples, `pond` suits ducks).
  - acts per line: `pop hello sway rise orbit flutter ground bounce fall row swim arc party snowman tuck night rainbow`.
  - Change the object/setting pairing, title, bpm (80 to 90) and key (0 to 11) from recent posts so uploads don't look templated.
    Vary the theme too (kindness, colours, weather, animals, bedtime, sharing). The original text must be your own writing.

## 2. Render
`bash kids-channel/daily.sh <rhyme-id>` (about 6 to 8 minutes). Output: `kids-channel/out/<date>-<id>.mp4` and a contact sheet
`kids-channel/out/<id>-sheet.jpg`. **Look at the contact sheet** before posting: Tumble visible, captions readable, nothing broken.
Then commit the MP4 to `kids-channel/videos/` and push, so it is reachable at
`https://raw.githubusercontent.com/fasihgormani/valdeer-agency/claude/project-thread-p33c4j/kids-channel/videos/<file>`.

## 3. Upload (made for kids, public)
Title: `<rhyme title> | <short theme> Rhyme for Kids`. Description: one friendly sentence, the six lines, `New rhymes every day on Tumbleberry Town.`, and 4 to 5 hashtags ending with `#shorts`.

Try in this order:
1. **Zapier** (works with the computer off): check `list_zapier_connections` for `YouTubeV4CLIAPI` and, for each connection, call
   `youtube_make_api_get_request` on `https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true` with that `connection_id`.
   Only if one returns channel id `UCmWoFugwcfmOFPp1wKisihQ`, call `youtube_upload_video` with that `connection_id`, `video` = the raw GitHub URL,
   `made_for_kids: true`, `privacy_status: public`, `category_id` for Education (27) or Film & Animation (1), `default_language: en`.
   Never upload to any other channel (an "AlphaLogics" connection exists: do not use it).
2. **YouTube Studio in Claude in Chrome** (needs Fasih's computer on): open
   `https://studio.youtube.com/channel/UCmWoFugwcfmOFPp1wKisihQ/videos/upload?d=ud` in a new tab, wait for `input[name=Filedata]`, then in page JS
   fetch the raw GitHub MP4 asynchronously (store progress in `window.__up`, don't await in one call: Fasih's connection is slow),
   build a `File`, set it on the input with a `DataTransfer` and dispatch `change`. Fill title and description, choose
   "Yes, it's made for kids", Next three times, choose Public, Publish, and read the Shorts link from the "Video published" dialog.
3. If neither works, don't retry in a loop: leave the MP4 committed and report that it is ready to post.

## 4. Record
Append `{date, kind, rhyme, title, url}` to `posted.json`, commit and push. Report the link in one or two lines.
