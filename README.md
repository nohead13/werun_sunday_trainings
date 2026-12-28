# Sunday trainings

A web page and a script on top of a shared Google Sheet used to sign up for trainings. The sheet remains the main place to sign up: people keep using it as before.

Sheet: `WERUN SUNDAY TRAININGS`. This repository is public, so it contains neither the link nor the ID: the ID is stored in Script Properties, and participants receive it in a personal link to the page. The sheet belongs to the organiser, not to the author of this project.

## Status

| Feature | Status |
|---|---|
| Page: dates, free places, waiting list, announcements, "my place" | done, not connected to the sheet |
| Page in Estonian, Russian and English | done |
| Calendar: an emailed event on request, which the mail app offers to add to the calendar | done |
| Emails to the admin about changes | done, not running yet |
| Sign-up through the page: Google login, several people per account, cancelling one by one | done, off, not connected to Firebase |
| Change log and overview for the admin | done, not running yet |
| Automatic sign-up for the admin, behind a flag | done, off |
| Push notifications for everyone | not started |
| Calendar subscription | not started |

The tests check the logic against a simulated sheet. The script has not been run on the live sheet yet.

## Structure

```
public/index.html            the page, a single file with no build step
firebase.json                Firebase Hosting: publishes only the public folder
firestore.rules              closes the database to everyone except the script
apps-script/Code.gs          sheet reading, API, emails, automatic sign-up
apps-script/appsscript.json  Apps Script project settings
test/page.test.js            checks that the page texts are complete in all languages
test/month.test.js           tests for creating months and adding dates
test/logic.test.js           logic tests, Node.js with no dependencies
```

How it fits together:

```
Google Sheet <--> Apps Script --> doGet: JSON --> index.html
                       |
                       +-- tick every 5 minutes --> emails to the admin
                                                --> change log (private sheet)
                                                --> automatic sign-up (if enabled)
```

## Sheet rules

This is the most important part, and it must not be broken.

1. One tab is one month (`Dets 26`, `Nov 26`). New tabs come first; the script looks at the first 3.
2. The header row is the one with a `nr` cell. Its row number differs between tabs.
3. One column is one training. The header looks like ` P 27.12.2026 15:30-17:30 "HO-HO-HO! WOD"`: date, time, optional title.
4. There are 16 places. The `OOTELIST: 17` row starts the waiting list. Capacity is worked out from the position of that row; the number 16 is not hard-coded.
5. **A cancelled sign-up is struck through, not deleted.** Struck-through names are not counted, and the row stays.
6. The main list is the first 16 names that are not struck through, from top to bottom. The rest are the waiting list. When a name is struck through, everyone below moves up one place; nobody moves any cells.
7. Someone who cancelled can sign up again further down. The new entry is the one that counts.
8. `TRENNI EI TOIMU` in the column or header means the training is cancelled. So does `--------` instead of the time in the header; the text can follow the dashes in the header or be the only filled cell of the column, and the page shows it to everyone.
9. Announcements (clothing, food) are written in a column without a date, to the right of the list. The script takes text there that is longer than 10 characters and not struck through. Such columns are sometimes sign-up lists for other events, and names must not become public: if the column has a header, only the header is used; without a header, a column with more than 3 filled cells is skipped. Announcements are shown for every date on the tab: the sheet does not say which date it belongs to.
10. The time zone is `Europe/Tallinn`.

## API

`GET <address>/exec?name=Name`; the `name` parameter is optional. Read-only; the sheet data is cached for 60 seconds.

```json
{
  "ok": true,
  "trainings": [{
    "key": "27.12.2026",
    "start": 1798378200000,
    "end": 1798385400000,
    "title": "\"HO-HO-HO! WOD\"",
    "cancelled": false,
    "capacity": 16,
    "taken": 16,
    "waiting": 6,
    "notes": ["announcement text"],
    "me": { "list": "wait", "place": 1 }
  }]
}
```

- `start` and `end` are Unix milliseconds. Past trainings are not returned.
- `me` is always `null` while `FEATURE_WEB_SIGNUP` is on, so that nobody can check other people's names; otherwise it is `null` if no name was given or there is no active sign-up; `list` is `main` or `wait`.
- `signup` next to `ok` says whether sign-up through the page is on.
- On error the response is `{"ok": false}`.
- This public API does not return participants' names. It must stay that way: the page is open to everyone.

