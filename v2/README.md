# Synapse City Scoresheet v2

A new version, not an upgrade of v1. It has its own page (`/v2/`), its own backend
deployment and its own Contest Setup template, and it reads nothing from v1.

- **One contest = one Drive folder.** The Contest Setup file is copied straight into a new,
  empty folder. SETUP finds or creates everything else in that folder: `Team ID List`, the
  four Category files (`Explorer`, `Creator`, `Innovator`, `Master`) and `Photos`.
- **Teams decide the rest.** A Team ID is one or two capital letters and a number from 1 to 99
  (`A1`, `B02`, `M12`, `AA1`). `B2` and `B02` are the same team. The letters give the Track
  (`Track A`). Each team's CATEGORY in the Team ID List picks the score table and the file its
  runs go to. One Track may mix Categories. There are no judges to set up.
- **A row is a team only with details.** At least one of STATE, CODE, SCHOOL or STU1..STU3 must
  be filled in. A row without any of them is a slot kept for a team not yet registered,
  whatever its TEAM ID and CATEGORY. SETUP skips it without checking it, Status says how many
  rows it skipped, and Result ignores it when it reads the team details.
- **One scoring link per day** for every Track and Category, shown in the Setup file (B20).
  The tablet picks a Track, then a team.

| Folder           | What it is                                                          |
|------------------|---------------------------------------------------------------------|
| `index.html`, `script.js`, `submit.js`, `style.css`, `photo-resize.js` | The scoresheet page (GitHub Pages) |
| `backend/`       | The Apps Script web app: Config, Submit, photos, logs, Ranking      |
| `contest-setup/` | The script bound to the Contest Setup template                      |
| `test/`          | Node tests; Google is faked, nothing reaches it                     |

This repository is public. The code keeps only placeholders (`FILL_…`). Fill the real values
in the Apps Script editors, never in a commit.

## Deploy (once)

1. **Backend.** Create a standalone project at <https://script.google.com/> and add every
   `.gs` file of `backend/` under the same name.
   - In `Code.gs`, fill in `SHARED_KEY`, `SETUP_KEY` (different from `SHARED_KEY`) and
     `LOG_SHEET_ID`.
   - Run `xxteaTokenInitSecret()` once, then `xxteaTokenSelfTest()`. Run
     `buildMonitorSheets()` to build the log tabs.
   - Deploy › New deployment › Web app. Execute as: **Me**. Who has access: **Anyone**.
   - Put the `/exec` URL into `WEB_APP_URL` and deploy a new version. Check it with
     `<exec URL>?action=ping`.
2. **Contest Setup template.** Create a spreadsheet and open Extensions › Apps Script.
   - Add `contest-setup/Code.gs`, `Button.gs` and `appsscript.json` (show the manifest in
     Project Settings).
   - Fill in `BACKEND_URL` (the `/exec` URL), `BACKEND_KEY` (= `SHARED_KEY`), `SETUP_KEY` and
     `BACKEND_ACCOUNT` (the account the backend runs as).
   - Run `initContestSetup()` once. It lays out the Setup tab and places the SETUP button.
   - Share the template as **Viewer** with organisers, and give them its copy link:
     `https://docs.google.com/spreadsheets/d/<template id>/copy`.

The scoresheet page needs no change for a new backend: every scoring link carries the
deployment and its key.

## One contest

1. Create a new, empty Drive folder in My Drive (not a Shared Drive). Share it with
   `BACKEND_ACCOUNT` as **Editor**, and only with trusted organisers.
2. Open the template's copy link and make the copy **into that folder**.
3. Fill in Competition Name, Date (`dd/MM/yyyy`), Round 1, Round 2 and End Time. Set
   File › Settings › Time zone to the venue's local time.
4. Press **SETUP**. The first run makes the files, then binds the folder and its files to this
   Setup for good. After that, fill in the `Team ID List` and press SETUP again.
5. SETUP checks every team, sends a test run (`Submission Rehearsal`) for each Category in use,
   builds Ranking and Result, and only then writes the day's link in B20. Hand that link to
   judges only.

Rules:

- **One folder, one contest.** SETUP refuses a folder that already holds other spreadsheets,
  and a Setup moved out of its folder. For a new contest, make a new copy into a new folder.
- **An edit counts only after SETUP.** SETUP records a checked copy of the Team ID List with
  the contest, and scoring uses only that copy. A team added, moved or mistyped in the Team ID
  List or the Setup tab changes nothing until SETUP accepts it, and a list SETUP refuses
  leaves the contest running as before. Only Result reads the list directly, for STATE..STU3,
  the next time Ranking is rebuilt.
- **For a contest of several days**, change the Competition Date each morning, press SETUP,
  and hand out the new link. Yesterday's link stops working.

## Tests

Use Node 18 or later.

```sh
node v2/test/backend.test.js   # backend: Config, Submit, photos, Ranking, link days
node v2/test/setup.test.js     # Contest Setup against the real backend code
node v2/test/submit.test.js    # the page's submit.js: link, queue, retries
```
