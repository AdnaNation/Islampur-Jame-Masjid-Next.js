"use client";

import { useEffect, useState } from "react";
import useAxiosPublic from "@/hooks/useAxiosPublic";

const encodeKey = (value) => {
  const padding = "=".repeat((4 - (value.length % 4)) % 4);
  const base64 = (value + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = window.atob(base64);
  return Uint8Array.from(raw, (char) => char.charCodeAt(0));
};

export default function NotificationSettingsPage() {
  const axios = useAxiosPublic();
  const [supported, setSupported] = useState(false);
  const [permission, setPermission] = useState("default");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    setSupported("serviceWorker" in navigator && "PushManager" in window && "Notification" in window);
    if ("Notification" in window) setPermission(Notification.permission);
  }, []);

  const enable = async () => {
    setBusy(true); setMessage("");
    try {
      if (!("serviceWorker" in navigator) || !("PushManager" in window)) throw new Error("এই ব্রাউজারে Web Push সমর্থিত নয়");
      const permissionResult = await Notification.requestPermission();
      setPermission(permissionResult);
      if (permissionResult !== "granted") throw new Error("Browser notification permission অনুমোদন করুন");
      const registration = await navigator.serviceWorker.register("/sw.js");
      const { data } = await axios.get("/push");
      let subscription = await registration.pushManager.getSubscription();
      if (!subscription) subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: encodeKey(data.publicKey) });
      await axios.post("/push", { subscription: subscription.toJSON() });
      setMessage("এই ডিভাইসে WhatsApp নোটিফিকেশন চালু হয়েছে।");
    } catch (error) {
      setMessage(error.response?.data?.error || error.message || "নোটিফিকেশন চালু করা যায়নি");
    } finally { setBusy(false); }
  };

  const test = async () => {
    setBusy(true); setMessage("");
    try {
      const { data } = await axios.put("/push");
      setMessage(data.sent ? "টেস্ট নোটিফিকেশন পাঠানো হয়েছে।" : "টেস্ট নোটিফিকেশন পাঠানো যায়নি।");
    } catch (error) { setMessage(error.response?.data?.error || error.message); }
    finally { setBusy(false); }
  };

  const disable = async () => {
    setBusy(true); setMessage("");
    try {
      const registration = await navigator.serviceWorker.getRegistration("/");
      const subscription = await registration?.pushManager.getSubscription();
      if (subscription) {
        await axios.delete("/push", { data: { endpoint: subscription.endpoint } });
        await subscription.unsubscribe();
      }
      setMessage("এই ডিভাইসে নোটিফিকেশন বন্ধ করা হয়েছে।");
    } catch (error) { setMessage(error.response?.data?.error || error.message); }
    finally { setBusy(false); }
  };

  return (
    <main className="min-h-[70vh] p-3 sm:p-6">
      <div className="max-w-2xl p-5 mx-auto space-y-4 bg-white border rounded-2xl border-slate-200">
        <div>
          <h1 className="text-xl font-bold text-[#0f3d2e]">ফোন ও কম্পিউটার নোটিফিকেশন</h1>
          <p className="mt-1 text-sm text-slate-600">কেউ মসজিদের WhatsApp নম্বরে মেসেজ পাঠালে এই ডিভাইসে নোটিফিকেশন পাবেন—ওয়েবসাইট বন্ধ থাকলেও।</p>
        </div>
        <div className="p-3 text-sm rounded-xl bg-slate-50 text-slate-700">
          <p>ব্রাউজার সাপোর্ট: <b>{supported ? "সমর্থিত" : "পরীক্ষা করা হয়নি / সমর্থিত নয়"}</b></p>
          <p>Permission: <b>{permission}</b></p>
          <p className="mt-1 text-xs text-slate-500">প্রতিটি ফোন ও কম্পিউটারে আলাদাভাবে এই সেটআপ করতে হবে। Chrome-এ সাইটের notification permission Allow থাকতে হবে।</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button disabled={busy || !supported} onClick={enable} className="px-4 py-2 text-sm font-semibold text-white bg-[#0f3d2e] rounded-lg disabled:opacity-50">{busy ? "অপেক্ষা করুন..." : "এই ডিভাইসে চালু করুন"}</button>
          <button disabled={busy} onClick={test} className="px-4 py-2 text-sm font-semibold border rounded-lg border-slate-300 disabled:opacity-50">টেস্ট নোটিফিকেশন</button>
          <button disabled={busy} onClick={disable} className="px-4 py-2 text-sm border rounded-lg border-slate-300 disabled:opacity-50">এই ডিভাইসে বন্ধ করুন</button>
        </div>
        {message && <p role="status" className="text-sm text-slate-700">{message}</p>}
      </div>
    </main>
  );
}
