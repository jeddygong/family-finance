"""Poll a public repository for explicit owner approvals. No inbound listener or token."""
from datetime import datetime
import fcntl
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import time
from urllib.request import Request, urlopen

from ledger import require
from release import Release, atomic, run

BUILDER = "finance-builder"
WORKFLOW = ".github/workflows/deploy.yml"


def api(repo, path=""):
    req = Request(f"https://api.github.com/repos/{repo}{path}", headers={
        "User-Agent": "family-finance-release", "Accept": "application/vnd.github+json",
    })
    with urlopen(req, timeout=15) as response:
        return json.load(response)


def latest(config):
    path = f"/actions/workflows/{config['workflow']}/runs?event=workflow_dispatch&branch=main&per_page=1"
    runs = api(config["repo"], path)["workflow_runs"]
    return runs[0] if runs else None


def authorize(config, event, now):
    sha = event["head_sha"]
    registered = datetime.fromisoformat(event["created_at"].replace("Z", "+00:00")).timestamp()
    require(event["id"] > config["last"] and config["armed"] < registered <= now + 30
            and now - registered < 3600, "Expired or already processed request")
    require(event["workflow_id"] == config["workflow"] and event["path"] == WORKFLOW
            and event["event"] == "workflow_dispatch" and event["run_attempt"] == 1
            and event["status"] == "completed" and event["conclusion"] == "success",
            "Invalid manual release")
    require(event["actor"]["id"] == event["triggering_actor"]["id"] == config["owner"]
            and event["repository"]["id"] == event["head_repository"]["id"] == config["id"]
            and event["repository"]["owner"]["id"] == config["owner"]
            and event["head_branch"] == "main", "Unexpected owner, repository or ref")
    require(re.fullmatch("[0-9a-f]{40}", sha) and event["display_title"] == "Release " + sha,
            "Unexpected revision")
    return sha


def check_ci(repo, sha):
    require(api(repo, "/commits/main")["sha"] == sha, "main has moved")
    runs = api(repo, "/actions/workflows/ci.yml/runs?event=push&branch=main"
                     f"&head_sha={sha}&per_page=1")["workflow_runs"]
    require(runs and runs[0]["head_sha"] == sha and runs[0]["event"] == "push"
            and runs[0]["path"] == ".github/workflows/ci.yml"
            and runs[0]["conclusion"] == "success", "Missing successful CI run")


def archive(repo, sha, folder):
    require(re.fullmatch("[0-9a-f]{40}", sha), "Invalid commit")
    git = ("git", "-C", str(folder))
    run(*git, "init", "--bare", "--quiet")
    run(*git, "fetch", "--quiet", "--depth=1", "--no-tags", f"https://github.com/{repo}.git", sha)
    require(run(*git, "rev-parse", "FETCH_HEAD") == sha, "Fetched unexpected commit")
    tar = folder / "source.tar"
    run(*git, "archive", "--format=tar", "-o", str(tar), sha)
    return tar


def build(repo, sha, number):
    tag = f"family-finance:sha-{sha}-{number}"
    print("Building approved commit", sha, number, flush=True)
    with tempfile.TemporaryDirectory() as tmp:
        source = archive(repo, sha, Path(tmp))
        try:
            with source.open("rb") as stream:
                result = subprocess.run([
                    "docker", "buildx", "build", "--builder", BUILDER, "--platform", "linux/amd64",
                    "--load", "--label", "org.opencontainers.image.revision=" + sha, "-t", tag, "-",
                ], stdin=stream, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=1500)
                require(result.returncode == 0, "Build failed, current release unchanged")
        finally:
            run("docker", "buildx", "stop", BUILDER)
    label = '{{index .Config.Labels "org.opencontainers.image.revision"}}'
    require(run("docker", "image", "inspect", "--format", label, tag) == sha, "Wrong image")
    return tag


def arm(path, repo):
    require(not path.exists(), "Already armed")
    require(re.fullmatch(r"[\w-]+/[\w.-]+", repo), "Invalid repository")
    metadata = api(repo)
    workflow = api(repo, "/actions/workflows/deploy.yml")
    require(metadata["full_name"] == repo and metadata["visibility"] == "public"
            and metadata["owner"]["type"] == "User" and workflow["path"] == WORKFLOW
            and workflow["state"] == "active", "Unexpected repository or workflow")
    config = dict(repo=repo, id=metadata["id"], owner=metadata["owner"]["id"],
                  workflow=workflow["id"])
    event = latest(config)
    config.update(last=event["id"] if event else 0, armed=time.time())
    atomic(path, json.dumps(config))
    print("Armed for future manual requests only")


def poll(host, path):
    if host.pending.exists():
        with host.locked():
            host.recover()
        return
    config = json.loads(path.read_text())
    event = latest(config)
    if not event or event["id"] <= config["last"] or event["status"] != "completed":
        return
    # Claim each completed request once. Failures need a new explicit dispatch.
    atomic(path, json.dumps(dict(config, last=event["id"])))
    sha = authorize(config, event, time.time())
    repo = config["repo"]
    check_ci(repo, sha)
    require(shutil.disk_usage(host.root).free >= 5 * 1024**3, "Insufficient build space")
    tag = build(repo, sha, event["id"])
    with host.locked():
        current = latest(config)
        require(current and current["id"] == event["id"]
                and authorize(config, current, time.time()) == sha, "Request superseded")
        check_ci(repo, sha)
        host.deploy(str(event["id"]), tag)


def main(args):
    os.umask(0o077)
    host = Release()
    path = host.history / "watch.json"
    if len(args) == 2 and args[0] == "--arm":
        arm(path, args[1])
    elif args == ["--check"]:
        config = json.loads(path.read_text())
        latest(config)
        sha = api(config["repo"], "/commits/main")["sha"]
        check_ci(config["repo"], sha)
        with tempfile.TemporaryDirectory() as folder:
            archive(config["repo"], sha, Path(folder))
        run("docker", "buildx", "inspect", BUILDER)
        host.validate()
        print("Verified CI, source retrieval, builder, app and mount configuration", sha)
    elif args == ["--poll"]:
        with (host.history / "poll.lock").open("a") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            poll(host, path)
    else:
        raise SystemExit("Usage: watch.py --arm OWNER/REPO | --check | --poll")


if __name__ == "__main__":
    main(sys.argv[1:])