`POST <address>/exec` is for signed-in users. The body is JSON: `token` (Firebase ID token), `action` and its fields. Actions: `me`, `join` (`name`, `code` or `ref`), `profile` (`name`, `people`), `signup` (`key`, `names`), `cancel` (`key`, `name`), and for the admin `dates` (`month`, `dates`). The response has the user's profile and the trainings; `mine` lists that user's own people, `names` everyone signed up, in order (members only). Errors: `{"ok": false, "error": "<code>", "name": "..."}`.

## Sign-up through the page

- Viewing needs no login. Signing up needs a Google login, a name (suggested from the Google account, editable), and, if `GROUP_CODE` is set, either that code or another member's invitation link (`#ref=...`). Without `GROUP_CODE` anyone with a Google account can sign up.
- One account can sign up to 6 people, including its owner. Each gets a separate row and place.
- Each square on a training shows initials, or the member's Google photo if they chose it in their profile: green for the main list, yellow for the waiting list, crossed out for cancelled. The photo appears only on a member's own sign-up made through the page.
- When a place becomes free, the person who moves from the waiting list to the main list gets an email in their language: at once if someone cancelled on the page, within about 5 minutes if a name was struck through in the sheet. It works for sign-ups made through the page.
- Members also get an email about new dates; people signed up for a date get one when it is cancelled, back on, moved to another time or has a new announcement. Everything goes into one email, sent about 5–10 minutes after the last edit of the sheet.
- The calendar button emails the signed-in person an event (`.ics`, `METHOD:PUBLISH`) for one training. It has no organizer or attendees, so nobody receives "going / not going" replies. It does not sign them up. At most 10 per account in 6 hours, and none when fewer than about 20 emails are left for the day.
- Emails about waiting-list places, new dates and announcements can be turned off in the profile. A cancellation, a new time or a training that is back on is always sent to everyone signed up, the waiting list included. After saving such a change the admin sees which names have no address. The emails come from the script owner's Gmail address; Google limits how many can be sent per day.
- The Profile button opens the page where members change their name and manage their people.
- Cancelling strikes through one name. Only names signed up through the page by the same account can be cancelled there; the rest are cancelled in the sheet.
- One account can use at most 12 rows per training, including cancelled ones, so that nobody fills up the sheet.
- A name that is already active on that date is refused, so that two people are not confused.
- Members can expand a training to see the names of everyone signed up. People who are not signed in see only the numbers.
- The admin has a "+" button that opens the "New month" screen: it suggests all Sundays 15:30–16:45, and dates and times can be changed, removed or added. A date can be marked as having no training, with the text `TRENNI EI TOIMU` or another one. The admin also sees "Edit" on every training: change the time, cancel it or bring it back. Only the column header is changed, so the names stay. A new month becomes the first tab, formatted like the latest one; for an existing month the dates are added after its last one. Times of existing trainings are changed in the sheet.
- The page never writes to the sheet or the database itself: the script checks the login and does it. All of this is off until `FEATURE_WEB_SIGNUP` is `true`.

Get the organiser's consent before turning it on.

## Script settings

Project Settings → Script Properties:

| Property | Value |
|---|---|
| `SPREADSHEET_ID` | sheet ID, required; the part of its address between `/d/` and `/edit` |
| `FEATURE_WEB_SIGNUP` | `true` turns on sign-up through the page, anything else turns it off |
| `GROUP_CODE` | optional group code for joining; if empty, anyone with a Google account can join |
| `FIREBASE_PROJECT_ID`, `FIREBASE_API_KEY` | from the Firebase project settings |
| `ADMIN_EMAILS` | extra admin Google accounts for the page, comma-separated, optional; the script owner's account is always an admin |
| `ADMIN_NAME` | the name the admin signs up with; automatic sign-up does not work without it |
| `ADMIN_ALIASES` | other spellings of the name, comma-separated, optional |
| `FEATURE_AUTO_REGISTER` | `true` turns automatic sign-up on, anything else turns it off |
| `LOG_SPREADSHEET_ID` | the change log file; the script creates it and fills this in |
| `STATE`, `LIST_<date>`, `WAIT_<date>`, `NEWS` | internal, maintained by the script; do not edit by hand |

## Change log

