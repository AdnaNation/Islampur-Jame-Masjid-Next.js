import { NextResponse } from "next/server";
import { getCollections } from "@/lib/mongodb";
import { requireAdmin } from "@/lib/auth";

// Read-only report for members whose year-close due fields may have been
// affected by a null numeric value. This route never changes member records.
export async function GET(request) {
  const denied = await requireAdmin(request);
  if (denied) return denied;

  const { userCollection } = await getCollections();
  const candidates = await userCollection
    .find(
      {
        closedYear: { $exists: true },
        $or: [{ Due: null }, { "prevYear.Due": null }],
      },
      {
        projection: {
          Name: 1,
          NameBn: 1,
          HomeName: 1,
          closedYear: 1,
          Due: 1,
          "prevYear.Due": 1,
          FeeRate: 1,
          "prevYear.FeeRate": 1,
          Tarabi: 1,
          "prevYear.Tarabi": 1,
          PayMonths: 1,
          "prevYear.PayMonths": 1,
        },
      },
    )
    .sort({ closedYear: -1, NameBn: 1 })
    .toArray();

  const byYear = candidates.reduce((counts, member) => {
    const year = String(member.closedYear ?? "unknown");
    counts[year] = (counts[year] || 0) + 1;
    return counts;
  }, {});

  return NextResponse.json({
    readOnly: true,
    count: candidates.length,
    byYear,
    members: candidates.map((member) => ({
      ...member,
      _id: String(member._id),
    })),
  });
}
