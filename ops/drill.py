"""Docker end-to-end drill. Uses a unique project, synthetic data and no public ports."""
import json
import os
from pathlib import Path
import re
import tempfile
from uuid import uuid4

from ledger import DB_NAME, require, verify
from release import Release, image_id, run


SEED = """
import { buildServer } from './dist/index.js';
const app = await buildServer();
const headers = {origin: process.env.APP_ORIGIN};
const request = (url, payload) => app.inject({
  url, headers, method: payload ? 'POST' : 'GET', payload,
});
const setup = await request('/api/setup', {
  familyName: '测试家庭', nickname: '测试', email: 'demo@example.invalid',
  timezone: 'Asia/Shanghai', password: crypto.randomUUID(),
});
if (setup.statusCode !== 201) throw Error('setup failed');
headers.cookie = setup.headers['set-cookie'].split(';')[0];
const category = (await request('/api/categories')).json().items.find(c => c.type === 'expense');
const tx = await request('/api/transactions', {
  type: 'expense', amount: '12.34', categoryId: category.id, date: setup.json().today,
});
if (tx.statusCode !== 201) throw Error('transaction failed');
await app.close();
"""


def exercise(root, name, previous, image):
    data = root / "data"
    for folder in (data, root / "backups"):
        folder.mkdir(mode=0o700)
        os.chown(folder, 1000, 1000)
    run("docker", "run", "--rm", "--network=none", "--memory=384m", "--cpus=1",
        "-v", f"{data}:/data", "-e", "APP_ORIGIN=https://example.invalid",
        "-e", "LOG_LEVEL=silent", "--entrypoint", "node", previous, "--input-type=module", "-e", SEED)
    app = {
        "image": "${APP_IMAGE}", "ports": ["127.0.0.1::3000"],
        "environment": {"DATABASE_PATH": "/data/" + DB_NAME, "LOG_LEVEL": "silent"},
        "volumes": [f"{data}:/data", f"{root}/backups:/backups"],
        "read_only": True, "mem_limit": "384m", "cpus": 0.5,
        "healthcheck": {
            "test": ["CMD", "node", "-e",
                     "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1))"],
            "interval": "1s", "timeout": "3s", "retries": 10,
            "start_period": "3s", "start_interval": "1s",
        },
    }
    gate = {"image": previous, "command": ["sleep", "infinity"], "healthcheck": {"disable": True}}
    (root / "docker-compose.yml").write_text(json.dumps({
        "services": {"app": app, "cloudflared": gate},
    }))
    (root / ".env").write_text(f"APP_IMAGE={previous}\nOTHER_SETTING=unchanged\n")
    release = Release(name, root, root)
    try:
        release.compose("up", "-d", "--pull", "never", "--wait", "--wait-timeout", "60")
        original_probe = release.probe
        candidate = image_id(image)

        def fail_after_switch(expected):
            original_probe(expected)
            if expected == candidate:
                raise RuntimeError("injected post-switch failure")

        release.probe = fail_after_switch
        try:
            release.deploy("1", image)
        except RuntimeError as error:
            require(str(error) == "injected post-switch failure", "Unexpected drill failure")
        else:
            raise RuntimeError("Rollback was not exercised")
        release.probe = original_probe
        require(release.validate()[0] == previous, "Rollback failed")
        require(not release.pending.exists(), "Recovery pending")
        snapshot = release.history / "1" / "before.db"
        verify(snapshot, release.db)
        release.deploy("2", image)
        require(release.validate()[0] == image, "Upgrade failed")
        require("OTHER_SETTING=unchanged" in release.env_file.read_text(), "Settings changed")
        verify(snapshot, release.db)
        print("PASS: isolated backup, trial migration, rollback and successful cutover")
    finally:
        # This random project only exists inside the drill's temporary directory.
        release.compose("down", "--timeout", "10")


if __name__ == "__main__":
    os.umask(0o077)
    name = "ff-drill-" + uuid4().hex[:12]
    image = os.environ["TEST_IMAGE"]
    require(re.fullmatch(r"[a-zA-Z0-9./:_@-]+", image) and not image.startswith("-"), "Bad image")
    container = run("docker", "create", "--network=none", image)
    previous = name + ":previous"
    try:
        run("docker", "commit", "--change", "LABEL drill=" + name, container, previous)
        with tempfile.TemporaryDirectory(prefix=name) as folder:
            exercise(Path(folder), name, previous, image)
    finally:
        run("docker", "rm", container)
        run("docker", "image", "rm", previous)
