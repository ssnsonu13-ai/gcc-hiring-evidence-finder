# GCC Hiring Evidence Finder

**Ask a question in plain English. See which Global Capability Centres (GCCs) have recent, dated proof of hiring, with a link to every source. The dashboard updates by itself.**

[![Check](https://github.com/ssnsonu13-ai/gcc-hiring-evidence-finder/actions/workflows/check.yml/badge.svg)](https://github.com/ssnsonu13-ai/gcc-hiring-evidence-finder/actions/workflows/check.yml)
![Node 18+](https://img.shields.io/badge/node-18%2B-brightgreen)
![No packages to install](https://img.shields.io/badge/packages%20to%20install-0-blue)
[![MIT licence](https://img.shields.io/badge/licence-MIT-lightgrey)](LICENSE)

![The dashboard answering a question, with demo data](docs/dashboard.png)

> The app comes with **demo data**: 20 invented companies and 143 made-up records, clearly marked DEMO on screen. Connect your own data when you are ready.

## What it does

- You type a question, for example: *"Which Bengaluru GCCs in banking have evidence of hiring data engineers in the past 30 days?"*
- It shows how it understood you (city, sector, role, time). You can change any of these with one click.
- Every number is backed by dated records that you can open one by one.
- A record with no date is never counted as "recent". It is shown separately.
- When your data changes, every open dashboard updates by itself. No reload.
- If your data source stops working, the app says so and keeps showing the last good results.
- No AI model, no API key, no cost. It uses fixed rules that you can read in [engine.js](engine.js).

## Try it in 2 minutes

1. Install **Node.js** (free) from [nodejs.org](https://nodejs.org). Choose the version marked **LTS**.
2. Get the code: press the green **Code** button on this page, then **Download ZIP**, and unzip it.
3. Open a terminal in that folder. On Windows: open the folder, right-click an empty space, choose **Open in Terminal**.
4. Start the app:
   ```
   node server.js
   ```
5. Open **http://localhost:4173** in your browser.
6. Click the first example under the question box. You should see **5 GCCs** and **9 records**.

To stop the app, press `Ctrl+C` in the terminal.

## Check that it works

One command tests everything:

```
node check.js
```

It takes under a minute. At the end you should see:

```
RESULT: ALL GOOD. 55 of 55 checks passed.
The app is working properly on this computer.
```

If something is wrong you will see `RESULT: PROBLEM`, and the lines that start with `FAIL` tell you what broke. The check starts its own private copy of the app, so it never touches a dashboard that is already running, your settings or your own data.

You can also check by eye. With the app running:

| Step | What to do | What you should see |
|---|---|---|
| 1 | Look at the top bar | `DEMO DATA: invented companies`, `143 records` and a green dot |
| 2 | Click the first example question | "5 GCCs match, backed by 9 dated evidence records" |
| 3 | Click any company in the table | Its records on the right, each with a date and an **Open source** link |
| 4 | Click **Clear all**, then the second example | "No GCCs match", with a button that suggests one change. This is an honest zero, not an error |
| 5 | Ask the first question again. In a second terminal run `node tools/add_record.js` | Within about 2 seconds the dashboard says "Source updated: 1 new record" and goes from 5 to 6 GCCs, without a reload |

`node data/seed.js` puts the demo data back as it was.

## Use your own data

The app does not collect data. It shows the data **you** connect. Good sources are your own research, an export from your CRM, or a data provider you have a licence for. Please use only data you are allowed to use, and do not copy data from websites whose terms forbid it.

### Option A: a Google Sheet (easiest, and it updates live)

1. Make a Google Sheet. Put these column names in the first row:
   `company, city, sector, role_title, posted_date, source_url`
2. Add one row for each job posting you found. [data/sample_sheet.csv](data/sample_sheet.csv) shows the layout.
3. In the sheet press **Share**, then under "General access" choose **Anyone with the link** (Viewer).
   Anyone who has the link can then read the sheet, so do not put private data in it.
4. Copy the link from the address bar of your browser.
5. Connect it. The app reads the sheet and tells you what it found:
   ```
   node connect.js "PASTE-YOUR-LINK-HERE"
   ```
6. Start the app with `node server.js`. The top bar now says **LIVE DATA**.

When you edit the sheet, the dashboard picks up the change by itself. The sheet is checked once a minute.

### Option B: a file on your computer (CSV or Excel)

1. In Excel choose **Save As** and pick **CSV UTF-8 (Comma delimited)**.
2. Connect it:
   ```
   node connect.js "C:\path\to\my-list.csv"
   ```
3. Start the app with `node server.js`.

Each time you save the file, the dashboard updates within about 2 seconds.

### Go back to the demo data

```
node connect.js demo
```

### The columns

The first row of your sheet must hold the column names. Capital letters do not matter.

| Column | Needed? | What to put in it | Other names that also work |
|---|---|---|---|
| `company` | Yes | Name of the GCC | company name, gcc, employer, organisation |
| `city` | Yes | City of the job | location |
| `sector` | Yes | Industry of the company | industry |
| `role_title` | Yes | Job title, such as "Senior Data Engineer" | job title, title, position, designation, role |
| `posted_date` | Strongly advised | The day the job was posted | date posted, posted on, date |
| `source_url` | Strongly advised | Link to the posting. This is your proof | link, url, job link, source link |
| `source_name` | No | Where you found it, such as "Company careers page" | source |
| `role_family` | No | The kind of role (see the list below). If you leave it out, the app works it out from the job title | job family, function |
| `parent_country` | No | Country of the parent company | country, hq country |
| `id` | No | Your own number for the row | ref, reference, record id |
| `updated_at` | No | When the row last changed, such as 2026-12-03 | last updated, updated |

Good to know:

- A row with no company, city, sector or job title is **skipped**. The app tells you which row and why. Nothing disappears silently.
- A row with no date, a date the app cannot read, or a date in the future is kept but counted as **undated**. It is never counted as recent.
- The same row typed twice is counted once.
- Everyday spellings are tidied up: "Bangalore" becomes Bengaluru, and "Banking", "Insurance" or "Fintech" become BFSI.
- Any other city or sector (say Kochi, or Aerospace) simply becomes its own filter, and you can use it in questions.
- If the app cannot tell the kind of role from a job title, it files the row under "Unclassified". It does not guess.

**Dates.** The safest ways to write a date are `2026-12-03` or `3 Dec 2026`. A date like `03/12/2026` can mean 3 December or 12 March, so the app does not guess. Google Sheets often writes dates this way. Tell the app the order once:

```
node connect.js dates DMY
```

`DMY` means day first (usual in India and the UK). `MDY` means month first (usual in the US).

**Names the app already knows**

- Cities: Bengaluru, Hyderabad, Pune, Chennai, Gurugram, Mumbai, Noida. ("Delhi NCR" in a question means Gurugram and Noida.)
- Sectors: BFSI, Retail & Consumer, Healthcare & Life Sciences, Technology, Manufacturing & Automotive, Energy, Telecom.
- Role families: Data Engineering, Data Science & ML, Software Engineering, Cloud & DevOps, Cybersecurity, Product Management, Risk & Compliance, Finance Operations.

### Option C: a JSON feed (for developers)

Point `FEED_URL` at any link that returns JSON, and say where the list is and what your fields are called:

```
FEED_URL=https://example.com/api/jobs
FEED_RECORDS_PATH=data.items
FEED_FIELD_MAP={"company":"employer.name","city":"loc","sector":"industry","role_title":"title","posted_date":"published","source_url":"link"}
FEED_TOKEN=your-token
```

## Share it with other people

By default only your own computer can open the dashboard.

**People on the same Wi-Fi or office network**

Windows (PowerShell):

```
$env:HOST = '0.0.0.0'; $env:DASHBOARD_PASSWORD = 'choose-a-password'; node server.js
```

Mac or Linux:

```
HOST=0.0.0.0 DASHBOARD_PASSWORD='choose-a-password' node server.js
```

The app prints the address the others should open, for example `http://192.168.1.20:4173`. Their browser asks for a user name and a password: any user name works, and the password is the one you chose. Windows may ask whether Node.js may use the network. Allow it for private networks.

**Anyone on the internet**

Put the app on a hosting service that runs Node.js apps (Render, Railway, Fly.io and others).

- Start command: `node server.js`
- Settings to add there: `FEED_URL` (the link to your sheet), `DASHBOARD_PASSWORD`, and `DATE_ORDER` if you need it. If the dashboard cannot be reached, also add `HOST` = `0.0.0.0`.
- Health check address, if the service asks for one: `/healthz`

Always set a password before you share real data, and use the `https://` address the hosting service gives you.

## Settings

Every setting is optional. Give it as an environment variable, or put it in `settings.json` (the file that `node connect.js` writes; see [settings.example.json](settings.example.json)). Environment variables win.

| Setting | What it does | If you leave it out |
|---|---|---|
| `PORT` | The port the app uses | 4173 |
| `HOST` | `127.0.0.1` = this computer only. `0.0.0.0` = share on the network | 127.0.0.1 |
| `DASHBOARD_PASSWORD` | The browser asks for this password before showing anything | No password |
| `FEED_URL` | Link to a Google Sheet, a CSV file or a JSON feed | Not used |
| `DATA_FILE` | A CSV or JSON file on this computer | The demo data |
| `DATE_ORDER` | `DMY` or `MDY`, for dates like 03/04/2026 | Such dates count as unreadable |
| `POLL_MS` | How often the source is checked, in milliseconds | File: 2000. Google Sheet: 60000. Other links: 30000 |
| `DATA_MODE` | The badge in the top bar: `demo` or `live` | `live` for your own data |
| `FEED_FORMAT` | `csv` or `json`, if the app cannot tell by itself | Worked out automatically |
| `FEED_RECORDS_PATH` | Where the list sits inside a JSON feed, such as `data.items` | The top of the feed |
| `FEED_FIELD_MAP` | Your field names, as JSON (see Option C) | The names in the table above |
| `FEED_TOKEN` | Sent to a private feed as `Authorization: Bearer ...` | Nothing is sent |
| `FEED_LABEL` | The source name shown in the top bar | "Google Sheet" or the site name |

## Commands

| Command | What it does |
|---|---|
| `node server.js` | Starts the dashboard |
| `node check.js` | Tests that everything works |
| `node connect.js` | Shows which data is connected, and checks it |
| `node connect.js "<link or file>"` | Connects a Google Sheet, a CSV or JSON link, or a file |
| `node connect.js dates DMY` | Reads dates like 03/04/2026 as day/month/year |
| `node connect.js demo` | Goes back to the demo data |
| `node agent.js "your question"` | Answers a question in the terminal, with no browser |
| `node tools/add_record.js` | Adds one demo record, to watch the dashboard update |

You can also put a question in the address, to share a view with a colleague:
`http://localhost:4173/?q=BFSI GCCs in Pune hiring data engineers`

## How it works

```
your data --> the app checks it every few seconds --> keeps the last good copy --> pushes changes to every open dashboard
                                                             |
                                                             +--> answers questions with the same rules the dashboard uses
```

- [engine.js](engine.js) is the one rulebook. The server, the terminal command and the browser all use this same file, so the written answer, the totals, the charts and the evidence list cannot disagree with each other.
- [connectors.js](connectors.js) reads your data: a file, a Google Sheet or a web feed.
- [server.js](server.js) is a small web server with no added packages. It pushes updates to the browser with server-sent events.
- [public/](public/) is the dashboard page.
- [tests/run_tests.js](tests/run_tests.js) holds the 55 checks that `node check.js` runs.

## Honest limits

- **The demo data is invented.** Every company name and posting in it is made up. Any likeness to a real organisation is a coincidence.
- **It is not an AI model.** It understands questions built from a city, a sector, a role and a time window. It does not hold a conversation.
- **It does not find data.** It only shows what you connect. "Hiring evidence" means the dated postings in your data, nothing more.
- **Size.** It is built for hundreds to a few thousand rows. In a test, 50,000 rows were read in under a second, but every open dashboard receives the whole list each time something changes (about 0.4 MB for every 1,000 rows). Feeds larger than 30 MB are refused.
- **Security.** There is one shared password and there are no user accounts. The app itself speaks plain `http`. On the internet, use the `https://` address of your hosting service.

**What was tested:** 55 automated checks, and the main paths by hand in a browser, on Windows 11 with Node.js 24. The same checks run on GitHub (Linux and Windows) each time the code changes: the badge at the top of this page shows the latest result. One real read of a public Google sample sheet was done by hand.

**What was not tested:** macOS, any hosting service, and a Google Sheet that is edited while the app runs.

## Ideas for what to add next

Help is welcome. Open an issue or a pull request.

- More cities, sectors and role words.
- Questions in Hindi and other languages.
- Reading Excel `.xlsx` files directly.
- A button to download the results as a CSV file.
- A Dockerfile.

If this project is useful to you, a ⭐ on GitHub helps other people find it.

## Licence

[MIT](LICENSE). You may use, change and share this code freely, including at work.
