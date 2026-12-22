#!/usr/bin/env python3
"""Tests for dotsync-tui on a throwaway fixture.

Builds remote.git <- home clone (with the bootstrap) <- office clone, then
checks `dotsync tui --dump` state detection and drives the real curses UI
through a pty: integrate/rebase conflict, manual commit (paused rebase),
continue, abort, commit/push/pull, conflict editing and relinking.

Usage: bootstrap/tests/dotsync-tui.test.py
"""
from __future__ import annotations

import fcntl
import json
import os
import pty
import select
import shutil
import struct
import subprocess
import sys
import tempfile
import termios
import time
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
TUI = REPO / ".local/scripts/dotsync-tui"
DOTSYNC = REPO / ".local/scripts/dotsync"


class Fixture:
    def __init__(self) -> None:
        self.tmp = Path(tempfile.mkdtemp(prefix="dotsync-tui-"))
        self.home = self.tmp / "home"
        self.repo = self.home / ".config/dotfiles"
        self.office = self.tmp / "office"
        self.remote = self.tmp / "remote.git"
        self.state = self.tmp / "state"
        self.config = self.tmp / "dotsync.conf"
        self.home.mkdir(parents=True)
        self.config.write_text("STALE_AFTER_S=3600\nNOTIFY=0\n")
        self.base_env = os.environ.copy()
        self.base_env.update(
            {
                "HOME": str(self.home),
                "XDG_STATE_HOME": str(self.state),
                "DOTSYNC_STATE_DIR": str(self.state / "dotsync"),
                "DOTSYNC_REPO": str(self.repo),
                "DOTSYNC_CONFIG": str(self.config),
                "DOTSYNC_BIN": str(DOTSYNC),
                "GIT_CONFIG_GLOBAL": "/dev/null",
                "GIT_CONFIG_NOSYSTEM": "1",
                "GIT_AUTHOR_NAME": "test",
                "GIT_AUTHOR_EMAIL": "test@example.invalid",
                "GIT_COMMITTER_NAME": "test",
                "GIT_COMMITTER_EMAIL": "test@example.invalid",
                "TERM": "xterm-256color",
            }
        )
        self.git("init", "-q", "--bare", "-b", "main", str(self.remote))
        seed = self.tmp / "seed"
        self.git("init", "-q", "-b", "main", str(seed))
        (seed / ".config/app").mkdir(parents=True)
        (seed / ".config/app/app.conf").write_text("a=1\n")
        shutil.copytree(REPO / "bootstrap", seed / "bootstrap")
        self.git("-C", str(seed), "add", "-A")
        self.git("-C", str(seed), "commit", "-qm", "init")
        self.git("-C", str(seed), "push", "-q", str(self.remote), "main")
        self.git("clone", "-q", str(self.remote), str(self.repo))
        self.git("clone", "-q", str(self.remote), str(self.office))
        self.link()
        self.dotsync("check")

    def env(self, extra: dict[str, str] | None = None) -> dict[str, str]:
        env = self.base_env.copy()
        if extra:
            env.update(extra)
        return env

    def git(
        self, *args: str, check: bool = True
    ) -> subprocess.CompletedProcess[str]:
        return subprocess.run(
            ["git", *args],
            env=self.env(),
            capture_output=True,
            text=True,
            check=check,
        )

    def git_in(
        self, repo: Path, *args: str, check: bool = True
    ) -> subprocess.CompletedProcess[str]:
        return subprocess.run(
            ["git", "-C", str(repo), *args],
            env=self.env(),
            capture_output=True,
            text=True,
            check=check,
        )

    def dotsync(self, *args: str) -> subprocess.CompletedProcess[str]:
        return subprocess.run(
            [str(DOTSYNC), *args],
            env=self.env(),
            capture_output=True,
            text=True,
        )

    def link(self) -> None:
        subprocess.run(
            ["bash", str(self.repo / "bootstrap/link.sh")],
            env=self.env(),
            check=True,
            capture_output=True,
        )

    def dump(self) -> dict:
        proc = subprocess.run(
            [str(TUI), "--dump"],
            env=self.env(),
            capture_output=True,
            text=True,
            check=True,
        )
        return json.loads(proc.stdout)

    def tui(self) -> "TuiSession":
        return TuiSession(
            [str(TUI)],
            env=self.env(),
        )

    def remote_commit(self, content: str) -> None:
        self.git_in(self.office, "pull", "-q")
        (self.office / ".config/app/app.conf").write_text(content)
        self.git_in(self.office, "commit", "-qam", "office change")
        self.git_in(self.office, "push", "-q")

    def local_commit(self, content: str) -> None:
        (self.repo / ".config/app/app.conf").write_text(content)
        self.git_in(self.repo, "commit", "-qam", "home change")

    def make_diverged(self) -> None:
        self.remote_commit("office\n")
        self.local_commit("home\n")
        self.dotsync("check")

    def make_conflict(self) -> None:
        self.make_diverged()
        proc = self.git_in(
            self.repo, "pull", "--rebase", check=False
        )
        assert proc.returncode != 0

    def resolve_and_commit(self, content: str = "merged\n") -> None:
        (self.repo / ".config/app/app.conf").write_text(content)
        self.git_in(self.repo, "add", ".config/app/app.conf")
        self.git_in(self.repo, "commit", "-qm", "manual resolution")

    def cleanup(self) -> None:
        shutil.rmtree(self.tmp, ignore_errors=True)


