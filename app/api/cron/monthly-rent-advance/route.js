import { NextResponse } from "next/server";
import clientPromise from "@/lib/mongodb";
import { getCollections } from "@/lib/mongodb";
import { safeSms } from "@/lib/notify";
import { dhakaYear } from "@/lib/rent";
import { str } from "@/lib/validate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

function dhakaParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Dhaka", year: "numeric", month: "numeric", day: "numeric" }).formatToParts(date);
  return Object.fromEntries(parts.map(({ type, value }) => [type, Number(value)]));
}

async function run(request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return NextResponse.json({ error: "CRON_SECRET is not configured" }, { status: 503 });
  if (request.headers.get("authorization") !== `Bearer ${secret}`) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { year, month } = dhakaParts();
  const monthName = MONTHS[month - 1];
  const { shopKeeperCollection, rentPaymentCollection, advanceUseCollection, lastClosingCollection } = await getCollections();
  const yearState = await lastClosingCollection.findOne({}, { projection: { lastSendingYear: 1, _id: 0 } });
  if (Number(yearState?.lastSendingYear) !== year - 1) return NextResponse.json({ success: true, skipped: true, reason: "Current year has not been opened", year, month: monthName });

  const shops = await shopKeeperCollection.find({ Advance: { $gt: 0 } }, { projection: { _id: 1 } }).toArray();
  const client = await clientPromise;
  let processed = 0, skipped = 0, failed = 0;

  for (const item of shops) {
    const session = client.startSession();
    try {
      await session.withTransaction(async () => {
        const useId = `rent-monthly:${year}:${month}:${String(item._id)}`;
        if (await advanceUseCollection.findOne({ _id: useId }, { session })) { skipped++; return; }
        const shop = await shopKeeperCollection.findOne({ _id: item._id }, { session });
        if (!shop) { skipped++; return; }
        const balance = r2(Math.max(0, Number(shop.Advance) || 0));
        const rate = r2(Math.max(0, Number(shop.Rent) || 0));
        const payMonths = (shop.PayMonths || []).map((m) => ({ ...m }));
        const target = payMonths.find((m) => m.monthName === monthName);
        if (!target || target.status === "paid" || !rate || balance <= 0) { skipped++; return; }
        const alreadyPaid = r2(Math.max(0, Number(target.paidAmount) || 0));
        const outstanding = r2(Math.max(0, rate - alreadyPaid));
        const used = r2(Math.min(balance, outstanding));
        if (used <= 0) { skipped++; return; }

        let lots = Array.isArray(shop.AdvanceLots) ? shop.AdvanceLots.map((l) => ({ ...l })) : [];
        const tracked = r2(lots.reduce((sum, l) => sum + Math.max(0, Number(l.remaining) || 0), 0));
        if (tracked < balance) {
          const legacy = r2(balance - tracked);
          lots.unshift({ paymentId: null, amount: legacy, remaining: legacy, legacy: true });
        }
        let toUse = used;
        const nextLots = [], lotUses = [];
        for (const lot of lots) {
          const available = r2(Math.max(0, Number(lot.remaining) || 0));
          const consumed = r2(Math.min(available, toUse));
          const remaining = r2(available - consumed);
          toUse = r2(toUse - consumed);
          if (consumed > 0) lotUses.push({ paymentId: lot.paymentId || null, amount: consumed });
          if (remaining > 0) nextLots.push({ ...lot, remaining });
        }
        if (toUse > 0.009) throw new Error("Advance lot balance mismatch");

        target.paidAmount = r2(alreadyPaid + used);
        target.status = target.paidAmount >= rate - 0.009 ? "paid" : "partial";
        const updated = await shopKeeperCollection.updateOne(
          { _id: shop._id, Advance: shop.Advance },
          { $set: { Advance: r2(balance - used), AdvanceLots: nextLots, PayMonths: payMonths } },
          { session },
        );
        if (!updated.modifiedCount) throw new Error("Shopkeeper changed during monthly advance allocation");

        const now = new Date();
        const paymentId = new (await import("mongodb")).ObjectId();
        await rentPaymentCollection.insertOne({
          _id: paymentId, shopId: String(shop._id), name: shop.NameBn || shop.Name || "",
          createdAt: now, year, type: "AdvanceUse", fee: used, months: [monthName],
          monthName, source: "monthly-cron", lotUses, advanceLeft: r2(balance - used),
        }, { session });
        await advanceUseCollection.insertOne({
          _id: useId, shopId: String(shop._id), name: shop.NameBn || shop.Name || "",
          year, month: monthName, months: [monthName], monthsUsed: used,
          source: "monthly-rent-advance", advanceLeft: r2(balance - used), lotUses, at: now,
        }, { session });
        processed++;
        await safeSms(str(shop.Number, 20), `আপনার ${monthName} মাসের দোকান ভাড়া বাবদ অগ্রিম থেকে ৳${used} সমন্বয় করা হয়েছে। অবশিষ্ট অগ্রিম ৳${r2(balance - used)}। -ইসলামপুর জামে মসজিদ`).catch(() => {});
      });
    } catch (error) {
      failed++;
      console.error("Monthly shop rent advance failed:", String(item._id), error);
    } finally {
      await session.endSession();
    }
  }

  return NextResponse.json({ success: failed === 0, year, month: monthName, processed, skipped, failed }, { status: failed ? 207 : 200 });
}

export const GET = run;
export const POST = run;
