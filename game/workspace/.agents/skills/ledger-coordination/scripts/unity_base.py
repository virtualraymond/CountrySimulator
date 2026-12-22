"""Read-only Unity integration and delivery check. Run from the isolated checkout."""
import argparse
import re
import subprocess
import sys


def git(*args):
    return subprocess.check_output(["git", *args], text=True).strip()


def commit(ref):
    return git("rev-parse", "--verify", "--end-of-options", ref + "^{commit}")


def contains(branch, tip):
    return git("rev-list", "--count", "--max-count=1", branch + ".." + tip) == "0"


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--delivered", help="full confirmed integration commit SHA")
    p.add_argument("--require-base", action="store_true", help="fail if HEAD lacks the latest stable master")
    args = p.parse_args()
    branch = git("branch", "--show-current") or "detached"
    live, here = commit("refs/heads/v2"), commit("HEAD")
    stable = commit("refs/heads/master")
    print("Stable master", stable)
    if live != stable:
        sys.exit("Master differs from the v2 backing branch. Recheck after any pending merge before working.")
    print("Checkout", branch, here)
    print("Only on master / only in checkout", git("rev-list", "--left-right", "--count", live + "..." + here))
    ready = contains(here, stable)
    print("Includes stable master", ready)
    if args.delivered:
        if not re.fullmatch("[a-fA-F0-9]{40}", args.delivered):
            p.error("use the full integrated SHA")
        tip = commit(args.delivered)
        if not contains(stable, tip):
            sys.exit("Delivery unverified. Commit must be reachable from master.")
        print("Delivered", tip)
    if args.require_base and not ready:
        sys.exit("Checkout lacks current master. Follow ledger-coordination before editing.")


if __name__ == "__main__":
    try:
        main()
    except subprocess.CalledProcessError:
        sys.exit("Cannot resolve required local Git history. Check the isolated checkout and branch refs.")