On its first run the script creates a separate private spreadsheet, `Тренировки: лог изменений`, in the admin's Google Drive. It has two tabs:

- `Обзор` (overview): one line per training with the number of people signed up, for example `14/16`, or `16/16 +3` with a waiting list.
- `Лог` (log): newest first; sign-ups, cancellations, erased names, cancelled trainings and announcements, with the count after the change.

The time is when the script noticed the change, up to about 5 minutes late. Several changes noticed in one run show the same final count. The script cannot see who made a change, and it misses anything done and undone between two runs. The log contains participants' names, so do not share it publicly.

## Automatic sign-up

For the admin only. It is run by a timer in the admin's account; it is not available on the page or in the API.

- Adds the name to the row right after the last used one, so it does not jump the queue.
- Does not touch other people's cells, empty rows above, or struck-through entries.
- If the admin's name was already on the list and was then struck through or erased, it does not sign up for that date again.
- Stops 3 hours before the start (`AUTO_CUTOFF_HOURS`).
- Re-reads the column before writing; if the names have changed, it waits for the next run.

Get the organiser's consent before turning it on.

## Setup

You need VS Code and Node.js.

### Check locally

```
node test/logic.test.js
node test/page.test.js
node test/month.test.js
```

`public/index.html` opens directly in a browser. While `API_URL` is empty, the page shows a demo.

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
3. Create a Firestore database, Standard edition, in an EU region, in production mode. Keep the rules closed (`allow read, write: if false;`): only the script uses the database.
4. Add `FIREBASE_PROJECT_ID`, `FIREBASE_API_KEY` and `GROUP_CODE` to Script Properties.

To block someone, disable their account in Authentication → Users, and delete the `refs/<token>` document of their invitation link in Firestore (`ref` in `users/<their ID>`); otherwise the link keeps working.

### Page

The layout is a single column on phones and several columns from 800 px wide, four in a row from 1100 px. The texts are in the `TEXT` object in `public/index.html`. The page picks Estonian, Russian or English from the browser settings, falls back to English, and remembers a manual choice. Training titles and announcements are shown as written in the sheet.

1. Put the `/exec` address in `API_URL` in `public/index.html`.
2. Publish to Firebase Hosting, `https://werun-prants-team.web.app`:

   ```
   npx firebase-tools login
   npx firebase-tools deploy --only hosting,firestore:rules
   ```

3. Send participants a link in the form `https://PAGE-ADDRESS/#s=SHEET_ID`. The page remembers the ID on the device and shows the sign-up button. Without it, dates and places are visible, but the link to the sheet is not. The part after `#` is not sent to the server.

## Security

- Do not commit `.clasprc.json`: it contains access to a Google account. It is already in `.gitignore`, as is `.clasp.json`.
- Do not put the sheet's ID or link in code, the README, tests or commits. Do not publish the `#s=` link: if anyone with the link can edit the sheet, it gives that ability to everyone who receives it.
- The API returns announcement texts to everyone. Google Docs, Sheets and Drive links are cut out of them.
- Do not put the group code in the repository. Anyone who has the code or an invitation link can join.
- Firestore holds participants' names, Google user IDs and email addresses. Keep its rules closed.
- `doGet` must not write anything: anyone can call it.
- The page keeps the last answer in `localStorage` (`last`) and shows it at once while the fresh one loads; sign-up stays disabled until then. For members this includes names, and signing out erases it.

## Next steps

1. Connect to the live sheet and check the numbers against it. As of 28.12.2026 there is no January tab yet; until it appears, the page will say "No new dates yet".
2. Agree with the organiser on a fixed cell for announcements.
3. Push for everyone: a manifest, a service worker and a delivery service (OneSignal or Firebase). On iPhone, push works only after the page has been added to the Home Screen.
4. Calendar subscription: a separate address that returns an .ics with a person's trainings.

## Known limitations

- Google blocks its login inside some chat apps' built-in browsers; the page has to be opened in Safari or Chrome.
- Names are compared ignoring case, extra spaces and the ё/е difference. `Asmik` and `Асмик` are treated as different people.
- A partly struck-through name counts as active.
- Two people can write to the sheet at the same time. Re-checking before writing greatly reduces the risk but does not remove it completely.
- When there is a waiting list, no "a place is free" email is sent: the place goes straight to the first person in the queue.
