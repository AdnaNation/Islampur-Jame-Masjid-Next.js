import webpush from "web-push";
import { getCollections } from "@/lib/mongodb";

let configured = false;
function configure() {
  const publicKey = process.env.VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  const subject = process.env.VAPID_SUBJECT;
  if (!publicKey || !privateKey || !subject) {
    throw new Error("Web Push is not configured. Set VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT.");
  }
  if (!configured) {
    webpush.setVapidDetails(subject, publicKey, privateKey);
    configured = true;
  }
}

export async function sendAdminPush({ title, body, url, tag }) {
  try {
    configure();
    const { pushSubscriptionCollection } = await getCollections();
    const subscriptions = await pushSubscriptionCollection.find({ active: { $ne: false } }).toArray();
    const payload = JSON.stringify({
      title: title || "ইসলামপুর জামে মসজিদ",
      body: String(body || "নতুন নোটিফিকেশন").slice(0, 180),
      url: url || "/dashboard",
      tag: tag || "masjid-notification",
    });
    await Promise.all(subscriptions.map(async (doc) => {
      try {
        await webpush.sendNotification(doc.subscription, payload);
        await pushSubscriptionCollection.updateOne({ _id: doc._id }, { $set: { lastNotifiedAt: new Date(), lastError: null } });
      } catch (error) {
        if (error.statusCode === 404 || error.statusCode === 410) {
          await pushSubscriptionCollection.deleteOne({ _id: doc._id });
        } else {
          await pushSubscriptionCollection.updateOne({ _id: doc._id }, { $set: { lastError: String(error.message || error).slice(0, 500) } });
        }
      }
    }));
  } catch (error) {
    console.error("Admin push notification failed:", error);
  }
}

export async function sendWhatsAppPush({ waId, name, text }) {
  return sendAdminPush({
    title: name || "নতুন WhatsApp মেসেজ",
    body: String(text || "আপনাকে একটি নতুন মেসেজ পাঠিয়েছে").slice(0, 180),
    url: `/dashboard/inbox?waId=${encodeURIComponent(waId)}`,
    tag: `whatsapp-${waId}`,
  });
}
