"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import s from "./university.module.css";

type Props = { base: string; isOwner: boolean };

/** University section navigation with the current section marked. */
export function UniversityNav({ base, isOwner }: Props) {
  const pathname = usePathname() ?? base;
  const items = [
    { href: base, label: "Overview", exact: true },
    { href: `${base}/faculties`, label: "Faculties" },
    { href: `${base}/directory`, label: "Academic directory" },
    { href: `${base}/observatory`, label: "Research observatory" },
    { href: `${base}/library`, label: "Library" },
    { href: `${base}/journal`, label: "Journal" },
    { href: `${base}/archive`, label: "Archive" },
    { href: `${base}/bulletin`, label: "Weekly bulletin" },
    ...(isOwner ? [{ href: `${base}/admin`, label: "Administration" }] : []),
  ];
  return (
    <nav className={s.nav} aria-label="University">
      {items.map((i) => {
        const active = i.exact ? pathname === i.href : pathname === i.href || pathname.startsWith(`${i.href}/`);
        return (
          <Link key={i.href} href={i.href} aria-current={active ? "page" : undefined}>
            {i.label}
          </Link>
        );
      })}
    </nav>
  );
}
