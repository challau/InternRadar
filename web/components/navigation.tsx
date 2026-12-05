"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Activity,
  Bell,
  Bookmark,
  BriefcaseBusiness,
  Building2,
  ChartNoAxesColumn,
  List,
  Menu,
  Radar,
  Settings,
  X,
} from "lucide-react";
import { useState } from "react";

const links = [
  ["/", "Overview", ChartNoAxesColumn],
  ["/companies", "Companies", Building2],
  ["/jobs", "Jobs", BriefcaseBusiness],
  ["/tracked", "Tracked companies", Bookmark],
  ["/monitoring", "Monitoring", Activity],
  ["/logs", "Scan history", List],
  ["/notifications", "Notifications", Bell],
  ["/settings", "Settings", Settings],
] as const;
export function Navigation() {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  return (
    <aside>
      <div className="brandrow">
        <Link className="brand" href="/">
          <span>
            <Radar size={24} />
          </span>
          InternRadar
        </Link>
        <button
          className="mobile"
          aria-label="Toggle navigation"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {open ? <X /> : <Menu />}
        </button>
      </div>
      <nav className={open ? "expanded" : ""}>
        {links.map(([url, label, Icon]) => (
          <Link
            key={url}
            href={url}
            onClick={() => setOpen(false)}
            aria-current={
              (
                url === "/"
                  ? path === "/" || path === "/dashboard"
                  : path === url || path.startsWith(url + "/")
              )
                ? "page"
                : undefined
            }
          >
            <Icon size={18} />
            {label}
          </Link>
        ))}
      </nav>
    </aside>
  );
}
