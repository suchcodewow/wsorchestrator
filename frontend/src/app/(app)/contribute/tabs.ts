/** The tabs across the top of Contribute. */

import { PackageCheck, ScanSearch, type LucideIcon } from "lucide-react";

export type ContributeTab = { href: string; label: string; Icon: LucideIcon };

export const CONTRIBUTE_TABS: ContributeTab[] = [
  { href: "/contribute/capture", label: "Capture Content", Icon: ScanSearch },
  { href: "/contribute/my-content", label: "My Content", Icon: PackageCheck },
];
