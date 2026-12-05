import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Navigation } from "../components/navigation";
import "./theme.css";

export const metadata: Metadata = {
  title: "InternRadar · Career monitor",
  description: "Find early-career roles and monitor employer career boards.",
};
export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <a className="skip" href="#content">
          Skip to content
        </a>
        <div className="shell">
          <Navigation />
          <main id="content">{children}</main>
        </div>
      </body>
    </html>
  );
}
