import { createFileRoute, redirect, Outlet } from "@tanstack/react-router";
import { fetchMe } from "@/lib/auth-client";
import { GrowthPopups } from "@/components/tf/GrowthPopups";
import { KeyReadyBanner } from "@/components/tf/KeyReadyBanner";

export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  beforeLoad: async ({ location }) => {
    if (typeof window === "undefined") return;
    const me = await fetchMe();
    if (!me.user) throw redirect({ to: "/auth", search: { next: location.pathname } });
    return { me };
  },
  component: () => (<><KeyReadyBanner /><Outlet /><GrowthPopups /></>),
});
