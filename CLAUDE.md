# Bridge Report Generator — Project Context

## What This Is

A tool for generating monthly merchant analytics reports from a Bridge platform CSV export. Built for internal use: load a CSV, pick a month, generate a self-contained HTML report to review and email to the merchant.

Two files that must always be kept in sync:

| File | Purpose |
|------|---------|
| `app.html` | Browser-based UI — drag-and-drop CSV, configure options, generate report |
| `generate_report.js` | Node.js CLI — `node generate_report.js <file.csv>` — batch-writes one HTML file per merchant |

Both files contain parallel implementations of all data logic (`aggregateMonth`, `analyzeCampaigns`, `buildCampaignHTML`, chart data computation). Any change to business logic must be applied to both.

---

## How to Use

**Browser app:**
Open `app.html` directly in Chrome or Safari (no server needed). Drag a Bridge CSV onto the drop zone, select a report month, optionally toggle sections on/off, click Generate. The report opens in a new tab and auto-downloads as a `.html` file.

**CLI:**
```bash
node generate_report.js "Bridge General Stats.csv"
```
Writes one `report-YYYY-MM-<merchant-slug>.html` per merchant found in the CSV, in the same directory as the input file.

---

## CSV Format

Bridge exports a daily CSV with one row per merchant per day.

**Key columns (exact names, case-sensitive):**

| Column | Type | Notes |
|--------|------|-------|
| `Date` | `YYYY-MM-DD` | Primary key for all date logic |
| `Merchant Name` | string | Used to group rows per merchant |
| `Cards Added` | daily | New wallet cards added |
| `Total Cards` | cumulative snapshot | Available from Aug 2025; earlier months reconstructed from cumulative Cards Added |
| `Passes Added` | daily | New wallet passes (one card can have multiple passes) |
| `Total Passes` | cumulative snapshot | Available from Feb 2025 |
| `Total Shared Passes` | cumulative snapshot | Passes that came from a shared card |
| `iOS Passes` | daily | iOS card adds |
| `Android Passes` | daily | Android card adds |
| `Initial Balance` | daily sum | Amount loaded onto cards |
| `Current Balance` | daily | Used for outstanding balance (taken from last row of month) |
| `Total Spent` | daily | Spend |
| `Total Balance Remaining` | cumulative | Outstanding float (taken from last row) |
| `Total Notification Subscribers` | cumulative | Taken from last row |
| `Total Notifications` | daily | All notification types combined |
| `Campaign Notifications` | daily | Push campaign sends |
| `Cart Notifications` | daily | |
| `Engagement Notifications` | daily | |
| `Reengagement Notifications` | daily | |
| `Enrolment Notifications` | daily | |
| `Cancel Notifications` | daily | |
| `Enter Register Flow` | daily | Gift card funnel top |
| `Gift Card Requested` | daily | Funnel middle |
| `Register Gift Card Added` | daily | Funnel bottom |
| `Total Cards (With NO Balance)` | cumulative snapshot | Inactive card holders |

---

## Code Architecture

### Shared logic (both files)

**`aggregateMonth(rows)`**
Takes an array of daily rows for one month, returns a single aggregate object. Sums daily fields, takes cumulative fields from the last row of the month, computes derived metrics (balance utilization, weekend/weekday averages, iOS/Android split, daily arrays for charts).

Returns: `cards_added`, `total_cards_end`, `passes_added`, `total_passes_end`, `total_passes_shared_end`, `total_loaded`, `total_spent`, `outstanding_balance`, `balance_utilization`, `total_subs_end`, `new_subscribers`, `inactive_cards`, `notifications_sent`, `cart_notifs`, `campaign_notifs`, `engagement_notifs`, `reengagement_notifs`, `enrolment_notifs`, `cancel_notifs`, `ios_adds`, `android_adds`, `weekdayAvg`, `weekendAvg`, `register_flow`, `gift_requested`, `gift_added`, `dailyDates`, `dailyCardsAdded`, `dailySpent`.

**`analyzeCampaigns(rows)`**
Scans all rows for days with `Campaign Notifications > 0`. Groups consecutive campaign days (gap ≤ 1 day) into events. For each event computes:
- Date range (`startDate`, `endDate`)
- Spend lift % vs 7-day pre-campaign baseline
- Chart data: 3-day pre + campaign days + 3-day post window (`chartLabels`, `chartSpend`, `campaignIndices`)

Note: `dayDiff <= 1` means even a single notification on a day adjacent to a larger campaign will be grouped into that event. This is intentional for multi-day campaigns but can cause a "stray" day to be included if the data has a small number of notifications from e.g. a test send.

**`buildCampaignHTML(campaigns, reportMonthLabel)`**
Renders the campaign section HTML. Each event gets a card with:
- Date range header + lift badge (▲/▼ %)
- Notification count line
- Chart.js line chart canvas (`campaignChart-{i}`) — amber dots on campaign days, blue on pre/post window days
- Footnote: `● = campaign day(s) · 3-day pre- and post-campaign window`

If no campaigns, renders a muted placeholder note.

**`fmtDateRange(startDate, endDate)`**
Formats a date range string: `Sep 11–12, 2025` or `Feb 14, 2025`.

**Trailing 12-month trend**
Computed for every field used in charts. Pass fields (`passes_added`, `total_passes_end`, `total_passes_shared_end`) return `null` for months where `total_passes_end === 0` (pre-Feb 2025). Chart.js renders null as a gap rather than a zero bar/point.

**`hasPassData`**
`currAgg.total_passes_end > 0` — gates all pass-related UI. If false (report month is before Feb 2025), no pass KPIs, no pass charts, no passes shared stat.

