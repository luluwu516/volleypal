import Image from "next/image";
import { LongPressLogo } from "./LongPressLogo";

interface Props {
  title: string;
  /** The cup's logo (D25); the VolleyPal logo when none was uploaded. */
  logoSrc?: string | null;
}

export function Hero({ title, logoSrc }: Props) {
  return (
    <LongPressLogo>
      <section className="flex flex-col items-center gap-2 px-4 py-6">
        <Image
          src={logoSrc ?? "/logo.png"}
          alt={logoSrc ? title : "VolleyPal"}
          width={48}
          height={48}
          priority
          unoptimized={Boolean(logoSrc)}
          className="size-12 object-contain"
        />
        <h1 className="text-2xl font-bold tracking-tight bg-gradient-to-br from-brand-strong to-brand-to bg-clip-text text-transparent text-center">
          {title}
        </h1>
      </section>
    </LongPressLogo>
  );
}
