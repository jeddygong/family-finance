"""Host-installed release controller for one existing Compose project."""
import fcntl
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
from urllib.error import HTTPError
from urllib.request import urlopen

from ledger import DB_NAME, backup, check, reader, require, verify


def run(*args, timeout=120, env=None):
    # Compose config and errors can contain secrets. Never forward output to CI or journald.
    result = subprocess.run(args, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                            stderr=subprocess.DEVNULL, text=True, env=env, timeout=timeout)
    require(result.returncode == 0, "Command failed: " + " ".join(args[:2]))
    return result.stdout.strip()


def atomic(path, content):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as tmp:
        tmp.write(content.encode())
        tmp.flush()
        os.fsync(tmp.fileno())
    os.replace(tmp.name, path)
    sync_dir(path.parent)


def sync_dir(path):
    fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def prepare_copy(snapshot, directory):
    directory.mkdir(mode=0o700)
    path = directory / DB_NAME
    shutil.copyfile(snapshot, path)
    path.chmod(0o600)
    os.chown(path, 1000, 1000)
    os.chown(directory, 1000, 1000)
    with path.open('rb') as db:
        os.fsync(db.fileno())
    sync_dir(directory)


def image_id(ref):
    return run("docker", "image", "inspect", "--format", "{{.Id}}", ref)


