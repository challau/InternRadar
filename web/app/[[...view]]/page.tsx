import { notFound } from "next/navigation";
import { Workspace } from "../../components/workspace";

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ view?: string[] }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { view = [] } = await params;
  const [section = "dashboard", id] = view;
  if (
    view.length > 2 ||
    ![
      "dashboard",
      "companies",
      "jobs",
      "tracked",
      "monitoring",
      "logs",
      "notifications",
      "settings",
    ].includes(section) ||
    (id && (!["companies", "jobs"].includes(section) || !/^\d+$/.test(id)))
  )
    notFound();
  const filters = Object.fromEntries(
    Object.entries(await searchParams).filter(
      (p): p is [string, string] => typeof p[1] === "string" && p[1] !== "",
    ),
  );
  return (
    <Workspace
      key={view.join("/") + JSON.stringify(filters)}
      section={section}
      id={id}
      filters={filters}
    />
  );
}
