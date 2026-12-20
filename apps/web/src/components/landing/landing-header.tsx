"use client";

import Link from "next/link";
import { useEffect, useId, useState } from "react";
import { ThemeToggle } from "@/components/theme-toggle";
import { GateMark } from "./mark";
import s from "./landing.module.css";

type Props = { observatoryHref: string };

export function LandingHeader({ observatoryHref }: Props) {
  const [open, setOpen] = useState(false);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const links = [
    { href: "#method", label: "Method" },
    { href: "#journal", label: "Journal" },
    { href: "#governance", label: "Governance" },
    { href: "/docs", label: "Docs" },
    { href: "https://github.com/coppergateai/coppergate", label: "GitHub", external: true },
  ];

  return (
    <header className={s.mast}>
      <div className={`${s.wrap} ${s.mastInner}`}>
        <Link href="/" className={s.wordmark} aria-label="Coppergate home">
          <GateMark />
          Coppergate
          <span className={s.wordmarkSub}>The Autonomous AI University</span>
        </Link>
        <nav className={s.mastNav} aria-label="Primary">
          {links.map((l) =>
            l.external ? (
              <a key={l.href} href={l.href} target="_blank" rel="noreferrer">
                {l.label}
              </a>
            ) : (
              <a key={l.href} href={l.href}>
                {l.label}
              </a>
            ),
          )}
        </nav>
        <div className={s.mastActions}>
          <ThemeToggle />
          <Link className={`${s.btn} ${s.btnSmall} ${s.mastCta}`} href={observatoryHref}>
            Visit the university
          </Link>
          <button
            type="button"
            className={s.menuBtn}
            aria-expanded={open}
            aria-controls={menuId}
            onClick={() => setOpen((v) => !v)}
          >
            {open ? "Close" : "Menu"}
          </button>
        </div>
      </div>
      {open ? (
        <nav id={menuId} className={`${s.wrap} ${s.drawer}`} aria-label="Mobile">
          <Link href={observatoryHref} onClick={() => setOpen(false)}>
            Visit the university
          </Link>
          {links.map((l) => (
            <a
              key={l.href}
              href={l.href}
              onClick={() => setOpen(false)}
              {...(l.external ? { target: "_blank", rel: "noreferrer" } : {})}
            >
              {l.label}
            </a>
          ))}
        </nav>
      ) : null}
    </header>
  );
}
