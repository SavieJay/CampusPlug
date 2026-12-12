import { adminHandler } from "@/server/admin/route";
import { payoutBanks } from "@/server/payouts/payouts";
import { refundDeps } from "@/server/services";

/** The bank list, for sending a refund. */
export const GET = adminHandler(async () => ({ banks: await payoutBanks(refundDeps().gateway) }));
