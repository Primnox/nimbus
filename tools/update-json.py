"""Writes the file a Nimbus reads to learn of a new release, in the shape of
GitHub's own answer: the version, what's new, and the installer with its size
and SHA-256, which Nimbus checks before it runs anything.

    python3 -I tools/update-json.py <installer> <version> <text file> <owner/repo>
"""

import hashlib
import json
import sys
from pathlib import Path

setup, version, text, repo = Path(sys.argv[1]), *sys.argv[2:5]
data = setup.read_bytes()
page = f"https://github.com/{repo}/releases"
json.dump(
    {
        "tag_name": f"v{version}",
        "html_url": f"{page}/tag/v{version}",
        "body": Path(text).read_text(encoding="utf-8"),
        "assets": [
            {
                "name": setup.name,
                "size": len(data),
                "digest": f"sha256:{hashlib.sha256(data).hexdigest()}",
                "browser_download_url": f"{page}/download/v{version}/{setup.name}",
            }
        ],
    },
    sys.stdout,
    indent=2,
)
print()
