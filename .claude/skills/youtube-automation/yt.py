#!/usr/bin/env python3
"""YouTube automation for valdeer-agency. Standard library only.

    python3 yt.py auth                                   # one time: get a refresh token
    python3 yt.py whoami                                 # which channel the token belongs to

    python3 yt.py upload video.mp4 --title "..." --description-file desc.txt \
        --tags "deen,quran" --privacy private --publish-at "2026-12-10 18:00" \
        --thumbnail thumb.jpg --playlist PLxxxx
    python3 yt.py queue add video.mp4 --title "..." --publish-at "2026-12-10 18:00"
    python3 yt.py queue list
    python3 yt.py queue run                              # upload every pending item (cron this)
    python3 yt.py update VIDEO_ID --title "..." --add-tags "ramadan"

    python3 yt.py analytics --days 28 --by day --write   # -> youtube/analytics/...
    python3 yt.py analytics --days 7 --by video --write

    python3 yt.py comments check --write                 # new comments since last check, once each
    python3 yt.py comments reply COMMENT_ID "JazakAllah khair!"
    python3 yt.py comments moderate COMMENT_ID held|rejected|published

Credentials come from the environment (or a git-ignored .env file in the
working folder): YOUTUBE_CLIENT_ID, YOUTUBE_CLIENT_SECRET, YOUTUBE_REFRESH_TOKEN.
Nothing secret is written to disk by this script except by `auth --save-env`,
which writes to .env (git-ignored).

Times without a zone are read in YOUTUBE_TIMEZONE (default UTC), for example
"Asia/Karachi". Data lives in ./youtube/ (YOUTUBE_DATA_DIR to move it).
"""
import argparse
import base64
import csv
import datetime as dt
import hashlib
import http.server
import json
import mimetypes
import os
import secrets
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

try:
    from zoneinfo import ZoneInfo
except ImportError:  # pragma: no cover
    ZoneInfo = None

API = "https://www.googleapis.com/youtube/v3"
UPLOAD_API = "https://www.googleapis.com/upload/youtube/v3"
ANALYTICS_API = "https://youtubeanalytics.googleapis.com/v2/reports"
TOKEN_URL = "https://oauth2.googleapis.com/token"
AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
SCOPES = [
    "https://www.googleapis.com/auth/youtube.upload",
    "https://www.googleapis.com/auth/youtube.force-ssl",   # metadata edits, comment replies and moderation
    "https://www.googleapis.com/auth/yt-analytics.readonly",
]
UA = "valdeer-youtube-automation/1.0"
PRIVACY = ("private", "unlisted", "public")
MODERATION = {"held": "heldForReview", "rejected": "rejected", "published": "published"}
DEFAULT_FLAGS = ["?", "how", "where", "when", "link", "price", "collab", "sponsor"]
SPAM_WORDS = ["whatsapp", "telegram", "crypto", "investment", "dm me", "giveaway", "+1", "t.me/"]
CHUNK = 8 * 1024 * 1024

_urlopen = urllib.request.urlopen   # tests swap these two
_sleep = time.sleep


class YTError(Exception):
    pass


# ---------------------------------------------------------------- config

