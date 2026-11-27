#  This Source Code Form is subject to the terms of the Mozilla Public
#  License, v. 2.0. If a copy of the MPL was not distributed with this
#  file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""
Pick the upstream release (git tag or npm version) a third party library should be updated to.
"""

import re
from typing import Iterable, List, NamedTuple, Optional

DEFAULT_VERSION_PATTERN = r"v?(\d+)\.(\d+)(?:\.(\d+))?"

# Libraries whose release tags don't match DEFAULT_VERSION_PATTERN.
CUSTOM_VERSION_PATTERNS = {
    # json-c-0.16-20220414
    "json-c": r"json-c-(\d+)\.(\d+)(?:\.(\d+))?-\d{8}",
}


class Version(NamedTuple):
    major: int
    minor: int
    patch: int


def parse_version(version: str, pattern: str = DEFAULT_VERSION_PATTERN) -> Optional[Version]:
    """pattern must fully match the version and capture major, minor and an optional patch."""
    match = re.fullmatch(pattern, version)
    if not match:
        return None
    major, minor, patch = match.groups()
    return Version(int(major), int(minor), int(patch or 0))


def parse_ls_remote(output: str) -> List[str]:
    """Tag names from the output of `git ls-remote --tags --refs`."""
    tags = []
    for line in output.splitlines():
        _, _, ref = line.partition("\t")
        if ref.startswith("refs/tags/"):
            tags.append(ref.removeprefix("refs/tags/"))
    return tags


def select_update(
    current_version: str,
    versions: Iterable[str],
    stable: bool,
    pattern: str = DEFAULT_VERSION_PATTERN,
) -> Optional[str]:
    """Return the version to update to, or None when there is nothing newer to take.

    versions: git tag names or npm version strings, matched against pattern.
    stable: only take patch releases of the current major.minor. Otherwise take
    the newest release of the current major, and move to the newest release of
    the next major only once the current major has nothing newer.
    """
    current = parse_version(current_version, pattern)
    if current is None:
        raise ValueError(f"Current revision {current_version} does not match {pattern}")

    newer = {}
    for name in versions:
        version = parse_version(name, pattern)
        if version and version > current:
            newer.setdefault(version, name)

    if stable:
        candidates = [v for v in newer if v[:2] == current[:2]]
    else:
        candidates = [v for v in newer if v.major == current.major]
        if not candidates and newer:
            next_major = min(v.major for v in newer)
            candidates = [v for v in newer if v.major == next_major]

    if not candidates:
        return None
    return newer[max(candidates)]
