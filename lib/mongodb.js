import { MongoClient, ServerApiVersion } from "mongodb";

const uri = `mongodb+srv://${process.env.DB_USER}:${process.env.DB_PASSWORD}@cluster0.6cld7.mongodb.net/?retryWrites=true&w=majority&appName=Cluster0`;

const options = {
  serverSelectionTimeoutMS: 8000,
  serverApi: {
    version: ServerApiVersion.v1,
    strict: true,
    deprecationErrors: true,
  },
};

let client;
let clientPromise;

if (process.env.NODE_ENV === "development") {
  // Preserve the connection across Hot Module Reloads in dev
  if (!global._mongoClientPromise) {
    client = new MongoClient(uri, options);
    global._mongoClientPromise = client.connect();
  }
  clientPromise = global._mongoClientPromise;
} else {
  client = new MongoClient(uri, options);
  clientPromise = client.connect();
}

clientPromise.catch(() => {});

export default clientPromise;

export async function getCollections() {
  const client = await clientPromise;
  const db = client.db("MosqueDB");
  return {
    userCollection: db.collection("users"),
    shopKeeperCollection: db.collection("shopKeeper"),
    rentPaymentCollection: db.collection("rentPayments"),
    feeRateChangeCollection: db.collection("feeRateChanges"),
    advanceUseCollection: db.collection("advanceUses"),
    adminCollection: db.collection("admin"),
    paymentCollection: db.collection("payment"),
    paySlipCollection: db.collection("paySlips"),
    smsCollection: db.collection("sms"),
    whatsappSmsCollection: db.collection("whatsappSms"),
    lastClosingCollection: db.collection("yearClose"),
    bkashRequestCollection: db.collection("bkashRequests"),
    linkVisitCollection: db.collection("linkVisits"),
    sessionCollection: db.collection("waSessions"),
    prayerTimeCollection: db.collection("prayerTimes"),
    messageCollection: db.collection("whatsapp_messages"),
    pushSubscriptionCollection: db.collection("push_subscriptions"),
  };
}
