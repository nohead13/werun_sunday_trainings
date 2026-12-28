# Sunday trainings

A web page and a script on top of a shared Google Sheet used to sign up for trainings. The sheet remains the main place to sign up: people keep using it as before.

Sheet: `WERUN SUNDAY TRAININGS`. This repository is public, so it contains neither the link nor the ID: the ID is stored in Script Properties, and participants receive it in a personal link to the page. The sheet belongs to the organiser, not to the author of this project.

## Status

| Feature | Status |
|---|---|
| Page: dates, free places, waiting list, announcements, "my place" | done, not connected to the sheet |
| Page in Estonian, Russian and English | done |
| Calendar: Google Calendar link and .ics file | done |
| Emails to the admin about changes | done, not running yet |
| Automatic sign-up for the admin, behind a flag | done, off |
| Push notifications for everyone | not started |
| Calendar subscription | not started |

The tests check the logic against a simulated sheet. The script has not been run on the live sheet yet.

## Structure

```
index.html                   the page, a single file with no build step; for GitHub Pages
apps-script/Code.gs          sheet reading, API, emails, automatic sign-up
apps-script/appsscript.json  Apps Script project settings
test/logic.test.js           logic tests, Node.js with no dependencies
```

How it fits together:

```
Google Sheet <--> Apps Script --> doGet: JSON --> index.html
                       |
                       +-- tick every 5 minutes --> emails to the admin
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
8. `TRENNI EI TOIMU` in the column or header means the training is cancelled.
9. Announcements (clothing, food) are written in a column without a date, to the right of the list. The script takes text there that is longer than 10 characters and not struck through, and shows it for every date on the tab: the sheet does not say which date it belongs to.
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
- `me` is `null` if no name was given or there is no active sign-up; `list` is `main` or `wait`.
- On error the response is `{"ok": false}`.
- The API does not return participants' names. It must stay that way: the page is open to everyone.

## Script settings

Project Settings → Script Properties:

| Property | Value |
|---|---|
| `SPREADSHEET_ID` | sheet ID, required; the part of its address between `/d/` and `/edit` |
| `ADMIN_NAME` | the name the admin signs up with; automatic sign-up does not work without it |
| `ADMIN_ALIASES` | other spellings of the name, comma-separated, optional |
| `FEATURE_AUTO_REGISTER` | `true` turns automatic sign-up on, anything else turns it off |
| `STATE` | internal, maintained by the script; do not edit by hand |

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
```

`index.html` opens directly in a browser. While `API_URL` is empty, the page shows a demo.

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

After changes: `clasp push`, then Manage deployments → Edit → New version. The address stays the same. The timer picks up new code immediately, but `/exec` only does so after a new version.

### Page

The texts are in the `TEXT` object in `index.html`. The page picks Estonian, Russian or English from the browser settings, falls back to English, and remembers a manual choice. Training titles and announcements are shown as written in the sheet.

1. Put the `/exec` address in `API_URL` in `index.html`.
2. Publish `index.html` on GitHub Pages.
3. Send participants a link in the form `https://PAGE-ADDRESS/#s=SHEET_ID`. The page remembers the ID on the device and shows the sign-up button. Without it, dates and places are visible, but the link to the sheet is not. The part after `#` is not sent to the server.

## Security

- Do not commit `.clasprc.json`: it contains access to a Google account. It is already in `.gitignore`, as is `.clasp.json`.
- Do not put the sheet's ID or link in code, the README, tests or commits. Do not publish the `#s=` link: if anyone with the link can edit the sheet, it gives that ability to everyone who receives it.
- The API returns announcement texts to everyone. If one contains a link to the sheet, that link becomes public.
- `doGet` must not write anything: anyone can call it.

## Next steps

1. Connect to the live sheet and check the numbers against it. As of 28.12.2026 there is no January tab yet; until it appears, the page will say "No new dates yet".
2. Agree with the organiser on a fixed cell for announcements.
3. Push for everyone: a manifest, a service worker and a delivery service (OneSignal or Firebase). On iPhone, push works only after the page has been added to the Home Screen.
4. Calendar subscription: a separate address that returns an .ics with a person's trainings.

## Known limitations

- Names are compared ignoring case, extra spaces and the ё/е difference. `Asmik` and `Асмик` are treated as different people.
- A partly struck-through name counts as active.
- Two people can write to the sheet at the same time. Re-checking before writing greatly reduces the risk but does not remove it completely.
- When there is a waiting list, no "a place is free" email is sent: the place goes straight to the first person in the queue.
