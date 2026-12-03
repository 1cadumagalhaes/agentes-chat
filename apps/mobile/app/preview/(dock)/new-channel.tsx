import { NewChannelForm } from "@/features/new/NewChannelForm";
import { SheetStandIn } from "@/features/preview/SheetStandIn";
import { PERF_BENCH } from "@/lib/perf-bench";
import { LandOn } from "@/ui/navigation";

/** Lab: "New channel" in its sheet over the preview's tabs, as the app's (`app/(app)/new-channel`), on stand-in data. */
export default function PreviewNewChannelRoute() {
  return PERF_BENCH ? (
    <SheetStandIn>
      <NewChannelForm />
    </SheetStandIn>
  ) : (
    <LandOn href="/" />
  );
}
