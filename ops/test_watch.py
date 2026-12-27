import json
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import MagicMock, patch

from release import Release
from watch import authorize, poll


class ApprovalTests(TestCase):
    def setUp(self):
        self.config = dict(repo="sample/ledger", id=11, owner=23, workflow=76, last=5, armed=100)
        self.event = dict(id=6, workflow_id=76, path=".github/workflows/deploy.yml",
                          created_at="1970-01-01T00:02:00Z", event="workflow_dispatch",
                          status="completed", conclusion="success", actor={"id": 23},
                          triggering_actor={"id": 23}, head_repository={"id": 11},
                          repository={"id": 11, "owner": {"id": 23}}, head_branch="main",
                          run_attempt=1, head_sha="a" * 40, display_title="Release " + "a" * 40)
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.path = self.root / "watch.json"
        self.path.write_text(json.dumps(self.config))
        self.host = MagicMock(root=self.root)
        self.host.pending.exists.return_value = False

    def test_only_fresh_manual_owner_dispatch(self):
        self.assertEqual(authorize(self.config, self.event, 130), "a" * 40)
        for field, bad in dict(event="push", actor={"id": 99}, triggering_actor={"id": 99},
                               head_repository={"id": 87}, head_branch="other", conclusion="failure",
                               run_attempt=2, id=5, path="ci.yml", workflow_id=77, head_sha="main",
                               display_title="Rebuild", created_at="1970-01-01T00:01:00Z").items():
            with self.subTest(field=field), self.assertRaises(RuntimeError):
                authorize(self.config, dict(self.event, **{field: bad}), 130)
        with self.assertRaises(RuntimeError):
            authorize(self.config, self.event, 3721)

    @patch("watch.time.time", return_value=135)
    @patch("watch.latest")
    @patch("watch.check_ci")
    @patch("watch.build", return_value="local-image")
    @patch("watch.shutil.disk_usage", return_value=MagicMock(free=10**10))
    def test_claim_once_even_on_failure(self, disk, build, ci, latest, now):
        latest.return_value = self.event
        self.host.deploy.side_effect = RuntimeError("rejected")
        with self.assertRaisesRegex(RuntimeError, "rejected"):
            poll(self.host, self.path)
        poll(self.host, self.path)
        self.host.deploy.assert_called_once_with("6", "local-image")
        build.assert_called_once()
        self.assertEqual(ci.call_count, 2)

    def test_no_deployment_without_approval(self):
        for event in (None, dict(self.event, status="in_progress"), dict(self.event, id=5)):
            with patch("watch.latest", return_value=event):
                poll(self.host, self.path)
        self.host.deploy.assert_not_called()

    def test_recovery_after_commit_never_rewinds_ledger(self):
        release = Release("test", self.root, self.root)
        release.journal({"id": "7"}, "deployed")
        with patch.object(release, "finish") as finish, patch.object(release, "close_gate") as close:
            release.recover()
            close.assert_not_called()
            finish.assert_called_once()

    def test_trial_failure_keeps_live_gate_open(self):
        release = Release("test", self.root, self.root)
        with patch.object(release, "validate", return_value=("prev", "old-id")), \
                patch("release.image_id", return_value="new-id"), \
                patch.object(release, "preflight", side_effect=RuntimeError("unsafe migration")), \
                patch.object(release, "close_gate") as close:
            with self.assertRaisesRegex(RuntimeError, "unsafe migration"):
                release.deploy("8", "candidate")
            close.assert_not_called()
            self.assertFalse(release.pending.exists())