class TuiSession:
    def __init__(self, cmd: list[str], env: dict[str, str]) -> None:
        self.master, slave = pty.openpty()
        fcntl.ioctl(
            slave,
            termios.TIOCSWINSZ,
            struct.pack("HHHH", 40, 120, 0, 0),
        )
        self.proc = subprocess.Popen(
            cmd,
            stdin=slave,
            stdout=slave,
            stderr=slave,
            env=env,
            close_fds=True,
        )
        os.close(slave)
        self.buf = b""

    def pump(self, timeout: float = 0.05) -> bool:
        r, _, _ = select.select([self.master], [], [], timeout)
        if not r:
            return False
        try:
            chunk = os.read(self.master, 65536)
        except OSError:
            return False
        if not chunk:
            return False
        self.buf += chunk
        return True

    def wait_for(self, needle: str, timeout: float = 8.0) -> None:
        raw = needle.encode()
        end = time.time() + timeout
        while time.time() < end:
            if raw in self.buf:
                return
            if not self.pump(0.05):
                if self.proc.poll() is not None:
                    break
        raise AssertionError(
            f"timeout waiting for {needle!r}; tail={self.buf[-1500:]!r}"
        )

    def send(self, keys: str) -> None:
        os.write(self.master, keys.encode())
        # let curses process the keys and redraw
        time.sleep(0.15)
        while self.pump(0.05):
            pass

    def action(self, key: str, expect: str) -> None:
        self.send(key)
        self.wait_for(expect)

    def quit(self) -> int:
        self.send("q")
        rc = self.proc.wait(timeout=8)
        while self.pump(0.05):
            pass
        os.close(self.master)
        return rc

    def wait_exit(self, timeout: float = 8.0) -> int:
        rc = self.proc.wait(timeout=timeout)
        while self.pump(0.05):
            pass
        os.close(self.master)
        return rc

    def force_close(self) -> None:
        if self.proc.poll() is None:
            self.proc.terminate()
            try:
                self.proc.wait(timeout=2)
            except subprocess.TimeoutExpired:
                self.proc.kill()
        try:
            os.close(self.master)
        except OSError:
            pass


