import Image from "next/image";
import Link from "next/link";
import nexusWordmark from "@/assets/nexus-wordmark.png";
import nexusWordmarkDark from "@/assets/nexus-wordmark-dark.png";
import { LogoMark } from "@/components/shared/logo-mark";
import { cn } from "@/lib/utils";

interface LogoProps {
  className?: string;
  inverted?: boolean;
  compact?: boolean;
}

// The wordmark is the brand artwork itself (dark lettering for light surfaces, white for dark ones), so its
// two-tone X matches the logo exactly. `inverted` forces the white version on a dark surface in light mode.
export function Logo({ className, inverted = false, compact = false }: LogoProps) {
  return (
    <Link
      href="/"
      aria-label="NEXUS home"
      className={cn("inline-flex items-center gap-2 font-bold tracking-tight", className)}
    >
      <LogoMark />
      {!compact && (
        <>
          <Image
            src={nexusWordmark}
            alt=""
            aria-hidden="true"
            priority
            className={cn("h-[18px] w-auto", inverted ? "hidden" : "dark:hidden")}
          />
          <Image
            src={nexusWordmarkDark}
            alt=""
            aria-hidden="true"
            priority
            className={cn("h-[18px] w-auto", inverted ? "block" : "hidden dark:block")}
          />
        </>
      )}
    </Link>
  );
}
