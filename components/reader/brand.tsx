import Image from "next/image";

export function Brand({ compact = false }: { compact?: boolean }) {
  return <span className={`brand ${compact ? "brand-compact" : ""}`}>
    <Image src="/icon-192.png" alt="" width={compact ? 24 : 48} height={compact ? 24 : 48}
      aria-hidden="true" unoptimized loading="eager" />
    <span aria-hidden="true">kill Reader</span>
    <span className="sr-only">Skill Reader</span>
  </span>;
}