class Release:
    def __init__(self, project="family-finance", config=Path("/opt/family-finance"),
                 root=Path("/var/lib/family-finance")):
        self.project = project
        self.config = config
        self.env_file = config / ".env"
        self.root = root
        self.data = root / "data"
        self.db = self.data / DB_NAME
        self.history = root / "releases"
        self.history.mkdir(mode=0o700, exist_ok=True)
        self.pending = self.history / "pending.json"
        self.lock = Path("/run") / (project + "-backup.lock")

    def compose(self, *args, image=None):
        env = os.environ.copy()
        if image:
            env["APP_IMAGE"] = image
        return run("docker", "compose", "--project-directory", str(self.config),
                   "-p", self.project, *args, env=env)

    def container(self, service):
        cid = self.compose("ps", "-aq", service)
        require(re.fullmatch("[a-f0-9]{12,64}", cid), "Missing or ambiguous container")
        return json.loads(run("docker", "inspect", cid))[0]

    def validate_mounts(self, app):
        for expected, dest in ((self.data, "/data"), (self.root / "backups", "/backups")):
            require(expected.resolve() == expected and expected.is_dir(), "Unexpected directory")
            require(any(v.get("Type") == "bind" and v.get("Source") == str(expected)
                        and v.get("Destination") == dest for v in app["Mounts"]), "Wrong bind mount")
        require("DATABASE_PATH=/data/" + DB_NAME in app["Config"]["Env"], "Wrong database")

    def validate(self):
        conf = json.loads(self.compose("config", "--format", "json"))
        require(set(conf["services"]) == {"app", "cloudflared"}, "Unexpected project services")
        app = conf["services"]["app"]
        require(app["environment"]["DATABASE_PATH"] == "/data/" + DB_NAME, "Unexpected DB path")
        for src, dst in ((self.data, "/data"), (self.root / "backups", "/backups")):
            require(any(v["source"] == str(src) and v["target"] == dst and v["type"] == "bind"
                        for v in app["volumes"]), "Unexpected volume")
        require(len(app["ports"]) == 1 and app["ports"][0]["host_ip"] == "127.0.0.1",
                "Expected only a loopback binding")
        require(self.container("cloudflared")["State"]["Running"], "Tunnel is down")
        old = self.container("app")
        self.validate_mounts(old)
        ref = app["image"]
        require(self.env_file.read_text().splitlines().count("APP_IMAGE=" + ref) == 1,
                "Unexpected APP_IMAGE setting")
        require(old["Image"] == image_id(ref), "Configured image differs from running image")
        self.probe(old["Image"])
        self.check_files()
        require(shutil.disk_usage(self.root).free > 1024**3 + 6 * sum(
            p.stat().st_size for p in self.data.iterdir()), "Insufficient release space")
        return ref, old["Image"]

    def check_files(self):
        allowed = {DB_NAME + suffix for suffix in ("", "-shm", "-wal")}
        require(self.data.stat().st_dev == self.history.stat().st_dev, "Separate filesystems")
        require(all(p.name in allowed and not p.is_symlink() and p.is_file()
                    for p in self.data.iterdir()), "Unexpected file in data directory")
        require(self.db.is_file() and self.db.stat().st_uid == 1000, "Unexpected database owner")

    def probe(self, expected):
        app = self.container("app")
        self.validate_mounts(app)
        require(app["Image"] == expected and app["State"]["Health"]["Status"] == "healthy",
                "Wrong or unhealthy image")
        bindings = app["NetworkSettings"]["Ports"]["3000/tcp"]
        require(bindings and len(bindings) == 1 and bindings[0]["HostIp"] == "127.0.0.1",
                "Wrong binding")
        base = "http://127.0.0.1:" + bindings[0]["HostPort"]
        with urlopen(base + "/api/health", timeout=5) as response:
            require(json.load(response)["ok"] is True, "Health check failed")
        with urlopen(base + "/api/bootstrap", timeout=5) as response:
            state = json.load(response)
            require(state["initialized"] is True and state["user"] is None
                    and state["family"] is None, "Missing family or unexpected auth state")
        with urlopen(base + "/login", timeout=5) as response:
            require(response.status == 200 and b"<html" in response.read(4096), "Missing login")
        for path in ("/api/transactions/day", "/api/holdings", "/api/family"):
            try:
                with urlopen(base + path, timeout=5):
                    raise RuntimeError("Anonymous access unexpectedly permitted")
            except HTTPError as error:
                require(error.code == 401, "Unexpected authentication response")

    def preflight(self, candidate):
        with tempfile.TemporaryDirectory(dir=self.history) as temp:
            snapshot = Path(temp) / "before.db"
            scratch = Path(temp) / "scratch"
            backup(self.db, snapshot)
            prepare_copy(snapshot, scratch)
            script = Path(__file__).with_name("probe.mjs").read_text()
            run("docker", "run", "--rm", "--network=none", "--read-only", "--cap-drop=ALL",
                "--security-opt=no-new-privileges", "--memory=512m", "--cpus=1", "--pids-limit=128",
                "--log-driver=none", "--user=1000:1000", "--mount", f"type=bind,src={scratch},dst=/data",
                "-e", "APP_ORIGIN=https://example.invalid", "-e", "LOG_LEVEL=silent",
                "--entrypoint", "node", candidate, "--input-type=module", "-e", script)
            verify(snapshot, scratch / DB_NAME)

    def pin(self, image):
        env, count = re.subn(r"^APP_IMAGE=.*$", "APP_IMAGE=" + image, self.env_file.read_text(),
                             flags=re.MULTILINE)
        require(count == 1, "Ambiguous image pin")
        atomic(self.env_file, env)

    def start_app(self, image, expected, snapshot):
        require(self.db.is_file() and self.db.stat().st_size > 0, "Refusing empty database")
        require(image_id(image) == expected, "Image changed during release")
        self.compose("up", "-d", "--no-deps", "--no-build", "--pull", "never",
                     "--wait", "--wait-timeout", "65", "app", image=image)
        self.probe(expected)
        if snapshot:
            verify(snapshot, self.db)
        else:
            with reader(self.db) as db:
                check(db)

    def journal(self, state, phase):
        state["phase"] = phase
        atomic(self.pending, json.dumps(state))

    def finish(self, state):
        # Once the gate can reopen, never restore an old snapshot over new writes.
        self.compose("start", "cloudflared")
        require(self.container("cloudflared")["State"]["Running"], "Tunnel restart failed")
        os.replace(self.pending, self.history / state["id"] / "result.json")
        sync_dir(self.history)
        print(state["phase"], state["id"], flush=True)

    def recover(self):
        if not self.pending.exists():
            return
        state = json.loads(self.pending.read_text())
        require(state["phase"] in {"switching", "deployed", "rolled-back"}, "Unknown recovery phase")
        if state["phase"] == "switching":
            print("Restoring previous release", flush=True)
            folder = self.history / state["id"]
            original = folder / "original"
            self.close_gate()
            if original.exists():
                if self.data.exists():
                    self.data.rename(folder / "rejected")
                original.rename(self.data)
                sync_dir(self.root)
            for file in self.data.iterdir():
                if file.name in (DB_NAME + "-shm", DB_NAME + "-wal") and not file.is_symlink():
                    os.chown(file, 1000, 1000)
            self.pin(state["previous"])
            self.start_app(state["previous"], state["previous_id"],
                           folder / "before.db" if (folder / "ready").exists() else None)
            self.journal(state, "rolled-back")
        self.finish(state)

    def close_gate(self):
        self.compose("stop", "cloudflared")
        require(not self.container("cloudflared")["State"]["Running"], "Tunnel is still live")
        self.compose("stop", "app")
        require(not self.compose("ps", "--status", "running", "-q", "app"), "Writer is still live")

    def deploy(self, release_id, image):
        require(re.fullmatch("[0-9]+", release_id) and not self.pending.exists(), "Release blocked")
        old_ref, old_id = self.validate()
        candidate = image_id(image)
        if candidate == old_id:
            print("Already running requested image", flush=True)
            return
        print("Testing migrations on isolated copy", release_id, flush=True)
        self.preflight(candidate)
        folder = self.history / release_id
        folder.mkdir(mode=0o700)
        snapshot = folder / "before.db"
        state = dict(id=release_id, previous=old_ref, previous_id=old_id, image=image)
        self.journal(state, "switching")
        try:
            self.close_gate()
            self.check_files()
            backup(self.db, snapshot, stopped=True)
            atomic(folder / "ready", "verified\n")
            prepare_copy(snapshot, folder / "candidate")
            self.data.rename(folder / "original")
            (folder / "candidate").rename(self.data)
            sync_dir(folder)
            sync_dir(self.root)
            self.start_app(image, candidate, snapshot)
            self.pin(image)
            self.journal(state, "deployed")
        except BaseException:
            self.recover()
            raise
        self.finish(state)

    def locked(self):
        lock = self.lock.open("a")
        fcntl.flock(lock, fcntl.LOCK_EX)
        return lock
