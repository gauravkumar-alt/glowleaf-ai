"use client";

/** Slowly drifting, blurred colour fields behind the glass, so the frosted panels have light to refract. */
import { useRef } from "react";
import gsap from "gsap";
import { useGSAP } from "@gsap/react";

gsap.registerPlugin(useGSAP);

const BLOBS = [
  "left-[-8rem] top-[-6rem] h-[34rem] w-[34rem] bg-[radial-gradient(circle,#9fd8b4_0%,transparent_65%)]",
  "right-[-10rem] top-[8rem] h-[30rem] w-[30rem] bg-[radial-gradient(circle,#f8cfb4_0%,transparent_65%)]",
  "left-[30%] bottom-[-12rem] h-[36rem] w-[36rem] bg-[radial-gradient(circle,#c6d4f6_0%,transparent_65%)]",
  "right-[18%] top-[40%] h-[20rem] w-[20rem] bg-[radial-gradient(circle,#f3e3a8_0%,transparent_65%)]",
];

export function Ambient() {
  const scope = useRef<HTMLDivElement>(null);
  useGSAP(
    () => {
      const mm = gsap.matchMedia();
      mm.add("(prefers-reduced-motion: no-preference)", () => {
        gsap.utils.toArray<HTMLElement>(".blob").forEach((el, i) => {
          gsap.to(el, {
            x: () => gsap.utils.random(-90, 90),
            y: () => gsap.utils.random(-70, 70),
            scale: () => gsap.utils.random(0.9, 1.15),
            duration: 14 + i * 3,
            ease: "sine.inOut",
            repeat: -1,
            repeatRefresh: true,
            yoyo: true,
          });
        });
      });
      return () => mm.revert();
    },
    { scope },
  );
  return (
    <div ref={scope} aria-hidden className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
      {BLOBS.map((c, i) => (
        <div key={i} className={`blob absolute rounded-full opacity-70 blur-3xl ${c}`} />
      ))}
      {/* fine grain so the gradients don't band */}
      <div className="absolute inset-0 opacity-[0.035] [background-image:url('data:image/svg+xml;utf8,<svg xmlns=%22http://www.w3.org/2000/svg%22 width=%22120%22 height=%22120%22><filter id=%22n%22><feTurbulence baseFrequency=%220.9%22 numOctaves=%222%22/></filter><rect width=%22100%25%22 height=%22100%25%22 filter=%22url(%23n)%22/></svg>')]" />
    </div>
  );
}
