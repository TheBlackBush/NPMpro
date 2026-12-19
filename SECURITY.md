# Security policy

## Supported versions

Only the latest release of NPMpro is supported. A fix ships as a new release, so update to the newest version before reporting. The `:develop` image is a test build and has no support.

## Reporting a vulnerability

Please do not open a public issue or discussion for a vulnerability.

Report it privately through GitHub: open the [private vulnerability report form](https://github.com/TheBlackBush/NPMpro/security/advisories/new) of this repository. Include the NPMpro version, what you found, how to reproduce it and what an attacker gains. Do not include real credentials.

NPMpro is maintained by one person. You can expect an acknowledgement within 7 days and a first assessment within 14 days. Fixes follow as fast as the severity and the work allow, and you are told when one is released. Credit in the release notes is given if you want it.

## Scope

In scope:

- the NPMpro image, its backend, its web UI and the nginx configuration it generates
- the build and release workflows of this repository

Out of scope:

- upstream nginx, Alpine packages, CrowdSec and other third-party software: report those to their own projects (a note here is welcome when NPMpro ships an affected version)
- setups that the [documentation](https://github.com/TheBlackBush/NPMpro/wiki) advises against

## Verifying what you run

Release images are signed and come with a package list (SBOM). How to check them is described in the wiki: [Verify an image and its package list (SBOM)](https://github.com/TheBlackBush/NPMpro/wiki/Security#verify-an-image-and-its-package-list-sbom). More on hardening an installation is on the [Security page](https://github.com/TheBlackBush/NPMpro/wiki/Security).
