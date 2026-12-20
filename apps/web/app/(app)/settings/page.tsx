import type { Metadata } from "next";
import { Settings } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { SessionSettings } from "@/components/session-settings";
import { requireUser } from "@/server/auth/session";

export const metadata: Metadata = { title: "Settings" };
export default async function SettingsPage() {
  await requireUser();
  return <div className="space-y-6"><PageHeader icon={Settings} title="Settings" description="Manage your account security and signed-in browsers." /><SessionSettings /></div>;
}
