"use client";

/** Sidebar navigation with a liquid "lens" that glides to the active page (GSAP). */
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useRef } from "react";
import gsap from "gsap";
import { useGSAP } from "@gsap/react";

gsap.registerPlugin(useGSAP);

const NAV = [
  { href: "/", label: "Overview", icon: "M3 12l9-8 9 8M5 10v10h14V10" },
  {
    href: "/upload",
    label: "Upload campaign",
    icon: "M12 16V4m0 0l-4 4m4-4l4 4M4 16v3a1 1 0 001 1h14a1 1 0 001-1v-3",
  },
  {
    href: "/tracker",
    label: "Campaign tracker",
    icon: "M4 6h16M4 12h16M4 18h10",
  },
  {
    href: "/emails",
    label: "Email activity",
    icon: "M4 6h16v12H4zM4 7l8 6 8-6",
  },
  { href: "/simulator", label: "Simulator", icon: "M5 4l14 8-14 8V4z" },
  {
    href: "/sample",
    label: "Check sample data",
    icon: "M4 20V10m6 10V4m6 16v-7m4 7H2",
  },
];

const isActive = (path: string, href: string) =>
  href === "/" ? path === "/" : path === href || path.startsWith(`${href}/`);

export function NavLinks({
  showSimulator = true,
}: {
  showSimulator?: boolean;
}) {
  const links = showSimulator
    ? NAV
    : NAV.filter((l) => l.href !== "/simulator");
  const path = usePathname();
  const scope = useRef<HTMLElement>(null);
  const lens = useRef<HTMLSpanElement>(null);
  const first = useRef(true);

  useGSAP(
    () => {
      const nav = scope.current;
      const lensEl = lens.current;
      if (!nav || !lensEl) return;
      const measure = () => {
        const el = nav.querySelector<HTMLElement>("[data-active='true']");
        return el
          ? {
              x: el.offsetLeft,
              y: el.offsetTop,
              width: el.offsetWidth,
              height: el.offsetHeight,
            }
          : null;
      };
      const snap = () => {
        const box = measure();
        gsap.set(lensEl, box ? { ...box, autoAlpha: 1 } : { autoAlpha: 0 });
      };
      const box = measure();
      const reduce = window.matchMedia(
        "(prefers-reduced-motion: reduce)",
      ).matches;
      if (!box) gsap.to(lensEl, { autoAlpha: 0, duration: 0.2 });
      else if (first.current || reduce) snap();
      else
        gsap.to(lensEl, {
          ...box,
          autoAlpha: 1,
          duration: 0.55,
          ease: "elastic.out(1, 0.75)",
        });
      first.current = false;
      // On phones the nav scrolls sideways: keep the current page's tab in view.
      const active = nav.querySelector<HTMLElement>("[data-active='true']");
      if (active && nav.scrollWidth > nav.clientWidth) {
        nav.scrollTo({
          left: Math.max(0, active.offsetLeft - 12),
          behavior: reduce ? "auto" : "smooth",
        });
      }
      // Text width changes once the web font arrives, and the layout changes on resize.
      document.fonts?.ready.then(() => !gsap.isTweening(lensEl) && snap());
      window.addEventListener("resize", snap);
      return () => window.removeEventListener("resize", snap);
    },
    { scope, dependencies: [path] },
  );

  return (
    <nav
      ref={scope}
      className="relative flex gap-1 overflow-x-auto px-3 pb-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden md:flex-col md:overflow-visible md:pb-0"
    >
      <span
        ref={lens}
        aria-hidden
        className="glass-pill pointer-events-none absolute left-0 top-0 rounded-xl opacity-0"
      />
      {links.map((n) => {
        const active = isActive(path, n.href);
        return (
          <Link
            key={n.href}
            href={n.href}
            data-active={active}
            aria-current={active ? "page" : undefined}
            className={`relative z-10 flex items-center gap-2.5 whitespace-nowrap rounded-xl px-3 py-2 text-sm transition-colors ${
              active
                ? "font-medium text-leaf-900"
                : "text-stone-600 hover:text-leaf-800"
            }`}
          >
            <svg
              viewBox="0 0 24 24"
              className={`h-4 w-4 shrink-0 ${active ? "text-leaf-600" : "text-stone-400"}`}
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden
            >
              <path d={n.icon} />
            </svg>
            {n.label}
          </Link>
        );
      })}
    </nav>
  );
}
