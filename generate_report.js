#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');

// ─── CLI args ────────────────────────────────────────────────────────────────
const args = process.argv.slice(2);
function getArg(flag) {
  const i = args.indexOf(flag);
  return i !== -1 && args[i + 1] ? args[i + 1] : null;
}
// Accept --input flag OR a bare positional .csv path (e.g. from drag-and-drop)
const inputFile = getArg('--input') || args.find(a => !a.startsWith('--') && a.endsWith('.csv'));
const monthArg  = getArg('--month'); // e.g. "2026-01"

if (!inputFile) {
  console.error('Usage: node generate_report.js <file.csv> [--month YYYY-MM]');
  process.exit(1);
}

// ─── CSV Parser ──────────────────────────────────────────────────────────────
function parseCSV(text) {
  const lines = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const headers = splitCSVLine(lines[0]);
  const rows = [];
  for (let i = 1; i < lines.length; i++) {
    if (!lines[i].trim()) continue;
    const fields = splitCSVLine(lines[i]);
    const obj = {};
    headers.forEach((h, idx) => { obj[h.trim()] = (fields[idx] || '').trim(); });
    rows.push(obj);
  }
  return rows;
}

function splitCSVLine(line) {
  const fields = [];
  let cur = '';
  let inQ = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') { inQ = !inQ; }
    else if (c === ',' && !inQ) { fields.push(cur); cur = ''; }
    else { cur += c; }
  }
  fields.push(cur);
  return fields;
}

function num(v) { const n = parseFloat(v); return isNaN(n) ? 0 : n; }

// ─── Load & Group ────────────────────────────────────────────────────────────
const csvText = fs.readFileSync(inputFile, 'utf8');
const allRows = parseCSV(csvText);

// Sort ascending by date
allRows.sort((a, b) => (a.Date < b.Date ? -1 : a.Date > b.Date ? 1 : 0));

// Group by merchant
const merchantMap = {};
for (const row of allRows) {
  const m = row['Merchant Name'] || 'Unknown';
  if (!merchantMap[m]) merchantMap[m] = [];
  merchantMap[m].push(row);
}