class DotsyncTuiTest(unittest.TestCase):
    def setUp(self) -> None:
        self.fx = Fixture()
        self.sessions: list[TuiSession] = []

    def tearDown(self) -> None:
        for session in self.sessions:
            session.force_close()
        self.fx.cleanup()

    def session(self) -> TuiSession:
        session = self.fx.tui()
        self.sessions.append(session)
        session.wait_for("dotsync")
        return session

    def test_state_collection(self) -> None:
        fx = self.fx
        state = fx.dump()
        self.assertIsNone(state["operation"])
        self.assertEqual(state["dirty"], [])
        self.assertEqual(state["missing"], [])
        self.assertEqual(state["replaced"], [])
        self.assertFalse(state["stale"])

        (fx.repo / ".config/app/app.conf").write_text("a=2\n")
        (fx.repo / ".config/app/new.conf").write_text("u\n")
        state = fx.dump()
        self.assertEqual(
            sorted(state["dirty"]),
            [[" M", ".config/app/app.conf"], ["??", ".config/app/new.conf"]],
        )
        (fx.repo / ".config/app/new.conf").unlink()
        fx.git_in(fx.repo, "checkout", "--", ".config/app/app.conf")

        link = fx.home / ".config/app/app.conf"
        link.unlink()
        link.write_text("a=1\n")
        state = fx.dump()
        self.assertEqual(state["replaced"], [".config/app/app.conf"])
        link.unlink()
        state = fx.dump()
        self.assertEqual(state["missing"], [".config/app/app.conf"])
        fx.link()
        state = fx.dump()
        self.assertEqual(state["missing"], [])
        self.assertEqual(state["replaced"], [])

        last_fetch = fx.state / "dotsync/last_fetch"
        last_fetch.write_text(str(int(time.time()) - 7200))
        self.assertTrue(fx.dump()["stale"])
        fx.dotsync("check")
        self.assertFalse(fx.dump()["stale"])

        proc = subprocess.run(
            [str(DOTSYNC), "tui", "--dump"],
            env=fx.env(),
            capture_output=True,
            text=True,
            check=True,
        )
        self.assertIn('"operation": null', proc.stdout)
        proc = subprocess.run(
            [str(DOTSYNC), "tui"],
            env=fx.env(),
            stdin=subprocess.DEVNULL,
            capture_output=True,
            text=True,
        )
        self.assertNotEqual(proc.returncode, 0)
        self.assertIn("interactive terminal", proc.stderr)

    def test_commit_push_pull(self) -> None:
        fx = self.fx
        (fx.repo / ".config/app/app.conf").write_text("a=2\n")
        session = self.session()
        session.action("c", "[y] yes")
        session.send("y")
        session.wait_for("Committed changes")
        self.assertEqual(session.quit(), 0)
        state = fx.dump()
        self.assertEqual(state["dirty"], [])
        self.assertEqual(state["ahead"], 1)

        session = self.session()
        session.action("p", "Pushed local commits")
        self.assertEqual(session.quit(), 0)
        state = fx.dump()
        self.assertEqual(state["ahead"], 0)
        self.assertEqual(state["behind"], 0)

        fx.git_in(fx.office, "pull", "-q")
        (fx.office / ".config/app/extra.conf").write_text("x\n")
        fx.git_in(fx.office, "add", "-A")
        fx.git_in(fx.office, "commit", "-qm", "extra")
        fx.git_in(fx.office, "push", "-q")
        fx.dotsync("check")
        self.assertEqual(fx.dump()["behind"], 1)

        session = self.session()
        session.action("u", "Pulled (fast-forward)")
        self.assertEqual(session.quit(), 0)
        link = fx.home / ".config/app/extra.conf"
        self.assertTrue(link.is_symlink())
        self.assertEqual(
            os.readlink(link),
            str(fx.repo / ".config/app/extra.conf"),
        )

    def test_conflict_integrate_abort_continue(self) -> None:
        fx = self.fx
        fx.make_diverged()

        session = self.session()
        session.action("i", "REBASE IN PROGRESS")
        session.wait_for("conflict")
        session.send("q")
        session.wait_for("[y] yes")
        session.send("y")
        self.assertEqual(session.wait_exit(), 0)
        state = fx.dump()
        self.assertEqual(state["operation"], "rebase")
        self.assertEqual(state["conflicts"], [".config/app/app.conf"])
        self.assertFalse(state["paused"])

        # Abort returns to the diverged state.
        session = self.session()
        session.wait_for("Resolve 1 conflicted")
        session.action("a", "[y] yes")
        session.send("y")
        session.wait_for("Aborted rebase")
        self.assertEqual(session.quit(), 0)
        state = fx.dump()
        self.assertIsNone(state["operation"])
        self.assertEqual((state["ahead"], state["behind"]), (1, 1))

        # Integrate again, resolve by hand and commit: this is the paused
        # rebase state that `git commit` leaves behind.
        session = self.session()
        session.action("i", "REBASE IN PROGRESS")
        session.send("q")
        session.wait_for("[y] yes")
        session.send("y")
        self.assertEqual(session.wait_exit(), 0)
        fx.resolve_and_commit()
        state = fx.dump()
        self.assertEqual(state["operation"], "rebase")
        self.assertEqual(state["conflicts"], [])
        self.assertTrue(state["paused"])

        session = self.session()
        session.wait_for("No conflicts pending")
        session.action("r", "Rebase finished")
        self.assertEqual(session.quit(), 0)
        state = fx.dump()
        self.assertIsNone(state["operation"])
        self.assertEqual(state["ahead"], 1)
        self.assertEqual(
            (fx.repo / ".config/app/app.conf").read_text(), "merged\n"
        )
        log = fx.git_in(
            fx.repo, "log", "--format=%s", "-2"
        ).stdout
        self.assertIn("manual resolution", log)

    def test_edit_conflicts_with_editor(self) -> None:
        fx = self.fx
        fx.make_conflict()
        editor = fx.tmp / "editor.sh"
        editor.write_text(
            "#!/bin/sh\nprintf 'resolved by editor\\n' > \"$1\"\n"
        )
        editor.chmod(0o755)
        session = TuiSession(
            [str(TUI)],
            env=fx.env({"EDITOR": str(editor), "VISUAL": ""}),
        )
        self.sessions.append(session)
        session.wait_for("Resolve 1 conflicted")
        session.action("e", "Continue the rebase now?")
        session.send("y")
        session.wait_for("Rebase finished")
        self.assertEqual(session.quit(), 0)
        state = fx.dump()
        self.assertIsNone(state["operation"])
        self.assertEqual(
            (fx.repo / ".config/app/app.conf").read_text(),
            "resolved by editor\n",
        )
        backup = fx.home / ".config/app/app.conf"
        self.assertTrue(backup.is_symlink())

    def test_relink_missing_and_replaced(self) -> None:
        fx = self.fx
        link = fx.home / ".config/app/app.conf"
        link.unlink()
        self.assertEqual(fx.dump()["missing"], [".config/app/app.conf"])
        session = self.session()
        session.action("l", "Relinked dotfiles")
        self.assertEqual(session.quit(), 0)
        self.assertEqual(
            os.readlink(link),
            str(fx.repo / ".config/app/app.conf"),
        )

        link.unlink()
        link.write_text("a=1\n")
        self.assertEqual(fx.dump()["replaced"], [".config/app/app.conf"])
        session = self.session()
        session.action("L", "[y] yes")
        session.send("y")
        session.wait_for("Relinked dotfiles (1 backed up)")
        self.assertEqual(session.quit(), 0)
        self.assertTrue(link.is_symlink())
        backups = list(
            (fx.home / ".config/app").glob("app.conf.bak.*")
        )
        self.assertEqual(len(backups), 1)


if __name__ == "__main__":
    unittest.main(verbosity=2)
