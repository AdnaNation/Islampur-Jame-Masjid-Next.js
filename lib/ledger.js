import { getCollections } from "@/lib/mongodb";
import { parseMonthRange } from "@/lib/monthRange";

function formatLedgerDate(value) {
  if (!value) return "";
  if (typeof value === "string") {
    const datePart = value.split(",")[0].trim();
    const match = datePart.match(/^(\\d{1,2})\\/(\\d{1,2})\\/(\\d{4})$/);
    if (match) {
      const [, month, day, year] = match;
      return `${day.padStart(2, "0")}.${month.padStart(2, "0")}.${year.slice(-2)}`;
    }
  }
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Dhaka", day: "2-digit", month: "2-digit", year: "2-digit",
  }).formatToParts(date);
  const part = (type) => parts.find((item) => item.type === type)?.value || "";
  return `${part("day")}.${part("month")}.${part("year")}`;
}

const FULL_MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

export async function getLedger({ year, home } = {}) {
  const { userCollection, paymentCollection, advanceUseCollection } =
    await getCollections();
  const currentYear = new Date().getFullYear();
  year = Number(year) || currentYear;

  const users = await userCollection
    .find(home ? { HomeName: home } : {}, {
      projection: {
        Name: 1,
        NameBn: 1,
        Number: 1,
        HomeName: 1,
        Due: 1,
        Advance: 1,
        FeeRate: 1,
        "prevYear.Due": 1,
        "prevYear.FeeRate": 1,
      },
    })
    .toArray();

  const userIds = users.map((u) => String(u._id));
  const payments = await paymentCollection
    .find(
      {
        year,
        reverted: { $ne: true },
        userId: { $in: userIds },
      },
      { projection: { userId: 1, fee: 1, type: 1, monthName: 1, time: 1 } },
    )
    .toArray();

  const rows = new Map();
  for (const u of users) {
    const snapshot =
      year === currentYear ? u : year === currentYear - 1 ? u.prevYear : null;
    rows.set(String(u._id), {
      home: u.HomeName || "-",
      name: u.NameBn || u.Name || "-",
      mobile: u.Number || "",
      previousDue: year === currentYear ? Number(u.prevYear?.Due) || 0 : 0,
      dueRepaid: 0,
      rate: Number(snapshot?.FeeRate) || 0,
      months: Array(12).fill(0),
      monthDates: Array.from({ length: 12 }, () => []),
      tarabi: 0,
      tarabiDates: [],
      dueDates: [],
      remainingDue: year === currentYear ? Number(u.Due) || 0 : 0,
      advancePaid: 0,
      advanceDates: [],
      advanceUsed: 0,
      advanceBalance: year === currentYear ? Math.max(0, Number(u.Advance) || 0) : 0,
    });
  }

  for (const p of payments) {
    const row = rows.get(String(p.userId));
    if (!row) continue;
    const amount = Math.round(Number(p.fee) || 0);
    const paymentDate = formatLedgerDate(p.time);

    if (p.type === "Monthly") {
      const idx = parseMonthRange(p.monthName).map((m) =>
        FULL_MONTHS.indexOf(m),
      );
      if (idx.length === 0) continue;

      const base = Math.floor(amount / idx.length);
      const extra = amount - base * idx.length;
      idx.forEach((monthIndex, n) => {
        row.months[monthIndex] += base + (n < extra ? 1 : 0);
        if (paymentDate) row.monthDates[monthIndex].push(paymentDate);
      });
    } else if (p.type === "Tarabi") {
      row.tarabi += amount;
      if (paymentDate) row.tarabiDates.push(paymentDate);
    } else if (p.type === "Due") {
      row.dueRepaid += amount;
      if (paymentDate) row.dueDates.push(paymentDate);
    } else if (p.type === "Advance") {
      row.advancePaid += amount;
      if (paymentDate) row.advanceDates.push(paymentDate);
    }
  }

  // Include fees and dues settled from advances, and expose the amount used
  // separately from cash advance deposits so the ledger never counts them twice.
  const advanceUses = await advanceUseCollection
    .find(
      { year, userId: { $in: userIds } },
      {
        projection: {
          userId: 1,
          months: 1,
          monthsUsed: 1,
          dueUsed: 1,
          tarabiUsed: 1,
          at: 1,
        },
      },
    )
    .toArray();

  for (const advance of advanceUses) {
    const row = rows.get(String(advance.userId));
    if (!row) continue;
    const useDate = formatLedgerDate(advance.at);
    const indexes = (advance.months || [])
      .map((month) => FULL_MONTHS.indexOf(month))
      .filter((index) => index >= 0);
    if (indexes.length) {
      const total = Math.round(Number(advance.monthsUsed) || 0);
      const base = Math.floor(total / indexes.length);
      const extra = total - base * indexes.length;
      indexes.forEach((monthIndex, index) => {
        row.months[monthIndex] += base + (index < extra ? 1 : 0);
        if (useDate) row.monthDates[monthIndex].push(useDate);
      });
    }
    const dueUsed = Math.round(Number(advance.dueUsed) || 0);
    const monthsUsed = Math.round(Number(advance.monthsUsed) || 0);
    const tarabiUsed = Math.round(Number(advance.tarabiUsed) || 0);
    row.dueRepaid += dueUsed;
    row.tarabi += tarabiUsed;
    if (useDate && dueUsed > 0) row.dueDates.push(useDate);
    if (useDate && tarabiUsed > 0) row.tarabiDates.push(useDate);
    row.advanceUsed += dueUsed + monthsUsed + tarabiUsed;
  }

  const byHome = new Map();
  for (const row of rows.values()) {
    if (!byHome.has(row.home)) byHome.set(row.home, []);
    byHome.get(row.home).push(row);
  }

  return [...byHome.entries()]
    .sort(([a], [b]) => a.localeCompare(b, "bn"))
    .map(([homeName, members]) => ({ home: homeName, members }));
}
