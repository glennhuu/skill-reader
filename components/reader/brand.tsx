import Image from "next/image";

export function Brand({ compact = false }: { compact?: boolean }) {
  return <span className={`brand ${compact ? "brand-compact" : ""}`}>
    <Image src="/logo.svg" alt="" width={compact ? 105 : 223} height={compact ? 16 : 34}
      aria-hidden="true" unoptimized loading="eager" />
    <span className="sr-only">Skill Reader</span>
  </span>;
}
