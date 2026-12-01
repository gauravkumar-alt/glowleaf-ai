"use client";

/**
 * GSAP page choreography: every time the route changes, the page's sections rise in with a
 * soft blur-to-sharp stagger, progress bars grow from zero and KPI numbers count up.
 * Respects prefers-reduced-motion (everything simply appears).
 */
import { useRef } from "react";
import { usePathname } from "next/navigation";
import gsap from "gsap";
import { useGSAP } from "@gsap/react";

gsap.registerPlugin(useGSAP);

export function PageReveal({ children }: { children: React.ReactNode }) {
  const scope = useRef<HTMLDivElement>(null);
  const pathname = usePathname();

  useGSAP(
    () => {
      const root = scope.current;
      if (!root) return;
      const done = () => document.documentElement.classList.remove("reveal-pending");
      const mm = gsap.matchMedia();

      // First load: wait until React has hydrated the server HTML (content stays hidden by CSS
      // meanwhile) so GSAP never edits markup React is still comparing. Later navigations run at once.
      const firstLoad = document.documentElement.classList.contains("reveal-pending");
      let raf = 0;
      const run = (fn: () => void) => {
        if (!firstLoad) return fn();
        raf = requestAnimationFrame(() => (raf = requestAnimationFrame(() => (raf = window.setTimeout(fn, 60) as unknown as number))));
      };

      // ctx.add keeps the deferred animations inside the matchMedia context so cleanup reverts them.
      mm.add("(prefers-reduced-motion: no-preference)", (ctx) => {
        ctx.add("reveal", () => {
        const sections = gsap.utils.toArray<HTMLElement>(root.querySelectorAll(":scope > * > *"));
        const tiles = gsap.utils.toArray<HTMLElement>(root.querySelectorAll("[data-reveal]"));
        const bars = gsap.utils.toArray<HTMLElement>(root.querySelectorAll("[data-bar]"));

        const tl = gsap.timeline({ defaults: { ease: "power3.out" }, onStart: done });
        tl.fromTo(
          sections,
          { autoAlpha: 0, y: 18, filter: "blur(6px)" },
          { autoAlpha: 1, y: 0, filter: "blur(0px)", duration: 0.7, stagger: 0.06, clearProps: "filter,transform" },
        );
        if (tiles.length) {
          tl.fromTo(
            tiles,
            { autoAlpha: 0, y: 14, scale: 0.97 },
            { autoAlpha: 1, y: 0, scale: 1, duration: 0.6, stagger: 0.05, clearProps: "transform" },
            0.1,
          );
        }
        if (bars.length) {
          tl.fromTo(bars, { scaleX: 0, transformOrigin: "left center" }, { scaleX: 1, duration: 1.1, ease: "expo.out", stagger: 0.04 }, 0.25);
        }
        // Count-ups: <span data-count="12000" data-format="inr">₹12,000</span>
        root.querySelectorAll<HTMLElement>("[data-count]").forEach((el) => {
          const target = Number(el.dataset.count);
          if (!Number.isFinite(target)) return;
          const fmt = el.dataset.format;
          const final = el.textContent;
          const obj = { v: 0 };
          tl.to(
            obj,
            {
              v: target,
              duration: 1.2,
              ease: "power2.out",
              onUpdate: () => {
                const n = Math.round(obj.v);
                el.textContent = fmt === "inr" ? `₹${n.toLocaleString("en-IN")}` : fmt === "pct" ? `${n}%` : n.toLocaleString("en-IN");
              },
              onComplete: () => {
                el.textContent = final;
              },
            },
            0.15,
          );
        });
        });
        run(() => (ctx as unknown as { reveal: () => void }).reveal());
      });
      mm.add("(prefers-reduced-motion: reduce)", done);
      // Safety: never leave content hidden.
      const t = window.setTimeout(done, 1600);
      return () => {
        window.clearTimeout(t);
        cancelAnimationFrame(raf);
        window.clearTimeout(raf);
        mm.revert();
      };
    },
    { scope, dependencies: [pathname], revertOnUpdate: true },
  );

  return (
    <div ref={scope} data-page>
      {children}
    </div>
  );
}
