#!/usr/bin/env python3
"""Offline tests for yt.py: a fake YouTube answers every HTTP call.

    python3 -m unittest .claude/skills/youtube-automation/test_yt.py -v
"""
import datetime as dt
import io
import json
import os
import sys
import tempfile
import unittest
import urllib.parse
from contextlib import redirect_stdout, redirect_stderr

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import yt  # noqa: E402

CH = "UCtestchannel"


class FakeYouTube:
    def __init__(self):
        self.calls = []
        self.uploaded = b""
        self.fail_next_put = 0
        self.threads = []

    def __call__(self, method, url, body=None, headers=None, timeout=60):
        u = urllib.parse.urlsplit(url)
        q = {k: v[0] for k, v in urllib.parse.parse_qs(u.query).items()}
        self.calls.append((method, u.path, q, body, headers or {}))
        ok = lambda obj, h=None: (200, h or {}, json.dumps(obj))
        if u.netloc == "oauth2.googleapis.com":
            return ok({"access_token": "at", "expires_in": 3600})
        if u.path == "/upload/youtube/v3/videos" and method == "POST":
            return ok({}, {"Location": "https://upload.example/session1"})
        if url.startswith("https://upload.example/session1"):
            total = int(headers["Content-Range"].split("/")[1])
            if headers["Content-Range"].startswith("bytes */"):
                return 308, ({"Range": "bytes=0-%d" % (len(self.uploaded) - 1)} if self.uploaded else {}), ""
            if self.fail_next_put:
                self.fail_next_put -= 1
                return 503, {}, ""
            self.uploaded += body
            if len(self.uploaded) >= total:
                return 201, {}, json.dumps({"id": "vid123"})
            return 308, {"Range": "bytes=0-%d" % (len(self.uploaded) - 1)}, ""
        if u.path == "/upload/youtube/v3/thumbnails/set":
            return ok({})
        if u.path == "/youtube/v3/playlistItems":
            return ok({"id": "pli"})
        if u.path == "/youtube/v3/channels":
            return ok({"items": [{"id": CH, "snippet": {"title": "Test"}, "statistics": {"videoCount": "3"}}]})
        if u.path == "/youtube/v3/videos" and method == "GET":
            return ok({"items": [{"id": i, "snippet": {"title": "T " + i, "description": "d", "tags": ["a"],
                                                       "categoryId": "27"},
                                  "status": {"privacyStatus": "public"}} for i in q["id"].split(",")]})
        if u.path == "/youtube/v3/videos" and method == "PUT":
            return ok(json.loads(body))
        if u.netloc == "youtubeanalytics.googleapis.com":
            if q.get("dimensions") == "video":
                return ok({"columnHeaders": [{"name": "video"}, {"name": "views"}, {"name": "likes"}],
                           "rows": [["v1", 100, 5], ["v2", 40, 1]]})
            return ok({"columnHeaders": [{"name": "day"}, {"name": "views"}, {"name": "likes"}],
                       "rows": [["2026-12-01", 10, 1], ["2026-12-02", 20, 2]]})
        if u.path == "/youtube/v3/commentThreads":
            return ok({"items": self.threads})
        if u.path == "/youtube/v3/comments":
            return ok({"id": "reply1"})
        if u.path == "/youtube/v3/comments/setModerationStatus":
            return 204, {}, ""
        return 404, {}, json.dumps({"error": {"message": "unexpected " + url}})


