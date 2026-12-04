import { NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import clientPromise from "@/lib/mongodb";
import { getCollections } from "@/lib/mongodb";
import { createPaySlip } from "@/lib/paySlip";
import { actionTime } from "@/lib/idempotency";
import { safeSms } from "@/lib/notify";
import { requireAdmin } from "@/lib/auth";
import { dhakaYear } from "@/lib/rent";
import { bad, isId, money, str, MONTHS } from "@/lib/validate";

export const runtime = "nodejs";
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

export async function POST(request) {
  const denied = await requireAdmin(request);
  if (denied) return denied;
  const body = await request.json().catch(() => null);
  if (!isId(body?.shopId)) return bad("দোকানদারের তথ্য সঠিক নয়");
  const amount = money(body?.amount);
  if (!amount) return bad("অগ্রিমের টাকার পরিমাণ দিন");

  const { shopKeeperCollection, rentPaymentCollection } = await getCollections();
  const shop = await shopKeeperCollection.findOne({ _id: new ObjectId(body.shopId) });
  if (!shop) return bad("দোকানদার পাওয়া যায়নি", 404);
  const oldAdvance = r2(Math.max(0, Number(shop.Advance) || 0));
  const paymentId = new ObjectId();
  const lot = { paymentId: paymentId.toString(), amount, remaining: amount, receivedAt: actionTime(request) };
  const filter = { _id: shop._id, Advance: shop.Advance ?? { $exists: false } };
  const updated = await shopKeeperCollection.updateOne(filter, {
    $set: { Advance: r2(oldAdvance + amount), AdvanceLots: [...(shop.AdvanceLots || []), lot] },
  });
  if (!updated.modifiedCount) return bad("দোকানদারের তথ্য পরিবর্তিত হয়েছে, আবার চেষ্টা করুন", 409);

  const when = actionTime(request);
  await rentPaymentCollection.insertOne({
    _id: paymentId, shopId: body.shopId, name: shop.NameBn || shop.Name || "",
    createdAt: when, year: dhakaYear(when), type: "Advance", fee: amount, remaining: amount,
  });
  const slipId = await createPaySlip({
    userId: body.shopId, name: shop.NameBn || shop.Name || "", home: "দোকান",
    items: [{ type: "RentAdvance", amount, paymentId }], method: "cash",
  });
  await safeSms(str(shop.Number, 20),
    `আপনার দোকান ভাড়ার অগ্রিম ৳${amount} গ্রহণ করা হয়েছে। বর্তমান অগ্রিম ব্যালেন্স ৳${r2(oldAdvance + amount)}। -ইসলামপুর জামে মসজিদ${slipId ? `\nislampurjamemasjid.org/pay-slip/${slipId}` : ""}`);
  return NextResponse.json({ success: true, added: amount, advanceBalance: r2(oldAdvance + amount), slipId });
}

export async function PATCH(request) {
  const denied = await requireAdmin(request);
  if (denied) return denied;
  const body = await request.json().catch(() => null);
  const { shopId, month } = body || {};
  const amount = money(body?.amount);
  if (!isId(shopId) || !MONTHS.includes(month) || !amount) return bad("মাস ও অগ্রিম সমন্বয়ের পরিমাণ সঠিক নয়");

  const { shopKeeperCollection, rentPaymentCollection } = await getCollections();
  const client = await clientPromise;
  const session = client.startSession();
  let response;
  try {
    await session.withTransaction(async () => {
      const shop = await shopKeeperCollection.findOne({ _id: new ObjectId(shopId) }, { session });
      if (!shop) { const e = new Error("দোকানদার পাওয়া যায়নি"); e.status = 404; throw e; }
      const balance = r2(Math.max(0, Number(shop.Advance) || 0));
      if (amount > balance + 0.009) { const e = new Error("সমন্বয়ের পরিমাণ অগ্রিম ব্যালেন্সের চেয়ে বেশি"); e.status = 400; throw e; }
      const payMonths = (shop.PayMonths || []).map((m) => ({ ...m }));
      const target = payMonths.find((m) => m.monthName === month);
      const rate = r2(Math.max(0, Number(shop.Rent) || 0));
      if (!target || !rate || target.status === "paid") { const e = new Error("এই মাসে অগ্রিম সমন্বয় করা যাবে না"); e.status = 400; throw e; }
      const alreadyPaid = r2(Math.max(0, Number(target.paidAmount) || 0));
      const outstanding = r2(Math.max(0, rate - alreadyPaid));
      if (amount > outstanding + 0.009) { const e = new Error("মাসের বকেয়ার চেয়ে বেশি সমন্বয় করা যাবে না"); e.status = 400; throw e; }
      target.paidAmount = r2(alreadyPaid + amount);
      target.status = target.paidAmount >= rate - 0.009 ? "paid" : "partial";

      let lots = Array.isArray(shop.AdvanceLots) ? shop.AdvanceLots.map((l) => ({ ...l })) : [];
      const tracked = r2(lots.reduce((sum, l) => sum + Math.max(0, Number(l.remaining) || 0), 0));
      if (tracked < balance) {
        const legacy = r2(balance - tracked);
        lots.unshift({ paymentId: null, amount: legacy, remaining: legacy, legacy: true });
      }
      let leftToUse = amount;
      const nextLots = [], lotUses = [];
      for (const lot of lots) {
        const available = r2(Math.max(0, Number(lot.remaining) || 0));
        const used = r2(Math.min(available, leftToUse));
        const remaining = r2(available - used);
        leftToUse = r2(leftToUse - used);
        if (used > 0) lotUses.push({ paymentId: lot.paymentId || null, amount: used });
        if (remaining > 0) nextLots.push({ ...lot, remaining });
      }
      if (leftToUse > 0.009) throw new Error("অগ্রিমের হিসাব মেলেনি");
      const upd = await shopKeeperCollection.updateOne(
        { _id: shop._id, Advance: shop.Advance ?? { $exists: false } },
        { $set: { Advance: r2(balance - amount), AdvanceLots: nextLots, PayMonths: payMonths } },
        { session },
      );
      if (!upd.modifiedCount) throw new Error("দোকানদারের তথ্য পরিবর্তিত হয়েছে, আবার চেষ্টা করুন");
      const now = actionTime(request);
      const paymentId = new ObjectId();
      await rentPaymentCollection.insertOne({
        _id: paymentId, shopId, name: shop.NameBn || shop.Name || "", createdAt: now,
        year: dhakaYear(now), type: "AdvanceUse", fee: amount, months: [month], monthName: month,
        lotUses, advanceLeft: r2(balance - amount),
      }, { session });
      response = { success: true, used: amount, advanceBalance: r2(balance - amount), month };
    });
  } catch (error) {
    return NextResponse.json({ error: error.message || "অগ্রিম সমন্বয় করা যায়নি" }, { status: error.status || 500 });
  } finally {
    await session.endSession();
  }
  return NextResponse.json(response);
}