def load_dotenv(path=".env"):
    """KEY=VALUE lines into os.environ, never overriding what is already set."""
    if not os.path.isfile(path):
        return
    with open(path, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            k = k.strip().removeprefix("export ").strip()
            v = v.strip().strip('"').strip("'")
            os.environ.setdefault(k, v)


def env(name, required=True):
    v = os.environ.get(name, "").strip()
    if required and not v:
        raise YTError("%s is not set. See the YouTube section of the README for setup." % name)
    return v


def read_json(path, default):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except FileNotFoundError:
        return default


def write_json(path, obj):
    os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(obj, f, indent=2, ensure_ascii=False)
        f.write("\n")
    os.replace(tmp, path)


def local_zone():
    name = os.environ.get("YOUTUBE_TIMEZONE", "UTC")
    if ZoneInfo is None:
        return dt.timezone.utc
    try:
        return ZoneInfo(name)
    except Exception:
        raise YTError("YOUTUBE_TIMEZONE=%r is not a time zone name like Asia/Karachi" % name)


def parse_time(text):
    """'2026-12-10 18:00' (local zone) or full ISO 8601 -> aware datetime."""
    t = text.strip().replace("T", " ").replace("Z", "+00:00")
    for fmt in ("%Y-%m-%d %H:%M:%S%z", "%Y-%m-%d %H:%M%z", "%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M"):
        try:
            d = dt.datetime.strptime(t, fmt)
        except ValueError:
            continue
        return d if d.tzinfo else d.replace(tzinfo=local_zone())
    raise YTError("could not read the time %r; use 'YYYY-MM-DD HH:MM'" % text)


def rfc3339(d):
    return d.astimezone(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def now_utc():
    return dt.datetime.now(dt.timezone.utc)


# ---------------------------------------------------------------- HTTP

def _request(method, url, body=None, headers=None, timeout=60):
    """(status, headers, text). Network failures are YTError."""
    h = {"User-Agent": UA}
    h.update(headers or {})
    req = urllib.request.Request(url, data=body, headers=h, method=method)
    try:
        with _urlopen(req, timeout=timeout) as r:
            return r.status, dict(r.headers), r.read().decode("utf-8", "replace")
    except urllib.error.HTTPError as e:
        try:
            text = e.read().decode("utf-8", "replace")
        except Exception:
            text = ""
        return e.code, dict(e.headers or {}), text
    except urllib.error.URLError as e:
        raise YTError("could not reach %s: %s" % (urllib.parse.urlsplit(url).netloc, e.reason))


def _api_error(code, text):
    try:
        err = json.loads(text).get("error", {})
        msg = err.get("message") if isinstance(err, dict) else str(err)
        reason = ((err.get("errors") or [{}])[0].get("reason") if isinstance(err, dict) else "") or ""
    except Exception:
        msg, reason = text[:300], ""
    hint = ""
    if reason == "quotaExceeded":
        hint = " (daily API quota is used up; it resets at midnight Pacific time)"
    elif code == 401:
        hint = " (the refresh token may be revoked; run `yt.py auth` again)"
    elif reason == "uploadLimitExceeded":
        hint = " (YouTube's daily upload limit for this channel)"
    return YTError("YouTube API HTTP %d: %s%s" % (code, msg or reason or "error", hint))


class Client:
    def __init__(self):
        self.client_id = env("YOUTUBE_CLIENT_ID")
        self.client_secret = env("YOUTUBE_CLIENT_SECRET")
        self.refresh_token = env("YOUTUBE_REFRESH_TOKEN")
        self._token = None
        self._expires = 0.0

    def token(self):
        if self._token and time.time() < self._expires - 60:
            return self._token
        body = urllib.parse.urlencode({
            "client_id": self.client_id, "client_secret": self.client_secret,
            "refresh_token": self.refresh_token, "grant_type": "refresh_token",
        }).encode()
        code, _, text = _request("POST", TOKEN_URL, body,
                                 {"Content-Type": "application/x-www-form-urlencoded"})
        if code != 200:
            raise YTError("could not refresh the access token (HTTP %d): %s. "
                          "Run `yt.py auth` again." % (code, text[:200]))
        j = json.loads(text)
        self._token = j["access_token"]
        self._expires = time.time() + int(j.get("expires_in", 3600))
        return self._token

    def call(self, method, url, params=None, body=None, headers=None, raw=False, retries=3):
        if params:
            url += ("&" if "?" in url else "?") + urllib.parse.urlencode(params, doseq=True)
        h = {"Authorization": "Bearer " + self.token()}
        if body is not None and not raw:
            body = json.dumps(body).encode()
            h["Content-Type"] = "application/json"
        h.update(headers or {})
        for attempt in range(retries + 1):
            code, rh, text = _request(method, url, body, h)
            if code in (500, 502, 503, 504) and attempt < retries:
                _sleep(2 ** attempt)
                continue
            if code >= 400:
                raise _api_error(code, text)
            return code, rh, (json.loads(text) if text.strip() else {})

    def get(self, path, **params):
        return self.call("GET", API + path, params)[2]


# ---------------------------------------------------------------- auth

def cmd_auth(args):
    """Installed-app OAuth with a loopback redirect and PKCE."""
    client_id = env("YOUTUBE_CLIENT_ID")
    client_secret = env("YOUTUBE_CLIENT_SECRET")
    verifier = secrets.token_urlsafe(64)
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
    state = secrets.token_urlsafe(16)
    got = {}

    class Handler(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            q = urllib.parse.parse_qs(urllib.parse.urlsplit(self.path).query)
            got.update({k: v[0] for k, v in q.items()})
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.end_headers()
            self.wfile.write(b"<h2>Done. You can close this tab and go back to the terminal.</h2>")

        def log_message(self, *a):
            pass

    server = http.server.HTTPServer(("127.0.0.1", args.port), Handler)
    redirect = "http://127.0.0.1:%d" % server.server_address[1]
    url = AUTH_URL + "?" + urllib.parse.urlencode({
        "client_id": client_id, "redirect_uri": redirect, "response_type": "code",
        "scope": " ".join(SCOPES), "access_type": "offline", "prompt": "consent",
        "state": state, "code_challenge": challenge, "code_challenge_method": "S256",
    })
    print("Open this link, sign in with the Google account that owns the channel, and allow access:\n")
    print(url + "\n")
    try:
        import webbrowser
        webbrowser.open(url)
    except Exception:
        pass
    while "code" not in got and "error" not in got:
        server.handle_request()
    server.server_close()
    if "error" in got:
        raise YTError("Google answered: %s" % got["error"])
    if got.get("state") != state:
        raise YTError("the sign-in answer did not match this request; run auth again")
    body = urllib.parse.urlencode({
        "code": got["code"], "client_id": client_id, "client_secret": client_secret,
        "redirect_uri": redirect, "grant_type": "authorization_code", "code_verifier": verifier,
    }).encode()
    code, _, text = _request("POST", TOKEN_URL, body, {"Content-Type": "application/x-www-form-urlencoded"})
    if code != 200:
        raise YTError("token exchange failed (HTTP %d): %s" % (code, text[:300]))
    refresh = json.loads(text).get("refresh_token")
    if not refresh:
        raise YTError("Google sent no refresh token; remove the app at "
                      "https://myaccount.google.com/permissions and run auth again")
    if args.save_env:
        lines = []
        if os.path.isfile(".env"):
            with open(".env", encoding="utf-8") as f:
                lines = [l for l in f.read().splitlines() if not l.startswith("YOUTUBE_REFRESH_TOKEN=")]
        lines.append("YOUTUBE_REFRESH_TOKEN=" + refresh)
        with open(".env", "w", encoding="utf-8") as f:
            f.write("\n".join(lines) + "\n")
        os.chmod(".env", 0o600)
        print("Saved YOUTUBE_REFRESH_TOKEN to .env (git-ignored).")
    else:
        print("Your refresh token (keep it secret, put it in .env or your secret store):\n")
        print("YOUTUBE_REFRESH_TOKEN=" + refresh)


def cmd_whoami(args, c=None):
    c = c or Client()
    j = c.get("/channels", part="snippet,statistics", mine="true")
    items = j.get("items") or []
    if not items:
        raise YTError("this Google account has no YouTube channel")
    ch = items[0]
    s = ch.get("statistics", {})
    print("%s  (%s)" % (ch["snippet"]["title"], ch["id"]))
    print("subscribers %s · videos %s · views %s" % (
        s.get("subscriberCount", "hidden"), s.get("videoCount"), s.get("viewCount")))
    return ch


def channel_id(c):
    cid = os.environ.get("YOUTUBE_CHANNEL_ID", "").strip()
    if cid:
        return cid
    items = c.get("/channels", part="id", mine="true").get("items") or []
    if not items:
        raise YTError("this Google account has no YouTube channel")
    return items[0]["id"]


# ---------------------------------------------------------------- uploads

def build_metadata(title, description="", tags=None, category="22", privacy="private",
                   publish_at=None, made_for_kids=False, language=None):
    if not title or len(title) > 100:
        raise YTError("a title is required and must be at most 100 characters")
    if "<" in title or ">" in title:
        raise YTError("YouTube does not allow < or > in titles")
    if len(description.encode("utf-8")) > 5000:
        raise YTError("the description is over YouTube's 5000-byte limit")
    tags = [t.strip() for t in (tags or []) if t.strip()]
    if sum(len(t) + (2 if " " in t else 0) for t in tags) + max(len(tags) - 1, 0) > 500:
        raise YTError("tags add up to more than YouTube's 500-character limit")
    if privacy not in PRIVACY:
        raise YTError("privacy must be one of %s" % ", ".join(PRIVACY))
    status = {"privacyStatus": privacy, "selfDeclaredMadeForKids": bool(made_for_kids)}
    if publish_at:
        when = parse_time(publish_at) if isinstance(publish_at, str) else publish_at
        if when <= now_utc():
            raise YTError("--publish-at %s is in the past" % rfc3339(when))
        # YouTube only honours publishAt on a private video; it flips to public at that time.
        status["privacyStatus"] = "private"
        status["publishAt"] = rfc3339(when)
    snippet = {"title": title, "description": description, "tags": tags, "categoryId": str(category)}
    if language:
        snippet["defaultLanguage"] = snippet["defaultAudioLanguage"] = language
    return {"snippet": snippet, "status": status}


def _range_end(headers):
    """Next byte to send, from a 308's 'Range: bytes=0-N' (no header = nothing stored yet)."""
    rng = headers.get("Range") or headers.get("range") or ""
    try:
        return int(rng.rsplit("-", 1)[1]) + 1
    except (IndexError, ValueError):
        return 0


def _resumable_put(c, session_url, path):
    total = os.path.getsize(path)
    ctype = mimetypes.guess_type(path)[0] or "video/*"
    offset = 0
    tries = 0
    with open(path, "rb") as f:
        while True:
            f.seek(offset)
            chunk = f.read(CHUNK)
            end = offset + len(chunk) - 1
            headers = {"Authorization": "Bearer " + c.token(), "Content-Type": ctype,
                       "Content-Length": str(len(chunk)),
                       "Content-Range": "bytes %d-%d/%d" % (offset, end, total)}
            code, rh, text = _request("PUT", session_url, chunk, headers, timeout=300)
            if code in (200, 201):
                return json.loads(text)
            if code == 308:
                offset = _range_end(rh)
                tries = 0
                pct = 100 * offset // total if total else 100
                print("  uploaded %d%%" % pct, file=sys.stderr)
                continue
            if code in (500, 502, 503, 504) and tries < 5:
                tries += 1
                _sleep(2 ** tries)
                # ask how much YouTube already has, then carry on from there
                code2, rh2, _ = _request("PUT", session_url, b"", {
                    "Authorization": "Bearer " + c.token(), "Content-Length": "0",
                    "Content-Range": "bytes */%d" % total})
                offset = _range_end(rh2) if code2 == 308 else 0
                continue
            raise _api_error(code, text)


def upload(c, path, meta, thumbnail=None, playlist=None):
    if not os.path.isfile(path):
        raise YTError("no video file at %s" % path)
    total = os.path.getsize(path)
    ctype = mimetypes.guess_type(path)[0] or "video/*"
    _, rh, _ = c.call("POST", UPLOAD_API + "/videos",
                      {"uploadType": "resumable", "part": "snippet,status"}, meta,
                      {"X-Upload-Content-Length": str(total), "X-Upload-Content-Type": ctype})
    session = rh.get("Location") or rh.get("location")
    if not session:
        raise YTError("YouTube did not start an upload session")
    video = _resumable_put(c, session, path)
    vid = video["id"]
    if thumbnail:
        set_thumbnail(c, vid, thumbnail)
    if playlist:
        add_to_playlist(c, vid, playlist)
    return video


def set_thumbnail(c, video_id, path):
    if not os.path.isfile(path):
        raise YTError("no thumbnail at %s" % path)
    if os.path.getsize(path) > 2 * 1024 * 1024:
        raise YTError("thumbnails must be 2 MB or smaller")
    with open(path, "rb") as f:
        data = f.read()
    c.call("POST", UPLOAD_API + "/thumbnails/set", {"videoId": video_id}, data,
           {"Content-Type": mimetypes.guess_type(path)[0] or "image/jpeg"}, raw=True)


def add_to_playlist(c, video_id, playlist_id):
    c.call("POST", API + "/playlistItems", {"part": "snippet"}, {"snippet": {
        "playlistId": playlist_id, "resourceId": {"kind": "youtube#video", "videoId": video_id}}})


def _read_desc(args):
    if getattr(args, "description_file", None):
        with open(args.description_file, encoding="utf-8") as f:
            return f.read()
    return getattr(args, "description", None) or ""


def _split_tags(s):
    return [t.strip() for t in (s or "").split(",") if t.strip()]


def _meta_from_args(args):
    return build_metadata(args.title, _read_desc(args), _split_tags(args.tags), args.category,
                          args.privacy, args.publish_at, args.made_for_kids, args.language)


def _report_upload(video, meta):
    vid = video["id"]
    st = meta["status"]
    when = (" · goes public %s" % st["publishAt"]) if st.get("publishAt") else ""
    print("uploaded %s  https://youtu.be/%s  (%s%s)" % (meta["snippet"]["title"], vid, st["privacyStatus"], when))


def cmd_upload(args, c=None):
    meta = _meta_from_args(args)
    if args.dry_run:
        print(json.dumps(meta, indent=2, ensure_ascii=False))
        return meta
    c = c or Client()
    video = upload(c, args.file, meta, args.thumbnail, args.playlist)
    _report_upload(video, meta)
    return video


def queue_path():
    return os.path.join(os.environ.get("YOUTUBE_DATA_DIR") or "youtube", "queue.json")


def cmd_queue(args, c=None):
    path = queue_path()
    q = read_json(path, [])
    if args.queue_cmd == "add":
        meta = _meta_from_args(args)   # validates now, not at 3 a.m.
        if not os.path.isfile(args.file):
            raise YTError("no video file at %s" % args.file)
        item = {"id": "q%d" % (max([int(i["id"][1:]) for i in q] or [0]) + 1),
                "file": os.path.abspath(args.file), "meta": meta,
                "thumbnail": os.path.abspath(args.thumbnail) if args.thumbnail else None,
                "playlist": args.playlist,
                "upload_after": rfc3339(parse_time(args.upload_after)) if args.upload_after else None,
                "status": "pending", "added": rfc3339(now_utc())}
        q.append(item)
        write_json(path, q)
        print("queued %s: %s" % (item["id"], meta["snippet"]["title"]))
        return item
    if args.queue_cmd == "list":
        if not q:
            print("the queue is empty")
        for i in q:
            st = i["meta"]["status"]
            print("%-4s %-8s %-40s publish %s%s" % (
                i["id"], i["status"], i["meta"]["snippet"]["title"][:40],
                st.get("publishAt") or st["privacyStatus"],
                ("  https://youtu.be/" + i["video_id"]) if i.get("video_id") else
                ("  error: " + i["error"]) if i.get("error") else ""))
        return q
    if args.queue_cmd == "remove":
        q2 = [i for i in q if not (i["id"] == args.item and i["status"] != "uploaded")]
        if len(q2) == len(q):
            raise YTError("no pending item %s" % args.item)
        write_json(path, q2)
        print("removed %s" % args.item)
        return q2
    # run
    due = [i for i in q if i["status"] in ("pending", "failed")
           and (not i.get("upload_after") or parse_time(i["upload_after"]) <= now_utc())]
    if not due:
        print("nothing due")
        return []
    c = c or Client()
    done = []
    for i in due:
        meta = i["meta"]
        pa = meta["status"].get("publishAt")
        if pa and parse_time(pa) <= now_utc():
            # the slot passed while it sat in the queue: publish on upload instead of failing
            meta["status"].pop("publishAt")
            meta["status"]["privacyStatus"] = "public"
        try:
            video = upload(c, i["file"], meta, i.get("thumbnail"), i.get("playlist"))
        except YTError as e:
            i["status"], i["error"] = "failed", str(e)
            write_json(path, q)
            print("%s failed: %s" % (i["id"], e), file=sys.stderr)
            if "quota" in str(e) or "uploadLimit" in str(e):
                break
            continue
        i.update(status="uploaded", video_id=video["id"], uploaded=rfc3339(now_utc()))
        i.pop("error", None)
        write_json(path, q)
        _report_upload(video, meta)
        done.append(i)
    return done


def cmd_update(args, c=None):
    c = c or Client()
    items = c.get("/videos", part="snippet,status", id=args.video_id).get("items") or []
    if not items:
        raise YTError("no video %s on this channel" % args.video_id)
    v = items[0]
    sn = v["snippet"]
    keep = {k: sn[k] for k in ("title", "description", "tags", "categoryId",
                                "defaultLanguage", "defaultAudioLanguage") if k in sn}
    if args.title:
        keep["title"] = args.title
    desc = _read_desc(args)
    if desc:
        keep["description"] = desc
    if args.tags is not None:
        keep["tags"] = _split_tags(args.tags)
    if args.add_tags:
        keep["tags"] = list(dict.fromkeys((keep.get("tags") or []) + _split_tags(args.add_tags)))
    if args.category:
        keep["categoryId"] = str(args.category)
    parts = ["snippet"]
    body = {"id": args.video_id, "snippet": keep}
    if args.privacy or args.publish_at:
        status = {k: v["status"][k] for k in ("privacyStatus", "selfDeclaredMadeForKids", "publishAt")
                  if k in v["status"]}
        if args.privacy:
            status["privacyStatus"] = args.privacy
            if args.privacy != "private":
                status.pop("publishAt", None)
        if args.publish_at:
            status.update(privacyStatus="private", publishAt=rfc3339(parse_time(args.publish_at)))
        body["status"] = status
        parts.append("status")
    build_metadata(keep["title"], keep.get("description", ""), keep.get("tags"),
                   keep.get("categoryId", "22"))  # same limits as upload
    if args.dry_run:
        print(json.dumps(body, indent=2, ensure_ascii=False))
        return body
    c.call("PUT", API + "/videos", {"part": ",".join(parts)}, body)
    print("updated %s" % args.video_id)
    return body


# ---------------------------------------------------------------- analytics

METRICS = "views,estimatedMinutesWatched,averageViewDuration,likes,comments,shares,subscribersGained,subscribersLost"


def cmd_analytics(args, c=None):
    c = c or Client()
    end = (now_utc() - dt.timedelta(days=1)).date()  # yesterday: today's numbers are not in yet
    start = end - dt.timedelta(days=args.days - 1)
    params = {"ids": "channel==MINE", "startDate": start.isoformat(), "endDate": end.isoformat(),
              "metrics": METRICS}
    if args.by == "day":
        params.update(dimensions="day", sort="day")
    elif args.by == "video":
        params.update(dimensions="video", sort="-views", maxResults=str(args.top))
    elif args.by == "country":
        params.update(dimensions="country", sort="-views", maxResults=str(args.top))
    j = c.call("GET", ANALYTICS_API, params)[2]
    cols = [h["name"] for h in j.get("columnHeaders", [])]
    rows = [dict(zip(cols, r)) for r in j.get("rows") or []]
    if args.by == "video" and rows:
        ids = [r["video"] for r in rows]
        titles = {}
        for k in range(0, len(ids), 50):
            for v in c.get("/videos", part="snippet", id=",".join(ids[k:k + 50])).get("items", []):
                titles[v["id"]] = v["snippet"]["title"]
        for r in rows:
            r["title"] = titles.get(r["video"], "")
    totals = {}
    if args.by != "total":
        for m in METRICS.split(","):
            if m != "averageViewDuration" and rows and m in rows[0]:
                totals[m] = sum(r.get(m) or 0 for r in rows)
    else:
        totals = rows[0] if rows else {}
    report = {"channel": "MINE", "start": start.isoformat(), "end": end.isoformat(), "by": args.by,
              "totals": totals, "rows": rows, "pulled": rfc3339(now_utc())}
    print("%s to %s, by %s" % (start, end, args.by))
    for k, v in totals.items():
        print("  %-24s %s" % (k, v))
    if args.by == "video":
        for r in rows[:10]:
            print("  %8s views  %s" % (r.get("views"), (r.get("title") or r["video"])[:60]))
    if args.write:
        base = os.path.join(os.environ.get("YOUTUBE_DATA_DIR") or "youtube", "analytics")
        stem = os.path.join(base, "%s_%s_%s" % (args.by, start, end))
        write_json(stem + ".json", report)
        if rows:
            with open(stem + ".csv", "w", newline="", encoding="utf-8") as f:
                w = csv.DictWriter(f, fieldnames=list(rows[0].keys()))
                w.writeheader()
                w.writerows(rows)
        print("wrote %s.json%s" % (stem, " and .csv" if rows else ""))
    return report


# ---------------------------------------------------------------- comments

def classify(text, flags=None):
    t = text.lower()
    tags = []
    if any(w in t for w in SPAM_WORDS) or t.count("http") >= 2:
        tags.append("spam?")
    if any(w in t for w in (flags or DEFAULT_FLAGS)):
        tags.append("needs-reply")
    return tags


def cmd_comments(args, c=None):
    c = c or Client()
    if args.comments_cmd == "reply":
        j = c.call("POST", API + "/comments", {"part": "snippet"},
                   {"snippet": {"parentId": args.comment_id, "textOriginal": args.text}})[2]
        print("replied: %s" % j.get("id"))
        return j
    if args.comments_cmd == "moderate":
        c.call("POST", API + "/comments/setModerationStatus",
               {"id": args.comment_id, "moderationStatus": MODERATION[args.status]})
        print("%s -> %s" % (args.comment_id, MODERATION[args.status]))
        return None
    # check
    state_path = os.path.join(os.environ.get("YOUTUBE_DATA_DIR") or "youtube", "state", "comments.json")
    state = read_json(state_path, {"seen": [], "last_check": None})
    seen = set(state["seen"])
    cid = channel_id(c)
    flags = _split_tags(os.environ.get("YOUTUBE_COMMENT_FLAGS", "")) or DEFAULT_FLAGS
    new, token, pages = [], None, 0
    while pages < args.max_pages:
        params = {"part": "snippet,replies", "allThreadsRelatedToChannelId": cid, "order": "time",
                  "maxResults": "100", "textFormat": "plainText"}
        if args.held:
            params["moderationStatus"] = "heldForReview"
        if token:
            params["pageToken"] = token
        j = c.get("/commentThreads", **params)
        pages += 1
        stop = False
        for th in j.get("items", []):
            top = th["snippet"]["topLevelComment"]
            if top["id"] in seen:
                stop = True   # newest first, so everything after this was already seen
                break
            s = top["snippet"]
            if s.get("authorChannelId", {}).get("value") == cid:
                seen.add(top["id"])
                continue
            text = s.get("textDisplay") or s.get("textOriginal") or ""
            new.append({"id": top["id"], "video_id": th["snippet"].get("videoId"),
                        "author": s.get("authorDisplayName"), "text": text,
                        "likes": s.get("likeCount", 0), "published": s.get("publishedAt"),
                        "replies": th["snippet"].get("totalReplyCount", 0),
                        "tags": classify(text, flags)})
        token = j.get("nextPageToken")
        if stop or not token:
            break
    for n in new:
        seen.add(n["id"])
    state = {"seen": list(seen)[-5000:], "last_check": rfc3339(now_utc())}
    if not args.peek:
        write_json(state_path, state)
    if not new:
        print("no new comments")
    for n in new:
        print("[%s] %s on %s%s\n    %s" % (n["id"], n["author"], n["video_id"],
                                           ("  (" + ", ".join(n["tags"]) + ")") if n["tags"] else "",
                                           n["text"].replace("\n", " ")[:300]))
    if args.write and new:
        out = os.path.join(os.environ.get("YOUTUBE_DATA_DIR") or "youtube", "comments-new.json")
        write_json(out, {"checked": state["last_check"], "comments": new})
        print("wrote %s" % out)
    return new


# ---------------------------------------------------------------- CLI

def _add_meta_args(p, required_title=True):
    p.add_argument("--title", required=required_title)
    p.add_argument("--description", default="")
    p.add_argument("--description-file")
    p.add_argument("--tags", default="", help="comma separated")
    p.add_argument("--category", default="22", help="22 People & Blogs, 27 Education, 24 Entertainment")
    p.add_argument("--privacy", default="private", choices=PRIVACY)
    p.add_argument("--publish-at", help="'YYYY-MM-DD HH:MM' in YOUTUBE_TIMEZONE; uploads private, goes public then")
    p.add_argument("--made-for-kids", action="store_true")
    p.add_argument("--language", help="e.g. en, ur, ar")
    p.add_argument("--thumbnail")
    p.add_argument("--playlist")


def parser():
    ap = argparse.ArgumentParser(description="YouTube automation (uploads, analytics, comments)")
    sub = ap.add_subparsers(dest="cmd", required=True)
    a = sub.add_parser("auth", help="one-time sign-in that prints a refresh token")
    a.add_argument("--port", type=int, default=0)
    a.add_argument("--save-env", action="store_true", help="write the token into .env")
    sub.add_parser("whoami")

    u = sub.add_parser("upload")
    u.add_argument("file")
    _add_meta_args(u)
    u.add_argument("--dry-run", action="store_true")

    q = sub.add_parser("queue")
    qs = q.add_subparsers(dest="queue_cmd", required=True)
    qa = qs.add_parser("add")
    qa.add_argument("file")
    _add_meta_args(qa)
    qa.add_argument("--upload-after", help="don't upload before this time")
    qs.add_parser("list")
    qs.add_parser("run")
    qr = qs.add_parser("remove")
    qr.add_argument("item")

    up = sub.add_parser("update")
    up.add_argument("video_id")
    up.add_argument("--title")
    up.add_argument("--description")
    up.add_argument("--description-file")
    up.add_argument("--tags", default=None, help="replace all tags")
    up.add_argument("--add-tags")
    up.add_argument("--category")
    up.add_argument("--privacy", choices=PRIVACY)
    up.add_argument("--publish-at")
    up.add_argument("--dry-run", action="store_true")

    an = sub.add_parser("analytics")
    an.add_argument("--days", type=int, default=28)
    an.add_argument("--by", choices=("total", "day", "video", "country"), default="day")
    an.add_argument("--top", type=int, default=25)
    an.add_argument("--write", action="store_true")

    cm = sub.add_parser("comments")
    cs = cm.add_subparsers(dest="comments_cmd", required=True)
    ck = cs.add_parser("check")
    ck.add_argument("--write", action="store_true")
    ck.add_argument("--held", action="store_true", help="only comments held for review")
    ck.add_argument("--peek", action="store_true", help="don't mark them as seen")
    ck.add_argument("--max-pages", type=int, default=5)
    cr = cs.add_parser("reply")
    cr.add_argument("comment_id")
    cr.add_argument("text")
    cmod = cs.add_parser("moderate")
    cmod.add_argument("comment_id")
    cmod.add_argument("status", choices=sorted(MODERATION))
    return ap


COMMANDS = {"auth": cmd_auth, "whoami": cmd_whoami, "upload": cmd_upload, "queue": cmd_queue,
            "update": cmd_update, "analytics": cmd_analytics, "comments": cmd_comments}


def main(argv=None):
    load_dotenv()
    args = parser().parse_args(argv)
    try:
        COMMANDS[args.cmd](args)
    except YTError as e:
        print("error: %s" % e, file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