def thread(cid, text, author_channel="UCfan"):
    return {"snippet": {"videoId": "v1", "totalReplyCount": 0, "topLevelComment": {"id": cid, "snippet": {
        "textDisplay": text, "authorDisplayName": "fan", "authorChannelId": {"value": author_channel},
        "likeCount": 0, "publishedAt": "2026-12-01T00:00:00Z"}}}}


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.env = dict(os.environ)
        os.environ.update(YOUTUBE_CLIENT_ID="id", YOUTUBE_CLIENT_SECRET="secret",
                          YOUTUBE_REFRESH_TOKEN="rt", YOUTUBE_DATA_DIR=self.tmp,
                          YOUTUBE_TIMEZONE="Asia/Karachi")
        os.environ.pop("YOUTUBE_CHANNEL_ID", None)
        self.fake = FakeYouTube()
        self._orig = (yt._request, yt._sleep, yt.CHUNK)
        yt._request = self.fake
        yt._sleep = lambda s: None
        self.video = os.path.join(self.tmp, "clip.mp4")
        with open(self.video, "wb") as f:
            f.write(b"x" * 2500)

    def tearDown(self):
        yt._request, yt._sleep, yt.CHUNK = self._orig
        os.environ.clear()
        os.environ.update(self.env)

    def run_cli(self, *argv):
        out, err = io.StringIO(), io.StringIO()
        with redirect_stdout(out), redirect_stderr(err):
            code = yt.main(list(argv))
        return code, out.getvalue(), err.getvalue()

    def future(self, days=3):
        return (dt.datetime.now() + dt.timedelta(days=days)).strftime("%Y-%m-%d 18:00")


class TestMetadata(Base):
    def test_publish_at_forces_private_and_converts_zone(self):
        m = yt.build_metadata("Hi", publish_at="2099-01-01 18:00", privacy="public")
        self.assertEqual(m["status"]["privacyStatus"], "private")
        self.assertEqual(m["status"]["publishAt"], "2099-01-01T13:00:00Z")  # Karachi is UTC+5

    def test_limits(self):
        with self.assertRaises(yt.YTError):
            yt.build_metadata("x" * 101)
        with self.assertRaises(yt.YTError):
            yt.build_metadata("a <b>")
        with self.assertRaises(yt.YTError):
            yt.build_metadata("ok", publish_at="2001-01-01 00:00")
        with self.assertRaises(yt.YTError):
            yt.build_metadata("ok", tags=["t" * 60] * 10)

    def test_missing_credentials_is_a_clear_error(self):
        del os.environ["YOUTUBE_REFRESH_TOKEN"]
        code, _, err = self.run_cli("whoami")
        self.assertEqual(code, 2)
        self.assertIn("YOUTUBE_REFRESH_TOKEN is not set", err)


class TestUpload(Base):
    def test_chunked_upload_with_retry_thumbnail_and_playlist(self):
        yt.CHUNK = 1000
        self.fake.fail_next_put = 1
        thumb = os.path.join(self.tmp, "t.jpg")
        with open(thumb, "wb") as f:
            f.write(b"jpg")
        code, out, _ = self.run_cli("upload", self.video, "--title", "Lesson 1", "--tags", "deen, quran",
                                    "--publish-at", self.future(), "--thumbnail", thumb, "--playlist", "PL1")
        self.assertEqual(code, 0, out)
        self.assertEqual(self.fake.uploaded, b"x" * 2500)
        self.assertIn("https://youtu.be/vid123", out)
        start = [c for c in self.fake.calls if c[1] == "/upload/youtube/v3/videos"][0]
        meta = json.loads(start[3])
        self.assertEqual(meta["snippet"]["tags"], ["deen", "quran"])
        self.assertEqual(meta["status"]["privacyStatus"], "private")
        self.assertIn("publishAt", meta["status"])
        paths = [c[1] for c in self.fake.calls]
        self.assertIn("/upload/youtube/v3/thumbnails/set", paths)
        self.assertIn("/youtube/v3/playlistItems", paths)

    def test_dry_run_makes_no_calls(self):
        code, out, _ = self.run_cli("upload", self.video, "--title", "T", "--dry-run")
        self.assertEqual(code, 0)
        self.assertEqual(self.fake.calls, [])
        self.assertEqual(json.loads(out)["snippet"]["title"], "T")


