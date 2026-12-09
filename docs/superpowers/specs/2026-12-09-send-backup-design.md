# Send a backup to another device

## Why

People moving to a new browser or device have to get the backup file across by hand. Google
Drive sign-in was considered and rejected: it would only replace this one step, and it would cost
a Google project and review, a privacy policy, a looser Content-Security-Policy, rewording "no
account" everywhere, and another password. The device's own share sheet already reaches
AirDrop, Nearby Share, Mail, WhatsApp and "Save to Files" (iCloud Drive, Google Drive), with no
account and no server.

## Goals

- Settings → Data → Back up gets a **Send…** button next to Back up… and Import…. It builds the
  same backup file (encrypted with the backup password when one is set, asking first when none
  is) and hands it to the share sheet.
- The button appears only where the browser can share files (`navigator.canShare({ files })`).
- A cancelled share is not a backup: it doesn't mark the time of the last backup and shows no
  toast. A finished share marks it and says what was sent, like Back up… does.
- Sharing needs a recent click. Building and encrypting the file can take longer than browsers
  allow (Safari is strict), so if the share sheet is refused (`NotAllowedError`), a toast offers
  **Send** with the file already built, and that click opens the share sheet.
- The FAQ answer "Do my notes sync between devices?" and the Back up row's hint describe the
  move in three steps: send or save a backup, open Blankleaf on the new device, import it.

## Non-goals

- Google Drive, accounts or any server.
- Automatic or background backups (folder backup already covers this where it works).

## Approaches

1. **Share sheet button (chosen).** Small change, no new permissions, works on phones and most
   desktops.
2. Google Drive sign-in, a manual save and restore. Rejected (see Why).
3. Device-to-device transfer by QR code over the live-pad connection. Needs both devices open at
   once and is far bigger; not now.

## Left to the builder

- Wording of toasts, with the Back up… toasts as the model.
- Where the shared code lives (next to `exportAll` in `features/backup/actions.ts`, loaded lazily
  like it).
