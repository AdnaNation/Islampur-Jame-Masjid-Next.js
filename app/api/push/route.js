import { NextResponse } from "next/server";
import { getCollections } from "@/lib/mongodb";
import { getSession, requireAdmin } from "@/lib/auth";
import webpush from "web-push";

function configure() {
  const publicKey = process.env.VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  const subject = process.env.VAPID_SUBJECT;
  if (!publicKey || !privateKey || !subject) throw new Error("Web Push VAPID environment variables are not configured");
  webpush.setVapidDetails(subject, publicKey, privateKey);
}

export async function GET(request) {
  const denied = await requireAdmin(request);
  if (denied) return denied;
  const publicKey = process.env.VAPID_PUBLIC_KEY;
  if (!publicKey) return NextResponse.json({ error: "Push notifications are not configured" }, { status: 503 });
  return NextResponse.json({ publicKey });
}

export async function POST(request) {
  const denied = await requireAdmin(request);
  if (denied) return denied;
  try {
    const { subscription } = await request.json();
    if (!subscription?.endpoint || !subscription?.keys?.p256dh || !subscription?.keys?.auth) {
      return NextResponse.json({ error: "Invalid push subscription" }, { status: 400 });
    }
    const session = await getSession(request);
    const { pushSubscriptionCollection } = await getCollections();
    await pushSubscriptionCollection.updateOne(
      { _id: subscription.endpoint },
      { $set: { subscription, adminNumber: session.number, active: true, updatedAt: new Date() } },
      { upsert: true },
    );
    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

export async function DELETE(request) {
  const denied = await requireAdmin(request);
  if (denied) return denied;
  const { endpoint } = await request.json();
  if (!endpoint) return NextResponse.json({ error: "Endpoint required" }, { status: 400 });
  const session = await getSession(request);
  const { pushSubscriptionCollection } = await getCollections();
  await pushSubscriptionCollection.deleteOne({ _id: endpoint, adminNumber: session.number });
  return NextResponse.json({ ok: true });
}

export async function PUT(request) {
  const denied = await requireAdmin(request);
  if (denied) return denied;
  try {
    configure();
    const session = await getSession(request);
    const { pushSubscriptionCollection } = await getCollections();
    const subscriptions = await pushSubscriptionCollection.find({ adminNumber: session.number, active: { $ne: false } }).toArray();
    if (!subscriptions.length) return NextResponse.json({ error: "এই ডিভাইসে নোটিফিকেশন চালু করা হয়নি" }, { status: 400 });
    const payload = JSON.stringify({ title: "ইসলামপুর জামে মসজিদ", body: "নোটিফিকেশন ঠিকভাবে কাজ করছে!", url: "/dashboard/notifications", tag: "push-test" });
    const results = await Promise.all(subscriptions.map(async (doc) => {
      try { await webpush.sendNotification(doc.subscription, payload); return true; }
      catch (error) {
        if (error.statusCode === 404 || error.statusCode === 410) await pushSubscriptionCollection.deleteOne({ _id: doc._id });
        return false;
      }
    }));
    return NextResponse.json({ ok: results.some(Boolean), sent: results.filter(Boolean).length });
  } catch (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