class TestQueue(Base):
    def test_add_run_marks_uploaded_and_runs_once(self):
        self.run_cli("queue", "add", self.video, "--title", "A", "--publish-at", self.future())
        self.run_cli("queue", "add", self.video, "--title", "B", "--upload-after", self.future())
        code, out, _ = self.run_cli("queue", "run")
        self.assertEqual(code, 0)
        self.assertIn("uploaded A", out)
        self.assertNotIn("uploaded B", out)   # not due yet
        q = json.load(open(os.path.join(self.tmp, "queue.json")))
        self.assertEqual([i["status"] for i in q], ["uploaded", "pending"])
        self.assertEqual(q[0]["video_id"], "vid123")
        self.fake.calls.clear()
        _, out, _ = self.run_cli("queue", "run")
        self.assertIn("nothing due", out)

    def test_missed_publish_slot_publishes_on_upload(self):
        self.run_cli("queue", "add", self.video, "--title", "Late", "--publish-at", self.future())
        path = os.path.join(self.tmp, "queue.json")
        q = json.load(open(path))
        q[0]["meta"]["status"]["publishAt"] = "2020-01-01T00:00:00Z"
        json.dump(q, open(path, "w"))
        self.run_cli("queue", "run")
        start = [c for c in self.fake.calls if c[1] == "/upload/youtube/v3/videos"][0]
        st = json.loads(start[3])["status"]
        self.assertEqual(st["privacyStatus"], "public")
        self.assertNotIn("publishAt", st)


class TestUpdate(Base):
    def test_update_keeps_existing_fields(self):
        code, _, _ = self.run_cli("update", "v9", "--add-tags", "ramadan,a")
        self.assertEqual(code, 0)
        put = [c for c in self.fake.calls if c[0] == "PUT"][0]
        body = json.loads(put[3])
        self.assertEqual(body["snippet"]["tags"], ["a", "ramadan"])
        self.assertEqual(body["snippet"]["title"], "T v9")
        self.assertEqual(body["snippet"]["categoryId"], "27")
        self.assertEqual(put[2]["part"], "snippet")


class TestAnalytics(Base):
    def test_by_day_writes_json_and_csv(self):
        code, out, _ = self.run_cli("analytics", "--days", "7", "--by", "day", "--write")
        self.assertEqual(code, 0)
        files = os.listdir(os.path.join(self.tmp, "analytics"))
        self.assertEqual(sorted(f.rsplit(".", 1)[1] for f in files), ["csv", "json"])
        rep = json.load(open(os.path.join(self.tmp, "analytics", [f for f in files if f.endswith("json")][0])))
        self.assertEqual(rep["totals"]["views"], 30)

    def test_by_video_adds_titles(self):
        _, out, _ = self.run_cli("analytics", "--by", "video")
        self.assertIn("T v1", out)


class TestComments(Base):
    def test_check_reports_each_comment_once_and_skips_own(self):
        self.fake.threads = [thread("c3", "Where can I find the full lecture?"),
                             thread("c2", "my reply", author_channel=CH),
                             thread("c1", "Contact me on WhatsApp for crypto investment")]
        _, out, _ = self.run_cli("comments", "check", "--write")
        self.assertIn("c3", out)
        self.assertIn("needs-reply", out)
        self.assertIn("spam?", out)
        self.assertNotIn("[c2]", out)
        self.fake.threads = [thread("c4", "MashaAllah")] + self.fake.threads
        _, out, _ = self.run_cli("comments", "check")
        self.assertIn("c4", out)
        self.assertNotIn("c3", out)

    def test_reply_and_moderate(self):
        self.run_cli("comments", "reply", "c1", "Thank you!")
        post = [c for c in self.fake.calls if c[1] == "/youtube/v3/comments"][0]
        self.assertEqual(json.loads(post[3])["snippet"]["parentId"], "c1")
        self.run_cli("comments", "moderate", "c1", "rejected")
        mod = [c for c in self.fake.calls if c[1].endswith("setModerationStatus")][0]
        self.assertEqual(mod[2]["moderationStatus"], "rejected")


if __name__ == "__main__":
    unittest.main()