### app.html-specific

**`buildReport(merchantName, mRows, reportMonth, opts = {}, chartJsSrc = null)`**

The main report builder. Returns a complete HTML string.

- `opts.showFunnel` — include Section 5 (Gift Card Funnel); default true
- `opts.showOpps` — include Section 6 (Opportunities & Insights); default true
- `opts.showCampaign` — include campaign sub-section in Section 4; default true
- `chartJsSrc` — if provided, Chart.js source is embedded inline in `<script>` tags; otherwise falls back to CDN link

**Toggle switches**
Three iOS-style toggle checkboxes in the loaded state panel (between month selector and Generate button):
- IDs: `toggle-funnel`, `toggle-opps`, `toggle-campaign`
- All checked by default

**Async `btnGenerate` click handler**
1. Fetches Chart.js from CDN (`chart.js@4.4.4`) to embed inline — makes the output file fully self-contained (works offline for the customer)
2. Reads toggle states → builds `opts`
3. Calls `buildReport`
4. Opens report in new tab (for review)
5. Auto-downloads the `.html` file (named `report-YYYY-MM-<merchant-slug>.html`)
6. Transitions app UI to `state-done`

**Chart script pattern**
To avoid nested backtick issues inside the template literal, the chart initialisation code is built as an array of plain strings joined with `\n`, then concatenated onto the end of the `chartScript` array:
```js
].join('\n')
+ (campaignChartScript ? '\n' + campaignChartScript : '')
+ (!hasPassData ? '' : '\n' + [...].join('\n'));
```

**`SC` constant**
`const SC = '</' + 'script>'` — used everywhere a literal `</script>` is needed inside a JavaScript string or template literal to prevent the HTML parser from terminating the enclosing `<script>` block prematurely.

### generate_report.js-specific

Reads the CSV, groups rows by merchant, iterates merchants, calls the same `aggregateMonth` / `analyzeCampaigns` / `buildCampaignHTML` functions, writes one HTML file per merchant. Chart.js is loaded via CDN `<script src>` in the output (no inline embedding).

The `campaignChartScript` is built using the same string-array approach as app.html and embedded via `${campaignChartScript}` in the `<script>` block of the HTML template.

---

## Report Structure

```
Page
├── Header (merchant name, report month, generated date)
├── Section 1: KPI Grid
│   ├── New Cards Added | Total Wallet Cards | Amount Loaded
│   ├── Total Spend | Notifications Sent | Notification Subscribers
│   └── [if hasPassData] New Passes Added | Total Passes | Passes Shared
├── Section 2: Pass Growth
│   ├── Cumulative Total Cards (line) | Monthly New Cards Added (bar)
│   └── [if hasPassData] Cumulative Total Passes (line) | Monthly New Passes Added (bar + Passes Shared pill)
├── Section 3: Balance & Spend
│   └── Monthly Loaded vs Spend (stacked bar) + callout boxes + context note
├── Section 4: Notifications & Subscribers
│   ├── Cumulative Subscribers (line) | Notifications Sent (stacked bar by type)
│   └── [if showCampaign] Campaign Performance cards with spend line charts
├── [if showFunnel] Section 5: Gift Card Registration Funnel
└── [if showOpps] Section 6: Opportunities & Insights
```

---

## Design Decisions & History

- **Pass data starts Feb 2025.** The CSV columns `Total Passes`, `Passes Added`, `Total Shared Passes` were added to the Bridge platform in February 2025. Pre-Feb rows have 0 for these fields. The code uses `null` (not 0) for pre-Feb months in trend arrays so Chart.js renders gaps rather than misleading zeros.

- **Total Cards reconstruction.** The `Total Cards` column was added in August 2025. For earlier months the report reconstructs a cumulative total by summing `Cards Added` from the beginning of the dataset forward.

- **Campaign grouping threshold.** Adjacent campaign days (dayDiff ≤ 1) are grouped into one event to handle genuine multi-day campaigns (e.g., a campaign that sends notifications on both Sep 11 and Sep 12). A side effect: if even 1 notification appears on the day before a main campaign day (e.g., from a test send), that day gets included in the event and highlighted on the chart.

- **Self-contained output.** Reports fetch and embed Chart.js inline at generation time so the customer receives a single `.html` file that works in any browser without an internet connection.

- **No build step.** Both files are vanilla JS — no bundler, no framework, no npm dependencies. `app.html` runs by opening it directly in a browser.

- **Font dependency.** The report uses Inter from Google Fonts via a `<link>` tag. This requires internet to display correctly, but degrades gracefully to system sans-serif.

---

## Known Gotchas

1. **Both files must stay in sync.** `app.html` and `generate_report.js` have parallel implementations of all data logic. Any change to aggregation, campaign analysis, chart data, or report HTML must be applied to both.

2. **TDZ bug (fixed in generate_report.js).** `reportMonthLabel` must be declared before `campaignSectionHtml` in the per-merchant loop. The original code had them in the wrong order.

3. **CSV column name case.** Column names are read with exact case: `Passes Added` (capital A), `Total Passes` (capital T, P), `Total Shared Passes`. Lowercase variants will silently return 0 via the `num()` helper.

4. **`</script>` in template strings.** Use `SC` constant (`'</' + 'script>'`) anywhere a closing script tag appears inside a JS string/template. Applies to both the app's own `<script>` block and the generated report's embedded chart scripts.

5. **Popup blocker.** `window.open` in the click handler is safe from popup blockers because it runs synchronously within a user gesture event. Making the handler `async` (for the Chart.js fetch) preserves this — `await` suspends but the browser still considers it user-gesture-initiated.