// ─── Month helpers ───────────────────────────────────────────────────────────
function monthKey(dateStr) { return dateStr ? dateStr.slice(0, 7) : ''; }
function prevMonth(ym) {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(y, m - 2, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}
function monthLabel(ym) {
  const [y, m] = ym.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
}
function monthLabelShort(ym) {
  const [y, m] = ym.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('en-US', { month: 'short', year: '2-digit' });
}

// ─── Aggregate one month's rows ───────────────────────────────────────────────
function aggregateMonth(rows) {
  if (!rows || rows.length === 0) return null;
  const sorted = [...rows].sort((a, b) => (a.Date < b.Date ? -1 : 1));
  const first = sorted[0];
  const last  = sorted[sorted.length - 1];

  let cards_added         = 0;
  let total_loaded        = 0;
  let total_spent         = 0;
  let notifications_sent  = 0;
  let ios_adds            = 0;
  let android_adds        = 0;
  let gift_requested      = 0;
  let gift_added          = 0;
  let register_flow       = 0;
  let cart_notifs         = 0;
  let campaign_notifs     = 0;
  let engagement_notifs   = 0;
  let reengagement_notifs = 0;
  let enrolment_notifs    = 0;
  let cancel_notifs       = 0;
  let passes_added        = 0;

  for (const r of sorted) {
    cards_added        += num(r['Cards Added']);
    total_loaded       += num(r['Initial Balance']);
    const sp = num(r['Total Spent']);
    if (sp > 0) total_spent += sp;
    notifications_sent += num(r['Total Notifications']);
    ios_adds           += num(r['iOS Passes']);
    android_adds       += num(r['Android Passes']);
    gift_requested     += num(r['Gift Card Requested']);
    gift_added          += num(r['Register Gift Card Added']);
    register_flow       += num(r['Enter Register Flow']);
    cart_notifs         += num(r['Cart Notifications']);
    campaign_notifs     += num(r['Campaign Notifications']);
    engagement_notifs   += num(r['Engagement Notifications']);
    reengagement_notifs += num(r['Reengagement Notifications']);
    enrolment_notifs    += num(r['Enrolment Notifications']);
    cancel_notifs       += num(r['Cancel Notifications']);
    passes_added        += num(r['Passes Added']);
  }

  // Total Cards: last row (reliable Aug 2025+); fallback cumulative sum
  let total_cards_end = num(last['Total Cards']);

  const outstanding_balance  = num(last['Total Balance Remaining']);
  const total_subs_end       = num(last['Total Notification Subscribers']);
  const first_subs           = num(first['Total Notification Subscribers']);
  const new_subscribers      = total_subs_end - first_subs;
  const inactive_cards       = num(last['Total Cards (With NO Balance)']);
  const balance_utilization  = total_loaded > 0 ? total_spent / total_loaded : 0;
  const gift_conversion      = gift_requested > 0 ? gift_added / gift_requested : 0;

  // Day-of-week engagement
  const byDow = { weekday: [], weekend: [] };
  for (const r of sorted) {
    const dow = new Date(r.Date).getDay(); // 0=Sun,6=Sat
    const ca = num(r['Cards Added']);
    if (dow === 0 || dow === 5 || dow === 6) byDow.weekend.push(ca);
    else byDow.weekday.push(ca);
  }
  const avg = arr => arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0;
  const weekdayAvg = avg(byDow.weekday);
  const weekendAvg = avg(byDow.weekend);

  // Daily series for current month chart
  const dailyDates    = sorted.map(r => r.Date.slice(5)); // MM-DD
  const dailyCardsAdded = sorted.map(r => num(r['Cards Added']));
  const dailySpent    = sorted.map(r => { const s = num(r['Total Spent']); return s > 0 ? s : 0; });

  const total_passes_end        = num(last['Total Passes']);
  const total_passes_shared_end = num(last['Total Shared Passes']);

  return {
    cards_added, total_cards_end, total_loaded, total_spent,
    outstanding_balance, notifications_sent, new_subscribers,
    total_subs_end, inactive_cards, gift_requested, gift_added,
    register_flow, ios_adds, android_adds,
    balance_utilization, gift_conversion,
    weekdayAvg, weekendAvg,
    dailyDates, dailyCardsAdded, dailySpent,
    rowCount: sorted.length,
    cart_notifs, campaign_notifs, engagement_notifs,
    reengagement_notifs, enrolment_notifs, cancel_notifs,
    passes_added, total_passes_end, total_passes_shared_end,
  };
}

// ─── Campaign analysis ────────────────────────────────────────────────────────
function analyzeCampaigns(rows) {
  // rows = all rows for merchant, sorted ascending by date
  const campaignDays = rows.filter(r => num(r['Campaign Notifications']) > 0);
  if (campaignDays.length === 0) return [];

  // Group consecutive campaign days (gap ≤ 1 day) into events
  const events = [];
  let current = [campaignDays[0]];
  for (let i = 1; i < campaignDays.length; i++) {
    const prevDt = new Date(campaignDays[i - 1].Date + 'T12:00:00');
    const currDt = new Date(campaignDays[i].Date + 'T12:00:00');
    const dayDiff = (currDt - prevDt) / 86400000;
    if (dayDiff <= 1) {
      current.push(campaignDays[i]);
    } else {
      events.push(current);
      current = [campaignDays[i]];
    }
  }
  events.push(current);

  return events.map(eventRows => {
    const startDate = eventRows[0].Date;
    const endDate   = eventRows[eventRows.length - 1].Date;

    // Window: event days + 2 following days
    const windowEnd = new Date(endDate + 'T12:00:00');
    windowEnd.setDate(windowEnd.getDate() + 2);
    const windowEndStr = windowEnd.toISOString().slice(0, 10);

    // Baseline: 7 days before first campaign day
    const baselineEnd   = new Date(startDate + 'T12:00:00');
    baselineEnd.setDate(baselineEnd.getDate() - 1);
    const baselineEndStr   = baselineEnd.toISOString().slice(0, 10);
    const baselineStart    = new Date(startDate + 'T12:00:00');
    baselineStart.setDate(baselineStart.getDate() - 7);
    const baselineStartStr = baselineStart.toISOString().slice(0, 10);

    const windowRows   = rows.filter(r => r.Date >= startDate && r.Date <= windowEndStr);
    const baselineRows = rows.filter(r => r.Date >= baselineStartStr && r.Date <= baselineEndStr);

    const posSpend = arr => arr.map(r => num(r['Total Spent'])).filter(v => v > 0);
    const avg = arr => arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0;

    const windowSpendAvg   = avg(posSpend(windowRows));
    const baselineSpendAvg = avg(posSpend(baselineRows));
    const liftPct = baselineSpendAvg > 0
      ? (windowSpendAvg / baselineSpendAvg - 1) * 100
      : null;

    const sum = (arr, col) => arr.reduce((s, r) => s + num(r[col]), 0);

    // Build chart date range: 3 days before startDate to 3 days after endDate
    const chartStartDt = new Date(startDate + 'T12:00:00');
    chartStartDt.setDate(chartStartDt.getDate() - 3);
    const chartEndDt = new Date(endDate + 'T12:00:00');
    chartEndDt.setDate(chartEndDt.getDate() + 3);
    const chartDates = [];
    const chartCurDt = new Date(chartStartDt);
    while (chartCurDt <= chartEndDt) {
      chartDates.push(chartCurDt.toISOString().slice(0, 10));
      chartCurDt.setDate(chartCurDt.getDate() + 1);
    }
    const chartLabels = chartDates.map(d => {
      const dt = new Date(d + 'T12:00:00');
      return dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    });
    const spendByDate = {};
    for (const r of rows) {
      const s = num(r['Total Spent']);
      if (s > 0) spendByDate[r.Date] = s;
    }
    const chartSpend = chartDates.map(d => spendByDate[d] || 0);
    const campaignDaySet = new Set(eventRows.map(r => r.Date));
    const campaignIndices = chartDates.reduce((acc, d, i) => {
      if (campaignDaySet.has(d)) acc.push(i);
      return acc;
    }, []);

    return {
      startDate,
      endDate,
      campaignNotifs:     sum(eventRows, 'Campaign Notifications'),
      engagementNotifs:   sum(eventRows, 'Engagement Notifications'),
      reengagementNotifs: sum(eventRows, 'Reengagement Notifications'),
      windowSpendAvg,
      baselineSpendAvg,
      liftPct,
      windowDays:   windowRows.length,
      baselineDays: baselineRows.length,
      chartLabels, chartSpend, campaignIndices,
    };
  });
}

function fmtDateRange(startDate, endDate) {
  const s = new Date(startDate + 'T12:00:00');
  const e = new Date(endDate   + 'T12:00:00');
  const sm = s.toLocaleDateString('en-US', { month: 'short' });
  const em = e.toLocaleDateString('en-US', { month: 'short' });
  const sd = s.getDate(), ed = e.getDate(), yr = e.getFullYear();
  if (startDate === endDate) return `${sm} ${sd}, ${yr}`;
  if (sm === em) return `${sm} ${sd}–${ed}, ${yr}`;
  return `${sm} ${sd} – ${em} ${ed}, ${yr}`;
}

function buildCampaignHTML(campaigns, reportMonthLabel) {
  if (campaigns.length === 0) {
    return `<p class="no-campaign-note">No push campaigns ran in ${reportMonthLabel}. When campaigns are launched, spend lift analysis will appear here.</p>`;
  }
  const cards = campaigns.map((c, i) => {
    const dateRange = fmtDateRange(c.startDate, c.endDate);
    const notifParts = [];
    if (c.campaignNotifs     > 0) notifParts.push(`Campaign: ${Math.round(c.campaignNotifs).toLocaleString('en-US')}`);
    if (c.engagementNotifs   > 0) notifParts.push(`Engagement: ${Math.round(c.engagementNotifs).toLocaleString('en-US')}`);
    if (c.reengagementNotifs > 0) notifParts.push(`Re-engagement: ${Math.round(c.reengagementNotifs).toLocaleString('en-US')}`);
    const notifLine = notifParts.join(' · ');
    let liftBadge = '';
    if (c.liftPct !== null) {
      const isUp = c.liftPct >= 0;
      const cls  = isUp ? 'lift-up' : 'lift-down';
      const arrow = isUp ? '▲' : '▼';
      liftBadge = `<span class="lift-badge ${cls}">${arrow} ${Math.abs(c.liftPct).toFixed(1)}%</span>`;
    }
    return `<div class="campaign-card">
        <div class="campaign-card-header">
          <div class="campaign-date">${dateRange}</div>
          ${liftBadge}
        </div>
        <div class="campaign-notif-counts">${notifLine}</div>
        <div class="chart-wrap" style="height:180px"><canvas id="campaignChart-${i}"></canvas></div>
        <div class="campaign-footnote">● = campaign day(s) · 3-day pre- and post-campaign window</div>
      </div>`;
  }).join('\n');
  return `<div class="campaign-section">
      <div class="campaign-heading">Push Campaign Performance</div>
      <div class="campaign-cards">${cards}</div>
    </div>`;
}

// ─── Per-merchant report generation ──────────────────────────────────────────
for (const [merchantName, mRows] of Object.entries(merchantMap)) {
  console.log(`\nProcessing merchant: ${merchantName} (${mRows.length} rows)`);

  // Group by month
  const byMonth = {};
  for (const r of mRows) {
    const mk = monthKey(r.Date);
    if (!byMonth[mk]) byMonth[mk] = [];
    byMonth[mk].push(r);
  }
  const allMonths = Object.keys(byMonth).sort();

  // Determine reporting month
  let reportMonth = monthArg;
  if (!reportMonth) {
    // Pick most recent month with >= 28 rows
    for (let i = allMonths.length - 1; i >= 0; i--) {
      if (byMonth[allMonths[i]].length >= 28) {
        reportMonth = allMonths[i];
        break;
      }
    }
    if (!reportMonth) reportMonth = allMonths[allMonths.length - 1];
  }
  const priorMonthKey = prevMonth(reportMonth);

  console.log(`  Report month: ${reportMonth}, prior: ${priorMonthKey}`);

  const currAgg = aggregateMonth(byMonth[reportMonth]);
  const prevAgg = aggregateMonth(byMonth[priorMonthKey]);

  if (!currAgg) { console.warn(`  No data for ${reportMonth}, skipping.`); continue; }

  const hasPassData = currAgg.total_passes_end > 0;

  // Trailing 12-month series (ending with reportMonth)
  const trailing12 = [];
  let cursor = reportMonth;
  for (let i = 0; i < 12; i++) {
    trailing12.unshift(cursor);
    cursor = prevMonth(cursor);
  }

  // Pre-compute running cumulative Cards Added through end of each month.
  // Used as fallback for months where Total Cards column is 0 (pre-Aug 2025).
  let runningCardsAdded = 0;
  const cumulativeCardsByMonth = {};
  for (const mk of allMonths) {
    const agg = aggregateMonth(byMonth[mk]);
    if (agg) runningCardsAdded += agg.cards_added;
    cumulativeCardsByMonth[mk] = runningCardsAdded;
  }

  const trend = trailing12.map(mk => {
    const agg = aggregateMonth(byMonth[mk]);
    // If Total Cards is 0 for this month (unreliable early data), fall back
    // to the running cumulative sum of Cards Added through that month's end.
    const total_cards_end = agg
      ? (agg.total_cards_end > 0 ? agg.total_cards_end : (cumulativeCardsByMonth[mk] || 0))
      : 0;
    return {
      label:               monthLabelShort(mk),
      cards_added:         agg ? agg.cards_added : 0,
      total_cards_end,
      total_loaded:        agg ? agg.total_loaded : 0,
      total_spent:         agg ? agg.total_spent : 0,
      notifications_sent:  agg ? agg.notifications_sent : 0,
      total_subs_end:      agg ? agg.total_subs_end : 0,
      cart_notifs:         agg ? agg.cart_notifs : 0,
      campaign_notifs:     agg ? agg.campaign_notifs : 0,
      engagement_notifs:   agg ? agg.engagement_notifs : 0,
      reengagement_notifs: agg ? agg.reengagement_notifs : 0,
      enrolment_notifs:    agg ? agg.enrolment_notifs : 0,
      cancel_notifs:       agg ? agg.cancel_notifs : 0,
      passes_added:            agg && agg.total_passes_end > 0 ? agg.passes_added : null,
      total_passes_end:        agg && agg.total_passes_end > 0 ? agg.total_passes_end : null,
      total_passes_shared_end: agg && agg.total_passes_shared_end > 0 ? agg.total_passes_shared_end : null,
    };
  });

  // MoM delta helper
  function delta(cur, prv) {
    if (!prv || prv === 0) return null;
    return ((cur - prv) / Math.abs(prv)) * 100;
  }
  function fmtDelta(pct, posDir) {
    if (pct === null) return { html: '<span class="badge neutral">N/A</span>', arrow: '' };
    const up    = pct >= 0;
    const good  = posDir === 'up' ? up : !up;
    const cls   = good ? 'badge-up' : 'badge-down';
    const arrow = up ? '▲' : '▼';
    const abs   = Math.abs(pct).toFixed(1);
    return { html: `<span class="badge ${cls}">${arrow} ${abs}%</span>`, arrow };
  }
  function fmtDeltaPP(pp, posDir) {
    if (pp === null) return { html: '<span class="badge neutral">N/A</span>' };
    const up   = pp >= 0;
    const good = posDir === 'up' ? up : !up;
    const cls  = good ? 'badge-up' : 'badge-down';
    const arrow = up ? '▲' : '▼';
    const abs  = Math.abs(pp).toFixed(1);
    return { html: `<span class="badge ${cls}">${arrow} ${abs}pp</span>` };
  }

  const p = prevAgg || {};
  const kpis = {
    cards_added:        { cur: currAgg.cards_added,        prv: p.cards_added,        posDir: 'up',   fmt: 'int'  },
    total_cards:        { cur: currAgg.total_cards_end,    prv: p.total_cards_end,    posDir: 'up',   fmt: 'int'  },
    total_loaded:       { cur: currAgg.total_loaded,       prv: p.total_loaded,       posDir: 'up',   fmt: 'usd'  },
    total_spent:        { cur: currAgg.total_spent,        prv: p.total_spent,        posDir: 'up',   fmt: 'usd'  },
    notifications_sent: { cur: currAgg.notifications_sent, prv: p.notifications_sent, posDir: 'up',   fmt: 'int'  },
    total_subs:         { cur: currAgg.total_subs_end,     prv: p.total_subs_end,     posDir: 'up',   fmt: 'int'  },
    ...(hasPassData ? {
      passes_added: { cur: currAgg.passes_added,             prv: p.passes_added || 0,             posDir: 'up', fmt: 'int' },
      total_passes: { cur: currAgg.total_passes_end,         prv: p.total_passes_end || 0,         posDir: 'up', fmt: 'int' },
      passes_shared:{ cur: currAgg.total_passes_shared_end,  prv: p.total_passes_shared_end || 0,  posDir: 'up', fmt: 'int' },
    } : {}),
  };

  function fmtVal(v, fmt) {
    if (fmt === 'usd') return '$' + v.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 0 });
    if (fmt === 'int') return Math.round(v).toLocaleString('en-US');
    if (fmt === 'pct') return (v * 100).toFixed(1) + '%';
    return v;
  }

  // Build KPI card HTML helper
  function kpiCard(label, key, icon) {
    const k = kpis[key];
    const d = delta(k.cur, k.prv);
    const bd = fmtDelta(d, k.posDir);
    return `
      <div class="kpi-card">
        <div class="kpi-icon">${icon}</div>
        <div class="kpi-label">${label}</div>
        <div class="kpi-value">${fmtVal(k.cur, k.fmt)}</div>
        <div class="kpi-mom">${bd.html} <span class="mom-label">vs ${monthLabel(priorMonthKey)}</span></div>
      </div>`;
  }

  // Pass KPI row (rendered when hasPassData)
  const passKpiHtml = hasPassData ? `
    <div class="kpi-grid" style="margin-top:16px">
      ${kpiCard('New Passes Added', 'passes_added', '🎫')}
      ${kpiCard('Total Passes', 'total_passes', '📱')}
      ${kpiCard('Passes Shared', 'passes_shared', '🔗')}
    </div>` : '';

  // Balance utilization color
  const utilPct = currAgg.balance_utilization * 100;
  const utilColor = utilPct >= 40 ? '#00C48C' : utilPct >= 20 ? '#FFB400' : '#FF4757';

  // Opportunities
  const opps = [];
  if (currAgg.total_cards_end > 0 && currAgg.inactive_cards / currAgg.total_cards_end > 0.35) {
    opps.push(`<li><strong>${Math.round(currAgg.inactive_cards).toLocaleString()} inactive card holders</strong> (${(currAgg.inactive_cards / currAgg.total_cards_end * 100).toFixed(0)}% of total) represent a re-engagement opportunity — consider a targeted push notification campaign to prompt reloading.</li>`);
  }
  if (prevAgg && prevAgg.new_subscribers > 0) {
    const subDelta = delta(currAgg.new_subscribers, prevAgg.new_subscribers);
    if (subDelta !== null && subDelta < -20) {
      opps.push(`<li><strong>New subscriber growth declined ${Math.abs(subDelta).toFixed(0)}% month-over-month</strong> — consider refreshing in-store QR placement or offering an onboarding incentive to drive sign-ups.</li>`);
    }
  }
  if (prevAgg) {
    const utilDelta = (currAgg.balance_utilization - prevAgg.balance_utilization) * 100;
    if (utilDelta > 10) {
      opps.push(`<li><strong>Spend velocity is accelerating</strong> — balance utilization rose ${utilDelta.toFixed(1)} percentage points month-over-month, indicating customers are increasingly redeeming stored value.</li>`);
    }
  }
  if (prevAgg) {
    const loadDelta = delta(currAgg.total_loaded, prevAgg.total_loaded);
    if (loadDelta !== null && loadDelta < -15) {
      opps.push(`<li><strong>Card loading volume declined ${Math.abs(loadDelta).toFixed(0)}%</strong> — review in-store gift card promotion activity and consider a seasonal loading incentive.</li>`);
    }
  }
  // Weekend/weekday insight always shown
  const weRatio = currAgg.weekdayAvg > 0 ? currAgg.weekendAvg / currAgg.weekdayAvg : 0;
  opps.push(`<li><strong>Weekend engagement is ${weRatio.toFixed(1)}× weekday average</strong> (Fri–Sun avg: ${currAgg.weekendAvg.toFixed(1)} cards/day vs ${currAgg.weekdayAvg.toFixed(1)} weekdays) — optimal window for targeted campaigns and promotions.</li>`);

  // Funnel conversion rates
  const reqRate  = currAgg.register_flow > 0 ? currAgg.gift_requested / currAgg.register_flow * 100 : 0;
  const convRate = currAgg.gift_requested > 0 ? currAgg.gift_added / currAgg.gift_requested * 100 : 0;
  const prevReqRate  = prevAgg && prevAgg.register_flow > 0  ? prevAgg.gift_requested / prevAgg.register_flow * 100 : null;
  const prevConvRate = prevAgg && prevAgg.gift_requested > 0 ? prevAgg.gift_added      / prevAgg.gift_requested * 100 : null;
  const convDelta = prevConvRate !== null ? fmtDeltaPP((convRate - prevConvRate), 'up') : { html: '' };

  // iOS/Android
  const totalAdds = currAgg.ios_adds + currAgg.android_adds;
  const iosPct    = totalAdds > 0 ? (currAgg.ios_adds / totalAdds * 100).toFixed(0) : 0;
  const andPct    = totalAdds > 0 ? (currAgg.android_adds / totalAdds * 100).toFixed(0) : 0;

  // Outstanding balance MoM
  const obDelta = prevAgg ? fmtDelta(delta(currAgg.outstanding_balance, prevAgg.outstanding_balance), 'up') : { html: '' };

  // new subs MoM
  const newSubsDelta = prevAgg ? fmtDelta(delta(currAgg.new_subscribers, prevAgg.new_subscribers), 'up') : { html: '' };

  // Inactive cards MoM
  const inactiveDelta = prevAgg ? fmtDelta(delta(currAgg.inactive_cards, prevAgg.inactive_cards), 'down') : { html: '' };

  // Util MoM
  const utilDeltaVal = prevAgg ? (currAgg.balance_utilization - prevAgg.balance_utilization) * 100 : null;
  const utilDeltaHtml = utilDeltaVal !== null ? fmtDeltaPP(utilDeltaVal, 'up') : { html: '' };

  // Chart data JSON
  const trendLabels    = JSON.stringify(trend.map(t => t.label));
  const trendCardsAdded = JSON.stringify(trend.map(t => t.cards_added));
  const trendTotalCards = JSON.stringify(trend.map(t => t.total_cards_end));
  const trendLoaded    = JSON.stringify(trend.map(t => t.total_loaded));
  const trendSpent     = JSON.stringify(trend.map(t => t.total_spent));
  const trendNotifs       = JSON.stringify(trend.map(t => t.notifications_sent));
  const trendSubs         = JSON.stringify(trend.map(t => t.total_subs_end));
  const trendCart         = JSON.stringify(trend.map(t => t.cart_notifs));
  const trendCampaign     = JSON.stringify(trend.map(t => t.campaign_notifs));
  const trendEngagement   = JSON.stringify(trend.map(t => t.engagement_notifs));
  const trendReengagement = JSON.stringify(trend.map(t => t.reengagement_notifs));
  const trendEnrolment    = JSON.stringify(trend.map(t => t.enrolment_notifs));
  const trendCancel       = JSON.stringify(trend.map(t => t.cancel_notifs));
  const dailyDatesJSON    = JSON.stringify(currAgg.dailyDates);
  const dailyCardsJSON    = JSON.stringify(currAgg.dailyCardsAdded);
  const dailySpentJSON    = JSON.stringify(currAgg.dailySpent);
  const trendPasses       = JSON.stringify(trend.map(t => t.passes_added));
  const trendTotalPasses  = JSON.stringify(trend.map(t => t.total_passes_end));

  const reportDate       = new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
  const reportMonthLabel = monthLabel(reportMonth);
  const country          = (mRows[0] || {})['Country'] || '';
  const countryFlag      = country === 'CA' ? '🇨🇦' : country === 'US' ? '🇺🇸' : country;

  // Campaign effectiveness analysis
  const allCampaigns   = analyzeCampaigns(mRows);
  const monthCampaigns = allCampaigns.filter(c => c.startDate.slice(0, 7) === reportMonth);
  const campaignSectionHtml = buildCampaignHTML(monthCampaigns, reportMonthLabel);

  const campaignChartsData = monthCampaigns.map((c, i) => ({
    id: 'campaignChart-' + i,
    labels: c.chartLabels,
    spend:  c.chartSpend,
    campaignIdx: c.campaignIndices,
  }));
  const campaignChartScript = campaignChartsData.length === 0 ? '' : [
    'const _ccd = ' + JSON.stringify(campaignChartsData) + ';',
    '_ccd.forEach(function(c) {',
    '  var el = document.getElementById(c.id); if (!el) return;',
    '  var ptColors = c.labels.map(function(_,i){ return c.campaignIdx.indexOf(i)!==-1?"#FFB400":"#116DFF"; });',
    '  var ptRadii  = c.labels.map(function(_,i){ return c.campaignIdx.indexOf(i)!==-1?6:4; });',
    '  new Chart(el, { type:"line", data:{ labels:c.labels, datasets:[{',
    '    label:"Daily Spend", data:c.spend, borderColor:"#116DFF",',
    '    backgroundColor:"rgba(17,109,255,0.08)", borderWidth:2,',
    '    pointBackgroundColor:ptColors, pointRadius:ptRadii, fill:true, tension:0.2',
    '  }]}, options:{ responsive:true, maintainAspectRatio:false,',
    '    plugins:{ legend:{display:false}, tooltip:{callbacks:{label:function(ctx){return " $"+ctx.parsed.y.toLocaleString();}}} },',
    '    scales:{ x:{...gridOpts,grid:{display:false}},',
    '      y:{...gridOpts,beginAtZero:true,ticks:{callback:function(v){return "$"+(v>=1000?(v/1000).toFixed(0)+"k":v);}}} }',
    '  }});',
    '});',
  ].join('\n');

  const newSharesThisMonth = prevAgg && prevAgg.total_passes_shared_end > 0
    ? currAgg.total_passes_shared_end - prevAgg.total_passes_shared_end
    : null;

  const passSection2Html = !hasPassData ? '' : `
    <div class="two-col" style="margin-top:16px">
      <div class="chart-card">
        <div class="chart-header">
          <div>
            <div class="chart-title">Cumulative Total Passes</div>
            <div class="chart-subtitle">Trailing 12 months</div>
          </div>
        </div>
        <div class="chart-wrap"><canvas id="totalPassesChart"></canvas></div>
      </div>
      <div class="chart-card">
        <div class="chart-header">
          <div>
            <div class="chart-title">Monthly New Passes Added</div>
            <div class="chart-subtitle">Trailing 12 months</div>
          </div>
        </div>
        <div class="chart-wrap"><canvas id="passesAddedChart"></canvas></div>
        <div class="stat-pills">
          <div class="stat-pill">
            <span>🔗</span>
            <span class="pill-label">Passes Shared</span>
            <span>${Math.round(currAgg.total_passes_shared_end).toLocaleString('en-US')} total</span>
            ${newSharesThisMonth !== null && newSharesThisMonth > 0 ? `<span class="badge badge-up">▲ +${Math.round(newSharesThisMonth).toLocaleString('en-US')} this month</span>` : ''}
          </div>
        </div>
      </div>
    </div>`;

  const passChartInitCode = !hasPassData ? '' : `
const totalPasses = ${trendTotalPasses};
const passesAdded = ${trendPasses};

// Total Passes line
new Chart(document.getElementById('totalPassesChart'), {
  type: 'line',
  data: { labels, datasets: [{ data: totalPasses, borderColor: BLUE, backgroundColor: BLUE15, borderWidth: 2.5, pointRadius: 4, pointHoverRadius: 6, fill: true, tension: 0.35, spanGaps: false }] },
  options: {
    responsive: true, maintainAspectRatio: false,
    interaction: { mode: 'index', intersect: false },
    plugins: { tooltip: { callbacks: { label: ctx => ' ' + ctx.parsed.y.toLocaleString() } } },
    scales: {
      x: { ...gridOpts, grid: { display: false } },
      y: { ...gridOpts, beginAtZero: false, ticks: { callback: v => v >= 1000 ? (v/1000).toFixed(0)+'k' : v } }
    }
  }
});

// Passes Added bar
new Chart(document.getElementById('passesAddedChart'), {
  type: 'bar',
  data: { labels, datasets: [{ data: passesAdded, backgroundColor: BLUE30, borderColor: BLUE, borderWidth: 1.5, borderRadius: 4 }] },
  options: {
    responsive: true, maintainAspectRatio: false,
    interaction: { mode: 'index', intersect: false },
    plugins: { tooltip: { callbacks: { label: ctx => ' ' + ctx.parsed.y.toLocaleString() } } },
    scales: {
      x: { ...gridOpts, grid: { display: false } },
      y: { ...gridOpts, beginAtZero: true, ticks: { callback: v => v >= 1000 ? (v/1000).toFixed(1)+'k' : v } }
    }
  }
});`;

  // ─── HTML Template ──────────────────────────────────────────────────────────
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Bridge Wallet Intelligence Report — ${merchantName} — ${reportMonthLabel}</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700;800&display=swap" rel="stylesheet">
  <script src="https://cdn.jsdelivr.net/npm/chart.js@4.4.4/dist/chart.umd.min.js"></script>
  <style>
    *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
    :root {
      --blue:    #116DFF;
      --dark:    #0D1B3E;
      --bg:      #F4F6FA;
      --white:   #FFFFFF;
      --green:   #00C48C;
      --red:     #FF4757;
      --amber:   #FFB400;
      --text:    #1A1A2E;
      --muted:   #6B7280;
      --border:  #E5E7EB;
      --radius:  12px;
      --shadow:  0 2px 12px rgba(0,0,0,0.06);
    }
    body {
      font-family: 'Inter', sans-serif;
      background: var(--bg);
      color: var(--text);
      font-size: 14px;
      line-height: 1.5;
    }
    .page {
      max-width: 1080px;
      margin: 0 auto;
      padding: 0 24px 48px;
    }

    /* ── Header ── */
    .header {
      background: var(--dark);
      color: white;
      padding: 32px 40px 28px;
      margin: 0 -24px 32px;
    }
    .header-top {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 16px;
    }
    .wordmark {
      font-size: 28px;
      font-weight: 800;
      letter-spacing: -0.5px;
    }
    .wordmark span { color: var(--blue); }
    .report-type {
      font-size: 12px;
      font-weight: 500;
      color: rgba(255,255,255,0.5);
      text-transform: uppercase;
      letter-spacing: 1.5px;
      margin-left: 12px;
    }
    .header-title {
      font-size: 26px;
      font-weight: 700;
      margin-bottom: 6px;
    }
    .header-meta {
      display: flex;
      gap: 12px;
      align-items: center;
    }
    .header-tag {
      background: rgba(255,255,255,0.1);
      border-radius: 20px;
      padding: 3px 12px;
      font-size: 12px;
      font-weight: 500;
      color: rgba(255,255,255,0.8);
    }
    .header-period {
      font-size: 14px;
      color: rgba(255,255,255,0.6);
    }

    /* ── Section ── */
    .section {
      margin-bottom: 32px;
    }
    .section-title {
      font-size: 12px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 1.5px;
      color: var(--muted);
      margin-bottom: 16px;
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .section-title::after {
      content: '';
      flex: 1;
      height: 1px;
      background: var(--border);
    }

    /* ── KPI Grid ── */
    .kpi-grid {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 16px;
    }
    .kpi-card {
      background: var(--white);
      border-radius: var(--radius);
      box-shadow: var(--shadow);
      padding: 20px 22px;
      position: relative;
      overflow: hidden;
    }
    .kpi-card::before {
      content: '';
      position: absolute;
      top: 0; left: 0; right: 0;
      height: 3px;
      background: var(--blue);
      border-radius: var(--radius) var(--radius) 0 0;
    }
    .kpi-icon { font-size: 20px; margin-bottom: 8px; }
    .kpi-label {
      font-size: 11px;
      font-weight: 600;
      color: var(--muted);
      text-transform: uppercase;
      letter-spacing: 0.8px;
      margin-bottom: 6px;
    }
    .kpi-value {
      font-size: 28px;
      font-weight: 800;
      color: var(--dark);
      line-height: 1.1;
      margin-bottom: 8px;
    }
    .kpi-mom {
      font-size: 12px;
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .mom-label { color: var(--muted); }

    /* ── Badges ── */
    .badge {
      display: inline-flex;
      align-items: center;
      padding: 2px 8px;
      border-radius: 20px;
      font-size: 11px;
      font-weight: 700;
    }
    .badge-up   { background: #E6FAF4; color: var(--green); }
    .badge-down { background: #FFF0F2; color: var(--red);   }
    .neutral    { background: #F3F4F6; color: var(--muted); }

    /* ── Chart cards ── */
    .chart-card {
      background: var(--white);
      border-radius: var(--radius);
      box-shadow: var(--shadow);
      padding: 24px;
    }
    .chart-header {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      margin-bottom: 16px;
    }
    .chart-title {
      font-size: 14px;
      font-weight: 700;
      color: var(--dark);
    }
    .chart-subtitle {
      font-size: 12px;
      color: var(--muted);
      margin-top: 2px;
    }
    .chart-note {
      font-size: 11px;
      color: var(--muted);
      margin-top: 10px;
      font-style: italic;
    }
    .chart-wrap {
      position: relative;
      height: 220px;
    }
    .two-col {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 16px;
    }

    /* ── Stat pills ── */
    .stat-pills {
      display: flex;
      gap: 10px;
      flex-wrap: wrap;
      margin-top: 14px;
    }
    .stat-pill {
      background: var(--bg);
      border-radius: 20px;
      padding: 6px 14px;
      font-size: 12px;
      font-weight: 600;
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .pill-label { color: var(--muted); font-weight: 400; }

    /* ── Callout stats ── */
    .callout-row {
      display: flex;
      gap: 16px;
      margin-top: 14px;
    }
    .callout-box {
      flex: 1;
      background: var(--bg);
      border-radius: var(--radius);
      padding: 16px 18px;
    }
    .callout-label {
      font-size: 11px;
      font-weight: 600;
      color: var(--muted);
      text-transform: uppercase;
      letter-spacing: 0.8px;
      margin-bottom: 4px;
    }
    .callout-value {
      font-size: 22px;
      font-weight: 800;
      color: var(--dark);
      margin-bottom: 4px;
    }
    .callout-mom { font-size: 12px; display: flex; align-items: center; gap: 6px; }

    /* ── Funnel ── */
    .funnel-wrap {
      display: flex;
      flex-direction: column;
      gap: 0;
      align-items: center;
      padding: 8px 0;
    }
    .funnel-step {
      width: 100%;
      max-width: 600px;
    }
    .funnel-bar {
      background: var(--blue);
      border-radius: 6px;
      padding: 14px 20px;
      color: white;
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-weight: 600;
    }
    .funnel-bar.step2 { opacity: 0.75; max-width: 520px; margin: 0 auto; }
    .funnel-bar.step3 { opacity: 0.55; max-width: 440px; margin: 0 auto; }
    .funnel-conv {
      text-align: center;
      font-size: 12px;
      color: var(--muted);
      padding: 4px 0;
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
    }
    .funnel-arrow { color: var(--muted); font-size: 14px; }
    .funnel-pct   { font-weight: 700; color: var(--blue); font-size: 13px; }

    /* ── Opportunities ── */
    .opp-list {
      list-style: none;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .opp-list li {
      background: var(--white);
      border-radius: var(--radius);
      box-shadow: var(--shadow);
      padding: 14px 16px 14px 48px;
      position: relative;
      font-size: 13px;
      line-height: 1.6;
      border-left: 3px solid var(--blue);
    }
    .opp-list li::before {
      content: '→';
      position: absolute;
      left: 16px;
      top: 14px;
      color: var(--blue);
      font-weight: 700;
      font-size: 16px;
    }

    /* ── Campaign Performance ── */
    .campaign-section {
      margin-top: 16px;
    }
    .campaign-heading {
      font-size: 13px;
      font-weight: 700;
      color: var(--dark);
      margin-bottom: 10px;
    }
    .campaign-cards {
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    .campaign-card {
      background: var(--bg);
      border-radius: var(--radius);
      padding: 16px 18px;
      border-left: 3px solid var(--amber);
    }
    .campaign-card-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 6px;
    }
    .campaign-date {
      font-size: 14px;
      font-weight: 700;
      color: var(--dark);
    }
    .campaign-notif-counts {
      font-size: 12px;
      color: var(--muted);
      margin-bottom: 10px;
    }
    .lift-badge {
      font-size: 12px;
      font-weight: 700;
      padding: 3px 10px;
      border-radius: 20px;
    }
    .lift-up   { background: #E6FAF4; color: var(--green); }
    .lift-down { background: #FFF0F2; color: var(--red);   }
    .campaign-footnote {
      font-size: 11px;
      color: var(--muted);
      font-style: italic;
    }
    .no-campaign-note {
      font-size: 12px;
      color: var(--muted);
      font-style: italic;
      padding: 10px 0 4px;
    }

    /* ── Context note ── */
    .context-note {
      background: #EFF6FF;
      border-left: 3px solid var(--blue);
      border-radius: 0 8px 8px 0;
      padding: 10px 14px;
      font-size: 12px;
      color: #1e40af;
      margin-top: 10px;
      line-height: 1.5;
    }

    /* ── Footer ── */
    .footer {
      margin-top: 40px;
      border-top: 1px solid var(--border);
      padding-top: 20px;
      display: flex;
      align-items: center;
      justify-content: space-between;
    }
    .footer-brand {
      font-weight: 700;
      color: var(--blue);
      font-size: 14px;
    }
    .footer-meta { font-size: 12px; color: var(--muted); }
    .footer-bar {
      height: 4px;
      background: linear-gradient(90deg, var(--blue), #5B9BFF);
      border-radius: 2px;
      margin-bottom: 20px;
    }

    /* ── Print ── */
    @media print {
      body { background: white; }
      .header { margin: 0 0 24px; }
      .page { padding: 0 0 32px; }
      .section { page-break-inside: avoid; }
      .chart-card { box-shadow: none; border: 1px solid var(--border); }
      .kpi-card   { box-shadow: none; border: 1px solid var(--border); }
    }
  </style>
</head>
<body>
<div class="header">
  <div class="page">
    <div class="header-top">
      <div style="display:flex;align-items:baseline;gap:10px">
        <div class="wordmark"><span>bridge</span></div>
        <span class="report-type">Wallet Intelligence Report</span>
      </div>
      <div class="header-tag">${reportDate}</div>
    </div>
    <div class="header-title">${merchantName}</div>
    <div class="header-meta">
      <span class="header-tag">${reportMonthLabel}</span>
      ${countryFlag ? `<span class="header-tag">${countryFlag} ${country}</span>` : ''}
      <span class="header-period">Month-over-month comparison vs ${monthLabel(priorMonthKey)}</span>
    </div>
  </div>
</div>

<div class="page">

  <!-- ── Section 1: KPI Cards ── -->
  <div class="section">
    <div class="section-title">Key Performance Indicators</div>
    <div class="kpi-grid">
      ${kpiCard('New Cards Added', 'cards_added', '💳')}
      ${kpiCard('Total Wallet Cards', 'total_cards', '📊')}
      ${kpiCard('Amount Loaded', 'total_loaded', '💰')}
      ${kpiCard('Total Spend', 'total_spent', '🛍️')}
      ${kpiCard('Notifications Sent', 'notifications_sent', '🔔')}
      ${kpiCard('Notification Subscribers', 'total_subs', '👥')}
    </div>
    ${passKpiHtml}
  </div>

  <!-- ── Section 2: Pass Growth ── -->
  <div class="section">
    <div class="section-title">Pass Growth</div>
    <div class="two-col">
      <div class="chart-card">
        <div class="chart-header">
          <div>
            <div class="chart-title">Cumulative Total Cards</div>
            <div class="chart-subtitle">Trailing 12 months</div>
          </div>
        </div>
        <div class="chart-wrap"><canvas id="totalCardsChart"></canvas></div>
        <div class="chart-note">* Total Cards column available from August 2025 onward; earlier months reconstructed from cumulative Cards Added</div>
      </div>
      <div class="chart-card">
        <div class="chart-header">
          <div>
            <div class="chart-title">Monthly New Cards Added</div>
            <div class="chart-subtitle">Trailing 12 months</div>
          </div>
        </div>
        <div class="chart-wrap"><canvas id="cardsAddedChart"></canvas></div>
        <div class="stat-pills">
          <div class="stat-pill">
            <span>🍎</span>
            <span>iOS</span>
            <span>${iosPct}%</span>
          </div>
          <div class="stat-pill">
            <span>🤖</span>
            <span>Android</span>
            <span>${andPct}%</span>
          </div>
          <div class="stat-pill">
            <span>📅</span>
            <span class="pill-label">Weekend avg</span>
            <span>${currAgg.weekendAvg.toFixed(1)}/day</span>
          </div>
          <div class="stat-pill">
            <span>📅</span>
            <span class="pill-label">Weekday avg</span>
            <span>${currAgg.weekdayAvg.toFixed(1)}/day</span>
          </div>
        </div>
      </div>
    </div>
    ${passSection2Html}
  </div>

  <!-- ── Section 3: Balance & Spend ── -->
  <div class="section">
    <div class="section-title">Balance &amp; Spend</div>
    <div class="chart-card">
      <div class="chart-header">
        <div>
          <div class="chart-title">Monthly Loaded vs Spend</div>
          <div class="chart-subtitle">Trailing 12 months</div>
        </div>
      </div>
      <div class="chart-wrap"><canvas id="loadedSpentChart"></canvas></div>
      <div class="callout-row">
        <div class="callout-box">
          <div class="callout-label">Outstanding Balance (Float)</div>
          <div class="callout-value">$${Math.round(currAgg.outstanding_balance).toLocaleString('en-US')}</div>
          <div class="callout-mom">${obDelta.html} <span class="mom-label">vs ${monthLabel(priorMonthKey)}</span></div>
        </div>
        <div class="callout-box">
          <div class="callout-label">Balance Utilization Rate</div>
          <div class="callout-value" style="color:${utilColor}">${(currAgg.balance_utilization * 100).toFixed(1)}%</div>
          <div class="callout-mom">${utilDeltaHtml.html} <span class="mom-label">vs ${monthLabel(priorMonthKey)}</span></div>
        </div>
        <div class="callout-box">
          <div class="callout-label">Inactive Card Holders</div>
          <div class="callout-value">${Math.round(currAgg.inactive_cards).toLocaleString('en-US')}</div>
          <div class="callout-mom">${inactiveDelta.html} <span class="mom-label">cards with $0 balance</span></div>
        </div>
      </div>
      <div class="context-note">Balance utilization = Total Spend ÷ Amount Loaded. Green ≥ 40% · Amber 20–40% · Red &lt; 20%</div>
    </div>
  </div>

  <!-- ── Section 4: Notifications & Subscribers ── -->
  <div class="section">
    <div class="section-title">Notifications &amp; Subscribers</div>
    <div class="two-col">
      <div class="chart-card">
        <div class="chart-header">
          <div>
            <div class="chart-title">Cumulative Subscribers</div>
            <div class="chart-subtitle">Trailing 12 months</div>
          </div>
          <div style="text-align:right">
            <div style="font-size:12px;color:var(--muted)">New this month</div>
            <div style="font-size:18px;font-weight:800;color:var(--dark)">${Math.round(currAgg.new_subscribers).toLocaleString('en-US')}</div>
            <div>${newSubsDelta.html}</div>
          </div>
        </div>
        <div class="chart-wrap"><canvas id="subsChart"></canvas></div>
      </div>
      <div class="chart-card">
        <div class="chart-header">
          <div>
            <div class="chart-title">Notifications Sent</div>
            <div class="chart-subtitle">Trailing 12 months</div>
          </div>
        </div>
        <div class="chart-wrap"><canvas id="notifsChart"></canvas></div>
      </div>
    </div>
    ${campaignSectionHtml}
  </div>

  <!-- ── Section 5: Engagement Funnel ── -->
  <div class="section">
    <div class="section-title">Gift Card Registration Funnel</div>
    <div class="chart-card">
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:24px;align-items:center">
        <div class="funnel-wrap">
          <div class="funnel-step">
            <div class="funnel-bar step1">
              <span>Enter Register Flow</span>
              <span>${Math.round(currAgg.register_flow).toLocaleString('en-US')}</span>
            </div>
          </div>
          <div class="funnel-conv">
            <span class="funnel-arrow">↓</span>
            <span class="funnel-pct">${reqRate.toFixed(1)}%</span>
            <span>requested a gift card</span>
          </div>
          <div class="funnel-step">
            <div class="funnel-bar step2">
              <span>Gift Card Requested</span>
              <span>${Math.round(currAgg.gift_requested).toLocaleString('en-US')}</span>
            </div>
          </div>
          <div class="funnel-conv">
            <span class="funnel-arrow">↓</span>
            <span class="funnel-pct">${convRate.toFixed(1)}%</span>
            <span>added to wallet ${convDelta.html}</span>
          </div>
          <div class="funnel-step">
            <div class="funnel-bar step3">
              <span>Gift Card Added</span>
              <span>${Math.round(currAgg.gift_added).toLocaleString('en-US')}</span>
            </div>
          </div>
        </div>
        <div>
          <div class="callout-box" style="margin-bottom:12px">
            <div class="callout-label">Overall Conversion</div>
            <div class="callout-value" style="color:var(--blue)">${convRate.toFixed(1)}%</div>
            <div style="font-size:12px;color:var(--muted)">Gift cards added ÷ requested</div>
          </div>
          ${prevConvRate !== null ? `
          <div class="callout-box">
            <div class="callout-label">Prior Month Conversion</div>
            <div class="callout-value">${prevConvRate.toFixed(1)}%</div>
            <div style="font-size:12px;color:var(--muted)">${monthLabel(priorMonthKey)}</div>
          </div>` : ''}
        </div>
      </div>
    </div>
  </div>

  <!-- ── Section 6: Opportunities ── -->
  <div class="section">
    <div class="section-title">Opportunities &amp; Insights</div>
    <ul class="opp-list">
      ${opps.join('\n      ')}
    </ul>
  </div>

  <!-- ── Footer ── -->
  <div class="footer-bar"></div>
  <div class="footer">
    <div class="footer-brand">bridge</div>
    <div class="footer-meta">bridgecard.app · Report generated ${reportDate}</div>
  </div>

</div><!-- /page -->

<script>
// ── Chart defaults ──────────────────────────────────────────────────────────
Chart.defaults.font.family = "'Inter', sans-serif";
Chart.defaults.font.size   = 11;
Chart.defaults.color       = '#6B7280';
Chart.defaults.plugins.legend.display = false;

const BLUE   = '#116DFF';
const GREEN  = '#00C48C';
const RED    = '#FF4757';
const AMBER  = '#FFB400';
const BLUE15 = 'rgba(17,109,255,0.15)';
const BLUE30 = 'rgba(17,109,255,0.30)';

const labels           = ${trendLabels};
const cardsAdded       = ${trendCardsAdded};
const totalCards       = ${trendTotalCards};
const loaded           = ${trendLoaded};
const spent            = ${trendSpent};
const notifs           = ${trendNotifs};
const subs             = ${trendSubs};
const cartNotifs       = ${trendCart};
const campaignNotifs   = ${trendCampaign};
const engagementNotifs = ${trendEngagement};
const reengagementNotifs = ${trendReengagement};
const enrolmentNotifs  = ${trendEnrolment};
const cancelNotifs     = ${trendCancel};
const dailyDates       = ${dailyDatesJSON};
const dailyCards       = ${dailyCardsJSON};
const dailySpent       = ${dailySpentJSON};

const gridOpts = {
  grid: { color: 'rgba(0,0,0,0.05)', drawBorder: false },
  ticks: { maxTicksLimit: 6 }
};

// Total Cards line
new Chart(document.getElementById('totalCardsChart'), {
  type: 'line',
  data: {
    labels,
    datasets: [{
      data: totalCards,
      borderColor: BLUE,
      backgroundColor: BLUE15,
      borderWidth: 2.5,
      pointRadius: 4,
      pointHoverRadius: 6,
      fill: true,
      tension: 0.35,
    }]
  },
  options: {
    responsive: true, maintainAspectRatio: false,
    interaction: { mode: 'index', intersect: false },
    plugins: { tooltip: { callbacks: { label: ctx => ' ' + ctx.parsed.y.toLocaleString() } } },
    scales: {
      x: { ...gridOpts, grid: { display: false } },
      y: { ...gridOpts, beginAtZero: false, ticks: { callback: v => v >= 1000 ? (v/1000).toFixed(0)+'k' : v } }
    }
  }
});

// Cards Added bar
new Chart(document.getElementById('cardsAddedChart'), {
  type: 'bar',
  data: {
    labels,
    datasets: [{
      data: cardsAdded,
      backgroundColor: BLUE30,
      borderColor: BLUE,
      borderWidth: 1.5,
      borderRadius: 4,
    }]
  },
  options: {
    responsive: true, maintainAspectRatio: false,
    interaction: { mode: 'index', intersect: false },
    plugins: { tooltip: { callbacks: { label: ctx => ' ' + ctx.parsed.y.toLocaleString() } } },
    scales: {
      x: { ...gridOpts, grid: { display: false } },
      y: { ...gridOpts, beginAtZero: true, ticks: { callback: v => v >= 1000 ? (v/1000).toFixed(1)+'k' : v } }
    }
  }
});

// Loaded vs Spent grouped bar
new Chart(document.getElementById('loadedSpentChart'), {
  type: 'bar',
  data: {
    labels,
    datasets: [
      {
        label: 'Amount Loaded',
        data: loaded,
        backgroundColor: 'rgba(17,109,255,0.25)',
        borderColor: BLUE,
        borderWidth: 1.5,
        borderRadius: 4,
      },
      {
        label: 'Total Spent',
        data: spent,
        backgroundColor: 'rgba(0,196,140,0.3)',
        borderColor: GREEN,
        borderWidth: 1.5,
        borderRadius: 4,
      }
    ]
  },
  options: {
    responsive: true, maintainAspectRatio: false,
    interaction: { mode: 'index', intersect: false },
    plugins: {
      legend: {
        display: true,
        position: 'top',
        labels: { boxWidth: 12, font: { size: 11 } }
      },
      tooltip: { callbacks: { label: ctx => ' $' + ctx.parsed.y.toLocaleString() } }
    },
    scales: {
      x: { ...gridOpts, grid: { display: false } },
      y: { ...gridOpts, beginAtZero: true, ticks: { callback: v => '$' + (v >= 1000 ? (v/1000).toFixed(0)+'k' : v) } }
    }
  }
});

// Subscribers line
new Chart(document.getElementById('subsChart'), {
  type: 'line',
  data: {
    labels,
    datasets: [{
      data: subs,
      borderColor: GREEN,
      backgroundColor: 'rgba(0,196,140,0.12)',
      borderWidth: 2.5,
      pointRadius: 4,
      fill: true,
      tension: 0.35,
    }]
  },
  options: {
    responsive: true, maintainAspectRatio: false,
    interaction: { mode: 'index', intersect: false },
    plugins: { tooltip: { callbacks: { label: ctx => ' ' + ctx.parsed.y.toLocaleString() } } },
    scales: {
      x: { ...gridOpts, grid: { display: false } },
      y: { ...gridOpts, beginAtZero: false, ticks: { callback: v => v >= 1000 ? (v/1000).toFixed(1)+'k' : v } }
    }
  }
});

// Notifications stacked bar — 6 type breakdown
(function() {
  const palette = [
    { label: 'Cart (Transactional)', data: cartNotifs,         backgroundColor: 'rgba(17,109,255,0.55)',  borderColor: '#116DFF' },
    { label: 'Campaign',             data: campaignNotifs,     backgroundColor: '#FFB400',                borderColor: '#FFB400' },
    { label: 'Engagement',           data: engagementNotifs,   backgroundColor: '#00C48C',                borderColor: '#00C48C' },
    { label: 'Re-engagement',        data: reengagementNotifs, backgroundColor: '#8B5CF6',                borderColor: '#8B5CF6' },
    { label: 'Enrolment',            data: enrolmentNotifs,    backgroundColor: '#06B6D4',                borderColor: '#06B6D4' },
    { label: 'Cancel',               data: cancelNotifs,       backgroundColor: 'rgba(255,71,87,0.6)',    borderColor: '#FF4757' },
  ];
  const datasets = palette
    .filter(ds => ds.data.some(v => v > 0))
    .map(ds => ({ ...ds, borderWidth: 1 }));
  new Chart(document.getElementById('notifsChart'), {
    type: 'bar',
    data: { labels, datasets },
    options: {
      responsive: true, maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { display: true, position: 'top', labels: { boxWidth: 12, font: { size: 11 } } },
        tooltip: { callbacks: { label: ctx => \` \${ctx.dataset.label}: \${ctx.parsed.y.toLocaleString()}\` } }
      },
      scales: {
        x: { ...gridOpts, grid: { display: false }, stacked: true },
        y: { ...gridOpts, beginAtZero: true, stacked: true }
      }
    }
  });
})();
${campaignChartScript}
${passChartInitCode}
</script>
</body>
</html>`;

  // ─── Write output ────────────────────────────────────────────────────────────
  const slug = merchantName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const outFile = `report-${reportMonth}-${slug}.html`;
  const outPath = path.join(path.dirname(inputFile), outFile);
  fs.writeFileSync(outPath, html, 'utf8');
  console.log(`  ✓ Written: ${outPath}`);
}
