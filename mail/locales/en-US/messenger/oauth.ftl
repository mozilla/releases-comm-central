# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

## Prompt shown before reauthorization in external browser when it is triggered
## without user interaction.

oauth-reauthorize-title = Reauthorize access

# $hostname (String) - The hostname the reauthorization will be for.
# $username (String) - The username that should be used in the reauthorization.
oauth-reauthorize-description = { $hostname } needs you to confirm access again to keep syncing with your account. Username: { $username }

# Status bar message while signing in in the external browser.
# $username (String) - The username of the account, usually an email address.
oauth-waiting-for-browser = Waiting for you to sign in to { $username } in your browser…

# $username (String) - The username of the account, usually an email address.
oauth-signed-in = Signed in to { $username }

# $username (String) - The username of the account, usually an email address.
oauth-sign-in-timed-out = Sign-in to { $username } timed out.
