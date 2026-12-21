# Deletes the files of one installed Python package (argument: its name). pip uninstall does nothing when pip installed
# for the PUID user: it leaves a package outside the image's Python folder alone. Run by lib/certbot.js.
import importlib.metadata
import sys

files = [file.locate() for file in importlib.metadata.distribution(sys.argv[1]).files or []]
for file in files:
    file.unlink(missing_ok=True)
for folder in sorted({file.parent for file in files}, reverse=True):
    try:
        folder.rmdir()
    except OSError:
        pass  # another package has files in it
