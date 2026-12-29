# Sunday trainings

A web page for signing up for Sunday trainings. All data is in Firebase (Firestore). For now the shared Google Sheet is only read: people who sign up there appear on the page, and the sheet is never changed.

Sheet: `WERUN SUNDAY TRAININGS`. This repository is public, so it contains neither the link nor the ID: the ID is stored in Script Properties. The sheet belongs to the organiser, not to the author of this project.

## Structure

```
public/index.html            the page, a single file with no build step
firebase.json                Firebase Hosting and Firestore settings
firestore.rules              who may read and change what; this is what protects the data
apps-script/Code.gs          reads the sheet, messages, emails, change log
apps-script/appsscript.json  Apps Script project settings
test/page.test.js            page texts are complete in all languages
test/rules.test.js           database rules, on the Firestore emulator
test/sync.test.js            the script, on the Firestore emulator and a simulated sheet
```

How it fits together:

```
page <--> Firestore <--> Apps Script --> Google Sheet (read only for now)
  |                          |--> messages in the app (inbox) and emails
  +-- "sync" after a change ->+--> change log (private sheet)
```

The page reads and writes Firestore directly, so changes appear for everyone at once. After a change it wakes the script, which updates the counts and sends messages. A 5-minute timer does the same if that call is lost.

## Database

| Document | Contents | Who |
|---|---|---|
| `trainings/2027-01-03` | time, title, capacity, cancellation text, announcement, counts | everyone reads; the admin writes; the script writes the counts |
| `lists/2027-01-03` | people by name: who signed them up, when, cancelled or not | members read; a member changes own entries, the admin any |
| `members/{uid}` | name, own people, email, language, email settings | only that person |
| `faces/all` | Google photos of those who chose to show them | members read; each changes only their own |
| `inbox/{uid}` | last 30 messages | only that person reads; the script writes |
| `config/admins` | admin emails | only admins read; the script writes |
| `config/site` | the flags and the sheet ID, for the "Sign up in the sheet" button | members read; the script writes |
| `sheet/2027-01-03` | what the script last read from the sheet | the script only |
| `outbox/now` | emails left over from the daily limit | the script only |

The order in a list is the time of signing up. The first 16 active people are the main list, the rest are the waiting list. A cancelled entry stays, crossed out; signing up again puts the person at the end.

## The sheet

There are two modes. Turn on writing only with the consent of the sheet's owner.

**Reading (default).** The script never writes to the sheet.

- Every 5 minutes, and after each change on the page, it compares the newest 3 tabs with what it saw last time and brings only the differences into the database: new dates, times, cancellations, announcements, new names, struck-through and erased names. Erased names disappear from the page too.
- Sign-ups made on the page stay in the database and are not visible in the sheet. The page shows both together, ordered by when they were made or noticed. The page tells members about this.
- What is changed on the page stays until the same thing is changed in the sheet.
- If a date disappears from the sheet, it stays on the page and the admins get a message.

**Writing (`FEATURE_SHEET_WRITE` = `true`).** The sheet becomes a copy of the database.

- It looks as before: one tab per month, one column per training, the waiting list from the `OOTELIST` row, cancelled people struck through at the bottom. Row 1 says that sign-up is only on the site.
- Edits made by hand in a column are not read. They are overwritten the next time that training changes.
- A new month becomes the first tab, formatted like the latest one. Past months are not touched.

The time zone is `Europe/Tallinn`. A column needs a `nr` header row and a header like ` P 27.12.2026 15:30-17:30 "WOD"`; `TRENNI EI TOIMU` or `--------` means cancelled. An announcement is text in a column without a date.

## Using the page

Sign-up on the page is behind the `FEATURE_SIGNUP` flag, off by default; the database rules enforce it, for the admin too. While it is off, members see who is signed up and a button that opens the sheet. A changed flag takes effect within 5 minutes. The rest of this section describes the page with the flag on.

- Viewing dates and free places needs no login. Names are visible to members only. Anyone with a Google account can become a member.
- One account can sign up to 6 people, including its owner, and cancel them one by one.
- A name that is already active on that date is refused.
- The admin can sign up or cancel anyone, create months and dates, and change the time, title and announcement of a training, cancel it or bring it back.
- The calendar button emails the person an event (`.ics`) for one training. It has no organiser, so nobody receives replies.

## Messages

Every message appears in the app under the bell. Some are also emailed:

| Event | In the app | Email |
|---|---|---|
| cancelled, new time, back on | everyone signed up, the waiting list included | always, cannot be turned off |
| moved up from the waiting list | that person | on, can be turned off |
| new dates, announcements | members (an announcement: those signed up) | off, can be turned on |
| changes in the lists | the admin | no |

- If someone was signed up by another member, that member gets the message. The admin sees which names have no address after saving a change.
- Messages about new times, cancellations and new dates are sent about 5–10 minutes after the last edit, so quick corrections do not bother anyone.
- Emails come from the script owner's Gmail. Google limits them to about 100 recipients a day on a free account. What does not fit is sent the next day, cancellations first.

## Script settings

Project Settings → Script Properties:

