import { redirect } from "next/navigation";

/**
 * Tables moved into Settings (the Tables & QR tab). Old bookmarks, the launch
 * checklist and any sent link keep working: the path redirects to that tab.
 * `parseAppRoute` maps `/tables` the same way for in-app navigation.
 */
export default function TablesPage() {
  redirect("/settings#tables-qr");
}
