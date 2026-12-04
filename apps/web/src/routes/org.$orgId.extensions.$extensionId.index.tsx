import { createFileRoute } from "@tanstack/react-router";
import { Main } from "@/components/Main";
import { ExtensionPage } from "@/pages/ExtensionPage";

/** An extension with no view named: its first page (the page replaces this address). */
export const Route = createFileRoute("/org/$orgId/extensions/$extensionId/")({
  component: function ExtensionRoute() {
    const { extensionId } = Route.useParams();
    return (
      <Main>
        <ExtensionPage key={extensionId} extensionId={extensionId} />
      </Main>
    );
  },
});