| Property | Value |
|---|---|
| `ORIGINAL_SHEET_ID` | sheet ID, required; the part of its address between `/d/` and `/edit` |
| `FIREBASE_PROJECT_ID`, `FIREBASE_API_KEY` | from the Firebase project settings |
| `FEATURE_SIGNUP` | `true` turns on sign-up and cancelling on the page; anything else: the page shows the lists and sends people to the sheet |
| `FEATURE_SHEET_WRITE` | `true` lets the script write to the sheet, anything else keeps it read-only |
| `ADMIN_EMAILS` | Google accounts of the page's admins, comma-separated; if empty, the script owner is the admin |
| `ADMIN_NAME` | the name the admin signs up with; automatic sign-up does not work without it |
| `ADMIN_ALIASES` | other spellings of the name, comma-separated, optional |
| `FEATURE_AUTO_REGISTER` | `true` turns automatic sign-up on, anything else turns it off |
| `LOG_SPREADSHEET_ID` | the change log file; the script creates it and fills this in |
| `STATE`, `LIST_<date>`, `WAIT_<date>`, `NEWS`, `CONFIG`, `MIRROR`, `OUTBOX`, `DB_READY` | internal, maintained by the script; do not edit by hand. Reload the properties page before editing other properties: saving an old copy erases what the script has written since |

## Change log

On its first run the script creates a separate private spreadsheet, `Тренировки: лог изменений`, in the admin's Google Drive. It has two tabs:

- `Обзор` (overview): one line per training with the number of people signed up, for example `14/16`, or `16/16 +3` with a waiting list.
- `Лог` (log): newest first; sign-ups, cancellations, cancelled trainings and announcements, with the count after the change.

The time is when the script noticed the change, up to about 5 minutes late. Several changes noticed in one run show the same final count. The script cannot see who made a change, and it misses anything done and undone between two runs. The log contains participants' names, so do not share it publicly.

## Automatic sign-up

For the admin only, off by default. A timer adds the admin at the end of the list of each new date, once. If the admin cancels, it does not sign up for that date again. It stops 3 hours before the start (`AUTO_CUTOFF_HOURS`).

## Setup

You need VS Code and Node.js.

### Check locally

```
node test/page.test.js
npx firebase-tools emulators:exec --only firestore --project demo-test "node test/rules.test.js && node test/sync.test.js"
```

The emulator needs Java. Without it the last two tests print `SKIP`.

### Script

1. Create an empty project at script.google.com. Copy the Script ID from Project Settings.
2. Turn on the Google Apps Script API: script.google.com/home/usersettings.
3. Create a `.clasp.json` file in the root folder:

   ```json
   { "scriptId": "YOUR_ID_HERE", "rootDir": "apps-script" }
   ```

4. Push the code:

   ```
   npm install -g @google/clasp
   clasp login
   clasp push
   ```

   Without clasp, you can simply paste `Code.gs` into the online editor.
5. In the Apps Script editor, add the properties from the table above, run the `setup` function and grant access. It creates a 5-minute timer; running it again does not create duplicates.
6. Deploy → New deployment → Web app. Execute as: **Me**. Who has access: **Anyone**. Copy the `/exec` address.

After changes: `clasp push`, then `clasp update-deployment <deployment ID>` (the ID is the part of the `/exec` address between `/s/` and `/exec`), or in the editor Manage deployments → Edit → New version. The address stays the same. The timer picks up new code immediately, but `/exec` only does so after a new version.

### Firebase

The free Spark plan is enough. Use the same Google account that owns the script.

1. Create a project at console.firebase.google.com and add a Web app. Copy its config into `FIREBASE` in `public/index.html`; these values are not secret.
2. Authentication → Sign-in method → turn on Google. The Hosting domain is authorised automatically.
3. Create a Firestore database, Standard edition, in an EU region, in production mode. The rules are in `firestore.rules`.
4. Add `FIREBASE_PROJECT_ID` and `FIREBASE_API_KEY` to Script Properties.

To block someone, disable their account in Authentication → Users. Access ends within an hour, when their current login token expires.

### Page

The layout is a single column on phones and several columns from 800 px wide, four in a row from 1100 px. The texts are in the `TEXT` object in `public/index.html`. The page picks Estonian, Russian or English from the browser settings, falls back to English, and remembers a manual choice. Training titles and announcements are shown as the admin wrote them.

1. Put the `/exec` address in `API_URL` in `public/index.html`.
2. Publish to Firebase Hosting, `https://werun-prants-team.web.app`:

   ```
   npx firebase-tools login
   npx firebase-tools deploy --only hosting,firestore:rules
   ```

## Security

- `firestore.rules` is the only protection of the data: the page's own checks are for clear error texts. Run `test/rules.test.js` after every change to the rules.
- Do not commit `.clasprc.json`: it contains access to a Google account. It is already in `.gitignore`, as is `.clasp.json`.
- Do not put the sheet's ID or link in code, the README, tests or commits.
- Announcements are public. Links to Google Docs, Sheets and Drive are cut out when the script reads them from the sheet.
- Firestore holds participants' names, Google user IDs and email addresses.
- The page keeps the last data in `localStorage` (`last`) and shows it at once on the next visit. For members this includes names; signing out erases it.

## Known limitations

- Google blocks its login inside some chat apps' built-in browsers; the page has to be opened in Safari or Chrome.
- Names are compared ignoring case, extra spaces and the ё/е difference. `Asmik` and `Асмик` are treated as different people.
- One training holds at most 80 entries, cancelled ones included. The sheet shows as many as it has rows and then `+ N`.
- People who are not signed in see counts updated by the script, a few seconds late.
- There are no push notifications: messages in the app are seen when the page is opened.
