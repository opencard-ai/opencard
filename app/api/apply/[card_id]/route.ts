import { after } from "next/server";
import { createApplyHandler } from "@/lib/apply-redirect";

// Next's after uses the platform waitUntil to keep work alive after the redirect.
const handle = createApplyHandler(work => after(work));
export const GET = handle;
export const HEAD = handle;
