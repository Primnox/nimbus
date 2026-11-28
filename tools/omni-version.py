# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

"""Prints the Nimbus version inside a browser/omni.ja, or with a second
argument rewrites it there, the way a newer release's files would differ.
test-update-refresh.js uses it on a copy; never point it at the installed one.

    python -I tools/omni-version.py <copy>/browser/omni.ja [new-version]
"""

import re
import sys
import zipfile
from pathlib import Path

NAME = "chrome/browser/content/browser/nimbus/version.mjs"
PATTERN = rb'VERSION = "([^"]+)"'


def main():
    omni = Path(sys.argv[1])
    with zipfile.ZipFile(omni) as src:
        found = re.search(PATTERN, src.read(NAME))
        if len(sys.argv) < 3:
            print(found.group(1).decode() if found else "")
            return
        new = sys.argv[2]
        tmp = omni.with_name(omni.name + ".tmp")
        with zipfile.ZipFile(tmp, "w") as dst:
            for info in src.infolist():
                data = src.read(info)
                if info.filename == NAME:
                    data = re.sub(PATTERN, f'VERSION = "{new}"'.encode(), data)
                dst.writestr(info, data, compress_type=info.compress_type)
    tmp.replace(omni)
    print(new)


if __name__ == "__main__":
    main()
